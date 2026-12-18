#import "TestViewController.h"
#import "APFCompactCheck.h"
#import "FridaController.h"
#import "APFJSONEditorKit.h"
#import "APFPrefs.h"
#import "APFMenu.h"
#import "APFLogManager.h"
#import "APFLogViewerController.h"
#import "APFOperationMonitor.h"
#import "APFWebSocketClient.h"
#include <float.h>

// Shared direction palette follows the eight-sector order emitted by the agent.
static NSString *APFOrderDirectionText(NSDictionary *item) {
    NSDictionary *d=[item[@"direction"] isKindOfClass:NSDictionary.class]?item[@"direction"]:nil;
    return [d[@"directionText"] isKindOfClass:NSString.class]?d[@"directionText"]:@"Chưa rõ hướng";
}
static UIColor *APFOrderDirectionColor(NSDictionary *item) {
    NSDictionary *d=[item[@"direction"] isKindOfClass:NSDictionary.class]?item[@"direction"]:nil;
    if(![d[@"directionIndex"] isKindOfClass:NSNumber.class])return UIColor.secondaryLabelColor;
    NSInteger index=[d[@"directionIndex"] integerValue];
    static const unsigned int colors[]={0x3b82f6,0x06b6d4,0x22c55e,0x84a52a,0xf59e0b,0xef4444,0xa855f7,0xec4899};
    if(index<0||index>=8)return UIColor.secondaryLabelColor;
    unsigned int rgb=colors[index];return [UIColor colorWithRed:((rgb>>16)&255)/255.0 green:((rgb>>8)&255)/255.0 blue:(rgb&255)/255.0 alpha:1];
}

@interface TestViewController () <UITextFieldDelegate, UIGestureRecognizerDelegate>
@property (nonatomic, strong) UITextView *logView;
@property (nonatomic, strong) UIButton *attachBtn;
@property (nonatomic, strong) UIButton *startBtn;
@property (nonatomic, strong) UIButton *clearBtn;
@property (nonatomic, strong) UIButton *exportBtn;
@property (nonatomic, strong) UIButton *viewerBtn;
@property (nonatomic, strong) UILabel *statusLbl;
@property (nonatomic, strong) UIView *statusDot;
@property (nonatomic, strong) UIScrollView *mainScrollView;
@property (nonatomic, strong) UIStackView *mainStack;
@property (nonatomic, copy) NSString *lastLocalLogLine;
@property (nonatomic, strong) NSDate *lastLocalLogDate;
@property (nonatomic, assign) NSUInteger suppressedDuplicateLogs;
@property (nonatomic, strong) NSMutableArray<NSString *> *logLines;
@property (nonatomic, strong) NSTimer *statusCheckTimer;
@property (nonatomic, assign) unsigned long long lastJsLogSize;
@property (nonatomic, assign) unsigned long long lastAppLogSize;
@property (nonatomic, assign) BOOL lastFoodyRunning;
@property (nonatomic, assign) BOOL isAttaching;          // FIX: đang attach -> timer không đụng vào nút
@property (nonatomic, assign) BOOL statusCheckInFlight;  // FIX: không chồng nhiều lần check
@property (nonatomic, assign) BOOL hadAttachedSession;   // chỉ tự kết nối lại nếu đã từng attach trong phiên này
@property (nonatomic, assign) BOOL autoReconnectSuppressed;   // người dùng bấm Dừng hoặc chủ động Detach
@property (nonatomic, assign) BOOL autoReconnectCircuitOpen;  // ngắt mạch sau nhiều lần lỗi liên tiếp
@property (nonatomic, assign) BOOL autoReconnectInFlight;
@property (nonatomic, assign) NSUInteger autoReconnectAttempts;
@property (nonatomic, strong) NSTimer *autoReconnectTimer;
@property (nonatomic, assign) BOOL logRedrawPending;
@property (nonatomic, strong) UISegmentedControl *modeControl;
@property (nonatomic, strong) UISwitch *modeAutoSwitch;
@property (nonatomic, strong) UILabel *modeAutoTitleLabel;
@property (nonatomic, strong) UILabel *modeStatusLabel;
@property (nonatomic, strong) UISegmentedControl *serverMethodControl;
@property (nonatomic, strong) UILabel *serverMethodNote;
@property (nonatomic, strong) UITextField *radiusField;
@property (nonatomic, strong) UILabel *radiusUnitLabel;
@property (nonatomic, strong) UIRefreshControl *orderRefreshControl;
@property (nonatomic, strong) UIStackView *orderCardsStack;
@property (nonatomic, strong) UILabel *orderListStatusLabel;
@property (nonatomic, strong) UISegmentedControl *orderSortControl;
@property (nonatomic, strong) NSMutableArray<NSDictionary *> *visibleOrderItems;
@property (nonatomic, strong) NSArray<NSDictionary *> *renderedOrderItems;
@property (nonatomic, copy) NSString *visibleOrderMode;
@property (nonatomic, strong) NSMutableDictionary<NSString *, NSString *> *manualPickStatus;
@property (nonatomic, strong) NSMutableSet<NSString *> *selectedClusterIDs;
@property (nonatomic, strong) NSMutableSet<NSString *> *selectedSingleIDs;
@property (nonatomic, strong) UIButton *singleSelectAll;
@property (nonatomic, strong) UIStackView *singleFooter;
@property (nonatomic, strong) UILabel *singleTotals;
@property (nonatomic, strong) UIButton *singleBatchButton;
@property (nonatomic, strong) NSLayoutConstraint *scrollFullBottom;
@property (nonatomic, strong) NSLayoutConstraint *scrollFooterBottom;
@property (nonatomic, strong) NSArray<NSDictionary *> *clusterRecommendationItems;
@property (nonatomic, strong) UIStackView *clusterRecommendationStack;
@property (nonatomic, strong) CAGradientLayer *heroGradientLayer;
@property (nonatomic, weak) UIView *classicHeroCard;
@property (nonatomic, assign) BOOL didShowHomeIntro;
@property (nonatomic, strong) UIActivityIndicatorView *orderLoadingIndicator;
@property (nonatomic, assign) NSUInteger orderRefreshRequest;
@property (nonatomic, assign) BOOL orderRenderScheduled;
@property (nonatomic, assign) BOOL orderCardBuilding;
@property (nonatomic, assign) BOOL orderNeedsAnotherRender;
@property (nonatomic, assign) NSUInteger orderRenderGeneration;
@property (nonatomic, assign) NSUInteger orderScheduleToken;
@property (nonatomic, strong) NSArray<NSDictionary *> *lastRenderedRecommendations;
@property (nonatomic, copy) NSString *lastRenderedRecommendationMode;
@property (nonatomic, assign) BOOL lastRenderedRecommendationAuto;
@property (nonatomic, assign) BOOL recommendationCacheValid;
@property (nonatomic, assign) BOOL orderScreenVisible;
@property (nonatomic, copy) NSArray<NSArray *> *renderedCardKeys;
@property (nonatomic, copy) NSArray<NSArray *> *pendingCardKeys;
@property (nonatomic, strong) NSMutableDictionary<NSNumber *, UIView *> *pendingReusedCards;
@property (nonatomic, strong) NSMutableDictionary<NSString *, NSMutableArray<NSNumber *> *> *reusableCardIndexes;
@property (nonatomic, strong) APFWebSocketClient *wsClient;
@property (nonatomic, strong) UILabel *wsStatusLabel;
@property (nonatomic, strong) UILabel *wsLastEventLabel;
@property (nonatomic, strong) UIButton *wsConnectButton;
@property (nonatomic, strong) UISegmentedControl *wsReceiveModeControl;
@property (nonatomic, strong) UILabel *wsReceiveModeLabel;
@property (nonatomic, strong) UISwitch *wsAutoSendSwitch;
@property (nonatomic, strong) NSMutableArray<NSArray<NSNumber *> *> *wsPendingConfirmBatches;
@property (nonatomic, assign) BOOL wsConfirmAlertVisible;
@property (nonatomic, assign) BOOL wsConfirmRetryScheduled;
- (UILabel *)makeControlLabel:(NSString *)text size:(CGFloat)size weight:(UIFontWeight)weight color:(UIColor *)color;
- (void)updateHeroGradient;
- (BOOL)autoReconnectAllowed;
- (NSTimeInterval)autoReconnectBackoffSeconds;
- (void)cancelAutoReconnect;
- (void)scheduleAutoReconnect:(NSString *)trigger;
- (void)scheduleAutoReconnect:(NSString *)trigger delay:(NSTimeInterval)delay;
- (void)resumeAutoReconnectNow;
- (void)autoReconnectTimerFired:(NSTimer *)timer;
- (void)performAutoReconnectAttempt;
@end

@implementation TestViewController

#pragma mark - Paths

- (NSString *)appLogFilePath {
    NSArray *docs = NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES);
    return [docs[0] stringByAppendingPathComponent:@"app_lifecycle.log"];
}

- (NSString *)jsLogFilePath {
    NSArray *paths = @[
        @"/var/mobile/Library/Caches/autopick.log",
        @"/tmp/autopick.log",
    ];
    NSFileManager *fm = [NSFileManager defaultManager];
    for (NSString *p in paths) {
        if ([fm fileExistsAtPath:p]) return p;
    }
    return paths[0];
}

- (void)clearAllLogFiles {
    NSFileManager *fm = [NSFileManager defaultManager];
    [fm removeItemAtPath:[self appLogFilePath] error:nil];
    [fm removeItemAtPath:@"/var/mobile/Library/Caches/autopick.log" error:nil];
    [fm removeItemAtPath:@"/tmp/autopick.log" error:nil];
    self.lastJsLogSize = 0;
    self.lastAppLogSize = 0;
}

#pragma mark - Tail read

- (NSArray<NSString *> *)readNewLinesFromPath:(NSString *)path
                                     lastSize:(unsigned long long *)lastSize {
    NSFileManager *fm = [NSFileManager defaultManager];
    if (![fm fileExistsAtPath:path]) return @[];

    NSDictionary *attrs = [fm attributesOfItemAtPath:path error:nil];
    unsigned long long size = [attrs fileSize];
    if (size < *lastSize) *lastSize = 0;
    if (size == *lastSize) return @[];

    NSFileHandle *fh = [NSFileHandle fileHandleForReadingAtPath:path];
    if (!fh) return @[];
    @try { [fh seekToFileOffset:*lastSize]; }
    @catch (NSException *e) { [fh closeFile]; *lastSize = 0; return @[]; }
    NSData *data = [fh readDataToEndOfFile];
    [fh closeFile];
    *lastSize = size;

    if (!data || data.length == 0) return @[];
    NSString *str = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    if (!str) return @[];

    NSMutableArray *result = [NSMutableArray array];
    for (NSString *l in [str componentsSeparatedByString:@"\n"]) {
        if (l.length > 0) [result addObject:l];
    }
    return result;
}

- (void)reloadLogFromFiles {
    NSArray *jsLines = [self readNewLinesFromPath:[self jsLogFilePath]
                                         lastSize:&_lastJsLogSize];
    NSArray *appLines = [self readNewLinesFromPath:[self appLogFilePath]
                                          lastSize:&_lastAppLogSize];

    NSMutableArray *newLines = [NSMutableArray array];
    [newLines addObjectsFromArray:appLines];
    [newLines addObjectsFromArray:jsLines];

    if (newLines.count == 0) return;

    [self.logLines addObjectsFromArray:newLines];
    if (self.logLines.count > 1000) {
        NSRange r = NSMakeRange(0, self.logLines.count - 1000);
        [self.logLines removeObjectsInRange:r];
    }
    [self scheduleLogRedraw];
}

- (void)scheduleLogRedraw {
    if (!self.logView || self.logView.hidden || !self.logView.window || self.logRedrawPending) return;
    self.logRedrawPending = YES;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.15 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        self.logRedrawPending = NO;
        [self redrawLogView];
    });
}

- (void)redrawLogView {
    if (!self.logView) return;
    BOOL wasAtBottom = (self.logView.contentOffset.y + self.logView.bounds.size.height >= self.logView.contentSize.height - 28.0);
    NSMutableString *text = [NSMutableString string];
    NSUInteger start = self.logLines.count > 300 ? self.logLines.count - 300 : 0;
    for (NSUInteger i = start; i < self.logLines.count; i++) {
        [text appendString:self.logLines[i]];
        [text appendString:@"\n"];
    }
    self.logView.text = text;
    if (wasAtBottom && self.logView.text.length > 0) {
        NSRange range = NSMakeRange(self.logView.text.length - 1, 1);
        [self.logView scrollRangeToVisible:range];
    }
}

#pragma mark - Status check

- (void)checkFoodyStatus {
    if (self.isAttaching || self.statusCheckInFlight) return;
    FridaController *frida = [FridaController shared];
    if (![frida isStartupReady]) {
        BOOL preparing = [frida isStartupPreparing];
        self.attachBtn.enabled = !preparing;
        self.attachBtn.backgroundColor = preparing ? UIColor.systemGrayColor : UIColor.systemRedColor;
        [self.attachBtn setTitle:(preparing ? @"⏳ KIỂM TRA" : @"↻ THỬ LẠI")
                        forState:UIControlStateNormal];
        self.statusLbl.text = [frida startupStatusMessage];
        self.statusLbl.textColor = preparing ? UIColor.secondaryLabelColor : UIColor.systemRedColor;
        self.statusDot.backgroundColor = preparing ? UIColor.systemOrangeColor : UIColor.systemRedColor;
        return;
    }
    self.statusCheckInFlight = YES;
    __weak typeof(self) ws = self;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        // Đã attach thì không enumerate process nữa: mất session được báo bằng signal "detached" của Frida.
        BOOL attached = [[FridaController shared] isAttached];
        BOOL running = attached ? YES : [[FridaController shared] isFoodyRunning];
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(ws) self = ws;
            if (!self) return;
            self.statusCheckInFlight = NO;
            if (self.isAttaching) return;
            if (![[FridaController shared] isStartupReady]) {
                [self checkFoodyStatus];
                return;
            }
            if (attached) {
                self.attachBtn.enabled = NO;
                self.attachBtn.backgroundColor = [UIColor systemGrayColor];
                [self.attachBtn setTitle:@"✓ Đã attach" forState:UIControlStateNormal];
                self.statusLbl.text = @"Đang chạy · vào Foody Free-Pick";
                self.statusLbl.textColor = [UIColor systemGreenColor];
                self.statusDot.backgroundColor = UIColor.systemGreenColor;
            } else if (running) {
                self.attachBtn.enabled = YES;
                self.attachBtn.backgroundColor = [UIColor systemIndigoColor];
                [self.attachBtn setTitle:@"↗ ATTACH" forState:UIControlStateNormal];
                self.statusLbl.text = @"Foody đang mở · bấm ATTACH để kết nối";
                self.statusLbl.textColor = [UIColor systemIndigoColor];
                self.statusDot.backgroundColor = UIColor.systemBlueColor;
            } else {
                self.attachBtn.enabled = YES;
                self.attachBtn.backgroundColor = [UIColor systemBlueColor];
                [self.attachBtn setTitle:@"＋ SPAWN" forState:UIControlStateNormal];
                self.statusLbl.text = @"Sẵn sàng khởi chạy Foody";
                self.statusLbl.textColor = [UIColor secondaryLabelColor];
                self.statusDot.backgroundColor = UIColor.systemOrangeColor;
            }

            if (self.lastFoodyRunning && !running) {
                [self appendLocalLog:@"🛑 Phát hiện Foody đã đóng"];
                [[APFLogManager sharedManager] logWarning:@"FRIDA.FOODY_PROCESS_GONE"
                    message:@"Phát hiện tiến trình Foody không còn chạy"
                    source:@"FRIDA_HOST"
                    context:@{@"had_attached_session": @(self.hadAttachedSession)}];
                if (self.hadAttachedSession) [self scheduleAutoReconnect:@"process_gone"];
            }
            self.lastFoodyRunning = running;
        });
    });
}

#pragma mark - Lifecycle

- (void)viewDidLoad {
    [super viewDidLoad];
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(apfLogEventDidAppend:) name:APFLogManagerDidAppendEventNotification object:nil];
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(foodyStartupDidFinish:)
                                                 name:APFFoodyStartupDidFinishNotification object:nil];
    self.title = @"Đơn hàng";
    self.logLines = [NSMutableArray array];
    self.manualPickStatus = [NSMutableDictionary dictionary];
    self.selectedClusterIDs = [NSMutableSet set];
    self.selectedSingleIDs = [NSMutableSet set];
    self.clusterRecommendationItems = @[];
    // Preserve existing logs across launches; only the explicit Clear action removes them.
    self.view.backgroundColor = [UIColor systemGroupedBackgroundColor];
    [self buildUI];
    [self wireFrida];
    [self setupWebSocket];

    self.statusCheckTimer = [NSTimer scheduledTimerWithTimeInterval:2.0
                                                              target:self
                                                            selector:@selector(checkFoodyStatus)
                                                            userInfo:nil repeats:YES];
    [[NSRunLoop currentRunLoop] addTimer:self.statusCheckTimer forMode:NSRunLoopCommonModes];
    [self checkFoodyStatus];

    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(reloadLogFromFiles)
                                                 name:@"LogUpdated" object:nil];
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(appBecameActive)
                                                 name:@"AppBecameActive" object:nil];
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(prefsDidChange:)
                                                 name:APFPrefsDidChangeNotification object:nil];

    [[APFPrefs shared] load];
    [self refreshModeControls];
    [self renderVisibleOrderItems];

    [self reloadLogFromFiles];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    self.orderScreenVisible=YES;
    [self refreshModeControls];
    [self renderVisibleOrderItems];
}

- (void)prefsDidChange:(NSNotification *)notification {
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{ [self refreshModeControls]; });
        return;
    }
    [self refreshModeControls];
}

- (void)viewDidDisappear:(BOOL)animated {
    [super viewDidDisappear:animated];
    self.orderScreenVisible=NO;
    self.orderRenderScheduled=NO;
    self.orderCardBuilding=NO;
    self.orderNeedsAnotherRender=NO;
    ++self.orderScheduleToken;
    ++self.orderRenderGeneration;
    self.pendingCardKeys=nil;
    self.pendingReusedCards=nil;
    self.reusableCardIndexes=nil;
}

- (void)foodyStartupDidFinish:(NSNotification *)notification {
    [self appendLocalLog:[[FridaController shared] startupStatusMessage]];
    if (self.hadAttachedSession && ![[FridaController shared] isAttached])
        [self scheduleAutoReconnect:@"startup_finished"];
    [self checkFoodyStatus];
}

- (void)appBecameActive {
    [self appendLocalLog:@"▶️ App active"];
    [self reloadLogFromFiles];
    // Chỉ thử lại khi phiên này từng attach: cold launch không tự mở Foody.
    if (self.hadAttachedSession && ![[FridaController shared] isAttached])
        [self resumeAutoReconnectNow];
    [self.wsClient ensureConnected];
    [self presentNextWebSocketConfirmationIfNeeded];
    [self checkFoodyStatus];
}

#pragma mark - Auto reconnect (Build 161)

- (BOOL)autoReconnectAllowed {
    if (![APFPrefs shared].autoReconnect) return NO;
    if (self.autoReconnectSuppressed || self.autoReconnectCircuitOpen) return NO;
    if (self.autoReconnectInFlight || self.isAttaching) return NO;
    if (![[FridaController shared] isStartupReady]) return NO;
    if ([[FridaController shared] isAttached]) return NO;
    return YES;
}

- (NSTimeInterval)autoReconnectBackoffSeconds {
    static const NSTimeInterval delays[] = { 1, 2, 4, 8, 15 };
    NSUInteger index = MIN(self.autoReconnectAttempts, (NSUInteger)4);
    return delays[index];
}

- (void)cancelAutoReconnect {
    [self.autoReconnectTimer invalidate];
    self.autoReconnectTimer = nil;
}

- (void)scheduleAutoReconnect:(NSString *)trigger {
    [self scheduleAutoReconnect:trigger delay:-1];
}

- (void)scheduleAutoReconnect:(NSString *)trigger delay:(NSTimeInterval)delay {
    if (![self autoReconnectAllowed]) return;
    if (self.autoReconnectTimer || self.autoReconnectInFlight) return;
    NSTimeInterval wait = delay >= 0 ? delay : [self autoReconnectBackoffSeconds];
    NSUInteger nextAttempt = self.autoReconnectAttempts + 1;
    BOOL notifyUser = [trigger isEqualToString:@"session_detached"] || [trigger isEqualToString:@"process_gone"];
    [self appendLocalLog:[NSString stringWithFormat:@"↻ Auto-reattach sẽ thử lần %lu sau %.0fs (%@)",
        (unsigned long)nextAttempt, wait, trigger]];
    [[APFLogManager sharedManager] logInfo:@"FRIDA.AUTO_REATTACH_SCHEDULED"
        message:[NSString stringWithFormat:@"Lên lịch tự kết nối lại Foody (lần %lu, sau %.0fs)", (unsigned long)nextAttempt, wait]
        source:@"FRIDA_HOST"
        context:@{@"trigger": trigger ?: @"unknown", @"attempt": @(nextAttempt), @"delay_seconds": @(wait)}];
    if (notifyUser) {
        [APFMenu showSystemNotification:@"Foody đã đóng"
            body:@"AutoPick sẽ tự kết nối lại. Mở AutoPick để kết nối ngay."
            id:@"apf-auto-reattach-pending"];
    }
    self.autoReconnectTimer = [NSTimer scheduledTimerWithTimeInterval:MAX(wait, 0.1)
                                                               target:self
                                                             selector:@selector(autoReconnectTimerFired:)
                                                             userInfo:trigger repeats:NO];
    [[NSRunLoop mainRunLoop] addTimer:self.autoReconnectTimer forMode:NSRunLoopCommonModes];
}

