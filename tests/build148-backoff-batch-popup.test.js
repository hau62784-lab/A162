'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const agent=fs.readFileSync('frida-agent.js','utf8');
const native=fs.readFileSync('Sources/APFMenu.m','utf8');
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

test('Build148 five-ID Batch handoff writes exactly one consolidated ledger, not 10 sync writes',()=>{
  const {ctx,requests}=makeContext();
  const checkpoints=[];
  ctx.persistPickRequestLedger=()=>{checkpoints.push(ctx.STATE.pendingPickMeta.map(m=>({id:m.orderId,status:m.status,at:m.handoffAt||0})));return true;};
  const IDs=[9999991,9999992,9999993,9999994,9999995];
  ctx.STATE.refreshBackoffMs=9000;ctx.STATE.refreshBackoffUntil=Date.now()+9000;
  assert.equal(ctx.sendPickBatch(IDs,0,'5-ID test',null,{mode:'server',mechanism:'Batch'}),true);
  assert.equal(requests.length,5);
  assert.equal(checkpoints.length,1,'one post-loop durable checkpoint, no per-ID writes');
  assert.deepEqual(Array.from(checkpoints[0],x=>x.status),Array(5).fill('SUBMITTED'));
  assert.ok(checkpoints[0].every(x=>x.at>0));
  assert.deepEqual(Array.from(requests,x=>JSON.parse(x.body.text).delivery_order_id),IDs);
  for(const req of requests){assert.equal(req.url,baseline.pick);assert.equal(req.method,'POST');assert.equal(req.timeout,10);assert.deepEqual(Object.keys(req.headers).sort(),['Content-Length','X-Template']);}
});

test('Build148 uncertain native handoff stops sending remaining IDs with only one ledger checkpoint',()=>{
  const {ctx,requests}=makeContext();
  let writes=0;ctx.persistPickRequestLedger=()=>{writes++;return true;};
  ctx.STATE.networkingObj.sendRequest_responseType_incrementalUpdates_responseSender_=r=>{
    requests.push(r);if(requests.length===2)throw Error('native handoff ambiguous');
  };
  assert.equal(ctx.sendPickBatch([700001,700002,700003,700004,700005],0,'handoff fail',null,{mode:'cluster'}),true);
  assert.equal(requests.length,2,'must stop after ambiguous handoff, never submit IDs 3–5');
  assert.equal(writes,1,'error path still flushes only once');
  const b=Object.values(ctx.STATE.pickBatches)[0];
  assert.deepEqual(Array.from(b.items,x=>x.status),['SUBMITTED','UNKNOWN','NOT_SENT','NOT_SENT','NOT_SENT']);
});

test('Build148 Retry-After and 429/503 backoff are refresh-only and reset on success',()=>{
  const {ctx}=makeContext();
  ctx.STATE.refreshBackoffMs=0;ctx.STATE.consecutive503=0;
  assert.equal(ctx.nextRefreshBackoff(429,null),1000);
  ctx.STATE.refreshBackoffMs=1000;
  assert.equal(ctx.nextRefreshBackoff(429,null),2000);
  ctx.STATE.refreshBackoffMs=0;ctx.STATE.consecutive503=2;
  assert.equal(ctx.nextRefreshBackoff(503,null),0);
  ctx.STATE.consecutive503=3;
  assert.equal(ctx.nextRefreshBackoff(503,null),500);
  const retryTask={respondsToSelector_:()=>true,response:()=>({respondsToSelector_:()=>true,valueForHTTPHeaderField_:()=>({toString:()=> '3'})})};
  assert.equal(ctx.nextRefreshBackoff(429,retryTask),3000);
  ctx.STATE.refreshBackoffMs=3000;ctx.STATE.refreshBackoffUntil=Date.now()+3000;ctx.STATE.consecutive503=5;
  ctx.clearRefreshBackoff();
  assert.equal(ctx.STATE.refreshBackoffMs,0);assert.equal(ctx.STATE.refreshBackoffUntil,0);assert.equal(ctx.STATE.consecutive503,0);
  const batchBlock=agent.slice(agent.indexOf('function sendPickBatch('),agent.indexOf('\nfunction sendPickGroup('));
  assert.doesNotMatch(batchBlock,/refreshBackoffUntil|nextRefreshBackoff/);
});

test('Notification popups retain match IDs and compact shared Batch section spacing',()=>{
  const marker=native.slice(native.indexOf('NSMutableString *detailBody = [summary mutableCopy]'),native.indexOf('// Expanded iOS notification preview:'));
  assert.match(marker,/@"\\n🧾 Mã đơn: %@"/);
  assert.doesNotMatch(marker,/Mã đơn \(%lu\)/);
  assert.match(marker,/@"\\n📍 ĐIỂM LẤY HÀNG\\n%@\\n%@\\n🏁 ĐIỂM GIAO HÀNG\\n%@"/);
  const b=native.slice(native.indexOf('+ (void)showBatchPickSummary:'),native.indexOf('+ (void)showPickResult:'));
  const p=native.slice(native.indexOf('+ (void)showPickResult:'),native.indexOf('+ (void)notifyPickUnknown:'));
  const formatter=fs.readFileSync('Sources/APFNotificationFormat.h','utf8');
  assert.match(b,/APFNotificationFormatBatch\(/);
  assert.match(formatter,/@\"Cách gửi: %@\"/);
  assert.match(formatter,/componentsJoinedByString:@"\\n"/);
  assert.doesNotMatch(formatter,/\\n\\n/);
  assert.match(p,/NSMutableString \*bodyText = \[NSMutableString stringWithFormat:@"%@\\nCách gửi: %@",displayInfo,mechanism\]/);
  assert.match(p,/NSString \*reasonLine=APFNFCleanReason\(\[reasonPrefix stringByAppendingString:message\]\);/);
  assert.match(p,/if\(reasonLine\.length&&\[message caseInsensitiveCompare:@"rejected"\]!=NSOrderedSame\)\[bodyText appendFormat:@"\\n%@",reasonLine\];/);
  assert.doesNotMatch(p,/@"%@\\nCách gửi: %@\\n\\n/);
});
