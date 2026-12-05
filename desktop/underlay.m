#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>
#include <node_api.h>

@interface PilotSidebarHandoff : NSView
@property CAGradientLayer *highlight;
@end

@implementation PilotSidebarHandoff
- (BOOL)isFlipped { return YES; }
@end

@interface PilotClipView : NSView
@property NSInteger glassLevel;
@property PilotSidebarHandoff *handoff;
@end

@implementation PilotClipView
- (BOOL)isFlipped { return YES; }
@end

@interface PilotUnderlay : NSView
@property NSMutableDictionary<NSString *, NSView *> *images;
@property NSMutableDictionary<NSString *, NSView *> *regions;
@property NSMutableDictionary<NSString *, PilotClipView *> *clips;
@property id sidebarHandoffContents;
@property BOOL applicationResigning;
- (void)syncHandoff;
@end

@implementation PilotUnderlay
- (BOOL)isFlipped { return YES; }
- (NSView *)hitTest:(NSPoint)point { return nil; }
- (void)viewWillMoveToWindow:(NSWindow *)newWindow {
    NSNotificationCenter *notifications = NSNotificationCenter.defaultCenter;
    for (NSNotificationName name in @[NSWindowDidResignKeyNotification, NSWindowDidBecomeKeyNotification]) {
        if (self.window) [notifications removeObserver:self name:name object:self.window];
        if (newWindow) [notifications addObserver:self selector:@selector(keyWindowChanged:) name:name object:newWindow];
    }
    for (NSNotificationName name in @[NSApplicationWillResignActiveNotification, NSApplicationDidBecomeActiveNotification]) {
        if (self.window) [notifications removeObserver:self name:name object:NSApp];
        if (newWindow) [notifications addObserver:self selector:@selector(appActivationChanged:) name:name object:NSApp];
    }
    [super viewWillMoveToWindow:newWindow];
}
- (void)appActivationChanged:(NSNotification *)notification {
    self.applicationResigning = [notification.name isEqualToString:NSApplicationWillResignActiveNotification];
    [self syncHandoff];
}
- (void)keyWindowChanged:(NSNotification *)notification {
    [self syncHandoff];
}
- (void)syncHandoff {
    // AppKit changes the glass appearance on resign-key, before Electron can paint.
    // Swap to the prepared wallpaper in the same native transaction.
    if (!self.sidebarHandoffContents) return;
    BOOL showHandoff = self.window && (self.applicationResigning || !self.window.isKeyWindow);
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    for (NSString *key in self.clips) {
        PilotSidebarHandoff *handoff = self.clips[key].handoff;
        if (!handoff) continue;
        float opacity = showHandoff ? 1 : 0;
        if (handoff.layer.opacity != opacity) handoff.layer.opacity = opacity;
    }
    [CATransaction commit];
}
@end

static char association;
static napi_value JsBoolean(napi_env env, BOOL result) {
    napi_value value;
    napi_get_boolean(env, result, &value);
    return value;
}

static NSRect Frame(NSDictionary *item) {
    return NSMakeRect([item[@"x"] doubleValue], [item[@"y"] doubleValue],
                      [item[@"w"] doubleValue], [item[@"h"] doubleValue]);
}

static NSImage *DecodeImage(napi_env env, napi_value images, uint32_t index) {
    napi_value png;
    bool isBuffer = false;
    void *bytes = NULL;
    size_t length = 0;
    if (napi_get_element(env, images, index, &png) != napi_ok ||
        napi_is_buffer(env, png, &isBuffer) != napi_ok || !isBuffer ||
        napi_get_buffer_info(env, png, &bytes, &length) != napi_ok) return nil;
    return [[NSImage alloc] initWithData:[NSData dataWithBytes:bytes length:length]];
}

