/*
 * Switcher core: theme / scheme / snippet / favorites engine for Stash.
 *
 * The UI lives in a separate file and talks to this through
 * window.ThemeSwitcherCore (same export names as before) and, one-way,
 * through window.UIManager (wrapped by the `ui` proxy below, so a missing UI
 * or a missing method is a silent no-op).
 *
 * Persistence : Stash plugin config, written through PluginApi's Apollo client
 *               (raw fetch fallback). No csLib dependency.
 * Assets      : resolved against Stash's <base href>, so reverse-proxy path
 *               prefixes work.
 * Debug logs  : localStorage["theme-switcher-debug"] = "1", then reload.
 */
(() => {
  "use strict";

  // ===========================================================================
  // UTILITIES
  // ===========================================================================

  // The plugin id is the yml filename (Switcher-Rewrite.yml). Stash serves plugin
  // scripts from /plugin/<id>/..., so read it from our own URL; the fallback is
  // the id this plugin ships with.
  const PLUGIN_ID =
    document.currentScript?.src?.match(/\/plugin\/([^/]+)\//)?.[1] ??
    "Switcher-dev";
  const ASSETS = `/plugin/${PLUGIN_ID}/assets`;
  const TAG = "[Switcher]";
  const DEBUG = (() => {
    try {
      return localStorage.getItem("theme-switcher-debug") === "1";
    } catch {
      return false;
    }
  })();
  const log = (...a) => DEBUG && console.debug(TAG, ...a);
  const warn = (...a) => console.warn(TAG, ...a);
  const fail = (...a) => console.error(TAG, ...a);

  const VAR_REF = /^var\(\s*(--[^,\s)]+)/;
  const parentVar = (value) =>
    (typeof value === "string" ? value.match(VAR_REF)?.[1] : undefined) ?? null;

  const baseHref = () =>
    (document.querySelector("base")?.getAttribute("href") ?? "/").replace(
      /\/+$/,
      "",
    );
  const assetURL = (path) =>
    path.startsWith("/") && !path.startsWith("//") ? baseHref() + path : path;

  const esc = (v) => String(v).replace(/["\\]/g, "\\$&");
  const colorInput = (name) =>
    document.querySelector(
      `.theme-switcher__color-input[data-var-name="${esc(name)}"]`,
    );
  const snippetEl = (name) =>
    document.querySelector(
      `.theme-switcher__snippet[data-snippet-id="${esc(name)}"]`,
    );

  // Collapse bursts of calls into one per animation frame; latest args per key win.
  const perFrame = (fn) => {
    const latest = new Map();
    let raf = 0;
    return (key, ...args) => {
      latest.set(key, args);
      raf ||= requestAnimationFrame(() => {
        raf = 0;
        const batch = [...latest];
        latest.clear();
        for (const [k, a] of batch) fn(k, ...a);
      });
    };
  };

  const inject = (tag, attrs) =>
    new Promise((resolve, reject) => {
      const el = document.createElement(tag);
      Object.assign(el, attrs);
      el.onload = resolve;
      el.onerror = () =>
        reject(new Error(`failed to load ${attrs.href ?? attrs.src}`));
      document.head.append(el);
    });

  // Safe handle on the UI file. Never await this object.
  const ui = new Proxy(
    {},
    {
      get: (_, method) =>
        method === "then"
          ? undefined
          : (...args) => {
              try {
                return window.UIManager?.[method]?.(...args);
              } catch (e) {
                fail(`UIManager.${String(method)} threw`, e);
              }
            },
    },
  );

  // ===========================================================================
  // CONFIGURATION
  // ===========================================================================

  const stars = (prefix, label) =>
    Array.from({ length: 10 }, (_, i) => ({
      name: `${prefix}-${(i + 1) * 2}`,
      label: label((i + 1) / 2),
    }));

  const CONFIG = {
    maxFavorites: 4,
    saveDelay: 500,
    // Replaces the input of Stash's own configurePlugin calls for our ID with our live config.
    // Needed because Stash's settings page saves from a snapshot taken at page load.
    legacyOverwriteGuard: true,
    // Served by Stash from the plugin's `assets:` map (see the yml). The old
    // layout was /custom/assets/themes/, /custom/assets/snippets/, /custom/coloris/.
    dirs: {
      themes: `${ASSETS}/themes/`,
      coloris: `${ASSETS}/coloris/`,
      snippets: `${ASSETS}/snippets/`,
    },
    files: {
      colorisCss: `${ASSETS}/coloris/coloris.min.css`,
      colorisJs: `${ASSETS}/coloris/coloris.min.js`,
      snippetsJson: `${ASSETS}/snippets/snippets.json`,
      themesJson: `${ASSETS}/themes/themes.json`,
    },
    editableVars: [
      { name: "--c-bg", label: "Page Background" },
      { name: "--c-card", label: "Card Background" },
      { name: "--c-surface-1", label: "Surface-1" },
      { name: "--c-surface-2", label: "Surface-2" },
      { name: "--c-surface-3", label: "Surface-3" },
      { name: "--c-tag-chips", label: "Tag Chips" },
      { name: "--c-primary", label: "Primary" },
      { name: "--c-primary-light", label: "Primary Light" },
      { name: "--media-card-hover", label: "Card Hover" },
      { name: "--media-card-border", label: "Card Border" },
      { name: "--media-card-hover-border", label: "Card Border Hover" },
      { name: "--c-danger", label: "Danger" },
      { name: "--c-danger-light", label: "Danger Light" },
      { name: "--c-success", label: "Success" },
      { name: "--c-success-light", label: "Success Light" },
      { name: "--c-info", label: "Info" },
    ],
    globalVarGroups: [
      {
        id: "rating",
        label: "Rating Colors",
        resetLabel: "Reset Rating Colors",
        scope: "global",
        vars: stars("--rating-color", (n) => `★ ${n}`),
      },
      {
        id: "ratingtext",
        label: "Rating Text (transparent BG)",
        resetLabel: "Reset",
        scope: "global",
        vars: stars("--rating-text-color", String),
      },
      {
        id: "ratingsolidbg",
        label: "Rating Text (solid BG)",
        resetLabel: "Reset",
        scope: "global",
        vars: stars("--rating-solidbg-color", String),
      },
      {
        id: "button",
        label: "Primary Buttons",
        resetLabel: "Reset Primary Buttons",
        scope: "scheme",
        vars: [
          { name: "--btn-primary-bg", label: "Button Background" },
          { name: "--btn-primary-fg", label: "Button Text" },
          { name: "--btn-primary-hover-bg", label: "Button Hover Background" },
          { name: "--btn-primary-hover-fg", label: "Button Hover Text" },
          { name: "--btn-primary-hover-border", label: "Button Hover Border" },
          { name: "--btn-primary-focus-fg", label: "Button Focus Text" },
        ],
      },
      {
        id: "sbutton",
        label: "Secondary Buttons",
        resetLabel: "Reset Secondary Buttons",
        scope: "scheme",
        vars: [
          { name: "--btn-secondary-bg", label: "Button Background" },
          { name: "--btn-secondary-fg", label: "Button Text" },
          {
            name: "--btn-secondary-hover-bg",
            label: "Button Hover Background",
          },
          { name: "--btn-secondary-hover-fg", label: "Button Hover Text" },
          {
            name: "--btn-secondary-hover-border",
            label: "Button Hover Border",
          },
          { name: "--btn-secondary-focus-fg", label: "Button Focus Text" },
        ],
      },
      {
        id: "text",
        label: "Text Colors",
        resetLabel: "Reset Text Colors",
        scope: "scheme",
        vars: [
          { name: "--c-text-body", label: "Body" },
          { name: "--c-text-title", label: "Title" },
          { name: "--c-text-muted", label: "Muted" },
          { name: "--c-text-nav", label: "Nav" },
          { name: "--c-text-minimal", label: "Minimal" },
        ],
      },
      {
        id: "performer-card-bg",
        label: "Performer Card BG",
        resetLabel: "Reset Performer Card BG",
        scope: "scheme",
        vars: [
          { name: "--performer-bg-top", label: "Performer Card BG Top" },
          { name: "--performer-bg-bottom", label: "Performer Card BG Bottom" },
        ],
      },
    ],
  };

  // Derived once; CONFIG's var lists are static.
  const GLOBAL_VARS = CONFIG.globalVarGroups
    .filter((g) => g.scope === "global")
    .flatMap((g) => g.vars);
  const SCHEME_GROUP_VARS = CONFIG.globalVarGroups
    .filter((g) => g.scope === "scheme")
    .flatMap((g) => g.vars);
  const SCHEME_VARS = [...CONFIG.editableVars, ...SCHEME_GROUP_VARS];
  const GLOBAL_NAMES = new Set(GLOBAL_VARS.map((v) => v.name));

  // ===========================================================================
  // STASH BRIDGE (PluginApi)
  // ===========================================================================

  const Q_READ = `query ThemeSwitcherConfig { configuration { plugins } }`;
  const Q_WRITE = `mutation ThemeSwitcherSave($plugin_id: ID!, $input: Map!) {
    configurePlugin(plugin_id: $plugin_id, input: $input)
  }`;

  const Stash = {
    docs: new Map(),

    client() {
      return window.PluginApi?.utils?.StashService?.getClient?.() ?? null;
    },

    // Apollo client when PluginApi exposes one, plain fetch otherwise.
    // no-cache so a partial `configuration` result never clobbers Stash's own cache.
    async request(query, variables = {}) {
      const client = this.client();
      const gql = window.PluginApi?.libraries?.Apollo?.gql;
      if (client && gql) {
        let doc = this.docs.get(query);
        if (!doc) this.docs.set(query, (doc = gql(query)));
        const { data } = /^\s*mutation\b/.test(query)
          ? await client.mutate({
              mutation: doc,
              variables,
              fetchPolicy: "no-cache",
            })
          : await client.query({
              query: doc,
              variables,
              fetchPolicy: "no-cache",
            });
        return data;
      }
      const res = await fetch(assetURL("/graphql"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables }),
      });
      const json = await res.json();
      if (json.errors?.length) throw new Error(json.errors[0].message);
      return json.data;
    },

    // Keep Apollo's cached `configuration.plugins[id]` in step with what we saved.
    // Stash's plugin settings panel builds its configurePlugin input from that
    // cache, so a stale entry there is what used to wipe our keys.
    patchPluginCache(cfg) {
      try {
        this.client()?.cache.modify({
          fields: {
            configuration(existing) {
              if (
                !existing ||
                typeof existing !== "object" ||
                !("plugins" in existing)
              ) {
                return existing;
              }
              return {
                ...existing,
                plugins: { ...existing.plugins, [PLUGIN_ID]: cfg },
              };
            },
          },
        });
      } catch (e) {
        log("cache patch skipped", e);
      }
    },
  };

  // ===========================================================================
  // STORAGE
  // ===========================================================================

  class StorageManager {
    config = null;
    saveDelay = CONFIG.saveDelay;
    #timer = 0;
    #dirty = false;
    #quiet = 0;
    #queue = Promise.resolve();
    #init = null;

    initialize() {
      return (this.#init ??= (async () => {
        try {
          const data = await Stash.request(Q_READ);
          const loaded = data?.configuration?.plugins?.[PLUGIN_ID] ?? {};
          this.config = { ...loaded, ...(this.config ?? {}) };
          log("config loaded:", Object.keys(this.config).length, "keys");
          return true;
        } catch (e) {
          fail("failed to load config", e);
          this.config ??= {};
          return false;
        }
      })());
    }

    get(key) {
      return this.config?.[key] || null;
    }

    set(key, value) {
      const cfg = (this.config ??= {});
      if (key in cfg && cfg[key] === value && typeof value !== "object") return;
      cfg[key] = value;
      this.#touch();
    }

    remove(key) {
      if (!this.config || !(key in this.config)) return;
      delete this.config[key];
      this.#touch();
    }

    batchSet(updates) {
      Object.assign((this.config ??= {}), updates);
      this.#touch();
    }

    batchRemove(keys) {
      let removed = 0;
      for (const key of keys) {
        if (this.config && key in this.config) {
          delete this.config[key];
          removed++;
        }
      }
      if (removed) this.#touch();
    }

    getKeysMatching(pattern) {
      return Object.keys(this.config ?? {}).filter((k) => k.includes(pattern));
    }

    // Mutate the in-memory config without scheduling a save. Used when applying
    // changes received from another tab (that tab is the one that persists).
    silent(fn) {
      this.#quiet++;
      try {
        return fn();
      } finally {
        this.#quiet--;
      }
    }

    #touch() {
      if (this.#quiet) return;
      this.#dirty = true;
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => this.flush(), this.saveDelay);
    }

    // Saves are serialised so they can never land out of order.
    flush() {
      clearTimeout(this.#timer);
      this.#timer = 0;
      if (!this.#dirty || !this.config) return this.#queue;
      this.#dirty = false;
      const snapshot = { ...this.config };
      return (this.#queue = this.#queue.then(async () => {
        try {
          await Stash.request(Q_WRITE, {
            plugin_id: PLUGIN_ID,
            input: snapshot,
          });
          Stash.patchPluginCache(snapshot);
          log("config saved");
        } catch (e) {
          this.#dirty = true; // retried on the next change
          fail("failed to save config", e);
        }
      }));
    }

    forceSave() {
      return this.flush();
    }

    // Debounced saves would be lost on tab close; keepalive fetch survives unload.
    installExitFlush() {
      const send = () => {
        if (!this.#dirty || !this.config) return;
        this.#dirty = false;
        clearTimeout(this.#timer);
        try {
          fetch(assetURL("/graphql"), {
            method: "POST",
            keepalive: true,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              query: Q_WRITE,
              variables: { plugin_id: PLUGIN_ID, input: this.config },
            }),
          }).catch(() => {});
        } catch {
          /* best effort */
        }
      };
      addEventListener("pagehide", send);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") send();
      });
    }

    // Fallback for Stash's own configurePlugin calls (replace-whole-map semantics).
    installOverwriteGuard() {
      if (!CONFIG.legacyOverwriteGuard || window.__themeSwitcherFetchGuard)
        return;
      window.__themeSwitcherFetchGuard = true;
      const original = window.fetch;
      window.fetch = (resource, init) => {
        try {
          const url =
            typeof resource === "string"
              ? resource
              : resource instanceof URL
                ? resource.href
                : "";
          if (
            this.config &&
            url.endsWith("/graphql") &&
            typeof init?.body === "string" &&
            init.body.includes("configurePlugin")
          ) {
            const body = JSON.parse(init.body);
            const vars = body.variables;
            if (
              (vars?.plugin_id ?? vars?.pluginId) === PLUGIN_ID &&
              vars.input
            ) {
              init = {
                ...init,
                body: JSON.stringify({
                  ...body,
                  variables: {
                    ...vars,
                    input: { ...this.config },
                  },
                }),
              };
            }
          }
        } catch {
          /* pass through untouched */
        }
        return original.call(window, resource, init);
      };
    }
  }

  const storage = new StorageManager();

  // ===========================================================================
  // STATE
  // ===========================================================================

  const KEYS = {
    cssVar: (t, s, v) => `cssvar-${t}-${s}-${v}`,
    snippetEnabled: (t, s, n) => `snippet-enabled-${t}-${s}-${n}`,
    snippetScopes: (t, s, n) => `snippet-scopes-${t}-${s}-${n}`,
    snippetGlobal: (t, s, n) => `snippet-global-${t}-${s}-${n}`,
    snippetVar: (t, s, n, v) => `snippet-var-${t}-${s}-${n}-${v}`,
    theme: () => "theme-switcher-active",
    colorScheme: () => "theme-switcher-color-scheme",
    linkedMode: (t, s) => `linked-mode-${t}-${s}`,
  };

  class StateManager {
    themes = [];
    colorSchemes = {};
    snippets = [];
    scopePresets = {};
    linked = {}; // themes.json `_linked`
    dropdownOpen = false;
    suppressSave = false;
    themeSequence = 0;
    #theme = null;
    #scheme = null;
    #listeners = new Map();
    #elements = new Map();

    subscribe(key, callback) {
      if (!this.#listeners.has(key)) this.#listeners.set(key, new Set());
      this.#listeners.get(key).add(callback);
      return () => this.#listeners.get(key)?.delete(callback);
    }

    notify(key, value) {
      this.#listeners.get(key)?.forEach((cb) => {
        try {
          cb(value);
        } catch (e) {
          fail(`listener for ${key} threw`, e);
        }
      });
    }

    get currentTheme() {
      return this.#theme;
    }
    set currentTheme(value) {
      if (this.#theme !== value) {
        this.#theme = value;
        this.notify("currentTheme", value);
      }
    }

    get currentScheme() {
      return this.#scheme;
    }
    set currentScheme(value) {
      if (this.#scheme !== value) {
        this.#scheme = value;
        this.notify("currentScheme", value);
      }
    }

    // Timestamp-based so a freshly loaded tab (counter at 0) can't be ignored
    // by an older tab whose counter has already climbed.
    nextSequence() {
      return (this.themeSequence = Math.max(
        this.themeSequence + 1,
        Date.now(),
      ));
    }

    getKey(type, ...args) {
      return KEYS[type]?.(...args) ?? "";
    }

    getElement(id, selector) {
      if (!this.#elements.has(id))
        this.#elements.set(id, document.querySelector(selector));
      return this.#elements.get(id);
    }
    clearElementCache() {
      this.#elements.clear();
    }

    get(key) {
      return storage.get(key);
    }
    set(key, value) {
      storage.set(key, value);
    }
    remove(key) {
      storage.remove(key);
    }

    getThemeVar(name) {
      return this.currentTheme && this.currentScheme
        ? this.get(
            this.getKey("cssVar", this.currentTheme, this.currentScheme, name),
          )
        : null;
    }
    setThemeVar(name, value) {
      if (this.currentTheme && this.currentScheme) {
        this.set(
          this.getKey("cssVar", this.currentTheme, this.currentScheme, name),
          value,
        );
      }
    }
    removeThemeVar(name) {
      if (this.currentTheme && this.currentScheme) {
        this.remove(
          this.getKey("cssVar", this.currentTheme, this.currentScheme, name),
        );
      }
    }

    getGlobalVar(name) {
      return this.currentTheme
        ? this.get(this.getKey("cssVar", this.currentTheme, "_global", name))
        : null;
    }
    setGlobalVar(name, value) {
      if (this.currentTheme) {
        this.set(
          this.getKey("cssVar", this.currentTheme, "_global", name),
          value,
        );
      }
    }
    removeGlobalVar(name) {
      if (this.currentTheme) {
        this.remove(this.getKey("cssVar", this.currentTheme, "_global", name));
      }
    }

    // Linked mode ("one base color drives the rest") exists for a scheme only if
    // themes.json has a `_linked.<theme>.schemes.<scheme>` entry for it.
    getLinkedInfo(theme = this.currentTheme, scheme = this.currentScheme) {
      const t = this.linked?.[theme];
      const base = t?.schemes?.[scheme];
      if (!t || !base) return null;
      return { bases: t.bases ?? [], vars: t.vars ?? {}, base };
    }
    isLinked() {
      return (
        hasScheme() &&
        !!this.getLinkedInfo() &&
        this.get(
          this.getKey("linkedMode", this.currentTheme, this.currentScheme),
        ) === "1"
      );
    }
    setLinked(on) {
      if (!hasScheme()) return;
      const key = this.getKey(
        "linkedMode",
        this.currentTheme,
        this.currentScheme,
      );
      if (on) this.set(key, "1");
      else this.remove(key);
    }

    getAvailableSchemes() {
      return this.getTheme(this.currentTheme)?.schemes ?? [];
    }
    getTheme(name) {
      return this.themes.find((t) => t.name === name);
    }
  }

  const state = new StateManager();
  const hasScheme = () => Boolean(state.currentTheme && state.currentScheme);
  const hasSchemeData = () => Object.keys(state.colorSchemes).length > 0;

  // ===========================================================================
  // CROSS-TAB SYNC
  // Message types and payloads are unchanged. Handlers live in REMOTE (bottom).
  // ===========================================================================

  class CrossTabSync {
    channel = null;
    enabled = false;

    initialize() {
      if (this.channel) return;
      if (typeof BroadcastChannel === "undefined") {
        log("BroadcastChannel unsupported, cross-tab sync disabled");
        return;
      }
      try {
        this.channel = new BroadcastChannel("theme-switcher-sync");
        this.enabled = true;
        this.channel.addEventListener("message", (e) =>
          this.handleMessage(e.data),
        );
      } catch (e) {
        fail("BroadcastChannel init failed", e);
      }
    }

    broadcast(type, data) {
      if (this.enabled) this.channel?.postMessage({ type, data });
    }

    async handleMessage(message) {
      const handler = REMOTE[message?.type];
      if (!handler) return;
      try {
        await handler(message.data ?? {});
      } catch (e) {
        fail(`sync "${message.type}" failed`, e);
      }
    }

    close() {
      this.channel?.close();
      this.channel = null;
      this.enabled = false;
    }
  }

  const crossTabSync = new CrossTabSync();

  // ===========================================================================
  // CSS VARIABLES
  // ===========================================================================

  const rootEl = () => document.documentElement;

  // Everything editable for the current theme: the static lists plus the bases
  // of the theme's linked mode (if it has one).
  const schemeVarList = () => [
    ...SCHEME_VARS,
    ...(state.getLinkedInfo()?.bases ?? []),
  ];
  const scopeForVar = (name) => (GLOBAL_NAMES.has(name) ? "global" : "scheme");

  // Coloris only understands hex / rgb / hsl. Anything else (oklch(from …),
  // color-mix(), named colors) is rasterised by the browser and read back.
  const PICKER_NATIVE = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\(.*\))$/i;
  let probeCtx = null;
  function toPickerColor(raw) {
    const value = (raw ?? "").trim();
    if (!value || PICKER_NATIVE.test(value)) return value;
    try {
      if (!CSS.supports("color", value)) return value;
      probeCtx ??= document
        .createElement("canvas")
        .getContext("2d", { willReadFrequently: true });
      probeCtx.clearRect(0, 0, 1, 1);
      probeCtx.fillStyle = "#000";
      probeCtx.fillStyle = value;
      probeCtx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = probeCtx.getImageData(0, 0, 1, 1).data;
      const hex = (n) => n.toString(16).padStart(2, "0");
      return `#${hex(r)}${hex(g)}${hex(b)}${a < 255 ? hex(a) : ""}`;
    } catch {
      return value;
    }
  }

  class CSSVariableManager {
    static #defaults = new Map();
    static #pristine = new Map(); // var -> computed value with no user overrides

    static setVar(name, value) {
      rootEl().style.setProperty(name, value);
    }

    static removeVar(name) {
      rootEl().style.removeProperty(name);
    }

    // Raw computed value. For custom properties that is the substituted token
    // string (e.g. "oklch(from #80868c 20% c h)"), not a resolved color.
    static computed(name) {
      return getComputedStyle(rootEl()).getPropertyValue(name).trim();
    }
    static getComputedVar(name) {
      return this.computed(name);
    }

    static invalidateDefaults() {
      this.#defaults.clear();
    }

    // Defaults for the active mode. Linked mode layers the theme's shared linked
    // vars, then this scheme's base values, over the individual defaults.
    static schemeDefaults() {
      if (!hasScheme()) return null;
      const linked = state.isLinked();
      const key = `${state.currentTheme}\0${state.currentScheme}\0${linked}`;
      if (!this.#defaults.has(key)) {
        const own =
          state.colorSchemes[state.currentTheme]?.[state.currentScheme] ?? null;
        const info = linked ? state.getLinkedInfo() : null;
        this.#defaults.set(
          key,
          own && info ? { ...own, ...info.vars, ...info.base } : own,
        );
      }
      return this.#defaults.get(key);
    }

    static defaultFor(name, scope = scopeForVar(name)) {
      return scope === "global"
        ? CONFIG.globalVarDefaults?.[name]
        : this.schemeDefaults()?.[name];
    }

    static #overrideFor(name, scope) {
      return scope === "global"
        ? state.getGlobalVar(name)
        : state.getThemeVar(name);
    }

    static #managed() {
      return new Set([
        ...schemeVarList().map((v) => v.name),
        ...GLOBAL_VARS.map((v) => v.name),
        ...Object.keys(this.schemeDefaults() ?? {}),
      ]);
    }

    // Inline value := the user's override, else the default exactly as written
    // (var() references stay live, so the browser keeps derived colors in step).
    static applyVar(name, scope = scopeForVar(name)) {
      const value =
        this.#overrideFor(name, scope) || this.defaultFor(name, scope);
      if (value) this.setVar(name, value);
      else this.removeVar(name);
    }

    static loadAllThemeVars() {
      const names = this.#managed();

      // Pass 1: defaults only, recording how each var looks untouched. This is
      // what "modified" is measured against, however the value is derived.
      for (const name of names) {
        const def = this.defaultFor(name);
        if (def) this.setVar(name, def);
        else this.removeVar(name);
      }
      this.#pristine = new Map([...names].map((n) => [n, this.computed(n)]));

      // Pass 2: the user's overrides on top.
      for (const name of names) {
        const own = this.#overrideFor(name, scopeForVar(name));
        if (own) this.setVar(name, own);
      }
    }

    static clearAllThemeVars() {
      for (const name of this.#managed()) this.removeVar(name);
      this.#pristine.clear();
    }

    // Own override, or a computed value that differs from the untouched one
    // (a parent or base changed).
    static isModified(name, scope = scopeForVar(name)) {
      if (this.#overrideFor(name, scope)) return true;
      return (
        this.#pristine.has(name) &&
        this.computed(name) !== this.#pristine.get(name)
      );
    }

    // Current color of a var in a form the picker accepts.
    static resolveValue(name) {
      return state.getThemeVar(name) || toPickerColor(this.computed(name));
    }
    static resolveGlobalValue(name) {
      return (
        (state.currentTheme && state.getGlobalVar(name)) ||
        toPickerColor(this.computed(name))
      );
    }
    static resolveDerivedSchemeVar(name) {
      return {
        value: this.resolveValue(name),
        isModified: this.isModified(name, "scheme"),
      };
    }
    static resolveDerivedGlobalVar(name) {
      return {
        value: this.resolveGlobalValue(name),
        isModified: this.isModified(name, "global"),
      };
    }
  }

  // ===========================================================================
  // COLOR OPERATIONS
  // One implementation of set / reset, shared by local handlers, favorites and
  // cross-tab sync. Callers decide whether to persist (wrap in storage.silent
  // for remote changes) and whether to broadcast.
  // ===========================================================================

  function syncInput(input, name, scope) {
    if (!input) return;
    ColorisManager.resetInput(
      input,
      scope === "global"
        ? CSSVariableManager.resolveGlobalValue(name)
        : CSSVariableManager.resolveValue(name),
    );
    ColorisManager.markModified(
      input,
      CSSVariableManager.isModified(name, scope),
    );
  }

  // Derived colors move when a parent or base does, so after any change every
  // input's value / modified flag is re-read once per frame.
  const refreshInputs = perFrame((_, except) => ui.refreshColorInputs(except));

  const ColorOps = {
    scheduleRefresh(except) {
      refreshInputs("inputs", except);
    },

    setVar(varName, value, scope = "scheme", input = colorInput(varName)) {
      CSSVariableManager.setVar(varName, value);
      if (scope === "global") state.setGlobalVar(varName, value);
      else state.setThemeVar(varName, value);

      if (input) {
        ColorisManager.updateInput(input, value);
        ColorisManager.markModified(input, true);
      }
      ui.updatePinState(varName);
      this.scheduleRefresh(input);
    },

    resetVar(varName, scope = "scheme", input = colorInput(varName)) {
      if (scope === "global") {
        state.removeGlobalVar(varName);
      } else {
        if (!hasScheme()) return;
        state.removeThemeVar(varName);
      }
      CSSVariableManager.applyVar(varName, scope);
      syncInput(input, varName, scope);
      ui.updatePinState(varName);
      this.scheduleRefresh(input);
    },

    resetVars(vars, scope) {
      const keyScope = scope === "global" ? "_global" : state.currentScheme;
      storage.batchRemove(
        vars.map((v) =>
          state.getKey("cssVar", state.currentTheme, keyScope, v.name),
        ),
      );
      const s = scope === "global" ? "global" : "scheme";
      for (const { name } of vars) CSSVariableManager.applyVar(name, s);
      for (const { name } of vars) syncInput(colorInput(name), name, s);
      this.scheduleRefresh();
    },

    resetGroup(group) {
      this.resetVars(group.vars, group.scope);
    },

    resetAll() {
      this.resetVars(CONFIG.editableVars, "scheme");
    },

    // Linked mode: drop per-color overrides for everything the linked block
    // derives, so the bases drive them again.
    relinkAll() {
      const info = state.getLinkedInfo();
      if (!info) return;
      this.resetVars(
        Object.keys(info.vars).map((name) => ({ name })),
        "scheme",
      );
    },

    setLinkedMode(on) {
      if (!state.getLinkedInfo()) return false;
      state.setLinked(on);
      CSSVariableManager.loadAllThemeVars();
      ui.updateAllColorInputs();
      return true;
    },
  };

  // ===========================================================================
  // COLORIS
  // ===========================================================================

  class ColorisManager {
    static #assets = null;

    // Live updates while dragging: input chrome is immediate, the page-wide
    // CSS variable work runs at most once per frame.
    static #live = perFrame((varName, color, input) => {
      CSSVariableManager.setVar(varName, color);
      ui.updatePinState(varName);
      if (input.dataset.snippet) {
        SnippetManager.setVar(input.dataset.snippet, varName, color);
      } else {
        ColorisManager.markModified(input, true);
        ColorOps.scheduleRefresh(input);
      }
    });

    static loadAssets() {
      if (window.Coloris) return Promise.resolve();
      return (this.#assets ??= Promise.all([
        inject("link", {
          rel: "stylesheet",
          href: assetURL(CONFIG.files.colorisCss),
        }),
        inject("script", { src: assetURL(CONFIG.files.colorisJs) }),
      ]).then(
        () => {},
        (e) => {
          this.#assets = null;
          throw e;
        },
      ));
    }

    static updateSwatches() {
      if (!window.Coloris) return;
      const swatches = SwatchPinManager.getAll();
      Coloris({ swatches });
      // Coloris doesn't clear already-rendered swatch nodes when the list is empty.
      if (!swatches.length) {
        const el = document.querySelector(".clr-swatches");
        if (el) el.innerHTML = "";
      }
    }

    static updateInput(input, value) {
      if (!input) return;
      input.value = value;
      input.style.background = value;
      window.Coloris?.set?.(input, value);
      const field = input.closest(".clr-field");
      if (field) field.style.color = value;
    }

    // Re-creates the Coloris wrapper so the swatch button reflects `value`.
    static resetInput(input, value = "") {
      if (!input) return;
      const varName = input.dataset.varName;
      window.Coloris?.close?.();

      const field = input.closest(".clr-field");
      if (field) {
        field.parentNode.insertBefore(input, field);
        field.remove();
      }

      input.style.cssText = "";
      input.value = value;
      input.dataset.varName = varName;
      input.style.background = value || "transparent";

      if (window.Coloris) {
        Coloris({ el: input });
        // Coloris builds its wrapper asynchronously.
        setTimeout(() => {
          const f = input.closest(".clr-field");
          if (f && value) f.style.color = value;
        }, 100);
      }
    }

    static markModified(input, isModified) {
      input
        ?.closest(".theme-switcher__color-row")
        ?.setAttribute("data-modified", String(!!isModified));
    }

    static async initialize() {
      try {
        await this.loadAssets();
      } catch (e) {
        fail("Coloris failed to load", e);
        return;
      }
      const swatches = SwatchPinManager.getAll();
      Coloris({
        el: ".theme-switcher__color-input",
        inline: false,
        parent: "body",
        theme: "polaroid",
        themeMode: "dark",
        formatToggle: true,
        alpha: true,
        swatches: swatches.length ? swatches : false,
        onChange: (color, input) => {
          const varName = input?.dataset?.varName;
          if (!varName) return;
          input.value = color;
          input.style.background = color;
          const field = input.closest(".clr-field");
          if (field) field.style.color = color;
          ColorisManager.#live(varName, color, input);
        },
      });
    }

    static initializeAll() {
      document
        .querySelectorAll(".theme-switcher__color-input")
        .forEach((input) => {
          const name = input.dataset.varName;
          this.updateInput(input, CSSVariableManager.resolveValue(name));
          this.markModified(input, !!state.getThemeVar(name));
        });
    }
  }

  // ===========================================================================
  // DATA LOADER
  // ===========================================================================

  class DataLoader {
    static async fetchJSON(url) {
      try {
        const res = await fetch(assetURL(url));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (e) {
        fail(`failed to fetch ${url}`, e);
        return null;
      }
    }

    static async fetchAll() {
      const data = await this.fetchJSON(CONFIG.files.themesJson);
      if (!data) return;

      const { colorSchemes } = data;
      if (!colorSchemes || typeof colorSchemes !== "object") {
        fail("themes.json: missing or invalid colorSchemes");
        return;
      }
      if (!Array.isArray(data.themes)) {
        fail("themes.json: missing or invalid themes array");
        return;
      }

      CONFIG.globalVarDefaults = data._global || {};

      // Optional `_schemeDefaults: { <themeName>: { --var: value } }` holds values shared
      // by every scheme of a theme. Merged in here, after the scheme's own vars, so the
      // rest of the engine (and the UI) still sees a complete per-scheme map.
      const shared = data._schemeDefaults || {};
      for (const [themeName, schemes] of Object.entries(colorSchemes)) {
        const base = shared[themeName];
        if (!base) continue;
        for (const [schemeName, vars] of Object.entries(schemes)) {
          const merged = { ...vars };
          for (const [k, v] of Object.entries(base))
            if (!(k in merged)) merged[k] = v;
          schemes[schemeName] = merged;
        }
      }
      state.colorSchemes = colorSchemes;
      state.linked = data._linked || {};
      CSSVariableManager.invalidateDefaults();
      // Scheme names come from colorSchemes keys; no separate schemes[] in the JSON.
      state.themes = data.themes.map((theme) => ({
        ...theme,
        schemes: Object.keys(colorSchemes[theme.name] || {}),
      }));
      log(
        "themes:",
        state.themes.map((t) => t.name),
      );
    }

    static async fetchSnippets() {
      const data = await this.fetchJSON(CONFIG.files.snippetsJson);
      if (!data) {
        warn("no snippets.json (fine if you don't use snippets)");
        return;
      }
      if (Array.isArray(data)) {
        state.snippets = data;
        state.scopePresets = {};
      } else if (Array.isArray(data.snippets)) {
        state.snippets = data.snippets;
        state.scopePresets = data.scopePresets || {};
      } else {
        warn("invalid snippets.json format");
      }
    }
  }

  // ===========================================================================
  // THEME MANAGER
  // ===========================================================================

  const quietIf = (silent, fn) => (silent ? storage.silent(fn) : fn());

  class ThemeManager {
    static #committed = null; // <link> currently providing the theme
    static #pending = null; // { link, cancel } for an in-flight load
    static #queued = false;

    static async apply(themeName, schemeName = null, fromSync = false) {
      if (!themeName || themeName === "no-theme")
        return this.applyNoTheme(fromSync);

      const theme = state.getTheme(themeName);
      if (!theme) {
        fail(`theme not found: ${themeName}`);
        return;
      }
      if (!schemeName || !theme.schemes.includes(schemeName))
        schemeName = theme.schemes[0];

      const sequence = fromSync ? state.themeSequence : state.nextSequence();
      log(
        `apply ${themeName}/${schemeName}`,
        fromSync ? "(sync)" : `[seq ${sequence}]`,
      );

      quietIf(fromSync, () => {
        state.set(state.getKey("theme"), themeName);
        state.set(state.getKey("colorScheme"), schemeName);
      });

      await this.loadThemeCSS(theme.file);

      // A newer local request superseded this one while the CSS was loading.
      if (!fromSync && sequence !== state.themeSequence) return;

      state.currentTheme = themeName;
      state.currentScheme = schemeName;
      this.refresh();

      if (!fromSync) {
        crossTabSync.broadcast("theme-change", {
          theme: themeName,
          scheme: schemeName,
          sequence,
        });
      }
    }

    // Single pipeline for "theme/scheme changed": vars, then snippets.
    static refresh() {
      this.#queued = false;
      if (!state.currentTheme || !hasSchemeData()) return Promise.resolve();
      CSSVariableManager.loadAllThemeVars();
      return SnippetManager.reload();
    }

    // Observers fire once per setter; this collapses them (and apply()'s own
    // refresh) into a single run.
    static scheduleRefresh() {
      if (this.#queued) return;
      this.#queued = true;
      queueMicrotask(() => {
        if (this.#queued) this.refresh();
      });
    }

    static #overlay() {
      const el = document.createElement("div");
      el.style.cssText =
        "position:fixed;inset:0;background:var(--body,#394b59);z-index:999999;" +
        "opacity:1;transition:opacity .15s;pointer-events:none";
      document.body.appendChild(el);
      return el;
    }

    static loadThemeCSS(filename) {
      const ID = "theme-switcher-css";
      const current = () => this.#committed ?? document.getElementById(ID);

      this.#pending?.cancel();
      // Cover the page only on the first switch away from the stock look.
      const overlay = current() ? null : this.#overlay();

      return new Promise((resolve) => {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = assetURL(CONFIG.dirs.themes + filename);

        let done = false;
        let timer = 0;
        const settle = (ok) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (this.#pending?.link === link) this.#pending = null;

          if (!ok) {
            link.remove();
            overlay?.remove();
            resolve();
            return;
          }
          const old = current();
          old?.removeAttribute("id");
          link.id = ID;
          this.#committed = link;
          // Let the new sheet paint before dropping the old one.
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              old?.remove();
              if (overlay) {
                overlay.style.opacity = "0";
                setTimeout(() => overlay.remove(), 150);
              }
              resolve();
            }),
          );
        };

        timer = setTimeout(() => settle(false), 15000);
        link.onload = () => settle(true);
        link.onerror = () => {
          warn("theme CSS failed to load:", link.href);
          settle(false);
        };
        this.#pending = { link, cancel: () => settle(false) };
        document.head.appendChild(link);
      });
    }

    static async applyNoTheme(fromSync = false) {
      const sequence = fromSync ? state.themeSequence : state.nextSequence();

      this.#pending?.cancel();
      const link =
        this.#committed ?? document.getElementById("theme-switcher-css");
      link?.remove();
      this.#committed = null;

      CSSVariableManager.clearAllThemeVars(); // needs the current theme/scheme, so before nulling
      SnippetManager.clearAllStyles();

      quietIf(fromSync, () => {
        state.set(state.getKey("theme"), "no-theme");
        state.remove(state.getKey("colorScheme"));
      });

      state.currentTheme = null;
      state.currentScheme = null;

      if (!fromSync) {
        crossTabSync.broadcast("theme-change", {
          theme: "no-theme",
          scheme: null,
          sequence,
        });
      }
    }

    static async switchScheme(schemeName) {
      if (state.currentTheme) await this.apply(state.currentTheme, schemeName);
    }
  }

  // ===========================================================================
  // SNIPPET MANAGER
  // ===========================================================================

  class SnippetManager {
    static #gen = 0; // bumped whenever in-flight applies should be discarded
    static #css = new Map(); // file -> Promise<string>
    static #norm = { src: null, list: [] };

    // --- helpers ---------------------------------------------------------------

    static #key(type, name, extra) {
      return state.getKey(
        type,
        state.currentTheme,
        state.currentScheme,
        name,
        extra,
      );
    }

    static styleId(name) {
      return `snippet-css-${state.currentTheme}-${state.currentScheme}-${name}`;
    }

    static #removeStyle(id) {
      document.getElementById(id)?.remove();
    }

    static #fetchCSS(file) {
      if (!this.#css.has(file)) {
        const p = fetch(assetURL(CONFIG.dirs.snippets + file)).then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status} for ${file}`);
          return r.text();
        });
        p.catch(() => this.#css.delete(file));
        this.#css.set(file, p);
      }
      return this.#css.get(file);
    }

    static invalidateCache() {
      this.#css.clear();
    }

    // Normalised snippet list, memoised per state.snippets array.
    static all() {
      if (this.#norm.src !== state.snippets) {
        this.#norm = { src: state.snippets, list: [] };
        this.#norm.list = state.snippets
          .map((r) => this.normalizeSnippet(r))
          .filter(Boolean);
      }
      return this.#norm.list;
    }

    static find(name) {
      return this.all().find((s) => s.name === name) ?? null;
    }

    // --- vars ------------------------------------------------------------------

    static applyVars(snippet) {
      if (!hasScheme() || !snippet.vars) return;
      for (const [varName, meta] of Object.entries(snippet.vars)) {
        let value = state.get(this.#key("snippetVar", snippet.name, varName));
        if (!value && meta.default !== undefined) {
          value =
            meta.type === "number"
              ? `${meta.default}${meta.unit || ""}`
              : meta.default;
        }
        if (value) CSSVariableManager.setVar(varName, value);
      }
    }

    static clearVars(snippet) {
      if (snippet.vars)
        Object.keys(snippet.vars).forEach((v) =>
          CSSVariableManager.removeVar(v),
        );
    }

    static clearAllStyles() {
      this.#gen++;
      document
        .querySelectorAll('style[id^="snippet-css-"]')
        .forEach((el) => el.remove());
    }

    // --- CSS transform (unchanged logic) ---------------------------------------

    // Split CSS into typed segments based on /* switcher: global|scoped */ annotations.
    // Content before any annotation defaults to 'scoped'.
    // Fully backward-compatible: files with no annotations return a single scoped segment.
    static parseAnnotatedCSS(css) {
      const segments = [];
      const markerPattern = /\/\*\s*switcher:\s*(global|scoped)\s*\*\//g;

      let lastIndex = 0;
      let currentType = "scoped";
      let match;

      while ((match = markerPattern.exec(css)) !== null) {
        const chunk = css.substring(lastIndex, match.index).trim();
        if (chunk) segments.push({ type: currentType, css: chunk });
        currentType = match[1];
        lastIndex = match.index + match[0].length;
      }

      const remaining = css.substring(lastIndex).trim();
      if (remaining) segments.push({ type: currentType, css: remaining });

      return segments;
    }

    // Splits a selector list on top-level commas only, ignoring commas that
    // are nested inside parentheses (e.g. the argument list of :has(), :not(), :is()).
    static splitTopLevel(str, sep = ",") {
      const result = [];
      let depth = 0;
      let current = "";

      for (const ch of str) {
        if (ch === "(") depth++;
        else if (ch === ")") depth--;

        if (ch === sep && depth === 0) {
          result.push(current.trim());
          current = "";
        } else {
          current += ch;
        }
      }
      if (current.trim()) result.push(current.trim());
      return result;
    }

    // If `sel` starts with cardClass, returns [chainedAndPseudos, descendants]:
    // chainedAndPseudos is everything attached directly to the card class (classes,
    // pseudo-classes/elements) including any parenthesized argument lists, stopping
    // at the first *top-level* whitespace (i.e. not whitespace inside a :has(...) etc.
    // argument list). descendants is whatever follows via a descendant combinator.
    static matchCardPrefix(sel, cardClass) {
      if (!sel.startsWith(cardClass)) return null;

      let depth = 0;
      let j = cardClass.length;

      while (j < sel.length) {
        const ch = sel[j];
        if (depth === 0 && /\s/.test(ch)) break;
        if (ch === "(") depth++;
        else if (ch === ")") depth--;
        j++;
      }

      return [sel.slice(cardClass.length, j), sel.slice(j).trim()];
    }

    static transformCardCSS(css, cardClass, scopeSelectors) {
      const rulePattern = /([^{}]+)\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g;

      let transformed = "";
      let match;
      let lastIndex = 0;

      while ((match = rulePattern.exec(css)) !== null) {
        transformed += css.substring(lastIndex, match.index);

        const [fullMatch, selectorsStr, properties] = match;
        const selectorList = this.splitTopLevel(selectorsStr);

        const transformedSelectors = selectorList.flatMap((sel) => {
          const cardMatch = this.matchCardPrefix(sel, cardClass);
          if (!cardMatch) return [];

          const [chainedAndPseudos, descendants] = cardMatch;

          return scopeSelectors.map((scopeSel) => {
            let result = scopeSel + chainedAndPseudos;
            if (descendants) result += " " + descendants;
            return result;
          });
        });

        if (transformedSelectors.length > 0) {
          transformed +=
            transformedSelectors.join(",\n") + " {" + properties + "}";
        }

        lastIndex = match.index + fullMatch.length;
      }

      transformed += css.substring(lastIndex);
      return transformed;
    }

    static #build(snippet, css, scopes, global) {
      const segments = this.parseAnnotatedCSS(css);
      const globalCss = segments
        .filter((s) => s.type === "global")
        .map((s) => s.css)
        .join("\n");
      const scopedCss = segments
        .filter((s) => s.type === "scoped")
        .map((s) => s.css)
        .join("\n");

      let out = "";
      if (global && globalCss.trim())
        out += `/* switcher: global */\n${globalCss}\n`;

      out += scopes
        .map((scopeName) => {
          const selector = snippet.scopes[scopeName] || "body";
          const card = selector.match(/\.([\w-]+)-card/);
          const body = card
            ? this.transformCardCSS(
                scopedCss,
                `.${card[1]}-card`,
                this.splitTopLevel(selector),
              )
            : scopedCss;
          return `/* scope: ${scopeName} */\n${body}`;
        })
        .join("\n");
      return out;
    }

    static async apply(snippet, enabled, scopes = [], global = true) {
      if (!hasScheme()) return;
      const id = this.styleId(snippet.name);

      if (!enabled) {
        this.#removeStyle(id);
        this.clearVars(snippet);
        return;
      }

      const gen = this.#gen;
      try {
        const css = await this.#fetchCSS(snippet.file);
        // Theme/scheme changed or everything was cleared while we were fetching.
        if (gen !== this.#gen || id !== this.styleId(snippet.name)) return;

        let style = document.getElementById(id);
        if (!style) {
          style = document.createElement("style");
          style.id = id;
          document.head.appendChild(style);
        }
        style.textContent = this.#build(snippet, css, scopes, global);
        this.applyVars(snippet);
      } catch (e) {
        warn(`snippet "${snippet.name}" failed to load`, e);
      }
    }

    // Re-applies every snippet for the current theme/scheme. Fetched CSS is cached,
    // so switching schemes no longer re-downloads anything.
    static reload() {
      this.clearAllStyles();
      return Promise.all(
        this.all().map((s) =>
          this.apply(
            s,
            this.getEnabled(s.name),
            this.getScopes(s.name),
            this.getGlobal(s.name),
          ),
        ),
      );
    }

    static loadAll() {
      return this.reload();
    }

    // --- persisted state -------------------------------------------------------

    static getEnabled(name) {
      return (
        hasScheme() && state.get(this.#key("snippetEnabled", name)) === "1"
      );
    }

    static getScopes(name) {
      if (!hasScheme()) return ["all"];
      const raw = state.get(this.#key("snippetScopes", name));
      try {
        return raw ? JSON.parse(raw) : ["all"];
      } catch (e) {
        fail("bad scopes value", raw, e);
        return ["all"];
      }
    }

    static getGlobal(name) {
      return (
        !hasScheme() || state.get(this.#key("snippetGlobal", name)) !== "0"
      );
    }

    static setEnabled(name, enabled) {
      if (!hasScheme()) return;
      if (enabled) {
        state.set(this.#key("snippetEnabled", name), "1");
      } else {
        // Absence means disabled / no scopes.
        state.remove(this.#key("snippetEnabled", name));
        state.remove(this.#key("snippetScopes", name));
      }
    }

    static setScopes(name, scopes) {
      if (!hasScheme()) return;
      const key = this.#key("snippetScopes", name);
      if (scopes?.length) state.set(key, JSON.stringify(scopes));
      else state.remove(key);
    }

    static setGlobal(name, enabled) {
      if (!hasScheme()) return;
      const key = this.#key("snippetGlobal", name);
      if (enabled)
        state.remove(key); // absence = on
      else state.set(key, "0");
    }

    static setVar(snippetName, varName, value) {
      if (hasScheme())
        state.set(this.#key("snippetVar", snippetName, varName), value);
    }

    // File name without folder or .css extension
    static fileStem(file) {
      return String(file || "")
        .split("/")
        .pop()
        .replace(/\.css$/i, "")
        .trim();
    }

    static normalizeSnippet(raw) {
      if (typeof raw === "string") {
        const stem = this.fileStem(raw);
        return {
          name: stem,
          displayName: stem,
          file: raw,
          vars: {},
          scopes: { all: "body" },
          category: null,
          hasGlobal: false,
        };
      }

      if (raw && typeof raw === "object") {
        const stemOf = (r) =>
          (typeof r === "string"
            ? this.fileStem(r)
            : r && (r.name || this.fileStem(r.file))) || "unnamed";
        const baseName = stemOf(raw);
        // Category: explicit value, else the folder part of "file"
        const folder = raw.file?.includes("/")
          ? raw.file.split("/").slice(0, -1).join("/")
          : null;
        const category = raw.category || folder || null;
        // Same display name in several categories: qualify the key so state,
        // <style> ids and DOM lookups don't collide.
        const isDuplicate =
          category &&
          (state.snippets || []).filter((r) => stemOf(r) === baseName).length >
            1;
        const name = isDuplicate ? `${category}: ${baseName}` : baseName;
        // Scopes: inline object, or a string naming an entry in "scopePresets"
        const scopes =
          typeof raw.scopes === "string"
            ? (state.scopePresets || {})[raw.scopes] || { all: "body" }
            : raw.scopes || { all: "body" };
        return {
          name,
          displayName: baseName,
          file: raw.file || `${name}.css`,
          vars: raw.vars || {},
          scopes,
          category,
          hasGlobal: raw.hasGlobal === true,
        };
      }

      warn("invalid snippet entry", raw);
      return null;
    }

    static disableAll() {
      if (!hasScheme()) return;
      this.#gen++;
      const keys = [];
      for (const s of this.all()) {
        keys.push(
          this.#key("snippetEnabled", s.name),
          this.#key("snippetScopes", s.name),
          this.#key("snippetGlobal", s.name),
        );
        for (const varName of Object.keys(s.vars ?? {})) {
          keys.push(this.#key("snippetVar", s.name, varName));
        }
        this.#removeStyle(this.styleId(s.name));
        this.clearVars(s);
      }
      storage.batchRemove(keys);
    }
  }

  // ===========================================================================
  // FAVORITES
  // ===========================================================================

  class FavoritesManager {
    static getFavoritesIndex() {
      return storage.get("favorites-index") || [];
    }

    static getAll() {
      return this.getFavoritesIndex()
        .map((n) => storage.get(`favorite-${n}`))
        .filter(Boolean);
    }

    static async save(name) {
      const colors = {};
      for (const v of schemeVarList()) {
        const override = state.getThemeVar(v.name);
        if (override) colors[v.name] = override;
      }

      // Derived global vars without an override are omitted; they re-derive
      // from their parent when it is restored.
      const globalColors = {};
      for (const v of GLOBAL_VARS) {
        const override = state.getGlobalVar(v.name);
        if (override) globalColors[v.name] = override;
      }

      const snippets = {};
      for (const snippet of SnippetManager.all()) {
        if (!SnippetManager.getEnabled(snippet.name)) continue;

        const vars = {};
        for (const [varName, meta] of Object.entries(snippet.vars ?? {})) {
          const saved = state.get(
            state.getKey(
              "snippetVar",
              state.currentTheme,
              state.currentScheme,
              snippet.name,
              varName,
            ),
          );
          const def =
            meta.default === undefined
              ? null
              : meta.type === "number"
                ? `${meta.default}${meta.unit || ""}`
                : String(meta.default);
          if (saved && saved !== def) vars[varName] = saved;
        }

        const entry = {
          enabled: true,
          scopes: SnippetManager.getScopes(snippet.name),
        };
        if (!SnippetManager.getGlobal(snippet.name)) entry.global = false;
        if (Object.keys(vars).length) entry.vars = vars;
        snippets[snippet.name] = entry;
      }

      const linked = state.isLinked();
      if (
        !linked &&
        ![colors, globalColors, snippets].some((o) => Object.keys(o).length)
      )
        return false;

      const index = [...this.getFavoritesIndex()];
      const isNew = !index.includes(name);
      // Overwriting an existing favorite is always allowed; the cap is for new ones.
      if (isNew && index.length >= CONFIG.maxFavorites) return "limit";

      const favorite = { name, colors, globalColors, snippets, linked };
      storage.set(`favorite-${name}`, favorite);
      if (isNew) storage.set("favorites-index", [...index, name]);

      crossTabSync.broadcast("favorite-change", {
        action: "save",
        name,
        favorite,
      });
      return true;
    }

    // Applies a favorite to the live page. Storage writes all happen
    // synchronously (so callers can wrap this in storage.silent); the returned
    // promise only covers snippet CSS loading.
    static applyData(favorite) {
      const updates = {};
      for (const [varName, value] of Object.entries(favorite.colors ?? {})) {
        updates[
          state.getKey(
            "cssVar",
            state.currentTheme,
            state.currentScheme,
            varName,
          )
        ] = value;
      }
      storage.batchSet(updates);
      for (const [varName, value] of Object.entries(
        favorite.globalColors ?? {},
      )) {
        state.setGlobalVar(varName, value);
      }
      // Mode first: it decides which defaults the overrides sit on top of.
      // (Favorites saved before linked mode existed leave the mode alone.)
      if (typeof favorite.linked === "boolean" && state.getLinkedInfo()) {
        state.setLinked(favorite.linked);
      }
      CSSVariableManager.loadAllThemeVars();
      ui.updateAllColorInputs();

      // Snippets: full replacement.
      SnippetManager.disableAll();
      const jobs = [];
      for (const snippet of SnippetManager.all()) {
        const saved = favorite.snippets?.[snippet.name];
        const enabled = !!saved?.enabled;
        const scopes = saved?.scopes ?? [];
        const global = saved?.global !== false;
        if (enabled) {
          SnippetManager.setEnabled(snippet.name, true);
          SnippetManager.setScopes(snippet.name, scopes);
          if (!global) SnippetManager.setGlobal(snippet.name, false);
          for (const [varName, value] of Object.entries(saved.vars ?? {})) {
            SnippetManager.setVar(snippet.name, varName, value);
          }
        }
        jobs.push(SnippetManager.apply(snippet, enabled, scopes, global));
      }
      return Promise.all(jobs);
    }

    static async apply(name) {
      const favorite = storage.get(`favorite-${name}`);
      if (!favorite) return;

      let done;
      state.suppressSave = true; // ignore change events fired by Coloris while inputs update
      try {
        done = this.applyData(favorite);
      } finally {
        state.suppressSave = false;
      }
      await done;

      ui.buildSnippetUI();
      requestAnimationFrame(() => ui.applyDropdownStyles());
      crossTabSync.broadcast("favorite-applied", { name, favorite });
    }

    static async delete(name) {
      storage.remove(`favorite-${name}`);
      storage.set(
        "favorites-index",
        this.getFavoritesIndex().filter((n) => n !== name),
      );
      crossTabSync.broadcast("favorite-change", { action: "delete", name });
    }
  }

  // ===========================================================================
  // SWATCH PINS
  // ===========================================================================

  class SwatchPinManager {
    static getAll() {
      return storage.get("coloris-swatches") || [];
    }

    static isColorPinned(color) {
      return this.getAll().includes(color);
    }

    static async pin(color) {
      const current = this.getAll();
      if (current.includes(color)) return;
      const swatches = [...current, color];
      storage.set("coloris-swatches", swatches);
      crossTabSync.broadcast("swatch-pin-change", { swatches });
    }

    static async unpin(color) {
      const swatches = this.getAll().filter((c) => c !== color);
      storage.set("coloris-swatches", swatches);
      crossTabSync.broadcast("swatch-pin-change", { swatches });
    }
  }

  // ===========================================================================
  // UI CONTROLLER (state observers -> UIManager)
  // Theme/scheme work itself lives in ThemeManager.refresh(); this only
  // updates the UI, batched into one frame.
  // ===========================================================================

  class UIController {
    static #ready = false;
    static #raf = 0;
    static #pending = { snippets: false, inputs: false };

    static initialize() {
      if (this.#ready) return;
      this.#ready = true;
      state.subscribe("currentTheme", (t) => this.onThemeChange(t));
      state.subscribe("currentScheme", (s) => this.onSchemeChange(s));
    }

    static onThemeChange(themeName) {
      if (!themeName || themeName === "no-theme") {
        ui.highlightActiveTheme("no-theme");
        ui.hideThemeElements();
        ui.updateButtonLabel("Themes");
        return;
      }
      ui.highlightActiveTheme(themeName);
      ui.showThemeElements();

      const theme = state.getTheme(themeName);
      if (theme) {
        ui.updateButtonLabel(theme.label || theme.name);
        ThemeManager.scheduleRefresh();
      }
      // Inputs too: switching to a theme that reuses the scheme name doesn't fire onSchemeChange.
      this.#queueSync({ snippets: true, inputs: true });
    }

    static onSchemeChange(schemeName) {
      if (!hasSchemeData()) return;
      ThemeManager.scheduleRefresh();
      ui.highlightActiveScheme(schemeName);
      if (schemeName) {
        ui.updateButtonLabel(
          schemeName.charAt(0).toUpperCase() + schemeName.slice(1),
        );
      }
      this.#queueSync({ snippets: true, inputs: true });
    }

    static #queueSync({ snippets = false, inputs = false }) {
      this.#pending.snippets ||= snippets;
      this.#pending.inputs ||= inputs;
      if (this.#raf) return;
      this.#raf = requestAnimationFrame(() => {
        this.#raf = 0;
        const todo = this.#pending;
        this.#pending = { snippets: false, inputs: false };
        if (todo.snippets && state.snippets.length) ui.buildSnippetUI();
        if (todo.inputs) ui.updateAllColorInputs();
        ui.applyDropdownStyles();
      });
    }
  }

  // ===========================================================================
  // DOM EVENT HANDLERS (local user actions)
  // ===========================================================================

  const scopeOf = (el) =>
    el?.closest(".theme-switcher__color-row")?.getAttribute("data-scope") ===
    "global"
      ? "global"
      : "scheme";

  class EventHandlers {
    static #bound = false;

    static setupColorInput() {
      if (this.#bound) return;
      this.#bound = true;
      document.addEventListener("change", (e) => {
        const input = e.target;
        // Snippet colour inputs share the class but are persisted by the UI (coloris:pick).
        if (
          !input.matches?.(".theme-switcher__color-input") ||
          input.dataset.snippet ||
          state.suppressSave
        )
          return;

        const varName = input.dataset.varName;
        const value = input.value;
        const scope = scopeOf(input);

        ColorOps.setVar(varName, value, scope, input);
        crossTabSync.broadcast("color-var-change", { varName, value, scope });
      });
    }

    static #runReset(fn) {
      state.suppressSave = true;
      try {
        fn();
      } finally {
        state.suppressSave = false;
      }
    }

    static async handleResetAllColors() {
      this.#runReset(() => ColorOps.resetAll());
      ui.refreshAllPinStates();
      requestAnimationFrame(() => ui.applyDropdownStyles());
      crossTabSync.broadcast("all-colors-reset", {});
    }

    static async handleResetGroup(groupId) {
      const group = CONFIG.globalVarGroups.find((g) => g.id === groupId);
      if (!group) return;
      this.#runReset(() => ColorOps.resetGroup(group));
      ui.refreshAllPinStates();
      crossTabSync.broadcast("group-reset", { groupId, scope: group.scope });
    }

    static async handleColorReset(varName, input) {
      const scope = scopeOf(input);
      ColorOps.resetVar(varName, scope, input);
      crossTabSync.broadcast("color-var-reset", { varName, scope });
    }

    static async handleLinkedMode(on) {
      if (!ColorOps.setLinkedMode(on)) return;
      crossTabSync.broadcast("linked-mode-change", {
        theme: state.currentTheme,
        scheme: state.currentScheme,
        linked: on,
      });
    }

    static async handleRelinkAll() {
      this.#runReset(() => ColorOps.relinkAll());
      ui.refreshAllPinStates();
      crossTabSync.broadcast("relink-all", {
        theme: state.currentTheme,
        scheme: state.currentScheme,
      });
    }

    /** @deprecated reset button wiring belongs to the UI file; kept so old calls don't throw. */
    static setupResetButton() {}
  }

  // ===========================================================================
  // REMOTE (cross-tab) HANDLERS
  // The originating tab persists; everything here mutates memory via
  // storage.silent so N tabs don't each write the same change to the server.
  // ===========================================================================

  const quiet = (fn) => storage.silent(fn);

  function syncSnippetDOM(d, global) {
    const el = snippetEl(d.snippetName);
    if (!el) return;
    el.querySelector(".theme-switcher__toggle")?.setAttribute(
      "data-active",
      String(d.enabled),
    );
    const checkbox = el.querySelector(".theme-switcher__toggle-checkbox");
    if (checkbox) checkbox.checked = d.enabled;
    const scopes = d.scopes ?? [];
    el.querySelectorAll(
      ".theme-switcher__scope-checkbox:not(.theme-switcher__scope-checkbox--global)",
    ).forEach((cb) => {
      cb.checked = scopes.includes(cb.dataset.scope);
    });
    const g = el.querySelector(".theme-switcher__scope-checkbox--global");
    if (g && d.global !== undefined) g.checked = global;
  }

  const REMOTE = {
    async "theme-change"(d) {
      if (d.sequence && d.sequence <= state.themeSequence) return; // stale
      if (d.sequence) state.themeSequence = d.sequence;

      if (d.theme === "no-theme") return ThemeManager.applyNoTheme(true);
      if (state.currentTheme !== d.theme || state.currentScheme !== d.scheme) {
        return ThemeManager.apply(d.theme, d.scheme, true);
      }
    },

    "linked-mode-change"(d) {
      if (d.theme !== state.currentTheme || d.scheme !== state.currentScheme)
        return;
      quiet(() => ColorOps.setLinkedMode(d.linked));
    },

    "relink-all"(d) {
      if (d.theme !== state.currentTheme || d.scheme !== state.currentScheme)
        return;
      quiet(() => ColorOps.relinkAll());
      ui.refreshAllPinStates();
    },

    "color-var-change"(d) {
      quiet(() => ColorOps.setVar(d.varName, d.value, d.scope));
      ui.refreshAllPinStates();
    },

    "color-var-reset"(d) {
      quiet(() => ColorOps.resetVar(d.varName, d.scope));
    },

    "group-reset"(d) {
      const group = CONFIG.globalVarGroups.find((g) => g.id === d.groupId);
      if (!group) return;
      quiet(() => ColorOps.resetGroup(group));
      ui.refreshAllPinStates();
    },

    "all-colors-reset"() {
      quiet(() => ColorOps.resetAll());
      ui.refreshAllPinStates();
      requestAnimationFrame(() => ui.applyDropdownStyles());
    },

    "swatch-pin-change"(d) {
      quiet(() => storage.set("coloris-swatches", d.swatches));
      ColorisManager.updateSwatches();
      ui.refreshAllPinStates();
    },

    "snippet-pin-change"(d) {
      const key = `pinned-snippet-${d.snippetName}`;
      quiet(() => (d.pinned ? storage.set(key, true) : storage.remove(key)));
      ui.buildSnippetUI(); // pin order changes
    },

    async "favorite-applied"(d) {
      let done;
      quiet(() => {
        done = FavoritesManager.applyData(d.favorite);
      });
      await done;
      ui.buildSnippetUI();
      requestAnimationFrame(() => ui.applyDropdownStyles());
    },

    "favorite-change"(d) {
      quiet(() => {
        const index = FavoritesManager.getFavoritesIndex();
        if (d.action === "save" && d.favorite) {
          storage.set(`favorite-${d.name}`, d.favorite);
          if (!index.includes(d.name))
            storage.set("favorites-index", [...index, d.name]);
        } else if (d.action === "delete") {
          storage.remove(`favorite-${d.name}`);
          storage.set(
            "favorites-index",
            index.filter((n) => n !== d.name),
          );
        }
      });
      ui.buildFavoritesUI();
    },

    "snippet-change"(d) {
      if (d.theme !== state.currentTheme || d.scheme !== state.currentScheme)
        return;
      const snippet = SnippetManager.find(d.snippetName);
      if (!snippet) return;

      const global = d.global ?? true;
      quiet(() => {
        SnippetManager.setEnabled(snippet.name, d.enabled);
        SnippetManager.setScopes(snippet.name, d.scopes);
        if (d.global !== undefined)
          SnippetManager.setGlobal(snippet.name, global);
      });
      SnippetManager.apply(snippet, d.enabled, d.scopes, global);
      syncSnippetDOM(d, global);
    },

    "all-snippets-disabled"() {
      quiet(() => SnippetManager.disableAll());
      ui.buildSnippetUI();
      ui.applyDropdownStyles();
    },

    "snippet-var-change"(d) {
      if (
        !hasScheme() ||
        d.theme !== state.currentTheme ||
        d.scheme !== state.currentScheme
      )
        return;

      quiet(() => SnippetManager.setVar(d.snippetName, d.varName, d.value));
      CSSVariableManager.setVar(d.varName, d.value);

      const el = snippetEl(d.snippetName);
      if (!el) return;
      const sel = `[data-var-name="${esc(d.varName)}"]`;
      const input = el.querySelector(`.theme-switcher__var-input${sel}`);
      const select = el.querySelector(`.theme-switcher__var-select${sel}`);

      if (input && d.meta?.type === "color")
        ColorisManager.updateInput(input, d.value);
      else if (input && d.meta)
        input.value = String(d.value).replace(d.meta.unit || "", "");
      else if (select) select.value = d.value;
    },
  };

  // ===========================================================================
  // INIT + EXPORTS
  // ===========================================================================

  let booting = null;

  // One-call bootstrap (storage, data, cross-tab sync, observers, change handler).
  // Every step is idempotent. ColorisManager.initialize() is deliberately not
  // included: it wraps inputs that exist at call time, so call it after the UI mounts.
  const init = () =>
    (booting ??= (async () => {
      await Promise.all([
        storage.initialize(),
        DataLoader.fetchAll(),
        DataLoader.fetchSnippets(),
      ]);
      crossTabSync.initialize();
      UIController.initialize();
      EventHandlers.setupColorInput();
      return window.ThemeSwitcherCore;
    })());

  storage.installOverwriteGuard();
  storage.installExitFlush();

  window.ThemeSwitcherCore = {
    version: "2.0.0",
    init,
    CONFIG,
    Stash,
    storage,
    state,
    CSSVariableManager,
    ColorOps,
    ColorisManager,
    DataLoader,
    ThemeManager,
    SnippetManager,
    FavoritesManager,
    UIController,
    EventHandlers,
    SwatchPinManager,
    crossTabSync,
  };
})();
