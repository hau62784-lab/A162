#import <math.h>
#import "APFMainTabController.h"
#import "APFCompactCheck.h"
#import "APFClassicHeroView.h"
#import "TestViewController.h"
#import "APFLogViewerController.h"
#import "APFMenu.h"
#import "APFPrefs.h"
#import "APFOperationMonitor.h"
#import "APFOperationMonitorViewController.h"
#import "APFJSONModifierController.h"
#import "APFRequestHookController.h"
#import "APFBlockedURLController.h"

// Full-card touch target; decorative subviews never intercept touches.
@interface APFSettingsNavCard : UIControl
@end
@implementation APFSettingsNavCard
- (void)setHighlighted:(BOOL)highlighted {
    [super setHighlighted:highlighted];
    self.backgroundColor=highlighted?[UIColor.systemBlueColor colorWithAlphaComponent:.12]:UIColor.clearColor;
}
@end

@interface APFSettingsScrollView : UIScrollView
@end
@implementation APFSettingsScrollView
- (BOOL)touchesShouldCancelInContentView:(UIView *)view {
    if ([view isKindOfClass:APFSettingsNavCard.class]) return YES;
    return [super touchesShouldCancelInContentView:view];
}
@end

@interface APFSettingsPageController : UIViewController
@property(nonatomic,assign) NSInteger mode;
@property(nonatomic,strong) UIScrollView *scroll;
@property(nonatomic,strong) UIStackView *stack;
@property(nonatomic,strong) NSString *profileKey;
@property(nonatomic,assign) NSInteger settingsSection; // -1 = hub, 0 = filters, 1 = operations, 2 = notifications, 3 = data, 4 = network
@property(nonatomic,strong) UISegmentedControl *appearanceControl;
- (instancetype)initWithMode:(NSInteger)mode;
- (void)selectSettingsSection:(NSInteger)section;
@end

// Keep Build149's tab bar, titles, colors and navigation hierarchy unchanged.
// Only animate the change of visible controller (no snapshots / reload).
@interface APFClassicTabAnimator : NSObject <UIViewControllerAnimatedTransitioning>
@property(nonatomic,assign) CGFloat direction;
@end
@implementation APFClassicTabAnimator
- (NSTimeInterval)transitionDuration:(id<UIViewControllerContextTransitioning>)context {
    return .20;
}
- (void)animateTransition:(id<UIViewControllerContextTransitioning>)context {
    UIViewController *destination=[context viewControllerForKey:UITransitionContextToViewControllerKey];
    UIView *oldView=[context viewForKey:UITransitionContextFromViewKey];
    UIView *newView=[context viewForKey:UITransitionContextToViewKey];
    newView.frame=[context finalFrameForViewController:destination];
    [context.containerView addSubview:newView];
    newView.alpha=.50;
    newView.transform=CGAffineTransformMakeTranslation(self.direction*9,0);
    [UIView animateWithDuration:.20 delay:0
                        options:UIViewAnimationOptionCurveEaseInOut | UIViewAnimationOptionAllowUserInteraction
                     animations:^{
        newView.alpha=1;
        newView.transform=CGAffineTransformIdentity;
        oldView.alpha=.95;
    } completion:^(__unused BOOL finished) {
        oldView.alpha=1;
        newView.transform=CGAffineTransformIdentity;
        [context completeTransition:![context transitionWasCancelled]];
    }];
}
@end
@interface APFMainTabController () <UITabBarControllerDelegate>
@end

@implementation APFMainTabController
- (void)viewDidLoad {
    [super viewDidLoad];
    TestViewController *home=[[TestViewController alloc] init];
    APFOperationMonitorViewController *monitor=[[APFOperationMonitorViewController alloc] init];
    APFSettingsPageController *settings=[[APFSettingsPageController alloc] initWithMode:2];

    UINavigationController *homeNavigation=[self navigationFor:home title:@"Đơn hàng" icon:@"tray.full.fill"];
    self.viewControllers=@[
        homeNavigation,
        [self navigationFor:monitor title:@"Giám sát" icon:@"chart.bar.fill"],
        [self navigationFor:settings title:@"Cài đặt" icon:@"gearshape.fill"]
    ];
    self.selectedIndex=0;
    self.delegate=self;
    if (@available(iOS 13.0,*)) {
        UITabBarAppearance *appearance=[[UITabBarAppearance alloc] init];
        [appearance configureWithDefaultBackground];
        appearance.backgroundColor=UIColor.systemBackgroundColor;
        appearance.shadowColor=[UIColor.separatorColor colorWithAlphaComponent:.35];
        for (UITabBarItemAppearance *item in @[appearance.stackedLayoutAppearance, appearance.inlineLayoutAppearance, appearance.compactInlineLayoutAppearance]) {
            item.normal.titleTextAttributes=@{NSFontAttributeName:[UIFont systemFontOfSize:10 weight:UIFontWeightMedium], NSForegroundColorAttributeName:UIColor.secondaryLabelColor};
            item.selected.titleTextAttributes=@{NSFontAttributeName:[UIFont systemFontOfSize:10 weight:UIFontWeightSemibold], NSForegroundColorAttributeName:UIColor.systemBlueColor};
        }
        self.tabBar.standardAppearance=appearance;
        if (@available(iOS 15.0,*)) self.tabBar.scrollEdgeAppearance=appearance;
        self.tabBar.tintColor=UIColor.systemBlueColor;
        self.tabBar.unselectedItemTintColor=UIColor.secondaryLabelColor;
    }
    [self applySavedAppearance];
}
- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    [self applySavedAppearance];
}
- (id<UIViewControllerAnimatedTransitioning>)tabBarController:(UITabBarController *)tabBarController
 animationControllerForTransitionFromViewController:(UIViewController *)fromVC
                               toViewController:(UIViewController *)toVC {
    if(fromVC==toVC || UIAccessibilityIsReduceMotionEnabled())return nil;
    NSUInteger fromIndex=[self.viewControllers indexOfObject:fromVC];
    NSUInteger toIndex=[self.viewControllers indexOfObject:toVC];
    APFClassicTabAnimator *animator=[[APFClassicTabAnimator alloc] init];
    animator.direction=(toIndex>=fromIndex)?1:-1;
    return animator;
}
- (void)tabBarController:(UITabBarController *)tabBarController didSelectViewController:(UIViewController *)viewController {
    if(UIAccessibilityIsReduceMotionEnabled())return;
    UISelectionFeedbackGenerator *feedback=[[UISelectionFeedbackGenerator alloc] init];
    [feedback selectionChanged];
}
- (void)applySavedAppearance {
    NSInteger mode=MIN(2,MAX(0,[[NSUserDefaults standardUserDefaults] integerForKey:@"APFAppearanceModeV1"]));
    UIUserInterfaceStyle style=mode==1?UIUserInterfaceStyleLight:(mode==2?UIUserInterfaceStyleDark:UIUserInterfaceStyleUnspecified);
    if (@available(iOS 13.0,*)) {
        for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
            if (![scene isKindOfClass:UIWindowScene.class]) continue;
            for (UIWindow *window in ((UIWindowScene *)scene).windows) window.overrideUserInterfaceStyle=style;
        }
        if (self.view.window) self.view.window.overrideUserInterfaceStyle=style;
    }
}
- (UINavigationController *)navigationFor:(UIViewController *)root title:(NSString *)title icon:(NSString *)icon {
    UINavigationController *nav=[[UINavigationController alloc] initWithRootViewController:root];
    nav.navigationBar.translucent=YES;
    if (@available(iOS 13.0,*)) {
        UINavigationBarAppearance *appearance=[[UINavigationBarAppearance alloc] init];
        [appearance configureWithDefaultBackground];
        appearance.backgroundColor=UIColor.systemBackgroundColor;
        appearance.shadowColor=[UIColor.separatorColor colorWithAlphaComponent:.28];
        appearance.titleTextAttributes=@{NSFontAttributeName:[UIFont systemFontOfSize:16 weight:UIFontWeightSemibold], NSForegroundColorAttributeName:UIColor.labelColor};
        nav.navigationBar.standardAppearance=appearance;
        nav.navigationBar.scrollEdgeAppearance=appearance;
        nav.navigationBar.compactAppearance=appearance;
    }
    root.navigationItem.title=title;
    root.tabBarItem=[[UITabBarItem alloc] initWithTitle:title image:[UIImage systemImageNamed:icon] tag:0];
    return nav;
}
@end

@implementation APFSettingsPageController
- (instancetype)initWithMode:(NSInteger)mode {
    self=[super init];
    if (self) {
        _mode=mode;
        // Build 158: the Settings tab opens on a short hub; each topic is its own sub page.
        _settingsSection=(mode==2)?-1:0;
        NSString *active=[APFPrefs shared].activeMode ?: @"single";
        _profileKey=[active isEqualToString:@"server"]?@"serverGroup":active;
    }
    return self;
}
- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor=UIColor.systemGroupedBackgroundColor;
    self.scroll=[[APFSettingsScrollView alloc] init];
    self.scroll.translatesAutoresizingMaskIntoConstraints=NO;
    self.scroll.alwaysBounceVertical=YES;
    [self.view addSubview:self.scroll];
    self.stack=[[UIStackView alloc] init];
    self.stack.translatesAutoresizingMaskIntoConstraints=NO;
    self.stack.axis=UILayoutConstraintAxisVertical;
    self.stack.spacing=12;
    [self.scroll addSubview:self.stack];
    [NSLayoutConstraint activateConstraints:@[
        [self.scroll.topAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.topAnchor],
        [self.scroll.bottomAnchor constraintEqualToAnchor:self.view.bottomAnchor],
        [self.scroll.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.scroll.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [self.stack.topAnchor constraintEqualToAnchor:self.scroll.contentLayoutGuide.topAnchor constant:12],
        [self.stack.bottomAnchor constraintEqualToAnchor:self.scroll.contentLayoutGuide.bottomAnchor constant:-24],
        [self.stack.leadingAnchor constraintEqualToAnchor:self.scroll.contentLayoutGuide.leadingAnchor constant:16],
        [self.stack.trailingAnchor constraintEqualToAnchor:self.scroll.contentLayoutGuide.trailingAnchor constant:-16],
        [self.stack.widthAnchor constraintEqualToAnchor:self.scroll.frameLayoutGuide.widthAnchor constant:-32]
    ]];
    [self rebuild];
}
- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    if (self.mode==0 || self.mode==2) {
        NSString *active=[APFPrefs shared].activeMode ?: @"single";
        self.profileKey=[active isEqualToString:@"server"]?@"serverGroup":active;
    }
    [self rebuild];
}
- (void)clearStack {
    for (UIView *v in self.stack.arrangedSubviews) {
        [self.stack removeArrangedSubview:v];
        [v removeFromSuperview];
    }
}
- (UIView *)card {
    UIView *v=[[UIView alloc] init];
    v.translatesAutoresizingMaskIntoConstraints=NO;
    v.backgroundColor=UIColor.secondarySystemGroupedBackgroundColor;
    v.layer.cornerRadius=16;
    v.layer.borderWidth=.5;
    v.layer.borderColor=[UIColor.separatorColor colorWithAlphaComponent:.28].CGColor;
    v.layer.shadowColor=UIColor.blackColor.CGColor;
    v.layer.shadowOpacity=.025;
    v.layer.shadowRadius=8;
    v.layer.shadowOffset=CGSizeMake(0,4);
    return v;
}
- (UILabel *)label:(NSString *)text size:(CGFloat)size weight:(UIFontWeight)weight color:(UIColor *)color {
    UILabel *l=[[UILabel alloc] init];
    l.text=text;
    l.font=[UIFont systemFontOfSize:size weight:weight];
    l.textColor=color;
    l.numberOfLines=0;
    return l;
}
- (void)addHero:(NSString *)eyebrow title:(NSString *)title detail:(NSString *)detail {
    // Same gradient layer, home logo, 56pt icon, 18pt corners, 14pt padding.
    [self.stack addArrangedSubview:[[APFClassicHeroView alloc] initWithTitle:title detail:detail]];
}

