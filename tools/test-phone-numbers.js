/*
 * Which text reads as a phone number, and so gets a left-to-right isolate of
 * its own (src/page/phone-numbers.js, src/style.js). Text in, yes or no out,
 * and then the script itself on a page of stand-ins.
 */
'use strict';

const assert = require('assert');
const { start, isPhoneNumber, ATTRIBUTE, SELECTABLE } = require('../src/page/phone-numbers.js');
const style = require('../src/style.js');

/* The shape a shared contact card draws, and the shapes people type. */
for (const text of [
  '+20 10 1234 5678',
  '+201012345678',
  '01012345678',
  '+1 (555) 123-4567',
  '(02) 2345 6789',
  '+44 20.7946.0958',
  '\u200e+20 10 1234 5678\u200e',     // marks round it
  '\u2066+20 10 1234 5678\u2069',     // an isolate round it
  '+20\u00a010\u00a01234\u00a05678',  // no-break spaces
]) assert.ok(isPhoneNumber(text), 'a phone number: ' + JSON.stringify(text));

/* Anything with a word in it is a line with a direction of its own, and the
   bidi rules for message lines already place it. */
for (const text of [
  '',
  'رقمي +20 10 1234 5678',
  'call +20 10 1234 5678',
  '+20 10 1234 5678 ok',
  '١٢٣٤٥٦٧٨',                         // Arabic-Indic: arabic-digits.js
  '12345',                            // too short to be a number to dial
  '+',
  '++20 10 1234 5678',
  '12:30',
  '😀 0101234567',
]) {
  assert.ok(!isPhoneNumber(text), 'not a phone number: ' + JSON.stringify(text));
}

/* A shared card puts a span round the number; the list that asks which of a
   contact's numbers to write to leaves it straight in the row's block. */
assert.deepStrictEqual(SELECTABLE.split(', '),
  ['span.selectable-text.copyable-text', 'div.selectable-text.copyable-text']);

/* The sheet gives the marked text its own left-to-right isolate, and only the
   marked text: nothing else about direction moves. */
assert.strictEqual(ATTRIBUTE, 'data-wa-phone-number');
const shipped = style.build({ fontSize: 16 });
const at = shipped.indexOf(':is(span, div).selectable-text.copyable-text[data-wa-phone-number] {');
assert.ok(at >= 0, 'the sheet names the marked text, in a span or in a block');
const rule = shipped.slice(at, shipped.indexOf('}', at));
assert.match(rule, /direction: ltr !important/);
assert.match(rule, /unicode-bidi: isolate !important/);
/* An Arabic interface puts it at the right, the start of that interface. */
assert.match(shipped, /html\[dir="rtl"\] :is\(span, div\)\.selectable-text\.copyable-text\[data-wa-phone-number\] \{\n  text-align: right !important;/);

/* On the page: what gets the mark, and that the mark follows the text. A
   stand-in for the little of the DOM the script reads. */
const element = (kind, text, ...children) => {
  const marks = new Set();
  const self = {
    nodeType: 1, parentElement: null, isConnected: true, text,
    get textContent() { return self.text + children.map(child => child.textContent).join(''); },
    matches: selector => kind === (selector === SELECTABLE ? 'selectable' : 'composer'),
    closest: selector => (self.matches(selector) ? self
      : self.parentElement && self.parentElement.closest(selector)),
    querySelectorAll: selector => children.flatMap(child =>
      [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]),
    hasAttribute: name => marks.has(name),
    toggleAttribute: (name, on) => { if (on) marks.add(name); else marks.delete(name); },
  };
  for (const child of children) child.parentElement = self;
  return self;
};
const marked = piece => piece.hasAttribute(ATTRIBUTE);

const span = element('selectable', '+20 10 1234 5678');
const block = element('selectable', '', span);
const typed = element('selectable', '01012345678');
const body = element('body', '', block, element('composer', '', typed));

let changed;
global.document = { body, querySelectorAll: selector => body.querySelectorAll(selector) };
global.MutationObserver = class { constructor(heard) { changed = heard; } observe() {} };
start();
assert.deepStrictEqual([span, block, typed].map(marked), [true, true, false],
  'the card on the page already: its span, and the block round it; what is being typed is left alone');

const row = element('selectable', '+1 (555) 123-4567');
const label = element('selectable', 'الجوال');
changed([{ target: body, addedNodes: [{ nodeType: 3 }, element('div', '', row, label)] }]);
span.text = 'Mega';
changed([{ target: { nodeType: 3, parentElement: span } }]);
setTimeout(() => {
  assert.deepStrictEqual([row, label].map(marked), [true, false], 'the list of numbers, drawn later');
  assert.deepStrictEqual([span, block].map(marked), [false, false], 'a name where the number was: neither is marked');
  console.log('phone numbers: ok');
}, 5);
