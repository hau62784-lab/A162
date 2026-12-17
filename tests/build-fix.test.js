'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

const source = fs.readFileSync('Sources/TestViewController.m', 'utf8');
const deallocs = source.match(/^\s*-\s*\(void\)dealloc\b/gm) || [];
assert.equal(deallocs.length, 1, 'TestViewController must implement dealloc exactly once');
const deallocStart = source.lastIndexOf('- (void)dealloc {');
const deallocEnd = source.indexOf('\n}', deallocStart);
assert.ok(deallocStart >= 0 && deallocEnd > deallocStart, 'The remaining dealloc implementation must exist');
const deallocBody = source.slice(deallocStart, deallocEnd);
assert.doesNotMatch(source, /prefsSyncTimer|startPrefsSyncTimer/, "Build153 uses the existing event-driven prefs bridge");
assert.doesNotMatch(source, /logReloadTimer/);
assert.doesNotMatch(source, /scheduledTimerWithTimeInterval:0\.5\s*target:self\s*selector:@selector\(reloadLogFromFiles\)/);
const viewDidLoadStart = source.indexOf('- (void)viewDidLoad {');
const viewDidLoadEnd = source.indexOf('\n- (void)appBecameActive', viewDidLoadStart);
assert.ok(viewDidLoadStart >= 0 && viewDidLoadEnd > viewDidLoadStart);
assert.doesNotMatch(source.slice(viewDidLoadStart, viewDidLoadEnd), /requestNotificationPermission/);
assert.match(source, /name:@\"LogUpdated\"/);
assert.match(source, /name:@\"AppBecameActive\"/);
assert.match(deallocBody, /statusCheckTimer invalidate/);
assert.match(deallocBody, /removeObserver:self/);
assert.doesNotMatch(source, /UI_USER_INTERFACE_IDIOM\s*\(/, 'Deprecated idiom macro must not remain');
assert.match(source, /UIDevice\.currentDevice\.userInterfaceIdiom == UIUserInterfaceIdiomPad/,
  'Use UIDevice.currentDevice.userInterfaceIdiom for iPad detection');
console.log('build-fix.test.js: PASS');
