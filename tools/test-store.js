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
     archived chat is still unread, it is only left off the tray. The read ones
     are in it, or there would be no telling them from the ones not there yet. */
  check('the withdrawal map reads the same counts as the rows', store.unreadNow(),
        { 'broadcast-like@c.us': 0, 'friend@c.us': 0, 'old@c.us': 4, 'team@g.us': 0 });

  /* WhatsApp puts its list up in pieces, and the store is there for the first. */
  const maps = () => sent.filter(([channel]) => channel === 'store-unread').map(([, map]) => map);
  check('what is unread is said as the store comes up', maps().length, 1);
  chats.models.push(chat('later@c.us', { unreadCount: 2, optimistic: 2 }), chat('last@c.us', { optimistic: 0 }));
  for (const late of chats.models.slice(-2)) chats.trigger('add', late);
  await wait(400);
  check('and once more for the rest of the list', maps().slice(1).map(map => [map['later@c.us'], map['last@c.us']]), [[2, 0]]);
  const realNow = Date.now;
  Date.now = () => realNow() + 10000;
  chats.models.push(chat('new@c.us', { optimistic: 0 }));
  chats.trigger('add', chats.models[chats.models.length - 1]);
  await wait(400);
  Date.now = realNow;
  check('but not for a chat that is new', maps().length, 2);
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
 * WhatsApp's own ReactionsCollection, as far as the store listens to it: a row
 * for each message reacted to, an entry in it for each emoji, and in that the
 * people who chose it. The collection speaks when a row is loaded and never
 * again. What happens to a row after that is said on its entries and on their
 * senders, in the order written here -- measured on WhatsApp's own modules.
 * A message that has gone is answered with nothing, and so is one whose chat is
 * not among `chats`.
 */
const reactionsOf = chats => {
  const rows = collection([]);
  const filed = new Map();            // the database: key -> a row nobody has loaded
  const asked = [];
  const entryOf = (row, emoji) => row.reactions.models.find(entry => entry.id === emoji);
  const senderOf = (row, who) => {
    for (const entry of row.reactions.models) {
      const sender = entry.senders.models.find(one => one.senderUserJid === who);
      if (sender) return { entry, sender };
    }
    return null;
  };
  const drop = (row, { entry, sender }) => {
    entry.senders.models.splice(entry.senders.models.indexOf(sender), 1);
    if (entry.senders.length) { row.reactions.trigger('change:senders', entry); return; }
    row.reactions.models.splice(row.reactions.models.indexOf(entry), 1);
    row.reactions.trigger('remove', entry);
  };
  return Object.assign(rows, {
    asked,
    find: async key => {
      asked.push(key);
      const loaded = rows.get(key);
      if (loaded) return loaded;
      const row = filed.get(key);
      if (!row || (chats && !chats.get(row.id.remote))) return undefined;
      rows.models.push(row);
      rows.trigger('add', row);
      return row;
    },
    file: row => { filed.set(row.id._serialized, row); return row; },
    load: row => { rows.models.push(row); rows.trigger('add', row); return row; },
    react: (row, who, emoji, t = Date.now() / 1000) => {
      const had = senderOf(row, who);
      const sender = { senderUserJid: who, reactionText: emoji, t, read: false };
      const entry = entryOf(row, emoji);
      if (entry) {
        entry.senders.models.push(sender);
        row.reactions.trigger('change:senders', entry);
      } else {
        const added = { id: emoji, senders: collection([sender]) };
        row.reactions.models.push(added);
        row.reactions.trigger('add', added);
      }
      if (had) drop(row, had);
      return row;
    },
    read: (row, who) => {
      const { entry, sender } = senderOf(row, who);
      sender.read = true;
      entry.senders.trigger('change:read', sender, true);
    },
    takeBack: (row, who) => drop(row, senderOf(row, who)),
  });
};
const reactionRow = (chatId, id) => {
  const row = {
    id: { fromMe: true, id, remote: { _serialized: chatId, server: chatId.split('@')[1] },
          _serialized: 'true_' + chatId + '_' + id },
    reactions: collection([]),
    unreadSenders: () => row.reactions.models.flatMap(entry => entry.senders.models).filter(one => !one.read),
  };
  return row;
};

/*
 * Issue #31: a reaction not seen yet keeps a mark on its chat after its banner
 * has gone, kept apart from the unread count, and the banner hands over the
 * parts the app needs to say it in the desktop's language.
 */
