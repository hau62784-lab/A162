'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = p => fs.readFileSync(p, 'utf8');

const prefs = read('Sources/APFPrefs.m');
const prefsHeader = read('Sources/APFPrefs.h');
const menu = read('Sources/APFMenu.m');
const mainTab = read('Sources/APFMainTabController.m');
const dashboard = read('Sources/TestViewController.m');
const fridaHeader = read('Sources/FridaController.h');
const frida = read('Sources/FridaController.m');
const agent = read('frida-agent.js');
const bundle = read('Sources/frida-agent-bundle.js');
const project = read('project.yml');
const plist = read('Sources/Info.plist');
const workflow = read('.github/workflows/build.yml');

// Server Batch is the default for fresh installs and is migrated once for old installs.
assert.match(prefs, /_serverPickMethod\s*=\s*@"batch"/);
assert.match(prefs, /build93ServerBatchDefaultApplied/);
assert.match(prefs, /_serverPickMethod\s*=\s*@"batch";/);
assert.match(prefs, /@"serverPickMethod": self\.serverPickMethod \?: @"batch"/);
assert.match(prefs, /@"build93ServerBatchDefaultApplied": @YES/);
assert.match(agent, /serverPickMethod: 'batch'/);
assert.match(agent, /if \(!parsed\.build93ServerBatchDefaultApplied\) \{ parsed\.serverPickMethod = 'batch'/);
assert.match(menu, /BATCH \(mặc định\)/);
assert.match(dashboard, /BATCH mặc định gửi từng ID/);

// Refresh interval may be configured down to 50ms. The single-flight refresh guard remains.
assert.match(prefs, /if \(_refreshIntervalMs < 50\) _refreshIntervalMs = 50/);
assert.match(menu, /Chu kỳ refresh \(50-10000ms\)[\s\S]*?min:50/);
assert.match(mainTab, /if\(\[key isEqualToString:@"refreshIntervalMs"\]\)\{value=p\.refreshIntervalMs;min=50/);
assert.match(agent, /var delay = Math\.max\(50, parseInt\(CONFIG\.refreshIntervalMs/);
assert.match(agent, /function retryAfterMsForTask\(task\)/, 'Build152 honors Retry-After for overloaded refresh');
assert.match(agent, /function nextRefreshBackoff\(code, task\)/, 'Build152 restores adaptive backoff');
assert.match(agent, /var backoffRemaining = \(STATE\.refreshBackoffUntil \|\| 0\) - now/, 'refresh scheduler must honor backoff until timestamp');
assert.match(agent, /if \(active && isRefreshActive\(active\)\)/,
  '50ms polling must still be single-flight and must not overlap refresh requests');

// The per-session cap and fixed pick cooldown are removed from active code and UI.
assert.doesNotMatch(prefsHeader, /maxOrdersPerSession|cooldown/);
assert.doesNotMatch(prefs, /_maxOrdersPerSession|_cooldown|@"maxOrders"|@"cooldown"/);
assert.doesNotMatch(mainTab, /maxOrdersPerSession|cooldown/);
assert.doesNotMatch(menu, /Số đơn tối đa:|Cooldown:/);
assert.doesNotMatch(agent, /CONFIG\.maxOrdersPerSession|CONFIG\.cooldown|STATE\.lastPickTime/);
assert.doesNotMatch(agent, /maxOrdersPerSession:\s*\d+|cooldown:\s*[\d.]+/);
assert.match(agent, /smartClusterMaxOrders: 5/,
  'the Cluster maximum number of delivery orders per combination remains separate from the removed session cap');
assert.match(agent, /if\(!bestOrder\|\|!isModeAutoPickEnabled\(\)\)return/);
assert.match(agent, /function acquirePickOperation\(kind, batchId\)/);
assert.match(agent, /function isPickOperationBusy\(\)/);
assert.match(agent, /One global PICK operation at a time/);
assert.match(agent, /if\(isPickOperationBusy\(\)\)\{sendEvent\('manual_pick_rejected'/);
assert.doesNotMatch(agent, /X-AutoPick-Request-ID|addRequestCorrelationHeader/);
assert.match(agent, /function rememberOutgoingPickRequest\(req, meta(?:, knownBody)?\)/);
assert.match(agent, /pickBatches/);
assert.match(agent, /requestId: options\.requestId \|\| nextPickRequestId\(\)/);
assert.match(agent, /function hasTrackedPickForOrder/);
assert.match(agent, /function getPickBatch\(batchId\)/);
assert.match(agent, /var operationId = acquirePickOperation\('single'/);
assert.match(agent, /var operationId = acquirePickOperation\('batch'/);
assert.match(agent, /var operationId = acquirePickOperation\('mpick'/);
assert.match(agent, /var batch = getPickBatch\(batchId\);[\s\S]{0,80}if \(!batch/);
assert.match(agent, /reservationOrderIds/);
assert.match(agent, /Never fall back to the latest\/legacy Batch alias/);
assert.match(agent, /No anonymous SPLIT_ALL response attribution/);

// MPICK success increments the statistic by the delivery-order count carried in request metadata.
assert.match(agent, /orderCount: parseInt\(options\.orderCount \|\| 0, 10\) > 0/);
assert.match(agent, /server_group_auto_mpick[\s\S]{0,180}orderCount:pickIds\.length/);
assert.match(agent, /server_manual_mpick[\s\S]{0,180}orderCount:ids\.length/);
assert.match(agent, /STATE\.pickedCount \+= Math\.max\(1,parseInt\(meta\.orderCount/);

// Dynamic JS reload / remote JS fetch are removed; only the packaged bundle is accepted.
assert.doesNotMatch(fridaHeader, /reloadJSFromRemote|setJSRemoteURL/);
assert.doesNotMatch(fridaHeader, /jsRemoteURL|fetchRemoteJS/);
assert.doesNotMatch(frida, /fetchRemoteJS|reloadJSFromRemote|js_remote_url|jsCachePath|frida-agent-cache/);
assert.match(frida, /pathForResource:@"frida-agent-bundle" ofType:@"js"/);
assert.match(frida, /không tải JS từ server làm dự phòng/i);
assert.doesNotMatch(menu, /Reload JS từ server|setReloadJSCallback/);
assert.doesNotMatch(dashboard, /reloadJSFromRemote|setReloadJSCallback/);

assert.match(project, /CURRENT_PROJECT_VERSION: "162"/);
assert.match(plist, /<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
assert.match(workflow, /build162-ipa/);
assert.equal(bundle, agent, 'source and embedded agent must remain byte-identical');

console.log('PASS Build 134 configuration: Server Batch default, refresh cadence preserved, global sequential PICK gate, bundled JS only and exact Batch correlation');
