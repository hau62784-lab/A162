'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
test('native shared notification formatter output', {skip:process.platform!=='darwin'},()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'apf-notify-'));
 try {
  const bin=path.join(dir,'notify-test');
  execFileSync('xcrun',['clang','-fobjc-arc','-framework','Foundation','tests/native/notification_format_test.m','-o',bin],{stdio:'inherit'});
  execFileSync(bin,{stdio:'inherit'});
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('foreground and background use the shared formatter and colored actual detail',()=>{
 const menu=fs.readFileSync('Sources/APFMenu.m','utf8');
 const format=fs.readFileSync('Sources/APFNotificationFormat.h','utf8');
 assert.match(menu,/APFNotificationFormatBatch\(summary,modeLabel,mechanism/);
 assert.match(menu,/styledBodyView\.attributedText=APFNotificationStyledText/);
 assert.match(menu,/bodyLabel\.attributedText=APFNotificationStyledText/);
 assert.match(menu,/NSTextAttachment/);
 assert.match(menu,/APFNFMatchHeader\(/);
 assert.doesNotMatch(menu,/Shipping fee/);
 assert.match(format,/successFeesExact\?APFNFMoney\(shipping\[@"successfulShippingFee"\]\)/);
 assert.match(format,/APFNFCOD\(rows,single,YES,success\)/);
});
