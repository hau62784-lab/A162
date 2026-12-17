'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const root = path.resolve(__dirname, '..');
const agent = fs.readFileSync(path.join(root, 'frida-agent.js'), 'utf8');
const bundle = fs.readFileSync(path.join(root, 'Sources/frida-agent-bundle.js'), 'utf8');
const controller = fs.readFileSync(path.join(root, 'Sources/FridaController.m'), 'utf8');
const menu = fs.readFileSync(path.join(root, 'Sources/APFMenu.m'), 'utf8');

function extractFunction(source, signature, nextSignature) {
  const start = source.indexOf(signature);
  const end = source.indexOf(nextSignature, start);
  assert.ok(start >= 0 && end > start, `function boundaries found for ${signature}`);
  return source.slice(start, end);
}

test('Startup replay is held until migration+restore, then ACKed by exact request ID', () => {
  const helper = extractFunction(agent,
    'function replayUnknownPickResolutionRecords(records) {',
    '\nfunction sendPickBatch(');
  const state = {
    pickRecoveryStatus: 'pending', pendingUnknownResolutionReplayRecords: [],
    pendingPickMeta: [], resolvingPickMeta: [], unknownPickMeta: [], pickedIds: {}
  };
  const ctx = { STATE: state, Array, Object, String, Number, parseInt };
  vm.runInNewContext(helper, ctx, { filename: 'build138-replay-queue.js' });
  const records = [{ requestId: 'REQ-READY', orderIds: [71], resolution: 'confirmed_not_picked' }];
  ctx.replayUnknownPickResolutionRecords(records);
  assert.equal(state.pendingUnknownResolutionReplayRecords.length, 1,
    'replay arriving before migration is queued, not executed');

  const events = [], logs = [], mutations = [];
  state.pickRecoveryStatus = 'ready';
  state.pendingUnknownResolutionReplayRecords = [];
  state.pendingPickMeta = [{ requestId: 'REQ-READY', orderId: 71, reservationOrderIds: [71] }];
  ctx.loadResolvedPickRequestIdSet = () => ({});
  ctx.ObjC = { available: true, classes: { NSUserDefaults: { standardUserDefaults: () => ({}) } } };
  ctx.reconcileUnknownReservations = record => {
    assert.equal(record.replay, true, 'startup replay is explicitly tagged as non-interactive');
    return true;
  };
  ctx.sendEvent = (type, payload) => events.push({ type, payload });
  ctx.logEvent = (level, code, message, details) => logs.push({ level, code, message, details });
  ctx.persistResolvedPickRequestId = id => mutations.push(['tombstone', id]);
  ctx.persistPickReservations = () => mutations.push(['reservations']);
  ctx.persistPickRequestLedger = () => mutations.push(['ledger']);
  ctx.memDelete = (...args) => mutations.push(['delete', ...args]);
  ctx.memSet = (...args) => mutations.push(['set', ...args]);
  ctx.replayUnknownPickResolutionRecords(records);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'unknown_replay_ack');
  assert.deepEqual(Array.from(events[0].payload.requestIds), ['REQ-READY']);
  assert.equal(events[0].payload.applied, 1);
});

test('A stale automatic replay is quiet and never emits the user-facing rejection event', () => {
  const reconcile = extractFunction(agent,
    'function reconcileUnknownReservations(data) {',
    '\nfunction replayUnknownPickResolutionRecords(');
  const events = [];
  const ctx = {
    STATE: { pendingPickMeta: [], resolvingPickMeta: [], unknownPickMeta: [], pickedIds: {}, pendingPickResponses: 0 },
    Array, Object, String, Number, parseInt,
    sendEvent: (type, payload) => events.push({ type, payload }),
    logEvent: () => {}
  };
  vm.runInNewContext(reconcile, ctx, { filename: 'build138-reconcile.js' });
  const stale = {
    requestId: 'REQ-STALE', batchId: 'BATCH-STALE', orderIds: [82],
    resolution: 'confirmed_not_picked', replay: true
  };
  assert.equal(ctx.reconcileUnknownReservations(stale), false);
  assert.equal(events.length, 0, 'automatic stale replay must not trigger forced PICK failure notification');

  stale.replay = false;
  assert.equal(ctx.reconcileUnknownReservations(stale), false);
  assert.equal(events.length, 1, 'a genuine operator action still reports a mismatch');
  assert.equal(events[0].type, 'unknown_reconciliation_rejected');
});