const runUnseenReactions = async () => {
  const [FRIEND, OTHER, QUIET, LOCKED, FILED, TEAM] =
    ['friend@c.us', 'other@c.us', 'quiet@c.us', 'locked@c.us', 'filed@c.us', 'team@g.us'];
  const friend = chat(FRIEND, { formattedTitle: 'Friend' });
  const other = chat(OTHER, { formattedTitle: 'Other' });
  const quiet = chat(QUIET, { formattedTitle: 'Quiet', mute: { expiration: -1 } });
  const team = chat(TEAM, { formattedTitle: 'Team', groupMetadata: { participants: { length: 3 } } });
  /* The line under a chat's name in the list, for a reaction in it. */
  const line = (row, emoji, timestamp) => ({ type: 'reaction', parentMsgKey: row.id._serialized,
    reactionText: emoji, sender: row.id.remote._serialized, timestamp });
  const lastYear = reactionRow(OTHER, 'OLD');
  other.chatlistPreview = line(lastYear, '👍', Date.now() - 3e10);
  const chats = collection([friend, other, quiet, team,
    chat(LOCKED, { formattedTitle: 'Locked', isLocked: true }),
    chat(FILED, { formattedTitle: 'Filed', archive: true }),
    chat('status@broadcast', { formattedTitle: 'Status' })]);
  chats.getActive = () => chats.models.find(one => one.active) || null;
  const msgs = collection([]);
  const reactions = reactionsOf(chats);
  const modules = {
    WAWebChatCollection: { ChatCollection: chats },
    WAWebMsgCollection: { MsgCollection: msgs },
    WAWebReactionsCollection: { ReactionsCollection: reactions },
    WAWebUserPrefsMeUser: { isSerializedWidMe: wid => wid === 'me@c.us' },
    WAWebUserPrefsNotifications: {
      getGlobalNotificationReactionsEnabled: () => true,
      getGlobalGroupNotificationReactionsEnabled: () => true,
    },
    WAWebReactionNotificationUtils: { isArchivedChat: one => one.archive === true },
    WAWebParticipantListUtils: { calculateUnnamedGroupFullParticipantsList: () => 'Bob, Carol' },
  };
  const storage = new Map();
  global.window = {
    require: name => {
      if (!(name in modules)) throw new Error('unknown ' + name);
      return modules[name];
    },
    localStorage: {
      getItem: key => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => { storage.set(key, String(value)); },
    },
  };

  /* One page, from its load to its reload: what it said, and nothing after. A
     new one has no rows loaded. */
  let page = 0;
  let sent, marks, face = '';
  const load = async () => {
    const mine = ++page;
    for (const row of reactions.models.splice(0)) reactions.file(row);
    reactions.asked.length = 0;
    sent = [];
    marks = [];
    const store = require('../src/page/store.js').start({
      send: (channel, payload) => { if (mine === page) sent.push([channel, payload]); },
      log: () => {}, fetchAvatar: async () => '', faceFor: () => face,
      onReactions: list => { if (mine === page) marks.push(list); },
    });
    await wait(700);
    return store;
  };
  let store = await load();
  check('the store comes up for reactions', store.ready, true);
  const realNow = Date.now;
  let ahead = 10000;                  // past the settle window
  Date.now = () => realNow() + ahead;

  const settle = () => wait(300);
  const marked = () => (marks[marks.length - 1] || []).map(({ title, emoji }) => title + ' ' + emoji);
  const said = (channel, pick) => sent.filter(([name]) => name === channel).map(([, payload]) => pick(payload));
  const raised = () => said('store-message', note => note.chat + ' ' + note.emoji);
  const withdrawn = () => said('store-gone', note => note.chat + ' ' + note.msg.split('\u001f').pop());
  const forget = () => { sent.length = 0; };
  check('a preview line from before this was installed is not news', reactions.asked, []);

  msgs.models.push({ id: { fromMe: true, remote: friend.id, id: 'P1', _serialized: 'true_friend@c.us_P1' },
                     type: 'chat', body: 'see you at five' });
  forget();
  const five = reactions.load(reactions.react(reactionRow(FRIEND, 'P1'), FRIEND, '👍'));
  for (const id of [QUIET, LOCKED, FILED, 'status@broadcast'])
    reactions.load(reactions.react(reactionRow(id, 'P1'), id, '👍'));
  await settle();
  check('an unseen reaction marks its chat, with the emoji',
        marks[marks.length - 1], [{ chat: FRIEND, title: 'Friend', emoji: '👍' }]);
  check('a muted, an archived and a locked chat get no mark, and nor does a status', marked(), ['Friend 👍']);
  check('and the app hears how many chats hold one', said('store-reactions', ({ chats: n }) => n), [1]);
  check('it is not an unread message', said('store-count', n => n), []);
  const banner = said('store-message', note => note).find(note => note.chat === FRIEND);
  check('the banner carries the emoji for the app to word, and the message it landed on',
        [banner.emoji, banner.about], ['👍', 'see you at five']);
  forget();

  /* What happens to a row already loaded, which the collection does not say. */
  reactions.react(five, FRIEND, '❤️');
  await settle();
  check('changed for another: the row follows, and one banner takes the place of the other',
        [marked(), withdrawn(), raised()], [['Friend ❤️'], ['friend@c.us 👍'], ['friend@c.us ❤️']]);
  forget();
  reactions.read(five, FRIEND);
  await settle();
  check('seen on the phone: the mark goes, and the banner with it',
        [marked(), withdrawn(), said('store-reactions', ({ chats: n }) => n)], [[], ['friend@c.us ❤️'], [0]]);
  forget();

  /* Forty people reacting to one message in a group is one piece of news. */
  const poll = reactions.load(reactions.react(reactionRow(TEAM, 'T1'), 'bob@c.us', '👍'));
  await settle();
  reactions.react(poll, 'carol@c.us', '😂', Date.now() / 1000 + 1);
  await settle();
  check('a second person on the same message is on the row, and does not ring again at once',
        [marked(), raised()], [['Team 😂'], ['team@g.us 👍']]);
  ahead += 46000;                     // three people: 30 seconds and 5 for each
  reactions.react(poll, 'dan@c.us', '👍', Date.now() / 1000 + 2);
  await settle();
  check('the next one after the quiet spell does, with the same emoji as the first',
        [marked(), raised()], [['Team 👍'], ['team@g.us 👍', 'team@g.us 👍']]);
  reactions.takeBack(poll, 'dan@c.us');
  await settle();
  check('one of several taken back: the newest still there is shown',
        [marked(), withdrawn()], [['Team 😂'], ['team@g.us 👍']]);
  reactions.takeBack(poll, 'carol@c.us');
  await settle();
  check('and the one before it, when that goes too', [marked(), withdrawn().length], [['Team 👍'], 1]);
  msgs.trigger('change:type', { id: poll.id }, 'revoked');
  await settle();
  check('the message itself deleted: nothing is left of any of them', marked(), []);
  forget();

  /* Seen by opening the chat here, whatever WhatsApp records -- and a chat open
     behind another window is in front of nobody. */
  const heart = reactions.load(reactions.react(reactionRow(FRIEND, 'P2'), FRIEND, '❤️'));
  friend.active = true;
  chats.trigger('change:active', friend, true);
  await settle();
  check('a chat open with the window away keeps its mark', marked(), ['Friend ❤️']);
  store.setFocus(true);
  await settle();
  check('and loses it once the window is back', marked(), []);
  friend.active = false;
  chats.trigger('change:active', friend, false);
  heart.reactions.trigger('change:senders', heart.reactions.models[0]);
  await settle();
  check('the same reaction does not put it back', marked(), []);
  store.setFocus(false);
  forget();

  /* The last reaction taken back, as the message says it; and one that is old,
     which is what opening a chat loads. */
  const laugh = reactions.load(reactions.react(reactionRow(FRIEND, 'P4'), FRIEND, '😂'));
  reactions.load(reactions.react(reactionRow(OTHER, 'P5'), OTHER, '🎉', Date.now() / 1000 - 6e5));
  await settle();
  check('last week\'s is marked and not announced', [marked(), raised()], [['Other 🎉', 'Friend 😂'], ['friend@c.us 😂']]);
  msgs.trigger('change:hasReaction', { id: laugh.id }, false);
  await settle();
  check('taken back: the mark goes', [marked(), withdrawn()], [['Other 🎉'], ['friend@c.us 😂']]);
  forget();

  /* The picture for a banner is fetched first, and meanwhile one is read on the
     phone, one is changed for another, and the chat of the third is opened. */
  let arrive;
  face = new Promise(resolve => { arrive = resolve; });
  const quick = reactions.load(reactions.react(reactionRow(FRIEND, 'P6'), FRIEND, '👏'));
  const swift = reactions.load(reactions.react(reactionRow(OTHER, 'P9'), OTHER, '🎈'));
  reactions.load(reactions.react(reactionRow(TEAM, 'T3'), 'bob@c.us', '👀'));
  reactions.read(quick, FRIEND);
  reactions.react(swift, OTHER, '🎊');
  store.setFocus(true);
  team.active = true;
  chats.trigger('change:active', team, true);
  team.active = false;
  store.setFocus(false);
  arrive('');
  face = '';
  await settle();
  check('what is over before its banner is ready gets none', [marked(), raised()], [['Other 🎊'], ['other@c.us 🎊']]);
  forget();

  /* What decides on a mark, changing while there is one; and the name a group
     nobody has named goes by. */
  other.mute = { expiration: -1 };
  chats.trigger('change:mute.expiration', other.mute, -1);
  await settle();
  check('muted: the mark goes', marked(), []);
  team.formattedTitle = '';
  reactions.load(reactions.react(reactionRow(TEAM, 'T2'), 'bob@c.us', '🔥'));
  await settle();
  check('a group with no name is called by its people',
        [marked(), said('store-message', note => note.title)], [['Bob, Carol 🔥'], ['Bob, Carol']]);

  /* One that came while the machine slept: filed, and only the line says so. */
  const asleep = reactions.file(reactions.react(reactionRow(FRIEND, 'P7'), FRIEND, '🌙'));
  friend.chatlistPreview = line(asleep, '🌙', Date.now());
  chats.trigger('change:chatlistPreview', friend, friend.chatlistPreview);
  await settle();
  check('one that came while asleep is found from the chat\'s preview line', marked(), ['Bob, Carol 🔥', 'Friend 🌙']);

  /* A reload: the page comes back with no rows at all. One came meanwhile, and
     one of those that were waiting has been read. */
  const away = reactions.file(reactions.react(reactionRow(OTHER, 'P8'), OTHER, '☕'));
  other.mute = null;
  other.chatlistPreview = line(away, '☕', Date.now());
  asleep.reactions.models[0].senders.models[0].read = true;
  store = await load();
  await settle();
  check('after a reload it asks for the ones it kept and the one that came since',
        reactions.asked.map(key => key.replace(/^true_/, '')).sort(),
        ['filed@c.us_P1', 'friend@c.us_P7', 'locked@c.us_P1', 'other@c.us_P5', 'other@c.us_P8',
         'other@c.us_P9', 'quiet@c.us_P1', 'team@g.us_T2']);
  check('and what is still unseen is marked, and not announced again',
        [marked(), raised()], [['Bob, Carol 🔥', 'Other ☕'], []]);

  /* And one where the list goes up in pieces, with the chats that matter in the
     last: those of the kept ones, and that of one that came while it was away.
     A kept one whose message has been deleted since is let go in the end. */
  const kept = () => JSON.parse(storage.get('whatsapp-desktop:unseen-reactions'));
  const missed = reactions.file(reactions.react(reactionRow(FRIEND, 'P10'), FRIEND, '🍀'));
  friend.chatlistPreview = line(missed, '🍀', Date.now());
  storage.set('whatsapp-desktop:unseen-reactions',
              JSON.stringify({ ...kept(), keys: [...kept().keys, 'true_friend@c.us_GONE'] }));
  const rest = chats.models.splice(0, 4);
  store = await load();
  await settle();
  check('a chat that is not up yet has no mark, and its reaction is not forgotten',
        [marked(), kept().keys.includes('true_team@g.us_T2')], [[], true]);
  chats.models.push(...rest);
  for (const one of rest) chats.trigger('add', one);
  await wait(900);
  check('and it is marked once the chat is up, kept or new',
        [marked(), raised()], [['Bob, Carol 🔥', 'Other ☕', 'Friend 🍀'], []]);
  ahead += 10000;
  await wait(900);
  check('while one whose message has gone is let go',
        [kept().keys.includes('true_friend@c.us_GONE'), marked().length], [false, 3]);

  /* Seen by opening their chats: the next start has nothing to ask about. */
  store.setFocus(true);
  for (const one of chats.models) {
    one.active = true;
    chats.trigger('change:active', one, true);
    one.active = false;
  }
  await settle();
  check('opened: the marks go', marked(), []);
  await load();
  await settle();
  check('and do not come back with the next start', [reactions.asked, marked()], [[], []]);

  Date.now = realNow;
  page++;
  delete require.cache[require.resolve('../src/page/store.js')];
};

