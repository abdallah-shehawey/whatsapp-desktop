'use strict';

const assert = require('assert');
const { start } = require('../src/page/navigation.js');

const rig = ({ reduced = false, rtl = false, registry = true, beforeHtml = false, deferRestore = false, scheduled = false, preparation = false, scroll = null, farewell = false, blurred = false } = {}) => {
  const handlers = {};
  let update, selected, main = null, active = '', last = 'old', cancelled = 0;
  let layers = [], covered = false, back = false;
  let media = false, mediaSearch = false;
  let meList = null;
  let panelNodes = [], bodyReady = true;
  let messageKey = '';
  /* What WhatsApp's store says about the open chat's history, and how many
     rows the conversation draws. */
  let history = null, rowCount = 1;
  let animations = [], presses = 0, timers = [], frames = [], restores = 0;
  /* A conversation that scrolls, for the rigs that ask for one: where it opens
     (`scroll`, its metrics), clamped the way a browser clamps scrollTop. */
  const resizeObservers = [];
  /* Any observer of the page past the first, which is the one startup makes. */
  const mutationWatchers = [];
  let nextScroll = scroll;
  let clock = 1000;
  const restore = { cancelPendingLastActiveChatRestore: () => cancelled++,
    openLastActiveChatIfNotLocked: () => { restores++; return Promise.resolve(); } };
  const animatedElement = name => ({
    name, isConnected: true, attributes: {},
    setAttribute(key, value) { this.attributes[key] = value; },
    getAttribute(key) { return this.attributes[key] ?? null; },
    removeAttribute(key) { delete this.attributes[key]; },
    animate(frames, options) {
      const a = { target: this, frames, options, events: {}, cancel() { this.cancelled = true; this.playState = 'idle'; },
        addEventListener(type, fn) { this.events[type] = fn; } };
      if (preparation) {
        a.playState = 'running';
        a.pause = () => { a.playState = 'paused'; };
        a.play = () => { a.playState = 'running'; a.played = true; };
      }
      animations.push(a); return a;
    },
  });
  const list = animatedElement('list');
  list.firstElementChild = {};
  /* The chat list's filter row, and the pill it presses. */
  const filterRowPressing = id => {
    const row = { isConnected: true, pressed: id,
      contains: target => target === row || target?.row === row,
      querySelector: selector => selector.includes('aria-pressed="true"') && row.pressed ? { id: row.pressed } : null };
    return row;
  };
  let filterRow = filterRowPressing('all-filter');
  const sectionContainer = {};
  // Each button closes over its own selected state, just as aria-pressed does.
  const makeButton = icon => {
    const b = {
      getAttribute: () => selected === b ? 'true' : 'false',
      querySelectorAll: () => [{ textContent: icon }],
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 40, height: 40 }),
      contains: e => e === b,
      closest: selector => selector === 'button[aria-pressed]' ? b : null,
    };
    return b;
  };
  const chats = makeButton('wds-ic-chat-filled');
  const section = makeButton('wds-ic-communities');
  const other = makeButton('wds-ic-status');
  selected = chats;
  const root = { querySelectorAll: () => [chats, section, other], contains: e => e === chats || e === section || e === other };
  const mediaButton = makeButton('ic-close');
  const mediaPanel = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    getClientRects: () => [1],
    contains: el => el === mediaPanel,
    querySelectorAll: () => [mediaButton],
    querySelector: () => mediaSearch ? {} : null,
  };
  /* Only for the rigs that watch a chat being closed: the pane #main sits in,
     and nodes made the way a page makes them. */
  const pane = { name: 'pane', isConnected: true, kids: [],
    appendChild(node) { this.kids.push(node); node.parentNode = this; node.isConnected = true; return node; } };
  const node = tag => ({ ...animatedElement(tag), tag, style: {}, kids: [], isConnected: false,
    appendChild(kid) { this.kids.push(kid); kid.parentNode = this; return kid; },
    getBoundingClientRect: () => ({ left: 400, top: 0, width: 800, height: 700 }),
    remove() { this.isConnected = false; if (this.parentNode) this.parentNode.kids = this.parentNode.kids.filter(k => k !== this); } });
  const document = {
    ...(farewell ? { createElement: node } : {}),
    documentElement: beforeHtml ? null : { getAttribute: () => rtl ? 'rtl' : 'ltr' },
    querySelector: selector => selector === '#main' ? main
      : selector === '#pane-side' ? list
      : selector === '[data-testid="media-hub-modal"]' ? (media ? mediaPanel : null)
      : selector.includes('me-tab-drawer') ? meList
      : selector === '[data-testid="chatlist-header"]' ? root
      : selector === '[data-testid="chat_list_filters_row"]' ? filterRow
      : selector.includes('drawer-left') && back ? { querySelectorAll: () => [{ textContent: 'ic-arrow-back' }] } : null,
    querySelectorAll: selector => selector.startsWith('[data-testid="drawer-left"]') ? panelNodes : layers,
    elementFromPoint: () => covered ? {} : media ? mediaPanel : chats,
  };
  /* The blur, which goes by a mark, and by nothing out of the page. */
  if (blurred) document.body = { classList: { contains: name => name === 'wa-privacy-active' } };
  const view = {
    document,
    ...(blurred ? { getComputedStyle: el => ({
      filter: main && el.attributes['data-testid'] === 'msg-container' ? 'blur(8px)' : 'none' }) } : {}),
    performance: { now: () => clock },
    matchMedia: () => ({ matches: reduced }),
    addEventListener: (type, cb) => { handlers[type] = cb; },
    setTimeout: cb => timers.push(cb),
    ...(deferRestore || scheduled ? { requestAnimationFrame: cb => frames.push(cb) } : {}),
    ...(scroll ? { ResizeObserver: class {
      constructor(cb) { this.cb = cb; this.targets = []; resizeObservers.push(this); }
      observe(target) { this.targets.push(target); }
      disconnect() { this.disconnected = true; }
    } } : {}),
    MutationObserver: class {
      constructor(cb) { this.cb = cb; if (update) mutationWatchers.push(this); else update = cb; }
      observe(target, options) {
        if (this.cb === update) assert.equal(target, document, 'startup observes the document before html exists');
        else Object.assign(this, { target, options });
      }
      disconnect() { this.disconnected = true; }
    },
    require: name => {
      if (!registry) throw new Error('private module renamed');
      if (name === 'WAWebChatCollection') return { ChatCollection: { getActive: () => active
        ? { id: active, ...(history ? { msgs: { length: history.length, msgLoadState: history } } : {}) } : null } };
      if (name === 'WAWebSideNavButtonsActivityModel') return { setLastActiveChat: value => { last = value; } };
      if (name === 'WAWebOpenLastActiveChatAction') return restore;
      return null;
    },
  };
  start({ window: view, log() {}, press: button => {
    presses++;
    if (button === mediaButton) media = false;
    else selected = chats;
    update();
  } });
  const key = extra => {
    const e = { key: 'Escape', preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; }, ...extra };
    handlers.keydown(e);
    return e;
  };
  return {
    key, update,
    open: (id, replace = false, commit = true) => {
      document.documentElement ||= { getAttribute: () => rtl ? 'rtl' : 'ltr' };
      active = id;
      if (commit) messageKey = id;
      if (!main || replace) {
        const body = animatedElement('body'), messages = animatedElement('messages'), header = animatedElement('header'), footer = animatedElement('footer');
        messages.querySelector = () => ({ getAttribute: () => messageKey });
        messages.querySelectorAll = () => new Array(rowCount).fill({});
        if (nextScroll) {
          let top = 0;
          /* And its messages, 50px each down from the top of what it holds,
             drawn where its scroll puts them -- and, with `shift`, where a
             motion of the whole scroller puts both them and it. */
          const BOX_TOP = 64;
          const row = (y, id) => {
            const made = { y, id, isConnected: true,
              getBoundingClientRect: () => ({ top: BOX_TOP + messages.shift + made.y - top, height: 50 }) };
            made.tag = { getAttribute: () => made.id, closest: () => made };
            made.querySelector = () => made.tag;
            return made;
          };
          const rows = [];
          for (let y = 0; y + 50 <= nextScroll.height; y += 50) rows.push(row(y, 'm' + y / 50));
          Object.assign(messages, { scrollHeight: nextScroll.height, clientHeight: nextScroll.client,
            children: [{ name: 'rows' }], listeners: {}, shift: 0, rows, row,
            getBoundingClientRect: () => ({ top: BOX_TOP + messages.shift, height: messages.clientHeight }),
            querySelectorAll: selector => selector === '[role="row"]' ? rows.filter(r => r.isConnected) : [],
            querySelector: selector => {
              const wanted = /^\[data-id="(.*)"\]$/.exec(selector);
              if (!wanted) return { getAttribute: () => messageKey };
              const found = rows.find(r => r.isConnected && r.id === wanted[1]);
              return found ? found.tag : null;
            },
            addEventListener(type, fn) { this.listeners[type] = fn; },
            removeEventListener(type, fn) { if (this.listeners[type] === fn) delete this.listeners[type]; } });
          Object.defineProperty(messages, 'scrollTop', {
            get: () => top,
            set: value => { top = Math.max(0, Math.min(value, messages.scrollHeight - messages.clientHeight)); },
          });
          messages.scrollTop = nextScroll.top;
        }
        main = animatedElement('frame');
        main.querySelector = selector => selector.includes('conversation-panel-body') ? (bodyReady ? body : null)
          : selector.includes('conversation-panel-messages') ? (bodyReady ? messages : null)
          : selector === 'header > div' ? header : selector === 'footer > div' ? footer : null;
        if (farewell) {
          main.attributes.id = 'main';
          main.style = {};
          main.getBoundingClientRect = () => ({ left: 400, top: 0, width: 800, height: 700 });
          messages.attributes['data-testid'] = 'conversation-panel-messages';
          const composer = animatedElement('composer');
          Object.assign(composer.attributes, { contenteditable: 'true', role: 'textbox', 'data-testid': 'conversation-compose-box-input' });
          const row = animatedElement('row');
          Object.assign(row.attributes, { role: 'row', 'data-testid': 'msg-container' });
          for (const part of [messages, row, composer]) part.style = {};
          main.querySelectorAll = () => [messages, row, composer];
          main.parts = { messages, row, composer };
        }
      }
      update();
    },
    commitMessages: id => { messageKey = id; update(); },
    close: () => {
      const removed = main; main = null; active = '';
      if (removed && farewell) removed.isConnected = false;
      update([{ type: 'childList', ...(farewell ? { target: pane } : {}), removedNodes: removed ? [removed] : [] }]);
      return removed;
    },
    pane,
    leave: () => {
      handlers.click({ target: section });
      last = active; main = null; active = '';
      update(); // Native code closes the chat before switching aria-pressed.
      selected = section; update();
    },
    returnByClick: (restoreChat = false) => {
      handlers.click({ target: chats }); selected = chats;
      const pending = restoreChat ? restore.openLastActiveChatIfNotLocked() : null;
      update(); return pending;
    },
    nativeRestore: () => restore.openLastActiveChatIfNotLocked(),
    paint: () => { const pending = frames; frames = []; pending.forEach(cb => cb()); },
    hide: () => { document.visibilityState = 'hidden'; handlers.visibilitychange(); },
    mutate: target => update([{ type: 'childList', target }]),
    selectSection: () => { selected = section; update(); },
    addPanel: (placeholder = false, page = 'section-drawer', behind = false) => {
      const panel = animatedElement('panel');
      panel.closest = () => sectionContainer;
      panel.firstElementChild = animatedElement('panel-content');
      panel.page = page;
      panel.querySelector = () => panel.page === null ? null
        : { getAttribute: () => panel.page,
            matches: selector => selector.includes('loading-spinner') ? panel.page === 'loading-spinner' : placeholder };
      if (behind) panelNodes.push(panel); else panelNodes.unshift(panel);
      update(); return panel;
    },
    showPage: (panel, page) => { panel.page = page; update(); },
    pointer: () => handlers.pointerdown({}),
    later: ms => { clock += ms; },
    settle: () => animations.forEach(a => { if (a.playState !== 'idle') a.playState = 'finished'; }),
    removePanel: panel => { panel.isConnected = false; panelNodes = panelNodes.filter(p => p !== panel); update(); },
    setBodyReady: ready => { bodyReady = ready; update(); },
    setHistory: state => { history = state; },
    setRows: n => { rowCount = n; },
    clickSection: () => handlers.click({ target: section }),
    /* A click on something that is not the rail: a list's bare button, an
       item of the More lists menu in its own layer. */
    clickAside: () => handlers.click({ target: { closest: () => null } }),
    /* The row presses `id`, in the same commit as the rows it filters unless
       `rows` is false. */
    pressFilter: (id, rows = true) => {
      filterRow.pressed = id;
      update([{ type: 'attributes', attributeName: 'aria-pressed', target: { row: filterRow, closest: () => null } },
        ...(rows ? [{ type: 'childList', target: { closest: selector => selector.includes('#pane-side') ? list : null } }] : [])]);
    },
    /* The row taken down and mounted again, pressing `id`. */
    remountFilters: id => { filterRow.isConnected = false; filterRow = filterRowPressing(id); },
    listCommit: () => update([{ type: 'childList', target: { closest: selector => selector.includes('#pane-side') ? list : null } }]),
    clickOther: () => handlers.click({ target: other }),
    clickChats: () => handlers.click({ target: chats }),
    selectOther: () => { selected = other; update(); },
    setListReady: ready => { list.firstElementChild = ready ? {} : null; update(); },
    setLayer: on => { layers = on ? [{ contains: () => false, getBoundingClientRect: () => ({ width: 20, height: 20 }), getClientRects: () => [1] }] : []; },
    setMedia: on => { media = on; },
    setMediaSearch: on => { mediaSearch = on; },
    setMeList: on => {
      meList = on ? { getBoundingClientRect: () => ({ width: 400, height: 600 }), getClientRects: () => [1] } : null;
      layers = meList ? [meList] : [];
    },
    setCovered: on => { covered = on; },
    setBack: on => { back = on; },
    drain: () => { const pending = timers; timers = []; pending.forEach(cb => cb()); },
    messages: () => main && main.querySelector('[data-testid="conversation-panel-messages"]'),
    nextOpensAt: metrics => { nextScroll = metrics; },
    resize: () => resizeObservers.forEach(o => { if (!o.disconnected) o.cb([]); }),
    /* Something `px` taller from `from` down in what the conversation holds:
       every message from there on moves down by it, and nothing scrolls. */
    grow: (px, from = 0) => {
      const messages = main.querySelector('conversation-panel-messages');
      for (const r of messages.rows) if (r.y >= from) r.y += px;
      messages.scrollHeight += px;
    },
    /* A box the conversation gains as a child of its scroller. */
    arrive: child => {
      const messages = main.querySelector('conversation-panel-messages');
      messages.children.push(child);
      mutationWatchers.forEach(w => { if (!w.disconnected && w.target === messages) w.cb([{ type: 'childList', addedNodes: [child] }]); });
    },
    /* A message drawn again in a new element, in the same place. */
    redraw: id => {
      const messages = main.querySelector('conversation-panel-messages');
      const old = messages.rows.find(r => r.isConnected && r.id === id);
      old.isConnected = false;
      messages.rows.splice(messages.rows.indexOf(old) + 1, 0, messages.row(old.y, id));
    },
    get state() { return { last, cancelled, animations, presses, restores, resizeObservers, mutationWatchers }; },
  };
};

