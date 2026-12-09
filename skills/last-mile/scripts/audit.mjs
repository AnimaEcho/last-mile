#!/usr/bin/env node
// Measures a rendered page for the things that break in use.
// node audit.mjs [options] [--] <url or html file>
//
// Two kinds of result. A FAIL is a fact the browser reports or the HTML rules decide. A flag is a
// measurement that points at a likely problem and needs a look: geometry and paint are inferred,
// so a flag can be wrong and the absence of a flag is not a pass.
// Exit code 0 when nothing failed (flags alone still return 0, unless --strict),
// 1 when something failed, 2 when the audit could not run.
// The page is loaded three times: as it is, with reduced motion on, and with its images held back.

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const USAGE = `Usage: node audit.mjs [options] [--] <url or html file>

  --mobile        390px wide viewport, and the 44px touch target goal
  --dark          render with the dark color scheme
  --json          print every finding as JSON
  --strict        exit with 1 when anything is flagged, not only when something failed
  --timeout <ms>  navigation timeout in milliseconds (default: 30000)

A FAIL is a fact. A flag is a measurement that needs a look, and no flag is not a pass.
Exit code: 0 nothing failed, 1 something failed, 2 the audit could not run.`;

export const CHECKS = [
  'layout-shift',
  'overflow-x',
  'image-size',
  'hit-area',
  'nested-radius',
  'form-submit',
  'anchor-offset',
  'transition',
  'hover',
  'reduced-motion',
  'link-preview',
  'lang',
];

// Checks whose result is decided by the browser or by the HTML rules. The rest infer from geometry,
// paint and style, so they only ever flag.
export const DEFINITE = ['layout-shift', 'overflow-x', 'form-submit', 'lang'];

const SHOWN = 8;
const LEGEND = 'A FAIL is a fact. A flag is a measurement that can be wrong: confirm it on screen or in the page source. A check with nothing flagged has not been certified.';

// The largest burst of layout shift: shifts less than a second apart, in a window of five seconds at most.
export function largestShiftWindow(entries) {
  const sorted = [...entries].sort((a, b) => a.time - b.time);
  let best = 0;
  let current = 0;
  let start = -Infinity;
  let last = -Infinity;
  for (const entry of sorted) {
    if (entry.time - last < 1000 && entry.time - start < 5000) {
      current += entry.value;
    } else {
      current = entry.value;
      start = entry.time;
    }
    last = entry.time;
    best = Math.max(best, current);
  }
  return best;
}

// Judges the Open Graph tags found in the head of the HTML as it was sent.
// pairs is a list of [property, content] in document order, read by a real HTML parser. content is
// null when the tag has no content attribute. A property attribute can name several properties.
// The first value of a property is the one a preview uses. This check reads markup, so it flags.
export function judgePreview(pairs, isHttp) {
  const tags = {};
  const empty = new Set();
  const alias = (prop) => (prop === 'og:image:url' ? 'og:image' : prop);
  for (const [property, content] of pairs) {
    const value = content === null || content === undefined ? '' : String(content).trim();
    for (const token of String(property).trim().toLowerCase().split(/\s+/)) {
      if (!token.startsWith('og:')) continue;
      const prop = alias(token);
      if (prop in tags) continue;
      if (value) tags[prop] = value;
      else empty.add(prop);
    }
  }
  if (!isHttp && !Object.keys(tags).length && !empty.size) return { skipped: 'a local file with no og tags in its head', findings: [] };
  const findings = [];
  const add = (message) => findings.push({ check: 'link-preview', level: 'warn', where: 'page', message });
  const state = (prop) => (empty.has(prop) ? 'an' : 'no');
  const what = (prop) => (empty.has(prop) ? `${prop} with no content` : prop);
  for (const prop of ['og:title', 'og:type', 'og:url', 'og:image']) {
    if (!tags[prop]) add(`the head of the HTML as sent has ${state(prop)} ${what(prop)}, which the Open Graph protocol requires`);
  }
  if (!tags['og:description']) add(`the head of the HTML as sent has ${state('og:description')} ${what('og:description')}. The protocol does not require it, this skill asks for it`);
  for (const prop of ['og:url', 'og:image']) {
    if (!tags[prop]) continue;
    let ok = false;
    try {
      const parsed = new URL(tags[prop]);
      ok = /^https?:$/.test(parsed.protocol) && parsed.hostname.length > 0;
    } catch {
      ok = false;
    }
    if (!ok) add(`the first ${prop} is not an absolute http or https URL`);
  }
  return { skipped: null, findings };
}

// Runs in a blank page. DOMParser builds the document the way a browser would and runs no scripts.
function headTags(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // A named element can shadow doc.head, so the native getter is used.
  const head = Object.getOwnPropertyDescriptor(Document.prototype, 'head').get.call(doc);
  if (!head) return [];
  return [...Element.prototype.querySelectorAll.call(head, 'meta[property]')].map((meta) => [meta.getAttribute('property'), meta.getAttribute('content')]);
}

export function parseArgs(argv) {
  const flags = new Set();
  const rest = [];
  let timeout = 30000;
  let error = null;
  let positionalOnly = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (positionalOnly) {
      rest.push(arg);
      continue;
    }
    if (arg === '--') {
      positionalOnly = true;
      continue;
    }
    if (arg === '--timeout' || arg.startsWith('--timeout=')) {
      const raw = arg === '--timeout' ? argv[++i] : arg.slice('--timeout='.length);
      if (raw === undefined || !/^\d+$/.test(raw) || Number(raw) <= 0) {
        error = `Invalid --timeout value: ${raw === undefined ? '(missing)' : raw}. Pass a positive number of milliseconds`;
      } else {
        timeout = Number(raw);
      }
      continue;
    }
    if (arg.startsWith('--')) flags.add(arg.slice(2));
    else if (arg.startsWith('-') && arg.length > 1) flags.add(arg); // no short options exist, so this is reported as unknown
    else rest.push(arg);
  }
  const known = new Set(['mobile', 'dark', 'json', 'strict', 'help']);
  const unknown = [...flags].filter((flag) => !known.has(flag));
  return { flags, rest, unknown, timeout, error };
}

function loadPlaywright() {
  const bases = [path.join(process.cwd(), 'noop.js'), import.meta.url];
  for (const base of bases) {
    try {
      return createRequire(base)('playwright');
    } catch {
      // try the next place
    }
  }
  return null;
}

