'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const agent = fs.readFileSync('frida-agent.js', 'utf8');
const bundle = fs.readFileSync('Sources/frida-agent-bundle.js', 'utf8');
const menu = fs.readFileSync('Sources/APFMenu.m', 'utf8');
const header = fs.readFileSync('Sources/FridaController.h', 'utf8');
const controller = fs.readFileSync('Sources/FridaController.m', 'utf8');
const start = agent.indexOf('function normalizeManualModeTestIDs(raw, mode) {');
const end = agent.indexOf('\nfunction currentRequestForTask(task) {', start);
assert.ok(start >= 0 && end > start, 'manual-ID mode preview/confirm functions must exist');
const source = agent.slice(start, end);
function makeCtx(opts = {}) {
  const events=[], sends=[], writes=[], logs=[];
  const state={pickRecoveryStatus:'ready',networkingObj:{},modeLivePickPreviews:{},nextModeLivePickId:0,pickedIds:{}, ...opts.state};
  const config={enabled:true,activeMode:'single',singleAutoPick:false,serverAutoPick:false,clusterAutoPick:false,autoPick:false,...opts.config};
  const context={STATE:state,CONFIG:config,URLS:{pick:'https://example.test/free-pick/pick',mpick:'https://example.test/free-pick/mpick'},
    Number,String,Array,Object,Math,Date,isFinite,parseInt,
    sendEvent:(type,payload)=>events.push({type,payload}),
    logEvent:(...args)=>logs.push(args),
    isModeAutoPickEnabled:()=>!!opts.auto,
    isPickOperationBusy:()=>!!opts.busy,
    hasUnresolvedPickOperationWork:()=>!!opts.unknown,
    getPickRequestTemplate:()=>opts.template===false?null:{token:'stub'},
    isPickOrderReserved:id=>!!opts.reserved?.includes(id),
    hasTrackedPickForOrder:id=>!!opts.tracked?.includes(id),
    memSet:(key,id,value)=>{state.pickedIds[String(id)]=value;writes.push(['set',key,String(id),value]);},
    memDelete:(key,id)=>{delete state.pickedIds[String(id)];writes.push(['delete',key,String(id)]);},
    sendPickSingle:(...args)=>{sends.push({route:'single',args});return opts.accept!==false;},
    sendPickBatch:(...args)=>{sends.push({route:'batch',args});return opts.accept!==false;},
    sendPickGroup:(...args)=>{sends.push({route:'mpick',args});return opts.accept!==false;}
  };
  vm.runInNewContext(source,context,{filename:'build148-mode-id-test.js'});
  return {context,events,sends,writes,logs,state,config};
}
for (const [mode,method,ids,route,endpoint,mechanism] of [
  ['single','single',[9999999],'single','https://example.test/free-pick/pick','/pick'],
  ['server','batch',[9999999,8888888],'batch','https://example.test/free-pick/pick','Batch'],
  ['server','mpick',[9999999,8888888],'mpick','https://example.test/free-pick/mpick','MPICK'],
  ['cluster','batch',[9999999,8888888,7777777],'batch','https://example.test/free-pick/pick','Cluster Batch']
]) test(`${mode}/${method}: accept entered fake IDs but dispatch only after confirmation via the existing ${route} PICK engine`,()=>{
  const {context,events,sends,state}=makeCtx();
  context.previewModeLivePickTest({mode,method,orderIds:ids});
  assert.equal(sends.length,0,'preview must not send POST');
  assert.equal(events.length,1);
  const preview=events[0].payload;
  assert.equal(events[0].type,'mode_live_pick_preview');
  assert.deepEqual(Array.from(preview.orderIds),ids);
  assert.equal(preview.endpoint,endpoint);
  assert.equal(preview.mechanism,mechanism);
  assert.equal(preview.price,undefined,'entered test IDs have no fabricated earnings');
  assert.ok(!('latestOrders' in state),'tests must NOT require a real order snapshot');
  assert.ok(preview.message.includes('request POST là THẬT'));
  context.confirmModeLivePickTest(mode,preview.token);
  assert.equal(sends.length,1);
  assert.equal(sends[0].route,route);
  const opts=sends[0].args.at(-1);
  assert.equal(opts.forceNotify,true,'use the regular result notification on success/failure');
  assert.equal(opts.mode,mode);
  assert.equal(opts.source,`mode_test_${mode}`);
  if (route==='single') assert.equal(opts.skipDuplicatePickLock,true,'Test Single bypasses duplicate pick lock');
  else assert.equal(opts.skipDuplicatePickLock,undefined,'Server/Cluster keep duplicate pick lock');
  if (route==='single') assert.equal(sends[0].args[0],ids[0]);
  else if (route==='batch') assert.deepEqual(Array.from(sends[0].args[0]),ids);
  else {
    assert.deepEqual(Array.from(sends[0].args[1]),ids);
    assert.match(sends[0].args[0],/^AUTOPICK_TEST_INVALID_/);
  }
  assert.equal(events.length,1,'no synthetic success, failed, match, or separate Test result event');
  context.confirmModeLivePickTest(mode,preview.token);
  assert.equal(sends.length,1,'one-use token blocks duplicate request');
  assert.equal(events.at(-1).type,'mode_pick_test_rejected','repeat confirmation is only an error popup, not a PICK notification');
});