/*
 * What a banner says, and when there is one: WhatsApp's own rules, read in
 * WAWebMsgNotification and WAWebNotificationHelpers. Every rule is checked
 * twice, where WhatsApp's own function answers and where this build of it has
 * none and the rule written out in store.js stands in.
 */
const runBanners = async () => {
  const wid = id => ({ _serialized: id, server: id.split('@')[1], toString: () => id });
  const me = wid('me@c.us');
  const [FRIEND, TEAM, AI, STATUS] = ['friend@c.us', 'team@g.us', 'ai@bot', 'status@broadcast'];
  const friend = chat(FRIEND, { formattedTitle: 'Friend' });
  const team = chat(TEAM, { formattedTitle: 'Team' });
  const carol = chat('carol@c.us', { formattedTitle: 'Carol', mute: { expiration: -1 } });
  const chats = collection([friend, team, carol, chat(AI, { formattedTitle: 'Meta AI' }), chat(STATUS, { formattedTitle: 'Status' })]);
  const msgs = collection([]);
  const reactions = reactionsOf();
  const people = collection(['bob', 'carol', 'friend'].map(name => ({ id: wid(name + '@c.us'), name: name[0].toUpperCase() + name.slice(1) })));
  /* WhatsApp's switches, and the preferences they are read out of at a sign-in. */
  const switches = { restored: true, on: {} };
  const stored = {};
  const answers = from => new Proxy({}, { get: (_, name) => (name in from ? () => from[name] : undefined) });
  const modules = {
    WAWebChatCollection: { ChatCollection: chats },
    WAWebMsgCollection: { MsgCollection: msgs },
    WAWebContactCollection: { ContactCollection: people },
    WAWebContactGetters: { getCalculatedStatusMute: contact => contact.statusMute === true },
    WAWebReactionsCollection: { ReactionsCollection: reactions },
    WAWebUserPrefsMeUser: { isSerializedWidMe: id => id === 'me@c.us' },
    WAWebUserPrefsNotifications: answers(stored),
    WAWebMuteCollection: { MuteCollection: new Proxy({}, { get: (_, name) => (name === 'isGlobalSettingsRestored'
      ? () => switches.restored : name in switches.on ? () => switches.on[name] : undefined) }) },
    /* The getters a call is read through, off the made-up messages below. */
    WAWebMsgGetters: {
      getCallOutcome: msg => msg.outcome, getFinalCallOutcome: msg => msg.outcome,
      getIsVideoCall: msg => msg.video === true, getIsSentByMe: () => false, getIsCallSilenced: () => false,
      getIsMissedCall: msg => msg.outcome === 'Missed', getCallId: msg => msg.id._serialized,
    },
  };
  global.window = { require: name => {
    if (!(name in modules)) throw new Error('unknown ' + name);
    return modules[name];
  } };
  const sent = [];
  const store = require('../src/page/store.js').start({
    send: (channel, payload) => sent.push([channel, payload]),
    log: () => {}, fetchAvatar: async () => '', faceFor: name => 'the face of ' + name,
  });
  await wait(1000);
  check('the store comes up for the banners', store.ready, true);
  const realNow = Date.now;
  Date.now = () => realNow() + 10000;

  let n = 0;
  const notes = from => sent.slice(from).filter(([channel]) => channel === 'store-message').map(([, note]) => note);
  const message = (chatId, fields) => Object.assign({
    id: { fromMe: false, remote: wid(chatId), id: 'B' + (++n), _serialized: 'false_' + chatId + '_B' + n },
    type: 'chat', body: 'hello', t: Date.now() / 1000, author: /@(g\.us|broadcast)$/.test(chatId) ? wid('bob@c.us') : undefined,
    from: wid(chatId),
  }, fields);
  const says = async (chatId, fields) => {
    const before = sent.length;
    msgs.trigger('add', message(chatId, fields));
    await wait(15);
    return notes(before)[0] || null;
  };
  const said = note => note && (note.mark + ' ' + note.text).trim();
  const heard = async (chatId, fields) => !!(await says(chatId, fields));

  /* ---- what it says ---- */
  const card = 'BEGIN:VCARD\nVERSION:3.0\nN:;Nour;;;\nFN:Nour Hassan\nTEL:+1 555\nEND:VCARD';
  const words = async fields => String(said(await says(FRIEND, fields))).replace(/^[^\p{L}*]+/u, '');
  check('a contact is its name, and not the card', await words({ type: 'vcard', body: card, vcardFormattedName: 'Nour' }), 'Contact Nour');
  check('read off the card where WhatsApp has not', await words({ type: 'vcard', body: card }), 'Contact Nour Hassan');
  check('several are all of their names',
        await words({ type: 'multi_vcard', body: undefined, vcardList: [{ displayName: 'Nour' }, { displayName: 'Ali' }] }), 'Contacts Nour, Ali');
  check('a poll is its question', await words({ type: 'poll_creation', body: undefined, pollName: 'Friday?' }), 'Poll Friday?');
  check('a place has its name', await words({ type: 'location', body: undefined, loc: 'Cairo Tower' }), 'Location Cairo Tower');
  check('one being shared live says so', await words({ type: 'location', isLive: true, body: undefined, comment: 'on my way' }), 'Live location on my way');
  check('an invitation is to its group', await words({ type: 'groups_v4_invite', body: undefined, inviteGrpName: 'Football' }), 'Group invite Football');
  check('a GIF is a GIF, which WhatsApp files under videos', await words({ type: 'video', isGif: true, body: undefined }), 'GIF');
  check('a picture to be opened once keeps its caption to itself',
        await words({ type: 'image', isViewOnce: true, body: undefined, caption: 'for you' }), 'Photo');
  modules.WAWebUnformatMsg = (msg, text) => text.replace(/[*_~]/g, '');
  modules.WAWebSpoilerNotificationMask = { maskSpoilersForNotification: text => text.replace(/\|\|.*?\|\|/g, '...') };
  check('the marks for bold and italic are WhatsApp\'s, not the reader\'s', await words({ body: 'the *price* is _ten_' }), 'the price is ten');
  check('a spoiler stays covered', await words({ body: 'he ||dies||', isSpoiler: true }), 'he ...');

  /* A kind this client has no name for: WhatsApp says whether it is news, and
     words it. */
  check('a kind nobody has a name for is WhatsApp talking to itself', await heard(FRIEND, { type: 'event_creation' }), false);
  modules.WAWebCommonMsgUtils = { EventType: { DEFAULT: 'default', SIGNIFICANT: 'significant', NOTEWORTHY: 'noteworthy' } };
  modules.WAWebFrontendMsgGetters = { getEventType: msg => msg.kind };
  modules.WAWebGetNotificationStrings = { getNotificationMessageBody: msg => (msg.type === 'protocol' ? '' : 'Invited you\n to ' + msg.type) };
  check('one WhatsApp calls news is said in its words',
        said(await says(TEAM, { type: 'event_creation', kind: 'default' })), 'Invited you to event_creation');
  const joined = await says(TEAM, { type: 'gp2', subtype: 'add', kind: 'significant' });
  check('and so is being added to a group, with nobody saying it', [joined.text, joined.sender], ['Invited you to gp2', '']);
  check('one it does not call news is not', await heard(TEAM, { type: 'gp2', subtype: 'picture', kind: 'noteworthy' }), false);
  check('nor one it has no words for', await heard(FRIEND, { type: 'protocol', kind: 'default' }), false);

  /* ---- when there is one ---- */
  const theirs = (where, name, answer) => {
    modules[where] = Object.assign({}, modules[where], { [name]: answer });
    return () => { delete modules[where][name]; };
  };
  const quiet = async (label, chatId, fields) => check(label, await heard(chatId, fields), false);
  const rings = async (label, chatId, fields) => check(label, await heard(chatId, fields), true);
  await rings('an ordinary message rings', FRIEND, {});
  await quiet('one read on the phone already does not', FRIEND, { read: true });
  modules['WAWebViewMode.flow'] = { ViewModeSurface: { NOTIFICATION: 'notification' } };
  modules.WAWebViewModeUtils = { isViewModeVisibleInSurface: (surface, mode) =>
    !(surface === 'notification' && (mode === 'MEDIA_ALBUM' || mode === 'INVISIBLE_PLACEHOLDER')) };
  await quiet('the pictures of an album are its own banner\'s', FRIEND, { type: 'image', viewMode: 'MEDIA_ALBUM' });
  /* The order a real one comes in: the album, out of sight; its first picture;
     and the album brought into sight, which WhatsApp says once. */
  const brought = msg => { msg.viewMode = 'VISIBLE'; msgs.trigger('change:viewMode', msg, msg.viewMode); };
  const album = message(FRIEND, { type: 'album', body: undefined, viewMode: 'INVISIBLE_PLACEHOLDER' });
  let from = sent.length;
  msgs.trigger('add', album);
  await wait(15);
  check('an album with nothing in it yet waits', notes(from).length, 0);
  brought(album);
  await wait(15);
  check('and is one banner for all of them', notes(from).map(note => said(note).replace(/^[^\p{L}]+/u, '')), ['Album']);
  brought(album);
  await wait(15);
  check('said once', notes(from).length, 1);
  from = sent.length;
  brought(message(FRIEND, { type: 'image' }));
  await wait(15);
  check('a picture coming into sight that nobody was waiting for is not news', notes(from).length, 0);

  const reply = { quotedParticipant: me };
  const named = { mentionedJidList: [me] };
  const everybody = { nonJidMentions: 1 };
  friend.mute = { expiration: -1 };
  await quiet('muted: a person is quiet', FRIEND, {});
  await quiet('and a reply from them as well', FRIEND, reply);
  friend.mute = null;
  team.mute = { expiration: -1 };
  await quiet('muted: a group is quiet', TEAM, {});
  await rings('unless it names the user', TEAM, named);
  await rings('or answers them', TEAM, reply);
  await rings('or names everybody', TEAM, everybody);
  await quiet('and not when the user has muted who wrote it', TEAM, { ...named, author: carol.id });
  let undo = theirs('WAWebNotificationHelpers', 'isMentionAllMutedForMsg', msg => msg.nonJidMentions === 1);
  await quiet('nor for everybody, where that is muted too', TEAM, everybody);
  undo();
  team.mute = null;
  switches.on.getIgnoreNondirectGroupMsg = true;
  await quiet('mentions only: the group is quiet', TEAM, {});
  await quiet('for everybody as well', TEAM, everybody);
  await rings('and rings for the user', TEAM, named);
  await rings('and a person is not a group', FRIEND, {});
  delete switches.on.getIgnoreNondirectGroupMsg;

  /* WhatsApp's own answer, wherever it gives one, over the rule written here. */
  for (const [where, name] of [
    ['WAWebNotificationHelpers', 'isMutedAndNotMentioned'], ['WAWebNotificationHelpers', 'isArchivedAndNotMentioned'],
    ['WAWebNotificationHelpers', 'shouldIgnoreGroupMsg'], ['WAWebNotificationHelpers', 'isCommunityHomeAdd'],
    ['WAWebGroupSafetyCheckUtils', 'shouldMuteMentionWhileGroupSafetyChecked'], ['WAWebMsgGetters', 'getIsFutureproof'],
    ['WAWebBotUtils', 'isHiddenBotWid'], ['WAWebBizAiAgentStatusUtils', 'shouldMuteNotification'],
  ]) {
    undo = theirs(where, name, () => true);
    await quiet('WhatsApp keeps quiet, by ' + name, FRIEND, {});
    undo();
  }
  team.mute = { expiration: -1 };
  undo = theirs('WAWebNotificationHelpers', 'isMutedAndNotMentioned', () => false);
  await rings('and what it would announce is announced', TEAM, {});
  undo();
  team.mute = null;

  /* ---- the switches in WhatsApp's own settings ---- */
  switches.on = { getGlobalNotificationsEnabled: false };
  await quiet('messages off: a person is quiet', FRIEND, {});
  await rings('and a group has a switch of its own', TEAM, {});
  switches.on = { getGlobalGroupNotificationsEnabled: false };
  await quiet('groups off: a group is quiet', TEAM, {});
  await rings('and a person is not', FRIEND, {});
  switches.on = { getGlobalNotificationsEnabled: false };
  switches.restored = false;
  await rings('switches WhatsApp has not read yet are not asked', FRIEND, {});
  stored.getGlobalNotificationsEnabled = false;
  await quiet('what the user left them at is', FRIEND, {});
  delete stored.getGlobalNotificationsEnabled;
  switches.restored = true;
  switches.on = { getGlobalSoundsEnabled: false, getGlobalPreviews: false };
  let note = await says(FRIEND, {});
  check('sounds off and previews off are for the app to act on', [note.silent, note.hidden], [true, true]);
  note = await says(TEAM, {});
  check('a group\'s sound is its own', [note.silent, note.hidden], [false, true]);
  switches.on = {};
  note = await says(FRIEND, {});
  check('and with both on, neither is said', [note.silent, note.hidden], [false, false]);

  /* ---- a chat behind WhatsApp's lock ---- */
  friend.isLocked = true;
  note = await says(FRIEND, { body: 'a secret' });
  check('a locked chat: that something came, and nothing of it', note,
        { msg: note.msg, chat: FRIEND, locked: true, mark: '', silent: false, why: 'add' });
  note = await says(FRIEND, { type: 'call_log', outcome: 'Missed' });
  check('a call says that much', [note.locked, /Missed voice call$/.test(note.mark), 'title' in note], [true, true, false]);
  friend.isLocked = false;

  /* ---- calls ---- */
  const missed = { type: 'call_log', outcome: 'Missed', body: undefined };
  await rings('a call nobody answered is said', FRIEND, missed);
  await quiet('one answered elsewhere is not', FRIEND, { type: 'call_log', outcome: 'AcceptedElsewhere' });
  friend.mute = { expiration: -1 };
  friend.archive = true;
  await rings('and still is where the messages are muted: that call rang', FRIEND, missed);
  friend.archive = false;
  friend.mute = { expiration: 0, callExpiration: -1 };
  await quiet('and is not where the calls are', FRIEND, missed);
  friend.mute = { expiration: 0, callExpiration: Date.now() / 1000 - 60 };
  await rings('until that is over', FRIEND, missed);
  friend.mute = null;
  switches.on = { getGlobalNotificationsEnabled: false };
  await rings('the switch for messages is not asked about a call', FRIEND, missed);
  switches.on = { getGlobalCallNotifications: false };
  await quiet('the one for calls is', FRIEND, missed);
  switches.on = {};
  undo = theirs('WAWebNotificationHelpers', 'shouldEnableNotificationGranular', about => about !== undefined);
  await quiet('and so is a single switch for everything', FRIEND, missed);
  switches.restored = false;
  await rings('once WhatsApp has read it', FRIEND, missed);
  switches.restored = true;
  undo();

  /* ---- Meta AI ---- */
  await quiet('Meta AI thinking is not a message', AI, { subtype: 'bot_typing_placeholder', body: '' });
  await quiet('nor is what it says aloud', AI, { botMsgBodyType: 'voice' });
  let before = sent.length;
  const answer = message(AI, { body: 'The', activeBotMsgStreamingInProgress: true });
  msgs.trigger('add', answer);
  answer.body = 'The answer is';
  msgs.trigger('change:body', answer, answer.body);
  await wait(15);
  check('an answer being written waits', notes(before), []);
  answer.body = 'The answer is 42.';
  answer.activeBotMsgStreamingInProgress = false;
  msgs.trigger('change:activeBotMsgStreamingInProgress', answer, false);
  await wait(15);
  check('and is said once, whole', notes(before).map(one => one.text), ['The answer is 42.']);

  /* ---- statuses ---- */
  await quiet('a status is nobody\'s message', STATUS, {});
  note = await says(STATUS, { type: 'image', caption: 'with friends', statusMentioned: true });
  check('one that names the user is, by who posted it, and the click has the status to open',
        [note.title, note.text, note.story === note.msg], ['Bob', '', true]);
  people.get('bob@c.us').statusMute = true;
  await quiet('unless their statuses are muted', STATUS, { type: 'image', statusMentioned: true });
  const reacted = async (id, who) => {
    before = sent.length;
    const row = reactions.load(reactions.react(reactionRow(id, 'R' + (++n)), who, '\u{1F44D}'));
    await wait(300);
    return Object.assign({ key: row.id._serialized }, notes(before)[0]);
  };
  stored.getGlobalNotificationReactionsEnabled = true;
  stored.getGlobalStatusNotificationReactionsEnabled = true;
  note = await reacted(STATUS, 'carol@c.us');
  check('a reaction to the user\'s own status is said by who reacted, and opens it',
        [note.title, note.story === note.key], ['Carol', true]);
  friend.isLocked = true;
  note = await reacted(FRIEND, FRIEND);
  check('one in a locked chat says no more than a message there does',
        [note.locked, 'title' in note, 'emoji' in note, 'about' in note], [true, false, false, false]);
  friend.isLocked = false;

  /* A face the store has not fetched is asked of the list, by name -- and a name
     two chats go by is nobody's in particular. */
  check('a face the store does not have is the one the list shows', (await says(FRIEND, {})).avatar, 'the face of Friend');
  chats.models.push(chat('namesake@c.us', { formattedTitle: 'Friend' }));
  check('unless another chat has the same name', (await says(FRIEND, {})).avatar, '');

  Date.now = realNow;
  delete require.cache[require.resolve('../src/page/store.js')];
};

