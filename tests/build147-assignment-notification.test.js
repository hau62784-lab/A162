'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root=path.resolve(__dirname,'..');
const agent=fs.readFileSync(path.join(root,'frida-agent.js'),'utf8');
const ui=fs.readFileSync(path.join(root,'Sources/APFMenu.m'),'utf8');
const bundled=fs.readFileSync(path.join(root,'Sources/frida-agent-bundle.js'),'utf8');

function createAgent(){
  const events=[];
  const ctx={send:e=>events.push(e),recv:()=>{},Date,JSON,Math,String,Object,Array,Number,
    parseInt,isNaN,isFinite,RegExp,Error,
    setTimeout:()=>1,clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{}};
  vm.createContext(ctx);vm.runInContext(agent,ctx,{filename:'frida-agent.js'});
  ctx.STATE.pickRecoveryStatus='ready';
  ctx.STATE.networkingObj={};ctx.STATE.savedRequest={};
  return {ctx,events};
}

test('Assignment: one ID routes to Single Batch, two or more to Server Batch regardless of currently selected mode',()=>{
  const {ctx}=createAgent();
  const sent=[];
  ctx.CONFIG.activeMode='cluster';
  ctx.sendPickSingle=(id,price,opts)=>{sent.push({kind:'single',ids:[id],price,opts});return true;};
  ctx.sendPickBatch=(ids,price,label,map,opts)=>{sent.push({kind:'batch',ids:Array.from(ids),price,label,opts});return true;};
  function assignment(aid,ids,extra={}) {
    ctx.STATE.pendingAssignments[String(aid)]={assignmentId:String(aid),orderIds:ids,price:60000,
      expectedOrderCount:ids.length,isGroup:ids.length>1,incompleteGroup:false,...extra};
  }
  assignment(100,[1075621545]);
  ctx.resolveAssignmentAction(100,'single');
  assert.equal(sent.length,1);
  assert.deepEqual(sent[0].ids,[1075621545]);
  assert.equal(sent[0].opts.mode,'single');
  assert.equal(sent[0].kind,'batch');
  assert.equal(sent[0].opts.mechanism,'Batch');
  assert.equal(sent[0].opts.forceNotify,true);

  assignment(200,[70001,70002]);
  ctx.resolveAssignmentAction(200,'server_batch');
  assert.equal(sent.length,2);
  assert.deepEqual(sent[1].ids,[70001,70002]);
  assert.equal(sent[1].opts.mode,'server');
  assert.equal(sent[1].opts.mechanism,'Batch');
  assert.equal(sent[1].opts.splitAllCodeOnlySuccess,true);
  assert.equal(sent[1].opts.forceNotify,true);

  assignment(300,[80001,80002,80003]);
  ctx.resolveAssignmentAction(300,'split'); // compatibility with previously saved client action
  assert.equal(sent[2].kind,'batch');
  assert.equal(sent[2].opts.mode,'server');
  assert.equal(sent[2].opts.mechanism,'Batch');

  assignment(400,[90001,90002],{incompleteGroup:true,expectedOrderCount:3});
  ctx.resolveAssignmentAction(400,'server_batch');
  assert.equal(sent.length,3,'incomplete assignment is blocked, not partially PICKed');
  assert.ok(ctx.STATE.pendingAssignments['400']);

  assignment(500,[91001]);
  ctx.resolveAssignmentAction(500,'server_batch');
  assert.equal(sent.length,3,'single Assignment cannot be dispatched as batch');
  assert.ok(ctx.STATE.pendingAssignments['500']);
});

test('Build156 Assignment popup uses one Batch action and Skip',()=>{
  const start=ui.indexOf('+ (void)showAssignmentPrompt:');
  const end=ui.indexOf('+ (void)showModePickTestValidationError:',start);
  const prompt=ui.slice(start,end);
  assert.match(prompt,/APFAssignmentSelectionController/);
  assert.match(ui,/PICK %lu ĐƠN · BATCH/);
  assert.match(ui,/pickSelected.*finish:@"batch"/);
  assert.doesNotMatch(prompt,/PICK Single|PICK Server Batch/);
  assert.doesNotMatch(prompt,/Pick lẻ tất cả đơn trong chùm/);
  assert.equal(agent,bundled,'Agent source and embedded bundle must be byte-identical');
});

test('PICK/BATCH/CLUSTER/MPICK notification builds full deduplicated request ID line and no #0 or provenance footer',()=>{
  const helpers=ui.slice(ui.indexOf('static NSArray<NSNumber *> *APFNotificationRequestOrderIDs('),ui.indexOf('static NSMutableArray<UIViewController *> *gPresentationQueue'));
  assert.match(helpers,/@"requestDeliveryOrderIds", @"reservationOrderIds"/);
  assert.match(helpers,/\[seen containsObject:value\]/);
  assert.match(helpers,/number <= 0/);
  assert.match(helpers,/@"Chùm %lu đơn · %@"/);
  assert.match(helpers,/@"Đơn %@"/);
  assert.match(helpers,/@"NOT_SENT"/);
  assert.match(helpers,/@"QUEUED"/);
  assert.match(helpers,/@"PREPARING"/);
  const pick=ui.slice(ui.indexOf('+ (void)showPickResult:'),ui.indexOf('+ (void)notifyPickUnknown:'));
  assert.match(pick,/APFNotificationRequestOrderIDs\(result\)/);
  assert.match(pick,/APFNotificationOrderLine\(requestIDs, \[mechanism isEqualToString:@"MPICK"\], info\)/);
  assert.doesNotMatch(pick, /displayInfo = orderId\.length/);
  assert.doesNotMatch(pick, /Delivery ID lấy từ request gửi|Delivery ID thành viên lấy từ request MPICK/);
  assert.match(pick,/Group code \(response\)/);
  assert.match(pick,/Group ID \(response\)/);
  const summary=ui.slice(ui.indexOf('+ (void)showBatchPickSummary:'),ui.indexOf('+ (void)showPickResult:'));
  assert.match(summary,/APFNotificationSentBatchIDs\(summary\)/);
  assert.match(summary,/APFNotificationOrderLine\(sentIDs, NO,/);
  assert.match(summary,/APFNotificationFormatBatch\(/);assert.match(fs.readFileSync("Sources/APFNotificationFormat.h","utf8"),/Response code: %@/);
  assert.match(summary,/serverFailureCodes/);
  assert.doesNotMatch(summary,/\(code %@\)/);
  const unknown=ui.slice(ui.indexOf('+ (void)notifyPickUnknown:'),ui.indexOf('+ (void)notifySuccessDetail:'));
  assert.match(unknown,/APFNotificationRequestOrderIDs\(result\)/);
  assert.doesNotMatch(unknown,/Mã đơn: %@/);
  assert.match(ui, /caseInsensitiveCompare:@"\/pick"/);
  assert.match(ui,/return @"PICK";/);
});

test('Agent MPICK preparation failures expose all attempted IDs to regular failed-PICK notification',()=>{
  assert.match(agent,/Lỗi chuẩn bị MPICK:[^\n]*reservationOrderIds:ids\.slice\(\),requestDeliveryOrderIds:ids\.slice\(\)/);
  assert.match(agent,/Không thể lên lịch MPICK:[^\n]*reservationOrderIds:ids\.slice\(\),requestDeliveryOrderIds:ids\.slice\(\)/);
  assert.match(agent,/sendEvent\('pick_failed'/);
  assert.match(agent,/sendEvent\('pick_batch_summary'/);
});
