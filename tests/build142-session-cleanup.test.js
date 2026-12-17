#!/usr/bin/env node
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root,name),'utf8');
const agent = read('frida-agent.js');
const app = read('Sources/AppDelegate.m');
const menu = read('Sources/APFMenu.m');
const monitor = read('Sources/APFOperationMonitorViewController.m');
const controller = read('Sources/FridaController.m');
const header = read('Sources/APFMenu.h');
const keys = [
  'AutoPickPro_PickReservations_V1','AutoPickPro_PickRequestLedger_V1',
  'AutoPickPro_ResolvedPickRequestIDs_V1','AutoPickPro_UnknownPickLedger_V1',
  'AutoPickPro_BatchMonitor_V1','AutoPickPro_UnknownPickResolutionReplay_V1',
  'AutoPickPro_PickLatency_V1','AutoPickPro_DismissedUnknownPickKeys_V1',
  'AutoPickPro_DismissedBatchMonitorIDs_V1','AutoPickPro_RetiredLegacyPickIDs_V1'
];
function createResetContext(initial) {
  const store = new Map(Object.entries(initial || {}));
  let syncCount=0;
  const defaults = {
    removeObjectForKey_(key) { store.delete(String(key)); },
    synchronize() { syncCount++; return true; }
  };
  const state = {
    pickedIds: {'100000201':'sent','222':'sent'}, notifiedIds: {'222':true},
    pendingPickMeta:[{requestId:'OLD'}], resolvingPickMeta:[{}], unknownPickMeta:[{}],
    pendingPickResponses:2,pendingUnknownManualResolutions:[{}],pendingUnknownResolutionReplayRecords:[{}],
    activePickBatch:{},pickBatches:{'b-1':{}},pickBatchOrder:['b-1']
  };
  const config = { autoPick:true,singleAutoPick:true,serverAutoPick:true,clusterAutoPick:true };
  const ctx = {ObjC:{available:true,classes:{NSUserDefaults:{standardUserDefaults:()=>defaults},NSString:{stringWithString_:v=>v}}},
    STATE:state,CONFIG:config,Array,String,Object,JSON,parseInt,Date,targetDefaultsKey:v=>String(v),
    PICK_RESERVATION_STORE_KEY:'AutoPickPro_PickReservations_V1',
    PICK_REQUEST_LEDGER_STORE_KEY:'AutoPickPro_PickRequestLedger_V1',
    PICK_REQUEST_RESOLVED_STORE_KEY:'AutoPickPro_ResolvedPickRequestIDs_V1',
};
  const start=agent.indexOf('function resetTargetSessionPickState() {');
  const end=agent.indexOf('\nfunction initializeTargetPickRecovery()',start);
  assert.ok(start>=0 && end>start);
  vm.runInNewContext(agent.slice(start,end),ctx);
  return {ctx,store,get syncCount(){return syncCount;}};
}

test('Every new Agent clears ID caches and old default stores, and switches Auto modes OFF',()=>{
  const initial=Object.fromEntries(keys.map(k=>[k,'{"old": "id"}']));
  const t=createResetContext(initial);
  assert.equal(t.ctx.resetTargetSessionPickState(),true);
  assert.equal(t.store.size,0);
  assert.equal(t.syncCount,1);
  assert.deepEqual(Object.keys(t.ctx.STATE.pickedIds),[]);
  assert.equal(t.ctx.STATE.pendingPickMeta.length,0);
  assert.equal(t.ctx.STATE.unknownPickMeta.length,0);
  assert.equal(t.ctx.STATE.pendingPickResponses,0);
  assert.equal(t.ctx.STATE.activePickBatch,null);
  assert.deepEqual(Object.keys(t.ctx.STATE.pickBatches),[]);
  for (const k of ['autoPick','singleAutoPick','serverAutoPick','clusterAutoPick'])
    assert.equal(t.ctx.CONFIG[k],false);
});

test('Session state reset is idempotent across repeated cold Agent loads',()=>{
  const t=createResetContext(Object.fromEntries(keys.map(k=>[k,'[]'])));
  assert.equal(t.ctx.resetTargetSessionPickState(),true);
  assert.equal(t.ctx.resetTargetSessionPickState(),true);
  assert.equal(t.store.size,0);
  assert.equal(t.syncCount,2);
});

test('Target reset fails closed if NSUserDefaults is unavailable',()=>{
  const t=createResetContext({});
  t.ctx.ObjC.classes.NSUserDefaults=null;
  assert.equal(t.ctx.resetTargetSessionPickState(),false);
});

test('Cold launch and normal termination clear host PICK IDs, but backgrounding does not',()=>{
  assert.match(app,/didFinishLaunchingWithOptions:[\s\S]*?\[APFMenu resetSessionPickState\]/);
  assert.match(app,/applicationWillTerminate:[\s\S]*?\[APFMenu resetSessionPickState\]/);
  const background=app.slice(app.indexOf('- (void)applicationDidEnterBackground:'),app.indexOf('- (void)applicationWillEnterForeground:'));
  assert.doesNotMatch(background,/resetSessionPickState/);
  assert.match(menu,/\+ \(void\)resetSessionPickState/);
  assert.match(header,/resetSessionPickState/);
  assert.match(app,/prefs\.singleAutoPick = NO/);
  assert.match(app,/prefs\.serverAutoPick = NO/);
  assert.match(app,/prefs\.clusterAutoPick = NO/);
});

test('No code-only ID denylist, no legacy scan UI, and no replay of a previous session',()=>{
  assert.doesNotMatch(monitor,/legacyAuditSectionWithSnapshot|toggleLegacyIDDetails|purgeLegacyIDsTapped|auditLegacyIDsTapped|KIỂM TRA 3 ID LEGACY/);
  assert.doesNotMatch(controller,/legacy_pick_storage_audit|purgeAndAuditRetiredLegacyPickStorage/);
  assert.doesNotMatch(agent,/audit_legacy_pick_storage|purge_and_audit_legacy_pick_storage/);
  assert.doesNotMatch(agent,/BUILD134_PURGED_LEGACY_REQUEST_IDS|BUILD134_PURGED_LEGACY_ORDER_IDS/);
  assert.match(agent,/removeObjectForKey_\(targetDefaultsKey\(key\)\)/);
  assert.match(menu,/\[defaults removeObjectForKey:key\]/);
});
