#import "APFJSONEditorKit.h"
#import "FridaController.h"

NSString *const APFAgentToolEventNotification = @"APFAgentToolEventNotification";

// The Frida script bridge is private to FridaController; this declaration only makes the existing method visible.
@interface FridaController (APFToolBridge)
- (void)postToScript:(NSString *)json;
@end

#pragma mark - Small helpers

static UIColor *APFDynamicColor(UIColor *light, UIColor *dark) {
    return [UIColor colorWithDynamicProvider:^UIColor *(UITraitCollection *traits) {
        return traits.userInterfaceStyle == UIUserInterfaceStyleDark ? dark : light;
    }];
}

static UIColor *APFRGB(CGFloat r, CGFloat g, CGFloat b) {
    return [UIColor colorWithRed:r / 255.0 green:g / 255.0 blue:b / 255.0 alpha:1.0];
}

static BOOL APFIsJSONSpace(unichar c) {
    return c == ' ' || c == '\t' || c == '\n' || c == '\r';
}

typedef struct {
    unichar *buf;
    NSUInteger len;
    NSUInteger cap;
} APFCharBuf;

static void APFCharBufPush(APFCharBuf *b, unichar c) {
    if (b->len == b->cap) {
        NSUInteger newCap = b->cap ? b->cap * 2 : 4096;
        unichar *grown = (unichar *)realloc(b->buf, newCap * sizeof(unichar));
        if (!grown) return;
        b->buf = grown;
        b->cap = newCap;
    }
    b->buf[b->len++] = c;
}

static void APFCharBufNewline(APFCharBuf *b, NSInteger depth) {
    APFCharBufPush(b, '\n');
    for (NSInteger i = 0; i < depth * 2; i++) APFCharBufPush(b, ' ');
}

static NSUInteger APFCountLines(NSString *text) {
    if (!text.length) return 0;
    NSUInteger lines = 1;
    NSUInteger n = text.length;
    for (NSUInteger i = 0; i < n; i++) if ([text characterAtIndex:i] == '\n') lines++;
    return lines;
}

#pragma mark - Agent bridge

@implementation APFAgentToolBridge

+ (BOOL)isToolEventType:(NSString *)type {
    if (![type isKindOfClass:NSString.class]) return NO;
    static NSSet<NSString *> *types = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        types = [NSSet setWithArray:@[@"hook_request_sample", @"hook_response", @"hook_send_rejected",
                                      @"json_response_sample", @"tool_recent_urls"]];
    });
    return [types containsObject:type];
}

+ (void)postEventType:(NSString *)type payload:(NSDictionary *)payload {
    NSDictionary *info = @{ @"type": type ?: @"", @"payload": [payload isKindOfClass:NSDictionary.class] ? payload : @{} };
    [[NSNotificationCenter defaultCenter] postNotificationName:APFAgentToolEventNotification object:nil userInfo:info];
}

+ (BOOL)isAttached {
    return [[FridaController shared] isAttached];
}

+ (BOOL)sendCommand:(NSDictionary *)command {
    if (![command isKindOfClass:NSDictionary.class] || ![self isAttached]) return NO;
    NSString *json = nil;
    @try {
        NSData *data = [NSJSONSerialization dataWithJSONObject:command options:0 error:nil];
        json = data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
    } @catch (NSException *exception) {
        json = nil;
    }
    if (!json.length) return NO;
    [[FridaController shared] postToScript:json];
    return YES;
}

@end

#pragma mark - JSON tools

@implementation APFJSONTool

+ (BOOL)looksLikeJSON:(NSString *)text {
    if (![text isKindOfClass:NSString.class]) return NO;
    NSUInteger n = text.length;
    for (NSUInteger i = 0; i < n; i++) {
        unichar c = [text characterAtIndex:i];
        if (APFIsJSONSpace(c) || c == 0xFEFF) continue;
        return c == '{' || c == '[';
    }
    return NO;
}

+ (NSString *)validationError:(NSString *)text {
    NSData *data = [text isKindOfClass:NSString.class] ? [text dataUsingEncoding:NSUTF8StringEncoding] : nil;
    if (!data) return @"văn bản không mã hóa được UTF-8";
    NSError *error = nil;
    id object = nil;
    @try {
        object = [NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingFragmentsAllowed error:&error];
    } @catch (NSException *exception) {
        return @"cú pháp không hợp lệ";
    }
    if (object) return nil;
    NSString *detail = error.userInfo[@"NSDebugDescription"];
    if (![detail isKindOfClass:NSString.class] || !detail.length) detail = @"cú pháp không hợp lệ";
    return detail;
}

// Order-preserving re-layout. Strings, numbers and literals are copied exactly as typed, so large
// integers and decimals never change; only whitespace outside strings is added or removed.
+ (NSString *)reformat:(NSString *)text pretty:(BOOL)pretty {
    if (![text isKindOfClass:NSString.class] || [self validationError:text] != nil) return nil;
    NSUInteger n = text.length;
    unichar *input = (unichar *)malloc((n + 1) * sizeof(unichar));
    if (!input) return nil;
    [text getCharacters:input range:NSMakeRange(0, n)];
    APFCharBuf out = { NULL, 0, 0 };
    NSInteger depth = 0;
    BOOL inString = NO, escaped = NO;
    for (NSUInteger i = 0; i < n; i++) {
        unichar c = input[i];
        if (inString) {
            APFCharBufPush(&out, c);
            if (escaped) escaped = NO;
            else if (c == '\\') escaped = YES;
            else if (c == '"') inString = NO;
            continue;
        }
        if (APFIsJSONSpace(c) || c == 0xFEFF) continue;
        if (c == '"') { inString = YES; APFCharBufPush(&out, c); continue; }
        if (c == '{' || c == '[') {
            unichar closing = (c == '{') ? '}' : ']';
            NSUInteger j = i + 1;
            while (j < n && APFIsJSONSpace(input[j])) j++;
            APFCharBufPush(&out, c);
            if (j < n && input[j] == closing) {
                APFCharBufPush(&out, closing);
                i = j;
            } else {
                depth++;
                if (pretty) APFCharBufNewline(&out, depth);
            }
            continue;
        }
        if (c == '}' || c == ']') {
            depth--;
            if (depth < 0) depth = 0;
            if (pretty) APFCharBufNewline(&out, depth);
            APFCharBufPush(&out, c);
            continue;
        }
        if (c == ',') {
            APFCharBufPush(&out, c);
            if (pretty) APFCharBufNewline(&out, depth);
            continue;
        }
        if (c == ':') {
            APFCharBufPush(&out, c);
            if (pretty) APFCharBufPush(&out, ' ');
            continue;
        }
        APFCharBufPush(&out, c);
    }
    NSString *result = out.buf ? [[NSString alloc] initWithCharacters:out.buf length:out.len] : @"";
    free(out.buf);
    free(input);
    return result;
}

