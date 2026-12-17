#import "APFWebSocketClient.h"
#import <CoreFoundation/CoreFoundation.h>
#import <errno.h>
#import <stdlib.h>

NSString *const APFWebSocketDefaultURLString = @"wss://ws-opsk.onrender.com/ws";

static const NSUInteger APFWebSocketMaxOrderIDs = 500;
static const unsigned long long APFWebSocketMaxSafeInteger = 9007199254740991ULL;
static const NSTimeInterval APFWebSocketPingInterval = 20.0;
static const NSTimeInterval APFWebSocketPongTimeout = 8.0;
static const NSTimeInterval APFWebSocketConnectTimeout = 30.0;
static const NSUInteger APFWebSocketMaxJSONDepth = 8;

static void APFWSAppendID(NSMutableArray<NSNumber *> *ids, NSMutableSet<NSNumber *> *seen, unsigned long long value) {
    if (!ids || !seen || value == 0 || value > APFWebSocketMaxSafeInteger) return;
    if (ids.count >= APFWebSocketMaxOrderIDs) return;
    NSNumber *number = @(value);
    if ([seen containsObject:number]) return;
    [seen addObject:number];
    [ids addObject:number];
}

static BOOL APFWSIsBooleanNumber(NSNumber *number) {
    return number && CFGetTypeID((__bridge CFTypeRef)number) == CFBooleanGetTypeID();
}

static void APFWSCollectIDsFromObject(id object, NSMutableArray<NSNumber *> *ids, NSMutableSet<NSNumber *> *seen, NSUInteger depth);

static void APFWSCollectIDsFromPlainText(NSString *text, NSMutableArray<NSNumber *> *ids, NSMutableSet<NSNumber *> *seen) {
    if (![text isKindOfClass:NSString.class] || !text.length) return;
    NSCharacterSet *trimSet = [NSCharacterSet characterSetWithCharactersInString:@",; \n\t\r|[]{}()\"'"];
    NSCharacterSet *separators = [NSCharacterSet characterSetWithCharactersInString:@",; \n\t\r|"];
    NSArray<NSString *> *parts = [text componentsSeparatedByCharactersInSet:separators];
    for (NSString *rawPart in parts) {
        if (ids.count >= APFWebSocketMaxOrderIDs) break;
        NSString *part = [[rawPart stringByTrimmingCharactersInSet:trimSet] copy];
        if (part.length == 0) continue;
        NSCharacterSet *nonDigits = [[NSCharacterSet decimalDigitCharacterSet] invertedSet];
        if ([part rangeOfCharacterFromSet:nonDigits].location != NSNotFound) continue;
        if (part.length > 1 && [part hasPrefix:@"0"]) continue;
        errno = 0;
        unsigned long long value = strtoull(part.UTF8String, NULL, 10);
        if (errno == ERANGE) continue;
        APFWSAppendID(ids, seen, value);
    }
}

static void APFWSCollectIDsFromDictionary(NSDictionary *dict, NSMutableArray<NSNumber *> *ids, NSMutableSet<NSNumber *> *seen, NSUInteger depth) {
    if (![dict isKindOfClass:NSDictionary.class] || depth > APFWebSocketMaxJSONDepth) return;
    id typeObject = dict[@"type"];
    NSString *type = [typeObject isKindOfClass:NSString.class] ? [(NSString *)typeObject lowercaseString] : @"";
    // Relay control frames must never be interpreted as pickable order IDs.
    if ([@[@"ready", @"pong", @"peer_offline", @"peers", @"ping", @"error", @"ack"] containsObject:type]) return;
    // Explicit order keys win over a generic "id" (which may be a message id).
    NSArray<NSString *> *primaryKeys = @[@"orderIds", @"order_ids", @"orderId", @"order_id",
        @"deliveryOrderIds", @"delivery_order_ids", @"deliveryOrderId", @"delivery_order_id", @"ids"];
    BOOL foundPrimary = NO;
    for (NSString *key in primaryKeys) {
        if (ids.count >= APFWebSocketMaxOrderIDs) return;
        id value = dict[key];
        if (!value) continue;
        foundPrimary = YES;
        APFWSCollectIDsFromObject(value, ids, seen, depth + 1);
    }
    if (!foundPrimary && dict[@"id"]) {
        APFWSCollectIDsFromObject(dict[@"id"], ids, seen, depth + 1);
    }
    for (NSString *key in @[@"data", @"payload", @"order", @"result"]) {
        if (ids.count >= APFWebSocketMaxOrderIDs) return;
        id nested = dict[key];
        if ([nested isKindOfClass:NSDictionary.class] || [nested isKindOfClass:NSArray.class]) {
            APFWSCollectIDsFromObject(nested, ids, seen, depth + 1);
        }
    }
}

