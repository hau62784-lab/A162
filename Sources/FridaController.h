#import <Foundation/Foundation.h>

FOUNDATION_EXPORT NSString *const APFFoodyStartupDidFinishNotification;

typedef void (^FridaLogBlock)(NSArray<NSString *> *lines);
typedef void (^FridaNotifyBlock)(NSString *type, NSDictionary *payload);
typedef void (^FridaDetachBlock)(NSString *reason);

@interface FridaController : NSObject
+ (instancetype)shared;

@property (nonatomic, copy) FridaLogBlock logHandler;
@property (nonatomic, copy) FridaNotifyBlock notifyHandler;
@property (nonatomic, copy) FridaDetachBlock detachHandler;

// Build 151: one cold-launch process cleanup gate, before Spawn/Attach.
- (void)prepareFoodyAtColdLaunch;
- (BOOL)isStartupReady;
- (BOOL)isStartupPreparing;
- (NSString *)startupStatusMessage;

// JS source control
- (NSString *)jsSource;

- (BOOL)spawnAndAttach:(NSError **)error;
- (void)detach;
- (BOOL)isAttached;
- (BOOL)isFoodyRunning;
- (void)handleMessage:(NSString *)json;
- (void)handleDetach:(NSString *)reason;
- (void)handleDetach:(NSString *)reason sessionId:(uintptr_t)sid;   // bỏ qua nếu là session cũ

- (void)updatePrefs:(NSDictionary *)prefs;
- (void)refreshNow;
- (void)manualPickSingleBatchIDs:(NSArray<NSNumber *> *)orderIDs;
- (void)manualPickWebSocketBatchIDs:(NSArray<NSNumber *> *)orderIDs;
- (void)manualPickOrderIDs:(NSArray<NSNumber *> *)orderIDs mode:(NSString *)mode;
- (void)manualPickClusterUnitIDs:(NSArray<NSNumber *> *)orderIDs unitMode:(NSString *)unitMode;
- (void)reconcileUnknownOrderIDs:(NSArray<NSNumber *> *)orderIDs
                  reservationKey:(NSString *)reservationKey
                      resolution:(NSString *)resolution
                       requestId:(NSString *)requestId
                         batchId:(NSString *)batchId;
- (void)start;
- (void)stop;
- (void)resolveAssignment:(NSString *)assignmentId action:(NSString *)action orderIDs:(NSArray<NSNumber *> *)orderIDs;
- (void)repickAssignment:(NSDictionary *)assignment;
- (void)previewModeLivePickTest:(NSString *)mode orderIDs:(NSArray<NSNumber *> *)ids method:(NSString *)method preGroupCode:(NSString *)preGroupCode;
- (void)confirmModeLivePickTest:(NSString *)mode token:(NSString *)token;
@end