+ (void)applyHighlight:(NSMutableAttributedString *)storage font:(UIFont *)font {
    NSString *text = storage.string;
    NSUInteger n = text.length;
    if (n == 0 || !font) return;
    unichar *input = (unichar *)malloc(n * sizeof(unichar));
    if (!input) return;
    [text getCharacters:input range:NSMakeRange(0, n)];
    UIColor *keyColor = APFDynamicColor(APFRGB(28, 87, 199), APFRGB(127, 178, 255));
    UIColor *stringColor = APFDynamicColor(APFRGB(26, 127, 55), APFRGB(126, 231, 135));
    UIColor *numberColor = APFDynamicColor(APFRGB(179, 89, 0), APFRGB(255, 184, 108));
    UIColor *literalColor = APFDynamicColor(APFRGB(166, 46, 163), APFRGB(210, 168, 255));
    UIColor *punctuationColor = UIColor.secondaryLabelColor;
    [storage beginEditing];
    [storage setAttributes:@{ NSFontAttributeName: font, NSForegroundColorAttributeName: UIColor.labelColor }
                     range:NSMakeRange(0, n)];
    for (NSUInteger i = 0; i < n; i++) {
        unichar c = input[i];
        if (c == '"') {
            NSUInteger j = i + 1;
            BOOL esc = NO;
            while (j < n) {
                unichar d = input[j];
                if (esc) esc = NO;
                else if (d == '\\') esc = YES;
                else if (d == '"') break;
                j++;
            }
            NSUInteger end = (j < n) ? j + 1 : n;
            NSUInteger k = end;
            while (k < n && APFIsJSONSpace(input[k])) k++;
            BOOL isKey = (k < n && input[k] == ':');
            [storage addAttribute:NSForegroundColorAttributeName value:(isKey ? keyColor : stringColor)
                            range:NSMakeRange(i, end - i)];
            i = end - 1;
        } else if (c == '-' || (c >= '0' && c <= '9')) {
            NSUInteger j = i + 1;
            while (j < n) {
                unichar d = input[j];
                if ((d >= '0' && d <= '9') || d == '.' || d == 'e' || d == 'E' || d == '+' || d == '-') j++;
                else break;
            }
            [storage addAttribute:NSForegroundColorAttributeName value:numberColor range:NSMakeRange(i, j - i)];
            i = j - 1;
        } else if (c == 't' || c == 'f' || c == 'n') {
            NSUInteger length = (c == 'f') ? 5 : 4;
            if (i + length <= n) {
                NSString *word = [text substringWithRange:NSMakeRange(i, length)];
                if ([word isEqualToString:@"true"] || [word isEqualToString:@"false"] || [word isEqualToString:@"null"]) {
                    [storage addAttribute:NSForegroundColorAttributeName value:literalColor range:NSMakeRange(i, length)];
                    i += length - 1;
                }
            }
        } else if (c == '{' || c == '}' || c == '[' || c == ']' || c == ',' || c == ':') {
            [storage addAttribute:NSForegroundColorAttributeName value:punctuationColor range:NSMakeRange(i, 1)];
        }
    }
    [storage endEditing];
    free(input);
}

+ (NSString *)sizeText:(NSUInteger)bytes {
    return [NSByteCountFormatter stringFromByteCount:(long long)bytes countStyle:NSByteCountFormatterCountStyleFile];
}

+ (NSString *)headersText:(NSDictionary *)headers {
    if (![headers isKindOfClass:NSDictionary.class]) return @"";
    NSArray *keys = [headers.allKeys sortedArrayUsingComparator:^NSComparisonResult(id a, id b) {
        return [[a description] caseInsensitiveCompare:[b description]];
    }];
    NSMutableArray<NSString *> *lines = [NSMutableArray array];
    for (id key in keys) [lines addObject:[NSString stringWithFormat:@"%@: %@", key, headers[key]]];
    return [lines componentsJoinedByString:@"\n"];
}

+ (NSDictionary *)headersFromText:(NSString *)text {
    NSMutableDictionary<NSString *, NSString *> *out = [NSMutableDictionary dictionary];
    if (![text isKindOfClass:NSString.class]) return out;
    NSCharacterSet *trimSet = NSCharacterSet.whitespaceAndNewlineCharacterSet;
    for (NSString *raw in [text componentsSeparatedByCharactersInSet:NSCharacterSet.newlineCharacterSet]) {
        NSRange colon = [raw rangeOfString:@":"];
        if (colon.location == NSNotFound || colon.location == 0) continue;
        NSString *name = [[raw substringToIndex:colon.location] stringByTrimmingCharactersInSet:trimSet];
        NSString *value = [[raw substringFromIndex:colon.location + 1] stringByTrimmingCharactersInSet:trimSet];
        if (name.length) out[name] = value ?: @"";
    }
    return out;
}

+ (BOOL)isPickURL:(NSString *)url {
    if (![url isKindOfClass:NSString.class]) return NO;
    return [url containsString:@"free-pick/pick"] || [url containsString:@"free-pick/mpick"];
}

+ (BOOL)isValidHTTPURL:(NSString *)url {
    if (![url isKindOfClass:NSString.class] || url.length == 0) return NO;
    NSURLComponents *parts = [NSURLComponents componentsWithString:url];
    NSString *scheme = parts.scheme.lowercaseString;
    return parts != nil && ([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"]) && parts.host.length > 0;
}

+ (NSString *)clockText:(NSDate *)date {
    static NSDateFormatter *formatter = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        formatter = [[NSDateFormatter alloc] init];
        formatter.dateFormat = @"HH:mm:ss";
    });
    return [formatter stringFromDate:date ?: [NSDate date]];
}

@end

#pragma mark - Editor view

// Build 160: full-screen page for an APFJSONEditorView. It edits a copy of the text and pushes every change to the
// source editor's onChange immediately (so nothing is lost if the app is closed); the source view is refreshed on "Xong".
@interface APFFullScreenEditorController : UIViewController
- (instancetype)initWithSource:(APFJSONEditorView *)source title:(NSString *)title;
@end

@interface APFJSONEditorView () <UITextViewDelegate>
@end

