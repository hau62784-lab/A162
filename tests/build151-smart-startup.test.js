'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = p => fs.readFileSync(p, 'utf8');
const controller = read('Sources/FridaController.m');
const header = read('Sources/FridaController.h');
const app = read('Sources/AppDelegate.m');
const home = read('Sources/TestViewController.m');
const plist = read('Sources/Info.plist');
const project = read('project.yml');
const workflow = read('.github/workflows/build.yml');
const source = read('frida-agent.js');
const bundle = read('Sources/frida-agent-bundle.js');

test('Build 152 startup guard starts before Home and never runs on foreground transitions', () => {
  const launch = app.slice(app.indexOf('didFinishLaunchingWithOptions:'),app.indexOf('#pragma mark - UNUserNotificationCenterDelegate'));
  assert.ok(launch.indexOf('prepareFoodyAtColdLaunch') >= 0);
  assert.ok(launch.indexOf('prepareFoodyAtColdLaunch') < launch.indexOf('self.window ='));
  const foreground = app.slice(app.indexOf('- (void)applicationWillEnterForeground:'),app.indexOf('- (void)applicationWillTerminate:'));
  assert.doesNotMatch(foreground, /prepareFoodyAtColdLaunch|killall|kill_sync/);
  assert.match(header, /APFFoodyStartupDidFinishNotification/);
  assert.match(controller, /if \(!\[self isStartupReady\]\)/);
});

test('Preserve only a valid prior Attach with PID, start time, bundle, and process name', () => {
  assert.match(controller, /kAPFFoodyLastAttachedProcess/);
  assert.match(controller, /KERN_PROC_PID/);
  assert.match(controller, /p_starttime/);
  assert.match(controller, /strcmp\(info\.kp_proc\.p_comm, "FoodDriverVN"\)/);
  assert.match(controller, /g_strcmp0\(bundle, kFoodyBundleID\) == 0/);
  const cold = controller.slice(controller.indexOf('- (BOOL)prepareFoodyColdLaunchLocked:'), controller.indexOf('- (void)prepareFoodyAtColdLaunch'));
  for(const piece of ['previous[@"pid"]','previous[@"fingerprint"]','previous[@"bundle_id"]','validPriorAttach','FOODY.STARTUP.PRESERVED_PRIOR_ATTACH'])
    assert.ok(cold.includes(piece),piece);
  assert.ok(cold.indexOf('if (validPriorAttach)') < cold.indexOf('APFKillFoodDriverVNWithCommand()'));
  assert.match(controller, /rememberSuccessfulAttachToPid:pid/);
  assert.ok(controller.indexOf('self.scriptReady = YES;') < controller.indexOf('[self rememberSuccessfulAttachToPid:pid]'));
});

test('Kill is verified and an unsuccessful startup cannot become a Spawn', () => {
  assert.match(controller, /posix_spawn\(/);
  assert.match(controller, /"FoodDriverVN"/);
  assert.match(controller, /PATH=\/var\/jb\/usr\/bin:\/var\/jb\/bin/);
  assert.match(controller, /frida_device_kill_sync\(dev, pid/);
  assert.match(controller, /FOODY.STARTUP.KILL_VERIFIED/);
  assert.match(controller, /FOODY.STARTUP.KILL_NOT_CONFIRMED/);
  assert.match(home, /↻ THỬ LẠI/);
  assert.match(home, /APFFoodyStartupDidFinishNotification/);
  assert.match(home, /if \(!\[frida isStartupReady\]\)/);
  assert.match(home, /\[frida prepareFoodyAtColdLaunch\]/);
  assert.doesNotMatch(controller.slice(controller.lastIndexOf('- (void)detach {')), /clearRememberedAttach/);
});

test('Build 153 release metadata matches, embedded JS identical to source', () => {
  assert.match(plist, /<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
  assert.match(project, /CURRENT_PROJECT_VERSION: "162"/);
  assert.match(workflow, /build162-ipa/);
  assert.match(source, /AUTOPICK_AGENT_BUILD\s*=\s*162/);
  assert.equal(source,bundle);
});
