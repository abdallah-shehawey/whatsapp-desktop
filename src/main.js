/*
 * whatsapp-desktop -- WhatsApp Web in a window of its own.
 *
 * It loads web.whatsapp.com, so it is the same client WhatsApp serves to a
 * browser: no reverse-engineered protocol and nothing that puts an account at
 * risk. What the browser will not do is live in the tray, keep the desktop's
 * font, and raise a banner per message that GNOME cannot swallow -- and that is
 * the whole of what this adds.
 */
'use strict';

const { app, BrowserWindow, View, WebContentsView, Menu, dialog, clipboard, session, shell, nativeTheme, systemPreferences, ipcMain, globalShortcut, powerMonitor, screen: electronScreen, desktopCapturer, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const { Config, CUSTOM_CSS_PATH, DEFAULTS, settable } = require('./config.js');
const desktop = require('./desktop.js');
const style = require('./style.js');
const { TrayIcon } = require('./tray.js');
const { createTranslator, pickLocale, supportedLanguage, reactionWords, markWords } = require('./i18n');
const { Banners, askServer: askNotificationServer, sweepAvatars } = require('./notify.js');
const bidi = require('./bidi.js');
const { kindOf, pushName, readBody, mediaFromWords } = require('./wording.js');
const { SEP } = require('./page/inject.js');
const debug = require('./debug.js');
const sound = require('./sound.js');
const fonts = require('./fonts.js');
const autostart = require('./autostart.js');
const links = require('./links.js');
const updates = require('./update.js');
const { MprisService } = require('./mpris.js');
const privacy = require('./privacy.js');
const themes = require('./themes.js');
const connectionPage = require('./connection.js');
const restart = require('./relaunch.js');
const { LockManager } = require('./lock.js');
const x11 = require('./x11.js');
const unmaximise = require('./unmaximise.js');
const curtains = require('./curtain.js');
const { shortcutKey } = require('./keys.js');
const portal = require('./portal-keys.js');
const { Accounts, MAIN, partitionOf, words: accountWords, tagged: accountTag,
        untagged: accountUntag } = require('./accounts.js');
const { WhatsNew, words: whatsNewWords } = require('./whats-new.js');
/* Version, licence and author, read from the one file that already says them. */
const manifest = require('../package.json');

/* Which name and application id this copy carries: see src/brand.js. */
const brand = require('./brand.js');
const APP_ID = brand.id;
const WHATSAPP_URL = 'https://web.whatsapp.com/';
const TITLE = brand.name;

/* The backlog that syncs in over the first half-minute of a launch rewrites the
   whole chat list, and every row it touches has the shape of an arrival. The
   page-side freshness test catches most of it; this catches the rest. */
const STARTUP_GRACE_MS = 30000;
/* How long after the watcher has spoken the document title stays quiet. The
   title counts unread CHATS and fires on its own clock, so without this the two
   paths announce one message twice. */
const TITLE_FALLBACK_MS = 2000;

/* When the client first asks whether it is out of date, and how often after
   that. A day is more than often enough for something that only ever changes a
   word in a menu, and the first one waits for the client to have finished
   starting. */
const UPDATE_FIRST_MS = 45 * 1000;
const UPDATE_EVERY_MS = 24 * 60 * 60 * 1000;
/* How long an answer stands before the About window asks again. Long enough
   that opening the window twice does not spend two requests, short enough that
   what it shows was true this session. */
const UPDATE_FRESH_MS = 10 * 60 * 1000;
/* How long a notification is safe from being withdrawn as "already read". The
   unread pill is drawn a beat after the row moves, so a banner raised in that
   gap would otherwise be taken down by the very next report. */
const ARRIVAL_SETTLE_MS = 4000;

const hidden = process.argv.includes('--hidden');
const config = new Config();
const relaunch = options => {
  debug.trace('relaunch: executable=%s image=%s appdir=%s', process.execPath,
              process.env.APPIMAGE, process.env.APPDIR);
  restart.relaunch(app, options);
};

if (process.argv.includes('--version') || process.argv.includes('-v')) {
  const pkg = require('../package.json');
  console.log(`whatsapp-desktop ${pkg.version}`);
  app.exit(0);
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(`Usage: whatsapp-desktop [options]

Options:
  --hidden        Start minimized to the system tray
  -v, --version   Show version number
  -h, --help      Show this help message
`);
  app.exit(0);
}

/* ------------------------------------------------------------------ paths */

/* The state directory keeps the project's own name rather than the product's.
   ~/.local/share/whatsapp belongs to the GTK client this one replaces, and a
   signed-in WebKit session and a signed-in Chromium session have no business
   sharing a directory -- least of all one the user might reinstall the other
   client into. */
const dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
app.setPath('userData', path.join(dataHome, 'whatsapp-desktop'));
app.setName(TITLE);
process.title = TITLE;

/* ------------------------------------------------------------ single copy */

/*
 * Asked for as soon as there is a profile to ask about -- the lock lives in it
 * -- and before anything below that can relaunch.
 *
 * A link followed from a browser arrives as a second copy of this program,
 * started by xdg-open with the URL on its command line, and the only thing
 * that copy has to do is reach this lock and hand its argv to the copy already
 * running. It used to reach it last. On a Wayland session with
 * system.force-x11 on, a second copy started under Wayland, read the config,
 * relaunched itself under X11 -- a whole second Electron start -- and only
 * that one found the lock. Two cold starts before the running window even
 * heard there was a link, with nothing on screen for any of it, which is half
 * of "the chat took a while with no indication". Now the first copy finds the
 * lock and leaves.
 *
 * A copy that does hold it and is about to relaunch -- for the fonts or for
 * X11 below -- lets it go first, so that the copy it starts can take it.
 */
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
  return;
}

/* Notifications carry the application's desktop file: without it GNOME files
   every banner under "Electron" and draws Electron's icon on it. */
if (process.platform === 'linux') app.setDesktopName(APP_ID + '.desktop');

const iconFile = (size, name) =>
  path.join(__dirname, '..', 'data', 'icons', String(size), name);
const appIcon = iconFile(256, `apps/${APP_ID}.png`);

/* ----------------------------------------------------------------- fonts */

/* The desktop's font is imposed through fontconfig rather than through a user
   stylesheet, because a stylesheet that matches every element is paid for on
   every scroll -- measured at 212ms of blocked main thread against 82ms for the
   same scroll without it.
 *
 * The catch is when. FONTCONFIG_FILE has to be in the environment the process
 * was executed with: fontconfig is read once, early, and setting the variable
 * from here reaches children but not this process -- measured, the running
 * client had no FONTCONFIG_FILE in /proc/self/environ at all and drew the page
 * in Roboto while `fc-match` against the very same config answered PoetsenOne.
 *
 * So the launcher exports it, and this is the belt to that pair of braces: when
 * the variable did not arrive, the config is written and the client restarts
 * itself once into an environment that has it. Guarded by an argument, because
 * a relaunch loop is a worse bug than the wrong font. */
const INHERITED_FONTCONFIG = process.env.FONTCONFIG_FILE;

/*
 * What the owner asked for, per script, straight out of the config.
 *
 * `fonts.<script>-inherit` is the switch at the head of each of the two groups
 * in Settings, and while one is on this answers for that script what the client
 * has always answered: the desktop's own family, at its own size, in its own
 * weight. The keys under it are read only once it has been turned off -- so a
 * config with a family in it and the switch still on draws in the desktop font,
 * and turning that switch off again brings the choice back without anything
 * having to be picked a second time.
 *
 * They are two switches rather than one because they are two questions. An
 * Arabic face of one's own is the common want here, and it has no business
 * dragging a Latin choice along with it.
 */
const fontPrefs = () => {
  const desktopFamily = config.get('view.font') || desktop.interfaceFont();
  const script = name => (config.get(`fonts.${name}-inherit`) ? null : {
    family: config.get(`fonts.${name}-family`) || '',
    size: Number(config.get(`fonts.${name}-size`)) || 100,
    bold: !!config.get(`fonts.${name}-bold`),
    italic: !!config.get(`fonts.${name}-italic`),
  });
  const latin = script('latin');
  const arabic = script('arabic');
  return {
    /* Both of them left alone, which is the state a client ships in and the
       one the stylesheet has to come out of unchanged. */
    inherit: !latin && !arabic,
    latin: latin ? { ...latin, family: latin.family || desktopFamily } : { family: desktopFamily },
    arabic,
  };
};

/* The same thing with the faces resolved -- which family, and which FILE of it,
   for upright text and for italic. See src/fonts.js: "bold Arabic" is a
   different file, not a declaration. */
const chosenFonts = () => fonts.resolve(fontPrefs());

/* The one family for the client's own windows, which are English and have no
   second script to think about. */
const uiFont = () => fontPrefs().latin.family;

/* Off only when the desktop font is being inherited AND the page is not being
   forced into it: a font chosen by hand is a font that was asked for, and it
   would be an odd switch that then declined to apply it. */
const forcingFont = () => !!config.get('view.force-font') ||
  !config.get('fonts.latin-inherit') || !config.get('fonts.arabic-inherit');

const configureFonts = () => {
  if (!forcingFont()) return { file: null, changed: false };
  return fonts.configure(chosenFonts(), app.getPath('userData'));
};

const fontConfigFile = configureFonts().file;
if (fontConfigFile) {
  process.env.FONTCONFIG_FILE = fontConfigFile;
  if (INHERITED_FONTCONFIG !== fontConfigFile && !process.argv.includes('--font-retry')) {
    console.log('restarting once so Chromium reads %s', fontConfigFile);
    app.releaseSingleInstanceLock();
    relaunch({ args: process.argv.slice(1).concat('--font-retry') });
    app.exit(0);
  }
}

/* -------------------------------------------------------------- switches */

/* Electron selects its display backend before loading this file and records
   the result in ozone-platform. Read that choice, not the session environment:
   a Wayland session can still be running this window through XWayland. */
const chromiumFeatures = ['MemoryPurgeOnFreezeLimit', 'WebRTCPipeWireCapturer'];
const ozonePlatform = app.commandLine.getSwitchValue('ozone-platform');
/* process.argv retains the user's arguments, whereas commandLine also has
   Electron's automatically selected backend. An explicit launch option wins
   over the saved preference. */
const explicitOzonePlatform = process.argv.some(arg => arg.startsWith('--ozone-platform='));
const forceX11 = explicitOzonePlatform ? ozonePlatform === 'x11' :
                 config.get('system.force-x11') === true;
const onWayland = ozonePlatform === 'wayland';
const onGnome = (process.env.XDG_CURRENT_DESKTOP || '').split(':').includes('GNOME');
if (forceX11 && ozonePlatform !== 'x11') {
  /* Let go of at once rather than at the relaunch: the wait for XSettings
     below can take seconds at login, and a link followed in those seconds
     must find the lock free and start the client itself, rather than be
     handed to a copy that is on its way out and has nowhere to put it. */
  app.releaseSingleInstanceLock();
  /* Appending a switch here is too late: the browser would keep Wayland while
     its child processes were told X11. Pass it to a fresh process instead. The
     new process sees the explicit flag and cannot enter this branch again. */
  const switchToX11 = () => {
    console.log('restarting once to apply system.force-x11');
    relaunch({ args: process.argv.slice(1).concat('--ozone-platform=x11') });
    app.exit(0);
  };
  /* GNOME starts XSettings on demand alongside XWayland. Electron 44 reads
     GTK settings early and sticks with Adwaita if the cursor theme is still
     unset. Give GNOME a bounded wait before the replacement process starts. */
  if (onWayland && process.env.DISPLAY && onGnome) {
    x11.waitForXSettings().then(ready => {
      if (!ready) console.log('GNOME published no XSettings in time; the cursor theme may fall back to Adwaita');
      switchToX11();
    }, error => {
      console.log('could not wait for GNOME XSettings: %s', error.message);
      switchToX11();
    });
  } else {
    switchToX11();
  }
  return;
}
if (onWayland) {
  chromiumFeatures.push('WaylandWindowDecorations');
}
/* Said out loud, because the difference is one a user reports as "it looks
   blurry" or "it scrolls in steps" and never as "it is on XWayland". The
   reason is said too, so that "x11" on a Wayland session does not look like
   the detection having failed. */
console.log('display server: %s%s', onWayland ? 'wayland, natively' : 'x11',
            forceX11 ? ' (asked for)' : '');
/* WhatsApp Web is one page that stays open for days. Letting Chromium hand
   memory back when it is not being looked at is worth more here than the
   milliseconds it costs to fault it in again. Electron accepts one
   `enable-features` switch, so keep all requested features in one value instead
   of allowing a later append to replace an earlier one. */
app.commandLine.appendSwitch('enable-features', chromiumFeatures.join(','));

/* Scrolling.
 *
 * A browser scrolls a long chat smoothly because its compositor does the work
 * on the GPU. Chromium decides that per driver, from a blocklist that is years
 * out of date on Linux, and when it decides against it every scroll is a
 * software raster of the whole viewport -- which is exactly the "it lags, the
 * browser does not" report. The blocklist is overridden and rasterisation is
 * asked for explicitly.
 *
 * Smooth scrolling itself is a separate thing: it is what turns a wheel notch
 * into an animation instead of a jump, and Chrome ships it on by default while
 * a bare Electron does not. */
/* And the other escape hatch: a driver where overriding the blocklist is how
   the window comes up blank or the whole session locks. Off, Chromium draws in
   software -- slower, and the scrolling this went to trouble over is gone, but
   a client that starts beats one that does not. */
if (config.get('system.hardware-acceleration') === false) {
  app.disableHardwareAcceleration();
  console.log('graphics: drawing in software, as asked');
} else {
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
  app.commandLine.appendSwitch('enable-gpu-rasterization');
  app.commandLine.appendSwitch('enable-smooth-scrolling');
}
/* WebGPU on Linux/Wayland has a broken CreateExternalTexture pipeline for video
   streams, which causes WhatsApp call cameras to render black 1280x720 frames.
   Disabling WebGPU forces WhatsApp to use its reliable WebGL/direct pipeline. */
/* The client exports its own MPRIS player. Chromium's hardware media key
   handling exports a second one for the same audio, so GNOME draws two cards
   for every voice note. Keep the client's player as the single owner of the
   desktop controls. Audio playback and the page's Media Session API still work.
   Keep both disabled features in one switch: a later append replaces it. */
app.commandLine.appendSwitch('disable-features', 'WebGPU,HardwareMediaKeyHandling');
app.commandLine.appendSwitch('disable-webgpu');

/* ----------------------------------------------------------------- state */

let win = null;
let settingsWin = null;
/* The fonts have a window of their own -- see openFonts. */
let fontsWin = null;
let aboutWin = null;
let tray = null;
let banners = null;
/* The desktop's media card, while there is a bus to put it on -- see
   src/mpris.js. Null on a session without one, and the client carries on. */
let mpris = null;
/* Whether the conversation is blurred, and what makes it so -- see
   src/privacy.js. Built once, because the manual switch it holds is the one
   Ctrl+Alt+P toggles and it has to survive the page reloading. */
const shield = new privacy.PrivacyManager(config);
/* The passcode, if one has been set -- see src/lock.js. Built before the window
   so `isLocked` can be asked at startup, which is when a client that was locked
   when it was last quit comes back locked. */
const lock = new LockManager(config);
/* What covers the window while it is locked -- see openLock. */
let lockView = null;
let quitting = false;
let badgeShown = -1;
/* The font stack the page says it wants, which is what gets aliased to the
   desktop font. Empty until the page reports it, a moment after each load. It
   is WhatsApp's stack, so every account's page asks for the same one. */
let pageFontStack = '';

/* ------------------------------------------------------------- the pages */

/*
 * One WhatsApp per account, and everything this file knows about each of them.
 *
 * The first account's page is the window's own webContents, exactly as it was
 * before there could be a second: nothing about a client with one account has
 * moved. Every other account is a WebContentsView laid over it, the full size
 * of the window, in a session of its own (see src/accounts.js). Only the page
 * of the account on screen is visible; the rest keep running underneath --
 * WhatsApp connected, the store listening, banners raised -- which is what
 * lets a message to the account that is not on screen still announce itself,
 * and a click on that banner bring its account forward.
 *
 * What used to be one set of globals for the one page is now one of these per
 * page. Read the comments on each field as they were written for the globals.
 */
const accounts = new Accounts(path.join(app.getPath('userData'), 'accounts.json'));
const whatsNew = new WhatsNew(path.join(app.getPath('userData'), 'whats-new.json'));
const pages = new Map();                // account id -> its page
/* The page on screen, whose account is the active one. */
let shown = null;
/* The page that last said it was playing something, which is where the media
   keys go. */
let mediaPage = null;

const makePage = (account, contents, view) => ({
  id: account,
  contents,
  /* The WebContentsView of an account other than the first, or null for the
     window's own page. */
  view,
  /* What loads into it: the window for the first account, the view's own
     webContents for the rest -- connection.js and the fallbacks below only
     ever ask it for loadURL and loadFile. */
  host: view ? {
    webContents: contents,
    isDestroyed: () => contents.isDestroyed(),
    loadURL: (url, options) => contents.loadURL(url, options),
    loadFile: (file, options) => contents.loadFile(file, options),
  } : win,
  /* The page's way back from a failed or half-finished load: see connection.js. */
  connection: null,
  /* Every user stylesheet this process has put into the page, newest last. One
     key was not enough: two overlapping applyStyle calls both read it, both
     removed the same sheet, and both inserted -- so the older one stayed in the
     page for ever, and being older it still beat the new one at equal
     specificity. That is what a settings stepper pressed twice quickly does, and
     the symptom was a text size that would go up and never come back down. */
  cssKeys: [],
  /* The options the sheet in the page was built from, or null before there is one. */
  drawnWith: null,
  /* One at a time, per page: see applyStyle. */
  styling: Promise.resolve(),
  loadedAt: 0,
  /* The document title as WhatsApp last wrote it, for the window when this
     page is the one on screen. */
  title: '',
  unreadChats: 0,
  /* How many messages are waiting, as the page counted them off the unread pills.
     null until it has, which is what makes the document title's chat count a
     stand-in rather than a permanent answer. */
  unreadMessages: null,
  /* Chats with something waiting, which is what the rail shows on an account's
     picture -- the same count WhatsApp puts on its own Chats button. */
  waitingChats: 0,
  /* Chats holding a reaction not seen yet: see wa:store-reactions (issue #31). */
  unseenReactions: 0,
  lastArrivalAt: 0,
  pageBanners: new Map(),               // page notification id -> the banner raised for it
  /* The conversation on screen and the chats that still have something waiting,
     both as the page last reported them, plus the withdrawals that are waiting out
     ARRIVAL_SETTLE_MS before they can be carried out. */
  openChat: '',
  unreadChatNames: new Set(),
  withdrawing: new Map(),               // chat -> the timer that will try again
  /* And the same three questions again, answered by WhatsApp's own store instead
     of by a reading of its chat list. While `storeLive` is true this is the ONLY
     notification path -- the watcher's nudge and the shim over WhatsApp's own
     notifications are both refused below -- because the two of them disagreed
     about what a chat is called, what a mention is and when a message was read,
     and every one of those disagreements was a bug somebody had to report.

     The identities here are WhatsApp's: a chat id rather than a display name (two
     chats can share a name, and this account has three such pairs) and a message
     id rather than the text of a message. */
  storeLive: false,
  activeChatId: '',
  chatTitles: new Map(),                // chat id -> what to print for it
  /* Every call this page is ringing for -- see withdrawRinging. */
  ringing: new Set(),
  /* What the page is wearing for the shield -- see applyShield. */
  shieldClasses: null,
  shieldDrawn: false,
  /* A link WhatsApp does not have yet -- see followLink -- and the message a
     chat link came with. */
  pendingLink: null,
  pendingText: '',
});

const pageFor = contents => {
  if (!contents) return null;
  for (const page of pages.values()) if (page.contents === contents) return page;
  return null;
};
const alive = page => !!page && !page.contents.isDestroyed();

/* A page's own name for a banner, and back: see tagged in src/accounts.js. */
const tagged = (page, value) => accountTag(page.id, value);
const chatOfKey = (page, key) => accountUntag(page.id, key);
/* The chat's name, and which account it reached when that is not the account
   on screen. */
const bannerTitle = (page, title) => {
  const label = accounts.bannerLabel(page.id, shown ? shown.id : MAIN);
  return bidi.paragraph(title) + (label ? ' · ' + bidi.isolate(label) : '');
};

/* --------------------------------------------------------------- window */

const clampToScreen = (width, height) => {
  const area = electronScreen.getPrimaryDisplay().workAreaSize;
  return {
    width: Math.min(Math.max(400, Math.round(width)), area.width),
    height: Math.min(Math.max(300, Math.round(height)), area.height),
  };
};

/* Fit a normal window into a display's usable desktop area, in Electron DIP.
   The same minimum dimensions are passed to BrowserWindow. */
const MAIN_MIN_WIDTH = 500;
const MAIN_MIN_HEIGHT = 400;
const fitWindow = (bounds, area, minWidth = 1, minHeight = 1) => {
  const width = Math.max(minWidth, Math.min(Math.round(bounds.width), area.width));
  const height = Math.max(minHeight, Math.min(Math.round(bounds.height), area.height));
  return {
    width,
    height,
    x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)),
  };
};

const fitMainWindow = (bounds, area) => fitWindow(bounds, area, MAIN_MIN_WIDTH, MAIN_MIN_HEIGHT);

const canRememberPlacement = () => !onWayland && config.get('window.remember-size') !== false;

const centeredBounds = (width, height, area) => ({
  width,
  height,
  x: area.x + Math.floor((area.width - width) / 2),
  y: area.y + Math.floor((area.height - height) / 2),
});

/* What the main window is made at. Left maximised on X11, that is the whole
   work area it will be maximised on: the page is laid out and painted while
   the window is still down, and that is what its first frames up show. Made
   at its own size it came up as a small copy of itself in the corner of a
   black, screen-sized window -- see giveNormalSize, which tells mutter the
   window's own size once it is up. The work area is the remembered display's
   when there is one, so the window maps maximised there and not on the
   primary. */
const madeBounds = (maximized, normal, restored) => {
  if (!maximized || onWayland) return normal;
  if (!restored) return electronScreen.getPrimaryDisplay().workAreaSize;
  const { x, y, width, height } = electronScreen.getDisplayMatching(restored).workArea;
  return { x, y, width, height };
};

const restoredPlacement = (section, width, height, fit) => {
  if (!canRememberPlacement()) return null;
  const coordinates = [config.get(`${section}.x`), config.get(`${section}.y`)];
  const validCoordinate = value => /^-?\d+$/.test(value) && Math.abs(Number(value)) <= 0x7fffffff;
  if (!coordinates.every(validCoordinate)) return null;
  const [x, y] = coordinates.map(Number);
  const savedId = config.get(`${section}.display-id`);
  const bounds = { x, y, width, height };
  if (savedId === '') {
    const display = electronScreen.getDisplayNearestPoint({ x, y });
    return fit(bounds, display.workArea);
  }

  const display = electronScreen.getAllDisplays().find(display => String(display.id) === savedId);
  if (display) return fit(bounds, display.workArea);

  const area = electronScreen.getPrimaryDisplay().workArea;
  return fit(centeredBounds(width, height, area), area);
};

/* The window was left maximised, and has not been put up since. Set when it is
   made, spent on its first show. */
let openMaximized = false;

/* The bounds a maximised window goes back to, kept by hand. Electron has
   getNormalBounds() for it, and on Wayland it answers; on X11, measured in a
   nested GNOME 50 shell, it answered the maximised size whenever the window
   manager had done the maximising -- which is every time, from a double click
   on the title or Super+Up -- so un-maximising a window opened that way went
   back to the whole screen. Cache the window's bounds while it is visible
   in its normal state, once it has settled there: some window managers give a
   window the size of the screen first and say that it is maximised second. And
   not while one that went up maximised is on its way back, see unmaximise.js. */
let normalBounds = null;
const isAtItsOwn = () => win && !win.isDestroyed() && win.isVisible() && !openMaximized && !wayBack.pending() &&
                         !win.isMaximized() && !win.isMinimized() && !win.isFullScreen();
const noteNormalBounds = () => {
  if (!isAtItsOwn() || putBack()) return;
  const now = win.getBounds();
  if (given && !given.got) given.got = now;
  normalBounds = asGiven(now);
};

/* The bounds the window was given by this client, and what they came to once it
   had settled. On a display scaled to 125, 150 or 175% they are not the same:
   Chromium rounds a window out to where its pixels and the screen's meet, by up
   to 6. Read back, written down and given to the next window, those were added
   again at every start -- measured under KWin at 175%, 900x500 was 919x521 five
   starts later, and there is no end to it. So a side that is still where the
   given one came to is taken for the given one. */
const ROUNDED_BY = 8;
let given = null;
const asGiven = now => {
  if (!given) return now;
  const { asked, got } = given;
  if (!got) return { ...now, ...asked };
  const own = { ...now };
  for (const side of ['x', 'y', 'width', 'height']) {
    /* Moved, a window that nobody resized may be one wider: it is rounded from
       where it starts. */
    if (Math.abs(asked[side] - got[side]) <= ROUNDED_BY && Math.abs(now[side] - got[side]) <= 1)
      own[side] = asked[side];
  }
  return own;
};

/*
 * Where a window was put away is not where mutter leaves it. Taking its frame
 * off, it puts the window at the top of the frame and not back under the title
 * bar, so one that was up at 300,220 was down at 300,183, came up there, and
 * went higher by a title bar at every trip through the tray -- and its place was
 * written down each time, so a restart did not bring it back. It is given its
 * place before it goes up.
 *
 * And once more, soon after, if it is up a title bar off. Taken down and put up
 * in one go, as a raise may do, it can be on its way up before mutter has let go
 * of it: that was 8 of 22 raises on mutter 46. And the same mutter takes a title
 * bar off the height of a window that was tiled to one half of the screen. Not
 * for anything else that is different: that is the owner's doing, or the
 * decision of a window manager that places its windows itself.
 *
 * Mutter 51 takes a window down the same way and maps it the other way about:
 * the place the window has is the one its title bar gets. So there a window that
 * is left alone comes back where it was, and one that was given its place came
 * up a title bar lower -- at every trip, and at every start, where it is made at
 * the place it was left at. Nothing tells the two apart but the first window to
 * go up: it is put back, and from then on the window is asked for as much higher
 * as it came up lower.
 */
const UP_AGAIN_MS = 100;
let mapsLower = 0;
const backToItsPlace = () => {
  if (!normalBounds || normalBounds.x === undefined) return;
  const to = { ...normalBounds, y: normalBounds.y - mapsLower };
  const { x, y } = asGiven(win.getBounds());
  given = { asked: normalBounds, got: null, askAgain: true };
  if (x !== to.x || y !== to.y) win.setBounds(to);
  setTimeout(() => { if (isAtItsOwn()) putBack(); }, UP_AGAIN_MS);
};
const putBack = () => {
  if (!given || given.got || !given.askAgain) return false;
  const { asked } = given;
  const now = win.getBounds();
  if (!isTitleBarOff(now, asked, electronScreen.getDisplayMatching(asked).workArea)) return false;
  given.askAgain = false;
  if (isNear(now.height, asked.height)) mapsLower = Math.max(0, mapsLower + now.y - asked.y);
  debug.trace('window: up at %dx%d at %d,%d, a title bar off its place; put back', now.width, now.height,
              now.x, now.y);
  win.setBounds(asked);
  keepSoon();
  return true;
};

/* A title bar higher or lower than it was, or a title bar shorter at the top, and
   the same in everything else. Lower only where there was room for the title bar
   above it: with none, it was pushed down from under the top of the screen. */
const TITLE_BAR_MAX = 80;
const isNear = (a, b) => Math.abs(a - b) <= ROUNDED_BY;
const isTitleBarOff = (now, asked, area) => {
  if (!isNear(now.x, asked.x) || !isNear(now.width, asked.width)) return false;
  const lower = now.y - asked.y;
  const shorter = asked.height - now.height;
  if (!isNear(shorter, 0)) return isNear(shorter, lower) && shorter > 0 && shorter <= TITLE_BAR_MAX;
  return !isNear(lower, 0) && Math.abs(lower) <= TITLE_BAR_MAX && asked.y - lower >= area.y - ROUNDED_BY;
};

/* What a window left maximised goes back to, when what is written down for it is
   the whole screen: the size a new one has, in the middle of the same display. Up
   to 1.10.33 that is what was written, for any window that opened maximised, and
   un-maximised it had nowhere smaller to go. Not with remember-size off, where
   the size is the one the owner wrote. */
