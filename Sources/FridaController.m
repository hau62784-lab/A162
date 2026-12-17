#import "FridaController.h"
#import "APFPrefs.h"
#import "APFMenu.h"
#import "APFLogManager.h"
#import "APFOperationMonitor.h"
#import <frida-core.h>
#import <sys/sysctl.h>
#import <sys/stat.h>
#import <spawn.h>
#import <sys/wait.h>
#import <unistd.h>
#import <string.h>
#import <zlib.h>

// Foody driver app bundle identifier used by the Build 92 Spawn path.
static const char *kFoodyBundleID = "vn.foody.nowpartner";
// Keep this in sync with the exact Frida Core devkit pinned in the GitHub workflow.
static NSString *const kFridaCoreVersion = @"16.7.19";

NSString *const APFFoodyStartupDidFinishNotification = @"APFFoodyStartupDidFinishNotification";
static NSString *const kAPFFoodyLastAttachedProcess = @"APFFoodyLastAttachedProcessV151";

// PID alone is unsafe: Darwin may reuse it. Require kernel process start time
// and expected process name, in addition to Frida's precise bundle ID.
static NSString *APFFoodyProcessFingerprint(guint pid) {
    if (!pid) return nil;
    int mib[4] = { CTL_KERN, KERN_PROC, KERN_PROC_PID, (int)pid };
    struct kinfo_proc info = {0};
    size_t length = sizeof(info);
    if (sysctl(mib, 4, &info, &length, NULL, 0) != 0 ||
        length < sizeof(info) || info.kp_proc.p_pid != (pid_t)pid) return nil;
    if (strcmp(info.kp_proc.p_comm, "FoodDriverVN") != 0) return nil;
    return [NSString stringWithFormat:@"%lld:%ld",
        (long long)info.kp_proc.p_starttime.tv_sec,
        (long)info.kp_proc.p_starttime.tv_usec];
}

// Run the requested RootHide command without invoking a shell. No extra
// permissions can be fabricated by this function: iOS/jailbreak privileges
// must already allow the signal, or we fall back to Frida's verified PID.
static BOOL APFKillFoodDriverVNWithCommand(void) {
    NSArray<NSString *> *paths = @[
        @"/var/jb/usr/bin/killall", @"/var/jb/bin/killall",
        @"/usr/bin/killall", @"/bin/killall",
        @"/usr/sbin/killall", @"/sbin/killall"
    ];
    for (NSString *path in paths) {
        if (access(path.fileSystemRepresentation, X_OK) != 0) continue;
        pid_t child = -1;
        char *const arguments[] = {
            (char *)path.fileSystemRepresentation, (char *)"-KILL",
            (char *)"FoodDriverVN", NULL
        };
        char *const environment[] = {
            (char *)"PATH=/var/jb/usr/bin:/var/jb/bin:/usr/bin:/bin:/usr/sbin:/sbin", NULL
        };
        int rc = posix_spawn(&child, path.fileSystemRepresentation, NULL, NULL,
                             arguments, environment);
        if (rc != 0) continue;
        int status = 0;
        if (waitpid(child, &status, 0) == child &&
            WIFEXITED(status) && WEXITSTATUS(status) == 0) return YES;
    }
    return NO;
}

// Có thể đổi bằng NSUserDefaults key "frida_server_host" (vd "127.0.0.1:28042")
static NSString *const kDefaultFridaHost  = @"127.0.0.1:28042";

static __unsafe_unretained FridaController *gController = nil;
static GMainLoop *gFridaMainLoop = NULL;

static void frida_on_script_message(FridaScript *script,
                                    const gchar *message,
                                    GBytes *data,
                                    gpointer user_data) {
    if (!message) return;
    NSString *msg = [NSString stringWithUTF8String:message];
    if (!msg) return;                       // FIX: UTF8 lỗi -> nil -> JSON exception
    FridaController *ctrl = (__bridge FridaController *)user_data;
    if (!ctrl) ctrl = gController;
    if (!ctrl) return;
    dispatch_async(dispatch_get_main_queue(), ^{
        [ctrl handleMessage:msg];
    });
}

static void frida_on_script_destroyed(FridaScript *script, gpointer user_data) {
    NSLog(@"[Frida] ⚠️ SCRIPT DESTROYED");
    FridaController *ctrl = (__bridge FridaController *)user_data;
    if (!ctrl) ctrl = gController;
    if (ctrl) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (ctrl.logHandler) ctrl.logHandler(@[@"⚠️ CẢNH BÁO: Frida Script bị hủy (có thể do file JS lỗi)"]);
        });
    }
}

static void frida_on_session_detached(FridaSession *session,
                                       FridaSessionDetachReason reason,
                                       FridaCrash *crash,
                                       gpointer user_data) {
    FridaController *ctrl = (__bridge FridaController *)user_data;
    if (!ctrl) ctrl = gController;
    if (!ctrl) return;

    NSString *reasonStr = @"Unknown";
    switch (reason) {
        case FRIDA_SESSION_DETACH_REASON_APPLICATION_REQUESTED:
            reasonStr = @"App tự yêu cầu detach"; break;
        case FRIDA_SESSION_DETACH_REASON_PROCESS_REPLACED:
            reasonStr = @"Process bị thay thế"; break;
        case FRIDA_SESSION_DETACH_REASON_PROCESS_TERMINATED:
            reasonStr = @"🛑 Foody đã đóng / bị kill"; break;
        case FRIDA_SESSION_DETACH_REASON_DEVICE_LOST:
            reasonStr = @"⚠️ Device bị mất"; break;
        default:
            reasonStr = [NSString stringWithFormat:@"Lý do khác (%d)", (int)reason];
            break;
    }
    // FIX: chỉ so sánh con trỏ, không deref -> bỏ qua detach của session cũ
    uintptr_t sid = (uintptr_t)session;
    dispatch_async(dispatch_get_main_queue(), ^{
        [ctrl handleDetach:reasonStr sessionId:sid];
    });
}

@interface FridaController ()
@property (nonatomic, assign) FridaDeviceManager *manager;
@property (nonatomic, assign) FridaDevice *device;
@property (nonatomic, assign) FridaSession *session;
@property (nonatomic, assign) FridaScript *script;
@property (nonatomic, assign) guint targetPid;
@property (nonatomic, assign) CFAbsoluteTime sessionStartedAt; // used only for lifecycle diagnostics
@property (nonatomic, strong) NSString *jsSource;
@property (nonatomic, strong) NSRecursiveLock *opLock;      // FIX: tuần tự hoá mọi thao tác Frida
@property (nonatomic, assign) BOOL scriptReady;             // FIX: script đã load xong mới coi là attached
@property (nonatomic, assign) BOOL attaching;               // FIX: chặn attach song song
@property (nonatomic, assign) CFAbsoluteTime lastDeviceFail;
@property (nonatomic, assign) BOOL startupReady;
@property (nonatomic, assign) BOOL startupPreparing;
@property (nonatomic, copy) NSString *startupStatusMessage;
@end

@implementation FridaController

+ (instancetype)shared {
    static FridaController *i;
    static dispatch_once_t t;
    dispatch_once(&t, ^{
        i = [FridaController new];
        gController = i;

        frida_init();
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
            gFridaMainLoop = g_main_loop_new(NULL, FALSE);
            g_main_loop_run(gFridaMainLoop);
        });

        [[NSNotificationCenter defaultCenter] addObserverForName:@"APFPrefsDidChangeNotification"
                                                          object:nil
                                                           queue:[NSOperationQueue mainQueue]
                                                      usingBlock:^(NSNotification *note) {
            if ([i isAttached]) {
                [i updatePrefs:[[APFPrefs shared] toDictionary]];
            }
        }];


    });
    return i;
}

- (instancetype)init {
    if (self = [super init]) {
        _opLock = [[NSRecursiveLock alloc] init];
        _startupStatusMessage = @"Đang chuẩn bị kiểm tra tiến trình Foody…";
    }
    return self;
}

- (void)dealloc { [self detach]; frida_shutdown(); }

#pragma mark - Bundled JS source (server-side script reload is disabled)

- (NSString *)sanitizeJS:(NSString *)raw {
    if (!raw || raw.length == 0) return nil;
    NSString *clean = [raw stringByReplacingOccurrencesOfString:@"\uFEFF" withString:@""];
    clean = [clean stringByReplacingOccurrencesOfString:@"\u200B" withString:@""];
    clean = [clean stringByReplacingOccurrencesOfString:@"\u200C" withString:@""];
    clean = [clean stringByReplacingOccurrencesOfString:@"\u200D" withString:@""];
    clean = [clean stringByReplacingOccurrencesOfString:@"\u00A0" withString:@" "];
    clean = [clean stringByReplacingOccurrencesOfString:@"\r\n" withString:@"\n"];
    clean = [clean stringByReplacingOccurrencesOfString:@"\r" withString:@"\n"];
    return [clean stringByAppendingString:@"\n"];
}

