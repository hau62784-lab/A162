#import <Foundation/Foundation.h>
#import "../../Sources/APFNotificationFormat.h"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>

static NSDictionary *Fixture(NSArray *states,NSInteger success,NSInteger failed,NSInteger unknown,NSInteger pending,NSInteger notSent){
    NSArray *ids=@[@1067609633,@1067608428,@1067628798,@1067628813,@1067628962],*fees=@[@78045,@15217,@28560,@45438,@19814],*cod=@[@0,@0,@0,@395200,@229000];
    NSMutableArray *rows=[NSMutableArray array];
    NSInteger sums[5]={0},counts[5]={0};
    for(NSUInteger i=0;i<ids.count;i++){
        APFNFStatus s=APFNFStatusFor(states[i]);sums[s]+=[fees[i] integerValue];counts[s]++;
        [rows addObject:@{@"orderId":ids[i],@"status":states[i],@"memberDetails":@{@"shippingFee":fees[i],@"totalCOD":cod[i],@"singleMatchCOD":cod[i],@"sourcePreGroupCode":@"fixture-group",@"sourceOriginalSize":@5}}];
    }
    return @{@"totalCount":@5,@"successCount":@(success),@"failureCount":@(failed),@"unknownCount":@(unknown),@"pendingResponseCount":@(pending),@"notSentCount":@(notSent),@"items":rows,@"shippingAmounts":@{@"totalShippingFee":@187074,@"successfulShippingFee":@(sums[0]),@"failedShippingFee":@(sums[1]),@"unknownShippingFee":@(sums[2]+sums[3]),@"notSentShippingFee":@(sums[4]),@"counts":@{@"success":@(counts[0]),@"failed":@(counts[1]),@"unknown":@(counts[2]+counts[3]),@"notSent":@(counts[4])}},@"direction":@{@"directionText":@"↓ Nam (166°)"}};
}
static void Has(NSString *body,NSString *needle){if(![body containsString:needle]){fprintf(stderr,"missing %s\n%s\n",needle.UTF8String,body.UTF8String);abort();}}
static void Once(NSString *body,NSString *needle){assert([body componentsSeparatedByString:needle].count==2);}
static NSDictionary *Render(NSDictionary *fixture,NSString *mode){
    return APFNotificationFormatBatch(fixture,mode,@"BATCH",@"Server: rejected",@[@"0",@"1"],@"💰 Tiền công ban đầu: 125.098đ",@"");
}
int main(void){@autoreleasepool{
    for(NSString *mode in @[@"SINGLE",@"CLUSTER",@"SERVER",@"ASSIGNMENT"]){
        BOOL dual=[mode isEqual:@"SERVER"]||[mode isEqual:@"CLUSTER"];
        NSString *feeTitle=dual?@"Tiền công riêng thành công":@"Tiền công thành công";
        NSDictionary *partial=Render(Fixture(@[@"SUCCESS",@"FAILED",@"FAILED",@"SUCCESS",@"FAILED"],2,3,0,0,0),mode);
        NSString *body=partial[@"detail"];Has(body,@"📦 5 đơn | ✅ 2 | ❌ 3");
        Has(body,@"✅ Thành công (2 đơn)");Has(body,@"❌ Thất bại (3 đơn)");
        Has(body,@"❌ Đơn bị từ chối: 63.591đ");Has(body,@"💵 COD thành công: 395.200đ");Has(body,@"🧭 Hướng: ↓ Nam (166°)");assert(![body containsString:@"\n\n"]);
        assert(([body hasSuffix:[NSString stringWithFormat:@"💰 %@ (2/5): 123.483đ",feeTitle]]));
        if(dual){Once(body,@"Tiền công ban đầu:");Has(body,@"💰 Tiền công riêng: 187.074đ");}else{assert(![body containsString:@"Tiền công ban đầu:"]);assert(![body containsString:@"Tiền công riêng"]);}
        assert(![body containsString:@"Server: rejected"]);Once(body,@"1067609633");Once(body,@"1067628962");
        Has(partial[@"preview"],@"COD thành công: 395.200đ");
        Has(Render(Fixture(@[@"SUCCESS",@"SUCCESS",@"SUCCESS",@"SUCCESS",@"SUCCESS"],5,0,0,0,0),mode)[@"detail"],[NSString stringWithFormat:@"%@ (5/5): 187.074đ",feeTitle]);
        Has(Render(Fixture(@[@"FAILED",@"FAILED",@"FAILED",@"FAILED",@"FAILED"],0,5,0,0,0),mode)[@"detail"],[NSString stringWithFormat:@"%@ (0/5): 0đ",feeTitle]);
        Has(Render(Fixture(@[@"SUCCESS",@"FAILED",@"FAILED",@"SUCCESS",@"UNKNOWN"],2,2,1,0,0),mode)[@"detail"],@"Phí chưa xác minh: 19.814đ");
        Has(Render(Fixture(@[@"SUBMITTED",@"SUBMITTED",@"SUBMITTED",@"SUBMITTED",@"SUBMITTED"],0,0,0,5,0),mode)[@"detail"],@"Đang chờ phản hồi (5 đơn)");
        Has(Render(Fixture(@[@"SUCCESS",@"FAILED",@"FAILED",@"SUCCESS",@"NOT_SENT"],2,2,0,0,1),mode)[@"detail"],@"Phí chưa gửi: 19.814đ");
        Has(Render(Fixture(@[@"RESULT_RECEIVED",@"RESULT_RECEIVED",@"RESULT_RECEIVED",@"RESULT_RECEIVED",@"RESULT_RECEIVED"],5,0,0,0,0),mode)[@"detail"],[NSString stringWithFormat:@"%@ (5/5): Chưa xác minh theo ID",feeTitle]);
        NSMutableDictionary *missingCOD=[Fixture(@[@"SUCCESS",@"SUCCESS",@"SUCCESS",@"SUCCESS",@"SUCCESS"],5,0,0,0,0) mutableCopy];
        NSMutableArray *missingRows=[missingCOD[@"items"] mutableCopy];
        NSMutableDictionary *missingRow=[missingRows[4] mutableCopy];missingRow[@"memberDetails"]=@{};
        missingRows[4]=missingRow;missingCOD[@"items"]=missingRows;
        NSString *missingText=Render(missingCOD,mode)[@"detail"];
        Has(missingText,@"💵 Tổng COD: 395.200đ (thiếu COD 1/5 đơn)");
        Has(missingText,@"💵 COD thành công: 395.200đ (thiếu COD 1/5 đơn)");
        NSMutableDictionary *nullSingle=[Fixture(@[@"SUCCESS",@"SUCCESS",@"SUCCESS",@"SUCCESS",@"SUCCESS"],5,0,0,0,0) mutableCopy];
        NSMutableArray *nullRows=[nullSingle[@"items"] mutableCopy];
        NSMutableDictionary *nullRow=[nullRows[4] mutableCopy],*nullMember=[nullRow[@"memberDetails"] mutableCopy];
        nullMember[@"singleMatchCOD"]=[NSNull null];nullRow[@"memberDetails"]=nullMember;
        nullRows[4]=nullRow;nullSingle[@"items"]=nullRows;
        Has(Render(nullSingle,mode)[@"detail"],@"💵 Tổng COD: 624.200đ");
        NSMutableDictionary *zeroCOD=[Fixture(@[@"SUCCESS",@"SUCCESS",@"SUCCESS",@"SUCCESS",@"SUCCESS"],5,0,0,0,0) mutableCopy];
        NSMutableArray *zeroRows=[NSMutableArray array];
        for(NSDictionary *row in zeroCOD[@"items"]){
            NSMutableDictionary *copy=[row mutableCopy],*member=[row[@"memberDetails"] mutableCopy];
            member[@"totalCOD"]=@0;member[@"singleMatchCOD"]=@0;copy[@"memberDetails"]=member;
            [zeroRows addObject:copy];
        }
        zeroCOD[@"items"]=zeroRows;
        NSString *zeroText=Render(zeroCOD,mode)[@"detail"];
        Has(zeroText,@"💵 Tổng COD: 0đ");
        Has(zeroText,@"💵 COD thành công: 0đ");
        assert(![zeroText containsString:@"thiếu COD"]);
        assert(![zeroText containsString:@"COD Chưa xác định"]);
        assert([zeroText componentsSeparatedByString:@"· COD 0đ"].count==6);
    }
    // Legacy history has IDs and verified results, but no recorded member fees.
    for(NSNumber *n in @[@1,@2]){
        NSMutableArray *rows=[NSMutableArray array];
        for(NSInteger i=0;i<n.integerValue;i++)[rows addObject:@{@"orderId":@(81001+i),@"status":@"FAILED"}];
        NSDictionary *old=@{@"source":@"assignment_history",@"totalCount":n,@"failureCount":n,@"totalPrice":@12000,@"items":rows};
        NSString *oldBody=APFNotificationFormatBatch(old,@"ASSIGNMENT",@"BATCH",@"Server: rejected",@[@"1"],@"",@"")[@"detail"];
        assert(![oldBody containsString:@"Nguồn: Assignment đã bỏ qua"]);
        Has(oldBody,@"❌ Đơn bị từ chối: Thiếu dữ liệu phí trong lịch sử");
        Has(oldBody,@"💵 COD thành công: 0đ");
        Has(oldBody,[NSString stringWithFormat:@"Tiền công thành công (0/%@): 0đ",n]);
        assert(![oldBody containsString:@"Chưa xác minh theo ID"]);
    }
    NSMutableDictionary *saved=[Fixture(@[@"FAILED",@"FAILED",@"FAILED",@"FAILED",@"FAILED"],0,5,0,0,0) mutableCopy];
    saved[@"source"]=@"assignment_history";
    NSString *savedBody=Render(saved,@"ASSIGNMENT")[@"detail"];
    assert(![savedBody containsString:@"Nguồn: Assignment đã bỏ qua"]);assert(![savedBody containsString:@"Tiền công ban đầu"]);assert(![savedBody containsString:@"Tiền công riêng"]);assert(![savedBody containsString:@"Giá trị yêu cầu đã lưu"]);
    Has(savedBody,@"❌ Đơn bị từ chối: 187.074đ");
    Has(savedBody,@"Tiền công thành công (0/5): 0đ");
    NSString *match=APFNFMatchHeader(@"💰 Tiền công ban đầu: 125.098đ",@187074,@624200,5,@"📏 27.52 km",@"↓ Nam (166°)",nil,YES);
    Has(match,@"💰 Tiền công riêng: 187.074đ");Once(match,@"Tiền công ban đầu:");
    NSString *singleMatch=APFNFMatchHeader(@"💰 Tiền công ban đầu: 125.098đ",@187074,@624200,5,@"BATCH",nil,nil,NO);
    Has(singleMatch,@"💰 Tiền công: 187.074đ");assert(![singleMatch containsString:@"Tiền công ban đầu"]);assert(![singleMatch containsString:@"Tiền công riêng"]);
    NSMutableDictionary *ungrouped=[Fixture(@[@"SUCCESS",@"SUCCESS",@"SUCCESS",@"SUCCESS",@"SUCCESS"],5,0,0,0,0) mutableCopy];
    NSMutableArray *unproven=[NSMutableArray array];
    for(NSDictionary *row in ungrouped[@"items"]){NSMutableDictionary *copy=[row mutableCopy],*member=[row[@"memberDetails"] mutableCopy];[member removeObjectForKey:@"sourcePreGroupCode"];copy[@"memberDetails"]=member;[unproven addObject:copy];}
    ungrouped[@"items"]=unproven;
    NSString *clusterSingles=Render(ungrouped,@"CLUSTER")[@"detail"];
    assert(![clusterSingles containsString:@"Tiền công ban đầu"]);assert(![clusterSingles containsString:@"Tiền công riêng"]);Has(clusterSingles,@"Tiền công thành công (5/5): 187.074đ");
    assert([APFNFCleanReason(@"Server: rejected; Order expired") isEqual:@"Server: Order expired"]);
    assert(APFNFCleanReason(@"Server: success").length==0);
    assert(APFNFCleanReason(@"Server: SUCCESS; rejected").length==0);
    assert([APFNFCleanReason(@"Server: success; Order expired") isEqual:@"Server: Order expired"]);
    for(NSString *mode in @[@"SINGLE",@"SERVER",@"CLUSTER",@"ASSIGNMENT"]){
        NSDictionary *body=APFNotificationFormatBatch(Fixture(@[@"SUCCESS",@"SUCCESS",@"SUCCESS",@"SUCCESS",@"SUCCESS"],5,0,0,0,0),mode,@"BATCH",@"Server: success",@[@"0"],@"💰 Tiền công ban đầu: 125.098đ",@"");
        assert(![body[@"detail"] containsString:@"Server: success"]);
        assert(![body[@"preview"] containsString:@"Server: success"]);
        Has(body[@"detail"],@"Response code: 0");
        Has(body[@"detail"],@"(5/5): 187.074đ");
    }
    puts("SOURCE PREVIEW SERVER 2/5:");puts([Render(Fixture(@[@"SUCCESS",@"FAILED",@"FAILED",@"SUCCESS",@"FAILED"],2,3,0,0,0),@"SERVER")[@"detail"] UTF8String]);
    puts("PASS native notification formatter: all modes, exact 2/5, complete, rejected, UNKNOWN, pending, not sent, unmapped");
}return 0;}
