'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const home = fs.readFileSync('Sources/TestViewController.m', 'utf8');
const menu = fs.readFileSync('Sources/APFMenu.m', 'utf8');
const appDelegate = fs.readFileSync('Sources/AppDelegate.m', 'utf8');
const agent = fs.readFileSync('frida-agent.js', 'utf8');
const bundle = fs.readFileSync('Sources/frida-agent-bundle.js', 'utf8');
const plist = fs.readFileSync('Sources/Info.plist', 'utf8');
const project = fs.readFileSync('project.yml', 'utf8');
const workflow = fs.readFileSync('.github/workflows/build.yml', 'utf8');

const buildUIStart = home.indexOf('- (void)buildUI {');
const buildUIEnd = home.indexOf('\n- (void)updateHeroGradient', buildUIStart);
assert.ok(buildUIStart >= 0 && buildUIEnd > buildUIStart, 'home UI builder exists');
const buildUI = home.slice(buildUIStart, buildUIEnd);
assert.doesNotMatch(home, /TỔNG QUAN VẬN HÀNH|buildDashboardMetricsCard|dashboardMetricLabels/,
  'operational overview metrics are fully removed from home source');
assert.match(buildUI, /\[self buildOrderListCard\]/);
assert.doesNotMatch(buildUI, /BUILD 162/, "overview must not display build metadata");
assert.match(fs.readFileSync("Sources/APFMainTabController.m", "utf8"), /APFSettingsVersionFooter/);
assert.match(home, /self\.attachBtn = \[self makeButton:@"↗ ATTACH" color:UIColor\.systemIndigoColor\]/);
assert.doesNotMatch(home, /statusHintBadge|@"CORE"/);
assert.match(menu, /APFNotificationStyledText\(body,0,YES\)/, 'foreground banner renders the full notification body');
assert.match(menu, /bodyLabel\.numberOfLines = 15/, 'foreground banner expands to show more detail lines');
assert.doesNotMatch(menu, /APFNotificationBannerPreview/);
assert.match(home, /orderStatusContainer/);
assert.match(home, /orderListStatusLabel\.numberOfLines=0/);
assert.match(home, /orderListStatusLabel\.lineBreakMode=NSLineBreakByWordWrapping/);
assert.match(home, /typeBadgeContainer/);
assert.doesNotMatch(home, /orderListStatusLabel\.layoutMargins|buildTag\.layoutMargins|typeBadge\.layer\.cornerRadius/,
  'padded text labels must not rely on UILabel.layoutMargins or direct clipped corner rendering');

assert.match(menu, /APFNotificationDetailViewController/);
assert.match(menu, /UITextView \*bodyView/);
assert.match(menu, /bodyView\.text = self\.detailText/);
assert.match(menu, /bodyView\.scrollEnabled = YES/);
assert.match(menu, /bodyView\.selectable = YES/);
assert.match(menu, /presentViewControllerInQueue:\(UIViewController \*\)controller/);
assert.match(menu, /UIModalPresentationFullScreen/);
assert.doesNotMatch(menu, /alertControllerWithTitle:safeTitle message:safeBody/,
  'full notification details must not use the truncation-prone UIAlertController message field');
