/*
 * The banner the app raises for what WhatsApp's store reported: what it says,
 * in the desktop's language, and what it leaves out -- everything about a
 * locked chat, and the words with "Show previews" off in WhatsApp's settings.
 * What the page sends is checked in test-store.js; this replays the other half,
 * the real code from main.js, with no Electron and no desktop.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const bidi = require('../src/bidi.js');
const wording = require('../src/wording.js');
const { reactionWords, markWords } = require('../src/i18n.js');

const main = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
const slice = (from, to) => {
  const start = main.indexOf(from);
  const end = main.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`Could not find "${from}" in main.js`);
  return main.slice(start, end);
};

let failures = 0;
const check = (label, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) {
    console.log('  ok   ' + label);
    return;
  }
  failures++;
  console.log('  FAIL ' + label + '\n         got  ' + JSON.stringify(got) +
              '\n         want ' + JSON.stringify(want));
};

let locale = 'en';
const raised = [];
const tones = [];
const sent = [];
const logged = [];
const page = { id: 'main', chatTitles: new Map(), contents: { send: (channel, what) => sent.push([channel, what]) } };
const context = {
  console: { log: (...args) => logged.push(args.map(String).join(' ')) },
  Map, String, Boolean,
  TITLE: 'WhatsApp', MAIN: 'main',
  bidi, reactionWords, markWords, desktopLocale: () => locale,
  storeBannersAreOurs: () => true, tagged: (_, key) => key, bannerTitle: (_, title) => title,
  banners: { show: banner => { raised.push(banner); return {}; } },
  showAccount() {}, showWindowForClick() {}, alive: () => true,
  playTone: () => tones.push(true),
};
vm.runInNewContext(slice('const inWords = mark =>', '\n') + '\n' +
  slice('const announceStoreMessage = (page, note) =>', '/* ----') +
  '\nglobalThis.announce = announceStoreMessage;', context, { filename: 'main.js (store banner)' });

/* One note, and the banner it made: the text as it is read, without the marks
   that only say which way it runs. */
const plain = text => String(text).replace(/[\u200e\u200f\u2066-\u2069\ufe0e\ufe0f]/g, '');
const announce = note => {
  raised.length = tones.length = sent.length = logged.length = 0;
  context.announce(page, { msg: 'M1', chat: 'friend@c.us', title: 'Mega', sender: '', mark: '', text: '',
                           aimed: '', story: '', avatar: 'face', silent: false, hidden: false, why: 'add', ...note });
  const banner = raised[0];
  if (!banner) return null;
  banner.onClick();
  return { title: banner.title, body: plain(banner.body), redacted: plain(banner.redacted), icon: banner.icon,
           tone: tones.length === 1, click: sent[0] && sent[0][1], log: logged.join('\n') };
};
const M = wording.MARKS;

let banner = announce({ text: 'see you at five' });
check('a message is its words', [banner.title, banner.body, banner.icon, banner.tone], ['Mega', 'see you at five', 'face', true]);
check('with previews hidden it is that one came', banner.redacted, 'New message');
check('and the click opens its chat', banner.click, { chat: 'friend@c.us', name: 'Mega', preview: 'see you at five', story: '' });
check('a picture is its mark and its caption', announce({ mark: M.image, text: 'look' }).body, '\u{1F4F7} Photo look');
check('a message with no words this client can read is still a message', announce({}).body, 'New message');
check('a group says who, and what is for the user comes first',
      announce({ title: 'Team', sender: 'Ali', aimed: wording.MENTION_MARK, text: 'hey' }).body, 'Mentioned you: Ali: hey');

/* "Show previews" off in WhatsApp's own settings, whatever this client's are. */
check('previews off: words are not shown', announce({ hidden: true, text: 'see you at five' }).body, 'New message');
check('a picture is only a picture', announce({ hidden: true, mark: M.image, text: 'look' }).body, '\u{1F4F7} Photo');
check('a group does not say who, and still says it is for the user',
      announce({ hidden: true, title: 'Team', sender: 'Ali', aimed: wording.REPLY_MARK, text: 'hey' }).body, 'Replied to you: New message');
check('a reaction leaves the message out',
      announce({ hidden: true, why: 'reaction', emoji: '\u{1F44D}', about: 'secret', join: 'space', sender: 'Ali' }).body, '\u{1F44D} Reaction');

