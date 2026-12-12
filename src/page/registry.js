/*
 * WhatsApp's module registry, asked without setting anything off.
 *
 * contextIsolation is off for the page, so `window.require` is Meta's own, and
 * asking it for a module that is not there yet is not a quiet null. Its
 * require runs inside Meta's ErrorGuard, and the guard catches the "Requiring
 * unknown module" it throws, hands it to every error listener and returns
 * undefined -- so the try around the call never even sees it. The listeners
 * are the console ("ErrorUtils caught an error") and the one WhatsApp Web
 * installs in WAWebFBLoggerSetup, which posts the error to Meta as a fatal
 * JavaScript error of the page (ErrorTransport, JavascriptWebErrorFalcoEvent).
 *
 * Measured on the QR page of a fresh profile: WAWebCmd asked for every 400ms
 * and WAWebUserPrefsMeUser every two seconds, each of them one more of those
 * errors on its way to Meta, about a module nothing of WhatsApp's own had
 * asked for. That is noise in WhatsApp's error reports and a trace of this
 * client in them, and neither is ours to send.
 *
 * The runtime keeps its table where it can be read. `require('__debug')` is
 * defined by the runtime itself, before any bundle, and its modulesMap is the
 * table require looks in; WhatsApp's own Bootloader reads it the same way. A
 * module is asked for only when require would answer it without throwing:
 * built already, or defined with every dependency in place, which is the
 * runtime's own test (depPosition past the last dependency). Anything else
 * waits for the next time it is asked, exactly as a missing module did before.
 *
 * A registry without the table -- the test rigs, or a WhatsApp that has taken
 * it away -- is asked the way it always was.
 */
'use strict';

const tables = new WeakMap();

const tableOf = metaRequire => {
  if (tables.has(metaRequire)) return tables.get(metaRequire);
  let table = null;
  try {
    const debug = metaRequire('__debug');
    if (debug && debug.modulesMap && typeof debug.modulesMap === 'object') table = debug.modulesMap;
  } catch (err) { /* no table: asked as before */ }
  tables.set(metaRequire, table);
  return table;
};

/* Whether Meta's require would hand this record over without an error. */
const ready = record => {
  if (!record || typeof record !== 'object' || record.hasError) return false;
  if (record.factoryFinished || record.exports != null) return true;
  const deps = record.dependencies;
  return deps != null && typeof deps.length === 'number' && record.depPosition >= deps.length;
};

/* One name out of `view.require`, or null. */
const grab = (view, name) => {
  const metaRequire = view && typeof view.require === 'function' ? view.require : null;
  if (!metaRequire) return null;
  const table = tableOf(metaRequire);
  if (table && !ready(Object.prototype.hasOwnProperty.call(table, name) ? table[name] : null)) return null;
  try { return metaRequire(name); } catch (err) { return null; }
};

module.exports = { grab, ready };