const r = rig();
r.open('a');
assert.deepEqual(r.state.animations.map(a => a.target.name), ['messages', 'header', 'footer'], 'the first opening keeps its lateral entrance without moving the frame or wallpaper');
r.update();
assert.equal(r.state.animations.length, 3, 'messages and timestamps do not replay entrance motion');
r.open('b');
assert.deepEqual(r.state.animations.slice(3).map(a => a.target.name), ['messages', 'header'], 'switching reuses the scroll layer and identity, keeping the body, frame and composer fixed');
assert.ok(r.state.animations.slice(0, 3).every(a => a.cancelled), 'rapid switches cancel the first entrance');
r.open('b');
assert.equal(r.state.animations.length, 5, 'clicking the current chat does not replay its animation');
r.open('c', true);
assert.equal(r.state.animations.length, 7, 'a replacement #main uses the same quiet swap as a reused #main');
assert.ok(r.state.animations.slice(3, 5).every(a => a.cancelled), 'a rapid swap cancels the previous content reveal');
r.leave();
assert.equal(r.state.last, 'c', 'leaving Chats preserves the still-open chat');
r.drain();
assert.equal(r.state.last, 'c', 'settling another tab preserves its return target');
let e = r.key({ defaultPrevented: true });
assert.ok(e.prevented && e.stopped && r.state.presses === 1, 'one Escape returns even when native code prevented it');
r.open('b');
r.close();
assert.equal(r.state.last, null, 'manual close clears the restore target');
assert.ok(r.state.cancelled >= 2, 'manual close cancels an asynchronous restore');
r.selectSection();
r.key();
assert.equal(r.state.last, null, 'Escape does not revive a closed chat');
r.selectSection();
r.returnByClick();
assert.equal(r.state.last, null, 'clicking Chats also respects manual close');
r.selectSection();
for (const guard of ['setLayer', 'setCovered', 'setBack']) {
  r[guard](true);
  const before = r.state.presses;
  assert.ok(!r.key().stopped && r.state.presses === before, guard + ' keeps Escape with the foreground layer');
  r[guard](false);
}
for (const modifiers of [{ repeat: true }, { isComposing: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }])
  assert.ok(!r.key(modifiers).stopped, 'modified/repeated Escape does not navigate');
