'use strict';

/*
 * The Spanish the client's own windows and tray are drawn in.
 *
 * src/i18n.js is a table keyed by the English itself, so it has a way to fail
 * that says nothing: change a line in src/settings.html, or a word in the tray
 * menu, and the Spanish window quietly shows that one line in English, because
 * the new English is not a key anymore. Drop a {{placeholder}} from a
 * translation and the version number or the font name goes missing from the
 * sentence. Neither throws, and neither is visible to anybody reading English.
 *
 * So this reads every string the pages, the tray and the main process hand to
 * the translator -- the marked elements, the t('…') calls, and the errors from
 * src/lock.js and src/update.js that the windows pass through it -- and checks
 * each one is in the table, with the same placeholders on both sides.
 */
const fs = require('fs');
const path = require('path');
const { createTranslator, pickLocale, supportedLanguage, translations, reactionWords, markWords } = require('../src/i18n.js');
const wording = require('../src/wording.js');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
const spanish = translations.es;

let failures = 0;
const check = (label, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log('  ok   ' + label); return; }
  failures++;
  console.log('  FAIL ' + label +
              '\n         got  ' + JSON.stringify(got) +
              '\n         want ' + JSON.stringify(want));
};
/* Every key listed in one line rather than a line per key: a hundred `ok`s
   would bury the one FAIL that matters. */
const all = (label, keys, isGood) => {
  const bad = keys.filter(key => !isGood(key));
  check(label + ' (' + keys.length + ')', bad.join(' | '), '');
};

/* -------------------------------------------------------------- the pages */

const decode = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/* What src/panel-i18n.js will look up: the text of each [data-i18n] element,
   squeezed the way it squeezes it, and the title of each [data-i18n-title]. A
   tag walker and not a DOM, because the pages are hand-written and this is all
   that is needed -- comments, scripts and styles are taken out first. */
const VOID = new Set(['meta', 'link', 'img', 'input', 'br', 'hr', 'path', 'line', 'polyline', 'circle', 'rect']);
const marked = html => {
  const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
  const found = [];
  const stack = [];
  for (const [, close, name, attrs, text] of body.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>|([^<]+)/g)) {
    if (text !== undefined) {
      for (const open of stack) if (open.marked) open.text += text;
      continue;
    }
    if (close) {
      while (stack.length) {
        const open = stack.pop();
        if (open.marked) found.push(open);
        if (open.name === name) break;
      }
      continue;
    }
    for (const open of stack) if (open.marked) open.children = true;
    if (/\sdata-i18n-title\b/.test(attrs)) {
      found.push({ title: true, text: (/\stitle="([^"]*)"/.exec(attrs) || [])[1] || '' });
    }
    if (VOID.has(name.toLowerCase()) || attrs.endsWith('/')) continue;
    stack.push({ name, marked: /\sdata-i18n(?=\s|$|=)/.test(attrs), text: '', children: false });
  }
  return found.map(entry => ({ ...entry, text: decode(entry.text.trim().replace(/\s+/g, ' ')) }));
};

/* The literal first argument of every t(…) in a script -- not one that is put
   together with +, which is checked by hand below. */
