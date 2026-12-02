# States, failure and input

## Loading and stability

- Reserve the final space for a known layout at once. Nothing below it moves when the content arrives.
- Show a skeleton in the shape of the content only when loading lasts about 300ms or more.
- Every image gets accurate `width` and `height` attributes, or one dimension fixed by the layout with `aspect-ratio` setting the other. An `aspect-ratio` on an image whose width and height are both automatic reserves nothing, because the box still grows when the picture's own width arrives.
- In a `<picture>` whose sources have different shapes, like a portrait crop for phones: if the displayed box follows the chosen source, reserve that source's ratio, with its own `width` and `height` on the `<source>` or in CSS at that breakpoint. If every source fills the same reserved box, as with `object-fit: cover`, keep that one box stable.
- Real progress for long work. A spinner with no end is a bug.

## Sending an action once

For an action that must finish before another starts:

- The submit handler rejects further submissions while one is pending.
- The label changes, like `Saving` or `Paying`.
- Use native `disabled`, or `aria-disabled="true"` when focus should stay on the button. `aria-disabled` only works together with the handler guard, since it does not block the click.

A message composer is different. It stays available and queues each new message.

## When a request fails

1. **Retry quietly only when a second send cannot double up.** That means the operation is idempotent, the server dedupes on the same operation ID, or the server confirmed the first try had no effect.
2. **Before replaying a queued write, check it is still wanted.** Drop a write that a newer edit replaced, like an old list order. Use a version precondition when someone else can change the same thing.
3. **Roll back only when the failure is confirmed.** Then explain what failed and offer a recovery action that can work. Show Retry only when another attempt is safe and could succeed.
4. **An unknown outcome stays pending.** If retries run out with no definitive answer, the action may have gone through. Say confirmation is pending and reconcile the original operation before offering another attempt.
5. **Payments and orders are never optimistic.** Before sending, store your own operation ID, the idempotency key and the parts of the request needed to send it again: the provider's token for the payment method, the amount, the currency and the order ID. Never store a card number or a security code for this. The create response can be lost, and then the provider's ID never reaches you. After a timeout, settle the outcome from what you do have: your own record, the provider's ID if it arrived, or a webhook. Where the provider documents replay with the same key as its recovery path, replay with the same key and the identical request, inside the window in which the provider still keeps that key. Past that window, or with a changed payload, the provider can treat it as a new request and charge again. If the outcome still cannot be established, it stays pending.

Practice the double submit and the lost network cases against a payment sandbox or a local mock, never a live account.

Never an endless spinner and never a blank screen.

## Undo and confirmation

- Undo beats `Are you sure` for anything reversible. It costs nothing when the action was meant.
- Destructive actions that cannot be undone still confirm.

## Toasts

- Newest on top.
- The timer pauses on hover, on focus and while `document.hidden` is true.
- Error and undo toasts do not hide on their own.

## Forms

- Anything explicitly submitted lives in a `<form>` with a submit handler and a native `<button type="submit">`.
- Enter in an ordinary single line field submits. Enter that confirms an input method composition, as in Japanese or Chinese input, never submits. Native form submission handles this by itself, so prefer it. In a custom key handler, return before submitting when `event.isComposing || event.keyCode === 229`. Some browsers end the composition before the confirming key arrives, so `isComposing` alone is not enough. Enter that accepts a combobox suggestion never submits. In a textarea Enter is a new line.
- Settings that save on change and live filters stay direct.
- Validate on submit. A field may also validate on blur. Check a field again while the person types only after it has shown an error, so the error clears the moment it is fixed.
- A failed sign in shows a text message that stays, like `Email or password is incorrect`, and announces it to assistive technology. Color and movement come on top and are never the only signal.
- Group long numbers the way people read them. Card numbers follow the network: four groups of four for 16 digits, groups of four, six and five for a 15 digit American Express number.

## Hit areas

Web:

- WCAG 2.2 AA asks for pointer targets of at least 24 by 24 CSS pixels. A smaller target still passes when a 24 pixel circle centered on it overlaps no other target and no 24 pixel circle centered on another undersized target. The other exceptions: another control on the same page does the same thing and meets this rule, the target is in a sentence or its size is held by the line height of the text around it, the control is a browser control whose size the page has not changed, or the size is essential or required by law. The 44 pixel goal is this project's own and has one exception, a link in running text.
- The goal for touch is larger and has no spacing exception: 44 by 44 CSS pixels.

A 24 pixel icon button with a 44 pixel hit area:

```css
.icon-button { position: relative; }
.icon-button::before {
  content: "";
  position: absolute;
  width: 44px;
  height: 44px;
  left: 50%;
  top: 50%;
  translate: -50% -50%;
}
```

Hit areas never overlap, and a parent with `overflow: hidden` must not clip them. A pseudo element with `pointer-events: none` adds nothing. Tap the edge of the area to prove it.

Native:

- iOS: 44 by 44 points.
- macOS: 28 by 28 points by default, 20 by 20 at the least.

## Hover

```css
@media (hover: hover) and (pointer: fine) {
  .row:hover { background: var(--surface-hover); }
}
```

To stop a hover from flickering when the element moves away from the pointer, move a child and keep the hovered element still.

## Small things that break

- **Theme flash.** A tiny blocking inline script in `<head>` sets the theme before paint. Add its hash to the Content Security Policy.
- **Anchors under the header.** `scroll-margin-top` on targets, or `scroll-padding-top` on the scroller, equal to the sticky header height.
- **Link previews.** Set `og:title`, `og:type`, `og:url`, `og:description` and an absolute `og:image` URL. The usual image is 1200 by 630.
- **Sideways scroll.** One fixed width child is enough. Check at 390 wide.
