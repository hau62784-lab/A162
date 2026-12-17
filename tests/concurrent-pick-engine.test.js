#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'frida-agent.js'), 'utf8');

const events = [];
const timers = new Map();
let nextTimer = 0;
const requests = [];
const context = {
  send: message => events.push(message), recv: () => {},
  setTimeout: (fn, ms) => { const id = ++nextTimer; timers.set(id, {fn, ms, cleared:false}); return id; },
  clearTimeout: id => { const timer = timers.get(id); if (timer) timer.cleared = true; },
  setInterval: () => ++nextTimer, clearInterval: () => {},
  Date, JSON, Math, String, Object, Array, parseInt, isNaN, isFinite, Number, RegExp, Error
};
vm.createContext(context);
vm.runInContext(source, context, {filename:'frida-agent.js'});
context.STATE.pickRecoveryStatus = 'ready'; // Test the pick engine after the production startup migration has succeeded.
function nsString(value) {
  const text = String(value);
  return {toString:()=>text,dataUsingEncoding_:()=>({text,length:()=>({valueOf:()=>Buffer.byteLength(text)})})};
}
function makeRequest() {
  return {url:'',method:'',timeout:0,body:null,headers:{},mutableCopy(){return makeRequest();},
    setURL_(v){this.url=String(v);},setHTTPMethod_(v){this.method=String(v);},setTimeoutInterval_(v){this.timeout=v;},
    setHTTPBody_(v){this.body=v;},setValue_forHTTPHeaderField_(v,k){this.headers[String(k)]=String(v);},
    HTTPBody(){return this.body;},valueForHTTPHeaderField_(k){return this.headers[String(k)]||null;}};
}
context.ObjC={mainQueue:{},selector:s=>s,schedule:(_q,fn)=>fn(),classes:{
  NSString:{stringWithString_:nsString,alloc:()=>({initWithData_encoding_:d=>nsString(d.text)})},NSURL:{URLWithString_:nsString}
}};
context.refreshRequestHeaders=()=>{};
context.globalBlocks={empty:{}};
context.getPickRequestTemplate=()=>({mutableCopy:()=>makeRequest()});
context.STATE.networkingObj={sendRequest_responseType_incrementalUpdates_responseSender_:req=>requests.push(req)};
context.CONFIG.stopAfterPick=false;
context.CONFIG.refreshIntervalMs=50;
function taskFor(req, includeHeader=true) {
  return {respondsToSelector_:selector=>selector==='currentRequest',currentRequest:()=>({
    HTTPBody:()=>req.body,valueForHTTPHeaderField_:key=>includeHeader&&String(key)==='X-AutoPick-Request-ID'?{toString:()=>req.headers['X-AutoPick-Request-ID']}:null
  })};
}
function responseFor(req, code=0, msg='ok', includeHeader=true) {
  context.handlePickResponse(JSON.stringify({code,msg}),taskFor(req,includeHeader));
}
function responseWithoutIdentity(code=0,msg='ok') {
  context.handlePickResponse(JSON.stringify({code,msg}), {respondsToSelector_:()=>true,currentRequest:()=>({HTTPBody:()=>null,valueForHTTPHeaderField_:()=>null})});
}
function responseWithBadRequestId(code=0,msg='stale') {
  return {respondsToSelector_:()=>true,currentRequest:()=>({HTTPBody:()=>null,valueForHTTPHeaderField_:key=>String(key)==='X-AutoPick-Request-ID'?{toString:()=> 'APR-STALE-NOT-IN-LEDGER'}:null})};
}
function batchFor(ids) { return Object.values(context.STATE.pickBatches).find(b=>ids.every(id=>b.ids.includes(id))); }
function reqFor(id) { return requests.find(req=>JSON.parse(req.body.text).delivery_order_id===id); }
function resetPickRuntime() {
  context.STATE.pendingPickMeta=[]; context.STATE.resolvingPickMeta=[]; context.STATE.unknownPickMeta=[];
  context.STATE.pendingPickResponses=0; context.STATE.pickOperationLock=null; context.STATE.isBusy=false;
  context.STATE.pickBatches={}; context.STATE.pickBatchOrder=[]; context.STATE.activePickBatch=null;
  context.STATE.pickedIds={}; context.STATE.notifiedIds={};
}

// Build148 backoff is refresh-only; Batch handoff has no delay or effect on PICK.
context.STATE.refreshBackoffMs=0;
context.STATE.refreshBackoffUntil=0;
context.STATE.consecutive503=0;
assert.equal(context.nextRefreshBackoff(429,null),1000);
context.STATE.refreshBackoffMs=1000;
assert.equal(context.nextRefreshBackoff(429,null),2000);
context.STATE.refreshBackoffMs=0;
context.STATE.consecutive503=1;
assert.equal(context.nextRefreshBackoff(503,null),0);
context.STATE.consecutive503=3;
assert.equal(context.nextRefreshBackoff(503,null),500);