const called = (source, call = /\bt\(\s*/) => {
  const literal = new RegExp(call.source + String.raw`(['"])((?:\\.|(?!\1).)*)\1\s*[,)]`, 'g');
  return [...source.matchAll(literal)].map(match => match[2].replace(/\\(['"\\])/g, '$1'));
};

for (const page of ['settings.html', 'fonts.html', 'about.html']) {
  const html = read(page);
  const elements = marked(html);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]).join('\n');

  check(page + ' marks something to translate', elements.length > 0, true);
  /* panel-i18n.js writes textContent, which would take an icon or a switch
     inside a marked element away with it. */
  all(page + ': no marked element holds another element',
      elements.filter(entry => entry.children).map(entry => entry.text), () => false);
  all(page + ': every marked line has a translation',
      elements.map(entry => entry.text), key => Object.hasOwn(spanish, key));
  all(page + ': every t(…) has a translation', called(scripts), key => Object.hasOwn(spanish, key));
  check(page + ' loads the translator before its own script',
        html.indexOf('<script src="panel-i18n.js">') !== -1 &&
        html.indexOf('<script src="panel-i18n.js">') < html.indexOf('<script>'), true);
}

/* The lock has its words sent to it: what it is sent is the list to check, and
   that the list is all of the page's words is checked in test-lock.js. */
{
  const [, list] = /const LOCK_WORDS = \[([\s\S]*?)\];/.exec(read('main.js'));
  all('the lock: every word has a translation', [...list.matchAll(/'([^']+)'/g)].map(match => match[1]),
      key => Object.hasOwn(spanish, key));
}

/* The one sentence the fonts window builds out of parts. */
for (const missing of ['bold', 'italic', 'bold and no italic']) {
  check(`the fonts window can say a family has no ${missing} face`,
        Object.hasOwn(spanish, `{{family}} has no ${missing} face`), true);
}

/* ------------------------------------------------- the tray and the client */

const traySays = [...called(read('tray.js'), /\bthis\.t\(\s*/), ...called(read('tray-sni.js'), /\bthis\.t\(\s*/)];
check('the tray translates its menu', traySays.length > 0, true);
all('every tray label has a translation', traySays, key => Object.hasOwn(spanish, key));

/* The accounts' words: the plus in the rail, the right-click on a picture and
   the questions around removing one. */
const accountSays = called(read('accounts.js'));
check('the accounts translate their words', accountSays.length, 11);
all('every account word has a translation', accountSays, key => Object.hasOwn(spanish, key));

/* The card that announces a feature once, after the release that brought it. */
const newsSays = called(read('whats-new.js'));
check('the what\'s new card translates its words', newsSays.length, 9);
all('every what\'s new word has a translation', newsSays, key => Object.hasOwn(spanish, key));

/* And the word the client gives for a whatsapp: link it cannot open. */
const unopened = 'This WhatsApp link ({{verb}}) cannot be opened here yet.';
check('the client says so when a link cannot be opened', read('main.js').includes(`t('${unopened}'`), true);
check('and says it in Spanish too', Object.hasOwn(spanish, unopened), true);

/* The right-click menu, and the two keys as the desktop's own dialog lists
   them. Electron names its roles in English on every desktop, so each entry of
   the menu has a label of its own. */
const mainSays = called(read('main.js'));
check('the client translates its menu and its keys', ['Paste', 'Copy link', 'Inspect', 'Show {{title}}, or put it away']
      .filter(label => !mainSays.includes(label)), []);
all('every word of them has a translation', mainSays, key => Object.hasOwn(spanish, key));
check('no entry of the menu is left to Electron to name',
      [...read('main.js').matchAll(/\{ role: '(\w+)'(?!, label: t\()/g)].map(match => match[1]), []);

const titles = called(read('main.js'), /createTranslator\([^()]*\(\)\)\(\s*/);
check('the client translates its window titles', titles.length, 3);
all('every window title has a translation', titles, key => Object.hasOwn(spanish, key));

/* The errors the windows pass to the translator, as the client raises them. A
   template literal's ${…} stands for any one placeholder in the key. */
const raised = source => {
  const out = [];
  for (const start of [...source.matchAll(/new Error\(/g)].map(match => match.index + match[0].length)) {
    let depth = 1;
    let end = start;
    while (depth && end < source.length) {
      const c = source[end++];
      if (c === '(') depth++;
      else if (c === ')') depth--;
    }
    for (const [, quote, text] of source.slice(start, end - 1).matchAll(/(['`])((?:\\.|(?!\1).)+)\1/g)) {
      out.push(quote === '`' ? text : text.replace(/\\(['"\\])/g, '$1'));
    }
  }
  return out;
};
const matchesAKey = message => {
  const pattern = new RegExp('^' + message.split(/\$\{[^}]+\}/)
    .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(String.raw`\{\{\w+\}\}`) + '$');
  return Object.keys(spanish).some(key => pattern.test(key));
};
all('every passcode error has a translation', raised(read('lock.js')), matchesAKey);
all('every update error has a translation', raised(read('update.js')), matchesAKey);

/* -------------------------------------------------------------- the table */

const placeholders = text => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]).sort().join(',');
all('every translation keeps the placeholders of its English',
    Object.keys(spanish), key => placeholders(key) === placeholders(spanish[key]));
all('no translation is left empty', Object.keys(spanish), key => spanish[key].trim() !== '');

/* ---------------------------------------------------------- the languages */

check('es is Spanish', supportedLanguage('es'), 'es');
check('and so is a country of it', supportedLanguage('es-MX'), 'es');
check('and a locale as the environment spells it', supportedLanguage('es_ES.UTF-8'), 'es');
check('in capitals too', supportedLanguage('ES'), 'es');
check('English is English', supportedLanguage('en-US'), 'en');
check('Estonian is not Spanish for starting with es', supportedLanguage('et'), 'en');
check('nor is a word that only begins with it', supportedLanguage('estonian'), 'en');
check('and nothing at all is English', supportedLanguage(undefined), 'en');
check('a language with no table falls back to English', supportedLanguage('ar-EG'), 'en');
check('a locale with only a charset is still Spanish', supportedLanguage('es.UTF-8'), 'es');
check('and so is one with a modifier', supportedLanguage('es_ES@euro'), 'es');

/* ------------------------------------------------- what the desktop asked */

/* The lists are what Electron 44's app.getPreferredSystemLanguages() gave for
   each environment, followed by app.getLocale(), as desktopLocale in
   src/main.js passes them. */
const picked = list => supportedLanguage(pickLocale(list));
check('LANG=es_ES: Spanish', picked(['es-ES', 'es-ES', 'es', 'es', 'es']), 'es');
check('LANG=en_US: English', picked(['en-US', 'en-US', 'en', 'en', 'en-US']), 'en');
check('LANG=en_US LANGUAGE=es_MX:en: Spanish', picked(['es-MX', 'es', 'en', 'es-419']), 'es');
check('LANG=en_US LC_MESSAGES=es_ES: Spanish', picked(['es-ES', 'es-ES', 'es', 'es', 'es']), 'es');
/* The case taking the first entry got wrong: Arabic first, which there is no
   table for, and Spanish after it. */
check('LANG=ar_AE LANGUAGE=ar:es: Spanish, the first one here', picked(['ar', 'es', 'ar']), 'es');
check('LANG=es_ES LANGUAGE=en_US:es: English first means English', picked(['en-US', 'en', 'es', 'en-US']), 'en');
check('LANG=es_ES LANGUAGE=ar:de: nothing here, so English', picked(['ar', 'de', 'ar']), 'en');
check('LANG=ar_AE: English', picked(['ar-AE', 'ar-AE', 'ar', 'ar', 'ar']), 'en');
check('LANG=C.UTF-8: English', picked(['c', 'en-US']), 'en');
check('an empty list is English', pickLocale([]), 'en');

const es = createTranslator('es-ES');
const en = createTranslator('en-US');
check('a known line comes out in Spanish', es('Quit'), 'Salir');
check('with its placeholders filled', es('About {{title}}', { title: 'WhatsApp' }), 'Acerca de WhatsApp');
check('English fills them as well', en('About {{title}}', { title: 'WhatsApp' }), 'About WhatsApp');
check('a line the table does not have is left as it was', es('Nothing like this'), 'Nothing like this');
check('and a placeholder with no value is left showing', es('Version {{version}}'), 'Versión {{version}}');
check('the lockout reads in Spanish', es('Too many failed attempts. Try again in {{seconds}}s.', { seconds: 30 }),
      'Demasiados intentos fallidos. Inténtalo de nuevo en 30 s.');
/* A key that is a property of every object is not a translation. */
check('an inherited property is not taken for a translation', es('constructor'), 'constructor');

/* ----------------------------------------------- the page-side translator */

/* src/panel-i18n.js, run against a document that has two marked elements, under
   each language: Spanish rewrites them and sets <html lang>; English leaves the
   page exactly as it was written. */
const runPanel = language => {
  const line = { textContent: '\n      Quit\n    ' };
  const button = { title: 'Close' };
  global.document = {
    documentElement: { lang: 'en' },
    querySelectorAll: selector => (selector === '[data-i18n]' ? [line] : [button]),
  };
  global.window = { panelLocale: { language, translate: createTranslator(language) } };
  new Function(read('panel-i18n.js'))();
  return { text: line.textContent, title: button.title, lang: global.document.documentElement.lang };
};
const inSpanish = runPanel('es');
check('the page translates a marked element', inSpanish.text, 'Salir');
check('and a marked title', inSpanish.title, 'Cerrar');
check('and says what language it is in', inSpanish.lang, 'es');
const inEnglish = runPanel('en');
check('in English the page is not touched', inEnglish.text, '\n      Quit\n    ');
check('nor its titles', inEnglish.title, 'Close');

/* ---------------------------------------------------- reaction banners */

/* Issue #31: "reacted" reached a Spanish desktop in English. The tray's
   tooltip picks its sentence with a ternary, which the t(…) scan above cannot
   read, so its two keys are named here. */
for (const key of ['{{title}} — unseen reactions', '{{title}} — unread messages',
                   'reacted {{emoji}} to: {{about}}', 'reacted {{emoji}} to your message', '{{emoji}} Reaction']) {
  check('Spanish has "' + key + '"', Object.hasOwn(spanish, key), true);
}
check('a reaction in Spanish, in the words the report asked for',
      reactionWords('es_ES.UTF-8', '\u{1F44D}', '').text, 'reaccionó con \u{1F44D} a tu mensaje');
check('with the message it landed on',
      reactionWords('es', '\u2764\uFE0F', 'nos vemos').text, 'reaccionó con \u2764\uFE0F a tu mensaje: nos vemos');
check('and with message text hidden',
      reactionWords('es-MX', '\u{1F602}').redacted, 'Reacción \u{1F602}');
check('English keeps its words',
      reactionWords('en_US.UTF-8', '\u{1F602}', 'hola').text, 'reacted \u{1F602} to: hola');
check('a message is put in as it is, never read as a template',
      reactionWords('en', '\u{1F44D}', '{{emoji}} $& costs').text, 'reacted \u{1F44D} to: {{emoji}} $& costs');

/* ----------------------------------------------- what a banner calls things */

/* "Photo", "Missed voice call" and "Mentioned you:" reached a Spanish desktop
   in English as well. Each is a glyph and a word, and only the word changes. */
const marks = [...Object.values(wording.MARKS), ...Object.values(wording.MISSED), ...Object.values(wording.RINGING),
               wording.STICKER, wording.MENTION_MARK, wording.REPLY_MARK, wording.STATUS_MENTION_MARK, 'New message'].filter(Boolean);
const wordOf = mark => mark.replace(/^[^\p{L}]+/u, '');
all('every kind of message has a translation', marks.map(wordOf), key => Object.hasOwn(spanish, key));
all('and keeps its glyph', marks, mark => markWords('es', mark).startsWith(mark.slice(0, mark.length - wordOf(mark).length)));
all('in English each is as it was written', marks, mark => markWords('en_US.UTF-8', mark) === mark);
check('a voice note keeps its length', wordOf(markWords('es', wording.MARKS.ptt + ' (12:05)')), 'Mensaje de voz (12:05)');
check('no mark at all is still none', [markWords('es', ''), markWords('es', undefined)], ['', '']);
check('and what a person wrote is not one of ours', markWords('es', 'constructor'), 'constructor');

if (failures) {
  console.log(`\n${failures} translation check(s) failed`);
  process.exit(1);
}
console.log('\ntranslation checks pass');
