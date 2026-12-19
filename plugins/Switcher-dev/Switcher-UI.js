/*
 * Switcher UI: builds the navbar dropdown and wires it to Switcher-core.js.
 * Must load after Switcher-core.js.
 *
 * Mounting : PluginApi.patch.before("MainNavBar.UtilityItems") renders a host
 *            element; the panel itself stays plain DOM (Coloris mutates the
 *            inputs, which React would fight). Falls back to injecting into
 *            .top-nav .navbar-buttons if the patch isn't available.
 * Startup  : the saved theme is applied as soon as data is loaded, without
 *            waiting for the navbar.
 */
(() => {
  "use strict";

  const core = window.ThemeSwitcherCore;
  if (!core) {
    console.error(
      "[Switcher] core not found; load Switcher-core.js before the UI file",
    );
    return;
  }
  const {
    CONFIG,
    storage,
    state,
    CSSVariableManager,
    ColorisManager,
    SwatchPinManager,
    ThemeManager,
    SnippetManager,
    FavoritesManager,
    EventHandlers,
    crossTabSync,
  } = core;

  // ===========================================================================
  // HELPERS
  // ===========================================================================

  const esc = (v) => String(v).replace(/["\\]/g, "\\$&");
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const defaultScope = (snippet) => Object.keys(snippet.scopes)[0] || "all";

  // Tiny element factory. Props: class, style (object), dataset (object),
  // onXxx (listener), DOM properties where they exist, otherwise attributes.
  const h = (tag, props = {}, ...children) => {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value == null || value === false) continue;
      if (key === "class") el.className = value;
      else if (key === "style" && typeof value === "object")
        Object.assign(el.style, value);
      else if (key === "dataset") Object.assign(el.dataset, value);
      else if (key.startsWith("on"))
        el.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key in el) el[key] = value;
      else el.setAttribute(key, value === true ? "" : value);
    }
    el.append(...children.flat().filter((c) => c != null && c !== false));
    return el;
  };

  const isOpen = (el) => el?.getAttribute("data-expanded") === "true";
  // Flip data-expanded on all given elements, based on the first one.
  const toggle = (...els) => {
    const next = String(!isOpen(els[0]));
    els.forEach((el) => el?.setAttribute("data-expanded", next));
  };

  const waitFor = (selector, timeout = 15000) =>
    new Promise((resolve) => {
      const found = document.querySelector(selector);
      if (found) return resolve(found);
      const obs = new MutationObserver(() => {
        const el = document.querySelector(selector);
        if (!el) return;
        obs.disconnect();
        clearTimeout(timer);
        resolve(el);
      });
      obs.observe(document.documentElement, { childList: true, subtree: true });
      const timer = setTimeout(() => {
        obs.disconnect();
        resolve(null);
      }, timeout);
    });

  // varName -> row element, filled as rows are built (replaces per-call querySelector)
  const rows = new Map();
  const refs = {
    button: null,
    panel: null,
    container: null,
    built: false,
    // linked ("base color") mode controls
    modeBar: null,
    relinkBtn: null,
    basesGroup: null,
    basesInner: null,
    snippetToolbar: null,
    baseNames: [],
  };
  let searchSnapshot = null;

  const scopeUI = (root) => {
    const panel = root.querySelector(".theme-switcher__scope-panel");
    return {
      panel,
      scopeBoxes: panel
        ? [
            ...panel.querySelectorAll(
              ".theme-switcher__scope-checkbox:not(.theme-switcher__scope-checkbox--global)",
            ),
          ]
        : [],
      globalBox:
        panel?.querySelector(".theme-switcher__scope-checkbox--global") ?? null,
    };
  };

  // The one place a snippet change is persisted, applied, reflected in the row,
  // and broadcast. (Previously copy-pasted into six handlers.)
  const commitSnippet = (row, snippet, { enabled, scopes, global }) => {
    SnippetManager.setEnabled(snippet.name, enabled);
    SnippetManager.setScopes(snippet.name, scopes);
    // Only snippets with a global checkbox may store "global off"; otherwise
    // there'd be no way to turn it back on.
    if (global !== undefined && snippet.hasGlobal)
      SnippetManager.setGlobal(snippet.name, global);
    const effectiveGlobal = snippet.hasGlobal
      ? SnippetManager.getGlobal(snippet.name)
      : true;

    row
      ?.querySelector(".theme-switcher__toggle")
      ?.setAttribute("data-active", String(enabled));
    const checkbox = row?.querySelector(".theme-switcher__toggle-checkbox");
    if (checkbox) checkbox.checked = enabled;

    const done = SnippetManager.apply(
      snippet,
      enabled,
      scopes,
      effectiveGlobal,
    );
    crossTabSync.broadcast("snippet-change", {
      theme: state.currentTheme,
      scheme: state.currentScheme,
      snippetName: snippet.name,
      enabled,
      scopes,
      global: effectiveGlobal,
    });
    return done;
  };

  const broadcastVar = (snippet, varName, value, meta) =>
    crossTabSync.broadcast("snippet-var-change", {
      theme: state.currentTheme,
      scheme: state.currentScheme,
      snippetName: snippet.name,
      varName,
      value,
      meta,
    });

  // Closes every group / category / snippet panel inside `root`.
  const collapseAll = (root) =>
    root
      .querySelectorAll(
        '.theme-switcher__collapsible-body[data-expanded="true"], .theme-switcher__collapsible-chevron[data-expanded="true"]',
      )
      .forEach((el) => el.setAttribute("data-expanded", "false"));

  // Snippet rebuilds used to collapse every category and panel. Remember what was open.
  const captureOpen = (root) => ({
    categories: new Set(
      [...root.querySelectorAll(".theme-switcher__snippet-category")]
        .filter((g) =>
          isOpen(g.querySelector(":scope > .theme-switcher__collapsible-body")),
        )
        .map((g) => g.dataset.category),
    ),
    snippets: new Set(
      [...root.querySelectorAll(".theme-switcher__snippet")]
        .filter((s) =>
          isOpen(s.querySelector(":scope > .theme-switcher__collapsible-body")),
        )
        .map((s) => s.dataset.snippetId),
    ),
  });

  const restoreOpen = (root, saved) => {
    const expand = (el) => {
      el.querySelector(
        ":scope > .theme-switcher__collapsible-body",
      )?.setAttribute("data-expanded", "true");
      el.querySelector(".theme-switcher__collapsible-chevron")?.setAttribute(
        "data-expanded",
        "true",
      );
    };
    root.querySelectorAll(".theme-switcher__snippet-category").forEach((g) => {
      if (saved.categories.has(g.dataset.category)) expand(g);
    });
    root.querySelectorAll(".theme-switcher__snippet").forEach((s) => {
      if (saved.snippets.has(s.dataset.snippetId)) expand(s);
    });
  };

  // ===========================================================================
  // UI MANAGER
  // window.UIManager is what the core calls into (through a no-op-safe proxy).
  // ===========================================================================

  class UIManager {
    // --- panel / theme list ----------------------------------------------------

    static createDropdownPanel() {
      return h("div", { class: "theme-switcher__panel", "data-open": "false" });
    }

    static createThemeOptions(panel) {
      const list = h("ul", { class: "theme-switcher__options" });
      const collapseAll = (except) =>
        panel
          .querySelectorAll(".theme-switcher__schemes")
          .forEach(
            (s) => s !== except && s.setAttribute("data-expanded", "false"),
          );

      const defaultItem = UIManager.createThemeOption(
        "Default",
        "no-theme",
        null,
      );
      defaultItem.addEventListener("click", () => collapseAll());
      list.append(defaultItem);

      if (!state.themes?.length) {
        list.append(
          h(
            "li",
            { class: "theme-switcher__option", style: { opacity: "0.7" } },
            "Loading themes...",
          ),
        );
        panel.append(list);
        return;
      }

      for (const theme of state.themes) {
        const themeItem = UIManager.createThemeOption(
          theme.name,
          theme.name,
          theme.name,
        );
        themeItem.classList.add("theme-switcher__option--main");
        themeItem.setAttribute("data-theme-family", theme.name);

        const schemesUl = h("ul", {
          style: { listStyle: "none", margin: "0", padding: "0" },
        });
        for (const schemeName of theme.schemes) {
          if (schemeName === theme.name) continue; // the theme's own scheme is the theme item
          const schemeItem = UIManager.createThemeOption(
            cap(schemeName),
            theme.name,
            schemeName,
          );
          schemeItem.classList.add("theme-switcher__scheme");
          schemeItem.addEventListener("click", (e) => {
            e.stopPropagation();
            ThemeManager.switchScheme(schemeName);
          });
          schemesUl.append(schemeItem);
        }

        const schemesList = h(
          "div",
          {
            class: "theme-switcher__schemes",
            "data-theme-family": theme.name,
            "data-expanded": "false",
          },
          schemesUl,
        );

        themeItem.addEventListener("click", async () => {
          await ThemeManager.apply(theme.name, theme.name);
          const wasOpen = isOpen(schemesList);
          collapseAll(schemesList);
          schemesList.setAttribute("data-expanded", String(!wasOpen));
        });

        list.append(themeItem, schemesList);
      }
      panel.append(list);
    }

    static createThemeOption(label, themeName, schemeName) {
      const item = h(
        "li",
        {
          class: "theme-switcher__option",
          "data-theme": themeName,
          "data-scheme": schemeName,
        },
        label,
      );
      if (themeName === "no-theme")
        item.addEventListener("click", () => ThemeManager.applyNoTheme());
      return item;
    }

    static createDivider() {
      return h("hr", { class: "theme-switcher__divider" });
    }

    // --- sections --------------------------------------------------------------

    static createSection(title, id, modifier = "") {
      const content = h("div", {
        class: "theme-switcher__section-content",
        id: `${id}-content`,
        "data-expanded": "false",
      });
      const header = h(
        "button",
        {
          class: "theme-switcher__section-header",
          "data-expanded": "false",
          "aria-expanded": "false",
          "aria-controls": `${id}-content`,
          onClick: () => UIManager.toggleSection(header, content),
        },
        title,
      );
      const section = h(
        "div",
        {
          class: `theme-switcher__section${modifier ? ` theme-switcher__section--${modifier}` : ""}`,
        },
        header,
        content,
      );
      return { section, header, content };
    }

    static toggleSection(header, content) {
      const next = String(!isOpen(header));
      header.setAttribute("data-expanded", next);
      header.setAttribute("aria-expanded", next);
      content.setAttribute("data-expanded", next);
    }

    // --- colors ----------------------------------------------------------------

    static updatePinState(varName) {
      const row = rows.get(varName);
      if (!row) return;
      const input = row.querySelector(".theme-switcher__color-input");
      const pinBtn = row.querySelector(".theme-switcher__color-pin");
      if (!input || !pinBtn) return;

      const color = input.value || CSSVariableManager.resolveValue(varName);
      const pinned = color ? SwatchPinManager.isColorPinned(color) : false;
      pinBtn.setAttribute("data-pinned", String(pinned));
      pinBtn.title = pinned
        ? "Unpin from color picker swatches"
        : "Pin to color picker swatches";

      // CSS only shows the pin on [data-modified="true"] rows, but a pinned color
      // should show even on unmodified vars (e.g. --rating-color-20 following --accent).
      if (pinned) {
        pinBtn.style.visibility = "visible";
        pinBtn.style.pointerEvents = "auto";
      } else {
        pinBtn.style.removeProperty("visibility");
        pinBtn.style.removeProperty("pointer-events");
      }
    }

    // Two vars can share a value, so a pin/unpin has to refresh every row.
    static refreshAllPinStates() {
      for (const name of rows.keys()) UIManager.updatePinState(name);
    }

    static createColorSection() {
      const { section, content } = UIManager.createSection(
        "Custom Colors",
        "colors",
        "colors",
      );

      // Individual / Linked switch. Hidden unless the scheme has a `_linked` entry.
      const modeButton = (mode, label) =>
        h(
          "button",
          {
            class: "theme-switcher__mode-option",
            "data-mode-option": mode,
            "data-active": "false",
            onClick: () => EventHandlers.handleLinkedMode(mode === "linked"),
          },
          label,
        );
      refs.relinkBtn = h(
        "button",
        {
          class:
            "theme-switcher__action-btn theme-switcher__action-btn--danger",
          title:
            "Clear per-color overrides so the base colors drive everything",
          style: { display: "none" },
          onClick: () => EventHandlers.handleRelinkAll(),
        },
        "Apply base to all",
      );
      refs.modeBar = h(
        "div",
        {
          class: "theme-switcher__mode",
          "data-mode": "individual",
          style: { display: "none" },
        },
        h(
          "div",
          { class: "theme-switcher__mode-row" },
          h("span", { class: "theme-switcher__mode-label" }, "Color mode"),
          h(
            "div",
            { class: "theme-switcher__mode-options" },
            modeButton("individual", "Individual"),
            modeButton("linked", "Linked"),
          ),
        ),
      );
      const collapseBtn = h(
        "button",
        {
          class: "theme-switcher__action-btn",
          title: "Collapse all groups",
          onClick: () => collapseAll(wrapper),
        },
        "Collapse all",
      );

      // Inside the wrapper, not beside it: .theme-switcher__section-content is a
      // one-row grid, and a second child would stop it collapsing fully.
      const wrapper = h(
        "div",
        { class: "theme-switcher__colors" },
        h(
          "div",
          { class: "theme-switcher__toolbar" },
          refs.modeBar,
          h(
            "div",
            { class: "theme-switcher__actions" },
            refs.relinkBtn,
            collapseBtn,
          ),
        ),
      );
      // Base colors: rows are (re)built per theme by syncLinkedUI, shown in linked mode only.
      refs.basesGroup = UIManager.createVarGroup({
        label: "Base Colors",
        vars: [],
      });
      refs.basesGroup.style.display = "none";
      refs.basesInner = refs.basesGroup.querySelector(
        ".theme-switcher__collapsible-body > div",
      );
      wrapper.append(refs.basesGroup);
      wrapper.append(
        UIManager.createVarGroup({
          label: "Main Colors",
          resetLabel: "Reset Main Colors",
          vars: CONFIG.editableVars,
          onReset: () => EventHandlers.handleResetAllColors(),
        }),
      );
      for (const group of CONFIG.globalVarGroups)
        wrapper.append(UIManager.createVarGroup(group));

      // Separator shown only when snippets are pinned into this section
      wrapper.append(
        h("hr", {
          class: "theme-switcher__pinned-separator",
          style: { display: "none" },
        }),
        h("div", { class: "theme-switcher__pinned-snippets" }),
      );

      content.append(wrapper);
      return section;
    }

    static createColorRow(varConfig) {
      const input = h("input", {
        type: "text",
        class: "theme-switcher__color-input",
        "data-coloris": "",
        dataset: { varName: varConfig.name },
      });

      const pinBtn = h(
        "button",
        {
          class: "theme-switcher__color-pin",
          "data-pinned": "false",
          title: "Pin to color picker swatches",
          onClick: async (e) => {
            e.stopPropagation();
            const color =
              input.value || CSSVariableManager.resolveValue(varConfig.name);
            if (!color) return;
            if (SwatchPinManager.isColorPinned(color))
              await SwatchPinManager.unpin(color);
            else await SwatchPinManager.pin(color);
            ColorisManager.updateSwatches();
            UIManager.refreshAllPinStates();
          },
        },
        "🖈",
      );

      const resetBtn = h(
        "button",
        {
          class: "theme-switcher__color-reset",
          title: "Reset to default",
          onClick: () => EventHandlers.handleColorReset(varConfig.name, input),
        },
        "↺",
      );

      const row = h(
        "div",
        {
          class: "theme-switcher__color-row",
          "data-var-name": varConfig.name,
          "data-modified": "false",
        },
        h(
          "span",
          { class: "theme-switcher__color-label" },
          varConfig.label || varConfig.name,
        ),
        h(
          "div",
          { class: "theme-switcher__color-controls" },
          pinBtn,
          input,
          resetBtn,
        ),
      );
      rows.set(varConfig.name, row);
      return row;
    }

    static createVarGroup(groupDef) {
      const chevron = h(
        "span",
        {
          class: "theme-switcher__collapsible-chevron",
          "data-expanded": "false",
        },
        "▸",
      );
      const header = h(
        "div",
        {
          class:
            "theme-switcher__collapsible-header theme-switcher__collapsible-header--group",
        },
        h(
          "div",
          { class: "theme-switcher__collapsible-info" },
          chevron,
          h(
            "span",
            { class: "theme-switcher__collapsible-title" },
            groupDef.label,
          ),
        ),
      );

      const inner = h("div");
      for (const varConfig of groupDef.vars) {
        const row = UIManager.createColorRow(varConfig);
        if (groupDef.scope) row.setAttribute("data-scope", groupDef.scope);
        inner.append(row);
      }
      if (groupDef.resetLabel) {
        inner.append(
          h(
            "button",
            {
              class: "theme-switcher__color-group-reset",
              onClick: () =>
                groupDef.onReset
                  ? groupDef.onReset()
                  : EventHandlers.handleResetGroup(groupDef.id),
            },
            groupDef.resetLabel,
          ),
        );
      }

      const body = h(
        "div",
        { class: "theme-switcher__collapsible-body", "data-expanded": "false" },
        inner,
      );
      header.addEventListener("click", () => toggle(body, chevron));
      return h("div", { class: "theme-switcher__color-group" }, header, body);
    }

    // Linked-mode controls: show the mode switch only for linkable schemes, keep
    // its state current, and rebuild the base-color rows when the theme changes.
    static syncLinkedUI() {
      if (!refs.modeBar) return;
      const info = state.getLinkedInfo();
      const linked = state.isLinked();

      refs.modeBar.style.display = info ? "" : "none";
      refs.modeBar.setAttribute("data-mode", linked ? "linked" : "individual");
      refs.modeBar.querySelectorAll("[data-mode-option]").forEach((btn) => {
        const active =
          btn.dataset.modeOption === (linked ? "linked" : "individual");
        btn.setAttribute("data-active", String(active));
        btn.setAttribute("aria-pressed", String(active));
      });
      refs.relinkBtn.style.display = linked ? "" : "none";
      refs.basesGroup.style.display = linked ? "" : "none";

      const bases = info?.bases ?? [];
      const key = bases.map((b) => b.name).join("|");
      if (key === refs.baseNames.join("|")) return;

      refs.baseNames.forEach((name) => rows.delete(name));
      refs.basesInner.replaceChildren(
        ...bases.map((base) => UIManager.createColorRow(base)),
      );
      refs.baseNames = bases.map((b) => b.name);
      if (bases.length) {
        // Open by default: in linked mode these are the main controls.
        refs.basesGroup
          .querySelectorAll("[data-expanded]")
          .forEach((el) => el.setAttribute("data-expanded", "true"));
      }
    }

    // Marks rows that currently follow a linked default (no override of their own).
    static #markLinked(name, row) {
      const info = state.isLinked() ? state.getLinkedInfo() : null;
      const follows = !!info && name in info.vars && !state.getThemeVar(name);
      row.setAttribute("data-linked", String(follows));
    }

    // Light refresh for live changes: update displayed values and modified
    // flags without re-wrapping Coloris. `except` is the input being dragged.
    static refreshColorInputs(except) {
      for (const [name, row] of rows) {
        const input = row.querySelector(".theme-switcher__color-input");
        if (!input) continue;
        const isGlobal = row.getAttribute("data-scope") === "global";
        if (input !== except) {
          const value = isGlobal
            ? CSSVariableManager.resolveGlobalValue(name)
            : CSSVariableManager.resolveValue(name);
          if (value && input.value !== value)
            ColorisManager.updateInput(input, value);
        }
        ColorisManager.markModified(
          input,
          CSSVariableManager.isModified(name, isGlobal ? "global" : "scheme"),
        );
        UIManager.#markLinked(name, row);
      }
      UIManager.refreshAllPinStates();
    }

    // Full re-sync (theme / scheme / mode change, favorites). Re-wraps each
    // input so the Coloris swatch matches.
    static updateAllColorInputs() {
      UIManager.syncLinkedUI();
      for (const [name, row] of rows) {
        const input = row.querySelector(".theme-switcher__color-input");
        if (!input) continue;
        const isGlobal = row.getAttribute("data-scope") === "global";
        ColorisManager.resetInput(
          input,
          isGlobal
            ? CSSVariableManager.resolveGlobalValue(name)
            : CSSVariableManager.resolveValue(name),
        );
        ColorisManager.markModified(
          input,
          CSSVariableManager.isModified(name, isGlobal ? "global" : "scheme"),
        );
        UIManager.#markLinked(name, row);
      }
      UIManager.refreshAllPinStates();
    }

    // --- snippets --------------------------------------------------------------

    static createSnippetsSection() {
      const { section, content } = UIManager.createSection(
        "CSS Snippets",
        "snippets",
        "snippets",
      );

      // Search lives outside the list so it survives buildSnippetUI rebuilds.
      const search = h("input", {
        type: "text",
        class: "theme-switcher__snippet-search",
        placeholder: "Search snippets…",
        onInput: () =>
          UIManager.filterSnippets(search.value.trim().toLowerCase()),
      });

      const list = h("div", { class: "theme-switcher__snippets-list" });
      refs.snippetToolbar = h(
        "div",
        { class: "theme-switcher__toolbar" },
        h(
          "div",
          { class: "theme-switcher__actions" },
          h(
            "button",
            {
              class:
                "theme-switcher__action-btn theme-switcher__action-btn--danger",
              onClick: () => {
                SnippetManager.disableAll();
                UIManager.buildSnippetUI();
                crossTabSync.broadcast("all-snippets-disabled", {});
              },
            },
            "Disable All",
          ),
          h(
            "button",
            {
              class: "theme-switcher__action-btn",
              title: "Collapse all categories and snippets",
              onClick: () => {
                collapseAll(list);
                // an active search would otherwise restore its old open set
                if (searchSnapshot) searchSnapshot = new Set();
              },
            },
            "Collapse all",
          ),
        ),
      );

      content.append(
        h(
          "div",
          { class: "theme-switcher__snippets" },
          search,
          refs.snippetToolbar,
          list,
        ),
      );
      return section;
    }

    static async toggleSnippetPin(snippet) {
      const key = `pinned-snippet-${snippet.name}`;
      const pinned = storage.get(key) !== true;
      if (pinned) storage.set(key, true);
      else storage.remove(key);

      UIManager.buildSnippetUI();
      crossTabSync.broadcast("snippet-pin-change", {
        snippetName: snippet.name,
        pinned,
      });
    }

    static updatePinnedSeparator() {
      const area = document.querySelector(".theme-switcher__pinned-snippets");
      const separator = document.querySelector(
        ".theme-switcher__pinned-separator",
      );
      if (separator)
        separator.style.display = area?.children.length ? "block" : "none";
    }

    static buildSnippetUI() {
      state.clearElementCache();
      const container = document.querySelector(
        ".theme-switcher__snippets-list",
      );
      if (!container) return;

      const root = container.closest(".theme-switcher__panel") ?? document;
      const wasOpen = captureOpen(root);

      container.innerHTML = "";
      if (refs.snippetToolbar)
        refs.snippetToolbar.style.display = state.snippets.length ? "" : "none";

      if (!state.snippets.length) {
        container.append(
          h(
            "div",
            { style: { opacity: "0.7", padding: "8px" } },
            "No snippets found",
          ),
        );
        return;
      }

      const snippets = SnippetManager.all();
      const fragment = document.createDocumentFragment();

      if (snippets.some((s) => s.category)) {
        // Group by category in order of first appearance, "MISC" last.
        const groups = new Map();
        for (const snippet of snippets) {
          const cat = snippet.category || "MISC";
          if (!groups.has(cat)) groups.set(cat, []);
          groups.get(cat).push(snippet);
        }
        const order = [...groups.keys()].filter((k) => k !== "MISC");
        if (groups.has("MISC")) order.push("MISC");
        for (const cat of order) {
          fragment.append(
            UIManager.createSnippetCategoryGroup(cat, groups.get(cat)),
          );
        }
      } else {
        for (const snippet of snippets)
          fragment.append(UIManager.createSnippet(snippet));
      }

      container.append(fragment);

      // Pinned snippets move into the Custom Colors section.
      const pinnedArea = document.querySelector(
        ".theme-switcher__pinned-snippets",
      );
      if (pinnedArea) {
        pinnedArea.innerHTML = "";
        for (const snippet of snippets) {
          if (storage.get(`pinned-snippet-${snippet.name}`) !== true) continue;
          const el = container.querySelector(
            `.theme-switcher__snippet[data-snippet-id="${esc(snippet.name)}"]`,
          );
          if (el) {
            el.classList.add("theme-switcher__snippet--pinned");
            pinnedArea.append(el);
          }
        }
      }
      UIManager.updatePinnedSeparator();
      restoreOpen(root, wasOpen);

      // Keep an active search consistent across rebuilds.
      const query = document
        .querySelector(".theme-switcher__snippet-search")
        ?.value.trim()
        .toLowerCase();
      if (query) UIManager.filterSnippets(query);
    }

    static createSnippetCategoryGroup(categoryName, snippets) {
      const chevron = h(
        "span",
        {
          class: "theme-switcher__collapsible-chevron",
          "data-expanded": "false",
        },
        "▸",
      );
      const header = h(
        "div",
        {
          class:
            "theme-switcher__collapsible-header theme-switcher__collapsible-header--category",
        },
        h(
          "div",
          { class: "theme-switcher__collapsible-info" },
          chevron,
          h(
            "span",
            { class: "theme-switcher__collapsible-title" },
            categoryName,
          ),
        ),
      );
      const body = h(
        "div",
        {
          class:
            "theme-switcher__collapsible-body theme-switcher__collapsible-body--category",
          "data-expanded": "false",
        },
        h(
          "div",
          {},
          snippets.map((s) => UIManager.createSnippet(s)),
        ),
      );
      header.addEventListener("click", () => toggle(body, chevron));

      return h(
        "div",
        {
          class: "theme-switcher__snippet-category",
          "data-category": categoryName,
        },
        header,
        body,
      );
    }

    // Hides non-matching snippets and empty categories, auto-expands matching
    // categories while searching, and restores the pre-search state afterwards.
    static filterSnippets(query) {
      const container = document.querySelector(
        ".theme-switcher__snippets-list",
      );
      if (!container) return;

      const groups = container.querySelectorAll(
        ".theme-switcher__snippet-category",
      );
      const bodyOf = (g) =>
        g.querySelector(":scope > .theme-switcher__collapsible-body");

      if (query && !searchSnapshot) {
        searchSnapshot = new Set(
          [...groups]
            .filter((g) => isOpen(bodyOf(g)))
            .map((g) => g.getAttribute("data-category")),
        );
      }

      container.querySelectorAll(".theme-switcher__snippet").forEach((el) => {
        const id = (el.getAttribute("data-snippet-id") || "")
          .replace(/[-_]/g, " ")
          .toLowerCase();
        el.style.display = !query || id.includes(query) ? "" : "none";
      });

      groups.forEach((group) => {
        const anyVisible = [
          ...group.querySelectorAll(".theme-switcher__snippet"),
        ].some((el) => el.style.display !== "none");
        const body = bodyOf(group);
        const chevron = group.querySelector(
          ":scope > .theme-switcher__collapsible-header .theme-switcher__collapsible-chevron",
        );
        group.style.display = anyVisible ? "" : "none";
        if (!body || !chevron) return;

        if (query) {
          if (anyVisible) {
            body.setAttribute("data-expanded", "true");
            chevron.setAttribute("data-expanded", "true");
          }
        } else {
          const open = String(
            searchSnapshot?.has(group.getAttribute("data-category")) ?? false,
          );
          body.setAttribute("data-expanded", open);
          chevron.setAttribute("data-expanded", open);
        }
      });

      if (!query) searchSnapshot = null;
    }

    static createSnippet(snippet) {
      const hasScopes = Object.keys(snippet.scopes).length > 1;
      const hasVars = !!snippet.vars && Object.keys(snippet.vars).length > 0;
      const hasScopePanel = hasScopes || snippet.hasGlobal;
      const hasOptions = hasVars || hasScopePanel;

      const container = h("div", {
        class: "theme-switcher__snippet",
        "data-snippet-id": snippet.name,
      });

      const isPinned = storage.get(`pinned-snippet-${snippet.name}`) === true;
      const pinBtn = h(
        "button",
        {
          class: "theme-switcher__snippet-pin",
          title: isPinned ? "Unpin from Custom Colors" : "Pin to Custom Colors",
          "data-pinned": String(isPinned),
          onClick: (e) => {
            e.stopPropagation();
            UIManager.toggleSnippetPin(snippet);
          },
        },
        "🖈",
      );

      const displayName = (snippet.displayName || snippet.name)
        .replace(/_/g, " ")
        .split(" ")
        .map(cap)
        .join(" ");
      const chevron = hasOptions
        ? h(
            "span",
            {
              class: "theme-switcher__collapsible-chevron",
              "data-expanded": "false",
            },
            "▸",
          )
        : null;

      const header = h(
        "div",
        { class: "theme-switcher__collapsible-header" },
        h(
          "div",
          { class: "theme-switcher__collapsible-info" },
          pinBtn,
          h(
            "span",
            { class: "theme-switcher__collapsible-title", title: snippet.name },
            displayName,
            chevron,
          ),
        ),
        UIManager.createSnippetToggle(
          snippet,
          SnippetManager.getEnabled(snippet.name),
          hasScopes,
          container,
        ),
      );
      container.append(header);

      if (hasOptions) {
        const body = h(
          "div",
          {
            class: "theme-switcher__collapsible-body",
            "data-expanded": "false",
          },
          h(
            "div",
            {},
            hasScopePanel && UIManager.createScopePanel(snippet, container),
            hasVars && UIManager.createVarsPanel(snippet),
          ),
        );
        container.append(body);
        header.addEventListener("click", (e) => {
          if (e.target.closest(".theme-switcher__toggle")) return;
          toggle(body, chevron);
        });
      }
      return container;
    }

    static createSnippetToggle(snippet, enabled, isMultiScope, container) {
      if (isMultiScope) {
        // Click flips every checkbox: all off if any is on, otherwise all on.
        return h(
          "div",
          {
            class: "theme-switcher__toggle",
            "data-active": String(enabled),
            "data-snippet-id": snippet.name,
            onClick: (e) => {
              e.stopPropagation();
              const { panel, scopeBoxes } = scopeUI(container);
              const boxes = panel
                ? [...panel.querySelectorAll('input[type="checkbox"]')]
                : [];
              const on = !boxes.some((cb) => cb.checked);
              boxes.forEach((cb) => (cb.checked = on));
              commitSnippet(container, snippet, {
                enabled: on,
                scopes: on ? scopeBoxes.map((cb) => cb.dataset.scope) : [],
                global: on,
              });
            },
          },
          h("div", { class: "theme-switcher__toggle-thumb" }),
        );
      }

      const checkbox = h("input", {
        type: "checkbox",
        class: "theme-switcher__toggle-checkbox",
        checked: enabled,
        onChange: (e) => {
          e.stopPropagation();
          const on = checkbox.checked;
          const { panel, scopeBoxes } = scopeUI(container);

          if (panel) {
            panel
              .querySelectorAll('input[type="checkbox"]')
              .forEach((cb) => (cb.checked = on));
            // A single-scope snippet has no scope checkboxes; fall back to its
            // default scope so the scoped CSS applies (it used to get [] here).
            const scopes = !on
              ? []
              : scopeBoxes.length
                ? scopeBoxes.map((cb) => cb.dataset.scope)
                : [defaultScope(snippet)];
            commitSnippet(container, snippet, {
              enabled: on,
              scopes,
              global: on,
            });
          } else {
            commitSnippet(container, snippet, {
              enabled: on,
              scopes: on ? [defaultScope(snippet)] : [],
            });
          }
        },
      });
      return checkbox;
    }

    static createScopePanel(snippet, container) {
      const panel = h("div", { class: "theme-switcher__scope-panel" });
      const enabled = SnippetManager.getEnabled(snippet.name);
      const scopes = SnippetManager.getScopes(snippet.name);
      const option = (modifier, text, checkbox) =>
        h(
          "label",
          { class: `theme-switcher__scope-option${modifier}` },
          h("span", { class: "theme-switcher__scope-label" }, text),
          checkbox,
        );

      if (snippet.hasGlobal) {
        const globalBox = h("input", {
          type: "checkbox",
          class:
            "theme-switcher__scope-checkbox theme-switcher__scope-checkbox--global",
          dataset: { snippet: snippet.name },
          checked: enabled && SnippetManager.getGlobal(snippet.name),
          onClick: (e) => e.stopPropagation(),
          onChange: () => {
            const { scopeBoxes } = scopeUI(container);
            const on = globalBox.checked;
            // With no scope checkboxes the global box is the master switch.
            const selected = scopeBoxes.length
              ? scopeBoxes
                  .filter((cb) => cb.checked)
                  .map((cb) => cb.dataset.scope)
              : on
                ? [defaultScope(snippet)]
                : [];
            commitSnippet(container, snippet, {
              enabled: selected.length > 0 || on,
              scopes: selected,
              global: on,
            });
          },
        });
        panel.append(
          option(
            " theme-switcher__scope-option--global",
            "Global styles / Hover behavior",
            globalBox,
          ),
        );
      }

      if (Object.keys(snippet.scopes).length > 1) {
        for (const scopeName of Object.keys(snippet.scopes)) {
          const box = h("input", {
            type: "checkbox",
            class: "theme-switcher__scope-checkbox",
            dataset: { snippet: snippet.name, scope: scopeName },
            checked: enabled && scopes.includes(scopeName),
            onClick: (e) => e.stopPropagation(),
            onChange: () => {
              const { scopeBoxes, globalBox } = scopeUI(container);
              const selected = scopeBoxes
                .filter((cb) => cb.checked)
                .map((cb) => cb.dataset.scope);
              commitSnippet(container, snippet, {
                enabled: selected.length > 0 || !!globalBox?.checked,
                scopes: selected,
              });
            },
          });
          panel.append(option("", scopeName, box));
        }
      }
      return panel;
    }

    static createVarsPanel(snippet) {
      const panel = h(
        "div",
        { class: "theme-switcher__vars-panel" },
        Object.entries(snippet.vars).map(([varName, meta]) =>
          h(
            "div",
            { class: "theme-switcher__var-row" },
            h(
              "span",
              { class: "theme-switcher__var-label" },
              meta.label || varName,
            ),
            h(
              "div",
              { class: "theme-switcher__var-controls" },
              UIManager.createVarInput(snippet, varName, meta),
            ),
          ),
        ),
      );
      if (window.Coloris)
        panel
          .querySelectorAll("[data-coloris]")
          .forEach((el) => Coloris({ el }));
      return panel;
    }

    static createVarInput(snippet, varName, meta) {
      if (!state.currentTheme || !state.currentScheme) return h("div");

      const saved = state.get(
        state.getKey(
          "snippetVar",
          state.currentTheme,
          state.currentScheme,
          snippet.name,
          varName,
        ),
      );
      const dataset = { snippet: snippet.name, varName };

      if (meta.type === "color") {
        const raw = saved || meta.default || "";
        const ref = raw.match(/^var\(\s*(--[^,\s)]+)/);
        const initial = ref
          ? CSSVariableManager.resolveValue(ref[1]) || raw
          : raw;

        const input = h("input", {
          type: "text",
          class: "theme-switcher__color-input theme-switcher__var-input",
          "data-coloris": "",
          dataset,
        });
        if (initial) {
          input.value = initial;
          input.style.background = initial;
        }
        // coloris:pick fires once on the final pick: persist + broadcast.
        input.addEventListener("coloris:pick", (e) => {
          const color = e.detail.color;
          SnippetManager.setVar(snippet.name, varName, color);
          broadcastVar(snippet, varName, color, meta);
        });

        const resetBtn = h(
          "button",
          {
            class: "theme-switcher__color-reset",
            title: "Reset to default",
            onClick: () => {
              const value = meta.default || "";
              SnippetManager.setVar(snippet.name, varName, value);
              CSSVariableManager.setVar(varName, value);
              ColorisManager.resetInput(input, value);
              broadcastVar(snippet, varName, value, meta);
            },
          },
          "↺",
        );
        return h(
          "div",
          { class: "theme-switcher__var-color-wrapper" },
          input,
          resetBtn,
        );
      }

      let input;
      if (meta.type === "select") {
        input = h(
          "select",
          { class: "theme-switcher__var-select", dataset },
          meta.options.map((opt) => h("option", { value: opt }, opt)),
        );
        input.value = saved || meta.default || meta.options[0];
      } else {
        input = h("input", {
          type: meta.type || "number",
          class: "theme-switcher__var-input",
          dataset,
        });
        if (meta.type === "number" || !meta.type) {
          if (meta.min !== undefined) input.min = meta.min;
          if (meta.max !== undefined) input.max = meta.max;
          input.step = meta.step ?? 1;
        }
        input.value = saved
          ? saved.replace(meta.unit || "", "")
          : (meta.default ?? "");
      }

      input.addEventListener("change", () => {
        const value =
          meta.type === "number" && meta.unit
            ? `${input.value}${meta.unit}`
            : input.value;
        SnippetManager.setVar(snippet.name, varName, value);
        CSSVariableManager.setVar(varName, value);
        broadcastVar(snippet, varName, value, meta);
      });
      return input;
    }

    // --- favorites -------------------------------------------------------------

    static createFavoritesSection() {
      const { section, content } = UIManager.createSection(
        "Favorites",
        "favorites",
        "favorites",
      );

      const flash = (btn, text) => {
        btn.textContent = text;
        setTimeout(() => (btn.textContent = "Save"), 2000);
      };

      const nameInput = h("input", {
        type: "text",
        class: "theme-switcher__favorites-name-input",
        placeholder: "Save current state as…",
        onKeydown: (e) => e.key === "Enter" && saveBtn.click(),
      });
      const saveBtn = h(
        "button",
        {
          class: "theme-switcher__favorites-save-btn",
          onClick: async () => {
            const name = nameInput.value.trim();
            if (!name) return;
            const saved = await FavoritesManager.save(name);
            if (saved === "limit")
              return flash(saveBtn, `Limit reached (${CONFIG.maxFavorites})`);
            if (!saved) return flash(saveBtn, "Nothing modified!");
            nameInput.value = "";
            UIManager.buildFavoritesUI();
          },
        },
        "Save",
      );

      content.append(
        h(
          "div",
          { class: "theme-switcher__favorites" },
          h(
            "div",
            { class: "theme-switcher__favorites-save-row" },
            nameInput,
            saveBtn,
          ),
          h("div", { class: "theme-switcher__favorites-list" }),
        ),
      );
      return section;
    }

    static buildFavoritesUI() {
      const list = document.querySelector(".theme-switcher__favorites-list");
      if (!list) return;
      list.innerHTML = "";

      const favorites = FavoritesManager.getAll();
      if (!favorites.length) {
        list.append(
          h(
            "div",
            { class: "theme-switcher__favorites-empty" },
            "No favorites saved yet",
          ),
        );
        return;
      }

      for (const fav of favorites) {
        const swatches = ["--body", "--card", "--nav", "--accent"]
          .filter((v) => fav.colors?.[v])
          .map((v) =>
            h("span", {
              class: "theme-switcher__favorite-swatch",
              style: { background: fav.colors[v] },
              title: `${v}: ${fav.colors[v]}`,
            }),
          );

        list.append(
          h(
            "div",
            { class: "theme-switcher__favorite-row" },
            h("div", { class: "theme-switcher__favorite-swatches" }, swatches),
            h("span", { class: "theme-switcher__favorite-name" }, fav.name),
            h(
              "button",
              {
                class: "theme-switcher__favorite-apply",
                onClick: () => FavoritesManager.apply(fav.name),
              },
              "Apply",
            ),
            h(
              "button",
              {
                class: "theme-switcher__favorite-delete",
                title: "Delete",
                onClick: async () => {
                  await FavoritesManager.delete(fav.name);
                  UIManager.buildFavoritesUI();
                },
              },
              "✕",
            ),
          ),
        );
      }
    }

    // --- state reflection (called by the core's UIController) -------------------

    static highlightActiveTheme(themeName) {
      document
        .querySelectorAll(".theme-switcher__option--main")
        .forEach((el) => {
          el.setAttribute(
            "data-active",
            String(el.getAttribute("data-theme") === themeName),
          );
        });
    }

    static highlightActiveScheme(schemeName) {
      document.querySelectorAll(".theme-switcher__scheme").forEach((el) => {
        el.setAttribute(
          "data-active",
          String(el.getAttribute("data-scheme") === schemeName),
        );
      });
      // Open the scheme list when the active scheme isn't the theme's own.
      if (
        state.currentTheme &&
        state.currentScheme &&
        state.currentScheme !== state.currentTheme
      ) {
        document
          .querySelector(
            `.theme-switcher__schemes[data-theme-family="${esc(state.currentTheme)}"]`,
          )
          ?.setAttribute("data-expanded", "true");
      }
    }

    static updateButtonLabel(text) {
      const btn =
        refs.button ?? document.getElementById("theme-switcher-button");
      if (btn) btn.textContent = text;
    }

    // Option hover is now one delegated handler (see buildUI). The old version
    // added another click listener to every option on every theme change.
    static applyDropdownStyles() {}

    static #setThemeVisible(visible) {
      const display = visible ? "block" : "none";
      for (const name of ["colors", "snippets", "favorites"]) {
        const section = document.querySelector(
          `.theme-switcher__section--${name}`,
        );
        if (section) section.style.display = display;
      }
      document
        .querySelectorAll(".theme-switcher__panel .theme-switcher__divider")
        .forEach((hr) => (hr.style.display = display));
    }
    static hideThemeElements() {
      UIManager.#setThemeVisible(false);
    }
    static showThemeElements() {
      UIManager.#setThemeVisible(true);
    }

    // Bring a freshly built panel in line with whatever state was applied before it existed.
    static syncAll() {
      const theme = state.currentTheme;
      UIManager.highlightActiveTheme(theme || "no-theme");
      if (theme) UIManager.showThemeElements();
      else UIManager.hideThemeElements();
      UIManager.highlightActiveScheme(state.currentScheme);
      UIManager.updateButtonLabel(
        state.currentScheme
          ? cap(state.currentScheme)
          : theme
            ? state.getTheme(theme)?.label || theme
            : "Themes",
      );
      UIManager.updateAllColorInputs();

      const build = () => {
        UIManager.buildSnippetUI();
        UIManager.buildFavoritesUI();
      };
      if ("requestIdleCallback" in window)
        requestIdleCallback(build, { timeout: 2000 });
      else setTimeout(build, 0);
    }
  }

  // The core talks to the UI through this global.
  window.UIManager = UIManager;

  // ===========================================================================
  // BUILD + MOUNT
  // ===========================================================================

  // Built once. The nodes are re-parented if the navbar host remounts.
  function buildUI() {
    if (refs.built) return;
    refs.built = true;

    const button = h(
      "button",
      {
        id: "theme-switcher-button",
        class: "btn btn-primary minimal d-flex align-items-center h-100",
      },
      "Themes",
    );

    const panel = UIManager.createDropdownPanel();
    UIManager.createThemeOptions(panel);
    panel.append(
      UIManager.createDivider(),
      UIManager.createColorSection(),
      UIManager.createDivider(),
      UIManager.createSnippetsSection(),
      UIManager.createDivider(),
      UIManager.createFavoritesSection(),
    );

    button.addEventListener("click", (e) => {
      e.stopPropagation();
      panel.setAttribute(
        "data-open",
        String(panel.getAttribute("data-open") !== "true"),
      );
    });

    document.addEventListener("pointerdown", (e) => {
      const picker = document.querySelector(".clr-picker");
      if (
        !panel.contains(e.target) &&
        !button.contains(e.target) &&
        !picker?.contains(e.target)
      ) {
        panel.setAttribute("data-open", "false");
      }
    });

    refs.button = button;
    refs.panel = panel;
  }

  let domReady = false;

  async function attach(container) {
    buildUI();
    // A fallback container we injected earlier is dropped if React hosts us later.
    if (
      refs.container &&
      refs.container !== container &&
      refs.container.hasAttribute("data-ts-fallback")
    ) {
      refs.container.remove();
    }
    container.append(refs.button, refs.panel);
    refs.container = container;

    if (domReady) return;
    domReady = true;
    // Coloris wraps the inputs that exist when it initialises, so it runs
    // after the panel is in the document.
    await ColorisManager.initialize();
    UIManager.syncAll();
  }

  let dataReady = false;
  const hostListeners = new Set();

  function registerHost() {
    const api = window.PluginApi;
    if (!api?.patch?.before || !api.React) return false;
    const React = api.React;

    const Host = () => {
      const [ready, setReady] = React.useState(dataReady);
      React.useEffect(() => {
        if (dataReady) return setReady(true);
        const fn = () => setReady(true);
        hostListeners.add(fn);
        return () => hostListeners.delete(fn);
      }, []);
      // Stable ref so re-renders don't re-attach (and re-move) the panel.
      const ref = React.useCallback((el) => {
        if (el) attach(el);
      }, []);
      return ready
        ? React.createElement("div", { className: "theme-switcher", ref })
        : null;
    };

    api.patch.before("MainNavBar.UtilityItems", (props) => [
      {
        ...props,
        children: React.createElement(
          React.Fragment,
          null,
          props.children,
          React.createElement(Host, { key: "theme-switcher" }),
        ),
      },
    ]);
    return true;
  }

  async function fallbackMount() {
    if (refs.container) return;
    const bar = await waitFor(".top-nav .navbar-buttons");
    if (!bar || refs.container) return;
    const container = h("div", {
      class: "theme-switcher",
      "data-ts-fallback": "",
    });
    bar.append(container);
    attach(container);
  }

  // ===========================================================================
  // STARTUP
  // ===========================================================================

  const hosted = registerHost();

  (async () => {
    await core.init(); // storage, themes.json, snippets.json, cross-tab sync, observers

    if (!state.themes?.length) {
      console.error("[Switcher] No themes loaded! Check themes.json.");
      return;
    }
    dataReady = true;
    hostListeners.forEach((fn) => fn());
    if (!hosted) fallbackMount();
    else setTimeout(fallbackMount, 3000); // no-op if React already mounted the host

    // Theme goes on right away; the panel catches up when it mounts (syncAll).
    const savedTheme = state.get(state.getKey("theme"));
    const savedScheme = state.get(state.getKey("colorScheme"));
    const themeToApply = savedTheme || state.themes[0]?.name;
    if (themeToApply) await ThemeManager.apply(themeToApply, savedScheme);
  })().catch((e) => console.error("[Switcher] startup failed", e));
})();
