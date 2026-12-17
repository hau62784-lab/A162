const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const agent = fs.readFileSync(path.join(root, 'frida-agent.js'), 'utf8');
const menu = fs.readFileSync(path.join(root, 'Sources/APFMenu.m'), 'utf8');
const monitor = fs.readFileSync(path.join(root, 'Sources/APFOperationMonitor.m'), 'utf8');
const appDelegate = fs.readFileSync(path.join(root, 'Sources/AppDelegate.m'), 'utf8');

function extract(source, start, end) {
  const a = source.indexOf(start);
  assert.notEqual(a, -1, `missing ${start}`);
  const b = source.indexOf(end, a + start.length);
  assert.notEqual(b, -1, `missing ${end}`);
  return source.slice(a, b);
}

test('PREPARING/QUEUED and legacy UNKNOWN without handoff proof are not durable PICK requests', () => {
  const fn = extract(agent, 'function hasPickHandoffEvidence(meta) {', '\nfunction pickMetaForPersistence(');
  const metaFn = extract(agent, 'function pickMetaForPersistence(meta, location) {', '\nfunction loadResolvedPickRequestIdSet(');
  const ctx = { Number, String, Object, Array, parseInt, Math, Date, CONFIG: {} };
  vm.runInNewContext(fn + '\n' + metaFn, ctx);
  assert.equal(ctx.hasPickHandoffEvidence({ status: 'PREPARING' }), false);
  assert.equal(ctx.hasPickHandoffEvidence({ status: 'QUEUED' }), false);
  assert.equal(ctx.hasPickHandoffEvidence({ status: 'UNKNOWN', handoffAt: 0, submittedAt: 0 }), false,
    'old false-UNKNOWN snapshots without handoff evidence are discarded');
  assert.equal(ctx.pickMetaForPersistence({ requestId: 'PREP-1', status: 'PREPARING' }, 'pending'), null);
  assert.equal(ctx.pickMetaForPersistence({ requestId: 'UNKNOWN-OLD', status: 'UNKNOWN' }, 'pending'), null);
  assert.equal(ctx.pickMetaForPersistence({ requestId: 'SUB-1', status: 'SUBMITTED', handoffAt: 10, submittedAt: 11 }, 'pending').requestId, 'SUB-1');
  assert.equal(ctx.pickMetaForPersistence({ requestId: 'HANDOFF-1', status: 'HANDOFF', handoffAt: 10 }, 'pending').requestId, 'HANDOFF-1');
});

test('Restore drops unhanded-off records and releases only their non-confirmed reservations', () => {
  const fn = extract(agent, 'function restorePickRequestLedger() {', '\nvar STATS =');
  const originalPayload = {
    schema: 1,
    requests: [
      { requestId: 'PREP-1', status: 'PREPARING', orderId: 100, reservationOrderIds: [100], reservationKey: 'key-100' },
      { requestId: 'OLD-FALSE-UNKNOWN', status: 'UNKNOWN', orderId: 101, reservationOrderIds: [101], reservationKey: 'key-101' },
      { requestId: 'SUB-1', status: 'SUBMITTED', handoffAt: 10, submittedAt: 11, orderId: 200, reservationOrderIds: [200], reservationKey: 'key-200' }
    ]
  };
  const defaults = { objectForKey_: () => JSON.stringify(originalPayload) };
  const state = {
    pickRecoveryStatus: 'ready', pickedIds: { '100': 'sent', '101': 'sent', '200': 'sent', 'key-100': 'sent', 'key-101': 'sent', 'key-200': 'sent' },
    pendingPickMeta: [], unknownPickMeta: [], pendingPickResponses: 0
  };
  const events = [], deleted = [], writes = [];
  const ctx = {
    STATE: state, PICK_REQUEST_LEDGER_STORE_KEY: 'AutoPickPro_PickRequestLedger_V1', ObjC: { available: true, classes: { NSUserDefaults: { standardUserDefaults: () => defaults }, NSString: { stringWithString_: v => v } } },
    Array, Object, String, Number, parseInt, Math, Date, JSON,
    hasPickHandoffEvidence: meta => Number(meta.handoffAt || 0) > 0 || Number(meta.submittedAt || 0) > 0 || meta.handoffAmbiguous === true || ['HANDOFF', 'SUBMITTED'].includes(String(meta.status || '').toUpperCase()),
    isBuild134PurgedLegacyRequest: () => false,
    isBuild134PurgedLegacyOrderId: () => false,
    loadResolvedPickRequestIdSet: () => ({}),
    memTimes: () => ({}),
    memDelete: (name, key) => { deleted.push(String(key)); delete state.pickedIds[String(key)]; },
    persistPickReservations: () => writes.push('reservations'),
    persistPickRequestLedger: () => writes.push('ledger'),
    refreshPickBusyFlag: () => {},
    sendEvent: (type, payload) => events.push({ type, payload })
  };
  vm.runInNewContext(fn, ctx);
  assert.equal(ctx.restorePickRequestLedger(), 1);
  assert.equal(state.pendingPickMeta.length, 1);
  assert.equal(state.pendingPickMeta[0].requestId, 'SUB-1');
  assert.ok(deleted.includes('100') && deleted.includes('101'));
  assert.ok(deleted.includes('key-100') && deleted.includes('key-101'));
  assert.equal(state.pickedIds['200'], 'unknown_restored', 'real handed-off reservation remains locked');
  assert.equal(state.pickedIds['key-200'], 'unknown_restored', 'real group reservation remains locked');
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'pick_unknown');
  assert.equal(events[0].payload.restored, true, 'recovery event is explicitly non-interactive');
  assert.ok(writes.includes('ledger'), 'stale PREPARING/legacy UNKNOWN snapshots are pruned from the ledger');
});