@implementation APFJSONEditorView {
    UITextView *_textView;
    UILabel *_statusLabel;
    UILabel *_placeholder;
    UIButton *_formatButton;
    UIButton *_minifyButton;
    UIButton *_pasteButton;
    UIButton *_restoreButton;
    UIButton *_expandButton;
    CGFloat _fontSize;
    NSUInteger _refreshToken;
    NSUInteger _flashToken;
}

@synthesize textView = _textView;
@synthesize editable = _editable;
@synthesize jsonAware = _jsonAware;
@synthesize onRestore = _onRestore;
@synthesize showsExpandButton = _showsExpandButton;
@synthesize expandTitle = _expandTitle;

- (instancetype)initWithFrame:(CGRect)frame {
    self = [super initWithFrame:frame];
    if (!self) return nil;
    _editable = YES;
    _jsonAware = YES;
    _showsExpandButton = YES;
    id saved = [[NSUserDefaults standardUserDefaults] objectForKey:@"APFJSONEditorFontSize"];
    _fontSize = [saved isKindOfClass:NSNumber.class] ? MIN(22.0, MAX(10.0, [saved doubleValue])) : 13.0;
    [self buildViews];
    [self updateToolbar];
    return self;
}

- (UIFont *)editorFont {
    return [UIFont monospacedSystemFontOfSize:_fontSize weight:UIFontWeightRegular];
}

