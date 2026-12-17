#import <UIKit/UIKit.h>
#import <QuartzCore/QuartzCore.h>

// Presentation-only feedback; no event delay, layout animation, or work on refresh.
static inline void APFVisualTapFeedback(UIView *view) {
    if(!view.window || UIAccessibilityIsReduceMotionEnabled())return;
    CABasicAnimation *animation=[CABasicAnimation animationWithKeyPath:@"opacity"];
    animation.fromValue=@(view.layer.opacity*.76);animation.toValue=@(view.layer.opacity);
    animation.duration=.14;animation.timingFunction=[CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
    [view.layer addAnimation:animation forKey:@"apf.tapFeedback"];
}
static inline void APFVisualPageFeedback(UIView *view) {
    if(!view.window || UIAccessibilityIsReduceMotionEnabled())return;
    CABasicAnimation *animation=[CABasicAnimation animationWithKeyPath:@"opacity"];
    animation.fromValue=@(.86);animation.toValue=@1;animation.duration=.18;
    animation.timingFunction=[CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
    [view.layer addAnimation:animation forKey:@"apf.pageFeedback"];
}

// Cache the three small icons once; the button retains a 44pt touch target.
static inline UIImage *APFCompactCheckImage(NSInteger state) {
    static NSArray<UIImage *> *images;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSMutableArray<UIImage *> *result=[NSMutableArray arrayWithCapacity:3];
        UIColor *blue=[UIColor colorWithRed:0.0 green:0.478431 blue:1.0 alpha:1.0];
        UIGraphicsImageRenderer *renderer=[[UIGraphicsImageRenderer alloc] initWithSize:CGSizeMake(28,28)];
        for(NSInteger i=0;i<3;i++) {
            UIImage *image=[renderer imageWithActions:^(UIGraphicsImageRendererContext *context){
                UIBezierPath *circle=[UIBezierPath bezierPathWithOvalInRect:CGRectMake(1,1,26,26)];
                if(i==0){[[blue colorWithAlphaComponent:.08] setFill];[circle fill];[blue setStroke];circle.lineWidth=1.5;[circle stroke];}
                else {
                    [blue setFill];[circle fill];
                    UIBezierPath *mark=[UIBezierPath bezierPath];mark.lineWidth=2.5;mark.lineCapStyle=kCGLineCapRound;mark.lineJoinStyle=kCGLineJoinRound;
                    if(i==1){[mark moveToPoint:CGPointMake(8,14)];[mark addLineToPoint:CGPointMake(12,18)];[mark addLineToPoint:CGPointMake(20,10)];}
                    else {[mark moveToPoint:CGPointMake(8,14)];[mark addLineToPoint:CGPointMake(20,14)];}
                    [UIColor.whiteColor setStroke];[mark stroke];
                }
            }];
            [result addObject:[image imageWithRenderingMode:UIImageRenderingModeAlwaysOriginal]];
        }
        images=[result copy];
    });
    return images[MAX(0,MIN(2,state))];
}

static inline void APFApplyCompactCheck(UIButton *button, NSInteger state, BOOL enabled, NSString *title) {
    UIImage *nextImage=APFCompactCheckImage(state);
    UIImage *priorImage=[button imageForState:UIControlStateNormal];
    [button setImage:nextImage forState:UIControlStateNormal];
    if(priorImage && priorImage!=nextImage)APFVisualTapFeedback(button.imageView);
    [button setTitle:title forState:UIControlStateNormal];
    // Select-all keeps the same visible title in every state, so its centered
    // icon + text group does not shift when selecting or clearing the list.
    button.contentHorizontalAlignment=UIControlContentHorizontalAlignmentCenter;
    button.semanticContentAttribute=UISemanticContentAttributeForceLeftToRight;
    button.titleEdgeInsets=title.length?UIEdgeInsetsMake(0,8,0,-8):UIEdgeInsetsZero;
    button.contentEdgeInsets=title.length?UIEdgeInsetsMake(0,12,0,20):UIEdgeInsetsZero;
    button.titleLabel.numberOfLines=1;
    button.titleLabel.adjustsFontSizeToFitWidth=YES;
    button.titleLabel.minimumScaleFactor=.8;
    button.enabled=enabled;
    button.alpha=enabled?1.0:.45;
    button.accessibilityTraits=UIAccessibilityTraitButton|(state==1?UIAccessibilityTraitSelected:0)|(!enabled?UIAccessibilityTraitNotEnabled:0);
    button.accessibilityValue=state==1?@"Đã chọn":(state==2?@"Đã chọn một phần":@"Chưa chọn");
    button.accessibilityHint=title.length?(state==1?@"Bỏ chọn tất cả":@"Chọn tất cả"):nil;
}

// A card tap must not consume a touch directed at an embedded button/control.
static inline BOOL APFCardTapAcceptsTouch(UIGestureRecognizer *recognizer, UITouch *touch) {
    for(UIView *view=touch.view;view && view!=recognizer.view;view=view.superview) {
        if([view isKindOfClass:UIControl.class])return NO;
    }
    return YES;
}
