'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const read = p => fs.readFileSync(p, 'utf8');
const logs = read('Sources/APFLogViewerController.m');
const monitor = read('Sources/APFOperationMonitorViewController.m');
const settings = read('Sources/APFMainTabController.m');
const shared = read('Sources/APFClassicHeroView.m');
const menu = read('Sources/APFMenu.m');
const project = read('project.yml');

test('Operational logs header reuses the exact gradient-backed Classic hero', () => {
  assert.match(logs, /#import "APFClassicHeroView.h"/);
  assert.match(logs, /APFClassicHeroView \*heroCard = \[\[APFClassicHeroView alloc\]/);
  assert.match(logs, /initWithTitle:@"Nhật ký vận hành"/);
  assert.match(logs, /\[header addArrangedSubview:heroCard\]/);
  assert.doesNotMatch(logs, /heroCard\.backgroundColor|heroCard\.layer\.cornerRadius/);
  assert.match(monitor, /\[\[APFClassicHeroView alloc\] initWithTitle:title detail:detail\]/);
  assert.match(settings, /\[\[APFClassicHeroView alloc\] initWithTitle:title detail:detail\]/);
  assert.match(shared, /\+ \(Class\)layerClass \{ return \[CAGradientLayer class\]; \}/);
  assert.match(shared, /imageNamed:@"AutoPickHomeLogo"/);
  for (const v of ['.055 green:.16 blue:.29', '.025 green:.31 blue:.34', '.10 green:.34 blue:.66', '.02 green:.52 blue:.57']) {
    assert.ok(shared.includes(v));
  }
  assert.match(project, /Sources\/APFLogViewerController\.m/);
});

test('The existing compact notifications logic is preserved', () => {
  assert.match(menu, /NSString \*safeBody = APFCompactNotificationText/);
  assert.match(menu, /NSString \*safeDetail = APFCompactNotificationText/);
  assert.doesNotMatch(menu, /\\n\\n/);
});
