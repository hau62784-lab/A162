#!/usr/bin/env node
'use strict';
// Build 160: coalesced durable pick writes, order-list processing off the target
// main thread, persisted request templates for both main flows, and Request Hook
// restore that brings back headers as well as the body.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const agent = fs.readFileSync(path.join(root, 'frida-agent.js'), 'utf8');
const hook = fs.readFileSync(path.join(root, 'Sources', 'APFRequestHookController.m'), 'utf8');

function makeContext() {
  const events = [], timers = [];
  let nextTimer = 1;
  const clock = { now: 2_000_000_000_000 };
  class FakeDate extends Date { static now() { return clock.now; } }
  const ctx = {
    send: e => events.push(e), recv: () => {},
    setTimeout: (fn, ms) => { const id = nextTimer++; timers.push({ id, fn, ms: ms || 0 }); return id; },
    clearTimeout: id => { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); },
    setInterval: () => nextTimer++, clearInterval: () => {},
    Date: FakeDate, JSON, Math, String, Number, Object, Array, RegExp, Error,
    parseInt, parseFloat, isFinite, isNaN, NULL: null
  };
  vm.createContext(ctx);
  vm.runInContext(agent, ctx, { filename: 'frida-agent.js' });
  ctx.STATE.pickRecoveryStatus = 'ready';
  function run(ms) {
    const due = timers.filter(t => t.ms === ms);
    for (const t of due) {
      const i = timers.indexOf(t);
      if (i >= 0) timers.splice(i, 1);
      t.fn();
    }
    return due.length;
  }
  return { ctx, events, timers, clock, run };
}

function nsString(value) { return { toString: () => String(value) }; }
function nsDict(obj) {
  const keys = Object.keys(obj);
  return {
    allKeys: () => ({ count: () => ({ valueOf: () => keys.length }), objectAtIndex_: i => nsString(keys[i]) }),
    objectForKey_: k => {
      const key = k.toString();
      return Object.prototype.hasOwnProperty.call(obj, key) ? nsString(obj[key]) : null;
    }
  };
}
function nsData(text) {
  return { text: String(text), length: () => ({ valueOf: () => Buffer.byteLength(String(text)) }) };
}

test('159 durable pick writes are coalesced instead of synchronizing before handoff', () => {
  const { ctx, run } = makeContext();
  let reservations = 0, ledger = 0;
  ctx.persistPickReservations = () => { reservations++; return true; };
  ctx.persistPickRequestLedger = () => { ledger++; return true; };
  ctx.memSet('pickedIds', '101', 'sent');
  ctx.memSet('pickedIds', '102', 'sent');
  ctx.schedulePickPersistence('ledger');
  assert.equal(reservations, 0, 'no reservation write before the coalesce window');
  assert.equal(ledger, 0, 'no ledger write before the coalesce window');
  assert.equal(run(350), 1, 'a single flush timer is queued');
  assert.equal(reservations, 1, 'three mutations produce one reservation write');
  assert.equal(ledger, 1, 'the queued ledger write flushes with it');
});

test('159 order-list response parsing is scheduled after the native data callback', () => {
  const { ctx, events, run } = makeContext();
  const payload = JSON.stringify({ code: 0, data: { orders: [] } });
  ctx.scheduleOrderListChunk(payload, 'https://gpartner.deliverynow.vn/api/v6/free-pick/get-order-list', null);
  assert.equal(events.filter(e => e.type === 'order_snapshot').length, 0, 'callback only buffers the text');
  assert.equal(run(0), 1);
  assert.equal(events.filter(e => e.type === 'order_snapshot').length, 1, 'parse/scoring runs on the agent loop');
});

