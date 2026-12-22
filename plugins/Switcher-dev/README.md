# Switcher

A Stash UI plugin that adds a dropdown to the navbar for switching themes and color schemes, editing the theme's colors live, toggling optional CSS snippets, and saving the whole setup as favorites.

For the full look you'll need the SW_MediaCards plugin as well, though it's not completely necessary. 
- Cards with no description/studio/date/performers, etc and any combination thereof automatically fill more of the card for a fuller look, while keeping the cards more compact.
- Button row is moved next to the date to make the cards smaller. The organized indicator changes to a colored background behind the button row. No background color = not organized. 
- Studios with no logo get a placeholder, either a square card with initials or just the name. 
- Snippets in Switcher can move the logo back to the preview or set the number of lines for titles for example.
- Optionally, too long titles can either scroll or expand on hover.
- Optionally, a blurred version of the preview image on scene cards when the image doesn't fill the full area (e.g. portrait scenes in a landscape card).
- Studio and Tag cards are optionally modified as well.

SW_Mask Description simply collapses and masks descriptions in detail pages over 8 lines (can be changed from plugin options) with a gradient and expands them on hover.

SW_Gallery Wall Mosaic does what it says on the tin. Changes galleries wall view to a mosaic layout either horizontally or vertically justified.

## Features

**Themes and color schemes**
- Pick a theme (a CSS file) and/or one of its color schemes. Each scheme is a set of CSS variable values defined in `themes.json`.
("Placeholder" is currently just as it says, if you want it gone edit themes.json) 
- "Default" removes the theme entirely and restores Stash's stock look.

**Custom colors**
- Edit the theme's variables with a color picker ([Coloris](https://github.com/mdbassit/Coloris)): page and card backgrounds, surfaces, accent, error/success/info, card hover and border, and more.
- Extra groups: rating colors (and their text and solid-background variants), button and secondary-button colors, text colors, performer card background (requires transparent images).
- Overrides are stored per theme and scheme. Rating colors are stored per theme.
- Rows you've changed (or that follow a changed parent) are marked as modified and get a reset button. There are reset buttons per color, per group and for all main colors.
- Pin colors as swatches in the picker. Pins are shared across themes.

