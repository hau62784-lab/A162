#import "APFJSONModifierController.h"
#import "APFJSONEditorKit.h"
#import "APFPrefs.h"

static NSString *const APFResponseSampleDidChangeNotification = @"APFResponseSampleDidChangeNotification";
static const NSUInteger APFModifierMaxBodyBytes = 1048576;

#pragma mark - Config helpers

static NSDictionary *APFModifierConfig(void) {
    NSDictionary *config = [APFPrefs shared].jsonResponseModifier;
    return [config isKindOfClass:NSDictionary.class] ? config : @{};
}

static NSArray<NSDictionary *> *APFModifierRules(void) {
    id rules = APFModifierConfig()[@"rules"];
    return [rules isKindOfClass:NSArray.class] ? rules : @[];
}

static void APFModifierUpdate(void (^block)(NSMutableDictionary *config, NSMutableArray *rules)) {
    NSMutableDictionary *config = [APFModifierConfig() mutableCopy];
    NSMutableArray *rules = [NSMutableArray array];
    for (NSDictionary *rule in APFModifierRules()) [rules addObject:[rule mutableCopy]];
    block(config, rules);
    config[@"rules"] = rules;
    config[@"mode"] = @"replace_body";
    APFPrefs *prefs = [APFPrefs shared];
    prefs.jsonResponseModifier = config;
    [prefs save];   // Hot Reload through APFPrefsDidChangeNotification.
}

static NSInteger APFModifierIndexOfRule(NSString *ruleId) {
    NSArray *rules = APFModifierRules();
    for (NSInteger i = 0; i < (NSInteger)rules.count; i++) if ([rules[i][@"id"] isEqualToString:ruleId]) return i;
    return -1;
}

static BOOL APFModifierHasBody(NSDictionary *rule) {
    return [rule[@"body"] isKindOfClass:NSString.class] && [(NSString *)rule[@"body"] length] > 0;
}

#pragma mark - Sample store

@interface APFResponseSampleStore : NSObject
+ (instancetype)shared;
- (NSDictionary *)sampleForURL:(NSString *)url;
@end

@implementation APFResponseSampleStore {
    NSMutableDictionary<NSString *, NSDictionary *> *_samples;
}

+ (instancetype)shared {
    static APFResponseSampleStore *store = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ store = [[APFResponseSampleStore alloc] init]; });
    return store;
}

- (instancetype)init {
    self = [super init];
    if (!self) return nil;
    _samples = [NSMutableDictionary dictionary];
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(agentEvent:)
        name:APFAgentToolEventNotification object:nil];
    return self;
}

- (NSDictionary *)sampleForURL:(NSString *)url { return url ? _samples[url] : nil; }

- (void)agentEvent:(NSNotification *)note {
    if (![note.userInfo[@"type"] isEqualToString:@"json_response_sample"]) return;
    NSDictionary *p = note.userInfo[@"payload"];
    NSString *url = [p isKindOfClass:NSDictionary.class] && [p[@"url"] isKindOfClass:NSString.class] ? p[@"url"] : nil;
    if (!url) return;
    NSMutableDictionary *sample = [p mutableCopy];
    sample[@"receivedAt"] = [NSDate date];
    _samples[url] = sample;
    [[NSNotificationCenter defaultCenter] postNotificationName:APFResponseSampleDidChangeNotification object:nil userInfo:@{ @"url": url }];
}

@end

#pragma mark - Field helpers

static NSString *APFTrim(NSString *value) {
    return [value isKindOfClass:NSString.class] ? [value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet] : @"";
}

static BOOL APFFieldNumberOK(NSString *text) {
    NSString *t = APFTrim(text);
    if (!t.length) return NO;
    static NSRegularExpression *regex = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        regex = [NSRegularExpression regularExpressionWithPattern:@"^[-+]?([0-9]+(\\.[0-9]*)?|\\.[0-9]+)([eE][-+]?[0-9]+)?$" options:0 error:nil];
    });
    return [regex numberOfMatchesInString:t options:0 range:NSMakeRange(0, t.length)] == 1;
}

// Path = dot separated keys; array items are addressed by number (data.orders.0.fee).
static BOOL APFFieldPathOK(NSString *key) {
    NSString *t = APFTrim(key);
    if (!t.length) return NO;
    for (NSString *segment in [t componentsSeparatedByString:@"."]) {
        NSString *seg = APFTrim(segment);
        if (!seg.length || [seg isEqualToString:@"__proto__"] || [seg isEqualToString:@"prototype"] || [seg isEqualToString:@"constructor"]) return NO;
    }
    return YES;
}

static NSString *APFFieldTypeLabel(NSString *type) {
    if ([type isEqualToString:@"text"]) return @"chữ";
    if ([type isEqualToString:@"bool"]) return @"đúng/sai";
    if ([type isEqualToString:@"null"]) return @"null";
    if ([type isEqualToString:@"json"]) return @"JSON";
    return @"số";
}

static NSString *APFJSONQuote(NSString *value) {
    NSData *data = nil;
    @try { data = [NSJSONSerialization dataWithJSONObject:@[value ?: @""] options:0 error:nil]; } @catch (NSException *e) { data = nil; }
    NSString *wrapped = data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
    if (wrapped.length < 4) return [NSString stringWithFormat:@"\"%@\"", value ?: @""];
    return [wrapped substringWithRange:NSMakeRange(1, wrapped.length - 2)];
}

// What the user types in the value box -> typed value. 123 = number, "123" = text, true/false = bool,
// null, {...} or [...] = JSON, anything else = text. Returns an error message or nil.
static NSString *APFFieldParseInput(NSString *input, NSString **typeOut, NSString **valueOut) {
    NSString *t = APFTrim(input);
    if (!t.length) { *typeOut = @"text"; *valueOut = @""; return nil; }
    unichar first = [t characterAtIndex:0];
    if (first == '"') {
        NSData *data = [[NSString stringWithFormat:@"[%@]", t] dataUsingEncoding:NSUTF8StringEncoding];
        id parsed = nil;
        @try { parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil]; } @catch (NSException *e) { parsed = nil; }
        if ([parsed isKindOfClass:NSArray.class] && [(NSArray *)parsed count] == 1 && [[(NSArray *)parsed firstObject] isKindOfClass:NSString.class]) {
            *typeOut = @"text"; *valueOut = [(NSArray *)parsed firstObject]; return nil;
        }
        return @"Chuỗi trong dấu nháy kép chưa hợp lệ.";
    }
    if ([t isEqualToString:@"true"] || [t isEqualToString:@"false"]) { *typeOut = @"bool"; *valueOut = t; return nil; }
    if ([t isEqualToString:@"null"]) { *typeOut = @"null"; *valueOut = @"null"; return nil; }
    if (APFFieldNumberOK(t)) { *typeOut = @"number"; *valueOut = t; return nil; }
    if (first == '{' || first == '[') {
        NSString *error = [APFJSONTool validationError:t];
        if (error) return [NSString stringWithFormat:@"JSON chưa hợp lệ: %@", error];
        *typeOut = @"json"; *valueOut = [APFJSONTool reformat:t pretty:NO] ?: t; return nil;
    }
    *typeOut = @"text"; *valueOut = input; return nil;
}

