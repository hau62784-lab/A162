#import "APFBlockedURLController.h"
#import "APFPrefs.h"

static NSString *APFBlockedURLTrim(NSString *value) {
    return [value isKindOfClass:NSString.class]
        ? [value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet] : @"";
}

static BOOL APFBlockedURLValid(NSString *value) {
    if (![value isKindOfClass:NSString.class] || value.length == 0) return NO;
    NSURLComponents *parts = [NSURLComponents componentsWithString:value];
    NSString *scheme = parts.scheme.lowercaseString;
    return parts != nil && ([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"]) && parts.host.length > 0;
}

@implementation APFBlockedURLController {
    NSMutableArray<NSString *> *_urls;
}

- (instancetype)init {
    return [super initWithStyle:UITableViewStyleInsetGrouped];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.title = @"Chặn URL";
    self.tableView.backgroundColor = UIColor.systemGroupedBackgroundColor;
    self.tableView.keyboardDismissMode = UIScrollViewKeyboardDismissModeOnDrag;
    [self loadURLs];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    if (self.navigationController.presentingViewController) {
        self.navigationItem.leftBarButtonItem = [[UIBarButtonItem alloc] initWithBarButtonSystemItem:UIBarButtonSystemItemClose
            target:self action:@selector(closeTapped)];
    }
}

- (void)closeTapped {
    [self dismissViewControllerAnimated:YES completion:nil];
}

- (void)loadURLs {
    NSArray *stored = [APFPrefs shared].blockedURLs;
    NSMutableArray *urls = [NSMutableArray array];
    if ([stored isKindOfClass:NSArray.class]) {
        for (id value in stored) if ([value isKindOfClass:NSString.class] && [(NSString *)value length]) [urls addObject:value];
    }
    _urls = urls;
}

- (void)persist {
    APFPrefs *prefs = [APFPrefs shared];
    prefs.blockedURLs = [_urls copy];
    // Keep the legacy single-URL key coherent with the first list entry.
    prefs.blockedURL = _urls.firstObject ?: @"";
    [prefs save];   // Hot Reload: posts APFPrefsDidChangeNotification; an attached agent gets it immediately.
}

#pragma mark Table data

- (NSInteger)numberOfSectionsInTableView:(UITableView *)tableView {
    return 1;
}

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    return (NSInteger)_urls.count + 1;
}

- (NSString *)tableView:(UITableView *)tableView titleForFooterInSection:(NSInteger)section {
    return _urls.count
        ? [NSString stringWithFormat:@"Đang chặn %lu URL. Mỗi dòng chặn đúng một URL đầy đủ (gồm query). Chạm vào URL để sửa hoặc xóa; thay đổi áp dụng ngay khi agent đang attach.", (unsigned long)_urls.count]
        : @"Chưa có URL nào bị chặn. Mỗi dòng chặn đúng một URL đầy đủ (gồm query); không khớp theo tên miền hay tiền tố.";
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
    UITableViewCell *cell = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleSubtitle reuseIdentifier:nil];
    cell.textLabel.font = [UIFont monospacedSystemFontOfSize:12 weight:UIFontWeightMedium];
    cell.textLabel.numberOfLines = 2;
    cell.textLabel.lineBreakMode = NSLineBreakByCharWrapping;
    if (indexPath.row >= (NSInteger)_urls.count) {
        cell.textLabel.text = @"＋ Thêm URL chặn";
        cell.textLabel.font = [UIFont systemFontOfSize:15 weight:UIFontWeightSemibold];
        cell.textLabel.textColor = UIColor.systemBlueColor;
        cell.detailTextLabel.text = nil;
        cell.accessoryType = UITableViewCellAccessoryNone;
        cell.accessibilityIdentifier = @"blockedURLAdd";
        return cell;
    }
    cell.textLabel.text = _urls[indexPath.row];
    cell.detailTextLabel.text = @"Đang chặn · khớp chính xác";
    cell.detailTextLabel.font = [UIFont systemFontOfSize:11 weight:UIFontWeightRegular];
    cell.detailTextLabel.textColor = UIColor.systemGreenColor;
    cell.accessoryType = UITableViewCellAccessoryDisclosureIndicator;
    cell.accessibilityIdentifier = [NSString stringWithFormat:@"blockedURL-%ld", (long)indexPath.row];
    return cell;
}

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)indexPath {
    [tableView deselectRowAtIndexPath:indexPath animated:YES];
    if (indexPath.row >= (NSInteger)_urls.count) {
        [self promptForURLAtIndex:-1];
        return;
    }
    NSInteger index = indexPath.row;
    NSString *url = _urls[index];
    UIAlertController *sheet = [UIAlertController alertControllerWithTitle:url
        message:@"Sửa URL này hoặc xóa khỏi danh sách chặn."
        preferredStyle:UIAlertControllerStyleActionSheet];
    __weak typeof(self) weakSelf = self;
    [sheet addAction:[UIAlertAction actionWithTitle:@"Sửa URL" style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *action) {
        [weakSelf promptForURLAtIndex:index];
    }]];
    [sheet addAction:[UIAlertAction actionWithTitle:@"Xóa URL" style:UIAlertActionStyleDestructive handler:^(__unused UIAlertAction *action) {
        [weakSelf removeURLAtIndex:index];
    }]];
    [sheet addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    sheet.popoverPresentationController.sourceView = [tableView cellForRowAtIndexPath:indexPath];
    sheet.popoverPresentationController.sourceRect = [tableView cellForRowAtIndexPath:indexPath].bounds;
    [self presentViewController:sheet animated:YES completion:nil];
}

