'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const agent=fs.readFileSync('frida-agent.js','utf8');
const bundle=fs.readFileSync('Sources/frida-agent-bundle.js','utf8');
const host=fs.readFileSync('Sources/TestViewController.m','utf8');
const prefsH=fs.readFileSync('Sources/APFPrefs.h','utf8');
const prefsM=fs.readFileSync('Sources/APFPrefs.m','utf8');
const settings=fs.readFileSync('Sources/APFMainTabController.m','utf8');
const menu=fs.readFileSync('Sources/APFMenu.m','utf8');
const plist=fs.readFileSync('Sources/Info.plist','utf8');
const project=fs.readFileSync('project.yml','utf8');
const workflow=fs.readFileSync('.github/workflows/build.yml','utf8');

test('Build 162: agent version and the packaged bundle stay in sync',()=>{
  assert.match(agent,/var AUTOPICK_AGENT_BUILD = 162;/);
  assert.equal(agent,bundle);
  assert.match(plist,/<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
  assert.match(project,/CURRENT_PROJECT_VERSION: "162"/);
  assert.match(workflow,/grep -Fx "162"/);
  assert.match(workflow,/AutoPick-Build162\.xcresult/);
  assert.match(workflow,/build162\.ipa/);
  assert.match(workflow,/build162-source\.zip/);
});

test('Build 162: the memory-warning observer block is pinned in STATE and released on dispose',()=>{
  assert.match(agent,/memoryWarningObserverInstalled: false, memoryWarningToken: null, memoryWarningBlock: null,/);
  assert.match(agent,/STATE\.memoryWarningBlock = block;/);
  assert.match(agent,/removeObserver_\(STATE\.memoryWarningToken\)/);
  assert.match(agent,/STATE\.memoryWarningToken = null; STATE\.memoryWarningBlock = null; STATE\.memoryWarningObserverInstalled = false;/);
});

test('Build 162: duplicate Delivery IDs are rejected in every Test mode before any POST',()=>{
  assert.match(agent,/function normalizeManualModeTestIDs\(raw, mode\) \{/);
  assert.match(agent,/if \(seen\[value\]\) return null;/);
  assert.doesNotMatch(agent,/allowDuplicates/);
  assert.doesNotMatch(agent,/normalizeManualModeTestIDsWithOptions/);
  assert.doesNotMatch(menu,/allowDuplicates/);
  assert.doesNotMatch(menu,/cho phép ID trùng/);
  assert.doesNotMatch(menu,/NSCountedSet \*idCounts/);
  assert.match(menu,/Server\/Cluster cần 2–10 ID số dương không trùng/);
});

test('Build 162: detach and reattach events are persisted to the JSONL log, not only the in-memory view',()=>{
  const detach=host.slice(host.indexOf('[FridaController shared].detachHandler'),host.indexOf('- (void)handleNotify:'));
  assert.match(detach,/APFLogManager sharedManager\] logWarning:@"FRIDA\.SESSION_DETACHED"/);
  assert.match(detach,/context:@\{@"reason": safeReason, @"auto_reattach_enabled": @\(\[APFPrefs shared\]\.autoReconnect\)\}/);
  assert.match(detach,/FRIDA\.AUTO_REATTACH_SUPPRESSED/);
  assert.match(detach,/APPLICATION_REQUESTED/);
  assert.match(host,/FRIDA\.FOODY_PROCESS_GONE/);
  assert.match(host,/FRIDA\.AUTO_REATTACH_SCHEDULED/);
  assert.match(host,/FRIDA\.AUTO_REATTACH_ATTEMPT/);
  assert.match(host,/FRIDA\.AUTO_REATTACH_SUCCEEDED/);
  assert.match(host,/FRIDA\.AUTO_REATTACH_FAILED/);
  assert.match(host,/FRIDA\.AUTO_REATTACH_CIRCUIT_OPEN/);
});

test('Build 162: auto-reattach backoff is 1/2/4/8/15s and stops after five consecutive failures',()=>{
  assert.match(host,/static const NSTimeInterval delays\[\] = \{ 1, 2, 4, 8, 15 \};/);
  assert.match(host,/NSUInteger index = MIN\(self\.autoReconnectAttempts, \(NSUInteger\)4\);/);
  assert.match(host,/if \(attempt >= 5\) \{[\s\S]{0,200}self\.autoReconnectCircuitOpen = YES;/);
  assert.match(host,/self\.autoReconnectAttempts = 0;\s*self\.autoReconnectCircuitOpen = NO;/);
  assert.match(host,/beginBackgroundTaskWithExpirationHandler/);
});

test('Build 162: reconnect is gated by the new preference, explicit Stop/Detach and the startup gate',()=>{
  assert.match(prefsH,/@property \(nonatomic, assign\) BOOL autoReconnect;/);
  assert.match(prefsM,/_autoReconnect = YES;/);
  assert.match(prefsM,/APF_LOAD_BOOL\(@"autoReconnect", autoReconnect\);/);
  assert.match(prefsM,/@"autoReconnect": @\(_autoReconnect\)/);
  assert.match(settings,/\{@"key":@"autoReconnect",@"title":@"Tự kết nối lại khi Foody đóng"/);
  assert.match(settings,/if\(\[key isEqualToString:@"autoReconnect"\]\)return p\.autoReconnect;/);
  assert.match(settings,/else if\(\[key isEqualToString:@"autoReconnect"\]\)p\.autoReconnect=sw\.on;/);
  assert.match(host,/- \(BOOL\)autoReconnectAllowed \{[\s\S]{0,400}!\[APFPrefs shared\]\.autoReconnect\) return NO;/);
  assert.match(host,/self\.autoReconnectSuppressed \|\| self\.autoReconnectCircuitOpen\) return NO;/);
  assert.match(host,/!\[\[FridaController shared\] isStartupReady\]\) return NO;/);
  assert.match(host,/- \(void\)stopTapped \{[\s\S]{0,500}self\.autoReconnectSuppressed = YES;[\s\S]{0,80}\[self cancelAutoReconnect\];/);
  assert.match(host,/- \(void\)startTapped \{[\s\S]{0,300}self\.autoReconnectSuppressed = NO;/);
});

test('Build 162: returning to AutoPick retries immediately, but a cold launch never auto-spawns Foody',()=>{
  assert.match(host,/@property \(nonatomic, assign\) BOOL hadAttachedSession;/);
  assert.match(host,/- \(void\)appBecameActive \{[\s\S]{0,300}if \(self\.hadAttachedSession && !\[\[FridaController shared\] isAttached\]\)\s*\[self resumeAutoReconnectNow\];/);
  assert.match(host,/- \(void\)resumeAutoReconnectNow \{[\s\S]{0,200}scheduleAutoReconnect:@"returned_to_app" delay:0\.1\];/);
  assert.match(host,/- \(void\)foodyStartupDidFinish:[\s\S]{0,300}if \(self\.hadAttachedSession && !\[\[FridaController shared\] isAttached\]\)/);
  assert.match(host,/\[APFMenu showSystemNotification:@"Foody đã đóng"[\s\S]{0,120}body:@"AutoPick sẽ tự kết nối lại\. Mở AutoPick để kết nối ngay\."/);
  assert.match(host,/\[APFMenu showSystemNotification:@"Không thể tự kết nối lại"/);
});
