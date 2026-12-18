#import "APFMenu.h"
#import "APFNotificationFormat.h"
#import "APFCompactCheck.h"
#import "APFLogManager.h"
#import "APFOperationMonitor.h"
#import "APFPrefs.h"
#import "FridaController.h"
#import "APFJSONModifierController.h"
#import "APFRequestHookController.h"
#import "APFBlockedURLController.h"
#import <AudioToolbox/AudioToolbox.h>
#import <UserNotifications/UserNotifications.h>
#import <QuartzCore/QuartzCore.h>
#include <stdlib.h>
#include <math.h>

// Compact notification display text without modifying JSON, event logs or PICK state.
// Also handles extra blank lines in server-provided message fields.
static NSString *APFCompactNotificationText(NSString *input) {
    if (![input isKindOfClass:NSString.class]) return @"";
    NSString *text = [input stringByReplacingOccurrencesOfString:@"\r\n" withString:@"\n"];
    text = [text stringByReplacingOccurrencesOfString:@"\r" withString:@"\n"];
    NSRegularExpression *blankLines = [NSRegularExpression regularExpressionWithPattern:@"\\n[ \t]*\\n+"
        options:0 error:NULL];
    text = [blankLines stringByReplacingMatchesInString:text options:0
        range:NSMakeRange(0, text.length) withTemplate:@"\n"];
    return [text stringByTrimmingCharactersInSet:[NSCharacterSet newlineCharacterSet]];
}

// Same eight-sector palette as the order cards; selection does not change direction color.
static UIColor *APFAssignmentDirectionColor(id raw) {
    NSDictionary *d=[raw isKindOfClass:NSDictionary.class]?raw:nil;
    if(![d[@"directionIndex"] isKindOfClass:NSNumber.class])return UIColor.secondaryLabelColor;
    NSInteger index=[d[@"directionIndex"] integerValue];
    static const unsigned int colors[]={0x3b82f6,0x06b6d4,0x22c55e,0x84a52a,0xf59e0b,0xef4444,0xa855f7,0xec4899};
    if(index<0||index>=8)return UIColor.secondaryLabelColor;
    unsigned int rgb=colors[index];return [UIColor colorWithRed:((rgb>>16)&255)/255.0 green:((rgb>>8)&255)/255.0 blue:(rgb&255)/255.0 alpha:1];
}

static NSString *APFDirectionNotificationText(id raw) {
    NSDictionary *d=[raw isKindOfClass:NSDictionary.class]?raw:nil;
    return [d[@"directionText"] isKindOfClass:NSString.class]?d[@"directionText"]:@"Chưa rõ hướng";
}


@interface APFMenu ()
+ (void)showSkippedAssignmentHistoryFromOffset:(NSUInteger)offset pickHandler:(void (^)(NSDictionary *assignment))handler;
+ (void)showUnknownPickReconciliationFromOffset:(NSUInteger)offset;
+ (void)showUnknownPickDecisionForRecord:(NSDictionary *)record;
+ (void)resolveUnknownPickRecord:(NSDictionary *)record resolution:(NSString *)resolution;
+ (void)upsertUnknownPickRecord:(NSDictionary *)record;
+ (void)resolveUnknownRecordsForOrderIDs:(NSArray<NSNumber *> *)orderIDs requestId:(NSString *)requestId batchId:(NSString *)batchId;
+ (void)syncUnknownRecordsFromBatchSummary:(NSDictionary *)summary;
+ (void)openInAppNotificationBanner:(id)sender;
+ (void)dismissInAppNotificationBanner:(id)sender;
+ (void)showNextInAppNotificationBanner;
+ (void)presentViewControllerInQueue:(UIViewController *)controller;
@end

@interface APFInAppNotificationBanner : UIControl
@property (nonatomic, copy) NSString *detailTitle;
@property (nonatomic, copy) NSString *detailBody;
@end
@implementation APFInAppNotificationBanner
@end

// Actual foreground rendering: colored money values, grouped order rows and rules.
// The persisted detail is still plain text; iOS system notifications use its compact preview.
static NSAttributedString *APFNotificationStyledText(NSString *body,CGFloat width,BOOL compact){
    NSMutableAttributedString *result=[NSMutableAttributedString new];
    CGFloat base=compact?13:14;
    UIColor *rowColor=nil;
    UIImage *rule=nil;
    if(!compact&&width>30){
        UIGraphicsImageRenderer *renderer=[[UIGraphicsImageRenderer alloc] initWithSize:CGSizeMake(MAX(1,width-4),1)];
        rule=[renderer imageWithActions:^(UIGraphicsImageRendererContext *context){
            [UIColor.separatorColor setFill];UIRectFill(CGRectMake(0,0,MAX(1,width-4),1));
        }];
    }
    NSArray *lines=[body componentsSeparatedByString:@"\n"];
    BOOL inMoney=NO;
    for(NSString *line in lines){
        if(!line.length)continue;
        BOOL original=[line hasPrefix:@"💰 Tiền công ban đầu"];
        BOOL shipping=[line hasPrefix:@"💰 Tiền công riêng:"]||[line hasPrefix:@"💰 Tiền công:"];
        BOOL final=[line hasPrefix:@"💰 Tiền công riêng thành công"]||[line hasPrefix:@"💰 Tiền công thành công"];
        BOOL rejected=[line hasPrefix:@"❌ Đơn bị từ chối:"];
        BOOL unknownFee=[line hasPrefix:@"⚠️ Phí chưa xác minh:"]||[line hasPrefix:@"⏭ Phí chưa gửi:"];
        BOOL cod=[line hasPrefix:@"💵 "];
        BOOL section=[line hasSuffix:@" đơn)"]&&([line hasPrefix:@"✅ "]||[line hasPrefix:@"❌ "]||[line hasPrefix:@"⚠️ "]||[line hasPrefix:@"⏳ "]||[line hasPrefix:@"⏭ "]);
        BOOL list=[line hasPrefix:@"🧾 Danh sách đơn hàng"];
        BOOL firstMoney=original||shipping;
        BOOL financial=firstMoney||final||rejected||unknownFee||cod;
        BOOL divider=section||list||final||(!inMoney&&firstMoney);
        if(financial)inMoney=YES;else if(section||list)inMoney=NO;
        if(section)rowColor=[line hasPrefix:@"✅ "]?UIColor.systemGreenColor:([line hasPrefix:@"❌ "]?UIColor.systemRedColor:UIColor.systemOrangeColor);
        else if(list)rowColor=UIColor.systemGreenColor;
        else if(financial||[line hasPrefix:@"🧾 Đã đối soát"])rowColor=nil;
        if(!compact&&divider&&result.length&&rule){
            NSTextAttachment *attachment=[NSTextAttachment new];attachment.image=rule;attachment.bounds=CGRectMake(0,3,MAX(1,width-4),1);
            [result appendAttributedString:[NSAttributedString attributedStringWithAttachment:attachment]];
            [result appendAttributedString:[[NSAttributedString alloc] initWithString:@"\n"]];
        }
        NSMutableParagraphStyle *paragraph=[NSMutableParagraphStyle new];
        paragraph.lineSpacing=compact?0:2;paragraph.paragraphSpacing=compact?1:(section?5:4);
        paragraph.lineBreakMode=NSLineBreakByWordWrapping;
        UIFont *font=[UIFont systemFontOfSize:base weight:section||list?UIFontWeightSemibold:UIFontWeightRegular];
        UIColor *valueColor=original?UIColor.systemBlueColor:(shipping||final?UIColor.systemGreenColor:(rejected?UIColor.systemRedColor:(unknownFee?UIColor.systemOrangeColor:UIColor.labelColor)));
        UIColor *color=section?rowColor:UIColor.labelColor;
        if(section||list)paragraph.paragraphSpacingBefore=compact?0:4;
        NSDictionary *attributes=@{NSFontAttributeName:font,NSForegroundColorAttributeName:color,NSParagraphStyleAttributeName:paragraph};
        NSMutableAttributedString *row=[[NSMutableAttributedString alloc] initWithString:line attributes:attributes];
        NSRange colon=[line rangeOfString:@": "];
        if(financial&&colon.location!=NSNotFound){
            NSString *name=[line substringToIndex:colon.location],*amount=[line substringFromIndex:NSMaxRange(colon)];
            if(final&&!compact){
                row=[[NSMutableAttributedString alloc] initWithString:[name stringByAppendingString:@"\n"] attributes:@{NSFontAttributeName:[UIFont systemFontOfSize:13 weight:UIFontWeightMedium],NSForegroundColorAttributeName:UIColor.secondaryLabelColor,NSParagraphStyleAttributeName:paragraph}];
                [row appendAttributedString:[[NSAttributedString alloc] initWithString:amount attributes:@{NSFontAttributeName:[UIFont systemFontOfSize:30 weight:UIFontWeightBold],NSForegroundColorAttributeName:([amount hasPrefix:@"Chưa"]||[amount hasPrefix:@"Thiếu"])?UIColor.systemOrangeColor:valueColor,NSParagraphStyleAttributeName:paragraph}]];
            }else if(!compact&&width>210&&[name length]<30&&[amount length]<18){
                paragraph.tabStops=@[[[NSTextTab alloc] initWithTextAlignment:NSTextAlignmentRight location:width-6 options:@{}]];
                row=[[NSMutableAttributedString alloc] initWithString:[name stringByAppendingString:@"\t"] attributes:@{NSFontAttributeName:font,NSForegroundColorAttributeName:UIColor.labelColor,NSParagraphStyleAttributeName:paragraph}];
                [row appendAttributedString:[[NSAttributedString alloc] initWithString:amount attributes:@{NSFontAttributeName:[UIFont systemFontOfSize:16 weight:UIFontWeightSemibold],NSForegroundColorAttributeName:([amount hasPrefix:@"Chưa"]||[amount hasPrefix:@"Thiếu"])?UIColor.systemOrangeColor:valueColor,NSParagraphStyleAttributeName:paragraph}]];
            }else{
                [row addAttributes:@{NSFontAttributeName:[UIFont systemFontOfSize:base weight:UIFontWeightSemibold],NSForegroundColorAttributeName:([amount hasPrefix:@"Chưa"]||[amount hasPrefix:@"Thiếu"])?UIColor.systemOrangeColor:valueColor} range:NSMakeRange(NSMaxRange(colon),amount.length)];
            }
        }else if(rowColor&&!section&&!list&&[line characterAtIndex:0]>='0'&&[line characterAtIndex:0]<='9'){
            NSRange feeSeparator=[line rangeOfString:@" · "];
            if(feeSeparator.location!=NSNotFound){
                NSUInteger start=NSMaxRange(feeSeparator);NSString *tail=[line substringFromIndex:start];NSRange stop=[tail rangeOfString:@" · "];
                NSUInteger length=stop.location==NSNotFound?tail.length:stop.location;
                if(!compact&&width>210&&stop.location==NSNotFound&&tail.length<25){
                    paragraph.tabStops=@[[[NSTextTab alloc] initWithTextAlignment:NSTextAlignmentRight location:width-6 options:@{}]];
                    row=[[NSMutableAttributedString alloc] initWithString:[[line substringToIndex:feeSeparator.location] stringByAppendingString:@"\t"] attributes:@{NSFontAttributeName:font,NSForegroundColorAttributeName:UIColor.labelColor,NSParagraphStyleAttributeName:paragraph}];
                    [row appendAttributedString:[[NSAttributedString alloc] initWithString:tail attributes:@{NSForegroundColorAttributeName:rowColor,NSFontAttributeName:[UIFont systemFontOfSize:base weight:UIFontWeightSemibold],NSParagraphStyleAttributeName:paragraph}]];
                }else if(length)[row addAttributes:@{NSForegroundColorAttributeName:rowColor,NSFontAttributeName:[UIFont systemFontOfSize:base weight:UIFontWeightSemibold]} range:NSMakeRange(start,length)];
            }
        }
        [result appendAttributedString:row];
        [result appendAttributedString:[[NSAttributedString alloc] initWithString:@"\n" attributes:attributes]];
    }
    if(result.length)[result deleteCharactersInRange:NSMakeRange(result.length-1,1)];
    return result;
}

@interface APFNotificationDetailViewController : UIViewController
@property (nonatomic, copy) NSString *detailTitle;
@property (nonatomic, copy) NSString *detailText;
@property (nonatomic, strong) UITextView *styledBodyView;
@property (nonatomic) CGFloat styledWidth;
@property (nonatomic) UIUserInterfaceStyle styledStyle;
- (instancetype)initWithTitle:(NSString *)title body:(NSString *)body;
@end

@implementation APFNotificationDetailViewController
- (instancetype)initWithTitle:(NSString *)title body:(NSString *)body {
    self = [super initWithNibName:nil bundle:nil];
    if (self) { _detailTitle = [title copy] ?: @"Thông báo AutoPick Pro"; _detailText = [APFCompactNotificationText(body) copy] ?: @"Không có nội dung chi tiết."; }
    return self;
}
- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = UIColor.systemBackgroundColor;
    self.title = @"Chi tiết thông báo";

    UILabel *heading = [[UILabel alloc] init];
    heading.translatesAutoresizingMaskIntoConstraints = NO;
    heading.text = self.detailTitle;
    heading.font = [UIFont preferredFontForTextStyle:UIFontTextStyleHeadline];
    heading.textColor = UIColor.labelColor;
    heading.numberOfLines = 0;
    heading.lineBreakMode = NSLineBreakByWordWrapping;

    UITextView *bodyView = [[UITextView alloc] init];
    bodyView.translatesAutoresizingMaskIntoConstraints = NO;
    bodyView.text = self.detailText;
    bodyView.font = [UIFont preferredFontForTextStyle:UIFontTextStyleBody];
    bodyView.textColor = UIColor.labelColor;
    bodyView.backgroundColor = UIColor.secondarySystemBackgroundColor;
    bodyView.layer.cornerRadius = 12.0;
    bodyView.layer.masksToBounds = YES;
    bodyView.editable = NO;
    bodyView.selectable = YES;
    bodyView.scrollEnabled = YES;
    bodyView.textContainerInset = UIEdgeInsetsMake(12, 10, 12, 10);
    bodyView.textContainer.lineFragmentPadding = 2;
    bodyView.dataDetectorTypes = UIDataDetectorTypeLink;
    bodyView.accessibilityLabel = @"Toàn bộ nội dung chi tiết thông báo";
    self.styledBodyView=bodyView;

    UIButton *close = [UIButton buttonWithType:UIButtonTypeSystem];
    close.translatesAutoresizingMaskIntoConstraints = NO;
    [close setTitle:@"Đóng" forState:UIControlStateNormal];
    close.titleLabel.font = [UIFont systemFontOfSize:16 weight:UIFontWeightSemibold];
    close.backgroundColor = [[UIColor systemBlueColor] colorWithAlphaComponent:.12];
    close.layer.cornerRadius = 12;
    [close addTarget:self action:@selector(closeDetail) forControlEvents:UIControlEventTouchUpInside];

    [self.view addSubview:heading];
    [self.view addSubview:bodyView];
    [self.view addSubview:close];
    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [heading.topAnchor constraintEqualToAnchor:safe.topAnchor constant:18],
        [heading.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:18],
        [heading.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor constant:-18],
        [bodyView.topAnchor constraintEqualToAnchor:heading.bottomAnchor constant:14],
        [bodyView.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:14],
        [bodyView.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor constant:-14],
        [close.topAnchor constraintEqualToAnchor:bodyView.bottomAnchor constant:12],
        [close.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:14],
        [close.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor constant:-14],
        [close.heightAnchor constraintEqualToConstant:48],
        [close.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor constant:-12],
        [bodyView.heightAnchor constraintGreaterThanOrEqualToConstant:180]
    ]];
    self.preferredContentSize = CGSizeMake(520, 560);
}
- (void)viewDidLayoutSubviews {
    [super viewDidLayoutSubviews];
    CGFloat width=self.styledBodyView.bounds.size.width-self.styledBodyView.textContainerInset.left-self.styledBodyView.textContainerInset.right-2*self.styledBodyView.textContainer.lineFragmentPadding;
    UIUserInterfaceStyle style=self.traitCollection.userInterfaceStyle;
    if(width>0&&(fabs(width-self.styledWidth)>1||style!=self.styledStyle)){
        self.styledWidth=width;self.styledStyle=style;
        self.styledBodyView.attributedText=APFNotificationStyledText(self.detailText,width,NO);
    }
}
- (void)closeDetail { [self dismissViewControllerAnimated:YES completion:^{ [APFMenu resumeInAppNotifications]; }]; }
@end

// One visible foreground banner plus a bounded FIFO queue prevents a later PICK
// result from silently replacing an unread order-match notification.
static APFInAppNotificationBanner *gInAppNotificationBanner = nil;
static NSMutableArray<NSDictionary *> *gInAppNotificationQueue = nil;
static const NSInteger kInAppNotificationBannerTag = 658205;

static NSString *fmtPrice(NSInteger price) {
    if (price >= 1000000) return [NSString stringWithFormat:@"%.1fM", (double)price/1000000];
    if (price >= 1000) return [NSString stringWithFormat:@"%.1fk", (double)price/1000];
    return [NSString stringWithFormat:@"%ldđ", (long)price];
}

static NSString *APFNotificationCurrency(NSInteger value) {
    NSNumberFormatter *formatter = [[NSNumberFormatter alloc] init];
    formatter.numberStyle = NSNumberFormatterDecimalStyle;
    formatter.groupingSeparator = @".";
    formatter.decimalSeparator = @",";
    formatter.usesGroupingSeparator = YES;
    NSString *number = [formatter stringFromNumber:@(value)] ?: [NSString stringWithFormat:@"%ld", (long)value];
    return [number stringByAppendingString:@"đ"];
}

static NSString *APFKnownCurrency(id raw) {
    return [raw isKindOfClass:NSNumber.class] ? APFNotificationCurrency([raw integerValue]) : @"Chưa xác định";
}
// Presentation-only source totals: never infer a member's earnings from its parent.
static NSDictionary *APFOriginalFeeContext(NSArray *rows) {
    NSMutableDictionary *prices=[NSMutableDictionary dictionary],*sizes=[NSMutableDictionary dictionary],*counts=[NSMutableDictionary dictionary];
    NSInteger sum=0;BOOL known=rows.count>0,partial=NO;
    for(id raw in rows){
        if(![raw isKindOfClass:NSDictionary.class]){known=NO;continue;}
        NSDictionary *m=[raw[@"memberDetails"] isKindOfClass:NSDictionary.class]?raw[@"memberDetails"]:raw;
        NSString *key=[m[@"sourceOriginalKey"] isKindOfClass:NSString.class]?m[@"sourceOriginalKey"]:m[@"notificationUnitKey"];
        id price=m[@"sourceOriginalPrice"]?:m[@"notificationUnitPrice"];
        id size=m[@"sourceOriginalSize"]?:m[@"notificationUnitSize"];
        if(![key isKindOfClass:NSString.class]||!key.length||![price isKindOfClass:NSNumber.class]||![size isKindOfClass:NSNumber.class]||[size integerValue]<1){known=NO;continue;}
        if(prices[key]&&(![prices[key] isEqual:price]||![sizes[key] isEqual:size])){known=NO;continue;}
        if(!prices[key]){prices[key]=price;sizes[key]=size;sum+=[price integerValue];}
        counts[key]=@([counts[key] integerValue]+1);
    }
    for(NSString *key in counts){if([counts[key] integerValue]>[sizes[key] integerValue])known=NO;if([counts[key] integerValue]<[sizes[key] integerValue])partial=YES;}
    return @{@"value":known?@(sum):NSNull.null,@"partial":@(partial)};
}
static NSString *APFOriginalFeeLine(NSDictionary *context){
    id value=context[@"value"];if(![value isKindOfClass:NSNumber.class])return @"";
    return [NSString stringWithFormat:@"💰 %@: %@",[context[@"partial"] boolValue]?@"Tiền công ban đầu của nguồn/chùm":@"Tiền công ban đầu",APFKnownCurrency(value)];
}
static NSString *APFKnownDistance(id raw) {
    return [raw isKindOfClass:NSNumber.class] ? [NSString stringWithFormat:@"%.2f km",[raw doubleValue]] : @"Chưa xác định";
}
static NSString *APFResultStatusLabel(NSString *status) {
    if([status isEqualToString:@"SUCCESS"]||[status isEqualToString:@"CONFIRMED_PICKED"])return @"✅ Thành công";
    if([status isEqualToString:@"FAILED"]||[status isEqualToString:@"CONFIRMED_NOT_PICKED"])return @"❌ Thất bại";
    if([status isEqualToString:@"RESULT_RECEIVED"])return @"❔ Chưa đối chiếu";
    if([status isEqualToString:@"NOT_SENT"])return @"⏭ Chưa gửi";
    if([@[@"SUBMITTED",@"HANDOFF",@"QUEUED",@"PREPARING"] containsObject:status?:@""])return @"⏳ Đang chờ phản hồi";
    return @"⚠️ Chưa xác minh";
}
static NSString *APFAssignmentMemberText(NSDictionary *m) {
    return [NSString stringWithFormat:@"#%@ · %@ · COD %@\n%@ · %@\nShop: %@\nLấy: %@\nGiao: %@",m[@"orderId"]?:@"?",APFKnownCurrency(m[@"shippingFee"]),APFKnownCurrency(m[@"displayCOD"]?:m[@"totalCOD"]),APFKnownDistance(m[@"distanceKm"]),APFDirectionNotificationText(m[@"direction"]),m[@"pickupShop"]?:@"Chưa xác định",m[@"pickupAddress"]?:@"Chưa xác định",m[@"dropoffAddress"]?:@"Chưa xác định"];
}
@interface APFAssignmentSelectionController : UIViewController <UIGestureRecognizerDelegate>
@property(nonatomic,copy) NSDictionary *assignment;
@property(nonatomic,copy) NSArray<NSNumber *> *ids;
@property(nonatomic,copy) NSArray<NSNumber *> *displayIDs;
@property(nonatomic,strong) NSMutableSet<NSNumber *> *selected;
@property(nonatomic,strong) NSMutableDictionary<NSNumber *,NSDictionary *> *members;
@property(nonatomic,strong) NSMutableArray<UIButton *> *checks;
@property(nonatomic,strong) UIButton *allCheck;
@property(nonatomic,strong) UIButton *pick;
@property(nonatomic,strong) UIButton *sendID;
@property(nonatomic,strong) UILabel *wsFeedback;
@property(nonatomic,strong) UILabel *summary;
@property(nonatomic,assign) BOOL allowed;
@property(nonatomic,copy) void (^decision)(NSString *,NSString *,NSArray<NSNumber *> *);
@end
@implementation APFAssignmentSelectionController
- (UILabel *)label:(NSString *)text size:(CGFloat)size bold:(BOOL)bold {
    UILabel *l=[UILabel new];l.text=text;l.numberOfLines=0;l.font=[UIFont systemFontOfSize:size weight:bold?UIFontWeightSemibold:UIFontWeightRegular];l.textColor=UIColor.labelColor;return l;
}
- (UIButton *)control:(NSString *)title action:(SEL)action {
    UIButton *b=[UIButton buttonWithType:UIButtonTypeSystem];[b setTitle:title forState:UIControlStateNormal];b.titleLabel.font=[UIFont systemFontOfSize:16 weight:UIFontWeightSemibold];[b addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];[b.heightAnchor constraintGreaterThanOrEqualToConstant:44].active=YES;return b;
}
- (void)viewDidLoad {
    [super viewDidLoad];self.view.backgroundColor=UIColor.systemGroupedBackgroundColor;
    self.modalInPresentation=YES;self.selected=[NSMutableSet setWithArray:self.ids];self.members=[NSMutableDictionary dictionary];self.checks=[NSMutableArray array];
    NSArray *raw=[self.assignment[@"members"] isKindOfClass:NSArray.class]?self.assignment[@"members"]:@[];
    for(NSDictionary *m in raw)if([m isKindOfClass:NSDictionary.class]&&[m[@"orderId"] isKindOfClass:NSNumber.class])self.members[m[@"orderId"]]=m;
    // Sort visual rows only; preserve the original assignment IDs for the decision.
    self.displayIDs=[self.ids sortedArrayUsingComparator:^NSComparisonResult(NSNumber *a,NSNumber *b){
        id da=self.members[a][@"distanceMeters"],db=self.members[b][@"distanceMeters"];
        BOOL ka=[da isKindOfClass:NSNumber.class],kb=[db isKindOfClass:NSNumber.class];
        if(ka!=kb)return ka?NSOrderedAscending:NSOrderedDescending;
        if(ka){NSComparisonResult cmp=[da compare:db];if(cmp!=NSOrderedSame)return cmp;}
        return [a compare:b];
    }];
    UIStackView *main=[UIStackView new];main.axis=UILayoutConstraintAxisVertical;main.spacing=6;main.translatesAutoresizingMaskIntoConstraints=NO;[self.view addSubview:main];
    UILayoutGuide *safe=self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[[main.topAnchor constraintEqualToAnchor:safe.topAnchor constant:16],[main.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor constant:-12],[main.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:16],[main.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor constant:-16]]];
    UIStackView *headerRow=[UIStackView new];headerRow.axis=UILayoutConstraintAxisHorizontal;headerRow.alignment=UIStackViewAlignmentTop;headerRow.spacing=8;
    UILabel *heading=[self label:self.ids.count>1?@"Chùm đơn vừa được gán":@"Đơn vừa được gán" size:19 bold:YES];
    [heading setContentCompressionResistancePriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisHorizontal];
    [headerRow addArrangedSubview:heading];
    [headerRow addArrangedSubview:[UIView new]];
    UIButton *close=[UIButton buttonWithType:UIButtonTypeSystem];
    [close setTitle:@"×" forState:UIControlStateNormal];
    close.titleLabel.font=[UIFont systemFontOfSize:26 weight:UIFontWeightRegular];
    [close setTitleColor:UIColor.secondaryLabelColor forState:UIControlStateNormal];
    close.accessibilityLabel=@"Bỏ qua đơn được gán";
    close.accessibilityIdentifier=@"APFAssignmentCloseButton";
    [close addTarget:self action:@selector(skip) forControlEvents:UIControlEventTouchUpInside];
    [close.widthAnchor constraintEqualToConstant:44].active=YES;
    [close.heightAnchor constraintEqualToConstant:44].active=YES;
    [headerRow addArrangedSubview:close];
    [main addArrangedSubview:headerRow];
    self.sendID=[self control:@"Gửi ID" action:@selector(sendSelectedIDs)];
    self.sendID.accessibilityLabel=@"Gửi ID đã chọn qua WebSocket";
    self.sendID.accessibilityIdentifier=@"APFAssignmentSendIDButton";
    self.sendID.backgroundColor=UIColor.systemTealColor;
    [self.sendID setTitleColor:UIColor.whiteColor forState:UIControlStateNormal];
    self.sendID.layer.cornerRadius=10;
    self.sendID.hidden=![APFMenu webSocketAutoSendEnabled];
    [main addArrangedSubview:self.sendID];
    self.wsFeedback=[self label:(self.sendID.hidden?@"":@"Tick chọn từng đơn bên dưới để chọn ID cần gửi.") size:12 bold:NO];
    self.wsFeedback.textColor=UIColor.secondaryLabelColor;
    self.wsFeedback.hidden=self.sendID.hidden;
    [main addArrangedSubview:self.wsFeedback];
    UILabel *identity=[self label:[NSString stringWithFormat:@"Assignment #%@ · %lu đơn",self.assignment[@"assignmentId"]?:@"?",(unsigned long)self.ids.count] size:12 bold:NO];
    identity.textColor=UIColor.secondaryLabelColor;[main addArrangedSubview:identity];
    if(self.ids.count>1){
        UILabel *earnings=[self label:[NSString stringWithFormat:@"Tiền công ban đầu: %@",APFKnownCurrency(self.assignment[@"displayPrice"])] size:20 bold:YES];
        earnings.textColor=UIColor.secondaryLabelColor;[main addArrangedSubview:earnings];
    }
    UILabel *shippingTotal=[self label:[NSString stringWithFormat:(self.ids.count>1?@"Tiền công riêng: %@":@"Tiền công: %@"),APFKnownCurrency(self.assignment[@"totalShippingFee"])] size:20 bold:YES];shippingTotal.textColor=UIColor.systemGreenColor;[main addArrangedSubview:shippingTotal];
    id routeMeters=self.assignment[@"distance"];
    NSString *routeDistance=([routeMeters isKindOfClass:NSNumber.class]&&[routeMeters doubleValue]>0)?APFKnownDistance(@([routeMeters doubleValue]/1000.0)):@"Chưa xác định";
    [main addArrangedSubview:[self label:[NSString stringWithFormat:@"COD %@ · Tuyến %@",APFKnownCurrency(self.assignment[@"displayCOD"]?:self.assignment[@"totalCOD"]),routeDistance] size:13 bold:YES]];
    UILabel *headingDirection=[self label:APFDirectionNotificationText(self.assignment[@"direction"]) size:13 bold:YES];
    headingDirection.textColor=APFAssignmentDirectionColor(self.assignment[@"direction"]);[main addArrangedSubview:headingDirection];
    self.allCheck=[self control:@"" action:@selector(toggleAll)];[main addArrangedSubview:self.allCheck];
    UIScrollView *scroll=[UIScrollView new];scroll.alwaysBounceVertical=YES;[scroll setContentCompressionResistancePriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisVertical];[main addArrangedSubview:scroll];[scroll.heightAnchor constraintGreaterThanOrEqualToConstant:60].active=YES;
    UIStackView *rows=[UIStackView new];rows.axis=UILayoutConstraintAxisVertical;rows.spacing=8;rows.translatesAutoresizingMaskIntoConstraints=NO;[scroll addSubview:rows];
    [NSLayoutConstraint activateConstraints:@[[rows.topAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.topAnchor],[rows.bottomAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.bottomAnchor],[rows.leadingAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.leadingAnchor],[rows.trailingAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.trailingAnchor],[rows.widthAnchor constraintEqualToAnchor:scroll.frameLayoutGuide.widthAnchor]]];
    for(NSUInteger i=0;i<self.ids.count;i++){
        NSNumber *oid=self.displayIDs[i];NSDictionary *m=self.members[oid]?:@{@"orderId":oid};
        UIStackView *row=[UIStackView new];row.axis=UILayoutConstraintAxisHorizontal;row.alignment=UIStackViewAlignmentTop;row.spacing=9;row.layoutMargins=UIEdgeInsetsMake(8,8,8,8);row.layoutMarginsRelativeArrangement=YES;row.backgroundColor=UIColor.secondarySystemGroupedBackgroundColor;row.layer.cornerRadius=10;
        row.layer.borderWidth=1;row.layer.borderColor=APFAssignmentDirectionColor(m[@"direction"]).CGColor;
        UIButton *check=[self control:@"" action:@selector(toggleMember:)];check.tag=(NSInteger)i;check.accessibilityLabel=[NSString stringWithFormat:@"Chọn đơn %@",oid];[check.widthAnchor constraintEqualToConstant:44].active=YES;[check.heightAnchor constraintEqualToConstant:44].active=YES;APFApplyCompactCheck(check, 1, YES, nil);[self.checks addObject:check];[row addArrangedSubview:check];
        UIStackView *details=[UIStackView new];details.axis=UILayoutConstraintAxisVertical;details.spacing=4;[row addArrangedSubview:details];
        UILabel *fee=[self label:APFKnownCurrency(m[@"shippingFee"]) size:20 bold:YES];fee.textColor=UIColor.systemGreenColor;[details addArrangedSubview:fee];
        NSString *foodCode=[m[@"foodOrderCode"] isKindOfClass:NSString.class]?m[@"foodOrderCode"]:@"";
        UILabel *code=[self label:[NSString stringWithFormat:@"#%@",oid] size:11 bold:NO];code.textColor=UIColor.secondaryLabelColor;[details addArrangedSubview:code];
        UILabel *metrics=[self label:[NSString stringWithFormat:@"COD %@ · %@",APFKnownCurrency(m[@"displayCOD"]?:m[@"totalCOD"]),APFKnownDistance(m[@"distanceKm"])] size:14 bold:YES];[details addArrangedSubview:metrics];
        UILabel *direction=[self label:APFDirectionNotificationText(m[@"direction"]) size:13 bold:YES];direction.textColor=APFAssignmentDirectionColor(m[@"direction"]);[details addArrangedSubview:direction];
        UILabel *pickup=[self label:[NSString stringWithFormat:@"LẤY · %@",m[@"pickupShop"]?:@"Chưa xác định"] size:13 bold:YES];pickup.textColor=UIColor.systemGreenColor;[details addArrangedSubview:pickup];
        [details addArrangedSubview:[self label:m[@"pickupAddress"]?:@"Chưa xác định" size:13 bold:NO]];
        UILabel *drop=[self label:@"GIAO" size:13 bold:YES];drop.textColor=UIColor.systemRedColor;[details addArrangedSubview:drop];
        [details addArrangedSubview:[self label:m[@"dropoffAddress"]?:@"Chưa xác định" size:13 bold:NO]];
        if(foodCode.length){UILabel *waybill=[self label:[NSString stringWithFormat:@"Mã vận đơn: %@",foodCode] size:12 bold:NO];waybill.textColor=UIColor.secondaryLabelColor;[details addArrangedSubview:waybill];}
        row.tag=(NSInteger)i;UITapGestureRecognizer *tap=[[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(assignmentCardTapped:)];tap.delegate=self;[row addGestureRecognizer:tap];
        [rows addArrangedSubview:row];
    }
    self.summary=[self label:@"" size:13 bold:YES];[main addArrangedSubview:self.summary];
    self.pick=[self control:@"" action:@selector(pickSelected)];self.pick.backgroundColor=UIColor.systemBlueColor;[self.pick setTitleColor:UIColor.whiteColor forState:UIControlStateNormal];self.pick.layer.cornerRadius=10;[main addArrangedSubview:self.pick];
    [self updateSelection];
}
- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    BOOL autoSend=[APFMenu webSocketAutoSendEnabled];
    self.sendID.hidden=!autoSend;
    self.wsFeedback.hidden=!autoSend;
    if(!autoSend){
        self.sendID.enabled=NO;
        self.wsFeedback.text=@"";
    }
}
- (void)updateSelection {
    BOOL all=self.ids.count>0&&self.selected.count==self.ids.count;
    APFApplyCompactCheck(self.allCheck,all?1:(self.selected.count?2:0),self.ids.count>0,@"Chọn tất cả đơn hàng");
    NSInteger price=0,cod=0;BOOL priceKnown=YES,codKnown=YES;
    for(NSUInteger i=0;i<self.ids.count;i++){
        NSNumber *oid=self.displayIDs[i];BOOL chosen=[self.selected containsObject:oid];APFApplyCompactCheck(self.checks[i],chosen?1:0,YES,nil);
        if(!chosen)continue;NSDictionary *m=self.members[oid];id p=m[@"shippingFee"],c=m[@"displayCOD"]?:m[@"totalCOD"];if([p isKindOfClass:NSNumber.class])price+=[p integerValue];else priceKnown=NO;if([c isKindOfClass:NSNumber.class])cod+=[c integerValue];else codKnown=NO;
    }
    self.summary.text=[NSString stringWithFormat:@"Đã chọn %lu đơn\n%@ %@ · COD %@%@",(unsigned long)self.selected.count,self.ids.count>1?@"Tiền công riêng":@"Tiền công",APFKnownCurrency(priceKnown?@(price):nil),APFKnownCurrency(codKnown?@(cod):nil),!self.allowed?@"\nDữ liệu/request chưa đủ.":(!all&&self.selected.count?@"\nChỉ gửi đơn đã chọn; kết quả do server xác nhận.":@"")];
    [self.pick setTitle:[NSString stringWithFormat:@"PICK %lu ĐƠN · BATCH",(unsigned long)self.selected.count] forState:UIControlStateNormal];self.pick.enabled=self.allowed&&self.selected.count>0;self.pick.alpha=self.pick.enabled?1:.45;
    BOOL autoSend=[APFMenu webSocketAutoSendEnabled];
    self.sendID.hidden=!autoSend;
    self.wsFeedback.hidden=!autoSend;
    [self.sendID setTitle:[NSString stringWithFormat:@"Gửi ID (%lu)",(unsigned long)self.selected.count] forState:UIControlStateNormal];
    self.sendID.enabled=autoSend&&self.selected.count>0;
    self.sendID.alpha=self.sendID.enabled?1:.45;
}
- (void)toggleAll {if(self.selected.count==self.ids.count)[self.selected removeAllObjects];else [self.selected addObjectsFromArray:self.ids];[self updateSelection];}
- (BOOL)gestureRecognizer:(UIGestureRecognizer *)recognizer shouldReceiveTouch:(UITouch *)touch {return APFCardTapAcceptsTouch(recognizer,touch);}
- (void)assignmentCardTapped:(UITapGestureRecognizer *)tap {if(tap.state==UIGestureRecognizerStateRecognized)[self toggleMemberAtIndex:tap.view.tag];}
- (void)toggleMember:(UIButton *)b {[self toggleMemberAtIndex:b.tag];}
- (void)toggleMemberAtIndex:(NSInteger)index {if(index<0||index>=self.displayIDs.count)return;NSNumber *oid=self.displayIDs[index];if([self.selected containsObject:oid])[self.selected removeObject:oid];else [self.selected addObject:oid];[self updateSelection];}
- (void)finish:(NSString *)action {
    self.pick.enabled=NO;self.view.userInteractionEnabled=NO;
    NSMutableArray *ids=[NSMutableArray array];for(NSNumber *oid in self.ids)if([self.selected containsObject:oid])[ids addObject:oid];
    if(self.decision)self.decision(action,[self.assignment[@"assignmentId"] description]?:@"",ids);
    [self dismissViewControllerAnimated:YES completion:^{[APFMenu resumeInAppNotifications];}];
}
- (void)pickSelected {if(self.pick.enabled)[self finish:@"batch"];}
- (void)sendSelectedIDs {
    if(![APFMenu webSocketAutoSendEnabled])return;
    NSMutableArray *ids=[NSMutableArray array];
    for(NSNumber *oid in self.ids)if([self.selected containsObject:oid])[ids addObject:oid];
    if(!ids.count)return;
    BOOL sent=[APFMenu sendOrderIDsOverWebSocket:ids];
    self.wsFeedback.text=sent
        ?[NSString stringWithFormat:@"Đã gửi %lu ID qua WebSocket.",(unsigned long)ids.count]
        :[NSString stringWithFormat:@"Chưa gửi được %lu ID: WebSocket chưa kết nối.",(unsigned long)ids.count];
    self.wsFeedback.textColor=sent?UIColor.systemGreenColor:UIColor.systemOrangeColor;
    self.wsFeedback.hidden=NO;
}
- (void)skip {[self finish:@"skip"];}
@end

