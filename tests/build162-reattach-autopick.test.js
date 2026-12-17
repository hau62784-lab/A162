'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const agent=fs.readFileSync('frida-agent.js','utf8');

function makeContext(){
  const events=[],loops=[];
  const ctx={send:x=>events.push(x),recv:()=>{},setTimeout:()=>1,clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{},Date,Math,JSON,String,Number,Object,Array,RegExp,Error,parseInt,parseFloat,isFinite,isNaN};
  vm.createContext(ctx);vm.runInContext(agent,ctx);
  const defaults={removeObjectForKey_(){},synchronize(){return true;}};
  ctx.ObjC={available:true,mainQueue:{},schedule:(_q,fn)=>fn(),selector:x=>x,classes:{
    NSUserDefaults:{standardUserDefaults:()=>defaults},
    NSString:{stringWithString_:s=>String(s)}
  }};
  ctx.startRefreshLoop=delay=>{loops.push(delay);ctx.STATE.autoLoopStarted=true;return loops.length;};
  ctx.restoreRequestTemplates=()=>{ctx.STATE.restoredOrderListRequest={restored:true};return 1;};
  return {ctx,events,loops};
}

const autoPrefs={enabled:true,activeMode:'single',autoPick:true,singleAutoPick:true,serverAutoPick:false,clusterAutoPick:false,singleEnabled:true,serverGroupEnabled:false,smartClusterEnabled:false,refreshIntervalMs:300,serverPickMethod:'batch'};

test('Build 162: prefs pushed before the 500ms session reset survive reattach and restart AutoPick',()=>{
  const {ctx,events,loops}=makeContext();
  assert.equal(ctx.STATE.pickRecoveryStatus,'pending');
  ctx.applyAgentPrefs(autoPrefs);
  assert.equal(ctx.CONFIG.singleAutoPick,true);
  assert.ok(ctx.STATE.pendingHostPrefs,'early prefs must be retained until recovery is ready');
  assert.equal(loops.length,0,'no refresh loop before templates are restored');

  ctx.initializeTargetPickRecovery();

  assert.equal(ctx.STATE.pickRecoveryStatus,'ready');
  assert.equal(ctx.STATE.pendingHostPrefs,null);
  assert.equal(ctx.CONFIG.enabled,true);
  assert.equal(ctx.CONFIG.singleAutoPick,true);
  assert.equal(ctx.CONFIG.autoPick,true);
  assert.equal(ctx.STATE.stopped,false);
  assert.equal(loops.length,1,'AutoPick refresh loop must start once recovery has restored the template');
  assert.equal(loops[0],0);
  assert.equal(ctx.STATE.autoLoopStarted,true);
  assert.equal(events.filter(e=>e.type==='pick_recovery_ready').length,1);
});

test('Build 162: prefs arriving after recovery start the loop from the restored order-list template',()=>{
  const {ctx,loops}=makeContext();
  ctx.STATE.pickRecoveryStatus='ready';
  ctx.STATE.restoredOrderListRequest={restored:true};
  ctx.applyAgentPrefs(autoPrefs);
  assert.equal(ctx.STATE.pendingHostPrefs,null);
  assert.equal(ctx.CONFIG.singleAutoPick,true);
  assert.equal(loops.length,1);
  assert.equal(ctx.STATE.autoLoopStarted,true);
});
