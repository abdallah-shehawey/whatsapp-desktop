/*
 * A phone number has no direction of its own, so it takes the one around it.
 *
 * Digits, "+", spaces and dashes are all weak or neutral to the bidi algorithm.
 * Where WhatsApp draws a number by itself -- the rows of a shared contact card,
 * "2 contacts" with one number under each name -- the row is dir="auto", and the
 * first word in it is the label under the number. With an Arabic label the row
 * runs right to left, and there "+20 10 1234 5678" is laid out group by group
 * from the right: "5678 1234 10 20+". Every group is still correct, so it reads
 * as a real number that is simply wrong. That is the report: "بابا بعت رقمين مع
 * بعض يعم الشكل دا عامل كده في الارقام".
 *
 * WhatsApp's own rows for the card's other phone numbers go through forceLTR;
 * the WhatsApp-account row, which is the one shown when a contact is shared,
 * does not, unless the whole interface is right to left. Nor does the list that
 * asks which of a contact's numbers to write to. So mark every selectable piece
 * of text that is a phone number and nothing else, and let src/style.js give it
 * a left-to-right isolate of its own. An isolate fixes the number wherever it
 * sits -- a block by itself on the card, or inline in the middle of an Arabic
 * line -- and says nothing about the text around it.
 *
 * The test is deliberately narrow: Western digits and the punctuation numbers
 * are written with, at least six digits, and nothing else. A line of
 * Arabic-Indic digits is a different case with a different answer, and belongs
 * to arabic-digits.js.
 */
'use strict';

/* The card has a span round its number. The list of a contact's numbers does
   not: there the number sits straight in the row's own block. */
const SELECTABLE = 'span.selectable-text.copyable-text, div.selectable-text.copyable-text';
const ATTRIBUTE = 'data-wa-phone-number';

/* Bidi marks and isolates WhatsApp or a sender may have put round a number,
   and the no-break spaces it formats with. They are not part of the shape. */
const INVISIBLE = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\u00a0\u202f]/g;
const SHAPE = /^\+?[0-9(][0-9 ().\-]*[0-9)]$/;

const isPhoneNumber = text => {
  const plain = String(text || '').replace(INVISIBLE, ' ').trim();
  if (!SHAPE.test(plain)) return false;
  const digits = plain.replace(/[^0-9]/g, '').length;
  return digits >= 6 && digits <= 20;
};

const start = () => {
  if (typeof MutationObserver !== 'function') return;

  const mark = element => {
    if (element.closest('[contenteditable]')) return;
    const wanted = isPhoneNumber(element.textContent);
    if (element.hasAttribute(ATTRIBUTE) !== wanted) {
      element.toggleAttribute(ATTRIBUTE, wanted);
    }
  };

  const attach = () => {
    if (!document.body) return;
    const pending = new Set();
    let timer = null;
    /* Every piece the change is inside of: the card's span sits in a block that
       is one as well. */
    const around = node => {
      let at = (node.nodeType === 1 ? node : node.parentElement)?.closest(SELECTABLE);
      for (; at; at = at.parentElement?.closest(SELECTABLE)) pending.add(at);
    };
    new MutationObserver(records => {
      for (const record of records) {
        around(record.target);
        for (const node of record.addedNodes || []) {
          if (node.nodeType !== 1) continue;
          if (node.matches(SELECTABLE)) pending.add(node);
          for (const span of node.querySelectorAll(SELECTABLE)) pending.add(span);
        }
      }
      if (!pending.size || timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        for (const span of pending) if (span.isConnected) mark(span);
        pending.clear();
      }, 0);
    }).observe(document.body, { childList: true, characterData: true, subtree: true });
    for (const span of document.querySelectorAll(SELECTABLE)) mark(span);
  };

  if (document.body) attach();
  else addEventListener('DOMContentLoaded', attach, { once: true });
};

module.exports = { start, isPhoneNumber, ATTRIBUTE, SELECTABLE };