static NSString *APFFieldDisplayValue(NSString *type, NSString *value) {
    value = [value isKindOfClass:NSString.class] ? value : @"";
    if ([type isEqualToString:@"null"]) return @"null";
    if ([type isEqualToString:@"text"]) {
        NSString *t = nil, *v = nil;
        BOOL plain = value.length > 0 && APFFieldParseInput(value, &t, &v) == nil && [t isEqualToString:@"text"] && [v isEqualToString:value];
        return plain ? value : APFJSONQuote(value);
    }
    return value;
}

static NSString *APFFieldValidation(NSDictionary *field) {
    NSString *key = field[@"key"], *type = field[@"type"], *value = field[@"value"];
    if (!APFFieldPathOK(key)) return [NSString stringWithFormat:@"Đường dẫn không hợp lệ: “%@”", key];
    if ([type isEqualToString:@"number"] && !APFFieldNumberOK(value)) return [NSString stringWithFormat:@"“%@”: giá trị số không hợp lệ", key];
    if ([type isEqualToString:@"bool"] && !([value isEqualToString:@"true"] || [value isEqualToString:@"false"])) return [NSString stringWithFormat:@"“%@”: giá trị đúng/sai không hợp lệ", key];
    if ([type isEqualToString:@"json"] && [APFJSONTool validationError:value]) return [NSString stringWithFormat:@"“%@”: JSON không hợp lệ", key];
    return nil;
}

static void APFFlattenJSON(id node, NSString *prefix, NSMutableArray *out, NSUInteger depth) {
    if (out.count >= 1500 || depth > 14) return;
    if ([node isKindOfClass:NSDictionary.class]) {
        NSDictionary *dict = node;
        if (!dict.count) { if (prefix.length) [out addObject:@{ @"path": prefix, @"type": @"json", @"value": @"{}" }]; return; }
        for (id rawKey in [dict.allKeys sortedArrayUsingSelector:@selector(compare:)]) {
            if (![rawKey isKindOfClass:NSString.class]) continue;
            NSString *key = rawKey;
            if (!key.length || [key containsString:@"."] || ![APFTrim(key) isEqualToString:key]) continue;   // cannot be addressed by a dot path
            APFFlattenJSON(dict[key], prefix.length ? [prefix stringByAppendingFormat:@".%@", key] : key, out, depth + 1);
        }
    } else if ([node isKindOfClass:NSArray.class]) {
        NSArray *array = node;
        if (!array.count) { if (prefix.length) [out addObject:@{ @"path": prefix, @"type": @"json", @"value": @"[]" }]; return; }
        for (NSUInteger i = 0; i < array.count; i++) {
            APFFlattenJSON(array[i], prefix.length ? [prefix stringByAppendingFormat:@".%lu", (unsigned long)i] : [NSString stringWithFormat:@"%lu", (unsigned long)i], out, depth + 1);
        }
    } else if (prefix.length) {
        if ([node isKindOfClass:NSString.class]) [out addObject:@{ @"path": prefix, @"type": @"text", @"value": node }];
        else if ([node isKindOfClass:NSNull.class]) [out addObject:@{ @"path": prefix, @"type": @"null", @"value": @"null" }];
        else if ([node isKindOfClass:NSNumber.class]) {
            BOOL isBool = CFGetTypeID((__bridge CFTypeRef)node) == CFBooleanGetTypeID();
            [out addObject:@{ @"path": prefix, @"type": isBool ? @"bool" : @"number", @"value": isBool ? ([node boolValue] ? @"true" : @"false") : [(NSNumber *)node stringValue] }];
        }
    }
}

#pragma mark - Field picker (choose a field from the sample JSON)

@interface APFFieldPickerController : UITableViewController <UISearchBarDelegate>
- (instancetype)initWithJSONText:(NSString *)text onPick:(void (^)(NSString *path, NSString *type, NSString *value))onPick;
@end

@implementation APFFieldPickerController {
    NSArray<NSDictionary *> *_all;
    NSArray<NSDictionary *> *_filtered;
    void (^_onPick)(NSString *, NSString *, NSString *);
}

- (instancetype)initWithJSONText:(NSString *)text onPick:(void (^)(NSString *, NSString *, NSString *))onPick {
    self = [super initWithStyle:UITableViewStyleInsetGrouped];
    if (!self) return nil;
    _onPick = [onPick copy];
    NSMutableArray *leaves = [NSMutableArray array];
    NSData *data = [text dataUsingEncoding:NSUTF8StringEncoding];
    id root = nil;
    @try { root = data ? [NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingFragmentsAllowed error:nil] : nil; } @catch (NSException *e) { root = nil; }
    if (root) APFFlattenJSON(root, @"", leaves, 0);
    _all = leaves;
    _filtered = leaves;
    return self;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.title = @"Chọn trường từ mẫu";
    self.tableView.backgroundColor = UIColor.systemGroupedBackgroundColor;
    self.tableView.keyboardDismissMode = UIScrollViewKeyboardDismissModeOnDrag;
    UISearchBar *search = [[UISearchBar alloc] initWithFrame:CGRectMake(0, 0, 320, 52)];
    search.delegate = self;
    search.placeholder = @"Lọc theo tên trường hoặc giá trị";
    search.autocapitalizationType = UITextAutocapitalizationTypeNone;
    search.autocorrectionType = UITextAutocorrectionTypeNo;
    self.tableView.tableHeaderView = search;
}

- (void)searchBar:(UISearchBar *)searchBar textDidChange:(NSString *)searchText {
    NSString *needle = APFTrim(searchText).lowercaseString;
    if (!needle.length) { _filtered = _all; }
    else {
        NSMutableArray *rows = [NSMutableArray array];
        for (NSDictionary *row in _all) {
            if ([[row[@"path"] lowercaseString] containsString:needle] || [[row[@"value"] lowercaseString] containsString:needle]) [rows addObject:row];
        }
        _filtered = rows;
    }
    [self.tableView reloadData];
}