- (UIButton *)toolButton:(NSString *)title action:(SEL)action {
    UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
    [button setTitle:title forState:UIControlStateNormal];
    button.titleLabel.font = [UIFont systemFontOfSize:13 weight:UIFontWeightSemibold];
    button.contentEdgeInsets = UIEdgeInsetsMake(6, 11, 6, 11);
    button.backgroundColor = UIColor.tertiarySystemFillColor;
    button.layer.cornerRadius = 9;
    [button addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
    return button;
}

- (void)buildViews {
    UIScrollView *toolScroll = [[UIScrollView alloc] init];
    toolScroll.translatesAutoresizingMaskIntoConstraints = NO;
    toolScroll.showsHorizontalScrollIndicator = NO;
    toolScroll.alwaysBounceHorizontal = YES;
    UIStackView *toolStack = [[UIStackView alloc] init];
    toolStack.translatesAutoresizingMaskIntoConstraints = NO;
    toolStack.axis = UILayoutConstraintAxisHorizontal;
    toolStack.spacing = 8;
    toolStack.alignment = UIStackViewAlignmentFill;
    [toolScroll addSubview:toolStack];
    [NSLayoutConstraint activateConstraints:@[
        [toolStack.leadingAnchor constraintEqualToAnchor:toolScroll.contentLayoutGuide.leadingAnchor],
        [toolStack.trailingAnchor constraintEqualToAnchor:toolScroll.contentLayoutGuide.trailingAnchor],
        [toolStack.topAnchor constraintEqualToAnchor:toolScroll.contentLayoutGuide.topAnchor],
        [toolStack.bottomAnchor constraintEqualToAnchor:toolScroll.contentLayoutGuide.bottomAnchor],
        [toolStack.heightAnchor constraintEqualToAnchor:toolScroll.frameLayoutGuide.heightAnchor]
    ]];
    _expandButton = [self toolButton:@"Toàn màn" action:@selector(expandTapped)];
    UIImage *expandIcon = [UIImage systemImageNamed:@"arrow.up.left.and.arrow.down.right"];
    if (expandIcon) {
        [_expandButton setImage:expandIcon forState:UIControlStateNormal];
        _expandButton.titleEdgeInsets = UIEdgeInsetsMake(0, 6, 0, -6);
        _expandButton.contentEdgeInsets = UIEdgeInsetsMake(6, 11, 6, 17);
    }
    _formatButton = [self toolButton:@"{ } Định dạng" action:@selector(formatTapped)];
    _minifyButton = [self toolButton:@"Nén" action:@selector(minifyTapped)];
    _restoreButton = [self toolButton:@"↺ Khôi phục mẫu" action:@selector(restoreTapped)];
    UIButton *copyButton = [self toolButton:@"Sao chép" action:@selector(copyTapped)];
    _pasteButton = [self toolButton:@"Dán" action:@selector(pasteTapped)];
    UIButton *smaller = [self toolButton:@"A−" action:@selector(fontSmallerTapped)];
    UIButton *larger = [self toolButton:@"A+" action:@selector(fontLargerTapped)];
    for (UIButton *b in @[_expandButton, _formatButton, _minifyButton, _restoreButton, copyButton, _pasteButton, smaller, larger]) {
        [toolStack addArrangedSubview:b];
    }

    _textView = [[UITextView alloc] init];
    _textView.translatesAutoresizingMaskIntoConstraints = NO;
    _textView.delegate = self;
    _textView.backgroundColor = UIColor.secondarySystemGroupedBackgroundColor;
    _textView.textColor = UIColor.labelColor;
    _textView.font = [self editorFont];
    _textView.layer.cornerRadius = 12;
    _textView.layer.borderWidth = 0.5;
    _textView.layer.borderColor = [UIColor.separatorColor colorWithAlphaComponent:0.35].CGColor;
    _textView.textContainerInset = UIEdgeInsetsMake(10, 8, 10, 8);
    _textView.autocapitalizationType = UITextAutocapitalizationTypeNone;
    _textView.autocorrectionType = UITextAutocorrectionTypeNo;
    _textView.spellCheckingType = UITextSpellCheckingTypeNo;
    _textView.smartQuotesType = UITextSmartQuotesTypeNo;
    _textView.smartDashesType = UITextSmartDashesTypeNo;
    _textView.smartInsertDeleteType = UITextSmartInsertDeleteTypeNo;
    _textView.keyboardDismissMode = UIScrollViewKeyboardDismissModeInteractive;
    _textView.alwaysBounceVertical = YES;
    _textView.accessibilityIdentifier = @"apfJSONEditorText";
    [_textView setContentHuggingPriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisVertical];
    [_textView setContentCompressionResistancePriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisVertical];

    _statusLabel = [[UILabel alloc] init];
    _statusLabel.translatesAutoresizingMaskIntoConstraints = NO;
    _statusLabel.font = [UIFont systemFontOfSize:11.5 weight:UIFontWeightMedium];
    _statusLabel.textColor = UIColor.secondaryLabelColor;
    _statusLabel.numberOfLines = 2;
    [_statusLabel setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisVertical];

    UIStackView *column = [[UIStackView alloc] initWithArrangedSubviews:@[toolScroll, _textView, _statusLabel]];
    column.translatesAutoresizingMaskIntoConstraints = NO;
    column.axis = UILayoutConstraintAxisVertical;
    column.spacing = 6;
    [self addSubview:column];
    [NSLayoutConstraint activateConstraints:@[
        [column.topAnchor constraintEqualToAnchor:self.topAnchor],
        [column.bottomAnchor constraintEqualToAnchor:self.bottomAnchor],
        [column.leadingAnchor constraintEqualToAnchor:self.leadingAnchor],
        [column.trailingAnchor constraintEqualToAnchor:self.trailingAnchor],
        [toolScroll.heightAnchor constraintEqualToConstant:34]
    ]];

    _placeholder = [[UILabel alloc] init];
    _placeholder.translatesAutoresizingMaskIntoConstraints = NO;
    _placeholder.font = [UIFont systemFontOfSize:14 weight:UIFontWeightMedium];
    _placeholder.textColor = UIColor.tertiaryLabelColor;
    _placeholder.numberOfLines = 0;
    _placeholder.textAlignment = NSTextAlignmentCenter;
    _placeholder.userInteractionEnabled = NO;
    [self addSubview:_placeholder];
    [NSLayoutConstraint activateConstraints:@[
        [_placeholder.centerXAnchor constraintEqualToAnchor:_textView.centerXAnchor],
        [_placeholder.centerYAnchor constraintEqualToAnchor:_textView.centerYAnchor],
        [_placeholder.leadingAnchor constraintGreaterThanOrEqualToAnchor:_textView.leadingAnchor constant:20],
        [_placeholder.trailingAnchor constraintLessThanOrEqualToAnchor:_textView.trailingAnchor constant:-20]
    ]];
    _textView.inputAccessoryView = [self makeAccessory];
}

#pragma mark Properties

- (UITextView *)textView { return _textView; }

- (NSString *)text { return _textView.text ?: @""; }

- (void)setText:(NSString *)text {
    [self setText:text formatJSON:NO];
}

- (void)setText:(NSString *)text formatJSON:(BOOL)format {
    NSString *value = [text isKindOfClass:NSString.class] ? text : @"";
    if (format && _jsonAware && [APFJSONTool looksLikeJSON:value]) {
        NSString *pretty = [APFJSONTool reformat:value pretty:YES];
        if (pretty) value = pretty;
    }
    _textView.text = value;
    [self refreshNow];
}

- (void)setEditable:(BOOL)editable {
    _editable = editable;
    _textView.editable = editable;
    _textView.selectable = YES;
    [self updateToolbar];
}

- (void)setJsonAware:(BOOL)jsonAware {
    _jsonAware = jsonAware;
    [self updateToolbar];
    [self refreshNow];
}

- (void)setOnRestore:(void (^)(void))onRestore {
    _onRestore = [onRestore copy];
    [self updateToolbar];
}

- (void)setEmptyHint:(NSString *)emptyHint {
    _emptyHint = [emptyHint copy];
    _placeholder.text = emptyHint;
    _placeholder.hidden = _textView.text.length > 0;
}

- (void)setShowsExpandButton:(BOOL)showsExpandButton {
    _showsExpandButton = showsExpandButton;
    [self updateToolbar];
}

- (void)updateToolbar {
    _expandButton.hidden = !_showsExpandButton;
    _formatButton.hidden = !_jsonAware;
    _minifyButton.hidden = !(_jsonAware && _editable);
    _pasteButton.hidden = !_editable;
    _restoreButton.hidden = (_onRestore == nil) || !_editable;
}

#pragma mark Accessory keys

- (UIView *)makeAccessory {
    CGFloat height = 44, doneWidth = 70;
    UIView *container = [[UIView alloc] initWithFrame:CGRectMake(0, 0, 320, height)];
    container.autoresizingMask = UIViewAutoresizingFlexibleWidth;
    container.backgroundColor = UIColor.secondarySystemBackgroundColor;
    UIScrollView *scroll = [[UIScrollView alloc] initWithFrame:CGRectMake(0, 0, 320 - doneWidth, height)];
    scroll.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    scroll.showsHorizontalScrollIndicator = NO;
    CGFloat x = 6;
    for (NSString *symbol in @[@"{", @"}", @"[", @"]", @"\"", @":", @",", @"true", @"false", @"null"]) {
        UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
        [button setTitle:symbol forState:UIControlStateNormal];
        button.titleLabel.font = [UIFont monospacedSystemFontOfSize:18 weight:UIFontWeightSemibold];
        CGFloat width = symbol.length > 1 ? 58 : 40;
        button.frame = CGRectMake(x, 5, width, height - 10);
        button.backgroundColor = UIColor.tertiarySystemFillColor;
        button.layer.cornerRadius = 7;
        [button addTarget:self action:@selector(symbolTapped:) forControlEvents:UIControlEventTouchUpInside];
        [scroll addSubview:button];
        x += width + 6;
    }
    scroll.contentSize = CGSizeMake(x, height);
    [container addSubview:scroll];
    UIButton *done = [UIButton buttonWithType:UIButtonTypeSystem];
    [done setTitle:@"Xong" forState:UIControlStateNormal];
    done.titleLabel.font = [UIFont systemFontOfSize:16 weight:UIFontWeightBold];
    done.frame = CGRectMake(320 - doneWidth, 0, doneWidth, height);
    done.autoresizingMask = UIViewAutoresizingFlexibleLeftMargin | UIViewAutoresizingFlexibleHeight;
    [done addTarget:self action:@selector(doneTapped) forControlEvents:UIControlEventTouchUpInside];
    [container addSubview:done];
    return container;
}

- (void)symbolTapped:(UIButton *)sender {
    NSString *symbol = [sender titleForState:UIControlStateNormal];
    if (!symbol.length || !_textView.isFirstResponder) return;
    [_textView insertText:symbol];
    [self textViewDidChange:_textView];
}

- (void)doneTapped {
    [_textView resignFirstResponder];
}

#pragma mark Actions

- (void)applyText:(NSString *)value {
    _textView.text = value ?: @"";
    if (self.onChange) self.onChange(_textView.text ?: @"");
    [self refreshNow];
}

- (void)formatTapped {
    NSString *pretty = [APFJSONTool reformat:self.text pretty:YES];
    if (!pretty) { [self flash:@"Không thể định dạng: JSON chưa hợp lệ."]; return; }
    [self applyText:pretty];
}

- (void)minifyTapped {
    NSString *compact = [APFJSONTool reformat:self.text pretty:NO];
    if (!compact) { [self flash:@"Không thể nén: JSON chưa hợp lệ."]; return; }
    [self applyText:compact];
}

- (void)copyTapped {
    UIPasteboard.generalPasteboard.string = self.text;
    [self flash:@"Đã sao chép toàn bộ nội dung."];
}

- (void)pasteTapped {
    NSString *clip = UIPasteboard.generalPasteboard.string;
    if (!clip.length) { [self flash:@"Clipboard đang trống."]; return; }
    NSString *value = clip;
    if (_jsonAware && [APFJSONTool looksLikeJSON:clip]) {
        NSString *pretty = [APFJSONTool reformat:clip pretty:YES];
        if (pretty) value = pretty;
    }
    [self applyText:value];
    [self flash:@"Đã dán và thay thế toàn bộ nội dung."];
}

- (void)restoreTapped {
    if (self.onRestore) self.onRestore();
}

- (UIViewController *)hostController {
    UIResponder *responder = self;
    while (responder) {
        if ([responder isKindOfClass:UIViewController.class]) return (UIViewController *)responder;
        responder = responder.nextResponder;
    }
    return nil;
}

- (void)expandTapped {
    UIViewController *host = [self hostController];
    if (!host) return;
    while (host.presentedViewController) host = host.presentedViewController;
    [_textView resignFirstResponder];
    APFFullScreenEditorController *page = [[APFFullScreenEditorController alloc] initWithSource:self
        title:(self.expandTitle.length ? self.expandTitle : @"Chỉnh sửa")];
    UINavigationController *nav = [[UINavigationController alloc] initWithRootViewController:page];
    nav.modalPresentationStyle = UIModalPresentationFullScreen;
    [host presentViewController:nav animated:YES completion:nil];
}

- (void)fontSmallerTapped { [self changeFontSize:-1]; }
- (void)fontLargerTapped { [self changeFontSize:1]; }

- (void)changeFontSize:(CGFloat)delta {
    _fontSize = MIN(22.0, MAX(10.0, _fontSize + delta));
    [[NSUserDefaults standardUserDefaults] setObject:@(_fontSize) forKey:@"APFJSONEditorFontSize"];
    _textView.font = [self editorFont];
    [self refreshNow];
}

- (void)flash:(NSString *)message {
    _statusLabel.text = message;
    _statusLabel.textColor = UIColor.systemBlueColor;
    _flashToken++;
    NSUInteger token = _flashToken;
    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2.0 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        APFJSONEditorView *strongSelf = weakSelf;
        if (strongSelf && token == strongSelf->_flashToken) [strongSelf refreshNow];
    });
}

