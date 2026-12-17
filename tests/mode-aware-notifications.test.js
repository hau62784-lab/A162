#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

const agent = fs.readFileSync('frida-agent.js', 'utf8');
const menu = fs.readFileSync('Sources/APFMenu.m', 'utf8');
const menuHeader = fs.readFileSync('Sources/APFMenu.h', 'utf8');
const bridge = fs.readFileSync('Sources/FridaController.m', 'utf8');

// Match events carry the selected mode and the exact dispatch mechanism.
assert.match(agent, /sendEvent\('match',\{order:Object\.assign\(\{\},bestOrder,.*source:bestSource,mode:mode,mechanism:/);
assert.match(agent, /source:'single_auto',mode:mode,mechanism:'Batch'/);
assert.match(agent, /source:'server_group_auto_mpick',mode:mode,mechanism:'MPICK'/);
assert.match(agent, /mode:mode,mechanism:mode==='cluster'\?'Cluster Batch':'Batch'/);

// Mode/mechanism are captured at request creation, not inferred from a later activeMode.
assert.match(agent, /mode: options\.mode \? String\(options\.mode\) : String\(CONFIG\.activeMode \|\| 'single'\)/);
assert.match(agent, /mode: batch\.mode \|\| 'single', mechanism: batch\.mechanism \|\| '\/pick'/);
assert.match(agent, /mode:meta\.mode\s*\|\| CONFIG\.activeMode\s*\|\| 'single',\s*mechanism:meta\.mechanism\s*\|\| ''/);
assert.match(agent, /function takePickMeta\(task\)/);

// Unknown is explicit for individual requests and aggregated once for batches.
assert.match(agent, /sendEvent\('pick_unknown'/);
assert.match(agent, /requestId:meta\.requestId/);
assert.match(agent, /getPickBatch\(meta\.batchId\)/);
assert.doesNotMatch(agent, /X-AutoPick-Request-ID|addRequestCorrelationHeader/);
assert.match(agent, /function rememberOutgoingPickRequest\(req, meta(?:, knownBody)?\)/);
assert.match(bridge, /innerType isEqualToString:@"pick_unknown"/);
assert.match(bridge, /\[APFMenu notifyPickUnknown:payload\]/);

// Existing notification icon identity is preserved; only mode/status labels are expanded.
for (const icon of ['🎯', '✅', '❌', '⚠️']) assert.ok(menu.includes(icon), `legacy notification icon ${icon} remains`);
assert.match(menu, /🎯 CLUSTER · TỔ HỢP THUẬN ĐƯỜNG/);
assert.match(menu, /🎯 SERVER · CHÙM ĐƠN KHỚP/);
assert.match(menu, /🎯 SINGLE · ĐƠN HÀNG KHỚP/);
assert.match(menu, /✅ %@ · PICK THÀNH CÔNG/);
assert.match(menu, /❌ %@ · PICK THẤT BẠI/);
assert.match(menu, /⚠️ %@ · CHƯA XÁC MINH/);
assert.match(menu, /NHẬN MỘT PHẦN/);
assert.match(menu, /notifyMatchDetail:\(NSDictionary \*\)order mode:\(NSString \*\)mode mechanism:\(NSString \*\)mechanism/);
// Server MATCH addresses follow Foody routes[] (first pickup, last dropoff),
// mapped back to delivery_orders by delivery_order_id; fallback is explicit.
assert.match(menu, /order\[@\"routes\"\][\s\S]*?integerValue\] != 1/);
assert.match(menu, /routes\.reverseObjectEnumerator[\s\S]*?integerValue\] != 2/);
assert.match(menu, /ordersByDeliveryID\[key\]/);
assert.match(menu, /Tuyến thiếu dữ liệu; địa chỉ dùng thứ tự dự phòng/);
assert.match(menuHeader, /notifyPickUnknown:\(NSDictionary \*\)result/);
assert.match(bridge, /notifyMatchDetail:order[\s\S]*?mode:/);
assert.match(bridge, /\[APFMenu showPickResult:result success:YES\]/);
assert.match(bridge, /\[APFMenu showPickResult:result success:NO\]/);

console.log('PASS mode-aware-notifications: mode labels, legacy icons, mechanisms, batch outcomes and UNKNOWN notifications');
