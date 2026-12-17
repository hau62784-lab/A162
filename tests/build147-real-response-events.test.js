'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'..','frida-agent.js'),'utf8');
const events=[],requests=[];
const ctx={send:e=>events.push(e),recv:()=>{},setTimeout:()=>1,clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{},
  Date,Math,JSON,String,Object,Number,Array,RegExp,Error,parseInt,isFinite,isNaN};
vm.createContext(ctx);vm.runInContext(source,ctx);
function str(v){return {toString:()=>String(v),dataUsingEncoding_:()=>({text:String(v),length:()=>({valueOf:()=>Buffer.byteLength(String(v))})})};}
let reqNum=0;
function makeReq(){return {url:'',method:'',headers:{},body:null,handle:{toString:()=>`request-${++reqNum}`},
  mutableCopy(){return makeReq();},setURL_(v){this.url=String(v);},URL(){return {absoluteString:()=>str(this.url)};},
  setHTTPMethod_(v){this.method=String(v);},setTimeoutInterval_(){},setHTTPBody_(v){this.body=v;},HTTPBody(){return this.body;},
  setValue_forHTTPHeaderField_(v,k){this.headers[String(k)]=String(v);}};}
ctx.ObjC={mainQueue:{},selector:x=>x,schedule:(_q,fn)=>fn(),classes:{NSURL:{URLWithString_:str},NSString:{stringWithString_:str,alloc:()=>({initWithData_encoding_:d=>str(d.text||'')})}}};
ctx.refreshRequestHeaders=()=>{};
ctx.STATE.networkingObj={sendRequest_responseType_incrementalUpdates_responseSender_:req=>requests.push(req)};
ctx.getPickRequestTemplate=()=>({mutableCopy:makeReq});
ctx.STATE.pickRecoveryStatus='ready';
ctx.getEmptyResponseBlock=()=>({});ctx.CONFIG.stopAfterPick=false;
function responseFor(req,n,code,msg){
  const task={handle:{toString:()=>`response-${n}`},taskIdentifier:()=>({valueOf:()=>n}),respondsToSelector_:()=>true,
    currentRequest:()=>({HTTPBody:()=>req.body,URL:()=>({absoluteString:()=>str(req.url)})})};
  ctx.handlePickResponse(JSON.stringify({msg,code,data:null}),task);
}
function reset(){requests.length=0;events.length=0;
  ctx.STATE.pendingPickMeta=[];ctx.STATE.resolvingPickMeta=[];ctx.STATE.unknownPickMeta=[];
  ctx.STATE.pickBatches={};ctx.STATE.pickBatchOrder=[];ctx.STATE.activePickBatch=null;ctx.STATE.pendingPickResponses=0;
  ctx.STATE.pickOperationLock=null;ctx.STATE.pickedIds={};ctx.STATE.pickWireTaskBindings={};ctx.STATE.pickWireRequestBindings={};}
function latest(type){return events.filter(e=>e.type===type).at(-1);}
// Single rejected response: ID from request, code and reason from server; no invented response ID.
assert.equal(ctx.sendPickSingle(1075621545,0,{mode:'single',mechanism:'/pick',forceNotify:true}),true);
responseFor(requests[0],1,1,'error_driver_location_not_found');
let failure=latest('pick_failed');assert.ok(failure);
assert.equal(failure.orderId,1075621545);assert.equal(failure.responseCode,1);
assert.equal(failure.responseMessage,'error_driver_location_not_found');
assert.equal(failure.deliveryIdSource,'outgoing_request_metadata');
assert.deepEqual(Array.from(failure.requestDeliveryOrderIds),[1075621545]);

reset();
assert.equal(ctx.sendPickGroup('PG-TEST',[9999999,8888888],0,2,{mode:'server',forceNotify:true}),true);
responseFor(requests[0],2,1,'error_order_not_found');
failure=latest('pick_failed');assert.ok(failure);
assert.equal(failure.mechanism,'MPICK');assert.equal(failure.orderId,0);
assert.equal(failure.responseCode,1);assert.equal(failure.responseMessage,'error_order_not_found');
assert.deepEqual(Array.from(failure.requestDeliveryOrderIds),[9999999,8888888]);
assert.deepEqual(Array.from(failure.reservationOrderIds),[9999999,8888888]);

reset();
assert.equal(ctx.sendPickBatch([70001,70002],0,'Assignment TEST',null,{mode:'server',mechanism:'Batch',assignmentId:'A-1',forceNotify:true}),true);
assert.equal(requests.length,2);
responseFor(requests[1],3,1,'error_driver_location_not_found');
responseFor(requests[0],4,0,'success');
let summary=latest('pick_batch_summary');assert.ok(summary);
assert.equal(summary.mode,'server');assert.equal(summary.mechanism,'Batch');
assert.equal(summary.assignmentId,'A-1');assert.equal(summary.forceNotify,true);
assert.deepEqual(Array.from(summary.items,x=>x.orderId),[70001,70002]);
assert.deepEqual(Array.from(summary.items,x=>x.status),['SUCCESS','FAILED']);
assert.equal(summary.responseDetails.length,2);
assert.equal(summary.responseDetails.find(x=>x.outcome==='FAILED').code,1);
assert.equal(summary.responseDetails.find(x=>x.outcome==='FAILED').msg,'error_driver_location_not_found');

reset();
assert.equal(ctx.sendPickBatch([80001,80002],0,'Cluster TEST',null,{mode:'cluster',mechanism:'Cluster Batch',forceNotify:true}),true);
responseFor(requests[1],5,1,'error_order_not_found');
responseFor(requests[0],6,0,'success');
summary=latest('pick_batch_summary');assert.ok(summary);
assert.equal(summary.mode,'cluster');assert.equal(summary.mechanism,'Cluster Batch');
assert.deepEqual(Array.from(summary.items,x=>x.orderId),[80001,80002]);
console.log('PASS Build148: actual Agent response callbacks preserve sent IDs + server codes for Single, Server Batch, Cluster Batch and MPICK failures');
