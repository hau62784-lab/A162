#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const agentSource = read('frida-agent.js');
const prefs = read('Sources/APFPrefs.m');
const prefsHeader = read('Sources/APFPrefs.h');
const appDelegate = read('Sources/AppDelegate.m');
const mainTab = read('Sources/APFMainTabController.m');
const menu = read('Sources/APFMenu.m');
const menuHeader = read('Sources/APFMenu.h');
const fridaController = read('Sources/FridaController.m');
const project = read('project.yml');
const plist = read('Sources/Info.plist');
const workflow = read('.github/workflows/build.yml');

function createAgent(sharedDefaults) {
  const events = [];
  let timerId = 0;
  const scheduledTimeouts = [];
  const nsString = value => ({ toString: () => String(value) });
  const defaults = {
    objectForKey_: key => sharedDefaults.has(String(key)) ? nsString(sharedDefaults.get(String(key))) : null,
    setObject_forKey_: (value, key) => sharedDefaults.set(String(key), String(value)),
    removeObjectForKey_: key => sharedDefaults.delete(String(key)),
    synchronize: () => true
  };
  const context = {
    send: event => events.push(event), recv: () => {},
    setTimeout: fn => { scheduledTimeouts.push(fn); return ++timerId; }, clearTimeout: () => {},
    setInterval: () => ++timerId, clearInterval: () => {},
    Date, JSON, Math, String, Object, Array, parseInt, isNaN, isFinite, Number, RegExp, Error,
    ObjC: {
      available: true,
      selector: value => value,
      classes: {
        NSUserDefaults: { standardUserDefaults: () => defaults },
        NSString: {
          stringWithString_: value => nsString(value),
          alloc: () => ({ initWithData_encoding_: data => nsString(data.text) })
        }
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(agentSource, context, { filename: 'frida-agent.js' });
  return { context, events, defaults: sharedDefaults, runStartupTimers: () => { const callbacks = scheduledTimeouts.splice(0); callbacks.forEach(fn => fn()); } };
}

// Simulate app/Frida termination with a Single PICK and an MPICK still unresolved.
const defaults = new Map();
const first = createAgent(defaults);
first.runStartupTimers(); // simulate the delayed post-Resume startup callback
const c1 = first.context;
c1.memSet('pickedIds', '71001', 'sent');
c1.memSet('pickedIds', '71002', 'sent');
c1.memSet('pickedIds', '71003', 'sent');
const single = c1.addPickMeta('Đơn #71001', 45000, 71001, {
  requestId: 'REQ-SINGLE-71001', reservationKey: 'single-reservation',
  reservationOrderIds: [71001], mode: 'single', mechanism: '/pick', source: 'auto'
});
single.status = 'SUBMITTED'; single.handoffAt = Date.now() - 900; single.submittedAt = Date.now() - 850;
const mpick = c1.addPickMeta('Chùm 2 đơn', 90000, 0, {
  requestId: 'REQ-MPICK-71002-03', reservationKey: 'mpick-reservation',
  reservationOrderIds: [71002, 71003], orderCount: 2, mode: 'server', mechanism: 'MPICK', source: 'manual'
});
mpick.status = 'SUBMITTED'; mpick.handoffAt = Date.now() - 700; mpick.submittedAt = Date.now() - 650;
c1.persistPickRequestLedger();
const savedLedgerText = defaults.get('AutoPickPro_PickRequestLedger_V1');
assert.ok(savedLedgerText);
assert.equal(JSON.parse(savedLedgerText).requests.length, 2);
assert.equal(savedLedgerText.includes('upload-token-secret'), false);
assert.equal(savedLedgerText.includes('customer-address'), false);

// Build 145: new Agent must delete ALL stale session identity stores BEFORE
// recovering. No prior Single or MPICK request can reappear as UNKNOWN.
const second = createAgent(defaults);
second.runStartupTimers();
const c2 = second.context;
assert.equal(c2.STATE.pendingPickMeta.length, 0);
assert.equal(c2.STATE.unknownPickMeta.length, 0);
assert.equal(c2.STATE.pendingPickResponses, 0);
assert.equal(c2.hasTrackedPickForOrder(71001), false);
assert.equal(c2.hasTrackedPickForOrder(71002), false);
assert.equal(c2.hasTrackedPickForOrder(71003), false);
assert.equal(second.events.some(x => x && x.type === 'pick_unknown'), false);
assert.equal(c2.CONFIG.singleAutoPick, false);
assert.equal(c2.CONFIG.serverAutoPick, false);
assert.equal(c2.CONFIG.clusterAutoPick, false);
const persistedAfterReset = defaults.get('AutoPickPro_PickRequestLedger_V1');
assert.ok(!persistedAfterReset || JSON.parse(persistedAfterReset).requests.length === 0);

// Foreground Auto-Lock control is a persistent user setting and is applied using UIKit's supported idle timer API.
assert.match(prefsHeader, /BOOL keepScreenAwake/);
assert.match(prefs, /_keepScreenAwake = YES/);
assert.match(prefs, /APF_LOAD_BOOL\(@"keepScreenAwake", keepScreenAwake\)/);
assert.match(prefs, /@"keepScreenAwake": @\(_keepScreenAwake\)/);
assert.match(mainTab, /@\{@"key":@"keepScreenAwake",@"title":@"Giữ màn hình luôn sáng"/);
assert.match(mainTab, /if\(\[key isEqualToString:@"keepScreenAwake"\]\)return p\.keepScreenAwake/);
assert.match(mainTab, /else if\(\[key isEqualToString:@"keepScreenAwake"\]\)p\.keepScreenAwake=sw\.on/);
assert.match(appDelegate, /UIApplication\.sharedApplication\.idleTimerDisabled = keepAwake/);
assert.match(appDelegate, /applyScreenAwakePreference/);
assert.match(appDelegate, /applicationDidBecomeActive/);
assert.match(appDelegate, /applicationDidEnterBackground:[\s\S]{0,180}idleTimerDisabled = NO/);

// Native launch recovery reads the shared request ledger; definitive native responses and operator resolution remove stale entries.
assert.match(menu, /AutoPickPro_PickRequestLedger_V1/);
assert.match(menu, /APFLoadPersistentPickRequestLedger/);
assert.match(menu, /reservationOrderIds/);
assert.doesNotMatch(menu, /PICK\.REQUEST_LEDGER\.RECOVERED/);
assert.match(menu, /APFPickRequestHasHandoffEvidence/);
assert.match(menu, /APFRemovePersistentPickRequestLedger\(requestId/);
assert.match(menu, /AutoPickPro_ResolvedPickRequestIDs_V1/);
assert.match(menu, /Tombstone the decision so a concurrent\/stale Frida write cannot resurrect/);
assert.match(agentSource, /PICK_REQUEST_RESOLVED_STORE_KEY/);
assert.match(agentSource, /loadResolvedPickRequestIdSet/);
assert.match(menu, /APFRemovePersistentPickRequestLedger\(requestId, batchId, ids\);[\s\S]{0,220}resolveUnknownOrderIDs/);
assert.match(menu, /APFUpdatePersistentPickReservations\(ids, reservationKey, keepReserved\);[\s\S]{0,360}APFRemovePersistentPickRequestLedger\(requestId, batchId, ids\)/);
assert.match(menuHeader, /resolveUnknownPickRecordsForRequestId/);
assert.match(fridaController, /resolveUnknownPickRecordsForRequestId/);

assert.match(agentSource, /AUTOPICK_AGENT_BUILD\s*=\s*162/);
assert.match(project, /CURRENT_PROJECT_VERSION: "162"/);
assert.match(plist, /<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
assert.match(workflow, /AutoPick-Pro-v6\.6\.12-build162-ipa/);
console.log('PASS Build 145: current-session Single/MPICK ledger, cold-start identity reset and foreground screen-awake');