function resolveTarget(input) {
  if (/^https?:\/\//i.test(input)) return input;
  const file = path.resolve(input);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  return pathToFileURL(file).href;
}

// Runs inside the page. It has to be self contained.
function collect({ mobile }) {
  // An element with a name, like <form name="querySelectorAll"> or <img name="body">, shadows that
  // property of the document. So the document is only ever reached through its native members.
  const DOC = {
    get: (prop) => Object.getOwnPropertyDescriptor(Document.prototype, prop).get.call(document),
    set: (prop, value) => Object.getOwnPropertyDescriptor(Document.prototype, prop).set.call(document, value),
    all: (selector) => Document.prototype.querySelectorAll.call(document, selector),
    byId: (id) => Document.prototype.getElementById.call(document, id),
    at: (x, y) => Document.prototype.elementFromPoint.call(document, x, y),
    make: (tag) => Document.prototype.createElement.call(document, tag),
    range: () => Document.prototype.createRange.call(document),
  };
  const BODY = DOC.get('body');
  const ROOT = DOC.get('documentElement');
  const found = [];
  const skipped = [];
  const notes = [];
  const px = (value) => parseFloat(value) || 0;
  const round = (value) => Math.round(value * 10) / 10;
  const plain = (text) => typeof text === 'string' && /^[A-Za-z][\w-]*$/.test(text);

  // A form field named "id", "children" or "getBoundingClientRect" shadows that property on its
  // form, so the few properties read from arbitrary elements go through the native accessors.
  const getter = (proto, prop) => Object.getOwnPropertyDescriptor(proto, prop).get;
  const idOf = (el) => Element.prototype.getAttribute.call(el, 'id') || '';
  const classOf = (el) => (Element.prototype.getAttribute.call(el, 'class') || '').trim().split(/\s+/)[0];
  const tagOf = getter(Element.prototype, 'tagName');
  const childrenOf = getter(Element.prototype, 'children');
  const parentOf = getter(Node.prototype, 'parentElement');
  const rectOf = (el) => Element.prototype.getBoundingClientRect.call(el);
  const kidsOf = getter(Node.prototype, 'childNodes');
  const holds = (outer, inner) => Node.prototype.contains.call(outer, inner);

  function name(el) {
    if (el === ROOT) return 'html';
    if (plain(idOf(el))) return `#${idOf(el)}`;
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 3 && node !== ROOT) {
      if (node !== el && plain(idOf(node))) {
        parts.unshift(`#${idOf(node)}`);
        break;
      }
      let part = tagOf.call(node).toLowerCase();
      if (plain(classOf(node))) part += `.${classOf(node)}`;
      const parent = parentOf.call(node);
      if (parent) {
        const same = [...childrenOf.call(parent)].filter((child) => tagOf.call(child) === tagOf.call(node));
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(' > ');
  }

  function visible(el) {
    const rect = rectOf(el);
    if (rect.width === 0 || rect.height === 0) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    return typeof Element.prototype.checkVisibility === 'function' ? Element.prototype.checkVisibility.call(el, { checkOpacity: false, checkVisibilityCSS: true }) : true;
  }

  function add(check, level, el, message) {
    found.push({ check, level, where: el ? name(el) : 'page', message });
  }

  // The alpha of a computed color, in any format the browser serializes: rgba(r, g, b, a), or "/ a" in the newer ones.
  const alpha = (color) => {
    if (!color || color === 'transparent') return 0;
    const slash = color.match(/\/\s*([\d.]+)(%?)\s*\)/);
    if (slash) return parseFloat(slash[1]) / (slash[2] ? 100 : 1);
    const legacy = color.match(/^rgba\(([^)]*)\)$/);
    if (legacy) return parseFloat(legacy[1].split(',')[3]);
    return 1;
  };
  const solid = (color) => alpha(color) > 0;
  function paints(el, style) {
    if (/^(IMG|VIDEO|CANVAS|IFRAME|PICTURE)$/.test(tagOf.call(el))) return true;
    if (style.backgroundImage !== 'none' || style.boxShadow !== 'none') return true;
    if (solid(style.backgroundColor)) return true;
    return ['Top', 'Right', 'Bottom', 'Left'].some((side) => px(style[`border${side}Width`]) > 0 && solid(style[`border${side}Color`]));
  }

  // Opacity multiplies down the tree, so it is read as a product.
  const opacityOf = (el) => {
    let total = 1;
    for (let node = el; node && node.nodeType === 1; node = parentOf.call(node)) {
      const style = getComputedStyle(node);
      if (style.visibility === 'hidden') return 0;
      total *= parseFloat(style.opacity);
    }
    return total;
  };
  const faint = (el) => opacityOf(el) < 0.5;
  // A filter or a mask can hide anything, and neither can be read back.
  const veiled = (el) => {
    for (let node = el; node && node.nodeType === 1; node = parentOf.call(node)) {
      const style = getComputedStyle(node);
      if ((style.filter && style.filter !== 'none') || (style.maskImage && style.maskImage !== 'none') || (style.clipPath && style.clipPath !== 'none')) return true;
    }
    return false;
  };

  // Sideways overflow is read first, before any probe touches the page.
  // In quirks mode the browser can name no scrolling element. Then there is nothing certain to measure.
  const scroller = DOC.get('scrollingElement');
  const extra = scroller ? scroller.scrollWidth - scroller.clientWidth : 0;
  if (!scroller) skipped.push({ check: 'overflow-x', reason: 'the browser names no scrolling element for this page, as in quirks mode' });
  if (extra > 0) {
    // The viewport takes its overflow from html. Only when html leaves both axes visible does it
    // take body's, and not when html or body has containment.
    const rootStyle = getComputedStyle(ROOT);
    const bodyStyle = BODY ? getComputedStyle(BODY) : null;
    // contain, a size container and content-visibility all establish containment.
    const free = (style) => (!style.contain || style.contain === 'none') && (!style.containerType || style.containerType === 'normal') && (!style.contentVisibility || style.contentVisibility === 'visible');
    const fromBody = rootStyle.overflowX === 'visible' && rootStyle.overflowY === 'visible' && bodyStyle && bodyStyle.display !== 'none' && parentOf.call(BODY) === ROOT && free(rootStyle) && free(bodyStyle);
    const policy = fromBody ? bodyStyle.overflowX : rootStyle.overflowX;
    if (policy === 'hidden' || policy === 'clip') add('overflow-x', 'warn', null, `content is ${Math.round(extra)}px wider than the viewport and clipped, check that nothing is cut off`);
    else add('overflow-x', 'fail', null, `the page scrolls sideways by ${Math.round(extra)}px at this width`);
  }
  if (!(Element.prototype.getAttribute.call(ROOT, 'lang') || '').trim()) {
    add('lang', 'fail', null, 'no lang on <html>, which hyphenation, line breaking and screen readers depend on');
  }

  const startX = scrollX;
  const startY = scrollY;
  const instant = (el, block) => Element.prototype.scrollIntoView.call(el, { behavior: 'instant', block, inline: 'nearest' });

  // Every style rule that applies right now, with whether the media queries around it,
  // taken together, require a primary pointer that can hover.
  const rules = [];
  let unread = 0;
  function demands(text) {
    const parts = text.split(',').map((part) => part.trim().toLowerCase()).filter(Boolean);
    if (!parts.length) return { hover: false, fine: false };
    const has = (part, feature) => !/^not\b/.test(part) && !/\bor\b/.test(part) && !/not\s*\(/.test(part) && feature.test(part);
    return {
      hover: parts.every((part) => has(part, /\(\s*hover\s*:\s*hover\s*\)/)),
      fine: parts.every((part) => has(part, /\(\s*pointer\s*:\s*fine\s*\)/)),
    };
  }
  const both = (a, b) => ({ hover: a.hover || b.hover, fine: a.fine || b.fine });
  // A query about hover or pointer is followed even when this browser does not match it,
  // so a rule written for touch only, like (hover: none), is still seen.
  const follow = (text) => !text || /hover|pointer/i.test(text) || matchMedia(text).matches;
  function walkSheet(sheet, state) {
    try {
      walk(sheet.cssRules, state);
    } catch {
      unread += 1;
    }
  }
  function walk(list, state) {
    for (const rule of list) {
      if (rule.type === CSSRule.STYLE_RULE) {
        // @media (hover: hover) alone (as emitted by Tailwind v4) is sufficient touch-safe hover gating.
        rules.push({ rule, guarded: state.hover });
        if (rule.cssRules && rule.cssRules.length) walk(rule.cssRules, state);
      } else if (rule.type === CSSRule.MEDIA_RULE) {
        const text = rule.conditionText || rule.media.mediaText;
        const need = demands(text);
        if (follow(text)) walk(rule.cssRules, both(state, need));
      } else if (rule.type === CSSRule.SUPPORTS_RULE) {
        if (CSS.supports(rule.conditionText)) walk(rule.cssRules, state);
      } else if (rule.type === CSSRule.IMPORT_RULE) {
        const text = rule.media ? rule.media.mediaText : '';
        const need = demands(text);
        if (!rule.styleSheet) unread += 1;
        else if (follow(text)) walkSheet(rule.styleSheet, both(state, need));
      } else if (rule.cssRules) {
        walk(rule.cssRules, state);
      }
    }
  }
  for (const sheet of new Set([...DOC.get('styleSheets'), ...(DOC.get('adoptedStyleSheets') || [])])) {
    if (sheet.disabled) continue;
    const text = sheet.media ? sheet.media.mediaText : '';
    const need = demands(text);
    if (follow(text)) walkSheet(sheet, need);
  }

  // Controls that are too small to hit. They are found by element and role, so something that is
  // only clickable from script is not seen.
  const ACTIVE = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"], [role="slider"], [role="spinbutton"], [role="combobox"], [role="treeitem"]';
  // What a control shows when it has no box of its own: the label it is hidden behind, or, for
  // display: contents, the first thing it renders.
  const shown = (el) => [...(el.labels || [])].find(visible) || [...el.querySelectorAll('*')].find(visible) || null;
  const candidates = [...DOC.all(ACTIVE)].filter((el) => !el.matches(':disabled'));
  const controls = candidates.filter((el) => visible(el) || shown(el));
  // A display: contents control that renders only text has no box to measure.
  const boxless = candidates.filter((el) => !visible(el) && !shown(el) && getComputedStyle(el).display === 'contents' && el.textContent.trim()).length;
  const face = (el) => (visible(el) ? el : shown(el) || el);
  const base = (el) => rectOf(face(el));

  // A link inside running text, which WCAG exempts. Navigation and toolbars are never running text.
  function inSentence(el) {
    if (el.tagName !== 'A' || !visible(el) || getComputedStyle(el).display !== 'inline' || !parentOf.call(el)) return false;
    if (el.closest('nav, header, footer, menu, [role="navigation"], [role="toolbar"], [role="tablist"], [role="menubar"]')) return false;
    if (!el.closest('p, li, dd, td, blockquote, figcaption, label, summary')) return false;
    const copy = Node.prototype.cloneNode.call(parentOf.call(el), true);
    for (const other of Element.prototype.querySelectorAll.call(copy, 'a, button, input, select, textarea')) Element.prototype.remove.call(other);
    const text = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent').get.call(copy) || '';
    return (text.match(/[\p{L}\p{N}]/gu) || []).length >= 12;
  }
  // A hit belongs to the nearest thing with an action of its own. So a link inside a summary or
  // inside a label is the link's, and the rest of a label is its control's.
  function owns(el, node) {
    if (!node || node.nodeType !== 1) return false;
    const nearest = Element.prototype.closest.call(node, ACTIVE);
    if (holds(el, node)) return nearest === el || !nearest || !holds(el, nearest);
    for (const label of el.labels || []) {
      if (holds(label, node) && (!nearest || nearest === el || !holds(label, nearest))) return true;
    }
    return false;
  }
  // Corner radii are shared by hit-area (rounded/circular targets) and nested-radius.
  const CORNERS = [
    ['top left', 'borderTopLeftRadius', 'Left', 'Top'],
    ['top right', 'borderTopRightRadius', 'Right', 'Top'],
    ['bottom right', 'borderBottomRightRadius', 'Right', 'Bottom'],
    ['bottom left', 'borderBottomLeftRadius', 'Left', 'Bottom'],
  ];
  function radii(style, box) {
    const out = CORNERS.map(([, prop]) => {
      const parts = style[prop].split(' ');
      const read = (part, side) => (/^-?[\d.]+%$/.test(part) ? (parseFloat(part) / 100) * side : /^-?[\d.]+px$/.test(part) ? parseFloat(part) : NaN);
      return [read(parts[0], box.width), read(parts[1] || parts[0], box.height)];
    });
    // Radii that do not fit are scaled down together, as the browser does.
    const sums = [
      [out[0][0] + out[1][0], box.width],
      [out[3][0] + out[2][0], box.width],
      [out[0][1] + out[3][1], box.height],
      [out[1][1] + out[2][1], box.height],
    ];
    const factor = Math.min(1, ...sums.map(([total, side]) => (total > 0 ? side / total : 1)));
    const full = sums.some(([total, side]) => total >= side - 0.5);
    const known = out.every(([h, v]) => Number.isFinite(h) && Number.isFinite(v)); // false for calc() and the like
    return { corners: out.map(([h, v]) => [h * factor, v * factor]), full, known };
  }
  function roundedOf(style, box) {
    const info = radii(style, box);
    if (!info.known) return null;
    return info.corners.some(([h, v]) => h > 0.5 && v > 0.5) ? info.corners : null;
  }
  function inRoundedBox(box, x, y, pad = 0) {
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) return false;
    if (!box.r) return true;
    const [[tlH, tlV], [trH, trV], [brH, brV], [blH, blV]] = box.r;
    const check = (dx, dy, rx, ry) => {
      if (rx <= 0 || ry <= 0 || dx <= 0 || dy <= 0) return true;
      const ex = rx - pad;
      const ey = ry - pad;
      if (ex <= 0 || ey <= 0) return false;
      return (dx / ex) ** 2 + (dy / ey) ** 2 <= 1;
    };
    if (tlH > 0 && tlV > 0 && x < box.left + tlH && y < box.top + tlV) {
      return check(box.left + tlH - x, box.top + tlV - y, tlH, tlV);
    }
    if (trH > 0 && trV > 0 && x > box.right - trH && y < box.top + trV) {
      return check(x - (box.right - trH), box.top + trV - y, trH, trV);
    }
    if (brH > 0 && brV > 0 && x > box.right - brH && y > box.bottom - brV) {
      return check(x - (box.right - brH), y - (box.bottom - brV), brH, brV);
    }
    if (blH > 0 && blV > 0 && x < box.left + blH && y > box.bottom - blV) {
      return check(box.left + blH - x, y - (box.bottom - blV), blH, blV);
    }
    return true;
  }
  // The boxes that can activate a control: its own, its labels, and positioned pseudo elements.
  // A browser hit test is loose by up to a pixel at an edge, so every sample has to pass both
  // the hit test and this geometry.
  function zones(el) {
    const own = rectOf(el);
    const style = getComputedStyle(el);
    const out = [];
    if (visible(el)) out.push({ left: own.left, top: own.top, right: own.right, bottom: own.bottom, r: roundedOf(style, own) });
    for (const label of el.labels || []) {
      if (!visible(label)) continue;
      const lb = rectOf(label);
      out.push({ left: lb.left, top: lb.top, right: lb.right, bottom: lb.bottom, r: roundedOf(getComputedStyle(label), lb) });
    }
    // A child with no action of its own extends the control.
    const boxless = !visible(el);
    for (const child of [...el.querySelectorAll('*')].slice(0, 200)) {
      const owner = Element.prototype.closest.call(child, ACTIVE);
      if (owner && owner !== el && holds(el, owner)) continue;
      if (!visible(child)) continue;
      const box = rectOf(child);
      // With no box of its own, everything it renders is the control. Otherwise only what sticks out.
      if (boxless || box.left < own.left - 0.5 || box.top < own.top - 0.5 || box.right > own.right + 0.5 || box.bottom > own.bottom + 0.5) {
        out.push({ left: box.left, top: box.top, right: box.right, bottom: box.bottom, r: roundedOf(getComputedStyle(child), box) });
      }
    }
    if (style.position === 'static' || !visible(el)) return out;
    for (const pseudo of ['::before', '::after']) {
      const part = getComputedStyle(el, pseudo);
      if (part.content === 'none' || part.position !== 'absolute' || part.pointerEvents === 'none') continue;
      let width = px(part.width);
      let height = px(part.height);
      if (part.boxSizing !== 'border-box') {
        width += px(part.paddingLeft) + px(part.paddingRight) + px(part.borderLeftWidth) + px(part.borderRightWidth);
        height += px(part.paddingTop) + px(part.paddingBottom) + px(part.borderTopWidth) + px(part.borderBottomWidth);
      }
      if (!width || !height || part.left === 'auto' || part.top === 'auto') continue;
      const baseLeft = own.left + px(style.borderLeftWidth) + px(part.left) + px(part.marginLeft);
      const baseTop = own.top + px(style.borderTopWidth) + px(part.top) + px(part.marginTop);
      const originParts = (part.transformOrigin || '').split(/\s+/);
      const ox = originParts[0] ? px(originParts[0]) : width / 2;
      const oy = originParts[1] ? px(originParts[1]) : height / 2;
      let m = new DOMMatrix();
      if (part.translate && part.translate !== 'none') {
        const shift = part.translate.split(/\s+/);
        const amount = (text, side) => (text ? (text.endsWith('%') ? (parseFloat(text) / 100) * side : px(text)) : 0);
        m = m.translate(amount(shift[0], width), amount(shift[1], height));
      }
      const hasScale = part.scale && part.scale !== 'none';
      const hasTransform = part.transform && part.transform !== 'none';
      if (hasScale || hasTransform) {
        m = m.translate(ox, oy);
        if (hasScale) {
          const sc = part.scale.split(/\s+/).map((v) => parseFloat(v));
          const sx = Number.isFinite(sc[0]) ? sc[0] : 1;
          const sy = Number.isFinite(sc[1]) ? sc[1] : sx;
          m = m.scale(sx, sy);
        }
        if (hasTransform) {
          m = m.multiply(new DOMMatrixReadOnly(part.transform));
        }
        m = m.translate(-ox, -oy);
      }
      const pts = [[0, 0], [width, 0], [width, height], [0, height]].map(([x, y]) => {
        const p = m.transformPoint(new DOMPoint(x, y));
        return [baseLeft + p.x, baseTop + p.y];
      });
      const pLeft = Math.min(...pts.map((p) => p[0]));
      const pTop = Math.min(...pts.map((p) => p[1]));
      const pRight = Math.max(...pts.map((p) => p[0]));
      const pBottom = Math.max(...pts.map((p) => p[1]));
      if (pRight <= pLeft || pBottom <= pTop) continue;
      out.push({ left: pLeft, top: pTop, right: pRight, bottom: pBottom, r: roundedOf(part, { width: pRight - pLeft, height: pBottom - pTop }) });
    }
    return out;
  }
  const MAX_CONTROLS = 250;
  const MAX_HIT_TESTS = 50000;
  let hitTests = 0;
  const hits = (el, area, x, y) => {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
    if (!area.some((box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)) return false;
    hitTests += 1;
    return owns(el, DOC.at(x, y));
  };
  const unionBox = (boxes, fallback) =>
    boxes.length
      ? boxes.reduce((all, box) => ({ left: Math.min(all.left, box.left), top: Math.min(all.top, box.top), right: Math.max(all.right, box.right), bottom: Math.max(all.bottom, box.bottom) }))
      : fallback;
  // Does this square activate the control? Center, cardinal edges, corners, coarse 4px grid, and 1px centerlines.
  // Points strictly outside a zone's border-radius curve are treated as rounded-corner cutouts rather than coverage.
  function solidSquare(el, area, left, top, size) {
    const near = 0.25;
    const far = size - 0.25;
    // The whole square has to fit the geometry, to its exact corners, before any sampling.
    const fits = (x, y) => area.some((box) => x >= box.left - 0.01 && x <= box.right + 0.01 && y >= box.top - 0.01 && y <= box.bottom + 0.01);
    if (!fits(left, top) || !fits(left + size, top) || !fits(left, top + size) || !fits(left + size, top + size)) return false;
    const required = (x, y) => area.some((box) => inRoundedBox(box, x, y, 0.75));
    const check = (x, y) => !required(x, y) || hits(el, area, x, y);
    const midX = left + size / 2;
    const midY = top + size / 2;
    if (!hits(el, area, midX, midY)) return false;
    if (!check(midX, top + 0.5) || !check(midX, top + size - 0.5) || !check(left + 0.5, midY) || !check(left + size - 0.5, midY)) return false;
    if (!check(left + near, top + near) || !check(left + far, top + near) || !check(left + near, top + far) || !check(left + far, top + far)) return false;
    const stride = 4;
    const grid = [near, far];
    for (let step = stride; step < size; step += stride) grid.push(step);
    for (const x of grid) for (const y of grid) if (!check(left + x, top + y)) return false;
    for (let step = 1; step < size; step += 1) {
      if (!check(left + step, midY) || !check(midX, top + step)) return false;
    }
    return true;
  }
  // Looks for a square of this size that activates the control: around its center
  // first, then across its region, where a label or pseudo element may extend it.
  function reaches(el, size, own = base(el), area = zones(el), box = unionBox(area, own)) {
    if (box.right - box.left < size - 0.02 || box.bottom - box.top < size - 0.02) return null;
    const centered = { left: own.left + own.width / 2 - size / 2, top: own.top + own.height / 2 - size / 2 };
    if (solidSquare(el, area, centered.left, centered.top, size)) return centered;
    const minX = box.left;
    const maxX = box.right - size;
    const minY = box.top;
    const maxY = box.bottom - size;
    const stepX = Math.max(4, (maxX - minX) / 16);
    const stepY = Math.max(4, (maxY - minY) / 16);
    const xs = maxX > minX + 0.01 ? [minX, maxX] : [minX];
    const ys = maxY > minY + 0.01 ? [minY, maxY] : [minY];
    for (let x = minX + stepX; x < maxX; x += stepX) xs.push(x);
    for (let y = minY + stepY; y < maxY; y += stepY) ys.push(y);
    for (const left of xs) {
      for (const top of ys) {
        if (Math.abs(left - centered.left) < 0.01 && Math.abs(top - centered.top) < 0.01) continue;
        if (solidSquare(el, area, left, top, size)) return { left, top };
      }
    }
    return null;
  }
  // Can the control be hit anywhere at all, where it is now?
  function centerHit(el, area = zones(el), box = unionBox(area, rectOf(el))) {
    for (const fx of [0.5, 0.25, 0.75, 0.1, 0.9]) {
      for (const fy of [0.5, 0.25, 0.75]) {
        if (hits(el, area, box.left + (box.right - box.left) * fx, box.top + (box.bottom - box.top) * fy)) return true;
      }
    }
    return false;
  }
  // A browser control still at the size the browser gives it, which WCAG exempts. It is compared
  // with a fresh control of the same type that has every page style rolled back.
  function untouched(el) {
    if (el.tagName !== 'INPUT' || !/^(checkbox|radio|range|color|file)$/.test(el.type)) return false;
    if (!visible(el) || getComputedStyle(el).appearance !== 'auto') return false; // drawn by the page, not the browser
    const fresh = DOC.make('input');
    fresh.type = el.type;
    fresh.setAttribute('style', 'all: revert !important; position: absolute !important; visibility: hidden !important;');
    BODY.appendChild(fresh);
    const want = rectOf(fresh);
    fresh.remove();
    const own = rectOf(el);
    return Math.abs(own.width - want.width) <= 0.5 && Math.abs(own.height - want.height) <= 0.5;
  }
  const grown = (item, own = base(item.el)) => ({
    left: own.left - item.grow.left,
    top: own.top - item.grow.top,
    right: own.right + item.grow.right,
    bottom: own.bottom + item.grow.bottom,
  });
  // The box of the points that really activate a small control, which clipping can shrink or shift.
  function hitBox(el, box, area = zones(el)) {
    const step = Math.max(1, Math.ceil(Math.max(box.right - box.left, box.bottom - box.top) / 64));
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (let x = box.left + 0.5; x < box.right; x += step) {
      for (let y = box.top + 0.5; y < box.bottom; y += step) {
        if (!hits(el, area, x, y)) continue;
        left = Math.min(left, x - 0.5);
        top = Math.min(top, y - 0.5);
        right = Math.max(right, x + 0.5);
        bottom = Math.max(bottom, y + 0.5);
      }
    }
    if (!(right > left)) return null;
    // A hit test is loose by about a pixel at an edge, so only a real cut moves a side.
    const snap = (found, edge) => (Math.abs(found - edge) <= 1.5 ? edge : found);
    return { left: snap(left, box.left), top: snap(top, box.top), right: snap(right, box.right), bottom: snap(bottom, box.bottom) };
  }
  // The separate boxes that activate a neighbor, so the empty space between a control and its label is not counted.
  const parts = (item, area = zones(item.el), own = base(item.el)) => {
    const list = [...area];
    if (item.found) list.push({ left: own.left + item.found.left, top: own.top + item.found.top, right: own.left + item.found.left + item.found.size, bottom: own.top + item.found.top + item.found.size });
    return list;
  };
  // Does the 24px circle around this center reach that control? yes, no, or unsure when the
  // geometry says it is close but no hit could confirm it, as with a clipped or covered neighbor.
  function touches(other, cx, cy, area = zones(other.el), own = base(other.el)) {
    const el = other.el;
    let close = false;
    for (const part of parts(other, area, own)) {
      const nx = Math.min(Math.max(cx, part.left), part.right);
      const ny = Math.min(Math.max(cy, part.top), part.bottom);
      if (Math.hypot(nx - cx, ny - cy) >= 12) continue;
      close = true;
      // A point just inside the part, at the spot nearest to the center.
      const px1 = Math.min(Math.max(nx + Math.sign((part.left + part.right) / 2 - nx) * 0.5, part.left), part.right);
      const py1 = Math.min(Math.max(ny + Math.sign((part.top + part.bottom) / 2 - ny) * 0.5, part.top), part.bottom);
      if (Math.hypot(px1 - cx, py1 - cy) < 12 && hits(el, area, px1, py1)) return 'yes';
    }
    if (!close) return 'no';
    for (let dx = -11; dx <= 11; dx += 2) {
      for (let dy = -11; dy <= 11; dy += 2) {
        if (dx * dx + dy * dy < 144 && hits(el, area, cx + dx, cy + dy)) return 'yes';
      }
    }
    return 'unsure';
  }
  const measured = [];
  let unreachable = 0;
  let natives = 0;
  let capped = Math.max(0, controls.length - MAX_CONTROLS);
  const inspected = controls.slice(0, MAX_CONTROLS);
  for (let i = 0; i < inspected.length; i += 1) {
    if (hitTests >= MAX_HIT_TESTS) {
      capped += inspected.length - i;
      break;
    }
    const el = inspected[i];
    instant(face(el), 'center');
    const area = zones(el);
    const box = unionBox(area, rectOf(el));
    if (!centerHit(el, area, box)) {
      unreachable += 1;
      continue;
    }
    const own = base(el);
    const square24 = reaches(el, 24, own, area, box);
    const square44 = square24 ? reaches(el, 44, own, area, box) : null;
    const roomy = (size) => box.right - box.left >= size && box.bottom - box.top >= size;
    const best = square44 ? { ...square44, size: 44 } : square24 ? { ...square24, size: 24 } : null;
    // How far the target reaches past the control's own box: its labels and the square that was found.
    // For a target below 24px, the extent is what a hit test finds, so a clipped part does not count.
    const real = square24 ? box : hitBox(el, box, area) || box;
    const grow = {
      left: own.left - Math.min(real.left, best ? best.left : Infinity),
      top: own.top - Math.min(real.top, best ? best.top : Infinity),
      right: Math.max(real.right, best ? best.left + best.size : -Infinity) - own.right,
      bottom: Math.max(real.bottom, best ? best.top + best.size : -Infinity) - own.bottom,
    };
    const span = {
      left: own.left - Math.min(own.left, box.left, real.left, best ? best.left : Infinity),
      top: own.top - Math.min(own.top, box.top, real.top, best ? best.top : Infinity),
      right: Math.max(own.right, box.right, real.right, best ? best.left + best.size : -Infinity) - own.right,
      bottom: Math.max(own.bottom, box.bottom, real.bottom, best ? best.top + best.size : -Infinity) - own.bottom,
    };
    measured.push({
      el,
      size: `${round(own.width)}x${round(own.height)}`,
      state: square24 ? 'ok' : roomy(24) ? 'unsure' : 'small',
      touch: Boolean(square44),
      touchUnsure: !square44 && roomy(44),
      sentence: inSentence(el),
      native: untouched(el),
      grow,
      span,
      found: best ? { left: best.left - own.left, top: best.top - own.top, size: best.size } : null,
    });
  }
  let spacingCapped = 0;
  for (const item of measured) {
    if (item.sentence) continue; // exempt from both sizes, still a neighbor for the others
    if (item.state === 'unsure') {
      add('hit-area', 'warn', item.el, `a ${item.size} box, but no clear 24x24 area of it could be hit. It may be clipped or covered, check by hand`);
      continue;
    }
    if (item.state === 'ok') {
      if (mobile && !item.touch) {
        add('hit-area', 'warn', item.el, item.touchUnsure ? `a ${item.size} box, but no clear 44x44 area of it could be hit, check by hand` : `${item.size}, below the 44x44 touch goal`);
      }
      continue;
    }
    if (hitTests >= MAX_HIT_TESTS) {
      spacingCapped += 1;
      continue;
    }
    // WCAG 2.2: a smaller target passes when a 24px circle on it overlaps no other target
    // and no 24px circle on another undersized target. Compared in one scroll state.
    instant(face(item.el), 'center');
    const mine = grown(item);
    const x = (mine.left + mine.right) / 2;
    const y = (mine.top + mine.bottom) / 2;
    let neighbor = null;
    let doubt = null;
    for (const other of measured) {
      if (other === item) continue;
      // Bounding-box pre-filter before hit-testing neighbors.
      const ownOther = base(other.el);
      const margin = other.state === 'small' ? 24 : 12;
      if (
        ownOther.right + other.span.right < x - margin ||
        ownOther.left - other.span.left > x + margin ||
        ownOther.bottom + other.span.bottom < y - margin ||
        ownOther.top - other.span.top > y + margin
      ) {
        continue;
      }
      const otherArea = zones(other.el);
      const otherBox = unionBox(otherArea, ownOther);
      if (!centerHit(other.el, otherArea, otherBox)) continue; // nested controls with their own actions are compared too
      const box = grown(other, ownOther);
      const reach = touches(other, x, y, otherArea, ownOther);
      if (reach === 'unsure') doubt = other.el;
      const near = reach === 'yes';
      const both = other.state === 'small' && Math.hypot((box.left + box.right) / 2 - x, (box.top + box.bottom) / 2 - y) < 24;
      if (near || both) {
        neighbor = other.el;
        break;
      }
    }
    if (neighbor && item.native) {
      natives += 1;
      if (mobile) add('hit-area', 'warn', item.el, `${item.size}, below the 44x44 touch goal`);
    } else if (neighbor) {
      add('hit-area', 'fail', item.el, `${item.size}, below the 24x24 minimum and too close to ${name(neighbor)} for the spacing exception. Whether another WCAG exception applies is not judged here`);
    } else if (doubt) {
      add('hit-area', 'warn', item.el, `${item.size}, below the 24x24 minimum and possibly too close to ${name(doubt)}, which is partly clipped or covered. Check the spacing by hand`);
    } else if (mobile) {
      add('hit-area', 'warn', item.el, `${item.size}, below the 44x44 touch goal (it passes 24x24 only by its spacing)`);
    }
  }
  scrollTo(startX, startY);
  if (!measured.length) skipped.push({ check: 'hit-area', reason: 'no control could be measured' });
  notes.push('controls that are only clickable from script, with no role, are not found by the target check, and a scrollbar is not counted as a neighbor');
  if (boxless) notes.push(`${boxless} control${boxless > 1 ? 's' : ''} with display: contents and only text ${boxless > 1 ? 'have' : 'has'} no box and ${boxless > 1 ? 'were' : 'was'} not measured`);
  notes.push('the form check reads the structure the browser uses for Enter and never presses a key, so key handlers written by the page are not exercised');
  if (unreachable) notes.push(`${unreachable} control${unreachable > 1 ? 's were' : ' was'} covered or out of reach and not measured`);
  if (capped) notes.push(`${capped} additional control${capped > 1 ? 's were' : ' was'} not measured after reaching the hit-test cap`);
  if (spacingCapped) notes.push(`spacing was not checked for ${spacingCapped} small control${spacingCapped > 1 ? 's' : ''} after reaching the hit-test cap`);
  if (natives) notes.push(`${natives} small native input${natives > 1 ? 's' : ''} (checkbox, radio, range, color or file) at the size the browser gives ${natives > 1 ? 'them were' : 'it was'} treated as exempt from the 24x24 minimum. Other browser controls are not recognized, so judge that exception yourself`);
  const exempt = measured.filter((item) => item.sentence).length;
  if (exempt) notes.push(`${exempt} link${exempt > 1 ? 's' : ''} inside running text ${exempt > 1 ? 'were' : 'was'} treated as exempt from both target sizes, check by eye that ${exempt > 1 ? 'they are' : 'it is'}`);

  // Inner corners that do not follow the outer one.
  let nested = 0;
  let scaled = 0;
  // Any transform, on the box or above it, puts screen distances and local radii in different spaces.
  const warped = (el) => {
    for (let node = el; node && node.nodeType === 1; node = parentOf.call(node)) {
      const style = getComputedStyle(node);
      if ([style.transform, style.rotate, style.scale, style.translate].some((value) => value && value !== 'none')) return true;
      if (style.zoom && style.zoom !== '1' && style.zoom !== 'normal') return true;
    }
    return false;
  };
  let unread_radii = 0;
  let unreadable = 0;
  for (const el of Element.prototype.querySelectorAll.call(BODY, '*')) {
   try {
    const parent = parentOf.call(el);
    if (!parent || parent === BODY) continue;
    const parentStyle = getComputedStyle(parent);
    if (CORNERS.every(([, prop]) => /^0(px|%)?( 0(px|%)?)?$/.test(parentStyle[prop]))) continue;
    if (!visible(el) || !visible(parent)) continue;
    const style = getComputedStyle(el);
    if (!paints(el, style) || style.position === 'absolute' || style.position === 'fixed') continue;
    const box = rectOf(el);
    const outerBox = rectOf(parent);
    if (opacityOf(el) < 0.05) continue; // nothing to see
    if (warped(el)) {
      scaled += 1;
      continue; // radii are in local pixels, the boxes are not
    }
    const clips = parentStyle.overflowX !== 'visible' && parentStyle.overflowY !== 'visible';
    // Only a painted parent shows an outer corner. A see through one that clips just cuts the child to its curve.
    if (!paints(parent, parentStyle)) continue;
    const inner = radii(style, box);
    const outerRadii = radii(parentStyle, outerBox);
    if (!inner.known || !outerRadii.known) {
      unread_radii += 1;
      continue;
    }
    const half = Math.min(box.width, box.height) / 2;
    const outer = outerRadii.corners; // the rounded clip only exists when both axes clip
    let counted = false;
    const seenHere = [];
    for (let index = 0; index < CORNERS.length; index += 1) {
      const [label, , sideX, sideY] = CORNERS[index];
      const [outerH, outerV] = outer[index];
      if (outerH < 0.5 || outerV < 0.5) continue;
      const [ownH, ownV] = inner.corners[index];
      if (ownH >= half - 0.5 && ownV >= half - 0.5) continue; // this end is a pill or a circle, not a nested corner
      const borderX = px(parentStyle[`border${sideX}Width`]);
      const borderY = px(parentStyle[`border${sideY}Width`]);
      const gapX = (sideX === 'Left' ? box.left - outerBox.left : outerBox.right - box.right) - borderX;
      const gapY = (sideY === 'Top' ? box.top - outerBox.top : outerBox.bottom - box.bottom) - borderY;
      if (gapX < -0.5 || gapY < -0.5) continue;
      if (clips && gapX < 0.5 && gapY < 0.5 && ownH <= outerH - borderX + 0.5 && ownV <= outerV - borderY + 0.5) continue; // flush, and the parent's clip draws the curve
      if (gapX + borderX >= outerH || gapY + borderY >= outerV) continue; // far enough that the corners do not read as nested
      if (!counted) {
        nested += 1;
        counted = true;
      }
      const wantH = Math.max(0, outerH - borderX - gapX);
      const wantV = Math.max(0, outerV - borderY - gapY);
      if (Math.abs(ownH - wantH) <= 0.5 && Math.abs(ownV - wantV) <= 0.5) continue;
      const even = Math.abs(ownH - ownV) <= 0.5 && Math.abs(wantH - wantV) <= 0.5;
      const is = even ? `${round(ownH)}px` : `${round(ownH)}px by ${round(ownV)}px`;
      const want = even ? `${round(wantH)}px` : `${round(wantH)}px by ${round(wantV)}px`;
      const math = even ? ` (outer ${round(outerH)} minus border ${round(borderX)} minus gap ${round(gapX)})` : ', do the math per axis';
      const tail = `the concentric value is ${want}${math}`;
      // Each axis is right, an optical exception, or off.
      const axis = (own, wanted, outerR) => (Math.abs(own - wanted) <= 0.5 ? 'right' : wanted < outerR / 2 && own > wanted && own >= outerR / 2 - 0.5 && own < outerR ? 'optical' : 'off');
      const kinds = [axis(ownH, wantH, outerH), axis(ownV, wantV, outerV)];
      if (borderX >= 0.5 && Math.abs(ownH - (outerH - gapX)) <= 0.25 && Math.abs(ownV - (outerV - gapY)) <= 0.25) {
        seenHere.push({ level: 'fail', label, text: `corner is ${is} and leaves the border out, ${tail}` });
      } else if (Math.abs(ownH - outerH) <= 0.5 && Math.abs(ownV - outerV) <= 0.5) {
        seenHere.push({ level: 'fail', label, text: `corner is ${is} and copies the parent radius, ${tail}` });
      } else if (!kinds.includes('off')) {
        seenHere.push({ level: 'warn', label, text: `corner is ${is} where ${tail}. Fine only as the optical exception for large padding, so judge it by eye` });
      } else if (ownH < wantH || ownV < wantV) {
        seenHere.push({ level: 'fail', label, text: `corner is ${is} and too sharp, ${tail}` });
      } else {
        seenHere.push({ level: 'fail', label, text: `corner is ${is}, ${tail}` });
      }
    }
    // One finding per element: the most severe one, naming every corner at that level.
    const level = seenHere.some((item) => item.level === 'fail') ? 'fail' : 'warn';
    const worst = seenHere.filter((item) => item.level === level);
    if (worst.length) {
      const others = worst.slice(1).map((item) => item.label);
      add('nested-radius', level, el, `${worst[0].label} ${worst[0].text}${others.length ? `. Also off: ${others.join(', ')}` : ''}`);
    }
   } catch {
    unreadable += 1; // one odd element never stops the audit
   }
  }
  if (!nested) skipped.push({ check: 'nested-radius', reason: 'no painted box sits in the corner of a rounded parent' });
  if (unread_radii) notes.push(`${unread_radii} box${unread_radii > 1 ? 'es' : ''} with a radius the audit could not read as a length, like calc(), ${unread_radii > 1 ? 'were' : 'was'} left out of the corner check`);
  if (scaled) notes.push(`${scaled} box${scaled > 1 ? 'es' : ''} under a transform ${scaled > 1 ? 'were' : 'was'} left out of the corner check`);

  // Forms, by the browser's own rule for Enter. Key handlers written by the app are not exercised.
  const TEXT = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'date', 'month', 'week', 'time', 'datetime-local', 'number']);
  const isSubmit = (el) => (el.tagName === 'BUTTON' && el.type === 'submit') || (el.tagName === 'INPUT' && (el.type === 'submit' || el.type === 'image'));
  const submitters = [...DOC.all('button, input[type="submit"], input[type="image"]')].filter(isSubmit);
  let formItems = 0;
  // A field named "elements" shadows form.elements, so the native getter is used.
  const ownElements = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements').get;
  const modals = DOC.all('dialog:modal');
  const modal = modals.length === 1 ? modals[0] : null;
  // A field someone can actually focus: shown, enabled, not inert and not behind a modal dialog.
  const operable = (el) => visible(el) && !el.matches(':disabled') && !el.closest('[inert]') && (!modal || modal.contains(el));
  if (modals.length > 1) notes.push('more than one modal dialog is open, so which form can take input was not established');
  // An element named "forms" or "images" shadows that property of the document, so the native getter is used.
  const allForms = DOC.get('forms');
  for (const form of modals.length > 1 ? [] : allForms) {
   try {
    const blocking = [...ownElements.call(form)].filter((el) => el.tagName === 'INPUT' && TEXT.has(el.type));
    if (!blocking.some(operable)) continue; // nowhere to press Enter
    formItems += 1;
    const own = submitters.filter((el) => el.form === form);
    if (own.length) {
      if (own[0].matches(':disabled')) add('form-submit', 'warn', form, 'the default submit button is disabled, so HTML blocks implicit submission on Enter until it is enabled');
    } else if (blocking.length === 1) {
      add('form-submit', 'warn', form, 'one single line field and no submit button. Implicit submission on Enter is allowed by HTML here, though validation can still stop it. Give it an explicit submit button');
    } else {
      add('form-submit', 'fail', form, `no submit button and ${blocking.length} single line fields, so HTML's native implicit submission algorithm stops here`);
    }
   } catch {
    unreadable += 1;
   }
  }
  for (const input of modals.length > 1 ? [] : DOC.all('input')) {
    if (!TEXT.has(input.type) || input.form || !operable(input)) continue;
    formItems += 1;
    const role = input.getAttribute('role');
    if (input.type === 'search' || role === 'combobox' || role === 'searchbox') continue;
    add('form-submit', 'warn', input, 'not inside a form, check that Enter does what people expect');
  }
  if (!formItems) skipped.push({ check: 'form-submit', reason: modals.length > 1 ? 'more than one modal dialog is open' : 'no single line field to inspect' });

  // Links into this page that land under something sticky. Each one is scrolled to and measured.
  const stuck = [...Element.prototype.querySelectorAll.call(BODY, '*')].filter((el) => {
    const position = getComputedStyle(el).position;
    return position === 'sticky' || position === 'fixed';
  });
  if (mobile) notes.push('the --mobile run narrows the viewport and keeps a desktop pointer, so a layout behind (pointer: coarse) needs its own check');
  // Paint that is certain: a background color that is mostly opaque. A picture, a canvas or a
  // gradient may be see through, so those are left to the eye.
  const fills = (el) => alpha(getComputedStyle(el).backgroundColor) >= 0.5;
  const sticky = new Set(stuck);
  const here = location.href.split('#')[0];
  // Stacking is read with a hit test, so layers that ignore the pointer are made to take it for a moment.
  // A marker name that nothing on the page uses, so the probe changes nothing the page styles.
  let MARK = 'data-last-mile-probe';
  while (DOC.all(`[${MARK}]`).length) MARK += 'x';
  const marked = [];
  let force = null;
  try {
    force = new CSSStyleSheet();
    force.replaceSync(`[${MARK}], [${MARK}] * { pointer-events: auto !important; }`);
    DOC.set('adoptedStyleSheets', [...DOC.get('adoptedStyleSheets'), force]);
    for (const el of stuck) {
      Element.prototype.setAttribute.call(el, MARK, '');
      marked.push(el);
    }
  } catch {
    force = null;
  }
  const seen = new Set();
  let anchors = 0;
  // Scrolling to a target here does not make it the :target, so styles hung on :target cannot be measured.
  const targeted = rules.some(({ rule }) => /:target/.test(rule.selectorText || ''));
  for (const link of targeted ? [] : DOC.all('a[href]')) {
   try {
    if (!link.hash || link.hash.length < 2 || link.href.split('#')[0] !== here) continue;
    const raw = link.hash.slice(1);
    if (seen.has(raw)) continue;
    seen.add(raw);
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      // a literal percent sign, use the fragment as written
    }
    // The browser's own order: the fragment as written, then decoded, an id before a named anchor.
    const named = (text) => [...DOC.all('a[name]')].find((anchor) => anchor.getAttribute('name') === text);
    const target = DOC.byId(raw) || named(raw) || DOC.byId(decoded) || named(decoded);
    if (!target || !visible(target)) continue;
    anchors += 1;
    instant(target, 'start');
    const spot = rectOf(target);
    const y = spot.top + Math.min(4, spot.height / 2);
    if (y < 0 || y >= innerHeight) continue;
    let cover = 0;
    let unsure = false;
    const inset = Math.min(8, spot.width / 2);
    for (const x of [spot.left + inset, spot.left + spot.width / 2, spot.right - inset]) {
      if (x < 0 || x >= innerWidth) continue;
      const top = DOC.at(x, y);
      if (!top || holds(target, top) || holds(top, target)) continue; // the target is what shows here
      // The nearest sticky or fixed ancestor of what is in front that is not also around the target.
      let layer = null;
      for (let node = top; node; node = parentOf.call(node)) {
        if (sticky.has(node) && !holds(node, target)) {
          layer = node;
          break;
        }
      }
      if (!layer) continue;
      if (veiled(layer)) {
        unsure = true;
        continue;
      }
      // Something sticky is in front. Only a mostly opaque background color counts as certain paint.
      // Text, a picture, a gradient or anything behind a filter or a mask is a question for the eye.
      // Depth is the lowest edge of everything painted in front at this point, up to the layer itself.
      let bottom = null;
      for (let node = top; node; node = parentOf.call(node)) {
        const fill = fills(node) && !faint(node) && !veiled(node) ? rectOf(node).bottom : null;
        if (fill !== null) bottom = bottom === null ? fill : Math.max(bottom, fill);
        if (node === layer) break;
      }
      if (bottom !== null) cover = Math.max(cover, bottom - spot.top);
      else unsure = true;
    }
    if (cover > 1) add('anchor-offset', 'fail', target, `lands ${round(cover)}px under a sticky element, as far as its painted background reaches. Set scroll-margin-top or scroll-padding-top`);
    else if (unsure) add('anchor-offset', 'warn', target, 'lands under a sticky layer that may be see through, check by eye whether it is covered');
   } catch {
    unreadable += 1;
   }
  }
  try {
    if (force) DOC.set('adoptedStyleSheets', DOC.get('adoptedStyleSheets').filter((sheet) => sheet !== force));
  } finally {
    for (const el of marked) {
      try {
        Element.prototype.removeAttribute.call(el, MARK);
      } catch {
        // nothing more can be done for this one
      }
    }
  }
  scrollTo(startX, startY);
  if (targeted) skipped.push({ check: 'anchor-offset', reason: 'the page styles :target, which this check cannot switch on' });
  else if (!anchors) skipped.push({ check: 'anchor-offset', reason: seen.size ? 'no link into this page points at an element that exists and shows' : 'no link into this page' });

  // Transitions that catch everything or animate layout.
  // Declared transitions on properties that move the layout around them.
  const layout = /^(width|height|(min|max)-(width|height|block-size|inline-size)|block-size|inline-size|top|left|right|bottom|inset(-(block|inline))?(-(start|end))?|margin(-[a-z]+)*|padding(-[a-z]+)*|flex(-(basis|grow|shrink))?|grid-template(-(rows|columns|areas))?|grid-auto-(rows|columns)|gap|row-gap|column-gap|font-size|line-height|letter-spacing|word-spacing|aspect-ratio|border(-[a-z]+)*-width)$/;
  let transitions = 0;
  for (const el of [ROOT, BODY, ...Element.prototype.querySelectorAll.call(BODY, '*')]) {
   try {
    if (el !== ROOT && el !== BODY && !visible(el)) continue;
    for (const pseudo of [null, '::before', '::after']) {
      const style = getComputedStyle(el, pseudo);
      if (pseudo && style.content === 'none') continue;
      const props = style.transitionProperty.split(',').map((item) => item.trim());
      const times = style.transitionDuration.split(',').map((item) => parseFloat(item) || 0);
      const moving = props.filter((prop, index) => times[index % times.length] > 0);
      if (!moving.length) continue;
      transitions += 1;
      const on = pseudo ? ` on its ${pseudo}` : '';
      if (moving.includes('all')) add('transition', 'warn', el, `transition: all${on}, name the properties instead`);
      const heavy = moving.filter((prop) => layout.test(prop));
      if (!heavy.length) continue;
      const accordion = heavy.length === 1 && heavy[0] === 'height' && style.interpolateSize === 'allow-keywords';
      add('transition', 'warn', el, accordion ? `declares a transition on height${on}. Fine only if this is an accordion opening between 0 and auto, check that it is` : `declares a transition on ${heavy.join(', ')}${on}, prefer transform and opacity`);
    }
   } catch {
    unreadable += 1;
   }
  }
  if (!transitions) skipped.push({ check: 'transition', reason: 'nothing visible declares a transition' });

  // Hover styles that also fire on touch screens.
  // Ignores :not(:hover), attribute selectors containing :hover, and escaped colons.
  function hasHoverSelector(selector) {
    if (!selector || !/hover/i.test(selector)) return false;
    let quote = '';
    let bracket = 0;
    let parenDepth = 0;
    const notDepths = [];
    for (let i = 0; i < selector.length; i += 1) {
      const ch = selector[i];
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (quote) {
        if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === '[') {
        bracket += 1;
        continue;
      }
      if (ch === ']') {
        if (bracket > 0) bracket -= 1;
        continue;
      }
      if (bracket > 0) continue;
      if (ch === '(') {
        parenDepth += 1;
        continue;
      }
      if (ch === ')') {
        if (notDepths.length && notDepths[notDepths.length - 1] === parenDepth) notDepths.pop();
        if (parenDepth > 0) parenDepth -= 1;
        continue;
      }
      if (ch === ':' && selector[i - 1] !== ':') {
        const rest = selector.slice(i + 1);
        if (/^not\s*\(/i.test(rest)) {
          const open = rest.indexOf('(');
          parenDepth += 1;
          notDepths.push(parenDepth);
          i += open + 1;
          continue;
        }
        if (notDepths.length === 0 && /^hover(?![\w-])/i.test(rest)) {
          return true;
        }
      }
    }
    return false;
  }
  if (!rules.length) {
    skipped.push({ check: 'hover', reason: unread ? 'no stylesheet could be read' : 'no style rules' });
  } else {
    if (unread) notes.push(`${unread} stylesheet${unread > 1 ? 's' : ''} could not be read, so the hover check is partial`);
    const loose = rules.filter(({ rule, guarded }) => !guarded && hasHoverSelector(rule.selectorText || ''));
    if (loose.length) {
      const sample = loose.slice(0, 3).map(({ rule }) => rule.selectorText).join(', ');
      add('hover', 'warn', null, `${loose.length} hover rule${loose.length > 1 ? 's' : ''} outside @media (hover: hover), like ${sample}`);
    }
  }

  if (unreadable) notes.push(`${unreadable} element${unreadable > 1 ? 's' : ''} could not be read and ${unreadable > 1 ? 'were' : 'was'} left out`);
  const frames = DOC.all('iframe').length;
  const shadows = [...DOC.all('*')].filter((el) => el.shadowRoot).length;
  if (frames) notes.push(`${frames} iframe${frames > 1 ? 's were' : ' was'} not inspected`);
  if (shadows) notes.push(`${shadows} open shadow root${shadows > 1 ? 's were' : ' was'} not inspected, and closed ones cannot be counted`);

  return { found, skipped, notes };
}

