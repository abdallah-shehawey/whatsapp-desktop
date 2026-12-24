'use strict';

/*
 * The client's own windows, pressed without a screen.
 *
 * Every other test here drives a module. These two drive the PAGE -- the script
 * inside src/settings.html and the one inside src/fonts.html -- because each of
 * them is one long top-level block, and a block like that has a failure mode
 * nothing else in this repo has: an edit in the middle of it can carry away a
 * declaration that something further down still reads, and nothing says so. The
 * script still parses, the window still opens, every control still draws, and
 * one of them is dead. That is exactly what shipped once: a rewrite of the font
 * section took two constants with it, so pressing + on a stepper threw
 * ReferenceError into a console nobody was reading and the size never moved.
 *
 * So: a DOM stub with just enough in it to run a script and press things, and
 * an assertion per control that the press reaches `setSetting` with the key the
 * client expects. It is not a rendering test and does not pretend to be -- what
 * it covers is that every control in those windows is still wired to something.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { createTranslator } = require('../src/i18n');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');

/* What the client answers `settings:get` with. One answer for both windows,
   because there is one handler behind them. */
const settings = () => ({
  theme: 'dark', autostart: true, closeToTray: true, minimizeToTray: false,
  rememberSize: true,
  notifyEnabled: true, notifySound: true, outgoingSound: false,
  zoom: 1.0, fontSize: 16, font: 'PoetsenOne',
  chatCards: false,
  /* The client sends every theme's colours so the picker can draw each one as
     a small window in them -- Dark and Light as well, which are two of the
     three modes and are drawn there, not again among the palettes. */
  palettes: {
    dark: { name: 'Dark', bg: '#111b21', card: '#202c33', border: '#2a3942', text: '#e9edef',
            textMuted: '#8696a0', accent: '#00a884', incomingBubble: '#202c33', outgoingBubble: '#005c4b' },
    light: { name: 'Light', bg: '#f0f2f5', card: '#ffffff', border: '#d1d7db', text: '#111b21',
             textMuted: '#667781', accent: '#00a884', incomingBubble: '#ffffff', outgoingBubble: '#d9fdd3' },
    oled: { name: 'OLED Black', bg: '#000000', card: '#0c0c0c', border: '#1f1f1f', text: '#f5f5f5',
            textMuted: '#9e9e9e', accent: '#00a884', incomingBubble: '#121212', outgoingBubble: '#003e33' },
    nord: { name: 'Nord', bg: '#2e3440', card: '#3b4252', border: '#4c566a', text: '#eceff4',
            textMuted: '#d8dee9', accent: '#88c0d0', incomingBubble: '#3b4252', outgoingBubble: '#434c5e' },
  },
  spellcheck: true,
  spellcheckLanguages: 'en-US',
  /* What Chromium answers with on the machine this is read from -- three of
     its own, and deliberately no ar: it ships no Arabic dictionary, and the
     window has to say so rather than offer one. */
  spellcheckAvailable: ['en-US', 'en-GB', 'fr'],
  fonts: {
    desktop: 'PoetsenOne',
    systemArabic: 'Noto Naskh Arabic',
    latin: { inherit: true, family: '', size: 100, bold: false, italic: false },
    arabic: { inherit: true, family: '', size: 100, bold: false, italic: false },
    available: {
      latin: [{ name: 'PoetsenOne', bold: false, italic: false },
              { name: 'DejaVu Sans', bold: true, italic: true }],
      arabic: [{ name: 'Noto Naskh Arabic', bold: true, italic: false },
               { name: 'Vazirmatn', bold: true, italic: false }],
    },
  },
});

/* ------------------------------------------------------------- the stub */

