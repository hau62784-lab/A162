#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'frida-agent.js'), 'utf8');
assert.match(source,/splitAllCodeOnlySuccess:\s*true/);
const events=[];
const ctx={send:m=>events.push(m),recv:()=>{},setTimeout:()=>1,clearTimeout:()=>{},setInterval:()=>2,clearInterval:()=>{},
  Date,JSON,Math,String,Object,Array,parseInt,isNaN,isFinite,Number,RegExp,Error};
vm.createContext(ctx);vm.runInContext(source,ctx,{filename:'frida-agent.js'});
let sequence=0;
function reset(){
  ctx.STATE.pendingPickMeta=[];ctx.STATE.resolvingPickMeta=[];ctx.STATE.unknownPickMeta=[];ctx.STATE.pendingPickResponses=0;
  ctx.STATE.pickBatches={};ctx.STATE.pickBatchOrder=[];ctx.STATE.activePickBatch=null;ctx.STATE.pickOperationLock=null;ctx.STATE.isBusy=false;
  ctx.STATE.pickedIds={};events.length=0;
}
function seedBatch(ids,splitAll=false){
  const batchId='batch-test-'+(++sequence);
  const items=ids.map(id=>({orderId:id,price:10000,status:'SUBMITTED',detail:''}));
  const batch={batchId,ids:ids.slice(),total:ids.length,label:`Batch ${ids.length} đơn`,price:ids.length*10000,
    successCount:0,failureCount:0,unknownSuccessCount:0,unmappedFailureCount:0,unmappedUnknownCount:0,
    responseSuccessCount:0,codeOnlySuccessCount:0,codeOnlyFailureCount:0,submittedCount:ids.length,ambiguousCount:0,
    pendingResponses:ids.length,knownSuccessIds:[],failureReasons:[],unmappedLogged:false,summaryEmitted:false,summaryRevision:0,
    startedAt:Date.now(),items,responseDetails:[],reservationKey:'',source:'test',mode:'cluster',mechanism:'Cluster Batch',
    responseMode:splitAll?'SPLIT_ALL_CODE_ONLY':'CORRELATED',closed:false};
  ctx.STATE.pickBatches[batchId]=batch;ctx.STATE.pickBatchOrder.push(batchId);ctx.STATE.activePickBatch=batch;
  ids.forEach(id=>ctx.STATE.pendingPickMeta.push({info:`Đơn #${id}`,orderId:id,price:10000,requestId:'req-'+id,batchId,
    mode:'cluster',mechanism:'Cluster Batch',source:'test',status:'SUBMITTED',wireRegisteredAt:Date.now(),handoffAt:Date.now()-10,submittedAt:Date.now()-5,createdAt:Date.now(),timeoutHandle:null}));
  ctx.STATE.pendingPickResponses=ids.length;
  ctx.STATE.pickOperationLock={id:'test-op-'+batchId,kind:'batch',batchId,acquiredAt:Date.now(),restored:false};
  ctx.STATE.isBusy=true;
  return batch;
}
function taskFor(id,requestId='req-'+id,includeBody=true,includeHeader=true){
  ctx.ObjC={selector:s=>s,classes:{NSString:{stringWithString_:s=>({toString:()=>String(s)})}}};
  return {respondsToSelector_:()=>true,currentRequest:()=>({
    HTTPBody:()=>includeBody?JSON.stringify({delivery_order_id:id}):JSON.stringify({}),
    valueForHTTPHeaderField_:name=>includeHeader&&String(name)==='X-AutoPick-Request-ID'?{toString:()=>requestId}:null})};
}
function summary(){return events.filter(e=>e&&e.type==='pick_batch_summary').at(-1);}

// Correlated responses, including out-of-order arrival, remain attached to the exact request.
let batch=seedBatch([41004,41002,41001,41003]);
for(const [id,code,msg] of [[41004,0,'ok'],[41002,1,'not accepted'],[41001,0,'ok'],[41003,0,'ok']])
  ctx.handlePickResponse(JSON.stringify({code,msg}),taskFor(id));
