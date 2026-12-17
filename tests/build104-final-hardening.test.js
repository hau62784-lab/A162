#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const agentSource = read('frida-agent.js');
const prefs = read('Sources/APFPrefs.m');
const monitor = read('Sources/APFOperationMonitor.m');
const monitorUI = read('Sources/APFOperationMonitorViewController.m');
const clusterUI = read('Sources/TestViewController.m');
const workflow = read('.github/workflows/build.yml');
const project = read('project.yml');
const plist = read('Sources/Info.plist');
const bundle = fs.readFileSync(path.join(root, 'Sources/frida-agent-bundle.js'));

function nsString(value) { const text = String(value); return { toString: () => text }; }
function createAgent() {
  const events = [];
  const c = {
    send: value => events.push(value), recv: () => {},
    setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 2, clearInterval: () => {},
    Date, JSON, Math, String, Object, Array, Number, RegExp, Error, parseInt, isFinite, isNaN
  };
  vm.createContext(c);
  vm.runInContext(agentSource, c, { filename: 'frida-agent.js' });
  c.ObjC = {
    selector: name => name,
    classes: {
      NSString: {
        stringWithString_: nsString,
        alloc: () => ({ initWithData_encoding_: data => nsString(data && data.text || '') })
      }
    }
  };
  return { c, events };
}
function taskFor(header, body) {
  const request = {
    valueForHTTPHeaderField_: () => header ? nsString(header) : null,
    HTTPBody: () => body ? { text: JSON.stringify(body) } : null
  };
  return { respondsToSelector_: () => true, currentRequest: () => request, originalRequest: () => request };
}

// Explicit but mismatched identifiers must not be assigned to the only other in-flight request.
{
  const { c } = createAgent();
  c.STATE.pendingPickMeta = [{ requestId: 'APR-CORRECT', orderId: 74001, createdAt: Date.now(), status: 'SUBMITTED' }];
  c.STATE.pendingPickResponses = 1;
  function boundTask(id) {
    const task = taskFor('', null);
    task.handle = { toString: () => 'mock-native-task-' + id };
    c.STATE.pickWireTaskBindings[c.pickTaskKey(task)] = { requestId:id,signature:'pick:74001',createdAt:Date.now(),consumed:false };
    return task;
  }
  const result = c.takePickMeta(boundTask('APR-WRONG'));
  assert.equal(result.unmapped, true);
  assert.equal(c.STATE.pendingPickMeta.length, 1);
  assert.equal(c.STATE.pendingPickResponses, 1);
  const wrongOrder = c.takePickMeta(taskFor('', { delivery_order_id: 74002 }));
  assert.equal(wrongOrder.unmapped, true);
  assert.equal(c.STATE.pendingPickMeta.length, 1);
  assert.equal(c.STATE.pendingPickResponses, 1);
  const exact = c.takePickMeta(boundTask('APR-CORRECT'));
  assert.equal(exact.requestId, 'APR-CORRECT');
  assert.ok(exact.responseDurationMs >= 0);
  assert.equal(c.STATE.pendingPickMeta.length, 0);
}

// A verified not-picked resolution cannot free a delivery ID that another UNKNOWN request still owns.
{
  const { c, events } = createAgent();
  c.STATE.pendingPickMeta = [
    { requestId: 'REQ-A', batchId: 'BATCH-A', orderId: 75001, reservationOrderIds: [75001], status: 'UNKNOWN' },
    { requestId: 'REQ-B', batchId: 'BATCH-B', orderId: 75001, reservationOrderIds: [75001], status: 'UNKNOWN' }
  ];
  c.STATE.unknownPickMeta = [];
  c.STATE.pendingPickResponses = 2;
  c.STATE.pickedIds['75001'] = 'sent';
  const rejected = c.reconcileUnknownReservations({
    resolution: 'confirmed_not_picked', orderIds: [75001], requestId: 'REQ-A', batchId: 'BATCH-A'
  });
  assert.equal(rejected, false);
  assert.equal(c.STATE.pickedIds['75001'], 'sent');
  assert.equal(c.STATE.pendingPickMeta.length, 2);
  assert.ok(events.some(e => e.type === 'unknown_reconciliation_rejected' && /request UNKNOWN/.test(e.reason)));
  c.STATE.pendingPickMeta = c.STATE.pendingPickMeta.filter(m => m.requestId === 'REQ-A');
  c.STATE.pendingPickResponses = 1;
  const accepted = c.reconcileUnknownReservations({
    resolution: 'confirmed_not_picked', orderIds: [75001], requestId: 'REQ-A', batchId: 'BATCH-A'
  });
  assert.equal(accepted, true);
  assert.equal(c.STATE.pickedIds['75001'], undefined);
  assert.equal(c.STATE.pendingPickMeta.length, 0);
}

