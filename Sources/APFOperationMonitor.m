#import "APFOperationMonitor.h"
#import <math.h>

NSString * const APFOperationMonitorDidChangeNotification = @"APFOperationMonitorDidChangeNotification";
static NSString * const kAPFBatchMonitorStoreKey = @"AutoPickPro_BatchMonitor_V1";
static NSString * const kAPFUploadMonitorStoreKey = @"AutoPickPro_UploadMonitor_V1";
static NSString * const kAPFPickLatencyStoreKey = @"AutoPickPro_PickLatency_V1";
static NSString * const kAPFDismissedBatchMonitorIDsKey = @"AutoPickPro_DismissedBatchMonitorIDs_V1";
static NSUInteger const kAPFMonitorBatchLimit = 100;
static NSUInteger const kAPFMonitorUploadLimit = 50;
static NSUInteger const kAPFMonitorPickLatencyLimit = 300;

static NSString *APFMonitorSafeText(NSString *input, NSUInteger maximumLength) {
    if (![input isKindOfClass:NSString.class]) return @"";
    NSString *value = input;
    NSArray<NSString *> *patterns = @[
        @"(?i)(x-autopick-token|authorization|access_token|refresh_token|password|secret|token)\\s*[:=]\\s*(?:bearer\\s+)?[^\\s,;]+",
        @"(?i)bearer\\s+[A-Za-z0-9._~+/-]+=*",
        @"https?://[^\\s]+"
    ];
    for (NSString *pattern in patterns) {
        NSRegularExpression *regex = [NSRegularExpression regularExpressionWithPattern:pattern options:0 error:nil];
        value = [regex stringByReplacingMatchesInString:value options:0 range:NSMakeRange(0, value.length) withTemplate:@"[REDACTED]"];
    }
    if (value.length > maximumLength) value = [[value substringToIndex:maximumLength - 1] stringByAppendingString:@"…"];
    return value;
}

@interface APFOperationMonitor ()
@property(nonatomic,strong) NSUserDefaults *defaults;
@end

@implementation APFOperationMonitor

+ (instancetype)shared {
    static APFOperationMonitor *instance;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{ instance = [[self alloc] init]; });
    return instance;
}

- (instancetype)init {
    self = [super init];
    if (self) _defaults = [NSUserDefaults standardUserDefaults];
    return self;
}

- (NSArray<NSDictionary *> *)arrayForKey:(NSString *)key {
    id value = [self.defaults objectForKey:key];
    return [value isKindOfClass:NSArray.class] ? value : @[];
}

- (void)postChanged {
    dispatch_async(dispatch_get_main_queue(), ^{
        [[NSNotificationCenter defaultCenter] postNotificationName:APFOperationMonitorDidChangeNotification object:self];
    });
}

