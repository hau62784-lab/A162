#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const agent=fs.readFileSync('frida-agent.js','utf8');
const native=fs.readFileSync('Sources/FridaController.m','utf8');
const start=agent.indexOf('function initializeTargetPickRecovery() {');
const end=agent.indexOf('\nSTATE.configTimer = setTimeout(function () {\n    STATE.configTimer = null;\n    loadConfigFromDisk();',start);
assert.ok(start>=0&&end>start);
const calls=[];
const STATE={disposed:false,pickRecoveryAttempts:0,pickRecoveryStatus:'pending',pickRecoveryReadySent:false,
  pendingUnknownManualResolutions:[{}],pendingUnknownResolutionReplayRecords:[{}]};
const ctx={STATE,ObjC:{available:true},parseInt,String,
  resetTargetSessionPickState:()=>{calls.push('reset');return true},
  restoreRequestTemplates:()=>{calls.push('restoreTemplates');return 0},
  sendEvent:(type,payload)=>calls.push({type,payload})};
vm.runInNewContext(agent.slice(start,end),ctx);
ctx.initializeTargetPickRecovery();
assert.equal(STATE.pickRecoveryStatus,'ready');
assert.equal(STATE.pickRecoveryReadySent,true);
assert.equal(STATE.pendingUnknownManualResolutions.length,0);
assert.equal(STATE.pendingUnknownResolutionReplayRecords.length,0);
assert.equal(calls.filter(x=>x.type==='pick_recovery_ready').length,1);
ctx.initializeTargetPickRecovery();
assert.equal(calls.filter(x=>x.type==='pick_recovery_ready').length,1,'ready handshake must not repeat');
const failed={...STATE,pickRecoveryStatus:'pending',pickRecoveryReadySent:false};
const failedCtx={STATE:failed,ObjC:{available:true},parseInt,String,resetTargetSessionPickState:()=>false,
  restoreRequestTemplates:()=>{calls.push('restoreTemplates');return 0},
  sendEvent:(type,payload)=>calls.push({type,payload})};
vm.runInNewContext(agent.slice(start,end),failedCtx);
failedCtx.initializeTargetPickRecovery();
assert.equal(failed.pickRecoveryStatus,'blocked');
const lazyStart=agent.indexOf('var globalBlocks = { empty: null };');
const lazyEnd=agent.indexOf('\nfunction loadConfigFromDisk()',lazyStart);
assert.ok(lazyStart>=0&&lazyEnd>lazyStart);
let created=0;
const lazy={ObjC:{available:true,Block:function(){created++}}};
vm.runInNewContext(agent.slice(lazyStart,lazyEnd),lazy);
assert.equal(created,0);
lazy.getEmptyResponseBlock();lazy.getEmptyResponseBlock();assert.equal(created,1);
assert.match(native,/FRIDA\.SPAWN\.RESUMED_BEFORE_SCRIPT/);
assert.match(native,/resumeBeforeAttach\s*=\s*\(iosMajor\s*>=\s*26\)/);
console.log('PASS Build148: session reset readiness, fail-closed initialization and lazy Objective-C callbacks');
