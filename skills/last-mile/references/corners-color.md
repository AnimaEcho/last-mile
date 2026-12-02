# Corners and color

## Nested corner radius

Three steps, each more exact than the last.

1. **Share the center.** inner = outer - padding. With an outer radius of 12 and 4 of padding, the inner radius is 8.
2. **Count the border.** inner = `max(0, outer - border - padding)`. With a 1 pixel border, 12 - 1 - 4 = 7. This is the default and keeps the corners truly concentric. When the side inset and the top inset differ, do the math per axis: side border and padding off the horizontal radius, top or bottom off the vertical one. If either reaches zero, that corner is square.
3. **The optical exception.** When the padding is large, the math gives an inner corner that looks too sharp. Keep it at half the outer radius or more, easing toward the child's own radius until the gap is twice the outer radius. This breaks concentricity on purpose. Use it only when the gap is big enough that nobody reads the corners as nested.

In CSS:

```css
.card { --radius: 12px; --border: 1px; --pad: 4px; border-radius: var(--radius); border: var(--border) solid; padding: var(--pad); }
.card > .inner { border-radius: max(0px, calc(var(--radius) - var(--border) - var(--pad))); }
```

Review for three failures:

- The child copies the parent radius.
- The border is left out of the math.
- The inner corner collapses to sharp where it should not.

On iOS, check the current SDK for a concentric corner API before writing a helper.

## Two plus one

A way to pick a new palette: two foundation colors set the mood and one contrasting accent marks the key actions. Each accent has one job. Check contrast on every pairing before using it.

## Color details

- No pure gray. Tint neutrals slightly cool, or toward the warm hue of the brand, and do it the same way everywhere.
- White text on a colored background needs a contrast ratio of at least 4.5 to 1.
- One hue across the shades of a color. A ramp that drifts in hue reads as several colors.
- Saturated color sparingly.
- Three small shadows instead of one big one.

## Dark themes

- A dark theme is a full token set, not a late inversion. Build it with the light one.
- Raised surfaces get lighter. Depth comes from surface steps, not shadows.
- The brand color keeps its hue and loses 20 to 30% of its chroma.
- Render with the dark scheme and measure contrast again. A pairing that passed in light can fail in dark.
