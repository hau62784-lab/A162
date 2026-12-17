'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const src=fs.readFileSync('frida-agent.js','utf8');
const menu=fs.readFileSync('Sources/APFMenu.m','utf8');
function context(){const events=[];const c={send:e=>events.push(e),recv:()=>{},setTimeout:()=>1,clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{}};vm.createContext(c);vm.runInContext(src,c);return {c,events};}
function readAssignment(data){const {c,events}=context();c.processAssignmentPayload({code:0,data},'https://example.invalid/api/v6/assignment/get-assignment-info');return events.find(e=>e.type==='assignment_detected');}
const delivery=(id,ref,fee,meters)=>({delivery_order_id:id,ref_order_id:ref,shipping_fee:fee,delivery_distance:meters,pickup_address_info:{latitude:10.8,longitude:106.6,contact_name:'Shop '+id,address:'Pickup '+id},dropoff_address_info:{latitude:10.75,longitude:106.7,address:'Drop '+id}});
const sample=()=>({assignment_id:123,delivery_distance:29979,total_earnings_amount:156254,deliveries:[delivery(1,101,33967,9058),delivery(2,102,64875,17300),delivery(3,103,29887,7970),delivery(4,104,52796,14079),delivery(5,105,52713,14057)],orders:[{order:{order_id:105,cod_amount:0}},{order:{order_id:102,cod_amount:248916}},{order:{order_id:101,cod_amount:0}},{order:{order_id:104,cod_amount:0}},{order:{order_id:103,cod_amount:0}}]});
test('Assignment wrapped commercial orders: exact reference join, fees, COD, distance order, independent group earnings',()=>{const data=sample(),original=JSON.stringify(data),e=readAssignment(data);assert.equal(e.totalCOD,248916);assert.equal(e.displayPrice,156254);assert.equal(e.distance,29979);assert.deepEqual(Array.from(e.members,m=>m.orderId),[3,1,5,4,2]);assert.deepEqual(Array.from(e.members,m=>m.totalCOD),[0,0,0,0,248916]);assert.equal(e.members.reduce((n,m)=>n+m.shippingFee,0),234238);assert.equal(e.members[0].distanceKm,7.97);assert.equal(e.members[0].pickupShop,'Shop 3');assert.equal(JSON.stringify(data),original);});
test('Assignment preserves flat schema; missing and duplicate references do not become zero',()=>{let data=sample();data.orders[0]=data.orders[0].order;assert.equal(readAssignment(data).totalCOD,248916);data.orders.push({order:{order_id:102,cod_amount:0}});let e=readAssignment(data);assert.equal(e.totalCOD,null);assert.equal(e.members.find(m=>m.orderId===2).totalCOD,null);data=sample();delete data.orders[1].order.cod_amount;assert.equal(readAssignment(data).totalCOD,null);});
test('Assignment card presentation has separated fees, metadata, pickup/drop and direction palette',()=>{assert.match(menu,/Tiền công ban đầu: %@/);assert.match(menu,/Tiền công riêng: %@/);assert.match(menu,/COD %@ · Tuyến %@/);assert.match(menu,/fee\.textColor=UIColor\.systemGreenColor/);assert.match(menu,/direction\.textColor=APFAssignmentDirectionColor/);assert.match(menu,/LẤY · %@/);assert.match(menu,/self label:@"GIAO"/);assert.match(menu,/scroll\.heightAnchor constraintGreaterThanOrEqualToConstant:60/);assert.match(menu,/self\.pick\.enabled=self\.allowed&&self\.selected\.count>0/);});
if(process.env.AP_ASSIGNMENT_JSON)test('Actual local Assignment fixture (not shipped)',()=>{const data=JSON.parse(fs.readFileSync(process.env.AP_ASSIGNMENT_JSON,'utf8')).data;const e=readAssignment(data);assert.equal(e.members.length,5);assert.equal(e.totalCOD,248916);assert.equal(e.displayPrice,156254);assert.equal(e.distance,29979);assert.equal(e.members.reduce((n,m)=>n+m.shippingFee,0),234238);assert.deepEqual(Array.from(e.members,m=>m.distanceMeters),[7970,9058,14057,14079,17300]);assert.deepEqual(Array.from(e.members,m=>m.totalCOD),[0,0,0,0,248916]);console.log('Actual fixture direction:',e.direction.directionText,JSON.stringify(Array.from(e.members,m=>({fee:m.shippingFee,km:m.distanceKm,cod:m.totalCOD,direction:m.direction.directionText}))));});

test('Assignment COD presentation fallback keeps decision COD and unknown values intact',()=>{
 const data=sample();delete data.orders[1].order.cod_amount;data.orders[1].order.receiver_payment_amount=248916;
 let e=readAssignment(data);assert.equal(e.totalCOD,null);assert.equal(e.displayCOD,248916);
 assert.equal(e.members.find(m=>m.orderId===2).displayCOD,248916);
 delete data.orders[1].order.receiver_payment_amount;e=readAssignment(data);assert.equal(e.displayCOD,null);
});

test('Assignment food order code is presentation-only and original ID survives',()=>{
 const d=sample();d.orders[1].order.order_category=0;d.orders[1].order.order_code='30116-641705706';
 const e=readAssignment(d), member=e.members.find(x=>x.orderId===2);
 assert.equal(member.foodOrderCode,'30116-641705706');assert.ok(e.orderIds.includes(2));
 assert.equal(e.members.find(x=>x.orderId===1).foodOrderCode,'');
 assert.match(menu,/#%@",oid\]/);assert.doesNotMatch(menu,/#%@ · Phí giao riêng",oid\]/);
 assert.match(menu,/Mã vận đơn: %@",foodCode\]/);
});

test('One-order Assignment popup uses one plain shipping-fee heading; comparison remains multi-order only',()=>{
 const start=menu.indexOf('UILabel *heading=[self label:self.ids.count>1');
 const end=menu.indexOf('id routeMeters=self.assignment',start);
 assert.ok(start>=0&&end>start);
 const header=menu.slice(start,end);
 assert.match(header,/if\(self\.ids\.count>1\)\{\s*UILabel \*earnings=.*Tiền công ban đầu: %@/);
 assert.match(header,/earnings\.textColor=UIColor\.secondaryLabelColor;\[main addArrangedSubview:earnings\];\s*\}/);
 assert.match(header,/self\.ids\.count>1\?@"Tiền công riêng: %@":@"Tiền công: %@"/);
 assert.match(header,/APFKnownCurrency\(self\.assignment\[@"totalShippingFee"\]\)/);
 assert.match(menu,/self\.ids\.count>1\?@"Tiền công riêng":@"Tiền công",APFKnownCurrency\(priceKnown\?@\(price\):nil\)/);
});