// Runs inside the page while its image requests are held back, then again once they are released.
function imageBoxes({ stage, key }) {
  const plain = (text) => /^[A-Za-z][\w-]*$/.test(text);
  const first = (el) => (typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : '');
  function name(el) {
    if (el.id && plain(el.id)) return `#${el.id}`;
    const tag = Object.getOwnPropertyDescriptor(Element.prototype, 'tagName').get;
    const parent = Object.getOwnPropertyDescriptor(Node.prototype, 'parentElement').get.call(el);
    const up = parent ? `${tag.call(parent).toLowerCase()}${plain(first(parent)) ? `.${first(parent)}` : ''} > ` : '';
    return `${up}img${plain(first(el)) ? `.${first(el)}` : ''}`;
  }
  // Identity is kept by node in the page, so a clone or a swapped element is never mistaken for the original.
  if (stage === 'before') Object.defineProperty(window, key, { value: new WeakMap(), enumerable: false, configurable: true });
  const known = window[key] instanceof WeakMap ? window[key] : new WeakMap();
  const out = [];
  const allImages = Object.getOwnPropertyDescriptor(Document.prototype, 'images').get.call(document);
  [...allImages].forEach((img, index) => {
    if (stage === 'before') known.set(img, String(index));
    const key = known.has(img) ? known.get(img) : null;
    const style = getComputedStyle(img);
    const laidOut = typeof img.checkVisibility === 'function' ? img.checkVisibility() : style.display !== 'none';
    out.push({
      key,
      where: name(img),
      shown: laidOut && style.visibility !== 'hidden' && style.position !== 'absolute' && style.position !== 'fixed',
      lifted: laidOut && (style.position === 'absolute' || style.position === 'fixed'),
      loaded: img.complete && img.naturalWidth > 0,
      source: img.currentSrc || img.src || '',
      embedded: /^data:/i.test(img.currentSrc || img.src || ''),
      sized: (parseFloat(img.getAttribute('width')) > 0 && parseFloat(img.getAttribute('height')) > 0) || (style.aspectRatio && style.aspectRatio !== 'auto'),
      // Layout size, so a scale or a fade on load is not read as a change of box.
      width: img.offsetWidth,
      height: img.offsetHeight,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      around: img.parentElement ? img.parentElement.clientWidth : 0,
    });
  });
  return out;
}