#pragma mark Refresh

- (void)textViewDidChange:(UITextView *)textView {
    _placeholder.hidden = textView.text.length > 0;
    if (self.onChange) self.onChange(textView.text ?: @"");
    [self scheduleRefresh];
}

- (void)scheduleRefresh {
    _refreshToken++;
    NSUInteger token = _refreshToken;
    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.3 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        APFJSONEditorView *strongSelf = weakSelf;
        if (strongSelf && token == strongSelf->_refreshToken) [strongSelf refreshNow];
    });
}

- (void)refreshNow {
    _refreshToken++;
    if (_textView.markedTextRange != nil) { [self scheduleRefresh]; return; }
    NSString *text = _textView.text ?: @"";
    _placeholder.hidden = text.length > 0;
    NSUInteger bytes = [text lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
    NSUInteger lines = APFCountLines(text);
    BOOL jsonLike = _jsonAware && [APFJSONTool looksLikeJSON:text];
    if (!text.length) {
        _statusLabel.text = @"(trống)";
        _statusLabel.textColor = UIColor.secondaryLabelColor;
    } else if (jsonLike) {
        NSString *error = [APFJSONTool validationError:text];
        if (error) {
            _statusLabel.text = [NSString stringWithFormat:@"✗ JSON chưa hợp lệ · %@", error];
            _statusLabel.textColor = UIColor.systemRedColor;
        } else {
            _statusLabel.text = [NSString stringWithFormat:@"✓ JSON hợp lệ · %lu dòng · %@", (unsigned long)lines, [APFJSONTool sizeText:bytes]];
            _statusLabel.textColor = UIColor.systemGreenColor;
        }
    } else {
        _statusLabel.text = [NSString stringWithFormat:@"%lu dòng · %@", (unsigned long)lines, [APFJSONTool sizeText:bytes]];
        _statusLabel.textColor = UIColor.secondaryLabelColor;
    }
    NSTextStorage *storage = _textView.textStorage;
    CGPoint offset = _textView.contentOffset;
    if (jsonLike && text.length <= 150000) {
        [APFJSONTool applyHighlight:storage font:_textView.font];
    } else if (storage.length > 0) {
        [storage beginEditing];
        [storage setAttributes:@{ NSFontAttributeName: _textView.font, NSForegroundColorAttributeName: UIColor.labelColor }
                         range:NSMakeRange(0, storage.length)];
        [storage endEditing];
    }
    _textView.typingAttributes = @{ NSFontAttributeName: _textView.font, NSForegroundColorAttributeName: UIColor.labelColor };
    if (!_textView.isDragging && !_textView.isDecelerating) _textView.contentOffset = offset;
}

@end

#pragma mark - Full-screen editor page

@implementation APFFullScreenEditorController {
    __weak APFJSONEditorView *_source;
    APFJSONEditorView *_editor;
    NSLayoutConstraint *_bottomConstraint;
    id _keyboardObserver;
}

- (instancetype)initWithSource:(APFJSONEditorView *)source title:(NSString *)title {
    self = [super initWithNibName:nil bundle:nil];
    if (!self) return nil;
    _source = source;
    self.title = title;
    return self;
}

- (void)dealloc {
    if (_keyboardObserver) [[NSNotificationCenter defaultCenter] removeObserver:_keyboardObserver];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = UIColor.systemGroupedBackgroundColor;
    APFJSONEditorView *source = _source;
    _editor = [[APFJSONEditorView alloc] init];
    _editor.translatesAutoresizingMaskIntoConstraints = NO;
    _editor.showsExpandButton = NO;
    _editor.jsonAware = source.jsonAware;
    _editor.editable = source.editable;
    _editor.emptyHint = source.emptyHint;
    _editor.text = source.text;
    __weak APFFullScreenEditorController *weakSelf = self;
    __weak APFJSONEditorView *weakSource = source;
    _editor.onChange = ^(NSString *text) {
        APFJSONEditorView *s = weakSource;
        if (s && s.onChange) s.onChange(text);
    };
    if (source.onRestore) {
        _editor.onRestore = ^{
            APFJSONEditorView *s = weakSource;
            APFFullScreenEditorController *strongSelf = weakSelf;
            if (!s || !strongSelf) return;
            if (s.onRestore) s.onRestore();
            [strongSelf->_editor setText:s.text];
        };
    }
    [self.view addSubview:_editor];
    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    _bottomConstraint = [_editor.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor constant:-8];
    [NSLayoutConstraint activateConstraints:@[
        [_editor.topAnchor constraintEqualToAnchor:safe.topAnchor constant:8],
        [_editor.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:10],
        [_editor.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor constant:-10],
        _bottomConstraint
    ]];
    self.navigationItem.rightBarButtonItem = [[UIBarButtonItem alloc] initWithTitle:@"Xong" style:UIBarButtonItemStyleDone
        target:self action:@selector(doneTapped)];
    _keyboardObserver = [[NSNotificationCenter defaultCenter] addObserverForName:UIKeyboardWillChangeFrameNotification object:nil
        queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        APFFullScreenEditorController *strongSelf = weakSelf;
        if (!strongSelf || !strongSelf.isViewLoaded || !strongSelf.view.window) return;
        CGRect end = [note.userInfo[UIKeyboardFrameEndUserInfoKey] CGRectValue];
        CGRect local = [strongSelf.view convertRect:end fromView:nil];
        CGFloat overlap = MAX(0, CGRectGetMaxY(strongSelf.view.bounds) - CGRectGetMinY(local));
        CGFloat inset = strongSelf.view.safeAreaInsets.bottom;
        strongSelf->_bottomConstraint.constant = -(8 + MAX(0, overlap - inset));
        NSTimeInterval duration = [note.userInfo[UIKeyboardAnimationDurationUserInfoKey] doubleValue];
        [UIView animateWithDuration:duration animations:^{ [strongSelf.view layoutIfNeeded]; }];
    }];
}

