# last-mile

By Carlos Lastres ([lastres.ai](https://lastres.ai)).

![Four findings on the example checkout, up close: layout shift, hit targets, nested corners and Enter to pay. The top row is the broken screen, the bottom row is the same spot on the fixed one, and each crop has its measured result under it](skills/last-mile/references/refs/audit.png)

Some bugs never show in a screenshot. Enter in the last field of a checkout does nothing. An offer banner arrives late and shoves the form down. Two icon buttons sit so close that a thumb can hit the wrong one. The panel inside a card copies the card's radius, so the two corners never run parallel.

last-mile is an agent skill for that part of the work. Point it at a screen whose look is already decided. It renders the page, measures it, walks six passes by hand, fixes what it found one pass at a time, and hands back every change as a value or a behavior, before and after. It reads web pages built with anything that ends up as HTML and CSS, and it has notes for SwiftUI.

## What is in it

| Part | What it covers |
|---|---|
| The audit script | Twelve checks on a rendered page, on desktop and at phone width. Four report facts, eight flag what needs a look |
| Flow | One job per screen, one primary action, safe defaults, an ending that says what happened |
| States and failure | Reserved space, no double sends, a message and a way out for every failure, payments that never repeat blindly |
| Forms and hit areas | Enter submits, validation waits, 24 by 24 for a pointer and 44 by 44 for touch |
| Motion | The more often something is used, the less it moves. Durations, curves and recipes |
| Type details | Tabular figures, tabs that keep their width, optical centering, file names that keep their extension |
| Corners and color | `inner = max(0, outer - border - padding)` and its one exception, dark themes as a full token set |
| Store pages | The App Store majority rule as a count you can audit |

Four short references ride along: working with coding agents, reading advice from reels and posts before acting on it, scoping and launching a product, and writing.

## Install

### Claude Code, for yourself

```bash
claude plugin install last-mile --marketplace AnimaEcho/last-mile
```

### Claude Code, shared with a team

The marketplace has to be declared in the project too, or teammates get a plugin with no source. Run both from the project root, then commit `.claude/settings.json`:

```bash
claude plugin marketplace add AnimaEcho/last-mile --scope project
claude plugin install last-mile@carloslastres --scope project
```

Open a new session afterward, or run `/reload-plugins`.

### Codex

Clone the repo and copy the one folder `skills/last-mile` into your skills folder:

```bash
git clone https://github.com/AnimaEcho/last-mile
mkdir -p ~/.agents/skills && cp -R last-mile/skills/last-mile ~/.agents/skills/
```

### Google Antigravity

The same folder, in `~/.gemini/skills` (Antigravity also reads `~/.agents/skills`):

```bash
git clone https://github.com/AnimaEcho/last-mile
mkdir -p ~/.gemini/skills && cp -R last-mile/skills/last-mile ~/.gemini/skills/
```

### Playwright, for the audit script

Install it in the project you run the skill in:

```bash
npm install -D playwright
npx playwright install chromium
```

Without Playwright the skill walks the same checks by hand.

## Use

Call it by name, or describe the problem and let the agent pick it up. Installed as a Claude Code plugin, its full name is `/last-mile:last-mile`.

```
/last-mile:last-mile fix this checkout form
/last-mile:last-mile review the settings screen, it feels slow
/last-mile:last-mile audit our App Store screenshots
```

Ask for a review and you get the list of findings and nothing is edited. Ask for a fix and it shows the list first, then works through it.

## The audit script on its own

```bash
node skills/last-mile/scripts/audit.mjs https://example.com
node skills/last-mile/scripts/audit.mjs page.html --mobile
node skills/last-mile/scripts/audit.mjs page.html --json
```

It reports two kinds of thing, and keeps them apart.

A **FAIL** is a fact: the browser reported it, or the HTML rules decide it.

| Check | What it reads |
|---|---|
| `layout-shift` | The largest burst of layout shift the browser reports while the page loads |
| `overflow-x` | Sideways scroll at the viewport width. Content that is wider but clipped is a flag |
| `form-submit` | The structure HTML's implicit submission rule depends on: each form's single line fields and its real submit button. It reads the rule and does not press Enter |
| `lang` | A missing or empty `lang` on the page |

A **flag** is a measurement that points at a likely problem and needs a look. These checks infer from geometry, paint, styles and markup, so a flag can be wrong, and no flag is not a pass.

| Check | What it measures |
|---|---|
| `image-size` | The box of each image in the flow while its picture is held back, against its box once loaded. Images positioned absolute or fixed are left out |
| `hit-area` | What can really be hit on each control, against 24 by 24 with the WCAG spacing rule, and against the 44 pixel touch goal with `--mobile` |
| `nested-radius` | Each inner corner against `outer - border - gap` |
| `anchor-offset` | Scrolls to each link into the page and measures which sticky layer covers the target |
| `transition` | Declared transitions, on elements and their `::before` and `::after`, on `all` or on a layout property: sizes, insets, margin, padding, flex, grid tracks, gaps, font size, line height, spacing, border width |
| `hover` | Hover rules outside `@media (hover: hover)` |
| `reduced-motion` | Animation activity detected on a fresh load with reduced motion on, loading indicators aside |
| `link-preview` | The Open Graph tags in the head of the HTML as sent, before any script runs: the four the protocol requires, and `og:description`, which this skill asks for |

Exit codes: `0` nothing failed, `1` something failed, `2` the audit could not run, for example on a missing file or a page that answers with an error. Flags alone return `0`. Add `--strict` to get `1` for flags too.

It loads the page three times: as it is, with reduced motion on, and with its image requests held back. It never clicks, types or submits anything.

It names what it did not do. A check with nothing to look at is listed as skipped. An inferred check with no flag is listed as `nothing flagged`, never as clean. Iframes and open shadow roots are counted and the DOM checks do not go into them, though the load instrumentation and the image delay reach into iframes, and a scripted animation inside a shadow root can show up in the motion flag, a stylesheet it cannot read is reported, images embedded as data or that never load are not measured, and a control that is only clickable from script, with no role, is not found. Motion that only starts on hover, on press or when something opens is not exercised, and motion drawn frame by frame from script or on a canvas is not seen. The form check reads the browser's own rule for Enter and does not run key handlers written by the app.

On targets: checkboxes, radios and range, color and file inputs that the browser still draws at its own size are exempt from the 24 pixel minimum, though not from the touch goal. Links in running text are exempt from both. Every other WCAG exception is left to you.

The two screens in [examples](examples) show the range. Audited by local file path on desktop, with `node skills/last-mile/scripts/audit.mjs examples/before.html`, `before.html` looks finished and gets three failures and eleven flags. `after.html` is the same screen fixed, with neither. Served over HTTP, both also get flags for the link preview tags they do not have.

```
FAIL  form-submit     body > main > form
      no submit button and 2 single line fields, so HTML's native implicit submission algorithm stops here
flag  hit-area        header > div.tools > button.close:nth-of-type(2)
      20x20, below the 24x24 minimum and too close to header > div.tools > button.help:nth-of-type(1) for the spacing exception. Whether another WCAG exception applies is not judged here
flag  nested-radius   main > div.card:nth-of-type(2) > div.plan
      top left corner is 16px and copies the parent radius, the concentric value is 7px (outer 16 minus border 1 minus gap 8)
```

## Working on the skill

```bash
npm install
npx playwright install chromium
npm test
```

`node tools/readme-image.mjs` redraws the image above. It checks that the audit still reports the four findings, then measures the geometry on both example pages and records what happens after two Enter presses.

## License

Dual-licensed:

- **Executable code** (`skills/last-mile/scripts/`, `test/`, `tools/`): MIT License, in [LICENSE-MIT](LICENSE-MIT).
- **Editorial prose, skill instructions, references, and examples** (`README.md`, `skills/last-mile/SKILL.md`, `skills/last-mile/references/`, `examples/`): Creative Commons Attribution 4.0 International, in [LICENSE](LICENSE). You may use, change and redistribute this work, commercially too. If you share it or an adaptation of it, credit Carlos Lastres, link to this repository and to the license, and say what you changed.
