/*
 * Which spans read as a phone number, and so get a left-to-right isolate of
 * their own (src/page/phone-numbers.js, src/style.js). Text in, yes or no out.
 */
'use strict';

const assert = require('assert');
const { isPhoneNumber, ATTRIBUTE } = require('../src/page/phone-numbers.js');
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

/* The sheet gives the marked span its own left-to-right isolate, and only the
   marked span: nothing else about direction moves. */
assert.strictEqual(ATTRIBUTE, 'data-wa-phone-number');
const shipped = style.build({ fontSize: 16 });
const at = shipped.indexOf('span.selectable-text.copyable-text[data-wa-phone-number] {');
assert.ok(at >= 0, 'the sheet names the marked span');
const rule = shipped.slice(at, shipped.indexOf('}', at));
assert.match(rule, /direction: ltr !important/);
assert.match(rule, /unicode-bidi: isolate !important/);
/* An Arabic interface puts it at the right, the start of that interface. */
assert.match(shipped, /html\[dir="rtl"\] span\.selectable-text\.copyable-text\[data-wa-phone-number\] \{\n  text-align: right !important;/);

console.log('phone numbers: ok');
