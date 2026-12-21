(function () {
  "use strict";

  const api = window.PluginApi;
  if (!api) return;

  const { React, GQL, patch, libraries } = api;
  const { Nav, Tab, Modal, Button } = libraries.Bootstrap;
  const h = React.createElement;
  const { useState, useEffect, useMemo, useCallback } = React;

  // Must match the .yml filename (plugin id).
  const PLUGIN_ID = "SW_SceneTagCategories";
  const TAB_KEY = "scene-tag-categories";
  const TAB_LABEL = "Quick Tags";
  const SEARCH_THRESHOLD = 25; // show filter box above this many displayed tags
  const DEBUG = false; // set true to log what ScenePage.Tabs / TabContent render

  const log = (...a) => DEBUG && console.log("[SceneTagCategories]", ...a);
  const slugify = (s) =>
    String(s)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

  /* ---------- data ---------- */

  // Lightweight tags query (no counts/images): TagData is slow on large libraries.
  const Apollo = libraries.Apollo;
  const LIGHT_Q =
    Apollo && Apollo.gql && Apollo.useQuery
      ? Apollo.gql`
          query SceneTagCategoriesTags {
            findTags(filter: { per_page: -1 }) {
              tags { id name parents { id } children { id } }
            }
          }
        `
      : null;

  function useTagsQuery(fetchPolicy) {
    const r = LIGHT_Q
      ? Apollo.useQuery(LIGHT_Q, { fetchPolicy })
      : GQL.useFindTagsQuery({
          variables: { filter: { per_page: -1 } },
          fetchPolicy,
        });
    return (r.data && r.data.findTags && r.data.findTags.tags) || null;
  }

  function useConfigRead() {
    const { data, refetch } = GQL.useConfigurationQuery();
    const raw =
      data && data.configuration && data.configuration.plugins
        ? data.configuration.plugins[PLUGIN_ID]
        : null;
    const categories = useMemo(
      () =>
        raw && Array.isArray(raw.categories) ? raw.categories.map(String) : [],
      [raw],
    );
    return { categories, refetch, loaded: !!data };
  }

  function useCategoryConfig() {
    const { categories, refetch } = useConfigRead();
    const [configure] = GQL.useConfigurePluginMutation();
    const save = useCallback(
      async (ids) => {
        await configure({
          variables: { plugin_id: PLUGIN_ID, input: { categories: ids } },
        });
        await refetch();
      },
      [configure, refetch],
    );
    return { categories, save };
  }

  function useTagIndex() {
    const data = useTagsQuery("cache-and-network");
    return useMemo(() => {
      const tags = data || [];
      return { tags, byId: new Map(tags.map((t) => [t.id, t])) };
    }, [data]);
  }

  // Falls back to a query if ScenePage.TabContent doesn't pass `scene`.
  function useScene(propScene) {
    const m = window.location.pathname.match(/\/scenes\/(\d+)/);
    const id = propScene ? undefined : m && m[1];
    const { data } = GQL.useFindSceneQuery({ variables: { id }, skip: !id });
    return propScene || (data && data.findScene) || null;
  }

  function buildGroups(categoryIds, tags, byId) {
    const groups = [];
    categoryIds.forEach((id) => {
      const parent = byId.get(id);
      if (!parent) return;
      const items = tags
        .filter((t) => (t.parents || []).some((p) => p.id === id))
        .sort((a, b) => a.name.localeCompare(b.name));
      if (items.length)
        groups.push({
          id,
          name: parent.name,
          slug: slugify(parent.name),
          items,
        });
    });
    return groups;
  }

  /* ---------- app-wide lookup (tag id -> category ids) ---------- */

  const EMPTY = { cats: new Map(), order: [] };
  const STORE_KEY = "SceneTagCategories.map";
  const sig = (v) =>
    JSON.stringify(v.order) + JSON.stringify(Array.from(v.cats.entries()));

  function persist(v) {
    try {
      localStorage.setItem(
        STORE_KEY,
        JSON.stringify({ order: v.order, cats: Array.from(v.cats.entries()) }),
      );
    } catch (e) {}
  }
  function hydrate() {
    try {
      const j = JSON.parse(localStorage.getItem(STORE_KEY));
      if (j && Array.isArray(j.order) && Array.isArray(j.cats))
        return { order: j.order, cats: new Map(j.cats) };
    } catch (e) {}
    return EMPTY;
  }

  // Plain shared store, seeded from the last session so classes/order apply before any query returns.
  let storeValue = hydrate();
  const storeListeners = new Set();
  const store = {
    get: () => storeValue,
    subscribe: (l) => {
      storeListeners.add(l);
      return () => storeListeners.delete(l);
    },
    set: (v) => {
      if (v === storeValue) return;
      storeValue = v;
      if (storeVar) storeVar(v);
      storeListeners.forEach((l) => l());
    },
  };
  // Reactive var: lets Apollo re-run cache read functions when the category map changes.
  const storeVar = Apollo && Apollo.makeVar ? Apollo.makeVar(storeValue) : null;

  // Gallery/Image detail pages have no patchable tag list, so sort their `tags` on cache read.
  let policiesInstalled = false;
  function installTagPolicies(client) {
    if (
      policiesInstalled ||
      !storeVar ||
      !client ||
      !client.cache ||
      !client.cache.policies
    )
      return;
    const read = (existing, { readField }) => {
      const data = storeVar();
      if (!Array.isArray(existing) || !data.order.length) return existing;
      const rank = (ref) => {
        const cs = data.cats.get(readField("id", ref));
        return cs ? data.order.indexOf(cs[0]) : Infinity;
      };
      return existing.slice().sort((a, b) => {
        const ra = rank(a);
        const rb = rank(b);
        if (ra !== rb) return ra - rb;
        if (ra === Infinity) return 0;
        return String(readField("name", a)).localeCompare(
          String(readField("name", b)),
        );
      });
    };
    try {
      client.cache.policies.addTypePolicies({
        Gallery: { fields: { tags: { read } } },
        Image: { fields: { tags: { read } } },
      });
      policiesInstalled = true;
    } catch (e) {
      log("addTypePolicies failed", e);
    }
  }

  // Cheap per call: patched components only read the store, they never run queries.
  function useCategoryData() {
    return React.useSyncExternalStore(store.subscribe, store.get);
  }

  // Mounted once (see MainNavBar patch below): the only place the tag/config queries run for the app-wide features.
  function StoreLoader() {
    const client =
      Apollo && Apollo.useApolloClient ? Apollo.useApolloClient() : null;
    useEffect(() => installTagPolicies(client), [client]);
    const { categories, loaded } = useConfigRead();
    const tags = useTagsQuery("cache-first");
    const catKey = categories.join(",");
    useEffect(() => {
      if (!tags || !loaded) return;
      const cats = new Map();
      categories.forEach((cid) =>
        tags.forEach((t) => {
          if ((t.parents || []).some((p) => p.id === cid)) {
            if (!cats.has(t.id)) cats.set(t.id, []);
            cats.get(t.id).push(cid);
          }
        }),
      );
      const next = categories.length ? { cats, order: categories } : EMPTY;
      if (sig(next) !== sig(storeValue)) {
        persist(next);
        store.set(next);
      }
    }, [tags, loaded, catKey]);
    return null;
  }

  // Stable copy per source object, so downstream memoization/effects don't re-fire.
  const sortedCache = new WeakMap();
  function sortedCopy(obj, data) {
    const hit = sortedCache.get(obj);
    if (hit && hit.data === data) return hit.copy;
    const rank = (t) => {
      const cs = data.cats.get(t.id);
      return cs ? data.order.indexOf(cs[0]) : Infinity;
    };
    const tags = obj.tags.slice().sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra === rb) return ra === Infinity ? 0 : a.name.localeCompare(b.name);
      return ra - rb;
    });
    const copy = { ...obj, tags };
    sortedCache.set(obj, { data, copy });
    return copy;
  }

  /* ---------- config modal ---------- */

  function ConfigModal({ show, onHide, categories, tags, byId, onSave }) {
    const [list, setList] = useState(categories);
    const [dragFrom, setDragFrom] = useState(null);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
      if (show) setList(categories);
    }, [show, categories]);

    const candidates = useMemo(
      () =>
        tags
          .filter(
            (t) => t.children && t.children.length && !list.includes(t.id),
          )
          .sort((a, b) => a.name.localeCompare(b.name)),
      [tags, list],
    );

    const move = (from, to) => {
      if (from === null || from === to) return;
      const next = list.slice();
      const [x] = next.splice(from, 1);
      next.splice(to, 0, x);
      setList(next);
    };

    const doSave = async () => {
      setSaving(true);
      try {
        await onSave(list);
        onHide();
      } finally {
        setSaving(false);
      }
    };

    return h(
      Modal,
      { show, onHide, centered: true },
      h(
        Modal.Header,
        { closeButton: true },
        h(Modal.Title, null, "Categories"),
      ),
      h(
        Modal.Body,
        null,
        h(
          "p",
          { className: "text-muted" },
          "Each category shows the direct children of its parent tag. Drag to reorder.",
        ),
        h(
          "ul",
          { className: "tag-cat-config-list" },
          list.map((id, i) =>
            h(
              "li",
              {
                key: id,
                className: "tag-cat-config-row",
                draggable: true,
                onDragStart: () => setDragFrom(i),
                onDragOver: (e) => e.preventDefault(),
                onDrop: () => {
                  move(dragFrom, i);
                  setDragFrom(null);
                },
              },
              h(
                "span",
                { className: "tag-cat-grip", "aria-hidden": true },
                "\u22EE\u22EE",
              ),
              h(
                "span",
                { className: "tag-cat-config-name" },
                byId.get(id) ? byId.get(id).name : "Missing tag " + id,
              ),
              h(
                Button,
                {
                  variant: "link",
                  size: "sm",
                  "aria-label": "Remove category",
                  onClick: () => setList(list.filter((x) => x !== id)),
                },
                "\u00D7",
              ),
            ),
          ),
        ),
        h(
          "select",
          {
            className: "form-control",
            value: "",
            onChange: (e) =>
              e.target.value && setList(list.concat(e.target.value)),
          },
          h("option", { value: "" }, "Add category\u2026"),
          candidates.map((t) =>
            h("option", { key: t.id, value: t.id }, t.name),
          ),
        ),
      ),
      h(
        Modal.Footer,
        null,
        h(Button, { variant: "secondary", onClick: onHide }, "Cancel"),
        h(
          Button,
          { variant: "success", disabled: saving, onClick: doSave },
          "Save categories",
        ),
      ),
    );
  }

  /* ---------- tab pane ---------- */

  function TagCategoryPane(props) {
    const scene = useScene(props.scene);
    if (!scene) return null;
    return h(TagCategoryPaneInner, { scene });
  }

  function TagCategoryPaneInner({ scene }) {
    const toast = api.hooks.useToast();
    const { categories, save: saveConfig } = useCategoryConfig();
    const { tags, byId } = useTagIndex();
    const [updateScene] = GQL.useSceneUpdateMutation();

    const sceneTagIds = useMemo(
      () => (scene.tags || []).map((t) => t.id),
      [scene],
    );
    const key = sceneTagIds.slice().sort().join(",");
    const baseSet = useMemo(() => new Set(sceneTagIds), [key]);
    const [selected, setSelected] = useState(() => new Set(sceneTagIds));
    const [saving, setSaving] = useState(false);
    const [query, setQuery] = useState("");
    const [configOpen, setConfigOpen] = useState(false);

    useEffect(() => setSelected(new Set(sceneTagIds)), [scene.id, key]);

    const groups = useMemo(
      () => buildGroups(categories, tags, byId),
      [categories, tags, byId],
    );
    const total = groups.reduce((n, g) => n + g.items.length, 0);
    const q = query.trim().toLowerCase();
    const visible = groups
      .map((g) => ({
        ...g,
        items: q
          ? g.items.filter((t) => t.name.toLowerCase().includes(q))
          : g.items,
      }))
      .filter((g) => g.items.length);

    const dirty =
      selected.size !== baseSet.size ||
      Array.from(selected).some((id) => !baseSet.has(id));

    const toggle = (id) =>
      setSelected((prev) => {
        const next = new Set(prev);
        next.has(id) ? next.delete(id) : next.add(id);
        return next;
      });

    const onSave = async () => {
      setSaving(true);
      try {
        // selected starts from ALL scene tags, so tags outside any category are preserved
        await updateScene({
          variables: { input: { id: scene.id, tag_ids: Array.from(selected) } },
        });
        toast.success("Tags saved");
      } catch (e) {
        toast.error(e);
      } finally {
        setSaving(false);
      }
    };

    return h(
      "div",
      { className: "tag-cat-pane" },
      h(
        "div",
        { className: "tag-cat-toolbar" },
        total > SEARCH_THRESHOLD
          ? h(
              "div",
              { className: "clearable-input-group tag-cat-search-wrap" },
              h("input", {
                type: "text",
                className: "clearable-text-field form-control tag-cat-search",
                placeholder: "Filter tags",
                value: query,
                onChange: (e) => setQuery(e.target.value),
                onKeyDown: (e) => e.key === "Escape" && setQuery(""),
              }),
              query
                ? h(
                    "button",
                    {
                      type: "button",
                      className:
                        "clearable-text-field-clear btn btn-secondary",
                      "aria-label": "Clear filter",
                      onClick: () => setQuery(""),
                    },
                    "\u00D7",
                  )
                : null,
            )
          : h("span"),
        h(
          "div",
          { className: "tag-cat-actions" },
          h(
            Button,
            {
              variant: "secondary",
              size: "sm",
              onClick: () => setConfigOpen(true),
            },
            "Categories",
          ),
          h(
            Button,
            {
              variant: "secondary",
              size: "sm",
              disabled: !dirty || saving,
              onClick: () => setSelected(new Set(baseSet)),
            },
            "Discard",
          ),
          h(
            Button,
            {
              variant: "success",
              size: "sm",
              disabled: !dirty || saving,
              onClick: onSave,
            },
            "Save",
          ),
        ),
      ),
      !categories.length
        ? h(
            "p",
            { className: "tag-cat-empty" },
            "No categories yet. Use Categories to pick parent tags.",
          )
        : !visible.length
          ? h(
              "p",
              { className: "tag-cat-empty" },
              q
                ? "No matching tags."
                : "The chosen parent tags have no child tags.",
            )
          : h(
              "div",
              { className: "tag-cat-list" },
              visible.map((g) =>
                h(
                  "div",
                  {
                    key: g.id,
                    className: "tag-cat-group",
                    "data-tag-category": g.id,
                    "data-tag-category-name": g.slug,
                  },
                  g.items.map((t) =>
                    h(
                      "button",
                      {
                        key: t.id,
                        type: "button",
                        className:
                          "tag-cat-tag" +
                          (selected.has(t.id) ? " selected" : ""),
                        "aria-pressed": selected.has(t.id),
                        "data-tag-category": g.id,
                        "data-tag-category-name": g.slug,
                        onClick: () => toggle(t.id),
                      },
                      t.name,
                    ),
                  ),
                ),
              ),
            ),
      h(ConfigModal, {
        show: configOpen,
        onHide: () => setConfigOpen(false),
        categories,
        tags,
        byId,
        onSave: saveConfig,
      }),
    );
  }

  /* ---------- patches ---------- */

  // Add `child` inside `result` if it is the given container element, otherwise as a sibling.
  function appendTo(result, child, container) {
    if (result && container && result.type === container) {
      return React.cloneElement(
        result,
        null,
        ...React.Children.toArray(result.props.children),
        child,
      );
    }
    return h(React.Fragment, null, result, child);
  }

  patch.after("ScenePage.Tabs", function () {
    const result = arguments[arguments.length - 1];
    log("ScenePage.Tabs", arguments);
    const item = h(
      Nav.Item,
      { key: TAB_KEY },
      h(Nav.Link, { eventKey: TAB_KEY }, TAB_LABEL),
    );
    return appendTo(result, item, Nav);
  });

  patch.after("ScenePage.TabContent", function (props) {
    const result = arguments[arguments.length - 1];
    log("ScenePage.TabContent", arguments);
    const pane = h(
      Tab.Pane,
      { key: TAB_KEY, eventKey: TAB_KEY },
      h(TagCategoryPane, { scene: props && props.scene }),
    );
    return appendTo(result, pane, Tab.Content);
  });

  /* ---------- app-wide: data loader (mounted once in the navbar) ---------- */

  patch.after("MainNavBar.UtilityItems", function () {
    const result = arguments[arguments.length - 1];
    return h(
      React.Fragment,
      null,
      result,
      h(StoreLoader, { key: "scene-tag-categories-loader" }),
    );
  });

  /* ---------- app-wide: category class on tag links ---------- */

  // Class per category on TagLink via its own className prop: .tag-cat-<id>
  patch.before("TagLink", function () {
    const args = Array.prototype.slice.call(arguments);
    const { cats } = useCategoryData();
    const p = args[0];
    const c = p && p.tag && cats.get(p.tag.id);
    if (c) {
      const cls = c.map((id) => "tag-cat-" + id).join(" ");
      args[0] = Object.assign({}, p, {
        className: ((p.className || "") + " " + cls).trim(),
      });
    }
    return args;
  });

  /* ---------- app-wide: order tags by category ---------- */

  // component name -> prop holding the object whose `tags` get sorted
  const SORT_TARGETS = {
    ScenePage: "scene",
    "SceneCard.Popovers": "scene",
    PerformerPage: "performer",
    "PerformerCard.Popovers": "performer",
    ImageDetailPanel: "image",
    "GalleryCard.Popovers": "gallery",
    "ImageCard.Popovers": "image",
    GroupPage: "group",
    GroupCard: "group",
    StudioPage: "studio",
    StudioCard: "studio",
    "SceneMarkerCard.Popovers": "marker",
  };

  Object.keys(SORT_TARGETS).forEach((name) => {
    const key = SORT_TARGETS[name];
    patch.before(name, function () {
      const args = Array.prototype.slice.call(arguments);
      const data = useCategoryData(); // runs inside the patched component's render
      const p = args[0];
      if (data.order.length && p && p[key] && Array.isArray(p[key].tags)) {
        args[0] = Object.assign({}, p, { [key]: sortedCopy(p[key], data) });
      }
      return args;
    });
  });
})();