- (void)doneTapped {
    [self.view endEditing:YES];
    APFJSONEditorView *source = _source;
    if (source && source.editable && ![source.text isEqualToString:_editor.text]) source.text = _editor.text;
    else [source refreshNow];
    [self dismissViewControllerAnimated:YES completion:nil];
}

@end

#pragma mark - Recent URL picker

@interface APFRecentURLPicker () <UISearchBarDelegate>
@end

@implementation APFRecentURLPicker {
    NSString *_kind;
    APFRecentURLSelectBlock _onSelect;
    NSArray<NSDictionary *> *_all;
    NSArray<NSDictionary *> *_filtered;
    NSString *_query;
    BOOL _loaded;
    id _observer;
}

- (instancetype)initWithKind:(NSString *)kind onSelect:(APFRecentURLSelectBlock)onSelect {
    self = [super initWithStyle:UITableViewStyleInsetGrouped];
    if (!self) return nil;
    _kind = [kind isEqualToString:@"response"] ? @"response" : @"request";
    _onSelect = [onSelect copy];
    _all = @[];
    _filtered = @[];
    _query = @"";
    return self;
}

- (void)dealloc {
    if (_observer) [[NSNotificationCenter defaultCenter] removeObserver:_observer];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.title = [_kind isEqualToString:@"response"] ? @"URL app vừa nhận" : @"URL app vừa gọi";
    self.tableView.backgroundColor = UIColor.systemGroupedBackgroundColor;
    self.tableView.keyboardDismissMode = UIScrollViewKeyboardDismissModeOnDrag;
    UISearchBar *search = [[UISearchBar alloc] initWithFrame:CGRectMake(0, 0, 320, 52)];
    search.delegate = self;
    search.placeholder = @"Lọc URL";
    search.autocapitalizationType = UITextAutocapitalizationTypeNone;
    search.autocorrectionType = UITextAutocorrectionTypeNo;
    self.tableView.tableHeaderView = search;
    self.navigationItem.rightBarButtonItem = [[UIBarButtonItem alloc] initWithTitle:@"Làm mới" style:UIBarButtonItemStylePlain
        target:self action:@selector(reloadFromAgent)];
    __weak typeof(self) weakSelf = self;
    _observer = [[NSNotificationCenter defaultCenter] addObserverForName:APFAgentToolEventNotification object:nil
        queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        APFRecentURLPicker *strongSelf = weakSelf;
        if (!strongSelf) return;
        if (![note.userInfo[@"type"] isEqualToString:@"tool_recent_urls"]) return;
        NSDictionary *payload = note.userInfo[@"payload"];
        if (![payload isKindOfClass:NSDictionary.class] || ![payload[@"kind"] isEqualToString:strongSelf->_kind]) return;
        NSArray *urls = [payload[@"urls"] isKindOfClass:NSArray.class] ? payload[@"urls"] : @[];
        NSMutableArray *clean = [NSMutableArray array];
        for (id row in urls) if ([row isKindOfClass:NSDictionary.class] && [row[@"url"] isKindOfClass:NSString.class]) [clean addObject:row];
        strongSelf->_all = clean;
        strongSelf->_loaded = YES;
        [strongSelf applyFilter];
    }];
    [self reloadFromAgent];
}

- (void)reloadFromAgent {
    _loaded = NO;
    if (![APFAgentToolBridge sendCommand:@{ @"type": @"tool_recent_urls", @"kind": _kind }]) _loaded = YES;
    [self.tableView reloadData];
}

- (void)applyFilter {
    NSString *needle = [_query stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].lowercaseString;
    if (!needle.length) {
        _filtered = _all;
    } else {
        NSMutableArray *rows = [NSMutableArray array];
        for (NSDictionary *row in _all) if ([[row[@"url"] lowercaseString] containsString:needle]) [rows addObject:row];
        _filtered = rows;
    }
    [self.tableView reloadData];
}

- (void)searchBar:(UISearchBar *)searchBar textDidChange:(NSString *)searchText {
    _query = searchText ?: @"";
    [self applyFilter];
}

- (void)searchBarSearchButtonClicked:(UISearchBar *)searchBar {
    [searchBar resignFirstResponder];
}

- (NSInteger)numberOfSectionsInTableView:(UITableView *)tableView { return 1; }

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    if (![APFAgentToolBridge isAttached] || _filtered.count == 0) return 1;
    return (NSInteger)_filtered.count;
}

