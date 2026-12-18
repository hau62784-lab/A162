'use strict';

var APF_LOG_EVENT_SEQ = 0;
function logEvent(level, code, message, context, legacyText) {
    try {
        var event = {
            version: 1,
            event_id: 'agent-' + Date.now() + '-' + (++APF_LOG_EVENT_SEQ),
            timestamp: Date.now(),
            level: String(level || 'INFO').toUpperCase(),
            code: String(code || 'AGENT.EVENT_UNSPECIFIED'),
            source: 'FRIDA',
            message: String(message || ''),
            context: context && typeof context === 'object' ? context : {},
            correlation_id: context && (context.correlation_id || context.batch_id) ? String(context.correlation_id || context.batch_id) : null
        };
        var structured='__APFLOG__'+JSON.stringify(event);
        send({ type: 'logs', lines: typeof legacyText==='string'?[legacyText,structured]:[structured] });
    } catch (e) {
        // Diagnostics are best-effort and must never affect AutoPick business state.
        if(typeof legacyText==='string')try { send({type:'logs',lines:[legacyText]}); }catch(ignored){}
    }
}
function sendLog(msg) {
    var text = String(msg);
    var level = 'INFO', code = 'AGENT.MESSAGE';
    if (/\[PICK UNKNOWN\]|\[PICK\].*timeout/i.test(text)) { level = 'WARNING'; code = 'PICK.UNKNOWN_TIMEOUT'; }
    else if (/\[SUCCESS\]|PICK OK/i.test(text)) { level = 'SUCCESS'; code = 'PICK.RESPONSE_SUCCESS'; }
    else if (/\[FAIL\]|PICK thất bại/i.test(text)) { level = 'ERROR'; code = 'PICK.RESPONSE_FAILED'; }
    else if (/\[REFRESH\].*HTTP/i.test(text)) { level = 'WARNING'; code = 'REFRESH.HTTP_ERROR'; }
    else if (/\[FILTER\]/i.test(text)) { code = 'FILTER.DIAGNOSTIC'; }
    else if (/\[ASSIGNMENT\]/i.test(text)) { code = 'ASSIGNMENT.EVENT'; }
    else if (/\[JS ERROR\]|exception|uncaught/i.test(text)) { level = 'ERROR'; code = 'AGENT.JS_ERROR'; }
    logEvent(level, code, text, {}, text);
}
function sendEvent(type, extra) {
    try {
        var p = { type: type };
        if (extra) for (var k in extra) p[k] = extra[k];
        send(p);
    } catch (e) {}
}

var AUTOPICK_AGENT_VERSION = '6.6.12';
var AUTOPICK_AGENT_BUILD = 162;

var CONFIG = {
    enabled: true, autoRefresh: true, autoPick: false, stopAfterPick: true,
    singleEnabled: true, serverGroupEnabled: true,
    activeMode: 'single', singleAutoPick: false, serverAutoPick: false, clusterAutoPick: false, serverPickMethod: 'batch',
    commonFilter: {}, filterProfiles: {},
    verboseLog: false, notifyOnAssignment: true, refreshIntervalMs: 300,
    requestMaxDistance: 6000, minPrice: 0, maxPrice: 0,
    minDistance: 0, maxDistance: 50000, minCOD: 0, maxCOD: 0,
    preferredCategories: [6], preferredDistricts: [],
    districtFilterMode: 0,
    blockedURL: '',
    blockedURLs: [],
    jsonResponseModifier: { enabled: false, mode: 'replace_body', rules: [] },
    requestHook: { urls: [] },
    orderDataUploadEnabled: false,
    orderDataUploadToken: '',
    pickAllSinglesInGroup: false,
    pickAllSinglesInGroupMinDistance: 20000,
    smartClusterEnabled: true, smartClusterAutoPickSingles: false, smartClusterMode: 'both', smartClusterPriority: 'profit',
    smartClusterMinOrders: 2, smartClusterMaxOrders: 5, smartClusterCandidateCap: 24, smartClusterBeamWidth: 16,
    smartClusterMaxAngleDeg: 45, smartClusterMaxPickupGapMeters: 3500, smartClusterMaxRouteLateralMeters: 1000,
    smartClusterMaxUTurnDeg: 100, smartClusterMaxDetourRatio: 1.35, smartClusterCostPerKm: 0, smartClusterShadowMode: false
};

var SETTINGS_KEY = 'FoodyAutoPickConfig_Permanent_V3';
var STATE = {
    installed: false, networkingObj: null, savedRequest: null, assignmentRequest: null,
    restoredOrderListRequest: null, restoredPickRequest: null,
    refreshCount: 0, pickedCount: 0,
    pickedIds: {}, notifiedIds: {}, stopped: false,
    autoLoopStarted: false, isBusy: false,
    lastPickedInfo: '', lastPickedPrice: 0,
    pendingPickResponses: 0, pendingPickMeta: [], resolvingPickMeta: [], unknownPickMeta: [], pickWireRequestBindings: {}, pickWireTaskBindings: {}, pendingAssignments: {}, notifiedAssignmentIds: {}, assignmentBuffers: {},
    pendingGunzipCallbacks: {}, nextGunzipId: 1, refreshInFlight: false,
    loopGen: 0, loopTimer: null, refreshReq: null, refreshSeq: 0, abandonedTasks: {}, statusSeen: {},
    busyTimer: null, configTimer: null, hookTimer: null, sweepTimer: null, disposed: false,
    pendingManualRefresh: false, backgroundResumeTimer: null,
    lastRefreshStartedAt: 0, refreshBackoffMs: 0, refreshBackoffUntil: 0, consecutive503: 0, liveTestPreviews: {}, pendingApiTests: {}, activeApiTestToken: null, nextApiTestId: 0, testResponseBuffers: {}, pickResponseBuffers: {}, orderListBuffers: {},
    activePickBatch: null, pickBatches: {}, pickBatchOrder: [], nextPickRequestId: 0, pickOperationLock: null,
    pickRecoveryStatus: 'pending', pickRecoveryAttempts: 0, pickRecoveryReadySent: false,
    pendingUnknownManualResolutions: [], pendingUnknownResolutionReplayRecords: [],
    deliveryOrderListBuffers: {}, orderDataUploadInFlight: false, pendingOrderDataUpload: null,
    orderDataUploadBlocks: {}, nextOrderDataUploadId: 0, lastMissingUploadTokenLogAt: 0,
    latestOrders: null, lastOrderReceivedAt: 0, modeLivePickPreviews: {}, nextModeLivePickId: 0, lastOrderUISnapshot: '', lastOrderSnapshotSignature: '', emptyOrderListSent: false, pickedIdsVersion: 0, pickUiVersion: 0, modeSwitchGuard: 0,
    memoryWarningObserverInstalled: false, memoryWarningToken: null, memoryWarningBlock: null,
    jsonModifierIndex: null, jsonModifierRuleCount: 0, jsonModifierLastData: null,
    blockedURLSet: null,
    // Build 159: Request Tool (repeater) and full-response replacement.
    hookWatch: null, hookWatchCount: 0, hookSamples: {}, hookPending: {}, hookPendingByTag: {}, hookPendingCount: 0,
    hookSeq: 0, hookDoneTags: {}, hookPendingByTask: {}, hookDoneTasks: {}, hookTaskBindingInstalled: false, hookCompletionHookInstalled: false, hookSendingHandle: '', recentRequestURLs: {}, recentResponseURLs: {},
    respWatch: null, respWatchCount: 0, respSampleDone: {}, respSampleBuffers: {}, respSampleTimers: {},
    respReplaceTasks: {}, respDataCache: {}, respEmptyData: null,
    pendingHostPrefs: null
};

var URLS = {
    pick: 'https://gpartner.deliverynow.vn/api/v6/free-pick/pick',
    mpick: 'https://gpartner.deliverynow.vn/api/v6/free-pick/mpick',
    orderDataUpload: 'https://phau.io.vn/receive-orders.php'
};

// ---------------------------------------------------------------------------
// Memory manager: một bộ dọn duy nhất (TTL + giới hạn số phần tử) cho mọi dictionary tạm.
// Dictionary vẫn là object thường (STATE.<name>[key]) để code/test hiện có đọc như cũ;
// thời điểm tạo được giữ trong MEM_TIMES. Chỉ dữ liệu quá hạn hoặc vượt giới hạn mới bị xóa
// (xóa phần tử CŨ NHẤT trước). Có thể chỉnh qua CONFIG.memLimits hoặc message 'mem_limits'.
// ---------------------------------------------------------------------------
var MEM_LIMITS = {
    notifiedIds:           { ttl: 300000,  max: 1000 },
    pickedIds:             { ttl: 604800000, max: 10000 },
    notifiedAssignmentIds: { ttl: 600000,  max: 1000 },
    pendingAssignments:    { ttl: 600000,  max: 100 },
    assignmentBuffers:     { ttl: 10000,   max: 32 },
    orderListBuffers:      { ttl: 5000,    max: 8 },
    deliveryOrderListBuffers: { ttl: 10000, max: 8 },
    pickResponseBuffers:   { ttl: 5000,    max: 32 },
    testResponseBuffers:   { ttl: 5000,    max: 4 },
    pendingGunzipCallbacks: { ttl: 7000,   max: 8, onExpire: 'gzip' },
    abandonedTasks:        { ttl: 30000,   max: 16 },
    statusSeen:            { ttl: 10000,   max: 32 },
    respSampleBuffers:     { ttl: 10000,   max: 8 },
    respReplaceTasks:      { ttl: 60000,   max: 128 },
    hookDoneTags:          { ttl: 20000,   max: 64 },
    hookDoneTasks:         { ttl: 20000,   max: 64 }
};
var MEM_BUFFER_MAX_BYTES = { assignmentBuffers: 262144, orderListBuffers: 1048576,
    deliveryOrderListBuffers: 5242880, pickResponseBuffers: 132072, testResponseBuffers: 65536, respSampleBuffers: 1048576 };
// Global hard ceiling across all incomplete response streams. Values are UTF-16 code units;
// approximately twice this amount may be occupied by character storage, excluding object overhead.
var MEM_BUFFER_TOTAL_MAX_CODE_UNITS = 6 * 1024 * 1024;
var MEM_TIMES = {};
var PICK_RESERVATION_STORE_KEY = 'AutoPickPro_PickReservations_V1';
var PICK_REQUEST_LEDGER_STORE_KEY = 'AutoPickPro_PickRequestLedger_V1';
var PICK_REQUEST_RESOLVED_STORE_KEY = 'AutoPickPro_ResolvedPickRequestIDs_V1';
var ORDER_LIST_TEMPLATE_STORE_KEY = 'AutoPickPro_OrderListRequestTemplate_V1';
var PICK_TEMPLATE_STORE_KEY = 'AutoPickPro_PickRequestTemplate_V1';
var REQUEST_TEMPLATE_MAX_AGE_MS = 24 * 3600 * 1000;
var REQUEST_TEMPLATE_WRITE_GAP_MS = 15000;
var requestTemplateWriteAt = {};
// These keys store session-scoped request evidence. No historical order IDs are
// embedded in source or included in a permanent deny-list.
function targetDefaultsKey(value) {
    return ObjC.classes.NSString.stringWithString_(String(value));
}
function persistPickReservations() {
    try { if (STATE.pickRecoveryStatus !== 'ready') return false; if (typeof ObjC === 'undefined' || !ObjC.available) return false;
        var defaults = ObjC.classes.NSUserDefaults.standardUserDefaults();
        var payload = JSON.stringify({ savedAt: Date.now(), ids: STATE.pickedIds || {} });
        defaults.setObject_forKey_(ObjC.classes.NSString.stringWithString_(payload), ObjC.classes.NSString.stringWithString_(PICK_RESERVATION_STORE_KEY));
        defaults.synchronize();
    } catch (e) {}
}
function restorePickReservations() {
    var restored = 0, removedUnowned = 0;
    try {
        if (typeof ObjC === 'undefined' || !ObjC.available) return 0;
        var defaults = ObjC.classes.NSUserDefaults.standardUserDefaults();
        var key = ObjC.classes.NSString.stringWithString_(PICK_RESERVATION_STORE_KEY);
        var raw = defaults.objectForKey_(key);
        if (!raw) return 0;
        var parsed = JSON.parse(raw.toString());
        if (!parsed || !parsed.ids || typeof parsed.ids !== 'object' || Array.isArray(parsed.ids)) return 0;
        var savedAt = Number(parsed.savedAt || 0);
        if (!savedAt || Date.now() - savedAt > 7 * 24 * 60 * 60 * 1000) return 0;
        var ids = parsed.ids, confirmed = {};
        Object.keys(ids).forEach(function (k) {
            // Only a definitive success is a standalone durable reservation. A value
            // of 'sent'/'unknown_restored' must be rebuilt from a request with handoff
            // evidence; otherwise it is an orphan from a PREPARING/old false-UNKNOWN.
            if (String(ids[k] || '') !== 'confirmed_picked') { removedUnowned++; return; }
            confirmed[k] = 'confirmed_picked';
            STATE.pickedIds[k] = 'confirmed_picked';
            memTimes('pickedIds')[k] = savedAt;
            restored++;
        });
        if (removedUnowned) {
            var cleaned = JSON.stringify({ savedAt: Date.now(), ids: confirmed });
            defaults.setObject_forKey_(ObjC.classes.NSString.stringWithString_(cleaned), key);
            defaults.synchronize();
        }
    } catch (e) { return 0; }
    // Pending/UNKNOWN locks are reconstructed only from request records with
    // RCTNetworking handoff evidence; confirmed picks remain durable on their own.
    return restored;
}

// Durable request ledger: preserve only request/reconciliation metadata (never order JSON,
// customer contacts/addresses, upload credentials or raw HTTP bodies). Persist a request only
// after there is evidence it entered RCTNetworking. PREPARING/QUEUED records were never sent
// and must not become UNKNOWN after an app/Frida restart.
function hasPickHandoffEvidence(meta) {
    if (!meta || typeof meta !== 'object') return false;
    var status = String(meta.status || '').toUpperCase();
    // Do not treat status UNKNOWN alone as proof: earlier builds could promote a
    // PREPARING snapshot to UNKNOWN during recovery without ever handing it off.
    return Number(meta.handoffAt || 0) > 0 || Number(meta.submittedAt || 0) > 0 ||
        meta.handoffAmbiguous === true || status === 'HANDOFF' || status === 'SUBMITTED';
}
function pickMetaForPersistence(meta, location) {
    if (!meta || typeof meta !== 'object' || !hasPickHandoffEvidence(meta)) return null;
    var requestId = String(meta.requestId || '');
    if (!requestId) return null;
    var ids = Array.isArray(meta.reservationOrderIds) ? meta.reservationOrderIds : [];
    ids = ids.map(function (id) { return parseInt(id || 0, 10); }).filter(function (id, index, all) { return id > 0 && all.indexOf(id) === index; });
    var out = {
        requestId: requestId, batchId: String(meta.batchId || ''), orderId: parseInt(meta.orderId || 0, 10) || 0,
        reservationOrderIds: ids, reservationKey: String(meta.reservationKey || ''),
        mode: String(meta.mode || CONFIG.activeMode || 'single'), mechanism: String(meta.mechanism || ''),
        source: String(meta.source || 'auto'), orderCount: Math.max(1, parseInt(meta.orderCount || ids.length || 1, 10)),
        price: Math.max(0, parseInt(meta.price || 0, 10)), info: String(meta.info || 'PICK request').slice(0, 96),
        direction:meta.direction||null,
        status: String(meta.status || 'PREPARING'), location: location,
        createdAt: Number(meta.createdAt || Date.now()), handoffAt: Number(meta.handoffAt || 0),
        submittedAt: Number(meta.submittedAt || 0), unknownAt: Number(meta.unknownAt || 0),
        statusDetail: String(meta.statusDetail || '').slice(0, 180)
    };
    if (meta.assignmentId) out.assignmentId = String(meta.assignmentId).slice(0, 96);
    return out;
}
function loadResolvedPickRequestIdSet(defaults) {
    var resolved = {};
    try {
        if (!defaults || typeof ObjC === 'undefined' || !ObjC.available) return resolved;
        var raw = defaults.objectForKey_(ObjC.classes.NSString.stringWithString_(PICK_REQUEST_RESOLVED_STORE_KEY));
        if (!raw) return resolved;
        var values = JSON.parse(raw.toString());
        if (Array.isArray(values)) for (var i = 0; i < values.length; i++) {
            var requestId = String(values[i] || '');
            if (requestId) resolved[requestId] = true;
        }
    } catch (e) {}
    return resolved;
}
function persistPickRequestLedger() {
    try {
        if (STATE.pickRecoveryStatus !== 'ready') return false;
        if (typeof ObjC === 'undefined' || !ObjC.available) return false;
        var defaults = ObjC.classes.NSUserDefaults.standardUserDefaults();
        var requests = [], seen = {};
        var resolvedRequestIds = loadResolvedPickRequestIdSet(defaults);
        function append(list, location) {
            if (!Array.isArray(list)) return;
            for (var i = 0; i < list.length; i++) {
                var item = pickMetaForPersistence(list[i], location);
                if (!item || seen[item.requestId] || resolvedRequestIds[item.requestId]) continue;
                seen[item.requestId] = true; requests.push(item);
            }
        }
        append(STATE.pendingPickMeta, 'pending');
        append(STATE.resolvingPickMeta, 'resolving');
        append(STATE.unknownPickMeta, 'unknown');
        var payload = JSON.stringify({ schema: 1, savedAt: Date.now(), requests: requests });
        defaults.setObject_forKey_(ObjC.classes.NSString.stringWithString_(payload), ObjC.classes.NSString.stringWithString_(PICK_REQUEST_LEDGER_STORE_KEY));
        defaults.synchronize();
        return true;
    } catch (e) { return false; }
}
function restorePickRequestLedger() {
    try {
        if (typeof ObjC === 'undefined' || !ObjC.available) return 0;
        var defaults = ObjC.classes.NSUserDefaults.standardUserDefaults();
        var raw = defaults.objectForKey_(ObjC.classes.NSString.stringWithString_(PICK_REQUEST_LEDGER_STORE_KEY));
        if (!raw) return 0;
        var payload = JSON.parse(raw.toString());
        if (!payload || !Array.isArray(payload.requests)) return 0;
        var restored = 0, seen = {}, discardedNotHandedOff = 0;
        var resolvedRequestIds = loadResolvedPickRequestIdSet(defaults);
        var activeOrderOwners = {}, activeReservationOwners = {};
        payload.requests.forEach(function (saved) {
            if (!saved || !saved.requestId || seen[String(saved.requestId)] || resolvedRequestIds[String(saved.requestId)]) return;
            if (!hasPickHandoffEvidence(saved)) { discardedNotHandedOff++; return; }
            var ownerIDs = Array.isArray(saved.reservationOrderIds) ? saved.reservationOrderIds.slice() : [];
            if (parseInt(saved.orderId || 0, 10) > 0) ownerIDs.push(saved.orderId);
            ownerIDs.forEach(function (id) { var value = parseInt(id || 0, 10); if (value > 0) activeOrderOwners[String(value)] = true; });
            if (saved.reservationKey) activeReservationOwners[String(saved.reservationKey)] = true;
            var ids = Array.isArray(saved.reservationOrderIds) ? saved.reservationOrderIds.map(function (id) { return parseInt(id || 0, 10); }).filter(function (id) { return id > 0; }) : [];
            var orderId = parseInt(saved.orderId || 0, 10) || 0;
            if (orderId > 0 && ids.indexOf(orderId) < 0) ids.push(orderId);
            if (!ids.length) return; // Never create an unresolvable request record.
            seen[String(saved.requestId)] = true;
            var meta = {
                requestId: String(saved.requestId), batchId: String(saved.batchId || ''), orderId: orderId,
                reservationOrderIds: ids, reservationKey: String(saved.reservationKey || ''),
                mode: String(saved.mode || 'single'), mechanism: String(saved.mechanism || 'PICK'),
                source: String(saved.source || 'auto'), orderCount: Math.max(1, parseInt(saved.orderCount || ids.length || 1, 10)),
                price: Math.max(0, parseInt(saved.price || 0, 10)), info: String(saved.info || 'PICK request').slice(0, 96),
                direction:saved.direction||null,
                status: 'UNKNOWN', statusDetail: 'Phục hồi sau khi ứng dụng/Frida bị dừng; chưa thể xác định server đã xử lý request hay chưa.',
                createdAt: Number(saved.createdAt || Date.now()), handoffAt: Number(saved.handoffAt || 0),
                submittedAt: Number(saved.submittedAt || 0), unknownAt: Date.now(), timeoutHandle: null,
                timedOut: true, restoredFromPreviousAgent: true
            };
            if (saved.assignmentId) meta.assignmentId = String(saved.assignmentId).slice(0, 96);
            if (String(saved.location || 'pending') === 'pending') STATE.pendingPickMeta.push(meta);
            else STATE.unknownPickMeta.push(meta);
            // Restore the reservation as well, even if the older reservation snapshot was missing an ID.
            ids.forEach(function (id) { STATE.pickedIds[String(id)] = 'unknown_restored'; memTimes('pickedIds')[String(id)] = Date.now(); });
            if (meta.reservationKey) {
                STATE.pickedIds[String(meta.reservationKey)] = 'unknown_restored';
                memTimes('pickedIds')[String(meta.reservationKey)] = Date.now();
            }
            sendEvent('pick_unknown', { info: meta.info, orderId: meta.orderId, reservationOrderIds: ids,
                reservationKey: meta.reservationKey, mode: meta.mode, mechanism: meta.mechanism, source: meta.source,
                reason: meta.statusDetail, requestId: meta.requestId, batchId: meta.batchId, restored: true });
            restored++;
        });
        // Release only reservations tied to definitely-not-sent PREPARING/QUEUED records.
        // Preserve confirmed picks and IDs owned by any request with handoff evidence.
        if (discardedNotHandedOff) {
            var discardedIDs = {}, discardedReservationKeys = {};
            payload.requests.forEach(function (saved) {
                if (!saved || hasPickHandoffEvidence(saved)) return;
                var ownerIDs = Array.isArray(saved.reservationOrderIds) ? saved.reservationOrderIds.slice() : [];
                if (parseInt(saved.orderId || 0, 10) > 0) ownerIDs.push(saved.orderId);
                ownerIDs.forEach(function (id) { var value = parseInt(id || 0, 10); if (value > 0) discardedIDs[String(value)] = true; });
                if (saved.reservationKey) discardedReservationKeys[String(saved.reservationKey)] = true;
            });
            for (var discardedID in discardedIDs) {
                if (activeOrderOwners[discardedID]) continue;
                var currentValue = Object.prototype.hasOwnProperty.call(STATE.pickedIds || {}, discardedID) ? STATE.pickedIds[discardedID] : undefined;
                if (currentValue !== undefined && currentValue !== 'confirmed_picked') memDelete('pickedIds', discardedID);
            }
            for (var discardedKey in discardedReservationKeys) {
                if (activeReservationOwners[discardedKey]) continue;
                var currentKeyValue = Object.prototype.hasOwnProperty.call(STATE.pickedIds || {}, discardedKey) ? STATE.pickedIds[discardedKey] : undefined;
                if (currentKeyValue !== undefined && currentKeyValue !== 'confirmed_picked') memDelete('pickedIds', discardedKey);
            }
        }
        STATE.pendingPickResponses = 0;
        if (restored || discardedNotHandedOff) {
            persistPickReservations();
            // Rewrites the durable ledger with handed-off records only, deleting stale
            // PREPARING/QUEUED snapshots so they cannot reappear on the next Spawn.
            persistPickRequestLedger();
        }
        refreshPickBusyFlag();
        return restored;
    } catch (e) { return 0; }
}
// Durable writes are evidence, not a synchronization point: coalesce them so a pick
// never waits on NSUserDefaults/disk before its HTTP handoff. Explicit calls (startup,
// dispose, recovery) still run synchronously and flush any queued state first.
var PICK_PERSIST_COALESCE_MS = 350;
var pickPersistTimer = null;
var pickPersistPendingReservations = false;
var pickPersistPendingLedger = false;
function flushPendingPickPersistence() {
    pickPersistTimer = null;
    var reservations = pickPersistPendingReservations, ledger = pickPersistPendingLedger;
    pickPersistPendingReservations = false; pickPersistPendingLedger = false;
    if (reservations) persistPickReservations();
    if (ledger) persistPickRequestLedger();
}
function schedulePickPersistence(kind) {
    if (STATE.pickRecoveryStatus !== 'ready' || STATE.disposed) return;
    if (kind === 'reservations') pickPersistPendingReservations = true;
    else if (kind === 'ledger') pickPersistPendingLedger = true;
    else { pickPersistPendingReservations = true; pickPersistPendingLedger = true; }
    if (pickPersistTimer) return;
    pickPersistTimer = setTimeout(flushPendingPickPersistence, PICK_PERSIST_COALESCE_MS);
}
// Request templates (method + headers + body) for the two main flows. They are
// captured from live traffic, stored in Foody's own defaults so a new agent
// session can refresh/pick before the app has sent its first request again.
// Headers carry the session token: never log values, never forward them to logs.
function requestTemplateSnapshot(req) {
    if (!req) return null;
    var url = '';
    try { url = req.URL().absoluteString().toString(); } catch (e) { return null; }
    if (!/^https:\/\/gpartner\.deliverynow\.vn\//.test(url)) return null;
    var method = 'POST';
    try { var m = req.HTTPMethod(); if (m) method = m.toString(); } catch (e) {}
    var headers = {};
    try { headers = nsDictionaryToObject(req.allHTTPHeaderFields()); } catch (e2) { headers = {}; }
    var body = '';
    try {
        var data = req.HTTPBody();
        if (data && data.length().valueOf() > 0 && data.length().valueOf() <= 65536) {
            var text = ObjC.classes.NSString.alloc().initWithData_encoding_(data, 4);
            if (text) body = text.toString();
        }
    } catch (e3) {}
    return { url: url, method: method, headers: headers, body: body, savedAt: Date.now() };
}
function persistRequestTemplate(key, req, source) {
    try {
        if (STATE.disposed || typeof ObjC === 'undefined' || !ObjC.available) return false;
        var now = Date.now();
        if (now - (requestTemplateWriteAt[key] || 0) < REQUEST_TEMPLATE_WRITE_GAP_MS) return false;
        var snapshot = requestTemplateSnapshot(req);
        if (!snapshot) return false;
        snapshot.source = String(source || '');
        var payload = JSON.stringify(snapshot);
        if (payload.length > 262144) return false;
        requestTemplateWriteAt[key] = now;
        var defaults = ObjC.classes.NSUserDefaults.standardUserDefaults();
        defaults.setObject_forKey_(ObjC.classes.NSString.stringWithString_(payload), ObjC.classes.NSString.stringWithString_(key));
        return true;
    } catch (e) { return false; }
}
function readRequestTemplate(defaults, key) {
    try {
        var raw = defaults.objectForKey_(ObjC.classes.NSString.stringWithString_(key));
        if (!raw) return null;
        var saved = JSON.parse(raw.toString());
        if (!saved || typeof saved !== 'object') return null;
        if (typeof saved.url !== 'string' || !/^https:\/\/gpartner\.deliverynow\.vn\//.test(saved.url)) return null;
        if (!saved.headers || typeof saved.headers !== 'object' || Array.isArray(saved.headers)) saved.headers = {};
        if (typeof saved.method !== 'string' || !saved.method) saved.method = 'POST';
        if (typeof saved.body !== 'string') saved.body = '';
        var savedAt = Number(saved.savedAt || 0);
        if (!savedAt || Date.now() - savedAt > REQUEST_TEMPLATE_MAX_AGE_MS) {
            try { if (typeof defaults.removeObjectForKey_ === 'function') defaults.removeObjectForKey_(ObjC.classes.NSString.stringWithString_(key)); } catch (e0) {}
            return null;
        }
        return saved;
    } catch (e) { return null; }
}
function requestFromTemplate(saved) {
    try {
        var NSMutableURLRequest = ObjC.classes.NSMutableURLRequest;
        var NSMutableDictionary = ObjC.classes.NSMutableDictionary;
        if (!NSMutableURLRequest || !NSMutableDictionary) return null;
        var url = ObjC.classes.NSURL.URLWithString_(ObjC.classes.NSString.stringWithString_(saved.url));
        if (!url) return null;
        var req = NSMutableURLRequest.requestWithURL_(url);
        if (!req) return null;
        req.setHTTPMethod_(ObjC.classes.NSString.stringWithString_(saved.method || 'POST'));
        var dict = NSMutableDictionary.alloc().init();
        for (var k in saved.headers) {
            if (!Object.prototype.hasOwnProperty.call(saved.headers, k)) continue;
            dict.setObject_forKey_(ObjC.classes.NSString.stringWithString_(String(saved.headers[k])),
                ObjC.classes.NSString.stringWithString_(k));
        }
        req.setAllHTTPHeaderFields_(dict);
        if (saved.body) {
            req.setHTTPBody_(ObjC.classes.NSString.stringWithString_(saved.body).dataUsingEncoding_(4));
        }
        return req;
    } catch (e) { return null; }
}
function restoreRequestTemplates() {
    if (STATE.disposed || typeof ObjC === 'undefined' || !ObjC.available) return 0;
    var restored = 0;
    try {
        var defaults = ObjC.classes.NSUserDefaults.standardUserDefaults();
        var orderSaved = readRequestTemplate(defaults, ORDER_LIST_TEMPLATE_STORE_KEY);
        if (orderSaved && orderSaved.url.indexOf('free-pick/get-order-list') >= 0) {
            var orderReq = requestFromTemplate(orderSaved);
            if (orderReq) { STATE.restoredOrderListRequest = orderReq; restored++; }
        }
        var pickSaved = readRequestTemplate(defaults, PICK_TEMPLATE_STORE_KEY);
        if (pickSaved && /free-pick\/(?:pick|mpick)(?:\?|$)/.test(pickSaved.url)) {
            var pickReq = requestFromTemplate(pickSaved);
            if (pickReq) { STATE.restoredPickRequest = pickReq; restored++; }
        }
    } catch (e) {}
    return restored;
}
var STATS = { timeouts: 0, http503: 0, http429: 0, httpOther: 0, jsonParseErrors: 0,
    staleResponses: 0, evictions: 0, bufferEvictions: 0, bufferLimitRejects: 0,
    refreshSent: 0, refreshCompleted: 0, gzipFailures: 0, pickHandoffUnknown: 0, pickTimeouts: 0 };

function safeClearTimeout(h) { try { if (h && typeof clearTimeout === 'function') clearTimeout(h); } catch (e) {} }
function safeClearInterval(h) { try { if (h && typeof clearInterval === 'function') clearInterval(h); } catch (e) {} }

function memTimes(name) { return MEM_TIMES[name] || (MEM_TIMES[name] = {}); }
function memSet(name, key, value, keepTime) {
    var d = STATE[name]; if (!d) d = STATE[name] = {};
    var t = memTimes(name), k = String(key);
    if (!keepTime || t[k] === undefined) t[k] = Date.now();
    var changed=d[k]!==value;
    d[k] = value;
    if (name === 'pickedIds' && changed) { STATE.pickedIdsVersion = (STATE.pickedIdsVersion || 0) + 1; schedulePickPersistence('reservations'); }
    var lim = MEM_LIMITS[name];
    if (lim && lim.max > 0) memEnforceMax(name, lim.max);
    return value;
}
function memDelete(name, key) {
    var d = STATE[name], k = String(key);
    var existed=!!d&&Object.prototype.hasOwnProperty.call(d,k);
    if (d) delete d[k];
    if (name === 'pickedIds' && existed) { STATE.pickedIdsVersion = (STATE.pickedIdsVersion || 0) + 1; schedulePickPersistence('reservations'); }
    var t = MEM_TIMES[name]; if (t) delete t[k];
}
function memClear(name) { STATE[name] = {}; MEM_TIMES[name] = {}; if (name === 'pickedIds') STATE.pickedIdsVersion = (STATE.pickedIdsVersion || 0) + 1; }
function memSize(name) { var d = STATE[name]; return d ? Object.keys(d).length : 0; }
// NOTE: Do not touch NSUserDefaults at top-level. With Frida Spawn the target is still
// suspended while the script is loaded; defer durable-state restoration to the delayed
// config callback so the native controller can Resume Foody first.
function memEnforceMax(name, max) {
    var d = STATE[name], t = memTimes(name);
    var keys = Object.keys(d);
    if (keys.length <= max) return;
    keys.sort(function (a, b) { return (t[a] || 0) - (t[b] || 0); });
    var drop = keys.length - max;
    for (var i = 0; i < drop; i++) { memDelete(name, keys[i]); STATS.evictions++; }
}
function memSweep(now) {
    now = now || Date.now();
    for (var name in MEM_LIMITS) {
        var d = STATE[name]; if (!d) continue;
        var lim = MEM_LIMITS[name], t = memTimes(name);
        var keys = Object.keys(d);
        for (var i = 0; i < keys.length; i++) {
            var k = keys[i];
            if (t[k] === undefined) t[k] = now;            // phần tử gán trực tiếp: bắt đầu tính TTL từ giờ
            if (now - t[k] >= lim.ttl) {
                if (lim.onExpire === 'gzip') { STATS.gzipFailures++; sendLogThrottled('gzip-timeout', '⚠️ [GZIP] Hết thời gian giải nén response; chưa xử lý được payload.', 10000); }
                else if (/Buffers$/.test(name)) { STATS.jsonParseErrors++; if (CONFIG.verboseLog) sendLog('[MEM] Buffer ' + name + ' chưa hoàn chỉnh đã bị xóa sau ' + lim.ttl + 'ms.'); }
                memDelete(name, k);
            }
        }
        for (var tk in t) if (!(tk in d)) delete t[tk];     // dọn timestamp mồ côi
    }
}
function bufferEntryLength(entry) {
    if (!entry) return 0;
    if (Array.isArray(entry.chunks)) return Math.max(0, Number(entry.length) || 0);
    if (typeof entry.s === 'string') return entry.s.length;
    return typeof entry === 'string' ? entry.length : 0;
}
function memBufferBytes() {
    var total = 0;
    for (var name in MEM_BUFFER_MAX_BYTES) {
        var d = STATE[name]; if (!d) continue;
        for (var k in d) total += bufferEntryLength(d[k]);
    }
    return total;
}
function oldestBufferExcept(excludeName, excludeKey) {
    var oldest = null;
    for (var name in MEM_BUFFER_MAX_BYTES) {
        var d = STATE[name], times = MEM_TIMES[name] || {};
        if (!d) continue;
        for (var key in d) {
            if (name === excludeName && String(key) === String(excludeKey)) continue;
            var at = Number(times[key] || 0);
            if (!oldest || at < oldest.at) oldest = { name: name, key: key, at: at, length: bufferEntryLength(d[key]) };
        }
    }
    return oldest;
}
// Append chunk without repeatedly copying the accumulated response. A single join is done only
// when the stream is complete. Enforce both per-stream and aggregate buffer limits on every chunk.
function bufferAppend(name, key, chunk) {
    if (!MEM_BUFFER_MAX_BYTES[name] || typeof chunk !== 'string') return null;
    var cur = STATE[name] && STATE[name][key];
    // Reuse the existing chunk array; do not copy it on every callback.
    var chunks = cur && Array.isArray(cur.chunks) ? cur.chunks : [];
    if (chunks.length === 0 && cur) {
        if (typeof cur.s === 'string') chunks.push(cur.s);
        else if (typeof cur === 'string') chunks.push(cur);
    }
    var oldLength = bufferEntryLength(cur);
    var nextLength = oldLength + chunk.length;
    if (nextLength > MEM_BUFFER_MAX_BYTES[name] || chunks.length >= 2048) {
        memDelete(name, key); STATS.bufferLimitRejects++; return null;
    }
    var total = memBufferBytes();
    while (total + chunk.length > MEM_BUFFER_TOTAL_MAX_CODE_UNITS) {
        var victim = oldestBufferExcept(name, key);
        if (!victim) break;
        memDelete(victim.name, victim.key);
        total -= victim.length;
        STATS.bufferEvictions++;
    }
    if (total + chunk.length > MEM_BUFFER_TOTAL_MAX_CODE_UNITS) {
        memDelete(name, key); STATS.bufferLimitRejects++; return null;
    }
    chunks.push(chunk);
    var entry = { chunks: chunks, length: nextLength };
    memSet(name, key, entry, true);
    return entry;
}
function bufferText(entry) {
    if (!entry) return '';
    if (Array.isArray(entry.chunks)) return entry.chunks.join('');
    if (typeof entry.s === 'string') return entry.s;
    return typeof entry === 'string' ? entry : '';
}
function bufferLooksComplete(entry) {
    if (!entry) return false;
    var chunks = Array.isArray(entry.chunks) ? entry.chunks : [bufferText(entry)];
    for (var ci = chunks.length - 1; ci >= 0; ci--) {
        var part = chunks[ci] || '';
        for (var i = part.length - 1; i >= 0; i--) {
            var c = part.charCodeAt(i);
            if (c === 32 || c === 10 || c === 13 || c === 9) continue;
            return c === 125 || c === 93;
        }
    }
    return false;
}
function bufferStore(name, key, entry) { if (entry) memSet(name, key, entry, true); }
function looksComplete(s) {
    for (var i = s.length - 1; i >= 0; i--) {
        var c = s.charCodeAt(i);
        if (c === 32 || c === 10 || c === 13 || c === 9) continue;
        return c === 125 || c === 93;                       // '}' hoặc ']'
    }
    return false;
}
function currentThermalState() {
    try {
        if (typeof ObjC === 'undefined' || !ObjC.available) return -1;
        return Number(ObjC.classes.NSProcessInfo.processInfo().thermalState());
    } catch (e) { return -1; }
}
function onIosMemoryWarning() {
    try {
        // Chỉ giải phóng cache dẫn xuất; reservation/batch/UNKNOWN phải giữ nguyên.
        STATE.lastOrderUISnapshot = '';
        STATE.lastOrderSnapshotSignature = '';
        STATE.latestOrders = null;
        LOG_THROTTLE = {};
        sweepPickWireBindings();
        sendLogThrottled('ios-memory-warning', '🧹 [MEM] iOS báo thiếu bộ nhớ: đã xóa cache danh sách và bảng wire tạm; trạng thái PICK giữ nguyên.', 30000);
    } catch (e) {}
}
function installMemoryWarningObserver() {
    if (STATE.memoryWarningObserverInstalled || STATE.disposed) return;
    try {
        if (typeof ObjC === 'undefined' || !ObjC.available || typeof ObjC.Block !== 'function') return;
        var center = ObjC.classes.NSNotificationCenter.defaultCenter();
        var name = ObjC.classes.NSString.stringWithString_('UIApplicationDidReceiveMemoryWarningNotification');
        var block = new ObjC.Block({ retType: 'void', argTypes: ['object'], implementation: function () { onIosMemoryWarning(); } });
        STATE.memoryWarningBlock = block;   // keep the block alive for the lifetime of the observer
        STATE.memoryWarningToken = center.addObserverForName_object_queue_usingBlock_(name, null, null, block);
        STATE.memoryWarningObserverInstalled = true;
    } catch (e) {}
}
function memoryGuardSnapshot() {
    return {
        activeRefreshRequests: STATE.refreshReq ? 1 : 0,
        thermalState: currentThermalState(),
        orderCount: Array.isArray(STATE.latestOrders) ? STATE.latestOrders.length : 0,
        pickBatchHistory: Array.isArray(STATE.pickBatchOrder) ? STATE.pickBatchOrder.length : 0,
        pendingPickResponses: STATE.pendingPickResponses,
        pendingAssignments: memSize('pendingAssignments'),
        buffers: memSize('assignmentBuffers') + memSize('orderListBuffers') + memSize('deliveryOrderListBuffers') +
                 memSize('pickResponseBuffers') + memSize('testResponseBuffers'),
        bufferBytes: memBufferBytes(), bufferLimitCodeUnits: MEM_BUFFER_TOTAL_MAX_CODE_UNITS,
        bufferEvictions: STATS.bufferEvictions, bufferLimitRejects: STATS.bufferLimitRejects,
        cachedIds: memSize('pickedIds') + memSize('notifiedIds') + memSize('notifiedAssignmentIds'),
        timeouts: STATS.timeouts, pickTimeouts: STATS.pickTimeouts,
        pickHandoffUnknown: STATS.pickHandoffUnknown,
        refreshBackoffMs: STATE.refreshBackoffMs || 0, consecutive503: STATE.consecutive503 || 0,
        http503: STATS.http503, http429: STATS.http429,
        jsonParseErrors: STATS.jsonParseErrors, staleResponses: STATS.staleResponses, evictions: STATS.evictions
    };
}
var memGuardTick = 0;
function memoryGuardTick() {
    memSweep(Date.now());
    if (!STATE.memoryWarningObserverInstalled) installMemoryWarningObserver();
    memGuardTick++;
    // Chỉ cảnh báo khi vượt ngưỡng; KHÔNG tự xóa dữ liệu nghiệp vụ vì vượt ngưỡng.
    if (memGuardTick % 12 === 0) {                           // ~mỗi 60 giây
        var snap = memoryGuardSnapshot();
        if (snap.bufferBytes > 4194304 || snap.cachedIds > 6000) {
            sendLogThrottled('memguard', '⚠️ [MEM-GUARD] ' + JSON.stringify(snap), 60000);
        } else if (CONFIG.verboseLog) {
            sendLog('[MEM-GUARD] ' + JSON.stringify(snap));
        }
    }
}
function startMemorySweeper() {
    if (STATE.sweepTimer) return;
    try { STATE.sweepTimer = setInterval(memoryGuardTick, 5000); } catch (e) {}
}

// Gộp log lặp: cùng một key chỉ ghi một lần trong cửa sổ thời gian, kèm số lần bị gộp.
var LOG_THROTTLE = {};
function sendLogThrottled(key, msg, windowMs) {
    var now = Date.now(), e = LOG_THROTTLE[key];
    if (e && now - e.t < windowMs) { e.n++; return; }
    var suffix = e && e.n > 0 ? ' (+' + e.n + ' lần tương tự đã gộp)' : '';
    LOG_THROTTLE[key] = { t: now, n: 0 };
    // Keep the diagnostic throttle cache bounded during long-running sessions.
    var keys = Object.keys(LOG_THROTTLE);
    if (keys.length > 512) {
        keys.sort(function (a, b) { return (LOG_THROTTLE[a].t || 0) - (LOG_THROTTLE[b].t || 0); });
        for (var i = 0; i < keys.length - 384; i++) delete LOG_THROTTLE[keys[i]];
    }
    sendLog(msg + suffix);
}

// Băm chuỗi ổn định cho cache UI: hai accumulator 32-bit + độ dài, không giữ
// chuỗi gốc. Chỉ dùng để bỏ qua render lặp, không dùng cho quyết định PICK.
function stableStringHash(value) {
    var s = typeof value === 'string' ? value : String(value == null ? '' : value);
    var h = 2166136261, g = 5381, len = s.length;
    for (var i = 0; i < len; i++) {
        var c = s.charCodeAt(i);
        h = Math.imul(h ^ c, 16777619) >>> 0;
        g = (Math.imul(g, 33) ^ c) >>> 0;
    }
    return len + ':' + h.toString(36) + ':' + g.toString(36);
}
function orderSnapshotSignature(orders) {
    var raw = '';
    try { raw = JSON.stringify(orders || []); } catch (e) { raw = '[]'; }
    var filters = '';
    try { filters = JSON.stringify(CONFIG.filterProfiles || {}); } catch (e) { filters = ''; }
    return stableStringHash(raw) + '|' + String(CONFIG.activeMode || 'single') + '|' + String(CONFIG.serverPickMethod || '') +
        '|' + stableStringHash(filters) + '|' + String(STATE.pickedIdsVersion || 0) + '|' + String(STATE.pickUiVersion || 0);
}

// Create the empty response block lazily, only after Foody has resumed and
// the first real RCTNetworking request is ready. Eager ObjC.Block construction
// during Spawn script-load can touch Objective-C runtime state while suspended.
var globalBlocks = { empty: null };
function getEmptyResponseBlock() {
    if (globalBlocks.empty) return globalBlocks.empty;
    if (typeof ObjC === 'undefined' || !ObjC.available || typeof ObjC.Block !== 'function') {
        throw new Error('Objective-C Block bridge chưa sẵn sàng');
    }
    globalBlocks.empty = new ObjC.Block({
        retType: 'void', argTypes: ['object'], implementation: function (r) {}
    });
    return globalBlocks.empty;
}

function loadConfigFromDisk() {
    try {
        if (typeof ObjC === 'undefined' || !ObjC.available) return;
        var def = ObjC.classes.NSUserDefaults.standardUserDefaults();
        var o = def.objectForKey_(SETTINGS_KEY);
        if (o) {
            var parsed = JSON.parse(o.toString());
            if (parsed.pickAllSinglesInGroup === undefined && parsed.pickSingleInGroup !== undefined) parsed.pickAllSinglesInGroup = parsed.pickSingleInGroup;
            if (parsed.pickAllSinglesInGroupMinDistance === undefined && parsed.pickSingleInGroupMinDistance !== undefined) parsed.pickAllSinglesInGroupMinDistance = parsed.pickSingleInGroupMinDistance;
            if (!parsed.activeMode) {
                if (parsed.smartClusterEnabled) parsed.activeMode = 'cluster';
                else if (parsed.pickAllSinglesInGroup || parsed.serverGroupEnabled) {
                    parsed.activeMode = 'server';
                    if (parsed.pickAllSinglesInGroup) parsed.serverPickMethod = 'batch';
                } else if (parsed.singleEnabled) parsed.activeMode = 'single';
                else parsed.activeMode = 'single';
                parsed.singleAutoPick = parsed.singleAutoPick !== undefined ? parsed.singleAutoPick : !!parsed.autoPick;
                parsed.serverAutoPick = parsed.serverAutoPick !== undefined ? parsed.serverAutoPick : !!parsed.autoPick;
                parsed.clusterAutoPick = parsed.clusterAutoPick !== undefined ? parsed.clusterAutoPick : !!parsed.smartClusterAutoPickSingles;
                var oldProfiles = parsed.filterProfiles || {};
                var baseKey = parsed.activeMode === 'cluster' ? 'cluster' : (parsed.activeMode === 'server' ? 'serverGroup' : 'single');
                parsed.commonFilter = parsed.commonFilter || oldProfiles[baseKey] || oldProfiles.single || {};
                sendLog('[CONFIG] Migrate v6.6.10 → v6.6.11 · activeMode=' + parsed.activeMode + ' · bộ lọc gốc=' + baseKey);
            }
            if (!parsed.filterProfilesVersion) {
                var oldProfiles = parsed.filterProfiles || {}, oldCommon = parsed.commonFilter || null;
                var oldSingle = oldProfiles.single || null, oldServer = oldProfiles.serverGroup || oldProfiles.server || null, oldCluster = oldProfiles.cluster || null;
                var distinctProfiles = oldSingle && oldServer && oldCluster &&
                    (JSON.stringify(oldSingle)!==JSON.stringify(oldServer) || JSON.stringify(oldSingle)!==JSON.stringify(oldCluster));
                if (!distinctProfiles) {
                    var migrationBase = oldCommon || oldSingle || oldServer || oldCluster || {};
                    parsed.filterProfiles = {single:migrationBase,serverGroup:migrationBase,cluster:migrationBase};
                }
                parsed.filterProfilesVersion = 1;
            }
            if (!parsed.filterProfiles) parsed.filterProfiles = {single:parsed.commonFilter||{},serverGroup:parsed.commonFilter||{},cluster:parsed.commonFilter||{}};
            if (!parsed.commonFilter) parsed.commonFilter = parsed.filterProfiles[filterProfileKeyForMode(parsed.activeMode)] || {};
            if (!parsed.build93ServerBatchDefaultApplied) { parsed.serverPickMethod = 'batch'; parsed.build93ServerBatchDefaultApplied = true; }
            if (parsed.serverPickMethod !== 'batch' && parsed.serverPickMethod !== 'mpick') parsed.serverPickMethod = 'batch';
            for (var k in parsed) CONFIG[k] = parsed[k];
            sendLog('[CONFIG] Da khoi phuc Setting');
        }
    } catch (e) {}
}
function resetTargetSessionPickState() {
    // Frida Agent operates inside Foody's separate NSUserDefaults domain.
    // Clearing on every NEW Agent load covers normal termination and force-close
    // of AutoPick Pro, where UIKit's willTerminate callback may not be delivered.
    if (typeof ObjC === 'undefined' || !ObjC.available || !ObjC.classes ||
        !ObjC.classes.NSUserDefaults || !ObjC.classes.NSString) return false;
    var defaults = ObjC.classes.NSUserDefaults.standardUserDefaults();
    var keys = [PICK_RESERVATION_STORE_KEY, PICK_REQUEST_LEDGER_STORE_KEY,
        PICK_REQUEST_RESOLVED_STORE_KEY, 'AutoPickPro_UnknownPickLedger_V1',
        'AutoPickPro_BatchMonitor_V1', 'AutoPickPro_UnknownPickResolutionReplay_V1',
        'AutoPickPro_PickLatency_V1', 'AutoPickPro_DismissedUnknownPickKeys_V1',
        'AutoPickPro_DismissedBatchMonitorIDs_V1', 'AutoPickPro_RetiredLegacyPickIDs_V1',
        'AutoPickPro_RetiredLegacyPickFoodyAudit_V1', 'AutoPickPro_RetiredLegacyPickHostPurge_V1'];
    if (typeof defaults.removeObjectForKey_ !== 'function') return false;
    keys.forEach(function (key) { defaults.removeObjectForKey_(targetDefaultsKey(key)); });
    defaults.synchronize();
    STATE.pickedIds = {}; STATE.notifiedIds = {};
    STATE.pendingPickMeta = []; STATE.resolvingPickMeta = []; STATE.unknownPickMeta = [];
    STATE.pendingPickResponses = 0; STATE.pendingUnknownManualResolutions = [];
    STATE.pendingUnknownResolutionReplayRecords = [];
    STATE.modeLivePickPreviews = {}; STATE.lastOrderReceivedAt = 0;
    STATE.activePickBatch = null; STATE.pickBatches = {}; STATE.pickBatchOrder = [];
    STATE.pickedIdsVersion = (STATE.pickedIdsVersion || 0) + 1; STATE.pickUiVersion = (STATE.pickUiVersion || 0) + 1;
    STATE.lastOrderUISnapshot = ''; STATE.lastOrderSnapshotSignature = ''; STATE.emptyOrderListSent = false;
    // After cold Agent load, a previously submitted request could be in doubt.
    // Do not automatically PICK until the operator explicitly enables a mode.
    CONFIG.autoPick = false; CONFIG.singleAutoPick = false;
    CONFIG.serverAutoPick = false; CONFIG.clusterAutoPick = false;
    return true;
}

function initializeTargetPickRecovery() {
    if (STATE.disposed) return;
    STATE.pickRecoveryAttempts = (parseInt(STATE.pickRecoveryAttempts || 0, 10) + 1);
    // A NEW Agent resets session state generically. Previous order/request IDs
    // are never restored across a new session; no hardcoded incident IDs exist.
    if (!resetTargetSessionPickState()) {
        STATE.pickRecoveryStatus = 'blocked';
        sendEvent('pick_recovery_failed', { reason: 'session_identity_reset_failed' });
        // ObjC runtime might not yet be ready directly after script load.
        if (STATE.pickRecoveryAttempts < 20 && typeof ObjC !== 'undefined' && !ObjC.available) {
            STATE.configTimer = setTimeout(function () {
                STATE.configTimer = null;
                initializeTargetPickRecovery();
            }, 300);
        }
        return;
    }
    restoreRequestTemplates();
    STATE.pickRecoveryStatus = 'ready';
    STATE.pendingUnknownManualResolutions = [];
    STATE.pendingUnknownResolutionReplayRecords = [];
    if (!STATE.pickRecoveryReadySent) {
        STATE.pickRecoveryReadySent = true;
        sendEvent('pick_recovery_ready', { restoredReservations: 0, restoredRequests: 0, recoveryStatus: 'ready' });
    }
    // Host prefs can arrive before the 500ms bootstrap reset (attach/reattach pushes them
    // right after script load). Re-apply the latest prefs after the reset and template restore
    // so the explicit Auto modes and refresh loop survive a reattach.
    if (STATE.pendingHostPrefs) {
        var pendingPrefs = STATE.pendingHostPrefs;
        STATE.pendingHostPrefs = null;
        try { if (typeof applyAgentPrefs === 'function') applyAgentPrefs(pendingPrefs); } catch (e) {}
    }
}
STATE.configTimer = setTimeout(function () {
    STATE.configTimer = null;
    loadConfigFromDisk();
    initializeTargetPickRecovery();
}, 500);

// Bảng bỏ dấu tiếng Việt — KHÔNG phụ thuộc String.prototype.normalize (QuickJS có thể thiếu)
var VN_MAP = (function () {
    var groups = {
        a: 'àáạảãâầấậẩẫăằắặẳẵ', e: 'èéẹẻẽêềếệểễ', i: 'ìíịỉĩ',
        o: 'òóọỏõôồốộổỗơờớợởỡ', u: 'ùúụủũưừứựửữ', y: 'ỳýỵỷỹ', d: 'đ'
    };
    var m = {};
    for (var base in groups)
        for (var i = 0; i < groups[base].length; i++) m[groups[base].charAt(i)] = base;
    return m;
})();

// "Quận 1", "quan 1", "QUẬN 1", "Quận1" -> "quan 1"
function normalizeStr(str) {
    if (str === null || str === undefined || str === '') return '';
    try {
        var s = String(str).toLowerCase();
        try { if (typeof s.normalize === 'function') s = s.normalize('NFC'); } catch (e0) {}
        var out = '';
        for (var i = 0; i < s.length; i++) {
            var c = s.charAt(i);
            out += (VN_MAP[c] !== undefined) ? VN_MAP[c] : c;
        }
        out = out.replace(/[\u0300-\u036f]/g, '');          // dấu rời (chuỗi decomposed)
        out = out.replace(/([a-z])(\d)/g, '$1 $2')            // quan1 -> quan 1
                 .replace(/(\d)([a-z])/g, '$1 $2');
        return out.replace(/\s+/g, ' ').trim();
    } catch (e) { return String(str).toLowerCase().trim(); }
}

function escapeRegExp(t) { return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Khớp NGUYÊN CỤM: "quan 1" khớp "quan 1" nhưng KHÔNG khớp "quan 10"/"quan 12"
function addressMatchesDistricts(addr, districts) {
    if (!addr || !Array.isArray(districts) || districts.length === 0) return false;
    var normAddr = normalizeStr(addr);
    if (!normAddr) return false;
    for (var i = 0; i < districts.length; i++) {
        var nd = normalizeStr(districts[i]);
        if (!nd) continue;
        try {
            var re = new RegExp('(^|[^a-z0-9])' + escapeRegExp(nd) + '($|[^a-z0-9])');
            if (re.test(normAddr)) return true;
        } catch (e) {}
    }
    return false;
}

function getVietnamTimestamp() {
    var now = new Date(Date.now() + 7 * 3600 * 1000);
    var p2 = function (n) { return n < 10 ? '0' + n : String(n); };
    return now.getUTCFullYear() + '-' + p2(now.getUTCMonth()+1) + '-' +
           p2(now.getUTCDate()) + ' ' + p2(now.getUTCHours()) + ':' +
           p2(now.getUTCMinutes()) + ':' + p2(now.getUTCSeconds());
}

function refreshRequestHeaders(mutableReq, templateReq) {
    try {
        var orig = templateReq.allHTTPHeaderFields();
        if (!orig) return;
        var mh = orig.mutableCopy();
        var loc = mh.objectForKey_('x-foody-location');
        if (loc) {
            var parts = loc.toString().split(',');
            if (parts.length >= 4) {
                var nl = parts[0]+','+parts[1]+','+parts[2]+','+getVietnamTimestamp();
                mh.setObject_forKey_(nl, 'x-foody-location');
            }
        }
        mutableReq.setAllHTTPHeaderFields_(mh);
    } catch (e) {}
}

function modifyRequestInPlace(req) {
    try {
        if (!req.isKindOfClass_(ObjC.classes.NSMutableURLRequest)) return false;
        var body = req.HTTPBody();
        if (!body || body.length().valueOf() < 5) return false;
        // The order-list body is a small flat JSON object. Patch the single numeric
        // field in place instead of parse + re-serialize on every refresh; fall back
        // to the JSON path when the field is absent or the body is not plain text.
        var ns = ObjC.classes.NSString.alloc().initWithData_encoding_(body, 4);
        if (!ns) return modifyRequestInPlaceWithJSON(req);
        var text = ns.toString();
        var pattern = /"max_distance"\s*:\s*-?\d+(?:\.\d+)?/;
        if (!pattern.test(text)) return modifyRequestInPlaceWithJSON(req);
        var patched = text.replace(pattern, '"max_distance":' + String(parseInt(CONFIG.requestMaxDistance, 10) || 0));
        if (patched === text) return true;
        var nd = ObjC.classes.NSString.stringWithString_(patched).dataUsingEncoding_(4);
        if (!nd) return modifyRequestInPlaceWithJSON(req);
        req.setHTTPBody_(nd);
        req.setValue_forHTTPHeaderField_(String(nd.length().valueOf()), 'Content-Length');
        return true;
    } catch (e) { return false; }
}

function modifyRequestInPlaceWithJSON(req) {
    try {
        if (!req.isKindOfClass_(ObjC.classes.NSMutableURLRequest)) return false;
        var body = req.HTTPBody();
        if (!body || body.length().valueOf() < 5) return false;
        var er = Memory.alloc(Process.pointerSize); er.writePointer(NULL);
        var jd = ObjC.classes.NSJSONSerialization
            .JSONObjectWithData_options_error_(body, 0, er);
        if (!jd) return false;
        var md = jd.mutableCopy();
        md.setObject_forKey_(
            ObjC.classes.NSNumber.numberWithInteger_(CONFIG.requestMaxDistance),
            'max_distance');
        var er2 = Memory.alloc(Process.pointerSize); er2.writePointer(NULL);
        var nd = ObjC.classes.NSJSONSerialization
            .dataWithJSONObject_options_error_(md, 0, er2);
        if (!nd) return false;
        req.setHTTPBody_(nd);
        req.setValue_forHTTPHeaderField_(
            String(nd.length().valueOf()), 'Content-Length');
        return true;
    } catch (e) { return false; }
}

function decodeDataToString(nsData, cb, errCb) {
    function failDecode(reason) {
        try { if (typeof errCb === 'function') errCb(String(reason || 'decode_failed')); } catch (errCbErr) {}
    }
    try {
        var dataLen = 0;
        try { dataLen = nsData ? nsData.length().valueOf() : 0; } catch (lenErr) { dataLen = 0; }
        if (!nsData || dataLen < 1 || typeof cb !== 'function') { failDecode('empty_data'); return; }
        // NSURLSession / custom React Native networking can expose the compressed
        // response body on some builds. Detect the GZIP magic bytes and ask the host
        // app's zlib helper to inflate it instead of silently dropping the assignment.
        var gzip = false;
        try {
            var bytes = nsData.bytes();
            gzip = !!bytes && bytes.readU8() === 0x1f && bytes.add(1).readU8() === 0x8b;
        } catch (e0) {}
        if (gzip) {
            // Giới hạn dữ liệu nén gửi sang host để không tạo bản sao Base64 quá lớn.
            if (dataLen > 524288) {
                STATS.gzipFailures++;
                sendLogThrottled('gzip-big', '⚠️ [GZIP] Response nén lớn hơn 512 KB; bỏ qua payload.', 10000);
                failDecode('gzip_too_large');
                return;
            }
            var gunzipId = STATE.nextGunzipId++;
            memSet('pendingGunzipCallbacks', String(gunzipId), { cb: cb, err: typeof errCb === 'function' ? errCb : null });   // TTL 7s do bộ dọn chung xử lý
            send({ type: 'gunzip', id: gunzipId, data: nsData.base64EncodedStringWithOptions_(0).toString() });
            return;
        }
        var s = ObjC.classes.NSString.alloc().initWithData_encoding_(nsData, 4);
        if (s) { cb(s.toString()); return; }
        var b64 = nsData.base64EncodedStringWithOptions_(0).toString();
        var dd = ObjC.classes.NSData.alloc().initWithBase64EncodedString_options_(b64, 0);
        if (dd) {
            var s2 = ObjC.classes.NSString.alloc().initWithData_encoding_(dd, 4);
            if (s2) { cb(s2.toString()); return; }
        }
        failDecode('decode_failed');
    } catch (e) {
        if (CONFIG.verboseLog) sendLog('[DECODE] Không giải mã được response: ' + String(e));
        failDecode('decode_failed');
    }
}

function handleGunzipReply(message) {
    var id = String(message && message.id !== undefined ? message.id : '');
    var entry = STATE.pendingGunzipCallbacks[id];
    if (!entry) return;                                   // đã hết hạn / đã xử lý: bỏ qua reply muộn
    memDelete('pendingGunzipCallbacks', id);
    var cb = typeof entry === 'function' ? entry : entry.cb;
    var errCb = typeof entry === 'function' ? null : entry.err;
    try {
        if (!message.data) {
            STATS.gzipFailures++;
            throw new Error(message.error === 'too_large' ? 'response vượt giới hạn giải nén' :
                            message.error === 'corrupt' ? 'dữ liệu GZIP hỏng' : 'empty gunzip data');
        }
        var decodedData = ObjC.classes.NSData.alloc().initWithBase64EncodedString_options_(String(message.data), 0);
        var decodedText = decodedData ? ObjC.classes.NSString.alloc().initWithData_encoding_(decodedData, 4) : null;
        if (!decodedText) throw new Error('inflated response is not UTF-8 text');
        sendLog('[GZIP] Giải nén response thành công (' + decodedText.toString().length + ' ký tự).');
        if (typeof cb === 'function') cb(decodedText.toString());
    } catch (e) {
        sendLog('⚠️ [GZIP] Giải nén response thất bại: ' + String(e));
        try { if (typeof errCb === 'function') errCb('decode_failed'); } catch (errCbErr) {}
    }
}

function reportTestResult(kind, payload, sent, message, extra) {
    var isMpick = String(kind || '').toLowerCase() === 'mpick';
    var event = {
        liveTest: true,
        title: (sent ? '📡 TEST REQUEST THẬT' : '⚠️ Test chưa hoàn tất') + ' · ' + (isMpick ? 'MPICK' : 'Free-Pick'),
        message: String(message || ''),
        endpoint: isMpick ? URLS.mpick : URLS.pick,
        method: 'POST', payload: payload || {}, networkSent: !!sent,
        kind: isMpick ? 'mpick' : 'free_pick'
    };
    if (extra && typeof extra === 'object') for (var k in extra) event[k] = extra[k];
    sendEvent('test_result', event);
}

// This is an intentionally real POST to the production route, using fixed dummy IDs.
// The server is expected to reject these IDs, but the client cannot guarantee that.
function previewLiveApiTest(kind) {
    var k = String(kind || '').toLowerCase() === 'mpick' ? 'mpick' : 'free_pick';
    var isMpick = k === 'mpick';
    var endpoint = isMpick ? URLS.mpick : URLS.pick;
    if (!STATE.networkingObj || !getPickRequestTemplate()) {
        reportTestResult(k, {}, false, 'Chưa có request context xác thực. Mở màn hình Free-Pick trong ứng dụng tài xế rồi thử lại.');
        return;
    }
    if (isModeAutoPickEnabled()) {
        reportTestResult(k, {}, false, 'Hãy tắt công tắc tự động của chế độ hiện tại trước khi test request thật. Có thể giữ Auto Refresh bật.');
        return;
    }
    if (STATE.isBusy || STATE.activeApiTestToken) {
        reportTestResult(k, {}, false, 'Đang có request pick/test chưa kết thúc. Chờ kết quả rồi thử lại.');
        return;
    }
    var payload = isMpick
        ? { pre_group_code: 'AUTOPICK_TEST_INVALID_' + Date.now(), delivery_order_ids: [999999991, 999999992] }
        : { delivery_order_id: 999999991 };
    STATE.nextApiTestId = (parseInt(STATE.nextApiTestId || 0, 10) + 1);
    var token = 'APT-' + Date.now() + '-' + STATE.nextApiTestId;
    STATE.liveTestPreviews = {};
    STATE.liveTestPreviews[token] = { kind: k, payload: payload, endpoint: endpoint, createdAt: Date.now() };
    var message = isMpick
        ? 'Sẽ gửi POST thật tới endpoint MPICK bằng mã chùm và hai delivery_order_id giả: ' + payload.delivery_order_ids.join(', ') + '. Server thường sẽ từ chối vì dữ liệu không tồn tại. Tuy nhiên app không thể bảo đảm backend sẽ luôn từ chối, nên hãy chỉ thử trên tài khoản test và không chạy đồng thời với Auto Pick.'
        : 'Sẽ gửi POST thật tới endpoint Free-Pick bằng delivery_order_id giả ' + payload.delivery_order_id + '. Server thường sẽ từ chối vì ID không tồn tại. Tuy nhiên app không thể bảo đảm backend sẽ luôn từ chối, nên hãy chỉ thử trên tài khoản test và không chạy đồng thời với Auto Pick.';
    sendEvent('live_test_preview', { token: token, kind: k,
        title: isMpick ? 'Xác nhận MPICK thật · ID giả' : 'Xác nhận Free-Pick thật · ID giả',
        message: message, endpoint: endpoint, method: 'POST', payload: payload });
}

// The three mode tests use live order candidates and the SAME PICK transport and
// response notifications as normal manual/automatic scanning. No fabricated ID,
// synthetic success, or network POST is emitted before explicit user confirmation.
// Manual-ID mode tests invoke the existing PICK engines. Delivery IDs may be dummy
// values, but the POST uses authenticated Foody context and is never a mock request.
function normalizeManualModeTestIDs(raw, mode) {
    if (!Array.isArray(raw)) return null;
    var limit = mode === 'single' ? 1 : 10;
    if (raw.length < (mode === 'single' ? 1 : 2) || raw.length > limit) return null;
    var ids = [], seen = {};
    for (var i = 0; i < raw.length; i++) {
        var value = String(raw[i]);
        if (!/^[1-9][0-9]{0,14}$/.test(value)) return null;
        var numeric = Number(value);
        if (!isFinite(numeric) || numeric > 9007199254740991 || Math.floor(numeric) !== numeric) return null;
        if (seen[value]) return null;
        ids.push(numeric); seen[value] = true;
    }
    return ids;
}

function rejectModeLivePickTest(mode, reason) {
    // This is a validation/status message, NOT a PICK result notification.
    sendEvent('mode_pick_test_rejected', { mode: mode, reason: String(reason || 'Không thể gửi request.') });
}

function modeLivePickTestPreflight(mode) {
    if (['single', 'server', 'cluster'].indexOf(mode) < 0) return 'Chế độ Test không hợp lệ.';
    if (STATE.pickRecoveryStatus !== 'ready') return 'Frida Agent chưa sẵn sàng; không gửi request.';
    if (CONFIG.enabled === false || STATE.stopped) return 'Hãy bấm Start trước khi Test.';
    // Only one PICK mode can run at a time. Turn Auto OFF across all modes.
    if (CONFIG.singleAutoPick || CONFIG.serverAutoPick || CONFIG.clusterAutoPick || CONFIG.autoPick ||
        isModeAutoPickEnabled()) return 'Tắt Auto PICK của tất cả chế độ trước khi Test bằng ID nhập.';
    if (isPickOperationBusy() || STATE.activeApiTestToken || hasUnresolvedPickOperationWork())
        return 'Đang có request PICK/UNKNOWN chưa xác định; không gửi chồng request.';
    if (!STATE.networkingObj || !getPickRequestTemplate())
        return 'Chưa lấy được request context xác thực từ Foody. Mở màn hình danh sách đơn rồi thử lại.';
    return '';
}

function previewModeLivePickTest(request) {
    var message = request && typeof request === 'object' ? request : {};
    var mode = String(message.mode || '').toLowerCase();
    var reason = modeLivePickTestPreflight(mode);
    if (reason) { rejectModeLivePickTest(mode, reason); return; }
    var ids = normalizeManualModeTestIDs(message.orderIds, mode);
    if (!ids) { rejectModeLivePickTest(mode, 'Single cần đúng 1 ID; Server/Cluster cần 2–10 ID dương, không trùng. Ví dụ: 9999999,8888888.'); return; }
    var method = mode === 'single' ? 'single' : (mode === 'cluster' ? 'batch' : String(message.method || '').toLowerCase());
    if (mode === 'server' && method !== 'mpick' && method !== 'batch') {
        rejectModeLivePickTest(mode, 'Test Server phải chọn MPICK hoặc Batch.'); return;
    }
    var groupCode = '';
    if (mode === 'server' && method === 'mpick') {
        groupCode = String(message.preGroupCode || '').trim();
        // Dummy-group fallback is for deliberate negative testing of the real MPICK route.
        // The exact value is shown for explicit confirmation before any POST.
        if (!groupCode) groupCode = 'AUTOPICK_TEST_INVALID_' + Date.now();
        if (groupCode.length > 128 || /[\r\n]/.test(groupCode)) {
            rejectModeLivePickTest(mode, 'pre_group_code không hợp lệ (tối đa 128 ký tự).'); return;
        }
    }
    for (var i = 0; i < ids.length; i++) {
        if (mode !== 'single' && (isPickOrderReserved(ids[i]) || hasTrackedPickForOrder(ids[i]))) {
            rejectModeLivePickTest(mode, 'Delivery ID ' + ids[i] + ' đang được giữ/đã PICK hoặc chưa đối soát.'); return;
        }
    }
    var mechanism = mode === 'single' ? '/pick' : (method === 'mpick' ? 'MPICK' : mode === 'cluster' ? 'Cluster Batch' : 'Batch');
    var endpoint = method === 'mpick' ? URLS.mpick : URLS.pick;
    STATE.nextModeLivePickId = Number(STATE.nextModeLivePickId || 0) + 1;
    var token = 'MODE-TEST-' + Date.now() + '-' + STATE.nextModeLivePickId;
    STATE.modeLivePickPreviews = {};
    STATE.modeLivePickPreviews[token] = {mode:mode,orderIds:ids.slice(),method:method,preGroupCode:groupCode,createdAt:Date.now()};
    sendEvent('mode_live_pick_preview', {
        token:token,mode:mode,orderIds:ids.slice(),mechanism:mechanism,method:'POST',
        serverMethod:method,preGroupCode:groupCode,endpoint:endpoint,
        title:'⚠️ Test ' + mode.toUpperCase() + ' · PICK THẬT',
        message:'Các ID do bạn nhập có thể là ID giả, nhưng request POST là THẬT và dùng tài khoản Foody đang Attach. '
          + 'Server có thể từ chối; nếu ID trùng một đơn thật, tài khoản có thể nhận đơn. '
          + 'Không có kết quả giả: chỉ response PICK thật mới quyết định thông báo thành công/thất bại; không rõ kết quả sẽ giữ UNKNOWN.'
    });
}

function confirmModeLivePickTest(requestedMode, token) {
    var mode = String(requestedMode || '').toLowerCase(), key = String(token || '');
    var preview = STATE.modeLivePickPreviews && STATE.modeLivePickPreviews[key];
    if (STATE.modeLivePickPreviews) delete STATE.modeLivePickPreviews[key];
    if (!preview || preview.mode !== mode || Date.now() - preview.createdAt > 30000) {
        rejectModeLivePickTest(mode, 'Xác nhận đã hết hạn hoặc đã sử dụng. Không gửi request.'); return;
    }
    var reason = modeLivePickTestPreflight(mode);
    if (reason) { rejectModeLivePickTest(mode, reason); return; }
    var ids = normalizeManualModeTestIDs(preview.orderIds, mode);
    if (!ids || (preview.method !== 'batch' && preview.method !== 'mpick' && preview.method !== 'single')) {
        rejectModeLivePickTest(mode, 'Payload xác nhận không hợp lệ.'); return;
    }
    for (var i = 0; i < ids.length; i++) {
        if (mode !== 'single' && (isPickOrderReserved(ids[i]) || hasTrackedPickForOrder(ids[i]))) {
            rejectModeLivePickTest(mode, 'Delivery ID ' + ids[i] + ' đã có request đang chờ/UNKNOWN.'); return;
        }
    }
    var skipDuplicatePickLock = mode === 'single';
    var reservationKey = skipDuplicatePickLock ? '' : 'mode-test:' + mode + ':' + preview.method + ':' + ids.slice().sort(function(a,b){return a-b;}).join(',');
    if (reservationKey && STATE.pickedIds && STATE.pickedIds[reservationKey]) {
        rejectModeLivePickTest(mode, 'Tổ hợp ID đang được giữ; không gửi lại.'); return;
    }
    if (!skipDuplicatePickLock) {
        memSet('pickedIds', reservationKey, 'sent');
        for (var r = 0; r < ids.length; r++) memSet('pickedIds', String(ids[r]), 'sent');
    }
    var options = {reservationKey:reservationKey,reservationOrderIds:ids.slice(),source:'mode_test_'+mode,
        mode:mode,forceNotify:true};
    if (skipDuplicatePickLock) options.skipDuplicatePickLock = true;
    var accepted = false;
    if (mode === 'single') accepted = sendPickSingle(ids[0], 0, Object.assign({},options,{mechanism:'/pick'}));
    else if (mode === 'server' && preview.method === 'mpick') {
        accepted = sendPickGroup(preview.preGroupCode, ids, 0, ids.length,
            Object.assign({},options,{mechanism:'MPICK',orderCount:ids.length}));
    } else accepted = sendPickBatch(ids, 0, 'PICK ' + mode, null,
        Object.assign({},options,{splitAllCodeOnlySuccess:true,mechanism:mode==='cluster'?'Cluster Batch':'Batch'}));
    if (!accepted) {
        if (reservationKey) memDelete('pickedIds',reservationKey);
        if (!skipDuplicatePickLock) for (var d = 0; d < ids.length; d++) memDelete('pickedIds',String(ids[d]));
        rejectModeLivePickTest(mode, 'PICK engine từ chối tạo request; chưa gửi POST.'); return;
    }
    // No synthetic MATCH, SUCCESS, FAIL or test-result notification here.
    // Existing sendPickSingle/Batch/Group and their response callbacks are authoritative.
    logEvent('INFO','PICK.MODE_TEST.QUEUED','Test theo Delivery ID nhập đã vào engine PICK chuẩn; chờ response thực tế.',
        {mode:mode,mechanism:preview.method,order_ids:ids});
}

function currentRequestForTask(task) {
    try {
        if (task && task.respondsToSelector_ && task.respondsToSelector_(ObjC.selector('currentRequest'))) {
            var current = task.currentRequest();
            if (current) return current;
        }
        if (task && task.respondsToSelector_ && task.respondsToSelector_(ObjC.selector('originalRequest'))) {
            var original = task.originalRequest();
            if (original) return original;
        }
    } catch (e) {}
    return null;
}

function parseRequestBody(req) {
    try {
        if (!req || !req.HTTPBody()) return null;
        var ns = ObjC.classes.NSString.alloc().initWithData_encoding_(req.HTTPBody(), 4);
        return ns ? JSON.parse(ns.toString()) : null;
    } catch (e) { return null; }
}

function findPendingApiTestToken(task) {
    var req = currentRequestForTask(task);
    if (!req) return null;
    try {
        var marker = req.valueForHTTPHeaderField_('X-AutoPick-Test-ID');
        if (marker) {
            var markerToken = marker.toString();
            if (STATE.pendingApiTests[markerToken]) return markerToken;
        }
    } catch (e) {}
    var body = parseRequestBody(req);
    if (!body) return null;
    var tokens = Object.keys(STATE.pendingApiTests);
    for (var i = 0; i < tokens.length; i++) {
        var test = STATE.pendingApiTests[tokens[i]];
        if (!test) continue;
        if (test.kind === 'free_pick' && parseInt(body.delivery_order_id || 0, 10) === 999999991) return tokens[i];
        if (test.kind === 'mpick' && String(body.pre_group_code || '') === String(test.payload.pre_group_code || '') &&
            Array.isArray(body.delivery_order_ids) && body.delivery_order_ids.length === 2 &&
            parseInt(body.delivery_order_ids[0], 10) === 999999991 && parseInt(body.delivery_order_ids[1], 10) === 999999992) return tokens[i];
    }
    return null;
}

function httpStatusForTask(task) {
    try {
        if (task && task.respondsToSelector_ && task.respondsToSelector_(ObjC.selector('response'))) {
            var response = task.response();
            if (response && response.isKindOfClass_(ObjC.classes.NSHTTPURLResponse)) return response.statusCode().valueOf();
        }
    } catch (e) {}
    return 0;
}

function finishFakeApiTest(token, responseText, task, timedOut) {
    var test = STATE.pendingApiTests[token];
    if (!test) return;
    delete STATE.pendingApiTests[token];
    memDelete('testResponseBuffers', token);
    if (STATE.activeApiTestToken === token) STATE.activeApiTestToken = null;
    if (test.timeoutHandle) { try { clearTimeout(test.timeoutHandle); } catch (e) {} }
    STATE.isBusy = STATE.pendingPickResponses > 0;
    var status = httpStatusForTask(task);
    var parsed = null;
    try { parsed = responseText ? JSON.parse(responseText) : null; } catch (e) {}
    var code = parsed && parsed.code !== undefined ? String(parsed.code) : '';
    var serverMessage = parsed && (parsed.msg || parsed.message) ? String(parsed.msg || parsed.message) : '';
    var message;
    if (timedOut) {
        message = 'Đã gửi request thật nhưng chưa nhận được response trong thời gian chờ. Trạng thái phía server chưa rõ; không tự gửi lại để tránh lặp request.';
    } else if (code === '0') {
        message = '⚠️ Server trả code 0 cho ID test giả. Không ghi vào lịch sử pick thành công; hãy kiểm tra ứng dụng tài xế và tài khoản test ngay. Không thử lại tự động.';
    } else if (code !== '') {
        message = 'Đã nhận response từ server. Mã code=' + code + (serverMessage ? ' · ' + serverMessage : '') + '. Đây là kết quả của request test ID giả, không phải một đơn pick thành công.';
    } else {
        message = 'Đã nhận response nhưng không nhận diện được trường code. Hãy xem JSON thô bên dưới; không tự gửi lại request.';
    }
    sendLog('[API-TEST] ' + test.kind + (timedOut ? ' timeout; kết quả chưa rõ.' : ' response HTTP ' + (status || '?') + ' · code=' + (code || '?')));
    reportTestResult(test.kind, test.payload, true, message, {
        responseRaw: responseText || '', httpStatus: status, responseCode: code,
        responseMessage: serverMessage, timedOut: !!timedOut, testOnly: true
    });
}

function processFakeApiTestResponseChunk(chunk, url, task, token) {
    if (!chunk || typeof chunk !== 'string' || !token || !STATE.pendingApiTests[token]) return false;
    var test = STATE.pendingApiTests[token];
    var bufferEntry = bufferAppend('testResponseBuffers', token, chunk);
    if (!bufferEntry) {
        finishFakeApiTest(token, '', task, true);
        sendLog('[API-TEST] Response vượt giới hạn buffer; đã dừng đọc để bảo vệ bộ nhớ.');
        return true;
    }
    if (!bufferLooksComplete(bufferEntry)) { bufferStore('testResponseBuffers', token, bufferEntry); return true; }
    var combined = bufferText(bufferEntry);
    try {
        JSON.parse(combined);
        finishFakeApiTest(token, combined, task, false);
    } catch (e) {
        bufferStore('testResponseBuffers', token, bufferEntry);
    }
    return true;
}

function sendFakeApiTestRequest(token) {
    var test = STATE.liveTestPreviews[token];
    if (!test) return false;
    var template = getPickRequestTemplate();
    if (!STATE.networkingObj || !template) {
        reportTestResult(test.kind, test.payload, false, 'Request context đã mất. Không gửi request.');
        return false;
    }
    if (STATE.isBusy || STATE.activeApiTestToken) {
        reportTestResult(test.kind, test.payload, false, 'Một request khác đang chạy. Không gửi request test để tránh chồng lệnh.');
        return false;
    }
    STATE.pendingApiTests[token] = {
        kind: test.kind, payload: test.payload, endpoint: test.endpoint,
        sentAt: Date.now(), timeoutHandle: null
    };
    STATE.activeApiTestToken = token;
    STATE.isBusy = true;
    sendLog('🧪 [API-TEST] Gửi POST thật bằng ID giả: ' + JSON.stringify(test.payload));
    try {
        ObjC.schedule(ObjC.mainQueue, function () {
            try {
                if (!STATE.networkingObj || !getPickRequestTemplate()) throw new Error('request context không còn hợp lệ');
                var currentTemplate = getPickRequestTemplate();
                var req = currentTemplate.mutableCopy();
                req.setURL_(ObjC.classes.NSURL.URLWithString_(ObjC.classes.NSString.stringWithString_(test.endpoint)));
                req.setHTTPMethod_(ObjC.classes.NSString.stringWithString_('POST'));
                req.setTimeoutInterval_(8.0);
                refreshRequestHeaders(req, currentTemplate);
                var body = ObjC.classes.NSString.stringWithString_(JSON.stringify(test.payload));
                var data = body.dataUsingEncoding_(4);
                req.setHTTPBody_(data);
                req.setValue_forHTTPHeaderField_(ObjC.classes.NSString.stringWithString_(String(data.length().valueOf())), ObjC.classes.NSString.stringWithString_('Content-Length'));
                STATE.networkingObj.sendRequest_responseType_incrementalUpdates_responseSender_(req, 'text', false, getEmptyResponseBlock());
                sendLog('[API-TEST] Đã chuyển request tới RCTNetworking; đang đợi phản hồi server.');
                var pending = STATE.pendingApiTests[token];
                if (pending) pending.timeoutHandle = setTimeout(function () {
                    if (STATE.pendingApiTests[token]) finishFakeApiTest(token, '', null, true);
                }, 12000);
            } catch (e) {
                if (STATE.pendingApiTests[token]) {
                    delete STATE.pendingApiTests[token];
                    if (STATE.activeApiTestToken === token) STATE.activeApiTestToken = null;
                    STATE.isBusy = STATE.pendingPickResponses > 0;
                }
                reportTestResult(test.kind, test.payload, false, 'Không thể gửi request test: ' + String(e));
                sendLog('[API-TEST] Lỗi gửi request test: ' + String(e));
            }
        });
    } catch (e) {
        delete STATE.pendingApiTests[token];
        STATE.activeApiTestToken = null;
        STATE.isBusy = STATE.pendingPickResponses > 0;
        reportTestResult(test.kind, test.payload, false, 'Không thể lên lịch request test: ' + String(e));
        return false;
    }
    return true;
}

function confirmLiveApiTest(token, kind) {
    var key = String(token || '');
    var preview = STATE.liveTestPreviews[key];
    var k = String(kind || '').toLowerCase() === 'mpick' ? 'mpick' : 'free_pick';
    if (!preview || preview.kind !== k || Date.now() - preview.createdAt > 20000) {
        reportTestResult(k, {}, false, 'Bản xác nhận đã hết hạn. Mở test lại để tạo một request mới.');
        return;
    }
    if (!STATE.networkingObj || !getPickRequestTemplate()) {
        reportTestResult(k, preview.payload, false, 'Không còn request context hợp lệ. Không gửi request.');
        return;
    }
    if (isModeAutoPickEnabled()) {
        reportTestResult(k, preview.payload, false, 'Tự động nhận của chế độ hiện tại đang bật. Hãy tắt công tắc chế độ rồi thử lại.');
        return;
    }
    if (STATE.isBusy || STATE.activeApiTestToken) {
        reportTestResult(k, preview.payload, false, 'AutoPick đang bận. Chưa gửi request để tránh chồng lệnh.');
        return;
    }
    sendFakeApiTestRequest(key);
    delete STATE.liveTestPreviews[key];
}

function filterProfileKeyForMode(mode) {
    mode=String(mode||CONFIG.activeMode||'single').toLowerCase();
    return mode==='server'||mode==='servergroup'?'serverGroup':(mode==='cluster'?'cluster':'single');
}
function filterProfileForMode(mode) {
    var profiles=CONFIG.filterProfiles||{}, key=filterProfileKeyForMode(mode);
    var profile=profiles[key]||(key==='serverGroup'?profiles.server:null);
    if(profile&&typeof profile==='object')return profile;
    if(CONFIG.commonFilter&&typeof CONFIG.commonFilter==='object'&&Object.keys(CONFIG.commonFilter).length)return CONFIG.commonFilter;
    return null;
}

// Strict fee basis, with no substitution of earnings and no duplicate ID sums.
function orderShippingFee(order) {
    var ds=order&&order.delivery_orders;
    if(!Array.isArray(ds)||!ds.length)return null;
    var seen=Object.create(null),sum=0;
    for(var i=0;i<ds.length;i++){
        var d=ds[i]||{},id=Number(d.delivery_order_id),fee=memberNumber(d.shipping_fee);
        if(!Number.isSafeInteger(id)||id<=0||seen[id]||fee===null)return null;
        seen[id]=true;sum+=fee;
    }
    return sum;
}
function checkOrder(order, profileName, skipCOD, skipPrice) {
    try {
        var f = filterProfileForMode(profileName === 'common' ? CONFIG.activeMode : profileName);
        var minPrice = f ? parseInt(f.minPrice || 0, 10) : CONFIG.minPrice;
        var maxPrice = f ? parseInt(f.maxPrice || 0, 10) : CONFIG.maxPrice;
        var minDistance = f ? parseInt(f.minDistance || 0, 10) : CONFIG.minDistance;
        var maxDistance = f ? parseInt(f.maxDistance || 0, 10) : CONFIG.maxDistance;
        var minCOD = f ? parseInt(f.minCOD || 0, 10) : CONFIG.minCOD;
        var maxCOD = f ? parseInt(f.maxCOD || 0, 10) : CONFIG.maxCOD;
        var districts = f && Array.isArray(f.preferredDistricts) ? f.preferredDistricts : CONFIG.preferredDistricts;
        var districtMode = f ? parseInt(f.districtFilterMode || 0, 10) : CONFIG.districtFilterMode;
        var e = orderShippingFee(order), d = parseInt(order.delivery_distance || 0, 10);
        if (!skipPrice) {
            if (e === null) return 'Chưa xác định phí giao';
            if (e < minPrice) return 'Giá thấp';
            if (maxPrice > 0 && e > maxPrice) return 'Giá cao';
        }
        if (d < minDistance) return 'Quá gần';
        if (maxDistance > 0 && d > maxDistance) return 'Quá xa';
        var cod = 0;
        if (Array.isArray(order.orders)) for (var i = 0; i < order.orders.length; i++) cod += parseInt(order.orders[i].cod_amount || 0, 10);
        if (!skipCOD) {
            if (cod < minCOD) return 'COD thấp';
            if (maxCOD > 0 && cod > maxCOD) return 'COD cao';
        }
        // Category is intentionally not a dispatch filter; retain all Foody order types.
        var dos = order.delivery_orders;
        if (districtMode > 0 && Array.isArray(districts) && districts.length > 0 && Array.isArray(dos) && dos.length > 0) {
            for (var di = 0; di < dos.length; di++) {
                var pu = dos[di].pickup_address_info, doInfo = dos[di].dropoff_address_info;
                var puM = addressMatchesDistricts(pu ? pu.address : null, districts);
                var doM = addressMatchesDistricts(doInfo ? doInfo.address : null, districts), pass = false;
                if (districtMode === 1) pass = puM;
                else if (districtMode === 2) pass = doM;
                else if (districtMode === 3) pass = (puM || doM);
                if (!pass) return 'Quan khac';
            }
        }
        if(f&&f.directionFilterEnabled&&filterProfileKeyForMode(profileName === 'common' ? CONFIG.activeMode : profileName)!=='cluster'){
            var directionReason=directionFilterReason(orderDirectionForParent(order),f);if(directionReason)return directionReason;
        }
        return null;
    } catch (e) { return 'Loi'; }
}

// ---------------------------------------------------------------------------
// Refresh request lifecycle: created -> running -> completed | failed | timeout | cancelled
// Mỗi refresh có id riêng, được mã hóa vào timeoutInterval (3.000xx giây, không đổi nội dung
// gửi lên mạng) để nhận lại request trong callback. Nếu không đọc được thì dùng handle của task.
// LƯU Ý: chưa kiểm chứng được API hủy request của RCTNetworking; KHÔNG giả định hủy được.
// In-flight chỉ được giải phóng khi (a) có response hoàn tất/lỗi, hoặc (b) NSURLRequest timeout
// (3s, do chính NSURLSession thực thi) + biên 0.6s đã qua; response đến muộn bị loại theo id/handle.
// ---------------------------------------------------------------------------
var REFRESH_BASE_TIMEOUT_S = 3.0;
var REFRESH_WATCHDOG_MS = 3600;

function refreshTimeoutFor(id) { return REFRESH_BASE_TIMEOUT_S + ((id % 1000) / 100000); }
function refreshTagOf(task) {
    // Trả về id (0-999) nếu request mang tag của AutoPick, -1 nếu là request khác, null nếu không đọc được.
    try {
        var rq = currentRequestForTask(task);
        if (!rq || typeof rq.timeoutInterval !== 'function') return null;
        var t = Number(rq.timeoutInterval());
        if (!isFinite(t)) return null;
        var d = t - REFRESH_BASE_TIMEOUT_S;
        if (d < -0.000001 || d > 0.0100001) return -1;
        return Math.round(d * 100000);
    } catch (e) { return null; }
}
function refreshTaskKey(task) {
    try { return task && task.handle ? String(task.handle) : ''; } catch (e) { return ''; }
}
function isRefreshActive(r) { return !!r && (r.state === 'created' || r.state === 'running'); }

function createRefreshRequest(gen) {
    STATE.refreshSeq++;
    var r = { id: STATE.refreshSeq, tag: STATE.refreshSeq % 1000, state: 'created', gen: gen,
              startedAt: Date.now(), taskKey: '', statusHandled: false };
    STATE.refreshReq = r;
    STATE.refreshInFlight = true;
    STATE.lastRefreshStartedAt = r.startedAt;
    sendLogThrottled('refresh-start', '[REFRESH] Bắt đầu request refresh #' + r.id + '.', 5000);
    return r;
}
// Chuyển request sang trạng thái kết thúc đúng một lần. Trả về true nếu lần gọi này là lần kết thúc.
function finishRefreshRequest(r, state) {
    if (!r || !isRefreshActive(r)) return false;
    r.state = state;
    if (STATE.refreshReq === r) { STATE.refreshReq = null; STATE.refreshInFlight = false; }
    if (state === 'timeout' || state === 'cancelled') {
        // Response đến muộn của request này phải bị loại bỏ, không được ghi đè trạng thái request mới.
        memSet('abandonedTasks', 'tag:' + r.tag, r.id);
        if (r.taskKey) memSet('abandonedTasks', r.taskKey, r.id);
    }
    return true;
}
// Gắn response với request refresh đang chạy. Trả về:
//   { own: req }   response thuộc request hiện tại
//   { stale: true } response của request đã timeout/hoàn tất (phải bỏ)
//   { foreign: true } request do chính app đích gửi (vẫn xử lý đơn, không đụng vòng đời refresh)
function classifyRefreshResponse(task) {
    var key = refreshTaskKey(task);
    var tag = refreshTagOf(task);
    var r = STATE.refreshReq;
    if (tag !== null && tag >= 0) {
        if (r && isRefreshActive(r) && tag === r.tag) {
            if (key && !r.taskKey) r.taskKey = key;
            if (r.state === 'created') r.state = 'running';
            return { own: r };
        }
        return { stale: true };                              // tag của AutoPick nhưng không còn là request hiện tại
    }
    if (tag === -1) return { foreign: true };
    // Không đọc được tag: dựa vào handle của task.
    if (key && STATE.abandonedTasks[key]) return { stale: true };
    if (r && isRefreshActive(r)) {
        if (r.taskKey && key && r.taskKey !== key) return { foreign: true };
        if (key && !r.taskKey) r.taskKey = key;
        if (r.state === 'created') r.state = 'running';
        return { own: r };
    }
    return { foreign: true };
}


function retryAfterMsForTask(task) {
    try {
        if (!task || !task.respondsToSelector_ || !task.respondsToSelector_(ObjC.selector('response'))) return 0;
        var response = task.response();
        if (!response || !response.respondsToSelector_(ObjC.selector('valueForHTTPHeaderField:'))) return 0;
        var header = response.valueForHTTPHeaderField_(ObjC.classes.NSString.stringWithString_('Retry-After'));
        if (!header) return 0;
        var value = header.toString().trim();
        if (/^\d+(?:\.\d+)?$/.test(value)) return Math.min(60000, Math.max(0, Math.round(parseFloat(value) * 1000)));
        var dateMs = Date.parse(value);
        return isFinite(dateMs) ? Math.min(60000, Math.max(0, dateMs - Date.now())) : 0;
    } catch (e) { return 0; }
}

function nextRefreshBackoff(code, task) {
    var retryAfter = retryAfterMsForTask(task);
    // Keep the exponent across elapsed wait windows. It is reset only after a valid
    // list response, otherwise repeated failures would remain stuck at the first delay.
    var previous = parseInt(STATE.refreshBackoffMs || 0, 10);
    var base;
    if (code === 503) {
        // Keep the first two transient 503 responses at the configured cadence;
        // only slow down after a sustained run of server-overload responses.
        if ((STATE.consecutive503 || 0) < 3 && retryAfter <= 0) return 0;
        base = previous > 0 ? Math.min(8000, previous * 2) : 500;
    } else {
        base = previous > 0 ? Math.min(15000, previous * 2) : 1000;
    }
    if (retryAfter > 0) return Math.max(base, retryAfter);
    return Math.max(250, base);
}

function handleRefreshHTTPStatus(status, task) {
    var code = parseInt(status || 0, 10);
    var key = refreshTaskKey(task);
    // Each task/status pair is counted once, even when several data callbacks arrive.
    if (key) {
        if (STATE.statusSeen[key] === code) return false;
        memSet('statusSeen', key, code);
    }
    var cls = classifyRefreshResponse(task);
    if (cls.stale) { STATS.staleResponses++; return false; }
    if (!cls.own) return false; // Never throttle AutoPick for a Foody-owned/foreign response.
    if (cls.own && !cls.own.statusHandled) {
        cls.own.statusHandled = true;
        finishRefreshRequest(cls.own, 'failed');
    }
    if (code === 503) {
        STATS.http503++;
        STATE.consecutive503 = (STATE.consecutive503 || 0) + 1;
        var wait503 = nextRefreshBackoff(503, task);
        if (wait503 > 0) {
            STATE.refreshBackoffMs = wait503;
            STATE.refreshBackoffUntil = Date.now() + wait503;
            sendLogThrottled('http503-backoff', '[REFRESH] HTTP 503 lặp lại (' + STATE.consecutive503 + ' lần); nghỉ ' + wait503 + 'ms rồi thử lại.', 5000);
        } else {
            sendLogThrottled('http503', '[REFRESH] HTTP 503 tạm thời; giữ chu kỳ refresh cấu hình.', 5000);
        }
    } else if (code === 429 || code >= 500) {
        STATE.consecutive503 = 0;
        if (code === 429) STATS.http429++; else STATS.httpOther++;
        STATE.refreshBackoffMs = nextRefreshBackoff(code, task);
        STATE.refreshBackoffUntil = Date.now() + STATE.refreshBackoffMs;
        sendLogThrottled('http' + code, '[REFRESH] HTTP ' + code + '; backoff ' + STATE.refreshBackoffMs + 'ms' + (retryAfterMsForTask(task) > 0 ? ' (Retry-After)' : '') + '.', 5000);
    } else {
        STATE.consecutive503 = 0;
        STATS.httpOther++;
        sendLogThrottled('http' + code, '[REFRESH] HTTP ' + code + ' khi lấy danh sách đơn.', 5000);
    }
    return true;
}

function clearRefreshBackoff() {
    if ((STATE.refreshBackoffMs > 0 || STATE.consecutive503 > 0) && CONFIG.verboseLog) {
        sendLog('[REFRESH] Response JSON hợp lệ; xóa backoff và quay lại chu kỳ cấu hình.');
    }
    STATE.refreshBackoffMs = 0;
    STATE.refreshBackoffUntil = 0;
    STATE.consecutive503 = 0;
}

function processOrderListChunk(chunk, url, requestObject, prepared) {
    if (!chunk || typeof chunk !== 'string') return;
    var cls = prepared && prepared.cls ? prepared.cls : classifyRefreshResponse(requestObject);
    if (cls.stale) { STATS.staleResponses++; return; }
    var own = cls.own || null;
    var key = String(url || 'order-list');
    var tk = prepared && prepared.taskKey !== undefined ? prepared.taskKey : refreshTaskKey(requestObject);
    if (tk) key += '#' + tk;
    var bufferEntry = bufferAppend('orderListBuffers', key, chunk);
    if (!bufferEntry) {
        if (own) finishRefreshRequest(own, 'failed');
        STATS.jsonParseErrors++;
        sendLogThrottled('orderlist-big', '⚠️ Order-list response vượt quá 1 MB; bỏ qua payload để bảo vệ bộ nhớ.', 10000);
        return;
    }
    if (!bufferLooksComplete(bufferEntry)) { bufferStore('orderListBuffers', key, bufferEntry); return; }
    var combined = bufferText(bufferEntry);
    var parsed;
    try { parsed = JSON.parse(combined); }                  // parse DUY NHẤT một lần cho mỗi response
    catch (e) { bufferStore('orderListBuffers', key, bufferEntry); return; }
    memDelete('orderListBuffers', key);
    combined = null;
    processOrderList(parsed, own);
}

// The RCTNetworking data callback runs on Foody's main thread. Only buffer the
// decoded text there; parse, scoring and snapshot stringify run on the agent's own
// JS loop so a large order list cannot stall the target app.
var orderProcessQueue = [];
var orderProcessScheduled = false;
function scheduleOrderListChunk(chunk, url, requestObject) {
    if (typeof chunk !== 'string' || !chunk) return;
    // Resolve the task identity while the native callback still owns it; the
    // deferred block must never touch the ObjC task again.
    var cls = classifyRefreshResponse(requestObject);
    var taskKey = refreshTaskKey(requestObject);
    orderProcessQueue.push({ chunk: chunk, url: url, cls: cls, taskKey: taskKey });
    if (orderProcessScheduled) return;
    orderProcessScheduled = true;
    setTimeout(function () {
        orderProcessScheduled = false;
        var batch = orderProcessQueue; orderProcessQueue = [];
        for (var i = 0; i < batch.length; i++) {
            if (STATE.disposed) break;
            try { processOrderListChunk(batch[i].chunk, batch[i].url, null, { cls: batch[i].cls, taskKey: batch[i].taskKey }); }
            catch (e) { if (CONFIG.verboseLog) sendLog('[ORDER] Loi xu ly chunk: ' + String(e)); }
        }
    }, 0);
}

function isPickedOrderListURL(url) {
    return String(url || '').indexOf('https://gpartner.deliverynow.vn/api/v6/delivery/get-order-list') === 0;
}

function processDeliveryOrderListChunk(chunk, url, requestObject) {
    if (!chunk || typeof chunk !== 'string') return;
    var key = String(url || 'delivery-order-list');
    var tk = refreshTaskKey(requestObject);
    if (tk) key += '#' + tk;
    var bufferEntry = bufferAppend('deliveryOrderListBuffers', key, chunk);
    if (!bufferEntry) {
        sendLogThrottled('delivery-big', '⚠️ [ORDER DATA] Response get-order-list vượt 5 MB; bỏ qua để bảo vệ bộ nhớ.', 10000);
        return;
    }
    if (!bufferLooksComplete(bufferEntry)) { bufferStore('deliveryOrderListBuffers', key, bufferEntry); return; }
    var combined = bufferText(bufferEntry);
    var parsed;
    try { parsed = JSON.parse(combined); }
    catch (e) { bufferStore('deliveryOrderListBuffers', key, bufferEntry); return; }
    memDelete('deliveryOrderListBuffers', key);
    processDeliveryOrderListResponse(combined, parsed);
}

function processDeliveryOrderListResponse(jsonStr, parsedJson) {
    // Deliberately require the feature toggle, successful API code, and a non-empty orders array.
    if (!CONFIG.orderDataUploadEnabled) return false;
    var json = parsedJson;
    if (json === undefined) { try { json = JSON.parse(jsonStr || '{}'); } catch (e) { return false; } }
    if (!json || String(json.code) !== '0' || !json.data || !Array.isArray(json.data.orders) || json.data.orders.length === 0) {
        return false;
    }
    STATE.pendingOrderDataUpload = {
        raw: jsonStr,
        orderCount: json.data.orders.length,
        capturedAt: Date.now()
    };
    drainOrderDataUpload();
    return true;
}

function drainOrderDataUpload() {
    if (STATE.orderDataUploadInFlight || !STATE.pendingOrderDataUpload) return;
    if (!CONFIG.orderDataUploadEnabled) {
        STATE.pendingOrderDataUpload = null;
        return;
    }
    if (isBackgroundOperationBlocked()) { scheduleBackgroundResume(); return; }
    var token = String(CONFIG.orderDataUploadToken || '').trim();
    if (!token) {
        var skippedSnapshot = STATE.pendingOrderDataUpload;
        STATE.pendingOrderDataUpload = null;
        sendEvent('order_data_upload_status', {status:'SKIPPED',uploadId:0,orderCount:skippedSnapshot ? skippedSnapshot.orderCount : 0,reason:'missing_token'});
        var now = Date.now();
        if (now - (STATE.lastMissingUploadTokenLogAt || 0) > 60000) {
            STATE.lastMissingUploadTokenLogAt = now;
            sendLog('⚠️ [ORDER DATA] Chưa có token upload; đã bỏ qua gửi host. Nhập token khớp với receive-orders.php trong Cấu hình.');
        }
        return;
    }
    if (typeof ObjC === 'undefined' || !ObjC.available) {
        var unavailableSnapshot = STATE.pendingOrderDataUpload;
        STATE.pendingOrderDataUpload = null;
        sendEvent('order_data_upload_status', {status:'SKIPPED',uploadId:0,orderCount:unavailableSnapshot ? unavailableSnapshot.orderCount : 0,reason:'objc_unavailable'});
        sendLog('⚠️ [ORDER DATA] Objective-C bridge chưa sẵn sàng; chưa thể gửi dữ liệu lên host.');
        return;
    }

    var snapshot = STATE.pendingOrderDataUpload;
    STATE.pendingOrderDataUpload = null;      // snapshot.raw được giải phóng sau khi request hoàn tất (xem block bên dưới)
    var uploadId = 'upload-' + Date.now() + '-' + Math.floor(Math.random() * 1000000000) + '-' + (++STATE.nextOrderDataUploadId);
    STATE.orderDataUploadInFlight = true;
    sendEvent('order_data_upload_status', {status:'STARTED',uploadId:uploadId,orderCount:snapshot.orderCount});
    try {
        var NSString = ObjC.classes.NSString;
        var NSURL = ObjC.classes.NSURL;
        var NSMutableURLRequest = ObjC.classes.NSMutableURLRequest;
        var url = NSURL.URLWithString_(NSString.stringWithString_(URLS.orderDataUpload));
        var req = NSMutableURLRequest.alloc().initWithURL_(url);
        req.setHTTPMethod_(NSString.stringWithString_('POST'));
        req.setTimeoutInterval_(15.0);
        var body = NSString.stringWithString_(snapshot.raw).dataUsingEncoding_(4);
        req.setHTTPBody_(body);
        req.setValue_forHTTPHeaderField_(NSString.stringWithString_('application/json; charset=utf-8'), NSString.stringWithString_('Content-Type'));
        req.setValue_forHTTPHeaderField_(NSString.stringWithString_(token), NSString.stringWithString_('X-AutoPick-Token'));
        req.setValue_forHTTPHeaderField_(NSString.stringWithString_('no-store'), NSString.stringWithString_('Cache-Control'));
        try { req.setHTTPShouldHandleCookies_(false); } catch (cookieErr) {}

        var block = new ObjC.Block({
            retType: 'void',
            argTypes: ['object', 'object', 'object'],
            implementation: function (data, response, error) {
                var status = 0;
                try { if (response) status = response.statusCode().valueOf(); } catch (statusErr) {}
                try {
                    if (error) {
                        var msg = '';
                        try { msg = new ObjC.Object(error).localizedDescription().toString(); } catch (messageErr) {}
                        sendEvent('order_data_upload_status', {status:'FAILED',uploadId:uploadId,orderCount:snapshot.orderCount,httpStatus:status,reason:String(msg || 'network_error').slice(0,180)});
                        sendLog('[ORDER DATA] Gửi host thất bại' + (msg ? ': ' + msg : '') + '.');
                    } else if (status >= 200 && status < 300) {
                        sendEvent('order_data_upload_status', {status:'SUCCESS',uploadId:uploadId,orderCount:snapshot.orderCount,httpStatus:status});
                        sendLog('✅ [ORDER DATA] Đã gửi response có ' + snapshot.orderCount + ' đơn lên host; dữ liệu cũ đã được thay thế. HTTP ' + status + '.');
                    } else {
                        sendEvent('order_data_upload_status', {status:'FAILED',uploadId:uploadId,orderCount:snapshot.orderCount,httpStatus:status,reason:'http_status'});
                        sendLog('⚠️ [ORDER DATA] Host trả HTTP ' + status + '; dữ liệu chưa được xác nhận đã lưu.');
                    }
                } catch (logErr) {}
                delete STATE.orderDataUploadBlocks[String(uploadId)];
                snapshot.raw = null;
                STATE.orderDataUploadInFlight = false;
                drainOrderDataUpload();
            }
        });
        STATE.orderDataUploadBlocks[String(uploadId)] = block;
        var session = ObjC.classes.NSURLSession.sharedSession();
        var task = session.dataTaskWithRequest_completionHandler_(req, block);
        task.resume();
    } catch (e) {
        delete STATE.orderDataUploadBlocks[String(uploadId)];
        STATE.orderDataUploadInFlight = false;
        sendEvent('order_data_upload_status', {status:'FAILED',uploadId:uploadId,orderCount:snapshot.orderCount,reason:String(e).slice(0,180)});
        sendLog('[ORDER DATA] Không thể tạo request upload: ' + String(e));
        // Keep only the newest response for a single retry on the next valid response,
        // rather than looping repeatedly and loading the app/server.
        STATE.pendingOrderDataUpload = null;
    }
}

function formatPriceVND(value) {
    var n = parseInt(value || 0, 10);
    if (!isFinite(n)) n = 0;
    var sign = n < 0 ? '-' : '';
    var digits = String(Math.abs(n));
    return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + 'đ';
}

function verboseOrderReject(order, dos, reason, key) {
    if (!CONFIG.verboseLog) return;
    var first = Array.isArray(dos) && dos.length ? dos[0] : null;
    var oid = first && first.delivery_order_id ? String(first.delivery_order_id) : 'không rõ';
    var distance = parseInt(order && order.delivery_distance || 0, 10);
    var price = orderShippingFee({delivery_orders:dos});
    var kmText = distance > 0 ? (distance / 1000).toFixed(1) + ' km' : 'không rõ km';
    var msg = '[FILTER] Bỏ qua #' + oid + ' · ' + kmText + ' · ' + (price===null?'Chưa xác định phí giao':formatPriceVND(price)) + ' · ' + reason;
    sendLogThrottled('filter:' + String(key || oid) + ':' + String(reason), msg, 10000);
}


// Smart Cluster v6.6.11 — route-compatible units (single + atomic server groups).
var SMART_CLUSTER_CACHE = { snapshot: '', at: 0, recommendations: [], displayRecommendations: [], units: [], diagnostics: null };
var SMART_CLUSTER_DIAGNOSTICS = null;
var SMART_CLUSTER_UNIT_REASONS={}; // replaced on each analysis; keys are group/single identities
function smartNumber(v) { var n = Number(v); return isFinite(n) ? n : 0; }
function smartEstimatedTimestamp(v) { var n=smartNumber(v); if(n>1000000000000)n=Math.floor(n/1000); return n>=946684800&&n<=4102444800?n:0; }
function smartCoord(info) {
    if (!info || typeof info !== 'object') return null;
    var rawLat = info.latitude !== undefined ? info.latitude : info.lat;
    var rawLon = info.longitude !== undefined ? info.longitude : (info.lng !== undefined ? info.lng : info.lon);
    if (rawLat === null || rawLat === undefined || rawLon === null || rawLon === undefined || rawLat === '' || rawLon === '') return null;
    var lat = Number(rawLat), lon = Number(rawLon);
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return null;
    // Inverted Vietnamese coordinates normally put longitude (>90) in latitude.
    if (Math.abs(lat) > 90 || (Math.abs(lon) <= 90 && Math.abs(lat) > 90)) return null;
    return { lat: lat, lon: lon };
}
function smartDistanceKm(a, b) {
    if (!a || !b) return Infinity;
    var rad = Math.PI / 180, dLat = (b.lat-a.lat)*rad, dLon=(b.lon-a.lon)*rad;
    var x=Math.sin(dLat/2)*Math.sin(dLat/2)+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin(dLon/2)*Math.sin(dLon/2);
    return 6371.0088*2*Math.atan2(Math.sqrt(x),Math.sqrt(Math.max(0,1-x)));
}
function smartBearingDeg(a, b) {
    if (!a || !b) return null;
    var r=Math.PI/180, y=Math.sin((b.lon-a.lon)*r)*Math.cos(b.lat*r);
    var x=Math.cos(a.lat*r)*Math.sin(b.lat*r)-Math.sin(a.lat*r)*Math.cos(b.lat*r)*Math.cos((b.lon-a.lon)*r);
    if (Math.abs(x)<1e-12 && Math.abs(y)<1e-12) return 0;
    return (Math.atan2(y,x)*180/Math.PI+360)%360;
}
// Build 154: transport heading from the first pickup to the final delivery, independent of GPS and ID send order.
var ORDER_DIRECTION_NAMES=['Bắc','Đông Bắc','Đông','Đông Nam','Nam','Tây Nam','Tây','Tây Bắc'];
var ORDER_DIRECTION_ARROWS=['↑','↗','→','↘','↓','↙','←','↖'];
var ORDER_DIRECTION_CACHE=new Map(); // bounded, no timer and no retained order objects
function orderDirection(a,b) {
    if(!a||!b||(a.lat===b.lat&&a.lon===b.lon))return {bearing:null,directionIndex:-1,directionText:'Chưa rõ hướng'};
    var key=a.lat+','+a.lon+'>'+b.lat+','+b.lon,cached=ORDER_DIRECTION_CACHE.get(key);if(cached)return cached;
    var angle=smartBearingDeg(a,b),idx=Math.floor((angle+22.5)/45)%8;
    var result={bearing:Math.round(angle)%360,directionIndex:idx,directionText:ORDER_DIRECTION_ARROWS[idx]+' '+ORDER_DIRECTION_NAMES[idx]+' ('+(Math.round(angle)%360)+'°)'};
    if(ORDER_DIRECTION_CACHE.size>=512)ORDER_DIRECTION_CACHE.delete(ORDER_DIRECTION_CACHE.keys().next().value);
    ORDER_DIRECTION_CACHE.set(key,result);return result;
}
function directionFilterReason(direction,profile) {
    if(!profile||!profile.directionFilterEnabled)return '';
    if(direction.directionIndex<0)return 'Chưa rõ hướng';
    var mask=Number(profile.directionMask)||0;
    return (mask & (1<<direction.directionIndex))?'':'Ngoài hướng đã chọn';
}
function orderRouteDetails(parent) {
    var ds=Array.isArray(parent&&parent.delivery_orders)?parent.delivery_orders:[], byId={}, stops=[], route=parent&&parent.routes;
    for(var i=0;i<ds.length;i++){var d=ds[i]||{};byId[String(d.delivery_order_id)]=d;}
    function stop(d,type,coord){var info=(type==='P'?d.pickup_address_info:d.dropoff_address_info)||{};return {type:type,orderId:d.delivery_order_id||0,coord:coord||smartCoord(info),address:String(info.address||(type==='P'?'Điểm lấy chưa rõ':'Điểm giao chưa rõ')),shop:type==='P'?String(info.contact_name||info.shop_name||info.store_name||info.restaurant_name||info.name||''):''};}
    if(smartValidGroup(parent)&&Array.isArray(route)&&route.length){
        var picked={},dropped={},valid=true;
        for(var j=0;j<route.length;j++){var r=route[j]||{},key=String(r.delivery_order_id),d=byId[key],t=Number(r.route_type);if(!d||(t!==1&&t!==2)||(t===1&&picked[key])||(t===2&&(!picked[key]||dropped[key]))){valid=false;break;}if(t===1)picked[key]=true;else dropped[key]=true;stops.push(stop(d,t===1?'P':'D',smartCoord(r)));}
        if(!valid||Object.keys(picked).length!==ds.length||Object.keys(dropped).length!==ds.length)stops=[];
    }
    if(!stops.length)for(var k=0;k<ds.length;k++){var item=ds[k]||{};stops.push(stop(item,'P',null),stop(item,'D',null));}
    var first=stops[0]||{},last=stops[stops.length-1]||{};
    return {stops:stops,pickup:first,dropoff:last,direction:orderDirection(first.coord,last.coord)};
}
function orderDirectionForParent(parent){return parent&&parent.__smartClusterRecommendation&&parent.__smartClusterRecommendation.direction||orderRouteDetails(parent).direction;}
function clusterRouteStops(c){var byId={};(c.units||[]).forEach(function(u){(u.deliveries||[]).forEach(function(d){byId[String(d.delivery_order_id)]=d;});});return (c.route||[]).map(function(r){var d=byId[String(r.orderId)]||{},info=(r.type==='P'?d.pickup_address_info:d.dropoff_address_info)||{};return {type:r.type,orderId:r.orderId,address:String(info.address||(r.type==='P'?'Điểm lấy chưa rõ':'Điểm giao chưa rõ')),shop:r.type==='P'?String(info.contact_name||info.shop_name||info.store_name||info.restaurant_name||info.name||''):''};});}
function smartAngleDiff(a,b) { var d=Math.abs(Number(a)-Number(b))%360; return Math.min(d,360-d); }
function smartCentroid(points) {
    if (!Array.isArray(points) || !points.length) return null;
    var lat=0,lon=0; for(var i=0;i<points.length;i++){lat+=points[i].lat;lon+=points[i].lon;}
    return {lat:lat/points.length,lon:lon/points.length};
}
function smartPointToSegmentKm(p,a,b) {
    if(!p||!a||!b)return Infinity;
    var lat0=(a.lat+b.lat+p.lat)/3*Math.PI/180, sx=111.320*Math.cos(lat0), sy=110.574;
    var ax=a.lon*sx, ay=a.lat*sy, bx=b.lon*sx, by=b.lat*sy, px=p.lon*sx, py=p.lat*sy;
    var dx=bx-ax,dy=by-ay,den=dx*dx+dy*dy,t=den>0?((px-ax)*dx+(py-ay)*dy)/den:0;
    t=Math.max(0,Math.min(1,t)); var x=ax+t*dx,y=ay+t*dy;
    return Math.sqrt((px-x)*(px-x)+(py-y)*(py-y));
}
function smartOrderCOD(order) {
    var total=0, inner=order&&Array.isArray(order.orders)?order.orders:[];
    for(var i=0;i<inner.length;i++) total+=Math.max(0,parseInt(inner[i]&&inner[i].cod_amount||0,10)||0);
    return total;
}
function smartCODKnown(parent) {
    var rows=parent&&parent.orders;
    return Array.isArray(rows)&&rows.length>0&&rows.every(function(o){var v=o&&o.cod_amount;return (typeof v==='number'||typeof v==='string'&&v.trim()!=='')&&isFinite(Number(v))&&Number(v)>=0&&Math.floor(Number(v))===Number(v);});
}
function smartComposition(units) {
    var singles=0,groups=[];
    units.forEach(function(u){if(u.group)groups.push(u.orderCount);else singles+=u.orderCount;});
    groups.sort(function(a,b){return b-a;});
    var labels=groups.map(function(n){return 'Chùm '+n;});
    if(singles)labels.push(singles+' đơn lẻ');
    return labels.join(' + ');
}
function smartCodMode(profile){var m=Number(profile&&profile.clusterCodMode);return m===1||m===2?m:0;}
function smartRank(a,b,mode){
    // All candidates reaching this comparator have already passed geometric constraints.
    if(mode!==2){var ar=a.codKnown&&a.totalCOD===0?0:(a.zeroCODOrders>0?1:(a.codKnown?2:3)),br=b.codKnown&&b.totalCOD===0?0:(b.zeroCODOrders>0?1:(b.codKnown?2:3));if(ar!==br)return ar-br;}
    return b.orderCount-a.orderCount||a.kmPhatSinh-b.kmPhatSinh||a.detourRatio-b.detourRatio||b.totalPrice-a.totalPrice||b.score-a.score||a.unitKeys.join(',').localeCompare(b.unitKeys.join(','));
}
// Bounded coordinate-only cache for repeated connector evaluations within a scan.
var SMART_CLUSTER_LEGS=new Map();
function smartClusterLeg(a,b){var key=a.lat+','+a.lon+'>'+b.lat+','+b.lon,hit=SMART_CLUSTER_LEGS.get(key);if(hit!==undefined)return hit;var d=smartDistanceKm(a,b),leg={distance:d,heading:d>=0.01?smartBearingDeg(a,b):null};if(SMART_CLUSTER_LEGS.size>=4096)SMART_CLUSTER_LEGS.clear();SMART_CLUSTER_LEGS.set(key,leg);return leg;}
function smartCommonFilter() {
    return filterProfileForMode(CONFIG.activeMode==='cluster'?'cluster':CONFIG.activeMode) || {};
}
function smartValidGroup(parent) {
    return !!(parent && parent.pre_group_code !== null && parent.pre_group_code !== undefined && String(parent.pre_group_code).trim().length>0 && Array.isArray(parent.delivery_orders) && parent.delivery_orders.length>1);
}
function smartMemberHardSafety(parent, delivery) {
    var d=delivery||{}, id=parseInt(d.delivery_order_id||0,10);
    if(!(id>0))return 'ID không hợp lệ';
    if(parseInt(d.driver_id||parent.driver_id||0,10)>0)return 'Đã có tài xế';
    if(parseInt(d.order_status||parent.order_status||0,10)===200)return 'order_status=200';
    if(isPickOrderReserved(id))return 'Đang reservation/UNKNOWN';
    return null;
}
function smartMemberRouteSafety(parent, delivery) {
    var d=delivery||{}, hardReason=smartMemberHardSafety(parent,d);
    if(hardReason)return hardReason;
    var pu=smartCoord(d.pickup_address_info), dr=smartCoord(d.dropoff_address_info);
    if(!pu||!dr)return 'Thiếu/sai tọa độ';
    return null;
}
function smartMemberFilterReason(parent, delivery, common) {
    var d=delivery||{}, reasons=[];
    // Category is intentionally not a dispatch filter for Cluster either.
    var districts=Array.isArray(common.preferredDistricts)?common.preferredDistricts:CONFIG.preferredDistricts;
    var mode=parseInt(common.districtFilterMode!==undefined?common.districtFilterMode:CONFIG.districtFilterMode||0,10);
    if(mode>0&&Array.isArray(districts)&&districts.length){
        var puAddr=d.pickup_address_info&&d.pickup_address_info.address, drAddr=d.dropoff_address_info&&d.dropoff_address_info.address;
        var pm=addressMatchesDistricts(puAddr,districts), dm=addressMatchesDistricts(drAddr,districts),pass=mode===1?pm:(mode===2?dm:(pm||dm));
        if(!pass)reasons.push('Sai quận/huyện');
    }
    return reasons;
}
function smartMemberSafety(parent, delivery, common) {
    return smartMemberRouteSafety(parent,delivery) || smartMemberFilterReason(parent,delivery,common).join(' · ') || null;
}
function smartBuildUnit(parent, parentIndex, group, common) {
    var deliveries=Array.isArray(parent.delivery_orders)?parent.delivery_orders:[];
    if(!deliveries.length)return {error:'Không có delivery_orders'};
    var ids=[], byId={}, pickups=[], drops=[], seen={}, memberFilterReasons=[], shippingTotal=orderShippingFee(parent), revenue=shippingTotal===null?0:shippingTotal, earnings=memberNumber(parent.total_earnings_amount);
    for(var i=0;i<deliveries.length;i++){
        var d=deliveries[i]||{}, id=parseInt(d.delivery_order_id||0,10), idKey=String(id);
        if(!(id>0))return {error:'ID không hợp lệ'};
        if(seen[idKey])return {error:'ID trùng bên trong unit'};
        seen[idKey]=true; ids.push(id); byId[idKey]=d;
        var safety=smartMemberRouteSafety(parent,d); if(safety)return {error:safety,failedId:id};
        var memberReasons=smartMemberFilterReason(parent,d,common);
        for(var mr=0;mr<memberReasons.length;mr++)if(memberFilterReasons.indexOf(memberReasons[mr])<0)memberFilterReasons.push(memberReasons[mr]);
        var pu=smartCoord(d.pickup_address_info), dr=smartCoord(d.dropoff_address_info);
        pickups.push(pu); drops.push(dr);
    }
    var events=[], routeDistanceKm=0, routes=group&&Array.isArray(parent.routes)?parent.routes:null;
    if(routes&&routes.length){
        var picked={},dropped={},badRoute=false;
        for(var r=0;r<routes.length;r++){
            var rt=routes[r]||{}, rid=parseInt(rt.delivery_order_id||0,10), typ=parseInt(rt.route_type||0,10), coord=smartCoord(rt);
            if(!byId[String(rid)]||!coord||(typ!==1&&typ!==2)){badRoute=true;break;}
            if(typ===1){if(picked[String(rid)]){badRoute=true;break;}picked[String(rid)]=true;}
            else {if(!picked[String(rid)]||dropped[String(rid)]){badRoute=true;break;}dropped[String(rid)]=true;}
            var segmentMeters=Math.max(0,smartNumber(rt.distance));
            var routeDelivery=byId[String(rid)]||{};
            var routeETA=smartEstimatedTimestamp(typ===1?routeDelivery.estimated_pickup_time:routeDelivery.estimated_dropoff_time);
            events.push({type:typ===1?'P':'D',orderId:rid,coord:coord,distanceMeters:segmentMeters,unitEventIndex:events.length,estimatedAt:routeETA});
            routeDistanceKm+=segmentMeters/1000.0;
        }
        if(!badRoute){for(var vi=0;vi<ids.length;vi++)if(!picked[String(ids[vi])]||!dropped[String(ids[vi])]){badRoute=true;break;}}
        if(badRoute)return {error:'routes[] thiếu/sai thứ tự pickup-dropoff'};
        // Stop centroids must follow actual route stop coordinates where available.
        var routeP=[],routeD=[];for(var ep=0;ep<events.length;ep++)(events[ep].type==='P'?routeP:routeD).push(events[ep].coord);
        if(routeP.length)pickups=routeP;if(routeD.length)drops=routeD;
    } else {
        for(var j=0;j<deliveries.length;j++){
            var dd=deliveries[j], pp=smartCoord(dd.pickup_address_info), qq=smartCoord(dd.dropoff_address_info);
            events.push({type:'P',orderId:ids[j],coord:pp,distanceMeters:0,unitEventIndex:events.length,estimatedAt:smartEstimatedTimestamp(dd.estimated_pickup_time)});
            events.push({type:'D',orderId:ids[j],coord:qq,distanceMeters:Math.max(0,smartNumber(dd.delivery_distance||parent.delivery_distance)),unitEventIndex:events.length,estimatedAt:smartEstimatedTimestamp(dd.estimated_dropoff_time)});
        }
    }
    var pickupCenter=smartCentroid(pickups),dropCenter=smartCentroid(drops);
    var bearing=smartBearingDeg(pickupCenter,dropCenter);
    var distanceMeters=routeDistanceKm>0?routeDistanceKm*1000:Math.max(0,smartNumber(parent.delivery_distance));
    if(!(distanceMeters>0)){
        for(var z=0;z<deliveries.length;z++)distanceMeters+=Math.max(0,smartNumber(deliveries[z].delivery_distance));
    }
    if(!(distanceMeters>0))distanceMeters=smartDistanceKm(pickupCenter,dropCenter)*1000;
    // Normalize GPS connector legs to the road-distance scale supplied by Foody.
    // Internal measured segments stay exact; cross-unit legs use this derived factor.
    var geoPathKm=0;
    for(var gp=1;gp<events.length;gp++)geoPathKm+=smartDistanceKm(events[gp-1].coord,events[gp].coord);
    var roadFactor=geoPathKm>0?Math.max(1,Math.min(3,(distanceMeters/1000.0)/geoPathKm)):1;
    // Unknown fee units remain visible but cannot pass the automatic price filter.
    return {key:group?'group:'+String(parent.pre_group_code):'single:'+String(ids[0]),group:!!group,
        groupCode:group?String(parent.pre_group_code):null,parent:parent,parentIndex:parentIndex,deliveries:deliveries.slice(),
        orderIds:ids.slice(),orderCount:ids.length,revenue:revenue,shippingKnown:shippingTotal!==null,totalEarnings:earnings,cod:smartOrderCOD(parent),codKnown:smartCODKnown(parent),
        pickup:pickupCenter,dropoff:dropCenter,bearing:bearing,distanceKm:distanceMeters/1000.0,roadFactor:roadFactor,
        events:events,routeDistanceKm:routeDistanceKm,routeSource:routes&&routes.length?'server_routes':'delivery_distance',
        memberFilterPassed:memberFilterReasons.length===0,memberFilterReasons:memberFilterReasons};
}
function smartExtractUnits(orders) {
    var out=[], common=smartCommonFilter(), groupMembers={}, usedIds={}, usedGroups={}, diag={inputOrders:Array.isArray(orders)?orders.length:0,units:0,excluded:{}};
    if(!Array.isArray(orders)){SMART_CLUSTER_DIAGNOSTICS=diag;return out;}
    // Reserve every ID represented by a server group before considering singleton rows.
    for(var g=0;g<orders.length;g++){
        var gp=orders[g];if(!gp||gp.pre_group_code===null||gp.pre_group_code===undefined||String(gp.pre_group_code).trim()==='')continue;
        var gds=Array.isArray(gp.delivery_orders)?gp.delivery_orders:[];
        for(var gm=0;gm<gds.length;gm++){var gid=parseInt(gds[gm]&&gds[gm].delivery_order_id||0,10);if(gid>0)groupMembers[String(gid)]=true;}
    }
    for(var gi=0;gi<orders.length;gi++){
        var parent=orders[gi];if(!smartValidGroup(parent))continue;
        var code=String(parent.pre_group_code), groupDuplicate=false, ids=parent.delivery_orders||[];
        if(usedGroups[code]){diag.excluded['Trùng mã chùm']=(diag.excluded['Trùng mã chùm']||0)+1;continue;}
        for(var gd=0;gd<ids.length;gd++){var gId=parseInt(ids[gd]&&ids[gd].delivery_order_id||0,10);if(!(gId>0)||usedIds[String(gId)]){groupDuplicate=true;break;}}
        if(groupDuplicate){diag.excluded['ID thuộc nhiều unit']=(diag.excluded['ID thuộc nhiều unit']||0)+1;continue;}
        usedGroups[code]=true;
        var groupUnit=smartBuildUnit(parent,gi,true,common);
        if(groupUnit.error){diag.excluded[groupUnit.error]=(diag.excluded[groupUnit.error]||0)+1;(diag.unitReasons||(diag.unitReasons={}))['group:'+code]=groupUnit.error;continue;}
        for(var gu=0;gu<groupUnit.orderIds.length;gu++)usedIds[String(groupUnit.orderIds[gu])]=true;
        out.push(groupUnit);
    }
    for(var si=0;si<orders.length;si++){
        var p=orders[si],ds=p&&p.delivery_orders;
        if(!Array.isArray(ds)||ds.length!==1||p.pre_group_code!==null&&p.pre_group_code!==undefined&&String(p.pre_group_code).trim()!=='')continue;
        var sid=parseInt(ds[0]&&ds[0].delivery_order_id||0,10), sk=String(sid);
        if(!(sid>0)){diag.excluded['ID không hợp lệ']=(diag.excluded['ID không hợp lệ']||0)+1;continue;}
        if(groupMembers[sk]){diag.excluded['Đơn lẻ trùng thành viên chùm']=(diag.excluded['Đơn lẻ trùng thành viên chùm']||0)+1;continue;}
        if(usedIds[sk]){diag.excluded['ID trùng']=(diag.excluded['ID trùng']||0)+1;continue;}
        var unit=smartBuildUnit(p,si,false,common);
        if(unit.error){diag.excluded[unit.error]=(diag.excluded[unit.error]||0)+1;(diag.unitReasons||(diag.unitReasons={}))['single:'+sid]=unit.error;continue;}
        usedIds[sk]=true;out.push(unit);
    }
    diag.units=out.length;SMART_CLUSTER_DIAGNOSTICS=diag;return out;
}
// Kept as a compatibility name for existing diagnostics/tests; now returns atomic units.
function smartExtractSingles(orders) { return smartExtractUnits(orders); }
function smartOptimizeRoute(units, width, maxTurn) {
    if(!Array.isArray(units)||!units.length)return null;
    var beamWidth=Math.max(1,Math.min(128,parseInt(width||16,10))),total=0;
    for(var u=0;u<units.length;u++)total+=units[u].events.length;
    if(!total)return null;
    var positions=[],offsets=[],pointCount=0,legMatrix=[];
    for(var p=0;p<units.length;p++){positions.push(0);offsets.push(pointCount);pointCount+=units[p].events.length;}
    var beam=[{positions:positions,pos:null,distance:0,sequence:[],lastUnit:-1,lastEvent:-1,heading:null,pointIndex:-1}];
    for(var step=0;step<total;step++){
        var next=[];
        for(var s=0;s<beam.length;s++){
            var state=beam[s];
            for(var ui=0;ui<units.length;ui++){
                var posIndex=state.positions[ui],unit=units[ui];if(posIndex>=unit.events.length)continue;
                var ev=unit.events[posIndex],leg=0,heading=state.heading,pointIndex=offsets[ui]+posIndex,connector=null;
                if(state.pos){
                    var matrixKey=state.pointIndex*pointCount+pointIndex;
                    connector=legMatrix[matrixKey];if(!connector)connector=legMatrix[matrixKey]=smartClusterLeg(state.pos,ev.coord);
                    if(maxTurn!==undefined&&connector.heading!==null){
                        if(heading!==null&&smartAngleDiff(heading,connector.heading)>maxTurn)continue;
                        heading=connector.heading;
                    }
                }
                if(state.pos){
                    if(state.lastUnit===ui&&state.lastEvent===posIndex-1&&ev.distanceMeters>0)leg=ev.distanceMeters/1000.0;
                    else {
                        var prevUnit=state.lastUnit>=0?units[state.lastUnit]:unit;
                        var connectorFactor=(Math.max(1,smartNumber(prevUnit.roadFactor)||1)+Math.max(1,smartNumber(unit.roadFactor)||1))/2;
                        leg=connector.distance*connectorFactor;
                    }
                } else if(posIndex===0&&ev.distanceMeters>0&&unit.routeSource==='server_routes') {
                    // The first server route segment is the server's measured approach to its first stop.
                    leg=ev.distanceMeters/1000.0;
                }
                var newPositions=state.positions.slice();newPositions[ui]++;
                var seq=state.sequence.slice();seq.push({type:ev.type,orderId:ev.orderId,unitKey:unit.key,coord:ev.coord});
                next.push({positions:newPositions,pos:ev.coord,distance:state.distance+leg,sequence:seq,lastUnit:ui,lastEvent:posIndex,heading:heading,pointIndex:pointIndex});
            }
        }
        next.sort(function(a,b){return a.distance-b.distance;});
        var unique=[],seen={};
        for(var n=0;n<next.length&&unique.length<beamWidth;n++){
            var k=next[n].positions.join(',')+'|'+next[n].lastUnit+'|'+(next[n].heading===null?'':next[n].heading.toFixed(1));
            if(seen[k])continue;seen[k]=true;unique.push(next[n]);
        }
        beam=unique;if(!beam.length)return null;
    }
    return beam.length?beam[0]:null;
}
function smartPairCompatible(a,b,limits,reasonCounts) {
    if(smartAngleDiff(a.bearing,b.bearing)>limits.maxAngle){reasonCounts['lệch hướng']++;return false;}
    var gap=smartDistanceKm(a.pickup,b.pickup),lateral=Math.min(smartPointToSegmentKm(b.pickup,a.pickup,a.dropoff),smartPointToSegmentKm(a.pickup,b.pickup,b.dropoff));
    if(gap>limits.maxPickupGapKm&&lateral>limits.maxLateralKm){reasonCounts['vượt khoảng lấy']++;return false;}
    return true;
}
function smartRouteTurnCheck(route,maxTurn) {
    var prev=null;
    for(var i=1;i<route.sequence.length;i++){
        var a=route.sequence[i-1].coord,b=route.sequence[i].coord;
        if(smartDistanceKm(a,b)<0.01)continue;
        var heading=smartBearingDeg(a,b);
        if(prev!==null&&smartAngleDiff(prev,heading)>maxTurn)return false;
        prev=heading;
    }
    return true;
}
function smartEvaluateCombination(units,limits,counters) {
    var idMap={},totalOrders=0,totalPrice=0,totalEarnings=0,earningsKnown=true,shippingKnown=true,totalCOD=0,sumSeparate=0,longest=0,allBearings=[],etaPickupCount=0,etaDropoffCount=0,etaEarliestAt=0,etaLatestAt=0,codKnown=true,zeroCODOrders=0;
    for(var i=0;i<units.length;i++){
        var unit=units[i];totalOrders+=unit.orderCount;totalPrice+=unit.revenue;if(unit.shippingKnown===false)shippingKnown=false;if(memberNumber(unit.totalEarnings)===null)earningsKnown=false;else totalEarnings+=unit.totalEarnings;totalCOD+=unit.cod;sumSeparate+=unit.distanceKm;
        if(unit.codKnown!==true)codKnown=false;else if(unit.cod===0)zeroCODOrders+=unit.orderCount;
        if(unit.distanceKm>longest)longest=unit.distanceKm;
        allBearings.push(unit.bearing);
        for(var ei=0;ei<(unit.events||[]).length;ei++){var etaEvent=unit.events[ei]||{},etaAt=smartEstimatedTimestamp(etaEvent.estimatedAt);
            if(etaAt>0){if(etaEvent.type==='P')etaPickupCount++;else if(etaEvent.type==='D')etaDropoffCount++;
                etaEarliestAt=etaEarliestAt?Math.min(etaEarliestAt,etaAt):etaAt;etaLatestAt=Math.max(etaLatestAt,etaAt);}}
        for(var j=0;j<unit.orderIds.length;j++){
            var id=String(unit.orderIds[j]);if(idMap[id]){counters['ID trùng']++;return {ok:false,reason:'ID trùng'};}idMap[id]=true;
        }
    }
    if(totalOrders>limits.maxOrders){counters['vượt MAX_ORDERS']++;return {ok:false,reason:'vượt MAX_ORDERS'};}
    for(var b=0;b<allBearings.length;b++)for(var bb=b+1;bb<allBearings.length;bb++)if(smartAngleDiff(allBearings[b],allBearings[bb])>limits.maxAngle){counters['lệch hướng']++;return {ok:false,reason:'lệch hướng'};}
    var route=smartOptimizeRoute(units,limits.beamWidth,limits.maxTurn);if(!route){counters['quay đầu']=(counters['quay đầu']||0)+1;return {ok:false,reason:'quay đầu'};}if(!(route.distance>0)){counters['không tối ưu được tuyến']++;return {ok:false,reason:'không tối ưu được tuyến'};}
    if(!smartRouteTurnCheck(route,limits.maxTurn)){counters['quay đầu']++;return {ok:false,reason:'quay đầu'};}
    if(!(longest>0)){counters['thiếu quãng đơn dài nhất']++;return {ok:false,reason:'thiếu quãng đơn dài nhất'};}
    var combinedDistance=Math.max(route.distance,longest);
    var ratio=combinedDistance/longest;if(ratio>limits.maxDetour){counters['detour quá lớn']++;return {ok:false,reason:'detour quá lớn'};}
    var extra=combinedDistance-longest,saved=sumSeparate-combinedDistance;
    if(limits.maxExtraKm!==undefined&&extra>limits.maxExtraKm){counters['phát sinh quá lớn']=(counters['phát sinh quá lớn']||0)+1;return {ok:false,reason:'phát sinh quá lớn'};}
    var common=limits.filter,filterReason='',memberFilterDetails=[],allFilterReasons=[];
    if(smartCodMode(common)===1&&(!codKnown||totalCOD!==0))allFilterReasons.push('Chỉ ghép COD 0đ đã xác nhận');
    for(var mf=0;mf<units.length;mf++)if(units[mf].memberFilterPassed===false){
        var details=Array.isArray(units[mf].memberFilterReasons)?units[mf].memberFilterReasons:[];
        for(var md=0;md<details.length;md++)if(memberFilterDetails.indexOf(details[md])<0)memberFilterDetails.push(details[md]);
    }
    if(memberFilterDetails.length){
        allFilterReasons=allFilterReasons.concat(memberFilterDetails);
        if(counters['không đạt danh mục/quận']!==undefined)counters['không đạt danh mục/quận']++;
    }
    if(!shippingKnown)allFilterReasons.push('Chưa xác định phí giao');
    if(shippingKnown&&(totalPrice<limits.minPrice||(limits.maxPrice>0&&totalPrice>limits.maxPrice))){
        allFilterReasons.push('không đạt giá tổng');if(counters['không đạt giá tổng']!==undefined)counters['không đạt giá tổng']++;
    }
    if(totalCOD<limits.minCOD||(limits.maxCOD>0&&totalCOD>limits.maxCOD)){
        allFilterReasons.push('không đạt COD tổng');if(counters['không đạt COD tổng']!==undefined)counters['không đạt COD tổng']++;
    }
    if(combinedDistance*1000<limits.minDistance||(limits.maxDistance>0&&combinedDistance*1000>limits.maxDistance)){
        allFilterReasons.push('không đạt km tuyến tổng');if(counters['không đạt km tuyến tổng']!==undefined)counters['không đạt km tuyến tổng']++;
    }
    var direction=orderDirection(route.sequence[0].coord,route.sequence[route.sequence.length-1].coord);
    var directionReason=directionFilterReason(direction,common);if(directionReason)allFilterReasons.push(directionReason);
    filterReason=allFilterReasons.join(' · ');
    var filterPassed=!filterReason;
    var cost=limits.costPerKm,scoreDistance=Math.max(0.05,combinedDistance),net=cost>0?totalPrice-scoreDistance*cost:null;
    var score=cost>0?(net/scoreDistance):(totalPrice/scoreDistance);
    return {ok:filterPassed,geometry:true,filterPassed:filterPassed,filterReason:filterReason,
        totalPrice:shippingKnown?Math.round(totalPrice):null,totalShippingFee:shippingKnown?Math.round(totalPrice):null,totalEarnings:earningsKnown?Math.round(totalEarnings):null,totalCOD:Math.round(totalCOD),
        orderCount:totalOrders,unitCount:units.length,codKnown:codKnown,zeroCODOrders:zeroCODOrders,composition:smartComposition(units),
        estimatedDurationMinutes:Math.ceil(combinedDistance/25*60+totalOrders*5),routeDistanceKm:Number(combinedDistance.toFixed(3)),
        longestUnitDistanceKm:Number(longest.toFixed(3)),kmPhatSinh:Number(extra.toFixed(3)),
        kmTietKiem:Number(saved.toFixed(3)),detourRatio:Number(ratio.toFixed(3)),
        estimatedNetProfit:net===null?null:Math.round(net),score:Number(score.toFixed(2)),bearing:allBearings.length?allBearings[0]:null,direction:direction,
        scoreBasis:cost>0?'estimated_net_profit_per_km':'gross_revenue_per_km_cost_not_configured',
        etaPickupCount:etaPickupCount,etaDropoffCount:etaDropoffCount,etaSignalCount:etaPickupCount+etaDropoffCount,
        etaCoveragePercent:Math.round((etaPickupCount+etaDropoffCount)/Math.max(1,totalOrders*2)*100),
        etaEarliestAt:etaEarliestAt,etaLatestAt:etaLatestAt,etaSource:(etaPickupCount+etaDropoffCount)>0?'foody_estimated_times':'unavailable',
        route:route.sequence,unitKeys:units.map(function(x){return x.key;}),
        orderIds:Object.keys(idMap).map(function(x){return parseInt(x,10);}).sort(function(a,b){return a-b;}),
        units:units.slice()};
}
function buildSmartOrderRecommendations(orders, extractedUnits) {
    var computeStartedAt=Date.now();
    SMART_CLUSTER_LEGS.clear();
    var units=Array.isArray(extractedUnits)?extractedUnits.slice():smartExtractUnits(orders),minUnits=Math.max(2,parseInt(CONFIG.smartClusterMinOrders||2,10));
    var limits={maxAngle:Math.max(1,Math.min(180,smartNumber(CONFIG.smartClusterMaxAngleDeg||45))),
        maxPickupGapKm:Math.max(.1,Math.min(50,smartNumber(CONFIG.smartClusterMaxPickupGapMeters||3500)/1000)),
        maxLateralKm:Math.max(.05,Math.min(20,smartNumber(CONFIG.smartClusterMaxRouteLateralMeters||1000)/1000)),
        maxTurn:Math.max(1,Math.min(180,smartNumber(CONFIG.smartClusterMaxUTurnDeg||100))),
        maxDetour:Math.max(1.01,Math.min(4,smartNumber(CONFIG.smartClusterMaxDetourRatio||1.35))),
        maxOrders:Math.max(2,Math.min(50,parseInt(CONFIG.smartClusterMaxOrders||5,10))),
        candidateCap:Math.max(2,Math.min(100,parseInt(CONFIG.smartClusterCandidateCap||24,10))),
        beamWidth:Math.max(2,Math.min(128,parseInt(CONFIG.smartClusterBeamWidth||16,10))),
        maxExtraKm:2,costPerKm:Math.max(0,smartNumber(CONFIG.smartClusterCostPerKm)),filter:smartCommonFilter()};
    limits.minPrice=Math.max(0,parseInt(limits.filter.minPrice||0,10)||0);
    limits.maxPrice=Math.max(0,parseInt(limits.filter.maxPrice||0,10)||0);
    limits.minCOD=Math.max(0,parseInt(limits.filter.minCOD||0,10)||0);
    limits.maxCOD=Math.max(0,parseInt(limits.filter.maxCOD||0,10)||0);
    limits.minDistance=Math.max(0,parseInt(limits.filter.minDistance||0,10)||0);
    limits.maxDistance=Math.max(0,parseInt(limits.filter.maxDistance||0,10)||0);
    var codMode=smartCodMode(limits.filter);
    units.sort(function(a,b){var az=a.codKnown&&a.cod===0,bz=b.codKnown&&b.cod===0;var av=a.revenue/Math.max(.05,a.distanceKm),bv=b.revenue/Math.max(.05,b.distanceKm);return (codMode!==2?Number(bz)-Number(az):0)||bv-av||b.revenue-a.revenue||b.orderCount-a.orderCount||a.key.localeCompare(b.key);});
    var unitReasons=Object.assign({},SMART_CLUSTER_DIAGNOSTICS&&SMART_CLUSTER_DIAGNOSTICS.unitReasons||{}),unitEvaluations={};
    for(var cut=limits.candidateCap;cut<units.length;cut++)unitReasons[units[cut].key]='Ngoài giới hạn ứng viên Cluster';
    units=units.slice(0,limits.candidateCap);
    function recordEvaluation(unit,reason,passed){var e=unitEvaluations[unit.key]||(unitEvaluations[unit.key]={reasons:{},passed:false});if(passed)e.passed=true;else if(reason)e.reasons[reason]=true;}
    var graph=[],pairCounts={checked:0,compatible:0,reasons:{'lệch hướng':0,'vượt khoảng lấy':0}};
    for(var i=0;i<units.length;i++){graph[i]=[];for(var j=i+1;j<units.length;j++){
        pairCounts.checked++;var angleRejected=pairCounts.reasons['lệch hướng'];if(smartPairCompatible(units[i],units[j],limits,pairCounts.reasons)){graph[i].push(j);pairCounts.compatible++;}else{var pairReason=pairCounts.reasons['lệch hướng']>angleRejected?'lệch hướng':'vượt khoảng lấy';recordEvaluation(units[i],pairReason,false);recordEvaluation(units[j],pairReason,false);}
    }}
    var counters={'lệch hướng':pairCounts.reasons['lệch hướng'],'vượt khoảng lấy':pairCounts.reasons['vượt khoảng lấy'],
        'quay đầu':0,'detour quá lớn':0,'phát sinh quá lớn':0,'vượt MAX_ORDERS':0,'ID trùng':0,'không tối ưu được tuyến':0,
        'không đạt giá tổng':0,'không đạt COD tổng':0,'không đạt km tuyến tổng':0,'không đạt danh mục/quận':0,'thiếu quãng đơn dài nhất':0};
    var feasible=0,filtered=0,candidates=[],displayCandidates=[],beam=[];
    for(var a=0;a<units.length;a++)for(var pi=0;pi<graph[a].length;pi++){
        var b=graph[a][pi],combo=[a,b],evalPair=smartEvaluateCombination([units[a],units[b]],limits,counters);
        recordEvaluation(units[a],evalPair.reason||evalPair.filterReason||'chưa đủ số đơn tối thiểu',evalPair.geometry&&evalPair.filterPassed&&evalPair.orderCount>=minUnits);recordEvaluation(units[b],evalPair.reason||evalPair.filterReason||'chưa đủ số đơn tối thiểu',evalPair.geometry&&evalPair.filterPassed&&evalPair.orderCount>=minUnits);
        if(evalPair.geometry){feasible++;displayCandidates.push(evalPair);if(evalPair.filterPassed && evalPair.orderCount>=minUnits){filtered++;candidates.push(evalPair);}}
        beam.push({indices:combo,eval:evalPair,searchScore:(units[a].revenue+units[b].revenue)/Math.max(.05,units[a].distanceKm,units[b].distanceKm)});
    }
    function compareBeam(x,y){var a=x.eval,b=y.eval;if(a.geometry&&b.geometry)return smartRank(a,b,codMode);if(!!a.geometry!==!!b.geometry)return Number(!!b.geometry)-Number(!!a.geometry);return (y.searchScore||0)-(x.searchScore||0);}
    beam.sort(compareBeam);
    beam=beam.slice(0,limits.beamWidth);
    var maxDepth=Math.min(limits.maxOrders,units.length);
    for(var depth=3;depth<=maxDepth&&beam.length;depth++){
        var nextBeam=[],seenCombos={},plans=[];
        for(var bi=0;bi<beam.length;bi++){
            var base=beam[bi].indices;
            for(var ni=0;ni<units.length;ni++){
                if(base.indexOf(ni)>=0)continue;
                var compatible=true;for(var ci=0;ci<base.length;ci++)if(graph[Math.min(base[ci],ni)].indexOf(Math.max(base[ci],ni))<0){compatible=false;break;}
                if(!compatible)continue;
                var indexes=base.concat([ni]).sort(function(a,b){return a-b;}),orderTotal=0;for(var oi=0;oi<indexes.length;oi++)orderTotal+=units[indexes[oi]].orderCount;
                if(orderTotal>limits.maxOrders){counters['vượt MAX_ORDERS']++;continue;}
                var key=indexes.join(',');if(seenCombos[key])continue;seenCombos[key]=true;
                var subset=[];for(var si=0;si<indexes.length;si++)subset.push(units[indexes[si]]);
                var expandedRevenue=0,expandedLongest=0,zeroOrders=0,known=true,expandedCOD=0;
                for(var ex=0;ex<subset.length;ex++){var u=subset[ex];expandedRevenue+=u.revenue;expandedLongest=Math.max(expandedLongest,u.distanceKm);expandedCOD+=u.cod;if(!u.codKnown)known=false;else if(u.cod===0)zeroOrders+=u.orderCount;}
                var baseExtra=beam[bi].eval.geometry?beam[bi].eval.kmPhatSinh:Infinity;
                plans.push({indices:indexes,subset:subset,count:orderTotal,codTier:known&&expandedCOD===0?0:(zeroOrders>0?1:(known?2:3)),baseExtra:baseExtra,searchScore:expandedRevenue/Math.max(.05,expandedLongest)});
            }
        }
        plans.sort(function(a,b){return (codMode!==2?a.codTier-b.codTier:0)||b.count-a.count||a.baseExtra-b.baseExtra||b.searchScore-a.searchScore;});
        // Two beam widths of full route evaluations per depth; heuristic, not exhaustive.
        var planBudget=Math.min(plans.length,limits.beamWidth*2);
        for(var pi2=0;pi2<planBudget;pi2++){
            var plan=plans[pi2],subset=plan.subset,ev=smartEvaluateCombination(subset,limits,counters);
            for(var er=0;er<subset.length;er++)recordEvaluation(subset[er],ev.reason||ev.filterReason||'chưa đủ số đơn tối thiểu',ev.geometry&&ev.filterPassed&&ev.orderCount>=minUnits);
            if(ev.geometry){feasible++;displayCandidates.push(ev);if(ev.filterPassed && ev.orderCount>=minUnits){filtered++;candidates.push(ev);}}
            nextBeam.push({indices:plan.indices,eval:ev,searchScore:plan.searchScore});
        }
        nextBeam.sort(compareBeam);
        beam=nextBeam.slice(0,limits.beamWidth);
    }
    var sortCandidates=function(list){list.sort(function(a,b){return smartRank(a,b,codMode);});};
    var selectNonOverlapping=function(list){var out=[],used={};for(var r=0;r<list.length&&out.length<5;r++){
        var c=list[r],conflict=false;for(var q=0;q<c.orderIds.length;q++)if(used[String(c.orderIds[q])]){conflict=true;break;}
        if(conflict)continue;out.push(c);for(var u=0;u<c.orderIds.length;u++)used[String(c.orderIds[u])]=true;
    }return out;};
    sortCandidates(candidates);sortCandidates(displayCandidates);
    displayCandidates.sort(function(a,b){return Number(b.filterPassed&&b.orderCount>=minUnits)-Number(a.filterPassed&&a.orderCount>=minUnits);});
    var autoOut=selectNonOverlapping(candidates),displayOut=selectNonOverlapping(displayCandidates);
    var etaSignalCount=0;for(var eu=0;eu<units.length;eu++)for(var ee=0;ee<(units[eu].events||[]).length;ee++)if(smartEstimatedTimestamp(units[eu].events[ee].estimatedAt)>0)etaSignalCount++;
    SMART_CLUSTER_DIAGNOSTICS={unitCount:units.length,pairCount:pairCounts.checked,compatiblePairCount:pairCounts.compatible,
        feasibleCombinationCount:feasible,filteredCombinationCount:filtered,displayCombinationCount:displayOut.length,reasons:counters,limits:limits,minOrders:minUnits,
        computeMs:Math.max(0,Date.now()-computeStartedAt),etaSignalCount:etaSignalCount,etaSource:etaSignalCount>0?'foody_estimated_times':'unavailable'};
    for(var ur=0;ur<units.length;ur++){var u=units[ur],e=unitEvaluations[u.key];if(!e)unitReasons[u.key]='Chưa đủ ứng viên để ghép';else if(!e.passed&&Object.keys(e.reasons).length)unitReasons[u.key]='Các tổ hợp đã xét: '+Object.keys(e.reasons).slice(0,4).join(' · ');else unitReasons[u.key]='Không nằm trong nhóm đề xuất ưu tiên hiện tại';}
    SMART_CLUSTER_UNIT_REASONS=unitReasons;
    SMART_CLUSTER_CACHE.units=units;SMART_CLUSTER_CACHE.displayRecommendations=displayOut;
    return autoOut;
}
function smartRawSnapshotSignature(orders) {
    if(!Array.isArray(orders))return '[]';
    return JSON.stringify(orders.map(function(p){
        p=p||{};
        var deliveries=Array.isArray(p.delivery_orders)?p.delivery_orders:[];
        return {group:p.pre_group_code||'',driver:p.driver_id||0,status:p.order_status||0,price:p.total_earnings_amount||0,
            distance:p.delivery_distance||0,cod:Array.isArray(p.orders)?p.orders.map(function(o){return o?[o.cod_amount,o.receiver_payment_amount]:null;}):[],
            deliveries:deliveries.map(function(d){d=d||{};var pu=d.pickup_address_info||{},dr=d.dropoff_address_info||{};
                return [d.delivery_order_id||0,d.driver_id||0,d.order_status||0,d.ref_order_category||0,d.shipping_fee||0,d.delivery_distance||0,d.estimated_pickup_time,d.estimated_dropoff_time,isPickOrderReserved(d.delivery_order_id),
                    pu.latitude,pu.longitude,pu.lat,pu.lng,pu.lon,pu.address||'',pu.contact_name||pu.shop_name||pu.store_name||pu.restaurant_name||pu.name||'',dr.latitude,dr.longitude,dr.lat,dr.lng,dr.lon,dr.address||''];}),
            routes:Array.isArray(p.routes)?p.routes.map(function(r){r=r||{};return [r.route_type||0,r.delivery_order_id||0,r.latitude,r.longitude,r.lat,r.lng,r.lon,r.distance||0];}):[]};
    }));
}
function smartSnapshotKey(orders,units) {
    var parts=[];
    for(var i=0;i<units.length;i++){var u=units[i];parts.push([u.key,u.revenue,u.shippingKnown,u.totalEarnings,u.cod,u.distanceKm,u.bearing.toFixed(2),u.orderIds.join(','),u.roadFactor.toFixed(3)+':'+u.events.map(function(e){return e.type+':'+e.orderId+':'+e.coord.lat.toFixed(5)+':'+e.coord.lon.toFixed(5)+':'+Number(e.distanceMeters||0).toFixed(1)+':'+Number(e.estimatedAt||0);}).join(';')].join(':'));}
    // Include relevant fields of excluded units too; otherwise a changed bad-GPS/status row could leave stale diagnostics cached.
    return parts.join('|')+'#raw:'+smartRawSnapshotSignature(orders)+'#config:'+JSON.stringify([CONFIG.activeMode,CONFIG.smartClusterMaxAngleDeg,CONFIG.smartClusterMaxPickupGapMeters,CONFIG.smartClusterMaxRouteLateralMeters,CONFIG.smartClusterMaxUTurnDeg,CONFIG.smartClusterMaxDetourRatio,CONFIG.smartClusterMaxOrders,CONFIG.smartClusterMinOrders,CONFIG.smartClusterCandidateCap,CONFIG.smartClusterBeamWidth,CONFIG.smartClusterCostPerKm,smartCommonFilter()]);
}
function runSmartClusterAnalysis(orders,forceRefresh) {
    if((CONFIG.activeMode!=='cluster'&&!forceRefresh)||!Array.isArray(orders))return [];
    var units=smartExtractUnits(orders),snapshot=smartSnapshotKey(orders,units),now=Date.now();
    if(!forceRefresh&&snapshot===SMART_CLUSTER_CACHE.snapshot)return SMART_CLUSTER_CACHE.recommendations||[];
    SMART_CLUSTER_CACHE.snapshot=snapshot;SMART_CLUSTER_CACHE.at=now;SMART_CLUSTER_CACHE.units=units;
    var recs=buildSmartOrderRecommendations(orders,units);SMART_CLUSTER_CACHE.recommendations=recs;
    var displayRecs=SMART_CLUSTER_CACHE.displayRecommendations||recs;
    var d=SMART_CLUSTER_DIAGNOSTICS||{};
    var reasons=d.reasons||{},reasonSummary=[];
    for(var rk in reasons)if(reasons[rk]>0)reasonSummary.push(reasons[rk]+' '+rk);
    var best=recs.length?recs[0]:null;
    logEvent('INFO','SMART_CLUSTER.DIAGNOSTIC','Quét '+(d.unitCount||0)+' unit → '+(d.compatiblePairCount||0)+' cặp tương thích → '+(d.feasibleCombinationCount||0)+' tổ hợp thuận đường → '+(d.filteredCombinationCount||0)+' đạt bộ lọc tổng'+(best?' → chọn: '+best.totalPrice+'đ, '+best.routeDistanceKm+' km, '+best.orderCount+' đơn':'') ,{
        unit_count:d.unitCount||0,pair_count:d.pairCount||0,compatible_pair_count:d.compatiblePairCount||0,
        feasible_combination_count:d.feasibleCombinationCount||0,filtered_combination_count:d.filteredCombinationCount||0,compute_ms:d.computeMs||0,eta_signal_count:d.etaSignalCount||0,eta_source:d.etaSource||'unavailable',
        selected:best?{price:best.totalPrice,route_km:best.routeDistanceKm,order_count:best.orderCount,km_phat_sinh:best.kmPhatSinh}:null,
        rejection_reasons:reasons,summary:reasonSummary.join(', '),manual_recompute:!!forceRefresh});
    if(!displayRecs.length)sendLogThrottled('smart-cluster-empty','[SMART CLUSTER] Không tìm được tổ hợp cùng hướng/thuận đường hợp lệ'+(reasonSummary.length?': '+reasonSummary.join(', '):'.'),30000);
    else for(var r=0;r<displayRecs.length;r++)logEvent('INFO','SMART_CLUSTER.RECOMMENDATION','Đề xuất Cluster cùng hướng, thuận đường',{
        unit_keys:displayRecs[r].unitKeys,order_ids:displayRecs[r].orderIds,order_count:displayRecs[r].orderCount,total_price_vnd:displayRecs[r].totalPrice,
        total_cod_vnd:displayRecs[r].totalCOD,route_distance_km:displayRecs[r].routeDistanceKm,km_phat_sinh:displayRecs[r].kmPhatSinh,
        km_tiet_kiem:displayRecs[r].kmTietKiem,detour_ratio:displayRecs[r].detourRatio,score:displayRecs[r].score,
        filter_passed:!!displayRecs[r].filterPassed,filter_reason:displayRecs[r].filterReason||''});
    var presentationRecs=displayRecs.map(function(c){return {
        orderIds:c.orderIds,orderCount:c.orderCount,unitCount:c.unitCount,totalPrice:c.totalPrice,totalShippingFee:c.totalShippingFee,totalEarnings:c.totalEarnings,totalCOD:c.totalCOD,composition:c.composition,codKnown:c.codKnown,zeroCODOrders:c.zeroCODOrders,estimatedDurationMinutes:c.estimatedDurationMinutes,
        routeDistanceKm:c.routeDistanceKm,kmPhatSinh:c.kmPhatSinh,kmTietKiem:c.kmTietKiem,detourRatio:c.detourRatio,
        score:c.score,scoreBasis:c.scoreBasis,estimatedNetProfit:c.estimatedNetProfit,etaPickupCount:c.etaPickupCount||0,etaDropoffCount:c.etaDropoffCount||0,etaSignalCount:c.etaSignalCount||0,etaCoveragePercent:c.etaCoveragePercent||0,
        etaEarliestAt:c.etaEarliestAt||0,etaLatestAt:c.etaLatestAt||0,etaSource:c.etaSource||'unavailable',unitKeys:c.unitKeys,route:c.route,stops:clusterRouteStops(c),direction:c.direction,filterPassed:!!c.filterPassed&&c.orderCount>=d.minOrders,filterReason:c.orderCount<d.minOrders?[c.filterReason,'Chưa đủ số đơn tối thiểu'].filter(Boolean).join(' · '):(c.filterReason||'')};});
    enrichOrderSnapshotDisplay(orders,presentationRecs);
    sendEvent('cluster_recommendations',{recommendations:presentationRecs,diagnostics:d});
    return recs;
}
function buildSmartClusterPickCandidate(orders) {
    if(CONFIG.activeMode!=='cluster'||!Array.isArray(orders))return null;
    var recs=SMART_CLUSTER_CACHE.recommendations||[],units=SMART_CLUSTER_CACHE.units||[],byKey={};
    for(var i=0;i<units.length;i++)byKey[units[i].key]=units[i];
    for(var r=0;r<recs.length;r++){
        var rec=recs[r],combined=[],used={},valid=true,totalRevenue=0;
        for(var uk=0;uk<rec.unitKeys.length;uk++){
            var unit=byKey[rec.unitKeys[uk]];if(!unit){valid=false;break;}
            for(var idn=0;idn<unit.orderIds.length;idn++){
                var id=String(unit.orderIds[idn]);if(used[id]||isPickOrderReserved(id)){valid=false;break;}used[id]=true;
                combined.push(unit.deliveries[idn]);
            }
            if(!valid)break;totalRevenue+=unit.revenue;
        }
        if(!valid||combined.length!==rec.orderIds.length)continue;
        var firstUnit=byKey[rec.unitKeys[0]],candidate=Object.assign({},firstUnit.parent);
        candidate.delivery_orders=combined;candidate.total_earnings_amount=rec.totalEarnings;candidate.__totalShippingFee=Math.round(totalRevenue);
        candidate.delivery_distance=Math.round(rec.routeDistanceKm*1000);candidate.__smartClusterLocal=true;
        candidate.__smartClusterRecommendation=rec;candidate.__smartClusterUnitKeys=rec.unitKeys.slice();
        // A local cluster uses real delivery IDs and must never carry a synthetic server group code.
        delete candidate.pre_group_code;
        return candidate;
    }
    return null;
}
function isModeAutoPickEnabled() {
    // The global switch and engine lifecycle are authoritative. A mode-specific
    // switch alone must never re-enable dispatch after the user disabled AutoPick.
    if (CONFIG.enabled === false || STATE.stopped) return false;
    if(CONFIG.activeMode==='single')return !!CONFIG.singleAutoPick;
    if(CONFIG.activeMode==='server')return !!CONFIG.serverAutoPick;
    if(CONFIG.activeMode==='cluster')return !!CONFIG.clusterAutoPick;
    return false;
}
function smartOrderSummary(parent,mode,duplicateIds,reservationIndex) {
    parent=parent||{};
    var ds=Array.isArray(parent.delivery_orders)?parent.delivery_orders:[],group=smartValidGroup(parent);
    var first=ds[0]||{},last=ds[ds.length-1]||{},pu=first.pickup_address_info||{},dr=last.dropoff_address_info||{};
    var ids=[],seen={},safetyReasons=[],clusterReady=true,clusterReason='',hasDuplicate=false;
    for(var i=0;i<ds.length;i++){
        var d=ds[i]||{},id=parseInt(d.delivery_order_id||0,10),key=String(id);
        if(!(id>0)){safetyReasons.push('Thiếu delivery_order_id');clusterReady=false;continue;}
        if(seen[key]){hasDuplicate=true;safetyReasons.push('ID trùng trong đơn/chùm');clusterReady=false;continue;}
        seen[key]=true;ids.push(id);
        if(duplicateIds&&duplicateIds[key]&&!group){hasDuplicate=true;safetyReasons.push('ID đã thuộc chùm server');}
        var hardSafety=smartMemberHardSafety(parent,d);
        if(hardSafety){clusterReady=false;if(safetyReasons.indexOf(hardSafety)<0)safetyReasons.push(hardSafety);}
        var clusterSafety=hardSafety||(!smartCoord(d.pickup_address_info)||!smartCoord(d.dropoff_address_info)?'Thiếu/sai tọa độ':null);
        if(clusterSafety){clusterReady=false;if(!clusterReason)clusterReason=clusterSafety;}
    }
    var routeDetails=orderRouteDetails(parent), direction=routeDetails.direction;
    var filterReason=checkOrder(parent,mode)||'';
    if(mode==='cluster'&&clusterReady&&!clusterReason){
        var visibleRecs=SMART_CLUSTER_CACHE.displayRecommendations||[],matches=visibleRecs.filter(function(c){return ids.every(function(id){return c.orderIds.indexOf(id)>=0;});});
        if(!matches.length)clusterReason=SMART_CLUSTER_UNIT_REASONS[group?'group:'+String(parent.pre_group_code):'single:'+String(ids[0])]||'Chưa có tổ hợp phù hợp trong đề xuất hiện tại';
        else if(!matches.some(function(c){return c.filterPassed&&c.orderCount>=Math.max(2,Number(CONFIG.smartClusterMinOrders)||2);}))clusterReason=matches[0].filterReason||'Chưa đủ số đơn tối thiểu';
        filterReason=clusterReason; // Cluster filter is evaluated on the whole optimized route, not individual member price/COD.
    }
    var reservationStates=ds.map(function(d){return reservationIndex ? reservationIndex[String(parseInt(d&&d.delivery_order_id||0,10))]||'' : pickReservationStatusForOrder(d&&d.delivery_order_id);}).filter(function(status){return !!status;});
    var reservationStatus=reservationStates.indexOf('UNKNOWN')>=0?'UNKNOWN':(reservationStates.indexOf('PICKED')>=0?'PICKED':(reservationStates.indexOf('RESERVED')>=0?'RESERVED':''));
    var reserved=!!reservationStatus;
    var hasPreGroup=parent.pre_group_code!==null&&parent.pre_group_code!==undefined&&String(parent.pre_group_code).trim().length>0;
    var unitType=group?'server_group':((ds.length===1&&!hasPreGroup)?'single':'invalid_group');
    if(!group&&(ds.length>1||hasPreGroup))safetyReasons.push('Chùm không có cấu trúc/pre_group_code hợp lệ');
    var unavailable=safetyReasons.length>0||ds.length===0;
    return {mode:mode,type:unitType,title:group?'Chùm server':(ds.length===1?'Đơn lẻ':'Chùm không hợp lệ'),preGroupCode:group?String(parent.pre_group_code):null,
        orderIds:ids,totalPrice:memberNumber(parent.total_earnings_amount),totalEarnings:memberNumber(parent.total_earnings_amount),totalShippingFee:orderShippingFee(parent),totalCOD:smartOrderCOD(parent),
        distanceKm:Number((smartNumber(parent.delivery_distance)/1000).toFixed(2)),orderCount:ds.length,
        pickupShop:routeDetails.pickup.shop||'Tên Shop chưa có dữ liệu',
        pickupAddress:routeDetails.pickup.address||'Điểm lấy chưa rõ',dropoffAddress:routeDetails.dropoff.address||'Điểm giao chưa rõ',
        bearing:direction.bearing,direction:direction,stops:routeDetails.stops.map(function(s){return {type:s.type,orderId:s.orderId,address:s.address,shop:s.shop};}),
        reserved:reserved,reservationStatus:reservationStatus,unavailable:unavailable,available:!unavailable&&!hasDuplicate&&!reserved,
        safetyReasons:safetyReasons,clusterReason:clusterReason,duplicateConflict:hasDuplicate,clusterReady:clusterReady&&!hasDuplicate,
        filterPassed:!filterReason,filterReason:filterReason};
}
// Build 156: read member data without allocating or apportioning a parent total.
function memberNumber(v) {
    return (typeof v==='number'||(typeof v==='string'&&v.trim()!==''))&&Number.isFinite(Number(v))&&Number(v)>=0 ? Number(v) : null;
}
function memberDetails(parent,d,orderIndex,standalone) {
    d=d||{}; parent=parent||{};
    var id=Number(d.delivery_order_id||d.deliveryOrderId), ref=String(d.ref_order_id||'');
    var linked=ref&&orderIndex[ref]||null;
    var price=memberNumber(d.total_earnings_amount);
    if(price===null)price=memberNumber(d.earnings_amount);
    if(price===null&&standalone)price=memberNumber(parent.total_earnings_amount);
    var cod=memberNumber(d.cod_amount);
    if(cod===null&&linked)cod=memberNumber(linked.cod_amount);
    if(cod===null&&standalone&&smartCODKnown(parent))cod=smartOrderCOD(parent);
    var dist=memberNumber(d.delivery_distance);
    if(dist===null&&standalone)dist=memberNumber(parent.delivery_distance);
    var pu=d.pickup_address_info||{},dr=d.dropoff_address_info||{};
    var sourceDeliveries=Array.isArray(parent.delivery_orders)?parent.delivery_orders:(Array.isArray(parent.deliveries)?parent.deliveries:[]);
    var sourceIDs=sourceDeliveries.map(function(x){return Number(x&&(x.delivery_order_id||x.deliveryOrderId));}).sort(function(a,b){return a-b;});
    var sourceKey=sourceIDs.length&&sourceIDs.every(function(x){return Number.isSafeInteger(x)&&x>0;})&&new Set(sourceIDs).size===sourceIDs.length?sourceIDs.join(','):null;
    return {sourcePreGroupCode:smartValidGroup(parent)?String(parent.pre_group_code).trim():null,sourceOriginalPrice:memberNumber(parent.total_earnings_amount),sourceOriginalKey:sourceKey,sourceOriginalSize:sourceIDs.length,orderId:id,totalPrice:price,shippingFee:memberNumber(d.shipping_fee),totalCOD:cod,distanceKm:dist===null?null:Math.round(dist/10)/100,
        distanceMeters:dist,direction:orderDirection(smartCoord(pu),smartCoord(dr)),pickupShop:String(pu.contact_name||pu.shop_name||pu.store_name||pu.restaurant_name||pu.name||'Chưa xác định'),
        pickupAddress:String(pu.address||'Chưa xác định'),dropoffAddress:String(dr.address||'Chưa xác định')};
}
function memberOrderIndex(parent){var map=Object.create(null);(Array.isArray(parent.orders)?parent.orders:[]).forEach(function(raw){var o=raw&&raw.order&&typeof raw.order==='object'?raw.order:raw;if(!o||!o.order_id)return;var k=String(o.order_id);map[k]=Object.prototype.hasOwnProperty.call(map,k)?null:o;});return map;}
// Single filter price follows the displayed delivery fee, never apportioning a
// group total. The receiver payment is a food-only fallback for the COD filter.
// Actual earnings and explicit COD remain separate for settlement/reporting.
function singleFilterAmounts(d,m,linked){
    var category=memberNumber(linked&&linked.order_category);
    if(category===null)category=memberNumber(d&&d.ref_order_category);
    var cod=m.totalCOD,source=cod===null?'unknown':'cod_amount';
    if(cod===null&&category===0&&linked){
        cod=memberNumber(linked.receiver_payment_amount);
        if(cod!==null)source='receiver_payment_amount';
    }
    return {singleMatchPrice:m.shippingFee,singleMatchCOD:cod,singleCODSource:source};
}
function singleMemberFilter(parent,d,m){
    // Missing data is not zero. Only evaluate an active threshold if its field is known.
    var f=filterProfileForMode('single')||CONFIG;
    if(m.singleMatchPrice===null)return 'Chưa xác định phí giao';
    if(m.singleMatchCOD===null&&(Number(f.minCOD)>0||Number(f.maxCOD)>0))return 'Thiếu dữ liệu COD gốc';
    if(m.distanceKm===null&&(Number(f.minDistance)>0||Number(f.maxDistance)>0))return 'Chưa xác định khoảng cách';
    return checkOrder({total_earnings_amount:m.singleMatchPrice,delivery_distance:m.distanceMeters,orders:[{cod_amount:m.singleMatchCOD}],delivery_orders:[d]},'single')||'';
}
// Compare duplicate source records without treating a second presentation of the
// same delivery as a second order. Conflicting records remain unavailable.
function singleRecordSignature(value){
    if(value===null||typeof value!=='object')return JSON.stringify(value);
    if(Array.isArray(value))return '['+value.map(singleRecordSignature).join(',')+']';
    return '{'+Object.keys(value).sort().filter(function(k){return value[k]!==undefined;}).map(function(k){return JSON.stringify(k)+':'+singleRecordSignature(value[k]);}).join(',')+'}';
}
function singleSourceRecord(p,d,pi,index){
    var group=smartValidGroup(p),ds=p.delivery_orders;
    var standalone=ds.length===1&&(p.pre_group_code===null||p.pre_group_code===undefined||!String(p.pre_group_code).trim());
    return {parentIndex:pi,group:group,standalone:standalone,groupCode:group?String(p.pre_group_code).trim():null,
        groupMembers:group?ds.map(function(x){return Number(x&&x.delivery_order_id);}).sort(function(a,b){return a-b;}).join(','):null,
        delivery:d,linked:index[String(d.ref_order_id||'')]||null,parent:p};
}
function sameSingleSourceRecord(a,b){
    if(a.parentIndex===b.parentIndex||(!a.group&&!a.standalone)||(!b.group&&!b.standalone))return false;
    if(a.group&&b.group&&(a.groupCode!==b.groupCode||a.groupMembers!==b.groupMembers))return false;
    var ref=String(a.delivery.ref_order_id||'');
    if(!ref||ref!==String(b.delivery.ref_order_id||''))return false;
    // Reservation is evaluated separately on the canonical delivery ID.
    if(parseInt(a.delivery.driver_id||a.parent.driver_id||0,10)!==parseInt(b.delivery.driver_id||b.parent.driver_id||0,10))return false;
    if(parseInt(a.delivery.order_status||a.parent.order_status||0,10)!==parseInt(b.delivery.order_status||b.parent.order_status||0,10))return false;
    return singleRecordSignature(a.delivery)===singleRecordSignature(b.delivery)&&singleRecordSignature(a.linked)===singleRecordSignature(b.linked);
}
function buildSingleDisplay(orders,reservationIndex){
    var rows=Object.create(null),sources=Object.create(null),conflicts=Object.create(null);
    orders.forEach(function(p,pi){
        if(!p||!Array.isArray(p.delivery_orders))return;
        var index=memberOrderIndex(p);
        p.delivery_orders.forEach(function(d){
            var id=Number(d&&d.delivery_order_id);if(!Number.isSafeInteger(id)||id<=0)return;
            var record=singleSourceRecord(p,d,pi,index),prior=sources[id]||(sources[id]=[]);
            if(!conflicts[id]&&prior.some(function(old){return !sameSingleSourceRecord(old,record);}))conflicts[id]=true;
            prior.push(record);
        });
    });
    orders.forEach(function(p){if(!p)return;var ds=Array.isArray(p.delivery_orders)?p.delivery_orders:[],group=smartValidGroup(p),standalone=ds.length===1&&(p.pre_group_code===null||p.pre_group_code===undefined||!String(p.pre_group_code).trim()),index=memberOrderIndex(p);
        ds.forEach(function(d){var id=Number(d&&d.delivery_order_id);if(!Number.isSafeInteger(id)||id<=0)return;
            if(rows[id]&&(rows[id].fromServerGroup||!group))return;
            var m=memberDetails(p,d,index,standalone),linked=index[String(d.ref_order_id||'')]||null;
            Object.assign(m,singleFilterAmounts(d,m,linked));
            m.displayCOD=displayCODForMember(d,linked);
            var reason=singleMemberFilter(p,d,m),reserved=reservationIndex[String(id)]||'',hard=parseInt(d.driver_id||p.driver_id||0,10)>0?'Đã có tài xế':(parseInt(d.order_status||p.order_status||0,10)===200?'order_status=200':null),duplicate=!!conflicts[id];
            var safety=hard?[hard]:[];
            if(!standalone&&!group)safety.push('Chùm không hợp lệ');
            if(duplicate)safety.push('ID trùng nguồn · khóa PICK');
            var available=!safety.length&&!reserved;
            rows[id]=Object.assign(m,{mode:'single',type:'single',title:group?'Thuộc chùm Server':(standalone?'Đơn lẻ':'Chùm không hợp lệ'),fromServerGroup:group,preGroupCode:group?String(p.pre_group_code):null,orderIds:[id],orderCount:1,available:available,unavailable:!available,duplicateConflict:duplicate,reserved:!!reserved,reservationStatus:reserved,safetyReasons:safety,filterPassed:!reason,filterReason:reason,autoEligible:(standalone||group)&&available&&!reason&&m.singleMatchPrice!==null,notificationUnitKey:'single:'+(m.sourceOriginalKey||String(id)),notificationUnitSize:m.sourceOriginalSize||1,notificationUnitPrice:m.sourceOriginalPrice});
        });
    });
    return Object.keys(rows).map(function(k){return rows[k];});
}
// Display-only metadata: never used for selection, request creation or response attribution.
function notificationMemberMap(parent,rec){
    var parents=[parent],rows=Object.create(null);
    if(rec){
        var units=SMART_CLUSTER_CACHE.units||[],byKey=Object.create(null);
        units.forEach(function(u){byKey[u.key]=u;});
        parents=rec.unitKeys.map(function(k){return byKey[k]&&byKey[k].parent;});
    }
    parents.forEach(function(p){
        if(!p||!Array.isArray(p.delivery_orders))return;
        var ds=p.delivery_orders,index=memberOrderIndex(p),group=smartValidGroup(p),standalone=!group&&ds.length===1;
        var unitKey=ds.map(function(d){return Number(d.delivery_order_id);}).sort(function(a,b){return a-b;}).join(',');
        ds.forEach(function(d){
            var row=memberDetails(p,d,index,standalone),linked=index[String(d.ref_order_id||'')]||null;
            if(!Number.isSafeInteger(row.orderId)||row.orderId<=0)return;
            Object.assign(row,singleFilterAmounts(d,row,linked));
            if(row.singleMatchCOD===null){var displayOnlyCOD=displayCODForMember(d,linked);if(displayOnlyCOD!==null)row.displayCOD=displayOnlyCOD;}
            row.fromServerGroup=group;row.notificationUnitKey=unitKey;row.notificationUnitSize=ds.length;
            row.notificationUnitPrice=memberNumber(p.total_earnings_amount);
            if(rec){row.notificationRouteKm=memberNumber(rec.routeDistanceKm);row.notificationExtraKm=memberNumber(rec.kmPhatSinh);}
            rows[row.orderId]=row;
        });
    });
    return rows;
}
function batchShippingAmounts(items){
    var sums={totalShippingFee:0,successfulShippingFee:0,failedShippingFee:0,unknownShippingFee:0,notSentShippingFee:0},known={},counts={success:0,failed:0,unknown:0,notSent:0};
    var originalEarnings=0,earningsKnown=true;
    Object.keys(sums).forEach(function(k){known[k]=true;});
    items.forEach(function(item){
        var fee=memberNumber(item.memberDetails&&item.memberDetails.shippingFee),status=item.status;
        var earnings=memberNumber(item.memberDetails&&item.memberDetails.totalPrice);
        if(earnings===null)earningsKnown=false;else originalEarnings+=earnings;
        var kind=status==='SUCCESS'||status==='CONFIRMED_PICKED'?'success':status==='FAILED'||status==='CONFIRMED_NOT_PICKED'?'failed':status==='NOT_SENT'?'notSent':'unknown';
        counts[kind]++;
        var key={success:'successfulShippingFee',failed:'failedShippingFee',unknown:'unknownShippingFee',notSent:'notSentShippingFee'}[kind];
        ['totalShippingFee',key].forEach(function(k){if(fee===null)known[k]=false;else sums[k]+=fee;});
    });
    Object.keys(sums).forEach(function(k){if(!known[k])sums[k]=null;});
    sums.counts=counts;sums.originalMemberEarnings=earningsKnown?originalEarnings:null;return sums;
}
function notificationMemberCOD(m,single){
    if(!m)return null;
    if(single===true){var singleCOD=memberNumber(m.singleMatchCOD);if(singleCOD!==null)return singleCOD;}
    var cod=memberNumber(m.totalCOD);
    if(cod!==null)return cod;
    return memberNumber(m.displayCOD);
}
function nullableNotificationCOD(rows,single){var total=0;for(var i=0;i<rows.length;i++){var cod=notificationMemberCOD(rows[i],single);if(cod===null)return null;total+=cod;}return total;}
function notificationBatchAmounts(items,single){
    var units=Object.create(null),originalPrice=0,confirmedPrice=0,originalCOD=0,confirmedCOD=0;
    var op=true,cp=true,oc=true,cc=true,confirmedCount=0;
    items.forEach(function(item){
        var m=item.memberDetails||{},verified=item.status==='SUCCESS'||item.status==='CONFIRMED_PICKED';
        var key=m.notificationUnitKey||('id:'+item.orderId),u=units[key];
        if(!u)u=units[key]={size:m.notificationUnitSize||1,price:m.notificationUnitPrice,rows:0,confirmed:0};
        u.rows++;if(verified){u.confirmed++;confirmedCount++;}
        var cod=notificationMemberCOD(m,single);
        if(cod===null)oc=false;else originalCOD+=cod;
        if(verified){if(cod===null)cc=false;else confirmedCOD+=cod;}
    });
    Object.keys(units).forEach(function(k){
        var u=units[k],price=memberNumber(u.price);
        if(u.rows!==u.size||price===null)op=false;else originalPrice+=price;
        if(u.confirmed>0){
            if(u.rows!==u.size||u.confirmed!==u.size||price===null)cp=false;else confirmedPrice+=price;
        }
    });
    return {originalPrice:op?originalPrice:null,originalCOD:oc?originalCOD:null,
        confirmedPrice:cp?confirmedPrice:null,confirmedCOD:cc?confirmedCOD:null,confirmedCount:confirmedCount,
        routeKm:memberNumber(items.length&&items[0].memberDetails&&items[0].memberDetails.notificationRouteKm||null),extraKm:memberNumber(items.length&&items[0].memberDetails&&items[0].memberDetails.notificationExtraKm!==undefined?items[0].memberDetails.notificationExtraKm:null)};
}
function nullableTotal(rows,key){var total=0;for(var i=0;i<rows.length;i++){if(rows[i][key]===null||rows[i][key]===undefined)return null;total+=rows[i][key];}return total;}
// Notification-only fallback: a numeric 0 is known COD, never missing.
function normalizeNotificationMemberDetails(member) {
    if(!member||typeof member!=='object')return null;
    var copy={};
    for(var k in member)if(Object.prototype.hasOwnProperty.call(member,k))copy[k]=member[k];
    var single=memberNumber(member.singleMatchCOD),total=memberNumber(member.totalCOD),display=memberNumber(member.displayCOD);
    var fallback=single!==null?single:(total!==null?total:display);
    if(fallback!==null){
        if(single===null)copy.singleMatchCOD=fallback;
        if(total===null)copy.totalCOD=fallback;
        if(display===null)copy.displayCOD=fallback;
    }
    return copy;
}
// UI-only supplemental fields. Do not use these values for eligibility, COD,
// price, automated decisions, requests, or response handling.
function displayCODForMember(d,linked) {
    var value=memberNumber(d&&d.cod_amount);
    if(value===null)value=memberNumber(linked&&linked.cod_amount);
    if(value===null)value=memberNumber(linked&&linked.receiver_payment_amount);
    return value;
}
// Food orders use the commercial order code in the UI only.
function foodDisplayOrderCode(d,linked) {
    var category=memberNumber(linked&&linked.order_category);
    if(category===null)category=memberNumber(d&&d.ref_order_category);
    if(category!==0)return '';
    var code=linked&&typeof linked.order_code==='string'?linked.order_code.trim():'';
    if(!code&&d&&typeof d.ref_order_code==='string')code=d.ref_order_code.trim();
    return code;
}
function enrichOrderSnapshotDisplay(orders,items) {
    var byId=Object.create(null),codById=Object.create(null),feesById=Object.create(null);
    orders.forEach(function(parent){
        if(!parent)return;
        var index=memberOrderIndex(parent);
        (Array.isArray(parent.delivery_orders)?parent.delivery_orders:[]).forEach(function(d){
            if(!d)return;
            var id=Number(d.delivery_order_id);
            if(!Number.isSafeInteger(id)||id<=0)return;
            var linked=index[String(d.ref_order_id||'')]||{};
            if(Object.prototype.hasOwnProperty.call(feesById,id))feesById[id]=null;else feesById[id]=memberNumber(d.shipping_fee);
            var value=displayCODForMember(d,linked);
            if(Object.prototype.hasOwnProperty.call(codById,id)&&codById[id]!==value)codById[id]=null;
            else codById[id]=value;
            var info={foodOrderCode:foodDisplayOrderCode(d,linked),externalOrderCode:typeof linked.external_order_code==='string'?linked.external_order_code.trim():'',
                receiverPaymentAmount:memberNumber(linked.receiver_payment_amount),
                surgeFee:memberNumber(d.surge_fee)};
            // Ambiguous duplicated records are not merged or guessed.
            if(Object.prototype.hasOwnProperty.call(byId,id)){byId[id]=null;return;}
            byId[id]=info;
        });
    });
    items.forEach(function(item){
        if(item.orderIds&&item.orderIds.length===1&&byId[item.orderIds[0]])item.displayInfo=byId[item.orderIds[0]];
        var ids=item.orderIds||[], total=0, known=ids.length>0&&new Set(ids).size===ids.length&&ids.length===item.orderCount;
        for(var i=0;known&&i<ids.length;i++){
            var value=codById[ids[i]];
            if(value===null||value===undefined)known=false;else total+=value;
        }
        item.displayCOD=known?total:null;
        if(ids.length>1)item.shippingFeeRows=ids.map(function(id){return {orderId:id,shippingFee:feesById[id]===undefined?null:feesById[id]};});
    });
}
function emitModeOrderSnapshot(orders) {
    // Bỏ qua toàn bộ build/enrich/stringify khi feed + filter + reservation không đổi.
    // Test/UI có thể xóa lastOrderUISnapshot để ép render lại.
    var feedSignature=orderSnapshotSignature(orders);
    if(STATE.lastOrderUISnapshot && STATE.lastOrderSnapshotSignature===feedSignature)return;
    STATE.lastOrderSnapshotSignature=feedSignature;
    var mode=CONFIG.activeMode||'single',items=[],groupIDs={},reservationIndex=buildDisplayReservationIndex();
    if(mode==='single'){
        items=buildSingleDisplay(orders,reservationIndex);
    }else{
    // First reserve every delivery ID held by a valid server group. The raw list
    // still shows the duplicate standalone row, but marks it non-pickable.
    for(var g=0;g<orders.length;g++){
        var gp=orders[g]||{},gds=Array.isArray(gp.delivery_orders)?gp.delivery_orders:[];
        if(!smartValidGroup(gp))continue;
        for(var gd=0;gd<gds.length;gd++){
            var gid=parseInt(gds[gd]&&gds[gd].delivery_order_id||0,10);
            if(gid>0){var gkey=String(gid);groupIDs[gkey]=(groupIDs[gkey]||0)+1;}
        }
    }
    for(var i=0;i<orders.length;i++){
        var o=orders[i]||{},ds=Array.isArray(o.delivery_orders)?o.delivery_orders:[];
        var summary=smartOrderSummary(o,mode,groupIDs,reservationIndex);
        if(summary.type==='server_group'){
            var localSeen={};
            for(var m=0;m<ds.length;m++){
                var mid=parseInt(ds[m]&&ds[m].delivery_order_id||0,10),mkey=String(mid);
                if(mid>0){localSeen[mkey]=(localSeen[mkey]||0)+1;if(localSeen[mkey]>1||(groupIDs[mkey]||0)>1)summary.duplicateConflict=true;}
            }
            if(summary.duplicateConflict){summary.available=false;summary.unavailable=true;summary.clusterReady=false;}
        }
        // Do not filter the display list by mode, price, distance, COD, category,
        // or district. The active mode controls the PICK action, not visibility.
        items.push(summary);
    }
    }
    items.sort(function(a,b){
        var key=mode==='single'?'singleMatchPrice':'totalShippingFee',pa=a[key],pb=b[key];
        return (pb===null||pb===undefined?-1:pb)-(pa===null||pa===undefined?-1:pa)||(a.distanceKm===null?Infinity:a.distanceKm)-(b.distanceKm===null?Infinity:b.distanceKm)||Number(a.orderIds[0]||0)-Number(b.orderIds[0]||0);
    });
    enrichOrderSnapshotDisplay(orders,items);
    // Keep only a hash, not the full JSON string, for long sessions with large feeds.
    var snapshotKey=stableStringHash(JSON.stringify({mode:mode,items:items}));
    if(STATE.lastOrderUISnapshot===snapshotKey)return;
    STATE.lastOrderUISnapshot=snapshotKey;
    sendEvent('order_snapshot',{mode:mode,items:items,totalCount:items.length,mechanism:mode==='single'?'Batch':(mode==='server'?(CONFIG.serverPickMethod==='batch'?'Batch':'MPICK'):'Cluster · Batch')});
}
function manualSingleBatchFromLatest(message){
    function reject(reason){sendEvent('manual_pick_rejected',{reason:reason});return false;}
    var ids=message.orderIds;
    if(CONFIG.activeMode!=='single'||message.mode!=='single'||!Array.isArray(ids)||!ids.length||!ids.every(function(id){return Number.isSafeInteger(id)&&id>0;})||new Set(ids).size!==ids.length)return reject('Chọn đơn Single không hợp lệ.');
    if(isPickOperationBusy()||!Array.isArray(STATE.latestOrders))return reject('PICK đang bận hoặc chưa có snapshot.');
    var rows=buildSingleDisplay(STATE.latestOrders,buildDisplayReservationIndex()),byId=Object.create(null),selected=[],prices=Object.create(null),details=Object.create(null);
    rows.forEach(function(r){byId[r.orderId]=r;});
    for(var i=0;i<ids.length;i++){var r=byId[ids[i]];if(!r||!r.available||isPickOrderReserved(ids[i]))return reject('Đơn #'+ids[i]+' không còn khả dụng hoặc đang được bảo vệ.');selected.push(r);if(r.totalPrice!==null)prices[ids[i]]=r.totalPrice;details[ids[i]]=r;}
    var key='manual-single-batch:'+ids.slice().sort(function(a,b){return a-b;}).join(',');
    if(STATE.pickedIds[key])return reject('Batch đã được reservation.');
    memSet('pickedIds',key,'sent');ids.forEach(function(id){memSet('pickedIds',String(id),'sent');});
    var batchPrice=nullableTotal(selected,'totalPrice')||0;
    var pickOptions={reservationKey:key,source:'single_manual_batch',mode:'single',mechanism:'Batch',memberDetails:details};
    var ok=sendPickBatch(ids,batchPrice,'Single thủ công',prices,pickOptions);
    if(!ok){memDelete('pickedIds',key);ids.forEach(function(id){memDelete('pickedIds',String(id));});return reject('Không thể khởi tạo Batch.');}return true;
}
// Build WebSocket IDs into one immediate Batch PICK. The latest snapshot is
// enrichment only: IDs absent from it are still submitted right away, never deferred.
function webSocketNotSentItem(orderId,errorCode,reason){
    return {orderId:orderId,requestId:'',price:0,status:'NOT_SENT',preflight:true,errorCode:errorCode,
        detail:'Code nội bộ: '+errorCode+' · '+reason,responseDurationMs:0,handoffAt:0,submittedAt:0,handoffAmbiguous:false};
}
function emitWebSocketNotSentSummary(items){
    sendEvent('pick_batch_summary',{batchId:'ws-preflight-'+Date.now()+'-'+Math.floor(Math.random()*1000000),
        revision:1,source:'websocket_batch',mode:CONFIG.activeMode||'single',mechanism:'Batch',label:'WebSocket Batch',
        totalCount:items.length,successCount:0,failureCount:0,unknownCount:0,notSentCount:items.length,
        pendingResponseCount:0,confirmedPickedCount:0,confirmedNotPickedCount:0,totalPrice:0,responseDetails:[],items:items});
    return false;
}
function rejectWebSocketPreflightIDs(ids,code,reason){
    return emitWebSocketNotSentSummary(ids.map(function(id){return webSocketNotSentItem(id,code,reason);}));
}
function manualWebSocketBatchFromLatest(message){
    var ids=message&&message.orderIds;
    if(!Array.isArray(ids)||!ids.length||ids.length>500||!ids.every(function(id){return Number.isSafeInteger(id)&&id>0;})||new Set(ids).size!==ids.length){
        var list=Array.isArray(ids)?ids:[];
        sendEvent('manual_pick_rejected',{reason:'Danh sách ID WebSocket không hợp lệ hoặc bị trùng.',errorCode:'WS_INVALID_IDS',source:'websocket_batch',orderCount:list.length,orderIds:list});
        return false;
    }
    return runWebSocketPickPreflight(ids);
}
function runWebSocketPickPreflight(ids){
    if(isPickOperationBusy())return rejectWebSocketPreflightIDs(ids,'WS_PICK_BUSY','Đang có lượt PICK khác hoặc còn đơn cần đối soát.');
    var rows=Array.isArray(STATE.latestOrders)?buildSingleDisplay(STATE.latestOrders,buildDisplayReservationIndex()):[];
    var byId=Object.create(null),selected=[],eligibleIds=[],prices=Object.create(null),details=Object.create(null),skipped=[],missingPrice=false;
    rows.forEach(function(r){byId[r.orderId]=r;});
    for(var i=0;i<ids.length;i++){
        var id=ids[i],r=byId[id];
        // A reservation remains authoritative even if the ID is not in the current snapshot.
        if((r&&r.reserved)||isPickOrderReserved(id)){
            skipped.push(webSocketNotSentItem(id,'WS_ORDER_RESERVED','Đơn đang được bảo vệ'+(r&&r.reservationStatus?' ('+r.reservationStatus+')':'')+'.'));continue;
        }
        if(r&&!r.available){
            skipped.push(webSocketNotSentItem(id,'WS_ORDER_UNAVAILABLE','Đơn không khả dụng'+
                (Array.isArray(r.safetyReasons)&&r.safetyReasons.length?': '+r.safetyReasons.join('; '):'.')));continue;
        }
        eligibleIds.push(id);
        if(r){selected.push(r);if(r.totalPrice!==null)prices[id]=r.totalPrice;details[id]=r;}
        else missingPrice=true;
    }
    if(!eligibleIds.length)return emitWebSocketNotSentSummary(skipped);
    var key='websocket-batch:'+eligibleIds.slice().sort(function(a,b){return a-b;}).join(',');
    if(STATE.pickedIds[key]){
        eligibleIds.forEach(function(id){skipped.push(webSocketNotSentItem(id,'WS_BATCH_RESERVED','Batch đã được reservation.'));});
        return emitWebSocketNotSentSummary(skipped);
    }
    memSet('pickedIds',key,'sent');eligibleIds.forEach(function(id){memSet('pickedIds',String(id),'sent');});
    var batchPrice=missingPrice?0:(nullableTotal(selected,'totalPrice')||0);
    var pickOptions={reservationKey:key,source:'websocket_batch',mode:CONFIG.activeMode||'single',mechanism:'Batch',
        memberDetails:details,webSocketPreflightSkipped:skipped};
    sendEvent('websocket_pick_validated',{source:'websocket_batch',orderCount:ids.length,eligibleCount:eligibleIds.length,notSentCount:skipped.length});
    var ok=sendPickBatch(eligibleIds,batchPrice,'WebSocket Batch',prices,pickOptions);
    if(!ok){
        memDelete('pickedIds',key);eligibleIds.forEach(function(id){memDelete('pickedIds',String(id));});
        // If the engine already created a Batch, it owns the terminal summary.
        if(!pickOptions.webSocketBatchCreated){
            eligibleIds.forEach(function(id){skipped.push(webSocketNotSentItem(id,'WS_BATCH_INIT_FAILED','Không thể khởi tạo Batch PICK.'));});
            return emitWebSocketNotSentSummary(skipped);
        }
    }
    return ok;
}
function manualPickFromLatest(message) {
    if(message.websocketBatch===true)return manualWebSocketBatchFromLatest(message);
    if(message.singleBatch===true)return manualSingleBatchFromLatest(message);
    var mode=String(message.mode||CONFIG.activeMode||''),ids=Array.isArray(message.orderIds)?message.orderIds.map(function(x){return parseInt(x,10);}).filter(function(x){return x>0;}):[];
    if(mode!==CONFIG.activeMode){sendEvent('manual_pick_rejected',{reason:'Chế độ đã thay đổi; hãy tải lại danh sách trước khi PICK.'});return;}
    // A direct card tap is distinct from a recommended multi-unit Cluster.
    var directClusterUnit=message.clusterUnitMode!==undefined;
    if(directClusterUnit){
        if(mode!=='cluster'||(message.clusterUnitMode!=='single'&&message.clusterUnitMode!=='server')||message.confirmedModeLiveTest===true){sendEvent('manual_pick_rejected',{reason:'Thao tác Cluster không hợp lệ.'});return;}
        if(!Array.isArray(message.orderIds)||ids.length!==message.orderIds.length||new Set(ids).size!==ids.length||!message.orderIds.every(function(id){return typeof id==='number'&&Number.isSafeInteger(id)&&id>0;})){sendEvent('manual_pick_rejected',{reason:'ID đơn không hợp lệ hoặc trùng.'});return;}
        mode=message.clusterUnitMode;
    }
if(isPickOperationBusy()){sendEvent('manual_pick_rejected',{reason:'Đang có thao tác PICK khác chờ kết quả; vui lòng đợi Batch hiện tại hoàn tất hoặc đối soát UNKNOWN.'});return;}
        if(!ids.length||!Array.isArray(STATE.latestOrders)){sendEvent('manual_pick_rejected',{reason:'Chưa có snapshot đơn mới nhất hoặc danh sách ID không hợp lệ.'});return;}
    // Build 134: every manual pick participates in the same global single-flight gate.
    var selectedParent=null,selectedDeliveries=[],price=0,rec=null;
    if(mode==='cluster'){
        runSmartClusterAnalysis(STATE.latestOrders,true);
        var sortedA=ids.slice().sort(function(a,b){return a-b;}).join(','),units=SMART_CLUSTER_CACHE.units||[],unitByKey={};
        for(var u=0;u<units.length;u++)unitByKey[units[u].key]=units[u];
        var recs=SMART_CLUSTER_CACHE.displayRecommendations||SMART_CLUSTER_CACHE.recommendations||[];
        for(var cr=0;cr<recs.length;cr++)if(recs[cr].orderIds.slice().sort(function(a,b){return a-b;}).join(',')===sortedA){rec=recs[cr];break;}
        if(!rec){sendEvent('manual_pick_rejected',{reason:'Tổ hợp không còn trong kết quả Cluster mới nhất.'});return;}
        var seenCluster={};
        for(var ku=0;ku<rec.unitKeys.length;ku++){
            var unit=unitByKey[rec.unitKeys[ku]];if(!unit){sendEvent('manual_pick_rejected',{reason:'Unit không còn trong snapshot.'});return;}
            if(!selectedParent)selectedParent=unit.parent;
            for(var kd=0;kd<unit.deliveries.length;kd++){
                var id=String(unit.orderIds[kd]);if(seenCluster[id]){sendEvent('manual_pick_rejected',{reason:'ID trùng trong tổ hợp.'});return;}
                seenCluster[id]=true;selectedDeliveries.push(unit.deliveries[kd]);
            }
        }
        price=rec.totalEarnings||0;
    } else if(mode==='single'){
        if(ids.length!==1){sendEvent('manual_pick_rejected',{reason:'Single chỉ nhận đúng một delivery order.'});return;}
        for(var si=0;si<STATE.latestOrders.length;si++){
            var sp=STATE.latestOrders[si],sds=sp&&sp.delivery_orders;
            if(smartValidGroup(sp)||!Array.isArray(sds)||sds.length!==1)continue;
            if(parseInt(sds[0].delivery_order_id||0,10)===ids[0]){selectedParent=sp;selectedDeliveries=sds.slice();break;}
        }
        if(!selectedParent){sendEvent('manual_pick_rejected',{reason:'Đơn lẻ không còn trong snapshot mới nhất.'});return;}
        price=smartNumber(selectedParent.total_earnings_amount);
    } else if(mode==='server'){
        for(var gi=0;gi<STATE.latestOrders.length;gi++){
            var gp=STATE.latestOrders[gi],gds=gp&&gp.delivery_orders;
            if(!smartValidGroup(gp)||!Array.isArray(gds)||gds.length!==ids.length)continue;
            var got=gds.map(function(d){return parseInt(d.delivery_order_id||0,10);}).sort(function(a,b){return a-b;});
            if(got.join(',')===ids.slice().sort(function(a,b){return a-b;}).join(',')){selectedParent=gp;selectedDeliveries=gds.slice();break;}
        }
        if(!selectedParent){sendEvent('manual_pick_rejected',{reason:'Server yêu cầu nguyên chùm server; không được tách hoặc trộn chùm.'});return;}
        price=smartNumber(selectedParent.total_earnings_amount);
    }
    if(selectedDeliveries.length!==ids.length){sendEvent('manual_pick_rejected',{reason:'Snapshot mới nhất không khớp toàn bộ ID được chọn.'});return;}
    if(directClusterUnit){
        // Keep the same unit-integrity/duplicate rules as the all-orders display.
        var groupCounts=Object.create(null);
        for(var g=0;g<STATE.latestOrders.length;g++){
            var gpCheck=STATE.latestOrders[g];if(!smartValidGroup(gpCheck))continue;
            for(var gd=0;gd<gpCheck.delivery_orders.length;gd++){
                var gid=String(parseInt(gpCheck.delivery_orders[gd]&&gpCheck.delivery_orders[gd].delivery_order_id||0,10));
                groupCounts[gid]=(groupCounts[gid]||0)+1;
            }
        }
        var directSummary=smartOrderSummary(selectedParent,mode,groupCounts);
        var expectedType=mode==='single'?'single':'server_group';
        if(directSummary.type!==expectedType||!directSummary.available||directSummary.duplicateConflict||directSummary.reserved||ids.some(function(id){return (groupCounts[String(id)]||0)>(mode==='server'?1:0);})){sendEvent('manual_pick_rejected',{reason:'Đơn/chùm không còn khả dụng hoặc ID bị trùng.'});return;}
    }
    if(ids.length>Math.max(1,parseInt(CONFIG.smartClusterMaxOrders||5,10))&&mode==='cluster'){sendEvent('manual_pick_rejected',{reason:'Tổ hợp vượt MAX_ORDERS.'});return;}
    for(var sd=0;sd<selectedDeliveries.length;sd++){var safeDelivery=selectedDeliveries[sd]||{};if(parseInt(safeDelivery.driver_id||selectedParent.driver_id||0,10)>0||parseInt(safeDelivery.order_status||selectedParent.order_status||0,10)===200){sendEvent('manual_pick_rejected',{reason:'Đơn đã có tài xế hoặc order_status=200.'});return;}}
    for(var k=0;k<ids.length;k++)if(isPickOrderReserved(ids[k])){sendEvent('manual_pick_rejected',{reason:'Đơn '+ids[k]+' đã reservation/đang UNKNOWN.'});return;}
    // Explicit manual PICK may override price/km/COD/category/district thresholds.
    // Hard safety (IDs, driver/status, reservation, unit integrity) is still enforced above.
    var isConfirmedModeTest = message.confirmedModeLiveTest === true;
    var testSource = 'mode_test_' + mode;
    var reservationKey=mode==='cluster'?'manual-cluster:'+ids.slice().sort(function(a,b){return a-b;}).join(','):(mode==='server'?'manual-server:'+String(selectedParent.pre_group_code):'manual-single:'+ids[0]);
    if(STATE.pickedIds[reservationKey]){sendEvent('manual_pick_rejected',{reason:'Tổ hợp đã được reservation.'});return;}
    memSet('pickedIds',reservationKey,'sent');for(var x=0;x<ids.length;x++)memSet('pickedIds',String(ids[x]),'sent');
    var direction=rec?rec.direction:orderDirectionForParent(selectedParent);
    var ok=false;
    if(mode==='single'&&!directClusterUnit)ok=sendPickSingle(ids[0],price,{reservationKey:reservationKey,reservationOrderIds:ids.slice(),direction:direction,memberDetails:notificationMemberMap(selectedParent,rec),source:isConfirmedModeTest?testSource:'single_manual',mode:mode,mechanism:'/pick',forceNotify:isConfirmedModeTest});
    else if(mode==='server'&&!directClusterUnit&&CONFIG.serverPickMethod!=='batch')ok=sendPickGroup(selectedParent.pre_group_code,ids,price,ids.length,{reservationKey:reservationKey,reservationOrderIds:ids.slice(),direction:direction,source:isConfirmedModeTest?testSource:'server_manual_mpick',mode:mode,mechanism:'MPICK',orderCount:ids.length,forceNotify:isConfirmedModeTest,notificationFees:{original:memberNumber(selectedParent.total_earnings_amount),shipping:orderShippingFee(selectedParent)}});
    else ok=sendPickBatch(mode==='server'&&!isConfirmedModeTest?selectedDeliveries.map(function(d){return parseInt(d.delivery_order_id,10);}):ids,price,'PICK thủ công '+mode,null,{reservationKey:reservationKey,splitAllCodeOnlySuccess:true,direction:direction,memberDetails:notificationMemberMap(selectedParent,rec),source:isConfirmedModeTest?testSource:(mode==='cluster'?'smart_cluster_manual':(mode==='single'?'single_manual':'server_manual_batch')),mode:mode,mechanism:mode==='cluster'?'Cluster Batch':'Batch',forceNotify:isConfirmedModeTest});
    if(!ok){memDelete('pickedIds',reservationKey);for(var y=0;y<ids.length;y++)memDelete('pickedIds',String(ids[y]));sendEvent('manual_pick_rejected',{reason:'Không thể khởi tạo request PICK.'});}
    return !!ok;
}

// Ephemeral index: one scan for all visible orders. UNKNOWN > PICKED > RESERVED.
// Do not reuse between callbacks or use for the authoritative dispatch gate.
function buildDisplayReservationIndex() {
    var index=Object.create(null), rank={RESERVED:1,PICKED:2,UNKNOWN:3};
    function mark(id,status) {
        id=parseInt(id||0,10); if(!(id>0))return;
        var key=String(id); if(!index[key]||rank[status]>rank[index[key]])index[key]=status;
    }
    var stored=STATE.pickedIds||{};
    Object.keys(stored).forEach(function(key){
        // Only canonical numeric keys can match the old direct lookup.
        if(String(parseInt(key,10))===key&&stored[key])mark(key,stored[key]==='confirmed_picked'?'PICKED':'RESERVED');
    });
    var tracked=(STATE.pendingPickMeta||[]).concat(STATE.resolvingPickMeta||[],STATE.unknownPickMeta||[]);
    for(var t=0;t<tracked.length;t++){
        var meta=tracked[t]||{},status=meta.status==='UNKNOWN'||meta.handoffAmbiguous||meta.unknownAt||meta.status==='unknown_restored'?'UNKNOWN':'RESERVED';
        mark(meta.orderId,status);
        (Array.isArray(meta.reservationOrderIds)?meta.reservationOrderIds:[]).forEach(function(id){mark(id,status);});
    }
    var batches=STATE.pickBatches||{};
    Object.keys(batches).forEach(function(key){
        var batch=batches[key]; if(!batch||!Array.isArray(batch.items))return;
        batch.items.forEach(function(item){item=item||{};
            if(item.status==='UNKNOWN')mark(item.orderId,'UNKNOWN');
            else if(item.status==='SUCCESS'||item.status==='CONFIRMED_PICKED')mark(item.orderId,'PICKED');
            else if(item.status!=='FAILED'&&item.status!=='NOT_SENT'&&item.status!=='CONFIRMED_NOT_PICKED')mark(item.orderId,'RESERVED');
        });
    });
    return index;
}
function pickReservationStatusForOrder(orderId) {
    var id = parseInt(orderId || 0, 10);
    if (!(id > 0)) return '';
    var key = String(id), stored = STATE.pickedIds ? STATE.pickedIds[key] : undefined;
    var unknown = false, reserved = !!stored, picked = stored === 'confirmed_picked';
    function owns(meta) {
        if (!meta) return false;
        if (parseInt(meta.orderId || 0, 10) === id) return true;
        var ids = Array.isArray(meta.reservationOrderIds) ? meta.reservationOrderIds : [];
        for (var i = 0; i < ids.length; i++) if (parseInt(ids[i] || 0, 10) === id) return true;
        return false;
    }
    var tracked = (STATE.pendingPickMeta || []).concat(STATE.resolvingPickMeta || [], STATE.unknownPickMeta || []);
    for (var t = 0; t < tracked.length; t++) {
        var meta = tracked[t] || {};
        if (!owns(meta)) continue;
        reserved = true;
        if (meta.status === 'UNKNOWN' || meta.handoffAmbiguous || meta.unknownAt || meta.status === 'unknown_restored') unknown = true;
    }
    var batches = STATE.pickBatches || {};
    for (var batchId in batches) {
        var batch = batches[batchId];
        if (!batch || !Array.isArray(batch.items)) continue;
        for (var bi = 0; bi < batch.items.length; bi++) {
            var item = batch.items[bi] || {};
            if (parseInt(item.orderId || 0, 10) !== id) continue;
            if (item.status === 'UNKNOWN') { unknown = true; reserved = true; }
            else if (item.status === 'SUCCESS' || item.status === 'CONFIRMED_PICKED') picked = true;
            else if (item.status !== 'FAILED' && item.status !== 'NOT_SENT' && item.status !== 'CONFIRMED_NOT_PICKED') reserved = true;
        }
    }
    if (unknown) return 'UNKNOWN';
    if (picked) return 'PICKED';
    if (reserved) return 'RESERVED';
    return '';
}

function isPickOrderReserved(orderId) {
    var id = parseInt(orderId || 0, 10);
    if (!(id > 0)) return true;
    if (STATE.pickedIds[String(id)]) return true;
    var meta = (Array.isArray(STATE.pendingPickMeta) ? STATE.pendingPickMeta : []).concat(STATE.resolvingPickMeta || []);
    for (var i = 0; i < meta.length; i++) {
        if (parseInt(meta[i].orderId || 0, 10) === id && meta[i].status !== 'RESOLVED') return true;
        var reservedIds = Array.isArray(meta[i].reservationOrderIds) ? meta[i].reservationOrderIds : [];
        for (var ri = 0; ri < reservedIds.length; ri++) if (parseInt(reservedIds[ri] || 0, 10) === id && meta[i].status !== 'RESOLVED') return true;
    }
    var unknown = STATE.unknownPickMeta || [];
    for (var u = 0; u < unknown.length; u++) {
        var unknownMeta = unknown[u] || {};
        if (parseInt(unknownMeta.orderId || 0, 10) === id) return true;
        var unknownGroupIds = Array.isArray(unknownMeta.reservationOrderIds) ? unknownMeta.reservationOrderIds : [];
        for (var ug = 0; ug < unknownGroupIds.length; ug++) if (parseInt(unknownGroupIds[ug] || 0, 10) === id) return true;
    }
    var batches = STATE.pickBatches || {};
    for (var batchId in batches) {
        var batch = batches[batchId];
        if (!batch || !Array.isArray(batch.items)) continue;
        for (var j = 0; j < batch.items.length; j++) {
            if (parseInt(batch.items[j].orderId || 0, 10) === id &&
                batch.items[j].status !== 'SUCCESS' && batch.items[j].status !== 'FAILED' &&
                batch.items[j].status !== 'NOT_SENT') return true;
        }
    }
    return false;
}


function applyAgentPrefs(data) {
    if(!data||typeof data!=='object')return;
    if(STATE.pickRecoveryStatus!=='ready')STATE.pendingHostPrefs=data;
    var wasEnabled = CONFIG.enabled !== false;
    var oldMode=String(CONFIG.activeMode||'single');
    var oldFilterSignature=JSON.stringify(CONFIG.filterProfiles||{})+'|'+JSON.stringify(CONFIG.commonFilter||{});
    for(var k in data)CONFIG[k]=data[k];
    var newMode=String(CONFIG.activeMode||'single');
    if(newMode!=='single'&&newMode!=='server'&&newMode!=='cluster'){newMode='single';CONFIG.activeMode='single';}
    if(CONFIG.serverPickMethod!=='batch'&&CONFIG.serverPickMethod!=='mpick')CONFIG.serverPickMethod='batch';
    var newFilterSignature=JSON.stringify(CONFIG.filterProfiles||{})+'|'+JSON.stringify(CONFIG.commonFilter||{});
    var modeChanged=oldMode!==newMode, filtersChanged=oldFilterSignature!==newFilterSignature;
    if(modeChanged){STATE.modeSwitchGuard=1;STATE.lastOrderUISnapshot='';STATE.lastOrderSnapshotSignature='';
        logEvent('WARNING','MODE.CHANGED','Đã chuyển chế độ; khóa gửi PICK một chu kỳ refresh',{from:oldMode,to:newMode,auto_enabled:isModeAutoPickEnabled()});}
    // A live filter edit must update the visible feed/recommendations immediately,
    // but this path is display-only: never invokes processOrderList or sends PICK.
    if((filtersChanged||modeChanged)&&Array.isArray(STATE.latestOrders)){
        STATE.lastOrderUISnapshot='';STATE.lastOrderSnapshotSignature='';
        if(newMode==='cluster')runSmartClusterAnalysis(STATE.latestOrders,true);
        else if(oldMode==='cluster')sendEvent('cluster_recommendations',{recommendations:[],diagnostics:{}});
        emitModeOrderSnapshot(STATE.latestOrders);
        sendEvent('filters_applied',{mode:newMode,profile:filterProfileKeyForMode(newMode),immediate:true,dispatchTriggered:false});
        logEvent('INFO','FILTER.PROFILE_SYNCED','Đã áp dụng ngay bộ lọc của chế độ '+newMode+' lên snapshot hiện tại; không gửi PICK.',{mode:newMode,profile:filterProfileKeyForMode(newMode),filters_changed:filtersChanged});
    }
    if(!CONFIG.orderDataUploadEnabled){STATE.pendingOrderDataUpload=null;if(STATE.pendingManualRefresh!==true)clearBackgroundResumeTimer();}
    // Apply the global on/off switch immediately. Re-enable only on an explicit
    // false -> true preference transition; unrelated settings must not undo STOP.
    if (!CONFIG.enabled) {
        STATE.stopped = true;
        STATE.pendingManualRefresh = false;
        clearBackgroundResumeTimer();
        stopRefreshLoop();
    } else if (!wasEnabled) {
        STATE.stopped = false;
        if (!STATE.autoLoopStarted && getRefreshRequestTemplate()) startRefreshLoop(0);
    } else if (!STATE.stopped && !STATE.autoLoopStarted && getRefreshRequestTemplate()) {
        startRefreshLoop(0);
    }
    try { rebuildJSONModifierIndex(); } catch (e) {}
    try { rebuildBlockedURLSet(); } catch (e) {}
    try { rebuildRequestHookWatch(); } catch (e) {}
}

// ---------------------------------------------------------------------------
// Build 158: exact-URL block list. Every configured URL is compared as a whole
// string (including the query string); the legacy single blockedURL remains a
// fallback so an older preferences payload still blocks exactly one URL.
// ---------------------------------------------------------------------------
function rebuildBlockedURLSet() {
    var list = Array.isArray(CONFIG.blockedURLs) ? CONFIG.blockedURLs : [];
    var legacy = typeof CONFIG.blockedURL === 'string' ? CONFIG.blockedURL.trim() : '';
    if (!list.length && legacy) list = [legacy];
    var set = Object.create(null), count = 0;
    for (var i = 0; i < list.length; i++) {
        var url = typeof list[i] === 'string' ? list[i].trim() : '';
        if (!url || set[url]) continue;
        set[url] = true;
        count++;
    }
    STATE.blockedURLSet = count ? set : null;
}

function applyRequestURLBlock(url, req, args) {
    var set = STATE.blockedURLSet;
    if (!set || !Object.prototype.hasOwnProperty.call(set, url)) return false;
    try {
        var blockedReq = req.mutableCopy();
        var blockedNSURL = ObjC.classes.NSURL.URLWithString_(ObjC.classes.NSString.stringWithString_('autopick-blocked://exact-url'));
        blockedReq.setURL_(blockedNSURL);
        args[2] = blockedReq.handle;
        sendLog('[URL BLOCK] Đã chặn đúng URL được cấu hình: ' + url);
    } catch (blockErr) {
        sendLog('[URL BLOCK] Không thể áp dụng chặn URL: ' + String(blockErr));
    }
    return true;
}

// ---------------------------------------------------------------------------
// Build 157: JSON Response Modifier — Modify Fields only.
// Rules match the exact full request URL (including the query string) and rewrite
// only the configured fields of an already complete JSON body. The HTTP status code,
// headers, untouched fields, chunk order and callbacks are preserved. Any parse or
// validation failure leaves the original response untouched.
// ---------------------------------------------------------------------------
function jsonModifierPathSegments(key) {
    if (typeof key !== 'string') return null;
    var parts = key.split('.'), out = [];
    for (var i = 0; i < parts.length; i++) {
        var seg = parts[i].trim();
        if (!seg || seg === '__proto__' || seg === 'prototype' || seg === 'constructor') return null;
        out.push(seg);
    }
    return out.length ? out : null;
}

function jsonModifierNumberValue(raw) {
    var s = String(raw === undefined || raw === null ? '' : raw).trim();
    if (!/^[-+]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][-+]?[0-9]+)?$/.test(s)) return null;
    var n = Number(s);
    return isFinite(n) ? n : null;
}

function jsonModifierFieldFromConfig(field) {
    if (!field || typeof field !== 'object' || Array.isArray(field)) return null;
    var path = jsonModifierPathSegments(field.key);
    if (!path) return null;
    var type = String(field.type || '').toLowerCase();
    var raw = field.value === undefined || field.value === null ? '' : field.value;
    if (type === 'text') return { path: path, type: 'text', value: String(raw) };
    // Build 160: bool / null / json (any JSON value, e.g. an object or array) besides text and number.
    if (type === 'bool') {
        var flag = String(raw).trim().toLowerCase();
        if (flag === 'true') return { path: path, type: 'bool', value: true };
        if (flag === 'false') return { path: path, type: 'bool', value: false };
        return null;
    }
    if (type === 'null') return { path: path, type: 'null', value: null };
    if (type === 'json') {
        var parsed;
        try { parsed = JSON.parse(String(raw)); } catch (e) { return null; }
        return { path: path, type: 'json', value: parsed };
    }
    var number = jsonModifierNumberValue(raw);
    return number === null ? null : { path: path, type: 'number', value: number };
}

function rebuildJSONModifierIndex() {
    STATE.jsonModifierIndex = null;
    STATE.jsonModifierRuleCount = 0;
    var oldWatch = STATE.respWatch;
    STATE.respWatch = null;
    STATE.respWatchCount = 0;
    var config = CONFIG.jsonResponseModifier;
    if (!config || typeof config !== 'object' || Array.isArray(config)) return;
    if (config.mode !== undefined && String(config.mode) !== 'modify_fields' && String(config.mode) !== 'replace_body') return;
    if (!Array.isArray(config.rules)) return;
    var masterOn = config.enabled === true;
    var index = Object.create(null), watch = Object.create(null), watchCount = 0;
    for (var i = 0; i < config.rules.length; i++) {
        var rule = config.rules[i];
        if (!rule || typeof rule !== 'object' || Array.isArray(rule)) continue;
        var url = typeof rule.url === 'string' ? rule.url.trim() : '';
        if (!url) continue;
        // Every configured URL is watched so the editor can show the original (sample) response,
        // even while the rule or the master switch is off. A sample is delivered once per request.
        if (!watch[url]) { watch[url] = true; watchCount++; }
        if (!masterOn || rule.enabled === false) continue;
        if (typeof rule.body === 'string' && rule.body.length > 0) {
            // Build 159: replace the whole response body with the user's text.
            if (rule.body.length > TOOL_MAX_BODY_CHARS) continue;
            index[url] = { url: url, mode: 'replace', body: rule.body };
            continue;
        }
        if (!Array.isArray(rule.fields)) continue;
        var fields = [];
        for (var j = 0; j < rule.fields.length; j++) {
            var normalized = jsonModifierFieldFromConfig(rule.fields[j]);
            if (normalized) fields.push(normalized);
        }
        if (!fields.length) continue;
        // Exact URL only: never a host, domain or prefix match. A later duplicate
        // rule for the same URL replaces the earlier one deterministically.
        index[url] = { url: url, mode: 'fields', fields: fields };
    }
    var ruleCount = Object.keys(index).length;
    STATE.jsonModifierIndex = ruleCount ? index : null;
    STATE.jsonModifierRuleCount = ruleCount;
    if (watchCount) { STATE.respWatch = watch; STATE.respWatchCount = watchCount; }
    // Forget "sample delivered" flags of URLs that are no longer configured.
    for (var done in STATE.respSampleDone) if (!watch[done]) delete STATE.respSampleDone[done];
}

function jsonModifierRuleForURL(url) {
    if (typeof url !== 'string' || !url) return null;
    var index = STATE.jsonModifierIndex;
    if (!index) return null;
    return Object.prototype.hasOwnProperty.call(index, url) ? index[url] : null;
}

function setJSONModifierValue(root, path, value) {
    var cur = root;
    for (var i = 0; i < path.length - 1; i++) {
        var seg = path[i];
        if (Array.isArray(cur)) {
            if (!/^[0-9]+$/.test(seg)) return false;
            var ai = Number(seg);
            if (ai >= cur.length) return false;
            cur = cur[ai];
        } else if (cur && typeof cur === 'object') {
            var next = cur[seg];
            if (next === null || typeof next !== 'object') {
                // Never overwrite an existing scalar/null parent; only fill a missing path.
                if (next !== undefined && Object.prototype.hasOwnProperty.call(cur, seg)) return false;
                next = /^[0-9]+$/.test(path[i + 1]) ? [] : {};
                cur[seg] = next;
            }
            cur = next;
        } else {
            return false;
        }
    }
    if (!cur || typeof cur !== 'object') return false;
    var last = path[path.length - 1];
    if (Array.isArray(cur)) {
        if (!/^[0-9]+$/.test(last)) return false;
        var li = Number(last);
        if (li > cur.length) return false;
        cur[li] = value;
        return true;
    }
    cur[last] = value;
    return true;
}

function modifyJSONModifierDocument(root, rule) {
    if (!root || typeof root !== 'object' || !rule || !Array.isArray(rule.fields)) return 0;
    var applied = 0;
    for (var i = 0; i < rule.fields.length; i++) {
        try { if (setJSONModifierValue(root, rule.fields[i].path, rule.fields[i].value)) applied++; } catch (e) {}
    }
    return applied;
}

function modifyJSONResponseText(text, rule) {
    if (typeof text !== 'string' || !rule) return null;
    var body = text.replace(/^\uFEFF/, '');
    var trimmed = body.replace(/^\s+/, '');
    var first = trimmed.charAt(0);
    if (first !== '{' && first !== '[') return null;
    var parsed;
    try { parsed = JSON.parse(body); } catch (e) { return null; }
    if (!parsed || typeof parsed !== 'object') return null;
    if (modifyJSONModifierDocument(parsed, rule) < 1) return null;
    try { return JSON.stringify(parsed); } catch (e) { return null; }
}

function maybeModifyJSONResponseData(url, nsData) {
    var rule = jsonModifierRuleForURL(url);
    if (!rule || !nsData) return null;
    try {
        var bytes = nsData.bytes();
        if (bytes && bytes.readU8() === 0x1f && bytes.add(1).readU8() === 0x8b) {
            // A compressed body cannot be rewritten safely from the agent.
            sendLogThrottled('jsonmod-gzip:' + url, '[JSON MODIFIER] Bỏ qua response GZIP; giữ nguyên dữ liệu gốc.', 10000);
            return null;
        }
        var textObject = ObjC.classes.NSString.alloc().initWithData_encoding_(nsData, 4);
        if (!textObject) return null;
        var modified = modifyJSONResponseText(textObject.toString(), rule);
        if (modified === null) return null;
        var modifiedString = ObjC.classes.NSString.stringWithString_(modified);
        var modifiedData = modifiedString ? modifiedString.dataUsingEncoding_(4) : null;
        if (!modifiedData) return null;
        // Keep one owning reference to the replacement data until the next rewrite so
        // the callback always finishes with a live buffer.
        var owned = ObjC.classes.NSData.alloc().initWithData_(modifiedData);
        if (!owned) return null;
        if (STATE.jsonModifierLastData) {
            try { STATE.jsonModifierLastData.release(); } catch (e) {}
        }
        STATE.jsonModifierLastData = owned;
        sendLogThrottled('jsonmod:' + url, '[JSON MODIFIER] Đã sửa ' + rule.fields.length + ' trường cho URL chính xác: ' + url, 5000);
        return owned;
    } catch (e) {
        if (CONFIG.verboseLog) sendLog('[JSON MODIFIER] Không thể sửa response: ' + String(e));
        return null;
    }
}

// ---------------------------------------------------------------------------
// Build 159: Request Tool (repeater) and full-response replacement.
//
// Request Tool: the native screen lists exact URLs (CONFIG.requestHook.urls). When the app
// itself sends a request to one of them, the agent reports a sample (method, headers, body) and
// keeps a copy of the request. A "hook_send" command rebuilds that copy with the edited headers
// and body and hands it to RCTNetworking exactly like the refresh loop does; the tagged response
// is reported back ("hook_response") and is never given to any other handler.
//
// Response replace: a rule {url, enabled, body} replaces the WHOLE response body of every
// response whose full URL matches. The first data chunk of a task carries the new body, later
// chunks of the same task become empty, so the app receives exactly one complete body.
// A one-time sample of the original response is reported ("json_response_sample") for editing.
// ---------------------------------------------------------------------------
var TOOL_MAX_BODY_CHARS = 1048576;
var TOOL_RECENT_URL_MAX = 150;
var HOOK_MAX_WATCH = 32;
var HOOK_BASE_TIMEOUT_S = 15.0;
var HOOK_IDLE_FINISH_MS = 600;
var HOOK_SAMPLE_REFRESH_MS = 5000;
var RESP_SAMPLE_IDLE_MS = 700;
var RESP_DATA_CACHE_MAX = 16;

function toolURLList(raw, max) {
    var out = [], seen = Object.create(null);
    if (!Array.isArray(raw)) return out;
    for (var i = 0; i < raw.length && out.length < max; i++) {
        var u = typeof raw[i] === 'string' ? raw[i].trim() : '';
        if (!u || seen[u]) continue;
        seen[u] = true;
        out.push(u);
    }
    return out;
}

function toolNoteURL(map, url) {
    var now = Date.now(), e = map[url];
    if (e) { e.count++; e.last = now; return; }
    map[url] = { url: url, count: 1, last: now };
    var keys = Object.keys(map);
    if (keys.length > TOOL_RECENT_URL_MAX) {
        keys.sort(function (a, b) { return map[b].last - map[a].last; });
        for (var i = Math.floor(TOOL_RECENT_URL_MAX * 0.6); i < keys.length; i++) delete map[keys[i]];
    }
}

function toolRecentList(map) {
    var list = Object.keys(map).map(function (k) { return map[k]; });
    list.sort(function (a, b) { return b.last - a.last; });
    return list.slice(0, 60).map(function (e) { return { url: e.url, count: e.count, last: e.last }; });
}

function nsDictionaryToObject(dict) {
    var out = {};
    if (!dict || typeof dict.allKeys !== 'function') return out;
    var keys = dict.allKeys();
    var n = keys.count().valueOf();
    for (var i = 0; i < n; i++) {
        var k = keys.objectAtIndex_(i);
        var v = dict.objectForKey_(k);
        out[k.toString()] = (v === null || v === undefined) ? '' : v.toString();
    }
    return out;
}

function hookBodyInfo(data) {
    if (!data) return { text: '', bytes: 0, binary: false, tooLarge: false };
    var len = data.length().valueOf();
    if (len === 0) return { text: '', bytes: 0, binary: false, tooLarge: false };
    if (len > TOOL_MAX_BODY_CHARS) return { text: null, bytes: len, binary: false, tooLarge: true };
    try {
        var bytes = data.bytes();
        if (bytes && len > 1 && bytes.readU8() === 0x1f && bytes.add(1).readU8() === 0x8b) {
            return { text: null, bytes: len, binary: true, tooLarge: false };
        }
    } catch (e) {}
    var s = ObjC.classes.NSString.alloc().initWithData_encoding_(data, 4);
    if (!s) return { text: null, bytes: len, binary: true, tooLarge: false };
    return { text: s.toString(), bytes: len, binary: false, tooLarge: false };
}

function hookRefreshLocationHeader(headers) {
    // Same refresh as refreshRequestHeaders(): only the timestamp of x-foody-location changes.
    for (var k in headers) {
        if (String(k).toLowerCase() !== 'x-foody-location') continue;
        var parts = String(headers[k]).split(',');
        if (parts.length >= 4) headers[k] = parts[0] + ',' + parts[1] + ',' + parts[2] + ',' + getVietnamTimestamp();
    }
}

function rebuildRequestHookWatch() {
    STATE.hookWatch = null;
    STATE.hookWatchCount = 0;
    var config = CONFIG.requestHook;
    if (!config || typeof config !== 'object' || Array.isArray(config)) return;
    var urls = toolURLList(config.urls, HOOK_MAX_WATCH);
    if (!urls.length) { STATE.hookSamples = {}; return; }
    var set = Object.create(null);
    for (var i = 0; i < urls.length; i++) set[urls[i]] = true;
    STATE.hookWatch = set;
    STATE.hookWatchCount = urls.length;
    for (var k in STATE.hookSamples) if (!set[k]) delete STATE.hookSamples[k];
}

function hookEmitSample(url, req, slot) {
    var method = 'GET';
    try { var m = req.HTTPMethod(); if (m) method = m.toString(); } catch (e) {}
    var headers = {};
    try { headers = nsDictionaryToObject(req.allHTTPHeaderFields()); } catch (e2) {}
    var info = hookBodyInfo(req.HTTPBody());
    slot.deliveredAt = Date.now();
    sendEvent('hook_request_sample', { url: url, method: method, headers: headers, body: info.text, bodyBytes: info.bytes,
        binary: info.binary, tooLarge: info.tooLarge, at: slot.deliveredAt });
}

// Called for every request the app hands to RCTNetworking. Returns true only for the request
// that the Request Tool itself is sending (it must skip every other rule). Never throws.
function toolHandleOutgoingRequest(url, req) {
    try {
        if (STATE.hookSendingHandle && String(req.handle) === STATE.hookSendingHandle) return true;
        toolNoteURL(STATE.recentRequestURLs, url);
        if (STATE.hookPendingCount) {
            for (var pendId in STATE.hookPending) { var pend = STATE.hookPending[pendId]; if (pend && pend.url === url) pend.appSentSince = true; }
        }
        var watch = STATE.hookWatch;
        if (!watch || !Object.prototype.hasOwnProperty.call(watch, url)) return false;
        var slot = STATE.hookSamples[url], now = Date.now();
        if (slot && !slot.force && now - slot.deliveredAt < HOOK_SAMPLE_REFRESH_MS) return false;
        var copy = req.mutableCopy();
        var next = { req: copy, deliveredAt: now, force: false };
        STATE.hookSamples[url] = next;
        hookEmitSample(url, copy, next);
    } catch (e) {
        if (CONFIG.verboseLog) sendLog('[REQUEST TOOL] Không lấy được request mẫu: ' + String(e));
    }
    return false;
}

function hookResyncSamples() {
    for (var url in STATE.hookSamples) {
        var slot = STATE.hookSamples[url];
        try { if (slot && slot.req) hookEmitSample(url, slot.req, slot); } catch (e) {}
    }
}

function hookTimeoutFor(tag) { return HOOK_BASE_TIMEOUT_S + (tag / 100000); }

function hookTagFromRequest(rq) {
    // Tag (1-999) when the request carries a Request Tool timeout, -1 for another request, null if unreadable.
    try {
        if (!rq || typeof rq.timeoutInterval !== 'function') return null;
        var t = Number(rq.timeoutInterval());
        if (!isFinite(t)) return null;
        var d = t - HOOK_BASE_TIMEOUT_S;
        if (d < -0.000001 || d > 0.0100001) return -1;
        return Math.round(d * 100000);
    } catch (e) { return null; }
}

function hookTagOf(task) {
    try { return hookTagFromRequest(currentRequestForTask(task)); } catch (e) { return null; }
}

function hookNextTag() {
    for (var i = 0; i < 999; i++) {
        STATE.hookSeq = (STATE.hookSeq % 999) + 1;
        var t = STATE.hookSeq;
        if (!STATE.hookPendingByTag[t] && !STATE.hookDoneTags[String(t)]) return t;
    }
    return 0;
}

function hookPendingForURL(url) {
    for (var id in STATE.hookPending) if (STATE.hookPending[id] && STATE.hookPending[id].url === url) return STATE.hookPending[id];
    return null;
}

function hookFinish(p, error) {
    if (!p || p.done) return;
    p.done = true;
    safeClearTimeout(p.idleTimer);
    safeClearTimeout(p.timeoutTimer);
    delete STATE.hookPending[p.id];
    delete STATE.hookPendingByTag[p.tag];
    STATE.hookPendingCount = Math.max(0, STATE.hookPendingCount - 1);
    memSet('hookDoneTags', String(p.tag), 1);
    if (p.taskKey) {
        delete STATE.hookPendingByTask[p.taskKey];
        memSet('hookDoneTasks', p.taskKey, 1);
    }
    var err = error || null;
    var body = p.chunks.join('');
    if (!err && !body.length && p.rawBytes > 0) {
        // Data arrived but nothing could be decoded (gzip > 512 KB, corrupt gzip, brotli or non-UTF-8).
        err = 'Đã nhận ' + p.rawBytes + ' byte nhưng không giải mã được (nén > 512 KB, gzip hỏng, brotli hoặc không phải UTF-8).';
    }
    if (err === 'timeout') {
        sendLog('[REQUEST TOOL] Hết thời gian chờ ' + p.url + ' · taskBound=' + (p.taskKey ? 'yes' : 'no') +
            ' · rawBytes=' + p.rawBytes + ' · gửi lúc +' + (Date.now() - p.startedAt) + 'ms');
    }
    sendEvent('hook_response', { requestId: p.id, url: p.url, finalUrl: p.finalURL || p.url, status: p.status || 0,
        headers: p.headers || {}, body: body, truncated: !!p.truncated,
        durationMs: Date.now() - p.startedAt, error: err });
}

function hookAppendResponse(p, s) {
    if (!p || p.done || typeof s !== 'string') return;
    var room = TOOL_MAX_BODY_CHARS - p.size;
    if (room <= 0) p.truncated = true;
    else {
        if (s.length > room) { s = s.substring(0, room); p.truncated = true; }
        p.chunks.push(s);
        p.size += s.length;
    }
    if (!p.truncated && looksComplete(s)) {
        try { JSON.parse(p.chunks.join('').replace(/^\uFEFF/, '')); hookFinish(p, null); return; } catch (e) {}
    }
    safeClearTimeout(p.idleTimer);
    p.idleTimer = setTimeout(function () { hookFinish(p, null); }, HOOK_IDLE_FINISH_MS);
}

function hookResponseHeaders(task) {
    try {
        var r = task.response();
        if (r && typeof r.allHeaderFields === 'function') return nsDictionaryToObject(r.allHeaderFields());
    } catch (e) {}
    return {};
}

// A response whose tag cannot be read (null) may still be ours when exactly one tool request for that
// URL is pending, is not bound to a task yet, and the app itself has not sent the same URL since.
function hookFallbackPending(url) {
    var found = null;
    for (var id in STATE.hookPending) {
        var c = STATE.hookPending[id];
        if (!c || c.done || c.url !== url || c.taskKey || c.appSentSince) continue;
        if (found) return null;
        found = c;
    }
    return found;
}

function hookBindTask(p, key) {
    if (!p || !key || p.taskKey) return;
    p.taskKey = key;
    STATE.hookPendingByTask[key] = p;
}

// Response callback: returns true when the chunk belongs to a Request Tool request (pending or
// recently finished); such chunks are never passed to the order-list/PICK/assignment handlers.
// Matching order: (1) task bound when RCTHTTPRequestHandler created it, (2) timeout tag on the task's
// request, (3) single pending request for this URL when the tag is unreadable.
function hookToolChunk(url, st, task, data) {
    try {
        if (!STATE.hookPendingCount && !memSize('hookDoneTags') && !memSize('hookDoneTasks')) return false;
        var key = pickTaskKey(task);
        var p = key ? STATE.hookPendingByTask[key] : null;
        if (!p) {
            if (key && STATE.hookDoneTasks[key]) return true;
            var tag = hookTagOf(task);
            if (tag !== null && tag >= 1) {
                p = STATE.hookPendingByTag[tag];
                if (!p) return !!STATE.hookDoneTags[String(tag)];
            } else if (tag === null) {
                p = hookFallbackPending(url);
            }
            if (!p) return false;
            hookBindTask(p, key);
        }
        if (p.done) return true;
        var n = 0;
        try { n = data ? data.length().valueOf() : 0; } catch (e0) {}
        p.rawBytes += n;
        if (!p.headers) { p.status = st; p.headers = hookResponseHeaders(task); p.finalURL = url; }
        if (data) {
            p.pendingDecode++;
            decodeDataToString(data, function (s) { p.pendingDecode = Math.max(0, p.pendingDecode - 1); hookAppendResponse(p, s); });
            // decodeDataToString drops undecodable data silently; make sure the tool still reports something.
            if (!p.idleTimer) p.idleTimer = setTimeout(function () { hookFinish(p, null); }, 2500);
        }
        return true;
    } catch (e) { return false; }
}

// Called by the completion hook (didComplete/didFinish...) so empty bodies, HTTP errors and network
// errors are reported immediately instead of waiting for the tool timeout.
function hookTaskCompleted(task, errText) {
    try {
        if (!STATE.hookPendingCount) return;
        var key = pickTaskKey(task);
        var p = key ? STATE.hookPendingByTask[key] : null;
        if (!p) {
            var tag = hookTagOf(task);
            if (tag !== null && tag >= 1) p = STATE.hookPendingByTag[tag];
        }
        if (!p || p.done) return;
        hookBindTask(p, key);
        if (!p.headers) {
            try {
                var r = task.response();
                if (r && typeof r.statusCode === 'function') { p.status = Number(r.statusCode().valueOf()); p.finalURL = r.URL().absoluteString().toString(); }
            } catch (e1) {}
            p.headers = hookResponseHeaders(task);
        }
        p.completeError = errText || null;
        safeClearTimeout(p.idleTimer);
        p.idleTimer = setTimeout(function () { hookFinish(p, p.completeError); }, p.pendingDecode > 0 ? 1500 : 150);
    } catch (e) {}
}

function hookErrorText(ptr) {
    try {
        if (!ptr || ptr.isNull()) return null;
        var err = new ObjC.Object(ptr);
        if (!err.isKindOfClass_(ObjC.classes.NSError)) return null;
        return String(err.localizedDescription().toString()) + ' (' + String(err.code().valueOf()) + ')';
    } catch (e) { return 'Lỗi mạng'; }
}

// Bind the task that RCTHTTPRequestHandler creates for a pending tool request to that request, using the
// request object itself (tag in its timeout, or the exact pointer we sent). This does not depend on the
// response-side task exposing currentRequest/originalRequest.
function installHookTaskBindingHook() {
    if (STATE.hookTaskBindingInstalled) return true;
    try {
        var C = ObjC.classes.RCTHTTPRequestHandler;
        var m = C && C['- sendRequest:withDelegate:'];
        if (!m || !m.implementation) return false;
        Interceptor.attach(m.implementation, {
            onEnter: function (args) {
                this.hookRec = null;
                try {
                    if (!STATE.hookPendingCount) return;
                    var rq = new ObjC.Object(args[2]);
                    var ptr = String(args[2]);
                    var tag = hookTagFromRequest(rq);
                    var rec = (tag !== null && tag >= 1) ? STATE.hookPendingByTag[tag] : null;
                    if (!rec) {
                        for (var id in STATE.hookPending) {
                            var c = STATE.hookPending[id];
                            if (c && !c.done && c.reqHandle && c.reqHandle === ptr) { rec = c; break; }
                        }
                    }
                    if (rec && !rec.done) this.hookRec = rec;
                } catch (e) { this.hookRec = null; }
            },
            onLeave: function (retval) {
                try {
                    var rec = this.hookRec;
                    if (!rec || rec.done || !retval || retval.isNull()) return;
                    hookBindTask(rec, pickTaskKey(new ObjC.Object(retval)));
                } catch (e) {}
            }
        });
        STATE.hookTaskBindingInstalled = true;
        return true;
    } catch (e) { return false; }
}

// Completion callbacks of the Shopee networking handler (names discovered at runtime, best effort).
function installHookCompletionHook() {
    if (STATE.hookCompletionHookInstalled) return true;
    try {
        var H = ObjC.classes.RCTHTTPRequestHandler;
        if (!H) return false;
        var names = [];
        try { names = H.$ownMethods || []; } catch (e0) { names = []; }
        var attached = 0;
        names.forEach(function (name) {
            try {
                if (!/^- shpNetworkingModule:shpRequest:did(Complete|Finish|Fail)/.test(name)) return;
                var method = H[name];
                if (!method || !method.implementation) return;
                var colons = name.split(':').length - 1;
                var hasError = colons >= 3 && /Error:?$/.test(name);
                Interceptor.attach(method.implementation, {
                    onEnter: function (args) {
                        try {
                            var hTask = new ObjC.Object(args[3]);
                            var hErr = hasError ? hookErrorText(args[4]) : null;
                            if (STATE.hookPendingCount) hookTaskCompleted(hTask, hErr);
                        } catch (e) {}
                    }
                });
                attached++;
            } catch (e1) {}
        });
        if (attached > 0) STATE.hookCompletionHookInstalled = true;
        if (CONFIG.verboseLog) sendLog('[REQUEST TOOL] Hook hoàn tất request: ' + attached + ' selector.');
        return attached > 0;
    } catch (e) { return false; }
}

function hookSendRequest(message) {
    var id = String(message && message.requestId !== undefined ? message.requestId : '');
    var url = message && typeof message.url === 'string' ? message.url : '';
    function reject(reason) {
        sendEvent('hook_send_rejected', { requestId: id, url: url, reason: reason });
        return false;
    }
    if (!id || !url) return reject('Thiếu mã request hoặc URL.');
    if (STATE.disposed) return reject('Agent đang dừng.');
    if (!STATE.hookWatch || !Object.prototype.hasOwnProperty.call(STATE.hookWatch, url)) return reject('URL chưa nằm trong danh sách theo dõi của agent.');
    var slot = STATE.hookSamples[url];
    if (!STATE.networkingObj) return reject('Chưa bắt được kênh mạng của app trong phiên này; hãy thao tác bất kỳ trong Foody (ví dụ làm mới danh sách) rồi gửi lại.');
    // Build 160: a saved request (method + headers + body stored by the native screen) can be sent again after the
    // app was restarted. When the agent holds no in-memory sample for this URL the request is built from scratch.
    var sendMethod = typeof message.method === 'string' ? message.method.trim().toUpperCase() : '';
    if (!/^[A-Z]{3,10}$/.test(sendMethod)) sendMethod = '';
    if (!(slot && slot.req) && !sendMethod) return reject('Chưa có request mẫu (hoặc phương thức đã lưu) cho URL này; hãy thao tác trong app để app gửi request tới URL này.');
    if (hookPendingForURL(url)) return reject('Request trước của URL này vẫn đang chờ phản hồi.');
    var body = typeof message.body === 'string' ? message.body : '';
    if (body.length > TOOL_MAX_BODY_CHARS) return reject('Body lớn hơn 1 MB.');
    var headers = {};
    if (message.headers && typeof message.headers === 'object' && !Array.isArray(message.headers)) {
        for (var hk in message.headers) {
            if (!Object.prototype.hasOwnProperty.call(message.headers, hk)) continue;
            var name = String(hk).trim();
            if (!name || /[\r\n:]/.test(name)) continue;
            headers[name] = String(message.headers[hk]).replace(/[\r\n]+/g, ' ');
        }
    }
    delete headers['Content-Length']; delete headers['content-length'];
    if (message.refreshTimestamp) hookRefreshLocationHeader(headers);
    var tag = hookNextTag();
    if (!tag) return reject('Không còn mã theo dõi trống; thử lại sau vài giây.');
    var p = { id: id, tag: tag, url: url, startedAt: Date.now(), chunks: [], size: 0, truncated: false,
              status: 0, headers: null, finalURL: '', done: false, idleTimer: null, timeoutTimer: null,
              taskKey: '', reqHandle: '', rawBytes: 0, pendingDecode: 0, appSentSince: false, completeError: null };
    STATE.hookPending[id] = p;
    STATE.hookPendingByTag[tag] = p;
    STATE.hookPendingCount++;
    p.timeoutTimer = setTimeout(function () { hookFinish(p, 'timeout'); }, Math.round(HOOK_BASE_TIMEOUT_S * 1000) + 1500);
    ObjC.schedule(ObjC.mainQueue, function () {
        try {
            if (p.done || STATE.disposed) return;
            var cp;
            if (slot && slot.req) {
                cp = slot.req.mutableCopy();
            } else {
                var nsUrl = ObjC.classes.NSURL.URLWithString_(url);
                if (!nsUrl) throw new Error('URL không hợp lệ');
                cp = ObjC.classes.NSMutableURLRequest.requestWithURL_(nsUrl).mutableCopy();
                cp.setHTTPMethod_(sendMethod);
            }
            var dict = ObjC.classes.NSMutableDictionary.alloc().init();
            for (var k in headers) dict.setObject_forKey_(headers[k], k);
            cp.setAllHTTPHeaderFields_(dict);
            if (body.length > 0) {
                var data = ObjC.classes.NSString.stringWithString_(body).dataUsingEncoding_(4);
                if (!data) throw new Error('Không mã hóa được body thành UTF-8');
                cp.setHTTPBody_(data);
                cp.setValue_forHTTPHeaderField_(String(data.length().valueOf()), 'Content-Length');
            } else {
                cp.setHTTPBody_(NULL);
            }
            try { cp.setTimeoutInterval_(hookTimeoutFor(tag)); } catch (te) {}
            STATE.hookSendingHandle = String(cp.handle);
            p.reqHandle = STATE.hookSendingHandle;
            try {
                STATE.networkingObj.sendRequest_responseType_incrementalUpdates_responseSender_(cp, 'text', false, getEmptyResponseBlock());
            } finally {
                STATE.hookSendingHandle = '';
            }
            sendLogThrottled('hook-sent:' + url, '[REQUEST TOOL] Đã gửi request đã sửa tới: ' + url, 1000);
        } catch (e) {
            STATE.hookSendingHandle = '';
            hookFinish(p, 'Không gửi được request: ' + String(e));
        }
    });
    return true;
}

function respArmCapture(url) {
    if (typeof url !== 'string' || !url) return;
    delete STATE.respSampleDone[url];
    if (!STATE.respWatch) STATE.respWatch = Object.create(null);
    if (!STATE.respWatch[url]) { STATE.respWatch[url] = true; STATE.respWatchCount++; }
}

function respDeliverSample(url, key, meta) {
    var entry = STATE.respSampleBuffers[key];
    safeClearTimeout(STATE.respSampleTimers[key]);
    delete STATE.respSampleTimers[key];
    memDelete('respSampleBuffers', key);
    if (!entry || STATE.respSampleDone[url]) return;
    var text = bufferText(entry);
    if (!text.length) return;
    STATE.respSampleDone[url] = true;
    sendEvent('json_response_sample', { url: url, status: meta.status, headers: meta.headers, body: text, at: Date.now() });
}

function respCaptureChunk(url, st, task, data) {
    var key = url + '#' + pickTaskKey(task);
    var meta = { status: st, headers: hookResponseHeaders(task) };
    decodeDataToString(data, function (s) {
        if (STATE.respSampleDone[url]) return;
        var entry = bufferAppend('respSampleBuffers', key, s);
        if (!entry) {
            STATE.respSampleDone[url] = true;
            sendEvent('json_response_sample', { url: url, status: st, headers: meta.headers, body: null, error: 'Response lớn hơn 1 MB; không thể lấy mẫu.', at: Date.now() });
            return;
        }
        if (bufferLooksComplete(entry)) {
            try { JSON.parse(bufferText(entry).replace(/^\uFEFF/, '')); respDeliverSample(url, key, meta); return; } catch (e) {}
        }
        safeClearTimeout(STATE.respSampleTimers[key]);
        STATE.respSampleTimers[key] = setTimeout(function () { respDeliverSample(url, key, meta); }, RESP_SAMPLE_IDLE_MS);
    });
}

function respOwnedData(text) {
    var cached = STATE.respDataCache[text];
    if (cached) return cached;
    var str = ObjC.classes.NSString.stringWithString_(text);
    var d = str ? str.dataUsingEncoding_(4) : null;
    if (!d) return null;
    var owned = ObjC.classes.NSData.alloc().initWithData_(d);
    if (!owned) return null;
    var keys = Object.keys(STATE.respDataCache);
    if (keys.length >= RESP_DATA_CACHE_MAX) delete STATE.respDataCache[keys[0]];   // JS reference only; no release while a callback may still read it
    STATE.respDataCache[text] = owned;
    return owned;
}

function respEmptyData() {
    if (!STATE.respEmptyData) STATE.respEmptyData = ObjC.classes.NSData.alloc().init();
    return STATE.respEmptyData;
}

// First chunk of a task -> the configured body, later chunks of the same task -> empty data.
function respReplaceChunk(rule, url, task) {
    var key = pickTaskKey(task) + '|' + url;
    if (STATE.respReplaceTasks[key]) return respEmptyData();
    var owned = respOwnedData(rule.body);
    if (!owned) return null;
    memSet('respReplaceTasks', key, 1);
    sendLogThrottled('jsonmod:' + url, '[JSON MODIFIER] Đã thay toàn bộ response bằng bản sửa cho URL chính xác: ' + url, 5000);
    return owned;
}

// Called for every response chunk with data. Returns replacement NSData or null (keep original).
function toolProcessResponseChunk(url, st, task, data) {
    try {
        if (STATE.respWatch && Object.prototype.hasOwnProperty.call(STATE.respWatch, url) && !STATE.respSampleDone[url]) {
            respCaptureChunk(url, st, task, data);
        }
        var rule = STATE.jsonModifierIndex ? jsonModifierRuleForURL(url) : null;
        if (!rule) return null;
        if (rule.mode === 'replace') return respReplaceChunk(rule, url, task);
        return maybeModifyJSONResponseData(url, data);
    } catch (e) {
        if (CONFIG.verboseLog) sendLog('[JSON MODIFIER] Không thể xử lý response: ' + String(e));
        return null;
    }
}

function isToolMessageType(type) {
    return type === 'hook_send' || type === 'hook_resync' || type === 'json_capture' || type === 'tool_recent_urls';
}

function toolHandleMessage(message) {
    var type = message.type;
    if (type === 'hook_send') hookSendRequest(message);
    else if (type === 'hook_resync') hookResyncSamples();
    else if (type === 'json_capture') respArmCapture(message.url);
    else if (type === 'tool_recent_urls') {
        var kind = message.kind === 'response' ? 'response' : 'request';
        sendEvent('tool_recent_urls', { kind: kind, urls: toolRecentList(kind === 'response' ? STATE.recentResponseURLs : STATE.recentRequestURLs) });
    }
}

function disposeToolState() {
    for (var id in STATE.hookPending) { var p = STATE.hookPending[id]; if (p) { safeClearTimeout(p.idleTimer); safeClearTimeout(p.timeoutTimer); p.done = true; } }
    STATE.hookPending = {}; STATE.hookPendingByTag = {}; STATE.hookPendingByTask = {}; STATE.hookDoneTasks = {}; STATE.hookPendingCount = 0; STATE.hookSamples = {};
    for (var k in STATE.respSampleTimers) safeClearTimeout(STATE.respSampleTimers[k]);
    STATE.respSampleTimers = {};
}

function processOrderList(input, own) {
    var publishOrders=null;
    if (own) { if (finishRefreshRequest(own, 'completed')) STATS.refreshCompleted++; }
    try {
        var json=(typeof input==='string')?JSON.parse(input):input;input=null;if(!json)return;
        if(json.code===undefined||String(json.code)==='0')clearRefreshBackoff();else STATE.consecutive503=0;
        var orders=json.data&&json.data.orders;
        if(json.code!==undefined&&String(json.code)!=='0')orders=[];
        if(!Array.isArray(orders)||orders.length===0){STATE.latestOrders=[];STATE.lastOrderReceivedAt=Date.now();STATE.lastOrderUISnapshot='';STATE.lastOrderSnapshotSignature='';
            // Empty feed lặp 300ms/lần là nguồn spam event chính khi treo máy lâu.
            if(!STATE.emptyOrderListSent){STATE.emptyOrderListSent=true;if((CONFIG.activeMode||'single')==='cluster')sendEvent('cluster_recommendations',{recommendations:[],diagnostics:{}});sendEvent('order_snapshot',{mode:CONFIG.activeMode||'single',items:[],totalCount:0,mechanism:'',empty:true});}
            sendLogThrottled('refresh-empty','[REFRESH] Response hợp lệ nhưng không có đơn hàng.',10000);return;}
        STATE.emptyOrderListSent=false;
        STATE.latestOrders=orders; STATE.lastOrderReceivedAt=Date.now();
        sendLogThrottled('refresh-parsed','[REFRESH] Đã parse danh sách đơn từ response.',5000);
        var mode=String(CONFIG.activeMode||'single');if(mode!=='single'&&mode!=='server'&&mode!=='cluster')mode='single';
        // Preserve the complete feed even on every early return. Compute the
        // display-only snapshot after the decision/handoff has been scheduled.
        publishOrders=orders;
        if(mode==='cluster')runSmartClusterAnalysis(orders,false);
        if(!CONFIG.enabled||STATE.stopped)return;

        var bestOrder=null,bestScore=-1,bestSource=mode,singleCandidates=[];
        if(mode==='single'){
            // Both independent and individually selectable server members use
            // the same validated rows and existing per-ID Batch mechanism.
            // No changes to server response handling or reservation checks.
            var singleRows=buildSingleDisplay(orders,buildDisplayReservationIndex()),singleById=Object.create(null),singleSeen=Object.create(null);
            singleRows.forEach(function(row){singleById[row.orderId]=row;});
            for(var si=0;si<orders.length;si++){
                var parent=orders[si],singleDos=parent&&parent.delivery_orders;
                if(!Array.isArray(singleDos)||!singleDos.length)continue;
                for(var sd=0;sd<singleDos.length;sd++){
                    var singleDelivery=singleDos[sd]||{},singleId=Number(singleDelivery.delivery_order_id),row=singleById[singleId];
                    if(!row||!row.autoEligible||smartMemberHardSafety(parent,singleDelivery)){
                        verboseOrderReject(parent,[singleDelivery],row&&(row.filterReason||row.safetyReasons.join(' · '))||'Đơn không đủ điều kiện tự động',singleId||('single:'+si+':'+sd));continue;
                    }
                    if(singleSeen[singleId]||row.fromServerGroup!==smartValidGroup(parent))continue;
                    singleSeen[singleId]=true;
                    singleCandidates.push({delivery:singleDelivery,row:row});
                }
            }
            singleCandidates.sort(function(a,b){return b.row.singleMatchPrice-a.row.singleMatchPrice||a.row.orderId-b.row.orderId;});
            if(singleCandidates.length){
                var top=singleCandidates[0],r=top.row;
                // Notification-only representation of the actual selected member,
                // never the whole group's fee, IDs, distance or direction.
                bestOrder={delivery_orders:[top.delivery],total_earnings_amount:r.singleMatchPrice,delivery_distance:r.distanceMeters,
                    orders:r.singleMatchCOD===null?[]:[{cod_amount:r.singleMatchCOD}]};
                bestOrder.__singleMatchRows=singleCandidates.map(function(entry){return entry.row;});
                bestOrder.__singleAutoEnabled=isModeAutoPickEnabled();
                bestScore=r.singleMatchPrice;bestSource='single';
            }
        } else if(mode==='server'){
            for(var i=0;i<orders.length;i++){
                var o=orders[i],dos=o&&o.delivery_orders;
                if(!Array.isArray(dos)||!dos.length){verboseOrderReject(o,dos,'Không có delivery_orders','missing:'+i);continue;}
                var isGroup=smartValidGroup(o);
                if(!isGroup)continue;
                var safe=true;
                for(var m=0;m<dos.length;m++){
                    var d=dos[m]||{},id=parseInt(d.delivery_order_id||0,10);
                    if(!(id>0)||parseInt(d.driver_id||o.driver_id||0,10)>0||parseInt(d.order_status||o.order_status||0,10)===200||isPickOrderReserved(id)){safe=false;break;}
                }
                if(!safe){verboseOrderReject(o,dos,'Thiếu ID/đã có tài xế/status=200/đang reservation',dos[0]&&dos[0].delivery_order_id||('idx:'+i));continue;}
                var reason=checkOrder(o,mode);
                if(reason){verboseOrderReject(o,dos,reason,dos[0].delivery_order_id||('idx:'+i));continue;}
                var sc=orderShippingFee(o);
                if(bestOrder===null||sc>bestScore){bestOrder=o;bestScore=sc;bestSource=mode==='server'?'server_group':'single';}
            }
        } else {
            var recs=SMART_CLUSTER_CACHE.recommendations||[];
            if(recs.length){bestOrder=buildSmartClusterPickCandidate(orders);if(bestOrder){bestScore=bestOrder.__totalShippingFee;bestSource='smart_cluster';}}
            if(!bestOrder)sendLogThrottled('cluster-no-auto-candidate','[SMART CLUSTER] Không có tổ hợp còn khả dụng; không rơi về Single/Server.',15000);
        }

        if(bestOrder){
            var deliveries=bestOrder.delivery_orders||[],ids=deliveries.map(function(d){return parseInt(d.delivery_order_id||0,10);}).filter(function(id){return id>0;});
            var isLocal=bestOrder.__smartClusterLocal===true,isServer=mode==='server';
            var key=mode==='single'?'single-match:'+singleCandidates.map(function(entry){return entry.row.orderId;}).sort(function(a,b){return a-b;}).join(','):(isLocal?'smart-cluster:'+ids.slice().sort(function(a,b){return a-b;}).join(','):(isServer?String(bestOrder.pre_group_code):String(ids[0])));
            if(!STATE.notifiedIds[key]){memSet('notifiedIds',key,true);sendEvent('match',{order:Object.assign({},bestOrder,{__orderDirection:orderDirectionForParent(bestOrder),__orderEndpoints:isLocal?null:(function(){var details=orderRouteDetails(bestOrder);return {pickup:details.pickup,dropoff:details.dropoff};})(),__notificationRows:mode==='single'?null:(function(){var map=notificationMemberMap(bestOrder,bestOrder.__smartClusterRecommendation);return ids.map(function(id){return map[id]||{orderId:id};});})(),__notificationAutoEnabled:isModeAutoPickEnabled()}),source:bestSource,mode:mode,mechanism:mode==='single'?'Batch':(mode==='server'?(CONFIG.serverPickMethod==='batch'?'Batch':'MPICK'):'Cluster Batch'),filterProfile:mode});}
            var matchLogKey=JSON.stringify([mode,ids,bestScore,bestOrder.delivery_distance,bestSource,CONFIG.serverPickMethod]);
            var matchLogNow=Date.now();
            if(STATE.lastMatchLogKey!==matchLogKey||matchLogNow-Number(STATE.lastMatchLogAt||0)>=5000){
                STATE.lastMatchLogKey=matchLogKey;STATE.lastMatchLogAt=matchLogNow;
            logEvent('SUCCESS','FILTER.MATCH_SELECTED','Đã chọn ứng viên theo activeMode',{mode:mode,order_count:ids.length,order_ids:ids,earnings:bestScore,distance_m:parseInt(bestOrder.delivery_distance||0,10),source:bestSource,mechanism:mode==='single'?'Batch':(mode==='server'?(CONFIG.serverPickMethod==='batch'?'Batch':'MPICK'):'Cluster · Batch')});
            }
        } else {
            STATE.lastMatchLogKey='';
            sendLogThrottled('filter-no-match-'+mode,'[FILTER] Không có ứng viên đạt điều kiện trong chế độ '+mode+'.',10000);
        }

        // Changing mode deliberately consumes one complete refresh cycle without dispatching.
        if(STATE.modeSwitchGuard>0){STATE.modeSwitchGuard--;sendLogThrottled('mode-switch-guard','[MODE] Đã chuyển chế độ; khóa gửi PICK trong chu kỳ refresh đầu tiên.',10000);return;}
        if(!bestOrder||!isModeAutoPickEnabled())return;
        if(isPickOperationBusy()){sendLogThrottled('pick-operation-busy','[PICK] Đang có thao tác PICK khác chờ kết quả; giữ nguyên danh sách và chờ lượt tiếp theo.',5000);return;}
        var bDos=bestOrder.delivery_orders||[],pickIds=mode==='single'?singleCandidates.map(function(entry){return entry.row.orderId;}):bDos.map(function(d){return parseInt(d.delivery_order_id||0,10);}).filter(function(id){return id>0;});
        if(!pickIds.length)return;
        for(var pi=0;pi<pickIds.length;pi++)if(isPickOrderReserved(pickIds[pi]))return;
        var reservationKey=mode==='cluster'?'smart-cluster:'+pickIds.slice().sort(function(a,b){return a-b;}).join(','):(mode==='server'?String(bestOrder.pre_group_code):'single-auto-batch:'+pickIds.slice().sort(function(a,b){return a-b;}).join(','));
        if(STATE.pickedIds[reservationKey])return;
        memSet('pickedIds',reservationKey,'sent');for(var ri=0;ri<pickIds.length;ri++)memSet('pickedIds',String(pickIds[ri]),'sent');
        var direction=orderDirectionForParent(bestOrder);
        var sent=false;
        if(mode==='single'){
            var batchRows=singleCandidates.map(function(entry){return entry.row;}),priceMap=Object.create(null),details=Object.create(null);
            batchRows.forEach(function(row){if(row.totalPrice!==null)priceMap[row.orderId]=row.totalPrice;details[row.orderId]=row;});
            var commonDirection=batchRows.every(function(row){return row.direction&&row.direction.directionIndex===direction.directionIndex;})?direction:null;
            var singleBatchPrice=nullableTotal(batchRows,'totalPrice')||0;
            sendLog('📦 Single · Batch · '+pickIds.length+' đơn theo giá giảm dần');
            sent=sendPickBatch(pickIds,singleBatchPrice,'Single '+pickIds.length+' đơn',priceMap,{reservationKey:reservationKey,direction:commonDirection,source:'single_auto',mode:mode,mechanism:'Batch',memberDetails:details});
        } else if(mode==='server'&&CONFIG.serverPickMethod!=='batch'){
            // MPICK retains the complete real server group; never fall through to per-ID /pick.
            sendLog('📦 Server · MPICK · nguyên chùm '+pickIds.length+' đơn');
            sent=sendPickGroup(bestOrder.pre_group_code,pickIds,memberNumber(bestOrder.total_earnings_amount)||0,pickIds.length,{reservationKey:reservationKey,reservationOrderIds:pickIds.slice(),direction:direction,source:'server_group_auto_mpick',mode:mode,mechanism:'MPICK',orderCount:pickIds.length,notificationFees:{original:memberNumber(bestOrder.total_earnings_amount),shipping:orderShippingFee(bestOrder)}});
        } else {
            var source=mode==='cluster'?'smart_cluster_auto':'server_group_auto_batch';
            sendLog((mode==='cluster'?'🧭 Cluster · Batch':'📦 Server · Batch')+' · '+pickIds.length+' đơn · gửi /pick theo ID thật');
            sent=sendPickBatch(pickIds,memberNumber(bestOrder.total_earnings_amount)||0,(mode==='cluster'?'Cluster ':'Server ')+pickIds.length+' đơn',null,{
                reservationKey:reservationKey,splitAllCodeOnlySuccess:(mode==='server'||mode==='cluster'),source:source,
                direction:direction,memberDetails:notificationMemberMap(bestOrder,bestOrder.__smartClusterRecommendation),clusterKmPhatSinh:bestOrder.__smartClusterRecommendation?bestOrder.__smartClusterRecommendation.kmPhatSinh:null,mode:mode,mechanism:mode==='cluster'?'Cluster Batch':'Batch'});
        }
        if(!sent){memDelete('pickedIds',reservationKey);for(var ri2=0;ri2<pickIds.length;ri2++)memDelete('pickedIds',String(pickIds[ri2]));}
    } catch(e) { if(CONFIG.verboseLog)sendLog('[ORDER] Loi xu ly: '+String(e)); }
    finally {
        if(publishOrders)try { emitModeOrderSnapshot(publishOrders); }
        catch(displayError) { if(CONFIG.verboseLog)sendLogThrottled('order-ui-error','[ORDER UI] '+String(displayError),10000); }
    }
}

// ---------------------------------------------------------------------------
// Refresh loop có "generation": START tạo generation mới, STOP hủy timer đang chờ và vô hiệu hóa
// mọi callback cũ (kể cả callback đã xếp hàng trên main queue). Luôn chỉ có tối đa một timer loop.
// ---------------------------------------------------------------------------
function clearLoopTimer() {
    if (STATE.loopTimer) { safeClearTimeout(STATE.loopTimer); STATE.loopTimer = null; }
}
function scheduleLoop(gen, delay) {
    if (gen !== STATE.loopGen || STATE.disposed) return;
    clearLoopTimer();
    STATE.loopTimer = setTimeout(function () {
        STATE.loopTimer = null;
        startRCTNetworkingAutoLoad(gen);
    }, delay);
}
function stopAutoPickAfterConfirmedSuccess(source, orderId) {
    var s = String(source || 'auto');
    if (STATE.stopped) return false;
    if (s !== 'single_auto' && s !== 'server_group_auto' && s !== 'smart_cluster_auto' && s !== 'auto') return false;
    STATE.stopped = true;
    stopRefreshLoop();
    var reason = 'PICK thành công từ ' + s + (orderId ? ' · delivery_order_id ' + orderId : '') + '; đã dừng toàn bộ AutoPick';
    sendEvent('auto_stopped', { reason: reason, source: s, orderId: orderId || 0 });
    logEvent('SUCCESS', 'AUTO.STOP_AFTER_ANY_PICK_SUCCESS', reason, { source: s, order_id: orderId || 0 });
    sendLog('⏹ [AUTO STOP] ' + reason + ' — Đơn lẻ, nhóm server và Smart Cluster đều đã dừng.');
    return true;
}

function stopRefreshLoop() {
    STATE.loopGen++;                                  // vô hiệu hóa mọi callback thuộc generation cũ
    clearLoopTimer();
    STATE.autoLoopStarted = false;
    if (STATE.refreshReq) finishRefreshRequest(STATE.refreshReq, 'cancelled');
    STATE.refreshInFlight = false;
}
function startRefreshLoop(initialDelayMs) {
    clearLoopTimer();
    var gen = ++STATE.loopGen;
    STATE.autoLoopStarted = true;
    if (initialDelayMs > 0) scheduleLoop(gen, initialDelayMs);
    else startRCTNetworkingAutoLoad(gen);
    return gen;
}

function startRCTNetworkingAutoLoad(gen, manual) {
    if (gen === undefined) gen = STATE.loopGen;
    if (gen !== STATE.loopGen || STATE.disposed) return;          // callback của generation cũ: không làm gì
    if (!CONFIG.enabled || STATE.stopped) {
        STATE.autoLoopStarted = false;
        STATE.refreshInFlight = false;
        return;
    }
    if (isBackgroundOperationBlocked()) { scheduleLoop(gen, 100); return; }
    var delay = Math.max(50, parseInt(CONFIG.refreshIntervalMs || 300, 10));
    if (!CONFIG.autoRefresh && !manual) { scheduleLoop(gen, 1000); return; }
    if (!STATE.networkingObj || !getRefreshRequestTemplate()) {
        scheduleLoop(gen, 300); return;
    }
    var now = Date.now();
    // Build 148: respect HTTP 429/5xx refresh backoff without delaying PICK handoff.
    var backoffRemaining = (STATE.refreshBackoffUntil || 0) - now;
    if (backoffRemaining > 0) {
        scheduleLoop(gen, Math.max(100, Math.min(backoffRemaining, 1000)));
        return;
    }
    var active = STATE.refreshReq;
    if (active && isRefreshActive(active)) {
        if (now - active.startedAt < REFRESH_WATCHDOG_MS) {
            scheduleLoop(gen, delay);                // request trước chưa xong: KHÔNG gửi chồng
            return;
        }
        // Quá hạn: NSURLRequest đã có timeout 3s do NSURLSession thực thi, nên request thực tế đã kết thúc.
        // Đánh dấu timeout, ghi nhớ để loại response muộn, rồi mới cho phép request kế tiếp.
        if (finishRefreshRequest(active, 'timeout')) {
            STATS.timeouts++;
            sendLogThrottled('refresh-timeout', '⚠️ Refresh #' + active.id + ' không nhận phản hồi trong ' + (REFRESH_WATCHDOG_MS / 1000) + ' giây; đánh dấu timeout, response muộn (nếu có) sẽ bị bỏ.', 10000);
        }
    }
    ObjC.schedule(ObjC.mainQueue, function () {
        try {
            if (gen !== STATE.loopGen || STATE.disposed) return;      // đã STOP/START lại trong lúc chờ main queue
            var activeTemplate = getRefreshRequestTemplate();
            if (!isBackgroundOperationBlocked() && CONFIG.enabled && !STATE.stopped &&
                STATE.networkingObj && activeTemplate && !isRefreshActive(STATE.refreshReq)) {
                var r = createRefreshRequest(gen);
                try {
                    var cp = activeTemplate.mutableCopy();
                    refreshRequestHeaders(cp, activeTemplate);
                    modifyRequestInPlace(cp);
                    try { cp.setTimeoutInterval_(refreshTimeoutFor(r.id)); } catch (te) {}
                    STATE.networkingObj.sendRequest_responseType_incrementalUpdates_responseSender_(
                        cp, 'text', false, getEmptyResponseBlock());
                    sendLogThrottled('refresh-submitted', '[REFRESH] Request đã được chuyển tới RCTNetworking.', 5000);
                    STATE.refreshCount++;
                    STATS.refreshSent++;
                } catch (e) {
                    finishRefreshRequest(r, 'failed');
                    sendLogThrottled('refresh-send', '[REFRESH] Không thể gửi request refresh: ' + String(e), 10000);
                }
            }
        } catch (outer) {
            if (STATE.refreshReq) finishRefreshRequest(STATE.refreshReq, 'failed');
        }
        scheduleLoop(gen, delay);                                      // no-op nếu generation đã đổi
    });
}

function getPickRequestTemplate() {
    // Prefer the Free-Pick request. If the user only opened an assignment screen,
    // use its authenticated request as a header/context template without auto-refreshing it.
    // Restored samples keep the first pick of a new session working before any live capture.
    return STATE.savedRequest || STATE.assignmentRequest || STATE.restoredPickRequest || STATE.restoredOrderListRequest || null;
}

function getRefreshRequestTemplate() {
    return STATE.savedRequest || STATE.restoredOrderListRequest || null;
}

// This hook is called after the request has already been handed to RCTNetworking.
// It must never throw: throwing here makes the outer send-request catch falsely
// report a send failure, remove only that request's metadata, and release its ID reservation early.
function sendLiveTestSentEvent(options) {
    if (!options || !options.liveTest) return;
    try {
        sendEvent('live_test_sent', {
            kind: String(options.kind || 'free_pick'),
            endpoint: String(options.endpoint || URLS.pick),
            payload: options.payload || {},
            message: 'Request đã được chuyển tới RCTNetworking; đang chờ phản hồi máy chủ.',
            requestSubmitted: true
        });
        sendLog('[API-TEST] Request đã được chuyển tới RCTNetworking; đang chờ phản hồi máy chủ.');
    } catch (e) {
        // Logging/reporting trouble must not change the result of the network send.
        try { sendLog('[API-TEST] Không cập nhật được trạng thái gửi test: ' + String(e)); } catch (ignored) {}
    }
}

function nextPickRequestId() {
    STATE.nextPickRequestId = (parseInt(STATE.nextPickRequestId || 0, 10) + 1);
    return 'APR-' + Date.now() + '-' + STATE.nextPickRequestId;
}

function hasUnresolvedPickOperationWork() {
    if (parseInt(STATE.pendingPickResponses || 0, 10) > 0) return true;
    var lists = [STATE.pendingPickMeta, STATE.resolvingPickMeta, STATE.unknownPickMeta];
    for (var li = 0; li < lists.length; li++) {
        var list = Array.isArray(lists[li]) ? lists[li] : [];
        // A response callback temporarily lives in resolvingPickMeta while its result
        // is being committed. Keep the lock until that synchronous transaction finishes.
        if (li === 1 && list.length) return true;
        for (var mi = 0; mi < list.length; mi++) {
            var status = String((list[mi] || {}).status || '');
            if (status !== 'RESOLVED' && status !== 'SUCCESS' && status !== 'FAILED') return true;
        }
    }
    var batches = STATE.pickBatches || {};
    for (var batchId in batches) if (batches[batchId] && !batches[batchId].closed) return true;
    return false;
}

function refreshPickBusyFlag() {
    // One global PICK operation at a time, matching Build 92. An UNKNOWN is still
    // unresolved work and keeps the gate closed until a late response or operator
    // reconciliation clears it.
    var unresolved = hasUnresolvedPickOperationWork();
    if (unresolved && !STATE.pickOperationLock) {
        var first = (STATE.pendingPickMeta || [])[0] || (STATE.unknownPickMeta || [])[0] || (STATE.resolvingPickMeta || [])[0] || null;
        STATE.pickOperationLock = {
            id: first && first.pickOperationId ? String(first.pickOperationId) : 'restored-pick-lock',
            kind: first && first.batchId ? 'batch' : 'recovered',
            batchId: first && first.batchId ? String(first.batchId) : '',
            acquiredAt: first && first.createdAt ? Number(first.createdAt) : Date.now(),
            restored: true
        };
    } else if (!unresolved && STATE.pickOperationLock) {
        STATE.pickOperationLock = null;
    }
    STATE.isBusy = !!STATE.pickOperationLock || !!STATE.activeApiTestToken;
    return STATE.isBusy;
}

function isPickOperationBusy() {
    refreshPickBusyFlag();
    return !!STATE.pickOperationLock || !!STATE.activeApiTestToken;
}

function isBackgroundOperationBlocked() {
    if (STATE.pickOperationLock || STATE.activeApiTestToken) return true;
    if (parseInt(STATE.pendingPickResponses || 0, 10) > 0) return true;
    var lists = [STATE.pendingPickMeta, STATE.resolvingPickMeta, STATE.unknownPickMeta];
    for (var li = 0; li < lists.length; li++) {
        if (Array.isArray(lists[li]) && lists[li].length > 0) return true;
    }
    var batches = STATE.pickBatches || {};
    for (var batchId in batches) if (batches[batchId] && !batches[batchId].closed) return true;
    return false;
}

function clearBackgroundResumeTimer() {
    if (STATE.backgroundResumeTimer) {
        safeClearTimeout(STATE.backgroundResumeTimer);
        STATE.backgroundResumeTimer = null;
    }
}

function scheduleBackgroundResume() {
    if (STATE.backgroundResumeTimer || STATE.disposed) return;
    var pendingManual = STATE.pendingManualRefresh === true;
    var pendingUpload = !!STATE.pendingOrderDataUpload && CONFIG.orderDataUploadEnabled;
    if (!pendingManual && !pendingUpload) return;
    STATE.backgroundResumeTimer = setTimeout(function () {
        STATE.backgroundResumeTimer = null;
        if (STATE.disposed) return;
        if (!CONFIG.enabled || STATE.stopped) {
            STATE.pendingManualRefresh = false;
            return;
        }
        if (isBackgroundOperationBlocked()) { scheduleBackgroundResume(); return; }
        if (STATE.pendingManualRefresh === true) {
            STATE.pendingManualRefresh = false;
            if (STATE.networkingObj && getRefreshRequestTemplate()) {
                if (!STATE.autoLoopStarted) {
                    clearLoopTimer();
                    var resumeGen = ++STATE.loopGen;
                    STATE.autoLoopStarted = true;
                    startRCTNetworkingAutoLoad(resumeGen, true);
                } else startRCTNetworkingAutoLoad(STATE.loopGen, true);
            }
        }
        if (STATE.pendingOrderDataUpload && CONFIG.orderDataUploadEnabled) drainOrderDataUpload();
    }, 100);
}

function acquirePickOperation(kind, batchId) {
    if (STATE.pickRecoveryStatus !== 'ready') {
        logEvent(STATE.pickRecoveryStatus === 'failed' ? 'ERROR' : 'WARNING', 'PICK.OPERATION.BLOCKED_RECOVERY_MIGRATION',
            'Đã chặn request PICK vì migration UNKNOWN trong NSUserDefaults của Foody chưa được xác minh.',
            { requested_kind: String(kind || 'pick'), recovery_status: String(STATE.pickRecoveryStatus || 'pending'), recovery_attempts: parseInt(STATE.pickRecoveryAttempts || 0, 10) });
        return null;
    }
    refreshPickBusyFlag();
    if (STATE.pickOperationLock || STATE.activeApiTestToken) {
        logEvent('INFO', 'PICK.OPERATION.BLOCKED', 'Đã có một thao tác PICK đang chờ kết quả; từ chối gửi thao tác mới.', {
            requested_kind: String(kind || 'pick'), active_kind: STATE.pickOperationLock ? STATE.pickOperationLock.kind : 'api_test',
            active_batch_id: STATE.pickOperationLock ? STATE.pickOperationLock.batchId || '' : ''
        });
        return null;
    }
    var id = 'pickop-' + Date.now() + '-' + Math.floor(Math.random() * 1000000);
    STATE.pickOperationLock = { id: id, kind: String(kind || 'pick'), batchId: String(batchId || ''), acquiredAt: Date.now(), restored: false };
    STATE.isBusy = true;
    logEvent('INFO', 'PICK.OPERATION.LOCKED', 'Đã khóa PICK toàn hệ thống cho một thao tác duy nhất.', { operation_id: id, kind: String(kind || 'pick'), batch_id: String(batchId || '') });
    return id;
}

function getPickBatch(batchId) {
    if (!batchId) return null;
    return STATE.pickBatches && STATE.pickBatches[String(batchId)] ? STATE.pickBatches[String(batchId)] : null;
}

function setLegacyActiveBatch(batch) {
    STATE.activePickBatch = batch || null; // compatibility alias for older diagnostics/tests only
}

function addPickMeta(info, price, orderId, options) {
    options = options || {};
    var meta = {
        requestId: options.requestId || nextPickRequestId(),
        pickOperationId: options.pickOperationId ? String(options.pickOperationId) : '',
        batchId: options.batchId ? String(options.batchId) : '',
        info: info || 'Đơn', price: price || 0, orderId: orderId || 0,
        source: options.source ? String(options.source) : (options.liveTest ? 'live_test' : 'auto'),
        notificationFees: options.notificationFees || null,
        memberDetails: options.memberDetails && orderId && options.memberDetails[String(orderId)] ? options.memberDetails[String(orderId)] : null,
        forceNotify: !!options.forceNotify,
        skipDuplicatePickLock: !!options.skipDuplicatePickLock,
        assignmentId: options.assignmentId ? String(options.assignmentId) : '',
        reservationKey: options.reservationKey ? String(options.reservationKey) : '',
        reservationOrderIds: Array.isArray(options.reservationOrderIds) ? options.reservationOrderIds.map(function (id) { return parseInt(id || 0, 10); }).filter(function (id) { return id > 0; }) : (parseInt(orderId || 0, 10) > 0 ? [parseInt(orderId, 10)] : []),
        orderCount: parseInt(options.orderCount || 0, 10) > 0 ? parseInt(options.orderCount, 10) : 1,
        mode: options.mode ? String(options.mode) : String(CONFIG.activeMode || 'single'),
        mechanism: options.mechanism ? String(options.mechanism) : (CONFIG.activeMode === 'single' ? '/pick' : (CONFIG.activeMode === 'server' ? (CONFIG.serverPickMethod === 'batch' ? 'Batch' : 'MPICK') : 'Cluster Batch')),
        direction:options.direction||null,
        status: 'PREPARING', createdAt: Date.now(), timeoutHandle: null, timedOut: false
    };
    STATE.pendingPickMeta.push(meta);
    STATE.pickUiVersion = (STATE.pickUiVersion || 0) + 1;
    STATE.pendingPickResponses = (parseInt(STATE.pendingPickResponses || 0, 10) + 1);
    refreshPickBusyFlag();
    if (!options.deferLedgerPersist) persistPickRequestLedger();
    return meta;
}

// Build 146: HTTP bytes (URL/method/body/headers) follow Build 92. All correlation
// data stays INSIDE the Agent. Never add an AutoPick-specific HTTP header.
// A native URLSessionTask pointer is transient: the entry is scoped by its
// creation time, consumed after the first completed response, and capped in size.
function pickNativeHandleKey(object) {
    try { return object && object.handle ? String(object.handle.toString()) : ''; }
    catch (e) { return ''; }
}
function pickTaskKey(task) {
    if (task && task.__pickResponseTaskSnapshot) return String(task.pickTaskKey||'');
    var ptr = pickNativeHandleKey(task);
    if (!ptr) return '';
    var number = '';
    try { if (task && task.respondsToSelector_ && task.respondsToSelector_(ObjC.selector('taskIdentifier'))) number=String(task.taskIdentifier().valueOf()); }
    catch (ignored) {}
    return ptr + (number ? ':'+number : '');
}
function parsePickRequestBody(req) {
    if (!req) return null;
    try {
        var raw=req.HTTPBody();
        if (!raw) return null;
        var text='';
        if (typeof raw === 'string') text=raw;
        else if (typeof raw.text === 'string') text=raw.text; // source-test NSData stub
        else {
            var ns=ObjC.classes.NSString.alloc().initWithData_encoding_(raw,4);
            text=ns ? String(ns.toString()) : '';
        }
        var body=JSON.parse(text);
        if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
        return body;
    } catch(e) { return null; }
}
function pickRequestPath(req) {
    try { return req && req.URL && req.URL() ? String(req.URL().absoluteString().toString()) : ''; }
    catch (e) { return ''; }
}
function pickWireSignature(body, endpoint) {
    if (!body || typeof body !== 'object') return '';
    var url=String(endpoint || '');
    if (Object.prototype.hasOwnProperty.call(body,'delivery_order_id') && !Array.isArray(body.delivery_order_ids)) {
        if (url && url.indexOf('/free-pick/pick') < 0) return '';
        var oid=Number(body.delivery_order_id);
        return Number.isSafeInteger(oid) && oid>0 ? 'pick:'+oid : '';
    }
    if (Array.isArray(body.delivery_order_ids) && body.delivery_order_ids.length>=2 && body.pre_group_code != null) {
        if (url && url.indexOf('/free-pick/mpick') < 0) return '';
        var ids=body.delivery_order_ids.map(Number);
        if (ids.some(function(id){return !Number.isSafeInteger(id)||id<=0;})) return '';
        return 'mpick:'+JSON.stringify([String(body.pre_group_code), ids]);
    }
    return '';
}
function getMetaWireSignature(meta) {
    if (!meta) return '';
    if (String(meta.mechanism||'').toUpperCase()==='MPICK') {
        return pickWireSignature({pre_group_code:meta.preGroupCode,delivery_order_ids:meta.reservationOrderIds||[]},URLS.mpick);
    }
    return pickWireSignature({delivery_order_id:meta.orderId},URLS.pick);
}
function getUnresolvedPickMetaById(requestId) {
    var lists=[STATE.pendingPickMeta||[],STATE.unknownPickMeta||[]];
    for (var li=0;li<lists.length;li++) for(var i=0;i<lists[li].length;i++) {
        if (String(lists[li][i].requestId||'')===String(requestId||'')) return lists[li][i];
    }
    return null;
}
function findUniquePickMetaForRequest(req, requireRegistered) {
    var body=parsePickRequestBody(req), signature=pickWireSignature(body,pickRequestPath(req));
    if (!signature) return null;
    var all=(STATE.pendingPickMeta||[]).concat(STATE.unknownPickMeta||[]);
    var candidates=all.filter(function(meta) {
        return meta && (!requireRegistered || !!meta.wireRegisteredAt) &&
            getMetaWireSignature(meta)===signature &&
            String(meta.status||'')!=='RESOLVED' && String(meta.status||'')!=='FAILED' && String(meta.status||'')!=='SUCCESS';
    });
    return candidates.length===1 ? candidates[0] : null;
}
function rememberOutgoingPickRequest(req, meta, knownBody) {
    if (!req || !meta || !meta.requestId) return;
    // Correlation bookkeeping must never convert a valid Build-92 HTTP handoff
    // into a send failure merely because a bridge/stub cannot inspect NSData.
    var expected=getMetaWireSignature(meta);
    // Batch/MPICK đã biết chính xác body vừa tạo: tránh parse NSData lần hai.
    var parsed=(knownBody&&typeof knownBody==='object')?knownBody:parsePickRequestBody(req);
    var actual=parsed ? pickWireSignature(parsed,pickRequestPath(req)) : expected;
    if (!expected || (parsed && expected!==actual)) {
        logEvent('WARNING','PICK.CORRELATION.WIRE_MISMATCH','Request PICK khác metadata nội bộ; không gắn task correlation.',{request_id:meta.requestId||''});
        return false;
    }
    meta.wireRegisteredAt=Date.now();
    var key=pickNativeHandleKey(req);
    if (key) STATE.pickWireRequestBindings[key]={requestId:String(meta.requestId),signature:expected,createdAt:Date.now()};
    // The task-creation hook may be unavailable; bound the request map at each send.
    sweepPickWireBindings();
    // Keep a pick sample for the next session; headers are refreshed on every send.
    persistRequestTemplate(PICK_TEMPLATE_STORE_KEY, req, 'pick');
    return true;
}
function bindPickNetworkTask(task, req) {
    var taskKey=pickTaskKey(task);
    if (!taskKey) return false;
    var meta=null, reqKey=pickNativeHandleKey(req);
    var existing=reqKey && STATE.pickWireRequestBindings[reqKey];
    if (existing) {
        meta=getUnresolvedPickMetaById(existing.requestId);
        if (!meta || getMetaWireSignature(meta)!==existing.signature) meta=null;
    }
    if (!meta) meta=findUniquePickMetaForRequest(req,true);
    if (!meta) return false;
    STATE.pickWireTaskBindings[taskKey]={requestId:String(meta.requestId),signature:getMetaWireSignature(meta),createdAt:Date.now(),consumed:false};
    // Do not retain ObjC task/request objects in the map. Pointer reuse is
    // resolved when a new task is created and overwrites this bounded entry.
    sweepPickWireBindings();
    return true;
}
function sweepPickWireBindings() {
    var now=Date.now();
    function prune(map, max) {
        var keys=Object.keys(map||{});
        keys.forEach(function(k){if(now-Number(map[k].createdAt||0)>1800000)delete map[k];});
        keys=Object.keys(map||{});
        if(keys.length>max){keys.sort(function(a,b){return Number(map[a].createdAt||0)-Number(map[b].createdAt||0);});keys.slice(0,keys.length-max).forEach(function(k){delete map[k];});}
    }
    prune(STATE.pickWireRequestBindings,192);
    prune(STATE.pickWireTaskBindings,192);
}
function getPickTaskBinding(task) {
    var key=pickTaskKey(task);
    return key ? (STATE.pickWireTaskBindings||{})[key]||null : null;
}
function markPickTaskConsumed(task, requestId) {
    var key=pickTaskKey(task);
    if (!key) return;
    var binding=(STATE.pickWireTaskBindings||{})[key];
    if (binding && String(binding.requestId||'')===String(requestId||'')) {
        binding.consumed=true;binding.consumedAt=Date.now();
    }
}
function installPickTaskCorrelationHook() {
    if (STATE.pickTaskCorrelationHookInstalled) return true;
    try {
        var C=ObjC.classes.RCTHTTPRequestHandler;
        var m=C&&C['- sendRequest:withDelegate:'];
        if (!m || !m.implementation) return false; // body-based matching still works
        Interceptor.attach(m.implementation,{
            onEnter:function(args){try{this.pickReq=new ObjC.Object(args[2]);}catch(e){this.pickReq=null;}},
            onLeave:function(retval){
                try{if(this.pickReq && !retval.isNull())bindPickNetworkTask(new ObjC.Object(retval),this.pickReq);}catch(e){}
            }
        });
        STATE.pickTaskCorrelationHookInstalled=true;
        return true;
    } catch(e){return false;}
}

function schedulePickMetaTimeout(meta, delay) {
    if (!meta || meta.timeoutHandle) return;
    meta.timeoutHandle = setTimeout(function () {
        meta.timeoutHandle = null;
        if (meta.status === 'RESOLVED' || meta.timedOut) return;
        if (!hasPickHandoffEvidence(meta)) {
            meta.status = 'NOT_SENT';
            meta.statusDetail = 'Request chưa có bằng chứng handoff; loại khỏi UNKNOWN.';
            persistPickRequestLedger();
            return;
        }
        meta.timedOut = true;
        meta.status = 'UNKNOWN';
        meta.statusDetail = 'Timeout: chưa có response; không rõ server đã xử lý request hay chưa';
        meta.unknownAt = Date.now();
        persistPickRequestLedger();
        STATS.pickTimeouts++;
        STATS.pickHandoffUnknown++;
        var batch = getPickBatch(meta.batchId);
        if (batch && meta.orderId > 0) {
            setBatchItemStatus(meta.orderId, 'UNKNOWN', meta.statusDetail, batch.batchId);
            batch.timeoutCount = (batch.timeoutCount || 0) + 1;
            finishPickBatch(batch.batchId, true);
        } else {
            sendEvent('pick_unknown', {info:meta.info || 'Đơn hàng',orderId:meta.orderId || 0,reservationOrderIds:meta.reservationOrderIds || [],reservationKey:meta.reservationKey || '',mode:meta.mode || CONFIG.activeMode || 'single',mechanism:meta.mechanism || '',source:meta.source || 'auto',reason:meta.statusDetail,requestId:meta.requestId,batchId:meta.batchId || '',status:'UNKNOWN',handoffAt:Number(meta.handoffAt || 0),submittedAt:Number(meta.submittedAt || 0),handoffAmbiguous:!!meta.handoffAmbiguous,forceNotify:!!meta.forceNotify});
        }
        logEvent('WARNING', 'PICK.REQUEST.TIMEOUT_UNKNOWN', 'Request hết thời gian chờ; giữ reservation và khóa PICK toàn hệ thống theo Sequential Engine', {
            request_id: meta.requestId, batch_id: meta.batchId || '', order_id: meta.orderId || 0
        });
        sendLog('⚠️ [PICK UNKNOWN] ' + (meta.info || ('Đơn #' + meta.orderId)) + ' chưa có response; PICK toàn hệ thống vẫn bị khóa; riêng ID này tiếp tục được reservation.');
    }, Math.max(2500, delay || 12000));
}

function setPickMetaStatus(orderId, info, status, detail) {
    var changed = false;
    for (var i = 0; i < STATE.pendingPickMeta.length; i++) {
        var entry = STATE.pendingPickMeta[i];
        var idMatch = orderId > 0 && parseInt(entry.orderId || 0, 10) === orderId;
        var infoMatch = !orderId && info && entry.info === info;
        if (idMatch || infoMatch) {
            var nextStatus = status;
            if (status === 'UNKNOWN' && !hasPickHandoffEvidence(entry)) {
                nextStatus = 'NOT_SENT';
                entry.statusDetail = 'Request chưa có bằng chứng handoff tới RCTNetworking; không được coi là UNKNOWN.';
            } else if (detail) entry.statusDetail = String(detail);
            entry.status = nextStatus;
            if (nextStatus === 'UNKNOWN') entry.unknownAt = Date.now();
            changed = true;
        }
    }
    if (changed && status === 'UNKNOWN') STATS.pickHandoffUnknown++;
    if (changed) persistPickRequestLedger();
    return changed;
}

function markPendingPicksUnknown(reason) {
    var touchedBatches = {};
    var pending = Array.isArray(STATE.pendingPickMeta) ? STATE.pendingPickMeta.slice() : [];
    for (var i = 0; i < pending.length; i++) {
        var entry = pending[i];
        if (!entry || entry.status === 'RESOLVED' || entry.status === 'SUCCESS' || entry.status === 'FAILED') continue;
        var batch = getPickBatch(entry.batchId);
        if (!hasPickHandoffEvidence(entry)) {
            // PREPARING/QUEUED never entered RCTNetworking: mark NOT_SENT and unlock it.
            entry.status = 'NOT_SENT';
            entry.statusDetail = 'Agent dừng trước khi handoff tới RCTNetworking; request chưa được gửi.';
            if (batch && entry.orderId > 0) {
                setBatchItemStatus(entry.orderId, 'NOT_SENT', entry.statusDetail, batch.batchId);
                touchedBatches[String(batch.batchId)] = true;
            }
            if (!entry.skipDuplicatePickLock) {
                var ownedIDs = Array.isArray(entry.reservationOrderIds) ? entry.reservationOrderIds.slice() : [];
                if (parseInt(entry.orderId || 0, 10) > 0) ownedIDs.push(entry.orderId);
                for (var oi = 0; oi < ownedIDs.length; oi++) {
                    var key = String(parseInt(ownedIDs[oi] || 0, 10) || '');
                    if (key && STATE.pickedIds[key] !== 'confirmed_picked') memDelete('pickedIds', key);
                }
                if (entry.reservationKey && STATE.pickedIds[String(entry.reservationKey)] !== 'confirmed_picked') memDelete('pickedIds', String(entry.reservationKey));
            }
            removePickMeta(entry.orderId || 0, entry.info || '');
            continue;
        }
        entry.status = 'UNKNOWN';
        entry.statusDetail = String(reason || 'Đã handoff nhưng chưa nhận được response');
        entry.unknownAt = Date.now();
        var event = {info:entry.info || 'Đơn hàng',orderId:entry.orderId || 0,reservationOrderIds:entry.reservationOrderIds || [],reservationKey:entry.reservationKey || '',mode:entry.mode || CONFIG.activeMode || 'single',mechanism:entry.mechanism || '',source:entry.source || 'auto',reason:entry.statusDetail,requestId:entry.requestId,batchId:entry.batchId || '',status:'UNKNOWN',handoffAt:Number(entry.handoffAt || 0),submittedAt:Number(entry.submittedAt || 0),handoffAmbiguous:!!entry.handoffAmbiguous,forceNotify:!!entry.forceNotify};
        if (batch && entry.orderId > 0) {
            setBatchItemStatus(entry.orderId, 'UNKNOWN', entry.statusDetail, batch.batchId);
            touchedBatches[String(batch.batchId)] = true;
        } else sendEvent('pick_unknown', event);
    }
    persistPickRequestLedger();
    // A detached agent cannot deliver per-item events later. Emit the exact Batch
    // snapshot now so the native UNKNOWN ledger is durable before the script unloads.
    for (var batchId in touchedBatches) finishPickBatch(batchId, true);
}

function hasPendingPickWork() {
    if (STATE.pickOperationLock) return true;
    if (parseInt(STATE.pendingPickResponses || 0, 10) > 0) return true;
    if (Array.isArray(STATE.pendingPickMeta) && STATE.pendingPickMeta.length > 0) return true;
    if (Array.isArray(STATE.resolvingPickMeta) && STATE.resolvingPickMeta.length > 0) return true;
    if (Array.isArray(STATE.unknownPickMeta) && STATE.unknownPickMeta.length > 0) return true;
    var batches = STATE.pickBatches || {};
    for (var id in batches) if (batches[id] && !batches[id].closed) return true;
    return false;
}

function removePickMeta(orderId, info, deferLedgerPersist) {
    for (var i = STATE.pendingPickMeta.length - 1; i >= 0; i--) {
        var entry = STATE.pendingPickMeta[i];
        if ((orderId > 0 && parseInt(entry.orderId || 0, 10) === orderId) || (info && entry.info === info)) {
            if (entry.timeoutHandle) { try { clearTimeout(entry.timeoutHandle); } catch (e) {} }
            STATE.pendingPickMeta.splice(i, 1);
            STATE.pickUiVersion = (STATE.pickUiVersion || 0) + 1;
            STATE.pendingPickResponses = Math.max(0, (parseInt(STATE.pendingPickResponses || 0, 10) - 1));
            refreshPickBusyFlag();
            if (!deferLedgerPersist) persistPickRequestLedger();
            return entry;
        }
    }
    return null;
}

function finalizePickMeta(meta, outcome) {
    if (!meta) return;
    function removeFrom(list) {
        if (!Array.isArray(list)) return;
        for (var i = list.length - 1; i >= 0; i--) if (String(list[i].requestId || '') === String(meta.requestId || '')) list.splice(i, 1);
    }
    removeFrom(STATE.pendingPickMeta);
    removeFrom(STATE.resolvingPickMeta);
    removeFrom(STATE.unknownPickMeta);
    if (outcome === 'UNKNOWN' && hasPickHandoffEvidence(meta)) {
        meta.status = 'UNKNOWN';
        if (!meta.unknownAt) meta.unknownAt = Date.now();
        STATE.unknownPickMeta.push(meta);
    } else {
        meta.status = 'RESOLVED';
        meta.resolvedAt = Date.now();
    }
    STATE.pickUiVersion = (STATE.pickUiVersion || 0) + 1;
    persistPickRequestLedger();
}

function setBatchItemStatus(orderId, status, detail, batchId, responseDurationMs) {
    // Never fall back to the latest/legacy Batch alias: concurrent responses must target an exact batchId.
    var batch = getPickBatch(batchId);
    if (!batch || !Array.isArray(batch.items)) return false;
    var id = parseInt(orderId || 0, 10);
    for (var i = 0; i < batch.items.length; i++) {
        var item = batch.items[i];
        if (id > 0 && parseInt(item.orderId || 0, 10) === id) {
            var previous = item.status;
            item.status = status;
            if (detail) item.detail = String(detail);
            var metaLists = [STATE.pendingPickMeta, STATE.resolvingPickMeta, STATE.unknownPickMeta];
            for (var ml = 0; ml < metaLists.length; ml++) {
                var metaList = Array.isArray(metaLists[ml]) ? metaLists[ml] : [];
                for (var mi = 0; mi < metaList.length; mi++) {
                    var candidate = metaList[mi];
                    if (!candidate || String(candidate.requestId || '') !== String(item.requestId || '')) continue;
                    if (Number(candidate.handoffAt || 0) > 0) item.handoffAt = Number(candidate.handoffAt);
                    if (Number(candidate.submittedAt || 0) > 0) item.submittedAt = Number(candidate.submittedAt);
                    if (candidate.handoffAmbiguous) item.handoffAmbiguous = true;
                    break;
                }
            }
            if ((status === 'SUCCESS' || status === 'FAILED') && isFinite(Number(responseDurationMs)) && Number(responseDurationMs) >= 0) item.responseDurationMs = Math.round(Number(responseDurationMs));
            item.updatedAt = Date.now();
            STATE.pickUiVersion = (STATE.pickUiVersion || 0) + 1;
            if (previous !== status) {
                var level = status === 'SUCCESS' ? 'SUCCESS' : (status === 'FAILED' ? 'ERROR' : (status === 'UNKNOWN' ? 'WARNING' : 'INFO'));
                logEvent(level, 'PICK.ITEM.' + status, 'Đơn #' + id + ' chuyển trạng thái ' + previous + ' → ' + status, {
                    order_id: id, batch_id: batch.batchId, previous_status: previous, status: status, detail: detail || ''
                });
            }
            return true;
        }
    }
    return false;
}

function batchStatusCounts(batch) {
    var counts = { SUCCESS: 0, FAILED: 0, UNKNOWN: 0, NOT_SENT: 0, SUBMITTED: 0, HANDOFF: 0, QUEUED: 0, PREPARING: 0,
        CONFIRMED_PICKED: 0, CONFIRMED_NOT_PICKED: 0 };
    var items = batch && Array.isArray(batch.items) ? batch.items : [];
    for (var i = 0; i < items.length; i++) {
        var status = String(items[i].status || 'UNKNOWN');
        if (counts[status] === undefined) counts[status] = 0;
        counts[status]++;
    }
    return counts;
}

// Preflight failures count in the WebSocket UI summary, never in the
// engine's request slots, reservations, handoff loop or response correlation.
function appendWebSocketPreflightSummary(batch,summary){
    if(batch.source==='websocket_batch'&&Array.isArray(batch.webSocketPreflightSkipped)){
        summary.totalCount+=batch.webSocketPreflightSkipped.length;
        summary.notSentCount+=batch.webSocketPreflightSkipped.length;
        summary.items=summary.items.concat(batch.webSocketPreflightSkipped);
    }
}

function finishPickBatch(batchId, timedOut) {
    // Sequential engine keeps one operation active; explicit batchId remains required for safe result routing.
    var batch = getPickBatch(String(batchId || ''));
    if (!batch) return;
    var pending = 0;
    var trackedLists = [STATE.pendingPickMeta, STATE.resolvingPickMeta, STATE.unknownPickMeta];
    for (var tl = 0; tl < trackedLists.length; tl++) {
        var trackedList = Array.isArray(trackedLists[tl]) ? trackedLists[tl] : [];
        for (var pm = 0; pm < trackedList.length; pm++) {
            var trackedMeta = trackedList[pm] || {};
            if (String(trackedMeta.batchId || '') === String(batch.batchId) &&
                String(trackedMeta.status || '') !== 'RESOLVED' && String(trackedMeta.status || '') !== 'SUCCESS' && String(trackedMeta.status || '') !== 'FAILED') pending++;
        }
    }
    var splitAllMode = batch.responseMode === 'SPLIT_ALL_CODE_ONLY';
    var splitAllFailureResponses = (batch.codeOnlyFailureCount || 0) + (batch.failureCount || 0);
    var splitAllResponses = (batch.responseSuccessCount || 0) + splitAllFailureResponses;
    var splitAllComplete = splitAllMode && pending === 0 && batch.pendingResponses === 0 &&
        batch.submittedCount === batch.total && splitAllResponses === batch.total &&
        (batch.ambiguousCount || 0) === 0 && (batch.unmappedUnknownCount || 0) === 0;
    if (splitAllComplete) {
        var allSplitSuccess = (batch.responseSuccessCount || 0) === batch.total && (batch.codeOnlyFailureCount || 0) === 0;
        var allSplitFailure = splitAllFailureResponses === batch.total && (batch.responseSuccessCount || 0) === 0;
        for (var si = 0; si < batch.items.length; si++) {
            var splitItem = batch.items[si];
            if (splitItem.status === 'SUBMITTED' || splitItem.status === 'HANDOFF') {
                if (allSplitSuccess) {
                    setBatchItemStatus(splitItem.orderId, 'SUCCESS', 'SPLIT_ALL: toàn bộ request nhận Code 0; API không trả delivery_order_id riêng.', batch.batchId);
                    if (!batch.skipDuplicatePickLock) memSet('pickedIds', String(splitItem.orderId), 'confirmed_picked');
                } else if (allSplitFailure) {
                    setBatchItemStatus(splitItem.orderId, 'FAILED', 'SPLIT_ALL: toàn bộ request bị từ chối; xem responseDetails.', batch.batchId);
                    if (!batch.skipDuplicatePickLock) memDelete('pickedIds', String(splitItem.orderId));
                } else {
                    setBatchItemStatus(splitItem.orderId, 'RESULT_RECEIVED', 'SPLIT_ALL: đã nhận đủ response thành công/thất bại nhưng API không cung cấp định danh từng đơn; không gán kết quả riêng.', batch.batchId);
                }
            }
        }
        if (batch.reservationKey && !batch.skipDuplicatePickLock) {
            if (allSplitSuccess) memSet('pickedIds', String(batch.reservationKey), 'confirmed_picked');
            else if (allSplitFailure) memDelete('pickedIds', String(batch.reservationKey));
        }
    }
    // When a response is missing or cannot be counted, finalize remaining submitted
    // items as UNKNOWN only after this batch has no outstanding request slots.
    if (!splitAllComplete && pending === 0) {
        for (var fi = 0; fi < batch.items.length; fi++) {
            var finalItem = batch.items[fi];
            if (finalItem.status === 'QUEUED' || finalItem.status === 'PREPARING') {
                setBatchItemStatus(finalItem.orderId, 'NOT_SENT', finalItem.detail || 'Request chưa được handoff tới networking', batch.batchId);
            } else if (finalItem.status === 'SUBMITTED' || finalItem.status === 'HANDOFF') {
                setBatchItemStatus(finalItem.orderId, 'UNKNOWN', 'Đã kết thúc thời gian chờ nhưng không thể đối chiếu response với Delivery ID.', batch.batchId);
            }
        }
    }
    var counts = batchStatusCounts(batch);
    var summary = {
        batchId: batch.batchId, revision: (batch.summaryRevision || 0) + 1, update: !!batch.summaryEmitted,
        assignmentId: batch.assignmentId || '', source: batch.source || 'auto', mode: batch.mode || 'single', mechanism: batch.mechanism || '/pick',
        forceNotify: !!batch.forceNotify, label: batch.label, reservationKey: batch.reservationKey || '', totalCount: batch.total || batch.items.length,
        successCount: splitAllComplete ? (batch.responseSuccessCount || 0) : counts.SUCCESS,
        failureCount: splitAllComplete ? splitAllFailureResponses : counts.FAILED,
        unknownCount: splitAllComplete ? 0 : counts.UNKNOWN,
        notSentCount: counts.NOT_SENT, confirmedPickedCount: counts.CONFIRMED_PICKED, confirmedNotPickedCount: counts.CONFIRMED_NOT_PICKED,
        responseSuccessCount: batch.responseSuccessCount || 0,
        codeOnlySuccessCount: batch.codeOnlySuccessCount || 0, codeOnlyFailureCount: batch.codeOnlyFailureCount || 0,
        responseDetails: (batch.responseDetails || []).slice(0, batch.source==='websocket_batch'?500:100), failureReasons: (batch.failureReasons || []).slice(0, 100),
        unmappedSuccessCount: batch.unknownSuccessCount || 0, unmappedFailureCount: batch.unmappedFailureCount || 0,
        unmappedUnknownCount: batch.unmappedUnknownCount || 0, pendingResponseCount: pending, timedOut: !!timedOut,
        direction:batch.direction||null,totalPrice: batch.price || 0, durationMs: Math.max(0, Date.now() - (batch.startedAt || Date.now())),
        averageResponseMs: 0, maxResponseMs: 0, responseSampleCount: 0,
        items: batch.items.map(function (x) { return {orderId:x.orderId,requestId:x.requestId||'',price:x.price||0,memberDetails:x.memberDetails||null,status:x.status,detail:x.detail||'',responseDurationMs:x.responseDurationMs||0,handoffAt:Number(x.handoffAt||0),submittedAt:Number(x.submittedAt||0),handoffAmbiguous:!!x.handoffAmbiguous}; })
    };
    if(batch.source==='websocket_batch'&&Array.isArray(batch.webSocketPreflightSkipped))appendWebSocketPreflightSummary(batch,summary);
    if(batch.items.some(function(x){return !!x.memberDetails;})){
        var succeeded=batch.items.filter(function(x){return x.status==='SUCCESS'||x.status==='CONFIRMED_PICKED';});
        var verified=succeeded.map(function(x){return x.memberDetails||{};});
        summary.successfulPrice=nullableTotal(verified,'totalPrice');summary.successfulCOD=nullableNotificationCOD(verified,batch.mode==='single');
        if(batch.items.some(function(x){return x.memberDetails&&x.memberDetails.notificationUnitKey;}))summary.notificationAmounts=notificationBatchAmounts(batch.items,batch.mode==='single');
        summary.shippingAmounts=batchShippingAmounts(batch.items);
    }
    var responseSamples=[];
    for(var rs=0;rs<summary.items.length;rs++){var ri=summary.items[rs];if((ri.status==='SUCCESS'||ri.status==='FAILED')&&Number(ri.responseDurationMs)>0)responseSamples.push(Number(ri.responseDurationMs));}
    if(responseSamples.length){var responseTotal=0;for(var rsi=0;rsi<responseSamples.length;rsi++){responseTotal+=responseSamples[rsi];summary.maxResponseMs=Math.max(summary.maxResponseMs,responseSamples[rsi]);}
        summary.responseSampleCount=responseSamples.length;summary.averageResponseMs=Math.round(responseTotal/responseSamples.length);}
    batch.summaryRevision = summary.revision;
    batch.summaryEmitted = true;
    batch.lastSummary = summary;
    sendEvent('pick_batch_summary', summary);
    var hasUnknown = counts.UNKNOWN > 0 || (batch.unknownSuccessCount || 0) > 0 || (batch.unmappedUnknownCount || 0) > 0;
    var level = hasUnknown || summary.failureCount > 0 || summary.notSentCount > 0 ? 'WARNING' : (pending > 0 ? 'INFO' : 'SUCCESS');
    logEvent(level, 'PICK.BATCH.SUMMARY', 'Batch PICK đã có bản tổng kết/cập nhật', {
        batch_id: batch.batchId, revision: summary.revision, total_count: summary.totalCount,
        success_count: summary.successCount, failure_count: summary.failureCount, unknown_count: summary.unknownCount,
        not_sent_count: summary.notSentCount, pending_response_count: pending
    });
    sendLog('[PICK-BATCH ' + batch.batchId + '] ' + summary.successCount + '/' + summary.totalCount + ' SUCCESS · ' +
        summary.failureCount + ' FAILED · ' + summary.unknownCount + ' UNKNOWN · ' + summary.notSentCount + ' NOT_SENT' +
        (pending ? ' · còn ' + pending + ' response chờ/UNKNOWN' : ''));
    if (batch.reservationKey && batch.submittedCount === 0 && batch.ambiguousCount === 0) memDelete('pickedIds', batch.reservationKey);
    batch.closed = pending === 0;
    if (batch.closed) batch.closedAt = Date.now();
    if (STATE.activePickBatch && STATE.activePickBatch.batchId === batch.batchId && batch.closed) {
        var next = null;
        for (var oi = STATE.pickBatchOrder.length - 1; oi >= 0; oi--) {
            var candidate = getPickBatch(STATE.pickBatchOrder[oi]);
            if (candidate && !candidate.closed) { next = candidate; break; }
        }
        setLegacyActiveBatch(next);
    }
    prunePickBatchHistory();
    if (!STATE.stopped && (counts.SUCCESS > 0 || (splitAllComplete && (batch.responseSuccessCount || 0) > 0)) && CONFIG.stopAfterPick) {
        STATE.stopped = true;
        stopRefreshLoop();
        sendEvent('auto_stopped', {reason:'Đã có PICK thành công và cấu hình dừng sau PICK thành công đang bật'});
        sendLog('⏹ [AUTO STOP] Đã đạt điều kiện dừng Auto Pick; request đã handoff vẫn tiếp tục được theo dõi.');
    }
    refreshPickBusyFlag();
}

function prunePickBatchHistory() {
    var closed = [];
    for (var i = 0; i < STATE.pickBatchOrder.length; i++) {
        var id = STATE.pickBatchOrder[i], b = getPickBatch(id);
        if (b && b.closed) closed.push(id);
    }
    while (closed.length > 100) {
        var old = closed.shift();
        delete STATE.pickBatches[old];
        var idx = STATE.pickBatchOrder.indexOf(old);
        if (idx >= 0) STATE.pickBatchOrder.splice(idx, 1);
    }
}

function sendPickSingle(oid, price, options) {
    oid = parseInt(oid, 10); options = options || {};
    if (!(oid > 0)) return false;
    var template = getPickRequestTemplate();
    if (!STATE.networkingObj || !template) {
        if (!options.skipDuplicatePickLock) memDelete('pickedIds', String(oid));
        sendLog('❌ Chưa có request context hợp lệ để gửi pick');
        return false;
    }
    if (!options.skipDuplicatePickLock && hasTrackedPickForOrder(oid)) return false;
    var operationId = acquirePickOperation('single', '');
    if (!operationId) return false;
    options = Object.assign({}, options, { pickOperationId: operationId });
    STATE.lastPickedInfo = 'Đơn #' + oid; STATE.lastPickedPrice = price || 0;
    var meta = addPickMeta(STATE.lastPickedInfo, price, oid, options);
    logEvent('INFO', 'PICK.REQUEST.QUEUED', 'Đã chuẩn bị request PICK đơn lẻ', {order_id:oid,price:price||0,request_id:meta.requestId});
    sendLog('📤 [PICK] ' + STATE.lastPickedInfo);
    try { ObjC.schedule(ObjC.mainQueue, function () {
        var networkingCallStarted = false;
        try {
            var req = template.mutableCopy();
            req.setURL_(ObjC.classes.NSURL.URLWithString_(ObjC.classes.NSString.stringWithString_(URLS.pick)));
            req.setHTTPMethod_(ObjC.classes.NSString.stringWithString_('POST')); req.setTimeoutInterval_(10.0);
            refreshRequestHeaders(req, template);
            var body = ObjC.classes.NSString.stringWithString_(JSON.stringify({delivery_order_id:oid}));
            var bd = body.dataUsingEncoding_(4); req.setHTTPBody_(bd);
            req.setValue_forHTTPHeaderField_(ObjC.classes.NSString.stringWithString_(String(bd.length().valueOf())), ObjC.classes.NSString.stringWithString_('Content-Length'));
            rememberOutgoingPickRequest(req, meta);
            networkingCallStarted = true; meta.status = 'HANDOFF'; meta.handoffAt = Date.now(); schedulePickPersistence('ledger');
            logEvent('INFO','PICK.REQUEST.HANDOFF','Đang chuyển request PICK tới RCTNetworking',{order_id:oid,request_id:meta.requestId});
            STATE.networkingObj.sendRequest_responseType_incrementalUpdates_responseSender_(req,'text',false,getEmptyResponseBlock());
            meta.status = 'SUBMITTED'; meta.submittedAt = Date.now(); persistPickRequestLedger(); schedulePickMetaTimeout(meta,12000);
            logEvent('INFO','PICK.REQUEST.SUBMITTED','Request PICK đã được handoff',{order_id:oid,request_id:meta.requestId});
            sendLiveTestSentEvent(options);
        } catch (e) {
            if (networkingCallStarted) {
                meta.status='UNKNOWN'; meta.statusDetail=String(e); meta.unknownAt=Date.now(); meta.handoffAmbiguous=true;
                schedulePickMetaTimeout(meta,12000);
                sendEvent('pick_unknown',{info:STATE.lastPickedInfo,orderId:oid,reservationOrderIds:meta.reservationOrderIds||[oid],reservationKey:meta.reservationKey||'',mode:options.mode||CONFIG.activeMode||'single',mechanism:options.mechanism||'/pick',source:options.source||'auto',reason:'Exception sau handoff: '+String(e),requestId:meta.requestId,status:'UNKNOWN',handoffAt:Number(meta.handoffAt||0),submittedAt:Number(meta.submittedAt||0),handoffAmbiguous:!!meta.handoffAmbiguous,forceNotify:!!meta.forceNotify});
            } else {
                removePickMeta(oid, STATE.lastPickedInfo); if (!options.skipDuplicatePickLock) memDelete('pickedIds',String(oid));
                if(options.liveTest) reportTestResult(options.kind,options.payload,false,'Lỗi chuẩn bị request: '+String(e));
                sendEvent('pick_failed',{reason:'Lỗi chuẩn bị request: '+String(e),responseMessage:'Lỗi chuẩn bị request: '+String(e),info:'Đơn #'+oid,orderId:oid,mode:options.mode||CONFIG.activeMode||'single',mechanism:options.mechanism||'/pick',source:options.source||'auto',forceNotify:!!options.forceNotify,assignmentId:options.assignmentId?String(options.assignmentId):'',memberDetails:(options.memberDetails&&options.memberDetails[String(oid)])||null});
            }
            refreshPickBusyFlag();
        }
    }); } catch (scheduleError) {
        removePickMeta(oid,STATE.lastPickedInfo); if (!options.skipDuplicatePickLock) memDelete('pickedIds',String(oid));
        if(options.liveTest) reportTestResult(options.kind,options.payload,false,'Không thể lên lịch gửi request: '+String(scheduleError));
        sendEvent('pick_failed',{reason:'Không thể lên lịch gửi request: '+String(scheduleError),responseMessage:'Không thể lên lịch gửi request: '+String(scheduleError),info:'Đơn #'+oid,orderId:oid,mode:options.mode||CONFIG.activeMode||'single',mechanism:options.mechanism||'/pick',source:options.source||'auto',forceNotify:!!options.forceNotify,assignmentId:options.assignmentId?String(options.assignmentId):'',memberDetails:(options.memberDetails&&options.memberDetails[String(oid)])||null});
        refreshPickBusyFlag();
        return false;
    }
    return true;
}

function hasTrackedPickForOrder(orderId) {
    var id = parseInt(orderId || 0, 10);
    if (!(id > 0)) return false;
    var tracked = (STATE.pendingPickMeta || []).concat(STATE.resolvingPickMeta || [], STATE.unknownPickMeta || []);
    for (var i=0;i<tracked.length;i++) {
        var meta = tracked[i] || {};
        if (parseInt(meta.orderId||0,10)===id) return true;
        var groupIds = Array.isArray(meta.reservationOrderIds) ? meta.reservationOrderIds : [];
        for (var j=0;j<groupIds.length;j++) if (parseInt(groupIds[j]||0,10)===id) return true;
    }
    return false;
}

// A definitive, correlated server rejection is safe to release. UNKNOWN, ambiguous
// handoffs and uncorrelated responses never call this helper. Shared group keys and
// overlapping delivery IDs stay reserved while another request still owns them.
function releaseDefinitiveFailedPickReservations(meta) {
    if (!meta || !String(meta.requestId || '')) return { releasedIds: [], keptIds: [], releasedReservationKey: false };
    var ids = [], seen = {};
    var rawIds = Array.isArray(meta.reservationOrderIds) ? meta.reservationOrderIds.slice() : [];
    if (parseInt(meta.orderId || 0, 10) > 0) rawIds.push(meta.orderId);
    for (var i = 0; i < rawIds.length; i++) {
        var id = parseInt(rawIds[i] || 0, 10);
        if (id > 0 && !seen[String(id)]) { seen[String(id)] = true; ids.push(id); }
    }
    if (!ids.length) return { releasedIds: [], keptIds: [], releasedReservationKey: false };

    var requestId = String(meta.requestId), reservationKey = String(meta.reservationKey || '');
    var tracked = (STATE.pendingPickMeta || []).concat(STATE.resolvingPickMeta || [], STATE.unknownPickMeta || []);
    function ownsOrder(other, id) {
        if (!other) return false;
        if (parseInt(other.orderId || 0, 10) === id) return true;
        var otherIds = Array.isArray(other.reservationOrderIds) ? other.reservationOrderIds : [];
        for (var oi = 0; oi < otherIds.length; oi++) if (parseInt(otherIds[oi] || 0, 10) === id) return true;
        return false;
    }
    function hasOtherOwner(id) {
        for (var ti = 0; ti < tracked.length; ti++) {
            var other = tracked[ti] || {};
            if (String(other.requestId || '') === requestId) continue;
            if (ownsOrder(other, id)) return true;
        }
        return false;
    }
    function hasOtherKeyOwner() {
        if (!reservationKey) return false;
        for (var ki = 0; ki < tracked.length; ki++) {
            var owner = tracked[ki] || {};
            if (String(owner.requestId || '') !== requestId && String(owner.reservationKey || '') === reservationKey) return true;
        }
        return false;
    }

    var releasedIds = [], keptIds = [];
    for (var n = 0; n < ids.length; n++) {
        var key = String(ids[n]);
        var currentValue = STATE.pickedIds && Object.prototype.hasOwnProperty.call(STATE.pickedIds, key) ? STATE.pickedIds[key] : undefined;
        if (hasOtherOwner(ids[n]) || currentValue === 'confirmed_picked') {
            keptIds.push(ids[n]);
            continue;
        }
        if (Object.prototype.hasOwnProperty.call(STATE.pickedIds, key)) memDelete('pickedIds', key);
        releasedIds.push(ids[n]);
    }

    var releasedReservationKey = false;
    if (reservationKey && !hasOtherKeyOwner()) {
        var memberStillReserved = false, groupMemberIds = ids.slice();
        var ownerBatch = getPickBatch(meta.batchId);
        if (ownerBatch && Array.isArray(ownerBatch.ids)) {
            for (var bi = 0; bi < ownerBatch.ids.length; bi++) {
                var batchIdValue = parseInt(ownerBatch.ids[bi] || 0, 10);
                if (batchIdValue > 0 && groupMemberIds.indexOf(batchIdValue) < 0) groupMemberIds.push(batchIdValue);
            }
        }
        for (var ri = 0; ri < groupMemberIds.length; ri++) {
            var memberKey = String(groupMemberIds[ri]);
            if (Object.prototype.hasOwnProperty.call(STATE.pickedIds, memberKey)) { memberStillReserved = true; break; }
        }
        if (!memberStillReserved && Object.prototype.hasOwnProperty.call(STATE.pickedIds, reservationKey)) {
            memDelete('pickedIds', reservationKey);
            releasedReservationKey = true;
        }
    }
    logEvent('INFO', 'PICK.RESERVATION.DEFINITIVE_FAILURE_RELEASE', 'Đã gỡ reservation của request bị server từ chối; giữ nguyên mọi ID còn request khác sở hữu.', {
        request_id: requestId, order_ids: ids, released_ids: releasedIds, kept_ids: keptIds,
        reservation_key_released: releasedReservationKey, reservation_key: reservationKey
    });
    return { releasedIds: releasedIds, keptIds: keptIds, releasedReservationKey: releasedReservationKey };
}

// Operator-assisted reconciliation only. This deliberately does not query Foody
// or infer a remote outcome: the app asks the operator to inspect the driver app.
function persistResolvedPickRequestId(requestId) {
    requestId = String(requestId || '');
    if (!requestId) return;
    try {
        if (typeof ObjC === 'undefined' || !ObjC.available) return;
        var defaults = ObjC.classes.NSUserDefaults.standardUserDefaults();
        var key = ObjC.classes.NSString.stringWithString_(PICK_REQUEST_RESOLVED_STORE_KEY);
        var raw = defaults.objectForKey_(key), list = [];
        if (raw) { try { var parsed = JSON.parse(raw.toString()); if (Array.isArray(parsed)) list = parsed.map(function (v) { return String(v || ''); }).filter(Boolean); } catch (e) {} }
        list = list.filter(function (v) { return v !== requestId; });
        list.unshift(requestId);
        if (list.length > 1000) list = list.slice(0, 1000);
        defaults.setObject_forKey_(ObjC.classes.NSString.stringWithString_(JSON.stringify(list)), key);
        defaults.synchronize();
    } catch (e) {}
}

function reconcileUnknownReservations(data) {
    data = data || {};
    var replayOnly = data.replay === true;
    function reject(reason, details) {
        // A stored startup replay is synchronization, not a new operator action.
        // A stale replay must never create a PICK-failed notification/banner.
        if (!replayOnly) {
            var payload = details && typeof details === 'object' ? details : {};
            payload.reason = reason;
            sendEvent('unknown_reconciliation_rejected', payload);
        }
        return false;
    }
    var resolution = String(data.resolution || '');
    if (resolution !== 'confirmed_picked' && resolution !== 'confirmed_not_picked') {
        return reject('Thiếu lựa chọn đối soát hợp lệ.');
    }
    var ids = [], seen = {};
    var rawIds = Array.isArray(data.orderIds) ? data.orderIds.slice() : (Array.isArray(data.reservationOrderIds) ? data.reservationOrderIds.slice() : []);
    if (parseInt(data.orderId || 0, 10) > 0) rawIds.push(data.orderId);
    for (var i = 0; i < rawIds.length; i++) {
        var id = parseInt(rawIds[i] || 0, 10);
        if (id > 0 && !seen[String(id)]) { seen[String(id)] = true; ids.push(id); }
    }
    if (!ids.length) {
        return reject('UNKNOWN không có delivery ID để mở khóa an toàn.', {requestId:String(data.requestId || '')});
    }
    var requestId = String(data.requestId || ''), reservationKey = String(data.reservationKey || ''), batchId = String(data.batchId || '');
    function metaOwnsOrder(meta, orderId) {
        if (!meta) return false;
        if (parseInt(meta.orderId || 0, 10) === orderId) return true;
        var ownIds = Array.isArray(meta.reservationOrderIds) ? meta.reservationOrderIds : [];
        for (var oi = 0; oi < ownIds.length; oi++) if (parseInt(ownIds[oi] || 0, 10) === orderId) return true;
        return false;
    }
    function matches(meta) {
        if (!meta) return false;
        // An explicit request ID must match exactly; it cannot fall back to an overlapping order ID.
        if (requestId) return String(meta.requestId || '') === requestId && (!batchId || String(meta.batchId || '') === batchId);
        if (batchId && String(meta.batchId || '') !== batchId) return false;
        if (reservationKey && String(meta.reservationKey || '') !== reservationKey) return false;
        for (var mi = 0; mi < ids.length; mi++) if (metaOwnsOrder(meta, ids[mi])) return true;
        return false;
    }
    var allTracked = (STATE.pendingPickMeta || []).concat(STATE.resolvingPickMeta || [], STATE.unknownPickMeta || []);
    var targetTracked = [];
    for (var tm = 0; tm < allTracked.length; tm++) if (matches(allTracked[tm])) targetTracked.push(allTracked[tm]);
    if (targetTracked.length) {
        for (var ci = 0; ci < ids.length; ci++) {
            var covered = false;
            for (var tc = 0; tc < targetTracked.length; tc++) if (metaOwnsOrder(targetTracked[tc], ids[ci])) { covered = true; break; }
            if (!covered) return reject('Request/Batch được chọn không sở hữu toàn bộ delivery ID cần đối soát.', {orderIds:ids,requestId:requestId,batchId:batchId});
        }
    } else {
        // Never accept a requestId-only fallback. The exact target-side request must
        // have been restored after migration before any reservation can be changed.
        return reject('Không tìm thấy request UNKNOWN khớp để đối soát an toàn.', {orderIds:ids,requestId:requestId,batchId:batchId});
    }
    if (resolution === 'confirmed_not_picked') {
        for (var ci2 = 0; ci2 < ids.length; ci2++) {
            for (var ot = 0; ot < allTracked.length; ot++) {
                if (!metaOwnsOrder(allTracked[ot], ids[ci2]) || matches(allTracked[ot])) continue;
                reject('Delivery ID vẫn thuộc một request UNKNOWN/đang chờ khác; không thể mở khóa.', {orderId:ids[ci2],requestId:String(allTracked[ot].requestId || ''),batchId:String(allTracked[ot].batchId || '')});
                if (!replayOnly) {
                    logEvent('WARNING','PICK.UNKNOWN.RECONCILE_OVERLAP_BLOCKED','Từ chối mở khóa vì delivery ID còn thuộc request khác chưa đối soát.',{order_id:ids[ci2],target_request_id:requestId,other_request_id:String(allTracked[ot].requestId || '')});
                }
                return false;
            }
        }
    }
    var touchedBatches = {};
    for (var p = STATE.pendingPickMeta.length - 1; p >= 0; p--) {
        var pending = STATE.pendingPickMeta[p];
        if (!matches(pending)) continue;
        if (pending.timeoutHandle) { try { clearTimeout(pending.timeoutHandle); } catch (e) {} pending.timeoutHandle = null; }
        STATE.pendingPickMeta.splice(p, 1);
        STATE.pendingPickResponses = Math.max(0, parseInt(STATE.pendingPickResponses || 0, 10) - 1);
        if (pending.batchId) touchedBatches[String(pending.batchId)] = true;
    }
    for (var u = (STATE.unknownPickMeta || []).length - 1; u >= 0; u--) {
        if (matches(STATE.unknownPickMeta[u])) {
            if (STATE.unknownPickMeta[u].batchId) touchedBatches[String(STATE.unknownPickMeta[u].batchId)] = true;
            STATE.unknownPickMeta.splice(u, 1);
        }
    }
    for (var r = (STATE.resolvingPickMeta || []).length - 1; r >= 0; r--) {
        if (matches(STATE.resolvingPickMeta[r])) STATE.resolvingPickMeta.splice(r, 1);
    }
    if (batchId) touchedBatches[batchId] = true;
    for (var bi in touchedBatches) {
        var batch = getPickBatch(bi);
        if (!batch) continue;
        for (var ii = 0; ii < ids.length; ii++) {
            setBatchItemStatus(ids[ii], resolution === 'confirmed_picked' ? 'CONFIRMED_PICKED' : 'CONFIRMED_NOT_PICKED',
                resolution === 'confirmed_picked' ? 'Người vận hành đã xác nhận đơn đã được nhận trên app tài xế.' : 'Người vận hành đã xác nhận đơn chưa được nhận trên app tài xế; reservation đã được mở.', batch.batchId);
        }
    }
    for (var n = 0; n < ids.length; n++) {
        if (resolution === 'confirmed_picked') memSet('pickedIds', String(ids[n]), 'confirmed_picked');
        else memDelete('pickedIds', String(ids[n]));
    }
    if (reservationKey) {
        if (resolution === 'confirmed_picked') memSet('pickedIds', reservationKey, 'confirmed_picked');
        else memDelete('pickedIds', reservationKey);
    }
    refreshPickBusyFlag();
    if (requestId) persistResolvedPickRequestId(requestId);
    persistPickRequestLedger();
    for (var tb in touchedBatches) {
        var touched = getPickBatch(tb);
        if (touched) finishPickBatch(touched.batchId, false);
    }
    refreshPickBusyFlag();
    var result = {resolution:resolution,orderIds:ids,requestId:requestId,reservationKey:reservationKey,batchId:batchId,
        reservationKept:resolution === 'confirmed_picked',releasedCount:resolution === 'confirmed_not_picked' ? ids.length : 0,
        replayed: replayOnly};
    if (!replayOnly) {
        logEvent(resolution === 'confirmed_picked' ? 'SUCCESS' : 'WARNING', 'PICK.UNKNOWN.RECONCILED',
            resolution === 'confirmed_picked' ? 'Đối soát thủ công xác nhận đơn đã được nhận; giữ reservation.' : 'Đối soát thủ công xác nhận đơn chưa được nhận; đã gỡ reservation.', result);
    }
    sendEvent('unknown_reconciled', result);
    if (!replayOnly) sendLog(resolution === 'confirmed_picked' ? '🛡 [UNKNOWN] Đã xác nhận đơn đã được nhận; giữ khóa chống PICK trùng.' : '↻ [UNKNOWN] Đã xác nhận đơn chưa được nhận; reservation đã được gỡ theo yêu cầu người vận hành.');
    return true;
}

function replayUnknownPickResolutionRecords(records) {
    records = Array.isArray(records) ? records : [];
    if (STATE.pickRecoveryStatus !== 'ready') {
        STATE.pendingUnknownResolutionReplayRecords = STATE.pendingUnknownResolutionReplayRecords.concat(records);
        return;
    }
    var acknowledged = [], applied = 0, alreadyResolved = 0, stale = 0, deferred = 0;
    var defaults = null, resolvedSet = {};
    try {
        if (typeof ObjC !== 'undefined' && ObjC.available)
            defaults = ObjC.classes.NSUserDefaults.standardUserDefaults();
        resolvedSet = loadResolvedPickRequestIdSet(defaults);
    } catch (e) {}
    var allTracked = (STATE.pendingPickMeta || []).concat(STATE.resolvingPickMeta || [], STATE.unknownPickMeta || []);
    for (var i = 0; i < records.length; i++) {
        var record = records[i];
        if (!record || !record.requestId || !Array.isArray(record.orderIds) || !record.orderIds.length) continue;
        var requestId = String(record.requestId);
        if (resolvedSet[requestId]) {
            acknowledged.push(requestId);
            alreadyResolved++;
            continue;
        }
        var tracked = null;
        for (var t = 0; t < allTracked.length; t++) {
            if (String(allTracked[t].requestId || '') === requestId) { tracked = allTracked[t]; break; }
        }
        if (tracked) {
            var replayRecord = {};
            for (var rk in record) replayRecord[rk] = record[rk];
            replayRecord.replay = true;
            if (reconcileUnknownReservations(replayRecord)) {
                acknowledged.push(requestId);
                applied++;
                resolvedSet[requestId] = true;
            } else deferred++;
            continue;
        }

        // The decision is older than the target's active request state. Treat it as
        // a stale/idempotent replay rather than a new PICK error. Do not release an ID
        // if another unresolved request currently owns it.
        var ids = [], seen = {}, rawIDs = Array.isArray(record.orderIds) ? record.orderIds : [];
        for (var ri = 0; ri < rawIDs.length; ri++) {
            var id = parseInt(rawIDs[ri] || 0, 10);
            if (id > 0 && !seen[String(id)]) { seen[String(id)] = true; ids.push(id); }
        }
        if (!ids.length || (record.resolution !== 'confirmed_picked' && record.resolution !== 'confirmed_not_picked')) {
            deferred++;
            continue;
        }
        var conflict = false;
        for (var ci = 0; ci < allTracked.length && !conflict; ci++) {
            if (String(allTracked[ci].requestId || '') === requestId) continue;
            var owned = Array.isArray(allTracked[ci].reservationOrderIds) ? allTracked[ci].reservationOrderIds.slice() : [];
            if (parseInt(allTracked[ci].orderId || 0, 10) > 0) owned.push(allTracked[ci].orderId);
            for (var oi = 0; oi < ids.length; oi++) {
                if (owned.map(function (v) { return parseInt(v || 0, 10); }).indexOf(ids[oi]) >= 0) { conflict = true; break; }
            }
        }
        if (conflict) { deferred++; continue; }
        // A stale startup decision must never overwrite a reservation created by a
        // newer PICK operation. Only the UNKNOWN snapshot it is meant to resolve is
        // eligible for a destructive change; all other ownership states are deferred.
        var savedReservationConflict = false;
        for (var sr = 0; sr < ids.length; sr++) {
            var currentReservation = Object.prototype.hasOwnProperty.call(STATE.pickedIds || {}, String(ids[sr]))
                ? STATE.pickedIds[String(ids[sr])] : undefined;
            if (record.resolution === 'confirmed_not_picked') {
                if (currentReservation !== undefined && currentReservation !== 'unknown_restored') {
                    savedReservationConflict = true;
                    break;
                }
            } else if (currentReservation !== undefined && currentReservation !== 'unknown_restored' && currentReservation !== 'confirmed_picked') {
                savedReservationConflict = true;
                break;
            }
        }
        if (!savedReservationConflict && record.reservationKey) {
            var currentGroupReservation = Object.prototype.hasOwnProperty.call(STATE.pickedIds || {}, String(record.reservationKey))
                ? STATE.pickedIds[String(record.reservationKey)] : undefined;
            if (record.resolution === 'confirmed_not_picked') {
                if (currentGroupReservation !== undefined && currentGroupReservation !== 'unknown_restored') savedReservationConflict = true;
            } else if (currentGroupReservation !== undefined && currentGroupReservation !== 'unknown_restored' && currentGroupReservation !== 'confirmed_picked') {
                savedReservationConflict = true;
            }
        }
        if (savedReservationConflict) { deferred++; continue; }
        if (record.resolution === 'confirmed_picked') {
            for (var pi = 0; pi < ids.length; pi++) {
                if (STATE.pickedIds[String(ids[pi])] !== 'confirmed_picked') memSet('pickedIds', String(ids[pi]), 'confirmed_picked');
            }
            if (record.reservationKey && STATE.pickedIds[String(record.reservationKey)] !== 'confirmed_picked')
                memSet('pickedIds', String(record.reservationKey), 'confirmed_picked');
        } else {
            for (var di = 0; di < ids.length; di++) memDelete('pickedIds', String(ids[di]));
            if (record.reservationKey) memDelete('pickedIds', String(record.reservationKey));
        }
        persistResolvedPickRequestId(requestId);
        persistPickReservations();
        persistPickRequestLedger();
        acknowledged.push(requestId);
        stale++;
        resolvedSet[requestId] = true;
    }
    if (acknowledged.length) {
        sendEvent('unknown_replay_ack', {
            requestIds: acknowledged, applied: applied, alreadyResolved: alreadyResolved,
            stale: stale, deferred: deferred
        });
    }
}

function sendPickBatch(ids, price, label, perOrderPriceMap, options) {
    options = options || {};
    // A single global operation lock now serializes every PICK endpoint and mode.
    var template = getPickRequestTemplate();
    if (!STATE.networkingObj || !template) { sendLog('❌ Chưa có request context hợp lệ để gửi pick'); return false; }
    var safeIds=[], seen={};
    for(var i=0;i<(ids||[]).length;i++) { var oid=parseInt(ids[i],10); if(oid>0&&!seen[String(oid)]){seen[String(oid)]=true;safeIds.push(oid);} }
    if(!safeIds.length) return false;
    // Build 153: reverse the original delivery order, never sort numeric IDs.
    if(options.mode==='server' && (options.source==='server_group_auto_batch'||options.source==='server_manual_batch')) safeIds.reverse();
    for(var chk=0;chk<safeIds.length;chk++) if(!options.skipDuplicatePickLock&&hasTrackedPickForOrder(safeIds[chk])) {
        sendLog('🛡 [BATCH] Bỏ Batch vì đơn #' + safeIds[chk] + ' đã có request UNKNOWN/đang chờ.'); return false;
    }
    var batchId='batch-'+Date.now()+'-'+Math.floor(Math.random()*1000000);
    var operationId = acquirePickOperation('batch', batchId);
    if (!operationId) return false;
    options.pickOperationId = operationId;
    var batch={batchId:batchId,ids:safeIds.slice(),total:safeIds.length,label:label||('Pick lẻ '+safeIds.length+' đơn'),price:price||0,
        successCount:0,failureCount:0,unknownSuccessCount:0,unmappedFailureCount:0,unmappedUnknownCount:0,
        responseSuccessCount:0,submittedCount:0,ambiguousCount:0,pendingResponses:safeIds.length,
        reservationKey:options.reservationKey?String(options.reservationKey):'',
        responseMode:options.splitAllCodeOnlySuccess?'SPLIT_ALL_CODE_ONLY':'CORRELATED',assignmentId:options.assignmentId?String(options.assignmentId):'',
        source:options.source?String(options.source):'auto',mode:options.mode?String(options.mode):String(CONFIG.activeMode||'single'),
        mechanism:options.mechanism?String(options.mechanism):'Batch',forceNotify:!!options.forceNotify,direction:options.direction||null,
        skipDuplicatePickLock:!!options.skipDuplicatePickLock,
        codeOnlySuccessCount:0,codeOnlyFailureCount:0,responseDetails:[],knownSuccessIds:[],failureReasons:[],
        unmappedLogged:false,summaryEmitted:false,summaryRevision:0,startedAt:Date.now(),closed:false,
        items:safeIds.map(function(id){var rawMember=options.memberDetails&&options.memberDetails[String(id)]||null,md=rawMember?normalizeNotificationMemberDetails(rawMember):null;return {orderId:id,price:perOrderPriceMap&&perOrderPriceMap[String(id)]!==undefined?parseInt(perOrderPriceMap[String(id)]||0,10):0,memberDetails:md?{sourcePreGroupCode:md.sourcePreGroupCode,sourceOriginalPrice:md.sourceOriginalPrice,sourceOriginalKey:md.sourceOriginalKey,sourceOriginalSize:md.sourceOriginalSize,totalPrice:md.totalPrice,totalCOD:md.totalCOD,displayCOD:md.displayCOD,singleMatchPrice:md.singleMatchPrice,singleMatchCOD:md.singleMatchCOD,singleCODSource:md.singleCODSource,fromServerGroup:md.fromServerGroup,direction:md.direction,notificationUnitKey:md.notificationUnitKey,notificationUnitSize:md.notificationUnitSize,notificationUnitPrice:md.notificationUnitPrice,notificationRouteKm:md.notificationRouteKm,notificationExtraKm:md.notificationExtraKm,shippingFee:md.shippingFee}:null,status:'QUEUED',detail:'',createdAt:Date.now()};})};
    if(batch.source==='websocket_batch'){
        batch.webSocketPreflightSkipped=Array.isArray(options.webSocketPreflightSkipped)?options.webSocketPreflightSkipped.slice():[];
        options.webSocketBatchCreated=true;
    }
    STATE.pickBatches[batchId]=batch; STATE.pickBatchOrder.push(batchId); setLegacyActiveBatch(batch);
    var metas=[];
    for(var m=0;m<safeIds.length;m++) {
        var individualPrice=batch.items[m].price;
        var meta=addPickMeta('Đơn #'+safeIds[m]+(label?' · '+label:''),individualPrice,safeIds[m],{
            requestId:nextPickRequestId(),pickOperationId:operationId,batchId:batchId,source:batch.source,mode:batch.mode,mechanism:batch.mechanism,
            direction:batch.direction,forceNotify:batch.forceNotify,skipDuplicatePickLock:batch.skipDuplicatePickLock,assignmentId:batch.assignmentId,reservationKey:batch.reservationKey,reservationOrderIds:[safeIds[m]],
            deferLedgerPersist:true});
        metas.push(meta); batch.items[m].requestId=meta.requestId;
    }
    logEvent('INFO','PICK.BATCH.STARTED','Bắt đầu một lượt Batch PICK tuần tự',{batch_id:batchId,order_ids:safeIds,total_count:safeIds.length,total_price:price||0,source:batch.source,request_ids:metas.map(function(x){return x.requestId;})});
    sendLog('📤 [PICK-BATCH '+batchId+'] '+safeIds.join(' → '));
    // Build 160: chuẩn bị body JSON ngoài main queue để vòng handoff chỉ còn
    // tạo NSData + gọi sendRequest, giảm thời gian giữ main thread.
    var bodyTexts=safeIds.map(function(id){return JSON.stringify({delivery_order_id:id});});
    var queueEnqueuedAt=Date.now();
    try { ObjC.schedule(ObjC.mainQueue,function(){
        var stopDispatch = false;
        var queueWaitMs=Math.max(0,Date.now()-queueEnqueuedAt);
        var handoffStartedAt=Date.now();
        for(var j=0;j<safeIds.length;j++) {
            var id=safeIds[j], requestMeta=metas[j], orderKey=String(id), networkingCallStarted=false;
            if (stopDispatch) {
                // Build 92 safety rule: after an ambiguous native handoff, do not submit
                // further IDs in this Batch. They were never handed off and are safe to release.
                removePickMeta(id,'Đơn #'+id+(label?' · '+label:''),true);
                batch.pendingResponses=Math.max(0,batch.pendingResponses-1);
                if(!batch.skipDuplicatePickLock) memDelete('pickedIds',orderKey);
                setBatchItemStatus(id,'NOT_SENT','Dừng gửi phần còn lại vì request trước có kết quả handoff không xác định.',batchId);
                continue;
            }
            try {
                var req=template.mutableCopy();
                req.setURL_(ObjC.classes.NSURL.URLWithString_(ObjC.classes.NSString.stringWithString_(URLS.pick)));
                req.setHTTPMethod_(ObjC.classes.NSString.stringWithString_('POST')); req.setTimeoutInterval_(10.0);
                refreshRequestHeaders(req,template);
                var body=ObjC.classes.NSString.stringWithString_(bodyTexts[j]);
                var bd=body.dataUsingEncoding_(4); req.setHTTPBody_(bd);
                req.setValue_forHTTPHeaderField_(ObjC.classes.NSString.stringWithString_(String(bd.length().valueOf())),ObjC.classes.NSString.stringWithString_('Content-Length'));
                // Đã biết body chính xác: bỏ qua parse NSData để lấy wire signature.
                rememberOutgoingPickRequest(req, requestMeta, {delivery_order_id:id});
                networkingCallStarted=true; requestMeta.status='HANDOFF'; requestMeta.handoffAt=Date.now(); setBatchItemStatus(id,'HANDOFF','Đang chuyển request tới RCTNetworking',batchId);
                STATE.networkingObj.sendRequest_responseType_incrementalUpdates_responseSender_(req,'text',false,getEmptyResponseBlock());
                requestMeta.status='SUBMITTED'; requestMeta.submittedAt=Date.now(); batch.submittedCount++;
                setBatchItemStatus(id,'SUBMITTED','Request đã được handoff',batchId);
                schedulePickMetaTimeout(requestMeta,12000);
            } catch(e) {
                var detail='Lỗi gửi request cho đơn #'+id+': '+String(e);
                if(networkingCallStarted) {
                    requestMeta.status='UNKNOWN'; requestMeta.statusDetail=detail; requestMeta.unknownAt=Date.now(); requestMeta.handoffAmbiguous=true;
                    batch.ambiguousCount++; batch.failureReasons.push(detail+' (handoff không xác định)');
                    setBatchItemStatus(id,'UNKNOWN',detail+' (handoff không xác định)',batchId);
                    schedulePickMetaTimeout(requestMeta,12000);
                    // Build 92 single-flight Batch semantics: an exception after entering
                    // RCTNetworking may mean the request was accepted, so stop this loop.
                    stopDispatch = true;
                    sendLog('⚠️ [PICK-BATCH] Handoff không xác định cho #'+id+'; dừng các đơn còn lại để tránh gửi thêm khi kết quả chưa rõ.');
                } else {
                    removePickMeta(id,'Đơn #'+id+(label?' · '+label:''),true);
                    batch.pendingResponses=Math.max(0,batch.pendingResponses-1);
                    if(!batch.skipDuplicatePickLock) memDelete('pickedIds',orderKey); batch.failureReasons.push(detail);
                    setBatchItemStatus(id,'NOT_SENT',detail+' (lỗi trước handoff)',batchId);
                    sendLog('❌ [PICK-BATCH] Không gửi được #'+id+': '+String(e));
                }
            }
        }
        refreshPickBusyFlag();
        // Build 148: one durable snapshot after the full handoff loop, never between IDs.
        // A process kill in the short pre-checkpoint window remains ambiguous; a
        // record with no handoff evidence must never be called a confirmed success.
        persistPickRequestLedger();
        var handoffTimes=[],submittedTimes=[],handoffGaps=[];
        for(var hmi=0;hmi<metas.length;hmi++){
            handoffTimes.push(Number(metas[hmi].handoffAt||0));submittedTimes.push(Number(metas[hmi].submittedAt||0));
            if(hmi>0)handoffGaps.push(Math.max(0,Number(metas[hmi].handoffAt||0)-Number(metas[hmi-1].handoffAt||0)));
        }
        var firstHandoff=0,lastSubmitted=0;
        for(var fi=0;fi<handoffTimes.length;fi++)if(handoffTimes[fi]>0){firstHandoff=handoffTimes[fi];break;}
        for(var li=submittedTimes.length-1;li>=0;li--)if(submittedTimes[li]>0){lastSubmitted=submittedTimes[li];break;}
        logEvent('INFO','PICK.BATCH.HANDOFF_METRICS','Batch handoff metrics',{
            batch_id:batchId,order_ids:safeIds,queue_wait_ms:queueWaitMs,
            handoff_and_checkpoint_ms:Math.max(0,Date.now()-handoffStartedAt),submitted_count:batch.submittedCount,
            handoff_gaps_ms:handoffGaps,first_to_last_ms:firstHandoff&&lastSubmitted?Math.max(0,lastSubmitted-firstHandoff):0});
        finishPickBatch(batchId,false);
    }); } catch(scheduleError) {
        for(var si=0;si<metas.length;si++) {
            var mta=metas[si];
            removePickMeta(mta.orderId,'Đơn #'+mta.orderId+(label?' · '+label:''),true);
            if(!batch.skipDuplicatePickLock) memDelete('pickedIds',String(mta.orderId));
            setBatchItemStatus(mta.orderId,'NOT_SENT','Không thể lên lịch Batch: '+String(scheduleError),batchId);
        }
        batch.pendingResponses=0;
        if(batch.reservationKey && !batch.skipDuplicatePickLock) memDelete('pickedIds',batch.reservationKey);
        persistPickRequestLedger();
        finishPickBatch(batchId,false);
        return false;
    }
    return true;
}

function sendPickGroup(preGroupCode, ids, price, count, options) {
    options=options||{};
    if(preGroupCode===null||preGroupCode===undefined||String(preGroupCode).trim().length===0) return false;
    if(!Array.isArray(ids)||ids.length<2) return false;
    var cleanIds=[],seen={};
    for(var x=0;x<ids.length;x++){var cleanId=parseInt(ids[x],10);if(!(cleanId>0)||seen[String(cleanId)])return false;seen[String(cleanId)]=true;cleanIds.push(cleanId);}
    ids=cleanIds;
    for(var k=0;k<ids.length;k++) if(hasTrackedPickForOrder(ids[k])) return false;
    var template=getPickRequestTemplate();
    if(!STATE.networkingObj||!template) return false;
    var operationId = acquirePickOperation('mpick', '');
    if (!operationId) return false;
    var info='Chùm '+count+' đơn';
    var meta=addPickMeta(info,price,0,{requestId:nextPickRequestId(),pickOperationId:operationId,orderCount:ids.length,source:options.source||'server_group',mode:options.mode||'server',mechanism:'MPICK',direction:options.direction,assignmentId:options.assignmentId,forceNotify:!!options.forceNotify,reservationKey:options.reservationKey,reservationOrderIds:ids.slice()});
    meta.reservationOrderIds=ids.slice(); meta.preGroupCode=String(preGroupCode);
    meta.notificationFees=options.notificationFees||null;
    STATE.lastPickedInfo=info; STATE.lastPickedPrice=price||0;
    logEvent('INFO','MPICK.REQUEST.QUEUED','Đã chuẩn bị request MPICK',{pre_group_code:String(preGroupCode),order_ids:ids,total_price:price||0,request_id:meta.requestId});
    sendLog('📤 [MPICK] '+info);
    try { ObjC.schedule(ObjC.mainQueue,function(){
        var networkingCallStarted=false;
        try {
            var req=template.mutableCopy();
            req.setURL_(ObjC.classes.NSURL.URLWithString_(ObjC.classes.NSString.stringWithString_(URLS.mpick)));
            req.setHTTPMethod_(ObjC.classes.NSString.stringWithString_('POST')); req.setTimeoutInterval_(10.0);
            refreshRequestHeaders(req,template);
            var body=ObjC.classes.NSString.stringWithString_(JSON.stringify({pre_group_code:preGroupCode,delivery_order_ids:ids}));
            var bd=body.dataUsingEncoding_(4); req.setHTTPBody_(bd);
            req.setValue_forHTTPHeaderField_(ObjC.classes.NSString.stringWithString_(String(bd.length().valueOf())),ObjC.classes.NSString.stringWithString_('Content-Length'));
            rememberOutgoingPickRequest(req, meta);
            networkingCallStarted=true; meta.status='HANDOFF'; meta.handoffAt=Date.now(); schedulePickPersistence('ledger');
            STATE.networkingObj.sendRequest_responseType_incrementalUpdates_responseSender_(req,'text',false,getEmptyResponseBlock());
            meta.status='SUBMITTED'; meta.submittedAt=Date.now(); schedulePickMetaTimeout(meta,12000);
            logEvent('INFO','MPICK.REQUEST.SUBMITTED','Request MPICK đã được handoff',{pre_group_code:String(preGroupCode),order_ids:ids,request_id:meta.requestId});
            sendLiveTestSentEvent(options);
        } catch(e) {
            if(networkingCallStarted){meta.status='UNKNOWN';meta.statusDetail=String(e);meta.unknownAt=Date.now();meta.handoffAmbiguous=true;persistPickRequestLedger();schedulePickMetaTimeout(meta,12000);
                sendEvent('pick_unknown',{info:info,orderId:0,reservationOrderIds:meta.reservationOrderIds||ids.slice(),reservationKey:meta.reservationKey||'',mode:'server',mechanism:'MPICK',source:meta.source,reason:'Exception sau handoff: '+String(e),requestId:meta.requestId,status:'UNKNOWN',handoffAt:Number(meta.handoffAt||0),submittedAt:Number(meta.submittedAt||0),handoffAmbiguous:!!meta.handoffAmbiguous,forceNotify:!!meta.forceNotify});}
            else {removePickMeta(0,info);if(options.reservationKey)memDelete('pickedIds',String(options.reservationKey));for(var ri=0;ri<ids.length;ri++)memDelete('pickedIds',String(ids[ri]));sendEvent('pick_failed',{reason:'Lỗi chuẩn bị MPICK: '+String(e),info:info,orderId:0,reservationOrderIds:ids.slice(),requestDeliveryOrderIds:ids.slice(),mode:'server',mechanism:'MPICK',source:meta.source,forceNotify:!!options.forceNotify});refreshPickBusyFlag();}
        }
    }); } catch(scheduleError) {
        removePickMeta(0,info); if(options.reservationKey)memDelete('pickedIds',String(options.reservationKey));
        for(var ri2=0;ri2<ids.length;ri2++)memDelete('pickedIds',String(ids[ri2]));
        sendEvent('pick_failed',{reason:'Không thể lên lịch MPICK: '+String(scheduleError),info:info,orderId:0,reservationOrderIds:ids.slice(),requestDeliveryOrderIds:ids.slice(),mode:'server',mechanism:'MPICK',source:meta.source,forceNotify:!!options.forceNotify});refreshPickBusyFlag();
        return false;
    }
    return true;
}

// Snapshot task identity and original request body BEFORE potentially asynchronous
// gzip decoding. Do not keep NSURLSessionTask/NSURLRequest wrappers alive in JS.
function snapshotPickResponseTask(task) {
    if (!task || task.__pickResponseTaskSnapshot) return task;
    var key=pickTaskKey(task);
    if (!key) return task; // existing stream behavior if task lacks native identity
    var request=requestForPickTask(task);
    var body=parsePickRequestBody(request);
    var url=pickRequestPath(request);
    return {__pickResponseTaskSnapshot:true,pickTaskKey:key,requestPayload:body,requestUrl:url,
        handle:{toString:function(){return key;}}};
}

function requestForPickTask(task) {
    try {
        if (!task) return null;
        if (task.__pickResponseTaskSnapshot) return {
            HTTPBody:function(){return task.requestPayload ? JSON.stringify(task.requestPayload) : null;},
            URL:function(){return {absoluteString:function(){return {toString:function(){return String(task.requestUrl||'');}};}};}
        };
        var req=null, orig=null;
        if(task.respondsToSelector_&&task.respondsToSelector_(ObjC.selector('currentRequest')) && typeof task.currentRequest==='function') req=task.currentRequest();
        if(task.respondsToSelector_&&task.respondsToSelector_(ObjC.selector('originalRequest')) && typeof task.originalRequest==='function') orig=task.originalRequest();
        if (req && parsePickRequestBody(req)) return req;
        return orig || req;
    } catch(e) { return null; }
}

function extractRequestIdFromTask(task) {
    var binding=getPickTaskBinding(task);
    return binding && !binding.consumed ? String(binding.requestId||'') : '';
}
function extractOrderIdFromTask(task) {
    var req=requestForPickTask(task), body=parsePickRequestBody(req);
    return body && Number.isSafeInteger(Number(body.delivery_order_id)) ? Number(body.delivery_order_id)||0 : 0;
}
function extractMpickSignatureFromTask(task) {
    var req=requestForPickTask(task);
    var body=parsePickRequestBody(req);
    return body ? pickWireSignature(body,pickRequestPath(req)) : '';
}

function takePickMeta(task) {
    var pending=Array.isArray(STATE.pendingPickMeta)?STATE.pendingPickMeta:[];
    var unknown=Array.isArray(STATE.unknownPickMeta)?STATE.unknownPickMeta:[];
    var binding=getPickTaskBinding(task);
    // Duplicated callbacks for the same native task MUST NOT consume a later
    // request even when the Delivery ID was retried after a definitive failure.
    if (binding && binding.consumed) {
        logEvent('INFO','PICK.RESPONSE.DUPLICATE_TASK','Bỏ qua response lặp từ native task đã xử lý',{request_id:binding.requestId||''});
        return {info:'Response PICK lặp',orderId:0,unmapped:true,duplicate:true,status:'UNMAPPED'};
    }
    var req=requestForPickTask(task);
    var signature=extractMpickSignatureFromTask(task);
    var requestId=extractRequestIdFromTask(task);
    var oid=extractOrderIdFromTask(task);
    var candidates=[], listName='pending';
    function collect(list,name) {
        list.forEach(function(meta,index){
            if (!meta || ['RESOLVED','SUCCESS','FAILED'].indexOf(String(meta.status||''))>=0) return;
            var registered=!!meta.wireRegisteredAt;
            var byBinding=!!requestId && String(meta.requestId||'')===requestId;
            var byWire=!!signature && getMetaWireSignature(meta)===signature && registered;
            // The /pick Delivery ID may be in NSURLSessionTask.originalRequest;
            // request body matching is valid only for exactly one outstanding request.
            var byOrder=oid>0 && !!meta.wireRegisteredAt && String(meta.mechanism||'').toUpperCase()!=='MPICK' &&
                Number(meta.orderId||0)===oid;
            if (byBinding||byWire||byOrder) candidates.push({meta:meta,index:index,list:name,byBinding:byBinding});
        });
    }
    collect(pending,'pending');collect(unknown,'unknown');
    // Never steal a response on a sole-pending FIFO fallback. In particular a
    // foreign Foody request with no body must not confirm our outstanding PICK.
    if (candidates.length!==1 || (requestId && !candidates[0].byBinding)) {
        logEvent('WARNING','PICK.RESPONSE.CORRELATION_UNPROVEN','Không có liên kết task/body duy nhất; giữ nguyên request và reservation.',
            {task_bound:!!binding,request_id:requestId||'',order_id:oid||0,wire_signature_present:!!signature,
             candidate_count:candidates.length,pending_count:pending.length,unknown_count:unknown.length});
        return {info:'Response PICK chưa xác định request',orderId:0,unmapped:true,status:'UNMAPPED'};
    }
    var candidate=candidates[0], metaCheck=candidate.meta;
    if (binding && String(binding.requestId||'')!==String(metaCheck.requestId||'')) {
        return {info:'Native task correlation xung đột',orderId:0,unmapped:true,conflict:true,status:'UNMAPPED'};
    }
    if (signature && signature!==getMetaWireSignature(metaCheck)) {
        return {info:'Body correlation xung đột',orderId:0,unmapped:true,conflict:true,status:'UNMAPPED'};
    }
    var selectedList=candidate.list, index=candidate.index;
    // If the callback exposes a stable task object and a verified request body,
    // remember it to suppress duplicate callbacks with the same task identity.
    if (!binding && (signature||oid>0)) {
        var key=pickTaskKey(task);
        if (key) STATE.pickWireTaskBindings[key]={requestId:String(metaCheck.requestId||''),signature:getMetaWireSignature(metaCheck),createdAt:Date.now(),consumed:false};
    }
    var sourceList=selectedList==='unknown'?unknown:pending;
    var meta=sourceList.splice(index,1)[0];
    var wasUnknown=selectedList==='unknown' || String(meta.status||'')==='UNKNOWN';
    STATE.resolvingPickMeta = STATE.resolvingPickMeta || [];
    STATE.resolvingPickMeta.push(meta);
    if(meta.timeoutHandle){try{clearTimeout(meta.timeoutHandle);}catch(e){}meta.timeoutHandle=null;}
    meta.status='RESOLVED'; meta.responseAt=Date.now();
    meta.responseDurationMs=Math.max(0,meta.responseAt-(meta.handoffAt||meta.submittedAt||meta.createdAt||meta.responseAt));
    meta.lateUnknownResponse=!!wasUnknown;
    // Only a request still counted as pending decrements live response slots. A request
    // already moved to UNKNOWN has had its slot counted down; late resolution must not
    // decrement counters a second time.
    if(selectedList!=='unknown') STATE.pendingPickResponses=Math.max(0,(parseInt(STATE.pendingPickResponses||0,10)-1));
    refreshPickBusyFlag();
    var batch=getPickBatch(meta.batchId);
    if(batch && selectedList!=='unknown') batch.pendingResponses=Math.max(0,(parseInt(batch.pendingResponses||0,10)-1));
    persistPickRequestLedger();
    return meta;
}

// No anonymous SPLIT_ALL response attribution. Each /pick response must match a
// native task binding or its own outbound request body. Otherwise retain UNKNOWN.

// /pick returns {msg:"success",code:0,data:null}: its Delivery ID belongs to
// the OUTGOING request, not the response body. /mpick returns group_code and
// group_id in data, but not a per-delivery result array. Preserve provenance.
function describePickResponseProvenance(json, meta) {
    var mechanism = String(meta && meta.mechanism || '/pick').toUpperCase();
    var isMPICK = mechanism === 'MPICK';
    var data = json && json.data && typeof json.data === 'object' && !Array.isArray(json.data) ? json.data : null;
    var groupCode = isMPICK && data && data.group_code != null ? String(data.group_code) : '';
    var rawGroupId = isMPICK && data && data.group_id != null ? data.group_id : null;
    var groupId = rawGroupId != null && /^\d+$/.test(String(rawGroupId)) ? Number(rawGroupId) : 0;
    var sentIDs = Array.isArray(meta && meta.reservationOrderIds) ? meta.reservationOrderIds.slice() : [];
    if (meta && Number(meta.orderId || 0) > 0 && sentIDs.indexOf(Number(meta.orderId)) < 0) sentIDs.push(Number(meta.orderId));
    return {mechanism: isMPICK ? 'MPICK' : '/pick',
        deliveryIdSource: 'outgoing_request_metadata',
        requestDeliveryOrderIds: sentIDs,
        responseGroupCode: groupCode,
        responseGroupId: groupId,
        responseHasDeliveryOrderIds: !!(data && Array.isArray(data.delivery_order_ids))};
}

function handlePickResponse(jsonStr, task) {
    try {
        var json=JSON.parse(jsonStr||'{}');
        var meta=takePickMeta(task);
        if(!meta||meta.unmapped) {
            // Aggregate Code-only is valid only when the callback truly has no identity.
            // A supplied but unknown/stale Request ID must never consume the active Batch's slot.
            var callbackRequestId = extractRequestIdFromTask(task);
            var callbackOrderId = extractOrderIdFromTask(task);
            // Unidentified response cannot consume a Batch slot; even one outstanding
            // Batch is not proof that the callback came from our network task.
            // No aggregate fallback on unbound native tasks.
            logEvent('WARNING','PICK.RESPONSE.UNMAPPED','Response không có request metadata đối chiếu',{request_id:extractRequestIdFromTask(task),order_id:extractOrderIdFromTask(task)});
            return;
        }
        var batch=getPickBatch(meta.batchId);
        if (batch && meta.lateUnknownResponse && meta.unknownCountedOnBatch) {
            batch.unmappedUnknownCount = Math.max(0, (batch.unmappedUnknownCount || 0) - 1);
            meta.unknownCountedOnBatch = false;
        }
        var durableOutcome = 'FAILED';
        var responseCodeText=json&&json.code!==undefined&&json.code!==null?String(json.code).trim():'';
        var hasExplicitResponseCode=/^-?\d+$/.test(responseCodeText);
        var responseCode=hasExplicitResponseCode?parseInt(responseCodeText,10):NaN;
        var provenance = describePickResponseProvenance(json, meta);
        if(hasExplicitResponseCode&&!batch&&meta.responseDurationMs>0) {
            sendEvent('pick_response_latency',{requestId:meta.requestId||'',orderId:meta.orderId||0,
                reservationOrderIds:meta.reservationOrderIds||[],mode:meta.mode||CONFIG.activeMode||'single',
                mechanism:meta.mechanism||'',source:meta.source||'auto',status:responseCode===0?'SUCCESS':'FAILED',
                responseDurationMs:Math.round(meta.responseDurationMs)});
        }
        if(hasExplicitResponseCode&&responseCode===0) {
            durableOutcome = 'SUCCESS';
            // A confirmed success remains protected from duplicate PICK, but is
            // distinguished from an in-flight reservation in the durable store.
            if (!meta.skipDuplicatePickLock) {
                var confirmedReservationIds = Array.isArray(meta.reservationOrderIds) ? meta.reservationOrderIds.slice() : [];
                if (parseInt(meta.orderId || 0, 10) > 0) confirmedReservationIds.push(meta.orderId);
                var confirmedSeen = {};
                for (var ci = 0; ci < confirmedReservationIds.length; ci++) {
                    var confirmedId = parseInt(confirmedReservationIds[ci] || 0, 10), confirmedKey = String(confirmedId);
                    if (confirmedId > 0 && !confirmedSeen[confirmedKey]) { confirmedSeen[confirmedKey] = true; memSet('pickedIds', confirmedKey, 'confirmed_picked'); }
                }
                if (meta.reservationKey) memSet('pickedIds', String(meta.reservationKey), 'confirmed_picked');
            }
            stopAutoPickAfterConfirmedSuccess(meta.source||'auto',meta.orderId||0);
            STATE.pickedCount += Math.max(1,parseInt(meta.orderCount||0,10)||1);
            var successMessage=String(json.msg||json.message||'success');
            if(batch) {
                batch.responseSuccessCount=(batch.responseSuccessCount||0)+1;
                batch.successCount=(batch.successCount||0)+1;
                batch.responseDetails.push({code:responseCode,msg:successMessage,outcome:'SUCCESS',orderId:meta.orderId||0,requestId:meta.requestId,
                    deliveryIdSource:provenance.deliveryIdSource,requestDeliveryOrderIds:provenance.requestDeliveryOrderIds});
                if(meta.orderId>0) {
                    batch.knownSuccessIds.push(meta.orderId);
                    setBatchItemStatus(meta.orderId,'SUCCESS','Server trả code 0; Delivery ID lấy từ request gửi, không phải response.',batch.batchId,meta.responseDurationMs);
                } else {
                    batch.unknownSuccessCount=(batch.unknownSuccessCount||0)+1;
                    sendLog('⚠️ [PICK RESPONSE] MPICK thành công nhưng không có ID thành viên riêng; chỉ ghi nhận số đơn theo metadata chùm.');
                }
                logEvent('SUCCESS','PICK.BATCH.ITEM_SUCCESS','Response /pick code=0; Delivery ID đối chiếu từ request đã gửi',
                    {batch_id:batch.batchId,request_id:meta.requestId,order_id:meta.orderId||0,response_code:responseCode,
                     delivery_id_source:provenance.deliveryIdSource,response_has_delivery_ids:provenance.responseHasDeliveryOrderIds});
            } else {
                logEvent('SUCCESS','PICK.RESPONSE.SUCCESS',provenance.mechanism === 'MPICK' ? 'Server trả code=0 cho MPICK; nhóm từ response, Delivery ID từ request gửi' : 'Server trả code=0 cho /pick; Delivery ID từ request gửi (response data=null)',
                    {order_id:meta.orderId||0,request_delivery_order_ids:provenance.requestDeliveryOrderIds,
                     delivery_id_source:provenance.deliveryIdSource,response_has_delivery_ids:provenance.responseHasDeliveryOrderIds,
                     server_group_code:provenance.responseGroupCode,server_group_id:provenance.responseGroupId,
                     price:meta.price||0,response_code:responseCode,response_message:successMessage,source:meta.source||'auto',request_id:meta.requestId});
                sendEvent('pick_success',{info:meta.info,price:meta.price,direction:meta.direction||null,orderId:meta.orderId||0,reservationOrderIds:meta.reservationOrderIds||[],reservationKey:meta.reservationKey||'',responseCode:responseCode,responseMessage:successMessage,responseDurationMs:Math.round(meta.responseDurationMs||0),source:meta.source||'auto',mode:meta.mode||CONFIG.activeMode||'single',mechanism:meta.mechanism||'',forceNotify:!!meta.forceNotify,assignmentId:meta.assignmentId||'',requestId:meta.requestId,batchId:meta.batchId||'',orderCount:meta.orderCount||1,
                    deliveryIdSource:provenance.deliveryIdSource,requestDeliveryOrderIds:provenance.requestDeliveryOrderIds,
                    serverGroupCode:provenance.responseGroupCode,serverGroupId:provenance.responseGroupId,notificationFees:meta.notificationFees||null,memberDetails:meta.memberDetails||null});
                sendLog('[SUCCESS] Pick OK: '+meta.info+' · code '+responseCode+' · '+successMessage);
            }
            if(!STATE.stopped&&meta.source!=='live_test'&&CONFIG.stopAfterPick&&!batch) {
                STATE.stopped=true; stopRefreshLoop(); sendEvent('auto_stopped',{reason:'Đã hoàn tất PICK và cấu hình dừng sau PICK thành công'});
                sendLog('⏹ [AUTO STOP] Đã đạt điều kiện dừng Auto Pick');
            }
        } else if(!hasExplicitResponseCode) {
            durableOutcome = 'UNKNOWN';
            var unknownReason='Response JSON không có trường code rõ ràng; không thể kết luận thành công hay thất bại';
            meta.status='UNKNOWN';meta.statusDetail=unknownReason;meta.unknownAt=Date.now();
            STATE.unknownPickMeta=STATE.unknownPickMeta||[];STATE.unknownPickMeta.push(meta);
            if(batch) {
                if (!meta.unknownCountedOnBatch) {
                    batch.unmappedUnknownCount=(batch.unmappedUnknownCount||0)+1;
                    meta.unknownCountedOnBatch = true;
                }
                if(meta.orderId>0)setBatchItemStatus(meta.orderId,'UNKNOWN',unknownReason,batch.batchId);
                batch.failureReasons.push('UNKNOWN request '+meta.requestId+': '+unknownReason);
            } else {
                sendEvent('pick_unknown',{info:meta.info||'Đơn hàng',orderId:meta.orderId||0,reservationOrderIds:meta.reservationOrderIds||[],reservationKey:meta.reservationKey||'',mode:meta.mode||CONFIG.activeMode||'single',mechanism:meta.mechanism||'',source:meta.source||'auto',reason:unknownReason,requestId:meta.requestId,batchId:meta.batchId||'',status:'UNKNOWN',handoffAt:Number(meta.handoffAt||0),submittedAt:Number(meta.submittedAt||0),handoffAmbiguous:!!meta.handoffAmbiguous,forceNotify:!!meta.forceNotify});
            }
            logEvent('WARNING','PICK.RESPONSE.UNKNOWN_CODE',unknownReason,{batch_id:meta.batchId||'',request_id:meta.requestId,order_id:meta.orderId||0});
            sendLog('⚠️ [PICK UNKNOWN] Response thiếu code; giữ reservation và khóa toàn hệ thống cho đến khi đối soát.');
        } else {
            var reason=String(json.msg||json.message||('Code '+json.code));
            // Explicit nonzero response + exact request correlation = definitive rejection.
            // Release only this request's IDs; keep any overlapping pending/UNKNOWN owner.
            if (!meta.skipDuplicatePickLock) releaseDefinitiveFailedPickReservations(meta);
            if(batch) {
                batch.failureCount=(batch.failureCount||0)+1;
                batch.failureReasons.push((meta.orderId>0?'Đơn #'+meta.orderId:'MPICK')+': '+reason);
                batch.responseDetails.push({code:responseCode,msg:reason,outcome:'FAILED',orderId:meta.orderId||0,requestId:meta.requestId,
                    deliveryIdSource:provenance.deliveryIdSource,requestDeliveryOrderIds:provenance.requestDeliveryOrderIds});
                if(meta.orderId>0)setBatchItemStatus(meta.orderId,'FAILED',reason,batch.batchId,meta.responseDurationMs);
                logEvent('ERROR','PICK.BATCH.ITEM_FAILED','Request trong Batch thất bại',{batch_id:batch.batchId,request_id:meta.requestId,order_id:meta.orderId||0,reason:reason});
            } else {
                logEvent('ERROR','PICK.RESPONSE.FAILED','Server từ chối PICK: response code khác 0',
                    {order_id:meta.orderId||0,request_delivery_order_ids:provenance.requestDeliveryOrderIds,
                     delivery_id_source:provenance.deliveryIdSource,reason:reason,response_code:responseCode,request_id:meta.requestId});
                sendEvent('pick_failed',{reason:reason,info:meta.info,orderId:meta.orderId||0,reservationOrderIds:meta.reservationOrderIds||[],reservationKey:meta.reservationKey||'',responseCode:responseCode,responseMessage:reason,responseDurationMs:Math.round(meta.responseDurationMs||0),source:meta.source||'auto',mode:meta.mode||CONFIG.activeMode||'single',mechanism:meta.mechanism||'',forceNotify:!!meta.forceNotify,assignmentId:meta.assignmentId||'',requestId:meta.requestId,batchId:meta.batchId||'',
                    deliveryIdSource:provenance.deliveryIdSource,requestDeliveryOrderIds:provenance.requestDeliveryOrderIds,notificationFees:meta.notificationFees||null,memberDetails:meta.memberDetails||null});
                sendLog('[FAIL] '+meta.info+' — code '+responseCode+' · '+reason);
            }
        }
        finalizePickMeta(meta, durableOutcome);
        if (durableOutcome==='SUCCESS' || durableOutcome==='FAILED') markPickTaskConsumed(task, meta.requestId);
        if(batch) {
            if(batch.pendingResponses===0 || batch.summaryEmitted) finishPickBatch(batch.batchId,false);
        }
        refreshPickBusyFlag();
    } catch(e) { sendLog('[PICK RESPONSE] Parse lỗi: '+String(e)); }
}

function processPickResponseChunk(chunk, url, task) {
    if (!chunk || typeof chunk !== 'string') return;
    var key = String(url || 'pick');
    try { if (task && task.handle) key += '#' + task.handle.toString(); } catch (e) {}
    var bufferEntry = bufferAppend('pickResponseBuffers', key, chunk);
    if (!bufferEntry) {
        sendLog('⚠️ Pick response vượt giới hạn buffer; bỏ qua payload để bảo vệ bộ nhớ.');
        return;
    }
    if (!bufferLooksComplete(bufferEntry)) { bufferStore('pickResponseBuffers', key, bufferEntry); return; }
    var combined = bufferText(bufferEntry);
    try {
        JSON.parse(combined);
        memDelete('pickResponseBuffers', key);
        var testToken = findPendingApiTestToken(task);
        if (!testToken && STATE.activeApiTestToken && STATE.pendingApiTests[STATE.activeApiTestToken] && STATE.pendingPickResponses === 0) {
            // While a dummy-ID test is the only pick request allowed in flight, correlate by endpoint.
            var pendingTest = STATE.pendingApiTests[STATE.activeApiTestToken];
            if (pendingTest && pendingTest.endpoint === url) testToken = STATE.activeApiTestToken;
        }
        if (testToken) processFakeApiTestResponseChunk(combined, url, task, testToken);
        else handlePickResponse(combined, task);
    } catch (e) {
        bufferStore('pickResponseBuffers', key, bufferEntry);
        if (CONFIG.verboseLog) sendLog('[PICK RESPONSE] JSON response chưa hợp lệ; giữ buffer trong TTL để nhận phần tiếp theo.');
    }
}

function assignmentOrderSource(data) {
    // Prefer the actual deliveries array from the confirmed API response when populated.
    if (data && Array.isArray(data.deliveries) && data.deliveries.length > 0) return data.deliveries;
    // Compatibility fallback for older/partially populated response shapes.
    if (data && Array.isArray(data.old_divisions) && data.old_divisions.length > 0) return data.old_divisions;
    return data && Array.isArray(data.deliveries) ? data.deliveries : [];
}

// Assignment responses wrap commercial order details in orders[].order.
// Normalize only the display index; do not mutate the response or the delivery IDs.
function assignmentMemberOrderIndex(data) {
    var rows=Array.isArray(data&&data.orders)?data.orders:[];
    return memberOrderIndex({orders:rows.map(function(row){
        return row&&row.order&&typeof row.order==='object'&&!Array.isArray(row.order)?row.order:row;
    })});
}

// Assignment heading is display metadata only; never infer a multi-order route from PICK ID order.
function assignmentDirection(data, deliveries) {
    var unknown=orderDirection(null,null);
    if(!Array.isArray(deliveries)||!deliveries.length)return unknown;
    var byId=Object.create(null), picked=Object.create(null), dropped=Object.create(null);
    for(var i=0;i<deliveries.length;i++){
        var d=deliveries[i]||{},id=String(d.delivery_order_id||d.deliveryOrderId||'');
        if(!id||byId[id])return unknown;
        byId[id]=d;
    }
    if(deliveries.length===1){var only=deliveries[0];return orderDirection(smartCoord(only.pickup_address_info),smartCoord(only.dropoff_address_info));}
    var route=data&&data.routes;
    if(!Array.isArray(route)||route.length!==deliveries.length*2)return unknown;
    var first=null,last=null;
    for(var j=0;j<route.length;j++){
        var r=route[j]||{},key=String(r.delivery_order_id||r.deliveryOrderId||''),type=Number(r.route_type),member=byId[key];
        if(!member)return unknown;
        if(type===1&&!picked[key]){picked[key]=true;if(j===0)first=smartCoord(r)||smartCoord(member.pickup_address_info);}
        else if(type===2&&picked[key]&&!dropped[key]){dropped[key]=true;if(j===route.length-1)last=smartCoord(r)||smartCoord(member.dropoff_address_info);}
        else return unknown;
    }
    return orderDirection(first,last);
}

function processAssignmentChunk(chunk, url, requestObject) {
    if (!chunk || typeof chunk !== 'string') return;
    var key = String(url || 'assignment');
    try {
        if (requestObject && requestObject.handle) key += '#' + requestObject.handle.toString();
    } catch (e) {}
    var bufferEntry = bufferAppend('assignmentBuffers', key, chunk);
    // A malformed/incomplete response must never grow without limit.
    if (!bufferEntry) {
        sendLog('⚠️ Assignment payload vượt quá giới hạn đọc; bỏ qua response.');
        return;
    }
    if (!bufferLooksComplete(bufferEntry)) { bufferStore('assignmentBuffers', key, bufferEntry); return; }
    var combined = bufferText(bufferEntry);
    var parsed;
    try { parsed = JSON.parse(combined); }
    catch (e) { bufferStore('assignmentBuffers', key, bufferEntry); return; }
    memDelete('assignmentBuffers', key);
    processAssignmentPayload(parsed, url);
}

function processAssignmentPayload(jsonStr, url) {
    try {
        // Assignment notifications are independent of price/category/distance filters.
        if (CONFIG.notifyOnAssignment === false) return;
        // Never infer an assignment from an unrelated response.
        if (!url || url.indexOf('/api/v6/assignment/get-assignment-info') < 0) return;
        if (!jsonStr) return;
        var response;
        if (typeof jsonStr === 'string') {
            if (jsonStr.indexOf('"assignment_id"') < 0 && jsonStr.indexOf('"assignmentId"') < 0) return;
            response = JSON.parse(jsonStr);
        } else {
            response = jsonStr;                           // object đã parse từ processAssignmentChunk
        }
        if (!response || parseInt(response.code, 10) !== 0 || !response.data) return;
        var data = response.data;
        var rawAid = data.assignment_id !== undefined ? data.assignment_id : data.assignmentId;
        if (rawAid === undefined || rawAid === null || String(rawAid).length === 0) return;
        var assignmentId = String(rawAid);
        var deliveries = assignmentOrderSource(data);
        var ids = [];
        var distances = {};
        for (var i = 0; i < deliveries.length; i++) {
            var d = deliveries[i] || {};
            var rawId = d.delivery_order_id || d.deliveryOrderId;
            var id = Number(rawId);
            if (!Number.isSafeInteger(id)||id<=0) continue;
            var key = String(id);
            if (ids.indexOf(id) < 0) ids.push(id);
            var dist = parseInt(d.delivery_distance || 0, 10);
            if (dist > 0) distances[key] = dist;
        }
        ids.sort(function (a, b) {
            return (distances[String(b)] || 0) - (distances[String(a)] || 0);
        });
        var expectedCount = deliveries.length;
        var isGroup = expectedCount > 1 || ids.length > 1;
        var memberIndex=assignmentMemberOrderIndex(data);
        var assignmentUnitKey='assignment:'+assignmentId+':'+ids.slice().sort(function(a,b){return a-b;}).join(',');
        var assignmentUnitPrice=memberNumber(data.total_earnings_amount);
        var members=deliveries.filter(function(d){var id=Number(d&&(d.delivery_order_id||d.deliveryOrderId));return Number.isSafeInteger(id)&&id>0;}).map(function(d){
            var m=memberDetails(data,d,memberIndex,deliveries.length===1);
            var linked=memberIndex[String(d.ref_order_id||'')];
            Object.assign(m,singleFilterAmounts(d,m,linked));
            m.displayCOD=displayCODForMember(d,linked);
            m.foodOrderCode=foodDisplayOrderCode(d,linked);
            m.notificationUnitKey=assignmentUnitKey;
            m.notificationUnitSize=expectedCount;
            m.notificationUnitPrice=assignmentUnitPrice;
            return m;
        });
        members.sort(function(a,b){var da=a.distanceMeters===null?Infinity:a.distanceMeters,db=b.distanceMeters===null?Infinity:b.distanceMeters;return da<db?-1:da>db?1:a.orderId-b.orderId;});
        var item = {
            members:members,totalShippingFee:members.length===deliveries.length&&ids.length===deliveries.length?nullableTotal(members,'shippingFee'):null,totalCOD:members.length===deliveries.length&&ids.length===deliveries.length?nullableTotal(members,'totalCOD'):null,
            displayPrice:memberNumber(data.total_earnings_amount)!==null?memberNumber(data.total_earnings_amount):nullableTotal(members,'totalPrice'),
            assignmentId: assignmentId,
            orderIds: ids,
            expectedOrderCount: expectedCount,
            isGroup: isGroup,
            incompleteGroup: isGroup && ids.length < expectedCount,
            preGroupCode: data.pre_group_code || data.preGroupCode || null,
            price: parseInt(data.total_earnings_amount || data.earnings_amount || data.price || 0, 10) || 0,
            distance: parseInt(data.delivery_distance || 0, 10) || 0,
            canPickRequest: !!(STATE.networkingObj && getPickRequestTemplate()),
            direction: assignmentDirection(data, deliveries),
            sourceURL: String(url)
        };
        // Refresh only an assignment that is still pending. Never resurrect one already skipped/queued.
        if (STATE.notifiedAssignmentIds[assignmentId]) {
            if (STATE.pendingAssignments[assignmentId]) memSet('pendingAssignments', assignmentId, item, true);
            return;
        }
        memSet('pendingAssignments', assignmentId, item);
        memSet('notifiedAssignmentIds', assignmentId, true);
        // Only the presentation copy gets fallback COD; the stored decision data is unchanged.
        var displayMembers=members.map(function(member){
            var delivery=deliveries.find(function(d){return Number(d&&(d.delivery_order_id||d.deliveryOrderId))===member.orderId;});
            var linked=delivery&&memberIndex[String(delivery.ref_order_id||'')];
            return Object.assign({},member,{displayCOD:displayCODForMember(delivery,linked),foodOrderCode:foodDisplayOrderCode(delivery,linked)});
        });
        sendEvent('assignment_detected',Object.assign({},item,{members:displayMembers,
            displayCOD:displayMembers.length===deliveries.length&&ids.length===deliveries.length?nullableTotal(displayMembers,'displayCOD'):null}));
        logEvent('INFO', 'ASSIGNMENT.DETECTED', 'Đã nhận assignment từ API', { assignment_id: assignmentId, order_ids: ids, expected_count: expectedCount, is_group: isGroup });
        sendLog('🔔 [ASSIGNMENT] ID=' + assignmentId + ', đơn=' + ids.length + '/' + expectedCount +
            (item.incompleteGroup ? ' (thiếu delivery_order_id)' : ''));
    } catch (e) {
        if (CONFIG.verboseLog) sendLog('[ASSIGNMENT] Không đọc được payload: ' + String(e));
    }
}

function resolveAssignmentAction(assignmentId, action, retries, actionOptions) {
    actionOptions = actionOptions || {};
    var key = String(assignmentId || '');
    var failureContextItem = null, failureOrderIds = null;
    function reportAssignmentFailure(reason) {
        var text = String(reason || 'Không thể Pick Assignment.');
        if (actionOptions.source === 'assignment_history') {
            sendEvent('assignment_repick_failed', { assignmentId: key, reason: text });
        }
        var payload = { reason: text, info: 'Assignment ' + key, forceNotify: true, assignmentId: key };
        var failureItem = failureContextItem || (STATE.pendingAssignments && STATE.pendingAssignments[key]);
        if (failureItem) {
            var failureIds = Array.isArray(failureOrderIds) ? failureOrderIds.slice() : (Array.isArray(failureItem.orderIds) ? failureItem.orderIds.slice() : []);
            payload.reservationOrderIds = failureIds;
            payload.mode = failureItem.isGroup ? 'server' : 'single';
            payload.mechanism = 'Batch';
            payload.price = failureItem.price || 0;
            if (failureItem.direction) payload.direction = failureItem.direction;
            var failureDetails = {}, hasFailureDetails = false;
            (failureItem.members || []).forEach(function (m) {
                var mid = m && parseInt(m.orderId || 0, 10);
                if (!(mid > 0)) return;
                if (failureIds.length && failureIds.indexOf(mid) < 0) return;
                failureDetails[String(mid)] = m; hasFailureDetails = true;
            });
            if (hasFailureDetails) payload.memberDetails = failureDetails;
        }
        sendEvent('pick_failed', payload);
    }
    var item = STATE.pendingAssignments[key];
    // Closing the Assignment popup is not a PICK attempt. After reattach the
    // in-memory assignment may already be gone; skip must stay silent.
    if (action === 'skip') {
        if (item) memDelete('pendingAssignments', key);
        sendLog('⏭ Bỏ qua assignment ' + assignmentId);
        return;
    }
    if (!item) { var missingReason = 'Assignment không còn trong bộ nhớ phiên hiện tại.'; reportAssignmentFailure(missingReason); sendLog('⚠️ Assignment đã hết hạn hoặc không còn trong bộ nhớ: ' + assignmentId); return; }
    failureContextItem = item;
    var ids = Array.isArray(item.orderIds) ? item.orderIds : [];
    if (item.incompleteGroup || ids.length === 0) {
        reportAssignmentFailure('Dữ liệu assignment thiếu delivery_order_id; chưa gửi lệnh pick.');
        sendLog('❌ Từ chối pick assignment thiếu mã đơn: ' + assignmentId);
        return;
    }
    if(action==='batch'){
        var requested=actionOptions.orderIds;
        if((item.expectedOrderCount&&item.expectedOrderCount!==ids.length)||!Array.isArray(requested)||!requested.length||requested.length>ids.length||new Set(requested).size!==requested.length||!requested.every(function(id){return Number.isSafeInteger(id)&&id>0&&ids.indexOf(id)>=0;})) {reportAssignmentFailure('Danh sách chọn không hợp lệ hoặc có ID không thuộc Assignment.');return;}
        // Keep the original assignment ordering, not the UI distance sort or caller order.
        var requestedSet=new Set(requested);
        ids=ids.filter(function(id){return requestedSet.has(id);});
        if(ids.some(function(id){return isPickOrderReserved(id);})) {reportAssignmentFailure('Đơn đã chọn đang reservation hoặc UNKNOWN.');return;}
    }
    if(action!=='batch'&&ids.some(function(id){return isPickOrderReserved(id);})) {reportAssignmentFailure('Đơn đã chọn đang reservation hoặc UNKNOWN.');return;}
    if (action === 'single' && (item.isGroup || ids.length !== 1)) {
        reportAssignmentFailure('Assignment có nhiều đơn; không dùng được thao tác Pick 1 đơn.');
        sendLog('🛡 Chặn thao tác single trên assignment chùm ' + assignmentId);
        return;
    }
    if ((action === 'server_batch' || action === 'split') && ids.length < 2) {
        reportAssignmentFailure('Assignment chỉ có một đơn; hãy dùng Pick lẻ 1 đơn.');
        sendLog('🛡 Chặn thao tác split trên assignment đơn lẻ ' + assignmentId);
        return;
    }
    // Assignment shares the same sequential gate with Auto/Manual/Server/Cluster.
    // Keep the pending assignment intact so the operator can retry after the active PICK resolves.
    if (action === 'single' || action === 'server_batch' || action === 'split' || action === 'batch') {
        if (isPickOperationBusy()) {
            reportAssignmentFailure('Đang có thao tác PICK khác chờ kết quả; Assignment được giữ lại để thử sau.');
            sendLog('⏳ [ASSIGNMENT] Tạm hoãn vì PICK toàn hệ thống đang bận; Assignment vẫn được giữ.');
            return;
        }
    }
    // Don't discard the assignment if the request context isn't ready yet.
    if (!STATE.networkingObj || !getPickRequestTemplate()) {
        reportAssignmentFailure('Chưa ghi nhận request context; hãy mở lại màn hình đơn/assignment rồi thử lại.');
        // Allow the next assignment-info response to show the prompt again.
        memDelete('notifiedAssignmentIds', key);
        sendLog('⚠️ Chưa có request context; sẽ cho phép hiện lại popup khi nhận response assignment kế tiếp.');
        return;
    }
    retries = retries || 0; // Sequential engine: Assignment uses the same global PICK lock as every other source.
    var queued = false;
    var pickSource = actionOptions.source || 'assignment_popup';
    if(action==='batch'||action==='single'||action==='server_batch'||action==='split'){
        var memberMap=Object.create(null),priceMap=Object.create(null),selectedMembers=[];
        (item.members||[]).forEach(function(m){if(ids.indexOf(m.orderId)<0)return;memberMap[m.orderId]=m;if(m.totalPrice!==null&&m.totalPrice!==undefined)priceMap[m.orderId]=m.totalPrice;});
        ids.forEach(function(id){if(!memberMap[id])memberMap[id]={orderId:id,shippingFee:null,totalPrice:null,totalCOD:null,displayCOD:null,singleMatchPrice:null,singleMatchCOD:null,singleCODSource:'unknown',notificationUnitKey:'assignment:'+key+':'+((item.orderIds||[]).slice().sort(function(a,b){return a-b;}).join(','))};selectedMembers.push(memberMap[id]);});
        var partial=ids.length!==item.orderIds.length;
        var selectedPrice=nullableTotal(selectedMembers,'totalPrice');
        var assignPickPrice=partial?(selectedPrice||0):(item.price||0);
        failureOrderIds = ids.slice();
        var assignPickOptions={mode:item.isGroup?'server':'single',mechanism:'Batch',forceNotify:true,assignmentId:key,direction:partial?(ids.length===1?(selectedMembers[0].direction||null):null):(item.direction||null),source:pickSource,memberDetails:memberMap,splitAllCodeOnlySuccess:action==='server_batch'||action==='split'};
        queued=sendPickBatch(ids,assignPickPrice,'Assignment '+assignmentId,priceMap,assignPickOptions);
    }
    if (queued) {
        memDelete('pendingAssignments', key);
        if (actionOptions.source === 'assignment_history') {
            sendEvent('assignment_repick_started', { assignmentId: key, orderIds: ids.slice() });
        }
        sendLog('📤 Đã đưa thao tác assignment ' + assignmentId + ' vào hàng gửi. Đang chờ phản hồi server.');
    } else {
        var queueReason = 'Không thể khởi tạo request pick. Assignment vẫn được giữ lại.';
        reportAssignmentFailure(queueReason);
    }
}

function installHooks() {
    if (STATE.installed) return true;
    if (typeof ObjC === 'undefined' || !ObjC.available) {
        if (!STATE.hookUnavailableLogged) { STATE.hookUnavailableLogged = true; logEvent('WARNING', 'HOOK.OBJC_UNAVAILABLE', 'Objective-C runtime chưa sẵn sàng để cài hook', {}); }
        return false;
    }

    var NC = ObjC.classes.RCTNetworking;
    if (!NC) {
        if (!STATE.hookUnavailableLogged) { STATE.hookUnavailableLogged = true; logEvent('WARNING', 'HOOK.RCTNETWORKING_MISSING', 'Không tìm thấy RCTNetworking; sẽ tiếp tục thử lại', {}); }
        return false;
    }
    var m = NC['- sendRequest:responseType:incrementalUpdates:responseSender:'];
    if (m) {
        Interceptor.attach(m.implementation, {
            onEnter: function (args) {
                try {
                    if (!STATE.networkingObj) STATE.networkingObj = new ObjC.Object(args[0]);
                    var req = new ObjC.Object(args[2]);
                    if (!req.isKindOfClass_(ObjC.classes.NSURLRequest)) return;
                    var url = req.URL().absoluteString().toString();
                    // APF-TOOL-BEGIN request-tool
                    if (toolHandleOutgoingRequest(url, req)) return;
                    // APF-TOOL-END request-tool
                    // Exact full-URL block only: never match a hostname/domain or URL prefix.
                    var blockedURL = String(CONFIG.blockedURL || '').trim();
                    if (blockedURL && url === blockedURL) {
                        try {
                            var blockedReq = req.mutableCopy();
                            var blockedNSURL = ObjC.classes.NSURL.URLWithString_(ObjC.classes.NSString.stringWithString_('autopick-blocked://exact-url'));
                            blockedReq.setURL_(blockedNSURL);
                            args[2] = blockedReq.handle;
                            sendLog('[URL BLOCK] Đã chặn đúng URL được cấu hình: ' + url);
                        } catch (blockErr) {
                            sendLog('[URL BLOCK] Không thể áp dụng chặn URL: ' + String(blockErr));
                        }
                        return;
                    }
                    // Build 158: exact-URL block list.
                    if (applyRequestURLBlock(url, req, args)) return;
                    if (url.indexOf('/api/v6/assignment/get-assignment-info') >= 0) {
                        STATE.assignmentRequest = req.mutableCopy();
                        if (CONFIG.verboseLog) sendLog('[ASSIGNMENT] Đã thấy request get-assignment-info.');
                    }
                    if (url.indexOf('free-pick/get-order-list') >= 0) {
                        modifyRequestInPlace(req);
                        if (!STATE.savedRequest || !STATE.savedRequest.handle.equals(req.handle)) {
                            STATE.savedRequest = req.mutableCopy();
                            persistRequestTemplate(ORDER_LIST_TEMPLATE_STORE_KEY, STATE.savedRequest, 'order-list');
                            if (!STATE.autoLoopStarted && CONFIG.enabled && !STATE.stopped) {
                                startRefreshLoop(1500);
                                sendLog('[START] Auto Load & Pick Active!');
                            }
                        }
                    }
                } catch (e) {}
            }
        });
    }

    installPickTaskCorrelationHook();
    // APF-TOOL-BEGIN request-tool-binding
    installHookTaskBindingHook();
    installHookCompletionHook();
    // APF-TOOL-END request-tool-binding
    var H = ObjC.classes.RCTHTTPRequestHandler;
    if (H) {
        var m2 = H['- shpNetworkingModule:shpRequest:didReceiveData:'];
        if (m2) {
            Interceptor.attach(m2.implementation, {
                onEnter: function (args) {
                    try {
                        var req = new ObjC.Object(args[3]);
                        var url = '', st = 0;
                        if (req && req.respondsToSelector_(ObjC.selector('response'))) {
                            var r = req.response();
                            if (r && r.isKindOfClass_(ObjC.classes.NSHTTPURLResponse)) {
                                url = r.URL().absoluteString().toString();
                                st = r.statusCode().valueOf();
                            }
                        }
                        if (!url) return;
                        var data = null, len = 0;
                        if (!args[4].isNull()) { data = new ObjC.Object(args[4]); len = data.length().valueOf(); }
                        // APF-TOOL-BEGIN response-tool
                        // Build 159: Request Tool responses stay inside the tool; configured URLs get a
                        // one-time sample and, when a rule exists, the whole body replaced before the app reads it.
                        toolNoteURL(STATE.recentResponseURLs, url);
                        if (len > 0 && hookToolChunk(url, st, req, data)) return;
                        if (len > 0 && (STATE.jsonModifierIndex || STATE.respWatch)) {
                            var rewritten = toolProcessResponseChunk(url, st, req, data);
                            if (rewritten) { args[4] = rewritten.handle; data = rewritten; len = data.length().valueOf(); }
                        }
                        // APF-TOOL-END response-tool
                        var isDeliveryList = isPickedOrderListURL(url);
                        var isRefreshList = !isDeliveryList && url.indexOf('free-pick/get-order-list') >= 0;
                        // Callback nhận dữ liệu khác callback hoàn tất: với refresh lỗi, status được ghi nhận
                        // đúng một lần cho mỗi task (xem handleRefreshHTTPStatus), kể cả khi body rỗng/nhiều chunk.
                        if (isRefreshList && st !== 200) { handleRefreshHTTPStatus(st, req); return; }
                        if (len < 1) return;
                        if (isDeliveryList) {
                            if (st === 200) {
                                if (CONFIG.orderDataUploadEnabled) {
                                    decodeDataToString(data, function (s) { processDeliveryOrderListChunk(s, url, req); });
                                }
                            } else if (CONFIG.orderDataUploadEnabled) {
                                sendLogThrottled('delivery-http', '[ORDER DATA] HTTP ' + st + '; không upload response lỗi.', 10000);
                            }
                        } else if (isRefreshList) {
                            decodeDataToString(data, function (s) { scheduleOrderListChunk(s, url, req); });
                        } else if (url.indexOf('free-pick/pick') >= 0 ||
                                   url.indexOf('free-pick/mpick') >= 0) {
                            // Capture task identity while ObjC callback owns the task;
                            // gunzip completion may execute asynchronously after this frame.
                            var stablePickTask=snapshotPickResponseTask(req);
                            decodeDataToString(data, function (s) {
                                sendLog('📥 [SERVER]: ' + s);
                                processPickResponseChunk(s, url, stablePickTask);
                            });
                        } else if (url.indexOf('/api/v6/assignment/get-assignment-info') >= 0) {
                            if (st !== 200) {
                                sendLog('[ASSIGNMENT] Response HTTP ' + st + '; chưa tạo popup.');
                            } else if (len > 262144) {
                                sendLog('[ASSIGNMENT] Response lớn hơn giới hạn 256 KB; bỏ qua payload.');
                            } else {
                                if (CONFIG.verboseLog) sendLog('[ASSIGNMENT] Đã bắt response · ' + len + ' bytes; đang đọc assignment.');
                                decodeDataToString(data, function (s) { processAssignmentChunk(s, url, req); });
                            }
                        }
                    } catch (e) {}
                }
            });
        }
    }
    STATE.installed = true;
    STATE.hookUnavailableLogged = false;
    logEvent('SUCCESS', 'HOOK.INSTALLED', 'Đã cài đặt hook RCTNetworking thành công', { hook: 'RCTNetworking.sendRequest' });
    sendLog('[HOOK] Cài đặt thành công');
    return true;
}

recv(function onMessage(message) {
    try {
        var type = message.type;
        if (type === 'gunzip_reply') {
            handleGunzipReply(message);
        } else if (type === 'test_mode_live_preview') {
            previewModeLivePickTest(message);
        } else if (type === 'test_mode_live_confirm') {
            confirmModeLivePickTest(message.mode, message.token);
        } else if (type === 'prefs' && message.data) {
            applyAgentPrefs(message.data);
        } else if (type === 'refresh_now') {
            if (!CONFIG.enabled || STATE.stopped) sendEvent('manual_refresh_rejected', { reason: 'Agent đang dừng; hãy bấm Start trước.' });
            else if (!STATE.networkingObj || !getRefreshRequestTemplate()) sendEvent('manual_refresh_rejected', { reason: 'Chưa bắt được request Free-Pick; mở màn hình đơn khả dụng trong Foody trước.' });
            else if (isBackgroundOperationBlocked()) { STATE.pendingManualRefresh = true; scheduleBackgroundResume(); }
            else if (!STATE.autoLoopStarted) startRefreshLoop(0);
            else startRCTNetworkingAutoLoad(STATE.loopGen, true);
        } else if (type === 'manual_pick') {
            manualPickFromLatest(message);
        } else if (type === 'reconcile_unknown') {
            if (STATE.pickRecoveryStatus !== 'ready') STATE.pendingUnknownManualResolutions.push(message);
            else reconcileUnknownReservations(message);
        } else if (type === 'replay_unknown_resolutions') {
            var records = Array.isArray(message.records) ? message.records : [];
            if (STATE.pickRecoveryStatus !== 'ready') {
                STATE.pendingUnknownResolutionReplayRecords = STATE.pendingUnknownResolutionReplayRecords.concat(records);
            } else replayUnknownPickResolutionRecords(records);
        } else if (type === 'pick_all_visible') {
            sendEvent('manual_pick_rejected', { reason: 'Chức năng chọn nhiều chưa có snapshot ID được xác nhận; chưa gửi request.' });
        } else if (type === 'start') {
            // A lifecycle START is not permission to turn AutoPick back on.
            // Respect the saved global switch after both Spawn and Attach.
            if (!CONFIG.enabled) {
                STATE.stopped = true;
                stopRefreshLoop();
                sendLog('[START] Giữ nguyên cấu hình AutoPick đang TẮT; không quét/gửi PICK tự động.');
            } else {
                STATE.stopped = false;
                // START must never erase in-flight/unknown pick reservations or the de-duplication cache.
                // Only reset the session counter when no request is awaiting a server result.
                var pickStillPending = hasPendingPickWork();
                var testStillPending = !!STATE.activeApiTestToken || Object.keys(STATE.pendingApiTests || {}).length > 0;
                STATE.isBusy = pickStillPending || testStillPending;
                if (!pickStillPending) STATE.pickedCount = 0;
                if (pickStillPending) sendLog('[START] Còn request PICK đang chờ hoặc UNKNOWN; tiếp tục refresh nhưng giữ khóa chống pick trùng.');
                else if (testStillPending) sendLog('[START] Request API test vẫn đang chờ response; giữ khóa đến khi có kết quả.');
                if (STATE.refreshReq) finishRefreshRequest(STATE.refreshReq, 'cancelled');
                STATE.refreshInFlight = false;
                // START luôn tạo generation mới; không bao giờ có hai vòng refresh độc lập.
                startRefreshLoop(0);
                sendLog('[START] Vòng xử lý đã khởi chạy; quyền gửi PICK vẫn tuân theo công tắc AutoPick.');
            }
        } else if (type === 'stop') {
            CONFIG.enabled = false; STATE.stopped = true;
            stopRefreshLoop();
            clearTransientData();
            sendLog('[STOP] TẮT TỰ ĐỘNG');
        } else if (type === 'memory_stats') {
            sendEvent('memory_stats', memoryGuardSnapshot());
        } else if (type === 'mem_limits' && message.data) {
            for (var mk in message.data) if (MEM_LIMITS[mk] && message.data[mk]) {
                if (message.data[mk].ttl > 0) MEM_LIMITS[mk].ttl = message.data[mk].ttl;
                if (message.data[mk].max > 0) MEM_LIMITS[mk].max = message.data[mk].max;
            }
        // APF-TOOL-BEGIN messages
        } else if (isToolMessageType(type)) {
            toolHandleMessage(message);
        // APF-TOOL-END messages
        } else if (type === 'assignment_action') {
            resolveAssignmentAction(message.assignmentId, message.action, 0, {orderIds:message.orderIds});
        } else if (type === 'assignment_repick') {
            var saved = message.assignment && typeof message.assignment === 'object' ? message.assignment : {};
            var savedId = String(saved.assignmentId || saved.assignment_id || '');
            var savedIds = Array.isArray(saved.orderIds) ? saved.orderIds.map(function (x) { return parseInt(x, 10); }).filter(function (x) { return x > 0; }) : [];
            if (!savedId || savedIds.length === 0) {
                sendEvent('assignment_repick_failed', { assignmentId: savedId, reason: 'Dữ liệu Assignment đã lưu không có mã đơn hợp lệ.' });
            } else {
                var restored = {
                    assignmentId: savedId,
                    orderIds: savedIds,
                    expectedOrderCount: parseInt(saved.expectedOrderCount || saved.expected_order_count || savedIds.length, 10) || savedIds.length,
                    isGroup: savedIds.length > 1 || !!saved.isGroup,
                    incompleteGroup: !!saved.incompleteGroup,
                    price: parseInt(saved.price || 0, 10) || 0,
                    distance: parseInt(saved.distance || 0, 10) || 0,
                    preGroupCode: saved.preGroupCode || null,
                    direction: saved.direction && typeof saved.direction.directionText === 'string' ? saved.direction : null,
                    canPickRequest: true,
                    members: (Array.isArray(saved.members)?saved.members:[]).filter(function(m){return m&&Number.isSafeInteger(m.orderId)&&savedIds.indexOf(m.orderId)>=0;})
                };
                STATE.pendingAssignments[savedId] = restored;
                resolveAssignmentAction(savedId, savedIds.length > 1 ? 'split' : 'batch', 0, { source: 'assignment_history', orderIds:savedIds.slice() });
            }
        }
    } catch (e) {}
    recv(onMessage);
});

// Dọn dữ liệu tạm khi STOP: buffer chưa hoàn chỉnh, callback gunzip, request refresh đang chờ.
// KHÔNG xóa pickedIds/notifiedIds/pendingAssignments (dữ liệu nghiệp vụ, tránh pick trùng).
function clearTransientData() {
    memClear('assignmentBuffers'); memClear('orderListBuffers'); memClear('deliveryOrderListBuffers');
    memClear('pickResponseBuffers'); memClear('testResponseBuffers'); memClear('pendingGunzipCallbacks');
    memClear('abandonedTasks'); memClear('statusSeen');
    clearBackgroundResumeTimer();
    STATE.pendingManualRefresh = false;
    STATE.pendingOrderDataUpload = null;
}

// Gọi khi agent bị unload: dọn toàn bộ timer và dữ liệu còn sót.
function disposeAgent() {
    if (hasPendingPickWork()) sendLog('[DISPOSE] Agent unload khi còn PICK pending/UNKNOWN; trạng thái runtime sẽ mất, hãy đối chiếu app tài xế trước khi bật lại để tránh gửi trùng.');
    STATE.disposed = true;
    stopRefreshLoop();
    if (pickPersistTimer) { safeClearTimeout(pickPersistTimer); pickPersistTimer = null; }
    pickPersistPendingReservations = false; pickPersistPendingLedger = false;
    safeClearTimeout(STATE.busyTimer); STATE.busyTimer = null;
    safeClearTimeout(STATE.configTimer); STATE.configTimer = null;
    safeClearInterval(STATE.hookTimer); STATE.hookTimer = null;
    safeClearInterval(STATE.sweepTimer); STATE.sweepTimer = null;
    try {
        if (STATE.memoryWarningToken && typeof ObjC !== 'undefined' && ObjC.available) {
            ObjC.classes.NSNotificationCenter.defaultCenter().removeObserver_(STATE.memoryWarningToken);
        }
    } catch (e) {}
    STATE.memoryWarningToken = null; STATE.memoryWarningBlock = null; STATE.memoryWarningObserverInstalled = false;
    for (var tk in STATE.pendingApiTests) { try { safeClearTimeout(STATE.pendingApiTests[tk].timeoutHandle); } catch (e) {} }
    STATE.pendingApiTests = {}; STATE.activeApiTestToken = null; STATE.liveTestPreviews = {};
    clearTransientData();
    memClear('pendingAssignments'); memClear('notifiedAssignmentIds');
    persistPickReservations(); persistPickRequestLedger(); memClear('notifiedIds');
    STATE.pendingPickMeta = []; STATE.resolvingPickMeta = []; STATE.unknownPickMeta = []; STATE.pickWireRequestBindings = {}; STATE.pickWireTaskBindings = {}; STATE.activePickBatch = null; STATE.pickBatches = {}; STATE.pickBatchOrder = [];
    STATE.modeLivePickPreviews = {}; STATE.savedRequest = null; STATE.assignmentRequest = null; STATE.networkingObj = null;
    try { disposeToolState(); } catch (e) {}
}
try { if (typeof rpc !== 'undefined') rpc.exports = { dispose: disposeAgent }; } catch (e) {}

startMemorySweeper();
var tries = 0;
STATE.hookTimer = setInterval(function () {
    if (STATE.disposed) { safeClearInterval(STATE.hookTimer); STATE.hookTimer = null; return; }
    if (installHooks()) { safeClearInterval(STATE.hookTimer); STATE.hookTimer = null; return; }
    if (++tries > 60) { safeClearInterval(STATE.hookTimer); STATE.hookTimer = null; }
}, 1000);
