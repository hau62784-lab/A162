'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const sample = JSON.parse(fs.readFileSync('tests/fixtures/foody-sample-v6611.json', 'utf8'));
const agent = fs.readFileSync('frida-agent.js', 'utf8');
const ui = fs.readFileSync('Sources/TestViewController.m', 'utf8');
const tabs = fs.readFileSync('Sources/APFMainTabController.m', 'utf8');
const plist = fs.readFileSync('Sources/Info.plist', 'utf8');
const project = fs.readFileSync('project.yml', 'utf8');
const menu = fs.readFileSync('Sources/APFMenu.m', 'utf8');
const workflow = fs.readFileSync('.github/workflows/build.yml', 'utf8');
const bundle = fs.readFileSync('Sources/frida-agent-bundle.js');
const sourceAgent = fs.readFileSync('frida-agent.js');

const snapshotStart = agent.indexOf('function emitModeOrderSnapshot(orders) {');
const snapshotEnd = agent.indexOf('\nfunction manualPickFromLatest(message) {', snapshotStart);
assert.ok(snapshotStart >= 0 && snapshotEnd > snapshotStart, 'all-order snapshot emitter exists');
const snapshotFn = agent.slice(snapshotStart, snapshotEnd);
assert.match(snapshotFn, /for\(var i=0;i<orders\.length;i\+\+\)/, 'iterate every top-level Foody row');
assert.match(snapshotFn, /items\.push\(summary\)/, 'do not silently drop rows from the dashboard feed');
assert.doesNotMatch(snapshotFn, /items\s*=\s*items\.slice\(0,\s*30\)/, 'no 30-order truncation');
assert.doesNotMatch(snapshotFn, /checkOrder\(o,\s*'common'\)/, 'filter failures remain visible');
assert.doesNotMatch(snapshotFn, /mode===\s*'single'.*continue|mode===\s*'server'.*continue/, 'mode must not filter list visibility');
assert.match(snapshotFn, /duplicateConflict/);
const summaryStart = agent.indexOf('function smartOrderSummary(parent,mode,duplicateIds,reservationIndex) {');
const summaryEnd = agent.indexOf('\nfunction emitModeOrderSnapshot(orders) {', summaryStart);
const summaryFn = agent.slice(summaryStart, summaryEnd);
assert.match(summaryFn, /filterPassed/);
assert.match(summaryFn, /safetyReasons/);
assert.match(agent, /finally\s*\{\s*if\(publishOrders\)try\s*\{ emitModeOrderSnapshot\(publishOrders\);/, 'all-order feed publishes after decision, including early returns');

assert.match(ui, /Tất cả đơn hàng/, 'main screen is an all-orders view');
assert.doesNotMatch(ui, /Đơn khả dụng \/ đề xuất/, 'obsolete candidate-only list title removed');
assert.doesNotMatch(ui, /@selector\(clusterUnitSelectionTapped:/, 'Cluster no longer exposes selection on order cards');
assert.match(ui, /selectedIDsMatchClusterRecommendation:/, 'Cluster selections are checked against live recommendations');
assert.match(ui, /manualPickOrderIDs:ids mode:mode/, 'Single and Server use the active mode for PICK');
assert.match(ui, /manualPickOrderIDs:ids mode:@"cluster"/, 'Cluster uses Batch dispatch mode');
assert.match(ui, /Chùm server · chuyển sang Server/);
assert.match(ui, /Đơn lẻ · chế độ Server chỉ nhận chùm/);

assert.match(plist, /<key>CFBundleShortVersionString<\/key>\s*<string>6\.6\.12<\/string>/);
assert.match(plist, /<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
assert.match(project, /MARKETING_VERSION: "6\.6\.12"/);
assert.match(project, /CURRENT_PROJECT_VERSION: "162"/);
assert.doesNotMatch(ui, /AutoPick Pro v6\.6\.12/, "home title does not repeat version information");
assert.match(tabs, /title:@"Đơn hàng"/, 'home tab title is concise and consistent');
assert.match(tabs, /APFSettingsVersionFooter/, 'version label is at the bottom of Settings');
assert.match(tabs, /objectForInfoDictionaryKey:@"CFBundleVersion"/, 'version footer reads bundle identity rather than hard-coded build');
assert.match(menu, /Tiện ích AutoPick Pro/, 'utility sheet uses the redesigned label');
assert.match(workflow, /AutoPick-Pro-v6\.6\.12-build162\.ipa/);
assert.match(workflow, /node --test --test-concurrency=1 tests\/\*\.test\.js/, 'CI runs the complete JavaScript regression suite');
assert.doesNotMatch(workflow, /AutoPick-Pro-v6\.6\.10/);
assert.match(agent, /AUTOPICK_AGENT_VERSION\s*=\s*'6\.6\.12'/);
assert.deepEqual(bundle, sourceAgent, 'source and embedded agents are byte-identical');

// Replay the actual snapshot emitter with thresholds that reject most orders:
// display visibility must still contain every top-level Foody order.
const events = [];
const context = {
  send: message => events.push(message), recv: () => {},
  setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 2, clearInterval: () => {},
  Date, JSON, Math, String, Object, Array, Number, RegExp, Error, parseInt, isFinite, isNaN
};
vm.createContext(context);
vm.runInContext(sourceAgent.toString('utf8'), context, { filename: 'frida-agent.js' });
context.CONFIG.commonFilter = { minPrice: 999999999, maxPrice: 0, minDistance: 0, maxDistance: 50000,
  minCOD: 0, maxCOD: 0, preferredCategories: [6], preferredDistricts: [], districtFilterMode: 0 };
context.CONFIG.activeMode = 'single';
context.STATE.lastOrderUISnapshot = '';
context.emitModeOrderSnapshot(sample.data.orders);
let snapshot = events.find(event => event && event.type === 'order_snapshot');
assert.ok(snapshot, 'Single emits an order snapshot');
const uniqueIDs = new Set(sample.data.orders.flatMap(p=>p.delivery_orders||[]).map(d=>Number(d.delivery_order_id)).filter(id=>Number.isSafeInteger(id)&&id>0));
assert.equal(snapshot.items.length, uniqueIDs.size, 'all unique delivery IDs remain visible even outside filter');
assert.ok(snapshot.items.some(item => item.type === 'single'));
assert.ok(snapshot.items.some(item => item.fromServerGroup === true), 'server members remain visible in Single mode');
assert.ok(snapshot.items.some(item => item.filterPassed === false), 'filter status is metadata, not a visibility gate');
for(const id of [1067609633,1067608428]) {
  const copies=snapshot.items.filter(item=>item.orderId===id);
  assert.equal(copies.length,1);assert.equal(copies[0].fromServerGroup,true);assert.equal(copies[0].duplicateConflict,false);
}
events.length = 0;
context.CONFIG.activeMode = 'cluster';
context.STATE.lastOrderUISnapshot = '';
context.emitModeOrderSnapshot(sample.data.orders);
snapshot = events.find(event => event && event.type === 'order_snapshot');
assert.equal(snapshot.items.length, sample.data.orders.length, 'Cluster also emits all raw rows in the main feed');
// Global dispatch OFF must not hide the order feed from the UI.
events.length = 0;
context.CONFIG.activeMode = 'single';
context.CONFIG.enabled = false;
context.STATE.stopped = false;
context.STATE.lastOrderUISnapshot = '';
context.processOrderList({ code: 0, data: { orders: sample.data.orders } }, null);
snapshot = events.find(event => event && event.type === 'order_snapshot');
assert.ok(snapshot, 'all-orders feed still updates when global auto dispatch is disabled');
assert.equal(snapshot.items.length, uniqueIDs.size);
events.length = 0;
context.CONFIG.activeMode = 'cluster';
context.STATE.lastOrderUISnapshot = '';
context.STATE.stopped = true;
context.processOrderList({ code: 0, data: { orders: sample.data.orders } }, null);
snapshot = events.find(event => event && event.type === 'order_snapshot');
assert.ok(snapshot, 'all-orders feed still updates after global Stop');
assert.ok(events.some(event => event && event.type === 'cluster_recommendations'), 'Cluster recommendations remain display-only while stopped');
assert.equal(snapshot.items.length, sample.data.orders.length);
console.log('PASS all-orders-main-list: all rows, mode dispatch, Cluster selection, stopped-feed refresh, app version 6.6.12 build 128');