// Installed before the page loads, with reduced motion already on.
function watchMotion(key) {
  // Samples and helpers live in this closure. The page only gets a reader under a name made up for this run.
  const moves = [];
  const seconds = (text) => Math.max(0, ...String(text).split(',').map((part) => (part.trim().endsWith('ms') ? parseFloat(part) / 1000 : parseFloat(part) || 0)));
  const label = (target, what) => {
    const cls = typeof target.className === 'string' ? target.className.trim().split(/\s+/)[0] : '';
    const tag = target.tagName.toLowerCase();
    return `${target.id ? `#${target.id}` : cls ? `${tag}.${cls}` : tag} (${what})`;
  };
  // Only the loading indicator itself is excused, not everything near one.
  const excused = (target) => Boolean(target.closest('[role="progressbar"], progress'));
  const note = (event, kind) => {
    const target = event.target;
    if (!target || target.nodeType !== 1 || excused(target)) return;
    // The browser's own animation objects know which declaration won, so their timing is used.
    let total = 0;
    try {
      const pseudo = event.pseudoElement || null;
      for (const animation of target.getAnimations({ subtree: true })) {
        const effect = animation.effect;
        if (!effect || effect.target !== target || (effect.pseudoElement || null) !== pseudo) continue;
        const same = kind === 'animation' ? animation.animationName === event.animationName : animation.transitionProperty === event.propertyName;
        if (same) total = Math.max(total, effect.getComputedTiming().activeDuration / 1000);
      }
    } catch {
      total = 0;
    }
    if (total === 0) {
      // No such object could be read: fall back to the longest declared duration, to err toward reporting.
      const style = getComputedStyle(target, event.pseudoElement || null);
      total = kind === 'animation' ? (style.animationIterationCount.includes('infinite') ? Infinity : seconds(style.animationDuration)) : seconds(style.transitionDuration);
    }
    if (!(total > 0.02)) return;
    moves.push(label(target, `${event.animationName || event.propertyName}${event.pseudoElement ? ` on ${event.pseudoElement}` : ''}`));
  };
  // Animations started from script fire no CSS event, so the call itself is noted.
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (keyframes, options) {
    const made = animate.apply(this, arguments); // if the browser rejects the call, nothing is noted
    try {
      if (made.effect.getComputedTiming().activeDuration > 20 && !excused(this)) moves.push(label(this, made.id || 'scripted animation'));
    } catch {
      // never let the audit break the page
    }
    return made;
  };
  // An animation built with new Animation() and played by hand goes through play().
  const play = Animation.prototype.play;
  Animation.prototype.play = function () {
    const result = play.apply(this, arguments);
    try {
      const target = this.effect && this.effect.target;
      const css = 'animationName' in this || 'transitionProperty' in this;
      if (target && !css && !excused(target) && this.effect.getComputedTiming().activeDuration > 20) {
        moves.push(label(target, this.id || 'scripted animation'));
      }
    } catch {
      // never let the audit break the page
    }
    return result;
  };
  EventTarget.prototype.addEventListener.call(document, 'animationstart', (event) => note(event, 'animation'), true);
  EventTarget.prototype.addEventListener.call(document, 'transitionrun', (event) => note(event, 'transition'), true);
  // Scripted animations still running at the end are read too, in case one was started some other way.
  const running = () => {
    const out = [];
    for (const animation of Document.prototype.getAnimations.call(document)) {
      if (animation.playState !== 'running' || 'animationName' in animation || 'transitionProperty' in animation) continue;
      const target = animation.effect && animation.effect.target;
      if (!target || excused(target)) continue;
      if (!(animation.effect.getComputedTiming().activeDuration > 20)) continue;
      out.push(label(target, animation.id || 'scripted animation'));
    }
    return out;
  };
  Object.defineProperty(window, key, { value: () => [...moves, ...running()], enumerable: false });
}



