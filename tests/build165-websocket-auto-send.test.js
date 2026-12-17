'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');

const host=fs.readFileSync('Sources/TestViewController.m','utf8');
const wsM=fs.readFileSync('Sources/APFWebSocketClient.m','utf8');
const agent=fs.readFileSync('frida-agent.js','utf8');
const menu=fs.readFileSync('Sources/APFMenu.m','utf8');
const menuH=fs.readFileSync('Sources/APFMenu.h','utf8');

test('Build 165: auto-send toggle defaults OFF so the app receives IDs by default',()=>{
  assert.match(host,/@property \(nonatomic, strong\) UISwitch \*wsAutoSendSwitch;/);
  assert.match(host,/@property \(nonatomic, strong\) UILabel \*wsReceiveModeLabel;/);
  assert.match(host,/self\.wsAutoSendSwitch = \[\[UISwitch alloc\] init\];\s*self\.wsAutoSendSwitch\.on = NO;/);
  assert.match(host,/self\.wsAutoSendSwitch\.accessibilityLabel = @"Tự động gửi ID khi khớp đơn";/);
  assert.match(host,/\[self\.wsAutoSendSwitch addTarget:self action:@selector\(wsAutoSendChanged\) forControlEvents:UIControlEventValueChanged\];/);
  assert.match(host,/self\.wsClient\.idsHandler = \^\(NSArray<NSNumber \*> \*orderIDs\)/);
  assert.match(host,/- \(void\)handleWebSocketOrderIDs:\(NSArray<NSNumber \*> \*\)orderIDs \{[\s\S]{0,600}if \(\[self wsPickImmediately\]\) \{[\s\S]{0,200}\[self dispatchWebSocketPickIDs:orderIDs\];/);
  assert.match(host,/self\.wsReceiveModeControl\.selectedSegmentIndex = 1;/);
});

test('Build 165: manual ID input row removed; receive-mode remains visible but disabled when auto-send ON',()=>{
  assert.doesNotMatch(host,/wsIDsField|wsSendTapped|wsSendRow|wsSendButton|Nhập ID:/);
  assert.match(host,/@property \(nonatomic, strong\) UILabel \*wsReceiveModeLabel;/);
  assert.match(host,/self\.wsReceiveModeLabel = \[self makeControlLabel:@"Chế độ nhận ID" size:11 weight:UIFontWeightSemibold color:UIColor\.secondaryLabelColor\];\s*\[stack addArrangedSubview:self\.wsReceiveModeLabel\];/);
  assert.doesNotMatch(host,/self\.wsReceiveModeLabel\.hidden = YES;/);
  assert.doesNotMatch(host,/self\.wsReceiveModeControl\.hidden = YES;/);
  assert.match(host,/- \(void\)wsAutoSendChanged \{\s*BOOL on = self\.wsAutoSendSwitch\.isOn;\s*self\.wsReceiveModeLabel\.hidden = NO;\s*self\.wsReceiveModeControl\.hidden = NO;\s*self\.wsReceiveModeControl\.enabled = !on;[\s\S]{0,200}if \(on\) \[self\.wsPendingConfirmBatches removeAllObjects\];/);
  assert.match(host,/optionRow[\s\S]{0,300}self\.wsConnectButton = \[self makeButton:@"Kết nối"/);
});

test('Build 165: matching an order immediately sends its delivery IDs over WebSocket without delay',()=>{
  const matchBranch=host.slice(host.indexOf('} else if ([type isEqualToString:@"match"]) {'));
  assert.ok(matchBranch.length>0);
  assert.match(matchBranch,/NSMutableArray \*ids = \[NSMutableArray array\];[\s\S]{0,1200}if \(self\.wsAutoSendSwitch\.isOn && ids\.count\) \{[\s\S]{0,200}parseOrderIDsFromText:\[ids componentsJoinedByString:@","\][\s\S]{0,120}\[self sendMatchedOrderIDsOverWebSocket:relayIDs\];/);
  assert.match(matchBranch,/\[source isEqualToString:@"single"\][\s\S]{0,200}__singleMatchRows/,'Single relay must use the whole batch rows');
  assert.match(matchBranch,/row\)\[@"orderId"\]/,'Single batch member IDs come from row.orderId');
  assert.match(matchBranch,/if \(!ids\.count\) \{[\s\S]{0,200}delivery_order_id/,'Non-single matches still use delivery_order_id');
  assert.match(host,/- \(void\)sendMatchedOrderIDsOverWebSocket:\(NSArray<NSNumber \*> \*\)orderIDs \{[\s\S]{0,900}\[self\.wsClient sendOrderIDs:orderIDs\]/);
  const autoSend=host.slice(host.indexOf('- (void)sendMatchedOrderIDsOverWebSocket:'), host.indexOf('- (void)wsReceiveModeChanged'));
  assert.ok(autoSend.length>0);
  assert.doesNotMatch(autoSend,/dispatch_after|NSTimer|sleep/);
  assert.match(autoSend,/self\.wsClient\.isConnected/);
  assert.match(autoSend,/\[self\.wsClient ensureConnected\];/);
  assert.doesNotMatch(host,/wsIDsField|wsSendTapped|wsSendRow|wsSendButton/,'manual ID input removed');
});

test('Build 165: receiver PICK-now dispatches directly to the existing WebSocket Batch PICK',()=>{
  assert.match(host,/- \(BOOL\)wsPickImmediately \{\s*return self\.wsReceiveModeControl\.selectedSegmentIndex == 1;\s*\}/);
  assert.match(host,/- \(void\)handleWebSocketOrderIDs:\(NSArray<NSNumber \*> \*\)orderIDs \{\s*if \(!orderIDs\.count\) return;\s*if \(self\.wsAutoSendSwitch\.isOn\) \{[\s\S]{0,300}Bỏ qua[\s\S]{0,120}return;\s*\}[\s\S]{0,600}if \(\[self wsPickImmediately\]\) \{[\s\S]{0,200}\[self dispatchWebSocketPickIDs:orderIDs\];\s*return;\s*\}/);
  assert.match(host,/- \(void\)dispatchWebSocketPickIDs:\(NSArray<NSNumber \*> \*\)orderIDs \{[\s\S]{0,2000}\[\[FridaController shared\] manualPickWebSocketBatchIDs:orderIDs\];/);
  assert.match(wsM,/@"type": @"pick", @"orderIds": \[ids copy\]/);
  assert.match(agent,/if\(message\.websocketBatch===true\)return manualWebSocketBatchFromLatest\(message\);/);
  assert.match(agent,/function runWebSocketPickPreflight\(ids\)\{[\s\S]{0,4000}sendPickBatch\(eligibleIds,batchPrice,'WebSocket Batch',prices,pickOptions\);/);
});

test('Build 165: auto-send ON ignores incoming WebSocket order IDs; OFF processes them',()=>{
  const handler=host.slice(host.indexOf('- (void)handleWebSocketOrderIDs:'), host.indexOf('- (void)enqueueWebSocketConfirmationForIDs:'));
  assert.ok(handler.length>0);
  const gate=handler.indexOf('if (self.wsAutoSendSwitch.isOn)');
  const dispatch=handler.indexOf('if ([self wsPickImmediately])');
  const enqueue=handler.indexOf('[self enqueueWebSocketConfirmationForIDs:orderIDs];');
  assert.ok(gate>=0 && gate<dispatch && dispatch<enqueue,'switch gate must run before dispatch/confirm');
  assert.match(handler,/if \(self\.wsAutoSendSwitch\.isOn\) \{[\s\S]{0,300}return;\s*\}/);
  assert.match(host,/if \(self\.wsAutoSendSwitch\.isOn && ids\.count\) \{[\s\S]{0,200}\[self sendMatchedOrderIDsOverWebSocket:relayIDs\];/);
});

test('Build 165: WebSocket PICK feedback is shown even when notification prefs are off, including rejections',()=>{
  assert.ok(menuH.includes('+ (void)showWebSocketPickRejected:(NSInteger)orderCount reason:(NSString *)reason;'));
  const start=menu.indexOf('if (webSocketPick) {');
  const end=menu.indexOf('return;',start);
  assert.ok(start>0 && end>start);
  const branch=menu.slice(start,end);
  assert.doesNotMatch(branch,/notifyOnSuccess|notifyOnMatch|systemNotify|forceNotify/);
  assert.match(branch,/if \(appState == UIApplicationStateActive\) \{\s*\[self showInAppNotificationWithTitle:title body:body detailBody:detailBody\];\s*\} else \{\s*\[self showSystemNotification:title body:body detailBody:detailBody id:/);
  assert.match(menu,/\+ \(void\)showWebSocketPickRejected:\(NSInteger\)orderCount reason:\(NSString \*\)reason \{[\s\S]{0,1400}@"❌ WebSocket · PICK THẤT BẠI"[\s\S]{0,600}@"PICK được 0\/%ld đơn"[\s\S]{0,1200}showInAppNotificationWithTitle:title body:body detailBody:body[\s\S]{0,400}showSystemNotification:title body:body detailBody:body/);
  assert.match(host,/APFIsWebSocketPickPayload\(p\)\) \{[\s\S]{0,900}\[APFMenu showWebSocketPickRejected:count reason:detail\];/);
  assert.match(host,/if \(!\[\[FridaController shared\] isAttached\]\) \{[\s\S]{0,500}\[APFMenu showWebSocketPickRejected:orderIDs\.count reason:/);
});
