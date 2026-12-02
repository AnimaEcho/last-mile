// Draws the README image: four findings from the audit, each as a close crop of the broken
// example (top row) and of the fixed one (bottom row), with one caption per crop.
// Every number in a caption is read from the page while this script runs.
// node tools/readme-image.mjs
import { chromium } from 'playwright';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, 'skills/last-mile/references/refs/audit.png');
const file = (name) => path.join(root, 'examples', name);
const audit = (name) => spawnSync(process.execPath, [path.join(root, 'skills/last-mile/scripts/audit.mjs'), file(name), '--json'], { encoding: 'utf8' });

const broken = audit('before.html');
if (broken.status !== 1) throw new Error(`The audit of the broken example did not run as expected: ${broken.stderr}`);
const fixed = audit('after.html');
if (fixed.status !== 0) throw new Error(`The fixed example no longer passes the audit: ${fixed.stdout}`);
const report = JSON.parse(broken.stdout);
for (const check of ['layout-shift', 'hit-area', 'nested-radius', 'form-submit']) {
  if (!report.findings.some((item) => item.check === check)) throw new Error(`The audit no longer reports ${check} on the broken example`);
}

const TILE = 290; // one crop on the sheet, in CSS pixels, drawn at twice that
const GUTTER = 40;
const HEAD = 48;
const CAPTION = 44;
const RED = '#ff4d3d';
const GREEN = '#3ddc84';
const INK = '#eeece6';

// Runs in the page. Every size is multiplied by k, so marks look the same on the sheet whatever the zoom.
function kit(k, color) {
  const layer = document.createElement('div');
  layer.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;z-index:99;pointer-events:none';
  document.body.appendChild(layer);
  const put = (css, text) => {
    const el = document.createElement('div');
    el.style.cssText = `position:absolute;box-sizing:border-box;${css}`;
    if (text) el.textContent = text;
    layer.appendChild(el);
    return el;
  };
  return {
    rect(el) {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
    },
    box(r, { radius = 4 * k, dashed = false, pad = 0, tone = color } = {}) {
      return put(`left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px;border:${1.5 * k}px ${dashed ? 'dashed' : 'solid'} ${tone};border-radius:${radius}px`);
    },
    tag(text, x, y, { anchor = 'tl', tone = color } = {}) {
      const move = { tl: '0 0', bl: '0 -100%', tr: '-100% 0', lc: '0 -50%', rc: '-100% -50%' }[anchor];
      return put(`left:${x}px;top:${y}px;translate:${move};white-space:nowrap;font:500 ${13 * k}px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:#0e0e0d;background:${tone};padding:${5 * k}px ${7 * k}px;border-radius:${4 * k}px`, text);
    },
    arrow(x, top, bottom) {
      put(`left:${x - 0.75 * k}px;top:${top}px;width:${1.5 * k}px;height:${bottom - top}px;background:${color}`);
      put(`left:${x - 4 * k}px;top:${bottom - 8.5 * k}px;width:${8 * k}px;height:${8 * k}px;border-right:${1.5 * k}px solid ${color};border-bottom:${1.5 * k}px solid ${color};rotate:45deg`);
    },
    guide(left, right, y) {
      put(`left:${left}px;top:${y - 0.5 * k}px;width:${right - left}px;height:${k}px;background:${color}`);
    },
    key(text, x, y) {
      return put(`left:${x}px;top:${y}px;translate:-100% -50%;white-space:nowrap;font:500 ${13 * k}px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:${color};background:#0e0e0d;border:${1.5 * k}px solid ${color};border-bottom-width:${3.5 * k}px;padding:${6 * k}px ${9 * k}px;border-radius:${6 * k}px`, text);
    },
  };
}