static void UpdateSidebarHandoff(PilotClipView *clip, NSView *glass, id contents, NSRect sidebar, CGFloat radius) {
    if (!contents) {
        [clip.handoff removeFromSuperview];
        clip.handoff = nil;
        return;
    }
    PilotSidebarHandoff *handoff = clip.handoff;
    if (!handoff) {
        handoff = [[PilotSidebarHandoff alloc] initWithFrame:glass.frame];
        handoff.layer = [CALayer layer];
        handoff.wantsLayer = YES;
        handoff.layer.masksToBounds = YES;
        handoff.layer.borderWidth = 1;
        handoff.layer.borderColor = [NSColor colorWithWhite:1 alpha:0.18].CGColor;
        handoff.layer.opacity = 0;
        CAGradientLayer *highlight = [CAGradientLayer layer];
        highlight.startPoint = CGPointMake(0.5, 0);
        highlight.endPoint = CGPointMake(0.5, 1);
        highlight.colors = @[
            (__bridge id)[NSColor colorWithWhite:1 alpha:0.55].CGColor,
            (__bridge id)[NSColor colorWithWhite:1 alpha:0.28].CGColor,
            (__bridge id)[NSColor colorWithWhite:1 alpha:0.15].CGColor,
            (__bridge id)[NSColor colorWithWhite:1 alpha:0.07].CGColor,
            (__bridge id)[NSColor colorWithWhite:1 alpha:0.03].CGColor,
            (__bridge id)[NSColor colorWithWhite:1 alpha:0].CGColor,
        ];
        highlight.locations = @[@0, @(0.5 / 6), @(1.0 / 6), @(2.1 / 6), @(4.0 / 6), @1];
        [handoff.layer addSublayer:highlight];
        handoff.highlight = highlight;
        [clip addSubview:handoff positioned:NSWindowAbove relativeTo:glass];
        clip.handoff = handoff;
    }
    if (!NSEqualRects(handoff.frame, glass.frame)) handoff.frame = glass.frame;
    handoff.layer.cornerRadius = radius;
    handoff.highlight.frame = CGRectMake(0, 0, NSWidth(handoff.bounds), 6);
    NSRect rect = NSOffsetRect(glass.frame, NSMinX(clip.frame) - NSMinX(sidebar), NSMinY(clip.frame) - NSMinY(sidebar));
    // Sample the shared texture at the region's position in the sidebar, even while scrolling.
    handoff.layer.contentsRect = CGRectMake(NSMinX(rect) / NSWidth(sidebar), NSMinY(rect) / NSHeight(sidebar),
        NSWidth(rect) / NSWidth(sidebar), NSHeight(rect) / NSHeight(sidebar));
    if (handoff.layer.contents != contents) handoff.layer.contents = contents;
}

@interface PilotTabButton : NSButton
@end

@implementation PilotTabButton
- (BOOL)acceptsFirstResponder { return NO; }
@end

@interface PilotSegmentedControl : NSView
@property napi_threadsafe_function selection;
@property NSView *track;
@property NSGlassEffectView *capsule;
@property PilotTabButton *selectedButton;
@property NSArray<PilotTabButton *> *buttons;
- (void)updateTabs:(NSDictionary *)config;
@end

