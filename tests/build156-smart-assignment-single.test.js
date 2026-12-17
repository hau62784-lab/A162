'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {performance}=require('node:perf_hooks');
const source=fs.readFileSync('frida-agent.js','utf8');
const menu=fs.readFileSync('Sources/APFMenu.m','utf8')+'\n'+fs.readFileSync('Sources/APFNotificationFormat.h','utf8');
const ui=fs.readFileSync('Sources/TestViewController.m','utf8');
function setup(){
 const events=[],requests=[];const c={send:e=>events.push(e),recv:()=>{},setTimeout:()=>1,clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{},Date,Math,JSON,String,Number,Object,Array,RegExp,Error,parseInt,parseFloat,isFinite,isNaN};
 vm.createContext(c);vm.runInContext(source,c);c.STATE.pickRecoveryStatus='ready';c.CONFIG.activeMode='single';c.CONFIG.enabled=false;c.CONFIG.stopAfterPick=false;
 function str(v){return {toString:()=>String(v),dataUsingEncoding_:()=>({text:String(v),length:()=>({valueOf:()=>Buffer.byteLength(String(v))})})};}
 let seq=0;function req(){const ptr='mock-'+(++seq);return {handle:{toString:()=>ptr},headers:{},mutableCopy:()=>req(),setURL_(v){this.url=String(v)},setHTTPMethod_(v){this.method=String(v)},setTimeoutInterval_(v){this.timeout=v},setHTTPBody_(v){this.body=v},HTTPBody(){return this.body},setValue_forHTTPHeaderField_(v,k){this.headers[String(k)]=String(v)}};}
 c.ObjC={available:true,mainQueue:{},schedule:(_q,f)=>f(),selector:x=>x,classes:{NSURL:{URLWithString_:str},NSString:{stringWithString_:str,alloc:()=>({initWithData_encoding_:d=>str(d.text||'')})}}};
 c.STATE.networkingObj={sendRequest_responseType_incrementalUpdates_responseSender_:r=>requests.push(r)};c.getPickRequestTemplate=()=>({mutableCopy:()=>req()});c.refreshRequestHeaders=()=>{};c.getEmptyResponseBlock=()=>({});c.persistPickRequestLedger=()=>true;c.persistPickReservations=()=>true;
 return {c,events,requests};
}
function member(id,extra={}){return {delivery_order_id:id,ref_order_id:id+10000,delivery_distance:1005,earnings_amount:12000,shipping_fee:12000,driver_id:0,order_status:100,pickup_address_info:{latitude:10.8,longitude:106.7,address:'Pickup',shop_name:'Shop'},dropoff_address_info:{latitude:10.81,longitude:106.7,address:'Drop'},...extra};}
function single(id,extra={}){return {total_earnings_amount:12000,delivery_distance:1005,delivery_orders:[member(id,extra)],orders:[{order_id:id+10000,cod_amount:500}]};}
function group(){return {pre_group_code:'g1',total_earnings_amount:90000,delivery_distance:10000,delivery_orders:[member(31,{earnings_amount:undefined,shipping_fee:60000}),member(32,{earnings_amount:23000,shipping_fee:23000,delivery_distance:2050})],orders:[{order_id:10032,cod_amount:900},{order_id:10031,cod_amount:0}]};}
const endpoint='https://example.invalid/api/v6/assignment/get-assignment-info';
function sendSingle(c,ids){return c.manualPickFromLatest({mode:'single',singleBatch:true,orderIds:ids});}
function wire(requests){return requests.map(r=>JSON.parse(r.body.text).delivery_order_id);}
function summary(events){return events.filter(e=>e.type==='pick_batch_summary').at(-1);}
function taskFor(id,requestId){return {respondsToSelector_:()=>true,currentRequest:()=>({HTTPBody:()=>JSON.stringify({delivery_order_id:id}),valueForHTTPHeaderField_:n=>String(n)==='X-AutoPick-Request-ID'?{toString:()=>requestId}:null})};}

