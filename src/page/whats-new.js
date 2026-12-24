/*
 * The card that announces a feature, drawn over WhatsApp the way WhatsApp
 * draws its own "what's new": the page dimmed behind it, a rounded sheet in
 * the middle, a short looping animation of the feature at the top, a title,
 * two lines, and two buttons -- one that does the thing, one that puts the card
 * away.
 *
 * The app decides whether there is anything to announce (src/whats-new.js);
 * this file decides only when it can be seen. It goes up for the account on
 * screen, once that account is signed in -- the chat list is there -- and the
 * window is on screen, a moment after both, so it does not arrive in the middle
 * of the page settling. The app is told the moment it is up, which is what
 * makes it once.
 *
 * Everything lives in a shadow root on one element at the end of <body>:
 * WhatsApp's stylesheets cannot reach in, nothing in here reaches out, and
 * React never sees it. The colours are WhatsApp's own custom properties, which
 * pass into a shadow root like any inherited value, so the card follows the
 * theme and any palette chosen in Settings; what is drawn when one of them is
 * missing follows the page's own light or dark.
 *
 * The animation is SVG and CSS -- no video file, nothing fetched, sharp at any
 * zoom -- one eight-second timeline that every moving part keys off, so the
 * parts cannot drift apart across loops. With reduced motion asked for it
 * stands still on the frame that says the most: two accounts in the rail.
 */
'use strict';

const HOST = 'data-wa-whats-new';
/* How long both conditions must hold before the card goes up. */
const SETTLE_MS = 1500;
const POLL_MS = 1000;

/* ------------------------------------------------------------- the picture */

/* A QR-looking square, the same every time: the three finder squares a phone
   looks for, and a fixed scatter between them. It is a drawing of a code, and
   deliberately not one that scans. */
const qrPath = (x, y, size) => {
  const n = 21;
  const m = size / n;
  const dark = (r, c) => {
    const finder = (r0, c0) => r >= r0 && r < r0 + 7 && c >= c0 && c < c0 + 7;
    for (const [r0, c0] of [[0, 0], [0, 14], [14, 0]]) {
      if (finder(r0, c0)) {
        const rr = r - r0;
        const cc = c - c0;
        const edge = rr === 0 || rr === 6 || cc === 0 || cc === 6;
        const core = rr >= 2 && rr <= 4 && cc >= 2 && cc <= 4;
        return edge || core;
      }
    }
    if ((r < 8 && (c < 8 || c > 12)) || (r > 12 && c < 8)) return false;
    return ((r * 7 + c * 13 + r * c * 3) % 5) < 2;
  };
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (dark(r, c)) d += `M${(x + c * m).toFixed(2)} ${(y + r * m).toFixed(2)}h${m.toFixed(2)}v${m.toFixed(2)}h-${m.toFixed(2)}z`;
    }
  }
  return d;
};

/* Four chat rows, the way the list draws one: a face, a name, a line of the
   last message, the time. */
const rows = (cls, faces, widths) => faces.map((face, i) => {
  const y = 70 + i * 28;
  const [name, line] = widths[i];
  return `<g class="${cls}">` +
    `<circle cx="92" cy="${y}" r="9" fill="${face}"/>` +
    `<rect x="108" y="${y - 7}" width="${name}" height="6" rx="3" class="ink"/>` +
    `<rect x="108" y="${y + 2}" width="${line}" height="5" rx="2.5" class="ink soft"/>` +
    `<rect x="306" y="${y - 7}" width="18" height="5" rx="2.5" class="ink soft"/>` +
    '</g>';
}).join('');

