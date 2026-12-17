#import "APFPrefs.h"
#import <math.h>
#import <Security/Security.h>

NSNotificationName const APFPrefsDidChangeNotification = @"APFPrefsDidChangeNotification";

static NSString * const kAPFUploadTokenKeychainService = @"com.hau1706.autopickpro.upload";
static NSString * const kAPFLegacyUploadTokenKeychainService = @"com.yourname.fridatestapp.upload";
static NSString * const kAPFUploadTokenKeychainAccount = @"order-data-upload-token";

static NSString *APFReadUploadTokenForService(NSString *service) {
    NSDictionary *query = @{
        (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService: service,
        (__bridge id)kSecAttrAccount: kAPFUploadTokenKeychainAccount,
        (__bridge id)kSecReturnData: @YES,
        (__bridge id)kSecMatchLimit: (__bridge id)kSecMatchLimitOne
    };
    CFTypeRef result = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
    if (status != errSecSuccess || !result) return @"";
    NSData *data = CFBridgingRelease(result);
    NSString *token = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    return [token isKindOfClass:NSString.class] ? token : @"";
}

static BOOL APFWriteUploadTokenToService(NSString *token, NSString *service) {
    NSString *value = [token isKindOfClass:NSString.class] ? token : @"";
    NSDictionary *query = @{
        (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService: service,
        (__bridge id)kSecAttrAccount: kAPFUploadTokenKeychainAccount
    };
    if (!value.length) {
        OSStatus deletion = SecItemDelete((__bridge CFDictionaryRef)query);
        return deletion == errSecSuccess || deletion == errSecItemNotFound;
    }
    NSData *data = [value dataUsingEncoding:NSUTF8StringEncoding];
    NSDictionary *attributes = @{
        (__bridge id)kSecValueData: data,
        (__bridge id)kSecAttrAccessible: (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    };
    OSStatus status = SecItemUpdate((__bridge CFDictionaryRef)query, (__bridge CFDictionaryRef)attributes);
    if (status == errSecItemNotFound) {
        NSMutableDictionary *add = [query mutableCopy];
        [add addEntriesFromDictionary:attributes];
        status = SecItemAdd((__bridge CFDictionaryRef)add, NULL);
    }
    return status == errSecSuccess;
}

static NSString *APFReadUploadTokenFromKeychain(void) {
    NSString *token = APFReadUploadTokenForService(kAPFUploadTokenKeychainService);
    if (token.length) return token;

    NSString *legacyToken = APFReadUploadTokenForService(kAPFLegacyUploadTokenKeychainService);
    if (!legacyToken.length) return @"";

    // Do not remove the old item unless the write under the new service succeeded.
    if (APFWriteUploadTokenToService(legacyToken, kAPFUploadTokenKeychainService)) {
        NSDictionary *legacyQuery = @{
            (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
            (__bridge id)kSecAttrService: kAPFLegacyUploadTokenKeychainService,
            (__bridge id)kSecAttrAccount: kAPFUploadTokenKeychainAccount
        };
        SecItemDelete((__bridge CFDictionaryRef)legacyQuery);
    }
    return legacyToken;
}

static BOOL APFWriteUploadTokenToKeychain(NSString *token) {
    return APFWriteUploadTokenToService(token, kAPFUploadTokenKeychainService);
}

// Build 159: JSON Response Modifier configuration is a nested dictionary:
// { enabled: BOOL, mode: "replace_body", rules: [ { id, url, enabled, body } ] }.
// "body" is the complete replacement response text edited by the user. Rules written by Build 157/158
// ({ fields: [ {key, value, type} ] }) are preserved untouched so they keep working until the user
// opens the URL and saves a full body, which replaces them.
static const NSUInteger APFMaximumBodyCharacters = 1048576;

static NSDictionary *APFDefaultJSONResponseModifier(void) {
    return @{ @"enabled": @NO, @"mode": @"replace_body", @"rules": @[] };
}

// Build 159: Request Hook stores only the exact URLs the agent watches for a sample request.
// Samples, headers and edited bodies live in the Request Hook screen store, never in these preferences.
static NSDictionary *APFDefaultRequestHook(void) {
    return @{ @"urls": @[] };
}

static NSString *APFJSONModifierTrimmedString(id value) {
    if (![value isKindOfClass:NSString.class]) return @"";
    return [value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
}

static NSArray *APFNormalizedModifierRules(id rawRules) {
    NSMutableArray *rules = [NSMutableArray array];
    if (![rawRules isKindOfClass:NSArray.class]) return rules;
    for (id rawRule in (NSArray *)rawRules) {
        if (![rawRule isKindOfClass:NSDictionary.class]) continue;
        NSDictionary *rule = rawRule;
        NSString *url = APFJSONModifierTrimmedString(rule[@"url"]);
        NSString *identifier = APFJSONModifierTrimmedString(rule[@"id"]);
        if (!identifier.length) identifier = [[NSUUID UUID] UUIDString];
        NSNumber *ruleEnabled = [rule[@"enabled"] isKindOfClass:NSNumber.class] ? rule[@"enabled"] : @YES;
        NSMutableDictionary *normalized = [@{ @"id": identifier, @"url": url ?: @"", @"enabled": ruleEnabled } mutableCopy];
        id rawBody = rule[@"body"];
        if ([rawBody isKindOfClass:NSString.class] && [(NSString *)rawBody length] > 0 && [(NSString *)rawBody length] <= APFMaximumBodyCharacters) {
            normalized[@"body"] = rawBody;
        } else {
            // Per-field rule (Build 157/158, edited again from Build 160): kept only while there is no full body.
            NSMutableArray *fields = [NSMutableArray array];
            id rawFields = rule[@"fields"];
            if ([rawFields isKindOfClass:NSArray.class]) {
                for (id rawField in (NSArray *)rawFields) {
                    if (![rawField isKindOfClass:NSDictionary.class]) continue;
                    NSDictionary *field = rawField;
                    NSString *key = APFJSONModifierTrimmedString(field[@"key"]);
                    if (!key.length) continue;
                    NSString *type = [APFJSONModifierTrimmedString(field[@"type"]) lowercaseString];
                    // Build 160: field types text / number / bool / null / json (any JSON value).
                    if (![@[@"text", @"number", @"bool", @"null", @"json"] containsObject:type]) type = @"number";
                    id rawValue = field[@"value"];
                    NSString *value = @"";
                    if ([rawValue isKindOfClass:NSString.class]) value = (NSString *)rawValue;
                    else if ([rawValue isKindOfClass:NSNumber.class]) value = [(NSNumber *)rawValue stringValue];
                    [fields addObject:@{ @"key": key, @"value": value ?: @"", @"type": type }];
                }
            }
            if (fields.count) normalized[@"fields"] = fields;
        }
        [rules addObject:normalized];
    }
    return rules;
}

static NSDictionary *APFNormalizedJSONResponseModifier(id raw) {
    if (![raw isKindOfClass:NSDictionary.class]) return APFDefaultJSONResponseModifier();
    NSDictionary *dict = raw;
    NSNumber *enabled = [dict[@"enabled"] isKindOfClass:NSNumber.class] ? dict[@"enabled"] : @NO;
    return @{ @"enabled": enabled, @"mode": @"replace_body", @"rules": APFNormalizedModifierRules(dict[@"rules"]) };
}

static NSDictionary *APFNormalizedRequestHook(id raw) {
    if (![raw isKindOfClass:NSDictionary.class]) return APFDefaultRequestHook();
    NSDictionary *dict = raw;
    NSMutableArray *urls = [NSMutableArray array];
    id rawURLs = dict[@"urls"];
    if ([rawURLs isKindOfClass:NSArray.class]) {
        for (id value in (NSArray *)rawURLs) {
            NSString *url = APFJSONModifierTrimmedString(value);
            if (url.length && ![urls containsObject:url]) [urls addObject:url];
        }
    }
    // Migration from Build 158: the former per-field rules only contributed their exact URLs.
    id legacyRules = dict[@"rules"];
    if ([legacyRules isKindOfClass:NSArray.class]) {
        for (id rule in (NSArray *)legacyRules) {
            if (![rule isKindOfClass:NSDictionary.class]) continue;
            NSString *url = APFJSONModifierTrimmedString(((NSDictionary *)rule)[@"url"]);
            if (url.length && ![urls containsObject:url]) [urls addObject:url];
        }
    }
    return @{ @"urls": urls };
}

static NSArray *APFNormalizedBlockedURLs(id raw) {
    NSMutableArray *urls = [NSMutableArray array];
    if ([raw isKindOfClass:NSArray.class]) {
        for (id value in (NSArray *)raw) {
            NSString *url = APFJSONModifierTrimmedString(value);
            if (url.length && ![urls containsObject:url]) [urls addObject:url];
        }
    }
    return [urls copy];
}
@implementation APFPrefs

+ (instancetype)shared {
    static APFPrefs *inst = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        inst = [[APFPrefs alloc] init];
        [inst setDefaults];
        [inst load];
    });
    return inst;
}

- (NSString *)filePath {
    NSArray *docs = NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES);
    return [docs[0] stringByAppendingPathComponent:@"autopick_prefs.plist"];
}

- (NSDictionary *)defaultFilter {
    return @{ @"minPrice": @0, @"maxPrice": @0, @"minDistance": @0, @"maxDistance": @50000,
              @"minCOD": @0, @"maxCOD": @0, @"preferredCategories": @[@6],
              @"preferredDistricts": @[], @"districtFilterMode": @0, @"directionFilterEnabled": @NO, @"directionMask": @255 };
}

- (NSString *)normalizedFilterKeyForMode:(NSString *)mode {
    NSString *value = [((mode ?: @"single")) lowercaseString];
    if ([value isEqualToString:@"server"] || [value isEqualToString:@"servergroup"]) return @"serverGroup";
    if ([value isEqualToString:@"cluster"]) return @"cluster";
    return @"single";
}

- (NSDictionary *)filterProfileForMode:(NSString *)mode {
    NSString *key = [self normalizedFilterKeyForMode:mode];
    id profile = self.filterProfiles[key];
    if (![profile isKindOfClass:NSDictionary.class]) {
        if ([key isEqualToString:@"serverGroup"]) profile = self.filterProfiles[@"server"];
        if (![profile isKindOfClass:NSDictionary.class]) profile = self.commonFilter;
    }
    return [profile isKindOfClass:NSDictionary.class] ? profile : [self defaultFilter];
}

- (void)setFilterProfile:(NSDictionary *)profile forMode:(NSString *)mode {
    if (![profile isKindOfClass:NSDictionary.class]) return;
    NSString *key = [self normalizedFilterKeyForMode:mode];
    NSMutableDictionary *profiles = [NSMutableDictionary dictionaryWithDictionary:self.filterProfiles ?: @{}];
    profiles[key] = [profile copy];
    self.filterProfiles = [profiles copy];
    if ([key isEqualToString:[self normalizedFilterKeyForMode:self.activeMode]]) {
        self.commonFilter = [profile copy];
        [self syncLegacyFilterFieldsFromCommonFilter];
    }
}

- (void)syncLegacyFilterFieldsFromCommonFilter {
    NSDictionary *f = [self filterProfileForMode:self.activeMode] ?: self.commonFilter ?: [self defaultFilter];
    _commonFilter = f;
    _minPrice = [f[@"minPrice"] integerValue];
    _maxPrice = [f[@"maxPrice"] integerValue];
    _minDistance = [f[@"minDistance"] integerValue];
    _maxDistance = [f[@"maxDistance"] integerValue];
    _minCOD = [f[@"minCOD"] integerValue];
    _maxCOD = [f[@"maxCOD"] integerValue];
    _preferredCategories = [f[@"preferredCategories"] isKindOfClass:NSArray.class] ? f[@"preferredCategories"] : @[@6];
    _preferredDistricts = [f[@"preferredDistricts"] isKindOfClass:NSArray.class] ? f[@"preferredDistricts"] : @[];
    _districtFilterMode = [f[@"districtFilterMode"] integerValue];
}

- (void)setDefaults {
    _enabled = YES;
    _autoRefresh = YES;
    _autoPick = NO; // Legacy compatibility flag; automatic PICK requires an explicit per-mode opt-in.
    _stopAfterPick = YES;
    _keepScreenAwake = YES;
    _autoReconnect = YES;
    NSDictionary *baseFilter = [self defaultFilter];
    _filterProfiles = @{ @"single": [baseFilter copy], @"serverGroup": [baseFilter copy], @"cluster": [baseFilter copy] };
    _commonFilter = _filterProfiles[@"single"];
    _systemNotify = YES;
    _notifyOnMatch = YES;
    _notifyOnSuccess = YES;
    _notifyOnAssignment = YES;
    _soundOnMatch = YES;
    _vibrateOnMatch = YES;
    _verboseLog = NO;
    _loggingEnabled = YES;
    _pickAllSinglesInGroup = NO;
    _pickAllSinglesInGroupMinDistance = 20000; // Legacy value retained for migration only.
    _refreshIntervalMs = 300;
    _requestMaxDistance = 6000;
    [self syncLegacyFilterFieldsFromCommonFilter];
    _blockedURL = @"";
    _blockedURLs = @[];
    _jsonResponseModifier = APFDefaultJSONResponseModifier();
    _requestHook = APFDefaultRequestHook();
    _orderDataUploadEnabled = NO;
    _orderDataUploadToken = @"";
    _activeMode = @"single";
    _singleEnabled = YES; _serverGroupEnabled = NO; _smartClusterEnabled = NO;
    _singleAutoPick = NO; _serverAutoPick = NO; _clusterAutoPick = NO;
    _serverPickMethod = @"batch";
    _smartClusterAutoPickSingles = NO;
    _smartClusterMinOrders = 2;
    _smartClusterMaxOrders = 5;
    _smartClusterMaxPickupGapMeters = 3500;
    _smartClusterMaxDetourPercent = 135;
    _smartClusterCostPerKm = 0;
    _smartClusterMaxAngleDeg = 45;
    _smartClusterMaxRouteLateralMeters = 1000;
    _smartClusterMaxUTurnDeg = 100;
    _smartClusterMaxDetourRatio = 1.35;
    _smartClusterCandidateCap = 24;
    _smartClusterBeamWidth = 16;
}

- (void)load {
    NSString *path = [self filePath];
    NSDictionary *loadedDictionary = [NSDictionary dictionaryWithContentsOfFile:path];
    NSDictionary *dict = [loadedDictionary isKindOfClass:NSDictionary.class] ? loadedDictionary : @{};
    BOOL build130AutoPickOptInMigrationNeeded = ![dict[@"build130AutoPickOptInMigrationApplied"] boolValue];

    id v;
#define APF_LOAD_BOOL(key, prop) do { v = dict[(key)]; if (v) _##prop = [v boolValue]; } while (0)
#define APF_LOAD_INT(key, prop) do { v = dict[(key)]; if (v) _##prop = [v integerValue]; } while (0)
    APF_LOAD_BOOL(@"enabled", enabled);
    APF_LOAD_BOOL(@"autoRefresh", autoRefresh);
    APF_LOAD_BOOL(@"autoPick", autoPick);
    APF_LOAD_BOOL(@"stopAfterPick", stopAfterPick);
    APF_LOAD_BOOL(@"keepScreenAwake", keepScreenAwake);
    APF_LOAD_BOOL(@"autoReconnect", autoReconnect);
    APF_LOAD_BOOL(@"systemNotify", systemNotify);
    APF_LOAD_BOOL(@"notifyOnMatch", notifyOnMatch);
    APF_LOAD_BOOL(@"notifyOnSuccess", notifyOnSuccess);
    APF_LOAD_BOOL(@"notifyOnAssignment", notifyOnAssignment);
    APF_LOAD_BOOL(@"soundOnMatch", soundOnMatch);
    APF_LOAD_BOOL(@"vibrateOnMatch", vibrateOnMatch);
    APF_LOAD_BOOL(@"verboseLog", verboseLog);
    APF_LOAD_BOOL(@"loggingEnabled", loggingEnabled);

    v = dict[@"pickAllSinglesInGroup"];
    if (v) _pickAllSinglesInGroup = [v boolValue];
    else { v = dict[@"pickSingleInGroup"]; if (v) _pickAllSinglesInGroup = [v boolValue]; }
    v = dict[@"pickAllSinglesInGroupMinDistance"];
    if (v) _pickAllSinglesInGroupMinDistance = [v integerValue];
    else { v = dict[@"pickSingleInGroupMinDistance"]; if (v) _pickAllSinglesInGroupMinDistance = [v integerValue]; }
    APF_LOAD_INT(@"refreshIntervalMs", refreshIntervalMs);
    APF_LOAD_INT(@"requestMaxDistance", requestMaxDistance);
    APF_LOAD_INT(@"minPrice", minPrice); APF_LOAD_INT(@"maxPrice", maxPrice);
    APF_LOAD_INT(@"minDistance", minDistance); APF_LOAD_INT(@"maxDistance", maxDistance);
    APF_LOAD_INT(@"minCOD", minCOD); APF_LOAD_INT(@"maxCOD", maxCOD);
    // Build 93 removes the per-session order cap and inter-pick cooldown.
    // Legacy plist keys are intentionally ignored.
    v = dict[@"preferredCategories"]; if ([v isKindOfClass:NSArray.class]) _preferredCategories = v;
    v = dict[@"preferredDistricts"]; if ([v isKindOfClass:NSArray.class]) _preferredDistricts = v;
    APF_LOAD_INT(@"districtFilterMode", districtFilterMode);

    v = dict[@"blockedURL"]; if ([v isKindOfClass:NSString.class]) _blockedURL = v;
    v = dict[@"blockedURLs"];
    if ([v isKindOfClass:NSArray.class]) {
        _blockedURLs = APFNormalizedBlockedURLs(v);
    } else if (_blockedURL.length) {
        // One-time migration: the former single blocked URL becomes the first list entry.
        _blockedURLs = @[_blockedURL];
    }
    _jsonResponseModifier = APFNormalizedJSONResponseModifier(dict[@"jsonResponseModifier"]);
    _requestHook = APFNormalizedRequestHook(dict[@"requestHook"]);
    APF_LOAD_BOOL(@"orderDataUploadEnabled", orderDataUploadEnabled);
    NSString *secureUploadToken = APFReadUploadTokenFromKeychain();
    NSString *legacyUploadToken = [dict[@"orderDataUploadToken"] isKindOfClass:NSString.class] ? dict[@"orderDataUploadToken"] : @"";
    if (secureUploadToken.length) {
        _orderDataUploadToken = secureUploadToken;
    } else if (legacyUploadToken.length) {
        _orderDataUploadToken = legacyUploadToken;
        // One-time migration: after a successful Keychain write, remove the plaintext legacy value.
        if (APFWriteUploadTokenToKeychain(legacyUploadToken)) {
            NSMutableDictionary *migrated = [dict mutableCopy];
            [migrated removeObjectForKey:@"orderDataUploadToken"];
            [migrated writeToFile:path atomically:YES];
        }
    }

    // Read legacy engine switches first; they are used only for one-time activeMode migration.
    BOOL hasSingleEngine = dict[@"singleEnabled"] != nil;
    BOOL hasServerEngine = dict[@"serverGroupEnabled"] != nil;
    BOOL hasClusterEngine = dict[@"smartClusterEnabled"] != nil;
    APF_LOAD_BOOL(@"singleEnabled", singleEnabled);
    APF_LOAD_BOOL(@"serverGroupEnabled", serverGroupEnabled);
    APF_LOAD_BOOL(@"smartClusterEnabled", smartClusterEnabled);
    APF_LOAD_BOOL(@"smartClusterAutoPickSingles", smartClusterAutoPickSingles);
    APF_LOAD_INT(@"smartClusterMinOrders", smartClusterMinOrders);
    APF_LOAD_INT(@"smartClusterMaxOrders", smartClusterMaxOrders);
    APF_LOAD_INT(@"smartClusterMaxPickupGapMeters", smartClusterMaxPickupGapMeters);
    APF_LOAD_INT(@"smartClusterMaxDetourPercent", smartClusterMaxDetourPercent);
    APF_LOAD_INT(@"smartClusterCostPerKm", smartClusterCostPerKm);

    BOOL migratedMode = NO;
    v = dict[@"activeMode"];
    if ([v isKindOfClass:NSString.class] &&
        [@[@"single", @"server", @"cluster"] containsObject:[v lowercaseString]]) {
        _activeMode = [v lowercaseString];
    } else {
        migratedMode = YES;
        if (hasClusterEngine && _smartClusterEnabled) {
            _activeMode = @"cluster";
        } else if (_pickAllSinglesInGroup || (hasServerEngine && _serverGroupEnabled)) {
            _activeMode = @"server";
            if (_pickAllSinglesInGroup) _serverPickMethod = @"batch";
        } else if (hasSingleEngine && _singleEnabled) {
            _activeMode = @"single";
        } else {
            _activeMode = @"single";
        }
    }
    // Build 93: make Server Batch the one-time default for existing installations too.
    // After the marker is persisted, an explicit user choice of MPICK is preserved.
    if (![dict[@"build93ServerBatchDefaultApplied"] boolValue]) {
        _serverPickMethod = @"batch";
        NSLog(@"[MIGRATION] Build 93: Server default changed to Batch.");
    } else {
        v = dict[@"serverPickMethod"];
        if ([v isKindOfClass:NSString.class]) {
            NSString *method = [v lowercaseString];
            _serverPickMethod = ([method isEqualToString:@"batch"] || [method isEqualToString:@"mpick"]) ? method : @"batch";
        } else {
            _serverPickMethod = @"batch";
        }
    }
    if (_pickAllSinglesInGroup && !dict[@"serverPickMethod"]) _serverPickMethod = @"batch";

    // Migrate each mode's old automatic toggle without coupling the new switches.
    v = dict[@"singleAutoPick"]; if (v) _singleAutoPick = [v boolValue]; else _singleAutoPick = _autoPick;
    v = dict[@"serverAutoPick"]; if (v) _serverAutoPick = [v boolValue]; else _serverAutoPick = _autoPick;
    v = dict[@"clusterAutoPick"]; if (v) _clusterAutoPick = [v boolValue]; else _clusterAutoPick = _smartClusterAutoPickSingles;

    // Build 130 safety migration: earlier builds defaulted Single and Server auto PICK
    // to ON even without an explicit user opt-in. Require the user to turn a mode on.
    // Existing selections are intentionally reset once; later user choices are preserved.
    if (build130AutoPickOptInMigrationNeeded) {
        _autoPick = NO;
        _singleAutoPick = NO;
        _serverAutoPick = NO;
        _clusterAutoPick = NO;
        _smartClusterAutoPickSingles = NO;
        NSLog(@"[MIGRATION] Build 130: automatic PICK defaults to OFF; explicitly enable a mode to opt in.");
    }

    // v6.6.12: independent filter profiles per mode.
    // Build 87 persisted three identical aliases plus commonFilter; clone that active filter
    // into all three profiles once so existing users retain their exact current behavior.
    NSDictionary *profiles = [dict[@"filterProfiles"] isKindOfClass:NSDictionary.class] ? dict[@"filterProfiles"] : nil;
    NSDictionary *singleLegacy = [profiles[@"single"] isKindOfClass:NSDictionary.class] ? profiles[@"single"] : nil;
    NSDictionary *serverLegacy = [profiles[@"serverGroup"] isKindOfClass:NSDictionary.class] ? profiles[@"serverGroup"] : profiles[@"server"];
    NSDictionary *clusterLegacy = [profiles[@"cluster"] isKindOfClass:NSDictionary.class] ? profiles[@"cluster"] : nil;
    NSDictionary *commonLegacy = [dict[@"commonFilter"] isKindOfClass:NSDictionary.class] ? dict[@"commonFilter"] : nil;
    NSDictionary *scalarLegacy = @{
        @"minPrice": @(dict[@"minPrice"] ? [dict[@"minPrice"] integerValue] : _minPrice),
        @"maxPrice": @(dict[@"maxPrice"] ? [dict[@"maxPrice"] integerValue] : _maxPrice),
        @"minDistance": @(dict[@"minDistance"] ? [dict[@"minDistance"] integerValue] : _minDistance),
        @"maxDistance": @(dict[@"maxDistance"] ? [dict[@"maxDistance"] integerValue] : _maxDistance),
        @"minCOD": @(dict[@"minCOD"] ? [dict[@"minCOD"] integerValue] : _minCOD),
        @"maxCOD": @(dict[@"maxCOD"] ? [dict[@"maxCOD"] integerValue] : _maxCOD),
        @"preferredCategories": [dict[@"preferredCategories"] isKindOfClass:NSArray.class] ? dict[@"preferredCategories"] : (_preferredCategories ?: @[@6]),
        @"preferredDistricts": [dict[@"preferredDistricts"] isKindOfClass:NSArray.class] ? dict[@"preferredDistricts"] : (_preferredDistricts ?: @[]),
        @"districtFilterMode": @(dict[@"districtFilterMode"] ? [dict[@"districtFilterMode"] integerValue] : _districtFilterMode)
    };
    BOOL haveDistinctLegacyProfiles = singleLegacy && serverLegacy && clusterLegacy &&
        (![singleLegacy isEqualToDictionary:serverLegacy] || ![singleLegacy isEqualToDictionary:clusterLegacy] || ![serverLegacy isEqualToDictionary:clusterLegacy]);
    NSMutableDictionary *independentProfiles = [NSMutableDictionary dictionary];
    if ([dict[@"filterProfilesVersion"] integerValue] >= 1 || haveDistinctLegacyProfiles) {
        independentProfiles[@"single"] = singleLegacy ?: commonLegacy ?: scalarLegacy;
        independentProfiles[@"serverGroup"] = serverLegacy ?: commonLegacy ?: scalarLegacy;
        independentProfiles[@"cluster"] = clusterLegacy ?: commonLegacy ?: scalarLegacy;
    } else {
        NSDictionary *base = commonLegacy ?: singleLegacy ?: serverLegacy ?: clusterLegacy ?: scalarLegacy;
        independentProfiles[@"single"] = [base copy];
        independentProfiles[@"serverGroup"] = [base copy];
        independentProfiles[@"cluster"] = [base copy];
        NSLog(@"[MIGRATION] v6.6.12: cloned the previous active/shared filter into Single, Server and Cluster. Each profile can now be edited independently.");
    }
    _filterProfiles = [independentProfiles copy];
    _commonFilter = [self filterProfileForMode:_activeMode];
    [self syncLegacyFilterFieldsFromCommonFilter];
    if (migratedMode) NSLog(@"[MIGRATION] v6.6.10 engines → activeMode='%@' (priority Cluster > Server > Single; SPLIT ALL maps Server + Batch when enabled).", _activeMode);

    APF_LOAD_INT(@"smartClusterMaxAngleDeg", smartClusterMaxAngleDeg);
    APF_LOAD_INT(@"smartClusterMaxRouteLateralMeters", smartClusterMaxRouteLateralMeters);
    APF_LOAD_INT(@"smartClusterMaxUTurnDeg", smartClusterMaxUTurnDeg);
    v = dict[@"smartClusterMaxDetourRatio"];
    if (v) _smartClusterMaxDetourRatio = [v doubleValue];
    else if (dict[@"smartClusterMaxDetourPercent"]) _smartClusterMaxDetourRatio = (double)_smartClusterMaxDetourPercent / 100.0;
    APF_LOAD_INT(@"smartClusterCandidateCap", smartClusterCandidateCap);
    APF_LOAD_INT(@"smartClusterBeamWidth", smartClusterBeamWidth);

    // Keep aliases synchronized for older UI and scripts, but only activeMode controls dispatch.
    _singleEnabled = [_activeMode isEqualToString:@"single"];
    _serverGroupEnabled = [_activeMode isEqualToString:@"server"];
    _smartClusterEnabled = [_activeMode isEqualToString:@"cluster"];
    _smartClusterAutoPickSingles = _clusterAutoPick;
    _pickAllSinglesInGroup = [_activeMode isEqualToString:@"server"] && [_serverPickMethod isEqualToString:@"batch"];

    if (_smartClusterMinOrders < 2) _smartClusterMinOrders = 2;
    if (_smartClusterMaxOrders < 2) _smartClusterMaxOrders = 5;
    if (_smartClusterMaxOrders > 50) _smartClusterMaxOrders = 50;
    if (_smartClusterMinOrders > _smartClusterMaxOrders) _smartClusterMinOrders = _smartClusterMaxOrders;
    if (_smartClusterMaxPickupGapMeters < 100) _smartClusterMaxPickupGapMeters = 3500;
    if (_smartClusterMaxPickupGapMeters > 50000) _smartClusterMaxPickupGapMeters = 50000;
    if (_smartClusterMaxDetourPercent < 100) _smartClusterMaxDetourPercent = 135;
    if (_smartClusterMaxDetourPercent > 300) _smartClusterMaxDetourPercent = 300;
    if (_smartClusterMaxAngleDeg < 1 || _smartClusterMaxAngleDeg > 180) _smartClusterMaxAngleDeg = 45;
    if (_smartClusterMaxRouteLateralMeters < 50 || _smartClusterMaxRouteLateralMeters > 20000) _smartClusterMaxRouteLateralMeters = 1000;
    if (_smartClusterMaxUTurnDeg < 1 || _smartClusterMaxUTurnDeg > 180) _smartClusterMaxUTurnDeg = 100;
    if (_smartClusterMaxDetourRatio < 1.01 || _smartClusterMaxDetourRatio > 4) _smartClusterMaxDetourRatio = 1.35;
    if (_smartClusterCandidateCap < 2 || _smartClusterCandidateCap > 100) _smartClusterCandidateCap = 24;
    if (_smartClusterBeamWidth < 2 || _smartClusterBeamWidth > 128) _smartClusterBeamWidth = 16;
    if (_smartClusterCostPerKm < 0) _smartClusterCostPerKm = 0;
    if (_smartClusterCostPerKm > 100000) _smartClusterCostPerKm = 100000;
    if (_refreshIntervalMs < 50) _refreshIntervalMs = 50;
    if (_refreshIntervalMs > 10000) _refreshIntervalMs = 10000;
    if (_requestMaxDistance < 100) _requestMaxDistance = 100;
    if (_requestMaxDistance > 50000) _requestMaxDistance = 50000;
    if (build130AutoPickOptInMigrationNeeded) [self save];
}

- (NSDictionary *)persistedDictionary {
    NSDictionary *f = [self filterProfileForMode:self.activeMode];
    NSDictionary *profiles = self.filterProfiles ?: @{};
    return @{
        @"enabled": @(_enabled), @"autoRefresh": @(_autoRefresh), @"autoPick": @(_autoPick),
        @"stopAfterPick": @(_stopAfterPick), @"keepScreenAwake": @(_keepScreenAwake), @"autoReconnect": @(_autoReconnect), @"filterProfiles": profiles, @"filterProfilesVersion": @1, @"commonFilter": f,
        @"systemNotify": @(_systemNotify), @"notifyOnMatch": @(_notifyOnMatch), @"notifyOnSuccess": @(_notifyOnSuccess),
        @"notifyOnAssignment": @(_notifyOnAssignment), @"soundOnMatch": @(_soundOnMatch), @"vibrateOnMatch": @(_vibrateOnMatch),
        @"verboseLog": @(_verboseLog), @"loggingEnabled": @(_loggingEnabled),
        @"activeMode": self.activeMode ?: @"single", @"singleAutoPick": @(_singleAutoPick),
        @"serverAutoPick": @(_serverAutoPick), @"clusterAutoPick": @(_clusterAutoPick),
        @"serverPickMethod": self.serverPickMethod ?: @"batch",
        @"build93ServerBatchDefaultApplied": @YES,
        @"build130AutoPickOptInMigrationApplied": @YES,
        @"pickAllSinglesInGroup": @(_pickAllSinglesInGroup),
        @"pickAllSinglesInGroupMinDistance": @(_pickAllSinglesInGroupMinDistance),
        @"refreshIntervalMs": @(_refreshIntervalMs), @"requestMaxDistance": @(_requestMaxDistance),
        @"minPrice": f[@"minPrice"] ?: @0, @"maxPrice": f[@"maxPrice"] ?: @0,
        @"minDistance": f[@"minDistance"] ?: @0, @"maxDistance": f[@"maxDistance"] ?: @50000,
        @"minCOD": f[@"minCOD"] ?: @0, @"maxCOD": f[@"maxCOD"] ?: @0,
        @"preferredCategories": f[@"preferredCategories"] ?: @[], @"preferredDistricts": f[@"preferredDistricts"] ?: @[],
        @"districtFilterMode": f[@"districtFilterMode"] ?: @0, @"blockedURL": _blockedURL ?: @"",
        @"blockedURLs": APFNormalizedBlockedURLs(_blockedURLs),
        @"jsonResponseModifier": APFNormalizedJSONResponseModifier(_jsonResponseModifier),
        @"requestHook": APFNormalizedRequestHook(_requestHook),
        @"orderDataUploadEnabled": @(_orderDataUploadEnabled),
        @"singleEnabled": @([_activeMode isEqualToString:@"single"]),
        @"serverGroupEnabled": @([_activeMode isEqualToString:@"server"]),
        @"smartClusterEnabled": @([_activeMode isEqualToString:@"cluster"]),
        @"smartClusterAutoPickSingles": @(_clusterAutoPick),
        @"smartClusterMinOrders": @(_smartClusterMinOrders), @"smartClusterMaxOrders": @(_smartClusterMaxOrders),
        @"smartClusterMaxPickupGapMeters": @(_smartClusterMaxPickupGapMeters),
        @"smartClusterMaxDetourPercent": @(llround(_smartClusterMaxDetourRatio * 100.0)),
        @"smartClusterCostPerKm": @(_smartClusterCostPerKm),
        @"smartClusterMaxAngleDeg": @(_smartClusterMaxAngleDeg),
        @"smartClusterMaxRouteLateralMeters": @(_smartClusterMaxRouteLateralMeters),
        @"smartClusterMaxUTurnDeg": @(_smartClusterMaxUTurnDeg),
        @"smartClusterMaxDetourRatio": @(_smartClusterMaxDetourRatio),
        @"smartClusterCandidateCap": @(_smartClusterCandidateCap), @"smartClusterBeamWidth": @(_smartClusterBeamWidth)
    };
}

- (void)save {
    // Keep the legacy fields and profile keys coherent without giving them dispatch authority.
    _singleEnabled = [_activeMode isEqualToString:@"single"];
    _serverGroupEnabled = [_activeMode isEqualToString:@"server"];
    _smartClusterEnabled = [_activeMode isEqualToString:@"cluster"];
    _smartClusterAutoPickSingles = _clusterAutoPick;
    _pickAllSinglesInGroup = _serverGroupEnabled && [_serverPickMethod isEqualToString:@"batch"];
    NSDictionary *fallback = [self defaultFilter];
    NSMutableDictionary *profiles = [NSMutableDictionary dictionaryWithDictionary:self.filterProfiles ?: @{}];
    if (![profiles[@"single"] isKindOfClass:NSDictionary.class]) profiles[@"single"] = [fallback copy];
    if (![profiles[@"serverGroup"] isKindOfClass:NSDictionary.class]) profiles[@"serverGroup"] = [fallback copy];
    if (![profiles[@"cluster"] isKindOfClass:NSDictionary.class]) profiles[@"cluster"] = [fallback copy];
    _filterProfiles = [profiles copy];
    _commonFilter = [self filterProfileForMode:_activeMode];
    [self syncLegacyFilterFieldsFromCommonFilter];
    BOOL tokenStoredInKeychain = APFWriteUploadTokenToKeychain(_orderDataUploadToken ?: @"");
    NSMutableDictionary *diskPreferences = [[self persistedDictionary] mutableCopy];
    // Compatibility fallback only if Keychain is unavailable: do not lose the existing upload setting.
    // Normal operation stores the token in Keychain and omits it from the plaintext plist.
    if (!tokenStoredInKeychain && _orderDataUploadToken.length) diskPreferences[@"orderDataUploadToken"] = _orderDataUploadToken;
    [diskPreferences writeToFile:[self filePath] atomically:YES];
    [[NSNotificationCenter defaultCenter] postNotificationName:APFPrefsDidChangeNotification object:nil];
}

- (void)reset { [self setDefaults]; [self save]; }

- (NSDictionary *)toDictionary {
    NSMutableDictionary *runtimePreferences = [[self persistedDictionary] mutableCopy];
    // The token is injected only into the in-memory Frida configuration payload.
    runtimePreferences[@"orderDataUploadToken"] = _orderDataUploadToken ?: @"";
    return runtimePreferences;
}

@end
