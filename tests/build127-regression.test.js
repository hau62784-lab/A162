'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

const read = file => fs.readFileSync(file, 'utf8');
const menu = read('Sources/APFMenu.m');
const monitor = read('Sources/APFOperationMonitor.m');
const monitorUI = read('Sources/APFOperationMonitorViewController.m');
const logsUI = read('Sources/APFLogViewerController.m');
const settings = read('Sources/APFMainTabController.m');
const prefs = read('Sources/APFPrefs.m');
const native = read('Sources/FridaController.m');
const project = read('project.yml');
const plist = read('Sources/Info.plist');
const agent = read('frida-agent.js');
const bundle = read('Sources/frida-agent-bundle.js');
const workflow = read('.github/workflows/build.yml');

// Monitor Clear All hides the activity row but must not make the durable UNKNOWN
// request inaccessible from the dedicated reconciliation action sheet.
const reconciliationStart = menu.indexOf('+ (void)showUnknownPickReconciliationFromOffset:(NSUInteger)offset {');
const reconciliationEnd = menu.indexOf('+ (void)showUnknownPickDecisionForRecord:', reconciliationStart);
assert.ok(reconciliationStart >= 0 && reconciliationEnd > reconciliationStart);
const reconciliation = menu.slice(reconciliationStart, reconciliationEnd);
assert.match(reconciliation, /status.*UNKNOWN/);
assert.doesNotMatch(reconciliation, /APFUnknownRecordWasDismissed\(record\)/, "hidden UNKNOWN requests must remain reachable for reconciliation");
assert.match(menu, /\+ \(NSArray<NSDictionary \*> \*\)unknownPickHistory \{[\s\S]*!APFUnknownRecordWasDismissed\(record\)/);
const dismissStart = menu.indexOf('+ (NSUInteger)dismissAllUnknownRecordsFromMonitor');
const dismissEnd = menu.indexOf('+ (void)restoreAllDismissedUnknownRecordsFromMonitor', dismissStart);
assert.ok(dismissStart >= 0 && dismissEnd > dismissStart);
const dismissAll = menu.slice(dismissStart, dismissEnd);
assert.match(dismissAll, /kAPFDismissedUnknownPickKeysStoreKey/);
assert.doesNotMatch(dismissAll, /APFRemovePersistentPickRequestLedger|APFUpdatePersistentPickReservations/,
  'Clear All is a UI-history action; it must not erase active request ownership or reservations');
assert.match(monitor, /clearAllMonitorHistory/);

// The order-type filter is removed from both Settings and the quick filter UI, while
// its saved value remains available for backward compatibility with the agent.
assert.doesNotMatch(settings, /Loại đơn|preferredCategories/);
assert.doesNotMatch(menu, /📦 Loại đơn:/);
assert.match(prefs, /preferredCategories/);

// Foody must be recognized only by exact application identity and a live PID.
assert.match(native, /frida_device_enumerate_applications_sync/);
assert.match(native, /frida_application_get_identifier\(application\)/);
assert.match(native, /g_strcmp0\(identifier, kFoodyBundleID\) == 0/);
assert.match(native, /frida_application_get_pid\(application\)/);
assert.doesNotMatch(native, /containsString:@"Foody"|containsString:@"FoodDriver"|containsString:@"nowpartner"/);

// The filter form is intentionally one card: COD maximum is followed by the
// district selector and district application mode, not a separate card.
const filterStart = settings.indexOf('- (void)buildFilters {');
const filterEnd = settings.indexOf('- (NSDictionary *)currentProfile', filterStart);
assert.ok(filterStart >= 0 && filterEnd > filterStart);
const filterUI = settings.slice(filterStart, filterEnd);
assert.ok(filterUI.indexOf('COD tối đa') < filterUI.indexOf('Quận / huyện'));
assert.match(filterUI, /addFilterTextRow:rows title:@"Quận \/ huyện"/);
assert.match(filterUI, /addArrangedSubview:modeRow/);
assert.doesNotMatch(filterUI, /UIView \*other=/);
assert.doesNotMatch(settings, /addActionCard:@"Phạm vi áp dụng"/);

const automationStart = settings.indexOf('- (void)buildAutomation {');
const notificationsStart = settings.indexOf('- (void)buildNotifications {', automationStart);
assert.ok(automationStart >= 0 && notificationsStart > automationStart);
const automationUI = settings.slice(automationStart, notificationsStart);
assert.doesNotMatch(automationUI, /Đối soát PICK UNKNOWN|Batch Monitor & lịch sử vận hành/);

// The downloadable source archive now contains the complete tracked repository.
assert.match(workflow, /Package full repository source ZIP/);
assert.match(workflow, /git archive --format=zip/);
assert.match(workflow, /unzip -Z1 .*tests\//);

// All navigation tabs use the dashboard's brand treatment and common geometry.
assert.match(monitorUI, /AutoPick Pro · Giám sát/);
assert.match(monitorUI, /Giám sát vận hành/);
assert.match(monitorUI, /card\.layer\.cornerRadius = 20/);
assert.match(logsUI, /APFClassicHeroView/);
assert.match(logsUI, /Nhật ký vận hành/);
assert.match(logsUI, /cell\.layer\.cornerRadius = 16/);
assert.match(settings, /\[\[APFClassicHeroView alloc\] initWithTitle:title detail:detail\]/);
assert.match(settings, /b\.layer\.cornerRadius=14/);

// Bundle ID is synchronized. Keychain migration keeps the legacy lookup as a best effort.
assert.match(project, /bundleIdPrefix: com\.hau1706/);
assert.match(project, /PRODUCT_BUNDLE_IDENTIFIER: com\.hau1706\.autopickpro/);
assert.match(plist, /<key>CFBundleIdentifier<\/key>\s*<string>com\.hau1706\.autopickpro<\/string>/);
assert.match(prefs, /com\.hau1706\.autopickpro\.upload/);
assert.match(prefs, /com\.yourname\.fridatestapp\.upload/);
assert.match(prefs, /APFReadUploadTokenForService\(kAPFLegacyUploadTokenKeychainService\)/);
assert.match(prefs, /APFWriteUploadTokenToService\(legacyToken, kAPFUploadTokenKeychainService\)/);

assert.equal(bundle, agent, 'the embedded Frida runtime must exactly match the source file');
assert.match(agent, /AUTOPICK_AGENT_BUILD\s*=\s*162/);
assert.match(plist, /<key>CFBundleShortVersionString<\/key>\s*<string>6\.6\.12<\/string>/);
assert.match(plist, /<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
assert.match(workflow, /'fix\/\*\*'/);
console.log('PASS Build134 regression: hidden UNKNOWN reconciliation, exact Foody PID detection, consistent UI, Bundle ID/Keychain migration, and metadata parity');
