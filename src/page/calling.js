/*
 * Calls, in every account.
 *
 * WhatsApp Web decides whether to offer calls at all -- the Calls button in the
 * rail, the call buttons in a chat, the calling rows in Settings -- in one
 * place, WAWebVoipGatingUtils.isCallingEnabled(). In WhatsApp's own Windows app,
 * which is this same web client, that answers yes outright. Everywhere else it
 * answers with one server-side flag, `enable_web_calling`, and that flag is
 * rolled out an account at a time. So a client signed in to two accounts had a
 * Calls button in one and not the other, with the same browser, the same
 * permissions and the same calling code in both.
 *
 * The flag is answered yes here, the way the Windows app answers it, and
 * nothing else changes: whether this browser can place a call at all is a
 * check of its own (isUnsupportedBrowserForWebCalling) and it is left alone,
 * and so is every other flag.
 *
 * It has to be in place before WhatsApp first draws the rail. The rail is drawn
 * once and decides there and then; a flag changed after that is a button that
 * appears only when something else redraws it. So the answer goes in where the
 * module is defined. WhatsApp's module runtime is a global it assigns to,
 * `window.__d(name, deps, factory)`, and this preload runs before any of
 * WhatsApp's scripts: the global is caught on its way in, and the one factory
 * for WAWebABProps is wrapped so that its export for reading a flag is replaced
 * as soon as the module exists. Every caller reads that export off the module
 * at the moment it asks -- `o("WAWebABProps").getABPropConfigValue(...)` -- so
 * every caller gets the answer, including the module's own neighbours.
 *
 * If WhatsApp ever defines its modules some other way, the hook never fires and
 * the late path below patches the module once the client is up. That reaches
 * everything drawn from then on, which is everything except a rail that has
 * already been drawn without the button -- the state of affairs before this
 * file, and no worse.
 */
'use strict';

const FLAG = 'enable_web_calling';
const MODULE = 'WAWebABProps';
const MARK = '__waDesktopCalling';

/* The module's export for reading a flag, made to answer this one flag. The
   answer is whether anything was replaced. `said` hears, once, what the
   account's own flag was, so the log says why the button is there. */
const patch = (exports, said) => {
  if (!exports || (typeof exports !== 'object' && typeof exports !== 'function')) return false;
  let native;
  try { native = exports.getABPropConfigValue; } catch (err) { return false; }
  if (typeof native !== 'function' || native[MARK]) return false;
  let told = false;
  const answer = function (name, ...rest) {
    if (name !== FLAG) return native.call(this, name, ...rest);
    if (!told) {
      told = true;
      let own;
      try { own = native.call(this, name, ...rest); } catch (err) { own = undefined; }
      if (said) said(own);
    }
    return true;
  };
  answer[MARK] = true;
  try { exports.getABPropConfigValue = answer; } catch (err) { return false; }
  return exports.getABPropConfigValue === answer;
};

/* A factory run as WhatsApp would run it, and then whichever of the things it
   was handed carries the module's exports patched. Meta's runtime hands the
   exports object last; it is looked for rather than counted on. */
const wrapFactory = (factory, said) => {
  const wrapped = function (...args) {
    const result = factory.apply(this, args);
    for (const arg of args) {
      if (patch(arg, said)) break;
      if (arg && typeof arg === 'object' && patch(arg.exports, said)) break;
    }
    return result;
  };
  return wrapped;
};

/* `view.__d`, caught. Whatever WhatsApp assigns is kept and handed back
   wrapped, so its own later calls -- including the replay of definitions it
   queued before the runtime arrived -- go through here. */
const install = (view, log = () => {}) => {
  if (!view || view[MARK]) return false;
  const said = own => {
    if (own !== true) log('calls: this account\'s own calling flag is off; calls are on here, as in WhatsApp\'s desktop app');
  };
  let current = view.__d;
  const state = { said, seen: false };
  const define = function (name, deps, factory, ...rest) {
    if (name === MODULE && typeof factory === 'function') {
      state.seen = true;
      factory = wrapFactory(factory, said);
    }
    return current.call(this, name, deps, factory, ...rest);
  };
  try {
    Object.defineProperty(view, '__d', {
      configurable: true,
      enumerable: true,
      get: () => (typeof current === 'function' ? define : current),
      set: value => { current = value; },
    });
    view[MARK] = state;
  } catch (err) {
    log('calls: could not watch WhatsApp\'s modules being defined (' + err.message + ')');
    return false;
  }
  return true;
};

/* The late path: the module asked for by name once the client is up. False
   when the hook already saw it defined, which is the usual case -- the module
   is then not asked for at all -- or when it cannot be reached. */
const late = (view, log = () => {}) => {
  if (!view || typeof view.require !== 'function') return false;
  if (view[MARK] && view[MARK].seen) return false;
  let exports = null;
  try { exports = view.require(MODULE); } catch (err) { return false; }
  const said = (view[MARK] && view[MARK].said) || (() => {});
  if (!patch(exports, said)) return false;
  log('calls: the calling flag was answered late; the rail may show Calls only after it is redrawn');
  return true;
};

module.exports = { install, late, patch, FLAG, MODULE };
