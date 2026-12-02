// Draws what the audit failed and flagged on the broken example and saves the README image.
// Every label is text the audit printed, at the same 1440 wide viewport.
// node tools/readme-image.mjs
import { chromium } from 'playwright';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const example = path.join(root, 'examples/before.html');
const run = spawnSync(process.execPath, [path.join(root, 'skills/last-mile/scripts/audit.mjs'), example, '--json'], { encoding: 'utf8' });
if (run.status !== 1) throw new Error(`The audit did not run as expected: ${run.stderr}`);
const report = JSON.parse(run.stdout);

const short = (message) => message.split(/ \(|, set |, so | and too close|\. Give|\. If |, as far|\. Set /)[0];
const side = { 'layout-shift': 'inside', 'image-size': 'inside', 'nested-radius': 'inside-bottom', 'form-submit': 'inside', 'anchor-offset': 'inside-middle' };
const drawn = ['layout-shift', 'image-size', 'hit-area', 'nested-radius', 'anchor-offset'];
const marks = report.findings
  .filter((item) => (drawn.includes(item.check) || (item.check === 'form-submit' && item.level === 'fail')) && (item.where !== 'page' || item.check === 'layout-shift'))
  .map((item) => ({
    selector: item.check === 'layout-shift' ? '.banner' : item.where,
    text: short(item.message),
    side: item.check === 'hit-area' ? (item.where.includes('help') ? 'below-right' : 'below-right-second') : side[item.check],
  }));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: report.viewport, deviceScaleFactor: 2 });
await page.goto(pathToFileURL(example).href);
await page.waitForSelector('.banner');
const height = await page.evaluate((list) => {
  const red = '#d92d20';
  for (const { selector, text, side } of list) {
    const box = document.querySelector(selector).getBoundingClientRect();
    const frame = document.createElement('div');
    frame.style.cssText = `position:absolute;left:${box.left + scrollX - 3}px;top:${box.top + scrollY - 3}px;width:${box.width + 6}px;height:${box.height + 6}px;border:1.5px solid ${red};border-radius:4px;pointer-events:none;z-index:9`;
    const tag = document.createElement('div');
    tag.textContent = text;
    tag.style.cssText = `position:absolute;white-space:nowrap;font:500 12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:#fff;background:${red};padding:5px 7px;border-radius:4px`;
    if (side === 'below-right') tag.style.cssText += ';right:-1.5px;top:calc(100% + 6px)';
    if (side === 'below-right-second') tag.style.cssText += ';right:-1.5px;top:calc(100% + 34px)';
    if (side === 'inside-middle') tag.style.cssText += ';right:8px;top:50%;translate:0 -50%';
    if (side === 'inside-bottom') tag.style.cssText += ';right:8px;bottom:8px';
    if (side === 'inside') tag.style.cssText += ';right:8px;top:8px';
    frame.appendChild(tag);
    document.body.appendChild(frame);
  }
  return document.querySelector('main').getBoundingClientRect().bottom + scrollY - 48;
}, marks);
await page.setViewportSize({ width: report.viewport.width, height: Math.ceil(height) });
await page.screenshot({ path: path.join(root, 'skills/last-mile/references/refs/audit.png'), clip: { x: 0, y: 0, width: report.viewport.width, height: Math.ceil(height) } });
await browser.close();
console.log(`${marks.length} labels:\n${marks.map((mark) => `  ${mark.text}`).join('\n')}`);