- (void)recordBatchSummary:(NSDictionary *)summary {
    if (![summary isKindOfClass:NSDictionary.class]) return;
    // Generic Batch validation and revision comparison below; no special ID list.

    NSString *batchId = [summary[@"batchId"] isKindOfClass:NSString.class] ? summary[@"batchId"] : @"";
    if (!batchId.length) return;

    NSInteger revision = MAX(0, [summary[@"revision"] integerValue]);
    NSMutableDictionary *entry = [NSMutableDictionary dictionary];
    NSArray *allowed = @[@"batchId", @"revision", @"label", @"source", @"mode", @"mechanism", @"reservationKey",
                         @"totalCount", @"successCount", @"failureCount", @"unknownCount", @"notSentCount",
                         @"confirmedPickedCount", @"confirmedNotPickedCount", @"pendingResponseCount",
                         @"totalPrice", @"durationMs", @"averageResponseMs", @"maxResponseMs", @"responseSampleCount", @"timedOut", @"legacyItemsRemoved", @"items"];
    for (NSString *key in allowed) {
        id value = summary[key];
        if (!value || value == [NSNull null]) continue;
        if ([key isEqualToString:@"items"]) {
            if (![value isKindOfClass:NSArray.class]) continue;
            NSMutableArray *safeItems = [NSMutableArray array];
            for (id raw in (NSArray *)value) {
                if (![raw isKindOfClass:NSDictionary.class]) continue;
                NSDictionary *item = raw;
                NSMutableDictionary *safe = [NSMutableDictionary dictionary];
                for (NSString *itemKey in @[@"orderId", @"requestId", @"price", @"status", @"detail", @"responseDurationMs"]) {
                    id itemValue = item[itemKey];
                    if (!itemValue || itemValue == [NSNull null]) continue;
                    if ([itemValue isKindOfClass:NSString.class]) itemValue = APFMonitorSafeText(itemValue, 180);
                    if ([itemValue isKindOfClass:NSString.class] || [itemValue isKindOfClass:NSNumber.class]) safe[itemKey] = itemValue;
                }
                [safeItems addObject:safe];
                if (safeItems.count >= 250) break;
            }
            entry[key] = safeItems;
        } else if ([value isKindOfClass:NSString.class]) {
            entry[key] = APFMonitorSafeText(value, 180);
        } else if ([value isKindOfClass:NSNumber.class]) {
            entry[key] = value;
        }
    }
    entry[@"updatedAt"] = @([NSDate date].timeIntervalSince1970);

    @synchronized (self) {
        NSMutableArray<NSDictionary *> *history = [[self arrayForKey:kAPFBatchMonitorStoreKey] mutableCopy];
        NSUInteger existingIndex = NSNotFound;
        NSDictionary *existing = nil;
        for (NSUInteger i = 0; i < history.count; i++) {
            NSDictionary *candidate = history[i];
            if ([candidate[@"batchId"] isEqualToString:batchId]) { existingIndex = i; existing = candidate; break; }
        }
        NSInteger oldRevision = [existing[@"revision"] integerValue];
        if (existing && revision <= oldRevision) return; // Late/out-of-order snapshots must not roll state backward.
        if (existing) {
            entry[@"createdAt"] = existing[@"createdAt"] ?: existing[@"updatedAt"] ?: entry[@"updatedAt"];
            // Once a previous app launch recovered a pending request as UNKNOWN, a stale event cannot undo it.
            if ([existing[@"interrupted"] boolValue]) {
                entry[@"interrupted"] = @YES;
                entry[@"interruptedAt"] = existing[@"interruptedAt"] ?: entry[@"updatedAt"];
                entry[@"recoveryNote"] = existing[@"recoveryNote"] ?: @"Batch được phục hồi sau khi ứng dụng khởi động lại.";
                // A late queued/submitted snapshot cannot downgrade an item already recovered as UNKNOWN
                // or upgrade a request already proven NOT_SENT before handoff.
                NSArray *oldItems = [existing[@"items"] isKindOfClass:NSArray.class] ? existing[@"items"] : @[];
                NSArray *newItems = [entry[@"items"] isKindOfClass:NSArray.class] ? entry[@"items"] : @[];
                NSMutableArray *mergedItems = [NSMutableArray arrayWithCapacity:newItems.count];
                BOOL preservedUnknown = NO;
                BOOL preservedNotSent = NO;
                for (NSDictionary *newItem in newItems) {
                    NSDictionary *oldMatch = nil;
                    for (NSDictionary *oldItem in oldItems) {
                        NSString *newRequest = [newItem[@"requestId"] isKindOfClass:NSString.class] ? newItem[@"requestId"] : @"";
                        BOOL sameRequest = newRequest.length && [newRequest isEqual:oldItem[@"requestId"]];
                        BOOL sameOrder = [newItem[@"orderId"] integerValue] > 0 && [newItem[@"orderId"] integerValue] == [oldItem[@"orderId"] integerValue];
                        if (sameRequest || (!newRequest.length && sameOrder)) { oldMatch = oldItem; break; }
                    }
                    NSString *oldStatus = [[oldMatch[@"status"] description] uppercaseString];
                    NSString *newStatus = [[newItem[@"status"] description] uppercaseString];
                    if ([oldStatus isEqualToString:@"UNKNOWN"] &&
                        [@[@"QUEUED", @"PREPARING", @"HANDOFF", @"SUBMITTED"] containsObject:newStatus]) {
                        [mergedItems addObject:oldMatch];
                        preservedUnknown = YES;
                    } else if ([oldStatus isEqualToString:@"NOT_SENT"] &&
                               [@[@"QUEUED", @"PREPARING", @"HANDOFF", @"SUBMITTED"] containsObject:newStatus]) {
                        [mergedItems addObject:oldMatch];
                        preservedNotSent = YES;
                    } else {
                        [mergedItems addObject:newItem];
                    }
                }
                if (preservedUnknown || preservedNotSent) {
                    NSInteger success = 0, failed = 0, unknown = 0, notSent = 0, pending = 0, confirmedPicked = 0, confirmedNotPicked = 0;
                    for (NSDictionary *item in mergedItems) {
                        NSString *state = [[item[@"status"] description] uppercaseString];
                        if ([state isEqualToString:@"SUCCESS"]) success++;
                        else if ([state isEqualToString:@"FAILED"]) failed++;
                        else if ([state isEqualToString:@"UNKNOWN"]) unknown++;
                        else if ([state isEqualToString:@"NOT_SENT"]) notSent++;
                        else if ([state isEqualToString:@"CONFIRMED_PICKED"]) { success++; confirmedPicked++; }
                        else if ([state isEqualToString:@"CONFIRMED_NOT_PICKED"]) { notSent++; confirmedNotPicked++; }
                        else if ([@[@"QUEUED", @"PREPARING", @"HANDOFF", @"SUBMITTED"] containsObject:state]) pending++;
                    }
                    entry[@"items"] = mergedItems;
                    entry[@"successCount"] = @(success);
                    entry[@"failureCount"] = @(failed);
                    entry[@"unknownCount"] = @(unknown);
                    entry[@"notSentCount"] = @(notSent);
                    entry[@"pendingResponseCount"] = @(pending);
                    entry[@"confirmedPickedCount"] = @(confirmedPicked);
                    entry[@"confirmedNotPickedCount"] = @(confirmedNotPicked);
                }
            }
            [history removeObjectAtIndex:existingIndex];
        } else {
            entry[@"createdAt"] = entry[@"updatedAt"];
        }
        [history insertObject:entry atIndex:0];
        while (history.count > kAPFMonitorBatchLimit) [history removeLastObject];
        [self.defaults setObject:history forKey:kAPFBatchMonitorStoreKey];
        [self.defaults synchronize];
    }
    [self postChanged];
}

