#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const agent=fs.readFileSync('frida-agent.js','utf8');
const start=agent.indexOf('function resetTargetSessionPickState() {');
const end=agent.indexOf('\nfunction initializeTargetPickRecovery()',start);
assert.ok(start>=0&&end>start,'target reset must be available');
const store=new Map([
  ['AutoPickPro_PickRequestLedger_V1','previous-request'],
  ['AutoPickPro_PickReservations_V1','previous-reservation'],
  ['AutoPickPro_UnknownPickLedger_V1','previous-unknown'],
  ['AutoPickPro_BatchMonitor_V1','previous-batch'],
  ['AutoPickPro_RetiredLegacyPickIDs_V1','previous-tombstone'],
  ['AutoPickPro_UnknownPickResolutionReplay_V1','previous-replay']
]);
const defaults={removeObjectForKey_(key){store.delete(String(key))},synchronize(){return true}};
const ctx={
  ObjC:{available:true,classes:{NSUserDefaults:{standardUserDefaults:()=>defaults},NSString:{stringWithString_:x=>String(x)}}},
  STATE:{pickedIds:{'240101':true},notifiedIds:{'240101':true},pendingPickMeta:[{}],resolvingPickMeta:[{}],unknownPickMeta:[{}],pendingPickResponses:1,pendingUnknownManualResolutions:[{}],pendingUnknownResolutionReplayRecords:[{}],activePickBatch:{},pickBatches:{x:{}},pickBatchOrder:['x']},
  CONFIG:{autoPick:true,singleAutoPick:true,serverAutoPick:true,clusterAutoPick:true},
  targetDefaultsKey:x=>String(x),
  PICK_RESERVATION_STORE_KEY:'AutoPickPro_PickReservations_V1',
  PICK_REQUEST_LEDGER_STORE_KEY:'AutoPickPro_PickRequestLedger_V1',
  PICK_REQUEST_RESOLVED_STORE_KEY:'AutoPickPro_ResolvedPickRequestIDs_V1'
};
vm.runInNewContext(agent.slice(start,end),ctx);
assert.equal(ctx.resetTargetSessionPickState(),true);
assert.equal(store.size,0);
assert.deepEqual(Object.keys(ctx.STATE.pickedIds),[]);
assert.equal(ctx.STATE.pendingPickMeta.length,0);
assert.equal(ctx.STATE.unknownPickMeta.length,0);
assert.equal(ctx.CONFIG.autoPick,false);
assert.equal(ctx.CONFIG.singleAutoPick,false);
assert.equal(ctx.CONFIG.serverAutoPick,false);
assert.equal(ctx.CONFIG.clusterAutoPick,false);
console.log('PASS Build148: general target reset removes arbitrary session IDs and previous stores without a denylist');
