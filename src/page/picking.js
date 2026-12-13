/*
 * The chat list while chats are being picked.
 *
 * "Add to list" on a business account, and "Select chats" on any, put the chat
 * list into a mode of its own: a checkbox beside every chat, and a bar -- the
 * count, Cancel, Add to list -- in place of the search box and the filters.
 * WhatsApp draws the way in and the way out with no motion at all. Measured on
 * the live client 2026-12-13, frame by frame on the owner's screen:
 *
 *   commit 1  every row's checkbox column mounts, and the row's avatar and
 *             text move 55px across to make room for it, in one frame;
 *   commit 2  18ms later, the next frame: the search box (48px) and the
 *             filters (42px) are swapped for the bar (59px), and the list
 *             jumps 31px up to meet it.
 *
 * Leaving is the same two commits the other way. The owner saw it as an
 * animation that was always broken, and it was the one step of "Add to list"
 * that never moved, first time or fiftieth.
 *
 * So both commits are drawn here as motion, from where things stood to where
 * they now are:
 *
 *   - each row's avatar and text slide across by what the checkbox column
 *     took or gave back. What sits at the far end of the row -- the time on
 *     the first line, the badges on the second -- is where it was in both
 *     layouts, so it is held there by the same slide the other way. The
 *     checkboxes come in with the row and fade in; on the way out they are
 *     drawn going with it, sliding off and fading, where WhatsApp has already
 *     taken them away;
 *   - the list slides by what the header gave or took, so it rises under the
 *     bar instead of jumping to it;
 *   - the header fades through: the old one -- a copy of the nodes React has
 *     just taken out, with nothing in it anyone could mistake for the real
 *     thing -- fades out where it stood, under the list as the list comes up
 *     over it, and the new one fades in once it has gone. Faded across each
 *     other, even for a few frames, "1 selected" stood on "Search or start a
 *     new chat".
 *
 * All of it is transform and opacity, which the compositor runs while
 * WhatsApp's click handler is still busy (35-50ms, measured), and it starts
 * from the frame after the commit with the old layout held for that frame, as
 * motion() in navigation.js does.
 *
 * Where things stood has to be read before they move, and once React has
 * committed they have moved. It is read when the owner presses something --
 * a click, or Enter, Space or Escape -- which every way into and out of the
 * mode begins with: the menu item, the bar's Cancel, Escape, Done in "Choose
 * list". The list is then watched for a few seconds and no longer, so the
 * chat list's own constant changes -- previews, ticks, typing -- cost nothing
 * the rest of the time. A switch that came with no press before it is drawn
 * as WhatsApp draws it.
 */
'use strict';

const SIDE = '#side';
const PANE = '#pane-side';
const BAR = '[data-testid="multi-select-bar"]';
const ROW = '[role="row"]';
const CHECKBOX = '[role="row"] input[type="checkbox"]';
/* What sits at the far end of a row, which does not move when the row's
   content does: the time on the first line, the badges and the menu chevron
   on the second. */
const END = '[data-testid="cell-frame-primary-detail"], [data-testid="cell-frame-secondary"] > [role="gridcell"]';
/* What is drawn going, and what marks it so nothing here measures it as part
   of the list. */
const FAREWELL = 'data-wa-picking-farewell';
/* A copy has no id, test id, role or editable text: nothing that finds the
   real header -- WhatsApp's code, navigation.js's filter row -- finds this. */
const STRIP = '[id], [data-testid], [role], [contenteditable]';
const WATCH_MS = 3000;
const SLIDE_MS = 260;
const OUT_MS = 90;
const IN_MS = 210;
/* The new header waits for the old one to be gone. */
const IN_DELAY_MS = OUT_MS;
const IN_PX = 6;
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const OUT_EASE = 'cubic-bezier(0.4, 0, 1, 1)';
/* Rows this far outside the list's box still move: the list is about to
   slide by the header's height (31px), and they come into view as it does. */
const MARGIN_PX = 40;
/* The keys that can start or end the mode: a menu item or a button, and Escape. */
const KEYS = new Set(['Enter', ' ', 'Escape']);

