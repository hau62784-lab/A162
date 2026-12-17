'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ui=fs.readFileSync('Sources/TestViewController.m','utf8');
const menu=fs.readFileSync('Sources/APFMenu.m','utf8');
test('Assignment uses the same eight direction colors as list cards',()=>{
 const palette=s=>s.match(/colors\[\]=\{([^}]+)\}/)[1];
 assert.equal(palette(menu),palette(ui));
 assert.equal(palette(menu).split(',').length,8);
 assert.match(menu,/row\.layer\.borderColor=APFAssignmentDirectionColor\(m\[@"direction"\]\)\.CGColor/);
 assert.match(menu,/index<0\|\|index>=8/);
});
test('Single uses the shared match price for display and sorting',()=>{
 assert.match(ui,/mainPrice=\[shippingFee isKindOfClass:NSNumber.class\]/);
 assert.doesNotMatch(ui,/Shipping fee riêng/);
 assert.match(ui,/priceKey=\[mode isEqualToString:@"single"\]\?@"singleMatchPrice":@"totalShippingFee"/);
 assert.match(ui,/id shippingFee=singleMode\?item\[@"shippingFee"\]:item\[@"totalShippingFee"\];/);
});
test('Cluster declares known flags before use, and does not render unknown COD as zero',()=>{
 const block=ui.slice(ui.indexOf('for(NSDictionary *rec in self.clusterRecommendationItems)'),ui.indexOf('- (NSString *)cardIdentityForItem:'));
 assert.ok(block.includes('BOOL kmKnown='));
 assert.ok(block.includes('BOOL codKnown='));
 assert.ok(block.indexOf('BOOL kmKnown=')<block.indexOf('kmKnown?'));
 assert.ok(block.indexOf('BOOL codKnown=')<block.indexOf('codKnown?'));
 assert.match(block,/if\(!codKnown\)/);
});
