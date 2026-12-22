/*
 * When the conversation is blurred, and what of it is.
 *
 * First the decision: which of the two switches is holding the screen covered,
 * which one letting go uncovers it, and whether a config file written before
 * any of this existed comes back blurring on every alt-tab.
 *
 * Then the sheet itself, on the shapes WhatsApp draws -- written down from its
 * own page, 2026-12-22, and no more of each than the sheet goes by. A sheet of
 * selectors goes wrong without a word: the name it looked for is gone, nothing
 * matches, and what it covered stands readable on a covered screen. So the
 * question put to each shape is the one that matters: what can still be read?
 */
'use strict';

const { PrivacyManager, PRIVACY_CSS } = require('../src/privacy.js');
const { coverOf, wear } = require('../src/page/covered.js');

let failures = 0;
const check = (label, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log('  ok   ' + label); return; }
  failures++;
  console.log('  FAIL ' + label +
              '\n         got  ' + JSON.stringify(got) +
              '\n         want ' + JSON.stringify(want));
};

/* The config, as much of it as this reads. */
const fake = values => ({
  data: { ...values },
  get(key) { return this.data[key]; },
  set(key, value) { this.data[key] = value; },
  save() {},
});

/* Left alone, nothing is covered. */
const plain = new PrivacyManager(fake({
  'privacy.stealth': false, 'privacy.auto-blur': false,
  'privacy.hover-reveal': true, 'privacy.blur-contacts': true,
}));
check('a window nobody has asked to cover is readable', plain.isBlurred(), false);
check('and it is wearing no classes at all', plain.getClasses(), []);

/* The key you press when somebody walks up. */
check('pressing it covers the screen', plain.toggleStealth(), true);
check('and the switch is written down, so a restart comes back covered',
      plain.config.get('privacy.stealth'), true);
check('pressing it again uncovers it', plain.toggleStealth(), false);

/* Focus, and the switch that acts on it. */
const off = new PrivacyManager(fake({ 'privacy.auto-blur': false }));
off.setWindowFocus(false);
check('with auto-blur off, losing the focus covers nothing', off.isBlurred(), false);

const on = new PrivacyManager(fake({ 'privacy.auto-blur': true }));
on.setWindowFocus(false);
check('with it on, losing the focus covers the screen', on.isBlurred(), true);
on.setWindowFocus(true);
check('and getting it back uncovers it', on.isBlurred(), false);

/* The two together: a manual press outlives the focus coming back, or the
   shortcut would be undone by the click that follows it. */
const both = new PrivacyManager(fake({ 'privacy.auto-blur': true }));
both.toggleStealth();
both.setWindowFocus(true);
check('a screen covered by hand stays covered when the focus returns',
      both.isBlurred(), true);

/* A config file from before any of these keys existed. */
const older = new PrivacyManager(fake({}));
check('an older config file does not come back blurring on every alt-tab',
      older.autoBlur, false);
check('but hover reveal and contact blurring, which default on, are on',
      [older.hoverReveal, older.blurContacts], [true, true]);

/* What the page is actually told to wear. */
const dressed = new PrivacyManager(fake({
  'privacy.stealth': true, 'privacy.hover-reveal': true, 'privacy.blur-contacts': true,
}));
check('a covered screen wears all three classes',
      dressed.getClasses().sort(),
      ['wa-privacy-active', 'wa-privacy-contacts', 'wa-privacy-hover']);

const narrow = new PrivacyManager(fake({
  'privacy.stealth': true, 'privacy.hover-reveal': false, 'privacy.blur-contacts': false,
}));
check('with the two extras off, only the blur itself is asked for',
      narrow.getClasses(), ['wa-privacy-active']);

/* The script that carries them, which runs in WhatsApp's own page. */
const script = dressed.getInjectScript();
check('the script takes the old classes off before putting new ones on',
      script.includes('classList.remove'), true);
