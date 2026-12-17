#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const agent = read('frida-agent.js');
const bundle = fs.readFileSync(path.join(root, 'Sources/frida-agent-bundle.js'));
const native = read('Sources/FridaController.m');
const monitor = read('Sources/APFOperationMonitor.m');
const monitorUI = read('Sources/APFOperationMonitorViewController.m');
const mainTab = read('Sources/APFMainTabController.m');
const menu = read('Sources/APFMenu.m');
const appDelegate = read('Sources/AppDelegate.m');
const project = read('project.yml');
const plist = read('Sources/Info.plist');
const workflow = read('.github/workflows/build.yml');

assert.match(agent, /AUTOPICK_AGENT_BUILD\s*=\s*162/);
assert.match(agent, /uploadId = 'upload-' \+ Date\.now\(\) \+ '-' \+ Math\.floor\(Math\.random\(\)/, 'upload IDs remain unique across agent restarts');
assert.match(agent, /finishPickBatch\(batchId,false\);\s*}\);\s*\} catch\(scheduleError\)/,
  'a per-Batch snapshot must be emitted after all request handoffs even if responses are pending');
assert.doesNotMatch(agent, /if\(batch\.pendingResponses===0\) finishPickBatch\(batchId,false\)/,
  'the initial pending Batch snapshot must not be skipped');