- (NSString *)bundledJSSource {
    NSString *p = [[NSBundle mainBundle] pathForResource:@"frida-agent-bundle" ofType:@"js"];
    if (p) {
        NSData *rawData = [NSData dataWithContentsOfFile:p];
        if (rawData && rawData.length > 100) {
            NSString *bundled = [[NSString alloc] initWithData:rawData encoding:NSUTF8StringEncoding];
            if (bundled && bundled.length > 100) {
                return [self sanitizeJS:bundled];
            }
        }
    }
    return nil;
}

- (NSString *)jsSource {
    @synchronized(self) {
        if (_jsSource && _jsSource.length > 100) return _jsSource;
    }
    NSString *bundled = [self bundledJSSource];
    if (!bundled || bundled.length <= 100) {
        [[APFLogManager sharedManager] logError:@"FRIDA.JS.BUNDLE_MISSING"
            message:@"Không tìm thấy frida-agent-bundle.js trong IPA; không tải JS từ server làm dự phòng."
            source:@"FRIDA_NATIVE" context:nil];
        return nil;
    }
    @synchronized(self) { _jsSource = bundled; }
    return bundled;
}

#pragma mark - Build 151: Verified Foody cold-start process lifecycle

- (BOOL)isStartupReady {
    @synchronized(self) { return self.startupReady; }
}
- (BOOL)isStartupPreparing {
    @synchronized(self) { return self.startupPreparing; }
}
- (NSString *)startupStatusMessage {
    @synchronized(self) { return _startupStatusMessage ?: @"Chưa kiểm tra tiến trình Foody"; }
}

- (void)clearRememberedAttach {
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    [defaults removeObjectForKey:kAPFFoodyLastAttachedProcess];
    [defaults synchronize];
}

- (void)rememberSuccessfulAttachToPid:(guint)pid {
    NSString *fingerprint = APFFoodyProcessFingerprint(pid);
    if (!fingerprint.length) {
        // Without process identity we never assume the next PID is the same.
        [self clearRememberedAttach];
        [[APFLogManager sharedManager] logWarning:@"FOODY.STARTUP.IDENTITY_UNAVAILABLE"
            message:@"Không xác minh được thời điểm sinh PID; lần mở mới không dùng lại PID cũ."
            source:@"FRIDA_NATIVE" context:@{@"pid":@(pid)}];
        return;
    }
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    [defaults setObject:@{@"pid":@(pid), @"fingerprint":fingerprint,
                          @"bundle_id":[NSString stringWithUTF8String:kFoodyBundleID]}
                forKey:kAPFFoodyLastAttachedProcess];
    [defaults synchronize];
}

// Report enumeration errors distinctly from an actual 'not running' status.
- (BOOL)queryFoodyPidOnDevice:(FridaDevice *)dev
                         pid:(guint *)outPid
                       error:(NSString **)outError {
    if (outPid) *outPid = 0;
    GError *ge = NULL;
    FridaApplicationQueryOptions *query = frida_application_query_options_new();
    frida_application_query_options_select_identifier(query, kFoodyBundleID);
    FridaApplicationList *apps =
        frida_device_enumerate_applications_sync(dev, query, NULL, &ge);
    g_object_unref(query);
    if (!apps) {
        if (outError) *outError = ge && ge->message
            ? [NSString stringWithUTF8String:ge->message] : @"Không liệt kê được Foody";
        if (ge) g_error_free(ge);
        return NO;
    }
    for (gint i = 0; i < frida_application_list_size(apps); i++) {
        FridaApplication *app = frida_application_list_get(apps, i);
        if (!app) continue;
        const gchar *bundle = frida_application_get_identifier(app);
        guint pid = frida_application_get_pid(app);
        if (bundle && g_strcmp0(bundle, kFoodyBundleID) == 0 && pid > 0) {
            if (outPid) *outPid = pid;
            g_object_unref(app);
            break;
        }
        g_object_unref(app);
    }
    g_object_unref(apps);
    if (ge) g_error_free(ge);
    return YES;
}

- (BOOL)prepareFoodyColdLaunchLocked:(NSString **)outStatus {
    NSError *devError = nil;
    FridaDevice *dev = [self acquireDeviceLocked:&devError];
    if (!dev) {
        if (outStatus) *outStatus = [NSString stringWithFormat:@"Chưa kết nối được frida-server: %@",
                                devError.localizedDescription ?: @"không sẵn sàng"];
        return NO;
    }
    NSString *errorMessage = nil;
    guint pid = 0;
    BOOL enumerated = [self queryFoodyPidOnDevice:dev pid:&pid error:&errorMessage];
    if (!enumerated) {
        if (outStatus) *outStatus = errorMessage ?: @"Không xác minh được Foody";
        g_object_unref(dev);
        return NO;
    }
    NSDictionary *previous = [[NSUserDefaults standardUserDefaults]
        dictionaryForKey:kAPFFoodyLastAttachedProcess];
    NSString *fingerprint = pid ? APFFoodyProcessFingerprint(pid) : nil;
    BOOL validPriorAttach = pid > 0 && fingerprint.length > 0 &&
        [previous[@"pid"] unsignedIntValue] == pid &&
        [previous[@"fingerprint"] isKindOfClass:NSString.class] &&
        [previous[@"fingerprint"] isEqualToString:fingerprint] &&
        [previous[@"bundle_id"] isEqualToString:[NSString stringWithUTF8String:kFoodyBundleID]];

    if (validPriorAttach) {
        if (outStatus) *outStatus = [NSString stringWithFormat:
            @"Đã giữ Foody từ phiên trước (PID %u) · sẵn sàng ATTACH", pid];
        [[APFLogManager sharedManager] logSuccess:@"FOODY.STARTUP.PRESERVED_PRIOR_ATTACH"
            message:@"Giữ PID vì bundle ID, PID và thời điểm sinh tiến trình đều khớp."
            source:@"FRIDA_NATIVE" context:@{@"pid":@(pid)}];
        g_object_unref(dev);
        return YES;
    }

    // An unmatched or recycled PID must never be used to bypass cleanup.
    [self clearRememberedAttach];
    if (pid == 0) {
        if (outStatus) *outStatus = @"Foody chưa chạy · sẵn sàng SPAWN";
        [[APFLogManager sharedManager] logInfo:@"FOODY.STARTUP.ALREADY_STOPPED"
            message:@"Không có PID Foody khi mở AutoPick."
            source:@"FRIDA_NATIVE" context:nil];
        g_object_unref(dev);
        return YES;
    }

    [[APFLogManager sharedManager] logInfo:@"FOODY.STARTUP.KILL_OLD_PID"
        message:@"Foody không thuộc phiên Attach hợp lệ; đóng trước khi cho phép SPAWN."
        source:@"FRIDA_NATIVE" context:@{@"pid":@(pid), @"process":@"FoodDriverVN"}];
    BOOL commandSent = APFKillFoodDriverVNWithCommand();
    if (!commandSent) {
        // Only kill by Frida PID if the same Foody bundle remains at that PID.
        guint stillPid = 0;
        NSString *checkError = nil;
        if (![self queryFoodyPidOnDevice:dev pid:&stillPid error:&checkError]) {
            if (outStatus) *outStatus = checkError ?: @"Không xác minh được PID trước khi kill";
            g_object_unref(dev);
            return NO;
        }
        if (stillPid == pid) {
            GError *killError = NULL;
            frida_device_kill_sync(dev, pid, NULL, &killError);
            if (killError) {
                [[APFLogManager sharedManager] logWarning:@"FOODY.STARTUP.KILL_FALLBACK_FAILED"
                    message:([NSString stringWithUTF8String:killError->message] ?: @"Frida kill thất bại")
                    source:@"FRIDA_NATIVE" context:@{@"pid":@(pid)}];
                g_error_free(killError);
            }
        }
    }
    // Verify actual termination. Never assume killall exit status proves it.
    for (NSUInteger attempt = 0; attempt < 12; attempt++) {
        guint livePid = 0;
        NSString *checkError = nil;
        if (![self queryFoodyPidOnDevice:dev pid:&livePid error:&checkError]) {
            if (outStatus) *outStatus = checkError ?: @"Không xác nhận được kết quả kill";
            g_object_unref(dev);
            return NO;
        }
        if (livePid == 0) {
            if (outStatus) *outStatus = @"Đã đóng tiến trình Foody cũ · sẵn sàng SPAWN";
            [[APFLogManager sharedManager] logSuccess:@"FOODY.STARTUP.KILL_VERIFIED"
                message:@"Đã xác minh Foody thoát trước khi mở SPAWN."
                source:@"FRIDA_NATIVE" context:@{@"old_pid":@(pid)}];
            g_object_unref(dev);
            return YES;
        }
        [NSThread sleepForTimeInterval:0.12];
    }
    if (outStatus) *outStatus = @"Foody vẫn chạy; chưa thể SPAWN. Chạm THỬ LẠI.";
    [[APFLogManager sharedManager] logError:@"FOODY.STARTUP.KILL_NOT_CONFIRMED"
        message:@"Foody vẫn còn PID sau khi kill; chặn Spawn/Attach tránh race."
        source:@"FRIDA_NATIVE" context:@{@"pid":@(pid)}];
    g_object_unref(dev);
    return NO;
}