check('and nothing in the sheet applies without one of them',
      PRIVACY_CSS.includes('body.wa-privacy-active'), true);

/* ------------------------------------------------- what the sheet covers */

/* A page out of markup: tags, attributes, words. */
class Thing {
  constructor(tag, attrs, parent) { Object.assign(this, { tag, attrs, parent, kids: [], words: '', style: {} }); }
  get all() { return this.kids.flatMap(kid => [kid, ...kid.all]); }
  querySelectorAll() { return this.all; }
  get up() { return this.parent ? [this, ...this.parent.up] : [this]; }
}
const draw = markup => {
  const body = new Thing('body', {}, null);
  let at = body;
  for (const [, close, tag, attrs, self, words] of markup.matchAll(/<(\/?)([\w-]+)([^>]*?)(\/?)>|([^<]+)/g)) {
    if (words !== undefined) { at.words += words.trim(); continue; }
    if (close) { at = at.parent; continue; }
    const thing = new Thing(tag.toLowerCase(), {}, at);
    for (const [, name, value] of attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) thing.attrs[name] = value ?? '';
    at.kids.push(thing);
    if (!self && tag !== 'img') at = thing;
  }
  return body;
};

/* As much of a selector as the sheet uses, matched the way a browser does. */
const parts = (text, on) => {
  const out = [''];
  let depth = 0;
  for (const c of text) {
    if ('(['.includes(c)) depth++;
    if (')]'.includes(c)) depth--;
    if (!depth && on.test(c)) out.push('');
    if (depth || !on.test(c) || !/[\s,]/.test(c)) out[out.length - 1] += c;
  }
  return out.map(part => part.trim()).filter(Boolean);
};
const list = text => parts(text, /,/).map(one => {
  const steps = [];
  for (const [, how, step] of one.matchAll(/\s*([>+]|(?<=\S)\s|^)\s*((?:\[[^\]]*\]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|[^\s>+])+)/g))
    steps.push([how.trim() || ' ', step]);
  return steps;
});
const heavier = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const known = new Map();
/* [does it match, what it weighs] for one step: tag, id, class, attribute, :is,
   :not, :hover, :first-child. */
