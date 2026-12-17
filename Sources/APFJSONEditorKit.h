#import <UIKit/UIKit.h>

// Build 159: shared building blocks for the Request Hook and JSON Response Modifier screens.
//  - APFAgentToolBridge : events from the Frida agent (samples, responses) and commands to it.
//  - APFJSONTool        : JSON validation, order-preserving format/minify, highlighting, header text helpers.
//  - APFJSONEditorView  : monospaced editor with toolbar, symbol keys, validation status and colouring.
//  - APFRecentURLPicker : pick an exact URL the app recently requested / received.
//  - APFToolEditorBaseController : common chrome (URL card, status line, tabs, bottom buttons).

FOUNDATION_EXPORT NSString *const APFAgentToolEventNotification;

@interface APFAgentToolBridge : NSObject
+ (BOOL)isToolEventType:(NSString *)type;
+ (void)postEventType:(NSString *)type payload:(NSDictionary *)payload;
+ (BOOL)isAttached;
+ (BOOL)sendCommand:(NSDictionary *)command;
@end

@interface APFJSONTool : NSObject
+ (BOOL)looksLikeJSON:(NSString *)text;
+ (NSString *)validationError:(NSString *)text;                  // nil when the text is valid JSON
+ (NSString *)reformat:(NSString *)text pretty:(BOOL)pretty;      // nil when invalid; keeps key order and number text
+ (void)applyHighlight:(NSMutableAttributedString *)storage font:(UIFont *)font;
+ (NSString *)sizeText:(NSUInteger)bytes;
+ (NSString *)headersText:(NSDictionary *)headers;
+ (NSDictionary *)headersFromText:(NSString *)text;
+ (BOOL)isPickURL:(NSString *)url;
+ (BOOL)isValidHTTPURL:(NSString *)url;
+ (NSString *)clockText:(NSDate *)date;
@end

@interface APFJSONEditorView : UIView
@property (nonatomic, assign) BOOL editable;
@property (nonatomic, assign) BOOL jsonAware;                    // YES: validate, format and colour JSON
@property (nonatomic, assign) BOOL showsExpandButton;            // default YES: "Toàn màn" opens the same text full screen
@property (nonatomic, copy) NSString *expandTitle;               // title of the full-screen page
@property (nonatomic, copy) NSString *text;
@property (nonatomic, copy) NSString *emptyHint;
@property (nonatomic, copy) void (^onChange)(NSString *text);
@property (nonatomic, copy) void (^onRestore)(void);             // shows the "Khôi phục" button when set
@property (nonatomic, readonly) UITextView *textView;
- (void)setText:(NSString *)text formatJSON:(BOOL)format;
- (void)refreshNow;
@end

typedef void (^APFRecentURLSelectBlock)(NSString *url);

@interface APFRecentURLPicker : UITableViewController
- (instancetype)initWithKind:(NSString *)kind onSelect:(APFRecentURLSelectBlock)onSelect;
@end

@interface APFToolEditorBaseController : UIViewController
@property (nonatomic, copy) NSString *url;                       // setting it also refreshes the URL card
@property (nonatomic, readonly) UIView *contentView;
@property (nonatomic, readonly) UISegmentedControl *segments;
// Subclass points.
- (NSArray<NSString *> *)panelTitles;
- (NSArray<UIView *> *)buildPanels;
- (void)toolEditorDidLoad;
// Helpers.
- (void)showPanel:(NSInteger)index;
- (void)setStatus:(NSString *)text color:(UIColor *)color busy:(BOOL)busy;
- (UIButton *)addBottomButton:(NSString *)title primary:(BOOL)primary action:(SEL)action;
- (void)showAlert:(NSString *)title message:(NSString *)message;
- (void)confirmTitle:(NSString *)title message:(NSString *)message actionTitle:(NSString *)actionTitle
         destructive:(BOOL)destructive handler:(void (^)(void))handler;
@end