const STAGE = () => `
<svg class="stage" viewBox="0 0 360 200" role="img" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="wn-meta" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#4f9cff"/><stop offset=".5" stop-color="#a64dff"/><stop offset="1" stop-color="#ff5ca8"/>
    </linearGradient>
    <clipPath id="wn-window"><rect x="20" y="14" width="320" height="172" rx="12"/></clipPath>
  </defs>
  <g class="window">
    <rect x="20" y="14" width="320" height="172" rx="12" class="pane"/>
    <g clip-path="url(#wn-window)">
      <rect x="20" y="14" width="44" height="172" class="rail"/>
      <rect x="31" y="24" width="22" height="16" rx="8" class="chip"/>
      <rect x="36" y="28" width="12" height="9" rx="3" class="glyph"/>
      <circle cx="42" cy="54" r="6" class="glyph-ring"/>
      <circle cx="42" cy="74" r="6" class="glyph-ring"/>
      <line x1="31" y1="88" x2="53" y2="88" class="rule"/>
      <circle cx="42" cy="102" r="7" fill="none" stroke="url(#wn-meta)" stroke-width="3"/>
      <line x1="31" y1="116" x2="53" y2="116" class="rule"/>
      <circle cx="42" cy="132" r="9" class="me-a"/>
      <circle cx="42" cy="129.5" r="3.2" class="me-head"/>
      <path d="M36.2 137.2c1.2-2.6 3.3-3.8 5.8-3.8s4.6 1.2 5.8 3.8" class="me-head"/>
      <circle cx="42" cy="132" r="12" class="ring ring-a"/>
      <g class="acct-b">
        <circle cx="42" cy="154" r="9" class="me-b"/>
        <circle cx="42" cy="151.5" r="3.2" class="me-head"/>
        <path d="M36.2 159.2c1.2-2.6 3.3-3.8 5.8-3.8s4.6 1.2 5.8 3.8" class="me-head"/>
      </g>
      <circle cx="42" cy="154" r="12" class="ring ring-b"/>
      <g class="badge"><circle cx="49.5" cy="146.5" r="5" class="badge-dot"/><text x="49.5" y="148.6" class="badge-text">2</text></g>
      <g class="plus">
        <circle cx="42" cy="154" r="9" class="plus-ground"/>
        <path d="M42 149.5v9M37.5 154h9" class="plus-mark"/>
      </g>

      <rect x="78" y="26" width="58" height="8" rx="4" class="ink strong"/>
      <rect x="78" y="42" width="248" height="13" rx="6.5" class="search"/>
      ${rows('rows-a', ['#53bdeb', '#ffbc38', '#ff8a8c', '#25d366'], [[70, 120], [96, 88], [58, 132], [84, 104]])}
      ${rows('rows-b', ['#a791ff', '#25d366', '#53bdeb', '#ffbc38'], [[88, 96], [62, 128], [104, 80], [74, 116]])}

      <g class="qr">
        <rect x="128" y="62" width="168" height="114" rx="10" class="sheet"/>
        <rect x="174" y="70" width="76" height="76" rx="6" fill="#ffffff"/>
        <path d="${qrPath(178, 74, 68)}" fill="#111b21"/>
        <rect x="174" y="70" width="76" height="3" rx="1.5" class="scan"/>
        <rect x="170" y="155" width="84" height="5" rx="2.5" class="ink soft"/>
        <rect x="186" y="164" width="52" height="4" rx="2" class="ink soft"/>
        <g class="tick">
          <circle cx="212" cy="108" r="17" class="tick-ground"/>
          <path d="M204.5 108.5l5.2 5.2 10-10.6" class="tick-mark"/>
        </g>
      </g>
    </g>
    <rect x="20" y="14" width="320" height="172" rx="12" class="frame"/>
  </g>
  <g class="cursor">
    <path d="M0 0l0 15.5 4.1-3.6 2.7 6.2 2.7-1.2-2.6-6.1 5.5-.1z" class="cursor-shape"/>
  </g>
</svg>`;

