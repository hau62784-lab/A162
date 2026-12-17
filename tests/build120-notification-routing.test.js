#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const app = fs.readFileSync('Sources/AppDelegate.m', 'utf8');
const menu = fs.readFileSync('Sources/APFMenu.m', 'utf8');
const header = fs.readFileSync('Sources/APFMenu.h', 'utf8');

const willStart = app.indexOf('- (void)userNotificationCenter:(UNUserNotificationCenter *)center\n       willPresentNotification:');
const didStart = app.indexOf('- (void)userNotificationCenter:(UNUserNotificationCenter *)center\ndidReceiveNotificationResponse:', willStart);
assert.ok(willStart >= 0 && didStart > willStart, 'foreground and tap delegates are present');
const willPresent = app.slice(willStart, didStart);
assert.match(willPresent, /showInAppNotificationWithTitle:title body:body detailBody:detailBody/);
assert.match(willPresent, /completionHandler\(UNNotificationPresentationOptionNone\)/,
  'foreground iOS banner must be suppressed to avoid duplicate notifications');
assert.doesNotMatch(willPresent, /UNNotificationPresentationOptionBanner/);
const didReceive = app.slice(didStart, app.indexOf('#pragma mark - App log', didStart));
assert.match(didReceive, /showNotificationDetailWithTitle:title body:detailBody/,
  'tapping a background iOS notification opens its detail popup');

assert.match(header, /showInAppNotificationWithTitle:/);
assert.match(header, /showNotificationDetailWithTitle:/);
assert.match(header, /resumeInAppNotifications/);
assert.match(app, /applicationDidBecomeActive:[\s\S]*?resumeInAppNotifications/);
assert.match(menu, /static APFInAppNotificationBanner \*gInAppNotificationBanner/);
assert.match(menu, /static NSMutableArray<NSDictionary \*> \*gInAppNotificationQueue/);
assert.match(menu, /forControlEvents:UIControlEventTouchUpInside/,
  'the in-app banner is tappable');
assert.match(menu, /showNextInAppNotificationBanner/);
assert.match(menu, /UIWindow \*hostWindow = \[self keyWindow\]/, 'foreground banner attaches to the key window instead of a transient child controller');
assert.match(menu, /gInAppNotificationQueue\.count > 20/,
  'notification queue is bounded');
assert.match(menu, /openInAppNotificationBanner:[\s\S]*?showNotificationDetailWithTitle:title body:body/);
assert.match(menu, /dismissInAppNotificationBanner:[\s\S]*?showNextInAppNotificationBanner/);
assert.match(menu, /closeDetail[\s\S]*?dismissViewControllerAnimated:YES completion:\^\{ \[APFMenu resumeInAppNotifications\]\; \}/,
  'the next queued banner waits until the user closes the full-detail popup');

const systemStart = menu.indexOf('+ (void)showSystemNotification:');
const systemEnd = menu.indexOf('\n+ (void)showInAppNotificationWithTitle:', systemStart);
const systemMethod = menu.slice(systemStart, systemEnd);
assert.match(systemMethod, /applicationState == UIApplicationStateActive[\s\S]*?showInAppNotificationWithTitle:[\s\S]*?return/);
assert.match(systemMethod, /UNMutableNotificationContent/,
  'background notifications retain the native iOS notification path');
assert.match(menu, /if \(appState == UIApplicationStateActive\) \{[\s\S]{0,140}showInAppNotificationWithTitle:[\s\S]{0,200}\} else if \(p\.systemNotify\)/,
  'order-match notifications branch correctly between foreground and background');
assert.match(menu, /if \(appState == UIApplicationStateActive\) \{[\s\S]{0,180}showInAppNotificationWithTitle:[\s\S]{0,200}\} else if \(forceNotify \|\| notificationPrefs\.systemNotify\)/,
  'PICK result notifications branch correctly between foreground and background');
assert.match(menu, /if \(forceNotify \|\| prefs\.notifyOnSuccess \|\| prefs\.notifyOnMatch\)[\s\S]*?showInAppNotificationWithTitle/,
  'Batch summary is delivered in-app while foreground');
console.log('PASS Build 120 foreground notification queue, tappable detail popup and background iOS routing');
