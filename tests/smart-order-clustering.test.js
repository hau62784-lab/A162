#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'frida-agent.js'), 'utf8');
const sample = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'foody-sample-v6611.json'), 'utf8'));

function createAgent() {
  const events = [];
  const context = {
    send: message => events.push(message), recv: () => {},
    setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 2, clearInterval: () => {},
    Date, JSON, Math, String, Object, Array, Number, RegExp, Error, parseInt, isFinite, isNaN
  };
  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'frida-agent.js' });
  context.CONFIG.enabled = true;
  context.CONFIG.commonFilter = { minPrice: 0, maxPrice: 0, minDistance: 0, maxDistance: 50000,
    minCOD: 0, maxCOD: 0, preferredCategories: [6], preferredDistricts: [], districtFilterMode: 0 };
  context.CONFIG.smartClusterMaxOrders = 5;
  context.CONFIG.smartClusterMaxAngleDeg = 35;
  context.CONFIG.smartClusterMaxPickupGapMeters = 3500;
  context.CONFIG.smartClusterMaxRouteLateralMeters = 1000;
  context.CONFIG.smartClusterMaxUTurnDeg = 100;
  context.CONFIG.smartClusterMaxDetourRatio = 1.35;
  context.CONFIG.smartClusterCandidateCap = 24;
  context.CONFIG.smartClusterBeamWidth = 16;
  context.CONFIG.singleAutoPick = false;
  context.CONFIG.serverAutoPick = false;
  context.CONFIG.clusterAutoPick = false;
  context.STATE.stopped = false;
  context.STATE.isBusy = false;
  context.STATE.pendingPickResponses = 0;
  context.STATE.pickedCount = 0;
  context.STATE.modeSwitchGuard = 0;
  context.STATE.pickedIds = {};
  context.STATE.notifiedIds = {};
  return { context, events };
}
function makeOrder(id, opts = {}) {
  const pickup = opts.pickup || { latitude: 10.875, longitude: 106.757 };
  const dropoff = opts.dropoff || { latitude: 10.785, longitude: 106.699 };
  const fee = opts.fee === undefined ? 50000 : opts.fee;
  const cod = opts.cod === undefined ? 0 : opts.cod;
  const distance = opts.distance === undefined ? 5000 : opts.distance;
  const delivery = {
    delivery_order_id: id, ref_order_category: opts.category === undefined ? 6 : opts.category,
    driver_id: opts.driverId || 0, order_status: opts.status === undefined ? 100 : opts.status,
    delivery_distance: distance, shipping_fee: fee,
    pickup_address_info: { ...pickup, address: opts.pickupAddress || 'Dĩ An' },
    dropoff_address_info: { ...dropoff, address: opts.dropoffAddress || 'Thủ Đức' }
  };
  const parent = { total_earnings_amount: opts.parentFee === undefined ? fee : opts.parentFee,
    delivery_distance: opts.parentDistance === undefined ? distance : opts.parentDistance,
    pre_group_code: opts.groupCode || null, driver_id: opts.parentDriverId || 0,
    order_status: opts.parentStatus === undefined ? 100 : opts.parentStatus,
    delivery_orders: [delivery], orders: [{ cod_amount: cod }] };
  return parent;
}
function makeGroup(code, ids, opts = {}) {
  const pickup = opts.pickup || { latitude: 10.875, longitude: 106.757 };
  const dropoff = opts.dropoff || { latitude: 10.785, longitude: 106.699 };
  const members = ids.map(id => makeOrder(id, { ...opts, fee: opts.memberFee === undefined ? 40000 : opts.memberFee, pickup, dropoff, cod: 0 }).delivery_orders[0]);
  const routes = [];
  ids.forEach((id, i) => routes.push({ route_type: 1, delivery_order_id: id, latitude: pickup.latitude, longitude: pickup.longitude, distance: i === 0 ? 0 : 0 }));
  ids.forEach((id, i) => routes.push({ route_type: 2, delivery_order_id: id, latitude: dropoff.latitude, longitude: dropoff.longitude, distance: i === 0 ? 5000 : 0 }));
  return { total_earnings_amount: opts.parentFee === undefined ? ids.length * (opts.memberFee || 40000) : opts.parentFee,
    delivery_distance: opts.parentDistance === undefined ? 5000 : opts.parentDistance,
    pre_group_code: code, driver_id: 0, order_status: 100, delivery_orders: members, routes,
    orders: [{ cod_amount: opts.cod || 0 }] };
}
function resetDispatch(agent, mode) {
  const c = agent.context;
  c.CONFIG.activeMode = mode;
  c.CONFIG.enabled = true;
  c.CONFIG[mode === 'single' ? 'singleAutoPick' : mode === 'server' ? 'serverAutoPick' : 'clusterAutoPick'] = true;
  c.STATE.stopped = false; c.STATE.isBusy = false; c.STATE.pendingPickResponses = 0;
  c.STATE.modeSwitchGuard = 0; c.STATE.pickedIds = {}; c.STATE.notifiedIds = {};
  c.sendPickSingle = (...args) => { agent.calls.push({ method: 'single', args }); return true; };
  c.sendPickGroup = (...args) => { agent.calls.push({ method: 'group', args }); return true; };
  c.sendPickBatch = (...args) => { agent.calls.push({ method: 'batch', args }); return true; };
  agent.calls = [];
}
function runOrders(c, orders) { c.processOrderList({ code: 0, data: { orders } }); }
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('  ok - ' + name); }

