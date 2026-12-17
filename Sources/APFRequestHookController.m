#import "APFRequestHookController.h"
#import "APFJSONEditorKit.h"
#import "APFPrefs.h"

static NSString *const APFHookStoreDidChangeNotification = @"APFHookStoreDidChangeNotification";
static const NSUInteger APFHookMaxURLs = 32;

#pragma mark - Entry & store

@interface APFHookEntry : NSObject
@property (nonatomic, copy) NSString *url;
@property (nonatomic, copy) NSString *method;
@property (nonatomic, copy) NSDictionary *headers;
@property (nonatomic, copy) NSString *headersText;
@property (nonatomic, copy) NSString *sampleHeadersText;   // immutable header sample; headersText may be edited
@property (nonatomic, copy) NSString *sampleBody;
@property (nonatomic, copy) NSString *editedBody;
@property (nonatomic, assign) BOOL hasSample;
@property (nonatomic, assign) BOOL binary;
@property (nonatomic, assign) BOOL tooLarge;
@property (nonatomic, assign) BOOL headersEdited;
@property (nonatomic, assign) BOOL sampleNewer;
@property (nonatomic, assign) BOOL minify;
@property (nonatomic, assign) BOOL refreshTimestamp;
@property (nonatomic, assign) BOOL sending;
@property (nonatomic, assign) BOOL fromDisk;          // sample restored from the saved file, not yet refreshed by the app in this session
@property (nonatomic, copy) NSString *pendingRequestId;
@property (nonatomic, strong) NSDate *sampleAt;
@property (nonatomic, strong) NSDictionary *lastResponse;
@property (nonatomic, assign) NSUInteger sendCount;
@end

@implementation APFHookEntry
@end

@interface APFHookStore : NSObject
+ (instancetype)shared;
- (APFHookEntry *)entryForURL:(NSString *)url create:(BOOL)create;
- (void)removeURL:(NSString *)url;
- (BOOL)renameURL:(NSString *)oldURL to:(NSString *)newURL;
- (void)scheduleSave;
- (void)saveNow;
@end

@implementation APFHookStore {
    NSMutableDictionary<NSString *, APFHookEntry *> *_entries;
    NSUInteger _saveToken;
}

+ (instancetype)shared {
    static APFHookStore *store = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ store = [[APFHookStore alloc] init]; });
    return store;
}

- (instancetype)init {
    self = [super init];
    if (!self) return nil;
    _entries = [NSMutableDictionary dictionary];
    [self load];
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(agentEvent:)
        name:APFAgentToolEventNotification object:nil];
    // Build 160: samples survive leaving the app; write them out as soon as the app goes to the background.
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(saveNow)
        name:UIApplicationDidEnterBackgroundNotification object:nil];
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(saveNow)
        name:UIApplicationWillTerminateNotification object:nil];
    return self;
}

- (NSString *)filePath {
    NSArray *docs = NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES);
    return [docs[0] stringByAppendingPathComponent:@"autopick_request_hook.json"];
}

- (void)load {
    NSData *data = [NSData dataWithContentsOfFile:[self filePath]];
    id root = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    if (![root isKindOfClass:NSArray.class]) return;
    for (id row in (NSArray *)root) {
        if (![row isKindOfClass:NSDictionary.class] || ![row[@"url"] isKindOfClass:NSString.class]) continue;
        APFHookEntry *entry = [[APFHookEntry alloc] init];
        entry.url = row[@"url"];
        entry.method = [row[@"method"] isKindOfClass:NSString.class] ? row[@"method"] : @"";
        entry.sampleBody = [row[@"sampleBody"] isKindOfClass:NSString.class] ? row[@"sampleBody"] : nil;
        entry.editedBody = [row[@"editedBody"] isKindOfClass:NSString.class] ? row[@"editedBody"] : nil;
        entry.minify = row[@"minify"] ? [row[@"minify"] boolValue] : YES;
        entry.refreshTimestamp = row[@"refreshTimestamp"] ? [row[@"refreshTimestamp"] boolValue] : YES;
        // Build 160: the saved request (headers included) can be edited and sent again after the app restarted.
        entry.headersText = [row[@"headersText"] isKindOfClass:NSString.class] ? row[@"headersText"] : nil;
        entry.sampleHeadersText = [row[@"sampleHeadersText"] isKindOfClass:NSString.class] ? row[@"sampleHeadersText"] : nil;
        entry.headersEdited = [row[@"headersEdited"] boolValue];
        // Files written before Build 159 only kept one header text. When it was not
        // edited it is still the sample, so restore keeps working for old entries.
        if (!entry.sampleHeadersText.length && entry.headersText.length && !entry.headersEdited) {
            entry.sampleHeadersText = entry.headersText;
        }
        entry.binary = [row[@"binary"] boolValue];
        entry.tooLarge = [row[@"tooLarge"] boolValue];
        if (entry.headersText.length) entry.headers = [APFJSONTool headersFromText:entry.headersText];
        entry.hasSample = [row[@"hasSample"] boolValue] && entry.headersText.length > 0;
        entry.fromDisk = entry.hasSample;
        if ([row[@"sampleAt"] isKindOfClass:NSNumber.class]) entry.sampleAt = [NSDate dateWithTimeIntervalSince1970:[row[@"sampleAt"] doubleValue]];
        if ([row[@"lastResponse"] isKindOfClass:NSDictionary.class]) entry.lastResponse = row[@"lastResponse"];
        _entries[entry.url] = entry;
    }
}