const reduced = rig({ reduced: true });
reduced.open('a');
assert.equal(reduced.state.animations.length, 0, 'reduced motion disables chat entrance');
reduced.selectSection();
assert.ok(reduced.key().stopped, 'reduced motion still allows navigation');
const rtl = rig({ rtl: true });
rtl.open('a');
assert.equal(rtl.state.animations[1].frames[0].transform, 'translate3d(-14px, 0, 0)', 'Arabic entrance follows the interface direction');
const fallback = rig({ registry: false });
fallback.open('a'); fallback.close(); fallback.selectSection();
assert.ok(fallback.key().stopped, 'navigation still works if private WhatsApp modules disappear');
const modal = rig();
modal.setMedia(true);
assert.ok(modal.key({ defaultPrevented: true }).stopped, 'Media closes on its first Escape while Chats remains selected');
assert.equal(modal.state.presses, 1);
modal.setMedia(true); modal.setLayer(true);
assert.ok(!modal.key().stopped, 'a menu in Media receives Escape before the modal');
modal.setLayer(false); modal.setMediaSearch(true);
assert.ok(!modal.key().stopped, 'search in Media receives Escape before the modal');
const me = rig();
me.selectSection(); me.setMeList(true);
assert.ok(me.key().stopped, 'the permanent You list is a section, not a popup layer');
const early = rig({ beforeHtml: true });
early.open('a');
assert.equal(early.state.animations.length, 3, 'the first chat animates after document-start without an html root');
const delayed = rig();
delayed.setBodyReady(false); delayed.open('a');
assert.equal(delayed.state.animations.length, 0, 'an incomplete mount does not animate an empty frame');
delayed.setBodyReady(true);
assert.equal(delayed.state.animations.length, 3, 'motion starts when the conversation content commits');
delayed.close(); delayed.setBodyReady(false); delayed.open('b'); delayed.close(); delayed.setBodyReady(true);
assert.equal(delayed.state.animations.length, 3, 'closing a pending chat cannot replay a stale entrance');
const sections = rig();
sections.selectSection();
const firstPanel = sections.addPanel();
assert.equal(firstPanel.attributes['data-wa-navigation-panel'], 'active');
assert.equal(sections.state.animations.at(-1).target, firstPanel,
  'the panel itself moves: positioned and drawer-sized, it is a box the compositor takes whole');
sections.update();
assert.equal(sections.state.animations.length, 1, 'section content mutations do not replay its entrance');
sections.showPage(firstPanel, 'calls-tab-drawer');
assert.equal(sections.state.animations.length, 1,
  'a loading page turning into the section while its reveal runs joins that reveal instead of fading in twice');
sections.settle(); sections.later(2000);
sections.showPage(firstPanel, 'section-drawer');
assert.equal(sections.state.animations.length, 1, 'WhatsApp swapping a page by itself, long after any input, is not animated');
sections.pointer(); sections.later(65);
sections.showPage(firstPanel, 'account-settings-drawer');
assert.equal(sections.state.animations.length, 2, 'a settings page the owner opened inside the same panel gets its own reveal');
sections.update();
assert.equal(sections.state.animations.length, 2, 'a page filling in under the same test id keeps the reveal already running');
sections.settle(); sections.later(500); sections.key({ key: 'Tab' }); sections.later(70);
sections.showPage(firstPanel, 'section-drawer');
assert.equal(sections.state.animations.length, 3, 'Back from a key is a page change too');
/* Where WhatsApp slides the page in itself -- measured on Account, Privacy
   and the rest -- a reveal on top put the panel at opacity 0 for a frame. */
{
  const slide = (target, transform = 'translateX(100%)', iterations = 1, duration = 300) => ({
    playState: 'running',
    effect: { target, getTiming: () => ({ iterations, duration }),
      getKeyframes: () => [{ transform }, { transform: 'translateX(0%)' }] },
  });
  const page = {};
  sections.settle(); sections.pointer(); sections.later(40);
  firstPanel.getAnimations = () => [slide(page)];
  sections.showPage(firstPanel, 'privacy-settings-drawer');
  assert.equal(sections.state.animations.length, 3, 'a page WhatsApp is already sliding in gets no reveal of ours over it');
  sections.pointer(); sections.later(40);
  firstPanel.getAnimations = () => [slide(page, 'rotate(360deg)', Infinity, 2000)];
  sections.showPage(firstPanel, 'chats-settings-drawer');
  assert.equal(sections.state.animations.length, 4, 'a spinner turning in the page is not a slide');
  sections.settle(); sections.pointer(); sections.later(40);
  firstPanel.getAnimations = () => [slide(firstPanel)];
  sections.showPage(firstPanel, 'section-drawer');
  assert.equal(sections.state.animations.length, 5, 'and neither is a motion of the panel itself');
  delete firstPanel.getAnimations;
}
const profilePanel = sections.addPanel();
assert.equal(firstPanel.attributes['data-wa-navigation-panel'], 'inactive', 'a nested page retires the prior wrapper even with the same rail selection');
assert.equal(profilePanel.attributes['data-wa-navigation-panel'], 'active', 'the nested page gets its own reveal');
sections.key();
assert.equal(firstPanel.attributes['data-wa-navigation-panel'], 'inactive', 'returning to Chats hides the retiring section before native unmount');
assert.ok(sections.state.animations.slice(0, 3).every(a => a.cancelled || a.playState === 'finished'), 'returning during a section reveal cancels it');
sections.selectSection();
const secondPanel = sections.addPanel();
assert.equal(secondPanel.attributes['data-wa-navigation-panel'], 'active', 'reopening a section gets a fresh reveal');
const secondAnimation = sections.state.animations.at(-1);
sections.removePanel(secondPanel);
assert.ok(secondAnimation.cancelled, 'removing an animated section cancels its motion');
assert.equal(profilePanel.attributes['data-wa-navigation-panel'], 'active', 'a retained page becomes visible again when returning from a nested page');
const holding = rig();
holding.selectSection();
const youPanel = holding.addPanel(false, 'me-tab-drawer');
const incoming = holding.addPanel(false, null);
assert.equal(youPanel.attributes['data-wa-navigation-panel'], 'active',
  'an empty incoming wrapper leaves the page it replaces on screen: no blank frames before Profile');
assert.ok(!incoming.attributes['data-wa-navigation-panel'], 'and takes nothing over until it has a page');
holding.showPage(incoming, 'profile-drawer');
assert.equal(youPanel.attributes['data-wa-navigation-panel'], 'inactive');
assert.equal(incoming.attributes['data-wa-navigation-panel'], 'active');
assert.equal(holding.state.animations.at(-1).target, incoming, 'Profile is revealed the moment its page exists');
const returning = rig({ deferRestore: true });
returning.open('a'); returning.paint(); returning.leave(); returning.paint();
returning.returnByClick(true);
assert.equal(returning.state.restores, 1,
  'the conversation is restored in the same task as the tab change, as WhatsApp does it: deferred, its rebuild landed in the middle of the list reveal');
