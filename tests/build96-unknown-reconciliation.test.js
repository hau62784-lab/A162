#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'frida-agent.js'), 'utf8');
const events = [];
const timers = new Map();
let timerId = 0;
const context = {
  send: message => events.push(message), recv: () => {},
  setTimeout: (fn, ms) => { const id = ++timerId; timers.set(id, {fn, ms}); return id; },
  clearTimeout: id => timers.delete(id),
  setInterval: () => ++timerId, clearInterval: () => {},
  Date, JSON, Math, String, Object, Array, parseInt, isNaN, isFinite, Number, RegExp, Error
};
vm.createContext(context);
vm.runInContext(source, context, {filename:'frida-agent.js'});

// A missing decision/ID must never release an existing reservation.
context.STATE.pickedIds['81001'] = 'sent';
assert.equal(context.reconcileUnknownReservations({resolution:'confirmed_not_picked',orderIds:[]}), false);
assert.equal(context.STATE.pickedIds['81001'], 'sent');
assert.ok(events.some(event => event.type === 'unknown_reconciliation_rejected'));

// A Batch UNKNOWN can be reconciled request-by-request, preserving other IDs in that Batch.
const batchId = 'build96-batch-1';
context.STATE.pickBatches[batchId] = {
  batchId, total:2, items:[
    {orderId:81001,requestId:'req-81001',status:'UNKNOWN'},
    {orderId:81002,requestId:'req-81002',status:'UNKNOWN'}
  ], summaryEmitted:true, summaryRevision:1, pendingResponses:2, responseDetails:[], failureReasons:[],
  successCount:0, failureCount:0, unknownSuccessCount:0, unmappedFailureCount:0, unmappedUnknownCount:0,
  startedAt:Date.now(), reservationKey:'batch-reservation-1', source:'test', mode:'server', mechanism:'Batch'
};
context.STATE.pickBatchOrder.push(batchId);
context.STATE.pendingPickMeta.push(
  {orderId:81001,requestId:'req-81001',batchId,status:'UNKNOWN',reservationOrderIds:[81001],timeoutHandle:11},
  {orderId:81002,requestId:'req-81002',batchId,status:'UNKNOWN',reservationOrderIds:[81002],timeoutHandle:12}
);
context.STATE.pendingPickResponses = 2;
context.STATE.pickedIds['81001'] = 'sent';
context.STATE.pickedIds['81002'] = 'sent';
assert.equal(context.reconcileUnknownReservations({
  resolution:'confirmed_not_picked', orderIds:[81001], requestId:'req-81001', batchId
}), true);
assert.equal(context.STATE.pickedIds['81001'], undefined, 'verified not-picked ID is released');
assert.equal(context.STATE.pickedIds['81002'], 'sent', 'other pending Batch order stays reserved');
assert.equal(context.STATE.pendingPickMeta.length, 1);
assert.equal(context.STATE.pendingPickMeta[0].orderId, 81002);
assert.equal(context.STATE.pendingPickResponses, 1);
assert.equal(context.STATE.pickBatches[batchId].items[0].status, 'CONFIRMED_NOT_PICKED');
assert.equal(context.STATE.pickBatches[batchId].items[1].status, 'UNKNOWN');

// Confirmed PICK persists every MPICK member ID; it does not release any lock.
context.STATE.pickedIds['82001'] = 'sent';
context.STATE.pickedIds['82002'] = 'sent';
context.STATE.pendingPickMeta.push({
  orderId:0, requestId:'req-mpick-82', batchId:'', status:'UNKNOWN', reservationKey:'GROUP-82',
  reservationOrderIds:[82001,82002], timeoutHandle:null
});
assert.equal(context.reconcileUnknownReservations({
  resolution:'confirmed_picked', orderIds:[82001,82002], requestId:'req-mpick-82', reservationKey:'GROUP-82'
}), true);
assert.equal(context.STATE.pickedIds['82001'], 'confirmed_picked');
assert.equal(context.STATE.pickedIds['82002'], 'confirmed_picked');
assert.equal(context.STATE.pickedIds['GROUP-82'], 'confirmed_picked');
assert.equal(context.STATE.pendingPickMeta.length, 1, 'only the unrelated Batch UNKNOWN remains pending');
assert.ok(events.some(event => event.type === 'unknown_reconciled' && event.reservationKept === true));

