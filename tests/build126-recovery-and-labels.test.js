'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

const agent = fs.readFileSync('frida-agent.js', 'utf8');
const menu = fs.readFileSync('Sources/APFMenu.m', 'utf8');
const bridge = fs.readFileSync('Sources/FridaController.m', 'utf8');
const ui = fs.readFileSync('Sources/TestViewController.m', 'utf8');
const monitor = fs.readFileSync('Sources/APFOperationMonitorViewController.m', 'utf8');

// A restored request is still recorded first, but recovery must not replay a banner,
// system notification, sound or vibration on every Spawn/Attach/Frida restart.
const unknownStart = menu.indexOf('+ (void)notifyPickUnknown:(NSDictionary *)result');
const unknownEnd = menu.indexOf('+ (void)notifySuccessDetail:', unknownStart);
assert.ok(unknownStart >= 0 && unknownEnd > unknownStart, 'UNKNOWN notification method exists');
const unknownMethod = menu.slice(unknownStart, unknownEnd);
const upsertAt = unknownMethod.indexOf('[self upsertUnknownPickRecord:result];');
const restoredGuardAt = unknownMethod.indexOf('if ([result[@"restored"] boolValue])');
assert.ok(upsertAt >= 0 && restoredGuardAt > upsertAt,
  'recovered UNKNOWN is persisted before notification suppression');
const guardEnd = unknownMethod.indexOf('return;', restoredGuardAt);
const vibrateAt = unknownMethod.indexOf('AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)');
const inAppAt = unknownMethod.indexOf('showInAppNotificationWithTitle:');
const systemAt = unknownMethod.indexOf('showSystemNotification:title');
assert.ok(guardEnd > restoredGuardAt && vibrateAt > guardEnd && inAppAt > guardEnd && systemAt > guardEnd,
  'restored requests return before vibration, in-app banner and iOS notification');
assert.doesNotMatch(unknownMethod, /PICK\.RECOVERY\.NOTIFICATION_SUPPRESSED/,
  'restored UNKNOWN rows must not emit repetitive startup logs');
assert.match(bridge, /innerType isEqualToString:@"pick_unknown"[\s\S]*?\[APFMenu notifyPickUnknown:payload\]/,
  'normal UNKNOWN events still flow through the notification/ledger handler');
assert.match(agent, /sendEvent\('pick_unknown',[\s\S]*?restored: true/,
  'only the durable-ledger recovery event carries the restored marker');

// Display capitalization is normalized without changing stored preference values.
assert.match(menu, /caseInsensitiveCompare:@"batch"[\s\S]*?return @"BATCH"/);
assert.match(menu, /caseInsensitiveCompare:@"mpick"[\s\S]*?return @"MPICK"/);
assert.match(menu, /Cách gửi Server:[\s\S]{0,100}@"BATCH"/);
assert.match(menu, /BATCH là mặc định/);
assert.match(ui, /initWithItems:@\[@"MPICK",@"BATCH"\]/);
assert.match(ui, /BATCH mặc định gửi từng ID/);
assert.match(ui, /serverPickMethod=seg\.selectedSegmentIndex==1\?@"batch":@"mpick"/,
  'persisted internal values remain lowercase');
assert.match(monitor, /caseInsensitiveCompare:@"cluster batch"[\s\S]*?mechanism = @"BATCH"/);

// Vietnamese filter reasons and runtime status messages retain proper diacritics.
for (const bad of ['Gia thap', 'Gia cao', 'Qua gan', 'Xa qua', 'COD thap', 'Loai ' ,
  'Cai dat thanh cong', 'BAT AUTO', 'TAT AUTO']) {
  assert.ok(!agent.includes(bad), 'legacy unaccented phrase removed: ' + bad);
}
for (const good of ['Giá thấp', 'Giá cao', 'Quá gần', 'Quá xa', 'COD thấp',
  'Cài đặt thành công', 'Vòng xử lý đã khởi chạy', 'TẮT TỰ ĐỘNG']) {
  assert.ok(agent.includes(good), 'accented Vietnamese phrase present: ' + good);
}

console.log('PASS Build126 recovery notification suppression, BATCH/MPICK labels and Vietnamese diacritics');