- (void)scheduleSave {
    _saveToken++;
    NSUInteger token = _saveToken;
    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.8 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        APFHookStore *strongSelf = weakSelf;
        if (strongSelf && token == strongSelf->_saveToken) [strongSelf saveNow];
    });
}

// Build 160: headers (they carry the session token) are now saved too, otherwise a saved request could not be sent
// again after leaving the app. The file is protected until first unlock and excluded from backups.
- (void)saveNow {
    NSDictionary *config = [APFPrefs shared].requestHook;
    NSSet *watched = nil;
    if ([config isKindOfClass:NSDictionary.class] && [config[@"urls"] isKindOfClass:NSArray.class]) watched = [NSSet setWithArray:config[@"urls"]];
    NSMutableArray *rows = [NSMutableArray array];
    for (APFHookEntry *entry in _entries.allValues) {
        if (watched && ![watched containsObject:entry.url]) continue;   // removed URL: do not keep its data
        NSMutableDictionary *row = [@{ @"url": entry.url, @"method": entry.method ?: @"",
            @"minify": @(entry.minify), @"refreshTimestamp": @(entry.refreshTimestamp) } mutableCopy];
        if (entry.sampleBody.length && entry.sampleBody.length <= 262144) row[@"sampleBody"] = entry.sampleBody;
        if (entry.editedBody.length && entry.editedBody.length <= 262144) row[@"editedBody"] = entry.editedBody;
        if (entry.hasSample) {
            row[@"hasSample"] = @YES;
            row[@"binary"] = @(entry.binary);
            row[@"tooLarge"] = @(entry.tooLarge);
            if (entry.sampleAt) row[@"sampleAt"] = @([entry.sampleAt timeIntervalSince1970]);
        }
        if (entry.headersText.length) { row[@"headersText"] = entry.headersText; row[@"headersEdited"] = @(entry.headersEdited); }
        if (entry.sampleHeadersText.length) row[@"sampleHeadersText"] = entry.sampleHeadersText;
        NSDictionary *response = entry.lastResponse;
        if ([response isKindOfClass:NSDictionary.class] && [NSJSONSerialization isValidJSONObject:response]) {
            NSString *body = [response[@"body"] isKindOfClass:NSString.class] ? response[@"body"] : @"";
            if (body.length <= 262144) row[@"lastResponse"] = response;
        }
        [rows addObject:row];
    }
    NSData *data = nil;
    @try { data = [NSJSONSerialization dataWithJSONObject:rows options:0 error:nil]; } @catch (NSException *e) { data = nil; }
    if (!data) return;
    NSString *path = [self filePath];
    [data writeToFile:path options:(NSDataWritingAtomic | NSDataWritingFileProtectionCompleteUntilFirstUserAuthentication) error:nil];
    [[NSURL fileURLWithPath:path] setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey error:nil];
}

- (APFHookEntry *)entryForURL:(NSString *)url create:(BOOL)create {
    if (![url isKindOfClass:NSString.class] || !url.length) return nil;
    APFHookEntry *entry = _entries[url];
    if (!entry && create) {
        entry = [[APFHookEntry alloc] init];
        entry.url = url;
        entry.method = @"";
        entry.minify = YES;
        entry.refreshTimestamp = YES;
        _entries[url] = entry;
        [self scheduleSave];
    }
    return entry;
}

- (void)removeURL:(NSString *)url {
    if (!url) return;
    [_entries removeObjectForKey:url];
    [self scheduleSave];
}

- (BOOL)renameURL:(NSString *)oldURL to:(NSString *)newURL {
    APFHookEntry *entry = oldURL ? _entries[oldURL] : nil;
    if (!entry || !newURL.length || _entries[newURL]) return NO;
    [_entries removeObjectForKey:oldURL];
    entry.url = newURL;
    entry.sending = NO;
    entry.pendingRequestId = nil;
    entry.lastResponse = nil;      // the previous response belongs to the old URL
    entry.sendCount = 0;
    _entries[newURL] = entry;
    [self scheduleSave];
    return YES;
}

- (void)notifyURL:(NSString *)url kind:(NSString *)kind {
    [[NSNotificationCenter defaultCenter] postNotificationName:APFHookStoreDidChangeNotification object:nil
        userInfo:@{ @"url": url ?: @"", @"kind": kind ?: @"" }];
}