test('156 Single flattened rows are unique, per-member fields are exact, missing fees stay unknown',()=>{
 const {c,events}=setup();c.CONFIG.filterProfiles.single={minPrice:20000,minDistance:0,maxDistance:1004,minCOD:0,maxCOD:0};c.emitModeOrderSnapshot([single(10),single(31),group()]);const snap=events.find(e=>e.type==='order_snapshot');
 assert.equal(snap.items.length,3);const byId=Object.fromEntries(snap.items.map(x=>[x.orderId,x]));
 assert.equal(byId[31].fromServerGroup,true);assert.equal(byId[31].duplicateConflict,true);assert.equal(byId[31].available,false);assert.equal(byId[31].totalPrice,null);assert.equal(byId[31].totalCOD,0);assert.equal(byId[31].distanceMeters,1005);assert.equal(byId[32].totalPrice,23000);assert.equal(byId[32].totalCOD,900);assert.equal(byId[32].distanceKm,2.05);assert.equal(byId[32].direction.directionIndex,0);assert.equal(byId[32].filterReason,'Quá xa');assert.equal(byId[10].filterPassed,false);
});
test('156 exact distance threshold and independent direction profile; no dispatch during filter change',()=>{
 const {c,events,requests}=setup();c.STATE.latestOrders=[single(10)];c.CONFIG.filterProfiles.single={maxDistance:1004};c.emitModeOrderSnapshot(c.STATE.latestOrders);assert.equal(events.filter(e=>e.type==='order_snapshot').at(-1).items[0].filterReason,'Quá xa');
 c.applyAgentPrefs({filterProfiles:{single:{maxDistance:1005,directionFilterEnabled:true,directionMask:1},serverGroup:{directionFilterEnabled:true,directionMask:16}}});assert.equal(events.filter(e=>e.type==='order_snapshot').at(-1).items[0].filterPassed,true);assert.equal(requests.length,0);
});
test('156 Single manual one or several independent IDs use existing Batch, no new wire mechanism',()=>{
 for(const ids of [[10],[10,20]]){const {c,requests}=setup();c.STATE.latestOrders=[single(10),single(20)];assert.equal(sendSingle(c,ids),true);assert.deepEqual(wire(requests),ids);const batch=Object.values(c.STATE.pickBatches)[0];assert.equal(batch.responseMode,'CORRELATED');assert.equal(batch.mechanism,'Batch');assert.equal(batch.mode,'single');assert.equal(sendSingle(c,ids),false);assert.equal(requests.length,ids.length);}
});
test('156 partial fix: individual Server member or explicitly selected mixed IDs use Batch only',()=>{
 for(const ids of [[31],[10,32],[31,32]]){const {c,requests}=setup();c.STATE.latestOrders=[single(10),group()];assert.equal(sendSingle(c,ids),true);assert.deepEqual(wire(requests),ids);const b=Object.values(c.STATE.pickBatches)[0];assert.equal(b.mechanism,'Batch');assert.equal(b.responseMode,'CORRELATED');assert.equal(sendSingle(c,ids),false);assert.equal(requests.length,ids.length);}
});
test('156 partial fix: reject duplicate, assigned, reserved, invalid group and stale IDs',()=>{
 for(const [ids,scenario] of [[[10,10],'duplicate'],[[10],'assigned'],[[10],'reserved'],[[99],'stale'],[[31],'group duplicate'],[[32],'group assigned'],[[32],'group reserved'],[[32],'invalid group']]){const {c,requests}=setup();const row=single(10),g=group();if(scenario==='assigned')row.delivery_orders[0].driver_id=5;if(scenario==='reserved')c.STATE.pickedIds['10']='sent';if(scenario==='group assigned')g.delivery_orders[1].driver_id=5;if(scenario==='group reserved')c.STATE.pickedIds['32']='sent';if(scenario==='invalid group')delete g.pre_group_code;c.STATE.latestOrders=[row,g];if(scenario==='group duplicate')c.STATE.latestOrders.push(single(31));assert.equal(sendSingle(c,ids),false,scenario);assert.equal(requests.length,0,scenario);}
});
test('156 partial fix: Assignment one, full or selected subset uses correlated Batch',()=>{
 for(const ids of [[10],[31],[32],[31,32]]){const {c,requests,events}=setup();const p=ids[0]===10?single(10):group();c.processAssignmentPayload({code:0,data:{...p,assignment_id:55,deliveries:p.delivery_orders}},endpoint);const e=events.find(e=>e.type==='assignment_detected');assert.equal(e.members.length,p.delivery_orders.length);if(p.delivery_orders.length===2){assert.equal(e.totalCOD,900);assert.equal(e.members[0].totalPrice,null);}
 c.resolveAssignmentAction('55','batch',0,{orderIds:ids});assert.equal(requests.length,ids.length);assert.deepEqual(wire(requests).sort((a,b)=>a-b),ids);const b=Object.values(c.STATE.pickBatches)[0];assert.equal(b.responseMode,'CORRELATED');assert.equal(b.mechanism,'Batch');assert.equal(b.total,ids.length);assert.equal(b.assignmentId,'55');if(ids.length===1&&ids[0]===32){assert.equal(b.price,23000);assert.equal(b.items[0].memberDetails.totalCOD,900);assert.equal(c.STATE.pickedIds['31'],undefined);}}
});
test('156 partial fix: Assignment preserves source order and rejects malformed or unavailable selections',()=>{
 for(const ids of [[],[31,31],[999],[31,999],['31'],[0]]){const {c,requests}=setup();const g=group();c.processAssignmentPayload({code:0,data:{...g,assignment_id:55,deliveries:g.delivery_orders}},endpoint);c.resolveAssignmentAction('55','batch',0,{orderIds:ids});assert.equal(requests.length,0);assert.ok(c.STATE.pendingAssignments['55']);}
 const {c,requests}=setup();const g=group();g.delivery_orders.push(member(33,{delivery_distance:3000}));c.processAssignmentPayload({code:0,data:{...g,assignment_id:55,deliveries:g.delivery_orders}},endpoint);
 c.STATE.pickedIds['32']='sent';c.resolveAssignmentAction('55','batch',0,{orderIds:[32]});assert.equal(requests.length,0);
 c.resolveAssignmentAction('55','batch',0,{orderIds:[31,33]});assert.deepEqual(wire(requests),[33,31]);assert.equal(Object.values(c.STATE.pickBatches)[0].total,2);assert.equal(c.STATE.pickedIds['32'],'sent');
});
test('156 partial fix: Assignment incomplete group remains blocked',()=>{
 const {c,requests}=setup();const g=group();g.delivery_orders[1].delivery_order_id=0;c.processAssignmentPayload({code:0,data:{...g,assignment_id:55,deliveries:g.delivery_orders}},endpoint);c.resolveAssignmentAction('55','batch',0,{orderIds:[31]});assert.equal(requests.length,0);assert.ok(c.STATE.pendingAssignments['55']);
});
test('156 partial fix: server rejection for selected member does not report success or send unselected member',()=>{
 const {c,requests,events}=setup();const g=group();c.processAssignmentPayload({code:0,data:{...g,assignment_id:55,deliveries:g.delivery_orders}},endpoint);c.resolveAssignmentAction('55','batch',0,{orderIds:[32]});const b=Object.values(c.STATE.pickBatches)[0];c.handlePickResponse('{"code":1,"msg":"rejected"}',taskFor(32,b.items[0].requestId));const r=summary(events);assert.deepEqual(wire(requests),[32]);assert.equal(r.totalCount,1);assert.equal(r.failureCount,1);assert.equal(r.successCount,0);assert.equal(c.STATE.pickedIds['31'],undefined);
});
test('156 Batch actual response handling reports successful subtotal, failure and unknown without whole success',()=>{
 const {c,events}=setup();c.STATE.latestOrders=[single(10),single(20,{earnings_amount:17000}),single(30,{earnings_amount:24000})];assert.equal(sendSingle(c,[10,20,30]),true);const b=Object.values(c.STATE.pickBatches)[0];const requestId=id=>b.items.find(x=>x.orderId===id).requestId;
 c.handlePickResponse('{"code":1,"msg":"rejected"}',taskFor(20,requestId(20)));c.handlePickResponse('{"code":0,"msg":"success"}',taskFor(10,requestId(10)));c.handlePickResponse('{"msg":"ambiguous"}',taskFor(30,requestId(30)));const r=summary(events);assert.equal(r.successCount,1);assert.equal(r.failureCount,1);assert.equal(r.unknownCount,1);assert.equal(r.successfulPrice,12000);assert.equal(r.successfulCOD,500);assert.deepEqual(Array.from(r.items,x=>x.status),['SUCCESS','FAILED','UNKNOWN']);
});
test('156 UI source contracts: two primary Assignment actions, Single selection/footer and existing card reuse',()=>{
 assert.match(menu,/self\.pick\.enabled=self\.allowed&&self\.selected\.count>0/);assert.match(menu,/PICK %lu ĐƠN · BATCH/);assert.match(menu,/toggleMember:/);assert.match(menu,/Bỏ qua/);assert.match(menu,/close\.accessibilityLabel=@"Bỏ qua đơn được gán"/);assert.doesNotMatch(menu,/\[self control:@"Bỏ qua" action:@selector\(skip\)\]/);assert.match(menu,/successfulShippingFee/);assert.match(ui,/selectedSingleIDs intersectSet:eligible/);assert.match(ui,/scrollFooterBottom/);assert.match(ui,/PICK BATCH %lu ĐƠN/);assert.match(ui,/manualPickSingleBatchIDs:ids/);assert.match(ui,/pendingReusedCards/);assert.match(ui,/isKindOfClass:NSNumber.class\]/);
});
test('156 synthetic list 1000 independent deliveries: unique rows, unchanged snapshot suppressed',()=>{
 const {c,events}=setup();const rows=Array.from({length:1000},(_,i)=>single(i+100));const t=performance.now();c.emitModeOrderSnapshot(rows);const cold=performance.now()-t;c.emitModeOrderSnapshot(rows);const snaps=events.filter(e=>e.type==='order_snapshot');assert.equal(snaps.length,1);assert.equal(snaps[0].items.length,1000);console.log('Build156 synthetic Node list 1000 rows cold ms:',cold.toFixed(2));
});


