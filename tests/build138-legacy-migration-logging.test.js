#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const native = fs.readFileSync('Sources/FridaController.m','utf8');
const menu = fs.readFileSync('Sources/APFMenu.m','utf8');
const agent = fs.readFileSync('frida-agent.js','utf8');
const header = fs.readFileSync('Sources/APFMenu.h','utf8');
assert.match(native,/FRIDA\.ATTACH\.REUSED/);
assert.doesNotMatch(native,/PICK\.MIGRATION\.LEGACY_STATE_ALREADY_CLEAN|PICK\.MIGRATION\.LEGACY_RECORDS_REMOVED/);
assert.doesNotMatch(menu,/APFBuild134PurgedRequestIDs|APFPurgeRetiredUnknownPickStateForBuild134/);
assert.doesNotMatch(header,/preparePersistentPickStateBeforeFrida/);
assert.doesNotMatch(agent,/PICK\.MIGRATION\.TARGET_DEFAULTS_PURGED|purgeBuild134LegacyPickStateInTargetDefaults/);
assert.match(menu,/resetSessionPickState/);
assert.match(agent,/resetTargetSessionPickState/);
console.log('PASS Build148: removed legacy migration logic and its repeated startup logs; session reset used instead');