- (void)recordPickResponseLatency:(NSDictionary *)sample {
    if (![sample isKindOfClass:NSDictionary.class]) return;
    NSString *state = [[sample[@"status"] description] uppercaseString];
    if (![state isEqualToString:@"SUCCESS"] && ![state isEqualToString:@"FAILED"]) return;

    id rawDuration = sample[@"responseDurationMs"];
    if (![rawDuration respondsToSelector:@selector(doubleValue)]) return;
    double duration = [rawDuration doubleValue];
    if (!isfinite(duration) || duration < 0 || duration > 86400000.0) return;

    NSMutableDictionary *entry = [NSMutableDictionary dictionary];
    entry[@"status"] = state;
    entry[@"responseDurationMs"] = @(llround(duration));
    entry[@"updatedAt"] = @([NSDate date].timeIntervalSince1970);
    entry[@"createdAt"] = entry[@"updatedAt"];

    id orderID = sample[@"orderId"];
    if ([orderID respondsToSelector:@selector(integerValue)] && [orderID integerValue] > 0) entry[@"orderId"] = orderID;
    id rawOrderCount = sample[@"orderCount"];
    if ([rawOrderCount respondsToSelector:@selector(integerValue)]) {
        entry[@"orderCount"] = @(MAX(1, [rawOrderCount integerValue]));
    } else if ([sample[@"reservationOrderIds"] isKindOfClass:NSArray.class]) {
        entry[@"orderCount"] = @(MAX(1, (NSInteger)[sample[@"reservationOrderIds"] count]));
    } else {
        entry[@"orderCount"] = @1;
    }

    NSString *requestId = [sample[@"requestId"] isKindOfClass:NSString.class] ? sample[@"requestId"] : @"";
    if (requestId.length) entry[@"requestId"] = APFMonitorSafeText(requestId, 120);
    NSString *mode = [[sample[@"mode"] description] lowercaseString];
    if ([mode isEqualToString:@"single"] || [mode isEqualToString:@"server"] || [mode isEqualToString:@"cluster"]) entry[@"mode"] = mode;
    NSString *mechanism = [sample[@"mechanism"] isKindOfClass:NSString.class] ? sample[@"mechanism"] : @"PICK";
    entry[@"mechanism"] = APFMonitorSafeText(mechanism, 40);
    NSString *source = [sample[@"source"] isKindOfClass:NSString.class] ? sample[@"source"] : @"unknown";
    entry[@"source"] = APFMonitorSafeText(source, 40);

    @synchronized (self) {
        NSMutableArray<NSDictionary *> *history = [[self arrayForKey:kAPFPickLatencyStoreKey] mutableCopy];
        NSUInteger existingIndex = NSNotFound;
        if (requestId.length) {
            for (NSUInteger i = 0; i < history.count; i++) {
                if ([history[i][@"requestId"] isEqualToString:entry[@"requestId"]]) { existingIndex = i; break; }
            }
        }
        if (existingIndex != NSNotFound) {
            entry[@"createdAt"] = history[existingIndex][@"createdAt"] ?: entry[@"createdAt"];
            [history removeObjectAtIndex:existingIndex];
        }
        [history insertObject:entry atIndex:0];
        while (history.count > kAPFMonitorPickLatencyLimit) [history removeLastObject];
        [self.defaults setObject:history forKey:kAPFPickLatencyStoreKey];
        [self.defaults synchronize];
    }
    [self postChanged];
}

- (NSArray<NSDictionary *> *)pickLatencyHistory {
    @synchronized (self) { return [[self arrayForKey:kAPFPickLatencyStoreKey] copy]; }
}

- (void)recordUploadStatus:(NSDictionary *)status {
    if (![status isKindOfClass:NSDictionary.class]) return;
    NSString *state = [[status[@"status"] description] uppercaseString];
    if (!state.length || ![@[@"STARTED", @"SUCCESS", @"FAILED", @"SKIPPED", @"INTERRUPTED"] containsObject:state]) return;
    NSMutableDictionary *entry = [NSMutableDictionary dictionary];
    entry[@"status"] = state;
    entry[@"updatedAt"] = @([NSDate date].timeIntervalSince1970);
    for (NSString *key in @[@"uploadId", @"orderCount", @"httpStatus"]) {
        id value = status[key];
        if ([value isKindOfClass:NSString.class] || [value isKindOfClass:NSNumber.class]) entry[key] = value;
    }
    NSString *reason = [status[@"reason"] isKindOfClass:NSString.class] ? status[@"reason"] : @"";
    if (reason.length) entry[@"reason"] = APFMonitorSafeText(reason, 200);
    @synchronized (self) {
        NSMutableArray *history = [[self arrayForKey:kAPFUploadMonitorStoreKey] mutableCopy];
        // A STARTED/SUCCESS/FAILED trio describes one upload. Keep one latest row per uploadId.
        id rawUploadID = entry[@"uploadId"];
        NSString *uploadID = [rawUploadID isKindOfClass:NSString.class] ? rawUploadID :
            ([rawUploadID respondsToSelector:@selector(stringValue)] ? [rawUploadID stringValue] : @"");
        NSUInteger existingIndex = NSNotFound;
        if (uploadID.length && ![uploadID isEqualToString:@"0"]) {
            for (NSUInteger i = 0; i < history.count; i++) {
                NSString *existingID = [history[i][@"uploadId"] isKindOfClass:NSString.class] ? history[i][@"uploadId"] :
                    ([history[i][@"uploadId"] respondsToSelector:@selector(stringValue)] ? [history[i][@"uploadId"] stringValue] : @"");
                if (existingID.length && [existingID isEqualToString:uploadID]) { existingIndex = i; break; }
            }
        }
        if (existingIndex != NSNotFound) {
            NSDictionary *existingUpload = history[existingIndex];
            entry[@"createdAt"] = existingUpload[@"createdAt"] ?: existingUpload[@"updatedAt"] ?: entry[@"updatedAt"];
            [history removeObjectAtIndex:existingIndex];
        } else {
            entry[@"createdAt"] = entry[@"updatedAt"];
        }
        [history insertObject:entry atIndex:0];
        while (history.count > kAPFMonitorUploadLimit) [history removeLastObject];
        [self.defaults setObject:history forKey:kAPFUploadMonitorStoreKey];
        [self.defaults synchronize];
    }
    [self postChanged];
}

