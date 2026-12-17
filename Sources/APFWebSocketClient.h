#import <Foundation/Foundation.h>

FOUNDATION_EXPORT NSString *const APFWebSocketDefaultURLString;

typedef void (^APFWebSocketStatusBlock)(NSString *status, BOOL connected, NSString *detail);
typedef void (^APFWebSocketMessageBlock)(NSString *text);
typedef void (^APFWebSocketIDsBlock)(NSArray<NSNumber *> *orderIDs);

/// Native client for the AutoPick PICK relay (wss://<service>.onrender.com/ws).
/// Connects automatically, reconnects with backoff, sends/receives order ID batches,
/// and reports parsed positive Delivery IDs through idsHandler.
@interface APFWebSocketClient : NSObject

@property (nonatomic, copy) NSString *urlString;
@property (nonatomic, copy, readonly) NSString *statusText;
@property (nonatomic, assign, readonly, getter=isConnected) BOOL connected;

@property (nonatomic, copy) APFWebSocketStatusBlock statusHandler;
@property (nonatomic, copy) APFWebSocketMessageBlock messageHandler;
@property (nonatomic, copy) APFWebSocketIDsBlock idsHandler;

- (void)connect;
- (void)disconnect;
- (void)ensureConnected;

- (BOOL)sendText:(NSString *)text;
- (BOOL)sendOrderIDs:(NSArray<NSNumber *> *)orderIDs;

/// Accepts JSON ({orderIds:[...]}, {orderId:...}, {id:...}, arrays, numbers) or plain text
/// ("123, 456"), validates positive safe integers and removes duplicates preserving order.
+ (NSArray<NSNumber *> *)parseOrderIDsFromText:(NSString *)text;
+ (NSString *)payloadForOrderIDs:(NSArray<NSNumber *> *)orderIDs;

@end
