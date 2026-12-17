#!/usr/bin/env node
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const read = file => fs.readFileSync(path.join(root,file),'utf8');
const menu = read('Sources/APFMenu.m');
const monitor = read('Sources/APFOperationMonitorViewController.m');
const controller = read('Sources/FridaController.m');
const agent = read('frida-agent.js');
const app = read('Sources/AppDelegate.m');
const testHome = read('Sources/TestViewController.m');

test('All UIKit-facing persistent ledger notifications are dispatched to main queue', ()=>{
  assert.match(menu, /static void APFNotifyUnknownPickLedgerDidChange\(void\)[\s\S]*?if \(\[NSThread isMainThread\]\) notify\(\);[\s\S]*?dispatch_async\(dispatch_get_main_queue\(\), notify\)/);
  assert.match(menu, /static void APFNotifyOperationMonitorDidChange\(void\)[\s\S]*?dispatch_async\(dispatch_get_main_queue\(\), notify\)/);
  const directPost = /postNotificationName:@"APFUnknownPickLedgerDidChangeNotification"/g;
  assert.equal([...menu.matchAll(directPost)].length, 1, 'all UNKNOWN notifications must go through main-thread helper');
});

test('Monitor updates are main-thread-safe and coalesced, not synchronous in NSNotification selector',()=>{
  assert.match(monitor, /selector:@selector\(monitorDataDidChange:\)/);
  assert.doesNotMatch(monitor, /selector:@selector\(refreshMonitor\)/);
  assert.match(monitor, /if \(\!\[NSThread isMainThread\]\)[\s\S]*?dispatch_async\(dispatch_get_main_queue\(\)/);
  assert.match(monitor, /self\.monitorRefreshQueued = YES/);
  assert.match(monitor, /if \(\!\[NSThread isMainThread\]\) \{[\s\S]*?\[self queueMonitorRefresh\]/);
});

test('Second Spawn/Attach keeps healthy matching session and never force-unloads it',()=>{
  const body = controller.slice(controller.indexOf('- (BOOL)spawnAndAttachLocked:'),controller.indexOf('#pragma mark - Gunzip'));
  assert.match(body, /runningPid == attachedPid/);
  assert.match(body, /FRIDA\.ATTACH\.REUSED/);
  assert.ok(body.indexOf('FRIDA.ATTACH.REUSED') < body.indexOf('releaseSessionLockedGraceful:NO'));
  assert.doesNotMatch(body,/releaseSessionLockedGraceful:YES/);
  assert.match(testHome,/dispatch_async\(dispatch_get_global_queue/);
});

test('Clean checks are silent while real cleanup remains observable',()=>{
  assert.doesNotMatch(controller,/PICK\.MIGRATION\.LEGACY_STATE_ALREADY_CLEAN/);
  assert.doesNotMatch(agent,/PICK\.MIGRATION\.TARGET_DEFAULTS_ALREADY_CLEAN/);
  assert.doesNotMatch(controller,/PICK\.MIGRATION\.LEGACY_RECORDS_REMOVED/);
  assert.doesNotMatch(agent,/PICK\.MIGRATION\.TARGET_DEFAULTS_PURGED/);
});

test('Legacy-ID scan/expansion controls are gone, native session reuse remains',()=>{
  assert.doesNotMatch(monitor,/legacyAuditSectionWithSnapshot|toggleLegacyIDDetails|auditLegacyIDsTapped|purgeLegacyIDsTapped/);
  assert.doesNotMatch(monitor,/KIỂM TRA 3 ID LEGACY|Xem chi tiết ba ID/);
  assert.match(app,/resetSessionPickState/);
  assert.match(controller,/FRIDA\.ATTACH\.REUSED/);
});
