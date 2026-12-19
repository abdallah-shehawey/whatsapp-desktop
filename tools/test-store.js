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
    get: id => models.find(m => m.id._serialized === ((id && id._serialized) || id)) || null,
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

/*
 * An archived chat with "Keep chats archived" on, which the phone keeps quiet
 * about and this client announced. The settings model is WhatsApp's shape:
 * `archive` is { enabled, classic } and the switch is enabled && !classic.
 */
const runArchive = async () => {
  const wid = id => ({ _serialized: id, server: id.split('@')[1] });
  const dm = chat('old@c.us', { archive: true });
  const club = chat('club@g.us', { archive: true });
  const friend = chat('friend@c.us', {});
  const carol = chat('carol@c.us', { mute: { expiration: -1 } });
  const chats = collection([dm, club, friend, carol]);
  const msgs = collection([]);
  const reactions = collection([]);
  const setting = { enabled: true, classic: false };
  const modules = {
    WAWebChatCollection: { ChatCollection: chats },
    WAWebMsgCollection: { MsgCollection: msgs },
    WAWebReactionsCollection: { ReactionsCollection: reactions },
    WAWebUserPrefsMeUser: { isSerializedWidMe: s => s === 'me@c.us' },
    WAWebUserPrefsNotifications: {
      getGlobalNotificationReactionsEnabled: () => true,
      getGlobalGroupNotificationReactionsEnabled: () => true,
    },
    /* window.require answers with the default export itself, as the live page
       does: no `.default` on it. */
    WAWebSettingsModel: { archive: setting },
    WAWebSettingsGetters: {
      getShowArchiveV2: model => !!model.archive.enabled && !model.archive.classic,
    },
  };
  global.window = { require: name => {
    if (!(name in modules)) throw new Error('unknown ' + name);
    return modules[name];
  } };

  const sent = [];
  const store = require('../src/page/store.js').start({
    send: (channel, payload) => sent.push([channel, payload]),
    log: () => {}, fetchAvatar: async () => '', faceFor: () => '',
  });
  await wait(1000);
  check('the store comes up for the archive', store.ready, true);

  /* Past the settle window without sitting through it. */
  const realNow = Date.now;
  Date.now = () => realNow() + 10000;

  let n = 0;
  const says = async (chatId, fields) => {
    const before = sent.length;
    msgs.trigger('add', Object.assign({
      id: { fromMe: false, remote: wid(chatId), id: 'M' + (++n), _serialized: 'false_' + chatId + '_M' + n },
      type: 'chat', body: 'hello', t: Date.now() / 1000,
    }, fields));
    await wait(20);
    return sent.slice(before).some(([channel]) => channel === 'store-message');
  };
  const me = wid('me@c.us');

  check('kept archived: a direct message is quiet', await says('old@c.us', {}), false);
  check('kept archived: a reply in a direct chat is quiet too',
        await says('old@c.us', { quotedParticipant: me }), false);
  check('kept archived: an ordinary group message is quiet',
        await says('club@g.us', { author: wid('bob@c.us') }), false);
  check('kept archived: a group message naming the user is announced',
        await says('club@g.us', { author: wid('bob@c.us'), mentionedJidList: [me] }), true);
  check('kept archived: a reply to the user in a group is announced',
        await says('club@g.us', { author: wid('bob@c.us'), quotedParticipant: me }), true);
  check('kept archived: @all is not a way through',
        await says('club@g.us', { author: wid('bob@c.us'), nonJidMentions: 1 }), false);
  check('kept archived: a mention from somebody the user muted is quiet',
        await says('club@g.us', { author: wid('carol@c.us'), mentionedJidList: [me] }), false);
  check('a chat that is not archived still rings', await says('friend@c.us', {}), true);

  const reacted = async () => {
    const before = sent.length;
    const row = {
      id: { fromMe: true, remote: wid('old@c.us'), id: 'R' + (++n), _serialized: 'true_old@c.us_R' + n },
      unreadSenders: [{ senderUserJid: wid('old@c.us'), reactionText: '👍' }],
    };
    reactions.trigger('add', row);
    await wait(20);
    return sent.slice(before).some(([channel]) => channel === 'store-message');
  };
  check('kept archived: a reaction is quiet', await reacted(), false);

  /* The switch off: WhatsApp takes the chat out of the archive for the new
     message, and until it does, the chat is an ordinary one. */
  setting.enabled = false;
  check('switch off: an archived chat rings', await says('old@c.us', {}), true);
  check('switch off: so does a reaction in one', await reacted(), true);

  /* And WhatsApp's own answer, when it has one, is the answer. */
  setting.enabled = true;
  modules.WAWebNotificationHelpers = { isArchivedAndNotMentioned: msg => msg.body === 'quiet' };
  check('WhatsApp\'s own test is asked first (quiet)', await says('friend@c.us', { body: 'quiet' }), false);
  check('WhatsApp\'s own test is asked first (rings)', await says('old@c.us', { body: 'loud' }), true);

  Date.now = realNow;
  delete require.cache[require.resolve('../src/page/store.js')];
};