// One Batch owns the global PICK lock. Requests inside the Batch are still handed off back-to-back.
assert.equal(context.sendPickBatch([101,102],20000,'Batch A',null,{mode:'cluster',mechanism:'Cluster Batch'}),true);
const batchA=batchFor([101,102]);
assert.ok(batchA);
assert.equal(batchA.pendingResponses,2);
assert.equal(requests.length,2,'both requests in one Batch must be handed off without an extra wait');
assert.ok(context.STATE.pickOperationLock,'Batch A owns the global operation lock');
assert.equal(context.sendPickBatch([201,202],30000,'Batch B',null,{mode:'server',mechanism:'Batch'}),false,
  'a second Server/Cluster Batch must wait until Batch A is resolved');
assert.equal(context.sendPickSingle(199,9000,{mode:'single',source:'sequential-test'}),false,
  'Single must share the global lock with an active Batch');
assert.equal(context.sendPickGroup('GROUP-1',[501,502],50000,2,{mode:'server'}),false,
  'MPICK must share the global lock with an active Batch');
assert.equal(requests.length,2);
assert.equal(context.STATE.pendingPickResponses,2);

// Timeout marks one item UNKNOWN and keeps the entire sequential PICK engine locked.
const meta101=context.STATE.pendingPickMeta.find(meta=>meta.orderId===101);
assert.ok(meta101&&meta101.timeoutHandle);
const timeout101=timers.get(meta101.timeoutHandle);
assert.ok(timeout101&&!timeout101.cleared);
timeout101.fn();
assert.equal(batchA.items.find(item=>item.orderId===101).status,'UNKNOWN');
assert.equal(context.hasTrackedPickForOrder(101),true);
assert.equal(context.isPickOperationBusy(),true);
assert.equal(context.sendPickBatch([301],12000,'Batch C',null,{mode:'cluster'}),false,
  'UNKNOWN blocks unrelated PICK operations, not only the same Delivery ID');
assert.equal(requests.length,2);

// Response order inside the single active Batch may still vary; exact request IDs route results.
responseFor(reqFor(102),0,'A-102 ok');
assert.equal(batchA.items.find(item=>item.orderId===102).status,'SUCCESS');
assert.equal(context.isPickOperationBusy(),true,'the other UNKNOWN request still owns the lock');
// A late, correlated response resolves the timed-out request and releases the global lock.
responseFor(reqFor(101),0,'A-101 late success');
assert.equal(batchA.items.find(item=>item.orderId===101).status,'SUCCESS');
assert.equal(batchA.closed,true);
assert.equal(context.isPickOperationBusy(),false,'lock is released only after the full Batch is resolved');

// The next batch is accepted only after A closes; mixed correlated outcomes are preserved.
assert.equal(context.sendPickBatch([201,202],30000,'Batch B',null,{mode:'server',mechanism:'Batch'}),true);
const batchB=batchFor([201,202]);
assert.ok(batchB);
assert.equal(requests.length,4);
responseFor(reqFor(202),0,'B-202 ok');
responseFor(reqFor(201),1,'B-201 rejected');
assert.equal(batchB.items.find(item=>item.orderId===202).status,'SUCCESS');
assert.equal(batchB.items.find(item=>item.orderId===201).status,'FAILED');
assert.equal(batchB.closed,true);
assert.equal(context.isPickOperationBusy(),false);

// MPICK is also single-flight; a code-less response becomes UNKNOWN and a late response can resolve it.
const beforeMpick=requests.length;
assert.equal(context.sendPickGroup('GROUP-500',[501,502],50000,2,{mode:'server'}),true);
assert.equal(requests.length,beforeMpick+1);
assert.equal(context.hasTrackedPickForOrder(501),true);
assert.equal(context.hasTrackedPickForOrder(502),true);
const mpickRequest=requests[beforeMpick];
context.handlePickResponse('{"msg":"no explicit result code"}',taskFor(mpickRequest));
assert.equal(context.STATE.unknownPickMeta.some(meta=>meta.mechanism==='MPICK'),true);
assert.equal(context.isPickOperationBusy(),true,'MPICK UNKNOWN retains the global lock');
assert.equal(context.sendPickBatch([503],10000,'Unrelated while MPICK UNKNOWN',null,{mode:'cluster'}),false);
// UNKNOWN metadata is searchable for late response correlation, not just ordinary pending metadata.
context.handlePickResponse('{"code":0,"msg":"late MPICK success"}',taskFor(mpickRequest));
assert.equal(context.STATE.unknownPickMeta.some(meta=>meta.mechanism==='MPICK'),false);
assert.equal(context.isPickOperationBusy(),false,'late definitive response releases MPICK lock');
assert.equal(context.isPickOrderReserved(501),true,'confirmed MPICK member remains reserved as picked');
assert.equal(context.isPickOrderReserved(502),true,'all confirmed MPICK members remain reserved as picked');

