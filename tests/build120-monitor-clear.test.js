#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const monitor = fs.readFileSync('Sources/APFOperationMonitor.m', 'utf8');
const monitorHeader = fs.readFileSync('Sources/APFOperationMonitor.h', 'utf8');
const ui = fs.readFileSync('Sources/APFOperationMonitorViewController.m', 'utf8');
const start = monitor.indexOf('- (NSDictionary<NSString *,NSNumber *> *)clearCompletedHistory {');
const end = monitor.indexOf('\n- (NSArray<NSDictionary *> *)markBatchesInterruptedOnLaunch', start);
assert.ok(start >= 0 && end > start, 'history clearing method exists');
const clear = monitor.slice(start, end);
assert.match(monitorHeader, /clearCompletedHistory/);
assert.match(clear, /pending > 0 \|\| unknown > 0 \|\| \[batch\[@"interrupted"\] boolValue\]/);
for (const state of ['UNKNOWN', 'QUEUED', 'PREPARING', 'HANDOFF', 'SUBMITTED']) {
  assert.ok(clear.includes(`@"${state}"`), `clear operation preserves ${state} batch items`);
}
assert.match(clear, /isEqualToString:@"STARTED"/,
  'an in-flight upload remains in history');
assert.match(clear, /removeObjectForKey:kAPFPickLatencyStoreKey/,
  'completed latency samples can be cleared');
assert.doesNotMatch(clear, /kAPFUnknownPickLedgerKey|kAPFPickRequestLedgerStoreKey|kAPFPickReservationStoreKey/,
  'the UNKNOWN reconciliation ledger, request ledger and reservation locks are untouched');
assert.match(ui, /initWithTitle:@"Xóa tất cả"/);
assert.match(ui, /Xóa tất cả log\?/);
assert.match(ui, /Xóa tất cả/);
assert.match(ui, /clearFinishedUnknownMonitorHistory/);
assert.match(ui, /clearAllMonitorHistory/);
assert.match(ui, /Đã xóa log/);
console.log('PASS Build 120 Monitor clear action preserves active requests, UNKNOWN state and in-flight uploads');