- (void)agentEvent:(NSNotification *)note {
    NSString *type = note.userInfo[@"type"];
    NSDictionary *p = note.userInfo[@"payload"];
    if (![type isKindOfClass:NSString.class] || ![p isKindOfClass:NSDictionary.class]) return;
    if ([type isEqualToString:@"hook_request_sample"]) {
        APFHookEntry *entry = [self entryForURL:p[@"url"] create:NO];
        if (!entry) return;
        if ([p[@"method"] isKindOfClass:NSString.class]) entry.method = p[@"method"];
        NSDictionary *headers = [p[@"headers"] isKindOfClass:NSDictionary.class] ? p[@"headers"] : @{};
        entry.headers = headers;
        entry.sampleHeadersText = [APFJSONTool headersText:headers];
        if (!entry.headersEdited || !entry.headersText.length) entry.headersText = entry.sampleHeadersText;
        entry.binary = [p[@"binary"] boolValue];
        entry.tooLarge = [p[@"tooLarge"] boolValue];
        NSString *body = [p[@"body"] isKindOfClass:NSString.class] ? p[@"body"] : nil;
        if (body) {
            if (entry.editedBody && entry.sampleBody && ![entry.sampleBody isEqualToString:body]) entry.sampleNewer = YES;
            entry.sampleBody = body;
        }
        entry.hasSample = YES;
        entry.fromDisk = NO;
        entry.sampleAt = [NSDate date];
        [self scheduleSave];
        [self notifyURL:entry.url kind:@"sample"];
    } else if ([type isEqualToString:@"hook_response"] || [type isEqualToString:@"hook_send_rejected"]) {
        APFHookEntry *entry = [self entryForURL:p[@"url"] create:NO];
        NSString *rid = [p[@"requestId"] isKindOfClass:NSString.class] ? p[@"requestId"] : @"";
        if (!entry || !entry.pendingRequestId || ![entry.pendingRequestId isEqualToString:rid]) return;
        entry.sending = NO;
        entry.pendingRequestId = nil;
        if ([type isEqualToString:@"hook_response"]) {
            entry.lastResponse = p;
            [self scheduleSave];
            [self notifyURL:entry.url kind:@"response"];
        } else {
            entry.lastResponse = @{ @"error": [p[@"reason"] isKindOfClass:NSString.class] ? p[@"reason"] : @"Agent từ chối request.", @"status": @0 };
            [self notifyURL:entry.url kind:@"rejected"];
        }
    }
}

@end

#pragma mark - Editor

@interface APFRequestHookEditorController : APFToolEditorBaseController
@end

@implementation APFRequestHookEditorController {
    APFHookEntry *_entry;
    APFJSONEditorView *_bodyEditor;
    APFJSONEditorView *_headersEditor;
    UISwitch *_minifySwitch;
    UISwitch *_timestampSwitch;
    UISegmentedControl *_responseMode;
    UILabel *_responseSummary;
    APFJSONEditorView *_responseBody;
    APFJSONEditorView *_responseHeaders;
    UIButton *_sendButton;
    id _observer;
    NSUInteger _sendToken;
}

- (void)dealloc {
    if (_observer) [[NSNotificationCenter defaultCenter] removeObserver:_observer];
}

- (NSArray<NSString *> *)panelTitles { return @[@"Body", @"Headers", @"Phản hồi"]; }