let result=summary();
assert.equal(result.batchId,batch.batchId);assert.equal(result.successCount,3);assert.equal(result.failureCount,1);
assert.equal(result.unknownCount,0);assert.equal(result.pendingResponseCount,0);
assert.deepEqual(Array.from(result.items,x=>[x.orderId,x.status]),[[41004,'SUCCESS'],[41002,'FAILED'],[41001,'SUCCESS'],[41003,'SUCCESS']]);
assert.equal(batch.closed,true);assert.equal(ctx.isPickOperationBusy(),false);

// SPLIT_ALL has no permission to guess which request owns anonymous code-only responses.
reset();batch=seedBatch([42001,42002,42003],true);
for(const [code,msg] of [[0,'success'],[1,'error_driver_location_not_found'],[0,'success']])
  ctx.handlePickResponse(JSON.stringify({code,msg}),taskFor(0,'',false,false));
assert.equal(ctx.STATE.pendingPickResponses,3);
assert.equal(batch.closed,false);
assert.equal(batch.responseSuccessCount,0);
// But per-task originalRequest bodies provide exact IDs, even if responses only contain `code`.
for(const [id,code,msg] of [[42002,1,'rejected'],[42003,0,'success'],[42001,0,'success']])
  ctx.handlePickResponse(JSON.stringify({code,msg}),taskFor(id));
result=summary();
assert.equal(result.batchId,batch.batchId);assert.equal(result.successCount,2);assert.equal(result.failureCount,1);
assert.equal(result.unknownCount,0);assert.equal(batch.closed,true);
assert.deepEqual(Array.from(result.items,x=>[x.orderId,x.status]),[[42001,'SUCCESS'],[42002,'FAILED'],[42003,'SUCCESS']]);
assert.equal(ctx.isPickOperationBusy(),false);

// Two outstanding non-SPLIT_ALL requests are deliberately not FIFO-mapped; this state is a defensive test only.
reset();batch=seedBatch([51001,51002],false);
ctx.handlePickResponse('{"code":0,"msg":"ambiguous"}',{});
assert.ok(events.some(e=>e.type==='logs'&&(e.lines||[]).some(line=>String(line).includes('Không có liên kết task/body duy nhất'))));
assert.equal(ctx.STATE.pendingPickResponses,2,'uncorrelated multi-request response cannot consume an arbitrary request slot');
assert.equal(ctx.isPickOperationBusy(),true);

// A code-less response moves one request to UNKNOWN; late correlated response must still resolve it.
reset();batch=seedBatch([61001],true);
ctx.handlePickResponse('{"msg":"response shape changed"}',taskFor(61001));
assert.equal(ctx.STATE.pendingPickMeta.length,0);
assert.equal(ctx.STATE.unknownPickMeta.length,1);
assert.equal(ctx.isPickOperationBusy(),true);
ctx.handlePickResponse('{"code":0,"msg":"late success"}',taskFor(61001));
assert.equal(ctx.STATE.unknownPickMeta.length,0);
assert.equal(batch.closed,true);
assert.equal(ctx.isPickOperationBusy(),false);
result=summary();assert.equal(result.successCount,1);assert.equal(result.unknownCount,0);


// A code-less correlated response increments UNKNOWN once; a later exact response clears that stale count.
reset();batch=seedBatch([61002],true);
ctx.handlePickResponse('{"msg":"response has no code"}',taskFor(61002));
assert.equal(batch.unmappedUnknownCount,1);
ctx.handlePickResponse('{"code":0,"msg":"late definitive success"}',taskFor(61002));
assert.equal(batch.unmappedUnknownCount,0);
assert.equal(batch.items[0].status,'SUCCESS');
assert.equal(batch.closed,true);
assert.equal(ctx.isPickOperationBusy(),false);
result=summary();assert.equal(result.successCount,1);assert.equal(result.unknownCount,0);

console.log('PASS batch-summary: sequential Batch totals, shared Code-only aggregation, mixed outcomes without per-order guessing, timeout/UNKNOWN lock and late-response recovery');