const CSS = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  display: block;
  font-family: inherit;
  --fb-card: #ffffff; --fb-text: #111b21; --fb-sub: #667781; --fb-pane: #ffffff;
  --fb-rail: #f0f2f5; --fb-line: #e9edef; --fb-stage: #e7fce3; --fb-dim: rgba(11, 20, 26, 0.45);
  --wn-accent: var(--WDS-accent, #00a884);
  --wn-card: var(--WDS-surface-elevated-default, var(--fb-card));
  --wn-text: var(--WDS-content-default, var(--fb-text));
  --wn-sub: var(--WDS-content-deemphasized, var(--fb-sub));
  --wn-pane: var(--WDS-surface-default, var(--fb-pane));
  --wn-rail: var(--WDS-components-surface-nav-bar, var(--navbar-background, var(--fb-rail)));
  --wn-line: var(--WDS-lines-divider, var(--fb-line));
  --wn-on-accent: var(--WDS-content-inverse, #ffffff);
}
:host(.dark) {
  --fb-card: #233138; --fb-text: #e9edef; --fb-sub: #8696a0; --fb-pane: #111b21;
  --fb-rail: #202c33; --fb-line: #2a3942; --fb-stage: #10302a; --fb-dim: rgba(0, 0, 0, 0.6);
}
* { box-sizing: border-box; }
.backdrop {
  position: absolute; inset: 0;
  background: var(--fb-dim);
  display: flex; align-items: center; justify-content: center;
  padding: 24px;
  animation: wn-fade 180ms ease-out both;
}
.card {
  position: relative;
  width: min(440px, 100%);
  max-height: calc(100vh - 48px);
  overflow: auto;
  background: var(--wn-card);
  color: var(--wn-text);
  border-radius: 24px;
  box-shadow: 0 17px 50px rgba(11, 20, 26, 0.19), 0 12px 15px rgba(11, 20, 26, 0.24);
  padding: 16px 16px 20px;
  animation: wn-rise 260ms cubic-bezier(.2, .9, .3, 1.15) both;
  outline: none;
}
.top {
  position: relative;
  border-radius: 16px;
  overflow: hidden;
  background: color-mix(in srgb, var(--wn-accent) 14%, var(--wn-card));
}
.stage { display: block; width: 100%; height: auto; }
.close {
  position: absolute; top: 10px; right: 10px;
  width: 32px; height: 32px; padding: 0; border: 0; border-radius: 50%;
  background: color-mix(in srgb, var(--wn-card) 70%, transparent);
  color: var(--wn-sub);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer;
}
.close:hover { color: var(--wn-text); background: var(--wn-card); }
.close:focus-visible, button:focus-visible { outline: 2px solid var(--wn-accent); outline-offset: 2px; }
.steps {
  display: flex; justify-content: center; gap: 6px;
  margin: 14px 0 0; padding: 0; list-style: none;
  font-size: 12.5px; color: var(--wn-sub);
}
.steps li {
  display: flex; align-items: center; gap: 6px;
  padding: 4px 10px; border-radius: 9999px;
  animation: wn-step 8s linear infinite both;
}
.steps li:nth-child(2) { animation-name: wn-step-2; }
.steps li:nth-child(3) { animation-name: wn-step-3; }
.steps b {
  width: 18px; height: 18px; border-radius: 50%;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 600;
  background: var(--wn-line); color: var(--wn-sub);
}
.text { padding: 14px 8px 0; text-align: center; }
.pill {
  display: inline-block;
  font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase;
  color: var(--wn-accent);
  background: color-mix(in srgb, var(--wn-accent) 14%, transparent);
  border-radius: 9999px; padding: 3px 10px;
}
h2 { margin: 10px 0 8px; font-size: 21px; line-height: 1.25; font-weight: 500; color: var(--wn-text); }
p { margin: 0 auto; max-width: 360px; font-size: 14.5px; line-height: 1.5; color: var(--wn-sub); }
.actions { display: flex; flex-direction: column; gap: 8px; padding: 20px 8px 0; }
.actions button {
  height: 42px; border-radius: 9999px; border: 0;
  font: inherit; font-size: 15px; font-weight: 500;
  cursor: pointer;
  transition: filter 120ms ease, background-color 120ms ease;
}
.act { background: var(--wn-accent); color: var(--wn-on-accent); }
.act:hover { filter: brightness(1.06); }
.dismiss { background: transparent; color: var(--wn-accent); }
.dismiss:hover { background: color-mix(in srgb, var(--wn-accent) 10%, transparent); }
:host(.closing) .backdrop { animation: wn-fade-out 160ms ease-in both; }
:host(.closing) .card { animation: wn-sink 160ms ease-in both; }

/* ---- the picture ---- */
.pane { fill: var(--wn-pane); }
.frame { fill: none; stroke: var(--wn-line); }
.rail { fill: var(--wn-rail); }
.chip { fill: color-mix(in srgb, var(--wn-accent) 22%, transparent); }
.glyph { fill: var(--wn-sub); }
.glyph-ring { fill: none; stroke: var(--wn-sub); stroke-width: 1.8; }
.rule { stroke: var(--wn-line); stroke-width: 1.2; }
.ink { fill: var(--wn-sub); opacity: .55; }
.ink.strong { fill: var(--wn-text); opacity: .8; }
.ink.soft { opacity: .3; }
.search { fill: var(--wn-line); }
.sheet { fill: var(--wn-card); stroke: var(--wn-line); }
.me-a { fill: #ffbc38; }
.me-b { fill: #53bdeb; }
.me-head { fill: rgba(255, 255, 255, .85); stroke: none; }
.ring { fill: none; stroke: var(--wn-accent); stroke-width: 2; }
.badge-dot { fill: var(--wn-accent); stroke: var(--wn-rail); stroke-width: 1.5; }
.badge-text { fill: var(--wn-on-accent); font-size: 7px; font-weight: 700; text-anchor: middle; font-family: inherit; }
.plus-ground { fill: transparent; }
.plus-mark { stroke: var(--wn-sub); stroke-width: 2; stroke-linecap: round; fill: none; }
.scan { fill: var(--wn-accent); opacity: .85; }
.tick-ground { fill: var(--wn-accent); }
.tick-mark { fill: none; stroke: #ffffff; stroke-width: 3.2; stroke-linecap: round; stroke-linejoin: round; }
.cursor-shape { fill: #ffffff; stroke: #111b21; stroke-width: 1.2; stroke-linejoin: round; }

.stage * { transform-box: fill-box; transform-origin: center; }
.cursor, .cursor * { transform-box: view-box; transform-origin: 0 0; }
.cursor      { animation: wn-cursor 8s cubic-bezier(.45, 0, .25, 1) infinite both; }
.cursor-shape{ animation: wn-press 8s linear infinite both; transform-box: fill-box; transform-origin: 2px 2px; }
.plus        { animation: wn-plus 8s cubic-bezier(.3, 1.4, .5, 1) infinite both; }
.plus-ground { animation: wn-plus-flash 8s linear infinite both; }
.qr          { animation: wn-qr 8s cubic-bezier(.2, .9, .3, 1.1) infinite both; }
.scan        { animation: wn-scan 8s ease-in-out infinite both; transform-box: view-box; }
.tick        { animation: wn-tick 8s cubic-bezier(.3, 1.6, .5, 1) infinite both; }
.rows-a      { animation: wn-rows-a 8s linear infinite both; }
.rows-b      { animation: wn-rows-b 8s linear infinite both; }
.acct-b      { animation: wn-acct-b 8s cubic-bezier(.3, 1.6, .5, 1) infinite both; }
.ring-a      { animation: wn-ring-a 8s linear infinite both; }
.ring-b      { animation: wn-ring-b 8s linear infinite both; }
.badge       { animation: wn-badge 8s cubic-bezier(.3, 1.8, .5, 1) infinite both; }

@keyframes wn-fade { from { opacity: 0; } }
@keyframes wn-fade-out { to { opacity: 0; } }
@keyframes wn-rise { from { opacity: 0; transform: translateY(14px) scale(.96); } }
@keyframes wn-sink { to { opacity: 0; transform: translateY(8px) scale(.97); } }

@keyframes wn-cursor {
  0%   { transform: translate(250px, 168px); }
  11%  { transform: translate(44px, 156px); }
  16%  { transform: translate(44px, 156px); }
  26%  { transform: translate(300px, 150px); }
  54%  { transform: translate(300px, 150px); }
  62%  { transform: translate(44px, 134px); }
  68%  { transform: translate(44px, 134px); }
  80%  { transform: translate(230px, 172px); }
  100% { transform: translate(250px, 168px); }
}
@keyframes wn-press {
  0%, 12%, 15%, 63%, 66%, 100% { transform: scale(1); }
  13.5%, 64.5% { transform: scale(.82); }
}
@keyframes wn-plus {
  0%, 47%   { transform: translateY(0); }
  52%, 92%  { transform: translateY(22px); }
  97%, 100% { transform: translateY(0); }
}
@keyframes wn-plus-flash {
  0%, 12.5%, 17%, 100% { fill: transparent; }
  13.5% { fill: color-mix(in srgb, var(--wn-accent) 35%, transparent); }
}
@keyframes wn-qr {
  0%, 15%   { opacity: 0; transform: scale(.9); }
  20%, 46%  { opacity: 1; transform: scale(1); }
  50%, 100% { opacity: 0; transform: scale(.96); }
}
@keyframes wn-scan {
  0%, 20%  { transform: translateY(0); opacity: 0; }
  21%      { opacity: .85; }
  30%      { transform: translateY(72px); }
  39%      { transform: translateY(0); }
  41%      { transform: translateY(0); opacity: .85; }
  42%, 100%{ transform: translateY(0); opacity: 0; }
}
@keyframes wn-tick {
  0%, 41%  { opacity: 0; transform: scale(0); }
  44%      { opacity: 1; transform: scale(1.12); }
  46%      { opacity: 1; transform: scale(1); }
  49%, 100%{ opacity: 0; transform: scale(1); }
}
@keyframes wn-rows-a {
  0%, 14%   { opacity: 1; }
  18%, 63%  { opacity: 0; }
  67%, 100% { opacity: 1; }
}
@keyframes wn-rows-b {
  0%, 48%   { opacity: 0; }
  52%, 63%  { opacity: 1; }
  66%, 100% { opacity: 0; }
}
@keyframes wn-acct-b {
  0%, 47%   { opacity: 0; transform: scale(0); }
  52%, 92%  { opacity: 1; transform: scale(1); }
  97%, 100% { opacity: 0; transform: scale(0); }
}
@keyframes wn-ring-a {
  0%, 48%   { opacity: 1; }
  50%, 64%  { opacity: 0; }
  66%, 100% { opacity: 1; }
}
@keyframes wn-ring-b {
  0%, 49%   { opacity: 0; }
  52%, 64%  { opacity: 1; }
  66%, 100% { opacity: 0; }
}
@keyframes wn-badge {
  0%, 70%   { opacity: 0; transform: scale(0); }
  73%, 92%  { opacity: 1; transform: scale(1); }
  95%, 100% { opacity: 0; transform: scale(0); }
}
@keyframes wn-step {
  0%, 18%   { background: color-mix(in srgb, var(--wn-accent) 16%, transparent); color: var(--wn-text); }
  21%, 100% { background: transparent; color: var(--wn-sub); }
}
@keyframes wn-step-2 {
  0%, 18%   { background: transparent; color: var(--wn-sub); }
  21%, 47%  { background: color-mix(in srgb, var(--wn-accent) 16%, transparent); color: var(--wn-text); }
  50%, 100% { background: transparent; color: var(--wn-sub); }
}
@keyframes wn-step-3 {
  0%, 47%   { background: transparent; color: var(--wn-sub); }
  50%, 94%  { background: color-mix(in srgb, var(--wn-accent) 16%, transparent); color: var(--wn-text); }
  98%, 100% { background: transparent; color: var(--wn-sub); }
}

/* Reduced motion: stand still on the frame with both accounts in the rail. */
@media (prefers-reduced-motion: reduce) {
  .backdrop, .card, :host(.closing) .backdrop, :host(.closing) .card { animation: none; }
  .stage *, .steps li { animation-play-state: paused !important; animation-delay: -5.9s !important; }
}
`;

/* Whether the page is drawn dark, from what is actually painted behind the
   chat list: the fallbacks follow it, and WhatsApp's own colours win where
   they are set. */
const isDark = view => {
  try {
    const doc = view.document;
    const probe = doc.querySelector('#app') || doc.body;
    const colour = view.getComputedStyle(probe).backgroundColor || '';
    const [r, g, b] = (colour.match(/\d+(\.\d+)?/g) || []).map(Number);
    if ([r, g, b].some(v => Number.isNaN(v) || v === undefined)) return false;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) < 128;
  } catch (e) { return false; }
};

const escape = text => String(text == null ? '' : text)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CLOSE = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">' +
  '<path d="M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4z" fill="currentColor"/></svg>';

/* The card for one announcement, ready to be attached: `onDone(acted)` when it
   is put away, by either button, Escape, the close button or a click outside. */
const build = (view, note, onDone) => {
  const doc = view.document;
  const host = doc.createElement('div');
  host.setAttribute(HOST, note.id);
  if (isDark(view)) host.classList.add('dark');
  const root = host.attachShadow({ mode: 'open' });
  const w = note.words || {};
  const steps = (w.steps || []).map((step, i) => `<li><b>${i + 1}</b>${escape(step)}</li>`).join('');
  /* The words are in the desktop's language and the page in WhatsApp's own, so
     the card runs the way its words do: in an Arabic WhatsApp the English ones
     had their steps in reverse and their full stop in front. */
  root.innerHTML =
    `<style>${CSS}</style>` +
    '<div class="backdrop" part="backdrop">' +
      `<div class="card" dir="auto" role="dialog" aria-modal="true" aria-labelledby="wn-title" aria-describedby="wn-body" tabindex="-1">` +
        `<div class="top">${STAGE()}` +
          `<button class="close" type="button" aria-label="${escape(w.close)}" title="${escape(w.close)}">${CLOSE}</button>` +
        '</div>' +
        (steps ? `<ol class="steps">${steps}</ol>` : '') +
        '<div class="text">' +
          (w.badge ? `<span class="pill">${escape(w.badge)}</span>` : '') +
          `<h2 id="wn-title">${escape(w.title)}</h2>` +
          `<p id="wn-body">${escape(w.body)}</p>` +
        '</div>' +
        '<div class="actions">' +
          (note.canAct ? `<button class="act" type="button">${escape(w.act)}</button>` : '') +
          `<button class="dismiss" type="button">${escape(w.dismiss)}</button>` +
        '</div>' +
      '</div>' +
    '</div>';

  let done = false;
  let closeTimer = 0;
  const previous = doc.activeElement;
  const finish = acted => {
    if (done) return;
    done = true;
    doc.removeEventListener('keydown', onKey, true);
    host.classList.add('closing');
    closeTimer = view.setTimeout(() => {
      host.remove();
      if (!acted && previous?.isConnected) previous.focus();
      onDone(acted);
    }, 170);
  };

  /* The keyboard stays in the card while it is up: Escape puts it away, Tab
     goes round its buttons, and nothing reaches WhatsApp's own shortcuts. */
  const onKey = event => {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); finish(false); return;
    }
    if (event.key === 'Tab') {
      const items = [...root.querySelectorAll('button')];
      if (!items.length) return;
      const at = items.indexOf(root.activeElement);
      const next = event.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length;
      event.preventDefault(); event.stopPropagation();
      items[next].focus();
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') return; // the focused button takes it
    event.stopPropagation();
  };
  doc.addEventListener('keydown', onKey, true);

  root.querySelector('.backdrop').addEventListener('mousedown', event => {
    if (event.target === event.currentTarget) finish(false);
  });
  root.querySelector('.close').addEventListener('click', () => finish(false));
  root.querySelector('.dismiss').addEventListener('click', () => finish(false));
  const act = root.querySelector('.act');
  if (act) act.addEventListener('click', () => finish(true));

  return {
    host,
    focus: () => { const first = act || root.querySelector('.dismiss'); if (first) first.focus(); },
    cancel: () => {
      done = true;
      view.clearTimeout(closeTimer);
      doc.removeEventListener('keydown', onKey, true);
      host.remove();
    },
  };
};

/* ------------------------------------------------------------- the timing */

const start = ({ send, on, log = () => {}, window: view = window }) => {
  const doc = view.document;
  let note = null;          // what the app asked to be announced, until it is up
  let card = null;
  let readySince = 0;
  let timer = 0;

  const signedIn = () => !!doc.querySelector('#pane-side');
  const visible = () => doc.visibilityState === 'visible';

  const tick = () => {
    timer = 0;
    if (!note || card) return;
    if (!doc.body || !signedIn() || !visible()) {
      readySince = 0;
    } else if (!readySince) {
      readySince = Date.now();
    } else if (Date.now() - readySince >= SETTLE_MS) {
      show();
      return;
    }
    timer = view.setTimeout(tick, readySince ? SETTLE_MS : POLL_MS);
  };

  const show = () => {
    const shown = note;
    note = null;
    card = build(view, shown, acted => {
      card = null;
      send('whats-new-done', { id: shown.id, acted });
    });
    doc.body.appendChild(card.host);
    card.focus();
    send('whats-new-shown', { id: shown.id });
    log('what\'s new: showing "' + shown.id + '"');
  };

  on('whats-new', next => {
    if (!next || typeof next.id !== 'string' || card) return;
    note = next;
    readySince = 0;
    if (!timer) timer = view.setTimeout(tick, POLL_MS);
  });

  /* The account moved behind another account or the lock. */
  on('whats-new-cancel', () => {
    note = null;
    readySince = 0;
    if (timer) { view.clearTimeout(timer); timer = 0; }
    if (card) { card.cancel(); card = null; }
  });

  doc.addEventListener('visibilitychange', () => {
    if (note && !card && !timer) timer = view.setTimeout(tick, POLL_MS);
  });
};

module.exports = { start, build, HOST, SETTLE_MS };
