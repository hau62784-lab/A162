'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const native=fs.readFileSync('Sources/APFMenu.m','utf8');
function between(a,b){const begin=native.indexOf(a);assert.ok(begin>=0,a);const end=native.indexOf(b,begin+a.length);assert.ok(end>begin,b);return native.slice(begin,end);}
const assignment=between('+ (void)showAssignmentPrompt:', '+ (void)showModePickTestValidationError:');
const batch=between('+ (void)showBatchPickSummary:', '+ (void)showPickResult:');
const pick=between('+ (void)showPickResult:', '+ (void)notifyPickUnknown:');
const unknown=between('+ (void)notifyPickUnknown:', '+ (void)notifySuccessDetail:');
test('Build148 hotfix restores Build147 assignment popup & background notification wording/spacing',()=>{
  assert.match(assignment, /@"\\nSố đơn đọc được: %lu\/%ld"/);
  assert.match(assignment, /@"\\nMã đơn: %@%@"/);
  assert.match(assignment, /@"\\nDữ liệu chùm chưa đủ mã đơn;/);
  assert.match(assignment, /@"\\nChưa có request context/);
  assert.doesNotMatch(assignment, /@"\\n\\nMã đơn: %@%@"/);
  assert.match(assignment,/showSystemNotification:title body:message/);
  assert.match(assignment,/APFAssignmentSelectionController/);
  assert.match(native,/PICK %lu ĐƠN · BATCH/);
});
test('Build148 hotfix preserves Build147 Assignment pick/Batch/UNKNOWN line-spacing, Build148 spacing otherwise',()=>{
  const formatter=fs.readFileSync('Sources/APFNotificationFormat.h','utf8');
  assert.match(batch,/APFNotificationFormatBatch\(summary,modeLabel,mechanism/);
  assert.match(formatter,/Cách gửi: %@/);
  assert.match(formatter,/componentsJoinedByString:@"\\n"/);
  assert.doesNotMatch(formatter,/\\n\\n/);
  assert.match(pick,/NSMutableString \*bodyText = \[NSMutableString stringWithFormat:@"%@\\nCách gửi: %@",displayInfo,mechanism\]/);
  assert.match(pick,/NSString \*reasonLine=APFNFCleanReason\(\[reasonPrefix stringByAppendingString:message\]\);/);
  assert.match(pick,/if\(reasonLine\.length&&\[message caseInsensitiveCompare:@"rejected"\]!=NSOrderedSame\)\[bodyText appendFormat:@"\\n%@",reasonLine\];/);
  assert.doesNotMatch(pick,/@"%@\\nCách gửi: %@\\n\\n/);
  assert.match(unknown, /assignmentId\.length\s*\? @"%@\\nCách gửi: %@\\n%@\\nKhông tự gửi lại;/);
  assert.match(unknown, /: @"%@\\nCách gửi: %@\\n%@\\nKhông tự gửi lại;/);
});