// Foody-provided ETA milestones are exposed as source signals, not fabricated road/traffic predictions.
{
  const { c } = createAgent();
  c.CONFIG.commonFilter = { minPrice: 0, maxPrice: 0, minDistance: 0, maxDistance: 50000,
    minCOD: 0, maxCOD: 0, preferredCategories: [6], preferredDistricts: [], districtFilterMode: 0 };
  c.CONFIG.smartClusterMaxOrders = 5;
  const start = { latitude: 10.875, longitude: 106.757 };
  const end = { latitude: 10.785, longitude: 106.699 };
  const make = (id, pickupETA, dropETA) => ({
    total_earnings_amount: 60000, delivery_distance: 5000, pre_group_code: null, order_status: 100,
    delivery_orders: [{ delivery_order_id: id, ref_order_category: 6, order_status: 100, driver_id: 0,
      shipping_fee: 60000, delivery_distance: 5000,
      pickup_address_info: { ...start, address: 'Quận A' }, dropoff_address_info: { ...end, address: 'Quận B' },
      estimated_pickup_time: pickupETA, estimated_dropoff_time: dropETA }], orders: [{ cod_amount: 0 }]
  });
  const orders = [make(75101, 1794277500, 1794281000), make(75102, 1794277800, 1794281600)];
  const recommendations = c.buildSmartOrderRecommendations(orders);
  assert.ok(recommendations.length > 0);
  assert.equal(recommendations[0].etaSource, 'foody_estimated_times');
  assert.equal(recommendations[0].etaPickupCount, 2);
  assert.equal(recommendations[0].etaDropoffCount, 2);
  assert.equal(recommendations[0].etaCoveragePercent, 100);
  assert.ok(c.SMART_CLUSTER_DIAGNOSTICS.computeMs >= 0);
  const withoutETA = [make(75103, 0, 0), make(75104, 0, 0)];
  const noEtaRecs = c.buildSmartOrderRecommendations(withoutETA);
  if (noEtaRecs.length) {
    assert.equal(noEtaRecs[0].etaSource, 'unavailable');
    assert.equal(noEtaRecs[0].etaSignalCount, 0);
  }
}

// Definitive response latency is retained; UNKNOWN/pending is not included in samples.
{
  const { c } = createAgent();
  const batch = {
    batchId: 'BATCH-METRIC', total: 3, label: 'Metric test', price: 100000,
    items: [
      { orderId: 76101, requestId: 'R1', status: 'SUCCESS', responseDurationMs: 400 },
      { orderId: 76102, requestId: 'R2', status: 'FAILED', responseDurationMs: 800 },
      { orderId: 76103, requestId: 'R3', status: 'UNKNOWN', responseDurationMs: 12000 }
    ],
    startedAt: Date.now() - 1000, pendingResponses: 0, summaryRevision: 0, responseDetails: [], failureReasons: []
  };
  c.STATE.pickBatches[batch.batchId] = batch;
  c.STATE.pickBatchOrder.push(batch.batchId);
  c.STATE.pendingPickMeta = [];
  c.finishPickBatch(batch.batchId, false);
  assert.equal(batch.lastSummary.averageResponseMs, 600);
  assert.equal(batch.lastSummary.maxResponseMs, 800);
  assert.equal(batch.lastSummary.responseSampleCount, 2);
  assert.equal(batch.lastSummary.items[2].status, 'UNKNOWN');
}

// Upload token moves to Keychain at rest, but remains only in transient Frida configuration payload.
assert.match(prefs, /Security\/Security\.h/);
assert.match(prefs, /SecItemCopyMatching/);
assert.match(prefs, /SecItemUpdate/);
assert.match(prefs, /kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly/);
assert.match(prefs, /One-time migration: after a successful Keychain write/);
assert.match(prefs, /loadedDictionary = \[NSDictionary dictionaryWithContentsOfFile:path\]/);
assert.match(prefs, /NSDictionary \*dict = \[loadedDictionary isKindOfClass:NSDictionary\.class\] \? loadedDictionary : @\{\}/, 'Keychain token must still load when the preferences plist is not present yet');
const persisted = prefs.slice(prefs.indexOf('- (NSDictionary *)persistedDictionary'), prefs.indexOf('- (void)save'));
assert.doesNotMatch(persisted, /orderDataUploadToken/);
assert.match(prefs, /runtimePreferences\[@"orderDataUploadToken"\]/);
assert.match(monitor, /APFMonitorSafeText/);
assert.ok(monitor.includes('(?:bearer\\\\s+)?'), 'Authorization bearer credentials must be redacted together with the token');
assert.ok(monitor.includes('https?://[^\\\\s]+'), 'Monitor persistence must redact URLs');
assert.match(monitor, /- \(void\)recordPickResponseLatency:\(NSDictionary \*\)sample/);
assert.match(monitor, /kAPFPickLatencyStoreKey/);
assert.match(monitor, /pickLatencyHistory/);
assert.match(monitor, /kAPFMonitorPickLatencyLimit = 300/);
assert.match(monitor, /requestId.*isEqualToString/s, 'latency samples are deduplicated by request ID');
assert.match(monitor, /success \+= orderCount/);
assert.match(monitor, /failed \+= orderCount/);
assert.match(monitor, /individualPicks/);
assert.match(monitor, /averagePickResponseMs/);
assert.match(monitor, /responseDurationMs/);
assert.match(monitorUI, /HOẠT ĐỘNG GẦN ĐÂY/);
assert.match(monitorUI, /PICK · %\@/);
assert.match(monitorUI, /BATCH ·/);
assert.match(monitorUI, /UNKNOWN/);
assert.match(clusterUI, /ETA do Foody cung cấp/);
assert.match(clusterUI, /không phải dự báo giao thông/);
assert.match(workflow, /AutoPick-Pro-v6\.6\.12-build162/);
assert.match(workflow, /APFPrefs/);
assert.match(project, /CURRENT_PROJECT_VERSION: "162"/);
assert.match(plist, /<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
assert.match(agentSource, /AUTOPICK_AGENT_BUILD\s*=\s*162/);
assert.deepEqual(bundle, Buffer.from(agentSource), 'embedded Frida bundle must exactly match the source agent');

console.log('PASS Build 108 final hardening: strict response correlation, UNKNOWN overlap protection, Foody ETA signal coverage, request latency metrics, Keychain token storage, and final metadata');