- (void)searchBarSearchButtonClicked:(UISearchBar *)searchBar { [searchBar resignFirstResponder]; }

- (NSInteger)numberOfSectionsInTableView:(UITableView *)tableView { return 1; }
- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section { return _filtered.count ? (NSInteger)_filtered.count : 1; }

- (NSString *)tableView:(UITableView *)tableView titleForFooterInSection:(NSInteger)section {
    return @"Chạm một trường để thêm vào danh sách sửa. Khóa chứa dấu chấm hoặc khoảng trắng đầu/cuối không chọn được.";
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
    UITableViewCell *cell = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleSubtitle reuseIdentifier:nil];
    if (!_filtered.count) {
        cell.selectionStyle = UITableViewCellSelectionStyleNone;
        cell.textLabel.text = _all.count ? @"Không có trường nào khớp" : @"Mẫu không phải JSON hợp lệ";
        cell.textLabel.textColor = UIColor.secondaryLabelColor;
        return cell;
    }
    NSDictionary *row = _filtered[indexPath.row];
    cell.textLabel.text = row[@"path"];
    cell.textLabel.font = [UIFont monospacedSystemFontOfSize:12 weight:UIFontWeightSemibold];
    cell.textLabel.numberOfLines = 2;
    cell.textLabel.lineBreakMode = NSLineBreakByCharWrapping;
    NSString *value = APFFieldDisplayValue(row[@"type"], row[@"value"]);
    if (value.length > 80) value = [[value substringToIndex:80] stringByAppendingString:@"…"];
    cell.detailTextLabel.text = [NSString stringWithFormat:@"%@ · %@", APFFieldTypeLabel(row[@"type"]), value];
    cell.detailTextLabel.font = [UIFont systemFontOfSize:12];
    cell.detailTextLabel.textColor = UIColor.secondaryLabelColor;
    return cell;
}

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)indexPath {
    [tableView deselectRowAtIndexPath:indexPath animated:YES];
    if (!_filtered.count || indexPath.row >= (NSInteger)_filtered.count) return;
    NSDictionary *row = _filtered[indexPath.row];
    void (^block)(NSString *, NSString *, NSString *) = _onPick;
    UINavigationController *nav = self.navigationController;
    [CATransaction begin];
    [CATransaction setCompletionBlock:^{ if (block) block(row[@"path"], row[@"type"], row[@"value"]); }];
    [nav popViewControllerAnimated:YES];
    [CATransaction commit];
}

@end

#pragma mark - Editor

@interface APFResponseModifierEditorController : APFToolEditorBaseController <UITableViewDataSource, UITableViewDelegate>
@property (nonatomic, copy) NSString *ruleId;
@end

@implementation APFResponseModifierEditorController {
    APFJSONEditorView *_editor;
    APFJSONEditorView *_sampleView;
    UILabel *_sampleMeta;
    UITableView *_fieldsTable;
    NSMutableArray<NSMutableDictionary *> *_fields;
    NSInteger _mode;           // 0 = replace the whole response, 1 = change single fields
    BOOL _dirty;
    id _observer;
}

- (void)dealloc {
    if (_observer) [[NSNotificationCenter defaultCenter] removeObserver:_observer];
}

- (NSArray<NSString *> *)panelTitles { return @[@"Cả response", @"Từng trường", @"Mẫu gốc"]; }

- (void)markDirty { _dirty = YES; }

- (NSDictionary *)rule {
    NSInteger index = APFModifierIndexOfRule(self.ruleId);
    return index >= 0 ? APFModifierRules()[index] : nil;
}

- (void)showPanel:(NSInteger)index {
    [super showPanel:index];
    if (index == 0 || index == 1) { _mode = index; [self refreshState]; }
}

- (NSArray<UIView *> *)buildPanels {
    __weak typeof(self) weakSelf = self;
    _fields = [NSMutableArray array];
    for (id raw in ([self rule][@"fields"] ?: @[])) if ([raw isKindOfClass:NSDictionary.class]) [_fields addObject:[raw mutableCopy]];

    _editor = [[APFJSONEditorView alloc] init];
    _editor.expandTitle = @"Response sửa";
    _editor.emptyHint = @"Đang chờ response mẫu từ app.\nThao tác trong app để app nhận response của URL này,\nhoặc dán JSON vào đây.";
    _editor.onChange = ^(__unused NSString *text) { [weakSelf markDirty]; };

    UILabel *fieldsInfo = [[UILabel alloc] init];
    fieldsInfo.font = [UIFont systemFontOfSize:12];
    fieldsInfo.textColor = UIColor.secondaryLabelColor;
    fieldsInfo.numberOfLines = 0;
    fieldsInfo.text = @"Chỉ ghi đè các trường bên dưới trên response thật mới nhất; phần còn lại giữ nguyên. Đường dẫn dạng data.orders.0.fee (số là vị trí trong mảng).";
    _fieldsTable = [[UITableView alloc] initWithFrame:CGRectZero style:UITableViewStyleInsetGrouped];
    _fieldsTable.dataSource = self;
    _fieldsTable.delegate = self;
    _fieldsTable.backgroundColor = UIColor.clearColor;
    [_fieldsTable setContentHuggingPriority:UILayoutPriorityDefaultLow - 50 forAxis:UILayoutConstraintAxisVertical];
    UIButton *add = [self panelButton:@"＋ Thêm trường" action:@selector(addFieldTapped)];
    UIButton *pick = [self panelButton:@"Chọn từ mẫu" action:@selector(pickFieldTapped)];
    UIStackView *buttons = [[UIStackView alloc] initWithArrangedSubviews:@[add, pick]];
    buttons.axis = UILayoutConstraintAxisHorizontal;
    buttons.spacing = 8;
    buttons.distribution = UIStackViewDistributionFillEqually;
    UIStackView *fieldsPanel = [[UIStackView alloc] initWithArrangedSubviews:@[fieldsInfo, buttons, _fieldsTable]];
    fieldsPanel.axis = UILayoutConstraintAxisVertical;
    fieldsPanel.spacing = 8;

    _sampleView = [[APFJSONEditorView alloc] init];
    _sampleView.editable = NO;
    _sampleView.expandTitle = @"Mẫu gốc";
    _sampleView.emptyHint = @"Chưa có response mẫu.";
    _sampleMeta = [[UILabel alloc] init];
    _sampleMeta.font = [UIFont systemFontOfSize:13 weight:UIFontWeightSemibold];
    _sampleMeta.numberOfLines = 0;
    _sampleMeta.textColor = UIColor.secondaryLabelColor;
    UIButton *use = [self panelButton:@"⬇︎ Dùng mẫu này làm bản sửa" action:@selector(useSampleTapped)];
    UIStackView *samplePanel = [[UIStackView alloc] initWithArrangedSubviews:@[_sampleMeta, use, _sampleView]];
    samplePanel.axis = UILayoutConstraintAxisVertical;
    samplePanel.spacing = 8;
    return @[_editor, fieldsPanel, samplePanel];
}

