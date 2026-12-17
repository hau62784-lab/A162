'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const agent = fs.readFileSync(path.join(root, 'frida-agent.js'), 'utf8');
const bundle = fs.readFileSync(path.join(root, 'Sources', 'frida-agent-bundle.js'), 'utf8');
const nativeFilter = fs.readFileSync(path.join(root, 'Sources', 'APFFilter.m'), 'utf8');
const nativeUI = fs.readFileSync(path.join(root, 'Sources', 'TestViewController.m'), 'utf8');
const prefs = fs.readFileSync(path.join(root, 'Sources', 'APFPrefs.m'), 'utf8');
const settingsUI = fs.readFileSync(path.join(root, 'Sources', 'APFMainTabController.m'), 'utf8');
const nativePrefs = fs.readFileSync(path.join(root, 'Sources', 'APFPrefs.m'), 'utf8');

assert.equal(bundle, agent, 'embedded Frida agent must match the source agent exactly');
assert.doesNotMatch(agent, /return 'Loại '|Sai danh mục|var cats=Array\.isArray\(common\.preferredCategories\)|var categories = f && Array\.isArray/,
  'runtime must not reject orders by category');
assert.doesNotMatch(nativeFilter, /ref_order_category|preferredCategories/,
  'native filter helper must not reject orders by category');

const events = [];
const context = {
  send: message => events.push(message), recv: handler => { context.receiveMessage = handler; },
  setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 2, clearInterval: () => {},
  Date, JSON, Math, String, Object, Array, Number, RegExp, Error, parseInt, isFinite, isNaN
};
vm.createContext(context);
vm.runInContext(agent, context, { filename: 'frida-agent.js' });

const filter = {
  minPrice: 10000, maxPrice: 0, minDistance: 0, maxDistance: 50000,
  minCOD: 0, maxCOD: 0, preferredCategories: [6], preferredDistricts: [], districtFilterMode: 0
};
context.CONFIG.commonFilter = filter;
context.CONFIG.filterProfiles = { single: filter, serverGroup: filter, cluster: filter };

function makeOrder(id, category, earnings = 11800) {
  const delivery = {
    delivery_order_id: id, shipping_fee: earnings, order_status: 100, driver_id: 0,
    pickup_address_info: { latitude: 10.87, longitude: 106.75, address: 'Dĩ An' },
    dropoff_address_info: { latitude: 10.78, longitude: 106.69, address: 'Thủ Đức' }
  };
  if (category !== undefined) delivery.ref_order_category = category;
  return {
    total_earnings_amount: earnings, delivery_distance: 5000, driver_id: 0, order_status: 100,
    delivery_orders: [delivery], orders: [{ cod_amount: 0 }]
  };
}

for (const mode of ['single', 'server', 'cluster']) {
  for (const category of [0, 1, 6, 99, undefined]) {
    const order = makeOrder(81000 + (category || 0), category);
    assert.equal(context.checkOrder(order, mode), null,
      mode + ' must accept category=' + String(category) + ' when other thresholds pass');
  }
}
assert.equal(context.checkOrder(makeOrder(81100, 0, 9999), 'single'), 'Giá thấp',
  'price threshold remains active after removing category gating');
const clusterMember = makeOrder(81101, 0);
assert.deepEqual(Array.from(context.smartMemberFilterReason(clusterMember, clusterMember.delivery_orders[0], {
  preferredCategories: [6], preferredDistricts: [], districtFilterMode: 0
})), [], 'Cluster member filter must ignore legacy preferredCategories');

// A concrete 11,800đ / 10,000đ case with category 0 must be eligible for automatic Single PICK.
context.CONFIG.activeMode = 'single';
context.CONFIG.enabled = true;
context.CONFIG.singleAutoPick = true;
context.CONFIG.stopAfterPick = false;
context.STATE.stopped = false;
context.STATE.modeSwitchGuard = 0;
context.STATE.pendingPickResponses = 0;
context.STATE.pickedIds = {};
context.STATE.notifiedIds = {};
context.STATE.latestOrders = [];
let autoPickAttempts = 0;
context.sendPickSingle = () => { throw Error('Single auto must use Batch'); };
context.sendPickBatch = () => { autoPickAttempts++; return true; };
context.sendPickGroup = () => true;
context.processOrderList({ code: 0, data: { orders: [makeOrder(81234, 0, 11800)] } });
assert.ok(events.some(event => event && event.type === 'match'),
  '11,800đ order with category 0 must match a 10,000đ minimum');
