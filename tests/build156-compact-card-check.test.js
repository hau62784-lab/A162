const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..','Sources',name),'utf8');
const header=read('APFCompactCheck.h'),menu=read('APFMenu.m'),ui=read('TestViewController.m');
test('shared 28pt cached icon, blue fill, selected and mixed marks, 44pt individual hit target',()=>{
 assert.match(header,/CGSizeMake\(28,28\)/);assert.match(header,/dispatch_once\(&once/);assert.match(header,/colorWithRed:0\.0 green:0\.478431 blue:1\.0/);assert.match(header,/i==1/);assert.match(header,/UIColor\.whiteColor setStroke/);
 for(const s of [menu,ui])assert.match(s,/check\.widthAnchor constraintEqualToConstant:44/);
});
test('select all uses the same compact icon in both views, including partial selection',()=>{
 assert.match(menu,/APFApplyCompactCheck\(self\.allCheck,all\?1:\(self\.selected\.count\?2:0\)/);
 assert.match(ui,/APFApplyCompactCheck\(self\.singleSelectAll,all\?1:\(count\?2:0\)/);
 assert.doesNotMatch(ui,/[@"](?:☑|☐) (?:Bỏ chọn tất cả|Chọn tất cả đơn khả dụng)/);
});
test('card and individual check share one selection handler and exclude embedded controls',()=>{
 assert.match(header,/isKindOfClass:UIControl\.class\]\)return NO/);
 assert.match(menu,/assignmentCardTapped:[\s\S]*?toggleMemberAtIndex:tap\.view\.tag/);
 assert.match(menu,/toggleMember:\(UIButton \*\)b \{\[self toggleMemberAtIndex:b\.tag\]/);
 assert.match(ui,/indexOfObject:tap\.view/);assert.match(ui,/singleSelectionTapped:\(UIButton \*\)sender \{\[self toggleSingleAtIndex:sender\.tag\]/);
 assert.match(ui,/toggleSingleAtIndex:\(NSInteger\)index[\s\S]*?\[self singleItemEligible:item\]/);
 for(const s of [menu,ui])assert.match(s,/return APFCardTapAcceptsTouch\(recognizer,touch\)/);
});

test('select-all stays centered with an invariant title and accessible state',()=>{
 assert.match(header,/contentHorizontalAlignment=UIControlContentHorizontalAlignmentCenter/);
 assert.match(menu,/APFApplyCompactCheck\(self\.allCheck,all\?1:\(self\.selected\.count\?2:0\),self\.ids\.count>0,@"Chọn tất cả đơn hàng"\)/);
 assert.match(ui,/APFApplyCompactCheck\(self\.singleSelectAll,all\?1:\(count\?2:0\),eligible\.count>0,@"Chọn tất cả đơn khả dụng"\)/);
 assert.match(header,/accessibilityHint=title\.length\?\(state==1\?@"Bỏ chọn tất cả":@"Chọn tất cả"\):nil/);
});