- (NSString *)tableView:(UITableView *)tableView titleForFooterInSection:(NSInteger)section {
    return @"Chạm một URL để dùng đúng từng ký tự (kể cả query). Danh sách chỉ gồm URL tiến trình Foody đã xử lý từ lúc attach.";
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
    UITableViewCell *cell = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleSubtitle reuseIdentifier:nil];
    if (![APFAgentToolBridge isAttached]) {
        cell.textLabel.text = @"Chưa Attach/Spawn Foody";
        cell.detailTextLabel.text = @"Hãy Start/Attach rồi bấm Làm mới.";
        cell.selectionStyle = UITableViewCellSelectionStyleNone;
        return cell;
    }
    if (_filtered.count == 0) {
        cell.textLabel.text = _loaded ? @"Chưa thấy URL nào" : @"Đang lấy danh sách…";
        cell.detailTextLabel.text = _loaded ? @"Thao tác trong app Foody rồi bấm Làm mới." : nil;
        cell.selectionStyle = UITableViewCellSelectionStyleNone;
        return cell;
    }
    NSDictionary *row = _filtered[indexPath.row];
    cell.textLabel.text = row[@"url"];
    cell.textLabel.font = [UIFont monospacedSystemFontOfSize:11.5 weight:UIFontWeightMedium];
    cell.textLabel.numberOfLines = 3;
    cell.textLabel.lineBreakMode = NSLineBreakByCharWrapping;
    NSTimeInterval last = [row[@"last"] doubleValue] / 1000.0;
    cell.detailTextLabel.text = [NSString stringWithFormat:@"%ld lần · gần nhất %@", (long)[row[@"count"] integerValue],
        [APFJSONTool clockText:[NSDate dateWithTimeIntervalSince1970:last]]];
    cell.detailTextLabel.font = [UIFont systemFontOfSize:11];
    cell.detailTextLabel.textColor = UIColor.secondaryLabelColor;
    return cell;
}

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)indexPath {
    [tableView deselectRowAtIndexPath:indexPath animated:YES];
    if (![APFAgentToolBridge isAttached] || _filtered.count == 0 || indexPath.row >= (NSInteger)_filtered.count) return;
    NSString *url = _filtered[indexPath.row][@"url"];
    APFRecentURLSelectBlock block = _onSelect;
    [self.navigationController popViewControllerAnimated:YES];
    if (block) block(url);
}

@end

#pragma mark - Editor base controller

@implementation APFToolEditorBaseController {
    UIView *_headerCard;
    UILabel *_urlLabel;
    UILabel *_statusLabel;
    UIActivityIndicatorView *_spinner;
    UISegmentedControl *_segments;
    UIView *_contentView;
    UIView *_bottomBar;
    UIStackView *_buttonStack;
    NSLayoutConstraint *_bottomConstraint;
    NSArray<UIView *> *_panels;
    id _keyboardObserver;
}

@synthesize contentView = _contentView;
@synthesize segments = _segments;

- (void)dealloc {
    if (_keyboardObserver) [[NSNotificationCenter defaultCenter] removeObserver:_keyboardObserver];
}

- (void)setUrl:(NSString *)url {
    _url = [url copy];
    _urlLabel.text = _url ?: @"";
}

- (NSArray<NSString *> *)panelTitles { return @[@"Nội dung"]; }
- (NSArray<UIView *> *)buildPanels { return @[]; }
- (void)toolEditorDidLoad {}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = UIColor.systemGroupedBackgroundColor;
    [self buildChrome];
    _panels = [self buildPanels] ?: @[];
    for (UIView *panel in _panels) {
        panel.translatesAutoresizingMaskIntoConstraints = NO;
        [_contentView addSubview:panel];
        [NSLayoutConstraint activateConstraints:@[
            [panel.topAnchor constraintEqualToAnchor:_contentView.topAnchor],
            [panel.bottomAnchor constraintEqualToAnchor:_contentView.bottomAnchor],
            [panel.leadingAnchor constraintEqualToAnchor:_contentView.leadingAnchor],
            [panel.trailingAnchor constraintEqualToAnchor:_contentView.trailingAnchor]
        ]];
    }
    _urlLabel.text = self.url ?: @"";
    [self showPanel:0];
    [self toolEditorDidLoad];
    __weak typeof(self) weakSelf = self;
    _keyboardObserver = [[NSNotificationCenter defaultCenter] addObserverForName:UIKeyboardWillChangeFrameNotification object:nil
        queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        APFToolEditorBaseController *strongSelf = weakSelf;
        if (!strongSelf || !strongSelf.isViewLoaded || !strongSelf.view.window) return;
        CGRect end = [note.userInfo[UIKeyboardFrameEndUserInfoKey] CGRectValue];
        CGRect local = [strongSelf.view convertRect:end fromView:nil];
        CGFloat overlap = MAX(0, CGRectGetMaxY(strongSelf.view.bounds) - CGRectGetMinY(local));
        CGFloat inset = strongSelf.view.safeAreaInsets.bottom;
        strongSelf->_bottomConstraint.constant = -MAX(0, overlap - inset);
        NSTimeInterval duration = [note.userInfo[UIKeyboardAnimationDurationUserInfoKey] doubleValue];
        [UIView animateWithDuration:duration animations:^{ [strongSelf.view layoutIfNeeded]; }];
    }];
}