const smallerThanScreen = own => {
  if (!openMaximized || config.get('window.remember-size') === false) return own;
  const placed = own.x !== undefined;
  const { workArea } = placed ? electronScreen.getDisplayMatching(own) : electronScreen.getPrimaryDisplay();
  if (own.width < workArea.width - ROUNDED_BY || own.height < workArea.height - TITLE_BAR_MAX) return own;
  const width = DEFAULTS['window.width'];
  const height = DEFAULTS['window.height'];
  return placed ? fitMainWindow(centeredBounds(width, height, workArea), workArea) : clampToScreen(width, height);
};

/* What a window maximised on `display` goes back to: the size and the place it
   had, or the same place on this display if it had it on another, and the
   middle of it if it had none. */
const ownBounds = display => {
  const own = normalBounds || win.getNormalBounds();
  const area = display.workArea;
  if (own.x === undefined || own.y === undefined)
    return fitMainWindow(centeredBounds(own.width, own.height, area), area);
  const source = electronScreen.getDisplayMatching(own).workArea;
  return fitMainWindow({ ...own, x: own.x + area.x - source.x, y: own.y + area.y - source.y }, area);
};

const wayBack = unmaximise.create({
  screen: electronScreen,
  x11,
  ownBounds,
  settleSoon: () => keepSoon(),
  back: () => { noteNormalBounds(); keepWindowState(); },
  trace: (...args) => debug.trace(...args),
});

/* Whether the window went down maximised, on X11 -- where the window manager
   forgets a window once it is taken down, and maps it next time as one it has
   never met. Set when it is put away, spent when it comes back. */
let downMaximized = false;

/* Down, and how it went. Read only off a window that is up: a hidden one has
   nothing left to say about it. */
const takeDown = () => {
  if (win.isVisible()) {
    downMaximized = !onWayland && win.isMaximized();
    noteNormalBounds();
  }
  win.hide();
};

/*
 * The size a window that came up maximised on X11 un-maximises to.
 *
 * Mutter takes it from the size the window is mapped at, and the window is
 * mapped at the size of the screen -- because that is the size the page has
 * been laid out and drawn at while the window was down, in the tray or before
 * its first show, and what is drawn then is what its first frames up are made
 * of. It used to be mapped at its own size, to give mutter the right answer
 * that way, and the page then came up as a small copy of itself in the corner
 * of a black screen-sized window until Chromium caught up. Measured on the
 * owner's chats, opened from the tray's "Open WhatsApp": 110ms of an empty
 * black window and then two frames of the small page; on the first open after
 * a --hidden start, six frames of it.
 *
 * So the window goes up at the size it will be, and once mutter has it up
 * maximised it is told the window's own size -- which it takes as the size to
 * un-maximise to, and draws nothing for. Not through Electron: see src/x11.js.
 * Where that does not work -- KDE, for one -- the window is given its own size
 * as it leaves maximised, and everywhere its place: see src/unmaximise.js.
 */
const giveNormalSize = () => {
  if (!normalBounds) return;
  const { scaleFactor } = electronScreen.getDisplayMatching(win.getBounds());
  const xid = win.getNativeWindowHandle().readUInt32LE(0);
  const width = Math.round(normalBounds.width * scaleFactor);
  const height = Math.round(normalBounds.height * scaleFactor);
  x11.sizeToUnmaximiseTo(xid, width, height, { anywhere: onGnome }).then(
    result => debug.trace('window: %dx%d to un-maximise to: %s', width, height, result),
    error => console.log('window: could not tell the window manager the size to un-maximise to (%s)',
                         error.message));
};

/* Up, and maximised the first time if that is how it was left. maximize() on a
   window that is not up yet maps it maximised, in one go -- where showing it
   and then maximising would draw it at its own size for a frame and then
   jump. And on the first show rather than when the window is made, because
   maximize() puts a window up, and a client started into the tray stays
   there. */
const putUpNow = () => {
  const maximized = openMaximized || downMaximized;
  downMaximized = false;
  if (openMaximized) {
    openMaximized = false;
    win.maximize();
  } else {
    if (!maximized && !onWayland) backToItsPlace();
    win.show();
  }
  if (maximized && !onWayland) {
    given = { asked: normalBounds, got: null };
    wayBack.wentUp(win);
    giveNormalSize();
  }
};

/*
 * Up -- and on X11, out of the tray, only once the page has been drawn for it.
 *
 * Mutter shows an X11 window the moment it is mapped. Chromium asks for the
 * plain _NET_WM_SYNC_REQUEST and not for the frame-drawn counter that would
 * make the window manager wait for its first frame, so a window mapped before
 * Chromium has drawn into it comes up empty: pure black under its title bar,
 * with the map animation running on it, until the page arrives. That was the
 * "something like a window, there for an instant and gone, and then WhatsApp
 * opens" the owner saw from the tray's "Open WhatsApp" -- and never from the
 * dock, where a minimised window stays mapped and keeps what it last drew.
 * Recorded at the compositor's own rate on the owner's chats (the shell's
 * recorder stops at 60fps and drops exactly those frames): the first open after
 * a --hidden start was a black window for 870ms, and later opens showed one to
 * three black frames, now and then.
 *
 * A copy of one pixel of the page makes Chromium draw it for a window that is
 * down, and the window goes up when the copy is back: the first frame mutter
 * shows is then the page. It took 4-9ms, 32ms on the first open after
 * --hidden, and ten opens through the tray's menu showed no black frame at all.
 * Only with background throttling off, which is how the loaded web client
 * runs: with it on -- the connection page's state, see connection.js -- a
 * hidden window's copy never comes back, measured, and there the window goes
 * up at once, as it always did. And a copy that is slow is waited for only so
 * long. focus() on a window that is down does nothing, so the caller's own is
 * spent while this waits; it is asked again here.
 */
const DRAW_WAIT_MS = 300;
let drawing = false;
/* When the window was last put away, so that a draw outlived by a hide does not
   bring it back up. */
let putAwayAt = 0;
const putUp = () => {
  if (onWayland || win.isVisible() || win.webContents.getBackgroundThrottling()) {
    putUpNow();
    return;
  }
  if (drawing) return;
  drawing = true;
  const asked = Date.now();
  const drawn = win.webContents.capturePage({ x: 0, y: 0, width: 1, height: 1 })
    .then(() => 'drawn', error => `not drawn (${error.message})`);
  const late = new Promise(resolve => setTimeout(resolve, DRAW_WAIT_MS, 'not drawn in time'));
  Promise.race([drawn, late]).then(how => {
    drawing = false;
    debug.trace('window: page %s, %dms before going up', how, Date.now() - asked);
    if (!win || win.isDestroyed() || win.isVisible() || putAwayAt >= asked) return;
    putUpNow();
    win.focus();
  });
};

/* What the window writes back about itself. The size is as much the window
   manager's answer as the owner's -- a tiling one picks it -- and writing that
   down on every close makes a config file that changes each time it is used,
   which is noise in one kept under version control. With remember-size off the
   window opens the way the file says, and nothing here is written. The zoom is
   kept either way: only the owner ever changes it. And only a change reaches
   the disk, so a window that ends where it started rewrites nothing.

   A maximised window is written down as maximised, with the size it had before
   -- not as a window the size of the screen. That is what used to happen: the
   owner's config read 2560x1373, so the client came back covering the screen
   without being maximised, and un-maximising it had nowhere smaller to go. One
   on its way out of maximised has no size of its own to write yet.

   A window that is not up has no state to write: the one it had when it was
   last up stands. That is the tray, and the case that matters is a client
   the session started into the tray and nobody has opened yet -- not
   maximised only because it was never shown, so quitting it before opening it
   used to write maximized = false over a window left maximised. */
/* The zoom the keys last chose, and null until they choose one. It used to be
   read off the page whenever the window was written down, which is whatever
   the page happens to be at -- and at launch that is 1. The window maps and
   settles before WhatsApp's page has loaded and been given the configured
   zoom, and the resize that settles it is written down 500ms later: shown at
   32.027, "kept view.zoom = 1" at 32.543 and the page ready after that,
   measured over a conf that said 1.40. Every launch put the zoom back to 1. */
let zoomChosen = null;

const keepWindowState = () => {
  if (!win || win.isDestroyed()) return;
  const state = zoomChosen === null ? {} : { 'view.zoom': zoomChosen };
  const maximized = win.isMaximized();
  const up = win.isVisible() && !win.isMinimized() && !win.isFullScreen() &&
             (maximized || !wayBack.pending());
  if (config.get('window.remember-size') !== false && up) {
    const visibleBounds = win.getBounds();
    const bounds = maximized ? normalBounds || win.getNormalBounds() : asGiven(visibleBounds);
    state['window.maximized'] = maximized;
    state['window.width'] = bounds.width;
    state['window.height'] = bounds.height;
    if (!onWayland) {
      const display = electronScreen.getDisplayMatching(visibleBounds);
      const { x, y } = maximized ? ownBounds(display) : bounds;
      state['window.x'] = String(x);
      state['window.y'] = String(y);
      state['window.display-id'] = String(display.id);
    }
  }
  const changed = Object.keys(state).filter(key => config.get(key) !== state[key]);
  if (!changed.length) return;
  for (const key of changed) config.set(key, state[key]);
  config.save();
  debug.trace('window: kept %s', changed.map(key => `${key} = ${state[key]}`).join(', '));
};

/* And written as it changes, not only when the window closes -- because it
   mostly never does. The client starts with the session and is still up, in
   the tray or on screen, when the machine goes down, and then nothing closes
   it: the session stops every process it has with one SIGTERM, all at once.
   Measured, stopping the client's scope the way logout does: the process was
   gone 34ms later, `close` never ran, and the config still said what it said
   when the client started. So a maximise, an un-maximise, a resize and a zoom
   are each written down once they have settled -- a drag is a hundred resizes
   -- and the file is always the window as it last was, however it ends. */
const KEEP_SETTLE_MS = 500;
let keepTimer = null;
const keepSoon = () => {
  clearTimeout(keepTimer);
  keepTimer = setTimeout(() => {
    keepTimer = null;
    wayBack.settle();
    noteNormalBounds();
    keepWindowState();
  }, KEEP_SETTLE_MS);
};

/* Raising a window on Wayland is done by taking it down and putting it back up
   (see showWindow), and for the frame in between the window is genuinely not on
   screen. The page must not hear about that frame. Told the client went away and
   came back, WhatsApp resumes as though it had been in the background for an age
   -- which the owner sees as the client closing and reopening itself every time
   a banner is clicked. While the trick is in progress the honest answer is the
   one it is on its way to: on screen. */
let remapping = false;

const pushFocus = () => {
  if (!win || win.isDestroyed()) return;
  const onScreen = remapping || (win.isVisible() && !win.isMinimized());
  /* A locked window can have the keyboard, and nobody is reading it. */
  const active = onScreen && win.isFocused() && !lock.isLocked;
  /* The focus, and whether the compositor is drawing this window at all, which
     is a different question from whether it has the focus and the one the page
     cannot answer for itself. See the visibility section of src/page/inject.js.
     Only the page of the account on screen is either: the others are behind it. */
  tellPages(active, onScreen);
  offerWhatsNew(active);
  /* The tray is deliberately not told anything here. What it needs is tracked
     from the window's own events instead -- see traceWindowState -- because
     asking the window is what got this wrong. */
  /* A window coming back is the user arriving at whatever chat is on screen --
     and at any call the telephone is ringing for. */
  if (active) { withdrawOpen(); withdrawRinging(); }
};

/*
 * Where the window is, and whether the owner is looking at it -- the whole of
 * what the tray's one item needs, both for the word it wears and for what its
 * click does.
 *
 * Three rounds of work went into computing this honestly and each of them was
 * needed: isMinimized() answers false for a window sitting in the dock under
 * GNOME; the focus cannot simply be read, because opening the tray menu is
 * itself what takes the focus off the window; and the focus cannot be left out
 * either, because a window standing behind the editor is one the owner is
 * reaching for. The first is why this is tracked from events at all, the second
 * is what FOCUS_GRACE_MS below is for, and the third is the report this last
 * round answers.
 *
 * The state is worth keeping for the reason it was built: it is the one account
 * of the window that comes from events rather than from queries -- an event is a
 * fact where a query is an opinion. `minimize` fires when the window goes to the
 * dock whatever isMinimized() says a moment later, and `show` and `hide` are the
 * same. Asking isVisible() instead, which is the obvious thing to write, answers
 * true for a window sitting in the dock: the click asking for that window back
 * would take it away instead.
 *
 * The minimised flag under Wayland does not stay true on its own. xdg-shell has
 * no minimised state for a compositor to report back -- a client asks to be
 * minimised and that is the end of the conversation -- so the next configure
 * puts the window back to normal and `restore` arrives seconds after a minimise
 * nobody undid. Measured, in that order, from one click. So a restore is
 * believed only when the window has the focus with it: a window the owner really
 * did fetch out of the dock is a window the compositor activated, and one still
 * sitting in the dock is not.
 */
const windowState = { visible: false, minimized: false, focused: false };

/* Raising the window takes it down for a frame and puts it back up (see
   showWindow), so a window mid-remap is reported as where it is heading -- the
   same reasoning as `remapping` in pushFocus. */
const windowOnScreen = () => remapping || (windowState.visible && !windowState.minimized);

/*
 * When the focus last left the window. Kept because the tray has to tell two
 * blurs apart, and only the clock can.
 *
 * A window that is up but behind something is not a window the owner is looking
 * at, and the tray's item should offer to fetch it rather than to put it away --
 * which is the whole of the report this answers. Whether the owner is looking at
 * it is the focus, and the focus is exactly what asking about the tray destroys:
 * opening a status icon menu on GNOME takes a modal grab, the window loses the
 * keyboard, and the question "is this window in front?" is then asked of a
 * window that looks unfocused because it is being asked about.
 *
 * So a blur that has only just happened is not believed. Nothing a person can do
 * takes the focus off this window and opens the tray inside this many
 * milliseconds; the grab does it in single figures. And a blur that arrives
 * after the menu has asked cannot mislead it either, because the answer is
 * frozen when the menu opens -- see AboutToShow in tray-sni.js.
 */
const FOCUS_GRACE_MS = 400;
let blurredAt = 0;
let graceTimer = null;

/* On the screen and the owner's -- what the tray's one item reads and what its
   click does. */
const windowInFront = () => remapping || (windowOnScreen() &&
  (windowState.focused || Date.now() - blurredAt < FOCUS_GRACE_MS));

/*
 * A raise, and whether it took.
 *
 * There is more than one compositor and they do not agree about what brings a
 * window to the user -- see showWindow below, where both answers live. So this
 * client stops assuming there is only one: it raises the window the way that
 * works here, watches whether the window actually arrived, and swaps to the
 * other way for the rest of the session when it did not.
 *
 * Whether it arrived is answered by the focus event rather than by asking the
 * window, for the reason the whole of windowState is: an event is a fact where
 * a query is an opinion. `gen` is which raise is being watched, so a later
 * raise -- or a hide the owner asked for in between -- retires the check the
 * earlier one left behind.
 */
const RAISE_VERIFY_MS = 250;
/* One click's worth of asking is one raise. WhatsApp's own window.focus() comes
   back to this process as a focus-request (see src/preload.js), so a single
   banner click can ask twice -- and the second ask landing mid-remap is a hide
   arriving after the show, which is the window taken back down. */
const RAISE_COALESCE_MS = 600;
const raising = { gen: 0, at: 0, took: false };
/* Which way up works here: seeded on the first raise, and corrected by
   measurement when the seed turns out to be wrong -- unless the config named
   one, which is taken at its word. A desktop where the measurement itself is
   wrong is the only reason to name one, so measuring it again would be
   answering the same question with the same wrong answer. */
let raiseStrategy = '';
let raiseMeasured = true;

/* Openbox, which is LXQt's window manager, gives the keyboard to a window that
   comes back from the taskbar, and Chromium takes no notice there: the window
   stands in front, still minimised as far as anything here knows, and what is
   typed goes nowhere until it is clicked. So the X server is asked. If the
   keyboard is with this window, giving it the focus takes it from nobody. */
const TAKE_KEYBOARD_MS = 100;
const takeKeyboard = async () => {
  const unaware = () => win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && !win.isFocused();
  if (!unaware()) return;
  const has = await x11.hasKeyboard(win.getNativeWindowHandle().readUInt32LE(0)).catch(() => false);
  if (has && unaware()) win.focus();
};

const traceWindowState = () => {
  /* The raw stream, before anything is made of it: which events the compositor
     actually sends and in what order is the whole question about this window,
     and it is asked again every time the tray reads wrong. */
  for (const event of ['show', 'hide', 'focus', 'blur', 'minimize', 'restore']) {
    win.on(event, () => debug.trace('window event: %s %s', event, JSON.stringify({
      visible: win.isVisible(), minimized: win.isMinimized(), focused: win.isFocused() })));
  }

  const set = change => {
    Object.assign(windowState, change);
    const onScreen = windowOnScreen();
    debug.trace('window: %s -> %s', JSON.stringify(windowState),
      onScreen ? 'on the screen' : 'away');
    /* The word on the tray's one item, and what its click will do. Only a
       change reaches the desktop. */
    if (tray) tray.setInFront(windowInFront());
  };

  /* Only this program hides and shows this window, and both events arrive when
     it does -- so these two own `visible` outright and nothing else writes it.
     That is not fussiness. `focus` used to set it as well, on the reasoning that
     a window cannot be given the focus while hidden, and the compositor does not
     agree: hide the window from the tray's own menu and the focus comes back to
     it as the menu's grab is released, seconds after it left the screen. The
     tray then believed the window was up, so its item still said "Minimize to
     Tray" and its click hid an already hidden window -- which is precisely the
     "it does nothing, and the next time I open the tray the word is right"
     report. Hiding it again is what emitted the second `hide` that put the word
     right, one open too late. */
  win.on('show', () => set({ visible: true, minimized: false }));
  win.on('hide', () => set({ visible: false, focused: false }));
  win.on('minimize', () => {
    raising.gen++;
    cancelShellRaise();
    set({ minimized: true });
  });
  win.on('restore', () => {
    set(win.isFocused() ? { minimized: false } : {});
    if (!onWayland) setTimeout(takeKeyboard, TAKE_KEYBOARD_MS);
  });
  /* Having the focus settles the dock: a window in it does not hold the
     keyboard, whatever a `restore` that never arrived implies. */
  win.on('focus', () => {
    clearTimeout(graceTimer);
    /* The one answer a raise is waiting for. */
    raising.took = true;
    set({ minimized: false, focused: true });
    /* Finish on the event itself: the owner may Alt-Tab away again before the
       polling timer runs, and that must not fetch the window back later. */
    if (win.isFocused() && shellRaiseDone) shellRaiseDone();
    /* The window being used is what the idle timeout measures, and the focus
       coming back is the clearest sign of it. Without this, a client in the
       foreground all afternoon locks itself anyway. */
    lock.recordActivity();
    /* Readable again, if it was auto-blur that covered it. A manual Ctrl+Alt+P
       outlives the focus coming back; see isBlurred. */
    shield.setWindowFocus(true);
    applyShield();
  });
  win.on('blur', () => {
    blurredAt = Date.now();
    set({ focused: false });
    /* Covered on the way out, before the window is drawn anywhere else -- a
       screenshot of the workspace, an overview, a screen being shared. */
    shield.setWindowFocus(false);
    applyShield();
    /* And again when the grace above runs out, because the grace is the only
       reason the tray was not told. Without this the desktop keeps "Minimize to
       Tray" in its cache until something else about the window moves, and it is
       from that cache that the menu is drawn -- before anything said here can
       reach it. The tray ignores this while its menu is open; see setInFront. */
    clearTimeout(graceTimer);
    graceTimer = setTimeout(() => {
      if (tray) tray.setInFront(windowInFront());
    }, FOCUS_GRACE_MS + 50);
  });
};

/*
 * The window, brought to the user by being opened again -- which is not what
 * asking for it does on Wayland.
 *
 * Wayland has no raise. A client cannot put itself in front of anything; the
 * one way up is the xdg-activation protocol, and whether it is granted is the
 * compositor's decision. Measured on the wire, this is the request Chromium
 * sends when focus() is called on a window that is not already in front:
 *
 *   xdg_activation_v1.get_activation_token(new xdg_activation_token_v1)
 *   xdg_activation_token_v1.set_serial(36978, wl_seat)
 *   xdg_activation_token_v1.commit()
 *
 * and mutter's rule for what to do with it (meta-wayland-activation.c) is:
 *
 *   if (!token->seat)    return FALSE;
 *   if (!token->surface) return FALSE;
 *   ...
 *   token_can_activate (token) ? meta_window_activate_full (...)
 *                              : meta_window_set_demands_attention (window);
 *
 * There is no set_surface in that request, so the answer can only ever be no,
 * and "demands attention" is the notification the owner sees: "WhatsApp is
 * ready", posted instead of the window arriving. Chromium omits it on purpose
 * -- DetermineSurface() hands over a surface only for the window that already
 * holds the pointer or keyboard, which by definition is not this one. Qt sets
 * the surface unconditionally, which is why Telegram's tray raises its window
 * on the same desktop and this client's could not. gtk_shell1 would be the
 * other way through and is bound but never used: Chromium creates no
 * gtk_surface1, so there is nothing to call request_focus on.
 *
 * So the window is not raised, it is opened. Taken down and mapped again, it is
 * a new window rather than an old one asking for something, and the compositor
 * gives a new window the focus without being asked -- measured, in every state
 * the tray can find it in. This is not a trick that will age well and it should
 * be deleted the day Electron ships a Chromium that sets the surface; until
 * then it is the only thing that works, and the cost is the window's own
 * closing and opening animation, which cannot be suppressed from here.
 *
 * Asking nicely first is deliberately not tried. It was: request, wait, re-map
 * if refused. It works, and by the time the refusal can be seen the shell has
 * already posted "WhatsApp is ready", which flashes up before the window
 * arrives. There is no withdrawing somebody else's notification, so the only
 * way not to see it is not to earn it.
 *
 * Nor is the re-map one option among several. Measured on GNOME 50, against a
 * second client holding the focus -- because a window asking for the focus it
 * already has proves nothing -- focus() on its own, moveTop() and being briefly
 * always-on-top all leave the window exactly where it was, and only the re-map
 * brings it forward with the focus. Always-on-top had been written up here as
 * the other way through; it is not one any more, whatever it once did.
 *
 * The cost is paid in the dock. A client with no window up is a client that is
 * not running, so for the frame in between the icon leaves an unpinned dock and
 * the icons beside it close the gap, which reads as a flicker. Pinning the app
 * settles it: a favourite keeps its place and only the running dot blinks.
 *
 * And this is one of the two ways up, not the only one. The other is to ask and
 * be given it -- activateWindow below -- which is what X11 has always honoured,
 * and what a shell that activates a window on its application's behalf when its
 * notification is clicked makes work on Wayland as well. Which of the two a
 * machine answers to is measured rather than assumed: see showWindow.
 */
const remapWindow = () => {
  /* Down and up again in one turn of the loop, with no frame in between. The
     frame was insurance -- a compositor that sees an unmap and a map together is
     free to fold them into no change at all, and then nothing is raised -- and
     it was bought at the dock's expense: for that frame this app has no window
     up, which is what a dock reads as not running, so an unpinned icon leaves it
     and the icons beside it close over the space. Measured on mutter, three
     runs out of three from the dock and two out of two from behind another
     window, the window comes back with the focus either way. */
  remapping = true;
  takeDown();

  /* A window taken down while it was minimised keeps that state in Ozone --
     hide() unmaps it and leaves it kMinimized, measured -- and showing it in
     that state ends the process, the whole of it:
       FATAL wayland_toplevel_window.cc:806 "Should not be called with
       kMinimized state"
     so the un-minimising is done here, between the two, while nothing is up.
   *
   * Here rather than before the hide, which is where it used to be and is
   * the whole of the notification that flashed. Wayland has no unminimise:
   * Ozone spends a restore as an activation request, and a request from a
   * window the owner is not using is exactly what focus stealing prevention
   * is for -- the shell refuses it, marks the window as wanting attention
   * and posts "WhatsApp is ready", then withdraws it a frame later when the
   * re-map takes the focus honestly. Asking on behalf of a window with no
   * surface up asks the compositor for nothing, so there is nothing to
   * refuse and nothing to announce.
   *
   * isMinimized() is the right question and the only one: it reads the very
   * state Ozone refuses to be shown in, which is not the same thing as
   * whether the window is in the dock. The tracked flag deliberately is not
   * consulted -- it answers the other question, and restoring a window that
   * is merely maximised would un-maximise it. */
  if (win.isMinimized()) win.restore();

  putUp();
  win.focus();
  /* Cleared a turn later, so that the events the show and the focus raise both
     find the trick still in progress. */
  setTimeout(() => { remapping = false; }, 0);
};

/* The other way up: ask, and be given it.
 *
 * All a raise ever needed to be, and all it is on X11 -- where a client may put
 * its own window in front and Chromium sends the activation with a timestamp
 * that says so. On Wayland it is the compositor's decision (see above), and a
 * shell that hands the client an activation token when its own banner is
 * clicked decides yes: the window arrives without being taken down first, which
 * costs neither the closing animation nor the gap in the dock.
 *
 * The un-minimising comes first and the show after it, which is the opposite of
 * the order in the re-map and for the opposite reason: nothing is unmapped
 * here, so there is no kMinimized window for show() to be refused over -- and a
 * window still in the dock is one show() alone would leave there. */
const activateWindow = () => {
  if (win.isMinimized()) win.restore();
  putUp();
  win.focus();
};

/* One raise, and -- on the first try, never on the correction -- whether it
   took. A window that never took the focus is a window that never arrived,
   whatever was asked for on its behalf; the other way is tried at once for the
   click still waiting on it, and kept for the rest of the session. */
const raiseWindow = (strategy, why, verify) => {
  const gen = ++raising.gen;
  raising.at = Date.now();
  raising.took = false;
  debug.trace('raise: %s (%s)', strategy, why || 'no reason given');
  if (strategy === 'remap') remapWindow();
  else activateWindow();
  if (!verify) return;

  setTimeout(() => {
    /* Retired: a later raise, or a hide the owner asked for in between. */
    if (gen !== raising.gen || !win || win.isDestroyed()) return;
    if (raising.took || win.isFocused()) return;
    const other = strategy === 'remap' ? 'activate' : 'remap';
    console.log('the window did not come forward when raised by %s; %s from here on',
                strategy, other);
    raiseStrategy = other;
    raiseWindow(other, why, false);
  }, RAISE_VERIFY_MS);
};

/*
 * The window, brought to the user, whichever of the two ways this desktop
 * answers to.
 *
 * The re-map is what GNOME 50 needs and it is the seed on any Wayland session;
 * X11 is given the plain ask, which it has always honoured and which costs it
 * neither a flicker nor a rebuild of the page. Neither is trusted: the raise is
 * measured, and a seed that is wrong here is corrected on the first click and
 * not again -- which is the whole of the "clicking a banner leaves the client
 * in the dock" report from GNOME 46, where the re-map is folded into no change
 * at all. `behaviour.raise` in the config settles it by hand for a desktop that
 * wants neither answer measured.
 */
/* `measure` is the second question this answers and the only caller that says
   no is the one below: a raise made while the shell holds a grab cannot take
   until the grab is released, so what it measures is the grab and not the
   desktop -- and the answer is written down for the rest of the session. */
const showWindow = (why, measure = true) => {
  if (!win || win.isDestroyed()) return;

  /* Already up, and already the owner's. There is nothing to raise, and raising
     it anyway means the re-map -- which takes the window down for a frame and
     puts the page through a rebuild to no purpose. Clicking a banner while
     looking at the client should move to the chat and do nothing else. */
  if (win.isVisible() && !win.isMinimized() && win.isFocused()) {
    win.focus();
    return;
  }

  /* One click, however many raises it turns into. See RAISE_COALESCE_MS: the
     page asks for the focus on its own account, and the second ask landing
     inside the first raise is a hide arriving after the show. */
  if (Date.now() - raising.at < RAISE_COALESCE_MS) {
    debug.trace('raise: a second ask (%s) arrived while one was still settling; ignored',
                why || 'no reason given');
    return;
  }

  if (!raiseStrategy) {
    const asked = String(config.get('behaviour.raise') || 'auto').toLowerCase();
    raiseMeasured = asked !== 'activate' && asked !== 'remap';
    raiseStrategy = raiseMeasured ? (onWayland ? 'remap' : 'activate') : asked;
    console.log('raising the window by %s%s', raiseStrategy,
                raiseMeasured ? '' : ', as the config asks');
  }
  /* Measured only when there was a window up to raise. One in the tray is
     mapped by either way up, so whether it took says nothing about which way
     works here -- and a map waits on the page: on the first open after a
     --hidden start the focus had not arrived 250ms later, the raise was taken
     to have failed, and the window was taken down and put up again in front of
     the owner, with "remap from here on" kept for the rest of the session. */
  raiseWindow(raiseStrategy, why, raiseMeasured && measure && win.isVisible());
};