- (void)resumeAutoReconnectNow {
    if (![self autoReconnectAllowed]) return;
    [self cancelAutoReconnect];
    [self scheduleAutoReconnect:@"returned_to_app" delay:0.1];
}

- (void)autoReconnectTimerFired:(__unused NSTimer *)timer {
    self.autoReconnectTimer = nil;
    [self performAutoReconnectAttempt];
}

- (void)performAutoReconnectAttempt {
    if (![self autoReconnectAllowed]) return;
    self.autoReconnectInFlight = YES;
    self.autoReconnectAttempts += 1;
    NSUInteger attempt = self.autoReconnectAttempts;
    [self appendLocalLog:[NSString stringWithFormat:@"⏳ Auto-reattach lần %lu/5...", (unsigned long)attempt]];
    [[APFLogManager sharedManager] logInfo:@"FRIDA.AUTO_REATTACH_ATTEMPT"
        message:[NSString stringWithFormat:@"Đang tự Spawn/Attach lại Foody (lần %lu)", (unsigned long)attempt]
        source:@"FRIDA_HOST" context:@{@"attempt": @(attempt)}];
    __block UIBackgroundTaskIdentifier bgTask = UIBackgroundTaskInvalid;
    bgTask = [UIApplication.sharedApplication beginBackgroundTaskWithExpirationHandler:^{
        if (bgTask != UIBackgroundTaskInvalid) {
            [UIApplication.sharedApplication endBackgroundTask:bgTask];
            bgTask = UIBackgroundTaskInvalid;
        }
    }];
    __weak typeof(self) ws = self;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSError *error = nil;
        BOOL ok = [[FridaController shared] spawnAndAttach:&error];
        dispatch_async(dispatch_get_main_queue(), ^{
            if (bgTask != UIBackgroundTaskInvalid) {
                [UIApplication.sharedApplication endBackgroundTask:bgTask];
                bgTask = UIBackgroundTaskInvalid;
            }
            __strong typeof(ws) self = ws;
            if (!self) return;
            self.autoReconnectInFlight = NO;
            if (ok) {
                self.autoReconnectAttempts = 0;
                self.autoReconnectCircuitOpen = NO;
                self.hadAttachedSession = YES;
                [self appendLocalLog:@"✅ Auto-reattach thành công"];
                [[APFLogManager sharedManager] logSuccess:@"FRIDA.AUTO_REATTACH_SUCCEEDED"
                    message:@"Đã tự kết nối lại Foody" source:@"FRIDA_HOST" context:@{@"attempt": @(attempt)}];
                [self pushPrefsToJS];
                [APFMenu showSystemNotification:@"Đã kết nối lại Foody"
                    body:@"AutoPick đã tự Spawn/Attach lại thành công."
                    id:@"apf-auto-reattach-ok"];
            } else {
                NSString *message = error.localizedDescription ?: @"Lỗi không rõ";
                [self appendLocalLog:[NSString stringWithFormat:@"❌ Auto-reattach lần %lu thất bại: %@",
                    (unsigned long)attempt, message]];
                [[APFLogManager sharedManager] logWarning:@"FRIDA.AUTO_REATTACH_FAILED"
                    message:[NSString stringWithFormat:@"Tự kết nối lại thất bại: %@", message]
                    source:@"FRIDA_HOST" context:@{@"attempt": @(attempt), @"reason": message}];
                if (attempt >= 5) {
                    self.autoReconnectCircuitOpen = YES;
                    [self appendLocalLog:@"⚠️ Auto-reattach tạm dừng sau 5 lần lỗi liên tiếp. Mở Foody rồi bấm ATTACH."];
                    [[APFLogManager sharedManager] logError:@"FRIDA.AUTO_REATTACH_CIRCUIT_OPEN"
                        message:@"Ngắt mạch auto-reattach sau 5 lần lỗi liên tiếp" source:@"FRIDA_HOST"
                        context:@{@"attempt": @(attempt)}];
                    [APFMenu showSystemNotification:@"Không thể tự kết nối lại"
                        body:@"Đã thử 5 lần. Mở Foody rồi bấm ATTACH trong AutoPick."
                        id:@"apf-auto-reattach-open"];
                } else {
                    [self scheduleAutoReconnect:@"retry"];
                }
            }
            [self checkFoodyStatus];
        });
    });
}

- (void)buildUI {
    self.mainScrollView = [[UIScrollView alloc] init];
    self.mainScrollView.translatesAutoresizingMaskIntoConstraints = NO;
    self.mainScrollView.alwaysBounceVertical = YES;
    self.mainScrollView.keyboardDismissMode = UIScrollViewKeyboardDismissModeInteractive;
    self.orderRefreshControl = [[UIRefreshControl alloc] init];
    [self.orderRefreshControl addTarget:self action:@selector(refreshOrdersPulled) forControlEvents:UIControlEventValueChanged];
    [self.mainScrollView addSubview:self.orderRefreshControl];
    [self.view addSubview:self.mainScrollView];
    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    self.scrollFullBottom=[self.mainScrollView.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor];
    [NSLayoutConstraint activateConstraints:@[
        [self.mainScrollView.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [self.mainScrollView.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.mainScrollView.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        self.scrollFullBottom
    ]];

    self.singleFooter=[UIStackView new];self.singleFooter.axis=UILayoutConstraintAxisVertical;self.singleFooter.spacing=6;self.singleFooter.layoutMargins=UIEdgeInsetsMake(8,16,8,16);self.singleFooter.layoutMarginsRelativeArrangement=YES;self.singleFooter.backgroundColor=UIColor.secondarySystemGroupedBackgroundColor;self.singleFooter.translatesAutoresizingMaskIntoConstraints=NO;self.singleFooter.hidden=YES;
    self.singleTotals=[self makeControlLabel:@"" size:12 weight:UIFontWeightSemibold color:UIColor.labelColor];self.singleTotals.numberOfLines=0;[self.singleFooter addArrangedSubview:self.singleTotals];
    UIStackView *footerButtons=[UIStackView new];footerButtons.axis=UILayoutConstraintAxisHorizontal;footerButtons.spacing=8;
    UIButton *clearSelection=[self makeButton:@"Bỏ chọn" color:UIColor.systemGrayColor];[clearSelection addTarget:self action:@selector(clearSingleSelection) forControlEvents:UIControlEventTouchUpInside];[footerButtons addArrangedSubview:clearSelection];
    self.singleBatchButton=[self makeButton:@"PICK BATCH" color:UIColor.systemBlueColor];[self.singleBatchButton addTarget:self action:@selector(pickSelectedSingles) forControlEvents:UIControlEventTouchUpInside];[footerButtons addArrangedSubview:self.singleBatchButton];[self.singleFooter addArrangedSubview:footerButtons];[self.view addSubview:self.singleFooter];
    [NSLayoutConstraint activateConstraints:@[[self.singleFooter.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],[self.singleFooter.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],[self.singleFooter.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor]]];
    self.scrollFooterBottom=[self.mainScrollView.bottomAnchor constraintEqualToAnchor:self.singleFooter.topAnchor];

    UIView *content = [[UIView alloc] init];
    content.translatesAutoresizingMaskIntoConstraints = NO;
    [self.mainScrollView addSubview:content];
    [NSLayoutConstraint activateConstraints:@[
        [content.topAnchor constraintEqualToAnchor:self.mainScrollView.contentLayoutGuide.topAnchor],
        [content.bottomAnchor constraintEqualToAnchor:self.mainScrollView.contentLayoutGuide.bottomAnchor],
        [content.leadingAnchor constraintEqualToAnchor:self.mainScrollView.contentLayoutGuide.leadingAnchor],
        [content.trailingAnchor constraintEqualToAnchor:self.mainScrollView.contentLayoutGuide.trailingAnchor],
        [content.widthAnchor constraintEqualToAnchor:self.mainScrollView.frameLayoutGuide.widthAnchor]
    ]];

    self.mainStack = [[UIStackView alloc] init];
    self.mainStack.translatesAutoresizingMaskIntoConstraints = NO;
    self.mainStack.axis = UILayoutConstraintAxisVertical;
    self.mainStack.alignment = UIStackViewAlignmentFill;
    self.mainStack.distribution = UIStackViewDistributionFill;
    self.mainStack.spacing = 11.0;
    [content addSubview:self.mainStack];
    [NSLayoutConstraint activateConstraints:@[
        [self.mainStack.topAnchor constraintEqualToAnchor:content.topAnchor constant:12],
        [self.mainStack.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:16],
        [self.mainStack.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-16],
        [self.mainStack.bottomAnchor constraintEqualToAnchor:content.bottomAnchor constant:-20]
    ]];

    // Build 149 visual identity retained; original AutoPick icon anchors the home hero.
    UIView *headerCard = [self cardView];
    headerCard.layer.cornerRadius = 18.0;
    self.classicHeroCard = headerCard;
    headerCard.layer.masksToBounds = YES;
    self.heroGradientLayer = [CAGradientLayer layer];
    self.heroGradientLayer.startPoint = CGPointMake(0, 0);
    self.heroGradientLayer.endPoint = CGPointMake(1, 1);
    [headerCard.layer insertSublayer:self.heroGradientLayer atIndex:0];
    UIStackView *headerStack = [[UIStackView alloc] init];
    headerStack.translatesAutoresizingMaskIntoConstraints = NO;
    headerStack.axis = UILayoutConstraintAxisVertical;
    headerStack.spacing = 7;
    UIImageView *originalIcon = [[UIImageView alloc] initWithImage:[UIImage imageNamed:@"AutoPickHomeLogo"]];
    originalIcon.translatesAutoresizingMaskIntoConstraints = NO;
    originalIcon.contentMode = UIViewContentModeScaleAspectFit;
    originalIcon.clipsToBounds = YES;
    originalIcon.layer.cornerRadius = 13.0;
    originalIcon.layer.borderWidth = 0.8;
    originalIcon.layer.borderColor = [UIColor colorWithWhite:1 alpha:.24].CGColor;
    originalIcon.isAccessibilityElement = YES;
    originalIcon.accessibilityLabel = @"Biểu tượng gốc AutoPick Pro";
    [NSLayoutConstraint activateConstraints:@[
        [originalIcon.widthAnchor constraintEqualToConstant:56],
        [originalIcon.heightAnchor constraintEqualToConstant:56]
    ]];
    UILabel *eyebrow = [[UILabel alloc] init];
    eyebrow.text = @"AutoPick Pro";
    eyebrow.font = [UIFont systemFontOfSize:11 weight:UIFontWeightSemibold];
    eyebrow.textColor = [UIColor colorWithWhite:1 alpha:.80];
    UILabel *title = [[UILabel alloc] init];
    title.text = @"Quản lý đơn hàng";
    title.font = [UIFont systemFontOfSize:21 weight:UIFontWeightBold];
    title.textColor = UIColor.whiteColor;
    title.adjustsFontForContentSizeCategory = YES;
    UILabel *subtitle = [[UILabel alloc] init];
    subtitle.text = @"Đơn hàng trực tiếp · thao tác nhanh";
    subtitle.font = [UIFont systemFontOfSize:12 weight:UIFontWeightMedium];
    subtitle.textColor = [UIColor colorWithWhite:1 alpha:.88];
    subtitle.numberOfLines = 2;
    UIStackView *heroText = [[UIStackView alloc] init];
    heroText.axis = UILayoutConstraintAxisVertical;
    heroText.spacing = 4;
    [heroText addArrangedSubview:eyebrow];
    [heroText addArrangedSubview:title];
    [heroText addArrangedSubview:subtitle];
    UIStackView *heroIdentity = [[UIStackView alloc] init];
    heroIdentity.axis = UILayoutConstraintAxisHorizontal;
    heroIdentity.alignment = UIStackViewAlignmentCenter;
    heroIdentity.spacing = 13;
    [heroIdentity addArrangedSubview:originalIcon];
    [heroIdentity addArrangedSubview:heroText];
    [headerStack addArrangedSubview:heroIdentity];
    [headerCard addSubview:headerStack];
    [NSLayoutConstraint activateConstraints:@[
        [headerStack.topAnchor constraintEqualToAnchor:headerCard.topAnchor constant:14],
        [headerStack.bottomAnchor constraintEqualToAnchor:headerCard.bottomAnchor constant:-14],
        [headerStack.leadingAnchor constraintEqualToAnchor:headerCard.leadingAnchor constant:14],
        [headerStack.trailingAnchor constraintEqualToAnchor:headerCard.trailingAnchor constant:-14]
    ]];
    [self.mainStack addArrangedSubview:headerCard];
    [self updateHeroGradient];

    // Connection state is a compact status panel, distinct from the Auto mode state.
    UIView *statusCard = [self cardView];
    UIStackView *statusStack = [[UIStackView alloc] init];
    statusStack.translatesAutoresizingMaskIntoConstraints = NO;
    statusStack.axis = UILayoutConstraintAxisHorizontal;
    statusStack.alignment = UIStackViewAlignmentCenter;
    statusStack.spacing = 11;
    self.statusDot = [[UIView alloc] init];
    self.statusDot.translatesAutoresizingMaskIntoConstraints = NO;
    self.statusDot.backgroundColor = UIColor.systemOrangeColor;
    self.statusDot.layer.cornerRadius = 5;
    [statusStack addArrangedSubview:self.statusDot];
    [NSLayoutConstraint activateConstraints:@[[self.statusDot.widthAnchor constraintEqualToConstant:10], [self.statusDot.heightAnchor constraintEqualToConstant:10]]];
    UIStackView *statusTextStack = [[UIStackView alloc] init];
    statusTextStack.axis = UILayoutConstraintAxisVertical;
    statusTextStack.spacing = 3;
    UILabel *statusCaption = [[UILabel alloc] init];
    statusCaption.text = @"KẾT NỐI FOODY / FRIDA";
    statusCaption.font = [UIFont systemFontOfSize:9 weight:UIFontWeightBold];
    statusCaption.textColor = UIColor.secondaryLabelColor;
    self.statusLbl = [[UILabel alloc] init];
    self.statusLbl.font = [UIFont systemFontOfSize:13 weight:UIFontWeightSemibold];
    self.statusLbl.textColor = UIColor.secondaryLabelColor;
    self.statusLbl.numberOfLines = 0;
    self.statusLbl.text = @"Đang kiểm tra trạng thái Foody…";
    [statusTextStack addArrangedSubview:statusCaption];
    [statusTextStack addArrangedSubview:self.statusLbl];
    [statusTextStack setContentCompressionResistancePriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisHorizontal];
    [statusStack addArrangedSubview:statusTextStack];
    UIView *statusSpacer = [[UIView alloc] init]; [statusStack addArrangedSubview:statusSpacer];
    self.attachBtn = [self makeButton:@"↗ ATTACH" color:UIColor.systemIndigoColor];
    self.attachBtn.translatesAutoresizingMaskIntoConstraints = NO;
    self.attachBtn.accessibilityLabel = @"Attach Foody";
    [self.attachBtn addTarget:self action:@selector(attachTapped) forControlEvents:UIControlEventTouchUpInside];
    [self.attachBtn addTarget:self action:@selector(classicPressDown:) forControlEvents:UIControlEventTouchDown];
    [self.attachBtn addTarget:self action:@selector(classicPressUp:) forControlEvents:UIControlEventTouchUpInside | UIControlEventTouchUpOutside | UIControlEventTouchCancel];
    [statusStack addArrangedSubview:self.attachBtn];
    [statusCard addSubview:statusStack];
    [NSLayoutConstraint activateConstraints:@[
        [statusStack.topAnchor constraintEqualToAnchor:statusCard.topAnchor constant:11],
        [statusStack.bottomAnchor constraintEqualToAnchor:statusCard.bottomAnchor constant:-11],
        [statusStack.leadingAnchor constraintEqualToAnchor:statusCard.leadingAnchor constant:15],
        [statusStack.trailingAnchor constraintEqualToAnchor:statusCard.trailingAnchor constant:-15],
        [self.attachBtn.widthAnchor constraintGreaterThanOrEqualToConstant:88],
        [self.attachBtn.heightAnchor constraintGreaterThanOrEqualToConstant:34]
    ]];
    [self.mainStack addArrangedSubview:statusCard];

    [self buildModeAndRadiusCard];
    [self buildWebSocketCard];

    // Order-first dashboard: put the live order feed immediately after mode selection.
    // Keep operational actions and secondary metrics below the list to reduce scrolling.
    [self buildOrderListCard];

    // Activity logs and utilities live in Settings; keep the dashboard order-focused.

    [self refreshModeControls];
}


- (void)updateHeroGradient {
    if (!self.heroGradientLayer || !self.mainStack.arrangedSubviews.count) return;
    BOOL dark = self.traitCollection.userInterfaceStyle == UIUserInterfaceStyleDark;
    UIColor *start = dark ? [UIColor colorWithRed:.055 green:.16 blue:.29 alpha:1] : [UIColor colorWithRed:.10 green:.34 blue:.66 alpha:1];
    UIColor *end = dark ? [UIColor colorWithRed:.025 green:.31 blue:.34 alpha:1] : [UIColor colorWithRed:.02 green:.52 blue:.57 alpha:1];
    self.heroGradientLayer.colors = @[(id)start.CGColor, (id)end.CGColor];
    UIView *hero = self.mainStack.arrangedSubviews.firstObject;
    self.heroGradientLayer.frame = hero.bounds;
}

- (void)traitCollectionDidChange:(UITraitCollection *)previousTraitCollection {
    [super traitCollectionDidChange:previousTraitCollection];
    if (@available(iOS 13.0,*)) {
        if ([self.traitCollection hasDifferentColorAppearanceComparedToTraitCollection:previousTraitCollection]) {
            dispatch_async(dispatch_get_main_queue(), ^{ [self updateHeroGradient]; });
        }
    }
}

- (void)viewDidLayoutSubviews {
    [super viewDidLayoutSubviews];
    if (self.mainStack.arrangedSubviews.count) self.heroGradientLayer.frame=self.mainStack.arrangedSubviews.firstObject.bounds;
}

- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    if (self.didShowHomeIntro || UIAccessibilityIsReduceMotionEnabled()) return;
    UIView *hero = self.classicHeroCard;
    if (!hero) return;
    self.didShowHomeIntro = YES;
    hero.alpha = .72;
    hero.transform = CGAffineTransformMakeTranslation(0, 7);
    [UIView animateWithDuration:.24 delay:0 options:UIViewAnimationOptionCurveEaseOut | UIViewAnimationOptionBeginFromCurrentState animations:^{
        hero.alpha = 1;
        hero.transform = CGAffineTransformIdentity;
    } completion:nil];
}
- (void)classicPressDown:(UIButton *)button {
    if (UIAccessibilityIsReduceMotionEnabled()) return;
    [UIView animateWithDuration:.10 delay:0 options:UIViewAnimationOptionAllowUserInteraction | UIViewAnimationOptionBeginFromCurrentState animations:^{
        button.transform = CGAffineTransformMakeScale(.976,.976);
    } completion:nil];
}
- (void)classicPressUp:(UIButton *)button {
    if (UIAccessibilityIsReduceMotionEnabled()) return;
    [UIView animateWithDuration:.17 delay:0 options:UIViewAnimationOptionAllowUserInteraction | UIViewAnimationOptionBeginFromCurrentState animations:^{
        button.transform = CGAffineTransformIdentity;
    } completion:nil];
}

- (UIView *)cardView {
    UIView *card = [[UIView alloc] init];
    card.translatesAutoresizingMaskIntoConstraints = NO;
    card.backgroundColor = [UIColor secondarySystemGroupedBackgroundColor];
    card.layer.cornerRadius = 20.0;
    card.layer.borderWidth = 0.5;
    card.layer.borderColor = [UIColor.separatorColor colorWithAlphaComponent:0.28].CGColor;
    card.layer.shadowColor = UIColor.blackColor.CGColor;
    card.layer.shadowOpacity = 0.035;
    card.layer.shadowRadius = 10.0;
    card.layer.shadowOffset = CGSizeMake(0, 3);
    return card;
}

- (UIButton *)makeButton:(NSString *)title color:(UIColor *)color {
    UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
    [button setTitle:title forState:UIControlStateNormal];
    button.titleLabel.font = [UIFont systemFontOfSize:14 weight:UIFontWeightSemibold];
    button.backgroundColor = color;
    [button setTitleColor:UIColor.whiteColor forState:UIControlStateNormal];
    [button setTitleColor:[UIColor colorWithWhite:1 alpha:0.55] forState:UIControlStateDisabled];
    button.layer.cornerRadius = 14.0;
    button.layer.masksToBounds = YES;
    button.titleLabel.adjustsFontSizeToFitWidth = YES;
    button.titleLabel.minimumScaleFactor = .84;
    button.contentEdgeInsets = UIEdgeInsetsMake(11, 10, 11, 10);
    button.accessibilityTraits |= UIAccessibilityTraitButton;
    return button;
}

- (void)apfLogEventDidAppend:(NSNotification *)notification {
    NSDictionary *event = notification.userInfo[APFLogManagerEventUserInfoKey];
    if (![event isKindOfClass:NSDictionary.class]) return;
    if ([event[@"source"] isEqual:@"FRIDA"]) return; // Legacy agent logHandler already renders these lines.
    NSString *level = event[@"level"] ?: @"INFO";
    NSString *code = event[@"code"] ?: @"LOG.UNSPECIFIED";
    NSString *message = event[@"message"] ?: @"";
    [self appendLocalLog:[NSString stringWithFormat:@"[%@] [%@] %@", level, code, message]];
}

- (void)wireFrida {
    __weak typeof(self) ws = self;
    dispatch_queue_t logParseQueue=dispatch_queue_create("com.autopick.log.parse", DISPATCH_QUEUE_SERIAL);
    [FridaController shared].logHandler = ^(NSArray<NSString *> *lines) {
        dispatch_async(logParseQueue, ^{
            @autoreleasepool {
                NSMutableArray<NSString *> *legacy=[NSMutableArray array];
                for (id item in lines) {
                    if (![item isKindOfClass:NSString.class]) continue;
                    NSString *line=(NSString *)item;
                    if ([line hasPrefix:@"__APFLOG__"]) {
                        NSString *json=[line substringFromIndex:10];
                        NSData *data=[json dataUsingEncoding:NSUTF8StringEncoding];
                        NSDictionary *event=data?[NSJSONSerialization JSONObjectWithData:data options:0 error:nil]:nil;
                        if ([event isKindOfClass:NSDictionary.class]) {
                            if([event[@"code"] isEqual:@"PICK.BATCH.HANDOFF_METRICS"]){
                                NSMutableDictionary *measured=[event mutableCopy];
                                NSMutableDictionary *context=[event[@"context"] isKindOfClass:NSDictionary.class]?[event[@"context"] mutableCopy]:[NSMutableDictionary dictionary];
                                context[@"device_thermal_state_at_log_receipt"]=@(NSProcessInfo.processInfo.thermalState);
                                measured[@"context"]=context;event=measured;
                            }
                            [[APFLogManager sharedManager] handleAgentMessage:@{@"type": @"log_event", @"event": event}];
                        } else {
                            [[APFLogManager sharedManager] logWarning:@"FRIDA.LOG_EVENT_PARSE_FAILED" message:@"Không thể parse structured agent log" source:@"FRIDA" context:nil];
                        }
                    } else [legacy addObject:line];
                }
                if(legacy.count)dispatch_async(dispatch_get_main_queue(), ^{
                    for(NSString *line in legacy)[ws appendLocalLog:line];
                });
            }
        });
    };
    [FridaController shared].notifyHandler = ^(NSString *type, NSDictionary *payload) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [ws handleNotify:type payload:payload];
        });
    };
    [FridaController shared].detachHandler = ^(NSString *reason) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(ws) self = ws;
            if (!self) return;
            NSString *safeReason = reason ?: @"unknown";
            [self appendLocalLog:[NSString stringWithFormat:@"🔌 Session kết thúc: %@", safeReason]];
            [[APFLogManager sharedManager] logWarning:@"FRIDA.SESSION_DETACHED"
                message:[NSString stringWithFormat:@"Frida session kết thúc: %@", safeReason]
                source:@"FRIDA_HOST"
                context:@{@"reason": safeReason, @"auto_reattach_enabled": @([APFPrefs shared].autoReconnect)}];
            if ([safeReason isEqualToString:@"APPLICATION_REQUESTED"]) {
                // Detach do chính người dùng yêu cầu: không tự kết nối lại.
                self.autoReconnectSuppressed = YES;
                [self cancelAutoReconnect];
                [[APFLogManager sharedManager] logInfo:@"FRIDA.AUTO_REATTACH_SUPPRESSED"
                    message:@"Bỏ qua auto-reattach vì session được Detach theo yêu cầu" source:@"FRIDA_HOST" context:nil];
            } else {
                [self scheduleAutoReconnect:@"session_detached"];
            }
            [self checkFoodyStatus];
        });
    };
}