- (void)recordLatePickResolutionForRequestId:(NSString *)requestId batchId:(NSString *)batchId orderIDs:(NSArray<NSNumber *> *)orderIDs status:(NSString *)status responseDurationMs:(NSNumber *)duration {
    NSString *nextStatus = [[status description] uppercaseString];
    if (!requestId.length || !batchId.length || ![@[@"SUCCESS", @"FAILED"] containsObject:nextStatus]) return;
    NSMutableSet<NSNumber *> *wanted = [NSMutableSet set];
    for (id raw in orderIDs) { NSInteger value = [raw respondsToSelector:@selector(integerValue)] ? [raw integerValue] : 0; if (value > 0) [wanted addObject:@(value)]; }
    if (!wanted.count) return;
    BOOL changed = NO;
    NSTimeInterval now = [NSDate date].timeIntervalSince1970;
    double responseMs = [duration respondsToSelector:@selector(doubleValue)] ? [duration doubleValue] : 0;
    if (!isfinite(responseMs) || responseMs < 0 || responseMs > 86400000.0) responseMs = 0;
    @synchronized (self) {
        NSMutableArray<NSDictionary *> *history = [[self arrayForKey:kAPFBatchMonitorStoreKey] mutableCopy];
        for (NSUInteger i = 0; i < history.count; i++) {
            NSMutableDictionary *batch = [history[i] mutableCopy];
            if (![batch[@"batchId"] isEqualToString:batchId]) continue;
            NSArray *items = [batch[@"items"] isKindOfClass:NSArray.class] ? batch[@"items"] : @[];
            NSMutableArray *nextItems = [NSMutableArray arrayWithCapacity:items.count];
            BOOL batchChanged = NO;
            for (id raw in items) {
                if (![raw isKindOfClass:NSDictionary.class]) continue;
                NSMutableDictionary *item = [raw mutableCopy];
                NSString *itemRequest = [item[@"requestId"] isKindOfClass:NSString.class] ? item[@"requestId"] : @"";
                NSInteger orderID = [item[@"orderId"] integerValue];
                NSString *oldStatus = [[item[@"status"] description] uppercaseString];
                if ([itemRequest isEqualToString:requestId] && orderID > 0 && [wanted containsObject:@(orderID)] &&
                    [@[@"UNKNOWN", @"QUEUED", @"PREPARING", @"HANDOFF", @"SUBMITTED"] containsObject:oldStatus]) {
                    item[@"status"] = nextStatus;
                    item[@"detail"] = @"Response đến muộn sau khi phục hồi request; đã đối chiếu đúng requestId.";
                    if (responseMs > 0) item[@"responseDurationMs"] = @((NSInteger)llround(responseMs));
                    item[@"lateResponseResolved"] = @YES;
                    batchChanged = YES;
                }
                [nextItems addObject:item];
            }
            if (!batchChanged) continue;
            NSInteger success = 0, failed = 0, unknown = 0, notSent = 0, pending = 0;
            for (NSDictionary *item in nextItems) {
                NSString *state = [[item[@"status"] description] uppercaseString];
                if ([state isEqualToString:@"SUCCESS"] || [state isEqualToString:@"CONFIRMED_PICKED"]) success++;
                else if ([state isEqualToString:@"FAILED"]) failed++;
                else if ([state isEqualToString:@"UNKNOWN"]) unknown++;
                else if ([state isEqualToString:@"NOT_SENT"] || [state isEqualToString:@"CONFIRMED_NOT_PICKED"]) notSent++;
                else if ([@[@"QUEUED", @"PREPARING", @"HANDOFF", @"SUBMITTED"] containsObject:state]) pending++;
            }
            batch[@"items"] = nextItems;
            batch[@"successCount"] = @(success);
            batch[@"failureCount"] = @(failed);
            batch[@"unknownCount"] = @(unknown);
            batch[@"notSentCount"] = @(notSent);
            batch[@"pendingResponseCount"] = @(pending);
            batch[@"updatedAt"] = @(now);
            batch[@"lateResponseResolvedAt"] = @(now);
            batch[@"interrupted"] = @((unknown + pending) > 0);
            history[i] = batch;
            changed = YES;
        }
        if (changed) {
            [self.defaults setObject:history forKey:kAPFBatchMonitorStoreKey];
            [self.defaults synchronize];
        }
    }
    if (changed) [self postChanged];
}

