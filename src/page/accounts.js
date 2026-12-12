/*
 * The accounts, in WhatsApp's own rail.
 *
 * Under the Meta AI button, after a rule like the one WhatsApp draws between
 * its own groups of buttons: one round picture per account, the one on screen
 * ringed in the accent colour, each carrying its unread count the way the
 * Chats button carries its own, and a plus at the end to add one more.
 * With a single account there is nothing to choose between, so the rail holds
 * the plus and nothing else.
 *
 * Everything here is drawn by this file, in WhatsApp's own custom properties
 * (--WDS-accent, --WDS-surface-highlight, --navbar-background...) so that a
 * palette chosen in Settings, which rewrites those, recolours the accounts with
 * the rest of the rail. WhatsApp's own elements are never touched: the column
 * gains one element at its end, which React does not know about and does not
 * reconcile away, and it is put back if a re-render of the rail drops it.
 *
 * An account still on its QR code has no rail at all -- WhatsApp draws the
 * login page, not the client -- so the same buttons stand on their own at the
 * left edge there, and that is the way back from "Add account" without
 * scanning anything.
 *
 * This page also says which account it is: the number, the name and the
 * picture, read from WhatsApp's own registry, which is how the other pages can
 * draw it. Nothing here decides anything; the app does.
 */
'use strict';

const registry = require('./registry.js');

const COLUMN = '[data-testid="navbar-primary-section"] > div';
const MARK = 'data-wa-accounts';
const STYLE_ID = 'wa-accounts-style';
/* How often the rail is looked at to see whether the accounts are still in it.
   One querySelector and an isConnected a second, and nothing else. */
const PLACE_MS = 1000;
/* How soon after the page comes up it is asked who it is, and how often after
   that. A page on its QR code is asked at the first rate for ever, which is a
   property read every couple of seconds; one signed in, once a minute -- the
   only thing that changes there is a new picture or a new name. */
const ME_SOON_MS = 2000;
const ME_EVERY_MS = 60000;
/* The thumbnail the rail draws, in device pixels. Drawn at 30 CSS px, zoomed
   to 1.4 on the owner's screen, this is twice what it needs. */
const THUMB_PX = 96;

/* A plain silhouette for an account with no picture yet: a new account before
   it has been scanned, or one whose owner never set a photo. Drawn here rather
   than borrowed from WhatsApp, so it is nobody's artwork but this file's. */
const FACE = '<svg viewBox="0 0 30 30" width="30" height="30" aria-hidden="true">' +
  '<circle cx="15" cy="15" r="15" fill="currentColor" opacity=".18"/>' +
  '<circle cx="15" cy="11.5" r="5" fill="currentColor" opacity=".7"/>' +
  '<path d="M5.5 25.2c1.6-4.4 5.1-6.7 9.5-6.7s7.9 2.3 9.5 6.7A14.9 14.9 0 0 1 15 30a14.9 14.9 0 0 1-9.5-4.8z" ' +
  'fill="currentColor" opacity=".7"/></svg>';
const PLUS = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">' +
  '<path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z" fill="currentColor"/></svg>';

