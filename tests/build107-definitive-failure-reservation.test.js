#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'frida-agent.js'), 'utf8');
const events = [];
const timers = new Map(); let nextTimer = 1;
const ctx = {
  send: message => events.push(message), recv: () => {},
  setTimeout: (fn, ms) => { const id = nextTimer++; timers.set(id, {fn, ms}); return id; },
  clearTimeout: id => timers.delete(id), setInterval: () => nextTimer++, clearInterval: () => {},
  Date, JSON, Math, String, Object, Array, parseInt, isNaN, isFinite, Number, RegExp, Error
};
vm.createContext(ctx); vm.runInContext(source, ctx, {filename:'frida-agent.js'});
function task(orderId, requestId) {
  ctx.ObjC = {selector:s=>s,classes:{NSString:{stringWithString_:s=>({toString:()=>String(s)})}}};
  return {respondsToSelector_:()=>true,currentRequest:()=>({
    HTTPBody:()=>JSON.stringify(orderId>0?{delivery_order_id:orderId}:{pre_group_code:'GROUP-107',delivery_order_ids:[10711,10712,10713]}),
    valueForHTTPHeaderField_:name=>String(name)==='X-AutoPick-Request-ID'?{toString:()=>requestId}:null
  })};
}
function reset() {
  ctx.STATE.pendingPickMeta=[]; ctx.STATE.resolvingPickMeta=[]; ctx.STATE.unknownPickMeta=[];
  ctx.STATE.pendingPickResponses=0; ctx.STATE.isBusy=false; ctx.STATE.pickBatches={}; ctx.STATE.pickBatchOrder=[];
  ctx.STATE.activePickBatch=null; ctx.STATE.pickedIds={}; events.length=0;
}
function addMeta({id=0,ids=[],requestId='REQ',batchId='',reservationKey='',status='SUBMITTED'}) {
  const meta={info:id?`Đơn #${id}`:'MPICK group',orderId:id,requestId,batchId,reservationOrderIds:ids.length?ids:(id?[id]:[]),reservationKey,
    status,source:'test',mode:id?'single':'server',mechanism:id?'/pick':'MPICK',handoffAt:status==='SUBMITTED'?Date.now()-10:0,submittedAt:status==='SUBMITTED'?Date.now()-5:0,createdAt:Date.now(),timeoutHandle:null};
  if (!id) { meta.preGroupCode='GROUP-107'; meta.wireRegisteredAt=Date.now(); }
  meta.wireRegisteredAt=Date.now();
  ctx.STATE.pendingPickMeta.push(meta); ctx.STATE.pendingPickResponses++;
  for(const value of meta.reservationOrderIds)ctx.STATE.pickedIds[String(value)]='sent';
  if(reservationKey)ctx.STATE.pickedIds[reservationKey]='sent';
  return meta;
}
function addBatch(id, ids, reservationKey) {
  const batchId='batch-'+id;
  const batch={batchId,ids:ids.slice(),total:ids.length,label:'Batch test',price:ids.length*10000,successCount:0,failureCount:0,
    unknownSuccessCount:0,unmappedFailureCount:0,unmappedUnknownCount:0,responseSuccessCount:0,submittedCount:ids.length,ambiguousCount:0,
    pendingResponses:ids.length,reservationKey,source:'test',mode:'server',mechanism:'Batch',knownSuccessIds:[],failureReasons:[],responseDetails:[],
    summaryEmitted:false,summaryRevision:0,startedAt:Date.now(),closed:false,items:ids.map(x=>({orderId:x,requestId:'REQ-'+x,price:10000,status:'SUBMITTED',detail:''}))};
  ctx.STATE.pickBatches[batchId]=batch;ctx.STATE.pickBatchOrder.push(batchId);ctx.STATE.activePickBatch=batch;
  for(const orderId of ids){const meta=addMeta({id:orderId,requestId:'REQ-'+orderId,batchId,reservationKey});batch.items.find(x=>x.orderId===orderId).requestId=meta.requestId;}
  return batch;
}

// Single explicit rejection clears its reservation and allows a new manual/auto attempt.
reset(); addMeta({id:10701,requestId:'REQ-SINGLE'});
ctx.handlePickResponse('{"code":1,"msg":"denied"}',task(10701,'REQ-SINGLE'));
assert.equal(ctx.STATE.pickedIds['10701'],undefined);
assert.equal(ctx.isPickOrderReserved(10701),false);
assert.equal(ctx.STATE.pendingPickMeta.length,0);