static BOOL APFIsWebSocketPickPayload(NSDictionary *payload) {
    id source = payload[@"source"];
    return [source isKindOfClass:NSString.class] && [source isEqualToString:@"websocket_batch"];
}

- (void)handleNotify:(NSString *)type payload:(NSDictionary *)p {
    // Build 159: Request Hook / JSON Response Modifier events go to their screens, not to the order UI.
    if ([APFAgentToolBridge isToolEventType:type]) { [APFAgentToolBridge postEventType:type payload:p]; return; }
    if ([type isEqualToString:@"order_snapshot"]) {
        [self showOrderItems:[p[@"items"] isKindOfClass:NSArray.class]?p[@"items"]:@[] mode:p[@"mode"]?:[APFPrefs shared].activeMode];
    } else if ([type isEqualToString:@"cluster_recommendations"]) {
        NSArray *recommendations=[p[@"recommendations"] isKindOfClass:NSArray.class]?p[@"recommendations"]:@[];
        if(![self.clusterRecommendationItems isEqualToArray:recommendations]){
            self.clusterRecommendationItems=recommendations;
            if([[APFPrefs shared].activeMode isEqualToString:@"cluster"]){
                if(self.orderCardBuilding)self.orderNeedsAnotherRender=YES;
                else [self scheduleOrderRender];
            }
        }
    } else if ([type isEqualToString:@"websocket_pick_validated"]) {
        self.wsLastEventLabel.text = [NSString stringWithFormat:@"Gửi BATCH %ld/%ld đơn ngay · %ld chưa gửi.", (long)[p[@"eligibleCount"] integerValue], (long)[p[@"orderCount"] integerValue], (long)[p[@"notSentCount"] integerValue]];
        [self appendLocalLog:[NSString stringWithFormat:@"[WS] %@", self.wsLastEventLabel.text]];
    } else if ([type isEqualToString:@"manual_pick_rejected"]) {
        NSString *reason=p[@"reason"]?:@"Yêu cầu PICK không hợp lệ.";
        if (!APFIsWebSocketPickPayload(p)) for(NSString *key in self.manualPickStatus.allKeys)if([self.manualPickStatus[key] isEqualToString:@"SENDING"])self.manualPickStatus[key]=@"FAILED";
        self.recommendationCacheValid=NO;
        [self renderVisibleOrderItems];
        if (APFIsWebSocketPickPayload(p)) {
            NSInteger count = [p[@"orderCount"] integerValue];
            NSString *code = [p[@"errorCode"] isKindOfClass:NSString.class] ? p[@"errorCode"] : @"WS_REJECTED";
            NSString *detail = [NSString stringWithFormat:@"Code nội bộ: %@ · chưa có code server\n%@", code, reason];
            NSString *summaryText = [NSString stringWithFormat:@"PICK được 0/%ld đơn\n%@", (long)count, detail];
            self.wsLastEventLabel.text = summaryText;
            [self appendLocalLog:[NSString stringWithFormat:@"[WS] %@", summaryText]];
            [APFMenu showWebSocketPickRejected:count reason:detail];
        } else {
            [self appendLocalLog:[NSString stringWithFormat:@"⚠️ Manual PICK: %@",reason]];
            UIAlertController *alert=[UIAlertController alertControllerWithTitle:@"Không thể PICK" message:reason preferredStyle:UIAlertControllerStyleAlert];
            [alert addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleDefault handler:nil]];
            [self presentViewController:alert animated:YES completion:nil];
        }
    } else if ([type isEqualToString:@"match"]) {
        NSDictionary *order = [p[@"order"] isKindOfClass:[NSDictionary class]] ? p[@"order"] : @{};
        NSArray *deliveries = [order[@"delivery_orders"] isKindOfClass:[NSArray class]] ? order[@"delivery_orders"] : @[];
        NSString *source = [p[@"source"] isKindOfClass:[NSString class]] ? p[@"source"] : @"single";
        NSString *sourceTitle = [source isEqualToString:@"smart_cluster"] ? @"SMART CLUSTER" : ([source isEqualToString:@"server_group"] ? @"SERVER GROUP" : @"SINGLE");
        NSMutableArray *ids = [NSMutableArray array];
        // Single mode can auto-pick a whole batch; relay every member ID, not just the top order.
        NSArray *singleRows = ([source isEqualToString:@"single"] && [order[@"__singleMatchRows"] isKindOfClass:NSArray.class]) ? order[@"__singleMatchRows"] : @[];
        for (id row in singleRows) {
            id oid = [row isKindOfClass:NSDictionary.class] ? ((NSDictionary *)row)[@"orderId"] : nil;
            if (oid && ![oid isEqual:[NSNull null]]) [ids addObject:[oid description]];
        }
        if (!ids.count) {
            for (NSDictionary *d in deliveries) {
                id oid = d[@"delivery_order_id"];
                if (oid && ![oid isEqual:[NSNull null]]) [ids addObject:[oid description]];
            }
        }
        if (self.wsAutoSendSwitch.isOn && ids.count) {
            NSArray<NSNumber *> *relayIDs = [APFWebSocketClient parseOrderIDsFromText:[ids componentsJoinedByString:@","]];
            [self sendMatchedOrderIDsOverWebSocket:relayIDs];
        }
        NSInteger earnings = [order[@"total_earnings_amount"] integerValue];
        NSInteger distance = [order[@"delivery_distance"] integerValue];
        NSDictionary *cluster = [order[@"__smartClusterRecommendation"] isKindOfClass:[NSDictionary class]] ? order[@"__smartClusterRecommendation"] : @{};
        if ([source isEqualToString:@"smart_cluster"] && [cluster[@"routeDistanceKm"] respondsToSelector:@selector(doubleValue)]) {
            distance = (NSInteger)llround([cluster[@"routeDistanceKm"] doubleValue] * 1000.0);
        }
        NSNumberFormatter *fmt = [[NSNumberFormatter alloc] init];
        fmt.numberStyle = NSNumberFormatterDecimalStyle;
        fmt.groupingSeparator = @".";
        fmt.locale = [[NSLocale alloc] initWithLocaleIdentifier:@"vi_VN"];
        NSString *money = [fmt stringFromNumber:@(earnings)] ?: [NSString stringWithFormat:@"%ld",(long)earnings];
        NSString *km = [NSString stringWithFormat:@"%.2f km",(double)distance/1000.0];
        [self appendLocalLog:[NSString stringWithFormat:@"🎯 %@ · %lu đơn · %@đ · %@ · IDs: %@",
            sourceTitle, (unsigned long)ids.count, money, km, ids.count ? [ids componentsJoinedByString:@","] : @"?"]];
    } else if ([type isEqualToString:@"pick_batch_summary"]) {
        NSInteger success = [p[@"successCount"] integerValue];
        NSInteger failed = [p[@"failureCount"] integerValue];
        NSInteger unknown = [p[@"unknownCount"] integerValue];
        NSInteger notSent = [p[@"notSentCount"] integerValue];
        NSArray *batchItems=[p[@"items"] isKindOfClass:NSArray.class]?p[@"items"]:@[];
        for(NSDictionary *batchItem in batchItems){if(APFIsWebSocketPickPayload(p)&&[batchItem[@"preflight"] boolValue])continue;NSInteger oid=[batchItem[@"orderId"] integerValue];NSString *status=[batchItem[@"status"] isKindOfClass:NSString.class]?batchItem[@"status"]:@"";if(oid>0&&status.length)self.manualPickStatus[[NSString stringWithFormat:@"%ld",(long)oid]]=status;}
        self.recommendationCacheValid=NO;
        [self renderVisibleOrderItems];
        if (APFIsWebSocketPickPayload(p)) {
            self.wsLastEventLabel.text = [APFMenu webSocketPickSummaryText:p detailed:NO];
            [self appendLocalLog:[NSString stringWithFormat:@"[WS] %@", [APFMenu webSocketPickSummaryText:p detailed:YES]]];
        } else {
            [self appendLocalLog:[NSString stringWithFormat:@"📊 BATCH SUMMARY — %ld SUCCESS · %ld FAILED · %ld UNKNOWN · %ld NOT_SENT",
                (long)success, (long)failed, (long)unknown, (long)notSent]];
        }
    } else if ([type isEqualToString:@"pick_success"]) {
        NSInteger oid=[p[@"orderId"] integerValue]; if(oid>0)self.manualPickStatus[[NSString stringWithFormat:@"%ld",(long)oid]]=@"SUCCESS";
        self.recommendationCacheValid=NO;
        [self renderVisibleOrderItems];
        if (!APFIsWebSocketPickPayload(p)) [self appendLocalLog:[NSString stringWithFormat:@"✅ PICK OK — %@", p[@"info"]]];
    } else if ([type isEqualToString:@"pick_failed"]) {
        NSInteger oid=[p[@"orderId"] integerValue]; if(oid>0)self.manualPickStatus[[NSString stringWithFormat:@"%ld",(long)oid]]=@"FAILED";
        NSArray *failedIds=[p[@"reservationOrderIds"] isKindOfClass:NSArray.class]?p[@"reservationOrderIds"]:@[];
        for(id failedId in failedIds){NSString *k=[failedId stringValue]; if([self.manualPickStatus[k] isEqualToString:@"SENDING"])self.manualPickStatus[k]=@"FAILED";}
        self.recommendationCacheValid=NO;
        [self renderVisibleOrderItems];
        if (!APFIsWebSocketPickPayload(p)) [self appendLocalLog:[NSString stringWithFormat:@"❌ FAIL — %@", p[@"reason"]]];
    } else if ([type isEqualToString:@"assignment_detected"]) {
        [self appendLocalLog:[NSString stringWithFormat:@"🔔 Có assignment %@ · %lu đơn", p[@"assignmentId"] ?: @"?", (unsigned long)[p[@"orderIds"] count]]];
    }
    [self pruneManualPickStatusIfNeeded];
}

// Build 160: manualPickStatus từng tăng vô hạn khi mở app lâu. Giữ trạng thái
// cho các ID đang hiển thị; chỉ khi vẫn vượt ngưỡng mới xóa toàn bộ (an toàn hơn OOM).
- (void)pruneManualPickStatusIfNeeded {
    if (self.manualPickStatus.count <= 3000) return;
    NSMutableSet<NSString *> *liveIDs = [NSMutableSet set];
    for (NSDictionary *item in self.visibleOrderItems)
        for (id oid in ([item[@"orderIds"] isKindOfClass:NSArray.class] ? item[@"orderIds"] : @[]))
            [liveIDs addObject:[oid description]];
    for (NSString *key in self.manualPickStatus.allKeys)
        if (![liveIDs containsObject:key]) [self.manualPickStatus removeObjectForKey:key];
    if (self.manualPickStatus.count > 3000) [self.manualPickStatus removeAllObjects];
}

- (void)didReceiveMemoryWarning {
    [super didReceiveMemoryWarning];
    [self pruneManualPickStatusIfNeeded];
    if (self.logLines.count > 300)
        [self.logLines removeObjectsInRange:NSMakeRange(0, self.logLines.count - 300)];
    [self scheduleLogRedraw];
    if (!self.orderScreenVisible) {
        self.clusterRecommendationItems = @[];
        self.recommendationCacheValid = NO;
    }
    [self scheduleOrderRender];
}

#pragma mark - Actions

- (void)attachTapped {
    if (self.isAttaching) return;
    // Attach thủ công là ý định rõ ràng: mở lại auto-reattach và reset ngắt mạch.
    self.autoReconnectSuppressed = NO;
    self.autoReconnectAttempts = 0;
    self.autoReconnectCircuitOpen = NO;
    [self cancelAutoReconnect];
    FridaController *frida = [FridaController shared];
    if (![frida isStartupReady]) {
        // A failed cold-start check can be retried; it cannot be skipped.
        [frida prepareFoodyAtColdLaunch];
        [self checkFoodyStatus];
        return;
    }
    self.isAttaching = YES;
    self.attachBtn.enabled = NO;
    [self appendLocalLog:@"⏳ Đang kết nối Foody (Attach nếu đang mở, Spawn nếu chưa chạy)..."];
    __weak typeof(self) ws = self;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSError *e = nil;
        BOOL ok = [[FridaController shared] spawnAndAttach:&e];
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(ws) self = ws;
            if (!self) return;
            self.isAttaching = NO;
            if (ok) {
                self.hadAttachedSession = YES;
                self.autoReconnectAttempts = 0;
                self.autoReconnectCircuitOpen = NO;
                [self appendLocalLog:@"✅ Đã kết nối Foody thành công"];
                self.statusLbl.text = @"✅ Foody chạy — vào Free-Pick";
                [self pushPrefsToJS];

            } else {
                NSString *m = e.localizedDescription ?: @"Lỗi không rõ";
                [self appendLocalLog:[NSString stringWithFormat:@"❌ %@", m]];
                self.statusLbl.text = [NSString stringWithFormat:@"❌ %@", m];
            }
            [self checkFoodyStatus];
        });
    });
}

- (void)startTapped {
    APFPrefs *p = [APFPrefs shared];
    p.enabled = YES; [p save];
    self.autoReconnectSuppressed = NO;
    [self pushPrefsToJS];
    [[FridaController shared] start];
    [self appendLocalLog:@"START · AutoPick đã bật"];
    self.statusLbl.text = @"AutoPick đang chạy";
    self.statusLbl.textColor = [UIColor systemGreenColor];
    self.statusDot.backgroundColor = UIColor.systemGreenColor;
    if (self.hadAttachedSession && ![[FridaController shared] isAttached])
        [self scheduleAutoReconnect:@"start_tapped"];
}

- (void)stopTapped {
    [[FridaController shared] stop];
    APFPrefs *p = [APFPrefs shared];
    p.enabled = NO; [p save];
    // Dừng là ý định rõ ràng của người dùng: không tự kết nối lại cho tới khi Start/Attach.
    self.autoReconnectSuppressed = YES;
    [self cancelAutoReconnect];
    [[APFLogManager sharedManager] logInfo:@"FRIDA.AUTO_REATTACH_SUPPRESSED"
        message:@"Người dùng bấm Dừng; tạm tắt tự kết nối lại" source:@"FRIDA_HOST" context:nil];
    [self appendLocalLog:@"STOP · AutoPick đã dừng"];
    self.statusLbl.text = @"AutoPick đã dừng";
    self.statusLbl.textColor = [UIColor secondaryLabelColor];
    self.statusDot.backgroundColor = UIColor.systemOrangeColor;
}

- (void)startStopTapped {
    if ([APFPrefs shared].enabled) [self stopTapped]; else [self startTapped];
    [self refreshModeControls];
}

- (void)openLogViewerTapped {
    APFLogViewerController *viewer = [[APFLogViewerController alloc] init];
    UINavigationController *navigation = [[UINavigationController alloc] initWithRootViewController:viewer];
    navigation.modalPresentationStyle = UIModalPresentationFullScreen;
    navigation.navigationBar.translucent = NO;
    [self presentViewController:navigation animated:YES completion:nil];
}

- (void)clearTapped {
    UIAlertController *confirm = [UIAlertController alertControllerWithTitle:@"Xóa nhật ký?"
        message:@"Xóa log đang hiển thị, log ứng dụng cũ và toàn bộ JSONL đã lưu?"
        preferredStyle:UIAlertControllerStyleAlert];
    [confirm addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    [confirm addAction:[UIAlertAction actionWithTitle:@"Xóa log" style:UIAlertActionStyleDestructive handler:^(__unused UIAlertAction *action) {
        [self.logLines removeAllObjects];
        self.logView.text = @"";
        [self clearAllLogFiles];
        [[APFLogManager sharedManager] clearHistoryWithCompletion:^{
            [self appendLocalLog:@"🧹 Đã xóa toàn bộ log"];
        }];
    }]];
    [self presentViewController:confirm animated:YES completion:nil];
}

- (void)exportLogsTapped {
    self.exportBtn.enabled = NO;
    [[APFLogManager sharedManager] exportLogsWithCompletion:^(NSURL *url, NSError *error) {
        self.exportBtn.enabled = YES;
        if (!url || error) {
            [self appendLocalLog:[NSString stringWithFormat:@"[ERROR] [LOG.EXPORT_FAILED] %@", error.localizedDescription ?: @"Không thể xuất log"]];
            return;
        }
        UIActivityViewController *share = [[UIActivityViewController alloc] initWithActivityItems:@[url] applicationActivities:nil];
        if (UIDevice.currentDevice.userInterfaceIdiom == UIUserInterfaceIdiomPad) {
            share.popoverPresentationController.sourceView = self.exportBtn;
            share.popoverPresentationController.sourceRect = self.exportBtn.bounds;
        }
        [self presentViewController:share animated:YES completion:nil];
    }];
}

- (void)appendLocalLog:(NSString *)line {
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{ [self appendLocalLog:line]; });
        return;
    }
    if (line.length == 0) return;
    NSDate *now = [NSDate date];
    if ([self.lastLocalLogLine isEqualToString:line] && self.lastLocalLogDate &&
        [now timeIntervalSinceDate:self.lastLocalLogDate] < 2.5) {
        self.suppressedDuplicateLogs += 1;
        self.lastLocalLogDate = now;
        return;
    }

    static NSDateFormatter *formatter = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        formatter = [[NSDateFormatter alloc] init];
        formatter.locale = [NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"];
        formatter.dateFormat = @"HH:mm:ss";
    });
    if (self.suppressedDuplicateLogs > 0) {
        NSString *summary = [NSString stringWithFormat:@"[%@] [Log] Đã gộp %lu dòng trùng lặp.",
            [formatter stringFromDate:now], (unsigned long)self.suppressedDuplicateLogs];
        [self.logLines addObject:summary];
        self.suppressedDuplicateLogs = 0;
    }
    NSString *full = [NSString stringWithFormat:@"[%@] [App] %@", [formatter stringFromDate:now], line];
    [self.logLines addObject:full];
    self.lastLocalLogLine = [line copy];
    self.lastLocalLogDate = now;
    if (self.logLines.count > 1000) {
        [self.logLines removeObjectsInRange:NSMakeRange(0, self.logLines.count - 1000)];
    }
    [self scheduleLogRedraw];
}