const CSS = `
[${MARK}] {
  --wa-account-fg: var(--WDS-content-deemphasized, rgba(134, 150, 160, 1));
  --wa-account-hover: var(--WDS-surface-highlight, rgba(127, 127, 127, 0.12));
  --wa-account-press: var(--WDS-surface-pressed, rgba(127, 127, 127, 0.2));
  --wa-account-accent: var(--WDS-accent, #00a884);
  --wa-account-ground: var(--navbar-background, #111b21);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
[${MARK}] > hr {
  align-self: stretch;
}
[${MARK}] > button {
  position: relative;
  flex: none;
  width: 40px;
  height: 40px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 9999px;
  background: transparent;
  color: var(--wa-account-fg);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  outline: none;
  transition: background-color 120ms ease;
}
[${MARK}] > button:hover {
  background: var(--wa-account-hover);
}
[${MARK}] > button:active {
  background: var(--wa-account-press);
}
[${MARK}] > button:focus-visible {
  box-shadow: inset 0 0 0 2px var(--wa-account-accent);
}
[${MARK}] .wa-account-face {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  object-fit: cover;
  display: block;
  flex: none;
}
[${MARK}] > button[aria-current="true"] .wa-account-face {
  box-shadow: 0 0 0 2px var(--wa-account-ground), 0 0 0 4px var(--wa-account-accent);
}
[${MARK}] .wa-account-badge {
  position: absolute;
  top: -3px;
  right: -3px;
  min-width: 10px;
  height: 13px;
  padding: 0 3px;
  box-sizing: content-box;
  border-radius: 9999px;
  border: 1.5px solid var(--wa-account-ground);
  background: var(--wa-account-accent);
  color: var(--wa-account-ground);
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  line-height: 13px;
  text-align: center;
  pointer-events: none;
}
/* On the login page, which keeps its own light palette whatever the theme:
   a card like the one the QR code is on, under WhatsApp's logo. */
[${MARK}][data-floating] {
  --wa-account-fg: rgba(29, 31, 31, 0.6);
  --wa-account-hover: rgba(29, 31, 31, 0.07);
  --wa-account-press: rgba(29, 31, 31, 0.13);
  --wa-account-ground: #ffffff;
  position: fixed;
  z-index: 2147483000;
  top: 64px;
  left: 24px;
  width: 56px;
  padding: 8px 0;
  box-sizing: border-box;
  background: #ffffff;
  border: 1px solid rgba(0, 0, 0, 0.85);
  border-radius: 28px;
}
[${MARK}][data-floating] > hr {
  display: none;
}
`;

/* What the rail shows, from what the app said. Kept apart from the drawing so
   the rules -- who is listed, who is ringed, who carries a number -- can be
   checked without a page.

   Ringed is the account this page IS, which is the one on screen whenever this
   page is, and which no switch changes. Ringing the account on screen instead
   -- `active`, which every switch changes in every page -- had every rail
   redrawn on every switch: the page coming forward moved its ring and its
   counts in the very frames it was first shown, and the page going did the
   same on its way out. `active` stands in only for an app that does not say. */
const model = (state, unread = {}) => {
  if (!state || !Array.isArray(state.accounts)) return null;
  const many = state.accounts.length > 1;
  const self = state.self || state.active;
  return {
    accounts: many ? state.accounts.map(one => ({
      id: one.id,
      label: one.label || (state.words && state.words.adding) || '',
      title: one.title || one.label || (state.words && state.words.adding) || '',
      picture: one.picture || '',
      current: one.id === self,
      /* Every account carries its count, the one on screen too: a number
         that vanished the moment its account was opened read as messages
         read, when nothing had been. It goes when WhatsApp says they are. */
      unread: Math.max(0, Number(unread[one.id]) || 0),
    })) : [],
    add: state.canAdd ? { label: (state.words && state.words.add) || '' } : null,
  };
};

/* What takes new elements: where the box stands and who is in it. A ring, a
   count, a name or a picture is changed on the buttons already there. Built
   afresh, every picture was a new <img> loading its data: URL again -- drawn
   empty until it had, which is the rail flickering on every count that moved,
   and on the first switches before the decoded pictures were cached -- and the
   button under the pointer lost its hover and faded it back in. */
const frameOf = (shape, where) =>
  where + '\u001f' + shape.accounts.map(one => one.id).join(',') + '\u001f' + (shape.add ? '+' : '');