// A positive, exactly correlated server response keeps the anti-duplicate lock, marked as confirmed.
reset(); addMeta({id:10705,requestId:'REQ-SUCCESS'});
ctx.handlePickResponse('{"code":0,"msg":"accepted"}',task(10705,'REQ-SUCCESS'));
assert.equal(ctx.STATE.pickedIds['10705'],'confirmed_picked');
assert.equal(ctx.isPickOrderReserved(10705),true);

// MPICK is one correlated request owning all group member IDs and its group key.
reset(); addMeta({ids:[10711,10712,10713],requestId:'REQ-MPICK',reservationKey:'GROUP-107'});
ctx.handlePickResponse('{"code":2,"msg":"group rejected"}',task(0,'REQ-MPICK'));
for(const id of [10711,10712,10713])assert.equal(ctx.STATE.pickedIds[String(id)],undefined);
assert.equal(ctx.STATE.pickedIds['GROUP-107'],undefined);

// Batch failures release only failed IDs; successful members and a shared group key stay held.
reset(); const batch=addBatch('107', [10721,10722,10723], 'BATCH-GROUP-107');
ctx.handlePickResponse('{"code":1,"msg":"first rejected"}',task(10721,'REQ-10721'));
assert.equal(ctx.STATE.pickedIds['10721'],undefined);
assert.equal(ctx.STATE.pickedIds['10722'],'sent');
assert.equal(ctx.STATE.pickedIds['BATCH-GROUP-107'],'sent','other requests still own the shared Batch key');
ctx.handlePickResponse('{"code":0,"msg":"ok"}',task(10722,'REQ-10722'));
assert.equal(ctx.STATE.pickedIds['10722'],'confirmed_picked','successful ID remains protected and labeled as confirmed');
ctx.handlePickResponse('{"code":1,"msg":"third rejected"}',task(10723,'REQ-10723'));
assert.equal(ctx.STATE.pickedIds['10723'],undefined);
assert.equal(ctx.STATE.pickedIds['BATCH-GROUP-107'],'confirmed_picked','shared key remains because one member succeeded');
assert.equal(batch.items[0].status,'FAILED'); assert.equal(batch.items[1].status,'SUCCESS'); assert.equal(batch.items[2].status,'FAILED');

// A late definitive rejection after timeout resolves only its own UNKNOWN request and unlocks it.
reset(); addMeta({id:10731,requestId:'REQ-LATE',status:'SUBMITTED'}); ctx.STATE.pickedIds['10731']='sent';
ctx.markPendingPicksUnknown('simulated timeout');
assert.equal(ctx.STATE.pendingPickMeta[0].status,'UNKNOWN');
ctx.handlePickResponse('{"code":1,"msg":"late denied"}',task(10731,'REQ-LATE'));
assert.equal(ctx.STATE.pickedIds['10731'],undefined);
assert.equal(ctx.STATE.unknownPickMeta.length,0);

// A different pending request owning the same ID prevents an unsafe release.
reset(); addMeta({id:10741,requestId:'REQ-FAIL'}); addMeta({id:10741,requestId:'REQ-OTHER'});
ctx.handlePickResponse('{"code":1,"msg":"denied"}',task(10741,'REQ-FAIL'));
assert.equal(ctx.STATE.pickedIds['10741'],'sent');
assert.equal(ctx.isPickOrderReserved(10741),true);
assert.ok(ctx.STATE.pendingPickMeta.some(x=>x.requestId==='REQ-OTHER'));

// A code-less response remains UNKNOWN; uncorrelated responses never consume/release any lock.
reset(); addMeta({id:10751,requestId:'REQ-UNKNOWN'});
ctx.handlePickResponse('{"msg":"shape changed"}',task(10751,'REQ-UNKNOWN'));
assert.equal(ctx.STATE.pickedIds['10751'],'sent');
assert.equal(ctx.STATE.unknownPickMeta.length,1);
reset(); addMeta({id:10752,requestId:'REQ-UNMAPPED'}); addMeta({id:10753,requestId:'REQ-OTHER-UNMAPPED'});
ctx.handlePickResponse('{"code":1,"msg":"must not map"}',{});
assert.equal(ctx.STATE.pickedIds['10752'],'sent');
assert.equal(ctx.STATE.pickedIds['10753'],'sent');
assert.equal(ctx.STATE.pendingPickMeta.length,2);

console.log('PASS Build 107: exact correlated definitive failure releases per-ID reservations; MPICK/Batch overlap, success, UNKNOWN, timeout and uncorrelated safeguards hold');