- (UIButton *)panelButton:(NSString *)title action:(SEL)action {
    UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
    [button setTitle:title forState:UIControlStateNormal];
    button.titleLabel.font = [UIFont systemFontOfSize:14 weight:UIFontWeightSemibold];
    button.backgroundColor = UIColor.tertiarySystemFillColor;
    button.layer.cornerRadius = 10;
    [button.heightAnchor constraintEqualToConstant:38].active = YES;
    [button setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisVertical];
    [button addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
    return button;
}

- (void)toolEditorDidLoad {
    self.title = @"Sửa response";
    [self addBottomButton:@"Lấy mẫu mới" primary:NO action:@selector(recaptureTapped)];
    [self addBottomButton:@"Gỡ bản sửa" primary:NO action:@selector(removeBodyTapped)];
    [self addBottomButton:@"Lưu & áp dụng" primary:YES action:@selector(saveTapped)];
    NSDictionary *rule = [self rule];
    BOOL hasFields = ((NSArray *)rule[@"fields"]).count > 0;
    if (APFModifierHasBody(rule)) [_editor setText:rule[@"body"] formatJSON:YES];
    else if (!hasFields) [self fillFromSampleIfPossible];
    _dirty = NO;
    [self renderSample];
    [_fieldsTable reloadData];
    if (hasFields && !APFModifierHasBody(rule)) [self showPanel:1]; else [self showPanel:0];
    __weak typeof(self) weakSelf = self;
    _observer = [[NSNotificationCenter defaultCenter] addObserverForName:APFResponseSampleDidChangeNotification object:nil
        queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        APFResponseModifierEditorController *s = weakSelf;
        if (!s || ![note.userInfo[@"url"] isEqualToString:s.url]) return;
        NSDictionary *r = [s rule];
        if (!APFModifierHasBody(r) && !r[@"fields"] && !s->_dirty) { [s fillFromSampleIfPossible]; s->_dirty = NO; }
        [s renderSample];
        [s refreshState];
    }];
    if (![[APFResponseSampleStore shared] sampleForURL:self.url]) [APFAgentToolBridge sendCommand:@{ @"type": @"json_capture", @"url": self.url }];
}

- (void)fillFromSampleIfPossible {
    NSDictionary *sample = [[APFResponseSampleStore shared] sampleForURL:self.url];
    if ([sample[@"body"] isKindOfClass:NSString.class]) [_editor setText:sample[@"body"] formatJSON:YES];
}

- (void)renderSample {
    NSDictionary *sample = [[APFResponseSampleStore shared] sampleForURL:self.url];
    if (!sample) { _sampleMeta.text = @"Chưa có response mẫu."; [_sampleView setText:@"" formatJSON:NO]; return; }
    NSString *error = [sample[@"error"] isKindOfClass:NSString.class] ? sample[@"error"] : nil;
    NSString *body = [sample[@"body"] isKindOfClass:NSString.class] ? sample[@"body"] : @"";
    _sampleMeta.text = error ?: [NSString stringWithFormat:@"HTTP %ld · %@ · %@ (response gốc, chưa bị sửa)", (long)[sample[@"status"] integerValue],
        [APFJSONTool clockText:sample[@"receivedAt"]], [APFJSONTool sizeText:[body lengthOfBytesUsingEncoding:NSUTF8StringEncoding]]];
    [_sampleView setText:body formatJSON:YES];
}

- (void)refreshState {
    NSDictionary *rule = [self rule];
    BOOL masterOn = [APFModifierConfig()[@"enabled"] boolValue];
    NSDictionary *sample = [[APFResponseSampleStore shared] sampleForURL:self.url];
    NSUInteger savedFields = [rule[@"fields"] isKindOfClass:NSArray.class] ? [(NSArray *)rule[@"fields"] count] : 0;
    BOOL active = masterOn && [rule[@"enabled"] boolValue];
    if (APFModifierHasBody(rule)) {
        [self setStatus:(active ? @"🟢 Đang thay TOÀN BỘ response của URL này bằng bản sửa." :
            @"⚪️ Đã lưu bản sửa toàn bộ response nhưng đang tắt (công tắc tổng hoặc công tắc URL).") color:(active ? UIColor.systemGreenColor : UIColor.secondaryLabelColor) busy:NO];
    } else if (savedFields) {
        [self setStatus:(active ? [NSString stringWithFormat:@"🟢 Đang sửa %lu trường trên response thật; phần còn lại giữ nguyên.", (unsigned long)savedFields] :
            [NSString stringWithFormat:@"⚪️ Đã lưu %lu trường nhưng đang tắt (công tắc tổng hoặc công tắc URL).", (unsigned long)savedFields]) color:(active ? UIColor.systemGreenColor : UIColor.secondaryLabelColor) busy:NO];
    } else if (sample) {
        [self setStatus:(_mode == 1 ? @"✓ Đã có response mẫu. Thêm các trường cần sửa rồi bấm “Lưu & áp dụng”." :
            @"✓ Đã có response mẫu. Sửa nội dung rồi bấm “Lưu & áp dụng”.") color:UIColor.systemGreenColor busy:NO];
    } else if (![APFAgentToolBridge isAttached]) {
        [self setStatus:@"Chưa Attach/Spawn Foody — chưa thể nhận response mẫu (vẫn nhập trường thủ công được)." color:UIColor.systemOrangeColor busy:NO];
    } else {
        [self setStatus:@"Đang chờ response mẫu — hãy thao tác trong app để app nhận response của đúng URL này." color:UIColor.systemOrangeColor busy:YES];
    }
}

- (void)useSampleTapped {
    NSDictionary *sample = [[APFResponseSampleStore shared] sampleForURL:self.url];
    if (![sample[@"body"] isKindOfClass:NSString.class]) { [self showAlert:@"Chưa có mẫu" message:@"App chưa nhận response nào của URL này."]; return; }
    [_editor setText:sample[@"body"] formatJSON:YES];
    _dirty = YES;
    [self showPanel:0];
}

- (void)recaptureTapped {
    if (![APFAgentToolBridge sendCommand:@{ @"type": @"json_capture", @"url": self.url }]) {
        [self showAlert:@"Không gửi được" message:@"Chưa Attach/Spawn Foody."];
        return;
    }
    [self setStatus:@"Đang chờ response gốc kế tiếp từ app…" color:UIColor.systemBlueColor busy:YES];
}