/* A notification click belongs to the shell until its modal grab closes.
 * On Wayland give an already mapped window time to arrive without remapping
 * it. X11 can request focus immediately, as can hidden and minimized windows.
 * Every path gets the same long verification window: the ordinary 250ms
 * measurement would mistake the grab for a failed strategy and remember the
 * wrong answer for the rest of the session.
 *
 * Only actual focus completes this request. The tray's windowInFront() includes
 * a grace period after blur and a pending remap; neither proves that a clicked
 * notification brought the window forward. The page's follow-up window.focus()
 * joins the existing request instead of restarting its deadline.
 */
const SHELL_RAISE_MS = 2000;
const SHELL_RAISE_QUICK_MS = 500;
const SHELL_RAISE_STEP_MS = 100;
/* How often an ask that has not been answered is made again, on X11 only.
 *
 * An activation made while the shell holds a grab raises the window and leaves
 * the keyboard where it was: measured on GNOME 50 with the client on Xwayland
 * and the notification centre left open, the window came up on top and the
 * focus went back to the other application the moment the menu closed. An ask
 * made after that is granted at once. Repeating it costs nothing a person can
 * see -- the window is not taken down, and one already in front stays there --
 * so it is made again until it lands or the click's time runs out. Not on
 * Wayland, where an ask the compositor refuses is answered with "WhatsApp is
 * ready", and asking twice would post it twice. */
const SHELL_ASK_AGAIN_MS = 500;
let shellRaiseTimer = null;
let shellRaiseDone = null;
let shellRaises = null;
const cancelShellRaise = () => {
  clearTimeout(shellRaiseTimer);
  shellRaiseTimer = null;
  shellRaiseDone = null;
};

const showWindowForClick = why => {
  if (!win || win.isDestroyed()) return;
  const focused = () => win.isVisible() && !win.isMinimized() && win.isFocused();
  if (focused()) { cancelShellRaise(); return; }
  if (shellRaiseDone !== null) return;

  const requested = String(config.get('behaviour.raise') || 'auto').toLowerCase();
  const automatic = requested !== 'activate' && requested !== 'remap';
  /* Keep notification recovery independent of the short measurement used by
     tray/shortcut raises. A grab on either path must not poison the other. */
  let strategy = automatic ? (onWayland ? 'remap' : 'activate') : requested;
  let phase = 'shell';
  let generation = raising.gen;
  let deadline = Date.now() + (shellRaises === false ? SHELL_RAISE_QUICK_MS : SHELL_RAISE_MS);
  let askedAt = 0;

  shellRaiseDone = () => {
    if (phase === 'shell') shellRaises = true;
    debug.trace('raise: notification window has the focus (%s)', phase);
    cancelShellRaise();
  };
  const ask = () => {
    raiseWindow(strategy, why, false);
    generation = raising.gen;
    askedAt = Date.now();
  };
  const raise = nextPhase => {
    phase = nextPhase;
    ask();
    deadline = Date.now() + SHELL_RAISE_MS;
  };
  const look = () => {
    shellRaiseTimer = null;
    /* A later explicit raise/hide/minimize supersedes this click. */
    if (!win || win.isDestroyed() || generation !== raising.gen) {
      cancelShellRaise();
      return;
    }
    if (focused()) { shellRaiseDone(); return; }
    if (Date.now() >= deadline) {
      if (phase === 'shell') {
        shellRaises = false;
        raise('primary');
      } else if (phase === 'primary' && automatic) {
        /* The shell has had time to release its grab. Recover once if the
           first method still did not bring the window forward, without
           changing the strategy used by unrelated tray/shortcut requests.
         *
         * And recover by asking, never by re-mapping. Two seconds without the
         * focus is a window still waiting on the shell as often as one left
         * behind, and from here the two look the same. Measured on GNOME 50
         * with the client on Xwayland, clicked from the notification centre
         * while it stays open: the activation maps the window on top at once,
         * the shell keeps the keyboard, and the re-map that followed took the
         * window down and put it back up -- the "it opened, then opened again"
         * report -- and still had no focus two seconds later. With nothing
         * holding a grab the activation was granted in 2-20ms every time. A
         * window the ask had to map gets the focus the moment the grab is
         * released; one that was already up is asked again until it does (see
         * SHELL_ASK_AGAIN_MS). A re-map is only ever a first raise, on Wayland,
         * where it is the one way up. */
        strategy = 'activate';
        raise('recovery');
      } else {
        debug.trace('raise: notification window did not gain focus after %s', strategy);
        cancelShellRaise();
        return;
      }
    } else if (!onWayland && strategy === 'activate' && phase !== 'shell' &&
               Date.now() - askedAt >= SHELL_ASK_AGAIN_MS) {
      ask();
    }
    if (shellRaiseDone) shellRaiseTimer = setTimeout(look, SHELL_RAISE_STEP_MS);
  };

  /* On X11 a focus request can raise an already mapped window immediately.
     Waiting for the shell's full two-second grace made every notification
     center click feel delayed there. Wayland still needs that grace: its shell
     may supply an activation token only after dismissing the notification. */
  if (!onWayland || !windowOnScreen()) raise('primary');
  else debug.trace('raise: %s -- waiting for the shell to hand over focus', why);
  if (shellRaiseDone) shellRaiseTimer = setTimeout(look, SHELL_RAISE_STEP_MS);
};

const hideWindow = () => {
  if (!win || win.isDestroyed()) return;
  /* And a raise still waiting to be measured is retired with it: a window the
     owner has just put away is not one to fetch back a quarter of a second
     later. */
  raising.gen++;
  putAwayAt = Date.now();
  cancelShellRaise();
  keepWindowState();
  /* At the size it is. A maximised window put away on X11 comes back as one
     mutter has never met, and is told what size it un-maximises to once it is
     up -- see giveNormalSize. */
  takeDown();
};

/* The tray's one item, and the whole of what it does -- for the hosts that
   deliver a click on the icon itself, where there is no menu and so no word to
   have promised anything. GNOME is not one of them: it opens the menu instead,
   and there the item acts on the word it is wearing (see tray-sni.js).
 *
 * "In front" rather than "on screen", because a window sitting behind the editor
 * is one the owner is asking for, not one they are asking to put away. */
const toggleWindow = () => {
  if (windowInFront()) hideWindow();
  else showWindow('the tray was asked for it');
};

/*
 * Which of dark and light a theme is underneath.
 *
 * 'system' follows the desktop and the other two say so themselves. A palette
 * says neither: it is a set of colours for the page, and the client's own
 * windows still have to be one or the other. Its background is what decides --
 * a palette built on #000000 or #2e3440 is a dark one -- so the answer comes
 * from the palette rather than from a second key nobody would think to set.
 */
const themeMode = theme => {
  if (theme === 'dark' || theme === 'light') return theme;
  const palette = themes.THEMES[theme];
  if (palette) return isDarkColour(palette.bg) ? 'dark' : 'light';
  return desktop.prefersDark() ? 'dark' : 'light';
};

/* Rec. 601 luma, which is the cheap answer and the right one for "is this
   nearer black or white". */
const isDarkColour = hex => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return true;
  const n = parseInt(m[1], 16);
  const luma = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return luma < 128;
};

/* The desktop's own accent, from pywal or Hyprland, or nothing. Read once and
   kept: the file is written when the wallpaper changes, which is not something
   that happens while a style is being drawn, and reading it on every draw would
   be a file open per redraw of the page. */
let accentFromDesktop;
const desktopAccent = () => {
  if (config.get('view.follow-desktop-accent') === false) return null;
  if (accentFromDesktop === undefined) {
    const found = themes.detectHyprlandColors();
    accentFromDesktop = (found && found.accent) || null;
    if (accentFromDesktop) console.log('theme: accent %s from %s', accentFromDesktop, found.source);
  }
  return accentFromDesktop;
};

/* Dark or light, for everything that asks nativeTheme -- and the colour behind
   the pages, which does not ask: it is what shows while a page loads and along
   the edge of a window that is being made larger. */
const wearMode = theme => {
  nativeTheme.themeSource = themeMode(theme);
  if (!win || win.isDestroyed()) return;
  win.setBackgroundColor(pageBackground());
  for (const page of pages.values()) if (page.view) page.view.setBackgroundColor(pageBackground());
  paintBehind();
};

/* And the colour of the window itself, which a larger one is before Chromium has
   drawn anything in it: see paintBehind in src/x11.js. */
const paintBehind = () => {
  if (onWayland) return;
  x11.paintBehind(win.getNativeWindowHandle().readUInt32LE(0), groundInFront()).catch(error =>
    console.log('window: could not give it a colour of its own (%s)', error.message));
};

const setTheme = theme => {
  config.set('view.theme', theme);
  config.save();
  wearMode(theme);
  applyStyle();
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send('settings:changed', { theme });
  }
  /* The Fonts window is drawn in the same colours and hears the same message --
     it is the settings window's other half, in a frame of its own. */
  if (fontsWin && !fontsWin.isDestroyed()) {
    fontsWin.webContents.send('settings:changed', { theme });
  }
  if (aboutWin && !aboutWin.isDestroyed()) {
    aboutWin.webContents.send('about:changed', { theme });
  }
};

const setAutostart = enable => {
  autostart.setEnabled(enable);
  /* What is true now, and not what was asked for: a switch over a file that
     could not be written goes back. */
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send('settings:changed', { autostart: autostart.isEnabled() });
  }
};

/* One switch, moved. The settings window asks for this over IPC and the debug
   rig asks for it directly, so both go the same way through the same redraws --
   which is what makes a switch testable without a mouse. */
const changeSetting = (key, value) => {
  config.set(key, value);
  config.save();
  if (key === 'view.zoom' && win && !win.isDestroyed()) {
    for (const page of pages.values()) if (alive(page)) page.contents.setZoomFactor(Number(value) || 1.0);
    /* Written just now, so nothing the keys chose earlier is written over it. */
    zoomChosen = null;
  }
  if (key === 'view.font-size') applyStyle();
  /* Redrawn rather than merely written: the owner has just moved a switch in a
     window sitting over the conversation, and the conversation is where the
     answer is. */
  if (key === 'view.custom-css') applyStyle();
  /* The card rule is in the sheet only while the switch is on -- see
     CHAT_CARDS in src/style.js -- so moving it is a redraw and not a class. */
  if (key === 'view.chat-cards') applyStyle();
  /* The accent is read from disk once and kept; turning this off has to drop
     what was found, or the palette keeps the colour it was given. */
  if (key === 'view.follow-desktop-accent') { accentFromDesktop = undefined; applyStyle(); }
  /* The shield reads its four switches once, into its own fields, so that
     isBlurred is a comparison and not four config lookups per focus change --
     which means a switch moved here has to be handed to it. */
  if (key.startsWith('privacy.')) {
    shield.manualStealth = !!config.get('privacy.stealth');
    shield.autoBlur = config.get('privacy.auto-blur') === true;
    shield.hoverReveal = config.get('privacy.hover-reveal') !== false;
    shield.blurContacts = config.get('privacy.blur-contacts') !== false;
    applyShield();
  }
  if (key.startsWith('shortcuts.')) wireGlobalKeys({ ask: key === 'shortcuts.global' && value === true });
  if (key.startsWith('behaviour.spellcheck')) for (const ses of allSessions()) applySpellcheck(ses);
  /* The media card is registered on a bus name, and a name is taken or it is
     not -- there is no half of it to change in place, so this is the one switch
     here that asks for a restart. */
  if (key === 'behaviour.mpris') return { ok: true, restart: true };
  /* Chromium reads both of these before any of this runs, so there is nothing
     to apply until the client is started again. */
  if (key.startsWith('system.')) return { ok: true, restart: true };

  /*
   * A font change, and the only honest answer to "does this need a restart".
   *
   * Almost all of it does not: the faces are a stylesheet, and a stylesheet
   * goes into a page that is already open -- a family, a size, a weight all
   * land on the conversation while it is being looked at. What cannot is the
   * fontconfig document. Every process that draws text reads that file once, at
   * startup, and it is what answers for the text the page names no family for
   * at all and for the client's own windows. So the file is rewritten now, and
   * whether it CHANGED is what the caller is told: changed, and there is a part
   * of the screen a restart would finish; unchanged, and there is nothing left
   * to do and nothing worth interrupting anybody for.
   */
  if (key.startsWith('fonts.') || key === 'view.font' || key === 'view.force-font') {
    const written = configureFonts();
    applyStyle();
    return { ok: true, restart: !!written.changed };
  }
  return { ok: true, restart: false };
};

/* What the client's own small windows -- Settings, Fonts, About -- have in
   common: no frame, and on Wayland, rounded corners of their own. A frameless
   window has no frame for the desktop to round, so it came out square except
   on a desktop that rounds every window itself. Transparent, it lets the page
   draw its own shape -- see `:root.rounded` in src/window.css, which the
   preload switches on when it is handed --rounded-panel.

   Only on Wayland. There a frameless window never had a shadow to lose: the
   compositor draws none for a client. On X11 it does, for an opaque window
   only -- measured in a nested GNOME 50 shell, a transparent panel came up
   rounded and with no shadow at all -- and a desktop that rounds its windows,
   the owner's among them, rounds this one as it is. So X11 keeps the opaque
   window it had. Shown once the page has painted either way, so an empty
   rectangle is never put up first.

   roundedCorners is off because the page already draws the corners. Electron
   43 started rounding frameless windows on Linux by itself, and a second
   rounding over the page's own would clip its edge. Electron 40 ignored the
   option on Linux, so this keeps the shape the panels always had. */
const panelWindow = () => onWayland
  ? { frame: false, transparent: true, backgroundColor: '#00000000', show: false,
      roundedCorners: false }
  : { frame: false, backgroundColor: nativeTheme.shouldUseDarkColors ? '#111b21' : '#f0f2f5',
      show: false, roundedCorners: false };

/* A GNOME rounding extension can keep the half-resolution X11 surface
   from the opening zoom until the next repaint. The zoom ended around
   172ms after show on the affected desktop. Allow for a late start too. */
const REDRAW_AFTER_SHOWN_MS = [200, 320, 700];
const redrawWhenShown = panel => {
  panel.on('show', () => {
    for (const delay of REDRAW_AFTER_SHOWN_MS) {
      setTimeout(() => {
        if (!panel.isDestroyed() && panel.isVisible()) panel.webContents.invalidate();
      }, delay);
    }
  });
};
/* The first of the desktop's languages that the client has, not just the first
   -- see pickLocale in src/i18n.js. */
const desktopLocale = () => pickLocale([...app.getPreferredSystemLanguages(), app.getLocale()]);
/* What a banner calls the kind of thing that came, in the same language. */
const inWords = mark => markWords(desktopLocale(), mark);
const panelArguments = () => [
  `--panel-locale=${supportedLanguage(desktopLocale())}`,
  ...(onWayland ? ['--rounded-panel'] : []),
];

const panelPlacement = (section, width, height) => {
  if (onWayland) return { ...clampToScreen(width, height), center: true };
  const area = electronScreen.getPrimaryDisplay().workArea;
  return restoredPlacement(section, width, height, fitWindow) ||
    fitWindow(centeredBounds(width, height, area), area);
};

const rememberPanelPlacement = (panel, section) => {
  panel.on('close', () => {
    if (!canRememberPlacement() || !panel.isVisible() || panel.isMinimized()) return;
    const bounds = panel.getBounds();
    const display = electronScreen.getDisplayMatching(bounds);
    const position = {
      [`${section}.x`]: String(bounds.x),
      [`${section}.y`]: String(bounds.y),
      [`${section}.display-id`]: String(display.id),
    };
    const changed = Object.entries(position).filter(([key, value]) => config.get(key) !== value);
    if (!changed.length) return;
    for (const [key, value] of changed) config.set(key, value);
    config.save();
  });
};

/* Answers with the window, so a caller that wants to look at it -- the debug
   rig, which cannot press Ctrl+, -- has something to look at. */
const openSettings = () => {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return settingsWin;
  }

  /* An ordinary window, not one as tall as the screen. This used to be sized to
     the panel -- tall enough that every switch fitted without a scroll -- which
     on a laptop meant a column of settings from the top of the work area to the
     bottom of it for a handful of switches. The panel scrolls; a window this
     size is what the owner asked for, and it is what the settings window of
     anything else on the desktop looks like. */
  const settingsFont = uiFont();
  settingsWin = new BrowserWindow({
    ...panelPlacement('settings-window', 560, 660),
    resizable: false,
    ...panelWindow(),
    title: createTranslator(desktopLocale())('{{title}} Settings', { title: TITLE }),
    icon: appIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'settings-preload.js'),
      additionalArguments: panelArguments(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      /* The desktop's font here as well, so the client's own window does not
         arrive in Chromium's default while the page beside it is drawn in the
         family the user chose. This covers whatever falls through to a generic
         family; settings.html is told the name outright and puts it first. */
      defaultFontFamily: {
        standard: settingsFont, sansSerif: settingsFont, serif: settingsFont,
      },
    },
  });

  Menu.setApplicationMenu(null);
  settingsWin.loadFile(path.join(__dirname, 'settings.html'));

  redrawWhenShown(settingsWin);
  settingsWin.once('ready-to-show', () => {
    settingsWin.show();
    settingsWin.focus();
  });

  rememberPanelPlacement(settingsWin, 'settings-window');

  settingsWin.on('closed', () => {
    settingsWin = null;
  });

  return settingsWin;
};

/*
 * The fonts, in a window of their own.
 *
 * They were the bottom half of the settings, and the tray's Fonts item opened
 * that window scrolled to them -- which is a window opened at something rather
 * than a window for it. The owner asked for the second: "Fonts…" opens the
 * fonts. So the section moved out whole, into a window that is the same
 * furniture (src/window.css, src/settings-preload.js, the same `settings:get`
 * answer) with nothing else in it.
 *
 * Taller than the settings window because there is more in it -- two scripts,
 * five controls and a preview each -- and still not as tall as a screen.
 */
const openFonts = () => {
  if (fontsWin && !fontsWin.isDestroyed()) {
    fontsWin.show();
    fontsWin.focus();
    return fontsWin;
  }

  const settingsFont = uiFont();
  fontsWin = new BrowserWindow({
    ...panelPlacement('fonts-window', 560, 720),
    resizable: false,
    ...panelWindow(),
    title: createTranslator(desktopLocale())('{{title}} Fonts', { title: TITLE }),
    icon: appIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'settings-preload.js'),
      additionalArguments: panelArguments(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      defaultFontFamily: {
        standard: settingsFont, sansSerif: settingsFont, serif: settingsFont,
      },
    },
  });

  Menu.setApplicationMenu(null);
  fontsWin.loadFile(path.join(__dirname, 'fonts.html'));

  redrawWhenShown(fontsWin);
  fontsWin.once('ready-to-show', () => {
    fontsWin.show();
    fontsWin.focus();
  });

  rememberPanelPlacement(fontsWin, 'fonts-window');

  fontsWin.on('closed', () => {
    fontsWin = null;
  });

  return fontsWin;
};

/* ------------------------------------------------------ about, and updates */

/*
 * What the last check found, or the reason it could not be made. Kept for the
 * life of the process rather than written down: it is a fact about a web page,
 * and one that a fresh start is welcome to ask again.
 */
let lastUpdate = null;
/* When that answer came back, so the About window can decide whether it is
   worth asking again as it opens. */
let lastUpdateAt = 0;
let checking = false;
const waitingOnCheck = [];

/* Which version is being asked about. The debug rig can put a lower one here so
   that the half of this which only happens when a release is out -- the wording
   in the tray, the button that goes to the site -- can be looked at on a machine
   that is already up to date. */
let pretendVersion = null;
const currentVersion = () => pretendVersion || app.getVersion();

/*
 * One check at a time, whoever asked for it. The menu, the About window and the
 * one that runs by itself all come through here, and a second caller arriving
 * mid-flight waits for the answer already on its way instead of spending another
 * request against an hourly limit of sixty.
 */
const checkForUpdates = done => {
  if (done) waitingOnCheck.push(done);
  if (checking) return;
  checking = true;

  updates.check(currentVersion(), (err, found) => {
    checking = false;
    lastUpdate = err ? { current: currentVersion(), error: err.message } : found;
    lastUpdateAt = Date.now();
    console.log('update: %s', err ? `could not ask (${err.message})`
      : found.newer ? `${found.latest} is out, and this is ${found.current}`
      : `${found.current} is the latest release`);

    /* The tray item says what was found, and the About window redraws if it is
       open -- neither of them asked, and both of them show it. */
    if (tray) tray.refreshUpdate();
    if (aboutWin && !aboutWin.isDestroyed()) {
      aboutWin.webContents.send('about:changed', { update: lastUpdate });
    }

    for (const waiting of waitingOnCheck.splice(0)) waiting(lastUpdate);
  });
};

/* Where each of the About window's links goes, decided here rather than in the
   page: what crosses the bridge is a name, so nothing the page could be talked
   into saying puts an address of its own in front of the browser. */
const SITES = {
  site: updates.SITE,
  /* The section that spells the upgrade out per distribution -- which is the
     honest answer for a client installed from a package repository. */
  update: `${updates.SITE}#update`,
  source: `https://github.com/${updates.REPO}`,
};

const openSite = where => {
  const url = SITES[where] || SITES.site;
  console.log('opening %s', url);
  shell.openExternal(url).catch(e => console.warn('could not open %s: %s', url, e.message));
};

/* Set when the About window is opened by the tray's "Check for Updates", and
   read once by the page as it loads: the window opened to answer a question, so
   it starts asking it without being pressed. */
let aboutShouldCheck = false;

/* Answers with the window, like openSettings, so the debug rig has something to
   measure. */
const openAbout = ({ checkNow = false } = {}) => {
  if (aboutWin && !aboutWin.isDestroyed()) {
    aboutWin.show();
    aboutWin.focus();
    if (checkNow) aboutWin.webContents.send('about:changed', { checkNow: true });
    return aboutWin;
  }

  aboutShouldCheck = checkNow;
  const aboutFont = uiFont();
  aboutWin = new BrowserWindow({
    ...panelPlacement('about-window', 430, 610),
    resizable: false,
    ...panelWindow(),
    title: createTranslator(desktopLocale())('About {{title}}', { title: TITLE }),
    icon: appIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'about-preload.js'),
      additionalArguments: panelArguments(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      defaultFontFamily: {
        standard: aboutFont, sansSerif: aboutFont, serif: aboutFont,
      },
    },
  });

  Menu.setApplicationMenu(null);
  aboutWin.loadFile(path.join(__dirname, 'about.html'));

  redrawWhenShown(aboutWin);
  aboutWin.once('ready-to-show', () => {
    aboutWin.show();
    aboutWin.focus();
  });

  rememberPanelPlacement(aboutWin, 'about-window');

  aboutWin.on('closed', () => {
    aboutWin = null;
  });

  return aboutWin;
};

const fontFaceCss = () => forcingFont()
  ? style.fontFaces(pageFontStack || fonts.REPLACED.join(','), chosenFonts()) : '';

/* What the page is drawn with. Lifted out of applyStyle because a call moved
   into a window of its own is a second page of WhatsApp's, and it is this
   client's font it should be drawn in too. `into` keeps what that page was
   last drawn with: an account's page, or a popup's own record. `blur` is what
   covers it. */
const styleSheet = (into, blur = shield.isBlurred() ? privacy.PRIVACY_CSS : '') => {
  const wanted = {
    fontSize: config.get('view.font-size'),
    chatCards: !!config.get('view.chat-cards'),
  };
  /* What the last sheet said, so this one can contradict it. A sheet inserted at
     user origin cannot be removed again -- see style.js -- so a switch turned
     off is a rule that has to be written, not one that can be left out. */
  const sheet = style.build(wanted, into.drawnWith);
  into.drawnWith = wanted;
  /* Every #main in it reaches a conversation on its way out as well: see
     alsoClosing in src/style.js. */
  return style.alsoClosing([
    sheet,
    /*
     * The blur rules, and only while something is actually blurred.
     *
     * They used to live in the sheet permanently, with a class on <body>
     * switching them on, so that Ctrl+Alt+P took effect in the frame it was
     * pressed. That is wrong, and measurably so: Chromium matches right to
     * left, so each of them is tried on every name and picture on the page on
     * every style recalc, whether or not `body.wa-privacy-active` is there at
     * the far end to make the rule apply. With the :has() some of them had
     * then, on a chat list that redraws constantly, that was 3.5x the style
     * cost of the same page without them, bought for a feature that is
     * switched off.
     *
     * Now the sheet is redrawn when the shield turns on or off. The class still
     * goes on first, so the page is never left half-covered.
     */
    /* The palette, when one has been chosen. Nineteen rules, most of them
       writing WhatsApp's own custom properties on :root rather than restyling
       its elements -- which is why this one can sit in the sheet permanently
       and the blur above cannot. */
    themes.getWebThemeCss(config.get('view.theme') || 'system', desktopAccent()),
    blur,
    /* Last, so an owner who has written a rule gets it -- including over the
       font and the blur above. Read from disk on every draw rather than cached,
       because the file changing is the one thing that has to be picked up, and
       a stylesheet is never big enough for that to be worth avoiding. */
    customCss(),
  ].filter(Boolean).join('\n'));
};

/* The owner's own sheet, or nothing. A file that cannot be read is not worth a
   dialog -- it is a file they are editing, and the next save will say. */
const customCss = () => {
  if (!config.get('view.custom-css')) return '';
  try {
    return fs.readFileSync(CUSTOM_CSS_PATH, 'utf8');
  } catch (e) {
    return '';
  }
};

/*
 * Redraw the page when that file is saved.
 *
 * The directory is watched rather than the file. Most editors save by writing a
 * temporary file and renaming it over the original, which replaces the inode
 * the watch was placed on; inotify does keep firing across that here, but the
 * directory is the thing that is actually stable, and it is also what catches
 * the file being created for the first time -- a watch on a path that does not
 * exist yet cannot be placed at all.
 *
 * Debounced, because one save arrives as several events.
 */
let cssWatcher = null;
const watchCustomCss = () => {
  if (cssWatcher) return;
  const dir = path.dirname(CUSTOM_CSS_PATH);
  const name = path.basename(CUSTOM_CSS_PATH);
  let settle = null;
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    cssWatcher = fs.watch(dir, (event, changed) => {
      if (changed && changed !== name) return;
      clearTimeout(settle);
      settle = setTimeout(() => {
        console.log('style: custom.css changed, drawing again');
        applyStyle();
      }, 120);
    });
  } catch (err) {
    console.warn('style: cannot watch %s (%s); custom.css needs a restart', dir, err.message);
  }
};

/* Written on the first ask rather than at install, so a config directory that
   has never been looked at stays empty. The examples are commented out with one
   level of comment only: CSS has no nested comments, and a /* inside a /* ends
   at the first *\/ -- which is how a sample file can take the rules under it
   with it. */
const CUSTOM_CSS_TEMPLATE = `/* Your own rules for WhatsApp Web.
 *
 * This file is read last, so what is here wins over everything the client
 * draws -- including the font and the privacy blur. Saving it redraws the
 * page; there is nothing to restart.
 *
 * Turn it on in Settings, or with \`custom-css = true\` under [view].
 */

/* A shorter row in the chat list:
#pane-side [role="row"] { height: 60px !important; }
*/

/* No pictures in the chat list:
#pane-side [role="gridcell"] img { display: none !important; }
*/
`;

const openCustomCss = async () => {
  try {
    if (!fs.existsSync(CUSTOM_CSS_PATH)) {
      fs.mkdirSync(path.dirname(CUSTOM_CSS_PATH), { recursive: true, mode: 0o700 });
      fs.writeFileSync(CUSTOM_CSS_PATH, CUSTOM_CSS_TEMPLATE, { mode: 0o644 });
    }
    await shell.openPath(CUSTOM_CSS_PATH);
  } catch (err) {
    console.warn('style: could not open %s (%s)', CUSTOM_CSS_PATH, err.message);
  }
};

/*
 * What the switchable rules hang off, written onto the page's root element.
 *
 * This exists because removeInsertedCSS does not remove a sheet inserted at
 * user origin -- measured, and written down in src/style.js. The client builds
 * a fresh sheet on every change and the newest declaration wins, so swapping
 * one palette for another has always worked. Turning something OFF never did:
 * the new sheet says nothing, and nothing cannot beat a declaration that is
 * still in the page.
 *
 * Both reports were that fault. "عملت oled black بعد كده رجعت لل default
 * مرجعش" -- the config said system while the page still answered Nord's
 * #2e3440 -- and the cards switch, which went off in the window and left the
 * cards exactly where they were. One cause, one fix.
 *
 * So every rule that can be switched off names a mark here, and taking it off
 * is clearing an attribute: every stale copy stops matching at once, however
 * many sheets the session has piled up. It is the privacy shield's own shape --
 * `body.wa-privacy-active` is there for precisely this reason -- generalised to
 * the two switches that had been written as though a sheet could be withdrawn.
 *
 * Unconditional rules are not marked and must not be: the Arabic clip, the bidi
 * rules and the motion are in every build, so there is nothing to take off and
 * a mark would only be an ancestor to match against.
 */