static NSString *APFNotificationMode(NSString *mode, NSString *source) {
    if([source isKindOfClass:NSString.class]&&[[source lowercaseString] hasPrefix:@"assignment"])return @"ASSIGNMENT";
    NSString *value = [([mode isKindOfClass:NSString.class] ? mode : @"") lowercaseString];
    if ([value isEqualToString:@"single"] || [value isEqualToString:@"server"] || [value isEqualToString:@"cluster"]) return [value uppercaseString];
    NSString *src = [([source isKindOfClass:NSString.class] ? source : @"") lowercaseString];
    if ([src containsString:@"cluster"]) return @"CLUSTER";
    if ([src containsString:@"server"] || [src containsString:@"mpick"]) return @"SERVER";
    return @"SINGLE";
}

static NSString *APFNotificationMechanism(NSString *modeLabel, NSString *mechanism) {
    NSString *value = [mechanism isKindOfClass:NSString.class]
        ? [mechanism stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] : @"";
    if ([value caseInsensitiveCompare:@"batch"] == NSOrderedSame ||
        [value caseInsensitiveCompare:@"cluster batch"] == NSOrderedSame ||
        [value caseInsensitiveCompare:@"cluster · batch"] == NSOrderedSame) return @"BATCH";
    if ([value caseInsensitiveCompare:@"mpick"] == NSOrderedSame) return @"MPICK";
    if ([value caseInsensitiveCompare:@"/pick"] == NSOrderedSame ||
        [value caseInsensitiveCompare:@"pick"] == NSOrderedSame) return @"PICK";
    if (value.length) return value;
    if ([modeLabel isEqualToString:@"SINGLE"]) return @"PICK";
    return @"BATCH";
}

// Build 147: identifiers in UI come from the outgoing PICK request, never from
// /pick response data=null. Deduplicate while retaining the original wire order.
static NSArray<NSNumber *> *APFNotificationRequestOrderIDs(NSDictionary *record) {
    if (![record isKindOfClass:NSDictionary.class]) return @[];
    NSMutableArray<NSNumber *> *ids = [NSMutableArray array];
    NSMutableSet<NSNumber *> *seen = [NSMutableSet set];
    for (NSString *key in @[@"requestDeliveryOrderIds", @"reservationOrderIds"]) {
        NSArray *rawIDs = [record[key] isKindOfClass:NSArray.class] ? record[key] : @[];
        for (id raw in rawIDs) {
            if (![raw respondsToSelector:@selector(longLongValue)]) continue;
            long long number = [raw longLongValue];
            if (number <= 0) continue;
            NSNumber *value = @(number);
            if (![seen containsObject:value]) { [seen addObject:value]; [ids addObject:value]; }
        }
    }
    id rawPrimary = record[@"orderId"];
    if ([rawPrimary respondsToSelector:@selector(longLongValue)]) {
        long long primary = [rawPrimary longLongValue];
        NSNumber *value = @(primary);
        if (primary > 0 && ![seen containsObject:value]) [ids addObject:value];
    }
    return ids;
}

static NSString *APFNotificationOrderLine(NSArray<NSNumber *> *ids, BOOL group, NSString *fallback) {
    if (ids.count == 0) return fallback.length ? fallback : (group ? @"Chùm đơn" : @"Đơn hàng");
    NSMutableArray<NSString *> *parts = [NSMutableArray arrayWithCapacity:ids.count];
    for (NSNumber *number in ids) [parts addObject:[NSString stringWithFormat:@"#%@", number]];
    NSString *joined = [parts componentsJoinedByString:@" · "];
    return group ? [NSString stringWithFormat:@"Chùm %lu đơn · %@", (unsigned long)ids.count, joined]
                 : [NSString stringWithFormat:@"Đơn %@", joined];
}

// Only IDs whose requests passed/attempted native handoff are reported as sent.
// NOT_SENT/QUEUED/PREPARING IDs stay in the structured batch item log instead.
static NSArray<NSNumber *> *APFNotificationSentBatchIDs(NSDictionary *summary) {
    NSArray *items = [summary[@"items"] isKindOfClass:NSArray.class] ? summary[@"items"] : @[];
    NSMutableArray<NSNumber *> *ids = [NSMutableArray array];
    NSMutableSet<NSNumber *> *seen = [NSMutableSet set];
    for (id raw in items) {
        if (![raw isKindOfClass:NSDictionary.class]) continue;
        NSDictionary *item = raw;
        NSString *status = [item[@"status"] isKindOfClass:NSString.class] ? item[@"status"] : @"";
        if ([status isEqualToString:@"NOT_SENT"] || [status isEqualToString:@"QUEUED"] ||
            [status isEqualToString:@"PREPARING"]) continue;
        id value = item[@"orderId"];
        if (![value respondsToSelector:@selector(longLongValue)]) continue;
        long long number = [value longLongValue];
        if (number <= 0 || [seen containsObject:@(number)]) continue;
        [seen addObject:@(number)]; [ids addObject:@(number)];
    }
    return ids;
}

static NSMutableArray<UIViewController *> *gPresentationQueue = nil;
static BOOL gPresentationPumpScheduled = NO;
static const NSInteger kToastViewTag = 658204;
static NSString * const kAPFSkippedAssignmentHistoryKey = @"APFSkippedAssignmentHistory";
static NSString * const kAPFUnknownPickLedgerKey = @"AutoPickPro_UnknownPickLedger_V1";
static NSString * const kAPFPickReservationStoreKey = @"AutoPickPro_PickReservations_V1";
static NSString * const kAPFPickRequestLedgerStoreKey = @"AutoPickPro_PickRequestLedger_V1";
static NSString * const kAPFResolvedPickRequestIDsStoreKey = @"AutoPickPro_ResolvedPickRequestIDs_V1";
static NSString * const kAPFDismissedUnknownPickKeysStoreKey = @"AutoPickPro_DismissedUnknownPickKeys_V1";
static NSString * const kAPFUnknownPickResolutionReplayStoreKey = @"AutoPickPro_UnknownPickResolutionReplay_V1";

static NSArray<NSDictionary *> *APFLoadUnknownPickLedger(void) {
    id stored = [[NSUserDefaults standardUserDefaults] objectForKey:kAPFUnknownPickLedgerKey];
    return [stored isKindOfClass:NSArray.class] ? stored : @[];
}

static void APFNotifyUnknownPickLedgerDidChange(void) {
    void (^notify)(void) = ^{
        [[NSNotificationCenter defaultCenter] postNotificationName:@"APFUnknownPickLedgerDidChangeNotification" object:nil];
    };
    if ([NSThread isMainThread]) notify();
    else dispatch_async(dispatch_get_main_queue(), notify);
}

static void APFNotifyOperationMonitorDidChange(void) {
    void (^notify)(void) = ^{
        [[NSNotificationCenter defaultCenter] postNotificationName:@"APFOperationMonitorDidChangeNotification" object:nil];
    };
    if ([NSThread isMainThread]) notify();
    else dispatch_async(dispatch_get_main_queue(), notify);
}

static void APFSaveUnknownPickLedger(NSArray<NSDictionary *> *records) {
    NSArray *safe = [records isKindOfClass:NSArray.class] ? records : @[];
    [[NSUserDefaults standardUserDefaults] setObject:safe forKey:kAPFUnknownPickLedgerKey];
    [[NSUserDefaults standardUserDefaults] synchronize];
    APFNotifyUnknownPickLedgerDidChange();
}

static NSString *APFUnknownDismissalToken(NSDictionary *record) {
    if (![record isKindOfClass:NSDictionary.class]) return @"";
    NSString *requestId = [record[@"requestId"] isKindOfClass:NSString.class] ? record[@"requestId"] : @"";
    if (requestId.length) return [@"request:" stringByAppendingString:requestId];
    NSString *batchId = [record[@"batchId"] isKindOfClass:NSString.class] ? record[@"batchId"] : @"";
    NSMutableArray<NSNumber *> *ids = [NSMutableArray array];
    NSArray *rawIDs = [record[@"orderIds"] isKindOfClass:NSArray.class] ? record[@"orderIds"] : @[];
    for (id raw in rawIDs) {
        NSInteger value = [raw respondsToSelector:@selector(integerValue)] ? [raw integerValue] : 0;
        if (value > 0 && ![ids containsObject:@(value)]) [ids addObject:@(value)];
    }
    NSInteger orderId = [record[@"orderId"] integerValue];
    if (orderId > 0 && ![ids containsObject:@(orderId)]) [ids addObject:@(orderId)];
    [ids sortUsingComparator:^NSComparisonResult(NSNumber *a, NSNumber *b) { return [a compare:b]; }];
    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    for (NSNumber *value in ids) [parts addObject:value.stringValue];
    if (batchId.length && parts.count) return [NSString stringWithFormat:@"batch:%@:%@", batchId, [parts componentsJoinedByString:@","]];
    if (parts.count) return [NSString stringWithFormat:@"order:%@", [parts componentsJoinedByString:@","]];
    // Some older UNKNOWN rows have no request/order identifiers. Use stable record
    // metadata so "clear all" can still hide them without touching the real ledger.
    NSString *createdAt = [record[@"createdAt"] description] ?: @"0";
    NSString *info = [record[@"info"] isKindOfClass:NSString.class] ? record[@"info"] : @"";
    NSString *reason = [record[@"reason"] isKindOfClass:NSString.class] ? record[@"reason"] : @"";
    if (createdAt.length || info.length || reason.length)
        return [NSString stringWithFormat:@"record:%@:%@:%@", createdAt, info, reason];
    return @"";
}

static BOOL APFUnknownRecordWasDismissed(NSDictionary *record) {
    // Only operator-requested dismissals may hide rows. Retired legacy IDs are
    // deliberately NOT hidden here: the Monitor must expose any stale record
    // that survived persistent cleanup so the operator can inspect it.
    NSString *batchId = [record[@"batchId"] isKindOfClass:NSString.class] ? record[@"batchId"] : @"";
    if (batchId.length && [[APFOperationMonitor shared] isBatchDismissedFromMonitorWithId:batchId]) return YES;
    NSString *token = APFUnknownDismissalToken(record);
    if (!token.length) return NO;
    id stored = [[NSUserDefaults standardUserDefaults] objectForKey:kAPFDismissedUnknownPickKeysStoreKey];
    return [stored isKindOfClass:NSArray.class] && [(NSArray *)stored containsObject:token];
}

// Mirrors the Frida-side JSON ledger so recovery and operator reconciliation still work
// when the agent is detached or the host app is relaunched before Frida is attached.
static NSArray<NSDictionary *> *APFLoadUnknownPickResolutionReplayRecords(void) {
    id stored = [[NSUserDefaults standardUserDefaults] objectForKey:kAPFUnknownPickResolutionReplayStoreKey];
    return [stored isKindOfClass:NSArray.class] ? stored : @[];
}

static void APFStoreUnknownPickResolutionReplayRecord(NSDictionary *record) {
    if (![record isKindOfClass:NSDictionary.class]) return;
    NSString *requestId = [record[@"requestId"] isKindOfClass:NSString.class] ? record[@"requestId"] : @"";
    if (!requestId.length) return; // replay is request-scoped; never guess by order ID alone
    NSMutableArray<NSDictionary *> *records = [APFLoadUnknownPickResolutionReplayRecords() mutableCopy];
    [records removeObjectsAtIndexes:[records indexesOfObjectsPassingTest:^BOOL(NSDictionary *old, NSUInteger idx, BOOL *stop) {
        return [old[@"requestId"] isKindOfClass:NSString.class] && [old[@"requestId"] isEqualToString:requestId];
    }]];
    NSMutableDictionary *safe = [NSMutableDictionary dictionary];
    safe[@"requestId"] = requestId;
    safe[@"resolution"] = [record[@"resolution"] isEqualToString:@"confirmed_picked"] ? @"confirmed_picked" : @"confirmed_not_picked";
    NSArray *rawIDs = [record[@"orderIds"] isKindOfClass:NSArray.class] ? record[@"orderIds"] : @[];
    NSMutableArray<NSNumber *> *ids = [NSMutableArray array];
    for (id raw in rawIDs) { NSInteger value = [raw respondsToSelector:@selector(integerValue)] ? [raw integerValue] : 0; if (value > 0 && ![ids containsObject:@(value)]) [ids addObject:@(value)]; }
    if (!ids.count) return;
    safe[@"orderIds"] = ids;
    for (NSString *key in @[@"batchId", @"reservationKey"]) if ([record[key] isKindOfClass:NSString.class] && [record[key] length]) safe[key] = record[key];
    [records insertObject:safe atIndex:0];
    while (records.count > 1000) [records removeLastObject];
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    [defaults setObject:records forKey:kAPFUnknownPickResolutionReplayStoreKey];
    [defaults synchronize];
}

static BOOL APFPickRequestHasHandoffEvidence(NSDictionary *record) {
    if (![record isKindOfClass:NSDictionary.class]) return NO;
    NSString *status = [[record[@"status"] description] uppercaseString];
    NSString *handoffStatus = [[record[@"handoffEvidenceStatus"] description] uppercaseString];
    // UNKNOWN without handoff evidence may be a false promotion from older startup recovery.
    return [record[@"handoffAt"] doubleValue] > 0 || [record[@"submittedAt"] doubleValue] > 0 ||
        [record[@"handoffAmbiguous"] boolValue] || [status isEqualToString:@"HANDOFF"] ||
        [status isEqualToString:@"SUBMITTED"] || [handoffStatus isEqualToString:@"HANDOFF"] ||
        [handoffStatus isEqualToString:@"SUBMITTED"];
}

static NSDictionary *APFLoadPersistentPickRequestLedger(void) {
    id stored = [[NSUserDefaults standardUserDefaults] objectForKey:kAPFPickRequestLedgerStoreKey];
    if ([stored isKindOfClass:NSString.class]) {
        NSData *data = [(NSString *)stored dataUsingEncoding:NSUTF8StringEncoding];
        id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
        return [parsed isKindOfClass:NSDictionary.class] ? parsed : @{};
    }
    return [stored isKindOfClass:NSDictionary.class] ? stored : @{};
}

static void APFRemovePersistentPickRequestLedger(NSString *requestId, NSString *batchId, NSArray<NSNumber *> *orderIDs) {
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    if (requestId.length) {
        // Tombstone the decision so a concurrent/stale Frida write cannot resurrect
        // an operator-resolved request after native reconciliation while detached.
        id rawResolved = [defaults objectForKey:kAPFResolvedPickRequestIDsStoreKey];
        NSMutableArray<NSString *> *resolved = [NSMutableArray array];
        if ([rawResolved isKindOfClass:NSString.class]) {
            NSData *data = [(NSString *)rawResolved dataUsingEncoding:NSUTF8StringEncoding];
            id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
            if ([parsed isKindOfClass:NSArray.class]) [resolved addObjectsFromArray:parsed];
        } else if ([rawResolved isKindOfClass:NSArray.class]) {
            [resolved addObjectsFromArray:rawResolved];
        }
        [resolved removeObject:requestId];
        [resolved insertObject:requestId atIndex:0];
        while (resolved.count > 1000) [resolved removeLastObject];
        NSData *resolvedData = [NSJSONSerialization dataWithJSONObject:resolved options:0 error:nil];
        NSString *resolvedText = resolvedData ? [[NSString alloc] initWithData:resolvedData encoding:NSUTF8StringEncoding] : nil;
        if (resolvedText) [defaults setObject:resolvedText forKey:kAPFResolvedPickRequestIDsStoreKey];
    }
    NSMutableDictionary *payload = [APFLoadPersistentPickRequestLedger() mutableCopy];
    NSArray *storedRequests = [payload[@"requests"] isKindOfClass:NSArray.class] ? payload[@"requests"] : @[];
    NSMutableArray *kept = [NSMutableArray array];
    NSMutableSet *wanted = [NSMutableSet set];
    for (id raw in orderIDs) { NSInteger value = [raw respondsToSelector:@selector(integerValue)] ? [raw integerValue] : 0; if (value > 0) [wanted addObject:@(value)]; }
    for (NSDictionary *request in storedRequests) {
        if (![request isKindOfClass:NSDictionary.class]) continue;
        NSString *savedRequest = [request[@"requestId"] isKindOfClass:NSString.class] ? request[@"requestId"] : @"";
        NSString *savedBatch = [request[@"batchId"] isKindOfClass:NSString.class] ? request[@"batchId"] : @"";
        BOOL match = requestId.length ? [requestId isEqualToString:savedRequest] : NO;
        if (!match && !requestId.length && batchId.length && [batchId isEqualToString:savedBatch]) {
            NSArray *savedIDs = [request[@"reservationOrderIds"] isKindOfClass:NSArray.class] ? request[@"reservationOrderIds"] : @[];
            NSMutableSet *ids = [NSMutableSet set];
            for (id raw in savedIDs) { NSInteger value = [raw respondsToSelector:@selector(integerValue)] ? [raw integerValue] : 0; if (value > 0) [ids addObject:@(value)]; }
            match = wanted.count > 0 && [ids isEqualToSet:wanted];
        }
        if (!match) [kept addObject:request];
    }
    payload[@"schema"] = @1;
    payload[@"savedAt"] = @((long long)([NSDate date].timeIntervalSince1970 * 1000.0));
    payload[@"requests"] = kept;
    NSData *json = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
    NSString *text = json ? [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding] : nil;
    if (text) {
        [defaults setObject:text forKey:kAPFPickRequestLedgerStoreKey];
        [defaults synchronize];
    }
}

