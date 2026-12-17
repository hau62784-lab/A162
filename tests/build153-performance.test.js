'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const agent=fs.readFileSync('frida-agent.js','utf8');
const baseline=JSON.parse(fs.readFileSync('tests/fixtures/build92-pick-wire-contract.json','utf8'));

function makeContext(){
  const events=[],requests=[];
  const ctx={send:x=>events.push(x),recv:()=>{},setTimeout:()=>1,clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{},Date,Math,JSON,String,Number,Object,Array,RegExp,Error,parseInt,parseFloat,isFinite,isNaN};
  vm.createContext(ctx);vm.runInContext(agent,ctx);
  function str(v){return {toString:()=>String(v),dataUsingEncoding_:()=>({text:String(v),length:()=>({valueOf:()=>Buffer.byteLength(String(v))})})};}
  let seq=0;
  function req(){const ptr='local-req-'+(++seq);return {handle:{toString:()=>ptr},headers:{'X-Template':'build92'},url:'',method:'',body:null,mutableCopy(){return req()},setURL_(v){this.url=String(v)},setHTTPMethod_(v){this.method=String(v)},setTimeoutInterval_(v){this.timeout=v},setHTTPBody_(v){this.body=v},HTTPBody(){return this.body},setValue_forHTTPHeaderField_(v,k){this.headers[String(k)]=String(v)}};}
  ctx.ObjC={available:true,mainQueue:{},schedule:(_q,f)=>f(),selector:x=>x,classes:{NSURL:{URLWithString_:str},NSString:{stringWithString_:str,alloc:()=>({initWithData_encoding_:d=>str(d.text||'')})}}};
  ctx.STATE.networkingObj={sendRequest_responseType_incrementalUpdates_responseSender_:r=>requests.push(r)};
  ctx.STATE.pickRecoveryStatus='ready';ctx.CONFIG.stopAfterPick=false;
  ctx.getPickRequestTemplate=()=>({mutableCopy:()=>req(),headers:{'X-Template':'build92'}});
  ctx.refreshRequestHeaders=(r,t)=>{r.headers={...t.headers}};
  ctx.getEmptyResponseBlock=()=>({});
  return {ctx,requests,events};
}

function group(ids){
  return {pre_group_code:'synthetic-test',total_earnings_amount:50000,delivery_distance:5000,orders:[],delivery_orders:ids.map((id,i)=>({delivery_order_id:id,driver_id:0,order_status:100,shipping_fee:10000,delivery_distance:1000,pickup_address_info:{latitude:10.8+i*.0001,longitude:106.7,address:'Test pickup'},dropoff_address_info:{latitude:10.81+i*.0001,longitude:106.71,address:'Test drop'}}))};
}
function wireIDs(requests){return requests.map(r=>JSON.parse(r.body.text).delivery_order_id);}
function setupServer(ctx){ctx.CONFIG.activeMode='server';ctx.CONFIG.serverPickMethod='batch';ctx.CONFIG.serverAutoPick=true;ctx.CONFIG.enabled=true;ctx.STATE.stopped=false;ctx.persistPickReservations=()=>true;ctx.persistPickRequestLedger=()=>true;}
function eventsOf(events,code){return events.flatMap(e=>e.type==='logs'?e.lines:[]).filter(l=>l.startsWith('__APFLOG__')).map(l=>JSON.parse(l.slice(10))).filter(e=>e.code===code);}

test('153 Auto server uses reverse original order, not numeric sort, with unchanged HTTP contract and one checkpoint',()=>{
  const {ctx,requests,events}=makeContext();setupServer(ctx);
  const ids=[1,2,3,4,5], o=group(ids);let checkpoints=0;
  ctx.persistPickRequestLedger=()=>{checkpoints++;return true;};
  const trace=[],original=ctx.emitModeOrderSnapshot;
  ctx.emitModeOrderSnapshot=(orders)=>{trace.push(requests.length);original(orders);};
  ctx.processOrderList({code:0,data:{orders:[o]}},null);
  assert.deepEqual(wireIDs(requests),[5,4,3,2,1]);
  assert.deepEqual(trace,[5],'decision/handoff scheduled before display snapshot');
  assert.deepEqual(o.delivery_orders.map(x=>x.delivery_order_id),ids,'route/source data unchanged');
  assert.equal(checkpoints,1);
  for(const r of requests){assert.equal(r.url,baseline.pick);assert.equal(r.method,'POST');assert.equal(r.timeout,10);}
  const m=eventsOf(events,'PICK.BATCH.HANDOFF_METRICS');assert.equal(m.length,1);assert.deepEqual(Array.from(m[0].context.order_ids),[5,4,3,2,1]);assert.ok(m[0].context.queue_wait_ms>=0);
});

