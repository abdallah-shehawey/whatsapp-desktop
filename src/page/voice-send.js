/*
 * Enter sends a voice note that is being recorded, the way it sends text.
 *
 * Measured on the live client (WhatsApp Web, December 2026): pressing the mic
 * swaps the composer for the recorder -- Cancel, the waveform, Pause, View
 * once, Send -- and 100ms later WhatsApp moves the focus onto CANCEL
 * (WAWebPttComposer.react: `setTimeout(() => ref.current.focus(), 100)`). The
 * recorder's own key handler only knows Escape. So Enter lands on a focused
 * button, the browser turns it into a click, and the recording is thrown away:
 * "لما بسجل ريكورد وادوس انتر عشان يبعته بيحذف مش بيبعت".
 *
 * With "Enter is send" on, Enter means send everywhere else in the composer,
 * so here it presses Send instead. It is taken in the capture phase, before
 * the button sees it, and only while the recorder is what the footer holds:
 * a footer with an editable in it is the text composer, whose Enter is
 * WhatsApp's own business. Space still presses whichever button has the focus,
 * so a recording can still be cancelled from the keyboard, and Escape still
 * cancels it the way WhatsApp wrote it to.
 *
 * With "Enter is send" off nothing here runs and WhatsApp's behaviour is left
 * as it is.
 *
 * The buttons are found by the names of their icons -- ic-send-filled,
 * ic-delete -- which are the same in every language. Their aria-labels are
 * translated, and their classes rotate every build.
 */
'use strict';

const registry = require('./registry.js');

const SEND_ICON = /(?:^|-)send(?:-|$)/;
const CANCEL_ICON = /(?:^|-)delete(?:-|$)/;

const start = ({ log = () => {}, sent = () => {}, window: view = window } = {}) => {
  const doc = view.document;
  const grab = name => registry.grab(view, name);

  /* WhatsApp's own setting, read the way its composer reads it. Unreadable
     means WhatsApp moved it; its default is on, so that is what is assumed. */
  const enterIsSend = () => {
    try {
      const mod = grab('WAWebChatPreferenceCollection');
      const getters = grab('WAWebChatPreferenceGetters');
      const collection = mod && (typeof mod.getDefault === 'function' ? mod : mod.default);
      if (!collection || !getters || typeof getters.getEnterIsSend !== 'function') return true;
      return getters.getEnterIsSend(collection.getDefault()) !== false;
    } catch (err) { return true; }
  };

  const titles = el => [...el.querySelectorAll('svg title')].map(t => String(t.textContent || '').trim());
  /* The innermost one. The recorder's Send is a <button> inside a
     div[role=button], both holding the icon, and only the inner one has the
     click handler: a click on the wrapper reaches the footer, not the button. */
  const buttonWith = (root, icon) => {
    const found = [...root.querySelectorAll('button, [role="button"]')]
      .filter(el => titles(el).some(title => icon.test(title)));
    return found.find(el => !found.some(other => other !== el && el.contains(other))) || null;
  };

  /* The footer the key was pressed in, or the open chat's when the focus has
     fallen back to the page. Any other text field -- the chat search, a
     caption -- is not this. */
  const footerFor = target => {
    if (!target || target === doc.body || target === doc.documentElement) {
      return doc.querySelector('#main footer');
    }
    return target.closest ? target.closest('footer') : null;
  };

  /* The Send of a recorder, or null when the footer is not one. A recorder is
     a footer with no editable in it and both of its own buttons. */
  const recorderSend = footer => {
    if (!footer || footer.querySelector('[contenteditable="true"]')) return null;
    if (!buttonWith(footer, CANCEL_ICON)) return null;
    return buttonWith(footer, SEND_ICON);
  };

  view.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.isComposing || event.keyCode === 229 || event.repeat) return;
    const send = recorderSend(footerFor(event.target));
    if (!send || send.getAttribute('aria-disabled') === 'true') return;
    if (!enterIsSend()) return;
    event.preventDefault();
    event.stopPropagation();
    sent();
    send.click();
    log('voice-send: Enter sent the recording');
  }, true);
};

module.exports = { start };