returning.paint();
assert.equal(returning.state.animations.at(-1).options.duration, 220, 'Chats uses the same duration as the other sections');
assert.equal(returning.state.animations.at(-1).frames[0].opacity, 0, 'Chats gets the full section reveal');
const lateList = rig();
lateList.setListReady(false); lateList.selectSection(); lateList.returnByClick();
assert.equal(lateList.state.animations.length, 0, 'a loading list does not consume the return animation');
lateList.setListReady(true);
assert.equal(lateList.state.animations.length, 1, 'Chats reveals when its content is ready');
lateList.mutate({ closest: () => ({}) });
assert.equal(lateList.state.animations.length, 1, 'a preview update does not restart navigation');
const batched = rig({ scheduled: true });
batched.open('a'); batched.open('b'); batched.update();
assert.equal(batched.state.animations.length, 0, 'separate commits wait for a single paint');
batched.paint();
assert.equal(batched.state.animations.length, 3, 'only the final conversation gets an entrance');
batched.open('c'); batched.close(); batched.paint();
assert.equal(batched.state.animations.length, 3, 'closing before paint cancels a pending entrance');
batched.selectSection(); batched.addPanel(); batched.returnByClick(); batched.paint();
assert.equal(batched.state.animations.filter(a => a.target.name === 'panel').length, 0,
  'a section abandoned before paint never animates over Chats');
const prepared = rig({ scheduled: true, preparation: true });
prepared.open('a'); prepared.paint();
assert.ok(prepared.state.animations.every(a => a.playState === 'paused'), 'the first layout prepares the scroll layer before starting the reveal');
prepared.paint();
assert.ok(prepared.state.animations.every(a => a.played), 'the reveal starts after its prepared frame');
prepared.open('b'); prepared.paint(); prepared.hide(); prepared.paint();
assert.ok(prepared.state.animations.slice(3).every(a => a.cancelled && !a.played),
  'hiding during preparation settles content instead of replaying a stale reveal on return');
const staged = rig();
staged.open('a'); staged.open('b', false, false);
assert.equal(staged.state.animations.length, 3, 'an early active-model change cannot animate the old messages');
staged.commitMessages('b');
assert.equal(staged.state.animations.length, 5, 'the newly committed conversation gets exactly one reveal');
staged.open('b', true);
assert.equal(staged.state.animations.length, 5, 'a second DOM mount for the same chat does not replay the reveal');
staged.open('c', false, false); staged.close(); staged.commitMessages('c');
assert.equal(staged.state.animations.length, 5, 'closing between model selection and message commit cancels the reveal');
const background = rig();
background.selectSection(); background.addPanel(true);
assert.equal(background.state.animations.length, 0, 'a full-size welcome background is never promoted for a tab reveal');
const rapidClose = rig({ scheduled: true });
rapidClose.open('a'); rapidClose.paint(); rapidClose.close();
assert.equal(rapidClose.state.last, null, 'a closed chat is forgotten before visual reconciliation paints');
rapidClose.leave(); rapidClose.returnByClick(); rapidClose.paint();
assert.ok(!rapidClose.state.last, 'closing then changing tabs before paint cannot revive the conversation');
/* WhatsApp's own motion of a panel -- the 50ms fade, the 300ms slide on
   Channels -- goes through with no duration and no fill, so the reveal is the
   only animation of that panel and the compositor takes it whole. Anything
   else that animates is untouched. */
{
  const calls = [];
  class FakeElement {
    constructor(panel) { this.panel = panel; }
    matches() { return this.panel; }
  }
  FakeElement.prototype.animate = function (frames, options) {
    calls.push({ target: this, frames, options });
    return { cancel() {}, playState: 'running' };
  };
  start({ log() {}, press() {}, window: {
    Element: FakeElement,
    document: { documentElement: null, querySelector: () => null, querySelectorAll: () => [] },
    matchMedia: () => ({ matches: false }),
    addEventListener() {}, setTimeout() {},
    MutationObserver: class { observe() {} },
  } });
  const panel = new FakeElement(true), other = new FakeElement(false);
  panel.animate([{ opacity: '0.5' }, { opacity: '1' }],
                { duration: 50, delay: 0, easing: 'cubic-bezier(0.14, 0.62, 0.33, 0.9)', fill: 'forwards' });
  assert.deepEqual([calls[0].options.duration, calls[0].options.fill, calls[0].options.easing],
    [0, 'none', 'cubic-bezier(0.14, 0.62, 0.33, 0.9)'], 'the native panel fade finishes on the spot and leaves no value behind');
  other.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 50, fill: 'forwards' });
  assert.equal(calls[1].options.duration, 50, 'a fade on anything that is not a panel is left to WhatsApp');
  panel.animate([{ transform: 'translateX(-100%)' }, { transform: 'translateX(0%)' }],
                { duration: 300, delay: 0, easing: 'cubic-bezier(0.1, 0.82, 0.25, 1)', fill: 'forwards' });
  assert.deepEqual([calls[2].options.duration, calls[2].options.fill], [0, 'none'],
    'the native slide Channels gets is quieted the same way: two transforms on one panel put the reveal on the main thread');
  panel.animate([{ maxHeight: '0px' }, { maxHeight: '90px' }], { duration: 120 });
  assert.equal(calls[3].options.duration, 120, 'an animation of anything but motion is not the panel transition, and is left alone');
  panel.animate({ opacity: [0.5, 1] }, 50);
  assert.deepEqual(calls[4].options, { duration: 0, fill: 'none' }, 'the property-indexed form with a bare duration is the same fade');
}

/* The chat list's filters swap the list in one frame. The list rises in on
   the commit that changes its rows -- not on the click -- and whichever list
   it is, wherever it was picked: the pill the row presses says which. */
{
  const filters = rig();
  filters.listCommit();
  assert.equal(filters.state.animations.length, 0, 'the list changing by itself -- a preview, a tick -- does not move it');
  filters.clickAside();
  assert.equal(filters.state.animations.length, 0, 'nothing moves on the click itself, before the next list is there');
  filters.pressFilter('label_item_1');
  assert.deepEqual(filters.state.animations.map(a => a.target.name), ['list'], 'the filtered list rises in when its rows land');
  assert.deepEqual(filters.state.animations[0].frames[0], { transform: 'translate3d(0, 6px, 0)', opacity: 0 });
  filters.listCommit();
  assert.equal(filters.state.animations.length, 1, 'once: the rows filling in afterwards do not replay it');
  filters.clickAside();
  filters.pressFilter('label_item_4');
  assert.equal(filters.state.animations.length, 2,
    'a list of the owner\'s, a bare button with no chip wrapper (Follow up), rises the same');
  filters.clickAside();
  filters.pressFilter('label_item_6');
  assert.equal(filters.state.animations.length, 3, 'and so does one picked from the More lists menu');
  filters.pressFilter('label_item_6');
  assert.equal(filters.state.animations.length, 3, 'the filter already chosen, clicked again, changes nothing and moves nothing');
  filters.pressFilter('all-filter', false);
  filters.later(100);
  filters.listCommit();
  assert.equal(filters.state.animations.length, 4, 'rows a commit behind their pill still rise');
  filters.pressFilter('label_item_2', false);
  filters.later(1000);
  filters.listCommit();
  assert.equal(filters.state.animations.length, 4, 'a list that changes long after its pill is not the filter\'s');
  filters.remountFilters('label_item_3');
  filters.listCommit();
  assert.equal(filters.state.animations.length, 4, 'a row mounted afresh is only read: nothing was switched');
  filters.pressFilter('label_item_1');
  assert.equal(filters.state.animations.length, 5, 'and the row it was read from switches with a rise again');
}

/* The Chats tab's own drawers -- New chat, Archived, Starred messages -- are
   panels of the same drawer, and nothing of navigation.js moves them:
   WhatsApp's slide is all the motion they have, and it goes through as given.
   Measured 2026-12-12: quieted with the sections', New chat came up and went
   in a single frame. */
{
  const calls = [];
  const handlers = {};
  class FakeElement { matches() { return true; } }
  FakeElement.prototype.animate = function (frames, options) {
    calls.push({ frames, options });
    return { cancel() {}, playState: 'running' };
  };
  let selected = null;
  const button = icon => {
    const b = { getAttribute: () => selected === b ? 'true' : 'false',
      querySelectorAll: () => [{ textContent: icon }],
      closest: selector => selector === 'button[aria-pressed]' ? b : null };
    return b;
  };
  const chatsButton = button('wds-ic-chat-filled'), statusButton = button('wds-ic-status');
  selected = chatsButton;
  const root = { querySelectorAll: () => [chatsButton, statusButton],
    contains: el => el === chatsButton || el === statusButton };
  start({ log() {}, press() {}, window: {
    Element: FakeElement,
    document: { documentElement: null, querySelectorAll: () => [],
      querySelector: selector => selector === '[data-testid="chatlist-header"]' ? root : null },
    matchMedia: () => ({ matches: false }),
    addEventListener: (type, cb) => { handlers[type] = cb; }, setTimeout() {},
    MutationObserver: class { observe() {} },
  } });
  const drawer = new FakeElement();
  const slide = [{ transform: 'translateX(-100%)' }, { transform: 'translateX(0%)' }];
  const native = { duration: 300, delay: 0, easing: 'cubic-bezier(0.1, 0.82, 0.25, 1)', fill: 'forwards' };
  drawer.animate(slide, native);
  assert.deepEqual(calls[0].options, native, 'New chat slides in as WhatsApp slides it');
  drawer.animate([...slide].reverse(), native);
  assert.deepEqual(calls[1].options, native, 'and slides back out the same way');
  handlers.click({ target: statusButton });
  drawer.animate(slide, native);
  assert.deepEqual([calls[2].options.duration, calls[2].options.fill], [0, 'none'],
    'a section asked for from Chats is quieted from the click, before aria-pressed moves');
}

