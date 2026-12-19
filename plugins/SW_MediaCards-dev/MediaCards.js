/**
 * MediaCards (SW_MediaCards-dev)
 *
 * Replaces SceneCardStudioLogoEnhancer, OverlayCards and PerformerCard.
 *
 * Card layout (PluginApi patches, no DOM moving):
 *   - Studio logo (or generated placeholder) beside title + date on scene/gallery cards
 *   - Date | popover-buttons row on scene, gallery, image and marker cards
 *   - Blurred preview background on scene/marker cards
 *   - Popover buttons moved onto the thumbnail on group/performer cards
 *   - Tag + studio overlay cards: title over the image, details on hover (toggles)
 *   - Inline performer rating in the title row, all rating systems (toggle)
 *   - Placeholders for studios without a logo (studio cards, studio page, scene page)
 *
 * Small DOM fallbacks (these pages have no patch point):
 *   - Placeholder in gallery/image page headers
 *   - Title expand/scroll on hover
 *
 * Sections: 1 Setup · 2 Settings · 3 Placeholders · 4 Logo classification
 *           5 Components · 6 Card patches · 7 Page patches
 *           8 DOM fallback: gallery/image headers · 9 Title hover · 10 Init
 */
(function () {
  "use strict";

  // ===================================================================
  // 1. SETUP
  // ===================================================================
  const PluginApi = window.PluginApi;
  const { React } = PluginApi;
  const { Link } = PluginApi.libraries.ReactRouterDOM;
  const h = React.createElement;

  // Must match the plugin ID Stash derives from the .yml filename.
  const PLUGIN_ID = "SW_MediaCards-dev";
  const LOGO_SIZE = 40;

  // ===================================================================
  // 2. SETTINGS
  // ===================================================================
  const TITLE_KEYS = [
    "expandTitleScene",
    "expandTitleGallery",
    "expandTitleGroup",
    "expandTitleStudio",
    "scrollTitleScene",
    "scrollTitleGallery",
    "scrollTitleGroup",
    "scrollTitleStudio",
  ];

  // Per-studio fixes for logos the auto-classifier gets wrong.
  // Keys are normalizeStudioName() output.
  const defaultStudioOverrides = {
    "giorgio grandi": {
      force: ["logo-wide", "logo-skinny"],
      remove: ["logo-fat"],
    },
    futanaria: {
      force: ["logo-wide", "logo-fat"],
      remove: ["logo-skinny"],
    },
    tushy: {
      force: ["logo-wide", "logo-fat"],
      remove: ["logo-skinny"],
    },
    "red light district": {
      force: ["logo-wide", "logo-skinny"],
      remove: ["logo-fat"],
    },
  };

  function readConfig(saved = {}) {
    let overrides = defaultStudioOverrides;
    try {
      if (saved.studioOverrides) overrides = JSON.parse(saved.studioOverrides);
    } catch (e) {}

    const cfg = {
      useInitials: saved.useInitials ?? true,
      persistentColors: saved.persistentColors ?? true,
      blurredBackground: saved.blurredBackground ?? true,
      overlayTagCards: saved.overlayTagCards ?? true,
      overlayStudioCards: saved.overlayStudioCards ?? true,
      inlinePerformerRating: saved.inlinePerformerRating ?? true,
      studioOverrides: overrides,
    };
    TITLE_KEYS.forEach((k) => (cfg[k] = saved[k] ?? false));
    return cfg;
  }

  // For React components (Apollo caches the query across cards).
  function useCfg() {
    const { data } = PluginApi.GQL.useConfigurationQuery();
    const saved = data?.configuration?.plugins?.[PLUGIN_ID] || undefined;
    return React.useMemo(() => readConfig(saved), [saved]);
  }

  // Stash's rating system (stars + precision, or decimal) for the inline rating.
  function useRatingOptions() {
    const { data } = PluginApi.GQL.useConfigurationQuery();
    const o = data?.configuration?.ui?.ratingSystemOptions;
    return { type: o?.type ?? "stars", starPrecision: o?.starPrecision };
  }

  // For code outside React (DOM fallbacks, title hover). Falls back to defaults.
  async function loadCfg() {
    try {
      const res = await fetch(new URL("graphql", document.baseURI), {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "{ configuration { plugins } }" }),
      });
      const json = await res.json();
      return readConfig(json?.data?.configuration?.plugins?.[PLUGIN_ID]);
    } catch (e) {
      return readConfig();
    }
  }

  // ===================================================================
  // 3. PLACEHOLDERS (generated SVG logos)
  // ===================================================================
  const studioColorCache = new Map();

  function colorForStudio(name, cfg) {
    if (!cfg.persistentColors) {
      return `hsl(${Math.random() * 360}, 68%, 55%)`;
    }
    if (studioColorCache.has(name)) return studioColorCache.get(name);

    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = (hash * 31 + name.charCodeAt(i)) | 0;
    }
    const color = `hsl(${Math.abs(hash) % 360}, 68%, 55%)`;
    studioColorCache.set(name, color);
    return color;
  }

  function placeholderClass(cfg) {
    return cfg.useInitials
      ? "placeholder-studio-svg"
      : "placeholder-studio-name";
  }

  const XML_ESCAPES = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;",
  };
  const escapeXml = (s) => s.replace(/[&<>"']/g, (c) => XML_ESCAPES[c]);

  // URL-encoded (not base64) so non-Latin names can't throw in btoa().
  const svgToDataUri = (svg) =>
    "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);

  // Colored square with up to two initials.
  function initialsPlaceholder(text, cfg) {
    const color = colorForStudio(text, cfg);
    const initials = text
      .split(/\s+/)
      .map((w) => w[0] || "")
      .join("")
      .toUpperCase()
      .slice(0, 2);

    return svgToDataUri(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${LOGO_SIZE} ${LOGO_SIZE}">
        <rect width="90%" height="90%" fill="${color}" rx="4" ry="4"/>
        <text x="45%" y="45%" font-family="sans-serif"
              font-size="${Math.floor(LOGO_SIZE * 0.45)}" fill="black"
              text-anchor="middle" dominant-baseline="central">${escapeXml(initials)}</text>
      </svg>`.trim(),
    );
  }

  function fontSizeFor(maxLineLength) {
    if (maxLineLength <= 6) return 10;
    if (maxLineLength <= 12) return 7;
    if (maxLineLength <= 16) return 5;
    return 7;
  }

  // Full studio name wrapped onto up to three lines.
  function namePlaceholder(text) {
    let lines = [];
    let current = "";
    for (const word of text.split(/\s+/)) {
      const test = current ? current + " " + word : word;
      if (test.length > 8 && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
    if (lines.length > 3) {
      lines = [lines[0], lines[1], lines.slice(2).join(" ")];
    }

    const fontSize = fontSizeFor(Math.max(...lines.map((l) => l.length)));
    const lineHeight = fontSize + 2;
    const startY = (LOGO_SIZE - lines.length * lineHeight) / 2 + fontSize;

    const textSvg = lines
      .map(
        (line, i) =>
          `<text x="50%" y="${startY + i * lineHeight}" font-family="sans-serif"
                 font-size="${fontSize}" fill="white"
                 text-anchor="middle">${escapeXml(line)}</text>`,
      )
      .join("");

    return svgToDataUri(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${LOGO_SIZE} ${LOGO_SIZE}">
        <rect width="100%" height="100%" fill="transparent" rx="4" ry="4"/>
        ${textSvg}
      </svg>`.trim(),
    );
  }

  function createPlaceholder(name, cfg) {
    const text = (name || "Unknown").trim();
    return cfg.useInitials
      ? initialsPlaceholder(text, cfg)
      : namePlaceholder(text);
  }

  // ===================================================================
  // 4. LOGO CLASSIFICATION (shape classes used by the CSS padding rules)
  // ===================================================================
  function normalizeStudioName(name) {
    return (name || "")
      .toLowerCase()
      .replace(/logo$/i, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  // -> some of: logo-wide | logo-tall | logo-square, logo-skinny | logo-fat
  function classify(img, name, overrides) {
    const w = img.naturalWidth || LOGO_SIZE;
    const hgt = img.naturalHeight || LOGO_SIZE;
    const ratio = w / hgt;
    const fill = Math.min(w, hgt) / Math.max(w, hgt);

    const set = new Set();
    set.add(
      ratio > 1.1 ? "logo-wide" : ratio < 0.75 ? "logo-tall" : "logo-square",
    );
    if (fill < 0.28) set.add("logo-skinny");
    else if (fill > 0.4) set.add("logo-fat");

    const o = overrides[normalizeStudioName(name)];
    if (o) {
      (o.remove || []).forEach((c) => set.delete(c));
      (o.force || []).forEach((c) => set.add(c));
    }
    return [...set];
  }

  // Classes for a logo <img>, updated when it loads (skips no-op updates).
  function useLogoClasses(name, cfg) {
    const [cls, setCls] = React.useState([]);
    const onLoad = (e) => {
      const next = classify(e.currentTarget, name, cfg.studioOverrides);
      setCls((prev) => (prev.join() === next.join() ? prev : next));
    };
    return [cls, onLoad];
  }

  // ===================================================================
  // 5. COMPONENTS
  // ===================================================================

  // ---- Studio logo on scene/gallery cards ----
  function CardStudioLogo({ studio }) {
    const cfg = useCfg();
    const [cls, onLoad] = useLogoClasses(studio?.name, cfg);
    const isDefault =
      !studio?.image_path || studio.image_path.includes("default=true");
    const src = React.useMemo(
      () =>
        !studio
          ? null
          : isDefault
            ? createPlaceholder(studio.name, cfg)
            : studio.image_path,
      [studio?.name, studio?.image_path, isDefault, cfg],
    );
    if (!studio) return null;

    const className = [isDefault && placeholderClass(cfg), ...cls]
      .filter(Boolean)
      .join(" ");

    return h(
      "div",
      { className: "studio-thumb" },
      h(
        Link,
        { to: `/studios/${studio.id}` },
        h("img", { src, alt: studio.name, className, onLoad }),
      ),
    );
  }

  // ---- Date | popover buttons row (one component per card type) ----
  function makeDateRow(popoversName, itemKey, dateClass) {
    return function DateRow(props) {
      const Popovers = PluginApi.components[popoversName];
      const { date } = props[itemKey];
      return h(
        "div",
        { className: "card-date-row", ref: snapRef },
        date && h("span", { className: dateClass }, date),
        h("span", { className: "card-date-separator" }, "|"),
        h(Popovers, props),
      );
    };
  }
  const SceneDateRow = makeDateRow(
    "SceneCard.Popovers",
    "scene",
    "scene-card__date",
  );
  const GalleryDateRow = makeDateRow(
    "GalleryCard.Popovers",
    "gallery",
    "gallery-card__date",
  );
  const ImageDateRow = makeDateRow(
    "ImageCard.Popovers",
    "image",
    "image-card__date",
  );

  // ---- Snap date rows to the device-pixel grid ----
  const snapRows = new Set();
  let snapQueued = false;

  function snapRowsToPixelGrid() {
    snapQueued = false;
    const dpr = window.devicePixelRatio || 1;
    const rows = [...snapRows].filter((el) => {
      if (!el.isConnected) snapRows.delete(el);
      return el.isConnected;
    });

    // read everything first, then write (no layout thrash)
    const shifts = rows.map((el) => {
      const base = el.getBoundingClientRect().top - (el._snapY || 0); // un-shifted top
      let frac = (((base * dpr) % 1) + 1) % 1;
      if (frac < 0.001 || frac > 0.999) frac = 0;
      return -frac / dpr;
    });
    rows.forEach((el, i) => {
      el._snapY = shifts[i];
      el.style.transform = shifts[i] ? `translateY(${shifts[i]}px)` : "";
    });
  }

  function queueSnap() {
    if (!snapQueued) {
      snapQueued = true;
      requestAnimationFrame(snapRowsToPixelGrid);
    }
  }

  function snapRef(el) {
    if (!el) return;
    snapRows.add(el);
    queueSnap();
  }

  window.addEventListener("resize", queueSnap);
  new ResizeObserver(queueSnap).observe(document.body);

  // ---- Blurred background wrapper (display: contents, CSS does the rest) ----
  function BlurWrap({ src, children }) {
    const cfg = useCfg();
    if (!cfg.blurredBackground) return children;
    return h(
      "div",
      {
        className: "scene-blur",
        style: {
          display: "contents",
          "--scene-bg": src ? `url("${src}")` : "none",
        },
      },
      children,
    );
  }

  // ---- Studio card image: placeholder when the studio has no logo ----
  function StudioCardImage({ image }) {
    const cfg = useCfg();
    const { src, alt } = image.props;
    const isDefault = !!src && src.includes("default=true");
    const placeholder = React.useMemo(
      () => (isDefault ? createPlaceholder(alt, cfg) : null),
      [isDefault, alt, cfg],
    );
    if (!isDefault) return image;
    return React.cloneElement(image, { src: placeholder });
  }

  // ---- Studio page header logo (wraps DetailImage) ----
  // Always calls `original` so DetailImage's hooks keep a stable order.
  function StudioDetailImage({ props, original }) {
    const cfg = useCfg();
    const { src, alt, className } = props;
    const isStudioDefault =
      typeof src === "string" &&
      typeof className === "string" &&
      /\blogo\b/.test(className) &&
      src.includes("/studio/") &&
      src.includes("default=true");
    const placeholder = React.useMemo(
      () => (isStudioDefault ? createPlaceholder(alt, cfg) : null),
      [isStudioDefault, alt, cfg],
    );
    if (!isStudioDefault) return original(props);
    return original({
      ...props,
      src: placeholder,
      className: `${className} ${placeholderClass(cfg)}`,
    });
  }

  // ---- Scene page header logo ----
  // Stock markup is kept when the studio has a logo or "show studio as text" is on.
  function PageStudioLogo({ stock, studio, showText }) {
    const cfg = useCfg();
    const [cls, onLoad] = useLogoClasses(studio?.name, cfg);
    const hasLogo =
      !showText &&
      !!studio?.image_path &&
      !studio.image_path.endsWith("default=true");
    const useStock = !studio || showText || hasLogo;
    const src = React.useMemo(
      () => (useStock ? null : createPlaceholder(studio.name, cfg)),
      [useStock, studio?.name, cfg],
    );
    if (useStock) return stock;

    return h(
      "h1",
      { className: "text-center studio-logo" },
      h(
        Link,
        { to: `/studios/${studio.id}` },
        h("img", {
          src,
          alt: studio.name,
          className: [placeholderClass(cfg), ...cls].join(" "),
          onLoad,
        }),
      ),
    );
  }

  // Find <StudioLogo studio showText /> in ScenePage's output.
  // Component names are minified, so match on props instead.
  function replaceStudioLogo(node) {
    if (Array.isArray(node)) {
      const out = node.map(replaceStudioLogo);
      return out.every((x, i) => x === node[i]) ? node : out;
    }
    if (!React.isValidElement(node)) return node;

    const p = node.props || {};
    if (typeof node.type !== "string" && "studio" in p && "showText" in p) {
      return h(PageStudioLogo, {
        stock: node,
        studio: p.studio,
        showText: p.showText,
      });
    }

    if (p.children == null) return node;
    const kids = replaceStudioLogo(p.children);
    if (kids === p.children) return node;
    return React.cloneElement(
      node,
      undefined,
      ...(Array.isArray(kids) ? kids : [kids]),
    );
  }

  // ---- Inline performer rating (star + value in the title row) ----
  const STAR_STEP = { full: 1, half: 0.5, quarter: 0.25, tenth: 0.1 };

  // Mirrors Stash's rating systems: stars = rating100 / 20 rounded to the
  // chosen precision, decimal = rating100 / 10. Unknown precision -> tenth.
  function formatRating(rating100, { type, starPrecision }) {
    if (type === "decimal") return (rating100 / 10).toFixed(1);
    const step = STAR_STEP[starPrecision] ?? 0.1;
    const stars = Math.round(rating100 / 20 / step) * step;
    return String(+stars.toFixed(2)); // 1 | 1.5 | 3.25 | 3.1
  }

  // --rating-color-N exists for N = 2, 4 ... 20 (one per half star);
  // finer ratings snap to the nearest one.
  function ratingColorKey(rating100) {
    return Math.min(20, Math.max(2, 2 * Math.round(rating100 / 10)));
  }

  // The rating span (null when the toggle is off or the performer is unrated).
  function PerformerInlineRating({ performer }) {
    const cfg = useCfg();
    const opts = useRatingOptions();
    const rating = performer?.rating100;
    if (!cfg.inlinePerformerRating || !rating) return null;

    return h(
      "span",
      { className: "rating-inline" },
      h(
        "span",
        {
          className: "rating-inline__star",
          style: { color: `var(--rating-color-${ratingColorKey(rating)})` },
        },
        "\u2605",
      ),
      h("span", null, formatRating(rating, opts)),
    );
  }

  // ---- Tag/studio overlay cards: grids ----
  // Stock: tags [280, 340, 480, 640], studios [280, 340, 420, 560]. Edit freely;
  // rows still fill exactly.
  const ZOOM_WIDTHS = {
    tag: [280, 390, 500, 640],
    studio: [280, 340, 420, 560],
  };

  // same fit as Stash: whole number of cards per row, stretched to fill it
  function fitCardWidth(containerWidth, preferred) {
    const usable = containerWidth - 30; // container padding
    const perRow = Math.ceil(usable / preferred);
    return usable / perRow - 10; // card margin
  }

  function useContainerWidth() {
    const ref = React.useRef(null);
    const [width, setWidth] = React.useState(0);
    React.useEffect(() => {
      const el = ref.current;
      if (!el) return;
      const ro = new ResizeObserver(([entry]) => {
        const w =
          entry.contentBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
        setWidth((prev) => (Math.abs(prev - w) > 20 ? w : prev)); // ignore scrollbar jitter
      });
      ro.observe(el);
      return () => ro.disconnect();
    }, []);
    return [ref, width];
  }

  // kind: "tag" | "studio"; renderCard builds one card from (item, props)
  function makeGridOverride(kind, itemsKey, renderCard) {
    const widths = ZOOM_WIDTHS[kind];
    const cardName = kind === "tag" ? "TagCard" : "StudioCard";

    return function GridOverride(props) {
      const { selectedIds, zoomIndex, onSelectChange } = props;
      const Card = PluginApi.components[cardName];
      const [ref, containerWidth] = useContainerWidth();

      const preferred = widths[zoomIndex];
      const mobile = window.matchMedia("(max-width: 768px)").matches;
      const cardWidth =
        mobile || preferred === undefined
          ? undefined
          : containerWidth
            ? fitCardWidth(containerWidth, preferred)
            : preferred;

      return h(
        "div",
        { className: "row justify-content-center", ref },
        props[itemsKey].map((item) =>
          h(Card, {
            key: item.id,
            cardWidth,
            zoomIndex,
            selecting: selectedIds.size > 0,
            selected: selectedIds.has(item.id),
            onSelectedChanged: (selected, shiftKey) =>
              onSelectChange(item.id, selected, shiftKey),
            ...renderCard(item, props),
          }),
        ),
      );
    };
  }

  const TagGridOverride = makeGridOverride("tag", "tags", (tag) => ({ tag }));
  const StudioGridOverride = makeGridOverride(
    "studio",
    "studios",
    (studio, props) => ({ studio, hideParent: props.fromParent }),
  );

  // Stock grid as its own component, so the gate's hook order never changes.
  function StockGrid({ original, props }) {
    return original(props);
  }

  function OverlayGridGate({ kind, Override, original, props }) {
    const cfg = useCfg();
    const on = kind === "tag" ? cfg.overlayTagCards : cfg.overlayStudioCards;
    return on ? h(Override, props) : h(StockGrid, { original, props });
  }

  // ===================================================================
  // 6. CARD PATCHES
  // ===================================================================

  // ---- Scene + gallery details: logo, then date | popovers, then stock details ----
  function patchDetails(name, itemKey, DateRow) {
    PluginApi.patch.instead(name, function (props, _, original) {
      return h(
        React.Fragment,
        null,
        h(CardStudioLogo, { studio: props[itemKey].studio }),
        h(DateRow, props),
        original(props),
      );
    });
  }
  patchDetails("SceneCard.Details", "scene", SceneDateRow);
  patchDetails("GalleryCard.Details", "gallery", GalleryDateRow);
  patchDetails("ImageCard.Details", "image", ImageDateRow);

  // ---- Marker details: scene link first, then time | popovers ----
  PluginApi.patch.instead(
    "SceneMarkerCard.Details",
    function (props, _, original) {
      const el = original(props);
      const Popovers = PluginApi.components["SceneMarkerCard.Popovers"];
      const kids = React.Children.toArray(el?.props?.children);

      // Stock layout changed: leave it alone, but keep the popovers visible.
      if (kids.length !== 2) {
        return h(React.Fragment, null, el, h(Popovers, props));
      }

      const [time, scene] = kids;
      return h(
        "div",
        { className: el.props.className },
        scene,
        h(
          "div",
          { className: "card-date-row", ref: snapRef },
          time,
          h("span", { className: "card-date-separator" }, "|"),
          h(Popovers, props),
        ),
      );
    },
  );

  // ---- Blurred background (scene + marker previews) ----
  PluginApi.patch.after("SceneCard.Image", function (props, ...rest) {
    return h(
      BlurWrap,
      { src: props.scene.paths?.screenshot },
      rest[rest.length - 1],
    );
  });
  PluginApi.patch.after("SceneMarkerCard.Image", function (props, ...rest) {
    return h(BlurWrap, { src: props.marker.screenshot }, rest[rest.length - 1]);
  });

  // ---- GridCard: per-card-type prop tweaks ----
  // Each helper returns new props, or null to leave the card untouched.

  // Group/performer: popover buttons move onto the thumbnail (via overlays).
  function splitPopovers(popovers) {
    const kids = React.Children.toArray(popovers?.props?.children);
    const group = kids.find((k) => k?.props?.className === "card-popovers");
    if (!group) return null;
    return { group, rest: kids.filter((k) => k !== group) };
  }

  function moveButtonsToThumbnail(props) {
    const parts = splitPopovers(props.popovers);
    if (!parts) return null;
    return {
      ...props,
      overlays: h(React.Fragment, null, props.overlays, parts.group),
      popovers: parts.rest.length
        ? h(React.Fragment, null, ...parts.rest)
        : null,
    };
  }

  // Studio cards: placeholder for missing logos.
  function swapStudioCardImage(props) {
    if (!props.image?.props?.src?.includes("default=true")) return null;
    return { ...props, image: h(StudioCardImage, { image: props.image }) };
  }

  // Scene/gallery/marker: state classes for the CSS, and drop the stock
  // popovers (DateRow renders them inside the details instead).
  function addStateClasses(props) {
    const el = props.details?.props;
    const item = el?.scene || el?.gallery || el?.image || el?.marker;
    if (!item) return null;

    const className = el.marker
      ? props.className
      : [
          props.className,
          item.studio ? "has-studio" : "no-studio",
          item.date ? "has-date" : "no-date",
          item.details ? "" : "no-description",
        ]
          .filter(Boolean)
          .join(" ");
    return { ...props, className, popovers: null };
  }

  // Tag/studio overlay: class for the CSS, popover buttons onto the thumbnail,
  // details wrapped in a reveal container (the CSS animates it on hover).
  function overlayCard(props) {
    const base = moveButtonsToThumbnail(props) || props;
    const next = { ...base, className: `${base.className || ""} overlay-card` };
    if (base.details) {
      next.details = h(
        "div",
        { className: "oc-reveal" },
        h("div", { className: "oc-reveal__inner" }, base.details),
      );
    }
    return next;
  }

  // Performer: buttons onto the thumbnail; state class for the inline rating
  // (the CSS hides the stock rating banner under it).
  function tweakPerformerCard(props, cfg) {
    const next = moveButtonsToThumbnail(props);
    if (!cfg.inlinePerformerRating) return next;
    const base = next || props;
    return { ...base, className: `${base.className || ""} inline-rating` };
  }

  PluginApi.patch.before("GridCard", function (...args) {
    const [props, ...rest] = args;
    const cfg = useCfg(); // runs inside GridCard's render; always called
    const cn = props.className || "";

    let next = null;
    if (/\bperformer-card\b/.test(cn)) next = tweakPerformerCard(props, cfg);
    else if (/\bgroup-card\b/.test(cn)) next = moveButtonsToThumbnail(props);
    else if (/\btag-card\b/.test(cn)) {
      if (cfg.overlayTagCards) next = overlayCard(props);
    } else if (/\bstudio-card\b/.test(cn)) {
      next = swapStudioCardImage(props);
      if (cfg.overlayStudioCards) next = overlayCard(next || props);
    } else if (/\b(scene|gallery|image|scene-marker)-card\b/.test(cn))
      next = addStateClasses(props);

    return next ? [next, ...rest] : args;
  });

  // ---- Performer card: inline rating in the title row ----
  // The <h5> holds pretitleIcon (gender icon) + TruncatedText(title). The title
  // prop is only the text, so the rating rides along with pretitleIcon: both end
  // up as direct children of the row, and the CSS moves it to the right edge.
  //
  // Other plugins may wrap the card (PerformerPopovers does on detail pages and
  // keeps the real card in `original`), so find the GridCard element inside the
  // result instead of assuming the result is the card.
  function addInlineRating(node, performer, depth = 0) {
    if (!React.isValidElement(node) || depth > 3) return node;
    const p = node.props || {};

    // the GridCard element
    if ("image" in p && "popovers" in p) {
      return React.cloneElement(node, {
        pretitleIcon: h(
          React.Fragment,
          null,
          p.pretitleIcon,
          h(PerformerInlineRating, { performer }),
        ),
      });
    }

    // a wrapper: look through its element-valued props (e.g. `original`)
    for (const key of Object.keys(p)) {
      const v = p[key];
      if (!React.isValidElement(v)) continue;
      const r = addInlineRating(v, performer, depth + 1);
      if (r !== v) return React.cloneElement(node, { [key]: r });
    }
    return node;
  }

  PluginApi.patch.after("PerformerCard", function (props, ...rest) {
    return addInlineRating(rest[rest.length - 1], props.performer);
  });

  // ---- Tag/studio card grids: custom zoom widths (when the overlay is on) ----
  PluginApi.patch.instead("TagCardGrid", function (props, _, original) {
    return h(OverlayGridGate, {
      kind: "tag",
      Override: TagGridOverride,
      original,
      props,
    });
  });
  PluginApi.patch.instead("StudioCardGrid", function (props, _, original) {
    return h(OverlayGridGate, {
      kind: "studio",
      Override: StudioGridOverride,
      original,
      props,
    });
  });

  // ===================================================================
  // 7. PAGE PATCHES
  // ===================================================================

  // Studio page header logo
  PluginApi.patch.instead("DetailImage", function (props, _, original) {
    return h(StudioDetailImage, { props, original });
  });

  // Scene page header logo
  PluginApi.patch.after("ScenePage", function (props, ...rest) {
    return replaceStudioLogo(rest[rest.length - 1]);
  });

  // ===================================================================
  // 8. DOM FALLBACK: gallery + image page headers
  //    (GalleryPage/ImagePage aren't patchable.)
  //    Only touches headers showing the text fallback (no logo <img>).
  // ===================================================================
  (function watchPageHeaders() {
    const SEL =
      ".gallery-header-container h1.studio-logo, .image-header-container h1.studio-logo";
    let queued = false;

    function fix() {
      queued = false;
      if (!/^\/(galleries|images)\//.test(location.pathname)) return;

      document.querySelectorAll(SEL).forEach(async (h1) => {
        if (h1.dataset.studioLogoProcessed) return;
        const anchor = h1.querySelector("a");
        const nameEl = h1.querySelector(".studio-name");
        if (!anchor || !nameEl) return; // real logo: leave alone

        h1.dataset.studioLogoProcessed = "true"; // claim before awaiting
        const name = nameEl.textContent.trim() || "Unknown";
        const cfg = await loadCfg();

        // React may have re-rendered while we waited.
        if (!anchor.isConnected) {
          delete h1.dataset.studioLogoProcessed;
          return;
        }

        const img = document.createElement("img");
        img.alt = name;
        img.classList.add(placeholderClass(cfg));
        img.onload = () =>
          img.classList.add(...classify(img, name, cfg.studioOverrides));
        img.src = createPlaceholder(name, cfg);
        anchor.replaceChildren(img);
      });
    }

    new MutationObserver(() => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(fix);
      }
    }).observe(document.body, { childList: true, subtree: true });
  })();

  // ===================================================================
  // 9. TITLE HOVER: EXPAND / SCROLL
  //    Timing lives in the CSS variables (--tle-*). One delegated
  //    mouseover/mouseout pair; per-title state kept in a WeakMap.
  // ===================================================================
  const TITLE_SEL = ".card-section-title .TruncatedText";

  // card class -> [expandKey, scrollKey]
  const TITLE_CARD_TYPES = {
    "scene-card": ["expandTitleScene", "scrollTitleScene"],
    "gallery-card": ["expandTitleGallery", "scrollTitleGallery"],
    "group-card": ["expandTitleGroup", "scrollTitleGroup"],
    "studio-card": ["expandTitleStudio", "scrollTitleStudio"],
  };

  // per mode: the class that swaps in the unclamped state, the class that
  // starts the movement, and the CSS variable holding the return duration
  const TITLE_MODES = {
    expand: { open: "tle-open", go: "tle-grown", back: "--tle-grow" },
    scroll: { open: "tle-scroll", go: "tle-scrolling", back: "--tle-back" },
  };
  const TITLE_CLASSES = [
    "tle-active",
    "tle-pending",
    "tle-fading",
    "tle-open",
    "tle-grown",
    "tle-scroll",
    "tle-scrolling",
  ];
  const TITLE_VARS = [
    "--tle-from",
    "--tle-to",
    "--tle-h",
    "--tle-w",
    "--tle-dist",
  ];
  const titleState = new WeakMap();

  // "expand" | "scroll" | null for this card (scroll wins over expand)
  function titleMode(card, cfg) {
    for (const [cls, [expandKey, scrollKey]] of Object.entries(
      TITLE_CARD_TYPES,
    )) {
      if (card.classList.contains(cls)) {
        return cfg[scrollKey] ? "scroll" : cfg[expandKey] ? "expand" : null;
      }
    }
    return null;
  }

  function cssMs(el, name) {
    const v = getComputedStyle(el).getPropertyValue(name).trim();
    return v.endsWith("ms") ? parseFloat(v) : parseFloat(v) * 1000;
  }

  // The scroll CSS only applies to cards whose title is one line
  // (.lines-actual-1), so measure when the hover starts.
  function tagLinesNow(card, el) {
    if (el.classList.contains("tle-active")) return;
    const lh = parseFloat(getComputedStyle(el).lineHeight) || 16;
    const lines = Math.max(
      1,
      Math.round(el.getBoundingClientRect().height / lh),
    );
    [...card.classList].forEach((c) => {
      if (c.startsWith("lines-actual-")) card.classList.remove(c);
    });
    card.classList.add(`lines-actual-${lines}`);
  }

  // Is the title actually truncated? Also stores the measurements the CSS uses.
  function measureTitle(el) {
    const r = el.getBoundingClientRect();
    el.style.setProperty("--tle-from", r.height + "px");
    el.classList.add("tle-open"); // lifts the clamp (no transition yet)
    const full = el.scrollHeight;
    el.classList.remove("tle-open");
    if (full <= r.height + 1) {
      el.style.removeProperty("--tle-from");
      return false;
    }
    el.style.setProperty("--tle-to", full + "px");
    el.style.setProperty("--tle-h", r.height + "px");
    el.style.setProperty("--tle-w", r.width + "px");
    return true;
  }

  function finishTitle(el) {
    el.classList.remove(...TITLE_CLASSES);
    TITLE_VARS.forEach((v) => el.style.removeProperty(v));
  }

  function enterTitle(el, mode) {
    let s = titleState.get(el);
    if (!s) {
      s = {};
      titleState.set(el, s);
    }
    clearTimeout(s.timer);
    const m = TITLE_MODES[mode];

    // Re-entered while collapsing / fading back: resume.
    if (el.classList.contains(m.open)) {
      el.classList.remove("tle-fading", "tle-pending");
      el.classList.add(m.go);
      return;
    }
    if (el.classList.contains("tle-active")) finishTitle(el); // stale restore phase
    if (!measureTitle(el)) return;

    s.mode = mode;
    const delay = cssMs(el, "--tle-delay");
    const fade = cssMs(el, "--tle-fade");
    el.classList.add("tle-active", "tle-pending"); // dwell, then fade out

    s.timer = setTimeout(() => {
      el.classList.add(m.open); // swap while invisible
      if (mode === "scroll") {
        const dist = el.scrollWidth - el.clientWidth; // forces reflow
        if (dist <= 1) {
          restoreTitle(el, s);
          return;
        }
        el.style.setProperty("--tle-dist", dist);
      } else {
        el.getBoundingClientRect(); // commit before growing
      }
      el.classList.remove("tle-pending"); // fade in
      el.classList.add(m.go); // grow / scroll
    }, delay + fade);
  }

  function leaveTitle(el) {
    const s = titleState.get(el);
    if (!s || !el.classList.contains("tle-active")) return;
    clearTimeout(s.timer);
    const m = TITLE_MODES[s.mode];

    // Left during the dwell: nothing moved yet.
    if (!el.classList.contains(m.open)) {
      el.classList.remove("tle-pending");
      s.timer = setTimeout(() => finishTitle(el), cssMs(el, "--tle-fade") + 50);
      return;
    }
    el.classList.remove(m.go); // shrink / scroll back
    s.timer = setTimeout(() => restoreTitle(el, s), cssMs(el, m.back));
  }

  function restoreTitle(el, s) {
    const m = TITLE_MODES[s.mode];
    const fade = cssMs(el, "--tle-fade");
    el.classList.add("tle-fading");
    s.timer = setTimeout(() => {
      el.classList.remove(m.open); // clamp returns while invisible
      el.getBoundingClientRect();
      el.classList.remove("tle-fading", "tle-pending"); // fade in
      s.timer = setTimeout(() => finishTitle(el), fade + 50);
    }, fade);
  }

  function setupTitleExpand(cfg) {
    if (!TITLE_KEYS.some((k) => cfg[k])) return;
    if (!window.matchMedia("(hover: hover)").matches) return;

    document.body.classList.add("title-expand-hover");

    const handler = (fn) => (e) => {
      const card = e.target.closest?.(".card");
      if (!card) return;
      const mode = titleMode(card, cfg);
      if (!mode) return;
      if (e.relatedTarget && card.contains(e.relatedTarget)) return;
      card.querySelectorAll(TITLE_SEL).forEach((el) => {
        if (fn === enterTitle) tagLinesNow(card, el);
        fn(el, mode);
      });
    };
    document.addEventListener("mouseover", handler(enterTitle));
    document.addEventListener("mouseout", handler(leaveTitle));
  }

  // ===================================================================
  // 10. INIT
  // ===================================================================
  loadCfg().then(setupTitleExpand);
})();