- (UIView *)switchRow:(NSString *)title detail:(NSString *)detail control:(UISwitch *)control {
    UILabel *titleLabel = [[UILabel alloc] init];
    titleLabel.text = title;
    titleLabel.font = [UIFont systemFontOfSize:14 weight:UIFontWeightSemibold];
    UILabel *detailLabel = [[UILabel alloc] init];
    detailLabel.text = detail;
    detailLabel.font = [UIFont systemFontOfSize:11.5];
    detailLabel.textColor = UIColor.secondaryLabelColor;
    detailLabel.numberOfLines = 0;
    UIStackView *labels = [[UIStackView alloc] initWithArrangedSubviews:@[titleLabel, detailLabel]];
    labels.axis = UILayoutConstraintAxisVertical;
    labels.spacing = 2;
    UIStackView *row = [[UIStackView alloc] initWithArrangedSubviews:@[labels, control]];
    row.axis = UILayoutConstraintAxisHorizontal;
    row.alignment = UIStackViewAlignmentCenter;
    row.spacing = 10;
    [control setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    return row;
}

- (NSArray<UIView *> *)buildPanels {
    _entry = [[APFHookStore shared] entryForURL:self.url create:YES];
    __weak typeof(self) weakSelf = self;

    _bodyEditor = [[APFJSONEditorView alloc] init];
    _bodyEditor.emptyHint = @"Chưa có body.\nĐợi app gửi request mẫu hoặc dán body vào đây.";
    _bodyEditor.onChange = ^(NSString *text) {
        APFRequestHookEditorController *s = weakSelf;
        if (!s) return;
        s->_entry.editedBody = text;
        [[APFHookStore shared] scheduleSave];
    };
    _bodyEditor.onRestore = ^{ [weakSelf restoreSample]; };
    _bodyEditor.expandTitle = @"Body request";

    _headersEditor = [[APFJSONEditorView alloc] init];
    _headersEditor.jsonAware = NO;
    _headersEditor.expandTitle = @"Headers request";
    _headersEditor.emptyHint = @"Header sẽ hiện khi app gửi request mẫu.";
    _headersEditor.onChange = ^(NSString *text) {
        APFRequestHookEditorController *s = weakSelf;
        if (!s) return;
        s->_entry.headersText = text;
        s->_entry.headersEdited = YES;
        [[APFHookStore shared] scheduleSave];
    };
    _minifySwitch = [[UISwitch alloc] init];
    _minifySwitch.on = _entry.minify;
    [_minifySwitch addTarget:self action:@selector(optionChanged) forControlEvents:UIControlEventValueChanged];
    _timestampSwitch = [[UISwitch alloc] init];
    _timestampSwitch.on = _entry.refreshTimestamp;
    [_timestampSwitch addTarget:self action:@selector(optionChanged) forControlEvents:UIControlEventValueChanged];
    UIStackView *options = [[UIStackView alloc] initWithArrangedSubviews:@[
        [self switchRow:@"Nén JSON khi gửi" detail:@"Body JSON hợp lệ được gửi gọn, không thêm khoảng trắng." control:_minifySwitch],
        [self switchRow:@"Làm mới x-foody-location" detail:@"Cập nhật timestamp giống vòng làm mới danh sách đơn." control:_timestampSwitch]]];
    options.axis = UILayoutConstraintAxisVertical;
    options.spacing = 10;
    UIStackView *headersPanel = [[UIStackView alloc] initWithArrangedSubviews:@[_headersEditor, options]];
    headersPanel.axis = UILayoutConstraintAxisVertical;
    headersPanel.spacing = 10;

    _responseMode = [[UISegmentedControl alloc] initWithItems:@[@"Body", @"Headers"]];
    _responseMode.selectedSegmentIndex = 0;
    [_responseMode addTarget:self action:@selector(responseModeChanged) forControlEvents:UIControlEventValueChanged];
    _responseSummary = [[UILabel alloc] init];
    _responseSummary.font = [UIFont systemFontOfSize:14 weight:UIFontWeightBold];
    _responseSummary.numberOfLines = 0;
    _responseSummary.text = @"Chưa gửi request nào.";
    _responseSummary.textColor = UIColor.secondaryLabelColor;
    _responseBody = [[APFJSONEditorView alloc] init];
    _responseBody.editable = NO;
    _responseBody.expandTitle = @"Phản hồi · Body";
    _responseBody.emptyHint = @"Bấm “Gửi request” để xem phản hồi tại đây.";
    _responseHeaders = [[APFJSONEditorView alloc] init];
    _responseHeaders.editable = NO;
    _responseHeaders.expandTitle = @"Phản hồi · Headers";
    _responseHeaders.jsonAware = NO;
    _responseHeaders.hidden = YES;
    UIView *viewer = [[UIView alloc] init];
    _responseBody.translatesAutoresizingMaskIntoConstraints = NO;
    _responseHeaders.translatesAutoresizingMaskIntoConstraints = NO;
    [viewer addSubview:_responseBody];
    [viewer addSubview:_responseHeaders];
    for (UIView *v in @[_responseBody, _responseHeaders]) {
        [NSLayoutConstraint activateConstraints:@[
            [v.topAnchor constraintEqualToAnchor:viewer.topAnchor], [v.bottomAnchor constraintEqualToAnchor:viewer.bottomAnchor],
            [v.leadingAnchor constraintEqualToAnchor:viewer.leadingAnchor], [v.trailingAnchor constraintEqualToAnchor:viewer.trailingAnchor]]];
    }
    UIStackView *responsePanel = [[UIStackView alloc] initWithArrangedSubviews:@[_responseSummary, _responseMode, viewer]];
    responsePanel.axis = UILayoutConstraintAxisVertical;
    responsePanel.spacing = 8;
    return @[_bodyEditor, headersPanel, responsePanel];
}

- (void)toolEditorDidLoad {
    self.title = @"Request Hook";
    self.navigationItem.rightBarButtonItem = [[UIBarButtonItem alloc] initWithTitle:@"Sửa URL" style:UIBarButtonItemStylePlain
        target:self action:@selector(editURLTapped)];
    _sendButton = [self addBottomButton:@"▶︎ Gửi request" primary:YES action:@selector(sendTapped)];
    [self addBottomButton:@"Sao chép cURL" primary:NO action:@selector(copyCurlTapped)];
    [self loadEntryText];
    [self refreshState];
    __weak typeof(self) weakSelf = self;
    _observer = [[NSNotificationCenter defaultCenter] addObserverForName:APFHookStoreDidChangeNotification object:nil
        queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        APFRequestHookEditorController *s = weakSelf;
        if (!s || ![note.userInfo[@"url"] isEqualToString:s.url]) return;
        NSString *kind = note.userInfo[@"kind"];
        if ([kind isEqualToString:@"sample"]) [s applySampleUpdate];
        else [s showResponse];
    }];
    [APFAgentToolBridge sendCommand:@{ @"type": @"hook_resync" }];
}

- (void)viewWillDisappear:(BOOL)animated {
    [super viewWillDisappear:animated];
    [[APFHookStore shared] saveNow];
}

- (void)loadEntryText {
    BOOL fromSample = (_entry.editedBody == nil);
    [_bodyEditor setText:(_entry.editedBody ?: _entry.sampleBody ?: @"") formatJSON:fromSample];
    _headersEditor.text = _entry.headersText ?: @"";
    if (_entry.lastResponse) [self renderResponse];
}

- (void)applySampleUpdate {
    if (!_entry.editedBody) [_bodyEditor setText:(_entry.sampleBody ?: @"") formatJSON:YES];
    if (!_entry.headersEdited) _headersEditor.text = _entry.headersText ?: @"";
    [self refreshState];
}

- (void)optionChanged {
    _entry.minify = _minifySwitch.on;
    _entry.refreshTimestamp = _timestampSwitch.on;
    [[APFHookStore shared] scheduleSave];
}