- (void)removeBodyTapped {
    NSDictionary *rule = [self rule];
    if (!APFModifierHasBody(rule) && ![rule[@"fields"] count]) { [self showAlert:@"Không có bản sửa" message:@"URL này chưa có bản sửa nào đang lưu."]; return; }
    __weak typeof(self) weakSelf = self;
    [self confirmTitle:@"Gỡ bản sửa?" message:@"Response của URL này sẽ được giữ nguyên như server trả về (cả bản sửa toàn bộ lẫn các trường đã lưu)." actionTitle:@"Gỡ" destructive:YES handler:^{
        APFResponseModifierEditorController *s = weakSelf;
        if (!s) return;
        NSInteger index = APFModifierIndexOfRule(s.ruleId);
        if (index < 0) return;
        APFModifierUpdate(^(__unused NSMutableDictionary *config, NSMutableArray *rules) {
            NSMutableDictionary *r = rules[index];
            [r removeObjectForKey:@"body"];
            [r removeObjectForKey:@"fields"];
        });
        [s->_fields removeAllObjects];
        [s->_fieldsTable reloadData];
        [s refreshState];
    }];
}

#pragma mark Save

- (void)saveTapped {
    [self.view endEditing:YES];
    if (_mode == 1) [self saveFields]; else [self saveFullBody];
}

- (void)saveFullBody {
    NSString *text = _editor.text;
    NSString *trimmed = [text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (!trimmed.length) { [self showAlert:@"Nội dung trống" message:@"Hãy nhập response cần trả về, hoặc dùng “Gỡ bản sửa” để giữ response gốc."]; return; }
    BOOL jsonLike = [APFJSONTool looksLikeJSON:trimmed];
    NSString *body = text;
    if (jsonLike && ![APFJSONTool validationError:text]) {
        NSString *compact = [APFJSONTool reformat:text pretty:NO];
        if (compact) body = compact;
    }
    if ([body lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > APFModifierMaxBodyBytes) {
        [self showAlert:@"Quá lớn" message:@"Bản sửa lớn hơn 1 MB nên không thể lưu."];
        return;
    }
    __weak typeof(self) weakSelf = self;
    void (^commit)(void) = ^{
        [weakSelf persistWithConfirmation:^(NSMutableDictionary *rule) { rule[@"body"] = body; [rule removeObjectForKey:@"fields"]; }
                        replacingExisting:[((NSArray *)[weakSelf rule][@"fields"]) count] > 0
                              existingText:@"Các trường đã lưu sẽ bị thay bằng bản sửa toàn bộ response."];
    };
    void (^checkPick)(void) = ^{
        APFResponseModifierEditorController *s = weakSelf;
        if (!s) return;
        if ([APFJSONTool isPickURL:s.url]) {
            [s confirmTitle:@"Đây là endpoint PICK" message:@"Thay response PICK làm AutoPick hiểu sai kết quả nhận đơn thật (có thể báo thành công khi chưa nhận được đơn). Tiếp tục?"
                actionTitle:@"Vẫn lưu" destructive:YES handler:commit];
        } else commit();
    };
    NSString *error = jsonLike ? [APFJSONTool validationError:text] : nil;
    if (error || !jsonLike) {
        NSString *message = error ? [NSString stringWithFormat:@"JSON chưa hợp lệ: %@\n\nApp có thể lỗi khi đọc response. Vẫn lưu?", error]
                                  : @"Nội dung không phải JSON (không bắt đầu bằng { hoặc [). Vẫn lưu?";
        [self confirmTitle:@"Kiểm tra nội dung" message:message actionTitle:@"Vẫn lưu" destructive:YES handler:checkPick];
    } else checkPick();
}

- (void)saveFields {
    if (!_fields.count) { [self showAlert:@"Chưa có trường nào" message:@"Hãy thêm ít nhất một trường, hoặc dùng “Gỡ bản sửa” để giữ response gốc."]; return; }
    for (NSDictionary *field in _fields) {
        NSString *problem = APFFieldValidation(field);
        if (problem) { [self showAlert:@"Trường chưa hợp lệ" message:problem]; return; }
    }
    NSMutableArray *saved = [NSMutableArray array];
    for (NSDictionary *field in _fields) {
        [saved addObject:@{ @"key": APFTrim(field[@"key"]), @"type": field[@"type"] ?: @"text", @"value": field[@"value"] ?: @"" }];
    }
    __weak typeof(self) weakSelf = self;
    void (^commit)(void) = ^{
        [weakSelf persistWithConfirmation:^(NSMutableDictionary *rule) { rule[@"fields"] = saved; [rule removeObjectForKey:@"body"]; }
                        replacingExisting:APFModifierHasBody([weakSelf rule])
                              existingText:@"Bản sửa toàn bộ response đang lưu sẽ bị thay bằng các trường này."];
    };
    if ([APFJSONTool isPickURL:self.url]) {
        [self confirmTitle:@"Đây là endpoint PICK" message:@"Sửa trường trong response PICK có thể làm AutoPick hiểu sai kết quả nhận đơn thật. Tiếp tục?"
            actionTitle:@"Vẫn lưu" destructive:YES handler:commit];
    } else commit();
}

// existingText: warns before one editing style replaces the other (a rule keeps either a full body or fields).
- (void)persistWithConfirmation:(void (^)(NSMutableDictionary *rule))mutation replacingExisting:(BOOL)replacing existingText:(NSString *)existingText {
    __weak typeof(self) weakSelf = self;
    void (^proceed)(void) = ^{ [weakSelf persistMutation:mutation]; };
    if (replacing) [self confirmTitle:@"Thay kiểu sửa đang lưu?" message:existingText actionTitle:@"Thay" destructive:YES handler:proceed];
    else proceed();
}

- (void)persistMutation:(void (^)(NSMutableDictionary *rule))mutation {
    NSInteger index = APFModifierIndexOfRule(self.ruleId);
    if (index < 0) { [self showAlert:@"Không tìm thấy URL" message:@"Cấu hình của URL này đã bị xóa."]; return; }
    BOOL masterOn = [APFModifierConfig()[@"enabled"] boolValue];
    void (^save)(BOOL) = ^(BOOL enableMaster) {
        APFModifierUpdate(^(NSMutableDictionary *config, NSMutableArray *rules) {
            NSMutableDictionary *rule = rules[index];
            mutation(rule);
            rule[@"enabled"] = @YES;
            if (enableMaster) config[@"enabled"] = @YES;
        });
        self->_dirty = NO;
        [self refreshState];
    };
    if (masterOn) { save(NO); return; }
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"Công tắc tổng đang tắt"
        message:@"Bật JSON Response Modifier để bản sửa có hiệu lực ngay?" preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"Bật & áp dụng" style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *a) { save(YES); }]];
    [alert addAction:[UIAlertAction actionWithTitle:@"Chỉ lưu" style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *a) { save(NO); }]];
    [self presentViewController:alert animated:YES completion:nil];
}