![color picker](https://raw.githubusercontent.com/shep553/Stash-Plugins-dev/refs/heads/main/screenshots/main%20colors.png)

**Linked mode (base colors)**
- For schemes that define it, a **Color mode** switch toggles between **Individual** (each color is its own value) and **Linked** (a few base colors drive the rest through CSS relative colors such as `oklch(from var(--c-surface-base) 20% c h)`).
- In linked mode a **Base Colors** group appears. Changing a base updates every derived color live.
- Editing a derived color detaches that row into a normal override. **Apply base to all** clears those overrides so the bases drive everything again.
- The mode is remembered per theme and scheme.

**CSS snippets**
- Optional CSS files you can switch on and off, grouped into categories, with search.
- A snippet can define scopes (for example whole page, scene cards, performer cards), a separate "global styles" part, and adjustable variables (color, number, select, text).
- Pin a snippet to move it into the Custom Colors section for quick access.

![snippets](https://raw.githubusercontent.com/shep553/Stash-Plugins-dev/refs/heads/main/screenshots/snippets.png)

**Favorites**
- Save up to 4 named favorites. Each stores your color overrides (including the base colors and the color mode) and which snippets are on, with their scopes and variable values.
- Applying a favorite replaces the current snippet selection and layers the saved colors on top of the current ones.

## Requirements

- A Stash version with the UI plugin API (`PluginApi`).
- A local copy of Coloris (`coloris.min.js` and `coloris.min.css`)([Coloris](https://github.com/mdbassit/Coloris)).
- A browser with CSS relative color syntax if you use linked mode (Chrome 119+, Safari 16.4+, Firefox 128+).

## Installation

**Plugin Source**

- The two Coloris files aren't included in the repo so you'll have to add those to the plugin folder manually (url is in Requirements above)

**Manual**

1. Create a plugin folder, for example `plugins/Switcher/`, and put these files in it:

   ```
   plugins/Switcher/
     Switcher.yml
     Switcher-core.js
     Switcher-UI.js
     Switcher.css
     themes/        themes.json + theme CSS files
     snippets/      snippets.json + snippet CSS files
     coloris/       coloris.min.js, coloris.min.css
   ```

## `themes.json`

```json
{
  "_global": { "--rating-color-4": "#ff8025", "--rating-solidbg-color-4": "var(--c-bg)" },
  "_schemeDefaults": {
    "CMD": { "--btn-primary-bg": "var(--c-primary)" }
  },
  "themes": [{ "name": "CMD", "file": "CMD.css" }],
  "colorSchemes": {
    "CMD": {
      "CMD":     { "--c-bg": "#191919", "--c-card": "#2a2a2a", "--c-primary": "#cc7b19" },
      "Dracula": { "--c-bg": "#161820", "--c-card": "#303241", "--c-primary": "#BD93F9" }
    }
  },
  "_linked": {
    "CMD": {
      "bases": [{ "name": "--c-surface-base", "label": "Surface" }],
      "vars": { "--c-bg": "var(--c-surface-20)", "--c-card": "var(--c-surface-30)" },
      "schemes": {
        "CMD":     { "--c-surface-base": "#80868c" },
        "Dracula": { "--c-surface-base": "#7c7f91" }
      }
    }
  }
}
```

| Key | Meaning |
| --- | --- |
| `themes` | The themes in the dropdown: a `name` and the CSS `file` inside `themes/`. |
| `colorSchemes` | `theme -> scheme -> { variable: value }`. The scheme names become the options under each theme. |
| `_schemeDefaults` | Variables shared by every scheme of a theme. Scheme values win. |
| `_global` | Defaults for the global variable groups (rating colors and friends). |
| `_linked` | Optional linked mode, per theme (see below). |

Values can be plain colors or `var(--other)` references. `var()` defaults are applied as written, so they stay live: changing a parent color moves everything that references it.

### Linked mode data

- `bases`: the base-color rows shown in linked mode (`name` and `label`).
- `vars`: variables that become references in linked mode, shared by every scheme of the theme.
- `schemes`: one entry per scheme with that scheme's base values. **A scheme is linkable only if it has an entry here.** Schemes without one don't show the mode switch.

The derived variables themselves are defined in your theme CSS, for example:

```css
:root {
  --c-surface-20: oklch(from var(--c-surface-base) 20% c h);
  --c-surface-30: oklch(from var(--c-surface-base) 30% c h);
}
```

Individual mode keeps using the plain values from `colorSchemes`, so existing schemes work unchanged.

### Theme CSS

The theme file must read its colors from the CSS variables it exposes (`var(--c-bg)` and so on). The plugin only sets those variables on `:root`.

## `snippets.json`

```json
{
  "scopePresets": {
    "cards": { "all": "body", "scene": ".scene-card", "performer": ".performer-card" }
  },
  "snippets": [
    {
      "name": "rounded-cards",
      "file": "Cards/rounded-cards.css",
      "category": "Cards",
      "scopes": "cards",
      "hasGlobal": true,
      "vars": {
        "--card-radius": { "type": "number", "label": "Radius", "default": 8, "unit": "px", "min": 0, "max": 24 },
        "--card-tint":   { "type": "color", "label": "Tint", "default": "var(--c-primary)" },
        "--card-layout": { "type": "select", "options": ["compact", "comfortable"], "default": "comfortable" }
      }
    },
    "plain-snippet.css"
  ]
}
```

- An entry can be a plain filename (relative to `snippets/`) or an object.
- `name` defaults to the file name without `.css`. If two snippets share a name in different categories, they are qualified as `Category: name`.
- `category` defaults to the file's folder. Snippets with no category go under "MISC".
- `scopes` is either an object (`{ "scope name": "css selector" }`) or the name of an entry in `scopePresets`. Default is a single scope on `body`.
- `hasGlobal: true` adds a "Global styles / Hover behavior" checkbox.
- `vars` become controls in the snippet's panel. Types: `color`, `number` (with `unit`, `min`, `max`, `step`), `select` (with `options`), and plain text. Values are set as CSS variables on `:root`.

### Annotating snippet CSS

A snippet's CSS can be split into a part that always applies when the snippet is on and a part that is aimed at the chosen scopes:

```css
/* switcher: global */
:root { --card-radius: 8px; }

/* switcher: scoped */
.scene-card { border-radius: var(--card-radius); }
.scene-card .card-title:hover { color: var(--c-primary); }
```

- Text before any marker counts as **scoped**. A file with no markers is a single scoped block.
- If a scope's selector contains a `.something-card` class, scoped rules written against that class are rewritten for every selector in the scope, and rules that don't start with it are dropped for that scope. For other selectors (such as `body`), the scoped CSS is used as written.
- The global part is included when the snippet's global checkbox is on (always on for snippets without `hasGlobal`).
- Avoid adding comments other than those specified above, they dont play well with this setup.

## Using it

- Click the button in the navbar. Click a theme to apply it (and open its scheme list); click a scheme to switch.
- Open **Custom Colors** to edit colors. The pin icon on a row adds/removes that color to the Coloris picker's swatches; the circular arrow resets it.
- Open **CSS Snippets**, toggle a snippet, and expand it for scopes and variables.
- Open **Favorites**, type a name and press Save. "Nothing modified" means there is no override, snippet or linked mode to save.

## Settings in the code

At the top of `Switcher-core.js`, `CONFIG` holds the things you might change:

- `maxFavorites`: favorite slots (default 4).
- `editableVars` and `globalVarGroups`: which variables get color rows, their labels and grouping.
- `dirs` and `files`: where themes, snippets and Coloris are loaded from.

## Caveats

- Only major bug i havent figured out yet is that when picking a color in Coloris from the color area, the picker gets stuck on the bottom edge. It only happens when the page is scrolled down (even a little bit) so it isn't super annoying (at least to me). Probably something simple that i'm too simple to understand.
- Browser tabs are supposed to stay in sync, but its not 100%. A refresh usually takes care of it.   
- This is 90% Claude. See too simple statement above. That being said, i have been using some version of this for well over 6 months without any issues.
- I have cribbed ideas and code from multiple people and plugins. The look of CMD is based mainly on Modern Dark and Dracula by cj13 and DogmaDragon respectively. The look of the tag and studio cards i think i got from the old snippets catalog. Also the CSS for the scrolling homepage, i cant even remember where i got that from. 
- Everything right now is setup for a rating system of half stars. Support for all rating systems is on the todo list