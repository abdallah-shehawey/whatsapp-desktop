'use strict';

/* The chat list's way into and out of picking chats -- see src/page/picking.js.
   Replayed against a small fake of the page: the chat list as WhatsApp builds
   it in both modes (measured 2026-12-13), its two commits, and a selector
   matcher for the handful of selectors the module asks with. */

const assert = require('assert');
const picking = require('../src/page/picking.js');

/* ------------------------------------------------------------ the fake page */

/* Compound selectors with tag, #id, [attr] and [attr="v"], joined by ' ' or
   ' > ', in comma lists -- everything the module asks for and nothing more. */
const parse = selector => selector.split(',').map(alternative => {
  const parts = alternative.trim().replace(/\s*>\s*/g, ' > ').split(/\s+/);
  const steps = [];
  let combinator = ' ';
  for (const part of parts) {
    if (part === '>') { combinator = '>'; continue; }
    const tag = (part.match(/^[a-z]+/i) || [''])[0].toUpperCase();
    const id = (part.match(/#([\w-]+)/) || [])[1];
    const attrs = [...part.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].map(m => [m[1], m[2]]);
    steps.push({ tag, id, attrs, combinator });
    combinator = ' ';
  }
  return steps;
});
const matchesStep = (el, step) => (!step.tag || el.tagName === step.tag) &&
  (!step.id || el.getAttribute('id') === step.id) &&
  step.attrs.every(([name, value]) => value === undefined ? el.hasAttribute(name) : el.getAttribute(name) === value);
const matchesFrom = (el, steps, i) => {
  if (!matchesStep(el, steps[i])) return false;
  if (i === 0) return true;
  if (steps[i].combinator === '>') return !!el.parentNode?.tagName && matchesFrom(el.parentNode, steps, i - 1);
  for (let up = el.parentNode; up?.tagName; up = up.parentNode) if (matchesFrom(up, steps, i - 1)) return true;
  return false;
};
const matches = (el, selector) => parse(selector).some(steps => matchesFrom(el, steps, steps.length - 1));

let root = null;
const animations = [];
/* Where a fixed box lands against where it was put: nothing, unless a
   transformed ancestor has become what it is fixed to. */
let fixedShift = { x: 0, y: 0 };
/* An inline style: properties, and cssText read and written as a browser does. */
const camel = name => name.trim().replace(/-([a-z])/g, (m, c) => c.toUpperCase());
const kebab = name => name.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
const inlineStyle = () => {
  const style = {};
  Object.defineProperty(style, 'cssText', {
    get() { return Object.entries(style).map(([name, value]) => `${kebab(name)}: ${value};`).join(' '); },
    set(text) {
      for (const name of Object.keys(style)) delete style[name];
      for (const declaration of String(text).split(';')) {
        const at = declaration.indexOf(':');
        if (at > 0) style[camel(declaration.slice(0, at))] = declaration.slice(at + 1).trim();
      }
    },
  });
  return style;
};
class El {
  constructor(tag, attrs = {}, box = null) {
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    this.children = [];
    this.parentNode = null;
    this.style = inlineStyle();
    this.box = box;
    this.computed = { direction: 'ltr', paddingLeft: '0px', paddingRight: '0px' };
  }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name); }
  removeAttribute(name) { delete this.attrs[name]; }
  get firstElementChild() { return this.children[0] || null; }
  get isConnected() { let node = this; while (node.parentNode) node = node.parentNode; return node === root; }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }
  appendChild(child) { child.remove(); child.parentNode = this; this.children.push(child); return child; }
  insertBefore(child, ref) {
    child.remove();
    child.parentNode = this;
    const at = this.children.indexOf(ref);
    this.children.splice(at < 0 ? this.children.length : at, 0, child);
    return child;
  }
  append(...children) { for (const child of children) this.appendChild(child); return this; }
  contains(other) { for (let node = other; node; node = node.parentNode) if (node === this) return true; return false; }
  closest(selector) { for (let node = this; node?.tagName; node = node.parentNode) if (matches(node, selector)) return node; return null; }
  *descendants() { for (const child of this.children) { yield child; yield* child.descendants(); } }
  querySelectorAll(selector) { return [...this.descendants()].filter(el => matches(el, selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  getBoundingClientRect() {
    let b = typeof this.box === 'function' ? this.box() : this.box;
    if (!b && this.style.position === 'fixed' && this.isConnected) {
      const px = name => parseFloat(this.style[name]) || 0;
      b = { left: px('left') + fixedShift.x, top: px('top') + fixedShift.y, width: px('width'), height: px('height') };
    }
    b = b || { left: 0, top: 0, width: 0, height: 0 };
    return { ...b, right: b.left + b.width, bottom: b.top + b.height };
  }
  cloneNode(deep) {
    const copy = new El(this.tagName, this.attrs, this.getBoundingClientRect());
    copy.copyOf = this;
    copy.computed = { ...this.computed };
    if (deep) for (const child of this.children) copy.appendChild(child.cloneNode(true));
    return copy;
  }
  animate(frames, options) {
    const animation = {
      target: this, frames, options, effect: { target: this }, playState: 'running', onfinish: null,
      pause() { this.playState = 'paused'; },
      play() { this.playState = 'running'; this.played = true; },
      cancel() { this.playState = 'idle'; this.cancelled = true; this.oncancel?.(); },
    };
    animations.push(animation);
    return animation;
  }
}
const el = (tag, attrs, box, ...children) => new El(tag, attrs, box).append(...children);

/* The chat list: #side holding its header and #pane-side, a row of 95px per
   chat, laid out from wherever the pane stands. Measured on the live list:
   normal, the search box (48px) and the filters (42px) above a pane at 154;
   picking, the bar (59px) above a pane at 123, and the card padded 55px. */
const page = ({ rows: count = 14, rtl = false, reduced = false, hidden = false, shift = { x: 0, y: 0 }, layer = '1' } = {}) => {
  animations.length = 0;
  fixedShift = shift;
  root = el('html', {}, null);
  const body = el('body', {}, null);
  root.appendChild(body);
  let paneTop = 154;
  const side = el('div', { id: 'side' }, { left: 65, top: 64, width: 548, height: 917 });
  const pane = el('div', { id: 'pane-side' }, () => ({ left: 65, top: paneTop, width: 548, height: 981 - paneTop }));
  /* The list is drawn on a layer of its own, z-index 1. */
  pane.computed = { ...pane.computed, zIndex: layer };
  const main = el('div', { id: 'main' }, { left: 613, top: 0, width: 1000, height: 981 });
  const composer = el('div', { contenteditable: 'true' }, null);
  main.appendChild(composer);
  body.append(side, main);
  const normalHeader = () => [
    el('div', {}, { left: 65, top: 64, width: 548, height: 48 },
      el('div', { 'data-testid': 'chat-list-search-container' }, null, el('input', { id: '_r_t6_', type: 'text' }, null))),
    el('div', { role: 'group', 'data-testid': 'chat_list_filters_row' }, { left: 65, top: 112, width: 548, height: 42 },
      el('button', { id: 'all-filter', 'aria-pressed': 'true' }, null)),
  ];
  const bar = () => el('div', { 'data-testid': 'multi-select-bar' }, { left: 65, top: 64, width: 548, height: 59 },
    el('button', { 'data-testid': 'btn-icon-cancel' }, null),
    el('div', { 'data-testid': 'multi-select-bar-selected-count' }, null));
  side.append(...normalHeader(), pane);
  const list = el('div', { 'data-testid': 'chat-list' }, null);
  pane.appendChild(list);
  const rowBox = i => () => ({ left: 65, top: paneTop + i * 95, width: 540, height: 95 });
  /* A row's card, as either mode draws it: the avatar and the text, the time
     and the badges at the far end. */
  const card = inset => {
    const box = el('div', { 'data-testid': 'cell-frame-container' }, null,
      el('div', { name: 'avatar' }, null),
      el('div', { name: 'text' }, null,
        el('div', { role: 'gridcell' }, null,
          el('div', { 'data-testid': 'cell-frame-title' }, null),
          el('div', { 'data-testid': 'cell-frame-primary-detail' }, null)),
        el('div', { 'data-testid': 'cell-frame-secondary' }, null,
          el('div', { name: 'preview' }, null),
          el('div', { role: 'gridcell' }, null))));
    box.computed = rtl
      ? { direction: 'rtl', paddingLeft: '0px', paddingRight: `${inset}px` }
      : { direction: 'ltr', paddingLeft: `${inset}px`, paddingRight: '0px' };
    return box;
  };
  const normalCell = () => el('div', { role: 'gridcell', tabindex: '0' }, null,
    el('div', { 'aria-selected': 'false' }, null, card(0)));
  /* The checkbox column: 50px, absolute at the row's leading edge. */
  const pickingCell = () => {
    const column = el('div', { tabindex: '-1', name: 'column' }, null,
      el('input', { type: 'checkbox', 'aria-checked': 'false' }, null));
    column.box = () => {
      const row = column.parentNode?.parentNode;
      const at = row ? row.getBoundingClientRect() : { top: 0 };
      return { left: rtl ? 563 : 91, top: at.top, width: 50, height: 91 };
    };
    return el('div', { role: 'button', tabindex: '0' }, null, column,
      el('div', { 'aria-selected': 'false' }, null, card(55)));
  };
  const rows = [];
  for (let i = 0; i < count; i++) {
    const row = el('div', { role: 'row' }, rowBox(i), normalCell());
    rows.push(row);
    list.appendChild(row);
  }

  const handlers = {};
  const timers = [];
  const frames = [];
  const observers = [];
  let clock = 0;
  class MutationObserver {
    constructor(cb) { this.cb = cb; this.target = null; observers.push(this); }
    observe(target, options) { this.target = target; this.options = options; }
    disconnect() { this.target = null; }
  }
  const doc = {
    visibilityState: hidden ? 'hidden' : 'visible',
    querySelector: selector => root.querySelector(selector),
    createElement: tag => new El(tag),
  };
  const view = {
    document: doc,
    getComputedStyle: element => element.computed,
    matchMedia: () => ({ matches: reduced }),
    MutationObserver,
    requestAnimationFrame: cb => frames.push(cb),
    setTimeout: (cb, ms = 0) => { const t = { cb, at: clock + ms }; timers.push(t); return t; },
    clearTimeout: t => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
    addEventListener: (type, cb) => { handlers[type] = cb; },
  };
  const logs = [];
  picking.start({ window: view, log: line => logs.push(line) });
  /* React's commit, and then the observer's microtask. */
  const commit = change => { change(); for (const o of observers) if (o.target) o.cb([]); };
  return {
    side, pane, main, composer, rows, logs, doc, observers,
    press: (target = side) => handlers.pointerdown({ type: 'pointerdown', target }),
    key: (key, target = side) => handlers.keydown({ type: 'keydown', key, target }),
    frame: () => { const due = frames.splice(0); for (const cb of due) cb(performance.now()); },
    advance: ms => {
      clock += ms;
      for (const t of timers.filter(t => t.at <= clock).sort((a, b) => a.at - b.at)) {
        timers.splice(timers.indexOf(t), 1);
        t.cb();
      }
    },
    watching: () => observers.some(o => o.target === side),
    /* Commit 1: every row's cell becomes the picking button, or back. */
    rowsPick: on => commit(() => { for (const row of rows) { row.children[0].remove(); row.appendChild(on ? pickingCell() : normalCell()); } }),
    /* Commit 2: the header swaps, and the pane moves to meet it. */
    headerPick: on => commit(() => {
      for (const child of [...side.children]) if (child !== pane) child.remove();
      for (const piece of on ? [bar()] : normalHeader()) side.insertBefore(piece, pane);
      paneTop = on ? 123 : 154;
    }),
    both: on => commit(() => {
      for (const row of rows) { row.children[0].remove(); row.appendChild(on ? pickingCell() : normalCell()); }
      for (const child of [...side.children]) if (child !== pane) child.remove();
      for (const piece of on ? [bar()] : normalHeader()) side.insertBefore(piece, pane);
      paneTop = on ? 123 : 154;
    }),
    count: () => commit(() => { side.querySelector('[data-testid="multi-select-bar-selected-count"]').setAttribute('data-n', '2'); }),
  };
};

const on = target => animations.filter(a => a.target === target);
const translateX = a => (String(a.frames[0].transform).match(/^translateX\((-?[\d.]+)px\)$/) || [])[1];
const named = (row, name) => row.querySelector(`[name="${name}"]`);
const cardOf = row => row.querySelector('[data-testid="cell-frame-container"]');

/* ------------------------------------------------------------ in */
{
  const p = page();
  /* Nothing is watched before a press: the list changes all the time. */
  assert.ok(!p.watching(), 'no observer until the owner presses something');
  p.press();
  assert.ok(p.watching(), 'a press reads the list and watches it');

  /* Commit 1: the checkboxes, and the row's content 55px across. */
  p.rowsPick(true);
  const visible = p.rows.filter(row => row.getBoundingClientRect().top <= 981 + 40);
  const offscreen = p.rows.filter(row => row.getBoundingClientRect().top > 981 + 40);
  assert.ok(visible.length >= 9 && offscreen.length >= 1, 'the rig has rows on both sides of the fold');
  for (const row of visible) {
    for (const part of ['avatar', 'text']) {
      const [a] = on(named(row, part));
      assert.ok(a, `${part} slides`);
      assert.strictEqual(translateX(a), '-55', `${part} starts where it stood, 55px back`);
      assert.strictEqual(a.frames[1].transform, 'none');
      assert.strictEqual(a.options.duration, picking.SLIDE_MS);
    }
    /* The time and the badges sit at the far end in both layouts: held still
       by the same slide the other way. */
    for (const end of cardOf(row).querySelectorAll(picking.END)) {
      const [a] = on(end);
      assert.strictEqual(translateX(a), '55', 'the far end is held where it is');
      assert.strictEqual(a.options.duration, picking.SLIDE_MS);
      assert.strictEqual(a.options.easing, on(named(row, 'text'))[0].options.easing);
    }
    assert.strictEqual(cardOf(row).querySelectorAll(picking.END).length, 2, 'the time and the badges');
    /* The checkboxes come in with the row, from nothing. */
    const [box] = on(named(row, 'column'));
    assert.strictEqual(box.frames[0].transform, 'translateX(-55px)');
    assert.strictEqual(box.frames[0].opacity, 0);
    assert.deepStrictEqual(box.frames[1], { transform: 'none', opacity: 1 });
    /* The card itself stays: its background is the card, and it does not move. */
    assert.strictEqual(on(cardOf(row)).length, 0, 'the card stays put');
  }
  for (const row of offscreen) assert.strictEqual(on(named(row, 'avatar')).length, 0, 'rows far out of sight are left');
  /* Held on the old layout for the frame after the commit, then let go. */
  assert.ok(animations.length && animations.every(a => a.playState === 'paused'), 'held for the first frame');
  p.frame();
  assert.ok(animations.every(a => a.playState === 'running' && a.played), 'and let go on the next');
  const afterRows = animations.length;

  /* Commit 2: the header, a frame later. */
  const search = p.side.children[0];
  const filters = p.side.children[1];
  p.headerPick(true);
  const fresh = animations.slice(afterRows);
  const [lift] = on(p.pane);
  assert.ok(lift, 'the list slides');
  assert.strictEqual(lift.frames[0].transform, 'translateY(31px)', 'from where it stood, 31px lower');
  assert.strictEqual(lift.frames[1].transform, 'none');
  const bar = p.side.querySelector(picking.BAR);
  const [barIn] = on(bar);
  assert.ok(barIn, 'the bar comes in');
  assert.deepStrictEqual(barIn.frames[0], { opacity: 0, transform: 'translateY(-6px)' });
  assert.deepStrictEqual(barIn.frames[1], { opacity: 1, transform: 'none' });
  /* Once the old header has gone, and unseen until then: faded across each
     other, "1 selected" stood on the search box's text. */
  assert.strictEqual(barIn.options.delay, picking.IN_DELAY_MS);
  assert.strictEqual(barIn.options.fill, 'backwards');
  assert.ok(picking.IN_DELAY_MS >= picking.OUT_MS, 'not before the old header is gone');
  /* And the search box and the filters go where they stood: copies, under
     the list so it is drawn over them as it rises. Last in #side, and under
     it by z-index: anywhere before the list there, and every row in it is
     styled again. */
  const host = p.side.querySelector(`[${picking.FAREWELL}="header"]`);
  assert.ok(host, 'the old header is drawn going');
  assert.strictEqual(p.side.children.at(-1), host, 'after the list, not before it');
  assert.strictEqual(host.style.zIndex, '0', 'under the list');
  assert.strictEqual(host.getAttribute('aria-hidden'), 'true');
  assert.ok(host.hasAttribute('inert'));
  assert.deepStrictEqual(
    ['position', 'pointerEvents', 'overflow', 'left', 'top', 'width', 'height'].map(name => host.style[name]),
    ['fixed', 'none', 'hidden', '65px', '64px', '548px', '90px']);
  assert.strictEqual(host.children.length, 2);
  assert.strictEqual(host.children[0].copyOf, search);
  assert.strictEqual(host.children[1].copyOf, filters);
  assert.deepStrictEqual([host.children[0].style.top, host.children[1].style.top], ['0px', '48px']);
  assert.strictEqual(host.children[1].style.height, '42px');
  /* Nothing in a copy is anyone's to find: not the filter row navigation.js
     reads, not the search field's id, not a role. */
  for (const copy of [host, ...host.querySelectorAll('*')]) {
    for (const name of ['id', 'data-testid', 'role']) assert.ok(!copy.hasAttribute(name), `${name} stripped`);
  }
  assert.strictEqual(p.doc.querySelector('[data-testid="chat_list_filters_row"]'), null);
  assert.strictEqual(p.doc.querySelector('#all-filter'), null);
  /* The nodes React took out are left as they were. */
  assert.strictEqual(filters.getAttribute('data-testid'), 'chat_list_filters_row');
  const [out] = on(host);
  assert.deepStrictEqual(out.frames, [{ opacity: 1 }, { opacity: 0 }]);
  assert.strictEqual(out.options.fill, 'forwards');
  assert.strictEqual(out.options.duration, picking.OUT_MS);
  /* The rows are not moved a second time. */
  assert.ok(fresh.every(a => a.target === p.pane || a.target === bar || a.target === host), 'only the header and the pane');
  p.frame();
  out.onfinish();
  assert.ok(!host.isConnected, 'gone once faded');

  /* A count changing in the bar is not a switch. */
  const before = animations.length;
  p.count();
  assert.strictEqual(animations.length, before, 'the count changing moves nothing');
  assert.deepStrictEqual(p.logs, []);
}

/* ------------------------------------------------------------ out, in one commit */
{
  const p = page();
  p.press();
  p.both(true);
  p.frame();
  animations.length = 0;
  p.advance(picking.WATCH_MS + 1);
  assert.ok(!p.watching(), 'the watch ends');

  /* Cancel in the bar. */
  const bar = p.side.querySelector(picking.BAR);
  p.press(bar);
  p.both(false);
  for (const row of p.rows.slice(0, 8)) {
    assert.strictEqual(translateX(on(named(row, 'avatar'))[0]), '55', 'the content comes back from where it stood');
    for (const end of cardOf(row).querySelectorAll(picking.END)) assert.strictEqual(translateX(on(end)[0]), '-55');
  }
  assert.strictEqual(on(p.pane)[0].frames[0].transform, 'translateY(-31px)', 'the list slides down to make room');
  const header = p.side.children.filter(child => child !== p.pane && !child.hasAttribute(picking.FAREWELL));
  assert.strictEqual(header.length, 2);
  for (const piece of header) assert.strictEqual(on(piece)[0].frames[0].opacity, 0, 'the search box and the filters fade in');
  /* The checkboxes WhatsApp took away go with the content they stood
     beside: copies where they were in the list, sliding off by the same
     55px and gone well before the rows land. */
  const boxes = p.side.querySelector(`[${picking.FAREWELL}="columns"]`);
  assert.ok(boxes, 'the checkboxes are drawn going');
  assert.ok(p.side.children.indexOf(boxes) > p.side.children.indexOf(p.pane), 'after the list');
  assert.strictEqual(boxes.style.zIndex, '1', 'on the list, and no higher: what covers the list covers them');
  assert.strictEqual(boxes.getAttribute('aria-hidden'), 'true');
  assert.ok(boxes.hasAttribute('inert'));
  assert.deepStrictEqual(
    ['position', 'overflow', 'left', 'top', 'width', 'height'].map(name => boxes.style[name]),
    ['fixed', 'hidden', '65px', '123px', '548px', '858px'], 'clipped to the list as it stood');
  assert.strictEqual(boxes.children.length, 10, 'one for each row in sight');
  assert.deepStrictEqual(boxes.children.slice(0, 2).map(copy => [copy.style.left, copy.style.top]),
    [['26px', '0px'], ['26px', '95px']], 'where each stood');
  assert.ok(boxes.querySelectorAll('[role], [data-testid]').length === 0);
  assert.strictEqual(p.side.querySelector(picking.CHECKBOX), null, 'no copy reads as a row\'s checkbox');
  const [off] = on(boxes);
  assert.strictEqual(off.frames[0].transform, 'none');
  assert.strictEqual(off.frames[2].transform, 'translateX(-55px)');
  assert.strictEqual(off.frames[1].opacity, 0);
  assert.ok(off.frames[1].offset < 1, 'faded out before the slide is over');
  assert.strictEqual(off.options.duration, picking.SLIDE_MS);
  assert.strictEqual(off.options.easing, on(named(p.rows[0], 'avatar'))[0].options.easing, 'in step with the rows');
  const host = p.side.querySelector(`[${picking.FAREWELL}="header"]`);
  assert.strictEqual(host.children[0].copyOf, bar, 'the bar is drawn going');
  assert.deepStrictEqual(['top', 'width', 'height'].map(name => host.style[name]), ['64px', '548px', '59px']);
  /* However it ends: the copy does not outlive its fade. */
  p.advance(picking.OUT_MS + 601);
  assert.ok(!host.isConnected);
  p.advance(picking.SLIDE_MS);
  assert.ok(!boxes.isConnected);
}

/* ------------------------------------------------------------ the header first */
{
  const p = page();
  p.press();
  p.headerPick(true);
  assert.strictEqual(on(p.pane)[0].frames[0].transform, 'translateY(31px)');
  p.rowsPick(true);
  assert.strictEqual(translateX(on(named(p.rows[0], 'avatar'))[0]), '-55', 'either commit can come first');
}

/* ------------------------------------------------------------ right to left */
{
  const p = page({ rtl: true });
  p.press();
  p.rowsPick(true);
  /* The column is on the right; the content moves left, so it starts 55px
     to the right of where it lands. */
  assert.strictEqual(translateX(on(named(p.rows[0], 'avatar'))[0]), '55');
  assert.strictEqual(translateX(on(p.rows[0].querySelector('[data-testid="cell-frame-primary-detail"]'))[0]), '-55');
  assert.strictEqual(on(named(p.rows[0], 'column'))[0].frames[0].transform, 'translateX(55px)');
}

/* ------------------------------------------------------------ nothing to draw */
{
  /* A switch with no press before it is drawn as WhatsApp draws it. */
  const p = page();
  p.both(true);
  assert.strictEqual(animations.length, 0, 'no press, no motion');
  /* Nor a press in a conversation, or a key that cannot switch anything. */
  p.press(p.composer);
  p.key('Enter', p.composer);
  p.key('a');
  assert.ok(!p.watching(), 'the conversation and plain keys are not presses on the list');
  p.key('Escape');
  assert.ok(p.watching(), 'Escape is');
  p.both(false);
  assert.ok(animations.length > 0);
}
for (const options of [{ reduced: true }, { hidden: true }]) {
  const p = page(options);
  p.press();
  p.both(true);
  assert.strictEqual(animations.length, 0, `still when ${Object.keys(options)[0]}`);
  /* And the state is kept, so the way out is read against the right layout. */
  p.press();
  p.both(false);
  assert.strictEqual(animations.length, 0);
}
{
  /* A frame that comes once the page has gone out of sight lets nothing run. */
  const p = page();
  p.press();
  p.rowsPick(true);
  p.doc.visibilityState = 'hidden';
  p.frame();
  assert.ok(animations.length && animations.every(a => a.cancelled), 'cancelled, not run on a hidden page');
}
{
  /* Nor are copies left standing whole, waiting for a frame that let them go. */
  const p = page();
  p.press();
  p.both(true);
  p.frame();
  p.press(p.side.querySelector(picking.BAR));
  p.both(false);
  assert.strictEqual(p.side.querySelectorAll(`[${picking.FAREWELL}]`).length, 2);
  p.doc.visibilityState = 'hidden';
  p.frame();
  assert.strictEqual(p.side.querySelectorAll(`[${picking.FAREWELL}]`).length, 0, 'the copies go with their motion');
}
{
  /* Fixed to a transformed ancestor rather than the window, the copies are
     moved back to where the header stood; and whatever the list's layer, the
     old header goes under it and the checkboxes on it. */
  const p = page({ shift: { x: 10, y: -20 }, layer: '3' });
  p.press();
  p.both(true);
  const host = p.side.querySelector(`[${picking.FAREWELL}="header"]`);
  assert.deepStrictEqual([host.style.left, host.style.top, host.style.zIndex], ['55px', '84px', '2']);
  assert.deepStrictEqual(host.getBoundingClientRect().left, 65, 'lands where the header stood');
  p.frame();
  p.press(p.side.querySelector(picking.BAR));
  p.both(false);
  const boxes = p.side.querySelector(`[${picking.FAREWELL}="columns"]`);
  assert.deepStrictEqual([boxes.style.left, boxes.style.top, boxes.style.zIndex], ['55px', '143px', '3']);
}

console.log('picking checks pass');