// Keep the app-side release path compatible with the JS NSUserDefaults payload.
// This fallback is needed when the Frida script is detached; on reattach the
// agent restores the edited ID map and therefore does not resurrect the lock.
static void APFUpdatePersistentPickReservations(NSArray<NSNumber *> *orderIDs, NSString *reservationKey, BOOL keepReserved) {
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    id stored = [defaults objectForKey:kAPFPickReservationStoreKey];
    NSDictionary *payload = nil;
    if ([stored isKindOfClass:NSString.class]) {
        NSData *data = [(NSString *)stored dataUsingEncoding:NSUTF8StringEncoding];
        id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
        if ([parsed isKindOfClass:NSDictionary.class]) payload = parsed;
    } else if ([stored isKindOfClass:NSDictionary.class]) {
        payload = stored;
    }
    NSMutableDictionary *ids = [payload[@"ids"] isKindOfClass:NSDictionary.class]
        ? [payload[@"ids"] mutableCopy] : [NSMutableDictionary dictionary];
    for (id raw in orderIDs) {
        NSInteger value = [raw respondsToSelector:@selector(integerValue)] ? [raw integerValue] : 0;
        if (value <= 0) continue;
        NSString *key = [NSString stringWithFormat:@"%ld", (long)value];
        if (keepReserved) ids[key] = @"confirmed_picked";
        else [ids removeObjectForKey:key];
    }
    if (reservationKey.length) {
        if (keepReserved) ids[reservationKey] = @"confirmed_picked";
        else [ids removeObjectForKey:reservationKey];
    }
    NSDictionary *next = @{@"savedAt": @((long long)([NSDate date].timeIntervalSince1970 * 1000.0)), @"ids": ids};
    NSData *json = [NSJSONSerialization dataWithJSONObject:next options:0 error:nil];
    NSString *text = json ? [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding] : nil;
    if (text) {
        [defaults setObject:text forKey:kAPFPickReservationStoreKey];
        [defaults synchronize];
    }
}


static BOOL APFWebSocketAutoSendEnabled = NO;
static BOOL (^APFWebSocketOrderSender)(NSArray<NSNumber *> *) = nil;

@implementation APFMenu

+ (void)setWebSocketAutoSendEnabled:(BOOL)enabled {
    APFWebSocketAutoSendEnabled = enabled;
}

+ (BOOL)webSocketAutoSendEnabled {
    return APFWebSocketAutoSendEnabled;
}

+ (void)setWebSocketOrderSender:(BOOL (^)(NSArray<NSNumber *> *orderIDs))sender {
    APFWebSocketOrderSender = [sender copy];
}

+ (BOOL)sendOrderIDsOverWebSocket:(NSArray<NSNumber *> *)orderIDs {
    if (!APFWebSocketAutoSendEnabled || !APFWebSocketOrderSender || !orderIDs.count) return NO;
    return APFWebSocketOrderSender(orderIDs);
}

+ (void)initialize {
    if (self == [APFMenu class]) {
        // v6.6.4 no longer stores successful-pick history locally. Remove the legacy key.
        [[NSUserDefaults standardUserDefaults] removeObjectForKey:@"APFPickSuccessHistory"];
        [[NSNotificationCenter defaultCenter] addObserver:self
            selector:@selector(applicationDidBecomeActive:)
            name:UIApplicationDidBecomeActiveNotification object:nil];
    }
}

+ (void)resetSessionPickState {
    // The host can be killed without applicationWillTerminate. This is also called
    // on EVERY cold launch before any monitor recovery or Frida startup.
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    NSArray<NSString *> *keys = @[
        kAPFUnknownPickLedgerKey, kAPFPickReservationStoreKey,
        kAPFPickRequestLedgerStoreKey, kAPFResolvedPickRequestIDsStoreKey,
        kAPFDismissedUnknownPickKeysStoreKey, kAPFUnknownPickResolutionReplayStoreKey,
        @"AutoPickPro_BatchMonitor_V1", @"AutoPickPro_DismissedBatchMonitorIDs_V1",
        @"AutoPickPro_PickLatency_V1", @"AutoPickPro_UploadMonitor_V1",
        @"AutoPickPro_RetiredLegacyPickIDs_V1",
        @"AutoPickPro_RetiredLegacyPickFoodyAudit_V1", @"AutoPickPro_RetiredLegacyPickHostPurge_V1"
    ];
    for (NSString *key in keys) [defaults removeObjectForKey:key];
    [defaults synchronize];
    APFNotifyUnknownPickLedgerDidChange();
    APFNotifyOperationMonitorDidChange();
}

+ (void)applicationDidBecomeActive:(NSNotification *)note {
    [self schedulePresentationPump];
}

+ (UIWindow *)keyWindow {
    if (@available(iOS 13.0, *)) {
        for (UIScene *s in UIApplication.sharedApplication.connectedScenes)
            if ([s isKindOfClass:[UIWindowScene class]])
                for (UIWindow *w in ((UIWindowScene *)s).windows)
                    if (w.isKeyWindow) return w;
    }
    // FIX: app dùng AppDelegate.window (không có Scene) -> connectedScenes rỗng => menu/alert không hiện
    id<UIApplicationDelegate> d = UIApplication.sharedApplication.delegate;
    if ([d respondsToSelector:@selector(window)] && d.window) return d.window;
    return UIApplication.sharedApplication.windows.firstObject;
}

+ (UIViewController *)topVC {
    UIWindow *window = [self keyWindow];
    UIViewController *current = window.rootViewController;
    if (!current) return nil;

    // Stop underneath alerts. Their action handlers run before the dismissal animation
    // has fully completed, so they must never be used as the next alert's presenter.
    while (current.presentedViewController) {
        UIViewController *presented = current.presentedViewController;
        if ([presented isKindOfClass:[UIAlertController class]] || [presented isKindOfClass:APFAssignmentSelectionController.class] || presented.isBeingDismissed) break;
        current = presented;
    }
    if ([current isKindOfClass:[UINavigationController class]]) {
        UIViewController *visible = ((UINavigationController *)current).visibleViewController;
        if (visible) current = visible;
    } else if ([current isKindOfClass:[UITabBarController class]]) {
        UIViewController *selected = ((UITabBarController *)current).selectedViewController;
        if (selected) current = selected;
    }
    return current;
}

+ (void)schedulePresentationPump {
    if (gPresentationPumpScheduled) return;
    gPresentationPumpScheduled = YES;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.12 * NSEC_PER_SEC)),
                   dispatch_get_main_queue(), ^{
        gPresentationPumpScheduled = NO;
        [self pumpPresentationQueue];
    });
}

+ (void)pumpPresentationQueue {
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{ [self pumpPresentationQueue]; });
        return;
    }
    if (gPresentationQueue.count == 0) return;
    // Keep queued assignment prompts while backgrounded without spinning a timer forever.
    if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) return;
    UIViewController *presenter = [self topVC];
    if (!presenter || !presenter.isViewLoaded || !presenter.view.window) {
        [self schedulePresentationPump];
        return;
    }
    // Wait for any previous alert or modal transition to actually finish. This avoids
    // stacking presentation calls during the Pick-lẻ sheet's dismissal animation.
    if ([presenter.presentedViewController isKindOfClass:APFAssignmentSelectionController.class]) return;
    if (presenter.presentedViewController || presenter.isBeingPresented || presenter.isBeingDismissed || presenter.transitionCoordinator) {
        [self schedulePresentationPump];
        return;
    }

    UIViewController *next = gPresentationQueue.firstObject;
    [gPresentationQueue removeObjectAtIndex:0];
    if ([next isKindOfClass:UIAlertController.class]) {
        UIAlertController *alert = (UIAlertController *)next;
        if (alert.preferredStyle == UIAlertControllerStyleActionSheet && alert.popoverPresentationController) {
            alert.popoverPresentationController.sourceView = presenter.view;
            alert.popoverPresentationController.sourceRect = CGRectMake(CGRectGetMidX(presenter.view.bounds),
                CGRectGetMidY(presenter.view.bounds), 1, 1);
        }
    }
    [presenter presentViewController:next animated:YES completion:^{
        // Process any additional queued presentation only after this one has been handled.
        if (gPresentationQueue.count > 0) [self schedulePresentationPump];
    }];
}

+ (void)requestNotificationPermission {
    UNUserNotificationCenter *c = [UNUserNotificationCenter currentNotificationCenter];
    [c requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge)
        completionHandler:^(BOOL granted, NSError *e) {
            NSLog(@"[AutoPick] 🔔 Permission: %@", granted ? @"OK" : @"NO");
        }];
}

+ (void)showSystemNotification:(NSString *)title body:(NSString *)body id:(NSString *)ident {
    [self showSystemNotification:title body:body detailBody:body id:ident];
}

+ (void)showSystemNotification:(NSString *)title body:(NSString *)body detailBody:(NSString *)detailBody id:(NSString *)ident {
    if (UIApplication.sharedApplication.applicationState == UIApplicationStateActive) {
        [self showInAppNotificationWithTitle:title body:body detailBody:(detailBody.length ? detailBody : body)];
        return; // Foreground events use the in-app banner, never a duplicate iOS banner.
    }
    @try {
        UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
        content.title = title ?: @"AutoPick Pro";
        content.body = body ?: @"Có sự kiện mới.";
        content.body = APFCompactNotificationText(content.body);
        content.sound = [UNNotificationSound defaultSound];
        NSString *fullDetail = APFCompactNotificationText(detailBody.length ? detailBody : content.body);
        content.userInfo = @{@"apf_detail_title": content.title, @"apf_detail_body": fullDetail};
        UNTimeIntervalNotificationTrigger *t = [UNTimeIntervalNotificationTrigger
            triggerWithTimeInterval:0.1 repeats:NO];
        UNNotificationRequest *req = [UNNotificationRequest
            requestWithIdentifier:(ident ?: [[NSUUID UUID] UUIDString])
            content:content trigger:t];
        [[UNUserNotificationCenter currentNotificationCenter]
            addNotificationRequest:req withCompletionHandler:^(NSError *e) {
                if (e) [[APFLogManager sharedManager] logWarning:@"NOTIFY.SYSTEM_SCHEDULE_FAILED"
                    message:(e.localizedDescription ?: @"Không thể lên lịch notification") source:@"NOTIFY" context:nil];
            }];
    } @catch(NSException *e) {
        [[APFLogManager sharedManager] logWarning:@"NOTIFY.MATCH_BUILD_FAILED" message:(e.reason ?: @"Không thể tạo thông báo match") source:@"NOTIFY" context:nil];
    }
}

+ (void)showInAppNotificationWithTitle:(NSString *)title body:(NSString *)body detailBody:(NSString *)detailBody {
    if (!title.length && !body.length) return;
    dispatch_async(dispatch_get_main_queue(), ^{
        if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) return;
        if (!gInAppNotificationQueue) gInAppNotificationQueue = [NSMutableArray array];
        NSString *safeTitle = title ?: @"AutoPick Pro";
        NSString *safeBody = APFCompactNotificationText(body ?: @"Có sự kiện mới.");
        NSString *safeDetail = APFCompactNotificationText(detailBody.length ? detailBody : safeBody);
        if ([gInAppNotificationBanner.detailTitle isEqualToString:safeTitle] &&
            [gInAppNotificationBanner.detailBody isEqualToString:safeDetail]) return;
        for (NSDictionary *queued in gInAppNotificationQueue) {
            if ([queued[@"title"] isEqualToString:safeTitle] && [queued[@"detail"] isEqualToString:safeDetail]) return;
        }
        [gInAppNotificationQueue addObject:@{@"title":safeTitle, @"body":safeBody, @"detail":safeDetail}];
        // Bound memory if a noisy event source floods the foreground UI.
        if (gInAppNotificationQueue.count > 20) {
            [gInAppNotificationQueue removeObjectAtIndex:0];
            [[APFLogManager sharedManager] logWarning:@"NOTIFY.IN_APP_QUEUE_TRIMMED"
                message:@"Hàng đợi popup vượt 20 sự kiện; đã loại bỏ sự kiện cũ nhất" source:@"NOTIFY" context:nil];
        }
        [self showNextInAppNotificationBanner];
    });
}

+ (void)showNextInAppNotificationBanner {
    if (![NSThread isMainThread]) { dispatch_async(dispatch_get_main_queue(), ^{ [self showNextInAppNotificationBanner]; }); return; }
    if (gInAppNotificationBanner || gInAppNotificationQueue.count == 0 ||
        UIApplication.sharedApplication.applicationState != UIApplicationStateActive) return;
    UIWindow *hostWindow = [self keyWindow];
    if (!hostWindow) return;

    NSDictionary *entry = gInAppNotificationQueue.firstObject;
    [gInAppNotificationQueue removeObjectAtIndex:0];
    NSString *title = entry[@"title"] ?: @"AutoPick Pro";
    NSString *body = entry[@"body"] ?: @"";
    APFInAppNotificationBanner *banner = [[APFInAppNotificationBanner alloc] init];
    banner.tag = kInAppNotificationBannerTag;
    banner.translatesAutoresizingMaskIntoConstraints = NO;
    banner.detailTitle = title;
    banner.detailBody = entry[@"detail"] ?: body;
    banner.backgroundColor = UIColor.secondarySystemBackgroundColor;
    banner.layer.cornerRadius = 16.0;
    banner.layer.borderWidth = 0.75;
    banner.layer.borderColor = [UIColor.separatorColor colorWithAlphaComponent:0.40].CGColor;
    banner.layer.shadowColor = UIColor.blackColor.CGColor;
    banner.layer.shadowOpacity = 0.22;
    banner.layer.shadowRadius = 14.0;
    banner.layer.shadowOffset = CGSizeMake(0, 5);
    banner.accessibilityLabel = [NSString stringWithFormat:@"%@. %@. Chạm để xem chi tiết.", title, body];
    [banner addTarget:self action:@selector(openInAppNotificationBanner:) forControlEvents:UIControlEventTouchUpInside];

    UIStackView *content = [[UIStackView alloc] init];
    content.translatesAutoresizingMaskIntoConstraints = NO;
    content.axis = UILayoutConstraintAxisVertical;
    content.spacing = 8.0;
    UIStackView *header = [[UIStackView alloc] init];
    header.axis = UILayoutConstraintAxisHorizontal;
    header.alignment = UIStackViewAlignmentCenter;
    header.spacing = 8.0;
    UILabel *icon = [[UILabel alloc] init];
    icon.text = @"●";
    icon.font = [UIFont systemFontOfSize:13 weight:UIFontWeightBold];
    icon.textColor = UIColor.systemBlueColor;
    [icon.widthAnchor constraintEqualToConstant:13].active = YES;
    UILabel *titleLabel = [[UILabel alloc] init];
    titleLabel.text = title;
    titleLabel.font = [UIFont systemFontOfSize:16 weight:UIFontWeightBold];
    titleLabel.textColor = UIColor.labelColor;
    titleLabel.numberOfLines = 2;
    titleLabel.lineBreakMode = NSLineBreakByWordWrapping;
    titleLabel.adjustsFontForContentSizeCategory = YES;
    UIButton *close = [UIButton buttonWithType:UIButtonTypeSystem];
    close.translatesAutoresizingMaskIntoConstraints = NO;
    [close setTitle:@"×" forState:UIControlStateNormal];
    close.titleLabel.font = [UIFont systemFontOfSize:24 weight:UIFontWeightRegular];
    [close setTitleColor:UIColor.secondaryLabelColor forState:UIControlStateNormal];
    close.accessibilityLabel = @"Đóng thông báo";
    [close addTarget:self action:@selector(dismissInAppNotificationBanner:) forControlEvents:UIControlEventTouchUpInside];
    [header addArrangedSubview:icon];
    [header addArrangedSubview:titleLabel];
    [header addArrangedSubview:[[UIView alloc] init]];
    UILabel *bodyLabel = [[UILabel alloc] init];
    bodyLabel.font = [UIFont systemFontOfSize:13 weight:UIFontWeightMedium];
    bodyLabel.textColor = UIColor.labelColor;
    bodyLabel.attributedText=APFNotificationStyledText(body,0,YES);
    bodyLabel.numberOfLines = 15;
    bodyLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    UILabel *hint = [[UILabel alloc] init];
    hint.text = @"Chạm để xem chi tiết  ›";
    hint.font = [UIFont systemFontOfSize:12 weight:UIFontWeightSemibold];
    hint.textColor = UIColor.systemBlueColor;
    [content addArrangedSubview:header];
    [content addArrangedSubview:bodyLabel];
    [content addArrangedSubview:hint];
    // Let the parent UIControl receive taps across the whole card. Keep the close
    // button as a sibling so it has a separate, comfortably sized touch target.
    content.userInteractionEnabled = NO;
    [banner addSubview:content];
    [banner addSubview:close];
    banner.accessibilityHint = @"Chạm vào thẻ để mở toàn bộ thông tin đơn khớp.";
    [hostWindow addSubview:banner];
    // Pin to the key window so the banner overlays the active tab/navigation view
    // without depending on the currently selected controller's view lifecycle.
    [NSLayoutConstraint activateConstraints:@[
        [banner.topAnchor constraintEqualToAnchor:hostWindow.safeAreaLayoutGuide.topAnchor constant:8],
        [banner.leadingAnchor constraintEqualToAnchor:hostWindow.safeAreaLayoutGuide.leadingAnchor constant:8],
        [banner.trailingAnchor constraintEqualToAnchor:hostWindow.safeAreaLayoutGuide.trailingAnchor constant:-8],
        [banner.heightAnchor constraintGreaterThanOrEqualToConstant:148],
        [content.topAnchor constraintEqualToAnchor:banner.topAnchor constant:14],
        [content.bottomAnchor constraintEqualToAnchor:banner.bottomAnchor constant:-14],
        [content.leadingAnchor constraintEqualToAnchor:banner.leadingAnchor constant:14],
        [content.trailingAnchor constraintEqualToAnchor:banner.trailingAnchor constant:-58],
        [close.topAnchor constraintEqualToAnchor:banner.topAnchor constant:8],
        [close.trailingAnchor constraintEqualToAnchor:banner.trailingAnchor constant:-8],
        [close.widthAnchor constraintEqualToConstant:44],
        [close.heightAnchor constraintEqualToConstant:44]
    ]];
    gInAppNotificationBanner = banner;
    banner.alpha = 0.0;
    banner.transform = CGAffineTransformMakeTranslation(0, -10);
    [UIView animateWithDuration:0.22 animations:^{ banner.alpha = 1.0; banner.transform = CGAffineTransformIdentity; }];
}

+ (void)openInAppNotificationBanner:(id)sender {
    if (![NSThread isMainThread]) { dispatch_async(dispatch_get_main_queue(), ^{ [self openInAppNotificationBanner:sender]; }); return; }
    APFInAppNotificationBanner *banner = [sender isKindOfClass:APFInAppNotificationBanner.class] ? sender : nil;
    if (!banner) return;
    NSString *title = banner.detailTitle ?: @"Thông báo AutoPick Pro";
    NSString *body = banner.detailBody ?: @"";
    [banner.layer removeAllAnimations];
    [banner removeFromSuperview];
    if (gInAppNotificationBanner == banner) gInAppNotificationBanner = nil;
    [self showNotificationDetailWithTitle:title body:body];
}

+ (void)dismissInAppNotificationBanner:(id)sender {
    UIView *view = [sender isKindOfClass:UIView.class] ? sender : nil;
    while (view && ![view isKindOfClass:APFInAppNotificationBanner.class]) view = view.superview;
    if ([view isKindOfClass:APFInAppNotificationBanner.class]) {
        [view.layer removeAllAnimations];
        [view removeFromSuperview];
        if (gInAppNotificationBanner == view) gInAppNotificationBanner = nil;
        dispatch_async(dispatch_get_main_queue(), ^{ [self showNextInAppNotificationBanner]; });
    }
}

+ (void)resumeInAppNotifications {
    [self showNextInAppNotificationBanner];
    [self pumpPresentationQueue];
}

+ (void)showNotificationDetailWithTitle:(NSString *)title body:(NSString *)body {
    NSString *safeTitle = title.length ? title : @"Thông báo AutoPick Pro";
    NSString *safeBody = body.length ? body : @"Không có nội dung chi tiết.";
    APFNotificationDetailViewController *detail = [[APFNotificationDetailViewController alloc]
        initWithTitle:safeTitle body:safeBody];
    detail.modalPresentationStyle = UIModalPresentationFullScreen;
    [self presentViewControllerInQueue:detail];
}

+ (void)presentSheet:(UIAlertController *)controller {
    [self presentViewControllerInQueue:controller];
}

+ (void)presentViewControllerInQueue:(UIViewController *)controller {
    if (!controller) return;
    dispatch_async(dispatch_get_main_queue(), ^{
        if (!gPresentationQueue) gPresentationQueue = [NSMutableArray array];
        // Coalesce duplicate presentations while preserving distinct full-detail notifications.
        for (UIViewController *queued in gPresentationQueue) {
            BOOL sameAlertStyle = [queued isKindOfClass:UIAlertController.class] &&
                [controller isKindOfClass:UIAlertController.class] &&
                ((UIAlertController *)queued).preferredStyle == ((UIAlertController *)controller).preferredStyle;
            if (sameAlertStyle && [queued.title isEqualToString:controller.title]) return;
        }
        [gPresentationQueue addObject:controller];
        [self pumpPresentationQueue];
    });
}

+ (void)showServerManualModeTestMethodPicker {
    UIAlertController *sheet = [UIAlertController alertControllerWithTitle:@"🧪 Test Server"
        message:@"Chọn cách gửi request thật cho các Delivery ID bạn nhập."
        preferredStyle:UIAlertControllerStyleActionSheet];
    [sheet addAction:[UIAlertAction actionWithTitle:@"MPICK · một request chùm" style:UIAlertActionStyleDefault
        handler:^(__unused UIAlertAction *a) { [self showManualModeTestInput:@"server" method:@"mpick"]; }]];
    [sheet addAction:[UIAlertAction actionWithTitle:@"BATCH · một /pick cho mỗi ID" style:UIAlertActionStyleDefault
        handler:^(__unused UIAlertAction *a) { [self showManualModeTestInput:@"server" method:@"batch"]; }]];
    [sheet addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    [self presentSheet:sheet];
}

+ (void)showManualModeTestInput:(NSString *)mode method:(NSString *)method {
    if (![@[@"single",@"server",@"cluster"] containsObject:mode ?: @""]) return;
    BOOL isSingle = [mode isEqualToString:@"single"];
    BOOL isMpick = [mode isEqualToString:@"server"] && [method isEqualToString:@"mpick"];
    NSString *title = [NSString stringWithFormat:@"🧪 Test %@ · %@", [mode uppercaseString],
        isSingle ? @"/pick" : (isMpick ? @"MPICK" : @"Batch")];
    NSString *description = isSingle
        ? @"Nhập một Delivery ID, ví dụ 9999999."
        : @"Nhập 2–10 Delivery ID không trùng, cách nhau bằng dấu phẩy hoặc khoảng trắng. Ví dụ 9999999, 8888888.";
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:title
        message:[description stringByAppendingString:@"\nĐây là request thật tới Foody. ID giả có thể bị từ chối; ID hợp lệ có thể khiến tài khoản nhận đơn."]
        preferredStyle:UIAlertControllerStyleAlert];
    [alert addTextFieldWithConfigurationHandler:^(UITextField *field) {
        field.placeholder = isSingle ? @"9999999" : @"9999999, 8888888";
        field.keyboardType = UIKeyboardTypeNumbersAndPunctuation;
        field.autocorrectionType = UITextAutocorrectionTypeNo;
    }];
    if (isMpick) [alert addTextFieldWithConfigurationHandler:^(UITextField *field) {
        field.placeholder = @"pre_group_code (để trống = mã test không hợp lệ)";
        field.autocorrectionType = UITextAutocorrectionTypeNo;
    }];
    [alert addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    [alert addAction:[UIAlertAction actionWithTitle:@"Tiếp tục · kiểm tra payload" style:UIAlertActionStyleDefault
        handler:^(__unused UIAlertAction *action) {
            NSString *raw = alert.textFields.firstObject.text ?: @"";
            NSArray<NSString *> *parts = [raw componentsSeparatedByCharactersInSet:
                [NSCharacterSet characterSetWithCharactersInString:@",; \n\t"]];
            NSCharacterSet *notDigits = [[NSCharacterSet decimalDigitCharacterSet] invertedSet];
            NSMutableArray<NSNumber *> *ids = [NSMutableArray array];
            NSMutableSet<NSNumber *> *seen = [NSMutableSet set];
            BOOL malformed = NO;
            for (NSString *part in parts) {
                if (!part.length) continue;
                if (part.length > 15 || [part rangeOfCharacterFromSet:notDigits].location != NSNotFound ||
                    [part hasPrefix:@"0"]) { malformed = YES; break; }
                unsigned long long number = strtoull(part.UTF8String, NULL, 10);
                if (number == 0 || number > 9007199254740991ULL) { malformed = YES; break; }
                NSNumber *value = @(number);
                if ([seen containsObject:value]) { malformed = YES; break; }
                [seen addObject:value]; [ids addObject:value];
            }
            if (malformed || (isSingle ? ids.count != 1 : ids.count < 2 || ids.count > 10)) {
                [self toast:(isSingle ? @"Single cần đúng một ID số dương." :
                    @"Server/Cluster cần 2–10 ID số dương không trùng, cách nhau bằng dấu phẩy.")];
                return;
            }
            NSString *groupCode = isMpick && alert.textFields.count > 1 ? (alert.textFields[1].text ?: @"") : @"";
            [[FridaController shared] previewModeLivePickTest:mode orderIDs:ids method:method preGroupCode:groupCode];
        }]];
    [self presentSheet:alert];
}

+ (void)presentMenu {
    APFPrefs *p = [APFPrefs shared];
    UIAlertController *s = [UIAlertController alertControllerWithTitle:@"🧰 Tiện ích AutoPick Pro"
        message:[NSString stringWithFormat:@"Trạng thái AutoPick: %@", p.enabled ? @"BẬT" : @"TẮT"]
        preferredStyle:UIAlertControllerStyleActionSheet];
    [s addAction:[UIAlertAction actionWithTitle:@"📋 Assignment đã bỏ qua" style:UIAlertActionStyleDefault
        handler:^(UIAlertAction *a) {
            [self showSkippedAssignmentHistoryWithPickHandler:^(NSDictionary *assignment) {
                [[FridaController shared] repickAssignment:assignment];
            }];
        }]];
    // Exactly three mode tests. The user enters Delivery IDs (including dummy IDs);
    // Server offers its MPICK and Batch transports inside the same Test Server item.
    [s addAction:[UIAlertAction actionWithTitle:@"🧪 Test Single" style:UIAlertActionStyleDefault
        handler:^(__unused UIAlertAction *a) { [self showManualModeTestInput:@"single" method:@"single"]; }]];
    [s addAction:[UIAlertAction actionWithTitle:@"🧪 Test Server" style:UIAlertActionStyleDefault
        handler:^(__unused UIAlertAction *a) { [self showServerManualModeTestMethodPicker]; }]];
    [s addAction:[UIAlertAction actionWithTitle:@"🧪 Test Cluster" style:UIAlertActionStyleDefault
        handler:^(__unused UIAlertAction *a) { [self showManualModeTestInput:@"cluster" method:@"batch"]; }]];

    [s addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleCancel handler:nil]];
    [self presentSheet:s];
}