/* A section's first visit. WhatsApp stands its loading drawer in for a
   section whose code is still coming -- 40-80ms with the code in the page --
   and on Channels and Communities an empty wrapper, with the old section
   already taken down. Measured: the spinner flashed, and between two sections
   the chat list showed through for 60-130ms. */
{
  const quick = rig();
  quick.clickSection(); quick.selectSection();
  const spinner = quick.addPanel(false, 'loading-spinner');
  assert.equal(spinner.attributes['data-wa-navigation-panel'], 'waiting', 'the loading drawer is kept out of sight');
  assert.equal(quick.state.animations.length, 0, 'and nothing moves for it');
  quick.later(60); quick.showPage(spinner, 'status-tab-drawer');
  assert.equal(spinner.attributes['data-wa-navigation-panel'], 'active');
  assert.equal(quick.state.animations.at(-1).target, spinner, 'the section is revealed the moment it replaces the stand-in');

  const slow = rig();
  slow.clickSection(); slow.selectSection();
  const loading = slow.addPanel(false, 'loading-spinner');
  slow.later(320); slow.drain();
  assert.equal(loading.attributes['data-wa-navigation-panel'], 'active', 'a loading drawer still up after its grace is shown');
  assert.equal(slow.state.animations.length, 0, 'standing still: a spinner fading in is two motions for one wait');
  slow.later(1500); slow.showPage(loading, 'status-tab-drawer');
  assert.equal(slow.state.animations.length, 1, 'the section it stood in for gets its reveal however long it took');

  const between = rig();
  between.clickSection(); between.selectSection();
  const status = between.addPanel(false, 'status-tab-drawer');
  between.clickOther(); between.removePanel(status); between.selectOther();
  const empty = between.addPanel(false, null);
  assert.equal(empty.attributes['data-wa-navigation-panel'], 'pending',
    'between two sections the surface is held: the chat list never shows through on the way');
  between.showPage(empty, 'newsletter-tab-drawer');
  assert.equal(empty.attributes['data-wa-navigation-panel'], 'active');
  assert.equal(between.state.animations.at(-1).target, empty);

  const fromChats = rig();
  fromChats.clickSection(); fromChats.selectSection();
  const blank = fromChats.addPanel(false, null);
  assert.ok(!blank.attributes['data-wa-navigation-panel'],
    'from Chats an empty wrapper takes nothing over: the list the eye is on stays until the section is there');

  const kept = rig();
  kept.clickSection(); kept.selectSection();
  const old = kept.addPanel(false, 'status-tab-drawer');
  kept.clickOther(); kept.selectOther();
  assert.equal(old.attributes['data-wa-navigation-panel'], 'active', 'the page on screen stays while the next is being built');
  const next = kept.addPanel(false, 'newsletter-tab-drawer');
  assert.equal(old.attributes['data-wa-navigation-panel'], 'inactive', 'and goes in the frame the next one is up');
  assert.equal(next.attributes['data-wa-navigation-panel'], 'active');

  const stuck = rig();
  stuck.clickSection(); stuck.selectSection();
  stuck.clickOther(); stuck.selectOther();
  const late = stuck.addPanel(false, null);
  assert.equal(late.attributes['data-wa-navigation-panel'], 'pending');
  stuck.later(800); stuck.drain();
  assert.equal(late.attributes['data-wa-navigation-panel'], 'active', 'nothing is held for long: whatever is there is shown');

  /* A wrapper seen first behind the page on screen, then left in front when
     that page goes: its wait is timed from then, and ends. */
  const sibling = rig();
  sibling.clickSection(); sibling.selectSection();
  const shown = sibling.addPanel(false, 'status-tab-drawer');
  const behind = sibling.addPanel(false, 'loading-spinner', true);
  assert.equal(behind.attributes['data-wa-navigation-panel'], 'inactive');
  sibling.removePanel(shown);
  assert.equal(behind.attributes['data-wa-navigation-panel'], 'pending',
    'the page it stood behind gone, the surface is held rather than the chat list shown');
  sibling.later(320); sibling.drain();
  assert.equal(behind.attributes['data-wa-navigation-panel'], 'active', 'and its grace runs out like any other');

  /* A section that never draws in these drawers does not leave the old one
     standing over it. */
  const elsewhere = rig();
  elsewhere.clickSection(); elsewhere.selectSection();
  const stays = elsewhere.addPanel(false, 'status-tab-drawer');
  elsewhere.clickOther(); elsewhere.selectOther();
  assert.equal(stays.attributes['data-wa-navigation-panel'], 'active');
  elsewhere.later(800); elsewhere.drain();
  assert.equal(stays.attributes['data-wa-navigation-panel'], 'inactive', 'past the longest hold the old section goes');
}

/* Media and Send feedback are buttons of the rail that open a window of their
   own: the section they are pressed in stays the selected one. Waited for like
   a section on its way, they took that section down 0.7s later, and neither
   closing the window nor pressing its button brought it back. */
{
  const state = panel => panel.attributes['data-wa-navigation-panel'];
  const media = rig();
  media.clickSection(); media.selectSection();
  const list = media.addPanel(false, 'status-tab-drawer');
  media.settle();
  const before = media.state.animations.length;
  media.clickOther(); media.setMedia(true); media.update();
  assert.equal(state(list), 'active');
  media.later(800); media.drain();
  assert.equal(state(list), 'active', 'the section Media was opened from is still there under it');
  media.later(5000); media.drain(); media.setMedia(false); media.update();
  assert.equal(state(list), 'active', 'and when it is closed');
  assert.equal(media.state.animations.length, before, 'without a second entrance');
  media.clickSection(); media.update();
  assert.equal(state(list), 'active', 'and when its own button is pressed again');
  media.clickOther(); media.removePanel(list); media.selectOther();
  const next = media.addPanel(false, 'newsletter-tab-drawer');
  assert.equal(state(next), 'active', 'a section that does come is still brought in');
  assert.equal(media.state.animations.at(-1).target, next);

  /* From the Chats tab, with one of its own drawers open. */
  const chats = rig();
  const newChat = chats.addPanel(false, 'new-chat-drawer');
  assert.ok(!state(newChat), 'a drawer of the Chats tab is WhatsApp\'s to move');
  chats.clickOther(); chats.update();
  chats.later(800); chats.drain(); chats.drain();
  assert.ok(!state(newChat), 'and is left alone by a Media window opened over it');
  assert.equal(chats.state.animations.length, 0);
  chats.pressFilter('unread-filter');
  assert.equal(chats.state.animations.length, 1, 'the Chats tab moves as it did before');

  /* A page with something unsaved in it: Chats is asked for, WhatsApp asks
     first, and the owner stays. */
  const unsaved = rig();
  unsaved.clickSection(); unsaved.selectSection();
  const page = unsaved.addPanel(false, 'profile-drawer');
  unsaved.clickChats(); unsaved.update();
  assert.equal(state(page), 'inactive', 'on the way to Chats the page is not left standing over the list');
  unsaved.later(800); unsaved.drain(); unsaved.drain();
  assert.equal(state(page), 'active', 'a page that was kept after all is put back');
}

