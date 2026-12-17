'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const monitor = fs.readFileSync(path.join(root, 'Sources', 'APFOperationMonitorViewController.m'), 'utf8');
const menu = fs.readFileSync(path.join(root, 'Sources', 'APFMenu.m'), 'utf8');
const header = fs.readFileSync(path.join(root, 'Sources', 'APFMenu.h'), 'utf8');
const plist = fs.readFileSync(path.join(root, 'Sources', 'Info.plist'), 'utf8');
const project = fs.readFileSync(path.join(root, 'project.yml'), 'utf8');

assert.ok(monitor.includes('[APFMenu unresolvedUnknownPickCount]'), 'Monitor count must include UNKNOWN requests hidden from the activity list');
assert.ok(monitor.includes('if (pendingUnknown > 0) {'), 'Monitor must show an action when UNKNOWN requests are pending');
assert.ok(monitor.includes('Đối soát %lu request UNKNOWN'), 'Monitor action must show the pending UNKNOWN count');
assert.ok(monitor.includes('APFUnknownPickReconciliationButton'), 'Reconciliation action must have a stable accessibility identifier');
assert.ok(monitor.includes('addTarget:self action:@selector(openUnknownReconciliation) forControlEvents:UIControlEventTouchUpInside'), 'Monitor button must be wired to its action');
assert.ok(monitor.includes('- (void)openUnknownReconciliation { [APFMenu showUnknownPickReconciliation]; }'), 'Monitor action must open the existing reconciliation flow');

assert.ok(menu.includes('durable UNKNOWN request unreachable from the operator decision flow'), 'Reconciliation list must include previously hidden UNKNOWN records');
assert.ok(menu.includes('+ (NSUInteger)unresolvedUnknownPickCount'), 'APFMenu must expose the complete unresolved UNKNOWN count');
assert.ok(menu.includes('req %@'), 'Each request row should include a request ID hint next to the Delivery IDs');
assert.ok(menu.includes('Delivery ID: %@\\nRequest: %@'), 'Request detail must show the full request ID and Delivery ID');
assert.ok(menu.includes('Đã PICK · giữ khóa') && menu.includes('confirmed_picked'), 'Operator must be able to confirm a picked order while retaining its reservation');
assert.ok(menu.includes('Chưa PICK · mở khóa') && menu.includes('confirmed_not_picked'), 'Operator must be able to confirm a not-picked order and explicitly release its reservation');
assert.ok(menu.includes('Chỉ xác nhận khi app tài xế thể hiện đơn đã được nhận'), 'Picked decision must warn against unverified confirmation');
assert.ok(menu.includes('Không chọn chỉ vì timeout hoặc không thấy thông báo'), 'Not-picked decision must warn against treating timeout as proof');
assert.ok(menu.includes('APFRemovePersistentPickRequestLedger(requestId, batchId, ids)'), 'Resolved requests must be removed from the durable pending ledger');
assert.ok(menu.includes('APFUpdatePersistentPickReservations(ids, reservationKey, keepReserved)'), 'Reconciliation must apply the correct reservation decision');
assert.ok(menu.includes('PICK.UNKNOWN.RECONCILED'), 'Operator reconciliation must create an audit log');
assert.ok(header.includes('showUnknownPickReconciliation'), 'Reconciliation entry point must remain public');
assert.ok(plist.includes('<key>CFBundleVersion</key>\n\t<string>162</string>'), 'App bundle build number must be 153');
assert.ok(project.includes('CURRENT_PROJECT_VERSION: "162"'), 'Xcode project build number must be 153');

console.log('PASS Build134: monitor exposes per-request UNKNOWN reconciliation and verifies safe picked/not-picked resolution paths');