test('156 fee update: distinct shipping fee fields, exact zero, unknown, original earnings unchanged',()=>{
 const {c}=setup(); const g=group(); g.delivery_orders[1].shipping_fee=0;
 const rows=c.buildSingleDisplay([single(10,{shipping_fee:13500}),single(20,{shipping_fee:undefined}),g],{});
 const byId=Object.fromEntries(rows.map(x=>[x.orderId,x]));
 assert.equal(byId[10].shippingFee,13500);assert.equal(byId[10].totalPrice,12000);
 assert.equal(byId[20].shippingFee,null);assert.equal(byId[31].shippingFee,60000);
 assert.equal(byId[31].totalPrice,null);assert.equal(byId[32].shippingFee,0);
 assert.equal(byId[32].totalPrice,23000);assert.equal(byId[31].available,true);
});
test('156 fee update: Assignment visual distance order is independent of original IDs',()=>{
 const {c,events}=setup();const g=group();g.delivery_orders.push(member(33,{delivery_distance:null,shipping_fee:8000}));
 c.processAssignmentPayload({code:0,data:{...g,assignment_id:56,deliveries:g.delivery_orders}},endpoint);
 const e=events.find(x=>x.type==='assignment_detected');
 assert.deepEqual(Array.from(e.members,m=>m.orderId),[31,32,33]);
 assert.deepEqual(Array.from(e.orderIds),[32,31,33]);assert.equal(e.members[0].shippingFee,60000);
 assert.match(menu,/self\.displayIDs=\[self\.ids sortedArrayUsingComparator/);
 assert.match(menu,/check\.tag=\(NSInteger\)i/);
 assert.match(menu,/row\.tag=\(NSInteger\)i/);
 assert.match(menu,/toggleMember:\(UIButton \*\)b\s*\{\[self toggleMemberAtIndex:b\.tag\];\}/);
 assert.match(menu,/assignmentCardTapped:\(UITapGestureRecognizer \*\)tap\s*\{if\(tap\.state==UIGestureRecognizerStateRecognized\)\[self toggleMemberAtIndex:tap\.view\.tag\];\}/);
 assert.match(menu,/toggleMemberAtIndex:\(NSInteger\)index\s*\{if\(index<0\|\|index>=self\.displayIDs\.count\)return;NSNumber \*oid=self\.displayIDs\[index\];/);assert.match(menu,/for\(NSNumber \*oid in self\.ids\)if\(\[self\.selected containsObject:oid\]\)/);
 assert.doesNotMatch(ui,/Shipping fee riêng/);
 assert.match(ui,/mainPrice=\[shippingFee isKindOfClass:NSNumber.class\]/);
});

// Sanitized fixture mirrors the food-order shape supplied by the user.
test('156 food snapshot displays explicit receiver payment and surge without inventing COD',()=>{
 const {c,events}=setup();const p=single(42,{shipping_fee:18911,delivery_distance:5181,surge_fee:2000,ref_order_code:'FOOD-42'});
 p.orders=[{order_id:10042,order_code:'FOOD-42',external_order_code:'  VD-42  ',order_category:0,receiver_payment_amount:0}];
 p.total_earnings_amount=18911;p.delivery_distance=5181;
 const before=c.buildSingleDisplay([p],{})[0];c.emitModeOrderSnapshot([p]);
 const row=events.find(e=>e.type==='order_snapshot').items[0];
 assert.equal(row.shippingFee,18911);assert.equal(row.distanceKm,5.18);
 assert.equal(row.displayInfo.foodOrderCode,'FOOD-42');assert.equal(row.displayInfo.externalOrderCode,'VD-42');assert.equal(row.displayInfo.receiverPaymentAmount,0);assert.equal(row.displayInfo.surgeFee,2000);
 assert.equal(row.displayCOD,0);assert.equal(row.totalCOD,before.totalCOD);assert.equal(row.filterPassed,before.filterPassed);assert.equal(row.available,before.available);
});
test('156 select-all icon and text use fixed leading alignment; UI motion honors accessibility',()=>{
 const header=fs.readFileSync('Sources/APFCompactCheck.h','utf8');
 const app=fs.readFileSync('Sources/AppDelegate.m','utf8');
 assert.match(header,/contentHorizontalAlignment=UIControlContentHorizontalAlignmentCenter/);
 assert.match(header,/UIAccessibilityIsReduceMotionEnabled/);
 assert.match(app,/\[super sendEvent:event\]/);
 assert.match(ui,/displayInfo/);assert.match(ui,/NSLineBreakByWordWrapping/);
});

test('156 COD display prefers explicit zero, falls back only to receiver amount, preserves unknown',()=>{
 const {c}=setup();
 assert.equal(c.displayCODForMember({}, {cod_amount:0,receiver_payment_amount:55}),0);
 assert.equal(c.displayCODForMember({}, {receiver_payment_amount:248916}),248916);
 assert.equal(c.displayCODForMember({}, {merchant_paid_amount:78390}),null);
 const p=single(42);p.orders=[{order_id:10042,receiver_payment_amount:0}];
 const rows=c.buildSingleDisplay([p],{});const prior=rows[0].totalCOD;
 c.enrichOrderSnapshotDisplay([p],rows);assert.equal(rows[0].displayCOD,0);assert.equal(rows[0].totalCOD,prior);
});

test('156 waybill display uses external_order_code only, never substitutes internal codes',()=>{
 const {c}=setup();const p=single(42,{ref_order_code:'REF-42',delivery_order_code:'DO-42'});
 for(const value of [undefined,null,'','   ','  VD-42  ']){
   p.orders=[{order_id:10042,order_code:'INTERNAL-42',external_order_code:value}];
   const rows=c.buildSingleDisplay([p],{});
   c.enrichOrderSnapshotDisplay([p],rows);
   assert.equal(rows[0].displayInfo.externalOrderCode,value==='  VD-42  '?'VD-42':'');
 }
});

test('156 food display code uses commercial code and preserves delivery identity',()=>{
 const {c}=setup();
 const p=single(42,{ref_order_category:0,ref_order_code:'30116-641705706'});
 p.orders=[{order_id:10042,order_category:0,order_code:'30116-641705706',external_order_code:''}];
 const rows=c.buildSingleDisplay([p],{});c.enrichOrderSnapshotDisplay([p],rows);
 assert.equal(rows[0].displayInfo.foodOrderCode,'30116-641705706');assert.equal(rows[0].orderIds[0],42);
 assert.equal(c.foodDisplayOrderCode({ref_order_category:6,ref_order_code:'REF'},{order_category:6,order_code:'OTHER'}),'');
 assert.equal(c.foodDisplayOrderCode({ref_order_category:0,ref_order_code:'REF'},{}),'REF');
 assert.equal(c.foodDisplayOrderCode({},{order_code:'UNKNOWN'}),'');
 assert.match(ui,/visibleCode=displayIDs\.count\?\[displayIDs componentsJoinedByString:@" · "\]/);
 assert.match(ui,/NSString \*code=foodCode\.length\?foodCode:externalCode;/);
 assert.match(ui,/Mã vận đơn: %@/);
 assert.doesNotMatch(ui,/visibleCode=foodCode/);
});

test('156 Single filter amounts are independent of actual earnings and COD',()=>{
 const {c}=setup();
 c.CONFIG.filterProfiles.single={minPrice:10000,maxPrice:100000,minCOD:0,maxCOD:1000};
 const food=single(42,{shipping_fee:11800,ref_order_category:0});
 food.orders=[{order_id:10042,order_category:0,receiver_payment_amount:0}];
 const g=group();g.delivery_orders[0].shipping_fee=91981;
 const rows=c.buildSingleDisplay([food,g],{});
 const f=rows.find(x=>x.orderId===42),m=rows.find(x=>x.orderId===31);
 assert.equal(f.singleMatchPrice,11800);assert.equal(f.singleMatchCOD,0);assert.equal(f.singleCODSource,'receiver_payment_amount');assert.equal(f.totalCOD,null);assert.equal(f.filterPassed,true);assert.equal(f.autoEligible,true);
 assert.equal(m.singleMatchPrice,91981);assert.equal(m.totalPrice,null);assert.equal(m.filterPassed,true);assert.equal(m.autoEligible,true);
 food.orders[0].cod_amount=2000;assert.equal(c.buildSingleDisplay([food],{})[0].filterReason,'COD cao');
 delete food.orders[0].cod_amount;delete food.orders[0].receiver_payment_amount;assert.equal(c.buildSingleDisplay([food],{})[0].filterPassed,false);
});
test('156 Single auto Batch mixes eligible standalone and server members, respecting direction, duplicate and reservation guards',()=>{
 const {c,events}=setup();c.CONFIG.enabled=true;c.CONFIG.singleAutoPick=true;c.STATE.stopped=false;c.CONFIG.filterProfiles.single={minPrice:10000,directionFilterEnabled:true,directionMask:1};
 const low=single(10,{shipping_fee:12000}),high=single(20,{shipping_fee:50000}),middle=single(30,{shipping_fee:30000}),south=single(40,{shipping_fee:99000,dropoff_address_info:{latitude:10.79,longitude:106.7,address:'South'}}),taken=single(50,{shipping_fee:60000,driver_id:3}),reserved=single(60,{shipping_fee:70000}),dup=single(31,{shipping_fee:80000});
 const orders=[low,high,middle,south,taken,reserved,dup,group()];
 c.STATE.pickedIds['60']='sent';
 let calls=[];c.sendPickBatch=(ids,price,label,map,opts)=>{calls.push({ids:Array.from(ids),opts});return true;};c.sendPickSingle=()=>{throw Error('Unexpected Single /pick');};
 c.STATE.modeSwitchGuard=1;c.processOrderList({code:0,data:{orders}});assert.equal(calls.length,0);
 c.processOrderList({code:0,data:{orders}});assert.equal(calls.length,1);assert.deepEqual(calls[0].ids,[20,30,32,10]);assert.equal(calls[0].opts.mechanism,'Batch');assert.equal(calls[0].opts.mode,'single');
 c.processOrderList({code:0,data:{orders}});assert.equal(calls.length,1,'reserved IDs cannot be sent twice');
 assert.equal(events.find(e=>e.type==='match').mechanism,'Batch');
});

test('156 mixed Single Batch picks only matched members; top group member notification is individual',()=>{
 const {c,events}=setup();c.CONFIG.enabled=true;c.CONFIG.singleAutoPick=true;c.STATE.stopped=false;
 c.CONFIG.filterProfiles.single={minPrice:10000,maxPrice:100000,minCOD:0,maxCOD:1000,directionFilterEnabled:true,directionMask:1};
 const g=group(),one=single(10,{shipping_fee:30000});
 g.delivery_orders[0].shipping_fee=91981;g.delivery_orders[1].dropoff_address_info={latitude:10.79,longitude:106.7,address:'South'};
 let batch=null;c.sendPickBatch=(ids,price,label,map,options)=>{batch={ids:Array.from(ids),price,options};return true;};
 c.processOrderList({code:0,data:{orders:[one,g]}});
 assert.deepEqual(batch.ids,[31,10]);assert.equal(batch.options.mechanism,'Batch');
 assert.equal(batch.options.direction.directionIndex,0);assert.equal(batch.options.memberDetails[31].totalPrice,null);
 const match=events.find(e=>e.type==='match');
 assert.deepEqual(Array.from(match.order.delivery_orders,d=>d.delivery_order_id),[31]);assert.equal(match.order.total_earnings_amount,91981);assert.equal(match.order.__orderDirection.directionIndex,0);
 assert.deepEqual(Array.from(match.order.__singleMatchRows,x=>x.orderId),[31,10]);
 assert.equal(match.order.__singleMatchRows[0].singleMatchPrice,91981);
 assert.equal(match.order.__singleMatchRows[1].singleMatchPrice,30000);
 assert.equal(match.order.__singleAutoEnabled,true);
 assert.equal(g.total_earnings_amount,90000);assert.equal(g.delivery_orders.length,2);
});

test('156 grouped Single notification retains each fee, COD, direction and provenance; partial result excludes failed fees',()=>{
 const {c,events,requests}=setup();c.CONFIG.enabled=true;c.CONFIG.singleAutoPick=true;c.STATE.stopped=false;
 c.CONFIG.filterProfiles.single={minPrice:10000,directionFilterEnabled:true,directionMask:1};
 const g=group();g.delivery_orders[0].shipping_fee=91981;g.delivery_orders[1].dropoff_address_info={latitude:10.79,longitude:106.7,address:'South'};
 const one=single(10,{shipping_fee:11800,ref_order_category:0});
 one.orders=[{order_id:10010,order_category:0,receiver_payment_amount:0}];
 c.processOrderList({code:0,data:{orders:[one,g]}});
 assert.deepEqual(wire(requests),[31,10]);
 const match=events.find(x=>x.type==='match');
 assert.deepEqual(Array.from(match.order.__singleMatchRows,x=>[x.orderId,x.singleMatchPrice,x.singleMatchCOD]),[[31,91981,0],[10,11800,0]]);
 assert.equal(match.order.__singleMatchRows[0].fromServerGroup,true);
 assert.equal(match.order.__singleMatchRows[1].singleCODSource,'receiver_payment_amount');
 const batch=Object.values(c.STATE.pickBatches)[0];
 const request=id=>batch.items.find(x=>x.orderId===id).requestId;
 c.handlePickResponse('{"code":0,"msg":"success"}',taskFor(31,request(31)));
 c.handlePickResponse('{"code":1,"msg":"rejected"}',taskFor(10,request(10)));
 const s=summary(events);assert.equal(s.successCount,1);assert.equal(s.failureCount,1);
 assert.equal(s.successfulPrice,null);assert.equal(s.items[0].memberDetails.singleMatchPrice,91981);
 assert.equal(s.items[1].memberDetails.singleMatchPrice,11800);
 assert.equal(s.items[0].memberDetails.singleMatchCOD,0);
 const fee=s.items.filter(x=>x.status==='SUCCESS'||x.status==='CONFIRMED_PICKED').reduce((sum,x)=>sum+x.memberDetails.singleMatchPrice,0);
 assert.equal(fee,91981);
 assert.match(menu,/__singleMatchRows/);assert.match(menu,/Tiền công riêng thành công/);
 assert.match(menu,/APFNFCOD/);assert.match(menu,/count==expected/);
});
test('156 grouped match is emitted once for the same candidate set even with auto disabled',()=>{
 const {c,events,requests}=setup();c.CONFIG.enabled=true;c.CONFIG.singleAutoPick=false;
 const orders=[single(1,{shipping_fee:20000}),single(2,{shipping_fee:30000})];
 c.processOrderList({code:0,data:{orders}});c.processOrderList({code:0,data:{orders:orders.slice().reverse()}});
 const matches=events.filter(x=>x.type==='match');assert.equal(matches.length,1);assert.equal(matches[0].order.__singleAutoEnabled,false);
 assert.deepEqual(Array.from(matches[0].order.__singleMatchRows,x=>x.orderId),[2,1]);assert.equal(requests.length,0);
});

test('156 Server and Cluster presentation uses unit totals only once, preserves exact partial ID and known COD',()=>{
 const {c}=setup();const g=group(),one=single(10);
 const map=c.notificationMemberMap(g);assert.equal(map[31].notificationUnitPrice,90000);assert.equal(map[32].notificationUnitPrice,90000);
 const rows=[{orderId:31,status:'FAILED',memberDetails:map[31]},{orderId:32,status:'SUCCESS',memberDetails:map[32]}];
 let amounts=c.notificationBatchAmounts(rows);assert.equal(amounts.originalPrice,90000);assert.equal(amounts.originalCOD,900);assert.equal(amounts.confirmedPrice,null);assert.equal(amounts.confirmedCOD,900);
 rows[0].status='SUCCESS';amounts=c.notificationBatchAmounts(rows);assert.equal(amounts.confirmedPrice,90000);
 rows[0].status='FAILED';rows[1].status='FAILED';amounts=c.notificationBatchAmounts(rows);assert.equal(amounts.confirmedPrice,0);assert.equal(amounts.confirmedCOD,0);
 const solo=c.notificationMemberMap(one)[10];rows.push({orderId:10,status:'SUCCESS',memberDetails:solo});
 amounts=c.notificationBatchAmounts(rows);assert.equal(amounts.originalPrice,102000);assert.equal(amounts.confirmedPrice,12000);assert.equal(amounts.confirmedCOD,500);
 rows[0].status='RESULT_RECEIVED';rows[1].status='UNKNOWN';amounts=c.notificationBatchAmounts(rows);assert.equal(amounts.confirmedCount,1);assert.equal(amounts.confirmedPrice,12000);
 assert.match(menu,/APFResultStatusLabel/);assert.match(menu,/❌ Thất bại/);assert.doesNotMatch(menu,/Tiền công chùm nhận một phần chưa xác định/);assert.match(menu,/Tiền công ban đầu/);assert.match(menu,/Tiền công riêng thành công/);
});
test('156 Server BATCH exact responses retain individual failure and confirmed COD in notification',()=>{
 const {c,events,requests}=setup();const g=group();c.CONFIG.activeMode='server';c.CONFIG.serverPickMethod='batch';c.STATE.latestOrders=[g];
 assert.equal(c.manualPickFromLatest({mode:'server',orderIds:[31,32]}),true);assert.equal(requests.length,2);
 const b=Object.values(c.STATE.pickBatches)[0];const request=id=>b.items.find(x=>x.orderId===id).requestId;
 c.handlePickResponse('{"code":1,"msg":"rejected"}',taskFor(31,request(31)));
 c.handlePickResponse('{"code":0,"msg":"success"}',taskFor(32,request(32)));
 const s=summary(events);assert.equal(s.successCount,1);assert.equal(s.failureCount,1);
 assert.equal(s.items.find(x=>x.orderId===31).status,'FAILED');assert.equal(s.items.find(x=>x.orderId===32).status,'SUCCESS');
 assert.equal(s.notificationAmounts.confirmedPrice,null);assert.equal(s.notificationAmounts.confirmedCOD,900);
});

test('156 Cluster notification uses route from selected units and counts group price once',()=>{
 const {c}=setup();const g=group(),one=single(10);
 c.SMART_CLUSTER_CACHE.units=[{key:'g',parent:g},{key:'s',parent:one}];
 const map=c.notificationMemberMap(g,{unitKeys:['g','s'],routeDistanceKm:18.5,kmPhatSinh:0});
 const items=[31,32,10].map(orderId=>({orderId,status:'SUCCESS',memberDetails:map[orderId]}));
 const totals=c.notificationBatchAmounts(items);
 assert.equal(totals.originalPrice,102000);assert.equal(totals.confirmedPrice,102000);assert.equal(totals.routeKm,18.5);assert.equal(totals.extraKm,0);
 assert.match(menu,/notification_text/);assert.match(menu,/Tuyến ban đầu/);
});

test('156 match notifications omit automatic/manual status footer in all modes',()=>{
 const start=menu.indexOf('+ (void)notifyMatchDetail:(NSDictionary *)order mode:');
 const end=menu.indexOf('+ (NSUInteger)unknownPickCount',start);
 assert.ok(start>=0&&end>start);
 const match=menu.slice(start,end);
 assert.doesNotMatch(match,/Thủ công · chỉ báo đơn khớp|Đã bật tự động PICK/);
 assert.match(match,/__singleMatchRows/);assert.match(match,/__notificationRows/);
});

test('156 strict shipping fee basis and partial totals, never substitute earnings',()=>{
 const {c}=setup();const g=group();
 g.delivery_orders[0].shipping_fee=91981;g.delivery_orders[1].shipping_fee=32412;
 c.CONFIG.filterProfiles.serverGroup={minPrice:100000};
 assert.equal(c.orderShippingFee(g),124393);assert.equal(c.checkOrder(g,'server'),null);
 const map=c.notificationMemberMap(g);
 const result=c.batchShippingAmounts([{status:'SUCCESS',memberDetails:map[31]},{status:'FAILED',memberDetails:map[32]}]);
 assert.equal(result.totalShippingFee,124393);assert.equal(result.successfulShippingFee,91981);assert.equal(result.failedShippingFee,32412);
 delete g.delivery_orders[1].shipping_fee;
 assert.equal(c.orderShippingFee(g),null);assert.equal(c.checkOrder(g,'server'),'Chưa xác định phí giao');
});

test('156 fee totals exclude unresolved and unsent IDs and retain missing fee as unknown',()=>{
 const {c}=setup();const items=[{status:'SUCCESS',memberDetails:{shippingFee:0}},{status:'FAILED',memberDetails:{shippingFee:32412}},{status:'UNKNOWN',memberDetails:{shippingFee:11800}},{status:'NOT_SENT',memberDetails:{shippingFee:20000}}];
 let totals=c.batchShippingAmounts(items);assert.equal(totals.successfulShippingFee,0);assert.equal(totals.failedShippingFee,32412);assert.equal(totals.unknownShippingFee,11800);assert.equal(totals.notSentShippingFee,20000);
 delete items[1].memberDetails.shippingFee;totals=c.batchShippingAmounts(items);assert.equal(totals.failedShippingFee,null);assert.equal(totals.totalShippingFee,null);assert.equal(totals.successfulShippingFee,0);
 const g=group();g.delivery_orders[0].shipping_fee=0;assert.equal(c.orderShippingFee(g),23000);g.delivery_orders.push(g.delivery_orders[0]);assert.equal(c.orderShippingFee(g),null);
});

test('156 display-only source earnings are separate from member shipping fees',()=>{
 const {c}=setup();const g=group();const map=c.notificationMemberMap(g);
 assert.equal(map[31].sourceOriginalPrice,90000);assert.equal(map[31].sourceOriginalKey,map[32].sourceOriginalKey);assert.equal(map[31].sourceOriginalSize,2);
 assert.equal(map[31].totalPrice,null);
 assert.match(ui,/apfOriginalFeeLabel/);assert.doesNotMatch(ui,/apfCompactFeeRows/);assert.match(menu,/APFOriginalFeeContext/);assert.match(menu,/Đơn bị từ chối/);
});

test('156 five member shipping totals keep exact 2/5 fees and original earnings',()=>{
 const {c}=setup();const fees=[78045,15217,28560,45438,19814];const parent={pre_group_code:'fixture-5',total_earnings_amount:125098,delivery_orders:fees.map((fee,i)=>member(i+1,{shipping_fee:fee,earnings_amount:undefined})),orders:fees.map((fee,i)=>({order_id:i+10001,cod_amount:0}))};
 const map=c.notificationMemberMap(parent);const rows=fees.map((fee,i)=>({orderId:i+1,status:i===0||i===3?'SUCCESS':'FAILED',memberDetails:map[i+1]}));
 const amounts=c.notificationBatchAmounts(rows),shipping=c.batchShippingAmounts(rows);assert.equal(amounts.originalPrice,125098);assert.equal(amounts.confirmedPrice,null);assert.equal(shipping.totalShippingFee,187074);assert.equal(shipping.successfulShippingFee,123483);assert.equal(shipping.failedShippingFee,63591);
 assert.match(menu,/APFNotificationFormatBatch/);assert.match(menu,/Tiền công riêng thành công/);
});

// Regression: identical member data in the independent list and a group is one row.
test('158 Single source deduplication retains actual conflicts and reservation checks',()=>{
 const {c}=setup(); const g=group(), copy={delivery_orders:[{...g.delivery_orders[0]}],orders:[{...g.orders[1]}]};
 for(const orders of [[g,copy],[copy,g],[g,JSON.parse(JSON.stringify(g))]]){
  const rows=c.buildSingleDisplay(orders,{}), r=rows.find(r=>r.orderId===31);
  assert.equal(rows.filter(r=>r.orderId===31).length,1);assert.equal(r.fromServerGroup,true);assert.equal(r.duplicateConflict,false);assert.equal(r.available,true);
 }
 for(const conflict of [{...g,pre_group_code:'g2'}, {...copy,delivery_orders:[{...copy.delivery_orders[0],driver_id:5}]}, {...copy,delivery_orders:[{...copy.delivery_orders[0],ref_order_id:777}]}]){
  const r=c.buildSingleDisplay([g,conflict],{}).find(r=>r.orderId===31);assert.equal(r.duplicateConflict,true);assert.equal(r.available,false);
 }
 const reserved=c.buildSingleDisplay([g,copy],{'31':'RESERVED'}).find(r=>r.orderId===31);assert.equal(reserved.available,false);
 const internal={...g,delivery_orders:[g.delivery_orders[0],g.delivery_orders[0]]};assert.equal(c.buildSingleDisplay([internal],{})[0].duplicateConflict,true);
});
