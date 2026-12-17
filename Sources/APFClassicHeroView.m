#import "APFClassicHeroView.h"
#import <QuartzCore/QuartzCore.h>

@implementation APFClassicHeroView

+ (Class)layerClass { return [CAGradientLayer class]; }

- (instancetype)initWithTitle:(NSString *)title detail:(NSString *)detail {
    self = [super initWithFrame:CGRectZero];
    if (!self) return nil;
    self.translatesAutoresizingMaskIntoConstraints = NO;
    self.layer.cornerRadius = 18.0;
    self.layer.masksToBounds = YES;
    self.layer.borderWidth = 0.5;
    self.layer.borderColor = [UIColor.separatorColor colorWithAlphaComponent:0.28].CGColor;

    // These values, direction and spacing are copied from TestViewController.m
    // Build 151's original 'Quản lý đơn hàng' hero, NOT sampled from screenshots.
    CAGradientLayer *gradient = (CAGradientLayer *)self.layer;
    gradient.startPoint = CGPointMake(0, 0);
    gradient.endPoint = CGPointMake(1, 1);

    UIImageView *originalIcon = [[UIImageView alloc] initWithImage:[UIImage imageNamed:@"AutoPickHomeLogo"]];
    originalIcon.translatesAutoresizingMaskIntoConstraints = NO;
    originalIcon.contentMode = UIViewContentModeScaleAspectFit;
    originalIcon.clipsToBounds = YES;
    originalIcon.layer.cornerRadius = 13.0;
    originalIcon.layer.borderWidth = 0.8;
    originalIcon.layer.borderColor = [UIColor colorWithWhite:1 alpha:.24].CGColor;
    originalIcon.isAccessibilityElement = YES;
    originalIcon.accessibilityLabel = @"Biểu tượng gốc AutoPick Pro";
    [NSLayoutConstraint activateConstraints:@[
        [originalIcon.widthAnchor constraintEqualToConstant:56],
        [originalIcon.heightAnchor constraintEqualToConstant:56]
    ]];

    UILabel *eyebrow = [[UILabel alloc] init];
    eyebrow.text = @"AutoPick Pro";
    eyebrow.font = [UIFont systemFontOfSize:11 weight:UIFontWeightSemibold];
    eyebrow.textColor = [UIColor colorWithWhite:1 alpha:.80];

    UILabel *titleLabel = [[UILabel alloc] init];
    titleLabel.text = title ?: @"";
    titleLabel.font = [UIFont systemFontOfSize:21 weight:UIFontWeightBold];
    titleLabel.textColor = UIColor.whiteColor;
    titleLabel.adjustsFontForContentSizeCategory = YES;
    titleLabel.numberOfLines = 2;

    UILabel *detailLabel = [[UILabel alloc] init];
    detailLabel.text = detail ?: @"";
    detailLabel.font = [UIFont systemFontOfSize:12 weight:UIFontWeightMedium];
    detailLabel.textColor = [UIColor colorWithWhite:1 alpha:.88];
    detailLabel.numberOfLines = 2;

    UIStackView *heroText = [[UIStackView alloc] init];
    heroText.axis = UILayoutConstraintAxisVertical;
    heroText.spacing = 4;
    [heroText addArrangedSubview:eyebrow];
    [heroText addArrangedSubview:titleLabel];
    [heroText addArrangedSubview:detailLabel];

    UIStackView *heroIdentity = [[UIStackView alloc] init];
    heroIdentity.translatesAutoresizingMaskIntoConstraints = NO;
    heroIdentity.axis = UILayoutConstraintAxisHorizontal;
    heroIdentity.alignment = UIStackViewAlignmentCenter;
    heroIdentity.spacing = 13;
    [heroIdentity addArrangedSubview:originalIcon];
    [heroIdentity addArrangedSubview:heroText];
    [self addSubview:heroIdentity];
    [NSLayoutConstraint activateConstraints:@[
        [heroIdentity.topAnchor constraintEqualToAnchor:self.topAnchor constant:14],
        [heroIdentity.bottomAnchor constraintEqualToAnchor:self.bottomAnchor constant:-14],
        [heroIdentity.leadingAnchor constraintEqualToAnchor:self.leadingAnchor constant:14],
        [heroIdentity.trailingAnchor constraintEqualToAnchor:self.trailingAnchor constant:-14]
    ]];
    [self updateClassicGradient];
    return self;
}

- (void)updateClassicGradient {
    BOOL dark = self.traitCollection.userInterfaceStyle == UIUserInterfaceStyleDark;
    UIColor *start = dark ? [UIColor colorWithRed:.055 green:.16 blue:.29 alpha:1] : [UIColor colorWithRed:.10 green:.34 blue:.66 alpha:1];
    UIColor *end = dark ? [UIColor colorWithRed:.025 green:.31 blue:.34 alpha:1] : [UIColor colorWithRed:.02 green:.52 blue:.57 alpha:1];
    ((CAGradientLayer *)self.layer).colors = @[(id)start.CGColor, (id)end.CGColor];
}

- (void)didMoveToWindow {
    [super didMoveToWindow];
    // Appearance may be overridden at UIWindow level by the app Settings tab.
    [self updateClassicGradient];
}

- (void)traitCollectionDidChange:(UITraitCollection *)previousTraitCollection {
    [super traitCollectionDidChange:previousTraitCollection];
    if (@available(iOS 13.0, *)) {
        if ([self.traitCollection hasDifferentColorAppearanceComparedToTraitCollection:previousTraitCollection]) {
            [self updateClassicGradient];
        }
    }
}
@end
