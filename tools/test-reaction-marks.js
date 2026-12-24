/*
 * Issue #31: the mark on a chat's row while a reaction in it is unseen
 * (src/page/reaction-marks.js, src/style.js). A few plain objects stand in for
 * the chat list; nothing here needs a browser.
 */
'use strict';

const assert = require('assert');
const { start, apply, wantedFrom, ATTRIBUTE } = require('../src/page/reaction-marks.js');
const style = require('../src/style.js');

const element = attrs => ({
  attrs: { ...attrs },
  getAttribute(name) { return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null; },
  setAttribute(name, value) { this.attrs[name] = String(value); },
  hasAttribute(name) { return Object.hasOwn(this.attrs, name); },
  removeAttribute(name) { delete this.attrs[name]; },
});
/* A row as WhatsApp draws it: the name in a box of its own, and for a group
   inside a community the community's name in another one above it. */
const row = (title, community) => {
  const name = element({ title });
  const label = community ? element({ title: community }) : null;
  return { name, label, querySelector: sel => (
    sel === '[data-testid="cell-frame-title"] span[title]' ? name :
    sel === 'span[title]' ? label || name : null) };
};
const list = rows => {
  const pane = { querySelectorAll: sel => (sel === '[role="row"]' ? rows : []) };
  return { body: {}, querySelector: sel => (sel === '#pane-side' ? pane : null) };
};

/* What store.js reports, to name -> emoji. */
assert.deepStrictEqual([...wantedFrom([{ chat: 'a', title: 'Mega', emoji: '👍' }])], [['Mega', '👍']]);
assert.deepStrictEqual([...wantedFrom([{ title: '\u200eMega\u200e', emoji: '❤️' }])], [['Mega', '❤️']], 'bidi marks are not part of a name');
assert.deepStrictEqual([...wantedFrom([{ title: 'Mega', emoji: '👍' }, { title: 'Mega', emoji: '😂' }])], [['Mega', '😂']], 'the newest is listed last and wins');
assert.deepStrictEqual([...wantedFrom([{ title: 'Mega', emoji: '' }, { title: '', emoji: '👍' }])], [], 'half an entry is nothing');
assert.deepStrictEqual([...wantedFrom(null)], []);

/* Marked and unmarked to match. */
const mega = row('Mega');
const salah = row('\u200eSalah\u200e');
const nobody = row('Nobody');
const doc = list([mega, salah, nobody]);
assert.strictEqual(apply(doc, new Map([['Mega', '👍'], ['Salah', '😂']])), 2);
assert.strictEqual(mega.name.getAttribute(ATTRIBUTE), '👍');
assert.strictEqual(salah.name.getAttribute(ATTRIBUTE), '😂', 'found through the marks WhatsApp puts round a name');
assert.strictEqual(nobody.name.hasAttribute(ATTRIBUTE), false);
assert.strictEqual(apply(doc, new Map([['Mega', '❤️']])), 1);
assert.strictEqual(mega.name.getAttribute(ATTRIBUTE), '❤️', 'a newer reaction changes the emoji');
assert.strictEqual(salah.name.hasAttribute(ATTRIBUTE), false, 'seen: the mark comes off');
assert.strictEqual(apply({ querySelector: () => null }, new Map([['Mega', '👍']])), 0, 'no chat list, nothing to do');

/* A run of spaces in a name reaches the row as no-break ones. */
{
  const spaced = row('Mega\u00a0\u00a0Work');
  assert.strictEqual(apply(list([spaced]), wantedFrom([{ title: 'Mega  Work', emoji: '👍' }])), 1);
  assert.strictEqual(spaced.name.getAttribute(ATTRIBUTE), '👍', 'found however its spaces are written');
}

/* A group inside a community, and the community's own announcements, which go by
   the community's name: each is found by its own name and by nothing else. */
{
  const group = row('Graduation Project', 'PCB Community');
  const announcements = row('PCB Community');
  const both = list([group, announcements]);
  assert.strictEqual(apply(both, new Map([['Graduation Project', '👍']])), 1);
  assert.strictEqual(group.name.getAttribute(ATTRIBUTE), '👍', 'the group is marked');
  assert.strictEqual(group.label.hasAttribute(ATTRIBUTE), false, 'and not the name above it');
  assert.strictEqual(apply(both, new Map([['PCB Community', '❤️']])), 1);
  assert.strictEqual(announcements.name.getAttribute(ATTRIBUTE), '❤️', 'the announcements are marked');
  assert.strictEqual(group.name.hasAttribute(ATTRIBUTE), false, 'and the groups under them are not');
  /* A build that draws the row without the box is read by its first title. */
  const plain = element({ title: 'Mega' });
  assert.strictEqual(apply(list([{ querySelector: sel => (sel === 'span[title]' ? plain : null) }]),
                           new Map([['Mega', '👍']])), 1);
}

/* The list is watched only while something is marked. */
{
  const observers = [];
  class Observer {
    constructor(fn) { this.fn = fn; this.on = false; observers.push(this); }
    observe() { this.on = true; }
    disconnect() { this.on = false; }
  }
  const rows = [row('Mega')];
  const page = list(rows);
  let queued = null;
  const marks = start({ document: page, Observer, setTimer: fn => { queued = fn; return 1; } });
  marks.set([{ chat: 'm', title: 'Mega', emoji: '👍' }]);
  assert.strictEqual(rows[0].name.getAttribute(ATTRIBUTE), '👍', 'marked at once');
  assert.strictEqual(observers.length, 1);
  assert.strictEqual(observers[0].on, true, 'and the list is watched');
  /* WhatsApp draws the row again: the mark goes back on. */
  rows[0] = row('Mega');
  observers[0].fn();
  queued();
  assert.strictEqual(rows[0].name.getAttribute(ATTRIBUTE), '👍', 'a redrawn row is marked again');
  marks.set([]);
  assert.strictEqual(rows[0].name.hasAttribute(ATTRIBUTE), false);
  assert.strictEqual(observers[0].on, false, 'nothing to mark: nothing watched');
}

/* The sheet draws the emoji in front of the name, from the attribute. */
const sheet = style.build({ fontSize: 16 });
const at = sheet.indexOf('#pane-side span[title][data-wa-reaction]::before {');
assert.ok(at >= 0, 'the sheet draws the mark');
assert.match(sheet.slice(at, sheet.indexOf('}', at)), /content: attr\(data-wa-reaction\)/);

console.log('reaction marks: ok');
