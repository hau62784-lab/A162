'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const native = fs.readFileSync('Sources/FridaController.m', 'utf8');
const header = fs.readFileSync('Sources/FridaController.h', 'utf8');
const dashboard = fs.readFileSync('Sources/TestViewController.m', 'utf8');
const agent = fs.readFileSync('frida-agent.js', 'utf8');
const bundle = fs.readFileSync('Sources/frida-agent-bundle.js', 'utf8');
const plist = fs.readFileSync('Sources/Info.plist', 'utf8');
const project = fs.readFileSync('project.yml', 'utf8');
const workflow = fs.readFileSync('.github/workflows/build.yml', 'utf8');

assert.match(header, /- \(BOOL\)spawnAndAttach:\(NSError \*\*\)error;/,
  'public controller API must retain Build92 Spawn/Attach entry point');
assert.match(native, /static const char \*kFoodyBundleID = "vn\.foody\.nowpartner";/);
assert.match(native, /frida_application_query_options_new\(\)/);
assert.match(native, /frida_application_query_options_select_identifier\(applicationQuery, kFoodyBundleID\)/);
assert.match(native, /frida_device_enumerate_applications_sync\(dev, applicationQuery, NULL, &ge\)/,
  'running Foody is discovered from Frida application metadata, not loose process-name matching');
assert.match(native, /frida_application_get_identifier\(application\)/);
assert.match(native, /g_strcmp0\(identifier, kFoodyBundleID\) == 0/);
assert.match(native, /frida_application_get_pid\(application\)/);
assert.doesNotMatch(native, /containsString:@"Foody"|containsString:@"FoodDriver"|containsString:@"nowpartner"/,
  'a helper process with a similar name must not make the dashboard claim Foody is open');
assert.match(native, /static NSString \*const kFridaCoreVersion = @"16\.7\.19";/,
  'native lifecycle diagnostics must state the pinned Frida Core version');
assert.match(native, /operatingSystemVersion\.majorVersion/);
assert.match(native, /resumeBeforeAttach\s*=\s*\(iosMajor\s*>=\s*26\)/,
  'iOS 26+ must use Resume-before-Attach to avoid suspended CoreFoundation initialization');
assert.match(native, /if \(pid > 0\) \{[\s\S]*?\} else \{[\s\S]*?frida_device_spawn_sync\(dev, kFoodyBundleID/,
  'already-running Foody must Attach; absent Foody must Spawn');
const spawnAt = native.indexOf('frida_device_spawn_sync(dev, kFoodyBundleID');
const resumeFirstAt = native.indexOf('frida_device_resume_sync(dev, pid', spawnAt);
const resumeFirstMarkerAt = native.indexOf('FRIDA.SPAWN.RESUMED_BEFORE_ATTACH', resumeFirstAt);
const attachAt = native.indexOf('frida_device_attach_sync(dev, pid', spawnAt);
assert.ok(spawnAt >= 0 && resumeFirstAt > spawnAt && resumeFirstMarkerAt > resumeFirstAt && attachAt > resumeFirstMarkerAt,
  'iOS 26+ Spawn must Resume before attaching to the target');
assert.match(native, /frida_session_create_script_sync\(newSession/);
assert.match(native, /frida_script_load_sync\(newScript/);
assert.doesNotMatch(native, /needsResumeAfterLoad/);
assert.match(native, /if \(didSpawn && needsResumeAfterAttach\) \{[\s\S]*?frida_device_resume_sync\(dev, pid, NULL, &resumeError\)[\s\S]*?FRIDA\.SPAWN\.RESUMED_BEFORE_SCRIPT[\s\S]*?\}\s*NSString \*js = \[self jsSource\];/,
  'older iOS must Resume after Attach and before creating/loading the agent script');
assert.match(native, /FRIDA\.SPAWN\.CLEANUP_RESUME_FAILED/);
assert.match(native, /FRIDA\.SPAWN\.SUCCESS/);
assert.doesNotMatch(native, /attachToRunningFoody/);

assert.match(dashboard, /\[self\.attachBtn setTitle:@"＋ SPAWN" forState:UIControlStateNormal\]/);
assert.match(dashboard, /\[self\.attachBtn setTitle:@"↗ ATTACH" forState:UIControlStateNormal\]/);
assert.match(dashboard, /spawnAndAttach:&e/);

const recoveryInitializer = agent.indexOf('function initializeTargetPickRecovery()');
const resetAt = agent.indexOf('resetTargetSessionPickState()',recoveryInitializer);
const readyAt = agent.indexOf("STATE.pickRecoveryStatus = 'ready'",resetAt);
assert.ok(recoveryInitializer >= 0 && resetAt > recoveryInitializer && readyAt > resetAt,
  'new session must clear previous ID state before marking Agent ready');
assert.doesNotMatch(agent.slice(recoveryInitializer,readyAt),/restorePickReservations\(\)|restorePickRequestLedger\(\)/);
assert.deepEqual(bundle, agent, 'embedded Frida bundle must exactly match source');
assert.match(agent, /AUTOPICK_AGENT_BUILD\s*=\s*162/);
assert.match(plist, /<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
assert.match(project, /CURRENT_PROJECT_VERSION: "162"/);

assert.match(workflow, /FRIDA_VER: "16\.7\.19"/,
  'pin Frida Core to 16.7.19 to match the frida-server on the device');
assert.doesNotMatch(workflow, /16\.6\.6|16\.5\.9/,
  'do not silently fall forward/back to a different Frida version');
assert.match(workflow, /PINNED_FRIDA_VERSION/,
  'CI verifies the downloaded devkit is the exact pinned version');
assert.match(workflow, /-destination 'generic\/platform=iOS'/);
assert.doesNotMatch(workflow, /(?:^|\s)-arch(?:\s|\\)/m);
console.log('PASS Build118 Spawn compatibility: pinned Frida 16.7.19, iOS 26+ resume-before-attach, iOS 14–25 Resume-before-script, deferred state restore, bundle parity and metadata');
assert.match(native, /FRIDA\.ATTACH\.SUSPENDED_FAILED/, 'Attach-while-suspended failure must fall back to Resume then re-Attach');