test('An unmatched stale resolution is tombstoned and ACKed without releasing another tracked order', () => {
  const helper = extractFunction(agent,
    'function replayUnknownPickResolutionRecords(records) {',
    '\nfunction sendPickBatch(');
  const state = {
    pickRecoveryStatus: 'ready', pendingUnknownResolutionReplayRecords: [],
    pendingPickMeta: [{ requestId: 'OTHER-REQ', orderId: 91, reservationOrderIds: [91] }],
    resolvingPickMeta: [], unknownPickMeta: [], pickedIds: { '91': 'sent', '92': 'unknown_restored' }
  };
  const events = [], mutations = [];
  const ctx = {
    STATE: state, Array, Object, String, Number, parseInt,
    ObjC: { available: true, classes: { NSUserDefaults: { standardUserDefaults: () => ({}) } } },
    loadResolvedPickRequestIdSet: () => ({}),
    reconcileUnknownReservations: () => false,
    sendEvent: (type, payload) => events.push({ type, payload }),
    logEvent: () => {},
    persistResolvedPickRequestId: id => mutations.push(['tombstone', id]),
    persistPickReservations: () => mutations.push(['reservations']),
    persistPickRequestLedger: () => mutations.push(['ledger']),
    memDelete: (...args) => { mutations.push(['delete', ...args]); delete state.pickedIds[args[1]]; },
    memSet: (...args) => mutations.push(['set', ...args])
  };
  vm.runInNewContext(helper, ctx, { filename: 'build138-stale-replay.js' });
  ctx.replayUnknownPickResolutionRecords([{
    requestId: 'STALE-REQ', orderIds: [91, 92], resolution: 'confirmed_not_picked'
  }]);
  assert.equal(events.length, 0, 'overlapping unresolved ID defers cleanup and produces no alert');
  assert.equal(mutations.some(m => m[0] === 'delete'), false, 'overlapping active request is never unlocked');

  state.pendingPickMeta = [];
  ctx.replayUnknownPickResolutionRecords([{
    requestId: 'STALE-REQ', orderIds: [92], resolution: 'confirmed_not_picked'
  }]);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'unknown_replay_ack');
  assert.ok(mutations.some(m => m[0] === 'tombstone' && m[1] === 'STALE-REQ'));
});

test('A stale replay cannot delete or overwrite a newer non-UNKNOWN reservation', () => {
  const helper = extractFunction(agent,
    'function replayUnknownPickResolutionRecords(records) {',
    '\nfunction sendPickBatch(');
  const state = {
    pickRecoveryStatus: 'ready', pendingUnknownResolutionReplayRecords: [],
    pendingPickMeta: [], resolvingPickMeta: [], unknownPickMeta: [],
    pickedIds: { '101': 'sent', '102': 'confirmed_picked', 'group-103': 'sent' }
  };
  const events = [], mutations = [];
  const ctx = {
    STATE: state, Array, Object, String, Number, parseInt,
    ObjC: { available: true, classes: { NSUserDefaults: { standardUserDefaults: () => ({}) } } },
    loadResolvedPickRequestIdSet: () => ({}),
    reconcileUnknownReservations: () => false,
    sendEvent: (type, payload) => events.push({ type, payload }),
    logEvent: () => {},
    persistResolvedPickRequestId: id => mutations.push(['tombstone', id]),
    persistPickReservations: () => mutations.push(['reservations']),
    persistPickRequestLedger: () => mutations.push(['ledger']),
    memDelete: (...args) => mutations.push(['delete', ...args]),
    memSet: (...args) => mutations.push(['set', ...args])
  };
  vm.runInNewContext(helper, ctx, { filename: 'build138-newer-reservation-guard.js' });

  ctx.replayUnknownPickResolutionRecords([
    { requestId: 'OLD-NOT-PICKED', orderIds: [101], resolution: 'confirmed_not_picked' },
    { requestId: 'OLD-PICKED', orderIds: [102], resolution: 'confirmed_picked' },
    { requestId: 'OLD-GROUP', orderIds: [103], reservationKey: 'group-103', resolution: 'confirmed_not_picked' }
  ]);
  assert.equal(events.length, 1, 'only the already-confirmed identical decision may be acknowledged');
  assert.deepEqual(Array.from(events[0].payload.requestIds), ['OLD-PICKED']);
  assert.equal(mutations.some(m => m[0] === 'delete' || m[0] === 'set'), false,
    'no conflicting reservation is deleted or overwritten');
  assert.ok(mutations.some(m => m[0] === 'tombstone' && m[1] === 'OLD-PICKED'));
  assert.equal(state.pickedIds['101'], 'sent');
  assert.equal(state.pickedIds['102'], 'confirmed_picked');
  assert.equal(state.pickedIds['group-103'], 'sent');
});

