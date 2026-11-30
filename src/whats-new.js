/*
 * What's new: a feature announced once, the first time the client is opened
 * after the release that brought it, and never again.
 *
 * The card is WhatsApp-shaped -- a short looping animation of the feature at
 * the top, a title, two lines, a button that does the thing and one that puts
 * the card away -- and it is drawn in the page by src/page/whats-new.js. This
 * file is the part that decides: which announcements there are, which of them
 * this profile has already been shown, and the words, in the desktop's
 * language.
 *
 * "Shown" is written the moment the card is on screen, not when it is closed:
 * a client quit or killed with the card up has still shown it, and the promise
 * is once. The page only puts it up for the account on screen, in a window that
 * is on screen, once that account is signed in -- so a client that starts in
 * the tray at login does not spend its one showing on a window nobody sees.
 *
 * A fresh profile gets the card as well, after its first sign-in: someone who
 * has just installed the client has not heard of the feature either.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { createTranslator } = require('./i18n');

/* Every announcement, oldest first. One is shown per start, so two new ones
   arriving in a single release come up on two starts rather than stacked. */
const NOTES = Object.freeze([
  Object.freeze({ id: 'accounts' }),
]);

class WhatsNew {
  constructor(file) {
    this.file = file;
    this.seen = new Set();
    this.load();
  }

  load() {
    let raw;
    try { raw = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { return; }
    if (!raw || !Array.isArray(raw.seen)) return;
    for (const id of raw.seen) if (typeof id === 'string') this.seen.add(id);
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      const temp = this.file + '.' + process.pid + '.tmp';
      fs.writeFileSync(temp, JSON.stringify({ seen: [...this.seen] }) + '\n', { mode: 0o600 });
      fs.renameSync(temp, this.file);
    } catch (e) {
      console.warn('what\'s new: could not remember what was shown (%s)', e.message);
    }
  }

  /* The next announcement this profile has not been shown, or null. */
  pending() {
    return NOTES.find(note => !this.seen.has(note.id)) || null;
  }

  /* Shown, for good. False for an id nobody announces or one already shown. */
  markSeen(id) {
    if (!NOTES.some(note => note.id === id) || this.seen.has(id)) return false;
    this.seen.add(id);
    this.save();
    return true;
  }
}

/* What the card for one announcement says, in the desktop's language. */
const words = (id, locale) => {
  const t = createTranslator(locale);
  if (id === 'accounts') {
    return {
      badge: t('New'),
      title: t('Add more than one account'),
      body: t('Keep your work and personal accounts side by side. Press + in the rail, scan the code with the other phone, and switch between them with a click. Messages reach you from every account.'),
      steps: [t('Press +'), t('Scan the code'), t('Switch with a click')],
      act: t('Add an account'),
      dismiss: t('Got it'),
      close: t('Close'),
    };
  }
  return null;
};

module.exports = { WhatsNew, NOTES, words };
