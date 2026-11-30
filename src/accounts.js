/*
 * The WhatsApp accounts this client is signed in to.
 *
 * The first is the one it always had: the default session, the profile in
 * ~/.local/share/whatsapp-desktop itself. A client that never adds a second
 * account goes on using exactly that, and never writes a byte more. Every other
 * account has a Chromium partition of its own -- persist:account-<id>, under
 * Partitions/ in the same profile -- so two WhatsApps share nothing: not a
 * cookie, not IndexedDB, not the service worker that holds the login. That
 * isolation is the part of coach-nooreldean's pull request #4 that was right
 * from the start, and it is kept as it was.
 *
 * What is written down here is only what the rail needs before an account's
 * own page has loaded -- the name, the number and the picture it last reported
 * -- and which account was on screen. The login itself is Chromium's.
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { createTranslator } = require('./i18n');

/* The account in the default session. Never removed: it is the profile. */
const MAIN = 'main';

/* How many accounts the rail holds. Each one is a whole WhatsApp Web, which
   is four to five hundred megabytes of renderer, and the rail is a column of
   40px buttons under the ones WhatsApp draws itself. */
const LIMIT = 5;

/* A thumbnail from WhatsApp's profile picture collection is a few kilobytes.
   Anything much bigger is not a thumbnail, and has no business in a file that
   is read at every start. */
const PICTURE_MAX = 96 * 1024;
const PICTURE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
const ID = /^(?:main|[0-9a-f]{16})$/;
const PHONE = /^\d{5,20}$/;

const partitionOf = id => (id === MAIN ? null : 'persist:account-' + id);

/*
 * Banners from every account share one notification centre, and two accounts
 * can be in the same group: the same chat id, and the same message id for the
 * same message. So everything an account other than the first hands to the
 * banners -- its key, its message id, its identity -- carries the account in
 * front, and the first account's go through untouched, which keeps every id in
 * announced.json meaning what it meant before.
 */
const SEP = '\u001f';
const tagged = (id, value) => (!value || id === MAIN ? value : id + SEP + value);
/* The chat a banner key names, if the key is that account's; null if not. A
   chat id, a chat name and a ringing call's key never hold SEP at their start,
   so a key with no account in front of it is the first account's. */
const untagged = (id, key) => {
  const text = String(key);
  const at = text.indexOf(SEP);
  if (id === MAIN) return at < 0 || !ID.test(text.slice(0, at)) ? text : null;
  return at >= 0 && text.slice(0, at) === id ? text.slice(at + 1) : null;
};

/* One record, as far as it can be believed. Anything that does not look like
   what this file writes is dropped rather than repaired. */
const clean = raw => {
  if (!raw || typeof raw !== 'object' || !ID.test(String(raw.id))) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 200) : '';
  const phone = PHONE.test(String(raw.phone || '')) ? String(raw.phone) : '';
  const picture = typeof raw.picture === 'string' && raw.picture.length <= PICTURE_MAX &&
                  PICTURE.test(raw.picture) ? raw.picture : '';
  return { id: String(raw.id), name, phone, picture };
};

class Accounts {
  constructor(file) {
    this.file = file;
    this.list = [];
    this.active = MAIN;
    this.load();
  }

  load() {
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { /* none yet */ }
    const list = [];
    const seen = new Set();
    for (const one of (raw && Array.isArray(raw.accounts) ? raw.accounts : [])) {
      const record = clean(one);
      if (!record || seen.has(record.id)) continue;
      seen.add(record.id);
      list.push(record);
    }
    /* The default session's account first, always, whatever the file said. */
    const main = list.findIndex(one => one.id === MAIN);
    const first = main >= 0 ? list.splice(main, 1)[0] : { id: MAIN, name: '', phone: '', picture: '' };
    this.list = [first, ...list.slice(0, LIMIT - 1)];
    this.active = raw && this.get(raw.active) ? raw.active : MAIN;
  }

