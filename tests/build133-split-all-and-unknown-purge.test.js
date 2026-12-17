#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const agent=fs.readFileSync('frida-agent.js','utf8');
const bundle=fs.readFileSync('Sources/frida-agent-bundle.js','utf8');
const menu=fs.readFileSync('Sources/APFMenu.m','utf8');
const monitor=fs.readFileSync('Sources/APFOperationMonitor.m','utf8');
const controller=fs.readFileSync('Sources/FridaController.m','utf8');
assert.equal(agent,bundle,'standalone and embedded agents must be byte-identical');
assert.match(agent,/function acquirePickOperation\(kind, batchId\)/);
assert.match(agent,/One global PICK operation at a time/);
for(const mode of ['single','batch','mpick'])
  assert.match(agent,new RegExp("acquirePickOperation\\('"+mode+"'"));
assert.match(agent,/splitAllCodeOnlySuccess:\(mode==='server'\|\|mode==='cluster'\)/);
assert.doesNotMatch(agent,/function consumeSplitAllCodeOnlyResponse\(json, task\)/);
assert.match(agent,/No anonymous SPLIT_ALL response attribution/);
assert.doesNotMatch(agent,/function hasActiveSplitAllBatch\(\)/);
assert.match(agent,/hasPickHandoffEvidence/);
assert.match(menu,/APFPickRequestHasHandoffEvidence/);
assert.match(menu,/resetSessionPickState/);
assert.doesNotMatch(controller,/preparePersistentPickStateBeforeFrida/);
assert.doesNotMatch(monitor,/APFMonitorRecordContainsRetiredLegacyPick/);
assert.doesNotMatch(agent,/BUILD134_PURGED_LEGACY_REQUEST_IDS|BUILD134_PURGED_LEGACY_ORDER_IDS|isBuild134PurgedLegacyOrderId/);
console.log('PASS Build148: global single-flight PICK, shared SPLIT_ALL, general handoff evidence and zero hardcoded legacy IDs');
