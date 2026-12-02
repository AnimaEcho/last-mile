---
name: last-mile
description: Takes a screen that already looks designed and makes it behave like a shipped product. Measures the rendered page first, then works through the flow, the states and failures, forms and hit areas, motion, type details and nested corners, in that order, and reports before and after values. Use when the user asks to harden, finish or review a screen, form, flow or component before release, when a UI feels off in use, like double submits, layout that jumps, slow or bouncy animation, tiny tap targets, corners that do not match, endless spinners or errors that explain nothing, or when preparing App Store screenshots. Works on React, Tailwind, HTML and CSS, with notes for SwiftUI.
license: CC-BY-4.0
metadata:
  author: Carlos Lastres
  site: https://lastres.ai
---

# Last mile

By Carlos Lastres ([lastres.ai](https://lastres.ai)). Source: https://github.com/AnimaEcho/last-mile. License: Creative Commons Attribution 4.0, https://creativecommons.org/licenses/by/4.0/. If you share this skill or a version of it, credit Carlos Lastres, keep this notice and the license link, and say what you changed.

A screen can look finished and still feel broken. The button accepts two clicks and charges twice. The page jumps when an image arrives. A menu takes half a second to open, forty times a day. The inner corner is rounder than the card around it and nobody can say why it looks cheap. None of this shows in a screenshot, and all of it shows in use.

Last mile is the pass after the look is decided. It does not pick a palette or a typeface. It checks how the screen behaves, with numbers, and fixes what it finds. If the screen still looks generated, with glows, gradient text and emoji labels, settle the look first and come back.

Two habits run through every pass.

- **Measure, then judge.** Render the screen and read real values off it. A corner is 16 or it is 7. A target is 20 wide or it is 44. Opinions come after the numbers.
- **The more often something is used, the less it moves.** A thing people touch a hundred times a day gets no animation at all. A thing they see once can afford a moment.

## Pick the job first

What was asked decides what you do. Settle it before touching anything.

| The request | What you do |
|---|---|
| Review, audit or check a screen | Measure and walk the passes, hand over the list of findings, and stop. No edits unless the user then asks for them |
| Fix, harden or finish a web screen | The full run below, edits included |
| An App Store listing or its screenshots | Open the screenshot sets themselves and follow [references/store.md](references/store.md). The script and the passes do not apply |
| A native screen, like SwiftUI | Run it in the simulator or on a device and walk the passes by hand. The script only reads web pages. Use the native sizes in [references/states.md](references/states.md) |

## The run, for a web screen

1. **Get it on screen.** Locate the code behind the screen and open it in a browser. What gets judged is the rendered result.
2. **Measure.** Run `node <skill folder>/scripts/audit.mjs <url or html file>`, then the same with `--mobile`. It prints two kinds of line. A `FAIL` is a fact: the browser reported it or the HTML rules decide it. Four checks can fail: layout shift, sideways scroll, form structure and a missing `lang`. A `flag` is a measurement that points at a likely problem, taken from geometry, paint and styles, so look at each one on the screen before you call it a finding. A flag about markup, like a missing `og:description`, is confirmed in the page source or a link preview debugger instead. A check listed under `nothing flagged` is not a pass, and the lines after it say what was skipped and what was never looked at. When the text output says `and more`, run it again with `--json` to get every line. The script opens the page in a fresh browser with no login, so check that the URL it reports and the screen you meant are the same before using its results. Exit code 2 means it could not run. When Playwright is missing it prints the one install command: pass that to the user and carry on by hand.
3. **Use the screen.** The script cannot judge a flow, a failure or a wait. Tab through the screen and shrink the window. Submit it empty, submit it twice and cut the network only against a local mock, disposable test data or a test account you are allowed to use. For payments and orders, use a local mock, or confirm that the provider is in sandbox mode before submitting anything. A staging site can still hold live payment keys. Wherever that cannot be confirmed, and on any live screen, read the handler instead and note every write path you could not exercise.
4. **Walk all six passes below, in order,** and note what each one finds. Nothing is edited yet. The script measures parts of four of them, states, forms and hit areas, motion and corners, and what it flags there still needs your eye. Flow, type and color are judged only here, so a quiet script run is not a clean screen.
5. **Write the list.** One line per finding: where it is and what was measured or seen. Add the checks that ran clean and the paths still unknown. For a review, this list is the result and the work stops here. With no findings, say so and stop.
6. **For a fix, work through the list pass by pass**, each pass across the whole screen before the next starts. The order has reasons. A screen that asks for the wrong thing is not saved by anything later, so flow leads. States change the layout that motion will move, so they come before motion. Type and corners are the finish on a screen that already works. Nothing that is not on the list gets touched.
7. **Measure again**, on desktop and with `--mobile` when the script could run, and walk the checklist at the bottom of this file. Whatever is still on the list gets fixed or explained.
8. **Hand over numbers.** Each change with its value before and after, or with the behavior before and after where no number applies, like `close button 20x20 to 24x24 with a 44x44 hit area` or `plan panel radius 16 to 7`. Name every check that did not run. Not run means unknown, never passed.

The product stays the product: same features, same content, same order of sections, unless the user asks for more. The references linked from each pass hold the exact values.

## 1. Flow

Read [references/flows.md](references/flows.md) before this pass.

- Name the job of the screen in one sentence. Whatever does not help that job is a candidate to remove or to move behind an Advanced section. Removing or moving content changes the product, so recommend it and let the user decide.
- The app carries the complexity. If the product can work something out, it does not ask.
- One primary action per screen. A second action is visibly quieter.
- Defaults are safe. Optional charges start unchecked. Sharing and enrollment wait for the person's own choice.
- Group by space or by a shared surface. Things that belong together sit together and move together.
- In a list ordered by hand, the first and last places hold what matters. A list sorted by data keeps its sort.
- A flow shows where the person is, and ends by saying what happened and what comes next.
- Polish comes last. A beautiful step in the wrong flow is still the wrong flow.

## 2. States and failure

Read [references/states.md](references/states.md) before this pass.

- Nothing jumps. Reserve the final space for anything that loads. Give every image accurate `width` and `height` attributes, or fix one dimension in the layout and let `aspect-ratio` set the other. A ratio alone reserves nothing. In a `<picture>`, reserve the ratio of whichever source decides the box.
- A skeleton has the shape of the content and appears only when loading passes about 300ms, so a fast load never flashes a placeholder.
- An action cannot be sent twice. The handler rejects a second submit while one is pending, and the label changes, like `Saving`.
- Every failure the person still needs to know about is explained, with a recovery that can work. Never an endless spinner or a blank screen.
- Retry quietly only when sending again cannot double up. Offer Retry only when another attempt is safe and could succeed.
- An unknown outcome stays pending. Say that confirmation is pending and settle the original operation before offering another try.
- Payments and orders are never optimistic. Before sending, store your own operation ID, the idempotency key and the replayable request, never a card number or security code. After a timeout, settle the outcome from that record before anything else. The steps are in the reference.
- Undo beats `Are you sure` for anything reversible. Destructive actions still confirm.
- Toasts stack newest on top and pause on hover, on focus and while the tab is hidden. Error and undo toasts stay until dismissed.
- No theme flash. A tiny blocking script in the head sets the theme before the first paint.

## 3. Forms and hit areas

- Anything a person explicitly submits lives in a form with a submit handler and a real `<button type="submit">`, so Enter works in a single line field.
- Enter that confirms an input method composition or accepts a suggestion never submits. In a textarea Enter is a new line.
- Settings that save on change and live filters stay direct, with no extra button.
- Validate on submit. If a field also validates on blur, check it again as the person types only after an error has shown. Never shout at someone who has not finished typing.
- Long numbers are grouped the way people read them. A 16 digit card is four groups of four.
- Pointer targets are at least 24 by 24 CSS pixels, the WCAG 2.2 AA floor. A smaller one passes only through one of the exceptions listed in the reference, most often enough empty space around it. The goal for touch is 44 by 44, links in running text aside. A small icon keeps its size and grows its hit area with a pseudo element. Hit areas never overlap and never get clipped.
- Hover styles live inside `@media (hover: hover) and (pointer: fine)`. That limits them to devices whose primary pointer is fine and can hover. On a laptop with a touchscreen, check touch separately.
- In page links clear the sticky header: `scroll-margin-top` on the target or `scroll-padding-top` on the scroller, equal to the header height.

The hit area recipe and the native sizes for iOS and macOS are in [references/states.md](references/states.md).

## 4. Motion

Read [references/motion.md](references/motion.md) before this pass. It has every duration, curve and recipe.

- Ask in this order, and never let a later answer rescue an earlier one: should it move at all, does it answer at once, where should the eye go, how should it move.
- Nothing triggered from the keyboard animates. Nothing used a hundred times a day animates. Focus and state changes show at once.
- A single interface animation stays under 300ms. Exits are quicker than entrances. The error shake is the one animation that runs a full 300ms. A stagger is several animations in a row, and the whole of it ends within 500ms.
- Things enter from opacity 0 and a scale of 0.95 to 0.97, never from scale 0, and grow from the control that opened them.
- Entering and leaving use ease out. Movement across the screen uses ease in out. Ease in is never used.
- A press shows at once, as a small scale down for a pointer, never after a network round trip and never for a key press. Scale the face of the button, not its hit box.
- Animate `transform` and `opacity`. Name the transitioned properties. No `transition: all`. The one layout property that may transition is the height of an accordion, built the way the reference describes.
- With reduced motion on, shakes, slides, springs and fades turn off and the end states stay the same. A spinner may keep turning.
- An error is never only a color or a shake. There is always text that stays.

## 5. Type details

Read [references/type.md](references/type.md) for the CSS.

- Numbers that change or line up use tabular figures.
- A tab does not change width when it becomes selected.
- Text sits at the optical center of its button, not the box center.
- Card titles wrap. A two line cap is allowed only when the full title stays reachable.
- A long file name loses its middle, never its extension.
- Quotes and apostrophes are curly in copy.
- `hyphens: auto` only with the right `lang` on the page.
- Titles and labels end without a period.

## 6. Corners and color

Read [references/corners-color.md](references/corners-color.md) for the math and the review steps.

- A nested corner follows the outer one: `inner = max(0, outer - border - padding)`. A card with a 12 radius, a 1 border and 4 of padding holds a 7 radius, not 8 and not 12.
- Three failures to look for: the child copies the parent radius, the border is left out, the inner corner collapses to a sharp point.
- When the padding is large and the math gives a corner that looks too sharp, keep at least half the outer radius. Past twice the outer radius of gap, nobody reads the two as nested.
- No pure gray. Neutrals are tinted the same way everywhere.
- White text on a colored background needs a contrast ratio of at least 4.5 to 1.
- In dark mode the brand color keeps its hue and loses 20 to 30% of its chroma, and raised surfaces get lighter instead of getting a shadow.

## Beyond the screen

These are not passes. Read one when the task calls for it.

- [references/store.md](references/store.md): App Store screenshot sets. The majority rule as a count, and the first frame.
- [references/agents.md](references/agents.md): working with coding agents. Proof over diffs, turning a repeated mistake into a check, and what an instruction file cannot enforce.
- [references/sources.md](references/sources.md): how to read a reel, a post or a new tool before acting on it.
- [references/launch.md](references/launch.md): scoping a product before building, screening a business, and launch claims.
- [references/words-video.md](references/words-video.md): articles built from real questions, comments worth leaving, and type for short video.

## Do not

- Do not edit when the user asked for a review.
- Do not redesign. The palette, the type and the layout belong to the product. Last mile changes how the screen behaves and the few values that are measurably wrong.
- Do not add motion to fix a screen that feels dead. Most screens that feel off move too much or answer too late.
- Do not hide a failure to make the screen look calm. Explain it.
- Do not invent features, claims or data.
- Do not report a check you did not run as passed.

## Checklist

- [ ] On a web screen where Playwright was available: the audit script ran on desktop and with `--mobile` after the last edit, its failures are fixed, and each flag was looked at and either fixed or explained
- [ ] The job of the screen fits in one sentence and there is one primary action
- [ ] No optional charge, sharing or enrollment is on by default
- [ ] Nothing jumps while loading, and every image has a reserved size
- [ ] No action that must finish first can be sent twice, and a message composer queues instead of blocking
- [ ] Every failure the person still needs to know about has a message and a next step that can work. An unknown outcome shows that confirmation is pending, and no single request spins forever
- [ ] Payments and orders are not optimistic and never repeat blindly
- [ ] Forms submit with Enter. Every submit validates. A field may also validate on blur, and is rechecked while typing only after an error has appeared
- [ ] Pointer targets are 24 by 24, or pass through a WCAG 2.2 exception (spacing, another control on the page that does the same thing and meets the rule, a target in a sentence or held by the line height of the text around it, an unchanged browser control, a size that is essential or required by law), and touch targets reach 44 by 44, links in running text aside
- [ ] In page links clear the sticky header
- [ ] Nothing triggered from the keyboard animates
- [ ] Each single animation is under 300ms, apart from the 300ms error shake. A whole stagger, the last item's animation included, ends within 500ms
- [ ] No `transition: all`, no ease in, and no animated layout property apart from the accordion height recipe
- [ ] Reduced motion turns movement off and keeps the end states
- [ ] Hover styles sit inside a hover media query
- [ ] Changing numbers use tabular figures and tabs keep their width
- [ ] Nested corners follow `max(0, outer - border - padding)`, apart from the optical exception for large padding
- [ ] The report gives before and after values and names what could not be checked
