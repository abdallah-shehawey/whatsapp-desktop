/*
 * WhatsApp's own store, asked directly.
 *
 * Everything the notification half of this client used to know, it inferred
 * from the chat list: a row moved, so something arrived; a pill went away, so
 * something was read; an @ badge is on the row, so this is a mention. Each of
 * those is a guess about a picture drawn for a person, and each of them was
 * wrong in a way that showed:
 *
 *   - a mention badge stays on the row until the mention is READ, so every
 *     ordinary message that followed one into a muted group was announced as
 *     though it were addressed to the user;
 *   - the pill is redrawn on WhatsApp's clock, so "read on the phone" reached
 *     this client seconds late, behind a MutationObserver, a 2.5s grace and a
 *     3s sweep -- and never at all while the window sat in the tray, because a
 *     hidden renderer does not repaint a list nobody is looking at;
 *   - a deleted message left its banner up, because nothing in a chat list says
 *     a message that WAS there has gone.
 *
 * None of that has to be guessed. contextIsolation is off for this window, so
 * this file shares WhatsApp Web's world, and `window.require` is Meta's own
 * module registry -- `require('__debug').modulesMap` lists 16866 of them on the
 * build measured here. The collections behind the interface are ordinary
 * Backbone-shaped models with events on them, and every question this client
 * asks has an answer that WhatsApp itself is already computing:
 *
 *   MsgCollection      'add'                    a message, with its type, its
 *                                               author and its mentions
 *   ChatCollection     'change:unreadCount'     read, here or on the phone,
 *                                               measured at 16ms behind arrival
 *   ChatCollection     'change:active'          the conversation on screen
 *   MsgCollection      'change:type' -> revoked deleted for everyone
 *   MsgCollection      'change'                 a call that has stopped ringing
 *   ReactionsCollection 'add'                   the reactions to a message; what
 *                                               happens to them after that is
 *                                               said on the row -- see follow()
 *
 * These are private names and they will not be private for ever, so nothing
 * here believes them: every lookup happens inside a try, every answer is
 * checked, and a store that does not resolve leaves `ready` false -- at which
 * point inject.js keeps its chat-list watcher and the client behaves exactly as
 * it did before this file existed. The DOM path is not dead code; it is the
 * fallback for the morning WhatsApp renames a module.
 */
'use strict';

const wording = require('../wording.js');
const bidi = require('../bidi.js');
const placeholder = require('./avatar.js');
const registry = require('./registry.js');

/* How old a message may be and still be news. WhatsApp adds history to the
   collection as it syncs, with isNewMsg set on all of it, so the timestamp is
   what tells a message that just arrived from one being filled in behind it. */
const FRESH_S = 300;

/* Nothing is announced in the moment the store comes up: that is the sync, and
   the sync is the whole unread backlog arriving at once. */
const SETTLE_MS = 8000;

/* How much of the message a reaction landed on is worth quoting back. Short: the
   point of the line is who reacted and with what, and the message is there to
   say which one. */
const REACTION_ABOUT_MAX = 90;

/* Joins the parts of a synthetic notification id. Occurs in no chat name and in
   no message key. */
const SEP = '\u001f';

/* How long to keep asking for the store before leaving the chat-list watcher in
   charge. A cold start on a slow link takes a while to get as far as a populated
   ChatCollection.

   It is asked for after that as well, only not so often. The page a phone is
   linked from is the page the chats then open in -- WhatsApp does not load it
   again -- and finding the phone and reading a code off the screen takes longer
   than two minutes as often as not. Given up on for good, that whole first
   session ran without the store. */
const WAIT_MS = 120000;
const POLL_MS = 400;
const LATE_POLL_MS = 3000;

/* What each kind of message is called, and which kinds are messages at all.
 *
 * An allow-list, and it lives in wording.js beside the table the chat-list
 * watcher matches previews against -- one place, so the two halves of the client
 * cannot end up calling a voice note different things. A type that is not in it
 * is not a message: the census of one real account turned up forty-two
 * type/subtype pairs, of which nine were things people had sent and the rest
 * were WhatsApp talking to itself (e2e_notification, gp2, call_log, protocol,
 * notification_template, biz_content_placeholder, message_history_notice). A
 * deny-list would announce every one of those the first time WhatsApp invented a
 * new one.
 *
 * `call_log` is the one of those the user is owed something for, and it is
 * handled apart from this table -- see missedCall below, and CALL. */
const KINDS = wording.MARKS;

/* A message that has not decrypted yet. WhatsApp puts it in the collection as
   this and rewrites its type when the key arrives, so it is not dropped -- it is
   remembered, and announced when it turns into something. */
const PENDING = 'ciphertext';

/* An album, and a poll with pictures for answers. WhatsApp files the message
   that stands for the whole of it first and keeps it out of sight until what it
   holds has begun to come -- 36ms, measured on a real one -- so on its arrival
   it is hidden from a notification like the pictures inside it. It is remembered
   the same way, and announced when WhatsApp brings it into sight. */
const PLACEHOLDER = 'INVISIBLE_PLACEHOLDER';

/* A call, which WhatsApp files as an ordinary message in the chat it was made
   from. It is a system message -- WAWebMsgType.SYSTEM_MESSAGE_TYPES lists it
   beside gp2 and e2e_notification -- and the table above drops all of those,
   which is right for every one of them except this. WhatsApp itself makes the
   same exception: WAWebGetNotificationStrings.getNotificationMessageBody has a
   `case "call_log"` among the message types it writes a body for. */
const CALL = 'call_log';