// Real JSON replay: four same-pickup/same-dropoff jobs form the winning coherent route.
test('replay JSON selects the four same-direction orders and excludes the six mixed bearings', () => {
  const a = createAgent(); const c = a.context; c.CONFIG.activeMode = 'cluster';
  const orders = sample.data.orders;
  const recs = c.runSmartClusterAnalysis(orders, true);
  assert.ok(recs.length > 0);
  assert.deepEqual(Array.from(recs[0].orderIds).sort((x,y)=>x-y), [1067611831,1067611843,1067611857,1067611865]);
  assert.equal(recs[0].orderCount, 4);
  const mixed = new Set([1067559277,1067610645,1067585404,1067608428,1067609633,1067582172]);
  assert.ok(recs.every(r => !Array.from(r.orderIds).every(id => mixed.has(id))), 'no six-order cluster made from the mixed 188/88/47/86/166/192 degree directions');
  assert.ok(recs.every(r => r.orderIds.length <= 5));
});

test('real JSON excludes status=200 and drops standalone duplicates already inside a server group', () => {
  const a = createAgent(); const units = a.context.smartExtractUnits(sample.data.orders);
  const allIds = units.flatMap(u => Array.from(u.orderIds));
  assert.ok(!allIds.includes(1067611828), 'the assigned/status=200 order is excluded');
  assert.equal(allIds.filter(id => id === 1067609633).length, 1);
  assert.equal(allIds.filter(id => id === 1067608428).length, 1);
  const owningUnit = units.find(u => u.orderIds.includes(1067609633));
  assert.equal(owningUnit.group, true, 'the server group owns duplicate IDs');
});

test('reserved IDs are unavailable cluster members and invalidate cached proposals', () => {
  const a=createAgent(),c=a.context;c.CONFIG.activeMode='cluster';
  const orders=[makeOrder(91),makeOrder(92)];
  const first=c.runSmartClusterAnalysis(orders,false);assert.ok(first.length>0);
  const cacheBefore=c.SMART_CLUSTER_CACHE.snapshot;
  c.STATE.pickedIds['91']='sent';
  const next=c.runSmartClusterAnalysis(orders,false);
  assert.notEqual(c.SMART_CLUSTER_CACHE.snapshot,cacheBefore);
  assert.equal(next.length,0,'an order with an active reservation must not enter a new cluster');
});

test('server group remains one atomic unit and retains its route event order', () => {
  const a = createAgent(); const units = a.context.smartExtractUnits(sample.data.orders);
  const g = units.find(u => u.group);
  assert.ok(g); assert.equal(g.orderCount, 5);
  const seenPickup = new Set();
  for (const ev of g.events) {
    if (ev.type === 'P') seenPickup.add(ev.orderId);
    else assert.ok(seenPickup.has(ev.orderId), 'every delivery stop follows its pickup');
  }
  assert.equal(g.routeSource, 'server_routes');
  assert.ok(Math.abs(g.routeDistanceKm - 27.519) < 0.01);
});

test('missing, inverted and zero coordinates exclude a unit with a diagnostic reason', () => {
  const a = createAgent();
  const bad = [makeOrder(1), makeOrder(2), makeOrder(3)];
  bad[0].delivery_orders[0].pickup_address_info = { latitude: 0, longitude: 0 };
  bad[1].delivery_orders[0].pickup_address_info = { latitude: 106.7, longitude: 10.8 };
  bad[2].delivery_orders[0].dropoff_address_info = null;
  assert.equal(a.context.smartExtractUnits(bad).length, 0);
  assert.ok(a.context.SMART_CLUSTER_DIAGNOSTICS.excluded['Thiếu/sai tọa độ'] >= 3);
});

