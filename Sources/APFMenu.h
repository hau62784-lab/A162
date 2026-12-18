#import <UIKit/UIKit.h>

@interface APFMenu : NSObject
/// Clear ID-related caches at cold launch or normal termination (not backgrounding).
+ (void)resetSessionPickState;
+ (void)presentMenu;
+ (void)filterMenu;
+ (void)detailMenu;
+ (void)notifyMenu;
+ (void)filterProfileMenu:(NSString *)profileKey title:(NSString *)title;
+ (void)notifyMatchDetail:(NSDictionary *)order;
+ (void)notifyMatchDetail:(NSDictionary *)order mode:(NSString *)mode mechanism:(NSString *)mechanism;
+ (void)notifySuccessDetail:(NSString *)orderInfo price:(NSInteger)price;
+ (void)notifyPickFailed:(NSString *)reason;
+ (void)notifyPickUnknown:(NSDictionary *)result;
+ (NSUInteger)unknownPickCount;
+ (NSUInteger)unresolvedUnknownPickCount;
/// Returns pending durable operator decisions for replay after the Foody Agent restores its ledger.
+ (NSArray<NSDictionary *> *)unknownPickResolutionReplayRecords;
/// Removes only request-scoped replay decisions acknowledged by the Foody Agent.
+ (void)completeUnknownPickResolutionReplayForRequestIds:(NSArray<NSString *> *)requestIds;
+ (NSArray<NSDictionary *> *)unknownPickHistory;
/// Removes an UNKNOWN reconciliation row from the monitor only; request and reservation safety stores remain intact.
+ (void)dismissUnknownPickRecordFromMonitor:(NSDictionary *)record;
/// Hides a Batch and its UNKNOWN rows from the monitor without cancelling requests or releasing reservations.
+ (void)dismissUnknownPickRecordsForBatchId:(NSString *)batchId;
+ (void)restoreAllDismissedUnknownRecordsFromMonitor;
/// Hides all UNKNOWN monitor rows while preserving the reconciliation ledger and request safety stores.
+ (NSUInteger)dismissAllUnknownRecordsFromMonitor;
/// Physically deletes completed/unsent UNKNOWN history; retains unresolved handoff requests.
+ (NSDictionary<NSString *,NSNumber *> *)clearFinishedUnknownMonitorHistory;
+ (void)recoverUnknownRecordsFromInterruptedBatches;
+ (void)resolveUnknownPickRecordsForRequestId:(NSString *)requestId orderIDs:(NSArray<NSNumber *> *)orderIDs status:(NSString *)status batchId:(NSString *)batchId responseDurationMs:(NSNumber *)duration;
+ (void)showUnknownPickReconciliation;
+ (void)showPickResult:(NSDictionary *)result success:(BOOL)success;
+ (void)saveSkippedAssignment:(NSDictionary *)assignment;
+ (NSUInteger)clearSkippedAssignmentHistory;
+ (void)updateAssignmentHistory:(NSString *)assignmentId status:(NSString *)status detail:(NSString *)detail;
+ (void)showSkippedAssignmentHistoryWithPickHandler:(void (^)(NSDictionary *assignment))handler;
+ (void)showBatchPickSummary:(NSDictionary *)summary;
+ (void)showWebSocketPickRejected:(NSInteger)orderCount reason:(NSString *)reason;
+ (NSString *)webSocketPickSummaryText:(NSDictionary *)summary detailed:(BOOL)detailed;
+ (void)requestNotificationPermission;
+ (void)showSystemNotification:(NSString *)title body:(NSString *)body id:(NSString *)ident;
+ (void)showInAppNotificationWithTitle:(NSString *)title body:(NSString *)body detailBody:(NSString *)detailBody;
+ (void)showNotificationDetailWithTitle:(NSString *)title body:(NSString *)body;
+ (void)resumeInAppNotifications;
+ (void)showModePickTestValidationError:(NSString *)reason;
+ (void)showModeLivePickTestConfirmation:(NSDictionary *)preview decisionHandler:(void (^)(BOOL confirmed, NSString *mode, NSString *token))handler;
+ (void)showAssignmentPrompt:(NSDictionary *)assignment decisionHandler:(void (^)(NSString *action, NSString *assignmentId, NSArray<NSNumber *> *orderIDs))handler;
+ (void)setWebSocketAutoSendEnabled:(BOOL)enabled;
+ (BOOL)webSocketAutoSendEnabled;
+ (void)setWebSocketOrderSender:(BOOL (^)(NSArray<NSNumber *> *orderIDs))sender;
+ (BOOL)sendOrderIDsOverWebSocket:(NSArray<NSNumber *> *)orderIDs;
@end