const start = ({ log = () => {}, window: view = window } = {}) => {
  const doc = view.document;
  const stillness = typeof view.matchMedia === 'function'
    ? view.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const quiet = () => !!stillness?.matches || doc.visibilityState === 'hidden';
  const observer = typeof view.MutationObserver === 'function'
    ? new view.MutationObserver(() => {
      try { react(); } catch (err) { log('picking: ' + err.message); }
    }) : null;
  /* The list as it stood at the last press. */
  let before = null;
  let watched = null;
  let watchTimer = 0;
  let waiting = [];
  let frameAsked = false;
  /* What is being drawn going: the header, the checkboxes. */
  const farewells = new Map();

  const boxOf = element => {
    const r = element.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  };
  /* The box a row draws its chat in, in either mode: under the row's cell --
     a gridcell, or while picking the button that replaces it -- inside the
     [aria-selected] wrapper. The card of CHAT_CARDS in src/style.js. */
  const cellOf = row => {
    for (const cell of row.children || []) {
      const role = cell.getAttribute?.('role');
      if (role !== 'gridcell' && role !== 'button') continue;
      for (const wrapper of cell.children || [])
        if (wrapper.hasAttribute?.('aria-selected')) return { cell, card: wrapper.firstElementChild || null };
    }
    return null;
  };
  /* The checkbox column: the button's other child, beside the wrapper. */
  const columnOf = cell => {
    if (cell.getAttribute?.('role') !== 'button') return null;
    for (const child of cell.children || []) if (!child.hasAttribute?.('aria-selected')) return child;
    return null;
  };
  /* How far in a row's content starts: the card's padding on its leading
     side, 0 with nothing to pick and the checkbox column's width while
     picking. */
  const insetOf = pane => {
    for (const row of pane.querySelectorAll(ROW)) {
      const card = cellOf(row)?.card;
      if (!card) continue;
      const style = view.getComputedStyle(card);
      const rtl = style.direction === 'rtl';
      return { inset: parseFloat(rtl ? style.paddingRight : style.paddingLeft) || 0, rtl };
    }
    return null;
  };
  /* The rows in sight, or about to be, each with its cell: read all at once,
     before anything is set moving. */
  const rowsInSight = pane => {
    const list = boxOf(pane);
    const top = list.top - MARGIN_PX;
    const bottom = list.top + list.height + MARGIN_PX;
    const found = [];
    for (const row of pane.querySelectorAll(ROW)) {
      const at = row.getBoundingClientRect();
      if (at.top + at.height < top || at.top > bottom) continue;
      const cell = cellOf(row);
      if (cell?.card) found.push(cell);
    }
    return found;
  };
  const piecesOf = (side, pane) => {
    const pieces = new Map();
    for (const child of side.children || [])
      if (child !== pane && !child.hasAttribute?.(FAREWELL)) pieces.set(child, boxOf(child));
    return pieces;
  };
  /* While picking, the checkboxes in sight, each where it stands. */
  const columnsOf = pane => {
    const found = [];
    for (const { cell } of rowsInSight(pane)) {
      const column = columnOf(cell);
      if (column) found.push([column, boxOf(column)]);
    }
    return found;
  };
  /* The list's z-index: what goes under it is drawn one below, what goes on
     it at the same, last. */
  const layerOf = pane => {
    const z = parseInt(view.getComputedStyle(pane).zIndex, 10);
    return Number.isFinite(z) ? z : null;
  };
  const measure = side => {
    const pane = side.querySelector(PANE);
    if (!pane) return null;
    const paneBox = boxOf(pane);
    if (!(paneBox.width > 0) || !(paneBox.height > 0)) return null;
    const picking = !!pane.querySelector(CHECKBOX);
    return {
      side, pane, paneBox, paneTop: paneBox.top, layer: layerOf(pane), pieces: piecesOf(side, pane), picking,
      bar: !!side.querySelector(BAR), inset: insetOf(pane), columns: picking ? columnsOf(pane) : [],
    };
  };

  /* Each motion is held on its first frame until the next one, then let go:
     the frame after the commit is drawn with everything where it stood. */
  const play = (element, frames, { duration, easing = EASE, delay = 0, fill = 'none' }) => {
    if (!element || typeof element.animate !== 'function') return null;
    try {
      const animation = element.animate(frames, { duration, easing, delay, fill });
      if (typeof animation.pause === 'function' && typeof view.requestAnimationFrame === 'function') {
        animation.pause();
        waiting.push(animation);
        if (!frameAsked) {
          frameAsked = true;
          view.requestAnimationFrame(() => {
            frameAsked = false;
            const batch = waiting;
            waiting = [];
            for (const held of batch) {
              if (held.playState !== 'paused') continue;
              if (quiet() || !held.effect?.target?.isConnected) held.cancel();
              else held.play();
            }
          });
        }
      }
      return animation;
    } catch (err) { return null; /* A build without Web Animations is drawn as WhatsApp draws it. */ }
  };

  const slideRows = (pane, dx, entering) => {
    for (const { cell, card } of rowsInSight(pane)) {
      for (const part of card.children || [])
        play(part, [{ transform: `translateX(${-dx}px)` }, { transform: 'none' }], { duration: SLIDE_MS });
      for (const end of card.querySelectorAll(END))
        play(end, [{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: SLIDE_MS });
      if (entering)
        play(columnOf(cell), [{ transform: `translateX(${-dx}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }],
          { duration: SLIDE_MS });
    }
  };

  const dropFarewell = kind => {
    const run = farewells.get(kind);
    farewells.delete(kind);
    if (!run) return;
    view.clearTimeout(run.timer);
    try { run.animation?.cancel(); } catch (err) { /* already over */ }
    run.host.remove();
  };
  /* Copies of what went, each where it stood, in a host fixed over a box on
     the screen and clipped to it, and the host drawn going. A copy and not
     the nodes themselves: React is done with those, but a node is cheap to
     copy and a copy is never anyone's to want back.

     The host goes last in #side, and a z-index puts it under the list or on
     it. Anywhere before the list in #side and every row in it is styled
     again, for the sibling rules WhatsApp's CSS has there: 2.5ms each time,
     measured, against 0.02ms after it. */
  const seeOff = (kind, side, box, z, gone, frames, options) => {
    dropFarewell(kind);
    const shown = gone.filter(([, at]) => at.width > 0 && at.height > 0);
    if (!shown.length || typeof doc.createElement !== 'function') return;
    const host = doc.createElement('div');
    host.setAttribute(FAREWELL, kind);
    host.setAttribute('aria-hidden', 'true');
    host.setAttribute('inert', '');
    host.style.cssText = 'position: fixed; pointer-events: none; overflow: hidden; margin: 0; padding: 0; ' +
      `left: ${box.left}px; top: ${box.top}px; width: ${box.width}px; height: ${box.height}px; z-index: ${z};`;
    for (const [node, at] of shown) {
      const copy = node.cloneNode(true);
      for (const el of [copy, ...copy.querySelectorAll(STRIP)]) {
        el.removeAttribute('id');
        el.removeAttribute('data-testid');
        el.removeAttribute('role');
        if (el.hasAttribute('contenteditable')) el.setAttribute('contenteditable', 'false');
      }
      Object.assign(copy.style, {
        position: 'absolute', margin: '0', boxSizing: 'border-box',
        left: `${at.left - box.left}px`, top: `${at.top - box.top}px`, width: `${at.width}px`, height: `${at.height}px`,
      });
      host.appendChild(copy);
    }
    side.appendChild(host);
    /* Fixed to something other than the window -- a transform somewhere
       above, an account on its way in -- is moved back by the difference. */
    const at = host.getBoundingClientRect();
    if (Math.abs(at.left - box.left) > 0.5) host.style.left = `${2 * box.left - at.left}px`;
    if (Math.abs(at.top - box.top) > 0.5) host.style.top = `${2 * box.top - at.top}px`;
    const run = { host, animation: null, timer: 0 };
    farewells.set(kind, run);
    const end = () => { if (farewells.get(kind) === run) dropFarewell(kind); };
    run.animation = play(host, frames, { ...options, fill: 'forwards' });
    if (run.animation) {
      run.animation.onfinish = end;
      /* Let go of before its first frame -- the page gone out of sight -- it
         would stand there whole until the timer. */
      run.animation.oncancel = end;
    }
    /* However it ends, or if its frames never come. */
    run.timer = view.setTimeout(end, options.duration + (options.delay || 0) + 600);
  };
  /* The old header, where it stood, under the list as the list comes up over
     it. */
  const seeOffHeader = (side, z, gone) => {
    const shown = gone.filter(([, at]) => at.width > 0 && at.height > 0);
    if (!shown.length) return;
    const left = Math.min(...shown.map(([, at]) => at.left));
    const top = Math.min(...shown.map(([, at]) => at.top));
    const right = Math.max(...shown.map(([, at]) => at.left + at.width));
    const bottom = Math.max(...shown.map(([, at]) => at.top + at.height));
    seeOff('header', side, { left, top, width: right - left, height: bottom - top }, z === null ? 0 : z - 1,
      shown, [{ opacity: 1 }, { opacity: 0 }], { duration: OUT_MS, easing: OUT_EASE });
  };
  /* The checkboxes, where they stood and clipped to the list as it stood:
     they slide off with the row's content and are gone well before it lands.
     On the list, as WhatsApp lifts the column over the card -- and no higher,
     so whatever covers the list, "Choose list" on its way out, covers them. */
  const seeOffColumns = (side, z, list, columns, dx) => {
    seeOff('columns', side, list, z === null ? 'auto' : z, columns,
      [{ transform: 'none', opacity: 1 }, { opacity: 0, offset: 0.6 }, { transform: `translateX(${dx}px)`, opacity: 0 }],
      { duration: SLIDE_MS });
  };

  const react = () => {
    const was = before;
    if (!was || !was.side.isConnected) return;
    const { side } = was;
    const pane = side.querySelector(PANE);
    if (!pane) return;
    const picking = !!pane.querySelector(CHECKBOX);
    const bar = !!side.querySelector(BAR);
    /* A preview, a tick, a count: not this. */
    if (picking === was.picking && bar === was.bar) return;
    const still = quiet();
    if (picking !== was.picking) {
      const inset = insetOf(pane);
      if (!still && inset && was.inset && inset.rtl === was.inset.rtl) {
        const shift = inset.inset - was.inset.inset;
        const dx = inset.rtl ? -shift : shift;
        if (Math.abs(dx) >= 1) {
          slideRows(pane, dx, picking);
          if (!picking) seeOffColumns(side, was.layer, was.paneBox, was.columns, dx);
        }
      }
      was.picking = picking;
      was.inset = inset || was.inset;
      was.columns = [];
    }
    if (bar !== was.bar) {
      /* Read all of it before anything is set moving: a read after a write
         is the page laid out again. */
      const paneTop = boxOf(pane).top;
      const pieces = piecesOf(side, pane);
      if (!still) {
        const gone = [...was.pieces].filter(([node]) => node.parentNode !== side);
        const added = [...pieces.keys()].filter(child => !was.pieces.has(child));
        const dy = was.paneTop - paneTop;
        if (Math.abs(dy) >= 1)
          play(pane, [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: SLIDE_MS });
        for (const piece of added)
          play(piece, [{ opacity: 0, transform: `translateY(${-IN_PX}px)` }, { opacity: 1, transform: 'none' }],
            { duration: IN_MS, delay: gone.length ? IN_DELAY_MS : 0, fill: 'backwards' });
        if (gone.length) seeOffHeader(side, was.layer, gone);
      }
      was.bar = bar;
      was.paneTop = paneTop;
      was.pieces = pieces;
    }
  };

  const stopWatching = () => {
    view.clearTimeout(watchTimer);
    observer?.disconnect();
    watched = null;
    before = null;
  };
  const press = event => {
    if (event.type === 'keydown' && !KEYS.has(event.key)) return;
    /* Nothing in a conversation starts or ends the mode -- and Enter in the
       composer is a message being sent, which is not the moment to measure
       the chat list. */
    if (event.target?.closest?.('#main')) return;
    if (!observer) return;
    const side = doc.querySelector(SIDE);
    if (!side) return;
    let read = null;
    try { read = measure(side); } catch (err) { read = null; }
    if (!read) return;
    before = read;
    if (watched !== side) {
      observer.disconnect();
      observer.observe(side, { childList: true, subtree: true });
      watched = side;
    }
    view.clearTimeout(watchTimer);
    watchTimer = view.setTimeout(stopWatching, WATCH_MS);
  };
  view.addEventListener('pointerdown', press, { capture: true, passive: true });
  view.addEventListener('keydown', press, { capture: true, passive: true });
};

module.exports = {
  start, SIDE, PANE, BAR, ROW, CHECKBOX, END, FAREWELL, STRIP,
  WATCH_MS, SLIDE_MS, IN_MS, IN_DELAY_MS, OUT_MS,
};
