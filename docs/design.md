# Design

How Dance Library looks, and the rules a new or changed screen follows. The styles are in `src/client/styles.css`;
inline `style={{ … }}` objects in `src/client` follow the same rules.

- `npm run check:design` checks the colours and the spacing (it runs in `check:fast`, so in the commit hook, and in
  CI). Its rules are in `scripts/lib/design.ts`, its tests in `tests/unit/design.test.ts`.
- The screenshot tests (`docs/testing.md` › Screenshots) show every change of look as changed pictures at the merge
  gate.
- The independent review checks the rest of this guide: type sizes, shapes, touch sizes, contrast.

This guide describes the app as it is: its values are the ones the screens already used, given names and written
down. A change to them is a small change (`/dl-small-change`), with the new pictures; a change to what a requirement
says about the look (PHN-3's touch sizes, say) is a requirement change.

## Colours

Dark and calm: text on near-black panels, and one amber accent for what to do next. Every colour is a variable in
`:root` at the top of `styles.css`, and only there is it written out. Everywhere else, in the stylesheet and inline,
a colour is `var(--name)`; `transparent`, `currentColor` and `inherit` are fine.

| Variable             | Value                    | Used for                                                                 |
| -------------------- | ------------------------ | ------------------------------------------------------------------------ |
| `--bg`               | `#15121f`                | the page                                                                 |
| `--panel`            | `#1f1b2e`                | panels, cards, the top bar                                               |
| `--panel-2`          | `#2a2540`                | buttons, the current menu entry, things raised on a panel                |
| `--line`             | `#3a3355`                | borders and separators                                                   |
| `--text`             | `#f1edf9`                | text                                                                     |
| `--muted`            | `#a89fc2`                | labels, notes, secondary text                                            |
| `--accent`           | `#f5b942`                | the main action (primary buttons), what's selected or pressed, the brand |
| `--accent-ink`       | `#1b1407`                | text on `--accent`                                                       |
| `--accent-soft`      | `rgb(245 185 66 / 0.3)`  | the loop range on the timeline                                           |
| `--danger`           | `#ff6b6b`                | errors, delete buttons, error and "gone" badges                          |
| `--danger-ink`       | `#1f0606`                | text on `--danger` (error and "gone" badges)                             |
| `--ok`               | `#5fd39a`                | success, the "offline" badge                                             |
| `--ok-ink`           | `#06210f`                | text on `--ok`                                                           |
| `--link`             | `#7cc4ff`                | links, link-style buttons, markers on the timeline                       |
| `--link-soft`        | `rgb(124 196 255 / 0.3)` | a part's range on the timeline                                           |
| `--warning-bg`       | `#4a3410`                | warning boxes (with an `--accent` border)                                |
| `--media-bg`         | `#000`                   | behind videos, thumbnails and embeds                                     |
| `--scrim`            | `rgb(0 0 0 / 0.7)`       | badges over a thumbnail                                                  |
| `--scrim-strong`     | `rgb(0 0 0 / 0.75)`      | the duration over a thumbnail, the overlay behind a dialog               |
| `--badge-ink`        | `#fff`                   | badge text                                                               |
| `--badge-link`       | `#2f6fb3`                | "linked" badges                                                          |
| `--badge-downloaded` | `#1f7a4d`                | "downloaded" badges                                                      |
| `--badge-queued`     | `#6b5a1f`                | "queued" badges                                                          |

- **A new colour** gets a variable named for its role (not its hue), a row here and nothing else: a test fails when a
  variable is missing from this table.
- **Files that can't read variables** repeat them: `src/client/index.html` (its background is `--bg`, its
  `theme-color` is `--panel`), `src/client/public/manifest.webmanifest` (`background_color` `--bg`, `theme_color`
  `--panel`) and `src/client/public/icon.svg` (`--panel` and `--accent`). `check:design` refuses a colour there (hex,
  a colour function or a colour name) that isn't the value of a top-level `:root` variable, and a test pins which is
  which. Character references (`&#8217;`) and links to a fragment (`href="#top"`) aren't colours. These files can't
  carry a `design-allow`. Changing `--bg` or `--panel` changes them too.
- **Contrast:** text stays at least 4.5:1 on its background (WCAG AA). Today the lowest pair that meets it is white
  badge text on `--badge-link`, 5.2:1. The text on `--danger` badges is
  `--danger-ink`, not white, which would be 2.8:1.
