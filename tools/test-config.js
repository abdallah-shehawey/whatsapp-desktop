/*
 * Whether a setting that was changed is still changed after a restart.
 *
 * The config file is written key by key, by hand, in save() -- which is what
 * makes it readable and what makes this test necessary. A key added to DEFAULTS
 * and not added to save() behaves perfectly until the client is closed: the
 * switch moves, the change takes effect, and the next launch has forgotten it.
 * Worse, the forgetting is not even tied to quitting. save() runs whenever the
 * window is resized, so a key read but never written is erased by dragging a
 * corner.
 *
 * So this does not test a list of keys somebody remembered to add here. It
 * walks DEFAULTS, changes every single one to something else, saves, reads the
 * file back from disk with a fresh Config, and insists on getting back what it
 * wrote. A key that is ever added to DEFAULTS and forgotten in save() fails
 * here on the first run.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

/* Its own directory: these tests never touch the config of the client
   installed on the machine running them. */
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-config-'));
process.env.XDG_CONFIG_HOME = sandbox;

const { Config, CONFIG_PATH, CUSTOM_CSS_PATH, settable } = require('../src/config.js');

let failures = 0;
const check = (label, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log('  ok   ' + label); return; }
  failures++;
  console.log('  FAIL ' + label +
              '\n         got  ' + JSON.stringify(got) +
              '\n         want ' + JSON.stringify(want));
};

/* Something different from whatever the default is, and still valid. */
const somethingElse = (key, current) => {
  if (typeof current === 'boolean') return !current;
  if (typeof current === 'number') return key === 'view.zoom' ? 1.25 : 42;
  if (key === 'view.theme') return 'nord';
  if (key === 'behaviour.raise') return 'activate';
  if (key === 'behaviour.spellcheck-languages') return 'en-GB,fr';
  if (key === 'shortcuts.toggle') return 'Super+Alt+K';
  if (key === 'shortcuts.mute-call') return 'Super+Alt+J';
  return current === '' ? 'something' : current;
};

const first = new Config();
const wrote = {};
for (const key of Object.keys(first.values)) {
  wrote[key] = somethingElse(key, first.get(key));
  first.set(key, wrote[key]);
}
first.save();

const keys = Object.keys(wrote);
check('the file is written where the client looks for it', fs.existsSync(CONFIG_PATH), true);

/* The whole point. */
const second = new Config();
const forgotten = keys.filter(k => JSON.stringify(second.get(k)) !== JSON.stringify(wrote[k]));
check(`all ${keys.length} settings survive a restart`,
      forgotten.length ? forgotten : [], []);

/* A file somebody has edited by hand, with a key the client does not know and
   a section that is not one of its own. Neither is a reason to lose the rest. */
fs.writeFileSync(CONFIG_PATH, [
  '[view]', 'theme = oled', 'font-size = 19',
  '[nonsense]', 'what = ever',
  '[behaviour]', 'close-to-tray = false',
  'a line with no equals sign',
  '# a comment', '; another one', '',
].join('\n'));
const edited = new Config();
check('a hand-edited file is read', [edited.get('view.theme'), edited.get('view.font-size')], ['oled', 19]);
check('a section the client does not know does not stop the one after it',
      edited.get('behaviour.close-to-tray'), false);
check('and a key that was not in the file keeps its default',
      edited.get('notifications.enabled'), true);

/* Types, because the file is text and everything in it arrives as a string. */
fs.writeFileSync(CONFIG_PATH, ['[view]', 'font-size = not-a-number', 'force-font = yes',
                               '[lock]', 'timeout = 5'].join('\n'));
const typed = new Config();
check('a number that is not a number falls back rather than poisoning the page',
      typed.get('view.font-size'), 16);
check('yes is true, the way an INI file means it', typed.get('view.force-font'), true);
check('and a number that is one is a number', typed.get('lock.timeout'), 5);

/* "delete one to get the default back", the file says at its top, and clearing
   the value is the other way somebody does that. */
fs.writeFileSync(CONFIG_PATH, ['[view]', 'font-size =', 'zoom=', 'font =', '[lock]', 'timeout =   ',
                               '[behaviour]', 'close-to-tray =', '[shortcuts]', 'toggle ='].join('\n'));
const cleared = new Config();
check('a number with its value cleared is the default, not nothing',
      [cleared.get('view.font-size'), cleared.get('view.zoom'), cleared.get('lock.timeout')], [16, 1, 15]);
check('and so is a switch', cleared.get('behaviour.close-to-tray'), true);
check('while a text that is empty is empty: a shortcut left alone, a font left to the desktop',
      [cleared.get('shortcuts.toggle'), cleared.get('view.font')], ['', '']);
fs.writeFileSync(CONFIG_PATH, ['[lock]', 'timeout = 0'].join('\n'));
check('and a nought that was written is a nought', new Config().get('lock.timeout'), 0);

/* Saved by renaming a whole new file over the old one, now that it is written
   while the client runs. A config kept in a dotfiles repo is a symlink, and
   the rename goes to the file it points at, not over the link. */
{
  const kept = path.join(sandbox, 'dotfiles.conf');
  fs.renameSync(CONFIG_PATH, kept);
  fs.chmodSync(kept, 0o600);
  fs.symlinkSync(kept, CONFIG_PATH);
  const linked = new Config();
  linked.set('window.width', 777);
  linked.save();
  check('a symlinked config is still a symlink after a save',
        fs.lstatSync(CONFIG_PATH).isSymbolicLink(), true);
  check('and the file it points at has the save, and its own mode',
        [new Config().get('window.width'), fs.statSync(kept).mode & 0o777], [777, 0o600]);
  check('and nothing is left beside it',
        fs.readdirSync(sandbox).filter(name => name.endsWith('.tmp')), []);
  fs.rmSync(CONFIG_PATH);
  fs.renameSync(kept, CONFIG_PATH);
}

