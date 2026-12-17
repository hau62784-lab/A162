'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ui = fs.readFileSync('Sources/TestViewController.m','utf8');
function section(start,end){const a=ui.indexOf(start),b=ui.indexOf(end,a+start.length);assert.ok(a>=0&&b>a);return ui.slice(a,b);}
const panel=section('- (UIView *)orderAddressPanelWithShop:', '- (NSString *)routeDisplayText:');
const rec=section('- (void)renderClusterRecommendations {','- (NSString *)cardIdentityForItem:');
const raw=section('- (void)appendPreparedOrderCards:','- (void)commitPreparedOrderCards:');
test('recommendations and server cards share one full-width pickup/dropoff panel',()=>{
  assert.match(rec,/orderAddressPanelWithShop:pickShop pickup:pick dropoff:drop/);
  assert.match(raw,/orderAddressPanelWithShop:pickShop pickup:pick dropoff:drop/);
  assert.equal((panel.match(/ĐIỂM LẤY HÀNG/g)||[]).length,1);
  assert.equal((panel.match(/ĐIỂM GIAO HÀNG/g)||[]).length,1);
  assert.ok(panel.indexOf('ĐIỂM LẤY HÀNG')<panel.indexOf('ĐIỂM GIAO HÀNG'));
  assert.match(panel,/pickupAddressLabel\.numberOfLines=0/);
  assert.match(panel,/dropAddressLabel\.numberOfLines=0/);
});
test('proposal summary follows first pickup and last delivery in route order and keeps metadata',()=>{
  assert.match(rec,/if\(!firstPickup&&\[stop\[@"type"\] isEqualToString:@"P"\]\)firstPickup=stop/);
  assert.match(rec,/if\(\[stop\[@"type"\] isEqualToString:@"D"\]\)lastDropoff=stop/);
  assert.match(rec,/firstPickup\[@"shop"\]/);
  assert.match(rec,/firstPickup\[@"address"\]/);
  assert.match(rec,/lastDropoff\[@"address"\]/);
  assert.match(rec,/Điểm lấy chưa rõ/);
  assert.match(rec,/Điểm giao chưa rõ/);
  assert.match(rec,/totalCOD/);assert.match(rec,/APFOrderDirectionText\(rec\)/);
  assert.ok(rec.indexOf('MÃ ĐƠN')<rec.indexOf('orderAddressPanelWithShop:'));
});
test('route details and disclosure controls are removed entirely',()=>{
  assert.doesNotMatch(ui,/appendOptionalRouteDetails|Xem chi tiết tuyến|Thu gọn chi tiết tuyến/);
  assert.doesNotMatch(rec,/stopLabel/);assert.doesNotMatch(raw,/stopLabel|allStops/);
  assert.equal((rec.match(/orderAddressPanelWithShop:pickShop pickup:pick dropoff:drop/g)||[]).length,1);
  assert.equal((raw.match(/orderAddressPanelWithShop:pickShop pickup:pick dropoff:drop/g)||[]).length,1);
});
test('summary-only presentation preserves existing filter and manual action checks',()=>{
  assert.match(rec,/BOOL quickEligible=!\[self clusterQuickPickBlockedForIDs:ids\];[\s\S]*?@selector\(clusterQuickPickTapped:\)/);
  assert.match(raw,/clusterReason/);assert.match(raw,/safetyReasons/);
  assert.match(raw,/if\(unavailable\|\|duplicate\|\|isReserved\)eligible=NO/);
  assert.match(raw,/@selector\(manualPickCardTapped:\)/);
});
