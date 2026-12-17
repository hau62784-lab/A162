#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'frida-agent.js'), 'utf8');
const c = { send:()=>{}, recv:()=>{}, setTimeout:()=>1, clearTimeout:()=>{}, setInterval:()=>2, clearInterval:()=>{},
  Date, JSON, Math, String, Object, Array, Number, RegExp, Error, parseInt, isFinite, isNaN };
vm.createContext(c); vm.runInContext(src, c);
const units = [
  { key:'single:10801', orderCount:1, revenue:100000, cod:0, distanceKm:8, bearing:90, orderIds:[10801], events:[] },
  { key:'single:10802', orderCount:1, revenue:100000, cod:0, distanceKm:6, bearing:90, orderIds:[10802], events:[] }
];
c.smartOptimizeRoute = () => ({ distance:5, sequence:[{type:'P',orderId:10801,unitKey:units[0].key,coord:{lat:10.8,lon:106.7}}] });
c.smartRouteTurnCheck = () => true;
const limits = { maxAngle:180, maxTurn:180, maxDetour:2, maxOrders:5, beamWidth:8, filter:{}, minPrice:0, maxPrice:0,
  minCOD:0, maxCOD:0, minDistance:0, maxDistance:50000, costPerKm:1000 };
let result = c.smartEvaluateCombination(units, limits, {});
assert.equal(result.routeDistanceKm, 8, 'the reported route distance is lower-bounded by the longest standalone unit');
assert.equal(result.estimatedNetProfit, 192000, 'net profit uses the same 8 km basis displayed to the operator');
assert.equal(result.score, 24000, 'net profit per kilometre uses the combined route distance');
assert.equal(result.scoreBasis, 'estimated_net_profit_per_km');
limits.costPerKm = 0;
result = c.smartEvaluateCombination(units, limits, {});
assert.equal(result.score, 25000, 'when no cost/km is configured, gross revenue/km still uses the displayed combined distance');
assert.equal(result.estimatedNetProfit, null);
console.log('PASS Build 108: Cluster distance, estimated net profit and value/km score use one consistent route-distance basis');