assert.equal(autoPickAttempts,1,'Single auto must invoke the existing Batch path');
assert.ok(events.some(event => event && event.type === 'order_snapshot'),
  'each parsed feed response must publish an order snapshot');

// The legacy aggregate flag is not an additional hidden switch: the explicit mode
// toggle is the opt-in, while the actual global engine OFF state remains authoritative.
context.CONFIG.autoPick = false;
context.CONFIG.singleAutoPick = true;
context.CONFIG.enabled = true;
context.STATE.stopped = false;
assert.equal(context.isModeAutoPickEnabled(), true,
  'an explicit mode opt-in must work even when the legacy aggregate flag is false');
const attemptsBeforeGlobalOff = autoPickAttempts;
context.CONFIG.enabled = false;
context.STATE.pickedIds = {};
context.processOrderList({ code: 0, data: { orders: [makeOrder(81235, 0, 11800)] } });
assert.equal(autoPickAttempts, attemptsBeforeGlobalOff,
  'global engine OFF must block all automatic PICK sends');
assert.equal(context.isModeAutoPickEnabled(), false,
  'global engine OFF must override a mode-specific ON toggle');

// Build 130 defaults and one-time migration must fail closed on existing installations
// whose previous default switches may have been ON without a deliberate user opt-in.
assert.equal(context.CONFIG.singleAutoPick, true, 'test has an explicit runtime Single opt-in');
assert.match(agent, /singleAutoPick: false, serverAutoPick: false, clusterAutoPick: false/);
assert.match(nativePrefs, /_autoPick = NO;/);
assert.match(nativePrefs, /_singleAutoPick = NO; _serverAutoPick = NO; _clusterAutoPick = NO;/);
assert.match(nativePrefs, /build130AutoPickOptInMigrationNeeded/);
assert.match(nativePrefs, /build130AutoPickOptInMigrationApplied/);

// A lifecycle START after Attach/Spawn must not overwrite a persisted OFF preference.
let refreshStarts = 0;
let refreshStops = 0;
context.startRefreshLoop = () => { refreshStarts++; };
context.stopRefreshLoop = () => { refreshStops++; };
context.CONFIG.enabled = false;
context.STATE.stopped = false;
assert.equal(typeof context.receiveMessage, 'function', 'agent should expose its registered message receiver to the harness');
context.receiveMessage({ type: 'start' });
assert.equal(context.CONFIG.enabled, false, 'START must preserve the saved global OFF setting');
assert.equal(context.STATE.stopped, true, 'START must remain stopped when AutoPick is disabled');
assert.equal(refreshStarts, 0, 'START must not launch the refresh/dispatch loop while globally disabled');
assert.ok(refreshStops > 0, 'START should cancel a stale loop while disabled');

// The feed is near-real-time HTTP polling, not a push channel: default 300ms,
// only one request may be active, and each snapshot is rendered by the native order UI.
assert.match(agent, /refreshIntervalMs: 300/);
assert.match(agent, /Math\.max\(50, parseInt\(CONFIG\.refreshIntervalMs \|\| 300, 10\)\)/);
assert.match(agent, /if \(active && isRefreshActive\(active\)\)[\s\S]*scheduleLoop\(gen, delay\)/);
assert.match(nativeUI, /if \(\[type isEqualToString:@"order_snapshot"\]\)[\s\S]*showOrderItems:/);
assert.match(prefs, /_refreshIntervalMs = 300/);
assert.match(settingsUI, /title:@"Chu kỳ làm mới"/);

console.log('PASS Build130: categories 0/missing/arbitrary accepted, existing thresholds preserved, live order-feed polling/UI wiring verified');