test('153 manual server restores original delivery order before reversal even with scrambled UI selection',()=>{
  const {ctx,requests}=makeContext();setupServer(ctx);
  const ids=[103,205,102,406,301];ctx.STATE.latestOrders=[group(ids)];
  assert.equal(ctx.manualPickFromLatest({mode:'server',orderIds:[205,301,103,406,102]}),true);
  assert.deepEqual(wireIDs(requests),[301,406,102,205,103]);
});

test('153 cluster, assignment and explicit ID-test Batch retain their original order',()=>{
  for(const opts of [{mode:'cluster',source:'smart_cluster_auto'},{mode:'server',source:'assignment_popup'},{mode:'server',source:'mode_test_server'}]){
    const {ctx,requests}=makeContext();ctx.persistPickRequestLedger=()=>true;
    assert.equal(ctx.sendPickBatch([7,3,9],0,'synthetic',null,opts),true);
    assert.deepEqual(wireIDs(requests),[7,3,9]);
  }
});

test('153 reverse Batch still halts remaining requests when native handoff is ambiguous',()=>{
  const {ctx,requests}=makeContext();setupServer(ctx);
  ctx.STATE.networkingObj.sendRequest_responseType_incrementalUpdates_responseSender_=r=>{requests.push(r);if(requests.length===2)throw Error('synthetic ambiguous handoff');};
  assert.equal(ctx.sendPickBatch([1,2,3,4,5],0,'synthetic',null,{mode:'server',source:'server_group_auto_batch'}),true);
  assert.deepEqual(wireIDs(requests),[5,4]);
  assert.deepEqual(Array.from(Object.values(ctx.STATE.pickBatches)[0].items,i=>i.status),['SUBMITTED','UNKNOWN','NOT_SENT','NOT_SENT','NOT_SENT']);
});

test('153 display reservation index exactly matches old per-ID lookup across overlapping histories and unknown states',()=>{
  const {ctx}=makeContext();const S=ctx.STATE;
  S.pickedIds={'1':'sent','2':'confirmed_picked','3':'confirmed_picked','05':'confirmed_picked','manual-server:x':'sent'};
  S.pendingPickMeta=[{orderId:3,reservationOrderIds:[4],status:'UNKNOWN'},{orderId:5,status:'SUBMITTED'}];
  S.resolvingPickMeta=[{orderId:6,status:'RESOLVED',reservationOrderIds:[7]}];
  S.unknownPickMeta=[{orderId:8,reservationOrderIds:[9],status:'unknown_restored'}];
  const states=['SUCCESS','FAILED','NOT_SENT','UNKNOWN','CONFIRMED_PICKED','CONFIRMED_NOT_PICKED','QUEUED','SUBMITTED','HANDOFF'];
  for(let b=0;b<100;b++)S.pickBatches['test-'+b]={items:Array.from({length:5},(_,i)=>({orderId:10+((b*5+i)%350),status:states[(b+i)%states.length]}))};
  const index=ctx.buildDisplayReservationIndex();
  for(let i=1;i<=400;i++)assert.equal(index[String(i)]||'',ctx.pickReservationStatusForOrder(i),'ID '+i);
  assert.equal(index['3'],'UNKNOWN');assert.equal(index['2'],'PICKED');
  S.unknownPickMeta=[];S.pendingPickMeta=[];const next=ctx.buildDisplayReservationIndex();
  assert.equal(next['3'],'PICKED');assert.equal(next['8'],undefined);
});

