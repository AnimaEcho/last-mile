# Type details

## Numbers

Tabular figures for anything that changes or lines up.

```css
.price { font-variant-numeric: tabular-nums; }
```

In SwiftUI, `.monospacedDigit()`.

## Tabs that keep their width

A selected tab that gets bolder also gets wider and pushes its neighbors. Put the label and a hidden measuring copy in the same grid cell. The copy carries the selected weight, stays in sync with the label, and hides with `visibility: hidden`, so it still takes space.

```css
.tab { display: inline-grid; }
.tab > * { grid-area: 1 / 1; }
.tab .measure { font-weight: 600; visibility: hidden; }
```

Hide the copy from assistive technology with `aria-hidden="true"`, and keep proper tab roles.

## Optical centering

Text in a button sits a little low, because the line box counts space for ascenders and descenders.

```css
.button span {
  text-box-trim: trim-both;
  text-box-edge: cap alphabetic;
}
```

On a flex or grid button, wrap the text in a `<span>` and put both declarations on the span. Check support for the project's browsers, check labels with descenders, and keep the untrimmed layout acceptable as the fallback.

## Smaller rules

- Underlines: `text-underline-offset: 0.2em` as a start.
- Superscripts that do not open the line: `sup { line-height: 0; position: relative; vertical-align: baseline; top: -0.5em; }`
- Fluid headlines with `clamp()`, tuned to the real type scale.
- Acronyms in `font-variant-caps: all-small-caps` only when the font has real small caps.
- Curly quotes and apostrophes in copy.
- `hyphens: auto` only with the right `lang`. Pages in Japanese or Chinese set their `lang` and rely on proper line breaking.
- About 20 words per line at most.
- Line height: 0.9 to 0.98 for titles, at least 1.02 for an uppercase display heading that can wrap, 1.35 to 1.45 for body text.
- Titles, labels and buttons end without a period.

## File names

Ellipsize the name and keep the extension visible.

```html
<span class="file"><span class="name">quarterly-report-final</span><span class="ext">.pdf</span></span>
```

```css
.file { display: flex; min-width: 0; }
.file .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.file .ext { flex-shrink: 0; }
```

## Card titles

Titles wrap by default. Cap at two lines only when the full title stays reachable, because the card opens it or a clear control reveals it.

```css
.title {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
```
