/*
 * Autostart management for Linux desktops.
 *
 * Reads and writes ~/.config/autostart/<application id>.desktop
 * while respecting any system-wide entry in /etc/xdg/autostart/.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const brand = require('./brand.js');
const { imageOf } = require('./relaunch.js');

const APP_ID = brand.id;
const USER_AUTOSTART_DIR = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart');
const USER_DESKTOP_PATH = path.join(USER_AUTOSTART_DIR, `${APP_ID}.desktop`);
const SYS_DESKTOP_PATH = path.join('/etc', 'xdg', 'autostart', `${APP_ID}.desktop`);

/* The entry as it stands, the owner's own before the system's, or null where
   there is none. */
const entry = () => {
  for (const file of [USER_DESKTOP_PATH, SYS_DESKTOP_PATH]) {
    if (!fs.existsSync(file)) continue;
    try { return fs.readFileSync(file, 'utf8'); } catch (e) { return null; }
  }
  return null;
};

const isEnabled = () => {
  const content = entry();
  return content !== null && !/Hidden\s*=\s*true/i.test(content) &&
    !/X-GNOME-Autostart-enabled\s*=\s*false/i.test(content);
};

/*
 * What a login has to run to start this copy.
 *
 * An AppImage is a file wherever its owner keeps it, and its launcher is inside
 * the image: nothing outside knows the command's name, so an entry that named
 * it started nothing, with the switch in Settings on. It names the image. Every
 * other copy has its launcher in the bin beside its lib, and is named by where
 * that is, as the packages' own entry names it. One started some other way --
 * npm's, a checkout -- is left to the command's name.
 */
const command = (env = process.env, executable = process.execPath) => {
  const image = imageOf(env, executable);
  if (image) return image;
  const launcher = path.resolve(path.dirname(executable), '..', '..', 'bin', brand.bin);
  return fs.existsSync(launcher) ? launcher : brand.bin;
};

/* A program on an Exec line, quoted as the Desktop Entry Specification asks:
   in double quotes if there is anything in it a launcher would read as more
   than a character, with its own quotes, backticks, dollars and backslashes
   escaped; every backslash doubled again, for the file; and a per cent sign
   doubled, or it is a field code. */
const quoted = program => {
  const one = /[\s"'\\><~|&;$*?#()`]/.test(program)
    ? `"${program.replace(/["`$\\]/g, '\\$&')}"`.replace(/\\/g, '\\\\') : program;
  return one.replace(/%/g, '%%');
};

/* And read back off one. */
const programOf = content => {
  const line = /^Exec\s*=\s*(.*)$/m.exec(content);
  if (!line) return '';
  const text = line[1].replace(/%%/g, '%').replace(/\\\\/g, '\\');
  const inQuotes = /^"((?:[^"\\]|\\.)*)"/.exec(text);
  return inQuotes ? inQuotes[1].replace(/\\(.)/g, '$1') : text.split(/\s/)[0];
};

const setEnabled = enable => {
  try {
    fs.mkdirSync(USER_AUTOSTART_DIR, { recursive: true, mode: 0o700 });
  } catch (e) {}

  if (enable) {
    const desktopEntry = [
      '[Desktop Entry]',
      'Type=Application',
      `Name=${brand.name}`,
      `Comment=Start ${brand.name} in the background at login`,
      `Exec=${quoted(command())} --hidden`,
      `Icon=${APP_ID}`,
      'Terminal=false',
      'NoDisplay=true',
      'X-GNOME-Autostart-enabled=true',
      'X-GNOME-Autostart-Delay=5',
      'Hidden=false',
      '',
    ].join('\n');
    try {
      fs.writeFileSync(USER_DESKTOP_PATH, desktopEntry, { mode: 0o644 });
      return true;
    } catch (e) {
      console.warn('autostart: could not write %s: %s', USER_DESKTOP_PATH, e.message);
      return false;
    }
  } else {
    if (fs.existsSync(SYS_DESKTOP_PATH)) {
      const maskEntry = [
        '[Desktop Entry]',
        'Type=Application',
        `Name=${brand.name}`,
        'Hidden=true',
        'X-GNOME-Autostart-enabled=false',
        '',
      ].join('\n');
      try {
        fs.writeFileSync(USER_DESKTOP_PATH, maskEntry, { mode: 0o644 });
        return true;
      } catch (e) {
        console.warn('autostart: could not mask %s: %s', USER_DESKTOP_PATH, e.message);
        return false;
      }
    } else {
      try {
        if (fs.existsSync(USER_DESKTOP_PATH)) {
          fs.unlinkSync(USER_DESKTOP_PATH);
        }
        return true;
      } catch (e) {
        return false;
      }
    }
  }
};

/*
 * An entry that is on and leads nowhere, written again for this AppImage.
 *
 * An image has its version in its name, so the next one is another file, and
 * the entry that named the last one starts nothing once that is deleted -- nor
 * does one that names a command only a package installs, which is what every
 * entry said before. Asked as the client starts. Only of an AppImage, and only
 * where the program is not there: an entry that starts an installed copy is
 * that copy's.
 */
const refresh = () => {
  const { env, execPath } = process;
  if (!imageOf(env, execPath) || !isEnabled()) return false;
  const program = programOf(entry());
  if (!program) return false;
  const inside = path.resolve(env.APPDIR) + path.sep;
  const places = program.includes('/') ? [program]
    : (env.PATH || '').split(path.delimiter).filter(Boolean).map(dir => path.join(dir, program));
  if (places.some(place => !path.resolve(place).startsWith(inside) && fs.existsSync(place))) return false;
  return setEnabled(true);
};

module.exports = { isEnabled, setEnabled, refresh, command, quoted, programOf, USER_DESKTOP_PATH };