static void APFWSCollectIDsFromObject(id object, NSMutableArray<NSNumber *> *ids, NSMutableSet<NSNumber *> *seen, NSUInteger depth) {
    if (!object || object == NSNull.null || depth > APFWebSocketMaxJSONDepth) return;
    if ([object isKindOfClass:NSNumber.class]) {
        if (APFWSIsBooleanNumber((NSNumber *)object)) return;
        double asDouble = [(NSNumber *)object doubleValue];
        long long asInteger = [(NSNumber *)object longLongValue];
        if (asDouble != (double)asInteger || asInteger <= 0) return;
        APFWSAppendID(ids, seen, (unsigned long long)asInteger);
        return;
    }
    if ([object isKindOfClass:NSString.class]) {
        APFWSCollectIDsFromPlainText((NSString *)object, ids, seen);
        return;
    }
    if ([object isKindOfClass:NSArray.class]) {
        for (id item in (NSArray *)object) {
            if (ids.count >= APFWebSocketMaxOrderIDs) break;
            APFWSCollectIDsFromObject(item, ids, seen, depth + 1);
        }
        return;
    }
    if ([object isKindOfClass:NSDictionary.class]) {
        APFWSCollectIDsFromDictionary((NSDictionary *)object, ids, seen, depth);
    }
}

@interface APFWebSocketClient () <NSURLSessionWebSocketDelegate>
@property (nonatomic, strong) NSURLSession *session;
@property (nonatomic, strong) NSURLSessionWebSocketTask *task;
@property (nonatomic, assign) BOOL connecting;
@property (nonatomic, assign) BOOL manuallyClosed;
@property (nonatomic, assign) NSUInteger reconnectAttempts;
@property (nonatomic, strong) NSTimer *reconnectTimer;
@property (nonatomic, strong) NSTimer *pingTimer;
@property (nonatomic, strong) NSTimer *pongTimeoutTimer;
@property (nonatomic, strong) NSTimer *connectTimeoutTimer;
@end

@implementation APFWebSocketClient

- (instancetype)init {
    self = [super init];
    if (self) {
        _urlString = [APFWebSocketDefaultURLString copy];
        _statusText = @"Chưa kết nối";
    }
    return self;
}

- (void)runOnMain:(dispatch_block_t)block {
    if (!block) return;
    if ([NSThread isMainThread]) block();
    else dispatch_async(dispatch_get_main_queue(), block);
}

- (void)updateStatus:(NSString *)status connected:(BOOL)connected detail:(NSString *)detail {
    _connected = connected;
    _statusText = [status copy] ?: @"";
    if (self.statusHandler) self.statusHandler(_statusText, connected, detail ?: @"");
}

- (void)connect {
    [self runOnMain:^{ [self connectOnMain]; }];
}