test('circular bearings use the shorter angular difference', () => {
  const a = createAgent();
  assert.equal(a.context.smartAngleDiff(359, 1), 2);
  assert.equal(a.context.smartAngleDiff(10, 190), 180);
});

test('opposite directions do not form a recommendation even when pickups are adjacent', () => {
  const a = createAgent(); const c = a.context; c.CONFIG.activeMode = 'cluster';
  const start = { latitude: 10.87, longitude: 106.75 };
  const southWest = { latitude: 10.78, longitude: 106.68 };
  const northEast = { latitude: 10.96, longitude: 106.82 };
  const recs = c.buildSmartOrderRecommendations([
    makeOrder(11, { pickup: start, dropoff: southWest }),
    makeOrder(12, { pickup: start, dropoff: northEast })
  ]);
  assert.equal(recs.length, 0);
  assert.ok(c.SMART_CLUSTER_DIAGNOSTICS.reasons['lệch hướng'] > 0);
});

test('a route with a reverse turn over the configured angle is rejected despite similar bearings', () => {
  const a=createAgent(),c=a.context;
  const orders=[
    makeOrder(18,{pickup:{latitude:10.8810,longitude:106.7630},dropoff:{latitude:10.8808,longitude:106.8088},distance:10000}),
    makeOrder(19,{pickup:{latitude:10.8873,longitude:106.7529},dropoff:{latitude:10.8779,longitude:106.8271},distance:10000})
  ];
  const units=c.smartExtractUnits(orders),limits={maxAngle:35,maxPickupGapKm:3.5,maxLateralKm:1,maxTurn:100,maxDetour:1.35,maxOrders:5,beamWidth:32,
    filter:c.CONFIG.commonFilter,minPrice:0,maxPrice:0,minCOD:0,maxCOD:0,minDistance:0,maxDistance:50000,costPerKm:0};
  assert.ok(c.smartAngleDiff(units[0].bearing,units[1].bearing)<35);
  const result=c.smartEvaluateCombination(units,limits,{});
  assert.ok(['quay đầu','detour quá lớn'].includes(result.reason));
});

test('minimum price is applied to the grouped total, not to each member', () => {
  const a = createAgent(); const c = a.context;
  c.CONFIG.commonFilter.minPrice = 200000;
  const start = { latitude: 10.875, longitude: 106.757 };
  const end = { latitude: 10.785, longitude: 106.699 };
  const recs = c.buildSmartOrderRecommendations([
    makeOrder(21, { pickup: start, dropoff: end, fee: 150000, distance: 5000 }),
    makeOrder(22, { pickup: start, dropoff: end, fee: 60000, distance: 5000 })
  ]);
  assert.ok(recs.some(r => r.totalPrice === 210000 && r.orderCount === 2));
});

test('minimum COD and maximum route distance are evaluated on the aggregate cluster', () => {
  const a=createAgent(),c=a.context;
  c.CONFIG.commonFilter.minCOD=100000;
  c.CONFIG.commonFilter.maxDistance=50000;
  const start={latitude:10.875,longitude:106.757},end={latitude:10.785,longitude:106.699};
  const one=makeOrder(29,{pickup:start,dropoff:end,fee:130000,cod:60000,distance:15000});
  const two=makeOrder(30,{pickup:start,dropoff:end,fee:90000,cod:50000,distance:15000});
  const units=c.smartExtractUnits([one,two]);
  const limits={maxAngle:35,maxPickupGapKm:3.5,maxLateralKm:1,maxTurn:100,maxDetour:1.35,maxOrders:5,beamWidth:16,
    filter:c.CONFIG.commonFilter,minPrice:0,maxPrice:0,minCOD:100000,maxCOD:0,minDistance:0,maxDistance:50000,costPerKm:0};
  const result=c.smartEvaluateCombination(units,limits,{});
  assert.equal(result.ok,true);assert.equal(result.totalCOD,110000);
  limits.maxDistance=10000;
  assert.equal(c.smartEvaluateCombination(units,limits,{}).filterReason,'không đạt km tuyến tổng');
});