#pragma mark - Prefs sync

// Preferences are sent by FridaController on APFPrefsDidChangeNotification,
// on attach and on START; no 500ms serialization poll.
- (void)pushPrefsToJS {
    [[FridaController shared] updatePrefs:[[APFPrefs shared] toDictionary]];
}

#pragma mark - WebSocket PICK relay

- (void)setupWebSocket {
    self.wsPendingConfirmBatches = [NSMutableArray array];
    self.wsClient = [[APFWebSocketClient alloc] init];
    __weak typeof(self) ws = self;
    [APFMenu setWebSocketAutoSendEnabled:NO];
    [APFMenu setWebSocketOrderSender:^BOOL(NSArray<NSNumber *> *orderIDs) {
        __strong typeof(ws) strongSelf = ws;
        if (!strongSelf) return NO;
        return [strongSelf sendWebSocketOrderIDs:orderIDs context:@"Assignment"];
    }];
    self.wsClient.statusHandler = ^(NSString *status, BOOL connected, NSString *detail) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(ws) self = ws;
            if (!self) return;
            [self applyWebSocketStatus:status connected:connected detail:detail];
        });
    };
    self.wsClient.idsHandler = ^(NSArray<NSNumber *> *orderIDs) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(ws) self = ws;
            if (!self) return;
            [self handleWebSocketOrderIDs:orderIDs];
        });
    };
    self.wsClient.messageHandler = ^(NSString *text) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(ws) self = ws;
            if (!self) return;
            [self handleWebSocketTextMessage:text];
        });
    };
    [self applyWebSocketStatus:self.wsClient.statusText connected:NO detail:nil];
    [self.wsClient connect];
}

- (void)applyWebSocketStatus:(NSString *)status connected:(BOOL)connected detail:(NSString *)detail {
    NSString *text = status.length ? status : (connected ? @"Đã kết nối" : @"Chưa kết nối");
    self.wsStatusLabel.text = text;
    self.wsStatusLabel.textColor = connected ? UIColor.systemGreenColor : UIColor.systemOrangeColor;
    [self.wsConnectButton setTitle:(connected ? @"Ngắt" : @"Kết nối") forState:UIControlStateNormal];
    if (!connected) {
        [self.wsPendingConfirmBatches removeAllObjects];
    }
    if (connected) {
        [self appendLocalLog:[NSString stringWithFormat:@"[WS] Đã kết nối: %@", detail.length ? detail : self.wsClient.urlString]];
    } else if ([text isEqualToString:@"Đã ngắt kết nối"]) {
        [self appendLocalLog:@"[WS] Đã ngắt kết nối."];
    } else if (detail.length) {
        [self appendLocalLog:[NSString stringWithFormat:@"[WS] %@: %@", text, detail]];
    }
}

- (void)wsConnectTapped {
    if (self.wsClient.isConnected) {
        [self appendLocalLog:@"[WS] Người dùng ngắt kết nối."];
        [self.wsClient disconnect];
    } else {
        [self.wsClient connect];
    }
}

- (BOOL)wsPickImmediately {
    return self.wsReceiveModeControl.selectedSegmentIndex == 1;
}

- (void)wsAutoSendChanged {
    BOOL on = self.wsAutoSendSwitch.isOn;
    self.wsReceiveModeLabel.hidden = NO;
    self.wsReceiveModeControl.hidden = NO;
    self.wsReceiveModeControl.enabled = !on;
    [APFMenu setWebSocketAutoSendEnabled:on];
    self.wsReceiveModeLabel.text = on ? @"Chế độ nhận ID (tạm dừng)" : @"Chế độ nhận ID";
    if (on) [self.wsPendingConfirmBatches removeAllObjects];
    self.wsLastEventLabel.text = on ? @"Tự động gửi ID: BẬT · tạm dừng nhận ID." : @"Tự động gửi ID: TẮT · nhận ID theo chế độ đã chọn.";
    [self appendLocalLog:[NSString stringWithFormat:@"[WS] Tự động gửi ID khi khớp đơn: %@.", on ? @"BẬT" : @"TẮT"]];
}

- (void)sendMatchedOrderIDsOverWebSocket:(NSArray<NSNumber *> *)orderIDs {
    [self sendWebSocketOrderIDs:orderIDs context:@"Khớp đơn"];
}

- (BOOL)sendWebSocketOrderIDs:(NSArray<NSNumber *> *)orderIDs context:(NSString *)context {
    if (!orderIDs.count) return NO;
    NSString *action = context.length ? context : @"Khớp đơn";
    if (!self.wsClient.isConnected) {
        [self.wsClient ensureConnected];
        self.wsLastEventLabel.text = [NSString stringWithFormat:@"%@ nhưng WebSocket chưa kết nối; chưa gửi %lu ID.", action, (unsigned long)orderIDs.count];
        [self appendLocalLog:[NSString stringWithFormat:@"[WS] %@ nhưng WebSocket chưa kết nối; chưa gửi %lu ID.", action, (unsigned long)orderIDs.count]];
        return NO;
    }
    if ([self.wsClient sendOrderIDs:orderIDs]) {
        self.wsLastEventLabel.text = [NSString stringWithFormat:@"%@ · đã gửi ngay %lu ID qua WebSocket.", action, (unsigned long)orderIDs.count];
        [self appendLocalLog:[NSString stringWithFormat:@"[WS] %@ · đã gửi ngay %lu ID qua WebSocket.", action, (unsigned long)orderIDs.count]];
        return YES;
    }
    self.wsLastEventLabel.text = [NSString stringWithFormat:@"%@ nhưng không thể gửi ID qua WebSocket.", action];
    [self appendLocalLog:[NSString stringWithFormat:@"[WS] %@ nhưng không thể gửi ID qua WebSocket.", action]];
    return NO;
}

- (void)wsReceiveModeChanged {
    BOOL immediate = [self wsPickImmediately];
    [self appendLocalLog:immediate ? @"[WS] Chế độ nhận ID: PICK ngay." : @"[WS] Chế độ nhận ID: xác nhận rồi PICK."];
    self.wsLastEventLabel.text = immediate ? @"ID nhận được sẽ PICK ngay bằng Batch." : @"ID nhận được sẽ hỏi xác nhận trước khi PICK.";
}

- (void)handleWebSocketOrderIDs:(NSArray<NSNumber *> *)orderIDs {
    if (!orderIDs.count) return;
    if (self.wsAutoSendSwitch.isOn) {
        [self appendLocalLog:[NSString stringWithFormat:@"[WS] Bỏ qua %lu ID nhận được vì đang bật chế độ gửi ID.", (unsigned long)orderIDs.count]];
        return;
    }
    NSString *text = [orderIDs componentsJoinedByString:@", "];
    [self appendLocalLog:[NSString stringWithFormat:@"[WS] Nhận %lu ID: %@", (unsigned long)orderIDs.count, text]];
    if ([self wsPickImmediately]) {
        self.wsLastEventLabel.text = [NSString stringWithFormat:@"Nhận %lu ID · PICK ngay.", (unsigned long)orderIDs.count];
        [self dispatchWebSocketPickIDs:orderIDs];
        return;
    }
    self.wsLastEventLabel.text = [NSString stringWithFormat:@"Nhận %lu ID · chờ xác nhận.", (unsigned long)orderIDs.count];
    [self enqueueWebSocketConfirmationForIDs:orderIDs];
}

- (void)enqueueWebSocketConfirmationForIDs:(NSArray<NSNumber *> *)orderIDs {
    if (!self.wsPendingConfirmBatches) self.wsPendingConfirmBatches = [NSMutableArray array];
    [self.wsPendingConfirmBatches addObject:[orderIDs copy]];
    [self presentNextWebSocketConfirmationIfNeeded];
}

- (void)presentNextWebSocketConfirmationIfNeeded {
    if (self.wsConfirmAlertVisible || !self.wsPendingConfirmBatches.count) return;
    if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) return;
    if (!self.viewIfLoaded.window || self.presentedViewController || self.isBeingPresented || self.isBeingDismissed) {
        if (!self.wsConfirmRetryScheduled) {
            self.wsConfirmRetryScheduled = YES;
            __weak typeof(self) weakSelf = self;
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.35 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                __strong typeof(weakSelf) self = weakSelf;
                if (!self) return;
                self.wsConfirmRetryScheduled = NO;
                [self presentNextWebSocketConfirmationIfNeeded];
            });
        }
        return;
    }
    NSArray<NSNumber *> *ids = self.wsPendingConfirmBatches.firstObject;
    [self.wsPendingConfirmBatches removeObjectAtIndex:0];
    self.wsConfirmAlertVisible = YES;
    NSString *idText = [ids componentsJoinedByString:@", "];
    if (ids.count > 20) {
        NSArray<NSNumber *> *head = [ids subarrayWithRange:NSMakeRange(0, 20)];
        idText = [NSString stringWithFormat:@"%@, … (+%lu ID)", [head componentsJoinedByString:@", "], (unsigned long)(ids.count - 20)];
    }
    NSString *message = [NSString stringWithFormat:@"Nhận %lu ID từ WebSocket:\n%@\n\nPICK %lu đơn bằng Batch?", (unsigned long)ids.count, idText, (unsigned long)ids.count];
    __weak typeof(self) weakSelf = self;
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"Xác nhận PICK từ WebSocket" message:message preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:^(__unused UIAlertAction *action) {
        __strong typeof(weakSelf) self = weakSelf;
        if (!self) return;
        self.wsConfirmAlertVisible = NO;
        self.wsLastEventLabel.text = [NSString stringWithFormat:@"Đã hủy PICK %lu ID.", (unsigned long)ids.count];
        [self appendLocalLog:[NSString stringWithFormat:@"[WS] Hủy PICK %lu ID.", (unsigned long)ids.count]];
        [self presentNextWebSocketConfirmationIfNeeded];
    }]];
    [alert addAction:[UIAlertAction actionWithTitle:[NSString stringWithFormat:@"PICK %lu đơn", (unsigned long)ids.count] style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *action) {
        __strong typeof(weakSelf) self = weakSelf;
        if (!self) return;
        self.wsConfirmAlertVisible = NO;
        [self dispatchWebSocketPickIDs:ids];
        [self presentNextWebSocketConfirmationIfNeeded];
    }]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)handleWebSocketTextMessage:(NSString *)text {
    NSData *data = [text dataUsingEncoding:NSUTF8StringEncoding];
    id object = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    if ([object isKindOfClass:NSDictionary.class]) {
        NSDictionary *message = object;
        NSString *type = [message[@"type"] isKindOfClass:NSString.class] ? message[@"type"] : @"";
        if ([type isEqualToString:@"ready"]) {
            NSString *room = [message[@"room"] isKindOfClass:NSString.class] ? message[@"room"] : @"default";
            NSArray *peers = [message[@"peers"] isKindOfClass:NSArray.class] ? message[@"peers"] : @[];
            self.wsLastEventLabel.text = [NSString stringWithFormat:@"Sẵn sàng · phòng %@ · %lu máy khác", room, (unsigned long)peers.count];
            [self appendLocalLog:[NSString stringWithFormat:@"[WS] Sẵn sàng · phòng %@ · %lu máy khác", room, (unsigned long)peers.count]];
            return;
        }
        if ([type isEqualToString:@"peer_offline"]) {
            NSString *target = [message[@"target"] isKindOfClass:NSString.class] ? message[@"target"] : @"?";
            self.wsLastEventLabel.text = [NSString stringWithFormat:@"Không có máy nhận (%@) trong phòng.", target];
            [self appendLocalLog:[NSString stringWithFormat:@"[WS] Không có máy nhận (%@) trong phòng.", target]];
            return;
        }
    }
    NSString *safe = text.length > 160 ? [[text substringToIndex:160] stringByAppendingString:@"…"] : text;
    [self appendLocalLog:[NSString stringWithFormat:@"[WS] Nhận: %@", safe]];
}

- (void)dispatchWebSocketPickIDs:(NSArray<NSNumber *> *)orderIDs {
    if (!orderIDs.count) return;
    if (self.wsAutoSendSwitch.isOn || !self.wsClient.isConnected) {
        NSString *code = self.wsAutoSendSwitch.isOn ? @"WS_RECEIVE_PAUSED" : @"WS_DISCONNECTED";
        NSString *detail = [NSString stringWithFormat:@"Code nội bộ: %@ · chưa gửi PICK", code];
        self.wsLastEventLabel.text = detail;
        [APFMenu showWebSocketPickRejected:orderIDs.count reason:detail];
        return;
    }
    if (![[FridaController shared] isAttached]) {
        NSString *detail = @"Code nội bộ: WS_NOT_ATTACHED · chưa có code server\nChưa Attach Foody; chưa gửi PICK.";
        self.wsLastEventLabel.text = detail;
        [self appendLocalLog:[NSString stringWithFormat:@"[WS] %@", detail]];
        [APFMenu showWebSocketPickRejected:orderIDs.count reason:detail];
        return;
    }
    // The Agent owns reservations. Don't overwrite existing
    // SENDING / UNKNOWN / SUCCESS card states for IDs that may be rejected locally.
    self.wsLastEventLabel.text = [NSString stringWithFormat:@"Gửi BATCH %lu đơn ngay…", (unsigned long)orderIDs.count];
    [self appendLocalLog:[NSString stringWithFormat:@"[WS] Gửi BATCH %lu đơn ngay.", (unsigned long)orderIDs.count]];
    [[FridaController shared] manualPickWebSocketBatchIDs:orderIDs];
}

#pragma mark - Mode / radius / live order cards

- (UILabel *)apfOriginalFeeLabel:(id)original shipping:(id)shipping sourceGroup:(BOOL)sourceGroup {
    if (![original isKindOfClass:NSNumber.class]) return nil;
    NSString *prefix=sourceGroup?@"Tiền công ban đầu của chùm: ":@"Tiền công ban đầu: ";
    NSString *amount=[NSString stringWithFormat:@"%@đ",[self formatMoney:[original integerValue]]];
    NSMutableAttributedString *line=[[NSMutableAttributedString alloc] initWithString:prefix attributes:@{NSForegroundColorAttributeName:UIColor.secondaryLabelColor}];
    [line appendAttributedString:[[NSAttributedString alloc] initWithString:amount attributes:@{NSForegroundColorAttributeName:UIColor.systemBlueColor,NSFontAttributeName:[UIFont systemFontOfSize:12 weight:UIFontWeightSemibold]}]];
    if(!sourceGroup && [shipping isKindOfClass:NSNumber.class] && [original doubleValue]>0){
        double delta=([shipping doubleValue]-[original doubleValue])*100.0/[original doubleValue];
        NSString *decimal=[[NSString stringWithFormat:@"%.2f",delta] stringByReplacingOccurrencesOfString:@"." withString:@","];
        NSString *percent=[NSString stringWithFormat:@"  %@%@%%",delta>0?@"+":@"",decimal];
        UIColor *color=delta>0?UIColor.systemGreenColor:(delta<0?UIColor.systemRedColor:UIColor.secondaryLabelColor);
        [line appendAttributedString:[[NSAttributedString alloc] initWithString:percent attributes:@{NSForegroundColorAttributeName:color}]];
    }
    UILabel *label=[self makeControlLabel:@"" size:12 weight:UIFontWeightMedium color:UIColor.secondaryLabelColor];
    label.attributedText=line;return label;
}
- (UILabel *)makeControlLabel:(NSString *)text size:(CGFloat)size weight:(UIFontWeight)weight color:(UIColor *)color {
    UILabel *label=[[UILabel alloc] init]; label.text=text; label.font=[UIFont systemFontOfSize:size weight:weight];
    label.textColor=color; label.numberOfLines=0; label.adjustsFontForContentSizeCategory=YES;
    label.lineBreakMode=NSLineBreakByWordWrapping;
    [label setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisVertical];
    return label;
}

- (void)buildModeAndRadiusCard {
    UIView *card=[self cardView];
    UIStackView *stack=[[UIStackView alloc] init]; stack.translatesAutoresizingMaskIntoConstraints=NO;
    stack.axis=UILayoutConstraintAxisVertical; stack.spacing=13;
    self.startBtn=[self makeButton:@"▶  BẮT ĐẦU AUTOPICK" color:UIColor.systemGreenColor];
    [self.startBtn addTarget:self action:@selector(startStopTapped) forControlEvents:UIControlEventTouchUpInside];
    [self.startBtn addTarget:self action:@selector(classicPressDown:) forControlEvents:UIControlEventTouchDown];
    [self.startBtn addTarget:self action:@selector(classicPressUp:) forControlEvents:UIControlEventTouchUpInside | UIControlEventTouchUpOutside | UIControlEventTouchCancel];
    [stack addArrangedSubview:self.startBtn];
    [self.startBtn.heightAnchor constraintEqualToConstant:48].active=YES;
    UIView *startSeparator=[[UIView alloc] init]; startSeparator.backgroundColor=UIColor.separatorColor;
    [stack addArrangedSubview:startSeparator]; [startSeparator.heightAnchor constraintEqualToConstant:.5].active=YES;
    [stack addArrangedSubview:[self makeControlLabel:@"Chế độ nhận đơn" size:11 weight:UIFontWeightSemibold color:UIColor.secondaryLabelColor]];
    self.modeControl=[[UISegmentedControl alloc] initWithItems:@[@"Single",@"Server",@"Cluster"]];
    self.modeControl.selectedSegmentIndex=0;
    self.modeControl.selectedSegmentTintColor=[UIColor.systemBlueColor colorWithAlphaComponent:.92];
    [self.modeControl setTitleTextAttributes:@{NSFontAttributeName:[UIFont systemFontOfSize:12 weight:UIFontWeightSemibold],NSForegroundColorAttributeName:UIColor.secondaryLabelColor} forState:UIControlStateNormal];
    [self.modeControl setTitleTextAttributes:@{NSFontAttributeName:[UIFont systemFontOfSize:12 weight:UIFontWeightBold],NSForegroundColorAttributeName:UIColor.whiteColor} forState:UIControlStateSelected];
    [self.modeControl addTarget:self action:@selector(modeChanged:) forControlEvents:UIControlEventValueChanged];
    [stack addArrangedSubview:self.modeControl];
    UIStackView *autoRow=[[UIStackView alloc] init]; autoRow.axis=UILayoutConstraintAxisHorizontal; autoRow.alignment=UIStackViewAlignmentCenter; autoRow.spacing=8;
    self.modeAutoTitleLabel=[self makeControlLabel:@"Tự động nhận đơn lẻ" size:14 weight:UIFontWeightSemibold color:UIColor.labelColor];
    [autoRow addArrangedSubview:self.modeAutoTitleLabel]; UIView *spacer=[[UIView alloc] init]; [autoRow addArrangedSubview:spacer];
    self.modeAutoSwitch=[[UISwitch alloc] init]; [self.modeAutoSwitch addTarget:self action:@selector(modeAutoSwitchChanged:) forControlEvents:UIControlEventValueChanged];
    [autoRow addArrangedSubview:self.modeAutoSwitch]; [stack addArrangedSubview:autoRow];
    self.modeStatusLabel=[self makeControlLabel:@"⚪ THỦ CÔNG · chỉ báo, không tự gửi" size:12 weight:UIFontWeightSemibold color:UIColor.secondaryLabelColor];
    [stack addArrangedSubview:self.modeStatusLabel];
    UIStackView *methodRow=[[UIStackView alloc] init]; methodRow.axis=UILayoutConstraintAxisVertical; methodRow.spacing=6;
    [methodRow addArrangedSubview:[self makeControlLabel:@"Cách gửi chùm Server" size:13 weight:UIFontWeightSemibold color:UIColor.labelColor]];
    self.serverMethodControl=[[UISegmentedControl alloc] initWithItems:@[@"MPICK",@"BATCH"]];
    self.serverMethodControl.selectedSegmentTintColor=[UIColor.systemBlueColor colorWithAlphaComponent:.14];
    [self.serverMethodControl addTarget:self action:@selector(serverMethodChanged:) forControlEvents:UIControlEventValueChanged];
    [methodRow addArrangedSubview:self.serverMethodControl];
    self.serverMethodNote=[self makeControlLabel:@"BATCH mặc định gửi từng ID · MPICK giữ nguyên chùm" size:11 weight:UIFontWeightRegular color:UIColor.secondaryLabelColor];
    [methodRow addArrangedSubview:self.serverMethodNote]; [stack addArrangedSubview:methodRow];
    UIView *separator=[[UIView alloc] init]; separator.backgroundColor=UIColor.separatorColor; [stack addArrangedSubview:separator];
    [separator.heightAnchor constraintEqualToConstant:.5].active=YES;
    [stack addArrangedSubview:[self makeControlLabel:@"Bán kính quét đơn" size:11 weight:UIFontWeightSemibold color:UIColor.secondaryLabelColor]];
    UIStackView *radiusRow=[[UIStackView alloc] init]; radiusRow.axis=UILayoutConstraintAxisHorizontal;
    radiusRow.alignment=UIStackViewAlignmentFill; radiusRow.distribution=UIStackViewDistributionFillEqually; radiusRow.spacing=8;
    UIButton *minus=[self makeButton:@"− 200 m" color:UIColor.systemGrayColor];
    minus.titleLabel.adjustsFontSizeToFitWidth=YES; minus.titleLabel.minimumScaleFactor=0.85;
    [minus addTarget:self action:@selector(radiusMinusTapped) forControlEvents:UIControlEventTouchUpInside];
    UIButton *plus=[self makeButton:@"+ 200 m" color:UIColor.systemBlueColor];
    plus.titleLabel.adjustsFontSizeToFitWidth=YES; plus.titleLabel.minimumScaleFactor=0.85;
    [plus addTarget:self action:@selector(radiusPlusTapped) forControlEvents:UIControlEventTouchUpInside];
    self.radiusField=[[UITextField alloc] init]; self.radiusField.translatesAutoresizingMaskIntoConstraints=NO;
    self.radiusField.borderStyle=UITextBorderStyleNone; self.radiusField.textAlignment=NSTextAlignmentCenter;
    self.radiusField.backgroundColor=UIColor.tertiarySystemGroupedBackgroundColor; self.radiusField.textColor=UIColor.labelColor;
    self.radiusField.layer.cornerRadius=12.0; self.radiusField.layer.borderWidth=1.0;
    self.radiusField.layer.borderColor=[UIColor.separatorColor colorWithAlphaComponent:0.55].CGColor;
    self.radiusField.clipsToBounds=YES;
    self.radiusField.keyboardType=UIKeyboardTypeNumberPad; self.radiusField.font=[UIFont monospacedDigitSystemFontOfSize:17 weight:UIFontWeightSemibold];
    self.radiusField.delegate=self; self.radiusField.accessibilityLabel=@"Bán kính lấy danh sách tính bằng mét";
    [self.radiusField addTarget:self action:@selector(radiusEditingDidEnd) forControlEvents:UIControlEventEditingDidEnd];
    [self addRadiusDoneToolbar];
    self.radiusUnitLabel=[self makeControlLabel:@"Hiện tại · 6,0 km" size:11 weight:UIFontWeightMedium color:UIColor.secondaryLabelColor];
    self.radiusUnitLabel.textAlignment=NSTextAlignmentCenter;
    [radiusRow addArrangedSubview:minus]; [radiusRow addArrangedSubview:self.radiusField]; [radiusRow addArrangedSubview:plus]; [stack addArrangedSubview:radiusRow];
    [stack addArrangedSubview:self.radiusUnitLabel];
    [card addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[[stack.topAnchor constraintEqualToAnchor:card.topAnchor constant:14],
        [stack.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-14], [stack.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:14],
        [stack.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-14],
        [minus.heightAnchor constraintEqualToConstant:44], [self.radiusField.heightAnchor constraintEqualToConstant:44],
        [plus.heightAnchor constraintEqualToConstant:44]]];
    [self.mainStack addArrangedSubview:card];
}

