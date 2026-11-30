'use strict';

/*
 * The lock's way to the passcode check, and nothing else.
 *
 * This window keeps Chromium's renderer sandbox, the one window of the client
 * that does: it is where the passcode is typed. A sandboxed preload can require
 * 'electron' and nothing from this tree -- a require('./brand.js') here threw
 * before the API below was exposed, and the lock then showed its field and its
 * button with nothing behind them: Enter and Unlock did nothing, with the right
 * code or the wrong one, until the passcode was removed from Settings (issue
 * #26). So the API goes first, where nothing written after it can take it
 * down, and the brand arrives as an argument from the main process instead of
 * as a module.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  unlock: passcode => ipcRenderer.invoke('lock:unlock', passcode),
  getTheme: () => ipcRenderer.invoke('lock:get-theme'),
});

/* The same rewrite src/brand.js does for the other windows, from the name the
   main process passed. Absent, the page keeps the name it was written with. */
const arg = process.argv.find(one => one.startsWith('--brand-name='));
const name = arg ? arg.slice('--brand-name='.length) : '';
if (name && name !== 'WhatsApp') {
  const apply = () => {
    for (const el of document.querySelectorAll('[data-brand]')) {
      el.textContent = el.textContent.replace(/WhatsApp/g, name);
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply, { once: true });
  else apply();
}