const markPage = async (page, onlyIfBare = false) => {
  if (!alive(page)) return;
  const theme = config.get('view.theme') || 'system';
  const marks = {
    ...themes.markFor(theme, desktopAccent()),
    cards: config.get('view.chat-cards') ? 'on' : null,
  };
  const attributes = {
    [themes.MARK]: marks.theme,
    [themes.ACCENT_MARK]: marks.accent,
    [style.CARDS_MARK]: marks.cards,
  };
  try {
    await page.contents.executeJavaScript(`(() => {
      const want = ${JSON.stringify(attributes)};
      const root = document.documentElement;
      /* Marked already: this is the call that runs BEFORE the sheet, and the
         page is mid-session. Leave it alone -- see the note below. */
      if (${!!onlyIfBare} && Object.keys(want).some(name => root.hasAttribute(name))) return;
      for (const [name, value] of Object.entries(want)) {
        if (value === null) root.removeAttribute(name);
        else root.setAttribute(name, value);
      }
    })();`);
  } catch (e) { /* the page navigated; the next load marks it again */ }
};

const drawStyle = async page => {
  if (!alive(page)) return;
  const family = uiFont();
  const css = styleSheet(page);

  /* Every sheet, not just the last one: a key that fails to come out is worth
     saying so about, because what it leaves behind is a rule the user cannot
     get rid of from Settings. */
  /*
   * Marked before the sheet as well as after it, and the two calls are not the
   * same call twice.
   *
   * AFTER is what a switch needs. Moving from one palette to another, the new
   * rules have to be in the page before the mark names them, or there is a gap
   * where the old palette has been disowned and the new one has not arrived --
   * a flash of WhatsApp's own grey on every change.
   *
   * BEFORE is what a LOAD needs, and it is the same gap the other way round: on
   * a fresh page the sheet lands first and is inert until the mark follows it
   * one IPC round trip later, which is a flash of WhatsApp's grey at every
   * start. So this one runs only while the page carries no mark at all, which
   * is true after a load and never true mid-session.
   */
  await markPage(page, true);

  const stale = page.cssKeys;
  page.cssKeys = [];
  for (const key of stale) {
    try {
      await page.contents.removeInsertedCSS(key);
    } catch (e) { /* the page navigated; the old sheet went with it */ }
  }

  /* User !important beats the page's property declarations. Font-face aliases
     have a separate author sheet because downloaded author faces win over
     user-origin faces, irrespective of !important on ordinary properties. */
  if (css) page.cssKeys.push(await page.contents.insertCSS(css, { cssOrigin: 'user' }));
  page.contents.send('wa:font-faces', fontFaceCss());

  /* And then what the switchable rules hang off, AFTER the sheet rather than
     before it -- the same order, and for the same reason, as applyShield on
     load: put the marks on first and there is a frame where they name a palette
     whose rules are not in the page yet. */
  await markPage(page);
  /* Kept reachable so the scroll probe can measure the page without it. The
     probe measures the window's own page, the first account's. */
  if (page.id === MAIN) {
    require('./main-css.js').track(win, () => page.cssKeys[page.cssKeys.length - 1] || null,
                                   key => { page.cssKeys = key ? [key] : []; });
  }
  console.log('drawing %sin %s at %dpx%s', page.id === MAIN ? '' : 'another account ', family,
              config.get('view.font-size'),
              pageFontStack ? '' : ' (waiting for the page to say what it asks for)');
};

/* One at a time, per page. Inserting a stylesheet and taking the old one out is
   two round trips to the renderer, and a second call arriving in between is
   what left two sheets in the page. With no page named, every page is redrawn:
   a setting is the same setting for every account. */
const applyStyle = page => {
  if (!page) return Promise.all([...pages.values()].map(applyStyle));
  page.styling = page.styling.catch(() => {}).then(() => drawStyle(page));
  return page.styling;
};

/* What every account's page is made with: the window's own, and each view laid
   over it for another account. One function, so an account added later is the
   same page in every respect but its session. */
const pagePreferences = () => {
  const family = uiFont();
  return {
    preload: path.join(__dirname, 'preload.js'),
    /* Off so the preload can hand the page script the same world WhatsApp's
       own code runs in, at document-start. Node stays out of the page:
       nodeIntegration is off and the preload puts nothing on window. */
    contextIsolation: false,
    nodeIntegration: false,
    sandbox: false,
    spellcheck: !!config.get('behaviour.spellcheck'),
    /* The tone this client plays for its own banners goes through the page,
       and Chromium blocks audio from a page the user has not interacted with
       yet -- which a window sitting in the tray never has. */
    autoplayPolicy: 'no-user-gesture-required',
    /* A page takes the keyboard by loading, on screen or not. With two
       accounts, nothing typed after a start or an outage reached the one in
       front until the window was clicked: the one behind it, loading last, had
       the keyboard. It is given here instead, to the page that comes forward --
       see focusFront. */
    focusOnNavigation: false,
    /* Chromium picks its default families from fontconfig, which answers with
       the system default rather than the font chosen for the desktop. The user
       stylesheet is what actually draws the page, but these decide what
       anything the sheet does not reach falls back to. */
    defaultFontFamily: { standard: family, sansSerif: family, serif: family },
    defaultFontSize: config.get('view.font-size'),
    /* Keep normal visibility handling while the local connection page paints.
       Disabling throttling before its failed-navigation round trip can leave
       its surface blank under Xvfb. The loaded web client opts out below so
       WhatsApp and the chat watcher keep running in the tray -- and an account
       that is not on screen keeps running behind the one that is. */
    backgroundThrottling: true,
  };
};

const pageBackground = () => (nativeTheme.shouldUseDarkColors ? '#0b141a' : '#ffffff');

/* And what most of a page is once WhatsApp is up in it: the palette's ground, or
   WhatsApp's own. */
const pageGround = () => {
  const { theme } = themes.markFor(config.get('view.theme'));
  if (theme) return themes.THEMES[theme].bg;
  return nativeTheme.shouldUseDarkColors ? '#161717' : '#ffffff';
};

const groundInFront = () => (lockView ? lockGround() : pageGround());

/* What hides the page while the window jumps to another size, as it does when it
   is maximised: see src/curtain.js. */
const curtain = curtains.create({
  View,
  front: () => {
    const contents = inFront();
    return contents && !contents.isDestroyed() ? { contents, ground: groundInFront() } : null;
  },
  wanted: () => curtains.fadesOn() && !systemPreferences.getAnimationSettings().prefersReducedMotion,
  still: () => paintBehind(),
  trace: (...args) => debug.trace(...args),
});

/* A page's way back from a failed or half-finished load. Each account has its
   own: the network is one network, but a WhatsApp that came up half-loaded
   came up half-loaded in one page and not in the others. */
const attachConnection = page => {
  const ses = page.contents.session;
  page.connection = connectionPage.attach(page.host, {
    url: WHATSAPP_URL,
    file: path.join(__dirname, 'connection.html'),
    ipcMain,
    /* Whether the network reaches WhatsApp -- or the one file of it a broken
       start lost -- which any answer from it says. A 4xx is still WhatsApp
       answering: a HEAD without a browser's headers gets a 400. Only a server
       in trouble is worth waiting out. */
    probe: async (signal, target = WHATSAPP_URL) =>
      await connectionPage.ask(ses, target, signal, AbortSignal.timeout(10000)) < 500,
    /* The request that goes along with WhatsApp's own attempt to connect. No
       limit on this one: it is there to be dropped with the network. */
    beside: () => connectionPage.ask(ses, WHATSAPP_URL),
  });
  /* What the boot watch in connection.js reads: requests of this page's own
     that never got an answer, and the ones that later did. Electron keeps one
     listener per event per session, and each account has a session of its own,
     so these are the only ones on it. */
  const pageId = page.contents.id;
  const ownHosts = { urls: ['https://web.whatsapp.com/*', 'https://static.whatsapp.net/*'] };
  ses.webRequest.onErrorOccurred(ownHosts, details => {
    if (details.webContentsId === pageId && page.connection) page.connection.resourceFailed(details);
  });
  ses.webRequest.onCompleted(ownHosts, details => {
    if (details.webContentsId === pageId && details.statusCode < 400 && page.connection)
      page.connection.resourceLoaded(details);
  });
};

const createWindow = () => {
  const width = config.get('window.width');
  const height = config.get('window.height');
  const restored = restoredPlacement('window', width, height, fitMainWindow);
  openMaximized = config.get('window.maximized') === true;
  normalBounds = smallerThanScreen(restored || clampToScreen(width, height));
  given = { asked: normalBounds, got: null };
  const made = madeBounds(openMaximized, normalBounds, restored);

  win = new BrowserWindow({
    ...made,
    minWidth: MAIN_MIN_WIDTH,
    minHeight: MAIN_MIN_HEIGHT,
    title: TITLE,
    icon: appIcon,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: pageBackground(),
    webPreferences: pagePreferences(),
  });

  Menu.setApplicationMenu(null);
  /* The first account's page is the window's own. */
  const page = makePage(MAIN, win.webContents, null);
  pages.set(MAIN, page);
  shown = page;
  attachConnection(page);
  /* Waking from suspend and opening the window are both moments the owner is
     about to look: whatever is waiting for the network is tried now, in every
     account. */
  const retryAll = () => { for (const one of pages.values()) if (one.connection) one.connection.retryNow(); };
  powerMonitor.on('resume', retryAll);
  /* And a WhatsApp that did load is told, so that it gives up a connection it was
     still making when the machine slept -- see src/page/reconnect.js (issue #32). */
  powerMonitor.on('resume', () => {
    for (const one of pages.values()) if (alive(one)) one.contents.send('wa:woke');
  });
  win.on('show', retryAll);

  /* ------------------------------------------------------ closing and hiding */

  win.on('close', event => {
    keepWindowState();
    /* Closing the window is not quitting: the client stays connected in the tray
       and messages keep arriving. Ctrl+Q, and the tray's own Quit, are the two
       ways out. */
    if (!quitting && config.get('behaviour.close-to-tray')) {
      event.preventDefault();
      hideWindow();
    }
  });

  for (const event of ['show', 'restore', 'move', 'resize', 'maximize', 'unmaximize']) {
    win.on(event, keepSoon);
  }
  win.on('unmaximize', wayBack.left);

  win.on('minimize', event => {
    if (config.get('behaviour.minimize-to-tray')) {
      event.preventDefault();
      hideWindow();
    } else {
      pushFocus();
    }
  });

  for (const event of ['show', 'hide', 'focus', 'blur', 'restore']) win.on(event, pushFocus);

  /* The other accounts' pages are views, and a view does not follow the window
     it is in: it is told its size, every time the window's changes. */
  for (const event of ['resize', 'maximize', 'unmaximize', 'enter-full-screen',
                       'leave-full-screen', 'restore', 'show']) win.on(event, layoutViews);
  /* And when the client area changes without the window saying so -- the
     title bar a compositor adds after a maximise. See layoutViews. */
  win.contentView.on('bounds-changed', layoutViews);
  /* After them, because what it waits for is a page at the size it was given. */
  curtain.hangIn(win);
  win.on('resize', curtain.resized);
  win.contentView.on('bounds-changed', curtain.resized);
  win.on('show', paintBehind);
  /* And the keyboard goes back to the lock, or to the account on screen, when
     the window comes back, rather than to the window's own page underneath. */
  win.on('focus', () => { if (lockView || (shown && shown.view)) focusFront(); });

  traceWindowState();

  win.once('ready-to-show', () => {
    if (!hidden) showWindow('the client started');
    pushFocus();
  });

  wirePage(page);
  page.connection.start();
};

/* ------------------------------------------------------------- the page */

/* The pointer crossing the window on its way to another is nobody using this
   one. */
const CROSSING = new Set(['mouseMove', 'mouseEnter', 'mouseLeave']);

/* Everything a page of WhatsApp's needs from this process, whichever account it
   is signed in to. */
const wirePage = page => {
  const contents = page.contents;

  /* Reading is using it too, and may be nothing but the wheel. */
  contents.on('input-event', (event, input) => {
    if (!CROSSING.has(input.type) || (win && !win.isDestroyed() && win.isFocused())) lock.recordActivity();
  });

  contents.on('before-input-event', (event, input) => {
    /* Behind the lock no key is meant for WhatsApp, and least of all a passcode
       that ends in Enter with a chat open. */
    if (lock.isLocked) { event.preventDefault(); focusFront(); return; }
    if (input.type === 'keyDown') lock.recordActivity();
    /* Every key here is read through shortcutKey, so it is the same key on the
       Arabic layout -- where these type و, ح and م -- as on a Latin one. */
    if (input.type === 'keyDown' && (input.control || input.meta) && shortcutKey(input) === ',') {
      event.preventDefault();
      openSettings();
      return;
    }
    onPrivacyKey(event, input);
  });

  contents.on('did-finish-load', async () => {
    if (whatsNewPage === page) whatsNewPage = null;
    /* Not the local page, and not Chromium's error page either: that one finishes
       loading too, under WhatsApp's address. A link waits for WhatsApp, and so
       do the styles, the zoom and background throttling. */
    if (!page.connection || !page.connection.isWhatsApp()) return;
    contents.setBackgroundThrottling(false);
    page.loadedAt = Date.now();
    if (page.pendingLink) page.pendingLink.told = false;
    handLink(page);
    /* The rail first: it is the one thing on this page the owner may be about
       to reach for, and it costs nothing to draw. */
    sendAccounts(page);
    /* An account loaded behind another is behind from the start: it has the
       entrance to stand ready for, and the chat it would close has not been
       opened. See leave in src/page/navigation.js. */
    if (page !== shown) contents.send('wa:account-leave', null);
    await applyStyle(page);
    /* After the sheet, because the classes are what the sheet's rules hang off:
       put on first and they would sit on a page with nothing to apply. A reload
       is the other reason this is here -- the body is new, and whatever the
       shield was holding has to go back on it, which is what `force` says. */
    applyShield(true, page);
    contents.setZoomFactor(Number(config.get('view.zoom')) || 1);
    contents.send('wa:config', {
      notifications: !!config.get('notifications.enabled'),
      downloadStickers: config.get('media.download-stickers') !== false,
      hideControlsWhenPaused: config.get('media.hide-controls-when-paused') !== false,
      muteSendTone: !config.get('notifications.outgoing-sound'),
      /* One event, one sound, and the same one either way round: the client
         plays the desktop's tone for a message arriving whether the window is in
         front or in the tray, so the page's own tone is silenced. */
      mutePageTone: !config.get('notifications.whatsapp-sound'),
    });

    /* The tone is handed over once and kept in the page, decoded, so raising it
       later costs nothing. */
    if (config.get('notifications.sound')) {
      const tone = sound.tone();
      if (tone) contents.send('wa:tone', tone);
    }
    pushFocus();
  });

  contents.on('render-process-gone', (event, details) => {
    console.warn('the page went away (%s); reloading', details.reason);
    if (details.reason !== 'clean-exit' && alive(page)) contents.reload();
  });

  contents.on('did-stop-loading', () => {
    /* A link in the page is followed from inside the navigation it started, and
       that navigation is refused rather than finished: this is where it ends. */
    if (listening(page)) handLink(page);
    if (page === shown && win && !win.isDestroyed()) offerWhatsNew(windowOnScreen() && win.isFocused());
  });

  contents.on('page-title-updated', (event, title) => {
    event.preventDefault();
    onTitle(page, title);
  });

  /* WhatsApp loads its page again to sign out, and says so in the address. */
  contents.on('did-navigate', (event, url) => {
    if (/^https:\/\/web\.whatsapp\.com\/[^#]*[?&]post_logout=1(?:[&#]|$)/.test(url)) accountSignedOut(page);
  });

  /* Links open in the desktop's browser. Anything that is not WhatsApp itself is
     not this client's to show: it has no address bar to tell the user where they
     have ended up.
   *
   * The client's own pages are the exception, and refusing them was a bug with a
   * dialog attached: "Move to new window" in a call is a window.open, and a page
   * handed null back from one reads that as the browser blocking pop-ups and
   * says exactly that. So WhatsApp gets the window it asked for -- in the same
   * session as the page that asked, which is what a window it opens shares. */
  contents.setWindowOpenHandler(({ url, features }) => {
    if (!isOwnPage(url)) {
      openExternally(url);
      return { action: 'deny' };
    }
    const link = links.from(url);
    if (link?.catalog || link?.product || link?.channel) {
      openLink(link, 'a link in the page');
      return { action: 'deny' };
    }
    return { action: 'allow', overrideBrowserWindowOptions: popupOptions(features) };
  });

  contents.on('did-create-window', adoptPopup);

  contents.on('context-menu', (event, params) => showContextMenu(contents, params));

  contents.on('will-navigate', (event, url) => {
    /* A link this file knows how to act on is acted on, even when isWhatsApp
       would have waved it through: chat.whatsapp.com ends in whatsapp.com and is
       still the invite page rather than the client, and letting the window
       navigate to it would put a page with a "Download" button and no address
       bar where the chat list was, with no way back.
     *
     * The client's own pages are asked about first and are not answered for,
     * with one exception. Not because one would arrive here -- loadURL does not
     * raise will-navigate -- but because `/accept?code=` is a link this file
     * recognises AND the URL openGroupInvite loads, and a route from one to the
     * other is a loop waiting for the day some navigation does come through.
     * Catalogue, product and channel links can open in place. Their fallback
     * navigation uses loadURL, which does not raise will-navigate. */
    const link = links.from(url);
    if (link && (!isOwnPage(url) || link.catalog || link.product || link.channel)) {
      event.preventDefault();
      openLink(link, 'a link in the page');
      return;
    }
    if (isWhatsApp(url)) return;
    event.preventDefault();
    openExternally(url);
  });

  contents.on('before-input-event', (event, input) => onKey(page, event, input));
};

const isWhatsApp = url => {
  if (!url) return true;
  if (url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('about:')) return true;
  try {
    const host = new URL(url).hostname;
    return host === 'web.whatsapp.com' || host.endsWith('.whatsapp.com') || host === 'whatsapp.com';
  } catch (e) {
    return false;
  }
};

/* Narrower than isWhatsApp, and deliberately so. faq.whatsapp.com is WhatsApp
   as well, and it is still a page for a browser rather than for a window of
   this client's: there is no address bar here and no way back. What this answers
   true for is the client itself, and the URLs a page of it opens that carry no
   origin of their own. */
const isOwnPage = url => {
  if (!url) return true;
  if (url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('about:')) return true;
  try {
    return new URL(url).hostname === 'web.whatsapp.com';
  } catch (e) {
    return false;
  }
};

/*
 * A link this client is not showing, handed to whatever does show it -- with one
 * exception. A wa.me link is a chat and a chat.whatsapp.com link is a group
 * invite, and sending the owner out to a browser so that the browser can hand
 * either straight back is a round trip nobody asked for. Those are opened here.
 * See src/links.js.
 */
const openExternally = url => {
  const link = links.from(url);
  if (link) { openLink(link, 'a link in the page'); return; }
  if (browsable(url)) shell.openExternal(url).catch(() => {});
};

/* What may be handed to the desktop at all. A link in a page is the page's to
   write, and xdg-open answers far more than a browser does -- file:, smb: and
   every scheme some application has claimed for itself. */
const browsable = url => /^(?:https?|mailto|tel):/i.test(String(url || ''));

/* A chat asked for before there was a page to ask, and the message that came
   with it, are held on the page they are for (see makePage). The message is held
   there rather than sent to the page and asked for back: it is this process's to
   type, and a channel the page can put words into is a channel that can be made
   to type them.
 *
 * A link goes to the account on screen. One clicked in a page was clicked in the
 * page on screen; one followed from the desktop is the owner asking for this
 * client, and the account they are looking at is the one they mean. */

const shopURL = shop => {
  const product = links.productOf(shop?.product);
  const owner = links.digitsOf(product ? shop.owner : shop?.catalog);
  if (!owner) return '';
  return WHATSAPP_URL + (product ? `product/${product}/${owner}` : `catalog/${owner}`);
};

/*
 * A link, followed: said to the page, or held until there is a page to say it to.
 *
 * A message sent to a window that is still loading, or that is showing the
 * connection page, is sent to nobody. That used to be asked once, of the first
 * page this client ever loaded, so a chat link or a group invite followed after
 * a Ctrl+R or while the network was down raised the window and did nothing else.
 *
 * One link is held and not a list: whoever follows two while they wait is on
 * their way to the second. The page waits from there for WhatsApp's own modules,
 * which take a few seconds more.
 *
 * And it is held until the page says WhatsApp has it, because those are seconds
 * in which the page can be loaded again: by src/connection.js when the network
 * drops one of WhatsApp's own scripts, by WhatsApp for a new version of itself,
 * by a Ctrl+R. The link went with the page that had been told. Each page that
 * comes up is told once.
 */
const listening = page => !!page.loadedAt && !page.contents.isLoadingMainFrame() &&
  page.connection.isWhatsApp();

const handLink = page => {
  const link = page.pendingLink;
  if (!link || link.told) return;
  link.told = true;
  page.contents.send(link.channel, link.what);
};

const followLink = (page, channel, what) => {
  page.pendingLink = { channel, what, told: false };
  if (listening(page)) handLink(page);
  else debug.trace('link: held until the page has loaded');
};

/*
 * A chat, opened by phone number rather than by clicking a row in the list --
 * which is the only way to reach somebody who is not in it yet.
 *
 * The page does the work, through WhatsApp's own openChatWithContact, so this
 * costs no reload: measured on the live client, the conversation changed in
 * about a second with the URL still at web.whatsapp.com. The window is raised
 * first because a link followed from a browser is somebody asking for this
 * client, not for a chat to change behind a tray icon.
 */
const openLinkedChat = (chat, why) => {
  const page = shown;
  if (!chat || !win || win.isDestroyed() || !alive(page)) return;
  console.log('opening a chat with +%s%s (%s)', chat.phone,
              chat.text ? ' with a message ready to send' : '', why);
  showWindow('a link to a chat');
  page.pendingText = chat.text || '';
  followLink(page, 'wa:open-link', { phone: chat.phone, wantsText: !!page.pendingText });
};

/*
 * A group invite, put up where the client already is.
 *
 * The chunk that only /accept loads was the reason this used to be a reload, and
 * the page fetches that chunk itself now: see openInvite in src/page/inject.js
 * for what was measured. The dialog is WhatsApp's own, it comes up over the chat
 * list in about a second, and nothing is joined until the button in it is
 * pressed. The reload is still here, one message away, for the morning
 * WhatsApp's module names change.
 *
 * The window is raised first for the same reason a linked chat raises it: a link
 * followed from a browser is somebody asking for this client, not for a dialog
 * behind a tray icon.
 */
const openGroupInvite = (code, why) => {
  const page = shown;
  if (!code || !win || win.isDestroyed() || !alive(page)) return;
  console.log('opening a group invite (%s)', why);
  showWindow('a group invite');
  followLink(page, 'wa:open-invite', { code });
};

/*
 * A business's catalogue, or one product in it, opened the way WhatsApp opens
 * one: the chat with the business, and the catalogue in the drawer beside it.
 *
 * This is the link the report was about. A catalogue link reached this client
 * as `whatsapp://catalog/<number>`, which nothing here recognised, so the
 * window came up and stayed on whatever it was showing. The page does the work
 * through WhatsApp's own openChatAndCatalog -- see openShopInPlace in
 * src/page/inject.js -- with the "Starting chat" dialog up while the number is
 * looked up, exactly as WhatsApp Web shows it.
 */
const openShop = (shop, why) => {
  const page = shown;
  if (!shop || !win || win.isDestroyed() || !alive(page)) return;
  const what = shop.product ? { product: shop.product, owner: shop.owner } : { catalog: shop.catalog };
  if (what.product) console.log('opening a product in +%s\'s catalogue (%s)', what.owner, why);
  else console.log('opening +%s\'s catalogue (%s)', what.catalog, why);
  showWindow('a link to a catalogue');
  followLink(page, 'wa:open-shop', what);
};

/*
 * A channel, opened the way WhatsApp opens one from a link: the channel itself
 * when the account follows it, and WhatsApp's preview of it -- with its Follow
 * button -- when it does not, at the post the link named if it named one.
 *
 * Issue #27: a channel link from a browser raised the window on whatever it
 * was showing, because no channel shape was known to src/links.js. The page
 * does the work through WhatsApp's own parser and command -- see openChannel
 * in src/page/inject.js -- and WhatsApp's /accept page for the channel is the
 * reload kept behind it.
 */
const openChannel = (link, why) => {
  const page = shown;
  if (!link || !link.channel || !win || win.isDestroyed() || !alive(page)) return;
  const what = link.post ? { channel: link.channel, post: link.post } : { channel: link.channel };
  console.log('opening a channel%s (%s)', what.post ? ' at one of its posts' : '', why);
  showWindow('a link to a channel');
  followLink(page, 'wa:open-channel', what);
};

/* WhatsApp's own page for a channel link, built here from parts that are
   checked again: it is a URL this process loads. */
const channelURL = what => {
  const code = links.channelOf(what && what.channel);
  if (!code) return '';
  const post = what && /^\d{1,12}$/.test(String(what.post || '')) ? '&message_id=' + what.post : '';
  return 'https://web.whatsapp.com/accept?channel_invite_code=' + encodeURIComponent(code) + post;
};

/* Which of the five a link turned out to be. Everything that follows a link --
   the command line, a second copy's argv, macOS's event, a click in the page --
   comes through here so that the answer is decided in one place. */
const openLink = (link, why) => {
  if (!link) return;
  if (link.invite) openGroupInvite(link.invite, why);
  else if (link.catalog || link.product) openShop(link, why);
  else if (link.channel) openChannel(link, why);
  else openLinkedChat(link, why);
};

/* ----------------------------------------------------------------- popups */

/* WhatsApp opens one window of its own: the call, moved out of the chat list by
   "Move to new window". It comes through window.open on the client's own origin,
   so it is allowed -- and then it is this client's window to dress, because
   Chromium's default is an untitled box with Electron's icon and the wrong
   font. Each with what it is drawn with and how it is covered. */
const popups = new Map();

const popupOptions = features => {
  const family = uiFont();
  /* WhatsApp says how big it wants the window; a size of this client's choosing
     is only put on one that did not ask. */
  const sized = /(^|,)\s*(width|height)\s*=/i.test(features || '');
  return {
    ...(sized ? {} : { width: 480, height: 640 }),
    title: TITLE,
    icon: appIcon,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b141a' : '#ffffff',
    webPreferences: {
      /* Spelled out rather than left to what a child window inherits. The preload
         is not optional here: without it navigator.gpu stays, and that is a call
         window whose video comes through black -- see src/page/inject.js. The
         marker is how the preload tells this window from the client, which is a
         distinction the page cannot be trusted to make for it. */
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: ['--wa-popup'],
      contextIsolation: false,
      nodeIntegration: false,
      sandbox: false,
      autoplayPolicy: 'no-user-gesture-required',
      defaultFontFamily: { standard: family, sansSerif: family, serif: family },
      defaultFontSize: config.get('view.font-size'),
      /* Never throttled, and said out loud because a child window inherits what
         it is not told. This was tried the other way round for one build, on the
         theory that a call window has nothing that must keep running -- and a
         call window has the call. Wayland's compositor marks a window suspended
         the moment something covers it, Chromium throttles a suspended page when
         it is allowed to, and "switch to video" went from answering on the click
         to answering seconds later. */
      backgroundThrottling: false,
    },
  };
};

/*
 * The right-click menu, which Electron does not draw and a browser does.
 *
 * WhatsApp draws its own over a message: measured on the live page, a
 * right-click anywhere in the conversation -- on a bubble or on the wallpaper
 * between two of them -- is taken by the page and cancelled, so this is never
 * asked for there and WhatsApp's Reply/React/Forward menu is what opens. What
 * is left is everything the page does NOT answer for: the composer, the search
 * boxes, the window's own chrome, and every page a link opens in a popup. Those
 * had nothing at all, which is what the report was.
 *
 * The composer is the one that matters, so the menu is built around it. It is
 * also the only place the spell checker can be acted on: it is on by default
 * (behaviour.spellcheck) and draws its red underline, and without a menu there
 * was no way to see what it wanted instead.
 */
const showContextMenu = (contents, params) => {
  const t = createTranslator(desktopLocale());
  const flags = params.editFlags || {};
  const template = [];
  const rule = () => { if (template.length) template.push({ type: 'separator' }); };

  /* First, above the editing actions, the way every desktop puts them: what
     the underline is asking is the reason the menu was opened. */
  if (params.misspelledWord) {
    for (const word of params.dictionarySuggestions || [])
      template.push({ label: word, click: () => contents.replaceMisspelling(word) });
    if (!(params.dictionarySuggestions || []).length)
      template.push({ label: t('No spelling suggestions'), enabled: false });
    template.push({
      label: t('Add to dictionary'),
      click: () => contents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
    });
  }

  if (params.isEditable) {
    rule();
    template.push(
      /* Named here, because Electron's own names for its roles are English on
         every desktop. */
      { role: 'undo', label: t('Undo'), enabled: !!flags.canUndo },
      { role: 'redo', label: t('Redo'), enabled: !!flags.canRedo },
      { type: 'separator' },
      { role: 'cut', label: t('Cut'), enabled: !!flags.canCut },
      { role: 'copy', label: t('Copy'), enabled: !!flags.canCopy },
      { role: 'paste', label: t('Paste'), enabled: !!flags.canPaste },
      /* WhatsApp's composer is a rich-text editor and a paste carries the
         formatting of wherever it came from. */
      { role: 'pasteAndMatchStyle', label: t('Paste and Match Style'), enabled: !!flags.canPaste },
      { role: 'delete', label: t('Delete'), enabled: !!flags.canDelete },
      { role: 'selectAll', label: t('Select All') },
    );
  } else if (params.selectionText) {
    rule();
    template.push({ role: 'copy', label: t('Copy') }, { role: 'selectAll', label: t('Select All') });
  }

  /* A link, and an image, on the pages a chat opens in a window of its own --
     inside a conversation both of these belong to WhatsApp's own menu. The
     link is opened in the browser rather than here because that is what this
     client does with one everywhere else. */
  if (params.linkURL) {
    rule();
    template.push(
      /* Through the same gate as a click on the link: see browsable. */
      { label: t('Open link in browser'), enabled: browsable(params.linkURL),
        click: () => shell.openExternal(params.linkURL).catch(() => {}) },
      { label: t('Copy link'), click: () => clipboard.writeText(params.linkURL) },
    );
  }
  if (params.mediaType === 'image') {
    rule();
    template.push({ label: t('Copy image'), click: () => contents.copyImageAt(params.x, params.y) });
  }

  /* Last, and always: the devtools are a documented Ctrl+Shift+I in this
     client, and a menu that can point at the element is the other half of it. */
  rule();
  template.push({ label: t('Inspect'), click: () => contents.inspectElement(params.x, params.y) });

  /* A native menu is drawn by the toolkit and never appears in a capturePage,
     so what it says is only ever readable from here. */
  debug.trace('menu: %s', template.map(item => item.label || item.role || '--').join(' / '));

  const window = BrowserWindow.fromWebContents(contents);
  if (window) Menu.buildFromTemplate(template).popup({ window: window });
};

const adoptPopup = popup => {
  /* A sheet of its own to keep track of: what the account's page was last drawn
     with says nothing about this window. */
  const drawn = { drawnWith: null, marks: '' };
  popups.set(popup, drawn);
  popup.on('closed', () => {
    popups.delete(popup);
    debug.trace('popup: closed, %d left', popups.size);
  });
  popup.on('close', () => debug.trace('popup: asked to close'));
  /* WhatsApp names the group in the title of a group's call. */
  popup.on('page-title-updated', event => { if (coversNames(drawn)) event.preventDefault(); });

  const contents = popup.webContents;

  contents.on('context-menu', (event, params) => showContextMenu(contents, params));

  contents.on('did-finish-load', async () => {
    debug.trace('popup: loaded %s', contents.getURL());
    contents.setZoomFactor(Number(config.get('view.zoom')) || 1);
    /* With the rules for the blur in it from the start: there is next to nothing
       in this window to try them on. */
    const css = styleSheet(drawn, privacy.CALL_CSS);
    if (css) await contents.insertCSS(css, { cssOrigin: 'user' }).catch(() => {});
    contents.send('wa:font-faces', fontFaceCss());
    /* No mark is on a page that has just been loaded. */
    drawn.marks = '';
    coverPopup(popup);
  });

  /* Whatever this window opens in turn is a link, not a call. */
  contents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: 'deny' };
  });

  contents.on('will-navigate', (event, url) => {
    if (isWhatsApp(url)) return;
    event.preventDefault();
    openExternally(url);
  });

  contents.on('before-input-event', (event, input) => onPopupKey(popup, event, input));

  console.log('WhatsApp asked for a window of its own; %dx%d',
              popup.getBounds().width, popup.getBounds().height);
};

