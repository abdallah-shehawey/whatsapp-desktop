/*
 * What the privacy blur covers, kept covered in what is drawn going.
 *
 * A drawer, the reply bar and a conversation are drawn on their way out by this
 * client, as copies, with the marks WhatsApp and the rest of this client find
 * the real ones by taken off (slideTheDrawerOut and fall in inject.js, seeOff
 * in navigation.js). The blur goes by those same marks (src/privacy.js): on a
 * covered screen a name, a document or a quote stood readable for as long as
 * the copy took to leave, which is the glance the blur is there for.
 *
 * So what each thing is covered with is read while its marks are on, and
 * written on the thing itself. On a screen that is not covered nothing is read.
 */
'use strict';

/* [thing, its filter] for all that is covered under `root`, or for the same
   things in a copy of it. All of it read before any of it is written: a read
   after a write is the page styled again. */
const coverOf = (view, root, copy = root) => {
  if (!view.document.body?.classList?.contains('wa-privacy-active')) return [];
  const things = [...copy.querySelectorAll('*')];
  return [...root.querySelectorAll('*')]
    .map((el, i) => [things[i], view.getComputedStyle(el).filter])
    .filter(([, filter]) => filter && filter !== 'none');
};
const wear = cover => { for (const [el, filter] of cover) el.style.filter = filter; };

module.exports = { coverOf, wear };
