'use strict';

/* Enter in the voice recorder -- see src/page/voice-send.js. Replayed against
   a fake page: no browser, no WhatsApp. */

const assert = require('assert');
const { start } = require('../src/page/voice-send.js');

class Node {
  constructor(tag, attrs = {}, kids = []) {
    this.tag = tag;
    this.attrs = attrs;
    this.kids = [];
    this.parent = null;
    this.textContent = attrs.text || '';
    this.clicks = 0;
    for (const kid of kids) this.add(kid);
  }
  add(kid) { kid.parent = this; this.kids.push(kid); return kid; }
  *walk() { for (const kid of this.kids) { yield kid; yield* kid.walk(); } }
  contains(other) { for (let n = other; n; n = n.parent) if (n === this) return true; return false; }
  getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }
  click() { this.clicks++; }
  closest(selector) {
    const test = match(selector);
    for (let n = this; n; n = n.parent) if (test(n)) return n;
    return null;
  }
  querySelectorAll(selector) { return [...this.walk()].filter(match(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

/* Only the selectors voice-send.js asks with. Anything else throws, so a
   selector changed there cannot quietly match nothing here. */
const SELECTORS = {
  'svg title': n => n.tag === 'title',
  'button, [role="button"]': n => n.tag === 'button' || n.attrs.role === 'button',
  '[contenteditable="true"]': n => n.attrs.contenteditable === 'true',
  'footer': n => n.tag === 'footer',
  '#main footer': n => n.tag === 'footer' && !!n.parent && n.parent.attrs.id === 'main',
};
const match = selector => {
  if (!SELECTORS[selector]) throw new Error('unexpected selector: ' + selector);
  return SELECTORS[selector];
};

const icon = name => new Node('span', {}, [new Node('svg', {}, [new Node('title', { text: name })])]);
const button = (name, attrs = {}) => new Node('button', attrs, [icon(name)]);

/* The recorder as measured: Cancel, Pause, View once, and a Send <button>
   inside a div[role=button] that holds the same icon. */
const recorder = () => {
  const cancel = button('ic-delete');
  const send = button('ic-send-filled', { 'aria-disabled': 'false' });
  const wrap = new Node('div', { role: 'button' }, [send]);
  const footer = new Node('footer', {}, [cancel, button('ic-pause-filled'), button('wds-ic-view-once'), wrap]);
  return { footer, cancel, send, wrap };
};
const composer = () => {
  const box = new Node('div', { contenteditable: 'true' });
  const send = button('ic-send-filled');
  const footer = new Node('footer', {}, [box, send]);
  return { footer, box, send };
};

const page = (footer, prefs = true) => {
  const main = new Node('div', { id: 'main' }, [footer]);
  const body = new Node('body', {}, [main]);
  let listener = null;
  const modules = {
    WAWebChatPreferenceCollection: { getDefault: () => ({ prefs }) },
    WAWebChatPreferenceGetters: { getEnterIsSend: p => p.prefs },
  };
  const view = {
    document: { body, documentElement: new Node('html'), querySelector: s => body.querySelector(s) },
    require: name => { if (name in modules) return modules[name]; throw new Error('unknown ' + name); },
    addEventListener: (type, fn, capture) => {
      assert.strictEqual(type, 'keydown');
      assert.strictEqual(capture, true, 'taken before the focused button sees it');
      listener = fn;
    },
  };
  let sent = 0;
  start({ window: view, sent: () => { sent++; } });
  const press = (target, extra = {}) => {
    const event = {
      key: 'Enter', target, keyCode: 13, prevented: false, stopped: false,
      preventDefault() { this.prevented = true; },
      stopPropagation() { this.stopped = true; },
      ...extra,
    };
    listener(event);
    return event;
  };
  return { press, body, sent: () => sent };
};

/* Enter on the Cancel WhatsApp focuses presses the inner Send instead. */
{
  const r = recorder();
  const p = page(r.footer);
  const event = p.press(r.cancel);
  assert.strictEqual(r.send.clicks, 1, 'Send pressed');
  assert.strictEqual(r.wrap.clicks, 0, 'not the wrapper, which has no handler');
  assert.strictEqual(r.cancel.clicks, 0);
  assert.ok(event.prevented && event.stopped, 'Cancel never sees the Enter');
  assert.strictEqual(p.sent(), 1, 'the send is reported');
}

/* Focus fallen back to the page: the open chat's recorder. */
{
  const r = recorder();
  const p = page(r.footer);
  p.press(p.body);
  assert.strictEqual(r.send.clicks, 1);
}

/* The text composer is WhatsApp's own: nothing is touched. */
{
  const c = composer();
  const p = page(c.footer);
  const event = p.press(c.box);
  assert.strictEqual(c.send.clicks, 0);
  assert.ok(!event.prevented);
}

/* Modifiers, input methods and key repeat are left alone. */
{
  const r = recorder();
  const p = page(r.footer);
  for (const extra of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true },
                       { isComposing: true }, { keyCode: 229 }, { repeat: true }, { key: 'a' }]) {
    const event = p.press(r.cancel, extra);
    assert.ok(!event.prevented, JSON.stringify(extra));
  }
  assert.strictEqual(r.send.clicks, 0);
}

/* "Enter is send" off: WhatsApp's behaviour stays. */
{
  const r = recorder();
  const p = page(r.footer, false);
  const event = p.press(r.cancel);
  assert.strictEqual(r.send.clicks, 0);
  assert.ok(!event.prevented);
}

/* A Send that is disabled is not pressed. */
{
  const r = recorder();
  r.send.attrs['aria-disabled'] = 'true';
  const p = page(r.footer);
  assert.ok(!p.press(r.cancel).prevented);
  assert.strictEqual(r.send.clicks, 0);
}

console.log('voice-send: ok');
