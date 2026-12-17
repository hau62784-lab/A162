#import "AppDelegate.h"
#import "APFCompactCheck.h"
#import "APFMainTabController.h"
#import "APFLogManager.h"
#import "APFMenu.h"
#import "APFPrefs.h"
#import "FridaController.h"
#import <UserNotifications/UserNotifications.h>

// Visual feedback for native controls throughout this app, after normal UIKit
// delivery. Never cancel, synthesize, or delay an event.
@interface APFVisualWindow : UIWindow
@end
@implementation APFVisualWindow
- (void)sendEvent:(UIEvent *)event {
    NSMutableSet<UIControl *> *controls=nil;
    if(event.type==UIEventTypeTouches && !UIAccessibilityIsReduceMotionEnabled()) {
        for(UITouch *touch in event.allTouches) {
            if(touch.phase!=UITouchPhaseEnded)continue;
            for(UIView *v=touch.view;v && v!=self;v=v.superview) {
                if(![v isKindOfClass:UIControl.class])continue;
                UIControl *control=(UIControl *)v;
                if(control.enabled && control.tracking && [control pointInside:[touch locationInView:control] withEvent:event] &&
                   ([control isKindOfClass:UIButton.class] || [control isKindOfClass:UISegmentedControl.class] || [control isKindOfClass:UISwitch.class])) {
                    if(!controls)controls=[NSMutableSet set];
                    [controls addObject:control];
                }
                break;
            }
        }
    }
    [super sendEvent:event];
    for(UIControl *control in controls)APFVisualTapFeedback(control);
}
@end

@implementation AppDelegate

- (BOOL)application:(UIApplication *)application
        didFinishLaunchingWithOptions:(NSDictionary *)launchOptions {
    // Cold starts clear all session-level PICK identity caches. Force auto-PICK off
    // after any restart because a prior network handoff may still complete remotely.
    [APFMenu resetSessionPickState];
    [[APFLogManager sharedManager] purgeLogsFromPreviousSession];
    APFPrefs *prefs = [APFPrefs shared];
    prefs.autoPick = NO;
    prefs.singleAutoPick = NO;
    prefs.serverAutoPick = NO;
    prefs.clusterAutoPick = NO;
    [prefs save];
    // One cold-start guard, before the Home controller is created.
    // Do not repeat this on background/foreground transitions.
    [[FridaController shared] prepareFoodyAtColdLaunch];
    self.window = [[APFVisualWindow alloc] initWithFrame:[UIScreen mainScreen].bounds];
    APFMainTabController *tabs = [[APFMainTabController alloc] init];
    self.window.rootViewController = tabs;
    [self.window makeKeyAndVisible];

    // iOS-supported foreground idle timer control. This only prevents Auto-Lock while
    // AutoPick is visible; it does not claim to keep the app alive in the background.
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(applyScreenAwakePreference)
        name:@"APFPrefsDidChangeNotification" object:nil];
    [self applyScreenAwakePreference];


    [UNUserNotificationCenter currentNotificationCenter].delegate = self;

    [self setupBackgroundAudio];
    [self appLog:@"🚀 App launched"];
    self.bgTask = UIBackgroundTaskInvalid;

    return YES;
}

#pragma mark - UNUserNotificationCenterDelegate

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions options))completionHandler {
    NSString *title = notification.request.content.title ?: @"AutoPick Pro";
    NSString *body = notification.request.content.body ?: @"Có sự kiện mới.";
    NSDictionary *userInfo = [notification.request.content.userInfo isKindOfClass:NSDictionary.class]
        ? notification.request.content.userInfo : @{};
    NSString *detailBody = [userInfo[@"apf_detail_body"] isKindOfClass:NSString.class] && [userInfo[@"apf_detail_body"] length]
        ? userInfo[@"apf_detail_body"] : body;
    // Use the same full detail stored with the normal iOS notification.
    [APFMenu showInAppNotificationWithTitle:title body:body detailBody:detailBody];
    completionHandler(UNNotificationPresentationOptionNone);
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
didReceiveNotificationResponse:(UNNotificationResponse *)response
         withCompletionHandler:(void (^)(void))completionHandler {
    NSString *title = response.notification.request.content.title ?: @"AutoPick Pro";
    NSString *body = response.notification.request.content.body ?: @"Không có nội dung chi tiết.";
    NSDictionary *userInfo = [response.notification.request.content.userInfo isKindOfClass:NSDictionary.class]
        ? response.notification.request.content.userInfo : @{};
    NSString *detailBody = [userInfo[@"apf_detail_body"] isKindOfClass:NSString.class] && [userInfo[@"apf_detail_body"] length]
        ? userInfo[@"apf_detail_body"] : body;
    completionHandler();
    dispatch_async(dispatch_get_main_queue(), ^{
        [APFMenu showNotificationDetailWithTitle:title body:detailBody];
    });
}

#pragma mark - App log

- (void)appLog:(NSString *)msg {
    [[APFLogManager sharedManager] logInfo:@"APP.LIFECYCLE" message:msg source:@"APP" context:nil];
    NSDateFormatter *df = [[NSDateFormatter alloc] init];
    df.dateFormat = @"HH:mm:ss";
    NSString *ts = [df stringFromDate:[NSDate date]];
    NSString *line = [NSString stringWithFormat:@"[%@] [App] %@\n", ts, msg];

    NSArray *docs = NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES);
    NSString *path = [docs[0] stringByAppendingPathComponent:@"app_lifecycle.log"];
    NSFileManager *fm = [NSFileManager defaultManager];
    if (![fm fileExistsAtPath:path]) [fm createFileAtPath:path contents:nil attributes:nil];
    NSFileHandle *fh = [NSFileHandle fileHandleForWritingAtPath:path];
    if (fh) {
        @try {
            [fh seekToEndOfFile];
            [fh writeData:[line dataUsingEncoding:NSUTF8StringEncoding]];
        } @catch (NSException *e) {}
        [fh closeFile];
    }

    [[NSNotificationCenter defaultCenter] postNotificationName:@"LogUpdated" object:nil];
}

