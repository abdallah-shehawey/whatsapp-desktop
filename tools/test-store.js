/*
 * The number on the tray, counted off WhatsApp's own store.
 *
 * Issue #28: a chat opened here lost the number beside it and the tray stayed
 * marked. The row reads the optimistic unread count and the old count read the
 * raw `unreadCount`, which waits for the read to be accepted. The store here is
 * a small copy of WhatsApp's: collections with `on`, chats that carry both
 * counts, and the getter and flag that WhatsApp's row and title read.
 */
'use strict';

let failures = 0;
const check = (label, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log('  ok   ' + label); return; }
  failures++;
  console.log('  FAIL ' + label + '\n         got  ' + JSON.stringify(got) +
              '\n         want ' + JSON.stringify(want));
};

const collection = models => {
  const handlers = {};
  return {
    models,
    get length() { return models.length; },
    getModelsArray: () => models.slice(),
    get: id => models.find(m => m.id._serialized === id) || null,
    on: (event, fn) => { (handlers[event] = handlers[event] || []).push(fn); },
    trigger: (event, ...args) => { for (const fn of handlers[event] || []) fn(...args); },
  };
};

const chat = (id, fields) => Object.assign({
  id: { _serialized: id, server: id.split('@')[1] },
  unreadCount: 0,
  unreadMentionCount: 0,
}, fields);

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const run = async ({ withGetter }) => {
  const opened = chat('broadcast-like@c.us', { unreadCount: 2, optimistic: 2, showUnreadInTitle: true });
  const other = chat('friend@c.us', { unreadCount: 3, optimistic: 3, showUnreadInTitle: true });
  const archived = chat('old@c.us', { unreadCount: 4, optimistic: 4, showUnreadInTitle: false, archive: true });
  const mutedGroup = chat('team@g.us', {
    unreadCount: 9, optimistic: 9, unreadMentionCount: 0, showUnreadInTitle: true,
    mute: { expiration: -1 },
  });
  const chats = collection([opened, other, archived, mutedGroup]);
  const msgs = collection([]);

  const modules = {
    WAWebChatCollection: { ChatCollection: chats },
    WAWebMsgCollection: { MsgCollection: msgs },
  };
  if (withGetter) {
    modules.WAWebFrontendChatGetters = { getOptimisticUnreadCount: c => c.optimistic };
  }
  global.window = {
    require: name => {
      if (!(name in modules)) throw new Error('Requiring unknown module "' + name + '"');
      return modules[name];
    },
  };

  const sent = [];
  const store = require('../src/page/store.js').start({
    send: (channel, payload) => sent.push([channel, payload]),
    log: () => {},
    fetchAvatar: async () => '',
    faceFor: () => '',
  });
  const counts = () => sent.filter(([channel]) => channel === 'store-count').map(([, c]) => c);

  await wait(1000);
  check('the store comes up', store.ready, true);
  check('archived chats stay out, a muted group counts its reply once',
        counts().pop(), { chats: 3, messages: 6 });

  /* Opened here: WhatsApp drops the optimistic count and the title flag at once,
     and the raw count stays where it was because the read was never accepted. */
  opened.optimistic = 0;
  opened.showUnreadInTitle = false;
  chats.trigger('change:showUnreadInTitle', opened, false);
  await wait(400);
  check('a chat read here leaves the tray, raw count or not',
        counts().pop(), { chats: 2, messages: 4 });

  other.optimistic = 0;
  other.showUnreadInTitle = false;
  mutedGroup.optimistic = 0;
  mutedGroup.showUnreadInTitle = false;
  chats.trigger('change:showUnreadInTitle', other, false);
  await wait(400);
  check('and the tray clears once everything shown is read',
        counts().pop(), { chats: 0, messages: 0 });
  /* The map banners are withdrawn against counts what the rows show too; the
     archived chat is still unread, it is only left off the tray. */
  check('the withdrawal map reads the same counts as the rows', store.unreadNow(),
        { 'old@c.us': 4 });
  delete require.cache[require.resolve('../src/page/store.js')];
};

const runFallback = async () => {
  /* A build where the getter and the flag have moved: the raw count and the
     mute rule are all there is, which is how the count read before. */
  const plain = chat('a@c.us', { unreadCount: 2 });
  const muted = chat('b@g.us', { unreadCount: 5, unreadMentionCount: 1, mute: { expiration: -1 } });
  const chats = collection([plain, muted]);
  const modules = {
    WAWebChatCollection: { ChatCollection: chats },
    WAWebMsgCollection: { MsgCollection: collection([]) },
  };
  global.window = { require: name => {
    if (!(name in modules)) throw new Error('unknown ' + name);
    return modules[name];
  } };
  const sent = [];
  require('../src/page/store.js').start({
    send: (channel, payload) => sent.push([channel, payload]),
    log: () => {}, fetchAvatar: async () => '', faceFor: () => '',
  });
  await wait(1000);
  check('without the getter, the raw count and the mute rule still count',
        sent.filter(([c]) => c === 'store-count').map(([, c]) => c).pop(),
        { chats: 2, messages: 3 });
  delete require.cache[require.resolve('../src/page/store.js')];
};

(async () => {
  await run({ withGetter: true });
  await runFallback();
  delete global.window;
  if (failures) { console.log('store: ' + failures + ' failure(s)'); process.exit(1); }
  console.log('store: all passed');
  process.exit(0);
})();