+ (void)detailMenu {
    APFPrefs *p = [APFPrefs shared];
    UIAlertController *s = [UIAlertController alertControllerWithTitle:@"⚙️ Cấu hình"
        message:nil preferredStyle:UIAlertControllerStyleActionSheet];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"Auto refresh: %@", p.autoRefresh ? @"✅" : @"❌"]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            p.autoRefresh = !p.autoRefresh; [p save]; [self detailMenu];
        }]];
    NSString *modeTitle=[p.activeMode isEqualToString:@"server"]?@"Server":([p.activeMode isEqualToString:@"cluster"]?@"Cluster":@"Single");
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"Chế độ đang chọn: %@",modeTitle]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            UIAlertController *m=[UIAlertController alertControllerWithTitle:@"Chọn chế độ (loại trừ lẫn nhau)" message:@"Chuyển chế độ sẽ khóa gửi PICK trong một chu kỳ refresh đầu tiên." preferredStyle:UIAlertControllerStyleActionSheet];
            for(NSString *mode in @[@"single",@"server",@"cluster"]) {
                NSString *name=[mode isEqualToString:@"server"]?@"Server":([mode isEqualToString:@"cluster"]?@"Cluster":@"Single");
                [m addAction:[UIAlertAction actionWithTitle:name style:UIAlertActionStyleDefault handler:^(UIAlertAction *x){p.activeMode=mode;[p save];[self detailMenu];}]];
            }
            [m addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];[self presentSheet:m];
        }]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"Tự động nhận đơn lẻ: %@",p.singleAutoPick?@"BẬT":@"TẮT"]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){p.singleAutoPick=!p.singleAutoPick;[p save];[self detailMenu];}]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"Tự động nhận chùm: %@",p.serverAutoPick?@"BẬT":@"TẮT"]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){p.serverAutoPick=!p.serverAutoPick;[p save];[self detailMenu];}]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"Tự động ghép & nhận: %@",p.clusterAutoPick?@"BẬT":@"TẮT"]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){p.clusterAutoPick=!p.clusterAutoPick;p.smartClusterAutoPickSingles=p.clusterAutoPick;[p save];[self detailMenu];}]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"Cách gửi Server: %@",[p.serverPickMethod isEqualToString:@"batch"]?@"BATCH":@"MPICK"]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){
            UIAlertController *m=[UIAlertController alertControllerWithTitle:@"Cách gửi chùm Server" message:@"BATCH là mặc định: gửi một /pick cho từng delivery ID, có thể thành công một phần. MPICK giữ nguyên chùm Server trong một request." preferredStyle:UIAlertControllerStyleActionSheet];
            [m addAction:[UIAlertAction actionWithTitle:@"MPICK (giữ nguyên chùm)" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x){p.serverPickMethod=@"mpick";[p save];[self detailMenu];}]];
            [m addAction:[UIAlertAction actionWithTitle:@"BATCH (mặc định)" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x){p.serverPickMethod=@"batch";[p save];[self detailMenu];}]];
            [m addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];[self presentSheet:m];
        }]];
    NSArray *blockedURLs = [p.blockedURLs isKindOfClass:NSArray.class] ? p.blockedURLs : @[];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"🚫 Chặn URL chính xác: %@", blockedURLs.count ? [NSString stringWithFormat:@"%lu URL", (unsigned long)blockedURLs.count] : @"TẮT"]
        style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *a) {
            APFBlockedURLController *list = [[APFBlockedURLController alloc] init];
            UINavigationController *nav = [[UINavigationController alloc] initWithRootViewController:list];
            [self presentViewControllerInQueue:nav];
        }]];
    NSDictionary *requestHook = [p.requestHook isKindOfClass:NSDictionary.class] ? p.requestHook : @{};
    NSArray *requestHookURLs = [requestHook[@"urls"] isKindOfClass:NSArray.class] ? requestHook[@"urls"] : @[];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"🪝 Request Hook: %lu URL", (unsigned long)requestHookURLs.count]
        style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *a) {
            APFRequestHookController *hook = [[APFRequestHookController alloc] init];
            UINavigationController *nav = [[UINavigationController alloc] initWithRootViewController:hook];
            [self presentViewControllerInQueue:nav];
        }]];
    NSDictionary *jsonModifier = [p.jsonResponseModifier isKindOfClass:NSDictionary.class] ? p.jsonResponseModifier : @{};
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"🧩 JSON Response Modifier: %@", [jsonModifier[@"enabled"] boolValue] ? @"BẬT" : @"TẮT"]
        style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *a) {
            APFJSONModifierController *modifier = [[APFJSONModifierController alloc] init];
            UINavigationController *nav = [[UINavigationController alloc] initWithRootViewController:modifier];
            [self presentViewControllerInQueue:nav];
        }]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"📤 Lấy dữ liệu đơn lên host: %@", p.orderDataUploadEnabled ? @"BẬT" : @"TẮT"]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            p.orderDataUploadEnabled = !p.orderDataUploadEnabled;
            [p save];
            if (p.orderDataUploadEnabled && p.orderDataUploadToken.length == 0) {
                [self toast:@"Đã bật lấy dữ liệu đơn. Hãy nhập token khớp với PHP để upload hoạt động."];
            }
            [self detailMenu];
        }]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"🔑 Token upload: %@", p.orderDataUploadToken.length ? @"ĐÃ ĐẶT" : @"CHƯA ĐẶT"]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            [self textInput:@"Token bí mật upload (phải khớp với PHP, tối thiểu 32 ký tự)" val:p.orderDataUploadToken ?: @"" cb:^(NSString *value) {
                NSString *token = [value stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
                if (token.length > 0 && token.length < 32) {
                    [self toast:@"Token phải có ít nhất 32 ký tự; hãy dùng secret ngẫu nhiên."];
                    return;
                }
                p.orderDataUploadToken = token;
                [p save];
                [self toast:p.orderDataUploadToken.length ? @"Đã lưu token upload" : @"Đã xóa token upload"];
                [self detailMenu];
            }];
        }]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"Logging INFO: %@", p.loggingEnabled ? @"✅" : @"❌"]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            p.loggingEnabled = !p.loggingEnabled; [p save];
            [[APFLogManager sharedManager] logSuccess:@"CONFIG.LOGGING_LEVEL_CHANGED" message:(p.loggingEnabled ? @"Đã bật log INFO" : @"Đã tắt log INFO; WARNING/ERROR/SUCCESS vẫn được lưu") source:@"CONFIG" context:nil];
            [self detailMenu];
        }]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"Verbose log: %@", p.verboseLog ? @"✅" : @"❌"]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            p.verboseLog = !p.verboseLog; [p save]; [self detailMenu];
        }]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"MAX_ORDERS: %ld delivery order",(long)p.smartClusterMaxOrders]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){[self numberInput:@"MAX_ORDERS tổng delivery order (2-50; mặc định 5, giới hạn server cần xác nhận)" val:p.smartClusterMaxOrders min:2 max:50 cb:^(NSInteger v){p.smartClusterMaxOrders=v;[p save];[self detailMenu];}];}]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"Góc lệch hướng tối đa: %ld°",(long)p.smartClusterMaxAngleDeg]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){[self numberInput:@"Góc tối đa (1-180°)" val:p.smartClusterMaxAngleDeg min:1 max:180 cb:^(NSInteger v){p.smartClusterMaxAngleDeg=v;[p save];[self detailMenu];}];}]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"Khoảng lấy tối đa: %ld m",(long)p.smartClusterMaxPickupGapMeters]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){[self numberInput:@"Khoảng cách pickup tối đa (m)" val:p.smartClusterMaxPickupGapMeters min:100 max:50000 cb:^(NSInteger v){p.smartClusterMaxPickupGapMeters=v;[p save];[self detailMenu];}];}]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"Lệch tuyến tối đa: %ld m",(long)p.smartClusterMaxRouteLateralMeters]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){[self numberInput:@"Lệch tuyến vuông góc tối đa (m)" val:p.smartClusterMaxRouteLateralMeters min:50 max:20000 cb:^(NSInteger v){p.smartClusterMaxRouteLateralMeters=v;[p save];[self detailMenu];}];}]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"Góc quay đầu tối đa: %ld°",(long)p.smartClusterMaxUTurnDeg]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){[self numberInput:@"Góc quay đầu tối đa (1-180°)" val:p.smartClusterMaxUTurnDeg min:1 max:180 cb:^(NSInteger v){p.smartClusterMaxUTurnDeg=v;[p save];[self detailMenu];}];}]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"Detour tối đa: %.2f×",p.smartClusterMaxDetourRatio]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){[self numberInput:@"Detour tối đa theo phần trăm (101-400; 135 = 1.35×)" val:(NSInteger)llround(p.smartClusterMaxDetourRatio*100.0) min:101 max:400 cb:^(NSInteger v){p.smartClusterMaxDetourRatio=(double)v/100.0;p.smartClusterMaxDetourPercent=v;[p save];[self detailMenu];}];}]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"Candidate cap: %ld",(long)p.smartClusterCandidateCap]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){[self numberInput:@"Candidate cap (2-100)" val:p.smartClusterCandidateCap min:2 max:100 cb:^(NSInteger v){p.smartClusterCandidateCap=v;[p save];[self detailMenu];}];}]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"Beam width: %ld",(long)p.smartClusterBeamWidth]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){[self numberInput:@"Beam width (2-128)" val:p.smartClusterBeamWidth min:2 max:128 cb:^(NSInteger v){p.smartClusterBeamWidth=v;[p save];[self detailMenu];}];}]];
    [s addAction:[UIAlertAction actionWithTitle:@"Cluster · Về mặc định" style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){
        p.smartClusterMinOrders=2;p.smartClusterMaxOrders=5;p.smartClusterMaxAngleDeg=45;p.smartClusterMaxPickupGapMeters=3500;
        p.smartClusterMaxRouteLateralMeters=1000;p.smartClusterMaxUTurnDeg=100;p.smartClusterMaxDetourRatio=1.35;p.smartClusterMaxDetourPercent=135;
        p.smartClusterCandidateCap=24;p.smartClusterBeamWidth=16;[p save];[self detailMenu];
    }]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"⏱ Chu kỳ: %ldms", (long)p.refreshIntervalMs]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            [self numberInput:@"Chu kỳ refresh (50-10000ms)" val:p.refreshIntervalMs min:50 max:10000
                cb:^(NSInteger v) { p.refreshIntervalMs = v; [p save]; [self detailMenu]; }];
        }]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"📡 Bán kính: %ldm", (long)p.requestMaxDistance]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            [self numberInput:@"Bán kính (100-50000m)" val:p.requestMaxDistance min:100 max:50000
                cb:^(NSInteger v) { p.requestMaxDistance = v; [p save]; [self detailMenu]; }];
        }]];
    [s addAction:[UIAlertAction actionWithTitle:@"⬅️ Quay lại" style:UIAlertActionStyleCancel
        handler:^(UIAlertAction *a) { [self presentMenu]; }]];
    [self presentSheet:s];
}

+ (void)filterMenu {
    APFPrefs *p = [APFPrefs shared];
    NSString *active = [p.activeMode isEqualToString:@"server"] ? @"serverGroup" : (p.activeMode ?: @"single");
    UIAlertController *list=[UIAlertController alertControllerWithTitle:@"🎯 Bộ lọc theo chế độ"
        message:@"Mỗi chế độ có bộ lọc riêng. Chỉ bộ lọc của chế độ đang chọn được áp dụng khi lọc và tự nhận đơn."
        preferredStyle:UIAlertControllerStyleActionSheet];
    NSArray *items=@[
        @{ @"key":@"single", @"name":@"Single · Đơn lẻ" },
        @{ @"key":@"serverGroup", @"name":@"Server · Chùm" },
        @{ @"key":@"cluster", @"name":@"Cluster · Ghép tuyến" }
    ];
    for (NSDictionary *item in items) {
        NSString *key=item[@"key"], *name=item[@"name"];
        NSString *suffix=[key isEqualToString:active]?@" · ĐANG CHỌN":@"";
        [list addAction:[UIAlertAction actionWithTitle:[name stringByAppendingString:suffix]
            style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
                NSString *title=[key isEqualToString:@"single"]?@"Bộ lọc Single":([key isEqualToString:@"serverGroup"]?@"Bộ lọc Server":@"Bộ lọc Cluster");
                [self filterProfileMenu:key title:title];
            }]];
    }
    [list addAction:[UIAlertAction actionWithTitle:@"⬅️ Quay lại menu chính" style:UIAlertActionStyleCancel
        handler:^(UIAlertAction *a) { [self presentMenu]; }]];
    [self presentSheet:list];
}

+ (void)filterProfileMenu:(NSString *)profileKey title:(NSString *)title {
    APFPrefs *p = [APFPrefs shared];
    NSString *mode=[profileKey isEqualToString:@"server"]?@"serverGroup":profileKey;
    NSMutableDictionary *profile = [NSMutableDictionary dictionaryWithDictionary:[p filterProfileForMode:mode] ?: @{}];
    void (^saveProfile)(void) = ^{
        [p setFilterProfile:[profile copy] forMode:mode];
        [p save]; // APFPrefsDidChangeNotification pushes all three profiles to the attached agent immediately.
    };
    NSString *filterHelp = [mode isEqualToString:@"cluster"]
        ? @"Bộ lọc riêng cho Cluster. Giá, COD và km được kiểm tra trên tổng tổ hợp sau khi tối ưu tuyến; quận/huyện kiểm tra từng thành viên. Các ngưỡng chỉ áp dụng cho auto; PICK thủ công vẫn có thể chọn đơn không đạt bộ lọc nếu qua điều kiện an toàn. Max = 0 là không giới hạn."
        : @"Bộ lọc riêng cho chế độ này. Giá, km, COD và quận/huyện không ảnh hưởng hai chế độ còn lại. PICK thủ công vẫn có thể chọn đơn không đạt bộ lọc nếu qua điều kiện an toàn. Max = 0 là không giới hạn.";
    UIAlertController *s = [UIAlertController alertControllerWithTitle:title message:filterHelp preferredStyle:UIAlertControllerStyleActionSheet];
    NSArray *fields = @[
        @{ @"key":@"minPrice", @"label":@"💰 Giá tối thiểu", @"prompt":@"Giá tối thiểu (VND)", @"max":@10000000 },
        @{ @"key":@"maxPrice", @"label":@"💰 Giá tối đa", @"prompt":@"Giá tối đa (0=không giới hạn)", @"max":@10000000 },
        @{ @"key":@"minDistance", @"label":@"📏 Km tối thiểu", @"prompt":@"Khoảng cách tối thiểu (m)", @"max":@200000 },
        @{ @"key":@"maxDistance", @"label":@"📏 Km tối đa", @"prompt":@"Khoảng cách tối đa (m, 0=không giới hạn)", @"max":@200000 },
        @{ @"key":@"minCOD", @"label":@"💵 COD tối thiểu", @"prompt":@"COD tối thiểu (VND)", @"max":@100000000 },
        @{ @"key":@"maxCOD", @"label":@"💵 COD tối đa", @"prompt":@"COD tối đa (0=không giới hạn)", @"max":@100000000 }
    ];
    for (NSDictionary *item in fields) {
        NSString *field=item[@"key"], *label=item[@"label"], *prompt=item[@"prompt"];
        NSInteger maxValue=[item[@"max"] integerValue], current=[profile[field] integerValue];
        [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"%@: %ld",label,(long)current] style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            [self numberInput:prompt val:current min:0 max:maxValue cb:^(NSInteger v) { profile[field]=@(v); saveProfile(); [self filterProfileMenu:mode title:title]; }];
        }]];
    }

    NSArray *districts=profile[@"preferredDistricts"] ?: @[];
    NSString *districtText=districts.count ? [districts componentsJoinedByString:@", "] : @"(tất cả)";
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"📍 Quận/huyện: %@",districtText] style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
        [self textInput:@"Quận/huyện (cách nhau dấu phẩy; để trống = tất cả)" val:districtText cb:^(NSString *value) {
            NSMutableArray *arr=[NSMutableArray array]; for(NSString *part in [value componentsSeparatedByString:@","]) { NSString *trim=[part stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]]; if(trim.length)[arr addObject:trim]; }
            profile[@"preferredDistricts"]=arr; saveProfile(); [self filterProfileMenu:mode title:title];
        }];
    }]];
    NSInteger districtMode=[profile[@"districtFilterMode"] integerValue];
    NSString *modeText=districtMode==1?@"điểm lấy":(districtMode==2?@"điểm giao":(districtMode==3?@"một trong hai":@"tắt"));
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"🔍 Lọc quận theo: %@",modeText] style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
        UIAlertController *m=[UIAlertController alertControllerWithTitle:@"Lọc quận/huyện theo" message:nil preferredStyle:UIAlertControllerStyleActionSheet];
        NSArray *modes=@[@{ @"v":@0, @"t":@"❌ Tắt" },@{ @"v":@1, @"t":@"📍 Điểm lấy" },@{ @"v":@2, @"t":@"🏁 Điểm giao" },@{ @"v":@3, @"t":@"🔀 Lấy hoặc giao" }];
        for(NSDictionary *entry in modes) { NSInteger selected=[entry[@"v"] integerValue]; NSString *label=entry[@"t"]; [m addAction:[UIAlertAction actionWithTitle:label style:UIAlertActionStyleDefault handler:^(UIAlertAction *x) { profile[@"districtFilterMode"]=@(selected); saveProfile(); [self filterProfileMenu:mode title:title]; }]]; }
        [m addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]]; [self presentSheet:m];
    }]];
    BOOL directionEnabled=[profile[@"directionFilterEnabled"] boolValue];
    NSInteger directionMask=profile[@"directionMask"]?[profile[@"directionMask"] integerValue]:255;
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"🧭 Lọc hướng: %@",directionEnabled?@"Bật":@"Tắt"] style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){
        UIAlertController *directions=[UIAlertController alertControllerWithTitle:@"Hướng từ điểm lấy đầu đến điểm giao cuối" message:@"Chọn nhiều hướng. Thay đổi áp dụng ngay. Danh sách luôn hiện toàn bộ đơn." preferredStyle:UIAlertControllerStyleActionSheet];
        [directions addAction:[UIAlertAction actionWithTitle:directionEnabled?@"Tắt lọc hướng":@"Bật lọc hướng" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x){profile[@"directionFilterEnabled"]=@(!directionEnabled);profile[@"directionMask"]=@(directionMask);saveProfile();[self filterProfileMenu:mode title:title];}]];
        NSArray *names=@[@"↑ Bắc",@"↗ Đông Bắc",@"→ Đông",@"↘ Đông Nam",@"↓ Nam",@"↙ Tây Nam",@"← Tây",@"↖ Tây Bắc"];
        for(NSUInteger i=0;i<names.count;i++){
            NSInteger bit=1<<i;
            [directions addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"%@ %@",(directionMask&bit)?@"☑":@"☐",names[i]] style:UIAlertActionStyleDefault handler:^(UIAlertAction *x){profile[@"directionMask"]=@(directionMask^bit);saveProfile();[self filterProfileMenu:mode title:title];}]];
        }
        [directions addAction:[UIAlertAction actionWithTitle:@"Chọn tất cả" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x){profile[@"directionMask"]=@255;saveProfile();[self filterProfileMenu:mode title:title];}]];
        [directions addAction:[UIAlertAction actionWithTitle:@"Bỏ chọn tất cả" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x){profile[@"directionMask"]=@0;saveProfile();[self filterProfileMenu:mode title:title];}]];
        [directions addAction:[UIAlertAction actionWithTitle:@"Quay lại" style:UIAlertActionStyleCancel handler:^(UIAlertAction *x){[self filterProfileMenu:mode title:title];}]];[self presentSheet:directions];
    }]];
    [s addAction:[UIAlertAction actionWithTitle:@"⬅️ Quay lại danh sách bộ lọc" style:UIAlertActionStyleCancel handler:^(UIAlertAction *a) {
        [self filterMenu];
    }]];
    [self presentSheet:s];
}

+ (void)notifyMenu {
    APFPrefs *p = [APFPrefs shared];
    UIAlertController *s = [UIAlertController alertControllerWithTitle:@"🔔 Thông báo"
        message:nil preferredStyle:UIAlertControllerStyleActionSheet];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"📱 Hệ thống: %@", p.systemNotify ? @"✅" : @"❌"]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            p.systemNotify = !p.systemNotify; [p save];
            if (p.systemNotify) [self requestNotificationPermission];
            [self notifyMenu];
        }]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"💬 Popup app: %@", p.notifyOnMatch ? @"✅" : @"❌"]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            p.notifyOnMatch = !p.notifyOnMatch; [p save]; [self notifyMenu];
        }]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"📦 Popup khi hệ thống gán: %@", p.notifyOnAssignment ? @"BẬT" : @"TẮT"]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            p.notifyOnAssignment = !p.notifyOnAssignment; [p save]; [self notifyMenu];
        }]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"✅ Pick OK: %@", p.notifyOnSuccess ? @"✅" : @"❌"]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            p.notifyOnSuccess = !p.notifyOnSuccess; [p save]; [self notifyMenu];
        }]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"🔊 Âm thanh: %@", p.soundOnMatch ? @"✅" : @"❌"]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            p.soundOnMatch = !p.soundOnMatch; [p save]; [self notifyMenu];
        }]];
    [s addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"📳 Rung: %@", p.vibrateOnMatch ? @"✅" : @"❌"]
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            p.vibrateOnMatch = !p.vibrateOnMatch; [p save]; [self notifyMenu];
        }]];
    [s addAction:[UIAlertAction actionWithTitle:@"🧪 Test thông báo"
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
        [self requestNotificationPermission];
        dispatch_async(dispatch_get_main_queue(), ^{
            UIViewController *t = [self topVC];
            if (t) {
                UIAlertController *ok = [UIAlertController
                    alertControllerWithTitle:@"🧪 TEST OK"
                    message:@"Đã bắn notification — xem banner trên cùng màn hình"
                    preferredStyle:UIAlertControllerStyleAlert];
                [ok addAction:[UIAlertAction actionWithTitle:@"OK"
                    style:UIAlertActionStyleDefault handler:nil]];
                [self presentSheet:ok];
            }
        });
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.5 * NSEC_PER_SEC)),
            dispatch_get_main_queue(), ^{
            AudioServicesPlaySystemSound(1007);
            AudioServicesPlaySystemSound(kSystemSoundID_Vibrate);
            [self showSystemNotification:@"⚡ AutoPick Test"
                                     body:@"Đây là thông báo test"
                                       id:[NSString stringWithFormat:@"test_%ld",
                                           (long)[[NSDate date] timeIntervalSince1970]]];
        });
    }]];
    [s addAction:[UIAlertAction actionWithTitle:@"⬅️ Quay lại" style:UIAlertActionStyleCancel
        handler:^(UIAlertAction *a) { [self presentMenu]; }]];
    [self presentSheet:s];
}

+ (void)numberInput:(NSString *)title val:(NSInteger)v min:(NSInteger)min max:(NSInteger)max
                 cb:(void (^)(NSInteger))cb {
    UIViewController *t = [self topVC]; if (!t) return;
    UIAlertController *a = [UIAlertController alertControllerWithTitle:title
        message:[NSString stringWithFormat:@"(%ld - %ld)", (long)min, (long)max]
        preferredStyle:UIAlertControllerStyleAlert];
    [a addTextFieldWithConfigurationHandler:^(UITextField *tf) {
        tf.keyboardType = UIKeyboardTypeNumberPad;
        tf.text = [NSString stringWithFormat:@"%ld", (long)v];
    }];
    [a addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    [a addAction:[UIAlertAction actionWithTitle:@"Lưu" style:UIAlertActionStyleDefault
        handler:^(UIAlertAction *x) {
            NSInteger n = [a.textFields.firstObject.text integerValue];
            if (n < min) n = min;
            if (n > max) n = max;
            cb(n);
        }]];
    [self presentSheet:a];
}

+ (void)textInput:(NSString *)title val:(NSString *)v cb:(void (^)(NSString *))cb {
    UIViewController *t = [self topVC]; if (!t) return;
    UIAlertController *a = [UIAlertController alertControllerWithTitle:title
        message:nil preferredStyle:UIAlertControllerStyleAlert];
    [a addTextFieldWithConfigurationHandler:^(UITextField *tf) {
        tf.text = v;
        tf.autocapitalizationType = UITextAutocapitalizationTypeNone;
        tf.autocorrectionType = UITextAutocorrectionTypeNo;
        if ([title.lowercaseString containsString:@"url"]) tf.keyboardType = UIKeyboardTypeURL;
        if ([title.lowercaseString containsString:@"token"]) tf.secureTextEntry = YES;
    }];
    [a addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    [a addAction:[UIAlertAction actionWithTitle:@"Lưu" style:UIAlertActionStyleDefault
        handler:^(UIAlertAction *x) { cb(a.textFields.firstObject.text ?: @""); }]];
    [self presentSheet:a];
}

+ (void)toast:(NSString *)message {
    if (message.length == 0) return;
    dispatch_async(dispatch_get_main_queue(), ^{
        UIViewController *host = [self topVC];
        if (!host.isViewLoaded || !host.view.window) return;
        UIView *oldToast = [host.view viewWithTag:kToastViewTag];
        [oldToast.layer removeAllAnimations];
        [oldToast removeFromSuperview];

        UIView *container = [[UIView alloc] init];
        container.tag = kToastViewTag;
        container.translatesAutoresizingMaskIntoConstraints = NO;
        container.userInteractionEnabled = NO;
        container.backgroundColor = [UIColor colorWithWhite:0.10 alpha:0.94];
        container.layer.cornerRadius = 13.0;
        container.layer.masksToBounds = YES;
        container.alpha = 0.0;
        [host.view addSubview:container];

        UILabel *label = [[UILabel alloc] init];
        label.translatesAutoresizingMaskIntoConstraints = NO;
        label.text = message;
        label.textColor = UIColor.whiteColor;
        label.font = [UIFont systemFontOfSize:14 weight:UIFontWeightMedium];
        label.numberOfLines = 0;
        label.textAlignment = NSTextAlignmentCenter;
        [container addSubview:label];

        UILayoutGuide *safe = host.view.safeAreaLayoutGuide;
        [NSLayoutConstraint activateConstraints:@[
            [container.centerXAnchor constraintEqualToAnchor:host.view.centerXAnchor],
            [container.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor constant:-18],
            [container.widthAnchor constraintLessThanOrEqualToAnchor:host.view.widthAnchor multiplier:0.88],
            [label.topAnchor constraintEqualToAnchor:container.topAnchor constant:11],
            [label.bottomAnchor constraintEqualToAnchor:container.bottomAnchor constant:-11],
            [label.leadingAnchor constraintEqualToAnchor:container.leadingAnchor constant:15],
            [label.trailingAnchor constraintEqualToAnchor:container.trailingAnchor constant:-15]
        ]];
        container.transform = CGAffineTransformMakeTranslation(0, 8);
        [UIView animateWithDuration:0.20 animations:^{
            container.alpha = 1.0;
            container.transform = CGAffineTransformIdentity;
        }];
        __weak UIView *weakContainer = container;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.9 * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
            UIView *toastView = weakContainer;
            if (!toastView || toastView.superview != host.view) return;
            [UIView animateWithDuration:0.18 animations:^{ toastView.alpha = 0.0; }
                completion:^(BOOL finished) { [toastView removeFromSuperview]; }];
        });
    });
}

#pragma mark - Skipped Assignment history

+ (NSMutableArray<NSDictionary *> *)mutableAssignmentHistory {
    id stored = [[NSUserDefaults standardUserDefaults] objectForKey:kAPFSkippedAssignmentHistoryKey];
    if (![stored isKindOfClass:[NSArray class]]) return [NSMutableArray array];
    NSMutableArray *records = [NSMutableArray array];
    for (id row in (NSArray *)stored) if ([row isKindOfClass:[NSDictionary class]]) [records addObject:row];
    return records;
}

+ (void)persistAssignmentHistory:(NSArray<NSDictionary *> *)records {
    NSArray *bounded = records.count > 50 ? [records subarrayWithRange:NSMakeRange(0, 50)] : records;
    [[NSUserDefaults standardUserDefaults] setObject:bounded ?: @[] forKey:kAPFSkippedAssignmentHistoryKey];
    [[NSUserDefaults standardUserDefaults] synchronize];
}

 + (NSUInteger)clearSkippedAssignmentHistory {
    NSUInteger count = [self mutableAssignmentHistory].count;
    [[NSUserDefaults standardUserDefaults] removeObjectForKey:kAPFSkippedAssignmentHistoryKey];
    [[NSUserDefaults standardUserDefaults] synchronize];
    [[APFLogManager sharedManager] logInfo:@"ASSIGNMENT.HISTORY.CLEARED"
        message:@"Người dùng đã xóa toàn bộ Assignment đã bỏ qua" source:@"ASSIGNMENT"
        context:@{@"removed_count": @(count)}];
    return count;
}