/*
 * Issue #28, the read that never left. WhatsApp's sendSeen claims the read
 * (pendingSeenCount = unreadCount) before it sends it, and a failure that is
 * not a server status leaves the claim behind, so every later attempt sends
 * nothing. The open chat is looked at once, the claim is dropped and sendSeen
 * asked again; what it answers is logged, and a failed retry restores the
 * claim so the row looks as it did.
 */
const runStuckRead = async () => {
  const stuck = chat('shop@c.us', { unreadCount: 2, pendingSeenCount: 2, active: true });
  stuck.msgs = collection([
    { id: { fromMe: false }, type: 'chat' },
    { id: { fromMe: true }, type: 'chat' },
    { id: { fromMe: false }, type: 'ciphertext' },
  ]);
  const chats = collection([stuck]);
  chats.getActive = () => chats.models.find(c => c.active) || null;
  const stream = { available: true };
  const asked = [];
  let behaviour = 'fail';
  const modules = {
    WAWebChatCollection: { ChatCollection: chats },
    WAWebMsgCollection: { MsgCollection: collection([]) },
    WAWebStreamModel: { Stream: stream },
    WAWebUpdateUnreadChatAction: {
      sendSeen: async ({ chat: c, threadId, afterAvailable }) => {
        asked.push({ pending: c.pendingSeenCount, threadId, afterAvailable });
        if (behaviour === 'fail') {
          c.pendingSeenCount = c.unreadCount;
          const err = new Error('update chat table failed');
          err.stack = 'Error: update chat table failed\n    at V (https://static.whatsapp.net/rsrc.php/v4/x/abc.js:1:2)';
          throw err;
        }
        c.unreadCount = 0;
        c.pendingSeenCount = 0;
      },
    },
  };
  global.window = { require: name => {
    if (!(name in modules)) throw new Error('unknown ' + name);
    return modules[name];
  } };
  const logs = [];
  const store = require('../src/page/store.js').start({
    send: () => {}, log: line => logs.push(line),
    fetchAvatar: async () => '', faceFor: () => '', readCheckMs: 50,
  });
  await wait(1000);
  check('the store comes up for the stuck read', store.ready, true);

  /* Window away: WhatsApp sends no read then, and neither does this. */
  chats.trigger('change:active', stuck, true);
  await wait(120);
  check('nothing is asked while the window is away', asked.length, 0);

  store.setFocus(true);
  await wait(120);
  check('the stuck chat is asked again, with its claim dropped',
        asked, [{ pending: 0, threadId: null, afterAvailable: false }]);
  check('the failure is written down, with no name and no words from the chat',
        logs.filter(l => l.startsWith('read:')),
        ['read: a direct chat on screen still has 2 unread that WhatsApp counts as sent (ciphertext x1, chat x1); asking it again',
         'read: WhatsApp could not mark it read: Error: update chat table failed [V (abc.js:1:2)]',
         'read: WhatsApp still counts 2 unread after asking again']);
  check('a failed retry leaves the row as it was', stuck.pendingSeenCount, 2);

  /* Not counted as present: WhatsApp queues the read itself, so it is not touched. */
  stream.available = false;
  behaviour = 'land';
  store.setFocus(false);
  store.setFocus(true);
  await wait(120);
  check('nothing is asked while WhatsApp counts the user away', asked.length, 1);

  stream.available = true;
  await wait(120);
  check('the second retry lands once the user is back', [asked.length, stuck.unreadCount], [2, 0]);
  check('and says so', logs[logs.length - 1], 'read: it landed on attempt 3');

  /* Marked unread by the user, and a claim WhatsApp has not made: left alone. */
  const marked = chat('later@c.us', { unreadCount: 1, pendingSeenCount: 1, markedUnread: true, active: false });
  const fresh = chat('new@c.us', { unreadCount: 3, pendingSeenCount: 0, active: false });
  chats.models.push(marked, fresh);
  for (const c of [marked, fresh]) {
    stuck.active = false;
    for (const o of [marked, fresh]) o.active = o === c;
    chats.trigger('change:active', c, true);
    await wait(120);
  }
  check('a chat marked unread, or one WhatsApp has not claimed, is left alone', asked.length, 2);

  delete require.cache[require.resolve('../src/page/store.js')];
};

/*
 * Issue #31: a reaction not seen yet keeps a mark on its chat after its banner
 * has gone, kept apart from the unread count, and the banner hands over the
 * parts the app needs to say it in the desktop's language.
 */
