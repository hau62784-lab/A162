#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),source=fs.readFileSync(path.join(root,'frida-agent.js'),'utf8');
const events=[];const sandbox={send(m){events.push(m);},recv(){},setTimeout(){return 1;},clearTimeout(){},setInterval(){return 2;},clearInterval(){},Date,JSON,Math,String,Object,Array,Number,RegExp,Error,parseInt,isFinite};
vm.createContext(sandbox);vm.runInContext(source,sandbox,{filename:'frida-agent.js'});
let passed=0;function test(name,fn){fn();passed++;console.log('  ok - '+name);}
function order(fee,distance,cod,id=123){return{total_earnings_amount:fee,delivery_distance:distance,delivery_orders:[{delivery_order_id:id,shipping_fee:fee,ref_order_category:6,order_status:100,delivery_distance:distance,pickup_address_info:{latitude:10.78,longitude:106.69,address:'Quan 1'},dropoff_address_info:{latitude:10.79,longitude:106.70,address:'Quan 3'}}],orders:[{cod_amount:cod}]};}
const single={minPrice:30000,maxPrice:0,minDistance:5000,maxDistance:15000,minCOD:0,maxCOD:150000,preferredCategories:[6],preferredDistricts:[],districtFilterMode:0};
const server={...single,minPrice:100000,maxCOD:50000};
const cluster={...single,minPrice:200000,maxCOD:0,maxDistance:50000};
sandbox.CONFIG.filterProfiles={single,serverGroup:server,cluster};
sandbox.CONFIG.filterProfilesVersion=1;
sandbox.CONFIG.commonFilter={minPrice:9999999,maxPrice:0,minDistance:0,maxDistance:50000,minCOD:0,maxCOD:0,preferredCategories:[],preferredDistricts:[],districtFilterMode:0};
test('Single, Server and Cluster read only their own filter profile',()=>{
  const x=order(60000,9000,100000);
  assert.equal(sandbox.checkOrder(x,'single'),null);
  assert.equal(sandbox.checkOrder(x,'server'),'Giá thấp');
  assert.equal(sandbox.checkOrder(x,'cluster'),'Giá thấp');
  assert.equal(sandbox.smartCommonFilter().minPrice,30000,'smart cluster helper follows active mode; active defaults Single');
  sandbox.CONFIG.activeMode='cluster';assert.equal(sandbox.smartCommonFilter().minPrice,200000);
});
test('Server filter edits do not mutate Single or Cluster profiles',()=>{
  sandbox.CONFIG.filterProfiles.serverGroup.minPrice=150000;
  assert.equal(sandbox.CONFIG.filterProfiles.single.minPrice,30000);
  assert.equal(sandbox.CONFIG.filterProfiles.cluster.minPrice,200000);
  assert.equal(sandbox.checkOrder(order(120000,9000,10000),'server'),'Giá thấp');
});
test('Cluster checks aggregate price against the Cluster profile, not another mode',()=>{
  sandbox.CONFIG.activeMode='cluster';
  const a=order(150000,5000,0,201),b=order(60000,5000,0,202);
  assert.equal(sandbox.checkOrder(a,'cluster'),'Giá thấp');
  const units=sandbox.smartExtractUnits([a,b]);
  const filter=sandbox.smartCommonFilter();
  const limits={maxAngle:35,maxPickupGapKm:3.5,maxLateralKm:1,maxTurn:100,maxDetour:1.35,maxOrders:5,beamWidth:16,costPerKm:0,filter,minPrice:filter.minPrice,maxPrice:filter.maxPrice,minCOD:filter.minCOD,maxCOD:filter.maxCOD,minDistance:filter.minDistance,maxDistance:filter.maxDistance};
  const combined=sandbox.smartEvaluateCombination(units,limits,{});
  assert.equal(combined.ok,true);assert.equal(combined.totalPrice,210000);
});
test('live filter update republishes current snapshot immediately without dispatching PICK',()=>{
  sandbox.CONFIG.activeMode='single';
  sandbox.STATE.latestOrders=[order(60000,9000,10000,707)];
  sandbox.STATE.lastOrderUISnapshot='old-snapshot';
  let picks=0;sandbox.sendPickSingle=()=>{picks++;return true;};sandbox.sendPickGroup=()=>{picks++;return true;};sandbox.sendPickBatch=()=>{picks++;return true;};
  sandbox.applyAgentPrefs({filterProfiles:{single:{...single,minPrice:100000},serverGroup:server,cluster},filterProfilesVersion:1});
  const snap=events.filter(e=>e.type==='order_snapshot').at(-1);
  assert.ok(snap);assert.equal(snap.items[0].filterPassed,false);assert.equal(picks,0);
  const applied=events.filter(e=>e.type==='filters_applied').at(-1);
  assert.equal(applied.immediate,true);assert.equal(applied.dispatchTriggered,false);
});
test('confirmed automated PICK success stops shared AutoPick immediately',()=>{sandbox.CONFIG.stopAfterPick=false;sandbox.STATE.stopped=false;sandbox.STATE.activePickBatch=null;sandbox.STATE.pendingPickResponses=1;sandbox.STATE.isBusy=true;sandbox.STATE.pendingPickMeta=[{info:'single test',price:40000,orderId:123,source:'single_auto',status:'PREPARING',createdAt:Date.now(),wireRegisteredAt:Date.now()}];sandbox.ObjC={selector:s=>s,classes:{NSString:{stringWithString_:s=>({toString:()=>String(s)})}}};
  sandbox.handlePickResponse(JSON.stringify({code:0,msg:'success'}),{respondsToSelector_:()=>true,currentRequest:()=>({HTTPBody:()=>JSON.stringify({delivery_order_id:123})})});assert.equal(sandbox.STATE.stopped,true);assert.equal(sandbox.STATE.autoLoopStarted,false);});