- (void)resolveUnknownOrderIDs:(NSArray<NSNumber *> *)orderIDs requestId:(NSString *)requestId batchId:(NSString *)batchId resolution:(NSString *)resolution {
    NSString *nextStatus = [resolution isEqualToString:@"confirmed_picked"] ? @"CONFIRMED_PICKED" :
        ([resolution isEqualToString:@"confirmed_not_picked"] ? @"CONFIRMED_NOT_PICKED" : @"");
    if (!nextStatus.length || ![orderIDs isKindOfClass:NSArray.class] || !orderIDs.count) return;
    NSMutableSet<NSNumber *> *wanted = [NSMutableSet set];
    for (id raw in orderIDs) { NSInteger value = [raw respondsToSelector:@selector(integerValue)] ? [raw integerValue] : 0; if (value > 0) [wanted addObject:@(value)]; }
    if (!wanted.count) return;
    BOOL changed = NO;
    NSTimeInterval now = [NSDate date].timeIntervalSince1970;
    @synchronized (self) {
        NSMutableArray *history = [[self arrayForKey:kAPFBatchMonitorStoreKey] mutableCopy];
        for (NSUInteger i = 0; i < history.count; i++) {
            NSMutableDictionary *batch = [history[i] mutableCopy];
            if (batchId.length && ![batch[@"batchId"] isEqualToString:batchId]) continue;
            NSArray *items = [batch[@"items"] isKindOfClass:NSArray.class] ? batch[@"items"] : @[];
            NSMutableArray *nextItems = [NSMutableArray arrayWithCapacity:items.count];
            BOOL batchChanged = NO;
            for (id raw in items) {
                if (![raw isKindOfClass:NSDictionary.class]) continue;
                NSMutableDictionary *item = [raw mutableCopy];
                NSInteger orderID = [item[@"orderId"] integerValue];
                NSString *itemRequest = [item[@"requestId"] isKindOfClass:NSString.class] ? item[@"requestId"] : @"";
                BOOL requestMatches = !requestId.length || [requestId isEqualToString:itemRequest];
                if (orderID > 0 && [wanted containsObject:@(orderID)] && requestMatches &&
                    [[item[@"status"] description] isEqualToString:@"UNKNOWN"]) {
                    item[@"status"] = nextStatus;
                    item[@"detail"] = @"Đã được người vận hành xác nhận trong đối soát UNKNOWN.";
                    item[@"localResolutionAt"] = @(now);
                    batchChanged = YES;
                }
                [nextItems addObject:item];
            }
            if (!batchChanged) continue;
            NSInteger success = 0, failed = 0, unknown = 0, notSent = 0, pending = 0;
            for (NSDictionary *item in nextItems) {
                NSString *state = [[item[@"status"] description] uppercaseString];
                if ([state isEqualToString:@"SUCCESS"] || [state isEqualToString:@"CONFIRMED_PICKED"]) success++;
                else if ([state isEqualToString:@"FAILED"]) failed++;
                else if ([state isEqualToString:@"UNKNOWN"]) unknown++;
                else if ([state isEqualToString:@"NOT_SENT"] || [state isEqualToString:@"CONFIRMED_NOT_PICKED"]) notSent++;
                else if ([state isEqualToString:@"QUEUED"] || [state isEqualToString:@"PREPARING"] || [state isEqualToString:@"HANDOFF"] || [state isEqualToString:@"SUBMITTED"]) pending++;
            }
            batch[@"items"] = nextItems;
            batch[@"successCount"] = @(success);
            batch[@"failureCount"] = @(failed);
            batch[@"unknownCount"] = @(unknown);
            batch[@"notSentCount"] = @(notSent);
            batch[@"pendingResponseCount"] = @(pending);
            batch[@"updatedAt"] = @(now);
            batch[@"localResolutionAt"] = @(now);
            history[i] = batch;
            changed = YES;
        }
        if (changed) {
            [self.defaults setObject:history forKey:kAPFBatchMonitorStoreKey];
            [self.defaults synchronize];
        }
    }
    if (changed) [self postChanged];
}

- (NSArray<NSDictionary *> *)batchHistory {
    @synchronized (self) {
        id rawDismissed = [self.defaults objectForKey:kAPFDismissedBatchMonitorIDsKey];
        NSSet *dismissed = [rawDismissed isKindOfClass:NSArray.class] ? [NSSet setWithArray:rawDismissed] : [NSSet set];
        NSMutableArray<NSDictionary *> *visible = [NSMutableArray array];
        for (NSDictionary *entry in [self arrayForKey:kAPFBatchMonitorStoreKey]) {
            NSString *batchId = [entry[@"batchId"] isKindOfClass:NSString.class] ? entry[@"batchId"] : @"";
            // Do not hide retired legacy records at presentation time. If stale data
            // remains after migration, the Monitor must make it visible for audit.
            if (batchId.length && [dismissed containsObject:batchId]) continue;
            [visible addObject:entry];
        }
        return [visible copy];
    }
}