test('Batch cold-launch recovery marks QUEUED/PREPARING NOT_SENT and only HANDOFF/SUBMITTED UNKNOWN', () => {
  assert.match(monitor, /if \(\[status isEqualToString:@"QUEUED"\] \|\| \[status isEqualToString:@"PREPARING"\]\)[\s\S]*?item\[@"status"\] = @"NOT_SENT"/);
  assert.match(monitor, /else if \(\[status isEqualToString:@"HANDOFF"\] \|\| \[status isEqualToString:@"SUBMITTED"\]\)[\s\S]*?item\[@"status"\] = @"UNKNOWN"[\s\S]*?\[recovered addObject:/);
  assert.match(monitor, /request QUEUED\/PREPARING chưa gửi được đánh dấu NOT_SENT/);
  assert.match(appDelegate, /resetSessionPickState/);
});

test('Native request-ledger recovery requires handoff evidence and prunes the host mirror', () => {
  assert.match(menu, /static BOOL APFPickRequestHasHandoffEvidence\(NSDictionary \*record\)/);
  assert.match(menu, /if \(APFPickRequestHasHandoffEvidence\(request\)\) \[keptRequests addObject:request\]/);
  assert.match(menu, /for \(NSDictionary \*request in keptRequests\)/);
  assert.match(menu, /@\"status\": request\[@\"status\"\] \?: @\"UNKNOWN\"[\s\S]*?@\"handoffAt\": request\[@\"handoffAt\"\]/,
    'native recovery must pass the request evidence into the UNKNOWN row constructor');
  assert.doesNotMatch(menu, /PICK\.REQUEST_LEDGER\.RECOVERED/);
  assert.doesNotMatch(menu, /PICK\.BATCH\.RECOVERED_AFTER_RESTART/);
});

test('The same rule excludes UNKNOWN without handoff timestamps from native and Agent recovery', () => {
  assert.match(menu, /UNKNOWN without handoff evidence may be a false promotion/);
  assert.match(agent, /Do not treat status UNKNOWN alone as proof/);
  assert.match(menu, /\[record\[@"handoffAt"\] doubleValue\] > 0 \|\| \[record\[@"submittedAt"\] doubleValue\] > 0/);
});

test('Agent shutdown cleanup does not promote PREPARING to UNKNOWN or keep its transient reservation', () => {
  const fn = extract(agent, 'function markPendingPicksUnknown(reason) {', '\nfunction hasPendingPickWork()');
  const preparing = { requestId: 'PREP-STOP', orderId: 301, reservationOrderIds: [301], reservationKey: 'pre-key',
    info: 'preparing', status: 'PREPARING' };
  const submitted = { requestId: 'SUB-STOP', orderId: 302, reservationOrderIds: [302], reservationKey: 'sub-key',
    info: 'submitted', status: 'SUBMITTED', handoffAt: 100, submittedAt: 110 };
  const state = { pendingPickMeta: [preparing, submitted], pendingPickResponses: 2,
    pickedIds: { '301': 'sent', '302': 'sent', 'pre-key': 'sent', 'sub-key': 'sent' } };
  const events = [];
  const ctx = {
    STATE: state, CONFIG: { activeMode: 'single' }, Array, String, Number, Date,
    hasPickHandoffEvidence: meta => Number(meta.handoffAt || 0) > 0 || Number(meta.submittedAt || 0) > 0 ||
      meta.handoffAmbiguous === true || ['HANDOFF', 'SUBMITTED'].includes(String(meta.status || '').toUpperCase()),
    getPickBatch: () => null,
    memDelete: (_name, key) => { delete state.pickedIds[String(key)]; },
    removePickMeta: (id, info) => {
      const index = state.pendingPickMeta.findIndex(x => (id > 0 && x.orderId === id) || (info && x.info === info));
      if (index >= 0) state.pendingPickMeta.splice(index, 1);
    },
    sendEvent: (type, payload) => events.push({ type, payload }),
    persistPickRequestLedger: () => true
  };
  vm.runInNewContext(fn, ctx);
  ctx.markPendingPicksUnknown('agent is unloading');
  assert.equal(events.length, 1, 'only a real handoff may emit UNKNOWN');
  assert.equal(events[0].payload.requestId, 'SUB-STOP');
  assert.equal(events[0].payload.handoffAt, 100);
  assert.equal(state.pendingPickMeta.some(x => x.requestId === 'PREP-STOP'), false);
  assert.equal(state.pickedIds['301'], undefined);
  assert.equal(state.pickedIds['pre-key'], undefined);
  assert.equal(state.pickedIds['302'], 'sent', 'real submitted request stays reserved');
});

test('Finalizing a pre-handoff request as UNKNOWN is downgraded instead of restored', () => {
  const fn = extract(agent, 'function finalizePickMeta(meta, outcome) {', '\nfunction setBatchItemStatus(');
  const state = { pendingPickMeta: [], resolvingPickMeta: [], unknownPickMeta: [] };
  const ctx = {
    STATE: state, Array, String, Number, Date,
    hasPickHandoffEvidence: meta => Number(meta.handoffAt || 0) > 0 || Number(meta.submittedAt || 0) > 0 ||
      meta.handoffAmbiguous === true || ['HANDOFF', 'SUBMITTED'].includes(String(meta.status || '').toUpperCase()),
    persistPickRequestLedger: () => true
  };
  vm.runInNewContext(fn, ctx);
  const unsent = { requestId: 'PREP-FINAL', status: 'PREPARING' };
  state.pendingPickMeta.push(unsent);
  ctx.finalizePickMeta(unsent, 'UNKNOWN');
  assert.equal(unsent.status, 'RESOLVED');
  assert.equal(state.unknownPickMeta.length, 0);
});

test('Native UNKNOWN notification and persistence both require handoff evidence', () => {
  assert.match(menu, /notifyPickUnknown:\(NSDictionary \*\)result \{\s*if \(!\[result isKindOfClass:NSDictionary\.class\] \|\| !APFPickRequestHasHandoffEvidence\(result\)\) return;/);
  const upsert = extract(menu, '+ (void)upsertUnknownPickRecord:(NSDictionary *)record {', '\n+ (void)resolveUnknownRecordsForOrderIDs:');
  assert.match(upsert, /!APFPickRequestHasHandoffEvidence\(record\)/);
  assert.match(upsert, /entry\[@"handoffAt"\]/);
  assert.match(upsert, /entry\[@"submittedAt"\]/);
});

test('Batch UNKNOWN summaries preserve the handoff proof required by native recovery', () => {
  assert.match(agent, /handoffAt:Number\(x\.handoffAt\|\|0\),submittedAt:Number\(x\.submittedAt\|\|0\),handoffAmbiguous:!!x\.handoffAmbiguous/);
  assert.match(menu, /\[status isEqualToString:@"UNKNOWN"\] && APFPickRequestHasHandoffEvidence\(item\)/);
  assert.match(monitor, /handoffEvidenceStatus/);
  assert.match(monitor, /item\[@"handoffAt"\]/);
});