test('live API test success does not stop AutoPick',()=>{sandbox.STATE.stopped=false;sandbox.STATE.activePickBatch=null;sandbox.STATE.pendingPickResponses=1;sandbox.STATE.isBusy=true;sandbox.STATE.pendingPickMeta=[{info:'live test',price:0,orderId:0,source:'live_test',status:'PREPARING',createdAt:Date.now()}];sandbox.handlePickResponse(JSON.stringify({code:0,msg:'success'}),null);assert.equal(sandbox.STATE.stopped,false);});
const prefs=fs.readFileSync(path.join(root,'Sources','APFPrefs.m'),'utf8'),menu=fs.readFileSync(path.join(root,'Sources','APFMenu.m'),'utf8'),ui=fs.readFileSync(path.join(root,'Sources','APFMainTabController.m'),'utf8'),bridge=fs.readFileSync(path.join(root,'Sources','FridaController.m'),'utf8');
test('native preferences persist independent profiles and migrate the previous shared filter to all modes',()=>{assert.match(prefs,/filterProfilesVersion/);assert.match(prefs,/independentProfiles\[\@"single"\] = \[base copy\]/);assert.match(prefs,/independentProfiles\[\@"serverGroup"\] = \[base copy\]/);assert.match(prefs,/independentProfiles\[\@"cluster"\] = \[base copy\]/);assert.match(prefs,/filterProfileForMode:/);});
test('filter editors select separate Single, Server and Cluster profiles',()=>{assert.match(menu,/Bộ lọc theo chế độ/);assert.match(menu,/filterProfileMenu:key title:title/);assert.match(menu,/setFilterProfile:\[profile copy\] forMode:mode/);assert.match(ui,/Bộ lọc riêng/);assert.match(ui,/filterProfileChanged:/);assert.match(ui,/setFilterProfile:\[profile copy\] forMode:self\.profileKey/);});
test('APFPrefs save notification immediately pushes the full profile dictionary while attached',()=>{assert.match(fs.readFileSync(path.join(root,'Sources','APFPrefs.h'),'utf8'),/FOUNDATION_EXPORT\s+NSNotificationName\s+const\s+APFPrefsDidChangeNotification\s*;/);assert.match(prefs,/NSNotificationName\s+const\s+APFPrefsDidChangeNotification\s*=\s*@"APFPrefsDidChangeNotification"\s*;/);assert.match(prefs,/postNotificationName:\s*APFPrefsDidChangeNotification\b/);assert.match(bridge,/addObserverForName:\@"APFPrefsDidChangeNotification"/);assert.match(bridge,/updatePrefs:\[\[APFPrefs shared\] toDictionary\]/);assert.match(source,/FILTER\.PROFILE_SYNCED/);assert.match(source,/dispatchTriggered:false/);});
console.log('PASS: '+passed+' independent-filter/live-sync tests');