test('Server MPICK accepts explicit pre_group_code and previews exact value',()=>{
  const {context,events,sends}=makeCtx();
  context.previewModeLivePickTest({mode:'server',method:'mpick',orderIds:[9999999,8888888],preGroupCode:'MY_GROUP_CODE'});
  const preview=events[0].payload;
  assert.equal(preview.preGroupCode,'MY_GROUP_CODE');
  context.confirmModeLivePickTest('server',preview.token);
  assert.equal(sends[0].route,'mpick');
  assert.equal(sends[0].args[0],'MY_GROUP_CODE');
});

test('Validation rejects malformed, duplicate or unsupported fake IDs before any POST',()=>{
  const bad=[
    {mode:'single',method:'single',orderIds:[1,2]},
    {mode:'single',method:'single',orderIds:[0]},
    {mode:'single',method:'single',orderIds:['999x']},
    {mode:'single',method:'single',orderIds:[-5]},
    {mode:'single',method:'single',orderIds:['00123']},
    {mode:'single',method:'single',orderIds:[9999999999999999]},
    {mode:'server',method:'batch',orderIds:[99]},
    {mode:'server',method:'batch',orderIds:[99,99]},
    {mode:'server',method:'batch',orderIds:[1,2,3,4,5,6,7,8,9,10,11]},
    {mode:'server',method:'mpick',orderIds:[99,99]},
    {mode:'cluster',method:'batch',orderIds:[9]},
    {mode:'cluster',method:'batch',orderIds:[99,99]},
    {mode:'server',method:'unknown',orderIds:[99,88]},
    {mode:'unknown',method:'single',orderIds:[9999999]}
  ];
  for (const item of bad) {
    const {context,events,sends}=makeCtx();
    context.previewModeLivePickTest(item);
    assert.equal(events[0].type,'mode_pick_test_rejected',JSON.stringify(item));
    assert.equal(sends.length,0,JSON.stringify(item));
  }
});

test('Build 162: Server Batch rejects duplicate IDs like every other mode, no duplicates reach the engine',()=>{
  const {context,events,sends}=makeCtx();
  context.previewModeLivePickTest({mode:'server',method:'batch',orderIds:[9999999,9999999,8888888]});
  assert.equal(events[0].type,'mode_pick_test_rejected');
  assert.match(events[0].payload.reason,/không trùng/);
  assert.equal(sends.length,0);
  assert.doesNotMatch(agent,/allowDuplicates/);
  assert.equal(agent,bundle);
});

test('Preflight blocks automated PICK, paused Foody, missing auth context and unresolved request',()=>{
  const cases=[
    {auto:true}, {busy:true}, {unknown:true}, {template:false},
    {config:{singleAutoPick:true}}, {config:{serverAutoPick:true}}, {config:{clusterAutoPick:true}},
    {config:{autoPick:true}}, {config:{enabled:false}},
    {state:{stopped:true}}, {state:{pickRecoveryStatus:'blocked'}}, {state:{networkingObj:null}}
  ];
  for (const opts of cases) {
    const {context,events,sends}=makeCtx(opts);
    context.previewModeLivePickTest({mode:'single',method:'single',orderIds:[9999999]});
    assert.equal(events[0].type,'mode_pick_test_rejected',JSON.stringify(opts));
    assert.equal(sends.length,0);
  }
});

test('Test Single allows duplicate pick IDs without touching pickedIds; Server/Cluster still block reserved/tracked IDs',()=>{
  for (const opts of [{reserved:[9999999]}, {tracked:[9999999]}]) {
    const {context,events,sends,state}=makeCtx({...opts,state:{pickedIds:{'9999999':'confirmed_picked'}}});
    context.previewModeLivePickTest({mode:'single',method:'single',orderIds:[9999999]});
    assert.equal(events[0].type,'mode_live_pick_preview',JSON.stringify(opts));
    context.confirmModeLivePickTest('single',events[0].payload.token);
    assert.equal(sends.length,1,'Test Single dispatches despite existing pick lock');
    assert.equal(sends[0].args.at(-1).skipDuplicatePickLock,true);
    assert.deepEqual(state.pickedIds,{'9999999':'confirmed_picked'},'Test Single must not overwrite/delete existing pickedIds');
  }
  for (const [mode,method,ids] of [['server','batch',[9999999,8888888]],['server','mpick',[9999999,8888888]],['cluster','batch',[9999999,8888888,7777777]]]) {
    for (const opts of [{reserved:[9999999]}, {tracked:[9999999]}]) {
      const {context,events,sends}=makeCtx(opts);
      context.previewModeLivePickTest({mode,method,orderIds:ids});
      assert.equal(events[0].type,'mode_pick_test_rejected',mode+'/'+method+' '+JSON.stringify(opts));
      assert.equal(sends.length,0);
    }
  }
});