function watchShift(key) {
  // The samples live in a closure. The page only gets a reader under a name made up for this run,
  // so a page that keeps its own performance data cannot change them.
  let samples = [];
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) if (!entry.hadRecentInput) samples.push({ time: entry.startTime, value: entry.value });
    }).observe({ type: 'layout-shift', buffered: true });
  } catch {
    samples = null;
  }
  // Every read hands out new records, so nothing a reader does can change a sample.
  Object.defineProperty(window, key, { value: () => (samples ? samples.map((sample) => ({ time: sample.time, value: sample.value })) : null), enumerable: false });
}

class Unreachable extends Error {}

// A page can navigate itself. This keeps the last document the main frame was given, so the
// document that gets measured is the one whose status is checked.
function track(page) {
  const seen = { last: null, count: 0 };
  const onResponse = (response) => {
    const request = response.request();
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      seen.last = response;
      seen.count += 1;
    }
  };
  page.on('response', onResponse);
  seen.check = (first) => {
    const response = seen.last || first;
    if (response && response.status() >= 400) {
      throw new Unreachable(`The page answered with ${response.status()}, so there is nothing to audit: ${response.url()}`);
    }
    return response;
  };
  return seen;
}

async function load(page, url, timeout = 30000) {
  const seen = track(page);
  const first = await page.goto(url, { waitUntil: 'load', timeout });
  await page.waitForLoadState('networkidle', { timeout: Math.min(5000, timeout) }).catch(() => {});
  await page.waitForTimeout(1000);
  await page.waitForLoadState('load', { timeout: Math.min(15000, timeout) }).catch(() => {});
  return seen.check(first);
}