// Agent detach marks every still-pending Batch member UNKNOWN and emits one durable summary.
const detachBatchId = 'build96-detach-batch';
const detachBatch = {
  batchId:detachBatchId, ids:[83001], total:1, label:'Detach Batch', price:10000,
  successCount:0, failureCount:0, unknownSuccessCount:0, unmappedFailureCount:0, unmappedUnknownCount:0,
  responseSuccessCount:0, submittedCount:1, ambiguousCount:0, pendingResponses:1, knownSuccessIds:[],
  failureReasons:[], unmappedLogged:false, summaryEmitted:false, summaryRevision:0, startedAt:Date.now(),
  items:[{orderId:83001,requestId:'req-83001',price:10000,status:'SUBMITTED',detail:''}],
  responseDetails:[], reservationKey:'detach-reservation', source:'test', mode:'server', mechanism:'Batch', closed:false
};
context.STATE.pickBatches[detachBatchId] = detachBatch;
context.STATE.pickBatchOrder.push(detachBatchId);
context.STATE.pendingPickMeta.push({orderId:83001,requestId:'req-83001',batchId:detachBatchId,status:'SUBMITTED',reservationOrderIds:[83001],timeoutHandle:99});
context.STATE.pendingPickResponses = 1;
context.markPendingPicksUnknown('Agent detached while request was pending');
const detachSummary = events.filter(event => event.type === 'pick_batch_summary' && event.batchId === detachBatchId).at(-1);
assert.ok(detachSummary, 'detach emits a Batch summary for native UNKNOWN ledger persistence');
assert.equal(detachSummary.unknownCount, 1);
assert.equal(detachSummary.items[0].requestId, 'req-83001');

// Regression checks: the UI uses the persistent ledger, exposes a manual confirmation flow,
// and late definitive responses resolve UNKNOWN entries without remote status guessing.
const menu = fs.readFileSync(path.join(__dirname, '..', 'Sources', 'APFMenu.m'), 'utf8');
const controller = fs.readFileSync(path.join(__dirname, '..', 'Sources', 'FridaController.m'), 'utf8');
const monitorUI = fs.readFileSync(path.join(__dirname, '..', 'Sources', 'APFOperationMonitorViewController.m'), 'utf8');
assert.match(menu, /AutoPickPro_UnknownPickLedger_V1/);
assert.match(menu, /Never copy an entire network payload/);
assert.match(menu, /Keep every unresolved UNKNOWN/);
assert.match(menu, /Đã xác minh · mở khóa/);
assert.match(menu, /Đã PICK · giữ khóa/);
assert.match(menu, /syncUnknownRecordsFromBatchSummary/);
assert.match(controller, /pick_batch_summary/);
assert.match(controller, /reconcileUnknownOrderIDs/);
assert.match(menu, /Đối soát PICK UNKNOWN/);
assert.ok(monitorUI.includes("openUnknownReconciliation") && monitorUI.includes("[APFMenu showUnknownPickReconciliation]"),
  'manual UNKNOWN reconciliation remains accessible from its dedicated Monitor screen');
assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'Sources', 'APFMainTabController.m'), 'utf8'), /Đối soát PICK UNKNOWN|Batch Monitor & lịch sử vận hành/,
  'Settings no longer contains Monitor/reconciliation shortcuts');
assert.match(source, /Operator-assisted reconciliation only/);
assert.match(source, /does not query Foody/);
assert.match(source, /operator to inspect the driver app/);

console.log('PASS Build 96: manual UNKNOWN reconciliation, Batch per-request resolution, MPICK member reservation, persisted unlock/keep semantics, and native UI wiring');