- (void)addRadiusDoneToolbar {
    UIToolbar *toolbar=[[UIToolbar alloc] initWithFrame:CGRectMake(0,0,UIScreen.mainScreen.bounds.size.width,44)];
    UIBarButtonItem *flex=[[UIBarButtonItem alloc] initWithBarButtonSystemItem:UIBarButtonSystemItemFlexibleSpace target:nil action:nil];
    UIBarButtonItem *done=[[UIBarButtonItem alloc] initWithTitle:@"Xong" style:UIBarButtonItemStyleDone target:self action:@selector(radiusDoneTapped)];
    toolbar.items=@[flex,done]; self.radiusField.inputAccessoryView=toolbar;
}

- (void)buildWebSocketCard {
    UIView *card = [self cardView];
    UIStackView *stack = [[UIStackView alloc] init];
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    stack.axis = UILayoutConstraintAxisVertical;
    stack.spacing = 9;

    UIStackView *header = [[UIStackView alloc] init];
    header.axis = UILayoutConstraintAxisHorizontal;
    header.alignment = UIStackViewAlignmentCenter;
    header.spacing = 8;
    UILabel *title = [self makeControlLabel:@"WebSocket PICK" size:15 weight:UIFontWeightBold color:UIColor.labelColor];
    [header addArrangedSubview:title];
    UIView *spacer = [[UIView alloc] init];
    [header addArrangedSubview:spacer];
    self.wsStatusLabel = [self makeControlLabel:@"Chưa kết nối" size:11 weight:UIFontWeightSemibold color:UIColor.secondaryLabelColor];
    self.wsStatusLabel.textAlignment = NSTextAlignmentRight;
    self.wsStatusLabel.numberOfLines = 1;
    self.wsStatusLabel.adjustsFontSizeToFitWidth = YES;
    self.wsStatusLabel.minimumScaleFactor = 0.75;
    [self.wsStatusLabel setContentCompressionResistancePriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisHorizontal];
    [header addArrangedSubview:self.wsStatusLabel];
    [stack addArrangedSubview:header];

    UILabel *urlLabel = [self makeControlLabel:APFWebSocketDefaultURLString size:11 weight:UIFontWeightRegular color:UIColor.secondaryLabelColor];
    urlLabel.numberOfLines = 1;
    urlLabel.lineBreakMode = NSLineBreakByTruncatingMiddle;
    [stack addArrangedSubview:urlLabel];

    self.wsReceiveModeLabel = [self makeControlLabel:@"Chế độ nhận ID" size:11 weight:UIFontWeightSemibold color:UIColor.secondaryLabelColor];
    [stack addArrangedSubview:self.wsReceiveModeLabel];
    UIStackView *optionRow = [[UIStackView alloc] init];
    optionRow.axis = UILayoutConstraintAxisHorizontal;
    optionRow.alignment = UIStackViewAlignmentCenter;
    optionRow.spacing = 8;
    self.wsReceiveModeControl = [[UISegmentedControl alloc] initWithItems:@[@"Xác nhận rồi PICK", @"PICK ngay"]];
    self.wsReceiveModeControl.selectedSegmentIndex = 1;
    self.wsReceiveModeControl.selectedSegmentTintColor = [UIColor.systemBlueColor colorWithAlphaComponent:.16];
    [self.wsReceiveModeControl setTitleTextAttributes:@{NSFontAttributeName:[UIFont systemFontOfSize:11 weight:UIFontWeightSemibold],NSForegroundColorAttributeName:UIColor.secondaryLabelColor} forState:UIControlStateNormal];
    [self.wsReceiveModeControl setTitleTextAttributes:@{NSFontAttributeName:[UIFont systemFontOfSize:11 weight:UIFontWeightBold],NSForegroundColorAttributeName:UIColor.systemBlueColor} forState:UIControlStateSelected];
    [self.wsReceiveModeControl addTarget:self action:@selector(wsReceiveModeChanged) forControlEvents:UIControlEventValueChanged];
    self.wsReceiveModeControl.accessibilityLabel = @"Chế độ nhận ID WebSocket";
    [self.wsReceiveModeControl setContentCompressionResistancePriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisHorizontal];
    [optionRow addArrangedSubview:self.wsReceiveModeControl];
    UIView *optionSpacer = [[UIView alloc] init];
    [optionRow addArrangedSubview:optionSpacer];
    self.wsConnectButton = [self makeButton:@"Kết nối" color:UIColor.systemGrayColor];
    self.wsConnectButton.titleLabel.font = [UIFont systemFontOfSize:12 weight:UIFontWeightSemibold];
    [self.wsConnectButton addTarget:self action:@selector(wsConnectTapped) forControlEvents:UIControlEventTouchUpInside];
    [optionRow addArrangedSubview:self.wsConnectButton];
    [self.wsConnectButton.heightAnchor constraintEqualToConstant:36].active = YES;
    [self.wsConnectButton.widthAnchor constraintGreaterThanOrEqualToConstant:76].active = YES;
    [stack addArrangedSubview:optionRow];

    UIStackView *autoSendRow = [[UIStackView alloc] init];
    autoSendRow.axis = UILayoutConstraintAxisHorizontal;
    autoSendRow.alignment = UIStackViewAlignmentCenter;
    autoSendRow.spacing = 8;
    UILabel *autoSendLabel = [self makeControlLabel:@"Tự động gửi ID khi khớp đơn" size:12 weight:UIFontWeightSemibold color:UIColor.labelColor];
    [autoSendRow addArrangedSubview:autoSendLabel];
    UIView *autoSendSpacer = [[UIView alloc] init];
    [autoSendRow addArrangedSubview:autoSendSpacer];
    self.wsAutoSendSwitch = [[UISwitch alloc] init];
    self.wsAutoSendSwitch.on = NO;
    self.wsAutoSendSwitch.accessibilityLabel = @"Tự động gửi ID khi khớp đơn";
    [self.wsAutoSendSwitch addTarget:self action:@selector(wsAutoSendChanged) forControlEvents:UIControlEventValueChanged];
    [autoSendRow addArrangedSubview:self.wsAutoSendSwitch];
    [stack addArrangedSubview:autoSendRow];

    self.wsLastEventLabel = [self makeControlLabel:@"Mặc định nhận ID và PICK ngay · bật gửi ID để tự gửi khi khớp đơn." size:11 weight:UIFontWeightRegular color:UIColor.secondaryLabelColor];
    [stack addArrangedSubview:self.wsLastEventLabel];

    [card addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:card.topAnchor constant:14],
        [stack.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-14],
        [stack.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:14],
        [stack.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-14]
    ]];
    [self.mainStack addArrangedSubview:card];
}

- (void)buildOrderListCard {
    UIView *card=[self cardView];
    UIStackView *stack=[[UIStackView alloc] init]; stack.translatesAutoresizingMaskIntoConstraints=NO;
    stack.axis=UILayoutConstraintAxisVertical; stack.spacing=9;
    UIStackView *header=[[UIStackView alloc] init]; header.axis=UILayoutConstraintAxisHorizontal; header.alignment=UIStackViewAlignmentCenter;
    UILabel *title=[self makeControlLabel:@"Tất cả đơn hàng" size:17 weight:UIFontWeightBold color:UIColor.labelColor];
    [header addArrangedSubview:title]; UIView *spacer=[[UIView alloc] init]; [header addArrangedSubview:spacer];
    self.orderLoadingIndicator=[[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
    self.orderLoadingIndicator.color=UIColor.systemBlueColor;
    self.orderLoadingIndicator.hidesWhenStopped=YES;
    self.orderLoadingIndicator.accessibilityLabel=@"Đang cập nhật đơn hàng";
    [header addArrangedSubview:self.orderLoadingIndicator];
    self.orderSortControl=[[UISegmentedControl alloc] initWithItems:@[@"Giá cao",@"Gần nhất"]]; self.orderSortControl.selectedSegmentIndex=0;
    self.orderSortControl.selectedSegmentTintColor=[UIColor.systemBlueColor colorWithAlphaComponent:.14];
    [self.orderSortControl setTitleTextAttributes:@{NSFontAttributeName:[UIFont systemFontOfSize:10 weight:UIFontWeightSemibold]} forState:UIControlStateNormal];
    [self.orderSortControl addTarget:self action:@selector(orderSortChanged:) forControlEvents:UIControlEventValueChanged];
    [header addArrangedSubview:self.orderSortControl]; [stack addArrangedSubview:header];
    UIView *orderStatusContainer = [[UIView alloc] init];
    orderStatusContainer.backgroundColor = [UIColor.systemBlueColor colorWithAlphaComponent:.07];
    orderStatusContainer.layer.cornerRadius = 10;
    orderStatusContainer.layer.masksToBounds = YES;
    self.orderListStatusLabel=[self makeControlLabel:@"Đang chờ danh sách đơn từ Foody. Kéo xuống để làm mới." size:12 weight:UIFontWeightRegular color:UIColor.secondaryLabelColor];
    self.orderListStatusLabel.numberOfLines=0;
    self.orderListStatusLabel.textAlignment=NSTextAlignmentLeft;
    self.orderListStatusLabel.lineBreakMode=NSLineBreakByWordWrapping;
    [orderStatusContainer addSubview:self.orderListStatusLabel];
    self.orderListStatusLabel.translatesAutoresizingMaskIntoConstraints=NO;
    [NSLayoutConstraint activateConstraints:@[
        [self.orderListStatusLabel.topAnchor constraintEqualToAnchor:orderStatusContainer.topAnchor constant:9],
        [self.orderListStatusLabel.bottomAnchor constraintEqualToAnchor:orderStatusContainer.bottomAnchor constant:-9],
        [self.orderListStatusLabel.leadingAnchor constraintEqualToAnchor:orderStatusContainer.leadingAnchor constant:11],
        [self.orderListStatusLabel.trailingAnchor constraintEqualToAnchor:orderStatusContainer.trailingAnchor constant:-11]
    ]];
    [stack addArrangedSubview:orderStatusContainer];
    self.singleSelectAll=[UIButton buttonWithType:UIButtonTypeSystem];APFApplyCompactCheck(self.singleSelectAll,0,NO,@"Chọn tất cả đơn khả dụng");self.singleSelectAll.titleLabel.font=[UIFont systemFontOfSize:13 weight:UIFontWeightSemibold];[self.singleSelectAll.heightAnchor constraintGreaterThanOrEqualToConstant:44].active=YES;[self.singleSelectAll addTarget:self action:@selector(toggleAllSingles) forControlEvents:UIControlEventTouchUpInside];[stack addArrangedSubview:self.singleSelectAll];
    self.orderCardsStack=[[UIStackView alloc] init]; self.orderCardsStack.axis=UILayoutConstraintAxisVertical; self.orderCardsStack.spacing=8;
    self.clusterRecommendationStack=[[UIStackView alloc] init]; self.clusterRecommendationStack.axis=UILayoutConstraintAxisVertical; self.clusterRecommendationStack.spacing=6;
    [stack addArrangedSubview:self.clusterRecommendationStack];
    [stack addArrangedSubview:self.orderCardsStack];
    [card addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[[stack.topAnchor constraintEqualToAnchor:card.topAnchor constant:14],
        [stack.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-14], [stack.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:14],
        [stack.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-14]]];
    [self.mainStack addArrangedSubview:card]; self.visibleOrderItems=[NSMutableArray array];
}
- (void)refreshModeControls {
    APFPrefs *p=[APFPrefs shared]; NSString *mode=p.activeMode ?: @"single";
    BOOL running=p.enabled;
    [self.startBtn setTitle:(running?@"■  DỪNG AUTOPICK":@"▶  BẮT ĐẦU AUTOPICK") forState:UIControlStateNormal];
    self.startBtn.backgroundColor=running?UIColor.systemRedColor:UIColor.systemGreenColor;
    self.startBtn.accessibilityLabel=running?@"Dừng AutoPick":@"Bắt đầu AutoPick";
    self.modeControl.selectedSegmentIndex=[mode isEqualToString:@"server"]?1:([mode isEqualToString:@"cluster"]?2:0);
    BOOL automatic=[mode isEqualToString:@"server"]?p.serverAutoPick:([mode isEqualToString:@"cluster"]?p.clusterAutoPick:p.singleAutoPick);
    self.modeAutoSwitch.on=automatic;
    NSString *name=[mode isEqualToString:@"server"]?@"Server":([mode isEqualToString:@"cluster"]?@"Cluster":@"Single");
    self.modeAutoTitleLabel.text=[mode isEqualToString:@"server"]?@"Tự động nhận chùm":([mode isEqualToString:@"cluster"]?@"Tự động ghép & nhận":@"Tự động nhận đơn lẻ");
    NSString *method=[mode isEqualToString:@"server"]?([p.serverPickMethod isEqualToString:@"batch"]?@"BATCH":@"MPICK"):@"BATCH";
    self.modeStatusLabel.text=automatic?[NSString stringWithFormat:@"🟢 TỰ ĐỘNG · %@ · %@",name,method]:@"⚪ THỦ CÔNG · chỉ báo, không tự gửi";
    self.modeStatusLabel.textColor=automatic?UIColor.systemGreenColor:UIColor.secondaryLabelColor;
    self.serverMethodControl.selectedSegmentIndex=[p.serverPickMethod isEqualToString:@"batch"]?1:0;
    self.serverMethodControl.superview.hidden=![mode isEqualToString:@"server"];
    self.serverMethodNote.superview.hidden=![mode isEqualToString:@"server"];
    BOOL clusterMode=[mode isEqualToString:@"cluster"];
    BOOL showClusterSuggestions=clusterMode;
    self.clusterRecommendationStack.hidden=!showClusterSuggestions;
    self.radiusField.text=[NSString stringWithFormat:@"%ld",(long)p.requestMaxDistance];
    self.radiusUnitLabel.text=p.requestMaxDistance>=1000?[NSString stringWithFormat:@"Hiện tại · %.1f km",(double)p.requestMaxDistance/1000.0]:[NSString stringWithFormat:@"Hiện tại · %ld m",(long)p.requestMaxDistance];
}

- (void)modeChanged:(UISegmentedControl *)seg {
    APFPrefs *p=[APFPrefs shared];
    p.activeMode=seg.selectedSegmentIndex==1?@"server":(seg.selectedSegmentIndex==2?@"cluster":@"single");
    self.clusterRecommendationItems=@[];
    [p save]; [self.selectedClusterIDs removeAllObjects]; [self.selectedSingleIDs removeAllObjects]; self.visibleOrderMode=nil; self.visibleOrderItems=[NSMutableArray array];
    [self refreshModeControls]; [self renderVisibleOrderItems];
    APFVisualPageFeedback(self.orderCardsStack.superview);
    if ([[FridaController shared] isAttached]) [[FridaController shared] refreshNow];
    [self appendLocalLog:[NSString stringWithFormat:@"MODE → %@ · giữ riêng trạng thái Auto của chế độ; khóa một chu kỳ refresh.",p.activeMode]];
}

- (void)modeAutoSwitchChanged:(UISwitch *)sw {
    APFPrefs *p=[APFPrefs shared];
    if([p.activeMode isEqualToString:@"server"])p.serverAutoPick=sw.on;
    else if([p.activeMode isEqualToString:@"cluster"])p.clusterAutoPick=sw.on;
    else p.singleAutoPick=sw.on;
    [p save]; [self refreshModeControls]; [self renderVisibleOrderItems];
}

- (void)serverMethodChanged:(UISegmentedControl *)seg {
    APFPrefs *p=[APFPrefs shared]; p.serverPickMethod=seg.selectedSegmentIndex==1?@"batch":@"mpick";
    [p save]; [self refreshModeControls];
    [self renderVisibleOrderItems]; // BATCH/MPICK labels track the current method.
}

- (void)adjustRadius:(NSInteger)delta {
    APFPrefs *p=[APFPrefs shared]; NSInteger v=MAX(100,MIN(50000,p.requestMaxDistance+delta));
    p.requestMaxDistance=v; [p save]; [self refreshModeControls];
}
- (void)radiusMinusTapped { [self adjustRadius:-200]; }
- (void)radiusPlusTapped { [self adjustRadius:200]; }
- (void)radiusDoneTapped { [self.radiusField resignFirstResponder]; [self commitRadiusField]; }
- (void)radiusEditingDidEnd { [self commitRadiusField]; }
- (BOOL)textFieldShouldReturn:(UITextField *)textField { [textField resignFirstResponder]; [self commitRadiusField]; return YES; }
- (void)commitRadiusField {
    NSString *raw=[self.radiusField.text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    NSScanner *scanner=[NSScanner scannerWithString:raw]; long long n=0;
    if(!raw.length||![scanner scanLongLong:&n]||!scanner.isAtEnd){self.radiusField.text=[NSString stringWithFormat:@"%ld",(long)[APFPrefs shared].requestMaxDistance];return;}
    APFPrefs *p=[APFPrefs shared]; NSInteger v=(NSInteger)MAX(100,MIN(50000,n));
    if(v!=p.requestMaxDistance){p.requestMaxDistance=v;[p save];}
    [self refreshModeControls];
}

- (void)refreshOrdersPulled {
    if(![[FridaController shared] isAttached]){
        [self.orderRefreshControl endRefreshing]; [self appendLocalLog:@"Refresh thủ công yêu cầu Foody đã attach."]; return;
    }
    [self.orderLoadingIndicator startAnimating];
    NSUInteger ticket=++self.orderRefreshRequest;
    [[FridaController shared] refreshNow];
    __weak typeof(self) weakSelf=self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,(int64_t)(8*NSEC_PER_SEC)),dispatch_get_main_queue(),^{
        __strong typeof(weakSelf) self=weakSelf;
        if(!self || ticket!=self.orderRefreshRequest)return;
        [self.orderLoadingIndicator stopAnimating];
        [self.orderRefreshControl endRefreshing];
    });
}

- (void)orderSortChanged:(UISegmentedControl *)seg { [self renderVisibleOrderItems]; }

- (NSString *)formatMoney:(NSInteger)value {
    // Snapshot/card presentation runs on main; reuse instead of allocating one per amount.
    static NSNumberFormatter *fmt;
    static dispatch_once_t once;
    dispatch_once(&once,^{
        fmt=[[NSNumberFormatter alloc] init];
        fmt.numberStyle=NSNumberFormatterDecimalStyle;
        fmt.groupingSeparator=@".";
        fmt.locale=[[NSLocale alloc] initWithLocaleIdentifier:@"vi_VN"];
    });
    return [fmt stringFromNumber:@(value)] ?: [NSString stringWithFormat:@"%ld",(long)value];
}

- (void)showOrderItems:(NSArray<NSDictionary *> *)items mode:(NSString *)mode {
    if(![mode isEqualToString:[APFPrefs shared].activeMode])return;
    NSMutableArray<NSDictionary *> *incoming=[NSMutableArray arrayWithCapacity:items.count];
    for(id item in items)if([item isKindOfClass:NSDictionary.class])[incoming addObject:item];
    // Acknowledge a manual refresh even when Foody returns identical content.
    ++self.orderRefreshRequest;
    [self.orderLoadingIndicator stopAnimating];
    [self.orderRefreshControl endRefreshing];
    if([self.visibleOrderItems isEqualToArray:incoming] && [self.visibleOrderMode isEqualToString:mode])
        return;
    self.visibleOrderItems=incoming;
    self.visibleOrderMode=[mode copy];
    NSMutableSet<NSString *> *liveIDs=[NSMutableSet set];
    for(NSDictionary *item in incoming)
        for(id oid in ([item[@"orderIds"] isKindOfClass:NSArray.class]?item[@"orderIds"]:@[]))
            [liveIDs addObject:[oid description]];
    [self.selectedClusterIDs intersectSet:liveIDs];
    [self updateSingleSelectionUI];
    [self pruneManualPickStatusIfNeeded];
    if(self.orderCardBuilding){
        // Do not interrupt a partially prepared stack; render the newest feed next.
        self.orderNeedsAnotherRender=YES;
        self.orderCardsStack.userInteractionEnabled=NO;
    }else{
        [self scheduleOrderRender];
    }
}
- (void)scheduleOrderRender {
    if(!self.orderScreenVisible)return;
    // Leading-edge coalescing is bounded: a fast 50ms snapshot feed cannot
    // perpetually postpone updates to the visible list.
    if(self.orderRenderScheduled)return;
    self.orderRenderScheduled=YES;
    NSUInteger scheduledToken=++self.orderScheduleToken;
    self.orderCardsStack.userInteractionEnabled=NO;
    __weak typeof(self) weakSelf=self;
    // Thermal protection affects only presentation, never refresh or PICK.
    NSProcessInfoThermalState thermal=NSProcessInfo.processInfo.thermalState;
    NSTimeInterval uiInterval=thermal>=NSProcessInfoThermalStateSerious?.22:(thermal==NSProcessInfoThermalStateFair?.12:.065);
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,(int64_t)(uiInterval*NSEC_PER_SEC)),dispatch_get_main_queue(),^{
        __strong typeof(weakSelf) self=weakSelf;
        if(!self || !self.orderRenderScheduled || scheduledToken!=self.orderScheduleToken)return;
        self.orderRenderScheduled=NO;
        [self renderVisibleOrderItems];
    });
}