async function main() {
  const { flags, rest, unknown, timeout, error } = parseArgs(process.argv.slice(2));
  if (unknown.length) {
    console.error(`Unknown option: ${unknown[0].startsWith('-') ? unknown[0] : `--${unknown[0]}`}\n`);
    console.error(USAGE);
    return 2;
  }
  if (error) {
    console.error(`${error}\n`);
    console.error(USAGE);
    return 2;
  }
  if (flags.has('help')) {
    console.log(USAGE);
    return 0;
  }
  if (rest.length !== 1) {
    console.error(USAGE);
    return 2;
  }
  const url = resolveTarget(rest[0]);
  if (!url) {
    console.error(`Not a URL or a file: ${rest[0]}`);
    return 2;
  }
  const playwright = loadPlaywright();
  if (!playwright) {
    console.error('Playwright is missing. Install it in this project:\n  npm install -D playwright && npx playwright install chromium');
    return 2;
  }

  const mobile = flags.has('mobile');
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  // No touch emulation: with it the browser widens its hit test by about a pixel, and sizes are measured by hit test.
  const options = { viewport, deviceScaleFactor: mobile ? 2 : 1, colorScheme: flags.has('dark') ? 'dark' : 'light' };
  let browser;
  try {
    browser = await playwright.chromium.launch();
  } catch (error) {
    const reason = error.message.split('\n').find((line) => line.trim()) || String(error);
    console.error(`Chromium did not start: ${reason}`);
    if (/Executable doesn't exist/.test(error.message)) console.error('Run: npx playwright install chromium');
    return 2;
  }

  let findings;
  let skipped;
  let notes;
  let finalUrl = url;
  try {
    // First load: the page as it is.
    const context = await browser.newContext(options);
    const page = await context.newPage();
    const shiftKey = `__lastMile${Math.random().toString(36).slice(2)}`;
    await page.addInitScript(watchShift, shiftKey);
    const response = await load(page, url, timeout);
    finalUrl = page.url();
    // Read before anything scrolls, so the audit's own scrolling cannot add to it.
    const shifts = await page.evaluate((key) => (typeof window[key] === 'function' ? window[key]() : null), shiftKey);
    ({ found: findings, skipped, notes } = await page.evaluate(collect, { mobile }));
    if (shifts === null) {
      skipped.push({ check: 'layout-shift', reason: 'this browser does not report layout shifts' });
    } else {
      const shift = largestShiftWindow(shifts);
      const text = `layout shift ${shift.toFixed(4)} while loading (a sample of the load, not of later use)`;
      if (shift > 0.1) findings.push({ check: 'layout-shift', level: 'fail', where: 'page', message: `${text}, above 0.1`, score: shift });
      else if (shift > 0.02) findings.push({ check: 'layout-shift', level: 'warn', where: 'page', message: text, score: shift });
    }

    // The bytes are decoded with the encoding the browser settled on for this document.
    let html = null;
    try {
      const bytes = response ? await response.body() : fs.readFileSync(fileURLToPath(url));
      const charset = await page.evaluate(() => Object.getOwnPropertyDescriptor(Document.prototype, 'characterSet').get.call(document));
      // The browser's own encoding is tried first. Some responses arrive already converted to
      // UTF-8, so that is tried next. A decoding is accepted only if it reads as HTML.
      for (const name of [charset, 'utf-8']) {
        try {
          const text = new TextDecoder(name, { fatal: true }).decode(bytes);
          if (!text.includes('\0') && /<\s*(!doctype|html|head|meta|title|body)\b/i.test(text)) {
            html = text;
            break;
          }
        } catch {
          // not this encoding
        }
      }
    } catch {
      html = null;
    }
    if (html === null) {
      skipped.push({ check: 'link-preview', reason: 'the HTML as sent could not be read or decoded' });
    } else {
      const blank = await context.newPage();
      try {
        const preview = judgePreview(await blank.evaluate(headTags, html), /^https?:/i.test(finalUrl));
        if (preview.skipped) skipped.push({ check: 'link-preview', reason: preview.skipped });
        findings.push(...preview.findings);
      } finally {
        await blank.close().catch(() => {});
      }
    }
    await context.close();

    // Second load: reduced motion on from the start, so entrances are seen too.
    const calm = await browser.newContext({ ...options, reducedMotion: 'reduce' });
    const still = await calm.newPage();
    const motionKey = `__lastMile${Math.random().toString(36).slice(2)}`;
    await still.addInitScript(watchMotion, motionKey);
    await load(still, url, timeout);
    // A later load can end on another page. Its measurements then belong to that page, not this report.
    const same = (other) => other === finalUrl; // the fragment too, since it can be a route
    const elsewhere = (check, other) => {
      skipped.push({ check, reason: `that load ended on another page, ${other}` });
    };
    let moves = [];
    if (same(still.url())) {
      try {
        moves = await still.evaluate((key) => window[key](), motionKey);
      } catch {
        skipped.push({ check: 'reduced-motion', reason: 'the page did not leave the motion probe readable' });
      }
    }
    if (!same(still.url())) elsewhere('reduced-motion', still.url());
    if (moves.length) {
      const unique = [...new Set(moves)];
      findings.push({
        check: 'reduced-motion',
        level: 'warn',
        where: 'page',
        message: `animation activity was detected during the reduced motion load, under ${unique.length} label${unique.length > 1 ? 's' : ''}: ${unique.slice(0, 8).join(', ')}${unique.length > 8 ? `, and ${unique.length - 8} more in --json` : ''}. A loading spinner may keep moving. The audit leaves out anything that is, or sits inside, a progress element or an element with role="progressbar", and nothing else`,
        items: unique,
      });
    }
    await calm.close();
    notes.push('motion that starts on hover, press or opening something was not exercised, motion drawn with requestAnimationFrame or on a canvas is not seen, motion that lasts 20ms or less in total is ignored, and the transition check reads declared transitions only');

    // Third load: image requests are held back, so each box is measured while its picture is still pending.
    // If the page cannot be read during it, only this check is lost.
    const slow = await browser.newContext(options);
    const held = [];
    let waiting = null;
    try {
    waiting = await slow.newPage();
    await waiting.route('**/*', (route) => (route.request().resourceType() === 'image' ? held.push(route) : route.continue()));
    const visits = track(waiting);
    const opened = await waiting.goto(url, { waitUntil: 'domcontentloaded', timeout });
    await waiting.waitForTimeout(500);
    visits.check(opened);
    const imageKey = `__lastMile${Math.random().toString(36).slice(2)}`;
    const before = await waiting.evaluate(imageBoxes, { stage: 'before', key: imageKey });
    const documents = visits.count;
    const early = waiting.url();
    await waiting.unroute('**/*');
    const pending = held.splice(0);
    await Promise.all(pending.map((route) => route.continue().catch(() => {})));
    await waiting.waitForLoadState('load', { timeout: Math.min(15000, timeout) }).catch(() => {});
    await waiting.waitForLoadState('networkidle', { timeout: Math.min(5000, timeout) }).catch(() => {});
    await waiting.waitForTimeout(500);
    const later = await waiting.evaluate(imageBoxes, { stage: 'after', key: imageKey });
    visits.check(opened);
    const away = !same(early) || !same(waiting.url());
    const moved = away || visits.count !== documents;
    const after = new Map(later.filter((item) => item.key !== null).map((item) => [item.key, item]));
    let pairs = 0;
    let unmeasured = moved ? 0 : later.filter((item) => item.key === null && item.shown).length;
    let embedded = 0;
    const size = (box) => `${Math.round(box.width)}x${Math.round(box.height)}`;
    for (const was of moved ? [] : before) {
      if (!was.shown) {
        // Not laid out at the first sample, for example inside a hidden container: nothing to compare.
        if (after.has(was.key) && after.get(was.key).shown) unmeasured += 1;
        continue;
      }
      const now = after.get(was.key);
      if (was.loaded && was.embedded) embedded += 1;
      else if (!now || !now.shown || was.loaded || !now.loaded || (was.source && now.source !== was.source)) unmeasured += 1;
      else {
        pairs += 1;
        if (Math.abs(now.width - was.width) > 1 || Math.abs(now.height - was.height) > 1) {
          findings.push({
            check: 'image-size',
            level: 'fail',
            where: was.where,
            message: `is ${size(was)} while its picture loads and ${size(now)} once it has. If nothing around it resized it, its space is not reserved: give it accurate width and height attributes, or fix one dimension in the layout and let aspect-ratio set the other. In a picture whose box follows the chosen source, reserve that source's ratio. Where every source fills one reserved box, keep that box stable`,
          });
        }
      }
    }
    if (away) elsewhere('image-size', waiting.url());
    else if (moved) skipped.push({ check: 'image-size', reason: 'the page navigated while its images were being measured' });
    else if (!pairs) skipped.push({ check: 'image-size', reason: 'no image could be measured both while loading and once loaded' });
    if (unmeasured) notes.push(`${unmeasured} image${unmeasured > 1 ? 's' : ''} could not be measured: never loaded, loaded too early, hidden at first, or added, replaced or given another source while loading`);
    const lifted = later.filter((item) => item.lifted).length;
    if (lifted) notes.push(`${lifted} image${lifted > 1 ? 's' : ''} positioned absolute or fixed take${lifted > 1 ? '' : 's'} no space in the flow and ${lifted > 1 ? 'were' : 'was'} not measured`);
    if (embedded) notes.push(`${embedded} image${embedded > 1 ? 's' : ''} embedded as data could not be held back and ${embedded > 1 ? 'were' : 'was'} not measured`);
    } catch (error) {
      if (error instanceof Unreachable) throw error; // an error page is still an error
      skipped.push({ check: 'image-size', reason: 'the page could not be read while its images were being measured' });
    } finally {
      if (waiting) await waiting.unroute('**/*').catch(() => {});
      await Promise.all(held.splice(0).map((route) => route.continue().catch(() => {})));
      await slow.close().catch(() => {});
    }
  } catch (error) {
    console.error(error instanceof Unreachable ? error.message : `The page could not be measured: ${error.message.split('\n')[0]}`);
    return 2;
  } finally {
    await browser.close().catch(() => {});
  }

  // Inside the checks a finding is strong or weak. In the report it is a FAIL only when the check is
  // one the browser or the HTML rules decide, and a flag in every other case.
  for (const item of findings) item.level = item.level === 'fail' && DEFINITE.includes(item.check) ? 'fail' : 'flag';
  const order = (item) => CHECKS.indexOf(item.check) * 2 + (item.level === 'fail' ? 0 : 1);
  findings.sort((a, b) => order(a) - order(b));
  skipped.sort((a, b) => CHECKS.indexOf(a.check) - CHECKS.indexOf(b.check));
  const failed = findings.filter((item) => item.level === 'fail').length;
  const flagged = findings.length - failed;
  const off = new Set(skipped.map((item) => item.check));
  const hit = new Set(findings.map((item) => item.check));
  const checked = CHECKS.filter((check) => !off.has(check));
  const quiet = checked.filter((check) => !hit.has(check));
  const clean = quiet.filter((check) => DEFINITE.includes(check));
  const unflagged = quiet.filter((check) => !DEFINITE.includes(check));

  if (flags.has('json')) {
    console.log(JSON.stringify({ url: finalUrl, viewport, legend: LEGEND, failed, flagged, checked, clean, unflagged, skipped, notes, findings }, null, 2));
  } else {
    console.log(`last mile audit  ${finalUrl}  ${viewport.width}x${viewport.height}`);
    console.log(`${LEGEND}\n`);
    const shown = {};
    for (const item of findings) {
      const key = `${item.check}:${item.level}`;
      shown[key] = (shown[key] || 0) + 1;
      if (shown[key] > SHOWN) continue;
      console.log(`${item.level === 'fail' ? 'FAIL' : 'flag'}  ${item.check.padEnd(15)} ${item.where}\n      ${item.message}`);
    }
    for (const [key, count] of Object.entries(shown)) {
      if (count > SHOWN) console.log(`      and ${count - SHOWN} more ${key.split(':')[0]} ${key.endsWith('fail') ? 'failures' : 'flags'}, see --json`);
    }
    if (findings.length) console.log('');
    console.log(`${failed} failed, ${flagged} flagged`);
    console.log(`clean: ${clean.join(', ') || 'none'}`);
    console.log(`nothing flagged, which is not a pass: ${unflagged.join(', ') || 'none'}`);
    for (const item of skipped) console.log(`skipped: ${item.check} (${item.reason})`);
    for (const note of notes) console.log(`not checked: ${note}`);
  }
  return failed || (flags.has('strict') && flagged) ? 1 : 0;
}

// Run only when this file is the entry point. Imported, piped in or started from a path that does not exist, it stays quiet.
let direct = false;
try {
  direct = Boolean(process.argv[1]) && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
} catch {
  direct = false;
}
if (direct) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error);
      process.exitCode = 2;
    }
  );
}