- (void)restoreSample {
    if (!_entry.sampleBody.length && !_entry.sampleHeadersText.length) {
        [self showAlert:@"Chưa có mẫu" message:@"App chưa gửi request mẫu trong phiên này."];
        return;
    }
    _entry.editedBody = nil;
    _entry.sampleNewer = NO;
    if (_entry.sampleHeadersText.length) {
        _entry.headersText = _entry.sampleHeadersText;
        _entry.headersEdited = NO;
        _entry.headers = [APFJSONTool headersFromText:_entry.headersText];
        _headersEditor.text = _entry.headersText;
    }
    if (_entry.sampleBody.length) [_bodyEditor setText:_entry.sampleBody formatJSON:YES];
    [[APFHookStore shared] scheduleSave];
    [self refreshState];
}

- (void)refreshState {
    BOOL attached = [APFAgentToolBridge isAttached];
    BOOL canSend = attached && _entry.hasSample && !_entry.sending && !_entry.binary && !_entry.tooLarge;
    if (!attached) {
        [self setStatus:(_entry.hasSample ? @"Chưa Attach/Spawn Foody — request mẫu đã lưu vẫn còn, Attach xong là gửi lại được."
                                          : @"Chưa Attach/Spawn Foody — chưa thể nhận mẫu hoặc gửi request.") color:UIColor.systemOrangeColor busy:NO];
    } else if (_entry.sending) {
        [self setStatus:@"Đang gửi request và chờ phản hồi…" color:UIColor.systemBlueColor busy:YES];
    } else if (!_entry.hasSample) {
        [self setStatus:@"Đang chờ request mẫu — hãy thao tác trong app Foody để app gửi request tới đúng URL này." color:UIColor.systemOrangeColor busy:YES];
    } else if (_entry.binary || _entry.tooLarge) {
        [self setStatus:@"Body mẫu không phải văn bản UTF-8 hoặc lớn hơn 1 MB nên không thể sửa/gửi lại." color:UIColor.systemRedColor busy:NO];
    } else {
        NSString *text = [NSString stringWithFormat:@"✓ %@ · %@ · %@", _entry.fromDisk ? @"Request mẫu đã lưu (gửi lại được ngay)" : @"Đã có request mẫu",
            _entry.method.length ? _entry.method : @"?", [APFJSONTool clockText:_entry.sampleAt]];
        if (_entry.sampleNewer) text = [text stringByAppendingString:@"\nCó mẫu mới từ app; bản sửa của bạn được giữ (↺ Khôi phục mẫu để lấy cả body và header mới)."];
        [self setStatus:text color:UIColor.systemGreenColor busy:NO];
    }
    _sendButton.enabled = canSend;
    [_sendButton setTitle:(_entry.sendCount ? @"▶︎ Gửi lại" : @"▶︎ Gửi request") forState:UIControlStateNormal];
}

- (void)sendTapped {
    [self.view endEditing:YES];
    NSString *body = _bodyEditor.text;
    NSString *validation = [APFJSONTool looksLikeJSON:body] ? [APFJSONTool validationError:body] : nil;
    if (validation.length) {
        [self setStatus:[NSString stringWithFormat:@"Body JSON chưa hợp lệ: %@", validation] color:UIColor.systemRedColor busy:NO];
        return;
    }
    [self performSend:body];
}

- (void)performSend:(NSString *)body {
    NSString *sendBody = body ?: @"";
    if (_minifySwitch.on && [APFJSONTool looksLikeJSON:sendBody]) {
        NSString *compact = [APFJSONTool reformat:sendBody pretty:NO];
        if (compact) sendBody = compact;
    }
    NSString *rid = [[NSUUID UUID] UUIDString];
    NSDictionary *command = @{ @"type": @"hook_send", @"requestId": rid, @"url": self.url,
        @"headers": [APFJSONTool headersFromText:_headersEditor.text], @"body": sendBody,
        @"method": _entry.method ?: @"", @"refreshTimestamp": @(_timestampSwitch.on) };
    if (![APFAgentToolBridge sendCommand:command]) {
        [self showAlert:@"Không gửi được" message:@"Chưa Attach/Spawn Foody hoặc không đóng gói được lệnh."];
        return;
    }
    _entry.sending = YES;
    _entry.pendingRequestId = rid;
    _entry.sendCount += 1;
    [self refreshState];
    _sendToken++;
    NSUInteger token = _sendToken;
    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(25.0 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        APFRequestHookEditorController *s = weakSelf;
        if (!s || token != s->_sendToken || !s->_entry.sending) return;
        s->_entry.sending = NO;
        s->_entry.pendingRequestId = nil;
        s->_entry.lastResponse = @{ @"error": @"Không nhận được phản hồi từ agent.", @"status": @0 };
        [s showResponse];
    });
}

- (void)showResponse {
    _sendToken++;
    [self renderResponse];
    [self refreshState];
    [self showPanel:2];
}