- (void)buildChrome {
    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;

    _headerCard = [[UIView alloc] init];
    _headerCard.translatesAutoresizingMaskIntoConstraints = NO;
    _headerCard.backgroundColor = UIColor.secondarySystemGroupedBackgroundColor;
    _headerCard.layer.cornerRadius = 14;
    [self.view addSubview:_headerCard];

    _urlLabel = [[UILabel alloc] init];
    _urlLabel.font = [UIFont monospacedSystemFontOfSize:11.5 weight:UIFontWeightMedium];
    _urlLabel.numberOfLines = 3;
    _urlLabel.lineBreakMode = NSLineBreakByCharWrapping;
    _urlLabel.textColor = UIColor.labelColor;

    _statusLabel = [[UILabel alloc] init];
    _statusLabel.font = [UIFont systemFontOfSize:13 weight:UIFontWeightSemibold];
    _statusLabel.numberOfLines = 0;
    _statusLabel.textColor = UIColor.secondaryLabelColor;

    _spinner = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
    _spinner.hidesWhenStopped = YES;
    [_spinner setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];

    UIStackView *statusRow = [[UIStackView alloc] initWithArrangedSubviews:@[_spinner, _statusLabel]];
    statusRow.axis = UILayoutConstraintAxisHorizontal;
    statusRow.spacing = 8;
    statusRow.alignment = UIStackViewAlignmentCenter;
    UIStackView *headerStack = [[UIStackView alloc] initWithArrangedSubviews:@[_urlLabel, statusRow]];
    headerStack.translatesAutoresizingMaskIntoConstraints = NO;
    headerStack.axis = UILayoutConstraintAxisVertical;
    headerStack.spacing = 8;
    [_headerCard addSubview:headerStack];

    _segments = [[UISegmentedControl alloc] initWithItems:[self panelTitles]];
    _segments.translatesAutoresizingMaskIntoConstraints = NO;
    _segments.selectedSegmentIndex = 0;
    [_segments addTarget:self action:@selector(segmentChanged:) forControlEvents:UIControlEventValueChanged];
    [self.view addSubview:_segments];

    _contentView = [[UIView alloc] init];
    _contentView.translatesAutoresizingMaskIntoConstraints = NO;
    [self.view addSubview:_contentView];

    _bottomBar = [[UIView alloc] init];
    _bottomBar.translatesAutoresizingMaskIntoConstraints = NO;
    _bottomBar.backgroundColor = UIColor.systemBackgroundColor;
    [self.view addSubview:_bottomBar];
    UIView *separator = [[UIView alloc] init];
    separator.translatesAutoresizingMaskIntoConstraints = NO;
    separator.backgroundColor = UIColor.separatorColor;
    [_bottomBar addSubview:separator];
    _buttonStack = [[UIStackView alloc] init];
    _buttonStack.translatesAutoresizingMaskIntoConstraints = NO;
    _buttonStack.axis = UILayoutConstraintAxisHorizontal;
    _buttonStack.spacing = 8;
    _buttonStack.distribution = UIStackViewDistributionFillEqually;
    [_bottomBar addSubview:_buttonStack];

    _bottomConstraint = [_bottomBar.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor];
    [NSLayoutConstraint activateConstraints:@[
        [_headerCard.topAnchor constraintEqualToAnchor:safe.topAnchor constant:8],
        [_headerCard.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:12],
        [_headerCard.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-12],
        [headerStack.topAnchor constraintEqualToAnchor:_headerCard.topAnchor constant:12],
        [headerStack.bottomAnchor constraintEqualToAnchor:_headerCard.bottomAnchor constant:-12],
        [headerStack.leadingAnchor constraintEqualToAnchor:_headerCard.leadingAnchor constant:12],
        [headerStack.trailingAnchor constraintEqualToAnchor:_headerCard.trailingAnchor constant:-12],
        [_segments.topAnchor constraintEqualToAnchor:_headerCard.bottomAnchor constant:10],
        [_segments.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:12],
        [_segments.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-12],
        [_contentView.topAnchor constraintEqualToAnchor:_segments.bottomAnchor constant:8],
        [_contentView.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:12],
        [_contentView.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-12],
        [_contentView.bottomAnchor constraintEqualToAnchor:_bottomBar.topAnchor constant:-8],
        [_bottomBar.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [_bottomBar.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        _bottomConstraint,
        [separator.topAnchor constraintEqualToAnchor:_bottomBar.topAnchor],
        [separator.leadingAnchor constraintEqualToAnchor:_bottomBar.leadingAnchor],
        [separator.trailingAnchor constraintEqualToAnchor:_bottomBar.trailingAnchor],
        [separator.heightAnchor constraintEqualToConstant:0.5],
        [_buttonStack.topAnchor constraintEqualToAnchor:_bottomBar.topAnchor constant:8],
        [_buttonStack.bottomAnchor constraintEqualToAnchor:_bottomBar.bottomAnchor constant:-8],
        [_buttonStack.leadingAnchor constraintEqualToAnchor:_bottomBar.leadingAnchor constant:12],
        [_buttonStack.trailingAnchor constraintEqualToAnchor:_bottomBar.trailingAnchor constant:-12],
        [_buttonStack.heightAnchor constraintEqualToConstant:46]
    ]];
}

- (void)segmentChanged:(UISegmentedControl *)sender {
    [self.view endEditing:YES];
    [self showPanel:sender.selectedSegmentIndex];
}

- (void)showPanel:(NSInteger)index {
    for (NSInteger i = 0; i < (NSInteger)_panels.count; i++) _panels[i].hidden = (i != index);
    if (_segments.selectedSegmentIndex != index && index < (NSInteger)_segments.numberOfSegments) _segments.selectedSegmentIndex = index;
}

- (void)setStatus:(NSString *)text color:(UIColor *)color busy:(BOOL)busy {
    _statusLabel.text = text ?: @"";
    _statusLabel.textColor = color ?: UIColor.secondaryLabelColor;
    if (busy) [_spinner startAnimating]; else [_spinner stopAnimating];
}

- (UIButton *)addBottomButton:(NSString *)title primary:(BOOL)primary action:(SEL)action {
    UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
    [button setTitle:title forState:UIControlStateNormal];
    button.titleLabel.font = [UIFont systemFontOfSize:14.5 weight:UIFontWeightSemibold];
    button.titleLabel.adjustsFontSizeToFitWidth = YES;
    button.titleLabel.minimumScaleFactor = 0.75;
    button.layer.cornerRadius = 11;
    if (primary) {
        button.backgroundColor = UIColor.systemBlueColor;
        [button setTitleColor:UIColor.whiteColor forState:UIControlStateNormal];
        [button setTitleColor:[UIColor.whiteColor colorWithAlphaComponent:0.55] forState:UIControlStateDisabled];
    } else {
        button.backgroundColor = UIColor.tertiarySystemFillColor;
    }
    [button addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
    [_buttonStack addArrangedSubview:button];
    return button;
}

- (void)showAlert:(NSString *)title message:(NSString *)message {
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:title message:message preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleDefault handler:nil]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)confirmTitle:(NSString *)title message:(NSString *)message actionTitle:(NSString *)actionTitle
         destructive:(BOOL)destructive handler:(void (^)(void))handler {
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:title message:message preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    [alert addAction:[UIAlertAction actionWithTitle:actionTitle style:(destructive ? UIAlertActionStyleDestructive : UIAlertActionStyleDefault)
        handler:^(__unused UIAlertAction *action) { if (handler) handler(); }]];
    [self presentViewController:alert animated:YES completion:nil];
}

@end
