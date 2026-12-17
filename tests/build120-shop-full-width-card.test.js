#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const agent = fs.readFileSync('frida-agent.js', 'utf8');
const bundle = fs.readFileSync('Sources/frida-agent-bundle.js', 'utf8');
const ui = fs.readFileSync('Sources/TestViewController.m', 'utf8');
const start = ui.indexOf('// Metadata-first hierarchy: price, route summary and delivery IDs stay above addresses.');
const end = ui.indexOf('NSArray *safetyItems=', start);
assert.ok(start >= 0 && end > start, 'order card construction block exists');
const card = ui.slice(start, end);
const panel = ui.slice(ui.indexOf("- (UIView *)orderAddressPanelWithShop:"), ui.indexOf("- (NSString *)routeDisplayText:"));
assert.match(card, /orderAddressPanelWithShop:pickShop pickup:pick dropoff:drop/);

assert.equal(bundle, agent, 'source agent and embedded bundle must be identical');
assert.match(agent, /pu\.contact_name\|\|pu\.shop_name\|\|pu\.store_name\|\|pu\.restaurant_name\|\|pu\.name/,
  'Shop name uses available pickup metadata fields with a safe fallback');
assert.match(agent, /pickupShop:routeDetails\.pickup\.shop/);
assert.match(agent, /routeDetails\.pickup\.address\|\|'Điểm lấy chưa rõ'/);
assert.match(agent, /pu\.contact_name\|\|pu\.shop_name\|\|pu\.store_name\|\|pu\.restaurant_name\|\|pu\.name\|\|''/,
  'Shop name participates in raw snapshot signature so a changed Shop name refreshes the order card');
assert.ok(ui.includes('item[@"pickupShop"]'));
assert.match(ui, /Tên Shop chưa có dữ liệu/);
assert.match(panel, /pickupBlock\.axis=UILayoutConstraintAxisVertical/);
assert.match(panel, /dropBlock\.axis=UILayoutConstraintAxisVertical/);
assert.match(panel, /pickupAddressLabel\.numberOfLines=0/);
assert.match(panel, /dropAddressLabel\.numberOfLines=0/);
assert.match(panel, /addressStack\.leadingAnchor constraintEqualToAnchor:addressPanel\.leadingAnchor constant:12/);
assert.match(panel, /addressStack\.trailingAnchor constraintEqualToAnchor:addressPanel\.trailingAnchor constant:-12/);
assert.ok(card.indexOf('MÃ ĐƠN') < card.indexOf('[body addArrangedSubview:addressPanel]'),
  'price summary and delivery IDs remain above the full-width address panel');
assert.doesNotMatch(panel, /pickupRow|dropRow/, 'the old narrow horizontal address rows must not return');

// Execute the actual Agent summary builder against realistic pickup metadata.
const ctx = { send: () => {}, recv: () => {}, setTimeout: () => 1, clearTimeout: () => {},
  setInterval: () => 2, clearInterval: () => {}, Date, JSON, Math, String, Object, Array, Number,
  RegExp, Error, parseInt, isFinite, isNaN };
vm.createContext(ctx);
vm.runInContext(agent, ctx, { filename: 'frida-agent.js' });
ctx.CONFIG.commonFilter = { minPrice: 0, maxPrice: 0, minDistance: 0, maxDistance: 50000,
  minCOD: 0, maxCOD: 0, preferredCategories: [6], preferredDistricts: [], districtFilterMode: 0 };
ctx.STATE.pickedIds = {};
const sample = { total_earnings_amount: 11800, delivery_distance: 3000, pre_group_code: null,
  delivery_orders: [{ delivery_order_id: 1074270485, ref_order_category: 6, order_status: 100,
    pickup_address_info: { latitude: 10.8, longitude: 106.7, address: '427 Nguyễn Tri Phương', contact_name: 'Shop ABC' },
    dropoff_address_info: { latitude: 10.9, longitude: 106.8, address: 'Đường Số 8' } }],
  orders: [{ cod_amount: 0 }] };
let summary = ctx.smartOrderSummary(sample, 'single', {});
assert.equal(summary.pickupShop, 'Shop ABC');
const beforeNameChange = ctx.smartRawSnapshotSignature([sample]);
sample.delivery_orders[0].pickup_address_info.contact_name = 'Shop XYZ';
summary = ctx.smartOrderSummary(sample, 'single', {});
assert.equal(summary.pickupShop, 'Shop XYZ');
assert.notEqual(ctx.smartRawSnapshotSignature([sample]), beforeNameChange,
  'changed Shop name invalidates the raw order snapshot signature');
sample.delivery_orders[0].pickup_address_info = { latitude: 10.8, longitude: 106.7, address: '427 Nguyễn Tri Phương', shop_name: 'Shop Fallback' };
assert.equal(ctx.smartOrderSummary(sample, 'single', {}).pickupShop, 'Shop Fallback');
sample.delivery_orders[0].pickup_address_info = { latitude: 10.8, longitude: 106.7, address: '427 Nguyễn Tri Phương' };
assert.equal(ctx.smartOrderSummary(sample, 'single', {}).pickupShop, 'Tên Shop chưa có dữ liệu');
console.log('PASS Build 120 Shop metadata propagation, cache invalidation and full-width order-card layout');
