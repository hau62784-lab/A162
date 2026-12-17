#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const agent = read('frida-agent.js');
const bundle = read('Sources/frida-agent-bundle.js');
const plist = read('Sources/Info.plist');
const project = read('project.yml');
const workflow = read('.github/workflows/build.yml');
const native = read('Sources/TestViewController.m');
const prefs = read('Sources/APFPrefs.m');
const uiTest = read('tests/build109-ui-reservation-performance.test.js');

// One build identity across app metadata, bundled runtime, dashboard and CI artifact names.
assert.match(agent, /AUTOPICK_AGENT_BUILD\s*=\s*162/);
assert.equal(bundle, agent, 'the embedded runtime must exactly match the source agent');
assert.match(plist, /<key>CFBundleShortVersionString<\/key>\s*<string>6\.6\.12<\/string>/);
assert.match(plist, /<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
assert.match(project, /MARKETING_VERSION: "6\.6\.12"/);
assert.match(project, /CURRENT_PROJECT_VERSION: "162"/);
assert.doesNotMatch(native, /BUILD 162/, "build badge belongs in Settings only");
for (const item of ['AutoPick-Build162.xcresult', 'build162-xcode-diagnostics', 'build162.ipa', 'build162-ipa', 'build162-source.zip'])
  assert.ok(workflow.includes(item), 'CI artifact/build identity includes ' + item);
assert.match(workflow, /grep -Fx "162"/);

// Build 107: only a definitive response, correlated to its exact request, can release a failed reservation.
assert.match(agent, /function releaseDefinitiveFailedPickReservations\(meta\)/);
assert.match(agent, /releaseDefinitiveFailedPickReservations\(meta\);[\s\S]{0,240}if\(batch\)/);
assert.match(agent, /hasOtherOwner\(ids\[n\]\)/);
assert.match(agent, /currentValue === 'confirmed_picked'/);
assert.match(agent, /memSet\('pickedIds', confirmedKey, 'confirmed_picked'\)/);

// Build 108: profit and score use the same combined route distance as the card/filter.
assert.match(agent, /scoreDistance=Math\.max\(0\.05,combinedDistance\),net=cost>0\?totalPrice-scoreDistance\*cost:null/);
assert.match(agent, /routeDistanceKm:Number\(combinedDistance\.toFixed\(3\)\)/);

// Build 109: durable reservation status is present in snapshots and blocks PICK; logs are event-driven.
assert.match(agent, /reservationStatus:reservationStatus,unavailable:unavailable,available:!unavailable&&!hasDuplicate&&!reserved/);
assert.match(agent, /reservationStatus=reservationStates\.indexOf\('UNKNOWN'\)/);
assert.match(uiTest, /UNKNOWN · chưa rõ kết quả/);
assert.doesNotMatch(native, /logReloadTimer/);
assert.match(native, /name:@"LogUpdated"/);
assert.match(native, /name:@"AppBecameActive"/);
const viewDidLoadStart = native.indexOf('- (void)viewDidLoad {');
const viewDidLoadEnd = native.indexOf('- (void)appBecameActive', viewDidLoadStart);
assert.ok(viewDidLoadStart >= 0 && viewDidLoadEnd > viewDidLoadStart, 'viewDidLoad block exists');
assert.doesNotMatch(native.slice(viewDidLoadStart, viewDidLoadEnd), /requestNotificationPermission/,
  'notification permission must not be requested unconditionally during dashboard launch');
assert.match(read('Sources/APFMainTabController.m'), /systemNotify[\s\S]{0,120}requestNotificationPermission/,
  'the user-controlled notification settings flow still requests permission when enabled');

// Preserve existing project defaults and data upload opt-in behavior.
assert.match(prefs, /_serverPickMethod\s*=\s*@"batch"/);
assert.match(prefs, /_orderDataUploadEnabled\s*=\s*NO/);
assert.match(agent, /serverPickMethod:\s*'batch'/);
assert.match(agent, /orderDataUploadEnabled:\s*false/);
assert.match(project, /PRODUCT_BUNDLE_IDENTIFIER: com\.hau1706\.autopickpro/);

// The safety-message branch must not let a Cluster/filter explanation override a hard safety reason.
assert.match(native, /if\(unavailable\|\|duplicate\|\|isReserved\)eligible=NO/);
assert.doesNotMatch(native, /@selector\(clusterUnitSelectionTapped:/, "Cluster rows do not expose the obsolete selection action");
assert.match(native, /if\(!duplicate&&!safety\.length&&clusterMode/);
assert.match(native, /else if\(!duplicate&&!safety\.length&&!\[item\[@"filterPassed"\] boolValue\]\)/);

console.log('PASS historical Build111 feature acceptance against current Build152 source: metadata/CI parity, reservation ownership, Cluster score, order-state safety, event-driven logs, notification opt-in, Batch default and upload-off default');