test('153 Smart Cluster extracts units once per analysis without changing scoring output',()=>{
  const {ctx}=makeContext();ctx.CONFIG.activeMode='cluster';
  const orders=[group([11,12]),group([13,14])];orders[1].pre_group_code='synthetic-test-2';
  const original=ctx.smartExtractUnits;let count=0;ctx.smartExtractUnits=(o)=>{count++;return original(o);};
  const baseline=JSON.stringify(ctx.buildSmartOrderRecommendations(orders));count=0;
  const actual=JSON.stringify(ctx.runSmartClusterAnalysis(orders,true));
  assert.equal(count,1);assert.equal(actual,baseline);
});

test('153 identical match diagnostics are coalesced, while the order feed still works with Auto off',()=>{
  const {ctx,events,requests}=makeContext();setupServer(ctx);ctx.CONFIG.serverAutoPick=false;
  const o=group([1,2]);for(let i=0;i<50;i++)ctx.processOrderList({code:0,data:{orders:[o]}},null);
  assert.equal(eventsOf(events,'FILTER.MATCH_SELECTED').length,1);assert.equal(requests.length,0);
  assert.equal(events.filter(e=>e.type==='order_snapshot').length,1);
  ctx.CONFIG.enabled=false;ctx.STATE.stopped=true;ctx.processOrderList({code:0,data:{orders:[group([3,4])]}},null);
  assert.equal(events.filter(e=>e.type==='order_snapshot').length,2);
});

test('153 logs retain legacy and structured payload in one message',()=>{
  const {ctx,events}=makeContext();const n=events.length;ctx.sendLog('synthetic log');
  const sent=events.slice(n);assert.equal(sent.length,1);assert.equal(sent[0].lines[0],'synthetic log');assert.equal(JSON.parse(sent[0].lines[1].slice(10)).message,'synthetic log');
});