/*
 * A phone linked from the login page, which is the page the chats then open in.
 * The store was looked for during the first two minutes of a page and never
 * again, and that whole session ran on the chat list watcher.
 */
const runSlowSignIn = () => {
  const modules = {};
  global.window = { require: name => {
    if (!(name in modules)) throw new Error('unknown ' + name);
    return modules[name];
  } };
  const due = [];
  const realTimeout = global.setTimeout;
  global.setTimeout = (fn, ms) => due.push({ fn, ms });
  try {
    const ready = [];
    const store = require('../src/page/store.js').start({
      send: (channel, payload) => { if (channel === 'store-ready') ready.push(payload.ready); },
      log: () => {}, fetchAvatar: async () => '', faceFor: () => '',
    });
    let minutes = 0;
    const pass = until => {
      while (minutes < until && due.length) {
        const next = due.shift();
        minutes += next.ms / 60000;
        next.fn();
      }
    };
    pass(1.9);
    check('a login page is given its two minutes', ready, []);
    pass(12);
    check('then the watcher is in charge, and that is said once', ready, [false]);
    modules.WAWebChatCollection = { ChatCollection: collection([chat('late@c.us')]) };
    modules.WAWebMsgCollection = { MsgCollection: collection([]) };
    pass(12.1);
    check('a phone linked after twelve minutes gets the store at once', [ready, store.ready], [[false, true], true]);
  } finally {
    global.setTimeout = realTimeout;
    delete require.cache[require.resolve('../src/page/store.js')];
  }
};

(async () => {
  runSlowSignIn();
  await run({ withGetter: true });
  await runUnseenReactions();
  await runBanners();
  await runFallback();
  await runArchive();
  await runStuckRead();
  delete global.window;
  if (failures) { console.log('store: ' + failures + ' failure(s)'); process.exit(1); }
  console.log('store: all passed');
  process.exit(0);
})();
