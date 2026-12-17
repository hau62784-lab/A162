#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const agent = fs.readFileSync('frida-agent.js', 'utf8');
const bundle = fs.readFileSync('Sources/frida-agent-bundle.js', 'utf8');
const plist = fs.readFileSync('Sources/Info.plist', 'utf8');
const project = fs.readFileSync('project.yml', 'utf8');
const workflow = fs.readFileSync('.github/workflows/build.yml', 'utf8');
const prefs = fs.readFileSync('Sources/APFPrefs.m', 'utf8');
const app = fs.readFileSync('Sources/AppDelegate.m', 'utf8');
assert.equal(bundle, agent, 'embedded Frida agent exactly equals source agent');
assert.match(agent, /AUTOPICK_AGENT_BUILD\s*=\s*162/);
assert.match(plist, /<key>CFBundleShortVersionString<\/key>\s*<string>6\.6\.12<\/string>/);
assert.match(plist, /<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
assert.match(project, /MARKETING_VERSION: "6\.6\.12"/);
assert.match(project, /CURRENT_PROJECT_VERSION: "162"/);
for (const name of ['AutoPick-Build162.xcresult', 'build162-xcode-diagnostics', 'build162.ipa', 'build162-ipa', 'build162-source.zip'])
  assert.ok(workflow.includes(name), `CI contains ${name}`);
assert.match(workflow, /grep -Fx "162"/);
assert.match(prefs, /_keepScreenAwake = YES/);
assert.match(app, /UIApplication\.sharedApplication\.idleTimerDisabled = keepAwake/);
assert.match(app, /applicationDidEnterBackground:[\s\S]{0,180}idleTimerDisabled = NO/);
assert.match(workflow, /node --test --test-concurrency=1 tests\/\*\.test\.js/);
console.log('PASS Build 126 release acceptance: app/agent/CI version parity, screen-awake default and regression suite wiring');