assert.match(native, /recordBatchSummary:payload/);
assert.match(native, /recordBatchSummary:payload/);
assert.match(native, /BOOL batchFinished = \[payload\[@\"pendingResponseCount\"\] integerValue\] == 0/,
  'every progress snapshot is recorded but the user-facing summary is terminal-only');
assert.match(native, /if \(batchFinished\) \[APFMenu showBatchPickSummary:payload\]/,
  'partial Batch responses must not generate repeated success notifications');
assert.match(native, /order_data_upload_status/);
assert.match(monitor, /revision <= oldRevision/,
  'older/out-of-order Batch snapshots must not overwrite newer state');
assert.match(monitor, /preservedUnknown/, 'a stale pending snapshot cannot downgrade a recovered UNKNOWN');
assert.match(monitor, /existingUpload.*createdAt/s, 'upload status updates are correlated by uploadId instead of duplicated');
assert.match(monitor, /isEqualToString:uploadID/, 'upload ID correlation uses the full ID string');
assert.match(monitor, /markBatchesInterruptedOnLaunch/);
assert.match(monitor, /SUBMITTED/);
assert.match(monitor, /recoveredUnknown/);
assert.match(monitor, /INTERRUPTED/);
assert.match(monitor, /for \(NSUInteger i = 0; i < uploads.count; i\+\+\)/, 'every in-flight upload is marked interrupted after restart');
assert.match(monitor, /kAPFMonitorBatchLimit = 100/);
assert.match(monitor, /kAPFMonitorUploadLimit = 50/);
assert.match(monitor, /never retry|không tự gửi lại/i);
assert.match(menu, /recoverUnknownRecordsFromInterruptedBatches/);
assert.match(menu, /unknownPickHistory/);
assert.match(menu, /APFUnknownPickLedgerDidChangeNotification/);
assert.doesNotMatch(mainTab, /Batch Monitor & lịch sử vận hành|Đối soát PICK UNKNOWN/,
  'Monitor and reconciliation navigation no longer lives inside Settings');
assert.match(monitorUI, /self\.title = @"Giám sát"/);
assert.match(monitorUI, /clearHistoryTapped/);
assert.match(monitorUI, /openUnknownReconciliation/);
assert.match(monitorUI, /PICK · UNKNOWN/);
assert.match(monitorUI, /UPLOAD ·/);
assert.match(monitorUI, /title.*UNKNOWN/s);
assert.match(monitor, /successRatePercent/);
assert.match(monitor, /averageBatchDurationMs/);
assert.match(monitorUI, /HOẠT ĐỘNG GẦN ĐÂY/);
assert.match(appDelegate, /resetSessionPickState/);
assert.match(project, /Sources\/APFOperationMonitor\.m/);
assert.match(project, /Sources\/APFOperationMonitorViewController\.m/);
assert.match(project, /CURRENT_PROJECT_VERSION: "162"/);
assert.match(plist, /<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
assert.match(workflow, /AutoPick-Pro-v6\.6\.12-build162\.ipa/);
assert.match(workflow, /AutoPick-Pro-v6\.6\.12-build162-source\.zip/);
assert.match(workflow, /APFOperationMonitor APFOperationMonitorViewController/);
assert.deepEqual(bundle, Buffer.from(agent), 'embedded Frida source stays byte-for-byte identical');

// Execute the actual Batch sender with a deterministic in-memory Objective-C/network stub.
const events = [];
const timers = new Map();
let nextTimer = 0;
function nsString(value) {
  const text = String(value);
  return { toString: () => text, dataUsingEncoding_: () => ({ text, length: () => ({ valueOf: () => Buffer.byteLength(text) }) }) };
}
function makeRequest() {
  return {
    headers: {}, body: null,
    mutableCopy() { return makeRequest(); },
    setURL_() {}, setHTTPMethod_() {}, setTimeoutInterval_() {}, setHTTPBody_(value) { this.body = value; },
    setValue_forHTTPHeaderField_(value, key) { this.headers[String(key)] = String(value); }
  };
}
const context = {
  send: event => events.push(event), recv: () => {},
  setTimeout: (fn, ms) => { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
  clearTimeout: id => timers.delete(id), setInterval: () => ++nextTimer, clearInterval: () => {},
  Date, JSON, Math, String, Object, Array, Number, RegExp, Error, parseInt, isFinite, isNaN
};
vm.createContext(context);
vm.runInContext(agent, context, { filename: 'frida-agent.js' });
context.STATE.pickRecoveryStatus = 'ready'; // Exercise Batch monitor after startup migration has succeeded.
context.ObjC = {
  mainQueue: {}, schedule: (_queue, fn) => fn(),
  classes: { NSString: { stringWithString_: nsString }, NSURL: { URLWithString_: nsString } }
};
context.refreshRequestHeaders = () => {};
context.globalBlocks = { empty: {} };
context.getPickRequestTemplate = () => ({ mutableCopy: () => makeRequest() });
context.STATE.networkingObj = { sendRequest_responseType_incrementalUpdates_responseSender_: () => {} };
context.CONFIG.stopAfterPick = false;
assert.equal(context.sendPickBatch([97001, 97002], 20000, 'Build 105 checkpoint', null,
  { mode: 'server', mechanism: 'Batch', source: 'build105-test' }), true);
const initial = events.find(event => event && event.type === 'pick_batch_summary');
assert.ok(initial, 'an initial summary is emitted before any server response');
assert.equal(initial.pendingResponseCount, 2);
assert.deepEqual(Array.from(initial.items, item => item.status), ['SUBMITTED', 'SUBMITTED']);
assert.equal(initial.unknownCount, 0, 'pending requests are not mislabeled UNKNOWN');
const initialSummaryLog = events.find(event => event && event.type === 'logs' && (event.lines || []).some(line => line.includes('PICK.BATCH.SUMMARY')));
assert.ok(initialSummaryLog, 'the initial checkpoint is traceable in diagnostics');
assert.match(initialSummaryLog.lines.join(' '), /\"level\":\"INFO\"/, 'pending Batch snapshots are not mislabeled as successful');

// Missing upload token is observable, while neither token nor JSON body is sent to the native monitor.
// An active Batch pick operation pauses background uploads until the operation releases.
context.CONFIG.orderDataUploadEnabled = true;
context.CONFIG.orderDataUploadToken = '';
context.STATE.pendingOrderDataUpload = { raw: '{"private":"payload"}', orderCount: 3, capturedAt: Date.now() };
context.drainOrderDataUpload();
assert.equal(events.filter(event => event && event.type === 'order_data_upload_status').length, 0, 'upload waits while a pick operation is active');
assert.ok(context.STATE.pendingOrderDataUpload, 'deferred upload data is retained');
assert.ok(context.STATE.backgroundResumeTimer, 'background resume timer is scheduled');
context.STATE.pickOperationLock = null;
context.STATE.activeApiTestToken = null;
context.STATE.pendingPickResponses = 0;
context.STATE.pendingPickMeta = [];
context.STATE.resolvingPickMeta = [];
context.STATE.unknownPickMeta = [];
context.STATE.pickBatches = {};
context.STATE.activePickBatch = null;
context.STATE.pickBatchOrder = [];
context.STATE.isBusy = false;
const resumeTimer = context.STATE.backgroundResumeTimer;
assert.equal(typeof resumeTimer, 'number');
timers.get(resumeTimer).fn();
const skipped = events.filter(event => event && event.type === 'order_data_upload_status').at(-1);
assert.equal(skipped.status, 'SKIPPED');
assert.equal(skipped.reason, 'missing_token');
assert.equal(skipped.orderCount, 3);
assert.equal(JSON.stringify(skipped).includes('private'), false);
assert.equal(Object.prototype.hasOwnProperty.call(skipped, 'token'), false, 'upload secret is never included in status events');

// Exercise a successful JSON upload lifecycle. The upload ID is shared by STARTED and SUCCESS,
// while the native-facing status events never carry the token or the raw JSON body.
let uploadCompletion = null;
let uploadRequest = null;
context.ObjC = {
  available: true,
  Block: function(config) { return config; },
  classes: {
    NSString: { stringWithString_: nsString },
    NSURL: { URLWithString_: value => value },
    NSMutableURLRequest: { alloc: () => ({ initWithURL_: () => {
      uploadRequest = {
        headers: {}, setHTTPMethod_() {}, setTimeoutInterval_() {}, setHTTPBody_(body) { this.body = body; },
        setValue_forHTTPHeaderField_(value, key) { this.headers[String(key)] = String(value); }, setHTTPShouldHandleCookies_() {}
      };
      return uploadRequest;
    } }) },
    NSURLSession: { sharedSession: () => ({ dataTaskWithRequest_completionHandler_: (_request, completion) => {
      uploadCompletion = completion;
      return { resume() {} };
    } }) }
  }
};
context.CONFIG.orderDataUploadEnabled = true;
context.CONFIG.orderDataUploadToken = 'private-upload-token';
context.STATE.pendingOrderDataUpload = { raw: '{"private":"payload"}', orderCount: 2, capturedAt: Date.now() };
context.drainOrderDataUpload();
const started = events.filter(event => event && event.type === 'order_data_upload_status').at(-1);
assert.equal(started.status, 'STARTED');
assert.match(String(started.uploadId), /^upload-\d+-\d+-\d+$/);
assert.equal(uploadRequest.headers['X-AutoPick-Token'], 'private-upload-token', 'token remains only on the outbound request header');
assert.ok(uploadCompletion, 'upload completion handler is registered');
uploadCompletion.implementation(null, { statusCode: () => ({ valueOf: () => 204 }) }, null);
const completed = events.filter(event => event && event.type === 'order_data_upload_status').at(-1);
assert.equal(completed.status, 'SUCCESS');
assert.equal(completed.uploadId, started.uploadId, 'STARTED and final status are correlated to one upload');
const uploadStatusPayloads = events.filter(event => event && event.type === 'order_data_upload_status');
assert.equal(JSON.stringify(uploadStatusPayloads).includes('private-upload-token'), false);
assert.equal(JSON.stringify(uploadStatusPayloads).includes('payload'), false);

console.log('PASS Build 108 inherited monitor: Batch checkpoint before responses, no false UNKNOWN, restart monitor wiring, unique/correlated upload lifecycle and upload data privacy');