// Each draw runs in the page, marks it, and returns where to crop and the caption for that crop.
const tiles = [
  {
    title: 'Layout shift',
    check: 'layout-shift',
    size: 560,
    draw: ({ k, color, isFixed }) => {
      const draw = window.kit(k, color);
      const heading = document.querySelector('main h1');
      const range = document.createRange();
      range.selectNodeContents(heading);
      const now = draw.rect(range);
      const moved = Math.round(heading.getBoundingClientRect().top - window.__title.top);
      const banner = draw.rect(document.querySelector('.banner'));
      draw.box(now, { pad: 4 * k });
      if (moved) {
        const was = { ...now, top: now.top - moved, bottom: now.bottom - moved };
        draw.box(was, { dashed: true, pad: 2 * k }).style.borderBottom = '0';
        const x = banner.left + banner.width * 0.47;
        draw.guide(was.right + 2 * k, x + 8 * k, was.top);
        draw.guide(now.right + 4 * k, x + 8 * k, now.top);
        draw.arrow(x, was.top, now.top);
        draw.tag(`${moved}px`, x - 12 * k, (was.top + now.top) / 2, { anchor: 'rc' });
      } else {
        draw.tag('0px', now.right + 14 * k, now.top + now.height / 2, { anchor: 'lc' });
      }
      return { x: banner.left - 24, y: 60, caption: moved ? `Heading pushed down ${moved}px` : `Heading stays put, ${moved}px` };
    },
  },
  {
    title: 'Hit targets',
    check: 'hit-area',
    size: 100,
    draw: ({ k, color, isFixed }) => {
      const draw = window.kit(k, color);
      // The two controls are shown alone: the nav links next to them are hidden for this crop.
      for (const link of document.querySelectorAll('header a')) link.style.visibility = 'hidden';
      const buttons = [document.querySelector('.help'), document.querySelector('.close')];
      const areas = buttons.map((el) => {
        const b = draw.rect(el);
        const before = getComputedStyle(el, '::before');
        const w = before.content === 'none' ? b.width : parseFloat(before.width);
        const h = before.content === 'none' ? b.height : parseFloat(before.height);
        return { left: b.left + b.width / 2 - w / 2, top: b.top + b.height / 2 - h / 2, width: w, height: h, right: b.left + b.width / 2 + w / 2 };
      });
      areas.forEach((area) => draw.box(area, { dashed: isFixed, radius: 3 * k }));
      const gap = Math.round(areas[1].left - areas[0].right);
      const size = `${Math.round(areas[0].width)}×${Math.round(areas[0].height)}`;
      return { x: (areas[0].left + areas[1].right) / 2 - 50, y: 0, caption: isFixed ? `${size} hit areas, ${gap}px gap` : `${size} targets, ${gap}px gap` };
    },
  },
  {
    title: 'Nested corners',
    check: 'nested-radius',
    size: 70,
    draw: ({ k, color, isFixed }) => {
      const draw = window.kit(k, color);
      const card = document.querySelector('.card');
      const plan = document.querySelector('.plan');
      const outer = getComputedStyle(card);
      const inner = parseFloat(getComputedStyle(plan).borderTopLeftRadius);
      const parts = [parseFloat(outer.borderTopLeftRadius), parseFloat(outer.borderTopWidth), parseFloat(outer.paddingTop)];
      const expected = Math.max(0, parts[0] - parts[1] - parts[2]);
      const crop = { x: draw.rect(card).left - 12, y: draw.rect(card).top - 12 };
      if (inner !== expected) draw.box(draw.rect(plan), { radius: expected, dashed: true, tone: '#eeece6' });
      draw.box(draw.rect(plan), { radius: inner });
      draw.tag(`actual ${inner}px`, crop.x + 36, crop.y + 40);
      if (inner !== expected) draw.tag(`expected ${expected}px`, crop.x + 36, crop.y + 40 + 28 * k, { tone: '#eeece6' });
      return { ...crop, caption: inner === expected ? `Inner ${inner}px = ${parts[0]} − ${parts[1]} − ${parts[2]}` : `Inner ${inner}px, should be ${expected}px` };
    },
  },
  {
    title: 'Enter to pay',
    check: 'form-submit',
    size: 320,
    viewport: 320,
    before: async (page) => {
      const fields = page.locator('form input');
      const count = await fields.count();
      await fields.nth(count - 2).fill('Ada Okafor');
      await fields.nth(count - 1).fill('ada@example.com');
      await fields.nth(count - 1).press('Enter');
      await fields.nth(count - 1).press('Enter');
      await page.waitForTimeout(900);
    },
    draw: ({ k, color, isFixed }) => {
      const draw = window.kit(k, color);
      const form = document.querySelector('form');
      const inputs = form.querySelectorAll('input');
      const email = draw.rect(inputs[inputs.length - 1]);
      draw.key('Enter ×2', email.right - 8 * k, email.top + email.height / 2);
      const sent = isFixed ? window.payments : window.__submits;
      const said = sent === 0 ? 'nothing sent' : sent === 1 ? 'one demo payment' : `${sent} demo payments`;
      return { x: 0, y: draw.rect(inputs[inputs.length - 1].closest('label')).top - 10, caption: `Enter ×2: ${said}` };
    },
  },
];