- (void)renderResponse {
    NSDictionary *r = _entry.lastResponse;
    if (![r isKindOfClass:NSDictionary.class]) return;
    NSString *error = [r[@"error"] isKindOfClass:NSString.class] ? r[@"error"] : nil;
    NSInteger status = [r[@"status"] integerValue];
    NSString *body = [r[@"body"] isKindOfClass:NSString.class] ? r[@"body"] : @"";
    NSDictionary *headers = [r[@"headers"] isKindOfClass:NSDictionary.class] ? r[@"headers"] : @{};
    if (error && body.length == 0) {
        _responseSummary.text = [NSString stringWithFormat:@"✗ %@", [error isEqualToString:@"timeout"] ? @"Hết thời gian chờ phản hồi." : error];
        _responseSummary.textColor = UIColor.systemRedColor;
    } else {
        NSUInteger bytes = [body lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
        NSString *text = [NSString stringWithFormat:@"HTTP %ld · %ld ms · %@", (long)status, (long)[r[@"durationMs"] integerValue], [APFJSONTool sizeText:bytes]];
        if ([r[@"truncated"] boolValue]) text = [text stringByAppendingString:@" · đã cắt ở 1 MB"];
        _responseSummary.text = text;
        _responseSummary.textColor = (status >= 200 && status < 300) ? UIColor.systemGreenColor : (status >= 300 && status < 400 ? UIColor.systemOrangeColor : UIColor.systemRedColor);
    }
    [_responseBody setText:body formatJSON:YES];
    _responseHeaders.text = [APFJSONTool headersText:headers];
}

- (void)responseModeChanged {
    BOOL showBody = _responseMode.selectedSegmentIndex == 0;
    _responseBody.hidden = !showBody;
    _responseHeaders.hidden = showBody;
}

// Build 160: the URL of an existing hook can be changed; the saved sample, headers and body move with it.
- (void)editURLTapped {
    [self.view endEditing:YES];
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"Sửa URL"
        message:@"Request mẫu, header và body đã lưu được giữ nguyên và sẽ gửi tới URL mới. Khi app tự gọi URL mới, mẫu sẽ được cập nhật."
        preferredStyle:UIAlertControllerStyleAlert];
    NSString *current = self.url;
    [alert addTextFieldWithConfigurationHandler:^(UITextField *field) {
        field.text = current;
        field.keyboardType = UIKeyboardTypeURL;
        field.autocapitalizationType = UITextAutocapitalizationTypeNone;
        field.autocorrectionType = UITextAutocorrectionTypeNo;
        field.clearButtonMode = UITextFieldViewModeWhileEditing;
    }];
    [alert addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    __weak typeof(self) weakSelf = self;
    [alert addAction:[UIAlertAction actionWithTitle:@"Lưu" style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *a) {
        [weakSelf applyNewURL:[alert.textFields.firstObject.text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]];
    }]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)applyNewURL:(NSString *)value {
    NSString *newURL = value ?: @"";
    NSString *oldURL = self.url;
    if ([newURL isEqualToString:oldURL]) return;
    NSString *problem = nil;
    NSDictionary *config = [[APFPrefs shared].requestHook isKindOfClass:NSDictionary.class] ? [APFPrefs shared].requestHook : @{};
    NSMutableArray *urls = [NSMutableArray array];
    if ([config[@"urls"] isKindOfClass:NSArray.class]) for (id u in config[@"urls"]) if ([u isKindOfClass:NSString.class]) [urls addObject:u];
    if (![APFJSONTool isValidHTTPURL:newURL]) problem = @"URL không hợp lệ. Hãy nhập URL đầy đủ bắt đầu bằng http:// hoặc https://.";
    else if ([urls containsObject:newURL]) problem = @"URL này đã có trong danh sách.";
    if (problem) { [self showAlert:@"Không đổi được URL" message:problem]; return; }
    NSUInteger index = [urls indexOfObject:oldURL];
    if (index == NSNotFound) [urls addObject:newURL]; else urls[index] = newURL;
    APFPrefs *prefs = [APFPrefs shared];
    prefs.requestHook = @{ @"urls": urls };
    [prefs save];   // Hot Reload: the attached agent now watches the new URL.
    APFHookStore *store = [APFHookStore shared];
    [store renameURL:oldURL to:newURL];
    self.url = newURL;
    _entry = [store entryForURL:newURL create:YES];
    [store saveNow];
    _responseSummary.text = @"Chưa gửi request nào.";
    _responseSummary.textColor = UIColor.secondaryLabelColor;
    [_responseBody setText:@"" formatJSON:NO];
    _responseHeaders.text = @"";
    [self refreshState];
    [APFAgentToolBridge sendCommand:@{ @"type": @"hook_resync" }];
}

- (void)copyCurlTapped {
    NSMutableString *curl = [NSMutableString stringWithFormat:@"curl -X %@ '%@'", _entry.method.length ? _entry.method : @"POST", self.url];
    NSDictionary *headers = [APFJSONTool headersFromText:_headersEditor.text];
    for (NSString *key in [headers.allKeys sortedArrayUsingSelector:@selector(caseInsensitiveCompare:)]) {
        NSString *value = [headers[key] stringByReplacingOccurrencesOfString:@"'" withString:@"'\\''"];
        [curl appendFormat:@" \\\n  -H '%@: %@'", key, value];
    }
    NSString *body = [_bodyEditor.text stringByReplacingOccurrencesOfString:@"'" withString:@"'\\''"];
    if (body.length) [curl appendFormat:@" \\\n  --data-raw '%@'", body];
    UIPasteboard.generalPasteboard.string = curl;
    [self showAlert:@"Đã sao chép" message:@"Lệnh cURL (gồm header xác thực) đã nằm trong clipboard. Đừng chia sẻ cho người khác."];
}

@end

#pragma mark - List

@implementation APFRequestHookController {
    NSMutableArray<NSString *> *_urls;
    id _storeObserver;
}

- (instancetype)init {
    return [super initWithStyle:UITableViewStyleInsetGrouped];
}

- (void)dealloc {
    if (_storeObserver) [[NSNotificationCenter defaultCenter] removeObserver:_storeObserver];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.title = @"Request Hook";
    self.tableView.backgroundColor = UIColor.systemGroupedBackgroundColor;
    self.tableView.keyboardDismissMode = UIScrollViewKeyboardDismissModeOnDrag;
    [APFHookStore shared];
    __weak typeof(self) weakSelf = self;
    _storeObserver = [[NSNotificationCenter defaultCenter] addObserverForName:APFHookStoreDidChangeNotification object:nil
        queue:NSOperationQueue.mainQueue usingBlock:^(__unused NSNotification *note) { [weakSelf.tableView reloadData]; }];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    if (self.navigationController.presentingViewController && self.navigationController.viewControllers.firstObject == self) {
        self.navigationItem.leftBarButtonItem = [[UIBarButtonItem alloc] initWithBarButtonSystemItem:UIBarButtonSystemItemClose
            target:self action:@selector(closeTapped)];
    }
    [self loadURLs];
    [APFAgentToolBridge sendCommand:@{ @"type": @"hook_resync" }];
    [self.tableView reloadData];
}

- (void)closeTapped { [self dismissViewControllerAnimated:YES completion:nil]; }

- (void)loadURLs {
    NSDictionary *config = [[APFPrefs shared].requestHook isKindOfClass:NSDictionary.class] ? [APFPrefs shared].requestHook : @{};
    NSMutableArray *urls = [NSMutableArray array];
    if ([config[@"urls"] isKindOfClass:NSArray.class]) {
        for (id value in config[@"urls"]) if ([value isKindOfClass:NSString.class] && [(NSString *)value length]) [urls addObject:value];
    }
    _urls = urls;
    for (NSString *url in _urls) [[APFHookStore shared] entryForURL:url create:YES];
}

- (void)persist {
    APFPrefs *prefs = [APFPrefs shared];
    prefs.requestHook = @{ @"urls": [_urls copy] };
    [prefs save];   // Hot Reload: an attached agent starts watching the URL immediately.
}

#pragma mark Table

- (NSInteger)numberOfSectionsInTableView:(UITableView *)tableView { return 3; }

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    if (section == 0) return 1;
    if (section == 1) return _urls.count ? (NSInteger)_urls.count : 1;
    return 2;
}