#pragma mark Actions

- (void)promptForURLAtIndex:(NSInteger)index {
    BOOL editing = index >= 0 && index < (NSInteger)_urls.count;
    NSString *initial = editing ? _urls[index] : @"";
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:(editing ? @"Sửa URL chặn" : @"Thêm URL chặn")
        message:@"Nhập URL HTTP/HTTPS đầy đủ. Chặn đúng URL này, gồm cả query parameters."
        preferredStyle:UIAlertControllerStyleAlert];
    [alert addTextFieldWithConfigurationHandler:^(UITextField *field) {
        field.text = initial;
        field.placeholder = @"https://example.com/api/orders?status=1";
        field.keyboardType = UIKeyboardTypeURL;
        field.autocapitalizationType = UITextAutocapitalizationTypeNone;
        field.autocorrectionType = UITextAutocorrectionTypeNo;
        field.clearButtonMode = UITextFieldViewModeWhileEditing;
    }];
    [alert addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    __weak typeof(self) weakSelf = self;
    [alert addAction:[UIAlertAction actionWithTitle:@"Lưu" style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *action) {
        NSString *value = APFBlockedURLTrim(alert.textFields.firstObject.text);
        if (!APFBlockedURLValid(value)) {
            [weakSelf showValidation:@"URL không hợp lệ. Hãy nhập URL đầy đủ bắt đầu bằng http:// hoặc https://."];
            return;
        }
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) return;
        for (NSInteger i = 0; i < (NSInteger)strongSelf->_urls.count; i++) {
            if (i == index) continue;
            if ([strongSelf->_urls[i] isEqualToString:value]) {
                [strongSelf showValidation:@"URL này đã có trong danh sách chặn."];
                return;
            }
        }
        if (editing) strongSelf->_urls[index] = value;
        else [strongSelf->_urls addObject:value];
        [strongSelf persist];
        [strongSelf.tableView reloadData];
    }]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)removeURLAtIndex:(NSInteger)index {
    if (index < 0 || index >= (NSInteger)_urls.count) return;
    NSString *url = _urls[index];
    UIAlertController *confirm = [UIAlertController alertControllerWithTitle:@"Bỏ chặn URL?"
        message:url preferredStyle:UIAlertControllerStyleAlert];
    [confirm addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    __weak typeof(self) weakSelf = self;
    [confirm addAction:[UIAlertAction actionWithTitle:@"Bỏ chặn" style:UIAlertActionStyleDestructive handler:^(__unused UIAlertAction *action) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf || index >= (NSInteger)strongSelf->_urls.count) return;
        [strongSelf->_urls removeObjectAtIndex:index];
        [strongSelf persist];
        [strongSelf.tableView reloadData];
    }]];
    [self presentViewController:confirm animated:YES completion:nil];
}

- (void)showValidation:(NSString *)message {
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"URL không hợp lệ"
        message:message preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleDefault handler:nil]];
    [self presentViewController:alert animated:YES completion:nil];
}

@end