const browser = await chromium.launch();
const shots = [];
for (const isFixed of [false, true]) {
  for (const tile of tiles) {
    const scale = Math.min(8, Math.ceil((TILE * 4) / tile.size));
    const context = await browser.newContext({ viewport: { width: tile.viewport || report.viewport.width, height: 1800 }, deviceScaleFactor: scale });
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.__submits = 0;
      addEventListener('submit', () => { window.__submits += 1; }, true);
      document.addEventListener('DOMContentLoaded', () => {
        window.__title = { top: document.querySelector('main h1').getBoundingClientRect().top };
      });
    });
    await page.goto(pathToFileURL(file(isFixed ? 'after.html' : 'before.html')).href);
    await page.waitForFunction(() => document.querySelector('.banner')?.textContent);
    await page.waitForTimeout(400);
    if (tile.before) await tile.before(page);
    await page.addScriptTag({ content: `window.kit = ${kit.toString()}` });
    const crop = await page.evaluate(tile.draw, { k: tile.size / TILE, color: isFixed ? GREEN : RED, isFixed });
    const png = await page.screenshot({ clip: { x: crop.x, y: crop.y, width: tile.size, height: tile.size } });
    shots.push({ src: `data:image/png;base64,${png.toString('base64')}`, caption: crop.caption, color: isFixed ? GREEN : RED });
    await context.close();
  }
}

const cell = (shot) => `<figure><img src="${shot.src}"><figcaption style="color:${shot.color}">${shot.caption}</figcaption></figure>`;
const row = (label, color, list) => `<div class="side" style="color:${color}"><span>${label}</span></div>${list.map(cell).join('')}`;
const sheet = await browser.newPage({ viewport: { width: GUTTER + TILE * 4, height: HEAD + (TILE + CAPTION) * 2 }, deviceScaleFactor: 2 });
await sheet.setContent(`<!doctype html><style>
  body { margin: 0; display: grid; grid-template-columns: ${GUTTER}px repeat(4, ${TILE}px); background: #0e0e0d; color: ${INK}; font: 500 17px/1 ui-sans-serif, system-ui, sans-serif; }
  header { height: ${HEAD}px; display: flex; align-items: center; padding: 0 14px; border-left: 1px solid #eeece624; box-sizing: border-box; }
  .side { display: grid; place-items: center; border-top: 1px solid #eeece624; }
  .side span { rotate: -90deg; font-size: 15px; }
  figure { margin: 0; border-left: 1px solid #eeece624; border-top: 1px solid #eeece624; }
  img { display: block; width: ${TILE}px; height: ${TILE}px; }
  figcaption { height: ${CAPTION}px; display: flex; align-items: center; padding: 0 14px; box-sizing: border-box; border-top: 1px solid #eeece624; font: 500 16px/1 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
</style><div></div>${tiles.map((tile) => `<header>${tile.title}</header>`).join('')}${row('Before', RED, shots.slice(0, 4))}${row('After', GREEN, shots.slice(4))}`);
await sheet.waitForFunction(() => [...document.images].every((img) => img.complete));
await sheet.screenshot({ path: out });
await browser.close();
console.log(`${shots.map((shot) => `  ${shot.caption}`).join('\n')}\nSaved ${path.relative(root, out)}`);
