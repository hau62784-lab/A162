'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = p => fs.readFileSync(p,'utf8');
const monitor = read('Sources/APFOperationMonitor.m');
const ui = read('Sources/APFOperationMonitorViewController.m');
const menu = read('Sources/APFMenu.m');
const logger = read('Sources/APFLogManager.m');
const logHeader = read('Sources/APFLogManager.h');
const delegate = read('Sources/AppDelegate.m');
const agent = read('frida-agent.js');
const bundle = read('Sources/frida-agent-bundle.js');

test('Full Monitor clear deletes actual Batch/PICK/Upload stores, not just hiding IDs',()=>{
  const from = monitor.indexOf('- (NSDictionary<NSString *,NSNumber *> *)clearAllMonitorHistory {');
  const to = monitor.indexOf('\n- (NSArray<NSDictionary *> *)markBatchesInterruptedOnLaunch',from);
  const method = monitor.slice(from,to);
  assert.ok(method.length>200);
  for (const key of ['kAPFBatchMonitorStoreKey','kAPFUploadMonitorStoreKey','kAPFPickLatencyStoreKey','kAPFDismissedBatchMonitorIDsKey']) {
    assert.match(method,new RegExp('removeObjectForKey:'+key));
  }
  assert.doesNotMatch(method,/setObject:dismissed forKey:kAPFDismissedBatchMonitorIDsKey/);
  assert.match(method,/remainingBatches = \[self arrayForKey:kAPFBatchMonitorStoreKey\]\.count/);
  assert.match(method,/previousBatches >= remainingBatches \? previousBatches - remainingBatches : 0/);
  assert.match(method,/@"diskSyncSucceeded"/);
  assert.match(ui,/clearFinishedUnknownMonitorHistory/);
  assert.match(menu,/@"retainedActive"/);
  assert.match(menu,/@"AutoPickPro_UploadMonitor_V1"/);
  assert.match(ui,/Không có lịch sử để xóa/);
  assert.doesNotMatch(ui,/dismissAllUnknownRecordsFromMonitor/);
});

test('Launch/termination purge owned logs, but entering background does not erase active session',()=>{
  assert.match(logHeader,/purgeLogsFromPreviousSession/);
  assert.match(logHeader,/purgeLogsForTermination/);
  assert.match(delegate,/didFinishLaunchingWithOptions:[\s\S]*?purgeLogsFromPreviousSession/);
  const bg=delegate.slice(delegate.indexOf('- (void)applicationDidEnterBackground:'),delegate.indexOf('- (void)applicationWillEnterForeground:'));
  assert.doesNotMatch(bg,/purgeLogsForTermination|purgeLogsFromPreviousSession|resetSessionPickState/);
  assert.match(delegate,/applicationWillTerminate:[\s\S]*?purgeLogsForTermination/);
  assert.doesNotMatch(delegate.slice(delegate.indexOf('- (void)applicationWillTerminate:')), /\[self appLog:/);
  for(const name of ['current.jsonl','archive-','app_lifecycle.log','AutoPick-Logs-','autopick.log']) assert.ok(logger.includes(name),name);
  assert.doesNotMatch(logger.slice(logger.indexOf('- (void)purgeKnownLogFilesOnIOQueue'),logger.indexOf('- (void)purgeLogsFromPreviousSession')),/removeItemAtPath:temp\]/);
  assert.match(logger,/if \(self\.shutdownPurging\) return/);
});