+ (void)saveSkippedAssignment:(NSDictionary *)assignment {
    if (![assignment isKindOfClass:[NSDictionary class]]) return;
    NSString *assignmentId = [assignment[@"assignmentId"] isKindOfClass:[NSString class]]
        ? assignment[@"assignmentId"] : [assignment[@"assignmentId"] description];
    if (assignmentId.length == 0) return;
    NSArray *rawIds = [assignment[@"orderIds"] isKindOfClass:[NSArray class]] ? assignment[@"orderIds"] : @[];
    NSMutableArray *orderIds = [NSMutableArray array];
    NSMutableSet *seen = [NSMutableSet set];
    for (id raw in rawIds) {
        long long value = [raw longLongValue];
        if (value <= 0) continue;
        NSNumber *number = @(value);
        if (![seen containsObject:number]) { [seen addObject:number]; [orderIds addObject:number]; }
    }
    NSMutableDictionary *record = [NSMutableDictionary dictionary];
    record[@"assignmentId"] = assignmentId;
    record[@"orderIds"] = orderIds;
    record[@"expectedOrderCount"] = @([assignment[@"expectedOrderCount"] respondsToSelector:@selector(integerValue)]
        ? [assignment[@"expectedOrderCount"] integerValue] : orderIds.count);
    record[@"isGroup"] = @([assignment[@"isGroup"] boolValue] || orderIds.count > 1);
    record[@"incompleteGroup"] = @([assignment[@"incompleteGroup"] boolValue]);
    record[@"price"] = @([assignment[@"price"] longLongValue]);
    record[@"distance"] = @([assignment[@"distance"] longLongValue]);
    record[@"feeHistoryVersion"] = @2;
    for(NSString *key in @[@"displayPrice",@"totalShippingFee",@"totalCOD",@"displayCOD"]){
        if([assignment[key] isKindOfClass:NSNumber.class])record[key]=assignment[key];
    }
    NSMutableArray *savedMembers=[NSMutableArray array];
    NSMutableSet *savedMemberIDs=[NSMutableSet set];
    NSArray *members=[assignment[@"members"] isKindOfClass:NSArray.class]?assignment[@"members"]:@[];
    for(id raw in members){
        if(![raw isKindOfClass:NSDictionary.class])continue;
        NSNumber *oid=[raw[@"orderId"] isKindOfClass:NSNumber.class]?raw[@"orderId"]:nil;
        if(!oid||![seen containsObject:oid]||[savedMemberIDs containsObject:oid])continue;
        [savedMemberIDs addObject:oid];
        NSMutableDictionary *member=[@{@"orderId":oid} mutableCopy];
        for(NSString *key in @[@"sourceOriginalPrice",@"sourceOriginalSize",@"totalPrice",@"shippingFee",@"totalCOD",@"displayCOD",@"distanceKm",@"distanceMeters",@"singleMatchCOD",@"singleMatchPrice",@"fromServerGroup",@"notificationUnitSize",@"notificationUnitPrice",@"notificationRouteKm",@"notificationExtraKm"]){
            if([raw[key] isKindOfClass:NSNumber.class])member[key]=raw[key];
        }
        for(NSString *key in @[@"sourcePreGroupCode",@"sourceOriginalKey",@"pickupShop",@"pickupAddress",@"dropoffAddress",@"foodOrderCode",@"externalOrderCode",@"singleCODSource",@"notificationUnitKey"]){
            if([raw[key] isKindOfClass:NSString.class])member[key]=raw[key];
        }
        NSDictionary *dir=[raw[@"direction"] isKindOfClass:NSDictionary.class]?raw[@"direction"]:nil;
        if([dir[@"directionText"] isKindOfClass:NSString.class]){
            NSMutableDictionary *safeDir=[@{@"directionText":dir[@"directionText"]} mutableCopy];
            for(NSString *key in @[@"bearing",@"directionIndex"])if([dir[key] isKindOfClass:NSNumber.class])safeDir[key]=dir[key];
            member[@"direction"]=safeDir;
        }
        [savedMembers addObject:member];
    }
    record[@"members"]=savedMembers;
    if ([assignment[@"preGroupCode"] isKindOfClass:[NSString class]]) record[@"preGroupCode"] = assignment[@"preGroupCode"];
    NSDictionary *direction = [assignment[@"direction"] isKindOfClass:NSDictionary.class] ? assignment[@"direction"] : nil;
    // NSUserDefaults accepts property-list values, not JSON null. Save only validated fields.
    if ([direction[@"directionText"] isKindOfClass:NSString.class]) {
        NSMutableDictionary *savedDirection = [@{@"directionText":direction[@"directionText"]} mutableCopy];
        if ([direction[@"directionIndex"] isKindOfClass:NSNumber.class]) savedDirection[@"directionIndex"] = direction[@"directionIndex"];
        if ([direction[@"bearing"] isKindOfClass:NSNumber.class]) savedDirection[@"bearing"] = direction[@"bearing"];
        record[@"direction"] = savedDirection;
    }
    record[@"status"] = @"SKIPPED";
    record[@"detail"] = @"Người dùng đã bấm Bỏ qua; chưa gửi request Pick.";
    record[@"createdAt"] = @([[NSDate date] timeIntervalSince1970]);
    record[@"updatedAt"] = record[@"createdAt"];

    NSMutableArray *history = [self mutableAssignmentHistory];
    NSIndexSet *duplicates = [history indexesOfObjectsPassingTest:^BOOL(NSDictionary *obj, NSUInteger idx, BOOL *stop) {
        return [[obj[@"assignmentId"] description] isEqualToString:assignmentId];
    }];
    if (duplicates.count) [history removeObjectsAtIndexes:duplicates];
    [history insertObject:record atIndex:0];
    [self persistAssignmentHistory:history];
    [[APFLogManager sharedManager] logInfo:@"ASSIGNMENT.HISTORY.SAVED"
        message:@"Đã lưu Assignment người dùng bỏ qua" source:@"ASSIGNMENT"
        context:@{@"assignment_id": assignmentId, @"order_count": @(orderIds.count)}];
}

+ (void)updateAssignmentHistory:(NSString *)assignmentId status:(NSString *)status detail:(NSString *)detail {
    if (assignmentId.length == 0 || status.length == 0) return;
    NSMutableArray *history = [self mutableAssignmentHistory];
    BOOL changed = NO;
    for (NSUInteger i = 0; i < history.count; i++) {
        NSDictionary *old = history[i];
        if (![[old[@"assignmentId"] description] isEqualToString:assignmentId]) continue;
        NSMutableDictionary *updated = [old mutableCopy];
        updated[@"status"] = status;
        updated[@"detail"] = detail ?: @"";
        updated[@"updatedAt"] = @([[NSDate date] timeIntervalSince1970]);
        history[i] = updated;
        changed = YES;
        break;
    }
    if (changed) [self persistAssignmentHistory:history];
}

  + (void)showSkippedAssignmentHistoryWithPickHandler:(void (^)(NSDictionary *))handler {
    [self showSkippedAssignmentHistoryFromOffset:0 pickHandler:handler];
}

+ (void)showSkippedAssignmentHistoryFromOffset:(NSUInteger)offset pickHandler:(void (^)(NSDictionary *assignment))handler {
    NSArray<NSDictionary *> *history = [[self mutableAssignmentHistory] copy];
    const NSUInteger pageSize = 12;
    NSUInteger total = history.count;
    NSUInteger start = MIN(offset, total);
    NSUInteger end = MIN(start + pageSize, total);
    NSUInteger page = start / pageSize + 1;
    NSUInteger pages = MAX((NSUInteger)1, (total + pageSize - 1) / pageSize);
    NSString *message = total
        ? [NSString stringWithFormat:@"Có %lu Assignment đã lưu · Trang %lu/%lu", (unsigned long)total, (unsigned long)page, (unsigned long)pages]
        : @"Chưa có Assignment nào bị bỏ qua. Khi bạn bấm Bỏ qua ở popup gán đơn, Assignment sẽ được lưu tại đây.";
    UIAlertController *list = [UIAlertController alertControllerWithTitle:@"📋 Assignment đã bỏ qua"
        message:message preferredStyle:UIAlertControllerStyleActionSheet];

    for (NSUInteger i = start; i < end; i++) {
        NSDictionary *record = history[i];
        NSString *aid = [record[@"assignmentId"] description] ?: @"?";
        NSArray *ids = [record[@"orderIds"] isKindOfClass:[NSArray class]] ? record[@"orderIds"] : @[];
        NSString *status = [record[@"status"] description] ?: @"SKIPPED";
        NSString *mark = [status isEqualToString:@"PICKED"] ? @"✅" :
            ([status isEqualToString:@"PICKING"] ? @"⏳" :
            ([status isEqualToString:@"UNKNOWN"] || [status isEqualToString:@"PARTIAL"] ? @"⚠️" :
            ([status isEqualToString:@"FAILED"] ? @"❌" : @"↻")));
        NSString *title = [NSString stringWithFormat:@"%@ · %@ · %lu đơn", mark, aid, (unsigned long)ids.count];
        [list addAction:[UIAlertAction actionWithTitle:title style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            NSMutableString *detail = [NSMutableString stringWithFormat:@"Assignment ID: %@\nSố đơn: %lu\nMã đơn: %@\nTrạng thái: %@",
                aid, (unsigned long)ids.count, ids.count ? [[ids valueForKey:@"description"] componentsJoinedByString:@", "] : @"không có", status];
            [detail appendFormat:@"\nTiền công: %@",[record[@"totalShippingFee"] isKindOfClass:NSNumber.class]?APFKnownCurrency(record[@"totalShippingFee"]):@"Thiếu dữ liệu phí trong lịch sử"];
            [detail appendFormat:@"\nTổng COD: %@",APFKnownCurrency(record[@"displayCOD"]?:record[@"totalCOD"])];
            for(NSDictionary *member in [record[@"members"] isKindOfClass:NSArray.class]?record[@"members"]:@[]){
                if([member isKindOfClass:NSDictionary.class])[detail appendFormat:@"\n#%@ · %@ · COD %@",member[@"orderId"]?:@"?",[member[@"shippingFee"] isKindOfClass:NSNumber.class]?APFKnownCurrency(member[@"shippingFee"]):@"Thiếu dữ liệu phí",APFKnownCurrency(member[@"displayCOD"]?:member[@"totalCOD"])];
            }
            if ([record[@"distance"] longLongValue] > 0) [detail appendFormat:@"\nQuãng đường: %.1f km", [record[@"distance"] doubleValue] / 1000.0];
            [detail appendFormat:@"\n🧭 Hướng: %@", APFDirectionNotificationText(record[@"direction"])];
            if ([record[@"detail"] isKindOfClass:[NSString class]] && [record[@"detail"] length]) [detail appendFormat:@"\n%@", record[@"detail"]];
            NSDate *created = [NSDate dateWithTimeIntervalSince1970:[record[@"createdAt"] doubleValue]];
            NSDateFormatter *df = [[NSDateFormatter alloc] init]; df.dateFormat = @"HH:mm dd/MM/yyyy";
            if (created.timeIntervalSince1970 > 0) [detail appendFormat:@"\nLưu lúc: %@", [df stringFromDate:created]];

            UIAlertController *info = [UIAlertController alertControllerWithTitle:[NSString stringWithFormat:@"Assignment %@", aid]
                message:detail preferredStyle:UIAlertControllerStyleAlert];
            [info addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleCancel handler:nil]];
            [info addAction:[UIAlertAction actionWithTitle:@"Xóa khỏi lịch sử" style:UIAlertActionStyleDestructive handler:^(UIAlertAction *x) {
                NSMutableArray *current = [self mutableAssignmentHistory];
                NSIndexSet *matches = [current indexesOfObjectsPassingTest:^BOOL(NSDictionary *obj, NSUInteger idx, BOOL *stop) {
                    return [[obj[@"assignmentId"] description] isEqualToString:aid];
                }];
                if (matches.count) { [current removeObjectsAtIndexes:matches]; [self persistAssignmentHistory:current]; }
            }]];
            BOOL canRetry = [status isEqualToString:@"SKIPPED"] || [status isEqualToString:@"FAILED"];
            if (canRetry && ids.count > 0 && ![record[@"incompleteGroup"] boolValue]) {
                [info addAction:[UIAlertAction actionWithTitle:(ids.count > 1 ? @"BATCH ALL" : @"↻ Pick lại đơn")
                    style:UIAlertActionStyleDefault handler:^(UIAlertAction *x) {
                    if (![[FridaController shared] isAttached]) {
                        UIAlertController *notReady = [UIAlertController alertControllerWithTitle:@"⚠️ Chưa kết nối"
                            message:@"Hãy mở Foody và Attach trước khi Pick lại Assignment." preferredStyle:UIAlertControllerStyleAlert];
                        [notReady addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleDefault handler:nil]];
                        [self presentSheet:notReady];
                        return;
                    }
                    if (handler) handler(record);
                }]];
            }
            [self presentSheet:info];
        }]];
    }

    if (total > 0) {
        [list addAction:[UIAlertAction actionWithTitle:@"🗑 Xóa tất cả Assignment đã bỏ qua" style:UIAlertActionStyleDestructive handler:^(__unused UIAlertAction *a) {
            UIAlertController *confirm = [UIAlertController alertControllerWithTitle:@"Xóa toàn bộ Assignment đã bỏ qua?"
                message:[NSString stringWithFormat:@"Sẽ xóa %lu bản ghi khỏi lịch sử. Thao tác này không gửi PICK và không thay đổi trạng thái đơn trên Foody.", (unsigned long)total]
                preferredStyle:UIAlertControllerStyleAlert];
            [confirm addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
            [confirm addAction:[UIAlertAction actionWithTitle:@"Xóa tất cả" style:UIAlertActionStyleDestructive handler:^(__unused UIAlertAction *x) {
                NSUInteger removed = [self clearSkippedAssignmentHistory];
                UIAlertController *done = [UIAlertController alertControllerWithTitle:@"Đã xóa lịch sử"
                    message:[NSString stringWithFormat:@"Đã xóa %lu Assignment đã bỏ qua.", (unsigned long)removed]
                    preferredStyle:UIAlertControllerStyleAlert];
                [done addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleDefault handler:nil]];
                [self presentSheet:done];
            }]];
            [self presentSheet:confirm];
        }]];
    }

    if (offset > 0) {
        NSUInteger previous = offset >= pageSize ? offset - pageSize : 0;
        [list addAction:[UIAlertAction actionWithTitle:@"← Trang trước" style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            [self showSkippedAssignmentHistoryFromOffset:previous pickHandler:handler];
        }]];
    }
    if (end < total) {
        [list addAction:[UIAlertAction actionWithTitle:@"Assignment cũ hơn →" style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            [self showSkippedAssignmentHistoryFromOffset:end pickHandler:handler];
        }]];
    }
    [list addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleCancel handler:nil]];
    [self presentSheet:list];
}

#pragma mark - Assignment prompts and notifications

+ (void)showAssignmentPrompt:(NSDictionary *)assignment decisionHandler:(void (^)(NSString *, NSString *, NSArray<NSNumber *> *))handler {
    if (![assignment isKindOfClass:[NSDictionary class]]) return;
    if (![APFPrefs shared].notifyOnAssignment) return;
    dispatch_async(dispatch_get_main_queue(), ^{
        NSString *assignmentId = [assignment[@"assignmentId"] description];
        NSArray *ids = [assignment[@"orderIds"] isKindOfClass:[NSArray class]] ? assignment[@"orderIds"] : @[];
        NSInteger expectedCount = [assignment[@"expectedOrderCount"] respondsToSelector:@selector(integerValue)]
            ? [assignment[@"expectedOrderCount"] integerValue] : (NSInteger)ids.count;
        BOOL isGroup = [assignment[@"isGroup"] boolValue] || expectedCount > 1 || ids.count > 1;
        NSString *baseTitle = isGroup ? @"📦 Có chùm đơn vừa được gán" : @"🛵 Có đơn vừa được gán";
        NSString *title = assignmentId.length ? [NSString stringWithFormat:@"%@ · %@", baseTitle, assignmentId] : baseTitle;
        NSMutableString *message = [NSMutableString string];
        [message appendFormat:@"Assignment ID: %@", assignmentId.length ? assignmentId : @"không rõ"];
        BOOL incompleteGroup = [assignment[@"incompleteGroup"] boolValue] || (isGroup && expectedCount > ids.count);
        if (ids.count > 0) {
            [message appendFormat:@"\nSố đơn đọc được: %lu/%ld", (unsigned long)ids.count, (long)expectedCount];
            NSUInteger maxShow = MIN(ids.count, 6);
            NSMutableArray *displayIds = [NSMutableArray array];
            for (NSUInteger i = 0; i < maxShow; i++) [displayIds addObject:[ids[i] description]];
            [message appendFormat:@"\nMã đơn: %@%@", [displayIds componentsJoinedByString:@", "], ids.count > maxShow ? @", …" : @""];
            [message appendFormat:@"\n💰 Tiền công: %@",APFKnownCurrency(assignment[@"totalShippingFee"])];
            NSInteger distance = [assignment[@"distance"] integerValue];
            if (distance > 0) [message appendFormat:@"\nTổng quãng đường: %.1f km", (double)distance / 1000.0];
        } else {
            [message appendString:@"\nKhông đọc được delivery_order_id hợp lệ; chưa thể gửi thao tác pick."];
        }
        [message appendFormat:@"\n🧭 Hướng: %@", APFDirectionNotificationText(assignment[@"direction"])];
        [message appendFormat:@"\nTổng COD: %@",APFKnownCurrency(assignment[@"displayCOD"]?:assignment[@"totalCOD"])];
        NSArray *members=[assignment[@"members"] isKindOfClass:NSArray.class]?assignment[@"members"]:@[];
        for(NSDictionary *m in members)if([m isKindOfClass:NSDictionary.class])[message appendFormat:@"\n%@",APFAssignmentMemberText(m)];
        if (incompleteGroup) [message appendString:@"\nDữ liệu chùm chưa đủ mã đơn; chưa thể xác minh danh sách chọn."];
        BOOL canPickRequest = ![assignment[@"canPickRequest"] respondsToSelector:@selector(boolValue)] || [assignment[@"canPickRequest"] boolValue];
        if (!canPickRequest) [message appendString:@"\nChưa có request context từ ứng dụng; cần tải lại thông tin đơn trước khi pick."];
        // iOS cannot present an in-app UIAlertController over another foreground app.
        // When AutoPick is backgrounded, send a local notification regardless of the
        // generic notification toggle; keep the in-app alert queued for next activation.
        if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
            [self showSystemNotification:title body:message id:[NSString stringWithFormat:@"assignment_%@", assignmentId ?: @"unknown"]];
        }

        APFAssignmentSelectionController *popup=[APFAssignmentSelectionController new];
        popup.title=title;popup.assignment=assignment;popup.ids=ids;popup.allowed=ids.count>0&&!incompleteGroup&&canPickRequest;popup.decision=handler;
        popup.modalPresentationStyle=UIModalPresentationPageSheet;
        [self presentViewControllerInQueue:popup];
    });
}

+ (void)showModePickTestValidationError:(NSString *)reason {
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"Chưa gửi PICK"
        message:(reason.length ? reason : @"Không thể xác nhận thông tin Test.") preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleDefault handler:nil]];
    [self presentSheet:alert];
}

+ (void)showModeLivePickTestConfirmation:(NSDictionary *)preview decisionHandler:(void (^)(BOOL, NSString *, NSString *))handler {
    if (![preview isKindOfClass:NSDictionary.class]) return;
    NSString *mode = [preview[@"mode"] isKindOfClass:NSString.class] ? preview[@"mode"] : @"";
    if (![@[@"single", @"server", @"cluster"] containsObject:mode]) return;
    NSString *token = [preview[@"token"] isKindOfClass:NSString.class] ? preview[@"token"] : @"";
    NSArray *ids = [preview[@"orderIds"] isKindOfClass:NSArray.class] ? preview[@"orderIds"] : @[];
    if (!token.length || !ids.count) return;
    NSString *idsText = [[ids valueForKey:@"description"] componentsJoinedByString:@", "];
    NSString *mechanism = [preview[@"mechanism"] isKindOfClass:NSString.class] ? preview[@"mechanism"] : @"PICK";
    NSString *endpoint = [preview[@"endpoint"] isKindOfClass:NSString.class] ? preview[@"endpoint"] : @"";
    NSString *groupCode = [preview[@"preGroupCode"] isKindOfClass:NSString.class] ? preview[@"preGroupCode"] : @"";
    NSString *groupLine = groupCode.length ? [NSString stringWithFormat:@"\npre_group_code: %@", groupCode] : @"";
    NSString *detail = [NSString stringWithFormat:
        @"%@\nChế độ: %@\nCơ chế: %@\nEndpoint: %@\nDelivery ID nhập: %@%@\nĐây là request PICK THẬT, dù ID được nhập để thử. Nếu server từ chối sẽ có thông báo PICK thất bại bình thường. Nếu không rõ kết quả sẽ giữ UNKNOWN, không tự gửi lại.",
        preview[@"message"] ?: @"Sắp gửi PICK thật.", [mode uppercaseString], mechanism, endpoint, idsText, groupLine];
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"⚠️ XÁC NHẬN PICK THẬT" message:detail preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"Hủy · không gửi" style:UIAlertActionStyleCancel handler:^(__unused UIAlertAction *action) {
        if (handler) handler(NO, mode, token);
    }]];
    [alert addAction:[UIAlertAction actionWithTitle:@"Tôi đồng ý · gửi PICK thật" style:UIAlertActionStyleDestructive handler:^(__unused UIAlertAction *action) {
        if (handler) handler(YES, mode, token);
    }]];
    [self presentSheet:alert];
}

+ (void)notifyMatchDetail:(NSDictionary *)order {
    [self notifyMatchDetail:order mode:nil mechanism:nil];
}

