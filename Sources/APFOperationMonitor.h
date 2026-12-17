#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXPORT NSString * const APFOperationMonitorDidChangeNotification;

@interface APFOperationMonitor : NSObject
+ (instancetype)shared;
- (void)recordBatchSummary:(NSDictionary *)summary;
- (void)recordPickResponseLatency:(NSDictionary *)sample;
- (NSArray<NSDictionary *> *)pickLatencyHistory;
- (void)recordUploadStatus:(NSDictionary *)status;
- (void)resolveUnknownOrderIDs:(NSArray<NSNumber *> *)orderIDs requestId:(NSString *)requestId batchId:(NSString *)batchId resolution:(NSString *)resolution;
- (void)recordLatePickResolutionForRequestId:(NSString *)requestId batchId:(NSString *)batchId orderIDs:(NSArray<NSNumber *> *)orderIDs status:(NSString *)status responseDurationMs:(NSNumber *)duration;
- (NSArray<NSDictionary *> *)batchHistory;
- (NSArray<NSDictionary *> *)uploadHistory;
- (NSDictionary<NSString *, NSNumber *> *)metrics;
- (NSArray<NSDictionary *> *)markBatchesInterruptedOnLaunch;
/// Hides a Batch card from monitoring without cancelling requests or releasing reservations.
- (BOOL)dismissBatchFromMonitorWithId:(NSString *)batchId;
- (BOOL)isBatchDismissedFromMonitorWithId:(NSString *)batchId;
- (void)restoreAllDismissedBatchesFromMonitor;
/// Clears completed monitor history while preserving active, interrupted, or UNKNOWN work.
- (NSDictionary<NSString *, NSNumber *> *)clearCompletedHistory;
/// Clears every visible monitor row, including pending/UNKNOWN Batch snapshots, without cancelling requests or releasing reservations.
- (NSDictionary<NSString *, NSNumber *> *)clearAllMonitorHistory;
@end

NS_ASSUME_NONNULL_END