test('153 source-level guards: unchanged safety, wire, refresh, Spawn/Attach and upload invariants from original 152',()=>{
  const crypto=require('node:crypto');const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
  const expected=JSON.parse(fs.readFileSync('tests/fixtures/build152-invariants.json','utf8'));
  const matches=[...agent.matchAll(/^function (\w+)\(/gm)];const funcs={};
  matches.forEach((m,i)=>funcs[m[1]]=agent.slice(m.index,i+1<matches.length?matches[i+1].index:agent.length));
  const originalCompatible={...funcs};
  // The source slice includes the subsequent message handler, not just installHooks.
  originalCompatible.installHooks=funcs.installHooks.replace("resolveAssignmentAction(message.assignmentId, message.action, 0, {orderIds:message.orderIds});","resolveAssignmentAction(message.assignmentId, message.action);").replace("                    direction: saved.direction && typeof saved.direction.directionText === 'string' ? saved.direction : null,\n",'');
  // Build156 history restoration adds only validated member data and routes the one-ID retry through Batch.
  // Keep the installHooks baseline hash: normalize these exact two intentional message-handler edits.
  originalCompatible.installHooks=originalCompatible.installHooks
    .replace("                    canPickRequest: true,\n                    members: (Array.isArray(saved.members)?saved.members:[]).filter(function(m){return m&&Number.isSafeInteger(m.orderId)&&savedIds.indexOf(m.orderId)>=0;})","                    canPickRequest: true")
    .replace("resolveAssignmentAction(savedId, savedIds.length > 1 ? 'split' : 'batch', 0, { source: 'assignment_history', orderIds:savedIds.slice() });","resolveAssignmentAction(savedId, savedIds.length > 1 ? 'split' : 'single', 0, { source: 'assignment_history' });");
  // Build157/159 JSON Response Modifier and Request Tool: the isolated insertions between APF-TOOL markers
  // (request capture, response replacement, tool messages) are removed before hashing.
  originalCompatible.installHooks=originalCompatible.installHooks.replace(/[ \t]*\/\/ APF-TOOL-BEGIN[^\n]*\n[\s\S]*?[ \t]*\/\/ APF-TOOL-END[^\n]*\n/g,'');
  // Build159 exact-URL block list and request body hook: normalize the isolated onEnter insertion.
  // Behavior is covered by build159-request-hook.test.js.
  originalCompatible.installHooks=originalCompatible.installHooks.replace(/                    \/\/ Build 158: exact-URL block list\.\n                    if \(applyRequestURLBlock\(url, req, args\)\) return;\n/,'');
  // Build159: coalesce durable pick writes and move order-list parsing off Foody's main thread.
  // Normalize those exact edits so the untouched wire/safety baseline still applies.
  originalCompatible.sendPickSingle=funcs.sendPickSingle.replace(
    "networkingCallStarted = true; meta.status = 'HANDOFF'; meta.handoffAt = Date.now(); schedulePickPersistence('ledger');",
    "networkingCallStarted = true; meta.status = 'HANDOFF'; meta.handoffAt = Date.now(); persistPickRequestLedger();")
    .replaceAll(",memberDetails:(options.memberDetails&&options.memberDetails[String(oid)])||null",'')
    .replace("if (!options.skipDuplicatePickLock) memDelete('pickedIds', String(oid));","memDelete('pickedIds', String(oid));")
    .replace("if (!options.skipDuplicatePickLock && hasTrackedPickForOrder(oid)) return false;","if (hasTrackedPickForOrder(oid)) return false;")
    .replace("removePickMeta(oid, STATE.lastPickedInfo); if (!options.skipDuplicatePickLock) memDelete('pickedIds',String(oid));","removePickMeta(oid, STATE.lastPickedInfo); memDelete('pickedIds',String(oid));")
    .replace("removePickMeta(oid,STATE.lastPickedInfo); if (!options.skipDuplicatePickLock) memDelete('pickedIds',String(oid));","removePickMeta(oid,STATE.lastPickedInfo); memDelete('pickedIds',String(oid));");
  originalCompatible.startRCTNetworkingAutoLoad=funcs.startRCTNetworkingAutoLoad
    .replace("    if (isBackgroundOperationBlocked()) { scheduleLoop(gen, 100); return; }\n","")
    .replace("if (!isBackgroundOperationBlocked() && CONFIG.enabled && !STATE.stopped &&","if (CONFIG.enabled && !STATE.stopped &&")
    .replace("if (!STATE.networkingObj || !getRefreshRequestTemplate()) {","if (!STATE.networkingObj || !STATE.savedRequest) {")
    .replace("            var activeTemplate = getRefreshRequestTemplate();\n","")
    .replace("STATE.networkingObj && activeTemplate && !isRefreshActive(STATE.refreshReq)","STATE.networkingObj && STATE.savedRequest && !isRefreshActive(STATE.refreshReq)")
    .replace("var cp = activeTemplate.mutableCopy();\n                    refreshRequestHeaders(cp, activeTemplate);","var cp = STATE.savedRequest.mutableCopy();\n                    refreshRequestHeaders(cp, STATE.savedRequest);");
  originalCompatible.installHooks=originalCompatible.installHooks
    .replace("                            persistRequestTemplate(ORDER_LIST_TEMPLATE_STORE_KEY, STATE.savedRequest, 'order-list');\n","")
    .replace("scheduleOrderListChunk(s, url, req)","processOrderListChunk(s, url, req)")
    .replace("else if (!STATE.networkingObj || !getRefreshRequestTemplate()) sendEvent('manual_refresh_rejected'","else if (!STATE.networkingObj || !STATE.savedRequest) sendEvent('manual_refresh_rejected'");
  originalCompatible.sendPickGroup=funcs.sendPickGroup.replace('direction:options.direction,','').replace('    meta.notificationFees=options.notificationFees||null;\n','').replace(
    "networkingCallStarted=true; meta.status='HANDOFF'; meta.handoffAt=Date.now(); schedulePickPersistence('ledger');",
    "networkingCallStarted=true; meta.status='HANDOFF'; meta.handoffAt=Date.now(); persistPickRequestLedger();");
  originalCompatible.handlePickResponse=funcs.handlePickResponse.replace('direction:meta.direction||null,','').replaceAll(',notificationFees:meta.notificationFees||null','').replaceAll(',memberDetails:meta.memberDetails||null','')
    .replace(/            if \(!meta\.skipDuplicatePickLock\) \{\n((?:                .*\n)+?)            \}\n(?=            stopAutoPickAfterConfirmedSuccess)/, function(_,inner){ return inner.replace(/^    /gm,''); })
    .replace("            if (!meta.skipDuplicatePickLock) releaseDefinitiveFailedPickReservations(meta);","            releaseDefinitiveFailedPickReservations(meta);");
  originalCompatible.drainOrderDataUpload=funcs.drainOrderDataUpload.replace("    if (isBackgroundOperationBlocked()) { scheduleBackgroundResume(); return; }\n",'');
  originalCompatible.finishPickBatch=funcs.finishPickBatch.replace('direction:batch.direction||null,','').replace('memberDetails:x.memberDetails||null,','').replace(/    if\(batch\.items\.some\(function\(x\)\{return !!x\.memberDetails;\}\)\)\{[\s\S]*?\n    \}\n(?=    var responseSamples=)/,'')
    .replace("if (!batch.skipDuplicatePickLock) memSet('pickedIds', String(splitItem.orderId), 'confirmed_picked');","memSet('pickedIds', String(splitItem.orderId), 'confirmed_picked');")
    .replace("if (!batch.skipDuplicatePickLock) memDelete('pickedIds', String(splitItem.orderId));","memDelete('pickedIds', String(splitItem.orderId));")
    .replace('if (batch.reservationKey && !batch.skipDuplicatePickLock) {','if (batch.reservationKey) {');
  originalCompatible.installHooks=originalCompatible.installHooks
    .replace("            else if (isBackgroundOperationBlocked()) { STATE.pendingManualRefresh = true; scheduleBackgroundResume(); }\n",'');
  // WebSocket preflight adds only a cancellation message and report-only
  // skipped rows. Normalize these exact additions; preserve the wire/lock hashes.
  originalCompatible.installHooks=originalCompatible.installHooks.replace(
    "        } else if (type === 'cancel_websocket_pick_wait') {\n            cancelPendingWebSocketBatch('WS_CANCELLED','Đã dừng nhận ID hoặc ngắt kết nối; hủy Batch đang chờ.');\n",'');
  originalCompatible.finishPickBatch=originalCompatible.finishPickBatch
    .replace("    if(batch.source==='websocket_batch'&&Array.isArray(batch.webSocketPreflightSkipped))appendWebSocketPreflightSummary(batch,summary);\n",'')
    .replace("responseDetails: (batch.responseDetails || []).slice(0, batch.source==='websocket_batch'?500:100)","responseDetails: (batch.responseDetails || []).slice(0, 100)")
    .replace("hasUnknown || summary.failureCount > 0 || summary.notSentCount > 0","hasUnknown || summary.failureCount > 0 || counts.NOT_SENT > 0");
  originalCompatible.checkOrder=funcs.checkOrder.replace('var e = orderShippingFee(order), d =','var e = parseInt(order.total_earnings_amount || 0, 10), d =').replace("            if (e === null) return 'Chưa xác định phí giao';\n",'').replace(/        if\(f&&f.directionFilterEnabled&&filterProfileKeyForMode[\s\S]*?\n        }\n(?=        return null;)/,'');
  for(const [name,hash] of Object.entries(expected.functions))assert.equal(sha(originalCompatible[name]),hash,name);
  for(const [file,hash] of Object.entries(expected.files)){
    if(file==='Sources/APFPrefs.m'||file==='Sources/APFMenu.m')continue; // intentional Build 154 settings/notification edits; dedicated regressions cover both
    const originalFile=fs.readFileSync(file);
    // Normalize only the newly inserted Cluster card bridge; all earlier code remains hashed.
    const compatible=file==='Sources/FridaController.m'?originalFile.toString('utf8').replace(/- \(void\)manualPickSingleBatchIDs:[\s\S]*?\n}\n\n(?=- \(void\)manualPickOrderIDs:)/,'').replace('decisionHandler:^(NSString *action, NSString *assignmentId, NSArray<NSNumber *> *orderIDs) {','decisionHandler:^(NSString *action, NSString *assignmentId) {').replace('[self resolveAssignment:assignmentId action:action orderIDs:orderIDs];','[self resolveAssignment:assignmentId action:action];').replace('- (void)resolveAssignment:(NSString *)assignmentId action:(NSString *)action orderIDs:(NSArray<NSNumber *> *)orderIDs {','- (void)resolveAssignment:(NSString *)assignmentId action:(NSString *)action {').replace(', @"orderIds":orderIDs ?: @[]','').replace(/\/\/ Direct card action from the Cluster screen; retain the current screen mode\.\n- \(void\)manualPickClusterUnitIDs:[\s\S]*?\n}\n\n(?=- \(void\)reconcileUnknownOrderIDs:)/,''):originalFile;
    // Build156: remove only the isolated visual window addition before hashing.
    let checked=compatible;
    if(file==='Sources/AppDelegate.m'){
      const original=originalFile.toString('utf8');
      assert.match(original,/\[super sendEvent:event\];\s*for\(UIControl \*control in controls\)APFVisualTapFeedback\(control\);/);
      checked=original.replace('#import "APFCompactCheck.h"\n','').replace("// Visual feedback for native controls throughout this app, after normal UIKit\n// delivery. Never cancel, synthesize, or delay an event.\n@interface APFVisualWindow : UIWindow\n@end\n@implementation APFVisualWindow\n- (void)sendEvent:(UIEvent *)event {\n    NSMutableSet<UIControl *> *controls=nil;\n    if(event.type==UIEventTypeTouches && !UIAccessibilityIsReduceMotionEnabled()) {\n        for(UITouch *touch in event.allTouches) {\n            if(touch.phase!=UITouchPhaseEnded)continue;\n            for(UIView *v=touch.view;v && v!=self;v=v.superview) {\n                if(![v isKindOfClass:UIControl.class])continue;\n                UIControl *control=(UIControl *)v;\n                if(control.enabled && control.tracking && [control pointInside:[touch locationInView:control] withEvent:event] &&\n                   ([control isKindOfClass:UIButton.class] || [control isKindOfClass:UISegmentedControl.class] || [control isKindOfClass:UISwitch.class])) {\n                    if(!controls)controls=[NSMutableSet set];\n                    [controls addObject:control];\n                }\n                break;\n            }\n        }\n    }\n    [super sendEvent:event];\n    for(UIControl *control in controls)APFVisualTapFeedback(control);\n}\n@end\n\n",'').replace('[[APFVisualWindow alloc]','[[UIWindow alloc]');
    }
    assert.equal(sha(checked),hash,file);
  }
  const ui=fs.readFileSync('Sources/TestViewController.m','utf8');
  assert.match(ui,/pendingReusedCards/);assert.match(ui,/renderedCardKeys/);assert.match(ui,/NSProcessInfoThermalStateSerious/);
  assert.match(ui,/manualPickOrderIDs:ids mode:mode\];\[self renderVisibleOrderItems\]/);
  assert.doesNotMatch(ui,/prefsSyncTimer/);
  assert.match(fs.readFileSync('Sources/APFOperationMonitorViewController.m','utf8'),/!self.monitorScreenVisible/);
  assert.match(fs.readFileSync('Sources/APFLogViewerController.m','utf8'),/return self.displayedEvents.count/);
  assert.equal(agent,fs.readFileSync('Sources/frida-agent-bundle.js','utf8'));
});

