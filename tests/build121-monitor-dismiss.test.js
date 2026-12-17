#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

const monitor = fs.readFileSync('Sources/APFOperationMonitor.m', 'utf8');
const monitorHeader = fs.readFileSync('Sources/APFOperationMonitor.h', 'utf8');
const menu = fs.readFileSync('Sources/APFMenu.m', 'utf8');
const menuHeader = fs.readFileSync('Sources/APFMenu.h', 'utf8');
const ui = fs.readFileSync('Sources/APFOperationMonitorViewController.m', 'utf8');

assert.match(monitorHeader, /dismissBatchFromMonitorWithId:/);
assert.match(monitorHeader, /isBatchDismissedFromMonitorWithId:/);
assert.match(monitorHeader, /restoreAllDismissedBatchesFromMonitor/);
assert.match(monitor, /AutoPickPro_DismissedBatchMonitorIDs_V1/);
const batchDismissStart = monitor.indexOf('- (BOOL)dismissBatchFromMonitorWithId:');
const batchDismissEnd = monitor.indexOf('\n- (void)restoreAllDismissedBatchesFromMonitor', batchDismissStart);
assert.ok(batchDismissStart >= 0 && batchDismissEnd > batchDismissStart);
const batchDismiss = monitor.slice(batchDismissStart, batchDismissEnd);
assert.match(batchDismiss, /kAPFDismissedBatchMonitorIDsKey/);
assert.doesNotMatch(batchDismiss, /removeObjectsAtIndexes|removeObjectForKey:kAPFBatchMonitorStoreKey/,
  'dismissal hides the card but retains the underlying Batch snapshot for late responses and restore');
assert.doesNotMatch(batchDismiss, /kAPFPickReservationStoreKey|kAPFPickRequestLedgerStoreKey/,
  'hiding a Batch must not clear request correlation or reservation safety data');
const batchHistoryStart = monitor.indexOf('- (NSArray<NSDictionary *> *)batchHistory');
const batchHistoryEnd = monitor.indexOf('\n- (NSArray<NSDictionary *> *)uploadHistory', batchHistoryStart);
assert.match(monitor.slice(batchHistoryStart, batchHistoryEnd), /kAPFDismissedBatchMonitorIDsKey[\s\S]*containsObject:batchId/,
  'dismissed Batch rows are filtered out of the UI list');
const recordBatch = monitor.slice(monitor.indexOf('- (void)recordBatchSummary:'), monitor.indexOf('\n- (void)recordPickResponseLatency:', monitor.indexOf('- (void)recordBatchSummary:')));
assert.doesNotMatch(recordBatch, /dismissedIDs[\s\S]*containsObject:batchId[\s\S]*return/,
  'late progress snapshots continue updating the hidden Batch state');
const recovery = monitor.slice(monitor.indexOf('- (NSArray<NSDictionary *> *)markBatchesInterruptedOnLaunch'), monitor.indexOf('\n@end', monitor.indexOf('- (NSArray<NSDictionary *> *)markBatchesInterruptedOnLaunch')));
assert.match(recovery, /pendingResponseCount/,
  'hidden active Batch items still participate in restart recovery');

assert.match(menuHeader, /dismissUnknownPickRecordFromMonitor:/);
assert.match(menuHeader, /dismissUnknownPickRecordsForBatchId:/);
assert.match(menuHeader, /restoreAllDismissedUnknownRecordsFromMonitor/);
assert.match(menu, /AutoPickPro_DismissedUnknownPickKeys_V1/);
const unknownHistoryStart = menu.indexOf('+ (NSArray<NSDictionary *> *)unknownPickHistory');
const unknownHistoryEnd = menu.indexOf('\n+ (void)dismissUnknownPickRecordFromMonitor:', unknownHistoryStart);
assert.match(menu.slice(unknownHistoryStart, unknownHistoryEnd), /APFUnknownRecordWasDismissed/,
  'dismissed UNKNOWN rows are hidden from the UI list');
const unknownDismissStart = menu.indexOf('+ (void)dismissUnknownPickRecordFromMonitor:');
const unknownDismissEnd = menu.indexOf('\n+ (void)dismissUnknownPickRecordsForBatchId:', unknownDismissStart);
assert.ok(unknownDismissStart >= 0 && unknownDismissEnd > unknownDismissStart);
const unknownDismiss = menu.slice(unknownDismissStart, unknownDismissEnd);
assert.doesNotMatch(unknownDismiss, /APFRemovePersistentPickRequestLedger|APFUpdatePersistentPickReservations|kAPFPickRequestLedgerStoreKey|kAPFPickReservationStoreKey/,
  'hiding UNKNOWN must not falsely resolve a request or unlock an order');
assert.doesNotMatch(unknownDismiss, /removeObjectsAtIndexes/,
  'UNKNOWN reconciliation metadata remains available when the operator restores hidden records');
assert.match(menu, /restoreAllDismissedUnknownRecordsFromMonitor/);

assert.match(ui, /dismissBatchTapped:/);
assert.match(ui, /dismissUnknownTapped:/);
assert.match(ui, /restoreHiddenTapped/);
assert.match(ui, /Xóa Batch khỏi Giám sát\?/);
assert.match(ui, /Xóa UNKNOWN khỏi Giám sát\?/);
assert.match(ui, /KHÔNG hủy các request/);
assert.match(ui, /reservation vẫn được giữ/);
assert.match(ui, /Xóa khỏi Giám sát/);
assert.match(ui, /restoreAllDismissedBatchesFromMonitor/);
console.log('PASS Build 123 monitor dismissal: hide/restore pending Batch and UNKNOWN while preserving live requests, reconciliation data and reservations');
