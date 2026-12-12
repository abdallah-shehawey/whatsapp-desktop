/*
 * Which of WhatsApp's own notifications the store has already announced, and
 * so which ones the page's notification shim may swallow.
 *
 * Swallowing too much is the bug this file was written for: WhatsApp's
 * "Send test notification" raised nothing, because every notification of
 * WhatsApp's own was taken for a message the store had announced. Swallowing
 * too little is the bug the shim exists to prevent: a message announced twice.
 * The shapes below are the ones WhatsApp's code builds (see
 * src/page/notification-kinds.js).
 */
'use strict';

const { storeCovers, raisingKey } = require('../src/page/notification-kinds.js');

let failures = 0;
const check = (label, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log('  ok   ' + label); return; }
  failures++;
  console.log('  FAIL ' + label +
              '\n         got  ' + JSON.stringify(got) +
              '\n         want ' + JSON.stringify(want));
};

/* WAWebNotificationController's map: key -> notification, the one going up
   still without its banner. */
const controller = entries => ({
  map: new Map(entries.map(([key, creationAt, banner]) =>
    [key, { creationAt, notificationBanner: banner ? {} : undefined }])),
});

/* ----------------------------------------------------- WhatsApp's own test */

const testOptions = { body: 'Click here to complete the notification test', doNotOpenChat: true,
                      dir: 'auto', silent: true };
check('the notification test is not the store\'s', storeCovers(testOptions, null), false);
check('even when the controller cannot be read',
      storeCovers(testOptions, { get map() { throw new Error('renamed'); } }), false);
check('and its key says the same when doNotOpenChat is missing',
      storeCovers({ body: 'x' }, controller([['test-notification:1700000000000', 5, false]])), false);

/* -------------------------------------------- what the store does announce */

check('a message is the store\'s',
      storeCovers({ tag: '201000000000@c.us' }, controller([['msg:false_201000000000@c.us_3EB0', 5, false]])), true);
check('a reaction is the store\'s',
      storeCovers({ tag: 'true_201000000000@c.us_3EB0' },
                  controller([['reaction:true_201000000000@c.us_3EB0-201111111111@c.us', 5, false]])), true);
check('a story mention is the store\'s, though it carries no tag',
      storeCovers({ body: 'Mentioned you privately in a status' },
                  controller([['status-msg:false_status@broadcast_ABC', 5, false]])), true);

/* A call, ringing or over. The store rings for one itself (calling() in
   store.js) and announces it missed (callNow()), so WhatsApp's own copy going
   out as well was every call announced twice. */
check('a call ringing is the store\'s',
      storeCovers({ tag: '3A1B2C3D4E5F', wid: '201000000000@c.us', msgId: '3A1B2C3D4E5F' },
                  controller([['call:201000000000@c.us', 5, false]])), true);
check('a missed call is the store\'s',
      storeCovers({ tag: '3A1B2C3D4E5F' }, controller([['missed_call:201000000000@c.us', 5, false]])), true);
check('and so is a screened one',
      storeCovers({ tag: '3A1B2C3D4E5F' }, controller([['screened_call:3A1B2C3D4E5F', 5, false]])), true);
check('a ringing call with no controller to ask is left to the store by its bare tag',
      storeCovers({ tag: '3A1B2C3D4E5F' }, null), true);
check('a tag that names a kind the store covers is the store\'s',
      storeCovers({ tag: 'call:201000000000@c.us' }, null), true);

/* ------------------------------------------------ what the store never hears */

for (const key of ['vote:true_120363@g.us_ABC', 'comment:false_120363@newsletter_9',
                   'call-accepted-elsewhere:CALL1', 'waiting-room:CALL2', 'voice-chat-wave:CALL3',
                   'call-link-joined:CALL4', 'registration:201000000000@c.us', 'handoff:a|b|c'])
  check('a notification filed as ' + key.split(':')[0] + ' goes out',
        storeCovers({}, controller([[key, 5, false]])), false);

/* ---------------------------------------------------- which one is going up */

check('the newest notification without a banner is the one going up',
      raisingKey(controller([['msg:old', 1, false], ['test-notification:2', 9, false]])),
      'test-notification:2');
check('one that already has its banner is not it, however new',
      raisingKey(controller([['test-notification:1', 1, false], ['msg:shown', 9, true]])),
      'test-notification:1');
check('nothing going up is no key', raisingKey(controller([['msg:shown', 9, true]])), '');
check('and no controller is no key', raisingKey(null), '');

/* --------------------------------------------------- with nothing but a tag */

check('a chat id as the tag is a message', storeCovers({ tag: '120363000000@g.us' }, null), true);
check('a message id as the tag is a message or a reaction',
      storeCovers({ tag: 'false_201000000000@c.us_3EB0' }, null), true);
check('no tag at all is left to the store, as before', storeCovers({}, null), true);
check('a tag with a kind in front is not the store\'s',
      storeCovers({ tag: 'call-accepted-elsewhere:CALL1' }, null), false);
check('nor is a vote\'s', storeCovers({ tag: 'vote:true_120363@g.us_ABC' }, null), false);

console.log(failures ? `\n${failures} failed` : '\nnotification kind checks pass');
process.exit(failures ? 1 : 0);
