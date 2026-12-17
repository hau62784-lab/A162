#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const menu=fs.readFileSync('Sources/APFMenu.m','utf8');
const plist=fs.readFileSync('Sources/Info.plist','utf8');
const project=fs.readFileSync('project.yml','utf8');
const workflow=fs.readFileSync('.github/workflows/build.yml','utf8');
assert.doesNotMatch(menu,/\bisSupersetOfSet\s*:/);
assert.doesNotMatch(menu,/verifiedTombstoneRequestIDs|verifiedTombstoneOrderIDs/);
assert.doesNotMatch(menu,/APFBuild134PurgedRequestIDs/);
assert.match(plist,/<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
assert.match(project,/CURRENT_PROJECT_VERSION: "162"/);
assert.match(workflow,/grep -Fx "162"/);
assert.match(workflow,/AutoPick-Pro-v6\.6\.12-build162\.ipa/);
console.log('PASS Build152 Foundation compatibility and build/version metadata');
