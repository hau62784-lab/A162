'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const ui=fs.readFileSync('Sources/TestViewController.m','utf8');
function section(a,b){const i=ui.indexOf(a),j=ui.indexOf(b,i+a.length);assert.ok(i>=0&&j>i);return ui.slice(i,j);}
const rec=section('- (void)renderClusterRecommendations {','- (NSString *)cardIdentityForItem:');
const tap=section('- (void)clusterQuickPickTapped:','- (void)clusterPickSelectedTapped {');
const gate=section('- (BOOL)clusterQuickPickBlockedForIDs:','- (NSArray<NSNumber *> *)sortedSelectedClusterIDs');
test('both matching and nonmatching displayed proposals have a Batch button',()=>{
 assert.match(rec,/Ngoài ngưỡng lọc tự động/);assert.doesNotMatch(rec,/if\s*\(\s*!?filterPassed\s*\)/);assert.match(rec,/PICK nhanh tổ hợp %ld đơn · BATCH/);assert.match(rec,/quick\.enabled=quickEligible/);assert.match(rec,/quickEligible\?UIColor.systemBlueColor:UIColor.systemGrayColor/);
});
test('manual tap ignores automatic filters but validates stale recommendation and protected members',()=>{
 assert.doesNotMatch(tap,/filterPassed/);assert.match(tap,/!sender.enabled/);assert.match(tap,/containsObject:rec/);assert.match(tap,/clusterQuickPickBlockedForIDs:ids/);assert.match(gate,/if\(!ids.count\)return YES/);assert.match(gate,/@"SENDING",@"SUCCESS",@"UNKNOWN"/);assert.match(tap,/\[self clusterPickSelectedTapped\]/);
});
test('manual status changes invalidate recommendation rendering cache',()=>{
 const notifications=section('- (void)handleNotify:','#pragma mark - Actions');assert.equal((notifications.match(/recommendationCacheValid=NO/g)||[]).length,4);const dispatch=section('- (void)clusterPickSelectedTapped {','- (void)dealloc');assert.match(dispatch,/SENDING";\s*self.recommendationCacheValid=NO;/);
});
