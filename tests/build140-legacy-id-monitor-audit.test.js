#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const menu=fs.readFileSync('Sources/APFMenu.m','utf8');
const monitor=fs.readFileSync('Sources/APFOperationMonitor.m','utf8');
const vc=fs.readFileSync('Sources/APFOperationMonitorViewController.m','utf8');
const controller=fs.readFileSync('Sources/FridaController.m','utf8');
const agent=fs.readFileSync('frida-agent.js','utf8');
for (const src of [menu,monitor,controller,agent]) {
  assert.doesNotMatch(src,/BUILD134_PURGED_LEGACY_REQUEST_IDS|BUILD134_PURGED_LEGACY_ORDER_IDS/);
}
assert.doesNotMatch(menu,/APFBuild134RecordMatchesRetiredRequests/);
assert.doesNotMatch(monitor,/APFMonitorRecordContainsRetiredLegacyPick/);
assert.doesNotMatch(vc,/legacyAuditSectionWithSnapshot|purgeLegacyIDsTapped|auditLegacyIDsTapped|KIỂM TRA 3 ID LEGACY/);
assert.doesNotMatch(agent,/legacy_pick_storage_audit|audit_legacy_pick_storage/);
assert.match(menu,/resetSessionPickState/);
assert.match(agent,/resetTargetSessionPickState/);
console.log('PASS Build148: no per-ID blacklist/audit UI, generic cold-session reset only');
