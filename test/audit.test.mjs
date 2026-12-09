import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { CHECKS, DEFINITE, largestShiftWindow, judgePreview } from '../skills/last-mile/scripts/audit.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const script = path.join(root, 'skills/last-mile/scripts/audit.mjs');
const fixtures = path.join(root, 'test/fixtures');

function audit(...args) {
  const run = spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' });
  return { code: run.status, out: run.stdout, err: run.stderr };
}

function parse(run) {
  assert.ok(run.code === 0 || run.code === 1, `the audit could not run (exit ${run.code}): ${run.err}`);
  return { code: run.code, ...JSON.parse(run.out) };
}

function report(file, ...flags) {
  return parse(audit(path.join(root, file), '--json', ...flags));
}

// Runs the audit against a local server. The handler decides what each request gets.
async function served(handler, ...flags) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    return await new Promise((resolve) => {
      execFile(process.execPath, [script, `http://127.0.0.1:${server.address().port}/`, ...flags], { cwd: root }, (error, out, err) => {
        resolve({ code: error ? error.code : 0, out, err });
      });
    });
  } finally {
    server.close();
  }
}

const page = (body) => (request, response) => {
  response.writeHead(200, { 'content-type': 'text/html' });
  response.end(body);
};

function of(result, check, level) {
  return result.findings.filter((item) => (!check || item.check === check) && (!level || item.level === level));
}

function at(result, where) {
  return result.findings.filter((item) => item.where === where);
}

const skips = (result) => result.skipped.map((item) => item.check);

// A flag either states a measurement outright or asks for a look. The wording tells them apart.
const asks = /check by hand|by eye|possibly|may be|touch goal|check what|check that/;
const firm = (item) => item.level === 'fail' || (!DEFINITE.includes(item.check) && !asks.test(item.message));
const firmCount = (result) => result.findings.filter(firm).length;

test('the broken example has the three failures and eleven flags the README quotes', () => {
  const result = report('examples/before.html');
  assert.equal(result.code, 1);
  assert.equal(result.failed, 3);
  assert.equal(result.flagged, 11);
  assert.match(result.legend, /A flag is a measurement that can be wrong/);
  assert.deepEqual(of(result, undefined, 'fail').map((item) => item.check), ['layout-shift', 'form-submit', 'lang'], 'only what the browser or the HTML rules decide is a failure');
  const flags = of(result, undefined, 'flag').map((item) => item.check);
  assert.deepEqual(flags, ['image-size', 'hit-area', 'hit-area', 'nested-radius', 'form-submit', 'anchor-offset', 'transition', 'transition', 'transition', 'hover', 'reduced-motion']);
  assert.ok(result.findings.every((item) => item.level === 'fail' || item.level === 'flag'));
  for (const item of result.findings) {
    if (!DEFINITE.includes(item.check)) assert.equal(item.level, 'flag', `${item.check} infers, so it can only flag`);
  }
});

test('findings carry the measured values', () => {
  const result = report('examples/before.html');
  assert.match(of(result, 'nested-radius')[0].message, /16px and copies the parent radius, the concentric value is 7px/);
  const buttons = of(result, 'hit-area', 'flag');
  assert.equal(buttons.length, 2);
  assert.ok(buttons.every((item) => /^20x20, below the 24x24 minimum and too close to/.test(item.message)));
  assert.match(of(result, 'image-size')[0].message, /^is 0x0 while its picture loads and 640x200 once it has/);
  assert.match(of(result, 'layout-shift')[0].message, /^layout shift 0\.\d{4} while loading/);
  assert.ok(of(result, 'layout-shift')[0].score > 0.1, 'the JSON keeps the measured score');
});

test('the phone width adds the sideways scroll and the touch goal', () => {
  const result = report('examples/before.html', '--mobile');
  assert.equal(result.viewport.width, 390);
  assert.equal(of(result, 'overflow-x', 'fail').length, 1);
  assert.ok(of(result, 'hit-area', 'flag').length >= 3);
});

test('the fixed example has no failures or flags on desktop, phone and dark', () => {
  for (const flags of [[], ['--mobile'], ['--dark']]) {
    const result = report('examples/after.html', ...flags);
    assert.equal(result.code, 0);
    assert.deepEqual(result.findings, []);
    assert.deepEqual(skips(result), ['link-preview']);
    assert.deepEqual(result.clean, ['layout-shift', 'overflow-x', 'form-submit', 'lang']);
    assert.deepEqual(result.unflagged, ['image-size', 'hit-area', 'nested-radius', 'anchor-offset', 'transition', 'hover', 'reduced-motion'], 'an inferred check with no flag is never called clean');
    assert.ok(result.notes.some((note) => /hover, press or opening/.test(note)));
  }
});

test('a check with nothing to inspect is skipped, never clean', () => {
  const result = report('test/fixtures/empty.html');
  assert.equal(result.code, 0);
  assert.deepEqual(skips(result), ['image-size', 'hit-area', 'nested-radius', 'form-submit', 'anchor-offset', 'transition', 'hover', 'link-preview']);
  assert.deepEqual(result.clean, ['layout-shift', 'overflow-x', 'lang']);
  assert.deepEqual(result.unflagged, ['reduced-motion']);
});