- (void)connectOnMain {
    if (self.connected || self.connecting) return;
    self.manuallyClosed = NO;
    [self cancelReconnectTimer];
    if (self.task) {
        NSURLSessionWebSocketTask *stale = self.task;
        self.task = nil;
        [stale cancel];
    }
    NSString *rawURL = [self.urlString stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (!rawURL.length) rawURL = APFWebSocketDefaultURLString;
    NSURL *url = [NSURL URLWithString:rawURL];
    if (!url || !url.scheme.length || !url.host.length) {
        [self updateStatus:@"URL WebSocket không hợp lệ" connected:NO detail:rawURL];
        [self scheduleReconnectWithReason:@"URL WebSocket không hợp lệ"];
        return;
    }
    if (!self.session) {
        NSURLSessionConfiguration *configuration = [NSURLSessionConfiguration defaultSessionConfiguration];
        configuration.timeoutIntervalForRequest = 30.0;
        self.session = [NSURLSession sessionWithConfiguration:configuration delegate:self delegateQueue:nil];
    }
    self.connecting = YES;
    [self updateStatus:@"Đang kết nối…" connected:NO detail:nil];
    NSURLSessionWebSocketTask *task = [self.session webSocketTaskWithURL:url];
    task.maximumMessageSize = 1024 * 1024;
    self.task = task;
    [task resume];
    [self receiveNextForTask:task];
    [self armConnectTimeoutForTask:task];
}

- (void)disconnect {
    [self runOnMain:^{ [self disconnectOnMain]; }];
}

- (void)disconnectOnMain {
    self.manuallyClosed = YES;
    [self cancelReconnectTimer];
    [self cancelHeartbeat];
    [self invalidateConnectTimeout];
    NSURLSessionWebSocketTask *task = self.task;
    self.task = nil;
    self.connecting = NO;
    if (task) [task cancelWithCloseCode:NSURLSessionWebSocketCloseCodeNormalClosure reason:nil];
    // Break the NSURLSession -> delegate retain cycle; reconnect creates a fresh session.
    if (self.session) {
        [self.session invalidateAndCancel];
        self.session = nil;
    }
    [self updateStatus:@"Đã ngắt kết nối" connected:NO detail:nil];
}

- (void)ensureConnected {
    [self runOnMain:^{
        if (self.connected || self.connecting) return;
        self.manuallyClosed = NO;
        [self cancelReconnectTimer];
        [self connectOnMain];
    }];
}

- (void)cancelReconnectTimer {
    [self.reconnectTimer invalidate];
    self.reconnectTimer = nil;
}

- (void)scheduleReconnectWithReason:(NSString *)reason {
    if (self.manuallyClosed || self.reconnectTimer) return;
    static const NSTimeInterval delays[] = { 1, 2, 4, 8, 15, 30 };
    NSUInteger index = MIN(self.reconnectAttempts, (NSUInteger)5);
    NSTimeInterval delay = delays[index];
    self.reconnectAttempts += 1;
    NSString *status = [NSString stringWithFormat:@"Mất kết nối · thử lại sau %.0fs", delay];
    [self updateStatus:status connected:NO detail:reason ?: @"mất kết nối"];
    self.reconnectTimer = [NSTimer timerWithTimeInterval:delay target:self selector:@selector(reconnectTimerFired:) userInfo:nil repeats:NO];
    [[NSRunLoop mainRunLoop] addTimer:self.reconnectTimer forMode:NSRunLoopCommonModes];
}

- (void)reconnectTimerFired:(__unused NSTimer *)timer {
    self.reconnectTimer = nil;
    [self connectOnMain];
}

- (void)armConnectTimeoutForTask:(NSURLSessionWebSocketTask *)task {
    [self invalidateConnectTimeout];
    self.connectTimeoutTimer = [NSTimer timerWithTimeInterval:APFWebSocketConnectTimeout target:self selector:@selector(connectTimeoutFired:) userInfo:nil repeats:NO];
    [[NSRunLoop mainRunLoop] addTimer:self.connectTimeoutTimer forMode:NSRunLoopCommonModes];
}

- (void)invalidateConnectTimeout {
    [self.connectTimeoutTimer invalidate];
    self.connectTimeoutTimer = nil;
}

- (void)connectTimeoutFired:(__unused NSTimer *)timer {
    self.connectTimeoutTimer = nil;
    if (!self.connecting || self.connected) return;
    NSURLSessionWebSocketTask *task = self.task;
    self.task = nil;
    self.connecting = NO;
    if (task) [task cancel];
    [self scheduleReconnectWithReason:@"hết thời gian kết nối"];
}

- (void)receiveNextForTask:(NSURLSessionWebSocketTask *)task {
    if (!task) return;
    __weak typeof(self) weakSelf = self;
    __weak NSURLSessionWebSocketTask *weakTask = task;
    [task receiveMessageWithCompletionHandler:^(NSURLSessionWebSocketMessage *message, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) self = weakSelf;
            if (!self || !weakTask || self.task != weakTask) return;
            if (error) {
                [self handleDisconnectForTask:weakTask detail:error.localizedDescription ?: @"lỗi nhận dữ liệu"];
                return;
            }
            NSString *text = nil;
            if (message.type == NSURLSessionWebSocketMessageTypeString) text = message.string;
            else if (message.data) text = [[NSString alloc] initWithData:message.data encoding:NSUTF8StringEncoding];
            if (text.length) {
                NSArray<NSNumber *> *ids = [APFWebSocketClient parseOrderIDsFromText:text];
                if (ids.count) {
                    if (self.idsHandler) self.idsHandler(ids);
                } else if (self.messageHandler) {
                    self.messageHandler(text);
                }
            }
            if (self.task == weakTask) [self receiveNextForTask:weakTask];
        });
    }];
}

