#import <UIKit/UIKit.h>

// Build 159: Request Hook (repeater).
// The user enters an exact URL; when the app sends a request to it the agent reports a sample.
// The whole body (and headers) can be edited, sent again through the same RCTNetworking path the
// order-list refresh uses, and the response is shown directly. Works for any URL the app requests.
@interface APFRequestHookController : UITableViewController
@end
