'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const read = path => fs.readFileSync(path, 'utf8');
const home = read('Sources/TestViewController.m');
const shared = read('Sources/APFClassicHeroView.m');
const monitor = read('Sources/APFOperationMonitorViewController.m');
const settings = read('Sources/APFMainTabController.m');
const menu = read('Sources/APFMenu.m');
const project = read('project.yml');

test('Monitor and Settings render their hero using the original home real gradient and exact classic layout', () => {
  for (const value of ['.055 green:.16 blue:.29', '.025 green:.31 blue:.34', '.10 green:.34 blue:.66', '.02 green:.52 blue:.57']) {
    assert.ok(home.includes(value), `missing home gradient ${value}`);
    assert.ok(shared.includes(value), `shared card must match home color ${value}`);
  }
  assert.match(shared, /\+ \(Class\)layerClass \{ return \[CAGradientLayer class\]; \}/);
  assert.match(shared, /gradient\.startPoint = CGPointMake\(0, 0\)/);
  assert.match(shared, /gradient\.endPoint = CGPointMake\(1, 1\)/);
  assert.match(shared, /traitCollectionDidChange:/);
  for (const marker of ['imageNamed:@"AutoPickHomeLogo"','constraintEqualToConstant:56','cornerRadius = 18.0','constant:14','heroIdentity.spacing = 13','heroText.spacing = 4','systemFontOfSize:21 weight:UIFontWeightBold']) {
    assert.ok(shared.includes(marker), `shared card missing classic style ${marker}`);
  }
  assert.match(monitor, /return \[\[APFClassicHeroView alloc\] initWithTitle:title detail:detail\];/);
  assert.match(settings, /\[self\.stack addArrangedSubview:\[\[APFClassicHeroView alloc\] initWithTitle:title detail:detail\]\];/);
  assert.doesNotMatch(monitor, /hero\.backgroundColor=\[UIColor colorWithDynamicProvider/);
  assert.match(project, /Sources\/APFClassicHeroView\.m/);
});

test('Notification templates and visible system/in-app/detail strings contain no unnecessary blank lines', () => {
  assert.doesNotMatch(menu, /\\n\\n/, 'no literal repeated newline in APFMenu templates');
  assert.match(menu, /APFCompactNotificationText\(content\.body\)/);
  assert.match(menu, /APFCompactNotificationText\(detailBody\.length \? detailBody : content\.body\)/);
  assert.match(menu, /NSString \*safeBody = APFCompactNotificationText/);
  assert.match(menu, /NSString \*safeDetail = APFCompactNotificationText/);
  assert.match(menu, /_detailText = \[APFCompactNotificationText\(body\) copy\]/);
  assert.match(menu, /regularExpressionWithPattern:/);
});