/* ------------------------------------------------------------------- keys */

/* Read through shortcutKey, never input.key: with the Arabic layout up, `key`
   says ض for Ctrl+Q, and every key below used to go to the page instead.
 *
 * `page` is the account's page the key was pressed in. Reload and the devtools
 * are that page's; the zoom is every account's, because it is one setting. */
const onKey = (page, event, input) => {
  if (input.type !== 'keyDown' || lock.isLocked || !win || !alive(page)) return;
  const ctrl = input.control || input.meta;
  const key = shortcutKey(input);

  if (ctrl && key === 'q') { event.preventDefault(); quit(); return; }
  if (ctrl && key === 'w') { event.preventDefault(); win.close(); return; }
  if (ctrl && key === 'r') { event.preventDefault(); page.contents.reload(); return; }
  if (ctrl && input.shift && key === 'i') {
    event.preventDefault();
    page.contents.toggleDevTools();
    return;
  }

  const zoom = page.contents.getZoomFactor();
  const choose = next => {
    event.preventDefault();
    for (const one of pages.values()) if (alive(one)) one.contents.setZoomFactor(next);
    zoomChosen = Math.round(next * 100) / 100;
    keepSoon();
  };
  if (ctrl && (key === '+' || key === '=')) choose(Math.min(3, zoom + 0.1));
  else if (ctrl && key === '-') choose(Math.max(0.3, zoom - 0.1));
  else if (ctrl && key === '0') choose(1);
};

/* The two for a screen that somebody else is about to see, from whichever window
   has the keyboard. */
const onPrivacyKey = (event, input) => {
  if (input.type !== 'keyDown' || !input.control || !input.alt || input.shift) return;
  const key = shortcutKey(input);
  if (key === 'p') {
    event.preventDefault();
    toggleShield();
  }
  /* Lock now, rather than waiting out the idle timer -- which is the half of
     a passcode that gets used, because the moment you want it is the moment
     you are standing up. Does nothing without one set. */
  if (key === 'l') {
    event.preventDefault();
    if (!lockApp('Ctrl+Alt+L')) console.log('lock: no passcode set, so nothing to lock');
  }
};

/* A call window answers to fewer keys than the client does, and reload is not
   among them: the call itself lives in the window that opened this one, so a
   popped-out call reloaded is an empty window with no way back to it. */
const onPopupKey = (popup, event, input) => {
  if (popup.isDestroyed()) return;
  const ctrl = input.control || input.meta;
  const key = input.type === 'keyDown' ? shortcutKey(input) : '';

  if (ctrl && key === 'q') { event.preventDefault(); quit(); return; }
  if (ctrl && key === 'w') { event.preventDefault(); popup.close(); return; }
  /* WhatsApp can have the chat beside the call, with a field to write in. */
  if (lock.isLocked) { event.preventDefault(); return; }
  if (ctrl && input.shift && key === 'i') {
    event.preventDefault();
    popup.webContents.toggleDevTools();
    return;
  }
  onPrivacyKey(event, input);
};

/* ---------------------------------------------------------- notifications */

/* The tone for a banner, whichever half of the client raised it.
 *
 * It used to be played only for the watcher's banners -- the window-in-front
 * half -- because WhatsApp Web plays a tone of its own for the notifications it
 * raises, and two sounds for one message is worse than none. What that left was
 * two different sounds for the same event: the desktop's tone with the window in
 * front, and WhatsApp's own, served from static.whatsapp.net, with the window in
 * the tray. A notification that does not sound like itself is the one thing a
 * notification must not be. So the page's tone is silenced instead (see the
 * sound section of src/page/inject.js) and this one is played for both. */
const playTone = page => {
  if (!config.get('notifications.sound')) return;
  if (!alive(page)) return;
  /* The desktop has the last word.
   *
   * A notification daemon reads the urgency and the do-not-disturb setting and
   * decides whether to put a banner on screen, and it decides whether to make a
   * sound the same way -- but only for the sound IT plays, from the hint on the
   * call. This tone is played by the client, through the page, and the daemon
   * knows nothing about it. So do-not-disturb silenced the banner and left the
   * sound, which is the opposite of what do-not-disturb is for. Asked here
   * instead, and the same question the shell asks itself. */
  if (!desktop.notificationsAllowed()) {
    console.log('the tone is not played: the desktop is not taking notifications');
    return;
  }
  if (!desktop.eventSoundsEnabled()) {
    console.log('the tone is not played: the desktop has its alert sounds off');
    return;
  }
  /* Through the page whose account it was: every page has the tone decoded,
     and one that is not on screen plays it all the same. */
  page.contents.send('wa:play-tone', null);
};

/* ------------------------------------------------------------ withdrawals */

/* Every call a page is ringing for is in that page's `ringing`. A ringing
   banner is ongoing -- it names something still happening, so nothing about
   reading a chat takes it down -- and until now the only thing that did was the
   ringing stopping. A call answered by opening the window instead of by
   clicking the banner therefore left the banner in the notification centre for
   the rest of the session. Arriving at the client is dealing with the call,
   whichever chat is on screen, so it counts as an answer too -- for the account
   on screen, which is the one whose call can be answered from there. */

/* A notification is an unread message made visible, so it comes down as soon as
   the message has been dealt with. Two things say that it has, and they are not
   the same thing:
 *
 *   the chat is the one on screen, in a window the user is looking at -- which
 *   is an answer, immediate and certain;
 *
 *   the chat has stopped being unread -- which is an inference, and one that
 *   arrives a beat late because WhatsApp draws the pill a beat after it moves
 *   the row. It also covers a message read on the phone.
 *
 * "On screen" includes the account: a chat open in an account behind the one
 * being looked at is not being read.
 */

/* Whether the owner is looking at this page: the window up and in front, and
   this the account in it. */
const lookingAt = page => !!win && !win.isDestroyed() && page === shown &&
  win.isVisible() && !win.isMinimized() && win.isFocused() && !lock.isLocked;

/* The banners for the conversation on screen, taken down at once.

   Deliberately without the ARRIVAL_SETTLE_MS guard below: that guard is there
   for a pill drawn late, and there is nothing late about the chat the user just
   clicked on. Opening a chat while its banner was still on screen used to leave
   the message sitting in the notification centre for good -- the guard refused
   the withdrawal, and the page reports the unread list only when it CHANGES, so
   nothing ever asked a second time. */
const withdrawOpen = (page = shown) => {
  if (!banners || !page || !page.openChat) return;
  if (!lookingAt(page)) return;

  const closed = banners.closeKey(tagged(page, page.openChat));
  if (closed) console.log('withdrew %d notification(s) for %s: it is the chat on screen',
                          closed, page.openChat);
};

/* The ringing, taken down because the owner is here. Deliberately not keyed on
   the chat: the call is being dealt with in the client whether or not its
   conversation is the one on screen. */
const withdrawRinging = (page = shown, why = 'the client is open') => {
  if (!banners || !page || !page.ringing.size) return;
  for (const id of [...page.ringing]) {
    page.ringing.delete(id);
    if (banners.closeMessage(tagged(page, id))) console.log('withdrew the ringing: %s', why);
  }
};

/* The banners for a chat that has stopped being unread. A request refused for
   being too young is not dropped -- nothing would ever ask again -- but deferred
   to the moment the guard is over and asked again then, because the chat may
   have gone unread once more in between. */
const withdrawRead = (page, key) => {
  const waiting = page.withdrawing.get(key);
  if (waiting) { clearTimeout(waiting); page.withdrawing.delete(key); }
  if (!banners || page.unreadChatNames.has(key)) return;

  const closed = banners.closeKey(tagged(page, key), ARRIVAL_SETTLE_MS);
  if (closed) console.log('withdrew %d notification(s) for %s: it has been read', closed, key);

  const left = banners.guardRemaining(tagged(page, key), ARRIVAL_SETTLE_MS);
  if (left > 0) {
    console.log('holding %s for another %dms before withdrawing: the banner is new',
                key, Math.round(left));
    page.withdrawing.set(key, setTimeout(() => withdrawRead(page, key), left + 50));
  }
};

/* --------------------------------------------------- the store's own answers */

/*
 * Everything below reads WhatsApp's own state rather than a picture of it.
 * There is no age guard anywhere in it, and that absence is the point: a guard
 * belongs in front of an inference, and none of these is one. A chat whose
 * unread count WhatsApp just changed has been read; a message whose type
 * WhatsApp just rewrote to `revoked` has been taken back. The guards that used
 * to sit here -- ARRIVAL_SETTLE_MS, a 2.5s grace, a 3s sweep -- were each there
 * because the chat list answers late, and each of them was a second or more of
 * a notification sitting on screen for a message the user had already read on
 * their phone.
 */

/* A chat read down to `unread` messages.
 *
 * WhatsApp counts the messages still waiting, and the ones it is counting are
 * the last ones in the conversation -- so five unread becoming two means the
 * oldest three have been read, and it does not matter at all which device read
 * them. That is partial read handling, and it needs nothing from the read side
 * but a number. Zero takes the chat's banners with it. */
const storeRead = (page, chatId, unread) => {
  if (!banners || !chatId) return;
  const key = tagged(page, chatId);
  const held = banners.countFor(key);
  if (!held) return;
  const closed = banners.trim(key, unread);
  if (!closed) return;
  console.log('withdrew %d notification(s) for %s: %s', closed,
              page.chatTitles.get(chatId) || chatId,
              unread ? unread + ' message(s) still unread' : 'it has been read');
};

/* The conversation on screen. An answer from WhatsApp, and one it gives whether
   or not the window is drawn -- which is what the old reading of aria-selected
   could not do, and why leaving a chat took a beat to register and swallowed the
   next message to land in it. */
const storeActive = (page, chatId) => {
  page.activeChatId = chatId || '';
  if (!banners || !page.activeChatId) return;
  if (!lookingAt(page)) return;
  const closed = banners.trim(tagged(page, page.activeChatId), 0);
  if (closed) console.log('withdrew %d notification(s) for %s: it is the chat on screen',
                          closed, page.chatTitles.get(page.activeChatId) || page.activeChatId);
};

/* Everything still waiting, asked for outright rather than waited for. The
   events above are the whole story while the client is listening; this is for
   the spell where it was not -- a laptop out of suspend, a socket that dropped
   and came back -- where the only thing that can be trusted is the answer now.
   A chat it does not name is one WhatsApp has not put up yet, and its banners
   stay. Only this page's banners: the other accounts answer for their own. */
const storeUnread = (page, map) => {
  if (!banners || !map || typeof map !== 'object') return;
  for (const key of banners.keys()) {
    const chat = chatOfKey(page, key);
    if (chat !== null && Object.hasOwn(map, chat)) storeRead(page, chat, Number(map[chat]) || 0);
  }
};

/* Whether the store's banners are this client's to raise.
 *
 * Deliberately unlike bannersAreOurs: that one refuses while the window is away,
 * because WhatsApp Web raises its own notification then and dressing both would
 * be two banners for one message. The store has no such rival -- the shim
 * swallows WhatsApp's notification while the store is live -- so this path is
 * the one that runs in every window state, which is what makes a message id and
 * a chat id available for a message that arrived into the tray. And in every
 * account, on screen or not. */
const storeBannersAreOurs = page => {
  if (!page.storeLive || !banners) return false;
  if (!config.get('notifications.enabled')) return false;
  if (Date.now() - page.loadedAt < STARTUP_GRACE_MS) {
    console.log('notification skipped: the client is still syncing');
    return false;
  }
  return true;
};

/* Whether a banner is this client's to raise at all. While the window is away
   WhatsApp Web raises its own, which the page shim hands over here already
   dressed; the watcher has to stay out of that, or one message arrives twice.
   An account that is not on screen is away in the same sense. */
const bannersAreOurs = page => {
  if (!config.get('notifications.enabled')) return false;
  if (!lookingAt(page)) return false;
  if (Date.now() - page.loadedAt < STARTUP_GRACE_MS) {
    console.log('notification skipped: the client is still syncing');
    return false;
  }
  return true;
};

/* The page is asked for the description at notification time rather than pushing
   it ahead of time. Pushing it on every title change raced the title itself: the
   count reached the app first and every banner read "You have a new message".
   The quarter second lets WhatsApp finish moving the chat to the top of the list
   before the row is read. */
const describeThenNotify = page => setTimeout(async () => {
  if (!alive(page)) return;

  let answer = '';
  try {
    answer = await page.contents.executeJavaScript(
      'window.__waDescribeUnread ? window.__waDescribeUnread() : ""', true);
  } catch (e) {
    console.warn('could not ask the page what arrived: %s', e.message);
    return;
  }

  if (answer === 'open') {
    /* Nothing at all: no banner, and no tone either.
     *
     * The message landed in the conversation the user is looking at, with the
     * bubble drawn under their eyes as it arrived -- there is nothing left for
     * an announcement to tell them. WhatsApp Web used to play its own tone here
     * and it is silenced along with the rest of the page's; a tone was put in
     * its place for a moment, and it was noise. This is the one case that is
     * quiet on purpose, and the only one.
     *
     * "In front" is doing real work in that sentence: this path is reached only
     * while the window is visible AND focused (bannersAreOurs). A message to the
     * chat on screen of a window the user is NOT looking at goes down the page's
     * own path instead, and is announced like any other. */
    console.log('a message in the chat on screen: nothing raised, and nothing played');
    return;
  }
  if (!answer) {
    /* The list moved but the page cannot say what moved it -- a row mid-render, a
       reaction, a chat read somewhere else. Not something to put a banner over. */
    console.log('notification skipped: nothing the page could name');
    return;
  }

  const [chat, sender, message, avatar, token] = answer.split(SEP);
  if (!chat || !message) return;

  const raised = banners.show({
    /* This message and no other. Not the chat -- keyed on the chat, the second
       message of a burst would replace the first instead of stacking under it. */
    identity: tagged(page, [chat, sender, message].join(SEP)),
    key: tagged(page, chat),
    title: bannerTitle(page, chat),
    body: bidi.line(sender, message),
    redacted: inWords(kindOf(message)),
    icon: avatar,
    /* A banner is a message, and clicking one is asking to read it. The banners
       WhatsApp Web raises have always done this -- the click goes back to the
       page and WhatsApp's own handler opens the conversation -- while these,
       raised on this side, only brought the window forward and left the user
       wherever they already were. The page has no handler to hand this one back
       to, so it is asked for the chat by name. */
    onClick: () => {
      showAccount(page.id, 'a banner was clicked', { opening: true });
      showWindowForClick('a banner was clicked');
      /* The row this banner was made from travels back with the click, because a
         chat cannot always be found again by its name: two of them can share one,
         and this account has such a pair. The name and the message go too, for
         when WhatsApp has recycled the row in the meantime. */
      if (alive(page))
        page.contents.send('wa:open-chat-request', { token, name: chat, preview: message });
    },
  });
  /* One event, one sound. A banner refused as a message already announced is not
     an event, and playing a tone for it would be the duplicate arriving in the
     one form the deduplication cannot take back. */
  if (raised) playTone(page);
}, 250);

/* What the window is called: the page's title, with the client's own name where
   the page names itself, since the taskbar and the switcher are where a name is
   read most. Under the default brand the two names are one and the title passes
   through untouched. */
const windowTitle = title =>
  (title && title.trim() ? title.replace(/WhatsApp/g, TITLE) : TITLE);

/* WhatsApp Web puts "(3) WhatsApp" in the document title while chats are unread
   and drops the prefix once they are read. That is the only unread signal the
   page hands over without scraping its DOM, and it is what marks the tray. */
const onTitle = (page, title) => {
  page.title = title || '';
  /* The parenthesised number counts unread CHATS, not messages: two
     conversations holding five messages between them read "(2) WhatsApp". It is
     read for one thing only -- has anything new arrived -- because that is all
     it is reliable for. No number is drawn anywhere. */
  let chats = 0;
  const m = /^\((\d+)\)/.exec(title || '');
  if (m) chats = parseInt(m[1], 10) || 1;

  /* A backstop for the one case the chat list watcher cannot see: a chat far
     enough down the list that its row was never rendered has no previous preview
     to have changed, so nothing is reported when a message moves it to the top.
     The count rises all the same. */
  /* And nothing at all while the store is answering. This is the last of the
     three ways into the old path and it was the one left open: the two obvious
     ones -- the watcher's nudge and the shim over WhatsApp's own notifications
     -- were shut, and a message still arrived twice, with two tones behind it.
     A count going up is a guess that something arrived, and a guess raises a
     banner whose identity is the chat, the sender and the text; the store's
     carries a message id. Nothing deduplicates across those two, so the guess
     was announcing a second time every message the store had already named. */
  if (!page.storeLive &&
      chats > page.unreadChats &&
      Date.now() - page.lastArrivalAt > TITLE_FALLBACK_MS &&
      bannersAreOurs(page)) {
    describeThenNotify(page);
  }
  page.unreadChats = chats;

  if (page === shown && win && !win.isDestroyed()) win.setTitle(windowTitle(title));

  /* The badge and the tray, and neither of them while the store is answering.
     The title counts unread CHATS and leaves muted ones out of even that --
     measured "(3)" against six unread chats holding eleven messages -- while
     the store counts the messages themselves. Two places writing one number
     from answers that disagree is how an icon ends up marked unread with
     nothing behind it. */
  if (page.storeLive) return;

  /* The title dropping its prefix is the one unambiguous statement WhatsApp
     makes about unread: everything has been read. It is taken as such, and the
     page's count is reset with it rather than left to expire on its own. */
  if (chats === 0) page.unreadMessages = 0;
  page.waitingChats = chats;
  refreshUnread();
};

/* What is waiting, over every account: the number on the launcher icon and the
   mark on the tray, and each account's own count on its picture in the rail.
 *
 * Per page it is the messages the page counted -- off the store, or off the
 * unread pills -- and the title's chat count only until either has. The title's
 * number is chats, not messages, so it is the wrong number for a badge -- three
 * conversations holding eleven messages read "3" where the phone reads "11" --
 * but it is the right number when nothing has been counted yet. */
let railCounts = '';
const refreshUnread = () => {
  let total = 0;
  let reactions = 0;
  const counts = {};
  for (const page of pages.values()) {
    total += page.unreadMessages === null ? page.unreadChats : page.unreadMessages;
    reactions += page.unseenReactions || 0;
    counts[page.id] = page.waitingChats;
  }
  /* A reaction not seen yet marks the tray too, but adds nothing to the count:
     it is not an unread message (issue #31). */
  if (tray) tray.setAttention(total > 0 ? true : reactions > 0 ? 'reactions' : false);
  setBadge(total);
  const said = JSON.stringify(counts);
  if (said === railCounts) return;
  railCounts = said;
  for (const page of pages.values()) if (alive(page)) page.contents.send('wa:accounts-unread', counts);
};

/* Drawn by the launcher, over the application's icon. On Linux this goes out on
   the Unity LauncherEntry interface, which GNOME reads through Dash to Dock and
   its relatives and which nothing at all reads on a plain GNOME -- so it is set
   and not depended upon, and the tray icon carries the same news for a desktop
   that does not draw badges. */
const setBadge = count => {
  const wanted = Math.max(0, Math.round(Number(count) || 0));
  if (wanted === badgeShown) return;
  badgeShown = wanted;
  try { app.badgeCount = wanted; } catch (e) { /* no launcher listening */ }
  console.log('badge: %d', wanted);
};

/* ------------------------------------------------------------- the lock */

/*
 * A passcode over the window.
 *
 * What this is and is not, because it is easy to read more into a lock than it
 * can carry: the session on disk is not encrypted, and anybody with the machine
 * and a file manager can read the chats out of it. What the passcode buys is
 * that the conversation is not on display and that a banner does not read it
 * out -- see redacting() in src/notify.js, which is the half a lock over the
 * window alone would leave wide open.
 *
 * The cover is a page of its own over every account's, in the client's one
 * window. It was a window of its own in front of that one, which left the
 * desktop with two to keep together. KDE and Openbox gave the keyboard to the
 * one behind whenever the client was opened, so a passcode typed at the lock
 * went nowhere until the lock was clicked; and a client that was in the tray, or
 * was put there while it was locked, had its lock out on the desktop with
 * nothing under it.
 */
/* Every word src/lock.html has in it. */
const LOCK_WORDS = [
  'WhatsApp Locked', 'Enter passcode to unlock', 'Unlock', 'Incorrect passcode',
  'Too many failed attempts. Try again in {{seconds}}s.', 'Unlock failed',
];
const lockGround = () => (nativeTheme.shouldUseDarkColors ? '#111b21' : '#f0f2f5');
const openLock = () => {
  offerWhatsNew(false);
  if (lockView || !win || win.isDestroyed()) return;

  const t = createTranslator(desktopLocale());
  const dark = nativeTheme.shouldUseDarkColors;
  lockView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'lock-preload.js'),
      /* Sandboxed, unlike the client's other pages. Its preload can therefore
         require nothing but 'electron', and what the page has to say is told to
         it here instead of being looked up there. */
      additionalArguments: ['--lock-page=' + encodeURIComponent(JSON.stringify({
        language: supportedLanguage(desktopLocale()),
        theme: dark ? 'dark' : 'light',
        brand: brand.name,
        words: Object.fromEntries(LOCK_WORDS.map(words => [words, t(words)])),
      }))],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  /* The page's own background, so that this covers from its first frame, before
     the page has drawn one. */
  lockView.setBackgroundColor(lockGround());
  const { webContents: contents } = lockView;
  contents.on('before-input-event', (event, input) => {
    const key = input.type === 'keyDown' && (input.control || input.meta) ? shortcutKey(input) : '';
    if (key === 'q') { event.preventDefault(); quit(); }
    if (key === 'w') { event.preventDefault(); win.close(); }
  });
  contents.loadFile(path.join(__dirname, 'lock.html')).catch(() => {});
  win.contentView.addChildView(lockView);
  layoutViews();
  if (win.isFocused()) focusFront();
  pushFocus();
  coverPopups();
};

const lockApp = why => {
  if (lock.isLocked) return true;
  if (!lock.lock()) return false;
  openLock();
  console.log('lock: covered (%s)', why);
  return true;
};

const unlockApp = () => {
  const view = lockView;
  lockView = null;
  if (win && !win.isDestroyed()) {
    if (view) win.contentView.removeChildView(view);
    if (win.isFocused()) focusFront();
  }
  if (view && !view.webContents.isDestroyed()) view.webContents.close();
  lock.recordActivity();
  pushFocus();
  coverPopups();
  console.log('lock: open');
};

/*
 * Nobody is reading behind a locked screen. Where the desktop takes the focus
 * off the window as it locks, that is the end of it. KDE Plasma's locker on X11
 * takes hold of the keyboard instead and leaves the focus where it was, and to
 * Chromium the window is still in front: WhatsApp marked what arrived in the
 * open chat as read, with nobody there, and no banner was raised for it. So the
 * window gives the focus up itself.
 *
 * It comes back by itself as the keyboard is let go. Where nothing took hold of
 * the keyboard, a screen only blanked, it has to be asked for.
 */
let steppedBack = false;
const stepBack = locked => {
  if (!win || win.isDestroyed()) return;
  if (locked) {
    if (!win.isFocused()) return;
    win.blur();
    /* Wayland has no such request, and no need of one: there the desktop does
       it, and gives the focus back as well. */
    steppedBack = !win.isFocused();
    return;
  }
  if (!steppedBack) return;
  steppedBack = false;
  setTimeout(() => {
    if (win && !win.isDestroyed() && !win.isFocused() && windowOnScreen()) win.focus();
  }, 1000);
};

/* Every half minute, which is as often as a fifteen-minute timeout needs
   asking. The activity it measures is the window's own -- see recordActivity --
   and not the machine's: a client left alone while its owner works in another
   window is exactly the case this is for. A call, or anything else that plays,
   is not a client left alone. */
const startLockTimer = () => {
  setInterval(() => {
    const playing = [...[...pages.values()].filter(alive).map(page => page.contents),
                     ...[...popups.keys()].map(popup => popup.webContents)];
    if (playing.some(contents => contents.isCurrentlyAudible())) lock.recordActivity();
    if (lock.checkIdleTimeout()) {
      openLock();
      console.log('lock: covered (nothing has happened for %d minutes)',
                  Number(config.get('lock.timeout')));
    }
  }, 30 * 1000);

  /* The desktop's own lock, and the lid coming down. Both are somebody walking
     away from the machine, which is the moment this is most worth doing and the
     one a timeout would get to minutes late. */
  const follow = config.get('lock.on-system-lock') !== false;
  desktop.whenLocked(locked => {
    if (locked && follow) lockApp('the desktop locked');
    stepBack(locked);
  });
  if (follow) powerMonitor.on('suspend', () => lockApp('the machine suspended'));
};