+ (void)notifyMatchDetail:(NSDictionary *)order mode:(NSString *)mode mechanism:(NSString *)mechanism {
    if (![order isKindOfClass:NSDictionary.class]) return;
    APFPrefs *p = [APFPrefs shared];
    NSString *modeLabel = APFNotificationMode(mode, nil);
    NSString *sendMethod = APFNotificationMechanism(modeLabel, mechanism);
    [[APFLogManager sharedManager] logInfo:@"NOTIFY.MATCH.REQUESTED"
        message:@"Đã yêu cầu thông báo đơn khớp" source:@"NOTIFY"
        context:@{@"mode":modeLabel, @"mechanism":sendMethod}];
    if (!p.notifyOnMatch && !p.systemNotify) return;
    @try {
        NSArray *singleRows=[order[@"__singleMatchRows"] isKindOfClass:NSArray.class]?order[@"__singleMatchRows"]:nil;
        if([modeLabel isEqualToString:@"SINGLE"]&&singleRows.count>0){
            NSInteger totalFee=0,totalCOD=0,knownCOD=0,missingCOD=0;BOOL feeKnown=YES;
            NSMutableString *details=[NSMutableString string];
            NSMutableArray<NSString *> *previewRows=[NSMutableArray array];
            NSUInteger index=0;
            for(id raw in singleRows){
                if(![raw isKindOfClass:NSDictionary.class]){feeKnown=NO;missingCOD++;continue;}
                NSDictionary *row=raw;index++;
                id fee=row[@"singleMatchPrice"],cod=row[@"singleMatchCOD"];
                if(![cod isKindOfClass:NSNumber.class]&&[row[@"totalCOD"] isKindOfClass:NSNumber.class])cod=row[@"totalCOD"];
                if(![cod isKindOfClass:NSNumber.class]&&[row[@"displayCOD"] isKindOfClass:NSNumber.class])cod=row[@"displayCOD"];
                if([fee isKindOfClass:NSNumber.class])totalFee+=[fee integerValue];else feeKnown=NO;
                if([cod isKindOfClass:NSNumber.class]){totalCOD+=[cod integerValue];knownCOD++;}else missingCOD++;
                NSString *kind=[row[@"fromServerGroup"] boolValue]?@"Thuộc chùm Server":@"Đơn lẻ độc lập";
                NSString *direction=APFDirectionNotificationText(row[@"direction"]);
                [details appendFormat:@"\n%lu. %@ · %@\n%@ | 📏 %@ | COD %@\n🧭 %@\n📍 Lấy: %@ · %@\n🏁 Giao: %@",
                    (unsigned long)index,row[@"orderId"]?:@"?",APFKnownCurrency(fee),kind,APFKnownDistance(row[@"distanceKm"]),APFKnownCurrency(cod),direction,row[@"pickupShop"]?:@"Chưa xác định",row[@"pickupAddress"]?:@"Chưa xác định",row[@"dropoffAddress"]?:@"Chưa xác định"];
                if(previewRows.count<2)[previewRows addObject:[NSString stringWithFormat:@"#%@ · %@ · %@",row[@"orderId"]?:@"?",APFKnownCurrency(fee),direction]];
            }
            if(index==0)return;
            NSString *title=index==1?@"🎯 SINGLE · ĐƠN HÀNG KHỚP!":[NSString stringWithFormat:@"🎯 SINGLE · %lu ĐƠN HÀNG KHỚP!",(unsigned long)index];
            id codSummary=nil;
            if(knownCOD>0&&missingCOD>0)codSummary=[NSString stringWithFormat:@"%@ (thiếu COD %ld/%lu đơn)",APFNFMoney(@(totalCOD)),(long)missingCOD,(unsigned long)(knownCOD+missingCOD)];
            else if(missingCOD==0)codSummary=@(totalCOD);
            NSString *header=APFNFMatchHeader(nil,feeKnown?@(totalFee):nil,codSummary,(NSInteger)index,@"BATCH",nil,nil,NO);
            NSString *body=[NSString stringWithFormat:@"%@\n🧾 Danh sách đơn hàng%@",header,details];
            if(index>previewRows.count)[previewRows addObject:[NSString stringWithFormat:@"… và %lu đơn khác",(unsigned long)(index-previewRows.count)]];
            NSString *preview=[NSString stringWithFormat:@"%@\n%@",header,[previewRows componentsJoinedByString:@"\n"]];
            if(p.soundOnMatch)AudioServicesPlaySystemSound(1057);
            if(p.vibrateOnMatch)AudioServicesPlaySystemSound(kSystemSoundID_Vibrate);
            if(UIApplication.sharedApplication.applicationState==UIApplicationStateActive){
                if(p.notifyOnMatch)[self showInAppNotificationWithTitle:title body:body detailBody:body];
            }else if(p.systemNotify){
                [self showSystemNotification:title body:preview detailBody:body id:[NSString stringWithFormat:@"m_single_%@",NSUUID.UUID.UUIDString]];
            }
            return;
        }
        NSInteger dist = [order[@"delivery_distance"] integerValue];
        NSArray *dos = [order[@"delivery_orders"] isKindOfClass:NSArray.class] ? order[@"delivery_orders"] : @[];
        NSInteger count = dos.count;
        if (count == 0) return;
        NSString *groupCode = [order[@"pre_group_code"] isKindOfClass:NSString.class] ? order[@"pre_group_code"] : nil;
        NSInteger totalCOD = 0;
        NSArray *innerOrders = [order[@"orders"] isKindOfClass:NSArray.class] ? order[@"orders"] : @[];
        BOOL notificationCODKnown=innerOrders.count==dos.count&&dos.count>0;
        for (id rawOrder in innerOrders) {
            if (![rawOrder isKindOfClass:NSDictionary.class]) {notificationCODKnown=NO;continue;}
            NSDictionary *row=[rawOrder[@"order"] isKindOfClass:NSDictionary.class]?rawOrder[@"order"]:rawOrder;
            id value=row[@"cod_amount"];
            if(![value isKindOfClass:NSNumber.class]||[value doubleValue]<0)value=row[@"receiver_payment_amount"];
            if(![value isKindOfClass:NSNumber.class]||[value doubleValue]<0){notificationCODKnown=NO;continue;}
            totalCOD += [value integerValue];
        }
        if ([modeLabel isEqualToString:@"CLUSTER"]) {
            NSDictionary *clusterCOD = [order[@"__smartClusterRecommendation"] isKindOfClass:NSDictionary.class] ? order[@"__smartClusterRecommendation"] : @{};
            if ([clusterCOD[@"totalCOD"] isKindOfClass:NSNumber.class]&&[clusterCOD[@"codKnown"] boolValue]) {totalCOD = [clusterCOD[@"totalCOD"] integerValue];notificationCODKnown=YES;}
        }

        NSDictionary *first = [dos.firstObject isKindOfClass:NSDictionary.class] ? dos.firstObject : @{};
        NSDictionary *last = [dos.lastObject isKindOfClass:NSDictionary.class] ? dos.lastObject : @{};
        NSDictionary *pickupOrder = first;
        NSDictionary *dropoffOrder = last;
        BOOL usedServerRouteFallback = NO;

        // Server notifications must follow Foody's explicit route order, not the
        // incidental order of delivery_orders. route_type 1 = pickup, 2 = dropoff.
        if ([modeLabel isEqualToString:@"SERVER"]) {
            NSArray *routes = [order[@"routes"] isKindOfClass:NSArray.class] ? order[@"routes"] : @[];
            NSMutableDictionary<NSString *, NSDictionary *> *ordersByDeliveryID = [NSMutableDictionary dictionary];
            for (id rawOrder in dos) {
                if (![rawOrder isKindOfClass:NSDictionary.class]) continue;
                id rawID = rawOrder[@"delivery_order_id"];
                NSString *key = [rawID respondsToSelector:@selector(stringValue)] ? [rawID stringValue] : ([rawID isKindOfClass:NSString.class] ? rawID : nil);
                if (key.length) ordersByDeliveryID[key] = rawOrder;
            }

            NSDictionary *(^orderForRoute)(NSDictionary *) = ^NSDictionary *(NSDictionary *route) {
                id rawID = route[@"delivery_order_id"];
                NSString *key = [rawID respondsToSelector:@selector(stringValue)] ? [rawID stringValue] : ([rawID isKindOfClass:NSString.class] ? rawID : nil);
                return key.length ? ordersByDeliveryID[key] : nil;
            };

            NSDictionary *routePickupOrder = nil;
            for (id rawRoute in routes) {
                if (![rawRoute isKindOfClass:NSDictionary.class] || [rawRoute[@"route_type"] integerValue] != 1) continue;
                NSDictionary *candidate = orderForRoute(rawRoute);
                NSDictionary *address = [candidate[@"pickup_address_info"] isKindOfClass:NSDictionary.class] ? candidate[@"pickup_address_info"] : nil;
                if (candidate && ([address[@"address"] isKindOfClass:NSString.class] || [address[@"contact_name"] isKindOfClass:NSString.class])) {
                    routePickupOrder = candidate;
                    break;
                }
            }

            NSDictionary *routeDropoffOrder = nil;
            for (id rawRoute in routes.reverseObjectEnumerator) {
                if (![rawRoute isKindOfClass:NSDictionary.class] || [rawRoute[@"route_type"] integerValue] != 2) continue;
                NSDictionary *candidate = orderForRoute(rawRoute);
                NSDictionary *address = [candidate[@"dropoff_address_info"] isKindOfClass:NSDictionary.class] ? candidate[@"dropoff_address_info"] : nil;
                if (candidate && [address[@"address"] isKindOfClass:NSString.class]) {
                    routeDropoffOrder = candidate;
                    break;
                }
            }

            if (routePickupOrder && routeDropoffOrder) {
                pickupOrder = routePickupOrder;
                dropoffOrder = routeDropoffOrder;
            } else {
                usedServerRouteFallback = YES;
            }
        }

        BOOL usedClusterRouteFallback = NO;
        // Cluster notifications follow the optimizer's actual stop sequence, not the
        // delivery_orders storage order. Show the first pickup and final dropoff only.
        if ([modeLabel isEqualToString:@"CLUSTER"] && count > 1) {
            NSDictionary *clusterRecommendation = [order[@"__smartClusterRecommendation"] isKindOfClass:NSDictionary.class]
                ? order[@"__smartClusterRecommendation"] : @{};
            NSArray *clusterRoute = [clusterRecommendation[@"route"] isKindOfClass:NSArray.class]
                ? clusterRecommendation[@"route"] : @[];
            NSMutableDictionary<NSString *, NSDictionary *> *ordersByDeliveryID = [NSMutableDictionary dictionary];
            for (id rawDelivery in dos) {
                if (![rawDelivery isKindOfClass:NSDictionary.class]) continue;
                id rawID = rawDelivery[@"delivery_order_id"];
                NSString *key = [rawID respondsToSelector:@selector(stringValue)] ? [rawID stringValue]
                    : ([rawID isKindOfClass:NSString.class] ? rawID : nil);
                if (key.length) ordersByDeliveryID[key] = rawDelivery;
            }
            NSDictionary *routePickupOrder = nil;
            for (id rawEvent in clusterRoute) {
                if (![rawEvent isKindOfClass:NSDictionary.class] || ![rawEvent[@"type"] isEqualToString:@"P"]) continue;
                id rawID = rawEvent[@"orderId"];
                NSString *key = [rawID respondsToSelector:@selector(stringValue)] ? [rawID stringValue]
                    : ([rawID isKindOfClass:NSString.class] ? rawID : nil);
                NSDictionary *candidate = key.length ? ordersByDeliveryID[key] : nil;
                NSDictionary *address = [candidate[@"pickup_address_info"] isKindOfClass:NSDictionary.class]
                    ? candidate[@"pickup_address_info"] : nil;
                if (candidate && ([address[@"address"] isKindOfClass:NSString.class] ||
                                  [address[@"contact_name"] isKindOfClass:NSString.class] ||
                                  [address[@"shop_name"] isKindOfClass:NSString.class])) {
                    routePickupOrder = candidate;
                    break;
                }
            }
            NSDictionary *routeDropoffOrder = nil;
            for (id rawEvent in clusterRoute.reverseObjectEnumerator) {
                if (![rawEvent isKindOfClass:NSDictionary.class] || ![rawEvent[@"type"] isEqualToString:@"D"]) continue;
                id rawID = rawEvent[@"orderId"];
                NSString *key = [rawID respondsToSelector:@selector(stringValue)] ? [rawID stringValue]
                    : ([rawID isKindOfClass:NSString.class] ? rawID : nil);
                NSDictionary *candidate = key.length ? ordersByDeliveryID[key] : nil;
                NSDictionary *address = [candidate[@"dropoff_address_info"] isKindOfClass:NSDictionary.class]
                    ? candidate[@"dropoff_address_info"] : nil;
                if (candidate && [address[@"address"] isKindOfClass:NSString.class]) {
                    routeDropoffOrder = candidate;
                    break;
                }
            }
            if (routePickupOrder && routeDropoffOrder) {
                pickupOrder = routePickupOrder;
                dropoffOrder = routeDropoffOrder;
            } else {
                usedClusterRouteFallback = YES;
            }
        }

        NSDictionary *pickupInfo = [pickupOrder[@"pickup_address_info"] isKindOfClass:NSDictionary.class] ? pickupOrder[@"pickup_address_info"] : @{};
        NSDictionary *dropInfo = [dropoffOrder[@"dropoff_address_info"] isKindOfClass:NSDictionary.class] ? dropoffOrder[@"dropoff_address_info"] : @{};
        NSString *pickupShop = [pickupInfo[@"contact_name"] isKindOfClass:NSString.class] ? pickupInfo[@"contact_name"] :
            ([pickupInfo[@"shop_name"] isKindOfClass:NSString.class] ? pickupInfo[@"shop_name"] :
             ([pickupInfo[@"store_name"] isKindOfClass:NSString.class] ? pickupInfo[@"store_name"] :
              ([pickupInfo[@"restaurant_name"] isKindOfClass:NSString.class] ? pickupInfo[@"restaurant_name"] :
               ([pickupInfo[@"name"] isKindOfClass:NSString.class] ? pickupInfo[@"name"] : @"?"))));
        NSString *pickupAddr = [pickupInfo[@"address"] isKindOfClass:NSString.class] ? pickupInfo[@"address"] : @"?";
        NSString *dropoffAddr = [dropInfo[@"address"] isKindOfClass:NSString.class] ? dropInfo[@"address"] : @"?";
        NSDictionary *endpoints=[order[@"__orderEndpoints"] isKindOfClass:NSDictionary.class]?order[@"__orderEndpoints"]:nil;
        NSDictionary *firstStop=[endpoints[@"pickup"] isKindOfClass:NSDictionary.class]?endpoints[@"pickup"]:nil;
        NSDictionary *lastStop=[endpoints[@"dropoff"] isKindOfClass:NSDictionary.class]?endpoints[@"dropoff"]:nil;
        if([firstStop[@"shop"] isKindOfClass:NSString.class]&&[firstStop[@"shop"] length])pickupShop=firstStop[@"shop"];
        if([firstStop[@"address"] isKindOfClass:NSString.class])pickupAddr=firstStop[@"address"];
        if([lastStop[@"address"] isKindOfClass:NSString.class])dropoffAddr=lastStop[@"address"];
        NSString *(^shorten)(NSString *, NSInteger) = ^(NSString *value, NSInteger limit) {
            if (![value isKindOfClass:NSString.class] || value.length == 0) return @"?";
            if (value.length <= limit) return value;
            return [NSString stringWithFormat:@"%@...", [value substringToIndex:MAX(1, limit - 3)]];
        };

        NSString *title = nil;
        if ([modeLabel isEqualToString:@"CLUSTER"]) title = @"🎯 CLUSTER · TỔ HỢP THUẬN ĐƯỜNG!";
        else if ([modeLabel isEqualToString:@"SERVER"]) title = @"🎯 SERVER · CHÙM ĐƠN KHỚP!";
        else title = @"🎯 SINGLE · ĐƠN HÀNG KHỚP!";

        NSMutableString *summary = [NSMutableString string];
        BOOL rawCluster=[modeLabel isEqualToString:@"CLUSTER"];
        NSDictionary *rawRec=[order[@"__smartClusterRecommendation"] isKindOfClass:NSDictionary.class]?order[@"__smartClusterRecommendation"]:@{};
        id rawDistance=rawCluster&&[rawRec[@"routeDistanceKm"] isKindOfClass:NSNumber.class]?rawRec[@"routeDistanceKm"]:([order[@"delivery_distance"] isKindOfClass:NSNumber.class]?@((double)dist/1000.0):nil);
        NSInteger rawShipping=0;BOOL rawShippingKnown=dos.count>0;
        for(id rawDelivery in dos){if(![rawDelivery isKindOfClass:NSDictionary.class]||![rawDelivery[@"shipping_fee"] isKindOfClass:NSNumber.class]){rawShippingKnown=NO;continue;}rawShipping+=[rawDelivery[@"shipping_fee"] integerValue];}
        BOOL rawDual=![modeLabel isEqual:@"SINGLE"]&&[groupCode stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].length>0&&count>1;
        NSString *rawOriginal=rawDual&&[order[@"total_earnings_amount"] isKindOfClass:NSNumber.class]?[NSString stringWithFormat:@"💰 Tiền công ban đầu: %@",APFKnownCurrency(order[@"total_earnings_amount"])]:nil;
        NSString *rawExtra=rawCluster&&[rawRec[@"kmPhatSinh"] isKindOfClass:NSNumber.class]?APFKnownDistance(rawRec[@"kmPhatSinh"]):nil;
        [summary setString:APFNFMatchHeader(rawOriginal,rawShippingKnown?@(rawShipping):nil,notificationCODKnown?@(totalCOD):nil,count,[NSString stringWithFormat:@"📏 %@",APFKnownDistance(rawDistance)],APFDirectionNotificationText(order[@"__orderDirection"]),rawExtra,rawDual)];
        // The in-app popup is concise; full order IDs and endpoint addresses remain intact.
        NSMutableString *detailBody = [summary mutableCopy];
        NSMutableArray<NSString *> *deliveryIDs = [NSMutableArray array];
        for (id rawDelivery in dos) {
            if (![rawDelivery isKindOfClass:NSDictionary.class]) continue;
            id rawID = rawDelivery[@"delivery_order_id"];
            NSString *value = [rawID respondsToSelector:@selector(stringValue)]
                ? [rawID stringValue] : ([rawID isKindOfClass:NSString.class] ? rawID : nil);
            if (value.length && ![deliveryIDs containsObject:value]) [deliveryIDs addObject:value];
        }
        if (groupCode.length) [detailBody appendFormat:@"\nMã nhóm: %@", groupCode];
        if (deliveryIDs.count) {
            [detailBody appendFormat:@"\n🧾 Mã đơn: %@",
                [deliveryIDs componentsJoinedByString:@", "]];
        }
        [detailBody appendFormat:@"\n📍 ĐIỂM LẤY HÀNG\n%@\n%@\n🏁 ĐIỂM GIAO HÀNG\n%@",
            pickupShop, pickupAddr, dropoffAddr];
        if (usedServerRouteFallback)
            [detailBody appendString:@"\n⚠️ Tuyến thiếu dữ liệu; địa chỉ dùng thứ tự dự phòng"];
        if (usedClusterRouteFallback)
            [detailBody appendString:@"\n⚠️ Tuyến Cluster thiếu dữ liệu; địa chỉ dùng thứ tự dự phòng"];

        // Expanded iOS notification preview: multi-line key facts with shortened addresses.
        // Tapping the notification opens the full in-app detail, including every ID and full address.
        NSMutableString *previewMetrics=[summary mutableCopy];
        NSUInteger previewIDLimit = 3;
        NSMutableArray<NSString *> *previewIDs = [NSMutableArray array];
        for (NSUInteger index = 0; index < MIN(deliveryIDs.count, previewIDLimit); index++)
            [previewIDs addObject:deliveryIDs[index]];
        if (deliveryIDs.count > previewIDLimit)
            [previewIDs addObject:[NSString stringWithFormat:@"... (+%lu)", (unsigned long)(deliveryIDs.count - previewIDLimit)]];
        NSString *previewOrderIDs = previewIDs.count ? [previewIDs componentsJoinedByString:@", "] : @"?";
        NSString *previewShop = shorten(pickupShop, 34);
        NSString *previewPickupAddress = shorten(pickupAddr, 54);
        NSString *previewDropoff = shorten(dropoffAddr, 58);
        NSString *systemPreview = [NSString stringWithFormat:@"%@\n🧾 Mã đơn: %@\n📍 Lấy: %@ · %@\n🏁 Giao: %@",
            previewMetrics, previewOrderIDs, previewShop, previewPickupAddress, previewDropoff];

        NSArray *notificationRows=[order[@"__notificationRows"] isKindOfClass:NSArray.class]?order[@"__notificationRows"]:@[];
        if(notificationRows.count){
            NSInteger cod=0,shippingTotal=0;BOOL codKnown=YES,shippingKnown=YES;
            for(id raw in notificationRows){
                if(![raw isKindOfClass:NSDictionary.class]){codKnown=NO;shippingKnown=NO;continue;}
                NSDictionary *row=raw;id payment=row[@"totalCOD"],fee=row[@"shippingFee"];
                if([fee isKindOfClass:NSNumber.class])shippingTotal+=[fee integerValue];else shippingKnown=NO;
                if([payment isKindOfClass:NSNumber.class])cod+=[payment integerValue];else codKnown=NO;
            }
            BOOL clusterMode=[modeLabel isEqualToString:@"CLUSTER"];
            NSDictionary *cluster=[order[@"__smartClusterRecommendation"] isKindOfClass:NSDictionary.class]?order[@"__smartClusterRecommendation"]:@{};
            id km=clusterMode?cluster[@"routeDistanceKm"]:([order[@"delivery_distance"] isKindOfClass:NSNumber.class]?@([order[@"delivery_distance"] doubleValue]/1000.0):nil);
            BOOL dualFee=APFNFHasServerGroup(notificationRows,modeLabel);
            NSString *originalLine=dualFee?APFOriginalFeeLine(APFOriginalFeeContext(notificationRows)):nil;
            NSString *extra=clusterMode&&[cluster[@"kmPhatSinh"] isKindOfClass:NSNumber.class]?APFKnownDistance(cluster[@"kmPhatSinh"]):nil;
            [summary setString:APFNFMatchHeader(originalLine,shippingKnown?@(shippingTotal):nil,codKnown?@(cod):nil,count,[NSString stringWithFormat:@"📏 %@",APFKnownDistance(km)],APFDirectionNotificationText(order[@"__orderDirection"]),extra,dualFee)];
            [detailBody setString:summary];
            if(groupCode.length)[detailBody appendFormat:@"\nMã nhóm: %@",groupCode];
            if(clusterMode){
                [detailBody appendString:@"\n🧾 Danh sách đơn hàng"];
                NSUInteger n=0;
                for(NSDictionary *row in notificationRows){
                    if(![row isKindOfClass:NSDictionary.class])continue;
                    NSString *kind=[row[@"fromServerGroup"] boolValue]?@"Thuộc chùm Server":@"Đơn lẻ độc lập";
                    id fee=row[@"shippingFee"];
                    [detailBody appendFormat:@"\n%lu. %@ · %@\n%@ | COD %@\n📍 Lấy: %@ · %@\n🏁 Giao: %@",(unsigned long)++n,row[@"orderId"]?:@"?",APFKnownCurrency(fee),kind,APFKnownCurrency(row[@"totalCOD"]),row[@"pickupShop"]?:@"Chưa xác định",row[@"pickupAddress"]?:@"Chưa xác định",row[@"dropoffAddress"]?:@"Chưa xác định"];
                }
            }else{
                [detailBody appendString:@"\n🧾 Danh sách đơn hàng"];
                NSUInteger n=0;for(NSDictionary *row in notificationRows)[detailBody appendFormat:@"\n%lu. %@ · %@",(unsigned long)++n,row[@"orderId"]?:@"?",APFKnownCurrency(row[@"shippingFee"])];
            }
            if(!clusterMode)[detailBody appendFormat:@"\n📍 ĐIỂM LẤY ĐẦU TIÊN\n%@\n%@\n🏁 ĐIỂM GIAO CUỐI CÙNG\n%@",pickupShop,pickupAddr,dropoffAddr];
            if(usedServerRouteFallback||usedClusterRouteFallback)[detailBody appendString:@"\n⚠️ Tuyến thiếu dữ liệu; địa chỉ dùng thứ tự dự phòng"];
            systemPreview=[NSString stringWithFormat:@"%@\n🧾 Mã đơn: %@\n📍 Lấy: %@\n🏁 Giao: %@",summary,previewOrderIDs,previewPickupAddress,previewDropoff];
        }
        NSString *identity = groupCode.length ? groupCode : [NSString stringWithFormat:@"%ld", (long)[dos.firstObject[@"delivery_order_id"] integerValue]];
        if (p.soundOnMatch) AudioServicesPlaySystemSound(1057);
        if (p.vibrateOnMatch) AudioServicesPlaySystemSound(kSystemSoundID_Vibrate);
        UIApplicationState appState = UIApplication.sharedApplication.applicationState;
        if (appState == UIApplicationStateActive) {
            if (p.notifyOnMatch) [self showInAppNotificationWithTitle:title body:detailBody detailBody:detailBody];
        } else if (p.systemNotify) {
            [self showSystemNotification:title body:systemPreview detailBody:detailBody
                id:[NSString stringWithFormat:@"m_%@_%@_%ld", modeLabel.lowercaseString, identity, (long)[[NSDate date] timeIntervalSince1970]]];
        }
    } @catch (NSException *exception) {
        [[APFLogManager sharedManager] logWarning:@"NOTIFY.MATCH_BUILD_FAILED" message:(exception.reason ?: @"Không thể tạo thông báo match") source:@"NOTIFY" context:nil];
    }
}

+ (NSUInteger)unknownPickCount {
    NSUInteger count = 0;
    for (NSDictionary *record in [self unknownPickHistory])
        if ([record[@"status"] isEqualToString:@"UNKNOWN"]) count++;
    return count;
}

+ (NSUInteger)unresolvedUnknownPickCount {
    NSUInteger count = 0;
    for (NSDictionary *record in APFLoadUnknownPickLedger())
        if ([record[@"status"] isEqualToString:@"UNKNOWN"]) count++;
    return count;
}

+ (NSArray<NSDictionary *> *)unknownPickResolutionReplayRecords {
    NSMutableArray *visible = [NSMutableArray array];
    for (NSDictionary *record in APFLoadUnknownPickResolutionReplayRecords())
        if ([record isKindOfClass:NSDictionary.class]) [visible addObject:record];
    return [visible copy];
}

+ (void)completeUnknownPickResolutionReplayForRequestIds:(NSArray<NSString *> *)requestIds {
    if (![requestIds isKindOfClass:NSArray.class] || requestIds.count == 0) return;
    NSMutableSet<NSString *> *completed = [NSMutableSet set];
    for (id value in requestIds) {
        if ([value isKindOfClass:NSString.class] && [value length] > 0) [completed addObject:value];
    }
    if (completed.count == 0) return;
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    NSMutableArray<NSDictionary *> *remaining = [NSMutableArray array];
    for (id rawRecord in APFLoadUnknownPickResolutionReplayRecords()) {
        if (![rawRecord isKindOfClass:NSDictionary.class]) { [remaining addObject:rawRecord]; continue; }
        NSDictionary *record = (NSDictionary *)rawRecord;
        NSString *requestId = [record[@"requestId"] isKindOfClass:NSString.class] ? record[@"requestId"] : @"";
        // Keep malformed/unscoped records for inspection; replay is request-scoped.
        if (!requestId.length || ![completed containsObject:requestId]) [remaining addObject:record];
    }
    [defaults setObject:remaining forKey:kAPFUnknownPickResolutionReplayStoreKey];
    [defaults synchronize];
}

+ (NSArray<NSDictionary *> *)unknownPickHistory {
    NSMutableArray<NSDictionary *> *visible = [NSMutableArray array];
    for (NSDictionary *record in APFLoadUnknownPickLedger())
        if (!APFUnknownRecordWasDismissed(record)) [visible addObject:record];
    return [visible copy];
}

+ (void)dismissUnknownPickRecordFromMonitor:(NSDictionary *)record {
    if (![record isKindOfClass:NSDictionary.class]) return;
    NSString *token = APFUnknownDismissalToken(record);
    if (!token.length) return;
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    NSMutableArray<NSString *> *dismissed = [[defaults objectForKey:kAPFDismissedUnknownPickKeysStoreKey] isKindOfClass:NSArray.class]
        ? [[defaults objectForKey:kAPFDismissedUnknownPickKeysStoreKey] mutableCopy] : [NSMutableArray array];
    if (![dismissed containsObject:token]) [dismissed insertObject:token atIndex:0];
    while (dismissed.count > 1000) [dismissed removeLastObject];
    [defaults setObject:dismissed forKey:kAPFDismissedUnknownPickKeysStoreKey];
    [defaults synchronize];

    NSString *requestId = [record[@"requestId"] isKindOfClass:NSString.class] ? record[@"requestId"] : @"";
    NSString *batchId = [record[@"batchId"] isKindOfClass:NSString.class] ? record[@"batchId"] : @"";
    if (batchId.length) [[APFOperationMonitor shared] dismissBatchFromMonitorWithId:batchId];
    APFNotifyUnknownPickLedgerDidChange();
    [[APFLogManager sharedManager] logWithLevel:APFLogLevelWarning code:@"PICK.UNKNOWN.DISMISSED_FROM_MONITOR"
        message:@"Người vận hành đã ẩn hồ sơ UNKNOWN khỏi màn hình giám sát; dữ liệu đối soát, reservation và request ledger vẫn được giữ."
        source:@"PICK" correlationID:(requestId.length ? requestId : (batchId.length ? batchId : nil))
        context:@{@"batch_id": batchId, @"request_id": requestId}];
}

+ (void)dismissUnknownPickRecordsForBatchId:(NSString *)batchId {
    if (![batchId isKindOfClass:NSString.class] || batchId.length == 0) return;
    [[APFOperationMonitor shared] dismissBatchFromMonitorWithId:batchId];
    APFNotifyUnknownPickLedgerDidChange();
    [[APFLogManager sharedManager] logWithLevel:APFLogLevelWarning code:@"PICK.BATCH.DISMISSED_FROM_MONITOR"
        message:@"Batch đã được ẩn khỏi màn hình giám sát; trạng thái thực, request ledger và reservation vẫn tiếp tục được cập nhật."
        source:@"PICK" correlationID:batchId context:@{@"batch_id": batchId}];
}

 + (NSUInteger)dismissAllUnknownRecordsFromMonitor {
    NSArray<NSDictionary *> *records = APFLoadUnknownPickLedger();
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    NSMutableArray<NSString *> *dismissed = [[defaults objectForKey:kAPFDismissedUnknownPickKeysStoreKey] isKindOfClass:NSArray.class]
        ? [[defaults objectForKey:kAPFDismissedUnknownPickKeysStoreKey] mutableCopy] : [NSMutableArray array];
    NSUInteger added = 0;
    for (NSDictionary *record in records) {
        NSString *token = APFUnknownDismissalToken(record);
        if (token.length && ![dismissed containsObject:token]) {
            [dismissed addObject:token];
            added++;
        }
    }
    if (dismissed.count > 2000) [dismissed removeObjectsInRange:NSMakeRange(0, dismissed.count - 2000)];
    [defaults setObject:dismissed forKey:kAPFDismissedUnknownPickKeysStoreKey];
    [defaults synchronize];
    APFNotifyUnknownPickLedgerDidChange();
    return added;
}

+ (NSDictionary<NSString *,NSNumber *> *)clearFinishedUnknownMonitorHistory {
    // The UNKNOWN ledger is also used by reconciliation. Only definitive,
    // non-active history may be physically deleted by the Monitor clear action.
    // A request handed to Foody but not yet resolved must remain reconcilable.
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    NSMutableArray<NSDictionary *> *kept = [NSMutableArray array];
    NSUInteger removed = 0;
    @synchronized (self) {
        for (NSDictionary *record in APFLoadUnknownPickLedger()) {
            NSString *status = [[record[@"status"] description] uppercaseString];
            BOOL awaitingOutcome = [status isEqualToString:@"UNKNOWN"] && APFPickRequestHasHandoffEvidence(record);
            if (awaitingOutcome) [kept addObject:record];
            else removed++;
        }
        if (kept.count) [defaults setObject:kept forKey:kAPFUnknownPickLedgerKey];
        else [defaults removeObjectForKey:kAPFUnknownPickLedgerKey];
        // Remove old hide tokens. We do not replace records with hidden-ID tombstones.
        [defaults removeObjectForKey:kAPFDismissedUnknownPickKeysStoreKey];
        [defaults synchronize];
    }
    APFNotifyUnknownPickLedgerDidChange();
    return @{ @"removed": @(removed), @"retainedActive": @(kept.count) };
}

+ (void)restoreAllDismissedUnknownRecordsFromMonitor {
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    [defaults removeObjectForKey:kAPFDismissedUnknownPickKeysStoreKey];
    [defaults synchronize];
    APFNotifyUnknownPickLedgerDidChange();
}

+ (void)recoverUnknownRecordsFromInterruptedBatches {
    NSArray<NSDictionary *> *recovered = [[APFOperationMonitor shared] markBatchesInterruptedOnLaunch];
    for (NSDictionary *record in recovered) {
                NSInteger orderID = [record[@"orderId"] integerValue];
        if (orderID <= 0) continue;
        [self upsertUnknownPickRecord:@{
            @"orderId": @(orderID), @"orderIds": @[@(orderID)],
            @"requestId": record[@"requestId"] ?: @"", @"batchId": record[@"batchId"] ?: @"",
            @"reservationKey": record[@"reservationKey"] ?: @"", @"mode": record[@"mode"] ?: @"server",
            @"mechanism": record[@"mechanism"] ?: @"Batch", @"source": record[@"source"] ?: @"auto",
            @"info": [NSString stringWithFormat:@"Đơn #%ld · phục hồi sau khởi động lại", (long)orderID],
            @"reason": record[@"reason"] ?: @"Batch còn request chưa xác định khi ứng dụng khởi động lại.",
            @"status": record[@"handoffEvidenceStatus"] ?: @"SUBMITTED",
            @"handoffAt": record[@"handoffAt"] ?: @0, @"submittedAt": record[@"submittedAt"] ?: @0,
            @"handoffAmbiguous": record[@"handoffAmbiguous"] ?: @NO
        }];
    }
    // Recover every PICK mechanism (Single, Batch and MPICK), not only Batch monitor rows.
    NSMutableDictionary *requestLedger = [APFLoadPersistentPickRequestLedger() mutableCopy];
    NSArray *persistedRequests = [requestLedger[@"requests"] isKindOfClass:NSArray.class] ? requestLedger[@"requests"] : @[];
    NSMutableArray<NSDictionary *> *keptRequests = [NSMutableArray array];
    for (NSDictionary *request in persistedRequests) {
        if (![request isKindOfClass:NSDictionary.class]) continue;
        if (APFPickRequestHasHandoffEvidence(request)) [keptRequests addObject:request];
    }
    requestLedger[@"requests"] = keptRequests;
    requestLedger[@"schema"] = @1;
    requestLedger[@"savedAt"] = @((long long)([NSDate date].timeIntervalSince1970 * 1000.0));
    NSData *cleanLedgerData = [NSJSONSerialization dataWithJSONObject:requestLedger options:0 error:nil];
    NSString *cleanLedgerText = cleanLedgerData ? [[NSString alloc] initWithData:cleanLedgerData encoding:NSUTF8StringEncoding] : nil;
    if (cleanLedgerText) {
        [[NSUserDefaults standardUserDefaults] setObject:cleanLedgerText forKey:kAPFPickRequestLedgerStoreKey];
        [[NSUserDefaults standardUserDefaults] synchronize];
    }
    NSUInteger recoveredRequests = 0;
    for (NSDictionary *request in keptRequests) {
        if (![request isKindOfClass:NSDictionary.class]) continue;
        NSMutableArray<NSNumber *> *ids = [NSMutableArray array];
        NSArray *rawIDs = [request[@"reservationOrderIds"] isKindOfClass:NSArray.class] ? request[@"reservationOrderIds"] : @[];
        for (id raw in rawIDs) { NSInteger value = [raw respondsToSelector:@selector(integerValue)] ? [raw integerValue] : 0; if (value > 0 && ![ids containsObject:@(value)]) [ids addObject:@(value)]; }
        NSInteger orderID = [request[@"orderId"] integerValue];
        if (orderID > 0 && ![ids containsObject:@(orderID)]) [ids addObject:@(orderID)];
        if (!ids.count) continue;
        NSString *requestId = [request[@"requestId"] isKindOfClass:NSString.class] ? request[@"requestId"] : @"";
        [self upsertUnknownPickRecord:@{
            @"orderId": (ids.count == 1 ? ids.firstObject : @0), @"orderIds": ids,
            @"requestId": requestId, @"batchId": request[@"batchId"] ?: @"",
            @"reservationKey": request[@"reservationKey"] ?: @"", @"mode": request[@"mode"] ?: @"single",
            @"mechanism": request[@"mechanism"] ?: @"PICK", @"source": request[@"source"] ?: @"auto",
            @"info": [NSString stringWithFormat:@"PICK request %@ · phục hồi sau khởi động lại", requestId.length ? requestId : @"không rõ ID"],
            @"reason": @"Request chưa có kết quả xác định khi app hoặc Frida dừng; giữ reservation và không tự gửi lại.",
            @"status": request[@"status"] ?: @"UNKNOWN", @"handoffAt": request[@"handoffAt"] ?: @0,
            @"submittedAt": request[@"submittedAt"] ?: @0, @"handoffAmbiguous": request[@"handoffAmbiguous"] ?: @NO,
            @"handoffEvidenceStatus": request[@"handoffEvidenceStatus"] ?: @""
        }];
        recoveredRequests++;
    }
    // Recovery is a state restoration, not a new PICK attempt. Do not emit the
    // same UNKNOWN warning every cold launch; real unresolved rows remain visible
    // in the reconciliation monitor and keep their reservations locked.
    (void)recoveredRequests;
}

