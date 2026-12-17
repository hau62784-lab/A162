'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const agent=fs.readFileSync('frida-agent.js','utf8');
const bundle=fs.readFileSync('Sources/frida-agent-bundle.js','utf8');
const format=fs.readFileSync('Sources/APFNotificationFormat.h','utf8');
const menu=fs.readFileSync('Sources/APFMenu.m','utf8');
const testVC=fs.readFileSync('Sources/TestViewController.m','utf8');

function str(v){return {toString:()=>String(v),dataUsingEncoding_:()=>({text:String(v),length:()=>({valueOf:()=>Buffer.byteLength(String(v))})})};}
function makeHarness(){
  const sent=[],events=[];
  const context={send:e=>events.push(e),recv:()=>{},setTimeout:()=>1,clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{},Date,Math,JSON,String,Number,Object,Array,RegExp,Error,parseInt,isFinite,isNaN};
  vm.createContext(context);vm.runInContext(agent,context);
  let seq=0;
  function makeReq(){const key='req-'+(++seq);return {method:'',url:'',timeout:0,headers:{'X-Template':'build92'},body:null,
    handle:{toString:()=>key},mutableCopy(){return makeReq();},
    setURL_(v){this.url=String(v)},URL(){return {absoluteString:()=>str(this.url)}},
    setHTTPMethod_(v){this.method=String(v)},setTimeoutInterval_(v){this.timeout=v},
    setHTTPBody_(v){this.body=v},HTTPBody(){return this.body},
    setValue_forHTTPHeaderField_(v,k){this.headers[String(k)]=String(v)}};}
  context.ObjC={mainQueue:{},selector:s=>s,schedule:(_q,fn)=>fn(),classes:{NSURL:{URLWithString_:str},NSString:{stringWithString_:str,alloc:()=>({initWithData_encoding_:d=>str(d.text||'')})}}};
  context.refreshRequestHeaders=(req,template)=>{req.headers={...template.headers};};
  context.getPickRequestTemplate=()=>({mutableCopy:()=>makeReq(),headers:{'X-Template':'build92'}});
  context.getEmptyResponseBlock=()=>({});
  context.STATE.pickRecoveryStatus='ready';
  context.STATE.networkingObj={sendRequest_responseType_incrementalUpdates_responseSender_:req=>sent.push(req)};
  const logs=()=>events.filter(e=>e.type==='logs').flatMap(e=>e.lines||[]).filter(l=>String(l).startsWith('__APFLOG__'))
    .map(l=>JSON.parse(String(l).slice('__APFLOG__'.length)));
  return {context,events,sent,logs};
}
function batchBodies(sent){return sent.map(r=>JSON.parse(r.body.text).delivery_order_id);}

test('Build 162: legacy allowDuplicates option no longer bypasses Batch dedupe',()=>{
  const h=makeHarness();
  assert.equal(h.context.sendPickBatch([303,303,404],0,'dup-test',null,{mode:'server',allowDuplicates:true,forceNotify:true}),true);
  assert.equal(h.sent.length,2);
  assert.deepEqual(batchBodies(h.sent),[303,404]);
  for(const req of h.sent){
    assert.equal(req.method,'POST');
    assert.equal(req.url,'https://gpartner.deliverynow.vn/api/v6/free-pick/pick');
  }
});

test('Build 162: production Batch dedupes IDs in every mode',()=>{
  const h=makeHarness();
  assert.equal(h.context.sendPickBatch([303,303,404],0,'dedupe-test',null,{mode:'server'}),true);
  assert.equal(h.sent.length,2);
  assert.deepEqual(batchBodies(h.sent),[303,404]);
});

test('Build 160: Batch emits handoff gap and first-to-last metrics for ms notifications',()=>{
  const h=makeHarness();
  assert.equal(h.context.sendPickBatch([111,222,333],0,'metrics',null,{mode:'server'}),true);
  assert.equal(h.sent.length,3);
  const metrics=h.logs().filter(e=>e.code==='PICK.BATCH.HANDOFF_METRICS');
  assert.equal(metrics.length,1);
  const ctx=metrics[0].context;
  assert.deepEqual(Array.from(ctx.order_ids),[111,222,333]);
  assert.equal(ctx.submitted_count,3);
  assert.equal(ctx.handoff_gaps_ms.length,2);
  for(const gap of ctx.handoff_gaps_ms) assert.ok(Number.isFinite(gap)&&gap>=0);
  assert.ok(Number.isFinite(ctx.first_to_last_ms)&&ctx.first_to_last_ms>=0);
  const batch=Object.values(h.context.STATE.pickBatches)[0];
  for(const item of batch.items){assert.ok(item.handoffAt>0);assert.ok(item.submittedAt>=item.handoffAt);}
});