- **One exception today:** the arrow of the menus drawn on touch screens is a data URL, which can't read variables,
  so its grey is written out (marked `design-allow`).

## Spacing

Margins, paddings and gaps (also `grid-gap`, `scroll-margin` and `scroll-padding`) take their px from one scale:
**0, 2, 4, 6, 8, 10, 12, 16, 20, 24 px**. Negative margins use the same numbers. `--gap` (12 px) is the space between
panels and blocks.

- A variable a spacing property uses (`padding: var(--gap)`) has its `:root` value on the scale too.
- Inline styles follow it too: a number in `style={{ marginTop: 8 }}` is px.
- Widths, heights and positions (`width`, `max-width`, `top`…) aren't spacing and aren't checked.
- Other units (`rem`, `%`) and `calc(…)` in a spacing property are refused: say why with `design-allow`, or use the
  scale. `min()`, `max()` and `clamp()` pick one of their values, and each is checked: the top bar's
  `max(6px, env(safe-area-inset-top))` keeps clear of the iPhone's notch.

**Exceptions** are marked `/* design-allow: <reason> */` on a line of the declaration (or of the style property),
and the reason says why the scale doesn't fit. `check:design` refuses a mark without a reason, and one that excuses
nothing. Today there are eleven, plus the colour above (`grep -rn design-allow src/client` lists them). Four are
a border plus a padding that together land on the scale (1 px + 7 px = 8 px around a button's text). The others
are indents, the room for a drawn arrow, the smallest label, and two values older than the scale, kept so the
screens don't move.

## Type

- The system font (`-apple-system`, `BlinkMacSystemFont`, `Segoe UI`, `Roboto`…), 15 px, line height 1.4.
- Headings: `h1` 1.35rem, `h2` 1.1rem, `h3` 1rem.
- Smaller text: 0.9rem (a filter group's heading, the offline banner), 0.88rem (a card's title), 0.85rem (notes and
  secondary text, in `--muted`), 0.8rem (pills and small labels), 0.7–0.75rem (badges). Code is 0.85em of the text
  around it.
- Weights: 600 for primary buttons, badges and collection names; 700 for the brand.
- Text never gets a fixed width: Spanish words are longer than English ones (both languages have every string).

## Shapes

- `--radius` (10 px): panels, cards, the player, warnings. 8 px: buttons, fields, menu entries. 999 px: chips and
  pills. 2–6 px: badges and the timeline's marks.
- Borders are 1 px `--line`; `--accent` marks hover, focus and what's selected.

## Layout

- Phone first: the styles start at a phone's width; `@media (min-width: 720px)` (tablet) and `(min-width: 1024px)`
  (desktop) add room and columns. From 1600 px the top bar is one row.
- The top bar: on a phone, the menu is one row under the brand and scrolls sideways. From 720 px every link shows,
  the menu wrapping if it has to; from 1600 px it shares the first row with the brand. A window under 500 px tall
  (a phone held sideways) keeps one row with the menu scrolling. What sticks below the bar uses `--header-h`.
- A page the phones use never scrolls sideways (the E2E tests check it with `expectNoHorizontalScroll`).
- Wide pages cap their width inline (`maxWidth` 760–1000 px) so lines stay readable on the Mac.

## Touch

- **PHN-3** (`docs/specs/phones.md`): on touch screens (`@media (pointer: coarse)`), every player button and the
  speed menu are at least 44 × 44 px, and every other button and menu is at least 44 px tall.
- Links, fields and checkboxes should reach 44 px too; that isn't a requirement yet.
- **Not yet** (measured at the phone size on 18 Dec 2026): the language buttons (30 px tall), chips (28 px) and
  link-style buttons such as a marker's time (21 px) are buttons under PHN-3's 44 px. Fields are 37 px tall,
  checkboxes 18 px and the menu's links 37 px.

## Inline styles

- A class in `styles.css` comes first. Inline styles are for values known only at run time (a progress bar's width,
  a position on the timeline, a video's aspect ratio) and one-off nudges (`marginTop: 0` on a heading).
- They are written as an object, `style={{ … }}`, each property spelled out (`marginTop: 8`), so `check:design` can
  read them. A variable, a spread, a shorthand (`{ padding }`), a method or a computed name is refused.
- In a spacing or a colour property the value is a literal, or a condition between literals
  (`v.parentId ? 14 : 2`). A value computed at run time (a name, a call, arithmetic, a template with `${…}`) can't
  be read, so it's refused unless marked `design-allow` with why: the categories' tree indent is one.
