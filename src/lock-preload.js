'use strict';

/*
 * The lock's way to the passcode check, and nothing else.
 *
 * This page keeps Chromium's renderer sandbox, the one page of the client that
 * does: it is where the passcode is typed. A sandboxed preload can require
 * 'electron' and nothing from this tree -- a require('./brand.js') here threw
 * before the API below was exposed, and the lock then showed its field and its
 * button with nothing behind them: Enter and Unlock did nothing, with the right
 * code or the wrong one, until the passcode was removed from Settings (issue
 * #26). So the API goes first, where nothing written after it can take it
 * down, and the page's words, theme and brand arrive as an argument from the
 * main process instead of from modules.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  unlock: passcode => ipcRenderer.invoke('lock:unlock', passcode),
});

/* Absent or broken, the page keeps the words it was written with. */
const PAGE = '--lock-page=';
const told = process.argv.find(one => one.startsWith(PAGE));
if (told) {
  try {
    contextBridge.exposeInMainWorld('lockPage', JSON.parse(decodeURIComponent(told.slice(PAGE.length))));
  } catch (err) { /* see above */ }
}