/* A conversation whose history is still on its way. WhatsApp keeps one
   message per chat in memory and reads the rest as the chat opens. The
   messages used to wait out of sight for it, and that wait was the hang the
   owner saw on every first open: 250-460ms of an empty conversation under its
   header, measured. They rise at once now, on whatever the chat has. */
{
  const idle = { isLoadingEarlierMsgs: false, isLoadingRecentMsgs: false, isLoadingAroundMsgs: false, noEarlierMsgs: false };
  const coming = rig({ scheduled: true, preparation: true });
  coming.setHistory({ ...idle, length: 1, isLoadingEarlierMsgs: true }); coming.setRows(1);
  coming.open('a'); coming.paint();
  const [messages, ...rest] = coming.state.animations;
  assert.equal(messages.target.name, 'messages');
  assert.deepEqual(messages.frames[0], { transform: 'translate3d(0, 10px, 0)', opacity: 0 },
    'the messages rise into place from below');
  assert.deepEqual(rest.map(a => a.target.name), ['header', 'footer']);
  coming.paint();
  assert.ok(messages.played, 'a history still loading holds nothing back: the rise starts with the next frame');
  assert.ok(rest.every(a => a.played), 'the header and composer move with it');
  coming.setHistory({ ...idle, length: 22 }); coming.setRows(22); coming.paint();
  assert.equal(coming.state.animations.length, 3, 'the history landing later is no second entrance');

  const switching = rig({ scheduled: true, preparation: true });
  switching.setHistory({ ...idle, length: 51 }); switching.open('a'); switching.paint(); switching.paint();
  switching.setHistory({ ...idle, length: 1, isLoadingEarlierMsgs: true }); switching.open('b'); switching.paint();
  const swap = switching.state.animations.slice(3);
  assert.deepEqual(swap.map(a => a.target.name), ['messages', 'header']);
  assert.deepEqual(swap[0].frames[0], { transform: 'translate3d(0, 10px, 0)', opacity: 0 },
    'a switch rises the same way, loaded or not');
  switching.paint();
  assert.ok(swap[0].played, 'and is never held for its history');
  switching.open('c'); switching.paint();
  assert.ok(swap.every(a => a.cancelled), 'a rapid switch cancels the entrance it interrupts');

  const hidden = rig({ scheduled: true, preparation: true });
  hidden.setHistory({ ...idle, length: 1 }); hidden.open('a'); hidden.paint(); hidden.hide();
  assert.ok(hidden.state.animations[0].cancelled, 'a window going away before the first frame shows the messages as they are');
}

/* WhatsApp keeps a conversation at its bottom as it grows -- the ticks under
   the owner's own last message and a reaction under a bubble are both drawn
   after the first frame -- but not while the conversation is moving.
   Measured on the live client: the rise left the last message 17px short,
   under the composer, for good. While the rise runs, a conversation that
   opened at its bottom is kept there from here. */
{
  const AT_BOTTOM = { height: 2000, client: 900, top: 1100 };
  const bottom = rig({ scroll: AT_BOTTOM });
  bottom.open('a');
  const messages = bottom.messages();
  const [rise] = bottom.state.animations;
  assert.equal(rise.target, messages, 'the rise is the scroller\'s');
  assert.deepEqual(rise.frames[0], { transform: 'translate3d(0, 10px, 0)', opacity: 0 });
  assert.equal(rise.options.duration, 300, 'eased over 300ms, not spent in its first two frames');
  const [watch] = bottom.state.resizeObservers;
  assert.ok(watch && watch.targets.includes(messages) && watch.targets.includes(messages.children[0]),
    'a conversation that opened at its bottom has its size and its rows watched while it rises');
  messages.scrollHeight += 17; bottom.resize();
  assert.equal(messages.scrollTop, 1117, 'grown 17px by a reaction under the last message, it is still at its bottom');
  messages.clientHeight -= 20; bottom.resize();
  assert.equal(messages.scrollTop, 1137, 'and when the composer takes room from it');
  messages.scrollTop = 700; messages.listeners.scroll();
  messages.scrollHeight += 40; bottom.resize();
  assert.equal(messages.scrollTop, 700,
    'scrolled away from the bottom -- the owner, or WhatsApp going to a message -- nothing pulls it back down');
  bottom.grow(30); bottom.resize();
  assert.equal(messages.scrollTop, 730, 'it is held where it went instead');

  const done = rig({ scroll: AT_BOTTOM });
  done.open('a');
  const doneMessages = done.messages();
  done.state.animations[0].events.finish();
  doneMessages.scrollHeight += 17; done.resize();
  assert.equal(doneMessages.scrollTop, 1117, 'kept a moment past the end of the rise, until WhatsApp can see the bottom again');
  done.drain();
  assert.ok(done.state.resizeObservers[0].disconnected, 'and then left to WhatsApp');

  /* One that opened anywhere else, Chromium keeps where it opened -- but not
     with a transform on the scroller, measured: everything that grew above
     the view pushed the messages down. While the rise runs, the first message
     in view is held where it stood. */
  const unread = rig({ scroll: { height: 3500, client: 850, top: 1650 } });
  unread.open('a');
  const um = unread.messages();
  const [held] = unread.state.resizeObservers;
  assert.ok(held && held.targets.includes(um) && held.targets.includes(um.children[0]),
    'a conversation opened on its unread messages has its size and its rows watched while it rises');
  const inView = () => um.rows.find(row => row.isConnected &&
    row.getBoundingClientRect().top - um.getBoundingClientRect().top >= 0);
  const standing = row => row.getBoundingClientRect().top - um.getBoundingClientRect().top;
  const anchor = inView();
  assert.equal(anchor.id, 'm33');
  const notice = { name: 'notice' };
  unread.arrive(notice);
  assert.ok(held.targets.includes(notice),
    'the notice WhatsApp mounts at the top of the history after the first commit is watched as well');
  unread.grow(17); unread.resize();
  assert.equal(um.scrollTop, 1667, 'the notice at the top of its history 17px taller, it is scrolled with it');
  assert.equal(inView(), anchor, 'so the same message is first in view');
  assert.equal(standing(anchor), 0, 'where it stood');
  um.shift = 6; unread.resize();
  assert.equal(um.scrollTop, 1667, 'the rise moving the whole conversation is no move');
  unread.grow(40, anchor.y + 50); unread.resize();
  assert.equal(um.scrollTop, 1667, 'nor is a message under it growing');
  unread.redraw(anchor.id); unread.grow(20); unread.resize();
  assert.equal(um.scrollTop, 1687, 'WhatsApp drawing that message again in a new element does not lose it');
  assert.equal(standing(inView()), 0);
  um.scrollTop = 1200; um.listeners.scroll();
  unread.grow(30); unread.resize();
  assert.equal(um.scrollTop, 1230, 'scrolled by the owner, it is held from where it went');
  um.scrollTop = 900;
  unread.grow(10); unread.resize();
  assert.equal(um.scrollTop, 900, 'a scroll whose event has not come yet is taken as it is');
  unread.grow(10); unread.resize();
  assert.equal(um.scrollTop, 910, 'and held from the next change on');
  um.scrollTop = um.scrollHeight; um.listeners.scroll();
  um.scrollHeight += 25; unread.resize();
  assert.equal(um.scrollTop, um.scrollHeight - um.clientHeight, 'taken to its bottom, it is kept at its bottom');
  unread.state.animations[0].events.finish();
  unread.drain();
  assert.ok(held.disconnected, 'and when the rise is over it is left to Chromium, anchoring again with the transform gone');
  assert.ok(unread.state.mutationWatchers.length === 1 && unread.state.mutationWatchers[0].disconnected);
  const scrolled = um.scrollTop;
  unread.grow(15); unread.resize();
  assert.equal(um.scrollTop, scrolled);

  const switching = rig({ scroll: AT_BOTTOM });
  switching.open('a');
  const first = switching.state.resizeObservers[0];
  switching.open('b', true);
  assert.ok(first.disconnected, 'a switch lets go of the conversation it leaves');
  assert.equal(switching.state.resizeObservers.length, 2, 'and keeps the one it opens');
  switching.close();
  assert.ok(switching.state.resizeObservers[1].disconnected, 'closing the chat lets go of it too');

  const still = rig({ scroll: AT_BOTTOM, reduced: true });
  still.open('a');
  assert.equal(still.state.resizeObservers.length, 0, 'with no rise, WhatsApp keeps its own bottom');
}

/* ------------------------------------------- an account coming and going */

