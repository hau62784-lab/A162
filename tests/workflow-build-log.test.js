'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

const workflow = fs.readFileSync('.github/workflows/build.yml', 'utf8');
const buildStepStart = workflow.indexOf('      - name: Build app');
const buildStepEnd = workflow.indexOf('      - name: Upload Xcode diagnostics', buildStepStart);
assert.ok(buildStepStart >= 0 && buildStepEnd > buildStepStart, 'Build app step exists');
const buildStep = workflow.slice(buildStepStart, buildStepEnd);
assert.match(buildStep, /LOG_DIR="build-logs"/);
assert.match(buildStep, /mkdir -p "\$LOG_DIR"/);
assert.match(buildStep, /-derivedDataPath build/);
assert.match(buildStep, /-resultBundlePath build\/AutoPick-Build162\.xcresult/);
assert.match(buildStep, /tee "\$LOG_DIR\/xcodebuild\.log"/);
assert.doesNotMatch(buildStep, /tee build\/xcodebuild\.log/,
  'tee output must not be placed inside the directory owned by xcodebuild clean/build');
assert.match(workflow, /build-logs\/xcodebuild\.log/,
  'diagnostic artifact must upload the stable log path');
console.log('workflow-build-log.test.js: PASS');

assert.match(workflow, /APFMainTabController/);
assert.match(workflow, /APFLogManager/);
assert.match(workflow, /APFLogViewerController/);
