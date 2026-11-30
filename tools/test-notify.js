/*
 * One message, one pop-up, on every notification server.
 *
 * gnome-shell ignores expire_timeout, so the client takes each banner down on
 * its own clock and files a silent low-urgency copy in its place. Plasma does
 * honour it: it takes the banner down by itself and keeps it in its history,
 * and the same routine there pulled the message out of the history and raised
 * the copy as a second pop-up twelve seconds later (issue #25). This checks
 * both sides with a stand-in for Electron's Notification and no bus.
 */
'use strict';

const Module = require('module');
const { EventEmitter } = require('node:events');

let failures = 0;
const check = (label, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log('  ok   ' + label); return; }
  failures++;
  console.log('  FAIL ' + label + '\n         got  ' + JSON.stringify(got) +
              '\n         want ' + JSON.stringify(want));
};

/* Every notification raised, and whether it was taken down again. */
const raised = [];
const electron = {
  Notification: class extends EventEmitter {
    static isSupported() { return true; }
    constructor(options) { super(); this.options = options; this.closed = false; raised.push(this); }
    show() {}
    close() { this.closed = true; }
  },
};
const load = Module._load;
let notify;
try {
  Module._load = function (request, ...args) {
    return request === 'electron' ? electron : load.call(this, request, ...args);
  };
  notify = require('../src/notify.js');
} finally {
  Module._load = load;
}
const { Banners, refilesFor, askServer } = notify;
const quiet = console.log;

const after = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  /* ------------------------------------------------------------ who refiles */

  check('gnome-shell needs its banners taken down', refilesFor('gnome-shell'), true);
  check('Plasma does not', refilesFor('Plasma'), false);
  check('nor does any other server that answers', refilesFor('dunst'), false);
  check('before the server answers, a GNOME session is taken for gnome-shell',
        refilesFor(null, 'ubuntu:GNOME'), true);
  check('and a KDE one for a server that takes its own banners down',
        refilesFor(null, 'KDE'), false);

  /* --------------------------------------------------------------- Plasma */

  console.log = () => {};
  let banners = new Banners({ seconds: 1, refiles: true });
  banners.setServer('Plasma');
  console.log = quiet;
  raised.length = 0;
  banners.show({ key: 'Mega', title: 'Mega', body: 'jjj' });
  await after(1150);
  check('on Plasma one message raises one notification', raised.length, 1);
  check('and the client leaves it in the server\'s history', raised[0].closed, false);
  raised[0].emit('close');
  check('expiry sent by Plasma does not ask it to close the history entry', raised[0].closed, false);
  check('an expired notification is removed from the client\'s tracking', banners.keys(), []);

  /* ---------------------------------------------------------- gnome-shell */

  banners = new Banners({ seconds: 1, refiles: false });
  console.log = () => {};
  banners.setServer('gnome-shell');
  console.log = quiet;
  raised.length = 0;
  banners.show({ key: 'Mega', title: 'Mega', body: 'jjj' });
  await after(1150);
  check('on gnome-shell the banner is taken down after its seconds', raised[0].closed, true);
  check('and filed again quietly', raised.length === 2 && [raised[1].options.urgency, raised[1].options.silent],
        ['low', true]);

  /* ------------------------------------------------------- asking the server */

  const bus = name => (cb => cb(null, {
    call: (msg, reply) => reply(null, name ? [name, 'KDE', '6.5', '1.2'] : null),
    close: () => {},
  }));
  check('the server is asked its name',
        await new Promise(resolve => askServer(resolve, bus('Plasma'))), 'Plasma');
  check('no session bus is no answer, not an error',
        await new Promise(resolve => askServer(resolve, cb => cb(new Error('no bus')))), null);
  check('and neither is a server that says nothing',
        await new Promise(resolve => askServer(resolve, bus(null))), null);

  if (failures) { console.log('\n' + failures + ' failed'); process.exit(1); }
  console.log('\nnotifications: all passed');
})();