#pragma mark Fields list

- (NSInteger)numberOfSectionsInTableView:(UITableView *)tableView { return 1; }

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section { return _fields.count ? (NSInteger)_fields.count : 1; }

- (NSString *)tableView:(UITableView *)tableView titleForHeaderInSection:(NSInteger)section {
    return _fields.count ? [NSString stringWithFormat:@"%lu trường sẽ bị ghi đè", (unsigned long)_fields.count] : nil;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
    UITableViewCell *cell = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleSubtitle reuseIdentifier:nil];
    if (!_fields.count) {
        cell.selectionStyle = UITableViewCellSelectionStyleNone;
        cell.textLabel.text = @"Chưa có trường nào";
        cell.textLabel.textColor = UIColor.secondaryLabelColor;
        cell.detailTextLabel.text = @"Bấm “＋ Thêm trường” hoặc “Chọn từ mẫu”.";
        cell.detailTextLabel.font = [UIFont systemFontOfSize:12];
        cell.detailTextLabel.textColor = UIColor.tertiaryLabelColor;
        return cell;
    }
    NSDictionary *field = _fields[indexPath.row];
    cell.textLabel.text = field[@"key"];
    cell.textLabel.font = [UIFont monospacedSystemFontOfSize:12.5 weight:UIFontWeightSemibold];
    cell.textLabel.numberOfLines = 2;
    cell.textLabel.lineBreakMode = NSLineBreakByCharWrapping;
    NSString *value = APFFieldDisplayValue(field[@"type"], field[@"value"]);
    if (value.length > 120) value = [[value substringToIndex:120] stringByAppendingString:@"…"];
    cell.detailTextLabel.text = [NSString stringWithFormat:@"%@ → %@", APFFieldTypeLabel(field[@"type"]), value];
    cell.detailTextLabel.font = [UIFont monospacedSystemFontOfSize:12 weight:UIFontWeightRegular];
    cell.detailTextLabel.numberOfLines = 3;
    cell.detailTextLabel.textColor = APFFieldValidation(field) ? UIColor.systemRedColor : UIColor.systemBlueColor;
    cell.accessoryType = UITableViewCellAccessoryDisclosureIndicator;
    return cell;
}

- (BOOL)tableView:(UITableView *)tableView canEditRowAtIndexPath:(NSIndexPath *)indexPath { return _fields.count > 0; }

- (void)tableView:(UITableView *)tableView commitEditingStyle:(UITableViewCellEditingStyle)editingStyle forRowAtIndexPath:(NSIndexPath *)indexPath {
    if (editingStyle != UITableViewCellEditingStyleDelete || indexPath.row >= (NSInteger)_fields.count) return;
    [_fields removeObjectAtIndex:indexPath.row];
    [_fieldsTable reloadData];
}

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)indexPath {
    [tableView deselectRowAtIndexPath:indexPath animated:YES];
    if (!_fields.count || indexPath.row >= (NSInteger)_fields.count) return;
    NSDictionary *field = _fields[indexPath.row];
    [self presentFieldAlertAtIndex:indexPath.row key:field[@"key"] valueInput:APFFieldDisplayValue(field[@"type"], field[@"value"])];
}

- (void)addFieldTapped { [self presentFieldAlertAtIndex:-1 key:@"" valueInput:@""]; }

- (void)pickFieldTapped {
    NSDictionary *sample = [[APFResponseSampleStore shared] sampleForURL:self.url];
    NSString *source = [sample[@"body"] isKindOfClass:NSString.class] ? sample[@"body"] : nil;
    if (!source.length && [APFJSONTool looksLikeJSON:_editor.text] && ![APFJSONTool validationError:_editor.text]) source = _editor.text;
    if (!source.length) { [self showAlert:@"Chưa có JSON mẫu" message:@"Hãy thao tác trong app để app nhận response của URL này (hoặc dán JSON vào tab “Cả response”), rồi chọn lại."]; return; }
    __weak typeof(self) weakSelf = self;
    APFFieldPickerController *picker = [[APFFieldPickerController alloc] initWithJSONText:source onPick:^(NSString *path, NSString *type, NSString *value) {
        [weakSelf presentFieldAlertAtIndex:-1 key:path valueInput:APFFieldDisplayValue(type, value)];
    }];
    [self.navigationController pushViewController:picker animated:YES];
}

// index < 0 adds a field. A field with the same path is replaced instead of duplicated.
- (void)presentFieldAlertAtIndex:(NSInteger)index key:(NSString *)key valueInput:(NSString *)valueInput {
    BOOL editing = index >= 0;
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:(editing ? @"Sửa trường" : @"Thêm trường")
        message:@"Giá trị: 123 = số · \"123\" = chữ · true/false · null · {…} hoặc […] = JSON. Chữ thông thường không cần dấu nháy."
        preferredStyle:UIAlertControllerStyleAlert];
    [alert addTextFieldWithConfigurationHandler:^(UITextField *field) {
        field.placeholder = @"Đường dẫn, vd: data.orders.0.fee";
        field.text = key;
        field.autocapitalizationType = UITextAutocapitalizationTypeNone;
        field.autocorrectionType = UITextAutocorrectionTypeNo;
        field.clearButtonMode = UITextFieldViewModeWhileEditing;
        field.font = [UIFont monospacedSystemFontOfSize:13 weight:UIFontWeightRegular];
    }];
    [alert addTextFieldWithConfigurationHandler:^(UITextField *field) {
        field.placeholder = @"Giá trị mới";
        field.text = valueInput;
        field.autocapitalizationType = UITextAutocapitalizationTypeNone;
        field.autocorrectionType = UITextAutocorrectionTypeNo;
        field.smartQuotesType = UITextSmartQuotesTypeNo;
        field.smartDashesType = UITextSmartDashesTypeNo;
        field.clearButtonMode = UITextFieldViewModeWhileEditing;
        field.font = [UIFont monospacedSystemFontOfSize:13 weight:UIFontWeightRegular];
    }];
    [alert addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    __weak typeof(self) weakSelf = self;
    [alert addAction:[UIAlertAction actionWithTitle:@"Lưu" style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *a) {
        [weakSelf commitFieldAtIndex:index key:alert.textFields[0].text input:alert.textFields[1].text];
    }]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)commitFieldAtIndex:(NSInteger)index key:(NSString *)rawKey input:(NSString *)input {
    NSString *key = APFTrim(rawKey);
    if (!APFFieldPathOK(key)) { [self showAlert:@"Đường dẫn không hợp lệ" message:@"Nhập các khóa cách nhau bằng dấu chấm, vd: data.orders.0.fee. Không để đoạn trống."]; return; }
    NSString *type = nil, *value = nil;
    NSString *error = APFFieldParseInput(input, &type, &value);
    if (error) { [self showAlert:@"Giá trị không hợp lệ" message:error]; return; }
    NSMutableDictionary *field = [@{ @"key": key, @"type": type, @"value": value ?: @"" } mutableCopy];
    NSInteger duplicate = -1;
    for (NSInteger i = 0; i < (NSInteger)_fields.count; i++) if (i != index && [_fields[i][@"key"] isEqualToString:key]) { duplicate = i; break; }
    if (index >= 0 && index < (NSInteger)_fields.count) {
        _fields[index] = field;
        if (duplicate >= 0) [_fields removeObjectAtIndex:duplicate];
    } else if (duplicate >= 0) {
        _fields[duplicate] = field;
    } else {
        [_fields addObject:field];
    }
    [_fieldsTable reloadData];
    [self showPanel:1];
}