@implementation PilotSegmentedControl
- (instancetype)initWithFrame:(NSRect)frame {
    self = [super initWithFrame:frame];
    if (self) {
        _track = [[NSView alloc] initWithFrame:NSZeroRect];
        _track.wantsLayer = YES;
        _capsule = [[NSGlassEffectView alloc] initWithFrame:NSZeroRect];
        _capsule.style = NSGlassEffectViewStyleClear;
        if (@available(macOS 27.0, *)) _capsule.effectIsInteractive = YES;
        _selectedButton = [self makeButtonWithTag:-1];
        _capsule.contentView = _selectedButton;
        [self addSubview:_track];
        [self addSubview:_capsule];
    }
    return self;
}
- (BOOL)isAccessibilityElement { return NO; }
- (NSArray *)accessibilityChildren { return @[]; }
- (PilotTabButton *)makeButtonWithTag:(NSInteger)tag {
    PilotTabButton *button = [[PilotTabButton alloc] initWithFrame:NSZeroRect];
    button.tag = tag;
    button.bordered = NO;
    button.alignment = NSTextAlignmentCenter;
    button.cell.lineBreakMode = NSLineBreakByTruncatingTail;
    button.target = self;
    button.action = @selector(selectTab:);
    return button;
}
- (void)selectTab:(PilotTabButton *)button {
    if (button.tag >= 0 && self.selection) {
        napi_call_threadsafe_function(self.selection, (void *)(intptr_t)button.tag, napi_tsfn_nonblocking);
    }
}
- (void)updateTabs:(NSDictionary *)config {
    NSArray<NSString *> *titles = config[@"labels"];
    NSInteger selected = [config[@"selected"] integerValue];
    NSRect frame = Frame(config);
    BOOL dark = [config[@"dark"] boolValue];
    CGFloat inset = [config[@"inset"] doubleValue];
    NSAppearance *appearance = [NSAppearance appearanceNamed:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
    if (self.appearance != appearance) self.appearance = appearance;
    if (!NSEqualRects(self.frame, frame)) self.frame = frame;
    self.track.frame = self.bounds;
    self.track.layer.cornerRadius = MIN([config[@"trackRadius"] doubleValue], MIN(NSWidth(frame), NSHeight(frame)) / 2);
    self.track.layer.backgroundColor = [NSColor colorWithWhite:dark ? 1 : 0 alpha:dark ? 0.09 : 0.06].CGColor;
    if (self.buttons.count != titles.count) {
        for (PilotTabButton *button in self.buttons) [button removeFromSuperview];
        NSMutableArray<PilotTabButton *> *buttons = [NSMutableArray arrayWithCapacity:titles.count];
        for (NSInteger i = 0; i < titles.count; i++) {
            PilotTabButton *button = [self makeButtonWithTag:i];
            [self addSubview:button positioned:NSWindowBelow relativeTo:self.capsule];
            [buttons addObject:button];
        }
        self.buttons = buttons;
    }
    NSRect bounds = NSInsetRect(self.bounds, inset, inset);
    CGFloat width = NSWidth(bounds) / titles.count;
    for (NSInteger i = 0; i < titles.count; i++) {
        NSRect segment = NSMakeRect(NSMinX(bounds) + width * i, NSMinY(bounds), width, NSHeight(bounds));
        BOOL active = i == selected;
        PilotTabButton *button = self.buttons[i];
        button.hidden = active;
        if (active) {
            self.capsule.frame = segment;
            self.capsule.cornerRadius = MIN([config[@"selectedRadius"] doubleValue], MIN(width, NSHeight(segment)) / 2);
            button = self.selectedButton;
            button.frame = self.capsule.bounds;
        } else {
            button.frame = segment;
        }
        button.attributedTitle = [[NSAttributedString alloc] initWithString:titles[i] attributes:@{
            NSFontAttributeName: [NSFont systemFontOfSize:NSHeight(frame) * 0.40 weight:active ? NSFontWeightSemibold : NSFontWeightMedium],
            NSForegroundColorAttributeName: active ? NSColor.labelColor : NSColor.secondaryLabelColor
        }];
    }
}
- (void)dealloc {
    if (_selection) napi_release_threadsafe_function(_selection, napi_tsfn_abort);
}
@end

@interface PilotTabsOverlay : NSView
@property PilotSegmentedControl *control;
@end

@implementation PilotTabsOverlay
- (BOOL)isFlipped { return YES; }
- (NSView *)hitTest:(NSPoint)point {
    NSView *hit = [super hitTest:point];
    return hit == self ? nil : hit;
}
@end

static char tabsAssociation;

static void DeliverSelection(napi_env env, napi_value callback, void *context, void *data) {
    if (!env || !callback) return;
    napi_value index, receiver;
    napi_create_int32(env, (int32_t)(intptr_t)data, &index);
    napi_get_undefined(env, &receiver);
    napi_call_function(env, receiver, callback, 1, &index, NULL);
}

static napi_value SetPluginTabs(napi_env env, napi_callback_info info) {
    if (@available(macOS 27.0, *)) {} else return JsBoolean(env, NO);
    size_t count = 3, length = 0;
    napi_value args[3];
    void *bytes = NULL;
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count < 2 ||
        napi_get_buffer_info(env, args[0], &bytes, &length) != napi_ok || length != sizeof(void *)) {
        return JsBoolean(env, NO);
    }
    NSView *root = (__bridge NSView *)(*(void **)bytes);
    if (!root.window || napi_get_value_string_utf8(env, args[1], NULL, 0, &length) != napi_ok) {
        return JsBoolean(env, NO);
    }
    NSMutableData *json = [NSMutableData dataWithLength:length + 1];
    napi_get_value_string_utf8(env, args[1], json.mutableBytes, json.length, &length);
    json.length = length;
    id config = [NSJSONSerialization JSONObjectWithData:json options:NSJSONReadingFragmentsAllowed error:NULL];
    PilotTabsOverlay *overlay = objc_getAssociatedObject(root, &tabsAssociation);
    if (config == NSNull.null) {
        [overlay removeFromSuperview];
        objc_setAssociatedObject(root, &tabsAssociation, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        return JsBoolean(env, YES);
    }
    if (![config isKindOfClass:NSDictionary.class]) return JsBoolean(env, NO);
    if (!overlay) {
        if (count != 3) return JsBoolean(env, NO);
        napi_value name;
        napi_threadsafe_function selection;
        napi_create_string_utf8(env, "DSH Plugin Tab Selection", NAPI_AUTO_LENGTH, &name);
        if (napi_create_threadsafe_function(env, args[2], NULL, name, 0, 1, NULL, NULL, NULL,
                                            DeliverSelection, &selection) != napi_ok) return JsBoolean(env, NO);
        napi_unref_threadsafe_function(env, selection);
        overlay = [[PilotTabsOverlay alloc] initWithFrame:root.bounds];
        PilotSegmentedControl *control = [[PilotSegmentedControl alloc] initWithFrame:NSZeroRect];
        control.selection = selection;
        overlay.control = control;
        [overlay addSubview:control];
        [root addSubview:overlay positioned:NSWindowAbove relativeTo:nil];
        objc_setAssociatedObject(root, &tabsAssociation, overlay, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    overlay.frame = root.bounds;
    [overlay.control updateTabs:config];
    return JsBoolean(env, YES);
}

static napi_value Apply(napi_env env, napi_callback_info info) {
    if (@available(macOS 26.0, *)) {
        size_t count = 3, length = 0;
        napi_value args[3];
        void *bytes = NULL;
        if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 3 ||
            napi_get_buffer_info(env, args[0], &bytes, &length) != napi_ok || length != sizeof(void *)) {
            napi_throw_type_error(env, NULL, "Invalid Electron window handle");
            return NULL;
        }
        NSView *root = (__bridge NSView *)(*(void **)bytes);
        if (!root || !root.superview) return JsBoolean(env, NO);
        if (napi_get_value_string_utf8(env, args[1], NULL, 0, &length) != napi_ok) {
            napi_throw_type_error(env, NULL, "Invalid glass geometry");
            return NULL;
        }
        NSMutableData *json = [NSMutableData dataWithLength:length + 1];
        napi_get_value_string_utf8(env, args[1], json.mutableBytes, json.length, &length);
        json.length = length;
        NSDictionary *update = [NSJSONSerialization JSONObjectWithData:json options:0 error:NULL];
        NSArray<NSDictionary *> *panes = update[@"panes"];
        NSArray<NSDictionary *> *regions = update[@"regions"];
        PilotUnderlay *layer = objc_getAssociatedObject(root, &association);
        if (!panes.count) {
            [layer removeFromSuperview];
            objc_setAssociatedObject(root, &association, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
            return JsBoolean(env, YES);
        }
        if (!layer) {
            layer = [[PilotUnderlay alloc] initWithFrame:root.bounds];
            layer.images = [NSMutableDictionary dictionary];
            layer.regions = [NSMutableDictionary dictionary];
            layer.clips = [NSMutableDictionary dictionary];
            objc_setAssociatedObject(root, &association, layer, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        }
        // Keep the native material between Electron's vibrancy view and Chromium.
        NSView *web = nil;
        for (NSView *child in root.subviews) {
            if (child != layer && ![child isKindOfClass:[NSVisualEffectView class]] && ![child isKindOfClass:PilotTabsOverlay.class]) {
                web = child;
                break;
            }
        }
        if (!web) return JsBoolean(env, NO);
        NSUInteger glassIndex = [root.subviews indexOfObjectIdenticalTo:layer];
        NSUInteger webIndex = [root.subviews indexOfObjectIdenticalTo:web];
        if (glassIndex == NSNotFound || glassIndex + 1 != webIndex) {
            [root addSubview:layer positioned:NSWindowBelow relativeTo:web];
        }
        layer.frame = root.bounds;

        [CATransaction begin];
        [CATransaction setDisableActions:YES];
        NSMutableSet *keptImages = [NSMutableSet set];
        NSRect sidebarFrame = NSZeroRect;
        for (NSUInteger index = 0; index < panes.count; index++) {
            NSDictionary *pane = panes[index];
            NSString *key = pane[@"id"];
            BOOL chatWallpaper = [key isEqualToString:@"chat"];
            NSView *imageView = layer.images[key];
            if (!imageView) {
                if (chatWallpaper) {
                    imageView = [[NSView alloc] initWithFrame:Frame(pane)];
                    imageView.wantsLayer = YES;
                    imageView.layer.masksToBounds = YES;
                    imageView.layer.contentsGravity = kCAGravityResizeAspectFill;
                } else {
                    NSImageView *fill = [[NSImageView alloc] initWithFrame:Frame(pane)];
                    fill.imageScaling = NSImageScaleAxesIndependently;
                    imageView = fill;
                }
                layer.images[key] = imageView;
                NSView *previous = index > 0 ? layer.images[panes[index - 1][@"id"]] : nil;
                if (previous) [layer addSubview:imageView positioned:NSWindowAbove relativeTo:previous];
                else [layer addSubview:imageView positioned:NSWindowBelow relativeTo:nil];
            }
            if (!NSEqualRects(imageView.frame, Frame(pane))) imageView.frame = Frame(pane);
            NSImage *decoded = DecodeImage(env, args[2], (uint32_t)index);
            if (decoded) {
                if (chatWallpaper) imageView.layer.contents = (__bridge id)[decoded CGImageForProposedRect:NULL context:nil hints:nil];
                else ((NSImageView *)imageView).image = decoded;
            }
            if ([key isEqualToString:@"sidebar"]) {
                sidebarFrame = imageView.frame;
                if ([pane[@"replaceHandoff"] boolValue]) {
                    NSImage *handoff = DecodeImage(env, args[2], (uint32_t)panes.count);
                    layer.sidebarHandoffContents = (__bridge id)[handoff CGImageForProposedRect:NULL context:nil hints:nil];
                }
            }
            if (chatWallpaper ? !imageView.layer.contents : !((NSImageView *)imageView).image) {
                [CATransaction commit];
                return JsBoolean(env, NO);
            }
            [keptImages addObject:key];
        }

        if (NSIsEmptyRect(sidebarFrame)) layer.sidebarHandoffContents = nil;
        NSMutableSet *keptRegions = [NSMutableSet set];
        NSAppearance *light = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
        NSAppearance *dark = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
        for (NSDictionary *item in regions) {
            NSString *key = item[@"id"];
            NSRect clipFrame = Frame(item[@"clip"]);
            NSRect glassFrame = Frame(item);
            glassFrame.origin.x -= clipFrame.origin.x;
            glassFrame.origin.y -= clipFrame.origin.y;
            PilotClipView *clip = layer.clips[key];
            NSGlassEffectView *glass = (NSGlassEffectView *)layer.regions[key];
            NSGlassEffectViewStyle style = [item[@"style"] isEqualToString:@"regular"]
                ? NSGlassEffectViewStyleRegular
                : NSGlassEffectViewStyleClear;
            if (!glass) {
                clip = [[PilotClipView alloc] initWithFrame:clipFrame];
                clip.clipsToBounds = YES;
                clip.glassLevel = [item[@"level"] integerValue];
                glass = [[NSGlassEffectView alloc] initWithFrame:glassFrame];
                glass.style = style;
                [clip addSubview:glass];
                // Keep switch tracks above a row whose glass is created on hover.
                PilotClipView *above = nil;
                for (NSView *sibling in layer.subviews) {
                    if ([sibling isKindOfClass:PilotClipView.class] && ((PilotClipView *)sibling).glassLevel > clip.glassLevel) {
                        above = (PilotClipView *)sibling;
                        break;
                    }
                }
                if (above) [layer addSubview:clip positioned:NSWindowBelow relativeTo:above];
                else [layer addSubview:clip];
                layer.clips[key] = clip;
                layer.regions[key] = glass;
            }
            if (glass.style != style) glass.style = style;
            NSArray<NSNumber *> *rgba = item[@"tint"];
            NSColor *tint = rgba ? [NSColor colorWithSRGBRed:rgba[0].doubleValue / 255
                                                      green:rgba[1].doubleValue / 255
                                                       blue:rgba[2].doubleValue / 255
                                                      alpha:rgba[3].doubleValue / 255] : nil;
            if (glass.tintColor != tint && ![glass.tintColor isEqual:tint]) glass.tintColor = tint;
            if (!NSEqualRects(clip.frame, clipFrame)) clip.frame = clipFrame;
            NSAppearance *appearance = [item[@"dark"] boolValue] ? dark : light;
            if (glass.appearance != appearance) glass.appearance = appearance;
            if (!NSEqualRects(glass.frame, glassFrame)) glass.frame = glassFrame;
            CGFloat radius = [item[@"radius"] doubleValue];
            if (glass.cornerRadius != radius) glass.cornerRadius = radius;
            if (clip.handoff || (layer.sidebarHandoffContents && [item[@"sidebarHandoff"] boolValue])) {
                UpdateSidebarHandoff(clip, glass, [item[@"sidebarHandoff"] boolValue] ? layer.sidebarHandoffContents : nil, sidebarFrame, radius);
            }
            [keptRegions addObject:key];
        }
        for (NSString *key in layer.regions.allKeys) {
            if ([keptRegions containsObject:key]) continue;
            [layer.clips[key] removeFromSuperview];
            [layer.clips removeObjectForKey:key];
            [layer.regions removeObjectForKey:key];
        }
        for (NSString *key in layer.images.allKeys) {
            if ([keptImages containsObject:key]) continue;
            [layer.images[key] removeFromSuperview];
            [layer.images removeObjectForKey:key];
        }
        [layer syncHandoff];
        [CATransaction commit];
        return JsBoolean(env, YES);
    }
    return JsBoolean(env, NO);
}

static napi_value Available(napi_env env, napi_callback_info info) {
    if (@available(macOS 26.0, *)) return JsBoolean(env, YES);
    return JsBoolean(env, NO);
}

NAPI_MODULE_INIT() {
    napi_property_descriptor methods[] = {
        { .utf8name = "apply", .method = Apply },
        { .utf8name = "available", .method = Available },
        { .utf8name = "setPluginTabs", .method = SetPluginTabs },
    };
    napi_define_properties(env, exports, sizeof(methods) / sizeof(methods[0]), methods);
    return exports;
}
