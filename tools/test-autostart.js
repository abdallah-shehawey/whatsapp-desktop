/*
 * Start at login, for each way there is to have this client.
 *
 * The switch writes a desktop entry, and the entry has to name something the
 * session can run. It named the packages' command for everybody, which an
 * AppImage has nowhere outside its own image: the switch stood on, and the
 * login started nothing.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

/* Its own directory: never the login of the machine running this. And never
   what is installed on it: a package has an entry of its own under /etc/xdg,
   which is read as well, and with one there the switch was never off. */
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-autostart-'));
process.env.XDG_CONFIG_HOME = path.join(sandbox, 'config');
for (const name of ['existsSync', 'readFileSync']) {
  const real = fs[name];
  fs[name] = (file, ...rest) =>
    real(String(file).startsWith('/etc/xdg/') ? path.join(sandbox, String(file)) : file, ...rest);
}
const mount = path.join(sandbox, '.mount_WhatsA');
const bundled = path.join(mount, 'usr/lib/whatsapp-desktop/whatsapp-desktop');
const touch = file => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '', { mode: 0o755 });
  return file;
};

const autostart = require('../src/autostart.js');
const FILE = autostart.USER_DESKTOP_PATH;
const check = (label, run) => { run(); console.log('  ok   ' + label); };
const exec = () => /^Exec=(.*)$/m.exec(fs.readFileSync(FILE, 'utf8'))[1];

/* This process, as if it had been started from `image` -- or from a package. */
const node = { execPath: process.execPath, path: process.env.PATH };
const startedFrom = image => {
  delete process.env.APPIMAGE;
  delete process.env.APPDIR;
  process.execPath = image ? bundled : node.execPath;
  process.env.PATH = image ? path.join(mount, 'usr/bin') + path.delimiter + path.join(sandbox, 'bin') : node.path;
  if (image) Object.assign(process.env, { APPIMAGE: image, APPDIR: mount });
};

const home = path.join(sandbox, 'home');
const old = touch(path.join(home, 'WhatsApp-Desktop-1.10.33-x86_64.AppImage'));
touch(bundled);
touch(path.join(mount, 'usr/bin/whatsapp-desktop'));

check('a package is started by its launcher, where it is installed', () => {
  const lib = path.join(sandbox, 'usr/lib/whatsapp-desktop/whatsapp-desktop');
  assert.equal(autostart.command({}, lib), 'whatsapp-desktop');
  const launcher = touch(path.join(sandbox, 'usr/bin/whatsapp-desktop'));
  assert.equal(autostart.command({}, lib), launcher);
});
check('an AppImage by the image, not by a launcher that is gone with its mount', () => {
  assert.equal(autostart.command({ APPIMAGE: old, APPDIR: mount }, bundled), old);
});
check('and an app started from a terminal in some other AppImage is not that one', () => {
  assert.equal(autostart.command({ APPIMAGE: '/home/user/Editor.AppImage', APPDIR: '/tmp/.mount_Editor' },
                                 path.join(sandbox, 'elsewhere/lib/app/app')), 'whatsapp-desktop');
});

check('the switch writes it, hidden, and is read back as on', () => {
  startedFrom(old);
  assert.equal(autostart.isEnabled(), false);
  assert.equal(autostart.setEnabled(true), true);
  assert.equal(exec(), `${old} --hidden`);
  assert.equal(autostart.isEnabled(), true);
});
check('and off again', () => {
  assert.equal(autostart.setEnabled(false), true);
  assert.equal(autostart.isEnabled(), false);
  autostart.setEnabled(true);
});

check('a path with something in it a launcher would read is quoted', () => {
  assert.equal(autostart.quoted('/usr/bin/whatsapp-desktop'), '/usr/bin/whatsapp-desktop');
  assert.equal(autostart.quoted('/home/u/My Apps/W.AppImage'), '"/home/u/My Apps/W.AppImage"');
  assert.equal(autostart.quoted('/home/u/100%/W.AppImage'), '/home/u/100%%/W.AppImage');
  assert.equal(autostart.quoted('/home/u/$a/W.AppImage'), '"/home/u/\\\\$a/W.AppImage"');
  for (const program of ['whatsapp-desktop', '/home/u/My Apps/W.AppImage', '/a b/$c`d"e\\f%g/w', "/it's/w"])
    assert.equal(autostart.programOf(`[Desktop Entry]\nExec=${autostart.quoted(program)} --hidden\n`), program);
});

check('the next version is another file: the entry follows once the old one is gone', () => {
  const next = touch(path.join(home, 'My Apps', 'WhatsApp-Desktop-1.10.34-x86_64.AppImage'));
  startedFrom(next);
  assert.equal(autostart.refresh(), false, 'the image it names is still there');
  assert.equal(exec(), `${old} --hidden`);
  fs.rmSync(old);
  assert.equal(autostart.refresh(), true);
  assert.equal(exec(), `"${next}" --hidden`);
  assert.equal(autostart.refresh(), false, 'and once is enough');
});
check('so does the entry that named a command nothing installed', () => {
  fs.writeFileSync(FILE, '[Desktop Entry]\nExec=whatsapp-desktop --hidden\nHidden=false\n');
  assert.equal(autostart.refresh(), true, 'the one in the image\'s own bin is no command of the session\'s');
  assert.match(exec(), /1\.10\.34/);
});
check('but not one that starts an installed copy', () => {
  touch(path.join(sandbox, 'bin/whatsapp-desktop'));
  fs.writeFileSync(FILE, '[Desktop Entry]\nExec=whatsapp-desktop --hidden\nHidden=false\n');
  assert.equal(autostart.refresh(), false);
  assert.equal(exec(), 'whatsapp-desktop --hidden');
});
check('nor one that is switched off, and nothing is written where there was nothing', () => {
  fs.writeFileSync(FILE, '[Desktop Entry]\nExec=/gone/W.AppImage --hidden\nX-GNOME-Autostart-enabled=false\n');
  assert.equal(autostart.refresh(), false);
  fs.rmSync(FILE);
  assert.equal(autostart.refresh(), false);
  assert.equal(fs.existsSync(FILE), false);
});
check('and a package never touches an entry', () => {
  startedFrom('');
  fs.writeFileSync(FILE, '[Desktop Entry]\nExec=/gone/W.AppImage --hidden\n');
  assert.equal(autostart.refresh(), false);
});

check('a package\'s own entry counts as on, and the switch covers it and uncovers it', () => {
  fs.rmSync(FILE);
  const system = touch(path.join(sandbox, 'etc/xdg/autostart', path.basename(FILE)));
  fs.writeFileSync(system, '[Desktop Entry]\nExec=/usr/bin/whatsapp-desktop --hidden\n');
  assert.equal(autostart.isEnabled(), true);
  assert.equal(autostart.setEnabled(false), true);
  assert.match(fs.readFileSync(FILE, 'utf8'), /^Hidden=true$/m, 'taken away, the package\'s would be back');
  assert.equal(autostart.isEnabled(), false);
  assert.equal(autostart.setEnabled(true), true);
  assert.equal(autostart.isEnabled(), true);
});

fs.rmSync(sandbox, { recursive: true, force: true });
console.log('\nautostart checks pass');
