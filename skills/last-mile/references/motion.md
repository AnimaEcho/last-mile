# Motion

## Review order

A later answer never rescues an earlier one.

1. Should it move at all?
2. Does it answer at once?
3. Where should the eye go?
4. How should it move?
5. Can people find it, hit it, choose it and type into it?
6. Can they finish?

## When not to animate

- Anything triggered from the keyboard.
- Anything used a hundred or more times a day. No hover animation on things used all day.
- Focus and state changes. They show at once.
- A tool that sits open all day gets the least motion of all: no arcs, no pops, no loud stagger.

## Durations

| What | Time |
|---|---|
| Press | 100 to 160ms |
| Tooltip | 125 to 200ms |
| Select, menu, popover | 150 to 250ms |
| Entrance with no component timing | 250ms |
| Any single animation in the interface | under 300ms |
| Error shake | 300ms |
| A whole stagger sequence | 500ms at most |
| Exit | 60 to 75% of the entrance |

## Curves

```css
:root {
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
  --ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
}
```

Entering and leaving use ease out. Movement across the screen uses ease in out. Ease in is never used, because it starts slow and reads as lag.

## Recipes

**Entrance.** From opacity 0 and a slight scale, never from scale 0. Use 0.95 for popovers and menus, 0.97 for tooltips and modals.

**Origin.** A popover grows from its trigger. With Radix: `transform-origin: var(--radix-popover-content-transform-origin)`.

**Press.** `:active` also fires for Space and Enter, and nothing triggered from the keyboard animates. So mark the press from pointer events, for the primary button only, remember which pointer started it, and style that mark, with normal motion preferences only.

```js
let pressing = null; // the pointer that started the press
const release = (event) => {
  if (event.pointerId !== pressing) return;
  pressing = null;
  button.removeAttribute('data-pressed');
};
button.addEventListener('pointerdown', (event) => {
  if (pressing !== null || !event.isPrimary || event.button !== 0) return;
  pressing = event.pointerId;
  button.setAttribute('data-pressed', '');
});
for (const type of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(type, release);
// With a mouse, the primary button can be let go while another is still held.
button.addEventListener('pointermove', (event) => {
  if ((event.buttons & 1) === 0) release(event);
});
```

```css
/* The button keeps its size, so its hit area never shrinks under the pointer. Its face moves. */
.button { padding: 0; border: 0; background: none; }
.button .face { display: inline-flex; align-items: center; height: 44px; padding: 0 20px; border-radius: 8px; background: var(--action); color: var(--on-action); }
@media (prefers-reduced-motion: no-preference) {
  .button .face { transition: scale 150ms cubic-bezier(0.23, 1, 0.32, 1); }
  .button[data-pressed] .face { scale: 0.97; }
}
```

The markup is `<button class="button"><span class="face">Save</span></button>`. The pressed state shows at once, never after a network round trip.

**Tooltips.** The first one waits 800 to 1000ms on hover. Once one is open, its neighbors open with no wait inside a short window, about 300ms. Keyboard focus shows a tooltip at once.

**Stagger.** Rows 30 to 50ms apart, blocks 60 to 100ms, at most six items and 500ms in total.

**Error shake.** On top of a text message that stays: x through `[0, -10, 10, -6, 6, -3, 0]` over 300ms.

**Steppers.** The next step slides in from the direction of travel, `translate` of plus or minus 100%, not a fade.

**Accordions.** Keep them working with an instant height change. Inside `@supports (interpolate-size: allow-keywords)`, set it and transition `height` between `0` and `auto`. Clip overflow during the transition and while collapsed, set `inert` on collapse and clear it on expand, and keep the trigger's `aria-expanded` in sync. This is the one place a height transition is fine. No transition under reduced motion.

**Theme switch.** Suppress transitions on the theme root, its descendants and their `::before` and `::after` with `transition: none !important` under a temporary class. Apply the theme, let the new styles take effect, then remove the class. Otherwise every color fades at its own speed.

**Flick release.** Hand off to a spring that keeps the velocity of the gesture. A spring defined only by a duration ignores velocity.

**Rubber band.** At the end of a carousel, for a signed overscroll `delta` in pixels:

```js
const d = Math.max(0, Math.abs(delta) - 12);
const offset = Math.sign(delta) * 64 * d / (d + 150);
```

Spring back on release.

**Crossfade that still feels off.** Transition from `filter: blur(2px)` to `filter: blur(0)` along with the opacity. Keep animated blur under 20px, it is slow in Safari.

**Swaps where neighbors reflow at once.** With Motion, `AnimatePresence mode="popLayout"` and distinctly keyed children. A custom direct child forwards its ref to the DOM node that exits. Only where Motion is already in the project.

**Travel on an arc.** At the peak, scale up to 1.3 at most and grow the shadow. Transition `filter` between two `drop-shadow()` values, not `box-shadow`.

**What to animate.** `transform` and `opacity`. Never `top` or `left`. `will-change: transform` only on an element that visibly shakes, as a last resort.

## Reduced motion

Turn off shake, slides, springs, rubber banding and fades. Keep the same end states. Spinners may keep moving.

```css
@media (prefers-reduced-motion: reduce) {
  .panel { transition: none; animation: none; }
}
```

## Scroll effects

- The static layout is the base. The page reads in full with the effect off.
- One scroll pattern per page.
- Never on body text.
- Off under reduced motion.

## Before adding a motion library or skill

Read its license, and read every script it ships before installing. Some video and animation tools are free for individuals and need a paid license for a company above a certain size, so check before client work.
