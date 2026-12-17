#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const monitor = fs.readFileSync('Sources/APFOperationMonitor.m', 'utf8');
const monitorHeader = fs.readFileSync('Sources/APFOperationMonitor.h', 'utf8');
const menu = fs.readFileSync('Sources/APFMenu.m', 'utf8');
const menuHeader = fs.readFileSync('Sources/APFMenu.h', 'utf8');
const ui = fs.readFileSync('Sources/APFOperationMonitorViewController.m', 'utf8');
const tabs = fs.readFileSync('Sources/TestViewController.m', 'utf8');
const settings = fs.readFileSync('Sources/APFMainTabController.m', 'utf8');

assert.match(monitorHeader, /clearAllMonitorHistory/);
const clearStart = monitor.indexOf('- (NSDictionary<NSString *,NSNumber *> *)clearAllMonitorHistory');
const clearEnd = monitor.indexOf('\n- (NSArray<NSDictionary *> *)markBatchesInterruptedOnLaunch', clearStart);
assert.ok(clearStart >= 0 && clearEnd > clearStart);
const clear = monitor.slice(clearStart, clearEnd);
assert.match(clear, /kAPFDismissedBatchMonitorIDsKey/);
assert.match(clear, /kAPFBatchMonitorStoreKey/);
assert.match(clear, /kAPFUploadMonitorStoreKey/);
assert.match(clear, /kAPFPickLatencyStoreKey/);
assert.doesNotMatch(clear, /kAPFPickRequestLedgerStoreKey|kAPFPickReservationStoreKey/,
  'clear all must not cancel requests, erase correlation, or release reservations');
assert.match(menuHeader, /dismissAllUnknownRecordsFromMonitor/);
assert.match(menu, /clearFinishedUnknownMonitorHistory/);
assert.match(ui, /Xóa tất cả log\?/);
assert.match(ui, /clearAllMonitorHistory/);
assert.match(ui, /clearFinishedUnknownMonitorHistory/);
assert.match(ui, /request đang gửi/);
assert.match(ui, /xử lý response đến muộn/);
assert.match(ui, /HOẠT ĐỘNG GẦN ĐÂY/);
assert.doesNotMatch(ui, /HIỆU SUẤT GẦN ĐÂY|THEO DÕI VẬN HÀNH|Upload JSON/,
  'monitor UI should stay compact and avoid redundant panels');
assert.doesNotMatch(tabs, /makeButton:@"Tiện ích"/);
assert.match(settings, /@"title":@"Tiện ích"[\s\S]*?@"action":@"openUtilities"/);
assert.doesNotMatch(settings, /makeButton:@"⋯\s+Tiện ích"/);
console.log('PASS Build123 monitor: clear all visible history including pending/UNKNOWN; preserve live request safety; compact activity list; Utilities button without ellipsis');