- (NSString *)tableView:(UITableView *)tableView titleForHeaderInSection:(NSInteger)section {
    return section == 1 ? @"URL đang theo dõi" : nil;
}

- (NSString *)tableView:(UITableView *)tableView titleForFooterInSection:(NSInteger)section {
    if (section == 2) return @"Khớp chính xác toàn bộ URL (gồm query). Áp dụng cho mọi URL/endpoint mà tiến trình Foody gửi. Request mẫu (kể cả header) được lưu trên máy nên mở lại app vẫn gửi lại được; mở một URL để “Sửa URL”. Vuốt trái một URL để xóa.";
    return nil;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
    UITableViewCell *cell = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleSubtitle reuseIdentifier:nil];
    if (indexPath.section == 0) {
        cell.selectionStyle = UITableViewCellSelectionStyleNone;
        BOOL attached = [APFAgentToolBridge isAttached];
        cell.textLabel.text = attached ? @"🟢 Agent đã kết nối" : @"🟠 Chưa Attach/Spawn Foody";
        cell.textLabel.font = [UIFont systemFontOfSize:15 weight:UIFontWeightSemibold];
        cell.detailTextLabel.text = @"1) Thêm URL  2) Thao tác trong app để app gửi request tới URL  3) Sửa body (có nút Toàn màn) rồi bấm Gửi — phản hồi hiện ngay. Mẫu đã lưu gửi lại được cả sau khi thoát app.";
        cell.detailTextLabel.numberOfLines = 0;
        cell.detailTextLabel.font = [UIFont systemFontOfSize:12];
        cell.detailTextLabel.textColor = UIColor.secondaryLabelColor;
        return cell;
    }
    if (indexPath.section == 1) {
        if (!_urls.count) {
            cell.selectionStyle = UITableViewCellSelectionStyleNone;
            cell.textLabel.text = @"Chưa có URL nào";
            cell.textLabel.textColor = UIColor.secondaryLabelColor;
            return cell;
        }
        NSString *url = _urls[indexPath.row];
        APFHookEntry *entry = [[APFHookStore shared] entryForURL:url create:YES];
        cell.textLabel.text = url;
        cell.textLabel.font = [UIFont monospacedSystemFontOfSize:11.5 weight:UIFontWeightMedium];
        cell.textLabel.numberOfLines = 3;
        cell.textLabel.lineBreakMode = NSLineBreakByCharWrapping;
        NSString *state;
        UIColor *color = UIColor.secondaryLabelColor;
        if (entry.sending) { state = @"Đang gửi…"; color = UIColor.systemBlueColor; }
        else if (entry.hasSample) { state = [NSString stringWithFormat:@"🟢 Đã có mẫu · %@ · %@%@", entry.method.length ? entry.method : @"?", [APFJSONTool clockText:entry.sampleAt], entry.editedBody ? @" · có bản sửa" : @""];
            if (entry.fromDisk) state = [state stringByAppendingString:@" · đã lưu"];
            color = UIColor.systemGreenColor; }
        else if (![APFAgentToolBridge isAttached]) state = @"Chưa attach";
        else { state = @"⏳ Đang chờ request mẫu từ app…"; color = UIColor.systemOrangeColor; }
        cell.detailTextLabel.text = state;
        cell.detailTextLabel.textColor = color;
        cell.detailTextLabel.font = [UIFont systemFontOfSize:12];
        cell.accessoryType = UITableViewCellAccessoryDisclosureIndicator;
        return cell;
    }
    cell.textLabel.font = [UIFont systemFontOfSize:15 weight:UIFontWeightSemibold];
    cell.textLabel.textColor = UIColor.systemBlueColor;
    cell.textLabel.text = indexPath.row == 0 ? @"＋ Thêm URL" : @"＋ Chọn từ URL app vừa gọi";
    return cell;
}