test('Build 160: order snapshot fingerprint ignores identical feeds and reacts to pick/UI changes',()=>{
  const h=makeHarness();
  const orders=[{delivery_order_id:1,status:'pending'}];
  const sig1=h.context.orderSnapshotSignature(orders);
  const sig2=h.context.orderSnapshotSignature([{delivery_order_id:1,status:'pending'}]);
  assert.equal(sig1,sig2,'identical order feed must hash the same');
  assert.equal(h.context.stableStringHash('abc'),h.context.stableStringHash('abc'));
  assert.notEqual(h.context.stableStringHash('abc'),h.context.stableStringHash('abd'));
  h.context.STATE.pickedIdsVersion=1;
  const sigPicked=h.context.orderSnapshotSignature(orders);
  assert.notEqual(sigPicked,sig1,'pick reservation changes must invalidate the fingerprint');
  h.context.STATE.pickUiVersion=1;
  const sigUi=h.context.orderSnapshotSignature(orders);
  assert.notEqual(sigUi,sigPicked,'pick UI metadata changes must invalidate the fingerprint');
  h.context.CONFIG.activeMode='server';
  assert.notEqual(h.context.orderSnapshotSignature(orders),sigUi,'mode changes must invalidate the fingerprint');
});

test('Build 160: emit path stores only hashes and skips unchanged feeds/empty repeats',()=>{
  assert.match(agent,/if\(STATE\.lastOrderUISnapshot && STATE\.lastOrderSnapshotSignature===feedSignature\)return;/);
  assert.match(agent,/var snapshotKey=stableStringHash\(JSON\.stringify\(\{mode:mode,items:items\}\)\);/);
  assert.match(agent,/if\(STATE\.lastOrderUISnapshot===snapshotKey\)return;/);
  assert.match(agent,/STATE\.lastOrderUISnapshot\s*=\s*'';\s*STATE\.lastOrderSnapshotSignature\s*=\s*'';\s*STATE\.emptyOrderListSent\s*=\s*false;/);
  assert.match(agent,/if\(!STATE\.emptyOrderListSent\)\{STATE\.emptyOrderListSent=true;/);
});

test('Build 160: UIApplication memory warning clears caches and is installed from the guard tick',()=>{
  assert.match(agent,/UIApplicationDidReceiveMemoryWarningNotification/);
  assert.match(agent,/function onIosMemoryWarning\(\)/);
  assert.match(agent,/function installMemoryWarningObserver\(\)/);
  assert.match(agent,/STATE\.lastOrderUISnapshot\s*=\s*'';[\s\S]{0,120}STATE\.lastOrderSnapshotSignature\s*=\s*'';[\s\S]{0,120}STATE\.latestOrders\s*=\s*null;/);
  assert.match(agent,/LOG_THROTTLE\s*=\s*\{\};/);
  assert.match(agent,/function memoryGuardTick\(\)\s*\{[\s\S]{0,200}installMemoryWarningObserver\(\)/);
  assert.match(agent,/removeObserver_\(STATE\.memoryWarningToken\)/);
  assert.match(agent,/STATE\.memoryWarningBlock = block;/);
  assert.match(agent,/STATE\.memoryWarningToken = null; STATE\.memoryWarningBlock = null; STATE\.memoryWarningObserverInstalled = false;/);
  assert.match(testVC,/pruneManualPickStatusIfNeeded/);
  assert.match(testVC,/- \(void\)didReceiveMemoryWarning \{[\s\S]{0,300}pruneManualPickStatusIfNeeded/);
});

test('Build 160: notification formatter renders ms gaps for summaries and previews',()=>{
  assert.match(format,/APFNFHandoffLines/);
  assert.match(format,/"⏱ Gửi:"/);
  assert.match(format,/⏱ Từng request \(offset · phản hồi\):/);
  assert.match(format,/#%@ · \+%lld ms%@/);
  assert.match(format,/\[lines addObjectsFromArray:APFNFHandoffLines\(rows,NO\)\]/);
  assert.match(format,/\[preview addObjectsFromArray:APFNFHandoffLines\(rows,YES\)\]/);
  assert.equal((format.match(/APFNFHandoffLines\(/g)||[]).length,3,'one definition plus two call sites');
});

test('Build 162: native Server Batch test UI rejects duplicates like the other modes',()=>{
  assert.doesNotMatch(menu,/allowDuplicates/);
  assert.doesNotMatch(menu,/NSCountedSet \*idCounts = \[NSCountedSet setWithArray:ids\];/);
  assert.doesNotMatch(menu,/⚠️ ID trùng: %@ — Batch sẽ gửi mỗi lần xuất hiện\./);
  assert.doesNotMatch(menu,/cho phép ID trùng/);
  assert.match(menu,/Server\/Cluster cần 2–10 ID số dương không trùng/);
  assert.match(agent,/function normalizeManualModeTestIDs\(raw, mode\) \{/);
  assert.doesNotMatch(agent,/allowDuplicates/);
  assert.doesNotMatch(agent,/normalizeManualModeTestIDsWithOptions/);
  assert.equal(agent,bundle,'bundled agent must stay byte-identical');
});
