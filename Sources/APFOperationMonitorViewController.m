#import "APFOperationMonitorViewController.h"
#import "APFClassicHeroView.h"
#import "APFOperationMonitor.h"
#import "APFMenu.h"
#import "FridaController.h"


@interface APFMonitorActionButton : UIButton
@property(nonatomic,copy) NSString *batchId;
@property(nonatomic,strong) NSDictionary *record;
@end
@implementation APFMonitorActionButton
@end

@interface APFOperationMonitorViewController ()
@property(nonatomic,strong) UIScrollView *scrollView;
@property(nonatomic,strong) UIStackView *stack;
@property(nonatomic,assign) BOOL monitorRefreshQueued;
@property(nonatomic,assign) BOOL monitorScreenVisible;
@end

@implementation APFOperationMonitorViewController

- (void)viewDidLoad {
    [super viewDidLoad];
    self.title = @"Giám sát";
    self.view.backgroundColor = UIColor.systemGroupedBackgroundColor;
    UIBarButtonItem *clearItem = [[UIBarButtonItem alloc] initWithTitle:@"Xóa tất cả" style:UIBarButtonItemStylePlain target:self action:@selector(clearHistoryTapped)];
    clearItem.tintColor = UIColor.systemRedColor;
    self.navigationItem.rightBarButtonItem = clearItem;
    self.scrollView = [[UIScrollView alloc] init];
    self.scrollView.translatesAutoresizingMaskIntoConstraints = NO;
    self.scrollView.alwaysBounceVertical = YES;
    [self.view addSubview:self.scrollView];
    self.stack = [[UIStackView alloc] init];
    self.stack.translatesAutoresizingMaskIntoConstraints = NO;
    self.stack.axis = UILayoutConstraintAxisVertical;
    self.stack.spacing = 16;
    [self.scrollView addSubview:self.stack];
    [NSLayoutConstraint activateConstraints:@[
        [self.scrollView.topAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.topAnchor constant:2],
        [self.scrollView.bottomAnchor constraintEqualToAnchor:self.view.bottomAnchor],
        [self.scrollView.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.scrollView.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [self.stack.topAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.topAnchor constant:12],
        [self.stack.bottomAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.bottomAnchor constant:-28],
        [self.stack.leadingAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.leadingAnchor constant:16],
        [self.stack.trailingAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.trailingAnchor constant:-16],
        [self.stack.widthAnchor constraintEqualToAnchor:self.scrollView.frameLayoutGuide.widthAnchor constant:-32]
    ]];
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(monitorDataDidChange:)
        name:APFOperationMonitorDidChangeNotification object:nil];
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(monitorDataDidChange:)
        name:@"APFUnknownPickLedgerDidChangeNotification" object:nil];
    [self refreshMonitor];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    self.monitorScreenVisible=YES;
    [self refreshMonitor];
}

- (void)viewDidDisappear:(BOOL)animated {
    [super viewDidDisappear:animated];
    self.monitorScreenVisible=NO;
}

- (void)monitorDataDidChange:(NSNotification *)notification {
    // NSNotificationCenter selectors run on the *posting* thread by default.
    // Never rebuild Auto Layout constraints on a Frida worker thread.
    if (![NSThread isMainThread]) {
        __weak typeof(self) weakSelf = self;
        dispatch_async(dispatch_get_main_queue(), ^{ [weakSelf queueMonitorRefresh]; });
        return;
    }
    [self queueMonitorRefresh];
}

- (void)queueMonitorRefresh {
    if (![NSThread isMainThread]) {
        __weak typeof(self) weakSelf = self;
        dispatch_async(dispatch_get_main_queue(), ^{ [weakSelf queueMonitorRefresh]; });
        return;
    }
    if (self.monitorRefreshQueued || !self.isViewLoaded || !self.monitorScreenVisible) return;
    self.monitorRefreshQueued = YES;
    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,(int64_t)(.12*NSEC_PER_SEC)),dispatch_get_main_queue(), ^{
        __strong typeof(weakSelf) self = weakSelf;
        if (!self) return;
        self.monitorRefreshQueued = NO;
        if(self.monitorScreenVisible)[self refreshMonitor];
    });
}

