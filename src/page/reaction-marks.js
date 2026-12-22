/*
 * A mark on a chat's row while a reaction in it is still unseen (issue #31).
 *
 * A reaction is not a message: it moves no unread count, so once its banner
 * has gone nothing in the window says it is there -- "it's easy to miss if I'm
 * away from the screen". store.js knows which chats hold one, from WhatsApp's
 * own record of which reactions have been seen here or on the phone, and hands
 * over the chat's name and the emoji. This puts the emoji on that row, in front
 * of the name, until the list stops holding it. It is kept apart from the
 * unread number on purpose: a reaction does not add an unread message.
 *
 * The list is matched by name because a row carries nothing else to match on.
 * Two chats with one name both get the mark, and both lose it when the reaction
 * is seen; that is the same limit the chat list watcher has always had.
 */
'use strict';

const ATTRIBUTE = 'data-wa-reaction';

/* A name, without the way it was written down: the bidi marks WhatsApp puts
   round one are not part of it, and neither is the kind of space inside. A row
   draws a run of spaces as no-break ones (WAReplaceRepeatingWhitespace). */
const strip = text => String(text || '')
  .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();

/* The name on a row, by the box it is drawn in. A group inside a community has
   the community's name above its own, with a title as well and first in the row,
   so the first title is the wrong one there. It is the right one on a row
   without the box, which is how the chat list watcher reads them all. */
const nameOn = row => row.querySelector('[data-testid="cell-frame-title"] span[title]') ||
                      row.querySelector('span[title]');

/* The rows on screen, marked or unmarked to match `wanted` (name -> emoji).
   Answers how many rows carry the mark. */
const apply = (doc, wanted) => {
  const pane = doc && doc.querySelector('#pane-side');
  if (!pane) return 0;
  let marked = 0;
  for (const row of pane.querySelectorAll('[role="row"]')) {
    const name = nameOn(row);
    if (!name) continue;
    const emoji = wanted.get(strip(name.getAttribute('title'))) || '';
    if (emoji) {
      if (name.getAttribute(ATTRIBUTE) !== emoji) name.setAttribute(ATTRIBUTE, emoji);
      marked++;
    } else if (name.hasAttribute(ATTRIBUTE)) {
      name.removeAttribute(ATTRIBUTE);
    }
  }
  return marked;
};

/* From what store.js reports -- [{ title, emoji }] -- to name -> emoji. The
   newest reaction in a chat is listed last and wins. */
const wantedFrom = list => {
  const out = new Map();
  for (const one of Array.isArray(list) ? list : []) {
    const name = strip(one && one.title);
    const emoji = String((one && one.emoji) || '').trim();
    if (name && emoji) out.set(name, emoji);
  }
  return out;
};

const start = ({ document: doc = typeof document !== 'undefined' ? document : null,
                 Observer = typeof MutationObserver === 'function' ? MutationObserver : null,
                 setTimer = setTimeout } = {}) => {
  let wanted = new Map();
  let observer = null;
  let timer = null;

  const sweep = () => {
    timer = null;
    apply(doc, wanted);
  };
  const soon = () => { if (timer === null) timer = setTimer(sweep, 100); };

  /* Rows are drawn and dropped as the list scrolls, and the pane itself is
     rebuilt now and then, so the marks are put back on every change -- but the
     list is only watched while there is something to mark. */
  const watch = on => {
    if (on && !observer && Observer && doc && doc.body) {
      observer = new Observer(soon);
      observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['title'] });
    } else if (!on && observer) {
      observer.disconnect();
      observer = null;
    }
  };

  return {
    set: list => {
      wanted = wantedFrom(list);
      if (doc) apply(doc, wanted);
      watch(wanted.size > 0);
    },
  };
};

module.exports = { start, apply, wantedFrom, ATTRIBUTE };