- (void)handleDisconnectForTask:(NSURLSessionWebSocketTask *)task detail:(NSString *)detail {
    if (task && self.task != task) return;
    self.task = nil;
    self.connecting = NO;
    [self invalidateConnectTimeout];
    [self cancelHeartbeat];
    if (self.manuallyClosed) {
        [self updateStatus:@"Đã ngắt kết nối" connected:NO detail:detail ?: @""];
        return;
    }
    [self scheduleReconnectWithReason:detail ?: @"mất kết nối"];
}

- (void)startHeartbeat {
    [self cancelHeartbeat];
    self.pingTimer = [NSTimer timerWithTimeInterval:APFWebSocketPingInterval target:self selector:@selector(sendHeartbeatPing) userInfo:nil repeats:YES];
    [[NSRunLoop mainRunLoop] addTimer:self.pingTimer forMode:NSRunLoopCommonModes];
}

- (void)cancelHeartbeat {
    [self.pingTimer invalidate];
    self.pingTimer = nil;
    [self.pongTimeoutTimer invalidate];
    self.pongTimeoutTimer = nil;
}

- (void)sendHeartbeatPing {
    if (!self.connected || !self.task) return;
    NSURLSessionWebSocketTask *task = self.task;
    __weak typeof(self) weakSelf = self;
    __weak NSURLSessionWebSocketTask *weakTask = task;
    [task sendPingWithPongReceiveHandler:^(NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) self = weakSelf;
            if (!self || !weakTask || self.task != weakTask) return;
            [self.pongTimeoutTimer invalidate];
            self.pongTimeoutTimer = nil;
            if (error) [self handleDisconnectForTask:weakTask detail:[NSString stringWithFormat:@"ping: %@", error.localizedDescription ?: @"lỗi"]];
        });
    }];
    [self.pongTimeoutTimer invalidate];
    self.pongTimeoutTimer = [NSTimer timerWithTimeInterval:APFWebSocketPongTimeout target:self selector:@selector(heartbeatTimedOut:) userInfo:nil repeats:NO];
    [[NSRunLoop mainRunLoop] addTimer:self.pongTimeoutTimer forMode:NSRunLoopCommonModes];
}

- (void)heartbeatTimedOut:(__unused NSTimer *)timer {
    self.pongTimeoutTimer = nil;
    if (!self.connected || !self.task) return;
    NSURLSessionWebSocketTask *task = self.task;
    [self handleDisconnectForTask:task detail:@"ping timeout"];
    if (task) [task cancel];
}

- (BOOL)sendText:(NSString *)text {
    __block BOOL result = NO;
    void (^work)(void) = ^{
        if (!self.connected || !self.task || self.task.state != NSURLSessionTaskStateRunning) return;
        if (![text isKindOfClass:NSString.class] || !text.length) return;
        NSURLSessionWebSocketTask *task = self.task;
        __weak typeof(self) weakSelf = self;
        __weak NSURLSessionWebSocketTask *weakTask = task;
        NSURLSessionWebSocketMessage *message = [[NSURLSessionWebSocketMessage alloc] initWithString:text];
        [task sendMessage:message completionHandler:^(NSError *error) {
            if (!error) return;
            dispatch_async(dispatch_get_main_queue(), ^{
                __strong typeof(weakSelf) self = weakSelf;
                if (self && weakTask && self.task == weakTask) [self handleDisconnectForTask:weakTask detail:error.localizedDescription ?: @"lỗi gửi dữ liệu"];
            });
        }];
        result = YES;
    };
    if ([NSThread isMainThread]) work();
    else dispatch_sync(dispatch_get_main_queue(), work);
    return result;
}