- (void)prepareFoodyAtColdLaunch {
    @synchronized(self) {
        if (self.startupReady || self.startupPreparing) return;
        self.startupPreparing = YES;
        self.startupStatusMessage = @"Đang kiểm tra và xử lý tiến trình FoodDriverVN…";
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSString *status = nil;
        BOOL ready = NO;
        [self.opLock lock];
        @try {
            ready = [self prepareFoodyColdLaunchLocked:&status];
        } @catch (NSException *exception) {
            status = [NSString stringWithFormat:@"Không kiểm tra được Foody: %@",
                          exception.reason ?: @"không rõ lỗi"];
            [[APFLogManager sharedManager] logError:@"FOODY.STARTUP.EXCEPTION"
                message:status source:@"FRIDA_NATIVE" context:nil];
        } @finally {
            [self.opLock unlock];
        }
        @synchronized(self) {
            self.startupReady = ready;
            self.startupPreparing = NO;
            self.startupStatusMessage = status ?: @"Không thể chuẩn bị Foody; chạm THỬ LẠI.";
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            [[NSNotificationCenter defaultCenter]
                postNotificationName:APFFoodyStartupDidFinishNotification object:nil];
        });
    });
}

#pragma mark - Device / Session lifetime

- (NSArray<NSString *> *)candidateHosts {
    NSString *custom = [[NSUserDefaults standardUserDefaults] stringForKey:@"frida_server_host"];
    NSMutableArray *a = [NSMutableArray array];
    if (custom.length) [a addObject:custom];
    if (![a containsObject:kDefaultFridaHost])  [a addObject:kDefaultFridaHost];
    return a;
}

// Giải phóng session/script. Gọi khi đã giữ @synchronized(self).
- (void)releaseSessionLockedGraceful:(BOOL)graceful {
    FridaScript *sc = NULL;
    FridaSession *se = NULL;
    @synchronized(self) {
        sc = self.script;
        se = self.session;
        self.script = NULL;
        self.session = NULL;
        self.scriptReady = NO;
        self.targetPid = 0;
        self.sessionStartedAt = 0;
    }
    // Work involving synchronous Frida calls must run *outside* the self lock.
    // This avoids blocking the script callbacks that need the same lock.

    // FIX: ngắt signal trước khi unref để callback cũ không chạm vào state mới
    if (sc) g_signal_handlers_disconnect_by_data(sc, (__bridge gpointer)self);
    if (se) g_signal_handlers_disconnect_by_data(se, (__bridge gpointer)self);

    if (graceful) {                       // chỉ dùng được ở background thread
        if (sc) { GError *e = NULL; frida_script_unload_sync(sc, NULL, &e); if (e) g_error_free(e); }
        if (se) { GError *e = NULL; frida_session_detach_sync(se, NULL, &e); if (e) g_error_free(e); }
    }
    if (sc) g_object_unref(sc);
    if (se) g_object_unref(se);
}

// Giữ opLock. Đóng device + manager để lần sau tạo mới sạch sẽ.
- (void)resetDeviceLockedGraceful:(BOOL)graceful {
    FridaDevice *d = NULL; FridaDeviceManager *m = NULL;
    @synchronized(self) { d = self.device; m = self.manager; self.device = NULL; self.manager = NULL; }
    if (d) g_object_unref(d);
    if (m) {
        if (graceful) { GError *e = NULL; frida_device_manager_close_sync(m, NULL, &e); if (e) g_error_free(e); }
        g_object_unref(m);
    }
}

#pragma mark - Acquire device & Process

// LUÔN trả về +1 ref — người gọi PHẢI g_object_unref().  (FIX use-after-free)
- (FridaDevice *)acquireDeviceLocked:(NSError **)err {
    @synchronized(self) {
        if (self.device) return g_object_ref(self.device);
    }
    if (!self.manager) self.manager = frida_device_manager_new();

    NSString *lastMsg = nil;
    for (NSString *host in [self candidateHosts]) {
        GError *ge = NULL;
        FridaDevice *rd = frida_device_manager_add_remote_device_sync(
            self.manager, host.UTF8String, NULL, NULL, &ge);
        if (!rd) {
            if (ge) { lastMsg = [NSString stringWithUTF8String:ge->message]; g_error_free(ge); }
            continue;
        }
        FridaProcessList *pl = frida_device_enumerate_processes_sync(rd, NULL, NULL, &ge);
        if (pl) {
            g_object_unref(pl);
            @synchronized(self) { self.device = rd; }   // self.device giữ 1 ref
            return g_object_ref(rd);                    // người gọi giữ 1 ref riêng
        }
        if (ge) { lastMsg = [NSString stringWithUTF8String:ge->message]; g_error_free(ge); ge = NULL; }
        g_object_unref(rd);
        GError *re = NULL;
        frida_device_manager_remove_remote_device_sync(self.manager, host.UTF8String, NULL, &re);
        if (re) g_error_free(re);
    }

    // Fallback: local device
    GError *ge = NULL;
    FridaDeviceList *devs = frida_device_manager_enumerate_devices_sync(self.manager, NULL, &ge);
    if (!devs) {
        if (ge) g_error_free(ge);
        self.lastDeviceFail = CFAbsoluteTimeGetCurrent();
        if (err) *err = [NSError errorWithDomain:@"Frida" code:2 userInfo:@{NSLocalizedDescriptionKey:
            [NSString stringWithFormat:@"Không kết nối được frida-server (%@). Kiểm tra: ps aux | grep frida%@",
             [[self candidateHosts] componentsJoinedByString:@", "],
             lastMsg ? [@" — " stringByAppendingString:lastMsg] : @""]}];
        return NULL;
    }

    FridaDevice *localDev = NULL;
    gint n = frida_device_list_size(devs);
    for (gint i = 0; i < n; i++) {
        FridaDevice *d = frida_device_list_get(devs, i);     // +1 ref cho tôi
        if (!localDev && frida_device_get_dtype(d) == FRIDA_DEVICE_TYPE_LOCAL) localDev = d;
        else g_object_unref(d);
    }
    g_object_unref(devs);

    if (!localDev) {
        self.lastDeviceFail = CFAbsoluteTimeGetCurrent();
        if (err) *err = [NSError errorWithDomain:@"Frida" code:3
            userInfo:@{NSLocalizedDescriptionKey:@"Không có frida-server / local device"}];
        return NULL;
    }
    @synchronized(self) { self.device = localDev; }
    return g_object_ref(localDev);
}

- (FridaDevice *)acquireDevice:(NSError **)err {
    [self.opLock lock];
    @try { return [self acquireDeviceLocked:err]; }
    @finally { [self.opLock unlock]; }
}

- (guint)findRunningFoodyPidForce:(BOOL)force {
    // Throttle repeated remote-device failures, but always re-enumerate when forced
    // by Spawn/Attach so a stale UI snapshot can never select the wrong process.
    if (!force && !self.device &&
        CFAbsoluteTimeGetCurrent() - self.lastDeviceFail < 5.0) return 0;

    NSError *deviceError = nil;
    FridaDevice *dev = [self acquireDeviceLocked:&deviceError];
    if (!dev) return 0;

    GError *ge = NULL;
    FridaApplicationQueryOptions *applicationQuery = frida_application_query_options_new();
    frida_application_query_options_select_identifier(applicationQuery, kFoodyBundleID);
    FridaApplicationList *applications =
        frida_device_enumerate_applications_sync(dev, applicationQuery, NULL, &ge);
    g_object_unref(applicationQuery);
    guint foundPid = 0;

    if (applications) {
        gint count = frida_application_list_size(applications);
        for (gint i = 0; i < count; i++) {
            FridaApplication *application = frida_application_list_get(applications, i);
            if (!application) continue;

            const gchar *identifier = frida_application_get_identifier(application);
            guint applicationPid = frida_application_get_pid(application);
            BOOL exactFoodyApp = identifier && g_strcmp0(identifier, kFoodyBundleID) == 0;
            if (exactFoodyApp && applicationPid > 0) {
                foundPid = applicationPid;
                g_object_unref(application);
                break;
            }
            g_object_unref(application);
        }
        g_object_unref(applications);
    } else {
        NSString *message = ge ? [NSString stringWithUTF8String:ge->message] : @"Không đọc được danh sách ứng dụng";
        [[APFLogManager sharedManager] logWarning:@"FRIDA.APP_ENUMERATION_FAILED"
            message:(message ?: @"Không đọc được danh sách ứng dụng")
            source:@"FRIDA_NATIVE" context:@{@"bundle_id": [NSString stringWithUTF8String:kFoodyBundleID]}];
        if (ge) { g_error_free(ge); ge = NULL; }
        [self resetDeviceLockedGraceful:NO];
        self.lastDeviceFail = CFAbsoluteTimeGetCurrent();
    }

    if (ge) g_error_free(ge);
    g_object_unref(dev);
    return foundPid;
}
- (BOOL)isFoodyRunning {
    // FIX: đang attach thì không chen vào (tránh race với timer 1s của UI)
    if (![self.opLock tryLock]) return [self isAttached];
    @try { return [self findRunningFoodyPidForce:NO] > 0; }
    @finally { [self.opLock unlock]; }
}