test('Confirmation expires after 30 seconds, can be used once, and cannot bypass a later busy/UNKNOWN state',()=>{
  const {context,events,sends}=makeCtx();
  context.previewModeLivePickTest({mode:'server',method:'batch',orderIds:[10,20]});
  const token=events[0].payload.token;
  context.STATE.modeLivePickPreviews[token].createdAt -= 31000;
  context.confirmModeLivePickTest('server',token);
  assert.equal(sends.length,0);
  assert.equal(events.at(-1).type,'mode_pick_test_rejected');
  context.previewModeLivePickTest({mode:'single',method:'single',orderIds:[9999999]});
  const freshToken=events.at(-1).payload.token;
  context.STATE.pickRecoveryStatus='blocked';
  context.confirmModeLivePickTest('single',freshToken);
  assert.equal(sends.length,0);
});

test('A refused engine releases reservations, does not fabricate any PICK result',()=>{
  const {context,events,sends,state}=makeCtx({accept:false});
  context.previewModeLivePickTest({mode:'cluster',method:'batch',orderIds:[9999999,8888888]});
  context.confirmModeLivePickTest('cluster',events[0].payload.token);
  assert.equal(sends.length,1);
  assert.deepEqual(Object.keys(state.pickedIds),[]);
  assert.equal(events.at(-1).type,'mode_pick_test_rejected');
});

test('Native menu has exactly three mode Test buttons and Server MPICK/Batch picker, with text input and second confirmation',()=>{
  const start=menu.indexOf('+ (void)presentMenu {'),end=menu.indexOf('\n+ (void)detailMenu {',start);
  const menuText=menu.slice(start,end);
  for (const mode of ['Single','Server','Cluster']) assert.match(menuText,new RegExp('Test '+mode+'"'));
  assert.equal((menuText.match(/🧪 Test (Single|Server|Cluster)/g)||[]).length,3);
  assert.doesNotMatch(menuText,/Test Free-Pick|Test MPICK/);
  assert.doesNotMatch(menuText,/BẬT AutoPick|TẮT AutoPick/);
  assert.doesNotMatch(menuText,/Reset|p\.reset/);
  assert.match(menu,/showServerManualModeTestMethodPicker/);
  assert.match(menu,/MPICK · một request chùm/);
  assert.match(menu,/BATCH · một \/pick cho mỗi ID/);
  assert.match(menu,/showManualModeTestInput/);
  assert.match(menu,/addTextFieldWithConfigurationHandler/);
  assert.match(menu,/Delivery ID nhập:/);
  assert.match(menu,/Tôi đồng ý · gửi PICK thật/);
  assert.match(header,/previewModeLivePickTest:\(NSString \*\)mode orderIDs:/);
  assert.match(controller,/orderIds"\s*:\s*ids/);
  assert.match(controller,/mode_pick_test_rejected/);
  assert.match(controller,/mode_live_pick_preview/);
  assert.match(agent,/type === 'test_mode_live_confirm'/);
  assert.match(agent,/sendEvent\('pick_success'/);
  assert.match(agent,/sendEvent\('pick_failed'/);
  assert.match(agent,/sendEvent\('pick_batch_summary'/);
  assert.match(agent,/forceNotify:!!options.forceNotify,reservationKey:options.reservationKey/,
    'MPICK metadata must persist forceNotify into normal PICK response callbacks');
  assert.equal(agent,bundle);
});

test('Mode tests use normal PICK UNKNOWN notification when the real server result is ambiguous',()=>{
  const unknownStart=menu.indexOf('+ (void)notifyPickUnknown:(NSDictionary *)result {');
  const unknownEnd=menu.indexOf('\n+ (void)notifySuccessDetail:',unknownStart);
  assert.ok(unknownStart>=0&&unknownEnd>unknownStart);
  const unknownHandler=menu.slice(unknownStart,unknownEnd);
  assert.match(unknownHandler,/BOOL forceNotify = \[result\[@"forceNotify"\] boolValue\]/);
  assert.match(unknownHandler,/if \(forceNotify \|\| prefs\.notifyOnMatch\)/);
  assert.match(unknownHandler,/else if \(forceNotify \|\| prefs\.systemNotify\)/);
  assert.match(agent,/sendEvent\('pick_unknown',[\s\S]{0,600}?forceNotify:!!meta\.forceNotify/);
  assert.match(agent,/sendEvent\('pick_batch_summary'/);
  assert.doesNotMatch(agent.slice(agent.indexOf('function confirmModeLivePickTest('),agent.indexOf('function currentRequestForTask(')),
    /sendEvent\('pick_success'|sendEvent\('pick_failed'|sendEvent\('test_result'/);
});