- (void)dealloc { [[NSNotificationCenter defaultCenter] removeObserver:self]; }

- (UILabel *)label:(NSString *)text size:(CGFloat)size weight:(UIFontWeight)weight color:(UIColor *)color {
    UILabel *label = [[UILabel alloc] init];
    label.text = text ?: @"";
    label.font = [UIFont systemFontOfSize:size weight:weight];
    label.textColor = color;
    label.numberOfLines = 0;
    return label;
}

- (UIView *)cardWithTitle:(NSString *)title body:(NSString *)body accent:(UIColor *)accent {
    UIView *card = [[UIView alloc] init];
    card.backgroundColor = UIColor.secondarySystemGroupedBackgroundColor;
    card.layer.cornerRadius = 20;
    card.layer.borderWidth = .5;
    card.layer.borderColor = [UIColor.separatorColor colorWithAlphaComponent:.28].CGColor;
    card.layer.shadowColor = UIColor.blackColor.CGColor;
    card.layer.shadowOpacity = .035;
    card.layer.shadowRadius = 9;
    card.layer.shadowOffset = CGSizeMake(0, 3);
    UIView *accentBar=[[UIView alloc] init]; accentBar.translatesAutoresizingMaskIntoConstraints=NO;
    accentBar.backgroundColor=accent ?: UIColor.systemBlueColor;
    accentBar.layer.cornerRadius=2; [card addSubview:accentBar];
    UIStackView *content = [[UIStackView alloc] init];
    content.translatesAutoresizingMaskIntoConstraints = NO;
    content.axis = UILayoutConstraintAxisVertical;
    content.spacing = 5;
    [content addArrangedSubview:[self label:title size:14 weight:UIFontWeightSemibold color:accent ?: UIColor.labelColor]];
    [content addArrangedSubview:[self label:body size:12 weight:UIFontWeightRegular color:UIColor.secondaryLabelColor]];
    [card addSubview:content];
    [NSLayoutConstraint activateConstraints:@[
        [content.topAnchor constraintEqualToAnchor:card.topAnchor constant:12],
        [content.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-12],
        [content.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:17],
        [content.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-15],
        [accentBar.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:0],
        [accentBar.topAnchor constraintEqualToAnchor:card.topAnchor constant:12],
        [accentBar.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-12],
        [accentBar.widthAnchor constraintEqualToConstant:4]
    ]];
    return card;
}

- (void)addSection:(NSString *)title detail:(NSString *)detail {
    UIStackView *header = [[UIStackView alloc] init];
    header.axis = UILayoutConstraintAxisVertical;
    header.spacing = 2;
    [header addArrangedSubview:[self label:title size:18 weight:UIFontWeightBold color:UIColor.labelColor]];
    if (detail.length) [header addArrangedSubview:[self label:detail size:12 weight:UIFontWeightRegular color:UIColor.secondaryLabelColor]];
    [self.stack addArrangedSubview:header];
}

- (NSString *)timeText:(id)value {
    NSTimeInterval timestamp = [value respondsToSelector:@selector(doubleValue)] ? [value doubleValue] : 0;
    if (timestamp <= 0) return @"Chưa có thời gian";
    NSDateFormatter *formatter = [[NSDateFormatter alloc] init];
    formatter.locale = [NSLocale localeWithLocaleIdentifier:@"vi_VN"];
    formatter.dateFormat = @"dd/MM HH:mm:ss";
    return [formatter stringFromDate:[NSDate dateWithTimeIntervalSince1970:timestamp]];
}

- (UIView *)heroCardWithEyebrow:(NSString *)eyebrow title:(NSString *)title detail:(NSString *)detail {
    // Build 152: use the same actual gradient-backed view as the Classic home hero.
    // Previous code set a flat backgroundColor, explaining the gray screenshots.
    return [[APFClassicHeroView alloc] initWithTitle:title detail:detail];
}

