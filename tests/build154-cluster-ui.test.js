'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const ui = fs.readFileSync(path.join(root, 'Sources/TestViewController.m'), 'utf8');
const body = (start, end) => {
  const i = ui.indexOf(start), j = ui.indexOf(end, i + start.length);
  assert.ok(i >= 0 && j > i);
  return ui.slice(i, j);
};
test('Cluster UI retains only the existing quick recommendation action', () => {
  assert.doesNotMatch(ui, /Chọn tổ hợp này|PICK đã chọn|Chọn đơn\/chùm này|clusterSelectionStatusLabel|clusterPickSelectedButton/);
  assert.doesNotMatch(ui, /@selector\(clusterUnitSelectionTapped:|@selector\(clusterRecommendationTapped:/);
  const rec = body('- (void)renderClusterRecommendations {','- (NSString *)cardIdentityForItem:');
  assert.match(rec,/BOOL quickEligible=!\[self clusterQuickPickBlockedForIDs:ids\];[\s\S]*?PICK nhanh tổ hợp[\s\S]*?@selector\(clusterQuickPickTapped:\)/);
  assert.ok(ui.indexOf('[stack addArrangedSubview:self.clusterRecommendationStack]') < ui.indexOf('[stack addArrangedSubview:self.orderCardsStack]'));
});
test('Cluster presentation groups server orders before other rows before applying existing sort', () => {
  const render = body('- (void)renderVisibleOrderItems {','- (void)appendPreparedOrderCards:');
  assert.match(render,/if\(clusterMode\)\{\s*BOOL aGroup=\[a\[@"type"\] isEqualToString:@"server_group"\];\s*BOOL bGroup=\[b\[@"type"\] isEqualToString:@"server_group"\];\s*if\(aGroup!=bGroup\)return aGroup\?NSOrderedAscending:NSOrderedDescending;\s*\}/);
  assert.ok(render.indexOf('if(aGroup!=bGroup)') < render.indexOf('if(self.orderSortControl.selectedSegmentIndex==1)'));
  assert.match(render,/distanceKm/);
  assert.match(render,/totalShippingFee/);
  assert.match(render,/tổ hợp đạt bộ lọc/);
});
test('Raw Cluster rows retain details and show direct type-specific Batch actions', () => {
  const cards = body('- (void)appendPreparedOrderCards:','- (void)commitPreparedOrderCards:');
  assert.match(cards,/APFOrderDirectionText\(item\)/);
  assert.match(cards,/pickupAddress/);
  assert.match(cards,/dropoffAddress/);
  assert.match(cards,/totalCOD/);
  assert.match(cards,/clusterReason/);
  assert.match(cards,/clusterMode\?\(isGroup\|\|isSingle\)/);
  assert.match(cards,/PICK chùm Server %lu đơn · BATCH/);
  assert.match(cards,/PICK đơn lẻ · BATCH/);
  assert.match(cards,/if\(unavailable\|\|duplicate\|\|isReserved\)eligible=NO/);
  assert.match(cards,/UNKNOWN/);
  assert.match(cards,/@selector\(manualPickCardTapped:\)/);
});
test('Existing quick action keeps stale recommendation and state guards', () => {
  const quick = body('- (void)clusterQuickPickTapped:', '- (void)clusterPickSelectedTapped {');
  assert.match(quick,/activeMode isEqualToString:@"cluster"/);
  assert.match(quick,/containsObject:rec/);
  assert.doesNotMatch(quick,/filterPassed/);
  assert.match(quick,/clusterQuickPickBlockedForIDs:ids/);
  assert.match(quick,/manualStatusForOrderIDs:ids/);
  assert.match(quick,/\[self clusterPickSelectedTapped\]/);
});
