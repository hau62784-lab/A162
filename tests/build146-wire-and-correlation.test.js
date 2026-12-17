'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const crypto=require('node:crypto');
const vm=require('node:vm');
const source=fs.readFileSync('frida-agent.js','utf8');
const baseline=fs.readFileSync('tests/fixtures/build92-pick-wire-contract.json','utf8');
const wire=JSON.parse(baseline);
assert.doesNotMatch(source,/X-AutoPick-Request-ID|addRequestCorrelationHeader/);
const headerRefreshStart=source.indexOf('function refreshRequestHeaders(');
const headerRefreshEnd=source.indexOf('\nfunction modifyRequestInPlace',headerRefreshStart);
assert.ok(headerRefreshStart>=0&&headerRefreshEnd>headerRefreshStart);
assert.equal(crypto.createHash('sha256').update(source.slice(headerRefreshStart,headerRefreshEnd)).digest('hex'),wire.refreshRequestHeadersSha256,'refreshRequestHeaders must match exact source Build92');
const sent=[],events=[];
const context={send:e=>events.push(e),recv:()=>{},setTimeout:()=>1,clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{},Date,Math,JSON,String,Number,Object,Array,RegExp,Error,parseInt,isFinite,isNaN};
vm.createContext(context);vm.runInContext(source,context);
function str(v){return {toString:()=>String(v),dataUsingEncoding_:()=>({text:String(v),length:()=>({valueOf:()=>Buffer.byteLength(String(v))})})};}
let requestSeq=0;function makeReq(){const key='req-pointer-'+(++requestSeq);return {method:'',url:'',timeout:0,headers:{'X-Template':'build92'},body:null,
    handle:{toString:()=>key},mutableCopy(){return makeReq();},
    setURL_(v){this.url=String(v)},URL(){return {absoluteString:()=>str(this.url)}},
    setHTTPMethod_(v){this.method=String(v)},setTimeoutInterval_(v){this.timeout=v},
    setHTTPBody_(v){this.body=v},HTTPBody(){return this.body},
    setValue_forHTTPHeaderField_(v,k){this.headers[String(k)]=String(v)}
  };}
context.ObjC={mainQueue:{},selector:s=>s,schedule:(_q,fn)=>fn(),classes:{NSURL:{URLWithString_:str},NSString:{stringWithString_:str,alloc:()=>({initWithData_encoding_:d=>str(d.text||'')})}}};
context.refreshRequestHeaders=(req,template)=>{req.headers={...template.headers};};
context.STATE.networkingObj={sendRequest_responseType_incrementalUpdates_responseSender_:req=>sent.push(req)};
context.getPickRequestTemplate=()=>({mutableCopy:()=>makeReq(),headers:{'X-Template':'build92'}});
context.STATE.pickRecoveryStatus='ready';
context.getEmptyResponseBlock=()=>({});
context.CONFIG.stopAfterPick=false;
function responseFor(req,id,code=0,msg='success'){
  const task={handle:{toString:()=>`task-${id}-${req.handle.toString()}`},taskIdentifier:()=>({valueOf:()=>id}),
    respondsToSelector_:()=>true,currentRequest:()=>({HTTPBody:()=>req.body,URL:()=>({absoluteString:()=>str(req.url)})})};
  context.handlePickResponse(JSON.stringify({msg,code,data:null}),task);
  return task;
}
function reset(){context.STATE.pendingPickMeta=[];context.STATE.resolvingPickMeta=[];context.STATE.unknownPickMeta=[];
  context.STATE.pickBatches={};context.STATE.pickBatchOrder=[];context.STATE.activePickBatch=null;context.STATE.pendingPickResponses=0;
  context.STATE.pickOperationLock=null;context.STATE.pickedIds={};context.STATE.pickWireTaskBindings={};context.STATE.pickWireRequestBindings={};sent.length=0;events.length=0;}
function compare(req,body,url){assert.equal(req.url,url);assert.equal(req.method,'POST');assert.equal(req.timeout,10);assert.deepEqual(JSON.parse(req.body.text),body);assert.equal(req.headers['X-Template'],'build92');
  assert.deepEqual(Object.keys(req.headers).sort(),['Content-Length','X-Template']);
  assert.equal(Number(req.headers['Content-Length']),Buffer.byteLength(JSON.stringify(body)));}
// Build 92 payload and transport shape preserved exactly.
assert.equal(context.sendPickSingle(9999999,0,{mode:'single'}),true);
assert.equal(sent.length,1);
compare(sent[0],{delivery_order_id:9999999},wire.pick);
responseFor(sent[0],9999999);
assert.equal(events.filter(e=>e.type==='pick_success').length,1);
reset();assert.equal(context.sendPickGroup('PG-TEST',[888888,9999999],0,2,{mode:'server'}),true);
assert.equal(sent.length,1);
compare(sent[0],{pre_group_code:'PG-TEST',delivery_order_ids:[888888,9999999]},wire.mpick);
const groupTask={handle:{toString:()=> 'group-task'},taskIdentifier:()=>({valueOf:()=>8}),respondsToSelector_:()=>true,
 currentRequest:()=>({HTTPBody:()=>sent[0].body,URL:()=>({absoluteString:()=>str(wire.mpick)})})};