- (BOOL)sendOrderIDs:(NSArray<NSNumber *> *)orderIDs {
    NSString *payload = [APFWebSocketClient payloadForOrderIDs:orderIDs];
    if (!payload) return NO;
    return [self sendText:payload];
}

- (void)URLSession:(__unused NSURLSession *)session webSocketTask:(NSURLSessionWebSocketTask *)webSocketTask didOpenWithProtocol:(__unused NSString *)protocol {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (webSocketTask != self.task) return;
        self.connecting = NO;
        self.reconnectAttempts = 0;
        [self invalidateConnectTimeout];
        [self updateStatus:@"Đã kết nối" connected:YES detail:self.urlString];
        [self startHeartbeat];
    });
}

- (void)URLSession:(__unused NSURLSession *)session webSocketTask:(NSURLSessionWebSocketTask *)webSocketTask didCloseWithCode:(NSURLSessionWebSocketCloseCode)closeCode reason:(NSData *)reason {
    NSString *reasonText = reason.length ? [[NSString alloc] initWithData:reason encoding:NSUTF8StringEncoding] : @"";
    NSString *detail = reasonText.length
        ? [NSString stringWithFormat:@"đóng %ld: %@", (long)closeCode, reasonText]
        : [NSString stringWithFormat:@"đóng %ld", (long)closeCode];
    dispatch_async(dispatch_get_main_queue(), ^{
        [self handleDisconnectForTask:webSocketTask detail:detail];
    });
}

- (void)URLSession:(__unused NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
    if (![task isKindOfClass:NSURLSessionWebSocketTask.class]) return;
    NSURLSessionWebSocketTask *wsTask = (NSURLSessionWebSocketTask *)task;
    NSString *detail = error ? (error.localizedDescription ?: @"lỗi kết nối") : @"kết thúc";
    dispatch_async(dispatch_get_main_queue(), ^{
        [self handleDisconnectForTask:wsTask detail:detail];
    });
}

+ (NSArray<NSNumber *> *)parseOrderIDsFromText:(NSString *)text {
    if (![text isKindOfClass:NSString.class] || !text.length) return @[];
    NSCharacterSet *trimSet = NSCharacterSet.whitespaceAndNewlineCharacterSet;
    NSString *trimmed = [text stringByTrimmingCharactersInSet:trimSet];
    if (!trimmed.length) return @[];
    NSMutableArray<NSNumber *> *ids = [NSMutableArray array];
    NSMutableSet<NSNumber *> *seen = [NSMutableSet set];
    if ([trimmed hasPrefix:@"\uFEFF"]) trimmed = [trimmed substringFromIndex:1];
    if (!trimmed.length) return @[];
    unichar first = [trimmed characterAtIndex:0];
    if (first == '{' || first == '[' || first == '"' || first == '-' || (first >= '0' && first <= '9')) {
        NSData *data = [trimmed dataUsingEncoding:NSUTF8StringEncoding];
        id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingFragmentsAllowed error:nil] : nil;
        if (parsed) {
            APFWSCollectIDsFromObject(parsed, ids, seen, 0);
            return [ids copy];
        }
    }
    APFWSCollectIDsFromPlainText(trimmed, ids, seen);
    return [ids copy];
}

+ (NSString *)payloadForOrderIDs:(NSArray<NSNumber *> *)orderIDs {
    if (![orderIDs isKindOfClass:NSArray.class] || !orderIDs.count) return nil;
    NSMutableArray<NSNumber *> *ids = [NSMutableArray array];
    NSMutableSet<NSNumber *> *seen = [NSMutableSet set];
    APFWSCollectIDsFromObject(orderIDs, ids, seen, 0);
    if (!ids.count) return nil;
    long long timestamp = (long long)([[NSDate date] timeIntervalSince1970] * 1000.0);
    NSDictionary *payload = @{ @"type": @"pick", @"orderIds": [ids copy], @"from": @"autopick-ios", @"ts": @(timestamp) };
    NSData *data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
    return data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
}

- (void)dealloc {
    [self.reconnectTimer invalidate];
    [self.pingTimer invalidate];
    [self.pongTimeoutTimer invalidate];
    [self.connectTimeoutTimer invalidate];
    [self.task cancel];
    [self.session invalidateAndCancel];
}

@end
