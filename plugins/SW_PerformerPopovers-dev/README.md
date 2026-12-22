# SW_Performer Popovers-dev

Restyles the performer rows in card hover popovers as circular portraits, and reuses
that look elsewhere: an in-page crop editor on the performer page, a replacement
performer grid on scene/gallery/image pages, and a small performer row on scene cards.

## What it does

### Hover popovers
- Each performer row gets `gender-*` and `rating-100-N` (or `rating-none`) classes,
  so themes can color by gender and rating (`--rating-color` is set per row).
- Rows are ordered rating first (highest on top).
- Performers show as circular crops in a wrapping grid (3 per row by default),
  with the name as a tooltip-style label underneath.
- The rating-colored gradient shows behind the image (visible on letterboxed images).

![popup](https://raw.githubusercontent.com/shep553/Stash-Plugins-dev/refs/heads/main/screenshots/popup.png)

### Per-performer crops
- Defaults: focal point 50% / 2%, zoom 2.5. Top-rated performers
  (rating 100, whatever the rating system) default to the whole image
  (`contain`, zoom 1).
- Overrides are stored per performer in the hidden `imageOverrides` config key
  (x, y, zoom, rotate, fit). Precedence: CSS defaults, then tier defaults, then
  the performer's override.

### Crop editor (performer page)
- A crop button on the header image opens a drag-to-position editor with a large
  preview and the actual-size circle; x, y, zoom, rotate and fit can be set numerically.
- With the *Preview as editor trigger* setting, a popover-style preview left of the
  performer name opens the editor instead, and the header layout is rearranged
  (preview circle beside the name, action buttons top right).

![crop editor](https://raw.githubusercontent.com/shep553/Stash-Plugins-dev/refs/heads/main/screenshots/crop%20editor.png)

### Detail pages (scene, gallery, image)
- With *Replace performer cards* on, the performer cards are replaced by the
  popover-style grid when more than *N* performers match the gender rule.
  Below that, the normal cards stay, sorted rating first then alphabetically.

### Performers on scene cards
- Shows the top performers, rating first, as small circles at the bottom left of
  the scene card preview, with the popover crop and rating gradient. Names are
  tooltips; a `+N` chip counts the rest (its tooltip lists their names).
- Hidden while the card is hovered, and visible again when the cursor is over them.
- Looks at each scene's first 12 performers; ratings come from the same cached
  per-performer query the popover uses.

## Settings

| Setting | What it does |
|---|---|
| Preview as editor trigger | Editor opens from a preview next to the name instead of the header crop button |
| Replace performer cards on scene, gallery and image pages | Use the popover-style grid on detail pages |
| Replace when more than this many performers match | Counts only the genders below (all if blank); 0 always replaces |
| Genders to count | Comma separated: female, male, trans-female, trans-male, non-binary, intersex; blank counts everyone |
| Performers on scene cards | Turns the scene-card performer row on |
| Scene cards - max performers | 1 to 4 (blank = 4); 0 shows none |
| Scene cards - genders to show | Same format as above; blank shows every performer |

Gender names are normalized, so `Trans-Female`, `TRANSGENDER_FEMALE` and
`transgender female` all match.