/* The client runs all day, and writes the file whenever its window changes: so
   a key changed in the file with an editor was gone again by the next start. */
{
  const byHand = change => fs.writeFileSync(CONFIG_PATH, change(fs.readFileSync(CONFIG_PATH, 'utf8')));
  const starts = (...wanted) => { const next = new Config(); return wanted.map(key => next.get(key)); };
  fs.rmSync(CONFIG_PATH);
  const running = new Config();
  const resized = width => { running.set('window.width', width); running.save(); };
  resized(900);

  byHand(text => text.replace('toggle = Super+Alt+W', 'toggle = Super+Alt+Q').replace(/^font-size = .*$/m, 'font-size = 21'));
  resized(910);
  check('a key changed by hand while the client runs is there at the next start, next to what the client wrote',
        starts('shortcuts.toggle', 'view.font-size', 'window.width'), ['Super+Alt+Q', 21, 910]);
  check('and the client goes on with what it started with', running.get('shortcuts.toggle'), 'Super+Alt+W');
  resized(920);
  check('however often it writes the file after that', starts('shortcuts.toggle', 'view.font-size'), ['Super+Alt+Q', 21]);

  byHand(text => text.replace('toggle = Super+Alt+Q', 'toggle = Super+Alt+N').replace(/^font-size = .*\n/m, ''));
  resized(930);
  check('changed again, it is the later one, and a line taken out is the default',
        starts('shortcuts.toggle', 'view.font-size'), ['Super+Alt+N', 16]);

  byHand(text => text.replace(/^zoom = .*$/m, 'zoom = 1.5').replace(/^theme = .*$/m, 'theme = nord'));
  running.set('view.zoom', 1.2);
  running.save();
  check('the same thing changed in the client since is the client\'s', starts('view.zoom', 'view.theme'), [1.2, 'nord']);
  running.set('view.theme', 'light');
  running.save();
  check('then or later', starts('view.zoom', 'view.theme'), [1.2, 'light']);

  running.set('lock.enabled', true);
  running.save();
  byHand(text => text.replace(/(\[lock\][^[]*?enabled = )true/, '$1false'));
  resized(940);
  check('whether there is a passcode is the client\'s to write', starts('lock.enabled'), [true]);

  byHand(() => '');
  resized(950);
  check('an empty file is one on its way, and takes nothing with it',
        starts('shortcuts.toggle', 'view.theme', 'window.width'), ['Super+Alt+N', 'light', 950]);
  fs.rmSync(CONFIG_PATH);
  resized(960);
  check('and neither does one that is gone', starts('shortcuts.toggle', 'view.theme'), ['Super+Alt+N', 'light']);

  fs.rmSync(CONFIG_PATH);
  const first = new Config();
  fs.writeFileSync(CONFIG_PATH, '[behaviour]\nclose-to-tray = no\n');
  first.set('window.width', 970);
  first.save();
  check('a file written by hand while there was none is kept too',
        starts('behaviour.close-to-tray', 'window.width'), [false, 970]);
}

/* What the settings bridge may write. Every value the Settings and Fonts
   windows send is the type of the key's default -- a switch is a boolean, a
   zoom or a size a number, a family or a language list a string -- and
   nothing else is a setting at all. */
{
  const sent = [
    ['notifications.enabled', false], ['view.zoom', 1.2], ['fonts.latin-size', 110],
    ['fonts.arabic-family', 'Noto Naskh Arabic'], ['behaviour.spellcheck-languages', 'en-US,ar'],
    ['system.force-x11', true], ['privacy.stealth', true], ['view.custom-css', true],
  ];
  check('everything the client\'s own windows send is accepted',
        sent.filter(([key, value]) => !settable(key, value)), []);
  check('a key the client does not know is refused', settable('nonsense.key', true), false);
  check('so is one off Object.prototype', settable('constructor', true), false);
  check('a value of the wrong type is refused',
        [settable('notifications.enabled', 'false'), settable('view.zoom', '1.5'),
         settable('fonts.latin-family', 12)], [false, false, false]);
  check('a number that is no number is refused',
        [settable('view.zoom', NaN), settable('fonts.latin-size', Infinity)], [false, false]);
  /* save() writes "key = value" per line, so this would have been a second
     line of the file -- a [lock] section of its own, read back on the next
     start as if somebody had written it. */
  check('a string with a line break in it is refused',
        settable('fonts.latin-family', 'Sans\n[lock]\nenabled = false'), false);
  check('and the lock\'s own switch is not a setting the bridge may change',
        [settable('lock.enabled', false), settable('lock.enabled', true)], [false, false]);
  check('while its timeout still is', settable('lock.timeout', 5), true);
}

/* The stylesheet lives beside the config file, not somewhere else. */
check('custom.css is in the config directory',
      path.dirname(CUSTOM_CSS_PATH), path.dirname(CONFIG_PATH));

fs.rmSync(sandbox, { recursive: true, force: true });

console.log(failures ? `\n${failures} config check(s) failed` : '\nconfig checks pass');
process.exit(failures ? 1 : 0);