test('An applied startup replay is silent; only an operator reconciliation writes UNKNOWN logs', () => {
  const reconcile = extractFunction(agent,
    'function reconcileUnknownReservations(data) {',
    '\nfunction replayUnknownPickResolutionRecords(');
  const events = [], logs = [], lines = [], mutations = [];
  const request = { requestId: 'REQ-RESTORED', orderId: 111, reservationOrderIds: [111], batchId: '' };
  const ctx = {
    STATE: {
      pendingPickMeta: [], resolvingPickMeta: [], unknownPickMeta: [request],
      pickedIds: { '111': 'unknown_restored' }, pendingPickResponses: 0
    },
    Array, Object, String, Number, parseInt,
    sendEvent: (type, payload) => events.push({ type, payload }),
    logEvent: (...args) => logs.push(args),
    sendLog: line => lines.push(line),
    memSet: (...args) => mutations.push(['set', ...args]),
    memDelete: (...args) => mutations.push(['delete', ...args]),
    refreshPickBusyFlag: () => {},
    persistResolvedPickRequestId: id => mutations.push(['tombstone', id]),
    persistPickRequestLedger: () => mutations.push(['ledger'])
  };
  vm.runInNewContext(reconcile, ctx, { filename: 'build138-quiet-reconcile.js' });

  assert.equal(ctx.reconcileUnknownReservations({
    requestId: 'REQ-RESTORED', orderIds: [111], resolution: 'confirmed_not_picked', replay: true
  }), true);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'unknown_reconciled');
  assert.equal(events[0].payload.replayed, true);
  assert.equal(logs.length, 0, 'startup replay must not create warning/success log entries');
  assert.equal(lines.length, 0, 'startup replay must not create visible PICK log lines');

  ctx.STATE.unknownPickMeta = [{ ...request }];
  assert.equal(ctx.reconcileUnknownReservations({
    requestId: 'REQ-RESTORED', orderIds: [111], resolution: 'confirmed_not_picked', replay: false
  }), true);
  assert.equal(logs.length, 1, 'manual reconciliation remains auditable');
  assert.equal(lines.length, 1, 'manual reconciliation remains visible to the operator');
});

test('Native replay is dispatched only after readiness and acknowledged decisions are removed', () => {
  assert.match(controller, /innerType isEqualToString:@"pick_recovery_ready"[\s\S]*?replay_unknown_resolutions/);
  const readyAt = controller.indexOf('innerType isEqualToString:@"pick_recovery_ready"');
  const scriptReadyAt = controller.indexOf('FRIDA.HOOK.SCRIPT_READY');
  assert.ok(readyAt >= 0 && scriptReadyAt >= 0);
  const scriptReadySection = controller.slice(scriptReadyAt, controller.indexOf('if (self.logHandler)', scriptReadyAt));
  assert.doesNotMatch(scriptReadySection, /unknownPickResolutionReplayRecords|replay_unknown_resolutions/);
  assert.match(controller, /innerType isEqualToString:@"unknown_replay_ack"[\s\S]*?completeUnknownPickResolutionReplayForRequestIds:/);
  assert.match(controller, /innerType isEqualToString:@"unknown_reconciled"[\s\S]*?completeUnknownPickResolutionReplayForRequestIds:/);
  assert.match(menu, /completeUnknownPickResolutionReplayForRequestIds:[\s\S]*?kAPFUnknownPickResolutionReplayStoreKey/);
  assert.equal(agent, bundle, 'the source agent and embedded bundle are identical');
});

console.log('PASS Build138 UNKNOWN recovery: readiness handshake, quiet stale replay, request-scoped ACK, and no repeated startup PICK notifications');