const node = id => ({
  id,
  checked: false, disabled: false, value: '', textContent: '', hidden: false,
  /* The theme picker colours each tile through custom properties, which only
     setProperty can write. */
  style: { setProperty(name, value) { this[name] = value; } },
  dataset: {}, options: [],
  classes: new Set(),
  selected: false,
  /* A <select multiple> answers with the options that are picked, and the
     spelling list reads exactly that -- so the stub has to have it, or a
     control that is wired to nothing would still pass. */
  get selectedOptions() { return this.options.filter(option => option.selected); },
  /* Assigning className is how a built element gets its classes, and the row
     below reads them back. */
  set className(value) { this.classes = new Set(String(value).split(/\s+/).filter(Boolean)); },
  get className() { return [...this.classes].join(' '); },
  classList: {
    toggle(name, on) { on ? this.owner.classes.add(name) : this.owner.classes.delete(name); },
    add(name) { this.owner.classes.add(name); },
    remove(name) { this.owner.classes.delete(name); },
    contains(name) { return this.owner.classes.has(name); },
  },
  listeners: {},
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
  appendChild(child) { this.options.push(child); },
  /* The palette row builds its swatches and then asks for them back to mark
     the chosen one, so the children that were appended are what this answers
     with -- a stub that always returned nothing would let a selector that
     matches none of them pass. */
  querySelectorAll(selector) {
    const wanted = selector.replace(/^\./, '');
    return this.options.filter(child => child.classes && child.classes.has(wanted));
  },
  setAttribute() {}, removeAttribute() {},
  scrollIntoView() { this.scrolled = true; },
  focus() {},
  /* Awaited, because every handler in these windows saves over IPC. */
  fire(type) { return Promise.all((this.listeners[type] || []).map(fn => fn())); },
});

/* One window, opened: its markup checked for controls that lead nowhere, its
   script run against the stub, and the presses it took written down. `before`
   gets the nodes and the window just before the script runs, for a test that
   needs a node to behave more like the real one. */
const open = async (file, answer, before = () => {}) => {
  const html = read(file);

  /* Nothing may be looked up that the markup does not carry, and nothing may be
     carried that nothing looks up -- the second half catches a control that was
     drawn and then never wired at all. */
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
  const used = new Set([...html.matchAll(/getElementById\('([^']+)'\)/g)].map(m => m[1]));
  assert.deepStrictEqual([...used].filter(id => !ids.has(id)), [],
                         file + ': looked up but not in the markup');
  assert.deepStrictEqual([...ids].filter(id => !used.has(id)), [],
                         file + ': in the markup but never wired');

  /* What the markup hides to begin with, so the stub starts the way the page
     does -- the theme picker is shut until its row is pressed. */
  const hiddenIds = new Set();
  for (const [tag] of html.matchAll(/<[a-z][^>]*>/gi)) {
    const id = /\bid="([^"]+)"/.exec(tag);
    if (id && /\shidden(?=[\s>=])/.test(tag)) hiddenIds.add(id[1]);
  }

  const nodes = new Map([...ids].map(id => {
    const el = node(id);
    el.classList.owner = el;
    el.hidden = hiddenIds.has(id);
    return [id, el];
  }));

  const saved = [];
  const called = [];

  global.document = {
    getElementById: id => nodes.get(id) || null,
    /* Built elements get their classList wired up like the ones above, because
       the palette row builds its swatches and then has them marked active --
       a stub that left `owner` off would throw the moment a theme was picked. */
    createElement: () => {
      const el = node('created');
      el.classList.owner = el;
      return el;
    },
    /* The swatches carry their name as a text node. Nothing reads it back, but
       a document without this throws inside drawPalettes, and that throw is
       swallowed by the window's own try/catch -- so the symptom is every
       control BELOW the palettes silently never being set up. */
    createTextNode: text => ({ text }),
    documentElement: { setAttribute() {}, style: { setProperty() {} } },
  };
  global.window = {
    panelLocale: { language: 'en', translate: createTranslator('en') },
    api: {
      getSettings: async () => answer,
      setSetting: async (key, value) => { saved.push([key, value]); return { ok: true, restart: false }; },
      setTheme: async theme => { called.push(['theme', theme]); return true; },
      setAutostart: async on => { called.push(['autostart', on]); return true; },
      close() { called.push(['close']); },
      restart() { called.push(['restart']); },
      onSettingsChanged() {},
    },
  };

  before(nodes, global.window);
  new Function(read('panel-i18n.js') + '\n' + html.match(/<script>([\s\S]*?)<\/script>/)[1])();
  /* The window's own load is async and nothing here can await it: one turn of
     the loop is what it gets before a hand reaches a control. */
  await new Promise(resolve => setTimeout(resolve, 20));

  return {
    el: id => nodes.get(id),
    saved, called,
    last: key => {
      const hit = [...saved].reverse().find(([k]) => k === key);
      return hit ? hit[1] : undefined;
    },
  };
};