const accountRig = ({ reduced = false, chats = null, sectionOpen = false } = {}) => {
  let frames = [], timers = [], clock = 1000, update = null, main = null, active = '';
  let opens = [], closes = 0, last = 'old', cancelled = 0;
  const logs = [], animations = [], listeners = {};
  const element = (name, extra = {}) => Object.assign({
    name, isConnected: true, attrs: {},
    getAttribute(key) { return this.attrs[key] ?? null; },
    setAttribute(key, value) { this.attrs[key] = value; },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    getClientRects: () => [1],
    animate(keyframes, options) {
      const a = { target: this, keyframes, options, playState: 'running', events: {},
        pause() { this.playState = 'paused'; }, play() { this.playState = 'running'; this.played = true; },
        cancel() { this.playState = 'idle'; this.cancelled = true; },
        addEventListener(type, fn) { this.events[type] = fn; } };
      animations.push(a);
      return a;
    },
  }, extra);
  const chatsButton = { getAttribute: key => key === 'aria-pressed' ? (sectionOpen ? 'false' : 'true') : null,
    querySelectorAll: () => [{ textContent: 'wds-ic-chat-filled' }], contains: x => x === chatsButton };
  const otherButton = { getAttribute: key => key === 'aria-pressed' ? (sectionOpen ? 'true' : 'false') : null,
    querySelectorAll: () => [{ textContent: 'wds-ic-status' }], contains: x => x === otherButton };
  const side = element('side');
  const rail = element('rail', { querySelectorAll: () => [chatsButton, otherButton],
    contains: x => x === chatsButton || x === otherButton });
  const list = element('list', { contains: x => x === side });
  const pane = element('pane');
  list.nextElementSibling = pane;
  const box = element('box', { children: [rail, list, pane] });
  rail.parentElement = box;
  const all = chats || [
    { id: 'contact', unreadCount: 0, msgs: { length: 1 } },
    { id: 'self', unreadCount: 0, msgs: { length: 1 } },
  ];
  const conversation = () => {
    const frame = element('frame');
    const parts = { body: element('body'), messages: element('messages'), header: element('header'), footer: element('footer') };
    parts.messages.querySelector = () => ({ getAttribute: () => active });
    frame.querySelector = selector => selector.includes('conversation-panel-body') ? parts.body
      : selector.includes('conversation-panel-messages') ? parts.messages
      : selector === 'header > div' ? parts.header : selector === 'footer > div' ? parts.footer : null;
    return frame;
  };
  const document = {
    visibilityState: 'visible',
    documentElement: { getAttribute: () => 'ltr' },
    querySelector: selector => selector === '#main' ? main
      : selector === '#side' ? side
      : selector === '#pane-side' ? element('rows')
      : selector === '[data-testid="chatlist-header"]' ? rail : null,
    querySelectorAll: () => [],
    elementFromPoint: () => chatsButton,
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    removeEventListener: (type, fn) => { listeners[type] = (listeners[type] || []).filter(one => one !== fn); },
  };
  const paint = () => { const pending = frames; frames = []; pending.forEach(cb => cb()); };
  const cmd = {
    isOfflineDeliveryEnd: true,
    openChatBottom: ({ chat }) => {
      opens.push(chat.id.toString());
      active = chat.id.toString();
      main = conversation();
      update([]);
      return Promise.resolve(true);
    },
    closeActiveChat: () => { closes++; main = null; active = ''; update([]); },
  };
  const view = {
    document,
    performance: { now: () => clock },
    matchMedia: () => ({ matches: reduced }),
    addEventListener() {},
    setTimeout: (cb, ms = 0) => { timers.push({ cb, due: clock + ms }); return timers.length; },
    clearTimeout: id => { if (id && timers[id - 1]) timers[id - 1].cb = null; },
    requestAnimationFrame: cb => frames.push(cb),
    MutationObserver: class { constructor(cb) { update = cb; } observe() {} },
    require: name => {
      if (name === 'WAWebChatCollection') return { ChatCollection: {
        getActive: () => active ? { id: { toString: () => active } } : null, get: id => all.find(chat => chat.id === id) } };
      if (name === 'WAWebUserPrefsMeUser') return { getMaybeMePnUser: () => 'self' };
      if (name === 'WAWebCmd') return { Cmd: cmd };
      if (name === 'WAWebSideNavButtonsActivityModel') return { setLastActiveChat: value => { last = value; } };
      if (name === 'WAWebOpenLastActiveChatAction') return { cancelPendingLastActiveChatRestore: () => cancelled++ };
      return null;
    },
  };
  const api = start({ window: view, log: line => logs.push(line), press() {} });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  return {
    api, list, pane, paint, flush, logs, animations,
    later: ms => {
      clock += ms;
      for (let again = true; again;) {
        again = false;
        for (const timer of timers) {
          if (timer.cb && timer.due <= clock) { const cb = timer.cb; timer.cb = null; cb(); again = true; }
        }
      }
    },
    see: state => { document.visibilityState = state; (listeners.visibilitychange || []).slice().forEach(fn => fn()); },
    openByOwner: id => { active = id; main = conversation(); update([]); paint(); },
    openBanner: id => { active = id; main = conversation(); update([]); paint(); },
    posesOn: target => animations.filter(a => a.target === target),
    box,
    get state() { return { opens, closes, last, cancelled, main, active }; },
  };
};