/* ------------------------------------------------------------- spellcheck */

/*
 * Which languages the composer is checked in.
 *
 * Asked for by name, and filtered against what Chromium will actually answer
 * to first. This is not caution for its own sake: setSpellCheckerLanguages
 * throws on the first name it does not know, and it throws for the whole list
 * -- so one language Chromium has no dictionary for does not mean one language
 * missing, it means the call fails and nothing is checked at all. Arabic is the
 * obvious one to reach for here and is exactly that case.
 *
 * What was dropped is said once, because a word going unchecked is otherwise
 * indistinguishable from a word that is spelled right.
 */
const applySpellcheck = ses => {
  /* Off is a thing to DO, not a thing to skip.
   *
   * This used to return here, which is right exactly once -- at startup, where
   * webPreferences.spellcheck has already been set from the same key and the
   * checker was never started. Every other time it is reached the switch has
   * just been moved, and returning left a checker that was already running
   * exactly as it was: the underline stayed, the context menu went on offering
   * suggestions, and the switch in the window did nothing until a restart. */
  if (!config.get('behaviour.spellcheck')) {
    try {
      ses.setSpellCheckerEnabled(false);
      console.log('spellcheck: off');
    } catch (err) {
      console.warn('spellcheck: could not be turned off (%s)', err.message);
    }
    return;
  }
  try { ses.setSpellCheckerEnabled(true); } catch (e) { /* older Electron: the languages below are the switch */ }

  const asked = String(config.get('behaviour.spellcheck-languages') || 'en-US')
    .split(',').map(one => one.trim()).filter(Boolean);
  let available = [];
  try { available = ses.availableSpellCheckerLanguages || []; } catch (e) {}

  const known = asked.filter(one => available.includes(one));
  const unknown = asked.filter(one => !available.includes(one));
  if (unknown.length) {
    console.warn('spellcheck: no dictionary for %s, so it is not checked', unknown.join(', '));
  }
  /* Something rather than nothing: an empty list turns the checker off
     entirely, and a config file naming only languages Chromium does not have
     should still leave the underline working for English. */
  const wanted = known.length ? known : ['en-US'];
  try {
    ses.setSpellCheckerLanguages(wanted);
    console.log('spellcheck: checking %s', wanted.join(', '));
  } catch (err) {
    console.warn('spellcheck: could not be set up (%s)', err.message);
  }
};

/* ------------------------------------------------------------ global keys */

/*
 * The two keys the desktop catches for this client wherever the focus is.
 *
 * This is the part a shortcut inside the page cannot do: the window is behind
 * something else, or in the tray, so there is nothing to send a key to. Both
 * are registered with the desktop instead, and both are deliberately
 * Super+Alt+something -- a combination a text field will never be holding.
 *
 * Registering can fail, and the usual reason is that the desktop has already
 * given that combination to something else. Said once, in words that name the
 * key, rather than retried: there is nothing this can do about it, and the
 * owner is the one who can.
 *
 * On a Wayland session the keys are asked of the desktop's portal instead --
 * see src/portal-keys.js for why a grab cannot work there, through XWayland or
 * not. The desktop asks the user which keys they go on, and owns them from then
 * on. It is only asked from the switch in Settings: opened by itself, that
 * question came back at every start for whoever had not said yes to it. No portal
 * for it, or Plasma 5's that takes none, and the keys are grabbed from X as
 * before.
 */
const portalKeys = portal.waylandSession() && portal.desktopOf() !== 'Plasma 5'
  ? portal.create({ appId: APP_ID, file: path.join(app.getPath('userData'), 'global-keys.json'),
                    parent: () => {
                      const from = settingsWin && !settingsWin.isDestroyed() ? settingsWin : win;
                      return !onWayland && from && !from.isDestroyed() && from.isVisible()
                        ? `x11:${from.getNativeWindowHandle().readUInt32LE(0).toString(16)}` : '';
                    },
                    changed: bound => tellKeys(bound.length > 0),
                    log: line => console.log('%s', line) })
  : null;
let portalBroken = false;
let keysTurn = 0;

const globalKeys = () => {
  if (config.get('shortcuts.global') === false) return [];
  const t = createTranslator(desktopLocale());
  return [
    {
      id: 'toggle-window', what: 'showing the window',
      description: t('Show {{title}}, or put it away', { title: TITLE }),
      accelerator: config.get('shortcuts.toggle'),
      run: letGo => {
        if (!win || win.isDestroyed()) return;
        /* The same decision the tray's own item makes, so the key and the item
           never disagree about which of the two they are offering. */
        const act = windowInFront() ? hideWindow : () => showWindow('a global key');
        /* GNOME tells a window it gives the keyboard to which keys are down, and
           not that the letter of its own shortcut is let go afterwards. XWayland
           then holds it down for good: W was typed into the message field thirty
           times a second, the next press reached the page as Super+W as well and
           closed the window just before the desktop's word for it fetched it back,
           and putting the window away left the same W in the program behind it. So
           there the window changes places once the key is up. */
        if (letGo && onGnome) letGo.then(act);
        else act();
      },
    },
    {
      id: 'mute-call', what: 'muting a call',
      description: t('Mute or unmute the microphone in a call'),
      accelerator: config.get('shortcuts.mute-call'),
      run: () => {
        /* Every account's page is asked, and the one with a call in it acts:
           another account may have been brought forward since it was answered. */
        for (const page of pages.values()) if (alive(page)) page.contents.send('wa:toggle-call-mute');
      },
    },
  ].filter(one => one.accelerator);
};

/* Answers with whether any of them was free. */
const grabGlobalKeys = wanted => wanted.filter(one => {
  try {
    if (globalShortcut.register(one.accelerator, one.run)) return true;
    console.warn('keys: %s is already taken, so %s has no global key', one.accelerator, one.what);
  } catch (err) {
    console.warn('keys: %s is not a key this desktop understands (%s)', one.accelerator, err.message);
  }
  return false;
}).length > 0;

/* What the row in Settings shows: whether the keys work, which wanting them does
   not say. They are named where the config is what they are on, and not where the
   desktop has the last word about that. */
let keysOn = false;
let keysRefused = false;
const globalKeysState = () => {
  const desktops = !!portalKeys && !portalBroken;
  return {
    on: keysOn,
    refused: keysRefused,
    asks: desktops && portalKeys.asks,
    /* Grabbed from X on a Wayland session, they are heard only while a window of an
       X11 program has the focus. */
    partly: !desktops && portal.waylandSession(),
    change: desktops && keysOn && portalKeys.version >= 2,
    keys: desktops ? [] : ['shortcuts.toggle', 'shortcuts.mute-call'].map(key => config.get(key)).filter(Boolean),
  };
};
const tellKeys = (on, refused = false) => {
  keysOn = on;
  keysRefused = refused;
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send('settings:changed', { globalKeys: globalKeysState() });
  }
};

/* `ask` is for the switch in Settings alone: with it the desktop may put up a
   window of its own. A later call has the last word, whichever is done first. */
const wireGlobalKeys = async ({ ask = false } = {}) => {
  const turn = ++keysTurn;
  globalShortcut.unregisterAll();
  const wanted = globalKeys();
  if (!wanted.length) {
    if (portalKeys) portalKeys.close();
    tellKeys(false);
    return;
  }
  if (portalKeys && !portalBroken) {
    try {
      const bound = await portalKeys.bind(wanted, { ask });
      if (turn !== keysTurn) return;
      console.log(bound.length ? `keys: the desktop has ${bound.join(', ')} on a key`
        : ask ? 'keys: the desktop gave no global keys'
          : 'keys: the desktop has given no global keys, and is only asked for them from Settings');
      tellKeys(bound.length > 0, ask && !bound.length);
      return;
    } catch (err) {
      console.warn('keys: no desktop portal for global keys (%s), so they are grabbed from X', err.message);
      portalBroken = true;
      if (turn !== keysTurn) return;
    }
  }
  const free = grabGlobalKeys(wanted);
  tellKeys(free, !free);
};

/* -------------------------------------------------------------- the shield */

/* What each page is currently wearing, and whether its sheet carries the rules
   for it, are kept on the page (shieldClasses, shieldDrawn). Both so that the
   common case -- a focus change with auto-blur off, which is every alt-tab of a
   default install -- costs nothing at all rather than a round trip to the
   renderer saying the same thing again. */

/* Put the shield's classes on the page, or take them off, and redraw the sheet
   when the answer has actually changed. `force` is for a page that is new --
   a reload has a fresh <body>, so what this last sent is no longer on it. With
   no page named, every account's page: the shield covers the window. */
const applyShield = (force = false, page = null) => {
  if (!page) {
    for (const one of pages.values()) applyShield(force, one);
    coverPopups();
    return;
  }
  if (!alive(page)) return;
  const wanted = shield.isBlurred();
  const classes = shield.getClasses().join(' ');
  if (!force && classes === page.shieldClasses && wanted === page.shieldDrawn) return;
  page.shieldClasses = classes;
  page.contents.executeJavaScript(shield.getInjectScript()).catch(() => {});
  if (wanted === page.shieldDrawn) return;
  page.shieldDrawn = wanted;
  applyStyle(page);
};

/* And a call in a window of its own, which goes by the key and the passcode. */
const coversNames = drawn => drawn.marks.split(' ').includes('contacts');
const coverPopup = popup => {
  const drawn = popups.get(popup);
  const marks = shield.getCallMarks(lock.isLocked);
  if (!drawn || popup.isDestroyed() || marks === drawn.marks) return;
  drawn.marks = marks;
  popup.setTitle(coversNames(drawn) ? TITLE : popup.webContents.getTitle());
  popup.webContents.executeJavaScript(`document.body.dataset.waShield = ${JSON.stringify(marks)};`).catch(() => {});
};
const coverPopups = () => { for (const popup of popups.keys()) coverPopup(popup); };

/* Ctrl+Alt+P. Kept out of the page's own key handling, because the one moment
   this is pressed is the moment the page must not see it: a page that takes it
   as a shortcut of its own would act on it while the screen is being covered. */
const toggleShield = () => {
  const blurred = shield.toggleStealth();
  applyShield();
  console.log('privacy: the conversation is %s', blurred ? 'blurred' : 'readable');
};

/* ----------------------------------------------------------- the media card */

/* Voice notes use detached audio elements, so DOM queries cannot find them.
   The page keeps the element that reported playback and controls that note. */
const pressMediaKey = which => {
  /* The page that is playing, which need not be the account on screen. */
  const page = alive(mediaPage) ? mediaPage : shown;
  if (!alive(page)) return;
  page.contents.send('wa:media-control', which);
};

/* Registered once the window exists, because every handler here needs somewhere
   to send the key. A session with no bus -- a container, a login without one --
   says so once and the client carries on without a card. */
const startMpris = () => {
  if (config.get('behaviour.mpris') === false) return;
  try {
    mpris = new MprisService({
      /* By the same door as a banner click, and for the same reason: the card
         lives inside a shell popup, the popup holds the keyboard while it is
         open, and a window that has lost the focus to the shell is not a
         window to take down and put back up. See showWindowForClick. */
      onRaise: () => showWindowForClick('the media card'),
      onQuit: quit,
      onPlayPause: () => pressMediaKey('playPause'),
      onPlay: () => pressMediaKey('play'),
      onPause: () => pressMediaKey('pause'),
      onStop: () => pressMediaKey('stop'),
    });
    mpris.start(err => {
      if (err) console.log('mpris: no media card (%s)', err.message);
      else console.log('mpris: media card on %s', mpris.busName);
    });
  } catch (err) {
    console.warn('mpris: could not start (%s)', err.message);
    mpris = null;
  }
};

/* ----------------------------------------------------------- the accounts */

/* The words the accounts put on screen, in the desktop's language. Asked for
   once the app is ready, which is when the desktop's languages can be read. */
let accountSaid = null;
const accountSay = () => accountSaid || (accountSaid = accountWords(desktopLocale()));

/* Whether each page has the focus and whether it is being drawn. Only the
   account on screen is either: the others are behind it, and a WhatsApp told
   it is hidden and unfocused does what it does in a browser tab nobody is
   looking at -- it stays connected, it sends no read receipts, and it leaves
   the announcing to this client. */
const tellPages = (active, onScreen) => {
  for (const page of pages.values()) {
    if (!alive(page)) continue;
    const mine = page === shown;
    page.contents.send('wa:focus', mine && active);
    page.contents.send('wa:on-screen', mine && onScreen);
  }
};

/* Every session a page is in: the default one, and one per other account. */
const allSessions = () => {
  const out = new Set([session.defaultSession]);
  for (const page of pages.values()) if (alive(page)) out.add(page.contents.session);
  return [...out];
};

/* What a session needs before WhatsApp loads into it: the browser it says it
   is, where downloads go, what the page may ask for, screen sharing and the
   spell checker. Once per session -- each of these adds a listener. */
const configured = new WeakSet();
const configureSession = ses => {
  if (configured.has(ses)) return ses;
  configured.add(ses);
  ses.setUserAgent(chromeUserAgent());
  wireDownloads(ses);
  wirePermissions(ses);
  wireScreenSharing(ses);
  applySpellcheck(ses);
  return ses;
};

/* A view is the size it is told, so every account's is told the window's --
   the size of the window's own root view, which is what the first account's
   page fills, and not getContentBounds().

   Measured on GNOME under XWayland: maximising reports 2560x1384, and a few
   milliseconds later mutter's title bar arrives and the client area becomes
   2560x1347. Only the first of the two comes with a 'resize'. The views were
   left 37px taller than the window, and every account but the first had its
   composer and the bottom of its rail cut off. The root view does say
   'bounds-changed' for both, so the views follow it (see createWindow). */
const layoutViews = () => {
  if (!win || win.isDestroyed()) return;
  const { width, height } = win.contentView.getBounds();
  for (const page of pages.values()) {
    if (!page.view) continue;
    /* A page being given its size is drawn beside the window, not in it: see
       openAccountPage. */
    page.view.setBounds({ x: page.sizing ? -width - SIZING_GAP : 0, y: 0, width, height });
  }
  if (lockView) lockView.setBounds({ x: 0, y: 0, width, height });
};

/* What is in front: the lock, or the account on screen. */
const inFront = () => (lockView ? lockView.webContents : shown && shown.contents);

/* The keyboard, to it. */
const focusFront = () => {
  const front = inFront();
  if (front && !front.isDestroyed()) front.focus();
};

/* What the rail in one page is drawn from. */
const accountsState = page => ({
  self: page.id,
  active: shown ? shown.id : MAIN,
  canAdd: !accounts.full,
  words: { add: accountSay().add, adding: accountSay().adding },
  accounts: accounts.all().map(one => ({
    id: one.id,
    label: accounts.labelOf(one.id),
    title: accounts.titleOf(one.id),
    picture: one.picture,
  })),
});

/* The rail, redrawn in every page -- or in one, the one that just loaded --
   and the counts on it with it. */
const sendAccounts = (only = null) => {
  for (const page of only ? [only] : pages.values()) {
    if (alive(page)) page.contents.send('wa:accounts', accountsState(page));
  }
  railCounts = '';
  refreshUnread();
};

/* Only the visible, unlocked account can show the announcement. The page waits
   for WhatsApp to finish signing in before acknowledging it. */
let whatsNewPage = null;
let whatsNewShown = false;
const offerWhatsNew = active => {
  const page = !lock.isLocked && !quitting && alive(shown) ? shown : null;
  if (whatsNewPage && (whatsNewPage !== page || (!active && !whatsNewShown))) {
    if (alive(whatsNewPage)) whatsNewPage.contents.send('wa:whats-new-cancel');
    whatsNewPage = null;
  }
  if (whatsNewShown || whatsNewPage || !active || !page || !page.loadedAt ||
      page.contents.isLoadingMainFrame() || !page.connection.isWhatsApp()) return;
  const note = whatsNew.pending();
  if (!note) return;
  whatsNewPage = page;
  page.contents.send('wa:whats-new', {
    id: note.id,
    words: whatsNewWords(note.id, desktopLocale()),
    canAct: !accounts.full,
  });
};

/*
 * Another account's page: a view over the window's own, in its own session.
 *
 * Laid out at the window's size before it is hidden. A view that is hidden
 * before it has ever been drawn is never told its size, and WhatsApp in it ran
 * at 0x0 -- measured 2026-12-12, innerWidth 0 in both accounts behind the
 * first -- until the owner brought it forward, when the whole client was laid
 * out at once in the frames the switch had. So it is shown once, for long
 * enough to be given its size, beside the window where none of it can be seen.
 * A view that has been sized keeps its size while hidden.
 */
const SIZING_GAP = 64;
const SIZING_MS = 400;
const openAccountPage = id => {
  if (pages.has(id)) return pages.get(id);
  if (!win || win.isDestroyed() || id === MAIN) return null;
  const ses = configureSession(session.fromPartition(partitionOf(id)));
  const view = new WebContentsView({ webPreferences: { ...pagePreferences(), session: ses } });
  view.setBackgroundColor(pageBackground());
  const page = makePage(id, view.webContents, view);
  page.sizing = true;
  pages.set(id, page);
  layoutViews();
  view.setVisible(true);
  win.contentView.addChildView(view);
  /* The newest view is the one on top, and that is the lock's place. */
  if (lockView) win.contentView.addChildView(lockView);
  setTimeout(() => {
    if (!page.sizing) return;
    page.sizing = false;
    if (pages.get(id) !== page || !win || win.isDestroyed()) return;
    view.setVisible(page === shown);
    layoutViews();
  }, SIZING_MS);
  attachConnection(page);
  wirePage(page);
  page.connection.start();
  return page;
};

/* Accounts being taken out, so that showing another one on the way does not
   try to take the same one out a second time. */
const removing = new Set();

/* Bring an account forward. Its page was running all along; this only decides
   which one is drawn, which one has the keyboard, and which one the window and
   the rail say is on screen. */
const showAccount = (id, why, { opening = false } = {}) => {
  const page = pages.get(id);
  if (!page || page === shown || !win || win.isDestroyed()) return;
  const was = shown;
  shown = page;
  accounts.setActive(id);
  /* The rail is told before the view goes up, so the page coming forward has
     its new ring on its way rather than showing the old one first. */
  sendAccounts();
  /* And the page that is coming forward draws itself in, the way a section
     does -- the list and the pane beside it rising into place under a rail that
     stays where it was. `opening` is a banner that is about to open a chat
     there, which brings in the conversation side itself. See arrive in
     src/page/navigation.js. */
  if (alive(page)) page.contents.send('wa:account-enter', { opening: !!opening });
  if (page.sizing) page.sizing = false;
  layoutViews();
  for (const one of pages.values()) if (one.view) one.view.setVisible(one === page || !!one.sizing);
  /* The account that went back closes the chat it had open. Left open behind
     the account on screen, it was a conversation the owner was no longer
     looking at and WhatsApp still had open -- the owner's own words: so it
     does not count a message as read. They come back to their chat list. */
  if (was && alive(was)) was.contents.send('wa:account-leave', null);
  if (win.isFocused()) focusFront();
  win.setTitle(windowTitle(page.title));
  console.log('accounts: showing %s (%s)', id === MAIN ? 'the first account' : 'another account', why);
  pushFocus();
  /* An account added and left before its code was scanned was never anybody:
     there is nothing in its session to keep, and a picture-less button for it
     would sit in the rail for good. */
  if (was && was.id !== MAIN && !accounts.linked(was.id) && !removing.has(was.id)) {
    removeAccount(was.id, { confirmed: true, quiet: true });
  }
};

/* The plus in the rail: a fresh session, on WhatsApp's QR code. */
const addAccount = () => {
  if (!win || win.isDestroyed()) return;
  /* One code at a time. A second press while one is waiting to be scanned
     goes to the one that is waiting. */
  const waiting = accounts.all().find(one => one.id !== MAIN && !one.phone && pages.has(one.id));
  if (waiting) { showAccount(waiting.id, 'an account is already waiting to be linked'); return; }
  const record = accounts.add();
  if (!record) return;
  console.log('accounts: adding an account (%d of them now)', accounts.count);
  openAccountPage(record.id);
  showAccount(record.id, 'a new account');
};

/* Sign a page out the way WhatsApp's own menu does -- see account-logout in
   src/page/accounts.js -- and say whether it answered. */
const signOut = page => new Promise(resolve => {
  let timer = null;
  const heard = (event, answer) => {
    if (event.sender !== page.contents) return;
    finish(!!(answer && answer.ok));
  };
  const finish = ok => {
    clearTimeout(timer);
    ipcMain.removeListener('wa:account-logged-out', heard);
    resolve(ok);
  };
  timer = setTimeout(() => finish(false), 6000);
  ipcMain.on('wa:account-logged-out', heard);
  page.contents.send('wa:account-logout', null);
});

/* Everything a page has up in the notification centre, taken down: the account
   is not here any more, and there is no chat behind a click on any of it. */
const closeBannersOf = page => {
  if (!banners || !page) return;
  for (const timer of page.withdrawing.values()) clearTimeout(timer);
  page.withdrawing.clear();
  withdrawRinging(page, 'the account is gone');
  for (const key of banners.keys()) if (chatOfKey(page, key) !== null) banners.closeKey(key);
};

/* An account signed out while its page stays, which is what Log out in WhatsApp
   does, and what taking this computer off the phone's linked devices does. Its
   page stands on the login code from then on, where nothing counts anything, so
   what was waiting has to be put away here: the tray and the launcher went on
   marking it, two minutes at the least and until the client was quit at most. */
const accountSignedOut = page => {
  closeBannersOf(page);
  page.storeLive = false;
  page.activeChatId = '';
  page.openChat = '';
  page.unreadChatNames = new Set();
  page.chatTitles.clear();
  page.unreadMessages = null;
  page.unreadChats = page.waitingChats = page.unseenReactions = 0;
  refreshUnread();
  console.log('accounts: %s has signed out', page.id === MAIN ? 'the first account' : 'another account');
};

/* Take an account out: signed out on the phone, its banners down, its page
   closed and its session emptied. The folder the session lived in goes at the
   next start, once nothing in this process has it open (see sweepPartitions). */
const removeAccount = async (id, { confirmed = false, quiet = false, signedIn = false } = {}) => {
  if (id === MAIN || !accounts.get(id) || removing.has(id)) return false;
  const say = accountSay();
  if (!confirmed) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', buttons: [say.cancel, say.removeButton], defaultId: 0, cancelId: 0,
      noLink: true, message: say.confirm(accounts.labelOf(id) || say.adding), detail: say.confirmDetail,
    });
    if (response !== 1 || !accounts.get(id)) return false;
  }
  removing.add(id);
  try {
    const page = pages.get(id);
    const label = accounts.labelOf(id);
    if (page === shown) showAccount(MAIN, 'its account is being removed');
    /* Signed out where WhatsApp is up and signed in to answer. One that is not
       -- offline, or already signed out from the phone -- cannot be asked, and
       an account that was never linked has nothing to sign out of. `signedIn`
       is the caller knowing better than the record: a page that has just
       linked and not been written down yet. */
    let signedOut = !accounts.linked(id) && !signedIn;
    if (!signedOut && page && alive(page) && (page.storeLive || signedIn)) signedOut = await signOut(page);
    if (!signedOut) {
      console.warn('accounts: the account could not be signed out from here');
      if (!quiet) {
        const say = accountSay();
        dialog.showMessageBox(win, {
          type: 'info', buttons: ['OK'], noLink: true,
          message: say.unreached(label || say.adding), detail: say.unreachedDetail,
        }).catch(() => {});
      }
    }

    pages.delete(id);
    if (mediaPage === page) mediaPage = null;
    closeBannersOf(page);
    const ses = page ? page.contents.session : session.fromPartition(partitionOf(id));
    if (page) {
      if (page.view && win && !win.isDestroyed()) win.contentView.removeChildView(page.view);
      if (alive(page)) page.contents.close();
    }
    await ses.clearStorageData().catch(() => {});
    await ses.clearCache().catch(() => {});
    accounts.remove(id);
    if (!quiet) console.log('accounts: removed an account (%d left)', accounts.count);
    sendAccounts();
    return true;
  } finally {
    removing.delete(id);
  }
};

/* The right-click on an account's picture. The first account is the profile
   itself, and WhatsApp's own Log out is the way to sign it out. */
const accountMenu = id => {
  if (!win || win.isDestroyed() || id === MAIN || !accounts.get(id)) return;
  const say = accountSay();
  const who = accounts.titleOf(id).replace('\n', ' · ') || say.adding;
  /* A native menu never appears in a capturePage, so it is said here too --
     the same as showContextMenu. Labels only: the name is the owner's. */
  debug.trace('menu: (the account) / -- / %s', say.remove);
  Menu.buildFromTemplate([
    { label: who, enabled: false },
    { type: 'separator' },
    { label: say.remove, click: () => { removeAccount(id).catch(() => {}); } },
  ]).popup({ window: win });
};

/* The sessions of accounts that are gone. Removing one empties its session at
   once; the folder is taken away here, at the next start, before anything has
   opened it -- and so is one left behind by a client that went down halfway
   through a removal. */
const sweepPartitions = () => {
  const dir = path.join(app.getPath('userData'), 'Partitions');
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return; }
  const kept = new Set(accounts.all().map(one => partitionOf(one.id)).filter(Boolean)
    .map(name => name.replace(/^persist:/, '')));
  for (const name of names) {
    if (!/^account-[0-9a-f]{16}$/.test(name) || kept.has(name)) continue;
    try {
      fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      console.log('accounts: cleared away the session of a removed account');
    } catch (err) {
      console.warn('accounts: could not clear away %s (%s)', name, err.message);
    }
  }
};

/* The accounts a client was quit with, put back. An account that was never
   scanned is dropped rather than brought back as a second QR code. The one that
   was on screen comes up at once; the others a few seconds apart, after the
   window has had the first seconds to itself. */
const ACCOUNT_STAGGER_MS = 3000;
const openAccounts = () => {
  for (const one of accounts.all()) if (one.id !== MAIN && !one.phone) accounts.remove(one.id);
  sweepPartitions();
  const others = accounts.all().filter(one => one.id !== MAIN);
  if (!others.length) return;
  const first = others.find(one => one.id === accounts.active);
  if (first) {
    openAccountPage(first.id);
    showAccount(first.id, 'it was on screen when the client was last quit');
  }
  others.filter(one => one !== first).forEach((one, n) => {
    setTimeout(() => {
      if (!accounts.get(one.id)) return;
      openAccountPage(one.id);
      sendAccounts();
    }, (n + 1) * ACCOUNT_STAGGER_MS);
  });
  console.log('accounts: %d account(s) besides the first', others.length);
};

/* One message from WhatsApp's own store, raised as a banner. A function of its
   own, rather than the IPC handler's body, so the debug rig can rehearse the
   one path in this client that needs another account to send a message. */