(async () => {

  /* ----------------------------------------------------------- settings */

  {
    const w = await open('settings.html', settings());

    assert.strictEqual(w.el('zoomVal').textContent, '100%');
    await w.el('zoomIn').fire('click');
    assert.strictEqual(w.last('view.zoom'), 1.1);
    assert.strictEqual(w.el('zoomVal').textContent, '110%', 'and the window says so');
    await w.el('zoomOut').fire('click');
    assert.strictEqual(w.last('view.zoom'), 1);

    /* The switches, each with the key the client reads it back from. */
    const switches = [
      ['closeToTrayToggle', 'behaviour.close-to-tray'],
      ['minimizeToTrayToggle', 'behaviour.minimize-to-tray'],
      ['rememberSizeToggle', 'window.remember-size'],
      ['notifyToggle', 'notifications.enabled'],
      ['notifySoundToggle', 'notifications.sound'],
      ['outgoingSoundToggle', 'notifications.outgoing-sound'],
    ];
    for (const [id, key] of switches) {
      w.el(id).checked = false;
      await w.el(id).fire('change');
      assert.strictEqual(w.last(key), false, id + ' saves ' + key);
    }

    /* The theme lives here and only here: it came out of the tray menu, so this
       is the one way to it and it had better work. One row names what is in
       force and opens the picker, and the picker draws every theme as a tile. */
    assert.strictEqual(w.el('themeName').textContent, 'Dark', 'the row names the theme in force');
    assert.strictEqual(w.el('themeSheet').hidden, true, 'and the picker starts shut');

    const modes = () => w.el('themeModes').options;
    const tiles = () => [...modes(), ...w.el('themePalettes').options];
    const tile = key => tiles().find(b => b.dataset.theme === key);
    const lit = () => tiles().filter(b => b.classes.has('active')).map(b => b.dataset.theme);

    assert.deepStrictEqual(modes().map(b => b.dataset.theme), ['system', 'dark', 'light'],
                           'the three modes, in their order');
    assert.deepStrictEqual(w.el('themePalettes').options.map(b => b.dataset.theme), ['oled', 'nord'],
                           'then the palettes the client sent, without Dark and Light a second time');
    assert.deepStrictEqual(lit(), ['dark'], 'one tile is marked, the one in force');

    /* Each tile is drawn in the colours it would apply, and System in both of
       the looks it moves between. */
    const layers = key => tile(key).options[0].options;
    assert.strictEqual(layers('oled')[0].style['--p-bg'], '#000000', 'a palette in its own background');
    assert.strictEqual(layers('nord')[0].style['--p-accent'], '#88c0d0', 'and its own accent');
    assert.deepStrictEqual(layers('system').map(layer => layer.style['--p-bg']), ['#f0f2f5', '#111b21'],
                           'System is Light with Dark cut across it');

    await w.el('themeCurrent').fire('click');
    assert.strictEqual(w.el('themeSheet').hidden, false, 'the row opens the picker');
    assert.strictEqual(w.el('mainContainer').inert, true, 'and the window behind it goes inert');

    await tile('light').fire('click');
    assert.deepStrictEqual(w.called.pop(), ['theme', 'light']);
    assert.deepStrictEqual(lit(), ['light'], 'one at a time');
    assert.strictEqual(w.el('themeName').textContent, 'Light', 'and the row says so');
    assert.strictEqual(w.el('themeSheet').hidden, true, 'a choice shuts the picker');
    assert.strictEqual(w.el('mainContainer').inert, false, 'and gives the window back');

    w.el('autostartToggle').checked = false;
    await w.el('autostartToggle').fire('change');
    assert.deepStrictEqual(w.called.pop(), ['autostart', false]);

    /* A palette, named by its own name. */
    await w.el('themeCurrent').fire('click');
    await tile('oled').fire('click');
    assert.deepStrictEqual(w.called.pop(), ['theme', 'oled']);
    assert.deepStrictEqual(lit(), ['oled']);
    assert.strictEqual(w.el('themeName').textContent, 'OLED Black');

    /* The way back from a palette is any of the three modes, in the same
       picker: there is no separate "Default" to find any more. */
    await w.el('themeCurrent').fire('click');
    await tile('system').fire('click');
    assert.deepStrictEqual(w.called.pop(), ['theme', 'system'], 'System takes the palette off');
    assert.deepStrictEqual(lit(), ['system']);

    /* Choosing what is already in force asks the client for nothing. */
    await w.el('themeCurrent').fire('click');
    const quiet = w.called.length;
    await tile('system').fire('click');
    assert.strictEqual(w.called.length, quiet, 'already in force: nothing was asked of the client');
    assert.strictEqual(w.el('themeSheet').hidden, true, 'and the picker shut all the same');

    /* A click beside the sheet shuts it, and a click on the sheet does not;
       Escape and the cross shut it too. */
    const sheet = w.el('themeSheet');
    await w.el('themeCurrent').fire('click');
    sheet.listeners.click.forEach(fn => fn({ target: w.el('themeSheetPanel') }));
    assert.strictEqual(sheet.hidden, false, 'a click inside the picker leaves it up');
    sheet.listeners.click.forEach(fn => fn({ target: sheet }));
    assert.strictEqual(sheet.hidden, true, 'a click beside it shuts it');
    await w.el('themeCurrent').fire('click');
    sheet.listeners.keydown.forEach(fn => fn({ key: 'Escape', preventDefault() {} }));
    assert.strictEqual(sheet.hidden, true, 'Escape shuts it');
    await w.el('themeCurrent').fire('click');
    await w.el('themeSheetClose').fire('click');
    assert.strictEqual(sheet.hidden, true, 'and so does its cross');
    assert.strictEqual(w.called.length, quiet, 'none of which changed the theme');

    /* The chat list as cards. The rule is only in the sheet while this is on --
       see CHAT_CARDS in src/style.js -- so the switch has to reach the client
       rather than toggle a class in the page. */
    w.el('chatCardsToggle').checked = true;
    await w.el('chatCardsToggle').fire('change');
    assert.strictEqual(w.last('view.chat-cards'), true);

    /* The spell checker, which had a config key from 1.7.0 and no control at
       all until now -- the only way to turn it off was to edit the file. */
    w.el('spellcheckToggle').checked = false;
    await w.el('spellcheckToggle').fire('change');
    assert.strictEqual(w.last('behaviour.spellcheck'), false);

    /* The list is Chromium's, not one written into the window: three offered,
       the one in the config picked. */
    const offered = w.el('spellLangs').options;
    assert.deepStrictEqual(offered.map(o => o.value), ['en-US', 'en-GB', 'fr'],
                           'every dictionary the client was told about, and no others');
    assert.deepStrictEqual(offered.filter(o => o.selected).map(o => o.value), ['en-US'],
                           'and the one being checked in is the one that is picked');
    assert.match(offered[0].textContent, /en-US/, 'named by its code');
    assert.match(offered[0].textContent, /English/, 'and in words, because a code is not a language');

    offered.find(o => o.value === 'fr').selected = true;
    await w.el('spellLangs').fire('change');
    assert.strictEqual(w.last('behaviour.spellcheck-languages'), 'en-US,fr');

    /* Unpicking the last one is refused rather than saved: an empty list turns
       the checker off entirely, which is what the switch above is for, and
       would leave this control looking as though it had broken. */
    const before = w.saved.length;
    offered.forEach(o => { o.selected = false; });
    await w.el('spellLangs').fire('change');
    assert.strictEqual(w.saved.length, before, 'nothing was saved');
    assert.deepStrictEqual(w.el('spellLangs').options.filter(o => o.selected).map(o => o.value),
                           ['en-US', 'fr'], 'and the languages are put back');
  }

  /* A machine with no dictionaries at all: the list is not drawn, rather than
     drawn empty beside a description of how to use it. */
  {
    const w = await open('settings.html', { ...settings(), spellcheckAvailable: [] });
    assert.strictEqual(w.el('spellLangs').options.length, 0);
    assert.strictEqual(w.el('spellLangRow').style.display, 'none');
  }

  /* And a language in the config that this machine has no dictionary for is
     said here, in the window, rather than only in a log nobody reads --
     setSpellCheckerLanguages drops the whole list over one name it does not
     know, so "ar" silently means nothing is checked at all. */
  {
    const w = await open('settings.html', { ...settings(), spellcheckLanguages: 'en-US,ar' });
    assert.match(w.el('spellLangDesc').textContent, /No dictionary here for ar/);
    assert.deepStrictEqual(w.el('spellLangs').options.filter(o => o.selected).map(o => o.value),
                           ['en-US'], 'and what it can check in is still picked');
  }

  /* Nothing in this window sizes a conversation any more. `view.chat-font-size`
     was a percentage that belonged to neither script, sitting under the zoom
     where the two per-script sizes in the Fonts window could not be compared
     with it, and it came out on 2026-09-03. */
  {
    const html = read('settings.html');
    assert.doesNotMatch(html, /chat-font-size|chatFont/, 'no key and no control for it');
    assert.doesNotMatch(read('fonts.html'), /chat-font-size|chatFont/,
                        'and it did not follow the fonts into their window');
  }

  /* The global keys. The switch is the one place the desktop is asked for them
     from, and it says whether they work: wanting them is not having them, on a
     desktop that has to be asked. */
  {
    const plain = 'Show the window or mute a call from any program';
    const asks = `${plain}. Your desktop asks you to confirm the keys.`;
    const state = { on: false, refused: false, asks: true, partly: false, change: false, keys: [] };
    let tell;
    const w = await open('settings.html', { ...settings(), globalKeys: state }, (nodes, win) => {
      win.api.onSettingsChanged = fn => { tell = fn; };
      win.api.changeKeys = () => w.called.push(['change keys']);
    });
    const row = () => [w.el('globalKeysToggle').checked, w.el('globalKeysDesc').textContent, !w.el('changeKeys').hidden];
    const press = async on => { w.el('globalKeysToggle').checked = on; await w.el('globalKeysToggle').fire('change'); };

    assert.deepStrictEqual(row(), [false, asks, false], 'off, and it says beforehand that the desktop will ask');
    await press(true);
    assert.strictEqual(w.last('shortcuts.global'), true);
    assert.deepStrictEqual(row(), [true, plain, false], 'on while the desktop is asking');
    tell({ globalKeys: { ...state, refused: true } });
    assert.deepStrictEqual(row(), [false, 'Your desktop did not give the keys', false], 'and off again when it said no');
    await press(true);
    assert.deepStrictEqual(row(), [true, plain, false], 'asked again, the last answer is not left standing');
    tell({ globalKeys: { ...state, on: true, change: true } });
    assert.deepStrictEqual(row(), [true, plain, true]);
    await w.el('changeKeys').fire('click');
    assert.deepStrictEqual(w.called.pop(), ['change keys']);
    tell({ theme: 'dark' });
    assert.deepStrictEqual(row(), [true, plain, true], 'news of something else is not news of the keys');
    await press(false);
    assert.strictEqual(w.last('shortcuts.global'), false);

    /* Grabbed from X there is nothing to confirm, and the config is what they are on. */
    const grabbed = { on: true, refused: false, asks: false, partly: false, change: false, keys: ['Super+Alt+W', 'Super+Alt+M'] };
    const x = await open('settings.html', { ...settings(), globalKeys: grabbed });
    assert.deepStrictEqual([x.el('globalKeysToggle').checked, x.el('globalKeysDesc').textContent],
                           [true, `${plain}: Super+Alt+W, Super+Alt+M`]);
    /* And on a Wayland desktop that gives no program any, it does not say "any program". */
    const some = await open('settings.html', { ...settings(), globalKeys: { ...grabbed, partly: true } });
    assert.match(some.el('globalKeysDesc').textContent, /does not offer .* some windows only: Super\+Alt\+W, Super\+Alt\+M$/);
  }

  /* The passcode row (#23). A wrong passcode put a warning in the row and a
     timer to take it down 2.5 seconds later; a press of the button inside
     those seconds put a new field in the row, and the old timer then took the
     row back -- the field went while it was being typed into. The row here
     drops its children when its text is set, as the real one does, and the
     window's timers are held so they can be run by hand. */
  {
    let words = 'Cover the window until a passcode is typed.';
    const asked = [];
    let answerWith = typed => (typed.length >= 4 ? { ok: true }
      : { ok: false, why: 'Passcode must be at least 4 characters long' });
    const w = await open('settings.html', settings(), (nodes, win) => {
      const row = nodes.get('lockDesc');
      Object.defineProperty(row, 'textContent', {
        get: () => words,
        set: value => { words = String(value); row.options = []; },
      });
      win.api.lockStatus = async () => ({ hasPasscode: false });
      win.api.setPasscode = async typed => { asked.push(typed); return answerWith(typed); };
    });
    const row = w.el('lockDesc');
    const original = row.textContent;

    const timers = [];
    const realSet = global.setTimeout;
    const realClear = global.clearTimeout;
    global.setTimeout = (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; };
    global.clearTimeout = id => { if (timers[id - 1]) timers[id - 1].live = false; };
    const live = () => timers.filter(timer => timer.live);
    const runTimers = () => { for (const timer of live()) { timer.live = false; timer.fn(); } };
    const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r)); };
    const press = async () => {
      await w.el('lockBtn').fire('click');
      return row.options[row.options.length - 1];
    };
    const enter = async field => {
      field.listeners.keydown.forEach(fn => fn({ key: 'Enter' }));
      await settle();
    };

    try {
      const first = await press();
      assert.deepStrictEqual(row.options, [first], 'a press puts a field in the row');
      first.value = '12';
      await enter(first);
      assert.strictEqual(row.textContent, 'Passcode must be at least 4 characters long');
      assert.ok(live().length === 1 && live()[0].ms >= 4000, 'and the warning stays up long enough to read');

      const second = await press();
      assert.deepStrictEqual(row.options, [second], 'pressed again while the warning is up');
      first.listeners.blur.forEach(fn => fn());
      runTimers();
      assert.deepStrictEqual(row.options, [second],
                             'the earlier warning\'s timer does not take the new field away');

      second.value = '1234';
      await enter(second);
      assert.strictEqual(row.textContent, original,
                         'and the row gets its own words back, not the warning it showed');

      /* Two Enters before the answer is one attempt, not two toward the lockout. */
      const third = await press();
      third.value = '99';
      const before = asked.length;
      third.listeners.keydown.forEach(fn => { fn({ key: 'Enter' }); fn({ key: 'Enter' }); });
      await settle();
      assert.strictEqual(asked.length - before, 1, 'a second Enter while asking is ignored');
      runTimers();

      /* The lockout stays up for as long as it lasts, counting down. */
      answerWith = () => ({ ok: false, why: 'Too many failed attempts. Try again in 3s.' });
      const fourth = await press();
      fourth.value = '5555';
      await enter(fourth);
      assert.strictEqual(row.textContent, 'Too many failed attempts. Try again in 3s.');
      runTimers();
      assert.strictEqual(row.textContent, 'Too many failed attempts. Try again in 2s.');
      runTimers();
      assert.strictEqual(row.textContent, 'Too many failed attempts. Try again in 1s.');
      runTimers();
      assert.strictEqual(row.textContent, original, 'and the row is itself again when the wait is over');
      assert.strictEqual(live().length, 0, 'with nothing left running');
    } finally {
      global.setTimeout = realSet;
      global.clearTimeout = realClear;
    }
  }

  /* -------------------------------------------------------------- fonts */

  {
    const w = await open('fonts.html', settings());

    /* Locked until the switch says otherwise -- and the lock is on the group,
       not on the window: turning Arabic loose must leave Latin exactly as it
       was. That is the whole point of there being two of them. */
    assert.ok(w.el('latinControls').classList.contains('locked'), 'Latin starts locked');
    assert.ok(w.el('arabicControls').classList.contains('locked'), 'Arabic starts locked');
    assert.strictEqual(w.el('arabicFamily').disabled, true);

    w.el('arabicInherit').checked = false;
    await w.el('arabicInherit').fire('change');
    assert.strictEqual(w.last('fonts.arabic-inherit'), false);
    assert.ok(!w.el('arabicControls').classList.contains('locked'), 'Arabic is loose now');
    assert.ok(w.el('latinControls').classList.contains('locked'), 'and Latin is untouched');
    assert.strictEqual(w.el('latinFamily').disabled, true);

    w.el('arabicFamily').value = 'Vazirmatn';
    await w.el('arabicFamily').fire('change');
    assert.strictEqual(w.last('fonts.arabic-family'), 'Vazirmatn');

    await w.el('arabicSizeIn').fire('click');
    assert.strictEqual(w.last('fonts.arabic-size'), 105);
    assert.strictEqual(w.el('arabicSizeVal').textContent, '105%');

    /* Vazirmatn has a bold face in the catalogue above and no italic one. The
       bold button saves; the italic button is disabled and must save nothing --
       a face a font has not got cannot be turned on. */
    await w.el('arabicBold').fire('click');
    assert.strictEqual(w.last('fonts.arabic-bold'), true);
    const before = w.saved.length;
    await w.el('arabicItalic').fire('click');
    assert.strictEqual(w.saved.length, before, 'a disabled face button saves nothing');
    assert.strictEqual(w.el('arabicItalic').disabled, true);

    /* Latin is the same window in the other script, and it saves its own keys. */
    w.el('latinInherit').checked = false;
    await w.el('latinInherit').fire('change');
    await w.el('latinSizeOut').fire('click');
    assert.strictEqual(w.last('fonts.latin-size'), 95);

    /* And the pickers were filled from what the client said is installed: the
       two families, plus the entry that hands the script back to the system. */
    assert.strictEqual(w.el('arabicFamily').options.length, 3);
    assert.strictEqual(w.el('latinFamily').options.length, 3);

    /* The two ways out of this window. */
    w.el('restartBtn').fire('click');
    assert.deepStrictEqual(w.called.pop(), ['restart']);
    w.el('closeBtn').fire('click');
    assert.deepStrictEqual(w.called.pop(), ['close']);
  }

  /* A client too old to know about any of this -- which is what a reloaded
     window in a client that has not been restarted is talking to. The controls
     go away and the window says why, rather than standing there saving
     nowhere. */
  {
    const answer = settings();
    delete answer.fonts;
    const w = await open('fonts.html', answer);
    assert.strictEqual(w.el('fontsSection').hidden, true, 'no catalogue, no controls');
    assert.strictEqual(w.el('noCatalogue').hidden, false, 'and it says so');
  }

  console.log('settings and fonts window checks pass');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
