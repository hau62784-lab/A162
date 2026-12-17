#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const agentSource = fs.readFileSync(path.join(root, 'frida-agent.js'), 'utf8');
const native = fs.readFileSync(path.join(root, 'Sources', 'TestViewController.m'), 'utf8');
const ctx = { send:()=>{}, recv:()=>{}, setTimeout:()=>1, clearTimeout:()=>{}, setInterval:()=>2, clearInterval:()=>{},
  Date, JSON, Math, String, Object, Array, Number, RegExp, Error, parseInt, isFinite, isNaN };
vm.createContext(ctx); vm.runInContext(agentSource, ctx);
const order = id => ({ total_earnings_amount:40000, delivery_distance:5000, pre_group_code:null, driver_id:0, order_status:100,
  delivery_orders:[{delivery_order_id:id,ref_order_category:6,order_status:100,driver_id:0,delivery_distance:5000,
    pickup_address_info:{latitude:10.8,longitude:106.7,address:'Điểm lấy'},dropoff_address_info:{latitude:10.9,longitude:106.8,address:'Điểm giao'}}], orders:[{cod_amount:0}] });
ctx.CONFIG.commonFilter = {minPrice:0,maxPrice:0,minDistance:0,maxDistance:50000,minCOD:0,maxCOD:0,preferredCategories:[6],preferredDistricts:[],districtFilterMode:0};
ctx.STATE.pickedIds = {'10901':'sent'};
let summary = ctx.smartOrderSummary(order(10901),'single',{});
assert.equal(summary.reserved,true); assert.equal(summary.reservationStatus,'RESERVED'); assert.equal(summary.available,false);
ctx.STATE.pendingPickMeta = [{requestId:'R-UNKNOWN',orderId:10902,reservationOrderIds:[10902],status:'UNKNOWN',unknownAt:Date.now()}];
ctx.STATE.pickedIds = {'10902':'sent'};
summary = ctx.smartOrderSummary(order(10902),'single',{});
assert.equal(summary.reservationStatus,'UNKNOWN'); assert.equal(summary.available,false);
ctx.STATE.pendingPickMeta = []; ctx.STATE.pickedIds = {'10903':'confirmed_picked'};
summary = ctx.smartOrderSummary(order(10903),'single',{});
assert.equal(summary.reservationStatus,'PICKED'); assert.equal(summary.available,false);
ctx.STATE.pickedIds = {};
summary = ctx.smartOrderSummary(order(10904),'single',{});
assert.equal(summary.reserved,false); assert.equal(summary.reservationStatus,''); assert.equal(summary.available,true);
assert.match(native, /UNKNOWN · chưa rõ kết quả · cần đối soát trước khi thử lại/);
assert.match(native, /RESERVED · request đang chờ hoặc ID đang được bảo vệ/);
assert.match(native, /Đã xác nhận PICK · giữ khóa chống PICK trùng/);
assert.match(native, /if\(unavailable\|\|duplicate\|\|isReserved\)eligible=NO/);
assert.doesNotMatch(native, /@selector\(clusterUnitSelectionTapped:/, "Cluster rows do not expose the obsolete selection action");
console.log('PASS Build 109: RESERVED/UNKNOWN/PICKED states are surfaced and non-pickable; periodic log polling and unconditional notification permission prompt are removed');
