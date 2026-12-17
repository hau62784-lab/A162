'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ui=fs.readFileSync('Sources/TestViewController.m','utf8');
test('156 → 158: actual server groups keep the original-fee line; no card or Cluster recommendation renders per-member fee rows',()=>{
 const cluster=ui.slice(ui.indexOf('for(NSDictionary *rec in self.clusterRecommendationItems)'),ui.indexOf('- (NSString *)cardIdentityForItem:'));
 assert.doesNotMatch(cluster,/shippingFeeRows|apfCompactFeeRows|apfOriginalFeeLabel|compactServerGroup/);
 assert.doesNotMatch(ui,/Tiền công gốc:/);
 // Build 158: the "#id · fee" rows and the receiver-payment COD note are removed in every mode.
 assert.doesNotMatch(ui,/apfCompactFeeRows|shippingFeeRows|COD theo số tiền thu người nhận/);
 assert.match(ui,/Thu người nhận: %@đ/,'the receiver-payment amount line is still shown when it differs from COD');
 const card=ui.slice(ui.indexOf('BOOL singleMode='),ui.indexOf('NSDictionary *extra=[item[@"displayInfo"]'));
 assert.match(card,/BOOL compactServerGroup=\(\[mode isEqualToString:@"server"\]\|\|clusterMode\)&&\[item\[@"type"\] isEqualToString:@"server_group"\];/);
 assert.match(card,/if\(compactServerGroup\)\{\s*UILabel \*originalFee=\[self apfOriginalFeeLabel:item\[@"totalEarnings"\] shipping:shippingFee sourceGroup:NO\];\s*if\(originalFee\)\[body addArrangedSubview:originalFee\];\s*\}\s*(?:\/\/[^\n]*\n\s*)*NSString \*meta=/);
 assert.equal((ui.match(/\[self apfOriginalFeeLabel:/g)||[]).length,1);
});
