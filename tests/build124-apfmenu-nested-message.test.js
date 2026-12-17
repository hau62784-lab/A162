const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

// Regression: Xcode error "APFMenu.m:76:54: error: expected ':'"
// caused by a nested Objective-C message send missing its inner brackets.
test('no unbracketed nested UIColor message sends in Sources', () => {
  const dir = path.join(__dirname, '..', 'Sources');
  const bad = /\[UIColor [A-Za-z]+Color [A-Za-z]+:/;
  for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.m'))) {
    const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
    lines.forEach((l, i) => assert.ok(!bad.test(l), `${f}:${i + 1} -> ${l.trim()}`));
  }
});