const start = ({ send, on, log = () => {}, window: view = window }) => {
  const doc = view.document;
  const grab = name => registry.grab(view, name);

  let state = null;
  let unread = {};
  let node = null;
  let drawn = '';
  /* The shape last drawn, which the buttons ask at the click: one built while
     another account was ringed must not act on that. */
  let latest = null;

  /* ------------------------------------------------------------ drawing */

  const ensureStyle = () => {
    if (doc.getElementById(STYLE_ID) || !doc.head) return;
    const sheet = doc.createElement('style');
    sheet.id = STYLE_ID;
    sheet.textContent = CSS;
    doc.head.appendChild(sheet);
  };

  const face = (picture, label) => {
    if (picture) {
      const img = doc.createElement('img');
      img.className = 'wa-account-face';
      img.alt = '';
      img.draggable = false;
      img.src = picture;
      return img;
    }
    const span = doc.createElement('span');
    span.className = 'wa-account-face';
    span.innerHTML = FACE;
    span.setAttribute('aria-hidden', 'true');
    return span;
  };

  /* Everything on a button but the element itself, written only where it
     differs: a write that changes nothing still costs a style recalculation. */
  const dress = (button, one) => {
    if (button.getAttribute('aria-label') !== one.label) button.setAttribute('aria-label', one.label);
    if (button.title !== one.title) button.title = one.title;
    if (one.current !== (button.getAttribute('aria-current') === 'true')) {
      if (one.current) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    const shown = button.querySelector('.wa-account-face');
    const had = shown && shown.tagName === 'IMG' ? shown.getAttribute('src') || '' : '';
    if (!shown || had !== one.picture) {
      const fresh = face(one.picture, one.label);
      if (shown) shown.replaceWith(fresh);
      else button.insertBefore(fresh, button.firstChild);
    }
    let badge = button.querySelector('.wa-account-badge');
    if (!one.unread) {
      if (badge) badge.remove();
      return;
    }
    const count = one.unread > 99 ? '99+' : String(one.unread);
    if (!badge) {
      badge = doc.createElement('span');
      badge.className = 'wa-account-badge';
      button.appendChild(badge);
    }
    if (badge.textContent !== count) badge.textContent = count;
  };

  const build = (shape, floating) => {
    const box = doc.createElement('div');
    box.setAttribute(MARK, '');
    if (floating) box.setAttribute('data-floating', '');

    /* WhatsApp's own rule, by its own classes, so it is the same line in the
       same colour as the one above Meta AI. */
    const theirs = doc.querySelector(COLUMN + ' > hr');
    const rule = doc.createElement('hr');
    if (theirs) rule.className = theirs.className;
    box.appendChild(rule);

    for (const one of shape.accounts) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.setAttribute('data-wa-account', one.id);
      button.appendChild(face(one.picture, one.label));
      dress(button, one);
      button.addEventListener('click', event => {
        event.preventDefault();
        const now = latest && latest.accounts.find(each => each.id === one.id);
        if (now && !now.current) send('account-switch', one.id);
      });
      button.addEventListener('contextmenu', event => {
        event.preventDefault();
        event.stopPropagation();
        send('account-menu', one.id);
      });
      box.appendChild(button);
    }

    if (shape.add) {
      const plus = doc.createElement('button');
      plus.type = 'button';
      plus.setAttribute('data-wa-account-add', '');
      plus.setAttribute('aria-label', shape.add.label);
      plus.title = shape.add.label;
      plus.innerHTML = PLUS;
      plus.addEventListener('click', event => {
        event.preventDefault();
        send('account-add', null);
      });
      plus.addEventListener('contextmenu', event => { event.preventDefault(); event.stopPropagation(); });
      box.appendChild(plus);
    }
    return box;
  };

  /* WhatsApp's login page: a QR code to scan, or the phone-number form and the
     code screen that replace it -- all of them link-device-* in WhatsApp's own
     test ids. None of them has the rail. */
  const onLoginPage = () =>
    !!doc.querySelector('[data-ref] canvas, canvas[aria-label], [data-testid^="link-device"]');

  const place = () => {
    const shape = model(state, unread);
    if (!shape || !doc.body) return;
    const column = doc.querySelector(COLUMN);
    /* The floating copy only where it is the one way back: on a login page,
       with another account to go back to. */
    const floating = !column && shape.accounts.length > 1 && onLoginPage();
    const wanted = frameOf(shape, column ? 'rail' : floating ? 'float' : 'none');
    latest = shape;

    if (wanted !== drawn || !node) {
      if (node) node.remove();
      node = null;
      drawn = wanted;
      if (!column && !floating) return;
      ensureStyle();
      node = build(shape, floating);
      (column || doc.body).appendChild(node);
      return;
    }
    const buttons = node.querySelectorAll('button[data-wa-account]');
    shape.accounts.forEach((one, n) => { if (buttons[n]) dress(buttons[n], one); });
    const plus = node.querySelector('button[data-wa-account-add]');
    if (plus && shape.add && plus.getAttribute('aria-label') !== shape.add.label) {
      plus.setAttribute('aria-label', shape.add.label);
      plus.title = shape.add.label;
    }
    /* Dropped by a re-render of the rail, or still there but not last because
       React added a button of its own after it: the same box goes back to the
       end, pictures and all. */
    const home = column || doc.body;
    if (node.parentElement !== home || (column && column.lastElementChild !== node)) home.appendChild(node);
  };

  on('accounts', next => { state = next; place(); });
  on('accounts-unread', map => { unread = map && typeof map === 'object' ? map : {}; place(); });
  view.setInterval(place, PLACE_MS);

  /* ------------------------------------------------------------ identity */

  /* A thumbnail small enough to keep, drawn from whatever WhatsApp serves. The
     URL it holds is signed and expires, and the image behind it is the full
     picture -- fifty kilobytes on the account measured -- so it is fetched once
     here, scaled, and handed over as a data: URL. */
  const thumbnail = async url => {
    try {
      const response = await view.fetch(url);
      if (!response.ok) return '';
      const bitmap = await view.createImageBitmap(await response.blob());
      const side = Math.min(bitmap.width, bitmap.height);
      const canvas = doc.createElement('canvas');
      canvas.width = canvas.height = THUMB_PX;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side,
                    0, 0, THUMB_PX, THUMB_PX);
      if (bitmap.close) bitmap.close();
      return canvas.toDataURL('image/jpeg', 0.86);
    } catch (e) {
      return '';
    }
  };

  let said = '';
  let asking = false;
  /* Whether the answer is whole: a number and a picture, or a number and a
     good while of asking for a picture that never came -- an account with no
     photo set. Until then the page is asked at the quick rate: WhatsApp has
     the number long before it has fetched the face. */
  let whole = false;
  let rounds = 0;
  const whoAmI = async () => {
    if (asking) return;
    asking = true;
    try {
      const prefs = grab('WAWebUserPrefsMeUser');
      const wid = prefs && typeof prefs.getMaybeMePnUser === 'function' ? prefs.getMaybeMePnUser() : null;
      const phone = wid ? String(wid.user || String(wid._serialized || '').split('@')[0] || '') : '';
      if (!/^\d{5,20}$/.test(phone)) return;
      const conn = grab('WAWebConnModel');
      const name = conn && conn.Conn && typeof conn.Conn.pushname === 'string' ? conn.Conn.pushname.trim() : '';
      let url = '';
      const pics = grab('WAWebProfilePicThumbCollection');
      const collection = pics && pics.ProfilePicThumbCollection;
      try {
        let thumb = collection && collection.get(wid);
        if (!thumb && collection && typeof collection.find === 'function') thumb = await collection.find(wid);
        if (thumb) url = String(thumb.imgFull || thumb.img || thumb.eurl || '');
      } catch (e) { /* no picture to be had yet */ }
      /* The URL's signature changes while the picture does not, so the path
         stands for the picture. */
      const which = url.split('?')[0];
      rounds++;
      whole = !!url || rounds > 30;
      const signature = [phone, name, which].join('\u001f');
      if (signature === said) return;
      const picture = url ? await thumbnail(url) : '';
      if (url && !picture) { whole = false; return; } // again next round rather than forget the face
      said = signature;
      send('account-me', { phone, name: name || undefined, picture });
      log('accounts: this page is signed in' + (picture ? ', with its picture' : ''));
    } finally {
      asking = false;
    }
  };
  const ask = () => {
    whoAmI().catch(() => {}).then(() => view.setTimeout(ask, whole ? ME_EVERY_MS : ME_SOON_MS));
  };
  view.setTimeout(ask, ME_SOON_MS);

  /* Signed out the way WhatsApp's own menu signs out, so the phone drops this
     computer from its linked devices rather than keeping a device that will
     never come back. Removing an account is the only thing that asks. */
  on('account-logout', () => {
    let done = false;
    const answer = ok => { if (!done) { done = true; send('account-logged-out', { ok }); } };
    try {
      const socket = grab('WAWebSocketModel');
      if (!socket || !socket.Socket || typeof socket.Socket.logout !== 'function') { answer(false); return; }
      const result = socket.Socket.logout();
      if (result && typeof result.then === 'function') result.then(() => answer(true), () => answer(false));
      view.setTimeout(() => answer(true), 2500);
    } catch (e) {
      answer(false);
    }
  });
};

module.exports = { start, model, frameOf, MARK };