+ (void)upsertUnknownPickRecord:(NSDictionary *)record {
    if (![record isKindOfClass:NSDictionary.class] ||
        !APFPickRequestHasHandoffEvidence(record)) return;
    NSMutableArray<NSNumber *> *ids = [NSMutableArray array];
    id rawIDs = [record[@"orderIds"] isKindOfClass:NSArray.class] ? record[@"orderIds"] : record[@"reservationOrderIds"];
    if ([rawIDs isKindOfClass:NSArray.class]) for (id raw in rawIDs) {
        NSInteger value = [raw respondsToSelector:@selector(integerValue)] ? [raw integerValue] : 0;
        if (value > 0 && ![ids containsObject:@(value)]) [ids addObject:@(value)];
    }
    NSInteger orderID = [record[@"orderId"] integerValue];
    if (orderID > 0 && ![ids containsObject:@(orderID)]) [ids addObject:@(orderID)];
    if (!ids.count) return;

    // Persist only reconciliation metadata. Never copy an entire network payload,
    // customer address, phone number, or order JSON into the local UNKNOWN ledger.
    NSMutableDictionary *entry = [NSMutableDictionary dictionary];
    entry[@"orderIds"] = ids;
    entry[@"orderId"] = ids.count == 1 ? ids.firstObject : @0;
    entry[@"status"] = @"UNKNOWN";
    entry[@"createdAt"] = record[@"createdAt"] ?: @([NSDate date].timeIntervalSince1970);
    entry[@"updatedAt"] = @([NSDate date].timeIntervalSince1970);
    for (NSString *key in @[@"requestId", @"batchId", @"reservationKey", @"mode", @"mechanism", @"source", @"info", @"reason"]) {
        id value = record[key];
        if ([value isKindOfClass:NSString.class] && [value length] > 0) {
            NSUInteger cap = ([key isEqualToString:@"reason"] || [key isEqualToString:@"info"]) ? 280 : 160;
            entry[key] = [value length] > cap ? [[value substringToIndex:cap - 1] stringByAppendingString:@"…"] : value;
        }
    }
    if ([record[@"handoffAt"] respondsToSelector:@selector(doubleValue)]) entry[@"handoffAt"] = @([record[@"handoffAt"] doubleValue]);
    if ([record[@"submittedAt"] respondsToSelector:@selector(doubleValue)]) entry[@"submittedAt"] = @([record[@"submittedAt"] doubleValue]);
    if ([record[@"handoffAmbiguous"] respondsToSelector:@selector(boolValue)]) entry[@"handoffAmbiguous"] = @([record[@"handoffAmbiguous"] boolValue]);
    if ([record[@"handoffEvidenceStatus"] isKindOfClass:NSString.class]) entry[@"handoffEvidenceStatus"] = record[@"handoffEvidenceStatus"];
    NSMutableArray<NSDictionary *> *ledger = [APFLoadUnknownPickLedger() mutableCopy];
    NSString *requestId = [entry[@"requestId"] isKindOfClass:NSString.class] ? entry[@"requestId"] : @"";
    NSString *batchId = [entry[@"batchId"] isKindOfClass:NSString.class] ? entry[@"batchId"] : @"";
    NSInteger replaceIndex = -1;
    for (NSUInteger i = 0; i < ledger.count; i++) {
        NSDictionary *old = ledger[i];
        NSString *oldRequest = [old[@"requestId"] isKindOfClass:NSString.class] ? old[@"requestId"] : @"";
        NSString *oldBatch = [old[@"batchId"] isKindOfClass:NSString.class] ? old[@"batchId"] : @"";
        BOOL sameRequest = requestId.length && oldRequest.length && [requestId isEqualToString:oldRequest];
        NSArray *oldIDs = [old[@"orderIds"] isKindOfClass:NSArray.class] ? old[@"orderIds"] : @[];
        BOOL sameBatchItem = !requestId.length && batchId.length && [batchId isEqualToString:oldBatch] && [oldIDs isEqualToArray:ids];
        if (sameRequest || sameBatchItem) {
            // A delayed duplicate UNKNOWN event must never resurrect an operator- or
            // response-resolved request. Request IDs are unique for the lifetime of a PICK.
            if (![old[@"status"] isEqualToString:@"UNKNOWN"]) return;
            replaceIndex = (NSInteger)i;
            break;
        }
    }
    if (replaceIndex >= 0) [ledger removeObjectAtIndex:(NSUInteger)replaceIndex];
    [ledger insertObject:entry atIndex:0];
    // Keep every unresolved UNKNOWN, even if the ledger temporarily exceeds 200 entries.
    // Trim only the oldest resolved history records so no active reservation loses its UI path.
    while (ledger.count > 200) {
        NSInteger removable = -1;
        for (NSInteger i = (NSInteger)ledger.count - 1; i >= 0; i--) {
            if (![ledger[(NSUInteger)i][@"status"] isEqualToString:@"UNKNOWN"]) { removable = i; break; }
        }
        if (removable < 0) break;
        [ledger removeObjectAtIndex:(NSUInteger)removable];
    }
    APFSaveUnknownPickLedger(ledger);
}

+ (void)resolveUnknownRecordsForOrderIDs:(NSArray<NSNumber *> *)orderIDs requestId:(NSString *)requestId batchId:(NSString *)batchId {
    NSMutableSet<NSNumber *> *wanted = [NSMutableSet set];
    for (id raw in orderIDs) { NSInteger value = [raw integerValue]; if (value > 0) [wanted addObject:@(value)]; }
    if (!wanted.count) return;
    NSMutableArray<NSDictionary *> *ledger = [APFLoadUnknownPickLedger() mutableCopy];
    BOOL changed = NO;
    for (NSUInteger i = 0; i < ledger.count; i++) {
        NSDictionary *record = ledger[i];
        if (![record[@"status"] isEqualToString:@"UNKNOWN"]) continue;
        NSString *oldRequest = [record[@"requestId"] isKindOfClass:NSString.class] ? record[@"requestId"] : @"";
        NSString *oldBatch = [record[@"batchId"] isKindOfClass:NSString.class] ? record[@"batchId"] : @"";
        if (requestId.length) { if (![requestId isEqualToString:oldRequest]) continue; }
        else if (batchId.length && ![batchId isEqualToString:oldBatch]) continue;
        NSArray *oldIDs = [record[@"orderIds"] isKindOfClass:NSArray.class] ? record[@"orderIds"] : @[];
        BOOL intersects = NO;
        for (id raw in oldIDs) if ([wanted containsObject:@([raw integerValue])]) { intersects = YES; break; }
        if (!intersects) continue;
        NSMutableDictionary *updated = [record mutableCopy];
        updated[@"status"] = @"RESOLVED_BY_RESPONSE";
        updated[@"resolvedAt"] = @([NSDate date].timeIntervalSince1970);
        ledger[i] = updated;
        changed = YES;
    }
    if (changed) APFSaveUnknownPickLedger(ledger);
}

+ (void)resolveUnknownPickRecordsForRequestId:(NSString *)requestId orderIDs:(NSArray<NSNumber *> *)orderIDs status:(NSString *)status batchId:(NSString *)batchId responseDurationMs:(NSNumber *)duration {
    if (![requestId isKindOfClass:NSString.class] || requestId.length == 0) return;
    NSArray *safeIDs = [orderIDs isKindOfClass:NSArray.class] ? orderIDs : @[];
    [self resolveUnknownRecordsForOrderIDs:safeIDs requestId:requestId batchId:batchId ?: @""];
    APFRemovePersistentPickRequestLedger(requestId, batchId ?: @"", safeIDs);
    [[APFOperationMonitor shared] recordLatePickResolutionForRequestId:requestId batchId:batchId ?: @"" orderIDs:safeIDs status:status responseDurationMs:duration];
}

+ (void)syncUnknownRecordsFromBatchSummary:(NSDictionary *)summary {
    if (![summary isKindOfClass:NSDictionary.class]) return;
    NSString *batchId = [summary[@"batchId"] isKindOfClass:NSString.class] ? summary[@"batchId"] : @"";
    NSString *reservationKey = [summary[@"reservationKey"] isKindOfClass:NSString.class] ? summary[@"reservationKey"] : @"";
    NSArray *items = [summary[@"items"] isKindOfClass:NSArray.class] ? summary[@"items"] : @[];
    for (NSDictionary *item in items) {
        if (![item isKindOfClass:NSDictionary.class]) continue;
        // Preflight never created a server request, so it cannot resolve an
        // existing UNKNOWN or protected order.
        if ([summary[@"source"] isEqual:@"websocket_batch"] && [item[@"preflight"] boolValue]) continue;
        NSInteger orderID = [item[@"orderId"] integerValue];
        if (orderID <= 0) continue;
        NSString *status = [[item[@"status"] description] uppercaseString];
        NSString *requestId = [item[@"requestId"] isKindOfClass:NSString.class] ? item[@"requestId"] : @"";
        if ([status isEqualToString:@"UNKNOWN"] && APFPickRequestHasHandoffEvidence(item)) {
            [self upsertUnknownPickRecord:@{
                @"orderId": @(orderID), @"orderIds": @[@(orderID)], @"requestId": requestId,
                @"batchId": batchId, @"reservationKey": reservationKey,
                @"mode": summary[@"mode"] ?: @"", @"mechanism": summary[@"mechanism"] ?: @"Batch",
                @"source": summary[@"source"] ?: @"batch", @"info": [NSString stringWithFormat:@"Đơn #%ld", (long)orderID],
                @"reason": item[@"detail"] ?: @"Batch chưa nhận được response xác định.",
                @"status": status, @"handoffAt": item[@"handoffAt"] ?: @0,
                @"submittedAt": item[@"submittedAt"] ?: @0, @"handoffAmbiguous": item[@"handoffAmbiguous"] ?: @NO
            }];
        } else if ([status isEqualToString:@"SUCCESS"] || [status isEqualToString:@"FAILED"] ||
                   [status isEqualToString:@"NOT_SENT"] || [status isEqualToString:@"CONFIRMED_PICKED"] ||
                   [status isEqualToString:@"CONFIRMED_NOT_PICKED"]) {
            [self resolveUnknownRecordsForOrderIDs:@[@(orderID)] requestId:requestId batchId:batchId];
        }
    }
}

+ (void)showUnknownPickReconciliation {
    [self showUnknownPickReconciliationFromOffset:0];
}

+ (void)showUnknownPickReconciliationFromOffset:(NSUInteger)offset {
    NSMutableArray<NSDictionary *> *pending = [NSMutableArray array];
    // Hidden monitor rows still require reconciliation; hiding must not make a
    // durable UNKNOWN request unreachable from the operator decision flow.
    for (NSDictionary *record in APFLoadUnknownPickLedger())
        if ([record[@"status"] isEqualToString:@"UNKNOWN"])
            [pending addObject:record];
    const NSUInteger pageSize = 8;
    NSUInteger start = MIN(offset, pending.count), end = MIN(start + pageSize, pending.count);
    NSUInteger page = start / pageSize + 1, pages = MAX((NSUInteger)1, (pending.count + pageSize - 1) / pageSize);
    NSString *message = pending.count
        ? [NSString stringWithFormat:@"Có %lu request UNKNOWN cần đối soát · Trang %lu/%lu\nHãy kiểm tra trực tiếp trên app tài xế. Không suy luận trạng thái từ timeout.", (unsigned long)pending.count, (unsigned long)page, (unsigned long)pages]
        : @"Không có đơn UNKNOWN đang chờ đối soát. Lịch sử đã giải quyết vẫn được lưu nội bộ.";
    UIAlertController *list = [UIAlertController alertControllerWithTitle:@"⚠️ Đối soát PICK UNKNOWN" message:message preferredStyle:UIAlertControllerStyleActionSheet];
    for (NSUInteger i = start; i < end; i++) {
        NSDictionary *record = pending[i];
        NSArray *ids = [record[@"orderIds"] isKindOfClass:NSArray.class] ? record[@"orderIds"] : @[];
        NSString *idText = ids.count ? [[ids valueForKey:@"description"] componentsJoinedByString:@","] : @"không rõ ID";
        NSString *mode = [record[@"mode"] isKindOfClass:NSString.class] ? [record[@"mode"] uppercaseString] : @"PICK";
        NSString *mechanism = [record[@"mechanism"] isKindOfClass:NSString.class] ? record[@"mechanism"] : @"";
        NSString *requestId = [record[@"requestId"] isKindOfClass:NSString.class] ? record[@"requestId"] : @"";
        NSString *requestTag = requestId.length > 12
            ? [NSString stringWithFormat:@"…%@", [requestId substringFromIndex:requestId.length - 12]] : requestId;
        NSString *title = requestTag.length
            ? [NSString stringWithFormat:@"%@ · %@ · #%@ · req %@", mode, mechanism, idText, requestTag]
            : [NSString stringWithFormat:@"%@ · %@ · #%@", mode, mechanism, idText];
        if (title.length > 96) title = [[title substringToIndex:93] stringByAppendingString:@"…"];
        [list addAction:[UIAlertAction actionWithTitle:title style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) { [self showUnknownPickDecisionForRecord:record]; }]];
    }
    if (offset > 0) [list addAction:[UIAlertAction actionWithTitle:@"← Trang trước" style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) { [self showUnknownPickReconciliationFromOffset:(offset >= pageSize ? offset - pageSize : 0)]; }]];
    if (end < pending.count) [list addAction:[UIAlertAction actionWithTitle:@"Xem tiếp →" style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) { [self showUnknownPickReconciliationFromOffset:end]; }]];
    [list addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleCancel handler:nil]];
    [self presentSheet:list];
}

+ (void)showUnknownPickDecisionForRecord:(NSDictionary *)record {
    NSArray *ids = [record[@"orderIds"] isKindOfClass:NSArray.class] ? record[@"orderIds"] : @[];
    NSString *idText = ids.count ? [[ids valueForKey:@"description"] componentsJoinedByString:@", "] : @"không có ID";
    NSString *reason = [record[@"reason"] isKindOfClass:NSString.class] ? record[@"reason"] : @"Không nhận được response xác định.";
    NSString *requestId = [record[@"requestId"] isKindOfClass:NSString.class] ? record[@"requestId"] : @"—";
    NSString *batchId = [record[@"batchId"] isKindOfClass:NSString.class] ? record[@"batchId"] : @"—";
    NSString *detail = [NSString stringWithFormat:@"Delivery ID: %@\nRequest: %@\nBatch: %@\n%@\nChỉ quyết định sau khi kiểm tra trực tiếp trên app tài xế. UNKNOWN không tự gửi lại.", idText, requestId, batchId, reason];
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"Chi tiết PICK UNKNOWN" message:detail preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"Đóng · giữ UNKNOWN" style:UIAlertActionStyleCancel handler:nil]];
    [alert addAction:[UIAlertAction actionWithTitle:@"Đã PICK · giữ khóa" style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
        UIAlertController *confirm = [UIAlertController alertControllerWithTitle:@"Xác nhận đã PICK?" message:@"Chỉ xác nhận khi app tài xế thể hiện đơn đã được nhận. Reservation sẽ được giữ để ngăn PICK trùng." preferredStyle:UIAlertControllerStyleAlert];
        [confirm addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
        [confirm addAction:[UIAlertAction actionWithTitle:@"Xác nhận đã PICK" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x) { [self resolveUnknownPickRecord:record resolution:@"confirmed_picked"]; }]];
        [self presentSheet:confirm];
    }]];
    [alert addAction:[UIAlertAction actionWithTitle:@"Chưa PICK · mở khóa" style:UIAlertActionStyleDestructive handler:^(UIAlertAction *a) {
        UIAlertController *confirm = [UIAlertController alertControllerWithTitle:@"Mở khóa delivery ID?" message:@"Chỉ tiếp tục khi đã kiểm tra trực tiếp trên app tài xế và xác nhận các đơn CHƯA được nhận. Mở khóa cho phép PICK lại. Không chọn chỉ vì timeout hoặc không thấy thông báo." preferredStyle:UIAlertControllerStyleAlert];
        [confirm addAction:[UIAlertAction actionWithTitle:@"Hủy · giữ khóa" style:UIAlertActionStyleCancel handler:nil]];
        [confirm addAction:[UIAlertAction actionWithTitle:@"Đã xác minh · mở khóa" style:UIAlertActionStyleDestructive handler:^(UIAlertAction *x) { [self resolveUnknownPickRecord:record resolution:@"confirmed_not_picked"]; }]];
        [self presentSheet:confirm];
    }]];
    [self presentSheet:alert];
}

+ (void)resolveUnknownPickRecord:(NSDictionary *)record resolution:(NSString *)resolution {
    if (![record isKindOfClass:NSDictionary.class]) return;
    BOOL keepReserved = [resolution isEqualToString:@"confirmed_picked"];
    if (!keepReserved && ![resolution isEqualToString:@"confirmed_not_picked"]) return;
    NSMutableArray<NSNumber *> *ids = [NSMutableArray array];
    NSArray *rawIDs = [record[@"orderIds"] isKindOfClass:NSArray.class] ? record[@"orderIds"] : @[];
    for (id raw in rawIDs) { NSInteger value = [raw integerValue]; if (value > 0 && ![ids containsObject:@(value)]) [ids addObject:@(value)]; }
    NSInteger orderID = [record[@"orderId"] integerValue];
    if (orderID > 0 && ![ids containsObject:@(orderID)]) [ids addObject:@(orderID)];
    if (!ids.count) { [self toast:@"Không thể đối soát: thiếu delivery ID hợp lệ. Reservation vẫn được giữ."]; return; }

    if (!keepReserved) {
        NSString *requestIdForCheck = [record[@"requestId"] isKindOfClass:NSString.class] ? record[@"requestId"] : @"";
        NSString *batchIdForCheck = [record[@"batchId"] isKindOfClass:NSString.class] ? record[@"batchId"] : @"";
        for (NSDictionary *other in APFLoadUnknownPickLedger()) {
            if (![other[@"status"] isEqualToString:@"UNKNOWN"]) continue;
            NSString *otherRequest = [other[@"requestId"] isKindOfClass:NSString.class] ? other[@"requestId"] : @"";
            NSString *otherBatch = [other[@"batchId"] isKindOfClass:NSString.class] ? other[@"batchId"] : @"";
            NSArray *otherIDs = [other[@"orderIds"] isKindOfClass:NSArray.class] ? other[@"orderIds"] : @[];
            BOOL sameRecord = [other isEqualToDictionary:record] ||
                (requestIdForCheck.length && [requestIdForCheck isEqualToString:otherRequest]) ||
                (!requestIdForCheck.length && batchIdForCheck.length && [batchIdForCheck isEqualToString:otherBatch] && [otherIDs isEqualToArray:ids]);
            if (sameRecord) continue;
            for (id raw in otherIDs) if ([ids containsObject:@([raw integerValue])]) {
                [self toast:[NSString stringWithFormat:@"Không mở khóa: đơn #%@ còn nằm trong UNKNOWN khác chưa đối soát.", raw]];
                return;
            }
        }
    }
    NSString *reservationKey = [record[@"reservationKey"] isKindOfClass:NSString.class] ? record[@"reservationKey"] : @"";
    NSString *requestId = [record[@"requestId"] isKindOfClass:NSString.class] ? record[@"requestId"] : @"";
    NSString *batchId = [record[@"batchId"] isKindOfClass:NSString.class] ? record[@"batchId"] : @"";
    APFUpdatePersistentPickReservations(ids, reservationKey, keepReserved);
    // Replay decision across the host/target defaults domains after attach.
    APFStoreUnknownPickResolutionReplayRecord(@{@"requestId":requestId,@"orderIds":ids,@"resolution":resolution,@"batchId":batchId ?: @"",@"reservationKey":reservationKey ?: @""});
    // Keep native ledger removal durable while detached.
    APFRemovePersistentPickRequestLedger(requestId, batchId, ids);
    [[APFOperationMonitor shared] resolveUnknownOrderIDs:ids requestId:requestId batchId:batchId resolution:resolution];
    [[FridaController shared] reconcileUnknownOrderIDs:ids reservationKey:reservationKey resolution:resolution requestId:requestId batchId:batchId];

    NSMutableArray<NSDictionary *> *ledger = [APFLoadUnknownPickLedger() mutableCopy];
    for (NSUInteger i = 0; i < ledger.count; i++) {
        NSDictionary *item = ledger[i];
        NSString *itemRequest = [item[@"requestId"] isKindOfClass:NSString.class] ? item[@"requestId"] : @"";
        NSString *itemBatch = [item[@"batchId"] isKindOfClass:NSString.class] ? item[@"batchId"] : @"";
        if (requestId.length ? ![requestId isEqualToString:itemRequest] : (batchId.length && ![batchId isEqualToString:itemBatch])) continue;
        NSMutableDictionary *updated = [item mutableCopy];
        updated[@"status"] = keepReserved ? @"CONFIRMED_PICKED" : @"CONFIRMED_NOT_PICKED";
        updated[@"resolvedAt"] = @([NSDate date].timeIntervalSince1970);
        ledger[i] = updated;
    }
    APFSaveUnknownPickLedger(ledger);
    [[APFLogManager sharedManager] logWithLevel:(keepReserved ? APFLogLevelSuccess : APFLogLevelWarning)
        code:@"PICK.UNKNOWN.RECONCILED"
        message:(keepReserved ? @"Đối soát thủ công xác nhận đã PICK; giữ reservation." : @"Đối soát thủ công xác nhận chưa PICK; mở reservation theo xác nhận của người vận hành.")
        source:@"PICK"
        correlationID:(requestId.length ? requestId : (batchId.length ? batchId : nil))
        context:@{@"order_ids":ids, @"request_id":requestId, @"batch_id":batchId, @"resolution":resolution}];
    [self toast:(keepReserved ? @"Đã xác nhận PICK. Reservation tiếp tục được giữ." : @"Đã xác nhận chưa PICK. Reservation đã được mở khóa.")];
}

+ (void)showWebSocketPickRejected:(NSInteger)orderCount reason:(NSString *)reason {
    NSInteger total = MAX(0, orderCount);
    NSString *title = @"❌ WebSocket · PICK THẤT BẠI";
    NSString *body = [NSString stringWithFormat:@"PICK được 0/%ld đơn", (long)total];
    if (reason.length) body = [body stringByAppendingFormat:@"\n%@", reason];
    [[APFLogManager sharedManager] logWithLevel:APFLogLevelWarning
        code:@"PICK.BATCH.NOTIFICATION" message:body source:@"NOTIFY" correlationID:nil
        context:@{@"mode":@"WEBSOCKET", @"total":@(total), @"picked":@0, @"reason":reason ?: @""}];
    AudioServicesPlaySystemSound(1053);
    if ([APFPrefs shared].vibrateOnMatch) AudioServicesPlaySystemSound(kSystemSoundID_Vibrate);
    if (UIApplication.sharedApplication.applicationState == UIApplicationStateActive) {
        [self showInAppNotificationWithTitle:title body:body detailBody:body];
    } else {
        [self showSystemNotification:title body:body detailBody:body id:[NSString stringWithFormat:@"ws_rejected_%@", NSUUID.UUID.UUIDString]];
    }
}

+ (NSString *)webSocketPickSummaryText:(NSDictionary *)summary detailed:(BOOL)detailed {
    NSInteger success = [summary[@"successCount"] integerValue];
    NSInteger failed = [summary[@"failureCount"] integerValue];
    NSInteger unknown = [summary[@"unknownCount"] integerValue];
    NSInteger notSent = [summary[@"notSentCount"] integerValue];
    NSInteger pending = [summary[@"pendingResponseCount"] integerValue];
    NSInteger confirmedPicked = [summary[@"confirmedPickedCount"] integerValue];
    NSInteger confirmedNotPicked = [summary[@"confirmedNotPickedCount"] integerValue];
    NSInteger total = [summary[@"totalCount"] integerValue];
    if (total <= 0) total = success + failed + unknown + notSent + pending + confirmedPicked + confirmedNotPicked;
    NSInteger picked = success + confirmedPicked;
    NSMutableArray<NSString *> *lines = [NSMutableArray arrayWithObject:[NSString stringWithFormat:@"PICK được %ld/%ld đơn", (long)picked, (long)total]];
    NSMutableOrderedSet<NSString *> *errorCodes = [NSMutableOrderedSet orderedSet];
    NSMutableArray<NSString *> *errorDetails = [NSMutableArray array];
    NSMutableArray<NSString *> *successDetails = [NSMutableArray array];
    NSArray *responses = [summary[@"responseDetails"] isKindOfClass:NSArray.class] ? summary[@"responseDetails"] : @[];
    for (id raw in responses) {
        if (![raw isKindOfClass:NSDictionary.class]) continue;
        NSDictionary *entry = raw;
        BOOL successResponse = [entry[@"outcome"] isEqual:@"SUCCESS"];
        if (!successResponse && ![entry[@"outcome"] isEqual:@"FAILED"]) continue;
        id rawCode = entry[@"code"];
        NSString *code = [rawCode isKindOfClass:NSNumber.class] ? [rawCode stringValue] :
            ([rawCode isKindOfClass:NSString.class] ? rawCode : nil);
        if (!successResponse && code.length) [errorCodes addObject:code];
        NSString *message = [entry[@"msg"] isKindOfClass:NSString.class] ? entry[@"msg"] : @"Không rõ lý do";
        NSInteger orderId = [entry[@"orderId"] integerValue];
        NSString *prefix = orderId > 0 ? [NSString stringWithFormat:@"Đơn #%ld", (long)orderId] : @"Phản hồi chưa có ID riêng";
        NSMutableArray<NSString *> *target = successResponse ? successDetails : errorDetails;
        [target addObject:[NSString stringWithFormat:@"%@ · %@ · Code server: %@ · %@", prefix, successResponse ? @"Thành công" : @"Thất bại", code.length ? code : @"không xác định", message]];
    }
    if (errorCodes.count) [lines addObject:[NSString stringWithFormat:@"Code lỗi server: %@", [errorCodes.array componentsJoinedByString:@", "]]];
    else if (failed > 0) [lines addObject:@"Code lỗi server: không xác định"];
    if (unknown > 0) [lines addObject:[NSString stringWithFormat:@"Chưa xác minh: %ld · chưa có code xác định", (long)unknown]];
    if (notSent > 0) [lines addObject:[NSString stringWithFormat:@"Chưa gửi: %ld · không có code server", (long)notSent]];
    NSArray *items = [summary[@"items"] isKindOfClass:NSArray.class] ? summary[@"items"] : @[];
    NSMutableOrderedSet<NSString *> *localCodes = [NSMutableOrderedSet orderedSet];
    for (id raw in items) {
        if (![raw isKindOfClass:NSDictionary.class]) continue;
        NSDictionary *item = raw;
        NSString *code = [item[@"errorCode"] isKindOfClass:NSString.class] ? item[@"errorCode"] : nil;
        if ([item[@"preflight"] boolValue] && code.length) [localCodes addObject:code];
    }
    if (localCodes.count) [lines addObject:[NSString stringWithFormat:@"Code nội bộ: %@", [localCodes.array componentsJoinedByString:@", "]]];
    if (detailed) {
        [lines addObjectsFromArray:successDetails];
        [lines addObjectsFromArray:errorDetails];
        for (id raw in items) {
            if (![raw isKindOfClass:NSDictionary.class]) continue;
            NSDictionary *item = raw;
            NSString *status = item[@"status"];
            if (![status isEqual:@"UNKNOWN"] && ![status isEqual:@"NOT_SENT"]) continue;
            NSString *detail = [item[@"detail"] isKindOfClass:NSString.class] ? item[@"detail"] : @"";
            [lines addObject:[NSString stringWithFormat:@"Đơn #%ld · %@ · %@", (long)[item[@"orderId"] integerValue], status, detail]];
        }
    } else if (errorDetails.count) {
        // One exact server error in the compact view; tapping opens all recorded responses.
        [lines addObject:errorDetails.firstObject];
    }
    return [lines componentsJoinedByString:@"\n"];
}