test('Correct /pick and /mpick provenance identifies response group, not fake per-delivery response IDs',()=>{
  assert.equal(agent,bundle,'Agent code must match bundled Agent');
  const events=[];
  const ctx={send:x=>events.push(x),recv:()=>{},Date,Math,JSON,String,Object,Array,Number,parseInt,isNaN,isFinite,Error,RegExp,
    setTimeout:()=>1,clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{}};
  vm.createContext(ctx); vm.runInContext(agent,ctx);
  function task(id,requestId) {
    ctx.ObjC={selector:s=>s,classes:{NSString:{stringWithString_:s=>({toString:()=>String(s)})}}};
    return {respondsToSelector_:()=>true,currentRequest:()=>({
      HTTPBody:()=>JSON.stringify(id>0?{delivery_order_id:id}:{pre_group_code:'GROUP-SERVER',delivery_order_ids:[9999999,8888888]}),
      valueForHTTPHeaderField_:name=>String(name)==='X-AutoPick-Request-ID'?{toString:()=>requestId}:null
    })};
  }
  function add(id,ids,requestId,mechanism) {
    ctx.STATE.pendingPickMeta=[];ctx.STATE.resolvingPickMeta=[];ctx.STATE.unknownPickMeta=[];
    ctx.STATE.pendingPickResponses=1;ctx.STATE.isBusy=true;ctx.STATE.pickBatches={};ctx.STATE.pickBatchOrder=[];
    ctx.STATE.activePickBatch=null;ctx.STATE.pickedIds={};events.length=0;
    const meta={requestId,orderId:id,info:'Đơn #'+id,reservationOrderIds:ids,requestId,
      mechanism,mode:mechanism==='MPICK'?'server':'single',source:'mode_test_'+(mechanism==='MPICK'?'server':'single'),
      createdAt:Date.now()-200,status:'SUBMITTED',submittedAt:Date.now()-100,handoffAt:Date.now()-90,orderCount:ids.length||1};
    if (mechanism==='MPICK') { meta.preGroupCode='GROUP-SERVER'; meta.wireRegisteredAt=Date.now(); }
    meta.wireRegisteredAt=Date.now();
    ctx.STATE.pendingPickMeta.push(meta);
    return meta;
  }
  function eventsOf(type) {return events.filter(x=>x.type===type);}
  function structured(code) {return events.flatMap(x=>x.type==='logs'?(x.lines||[]):[])
    .filter(x=>x.startsWith('__APFLOG__')).map(x=>JSON.parse(x.slice(10))).filter(x=>x.code===code);}

  add(9999999,[9999999],'REQ-ONE','/pick');
  ctx.handlePickResponse('{"msg":"success","code":0,"data":null}',task(9999999,'REQ-ONE'));
  const single=eventsOf('pick_success')[0];assert.ok(single,'/pick code zero must succeed with data null');
  assert.equal(single.orderId,9999999);
  assert.equal(single.deliveryIdSource,'outgoing_request_metadata');
  assert.equal(single.serverGroupCode,'');
  const slog=structured('PICK.RESPONSE.SUCCESS')[0];assert.ok(slog);
  assert.equal(slog.context.order_id,9999999);
  assert.equal(slog.context.delivery_id_source,'outgoing_request_metadata');
  assert.equal(slog.context.response_has_delivery_ids,false);

  add(8888888,[8888888],'REQ-FAIL','/pick');
  ctx.handlePickResponse('{"msg":"invalid order","code":3204,"data":null}',task(8888888,'REQ-FAIL'));
  const fail=eventsOf('pick_failed')[0];assert.ok(fail);
  assert.equal(fail.responseCode,3204);assert.equal(fail.responseMessage,'invalid order');
  const flog=structured('PICK.RESPONSE.FAILED')[0];assert.equal(flog.context.response_code,3204);
  assert.equal(flog.context.delivery_id_source,'outgoing_request_metadata');

  add(0,[9999999,8888888],'REQ-GROUP','MPICK');
  ctx.handlePickResponse('{"msg":"success","code":0,"data":{"group_code":"D14851312013","group_id":187445485}}',task(0,'REQ-GROUP'));
  const group=eventsOf('pick_success')[0];assert.ok(group);
  assert.equal(group.orderId,0,'MPICK response must not invent a per-order ID');
  assert.equal(group.serverGroupCode,'D14851312013');assert.equal(group.serverGroupId,187445485);
  assert.deepEqual(Array.from(group.requestDeliveryOrderIds),[9999999,8888888]);
  const glog=structured('PICK.RESPONSE.SUCCESS')[0];assert.ok(glog);
  assert.equal(glog.context.server_group_code,'D14851312013');
  assert.equal(glog.context.server_group_id,187445485);
  assert.equal(glog.context.response_has_delivery_ids,false);
  assert.equal(glog.context.delivery_id_source,'outgoing_request_metadata');
  assert.match(menu,/Group code \(response\)/);
  // Technical provenance remains in structured logs, not in customer-facing notifications.
  assert.match(menu,/@"delivery_id_source":deliverySource/);
  assert.match(menu,/@"request_delivery_order_ids":resolvedIDs/);
  assert.doesNotMatch(menu, /appendString:@"\nDelivery ID lấy từ request gửi/);
  assert.doesNotMatch(menu, /appendString:@"\nDelivery ID thành viên lấy từ request MPICK/);
});