  /* Written only while there is a second account to remember. Remove the last
     of them and the file goes too, which leaves the profile as it was before
     any of this existed. */
  save() {
    try {
      if (this.list.length < 2) {
        fs.rmSync(this.file, { force: true });
        return;
      }
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      const temp = this.file + '.' + process.pid + '.tmp';
      fs.writeFileSync(temp, JSON.stringify({ active: this.active, accounts: this.list }, null, 2) + '\n',
                       { mode: 0o600 });
      fs.renameSync(temp, this.file);
    } catch (err) {
      console.warn('accounts: could not write %s (%s)', this.file, err.message);
    }
  }

  all() { return this.list.map(one => ({ ...one })); }
  get(id) { return this.list.find(one => one.id === id) || null; }
  get count() { return this.list.length; }
  get full() { return this.list.length >= LIMIT; }

  add() {
    if (this.full) return null;
    let id;
    do { id = crypto.randomBytes(8).toString('hex'); } while (this.get(id));
    const record = { id, name: '', phone: '', picture: '' };
    this.list.push(record);
    this.save();
    return { ...record };
  }

  remove(id) {
    if (id === MAIN) return false;
    const at = this.list.findIndex(one => one.id === id);
    if (at < 0) return false;
    this.list.splice(at, 1);
    if (this.active === id) this.active = MAIN;
    this.save();
    return true;
  }

  setActive(id) {
    if (!this.get(id) || this.active === id) return false;
    this.active = id;
    this.save();
    return true;
  }

  /* What an account's own page says it is. Only what arrived and looks right
     is taken; the answer is whether anything changed. */
  report(id, { name, phone, picture } = {}) {
    const record = this.get(id);
    if (!record) return false;
    const next = clean({ id, name: name ?? record.name, phone: phone ?? record.phone,
                         picture: picture ?? record.picture });
    let changed = false;
    for (const field of ['name', 'phone', 'picture']) {
      /* A number that went away is a page that signed out, not a different
         account: the rail goes on showing who it was. */
      if (field === 'phone' && !next.phone) continue;
      if (next[field] !== record[field]) { record[field] = next[field]; changed = true; }
    }
    if (changed) this.save();
    return changed;
  }

  /* Whether this account has ever been signed in -- a number reported from its
     own page. One that has not is a QR code nobody scanned. */
  linked(id) { return !!(this.get(id) || {}).phone; }

  /* The other account already signed in with this number, if there is one. */
  holder(phone, except) {
    if (!phone) return null;
    return this.list.find(one => one.id !== except && one.phone === phone) || null;
  }

  /* What to call an account where there is room for one word: its name, or its
     number when another account has the same name -- one person's two numbers
     are two accounts with one name. */
  labelOf(id) {
    const record = this.get(id);
    if (!record) return '';
    const number = record.phone ? '+' + record.phone : '';
    if (!record.name) return number;
    const shared = this.list.some(one => one.id !== id && one.name === record.name);
    return shared && number ? number : record.name;
  }

  /* What a banner from this account adds to the chat's name: which account it
     reached, and only when that is news. A message to the account on screen
     is plainly to the one being looked at, as it is with one account; one to
     an account behind it says whose it is. */
  bannerLabel(id, onScreen) {
    if (this.count < 2 || id === onScreen) return '';
    return this.labelOf(id);
  }

  /* And where there is room for more: the name with the number under it. */
  titleOf(id) {
    const record = this.get(id);
    if (!record) return '';
    const number = record.phone ? '+' + record.phone : '';
    return [record.name, number].filter(Boolean).join('\n');
  }
}

/* The few words the accounts put on screen, in the desktop's language. */
const words = locale => {
  const t = createTranslator(locale);
  return {
    add: t('Add Account'),
    remove: t('Remove Account…'),
    adding: t('New Account'),
    confirm: name => t('Remove {{name}}?', { name }),
    confirmDetail: t('This computer is signed out of it, and it leaves the linked devices on the phone. Nothing is deleted from the phone.'),
    cancel: t('Cancel'),
    removeButton: t('Remove'),
    duplicate: name => t('{{name}} is already here', { name }),
    duplicateDetail: t('The account just linked was open already, so the second copy has been signed out again.'),
    unreached: name => t('{{name}} could not be signed out from here', { name }),
    unreachedDetail: t('It is gone from this computer. If the phone still lists this computer under Linked devices, remove it there.'),
  };
};

module.exports = { Accounts, MAIN, LIMIT, partitionOf, words, clean, tagged, untagged };
