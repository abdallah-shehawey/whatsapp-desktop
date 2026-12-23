'use strict';

const registry = require('./registry.js');

/*
 * Ctrl+F, which a browser answers with its find bar and which this client
 * answered with nothing at all (issue #11). It searches whatever is on screen:
 *
 *   the media hub   -- its own search, while the dialog is up over the rest;
 *   a conversation  -- its own message search, the panel the magnifier in its
 *                      header opens, with the caret already in the box;
 *   Calls, Channels -- the box at the top of that section, and the same for any
 *                      panel over the chat list that carries one (New chat);
 *   the chat list   -- "Search or start a new chat".
 *
 * Measured on the live client. WhatsApp's own Cmd.chatSearch opens the panel
 * the magnifier opens, and leaves the caret out of its box -- focus sits on
 * a bare div[tabindex=-1] in the drawer, so typing would go nowhere. Asked
 * again with the panel up it leaves the panel up: it does not toggle. A
 * conversation without a magnifier (a channel) has no search to open, and the
 * section's box is the next best thing.
 *
 * A box is taken only while it is the thing on top at its own centre. Every
 * section keeps the chat list mounted underneath it: on Calls the chat list's
 * box measures 391px wide, exactly as when it is showing, and only
 * elementFromPoint tells it apart -- it answers the Calls box there. The same
 * question keeps this off whatever a photo viewer or a menu is covering.
 *
 * The box of a panel that was just asked for is the exception. It slides in
 * with the panel, from beyond the edge of the window, and it used to be left
 * alone until it stood still: whatever was typed on the way went nowhere, and
 * on a machine slow enough to take a second over it the caret never came. It
 * is given the caret as soon as it is there, and again when WhatsApp takes it
 * away for that bare div, a few milliseconds later.
 */

const start = ({ press, log, window: view = window }) => {
  const doc = view.document;
  const SEARCH_ICON = /^(?:wds-ic-search|ic-search|search)$/;
  /* The date-search button, which only the message search panel draws. */
  const PANEL_ICON = /calendar-search/;
  const BOX = 'input[type="text"]';
  /* Where a box may be taken from, in the order they are asked: a panel over
     the chat list, then the chat list itself. */
  const PLACES = ['[data-testid="drawer-left"]', '#side'];
  const HUB = '[data-testid="media-hub-modal"]';
  /* What has the focus because somebody put it there, rather than a div
     WhatsApp focuses by itself. */
  const CONTROL = 'input, button, a, [role="button"], [contenteditable="true"]';
  /* The first search of a session fetches its code; give up after this. */
  const OPEN_MS = 5000;
  /* How long the caret is looked after once the panel stands in its place. */
  const SETTLE_MS = 250;
  /* How long WhatsApp's command is given before the magnifier is pressed
     instead: the command is a private name, and one deploy can empty it. */
  const COMMAND_MS = 300;
  let opening = 0;

  const grab = name => registry.grab(view, name);
  const titles = el => [...el.querySelectorAll('svg title')].map(title => title.textContent.trim());
  const onTop = el => {
    const rect = el.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return false;
    const top = doc.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return !!top && (el === top || el.contains(top));
  };
  const boxIn = root => root ? [...root.querySelectorAll(BOX)].find(onTop) || null : null;
  /* Without scrolling to it: a box still beyond the edge of the window would
     drag the whole app sideways. */
  const caretTo = box => box.focus({ preventScroll: true });
  const take = box => {
    caretTo(box);
    /* A query left from last time is selected, so the next keystroke replaces
       it -- the way a browser's find bar takes Ctrl+F. */
    if (typeof box.select === 'function') box.select();
  };
  const deepestIn = el => {
    let node = el;
    while (node.firstElementChild) node = node.firstElementChild;
    return node;
  };
  const magnifierIn = root => [...root.querySelectorAll('button, [role="button"]')]
    .find(el => titles(el).some(title => SEARCH_ICON.test(title)));

  const panel = () => {
    const drawer = doc.querySelector('[data-testid="drawer-right"]');
    return drawer && titles(drawer).some(title => PANEL_ICON.test(title)) ? drawer : null;
  };

  const messageSearch = () => {
    const header = doc.querySelector('#main header');
    if (!header) return false;
    const button = magnifierIn(header);
    if (!button || !onTop(button)) return false;

    const ready = boxIn(panel());
    if (ready) { take(ready); return true; }

    let pressed = false;
    try {
      const Cmd = grab('WAWebCmd')?.Cmd;
      const chat = grab('WAWebChatCollection')?.ChatCollection?.getActive?.();
      if (typeof Cmd?.chatSearch === 'function' && chat) Cmd.chatSearch(chat);
      else { press(button, deepestIn(button)); pressed = true; }
    } catch (err) {
      press(button, deepestIn(button));
      pressed = true;
    }

    const mine = ++opening;
    const asked = Date.now();
    let box = null;
    let inPlace = 0;
    const wait = () => {
      if (mine !== opening) return;
      const now = Date.now();
      const drawer = panel();
      const found = drawer && drawer.querySelector(BOX);
      if (found && found !== box) { box = found; inPlace = 0; take(box); }
      else if (box) {
        /* Closed again, or left for something else in it. */
        if (!found) return;
        const focused = doc.activeElement;
        if (focused !== box) {
          if (focused?.matches?.(CONTROL)) return;
          caretTo(box);
        }
        if (!inPlace && onTop(box)) inPlace = now;
        if (inPlace && now - inPlace >= SETTLE_MS) return;
      } else if (!pressed && !drawer && now - asked >= COMMAND_MS) {
        press(button, deepestIn(button));
        pressed = true;
      }
      if (now - asked < OPEN_MS) view.setTimeout(wait, 16);
      else if (!box) log('Ctrl+F: the message search did not open');
    };
    wait();
    return true;
  };

  /* The media hub, the dialog the first button at the foot of the navbar
     opens over the whole window, has a search of its own behind a button in
     it. That button is pressed: Cmd.chatSearch is the open conversation's
     search, and would open underneath the dialog. The label is the one
     WhatsApp writes in English; the magnifier icon is asked for after it, for
     a client in another language. */
  const mediaSearch = () => {
    const hub = doc.querySelector(HUB);
    if (!hub) return false;

    const ready = boxIn(hub);
    if (ready) { ++opening; take(ready); return true; }

    const button = hub.querySelector('[aria-label="Search"]') || magnifierIn(hub);
    if (!button || !onTop(button)) return false;
    press(button, deepestIn(button));

    const mine = ++opening;
    const asked = Date.now();
    const wait = () => {
      if (mine !== opening) return;
      const box = boxIn(hub);
      if (box) take(box);
      else if (Date.now() - asked < OPEN_MS) view.setTimeout(wait, 16);
    };
    wait();
    return true;
  };

  const find = () => {
    if (mediaSearch()) return true;
    if (messageSearch()) return true;
    for (const place of PLACES) {
      const box = boxIn(doc.querySelector(place));
      if (box) { ++opening; take(box); return true; }
    }
    return false;
  };

  view.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.repeat || event.isComposing) return;
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    /* The letter on a Latin layout, and the same physical key on one that
       types something else there -- ب on an Arabic one. */
    const latin = /^[a-z]$/i.test(event.key || '');
    if (latin ? event.key.toLowerCase() !== 'f' : event.code !== 'KeyF') return;
    if (find()) event.preventDefault();
  }, true);
};

module.exports = { start };