- (void)refreshMonitor {
    if (![NSThread isMainThread]) {
        [self queueMonitorRefresh];
        return;
    }
    if (!self.isViewLoaded) return;
    for (UIView *view in self.stack.arrangedSubviews) {
        [self.stack removeArrangedSubview:view];
        [view removeFromSuperview];
    }

    [self.stack addArrangedSubview:[self heroCardWithEyebrow:@"AutoPick Pro · Giám sát"
        title:@"Giám sát vận hành"
        detail:@"Theo dõi đơn · kiểm tra kết quả"]];
    APFOperationMonitor *monitor = [APFOperationMonitor shared];
    NSDictionary *metrics = [monitor metrics];
    NSArray *batches = [monitor batchHistory];
    NSArray *uploads = [monitor uploadHistory];
    NSArray *picks = [monitor pickLatencyHistory];
    NSArray *unknown = [APFMenu unknownPickHistory];

    // Count all unresolved requests, including records previously hidden from Monitor.
    NSUInteger pendingUnknown = [APFMenu unresolvedUnknownPickCount];

    UIStackView *summary = [[UIStackView alloc] init];
    summary.axis = UILayoutConstraintAxisHorizontal;
    summary.distribution = UIStackViewDistributionFillEqually;
    summary.spacing = 8;

    NSArray *tiles = @[
        @{@"value": [NSString stringWithFormat:@"%ld", (long)[metrics[@"activeBatchCount"] integerValue]], @"title": @"BATCH CHỜ", @"color": UIColor.systemOrangeColor},
        @{@"value": [NSString stringWithFormat:@"%lu", (unsigned long)pendingUnknown], @"title": @"UNKNOWN", @"color": UIColor.systemRedColor},
        @{@"value": [NSString stringWithFormat:@"%ld", (long)[metrics[@"successCount"] integerValue]], @"title": @"PICK OK", @"color": UIColor.systemGreenColor}
    ];
    for (NSDictionary *item in tiles) {
        UIView *tile = [[UIView alloc] init];
        tile.backgroundColor = UIColor.secondarySystemGroupedBackgroundColor;
        tile.layer.cornerRadius = 16;
        tile.layer.borderWidth = .5;
        tile.layer.borderColor = [UIColor.separatorColor colorWithAlphaComponent:.25].CGColor;
        UIStackView *content = [[UIStackView alloc] init];
        content.translatesAutoresizingMaskIntoConstraints = NO;
        content.axis = UILayoutConstraintAxisVertical;
        content.spacing = 3;
        [content addArrangedSubview:[self label:item[@"value"] size:22 weight:UIFontWeightBold color:item[@"color"]]];
        [content addArrangedSubview:[self label:item[@"title"] size:10 weight:UIFontWeightSemibold color:UIColor.secondaryLabelColor]];
        [tile addSubview:content];
        [NSLayoutConstraint activateConstraints:@[
            [content.topAnchor constraintEqualToAnchor:tile.topAnchor constant:10],
            [content.bottomAnchor constraintEqualToAnchor:tile.bottomAnchor constant:-10],
            [content.leadingAnchor constraintEqualToAnchor:tile.leadingAnchor constant:11],
            [content.trailingAnchor constraintEqualToAnchor:tile.trailingAnchor constant:-6]
        ]];
        [summary addArrangedSubview:tile];
    }
    [self.stack addArrangedSubview:summary];

    // Expose operator reconciliation directly from the Monitor.
    if (pendingUnknown > 0) {
        UIButton *reconcileButton = [UIButton buttonWithType:UIButtonTypeSystem];
        NSString *reconcileTitle = [NSString stringWithFormat:@"⚠️ Đối soát %lu request UNKNOWN", (unsigned long)pendingUnknown];
        [reconcileButton setTitle:reconcileTitle forState:UIControlStateNormal];
        reconcileButton.titleLabel.font = [UIFont systemFontOfSize:15 weight:UIFontWeightSemibold];
        reconcileButton.backgroundColor = [UIColor.systemOrangeColor colorWithAlphaComponent:.12];
        [reconcileButton setTitleColor:UIColor.systemOrangeColor forState:UIControlStateNormal];
        reconcileButton.layer.cornerRadius = 15;
        reconcileButton.contentEdgeInsets = UIEdgeInsetsMake(14, 16, 14, 16);
        reconcileButton.accessibilityIdentifier = @"APFUnknownPickReconciliationButton";
        reconcileButton.accessibilityHint = @"Mở từng request UNKNOWN để xác nhận đã PICK hoặc chưa PICK sau khi kiểm tra trên Foody.";
        [reconcileButton addTarget:self action:@selector(openUnknownReconciliation) forControlEvents:UIControlEventTouchUpInside];
        [self.stack addArrangedSubview:reconcileButton];
    }


    [self addSection:@"HOẠT ĐỘNG GẦN ĐÂY"
        detail:[NSString stringWithFormat:@"%lu Batch · %lu PICK · %lu UNKNOWN · %lu Upload",
            (unsigned long)batches.count, (unsigned long)picks.count, (unsigned long)unknown.count, (unsigned long)uploads.count]];

    NSMutableArray<NSDictionary *> *events = [NSMutableArray array];
    for (NSDictionary *batch in batches) {
        NSInteger total = [batch[@"totalCount"] integerValue];
        NSString *body = [NSString stringWithFormat:@"%@ · %ld/%ld thành công · %ld lỗi · %ld UNKNOWN · %ld đang chờ",
            [[batch[@"mode"] description] uppercaseString] ?: @"PICK",
            (long)[batch[@"successCount"] integerValue], (long)total,
            (long)[batch[@"failureCount"] integerValue], (long)[batch[@"unknownCount"] integerValue],
            (long)[batch[@"pendingResponseCount"] integerValue]];
        UIColor *color = [batch[@"pendingResponseCount"] integerValue] > 0 || [batch[@"unknownCount"] integerValue] > 0
            ? UIColor.systemOrangeColor : ([batch[@"failureCount"] integerValue] > 0 ? UIColor.systemRedColor : UIColor.systemGreenColor);
        NSString *mechanism = [batch[@"mechanism"] isKindOfClass:NSString.class] ? batch[@"mechanism"] : @"BATCH";
        if ([mechanism caseInsensitiveCompare:@"batch"] == NSOrderedSame ||
            [mechanism caseInsensitiveCompare:@"cluster batch"] == NSOrderedSame ||
            [mechanism caseInsensitiveCompare:@"cluster · batch"] == NSOrderedSame) mechanism = @"BATCH";
        else if ([mechanism caseInsensitiveCompare:@"mpick"] == NSOrderedSame) mechanism = @"MPICK";
        [events addObject:@{@"time": batch[@"updatedAt"] ?: @0, @"title": [NSString stringWithFormat:@"BATCH · %@", mechanism],
            @"body": body, @"color": color}];
    }
    for (NSDictionary *pick in picks) {
        NSString *status = [[pick[@"status"] description] uppercaseString] ?: @"PICK";
        NSInteger orderId = [pick[@"orderId"] integerValue];
        NSString *body = [NSString stringWithFormat:@"%@ · %@ · %@",
            orderId > 0 ? [NSString stringWithFormat:@"Đơn #%ld", (long)orderId] : [NSString stringWithFormat:@"%ld đơn", (long)MAX(1, [pick[@"orderCount"] integerValue])],
            [[pick[@"mode"] description] uppercaseString] ?: @"PICK", [self timeText:pick[@"updatedAt"]]];
        UIColor *color = [status isEqualToString:@"SUCCESS"] ? UIColor.systemGreenColor : UIColor.systemRedColor;
        [events addObject:@{@"time": pick[@"updatedAt"] ?: @0, @"title": [NSString stringWithFormat:@"PICK · %@", status], @"body": body, @"color": color}];
    }
    for (NSDictionary *record in unknown) {
        NSArray *ids = [record[@"orderIds"] isKindOfClass:NSArray.class] ? record[@"orderIds"] : @[];
        NSString *idsText = ids.count ? [[ids valueForKey:@"description"] componentsJoinedByString:@", "] : @"Không rõ mã đơn";
        [events addObject:@{@"time": record[@"createdAt"] ?: @0, @"title": @"PICK · UNKNOWN",
            @"body": [NSString stringWithFormat:@"%@ · %@", idsText, record[@"reason"] ?: @"Cần đối soát"],
            @"color": UIColor.systemOrangeColor}];
    }
    for (NSDictionary *upload in uploads) {
        NSString *status = [[upload[@"status"] description] uppercaseString] ?: @"UPLOAD";
        UIColor *color = [status isEqualToString:@"SUCCESS"] ? UIColor.systemGreenColor :
            ([status isEqualToString:@"FAILED"] || [status isEqualToString:@"INTERRUPTED"] ? UIColor.systemRedColor : UIColor.systemBlueColor);
        [events addObject:@{@"time": upload[@"updatedAt"] ?: @0, @"title": [NSString stringWithFormat:@"UPLOAD · %@", status],
            @"body": [NSString stringWithFormat:@"%@ đơn · HTTP %@ · %@", upload[@"orderCount"] ?: @0,
                [upload[@"httpStatus"] respondsToSelector:@selector(stringValue)] ? [upload[@"httpStatus"] stringValue] : @"—",
                upload[@"reason"] ?: @"Gửi dữ liệu"], @"color": color}];
    }
    [events sortUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) {
        return [b[@"time"] compare:a[@"time"]];
    }];

    if (!events.count) {
        [self.stack addArrangedSubview:[self cardWithTitle:@"Chưa có hoạt động" body:@"Các sự kiện PICK, Batch, UNKNOWN và Upload sẽ hiển thị tại đây." accent:UIColor.secondaryLabelColor]];
    } else {
        NSUInteger count = MIN((NSUInteger)15, events.count);
        for (NSDictionary *event in [events subarrayWithRange:NSMakeRange(0, count)]) {
            NSString *body = [NSString stringWithFormat:@"%@\n%@", event[@"body"], [self timeText:event[@"time"]]];
            [self.stack addArrangedSubview:[self cardWithTitle:event[@"title"] body:body accent:event[@"color"]]];
        }
    }

    UILabel *footer = [self label:@"Xóa tất cả dọn thực sự các kho lịch sử Batch/PICK/Upload và các hồ sơ UNKNOWN đã kết thúc. UNKNOWN chưa xác minh và request đang gửi vẫn được giữ để tránh PICK trùng; response mới có thể tạo lịch sử mới." size:11 weight:UIFontWeightRegular color:UIColor.secondaryLabelColor];
    [self.stack addArrangedSubview:footer];
}