test('corners: sharp, border left out, the optical exception and clipping are told apart', () => {
  const result = report('test/fixtures/corners.html');
  assert.match(at(result, '#sharp')[0].message, /0px and too sharp, the concentric value is 7px/);
  assert.deepEqual(at(result, '#right'), []);
  assert.match(at(result, '#no-border')[0].message, /8px and leaves the border out, the concentric value is 7px/);
  assert.equal(firm(at(result, '#optical')[0]), false);
  assert.match(at(result, '#optical')[0].message, /judge it by eye/);
  assert.equal(firm(at(result, '#poke')[0]), true, 'a flush square child covers the corners of a parent that does not clip');
  assert.deepEqual(at(result, '#cut'), [], 'the same child is fine once the parent clips it');
  assert.match(at(result, '#over')[0].message, /24px, the concentric value is 12px/, 'clipping does not excuse a corner that is too round');
  assert.equal(firm(at(result, '#axis')[0]), true, 'clipping on one axis draws no rounded clip');
  assert.deepEqual(at(result, '#scaled'), [], 'a box under a transform is left out');
  assert.ok(result.notes.some((note) => /under a transform/.test(note)), 'and that is disclosed');
  assert.deepEqual(at(result, '#turned'), [], 'a rotated box is left out, since its corners no longer line up with its screen box');
  assert.deepEqual(at(result, '#calc'), [], 'a radius written with calc() is not guessed at');
  assert.ok(result.notes.some((note) => /could not read as a length/.test(note)));
  assert.deepEqual(at(result, '#ghost'), [], 'a parent that paints and clips nothing has no corner to follow');
  assert.equal(firm(at(result, '#mixed')[0]), true, 'a failing corner is not hidden behind a warning on another corner');
  assert.match(at(result, '#mixed')[0].message, /^top right corner is 20px and copies the parent radius/);
  assert.deepEqual(at(result, '#zoomed'), [], 'a box under CSS zoom is left out');
  assert.deepEqual(at(result, '#ghost-axis'), [], 'a see through parent that clips one axis draws no corner');
  assert.match(at(result, '#halfpill')[0].message, /^top right corner is 0px and too sharp.*Also off: bottom right$/, 'one pill end does not excuse the square end');
  assert.deepEqual(at(result, '#ghost-clip'), [], 'a see through parent that clips shows no outer corner');
  assert.deepEqual(at(result, '#unseen'), [], 'a card nobody can see has no corner to judge');
  assert.equal(firmCount(result), 7);
});

test('forms: the browser rule for Enter, by the real form owner', () => {
  const result = report('test/fixtures/forms.html');
  assert.match(at(result, '#single')[0].message, /one single line field and no submit button/);
  assert.equal(firm(at(result, '#single')[0]), false);
  assert.deepEqual(at(result, '#outside'), []);
  assert.match(at(result, '#disabled')[0].message, /disabled/);
  assert.equal(firm(at(result, '#borrowed')[0]), true);
  assert.deepEqual(at(result, '#proper'), []);
  assert.deepEqual(at(result, '#filter'), []);
  assert.deepEqual(at(result, '#live'), []);
  const modals = report('test/fixtures/modals.html');
  assert.ok(modals.skipped.some((item) => item.check === 'form-submit' && /more than one modal/.test(item.reason)), 'two open modal dialogs are not guessed between');
  assert.equal(firm(at(result, '#hidden-field')[0]), true, 'a field hidden with CSS still blocks implicit submission');
  assert.match(at(result, '#fieldset')[0].message, /disabled/, 'a submit button in a disabled fieldset is disabled');
  assert.deepEqual(at(result, '#locked'), [], 'a form whose only field is disabled has nowhere to press Enter');
  assert.deepEqual(at(result, '#inert'), [], 'an inert form has nowhere to press Enter');
  assert.deepEqual(at(result, '#stray-locked'), [], 'a disabled field outside a form is not a place to press Enter either');
  assert.equal(firm(at(result, '#named')[0]), true, 'a field named elements does not break the audit');
  assert.equal(firm(at(result, '#hostile')[0]), true, 'fields named after DOM properties do not break the audit');
  assert.deepEqual(at(result, '#imaged'), [], 'nor does a form that holds an image and is a fragment target');
  assert.ok(!result.skipped.some((item) => item.check === 'image-size'), 'its image was still measured, with images named images and forms on the page');
  assert.equal(firmCount(result), 4);
});

