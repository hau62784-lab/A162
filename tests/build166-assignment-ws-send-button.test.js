'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');

const menu=fs.readFileSync('Sources/APFMenu.m','utf8');
const menuH=fs.readFileSync('Sources/APFMenu.h','utf8');
const host=fs.readFileSync('Sources/TestViewController.m','utf8');

test('Build 166: APFMenu exposes a shared WebSocket order sender gated by the auto-send flag',()=>{
  assert.match(menuH,/\+ \(void\)setWebSocketAutoSendEnabled:\(BOOL\)enabled;/);
  assert.match(menuH,/\+ \(BOOL\)webSocketAutoSendEnabled;/);
  assert.match(menuH,/\+ \(void\)setWebSocketOrderSender:\(BOOL \(\^\)\(NSArray<NSNumber \*> \*orderIDs\)\)sender;/);
  assert.match(menuH,/\+ \(BOOL\)sendOrderIDsOverWebSocket:\(NSArray<NSNumber \*> \*\)orderIDs;/);
  assert.match(menu,/static BOOL APFWebSocketAutoSendEnabled = NO;/);
  assert.match(menu,/static BOOL \(\^APFWebSocketOrderSender\)\(NSArray<NSNumber \*> \*\) = nil;/);
  assert.match(menu,/\+ \(BOOL\)sendOrderIDsOverWebSocket:\(NSArray<NSNumber \*> \*\)orderIDs \{\s*if \(!APFWebSocketAutoSendEnabled \|\| !APFWebSocketOrderSender \|\| !orderIDs\.count\) return NO;\s*return APFWebSocketOrderSender\(orderIDs\);/);
});

test('Build 166: Assignment popup adds a Send ID button shown only when auto-send is ON',()=>{
  const controller=menu.slice(menu.indexOf('@interface APFAssignmentSelectionController'),menu.indexOf('static NSString *APFNotificationMode'));
  assert.match(controller,/@property\(nonatomic,strong\) UIButton \*sendID;/);
  assert.match(controller,/self\.sendID=\[self control:@"Gửi ID" action:@selector\(sendSelectedIDs\)\];/);
  assert.match(controller,/self\.sendID\.accessibilityLabel=@"Gửi ID đã chọn qua WebSocket";/);
  assert.match(controller,/self\.sendID\.accessibilityIdentifier=@"APFAssignmentSendIDButton";/);
  assert.match(controller,/self\.sendID\.hidden=!\[APFMenu webSocketAutoSendEnabled\];/);
  assert.match(controller,/BOOL autoSend=\[APFMenu webSocketAutoSendEnabled\];\s*self\.sendID\.hidden=!autoSend;\s*self\.wsFeedback\.hidden=!autoSend;/);
  assert.match(controller,/self\.sendID\.enabled=autoSend&&self\.selected\.count>0;/);
  assert.match(controller,/\[self\.sendID setTitle:\[NSString stringWithFormat:@"Gửi ID \(%lu\)"/);
});

test('Build 166: Send ID relays selected Assignment IDs in original assignment order without closing popup',()=>{
  const controller=menu.slice(menu.indexOf('@implementation APFAssignmentSelectionController'),menu.indexOf('static NSString *APFNotificationMode'));
  const send=controller.slice(controller.indexOf('- (void)sendSelectedIDs {'),controller.indexOf('- (void)skip {'));
  assert.ok(send.length>0);
  assert.match(send,/if\(!\[APFMenu webSocketAutoSendEnabled\]\)return;/);
  assert.match(send,/for\(NSNumber \*oid in self\.ids\)if\(\[self\.selected containsObject:oid\]\)\[ids addObject:oid\];/);
  assert.match(send,/BOOL sent=\[APFMenu sendOrderIDsOverWebSocket:ids\];/);
  assert.match(send,/self\.wsFeedback\.text=sent/);
  assert.doesNotMatch(send,/finish:|dismissViewControllerAnimated|decision\(/,'Send ID must not resolve or close the Assignment popup');
});

test('Build 166: Send ID sits at the top of the Assignment popup above identity/details and uses per-order ticks',()=>{
  const controller=menu.slice(menu.indexOf('@interface APFAssignmentSelectionController'),menu.indexOf('static NSString *APFNotificationMode'));
  const header=controller.indexOf('[main addArrangedSubview:headerRow];');
  const send=controller.indexOf('self.sendID=[self control:@"Gửi ID"');
  const identity=controller.indexOf('UILabel *identity=');
  const pick=controller.indexOf('self.pick=[self control:');
  assert.ok(header>=0&&send>header&&identity>send&&pick>send,'Send ID button must be placed right below the header, before identity and bottom PICK button');
  assert.match(controller,/Tick chọn từng đơn bên dưới để chọn ID cần gửi\./);
  assert.match(controller,/toggleMemberAtIndex:\(NSInteger\)index \{if\(index<0\|\|index>=self\.displayIDs\.count\)return;NSNumber \*oid=self\.displayIDs\[index\];if\(\[self\.selected containsObject:oid\]\)\[self\.selected removeObject:oid\];else \[self\.selected addObject:oid\];\[self updateSelection\];\}/);
  assert.match(controller,/for\(NSNumber \*oid in self\.ids\)if\(\[self\.selected containsObject:oid\]\)\[ids addObject:oid\];/);
  assert.doesNotMatch(controller,/sendSelectedIDs[\s\S]{0,300}addObjectsFromArray:self\.ids|sendSelectedIDs[\s\S]{0,300}\[dismissViewControllerAnimated/);
});

test('Build 166: auto-send OFF guarantees the Send ID button is hidden and inert at every appearance',()=>{
  const controller=menu.slice(menu.indexOf('@interface APFAssignmentSelectionController'),menu.indexOf('static NSString *APFNotificationMode'));
  assert.match(controller,/self\.sendID\.hidden=\!\[APFMenu webSocketAutoSendEnabled\];/);
  assert.match(controller,/self\.wsFeedback\.hidden=self\.sendID\.hidden;/);
  assert.match(controller,/- \(void\)viewWillAppear:\(BOOL\)animated \{\s*\[super viewWillAppear:animated\];\s*BOOL autoSend=\[APFMenu webSocketAutoSendEnabled\];\s*self\.sendID\.hidden=!autoSend;\s*self\.wsFeedback\.hidden=!autoSend;\s*if\(!autoSend\)\{\s*self\.sendID\.enabled=NO;\s*self\.wsFeedback\.text=@"";\s*\}\s*\}/);
  assert.match(controller,/self\.sendID\.enabled=autoSend&&self\.selected\.count>0;/);
  assert.match(controller,/- \(void\)sendSelectedIDs \{\s*if\(!\[APFMenu webSocketAutoSendEnabled\]\)return;/);
  const send=controller.slice(controller.indexOf('- (void)sendSelectedIDs {'),controller.indexOf('- (void)skip {'));
  assert.match(send,/if\(!\[APFMenu webSocketAutoSendEnabled\]\)return;/,'send action must double-check the switch before touching the WebSocket bridge');
});

test('Build 166: TestViewController registers the sender and mirrors the auto-send switch state',()=>{
  assert.match(host,/\[APFMenu setWebSocketAutoSendEnabled:NO\];\s*\[APFMenu setWebSocketOrderSender:\^BOOL\(NSArray<NSNumber \*> \*orderIDs\) \{[\s\S]{0,200}return \[strongSelf sendWebSocketOrderIDs:orderIDs context:@"Assignment"\];/);
  assert.match(host,/self\.wsReceiveModeControl\.enabled = !on;\s*\[APFMenu setWebSocketAutoSendEnabled:on\];/);
  const helper=host.slice(host.indexOf('- (BOOL)sendWebSocketOrderIDs:'),host.indexOf('- (void)wsReceiveModeChanged'));
  assert.ok(helper.length>0);
  assert.match(helper,/\[self\.wsClient sendOrderIDs:orderIDs\]/);
  assert.match(helper,/self\.wsClient\.isConnected/);
  assert.match(helper,/\[self\.wsClient ensureConnected\];/);
  assert.doesNotMatch(helper,/dispatch_after|NSTimer|sleep/);
  assert.match(host,/\[self sendWebSocketOrderIDs:orderIDs context:@"Khớp đơn"\];/);
});