- (NSString *)manualStatusForOrderIDs:(NSArray *)ids {
    if(!ids.count)return @"";
    BOOL allSuccess=YES,hasSending=NO,hasUnknown=NO,hasFailed=NO;
    for(id value in ids){NSString *key=[value description];NSString *status=self.manualPickStatus[key]?:@"";
        if(![status isEqualToString:@"SUCCESS"])allSuccess=NO;
        if([status isEqualToString:@"SENDING"])hasSending=YES;
        if([status isEqualToString:@"UNKNOWN"])hasUnknown=YES;
        if([status isEqualToString:@"FAILED"]||[status isEqualToString:@"NOT_SENT"])hasFailed=YES;
    }
    if(hasUnknown)return @"UNKNOWN"; if(hasSending)return @"SENDING"; if(allSuccess)return @"SUCCESS"; if(hasFailed)return @"FAILED";
    return @"";
}

- (BOOL)clusterQuickPickBlockedForIDs:(NSArray *)ids {
    if(!ids.count)return YES;
    for(id oid in ids){
        NSString *status=self.manualPickStatus[[oid description]]?:@"";
        if([@[@"SENDING",@"SUCCESS",@"UNKNOWN"] containsObject:status])return YES;
    }
    return NO;
}

- (NSArray<NSNumber *> *)sortedSelectedClusterIDs {
    NSMutableArray<NSNumber *> *ids=[NSMutableArray array];
    for(NSString *value in self.selectedClusterIDs){NSInteger n=value.integerValue;if(n>0)[ids addObject:@(n)];}
    [ids sortUsingComparator:^NSComparisonResult(NSNumber *a,NSNumber *b){return [a compare:b];}];
    return ids;
}

- (BOOL)selectedIDsMatchClusterRecommendation:(NSArray<NSNumber *> *)ids {
    if(!ids.count)return NO;
    NSArray *wanted=[ids sortedArrayUsingSelector:@selector(compare:)];
    for(NSDictionary *rec in self.clusterRecommendationItems){
        NSArray *raw=[rec[@"orderIds"] isKindOfClass:NSArray.class]?rec[@"orderIds"]:@[];
        NSArray *candidate=[raw sortedArrayUsingComparator:^NSComparisonResult(id a,id b){return [a compare:b];}];
        if(candidate.count!=wanted.count)continue;
        BOOL equal=YES;for(NSUInteger i=0;i<wanted.count;i++)if([wanted[i] integerValue]!=[candidate[i] integerValue]){equal=NO;break;}
        if(equal)return YES;
    }
    return NO;
}