assert.match(menu, /initWithTitle:safeTitle body:safeBody/);
assert.match(menu, /content\.body = body/);
assert.match(menu, /content\.userInfo = @\{[\s\S]*apf_detail_body/,
  'standard iOS notification persists the full detail text separately from its preview');
assert.match(menu, /showSystemNotification:\(NSString \*\)title body:\(NSString \*\)body detailBody:\(NSString \*\)detailBody id:/,
  'system notification supports a compact preview and separate full detail');
const matchMethodStart = menu.indexOf('+ (void)notifyMatchDetail:(NSDictionary *)order mode:');
const matchMethodEnd = menu.indexOf('+ (NSUInteger)unknownPickCount', matchMethodStart);
assert.ok(matchMethodStart >= 0 && matchMethodEnd > matchMethodStart, 'match notification method exists');
const matchMethod = menu.slice(matchMethodStart, matchMethodEnd);
assert.match(matchMethod, /NSMutableString \*summary/);
assert.match(matchMethod, /NSMutableString \*detailBody = \[summary mutableCopy\]/);
assert.doesNotMatch(matchMethod, /Cửa hàng:/, 'match notification omits the Cửa hàng label while retaining the shop name');
assert.match(matchMethod, /pickupShop, pickupAddr, dropoffAddr/,
  'detail payload uses original, unshortened address strings');
assert.doesNotMatch(matchMethod, /Địa chỉ:/,
  'popup detail does not show the redundant Địa chỉ label');
assert.match(matchMethod, /\[deliveryIDs componentsJoinedByString:/,
  'detail payload includes all readable delivery IDs');
assert.match(matchMethod, /if \(\[modeLabel isEqualToString:@"CLUSTER"\] && count > 1\)/,
  'multi-order Cluster notifications resolve endpoints from the optimized route');
assert.match(matchMethod, /clusterRecommendation\[@"route"\]/);
assert.match(matchMethod, /for \(id rawEvent in clusterRoute\)/);
assert.match(matchMethod, /clusterRoute\.reverseObjectEnumerator/);
assert.match(matchMethod, /routePickupOrder && routeDropoffOrder/,
  'Cluster uses the first pickup and final dropoff in the optimized route');
assert.match(matchMethod, /routes\.reverseObjectEnumerator/,
  'Server uses its explicit route order to resolve the final dropoff');
assert.doesNotMatch(matchMethod, /Đơn #%@|deliveryPickup|deliveryDropoff/,
  'group notification contains only the route endpoints instead of repeating every intermediate delivery');
assert.match(matchMethod, /body:detailBody detailBody:detailBody/,
  'foreground popup uses the full payload as its preview and detail text');
assert.match(matchMethod, /showSystemNotification:title body:systemPreview detailBody:detailBody/,
  'normal iOS notification uses a compact preview and retains the full detail payload');
assert.match(matchMethod, /previewMetrics/);
assert.match(matchMethod, /previewShop, previewPickupAddress, previewDropoff/,
  'multi-line preview keeps first shop, pickup address and final dropoff visible');
assert.match(matchMethod, /previewIDs/);
assert.match(matchMethod, /Mã đơn: %@\\n📍 Lấy: %@ · %@\\n🏁 Giao: %@/,
  'iOS preview is multi-line and includes order IDs plus both route endpoints');
assert.doesNotMatch(matchMethod, /Cách gửi:/,
  'in-app popup summary does not expose the PICK sending mechanism');
assert.match(matchMethod, /componentsJoinedByString:@", "/,
  'in-app popup keeps the complete order ID list');
assert.match(appDelegate, /notification\.request\.content\.userInfo/);
assert.match(appDelegate, /response\.notification\.request\.content\.userInfo/);
assert.match(appDelegate, /showNotificationDetailWithTitle:title body:detailBody/,
  'tapping an iOS notification opens its full stored detail');
assert.match(matchMethod, /showInAppNotificationWithTitle:title body:detailBody detailBody:detailBody/,
  'foreground popup keeps the complete notification details');
assert.match(menu, /banner\.heightAnchor constraintGreaterThanOrEqualToConstant:148/);
assert.match(menu, /close\.widthAnchor constraintEqualToConstant:44/);
assert.match(menu, /content\.userInteractionEnabled = NO/);

assert.match(workflow, /Package full repository source ZIP/);
assert.match(workflow, /git archive --format=zip/);
assert.ok(workflow.includes("unzip -Z1") && workflow.includes("'/tests/'"));
assert.ok(workflow.includes("'/\.github/workflows/build.yml'"));
assert.doesNotMatch(workflow, /zip -qr AutoPick-Pro-v6\\.6\\.12-build138-source\\.zip \\./,
  'full source export uses all Git-tracked files and excludes the .git database');

assert.equal(agent, bundle, 'agent and embedded bundle are identical');
assert.match(agent, /AUTOPICK_AGENT_BUILD = 162/);
assert.match(plist, /<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
assert.match(project, /CURRENT_PROJECT_VERSION: "162"/);
assert.match(workflow, /build162-ipa/);
assert.match(workflow, /AutoPick-Build162\.xcresult/);
assert.match(workflow, /grep -Fx "162"/);
console.log('PASS Build138 UI/detail regression: overview removed; padded badges/status; full scrollable notification detail; release metadata parity');
