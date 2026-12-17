#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const menu = fs.readFileSync('Sources/APFMenu.m', 'utf8');
const header = fs.readFileSync('Sources/APFMenu.h', 'utf8');
assert.match(header, /clearSkippedAssignmentHistory/);
const start = menu.indexOf('+ (NSUInteger)clearSkippedAssignmentHistory');
const end = menu.indexOf('\n+ (void)saveSkippedAssignment:', start);
assert.ok(start >= 0 && end > start);
const method = menu.slice(start, end);
assert.match(method, /removeObjectForKey:kAPFSkippedAssignmentHistoryKey/);
assert.match(menu, /Xóa tất cả Assignment đã bỏ qua/);
assert.match(menu, /Xóa toàn bộ Assignment đã bỏ qua\?/);
assert.match(menu, /clearSkippedAssignmentHistory/);
assert.match(menu, /không gửi PICK và không thay đổi trạng thái đơn trên Foody/);
console.log('PASS Build123 skipped assignments: confirm and clear all skipped Assignment history without sending PICK');