const runUnseenReactions = async () => {
  const wid = id => ({ _serialized: id, server: id.split('@')[1] });
  const friend = chat('friend@c.us', { formattedTitle: 'Friend' });
  const quiet = chat('quiet@c.us', { formattedTitle: 'Quiet', mute: { expiration: -1 } });
  const chats = collection([friend, quiet]);
  const msgs = collection([]);
  const reactions = collection([]);
  const modules = {
    WAWebChatCollection: { ChatCollection: chats },
    WAWebMsgCollection: { MsgCollection: msgs },
    WAWebReactionsCollection: { ReactionsCollection: reactions },
    WAWebUserPrefsNotifications: {
      getGlobalNotificationReactionsEnabled: () => true,
      getGlobalGroupNotificationReactionsEnabled: () => true,
    },
  };
  global.window = { require: name => {
    if (!(name in modules)) throw new Error('unknown ' + name);
    return modules[name];
  } };

  const sent = [];
  const marks = [];
  const store = require('../src/page/store.js').start({
    send: (channel, payload) => sent.push([channel, payload]),
    log: () => {}, fetchAvatar: async () => '', faceFor: () => '',
    onReactions: list => marks.push(list),
  });
  await wait(1000);
  check('the store comes up for reactions', store.ready, true);
  const realNow = Date.now;
  Date.now = () => realNow() + 10000;

  const row = (chatId, id, senders) => ({
    id: { fromMe: true, remote: wid(chatId), id, _serialized: 'true_' + chatId + '_' + id },
    unreadSenders: senders,
  });
  const latest = () => marks[marks.length - 1];
  const counted = () => {
    const said = sent.filter(([channel]) => channel === 'store-reactions');
    return said.length ? said[said.length - 1][1].chats : null;
  };

  msgs.models.push({ id: { fromMe: true, remote: wid('friend@c.us'), id: 'P1', _serialized: 'true_friend@c.us_P1' },
                     type: 'chat', body: 'see you at five' });
  const thumbs = row('friend@c.us', 'P1', [{ senderUserJid: wid('friend@c.us'), reactionText: '👍' }]);
  const beforeReaction = sent.length;
  reactions.trigger('add', thumbs);
  await wait(300);
  check('an unseen reaction marks its chat, with the emoji', latest(), [{ chat: 'friend@c.us', title: 'Friend', emoji: '👍' }]);
  check('and the app hears how many chats hold one', counted(), 1);
  check('it is not an unread message', sent.slice(beforeReaction).some(([channel]) => channel === 'store-count'), false);
  const banner = sent.find(([channel]) => channel === 'store-message');
  check('the banner carries the emoji for the app to word', banner && banner[1].emoji, '👍');
  check('and the message it landed on', banner && banner[1].about, 'see you at five');

  /* Seen on the phone: WhatsApp empties unreadSenders and the mark goes. */
  thumbs.unreadSenders = [];
  reactions.trigger('change', thumbs);
  await wait(300);
  check('seen elsewhere: the mark goes', latest(), []);
  check('and the app hears none are left', counted(), 0);

  /* Seen by opening the chat here, whatever WhatsApp records. */
  const heart = row('friend@c.us', 'P2', [{ senderUserJid: wid('friend@c.us'), reactionText: '❤️' }]);
  reactions.trigger('add', heart);
  await wait(300);
  check('a new reaction marks the chat again', latest(), [{ chat: 'friend@c.us', title: 'Friend', emoji: '❤️' }]);
  friend.active = true;
  chats.trigger('change:active', friend, true);
  await wait(300);
  check('opening the chat takes the mark down', latest(), []);
  friend.active = false;
  chats.trigger('change:active', friend, false);
  reactions.trigger('change', heart);
  await wait(300);
  check('and the same reaction does not put it back', latest(), []);

  /* A muted chat is one the user asked not to hear about. */
  reactions.trigger('add', row('quiet@c.us', 'P3', [{ senderUserJid: wid('quiet@c.us'), reactionText: '😂' }]));
  await wait(300);
  check('a muted chat gets no mark', latest(), []);

  /* The last reaction taken back: only the parent message says so. */
  const laugh = row('friend@c.us', 'P4', [{ senderUserJid: wid('friend@c.us'), reactionText: '😂' }]);
  reactions.trigger('add', laugh);
  await wait(300);
  check('marked for the new one', latest().length, 1);
  msgs.trigger('change:hasReaction', { id: laugh.id }, false);
  await wait(300);
  check('taken back: the mark goes', latest(), []);

  Date.now = realNow;
  delete require.cache[require.resolve('../src/page/store.js')];
};

(async () => {
  await run({ withGetter: true });
  await runUnseenReactions();
  await runFallback();
  await runArchive();
  await runStuckRead();
  delete global.window;
  if (failures) { console.log('store: ' + failures + ' failure(s)'); process.exit(1); }
  console.log('store: all passed');
  process.exit(0);
})();
