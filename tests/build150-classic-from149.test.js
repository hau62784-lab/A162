'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = file => fs.readFileSync(file, 'utf8');
const home = read('Sources/TestViewController.m');
const tabs = read('Sources/APFMainTabController.m');
const prefs = read('Sources/APFPrefs.m');
const agent = read('frida-agent.js');
const bundled = read('Sources/frida-agent-bundle.js');
const workflow = read('.github/workflows/build.yml');
const plist = read('Sources/Info.plist');
const project = read('project.yml');

// Build153 intentionally changes Batch dispatch ordering and display-only work.
// Runtime semantics are guarded by the endpoint, correlation, startup, and Build153 regression tests.
assert.match(agent,/AUTOPICK_AGENT_BUILD = 162/);
assert.equal(agent, bundled, 'bundled agent and source must match exactly');

// Home must use the real original asset, NOT the approximated chevron used in other Build152 attempts.
const sourceIcon = fs.readFileSync('Sources/Assets.xcassets/AppIcon.appiconset/AppIcon@3x.png');
const homeIcon = fs.readFileSync('Sources/Assets.xcassets/AutoPickHomeLogo.imageset/AutoPickHomeLogo.png');
assert.deepEqual(homeIcon, sourceIcon);
assert.match(home, /imageNamed:@"AutoPickHomeLogo"/);
assert.match(home, /Biểu tượng gốc AutoPick Pro/);
assert.match(home, /Quản lý đơn hàng/);
assert.match(home, /CAGradientLayer/);
assert.match(home, /systemGroupedBackgroundColor/);
assert.doesNotMatch(home, /APFStudioCanvas|APFBrandCanvas|UIBezierPath \*markPath/,
  'keep the Build149 interface and real app icon instead of another theme');

// Retain the full all-orders feed ahead of the four original operational actions.
const start = home.indexOf('- (void)buildUI {');
const end = home.indexOf('\n- (void)updateHeroGradient', start);
const view = home.slice(start, end);
const mode = view.indexOf('[self buildModeAndRadiusCard];');
const orders = view.indexOf('[self buildOrderListCard];');
assert.ok(mode >= 0 && orders > mode && !view.includes('actionsCard'), 'Build 162 keeps orders below the mode card and removes the secondary action grid');
for (const label of ['Đơn hàng','Giám sát','Cài đặt'])
  assert.ok(tabs.includes('title:@"'+label+'"'), 'main tab missing '+label);
assert.match(tabs, /APFClassicTabAnimator/);
assert.match(tabs, /animationControllerForTransitionFromViewController:/);
assert.match(tabs, /UIAccessibilityIsReduceMotionEnabled/);
assert.match(home, /classicPressDown:/);
assert.match(home, /classicPressUp:/);
assert.match(home, /UIAccessibilityIsReduceMotionEnabled/);
assert.match(tabs, /APFSettingsVersionFooter/);
assert.match(prefs, /filterProfileForMode/);

// UI refresh is duplicate-safe and never exposes a new index map on an old card.
assert.match(home, /if\(\[self\.visibleOrderItems isEqualToArray:incoming\]/);
assert.match(home, /scheduleOrderRender/);
assert.match(home, /orderScheduleToken/);
assert.match(home, /orderRenderGeneration/);
assert.match(home, /lastRenderedRecommendations/);
assert.match(home, /NSUInteger end=MIN\(sorted\.count,start\+8\)/);
assert.match(home, /appendPreparedOrderCards:/);
assert.match(home, /commitPreparedOrderCards:/);
assert.match(home, /insertArrangedSubview:prepared atIndex:index/);
assert.match(home, /self\.renderedOrderItems=sorted/);
assert.match(home, /orderCardsStack\.userInteractionEnabled=NO/);
assert.match(home, /orderCardsStack\.userInteractionEnabled=YES/);
assert.match(home, /orderLoadingIndicator/);
assert.match(home, /static NSNumberFormatter \*fmt/);
assert.match(home, /manualPickOrderIDs:ids mode:mode/);
assert.match(home, /manualPickOrderIDs:ids mode:@"cluster"/);
assert.match(home, /if\(unavailable\|\|duplicate\|\|isReserved\)eligible=NO/);
assert.match(plist, /<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
assert.match(project, /CURRENT_PROJECT_VERSION: "162"/);
assert.match(workflow, /build162-ipa/);
console.log('PASS Build153 Classic: original layout and icon, smooth tabs, safe staged order refresh');