test('targets: spacing, sentences and what can really be hit', () => {
  const desktop = report('test/fixtures/targets.html');
  assert.deepEqual(at(desktop, '#spaced'), [], 'a small target with room around it passes by spacing');
  assert.equal(firm(at(desktop, '#first')[0]), true);
  assert.equal(firm(at(desktop, '#second')[0]), true);
  assert.deepEqual(at(desktop, '#sentence'), [], 'a link inside a sentence is exempt');
  assert.ok(desktop.notes.some((note) => /1 link inside running text/.test(note)), 'and the exemption is disclosed');
  assert.equal(firm(at(desktop, '#nav-a')[0]), true, 'text in a navigation does not make its links a sentence');
  assert.equal(firm(at(desktop, '#nav-b')[0]), true);
  for (const row of ['#row-1', '#row-2', '#row-3']) assert.deepEqual(at(desktop, row), [], 'rows of a scrolling list are compared in one scroll state');
  assert.equal(firm(at(desktop, '#near-a')[0]), true, 'two touching 23px buttons are below the minimum');
  assert.match(at(desktop, '#near-a')[0].message, /^23x23, below the 24x24 minimum/);
  assert.equal(firm(at(desktop, '#near-b')[0]), true);
  assert.deepEqual(at(desktop, '#covered'), [], 'a partly covered button with a free 24px square elsewhere passes');
  assert.deepEqual(at(desktop, '#radio-a'), [], 'a browser control at its default size is exempt');
  assert.ok(desktop.notes.some((note) => /2 small native inputs/.test(note)), 'and that exemption is disclosed');
  assert.equal(firm(at(desktop, '#slit')[0]), false, 'a 24px box with a sliver covered is not certified');
  assert.match(at(desktop, '#slit')[0].message, /no clear 24x24 area/);
  assert.equal(firm(at(desktop, '#tiny-a')[0]), true, 'a radio the page has resized is not exempt');
  assert.equal(firm(at(desktop, '#custom-a')[0]), true, 'a custom role=link is a target too');
  assert.match(at(desktop, '#ext-n')[0].message, /too close to #ext /, 'a pseudo element is part of its neighbor');
  assert.deepEqual(at(desktop, '#ext'), [], 'and the extended control itself has room');
  assert.equal(firm(at(desktop, '#frac-a')[0]), true, 'a 23.75px box is not a 24px target');
  assert.equal(firm(at(desktop, '#frac-b')[0]), true);
  assert.deepEqual(at(desktop, '#between'), [], 'the empty space between a control and its label is not a target');
  assert.deepEqual(at(desktop, '#tab-a'), [], 'being focusable does not make something a pointer target');
  assert.equal(firm(at(desktop, '#cut-t')[0]), false, 'the clipped away part of a neighbor is not a failure, only a question');
  assert.match(at(desktop, '#cut-t')[0].message, /possibly too close to #cut-wide/);
  assert.equal(firm(at(desktop, '#face-a')[0]), true, 'a hidden checkbox is measured through its visible label');
  assert.match(at(desktop, '#face-a')[0].message, /^16x16, below the 24x24 minimum and too close to #face-b/);
  assert.equal(firm(at(desktop, '#edge-s')[0]), true, 'a big neighbor 3px away is inside the 24px circle');
  assert.deepEqual(at(desktop, '#clip-a'), [], 'a clipped button is centered on what is left of it');
  assert.ok(at(desktop, '#clip-b').every((item) => !firm(item)), 'and its neighbor is at most a question');
  assert.equal(firm(at(desktop, '#sum-link')[0]), true, 'a link inside a summary is its own target, crowded by the summary');
  assert.equal(firm(at(desktop, '#dc-a')[0]), true, 'a display: contents link is measured through what it renders');
  assert.equal(firm(at(desktop, '#dc-b')[0]), true);
  assert.equal(firmCount(desktop), 19);

  const phone = report('test/fixtures/targets.html', '--mobile');
  assert.match(at(phone, '#spaced')[0].message, /only by its spacing/);
  assert.deepEqual(at(phone, '#working'), [], 'a pseudo element that really takes the tap counts');
  assert.equal(firm(at(phone, '#clipped')[0]), false, 'a clipped pseudo element does not count');
  assert.match(at(phone, '#strip')[0].message, /a 44x44 box, but no clear 24x24 area/, 'a large box clipped to a strip is not certified');
  assert.deepEqual(at(phone, '#labeled'), [], 'a small input inside a large label that activates it reaches the touch goal');
  assert.deepEqual(at(phone, '#spanned'), [], 'a child that extends its button counts toward the target');
  assert.ok(at(phone, '#agree').length > 0, 'a link inside the label has its own action and does not grow the checkbox');
  assert.match(at(phone, '#almost')[0].message, /^43x43, below the 44x44 touch goal/, 'a 43px target misses the touch goal');
  assert.deepEqual(at(phone, '#covered'), [], 'the partly covered button still has a free 44px square');
  assert.equal(firm(at(phone, '#radio-a')[0]), false, 'the touch goal still applies to a browser control');
});

test('anchors are scrolled to and hit tested', () => {
  const result = report('test/fixtures/anchors.html');
  assert.match(at(result, '#mid')[0].message, /lands 60px under a sticky element/);
  assert.equal(firm(at(result, '#path')[0]), true, 'a link written with the page path is still a link into this page');
  assert.deepEqual(at(result, '#end'), [], 'a target at the end of the page stays visible');
  assert.equal(of(result, 'anchor-offset').length, 2, 'an id with a percent sign neither crashes nor fails');

  const clear = report('test/fixtures/anchors-clear.html');
  assert.equal(firm(at(clear, '#mid')[0]), false, 'a see through layer is a question for the eye, not a failure');
  assert.equal(firmCount(clear), 0);

  const through = report('test/fixtures/anchors-through.html');
  assert.equal(firm(at(through, '#mid')[0]), true, 'a solid layer covers the target even with pointer-events: none');

  const padded = report('test/fixtures/anchors-padded.html');
  assert.equal(firmCount(padded), 0, 'a see through header with text elsewhere does not cover the target');

  const named = report('test/fixtures/anchors-named.html');
  assert.ok(named.skipped.some((item) => item.check === 'anchor-offset'), 'a form field name is not a fragment target');
  const target = report('test/fixtures/anchors-target.html');
  assert.ok(target.skipped.some((item) => item.check === 'anchor-offset' && /:target/.test(item.reason)), 'a page that styles :target is not measured without it');
  const gradient = report('test/fixtures/anchors-gradient.html');
  assert.equal(firmCount(gradient), 0, 'a see through gradient is not called a cover');

  for (const file of ['anchors-oklch.html', 'anchors-faded.html']) assert.equal(firmCount(report(`test/fixtures/${file}`)), 0, `${file}: a transparent color or a faded layer is not a cover`);
  assert.equal(firmCount(report('test/fixtures/anchors-veiled.html')), 0, 'a layer hidden by a filter is a question, not a cover');
  assert.match(at(report('test/fixtures/anchors-text.html'), '#mid')[0].message, /^lands 64px under/, 'text in the header does not shorten the depth of its background');
  assert.equal(firm(at(report('test/fixtures/anchors-shell.html'), '#mid')[0]), true, 'a sticky header inside a fixed scrolling shell is still found');
  assert.equal(firm(at(report('test/fixtures/anchors-form.html'), '#mid')[0]), true, 'a sticky form with a field named removeAttribute does not stop the audit');
  const depth = report('test/fixtures/anchors-depth.html');
  assert.match(at(depth, '#mid')[0].message, /^lands 64px under/, 'the depth is that of the whole painted header, not of its first child');

  const behind = report('test/fixtures/anchors-behind.html');
  assert.deepEqual(of(behind, 'anchor-offset'), [], 'a fixed layer painted behind the target covers nothing');
});

test('transitions: layout properties warn, and inheriting allow-keywords excuses nothing', () => {
  const result = report('test/fixtures/transition.html');
  assert.match(at(result, '#card')[0].message, /Fine only if this is an accordion/);
  assert.match(at(result, '#grid')[0].message, /declares a transition on grid-template-rows/);
  assert.match(at(result, '#type')[0].message, /declares a transition on font-size/);
  assert.deepEqual(at(result, '#fine'), []);

  const root = report('test/fixtures/transition-root.html');
  const messages = of(root, 'transition').map((item) => `${item.where}: ${item.message}`);
  assert.ok(messages.some((text) => /^body: transition: all/.test(text)), 'the body is read');
  assert.ok(messages.some((text) => /^#host: declares a transition on width on its ::before/.test(text)), 'generated boxes are read');
});

test('reduced motion: only the loading indicator itself is excused', () => {
  const result = report('test/fixtures/motion.html');
  const message = of(result, 'reduced-motion')[0].message;
  assert.match(message, /^animation activity was detected during the reduced motion load, under 7 labels: /);
  assert.match(message, /#late \(opacity\)/, 'the last matching transition entry gives the duration, as in CSS');
  assert.match(message, /#built \(scripted animation\)/, 'an animation built by hand and played is seen');
  assert.match(message, /#pseudo \(slide on ::before\)/, 'an animation on a pseudo element is read from its own style');
  assert.match(message, /#quick \(slide\)/, 'a 15ms animation that repeats forever still counts');
  const many = report('test/fixtures/motion-many.html');
  assert.equal(of(many, 'reduced-motion')[0].items.length, 10, 'the JSON keeps every label');
  assert.match(of(many, 'reduced-motion')[0].message, /and 2 more in --json/);
  const spinner = report('test/fixtures/motion-spinner.html');
  assert.ok(spinner.unflagged.includes('reduced-motion'), 'a progress indicator alone is not flagged');
  assert.match(message, /#entrance \(scripted animation\)/, 'a short scripted entrance is caught as it starts');
  assert.match(message, /#slider \(slide\)/, 'a child of a busy region still counts');
  assert.match(message, /#scripted \(scripted animation\)/, 'an animation started from script is seen');
  assert.doesNotMatch(message, /#spinner/);
});

test('hover: @media (hover: hover) guards rules, imports are followed, and :not(:hover) or attribute selectors are ignored', async () => {
  const files = { '/': 'hover.html', '/hover-import.css': 'hover-import.css', '/hover-linked.css': 'hover-linked.css' };
  const run = await served(async (request, response) => {
    const file = files[request.url];
    if (!file) return response.writeHead(404).end();
    response.writeHead(200, { 'content-type': file.endsWith('.css') ? 'text/css' : 'text/html' });
    response.end(await readFile(path.join(fixtures, file)));
  }, '--json');
  const result = parse(run);
  assert.match(of(result, 'hover')[0].message, /^2 hover rules outside .* like \.d:hover, \.g:hover$/, '@media (hover: hover), nested queries and a guarded link element count as guards, while a rule for touch only is still seen');
  assert.ok(!result.notes.some((note) => /could not be read/.test(note)));

  const tailwindV4 = parse(await served(page('<!doctype html><html lang="en"><head><title>TW</title><style>@layer utilities { @media (hover: hover) { .hover\\:bg:hover { color: red; } } } .btn:not(:hover) { opacity: 0.9; } [data-state=":hover"] { color: blue; }</style></head><body><button class="btn hover:bg" data-state=":hover">Go</button></body></html>'), '--json'));
  assert.deepEqual(of(tailwindV4, 'hover'), [], 'Tailwind v4 @media (hover: hover), :not(:hover), and attribute selectors containing :hover are not flagged');

  const adopted = parse(await served(page('<!doctype html><html lang="en"><head><title>A</title><style>p { margin: 0; }</style></head><body><p class="row">Row</p><script>const sheet = new CSSStyleSheet(); sheet.replaceSync(".row:hover { color: red; }"); document.adoptedStyleSheets = [sheet];</script></body></html>'), '--json'));
  assert.match(of(adopted, 'hover')[0].message, /\.row:hover/, 'a constructed stylesheet is read too');
});

test('circular 24x24 and 44x44 controls with border-radius: 50% are not falsely flagged', async () => {
  const html = `<!doctype html><html lang="en"><head><title>Circles</title><style>
    body { margin: 40px; }
    section { margin-bottom: 48px; }
    button { display: block; padding: 0; border: 0; border-radius: 50%; background: #333; color: #fff; }
    #c24 { width: 24px; height: 24px; }
    #c44 { width: 44px; height: 44px; }
    .tight { display: flex; gap: 2px; }
    .tight button { width: 20px; height: 20px; }
    .clip { display: inline-block; width: 12px; height: 24px; overflow: hidden; }
    #c24-clipped { width: 24px; height: 24px; }
  </style></head><body>
    <section><button id="c24" aria-label="24 circle"></button></section>
    <section><button id="c44" aria-label="44 circle"></button></section>
    <section class="tight"><button id="c20" aria-label="20 circle"></button><button id="c20b" aria-label="20 circle b"></button></section>
    <section><span class="clip"><button id="c24-clipped" aria-label="Clipped circle"></button></span></section>
  </body></html>`;
  const desktop = parse(await served(page(html), '--json'));
  assert.deepEqual(at(desktop, '#c24'), [], 'a 24x24 circular button meets the 24x24 minimum');
  assert.deepEqual(at(desktop, '#c44'), [], 'a 44x44 circular button meets the 24x24 minimum');
  assert.equal(firm(at(desktop, '#c20')[0]), true, 'a 20x20 circular button next to another is still flagged');
  assert.match(at(desktop, '#c24-clipped')[0].message, /no clear 24x24 area/, 'a clipped 24x24 circular button is still caught');

  const mobile = parse(await served(page(html), '--mobile', '--json'));
  assert.deepEqual(at(mobile, '#c44'), [], 'a 44x44 circular button meets the 44x44 touch goal');
  assert.match(at(mobile, '#c24')[0].message, /^24x24, below the 44x44 touch goal/, 'a 24x24 circular button still flags the 44x44 touch goal on --mobile');
});

test('link previews are read from the HTML as sent, and only ever flag', async () => {
  const good = report('test/fixtures/og-good.html');
  assert.ok(good.unflagged.includes('link-preview'));
  const bad = report('test/fixtures/og-bad.html');
  assert.equal(of(bad, 'link-preview', 'fail').length, 0, 'reading markup is not a fact about the page');
  assert.deepEqual(of(bad, 'link-preview', 'flag').map((item) => item.message), [
    'the head of the HTML as sent has no og:type, which the Open Graph protocol requires',
    'the head of the HTML as sent has no og:url, which the Open Graph protocol requires',
    'the head of the HTML as sent has no og:description. The protocol does not require it, this skill asks for it',
    'the first og:image is not an absolute http or https URL',
  ]);

  const late = `<!doctype html><html lang="en"><head><title>Late</title></head><body><p>Late</p><script>
    for (const name of ['title', 'type', 'url', 'image', 'description']) {
      const meta = document.createElement('meta');
      meta.setAttribute('property', 'og:' + name);
      meta.content = 'https://example.com/x';
      document.head.appendChild(meta);
    }</script></body></html>`;
  const result = parse(await served(page(late), '--json'));
  assert.equal(of(result, 'link-preview', 'flag').length, 5, 'tags added by script do not reach a crawler');

  const five = (image) => [['og:title', 'T'], ['og:type', 'website'], ['og:url', 'https://example.com/'], ['og:description', 'D'], ['og:image', image]];
  assert.deepEqual(judgePreview(five('https://example.com/card.png'), true).findings, []);
  assert.equal(judgePreview(five('https://'), true).findings.length, 1, 'a scheme alone is not a URL');
  assert.equal(judgePreview([], false).skipped, 'a local file with no og tags in its head');
  const rest = five('x').filter(([prop]) => prop !== 'og:image');
  assert.deepEqual(judgePreview(rest.concat([['og:image:url', 'https://example.com/card.png']]), true).findings, [], 'og:image:url stands in for og:image');
  assert.deepEqual(judgePreview(rest.concat([['og:image:url', 'https://example.com/card.png'], ['og:image', '/later.png']]), true).findings, [], 'the first image in document order is the one that counts');
  const blank = five('https://example.com/card.png').map(([prop, value]) => (prop === 'og:title' ? [prop, ' '] : [prop, value]));
  assert.match(judgePreview(blank, true).findings[0].message, /an og:title with no content/, 'an empty tag is told apart from a missing one');
  const bare = five('https://example.com/card.png').map(([prop, value]) => (prop === 'og:title' ? [prop, null] : [prop, value]));
  assert.match(judgePreview(bare, true).findings[0].message, /an og:title with no content/, 'so is a tag with no content attribute');
  const shared = [['og:title og:description', 'Both'], ['og:type', 'website'], ['og:url', 'https://example.com/'], ['og:image', 'https://example.com/card.png']];
  assert.deepEqual(judgePreview(shared, true).findings, [], 'one tag can carry several properties');

  const tags = '<meta property="og:title" content="T"><meta property="og:type" content="website"><meta property="og:url" content="https://example.com/"><meta property="og:description" content="D"><meta property="og:image" content="https://example.com/card.png">';
  const cases = {
    'inside a comment': `<!doctype html><html lang="en"><head><title>C</title><!-- ${tags} --></head><body><p>C</p></body></html>`,
    'under another attribute name': `<!doctype html><html lang="en"><head><title>C</title>${tags.replaceAll(' property=', ' data-property=')}</head><body><p>C</p></body></html>`,
    'after the body has begun': `<!doctype html><html lang="en"><title>C</title><p>C</p>${tags}</html>`,
  };
  for (const [what, html] of Object.entries(cases)) {
    const seen = parse(await served(page(html), '--json'));
    assert.equal(of(seen, 'link-preview', 'flag').length, 5, `tags ${what} are not tags a crawler reads`);
  }
  const whole = `<!doctype html><html lang="en"><head><title>C</title>${tags}</head><body><p>C</p><img name="head" alt="" width="1" height="1"></body></html>`;
  const real = parse(await served(page(whole), '--json'));
  assert.ok(real.unflagged.includes('link-preview'), 'even with an element named head on the page');

  const wide = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`<!doctype html><html lang="en"><head><title>W</title>${tags}</head><body><p>Wide</p></body></html>`, 'utf16le')]);
  const utf16 = parse(await served((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-16le' });
    response.end(wide);
  }, '--json'));
  assert.ok(utf16.unflagged.includes('link-preview'), 'a page served in UTF-16 is read correctly');
  assert.ok(report('test/fixtures/og-utf16.html').unflagged.includes('link-preview'), 'and so is a UTF-16 file, decoded the way the browser decoded it');
});

test('images: only a box measured both while loading and once loaded counts', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><rect width="300" height="100" fill="#ccc"/></svg>';
  const site = (html) => (request, response) => {
    if (request.url === '/') return response.writeHead(200, { 'content-type': 'text/html' }).end(html);
    if (request.url === '/ok.svg') return response.writeHead(200, { 'content-type': 'image/svg+xml' }).end(svg);
    return response.writeHead(404).end();
  };
  const doc = (body) => `<!doctype html><html lang="en"><head><title>I</title></head><body>${body}</body></html>`;

  const loose = parse(await served(site(doc('<img id="loose" alt="" src="/ok.svg"><p>Text</p>')), '--json'));
  assert.match(at(loose, '#loose')[0].message, /^is \d+x\d+ while its picture loads and 300x100 once it has/);

  const sized = parse(await served(site(doc('<img id="sized" alt="" src="/ok.svg" width="300" height="100"><p>Text</p>')), '--json'));
  assert.ok(sized.unflagged.includes('image-size'));

  const broken = parse(await served(site(doc('<img id="broken" alt="" src="/missing.svg" width="300" height="100"><p>Text</p>')), '--json'));
  assert.ok(broken.skipped.some((item) => item.check === 'image-size'), 'an image that never loads is not a clean result');
  assert.ok(broken.notes.some((note) => /^1 image could not be measured/.test(note)));

  const swapped = parse(await served(site(doc('<div id="slot"><img alt="" src="/ok.svg" width="300" height="100"></div><script>addEventListener("load", function () { document.getElementById("slot").innerHTML = "<img alt=\\"\\" src=\\"/ok.svg\\" width=\\"300\\" height=\\"100\\">"; });</script>')), '--json'));
  assert.ok(swapped.skipped.some((item) => item.check === 'image-size'));
  assert.ok(swapped.notes.some((note) => /^2 images could not be measured/.test(note)), 'an image replaced while loading is reported as not measured, the old one and the new one');

  const fluid = parse(await served(site(doc('<div id="frame" style="width: 200px"><img id="fluid" alt="" src="/ok.svg" style="display: block; width: 100%; height: 80px"></div><script>addEventListener("load", function () { document.getElementById("frame").style.width = "400px"; });</script>')), '--json'));
  assert.match(at(fluid, '#fluid')[0].message, /^is 200x80 while its picture loads and 400x80 once it has\. If nothing around it resized it/, 'a change of box is reported with both sizes and no verdict on the cause');
  assert.equal(at(fluid, '#fluid')[0].level, 'flag');

  const filled = parse(await served(site(doc('<div id="frame" style="width: 200px; height: 100px"><img id="filled" alt="" src="/ok.svg" style="display: block; width: 100%; height: 100%"></div><script>addEventListener("load", function () { document.getElementById("frame").style.width = "300px"; });</script>')), '--json'));
  assert.equal(at(filled, '#filled')[0].level, 'flag', 'the same when the new box happens to match the picture');

  const scaled = parse(await served(site(doc('<img id="grows" alt="" src="/ok.svg" width="300" height="100" style="scale: 0.9" onload="this.style.scale = 1"><p>Text</p>')), '--json'));
  assert.deepEqual(at(scaled, '#grows'), [], 'a scale on load is not a change of box');

  const swap = site(doc('<img id="swap" alt="" src="/ok.svg" width="300" height="100"><script>addEventListener("load", function () { document.getElementById("swap").src = "/other.svg"; });</script>'));
  const resourced = parse(await served((request, response) => (request.url === '/other.svg' ? response.writeHead(200, { 'content-type': 'image/svg+xml' }).end(svg) : swap(request, response)), '--json'));
  assert.ok(resourced.skipped.some((item) => item.check === 'image-size'), 'the same element with another source is not the image that was measured');
  assert.ok(resourced.notes.some((note) => /^1 image could not be measured/.test(note)));

  const lifted = parse(await served(site(doc('<div style="position: relative; height: 120px"><img id="floating" alt="" src="/ok.svg" style="position: absolute"></div><img alt="" src="/ok.svg" width="300" height="100">')), '--json'));
  assert.ok(lifted.notes.some((note) => /1 image positioned absolute or fixed/.test(note)), 'an image out of the flow is named as not measured');

  const cloned = parse(await served(site(doc('<div id="slot"><img alt="" src="/ok.svg" width="300" height="100"></div><script>addEventListener("load", function () { var old = document.querySelector("#slot img"); old.replaceWith(old.cloneNode(true)); });</script>')), '--json'));
  assert.ok(cloned.skipped.some((item) => item.check === 'image-size'), 'a clone is not mistaken for the image that was measured');

  const revealed = parse(await served(site(doc('<div id="box" style="display: none"><img id="inside" alt="" src="/ok.svg" width="300" height="100"></div><p>Text</p><script>addEventListener("load", function () { document.getElementById("box").style.display = "block"; });</script>')), '--json'));
  assert.deepEqual(at(revealed, '#inside'), [], 'an image revealed during load is not blamed for the size of its hidden box');
  assert.ok(revealed.notes.some((note) => /hidden at first/.test(note)));

  const added = parse(await served(site(doc('<img id="stable" alt="" src="/ok.svg" width="300" height="100"><div id="more"></div><script>addEventListener("load", function () { document.getElementById("more").innerHTML = "<img alt=\\"\\" src=\\"/ok.svg\\">"; });</script>')), '--json'));
  assert.ok(added.unflagged.includes('image-size'), 'the stable image was measured');
  assert.ok(added.notes.some((note) => /^1 image could not be measured/.test(note)), 'and the one added during load is reported as not measured');
});

test('layout shift caused by the audit scrolling the page is not counted', async () => {
  // First prove the fixture really shifts once something scrolls it.
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const view = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await view.addInitScript(() => {
      window.__sum = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) window.__sum += entry.value;
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await view.goto(pathToFileURL(path.join(fixtures, 'scroll-shift.html')).href);
    await view.waitForTimeout(300);
    assert.equal(await view.evaluate(() => window.__sum), 0, 'nothing shifts before a scroll');
    await view.evaluate(() => document.querySelector('button').scrollIntoView());
    await view.waitForSelector('#late');
    await view.waitForTimeout(300);
    assert.ok((await view.evaluate(() => window.__sum)) > 0.02, 'scrolling makes it shift');
  } finally {
    await browser.close();
  }
  const result = report('test/fixtures/scroll-shift.html');
  assert.ok(result.clean.includes('layout-shift'), 'and the audit, which scrolls to the button, does not count that');
});

test('named elements that shadow the document do not stop the audit', () => {
  const result = report('test/fixtures/doc-names.html');
  assert.equal(result.failed, 1);
  assert.match(of(result, 'form-submit', 'fail')[0].message, /2 single line fields/);
  assert.ok(result.unflagged.includes('image-size'), 'the named images were measured');
});

test('the script can be imported without running, even from standard input', () => {
  const run = spawnSync(process.execPath, ['--input-type=module', '-'], { cwd: root, encoding: 'utf8', input: `import('${pathToFileURL(script).href}').then((m) => console.log(m.DEFINITE.join(',')));` });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), 'layout-shift,overflow-x,form-submit,lang');
});

test('a missing lang is a failure of its own', async () => {
  const run = await served(page('<!doctype html><html><head><title>L</title><meta property="og:title" content="T"><meta property="og:type" content="website"><meta property="og:url" content="https://example.com/"><meta property="og:image" content="https://example.com/c.png"><meta property="og:description" content="D"></head><body><p>Text</p></body></html>'), '--json');
  assert.equal(run.code, 1);
  const result = JSON.parse(run.out);
  assert.deepEqual(result.findings.map((item) => `${item.level} ${item.check}`), ['fail lang']);
});

test('sideways overflow that the page clips is a warning, not a scroll', () => {
  assert.deepEqual(of(report('test/fixtures/overflow-root.html'), 'overflow-x'), [], 'with containment on html the browser reports no sideways scroll, and the audit follows the browser');
  const boxed = audit(path.join(root, 'test/fixtures/overflow-container.html'));
  assert.equal(boxed.code, 1, 'a size container on body keeps its overflow from the viewport too, and the run fails');
  assert.match(boxed.out, /^FAIL  overflow-x/m);
  const contained = report('test/fixtures/overflow-contain.html');
  assert.equal(of(contained, 'overflow-x')[0].level, 'fail', 'a body with containment does not hand its overflow to the viewport');

  const result = report('test/fixtures/overflow-hidden.html');
  assert.equal(of(result, 'overflow-x')[0].level, 'flag');
  assert.match(of(result, 'overflow-x')[0].message, /wider than the viewport and clipped/);
});

test('totals count every finding, and only the text output is shortened', () => {
  const result = report('test/fixtures/many.html');
  assert.equal(firmCount(result), 20);
  assert.equal(of(result, 'hit-area', 'flag').length, 20);
  assert.equal(result.flagged, 20);
  assert.equal(result.failed, 0);
  const text = audit(path.join(root, 'test/fixtures/many.html'));
  assert.equal(text.code, 0, 'flags alone do not fail the run');
  assert.equal((text.out.match(/^flag/gm) || []).length, 8);
  assert.match(text.out, /and 12 more hit-area flags/);
  assert.match(text.out, /^0 failed, 20 flagged$/m);
  assert.match(text.out, /^nothing flagged, which is not a pass: /m);
  assert.match(text.out, /^A FAIL is a fact\. A flag is a measurement that can be wrong: confirm it on screen or in the page source/m, 'every report carries the legend');
  assert.equal(audit(path.join(root, 'test/fixtures/many.html'), '--strict').code, 1, 'unless --strict asks for it');
});

test('the probes keep their data out of reach of the page', async () => {
  // A page that uses the same names for its own things, and tampers with whatever it can read.
  const meddling = `<!doctype html><html lang="en"><head><title>M</title></head><body><p>Text</p><script>
    window.__shifts = [{ time: 1, value: 5 }]; window.__moves = { not: 'an array' }; window.__lastMileImages = 7;
    for (const name of Object.getOwnPropertyNames(window)) {
      if (!name.startsWith('__lastMile') || typeof window[name] !== 'function') continue;
      for (const record of window[name]() || []) if (record && typeof record === 'object') record.value = 9;
    }</script></body></html>`;
  const result = parse(await served(page(meddling), '--json'));
  assert.ok(result.clean.includes('layout-shift'), 'records handed to the page are copies');
  assert.ok(result.unflagged.includes('reduced-motion'), 'and a page variable named like the old probe changes nothing');
});

test('layout shift uses the largest burst, not the sum', () => {
  assert.equal(largestShiftWindow([]), 0);
  assert.equal(largestShiftWindow([{ time: 100, value: 0.06 }, { time: 2000, value: 0.06 }]), 0.06);
  assert.equal(largestShiftWindow([{ time: 100, value: 0.06 }, { time: 600, value: 0.06 }]), 0.12);
  const long = [0, 900, 1800, 2700, 3600, 4500, 5400].map((time) => ({ time, value: 0.01 }));
  assert.ok(Math.abs(largestShiftWindow(long) - 0.06) < 1e-9, 'a burst is cut at five seconds');
});

test('an error page is not audited, on the first load or a later one', async () => {
  const missing = await served((request, response) => {
    response.writeHead(404, { 'content-type': 'text/html' });
    response.end('<!doctype html><html lang="en"><title>Not found</title><p>Not found</p></html>');
  });
  assert.equal(missing.code, 2);
  assert.match(missing.err, /answered with 404/);

  let loads = 0;
  const flaky = await served((request, response) => {
    loads += 1;
    response.writeHead(loads === 1 ? 200 : 503, { 'content-type': 'text/html' });
    response.end('<!doctype html><html lang="en"><title>Flaky</title><p>Flaky</p></html>');
  });
  assert.equal(flaky.code, 2);
  assert.match(flaky.err, /answered with 503/);

  const moved = await served((request, response) => {
    if (request.url === '/') {
      response.writeHead(200, { 'content-type': 'text/html' });
      return response.end('<!doctype html><html lang="en"><title>Moving</title><p>Moving</p><script>setTimeout(function () { location.href = "/gone"; }, 300);</script></html>');
    }
    response.writeHead(404, { 'content-type': 'text/html' });
    response.end('<!doctype html><html lang="en"><title>Gone</title><p>Gone</p></html>');
  });
  assert.equal(moved.code, 2, 'a page that sends itself to an error page while settling is not audited');
  assert.match(moved.err, /answered with 404/);

  let visits = 0;
  const third = await served((request, response) => {
    if (request.url !== '/') {
      response.writeHead(404, { 'content-type': 'text/html' });
      return response.end('<!doctype html><html lang="en"><title>Gone</title><p>Gone</p></html>');
    }
    visits += 1;
    const jump = visits === 3 ? '<script>addEventListener("DOMContentLoaded", function () { setTimeout(function () { location.href = "/gone"; }, 700); });</script>' : '';
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(`<!doctype html><html lang="en"><title>Third</title><p>Third</p>${jump}</html>`);
  });
  assert.equal(third.code, 2, 'the same holds on the load that measures images');
  assert.match(third.err, /answered with 404/);

  let count = 0;
  const wander = await served((request, response) => {
    if (request.url === '/') count += 1;
    if (request.url === '/' && count === 2) return response.writeHead(302, { location: '/other' }).end();
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(`<!doctype html><html lang="en"><title>${request.url}</title><p>${request.url}</p></html>`);
  }, '--json');
  const wandered = parse(wander);
  assert.ok(wandered.skipped.some((item) => item.check === 'reduced-motion' && /another page/.test(item.reason)), 'a load that ends on another page adds nothing to this report');

  let turns = 0;
  const routed = parse(await served((request, response) => {
    turns += 1;
    const hop = turns === 2 ? '<script>location.hash = "#/login";</script>' : '';
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(`<!doctype html><html lang="en"><title>Routes</title><p>Routes</p>${hop}</html>`);
  }, '--json'));
  assert.ok(routed.skipped.some((item) => item.check === 'reduced-motion' && /another page/.test(item.reason)), 'another hash route is another page');
});

test('bad input exits with 2 and says why', () => {
  assert.equal(audit().code, 2);
  const missing = audit('no-such-file.html');
  assert.equal(missing.code, 2);
  assert.match(missing.err, /Not a URL or a file/);
  assert.equal(audit('--nope', '--help').code, 2, 'an unknown option is an error even next to --help');
  const short = audit('-x', '--help');
  assert.equal(short.code, 2, 'and so is an unknown short one');
  assert.match(short.err, /Unknown option: -x/);
  assert.equal(audit('--help').code, 0);
  const flag = audit(path.join(root, 'examples/after.html'), '--nope');
  assert.equal(flag.code, 2);
  assert.match(flag.err, /Unknown option: --nope/);
});

test('-- ends option parsing and --timeout validates its value', () => {
  const sep = parse(audit('--json', '--', path.join(root, 'examples/after.html')));
  assert.equal(sep.code, 0);
  assert.deepEqual(sep.findings, []);

  const dashTarget = audit('--', '-not-an-option.html');
  assert.equal(dashTarget.code, 2);
  assert.match(dashTarget.err, /Not a URL or a file: -not-an-option\.html/, 'an argument after -- starting with - is treated as a target, not an option');

  const badTimeout = audit('--timeout', '0', path.join(root, 'examples/after.html'));
  assert.equal(badTimeout.code, 2);
  assert.match(badTimeout.err, /Invalid --timeout value/);

  const missingTimeout = audit('--timeout');
  assert.equal(missingTimeout.code, 2);
  assert.match(missingTimeout.err, /Invalid --timeout value/);

  const okTimeout = parse(audit('--json', '--timeout', '15000', path.join(root, 'examples/after.html')));
  assert.equal(okTimeout.code, 0);
});
