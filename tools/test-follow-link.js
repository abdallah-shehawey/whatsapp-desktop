/*
 * A link followed while the page cannot take it: the first load, a reload, the
 * connection page of a machine that is offline. The window came up and nothing
 * else happened, because the message went to a page that was not there. Replay
 * the real code from main.js against a stand-in page: no Electron, no account.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');
const links = require('../src/links.js');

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

/* A window on one page, and that page's comings and goings as Electron tells
   them: did-finish-load comes while isLoadingMainFrame still answers true, and
   did-stop-loading after it. */
const build = () => {
  const said = [];
  const shows = [];
  const contents = new EventEmitter();
  let loading = false;
  let onWhatsApp = false;
  Object.assign(contents, {
    isDestroyed: () => false,
    isLoadingMainFrame: () => loading,
    send: (channel, what) => said.push([channel, what]),
    executeJavaScript: async () => {},
    setBackgroundThrottling() {}, setZoomFactor() {},
    setWindowOpenHandler: handler => { contents.opened = handler; },
    getURL: () => 'https://web.whatsapp.com/',
  });
  const page = { id: 'main', contents, loadedAt: 0, pendingLink: null, pendingText: '',
                 connection: { isWhatsApp: () => onWhatsApp } };
  const context = {
    console: { log() {}, warn() {} }, URL, links, Date, Number, String, Object, JSON,
    debug: { trace() {} },
    win: { isDestroyed: () => false, isFocused: () => true, setTitle() {} },
    shown: page, alive: () => true,
    lock: { recordActivity() {} }, config: { get: () => undefined },
    openSettings() {}, toggleShield() {}, lockApp() {}, sendAccounts() {}, applyShield() {},
    applyStyle: async () => {}, pushFocus() {}, offerWhatsNew() {}, windowOnScreen: () => true,
    whatsNewPage: null, onTitle() {}, popupOptions: () => ({}), adoptPopup() {}, showContextMenu() {},
    onKey() {}, shortcutKey: () => '', sound: { tone: () => null },
    shell: { openExternal: async () => {} },
    showWindow: why => shows.push(why),
  };
  vm.runInNewContext(slice('const wirePage = page =>', '/* WhatsApp\'s own page for a channel link') +
    slice('const openLink = (link, why) =>', '/*') +
    '\nglobalThis.wirePage = wirePage; globalThis.openLink = openLink;', context,
    { filename: 'main.js (links)' });
  context.wirePage(page);
  return {
    page, contents, shows,
    taken: () => said.splice(0).filter(([channel]) => channel.startsWith('wa:open-')),
    follow: url => context.openLink(links.from(url), 'the test'),
    begin: () => { loading = true; },
    commit: whatsApp => { onWhatsApp = whatsApp; },
    finish: () => { contents.emit('did-finish-load'); },
    stop: () => { loading = false; contents.emit('did-stop-loading'); },
    load(whatsApp = true) { this.begin(); this.commit(whatsApp); this.finish(); this.stop(); },
    /* A click in the page on a link this client opens itself: Electron starts
       the navigation, asks, is told no, and stops. */
    click(url) {
      loading = true;
      let refused = false;
      contents.emit('will-navigate', { preventDefault: () => { refused = true; } }, url);
      this.stop();
      return refused;
    },
  };
};

const CHAT = 'whatsapp://send?phone=15550100001&text=hello';
const INVITE = 'https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv';
const CATALOG = 'https://wa.me/c/15550100002';
const CHANNEL = 'https://whatsapp.com/channel/0029Va00000000000000000A';
const chatSaid = ['wa:open-link', { phone: '15550100001', wantsText: true }];
const inviteSaid = ['wa:open-invite', { code: 'AbCdEfGhIjKlMnOpQrStUv' }];
const catalogSaid = ['wa:open-shop', { catalog: '15550100002' }];
const channelSaid = ['wa:open-channel', { channel: '0029Va00000000000000000A' }];
const every = [['a chat', CHAT, chatSaid], ['a group invite', INVITE, inviteSaid],
               ['a catalogue', CATALOG, catalogSaid], ['a channel', CHANNEL, channelSaid]];

for (const [what, url, want] of every) {
  console.log('\n' + what + ':');
  let t = build();
  t.load();
  t.follow(url);
  check('told at once to a page that is up', t.taken(), [want]);
  t.load();
  check('and not a second time by the next load', t.taken(), []);

  t = build();
  t.follow(url);
  check('one that started the client waits for the page', t.taken(), []);
  t.load();
  check('and is told once it has loaded', t.taken(), [want]);

  t = build();
  t.load();
  t.begin();
  t.follow(url);
  check('one followed during a reload waits', t.taken(), []);
  t.commit(true); t.finish(); t.stop();
  check('and is told once the page is back', t.taken(), [want]);

  t = build();
  t.load();
  t.load(false);
  t.follow(url);
  check('one followed on the connection page waits', t.taken(), []);
  t.load(false);
  check('still, when the connection page is only drawn again', t.taken(), []);
  t.load();
  check('and is told when WhatsApp is reached', t.taken(), [want]);

  t = build();
  t.load();
  const refused = t.click(url);
  check('one clicked in the page is opened there, and the page stays', [refused, t.taken()], [true, [want]]);
  check('and the window is raised for it', t.shows.length, 1);
}

console.log('\ntwo links while waiting:');
{
  const t = build();
  t.follow(INVITE);
  t.follow(CHAT);
  t.load();
  check('the second is the one opened', t.taken(), [chatSaid]);
  check('and its message is kept for the composer', t.page.pendingText, 'hello');
}

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