context.handlePickResponse('{"msg":"success","code":0,"data":{"group_code":"D14651312013","group_id":187445485}}',groupTask);
const success=events.find(e=>e.type==='pick_success');assert.equal(success.serverGroupCode,'D14651312013');assert.equal(success.serverGroupId,187445485);
// Batch: reverse replies, definite rejection, and a response with no request identity.
reset();assert.equal(context.sendPickBatch([101,102],100,'test',null,{mode:'cluster'}),true);
assert.equal(sent.length,2);compare(sent[0],{delivery_order_id:101},wire.pick);compare(sent[1],{delivery_order_id:102},wire.pick);
const batch=Object.values(context.STATE.pickBatches)[0];const pendingBefore=context.STATE.pendingPickResponses;
context.handlePickResponse('{"code":0}',{respondsToSelector_:()=>false});
assert.equal(context.STATE.pendingPickResponses,pendingBefore,'anonymous response must not consume any Batch slot');
responseFor(sent[1],102,1,'server rejected');responseFor(sent[0],101,0);
assert.deepEqual(Array.from(batch.items,x=>x.status),['SUCCESS','FAILED']);assert.equal(batch.closed,true);
// A missing body can still resolve by native task identity established at creation.
reset();assert.equal(context.sendPickSingle(777777,0,{mode:'single'}),true);
const task={handle:{toString:()=> 'real-task-7'},taskIdentifier:()=>({valueOf:()=>7}),respondsToSelector_:()=>true,
 currentRequest:()=>({HTTPBody:()=>null})};
assert.equal(context.bindPickNetworkTask(task,sent[0]),true);
context.handlePickResponse('{"code":0,"data":null}',task);
assert.equal(events.filter(e=>e.type==='pick_success').length,1);
// Duplicated response must not steal the next request even when order ID is reused.
reset();assert.equal(context.sendPickSingle(555555,0,{mode:'single'}),true);
const firstTask=responseFor(sent[0],555555,1,'rejected');
assert.equal(context.sendPickSingle(555555,0,{mode:'single'}),true);
const outstanding=context.STATE.pendingPickResponses;
context.handlePickResponse('{"code":0}',firstTask);
assert.equal(context.STATE.pendingPickResponses,outstanding,'duplicate native task response cannot consume retry');
responseFor(sent[1],555555,0);assert.equal(context.STATE.pendingPickResponses,0);
// Unknown response must not mark the native task consumed; a late, definitive
// response from that SAME task can still resolve the exact submitted request.
reset();assert.equal(context.sendPickSingle(737373,0,{mode:'single'}),true);
const lateReq=sent[0], lateTask={handle:{toString:()=> 'late-task-737373'},taskIdentifier:()=>({valueOf:()=>737373}),
 respondsToSelector_:()=>true,currentRequest:()=>({HTTPBody:()=>lateReq.body,URL:()=>({absoluteString:()=>str(wire.pick)})})};
const snapshot=context.snapshotPickResponseTask(lateTask);
lateTask.currentRequest=()=>{throw Error('task released after callback')};
context.handlePickResponse('{"msg":"no explicit code"}',snapshot);
assert.equal(context.STATE.unknownPickMeta.length,1);
assert.equal(context.getPickTaskBinding(snapshot).consumed,false);
context.handlePickResponse('{"msg":"success","code":0,"data":null}',snapshot);
assert.equal(context.STATE.unknownPickMeta.length,0);
assert.equal(context.getPickTaskBinding(snapshot).consumed,true);
assert.equal(events.filter(e=>e.type==='pick_success').length,1);
// Unsubmitted/stale metadata cannot be used to confirm a different Foody task.
reset();context.STATE.pendingPickMeta=[{requestId:'STALE-NOT-SENT',orderId:121212,mechanism:'/pick',status:'SUBMITTED'}];
context.STATE.pendingPickResponses=1;
const neverSent={respondsToSelector_:()=>true,currentRequest:()=>({HTTPBody:()=>JSON.stringify({delivery_order_id:121212})})};
assert.equal(context.takePickMeta(neverSent).unmapped,true);
assert.equal(context.STATE.pendingPickResponses,1);
// Native task binding and original request body must agree (cross-ID conflicts fail closed).
reset();assert.equal(context.sendPickBatch([818181,828282],0,'conflict',null,{mode:'server'}),true);
const conflictingTask={handle:{toString:()=> 'bound-818181'},taskIdentifier:()=>({valueOf:()=>181}),
 respondsToSelector_:()=>true,currentRequest:()=>({HTTPBody:()=>sent[1].body,URL:()=>({absoluteString:()=>str(wire.pick)})})};
context.STATE.pickWireTaskBindings[context.pickTaskKey(conflictingTask)]={requestId:context.STATE.pendingPickMeta[0].requestId,signature:'pick:818181',createdAt:Date.now(),consumed:false};
const pendingBeforeConflict=context.STATE.pendingPickResponses;
context.handlePickResponse('{"code":0}',conflictingTask);
assert.equal(context.STATE.pendingPickResponses,pendingBeforeConflict);
assert.equal(context.STATE.pickBatches[Object.keys(context.STATE.pickBatches)[0]].responseSuccessCount,0);
console.log('PASS Build148: Build92 HTTP wire, no custom correlation header, body/native task correlation, out-of-order Batch, duplicate guard, MPICK provenance');
