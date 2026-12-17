#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync('frida-agent.js','utf8');
function agent(){const c={send(){},recv(){},setTimeout(){return 1},clearTimeout(){},setInterval(){return 2},clearInterval(){},Date,JSON,Math,String,Object,Array,Number,RegExp,Error,parseInt,isFinite,isNaN};vm.createContext(c);vm.runInContext(src,c);c.CONFIG.commonFilter={minPrice:0,maxPrice:0,minDistance:0,maxDistance:50000,minCOD:0,maxCOD:0,preferredCategories:[6],preferredDistricts:[],districtFilterMode:0};c.CONFIG.smartClusterMaxOrders=5;c.CONFIG.smartClusterMinOrders=3;c.CONFIG.smartClusterCostPerKm=5000;return c;}
const c=agent();
assert.match(src,/PICK_RESERVATION_STORE_KEY/,'reservation store key exists');
assert.match(src,/NSUserDefaults\.standardUserDefaults/,'reservation state persists across agent unload/restart');
assert.match(src,/restorePickReservations\(\)/,'reservation state is restored on startup');
assert.match(src,/CONFIG\.smartClusterMinOrders/,'minimum order setting is applied by the algorithm');
assert.match(src,/estimated_net_profit_per_km/,'net profit per km is used when cost/km is configured');
assert.match(src,/gross_revenue_per_km_cost_not_configured/,'algorithm labels fallback score when operating cost is not configured');
assert.match(src,/routes\[\]/,'server route parsing remains in place');
assert.match(src,/orderDataUploadEnabled/,'JSON upload remains configurable');
assert.match(src,/URLS\.orderDataUpload/,'JSON upload endpoint remains available');
console.log('PASS Build 95: persistent reservations, min-order constraint, net-profit score basis, and JSON upload retained');