test('detour ratio divides by the longest standalone route and reports extra km', () => {
  const a = createAgent(); const c = a.context;
  const start = { latitude: 10.875, longitude: 106.757 };
  const end = { latitude: 10.785, longitude: 106.699 };
  const units = c.smartExtractUnits([
    makeOrder(31, { pickup: start, dropoff: end, fee: 70000, distance: 5000 }),
    makeOrder(32, { pickup: start, dropoff: end, fee: 65000, distance: 5000 })
  ]);
  const counters = {};
  const result = c.smartEvaluateCombination(units, {
    maxAngle: 35, maxTurn: 100, maxDetour: 1.35, maxOrders: 5, beamWidth: 16,
    filter: c.CONFIG.commonFilter, minPrice: 0, maxPrice: 0, minCOD: 0, maxCOD: 0,
    minDistance: 0, maxDistance: 50000, costPerKm: 0
  }, counters);
  assert.equal(result.ok, true);
  assert.equal(result.detourRatio, Number((result.routeDistanceKm / result.longestUnitDistanceKm).toFixed(3)));
  assert.equal(result.kmPhatSinh, Number((result.routeDistanceKm - result.longestUnitDistanceKm).toFixed(3)));
  assert.notEqual(result.detourRatio, Number((result.routeDistanceKm / (units[0].distanceKm + units[1].distanceKm)).toFixed(3)));
  assert.ok(result.routeDistanceKm >= result.longestUnitDistanceKm - 0.01,
    'GPS connector legs are road-factor adjusted and must not make an identical route shorter than its standalone road distance');
});

test('pickup-to-dropoff precedence is maintained for every delivery order', () => {
  const a = createAgent(); const c = a.context;
  const orders = [makeOrder(41), makeOrder(42, { pickup: { latitude: 10.876, longitude: 106.758 }, dropoff: { latitude: 10.786, longitude: 106.700 } })];
  const units = c.smartExtractUnits(orders), route = c.smartOptimizeRoute(units, 16);
  const positions = {};
  route.sequence.forEach((e, i) => { (positions[e.orderId] ||= {})[e.type] = i; });
  for (const id of [41,42]) assert.ok(positions[id].P < positions[id].D);
});

test('single + server-group and server-group + server-group are supported as intact units', () => {
  const a = createAgent(); const c = a.context;
  const single = makeOrder(53, { fee: 80000 });
  const group1 = makeGroup('G-A', [51,52], { parentFee: 100000 });
  const group2 = makeGroup('G-B', [61,62], { parentFee: 100000 });
  const mixed1 = c.buildSmartOrderRecommendations([group1, single]);
  assert.ok(mixed1.some(r => r.orderCount === 3 && r.unitCount === 2));
  const mixed2 = c.buildSmartOrderRecommendations([group1, group2]);
  assert.ok(mixed2.some(r => r.orderCount === 4 && r.unitCount === 2));
  assert.ok(mixed2.every(r => r.orderIds.length === r.orderCount));
});

test('MAX_ORDERS is counted in delivery-order IDs, not the number of units', () => {
  const a = createAgent(); const c = a.context; c.CONFIG.smartClusterMaxOrders = 5;
  const five = makeGroup('G-FIVE', [71,72,73,74,75], { parentFee: 150000 });
  const one = makeOrder(76, { fee: 50000 });
  const recs = c.buildSmartOrderRecommendations([five, one]);
  assert.ok(recs.every(r => r.orderCount <= 5));
  assert.ok(!recs.some(r => r.orderIds.includes(76) && r.orderIds.length === 6));
});

test('cluster cache invalidates when a changed excluded row remains invalid', () => {
  const a=createAgent(),c=a.context;c.CONFIG.activeMode='cluster';
  const orders=[makeOrder(87),makeOrder(88),makeOrder(89)];
  orders[2].delivery_orders[0].pickup_address_info={latitude:0,longitude:0};
  c.runSmartClusterAnalysis(orders,false);const first=c.SMART_CLUSTER_CACHE.snapshot;
  orders[2].delivery_orders[0].pickup_address_info={latitude:0,longitude:1};
  c.runSmartClusterAnalysis(orders,false);const second=c.SMART_CLUSTER_CACHE.snapshot;
  assert.notEqual(first,second,'full relevant source snapshot, including excluded units, invalidates the cache');
});