- (void)handleDetach:(NSString *)reason {
    [self handleDetach:reason sessionId:0];
}

- (void)handleDetach:(NSString *)reason sessionId:(uintptr_t)sid {
    guint endedPID = 0;
    CFAbsoluteTime startedAt = 0;
    @synchronized(self) {
        // A callback from an older Frida session must never affect a newer session.
        if (sid != 0 && (uintptr_t)self.session != sid) return;
        endedPID = self.targetPid;
        startedAt = self.sessionStartedAt;
        // Keep the prior-attach identity if Foody remains running and only
        // the Frida session goes away. Clear it on known process termination.
        if ([(reason ?: @"") containsString:@"Foody đã đóng"] ||
            [(reason ?: @"") containsString:@"Process bị thay thế"]) {
            [self clearRememberedAttach];
        }
        [self releaseSessionLockedGraceful:NO];
    }

    NSTimeInterval lifetime = (startedAt > 0)
        ? MAX(0.0, CFAbsoluteTimeGetCurrent() - startedAt) : 0.0;
    NSString *detail = [NSString stringWithFormat:
        @"🔌 Session kết thúc: %@ · PID %u · thời gian attach %.1f giây",
        reason ?: @"Unknown", endedPID, lifetime];
    if (self.logHandler) {
        NSMutableArray<NSString *> *lines = [NSMutableArray arrayWithObject:detail];
        if ([(reason ?: @"") containsString:@"Foody đã đóng"] ||
            [(reason ?: @"") containsString:@"PROCESS_TERMINATED"]) {
            [lines addObject:@"ℹ️ Tiến trình đích đã kết thúc hoặc bị hệ thống dừng. Log này không tự xác định được nguyên nhân; kiểm tra crash report của iOS và log của ứng dụng đích trước khi thay đổi cấu hình mạng."];
            if (lifetime >= 240.0 && lifetime <= 360.0) {
                [lines addObject:@"🧭 Tiến trình kết thúc gần mốc 5 phút. Không có bộ hẹn giờ 5 phút chủ động đóng tiến trình trong controller này; cần đối chiếu crash report / server response để phân biệt lỗi ứng dụng với chính sách phía ứng dụng đích."];
            }
        }
        self.logHandler(lines);
    }
    if (self.detachHandler) self.detachHandler(detail);
}

#pragma mark - SPAWN OR ATTACH

- (BOOL)spawnAndAttach:(NSError **)err {
    if (![self isStartupReady]) {
        if (err) *err = [NSError errorWithDomain:@"Frida" code:20
            userInfo:@{NSLocalizedDescriptionKey:[self startupStatusMessage]}];
        return NO;
    }
    [[APFLogManager sharedManager] logInfo:@"LIFECYCLE.SPAWN_ATTACH.START"
        message:@"Exact Foody bundle-ID detection with iOS-version-aware Spawn/Attach"
        source:@"FRIDA_NATIVE"
        context:@{@"frida_core":kFridaCoreVersion,
                  @"ios_major":@([NSProcessInfo processInfo].operatingSystemVersion.majorVersion)}];
    @synchronized(self) {
        if (self.attaching) {
            [[APFLogManager sharedManager] logWarning:@"FRIDA.SPAWN_ATTACH.BUSY" message:@"Bỏ qua yêu cầu kết nối trùng khi attach đang chạy" source:@"FRIDA_NATIVE" context:nil];
            if (err) *err = [NSError errorWithDomain:@"Frida" code:1
                userInfo:@{NSLocalizedDescriptionKey:@"Đang attach, vui lòng đợi..."}];
            return NO;
        }
        self.attaching = YES;
    }
    BOOL ok = NO;
    [self.opLock lock];
    @try {
        ok = [self spawnAndAttachLocked:err];
    } @catch (NSException *ex) {          // FIX: không để exception làm văng app
        [[APFLogManager sharedManager] logError:@"FRIDA.SPAWN_ATTACH.EXCEPTION" message:(ex.reason ?: @"Unknown Objective-C exception") source:@"FRIDA_NATIVE" context:nil];
        ok = NO;
        @synchronized(self) { [self releaseSessionLockedGraceful:NO]; }
        if (err) *err = [NSError errorWithDomain:@"Frida" code:99
            userInfo:@{NSLocalizedDescriptionKey:[NSString stringWithFormat:@"Exception: %@", ex.reason]}];
    } @finally {
        [self.opLock unlock];
        @synchronized(self) { self.attaching = NO; }
    }
    return ok;
}

