(function () {
  "use strict";

  const { React, GQL, patch, libraries, utils, hooks } = PluginApi;

  // Performer ID from the row's key, falling back to a /performers/<id> link in its children
  function getId(el) {
    if (el.key && /^\d+$/.test(el.key)) return el.key;
    const find = (n) => {
      if (!n || typeof n !== "object") return null;
      if (Array.isArray(n)) return n.map(find).find(Boolean) ?? null;
      const m =
        typeof n.props?.to === "string" &&
        n.props.to.match(/\/performers\/(\d+)/);
      return m ? m[1] : find(n.props?.children);
    };
    return find(el.props.children);
  }

  const PRECISION = { full: 1, half: 0.5, quarter: 0.25, tenth: 0.1 };

  function round(value, step) {
    const inv = 1 / step;
    return Math.round(value * inv) / inv;
  }

  // Same scheme as Stash's RatingBanner: legacy (full stars) -> rating-<stars>,
  // anything else -> rating-100-<rating100 / 5, truncated>
  function ratingClass(rating100, opts) {
    const { type = "stars", starPrecision = "full" } = opts ?? {};
    if (type === "stars" && starPrecision === "full") {
      return `rating-${round(rating100 / 20, PRECISION.full)}`;
    }
    return `rating-100-${Math.trunc(rating100 / 5)}`;
  }

  const PLUGIN_ID = "SW_Performer Popovers-dev";

  // Plugin config key "imageOverrides" (JSON string, written by the editor; not a visible setting):
  // {"30": {"x": 50, "y": 10, "zoom": 2, "rotate": 0, "fit": "cover"}}
  // x/y = pan position in % (0 = image edge aligned with circle edge, 100 = opposite edge)
  function readOverrides(cfg) {
    try {
      const raw = cfg?.configuration?.plugins?.[PLUGIN_ID]?.imageOverrides;
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  // Setting "previewTrigger": open the editor from a popover-style preview next to the
  // performer name instead of the crop button on the header image
  const isPreviewTrigger = (cfg) =>
    !!cfg?.configuration?.plugins?.[PLUGIN_ID]?.previewTrigger;

  // Top-rated performers (rating100 === 100, whatever the rating system) have close-up images
  const TOP_RATED = { x: 50, y: 50, zoom: 1, rotate: 0, fit: "contain" };
  const tierDefaults = (rating100) => (rating100 === 100 ? TOP_RATED : {});

  // Precedence: CSS defaults -> tier defaults -> per-performer override
  function overrideStyle(cfg, id, rating100) {
    const o = { ...tierDefaults(rating100), ...readOverrides(cfg)[id] };
    const style = {};
    if (Number.isFinite(o?.x)) style["--ppi-x"] = `${o.x}%`;
    if (Number.isFinite(o?.y)) style["--ppi-y"] = `${o.y}%`;
    if (Number.isFinite(o?.zoom)) style["--ppi-zoom"] = o.zoom;
    if (Number.isFinite(o?.rotate)) style["--ppi-rotate"] = `${o.rotate}deg`;
    if (o?.fit === "contain" || o?.fit === "cover") style["--ppi-fit"] = o.fit;
    return style;
  }

  function PerformerRow({ el, id }) {
    const { data } = GQL.useFindPerformerQuery({ variables: { id } });
    const { data: cfg } = GQL.useConfigurationQuery();
    const p = data?.findPerformer;
    const ratingOpts = cfg?.configuration?.ui?.ratingSystemOptions;

    const classes = [el.props.className];
    if (p && cfg) {
      if (p.gender)
        classes.push(`gender-${p.gender.toLowerCase().replace(/_/g, "-")}`);
      classes.push(
        p.rating100 ? ratingClass(p.rating100, ratingOpts) : "rating-none",
      );
    }
    const style = cfg
      ? {
          ...el.props.style,
          ...overrideStyle(cfg, id, p?.rating100),
          order: -(p?.rating100 ?? 0),
        }
      : el.props.style;
    return React.cloneElement(el, { className: classes.join(" "), style });
  }

  function wrap(node) {
    if (!React.isValidElement(node)) return node;
    if (!String(node.props.className ?? "").includes("performer-tag-container"))
      return node;
    const id = getId(node);
    return id
      ? React.createElement(PerformerRow, { key: node.key, el: node, id })
      : node;
  }

  patch.before("HoverPopover", function (props) {
    const { content } = props;
    if (!content) return [props];
    return [
      {
        ...props,
        content: Array.isArray(content) ? content.map(wrap) : wrap(content),
      },
    ];
  });

  // ---------- Popover image editor (performer page) ----------
  const { Modal, Button } = libraries.Bootstrap;
  const { FontAwesomeIcon } = libraries.ReactFontAwesome;
  const { faCrop } = libraries.FontAwesomeSolid;
  const h = React.createElement;

  const DEFAULTS = { x: 50, y: 2, zoom: 2.5, rotate: 0, fit: "cover" }; // keep in sync with PerformerPopoverInfo.css
  const defaultsFor = (rating100) => ({
    ...DEFAULTS,
    ...tierDefaults(rating100),
  });
  const cropVarsFor = (v) => ({
    "--ppi-x": `${v.x}%`,
    "--ppi-y": `${v.y}%`,
    "--ppi-zoom": v.zoom,
    "--ppi-rotate": `${v.rotate}deg`,
    "--ppi-fit": v.fit,
  });
  const PREVIEW = 240; // px, diameter of the editing circle
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function ImageEditor({ performer, onHide }) {
    const Toast = hooks.useToast();
    const { data: cfg } = GQL.useConfigurationQuery();
    const [configurePlugin, { loading }] =
      utils.StashService.useConfigurePlugin();

    const [v, setV] = React.useState(() => ({
      ...defaultsFor(performer.rating100),
      ...readOverrides(cfg)[performer.id],
    }));
    const [dims, setDims] = React.useState(null);
    const drag = React.useRef(null);
    const src = performer.image_path;
    const hasOverride = !!readOverrides(cfg)[performer.id];

    // Same rating class as the popover rows, so theme rules keyed on it apply here too
    const ratingCls = performer.rating100
      ? ratingClass(
          performer.rating100,
          cfg?.configuration?.ui?.ratingSystemOptions,
        )
      : "rating-none";
    const cropCls = `performer-tag-container ${ratingCls}`;

    // How far the zoomed image overflows the circle on one axis (px)
    function slack(axis) {
      if (!dims) return 0;
      const cover = (v.fit === "contain" ? Math.min : Math.max)(
        PREVIEW / dims.w,
        PREVIEW / dims.h,
      );
      return (axis === "x" ? dims.w : dims.h) * cover * v.zoom - PREVIEW;
    }

    function onPointerDown(e) {
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { px: e.clientX, py: e.clientY, x: v.x, y: v.y };
    }

    function onPointerMove(e) {
      const d = drag.current;
      if (!d) return;
      const sx = slack("x");
      const sy = slack("y");
      // undo the rotation so the drag maps onto the image's own axes
      const a = (v.rotate * Math.PI) / 180;
      const dx = e.clientX - d.px;
      const dy = e.clientY - d.py;
      const ix = dx * Math.cos(a) + dy * Math.sin(a);
      const iy = -dx * Math.sin(a) + dy * Math.cos(a);
      setV((prev) => ({
        ...prev,
        x: sx > 1 ? clamp(d.x - (ix / sx) * 100, 0, 100) : prev.x,
        y: sy > 1 ? clamp(d.y - (iy / sy) * 100, 0, 100) : prev.y,
      }));
    }

    const endDrag = () => {
      drag.current = null;
    };

    function setField(key, value, min, max) {
      if (Number.isFinite(value))
        setV((prev) => ({ ...prev, [key]: clamp(value, min, max) }));
    }

    async function save() {
      const out = {
        x: round(v.x, 0.1),
        y: round(v.y, 0.1),
        zoom: round(v.zoom, 0.01),
        rotate: round(v.rotate, 0.1),
        fit: v.fit,
      };
      const overrides = { ...readOverrides(cfg) };
      const def = defaultsFor(performer.rating100);
      if (
        out.x === def.x &&
        out.y === def.y &&
        out.zoom === def.zoom &&
        out.rotate === def.rotate &&
        out.fit === def.fit
      ) {
        delete overrides[performer.id];
      } else {
        overrides[performer.id] = out;
      }
      try {
        const current = cfg?.configuration?.plugins?.[PLUGIN_ID] ?? {};
        await configurePlugin({
          variables: {
            plugin_id: PLUGIN_ID,
            input: { ...current, imageOverrides: JSON.stringify(overrides) },
          },
        });
        Toast.success("Popover image saved");
        onHide();
      } catch (e) {
        Toast.error(e);
      }
    }

    const cropVars = cropVarsFor(v);

    const field = (label, key, min, max, step) =>
      h(
        "div",
        { className: "ppi-field", key },
        h("label", null, label),
        h("input", {
          type: "range",
          className: "custom-range",
          min,
          max,
          step,
          value: v[key],
          onChange: (e) => setField(key, e.target.valueAsNumber, min, max),
        }),
        h("input", {
          type: "number",
          className: "form-control form-control-sm",
          min,
          max,
          step,
          value: v[key],
          onChange: (e) => setField(key, e.target.valueAsNumber, min, max),
        }),
      );

    return h(
      Modal,
      { show: true, onHide, centered: true, size: "lg" },
      h(
        Modal.Header,
        { closeButton: true },
        h(
          Modal.Title,
          null,
          `Popover image: ${performer.name}`,
          hasOverride &&
            h(
              "span",
              {
                className: "badge badge-info ml-2 ppi-override-badge",
                title: "This performer has a saved crop",
              },
              "Custom crop",
            ),
        ),
      ),
      h(
        Modal.Body,
        null,
        h(
          "div",
          { className: "ppi-editor" },
          h(
            "div",
            {
              className: `ppi-crop ppi-crop-large ${cropCls}`,
              style: { ...cropVars, width: PREVIEW, height: PREVIEW },
              onPointerDown,
              onPointerMove,
              onPointerUp: endDrag,
              onPointerCancel: endDrag,
            },
            h("img", {
              className: "image-thumbnail",
              src,
              draggable: false,
              onLoad: (e) =>
                setDims({
                  w: e.target.naturalWidth,
                  h: e.target.naturalHeight,
                }),
            }),
          ),
          h(
            "div",
            { className: "ppi-editor-side" },
            field("X (%)", "x", 0, 100, 0.5),
            field("Y (%)", "y", 0, 100, 0.5),
            field("Zoom", "zoom", 1, 5, 0.05),
            field("Rotate (°)", "rotate", -180, 180, 0.5),
            h(
              "label",
              { className: "d-block mb-2" },
              h("input", {
                type: "checkbox",
                checked: v.fit === "contain",
                onChange: (e) =>
                  setV((prev) => ({
                    ...prev,
                    fit: e.target.checked ? "contain" : "cover",
                  })),
              }),
              " Show whole image (no crop)",
            ),
            h(
              "div",
              { className: "text-muted small mb-1" },
              "Drag the image to pan. Actual size:",
            ),
            h(
              "div",
              {
                className: `ppi-crop ppi-crop-actual ${cropCls}`,
                style: cropVars,
              },
              h("img", { className: "image-thumbnail", src, draggable: false }),
            ),
          ),
        ),
      ),
      h(
        Modal.Footer,
        null,
        h(
          Button,
          {
            variant: "secondary",
            className: "mr-auto",
            onClick: () => setV(defaultsFor(performer.rating100)),
          },
          "Reset",
        ),
        h(Button, { variant: "btn btn-danger", onClick: onHide }, "Cancel"),
        h(
          Button,
          {
            variant: "btn btn-success",
            onClick: save,
            disabled: loading || !cfg,
          },
          "Save",
        ),
      ),
    );
  }

  function EditorButton({ performer }) {
    const [open, setOpen] = React.useState(false);
    const { data: cfg } = GQL.useConfigurationQuery();
    if (isPreviewTrigger(cfg)) return null;
    return h(
      React.Fragment,
      null,
      h(
        "button",
        {
          type: "button",
          className: "minimal ppi-edit btn btn-primary",
          title: "Adjust popover image",
          onClick: () => setOpen(true),
        },
        h(FontAwesomeIcon, { icon: faCrop }),
      ),
      open && h(ImageEditor, { performer, onHide: () => setOpen(false) }),
    );
  }

  // Popover-style preview left of the performer name; acts as the editor trigger
  function TitleRow({ performer, children }) {
    const { data: cfg } = GQL.useConfigurationQuery();
    const [open, setOpen] = React.useState(false);
    if (!isPreviewTrigger(cfg) || !performer.image_path) return children;

    const values = {
      ...defaultsFor(performer.rating100),
      ...readOverrides(cfg)[performer.id],
    };
    const ratingCls = performer.rating100
      ? ratingClass(
          performer.rating100,
          cfg?.configuration?.ui?.ratingSystemOptions,
        )
      : "rating-none";

    return h(
      "div",
      { className: "ppi-title-row" },
      h(
        "button",
        {
          type: "button",
          className: `ppi-preview ppi-crop performer-tag-container ${ratingCls}`,
          title: "Adjust popover image",
          style: cropVarsFor(values),
          onClick: () => setOpen(true),
        },
        h("img", {
          className: "image-thumbnail",
          src: performer.image_path,
          draggable: false,
        }),
      ),
      children,
      open && h(ImageEditor, { performer, onHide: () => setOpen(false) }),
    );
  }

  // Rebuild a React element tree, replacing nodes for which fn returns an element
  function mapTree(node, fn) {
    if (Array.isArray(node)) {
      let changed = false;
      const out = node.map((n) => {
        const m = mapTree(n, fn);
        if (m !== n) changed = true;
        return m;
      });
      return changed ? out : node;
    }
    if (!React.isValidElement(node)) return node;
    const replacement = fn(node);
    if (replacement) return replacement;
    const kids = node.props.children;
    if (kids == null || typeof kids !== "object") return node;
    const mapped = mapTree(kids, fn);
    return mapped === kids
      ? node
      : React.cloneElement(node, { children: mapped });
  }

  // DetailTitle isn't patchable, so wrap it from PerformerPage's rendered tree
  patch.after("PerformerPage", function (props, ...rest) {
    const result = rest[rest.length - 1];
    if (!props.performer || !React.isValidElement(result)) return result;
    return mapTree(result, (node) =>
      node.props?.classNamePrefix === "performer" &&
      typeof node.props.name === "string"
        ? h(TitleRow, { key: "ppi-title", performer: props.performer }, node)
        : null,
    );
  });

  // Add the button to the performer page header image
  patch.after("PerformerHeaderImage", function (props, ...rest) {
    const result = rest[rest.length - 1];
    if (!props.activeImage || !React.isValidElement(result)) return result;
    return React.cloneElement(
      result,
      null,
      result.props.children,
      h(EditorButton, { key: "ppi-edit", performer: props.performer }),
    );
  });

  // ---------- Detail-page performer grid (scene / gallery / image) ----------
  // Settings: "replaceDetailCards" (on/off), "replaceMinCount" (replace when MORE than this
  // many performers match) and "replaceGenders" (comma separated, blank = every performer)
  const { Link } = libraries.ReactRouterDOM;

  // "Trans-Female", "TRANSGENDER_FEMALE" and "transgender female" all become "transgenderfemale"
  const genderKey = (g) =>
    String(g ?? "")
      .toLowerCase()
      .replace(/[^a-z]/g, "")
      .replace(/^trans(?!gender)/, "transgender");

  function replaceRule(cfg) {
    const c = cfg?.configuration?.plugins?.[PLUGIN_ID] ?? {};
    return {
      enabled: !!c.replaceDetailCards,
      min: Number(c.replaceMinCount) || 0,
      genders: new Set(
        String(c.replaceGenders ?? "")
          .split(",")
          .map(genderKey)
          .filter(Boolean),
      ),
    };
  }

  function shouldReplace(rule, performers) {
    if (!rule.enabled || !performers.length) return false;
    const count = rule.genders.size
      ? performers.filter((p) => rule.genders.has(genderKey(p.gender))).length
      : performers.length;
    return count > rule.min;
  }

  // Same markup and classes as a popover row, so the popover styling applies unchanged
  function PerformerTile({ performer, cfg }) {
    const rating = performer.rating100;
    const classes = [
      "performer-tag-container",
      performer.gender
        ? `gender-${performer.gender.toLowerCase().replace(/_/g, "-")}`
        : "",
      rating
        ? ratingClass(rating, cfg?.configuration?.ui?.ratingSystemOptions)
        : "rating-none",
    ]
      .filter(Boolean)
      .join(" ");
    const to = `/performers/${performer.id}`;

    return h(
      "div",
      { className: classes, style: overrideStyle(cfg, performer.id, rating) },
      h(
        Link,
        { className: "performer-tag", to },
        h("img", {
          className: "image-thumbnail",
          loading: "lazy",
          alt: performer.name ?? "",
          src: performer.image_path ?? "",
        }),
      ),
      h(
        "span",
        { className: "tag-item tag-link d-block badge badge-secondary" },
        h(Link, { to }, h("span", null, performer.name)),
      ),
    );
  }

  // rating first, then alphabetical
  const byRatingThenName = (a, b) =>
    (b.rating100 ?? 0) - (a.rating100 ?? 0) ||
    String(a.name).localeCompare(String(b.name));

  function PerformerGrid({ performers, cfg }) {
    const sorted = [...performers].sort(byRatingThenName);
    return h(
      "div",
      { className: "ppi-detail-grid" },
      sorted.map((p) => h(PerformerTile, { key: p.id, performer: p, cfg })),
    );
  }

  // The item's performers come from the same Find query the page uses (an Apollo cache hit)
  const DETAIL_PAGES = {
    scenes: { hook: utils.StashService.useFindScene, field: "findScene" },
    galleries: {
      hook: utils.StashService.useFindGallery,
      field: "findGallery",
    },
    images: { hook: utils.StashService.useFindImage, field: "findImage" },
  };

  const makeSwap = ({ hook, field }) =>
    function DetailSwap({ id, performer, ageFromDate, original }) {
      const { data } = hook(id);
      const { data: cfg } = GQL.useConfigurationQuery();
      const performers = data?.[field]?.performers ?? [];
      const replace = shouldReplace(replaceRule(cfg), performers);
      if (!replace && performers.length < 2) return original;
      // one card renders everything, the others render nothing
      if (performer.id !== performers[0].id) return null;
      if (replace) return h(PerformerGrid, { performers, cfg });
      // otherwise keep the real cards, sorted rating first then alphabetically
      const Card = PluginApi.components.PerformerCard;
      return h(
        React.Fragment,
        null,
        [...performers].sort(byRatingThenName).map((p) =>
          h(Card, {
            key: p.id,
            performer: p,
            ageFromDate,
            __ppiSorted: true,
          }),
        ),
      );
    };

  const DetailSwaps = Object.fromEntries(
    Object.entries(DETAIL_PAGES).map(([kind, def]) => [kind, makeSwap(def)]),
  );

  // Original hooks always run (we wrap the rendered result); only detail pages get the wrapper
  patch.after("PerformerCard", function (props, ...rest) {
    const result = rest[rest.length - 1];
    if (props.__ppiSorted) return result; // our own re-rendered cards
    const m = window.location.pathname.match(
      /\/(scenes|galleries|images)\/(\d+)(?:\/|$)/,
    );
    if (!m) return result;
    return h(DetailSwaps[m[1]], {
      id: m[2],
      performer: props.performer,
      ageFromDate: props.ageFromDate,
      original: result,
    });
  });
  // ---------- Scene-card performers (bottom left of the preview) ----------
  // Settings: "cardPerformers" (on/off), "cardPerformersMax" (1-4, blank = 4,
  // 0 = none) and "cardPerformersGenders" (comma separated, blank = every performer)
  const { useApolloClient } = libraries.Apollo;
  const CARD_MAX_CAP = 4;
  const CARD_POOL = 12; // performers looked at per scene (one cached query each)

  function cardRule(cfg) {
    const c = cfg?.configuration?.plugins?.[PLUGIN_ID] ?? {};
    const raw = c.cardPerformersMax;
    const n =
      raw === undefined || raw === null || raw === ""
        ? CARD_MAX_CAP
        : Number(raw);
    return {
      enabled: !!c.cardPerformers,
      max: Math.min(
        CARD_MAX_CAP,
        Math.max(0, Number.isFinite(n) ? Math.floor(n) : CARD_MAX_CAP),
      ),
      genders: new Set(
        String(c.cardPerformersGenders ?? "")
          .split(",")
          .map(genderKey)
          .filter(Boolean),
      ),
    };
  }

  // Full performer records (rating, gender, image) for the scene's first
  // CARD_POOL performers. Same query/variables as the popover rows, so the
  // Apollo cache is shared with them.
  function useCardPerformers(scenePerformers, enabled) {
    const client = useApolloClient();
    const ids = (scenePerformers ?? []).slice(0, CARD_POOL).map((p) => p.id);
    const key = ids.join(",");
    const [details, setDetails] = React.useState(null);

    React.useEffect(() => {
      if (!enabled || !ids.length || !GQL.FindPerformerDocument) {
        setDetails(null);
        return;
      }
      let alive = true;
      Promise.all(
        ids.map((id) =>
          client
            .query({ query: GQL.FindPerformerDocument, variables: { id } })
            .then((r) => r.data?.findPerformer)
            .catch(() => null),
        ),
      ).then((list) => alive && setDetails(list.filter(Boolean)));
      return () => {
        alive = false;
      };
    }, [key, enabled]);

    return details;
  }

  function CardPerformers({ scene }) {
    const { data: cfg } = GQL.useConfigurationQuery();
    const rule = cardRule(cfg);
    const details = useCardPerformers(
      scene?.performers,
      rule.enabled && rule.max > 0,
    );
    if (!rule.enabled || rule.max === 0 || !details) return null;

    const matching = details
      .filter(
        (p) => !rule.genders.size || rule.genders.has(genderKey(p.gender)),
      )
      .sort(byRatingThenName);
    if (!matching.length) return null;

    const shown = matching.slice(0, rule.max);
    const rest = matching.slice(rule.max);
    // every performer counts when no gender rule is set, so use the scene's full total
    const more = rule.genders.size
      ? rest.length
      : (scene.performers?.length ?? 0) - shown.length;

    const ratingOpts = cfg?.configuration?.ui?.ratingSystemOptions;
    const tile = (p) => {
      const cls = [
        "performer-tag-container",
        p.gender ? `gender-${p.gender.toLowerCase().replace(/_/g, "-")}` : "",
        p.rating100 ? ratingClass(p.rating100, ratingOpts) : "rating-none",
      ]
        .filter(Boolean)
        .join(" ");
      return h(
        "div",
        {
          key: p.id,
          className: cls,
          style: overrideStyle(cfg, p.id, p.rating100),
        },
        h(
          Link,
          {
            className: "performer-tag",
            to: `/performers/${p.id}`,
            title: p.name,
          },
          h("img", {
            className: "image-thumbnail",
            loading: "lazy",
            alt: p.name ?? "",
            src: p.image_path ?? "",
          }),
        ),
      );
    };

    return h(
      "div",
      { className: "ppi-card-performers" },
      shown.map(tile),
      more > 0 &&
        h(
          "span",
          {
            className: "ppi-card-more",
            title: rest.map((p) => p.name).join(", "),
          },
          `+${more}`,
        ),
    );
  }

  patch.after("SceneCard.Overlays", function (props, ...rest) {
    const result = rest[rest.length - 1];
    if (!props.scene) return result;
    return h(
      React.Fragment,
      null,
      result,
      h(CardPerformers, { scene: props.scene }),
    );
  });
})();
