/*
 * File persistence for security passcode hashes (0600 mode).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { CONFIG_DIR } = require('../config.js');

const SECURITY_PATH = path.join(CONFIG_DIR, 'security.json');

function loadSecurityState() {
  try {
    if (fs.existsSync(SECURITY_PATH)) {
      const content = fs.readFileSync(SECURITY_PATH, 'utf8');
      const parsed = JSON.parse(content);
      if (parsed && parsed.salt && parsed.hash) {
        return {
          salt: parsed.salt,
          hash: parsed.hash,
        };
      }
    }
  } catch (e) {
    console.warn('Could not read security.json:', e.message);
  }
  return { salt: null, hash: null };
}

/* Written beside itself and renamed over, as the config is (see save() in
   src/config.js). A file cut short by a session going down mid-write reads as
   no passcode at all, and that is a lock that comes back open. A fresh file
   also takes 0600 every time: writeFileSync's mode only applies to a file it
   creates, so a security.json that had been made readable stayed readable. */
function saveSecurityState(salt, hash) {
  const temp = `${SECURITY_PATH}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
    const data = {
      salt,
      hash,
      updatedAt: new Date().toISOString(),
    };
    fs.rmSync(temp, { force: true });
    const fd = fs.openSync(temp, 'w', 0o600);
    try {
      fs.writeSync(fd, JSON.stringify(data, null, 2));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, SECURITY_PATH);
  } catch (e) {
    console.warn('Could not write security.json:', e.message);
    fs.rmSync(temp, { force: true });
  }
}

function removeSecurityFile() {
  try {
    if (fs.existsSync(SECURITY_PATH)) fs.unlinkSync(SECURITY_PATH);
  } catch (e) {}
}

module.exports = {
  SECURITY_PATH,
  loadSecurityState,
  saveSecurityState,
  removeSecurityFile,
};