- (BOOL)spawnAndAttachLocked:(NSError **)err {
    // Repeated taps while the current Foody session is healthy are idempotent.
    // Never unload a working Agent (which can deadlock synchronous Frida callbacks).
    guint runningPid = 0;
    BOOL hadScriptReady = NO;
    guint attachedPid = 0;
    @synchronized(self) {
        hadScriptReady = (self.session != NULL && self.script != NULL && self.scriptReady);
        attachedPid = self.targetPid;
    }
    if (hadScriptReady && attachedPid > 0) {
        runningPid = [self findRunningFoodyPidForce:YES];
        if (runningPid == attachedPid) {
            [[APFLogManager sharedManager] logInfo:@"FRIDA.ATTACH.REUSED"
                message:@"Foody đã Attach; giữ nguyên session đang hoạt động, không Spawn hoặc nạp Agent trùng."
                source:@"FRIDA_NATIVE" context:@{@"pid":@(attachedPid)}];
            return YES;
        }
    }

    // The previous process/session is stale. Drop callbacks and references first;
    // avoid sync script unload/detach while holding @synchronized(self): Frida may
    // invoke a callback which needs that lock, hanging the second connection.
    @synchronized(self) { [self releaseSessionLockedGraceful:NO]; }

    // Cold-launch session state was already reset in AppDelegate; no specific
    // Request/Delivery ID blacklists or legacy migration are needed here.

    NSError *devErr = nil;
    FridaDevice *dev = [self acquireDeviceLocked:&devErr];
    if (!dev) {
        [[APFLogManager sharedManager] logError:@"FRIDA.DEVICE.ACQUIRE_FAILED" message:(devErr.localizedDescription ?: @"Không lấy được Frida device") source:@"FRIDA_NATIVE" context:nil];
        if (err) *err = devErr; return NO;
    }
    [[APFLogManager sharedManager] logSuccess:@"FRIDA.DEVICE.ACQUIRED" message:@"Đã lấy được Frida device" source:@"FRIDA_NATIVE" context:nil];

    GError *ge = NULL;
    BOOL didSpawn = NO;
    // True only while a Frida-spawned process is still suspended and needs a Resume.
    __block BOOL needsResumeAfterAttach = NO;
    const NSInteger iosMajor = [NSProcessInfo processInfo].operatingSystemVersion.majorVersion;
    const BOOL resumeBeforeAttach = (iosMajor >= 26);
    guint pid = [self findRunningFoodyPidForce:YES];

    if (pid > 0) {
        [[APFLogManager sharedManager] logInfo:@"FRIDA.ATTACH.EXISTING_PROCESS" message:@"Foody đã chạy; chọn Attach trực tiếp" source:@"FRIDA_NATIVE" context:@{@"pid":@(pid)}];
        if (self.logHandler)
            self.logHandler(@[[NSString stringWithFormat:@"📎 Foody đang chạy (PID %u) — Attach trực tiếp...", pid]]);
    } else {
        pid = frida_device_spawn_sync(dev, kFoodyBundleID, NULL, NULL, &ge);
        if (pid == 0) {
            NSString *msg = ge ? [NSString stringWithUTF8String:ge->message] : @"unknown";
            if (ge) g_error_free(ge);
            [[APFLogManager sharedManager] logError:@"FRIDA.SPAWN.FAILED" message:[NSString stringWithFormat:@"Spawn fail: %@", msg] source:@"FRIDA_NATIVE" context:nil];
            g_object_unref(dev);
            if (err) *err = [NSError errorWithDomain:@"Frida" code:10
                userInfo:@{NSLocalizedDescriptionKey:[NSString stringWithFormat:@"Spawn fail: %@", msg]}];
            return NO;
        }
        didSpawn = YES;
        needsResumeAfterAttach = YES;
        [[APFLogManager sharedManager] logSuccess:@"FRIDA.SPAWN.SUCCESS" message:@"Spawn Foody thành công" source:@"FRIDA_NATIVE" context:@{@"pid":@(pid), @"ios_major":@(iosMajor)}];
    }
    self.targetPid = pid;

    // Dọn dẹp chung cho mọi nhánh lỗi. Nếu Spawn đã tạo process suspended,
    // luôn cố Resume trước khi nhả session để không để Foody mắc kẹt.
    NSError *(^failure)(NSInteger, NSString *) = ^NSError *(NSInteger code, NSString *msg) {
        if (needsResumeAfterAttach) {
            GError *rErr = NULL;
            frida_device_resume_sync(dev, pid, NULL, &rErr);
            if (rErr) {
                NSString *resumeMsg = [NSString stringWithUTF8String:rErr->message] ?: @"Resume error";
                [[APFLogManager sharedManager] logWarning:@"FRIDA.SPAWN.CLEANUP_RESUME_FAILED"
                    message:resumeMsg source:@"FRIDA_NATIVE" context:@{@"pid":@(pid)}];
                g_error_free(rErr);
            }
        }
        [self releaseSessionLockedGraceful:NO];
        g_object_unref(dev);
        [[APFLogManager sharedManager] logError:@"FRIDA.LIFECYCLE.STEP_FAILED"
            message:msg source:@"FRIDA_NATIVE" context:@{@"code":@(code), @"pid":@(pid)}];
        return [NSError errorWithDomain:@"Frida" code:code
            userInfo:@{NSLocalizedDescriptionKey: msg}];
    };

    // iOS 26+ arm64e can abort inside dyld/CoreFoundation when Frida attaches
    // while the spawned target is suspended. Resume first, then attach by PID.
    // On older iOS, attach while suspended for a stable session, then Resume
    // immediately before script creation/load so the target runtime can initialize.
    if (didSpawn && resumeBeforeAttach) {
        frida_device_resume_sync(dev, pid, NULL, &ge);
        if (ge) {
            NSString *resumeMessage = [NSString stringWithUTF8String:ge->message] ?: @"Resume-before-Attach failed";
            g_error_free(ge); ge = NULL;
            NSError *failureError = failure(16, [NSString stringWithFormat:@"Resume Foody before Attach failed: %@", resumeMessage]);
            if (err) *err = failureError;
            return NO;
        }
        needsResumeAfterAttach = NO;
        [[APFLogManager sharedManager] logSuccess:@"FRIDA.SPAWN.RESUMED_BEFORE_ATTACH"
            message:@"iOS 26+: Foody resumed before Frida Attach to avoid suspended dyld initialization crash"
            source:@"FRIDA_NATIVE" context:@{@"pid":@(pid), @"ios_major":@(iosMajor)}];
    }

    FridaSession *newSession = frida_device_attach_sync(dev, pid, NULL, NULL, &ge);
    if (!newSession && didSpawn && needsResumeAfterAttach) {
        // Fallback: attach while suspended failed. Resume Foody, wait for it to
        // finish launching, then retry Attach once on the live process.
        NSString *firstAttachMsg = ge ? [NSString stringWithUTF8String:ge->message] : @"unknown";
        if (ge) { g_error_free(ge); ge = NULL; }
        [[APFLogManager sharedManager] logWarning:@"FRIDA.ATTACH.SUSPENDED_FAILED"
            message:[NSString stringWithFormat:@"Attach khi suspended lỗi (%@) — Resume rồi thử Attach lại", firstAttachMsg]
            source:@"FRIDA_NATIVE" context:@{@"pid":@(pid)}];
        frida_device_resume_sync(dev, pid, NULL, &ge);
        if (ge) {
            NSString *resumeMessage = [NSString stringWithUTF8String:ge->message] ?: @"Resume-after-attach-fallback failed";
            g_error_free(ge); ge = NULL;
            NSError *failureError = failure(17, [NSString stringWithFormat:@"Không thể Resume Foody để retry Attach: %@", resumeMessage]);
            if (err) *err = failureError;
            return NO;
        }
        needsResumeAfterAttach = NO;
        [[APFLogManager sharedManager] logSuccess:@"FRIDA.SPAWN.RESUMED_AFTER_ATTACH_RETRY"
            message:@"Đã Resume Foody sau khi Attach ở trạng thái suspended thất bại; sẽ Attach lại trên process đang chạy."
            source:@"FRIDA_NATIVE" context:@{@"pid":@(pid)}];
        [NSThread sleepForTimeInterval:1.0];
        newSession = frida_device_attach_sync(dev, pid, NULL, NULL, &ge);
    }
    if (!newSession) {
        NSString *msg = ge ? [NSString stringWithUTF8String:ge->message] : @"unknown";
        if (ge) g_error_free(ge);
        [[APFLogManager sharedManager] logError:@"FRIDA.ATTACH.FAILED" message:[NSString stringWithFormat:@"Attach fail: %@", msg] source:@"FRIDA_NATIVE" context:@{@"pid":@(pid)}];
        // frida-server có thể đã chết -> reset để lần sau kết nối lại
        [self resetDeviceLockedGraceful:NO];
        NSError *failureError = failure(11, [NSString stringWithFormat:@"Attach fail: %@", msg]);
        if (err) *err = failureError;
        return NO;
    }
    @synchronized(self) { self.session = newSession; }
    [[APFLogManager sharedManager] logSuccess:@"FRIDA.ATTACH.SUCCESS" message:@"Attach session thành công" source:@"FRIDA_NATIVE" context:@{@"pid":@(pid)}];
    g_signal_connect(newSession, "detached", G_CALLBACK(frida_on_session_detached), (__bridge gpointer)self);

    // Build 135: on iOS 14–25, do not execute JavaScript/Objective-C bridge setup
    // while the newly spawned target is still suspended. Attach is established first,
    // then Foody resumes before script creation/load. The agent polls for
    // RCTNetworking and hooks it when the module appears, avoiding a startup hang
    // caused by touching Objective-C/NSUserDefaults during the suspended window.
    if (didSpawn && needsResumeAfterAttach) {
        GError *resumeError = NULL;
        frida_device_resume_sync(dev, pid, NULL, &resumeError);
        if (resumeError) {
            NSString *resumeMessage = [NSString stringWithUTF8String:resumeError->message] ?: @"Resume-before-script failed";
            g_error_free(resumeError);
            NSError *failureError = failure(18, [NSString stringWithFormat:@"Resume Foody trước khi nạp script thất bại: %@", resumeMessage]);
            if (err) *err = failureError;
            return NO;
        }
        needsResumeAfterAttach = NO;
        [[APFLogManager sharedManager] logSuccess:@"FRIDA.SPAWN.RESUMED_BEFORE_SCRIPT"
            message:@"Đã Resume Foody sau Attach và trước khi tạo/nạp Frida script; tránh chặn quá trình khởi tạo ứng dụng."
            source:@"FRIDA_NATIVE" context:@{@"pid":@(pid), @"ios_major":@(iosMajor)}];
    }

    NSString *js = [self jsSource];
    if (!js || js.length < 50) {
        NSError *failureError = failure(12, @"Không tìm thấy nội dung JS bundle");
        if (err) *err = failureError;
        return NO;
    }

    FridaScript *newScript = NULL;
    NSString *firstErr = nil;
    {
        const char *c = js.UTF8String;
        if (c) newScript = frida_session_create_script_sync(newSession, c, NULL, NULL, &ge);
        if (!newScript) {
            firstErr = ge ? [NSString stringWithUTF8String:ge->message] : @"unknown";
            if (ge) { g_error_free(ge); ge = NULL; }
        }
    }
    if (!newScript) {
        NSString *msg = firstErr ?: @"unknown";
        [[APFLogManager sharedManager] logError:@"FRIDA.HOOK.SCRIPT_CREATE_FAILED"
            message:[NSString stringWithFormat:@"Create bundled script fail: %@", msg]
            source:@"FRIDA_NATIVE" context:@{@"pid":@(pid)}];
        NSError *failureError = failure(13, [NSString stringWithFormat:@"Create bundled script fail: %@", msg]);
        if (err) *err = failureError;
        return NO;
    }

    @synchronized(self) { self.script = newScript; }
    g_signal_connect(newScript, "message",   G_CALLBACK(frida_on_script_message),   (__bridge gpointer)self);
    g_signal_connect(newScript, "destroyed", G_CALLBACK(frida_on_script_destroyed), (__bridge gpointer)self);

    frida_script_load_sync(newScript, NULL, &ge);
    if (ge) {
        NSString *msg = [NSString stringWithUTF8String:ge->message];
        g_error_free(ge);
        [[APFLogManager sharedManager] logError:@"FRIDA.HOOK.LOAD_FAILED" message:[NSString stringWithFormat:@"Load fail: %@", msg] source:@"FRIDA_NATIVE" context:@{@"pid":@(pid)}];
        NSError *failureError = failure(14, [NSString stringWithFormat:@"Load fail: %@", msg]);
        if (err) *err = failureError;
        return NO;
    }

    @synchronized(self) {
        self.scriptReady = YES;
        self.sessionStartedAt = CFAbsoluteTimeGetCurrent();
    }
    [[APFLogManager sharedManager] logSuccess:@"FRIDA.HOOK.SCRIPT_READY" message:@"Frida script đã load và sẵn sàng" source:@"FRIDA_NATIVE" context:@{@"pid":@(pid)}];
    if (self.logHandler) {
        self.logHandler(@[[NSString stringWithFormat:@"🧭 [LIFECYCLE] Đã attach PID %u · đang theo dõi vòng đời tiến trình.", pid]]);
    }

    g_object_unref(dev);

    [[APFLogManager sharedManager] logInfo:@"FRIDA.CORE.PINNED_VERSION"
        message:[NSString stringWithFormat:@"Frida Core client version configured: %@. frida-server on device must use the same version.", kFridaCoreVersion]
        source:@"FRIDA_NATIVE" context:@{@"version":kFridaCoreVersion}];
    [[APFPrefs shared] load];
    [self updatePrefs:[[APFPrefs shared] toDictionary]];
    // Persist only after a real Frida session and script have loaded.
    [self rememberSuccessfulAttachToPid:pid];
    return YES;
}