test('candidate output is capped at five non-overlapping recommendations', () => {
  const a = createAgent(); const c = a.context;
  const orders = [];
  for (let i=0;i<14;i++) {
    const p={latitude:10.875+i*0.00002,longitude:106.757+i*0.00002};
    const d={latitude:10.785-i*0.00002,longitude:106.699-i*0.00002};
    orders.push(makeOrder(100+i,{pickup:p,dropoff:d,fee:80000-i*1000,distance:5000}));
  }
  const recs=c.buildSmartOrderRecommendations(orders);
  assert.ok(recs.length<=5);
  const all=recs.flatMap(r=>Array.from(r.orderIds));
  assert.equal(new Set(all).size,all.length);
});

test('Single Batch is ordered by fee with identical source records deduplicated; Server and Cluster retain their mechanisms', () => {
  const sampleOrders = sample.data.orders;
  const single = createAgent(); resetDispatch(single,'single'); runOrders(single.context,sampleOrders);
  assert.equal(single.calls.length,1); assert.equal(single.calls[0].method,'batch');
  const ids=Array.from(single.calls[0].args[0]);
  // Fixture: the two identical repeated member records are counted once.
  // The assigned row remains excluded.
  const expected=[1067609633,1067611831,1067611843,1067611857,1067611865,1067590696,1067556724,1067628813,1067556737,1067582172,1067559277,1067610645,1067628798,1067628962,1067608428,1067585404];
  assert.deepEqual(ids,expected);
  for(const id of [1067611828])assert.ok(!ids.includes(id));

  const mpick = createAgent(); resetDispatch(mpick,'server'); mpick.context.CONFIG.serverPickMethod='mpick'; runOrders(mpick.context,sampleOrders);
  assert.equal(mpick.calls.length,1); assert.equal(mpick.calls[0].method,'group');
  assert.deepEqual(Array.from(mpick.calls[0].args[1]),[1067609633,1067608428,1067628798,1067628813,1067628962]);

  const batch = createAgent(); resetDispatch(batch,'server'); batch.context.CONFIG.serverPickMethod='batch'; runOrders(batch.context,sampleOrders);
  assert.equal(batch.calls.length,1); assert.equal(batch.calls[0].method,'batch');
  assert.equal(batch.calls[0].args[2],'Server 5 đơn');
  assert.equal(batch.calls[0].args[4].splitAllCodeOnlySuccess,true);

  const cluster = createAgent(); resetDispatch(cluster,'cluster'); runOrders(cluster.context,sampleOrders);
  assert.equal(cluster.calls.length,1); assert.equal(cluster.calls[0].method,'batch');
  assert.deepEqual(Array.from(cluster.calls[0].args[0]).sort((x,y)=>x-y),[1067611831,1067611843,1067611857,1067611865]);
  assert.equal(cluster.calls[0].args[4].source,'smart_cluster_auto');
});

test('turning off a mode auto switch still scans/emits candidates and never sends PICK', () => {
  const a=createAgent();const c=a.context;c.CONFIG.activeMode='cluster';c.CONFIG.clusterAutoPick=false;let picks=0;c.sendPickSingle=()=>{picks++;return true;};c.sendPickGroup=()=>{picks++;return true;};c.sendPickBatch=()=>{picks++;return true;};
  runOrders(c,sample.data.orders);
  assert.equal(c.STATE.latestOrders.length,sample.data.orders.length);
  assert.ok(a.events.some(e=>e.type==='cluster_recommendations'));
  assert.equal(picks,0,'Shadow/manual analysis must not dispatch');
});

test('mode transition guard blocks the first refresh cycle without changing mode auto setting', () => {
  const a=createAgent();const c=a.context;resetDispatch(a,'single');c.CONFIG.singleAutoPick=true;
  c.STATE.modeSwitchGuard=1;runOrders(c,sample.data.orders);
  assert.equal(a.calls.length,0);assert.equal(c.STATE.modeSwitchGuard,0);
  runOrders(c,sample.data.orders);assert.equal(a.calls.length,1);
});

test('Cluster has no silent fallback to Single when there is no route-compatible pair', () => {
  const a=createAgent();resetDispatch(a,'cluster');
  const orders=[makeOrder(201),makeOrder(202,{dropoff:{latitude:10.96,longitude:106.82}})];
  runOrders(a.context,orders);
  assert.equal(a.calls.length,0);
});


