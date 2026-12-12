/*
 * Which of WhatsApp's own notifications the store has already announced.
 *
 * While WhatsApp's store answers (src/page/store.js), it announces messages,
 * reactions, story mentions and calls itself -- a call while it rings and a
 * call that was missed -- and a banner for one of those from WhatsApp's own
 * notification as well would be the same thing twice, so the notification
 * shim in src/page/inject.js swallows those. Everything else
 * WhatsApp raises reaches the desktop only through the shim: the test in its
 * notification settings, a vote in a poll, a comment, a call answered on
 * another device, someone waiting to join a call. Those used to be swallowed
 * with the rest, so "Send test notification" sent nothing at all.
 *
 * Read in WhatsApp's code (WAWebBaseNotificationBanner and the notification
 * classes behind WAWebNotificationBackend):
 *
 *   - doNotOpenChat reaches the Notification constructor with the other
 *     options, and it is true for a notification that is about no chat. The
 *     test sets it.
 *   - WAWebNotificationController files every notification it raises under a
 *     key that starts with its kind -- "msg:", "reaction:", "status-msg:",
 *     "vote:", "comment:", "test-notification:" -- before it builds the banner,
 *     and the banner is assigned only once its constructor, the one that calls
 *     `new Notification`, has returned. So the notification going up is the
 *     newest one the controller holds without a banner.
 *   - A call is filed as "call:" while it rings, and as "missed_call:" or
 *     "screened_call:" once it is over (WAWebNotificationsCallNotification).
 *     The store raises a banner of its own for each of those -- calling() and
 *     callNow() in store.js -- so they are the store's as much as a message is,
 *     and letting WhatsApp's through as well rang every call twice.
 *   - The tag of a message's notification, and of a reaction's, is the bare id
 *     of a chat or a message, and so is a ringing call's. The other call
 *     notifications carry their kind in front ("call-accepted-elsewhere:...",
 *     "waiting-room:..."), and so does a vote.
 *
 * Each is asked in that order. With none of them answering, the notification
 * is left to the store, which is what this client did before.
 */
'use strict';

const STORE_KINDS = /^(?:msg|reaction|status-msg|call|missed_call|screened_call):/;
const PREFIXED = /^[a-z][a-z-]*:/;

/* The key the controller filed the notification going up under, or ''. */
const raisingKey = controller => {
  try {
    const held = controller && controller.map;
    if (!held || typeof held.forEach !== 'function') return '';
    let newest = null;
    let key = '';
    held.forEach((note, name) => {
      if (!note || note.notificationBanner != null) return;
      if (!newest || (Number(note.creationAt) || 0) >= (Number(newest.creationAt) || 0)) {
        newest = note;
        key = String(name);
      }
    });
    return key;
  } catch (err) { return ''; }
};

/* Whether the store has this one: true for a message, a reaction, a story
   mention or a call, false for anything WhatsApp raises that the store never
   hears. */
const storeCovers = (options, controller) => {
  if (options && options.doNotOpenChat === true) return false;
  const key = raisingKey(controller);
  if (key) return STORE_KINDS.test(key);
  const tag = options && typeof options.tag === 'string' ? options.tag : '';
  return STORE_KINDS.test(tag) || !PREFIXED.test(tag);
};

module.exports = { storeCovers, raisingKey };
