'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WhatsNew } = require('../src/whats-new.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-whats-new-'));
try {
  const file = path.join(dir, 'profile', 'whats-new.json');
  const news = new WhatsNew(file);
  assert.equal(news.pending().id, 'accounts');
  assert.equal(fs.existsSync(file), false);
  assert.equal(news.markSeen('unknown'), false);
  assert.equal(fs.existsSync(file), false);
  assert.equal(news.markSeen('accounts'), true);
  assert.equal(news.markSeen('accounts'), false);
  assert.equal(news.pending(), null);
  assert.equal(new WhatsNew(file).pending(), null);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  fs.writeFileSync(file, '{broken');
  assert.equal(new WhatsNew(file).pending().id, 'accounts');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('what\'s new: all passed');