- (NSArray<NSDictionary *> *)uploadHistory {
    @synchronized (self) { return [[self arrayForKey:kAPFUploadMonitorStoreKey] copy]; }
}

- (NSDictionary<NSString *,NSNumber *> *)metrics {
    NSArray *batches = [self batchHistory];
    NSArray *individualPicks = [self pickLatencyHistory];
    NSInteger active = 0, success = 0, failed = 0, notSent = 0, unknown = 0, uploadsFailed = 0;
    double completedDurationTotal = 0;
    NSInteger completedDurationCount = 0;
    double responseDurationTotal = 0;
    NSInteger responseDurationCount = 0;
    double maximumResponseDuration = 0;
    for (NSDictionary *batch in batches) {
        NSInteger pending = [batch[@"pendingResponseCount"] integerValue];
        if (pending > 0) active++;
        success += [batch[@"successCount"] integerValue];
        failed += [batch[@"failureCount"] integerValue];
        notSent += [batch[@"notSentCount"] integerValue];
        unknown += [batch[@"unknownCount"] integerValue];
        double duration = [batch[@"durationMs"] doubleValue];
        if (pending == 0 && ![batch[@"interrupted"] boolValue] && duration > 0) {
            completedDurationTotal += duration;
            completedDurationCount++;
        }
        NSArray *items = [batch[@"items"] isKindOfClass:NSArray.class] ? batch[@"items"] : @[];
        for (NSDictionary *item in items) {
            NSString *status = [[item[@"status"] description] uppercaseString];
            double sample = [item[@"responseDurationMs"] doubleValue];
            if (([status isEqualToString:@"SUCCESS"] || [status isEqualToString:@"FAILED"]) && sample > 0) {
                responseDurationTotal += sample; responseDurationCount++; maximumResponseDuration = MAX(maximumResponseDuration, sample);
            }
        }
    }
    // Single and MPICK responses arrive as independent latency events (Batch items are
    // already covered above). Count only definitive results and never UNKNOWN/pending.
    for (NSDictionary *sample in individualPicks) {
        NSString *status = [[sample[@"status"] description] uppercaseString];
        double duration = [sample[@"responseDurationMs"] doubleValue];
        NSInteger orderCount = MAX(1, [sample[@"orderCount"] integerValue]);
        if ([status isEqualToString:@"SUCCESS"]) success += orderCount;
        else if ([status isEqualToString:@"FAILED"]) failed += orderCount;
        if (([status isEqualToString:@"SUCCESS"] || [status isEqualToString:@"FAILED"]) && duration >= 0) {
            responseDurationTotal += duration;
            responseDurationCount++;
            maximumResponseDuration = MAX(maximumResponseDuration, duration);
        }
    }
    for (NSDictionary *upload in [self uploadHistory])
        if ([upload[@"status"] isEqualToString:@"FAILED"] || [upload[@"status"] isEqualToString:@"INTERRUPTED"]) uploadsFailed++;
    NSInteger resolved = success + failed;
    double successRate = resolved > 0 ? ((double)success * 100.0 / (double)resolved) : 0;
    double averageDuration = completedDurationCount > 0 ? completedDurationTotal / (double)completedDurationCount : 0;
    return @{@"batchCount": @(batches.count), @"activeBatchCount": @(active), @"successCount": @(success),
             @"failureCount": @(failed + notSent), @"definitiveFailureCount": @(failed), @"notSentCount": @(notSent),
             @"resolvedCount": @(resolved), @"successRatePercent": @(successRate),
             @"averageBatchDurationMs": @(averageDuration), @"completedBatchCount": @(completedDurationCount),
             @"averagePickResponseMs": @(responseDurationCount > 0 ? responseDurationTotal / responseDurationCount : 0),
             @"maxPickResponseMs": @(maximumResponseDuration), @"pickResponseSampleCount": @(responseDurationCount),
             @"unknownCount": @(unknown), @"uploadFailureCount": @(uploadsFailed)};
}

- (BOOL)isBatchDismissedFromMonitorWithId:(NSString *)batchId {
    if (![batchId isKindOfClass:NSString.class] || batchId.length == 0) return NO;
    @synchronized (self) {
        id stored = [self.defaults objectForKey:kAPFDismissedBatchMonitorIDsKey];
        return [stored isKindOfClass:NSArray.class] && [(NSArray *)stored containsObject:batchId];
    }
}

- (BOOL)dismissBatchFromMonitorWithId:(NSString *)batchId {
    if (![batchId isKindOfClass:NSString.class] || batchId.length == 0) return NO;
    BOOL changed = NO;
    @synchronized (self) {
        NSMutableArray<NSString *> *dismissed = [[self.defaults objectForKey:kAPFDismissedBatchMonitorIDsKey] isKindOfClass:NSArray.class]
            ? [[self.defaults objectForKey:kAPFDismissedBatchMonitorIDsKey] mutableCopy] : [NSMutableArray array];
        if (![dismissed containsObject:batchId]) {
            [dismissed insertObject:batchId atIndex:0];
            while (dismissed.count > 500) [dismissed removeLastObject];
            [self.defaults setObject:dismissed forKey:kAPFDismissedBatchMonitorIDsKey];
            changed = YES;
        }
        // Keep the underlying Batch snapshot. batchHistory filters it from the UI,
        // while late responses and launch recovery can still update its real status.
        if (changed) [self.defaults synchronize];
    }
    if (changed) [self postChanged];
    return changed;
}