+ (void)showBatchPickSummary:(NSDictionary *)summary {
    if (![summary isKindOfClass:NSDictionary.class]) return;
    [self syncUnknownRecordsFromBatchSummary:summary];
    APFPrefs *prefs = [APFPrefs shared];
    NSInteger total = [summary[@"totalCount"] integerValue];
    NSInteger success = [summary[@"successCount"] integerValue];
    NSInteger failed = [summary[@"failureCount"] integerValue];
    NSInteger unknown = [summary[@"unknownCount"] integerValue];
    NSInteger notSent = [summary[@"notSentCount"] integerValue];
    NSInteger pending = [summary[@"pendingResponseCount"] integerValue];
    NSInteger confirmedPicked = [summary[@"confirmedPickedCount"] integerValue];
    NSInteger confirmedNotPicked = [summary[@"confirmedNotPickedCount"] integerValue];
    BOOL allSuccess = total > 0 && pending == 0 && success + confirmedPicked == total && failed == 0 && unknown == 0 && notSent == 0 && confirmedNotPicked == 0;
    BOOL hasManualReconciliation = confirmedPicked > 0 || confirmedNotPicked > 0;
    BOOL forceNotify = [summary[@"forceNotify"] boolValue];
    NSString *assignmentId = [summary[@"assignmentId"] isKindOfClass:NSString.class] ? summary[@"assignmentId"] : @"";
    BOOL webSocketPick = [summary[@"source"] isEqual:@"websocket_batch"];
    if (webSocketPick) {
        if (total <= 0) total = success + failed + unknown + notSent + confirmedPicked + confirmedNotPicked;
        NSInteger picked = success + confirmedPicked;
        NSString *resultLabel = allSuccess ? @"PICK THÀNH CÔNG" :
            (unknown > 0 ? @"CHƯA XÁC MINH" :
             (pending > 0 ? @"ĐANG CHỜ" :
              (hasManualReconciliation ? @"ĐÃ ĐỐI SOÁT" :
               (success > 0 ? @"NHẬN MỘT PHẦN" : @"PICK THẤT BẠI"))));
        NSString *icon = allSuccess ? @"✅" : (pending > 0 && unknown == 0 ? @"⏳" : (unknown > 0 || success > 0 ? @"⚠️" : @"❌"));
        NSString *title = [NSString stringWithFormat:@"%@ WebSocket · %@", icon, resultLabel];
        NSString *body = [self webSocketPickSummaryText:summary detailed:NO];
        NSString *detailBody = [self webSocketPickSummaryText:summary detailed:YES];
        [[APFLogManager sharedManager] logWithLevel:(picked > 0 ? APFLogLevelSuccess : APFLogLevelWarning)
            code:@"PICK.BATCH.NOTIFICATION" message:body source:@"NOTIFY"
            correlationID:[summary[@"batchId"] isKindOfClass:NSString.class] ? summary[@"batchId"] : nil
            context:@{@"mode":@"WEBSOCKET", @"total":@(total), @"picked":@(picked),
                      @"response_details":summary[@"responseDetails"] ?: @[], @"notification_text":detailBody}];
        if (picked > 0) {
            if (prefs.soundOnMatch) AudioServicesPlaySystemSound(1007);
        } else {
            AudioServicesPlaySystemSound(1053);
        }
        if (prefs.vibrateOnMatch) AudioServicesPlaySystemSound(kSystemSoundID_Vibrate);
        UIApplicationState appState = UIApplication.sharedApplication.applicationState;
        if (appState == UIApplicationStateActive) {
            [self showInAppNotificationWithTitle:title body:body detailBody:detailBody];
        } else {
            [self showSystemNotification:title body:body detailBody:detailBody id:[NSString stringWithFormat:@"batch_%@", summary[@"batchId"] ?: NSUUID.UUID.UUIDString]];
        }
        return;
    }

    NSString *modeLabel = assignmentId.length?@"ASSIGNMENT":APFNotificationMode([summary[@"mode"] isKindOfClass:NSString.class] ? summary[@"mode"] : nil, summary[@"source"]);
    NSString *mechanism = APFNotificationMechanism(modeLabel, [summary[@"mechanism"] isKindOfClass:NSString.class] ? summary[@"mechanism"] : nil);
    NSString *resultLabel = allSuccess ? @"PICK THÀNH CÔNG" :
        (unknown > 0 ? @"CÓ ĐƠN CHƯA XÁC MINH" :
         (pending > 0 ? (success > 0 || failed > 0 ? @"ĐANG XỬ LÝ MỘT PHẦN" : @"ĐANG CHỜ PHẢN HỒI") :
          (hasManualReconciliation ? @"ĐÃ ĐỐI SOÁT" :
           (success > 0 ? @"NHẬN MỘT PHẦN" : @"PICK THẤT BẠI"))));
    NSString *icon = allSuccess ? @"✅" : (pending > 0 && unknown == 0 ? @"⏳" : (unknown > 0 || success > 0 ? @"⚠️" : @"❌"));
    NSString *title = [NSString stringWithFormat:@"%@ %@ · %@", icon, modeLabel, resultLabel];

    NSMutableOrderedSet<NSString *> *serverFailureReasons = [NSMutableOrderedSet orderedSet];
    NSMutableOrderedSet<NSString *> *serverSuccessReasons = [NSMutableOrderedSet orderedSet];
    NSMutableOrderedSet<NSString *> *serverFailureCodes = [NSMutableOrderedSet orderedSet];
    NSMutableOrderedSet<NSString *> *serverSuccessCodes = [NSMutableOrderedSet orderedSet];
    NSArray *responseDetails = [summary[@"responseDetails"] isKindOfClass:NSArray.class] ? summary[@"responseDetails"] : @[];
    for (id raw in responseDetails) {
        if (![raw isKindOfClass:NSDictionary.class]) continue;
        NSDictionary *entry = raw;
        BOOL isFailure = [entry[@"outcome"] isEqualToString:@"FAILED"];
        NSString *msg = [entry[@"msg"] isKindOfClass:NSString.class] ? entry[@"msg"] : @"";
        NSNumber *code = [entry[@"code"] respondsToSelector:@selector(integerValue)] ? entry[@"code"] : nil;
        if (msg.length == 0) msg = isFailure ? @"Không rõ lý do" : @"success";
        if (msg.length > 100) msg = [[msg substringToIndex:97] stringByAppendingString:@"…"];
        NSMutableOrderedSet<NSString *> *target = isFailure ? serverFailureReasons : serverSuccessReasons;
        if (target.count < 2) [target addObject:msg];
        if (code) {
            NSMutableOrderedSet<NSString *> *codes = isFailure ? serverFailureCodes : serverSuccessCodes;
            [codes addObject:code.stringValue];
        }
    }

    NSString *reason = nil;
    if (serverFailureReasons.count > 0) {
        reason = [NSString stringWithFormat:@"Server: %@", [[serverFailureReasons array] componentsJoinedByString:@"; "]];
    } else {
        NSArray *failureReasons = [summary[@"failureReasons"] isKindOfClass:NSArray.class] ? summary[@"failureReasons"] : @[];
        NSMutableOrderedSet<NSString *> *localReasons = [NSMutableOrderedSet orderedSet];
        for (id rawReason in failureReasons) {
            if (![rawReason isKindOfClass:NSString.class] || [rawReason length] == 0) continue;
            NSString *line = rawReason;
            if (line.length > 120) line = [[line substringToIndex:117] stringByAppendingString:@"…"];
            [localReasons addObject:line];
            if (localReasons.count >= 2) break;
        }
        if (localReasons.count > 0) reason = [[localReasons array] componentsJoinedByString:@"; "];
        else if (serverSuccessReasons.count > 0) reason = [NSString stringWithFormat:@"Server: %@", [[serverSuccessReasons array] componentsJoinedByString:@"; "]];
    }
    if (!reason && unknown > 0) {
        reason = @"Có response chưa đủ thông tin; cần đối chiếu trên app tài xế.";
    } else if (!reason && pending > 0) {
        reason = @"Một số request vẫn đang chờ response; ứng dụng tiếp tục theo dõi từng delivery ID.";
    } else if (!reason && notSent > 0) {
        reason = @"Một số request chưa được chuyển tới networking.";
    } else if (!reason && failed > 0) {
        reason = @"Server từ chối một hoặc nhiều request Pick.";
    } else if (!reason) {
        reason = @"Server xác nhận code 0 cho toàn bộ request.";
    }
    NSArray<NSNumber *> *sentIDs = APFNotificationSentBatchIDs(summary);
    NSString *batchOrderLine = APFNotificationOrderLine(sentIDs, NO, @"Chưa có đơn nào được gửi");
    NSMutableOrderedSet<NSString *> *allResponseCodes=[NSMutableOrderedSet orderedSetWithArray:serverSuccessCodes.array];
    [allResponseCodes addObjectsFromArray:serverFailureCodes.array];
    NSArray<NSString *> *responseCodes=allResponseCodes.array;
    NSArray *resultRows=[summary[@"items"] isKindOfClass:NSArray.class]?summary[@"items"]:@[];
    NSString *originalLine=APFOriginalFeeLine(APFOriginalFeeContext(resultRows));
    NSDictionary *formatted=APFNotificationFormatBatch(summary,modeLabel,mechanism,reason,responseCodes,originalLine,batchOrderLine);
    NSString *body=APFCompactNotificationText(formatted[@"detail"]);

    NSMutableArray *itemResults = [NSMutableArray array];
    NSArray *items = [summary[@"items"] isKindOfClass:NSArray.class] ? summary[@"items"] : @[];
    for (NSDictionary *item in items) {
        if (![item isKindOfClass:NSDictionary.class]) continue;
        [itemResults addObject:@{@"order_id": item[@"orderId"] ?: @0,
                                 @"status": item[@"status"] ?: @"UNKNOWN",
                                 @"detail": item[@"detail"] ?: @""}];
    }
    [[APFLogManager sharedManager] logWithLevel:(allSuccess ? APFLogLevelSuccess : APFLogLevelWarning)
        code:@"PICK.BATCH.NOTIFICATION" message:@"Đã tạo thông báo tổng kết batch PICK" source:@"NOTIFY"
        correlationID:[summary[@"batchId"] isKindOfClass:NSString.class] ? summary[@"batchId"] : nil
        context:@{@"mode":modeLabel, @"mechanism":mechanism, @"total":@(total), @"success":@(success), @"failed":@(failed), @"unknown":@(unknown),
                  @"not_sent":@(notSent), @"confirmed_picked":@(confirmedPicked), @"confirmed_not_picked":@(confirmedNotPicked),
                  @"assignment_id":assignmentId ?: @"",
                  @"force_notify":@(forceNotify), @"request_delivery_order_ids":sentIDs,
                  @"response_details":responseDetails ?: @[], @"items":itemResults, @"notification_text":body ?: @""}];

    if (assignmentId.length) {
        NSString *status = allSuccess ? @"PICKED" : (pending > 0 ? @"PICKING" : (unknown > 0 || notSent > 0 ? @"UNKNOWN" : (success + confirmedPicked > 0 ? @"PARTIAL" : @"FAILED")));
        [self updateAssignmentHistory:assignmentId status:status detail:body];
    }
    if (allSuccess) {
        if (prefs.soundOnMatch) AudioServicesPlaySystemSound(1007);
    } else {
        AudioServicesPlaySystemSound(1053);
    }
    if (prefs.vibrateOnMatch) AudioServicesPlaySystemSound(kSystemSoundID_Vibrate);
    UIApplicationState appState = UIApplication.sharedApplication.applicationState;
    if (appState == UIApplicationStateActive) {
        if (forceNotify || prefs.notifyOnSuccess || prefs.notifyOnMatch)
            [self showInAppNotificationWithTitle:title body:body detailBody:body];
    } else if (forceNotify || prefs.systemNotify) {
        NSString *preview=APFCompactNotificationText(formatted[@"preview"]);
        [self showSystemNotification:title body:preview detailBody:body id:[NSString stringWithFormat:@"batch_%@", summary[@"batchId"] ?: NSUUID.UUID.UUIDString]];
    }
}

+ (void)showPickResult:(NSDictionary *)result success:(BOOL)success {
    if (![result isKindOfClass:NSDictionary.class]) return;
    NSMutableArray<NSNumber *> *resolvedIDs = [NSMutableArray array];
    NSArray *extraIDs = [result[@"reservationOrderIds"] isKindOfClass:NSArray.class] ? result[@"reservationOrderIds"] : @[];
    for (id raw in extraIDs) { NSInteger value = [raw integerValue]; if (value > 0 && ![resolvedIDs containsObject:@(value)]) [resolvedIDs addObject:@(value)]; }
    NSInteger primaryID = [result[@"orderId"] integerValue];
    if (primaryID > 0 && ![resolvedIDs containsObject:@(primaryID)]) [resolvedIDs addObject:@(primaryID)];
    [self resolveUnknownRecordsForOrderIDs:resolvedIDs
        requestId:([result[@"requestId"] isKindOfClass:NSString.class] ? result[@"requestId"] : @"")
        batchId:([result[@"batchId"] isKindOfClass:NSString.class] ? result[@"batchId"] : @"")];
    BOOL forceNotify = [result[@"forceNotify"] boolValue];
    BOOL webSocketPick = [result[@"source"] isEqual:@"websocket_batch"];
    NSString *info = [result[@"info"] isKindOfClass:NSString.class] ? result[@"info"] : @"Đơn hàng";
    NSString *message = [result[@"responseMessage"] isKindOfClass:NSString.class] ? result[@"responseMessage"] :
        ([result[@"reason"] isKindOfClass:NSString.class] ? result[@"reason"] : (success ? @"success" : @"Không rõ lý do"));
    NSNumber *code = [result[@"responseCode"] respondsToSelector:@selector(integerValue)] ? result[@"responseCode"] : nil;
    NSString *modeLabel = ([result[@"assignmentId"] isKindOfClass:NSString.class]&&[result[@"assignmentId"] length])?@"ASSIGNMENT":APFNotificationMode([result[@"mode"] isKindOfClass:NSString.class] ? result[@"mode"] : nil, result[@"source"]);
    NSString *mechanism = APFNotificationMechanism(modeLabel, [result[@"mechanism"] isKindOfClass:NSString.class] ? result[@"mechanism"] : nil);
    NSString *title = success ? [NSString stringWithFormat:@"✅ %@ · PICK THÀNH CÔNG", modeLabel] : [NSString stringWithFormat:@"❌ %@ · PICK THẤT BẠI", modeLabel];
    NSString *reasonPrefix = code ? @"Server: " : @"Lý do: ";
    NSArray<NSNumber *> *requestIDs = APFNotificationRequestOrderIDs(result);
    NSString *displayInfo = APFNotificationOrderLine(requestIDs, [mechanism isEqualToString:@"MPICK"], info);
    NSString *assignmentId = [result[@"assignmentId"] isKindOfClass:NSString.class] ? result[@"assignmentId"] : @"";
    NSString *reasonLine=APFNFCleanReason([reasonPrefix stringByAppendingString:message]);
    NSMutableString *bodyText = [NSMutableString stringWithFormat:@"%@\nCách gửi: %@",displayInfo,mechanism];
    if(reasonLine.length&&[message caseInsensitiveCompare:@"rejected"]!=NSOrderedSame)[bodyText appendFormat:@"\n%@",reasonLine];
    NSInteger price = [result[@"price"] integerValue];
    NSDictionary *mpickFees=APFNFDictionary(result[@"notificationFees"]);
    if([modeLabel isEqual:@"SERVER"]&&[mechanism isEqual:@"MPICK"]&&mpickFees.count){
        [bodyText appendFormat:@"\n💰 Tiền công ban đầu: %@\n💰 Tiền công riêng: %@",APFKnownCurrency(mpickFees[@"original"]),APFKnownCurrency(mpickFees[@"shipping"])];
    }else if (price > 0) [bodyText appendFormat:@"\nGiá trị yêu cầu: %@", APFNotificationCurrency(price)];
    NSDictionary *resultMember=APFNFDictionary(result[@"memberDetails"]);
    if([modeLabel isEqual:@"SINGLE"]&&resultMember.count){
        id fee=resultMember[@"shippingFee"];
        BOOL memberShape=(fee!=nil)||(resultMember[@"orderId"]!=nil);
        if(memberShape)[bodyText appendFormat:@"\n💰 Tiền công: %@",APFNFNumber(fee)?APFNFMoney(fee):@"Thiếu dữ liệu phí"];
    }
    if([modeLabel isEqual:@"ASSIGNMENT"]&&resultMember.count&&resultMember[@"orderId"]==nil&&resultMember[@"shippingFee"]==nil&&requestIDs.count){
        long long feeSum=0,codSum=0;BOOL feeKnown=YES,codKnown=YES;
        NSMutableArray<NSString *> *memberLines=[NSMutableArray array];
        for(NSNumber *oid in requestIDs){
            NSDictionary *member=APFNFDictionary(resultMember[[oid stringValue]]);
            id fee=member[@"shippingFee"];
            id cod=APFNFNumber(member[@"displayCOD"])?member[@"displayCOD"]:member[@"totalCOD"];
            if(APFNFNumber(fee))feeSum+=[fee longLongValue];else feeKnown=NO;
            if(APFNFNumber(cod))codSum+=[cod longLongValue];else codKnown=NO;
            [memberLines addObject:[NSString stringWithFormat:@"#%@ · %@ · COD %@",oid,APFNFNumber(fee)?APFNFMoney(fee):@"Thiếu dữ liệu phí",APFNFMoney(cod)]];
        }
        [bodyText appendFormat:@"\n💰 Tiền công: %@",feeKnown?APFNFMoney(@(feeSum)):@"Thiếu dữ liệu phí"];
        [bodyText appendFormat:@"\n💵 Tổng COD: %@",codKnown?APFNFMoney(@(codSum)):@"Chưa xác định"];
        if(requestIDs.count>1)[bodyText appendFormat:@"\n%@",[memberLines componentsJoinedByString:@"\n"]];
    }
    [bodyText appendFormat:@"\n🧭 Hướng: %@",APFDirectionNotificationText(result[@"direction"])];
    if (code) [bodyText appendFormat:@"\nResponse code: %@", code];
    NSString *deliverySource = [result[@"deliveryIdSource"] isKindOfClass:NSString.class] ? result[@"deliveryIdSource"] : @"";
    if ([mechanism isEqualToString:@"MPICK"]) {
        NSString *serverCode = [result[@"serverGroupCode"] isKindOfClass:NSString.class] ? result[@"serverGroupCode"] : @"";
        NSNumber *groupId = [result[@"serverGroupId"] isKindOfClass:NSNumber.class] ? result[@"serverGroupId"] : nil;
        if (serverCode.length) [bodyText appendFormat:@"\nGroup code (response): %@", serverCode];
        if (groupId.longLongValue > 0) [bodyText appendFormat:@"\nGroup ID (response): %@", groupId];
    }
    NSString *body = bodyText;
    if (assignmentId.length) [self updateAssignmentHistory:assignmentId status:(success ? @"PICKED" : @"FAILED") detail:body];
    [[APFLogManager sharedManager] logWithLevel:(success ? APFLogLevelSuccess : APFLogLevelError)
        code:(success ? @"NOTIFY.PICK_SUCCESS.FORCED" : @"NOTIFY.PICK_FAILED.FORCED")
        message:body source:@"NOTIFY"
        correlationID:(assignmentId.length ? assignmentId : nil)
        context:@{@"mode":modeLabel, @"mechanism":mechanism, @"order_id":result[@"orderId"] ?: @0,
                  @"assignment_id":assignmentId ?: @"", @"response_code":code ?: @"", @"force_notify":@(forceNotify),
                  @"delivery_id_source":deliverySource ?: @"", @"request_delivery_order_ids":resolvedIDs,
                  @"server_group_code":result[@"serverGroupCode"] ?: @"", @"server_group_id":result[@"serverGroupId"] ?: @0}];
    APFPrefs *notificationPrefs = [APFPrefs shared];
    UIApplicationState appState = UIApplication.sharedApplication.applicationState;
    if (appState == UIApplicationStateActive) {
        if (!webSocketPick && (forceNotify || notificationPrefs.notifyOnSuccess || notificationPrefs.notifyOnMatch))
            [self showInAppNotificationWithTitle:title body:body detailBody:body];
    } else if (forceNotify || notificationPrefs.systemNotify) {
        if (!webSocketPick)
            [self showSystemNotification:title body:body id:[NSString stringWithFormat:@"assignment_pick_%@", NSUUID.UUID.UUIDString]];
    }
    if (!webSocketPick) {
        if (success && [APFPrefs shared].soundOnMatch) AudioServicesPlaySystemSound(1007);
        if (!success) AudioServicesPlaySystemSound(1053);
        if ([APFPrefs shared].vibrateOnMatch) AudioServicesPlaySystemSound(kSystemSoundID_Vibrate);
    }
}

+ (void)notifyPickUnknown:(NSDictionary *)result {
    if (![result isKindOfClass:NSDictionary.class] || !APFPickRequestHasHandoffEvidence(result)) return;
    // Preserve the recovered UNKNOWN record and reservation, but never replay a
    // user-facing alert for a request restored after Spawn/Attach or Frida restart.
    [self upsertUnknownPickRecord:result];
    if ([result[@"restored"] boolValue]) {
        // Recovery only refreshes the local reconciliation row. It is not a new
        // PICK action and must never emit a notification or a repeated UNKNOWN log.
        return;
    }
    APFPrefs *prefs = [APFPrefs shared];
    BOOL forceNotify = [result[@"forceNotify"] boolValue];
    NSString *modeLabel = ([result[@"assignmentId"] isKindOfClass:NSString.class]&&[result[@"assignmentId"] length])?@"ASSIGNMENT":APFNotificationMode([result[@"mode"] isKindOfClass:NSString.class] ? result[@"mode"] : nil, result[@"source"]);
    NSString *mechanism = APFNotificationMechanism(modeLabel, [result[@"mechanism"] isKindOfClass:NSString.class] ? result[@"mechanism"] : nil);
    NSString *info = [result[@"info"] isKindOfClass:NSString.class] ? result[@"info"] : @"Đơn hàng";
    NSString *reason = [result[@"reason"] isKindOfClass:NSString.class] ? result[@"reason"] : @"Chưa nhận được phản hồi xác định từ Foody.";
    id orderId = result[@"orderId"] ?: @0;
    NSString *title = [NSString stringWithFormat:@"⚠️ %@ · CHƯA XÁC MINH", modeLabel];
    NSArray<NSNumber *> *requestIDs = APFNotificationRequestOrderIDs(result);
    NSString *displayInfo = APFNotificationOrderLine(requestIDs, [mechanism isEqualToString:@"MPICK"], info);
    NSString *assignmentId = [result[@"assignmentId"] isKindOfClass:NSString.class] ? result[@"assignmentId"] : nil;
    NSString *bodyFormat = assignmentId.length
        ? @"%@\nCách gửi: %@\n%@\nKhông tự gửi lại; hãy đối chiếu trạng thái trên Foody."
        : @"%@\nCách gửi: %@\n%@\nKhông tự gửi lại; hãy đối chiếu trạng thái trên Foody.";
    NSString *body = [NSString stringWithFormat:bodyFormat, displayInfo, mechanism, reason];
    [[APFLogManager sharedManager] logWithLevel:APFLogLevelWarning
        code:@"NOTIFY.PICK_UNKNOWN" message:body source:@"NOTIFY"
        correlationID:(assignmentId.length ? assignmentId : nil)
        context:@{@"mode":modeLabel, @"mechanism":mechanism, @"order_id":orderId ?: @0,
                  @"assignment_id":(assignmentId ?: @"")}];
    if (prefs.vibrateOnMatch) AudioServicesPlaySystemSound(kSystemSoundID_Vibrate);
    UIApplicationState appState = UIApplication.sharedApplication.applicationState;
    if (appState == UIApplicationStateActive) {
        if (forceNotify || prefs.notifyOnMatch) [self showInAppNotificationWithTitle:title body:body detailBody:body];
    } else if (forceNotify || prefs.systemNotify) {
        [self showSystemNotification:title body:body
            id:[NSString stringWithFormat:@"unknown_%@_%@", modeLabel.lowercaseString, NSUUID.UUID.UUIDString]];
    }
}

+ (void)notifySuccessDetail:(NSString *)orderInfo price:(NSInteger)price {
    [[APFLogManager sharedManager] logSuccess:@"NOTIFY.PICK_SUCCESS.REQUESTED" message:@"Đã yêu cầu thông báo PICK thành công" source:@"NOTIFY" context:nil];
    APFPrefs *p = [APFPrefs shared];
    dispatch_async(dispatch_get_main_queue(), ^{
        if (p.soundOnMatch) AudioServicesPlaySystemSound(1007);
        if (p.vibrateOnMatch) AudioServicesPlaySystemSound(kSystemSoundID_Vibrate);
        NSString *title = @"✅ PICK THÀNH CÔNG";
        NSString *body = price > 0 ? [NSString stringWithFormat:@"%@\n💰 Tổng nhận: %@",
            orderInfo, fmtPrice(price)] : orderInfo;
        UIApplicationState state = [UIApplication sharedApplication].applicationState;
        if (state == UIApplicationStateActive) {
            if (p.notifyOnSuccess) [self showInAppNotificationWithTitle:title body:body detailBody:body];
        } else if (p.systemNotify) {
            [self showSystemNotification:title body:body
                id:[NSString stringWithFormat:@"s_%ld", (long)[[NSDate date] timeIntervalSince1970]]];
        }
    });
}

+ (void)notifyPickFailed:(NSString *)reason {
    [[APFLogManager sharedManager] logInfo:@"NOTIFY.PICK_FAILED.REQUESTED" message:@"Đã yêu cầu thông báo PICK thất bại" source:@"NOTIFY" context:nil];
    APFPrefs *p = [APFPrefs shared];
    dispatch_async(dispatch_get_main_queue(), ^{
        AudioServicesPlaySystemSound(1053);
        if (p.vibrateOnMatch) AudioServicesPlaySystemSound(kSystemSoundID_Vibrate);
        NSString *title = @"❌ PICK THẤT BẠI";
        NSString *body = reason ?: @"Không rõ lý do";
        UIApplicationState state = [UIApplication sharedApplication].applicationState;
        if (state == UIApplicationStateActive) {
            if (p.notifyOnMatch) [self showInAppNotificationWithTitle:title body:body detailBody:body];
        } else if (p.systemNotify) {
            [self showSystemNotification:title body:body
                id:[NSString stringWithFormat:@"fail_%ld", (long)[[NSDate date] timeIntervalSince1970]]];
        }
    });
}

@end