- (void)dismissBatchTapped:(APFMonitorActionButton *)sender {
    NSString *batchId = sender.batchId ?: @"";
    if (!batchId.length) return;
    UIAlertController *confirm = [UIAlertController alertControllerWithTitle:@"Xóa Batch khỏi Giám sát?"
        message:@"Bản ghi Batch và các dòng UNKNOWN liên quan sẽ bị ẩn khỏi màn hình. Thao tác này KHÔNG hủy các request đã gửi/đang chờ, KHÔNG dừng các đơn QUEUED và KHÔNG mở khóa reservation. Response đến muộn vẫn được xử lý nội bộ; bản ghi đã ẩn sẽ không tự xuất hiện lại."
        preferredStyle:UIAlertControllerStyleAlert];
    [confirm addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    [confirm addAction:[UIAlertAction actionWithTitle:@"Xóa khỏi Giám sát" style:UIAlertActionStyleDestructive handler:^(__unused UIAlertAction *action) {
        [APFMenu dismissUnknownPickRecordsForBatchId:batchId];
        [self refreshMonitor];
    }]];
    [self presentViewController:confirm animated:YES completion:nil];
}

- (void)dismissUnknownTapped:(APFMonitorActionButton *)sender {
    NSDictionary *record = sender.record;
    if (![record isKindOfClass:NSDictionary.class]) return;
    NSString *batchId = [record[@"batchId"] isKindOfClass:NSString.class] ? record[@"batchId"] : @"";
    NSString *message = batchId.length
        ? @"UNKNOWN này thuộc một Batch. Xóa sẽ ẩn hồ sơ UNKNOWN và Batch liên quan khỏi Giám sát. Request ledger và reservation vẫn được giữ; thao tác không xác nhận đơn đã PICK hay chưa PICK."
        : @"Hồ sơ UNKNOWN sẽ được ẩn khỏi Giám sát. Request ledger và reservation vẫn được giữ; thao tác không xác nhận đơn đã PICK hay chưa PICK.";
    UIAlertController *confirm = [UIAlertController alertControllerWithTitle:@"Xóa UNKNOWN khỏi Giám sát?" message:message preferredStyle:UIAlertControllerStyleAlert];
    [confirm addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    [confirm addAction:[UIAlertAction actionWithTitle:@"Xóa khỏi Giám sát" style:UIAlertActionStyleDestructive handler:^(__unused UIAlertAction *action) {
        [APFMenu dismissUnknownPickRecordFromMonitor:record];
        [self refreshMonitor];
    }]];
    [self presentViewController:confirm animated:YES completion:nil];
}

- (void)restoreHiddenTapped {
    UIAlertController *confirm = [UIAlertController alertControllerWithTitle:@"Hiện lại dữ liệu đã ẩn?"
        message:@"Các Batch và hồ sơ UNKNOWN đã ẩn sẽ xuất hiện lại với trạng thái mới nhất. Dữ liệu request, reservation và kết quả đối soát không bị thay đổi."
        preferredStyle:UIAlertControllerStyleAlert];
    [confirm addAction:[UIAlertAction actionWithTitle:@"Để sau" style:UIAlertActionStyleCancel handler:nil]];
    [confirm addAction:[UIAlertAction actionWithTitle:@"Hiện lại" style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *action) {
        [[APFOperationMonitor shared] restoreAllDismissedBatchesFromMonitor];
        [APFMenu restoreAllDismissedUnknownRecordsFromMonitor];
        [self refreshMonitor];
    }]];
    [self presentViewController:confirm animated:YES completion:nil];
}

- (void)clearHistoryTapped {
    UIAlertController *confirm = [UIAlertController alertControllerWithTitle:@"Xóa tất cả log?"
        message:@"Xóa thật bản ghi Batch/PICK/Upload khỏi kho lịch sử và hồ sơ UNKNOWN đã kết thúc. Không hủy request đang gửi hay xóa UNKNOWN chưa đối soát; những request đó phải giữ để xử lý response đến muộn, tránh nhận trùng đơn."
        preferredStyle:UIAlertControllerStyleAlert];
    [confirm addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    [confirm addAction:[UIAlertAction actionWithTitle:@"Xóa tất cả" style:UIAlertActionStyleDestructive handler:^(__unused UIAlertAction *action) {
        NSDictionary *counts = [[APFOperationMonitor shared] clearAllMonitorHistory];
        NSDictionary *unknown = [APFMenu clearFinishedUnknownMonitorHistory];
        [self refreshMonitor];
        NSUInteger deleted = [counts[@"batches"] unsignedIntegerValue] + [counts[@"picks"] unsignedIntegerValue] +
            [counts[@"uploads"] unsignedIntegerValue] + [unknown[@"removed"] unsignedIntegerValue];
        NSString *message = [NSString stringWithFormat:@"Đã xóa thật %lu Batch, %lu PICK, %lu Upload, %lu hồ sơ UNKNOWN đã kết thúc.\nUNKNOWN chưa đối soát còn giữ: %lu.\nDữ liệu Batch/PICK/Upload còn lưu: %lu/%lu/%lu."
            , (unsigned long)[counts[@"batches"] unsignedIntegerValue], (unsigned long)[counts[@"picks"] unsignedIntegerValue],
            (unsigned long)[counts[@"uploads"] unsignedIntegerValue], (unsigned long)[unknown[@"removed"] unsignedIntegerValue],
            (unsigned long)[unknown[@"retainedActive"] unsignedIntegerValue],
            (unsigned long)[counts[@"remainingBatches"] unsignedIntegerValue],
            (unsigned long)[counts[@"remainingPicks"] unsignedIntegerValue],
            (unsigned long)[counts[@"remainingUploads"] unsignedIntegerValue]];
        NSString *title = ![counts[@"diskSyncSucceeded"] boolValue] ? @"Chưa xác minh được dữ liệu đã lưu" :
            (deleted > 0 ? @"Đã xóa log" : @"Không có lịch sử để xóa");
        UIAlertController *done = [UIAlertController alertControllerWithTitle:title message:message preferredStyle:UIAlertControllerStyleAlert];
        [done addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleDefault handler:nil]];
        [self presentViewController:done animated:YES completion:nil];
    }]];
    [self presentViewController:confirm animated:YES completion:nil];
}

- (void)openUnknownReconciliation { [APFMenu showUnknownPickReconciliation]; }

@end