// Anonymous SPLIT_ALL response has no task identity: it must not consume any request.
assert.equal(context.sendPickBatch([601,602,603],30000,'SPLIT ALL',null,{mode:'cluster',splitAllCodeOnlySuccess:true}),true);
const splitBatch=batchFor([601,602,603]);
const splitRequests=[reqFor(601),reqFor(602),reqFor(603)];
responseWithoutIdentity(0,'anonymous');
assert.equal(splitBatch.pendingResponses,3);
assert.equal(splitBatch.responseSuccessCount,0);
responseFor(splitRequests[2],0,'ok');responseFor(splitRequests[0],1,'rejected');responseFor(splitRequests[1],0,'ok');
assert.equal(splitBatch.closed,true);
const splitSummary=events.filter(e=>e&&e.type==='pick_batch_summary').at(-1);
assert.equal(splitSummary.batchId,splitBatch.batchId);
assert.equal(splitSummary.successCount,2);
assert.equal(splitSummary.failureCount,1);
assert.equal(context.isPickOperationBusy(),false);

// An anonymous response cannot consume a current Batch even when only one operation is active.
assert.equal(context.sendPickBatch([701,702],20000,'SPLIT ALL anonymous guard',null,{mode:'server',splitAllCodeOnlySuccess:true}),true);
const guardedBatch=batchFor([701,702]);
const guardedPending=context.STATE.pendingPickResponses;
context.handlePickResponse('{"code":0,"msg":"anonymous must not consume"}',responseWithBadRequestId());
assert.equal(context.STATE.pendingPickResponses,guardedPending);
assert.equal(guardedBatch.responseSuccessCount,0);
responseWithoutIdentity(0,'anonymous again');
assert.equal(context.STATE.pendingPickResponses,guardedPending);
responseFor(reqFor(702),0,'ok');responseFor(reqFor(701),0,'ok');
assert.equal(guardedBatch.closed,true);
assert.equal(guardedBatch.responseSuccessCount,2);
assert.equal(context.isPickOperationBusy(),false);

// An explicit Request ID and Delivery ID that point to different rows must be rejected.
resetPickRuntime();
assert.equal(context.sendPickBatch([711,712],20000,'Correlation conflict',null,{mode:'server'}),true);
const conflict=batchFor([711,712]);
const conflictRequest={handle:{toString:()=> 'conflict-task'},respondsToSelector_:()=>true,
 currentRequest:()=>({HTTPBody:()=>({text:JSON.stringify({delivery_order_id:712})})})};
context.STATE.pickWireTaskBindings[context.pickTaskKey(conflictRequest)]={
 requestId:context.STATE.pendingPickMeta.find(meta=>meta.orderId===711).requestId,
 signature:'pick:711',createdAt:Date.now(),consumed:false};
context.handlePickResponse('{"code":0,"msg":"conflicting identities"}',conflictRequest);
assert.equal(context.STATE.pendingPickResponses,2,'conflicting identifiers cannot consume either request');
assert.equal(conflict.items.every(item=>item.status==='SUBMITTED'),true);
assert.equal(context.isPickOperationBusy(),true);

// A late exact response resolves an UNKNOWN caused by a code-less response without leaving a stale Batch UNKNOWN counter.
resetPickRuntime();
assert.equal(context.sendPickBatch([721],10000,'Late code-less recovery',null,{mode:'cluster',splitAllCodeOnlySuccess:true}),true);
const lateCodeBatch=batchFor([721]);
const lateTask=taskFor(reqFor(721));
context.handlePickResponse('{"msg":"no code"}',lateTask);
assert.equal(lateCodeBatch.unmappedUnknownCount,1);
context.handlePickResponse('{"code":0,"msg":"late definitive success"}',lateTask);
assert.equal(lateCodeBatch.unmappedUnknownCount,0);
assert.equal(lateCodeBatch.items[0].status,'SUCCESS');
assert.equal(lateCodeBatch.closed,true);
assert.equal(context.isPickOperationBusy(),false);

console.log('PASS sequential-pick-engine: global single-flight across Single/Server/Cluster/MPICK, same-Batch immediate fan-out, UNKNOWN lock, late-response recovery and shared SPLIT_ALL aggregate');
