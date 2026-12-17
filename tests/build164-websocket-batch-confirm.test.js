'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');

const fcH=fs.readFileSync('Sources/FridaController.h','utf8');
const fcM=fs.readFileSync('Sources/FridaController.m','utf8');
const agent=fs.readFileSync('frida-agent.js','utf8');
const bundle=fs.readFileSync('Sources/frida-agent-bundle.js','utf8');
const host=fs.readFileSync('Sources/TestViewController.m','utf8');
const menu=fs.readFileSync('Sources/APFMenu.m','utf8');

test('Build 164: FridaController sends WebSocket IDs through one websocketBatch message',()=>{
  assert.match(fcH,/- \(void\)manualPickWebSocketBatchIDs:\(NSArray<NSNumber \*> \*\)orderIDs;/);
  assert.match(fcM,/- \(void\)manualPickWebSocketBatchIDs:\(NSArray<NSNumber \*> \*\)orderIDs \{[\s\S]{0,800}@"type":@"manual_pick"[\s\S]{0,200}@"websocketBatch":@YES[\s\S]{0,100}@"orderIds":orderIDs/);
  assert.match(fcM,/"source":@"websocket_batch"/);
  assert.match(fcM,/- \(void\)manualPickSingleBatchIDs:/);
  assert.match(fcM,/- \(void\)manualPickOrderIDs:\(NSArray<NSNumber \*> \*\)orderIDs mode:\(NSString \*\)mode \{/);
});

test('Build 164: agent routes websocketBatch to a Batch PICK independent of active mode with safety validation',()=>{
  assert.match(agent,/function manualWebSocketBatchFromLatest\(message\)\{[\s\S]{0,800}return runWebSocketPickPreflight\(ids\);/);
  assert.match(agent,/function runWebSocketPickPreflight\(ids\)\{/);
  assert.match(agent,/sendPickBatch\(eligibleIds,batchPrice,'WebSocket Batch',prices,pickOptions\);/);
  assert.match(agent,/errorCode:'WS_INVALID_IDS',source:'websocket_batch'/);
  assert.match(agent,/Number\.isSafeInteger\(id\)&&id>0/);
  assert.match(agent,/new Set\(ids\)\.size!==ids\.length/);
  assert.match(agent,/if\(isPickOperationBusy\(\)\)return rejectWebSocketPreflightIDs\(ids,'WS_PICK_BUSY'/);
  assert.match(agent,/buildSingleDisplay\(STATE\.latestOrders,buildDisplayReservationIndex\(\)\)/);
  assert.match(agent,/eligibleIds\.push\(id\);[\s\S]{0,120}else missingPrice=true;/);
  assert.match(agent,/if\(\(r&&r\.reserved\)\|\|isPickOrderReserved\(id\)\)/);
  assert.match(agent,/if\(r&&!r\.available\)\{\s*skipped\.push\(webSocketNotSentItem\(id,'WS_ORDER_UNAVAILABLE'/);
  assert.match(agent,/var key='websocket-batch:'\+eligibleIds\.slice\(\)\.sort\(function\(a,b\)\{return a-b;\}\)\.join\(','\);/);
  assert.match(agent,/source:'websocket_batch',mode:CONFIG\.activeMode\|\|'single',mechanism:'Batch',[\s\S]{0,100}memberDetails:details/);
  assert.match(agent,/function manualPickFromLatest\(message\) \{\s*if\(message\.websocketBatch===true\)return manualWebSocketBatchFromLatest\(message\);/);
  assert.doesNotMatch(agent,/pendingWebSocketBatch|websocket_pick_waiting|WS_SNAPSHOT_TIMEOUT|setTimeout\(function\(\)\{[\s\S]{0,200}websocket/i);
  assert.equal(agent,bundle,'frida-agent.js must stay byte-identical to Sources/frida-agent-bundle.js');
});

test('Build 164: TestViewController exposes two receive modes with PICK-now as default',()=>{
  assert.match(host,/@property \(nonatomic, strong\) UISegmentedControl \*wsReceiveModeControl;/);
  assert.match(host,/@property \(nonatomic, strong\) NSMutableArray<NSArray<NSNumber \*> \*> \*wsPendingConfirmBatches;/);
  assert.match(host,/initWithItems:@\[@"Xác nhận rồi PICK", @"PICK ngay"\]/);
  assert.match(host,/self\.wsReceiveModeControl\.selectedSegmentIndex = 1;/);
  assert.match(host,/- \(BOOL\)wsPickImmediately \{\s*return self\.wsReceiveModeControl\.selectedSegmentIndex == 1;\s*\}/);
  assert.doesNotMatch(host,/wsAutoPickSwitch/);
});

test('Build 164: confirmation mode queues alerts and PICK-now dispatches immediately; both use one WebSocket Batch engine',()=>{
  assert.match(host,/- \(void\)handleWebSocketOrderIDs:\(NSArray<NSNumber \*> \*\)orderIDs \{[\s\S]{0,600}if \(\[self wsPickImmediately\]\) \{[\s\S]{0,200}\[self dispatchWebSocketPickIDs:orderIDs\];[\s\S]{0,300}\[self enqueueWebSocketConfirmationForIDs:orderIDs\];/);
  assert.match(host,/- \(void\)enqueueWebSocketConfirmationForIDs:\(NSArray<NSNumber \*> \*\)orderIDs \{[\s\S]{0,300}\[self\.wsPendingConfirmBatches addObject:\[orderIDs copy\]\];[\s\S]{0,120}\[self presentNextWebSocketConfirmationIfNeeded\];/);
  assert.match(host,/- \(void\)presentNextWebSocketConfirmationIfNeeded \{[\s\S]{0,1800}alertControllerWithTitle:@"Xác nhận PICK từ WebSocket" message:message/);
  assert.match(host,/actionWithTitle:@"Hủy"/);
  assert.match(host,/actionWithTitle:\[NSString stringWithFormat:@"PICK %lu đơn", \(unsigned long\)ids\.count\]/);
  assert.match(host,/self\.wsConfirmAlertVisible = NO;\s*\[self dispatchWebSocketPickIDs:ids\];\s*\[self presentNextWebSocketConfirmationIfNeeded\];/);
  assert.match(host,/- \(void\)dispatchWebSocketPickIDs:\(NSArray<NSNumber \*> \*\)orderIDs \{[\s\S]{0,2000}\[\[FridaController shared\] manualPickWebSocketBatchIDs:orderIDs\];/);
  const dispatch=[...host.matchAll(/- \(void\)dispatchWebSocketPickIDs:[\s\S]*?\n\}/g)].map(m=>m[0]).join('\n');
  assert.ok(dispatch.length>0);
  assert.doesNotMatch(dispatch,/manualPickSingleBatchIDs:|manualPickOrderIDs:/);
  assert.match(host,/\[self presentNextWebSocketConfirmationIfNeeded\];/,'re-presents pending confirmation when app becomes active');
});

test('Build 164: WebSocket PICK notifications show picked/total count and error codes',()=>{
  assert.match(menu,/BOOL webSocketPick = \[summary\[@"source"\] isEqual:@"websocket_batch"\];\s*if \(webSocketPick\) \{/);
  assert.match(menu,/NSString \*icon = allSuccess \? @"✅" : \(pending > 0 && unknown == 0 \? @"⏳" : \(unknown > 0 \|\| success > 0 \? @"⚠️" : @"❌"\)\);\s*NSString \*title = \[NSString stringWithFormat:@"%@ WebSocket · %@", icon, resultLabel\];/);
  assert.match(menu,/NSString \*resultLabel = allSuccess \? @"PICK THÀNH CÔNG" :[\s\S]{0,260}@"CHƯA XÁC MINH"[\s\S]{0,120}@"ĐANG CHỜ"[\s\S]{0,160}@"NHẬN MỘT PHẦN" : @"PICK THẤT BẠI"/);
  assert.match(menu,/NSString \*body = \[self webSocketPickSummaryText:summary detailed:NO\];/);
  assert.match(menu,/code:@"PICK\.BATCH\.NOTIFICATION" message:body source:@"NOTIFY"/);
  assert.match(menu,/showInAppNotificationWithTitle:title body:body detailBody:detailBody/);
  assert.match(menu,/showSystemNotification:title body:body detailBody:detailBody/);
  assert.match(menu,/BOOL webSocketPick = \[result\[@"source"\] isEqual:@"websocket_batch"\];/);
  assert.match(menu,/if \(appState == UIApplicationStateActive\) \{\s*if \(!webSocketPick && \(forceNotify \|\| notificationPrefs\.notifyOnSuccess \|\| notificationPrefs\.notifyOnMatch\)\)/);
  assert.match(menu,/else if \(forceNotify \|\| notificationPrefs\.systemNotify\) \{\s*if \(!webSocketPick\)/);
  assert.match(menu,/if \(!webSocketPick\) \{\s*if \(success && \[APFPrefs shared\]\.soundOnMatch\)/);
  assert.match(host,/static BOOL APFIsWebSocketPickPayload\(NSDictionary \*payload\) \{[\s\S]{0,160}isEqualToString:@"websocket_batch"/);
  assert.match(host,/NSString \*summaryText = \[NSString stringWithFormat:@"PICK được 0\/%ld đơn\\n%@", \(long\)count, detail\];/);
  assert.match(host,/self\.wsLastEventLabel\.text = \[APFMenu webSocketPickSummaryText:p detailed:NO\];/);
  assert.match(host,/if \(!APFIsWebSocketPickPayload\(p\)\) \[self appendLocalLog:\[NSString stringWithFormat:@"✅ PICK OK — %@", p\[@"info"\]\]\];/);
  assert.match(host,/if \(!APFIsWebSocketPickPayload\(p\)\) \[self appendLocalLog:\[NSString stringWithFormat:@"❌ FAIL — %@", p\[@"reason"\]\]\];/);
});
