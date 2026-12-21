# SW_MediaCards-dev

Stash UI plugin for card layout.

## What it does

### Scene, gallery, image and marker cards
- **Studio logo column.** The studio logo sits to the left of the title and date.
  Studios without a logo get a generated placeholder (initials on a colored
  background, or the full studio name as text). The stock studio overlay on the
  thumbnail is hidden.
- **Date row.** Date and popover buttons (tags, performers, ...) share one condensed row,
  with a pipe separator and an accent gradient behind the buttons serving as the organized indicator.
- **Title line clamp.** Cards with a description clamp the title to 1 line, cards
  without one allow 3.
- **Blurred background** (setting). A blurred copy of the preview fills the card when
  the image doesn't cover it (e.g. portrait scenes in a landscape card).
- **Marker cards.** Title, scene link, then time | popover buttons.
- **State classes.** Cards get `has-studio` / `no-studio`, `has-date` / `no-date`
  and `no-description` for your own CSS.

### Detail pages
- Studio placeholders also appear on the studio page and in scene, gallery and
  image page headers.

### Tag and studio overlay cards (settings: *Overlay Cards - Tags / Studios*)
- Tag cards: the image fills the card, the title is pinned to the bottom, and the
  details (parent/child tags, description) slide open on hover over a gradient.
- Studio cards: logo thumbnail with the title in a strip underneath and the
  same hover reveal.
- Popover buttons sit on the thumbnail beside the select checkbox.
  rows still fill exactly.
- When a toggle is off, those cards render exactly as stock (all overlay CSS is scoped
  under `.overlay-card`).

### Group and performer cards
- Popover buttons are moved onto the thumbnail (bottom left, stacked).
- Performer cards: favorite button bottom right, country flag top right.
- **Inline performer rating** (setting). The star and value show at the right end of the
  title row instead of the rating banner on the image. It follows your Stash rating
  system (full, half, quarter or tenth stars, or decimal) and uses your
  `--rating-color-N` CSS variables. Works together with PerformerPopovers on
  detail pages.

### Title hover
- Truncated titles can expand or scroll horizontally on hover, per card type
  (see settings). Scroll overrides expand.

## Settings

| Setting | What it does |
|---|---|
| Use Initials for Placeholders | Initials on a colored background instead of the full studio name |
| Persistent Colors | Same placeholder color for the same studio (name hash) |
| Blurred Background | Blurred preview behind scene/marker previews |
| Overlay Cards - Tags | Tag overlay cards |
| Overlay Cards - Studios | Studio overlay cards |
| Inline Performer Rating | Rating in the performer title row |
| Expand Titles - Scene / Gallery / Group | Expand truncated titles on hover |
| Scroll Titles - Scene / Gallery / Group / Studio | Scroll truncated titles on hover (overrides Expand) |

Unset settings behave as on, but Stash shows an unset BOOLEAN as off until you
save it once.