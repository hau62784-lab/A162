'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

const header = fs.readFileSync('Sources/APFLogManager.h', 'utf8');
const implementation = fs.readFileSync('Sources/APFLogManager.m', 'utf8');
const menu = fs.readFileSync('Sources/APFMenu.m', 'utf8');

assert.match(header, /source:\(NSString\s*\*\)source\s+correlationID:\(nullable NSString\s*\*\)correlationID\s+context:/,
  'APFLogManager public selector requires correlationID: between source: and context:');
assert.match(implementation, /source:\(NSString\s*\*\)source\s+correlationID:\(NSString\s*\*\)correlationID\s+context:/,
  'APFLogManager implementation must match the declared selector');
assert.match(menu, /message:body source:@"NOTIFY"\s+correlationID:\(assignmentId\.length \? assignmentId : nil\)\s+context:/,
  'forced Assignment result log must pass correlationID:');
assert.match(menu, /logWithLevel:APFLogLevelWarning\s+code:@"NOTIFY\.PICK_UNKNOWN"\s+message:body source:@"NOTIFY"\s+correlationID:\(assignmentId\.length \? assignmentId : nil\)\s+context:/,
  'PICK UNKNOWN uses the declared logWithLevel selector when attaching a correlation ID');
assert.match(menu, /logWithLevel:\(keepReserved \? APFLogLevelSuccess : APFLogLevelWarning\)\s+code:@"PICK\.UNKNOWN\.RECONCILED"[\s\S]{0,420}source:@"PICK"\s+correlationID:\(requestId\.length \? requestId : \(batchId\.length \? batchId : nil\)\)\s+context:/,
  'manual UNKNOWN reconciliation must pass the required correlationID: selector argument');
assert.doesNotMatch(menu, /logWithLevel:\(keepReserved \? APFLogLevelSuccess : APFLogLevelWarning\)[\s\S]{0,420}source:@"PICK"\s+context:/,
  'manual UNKNOWN reconciliation must not omit correlationID:');
assert.doesNotMatch(menu, /logWarning:@"NOTIFY\.PICK_UNKNOWN"[^;]*correlationID:/,
  'logWarning convenience selector must not be called with an unsupported correlationID: argument');
const directLogCalls = menu.split('logWithLevel:').slice(1).map(part => {
  const end = part.indexOf('];');
  return end >= 0 ? part.slice(0, end) : part;
});
assert.ok(directLogCalls.length >= 4, 'expected the four direct logWithLevel call sites in APFMenu');
for (const [index, call] of directLogCalls.entries()) {
  assert.match(call, /correlationID:/, `APFLogManager direct call ${index + 1} must include the required correlationID: selector`);
}

console.log('logging-api-signature.test.js: PASS');
