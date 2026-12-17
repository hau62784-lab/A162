#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const native = fs.readFileSync(path.join(root, 'Sources', 'FridaController.m'));
const agent = fs.readFileSync(path.join(root, 'frida-agent.js'));
const bundle = fs.readFileSync(path.join(root, 'Sources', 'frida-agent-bundle.js'));
const plist = fs.readFileSync(path.join(root, 'Sources', 'Info.plist'), 'utf8');
const source = agent.toString('utf8');
const nativeText = native.toString('utf8');
for (const token of ['frida_device_spawn_sync', 'frida_device_attach_sync',
  'frida_session_create_script_sync', 'frida_script_load_sync', 'frida_device_resume_sync'])
  assert.ok(nativeText.includes(token), 'Spawn/Attach lifecycle must include ' + token);
assert.match(nativeText, /static const char \*kFoodyBundleID = "vn\.foody\.nowpartner";/);
const lifecycleStart = nativeText.indexOf('#pragma mark - SPAWN OR ATTACH');
const pidLookupAt = nativeText.indexOf('findRunningFoodyPidForce:YES', lifecycleStart);
const processDecisionAt = nativeText.indexOf('if (pid > 0)', pidLookupAt);
const spawnAt = nativeText.indexOf('frida_device_spawn_sync', processDecisionAt);
const attachAt = nativeText.indexOf('frida_device_attach_sync', spawnAt);
const resumeBeforeScriptAt = nativeText.indexOf('FRIDA.SPAWN.RESUMED_BEFORE_SCRIPT', attachAt);
const createScriptAt = nativeText.indexOf('frida_session_create_script_sync', resumeBeforeScriptAt);
const loadScriptAt = nativeText.indexOf('frida_script_load_sync', createScriptAt);
assert.ok(lifecycleStart >= 0 && pidLookupAt > lifecycleStart && processDecisionAt > pidLookupAt &&
  spawnAt > processDecisionAt && attachAt > spawnAt && resumeBeforeScriptAt > attachAt &&
  createScriptAt > resumeBeforeScriptAt && loadScriptAt > createScriptAt,
  'iOS 14–25 Spawn must Attach, Resume Foody, then create/load the Frida agent');
assert.match(nativeText, /if \(needsResumeAfterAttach\)[\s\S]{0,240}frida_device_resume_sync/,
  'failure cleanup must best-effort Resume only while the spawned process is still suspended');
assert.match(nativeText, /__block BOOL needsResumeAfterAttach/,
  'cleanup must observe whether the spawned target has already been resumed');
assert.match(nativeText, /resumeBeforeAttach\s*=\s*\(iosMajor\s*>=\s*26\)/,
  'iOS 26+ must use the dyld-safe Resume-before-Attach order');
assert.match(nativeText, /FRIDA\.SPAWN\.SUCCESS/);
assert.match(nativeText, /FRIDA\.ATTACH\.SUCCESS/);
assert.match(nativeText, /FRIDA\.HOOK\.SCRIPT_READY/);
assert.match(nativeText, /NSError \*\(\^failure\)\(NSInteger, NSString \*\)/,
  'cleanup block returns NSError instead of capturing NSError **');
assert.match(nativeText, /FRIDA\.SPAWN\.RESUMED/);
const recoveryInitializerAt = source.indexOf('function initializeTargetPickRecovery()');
const resetAt = source.indexOf('resetTargetSessionPickState()',recoveryInitializerAt);
const readyAt = source.indexOf("STATE.pickRecoveryStatus = 'ready'",resetAt);
assert.ok(recoveryInitializerAt >= 0 && resetAt > recoveryInitializerAt && readyAt > resetAt,
  'post-Spawn Agent must clear prior-session ID state before any PICK operation');
assert.doesNotMatch(source.slice(recoveryInitializerAt,readyAt),/restorePickReservations\(\)|restorePickRequestLedger\(\)/);
assert.deepEqual(bundle, agent, 'embedded and source agents must be byte-for-byte identical');
assert.match(source, /AUTOPICK_AGENT_VERSION\s*=\s*'6\.6\.12'/);
assert.match(plist, /<key>CFBundleShortVersionString<\/key>\s*<string>6\.6\.12<\/string>/);
assert.match(plist, /<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
assert.match(source, /MEM_BUFFER_TOTAL_MAX_CODE_UNITS/);
assert.match(source, /bufferLooksComplete/);
assert.match(source, /function finishPickBatch\(batchId, timedOut\)/, 'concurrent batch summaries are keyed by explicit batchId');
assert.match(source, /function takePickMeta\(task\)/, 'pick responses are correlated by their request metadata');
assert.doesNotMatch(source, /'simulate_cluster'/);
assert.doesNotMatch(source, /cluster_simulation_result/);
assert.match(source, /'manual_pick'/);
assert.match(source, /'refresh_now'/);
const prefs = fs.readFileSync(path.join(root, 'Sources', 'APFPrefs.m'), 'utf8');
const logManager = fs.readFileSync(path.join(root, 'Sources', 'APFLogManager.m'), 'utf8');
assert.match(prefs, /_activeMode = @"single"/);
assert.match(logManager, /kAPFLogMaxPersistedEvents\s*=\s*1000/);
const project = fs.readFileSync(path.join(root, 'project.yml'), 'utf8');
assert.match(project, /MARKETING_VERSION: "6\.6\.12"/);
assert.match(project, /CURRENT_PROJECT_VERSION: "162"/);
for (const file of ['Sources/TestViewController.m', 'Sources/APFMenu.m']) {
  const ui = fs.readFileSync(path.join(root, file), 'utf8');
  assert.ok(file.endsWith('TestViewController.m') ? ui.includes('self.title = @\"Đơn hàng\"') : ui.includes('Tiện ích AutoPick Pro'), file + ' must use the current Build 152 app/utility label');
  assert.ok(!ui.includes('AutoPick Pro v6.6.6'), file + ' must not show old v6.6.6 title');
}
console.log('PASS rebase-integrity: iOS 14–25 Resume-before-script Foody connection lifecycle, v6.6.12 agent parity and metadata');
