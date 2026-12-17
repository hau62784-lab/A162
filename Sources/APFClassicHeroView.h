#import <UIKit/UIKit.h>

// Exact classic home hero appearance, reused by Monitor and Settings.
// CAGradientLayer is the backing layer, so its frame always follows bounds.
@interface APFClassicHeroView : UIView
- (instancetype)initWithTitle:(NSString *)title detail:(NSString *)detail;
@end