const announceStoreMessage = (page, note) => {
  if (!page || !note || !note.chat || !(note.title || note.locked)) return;
  if (!storeBannersAreOurs(page)) return;

  /* A chat behind WhatsApp's own lock: the client's name for a title, its icon
     for a face, and that something came. Not from whom, and not what. The log
     does not name it either. */
  if (note.locked) {
    note = { msg: note.msg, chat: note.chat, why: note.why, silent: note.silent,
             title: TITLE, mark: note.mark || 'New message', from: 'a locked chat' };
  }

  /* A reaction is described, not quoted, so it is described in the desktop's
     language: the page hands over who, with what and to which message, and the
     words come from src/i18n.js (issue #31). */
  if (note.why === 'reaction' && typeof note.emoji === 'string' && note.emoji.trim()) {
    const words = reactionWords(desktopLocale(), note.emoji, typeof note.about === 'string' ? note.about : '');
    note = { ...note, text: words.text, redacted: words.redacted };
  }

  const from = note.from || note.title;
  page.chatTitles.set(note.chat, from);
  if (page.chatTitles.size > 512) page.chatTitles.delete(page.chatTitles.keys().next().value);

  const mark = note.mark ? inWords(note.mark.trim()) : '';
  /* The mark and the words, in that order, and either of them may be missing:
     a photo with no caption is its mark alone, and a message of words has none
     at all. */
  const said = [mark, note.text].filter(Boolean).join(' ') || inWords('New message');
  /* And a message aimed at the user says so in front of the sender, in
     WhatsApp's own words: "Replied to you: Mega: تيست". It opens the line
     rather than standing above it, and the line is all there is -- a banner
     broken into two paragraphs loses everything under the first one in the
     notification centre, which is the note on BREAKS in bidi.js. */
  const aimed = note.aimed ? inWords(String(note.aimed).trim()) : '';

  /* Two ways to put a name in front of a line, and the difference is not
     cosmetic. A message is "Mega: نتقابل بكرة" -- the colon says Mega SAID
     this. A reaction is "Mega reacted 😂 to: ..." -- Mega said none of it,
     this client is describing what they did, and a colon after the name would
     claim otherwise. Either way the mark opens the line, the name is isolated
     and pinned to the left margin, and the message keeps its own direction
     inside an isolate of its own. */
  const body = note.join === 'space' ? bidi.did(note.sender, said, aimed)
                                     : bidi.line(note.sender, said, aimed);
  /* What the banner may say with previews turned off. The page names it when
     the mark alone would not -- a reaction has no mark, and "New message" is
     the wrong thing to call one. */
  const redacted = bidi.words(aimed, note.redacted || mark || inWords('New message'));
  const banner = banners.show({
    /* The message and no other. This used to be the chat, the sender and the
       text hashed together, which is as close to a message's identity as
       reading a chat list can get -- and it cost a genuinely repeated message
       inside two minutes, because two identical sentences hash the same. A
       message id is the thing itself. */
    identity: tagged(page, note.msg),
    msgId: tagged(page, note.msg),
    /* Keyed on the chat ID. Every withdrawal below speaks the same identity,
       so a banner can always be taken down -- which a key made of a display
       name could not promise, with two chats sharing one. */
    key: tagged(page, note.chat),
    title: bannerTitle(page, note.title),
    /* `hidden` is "Show previews" turned off in WhatsApp's own settings. */
    body: note.hidden ? redacted : body,
    redacted,
    icon: note.avatar,
    onClick: () => {
      /* The account the message reached comes forward first, so the chat opens
         in the page that is on screen by the time the window is. */
      showAccount(page.id, 'a banner was clicked', { opening: true });
      showWindowForClick('a banner was clicked');
      /* The message travels with the click, and a story travels as the message
         it was posted in: a story mention landed in `status@broadcast` along
         with everybody else's updates, and opening that chat is not what the
         user asked for by clicking it. The page opens the story itself. */
      if (alive(page))
        page.contents.send('wa:store-open', { chat: note.chat, name: note.from ? '' : note.title,
                                              preview: note.text, story: note.story });
    },
  });
  if (!banner) return;
  console.log('raised: %s in %s%s%s', note.why === 'reaction' ? 'a reaction'
              : note.mark || 'a message of words', from,
              note.mention ? ' (addressed to you)' : '',
              page.id === MAIN ? '' : ', for another account');
  /* WhatsApp has a sound switch of its own for direct chats, for groups and
     for statuses. */
  if (!note.silent) playTone(page);
};

/* --------------------------------------------------------------- the app */

/* How long Quit waits for the windows to close before it stops asking. A clean
   exit takes well under a second; this is only ever reached when something has
   held the exit up, and then nothing else is going to let it through. */
const QUIT_GRACE_MS = 4000;

/*
 * Quit, and mean it.
 *
 * Issue #24: Quit from the tray, after the client had sat in the tray for some
 * minutes, left the process running -- now and then, never on demand. app.quit()
 * is only a request. It closes every window first, and a window whose page
 * answers `beforeunload` with "stay" cancels its close, and with it the whole
 * quit, without a word. WhatsApp Web registers several such handlers (an upload
 * on its way, a draft it would rather keep, its own unsaved-changes hook), and
 * the window's close-to-tray handler never meets them, because Electron asks
 * `close` before the page's `beforeunload` -- so the window hid every time and
 * only Quit ran into them. A page's wish to stay is set aside once the owner
 * has asked to quit (see will-prevent-unload below), each step on the way out
 * is kept from throwing past app.quit(), and if the process is somehow still
 * here a few seconds later it leaves anyway.
 */
const quit = () => {
  quitting = true;
  /* Taken down before the loop stops, so the name is released and no host is
     left holding a card for a player that has gone. */
  if (mpris) { try { mpris.destroy(); } catch (e) {} mpris = null; }
  /* Electron does this on the way out anyway; saying it here is what makes a
     relaunch -- which is the same process asking for the keys again -- find
     them free rather than held by the copy that is leaving. */
  try { globalShortcut.unregisterAll(); } catch (e) {}
  if (portalKeys) { try { portalKeys.close(); } catch (e) {} }
  const stuck = setTimeout(() => {
    console.warn('quit: still running %ds after Quit; leaving now', QUIT_GRACE_MS / 1000);
    app.exit(0);
  }, QUIT_GRACE_MS);
  if (stuck.unref) stuck.unref();
  app.quit();
};

/* Whose request this is, for the channels that change something. Each of the
   client's own windows has a preload and a bridge of its own. The WhatsApp
   pages have theirs too, and it sends nothing but wa: channels -- but those
   pages run Meta's script with contextIsolation off (see pagePreferences), so
   a setting, the passcode and the cache answer only to the window whose
   controls they are, and not to whatever else finds its way to the channel. */
/* What the theme picker in Settings draws each theme with: a small window in
   its colours, the chat list beside the chat, a bubble each way and the
   accent. Only these, by name, and nothing else of the palette's. */
const PICKER_COLOURS = ['name', 'bg', 'card', 'border', 'text', 'textMuted',
  'accent', 'incomingBubble', 'outgoingBubble'];
const settingsPalettes = () => Object.fromEntries(Object.entries(themes.THEMES)
  .map(([key, palette]) => [key, Object.fromEntries(PICKER_COLOURS.map(name => [name, palette[name]]))]));

const sentBy = (event, ...owners) => !!event && owners.some(owner =>
  !!owner && !owner.isDestroyed() && owner.webContents === event.sender);
const fromPanel = event => sentBy(event, settingsWin, fontsWin);

const wireIpc = () => {
  ipcMain.on('wa:log', (event, message) => console.log('page: %s', message));

  /* Issue #32, and src/page/reconnect.js for both. WhatsApp in this page has
     started on its connection: a request goes along with it, to say if the
     network changes under the two of them. */
  ipcMain.on('wa:connecting', event => {
    const page = pageFor(event.sender);
    if (page && page.connection) page.connection.dialling();
  });

  /* And a WhatsApp whose connection the page cannot reach, because it is made in
     a worker, has it ended from here. That takes the rest of the session's
     connections with it, so only WhatsApp's own pages ask, for their own
     session, and only while WhatsApp is not connected anyway. */
  ipcMain.on('wa:drop-connections', event => {
    const page = pageFor(event.sender);
    if (!alive(page)) return;
    page.contents.session.closeAllConnections()
      .catch(err => console.warn('could not close connections: %s', err.message));
  });

  /* One small response at document-start, before either loading screen paints.
     The preload installs the current palette; waiting for did-finish-load lets
     the startup shimmer show through first. Read it again on every navigation
     so a reload uses the theme most recently chosen in Settings. */
  ipcMain.on('wa:initial-theme', event => {
    if (!win || !pageFor(event.sender)) {
      event.returnValue = null;
      return;
    }
    const theme = config.get('view.theme') || 'system';
    const accent = desktopAccent();
    const marks = themes.markFor(theme, accent);
    event.returnValue = {
      css: style.alsoClosing(themes.getWebThemeCss(theme, accent)),
      fontFaces: fontFaceCss(),
      attributes: { [themes.MARK]: marks.theme, [themes.ACCENT_MARK]: marks.accent },
    };
  });

  /* What the page is actually playing, which is the only thing that should put
     a card in the notification centre. Anything that is not a note the user
     chose to listen to never gets here -- the page settles that, where the
     element is (see watchCard in src/page/inject.js). */
  ipcMain.on('wa:media', (event, info) => {
    if (!mpris) return;
    const state = info && info.state;
    const page = pageFor(event.sender);
    if (page && (state === 'playing' || state === 'paused')) mediaPage = page;
    /* A note stopping in one account says nothing about one paused in another. */
    else if (page && mediaPage && page !== mediaPage) return;
    if (state === 'playing' || state === 'paused') {
      mpris.present({
        state: state === 'playing' ? 'Playing' : 'Paused',
        durationSec: info.durationSec,
        positionSec: info.positionSec,
      });
      return;
    }
    mpris.withdraw();
  });

  /* The lock's own page, which is the only thing that can ask. */
  ipcMain.handle('lock:unlock', (event, passcode) => {
    if (!lockView || event.sender !== lockView.webContents) return { ok: false };
    try {
      if (!lock.verify(passcode)) return { ok: false };
      unlockApp();
      return { ok: true };
    } catch (err) {
      /* Too many wrong answers: the manager throws with how long is left, and
         that is the one thing worth putting in front of whoever is typing. */
      return { ok: false, wait: err.message };
    }
  });

  ipcMain.handle('lock:status', () => ({
    hasPasscode: lock.hasPasscode(),
    timeout: Number(config.get('lock.timeout')) || 0,
    onSystemLock: config.get('lock.on-system-lock') !== false,
  }));

  ipcMain.handle('lock:set-passcode', (event, passcode) => {
    if (!fromPanel(event)) return { ok: false, why: 'That did not work' };
    try { lock.setPasscode(passcode); return { ok: true }; }
    catch (err) { return { ok: false, why: err.message }; }
  });

  ipcMain.handle('lock:remove-passcode', (event, passcode) => {
    if (!fromPanel(event)) return { ok: false, why: 'That did not work' };
    try { lock.removePasscode(passcode); }
    catch (err) { return { ok: false, why: err.message }; }
    /* Taken off from Settings while the window was covered. */
    if (lockView) unlockApp();
    return { ok: true };
  });

  ipcMain.on('lock:now', event => {
    if (!fromPanel(event)) return;
    if (!lockApp('the settings window')) console.log('lock: no passcode set, so nothing to lock');
    /* Settings keeps the keyboard otherwise, and the lock is not in it. */
    else if (windowOnScreen()) win.focus();
  });

  ipcMain.handle('custom-css:open', async event => {
    if (!fromPanel(event)) return false;
    await openCustomCss();
    return true;
  });

  ipcMain.handle('settings:get', () => {
    return {
      theme: config.get('view.theme') || 'system',
      autostart: autostart.isEnabled(),
      closeToTray: !!config.get('behaviour.close-to-tray'),
      minimizeToTray: !!config.get('behaviour.minimize-to-tray'),
      globalKeys: globalKeysState(),
      rememberSize: config.get('window.remember-size') !== false,
      notifyEnabled: !!config.get('notifications.enabled'),
      notifySound: !!config.get('notifications.sound'),
      outgoingSound: !!config.get('notifications.outgoing-sound'),
      zoom: Number(config.get('view.zoom')) || 1.0,
      fontSize: Number(config.get('view.font-size')) || 16,
      /* Every theme's colours, Dark and Light among them, so the theme picker
         can draw each choice as a small window in the colours it would apply
         rather than as a list of names. Adding a palette to
         src/themes/palettes.js is then the whole change. */
      palettes: settingsPalettes(),
      followDesktopAccent: config.get('view.follow-desktop-accent') !== false,
      forceX11: !!config.get('system.force-x11'),
      hardwareAcceleration: config.get('system.hardware-acceleration') !== false,
      privacyStealth: !!config.get('privacy.stealth'),
      privacyAutoBlur: config.get('privacy.auto-blur') === true,
      privacyHoverReveal: config.get('privacy.hover-reveal') !== false,
      privacyBlurContacts: config.get('privacy.blur-contacts') !== false,
      customCss: !!config.get('view.custom-css'),
      chatCards: !!config.get('view.chat-cards'),
      mpris: config.get('behaviour.mpris') !== false,
      spellcheck: config.get('behaviour.spellcheck') !== false,
      spellcheckLanguages: String(config.get('behaviour.spellcheck-languages') || 'en-US'),
      /* What Chromium will actually answer to on this machine, so the window
         offers the dictionaries it has rather than a text field where a name it
         does not know is typed, accepted, and silently dropped at startup --
         which is what setSpellCheckerLanguages does with the whole list. Arabic
         is the one worth naming: it is the obvious language to reach for here
         and Chromium ships no dictionary for it, so it is simply absent from
         this list and the window says why. */
      spellcheckAvailable: (() => {
        try { return session.defaultSession.availableSpellCheckerLanguages || []; }
        catch (e) { return []; }
      })(),
      /* The family the client draws the page in, so this window can be drawn in
         it too rather than in whatever Chromium picks for a plain page. */
      font: uiFont(),
      /* Everything the font section of that window draws itself from: what was
         chosen, what it falls back to when nothing was, and what is installed.
         The lists come with a bold and an italic flag per family, because a
         switch for a face the font has not got is a switch that does nothing --
         and one round trip here is cheaper than one per family the owner
         scrolls past. */
      fonts: {
        desktop: desktop.interfaceFont(),
        systemArabic: fonts.defaultFor('ar'),
        latin: {
          inherit: !!config.get('fonts.latin-inherit'),
          family: config.get('fonts.latin-family') || '',
          size: Number(config.get('fonts.latin-size')) || 100,
          bold: !!config.get('fonts.latin-bold'),
          italic: !!config.get('fonts.latin-italic'),
        },
        arabic: {
          inherit: !!config.get('fonts.arabic-inherit'),
          family: config.get('fonts.arabic-family') || '',
          size: Number(config.get('fonts.arabic-size')) || 100,
          bold: !!config.get('fonts.arabic-bold'),
          italic: !!config.get('fonts.arabic-italic'),
        },
        available: fonts.installed(),
      },
    };
  });

  /* System, or a palette by its name, and nothing else: the name is written
     into the config file and handed to the stylesheet as it is. */
  ipcMain.handle('settings:set-theme', (event, theme) => {
    const known = theme === 'system' ||
      (typeof theme === 'string' && Object.prototype.hasOwnProperty.call(themes.THEMES, theme));
    if (!fromPanel(event) || !known) return false;
    setTheme(theme);
    return true;
  });

  ipcMain.handle('settings:set-autostart', (event, enable) => {
    if (!fromPanel(event)) return false;
    setAutostart(!!enable);
    return true;
  });

  /* The desktop's own dialog for the keys it holds. */
  ipcMain.on('settings:change-keys', event => {
    if (fromPanel(event) && portalKeys) portalKeys.configure();
  });

  /* Only a setting the client knows, with a value of its type -- see settable
     in src/config.js, which also keeps the lock's own switch out of reach. */
  ipcMain.handle('settings:set', (event, key, value) => {
    if (!fromPanel(event)) return { ok: false };
    if (!settable(key, value)) {
      console.warn('settings: refused to write %s', typeof key === 'string' ? key : typeof key);
      return { ok: false };
    }
    return changeSetting(key, value);
  });

  /*
   * What the cache is holding, and a way to drop it.
   *
   * WhatsApp Web keeps every picture, sticker and avatar it has ever drawn, and
   * on a busy account that is gigabytes nobody asked for and nothing offers to
   * clear. This is the cache only -- the session, the chats and the login are
   * in storage this does not touch, so dropping it costs a slower first scroll
   * and nothing else.
   */
  ipcMain.handle('storage:size', async () => {
    let total = 0;
    for (const ses of allSessions()) {
      try { total += await ses.getCacheSize(); } catch (e) { /* that one says nothing */ }
    }
    return total;
  });

  /* Every account's, because the row in Settings is one row. */
  ipcMain.handle('storage:clear', async event => {
    if (!fromPanel(event)) return { ok: false };
    let before = 0;
    try {
      for (const ses of allSessions()) {
        before += await ses.getCacheSize().catch(() => 0);
        await ses.clearCache();
        await ses.clearCodeCaches({});
      }
    } catch (err) {
      console.warn('storage: could not clear the cache (%s)', err.message);
      return { ok: false };
    }
    console.log('storage: dropped %d MB of cache', Math.round(before / 1048576));
    return { ok: true, freed: before };
  });

  /* Whichever window asked, rather than the settings window by name: the same
     preload is behind both of them, and a Fonts window that closed the settings
     instead would be the funniest bug in this file. */
  ipcMain.on('settings:close', event => {
    const asked = BrowserWindow.fromWebContents(event.sender);
    if (asked && !asked.isDestroyed()) asked.close();
  });

  /* The one thing a font change can ask for that a stylesheet cannot do -- see
     changeSetting. Relaunched rather than merely restarted so the new process
     inherits FONTCONFIG_FILE and reads the document that was just rewritten;
     the file is the same path, so the retry guard at the top of this file sees
     nothing to do and the client comes back once, not twice. */
  ipcMain.on('settings:restart', event => {
    if (!fromPanel(event)) return;
    console.log('restarting at the settings window\'s request');
    quitting = true;
    relaunch();
    app.quit();
  });

  /* What the About window draws itself from. The versions underneath are worth
     having here rather than only in a log: they are the first thing anybody
     asks for in a bug report, and they are the one thing on that window that can
     be selected and copied. */
  ipcMain.handle('about:get', () => {
    /* Opening this window is the moment somebody wants to know, so it asks --
       unless it was told minutes ago, in which case the answer it already has is
       the same answer and appears without a wait. */
    const checkNow = aboutShouldCheck || Date.now() - lastUpdateAt > UPDATE_FRESH_MS;
    aboutShouldCheck = false;
    return {
      name: TITLE,
      version: currentVersion(),
      /* The launcher's own icon, read from data/ next to this file -- the same
         file the desktop draws, rather than a copy drawn for this window. */
      icon: `../data/icons/128/apps/${APP_ID}.png`,
      license: manifest.license,
      author: String(manifest.author || '').replace(/\s*<[^>]*>/, ''),
      electron: process.versions.electron,
      chromium: process.versions.chrome,
      node: process.versions.node,
      theme: config.get('view.theme') || 'system',
      font: uiFont(),
      update: lastUpdate,
      checkNow,
    };
  });

  ipcMain.handle('about:check-update', () => new Promise(resolve => checkForUpdates(resolve)));

  ipcMain.on('about:open', (_, where) => openSite(where));

  ipcMain.on('about:close', () => {
    if (aboutWin && !aboutWin.isDestroyed()) {
      aboutWin.close();
    }
  });

  /* The font stack the page actually asks for. fontconfig is read once per
     process, so a family learned here takes effect on the next start -- which
     is the price of not having to guess what WhatsApp will name its font next. */
  ipcMain.on('wa:font-stack', (event, stack) => {
    if (!forcingFont() || typeof stack !== 'string') return;
    if (stack === pageFontStack) return;
    pageFontStack = stack;
    /* Applied straight away rather than on the next start: an @font-face alias
       is a stylesheet, and a stylesheet can be inserted into a page that is
       already open. */
    applyStyle();
    fonts.learn(app.getPath('userData'), stack.split(','));
  });

  /* Wrapped rather than passed: ipcMain hands the event in as the first
     argument, and the first argument here is what the log says the raise was
     for.
   *
   * And by the same door as the click itself, because this is that click: the
   * page is handed the notification back, WhatsApp's own handler opens the
   * conversation and calls window.focus() on the way (see src/preload.js), so
   * this arrives a beat behind every banner click. Sent through showWindow it
   * would do the very re-map the click had just been spared -- which is what
   * RAISE_COALESCE_MS was holding off, and holds off no longer now that the
   * click itself asks for nothing to coalesce with. */
  ipcMain.on('wa:focus-request', event => {
    /* Only the account on screen may bring the window forward. One behind it
       asking is WhatsApp being WhatsApp in a page nobody is looking at, and a
       window raised for that would show the owner some other account. */
    if (pageFor(event.sender) !== shown) return;
    showWindowForClick('the page asked for the focus');
  });

  /* WhatsApp is up in the page and is being asked for the link. */
  ipcMain.on('wa:link-taken', event => {
    const page = pageFor(event.sender);
    if (page) page.pendingLink = null;
  });

  /* WhatsApp's own page for a link the page could not open in place. The link
     is in its address, so there is nothing left to tell the page that comes. */
  const loadForLink = (page, url) => {
    page.pendingLink = null;
    page.host.loadURL(url).catch(() => {});
  };

  /* The page could not find WhatsApp's own modules for opening a chat, so it is
     asked for the page WhatsApp serves for the purpose. A reload, and the last
     resort: it is what still works on the morning those module names change. */
  ipcMain.on('wa:link-unresolved', (event, chat) => {
    const page = pageFor(event.sender);
    const phone = links.digitsOf(chat && chat.phone);
    if (!phone || !alive(page)) return;
    const query = 'phone=' + encodeURIComponent(phone) +
                  (page.pendingText ? '&text=' + encodeURIComponent(page.pendingText) : '');
    page.pendingText = '';
    console.log('loading WhatsApp\'s own send page for +%s', phone);
    loadForLink(page, 'https://web.whatsapp.com/send?' + query);
  });

  /* The dialog the page could not draw, on the page WhatsApp draws it on. This
     is the old behaviour entire, and it is reached only when the modal's module
     names have stopped answering -- a reload, which is why it is last. */
  ipcMain.on('wa:invite-unresolved', (event, invite) => {
    const page = pageFor(event.sender);
    const code = links.inviteOf(invite && invite.code);
    if (!code || !alive(page)) return;
    console.log('loading WhatsApp\'s own invite page for %s', code);
    loadForLink(page, 'https://web.whatsapp.com/accept?code=' + encodeURIComponent(code));
  });

  /* The catalogue the page could not open in place, on the page WhatsApp
     serves for it: /catalog/<number> is where "Continue to WhatsApp Web" points
     and it is what opened the catalogue in a browser in the report. A reload,
     and last for that reason. Everything in the request is checked again here:
     it is a URL this process builds and loads. */
  ipcMain.on('wa:shop-unresolved', (event, shop) => {
    const page = pageFor(event.sender);
    if (!alive(page)) return;
    const url = shopURL(shop);
    if (!url) return;
    console.log('loading WhatsApp\'s own %s page', shop.product ? 'product' : 'catalogue');
    loadForLink(page, url);
  });

  /* The channel the page could not open in place, on WhatsApp's own page for
     it: a reload, and last for that reason. */
  ipcMain.on('wa:channel-unresolved', (event, what) => {
    const page = pageFor(event.sender);
    if (!alive(page)) return;
    const url = channelURL(what);
    if (!url) return;
    console.log('loading WhatsApp\'s own page for a channel');
    loadForLink(page, url);
  });

  /* The composer is up and empty, so the message the link carried can go in.
     Not with execCommand from the page: an evaluated script has no user gesture
     behind it and WhatsApp's editor takes the call and stays empty -- measured,
     and the same finding the #type probe in debug.js is written around.
     insertText goes in through the path a keyboard uses, and only this process
     can call it. */
  ipcMain.on('wa:composer-ready', event => {
    const page = pageFor(event.sender);
    if (!alive(page) || !page.pendingText) return;
    page.contents.focus();
    page.contents.insertText(page.pendingText);
    if (lockView) focusFront();
    console.log('put the link\'s message in the composer (%d characters)', page.pendingText.length);
    page.pendingText = '';
  });

  /* The chat list watcher nudges us for every message it sees land, which is what
     makes a banner per message possible at all. The document title cannot do that
     job: its number counts unread CHATS, so the second and third message from one
     person leave "(1) WhatsApp" exactly as it was and nothing fires. */
  ipcMain.on('wa:arrival', event => {
    const page = pageFor(event.sender);
    if (!page) return;
    /* Refused outright while the store is answering. This nudge is the chat-list
       watcher's, and the watcher stops sending it then -- this is the second
       half of that gate, so a report already in flight when the store came up
       does not turn into a duplicate banner. */
    if (page.storeLive) return;
    if (!bannersAreOurs(page)) return;
    page.lastArrivalAt = Date.now();
    describeThenNotify(page);
  });

  /* A notification WhatsApp Web itself decided to raise, intercepted in the page
     and handed over with the sender's picture already fetched. The click goes
     back to the page, whose own handler opens the conversation. */
  ipcMain.on('wa:page-notification', (event, note) => {
    const page = pageFor(event.sender);
    if (!page || !note) return;
    /* While the store answers it announces messages, reactions, story mentions
       and calls itself, and the page's own copy of one of those is a duplicate.
       What the page marks as beyond the store -- WhatsApp's notification test,
       a poll vote, a call answered elsewhere -- has no other way out. See
       storeCovers in src/page/inject.js. */
    if (page.storeLive && note.beyondStore !== true) return;
    if (!config.get('notifications.enabled')) return;
    /* The page says whether this chat is a group, because WhatsApp's own body
       reads "Sender: message" for one and the bare message for the other, and
       nothing in the text tells them apart. */
    const { sender, message: said, mark } = readBody(note.body, note.group);
    /* And the mark for what kind of thing it is, which this path never used to
       put on. The chat-list watcher labelled every preview it read; the
       notifications WhatsApp Web raises itself came through with WhatsApp's own
       bare "Sticker" and no glyph -- and those are every notification raised
       while the window is not in front, which is most of them. Same table both
       sides now, so the two also agree on what a message is called and the
       deduplication between them keeps working. */
    const message = mediaFromWords(said) || said;

    const banner = banners.show({
      /* One beyond the store is announced by nothing else, so it is never the
         same message reported twice -- and "Send again" pressed a few seconds
         after "Send" has to raise a second banner, not be taken for a repeat. */
      identity: tagged(page, [note.chat || note.title, sender, message]
        .concat(note.beyondStore === true ? [String(note.id)] : []).join(SEP)),
      /* Keyed on the chat the page found in its list rather than on the title
         WhatsApp wrote, so this path and the watcher's agree on what a chat is
         called. The withdrawal side speaks chat-list names and nothing else: a
         key that does not appear there is a notification nothing can take
         down. */
      key: tagged(page, note.chat || note.title),
      title: bannerTitle(page, pushName(note.title)),
      body: bidi.line(sender, message, inWords(mark)),
      redacted: bidi.words(inWords(mark), inWords(kindOf(message))),
      icon: note.avatar,
      onClick: () => {
        /* The account first, so the page WhatsApp opens the chat in is the one
           on screen by the time the window is. */
        showAccount(page.id, 'a banner was clicked', { opening: true });
        showWindowForClick('a banner was clicked');
        if (alive(page)) page.contents.send('wa:notification-clicked', note.id);
      },
    });
    if (banner) {
      page.pageBanners.set(note.id, banner);
      /* Most of these are never mentioned again: a banner the user clicked, or
         one withdrawn when its chat was read, is finished with and WhatsApp
         never names its id. Trimmed oldest-first rather than tracked, which a
         client left running for days needs and nothing else would do. */
      while (page.pageBanners.size > 256) page.pageBanners.delete(page.pageBanners.keys().next().value);
    }
    /* And the tone, because the page's own has been silenced for this.
     *
     * `silent` on the notification is deliberately not honoured. In the web API
     * it means "raise this without the browser's own sound", and a page that
     * plays its own tone through an <audio> element -- which is exactly what
     * WhatsApp Web does -- has every reason to set it. Honouring it here, with
     * that tone silenced, would leave the one case this whole change is about
     * making no sound at all. It is logged instead, so the truth about which
     * notifications carry it is in the log rather than in a guess. */
    if (banner) {
      /* What kind of thing it was, and never a word of what it said. This is the
         one line that answers "the sticker arrived without its mark" from a log
         instead of from a screenshot. */
      console.log('raised: %s', mark + (mediaFromWords(said) || 'a message of words'));
      if (note.silent) console.log('the page asked for a silent notification; the tone is played anyway');
      playTone(page);
    }
  });

  /*
   * WhatsApp Web closing a notification of its own.
   *
   * It does this for two very different reasons and says which for neither. One
   * is the message having been read -- on the phone, most often -- and that is
   * a banner this client should take down with it. The other is housekeeping:
   * it closes notifications it has finished with, and it does so in batches, so
   * a sticker arriving used to sweep every earlier message out of the
   * notification centre along with it. That was the report, and taking the
   * disposal out altogether was the fix -- which left the phone case unhandled.
   *
   * The chat itself settles it. A close for a chat that still has something
   * waiting is housekeeping and is ignored; a close for a chat with nothing
   * unread left is the message having been read, and the banner goes.
   */
  ipcMain.on('wa:page-notification-close', (event, note) => {
    const page = pageFor(event.sender);
    if (!note || !page) return;
    const banner = page.pageBanners.get(note.id);
    page.pageBanners.delete(note.id);
    if (!banner) return;
    const chat = chatOfKey(page, banner.key);
    if (page.unreadChatNames.has(chat)) {
      console.log('WhatsApp closed its notification for %s but the chat still has ' +
                  'something unread; leaving the banner up', chat);
      return;
    }
    banner.dispose();
    console.log('withdrew a notification for %s: WhatsApp closed it and the chat is caught up',
                chat);
  });

  /* ------------------------------------------------ WhatsApp's own store */

  ipcMain.on('wa:store-ready', (event, state) => {
    const page = pageFor(event.sender);
    if (!page) return;
    const ready = !!(state && state.ready);
    /* Before the early return: storeLive outlives a reload, and the boot watch
       needs to hear from every WhatsApp that comes up. */
    if (ready && page.connection) page.connection.ready();
    /* A store that has just come up has not reported any reactions yet; what
       the last one said went with it. */
    if (page.unseenReactions) { page.unseenReactions = 0; refreshUnread(); }
    if (ready === page.storeLive) return;
    page.storeLive = ready;
    if (!ready) {
      console.log('WhatsApp\'s store is not answering; the chat list watcher is in charge');
      /* And so is the title, which was not listened to while the store was: a
         page left with nothing waiting has said so already, and does not say
         it again. */
      onTitle(page, page.title);
      return;
    }
    /* What the chat list had been reporting is not carried over: it speaks in
       display names and the store speaks in chat ids, and a mixed set is a set
       nothing can withdraw from. The store's own report of what is unread
       follows immediately behind this. */
    page.unreadChatNames = new Set();
    for (const timer of page.withdrawing.values()) clearTimeout(timer);
    page.withdrawing.clear();
  });

  /* One message, as WhatsApp described it: a message id, a chat id, the sender
     when there is one, and a mark for what kind of thing arrived. Nothing here
     is parsed out of a sentence -- the "Sender: message" split that a
     notification body used to need, and the heuristic that decided a direct
     message reading "the link is https://..." came from somebody called "the
     link is https", are both gone with the body they were reading. */
  ipcMain.on('wa:store-message', (event, note) => announceStoreMessage(pageFor(event.sender), note));

  /* A message landing in the conversation the user is looking at, on screen and
     in front of them. Nothing: no banner, and no tone either. The bubble was
     drawn under their eyes as it arrived and there is nothing left for an
     announcement to tell them -- which is the owner's own rule for this case,
     stated twice. A tone was put here for a moment, on the reasoning that
     WhatsApp's own had been muted and the case would otherwise go silent, and
     silent is exactly what it is meant to be. */
  /* A telephone ringing, which is the one banner here that announces something
     still happening rather than something that has happened.
   *
   * It is an ordinary banner and deliberately so. Keeping one on the screen for
   * the whole of a call needs critical urgency, and GNOME's rule for a critical
   * banner is that it stands until it is acted on -- the pointer moving over it
   * and away, which is how every other banner is waved off, does nothing to it
   * at all. The owner asked for the pointer to work. So this behaves like any
   * other: it shows, it is waved away or slides off by itself, and it waits in
   * the notification centre -- where it can still be clicked to take the call --
   * until the ringing stops and it is withdrawn.
   *
   * No tone. WhatsApp Web rings for an incoming call through its own audio and
   * this client has never muted that -- playing one here would be a second
   * sound over the first. */
  ipcMain.on('wa:store-ringing', (event, note) => {
    const page = pageFor(event.sender);
    if (!page || !note || !note.chat || !note.title || !note.call) return;
    if (!storeBannersAreOurs(page)) return;

    page.chatTitles.set(note.chat, note.title);

    const ring = 'ring' + SEP + note.call;
    const banner = banners.show({
      /* The call, not the message. The banner for a call that was missed is
         keyed on the message it was written into, so the two live side by side
         for the moment it takes one to replace the other. */
      identity: tagged(page, ring),
      msgId: tagged(page, ring),
      key: tagged(page, note.chat),
      /* Not a message, so nothing about the chat being read takes it down. */
      ongoing: true,
      title: bannerTitle(page, note.title),
      body: bidi.line(note.sender, inWords(note.mark)),
      redacted: inWords(note.mark),
      icon: note.avatar,
      onClick: () => {
        showAccount(page.id, 'a ringing banner was clicked', { opening: true });
        showWindowForClick('a ringing banner was clicked');
        if (alive(page))
          page.contents.send('wa:store-open', { chat: note.chat, name: note.title });
      },
    });
    if (!banner) return;
    page.ringing.add(ring);
    console.log('ringing: %s in %s', note.mark, note.title);
  });

  /* And the ringing stopping, whatever stopped it. What follows -- a banner for
     the call that was missed, and then everything held while it rang -- is not
     this handler's business. */
  ipcMain.on('wa:store-ring-over', (event, note) => {
    const page = pageFor(event.sender);
    if (!page || !page.storeLive || !note || !note.call || !banners) return;
    const ring = 'ring' + SEP + note.call;
    page.ringing.delete(ring);
    if (banners.closeMessage(tagged(page, ring)))
      console.log('the telephone has stopped ringing in %s',
                  page.chatTitles.get(note.chat) || note.chat);
  });

  ipcMain.on('wa:store-open-arrival', event => {
    const page = pageFor(event.sender);
    if (!page || !storeBannersAreOurs(page)) return;
    console.log('a message in the chat on screen: nothing raised, and nothing played');
  });

  /* Read. Here, on the phone, or on another desktop -- WhatsApp does not say
     which and it does not matter. */
  ipcMain.on('wa:store-read', (event, state) => {
    const page = pageFor(event.sender);
    if (!page || !page.storeLive || !state) return;
    storeRead(page, state.chat, Number(state.unread) || 0);
  });

  ipcMain.on('wa:store-active', (event, state) => {
    const page = pageFor(event.sender);
    if (!page || !page.storeLive || !state) return;
    storeActive(page, state.chat || '');
  });

  ipcMain.on('wa:store-unread', (event, map) => {
    const page = pageFor(event.sender);
    if (!page || !page.storeLive) return;
    storeUnread(page, map);
  });

  /* Deleted for everyone. The banner for that one message comes down and nothing
     is raised in its place -- the phone withdraws it silently, and a notification
     announcing that a message the user never read has been deleted tells them
     about a message twice over and about its contents not at all. */
  ipcMain.on('wa:store-gone', (event, state) => {
    const page = pageFor(event.sender);
    if (!page || !page.storeLive || !state || !state.msg || !banners) return;
    const closed = banners.closeMessage(tagged(page, state.msg));
    if (!closed) return;
    /* The two things that take one notification down rather than a chat's worth
       of them, told apart in the log because they are told apart nowhere else:
       a message deleted for everyone, and a reaction taken back or read. */
    console.log('withdrew %d notification(s) in %s: %s', closed,
                page.chatTitles.get(state.chat) || state.chat || 'a chat',
                String(state.msg).startsWith('reaction') ? 'the reaction is gone'
                                                         : 'the message was deleted');
  });

  /* How many chats hold a reaction the user has not seen (issue #31). Not
     unread messages, so the number on the launcher stays as it is; the tray
     is marked for them, and says why. */
  ipcMain.on('wa:store-reactions', (event, state) => {
    const page = pageFor(event.sender);
    if (!page || !state) return;
    page.unseenReactions = Number(state.chats) || 0;
    refreshUnread();
  });

  ipcMain.on('wa:store-count', (event, count) => {
    const page = pageFor(event.sender);
    if (!page || !page.storeLive || !count || typeof count.messages !== 'number') return;
    page.unreadMessages = count.messages;
    page.waitingChats = Number(count.chats) || 0;
    refreshUnread();
  });

  /* The conversation on screen, reported by the page when it changes and again
     whenever the window comes back. This is the signal that takes a banner down
     the moment the user opens the chat -- the unread report below cannot: it is
     refused for the first few seconds of a banner's life, and it is sent only
     when the answer changes, so those few seconds used to be for ever. */
  ipcMain.on('wa:open-chat', (event, name) => {
    const page = pageFor(event.sender);
    if (!page || page.storeLive) return;
    page.openChat = typeof name === 'string' ? name : '';
    withdrawOpen(page);
  });

  /* Which chats still have something unread, reported by the page whenever the
     answer changes. A notification is an unread message made visible, so when
     the message stops being unread the notification has no business staying on
     screen -- and it stops being unread whether it was read here or on the
     phone, because WhatsApp Web clears the pill either way. */
  ipcMain.on('wa:unread-chats', (event, names) => {
    const page = pageFor(event.sender);
    if (!page || page.storeLive) return;
    if (!Array.isArray(names) || !banners) return;
    page.unreadChatNames = new Set(names);
    const held = banners.keys().map(key => chatOfKey(page, key)).filter(chat => chat !== null);
    /* Names, never messages. Which chats are unread and which still have a
       banner up is the whole of the withdrawal question, and it is the one thing
       a log of this path has to be able to answer. */
    if (held.length)
      console.log('unread: [%s]; banners still up for: [%s]', names.join(', '), held.join(', '));
    for (const key of new Set([...held, ...page.withdrawing.keys()])) withdrawRead(page, key);
  });

  /* How many messages are waiting, counted off the unread pills rather than
     inferred from the document title. This is the number the badge wants. */
  ipcMain.on('wa:unread-count', (event, count) => {
    const page = pageFor(event.sender);
    if (!page || page.storeLive) return;
    if (!count || typeof count.messages !== 'number') return;
    page.unreadMessages = count.messages;
    page.waitingChats = Number(count.chats) || 0;
    refreshUnread();
  });

  /* ------------------------------------------------------- the accounts */

  /* Who a page is, as WhatsApp's own registry says: the number, the name and
     the picture, which is what the other pages draw it with. */
  ipcMain.on('wa:account-me', (event, me) => {
    const page = pageFor(event.sender);
    if (!page || !me || typeof me !== 'object' || removing.has(page.id)) return;
    const phone = typeof me.phone === 'string' ? me.phone : '';
    /* Linked just now to a number another account here already has: the same
       account twice over, which helps nobody and doubles every banner. The copy
       just linked is signed out again and the one that was here comes forward. */
    const holder = page.id !== MAIN && !accounts.linked(page.id) ? accounts.holder(phone, page.id) : null;
    if (holder) {
      console.log('accounts: the account just linked is already here; signing the copy out');
      /* Taken out first and the one that was here shown after: shown first,
         the copy would be dropped as an account nobody scanned, without the
         sign-out that takes it off the phone. */
      removeAccount(page.id, { confirmed: true, quiet: true, signedIn: true }).then(() => {
        showAccount(holder.id, 'the account was already here');
        const say = accountSay();
        dialog.showMessageBox(win, {
          type: 'info', buttons: ['OK'], noLink: true,
          message: say.duplicate(accounts.labelOf(holder.id)),
          detail: say.duplicateDetail,
        }).catch(() => {});
      });
      return;
    }
    const linking = page.id !== MAIN && !accounts.linked(page.id);
    if (!accounts.report(page.id, { phone, name: me.name, picture: me.picture })) return;
    console.log('accounts: %s is signed in', page.id === MAIN ? 'the first account' : 'another account');
    /* A code scanned just now: WhatsApp goes from its login page to the client
       without loading the page again, so the grace that keeps a launch's
       backlog quiet would have run out on the login page. It starts over here,
       where the account's history is about to sync in. */
    if (linking) page.loadedAt = Date.now();
    sendAccounts();
  });

  ipcMain.on('wa:account-switch', (event, id) => {
    if (!pageFor(event.sender) || typeof id !== 'string') return;
    showAccount(id, 'the rail');
  });

  ipcMain.on('wa:account-add', event => {
    if (!pageFor(event.sender)) return;
    addAccount();
  });

  ipcMain.on('wa:whats-new-shown', (event, note) => {
    if (pageFor(event.sender) !== whatsNewPage || !whatsNewPage || !note) return;
    if (whatsNew.markSeen(note.id)) whatsNewShown = true;
  });

  ipcMain.on('wa:whats-new-done', (event, note) => {
    if (!whatsNewShown || !whatsNewPage || pageFor(event.sender) !== whatsNewPage) return;
    whatsNewPage = null;
    if (!lock.isLocked && note?.id === 'accounts' && note.acted === true) addAccount();
  });

  ipcMain.on('wa:account-menu', (event, id) => {
    if (!pageFor(event.sender) || typeof id !== 'string') return;
    accountMenu(id);
  });
};