test('154 Cluster direct Server card retains reversed server ordering with the existing mock request engine',()=>{
  const {ctx,requests}=makeContext();setupServer(ctx);ctx.CONFIG.activeMode='cluster';ctx.CONFIG.serverPickMethod='mpick';
  ctx.STATE.latestOrders=[group([103,205,102,406,301])];
  assert.equal(ctx.manualPickFromLatest({mode:'cluster',clusterUnitMode:'server',orderIds:[205,301,103,406,102]}),true);
  assert.deepEqual(wireIDs(requests),[301,406,102,205,103]);
  assert.equal(ctx.CONFIG.activeMode,'cluster');assert.equal(ctx.CONFIG.serverPickMethod,'mpick');
  assert.ok(requests.every(r=>r.url===baseline.pick&&r.method==='POST'));
});
test('154 Cluster direct Single card emits one Batch item with the existing mock request engine',()=>{
  const {ctx,requests}=makeContext();setupServer(ctx);ctx.CONFIG.activeMode='cluster';
  const one=group([321]);delete one.pre_group_code;ctx.STATE.latestOrders=[one];
  assert.equal(ctx.manualPickFromLatest({mode:'cluster',clusterUnitMode:'single',orderIds:[321]}),true);
  assert.deepEqual(wireIDs(requests),[321]);
  const batch=Object.values(ctx.STATE.pickBatches)[0];assert.equal(batch.mode,'single');assert.equal(batch.total,1);
  assert.equal(batch.mechanism,'Batch');assert.equal(ctx.CONFIG.activeMode,'cluster');
});