#pragma mark - Gunzip

// Giới hạn dung lượng sau giải nén (điều chỉnh được). Response order-list thực tế <= 1 MB.
static const NSUInteger kGunzipMaxOutputBytes = 4u * 1024u * 1024u;
static const NSUInteger kGunzipMaxInputBytes  = 1u * 1024u * 1024u;

typedef NS_ENUM(NSInteger, APFGunzipStatus) {
    APFGunzipOK = 0, APFGunzipCorrupt = 1, APFGunzipTooLarge = 2
};

// Trả về dữ liệu đã giải nén; nếu lỗi trả nil và ghi rõ loại lỗi vào *status.
// Dữ liệu không phải GZIP (không có magic 1f 8b) được trả nguyên bản như trước.
- (NSData *)gunzipData:(NSData *)data status:(APFGunzipStatus *)status {
    if (status) *status = APFGunzipOK;
    if (!data || data.length < 2) { if (status) *status = APFGunzipCorrupt; return nil; }
    const uint8_t *bytes = data.bytes;
    if (bytes[0] != 0x1f || bytes[1] != 0x8b) return data;
    if (data.length > kGunzipMaxInputBytes) { if (status) *status = APFGunzipTooLarge; return nil; }

    z_stream strm;
    memset(&strm, 0, sizeof(strm));
    strm.next_in = (Bytef *)bytes;
    strm.avail_in = (uInt)data.length;
    if (inflateInit2(&strm, 16 + MAX_WBITS) != Z_OK) { if (status) *status = APFGunzipCorrupt; return nil; }

    NSMutableData *out = [NSMutableData dataWithCapacity:MIN(data.length * 4, kGunzipMaxOutputBytes)];
    uint8_t buf[32768];
    int ret = Z_OK;
    APFGunzipStatus result = APFGunzipOK;
    do {
        strm.next_out = buf;
        strm.avail_out = sizeof(buf);
        ret = inflate(&strm, Z_NO_FLUSH);
        if (ret == Z_NEED_DICT || ret == Z_STREAM_ERROR || ret == Z_DATA_ERROR ||
            ret == Z_MEM_ERROR || ret == Z_BUF_ERROR) {
            // Z_BUF_ERROR khi không còn input mà chưa tới Z_STREAM_END = dữ liệu bị cắt cụt.
            result = APFGunzipCorrupt;
            break;
        }
        NSUInteger have = sizeof(buf) - strm.avail_out;
        if (have > 0) {
            // Kiểm tra dung lượng TRƯỚC khi append.
            if (out.length + have > kGunzipMaxOutputBytes) { result = APFGunzipTooLarge; break; }
            [out appendBytes:buf length:have];
        }
    } while (ret != Z_STREAM_END && strm.avail_in > 0);

    inflateEnd(&strm);                                    // luôn giải phóng zlib trên mọi nhánh
    if (result == APFGunzipOK && ret != Z_STREAM_END) result = APFGunzipCorrupt;
    if (status) *status = result;
    return result == APFGunzipOK ? out : nil;
}

- (NSData *)gunzipData:(NSData *)data {
    return [self gunzipData:data status:NULL];
}

#pragma mark - Message