const stepOf = step => {
  if (known.has(step)) return known.get(step);
  const tests = [];
  const weight = [0, 0, 0];
  let left = step;
  const take = pattern => { const m = pattern.exec(left); if (m) left = left.slice(m[0].length); return m; };
  while (left) {
    let m;
    if ((m = take(/^#([\w-]+)/))) { const id = m[1]; tests.push(e => e.attrs.id === id); weight[0]++; }
    else if ((m = take(/^\.([\w-]+)/))) { const c = m[1]; tests.push(e => (e.attrs.class || '').split(' ').includes(c)); weight[1]++; }
    else if ((m = take(/^\[([\w-]+)(?:(\^?=)"([^"]*)")?\]/))) {
      const [, name, op, want] = m;
      tests.push(e => name in e.attrs && (!op || (op === '=' ? e.attrs[name] === want : e.attrs[name].startsWith(want))));
      weight[1]++;
    } else if ((m = take(/^:(is|not)\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/))) {
      const [, kind, inner] = m;
      const all = list(inner);
      tests.push(e => all.some(one => matches(e, one)) === (kind === 'is'));
      const most = all.map(weigh).sort(heavier).at(-1);
      most.forEach((n, i) => { weight[i] += n; });
    } else if (take(/^:hover/)) { tests.push(e => e.hover); weight[1]++; }
    else if (take(/^:first-child/)) { tests.push(e => e.parent?.kids[0] === e); weight[1]++; }
    else if ((m = take(/^[a-z][\w]*/i))) { const tag = m[0].toLowerCase(); tests.push(e => e.tag === tag); weight[2]++; }
    else if (!take(/^\*/)) throw new Error('a selector this test cannot read: ' + step);
  }
  known.set(step, [e => tests.every(test => test(e)), weight]);
  return known.get(step);
};
const weigh = steps => steps.map(([, step]) => stepOf(step)[1])
  .reduce((sum, one) => sum.map((n, i) => n + one[i]), [0, 0, 0]);
const matches = (e, steps, i = steps.length - 1) => {
  if (!stepOf(steps[i][1])[0](e)) return false;
  if (!i) return true;
  const how = steps[i][0];
  if (how === '>') return !!e.parent && matches(e.parent, steps, i - 1);
  if (how === '+') { const before = e.parent?.kids[e.parent.kids.indexOf(e) - 1]; return !!before && matches(before, steps, i - 1); }
  return !!e.parent && e.parent.up.some(over => matches(over, steps, i - 1));
};
const rules = [...PRIVACY_CSS.replace(/\/\*.*?\*\//gs, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
  steps: list(selector).map(steps => [steps, weigh(steps)]),
  px: /filter: none !important/.test(body) ? 0 : Number(/blur\((?:max\()?(\d+)px/.exec(body)[1]),
}));
/* How much a thing itself is blurred: the heaviest rule, or the last of them. */
const amount = e => {
  let best = null;
  for (const { steps, px } of rules)
    for (const [one, weight] of steps)
      if ((!best || heavier(weight, best.weight) >= 0) && matches(e, one)) best = { weight, px };
  return best ? best.px : parseInt(/blur\((\d+)/.exec(e.style.filter || '')?.[1] || 0, 10);
};
const covered = e => e.up.some(over => amount(over) > 0);

const ALL = 'wa-privacy-active wa-privacy-hover wa-privacy-contacts';
const shows = e => e.words || e.attrs.alt || '';
/* Everything on the page that says something and can be made out, with the
   pointer nowhere or on the thing named. */
const readable = (body, classes = ALL, pointedAt = null) => {
  body.attrs.class = classes;
  const said = body.all.filter(shows);
  const under = pointedAt && said.find(e => shows(e) === pointedAt);
  /* WhatsApp's svgs let the pointer through to the box they are in. */
  const hit = under && (under.up.find(e => e.tag === 'svg')?.parent || under);
  for (const e of body.all) e.hover = !!hit && hit.up.includes(e);
  body.hover = !!hit;
  return said.filter(e => !covered(e)).map(shows);
};
/* What is left to read of a page while it is covered -- and that whatever is
   covered on it can be read by pointing at it, and by nothing else. */
const checkPage = (label, markup, left, classes = ALL) => {
  const body = draw(markup);
  check(label, readable(body, classes), left);
  const under = body.all.filter(shows).map(shows).filter(one => !left.includes(one));
  check('  ... each of the rest there under the pointer',
        under.filter(one => !readable(body, classes, one).includes(one)), []);
  check('  ... and only if hovering is to uncover it',
        under.filter(one => readable(body, classes.replace('wa-privacy-hover', ''), one).includes(one)), []);
  return body;
};
const app = (...inside) => `<div id="app"><div class="app-wrapper-web">${inside.join('')}</div></div>`;
const FACE = '<div><svg><image alt="her face"/></svg></div>';
const EMOJI = '<img alt="an emoji" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP">';

checkPage('a row of the chat list keeps its time, and nothing about anybody', app(`
  <input alt="Search"/>
  <div id="pane-side"><div role="grid"><div role="listitem"><div role="row"><div role="gridcell">
    <div data-testid="cell-frame-container">${FACE}
      <div><div data-testid="cell-frame-title"><span dir="auto" title="Mega">Mega</span></div>
        <div data-testid="cell-frame-primary-detail"><span>3:29 PM</span></div></div>
      <div data-testid="last-msg-status"><span dir="ltr">see you at nine</span></div>
    </div></div></div></div></div></div>`), ['Search', '3:29 PM']);
checkPage('a face with no picture is letters, and they are covered too', app(`
  <div id="pane-side"><div role="listitem"><div data-testid="cell-frame-container">
    <div><svg><foreignObject><div>MK</div></foreignObject></svg></div>
    <div><span data-testid="profile-first-initial">N</span><span data-testid="profile-second-initial">S</span></div>
  </div></div></div>`), []);

const CHAT = `<div id="main">
  <header><div>${FACE}</div><div><span dir="auto">Weekend</span><span title="Mega, Nadia">Mega, Nadia</span></div></header>
  <div role="row"><div data-testid="msg-notification-container"><div><span dir="auto">Mega</span>changed the group name</div></div></div>
  <div role="row"><div data-testid="msg-container"><span data-testid="tail-in"></span>
    <div><div><span dir="auto">Nadia</span><div data-testid="document-thumb"><span>contract.pdf</span><span>3 pages</span></div></div></div></div></div>
  <div role="row"><div data-testid="msg-container"><div><div>
    <div data-testid="image-thumb-gif" alt="a gif"/><span>3:31 PM</span></div></div></div></div>
  <footer><div data-testid="quoted-message"><span dir="auto">Omar</span><span>the plan</span></div>
    <div role="textbox" data-lexical-editor="true"><p><span class="selectable-text" data-lexical-text="true">half a sentence</span></p></div></footer>
</div>`;
checkPage('a chat: what a notice says happened, and not whose, what or with whom', app(CHAT), ['changed the group name']);
checkPage('with the names left alone, the header and the notices are what they were', app(CHAT),
  ['her face', 'Weekend', 'Mega, Nadia', 'changed the group name', 'Mega'], 'wa-privacy-active wa-privacy-hover');

checkPage('contact info keeps its labels, and not the name, the number or the picture', app(`
  <div data-testid="drawer-right"><header><span>Contact info</span></header>
    <button>${FACE.replace('her', 'the same')}</button><span dir="auto" class="selectable-text">Mega M.</span>
    <span class="selectable-text"><span>+20 100 000 0000</span></span>
    <button><span>Media, links and docs</span></button><div data-testid="media-canvas" alt="one of the pictures"/>
    <button><span>Block</span></button></div>`), ['Contact info', 'Media, links and docs', 'Block']);
checkPage('"Forward to", over the page: the button stays, the people do not', app(`
  <span><div aria-modal="true"><h1>Forward message to</h1><div role="listitem"><div data-testid="cell-frame-container">
    ${FACE}<span dir="auto" title="Omar">Omar</span></div></div><button><span>Send</span></button></div></span>`),
  ['Forward message to', 'Send']);
checkPage('a menu says what it can do, emoji and all', app(`
  <span><div role="menu"><div role="menuitem"><span>Message info</span></div><button>${EMOJI}</button></div></span>`),
  ['Message info', 'an emoji']);
checkPage('the names an @ brings up', app(`
  <div id="wa-popovers-bucket"><div role="listitem"><div data-testid="cell-frame-container">${FACE}<span dir="auto">Nadia</span></div></div>
    <div role="listitem"><span>Mention all members</span></div></div>`), ['Mention all members']);

const PHOTO = '<span><div tabindex="-1"><div><div><div data-testid="cell-frame-container"><span dir="auto">Mega</span></div>' +
  '<button><span>Close</span></button></div><div dir="ltr"><img alt="her face, large" src="https://pps.whatsapp.net/v/1.jpg"></div></div></div></span>';
const photo = checkPage('a profile photo opened over the window', app(PHOTO), ['Close']);
readable(photo);
check('and as large as it is there, it takes more to hide it than in a row',
      amount(photo.all.find(e => shows(e) === 'her face, large')), 32);

const viewer = checkPage('a picture opened over the window: its buttons stay', app(`
  <span><div data-animate-media-viewer="true"><div><div data-testid="cell-frame-container"><span dir="auto">Mega</span></div>
    <button><span>Zoom in</span></button></div><div><button><span>Next</span></button><img alt="the picture" src="blob:x"></div>
    <div><div data-testid="media-canvas" alt="the next one"/></div></div></span>`), ['Zoom in']);
check('pointing beside it is pointing at it', readable(viewer, ALL, 'Next').includes('the picture'), true);
const status = checkPage('a status: whose, and what', app(`
  <span><div data-animate-status-viewer="true"><button><span>Back</span></button><div data-testid="status-player-uie"><div>
    <span dir="auto">Mega</span><img alt="her face" src="blob:y"><span dir="auto">at the sea</span></div></div></div></span>`), ['Back']);
check('and there it is one thing: the name with the words', readable(status, ALL, 'at the sea').includes('Mega'), true);

/* About to be sent: covered with the names left alone too. */
const NAMED = 'wa-privacy-active wa-privacy-hover';
checkPage('a picture before it is sent, its words, and a document by its name', app(`
  <div data-testid="drawer-middle"><div><button data-testid="media-editor-preview-close"><span>X</span></button><div><span>contract.pdf</span></div></div>
    <img alt="the picture" src="blob:z"><img alt="a drawing of WhatsApp's" src="https://static.whatsapp.net/a.png">
    <div data-lexical-editor="true"><span data-lexical-text="true">for you</span></div></div>`), ['X', "a drawing of WhatsApp's"], NAMED);
checkPage('a message being changed, in a box over the page', app(`
  <span><div aria-modal="true"><h1>Edit message</h1><div data-testid="msg-container"><div><div>as it was</div></div></div>
    <div data-lexical-editor="true"><span data-lexical-text="true">as it will be</span></div></div></span>`), ['Edit message'], NAMED);

/* The replies to an announcement: rows in a window over the page, and the
   number after a name has no mark on it at all. */
const REPLIES = `<span><div aria-modal="true"><header><h1>Replies</h1></header>
  <div data-testid="comment-row"><div><div>${FACE}</div></div>
    <div><div><div><div><span><div><span dir="auto" title="Mega">Mega</span></div><span>+20 100 000 0000</span></span></div>
      <div><span>4:06 PM</span></div></div><div><span class="selectable-text" dir="auto">count me in</span></div></div></div></div>
  <div data-lexical-editor="true"><span data-lexical-text="true">me too</span></div></div></span>`;
checkPage('the replies to an announcement: what was said, and by whom', app(REPLIES), ['Replies']);
checkPage('with the names left alone, a reply is covered the way a bubble is', app(REPLIES), ['Replies', 'her face'], NAMED);
checkPage('and the chat that a thread is out of, named under the title', app(`
  <span><div aria-modal="true"><header><h1>Replies</h1></header><div><span>Weekend</span></div>
    <div data-testid="msg-container"><div><div><span>the plan</span></div></div></div></div></span>`), ['Replies']);

check('and with the screen not covered, all of it is there to read',
      readable(draw(app(CHAT)), '').length, draw(app(CHAT)).all.filter(shows).length);

/* What this client draws going is drawn without the marks the sheet goes by. */
const going = draw(app(`<div data-testid="drawer-right"><div data-testid="media-canvas" alt="one of the pictures"/>
  <span dir="auto">Mega M.</span><span>Block</span></div>`));
const view = { getComputedStyle: e => ({ filter: amount(e) ? `blur(${amount(e)}px)` : 'none' }),
  document: { body: { classList: { contains: name => (going.attrs.class || '').split(' ').includes(name) } } } };
readable(going, '');
check('with the screen not covered, nothing is read off it for that', coverOf(view, going), []);
readable(going);
wear(coverOf(view, going));
for (const e of going.all) for (const mark of ['data-testid', 'dir', 'class']) delete e.attrs[mark];
check('a drawer on its way out is covered as it stood', readable(going), ['Block']);

console.log(failures ? `\n${failures} privacy check(s) failed` : '\nprivacy checks pass');
process.exit(failures ? 1 : 0);