- (void)addSection:(NSString *)title subtitle:(NSString *)subtitle {
    UIStackView *v=[[UIStackView alloc] init];
    v.axis=UILayoutConstraintAxisVertical;
    v.spacing=3;
    [v addArrangedSubview:[self label:title size:17 weight:UIFontWeightBold color:UIColor.labelColor]];
    if (subtitle.length) [v addArrangedSubview:[self label:subtitle size:12 weight:UIFontWeightRegular color:UIColor.secondaryLabelColor]];
    [self.stack addArrangedSubview:v];
}
- (void)addDividerTo:(UIView *)container {
    UIView *line=[[UIView alloc] init];
    line.translatesAutoresizingMaskIntoConstraints=NO;
    line.backgroundColor=UIColor.separatorColor;
    if ([container isKindOfClass:[UIStackView class]]) {
        [(UIStackView *)container addArrangedSubview:line];
        [line.heightAnchor constraintEqualToConstant:.5].active=YES;
    } else {
        [container addSubview:line];
        [NSLayoutConstraint activateConstraints:@[
            [line.leadingAnchor constraintEqualToAnchor:container.leadingAnchor constant:14],
            [line.trailingAnchor constraintEqualToAnchor:container.trailingAnchor constant:-14],
            [line.bottomAnchor constraintEqualToAnchor:container.bottomAnchor],
            [line.heightAnchor constraintEqualToConstant:.5]
        ]];
    }
}
- (void)addActionCard:(NSString *)title detail:(NSString *)detail buttonTitle:(NSString *)buttonTitle action:(SEL)action {
    UIView *c=[self card];
    UIStackView *v=[[UIStackView alloc] init];
    v.translatesAutoresizingMaskIntoConstraints=NO;
    v.axis=UILayoutConstraintAxisVertical;
    v.spacing=8;
    [v addArrangedSubview:[self label:title size:16 weight:UIFontWeightBold color:UIColor.labelColor]];
    [v addArrangedSubview:[self label:detail size:12 weight:UIFontWeightRegular color:UIColor.secondaryLabelColor]];
    UIButton *b=[UIButton buttonWithType:UIButtonTypeSystem];
    [b setTitle:buttonTitle forState:UIControlStateNormal];
    b.titleLabel.font=[UIFont systemFontOfSize:14 weight:UIFontWeightSemibold];
    b.backgroundColor=[UIColor.systemBlueColor colorWithAlphaComponent:.10];
    [b setTitleColor:UIColor.systemBlueColor forState:UIControlStateNormal];
    b.layer.cornerRadius=14;
    b.contentEdgeInsets=UIEdgeInsetsMake(11,14,11,14);
    [b addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
    [v addArrangedSubview:b];
    [c addSubview:v];
    [NSLayoutConstraint activateConstraints:@[
        [v.topAnchor constraintEqualToAnchor:c.topAnchor constant:14],
        [v.bottomAnchor constraintEqualToAnchor:c.bottomAnchor constant:-14],
        [v.leadingAnchor constraintEqualToAnchor:c.leadingAnchor constant:14],
        [v.trailingAnchor constraintEqualToAnchor:c.trailingAnchor constant:-14],
        [b.heightAnchor constraintGreaterThanOrEqualToConstant:44]
    ]];
    [self.stack addArrangedSubview:c];
}
- (void)rebuild {
    if (!self.isViewLoaded) return;
    [self clearStack];
    if (self.mode==0) [self buildFilters];
    else if (self.mode==1) [self buildAutomation];
    else if (self.settingsSection<0) { [self buildSettingsHub]; [self addVersionFooter]; }
    else {
        [self buildSubPage:self.settingsSection];
        [self addVersionFooter];
    }
    [self syncNavigationForSection];
}
- (void)syncNavigationForSection {
    BOOL sub=self.mode==2 && self.settingsSection>=0;
    self.navigationItem.title=sub?[self settingsSectionTitle:self.settingsSection]:@"Cài đặt";
    self.navigationItem.leftBarButtonItem=sub?[[UIBarButtonItem alloc] initWithTitle:@"Cài đặt" style:UIBarButtonItemStylePlain target:self action:@selector(openSettingsHub)]:nil;
}
- (void)openSettingsHub {
    [self selectSettingsSection:-1];
}
- (NSString *)settingsSectionTitle:(NSInteger)section {
    switch (section) {
        case 0: return @"Bộ lọc";
        case 1: return @"Vận hành";
        case 2: return @"Thông báo";
        case 3: return @"Dữ liệu";
        case 4: return @"Mạng & request";
        default: return @"Cài đặt";
    }
}
- (void)buildSubPage:(NSInteger)section {
    if (section==0) [self buildFilters];
    else if (section==1) [self buildAutomation];
    else if (section==2) [self buildNotifications];
    else if (section==3) [self buildAdvancedData];
    else [self buildNetworkRequests];
}
- (void)selectSettingsSection:(NSInteger)section {
    self.settingsSection=(section<0)?-1:MIN(4,section);
    if (self.isViewLoaded) [self rebuild];
    [self.scroll setContentOffset:CGPointZero animated:NO];
    APFVisualPageFeedback(self.stack);
}
- (void)addNavList:(NSArray<NSDictionary *> *)items {
    // One grouped card with compact rows separated by inset hairlines.
    UIView *card=[self card];
    UIStackView *rows=[[UIStackView alloc] init];
    rows.translatesAutoresizingMaskIntoConstraints=NO;
    rows.axis=UILayoutConstraintAxisVertical;
    rows.spacing=0;
    rows.alignment=UIStackViewAlignmentFill;
    [card addSubview:rows];
    [NSLayoutConstraint activateConstraints:@[
        [rows.topAnchor constraintEqualToAnchor:card.topAnchor],
        [rows.bottomAnchor constraintEqualToAnchor:card.bottomAnchor],
        [rows.leadingAnchor constraintEqualToAnchor:card.leadingAnchor],
        [rows.trailingAnchor constraintEqualToAnchor:card.trailingAnchor]
    ]];
    NSUInteger index=0;
    for (NSDictionary *item in items) {
        if (index++>0) {
            UIView *separator=[[UIView alloc] init];
            separator.translatesAutoresizingMaskIntoConstraints=NO;
            separator.backgroundColor=[UIColor.separatorColor colorWithAlphaComponent:.35];
            [rows addArrangedSubview:separator];
            [separator.heightAnchor constraintEqualToConstant:.5].active=YES;
        }
        APFSettingsNavCard *row=[[APFSettingsNavCard alloc] init];
        row.translatesAutoresizingMaskIntoConstraints=NO;
        row.backgroundColor=UIColor.clearColor;
        row.isAccessibilityElement=YES;
        row.accessibilityTraits=UIAccessibilityTraitButton;
        row.accessibilityIdentifier=item[@"action"];
        row.accessibilityLabel=item[@"title"];
        row.accessibilityValue=item[@"detail"];
        [row addTarget:self action:NSSelectorFromString(item[@"action"]) forControlEvents:UIControlEventTouchUpInside];

        UIStackView *content=[[UIStackView alloc] init];
        content.translatesAutoresizingMaskIntoConstraints=NO;
        content.axis=UILayoutConstraintAxisHorizontal;
        content.alignment=UIStackViewAlignmentCenter;
        content.spacing=11;
        content.userInteractionEnabled=NO;
        content.accessibilityElementsHidden=YES;

        UIView *iconTile=[[UIView alloc] init];
        iconTile.translatesAutoresizingMaskIntoConstraints=NO;
        iconTile.backgroundColor=item[@"color"] ?: UIColor.systemBlueColor;
        iconTile.layer.cornerRadius=9;
        UIImageView *icon=[[UIImageView alloc] initWithImage:[UIImage systemImageNamed:item[@"icon"]]];
        icon.translatesAutoresizingMaskIntoConstraints=NO;
        icon.contentMode=UIViewContentModeScaleAspectFit;
        icon.tintColor=UIColor.whiteColor;
        [iconTile addSubview:icon];

        UIStackView *labels=[[UIStackView alloc] init];
        labels.axis=UILayoutConstraintAxisVertical;
        labels.spacing=2;
        [labels addArrangedSubview:[self label:item[@"title"] size:15 weight:UIFontWeightSemibold color:UIColor.labelColor]];
        UILabel *detail=[self label:item[@"detail"] size:12 weight:UIFontWeightRegular color:UIColor.secondaryLabelColor];
        detail.numberOfLines=2;
        [labels addArrangedSubview:detail];
        [labels setContentCompressionResistancePriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisHorizontal];

        UIImageView *chevron=[[UIImageView alloc] initWithImage:[UIImage systemImageNamed:@"chevron.right"]];
        chevron.translatesAutoresizingMaskIntoConstraints=NO;
        chevron.contentMode=UIViewContentModeScaleAspectFit;
        chevron.tintColor=UIColor.tertiaryLabelColor;

        [content addArrangedSubview:iconTile];
        [content addArrangedSubview:labels];
        [content addArrangedSubview:chevron];
        [row addSubview:content];
        [NSLayoutConstraint activateConstraints:@[
            [iconTile.widthAnchor constraintEqualToConstant:34],
            [iconTile.heightAnchor constraintEqualToConstant:34],
            [icon.widthAnchor constraintEqualToConstant:19],
            [icon.heightAnchor constraintEqualToConstant:19],
            [icon.centerXAnchor constraintEqualToAnchor:iconTile.centerXAnchor],
            [icon.centerYAnchor constraintEqualToAnchor:iconTile.centerYAnchor],
            [chevron.widthAnchor constraintEqualToConstant:12],
            [chevron.heightAnchor constraintEqualToConstant:12],
            [content.topAnchor constraintEqualToAnchor:row.topAnchor constant:10],
            [content.bottomAnchor constraintEqualToAnchor:row.bottomAnchor constant:-10],
            [content.leadingAnchor constraintEqualToAnchor:row.leadingAnchor constant:14],
            [content.trailingAnchor constraintEqualToAnchor:row.trailingAnchor constant:-14],
            [row.heightAnchor constraintGreaterThanOrEqualToConstant:60]
        ]];
        [rows addArrangedSubview:row];
    }
    [self.stack addArrangedSubview:card];
}
- (void)addSettingsGroupLabel:(NSString *)title {
    UIStackView *container=[[UIStackView alloc] init];
    container.axis=UILayoutConstraintAxisVertical;
    container.layoutMargins=UIEdgeInsetsMake(4,4,0,4);
    container.layoutMarginsRelativeArrangement=YES;
    [container addArrangedSubview:[self label:title size:11 weight:UIFontWeightBold color:UIColor.secondaryLabelColor]];
    [self.stack addArrangedSubview:container];
}
- (NSString *)modeStatusSummary {
    APFPrefs *p=[APFPrefs shared];
    NSMutableArray<NSString *> *on=[NSMutableArray array];
    if (p.autoRefresh) [on addObject:@"Tự làm mới"];
    if (p.stopAfterPick) [on addObject:@"Dừng sau PICK"];
    if (p.keepScreenAwake) [on addObject:@"Màn hình sáng"];
    NSString *pick=p.singleAutoPick?@"nhận đơn lẻ":(p.serverAutoPick?@"nhận chùm":(p.clusterAutoPick?@"ghép & nhận":@"tự động PICK tắt"));
    return [NSString stringWithFormat:@"%@ · %@%@",p.enabled?@"Agent đang BẬT":@"Agent đang TẮT",pick,on.count?[@" · " stringByAppendingString:[on componentsJoinedByString:@" · "]]:@""];
}
- (void)buildSettingsHub {
    NSBundle *bundle=[NSBundle mainBundle];
    NSString *version=[bundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"] ?: @"–";
    NSString *build=[bundle objectForInfoDictionaryKey:@"CFBundleVersion"] ?: @"–";
    [self addHero:@"AutoPick Pro" title:@"Tùy chỉnh ứng dụng" detail:[NSString stringWithFormat:@"v%@ · Build %@",version,build]];

    UIView *appearanceCard=[self card];
    UIStackView *appearanceStack=[[UIStackView alloc] init]; appearanceStack.translatesAutoresizingMaskIntoConstraints=NO;
    appearanceStack.axis=UILayoutConstraintAxisVertical; appearanceStack.spacing=9;
    [appearanceStack addArrangedSubview:[self label:@"Chủ đề" size:14 weight:UIFontWeightSemibold color:UIColor.labelColor]];
    self.appearanceControl=[[UISegmentedControl alloc] initWithItems:@[@"Hệ thống",@"Sáng",@"Tối"]];
    self.appearanceControl.selectedSegmentIndex=MIN(2,MAX(0,[[NSUserDefaults standardUserDefaults] integerForKey:@"APFAppearanceModeV1"]));
    self.appearanceControl.selectedSegmentTintColor=UIColor.systemBlueColor;
    [self.appearanceControl setTitleTextAttributes:@{NSFontAttributeName:[UIFont systemFontOfSize:13 weight:UIFontWeightSemibold],NSForegroundColorAttributeName:UIColor.secondaryLabelColor} forState:UIControlStateNormal];
    [self.appearanceControl setTitleTextAttributes:@{NSFontAttributeName:[UIFont systemFontOfSize:13 weight:UIFontWeightBold],NSForegroundColorAttributeName:UIColor.whiteColor} forState:UIControlStateSelected];
    [self.appearanceControl addTarget:self action:@selector(appearanceChanged:) forControlEvents:UIControlEventValueChanged];
    [appearanceStack addArrangedSubview:self.appearanceControl];
    [appearanceCard addSubview:appearanceStack];
    [NSLayoutConstraint activateConstraints:@[[appearanceStack.topAnchor constraintEqualToAnchor:appearanceCard.topAnchor constant:14], [appearanceStack.bottomAnchor constraintEqualToAnchor:appearanceCard.bottomAnchor constant:-14], [appearanceStack.leadingAnchor constraintEqualToAnchor:appearanceCard.leadingAnchor constant:14], [appearanceStack.trailingAnchor constraintEqualToAnchor:appearanceCard.trailingAnchor constant:-14]]];
    [self.stack addArrangedSubview:appearanceCard];

    APFPrefs *prefs=[APFPrefs shared];
    NSString *active=[prefs.activeMode isEqualToString:@"server"]?@"Server":([prefs.activeMode isEqualToString:@"cluster"]?@"Cluster":@"Single");
    NSArray *blocked=[prefs.blockedURLs isKindOfClass:NSArray.class]?prefs.blockedURLs:@[];
    NSDictionary *hook=[prefs.requestHook isKindOfClass:NSDictionary.class]?prefs.requestHook:@{};
    NSArray *hookRules=[hook[@"urls"] isKindOfClass:NSArray.class]?hook[@"urls"]:@[];
    NSDictionary *modifier=[prefs.jsonResponseModifier isKindOfClass:NSDictionary.class]?prefs.jsonResponseModifier:@{};

    [self addSettingsGroupLabel:@"TỰ ĐỘNG & KẾT NỐI"];
    [self addNavList:@[
        @{@"title":@"Vận hành",@"icon":@"power",@"color":UIColor.systemBlueColor,@"detail":[self modeStatusSummary],@"action":@"openAutomation"},
        @{@"title":@"Bộ lọc",@"icon":@"line.horizontal.3.decrease",@"color":UIColor.systemIndigoColor,@"detail":[NSString stringWithFormat:@"%@ · Chu kỳ %@ ms",active,[self formattedNumber:prefs.refreshIntervalMs]],@"action":@"openFilters"},
        @{@"title":@"Thông báo",@"icon":@"bell.badge.fill",@"color":UIColor.systemTealColor,@"detail":[NSString stringWithFormat:@"Hệ thống %@ · Âm thanh %@ · Rung %@",prefs.systemNotify?@"bật":@"tắt",prefs.soundOnMatch?@"bật":@"tắt",prefs.vibrateOnMatch?@"bật":@"tắt"],@"action":@"openNotifications"}
    ]];

    [self addSettingsGroupLabel:@"MẠNG, DỮ LIỆU & CÔNG CỤ"];
    [self addNavList:@[
        @{@"title":@"Tiện ích",@"icon":@"wrench.and.screwdriver.fill",@"color":UIColor.systemIndigoColor,@"detail":@"Test 3 chế độ · Assignment đã bỏ qua",@"action":@"openUtilities"},
        @{@"title":@"Mạng & request",@"icon":@"network",@"color":UIColor.systemBlueColor,@"detail":[NSString stringWithFormat:@"Chặn %lu URL · Hook %lu · JSON %@",(unsigned long)blocked.count,(unsigned long)hookRules.count,[modifier[@"enabled"] boolValue]?@"bật":@"tắt"],@"action":@"openNetwork"},
        @{@"title":@"Dữ liệu",@"icon":@"icloud.and.arrow.up.fill",@"color":UIColor.systemGrayColor,@"detail":[NSString stringWithFormat:@"Upload JSON %@ · %@",prefs.orderDataUploadEnabled?@"bật":@"tắt",prefs.orderDataUploadToken.length>=32?@"token đã cấu hình":@"chưa có token"],@"action":@"openAdvanced"},
        @{@"title":@"Nhật ký",@"icon":@"doc.text.magnifyingglass",@"color":UIColor.systemBlueColor,@"detail":@"Xem, tìm kiếm hoặc xuất nhật ký",@"action":@"openLogs"}
    ]];
}
- (void)addVersionFooter {
    NSBundle *bundle = [NSBundle mainBundle];
    NSString *version = [bundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"] ?: @"–";
    NSString *build = [bundle objectForInfoDictionaryKey:@"CFBundleVersion"] ?: @"–";
    UILabel *footer = [self label:[NSString stringWithFormat:@"AutoPick Pro · v%@ · Build %@", version, build]
                            size:11 weight:UIFontWeightMedium color:UIColor.tertiaryLabelColor];
    footer.textAlignment = NSTextAlignmentCenter;
    footer.accessibilityIdentifier = @"APFSettingsVersionFooter";
    [footer.heightAnchor constraintGreaterThanOrEqualToConstant:36].active = YES;
    [self.stack addArrangedSubview:footer];
}
- (void)openLogs {
    APFLogViewerController *logs = [[APFLogViewerController alloc] init];
    [self.navigationController pushViewController:logs animated:YES];
}
- (void)openUtilities {
    [APFMenu presentMenu];
}
- (void)appearanceChanged:(UISegmentedControl *)sender {
    NSInteger mode=MAX(0,MIN(2,sender.selectedSegmentIndex));
    [[NSUserDefaults standardUserDefaults] setInteger:mode forKey:@"APFAppearanceModeV1"];
    UIUserInterfaceStyle style=mode==1?UIUserInterfaceStyleLight:(mode==2?UIUserInterfaceStyleDark:UIUserInterfaceStyleUnspecified);
    if (@available(iOS 13.0,*)) {
        for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
            if (![scene isKindOfClass:UIWindowScene.class]) continue;
            for (UIWindow *window in ((UIWindowScene *)scene).windows) window.overrideUserInterfaceStyle=style;
        }
        if (self.view.window) self.view.window.overrideUserInterfaceStyle=style;
    }
}

#pragma mark - Filter profiles
- (void)buildFilters {
    APFPrefs *prefs=[APFPrefs shared];
    NSString *profileName=[self.profileKey isEqualToString:@"serverGroup"]?@"Server":([self.profileKey isEqualToString:@"cluster"]?@"Cluster":@"Single");
    if (self.mode!=2) [self addHero:@"Bộ lọc riêng" title:[NSString stringWithFormat:@"Điều kiện %@",profileName]
        detail:@"Mỗi chế độ lưu bộ lọc độc lập. Chọn Single, Server hoặc Cluster để chỉnh đúng profile; thay đổi được lưu và đồng bộ ngay khi agent đang chạy."];
    UISegmentedControl *profiles=[[UISegmentedControl alloc] initWithItems:@[@"Single",@"Server",@"Cluster"]];
    profiles.selectedSegmentIndex=[self.profileKey isEqualToString:@"serverGroup"]?1:([self.profileKey isEqualToString:@"cluster"]?2:0);
    [profiles addTarget:self action:@selector(filterProfileChanged:) forControlEvents:UIControlEventValueChanged];
    [self.stack addArrangedSubview:profiles];
    [self addSection:[NSString stringWithFormat:@"Đang chỉnh: %@",profileName]
        subtitle:[NSString stringWithFormat:@"Chế độ đang chạy: %@. Thay đổi profile khác không làm thay đổi bộ lọc đang áp dụng cho chế độ hiện tại.",
            [prefs.activeMode isEqualToString:@"server"]?@"Server":([prefs.activeMode isEqualToString:@"cluster"]?@"Cluster":@"Single")]];
    NSDictionary *profile=[self currentProfile];
    UIView *c=[self card];
    UIStackView *rows=[[UIStackView alloc] init];
    rows.translatesAutoresizingMaskIntoConstraints=NO;
    rows.axis=UILayoutConstraintAxisVertical;
    rows.spacing=0;
    NSArray *fields=@[
        @{ @"key":@"minPrice", @"title":@"Giá tối thiểu", @"unit":@"đ" },
        @{ @"key":@"maxPrice", @"title":@"Giá tối đa", @"unit":@"đ" },
        @{ @"key":@"minDistance", @"title":@"Khoảng cách tối thiểu", @"unit":@"m" },
        @{ @"key":@"maxDistance", @"title":@"Khoảng cách tối đa", @"unit":@"m" },
        @{ @"key":@"minCOD", @"title":@"COD tối thiểu", @"unit":@"đ" },
        @{ @"key":@"maxCOD", @"title":@"COD tối đa", @"unit":@"đ" }
    ];
    for (NSUInteger i=0;i<fields.count;i++) {
        NSDictionary *f=fields[i];
        [self addFilterValueRow:rows title:f[@"title"] key:f[@"key"] value:[profile[f[@"key"]] integerValue] unit:f[@"unit"]];
        [self addDividerTo:rows];
    }

    // Keep COD maximum and district controls in one compact filter card.
    NSArray *districts=profile[@"preferredDistricts"]?:@[];
    NSString *districtText=districts.count?[districts componentsJoinedByString:@", "]:@"Tất cả";
    [self addFilterTextRow:rows title:@"Quận / huyện" key:@"districts" value:districtText];
    [self addDividerTo:rows];
    UIStackView *modeRow=[[UIStackView alloc] init];
    modeRow.axis=UILayoutConstraintAxisVertical;
    modeRow.spacing=8;
    modeRow.layoutMargins=UIEdgeInsetsMake(12,14,12,14);
    modeRow.layoutMarginsRelativeArrangement=YES;
    [modeRow addArrangedSubview:[self label:@"Áp dụng lọc quận/huyện" size:14 weight:UIFontWeightSemibold color:UIColor.labelColor]];
    UISegmentedControl *districtSeg=[[UISegmentedControl alloc] initWithItems:@[@"Tắt",@"Điểm lấy",@"Điểm giao",@"Lấy / giao"]];
    districtSeg.selectedSegmentIndex=MIN(3,MAX(0,[profile[@"districtFilterMode"] integerValue]));
    districtSeg.accessibilityIdentifier=@"districtMode";
    [districtSeg addTarget:self action:@selector(districtModeChanged:) forControlEvents:UIControlEventValueChanged];
    [modeRow addArrangedSubview:districtSeg];
    [rows addArrangedSubview:modeRow];
    [self addDividerTo:rows];
    // Direction controls use exactly the same independent profile as the legacy menu.
    UIStackView *directionRows=[[UIStackView alloc] init];
    directionRows.axis=UILayoutConstraintAxisVertical;
    directionRows.spacing=8;
    directionRows.layoutMargins=UIEdgeInsetsMake(12,14,12,14);
    directionRows.layoutMarginsRelativeArrangement=YES;
    UIStackView *directionHeader=[[UIStackView alloc] init];
    directionHeader.axis=UILayoutConstraintAxisHorizontal;
    directionHeader.alignment=UIStackViewAlignmentCenter;
    [directionHeader addArrangedSubview:[self label:@"Lọc hướng đơn" size:14 weight:UIFontWeightSemibold color:UIColor.labelColor]];
    UISwitch *directionSwitch=[[UISwitch alloc] init];
    directionSwitch.on=[profile[@"directionFilterEnabled"] boolValue];
    directionSwitch.accessibilityIdentifier=@"directionFilterEnabled";
    [directionSwitch setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    [directionSwitch addTarget:self action:@selector(directionFilterChanged:) forControlEvents:UIControlEventValueChanged];
    [directionHeader addArrangedSubview:directionSwitch];
    [directionRows addArrangedSubview:directionHeader];
    UILabel *directionHint=[self label:@"Từ điểm lấy đầu đến điểm giao cuối. Chọn nhiều hướng; đơn không khớp vẫn hiện trong danh sách." size:12 weight:UIFontWeightRegular color:UIColor.secondaryLabelColor];
    directionHint.numberOfLines=0;
    [directionRows addArrangedSubview:directionHint];
    NSArray *directionNames=@[@"↑ Bắc",@"↗ Đông Bắc",@"→ Đông",@"↘ Đông Nam",@"↓ Nam",@"↙ Tây Nam",@"← Tây",@"↖ Tây Bắc"];
    const unsigned int colors[]={0x3b82f6,0x06b6d4,0x22c55e,0x84a52a,0xf59e0b,0xef4444,0xa855f7,0xec4899};
    NSInteger mask=profile[@"directionMask"]?[profile[@"directionMask"] integerValue]:255;
    for(NSInteger i=0;i<8;i+=2){
        UIStackView *pair=[[UIStackView alloc] init];pair.axis=UILayoutConstraintAxisHorizontal;pair.distribution=UIStackViewDistributionFillEqually;pair.spacing=8;
        for(NSInteger j=i;j<i+2;j++){
            UIButton *b=[UIButton buttonWithType:UIButtonTypeSystem];
            unsigned int rgb=colors[j];UIColor *color=[UIColor colorWithRed:((rgb>>16)&255)/255.0 green:((rgb>>8)&255)/255.0 blue:(rgb&255)/255.0 alpha:1];
            BOOL selected=(mask&(1<<j))!=0;
            [b setTitle:[NSString stringWithFormat:@"%@ %@",selected?@"☑":@"☐",directionNames[j]] forState:UIControlStateNormal];
            [b setTitleColor:color forState:UIControlStateNormal];b.titleLabel.font=[UIFont systemFontOfSize:13 weight:UIFontWeightSemibold];
            b.backgroundColor=[color colorWithAlphaComponent:selected?.15:.04];b.layer.cornerRadius=8;b.layer.borderWidth=1;b.layer.borderColor=[color colorWithAlphaComponent:selected?.8:.2].CGColor;
            b.tag=j;b.accessibilityIdentifier=[NSString stringWithFormat:@"direction-%ld",(long)j];
            b.accessibilityTraits=UIAccessibilityTraitButton|(selected?UIAccessibilityTraitSelected:0);
            [b.heightAnchor constraintGreaterThanOrEqualToConstant:40].active=YES;
            [b addTarget:self action:@selector(directionChoiceTapped:) forControlEvents:UIControlEventTouchUpInside];
            [pair addArrangedSubview:b];
        }
        [directionRows addArrangedSubview:pair];
    }
    UIStackView *directionActions=[[UIStackView alloc] init];directionActions.axis=UILayoutConstraintAxisHorizontal;directionActions.distribution=UIStackViewDistributionFillEqually;directionActions.spacing=8;
    for(NSNumber *choice in @[@255,@0]){
        UIButton *b=[UIButton buttonWithType:UIButtonTypeSystem];b.tag=choice.integerValue;
        [b setTitle:b.tag?@"Chọn tất cả":@"Bỏ chọn tất cả" forState:UIControlStateNormal];
        b.titleLabel.font=[UIFont systemFontOfSize:13 weight:UIFontWeightMedium];
        [b.heightAnchor constraintGreaterThanOrEqualToConstant:40].active=YES;
        [b addTarget:self action:@selector(directionMaskTapped:) forControlEvents:UIControlEventTouchUpInside];[directionActions addArrangedSubview:b];
    }
    [directionRows addArrangedSubview:directionActions];
    [rows addArrangedSubview:directionRows];
    if([self.profileKey isEqualToString:@"cluster"]){
        [self addDividerTo:rows];
        UIStackView *codRows=[[UIStackView alloc] init];codRows.axis=UILayoutConstraintAxisVertical;codRows.spacing=8;
        codRows.layoutMargins=UIEdgeInsetsMake(12,14,12,14);codRows.layoutMarginsRelativeArrangement=YES;
        [codRows addArrangedSubview:[self label:@"Ưu tiên ghép theo COD" size:14 weight:UIFontWeightSemibold color:UIColor.labelColor]];
        UISegmentedControl *codSeg=[[UISegmentedControl alloc] initWithItems:@[@"Ưu tiên 0đ",@"Chỉ 0đ",@"Tất cả"]];
        codSeg.selectedSegmentIndex=MIN(2,MAX(0,[profile[@"clusterCodMode"] integerValue]));
        [codSeg addTarget:self action:@selector(clusterCodModeChanged:) forControlEvents:UIControlEventValueChanged];
        [codRows addArrangedSubview:codSeg];
        UILabel *hint=[self label:@"Chỉ 0đ: yêu cầu COD xác nhận bằng 0 cho toàn bộ tổ hợp. Dữ liệu thiếu không được coi là 0đ." size:12 weight:UIFontWeightRegular color:UIColor.secondaryLabelColor];hint.numberOfLines=0;[codRows addArrangedSubview:hint];
        [rows addArrangedSubview:codRows];
    }


    [c addSubview:rows];
    [NSLayoutConstraint activateConstraints:@[
        [rows.topAnchor constraintEqualToAnchor:c.topAnchor constant:3],
        [rows.bottomAnchor constraintEqualToAnchor:c.bottomAnchor constant:-3],
        [rows.leadingAnchor constraintEqualToAnchor:c.leadingAnchor],
        [rows.trailingAnchor constraintEqualToAnchor:c.trailingAnchor]
    ]];
    [self.stack addArrangedSubview:c];
}
- (NSDictionary *)currentProfile {
    return [[APFPrefs shared] filterProfileForMode:self.profileKey ?: @"single"] ?: @{};
}
- (void)saveCurrentProfile:(NSMutableDictionary *)profile {
    APFPrefs *prefs=[APFPrefs shared];
    [prefs setFilterProfile:[profile copy] forMode:self.profileKey ?: @"single"];
    [prefs save]; // posts APFPrefsDidChangeNotification; FridaController pushes it immediately if attached.
}
- (void)filterProfileChanged:(UISegmentedControl *)seg {
    self.profileKey=(seg.selectedSegmentIndex==1)?@"serverGroup":(seg.selectedSegmentIndex==2?@"cluster":@"single");
    [self rebuild];
    APFVisualPageFeedback(self.stack);
}
- (void)addFilterValueRow:(UIStackView *)rows title:(NSString *)title key:(NSString *)key value:(NSInteger)value unit:(NSString *)unit {
    UIStackView *row=[[UIStackView alloc] init];
    row.axis=UILayoutConstraintAxisHorizontal;
    row.alignment=UIStackViewAlignmentCenter;
    row.layoutMargins=UIEdgeInsetsMake(10,14,10,14);
    row.layoutMarginsRelativeArrangement=YES;
    UILabel *label=[self label:title size:14 weight:UIFontWeightMedium color:UIColor.labelColor];
    UIButton *button=[UIButton buttonWithType:UIButtonTypeSystem];
    NSString *shown=(value==0 && ([key isEqualToString:@"maxPrice"]||[key isEqualToString:@"maxDistance"]||[key isEqualToString:@"maxCOD"]))?@"Không giới hạn":[NSString stringWithFormat:@"%@ %@",[self formattedNumber:value],unit];
    [button setTitle:shown forState:UIControlStateNormal];
    button.titleLabel.font=[UIFont systemFontOfSize:14 weight:UIFontWeightSemibold];
    button.accessibilityIdentifier=key;
    [button addTarget:self action:@selector(editFilterNumber:) forControlEvents:UIControlEventTouchUpInside];
    [row addArrangedSubview:label];[row addArrangedSubview:button];
    [rows addArrangedSubview:row];
}
- (void)addFilterTextRow:(UIStackView *)rows title:(NSString *)title key:(NSString *)key value:(NSString *)value {
    UIStackView *row=[[UIStackView alloc] init];
    row.axis=UILayoutConstraintAxisHorizontal;
    row.alignment=UIStackViewAlignmentCenter;
    row.layoutMargins=UIEdgeInsetsMake(11,14,11,14);
    row.layoutMarginsRelativeArrangement=YES;
    UILabel *label=[self label:title size:14 weight:UIFontWeightMedium color:UIColor.labelColor];
    UIButton *button=[UIButton buttonWithType:UIButtonTypeSystem];
    [button setTitle:value forState:UIControlStateNormal];
    button.titleLabel.font=[UIFont systemFontOfSize:13 weight:UIFontWeightSemibold];
    button.titleLabel.lineBreakMode=NSLineBreakByTruncatingTail;
    button.accessibilityIdentifier=key;
    [button addTarget:self action:@selector(editFilterText:) forControlEvents:UIControlEventTouchUpInside];
    [row addArrangedSubview:label];[row addArrangedSubview:button];
    [rows addArrangedSubview:row];
}
- (NSString *)formattedNumber:(NSInteger)value {
    NSNumberFormatter *f=[[NSNumberFormatter alloc] init];
    f.numberStyle=NSNumberFormatterDecimalStyle;
    f.groupingSeparator=@".";
    f.decimalSeparator=@",";
    return [f stringFromNumber:@(value)]?:[NSString stringWithFormat:@"%ld",(long)value];
}
- (void)editFilterNumber:(UIButton *)sender {
    NSString *key=sender.accessibilityIdentifier;
    NSDictionary *profile=[self currentProfile];
    NSInteger value=[profile[key] integerValue];
    NSInteger max=[key containsString:@"COD"]?100000000:([key containsString:@"Price"]?10000000:200000);
    NSString *prompt=[NSString stringWithFormat:@"%@ (0–%@; max = 0 không giới hạn)",sender.titleLabel.text,[self formattedNumber:max]];
    [self showNumberPrompt:prompt value:value min:0 max:max completion:^(NSInteger v) {
        NSMutableDictionary *p=[NSMutableDictionary dictionaryWithDictionary:[self currentProfile]];
        p[key]=@(v);[self saveCurrentProfile:p];[self rebuild];
    }];
}
- (void)editFilterText:(UIButton *)sender {
    NSString *key=sender.accessibilityIdentifier;
    if (![key isEqualToString:@"districts"]) return;
    NSArray *current=[self currentProfile][@"preferredDistricts"];
    if (![current isKindOfClass:NSArray.class]) current=@[];
    NSString *value=current.count?[current componentsJoinedByString:@","]:@"";
    UIAlertController *a=[UIAlertController alertControllerWithTitle:@"Quận / huyện"
        message:@"Nhập tên quận/huyện, phân cách bằng dấu phẩy; để trống = tất cả."
        preferredStyle:UIAlertControllerStyleAlert];
    [a addTextFieldWithConfigurationHandler:^(UITextField *tf){
        tf.text=value;
        tf.autocapitalizationType=UITextAutocapitalizationTypeWords;
    }];
    [a addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    [a addAction:[UIAlertAction actionWithTitle:@"Lưu" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action){
        NSString *text=[a.textFields.firstObject.text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
        NSMutableArray *districts=[NSMutableArray array];
        for(NSString *part in [text componentsSeparatedByString:@","]){
            NSString *district=[part stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
            if(district.length && ![districts containsObject:district]) [districts addObject:district];
        }
        NSMutableDictionary *profile=[NSMutableDictionary dictionaryWithDictionary:[self currentProfile]];
        profile[@"preferredDistricts"]=districts;
        [self saveCurrentProfile:profile];
        [self rebuild];
    }]];
    [self presentViewController:a animated:YES completion:nil];
}
- (void)clusterCodModeChanged:(UISegmentedControl *)sender {
    if(![self.profileKey isEqualToString:@"cluster"])return;
    NSMutableDictionary *p=[NSMutableDictionary dictionaryWithDictionary:[self currentProfile]];
    p[@"clusterCodMode"]=@(MIN(2,MAX(0,sender.selectedSegmentIndex)));
    [self saveCurrentProfile:p];
}
- (void)directionFilterChanged:(UISwitch *)sender {
    NSMutableDictionary *p=[NSMutableDictionary dictionaryWithDictionary:[self currentProfile]];
    p[@"directionFilterEnabled"]=@(sender.on);
    if(!p[@"directionMask"])p[@"directionMask"]=@255;
    [self saveCurrentProfile:p];
}
- (void)directionChoiceTapped:(UIButton *)sender {
    if(sender.tag<0||sender.tag>7)return;
    NSMutableDictionary *p=[NSMutableDictionary dictionaryWithDictionary:[self currentProfile]];
    NSInteger mask=p[@"directionMask"]?[p[@"directionMask"] integerValue]:255;
    p[@"directionMask"]=@((mask^(1<<sender.tag))&255);
    [self saveCurrentProfile:p];
    [self rebuild];
}
- (void)directionMaskTapped:(UIButton *)sender {
    NSMutableDictionary *p=[NSMutableDictionary dictionaryWithDictionary:[self currentProfile]];
    p[@"directionMask"]=@(sender.tag==255?255:0);
    [self saveCurrentProfile:p];
    [self rebuild];
}
- (void)districtModeChanged:(UISegmentedControl *)seg {
    NSMutableDictionary *p=[NSMutableDictionary dictionaryWithDictionary:[self currentProfile]];
    p[@"districtFilterMode"]=@(seg.selectedSegmentIndex);
    [self saveCurrentProfile:p];
}
- (void)openAutomation {
    self.tabBarController.selectedIndex=2;
    UINavigationController *nav=[self.tabBarController.viewControllers[2] isKindOfClass:UINavigationController.class] ? self.tabBarController.viewControllers[2] : nil;
    APFSettingsPageController *settings=[nav.viewControllers.firstObject isKindOfClass:APFSettingsPageController.class] ? (APFSettingsPageController *)nav.viewControllers.firstObject : nil;
    [settings selectSettingsSection:1];
}
#pragma mark - Automation
- (void)buildAutomation {
    if (self.mode!=2) [self addHero:@"Điều khiển" title:@"Vận hành AutoPick" detail:@"Các thay đổi được lưu và đồng bộ trong lúc agent đang attach. Chỉ bật tự động PICK khi bạn đã kiểm tra bộ lọc."];
    [self addSection:@"Trạng thái" subtitle:@"Công tắc có tác động trực tiếp tới cấu hình đang chạy."];
    UIView *toggles=[self card];
    UIStackView *rows=[[UIStackView alloc] init];
    rows.translatesAutoresizingMaskIntoConstraints=NO;rows.axis=UILayoutConstraintAxisVertical;rows.spacing=0;
    NSArray *switches=@[
        @{@"key":@"enabled",@"title":@"Bật vòng xử lý",@"detail":@"Cho phép agent quét và phân tích danh sách."},
        @{@"key":@"autoRefresh",@"title":@"Tự làm mới danh sách",@"detail":@"Gửi refresh theo chu kỳ đã đặt."},
        @{@"key":@"stopAfterPick",@"title":@"Dừng sau PICK thành công",@"detail":@"Dừng sau khi server xác nhận PICK thành công."},
        @{@"key":@"keepScreenAwake",@"title":@"Giữ màn hình luôn sáng",@"detail":@"Không tự khóa màn hình khi AutoPick đang mở ở foreground. Tự khóa lại khi tắt tùy chọn."},
        @{@"key":@"autoReconnect",@"title":@"Tự kết nối lại khi Foody đóng",@"detail":@"Foody tự thoát thì AutoPick tự Spawn/Attach lại (thử lại tăng dần 1→15 giây, tối đa 5 lần liên tiếp). Mặc định bật."},
        @{@"key":@"singleAutoPick",@"title":@"Tự động nhận đơn lẻ",@"detail":@"Công tắc độc lập, chỉ tác động khi đang ở Single."},
        @{@"key":@"serverAutoPick",@"title":@"Tự động nhận chùm",@"detail":@"Công tắc độc lập, chỉ tác động khi đang ở Server."},
        @{@"key":@"clusterAutoPick",@"title":@"Tự động ghép & nhận",@"detail":@"Công tắc độc lập, chỉ tác động khi đang ở Cluster."},
        @{@"key":@"loggingEnabled",@"title":@"Ghi nhật ký INFO",@"detail":@"Tắt chỉ giảm log INFO; cảnh báo và lỗi vẫn được lưu."},
        @{@"key":@"verboseLog",@"title":@"Nhật ký chi tiết",@"detail":@"Ghi thêm lý do đơn bị loại và dữ liệu chẩn đoán."}
    ];
    for(NSUInteger i=0;i<switches.count;i++){
        NSDictionary *x=switches[i];[self addSwitchRow:rows key:x[@"key"] title:x[@"title"] detail:x[@"detail"]];
        if(i+1<switches.count)[self addDividerTo:rows];
    }
    [toggles addSubview:rows];
    [NSLayoutConstraint activateConstraints:@[
        [rows.topAnchor constraintEqualToAnchor:toggles.topAnchor constant:3],
        [rows.bottomAnchor constraintEqualToAnchor:toggles.bottomAnchor constant:-3],
        [rows.leadingAnchor constraintEqualToAnchor:toggles.leadingAnchor],
        [rows.trailingAnchor constraintEqualToAnchor:toggles.trailingAnchor]
    ]];
    [self.stack addArrangedSubview:toggles];

    [self addSection:@"Thông số vận hành" subtitle:@"Đơn vị được ghi rõ; thay đổi có hiệu lực sau khi đồng bộ cấu hình."];
    UIView *ops=[self card];UIStackView *opRows=[[UIStackView alloc]init];opRows.translatesAutoresizingMaskIntoConstraints=NO;opRows.axis=UILayoutConstraintAxisVertical;opRows.spacing=0;
    [self addSettingRow:opRows key:@"refreshIntervalMs" title:@"Chu kỳ làm mới" value:[NSString stringWithFormat:@"%ld ms",(long)[APFPrefs shared].refreshIntervalMs]];
    [self addDividerTo:opRows];
    [self addSettingRow:opRows key:@"requestMaxDistance" title:@"Bán kính quét đơn" value:[NSString stringWithFormat:@"%@ m",[self formattedNumber:[APFPrefs shared].requestMaxDistance]]];
    [ops addSubview:opRows];
    [NSLayoutConstraint activateConstraints:@[
        [opRows.topAnchor constraintEqualToAnchor:ops.topAnchor constant:3],
        [opRows.bottomAnchor constraintEqualToAnchor:ops.bottomAnchor constant:-3],
        [opRows.leadingAnchor constraintEqualToAnchor:ops.leadingAnchor],
        [opRows.trailingAnchor constraintEqualToAnchor:ops.trailingAnchor]
    ]];
    [self.stack addArrangedSubview:ops];
    [self addSection:@"Smart Cluster" subtitle:@"Ngưỡng hình học, tìm kiếm và giới hạn tổ hợp. Mặc định MAX_ORDERS = 5; khả năng nhận nhiều /pick liên tiếp cần xác minh trên thiết bị."];
    UIView *cluster=[self card];UIStackView *clRows=[[UIStackView alloc]init];clRows.translatesAutoresizingMaskIntoConstraints=NO;clRows.axis=UILayoutConstraintAxisVertical;clRows.spacing=0;
    [self addSettingRow:clRows key:@"smartClusterMaxOrders" title:@"Số đơn tối đa" value:[NSString stringWithFormat:@"%ld",(long)[APFPrefs shared].smartClusterMaxOrders]];
    [self addDividerTo:clRows];
    [self addSettingRow:clRows key:@"smartClusterMaxPickupGapMeters" title:@"Khoảng cách pickup tối đa" value:[NSString stringWithFormat:@"%.1f km",(double)[APFPrefs shared].smartClusterMaxPickupGapMeters/1000.0]];
    [self addDividerTo:clRows];
    [self addSettingRow:clRows key:@"smartClusterMaxAngleDeg" title:@"Góc lệch hướng tối đa" value:[NSString stringWithFormat:@"%ld°",(long)[APFPrefs shared].smartClusterMaxAngleDeg]];
    [self addDividerTo:clRows];
    [self addSettingRow:clRows key:@"smartClusterMaxRouteLateralMeters" title:@"Lệch tuyến lấy tối đa" value:[NSString stringWithFormat:@"%ld m",(long)[APFPrefs shared].smartClusterMaxRouteLateralMeters]];
    [self addDividerTo:clRows];
    [self addSettingRow:clRows key:@"smartClusterMaxUTurnDeg" title:@"Góc quay đầu tối đa" value:[NSString stringWithFormat:@"%ld°",(long)[APFPrefs shared].smartClusterMaxUTurnDeg]];
    [self addDividerTo:clRows];
    [self addSettingRow:clRows key:@"smartClusterMaxDetourPercent" title:@"Độ vòng tuyến tối đa" value:[NSString stringWithFormat:@"%.2f×",[APFPrefs shared].smartClusterMaxDetourRatio]];
    [self addDividerTo:clRows];
    [self addSettingRow:clRows key:@"smartClusterCandidateCap" title:@"Giới hạn ứng viên" value:[NSString stringWithFormat:@"%ld",(long)[APFPrefs shared].smartClusterCandidateCap]];
    [self addDividerTo:clRows];
    [self addSettingRow:clRows key:@"smartClusterBeamWidth" title:@"Độ rộng tìm kiếm" value:[NSString stringWithFormat:@"%ld",(long)[APFPrefs shared].smartClusterBeamWidth]];
    [self addDividerTo:clRows];
    [self addSettingRow:clRows key:@"smartClusterCostPerKm" title:@"Chi phí vận hành mỗi km" value:[NSString stringWithFormat:@"%@ đ",[self formattedNumber:[APFPrefs shared].smartClusterCostPerKm]]];
    [self addDividerTo:clRows];
    UIButton *resetCluster=[UIButton buttonWithType:UIButtonTypeSystem];
    [resetCluster setTitle:@"Về mặc định" forState:UIControlStateNormal];
    resetCluster.titleLabel.font=[UIFont systemFontOfSize:14 weight:UIFontWeightSemibold];
    [resetCluster addTarget:self action:@selector(resetClusterDefaults) forControlEvents:UIControlEventTouchUpInside];
    resetCluster.contentEdgeInsets=UIEdgeInsetsMake(12,14,12,14);
    [clRows addArrangedSubview:resetCluster];
    [cluster addSubview:clRows];
    [NSLayoutConstraint activateConstraints:@[
        [clRows.topAnchor constraintEqualToAnchor:cluster.topAnchor constant:3],
        [clRows.bottomAnchor constraintEqualToAnchor:cluster.bottomAnchor constant:-3],
        [clRows.leadingAnchor constraintEqualToAnchor:cluster.leadingAnchor],
        [clRows.trailingAnchor constraintEqualToAnchor:cluster.trailingAnchor]
    ]];
    [self.stack addArrangedSubview:cluster];
}
- (void)buildNotifications {
    if (self.mode!=2) [self addHero:@"Thông báo" title:@"Thông báo" detail:@"Chọn cách AutoPick báo khi có đơn phù hợp và khi request PICK có kết quả."];
    [self addSection:@"Kênh thông báo" subtitle:@"Cấp quyền hệ thống khi bật thông báo iOS. Thay đổi được lưu ngay."];
    UIView *card=[self card];
    UIStackView *rows=[[UIStackView alloc] init]; rows.translatesAutoresizingMaskIntoConstraints=NO; rows.axis=UILayoutConstraintAxisVertical; rows.spacing=0;
    NSArray *items=@[
        @{ @"key":@"systemNotify", @"title":@"Thông báo hệ thống", @"detail":@"Hiển thị banner iOS khi có sự kiện." },
        @{ @"key":@"notifyOnMatch", @"title":@"Đơn phù hợp (MATCH)", @"detail":@"Báo khi đơn thỏa điều kiện của mode hiện tại." },
        @{ @"key":@"notifyOnSuccess", @"title":@"PICK thành công", @"detail":@"Báo khi server xác nhận PICK thành công." },
        @{ @"key":@"notifyOnAssignment", @"title":@"Đơn hệ thống gán", @"detail":@"Báo khi Foody gán đơn cho tài xế." },
        @{ @"key":@"soundOnMatch", @"title":@"Âm thanh", @"detail":@"Phát âm báo khi có sự kiện phù hợp." },
        @{ @"key":@"vibrateOnMatch", @"title":@"Rung", @"detail":@"Rung khi có sự kiện phù hợp." }
    ];
    for (NSUInteger i=0;i<items.count;i++) {
        NSDictionary *item=items[i];
        [self addSwitchRow:rows key:item[@"key"] title:item[@"title"] detail:item[@"detail"]];
        if (i+1<items.count) [self addDividerTo:rows];
    }
    [card addSubview:rows];
    [NSLayoutConstraint activateConstraints:@[[rows.topAnchor constraintEqualToAnchor:card.topAnchor constant:3],[rows.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-3],[rows.leadingAnchor constraintEqualToAnchor:card.leadingAnchor],[rows.trailingAnchor constraintEqualToAnchor:card.trailingAnchor]]];
    [self.stack addArrangedSubview:card];
    [self addActionCard:@"Kiểm tra thông báo" detail:@"Mở công cụ kiểm tra hiện tại để xác nhận banner, âm thanh và quyền thông báo trên iPhone." buttonTitle:@"Mở công cụ kiểm tra" action:@selector(openNotificationTest)];
}
- (void)buildAdvancedData {
    if (self.mode!=2) [self addHero:@"Dữ liệu" title:@"Dữ liệu" detail:@"Upload JSON chỉ hoạt động khi được bật và có token hợp lệ. Token không hiển thị trong log vận hành."];
    APFPrefs *prefs=[APFPrefs shared];
    [self addSection:@"Upload JSON" subtitle:@"Chỉ bật khi bạn đã cấu hình host nhận dữ liệu và bảo vệ được dữ liệu đơn hàng."];
    UIView *uploadCard=[self card];
    UIStackView *uploadRows=[[UIStackView alloc] init]; uploadRows.translatesAutoresizingMaskIntoConstraints=NO; uploadRows.axis=UILayoutConstraintAxisVertical; uploadRows.spacing=0;
    [self addSwitchRow:uploadRows key:@"orderDataUploadEnabled" title:@"Cho phép upload JSON" detail:@"Gửi dữ liệu đơn hàng đến receive-orders.php khi có token. Mặc định tắt."];
    [self addDividerTo:uploadRows];
    UIStackView *tokenRow=[[UIStackView alloc] init]; tokenRow.axis=UILayoutConstraintAxisVertical; tokenRow.spacing=7; tokenRow.layoutMargins=UIEdgeInsetsMake(12,14,12,14); tokenRow.layoutMarginsRelativeArrangement=YES;
    [tokenRow addArrangedSubview:[self label:@"Token upload" size:14 weight:UIFontWeightSemibold color:UIColor.labelColor]];
    [tokenRow addArrangedSubview:[self label:(prefs.orderDataUploadToken.length>=32?@"Đã cấu hình · lưu bảo mật":@"Chưa cấu hình token") size:12 weight:UIFontWeightRegular color:prefs.orderDataUploadToken.length>=32?UIColor.systemGreenColor:UIColor.systemOrangeColor]];
    UIButton *tokenButton=[UIButton buttonWithType:UIButtonTypeSystem]; [tokenButton setTitle:(prefs.orderDataUploadToken.length?@"Thay đổi token":@"Nhập token") forState:UIControlStateNormal]; tokenButton.titleLabel.font=[UIFont systemFontOfSize:13 weight:UIFontWeightSemibold]; tokenButton.contentHorizontalAlignment=UIControlContentHorizontalAlignmentLeading; [tokenButton addTarget:self action:@selector(editUploadToken) forControlEvents:UIControlEventTouchUpInside]; [tokenRow addArrangedSubview:tokenButton];
    [uploadRows addArrangedSubview:tokenRow];
    [uploadCard addSubview:uploadRows];
    [NSLayoutConstraint activateConstraints:@[[uploadRows.topAnchor constraintEqualToAnchor:uploadCard.topAnchor constant:3],[uploadRows.bottomAnchor constraintEqualToAnchor:uploadCard.bottomAnchor constant:-3],[uploadRows.leadingAnchor constraintEqualToAnchor:uploadCard.leadingAnchor],[uploadRows.trailingAnchor constraintEqualToAnchor:uploadCard.trailingAnchor]]];
    [self.stack addArrangedSubview:uploadCard];
    NSString *tokenWarning=prefs.orderDataUploadToken.length>=32?@"Token đã được lưu qua Keychain khi hệ thống cho phép; cơ chế tương thích cũ vẫn được giữ.":@"Chưa có token đủ 32 ký tự. Upload sẽ không chạy cho đến khi token hợp lệ được nhập.";
    [self addActionCard:@"Trạng thái upload" detail:[NSString stringWithFormat:@"%@ Endpoint PHP hiện dùng: receive-orders.php. Kiểm tra host nhận dữ liệu trước khi bật upload.",tokenWarning] buttonTitle:(prefs.orderDataUploadToken.length?@"Xóa token upload":@"Nhập token upload") action:@selector(clearUploadToken)];
}
- (void)buildNetworkRequests {
    if (self.mode!=2) [self addHero:@"Mạng & request" title:@"Mạng & request" detail:@"Chặn URL, gửi lại request đã sửa body và thay toàn bộ JSON response. Mọi URL khớp chính xác toàn bộ URL (gồm query)."];
    APFPrefs *prefs=[APFPrefs shared];
    NSArray *blocked=[prefs.blockedURLs isKindOfClass:NSArray.class]?prefs.blockedURLs:@[];
    NSDictionary *hook=[prefs.requestHook isKindOfClass:NSDictionary.class]?prefs.requestHook:@{};
    NSArray *hookRules=[hook[@"urls"] isKindOfClass:NSArray.class]?hook[@"urls"]:@[];
    NSDictionary *modifier=[prefs.jsonResponseModifier isKindOfClass:NSDictionary.class]?prefs.jsonResponseModifier:@{};
    NSArray *modifierRules=[modifier[@"rules"] isKindOfClass:NSArray.class]?modifier[@"rules"]:@[];
    [self addSection:@"Chặn URL" subtitle:@"Danh sách URL bị chặn ngay trong tiến trình; khớp chính xác toàn bộ URL (gồm query)."];
    [self addActionCard:[NSString stringWithFormat:@"Chặn URL chính xác · %lu URL",(unsigned long)blocked.count] detail:blocked.count?@"Đang chặn các URL trong danh sách. Thêm, sửa hoặc xóa tại đây; áp dụng ngay khi agent đang attach.":@"Đang tắt · chưa có URL nào bị chặn. Thêm nhiều URL, mỗi URL chặn đúng một địa chỉ đầy đủ." buttonTitle:@"Mở danh sách chặn" action:@selector(editBlockedURL)];
    [self addSection:@"Request Hook" subtitle:@"Nhập URL, đợi request mẫu từ app, sửa toàn bộ body rồi gửi lại và xem phản hồi ngay."];
    [self addActionCard:[NSString stringWithFormat:@"Request Hook · %lu URL",(unsigned long)hookRules.count] detail:@"Lấy request mẫu của app, sửa toàn bộ body/header, gửi lại bằng cơ chế như làm mới danh sách đơn và xem response trực tiếp. Áp dụng cho mọi URL." buttonTitle:@"Mở Request Hook" action:@selector(openRequestHook)];
    [self addSection:@"JSON Response Modifier" subtitle:@"Nhập URL, đợi response mẫu, sửa toàn bộ response và áp dụng cho mọi response của URL đó trước khi app nhận."];
    [self addActionCard:[NSString stringWithFormat:@"JSON Response Modifier · %@",[modifier[@"enabled"] boolValue]?@"Đang bật":@"Đang tắt"] detail:[NSString stringWithFormat:@"%lu URL · Sửa toàn bộ response mẫu rồi lưu; áp dụng ngay cho mọi response của URL (giữ nguyên HTTP status).",(unsigned long)modifierRules.count] buttonTitle:@"Mở JSON Response Modifier" action:@selector(openJSONModifier)];
}
- (void)editUploadToken {
    APFPrefs *prefs=[APFPrefs shared];
    UIAlertController *alert=[UIAlertController alertControllerWithTitle:@"Token upload JSON" message:@"Nhập token khớp với PHP host (tối thiểu 32 ký tự). Token sẽ được lưu bằng cơ chế Keychain của ứng dụng." preferredStyle:UIAlertControllerStyleAlert];
    [alert addTextFieldWithConfigurationHandler:^(UITextField *field){field.text=@"";field.placeholder=@"Token bí mật";field.secureTextEntry=YES;field.autocorrectionType=UITextAutocorrectionTypeNo;field.autocapitalizationType=UITextAutocapitalizationTypeNone;}];
    [alert addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    [alert addAction:[UIAlertAction actionWithTitle:@"Lưu token" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action){
        NSString *token=[alert.textFields.firstObject.text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
        if (token.length<32) { UIAlertController *error=[UIAlertController alertControllerWithTitle:@"Token không hợp lệ" message:@"Token phải có ít nhất 32 ký tự." preferredStyle:UIAlertControllerStyleAlert]; [error addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleDefault handler:nil]]; [self presentViewController:error animated:YES completion:nil]; return; }
        prefs.orderDataUploadToken=token; [prefs save]; [self rebuild];
    }]];
    [self presentViewController:alert animated:YES completion:nil];
}
- (void)clearUploadToken {
    APFPrefs *prefs=[APFPrefs shared];
    if (!prefs.orderDataUploadToken.length) { [self editUploadToken]; return; }
    UIAlertController *confirm=[UIAlertController alertControllerWithTitle:@"Xóa token upload?" message:@"Upload JSON sẽ không hoạt động cho đến khi bạn nhập token mới." preferredStyle:UIAlertControllerStyleAlert];
    [confirm addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    [confirm addAction:[UIAlertAction actionWithTitle:@"Xóa token" style:UIAlertActionStyleDestructive handler:^(UIAlertAction *action){prefs.orderDataUploadToken=@"";[prefs save];[self rebuild];}]];
    [self presentViewController:confirm animated:YES completion:nil];
}
- (void)editBlockedURL {
    APFBlockedURLController *list=[[APFBlockedURLController alloc] init];
    [self.navigationController pushViewController:list animated:YES];
}
- (void)openRequestHook {
    APFRequestHookController *hook=[[APFRequestHookController alloc] init];
    [self.navigationController pushViewController:hook animated:YES];
}
- (void)openJSONModifier {
    APFJSONModifierController *modifier=[[APFJSONModifierController alloc] init];
    [self.navigationController pushViewController:modifier animated:YES];
}
- (void)openNotificationTest {
    [APFMenu requestNotificationPermission];
    NSString *identifier=[NSString stringWithFormat:@"autopick-ui-test-%@",[[NSUUID UUID] UUIDString]];
    [APFMenu showSystemNotification:@"AutoPick Pro · Thông báo thử" body:@"Thông báo hệ thống đang hoạt động." id:identifier];
    UIAlertController *info=[UIAlertController alertControllerWithTitle:@"Đã gửi thông báo thử" message:@"Nếu iOS đã cấp quyền và ứng dụng cho phép hiển thị banner, thông báo sẽ xuất hiện trong giây lát." preferredStyle:UIAlertControllerStyleAlert];
    [info addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleDefault handler:nil]];
    [self presentViewController:info animated:YES completion:nil];
}

- (void)addSwitchRow:(UIStackView *)rows key:(NSString *)key title:(NSString *)title detail:(NSString *)detail {
    UIStackView *row=[[UIStackView alloc]init];row.axis=UILayoutConstraintAxisHorizontal;row.alignment=UIStackViewAlignmentCenter;row.spacing=10;
    row.layoutMargins=UIEdgeInsetsMake(11,14,11,14);row.layoutMarginsRelativeArrangement=YES;
    UIStackView *labels=[[UIStackView alloc]init];labels.axis=UILayoutConstraintAxisVertical;labels.spacing=3;
    [labels addArrangedSubview:[self label:title size:14 weight:UIFontWeightSemibold color:UIColor.labelColor]];
    [labels addArrangedSubview:[self label:detail size:11 weight:UIFontWeightRegular color:UIColor.secondaryLabelColor]];
    UISwitch *sw=[[UISwitch alloc]init];sw.on=[self preferenceBool:key];sw.accessibilityIdentifier=key;
    [sw addTarget:self action:@selector(switchChanged:) forControlEvents:UIControlEventValueChanged];
    [row addArrangedSubview:labels];[row addArrangedSubview:sw];[rows addArrangedSubview:row];
}
- (BOOL)preferenceBool:(NSString *)key {
    APFPrefs *p=[APFPrefs shared];
    if([key isEqualToString:@"enabled"])return p.enabled;
    if([key isEqualToString:@"autoRefresh"])return p.autoRefresh;
    if([key isEqualToString:@"autoPick"])return p.autoPick;
    if([key isEqualToString:@"stopAfterPick"])return p.stopAfterPick;
    if([key isEqualToString:@"keepScreenAwake"])return p.keepScreenAwake;
    if([key isEqualToString:@"autoReconnect"])return p.autoReconnect;
    if([key isEqualToString:@"singleAutoPick"])return p.singleAutoPick;
    if([key isEqualToString:@"serverAutoPick"])return p.serverAutoPick;
    if([key isEqualToString:@"clusterAutoPick"])return p.clusterAutoPick;
    if([key isEqualToString:@"loggingEnabled"])return p.loggingEnabled;
    if([key isEqualToString:@"verboseLog"])return p.verboseLog;
    if([key isEqualToString:@"systemNotify"])return p.systemNotify;
    if([key isEqualToString:@"notifyOnMatch"])return p.notifyOnMatch;
    if([key isEqualToString:@"notifyOnSuccess"])return p.notifyOnSuccess;
    if([key isEqualToString:@"notifyOnAssignment"])return p.notifyOnAssignment;
    if([key isEqualToString:@"soundOnMatch"])return p.soundOnMatch;
    if([key isEqualToString:@"vibrateOnMatch"])return p.vibrateOnMatch;
    if([key isEqualToString:@"orderDataUploadEnabled"])return p.orderDataUploadEnabled;
    return NO;
}
- (void)switchChanged:(UISwitch *)sw {
    APFPrefs *p=[APFPrefs shared];NSString *key=sw.accessibilityIdentifier;
    if([key isEqualToString:@"enabled"])p.enabled=sw.on;
    else if([key isEqualToString:@"autoRefresh"])p.autoRefresh=sw.on;
    else if([key isEqualToString:@"autoPick"])p.autoPick=sw.on;
    else if([key isEqualToString:@"stopAfterPick"])p.stopAfterPick=sw.on;
    else if([key isEqualToString:@"keepScreenAwake"])p.keepScreenAwake=sw.on;
    else if([key isEqualToString:@"autoReconnect"])p.autoReconnect=sw.on;
    else if([key isEqualToString:@"singleAutoPick"])p.singleAutoPick=sw.on;
    else if([key isEqualToString:@"serverAutoPick"])p.serverAutoPick=sw.on;
    else if([key isEqualToString:@"clusterAutoPick"])p.clusterAutoPick=sw.on;
    else if([key isEqualToString:@"loggingEnabled"])p.loggingEnabled=sw.on;
    else if([key isEqualToString:@"verboseLog"])p.verboseLog=sw.on;
    else if([key isEqualToString:@"systemNotify"])p.systemNotify=sw.on;
    else if([key isEqualToString:@"notifyOnMatch"])p.notifyOnMatch=sw.on;
    else if([key isEqualToString:@"notifyOnSuccess"])p.notifyOnSuccess=sw.on;
    else if([key isEqualToString:@"notifyOnAssignment"])p.notifyOnAssignment=sw.on;
    else if([key isEqualToString:@"soundOnMatch"])p.soundOnMatch=sw.on;
    else if([key isEqualToString:@"vibrateOnMatch"])p.vibrateOnMatch=sw.on;
    else if([key isEqualToString:@"orderDataUploadEnabled"])p.orderDataUploadEnabled=sw.on;
    [p save];
    if([key isEqualToString:@"systemNotify"]&&sw.on)[APFMenu requestNotificationPermission];
    if([key isEqualToString:@"orderDataUploadEnabled"]&&sw.on&&p.orderDataUploadToken.length<32){UIAlertController *warning=[UIAlertController alertControllerWithTitle:@"Cần token upload" message:@"Đã bật tùy chọn nhưng upload sẽ chỉ hoạt động sau khi nhập token đủ 32 ký tự trong mục Dữ liệu." preferredStyle:UIAlertControllerStyleAlert];[warning addAction:[UIAlertAction actionWithTitle:@"Đóng" style:UIAlertActionStyleDefault handler:nil]];[self presentViewController:warning animated:YES completion:nil];}
    [self rebuild];
}
- (void)addSettingRow:(UIStackView *)rows key:(NSString *)key title:(NSString *)title value:(NSString *)value {
    UIStackView *row=[[UIStackView alloc]init];row.axis=UILayoutConstraintAxisHorizontal;row.alignment=UIStackViewAlignmentCenter;
    row.layoutMargins=UIEdgeInsetsMake(11,14,11,14);row.layoutMarginsRelativeArrangement=YES;row.spacing=12;
    UILabel *name=[self label:title size:14 weight:UIFontWeightMedium color:UIColor.labelColor];
    [name setContentCompressionResistancePriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisHorizontal];
    [row addArrangedSubview:name];
    UIButton *b=[UIButton buttonWithType:UIButtonTypeSystem];[b setTitle:value forState:UIControlStateNormal];
    b.titleLabel.font=[UIFont systemFontOfSize:14 weight:UIFontWeightSemibold];b.accessibilityIdentifier=key;
    b.titleLabel.adjustsFontSizeToFitWidth=YES;b.titleLabel.minimumScaleFactor=.82;
    [b setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    [b addTarget:self action:@selector(editSetting:) forControlEvents:UIControlEventTouchUpInside];
    [row addArrangedSubview:b];[rows addArrangedSubview:row];
}
- (void)editSetting:(UIButton *)sender {
    NSString *key=sender.accessibilityIdentifier;APFPrefs *p=[APFPrefs shared];
    NSInteger value=0,min=0,max=0;NSString *title=sender.titleLabel.text;
    if([key isEqualToString:@"refreshIntervalMs"]){value=p.refreshIntervalMs;min=50;max=10000;title=@"Chu kỳ làm mới (ms)";}
    else if([key isEqualToString:@"requestMaxDistance"]){value=p.requestMaxDistance;min=100;max=50000;title=@"Bán kính quét đơn (m)";}
    else if([key isEqualToString:@"pickAllSinglesInGroupMinDistance"]){value=p.pickAllSinglesInGroupMinDistance;min=0;max=100000;title=@"Khoảng cách tối thiểu nhóm server (m; 0=tắt)";}
    else if([key isEqualToString:@"smartClusterMinOrders"]){value=p.smartClusterMinOrders;min=2;max=50;title=@"Số đơn tối thiểu trong nhóm";}
    else if([key isEqualToString:@"smartClusterMaxOrders"]){value=p.smartClusterMaxOrders;min=p.smartClusterMinOrders;max=50;title=@"Số đơn tối đa trong nhóm";}
    else if([key isEqualToString:@"smartClusterMaxPickupGapMeters"]){value=p.smartClusterMaxPickupGapMeters;min=100;max=50000;title=@"Khoảng cách pickup tối đa (m)";}
    else if([key isEqualToString:@"smartClusterMaxAngleDeg"]){value=p.smartClusterMaxAngleDeg;min=1;max=180;title=@"Góc lệch hướng tối đa (độ)";}
    else if([key isEqualToString:@"smartClusterMaxRouteLateralMeters"]){value=p.smartClusterMaxRouteLateralMeters;min=50;max=20000;title=@"Lệch tuyến tối đa (m)";}
    else if([key isEqualToString:@"smartClusterMaxUTurnDeg"]){value=p.smartClusterMaxUTurnDeg;min=1;max=180;title=@"Góc quay đầu tối đa (độ)";}
    else if([key isEqualToString:@"smartClusterMaxDetourPercent"]){value=(NSInteger)llround(p.smartClusterMaxDetourRatio*100.0);min=101;max=400;title=@"Độ vòng tuyến tối đa (%)";}
    else if([key isEqualToString:@"smartClusterCandidateCap"]){value=p.smartClusterCandidateCap;min=2;max=100;title=@"Số ứng viên đầu vào";}
    else if([key isEqualToString:@"smartClusterBeamWidth"]){value=p.smartClusterBeamWidth;min=2;max=128;title=@"Beam width";}
    else if([key isEqualToString:@"smartClusterCostPerKm"]){value=p.smartClusterCostPerKm;min=0;max=100000;title=@"Chi phí vận hành/km (VND)";}
    [self showNumberPrompt:title value:value min:min max:max completion:^(NSInteger v){
        if([key isEqualToString:@"refreshIntervalMs"])p.refreshIntervalMs=v;
        else if([key isEqualToString:@"requestMaxDistance"])p.requestMaxDistance=v;
        else if([key isEqualToString:@"pickAllSinglesInGroupMinDistance"])p.pickAllSinglesInGroupMinDistance=v;
        else if([key isEqualToString:@"smartClusterMinOrders"]){p.smartClusterMinOrders=v;if(p.smartClusterMaxOrders<v)p.smartClusterMaxOrders=v;}
        else if([key isEqualToString:@"smartClusterMaxOrders"])p.smartClusterMaxOrders=v;
        else if([key isEqualToString:@"smartClusterMaxPickupGapMeters"])p.smartClusterMaxPickupGapMeters=v;
        else if([key isEqualToString:@"smartClusterMaxAngleDeg"])p.smartClusterMaxAngleDeg=v;
        else if([key isEqualToString:@"smartClusterMaxRouteLateralMeters"])p.smartClusterMaxRouteLateralMeters=v;
        else if([key isEqualToString:@"smartClusterMaxUTurnDeg"])p.smartClusterMaxUTurnDeg=v;
        else if([key isEqualToString:@"smartClusterMaxDetourPercent"]){p.smartClusterMaxDetourPercent=v;p.smartClusterMaxDetourRatio=(double)v/100.0;}
        else if([key isEqualToString:@"smartClusterCandidateCap"])p.smartClusterCandidateCap=v;
        else if([key isEqualToString:@"smartClusterBeamWidth"])p.smartClusterBeamWidth=v;
        else if([key isEqualToString:@"smartClusterCostPerKm"])p.smartClusterCostPerKm=v;
        [p save];[self rebuild];
    }];
}
- (void)showNumberPrompt:(NSString *)title value:(NSInteger)value min:(NSInteger)min max:(NSInteger)max completion:(void (^)(NSInteger))completion {
    UIAlertController *a=[UIAlertController alertControllerWithTitle:title message:[NSString stringWithFormat:@"Giới hạn: %@ – %@",[self formattedNumber:min],[self formattedNumber:max]] preferredStyle:UIAlertControllerStyleAlert];
    [a addTextFieldWithConfigurationHandler:^(UITextField *tf){tf.keyboardType=UIKeyboardTypeNumberPad;tf.text=[NSString stringWithFormat:@"%ld",(long)value];}];
    [a addAction:[UIAlertAction actionWithTitle:@"Hủy" style:UIAlertActionStyleCancel handler:nil]];
    [a addAction:[UIAlertAction actionWithTitle:@"Lưu" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action){
        NSString *raw=a.textFields.firstObject.text?:@"0";NSScanner *scanner=[NSScanner scannerWithString:raw];long long n=0;
        if(![scanner scanLongLong:&n]||!scanner.isAtEnd)n=value;
        NSInteger v=(NSInteger)MAX(min,MIN(max,n));if(completion)completion(v);
    }]];
    [self presentViewController:a animated:YES completion:nil];
}
- (void)resetClusterDefaults {
    APFPrefs *p=[APFPrefs shared];
    p.smartClusterMinOrders=2; p.smartClusterMaxOrders=5; p.smartClusterMaxAngleDeg=45;
    p.smartClusterMaxPickupGapMeters=3500; p.smartClusterMaxRouteLateralMeters=1000;
    p.smartClusterMaxUTurnDeg=100; p.smartClusterMaxDetourRatio=1.35; p.smartClusterMaxDetourPercent=135;
    p.smartClusterCandidateCap=24; p.smartClusterBeamWidth=16;
    [p save]; [self rebuild];
}
- (void)openNotifications {[self selectSettingsSection:2];}
- (void)openAdvanced {[self selectSettingsSection:3];}
- (void)openFilters {[self selectSettingsSection:0];}
- (void)openNetwork {[self selectSettingsSection:4];}
- (void)openUnknownPickReconciliation {[APFMenu showUnknownPickReconciliation];}
- (void)openBatchMonitor { self.tabBarController.selectedIndex=1; }
@end