- (void)handleMessage:(NSString *)json {
    if (![json isKindOfClass:[NSString class]]) return;
    NSData *d = [json dataUsingEncoding:NSUTF8StringEncoding];
    if (!d) return;                                  // FIX: JSONObjectWithData:nil -> exception
    NSDictionary *m = [NSJSONSerialization JSONObjectWithData:d options:0 error:nil];
    if (![m isKindOfClass:[NSDictionary class]]) return;

    NSString *type = m[@"type"];
    if (![type isKindOfClass:[NSString class]]) return;

    if ([type isEqualToString:@"error"]) {
        NSString *desc = m[@"description"] ?: @"Unknown error";
        if (self.logHandler) self.logHandler(@[[NSString stringWithFormat:@"🚨 [JS ERROR] %@", desc]]);
        return;
    }

    if ([type isEqualToString:@"send"]) {
        NSDictionary *payload = m[@"payload"];
        if (![payload isKindOfClass:[NSDictionary class]]) return;

        NSString *innerType = payload[@"type"];
        if (![innerType isKindOfClass:[NSString class]]) return;

        if ([innerType isEqualToString:@"logs"]) {
            NSArray *lines = payload[@"logs"] ?: payload[@"lines"];
            if (![lines isKindOfClass:[NSArray class]]) lines = @[];   // FIX: for-in trên non-array
            if (self.logHandler) self.logHandler(lines);
            return;
        }

        if ([innerType isEqualToString:@"pick_recovery_ready"]) {
            // Wait for the Foody-side migration + reservation/request restore handshake.
            // Replaying at SCRIPT_READY races the Agent's startup timer and can create
            // a false "request UNKNOWN not found" PICK failure on every Spawn.
            NSArray<NSDictionary *> *replayRecords = [APFMenu unknownPickResolutionReplayRecords];
            if (replayRecords.count) {
                NSDictionary *command = @{ @"type": @"replay_unknown_resolutions", @"records": replayRecords };
                NSData *data = [NSJSONSerialization dataWithJSONObject:command options:0 error:nil];
                NSString *jsonCommand = data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
                if (jsonCommand) {
                    [self postToScript:jsonCommand];
                }
            }
            return;
        }

        if ([innerType isEqualToString:@"unknown_replay_ack"]) {
            NSArray *requestIds = [payload[@"requestIds"] isKindOfClass:NSArray.class] ? payload[@"requestIds"] : @[];
            [APFMenu completeUnknownPickResolutionReplayForRequestIds:requestIds];
            return;
        }

        if ([innerType isEqualToString:@"gunzip"]) {
            NSString *b64 = payload[@"data"];
            NSNumber *reqId = payload[@"id"];
            if (![b64 isKindOfClass:[NSString class]] || ![reqId isKindOfClass:[NSNumber class]]) return;
            @autoreleasepool {                         // giải phóng NSData/Base64 lớn ngay sau khi gửi xong
                NSData *gz = [[NSData alloc] initWithBase64EncodedString:b64 options:0];
                APFGunzipStatus gst = APFGunzipOK;
                NSData *raw = gz ? [self gunzipData:gz status:&gst] : nil;
                if (!gz) gst = APFGunzipCorrupt;
                NSString *reply;
                if (raw) {
                    reply = [NSString stringWithFormat:
                        @"{\"type\":\"gunzip_reply\",\"id\":%@,\"data\":\"%@\"}",
                        reqId, [raw base64EncodedStringWithOptions:0]];
                } else {
                    reply = [NSString stringWithFormat:
                        @"{\"type\":\"gunzip_reply\",\"id\":%@,\"data\":\"\",\"error\":\"%@\"}",
                        reqId, gst == APFGunzipTooLarge ? @"too_large" : @"corrupt"];
                }
                [self postToScript:reply];
            }
            return;
        }

        if ([innerType isEqualToString:@"match"]) {
            NSDictionary *order = payload[@"order"] ?: payload[@"data"];
            if ([order isKindOfClass:[NSDictionary class]]) {
                [APFMenu notifyMatchDetail:order
                    mode:([payload[@"mode"] isKindOfClass:NSString.class] ? payload[@"mode"] : nil)
                    mechanism:([payload[@"mechanism"] isKindOfClass:NSString.class] ? payload[@"mechanism"] : nil)];
            }
        } else if ([innerType isEqualToString:@"pick_success"]) {
            NSString *info = payload[@"info"];
            if (![info isKindOfClass:[NSString class]]) info = @"Đơn đã pick";
            NSInteger price = [payload[@"price"] integerValue];
            NSMutableDictionary *result = [payload mutableCopy];
            result[@"info"] = info;
            result[@"price"] = @(price);
            NSMutableArray *resolvedIDs = [NSMutableArray array];
            if ([payload[@"reservationOrderIds"] isKindOfClass:NSArray.class]) [resolvedIDs addObjectsFromArray:payload[@"reservationOrderIds"]];
            if ([payload[@"orderId"] integerValue] > 0 && ![resolvedIDs containsObject:payload[@"orderId"]]) [resolvedIDs addObject:payload[@"orderId"]];
            [APFMenu resolveUnknownPickRecordsForRequestId:([payload[@"requestId"] isKindOfClass:NSString.class] ? payload[@"requestId"] : @"") orderIDs:resolvedIDs status:@"SUCCESS" batchId:([payload[@"batchId"] isKindOfClass:NSString.class] ? payload[@"batchId"] : @"") responseDurationMs:payload[@"responseDurationMs"]];
            [APFMenu showPickResult:result success:YES];
        } else if ([innerType isEqualToString:@"pick_failed"]) {
            NSString *reason = payload[@"reason"];
            if (![reason isKindOfClass:[NSString class]]) reason = @"Không rõ lý do";
            NSMutableDictionary *result = [payload mutableCopy];
            result[@"responseMessage"] = reason;
            NSMutableArray *resolvedIDs = [NSMutableArray array];
            if ([payload[@"reservationOrderIds"] isKindOfClass:NSArray.class]) [resolvedIDs addObjectsFromArray:payload[@"reservationOrderIds"]];
            if ([payload[@"orderId"] integerValue] > 0 && ![resolvedIDs containsObject:payload[@"orderId"]]) [resolvedIDs addObject:payload[@"orderId"]];
            [APFMenu resolveUnknownPickRecordsForRequestId:([payload[@"requestId"] isKindOfClass:NSString.class] ? payload[@"requestId"] : @"") orderIDs:resolvedIDs status:@"FAILED" batchId:([payload[@"batchId"] isKindOfClass:NSString.class] ? payload[@"batchId"] : @"") responseDurationMs:payload[@"responseDurationMs"]];
            [APFMenu showPickResult:result success:NO];
        } else if ([innerType isEqualToString:@"pick_unknown"]) {
            [APFMenu notifyPickUnknown:payload];
        } else if ([innerType isEqualToString:@"pick_batch_summary"]) {
            [[APFOperationMonitor shared] recordBatchSummary:payload];
            // Progress revisions update the monitor only. Show one user-facing summary
            // after every item is terminal, avoiding a toast/notification per response.
            BOOL batchFinished = [payload[@"pendingResponseCount"] integerValue] == 0;
            if (batchFinished) [APFMenu showBatchPickSummary:payload];
        } else if ([innerType isEqualToString:@"pick_response_latency"]) {
            [[APFOperationMonitor shared] recordPickResponseLatency:payload];
        } else if ([innerType isEqualToString:@"order_data_upload_status"]) {
            [[APFOperationMonitor shared] recordUploadStatus:payload];
        } else if ([innerType isEqualToString:@"unknown_reconciled"]) {
            NSString *requestId = [payload[@"requestId"] isKindOfClass:NSString.class] ? payload[@"requestId"] : @"";
            if (requestId.length) [APFMenu completeUnknownPickResolutionReplayForRequestIds:@[requestId]];
            if ([payload[@"replayed"] boolValue]) return;
            if (self.logHandler) {
                NSString *resolution = [payload[@"resolution"] isEqualToString:@"confirmed_picked"] ? @"Đã xác nhận đã nhận; giữ reservation." : @"Đã xác nhận chưa nhận; đã gỡ reservation.";
                self.logHandler(@[[NSString stringWithFormat:@"[UNKNOWN ĐỐI SOÁT] %@ · %@", resolution, payload[@"orderIds"] ?: @[]]]);
            }
        } else if ([innerType isEqualToString:@"unknown_reconciliation_rejected"]) {
            NSString *reason = [payload[@"reason"] isKindOfClass:NSString.class] ? payload[@"reason"] : @"Không thể đối soát UNKNOWN.";
            if ([payload[@"replay"] boolValue]) {
                [[APFLogManager sharedManager] logWarning:@"PICK.UNKNOWN.REPLAY_DEFERRED"
                    message:reason source:@"PICK" context:payload];
            } else {
                [APFMenu showPickResult:@{@"info": @"Đối soát UNKNOWN", @"reason": reason, @"forceNotify": @YES} success:NO];
            }
        } else if ([innerType isEqualToString:@"assignment_repick_started"]) {
            [APFMenu updateAssignmentHistory:[payload[@"assignmentId"] description] status:@"PICKING" detail:@"Đã gửi request Pick lại; đang chờ response server."];
        } else if ([innerType isEqualToString:@"assignment_repick_failed"]) {
            NSString *reason = [payload[@"reason"] isKindOfClass:[NSString class]] ? payload[@"reason"] : @"Không thể Pick lại Assignment.";
            [APFMenu updateAssignmentHistory:[payload[@"assignmentId"] description] status:@"SKIPPED" detail:reason];
        } else if ([innerType isEqualToString:@"auto_stopped"]) {
            APFPrefs *p = [APFPrefs shared];
            p.enabled = NO;
            [p save];
            if (self.logHandler) self.logHandler(@[@"⏹ [AUTO STOP] Đã tự động tắt Auto Pick"]);
        } else if ([innerType isEqualToString:@"assignment_detected"]) {
            if (self.logHandler) self.logHandler(@[[NSString stringWithFormat:@"🔔 [ASSIGNMENT] Popup event nhận được · %@ · %@ đơn", payload[@"assignmentId"] ?: @"?", payload[@"orderIds"] ?: @[]]]);
            [APFMenu showAssignmentPrompt:payload decisionHandler:^(NSString *action, NSString *assignmentId, NSArray<NSNumber *> *orderIDs) {
                if ([action isEqualToString:@"skip"]) [APFMenu saveSkippedAssignment:payload];
                [self resolveAssignment:assignmentId action:action orderIDs:orderIDs];
            }];
        } else if ([innerType isEqualToString:@"mode_pick_test_rejected"]) {
            [APFMenu showModePickTestValidationError:([payload[@"reason"] isKindOfClass:NSString.class] ? payload[@"reason"] : @"Request chưa được gửi.")];
        } else if ([innerType isEqualToString:@"mode_live_pick_preview"]) {
            [APFMenu showModeLivePickTestConfirmation:payload decisionHandler:^(BOOL confirmed, NSString *mode, NSString *token) {
                if (confirmed) [self confirmModeLivePickTest:mode token:token];
            }];
        }

        if (self.notifyHandler) self.notifyHandler(innerType, payload);
        return;
    }

    if ([type isEqualToString:@"logs"]) {
        NSArray *lines = m[@"logs"] ?: m[@"lines"];
        if (![lines isKindOfClass:[NSArray class]]) lines = @[];
        if (self.logHandler) self.logHandler(lines);
        return;
    }
}

- (void)postToScript:(NSString *)json {
    @synchronized(self) {
        if (!self.script) return;
        frida_script_post(self.script, json.UTF8String, NULL);
    }
}