test('159 request templates are persisted, restored and preferred over no live request', () => {
  const { ctx } = makeContext();
  const stored = new Map();
  const defaults = {
    objectForKey_: k => stored.has(k.toString()) ? nsString(stored.get(k.toString())) : null,
    setObject_forKey_: (v, k) => stored.set(k.toString(), v.toString()),
    removeObjectForKey_: k => stored.delete(k.toString()),
    synchronize: () => true
  };
  function fakeRequest(url, headers, body) {
    return {
      isKindOfClass_: () => true,
      URL: () => ({ absoluteString: () => nsString(url) }),
      HTTPMethod: () => nsString('POST'),
      allHTTPHeaderFields: () => nsDict(headers),
      HTTPBody: () => body == null ? null : nsData(body),
      setHTTPMethod_: function (m) { this.method = String(m); },
      setAllHTTPHeaderFields_: function (d) { this.headers = d.map; },
      setHTTPBody_: function (b) { this.body = b; }
    };
  }
  const built = [];
  ctx.ObjC = {
    available: true, mainQueue: {}, selector: s => s, schedule: (_q, fn) => fn(),
    classes: {
      NSUserDefaults: { standardUserDefaults: () => defaults },
      NSString: {
        stringWithString_: s => Object.assign(nsString(s), { dataUsingEncoding_: () => nsData(s) }),
        alloc: () => ({ initWithData_encoding_: d => d ? nsString(d.text) : null })
      },
      NSURL: { URLWithString_: u => /^https?:\/\//.test(String(u)) ? { url: String(u) } : null },
      NSMutableURLRequest: { requestWithURL_: u => { const r = fakeRequest(u.url, {}, null); built.push(r); return r; } },
      NSMutableDictionary: { alloc: () => ({ init: () => ({ map: {}, setObject_forKey_(v, k) { this.map[String(k)] = String(v); } }) }) }
    }
  };
  const listUrl = 'https://gpartner.deliverynow.vn/api/v6/free-pick/get-order-list';
  const source = fakeRequest(listUrl, { 'x-foody-location': '10,106,0,2026-12-08 10:00:00' }, '{"max_distance":6000}');
  assert.equal(ctx.persistRequestTemplate('AutoPickPro_OrderListRequestTemplate_V1', source, 'order-list'), true);
  const saved = JSON.parse(stored.get('AutoPickPro_OrderListRequestTemplate_V1'));
  assert.equal(saved.url, listUrl);
  assert.equal(saved.method, 'POST');
  assert.equal(saved.headers['x-foody-location'], '10,106,0,2026-12-08 10:00:00');
  assert.equal(saved.body, '{"max_distance":6000}');
  assert.equal(ctx.persistRequestTemplate('AutoPickPro_OrderListRequestTemplate_V1', source, 'order-list'), false, 'write gap prevents per-refresh churn');

  assert.equal(ctx.restoreRequestTemplates(), 1);
  assert.ok(ctx.STATE.restoredOrderListRequest);
  assert.equal(ctx.STATE.restoredOrderListRequest.headers['x-foody-location'], '10,106,0,2026-12-08 10:00:00');
  assert.equal(ctx.STATE.restoredOrderListRequest.body.text, '{"max_distance":6000}');
  assert.equal(ctx.getRefreshRequestTemplate(), ctx.STATE.restoredOrderListRequest);
  assert.equal(ctx.getPickRequestTemplate(), ctx.STATE.restoredOrderListRequest);
});

test('159 stale or foreign templates are rejected instead of being replayed', () => {
  const { ctx, clock } = makeContext();
  const stored = new Map();
  const defaults = {
    objectForKey_: k => stored.has(k.toString()) ? nsString(stored.get(k.toString())) : null,
    setObject_forKey_: (v, k) => stored.set(k.toString(), v.toString()),
    removeObjectForKey_: k => stored.delete(k.toString())
  };
  ctx.ObjC = {
    available: true, mainQueue: {}, selector: s => s, schedule: (_q, fn) => fn(),
    classes: {
      NSUserDefaults: { standardUserDefaults: () => defaults },
      NSString: { stringWithString_: s => Object.assign(nsString(s), { dataUsingEncoding_: () => nsData(s) }), alloc: () => ({ initWithData_encoding_: d => nsString(d.text) }) },
      NSURL: { URLWithString_: u => ({ url: String(u) }) },
      NSMutableURLRequest: { requestWithURL_: u => ({ setHTTPMethod_: () => {}, setAllHTTPHeaderFields_: () => {}, setHTTPBody_: () => {} }) },
      NSMutableDictionary: { alloc: () => ({ init: () => ({ setObject_forKey_: () => {} }) }) }
    }
  };
  stored.set('AutoPickPro_OrderListRequestTemplate_V1', JSON.stringify({
    url: 'https://evil.example/free-pick/get-order-list', method: 'POST', headers: {}, body: '', savedAt: clock.now
  }));
  stored.set('AutoPickPro_PickRequestTemplate_V1', JSON.stringify({
    url: 'https://gpartner.deliverynow.vn/api/v6/free-pick/pick', method: 'POST', headers: {}, body: '', savedAt: clock.now - 25 * 3600 * 1000
  }));
  assert.equal(ctx.restoreRequestTemplates(), 0);
  assert.equal(ctx.STATE.restoredOrderListRequest, null);
  assert.equal(ctx.STATE.restoredPickRequest, null);
  assert.equal(stored.has('AutoPickPro_PickRequestTemplate_V1'), false, 'expired template is removed');
});

test('159 max_distance is patched without re-serializing the order-list body', () => {
  const { ctx } = makeContext();
  const bodyText = '{"lat":10.1,"max_distance":6000,"page":1}';
  let written = null, contentLength = null;
  const body = nsData(bodyText);
  ctx.ObjC = {
    available: true,
    classes: {
      NSMutableURLRequest: {},
      NSString: {
        alloc: () => ({ initWithData_encoding_: () => nsString(bodyText) }),
        stringWithString_: s => ({ dataUsingEncoding_: () => nsData(String(s)) })
      }
    }
  };
  ctx.CONFIG.requestMaxDistance = 7777;
  const req = {
    isKindOfClass_: () => true,
    HTTPBody: () => body,
    setHTTPBody_: d => { written = d.text; },
    setValue_forHTTPHeaderField_: (v, k) => { if (String(k) === 'Content-Length') contentLength = String(v); }
  };
  assert.equal(ctx.modifyRequestInPlace(req), true);
  assert.equal(written, '{"lat":10.1,"max_distance":7777,"page":1}');
  assert.equal(contentLength, String(Buffer.byteLength(written)));
});

test('159 Request Hook keeps the sample headers apart from edits and restores both', () => {
  assert.match(hook, /@property \(nonatomic, copy\) NSString \*sampleHeadersText;/);
  assert.match(hook, /entry\.sampleHeadersText = \[APFJSONTool headersText:headers\];/);
  assert.match(hook, /if \(entry\.sampleHeadersText\.length\) row\[@"sampleHeadersText"\] = entry\.sampleHeadersText;/);
  assert.match(hook, /entry\.sampleHeadersText = \[row\[@"sampleHeadersText"\] isKindOfClass:NSString\.class\]/);
  assert.match(hook, /_entry\.headersText = _entry\.sampleHeadersText;[\s\S]{0,160}_entry\.headersEdited = NO;/);
  assert.match(hook, /_headersEditor\.text = _entry\.headersText;/);
});
