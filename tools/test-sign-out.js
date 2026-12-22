/*
 * An account that signs out leaves a page on the login code, and nothing of
 * what was waiting in it: not on the tray, not on the launcher's icon, and not
 * in the notification centre. Replay the real code from main.js: no Electron,
 * no account and no desktop.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');
const { tagged, untagged } = require('../src/accounts.js');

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

const SECOND = '0123456789abcdef';
const pages = new Map();
const tray = [];
const badge = [];
const closed = [];
const ringing = [];
const up = new Set();
const ipcMain = new EventEmitter();
const context = {
  console: { log() {}, warn() {} }, Map, Set, Number, String, Date, JSON, clearTimeout,
  MAIN: 'main', TITLE: 'WhatsApp', TITLE_FALLBACK_MS: 1000,
  pages, shown: null, win: null, ipcMain, alive: () => true,
  pageFor: sender => [...pages.values()].find(page => page.contents === sender) || null,
  tray: { setAttention: on => tray.push(on) },
  app: { set badgeCount(count) { badge.push(count); } }, badgeShown: 0,
  banners: { keys: () => [...up], closeKey: key => { up.delete(key); closed.push(key); }, closeMessage: id => ringing.push(id) },
  tagged: (page, value) => tagged(page.id, value), chatOfKey: (page, key) => untagged(page.id, key),
  bannersAreOurs: () => true, describeThenNotify() { throw new Error('nothing arrived'); },
};
vm.runInNewContext([
  slice('const windowTitle = title =>', '/* WhatsApp Web puts "(3) WhatsApp"'),
  slice('const onTitle = (page, title) =>', '/* ----'),
  slice('const withdrawRinging = (page = shown,', '/* The banners for a chat that has stopped'),
  slice('const closeBannersOf = page =>', '/* Take an account out:'),
  'globalThis.navigated = (page, contents) => {' +
    slice("contents.on('did-navigate', (event, url) => {", '\n  });') + '\n  });\n};',
  slice("ipcMain.on('wa:store-ready'", '/* One message, as WhatsApp described it'),
  slice("ipcMain.on('wa:store-reactions'", '/* The conversation on screen, reported by the page'),
  'globalThis.titled = onTitle;',
].join('\n'), context, { filename: 'main.js (sign-out)' });

const open = id => {
  const contents = Object.assign(new EventEmitter(), { send() {} });
  const page = { id, contents, connection: null, title: '(2) WhatsApp', unreadChats: 2, unreadMessages: null, waitingChats: 0,
                 unseenReactions: 0, lastArrivalAt: 0, openChat: '', activeChatId: '', unreadChatNames: new Set(),
                 withdrawing: new Map(), chatTitles: new Map(), ringing: new Set(), storeLive: false };
  pages.set(id, page);
  context.navigated(page, contents);
  const says = (channel, what) => ipcMain.emit('wa:' + channel, { sender: contents }, what);
  says('store-ready', { ready: true });
  says('store-count', { messages: 5, chats: 2 });
  says('store-reactions', { chats: 1 });
  page.chatTitles.set('a@c.us', 'Ali');
  up.add(tagged(id, 'a@c.us'));
  page.goTo = url => contents.emit('did-navigate', {}, url);
  page.says = says;
  return page;
};
const mark = () => [tray[tray.length - 1], context.badgeShown];

const first = open('main');
const second = open(SECOND);
check('two accounts with five messages each', mark(), [true, 10]);

first.goTo('https://web.whatsapp.com/');
check('a reload is not a sign-out', [mark(), closed], [[true, 10], []]);

second.ringing.add('ring\u001f1');
second.goTo('https://web.whatsapp.com/?post_logout=1&logout_reason=0');
check('one signs out: what is left is the other one\'s', mark(), [true, 5]);
check('its banners go, and nobody else\'s', [closed, [...up]], [[SECOND + '\u001fa@c.us'], ['a@c.us']]);
check('and so does a call it was ringing for', ringing, [SECOND + '\u001fring\u001f1']);
check('it does not remember the names of chats that are not there', second.chatTitles.size, 0);

first.goTo('https://web.whatsapp.com/?utm=x&post_logout=1');
check('the other one signs out as well: nothing is marked', [mark(), [...up]], [[false, 0], []]);

/* A phone linked on the login page the account left. */
second.says('store-ready', { ready: true });
second.says('store-count', { messages: 3, chats: 1 });
check('the next account on that page counts for itself', mark(), [true, 3]);

/* The sign-out nobody was told of: the network was down for that page, and the
   one that came up in its place is a login page with an ordinary address. */
context.titled(second, 'WhatsApp');
check('while the store answers, the title does not', mark(), [true, 3]);
second.says('store-ready', { ready: false });
check('given up on, the store leaves no count behind it', mark(), [false, 0]);

if (failures) {
  console.log(`\n${failures} sign-out check(s) failed`);
  process.exit(1);
}
console.log('\nsign-out checks pass');