#pragma mark - Background audio

- (void)setupBackgroundAudio {
    NSError *err = nil;
    AVAudioSession *session = [AVAudioSession sharedInstance];
    [session setCategory:AVAudioSessionCategoryPlayback
             withOptions:AVAudioSessionCategoryOptionMixWithOthers error:&err];
    [session setActive:YES error:&err];

    NSString *silentPath = [self generateSilentWav];
    if (!silentPath) return;
    NSURL *url = [NSURL fileURLWithPath:silentPath];
    self.silentPlayer = [[AVAudioPlayer alloc] initWithContentsOfURL:url error:&err];
    if (err) return;
    self.silentPlayer.numberOfLoops = -1;
    self.silentPlayer.volume = 0.0;
    [self.silentPlayer prepareToPlay];
    [self.silentPlayer play];
}

- (NSString *)generateSilentWav {
    NSString *path = [NSTemporaryDirectory() stringByAppendingPathComponent:@"silent.wav"];
    if ([[NSFileManager defaultManager] fileExistsAtPath:path]) return path;
    NSMutableData *wav = [NSMutableData data];
    [wav appendBytes:"RIFF" length:4];
    uint32_t chunkSize = 36 + 16000;   // FIX: phải khớp dataSize (16000), trước là 8000
    [wav appendBytes:&chunkSize length:4];
    [wav appendBytes:"WAVE" length:4];
    [wav appendBytes:"fmt " length:4];
    uint32_t fmtSize = 16;
    [wav appendBytes:&fmtSize length:4];
    uint16_t audioFormat = 1;
    [wav appendBytes:&audioFormat length:2];
    uint16_t numChannels = 1;
    [wav appendBytes:&numChannels length:2];
    uint32_t sampleRate = 8000;
    [wav appendBytes:&sampleRate length:4];
    uint32_t byteRate = 8000 * 2;
    [wav appendBytes:&byteRate length:4];
    uint16_t blockAlign = 2;
    [wav appendBytes:&blockAlign length:2];
    uint16_t bitsPerSample = 16;
    [wav appendBytes:&bitsPerSample length:2];
    [wav appendBytes:"data" length:4];
    uint32_t dataSize = 8000 * 2;
    [wav appendBytes:&dataSize length:4];
    uint8_t zeros[16000];
    memset(zeros, 0, sizeof(zeros));
    [wav appendBytes:zeros length:sizeof(zeros)];
    [wav writeToFile:path atomically:YES];
    return path;
}

- (void)applyScreenAwakePreference {
    BOOL keepAwake = [APFPrefs shared].keepScreenAwake;
    dispatch_async(dispatch_get_main_queue(), ^{
        UIApplication.sharedApplication.idleTimerDisabled = keepAwake;
    });
}

#pragma mark - Lifecycle

- (void)applicationWillResignActive:(UIApplication *)application {
    [self appLog:@"⚠️ App resigning active"];
}
- (void)applicationDidEnterBackground:(UIApplication *)application {
    // Keep the no-Auto-Lock setting scoped to the foreground app only.
    UIApplication.sharedApplication.idleTimerDisabled = NO;
    [[APFLogManager sharedManager] flush];
    [self appLog:@"⬇️ App vào BACKGROUND"];
    __weak typeof(self) ws = self;
    self.bgTask = [application beginBackgroundTaskWithExpirationHandler:^{
        [application endBackgroundTask:ws.bgTask];
        ws.bgTask = UIBackgroundTaskInvalid;
    }];
    if (self.silentPlayer && !self.silentPlayer.isPlaying) [self.silentPlayer play];
}
- (void)applicationWillEnterForeground:(UIApplication *)application {
    [self appLog:@"⬆️ App vào FOREGROUND"];
    if (self.bgTask != UIBackgroundTaskInvalid) {
        [application endBackgroundTask:self.bgTask];
        self.bgTask = UIBackgroundTaskInvalid;
    }
    if (self.silentPlayer && !self.silentPlayer.isPlaying) [self.silentPlayer play];
}
- (void)applicationDidBecomeActive:(UIApplication *)application {
    [self applyScreenAwakePreference];
    [APFMenu resumeInAppNotifications];
    [self appLog:@"▶️ App became ACTIVE"];
    [[NSNotificationCenter defaultCenter] postNotificationName:@"AppBecameActive" object:nil];
}
- (void)applicationWillTerminate:(UIApplication *)application {
    // Best effort. iOS does not guarantee this callback on swipe-force-quit;
    // cold-launch reset above provides the reliable fallback.
    [APFMenu resetSessionPickState];
    [self.silentPlayer stop];
    self.silentPlayer = nil;
    // Remove only AutoPick-owned generated audio and log artifacts.
    [[NSFileManager defaultManager] removeItemAtPath:[NSTemporaryDirectory() stringByAppendingPathComponent:@"silent.wav"] error:nil];
    [[APFLogManager sharedManager] purgeLogsForTermination];
    // Do NOT call appLog or flush after deletion: that would recreate the files.
}

@end