- (void)updatePrefs:(NSDictionary *)prefs {
    if (!prefs) return;
    NSError *e = nil;
    NSData *d = [NSJSONSerialization dataWithJSONObject:prefs options:0 error:&e];
    if (e || !d) return;
    NSString *js = [[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding];
    [self postToScript:[NSString stringWithFormat:@"{\"type\":\"prefs\",\"data\":%@}", js]];
}

- (void)refreshNow {
    [self postToScript:@"{\"type\":\"refresh_now\"}"];
}

- (void)manualPickSingleBatchIDs:(NSArray<NSNumber *> *)orderIDs {
    if (![orderIDs isKindOfClass:NSArray.class] || !orderIDs.count) return;
    if (![self isAttached]) {
        if (self.notifyHandler) self.notifyHandler(@"manual_pick_rejected", @{@"reason":@"Chưa Attach; chưa gửi PICK."});
        return;
    }
    NSDictionary *message = @{@"type":@"manual_pick", @"mode":@"single", @"singleBatch":@YES, @"orderIds":orderIDs};
    NSData *data=[NSJSONSerialization dataWithJSONObject:message options:0 error:nil];
    if(data)[self postToScript:[[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]];
}

- (void)manualPickWebSocketBatchIDs:(NSArray<NSNumber *> *)orderIDs {
    if (![orderIDs isKindOfClass:NSArray.class] || !orderIDs.count) return;
    if (![self isAttached]) {
        if (self.notifyHandler) self.notifyHandler(@"manual_pick_rejected", @{@"reason":@"Chưa Attach; chưa gửi PICK.", @"errorCode":@"WS_NOT_ATTACHED", @"source":@"websocket_batch", @"orderCount":@(orderIDs.count), @"orderIds":orderIDs});
        return;
    }
    NSString *mode = [APFPrefs shared].activeMode;
    NSDictionary *message = @{@"type":@"manual_pick", @"mode":(mode.length ? mode : @"single"), @"websocketBatch":@YES, @"orderIds":orderIDs};
    NSData *data=[NSJSONSerialization dataWithJSONObject:message options:0 error:nil];
    if(data)[self postToScript:[[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]];
    else if (self.notifyHandler) self.notifyHandler(@"manual_pick_rejected", @{@"reason":@"Không thể mã hóa yêu cầu PICK.", @"errorCode":@"WS_SERIALIZATION_FAILED", @"source":@"websocket_batch", @"orderCount":@(orderIDs.count), @"orderIds":orderIDs});
}

- (void)manualPickOrderIDs:(NSArray<NSNumber *> *)orderIDs mode:(NSString *)mode {
    if (![orderIDs isKindOfClass:NSArray.class] || orderIDs.count == 0) return;
    NSDictionary *message = @{ @"type": @"manual_pick", @"mode": mode ?: @"single", @"orderIds": orderIDs };
    NSData *data = [NSJSONSerialization dataWithJSONObject:message options:0 error:nil];
    if (data) [self postToScript:[[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]];
}

// Direct card action from the Cluster screen; retain the current screen mode.
- (void)manualPickClusterUnitIDs:(NSArray<NSNumber *> *)orderIDs unitMode:(NSString *)unitMode {
    if (![orderIDs isKindOfClass:NSArray.class] || !orderIDs.count) return;
    if (![unitMode isEqualToString:@"single"] && ![unitMode isEqualToString:@"server"]) return;
    NSDictionary *message = @{ @"type": @"manual_pick", @"mode": @"cluster", @"clusterUnitMode": unitMode, @"orderIds": orderIDs };
    NSData *data = [NSJSONSerialization dataWithJSONObject:message options:0 error:nil];
    if (data) [self postToScript:[[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]];
}

- (void)reconcileUnknownOrderIDs:(NSArray<NSNumber *> *)orderIDs
                  reservationKey:(NSString *)reservationKey
                      resolution:(NSString *)resolution
                       requestId:(NSString *)requestId
                         batchId:(NSString *)batchId {
    if (![orderIDs isKindOfClass:NSArray.class] || orderIDs.count == 0) return;
    if (![resolution isEqualToString:@"confirmed_picked"] && ![resolution isEqualToString:@"confirmed_not_picked"]) return;
    NSMutableArray<NSNumber *> *safeIDs = [NSMutableArray array];
    NSMutableSet<NSNumber *> *seen = [NSMutableSet set];
    for (id raw in orderIDs) {
        NSInteger value = [raw respondsToSelector:@selector(integerValue)] ? [raw integerValue] : 0;
        NSNumber *number = @(value);
        if (value > 0 && ![seen containsObject:number]) { [seen addObject:number]; [safeIDs addObject:number]; }
    }
    if (safeIDs.count == 0) return;
    NSMutableDictionary *message = [@{
        @"type": @"reconcile_unknown",
        @"orderIds": safeIDs,
        @"resolution": resolution
    } mutableCopy];
    if (reservationKey.length) message[@"reservationKey"] = reservationKey;
    if (requestId.length) message[@"requestId"] = requestId;
    if (batchId.length) message[@"batchId"] = batchId;
    NSData *data = [NSJSONSerialization dataWithJSONObject:message options:0 error:nil];
    if (data) [self postToScript:[[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]];
}

- (void)start {
    [self updatePrefs:[[APFPrefs shared] toDictionary]];
    [self postToScript:@"{\"type\":\"start\"}"];
}

- (void)stop {
    [self postToScript:@"{\"type\":\"stop\"}"];
}

- (BOOL)isAttached { 
    @synchronized(self) {
        return self.script != NULL && self.scriptReady;
    }
}

- (void)resolveAssignment:(NSString *)assignmentId action:(NSString *)action orderIDs:(NSArray<NSNumber *> *)orderIDs {
    if (assignmentId.length == 0 || action.length == 0) return;
    NSDictionary *msg = @{@"type": @"assignment_action", @"assignmentId": assignmentId, @"action": action, @"orderIds":orderIDs ?: @[]};
    NSData *d = [NSJSONSerialization dataWithJSONObject:msg options:0 error:nil];
    if (!d) return;
    NSString *json = [[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding];
    [self postToScript:json];
}

- (void)repickAssignment:(NSDictionary *)assignment {
    if (![assignment isKindOfClass:[NSDictionary class]]) return;
    if (![self isAttached]) {
        [APFMenu showPickResult:@{@"info": @"Assignment đã lưu", @"reason": @"Chưa Attach/Spawn ứng dụng tài xế; chưa gửi request.",
            @"responseMessage": @"Chưa Attach/Spawn ứng dụng tài xế; chưa gửi request.", @"forceNotify": @YES} success:NO];
        return;
    }
    NSDictionary *message = @{@"type": @"assignment_repick", @"assignment": assignment};
    NSData *data = [NSJSONSerialization dataWithJSONObject:message options:0 error:nil];
    if (!data) {
        [APFMenu showPickResult:@{@"info": @"Assignment đã lưu", @"reason": @"Không thể đóng gói dữ liệu Assignment để gửi sang agent.",
            @"responseMessage": @"Không thể đóng gói dữ liệu Assignment để gửi sang agent.", @"forceNotify": @YES} success:NO];
        return;
    }
    NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    [self postToScript:json];
}

- (void)previewModeLivePickTest:(NSString *)mode orderIDs:(NSArray<NSNumber *> *)ids method:(NSString *)method preGroupCode:(NSString *)preGroupCode {
    if (![@[@"single", @"server", @"cluster"] containsObject:mode ?: @""] || ids.count == 0) return;
    if (![self isAttached]) {
        [APFMenu showModePickTestValidationError:@"Chưa Attach/Spawn Foody; không gửi request."];
        return;
    }
    NSDictionary *request = @{@"type": @"test_mode_live_preview", @"mode": mode, @"orderIds": ids,
        @"method": method ?: @"", @"preGroupCode": preGroupCode ?: @""};
    NSData *data = [NSJSONSerialization dataWithJSONObject:request options:0 error:nil];
    if (data) [self postToScript:[[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]];
}

- (void)confirmModeLivePickTest:(NSString *)mode token:(NSString *)token {
    if (![@[@"single", @"server", @"cluster"] containsObject:mode ?: @""] || token.length == 0) return;
    NSDictionary *command = @{ @"type": @"test_mode_live_confirm", @"mode": mode, @"token": token };
    NSData *data = [NSJSONSerialization dataWithJSONObject:command options:0 error:nil];
    if (data) [self postToScript:[[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]];
}

- (void)detach {
    [self.opLock lock];
    @try {
        // Trên background thread: unload script (chạy dispose() trong agent) rồi mới detach session.
        // Trên main thread không được block, nên giữ đường giải phóng không chờ như trước.
        BOOL graceful = ![NSThread isMainThread];
        [self releaseSessionLockedGraceful:graceful];
        [self resetDeviceLockedGraceful:NO];
    } @finally {
        [self.opLock unlock];                         // luôn unlock kể cả khi có exception
    }
}

@end