/* A sound switched off in WhatsApp's own settings. */
banner = announce({ silent: true, text: 'hey' });
check('its sound off: the banner without the tone', [banner.body, banner.tone], ['hey', false]);

/* A chat behind WhatsApp's lock. The page leaves its name, face and words out;
   were one to slip through, it would go no further than here. */
banner = announce({ locked: true, title: 'Secret Friend', sender: 'Secret Friend', text: 'a secret', avatar: 'face', emoji: '\u{1F44D}', about: 'a secret' });
check('a locked chat: that something came', [banner.title, banner.body, banner.redacted, banner.icon],
      ['WhatsApp', 'New message', 'New message', undefined]);
check('nothing of it in the banner, the click or the log', /secret|\u{1F44D}/iu.test(JSON.stringify(banner)), false);
check('the click asks for the chat, and WhatsApp asks for the code', banner.click.chat, 'friend@c.us');
check('and what is remembered of its name is not its name', page.chatTitles.get('friend@c.us'), 'a locked chat');
check('a reaction there is no more than that', announce({ locked: true, why: 'reaction', emoji: '\u{1F44D}', about: 'x' }).body, 'New message');
check('a missed call there says it was a call',
      announce({ locked: true, title: undefined, mark: wording.MISSED.video }).body, plain(wording.MISSED.video));

/* A story opens as itself: the click carries the message it was posted in. */
check('a story\'s click has the story to open',
      announce({ mark: wording.STATUS_MENTION_MARK, story: 'false_status@broadcast_S1' }).click.story, 'false_status@broadcast_S1');
check('a note about nobody\'s chat is not raised', announce({ title: '' }), null);

/* The desktop's language, and not the one this is written in. */
locale = 'es_ES.UTF-8';
check('in Spanish: a message', announce({ hidden: true, text: 'hola' }).body, 'Mensaje nuevo');
check('a voice note keeps its length', announce({ mark: M.ptt + ' (0:41)' }).body, '\u{1F3A4} Mensaje de voz (0:41)');
check('a missed call', announce({ mark: wording.MISSED.voice }).body, '\u{1F4DE} Llamada perdida');
check('what is for the user', announce({ title: 'Grupo', sender: 'Ali', aimed: wording.MENTION_MARK, text: 'hola' }).body, 'Te mencionaron: Ali: hola');
check('a story', announce({ mark: wording.STATUS_MENTION_MARK }).body, 'Te mencionó en privado en su estado');
check('a reaction', announce({ why: 'reaction', emoji: '\u{1F44D}', about: 'hola', join: 'space', sender: 'Ali' }).body, 'Ali reaccionó con \u{1F44D} a tu mensaje: hola');
check('a locked chat', announce({ locked: true }).body, 'Mensaje nuevo');
check('and the words a person wrote are left alone', announce({ text: 'Photo' }).body, 'Photo');

/* What a page says is waiting, once it has been loaded again: the banners of a
   chat read in the meantime come down, those of one it has not named yet stay,
   and so do another account's. */
{
  const up = new Map([['read@c.us', 2], ['partly@c.us', 3], ['late@c.us', 1], ['other/read@c.us', 1]]);
  const work = {
    console: { log() {} }, Number, Object, Map,
    tagged: (_, chat) => chat,
    chatOfKey: (_, key) => (key.startsWith('other/') ? null : key),
    banners: {
      keys: () => [...up.keys()], countFor: key => up.get(key) || 0,
      trim: (key, keep) => { const gone = Math.max(0, up.get(key) - keep); up.set(key, up.get(key) - gone); return gone; },
    },
  };
  vm.runInNewContext(slice('const storeRead = (page, chatId, unread) =>', '/* The conversation on screen.') + '\n' +
    slice('const storeUnread = (page, map) =>', '/* Whether the store') +
    '\nglobalThis.said = storeUnread;', work, { filename: 'main.js (what is unread)' });
  work.said({ id: 'main', chatTitles: new Map() }, { 'read@c.us': 0, 'partly@c.us': 1, 'quiet@c.us': 0 });
  check('read while the page was away: its banners come down', up.get('read@c.us'), 0);
  check('read in part: the newest stays', up.get('partly@c.us'), 1);
  check('a chat the page has not put up yet keeps its own', up.get('late@c.us'), 1);
  check('and another account answers for itself', up.get('other/read@c.us'), 1);
}

if (failures) {
  console.log(`\n${failures} store banner check(s) failed`);
  process.exit(1);
}
console.log('\nstore banner checks pass');