@end

#pragma mark - List

@implementation APFJSONModifierController {
    id _observer;
}

- (instancetype)init {
    return [super initWithStyle:UITableViewStyleInsetGrouped];
}

- (void)dealloc {
    if (_observer) [[NSNotificationCenter defaultCenter] removeObserver:_observer];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.title = @"JSON Response Modifier";
    self.tableView.backgroundColor = UIColor.systemGroupedBackgroundColor;
    [APFResponseSampleStore shared];
    __weak typeof(self) weakSelf = self;
    _observer = [[NSNotificationCenter defaultCenter] addObserverForName:APFResponseSampleDidChangeNotification object:nil
        queue:NSOperationQueue.mainQueue usingBlock:^(__unused NSNotification *note) { [weakSelf.tableView reloadData]; }];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    if (self.navigationController.presentingViewController && self.navigationController.viewControllers.firstObject == self) {
        self.navigationItem.leftBarButtonItem = [[UIBarButtonItem alloc] initWithBarButtonSystemItem:UIBarButtonSystemItemClose
            target:self action:@selector(closeTapped)];
    }
    for (NSDictionary *rule in APFModifierRules()) {
        NSString *url = rule[@"url"];
        if (url.length && ![[APFResponseSampleStore shared] sampleForURL:url]) {
            [APFAgentToolBridge sendCommand:@{ @"type": @"json_capture", @"url": url }];
        }
    }
    [self.tableView reloadData];
}

- (void)closeTapped { [self dismissViewControllerAnimated:YES completion:nil]; }

- (NSInteger)numberOfSectionsInTableView:(UITableView *)tableView { return 3; }

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    if (section == 0) return 1;
    if (section == 1) return APFModifierRules().count ? (NSInteger)APFModifierRules().count : 1;
    return 2;
}

- (NSString *)tableView:(UITableView *)tableView titleForHeaderInSection:(NSInteger)section {
    return section == 1 ? @"URL được sửa response" : nil;
}

- (NSString *)tableView:(UITableView *)tableView titleForFooterInSection:(NSInteger)section {
    if (section == 0) return @"Thêm URL → thao tác trong app để app nhận response → sửa TOÀN BỘ response hoặc chỉ sửa TỪNG TRƯỜNG → Lưu & áp dụng. Kiểu toàn bộ thay hẳn response; kiểu từng trường chỉ ghi đè các trường đã chọn trên dữ liệu thật. HTTP status và header giữ nguyên.";
    if (section == 2) return @"Khớp chính xác toàn bộ URL (gồm query), áp dụng cho mọi URL/endpoint trong tiến trình Foody. Vuốt trái một URL để xóa.";
    return nil;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
    UITableViewCell *cell = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleSubtitle reuseIdentifier:nil];
    if (indexPath.section == 0) {
        cell.selectionStyle = UITableViewCellSelectionStyleNone;
        cell.textLabel.text = @"Bật JSON Response Modifier";
        cell.textLabel.font = [UIFont systemFontOfSize:15 weight:UIFontWeightSemibold];
        cell.detailTextLabel.text = @"Công tắc tổng. Khi tắt, mọi response giữ nguyên.";
        cell.detailTextLabel.font = [UIFont systemFontOfSize:11];
        cell.detailTextLabel.textColor = UIColor.secondaryLabelColor;
        UISwitch *toggle = [[UISwitch alloc] init];
        toggle.on = [APFModifierConfig()[@"enabled"] boolValue];
        toggle.tag = -100;
        toggle.accessibilityIdentifier = @"jsonModifierEnabled";
        [toggle addTarget:self action:@selector(switchChanged:) forControlEvents:UIControlEventValueChanged];
        cell.accessoryView = toggle;
        return cell;
    }
    if (indexPath.section == 1) {
        NSArray *rules = APFModifierRules();
        if (!rules.count) {
            cell.selectionStyle = UITableViewCellSelectionStyleNone;
            cell.textLabel.text = @"Chưa có URL nào";
            cell.textLabel.textColor = UIColor.secondaryLabelColor;
            return cell;
        }
        NSDictionary *rule = rules[indexPath.row];
        BOOL on = [rule[@"enabled"] boolValue];
        cell.textLabel.text = rule[@"url"];
        cell.textLabel.font = [UIFont monospacedSystemFontOfSize:11.5 weight:UIFontWeightMedium];
        cell.textLabel.numberOfLines = 3;
        cell.textLabel.lineBreakMode = NSLineBreakByCharWrapping;
        NSString *state;
        UIColor *color = UIColor.secondaryLabelColor;
        if (APFModifierHasBody(rule)) {
            NSUInteger bytes = [rule[@"body"] lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
            state = on ? [NSString stringWithFormat:@"🟢 Đang thay response · %@", [APFJSONTool sizeText:bytes]] : @"⚪️ Có bản sửa · đang tắt";
            if (on) color = UIColor.systemGreenColor;
        } else if ([rule[@"fields"] count]) {
            NSUInteger n = [rule[@"fields"] count];
            state = on ? [NSString stringWithFormat:@"🟢 Đang sửa %lu trường · phần còn lại giữ nguyên", (unsigned long)n] : [NSString stringWithFormat:@"⚪️ Có %lu trường đã lưu · đang tắt", (unsigned long)n];
            if (on) color = UIColor.systemGreenColor;
        } else if ([[APFResponseSampleStore shared] sampleForURL:rule[@"url"]]) {
            state = @"✓ Đã có response mẫu · chạm để sửa";
            color = UIColor.systemBlueColor;
        } else {
            state = [APFAgentToolBridge isAttached] ? @"⏳ Đang chờ response mẫu từ app…" : @"Chưa attach";
            if ([APFAgentToolBridge isAttached]) color = UIColor.systemOrangeColor;
        }
        cell.detailTextLabel.text = state;
        cell.detailTextLabel.textColor = color;
        cell.detailTextLabel.font = [UIFont systemFontOfSize:12];
        UISwitch *toggle = [[UISwitch alloc] init];
        toggle.on = on;
        toggle.tag = indexPath.row;
        [toggle addTarget:self action:@selector(switchChanged:) forControlEvents:UIControlEventValueChanged];
        cell.accessoryView = toggle;
        return cell;
    }
    cell.textLabel.font = [UIFont systemFontOfSize:15 weight:UIFontWeightSemibold];
    cell.textLabel.textColor = UIColor.systemBlueColor;
    cell.textLabel.text = indexPath.row == 0 ? @"＋ Thêm URL" : @"＋ Chọn từ URL app vừa nhận";
    return cell;
}

