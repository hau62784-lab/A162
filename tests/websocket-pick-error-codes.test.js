'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const source=fs.readFileSync('frida-agent.js','utf8');
const menu=fs.readFileSync('Sources/APFMenu.m','utf8');
const host=fs.readFileSync('Sources/TestViewController.m','utf8');
const controller=fs.readFileSync('Sources/FridaController.m','utf8');
function extract(first,last){
  const start=source.indexOf(first),end=source.indexOf(last,start);
  assert.ok(start>=0&&end>start);
  return source.slice(start,end);
}
const preflight=extract('function webSocketNotSentItem','function manualPickFromLatest');
const decorate=extract('function appendWebSocketPreflightSummary','function finishPickBatch');
const listHandler=extract('function processOrderList(','function clearLoopTimer');
const plain=x=>JSON.parse(JSON.stringify(x));
const row=(id,extra={})=>({orderId:id,available:true,totalPrice:1,...extra});

function harness({snapshot=[row(123)],busy=false,reserved=[],batchReserved=false,initOK=true,created=false}={}){
  const events=[],calls=[],pickedIds=Object.create(null),timers=new Map();
  let clock=10000,timerID=0,operationBusy=busy;
  if(batchReserved)pickedIds['websocket-batch:123']='sent';
  const context={
    STATE:{latestOrders:snapshot,pickedIds,emptyOrderListSent:false},CONFIG:{activeMode:'single',enabled:false},
    Date:{now:()=>clock},setTimeout:fn=>{const id=++timerID;timers.set(id,fn);return id;},safeClearTimeout:id=>timers.delete(id),
    sendEvent:(type,payload)=>events.push({type,payload:plain(payload)}),
    sendLogThrottled:()=>{},clearRefreshBackoff:()=>{},emitModeOrderSnapshot:()=>{},
    isPickOperationBusy:()=>operationBusy,
    buildSingleDisplay:orders=>orders,buildDisplayReservationIndex:()=>({}),
    isPickOrderReserved:id=>reserved.includes(id),
    memSet:(store,key,value)=>{pickedIds[key]=value;},
    memDelete:(store,key)=>{delete pickedIds[key];},
    nullableTotal:rows=>rows.length,sendPickBatch:(...args)=>{
      calls.push(args);
      if(created)args[4].webSocketBatchCreated=true;
      return initOK;
    }
  };
  vm.createContext(context);vm.runInContext(preflight+'\n'+decorate+'\n'+listHandler,context);
  const run=code=>vm.runInContext(code,context);
  return {
    events,calls,pickedIds,context,timers,
    submit(ids){context.message={orderIds:ids};return run('manualWebSocketBatchFromLatest(message)');},
    refresh(orders,code=0){context.input={code,data:{orders}};run('processOrderList(input,null)');},
    setBusy(x){operationBusy=x;},
    summary(){return events.filter(x=>x.type==='pick_batch_summary').at(-1)?.payload;},
    submitted(){return plain(calls.at(-1)?.[0]??[]);},
    decorate(batch,summary){context.batch=batch;context.summary=summary;run('appendWebSocketPreflightSummary(batch,summary)');return plain(summary);}
  };
}
function assertSkipped(summary,ids,code){
  assert.ok(summary);assert.equal(summary.totalCount,ids.length);assert.equal(summary.notSentCount,ids.length);
  assert.equal(summary.successCount,0);assert.equal(summary.failureCount,0);assert.equal(summary.pendingResponseCount,0);
  assert.deepEqual(summary.items.map(x=>x.orderId),ids);
  assert.ok(summary.items.every(x=>x.status==='NOT_SENT'&&x.preflight===true&&x.errorCode===code&&!Object.hasOwn(x,'responseCode')));
}
test('One ID goes through the existing Batch engine immediately even without a snapshot',()=>{
  const h=harness({snapshot:null});assert.equal(h.submit([456]),true);assert.deepEqual(h.submitted(),[456]);
  assert.equal(h.calls.length,1);assert.equal(h.timers.size,0);
  assert.equal(h.calls[0][2],'WebSocket Batch');assert.equal(h.calls[0][4].source,'websocket_batch');
  assert.equal(h.calls[0][4].mechanism,'Batch');assert.equal(h.calls[0][1],0);
  assert.ok(!h.events.some(x=>x.type==='websocket_pick_waiting'));
});
test('One ID absent from the latest snapshot is still submitted at once with no wait',()=>{
  const h=harness();assert.equal(h.submit([456]),true);assert.deepEqual(h.submitted(),[456]);
  assert.equal(h.calls.length,1);assert.equal(h.timers.size,0);
  assert.deepEqual(plain(h.calls[0][4].webSocketPreflightSkipped),[]);
});
test('Multiple IDs enter one Batch immediately, in received order, including IDs absent from snapshot',()=>{
  const ids=[456,123,789],h=harness({snapshot:[row(123)]});
  assert.equal(h.submit(ids),true);assert.deepEqual(h.submitted(),ids);assert.equal(h.calls.length,1);
  assert.equal(h.timers.size,0);
  assert.deepEqual(Object.keys(plain(h.calls[0][3])),['123']);
  assert.deepEqual(Object.keys(plain(h.calls[0][4].memberDetails)),['123']);
  assert.equal(h.calls[0][1],0,'unknown members make total price 0');
});
test('A later list refresh never adds a second submit or timer',()=>{
  const h=harness();assert.equal(h.submit([456]),true);
  h.refresh([row(456)]);assert.equal(h.calls.length,1);assert.equal(h.timers.size,0);
});
test('Busy or unresolved global PICK lock prohibits all new requests',()=>{
  const h=harness({busy:true});assert.equal(h.submit([123,456]),false);
  assertSkipped(h.summary(),[123,456],'WS_PICK_BUSY');assert.equal(h.calls.length,0);
});
test('Reservation and unavailable checks remain in place for each ID present in the snapshot',()=>{
  const h=harness({snapshot:[row(123),row(456,{available:false,safetyReasons:['Đã có tài xế']}),row(789,{reserved:true,reservationStatus:'UNKNOWN'})]});
  h.submit([123,456,789]);assert.deepEqual(h.submitted(),[123]);
  assert.deepEqual(plain(h.calls[0][4].webSocketPreflightSkipped).map(x=>[x.orderId,x.errorCode]),[[456,'WS_ORDER_UNAVAILABLE'],[789,'WS_ORDER_RESERVED']]);
  assert.ok(!h.pickedIds['456']&&!h.pickedIds['789']);
});
test('An absent but already reserved ID stays protected and is not sent',()=>{
  const h=harness({reserved:[456]});h.submit([456]);
  assertSkipped(h.summary(),[456],'WS_ORDER_RESERVED');assert.equal(h.calls.length,0);assert.equal(h.timers.size,0);
});
test('Duplicate reservation for same validated Batch is not overwritten',()=>{
  const h=harness({batchReserved:true});h.submit([123]);
  assertSkipped(h.summary(),[123],'WS_BATCH_RESERVED');assert.equal(h.calls.length,0);assert.equal(h.pickedIds['websocket-batch:123'],'sent');
});
test('Initialization failure rolls back only new reservations and reports not-sent codes',()=>{
  const h=harness({initOK:false,snapshot:[row(123)]});h.submit([123,456]);
  assert.equal(h.calls.length,1);assert.equal(h.summary().totalCount,2);assert.equal(h.summary().notSentCount,2);
  assert.deepEqual(h.summary().items.map(x=>[x.orderId,x.errorCode]),[[123,'WS_BATCH_INIT_FAILED'],[456,'WS_BATCH_INIT_FAILED']]);
  assert.deepEqual(Object.keys(h.pickedIds),[]);
});
test('When existing Batch engine already owns terminal result, preflight never emits a duplicate summary',()=>{
  const h=harness({initOK:false,created:true});h.submit([123]);
  assert.equal(h.calls.length,1);assert.equal(h.summary(),undefined);
});
test('Invalid or duplicate IDs are rejected before any network call',()=>{
  const h=harness();assert.equal(h.submit([123,123]),false);
  assert.equal(h.events[0].payload.errorCode,'WS_INVALID_IDS');assert.equal(h.calls.length,0);assert.equal(h.timers.size,0);
});
test('Preflight decoration leaves non-WebSocket Batch summary exactly unchanged',()=>{
  const h=harness(),summary={totalCount:2,notSentCount:0,items:[]};
  assert.deepEqual(h.decorate({source:'server_group_auto_batch',webSocketPreflightSkipped:[{orderId:789}]},summary),summary);
});
test('No pending-wait machinery remains in agent or host; immediate Batch flow is wired end to end',()=>{
  assert.ok(!host.includes('cancelPendingWebSocketPick'));
  assert.ok(!controller.includes('cancelPendingWebSocketPick'));
  assert.ok(!controller.includes('cancel_websocket_pick_wait'));
  assert.ok(!host.includes('websocket_pick_waiting'));
  assert.ok(host.includes('websocket_pick_validated'));
  assert.ok(host.includes('if(APFIsWebSocketPickPayload(p)&&[batchItem[@"preflight"] boolValue])continue'));
  assert.ok(menu.includes('[summary[@"source"] isEqual:@"websocket_batch"] && [item[@"preflight"] boolValue]'));
  assert.ok(!source.includes('pendingWebSocketBatch'));
  assert.ok(!source.includes('cancelPendingWebSocketBatch'));
  assert.ok(!source.includes('resumeWebSocketBatchAfterSnapshot'));
  assert.ok(!source.includes('cancel_websocket_pick_wait'));
  assert.ok(!source.includes('WS_ORDER_NOT_IN_SNAPSHOT'));
  assert.ok(source.includes('return runWebSocketPickPreflight(ids);'));
  assert.ok(source.includes('function runWebSocketPickPreflight(ids){'));
});
test('Notifications show actual server codes, local preflight codes and separate not-sent counts',()=>{
  const helper=menu.slice(menu.indexOf('+ (NSString *)webSocketPickSummaryText:'),menu.indexOf('+ (void)showBatchPickSummary:'));
  assert.ok(helper.includes('summary[@"responseDetails"]'));assert.ok(helper.includes('entry[@"code"]'));
  assert.ok(helper.includes('entry[@"orderId"]'));assert.ok(helper.includes('Code lỗi server: %@'));
  assert.ok(helper.includes('Code lỗi server: không xác định'));assert.ok(helper.includes('chưa có code xác định'));
  assert.ok(helper.includes('không có code server'));assert.ok(helper.includes('item[@"errorCode"]'));
  assert.ok(helper.includes('Code nội bộ: %@'));assert.ok(helper.includes('successDetails'));
  assert.ok(host.includes('p[@"errorCode"]'));assert.ok(host.includes('WS_NOT_ATTACHED'));assert.ok(controller.includes('WS_NOT_ATTACHED'));
});