- (BOOL)tableView:(UITableView *)tableView canEditRowAtIndexPath:(NSIndexPath *)indexPath {
    return indexPath.section == 1 && _urls.count > 0;
}

- (void)tableView:(UITableView *)tableView commitEditingStyle:(UITableViewCellEditingStyle)editingStyle forRowAtIndexPath:(NSIndexPath *)indexPath {
    if (editingStyle != UITableViewCellEditingStyleDelete || indexPath.section != 1 || indexPath.row >= (NSInteger)_urls.count) return;
    NSString *url = _urls[indexPath.row];
    UIAlertController *confirm = [UIAlertController alertControllerWithTitle:@"Xóa URL?"
        message:[NSString stringWithFormat:@"Request mẫu và bản sửa body đã lưu của URL này cũng bị xóa:\n%@", url] preferredStyle:UIAlertControllerStyleAlert];
    [confirm addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    __weak typeof(self) weakSelf = self;
    [confirm addAction:[UIAlertAction actionWithTitle:@"Xóa" style:UIAlertActionStyleDestructive handler:^(__unused UIAlertAction *a) {
        APFRequestHookController *s = weakSelf;
        if (!s) return;
        [s->_urls removeObject:url];
        [[APFHookStore shared] removeURL:url];
        [s persist];
        [s.tableView reloadData];
    }]];
    [self presentViewController:confirm animated:YES completion:nil];
}

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)indexPath {
    [tableView deselectRowAtIndexPath:indexPath animated:YES];
    if (indexPath.section == 1 && indexPath.row < (NSInteger)_urls.count) {
        APFRequestHookEditorController *editor = [[APFRequestHookEditorController alloc] init];
        editor.url = _urls[indexPath.row];
        [self.navigationController pushViewController:editor animated:YES];
    } else if (indexPath.section == 2 && indexPath.row == 0) {
        [self promptForURL];
    } else if (indexPath.section == 2 && indexPath.row == 1) {
        __weak typeof(self) weakSelf = self;
        APFRecentURLPicker *picker = [[APFRecentURLPicker alloc] initWithKind:@"request" onSelect:^(NSString *url) { [weakSelf addURL:url]; }];
        [self.navigationController pushViewController:picker animated:YES];
    }
}

- (void)promptForURL {
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"Thêm URL"
        message:@"Nhập URL đầy đủ, khớp chính xác từng ký tự (gồm query). Sau khi thêm, hãy thao tác trong app để app gửi request tới URL này."
        preferredStyle:UIAlertControllerStyleAlert];
    [alert addTextFieldWithConfigurationHandler:^(UITextField *field) {
        field.placeholder = @"https://example.com/api/orders?page=1";
        field.keyboardType = UIKeyboardTypeURL;
        field.autocapitalizationType = UITextAutocapitalizationTypeNone;
        field.autocorrectionType = UITextAutocorrectionTypeNo;
        field.clearButtonMode = UITextFieldViewModeWhileEditing;
    }];
    [alert addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    __weak typeof(self) weakSelf = self;
    [alert addAction:[UIAlertAction actionWithTitle:@"Thêm" style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *a) {
        NSString *value = [alert.textFields.firstObject.text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
        [weakSelf addURL:value];
    }]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)addURL:(NSString *)value {
    NSString *url = [value isKindOfClass:NSString.class] ? [value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet] : @"";
    NSString *problem = nil;
    if (![APFJSONTool isValidHTTPURL:url]) problem = @"URL không hợp lệ. Hãy nhập URL đầy đủ bắt đầu bằng http:// hoặc https://.";
    else if ([_urls containsObject:url]) problem = @"URL này đã có trong danh sách.";
    else if (_urls.count >= APFHookMaxURLs) problem = @"Chỉ theo dõi tối đa 32 URL; hãy xóa bớt URL không dùng.";
    if (problem) {
        UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"Không thêm được" message:problem preferredStyle:UIAlertControllerStyleAlert];
        [alert addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleDefault handler:nil]];
        [self presentViewController:alert animated:YES completion:nil];
        return;
    }
    [_urls addObject:url];
    [[APFHookStore shared] entryForURL:url create:YES];
    [self persist];
    [self.tableView reloadData];
}

@end