const start = ({ send, log, fetchAvatar, faceFor, readCheckMs = 12000, lookMs = 2000 }) => {
  /* `window` itself is checked, not just the registry on it. This module is a
     plain CommonJS file and the test rig loads it as one, outside the sandbox it
     builds for the page -- so the first thing it meets is a world with no window
     at all, which is the same shape as a WhatsApp build that has taken the
     registry away. Both answer "no store", which is the right answer to both. */
  const grab = name => registry.grab(typeof window !== 'undefined' ? window : null, name);

  /* The circle a chat with no photograph wears, drawn once per colour. */
  const placeholders = placeholder.make({ grab });

  let S = null;                 // the resolved store, or null
  let liveAt = 0;               // when it came up
  let focused = false;
  let enabled = true;

  /* ------------------------------------------------------------- resolving */

  const resolve = () => {
    const chatMod = grab('WAWebChatCollection');
    const msgMod  = grab('WAWebMsgCollection');
    if (!chatMod || !msgMod) return null;
    const chats = chatMod.ChatCollection;
    const msgs  = msgMod.MsgCollection;
    /* A collection that exists but is empty is a page that has not finished
       loading, not a store that is ready to be believed. */
    if (!chats || !msgs || typeof chats.on !== 'function' || !chats.length) return null;

    const contactMod = grab('WAWebContactCollection');
    const contactNames = grab('WAWebContactGetters');
    const reactMod   = grab('WAWebReactionsCollection');
    const picMod     = grab('WAWebProfilePicThumbCollection');
    const cmdMod     = grab('WAWebCmd');
    const meMod      = grab('WAWebUserPrefsMeUser');
    const getterMod  = grab('WAWebMsgGetters');
    const chatGetterMod = grab('WAWebFrontendChatGetters');
    const callMod    = grab('WAWebCallLogMsgData.flow');
    const storyMod   = grab('WAWebStatusNotificationUtils');
    const storyNav   = grab('WAWebStatusNavigateTo');
    const unreadMod  = grab('WAWebUpdateUnreadChatAction');
    const streamMod  = grab('WAWebStreamModel');

    return {
      chats, msgs,
      contacts: contactMod && contactMod.ContactCollection,
      contactNames,
      reactions: reactMod && reactMod.ReactionsCollection,
      pics: picMod && picMod.ProfilePicThumbCollection,
      cmd: cmdMod && cmdMod.Cmd,
      me: meMod,
      getters: getterMod,
      chatGetters: chatGetterMod,
      /* Non-enumerable, so Object.keys answers {} and the values have to be
         asked for by name. Each one is its own name -- Missed is "Missed" -- and
         the fallbacks below say so, but the enum is read first. */
      outcomes: callMod && callMod.CallOutcome,
      /* Opening a story, which is the click on a story mention -- see openStory.
         WhatsApp's own notification for one is built in WAWebStatusNotification
         and its onClick is this exact call, so this is the handler the phone
         and the web client already share rather than a route invented here. */
      stories: storyMod,
      storyNav,
      /* Marking a chat read, and whether WhatsApp counts the user as present --
         see checkRead. */
      unread: unreadMod,
      stream: streamMod && streamMod.Stream,
      /* A person's other address -- see openUpTo. */
      addresses: grab('WAWebApiContact'),
    };
  };

  /* ---------------------------------------------------------------- basics */

  /* A message's identity, and never a name.
   *
   * `_serialized` is a lazily built string and it was measured ABSENT on a
   * change:type for a message whose id was otherwise whole -- so a withdrawal
   * keyed on it would have missed the one event it exists for, a message being
   * deleted. The parts are always there, and WhatsApp's own format for joining
   * them is what is written here. */
  const keyOf = id => {
    if (!id) return '';
    try {
      if (typeof id._serialized === 'string' && id._serialized) return id._serialized;
    } catch (e) {}
    try {
      const remote = id.remote && (id.remote._serialized || String(id.remote));
      if (!remote || !id.id) return '';
      const parts = [String(!!id.fromMe), remote, String(id.id)];
      const who = id.participant && (id.participant._serialized || String(id.participant));
      if (who) parts.push(who);
      return parts.join('_');
    } catch (e) { return ''; }
  };

  const widOf = wid => {
    if (!wid) return '';
    try { return wid._serialized || String(wid); } catch (e) { return ''; }
  };

  const isMe = wid => {
    const serialized = widOf(wid);
    if (!serialized) return false;
    try {
      if (S.me && typeof S.me.isSerializedWidMe === 'function')
        return !!S.me.isSerializedWidMe(serialized);
    } catch (e) {}
    /* The registry answers this itself on every build measured; the comparison
       below is only reached if it stops doing so. Both forms are kept because an
       account has a phone-number jid and a lid and WhatsApp uses either. */
    for (const get of ['getMaybeMeLidUser', 'getMaybeMePnUser']) {
      try {
        if (S.me && widOf(S.me[get]()) === serialized) return true;
      } catch (e) {}
    }
    return false;
  };

  const chatOf = id => {
    try { return S.chats.get(id) || null; } catch (e) { return null; }
  };

  /* Nothing but digits and the punctuation a telephone number is written with.
     WhatsApp formats one for display -- "+20 11 5642 1096" -- so this has to
     see through the spaces rather than test for a bare run of digits. */
  const isNumber = text => /^[+\d][\d\s\-()]*$/.test(String(text || '').trim());

  /* A group nobody has named has an empty subject, and WhatsApp shows the people
     in it instead: on its row, and on its own notification. */
  const membersOf = chat => {
    try {
      const lists = chat.groupMetadata && grab('WAWebParticipantListUtils');
      return lists ? lists.calculateUnnamedGroupFullParticipantsList(chat.groupMetadata, true) : '';
    } catch (e) { return ''; }
  };

  /*
   * What a banner calls the chat it came from.
   *
   * A group is its subject and there is nothing else it could be. A chat with
   * one person is that person, and `formattedTitle` is the wrong place to ask:
   * MEASURED on this account, 373 of its 375 one-to-one chats are keyed by
   * **lid** rather than by telephone number, and for 148 of those WhatsApp's own
   * formattedTitle is the NUMBER. Forty-six of them have a perfectly good name
   * sitting on the contact -- "Edu", "Mohamed", "loma" -- which nameOf finds and
   * formattedTitle does not. That is the whole of "the notification came up with
   * the number on it": the chat was keyed by a lid, and the title WhatsApp
   * derives for a lid falls back to the number long before the ladder below
   * runs out of answers.
   *
   * So the ladder is asked FIRST for a one-to-one chat, and formattedTitle is
   * kept as the answer for everything it is still better at: a group's subject,
   * and -- when nothing else knows a name -- a telephone number written the way
   * WhatsApp writes it, spaced, rather than the bare digits numberOf returns.
   */
  const titleOf = chat => {
    if (!chat) return '';
    let formatted = '';
    try {
      formatted = String(chat.formattedTitle || membersOf(chat) || chat.name || widOf(chat.id) || '').trim();
    } catch (e) { return ''; }

    try {
      if (isGroup(chat) || isStatus(chat)) return formatted;
      const known = nameOf(chat.id);
      if (known && !isNumber(known)) return known;
    } catch (e) {}
    return formatted;
  };

  /* A group, a community subgroup, a newsletter -- anything where the message
     carries an author of its own and the banner has to say who wrote. */
  const isGroup = chat => {
    try {
      const server = chat && chat.id && chat.id.server;
      return server === 'g.us' || server === 'newsletter' || server === 'broadcast' ||
             chat.isGroup === true;
    } catch (e) { return false; }
  };

  /* The one place everybody's status updates land. It is a chat like any other
     as far as the collections are concerned -- the server is `broadcast`, so
     isGroup answers true for it and every status arrives with an author -- and
     it is not a conversation at all: nobody sent it to the user, and the phone
     raises no notification for one. */
  const isStatus = chat => {
    try { return widOf(chat && chat.id) === 'status@broadcast'; } catch (e) { return false; }
  };

  /* WhatsApp writes -1 for "until I turn it off" and a unix time in SECONDS for
     everything else; 0 and undefined are not muted. */
  const isMuted = chat => {
    try {
      const mute = chat && chat.mute;
      const until = mute ? mute.expiration : chat && chat.muteExpiration;
      if (!until) return false;
      if (until === -1) return true;
      return until * 1000 > Date.now();
    } catch (e) { return false; }
  };

  /* What to call somebody, tried in the order the phone tries it.
   *
   * Measured on this account's 44661 contacts: 1683 carry an address-book name,
   * 1918 carry a push name and not their own, and **41060 carry neither** -- so
   * what happens at the bottom of this list is not an edge case, it is most of
   * them.
   *
   * `name` is the address book and it wins, because a name the user chose beats
   * a name somebody chose for themselves. Then WhatsApp's own getNotifyName,
   * which is here rather than below the raw fields because it answers where they
   * do not: a contact with `name` and `pushname` both empty came back
   * "Mohamed abdalla" from it. Then the fields it did not cover, then the
   * username -- the handle WhatsApp has lately started letting people choose --
   * and then the telephone number, which is what the phone shows for somebody it cannot
   * name, and is the answer to "what happens to a mention of a person with no
   * username": their saved name if there is one, their profile name if not,
   * and their number if neither. Never a lid: a lid is an internal identifier,
   * fifteen digits that mean nothing to anybody, and one of them going out on a
   * banner is the bug this list exists to prevent.
   *
   * `fallback` is the push name WhatsApp wrote onto the message itself, which a
   * group message carries even for a sender with no contact row at all. */
  const clean = value => String(value == null ? '' : value).replace(/^~\s*/, '').trim();

  /* Somebody's telephone number, which is what goes on the banner when there is
     no name to put there -- the owner asked for this outright, and it is what the
     phone does.

     A lid is an internal identifier and never appears. Two ways back from one to
     a number, in order: the pairing WhatsApp has already written onto the contact,
     and then WhatsApp's own converter, WAWebLidMigrationUtils.toPn, which answers
     for any account the client has ever exchanged messages with. When toPn
     answers undefined WhatsApp does not know the number either, and nothing else
     on the page does. */
  const numberOf = (contact, wid, serialized) => {
    let digits = '';
    if (/@c\.us$/.test(serialized)) digits = serialized.replace(/@.*$/, '');
    if (!digits) {
      try { digits = widOf(contact && contact.phoneNumber).replace(/@.*$/, ''); } catch (e) {}
    }
    if (!digits) {
      try {
        const lids = grab('WAWebLidMigrationUtils');
        if (lids && typeof lids.toPn === 'function')
          digits = widOf(lids.toPn(wid)).replace(/@.*$/, '');
      } catch (e) {}
    }
    return /^\d{6,}$/.test(digits) ? '+' + digits : '';
  };

  const nameOf = (wid, fallback) => {
    const serialized = widOf(wid);
    let contact = null;
    try { contact = (S.contacts && S.contacts.get(wid)) || null; } catch (e) {}

    if (contact) {
      const saved = clean(contact.name);
      if (saved) return saved;
      try {
        if (S.contactNames && typeof S.contactNames.getNotifyName === 'function') {
          const known = clean(S.contactNames.getNotifyName(contact));
          if (known) return known;
        }
      } catch (e) {}
      for (const field of ['pushname', 'verifiedName', 'formattedName']) {
        const found = clean(contact[field]);
        if (found) return found;
      }

      /* And the handle somebody chose, which WhatsApp has only lately started
         keeping: MEASURED, 7214 of this account's 44887 contacts carry one,
         against 1666 with an address-book name. It sits here rather than higher
         because a name is a name and a handle is a login, and the owner reads
         one faster than the other -- but it sits well above the number, which is
         the report this rung answers: "that number has a username as well".
         Written with the @ WhatsApp's own interface puts in front of it. */
      const handle = clean(contact.username);
      if (handle) return '@' + handle.replace(/^@+/, '');
    }

    const said = clean(fallback);
    if (said) return said;

    const number = numberOf(contact, wid, serialized);
    if (number) return number;

    /* Nothing is known about this account at all. A bare telephone number is
       still something a person can recognise; a lid is not, so it is left as it
       is rather than dressed up as a number it never was. */
    return /@c\.us$/.test(serialized) ? '+' + serialized.replace(/@.*$/, '') : serialized;
  };

  /* ------------------------------------------------------- what the user asked for */

  /*
   * WhatsApp Web's own notification settings, honoured rather than re-invented.
   *
   * These are the switches in Settings -> Notifications, and until now this
   * client could not see them: it had its own three (enabled, sound, hide
   * preview) and WhatsApp had its own six, and turning one of WhatsApp's off did
   * nothing at all because the banner was not WhatsApp's to raise. "Show
   * reaction notifications" was off on this account for the whole of the work
   * above, and reactions were being announced the entire time.
   *
   * Read at the moment of the decision rather than cached: the user can change
   * any of them while the client runs, and WhatsApp writes them to its own
   * storage with no event this side can subscribe to.
   *
   * Every one of them is an AND with the client's own setting, never a
   * replacement -- the client's switch stays the master, because it is the one
   * in the window the user opened to turn notifications off.
   */
  /* The collection reads its switches out of the preferences once it knows the
     account, and says when it has. Until then it answers with what it was
     written with, which is off for nearly all of them. */
  const switchesRead = collection =>
    typeof collection.isGlobalSettingsRestored !== 'function' || collection.isGlobalSettingsRestored();

  /* Asked of MuteCollection first, because that is where WhatsApp's own
     shouldEnableReactionsNotificationGranular reads them -- the same names live
     on WAWebUserPrefsNotifications and the two agreed on every switch when
     compared, but the one WhatsApp consults is the one to consult. */
  const asks = (name, fallback) => {
    for (const where of ['WAWebMuteCollection', 'WAWebUserPrefsNotifications']) {
      try {
        const module = grab(where);
        const on = where === 'WAWebMuteCollection' ? (module && module.MuteCollection) : module;
        if (on && where === 'WAWebMuteCollection' && !switchesRead(on)) continue;
        if (on && typeof on[name] === 'function') {
          const answer = on[name]();
          if (typeof answer === 'boolean') return answer;
        }
      } catch (e) {}
    }
    return fallback;
  };

  /* A direct chat, a group and a status each have switches of their own there,
     and each is asked for its own: a group still rings for somebody who turned
     off nothing but their direct messages. A build with one switch for the three
     writes the same answer into all of them. */
  const switchFor = (chat, what, fallback) =>
    asks('getGlobal' + (isStatus(chat) ? 'Status' : isGroup(chat) ? 'Group' : '') + what, fallback);

  /* Whether WhatsApp itself would announce a message in this chat, and whether
     it would make a sound for one. */
  const wanted = chat => switchFor(chat, 'NotificationsEnabled', true);
  const soundWanted = chat => switchFor(chat, 'SoundsEnabled', true);

  /* "Only notify me for messages that mention me", WhatsApp's own group switch. */
  const onlyMentions = () => asks('getIgnoreNondirectGroupMsg', false);

  /* "Show previews": whether a banner may carry the words. */
  const previewsWanted = () => asks('getGlobalPreviews', true);

  /* And the one that was being ignored outright. */
  const reactionsWanted = chat => switchFor(chat, 'NotificationReactionsEnabled', false);

  /*
   * An archived chat, with "Keep chats archived" on.
   *
   * The phone stopped ringing for one and this client went on ringing, because
   * archiving was never asked about here. With the switch OFF there is nothing
   * to ask: a new message takes the chat back out of the archive and it is an
   * ordinary chat again. With it ON the chat stays where it was put, and
   * WhatsApp treats it as muted -- its own chat list draws the muted bell on
   * the row.
   *
   * The switch is WhatsApp's `archive` setting, { enabled, classic }, and
   * WAWebSettingsGetters.getShowArchiveV2 reads it as `enabled && !classic`.
   * The model is WAWebSettingsModel's default export, which window.require
   * hands back as the module itself -- measured: no `.default` on it -- so
   * both shapes are accepted. Calling the getter with `.default` threw
   * "Getter was called with undefined data".
   */
  const archiveKept = chat => {
    try { if (!chat || chat.archive !== true) return false; } catch (e) { return false; }
    try {
      const getters = grab('WAWebSettingsGetters');
      const module = grab('WAWebSettingsModel');
      const model = module && (module.default || module);
      if (getters && typeof getters.getShowArchiveV2 === 'function' && model) {
        const answer = getters.getShowArchiveV2(model);
        if (typeof answer === 'boolean') return answer;
      }
      const setting = model && model.archive;
      if (setting && typeof setting.enabled === 'boolean') return setting.enabled && !setting.classic;
    } catch (e) {}
    /* A build that stops answering gets the old behaviour, which is to announce
       it: a banner too many beats a message the user never hears about. */
    return false;
  };

  /* One question for a function of WhatsApp's own, answered yes or no: its
     answer where it gives one, and the same rule written out where this build
     has none. */
  const askTheirs = (where, name, subject, ours) => {
    try {
      const module = grab(where);
      const answer = module && typeof module[name] === 'function' ? module[name](subject) : undefined;
      if (typeof answer === 'boolean') return answer;
    } catch (e) {}
    return ours();
  };

  /*
   * Whether WhatsApp would keep quiet about a message, by the tests its own
   * notification makes, in WAWebMsgNotification.shouldMute. All of them but
   * one: it says nothing at all while its window is in front, and this client
   * does, for a chat that is not the one on screen.
   *
   *   read       on the phone, before it got here: a banner for it would stay
   *              up, because the read it was waiting for had already happened
   *   hidden     not a message to announce by itself: a picture that belongs to
   *              an album, which has a message of its own
   *   muted      a direct chat stays quiet whatever arrives, a reply included.
   *              A group still announces what names the user, replies to them or
   *              names everybody, unless the user has muted the person who sent
   *              it, or muted @all in that group as well
   *   archived   and kept there: the same, except that @all is no way through
   *   mentions   "only notify me if I am mentioned": the same as the archive
   *
   * and then a stranger's group that has not been accepted yet, a community
   * being joined, which its groups announce, a message this WhatsApp is too old
   * to read, and a chat one of Meta's assistants keeps.
   */
  const quietAbout = (chat, msg) => {
    try { if (msg.read === true) return true; } catch (e) {}
    try {
      const surface = grab('WAWebViewMode.flow').ViewModeSurface.NOTIFICATION;
      if (grab('WAWebViewModeUtils').isViewModeVisibleInSurface(surface, msg.viewMode) === false) return true;
    } catch (e) {}
    /* A chat's mute is about its messages: see callsWanted. */
    if (msg.type === CALL) return false;

    const group = isGroup(chat);
    const inPerson = () => namesUs(msg) || repliesToUs(msg);
    /* Nothing gets through a direct chat. What is for the user gets through a
       group, unless they have muted whoever sent it. */
    const shut = through => !group || !through || isMuted(chatOf(msg.author || msg.from));
    const never = () => false;
    const helper = (name, ours) => askTheirs('WAWebNotificationHelpers', name, msg, ours);

    return helper('isMutedAndNotMentioned', () => isMuted(chat) && shut(inPerson() || namesAll(msg))) ||
           helper('isMentionAllMutedForMsg', never) ||
           helper('isArchivedAndNotMentioned', () => archiveKept(chat) && shut(inPerson())) ||
           helper('shouldIgnoreGroupMsg', () => group && onlyMentions() && !inPerson()) ||
           helper('isCommunityHomeAdd', never) ||
           askTheirs('WAWebGroupSafetyCheckUtils', 'shouldMuteMentionWhileGroupSafetyChecked', msg, never) ||
           askTheirs('WAWebMsgGetters', 'getIsFutureproof', msg, never) ||
           askTheirs('WAWebBotUtils', 'isHiddenBotWid', chat.id, never) ||
           askTheirs('WAWebBizAiAgentStatusUtils', 'shouldMuteNotification', chat, never);
  };

  /* And for a reaction, which has no way through: WhatsApp's own
     WAWebReactionNotificationUtils.isArchivedChat is getShowArchiveV2 and
     chat.archive and nothing else. */
  const archivedQuietForReaction = chat =>
    askTheirs('WAWebReactionNotificationUtils', 'isArchivedChat', chat, () => archiveKept(chat));

  /*
   * A call, ringing or missed, has a switch of its own, and a chat can have its
   * calls muted apart from its messages. Neither the switch for messages nor
   * the chat's own mute is asked, which is the phone's way as well: a call from
   * somebody whose messages are muted still rings, and one that was missed is
   * still said. The last line is the build with a single switch for everything.
   */
  const callsWanted = chat => {
    if (!asks('getGlobalCallNotifications', true)) return false;
    try {
      const until = chat.mute && chat.mute.callExpiration;
      if (until === -1 || until * 1000 > Date.now()) return false;
    } catch (e) {}
    try { if (!switchesRead(grab('WAWebMuteCollection').MuteCollection)) return true; } catch (e) {}
    return askTheirs('WAWebNotificationHelpers', 'shouldEnableNotificationGranular', undefined, () => true);
  };

  /* A chat behind WhatsApp's own lock. Its banner says that something came and
     nothing else, the way WhatsApp's own does: no name, no face and no words. */
  const isLocked = chat => { try { return chat.isLocked === true; } catch (e) { return false; } };

  /* Somebody whose status updates the user has muted, being named in one
     included. */
  const storyMuted = who => {
    try { return !!S.contactNames.getCalculatedStatusMute(S.contacts.get(who)); }
    catch (e) { return false; }
  };

  /* -------------------------------------------------------------- pictures */

  /* Whether another chat goes by this one's name. */
  const sharesName = chat => {
    const name = titleOf(chat);
    try { return modelsIn(S.chats).some(one => one !== chat && String(one.formattedTitle || '').trim() === name); }
    catch (e) { return false; }
  };

  /* The chat's own thumbnail, straight out of the store. This is the answer to
     "a community notification arrived wearing the application icon": the chat
     list keeps a 1x1 transparent GIF in the <img> of a row whose picture has not
     loaded, and reading the face off the DOM read that. The store holds the URL
     whether or not anything has drawn it. */
  const pictureFor = async (chat, who) => {
    /* `who` is for a face that is not the chat's own: a status is posted into
       one chat by everybody, so the picture on that banner is the person's. */
    const wid = who || (chat && chat.id);
    let url = '';
    try {
      const thumb = S.pics && S.pics.get(wid);
      if (thumb) url = thumb.img || thumb.imgFull || thumb.eurl || '';
    } catch (e) {}
    if (url) {
      try {
        const encoded = await fetchAvatar(url);
        if (encoded) return encoded;
      } catch (e) {}
    }
    /* And what the chat list saw, for a chat whose thumbnail the store has not
       fetched yet. The list is asked by name, so not for a name two chats have:
       there is no telling whose face would come back. */
    if (!who && !sharesName(chat)) {
      try {
        const seen = await faceFor(titleOf(chat));
        if (seen) return seen;
      } catch (e) {}
    }
    /* Nobody has a picture for this one, and that is not the same as having no
       picture to show: WhatsApp draws a coloured circle with a group or a
       person in it, a squircle with a megaphone for a community's announcement
       channel, and so does this. See avatar.js -- the colour is the one the
       chat list is drawing at this moment, asked of WhatsApp itself, and the
       group type is the only place the difference between those faces is
       written down. A face that is somebody's rather than the chat's has no
       group type and needs none. */
    const kind = who ? '' : (chat && chat.groupType);
    try { return placeholders.faceFor(wid, kind) || ''; } catch (e) { return ''; }
  };

  /* ------------------------------------------------------- what a message is */

  /* Addressed to the user in particular, which is the one thing that gets past
     a muted group.
     *
     * Read off the MESSAGE and never off the chat. WhatsApp puts an @ badge on
     * the chat-list row and leaves it there until the mention has been READ, so
     * a client reading the row announced every ordinary message that followed a
     * mention into a muted group -- measured: a mention at 46331826 with
     * mentionedJidList set, then a plain message at 46339758 with an empty one,
     * and the row's badge identical for both. */
  const namesUs = msg => {
    try { return (msg.mentionedJidList || []).some(isMe); } catch (e) { return false; }
  };
  /* WhatsApp marks @all separately from named people. On the live group
     messages its mentionedJidList is empty while nonJidMentions is 1.
     The server flag, not the literal text, distinguishes a real group
     mention from someone merely typing "@all". */
  const namesAll = msg => {
    try { return msg.id.remote.server === 'g.us' && !!(Number(msg.nonJidMentions) & 1); }
    catch (e) { return false; }
  };
  /* A reply to something the user wrote. The phone treats it the same way a
     mention is treated, and so does WhatsApp Web's own muting. */
  const repliesToUs = msg => {
    try {
      if (msg.quotedParticipant && isMe(msg.quotedParticipant)) return true;
      const quoted = msg.quotedMsg;
      return !!(quoted && quoted.id && quoted.id.fromMe);
    } catch (e) { return false; }
  };
  const aimedAtUs = msg => (namesUs(msg) || namesAll(msg) ? wording.MENTION_MARK
                            : repliesToUs(msg) ? wording.REPLY_MARK : '');

  /*
   * And the same question asked of a story, which WhatsApp answers differently.
   *
   * Measured on a real one, posted from a second telephone: `mentionedJidList`
   * is EMPTY and the message carries a flag of its own, **`statusMentioned`**,
   * which the server sets per recipient -- true on the story that named the
   * user, false on the ordinary messages in that same person's chat. That is
   * the whole reason a story mention rang nothing at first: the list this
   * client reads was empty on purpose.
   *
   * A story can also name a GROUP rather than a person, and everybody in it is
   * meant to hear about that -- the owner said so outright. The flag above
   * ought to cover it, being the server's own answer, but it is not the only
   * thing on the message: `groupMentions` carries the groups the story named,
   * and a group the user is actually IN is one this client can recognise --
   * having the chat is what being in it means. Anything else in that list is
   * somebody else's group and is not this user's business.
   *
   * WhatsApp also writes a `protocol` message with subtype
   * `status_mention_message` into the direct chat when this happens. It is not
   * announced -- protocol is not in the table of things that are messages --
   * and it must not be, or one mention would ring twice.
   */
  const storyAimedAtUs = msg => {
    try { if (msg.statusMentioned === true) return true; } catch (e) {}
    try {
      for (const wid of (msg.mentionedJidList || [])) if (isMe(wid)) return true;
    } catch (e) {}
    try {
      for (const named of (msg.groupMentions || [])) {
        const wid = widOf(named && (named.groupJid || named.groupWid || named.jid || named));
        if (wid && chatOf(wid)) return true;
      }
    } catch (e) {}
    return false;
  };

  /* The words, if there are any, and never more of them than a banner can hold.
     A caption rides in `body` for every media type measured, so there is one
     field to read and not two. */
  const TEXT_MAX = 400;

  /* A mention, written the way it is read rather than the way it is stored.
   *
   * WhatsApp keeps the ACCOUNT in the message and the name nowhere: the body of
   * "ايه دا @abdullah" is literally "ايه دا @162251130572804", and the interface
   * substitutes the display name every time it draws it. A notification built
   * from the raw body therefore announced a mention as a sixteen-digit number --
   * which is not a wrong name, it is an internal identifier on a banner.
   *
   * The list of who was mentioned rides along on the message, so each account's
   * user part is found in the text and the name put in its place. Longest first:
   * two accounts whose ids share a prefix would otherwise have the shorter one
   * rewritten inside the longer one, leaving half an id behind the name. */
  /* The @ in front of a name, asked of WhatsApp. A username is stored with its
     own @ already on it, so putting one in front produced
     "@@abdullah_shehawey" -- measured on the live account, where the owner's own
     contact is named that. WhatsApp has the same problem and solves it in
     addAtPrefixForMention: strip a leading @, then add exactly one. The local
     copy below is that function, kept for the day the name goes away. */
  const atPrefix = name => {
    try {
      const mod = grab('WAWebMentionDisplayUtils');
      if (mod && typeof mod.addAtPrefixForMention === 'function') {
        const answer = mod.addAtPrefixForMention(name);
        if (typeof answer === 'string' && answer) return answer;
      }
    } catch (e) {}
    return '@' + (name.startsWith('@') ? name.slice(1) : name);
  };

  const withNames = (said, msg) => {
    let out = said;
    let list = [];
    try { list = msg.mentionedJidList || []; } catch (e) { return out; }
    const users = [];
    for (const wid of list) {
      const user = widOf(wid).replace(/@.*$/, '');
      if (user) users.push({ user, name: nameOf(wid) });
    }
    users.sort((a, b) => b.user.length - a.user.length);
    for (const { user, name } of users) {
      if (!name || name === user) continue;
      /* Isolated, because a mention is a thing and not a word. WhatsApp draws
         one as its own element, so it contributes no direction to the line it
         sits in -- an Arabic message that OPENS with a Latin @name is still an
         Arabic message, and the bubble draws it right to left. Written flat into
         the banner instead, that name was the first strong character in the
         text and turned the whole message round. FSI..PDI says the same thing
         to Pango that the element says to the browser, and directionOf skips it
         for the same reason. */
      out = out.split('@' + user).join(bidi.isolate(atPrefix(name)));
    }
    return out;
  };

  /* The bytes of a picture, wearing a message's clothes.
   *
   * `caption` is asked for first and `body` second, which is the other way
   * round from how this started. Measured on the live account: a photo sent
   * into a chat carries its words in `caption` and leaves `body` EMPTY, so
   * either order answered the same thing there -- and a photo posted as a
   * status carries its words in `caption` and its own JPEG THUMBNAIL, base64
   * and all, in `body`. Reading the body first put twelve hundred characters of
   * "/9j/4AAQSkZJRgABAQAAAQABAAD..." on a banner where the caption belonged.
   *
   * The magic numbers below are the same guard from the other side, for the
   * kind of message that has bytes in its body and nothing in its caption: the
   * first characters of a base64 JPEG, PNG, GIF and WebP. A message of words
   * does not begin with any of them and go on for a hundred characters without
   * a space. */
  const MEDIA_BYTES = /^(\/9j\/|iVBORw0KGgo|R0lGOD|UklGR)/;
  const isPicture = said => said.length > 120 && !/\s/.test(said) && MEDIA_BYTES.test(said);

  /* The kinds that keep their words somewhere else. The `body` of a shared
     contact is the card itself, so its banner read "BEGIN:VCARD VERSION:3.0
     N:;Mega;;; FN:Mega TEL..."; the rest of these have nothing there at all, and
     a poll was announced without its question. */
  const WORDS = {
    vcard: msg => msg.vcardFormattedName || (/^FN[^:\r\n]*:(.*)$/im.exec(msg.body) || [])[1],
    multi_vcard: msg => (msg.vcardList || []).map(card => card.displayName).filter(Boolean).join(', '),
    poll_creation: msg => msg.pollName,
    location: msg => msg.loc || msg.comment,
    groups_v4_invite: msg => msg.inviteGrpName,
    product: msg => msg.title,
    order: msg => msg.message,
    list: msg => [msg.list.title, msg.list.description].filter(Boolean).join(' '),
  };

  /* Written the way it is read: WhatsApp's own marks for bold, italic and code
     taken off, and what stands between ||bars|| covered, by the functions its
     own notification uses for both. Left as it was typed where they are gone. */
  const asRead = (said, msg) => {
    const through = theirs => {
      try { const out = theirs(); if (typeof out === 'string') said = out; } catch (e) {}
    };
    through(() => grab('WAWebUnformatMsg')(msg, said));
    if (msg.isSpoiler === true)
      through(() => grab('WAWebSpoilerNotificationMask').maskSpoilersForNotification(said));
    return said;
  };

  const textOf = msg => {
    let said = '';
    try {
      /* Opened once and gone, and its caption with it. */
      if (msg.isViewOnce === true) return '';
      const words = WORDS[msg.type];
      said = String((words ? words(msg) : msg.caption || msg.body) || '');
    } catch (e) {}
    if (isPicture(said)) said = '';
    said = asRead(withNames(said, msg), msg)
      .replace(/\s+/g, ' ').trim();
    return said.length > TEXT_MAX ? said.slice(0, TEXT_MAX) + '…' : said;
  };

  /*
   * A kind of message this client has no name for: an event, a pack of
   * stickers, somebody adding the user to a group, and whatever WhatsApp comes
   * up with next. WhatsApp raises a notification of its own for those, and
   * inject.js holds WhatsApp's notifications back while the store is answering,
   * so they reached nobody. WhatsApp is asked both halves of it: whether this
   * is news at all, which is its own getEventType, and in what words it would
   * say so. The kinds it has no words for are the ones it keeps to itself.
   */
  const inTheirWords = msg => {
    try {
      const { EventType } = grab('WAWebCommonMsgUtils');
      const kind = grab('WAWebFrontendMsgGetters').getEventType(msg);
      if (kind !== EventType.DEFAULT && kind !== EventType.SIGNIFICANT) return '';
      const said = grab('WAWebGetNotificationStrings').getNotificationMessageBody(msg);
      return String(said || '').replace(/\s+/g, ' ').trim();
    } catch (e) { return ''; }
  };

  /* ----------------------------------------------------------------- calls */

  /* One of WhatsApp's own memoised getters, read off the message. These are the
     very ones WAWebFormatCallLog consults when it writes the call's line into
     the chat, so nothing below is a second opinion about a call. */
  const askCall = (name, msg) => {
    try {
      const get = S.getters && S.getters[name];
      return typeof get === 'function' ? get(msg) : undefined;
    } catch (e) { return undefined; }
  };

  /*
   * A call nobody picked up, and the mark to put on it -- or null for every
   * other thing a call can be.
   *
   * This is the one system message the user is owed a banner for, and it went
   * missing the day the store took over: WhatsApp Web raises its own
   * notification for a missed call, the shim in inject.js swallows that while
   * the store is live, and the store dropped call_log with the rest of the
   * types it does not recognise. Nobody was announcing it.
   *
   * Which outcomes are worth a banner is the phone's answer rather than a new
   * one. WAWebCallLogMsgData.flow names eight:
   *
   *   Missed, Canceled     nobody answered, or the caller gave up waiting
   *   Rejected             the user turned it down, so they know
   *   AcceptedElsewhere    the user answered on the phone, so they know
   *   Completed            answered here
   *   Ongoing              ringing right now, and it has no outcome yet
   *   Failed, Unknown      nothing a person did
   *
   * Ongoing matters more than it looks, and the two outcomes have to be read in
   * WhatsApp's own order to get it right. Measured on a real call: the log lands
   * in the chat the instant the phone starts ringing, carrying callOutcome
   * "Ongoing" and finalCallOutcome ALREADY "Missed" -- WhatsApp writes the
   * pessimistic answer up front and settles it when the call is over. Reading
   * the final one first therefore announced a missed call while the phone was
   * still ringing, which is exactly what the owner saw.
   *
   * So the live state wins, which is the test WAWebFormatCallLog itself makes:
   *
   *   isOngoing = callOutcome === Ongoing && finalCallOutcome !== Completed
   *
   * A call still ringing answers null here, and the `change` this file listens
   * for brings the message back once the outcome has settled.
   */
  const callNow = msg => {
    if (!S.getters) return null;

    /* WhatsApp's own switch for an unknown number that was never allowed to
       ring. Announcing it is the thing the user turned it on to avoid. */
    if (askCall('getIsCallSilenced', msg) === true) return null;
    if (askCall('getIsSentByMe', msg) === true) return null;

    /* Each name in the enum is its own value -- Missed is "Missed" -- so the
       fallback is the name itself, but the enum is what is read. */
    const names = S.outcomes || {};
    const named = name => names[name] || name;

    /* Named the way the phone names it. A build that stops answering which kind
       of call it was still gets a mark, because the one thing worth saying is
       that there was a call. */
    const markFrom = set => {
      const video = askCall('getIsVideoCall', msg);
      if (video === true) return set.video;
      if (video === false) return set.voice;
      return set.call;
    };

    const outcome = askCall('getCallOutcome', msg);
    const final = askCall('getFinalCallOutcome', msg);
    if (outcome === named('Ongoing') && final !== named('Completed'))
      return { ringing: true, mark: markFrom(wording.RINGING) };

    const settled = final == null ? outcome : final;
    if (settled == null) return null;
    if (settled !== named('Missed') && settled !== named('Canceled') &&
        askCall('getIsMissedCall', msg) !== true) return null;
    return { ringing: false, mark: markFrom(wording.MISSED) };
  };

  /* The mark for what arrived. A voice note gets its length, the way the phone
     writes it, because "Voice message" alone loses the one fact about it that
     the chat list bothers to show. */
  const markOf = msg => {
    /* A call is not in the table above, because it is not one kind of thing but
       several and only one of them is news here. A call still ringing has a
       banner of its own -- see calling() -- and nothing for this path to say
       until it is over. */
    if (msg.type === CALL) {
      const call = callNow(msg);
      return call && !call.ringing ? call.mark : null;
    }
    /* Two kinds WhatsApp files under another: a GIF is a video, and a place
       somebody keeps sharing is a place. */
    const kind = msg.type === 'video' && msg.isGif === true ? 'gif'
               : msg.type === 'location' && msg.isLive === true ? 'live_location' : msg.type;
    const label = KINDS[kind];
    if (label === undefined) return null;                    // not a message
    if (msg.type !== 'ptt' && msg.type !== 'audio') return label;
    const seconds = parseInt(msg.duration, 10);
    if (!label || !seconds || !isFinite(seconds)) return label;
    const clock = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    return label + ' (' + clock + ')';
  };

  /* ------------------------------------------------------------- announcing */

  /* The conversation the user is looking at, which gets no banner at all. Both
     halves are needed and neither is enough: `active` is WhatsApp's own answer
     to which chat is open -- it beats reading aria-selected, and it is right
     while the window is hidden, when nothing is drawn to read -- and a window
     the user is not in front of is not one they are reading. */
  const onScreen = chat => {
    try { return chat.active === true && focused; } catch (e) { return false; }
  };

  const pending = new Set();          // ids filed before there is a message to show
  const announced = new Set();        // ids already sent over, so a retype is not a repeat

  const remember = id => {
    announced.add(id);
    if (announced.size > 512) announced.delete(announced.values().next().value);
  };

  const arrived = async (msg, why) => {
    if (!enabled || !S) return;
    if (Date.now() - liveAt < SETTLE_MS) return;

    let id, chatId;
    try {
      if (!msg || !msg.id || msg.id.fromMe) return;
      id = keyOf(msg.id);
      chatId = widOf(msg.id.remote);
    } catch (e) { return; }
    if (!id || !chatId || announced.has(id)) return;

    /* Not decrypted yet: WhatsApp will rewrite the type when the key lands, and
       this is asked again then. */
    if (msg.type === PENDING || msg.viewMode === PLACEHOLDER) { pending.add(id); return; }

    /* Meta AI, still at it. The three dots are a message in this collection, an
       empty one, and the answer that takes their place arrives with its first
       word and grows. Asked again once it is whole -- see wire(). What it says
       aloud, in a conversation by voice, is written down as messages too. */
    if (msg.subtype === 'bot_typing_placeholder' || msg.botMsgBodyType === 'voice' ||
        msg.activeBotMsgStreamingInProgress === true) return;

    /* History filling in behind the sync. isNewMsg is set on all of it. */
    const age = Date.now() / 1000 - (Number(msg.t) || 0);
    if (!(age < FRESH_S)) return;

    const mark = markOf(msg);
    const theirs = mark === null ? inTheirWords(msg) : '';
    if (mark === null && !theirs) return;            // WhatsApp talking to itself

    const chat = chatOf(msg.id.remote);
    if (!chat) return;

    /* A story is a different question and gets asked a different way. */
    const status = isStatus(chat);
    const aimed = status ? (storyAimedAtUs(msg) ? wording.MENTION_MARK : '')
                         : aimedAtUs(msg);
    /* Somebody put something on their status.
     *
     * Nobody sent it to the user: a status is posted once and lands in the same
     * chat for everybody who follows it, which is why every one of them arrived
     * here as an ordinary message in a chat called `status@broadcast` and rang.
     * The phone announces none of them -- it announces the ones the user is
     * MENTIONED in, which is a person addressing them by name and is the one
     * thing on that screen that is theirs. So that is what gets through, and
     * the rest goes by in silence. */
    if (status && !aimed) return;
    const call = msg.type === CALL;
    if (!(call ? callsWanted(chat) : wanted(chat))) return;   // WhatsApp's own switch is off
    if (status ? storyMuted(msg.author || msg.from) : quietAbout(chat, msg)) return;
    if (onScreen(chat)) {
      /* The bubble was drawn under the user's eyes as it arrived. Nothing to
         announce, but the app still wants to know, so it can play its tone. */
      remember(id);
      send('store-open-arrival', { chat: chatId });
      return;
    }

    remember(id);
    const silent = !soundWanted(chat);
    if (isLocked(chat)) {
      send('store-message', { msg: id, chat: chatId, locked: true, mark: call ? mark : '', silent, why });
      return;
    }

    /* A status is titled with the person who posted it and wears their face.
       The chat it arrived in is called `status@broadcast` and has no picture,
       which is the truth about where it landed and tells the user nothing. */
    const author = msg.author || msg.from;
    const group = !status && isGroup(chat);
    const payload = {
      msg: id,
      chat: chatId,
      title: status ? nameOf(author, msg.notifyName) : titleOf(chat),
      /* A change to the group itself says who made it in its own words. */
      sender: group && msg.type !== 'gp2' ? nameOf(author, msg.notifyName) : '',
      group,
      /* Two different things, and they used to be one string. The kind of
         message goes in front of its words -- "Photo look at this" -- and the
         mark for a message aimed at the user goes in front of the sender, at
         the head of the line, the way WhatsApp writes it itself. Glued
         together, the second read as part of the first. */
      /* A story mention is one sentence and nothing else. What the story says
         is left off it -- the owner asked for that outright -- so the sentence
         goes where the KIND of a message goes, with nothing to introduce and
         nothing after it. Said in front of the sender, the way `aimed` is said,
         it would be a mark on a message that was never sent. */
      /* And it is said in a GROUP and nowhere else. The mark's whole job is to
         pick this message out of a room full of them; a direct chat is two
         people, and a reply there could not have been aimed at anybody else.
         The owner asked for it off:
         "انا بكلم واحد يعني مش اكتر من واحد".
         Only the WORDS go: `aimed` itself is what carries a message through a
         muted chat, and that is read above this and must not move with the
         wording. */
      aimed: group ? aimed : '',
      mark: status ? wording.STATUS_MENTION_MARK : (mark || ''),
      text: status ? '' : theirs || textOf(msg),
      /* "Show previews" off in WhatsApp's own settings: who and what kind, and
         none of the words. */
      hidden: !previewsWanted(),
      silent,
      mention: !!aimed,
      /* Where the click on this banner goes. Everything else here opens the
         conversation it came from; a story was never sent to a conversation --
         it was posted, and the chat it landed in is `status@broadcast`, which
         opens nothing worth looking at. So the click carries the story's own
         key. See openStory. */
      story: status ? id : '',
      muted: isMuted(chat),
      avatar: '',
      why,
    };
    payload.avatar = await pictureFor(chat, status ? author : null);
    send('store-message', payload);
  };

  /* -------------------------------------------------- a telephone ringing */

  /*
   * A call while it is still ringing, which is a banner that stands until it
   * stops rather than one that is read and gone.
   *
   * One message carries both edges of this. WhatsApp writes the call into the
   * chat with the outcome Ongoing the instant the offer lands and rewrites it
   * when the call is over -- measured on a real call at 15452ms and 21807ms,
   * six seconds apart, both on the same message id. So this is asked on the
   * arrival and on every change, and "is it ringing" is the answer callNow
   * already gives.
   *
   * Keyed by WhatsApp's own call id and not by the message. The banner for a
   * call that was MISSED is keyed on the message, and the two have to be
   * different things: they are both up for a moment while one replaces the
   * other, and taking one down must not take the other with it.
   */
  const ringing = new Map();          // call id -> the chat it is ringing in

  const calling = async msg => {
    if (!S) return;

    let callId, chatId;
    try {
      if (!msg || msg.type !== CALL || !msg.id || msg.id.fromMe) return;
      callId = String(askCall('getCallId', msg) || keyOf(msg.id));
      chatId = widOf(msg.id.remote);
    } catch (e) { return; }
    if (!callId || !chatId) return;

    const call = callNow(msg);

    /* Stopped ringing -- answered, turned down, or missed. The banner comes down
       either way. Whether a missed call is announced in its place is arrived()'s
       answer and not this one's, which is why nothing here looks at why it
       stopped. */
    if (!call || !call.ringing) {
      if (!ringing.delete(callId)) return;
      send('store-ring-over', { call: callId, chat: chatId });
      return;
    }

    if (ringing.has(callId)) return;               // already announced
    if (!enabled) return;
    if (Date.now() - liveAt < SETTLE_MS) return;

    /* History filling in behind the sync, which is full of calls that were
       ringing once. None of them is ringing now. */
    const age = Date.now() / 1000 - (Number(msg.t) || 0);
    if (!(age < FRESH_S)) return;

    /* The window is in front of the user and WhatsApp draws the incoming call
       across the whole of it. A banner would be a second copy of something
       already filling the screen. */
    if (focused) return;

    const chat = chatOf(msg.id.remote);
    if (!chat) return;
    /* Muting a chat's messages is deliberately not consulted here, and that is
       the phone's own behaviour: a call from the same person still rings. */
    if (!callsWanted(chat)) return;

    ringing.set(callId, chatId);
    if (ringing.size > 32) ringing.delete(ringing.keys().next().value);

    const group = isGroup(chat);
    send('store-ringing', {
      call: callId,
      chat: chatId,
      title: titleOf(chat),
      sender: group ? nameOf(msg.author || msg.from, msg.notifyName) : '',
      group,
      mark: call.mark,
      avatar: await pictureFor(chat),
    });
  };

  /* ------------------------------------------------------------- reactions */

  /*
   * Somebody reacting to one of the user's messages. It is not a message and it
   * does not move the unread count -- measured: hasReaction fired with no
   * change:unreadCount behind it -- so it has its own path.
   *
   * WhatsApp keeps a row for each message that has been reacted to, and the
   * collection of them speaks once for each: `add`, when the row is loaded.
   * What happens to a row after that is said INSIDE it and never reaches the
   * collection. Measured on WhatsApp's own ReactionsCollection: a second person
   * reacting, a different emoji, one taken back while another stays, and one
   * being read, here or on the phone, were every one of them silent on it. So a
   * second reaction to a message was never announced, and a banner whose
   * reaction had been read stayed up. The row is followed where it does speak,
   * on the events WhatsApp's own reaction bubble and its own notification wait
   * for (useWAWebReactions, WAWebNotificationsBaseReactionNotification):
   *
   *   row.reactions    one entry for each emoji
   *   entry.senders    who chose it, and whether the user has seen that
   */
  const modelsIn = list => (list && typeof list.getModelsArray === 'function' ? list.getModelsArray() : []);
  const followed = new WeakSet();     // the collections already listened to

  const follow = row => {
    const hear = (list, events) => {
      if (!list || typeof list.on !== 'function' || followed.has(list)) return;
      followed.add(list);
      for (const event of events) list.on(event, () => follow(row));
    };
    try {
      if (!row || !row.id || !row.id.fromMe) return;    // only on the user's own
      hear(row.reactions, ['add', 'remove', 'change:senders']);
      for (const entry of modelsIn(row.reactions)) hear(entry.senders, ['change:read']);
    } catch (e) {}
    reaction(row);
  };

  /* A message's row, asked of WhatsApp's own database for the reactions it
     files without loading one -- see previewed(). The answer arrives as an
     `add`, with whatever has been seen already marked read.
     A message whose chat is not up yet is answered the way one that has gone
     is, with nothing (_processMultipleMessages), and the list goes up in pieces
     (see unreadNow). So it is asked again while the store is settling. */
  const loading = new Set();          // the keys not answered for yet
  const load = async parent => {
    const key = String(parent);
    if (loading.has(key)) return;
    loading.add(key);
    for (;;) {
      let row = null;
      try { row = await S.reactions.find(key); } catch (e) { /* the message has gone */ }
      if (row || Date.now() - liveAt >= SETTLE_MS) break;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    loading.delete(key);
    sayUnseen();
  };

  /* Who has a reaction waiting on this message, and which.
   *
   * `unreadSenders` is WhatsApp's own answer to "which of these has the user
   * not seen", wherever they saw it. A reaction taken back can stay on it with
   * its text blanked -- REVOKED_REACTION_TEXT is the empty string, read from
   * WAWebReactionsBEUtils rather than assumed -- so the text is what says one is
   * still there. The time is the server's, in seconds, and the sender's own
   * clock only where WhatsApp has nothing better. */
  const waitingOn = row => {
    const out = new Map();
    const unread = typeof row.unreadSenders === 'function' ? row.unreadSenders() : row.unreadSenders;
    for (const sender of (Array.isArray(unread) ? unread : modelsIn(unread))) {
      const who = widOf(sender.senderUserJid);
      const emoji = String(sender.reactionText || '').trim();
      if (!who || !emoji) continue;
      out.set(who, { emoji, at: Number(sender.t) || Number(sender.timestamp) / 1000 || 0,
                     wid: (sender.senderObj && sender.senderObj.id) || sender.senderUserJid });
    }
    return out;
  };

  /* Whether a reaction in this chat is news at all, in a banner or on its row.
     WhatsApp's own switch for exactly this comes first, and it is granular: a
     group has its own answer, under Settings -> Notifications -> Groups, and it
     was off on this account while the one under Messages was on. */
  const reactionsShown = chat =>
    wanted(chat) && reactionsWanted(chat) && !isMuted(chat) && !archivedQuietForReaction(chat);

  /* A message a whole group reacts to is one piece of news and not forty. The
     limit is the one WhatsApp wrote for it, shouldSquelchReactionMessage in
     WAWebReactionNotificationUtils: one notification for the message, then
     quiet for half a minute to two, by the size of the group. What comes in the
     meantime still marks the row. */
  const groupQuietMs = chat => {
    let people = 0;
    try { people = Number(chat.groupMetadata.participants.length) || 0; } catch (e) {}
    return Math.min(120, 30 + 5 * people) * 1000;
  };

  /* The user's messages that hold a reaction WhatsApp still counts as unread:
     message key -> { chat, wid, rang, by: person -> { emoji, at, seen, banner } }.
     `banner` is the id it was announced under, if it was. `seen` is this
     client's own answer on top of WhatsApp's, for what WhatsApp does not record
     as a read: its chat has been open in front of the user, here or on another
     device, or they have been at the window since it came. */
  const held = new Map();
  const HELD_MAX = 256;

  const withdraw = (one, chatId) => {
    if (one.banner) send('store-gone', { msg: one.banner, chat: chatId });
  };

  /* Nothing left on this message: its last reaction taken back, or the message
     itself deleted. Said by the message (change:hasReaction, and its type
     turning to revoked) or by its row leaving the collection. */
  const reactionsGone = from => {
    const key = keyOf(from && from.id);
    const entry = held.get(key);
    if (!entry) return;
    for (const one of entry.by.values()) withdraw(one, entry.chat);
    held.delete(key);
    sayUnseen();
  };

  const reaction = async row => {
    if (!S) return;
    let key, chatId, waiting;
    try {
      key = keyOf(row.id);
      chatId = widOf(row.id.remote);
      waiting = waitingOn(row);
    } catch (e) { return; }
    if (!key || !chatId) return;

    /*
     * What is new on this message, and what is no longer waiting: read here or
     * on the phone, taken back, or changed for another emoji. This runs before
     * any of the tests below, and before the settle window, because a
     * withdrawal is owed whatever the reason a banner would not be raised now.
     *
     * A reaction does not move the chat's unread count, so the trim that takes
     * a message's banner down when the chat is read never applied to one. This
     * is the read state for reactions.
     */
    const chat = chatOf(row.id.remote);
    const here = !!chat && onScreen(chat);
    const before = held.get(key) || { rang: 0, by: new Map() };
    const entry = { chat: chatId, wid: row.id.remote, rang: before.rang, by: new Map() };
    const fresh = [];
    let upTo = null;
    for (const [who, { emoji, at, wid }] of waiting) {
      const was = before.by.get(who);
      if (was && was.emoji === emoji) { entry.by.set(who, was); continue; }
      /* One landing in the chat the user is reading is seen as it lands, and
         one that reaches here late may have been seen elsewhere by then. */
      if (upTo === null) upTo = openUpTo(row.id.remote);
      const one = { who, wid, emoji, at, seen: here || (at > 0 && at <= upTo), banner: '' };
      entry.by.set(who, one);
      fresh.push(one);
    }
    for (const [who, was] of before.by) if (entry.by.get(who) !== was) withdraw(was, chatId);
    held.delete(key);
    if (entry.by.size) held.set(key, entry);
    if (held.size > HELD_MAX) held.delete(held.keys().next().value);
    sayUnseen();

    /* Each reaction gets one decision, and it is made here, when it is first
       heard of. One that was quiet then -- the sync, a muted chat, the chat on
       screen -- does not ring later because somebody else reacted to the same
       message. And one that is old is not news: opening a chat loads the
       reactions its messages already had, last week's among them. */
    const settled = Date.now() - liveAt >= SETTLE_MS;
    const isNews = one => settled && (!one.at || Date.now() / 1000 - one.at < FRESH_S);
    look(fresh.filter(one => !isNews(one)));
    if (!enabled || !chat || here || !reactionsShown(chat)) return;
    const news = fresh.filter(isNews).sort((a, b) => b.at - a.at);
    if (!news.length) return;

    /* What was reacted TO, which is the half the phone shows and this did not.
       A reaction on a photo says so rather than quoting nothing. */
    let about = '';
    try {
      const parent = S.msgs.get(row.id);
      if (parent) {
        const mark = markOf(parent);
        const said = textOf(parent);
        about = said || (mark || '');
        if (about.length > REACTION_ABOUT_MAX) about = about.slice(0, REACTION_ABOUT_MAX) + '…';
      }
    } catch (e) {}

    /* A status belongs to no conversation, so one reacted to is titled with the
       person who did, wears their face and opens the status, as WhatsApp's own
       notification for it does. */
    const status = isStatus(chat);
    const locked = isLocked(chat);
    const group = isGroup(chat);
    const silent = !soundWanted(chat);
    const chatFace = status || locked ? '' : await pictureFor(chat);
    for (const one of news) {
      const avatar = status ? await pictureFor(chat, one.wid) : chatFace;
      /* Read, taken back or opened while the picture was on its way. There is
         nothing left to announce, and nothing that would take the banner down. */
      const now = held.get(key);
      if (!now || now.by.get(one.who) !== one || one.seen) continue;
      if (group && Date.now() - now.rang < groupQuietMs(chat)) break;
      now.rang = Date.now();
      one.banner = 'reaction' + SEP + key + '|' + one.who + SEP + one.emoji;
      if (locked) {
        send('store-message', { msg: one.banner, chat: chatId, locked: true, silent, why: 'reaction' });
        continue;
      }

      /* "Mega reacted 😂 to: ..." -- the person, then what they did, then the
         message they did it to, which is the order the phone writes it in and
         the order it was asked for. The name is not followed by a colon here:
         a colon after a name reads as that person having SAID what follows, and
         what follows is this client describing what they did. */
      const said = 'reacted ' + one.emoji + ' to' + (about ? ': ' + about : '');
      send('store-message', {
        msg: one.banner,
        chat: chatId,
        title: status ? nameOf(one.wid) : titleOf(chat),
        sender: group && !status ? nameOf(one.wid) : '',
        join: 'space',
        group,
        mark: '',
        text: said,
        redacted: one.emoji + ' Reaction',
        /* The parts, so the app can say it in the desktop's language: "reacted"
           reached a Spanish desktop in English (issue #31). text and redacted
           above are the English, for an app that does not read these. */
        emoji: one.emoji,
        about,
        hidden: !previewsWanted(),
        silent,
        story: status ? key : '',
        mention: false,
        muted: false,
        avatar,
        why: 'reaction',
      });
    }
  };

  /* ------------------------------------------------ reactions not seen yet */

  /*
   * Issue #31: once a reaction's banner has gone, nothing says it had come. A
   * chat holding one not seen yet marks the tray, and that lasts until the
   * reaction is seen:
   *
   *   - WhatsApp says it was, or it is taken back      reaction()
   *   - its chat is in front of the user here          sawChat()
   *   - its chat was open on another device            seenElsewhere()
   *   - the user has come to the window since          look()
   *
   * It is marked for the chats a banner would be raised for, and of those only
   * for one the user can open. A reaction to a status belongs to no
   * conversation, and a locked chat is out of sight on purpose -- WhatsApp
   * leaves it out of its own count as well.
   *
   * "Until it is seen" outlives a reload and a restart -- WhatsApp reloads the
   * page itself when a long sleep has left it too much to catch up on -- and no
   * row is loaded at either until its chat is opened. So the messages holding
   * one are kept by key in the page's own storage, and WhatsApp is asked about
   * them again as the store comes up: what was read in the meantime is not
   * unread, and goes.
   */
  const KEPT = 'whatsapp-desktop:unseen-reactions';
  const KEPT_MAX = 100;
  let since = Date.now();             // what is no newer was met on an earlier run
  let newest = since;
  let unseenTimer = 0;
  let unseenSaid = -1;
  let unseenKept = '';

  const kept = () => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(KEPT));
      if (saved.v !== 1 || !(saved.since > 0)) return [];
      since = newest = saved.since;
      return saved.keys.filter(key => typeof key === 'string');
    } catch (e) { return []; }          // none yet, or nothing this wrote
  };
  const keep = keys => {
    const saved = JSON.stringify({ v: 1, since: newest, keys: keys.slice(-KEPT_MAX) });
    if (saved === unseenKept) return;
    unseenKept = saved;
    try { window.localStorage.setItem(KEPT, saved); } catch (e) { /* full, or turned off */ }
  };

  /*
   * A reaction that came while the machine slept or the client was closed. It is
   * filed without its row being loaded, so the collection says nothing; the
   * chat's preview line does -- "Reacted 👍 to ..." -- and names the message.
   *
   * WhatsApp often files them before it has a chat list to put them on, so the
   * line a chat comes with is read as well, and it sets every line again
   * whenever it restores the list. Hence `since`: a line stays until a newer one
   * takes its place, and one from last year is not news.
   */
  const previewed = chat => {
    try {
      const line = chat.chatlistPreview;
      if (!line || line.type !== 'reaction') return;
      /* A sender whose clock runs ahead does not get to hide what comes after. */
      const at = Math.min(line.timestamp, Date.now());
      /* "You reacted 👍 to ...", on whichever device they did. */
      if (isMe(line.sender)) { wasOpen(widOf(chat.id), at / 1000); return; }
      if (!(line.timestamp > since)) return;
      newest = Math.max(newest, at);
      if (reactionsShown(chat)) load(line.parentMsgKey);
      else sayUnseen();
    } catch (e) {}
  };

  const sayUnseen = () => {
    if (unseenTimer) return;
    unseenTimer = setTimeout(() => {
      unseenTimer = 0;
      if (!S) return;
      seenElsewhere();
      const keys = new Set(loading);
      const waiting = new Set();      // the chats to mark
      for (const [key, { chat: chatId, wid, by }] of held) {
        if (isStatus({ id: wid }) || ![...by.values()].some(one => !one.seen)) continue;
        keys.add(key);
        const chat = chatOf(wid);
        if (chat && !isLocked(chat) && reactionsShown(chat)) waiting.add(chatId);
      }
      keep([...keys]);
      if (waiting.size === unseenSaid) return;
      unseenSaid = waiting.size;
      send('store-reactions', { chats: waiting.size });
    }, 250);
  };

  /* The chat is in front of the user: every reaction waiting in it is seen. */
  const sawChat = chatId => {
    if (!chatId) return;
    for (const entry of held.values()) {
      if (entry.chat === chatId) for (const one of entry.by.values()) one.seen = true;
    }
    sayUnseen();
  };

  /*
   * The user has come to the window. What was waiting when they did is seen once
   * they have stayed a moment, whether or not they open its chat: WhatsApp's own
   * line under the name says "Reacted 👍 to ...", and the mark on the tray has
   * nobody left to call. A moment, because a window that has the focus on the
   * way to another is not one anybody came to.
   *
   * One that lands with the window already in front keeps its mark until they
   * come back to it or open the chat. There may be nobody in front of that
   * window, which is what the mark is for.
   */
  let visit = 0;                      // a new one each time the focus comes or goes
  const look = ones => {
    if (!focused || !ones.length) return;
    const now = visit;
    setTimeout(() => {
      if (visit !== now) return;
      for (const one of ones) one.seen = true;
      sayUnseen();
    }, lookMs);
  };

  /* ------------------------------------------------- open on another device */

  /*
   * What the phone says about a reaction, which is nothing.
   *
   * WhatsApp Web sends a receipt when a reaction is seen, and WhatsApp for
   * Android does not. Measured on 2.26.49, the personal app and the Business one:
   * the chat opened, the reaction tapped, its notification marked as read, and
   * not a stanza of any kind came here. So a reaction seen on the phone kept its
   * mark for good (issue #31).
   *
   * What the phone does say is everything else that is done in a chat, and none
   * of it can be done without having the chat open:
   *
   *   a message read       its receipt, with the second it was read in
   *   a message written    filed here like any other of the user's
   *   a reaction made      the chat's preview line, see previewed()
   *
   * Whatever was in the chat by then has been in front of the user, so a reaction
   * that was there is seen, and one that came later is not. That comparison is
   * what matters after a sleep, when all of it arrives at once and in any order.
   */
  const caughtUp = new Map();         // chat id -> the newest such time, in seconds

  const wasOpen = (chatId, at) => {
    if (!chatId || !(at > (caughtUp.get(chatId) || 0))) return;
    caughtUp.set(chatId, at);
    sayUnseen();
  };

  /* A thing somebody said, and not WhatsApp's own notes in the chat, which
     nobody need have seen. One sent to a broadcast list is filed in the chat of
     everybody on it, with none of them open. */
  const isSaid = msg => !!msg && KINDS[msg.type] !== undefined && !msg.broadcast;

  /*
   * How far a chat has been read, by its messages. With nothing waiting in it
   * that is to the newest of them, whoever wrote it, and this is the answer
   * for what was read or written while the client was closed.
   *
   * With something waiting it is no answer at all, and a message of the user's
   * own is none either: a business greets a customer by itself, and says it is
   * away, with nobody there. To the second before the message, because the
   * reaction may be to that very one.
   *
   * Nor is it one while the count is still to move. WhatsApp files a message
   * first and counts it after -- 25ms after, measured, and at the end of all of
   * it when it is catching up on a sleep -- and in between, a message nobody has
   * read looks like one that was.
   */
  const uncounted = new Map();        // chat id -> when a message came that is not
  const COUNTED_MS = 10000;           // past this the count was never going to move
  const counting = chatId => (S.cmd && S.cmd.isOfflineDeliveryEnd === false)
    || Date.now() - (uncounted.get(chatId) || 0) < COUNTED_MS;

  const readUpTo = chat => {
    try {
      if (Number(chat.unreadCount) !== 0 || counting(widOf(chat.id))) return 0;
      const newest = modelsIn(chat.msgs).findLast(isSaid);
      return newest ? Number(newest.t) - 1 : 0;
    } catch (e) { return 0; }
  };

  /* A person has two addresses, a number and a lid, and the one a receipt names
     need not be the one their chat is filed under. */
  const openUpTo = wid => {
    let other = '';
    try { other = widOf(S.addresses.getAlternateUserWid(wid)); } catch (e) { /* a group has one */ }
    return Math.max(caughtUp.get(widOf(wid)) || 0, caughtUp.get(other) || 0, readUpTo(chatOf(wid)));
  };

  const seenElsewhere = () => {
    for (const { chat, wid, by } of held.values()) {
      const waiting = [...by.values()].filter(one => !one.seen && one.at);
      if (!waiting.length) continue;
      const upTo = openUpTo(wid);
      for (const one of waiting) {
        if (one.at > upTo) continue;
        one.seen = true;
        withdraw(one, chat);
      }
    }
  };

  /*
   * WhatsApp has no event for a receipt, so this stands in front of the one
   * function they all pass through, whether the connection is up or catching up
   * after a sleep. What it is given goes on as it came.
   *
   * It is put there before the store is up: what was read while the client was
   * closed is delivered first and the chat list after it -- 2.6 and 3.3 seconds
   * into a start, measured.
   */
  const READ = 3;                     // WAWebAck.ACK.READ; 4 is a voice note played
  let hearing = false;
  const hearReceipts = () => {
    if (hearing) return;
    const module = grab('WAWebMessageReceiptBatcher');
    const batcher = module && module.receiptBatcher;
    if (!batcher || typeof batcher.acceptPeerReceipt !== 'function') return;
    hearing = true;
    const accept = batcher.acceptPeerReceipt;
    batcher.acceptPeerReceipt = function (receipt) {
      try { if (receipt.ack >= READ) wasOpen(widOf(receipt.remote), Number(receipt.ts)); } catch (e) {}
      return accept.apply(this, arguments);
    };
  };

  /* ------------------------------------------------------------ the counter */

  /* How many messages in a chat are still waiting, as WhatsApp DRAWS it.
   *
   * Issue #28: a conversation opened here lost the number beside it while the
   * tray stayed marked, and the number came back on every reload. The row and
   * the document title both read WAWebFrontendChatGetters
   * .getOptimisticUnreadCount, not `unreadCount`. Opening a chat zeroes the
   * optimistic count at once, and `unreadCount` follows only after WhatsApp's
   * read is accepted -- so for a chat whose read never is, the raw field stays
   * at 2 behind a row that shows nothing. Counting the raw field is how the
   * tray came to disagree with everything on screen.
   *
   * The raw field is still the answer on a build where the getter has moved. */
  const waitingIn = chat => {
    const getter = S && S.chatGetters && S.chatGetters.getOptimisticUnreadCount;
    if (typeof getter === 'function') {
      try {
        const waiting = Number(getter(chat));
        if (Number.isFinite(waiting)) return waiting;
      } catch (e) {}
    }
    return Number(chat && chat.unreadCount) || 0;
  };

  /* The number on the icon, counted the way the phone counts it: messages, not
     conversations, and a muted chat contributes only the mentions inside it --
     because a badge counts what the user was told about, and a muted chat is one
     they asked not to be told about.
   *
   * Which chats count at all is WhatsApp's own answer, `showUnreadInTitle`: the
   * flag behind the "(3)" in its title, computed by WAWebChatShowUnreadInTitle
   * from the optimistic count above. It leaves out an archived chat, a locked
   * chat, a community's parent and a muted chat that does not mention the user.
   * Where a build does not carry the flag, the count falls back to the mute rule
   * alone. */
  let countTimer = 0;
  let lastCount = '';
  const recount = () => {
    if (countTimer) return;
    countTimer = setTimeout(() => {
      countTimer = 0;
      if (!S) return;
      let messages = 0, chats = 0;
      try {
        for (const chat of S.chats.getModelsArray()) {
          const waiting = waitingIn(chat);
          if (waiting <= 0) continue;
          const shown = chat.showUnreadInTitle;
          if (shown === false) continue;
          if (isMuted(chat)) {
            /* A muted group WhatsApp still counts was a mention or a reply to
               the user, and a reply carries no mention count of its own. */
            let mentions = Number(chat.unreadMentionCount) || 0;
            if (shown === true) mentions = Math.max(1, mentions);
            if (mentions > 0) { messages += Math.min(mentions, waiting); chats++; }
            continue;
          }
          messages += waiting;
          chats++;
        }
      } catch (e) { return; }
      const key = chats + ':' + messages;
      if (key === lastCount) return;
      lastCount = key;
      send('store-count', { chats, messages });
    }, 250);
  };

  /* ------------------------------------------------- a read that never left */

  /*
   * Issue #28, the half the counter above could not reach: a conversation
   * opened here goes blank beside its name, and every reload brings its unread
   * messages back.
   *
   * Read in WhatsApp's own code (WAWebUpdateUnreadChatAction.sendSeen): before
   * it sends a read it writes `pendingSeenCount = unreadCount`, and the row
   * shows unreadCount minus that -- nothing. If the send then fails with a
   * server status, the pending count is put back. If it fails with anything
   * else, it is not. The chat is left claiming a read that never went out, so
   * the next attempt finds nothing to send and reports success: the reporter's
   * "the first Mark as read fails, the second works, and it is back after
   * Ctrl+R". Only a reload clears that, and the reload shows the truth.
   *
   * So the chat on screen is looked at once WhatsApp has had time to send its
   * read. If it still claims one that never landed, the claim is dropped and
   * WhatsApp's own sendSeen is asked again, twice at most a session, and what it
   * answers goes to the log: a failure that passes on a retry is fixed, and one
   * that does not is finally written down, where before it vanished inside
   * WhatsApp's own promise chain. A retry that still leaves messages unread
   * puts the claim back, so the row looks the way it did before this ran.
   *
   * Only the open chat, with the window in front and WhatsApp counting the
   * user as present -- the moment WhatsApp itself sends a read -- and never a
   * chat the user marked unread. Nothing in the log names the chat or quotes it: the kind of chat,
   * the counts and the kinds of message are what tell one failure from another.
   */
  const READ_CHECK_MS = readCheckMs;
  const READ_RETRIES = 2;
  const readTries = new Map();      // chat id -> retries spent this session
  let readTimer = 0;

  const kindOfChat = chat => {
    try {
      const server = chat && chat.id && chat.id.server;
      if (server === 'g.us') return 'group';
      if (server === 'broadcast') return 'broadcast';
      if (server === 'newsletter') return 'channel';
      if (server === 'lid') return 'direct (lid)';
      if (server === 'c.us') return 'direct';
      return String(server || 'unknown');
    } catch (e) { return 'unknown'; }
  };

  /* The types of the newest messages the user did not send, as many as are
     counted unread: "chat x1, ciphertext x1". A message that never decrypted
     on this device is the first thing to rule out, and this rules it out. */
  const kindsOfUnread = (chat, count) => {
    const tally = new Map();
    try {
      const held = chat.msgs;
      const all = held && (held.getModelsArray ? held.getModelsArray() : held.models);
      if (!all) return 'messages not loaded';
      let left = count;
      for (let i = all.length - 1; i >= 0 && left > 0; i--) {
        const msg = all[i];
        if (!msg || (msg.id && msg.id.fromMe)) continue;
        const type = String(msg.type || 'unknown');
        tally.set(type, (tally.get(type) || 0) + 1);
        left--;
      }
    } catch (e) { return 'messages unreadable'; }
    if (!tally.size) return 'no received messages loaded';
    return [...tally].map(([type, n]) => type + ' x' + n).join(', ');
  };

  const describe = err => {
    if (!err) return 'no reason given';
    let said = '';
    try { said = (err.name || 'Error') + ': ' + (err.message || String(err)); } catch (e) { said = 'Error'; }
    try {
      const frames = String(err.stack || '').split('\n').slice(1, 4)
        .map(line => line.trim().replace(/^at\s+/, '').replace(/https?:\/\/[^\s)]*\//g, ''))
        .filter(Boolean);
      if (frames.length) said += ' [' + frames.join(' < ') + ']';
    } catch (e) {}
    return said;
  };

  const counts = chat => {
    try {
      return {
        raw: Number(chat.unreadCount) || 0,
        pending: Number(chat.pendingSeenCount) || 0,
        marked: chat.markedUnread === true,
      };
    } catch (e) { return null; }
  };

  const checkRead = () => {
    readTimer = 0;
    if (!S || !focused) return;
    let chat = null;
    try { chat = S.chats.getActive && S.chats.getActive(); } catch (e) { return; }
    if (!chat) return;
    const id = widOf(chat.id);
    const now = counts(chat);
    if (!id || !now) return;
    if (now.raw <= 0) { readTries.delete(id); return; }
    /* -1 is "marked unread", and so is the flag: the user asked for this. And a
       pending count below the unread one is a read WhatsApp has not claimed,
       which is not this. */
    if (now.raw < 0 || now.marked || now.pending < now.raw) return;
    /* Stream.available is presence, not the connection: WhatsApp sets it from
       focus and activity, and while it is false sendSeen waits for it to come
       back before sending. That is a read on its way, not one that was lost. */
    if (S.stream && S.stream.available === false) { scheduleRead(); return; }

    const spent = readTries.get(id) || 0;
    if (spent >= READ_RETRIES) return;
    readTries.set(id, spent + 1);

    const sendSeen = S.unread && S.unread.sendSeen;
    log('read: a ' + kindOfChat(chat) + ' chat on screen still has ' + now.raw +
        ' unread that WhatsApp counts as sent (' + kindsOfUnread(chat, now.raw) + ')' +
        (typeof sendSeen === 'function' ? '; asking it again' : '; WhatsApp\'s sendSeen is not where it was'));
    if (typeof sendSeen !== 'function') return;

    const putBack = () => {
      const after = counts(chat);
      if (!after) return;
      if (after.raw <= 0) {
        readTries.delete(id);
        log('read: it landed on attempt ' + (spent + 2));
        return;
      }
      log('read: WhatsApp still counts ' + after.raw + ' unread after asking again');
      /* As it was: the row and the tray stay clear for the chat being read,
         and the reload tells the truth, as it did before. */
      if (!after.marked && after.pending < after.raw) {
        try { chat.pendingSeenCount = after.raw; } catch (e) {}
      }
    };

    try { chat.pendingSeenCount = 0; } catch (e) { return; }
    let answer;
    try {
      answer = sendSeen({ chat, threadId: null, afterAvailable: false });
    } catch (err) {
      log('read: WhatsApp could not mark it read: ' + describe(err));
      putBack();
      return;
    }
    Promise.resolve(answer).then(putBack, err => {
      log('read: WhatsApp could not mark it read: ' + describe(err));
      putBack();
    });
  };

  const scheduleRead = () => {
    if (readTimer) clearTimeout(readTimer);
    readTimer = setTimeout(checkRead, READ_CHECK_MS);
  };

  /* ---------------------------------------------------------------- wiring */

  const wire = () => {
    const { chats, msgs, reactions } = S;

    msgs.on('add', msg => {
      arrived(msg, 'add');
      calling(msg);
      const id = msg && msg.id;
      if (!id) return;
      if (id.fromMe) sayUnseen();
      else if (msg.isNewMsg) uncounted.set(widOf(id.remote), Date.now());
    });
    /* Everything missed while the connection was down is here, and counted. A
       message read on the phone meanwhile comes already read, so no count moves
       to say so. */
    if (S.cmd && typeof S.cmd.on === 'function') S.cmd.on('offline_delivery_end_from_bridge', sayUnseen);
    if (!hearing) {
      log('WhatsApp\'s receipts are not where they were; a chat read on the phone may leave a reaction marked');
    }

    /* The last reaction on a message going away, in the message's own words. */
    msgs.on('change:hasReaction', (msg, has) => { if (!has) reactionsGone(msg); });

    /* Two things arrive on this one. A message that has just decrypted, which is
       an arrival that was held; and a message deleted for everyone, which is a
       banner that has to come down -- and NOT a banner of its own. The phone
       withdraws the notification for a message that is taken back; it does not
       raise a second one saying so. */
    msgs.on('change:type', (msg, type) => {
      let id = '';
      try { id = keyOf(msg.id); } catch (e) { return; }
      if (!id) return;
      if (type === 'revoked') {
        send('store-gone', { msg: id, chat: widOf(msg.id.remote) });
        reactionsGone(msg);
        return;
      }
      if (pending.has(id)) { pending.delete(id); arrived(msg, 'decrypted'); }
    });
    msgs.on('change:viewMode', msg => {
      let id = '';
      try { id = keyOf(msg.id); } catch (e) { return; }
      if (pending.has(id)) { pending.delete(id); arrived(msg, 'shown'); }
    });
    msgs.on('change:activeBotMsgStreamingInProgress', (msg, still) => { if (!still) arrived(msg, 'written'); });

    /* A call, asked again once it has stopped ringing.
     *
     * WhatsApp writes the call into the chat the moment the offer arrives and
     * writes the outcome onto that same message when it is over, so the `add`
     * above meets a call with nothing to say about it yet. There is no
     * change:<attribute> to wait for that is worth naming here -- the outcome
     * reaches the message through more than one field and they are private
     * names -- so this listens for the message changing at all and asks the same
     * question again. Every model event is re-triggered on the collection:
     * WhatsApp binds `all` on each model it holds and passes the event straight
     * through, which is how change:hasReaction above arrives too.
     *
     * The type check in front is the whole cost for every other message that
     * changes, and `announced` keeps a call that changes twice to one banner. */
    msgs.on('change', msg => {
      try { if (!msg || msg.type !== CALL) return; } catch (e) { return; }
      /* The ringing banner first, so it is on its way down before the banner for
         the call that was missed goes up in its place. */
      calling(msg);
      arrived(msg, 'call');
    });

    /* Read -- here, or on the phone, or on another desktop. One event, no
       inference, and measured at 16ms behind the arrival it cancels. */
    chats.on('change:unreadCount', (chat, unread) => {
      const id = widOf(chat && chat.id);
      if (!id) return;
      send('store-read', { chat: id, unread: Number(unread) || 0 });
      recount();
      uncounted.delete(id);
      sayUnseen();
      /* Something new in the chat being read, which WhatsApp marks read as it
         lands -- and which can be lost the same way an open's read can. */
      try { if (focused && chat.active === true && Number(unread) > 0) scheduleRead(); } catch (e) {}
    });
    chats.on('change:unreadMentionCount', recount);
    chats.on('change:mute.expiration', recount);
    /* WhatsApp's own "does this chat count" flipping, which is the one event
       a chat opened here raises when its read has not been accepted yet: the
       optimistic count drops to nothing and `unreadCount` does not move. The
       title listens to exactly this, and to chats coming and going. */
    chats.on('change:showUnreadInTitle', recount);
    chats.on('add', () => { recount(); sayUnread(); });
    chats.on('remove', recount);

    /* The conversation on screen, as WhatsApp itself understands it. This
       replaces reading aria-selected off the list, which was a beat late in both
       directions -- and being late on the way OUT is what left a chat "still
       open" after the user had closed it, so the next message in it was
       swallowed. */
    chats.on('change:active', (chat, active) => {
      if (!active) {
        /* Which chat became active is what matters; a chat going inactive is
           either a close or the other half of a switch, and the switch reports
           the new one in the same turn. */
        send('store-active', { chat: '', was: widOf(chat && chat.id) });
        return;
      }
      send('store-active', { chat: widOf(chat && chat.id) });
      /* Open, and in front of the user: a chat opened behind another window is
         seen when the window comes back, which is setFocus below. */
      if (focused) { scheduleRead(); sawChat(widOf(chat && chat.id)); }
    });
    /* What decides whether a reaction in a chat marks the tray. */
    for (const event of ['change:mute.expiration', 'change:archive', 'change:isLocked',
                         'remove']) chats.on(event, sayUnseen);

    if (reactions && typeof reactions.on === 'function') {
      reactions.on('add', row => follow(row));
      reactions.on('change', row => follow(row));
      reactions.on('remove', row => reactionsGone(row));
      for (const row of modelsIn(reactions)) follow(row);

      for (const key of kept()) load(key);
      chats.on('change:chatlistPreview', chat => previewed(chat));
      chats.on('add', chat => previewed(chat));
      for (const chat of modelsIn(chats)) previewed(chat);
      sayUnseen();
    } else {
      log('the reactions collection is not where it was; reactions will not be announced');
    }

    if (!S.getters || !S.outcomes) {
      log('WhatsApp\'s call getters are not where they were; missed calls will not be announced');
    }

    recount();
  };

  /* ------------------------------------------------------------ the outside */

  /* Opening a conversation, asked of WhatsApp rather than driven through its
     interface. A click on a banner used to press the deepest node inside a
     chat-list row -- which works, and which needs the row to still be in the
     list and the name to be unambiguous. The chat id is neither. */
  const open = chatId => {
    if (!S || !S.cmd) return false;
    const chat = chatOf(chatId);
    if (!chat) return false;
    for (const method of ['openChatBottom', 'openChatAt']) {
      try {
        if (typeof S.cmd[method] !== 'function') continue;
        S.cmd[method]({ chat });
        return true;
      } catch (e) {}
    }
    return false;
  };

  /*
   * And opening a STORY, which is the other half of that and not a conversation
   * at all.
   *
   * A story mention arrives in `status@broadcast` along with everybody else's
   * updates, so the chat a banner for one would open is the wrong place twice
   * over: it is not where the story is shown, and it is not even a conversation
   * the user has. What the phone opens is the story itself, on the frame the
   * user was named in.
   *
   * WhatsApp has that handler already and it is asked for it rather than
   * reimplemented: `WAWebStatusNotification.getBannerOptions` -- the banner the
   * web client raises for a story mention when this client is not intercepting
   * it -- sets its onClick to exactly this call. So the story opens the way it
   * opens when WhatsApp opens it: the poster's Status model is found, the quoted
   * flow is put up over the media modal, and a story that has since expired gets
   * WhatsApp's own "Status update not found" rather than a dead click.
   *
   * It takes a message KEY and not a model, because the click comes back from
   * the app long after the banner was made and a model cannot cross that. The
   * key round-trips: `MsgCollection.get(keyOf(msg.id))` is the same object the
   * banner was built from, measured on a real mention.
   *
   * Answers what it managed to do: 'story' for the frame itself, 'list' for the
   * updates panel when the message is no longer in the collection -- a client
   * restarted since the banner, most often -- and '' for neither.
   */
  const openStory = msgKey => {
    if (!S) return '';
    let msg = null;
    try { msg = msgKey && S.msgs.get(msgKey); } catch (e) {}
    if (msg && S.stories && typeof S.stories.openStatusViewer === 'function') {
      try { S.stories.openStatusViewer(msg); return 'story'; } catch (e) {}
    }
    /* The story is gone from the collection but the user still asked to see it.
       The updates panel is where it would be if it is still there at all, and
       it is a great deal closer to the answer than the conversation. */
    if (S.storyNav && typeof S.storyNav.navigateToStatus === 'function') {
      try { S.storyNav.navigateToStatus(); return 'list'; } catch (e) {}
    }
    return '';
  };

  /* Which chat is open right now, asked rather than remembered -- the app wants
     this again whenever the window comes back, and nothing about the chat itself
     changes to say so. */
  /* Said again on the way back, unchanged though it is.
   *
   * change:active fires when the open conversation CHANGES, and a window coming
   * out of the tray onto the conversation it was already showing changes
   * nothing -- so nothing fired, and nothing was withdrawn. A message survived
   * that because reading it moves the unread count, which has its own event; a
   * reaction has neither, and that is the whole of "I clicked one and the rest
   * stayed there". It is only now, with the window back, that the chat on
   * screen is being read. */
  const sayActive = () => { send('store-active', { chat: activeChat() }); };

  const activeChat = () => {
    if (!S) return '';
    try {
      const chat = S.chats.getActive && S.chats.getActive();
      return chat ? widOf(chat.id) : '';
    } catch (e) { return ''; }
  };

  /* What is waiting in every chat WhatsApp has here, so the app can take down
     what was read after a spell where it was not listening -- a page that was
     loaded again, a laptop coming out of suspend. A chat with nothing waiting is
     named as well, because one that is left out says nothing: WhatsApp puts its
     list up in pieces, a screenful of chats on a reload and the rest 170ms
     behind, and a chat of the second piece has not been read for being late. */
  const unreadNow = () => {
    if (!S) return null;
    const out = {};
    try {
      for (const chat of S.chats.getModelsArray()) out[widOf(chat.id)] = Math.max(0, waitingIn(chat));
    } catch (e) { return null; }
    return out;
  };

  /* So it is said again when the rest is there -- while the store is settling
     and no longer. Nothing is announced until then, and what is announced after
     it can be about a chat with nothing unread: a reaction is. */
  let unreadTimer = 0;
  const sayUnread = () => {
    if (unreadTimer || Date.now() - liveAt >= SETTLE_MS) return;
    unreadTimer = setTimeout(() => { unreadTimer = 0; send('store-unread', unreadNow()); }, 250);
  };

  /* ---------------------------------------------------------------- start */

  let waited = 0;
  let late = false;
  const attempt = () => {
    hearReceipts();
    S = resolve();
    if (!S) {
      waited += POLL_MS;
      if (!late && waited >= WAIT_MS) {
        late = true;
        log('WhatsApp\'s own store has not appeared; the chat list watcher is in charge until it does');
        send('store-ready', { ready: false });
      }
      setTimeout(attempt, late ? LATE_POLL_MS : POLL_MS);
      return;
    }
    liveAt = Date.now();
    try { wire(); } catch (e) {
      S = null;
      log('could not listen to WhatsApp\'s store: ' + e.message);
      send('store-ready', { ready: false });
      return;
    }
    log('reading arrivals and read state from WhatsApp\'s own store (' +
        S.chats.length + ' chats)');
    send('store-ready', { ready: true });
    /* And the answer to the two standing questions, once, so the app does not
       start out believing the wrong thing about either. */
    send('store-active', { chat: activeChat() });
    send('store-unread', unreadNow());
  };

  setTimeout(attempt, POLL_MS);

  return {
    get ready() { return !!S; },
    open,
    openStory,
    activeChat,
    unreadNow,
    setFocus: value => {
      const was = focused;
      focused = !!value;
      if (focused !== was) {
        visit++;
        /* Asked again on the way in and on the way out: the switch for reactions
           in WhatsApp's settings says nothing when it is turned, and a mark must
           not outlive it. */
        if (S) sayUnseen();
      }
      if (S && focused && !was) {
        sayActive(); scheduleRead();
        sawChat(activeChat());
        look([...held.values()].flatMap(entry => [...entry.by.values()]));
      }
    },
    setEnabled: value => { enabled = !!value; },
  };
};

module.exports = { start, KINDS };