- (UIView *)orderAddressPanelWithShop:(NSString *)pickShop pickup:(NSString *)pick dropoff:(NSString *)drop {
    // Full-width address rows. Keep the location marker fixed-width so it cannot
    // absorb horizontal space and push the Shop/address text toward the right edge.
    UIView *addressPanel=[[UIView alloc] init]; addressPanel.backgroundColor=UIColor.tertiarySystemGroupedBackgroundColor; addressPanel.layer.cornerRadius=15;
    addressPanel.layer.borderWidth=0.5; addressPanel.layer.borderColor=[UIColor.separatorColor colorWithAlphaComponent:.35].CGColor;
    UIStackView *addressStack=[[UIStackView alloc] init]; addressStack.translatesAutoresizingMaskIntoConstraints=NO; addressStack.axis=UILayoutConstraintAxisVertical; addressStack.spacing=12;

    UIStackView *pickupBlock=[[UIStackView alloc] init]; pickupBlock.axis=UILayoutConstraintAxisVertical; pickupBlock.spacing=5; pickupBlock.alignment=UIStackViewAlignmentFill;
    UIStackView *pickupHeader=[[UIStackView alloc] init]; pickupHeader.axis=UILayoutConstraintAxisHorizontal; pickupHeader.alignment=UIStackViewAlignmentCenter; pickupHeader.spacing=7;
    UILabel *pickupIcon=[self makeControlLabel:@"●" size:12 weight:UIFontWeightBold color:UIColor.systemGreenColor];
    [pickupIcon.widthAnchor constraintEqualToConstant:13].active=YES;
    [pickupIcon setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    [pickupIcon setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    [pickupHeader addArrangedSubview:pickupIcon];
    [pickupHeader addArrangedSubview:[self makeControlLabel:@"ĐIỂM LẤY HÀNG" size:10 weight:UIFontWeightBold color:UIColor.systemGreenColor]];
    UILabel *shopLabel=[self makeControlLabel:pickShop size:15 weight:UIFontWeightSemibold color:UIColor.labelColor];
    shopLabel.numberOfLines=0;
    UILabel *pickupAddressLabel=[self makeControlLabel:pick size:14 weight:UIFontWeightMedium color:UIColor.secondaryLabelColor];
    pickupAddressLabel.numberOfLines=0;
    [pickupBlock addArrangedSubview:pickupHeader];
    [pickupBlock addArrangedSubview:shopLabel];
    [pickupBlock addArrangedSubview:pickupAddressLabel];

    UIView *routeDivider=[[UIView alloc] init]; routeDivider.backgroundColor=[UIColor.separatorColor colorWithAlphaComponent:.45]; routeDivider.translatesAutoresizingMaskIntoConstraints=NO;
    [routeDivider.heightAnchor constraintEqualToConstant:1].active=YES;

    UIStackView *dropBlock=[[UIStackView alloc] init]; dropBlock.axis=UILayoutConstraintAxisVertical; dropBlock.spacing=5; dropBlock.alignment=UIStackViewAlignmentFill;
    UIStackView *dropHeader=[[UIStackView alloc] init]; dropHeader.axis=UILayoutConstraintAxisHorizontal; dropHeader.alignment=UIStackViewAlignmentCenter; dropHeader.spacing=7;
    UILabel *dropIcon=[self makeControlLabel:@"●" size:12 weight:UIFontWeightBold color:UIColor.systemRedColor];
    [dropIcon.widthAnchor constraintEqualToConstant:13].active=YES;
    [dropIcon setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    [dropIcon setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    [dropHeader addArrangedSubview:dropIcon];
    [dropHeader addArrangedSubview:[self makeControlLabel:@"ĐIỂM GIAO HÀNG" size:10 weight:UIFontWeightBold color:UIColor.systemRedColor]];
    UILabel *dropAddressLabel=[self makeControlLabel:drop size:14 weight:UIFontWeightMedium color:UIColor.labelColor];
    dropAddressLabel.numberOfLines=0;
    [dropBlock addArrangedSubview:dropHeader];
    [dropBlock addArrangedSubview:dropAddressLabel];

    [addressStack addArrangedSubview:pickupBlock];
    [addressStack addArrangedSubview:routeDivider];
    [addressStack addArrangedSubview:dropBlock];
    [addressPanel addSubview:addressStack];
    [NSLayoutConstraint activateConstraints:@[
        [addressStack.topAnchor constraintEqualToAnchor:addressPanel.topAnchor constant:12],
        [addressStack.bottomAnchor constraintEqualToAnchor:addressPanel.bottomAnchor constant:-12],
        [addressStack.leadingAnchor constraintEqualToAnchor:addressPanel.leadingAnchor constant:12],
        [addressStack.trailingAnchor constraintEqualToAnchor:addressPanel.trailingAnchor constant:-12]
    ]];
    return addressPanel;
}

- (NSString *)routeDisplayText:(id)value fallback:(NSString *)fallback {
    return [value isKindOfClass:NSString.class] && [(NSString *)value length] ? value : fallback;
}

- (void)renderClusterRecommendations {
    NSString *mode=[APFPrefs shared].activeMode?:@"single";
    BOOL autoCluster=[APFPrefs shared].clusterAutoPick;
    if(self.recommendationCacheValid
       && [self.lastRenderedRecommendationMode isEqualToString:mode]
       && [self.lastRenderedRecommendations isEqualToArray:self.clusterRecommendationItems]
       && self.lastRenderedRecommendationAuto==autoCluster)return;
    self.recommendationCacheValid=YES;
    self.lastRenderedRecommendationMode=[mode copy];
    self.lastRenderedRecommendations=[self.clusterRecommendationItems copy]?:@[];
    self.lastRenderedRecommendationAuto=autoCluster;
    for(UIView *v in self.clusterRecommendationStack.arrangedSubviews){[self.clusterRecommendationStack removeArrangedSubview:v];[v removeFromSuperview];}
    if(![mode isEqualToString:@"cluster"]||!self.clusterRecommendationItems.count)return;
    [self.clusterRecommendationStack addArrangedSubview:[self makeControlLabel:@"TỔ HỢP CÙNG HƯỚNG ĐƯỢC ĐỀ XUẤT" size:10 weight:UIFontWeightBold color:UIColor.systemIndigoColor]];
    if (autoCluster) {
        [self.clusterRecommendationStack addArrangedSubview:[self makeControlLabel:@"🟢 Đang bật tự động · đề xuất trực tiếp, PICK nhanh khi khả dụng" size:10 weight:UIFontWeightMedium color:UIColor.systemGreenColor]];
    }
    NSUInteger index=0;
    for(NSDictionary *rec in self.clusterRecommendationItems){
        UIView *row=[self cardView]; row.layer.cornerRadius=18; row.backgroundColor=[UIColor secondarySystemGroupedBackgroundColor]; row.layer.borderWidth=.5; row.layer.borderColor=[UIColor.separatorColor colorWithAlphaComponent:.25].CGColor; row.layer.shadowOpacity=0;
        UIStackView *body=[[UIStackView alloc] init]; body.translatesAutoresizingMaskIntoConstraints=NO; body.axis=UILayoutConstraintAxisVertical; body.spacing=9;
        BOOL priceKnown=[rec[@"totalPrice"] isKindOfClass:NSNumber.class];
        BOOL verifiedCOD=[rec[@"totalCOD"] isKindOfClass:NSNumber.class]&&(!rec[@"codKnown"]||([rec[@"codKnown"] isKindOfClass:NSNumber.class]&&[rec[@"codKnown"] boolValue]));
        id shownCOD=rec[@"displayCOD"]?: (verifiedCOD?rec[@"totalCOD"]:nil);
        BOOL codKnown=[shownCOD isKindOfClass:NSNumber.class];
        BOOL kmKnown=[rec[@"routeDistanceKm"] isKindOfClass:NSNumber.class];
        NSInteger price=priceKnown?[rec[@"totalPrice"] integerValue]:0,count=[rec[@"orderCount"] integerValue],cod=codKnown?[shownCOD integerValue]:0;
        UIColor *directionColor=APFOrderDirectionColor(rec);row.layer.borderColor=directionColor.CGColor;row.layer.borderWidth=1;
        double km=kmKnown?[rec[@"routeDistanceKm"] doubleValue]:0,extra=[rec[@"kmPhatSinh"] doubleValue];
        NSString *type=@"Tổ hợp đề xuất";
        UIStackView *topRow=[[UIStackView alloc] init]; topRow.axis=UILayoutConstraintAxisHorizontal; topRow.alignment=UIStackViewAlignmentCenter; topRow.spacing=8;
        UILabel *priceLabel=[self makeControlLabel:(priceKnown?[NSString stringWithFormat:@"%@đ",[self formatMoney:price]]:@"Chưa xác định") size:21 weight:UIFontWeightBold color:UIColor.systemGreenColor];
        [topRow addArrangedSubview:priceLabel]; UIView *topSpacer=[[UIView alloc] init]; [topRow addArrangedSubview:topSpacer];
        UIView *typeBadgeContainer=[[UIView alloc] init];
        typeBadgeContainer.backgroundColor=[UIColor.systemBlueColor colorWithAlphaComponent:.10];
        typeBadgeContainer.layer.cornerRadius=9; typeBadgeContainer.layer.masksToBounds=YES;
        UILabel *typeBadge=[self makeControlLabel:type size:10 weight:UIFontWeightBold color:UIColor.systemBlueColor];
        typeBadge.translatesAutoresizingMaskIntoConstraints=NO;
        typeBadge.textAlignment=NSTextAlignmentCenter;
        typeBadge.numberOfLines=1;
        [typeBadgeContainer addSubview:typeBadge];
        [NSLayoutConstraint activateConstraints:@[
            [typeBadge.leadingAnchor constraintEqualToAnchor:typeBadgeContainer.leadingAnchor constant:9],
            [typeBadge.trailingAnchor constraintEqualToAnchor:typeBadgeContainer.trailingAnchor constant:-9],
            [typeBadge.topAnchor constraintEqualToAnchor:typeBadgeContainer.topAnchor constant:5],
            [typeBadge.bottomAnchor constraintEqualToAnchor:typeBadgeContainer.bottomAnchor constant:-5]
        ]];
        [topRow addArrangedSubview:typeBadgeContainer]; [body addArrangedSubview:topRow];

        NSString *meta=[NSString stringWithFormat:@"%@   ·   COD %@   ·   %ld đơn",kmKnown?[NSString stringWithFormat:@"%.2f km",km]:@"Chưa xác định",codKnown?[NSString stringWithFormat:@"%@đ",[self formatMoney:cod]]:@"Chưa xác định",(long)count];
        [body addArrangedSubview:[self makeControlLabel:meta size:11 weight:UIFontWeightMedium color:UIColor.secondaryLabelColor]];
        NSString *composition=[rec[@"composition"] isKindOfClass:NSString.class]?rec[@"composition"]:@"";
        if(composition.length)[body addArrangedSubview:[self makeControlLabel:composition size:12 weight:UIFontWeightSemibold color:UIColor.systemBlueColor]];
        if(!codKnown)[body addArrangedSubview:[self makeControlLabel:@"COD chưa đủ dữ liệu xác nhận" size:10 weight:UIFontWeightMedium color:UIColor.systemOrangeColor]];
        else if(verifiedCOD&&cod==0)[body addArrangedSubview:[self makeControlLabel:@"Toàn bộ COD 0đ" size:10 weight:UIFontWeightMedium color:UIColor.systemGreenColor]];
        NSInteger duration=[rec[@"estimatedDurationMinutes"] integerValue];
        if(duration>0)[body addArrangedSubview:[self makeControlLabel:[NSString stringWithFormat:@"Hoàn thành dự kiến: %ld phút (ước tính)",(long)duration] size:11 weight:UIFontWeightMedium color:UIColor.secondaryLabelColor]];

        [body addArrangedSubview:[self makeControlLabel:[NSString stringWithFormat:@"🧭 %@",APFOrderDirectionText(rec)] size:12 weight:UIFontWeightSemibold color:directionColor]];
        NSArray *ids=[rec[@"orderIds"] isKindOfClass:NSArray.class]?rec[@"orderIds"]:@[];
        NSMutableArray *displayIDs=[NSMutableArray array]; for(id oid in ids)[displayIDs addObject:[oid description]];
        [body addArrangedSubview:[self makeControlLabel:[NSString stringWithFormat:@"MÃ ĐƠN  %@",displayIDs.count?[displayIDs componentsJoinedByString:@" · "]:@"Chưa có ID"] size:10 weight:UIFontWeightSemibold color:UIColor.secondaryLabelColor]];
        NSArray *stops=[rec[@"stops"] isKindOfClass:NSArray.class]?rec[@"stops"]:@[];
        NSDictionary *firstPickup=nil,*lastDropoff=nil;
        for(id entry in stops){
            if(![entry isKindOfClass:NSDictionary.class])continue;
            NSDictionary *stop=entry;
            if(!firstPickup&&[stop[@"type"] isEqualToString:@"P"])firstPickup=stop;
            if([stop[@"type"] isEqualToString:@"D"])lastDropoff=stop;
        }
        NSString *pickShop=[self routeDisplayText:firstPickup[@"shop"] fallback:@"Tên Shop chưa có dữ liệu"];
        NSString *pick=[self routeDisplayText:firstPickup[@"address"] fallback:@"Điểm lấy chưa rõ"];
        NSString *drop=[self routeDisplayText:lastDropoff[@"address"] fallback:@"Điểm giao chưa rõ"];
        [body addArrangedSubview:[self orderAddressPanelWithShop:pickShop pickup:pick dropoff:drop]];
        [body addArrangedSubview:[self makeControlLabel:[NSString stringWithFormat:@"Cùng hướng · phát sinh %.2f km · detour %.2fx",extra,[rec[@"detourRatio"] doubleValue]] size:10 weight:UIFontWeightRegular color:UIColor.secondaryLabelColor]];
        id netProfit = rec[@"estimatedNetProfit"];
        if ([netProfit respondsToSelector:@selector(integerValue)] && ![netProfit isEqual:[NSNull null]]) {
            [body addArrangedSubview:[self makeControlLabel:[NSString stringWithFormat:@"Lợi nhuận ròng ước tính: %@đ · theo chi phí/km đã cấu hình",[self formatMoney:[netProfit integerValue]]] size:10 weight:UIFontWeightMedium color:UIColor.systemGreenColor]];
        }
        NSInteger etaCoverage = [rec[@"etaCoveragePercent"] integerValue];
        NSTimeInterval etaStart = [rec[@"etaEarliestAt"] doubleValue];
        NSTimeInterval etaEnd = [rec[@"etaLatestAt"] doubleValue];
        if (etaStart > 1000000000000.0) etaStart /= 1000.0;
        if (etaEnd > 1000000000000.0) etaEnd /= 1000.0;
        if (etaStart > 0 && etaEnd > 0 && [rec[@"etaSource"] isEqualToString:@"foody_estimated_times"]) {
            static NSDateFormatter *etaFormatter = nil;
            static dispatch_once_t etaFormatterOnce;
            dispatch_once(&etaFormatterOnce, ^{
                etaFormatter = [[NSDateFormatter alloc] init];
                etaFormatter.locale = [NSLocale localeWithLocaleIdentifier:@"vi_VN"];
                etaFormatter.dateFormat = @"HH:mm";
            });
            NSString *startText = [etaFormatter stringFromDate:[NSDate dateWithTimeIntervalSince1970:etaStart]] ?: @"—";
            NSString *endText = [etaFormatter stringFromDate:[NSDate dateWithTimeIntervalSince1970:etaEnd]] ?: @"—";
            [body addArrangedSubview:[self makeControlLabel:[NSString stringWithFormat:@"ETA do Foody cung cấp: %@–%@ · phủ %ld%% (không phải dự báo giao thông)",startText,endText,(long)etaCoverage] size:10 weight:UIFontWeightMedium color:UIColor.systemBlueColor]];
        } else {
            [body addArrangedSubview:[self makeControlLabel:@"Foody không cung cấp đủ mốc ETA cho tổ hợp này" size:10 weight:UIFontWeightRegular color:UIColor.secondaryLabelColor]];
        }
        BOOL filterPassed=[rec[@"filterPassed"] boolValue];
        NSString *filterText=filterPassed?@"Đạt bộ lọc tổng": [NSString stringWithFormat:@"Ngoài ngưỡng lọc tự động: %@",rec[@"filterReason"]?:@"không rõ"];
        [body addArrangedSubview:[self makeControlLabel:filterText size:10 weight:UIFontWeightMedium color:filterPassed?UIColor.systemGreenColor:UIColor.systemOrangeColor]];
        if (autoCluster) {
            [body addArrangedSubview:[self makeControlLabel:@"Đề xuất theo dõi · tự động hoặc PICK nhanh khi khả dụng" size:10 weight:UIFontWeightSemibold color:UIColor.secondaryLabelColor]];
        }
        // Automatic filter matches are informational for explicit manual PICK.
        BOOL quickEligible=![self clusterQuickPickBlockedForIDs:ids];
        UIButton *quick=[self makeButton:[NSString stringWithFormat:@"⚡ PICK nhanh tổ hợp %ld đơn · BATCH",(long)count] color:quickEligible?UIColor.systemBlueColor:UIColor.systemGrayColor];
        quick.enabled=quickEligible;
        quick.tag=index;[quick addTarget:self action:@selector(clusterQuickPickTapped:) forControlEvents:UIControlEventTouchUpInside];[body addArrangedSubview:quick];
        [row addSubview:body];[NSLayoutConstraint activateConstraints:@[[body.topAnchor constraintEqualToAnchor:row.topAnchor constant:14],[body.bottomAnchor constraintEqualToAnchor:row.bottomAnchor constant:-14],[body.leadingAnchor constraintEqualToAnchor:row.leadingAnchor constant:14],[body.trailingAnchor constraintEqualToAnchor:row.trailingAnchor constant:-14]]];
        [self.clusterRecommendationStack addArrangedSubview:row];index++;
    }
}

- (NSString *)cardIdentityForItem:(NSDictionary *)item {
    return [NSString stringWithFormat:@"%@|%@|%@",item[@"type"]?:@"",item[@"preGroupCode"]?:@"",item[@"orderIds"]?:@[]];
}

- (NSArray *)cardKeyForItem:(NSDictionary *)item mode:(NSString *)mode {
    NSArray *ids=[item[@"orderIds"] isKindOfClass:NSArray.class]?item[@"orderIds"]:@[];
    BOOL selected=NO;
    NSMutableSet *selection=[mode isEqualToString:@"single"]?self.selectedSingleIDs:self.selectedClusterIDs;
    for(id oid in ids)if([selection containsObject:[oid description]]){selected=YES;break;}
    return @[item,mode?:@"single",[APFPrefs shared].serverPickMethod?:@"batch",@(selected),[self manualStatusForOrderIDs:ids]?:@""];
}

- (void)updateOrderButtonTags:(UIView *)view index:(NSUInteger)index {
    if([view isKindOfClass:UIButton.class])view.tag=(NSInteger)index;
    for(UIView *child in view.subviews)[self updateOrderButtonTags:child index:index];
}

- (BOOL)singleItemEligible:(NSDictionary *)item {
    NSArray *ids=[item[@"orderIds"] isKindOfClass:NSArray.class]?item[@"orderIds"]:@[];
    if(ids.count!=1||![item[@"type"] isEqualToString:@"single"]||![item[@"available"] boolValue]||[item[@"unavailable"] boolValue]||[item[@"reserved"] boolValue]||[item[@"duplicateConflict"] boolValue])return NO;
    NSString *status=self.manualPickStatus[[ids.firstObject description]]?:@"";
    return ![@[@"SENDING",@"QUEUED",@"PREPARING",@"HANDOFF",@"SUBMITTED",@"UNKNOWN",@"SUCCESS",@"CONFIRMED_PICKED"] containsObject:status];
}
- (void)updateSingleSelectionUI {
    BOOL single=[[APFPrefs shared].activeMode isEqualToString:@"single"];
    self.singleSelectAll.hidden=!single;
    NSMutableSet *eligible=[NSMutableSet set];NSInteger price=0,cod=0;BOOL priceKnown=YES,codKnown=YES;
    if(single&&[self.visibleOrderMode isEqualToString:@"single"])for(NSDictionary *item in self.visibleOrderItems){
        if(![self singleItemEligible:item])continue;NSString *oid=[item[@"orderIds"][0] description];[eligible addObject:oid];
        if(![self.selectedSingleIDs containsObject:oid])continue;
        id p=item[@"shippingFee"],c=item[@"singleMatchCOD"]?:item[@"totalCOD"];if([p isKindOfClass:NSNumber.class])price+=[p integerValue];else priceKnown=NO;if([c isKindOfClass:NSNumber.class])cod+=[c integerValue];else codKnown=NO;
    }
    [self.selectedSingleIDs intersectSet:eligible];NSUInteger count=self.selectedSingleIDs.count;
    BOOL all=eligible.count&&count==eligible.count;APFApplyCompactCheck(self.singleSelectAll,all?1:(count?2:0),eligible.count>0,@"Chọn tất cả đơn khả dụng");
    BOOL show=single&&count>0;
    self.singleTotals.text=[NSString stringWithFormat:@"%lu đơn · Tổng phí %@ · COD %@",(unsigned long)count,priceKnown?[NSString stringWithFormat:@"%@đ",[self formatMoney:price]]:@"Chưa xác định",codKnown?[NSString stringWithFormat:@"%@đ",[self formatMoney:cod]]:@"Chưa xác định"];
    [self.singleBatchButton setTitle:[NSString stringWithFormat:@"PICK BATCH %lu ĐƠN",(unsigned long)count] forState:UIControlStateNormal];
    self.singleBatchButton.enabled=show;
    if(show==self.singleFooter.hidden){self.singleFooter.hidden=!show;if(show){self.scrollFullBottom.active=NO;self.scrollFooterBottom.active=YES;}else{self.scrollFooterBottom.active=NO;self.scrollFullBottom.active=YES;}}
}
- (void)toggleAllSingles {
    if(![[APFPrefs shared].activeMode isEqualToString:@"single"]||![self.visibleOrderMode isEqualToString:@"single"]||self.orderCardBuilding)return;
    NSMutableSet *all=[NSMutableSet set];for(NSDictionary *item in self.visibleOrderItems)if([self singleItemEligible:item])[all addObject:[item[@"orderIds"][0] description]];
    if([self.selectedSingleIDs isEqualToSet:all])[self.selectedSingleIDs removeAllObjects];else self.selectedSingleIDs=all;[self renderVisibleOrderItems];
}
- (void)clearSingleSelection {[self.selectedSingleIDs removeAllObjects];[self renderVisibleOrderItems];}
- (BOOL)gestureRecognizer:(UIGestureRecognizer *)recognizer shouldReceiveTouch:(UITouch *)touch {return APFCardTapAcceptsTouch(recognizer,touch);}
- (void)singleCardTapped:(UITapGestureRecognizer *)tap {
    if(tap.state!=UIGestureRecognizerStateRecognized)return;
    NSUInteger index=[self.orderCardsStack.arrangedSubviews indexOfObject:tap.view];
    if(index!=NSNotFound){APFVisualTapFeedback(tap.view);[self toggleSingleAtIndex:(NSInteger)index];}
}
- (void)singleSelectionTapped:(UIButton *)sender {[self toggleSingleAtIndex:sender.tag];}
- (void)toggleSingleAtIndex:(NSInteger)index {
    if(![[APFPrefs shared].activeMode isEqualToString:@"single"]||self.orderCardBuilding||self.orderRenderScheduled||index<0||index>=self.renderedOrderItems.count)return;
    NSDictionary *item=self.renderedOrderItems[index];if(![self.visibleOrderItems containsObject:item]||![self singleItemEligible:item])return;
    NSString *oid=[item[@"orderIds"][0] description];if([self.selectedSingleIDs containsObject:oid])[self.selectedSingleIDs removeObject:oid];else [self.selectedSingleIDs addObject:oid];[self renderVisibleOrderItems];
}
- (void)sendSingleBatchIDs:(NSArray<NSNumber *> *)ids {
    if(!ids.count||![[APFPrefs shared].activeMode isEqualToString:@"single"]||![self.visibleOrderMode isEqualToString:@"single"])return;
    NSMutableSet *eligible=[NSMutableSet set];for(NSDictionary *item in self.visibleOrderItems)if([self singleItemEligible:item])[eligible addObject:item[@"orderIds"][0]];
    for(NSNumber *oid in ids)if(![eligible containsObject:oid])return;
    for(NSNumber *oid in ids){self.manualPickStatus[oid.stringValue]=@"SENDING";[self.selectedSingleIDs removeObject:oid.stringValue];}
    [[FridaController shared] manualPickSingleBatchIDs:ids];[self renderVisibleOrderItems];
}
- (void)pickSelectedSingles {
    if(self.orderCardBuilding||self.orderRenderScheduled)return;
    [self updateSingleSelectionUI];NSMutableArray *ids=[NSMutableArray array];for(NSDictionary *item in self.renderedOrderItems){NSArray *memberIDs=item[@"orderIds"];if(memberIDs.count==1&&[self.selectedSingleIDs containsObject:[memberIDs[0] description]])[ids addObject:memberIDs[0]];}[self sendSingleBatchIDs:ids];
}

- (void)renderVisibleOrderItems {
    if(!self.orderScreenVisible)return;
    // User decisions, statuses and modes preempt any pending automatic refresh.
    self.orderRenderScheduled=NO;
    ++self.orderScheduleToken; // Invalidate an older scheduled callback.
    NSUInteger generation=++self.orderRenderGeneration;
    self.orderCardBuilding=YES;
    self.orderNeedsAnotherRender=NO;
    self.orderCardsStack.userInteractionEnabled=NO;
    NSString *mode=[APFPrefs shared].activeMode?:@"single";
    BOOL clusterMode=[mode isEqualToString:@"cluster"];
    [self updateSingleSelectionUI];
    NSArray *sorted=[self.visibleOrderItems sortedArrayUsingComparator:^NSComparisonResult(NSDictionary *a,NSDictionary *b){
        if(clusterMode){
            BOOL aGroup=[a[@"type"] isEqualToString:@"server_group"];
            BOOL bGroup=[b[@"type"] isEqualToString:@"server_group"];
            if(aGroup!=bGroup)return aGroup?NSOrderedAscending:NSOrderedDescending;
        }
        if(self.orderSortControl.selectedSegmentIndex==1){double da=[a[@"distanceKm"] isKindOfClass:NSNumber.class]?[a[@"distanceKm"] doubleValue]:DBL_MAX,db=[b[@"distanceKm"] isKindOfClass:NSNumber.class]?[b[@"distanceKm"] doubleValue]:DBL_MAX;return da<db?NSOrderedAscending:(da>db?NSOrderedDescending:NSOrderedSame);}
        NSString *priceKey=[mode isEqualToString:@"single"]?@"singleMatchPrice":@"totalShippingFee";
        NSInteger pa=[a[priceKey] isKindOfClass:NSNumber.class]?[a[priceKey] integerValue]:-1,pb=[b[priceKey] isKindOfClass:NSNumber.class]?[b[priceKey] integerValue]:-1;return pa>pb?NSOrderedAscending:(pa<pb?NSOrderedDescending:NSOrderedSame);
    }];
    NSUInteger manualEligibleCount=0,autoFilterCount=0;
    for(NSDictionary *item in sorted){
        BOOL available=[item[@"available"] boolValue];
        BOOL compatible=clusterMode ? ([item[@"type"] isEqualToString:@"single"] || [item[@"type"] isEqualToString:@"server_group"]) :
            ([mode isEqualToString:@"single"] ? [item[@"type"] isEqualToString:@"single"] : [item[@"type"] isEqualToString:@"server_group"]);
        if(available&&compatible&&(![mode isEqualToString:@"single"]||[self singleItemEligible:item]))manualEligibleCount++;
        if(available&&compatible&&[item[@"filterPassed"] boolValue]&&(![mode isEqualToString:@"single"]||([item[@"autoEligible"] boolValue]&&[self singleItemEligible:item])))autoFilterCount++;
    }
    self.orderListStatusLabel.text=sorted.count?[NSString stringWithFormat:@"%lu bản ghi Foody · %lu có thể PICK thủ công · %lu đạt bộ lọc tự động · %@",(unsigned long)sorted.count,(unsigned long)manualEligibleCount,(unsigned long)autoFilterCount,mode]:@"Foody chưa trả đơn nào. Kéo xuống để làm mới.";

    if(clusterMode && sorted.count){
        NSUInteger matching=0;
        for(NSDictionary *rec in self.clusterRecommendationItems)if([rec[@"filterPassed"] boolValue])matching++;
        self.orderListStatusLabel.text=[NSString stringWithFormat:@"%lu bản ghi Foody · %lu tổ hợp đạt bộ lọc · %lu có thể PICK thủ công · Cluster",(unsigned long)sorted.count,(unsigned long)matching,(unsigned long)manualEligibleCount];
    }
    BOOL showClusterSuggestions=clusterMode;
    self.clusterRecommendationStack.hidden=!showClusterSuggestions;
    [self renderClusterRecommendations];
    // Reuse exact cards including mode, manual status, selection and displayed data.
    // Keep old cards in place until commit; indices never refer to the new list early.
    NSMutableArray *keys=[NSMutableArray arrayWithCapacity:sorted.count];
    for(NSDictionary *item in sorted)[keys addObject:[self cardKeyForItem:item mode:mode]];
    self.pendingCardKeys=keys;
    self.pendingReusedCards=[NSMutableDictionary dictionary];
    self.reusableCardIndexes=[NSMutableDictionary dictionary];
    NSArray *oldCards=self.orderCardsStack.arrangedSubviews;
    if(self.renderedCardKeys.count==oldCards.count && self.renderedOrderItems.count==oldCards.count){
        if([self.renderedCardKeys isEqualToArray:keys]){
            self.renderedOrderItems=sorted;
            self.orderCardBuilding=NO;
            self.orderCardsStack.userInteractionEnabled=YES;
            self.pendingCardKeys=nil;
            return;
        }
        for(NSUInteger i=0;i<oldCards.count;i++){
            NSString *identity=[self cardIdentityForItem:self.renderedOrderItems[i]];
            NSMutableArray *indexes=self.reusableCardIndexes[identity];
            if(!indexes){indexes=[NSMutableArray array];self.reusableCardIndexes[identity]=indexes;}
            [indexes addObject:@(i)];
        }
    }
    // Prepare new cards offscreen in short slices. Swap the entire list once,
    // preserving visible cards and scroll position until the new mapping is ready.
    UIStackView *prepared=[[UIStackView alloc] init];
    prepared.translatesAutoresizingMaskIntoConstraints=NO;
    prepared.axis=UILayoutConstraintAxisVertical;
    prepared.spacing=8;
    if(!sorted.count){
        [self commitPreparedOrderCards:prepared items:sorted generation:generation];
        return;
    }
    [self appendPreparedOrderCards:prepared items:sorted mode:mode clusterMode:clusterMode start:0 generation:generation];
}
- (void)appendPreparedOrderCards:(UIStackView *)prepared items:(NSArray<NSDictionary *> *)sorted
                            mode:(NSString *)mode clusterMode:(BOOL)clusterMode
                           start:(NSUInteger)start generation:(NSUInteger)generation {
    if(generation!=self.orderRenderGeneration)return;
    NSUInteger end=MIN(sorted.count,start+8);
    for(NSUInteger index=start;index<end;index++){
        NSDictionary *item=sorted[index];
        NSMutableArray<NSNumber *> *oldIndexes=self.reusableCardIndexes[[self cardIdentityForItem:item]];
        NSNumber *reuseIndex=nil;
        for(NSNumber *candidate in oldIndexes){
            NSUInteger oldIndex=candidate.unsignedIntegerValue;
            if(oldIndex<self.renderedCardKeys.count && [self.renderedCardKeys[oldIndex] isEqual:self.pendingCardKeys[index]]){reuseIndex=candidate;break;}
        }
        if(reuseIndex && reuseIndex.unsignedIntegerValue<self.orderCardsStack.arrangedSubviews.count){
            self.pendingReusedCards[@(index)]=self.orderCardsStack.arrangedSubviews[reuseIndex.unsignedIntegerValue];
            [oldIndexes removeObject:reuseIndex];
            [prepared addArrangedSubview:[[UIView alloc] init]]; // offscreen slot, replaced atomically at commit
            continue;
        }
        UIView *card=[self cardView]; card.layer.cornerRadius=18; card.backgroundColor=[UIColor secondarySystemGroupedBackgroundColor]; card.layer.borderWidth=.5; card.layer.borderColor=[UIColor.separatorColor colorWithAlphaComponent:.25].CGColor; card.layer.shadowOpacity=0;
        NSArray *ids=[item[@"orderIds"] isKindOfClass:NSArray.class]?item[@"orderIds"]:@[];
        BOOL unavailable=[item[@"unavailable"] boolValue]||![item[@"available"] boolValue];
        BOOL duplicate=[item[@"duplicateConflict"] boolValue];
        if(unavailable)card.alpha=0.58;
        UIStackView *body=[[UIStackView alloc] init]; body.translatesAutoresizingMaskIntoConstraints=NO; body.axis=UILayoutConstraintAxisVertical; body.spacing=9;
        id shownCOD=[mode isEqualToString:@"single"]?(item[@"singleMatchCOD"]?:item[@"totalCOD"]):(item[@"displayCOD"]?:item[@"totalCOD"]);
        BOOL priceKnown=[item[@"totalPrice"] isKindOfClass:NSNumber.class],codKnown=[shownCOD isKindOfClass:NSNumber.class],kmKnown=[item[@"distanceKm"] isKindOfClass:NSNumber.class];
        NSInteger price=priceKnown?[item[@"totalPrice"] integerValue]:0,cod=codKnown?[shownCOD integerValue]:0,count=[item[@"orderCount"] integerValue];
        double km=kmKnown?[item[@"distanceKm"] doubleValue]:0;
        UIColor *directionColor=APFOrderDirectionColor(item);card.layer.borderColor=directionColor.CGColor;card.layer.borderWidth=1;
        NSString *type=[item[@"title"] isKindOfClass:NSString.class]?item[@"title"]:([item[@"type"] isEqualToString:@"server_group"]?@"Chùm Server":@"Đơn lẻ");
        NSMutableArray *displayIDs=[NSMutableArray array]; for(id oid in ids)[displayIDs addObject:[oid description]];
        NSString *pickShop=[item[@"pickupShop"] isKindOfClass:NSString.class] && [item[@"pickupShop"] length] ? item[@"pickupShop"] : @"Tên Shop chưa có dữ liệu";
        NSString *pick=[item[@"pickupAddress"] isKindOfClass:NSString.class]?item[@"pickupAddress"]:@"Điểm lấy chưa rõ";
        NSString *drop=[item[@"dropoffAddress"] isKindOfClass:NSString.class]?item[@"dropoffAddress"]:@"Điểm giao chưa rõ";
        UIStackView *topRow=[[UIStackView alloc] init]; topRow.axis=UILayoutConstraintAxisHorizontal; topRow.alignment=UIStackViewAlignmentCenter; topRow.spacing=8;
        BOOL singleMode=[mode isEqualToString:@"single"];
        id shippingFee=singleMode?item[@"shippingFee"]:item[@"totalShippingFee"];
        NSString *mainPrice=[shippingFee isKindOfClass:NSNumber.class]?[NSString stringWithFormat:@"%@đ",[self formatMoney:[shippingFee integerValue]]]:@"Chưa xác định";
        UILabel *priceLabel=[self makeControlLabel:mainPrice size:21 weight:UIFontWeightBold color:UIColor.systemGreenColor];
        if([mode isEqualToString:@"single"]){
            UIButton *check=[UIButton buttonWithType:UIButtonTypeSystem];BOOL selected=[self.pendingCardKeys[index][3] boolValue];check.tag=index;check.enabled=[self singleItemEligible:item];check.accessibilityLabel=[NSString stringWithFormat:@"Chọn đơn %@",ids.firstObject?:@"?"];check.accessibilityTraits=UIAccessibilityTraitButton|(selected?UIAccessibilityTraitSelected:0);[check.widthAnchor constraintEqualToConstant:44].active=YES;[check.heightAnchor constraintEqualToConstant:44].active=YES;APFApplyCompactCheck(check,selected?1:0,check.enabled,nil);[check addTarget:self action:@selector(singleSelectionTapped:) forControlEvents:UIControlEventTouchUpInside];[topRow addArrangedSubview:check];
            UITapGestureRecognizer *tap=[[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(singleCardTapped:)];tap.delegate=self;[card addGestureRecognizer:tap];
        }
        [topRow addArrangedSubview:priceLabel]; UIView *topSpacer=[[UIView alloc] init]; [topRow addArrangedSubview:topSpacer];
        UIView *typeBadgeContainer=[[UIView alloc] init];
        typeBadgeContainer.backgroundColor=[UIColor.systemBlueColor colorWithAlphaComponent:.10];
        typeBadgeContainer.layer.cornerRadius=9; typeBadgeContainer.layer.masksToBounds=YES;
        UILabel *typeBadge=[self makeControlLabel:type size:10 weight:UIFontWeightBold color:UIColor.systemBlueColor];
        typeBadge.translatesAutoresizingMaskIntoConstraints=NO;
        typeBadge.textAlignment=NSTextAlignmentCenter;
        typeBadge.numberOfLines=1;
        [typeBadgeContainer addSubview:typeBadge];
        [NSLayoutConstraint activateConstraints:@[
            [typeBadge.leadingAnchor constraintEqualToAnchor:typeBadgeContainer.leadingAnchor constant:9],
            [typeBadge.trailingAnchor constraintEqualToAnchor:typeBadgeContainer.trailingAnchor constant:-9],
            [typeBadge.topAnchor constraintEqualToAnchor:typeBadgeContainer.topAnchor constant:5],
            [typeBadge.bottomAnchor constraintEqualToAnchor:typeBadgeContainer.bottomAnchor constant:-5]
        ]];
        [topRow addArrangedSubview:typeBadgeContainer]; [body addArrangedSubview:topRow];
        // Actual server groups share the fee design in Server and Cluster; singles keep the old list.
        // Per-member "#id · fee" rows are not rendered in any mode.
        BOOL compactServerGroup=([mode isEqualToString:@"server"]||clusterMode)&&[item[@"type"] isEqualToString:@"server_group"];
        if(compactServerGroup){
            UILabel *originalFee=[self apfOriginalFeeLabel:item[@"totalEarnings"] shipping:shippingFee sourceGroup:NO];
            if(originalFee)[body addArrangedSubview:originalFee];
        }

        // Metadata-first hierarchy: price, route summary and delivery IDs stay above addresses.
        NSString *meta=[NSString stringWithFormat:@"%@ · COD %@ · %ld đơn",kmKnown?[NSString stringWithFormat:@"%.2f km",km]:@"Chưa xác định",codKnown?[NSString stringWithFormat:@"%@đ",[self formatMoney:cod]]:@"Chưa xác định",(long)count];
        [body addArrangedSubview:[self makeControlLabel:meta size:11 weight:UIFontWeightMedium color:UIColor.secondaryLabelColor]];
        [body addArrangedSubview:[self makeControlLabel:[NSString stringWithFormat:@"🧭 %@",APFOrderDirectionText(item)] size:12 weight:UIFontWeightSemibold color:directionColor]];
        NSDictionary *extra=[item[@"displayInfo"] isKindOfClass:NSDictionary.class]?item[@"displayInfo"]:nil;
        NSString *foodCode=[extra[@"foodOrderCode"] isKindOfClass:NSString.class]?extra[@"foodOrderCode"]:@"";
        NSString *visibleCode=displayIDs.count?[displayIDs componentsJoinedByString:@" · "]:@"Chưa có ID";
        [body addArrangedSubview:[self makeControlLabel:[NSString stringWithFormat:@"MÃ ĐƠN  %@",visibleCode] size:10 weight:UIFontWeightSemibold color:UIColor.secondaryLabelColor]];
        UIView *addressPanel=[self orderAddressPanelWithShop:pickShop pickup:pick dropoff:drop];
        [body addArrangedSubview:addressPanel];
        // These are read-only display fields, not COD/earnings/filter inputs.
        if(extra){
            NSString *externalCode=[extra[@"externalOrderCode"] isKindOfClass:NSString.class]?extra[@"externalOrderCode"]:@"";
            NSString *code=foodCode.length?foodCode:externalCode;
            if(code.length)[body addArrangedSubview:[self makeControlLabel:[NSString stringWithFormat:@"Mã vận đơn: %@",code] size:12 weight:UIFontWeightMedium color:UIColor.secondaryLabelColor]];
            id receiver=extra[@"receiverPaymentAmount"],surge=extra[@"surgeFee"];
            NSMutableArray *extraLines=[NSMutableArray array];
            if([receiver isKindOfClass:NSNumber.class]&&(!codKnown||[receiver integerValue]!=cod))[extraLines addObject:[NSString stringWithFormat:@"Thu người nhận: %@đ",[self formatMoney:[receiver integerValue]]]];
            if([surge isKindOfClass:NSNumber.class]&&[surge doubleValue]>0)[extraLines addObject:[NSString stringWithFormat:@"Phụ phí: %@đ",[self formatMoney:[surge integerValue]]]];
            if(extraLines.count)[body addArrangedSubview:[self makeControlLabel:[extraLines componentsJoinedByString:@" · "] size:12 weight:UIFontWeightMedium color:UIColor.labelColor]];
        }
        NSArray *safetyItems=[item[@"safetyReasons"] isKindOfClass:NSArray.class]?item[@"safetyReasons"]:@[];
        NSString *safety=[safetyItems componentsJoinedByString:@" · "];
        if(duplicate)[body addArrangedSubview:[self makeControlLabel:@"ID trùng với unit khác · không cho PICK" size:10 weight:UIFontWeightSemibold color:UIColor.systemRedColor]];
        else if(safety.length)[body addArrangedSubview:[self makeControlLabel:safety size:10 weight:UIFontWeightSemibold color:UIColor.systemRedColor]];
        if([item[@"reserved"] boolValue]){
            NSString *reservation=[item[@"reservationStatus"] isKindOfClass:NSString.class]?item[@"reservationStatus"]:@"RESERVED";
            NSString *reservationText=[reservation isEqualToString:@"UNKNOWN"]?@"⚠️ UNKNOWN · chưa rõ kết quả · cần đối soát trước khi thử lại":([reservation isEqualToString:@"PICKED"]?@"✅ Đã xác nhận PICK · giữ khóa chống PICK trùng":@"🛡 RESERVED · request đang chờ hoặc ID đang được bảo vệ");
            UIColor *reservationColor=[reservation isEqualToString:@"UNKNOWN"]?UIColor.systemOrangeColor:([reservation isEqualToString:@"PICKED"]?UIColor.systemGreenColor:UIColor.systemBlueColor);
            [body addArrangedSubview:[self makeControlLabel:reservationText size:10 weight:UIFontWeightSemibold color:reservationColor]];
        }
        if(!duplicate&&!safety.length&&clusterMode&&[item[@"clusterReason"] isKindOfClass:NSString.class]&&[item[@"clusterReason"] length])
            [body addArrangedSubview:[self makeControlLabel:item[@"clusterReason"] size:10 weight:UIFontWeightSemibold color:UIColor.systemRedColor]];
        else if(!duplicate&&!safety.length&&![item[@"filterPassed"] boolValue])
            [body addArrangedSubview:[self makeControlLabel:[NSString stringWithFormat:(clusterMode?@"Ngoài ngưỡng lọc tự động: %@":@"Ngoài ngưỡng lọc tự động: %@ · PICK thủ công vẫn được"),item[@"filterReason"]?:@"không rõ"] size:10 weight:UIFontWeightMedium color:UIColor.systemOrangeColor]];
        if([mode isEqualToString:@"single"]){
            if([item[@"filterPassed"] boolValue]&&[item[@"autoEligible"] boolValue])[body addArrangedSubview:[self makeControlLabel:@"✓ Khớp bộ lọc Single" size:10 weight:UIFontWeightMedium color:UIColor.systemGreenColor]];
            else if(safety.length||duplicate)[body addArrangedSubview:[self makeControlLabel:[NSString stringWithFormat:@"Không khớp bộ lọc: %@",item[@"filterReason"]?:@"Chưa xác định"] size:10 weight:UIFontWeightMedium color:UIColor.systemOrangeColor]];
        }
        {
            BOOL isGroup=[item[@"type"] isEqualToString:@"server_group"];
            BOOL isSingle=[item[@"type"] isEqualToString:@"single"];
            BOOL modeCompatible=clusterMode?(isGroup||isSingle):([mode isEqualToString:@"single"]?isSingle:([mode isEqualToString:@"server"]?isGroup:NO));
            BOOL isReserved=[item[@"reserved"] boolValue];
            BOOL eligible=modeCompatible&&!unavailable&&!duplicate&&!isReserved&&ids.count>0;
            NSString *serverMethod=self.pendingCardKeys[index][2];
            BOOL serverUsesBatch=[serverMethod caseInsensitiveCompare:@"batch"]==NSOrderedSame;
            NSString *method=clusterMode?@"BATCH":([mode isEqualToString:@"server"]?(serverUsesBatch?@"BATCH":@"MPICK"):@"/pick");
            NSString *buttonTitle=modeCompatible?[NSString stringWithFormat:@"PICK · %@",method]:([item[@"type"] isEqualToString:@"invalid_group"]?@"Chùm thiếu mã server hợp lệ":([mode isEqualToString:@"single"]?@"Chùm server · chuyển sang Server":@"Đơn lẻ · chế độ Server chỉ nhận chùm"));
            if(clusterMode&&modeCompatible)buttonTitle=isGroup?[NSString stringWithFormat:@"PICK chùm Server %lu đơn · BATCH",(unsigned long)ids.count]:@"PICK đơn lẻ · BATCH";
            if([mode isEqualToString:@"single"]){eligible=[self singleItemEligible:item];buttonTitle=[item[@"fromServerGroup"] boolValue]?@"PICK riêng đơn · BATCH":@"PICK đơn lẻ · BATCH";}
            NSString *pickStatus=self.pendingCardKeys[index][4];
            if([pickStatus isEqualToString:@"SENDING"]){buttonTitle=@"Đang gửi…";eligible=NO;}
            else if([pickStatus isEqualToString:@"SUCCESS"]){buttonTitle=@"✅ Thành công";eligible=NO;}
            else if([pickStatus isEqualToString:@"UNKNOWN"]){buttonTitle=@"⚠️ UNKNOWN · kiểm tra trước";eligible=NO;}
            else if([pickStatus isEqualToString:@"FAILED"]){buttonTitle=@"❌ Thất bại · thử lại";eligible=modeCompatible&&!unavailable&&!duplicate&&ids.count>0;}
            if(unavailable||duplicate||isReserved)eligible=NO;
            if([mode isEqualToString:@"single"]&&![self singleItemEligible:item]){
                eligible=NO;NSString *raw=self.manualPickStatus[[ids.firstObject description]]?:@"";
                if([@[@"QUEUED",@"PREPARING",@"HANDOFF",@"SUBMITTED"] containsObject:raw])buttonTitle=@"Đang chờ phản hồi…";
                else if([raw isEqualToString:@"CONFIRMED_PICKED"])buttonTitle=@"Đã đối soát nhận đơn";
            }
            UIButton *pickButton=[self makeButton:buttonTitle color:eligible?UIColor.systemBlueColor:UIColor.systemGrayColor];pickButton.tag=index;pickButton.enabled=eligible;
            [pickButton addTarget:self action:@selector(manualPickCardTapped:) forControlEvents:UIControlEventTouchUpInside];[body addArrangedSubview:pickButton];
        }
        [card addSubview:body];[NSLayoutConstraint activateConstraints:@[[body.topAnchor constraintEqualToAnchor:card.topAnchor constant:14],[body.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-14],[body.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:14],[body.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-14]]];
        [prepared addArrangedSubview:card];
    }
    if(generation!=self.orderRenderGeneration)return;
    if(end>=sorted.count){
        [self commitPreparedOrderCards:prepared items:sorted generation:generation];
        return;
    }
    __weak typeof(self) weakSelf=self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,(int64_t)(.008*NSEC_PER_SEC)),dispatch_get_main_queue(),^{
        __strong typeof(weakSelf) self=weakSelf;
        if(!self || generation!=self.orderRenderGeneration)return;
        [self appendPreparedOrderCards:prepared items:sorted mode:mode clusterMode:clusterMode start:end generation:generation];
    });
}
- (void)commitPreparedOrderCards:(UIStackView *)prepared items:(NSArray<NSDictionary *> *)sorted
                      generation:(NSUInteger)generation {
    if(generation!=self.orderRenderGeneration)return;
    UIStackView *parent=(UIStackView *)self.orderCardsStack.superview;
    if(![parent isKindOfClass:UIStackView.class])return;
    NSUInteger index=[parent.arrangedSubviews indexOfObject:self.orderCardsStack];
    if(index==NSNotFound)return;
    UIStackView *old=self.orderCardsStack;
    NSArray *oldCards=old.arrangedSubviews;
    BOOL inPlace=oldCards.count==sorted.count&&self.pendingReusedCards.count>0;
    if(inPlace)for(NSNumber *position in self.pendingReusedCards){
        if(oldCards[position.unsignedIntegerValue]!=self.pendingReusedCards[position]){inPlace=NO;break;}
    }
    if(inPlace){
        NSArray *newCards=prepared.arrangedSubviews;
        [UIView performWithoutAnimation:^{
            for(NSUInteger i=0;i<sorted.count;i++){
                if(self.pendingReusedCards[@(i)])continue;
                UIView *oldCard=oldCards[i],*newCard=newCards[i];
                [prepared removeArrangedSubview:newCard];[newCard removeFromSuperview];
                [old removeArrangedSubview:oldCard];[oldCard removeFromSuperview];
                [old insertArrangedSubview:newCard atIndex:i];
            }
        }];
    }else{
    for(NSUInteger i=0;i<sorted.count;i++){
        UIView *reused=self.pendingReusedCards[@(i)];
        if(!reused)continue;
        UIView *slot=prepared.arrangedSubviews[i];
        [prepared removeArrangedSubview:slot];[slot removeFromSuperview];
        [old removeArrangedSubview:reused];[reused removeFromSuperview];
        [self updateOrderButtonTags:reused index:i];
        [prepared insertArrangedSubview:reused atIndex:i];
    }
    [parent insertArrangedSubview:prepared atIndex:index];
    [parent removeArrangedSubview:old];
    [old removeFromSuperview];
    self.orderCardsStack=prepared;
    }
    self.renderedOrderItems=sorted;
    self.renderedCardKeys=self.pendingCardKeys;
    self.pendingCardKeys=nil;
    self.pendingReusedCards=nil;
    self.reusableCardIndexes=nil;
    self.orderCardBuilding=NO;
    if(self.orderNeedsAnotherRender){
        self.orderNeedsAnotherRender=NO;
        [self scheduleOrderRender];
    }else{
        self.orderCardsStack.userInteractionEnabled=YES;
    }
}

- (void)clusterUnitSelectionTapped:(UIButton *)sender {
    NSArray *displayed=self.renderedOrderItems?:self.visibleOrderItems;if(sender.tag>=displayed.count)return;
    NSDictionary *item=displayed[sender.tag];NSArray *ids=[item[@"orderIds"] isKindOfClass:NSArray.class]?item[@"orderIds"]:@[];
    NSInteger maxOrders=MAX(2,[APFPrefs shared].smartClusterMaxOrders);NSMutableSet *next=[self.selectedClusterIDs mutableCopy];
    BOOL alreadySelected=NO;for(id oid in ids)if([next containsObject:[oid description]])alreadySelected=YES;
    if(alreadySelected){for(id oid in ids)[next removeObject:[oid description]];}
    else {
        for(id oid in ids)[next addObject:[oid description]];
        if(next.count>maxOrders){[self appendLocalLog:[NSString stringWithFormat:@"Chọn vượt MAX_ORDERS=%ld; không thêm unit.",(long)maxOrders]];return;}
    }
    self.selectedClusterIDs=next;UIImpactFeedbackGenerator *haptic=[[UIImpactFeedbackGenerator alloc] initWithStyle:UIImpactFeedbackStyleLight];[haptic impactOccurred];[self renderVisibleOrderItems];
}

- (void)clusterRecommendationTapped:(UIButton *)sender {
    if(sender.tag<0||sender.tag>=self.lastRenderedRecommendations.count)return;
    NSDictionary *rec=self.lastRenderedRecommendations[sender.tag];if(![self.clusterRecommendationItems containsObject:rec])return;NSArray *ids=[rec[@"orderIds"] isKindOfClass:NSArray.class]?rec[@"orderIds"]:@[];
    NSMutableSet *next=[NSMutableSet set];for(id oid in ids)[next addObject:[oid description]];self.selectedClusterIDs=next;
    UIImpactFeedbackGenerator *haptic=[[UIImpactFeedbackGenerator alloc] initWithStyle:UIImpactFeedbackStyleLight];[haptic impactOccurred];[self renderVisibleOrderItems];
}

- (void)clusterQuickPickTapped:(UIButton *)sender {
    if(![[APFPrefs shared].activeMode isEqualToString:@"cluster"]||sender.tag<0||sender.tag>=self.lastRenderedRecommendations.count)return;
    NSDictionary *rec=self.lastRenderedRecommendations[sender.tag];
    NSArray *ids=[rec[@"orderIds"] isKindOfClass:NSArray.class]?rec[@"orderIds"]:@[];
    if(!sender.enabled||!ids.count||![self.clusterRecommendationItems containsObject:rec]||[self clusterQuickPickBlockedForIDs:ids])return;
    NSString *status=[self manualStatusForOrderIDs:ids];if(status.length&&![status isEqualToString:@"FAILED"])return;
    NSMutableSet *next=[NSMutableSet set];for(id oid in ids)[next addObject:[oid description]];self.selectedClusterIDs=next;
    [self clusterPickSelectedTapped];
}

- (void)clusterPickSelectedTapped {
    NSArray<NSNumber *> *ids=[self sortedSelectedClusterIDs];
    if(![self selectedIDsMatchClusterRecommendation:ids]){UIAlertController *a=[UIAlertController alertControllerWithTitle:@"Chưa phải tổ hợp hợp lệ" message:@"Hãy chọn đúng các đơn/chùm thuộc một đề xuất Cluster cùng hướng đang hiển thị." preferredStyle:UIAlertControllerStyleAlert];[a addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleDefault handler:nil]];[self presentViewController:a animated:YES completion:nil];return;}
    for(NSNumber *oid in ids)self.manualPickStatus[oid.stringValue]=@"SENDING";
    self.recommendationCacheValid=NO;
    [[FridaController shared] manualPickOrderIDs:ids mode:@"cluster"];[self renderVisibleOrderItems];
}

- (void)manualPickCardTapped:(UIButton *)sender {
    NSArray *displayed=self.renderedOrderItems?:self.visibleOrderItems;if(sender.tag<0||sender.tag>=displayed.count)return;
    NSDictionary *item=displayed[sender.tag];NSArray *ids=[item[@"orderIds"] isKindOfClass:NSArray.class]?item[@"orderIds"]:@[];if(!ids.count)return;
    NSString *mode=[APFPrefs shared].activeMode?:@"single";
    if([mode isEqualToString:@"single"]){
        if(!sender.enabled||self.orderCardBuilding||self.orderRenderScheduled||![self.visibleOrderItems containsObject:item]||![self singleItemEligible:item])return;
        [self sendSingleBatchIDs:ids];return;
    }
    if([mode isEqualToString:@"cluster"]){
        if(sender.tag<0||!sender.enabled||![self.visibleOrderMode isEqualToString:@"cluster"]||self.orderCardBuilding||self.orderRenderScheduled)return;
        NSString *unitMode=[item[@"type"] isEqualToString:@"server_group"]?@"server":([item[@"type"] isEqualToString:@"single"]?@"single":nil);
        if(!unitMode)return;
        // Match the exact displayed unit against the current snapshot, not its row index.
        if(![self.visibleOrderItems containsObject:item]||![item[@"available"] boolValue]||[item[@"unavailable"] boolValue]||[item[@"duplicateConflict"] boolValue]||[item[@"reserved"] boolValue])return;
        NSString *status=[self manualStatusForOrderIDs:ids];
        if(status.length&&![status isEqualToString:@"FAILED"])return;
        for(id oid in ids){NSString *memberStatus=self.manualPickStatus[[oid description]];if([@[@"SENDING",@"SUCCESS",@"UNKNOWN"] containsObject:memberStatus?:@""])return;}
        UIImpactFeedbackGenerator *haptic=[[UIImpactFeedbackGenerator alloc] initWithStyle:UIImpactFeedbackStyleLight];[haptic impactOccurred];
        for(id oid in ids)self.manualPickStatus[[oid description]]=@"SENDING";
        self.recommendationCacheValid=NO;
        [[FridaController shared] manualPickClusterUnitIDs:ids unitMode:unitMode];[self renderVisibleOrderItems];return;
    }
    UIImpactFeedbackGenerator *haptic=[[UIImpactFeedbackGenerator alloc] initWithStyle:UIImpactFeedbackStyleLight];[haptic impactOccurred];
    for(id oid in ids)self.manualPickStatus[[oid description]]=@"SENDING";
    self.recommendationCacheValid=NO;
    [[FridaController shared] manualPickOrderIDs:ids mode:mode];[self renderVisibleOrderItems];
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
    [self.statusCheckTimer invalidate];
    [self.wsClient disconnect];
}

@end