/* Where the chooser opens: the folder the last download was pointed at, and
   ~/Downloads until there has been one. Checked rather than trusted -- a folder
   remembered from a removable disk that is not mounted this time would open the
   dialog on nothing. */
const downloadStart = () => {
  const kept = String(config.get('media.download-dir') || '');
  try { if (kept && fs.statSync(kept).isDirectory()) return kept; } catch (e) {}
  return app.getPath('downloads');
};

const rememberDownloadDir = dir => {
  if (!dir || dir === config.get('media.download-dir')) return;
  config.set('media.download-dir', dir);
  config.save();
};

/* A download asks where it should go, every time.
 *
 * This used to drop every file in ~/Downloads without a word, on the reasoning
 * that a phone does the same. The owner asked for the chooser instead -- "لما
 * اعمل download لحاجه ... يقولي اختار الفولدر اللي عايز تعمل download فيه
 * وتيجي كل مره" -- and this is the half a phone gets wrong on a desktop: a
 * file saved somewhere you chose is filed, and a file in ~/Downloads is one
 * more thing to find later.
 *
 * The dialog is not raised here. Electron shows the desktop's own save dialog
 * for any download whose save path is left unset, so the work is to NOT set one
 * and to dress the dialog it puts up: the name WhatsApp sent, in the folder the
 * last one went to. Cancelling it cancels the download, which is Chromium's
 * behaviour and the right one -- there is nowhere to put the file.
 *
 * With the switch off it goes back to what it did: ~/Downloads, no dialog, and
 * a number on the end of a name that is already taken rather than a file
 * quietly written over. */
/* The names given to downloads that are still coming. Pictures sent together
   have one name between them and are saved together, and a file is not on the
   disk before its first bytes are: two of them got the same name, and one was
   written over the other. */
const savingTo = new Set();

const wireDownloads = ses => {
  ses.on('will-download', (event, item) => {
    const name = item.getFilename();

    if (config.get('media.ask-where-to-save') !== false) {
      item.setSaveDialogOptions({ defaultPath: path.join(downloadStart(), name) });
      item.once('done', (e, state) => {
        /* Cancelled is the dialog waved away, and it is a normal answer here
           rather than a failure: nothing is saved, and the log says which of
           the two happened so a missing file is not a mystery. */
        if (state !== 'completed') { console.log('download %s: %s', state, name); return; }
        const saved = item.getSavePath();
        console.log('downloaded %s', saved);
        rememberDownloadDir(path.dirname(saved));
      });
      return;
    }

    const downloads = app.getPath('downloads');
    const ext = path.extname(name);
    const stem = path.basename(name, ext);
    let target = path.join(downloads, name);
    for (let n = 1; savingTo.has(target) || fs.existsSync(target); n++)
      target = path.join(downloads, `${stem} (${n})${ext}`);
    savingTo.add(target);
    item.setSavePath(target);
    item.once('done', (e, state) => {
      savingTo.delete(target);
      if (state !== 'completed') { console.log('download %s: %s', state, name); return; }
      console.log('downloaded %s', target);
    });
  });
};

/* WhatsApp asks for notifications, for the microphone and camera when a call
   starts, and for the clipboard when something is pasted. Nothing else is
   granted: this window shows one site and has no address bar to explain a
   prompt from anywhere else.

   And for persistent storage, on every load, which no browser asks the user
   about. Without it the profile is "best effort": Chromium may clear it when the
   disk runs short of space, and everything this client is lives in it -- the
   linked-device keys and the local copy of every chat. Clearing it is a sign-out
   nobody asked for. Chrome grants it silently to a site the user allowed
   notifications, which WhatsApp always is here; refused, WhatsApp also reports
   "storage bucket persistence denied" as an error of its own on every start. */
const ALLOWED_PERMISSIONS = new Set([
  'notifications', 'media', 'audioCapture', 'videoCapture',
  'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'display-capture',
  'speaker-selection', 'mediaKeySystem', 'idle-detection', 'window-management',
  'persistent-storage',
]);

const wirePermissions = ses => {
  /* The origin is checked as well as the permission, and the check is written to
     survive not being told one. Chromium hands over an empty requestingUrl for
     the media request a call starts with, and an earlier version of this read
     that as "not WhatsApp" and refused the camera -- which is why the check was
     taken out altogether. It is back, with isWhatsApp answering true for the
     empty, blob: and about: URLs that are this window's own. Without it, an
     <iframe> of somebody else's making asks for the microphone and is given
     it. */
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    const url = (details && details.requestingUrl) || (contents && contents.getURL()) || '';
    callback(isWhatsApp(url) && ALLOWED_PERMISSIONS.has(permission));
  });
  ses.setPermissionCheckHandler((contents, permission, origin, details) =>
    isWhatsApp(origin || '') && ALLOWED_PERMISSIONS.has(permission));
  /* This one is not about the camera. It decides which USB, HID and serial
     devices a page may open, and WhatsApp Web asks for none of them -- so the
     answer is scoped to the one origin this window shows rather than left as a
     blanket yes to anything that finds its way into it. */
  ses.setDevicePermissionHandler(details =>
    isWhatsApp((details && details.origin) || ''));
};

/* Screen sharing during calls. WhatsApp Web calls getDisplayMedia() when the user
   presses the share-screen button in a call, and Electron does not forward that to
   the compositor on its own -- the page must ask the main process for a source, or
   the request silently goes nowhere. The entire screen is handed over without a
   picker: WhatsApp's own UI already tells the user what they are sharing, and a
   system dialog on top of that would be a speed bump. PipeWire is the path it takes
   on Wayland, and the WebRTCPipeWireCapturer flag in the switches above is what
   enables that. */
const wireScreenSharing = ses => {
  /* Electron will not forward getDisplayMedia anywhere without a handler, so the
     share-screen button in a call silently does nothing until one is set. What
     the handler must never do is fail to answer: a callback that is not called
     leaves the page waiting for ever, which looks exactly like a button that
     does nothing -- the very thing this is here to fix.

     useSystemPicker asks Chromium to run the platform's own chooser and skip
     this handler entirely where it can. That is the right answer wherever it is
     available, and the handler below is what happens where it is not. */
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    /* Wayland picks in the compositor, not here.
     *
     * desktopCapturer.getSources() on a Wayland session goes out to
     * xdg-desktop-portal and waits -- and measured on this session it never came
     * back, for screens and for windows alike, with an eight second ceiling on
     * the measurement. A handler built on it is a handler that never answers,
     * which is how "screen sharing was added" and screen sharing did not work.
     *
     * There is nothing to enumerate anyway. Under WebRTCPipeWireCapturer the
     * portal puts up its own chooser when the stream starts, and it is the only
     * thing on a Wayland session allowed to say what may be captured. So the
     * request is answered at once with the screen Chromium will hand to the
     * portal, and the user picks in the dialog the compositor draws. */
    if (onWayland) {
      console.log('screen sharing: handing the choice to the desktop portal');
      callback({ video: { id: 'screen:0:0', name: 'Entire screen' } });
      return;
    }

    /* X11, where enumeration is local and answers immediately. Windows as well
       as screens: WhatsApp's own button offers both, and a handler that only
       ever answers with a screen turns "share this window" into "share
       everything", which is a privacy bug rather than a missing feature. */
    try {
      const sources = await Promise.race([
        desktopCapturer.getSources({ types: ['screen', 'window'], fetchWindowIcons: false }),
        /* Belt and braces. Whatever else happens, this handler answers. */
        new Promise(resolve => setTimeout(() => resolve(null), 5000)),
      ]);
      if (!sources) {
        console.warn('screen sharing: the desktop did not answer in time');
        callback({ video: null });
        return;
      }
      const source = sources.find(s => s.id.startsWith('screen:')) || sources[0];
      if (!source) {
        console.warn('screen sharing: nothing to share -- no screen or window source');
        callback({ video: null });
        return;
      }
      console.log('screen sharing: handing over "%s"', source.name);
      /* No audio. `loopback` is the system-audio capture Electron implements on
         Windows and nowhere else; passing it here is at best ignored, and the
         microphone is already in the call. */
      callback({ video: source });
    } catch (err) {
      console.warn('screen sharing failed: %s', err.message);
      callback({ video: null });
    }
  }, { useSystemPicker: true });
};

/* WhatsApp Web keys the client it thinks it is talking to off the user agent, and
   the Electron one is not a browser it knows. A plain Chrome string is: the same
   page, the same features, and the device registers as Chrome on Linux rather
   than as something WhatsApp has never heard of. */
const chromeUserAgent = () => {
  const chrome = process.versions.chrome.split('.')[0];
  return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) ` +
         `Chrome/${chrome}.0.0.0 Safari/537.36`;
};

/* A whatsapp: link this client cannot act on, said once in a small banner of
   the client's own rather than left to the log. */
const sayUnopenedLink = verb => {
  try {
    if (!Notification.isSupported()) return;
    const t = createTranslator(desktopLocale());
    new Notification({
      title: TITLE,
      body: t('This WhatsApp link ({{verb}}) cannot be opened here yet.', { verb }),
      icon: appIcon,
      urgency: 'low',
      silent: true,
    }).show();
  } catch (err) { /* the log line above already says it */ }
};

const handleLinkArgv = (argv, why) => {
  const link = links.inArgv(argv);
  if (link) { openLink(link, why); return true; }
  for (const arg of argv) {
    const verb = links.unhandled(arg);
    if (!verb) continue;
    console.log('nothing here opens a whatsapp: "%s" link', verb);
    sayUnopenedLink(verb);
  }
  return false;
};

app.on('second-instance', (event, argv) => {
  /* xdg-open starts a second copy and the instance lock forwards its URL. */
  if (handleLinkArgv(argv, 'a link from the desktop')) return;
  /* A --hidden launch that finds one already running exits without raising the
     window: that is the login autostart arriving on top of a client the user
     started themselves. */
  if (!argv.includes('--hidden')) showWindow('a second copy was started');
});

/* macOS delivers the same thing as an event rather than as argv. Nothing here
   runs there yet, and one line costs less than the next person finding out. */
app.on('open-url', (event, url) => {
  const link = links.from(url);
  if (!link) return;
  event.preventDefault();
  openLink(link, 'a link from the desktop');
});

app.on('window-all-closed', () => {
  /* Nothing to do: the window hides rather than closes, and quitting is what
     Ctrl+Q and the tray's Quit are for. */
});

/* A page that would rather not be unloaded -- see quit(). While the client is
   on its way out the answer is no, for every page it holds: the window's own,
   every other account's and any window WhatsApp opened. At any other time the
   page's wish stands, so a reload never throws away an upload in flight. */
app.on('web-contents-created', (event, contents) => {
  contents.on('will-prevent-unload', unload => {
    if (!quitting) return;
    console.log('quit: a page asked to stay open; quitting anyway');
    unload.preventDefault();
  });
});

app.on('before-quit', () => {
  quitting = true;
  /* The tray keeps a gdbus monitor alive to notice a status icon host coming and
     going; nothing else would take it down. */
  if (tray) tray.destroy();
});

app.whenReady().then(() => {
  sweepAvatars();

  app.userAgentFallback = chromeUserAgent();
  /* The first account's session. Every other account's is configured the same
     way as its page is opened -- see openAccountPage. */
  configureSession(session.defaultSession);

  const initialTheme = config.get('view.theme') || 'system';
  /* A palette answers this from its own background rather than from a second
     key -- see themeMode. */
  nativeTheme.themeSource = themeMode(initialTheme);

  banners = new Banners({
    seconds: Number(config.get('notifications.banner-seconds')) || 12,
    appIcon,
    hidePreview: !!config.get('notifications.hide-preview'),
    /* Asked at the moment a banner is raised, not read once here: the lock goes
       on and off while the client runs, and a banner raised while it is on must
       not spell out who wrote or what they said. */
    isLocked: () => lock.isLocked,
    /* Which messages have already been announced, so a restart does not put the
       whole unread backlog back on screen as though it had just arrived. */
    stateFile: path.join(app.getPath('userData'), 'announced.json'),
  });
  /* Which notification server this is decides whether banners are taken down
     on the client's clock -- see src/notify.js. */
  askNotificationServer(name => { if (banners) banners.setServer(name); });

  wireIpc();
  createWindow();
  /* Every other account the client was quit with, each in a view over the
     window's own page. Nothing at all for a client with one account. */
  openAccounts();

  /* The scheme, and the link that may have asked for this window in the first
     place. Both after createWindow, because the second one needs somewhere to
     put the chat. */
  console.log('whatsapp: links -> %s',
              links.claim(app, APP_ID, { enabled: config.get('links.claim-scheme') !== false }));
  /* A catalogue link that started the client goes the way every other link
     does: held until WhatsApp has loaded, then opened in the page. It was
     tried once as the window's first URL instead -- /catalog/<number>, which
     WhatsApp opens on its own -- but the connection page reloads whatever URL
     the window was created with, every time the network comes back, and that
     put the catalogue up again hours later after any dropped connection. */
  handleLinkArgv(process.argv, 'the link this client was started for');
  if (autostart.refresh()) console.log('autostart: the login entry led nowhere; it starts this AppImage now');

  tray = new TrayIcon({
    locale: desktopLocale(),
    normal: iconFile(24, `status/${APP_ID}-tray.png`),
    attention: iconFile(24, `status/${APP_ID}-tray-attention.png`),
    onToggle: toggleWindow,
    /* Shown and put away are separate here, rather than one toggle, because the
       menu decides which of the two it is offering when it opens and the click
       has to do what the word said -- not what has become true in the seconds
       the menu spent open. */
    onShow: () => showWindow('the tray'),
    onHide: hideWindow,
    /* Asked again as the menu opens, so the item cannot be caught wearing the
       wrong word because an event went missing. */
    getInFront: windowInFront,
    onQuit: quit,
    onSettings: () => openSettings(),
    /* The tray's own way to the fonts -- a window of their own, which is what
       the item says and what the owner asked for. */
    onFonts: () => openFonts(),
    onAbout: () => openAbout(),
    /* Read as the menu is drawn, so the item names a release the daily check
       found without anything having to push it there. */
    getUpdate: () => lastUpdate,
    title: TITLE,
    appId: APP_ID,
  });
  /* The tray is built after the window, so the events that would have told it
     where the window is have already been and gone. */
  tray.setInFront(windowInFront());

  startMpris();
  watchCustomCss();
  wireGlobalKeys();
  /* Covered before anything is drawn, if it was covered when this was last
     quit: LockManager reads that from disk in its own constructor. */
  if (lock.isLocked) openLock();
  startLockTimer();

  /*
   * One quiet look for a newer version, and then one a day.
   *
   * Nothing is downloaded and nothing pops up: all this can do is put a version
   * on the tray's own item, where somebody who opens the menu will see it. A
   * client installed from a repository whose metadata has not been refreshed
   * otherwise has no way to know a release went out at all. Turn it off with
   * `check = false` under `[updates]` in the config file.
   *
   * Late, rather than at startup: the first seconds belong to the window and to
   * WhatsApp's own connection, and this question can wait for them.
   */
  if (config.get('updates.check') !== false) {
    setTimeout(() => checkForUpdates(), UPDATE_FIRST_MS);
    setInterval(() => checkForUpdates(), UPDATE_EVERY_MS);
  }

  debug.install(() => win, () => banners,
                { show: () => showWindow('the debug rig'), toggle: toggleWindow,
                  onScreen: windowOnScreen,
                  inFront: windowInFront, settings: openSettings, fonts: openFonts,
                  set: changeSetting,
                  about: openAbout, checkUpdate: checkForUpdates,
                  pretendVersion: version => { pretendVersion = version; },
                  lastUpdate: () => lastUpdate,
                  /* The page a plain script is evaluated in: the account on
                     screen's. */
                  contents: () => (alive(shown) ? shown.contents : null),
                  accounts: () => accounts.all().map(one => ({
                    id: one.id, linked: !!one.phone, picture: !!one.picture,
                    open: pages.has(one.id), shown: !!shown && shown.id === one.id,
                    storeLive: pages.has(one.id) && pages.get(one.id).storeLive,
                  })),
                  showAccount: id => showAccount(id, 'the debug rig'),
                  addAccount,
                  removeAccount: (id, ask) => removeAccount(id, { confirmed: !ask }),
                  /* A message from WhatsApp's store, as though it had reached
                     that account -- the one path that otherwise needs a second
                     telephone to rehearse. It is filed under the account's own
                     chat with itself, so clicking it opens that and never some
                     real conversation found by a name that happened to match. */
                  announce: (id, note) => {
                    const own = accounts.get(id) && accounts.get(id).phone;
                    if (!own) { console.log('debug: that account has no number to file it under'); return; }
                    announceStoreMessage(pages.get(id), { ...note, chat: own + '@c.us' });
                  } });

  /* Follow the desktop live: a theme switched from light to dark, or a font
     changed in Settings, should not need the client restarted. */
  desktop.watch(['color-scheme', 'font-name'], key => {
    if (key === 'color-scheme') {
      if ((config.get('view.theme') || 'system') === 'system') wearMode('system');
    } else {
      applyStyle();
    }
  });
});