(async () => {
  /* Behind: the chat closes, the place it would come back to is cleared, and
     both columns stand at the entrance's first frame without moving. */
  const away = accountRig();
  away.openByOwner('open');
  away.api.leave();
  assert.equal(away.state.closes, 1, 'the account going behind closes the chat it had open');
  assert.equal(away.state.last, null, 'and clears the chat WhatsApp would bring back');
  assert.ok(away.state.cancelled >= 1, 'including a restore already on its way');
  const [listPose] = away.posesOn(away.list).slice(-1);
  const [panePose] = away.posesOn(away.pane).slice(-1);
  assert.equal(listPose.playState, 'paused', 'the list stands at its first frame');
  assert.equal(panePose.playState, 'paused', 'and so does the pane beside it');
  assert.equal(listPose.keyframes[0].opacity, 0, 'out of sight');
  assert.match(listPose.keyframes[0].transform, /8px/, 'a little below where it rests');
  assert.equal(away.box.getAttribute('data-wa-screen'), '',
    'and the box they stand in is marked to be clipped, not scrolled by the 8px they overhang');
  away.see('hidden');
  away.paint();
  assert.equal(listPose.playState, 'paused', 'nothing moves while nobody can see it');

  /* Forward: the poses play once the page is on screen, a frame in. */
  away.api.arrive({});
  assert.equal(listPose.playState, 'paused', 'the entrance waits for the page to be on screen');
  away.see('visible');
  assert.equal(listPose.playState, 'paused', 'and for its first frame there');
  away.paint();
  assert.ok(listPose.played && panePose.played, 'then the list and the pane rise into place');

  /* A page that comes on screen without being told it came forward still
     plays: a list left at nought opacity would be a client with no chats. */
  const untold = accountRig();
  untold.api.leave();
  untold.see('hidden');
  untold.see('visible');
  untold.paint();
  assert.ok(untold.posesOn(untold.list).slice(-1)[0].played, 'an entrance is never left standing');

  /* A banner bringing the account forward keeps the pane until its chat is
     drawn, and its own entrance takes over in that same frame. */
  const banner = accountRig();
  banner.api.leave();
  banner.see('hidden');
  banner.api.arrive({ opening: true });
  banner.see('visible');
  banner.paint();
  const bannerPane = banner.posesOn(banner.pane).slice(-1)[0];
  assert.ok(banner.posesOn(banner.list).slice(-1)[0].played, 'the list comes in at once');
  assert.equal(bannerPane.playState, 'paused', 'the pane waits for the chat the banner asked for');
  banner.openBanner('wanted');
  assert.ok(bannerPane.cancelled, 'and gives way to the conversation as it is drawn');

  const lateBanner = accountRig();
  lateBanner.api.leave();
  lateBanner.see('hidden');
  lateBanner.api.arrive({ opening: true });
  lateBanner.see('visible');
  lateBanner.paint();
  lateBanner.later(1300);
  assert.ok(lateBanner.posesOn(lateBanner.pane).slice(-1)[0].played, 'a chat that never comes does not keep the pane empty');

  /* Reduced motion still closes the chat, and poses nothing. */
  const still = accountRig({ reduced: true });
  still.openByOwner('open');
  still.api.leave();
  assert.equal(still.state.closes, 1, 'less motion still closes the chat');
  assert.equal(still.posesOn(still.list).length, 0, 'and has no entrance to stand ready');

  /* Only the owner's self chat can be used for warm-up. */
  const warm = accountRig();
  warm.api.leave();
  warm.see('hidden');
  warm.later(1600);
  assert.deepEqual(warm.state.opens, ['self'], 'the existing Message yourself thread');
  await warm.flush();
  warm.paint();
  warm.paint();
  warm.later(300);
  assert.equal(warm.state.closes, 1, 'drawn, it is closed again');
  assert.equal(warm.state.last, null, 'without leaving WhatsApp a chat to restore');
  assert.ok(warm.logs.some(line => /drew a first conversation out of sight/.test(line)), 'and said so');
  warm.api.arrive({});
  warm.api.leave();
  warm.later(5000);
  assert.deepEqual(warm.state.opens, ['self'], 'once per page');

  const interrupted = accountRig();
  interrupted.api.leave();
  interrupted.see('hidden');
  interrupted.later(1600);
  assert.equal(interrupted.state.opens.length, 1, 'the rehearsal starts');
  interrupted.api.arrive({});
  assert.equal(interrupted.state.closes, 1, 'and its chat closes the moment the page comes forward');

  const used = accountRig();
  used.openByOwner('mine');
  used.api.leave();
  used.see('hidden');
  used.later(5000);
  assert.deepEqual(used.state.opens, [], 'a page that has drawn a conversation needs no rehearsal');

  const elsewhere = accountRig({ sectionOpen: true });
  elsewhere.api.leave();
  elsewhere.see('hidden');
  elsewhere.later(5000);
  assert.deepEqual(elsewhere.state.opens, [], 'nor one standing on another section');

  for (const extra of [{ id: 'contact' }, { unreadCount: 1 }, { markedUnread: true },
                       { isLocked: true }, { archive: true }, { msgs: { length: 0 } }]) {
    const skipped = accountRig({ chats: [{ id: 'self', unreadCount: 0, msgs: { length: 1 }, ...extra }] });
    skipped.api.leave();
    skipped.see('hidden');
    skipped.later(1600);
    assert.deepEqual(skipped.state.opens, [], 'no background open for ' + JSON.stringify(extra));
  }

  const replaced = accountRig();
  replaced.api.leave();
  replaced.see('hidden');
  replaced.later(1600);
  replaced.openByOwner('wanted');
  replaced.api.arrive();
  assert.equal(replaced.state.active, 'wanted', 'ending warm-up leaves a newly selected chat alone');

  /* A window gone to the tray waits longer before rehearsing. */
  const tray = accountRig();
  tray.see('hidden');
  tray.later(1600);
  assert.deepEqual(tray.state.opens, [], 'a window hidden a moment ago is not rehearsed in yet');
  tray.later(7000);
  assert.deepEqual(tray.state.opens, ['self'], 'one hidden for a while is');

  /* A banner's chat waits for the page to be on screen, and two frames. */
  const shown = accountRig();
  shown.see('hidden');
  let ran = 0;
  shown.api.whenShown(() => ran++, { frames: 2 });
  shown.paint();
  assert.equal(ran, 0, 'nothing is opened while the page is out of sight');
  shown.see('visible');
  shown.paint();
  assert.equal(ran, 0, 'nor in its first frame on screen');
  shown.paint();
  assert.equal(ran, 1, 'but in its second');

  const stale = accountRig();
  stale.api.whenShown(() => ran++, { frames: 2 });
  stale.paint();
  stale.api.leave();
  stale.see('hidden');
  stale.api.arrive();
  stale.see('visible');
  stale.paint();
  stale.later(1000);
  assert.equal(ran, 1, 'switching away cancels the delayed click, even after switching back');

  const hidden = accountRig();
  hidden.see('hidden');
  hidden.api.whenShown(() => ran++, { frames: 2 });
  hidden.later(800);
  hidden.later(300);
  assert.equal(ran, 1, 'the timeout cannot open an invisible chat');

  const fast = accountRig();
  fast.api.leave();
  fast.see('hidden');
  fast.api.arrive({ opening: true });
  fast.see('visible');
  fast.api.leave();
  fast.see('hidden');
  fast.paint();
  fast.later(1400);
  assert.ok(fast.posesOn(fast.pane)[0].cancelled, 'an interrupted entrance releases its old pose');
  assert.equal(fast.posesOn(fast.pane).at(-1).playState, 'paused', 'the next entrance stays ready');

  /* Closing a chat, by Escape or anything else the owner does: what WhatsApp
     takes out is drawn going -- the conversation it took, put back where it
     stood, out of everyone's way, fading as it sinks. */
  {
    const shut = rig({ farewell: true });
    shut.open('a');
    shut.key();
    const gone = shut.close();
    const host = shut.pane.kids[0];
    assert.ok(host && host.attributes['data-wa-closing-chat'] === '', 'the closed chat is drawn going, in the pane it stood in');
    assert.ok(host.kids[0] === gone, 'and it is the conversation WhatsApp took out, not a copy');
    assert.ok(host.attributes['aria-hidden'] === 'true' && host.attributes.inert === '' && /pointer-events: none/.test(host.style.cssText),
      'which no reader, keyboard or pointer can reach');
    assert.ok(/position: fixed/.test(host.style.cssText) && /left: 400px; top: 0px; width: 800px; height: 700px/.test(host.style.cssText),
      'standing exactly where the chat stood');
    assert.ok(gone.attributes.id === undefined, 'with nothing left that answers to #main');
    assert.equal(gone.attributes[require('../src/style.js').CLOSING_MAIN], '',
      'but the mark the sheets read as #main, so it keeps the palette as it goes');
    assert.equal(gone.parts.messages.attributes['data-testid'], 'conversation-panel-messages', 'its scroller keeps the mark the stylesheet draws it by');
    assert.ok(gone.parts.row.attributes['data-testid'] === undefined && gone.parts.row.attributes.role === undefined,
      'and nothing in it that WhatsApp or this client looks things up by');
    assert.equal(gone.parts.composer.attributes.contenteditable, 'false', 'nor a composer that could take the keyboard');
    const fade = shut.state.animations.at(-1);
    assert.ok(fade.target === host && fade.frames[0].opacity === 1 && fade.frames[1].opacity === 0 &&
      fade.frames[1].transform === 'translate3d(0, 8px, 0)', 'it fades as it sinks 8px');
    assert.ok(fade.options.duration === 200 && fade.options.fill === 'forwards', 'over 200ms, holding its last frame');
    fade.onfinish();
    assert.equal(shut.pane.kids.length, 0, 'and is gone when the fade is');

    const blurred = rig({ farewell: true, blurred: true });
    blurred.open('a');
    blurred.key();
    const dim = blurred.close();
    assert.ok(blurred.pane.kids.length === 1 && dim.parts.row.attributes['data-testid'] === undefined &&
      dim.parts.row.style.filter === 'blur(8px)', 'on a covered screen, what was covered in it stays covered as it goes');
    assert.equal(dim.parts.messages.style.filter, undefined, 'and only that');
    assert.equal(gone.parts.row.style.filter, undefined, 'as on any other screen nothing is');

    const reopened = rig({ farewell: true });
    reopened.open('a');
    reopened.pointer();
    reopened.close();
    assert.equal(reopened.pane.kids.length, 1, 'a click that closes the chat is seen off the same way');
    reopened.open('b');
    assert.equal(reopened.pane.kids.length, 0, 'a chat opened while the last one fades takes its place at once');

    const unasked = rig({ farewell: true });
    unasked.open('a');
    unasked.close();
    assert.equal(unasked.pane.kids.length, 0, 'a chat WhatsApp closes on its own, with nothing the owner did, just goes');

    const still = rig({ farewell: true, reduced: true });
    still.open('a');
    still.key();
    still.close();
    assert.equal(still.pane.kids.length, 0, 'nor when the desktop asks for less motion');

    const away = rig({ farewell: true });
    away.open('a');
    away.key();
    away.clickSection();
    away.close();
    assert.equal(away.pane.kids.length, 0, 'nor when the chat goes because another section was asked for');

    const backstop = rig({ farewell: true });
    backstop.open('a');
    backstop.key();
    backstop.close();
    backstop.drain();
    assert.equal(backstop.pane.kids.length, 0, 'and a fade whose frames never come is taken down all the same');
  }

  console.log('navigation checks pass');
})().catch(err => { console.error(err); process.exit(1); });
