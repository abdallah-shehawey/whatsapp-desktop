'use strict';

/* Ctrl+F -- see src/page/find.js. Replayed against a fake page: no browser,
   no WhatsApp. Every timer is held and run by hand, and the clock with it. */

const assert = require('assert');
const { start } = require('../src/page/find.js');

/* Every node has a box of its own, so elementFromPoint can say which node is
   at a point: the node itself, or whatever the check has laid over it. */
let nodes = 0;
class Node {
  constructor(tag, attrs = {}, kids = []) {
    this.tag = tag;
    this.attrs = attrs;
    this.kids = [];
    this.parent = null;
    this.text = attrs.text || '';
    this.index = ++nodes;
    this.under = null;
    for (const kid of kids) this.add(kid);
  }
  add(kid) { kid.parent = this; this.kids.push(kid); return kid; }
  get textContent() { return this.text; }
  get firstElementChild() { return this.kids[0] || null; }
  *walk() { for (const kid of this.kids) { yield kid; yield* kid.walk(); } }
  contains(other) { for (let n = other; n; n = n.parent) if (n === this) return true; return false; }
  querySelectorAll(selector) { return [...this.walk()].filter(match(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  matches(selector) { return match(selector)(this); }
  getBoundingClientRect() { return { left: this.index * 200, top: 10, width: 100, height: 30 }; }
}

const ancestor = (node, test) => { for (let n = node.parent; n; n = n.parent) if (test(n)) return true; return false; };
const testid = id => n => n.attrs['data-testid'] === id;
/* Only the selectors find.js asks with. Anything else throws, so a selector
   changed there cannot quietly match nothing here. */
const SELECTORS = {
  'svg title': n => n.tag === 'title',
  'button, [role="button"]': n => n.tag === 'button' || n.attrs.role === 'button',
  'input[type="text"]': n => n.tag === 'input' && n.attrs.type === 'text',
  '[data-testid="drawer-right"]': testid('drawer-right'),
  '[data-testid="drawer-left"]': testid('drawer-left'),
  '#side': n => n.attrs.id === 'side',
  '#main header': n => n.tag === 'header' && ancestor(n, m => m.attrs.id === 'main'),
  '[data-testid="media-hub-modal"]': testid('media-hub-modal'),
  '[aria-label="Search"]': n => n.attrs['aria-label'] === 'Search',
  'input, button, a, [role="button"], [contenteditable="true"]': n =>
    ['input', 'button', 'a'].includes(n.tag) || n.attrs.role === 'button' || n.attrs.contenteditable === 'true',
};
const match = selector => {
  if (!SELECTORS[selector]) throw new Error('unexpected selector: ' + selector);
  return SELECTORS[selector];
};

const icon = name => new Node('svg', {}, [new Node('title', { text: name })]);

/* `arrives` is when the panel is there, `slides` how long it takes from beyond
   the window's edge to its place, and `lands` when WhatsApp gives the focus to
   the bare div in it. Measured: 60 to 130ms, 200ms and 15ms. */
const build = ({ commands = true, answers = true, magnifierOpens = true,
                 arrives = 40, slides = 200, lands = 15 } = {}) => {
  let clock = 0;
  const timers = [];
  const listeners = [];
  const body = new Node('body');
  const t = { body, focused: null, selected: null, searched: [], pressed: [], logs: [] };

  const box = () => {
    const input = new Node('input', { type: 'text' });
    input.focus = how => {
      if (input.beyond && !how?.preventScroll) t.dragged = true;
      t.focused = input;
    };
    input.select = () => { t.selected = input; };
    return input;
  };
  const view = {
    document: {
      get activeElement() { return t.focused; },
      querySelector: selector => body.querySelector(selector),
      elementFromPoint: x => {
        const node = [body, ...body.walk()].find(n => n.index * 200 + 50 === x);
        return node && !node.beyond ? node.under || node : null;
      },
    },
    setTimeout: (fn, ms) => { timers.push({ at: clock + ms, fn }); },
    addEventListener: (type, fn) => { if (type === 'keydown') listeners.push(fn); },
    require: name => {
      if (!commands) throw new Error('no module ' + name);
      if (name === 'WAWebCmd')
        return { Cmd: { chatSearch: chat => { t.searched.push(chat); if (answers) openPanel(); } } };
      if (name === 'WAWebChatCollection')
        return { ChatCollection: { getActive: () => (t.main ? 'the open chat' : null) } };
      throw new Error('no module ' + name);
    },
  };
  /* The panel arrives a little after it is asked for, the way React commits.
     Asked for twice before it is there, it is put up anew the second time. */
  const openPanel = () => {
    if (t.panel) return;
    view.setTimeout(() => {
      if (t.panel) closePanel();
      t.calendar = new Node('button', {}, [icon('wds-ic-calendar-search')]);
      t.panel = body.add(new Node('div', { 'data-testid': 'drawer-right' }, [t.calendar]));
      t.panelBox = t.panel.add(box());
      t.panelBox.beyond = slides > 0;
      const bare = t.panel.add(new Node('div', { tabindex: '-1' }));
      const input = t.panelBox;
      view.setTimeout(() => { if (input === t.panelBox) t.focused = bare; }, lands);
      view.setTimeout(() => { input.beyond = false; }, slides);
    }, arrives);
  };
  const closePanel = () => { body.kids.splice(body.kids.indexOf(t.panel), 1); t.panel = null; t.focused = null; };
  const press = (element, target) => {
    assert.ok(element.contains(target), 'a press is aimed inside what it presses');
    t.pressed.push(element);
    if (element === t.magnifier && magnifierOpens) openPanel();
    if (element === t.hubSearch && !t.hubBox)
      view.setTimeout(() => { t.hubBox = t.hub.add(box()); }, 40);
  };
  const withClock = fn => {
    const real = Date.now;
    Date.now = () => clock;
    try { return fn(); } finally { Date.now = real; }
  };

  withClock(() => start({ press, log: line => t.logs.push(line), window: view }));

  return Object.assign(t, {
    closePanel,
    chatList: () => {
      t.side = body.add(new Node('div', { id: 'side' }));
      t.sideBox = t.side.add(box());
    },
    conversation: ({ magnifier = true } = {}) => {
      t.main = body.add(new Node('div', { id: 'main' }));
      const header = t.main.add(new Node('header'));
      if (magnifier) t.magnifier = header.add(new Node('button', {}, [icon('ic-search')]));
      header.add(new Node('button', {}, [icon('ic-more-vert')]));
    },
    /* A section over the chat list -- Calls, Channels -- with a box of its
       own, and the chat list's box still mounted underneath it. */
    section: ({ withBox = true } = {}) => {
      t.left = body.add(new Node('div', { 'data-testid': 'drawer-left' }));
      if (withBox) t.leftBox = t.left.add(box());
      if (t.sideBox) t.sideBox.under = t.left;
    },
    /* The media hub: a dialog over the whole window, its search behind a
       button that is labelled in the client's language. */
    mediaHub: ({ label = 'Search', glyph = null } = {}) => {
      t.hub = body.add(new Node('div', { 'data-testid': 'media-hub-modal' }));
      if (label || glyph)
        t.hubSearch = t.hub.add(new Node('button', label ? { 'aria-label': label } : {},
                                         glyph ? [icon(glyph)] : []));
      for (const node of [t.magnifier, t.sideBox, t.leftBox]) if (node) node.under = t.hub;
    },
    key: (fields = {}) => {
      const event = Object.assign({ key: 'f', code: 'KeyF', ctrlKey: true, prevented: false,
                                    preventDefault() { this.prevented = true; } }, fields);
      withClock(() => { for (const fn of listeners) fn(event); });
      return event;
    },
    tick: ms => withClock(() => {
      const until = clock + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        if (!timers.length || timers[0].at > until) break;
        const next = timers.shift();
        clock = next.at;
        next.fn();
      }
      clock = until;
    }),
  });
};

/* The chat list, nothing open: its own box. */
{
  const t = build();
  t.chatList();
  const event = t.key();
  assert.ok(event.prevented, 'Ctrl+F is taken when there is something to search');
  assert.equal(t.focused, t.sideBox, 'the chat list box gets the caret');
  assert.equal(t.selected, t.sideBox, 'with the last query selected, to be typed over');
}

/* A conversation: its message search, opened by WhatsApp's own command, and the
   caret put in the box once the panel has arrived -- the command leaves it out. */
{
  const t = build();
  t.chatList();
  t.conversation();
  const event = t.key();
  assert.ok(event.prevented, 'Ctrl+F in a conversation is taken');
  assert.deepEqual(t.searched, ['the open chat'], 'the search is asked of the open chat');
  assert.equal(t.focused, null, 'nothing is focused while the panel is on its way');
  t.tick(50);
  assert.equal(t.focused, t.panelBox, 'the caret is in the message search box while it still slides in');
  assert.ok(!t.dragged, 'and nothing is scrolled to reach it there');
  assert.equal(t.selected, t.panelBox, 'with its last query selected');
  t.selected = null;
  t.tick(30);
  assert.equal(t.focused, t.panelBox, 'WhatsApp focusing a div of the panel does not keep it');
  assert.equal(t.selected, null, 'and what has been typed by then is not selected');
  t.tick(1000);
  assert.equal(t.focused, t.panelBox, 'nor is it lost once the panel stands still');
  assert.deepEqual(t.pressed, [], 'and the magnifier is never pressed');

  /* Again, with the panel up: straight back to its box, nothing asked twice. */
  t.focused = null;
  t.key();
  assert.equal(t.focused, t.panelBox, 'a second Ctrl+F goes back to the open panel\'s box');
  assert.deepEqual(t.searched, ['the open chat'], 'without asking WhatsApp again');
}

/* A desktop that asks for less motion: the panel is in its place at once, and
   WhatsApp focuses its div after that. */
{
  const t = build({ slides: 0 });
  t.conversation();
  t.key();
  t.tick(500);
  assert.equal(t.focused, t.panelBox, 'the box has the caret there as well');
}

/* A slow machine, or a search whose code is still to be fetched. */
{
  const t = build({ arrives: 2500, slides: 1500, lands: 400 });
  t.conversation();
  t.key();
  t.tick(2600);
  assert.equal(t.focused, t.panelBox, 'a panel that is long in coming gets the caret when it comes');
  t.tick(2000);
  assert.equal(t.focused, t.panelBox, 'and keeps it');
  assert.deepEqual(t.logs, [], 'with nothing to report');
}

/* The owner is quicker than the slide: the date button is pressed in it, or
   the panel is closed again. */
{
  const t = build();
  t.conversation();
  t.key();
  t.tick(100);
  t.focused = t.calendar;
  t.tick(1000);
  assert.equal(t.focused, t.calendar, 'the caret is not taken back from a button that was pressed');

  t.key();
  assert.equal(t.focused, t.panelBox, 'Ctrl+F takes it');
}
{
  const t = build();
  t.conversation();
  t.key();
  t.tick(100);
  t.closePanel();
  t.tick(2000);
  assert.deepEqual([t.panel, t.pressed, t.logs], [null, [], []], 'a panel closed on its way in stays closed');
}

/* WhatsApp's command gone with a deploy: the magnifier is pressed instead. */
{
  const t = build({ commands: false });
  t.conversation();
  t.key();
  assert.deepEqual(t.pressed, [t.magnifier], 'no command, so the magnifier is pressed');
  t.tick(100);
  assert.equal(t.focused, t.panelBox, 'and the box still gets the caret');
}

/* The command still there and doing nothing: pressed after a short wait. */
{
  const t = build({ answers: false });
  t.conversation();
  t.key();
  t.tick(200);
  assert.deepEqual(t.pressed, [], 'the command is given its moment first');
  t.tick(200);
  assert.deepEqual(t.pressed, [t.magnifier], 'then the magnifier is pressed');
  t.tick(100);
  assert.equal(t.focused, t.panelBox, 'and the box gets the caret');
  assert.deepEqual(t.logs, [], 'with nothing to report');
}

/* Neither ever opening it: given up on, and said so once. */
{
  const t = build({ answers: false, magnifierOpens: false });
  t.conversation();
  t.key();
  t.tick(6000);
  assert.equal(t.focused, null, 'a panel that never arrives focuses nothing');
  assert.deepEqual(t.logs, ['Ctrl+F: the message search did not open'], 'and is reported once');
}

/* Calls, Channels: the section's box, not the chat list's underneath it. */
{
  const t = build();
  t.chatList();
  t.section();
  t.key();
  assert.equal(t.focused, t.leftBox, 'the section box gets the caret');
}

/* A section with no box of its own (Communities): nothing taken, and the
   chat list's box underneath it is left alone. */
{
  const t = build();
  t.chatList();
  t.section({ withBox: false });
  const event = t.key();
  assert.equal(t.focused, null, 'nothing is focused');
  assert.ok(!event.prevented, 'and the key is left as it came');
}

/* A conversation with no magnifier (a channel): the section's box instead. */
{
  const t = build();
  t.chatList();
  t.section();
  t.conversation({ magnifier: false });
  t.key();
  assert.deepEqual(t.searched, [], 'no message search is asked for');
  assert.equal(t.focused, t.leftBox, 'and the section box gets the caret');
}

/* Something over the whole window -- a photo viewer: nothing behind it moves. */
{
  const t = build();
  t.chatList();
  t.conversation();
  const viewer = t.body.add(new Node('div'));
  t.magnifier.under = viewer;
  t.sideBox.under = viewer;
  const event = t.key();
  assert.deepEqual([t.searched, t.pressed, t.focused, event.prevented], [[], [], null, false],
                   'a covered page is left alone');
}

/* The media hub over an open conversation: the hub's own search, not the
   conversation's under it, and the caret in its box once it is there. */
{
  const t = build();
  t.chatList();
  t.conversation();
  t.mediaHub();
  const event = t.key();
  assert.ok(event.prevented, 'Ctrl+F over the media hub is taken');
  assert.deepEqual(t.searched, [], 'the conversation behind it is not searched');
  assert.deepEqual(t.pressed, [t.hubSearch], 'the hub\'s search is pressed');
  t.tick(100);
  assert.equal(t.focused, t.hubBox, 'the caret lands in the hub\'s box');

  /* Again, with its search open: back to the box, nothing pressed twice. */
  t.focused = null;
  t.key();
  assert.equal(t.focused, t.hubBox, 'a second Ctrl+F goes back to the box');
  assert.deepEqual(t.pressed, [t.hubSearch], 'without pressing the button again');
}

/* A client in Arabic labels the button in Arabic: the magnifier finds it. */
{
  const t = build();
  t.chatList();
  t.mediaHub({ label: 'بحث', glyph: 'wds-ic-search' });
  t.key();
  assert.deepEqual(t.pressed, [t.hubSearch], 'the button is found by its icon');
}

/* A hub with no search on it: nothing under the dialog moves either. */
{
  const t = build();
  t.chatList();
  t.conversation();
  t.mediaHub({ label: null });
  const event = t.key();
  assert.deepEqual([t.searched, t.pressed, t.focused, event.prevented], [[], [], null, false],
                   'a hub with nothing to search is left alone');
}

/* Which keys count. */
{
  const t = build();
  t.chatList();
  for (const [fields, want, what] of [
    [{ shiftKey: true }, false, 'Ctrl+Shift+F is not Ctrl+F'],
    [{ altKey: true }, false, 'nor is Ctrl+Alt+F'],
    [{ ctrlKey: false }, false, 'nor a plain F'],
    [{ repeat: true }, false, 'nor a held one repeating'],
    [{ defaultPrevented: true }, false, 'nor one the page already took'],
    [{ key: 'F' }, true, 'Ctrl+F with caps lock is'],
    [{ key: 'ب' }, true, 'the same key on an Arabic layout is'],
    [{ key: 'u' }, false, 'a Latin layout that puts another letter there is not'],
    [{ ctrlKey: false, metaKey: true }, true, 'Super+F counts as Ctrl+F does in main.js'],
  ]) {
    t.focused = null;
    assert.equal(t.key(fields).prevented, want, what);
  }
}

console.log('find checks pass');
