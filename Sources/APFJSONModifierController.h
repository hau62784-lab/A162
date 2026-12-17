#import <UIKit/UIKit.h>

// Build 159: JSON Response Modifier — full response replacement.
// The user enters an exact URL; the agent reports the first original response as a sample, the whole
// body can be edited, and the edited text then replaces EVERY response of that exact URL before the
// app reads it. HTTP status and headers are unchanged. Configuration is saved through APFPrefs
// (jsonResponseModifier) and reaches an attached agent by the existing prefs notification.
@interface APFJSONModifierController : UITableViewController
@end
