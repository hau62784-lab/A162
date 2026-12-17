#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const sourceDir = path.join(root, 'Sources');

function scanObjectiveC(source, fileName) {
  let state = 'code';
  let line = 1;
  let literalStartLine = 0;
  const errors = [];
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1] || '';
    if (ch === '\n') {
      if (state === 'string' || state === 'char') {
        errors.push(`${fileName}:${literalStartLine}: raw newline in ${state} literal`);
      }
      line += 1;
      if (state === 'line-comment') state = 'code';
      continue;
    }
    if (state === 'line-comment') continue;
    if (state === 'block-comment') {
      if (ch === '*' && next === '/') { state = 'code'; i += 1; }
      continue;
    }
    if (state === 'string' || state === 'char') {
      if (ch === '\\') {
        if (next === '\n') line += 1;
        i += 1;
        continue;
      }
      if ((state === 'string' && ch === '"') || (state === 'char' && ch === "'")) state = 'code';
      continue;
    }
    if (ch === '/' && next === '/') { state = 'line-comment'; i += 1; continue; }
    if (ch === '/' && next === '*') { state = 'block-comment'; i += 1; continue; }
    if (ch === '"') { state = 'string'; literalStartLine = line; continue; }
    if (ch === "'") { state = 'char'; literalStartLine = line; }
  }
  if (state === 'string' || state === 'char' || state === 'block-comment') {
    errors.push(`${fileName}:${line}: unterminated ${state}`);
  }
  return errors;
}

const files = fs.readdirSync(sourceDir).filter(name => /\.[mh]$/.test(name));
const errors = files.flatMap(name => scanObjectiveC(fs.readFileSync(path.join(sourceDir, name), 'utf8'), name));
assert.deepEqual(errors, [], errors.join('\n'));

const fridaController = fs.readFileSync(path.join(sourceDir, 'FridaController.m'), 'utf8');
assert.match(fridaController, /self\.logHandler\(@\[\[NSString stringWithFormat:@\"\[UNKNOWN ĐỐI SOÁT\]/,
  'Objective-C block properties must be invoked with function-call syntax');
assert.doesNotMatch(fridaController, /\[self\.logHandler\s+@\[/,
  'invalid message-send syntax for block invocation must not return');
assert.match(fridaController, /NSError \*\(\^failure\)\(NSInteger, NSString \*\)/,
  'cleanup failure block returns NSError rather than capturing NSError ** out-parameter');

const operationMonitor = fs.readFileSync(path.join(sourceDir, 'APFOperationMonitor.m'), 'utf8');
assert.match(operationMonitor, /\[\[\[upload\[@"status"\] description\] uppercaseString\] isEqualToString:@"STARTED"\]/,
  'in-flight upload status check must use a complete Objective-C message-send expression');
assert.doesNotMatch(operationMonitor, /if\s+\(\[\[upload\[@"status"\]\s+description\]\s+uppercaseString\]\s+isEqualToString:@"STARTED"\)/,
  'malformed STARTED status message-send syntax must not return');

const menu = fs.readFileSync(path.join(sourceDir, 'APFMenu.m'), 'utf8');
assert.match(menu, /static APFInAppNotificationBanner \*gInAppNotificationBanner/);
assert.match(menu, /static NSMutableArray<NSDictionary \*> \*gInAppNotificationQueue/);
assert.match(menu, /kInAppNotificationBannerTag = 658205/);
const ui = fs.readFileSync(path.join(sourceDir, 'TestViewController.m'), 'utf8');
assert.match(ui, /NSString \*method=\[mode isEqualToString:@"server"\]\?\(\[p\.serverPickMethod isEqualToString:@"batch"\]\?@"BATCH":@"MPICK"\):@"BATCH";/,
  'mode status ternary must have a complete Objective-C message expression');
assert.match(ui, /pickupBlock.*UILayoutConstraintAxisVertical/s,
  'pickup content must use a full-width vertical layout');
assert.match(ui, /dropBlock.*UILayoutConstraintAxisVertical/s,
  'dropoff content must use a full-width vertical layout');
assert.match(ui, /addressPanel.*tertiarySystemGroupedBackgroundColor/s,
  'pickup/dropoff route details sit in a dynamic grouped-background panel');
assert.match(ui, /NSString \*serverMethod=self\.pendingCardKeys\[index\]\[2\]/,
  'Server method is read into a local variable before comparison to keep Objective-C syntax unambiguous');
assert.match(ui, /serverMethod caseInsensitiveCompare:@"batch"/,
  'Server MPICK/Batch method selection uses a valid NSString comparison');
console.log(`PASS objc-source-sanity: ${files.length} Objective-C headers/implementations scanned`);