- (void)restoreAllDismissedBatchesFromMonitor {
    @synchronized (self) {
        [self.defaults removeObjectForKey:kAPFDismissedBatchMonitorIDsKey];
        [self.defaults synchronize];
    }
    [self postChanged];
}

- (NSDictionary<NSString *,NSNumber *> *)clearCompletedHistory {
    NSUInteger removedBatches = 0, keptBatches = 0, removedUploads = 0, keptUploads = 0;
    @synchronized (self) {
        NSMutableArray<NSDictionary *> *keptBatchHistory = [NSMutableArray array];
        for (NSDictionary *batch in [self arrayForKey:kAPFBatchMonitorStoreKey]) {
            NSInteger pending = [batch[@"pendingResponseCount"] integerValue];
            NSInteger unknown = [batch[@"unknownCount"] integerValue];
            BOOL preserve = pending > 0 || unknown > 0 || [batch[@"interrupted"] boolValue];
            NSArray *items = [batch[@"items"] isKindOfClass:NSArray.class] ? batch[@"items"] : @[];
            for (NSDictionary *item in items) {
                NSString *state = [[item[@"status"] description] uppercaseString];
                if ([state isEqualToString:@"UNKNOWN"] || [@[@"QUEUED", @"PREPARING", @"HANDOFF", @"SUBMITTED"] containsObject:state]) {
                    preserve = YES;
                    break;
                }
            }
            if (preserve) { [keptBatchHistory addObject:batch]; keptBatches++; }
            else removedBatches++;
        }

        NSMutableArray<NSDictionary *> *keptUploadHistory = [NSMutableArray array];
        for (NSDictionary *upload in [self arrayForKey:kAPFUploadMonitorStoreKey]) {
            if ([[[upload[@"status"] description] uppercaseString] isEqualToString:@"STARTED"]) {
                [keptUploadHistory addObject:upload]; keptUploads++;
            } else {
                removedUploads++;
            }
        }

        [self.defaults setObject:keptBatchHistory forKey:kAPFBatchMonitorStoreKey];
        [self.defaults setObject:keptUploadHistory forKey:kAPFUploadMonitorStoreKey];
        [self.defaults removeObjectForKey:kAPFPickLatencyStoreKey];
        [self.defaults synchronize];
    }
    [self postChanged];
    return @{@"removedBatches": @(removedBatches), @"keptBatches": @(keptBatches),
             @"removedUploads": @(removedUploads), @"keptUploads": @(keptUploads)};
}

- (NSDictionary<NSString *,NSNumber *> *)clearAllMonitorHistory {
    // Clear actual persisted monitor history. Do not just add batch IDs to the
    // dismissed list: that leaves their records on disk and falsely counts them
    // again on every subsequent tap. The live Agent's request ledger, outstanding
    // response slots and reservations are intentionally NOT touched here.
    NSUInteger previousBatches = 0, previousUploads = 0, previousPicks = 0;
    NSUInteger remainingBatches = 0, remainingUploads = 0, remainingPicks = 0;
    BOOL diskSyncSucceeded = NO;
    @synchronized (self) {
        previousBatches = [self arrayForKey:kAPFBatchMonitorStoreKey].count;
        previousUploads = [self arrayForKey:kAPFUploadMonitorStoreKey].count;
        previousPicks = [self arrayForKey:kAPFPickLatencyStoreKey].count;
        [self.defaults removeObjectForKey:kAPFBatchMonitorStoreKey];
        [self.defaults removeObjectForKey:kAPFUploadMonitorStoreKey];
        [self.defaults removeObjectForKey:kAPFPickLatencyStoreKey];
        // No invisible Batch IDs or metadata should be re-created by cleanup.
        [self.defaults removeObjectForKey:kAPFDismissedBatchMonitorIDsKey];
        diskSyncSucceeded = [self.defaults synchronize];
        remainingBatches = [self arrayForKey:kAPFBatchMonitorStoreKey].count;
        remainingUploads = [self arrayForKey:kAPFUploadMonitorStoreKey].count;
        remainingPicks = [self arrayForKey:kAPFPickLatencyStoreKey].count;
    }
    [self postChanged];
    // The response pipeline can legally add a NEW Batch record after this call;
    // count only the records actually absent immediately after this deletion.
    return @{ @"batches": @(previousBatches >= remainingBatches ? previousBatches - remainingBatches : 0),
              @"uploads": @(previousUploads >= remainingUploads ? previousUploads - remainingUploads : 0),
              @"picks": @(previousPicks >= remainingPicks ? previousPicks - remainingPicks : 0),
              @"remainingBatches": @(remainingBatches),
              @"remainingUploads": @(remainingUploads),
              @"remainingPicks": @(remainingPicks),
              @"diskSyncSucceeded": @(diskSyncSucceeded) };
}

