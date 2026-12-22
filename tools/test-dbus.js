/*
 * The session bus, read off a socket.
 *
 * A socket hands over bytes, not messages. A chunk ends in the middle of a
 * header as easily as between two messages, and the reader used to throw the
 * half it could not read away: from there on every message was read from the
 * wrong byte, so the tray's menu and the global keys were dead until the
 * client was started again.
 *
 * Nothing here needs a bus. What one client writes is what the other is given,
 * cut wherever the test cuts it.
 */
'use strict';

const assert = require('assert');
const { Bus } = require('../src/dbus.js');

const wire = () => {
  const handlers = {};
  const written = [];
  const bus = new Bus({ on: (type, fn) => { handlers[type] = fn; }, write: bytes => { written.push(bytes); } });
  const heard = [];
  bus.onSignal(msg => heard.push(msg));
  return { bus, heard, give: bytes => handlers.data(bytes), sent: () => Buffer.concat(written.splice(0)) };
};

const speaker = wire();
const messages = [
  { path: '/StatusNotifierItem', interface: 'org.kde.StatusNotifierItem', member: 'NewToolTip' },
  { path: '/MenuBar', interface: 'com.canonical.dbusmenu', member: 'ItemsPropertiesUpdated',
    signature: 'a(ia{sv})a(ias)', body: [[[7, [['label', ['s', 'إظهار واتساب']], ['enabled', ['b', true]]]]], []] },
  { path: '/org/freedesktop/portal/desktop', interface: 'org.freedesktop.portal.GlobalShortcuts', member: 'Activated',
    signature: 'osta{sv}', body: ['/session/1', 'toggle', 12345, []] },
];
const bytes = messages.map(message => { speaker.bus.signal(message); return speaker.sent(); });
const names = heard => heard.map(msg => msg.member);

/* Whole, one at a time and all in one chunk. */
{
  const listener = wire();
  for (const one of bytes) listener.give(one);
  listener.give(Buffer.concat(bytes));
  assert.deepEqual(names(listener.heard), [...messages, ...messages].map(m => m.member));
  assert.deepEqual(listener.heard[1].body, [[[7, [['label', 'إظهار واتساب'], ['enabled', true]]]], []]);
  assert.deepEqual(listener.heard[2].body, ['/session/1', 'toggle', 12345, []]);
}

/* Cut in two at every byte there is, with the three of them in a row. */
{
  const all = Buffer.concat(bytes);
  const lost = [];
  for (let at = 1; at < all.length; at++) {
    const listener = wire();
    listener.give(all.slice(0, at));
    listener.give(all.slice(at));
    if (names(listener.heard).join() !== messages.map(m => m.member).join()) lost.push(at);
  }
  assert.deepEqual(lost, [], 'a chunk may end anywhere');

  const drip = wire();
  for (const byte of all) drip.give(Buffer.from([byte]));
  assert.deepEqual(names(drip.heard), messages.map(m => m.member), 'even after every byte');
}

/* A message this client cannot read -- a file descriptor, which it has no use
   for -- costs that message and not the ones after it. */
{
  speaker.bus.signal({ path: '/a', interface: 'a.b', member: 'Handle', signature: 'u', body: [1] });
  const foreign = speaker.sent();
  const at = foreign.indexOf(Buffer.from([1, 'u'.charCodeAt(0), 0]), 16);
  assert.ok(at > 0);
  foreign[at + 1] = 'h'.charCodeAt(0);
  const listener = wire();
  listener.give(Buffer.concat([bytes[0], foreign, bytes[2]]));
  assert.deepEqual(names(listener.heard), ['NewToolTip', 'Activated']);
}

/* And an answer finds the call it answers. */
{
  const asker = wire();
  let answer = null;
  asker.bus.call({ destination: 'a.b', path: '/a', interface: 'a.b', member: 'Ask' }, (err, body) => { answer = [err, body]; });
  const answering = wire();
  answering.bus.export('/a', { 'a.b': { Ask: (body, reply) => reply('s', ['yes']) } });
  answering.give(asker.sent());
  const reply = answering.sent();
  asker.give(reply.slice(0, 20));
  assert.equal(answer, null);
  asker.give(reply.slice(20));
  assert.deepEqual(answer, [null, ['yes']]);
}

/* A name on the bus is given or not given by a number in the answer; only a
   bus that is broken answers with an error. A second copy of the client asked
   for the media card's name, was told it was taken, and went on as its owner:
   the shell showed the first copy's card and never this one's. */
{
  const ask = code => {
    const asker = wire();
    let told = 'nothing';
    asker.bus.requestName('org.mpris.MediaPlayer2.whatsapp', err => { told = err ? err.message : 'ours'; });
    const daemon = wire();
    daemon.bus.export('/org/freedesktop/DBus', { 'org.freedesktop.DBus': {
      RequestName: ([name, flags], reply) => { assert.equal(flags, 4); reply('u', [code]); } } });
    daemon.give(asker.sent());
    asker.give(daemon.sent());
    return told;
  };
  assert.equal(ask(1), 'ours');
  assert.equal(ask(4), 'ours', 'asked for twice');
  assert.equal(ask(3), 'org.mpris.MediaPlayer2.whatsapp is taken');
}

console.log('dbus checks pass');