test('manual Single and Server PICK override shared filter thresholds but retain hard safety', () => {
  const single=createAgent();const sc=single.context;resetDispatch(single,'single');sc.CONFIG.singleAutoPick=false;
  sc.CONFIG.commonFilter.minPrice=9999999;sc.CONFIG.commonFilter.preferredCategories=[999];
  const lowSingle=makeOrder(8801,{fee:12000,category:6});sc.STATE.latestOrders=[lowSingle];
  sc.manualPickFromLatest({mode:'single',orderIds:[8801]});
  assert.equal(single.calls.length,1);assert.equal(single.calls[0].method,'single');
  const badStatus=createAgent();const bc=badStatus.context;resetDispatch(badStatus,'single');
  const taken=makeOrder(8802,{status:200});bc.STATE.latestOrders=[taken];
  bc.manualPickFromLatest({mode:'single',orderIds:[8802]});
  assert.equal(badStatus.calls.length,0,'status=200 remains a hard safety block');

  const server=createAgent();const vc=server.context;resetDispatch(server,'server');vc.CONFIG.serverAutoPick=false;
  vc.CONFIG.commonFilter.minPrice=9999999;
  const group=makeGroup('manual-filter-override',[8810,8811],{parentFee:50000});vc.STATE.latestOrders=[group];
  vc.manualPickFromLatest({mode:'server',orderIds:[8810,8811]});
  assert.equal(server.calls.length,1);assert.equal(server.calls[0].method,'batch','Build 93 defaults Server manual PICK to per-ID Batch');
});

test('Cluster display offers geometry-valid recommendations outside aggregate filters for manual PICK only', () => {
  const a=createAgent();const c=a.context;resetDispatch(a,'cluster');c.CONFIG.clusterAutoPick=false;
  c.CONFIG.commonFilter.minPrice=9999999;
  const orders=[makeOrder(8821,{fee:50000}),makeOrder(8822,{fee:50000})];
  c.STATE.latestOrders=orders;
  const autoRecs=c.runSmartClusterAnalysis(orders,true);
  assert.equal(autoRecs.length,0,'filter-failing combination must not enter automatic recommendation cache');
  const displayRecs=c.SMART_CLUSTER_CACHE.displayRecommendations;
  assert.ok(displayRecs.length>0,'manual mode should display the route-feasible combination');
  assert.equal(displayRecs[0].filterPassed,false);
  c.manualPickFromLatest({mode:'cluster',orderIds:displayRecs[0].orderIds});
  assert.ok(a.calls.some(call=>call.method==='batch'),'explicit manual Cluster Batch may override aggregate filters');
});

test('category filter is ignored while automatic Cluster still enforces district filters', () => {
  const a=createAgent();const c=a.context;resetDispatch(a,'cluster');c.CONFIG.clusterAutoPick=false;
  c.CONFIG.commonFilter.preferredCategories=[999];
  c.CONFIG.commonFilter.preferredDistricts=['Quận 1'];c.CONFIG.commonFilter.districtFilterMode=1;
  const orders=[makeOrder(8831,{fee:80000,category:6,pickupAddress:'Dĩ An'}),makeOrder(8832,{fee:75000,category:6,pickupAddress:'Dĩ An'})];
  c.STATE.latestOrders=orders;
  const autoRecs=c.runSmartClusterAnalysis(orders,true);
  assert.equal(autoRecs.length,0,'category/district filter misses must never enter automatic Cluster PICK');
  const displayRecs=c.SMART_CLUSTER_CACHE.displayRecommendations;
  assert.ok(displayRecs.length>0,'route-safe units should remain available for explicit manual selection');
  assert.equal(displayRecs[0].filterPassed,false);
  assert.doesNotMatch(displayRecs[0].filterReason,/Sai danh mục/);
  assert.match(displayRecs[0].filterReason,/Sai quận\/huyện/);
  c.manualPickFromLatest({mode:'cluster',orderIds:displayRecs[0].orderIds});
  assert.ok(a.calls.some(call=>call.method==='batch'),'manual Cluster Batch may override category/district filter misses');
});

test('explicitly selected Server MPICK does not expand a server group into independent singles', () => {
  const a=createAgent();const c=a.context;resetDispatch(a,'server');c.CONFIG.serverAutoPick=false;c.CONFIG.serverPickMethod='mpick';
  const group=sample.data.orders.find(o=>o.pre_group_code);
  runOrders(c,[group]);
  const ids=group.delivery_orders.map(d=>d.delivery_order_id);
  c.manualPickFromLatest({mode:'server',orderIds:ids});
  assert.equal(a.calls.length,1);assert.equal(a.calls[0].method,'group');
});

console.log('PASS: '+passed+' v6.6.12 Smart Cluster / dispatch tests');