- (NSArray<NSDictionary *> *)markBatchesInterruptedOnLaunch {
    NSMutableArray<NSDictionary *> *recovered = [NSMutableArray array];
    BOOL uploadChanged = NO;
    @synchronized (self) {
        NSMutableArray<NSDictionary *> *history = [[self arrayForKey:kAPFBatchMonitorStoreKey] mutableCopy];
        BOOL changed = NO;
        NSTimeInterval now = [NSDate date].timeIntervalSince1970;
        for (NSUInteger i = 0; i < history.count; i++) {
            NSDictionary *old = history[i];
            if ([old[@"interrupted"] boolValue] || [old[@"pendingResponseCount"] integerValue] <= 0) continue;
            NSMutableDictionary *entry = [old mutableCopy];
            NSArray *items = [old[@"items"] isKindOfClass:NSArray.class] ? old[@"items"] : @[];
            NSMutableArray *nextItems = [NSMutableArray arrayWithCapacity:items.count];
            for (id raw in items) {
                if (![raw isKindOfClass:NSDictionary.class]) continue;
                NSMutableDictionary *item = [raw mutableCopy];
                NSString *status = [[item[@"status"] description] uppercaseString];
                if ([status isEqualToString:@"QUEUED"] || [status isEqualToString:@"PREPARING"]) {
                    // The request never entered RCTNetworking. It is definitively NOT_SENT,
                    // so startup must not manufacture an UNKNOWN record or alert.
                    item[@"status"] = @"NOT_SENT";
                    item[@"detail"] = @"Ứng dụng dừng trước khi request được handoff tới RCTNetworking; đơn này chưa được gửi.";
                    item[@"recoveredNotSent"] = @YES;
                } else if ([status isEqualToString:@"HANDOFF"] || [status isEqualToString:@"SUBMITTED"]) {
                    // Handoff may have reached Foody/server; preserve the safety lock.
                    item[@"status"] = @"UNKNOWN";
                    item[@"detail"] = @"Ứng dụng khởi động lại sau handoff nhưng trước khi nhận response; cần xác minh trên app tài xế.";
                    item[@"recoveredUnknown"] = @YES;
                    [recovered addObject:@{@"batchId": old[@"batchId"] ?: @"", @"orderId": item[@"orderId"] ?: @0,
                                           @"requestId": item[@"requestId"] ?: @"", @"mode": old[@"mode"] ?: @"server",
                                           @"mechanism": old[@"mechanism"] ?: @"Batch", @"source": old[@"source"] ?: @"auto",
                                           @"reservationKey": old[@"reservationKey"] ?: @"", @"reason": item[@"detail"] ?: @"",
                                           @"handoffEvidenceStatus": status, @"handoffAt": item[@"handoffAt"] ?: @0,
                                           @"submittedAt": item[@"submittedAt"] ?: @0, @"handoffAmbiguous": item[@"handoffAmbiguous"] ?: @NO}];
                }
                [nextItems addObject:item];
            }
            entry[@"items"] = nextItems;
            NSInteger unknown = 0, success = 0, failure = 0, notSent = 0;
            for (NSDictionary *item in nextItems) {
                NSString *status = [[item[@"status"] description] uppercaseString];
                if ([status isEqualToString:@"UNKNOWN"]) unknown++;
                else if ([status isEqualToString:@"SUCCESS"] || [status isEqualToString:@"CONFIRMED_PICKED"]) success++;
                else if ([status isEqualToString:@"FAILED"]) failure++;
                else if ([status isEqualToString:@"NOT_SENT"] || [status isEqualToString:@"CONFIRMED_NOT_PICKED"]) notSent++;
            }
            entry[@"successCount"] = @(success);
            entry[@"failureCount"] = @(failure);
            entry[@"unknownCount"] = @(unknown);
            entry[@"notSentCount"] = @(notSent);
            entry[@"pendingResponseCount"] = @0;
            entry[@"interrupted"] = @YES;
            entry[@"interruptedAt"] = @(now);
            entry[@"updatedAt"] = @(now);
            entry[@"recoveryNote"] = unknown > 0
                ? @"Chỉ các request đã handoff nhưng chưa có response được giữ UNKNOWN; request QUEUED/PREPARING chưa gửi được đánh dấu NOT_SENT; không tự gửi lại UNKNOWN."
                : @"Batch dừng trước khi handoff; các đơn chưa gửi được đánh dấu NOT_SENT, không tạo UNKNOWN.";
            history[i] = entry;
            changed = YES;
        }
        if (changed) [self.defaults setObject:history forKey:kAPFBatchMonitorStoreKey];

        NSMutableArray *uploads = [[self arrayForKey:kAPFUploadMonitorStoreKey] mutableCopy];
        for (NSUInteger i = 0; i < uploads.count; i++) {
            if (![uploads[i][@"status"] isEqualToString:@"STARTED"]) continue;
            NSMutableDictionary *interruptedUpload = [uploads[i] mutableCopy];
            interruptedUpload[@"status"] = @"INTERRUPTED";
            interruptedUpload[@"updatedAt"] = @(now);
            interruptedUpload[@"reason"] = @"Ứng dụng khởi động lại trước khi nhận kết quả upload; hãy kiểm tra host trước khi gửi lại.";
            uploads[i] = interruptedUpload;
            uploadChanged = YES;
        }
        if (uploadChanged) [self.defaults setObject:uploads forKey:kAPFUploadMonitorStoreKey];
        if (changed || uploadChanged) [self.defaults synchronize];
    }
    if (recovered.count || uploadChanged) [self postChanged];
    return recovered;
}

@end
