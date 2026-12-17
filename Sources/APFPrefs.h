#import <Foundation/Foundation.h>

FOUNDATION_EXPORT NSNotificationName const APFPrefsDidChangeNotification;

@interface APFPrefs : NSObject
+ (instancetype)shared;

@property (nonatomic, assign) BOOL enabled;
@property (nonatomic, assign) BOOL autoRefresh;
@property (nonatomic, assign) BOOL autoPick;
@property (nonatomic, assign) BOOL stopAfterPick;
@property (nonatomic, assign) BOOL keepScreenAwake;
@property (nonatomic, assign) BOOL autoReconnect;
@property (nonatomic, strong) NSDictionary *filterProfiles;
@property (nonatomic, strong) NSDictionary *commonFilter;
@property (nonatomic, copy) NSString *activeMode; // single | server | cluster
@property (nonatomic, assign) BOOL singleAutoPick;
@property (nonatomic, assign) BOOL serverAutoPick;
@property (nonatomic, assign) BOOL clusterAutoPick;
@property (nonatomic, copy) NSString *serverPickMethod; // batch (default) | mpick
@property (nonatomic, assign) BOOL systemNotify;
@property (nonatomic, assign) BOOL notifyOnMatch;
@property (nonatomic, assign) BOOL notifyOnSuccess;
@property (nonatomic, assign) BOOL notifyOnAssignment;
@property (nonatomic, assign) BOOL soundOnMatch;
@property (nonatomic, assign) BOOL vibrateOnMatch;
@property (nonatomic, assign) BOOL verboseLog;
@property (nonatomic, assign) BOOL loggingEnabled;
@property (nonatomic, assign) BOOL pickAllSinglesInGroup;
@property (nonatomic, assign) NSInteger pickAllSinglesInGroupMinDistance;
@property (nonatomic, assign) NSInteger refreshIntervalMs;
@property (nonatomic, assign) NSInteger requestMaxDistance;
@property (nonatomic, assign) NSInteger minPrice;
@property (nonatomic, assign) NSInteger maxPrice;
@property (nonatomic, assign) NSInteger minDistance;
@property (nonatomic, assign) NSInteger maxDistance;
@property (nonatomic, assign) NSInteger minCOD;
@property (nonatomic, assign) NSInteger maxCOD;
@property (nonatomic, strong) NSArray *preferredCategories;
@property (nonatomic, strong) NSArray *preferredDistricts;
@property (nonatomic, assign) NSInteger districtFilterMode;
@property (nonatomic, copy) NSString *blockedURL; // Legacy single exact URL; kept in sync with the first entry of blockedURLs.
@property (nonatomic, copy) NSArray *blockedURLs;
@property (nonatomic, strong) NSDictionary *jsonResponseModifier;
// Build 159: { urls: [ exact URL strings the agent watches for a sample request ] }.
@property (nonatomic, strong) NSDictionary *requestHook;
@property (nonatomic, assign) BOOL orderDataUploadEnabled;
@property (nonatomic, copy) NSString *orderDataUploadToken;
@property (nonatomic, assign) BOOL singleEnabled;
@property (nonatomic, assign) BOOL serverGroupEnabled;
@property (nonatomic, assign) BOOL smartClusterEnabled;
@property (nonatomic, assign) NSInteger smartClusterMinOrders;
@property (nonatomic, assign) NSInteger smartClusterMaxOrders;
@property (nonatomic, assign) BOOL smartClusterAutoPickSingles;
@property (nonatomic, assign) NSInteger smartClusterMaxPickupGapMeters;
@property (nonatomic, assign) NSInteger smartClusterMaxDetourPercent;
@property (nonatomic, assign) NSInteger smartClusterCostPerKm;
@property (nonatomic, assign) NSInteger smartClusterMaxAngleDeg;
@property (nonatomic, assign) NSInteger smartClusterMaxRouteLateralMeters;
@property (nonatomic, assign) NSInteger smartClusterMaxUTurnDeg;
@property (nonatomic, assign) double smartClusterMaxDetourRatio;
@property (nonatomic, assign) NSInteger smartClusterCandidateCap;
@property (nonatomic, assign) NSInteger smartClusterBeamWidth;

- (void)load;
- (void)save;
- (void)reset;
- (NSDictionary *)toDictionary;
- (NSDictionary *)filterProfileForMode:(NSString *)mode;
- (void)setFilterProfile:(NSDictionary *)profile forMode:(NSString *)mode;
@end
