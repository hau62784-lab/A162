'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = file => fs.readFileSync(file, 'utf8');

const tabs = read('Sources/APFMainTabController.m');
const home = read('Sources/TestViewController.m');
const monitor = read('Sources/APFOperationMonitorViewController.m');
const logs = read('Sources/APFLogViewerController.m');
const prefs = read('Sources/APFPrefs.m');
const menu = read('Sources/APFMenu.m');
const agent = read('frida-agent.js');
const project = read('project.yml');
const plist = read('Sources/Info.plist');
const workflow = read('.github/workflows/build.yml');

// Three main tabs; logs stay available as a Settings destination.
for (const label of ['Đơn hàng', 'Giám sát', 'Cài đặt']) assert.ok(tabs.includes(`title:@"${label}"`), `missing ${label} tab`);
assert.match(tabs, /APFOperationMonitorViewController \*monitor/);
assert.match(tabs, /APFLogViewerController \*logs/);
assert.doesNotMatch(tabs, /navigationFor:logs/, "logs no longer occupy a root tab");
assert.match(tabs, /APFSettingsVersionFooter/);
assert.match(tabs, /APFSettingsPageController \*settings=.*initWithMode:2/);
assert.match(tabs, /self\.viewControllers=@\[\s*homeNavigation,[\s\S]*?navigationFor:monitor[\s\S]*?navigationFor:settings/);
assert.match(tabs, /- \(void\)openBatchMonitor \{ self\.tabBarController\.selectedIndex=1; \}/);
assert.match(tabs, /self\.tabBarController\.selectedIndex=2;[\s\S]*?selectSettingsSection:1/);

// Modern Hybrid / Balanced overview and complete all-orders feed.
for (const token of ['AutoPick Pro', 'Quản lý đơn hàng', 'Tất cả đơn hàng']) {
  assert.ok(home.includes(token), `overview missing ${token}`);
}
assert.match(home, /CAGradientLayer/);
assert.match(home, /systemGroupedBackgroundColor/);
assert.match(home, /secondarySystemGroupedBackgroundColor/);
assert.match(home, /tertiarySystemGroupedBackgroundColor/);
assert.match(home, /traitCollectionDidChange/);
assert.doesNotMatch(home, /TỔNG QUAN VẬN HÀNH|buildDashboardMetricsCard|Batch chạy|Upload lỗi/);
assert.match(tabs, /@"title":@"Tiện ích"[\s\S]*?@"action":@"openUtilities"/);
assert.match(tabs, /- \(void\)openUtilities \{[\s\S]*?\[APFMenu presentMenu\]/);
assert.doesNotMatch(home, /makeButton:@"Tiện ích"/);
assert.match(menu, /Tiện ích AutoPick Pro/);
assert.match(home, /buildOrderListCard/);
assert.match(home, /manualPickOrderIDs:ids mode:mode/);
assert.match(home, /manualPickOrderIDs:ids mode:@"cluster"/);
assert.doesNotMatch(home, /@selector\(clusterUnitSelectionTapped:/);
assert.match(home, /selectedIDsMatchClusterRecommendation:/);

// Settings hub keeps independent profiles and automation, plus persistent System/Light/Dark modes.
assert.match(tabs, /buildSettingsHub/);
// Build 158: the Settings hub is a short topic list; each topic opens its own sub page.
assert.doesNotMatch(tabs, /settingsSectionControl|Quyền riêng tư|showDataPrivacyNote/);
assert.match(tabs, /@"title":@"Vận hành"[\s\S]*?@"title":@"Bộ lọc"[\s\S]*?@"title":@"Thông báo"[\s\S]*?@"title":@"Mạng & request"[\s\S]*?@"title":@"Dữ liệu"/);
assert.match(tabs, /- \(void\)buildNetworkRequests/);
assert.match(tabs, /- \(void\)openRequestHook/);
assert.match(tabs, /buildNotifications/);
assert.match(tabs, /buildAdvancedData/);
assert.match(tabs, /orderDataUploadEnabled/);
assert.match(tabs, /notifyOnMatch/);
assert.match(tabs, /editUploadToken/);
assert.match(tabs, /editBlockedURL/);
assert.match(tabs, /@\[@"Hệ thống",@"Sáng",@"Tối"\]/);
assert.match(tabs, /APFAppearanceModeV1/);
assert.match(tabs, /UIUserInterfaceStyleLight/);
assert.match(tabs, /UIUserInterfaceStyleDark/);
assert.match(tabs, /UIUserInterfaceStyleUnspecified/);
assert.match(tabs, /filterProfileChanged:/);
assert.match(tabs, /keepScreenAwake/);
assert.match(prefs, /filterProfileForMode/);
assert.doesNotMatch(tabs, /Loại đơn|preferredCategories/,
  'the Settings tab no longer exposes the order-type filter');
assert.doesNotMatch(menu, /📦 Loại đơn:/,
  'the quick filter menu matches the simplified Settings tab');
assert.match(prefs, /preferredCategories/,
  'legacy order-type filter data remains intact in persisted configuration and the runtime payload');
assert.match(monitor, /AutoPick Pro · Giám sát[\s\S]*Giám sát vận hành/);
assert.match(logs, /initWithTitle:@"Nhật ký vận hành"/);
assert.match(monitor, /cornerRadius = 20/);
assert.match(logs, /cell\.layer\.cornerRadius = 16/);

// Dedicated monitoring and log destinations, not embedded on the home dashboard.
assert.match(monitor, /self\.title = @"Giám sát"/);
assert.match(monitor, /HOẠT ĐỘNG GẦN ĐÂY/);
assert.match(monitor, /BATCH ·/);
assert.match(logs, /self\.title = @"Nhật ký"/);
assert.match(logs, /UISearchBar/);
assert.match(logs, /levelControl/);
assert.doesNotMatch(home, /Nhật ký gọn|Nhật ký chi tiết/);

// Engine behavior and metadata remain untouched by this UI-only redesign.
assert.match(agent, /function sendPickBatch\(/);
assert.match(agent, /function sendPickSingle\(/);
assert.match(agent, /function sendPickGroup\(/);
assert.match(agent, /function persistPickRequestLedger\(/);
assert.match(agent, /function smartEvaluateCombination\(/);
assert.match(plist, /<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
assert.match(project, /CURRENT_PROJECT_VERSION: "162"/);
assert.match(workflow, /AutoPick-Pro-v6\.6\.12-build162-ipa/);
assert.match(workflow, /Print :CFBundleVersion.*grep -Fx "162"/, 'CI must reject stale build-number metadata');
console.log('PASS Build 108 UI redesign: three-tab navigation with Settings logs, Hybrid/Balanced dashboard, all-orders presentation, System/Light/Dark theme, separate Monitor/Settings logs, and preserved PICK controls');