- (BOOL)tableView:(UITableView *)tableView canEditRowAtIndexPath:(NSIndexPath *)indexPath {
    return indexPath.section == 1 && APFModifierRules().count > 0;
}

- (void)tableView:(UITableView *)tableView commitEditingStyle:(UITableViewCellEditingStyle)editingStyle forRowAtIndexPath:(NSIndexPath *)indexPath {
    if (editingStyle != UITableViewCellEditingStyleDelete || indexPath.section != 1 || indexPath.row >= (NSInteger)APFModifierRules().count) return;
    NSString *ruleId = APFModifierRules()[indexPath.row][@"id"];
    NSString *url = APFModifierRules()[indexPath.row][@"url"];
    UIAlertController *confirm = [UIAlertController alertControllerWithTitle:@"Xóa URL?"
        message:[NSString stringWithFormat:@"Bản sửa response của URL này sẽ bị xóa:\n%@", url] preferredStyle:UIAlertControllerStyleAlert];
    [confirm addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    __weak typeof(self) weakSelf = self;
    [confirm addAction:[UIAlertAction actionWithTitle:@"Xóa" style:UIAlertActionStyleDestructive handler:^(__unused UIAlertAction *a) {
        NSInteger index = APFModifierIndexOfRule(ruleId);
        if (index < 0) return;
        APFModifierUpdate(^(__unused NSMutableDictionary *config, NSMutableArray *rules) { [rules removeObjectAtIndex:index]; });
        [weakSelf.tableView reloadData];
    }]];
    [self presentViewController:confirm animated:YES completion:nil];
}

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)indexPath {
    [tableView deselectRowAtIndexPath:indexPath animated:YES];
    if (indexPath.section == 1 && indexPath.row < (NSInteger)APFModifierRules().count) {
        NSDictionary *rule = APFModifierRules()[indexPath.row];
        APFResponseModifierEditorController *editor = [[APFResponseModifierEditorController alloc] init];
        editor.ruleId = rule[@"id"];
        editor.url = rule[@"url"];
        [self.navigationController pushViewController:editor animated:YES];
    } else if (indexPath.section == 2 && indexPath.row == 0) {
        [self promptForURL];
    } else if (indexPath.section == 2 && indexPath.row == 1) {
        __weak typeof(self) weakSelf = self;
        APFRecentURLPicker *picker = [[APFRecentURLPicker alloc] initWithKind:@"response" onSelect:^(NSString *url) { [weakSelf addURL:url]; }];
        [self.navigationController pushViewController:picker animated:YES];
    }
}

- (void)switchChanged:(UISwitch *)sender {
    if (sender.tag == -100) {
        BOOL on = sender.on;
        APFModifierUpdate(^(NSMutableDictionary *config, __unused NSMutableArray *rules) { config[@"enabled"] = @(on); });
    } else {
        NSInteger index = sender.tag;
        if (index < 0 || index >= (NSInteger)APFModifierRules().count) return;
        BOOL on = sender.on;
        APFModifierUpdate(^(__unused NSMutableDictionary *config, NSMutableArray *rules) { rules[index][@"enabled"] = @(on); });
    }
    [self.tableView reloadData];
}

- (void)promptForURL {
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"Thêm URL"
        message:@"Nhập URL đầy đủ, khớp chính xác từng ký tự (gồm query). Sau đó thao tác trong app để app nhận response của URL này."
        preferredStyle:UIAlertControllerStyleAlert];
    [alert addTextFieldWithConfigurationHandler:^(UITextField *field) {
        field.placeholder = @"https://example.com/api/orders?page=1";
        field.keyboardType = UIKeyboardTypeURL;
        field.autocapitalizationType = UITextAutocapitalizationTypeNone;
        field.autocorrectionType = UITextAutocorrectionTypeNo;
        field.clearButtonMode = UITextFieldViewModeWhileEditing;
    }];
    [alert addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    __weak typeof(self) weakSelf = self;
    [alert addAction:[UIAlertAction actionWithTitle:@"Thêm" style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *a) {
        [weakSelf addURL:[alert.textFields.firstObject.text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]];
    }]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)addURL:(NSString *)value {
    NSString *url = [value isKindOfClass:NSString.class] ? [value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet] : @"";
    NSString *problem = nil;
    if (![APFJSONTool isValidHTTPURL:url]) problem = @"URL không hợp lệ. Hãy nhập URL đầy đủ bắt đầu bằng http:// hoặc https://.";
    else for (NSDictionary *rule in APFModifierRules()) if ([rule[@"url"] isEqualToString:url]) problem = @"URL này đã có trong danh sách.";
    if (problem) {
        UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"Không thêm được" message:problem preferredStyle:UIAlertControllerStyleAlert];
        [alert addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleDefault handler:nil]];
        [self presentViewController:alert animated:YES completion:nil];
        return;
    }
    NSString *ruleId = [[NSUUID UUID] UUIDString];
    APFModifierUpdate(^(__unused NSMutableDictionary *config, NSMutableArray *rules) {
        [rules addObject:[@{ @"id": ruleId, @"url": url, @"enabled": @YES } mutableCopy]];
    });
    [self.tableView reloadData];
    [APFAgentToolBridge sendCommand:@{ @"type": @"json_capture", @"url": url }];
}

@end
