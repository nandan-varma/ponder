//! Thin AppKit bridge: window glass, Quick Look, Finder icons and the file pasteboard.

use std::cell::RefCell;
use std::ffi::{c_char, c_int, c_void};

use objc2::rc::Retained;
use objc2::runtime::{NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{AllocAnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send};
use objc2_app_kit::{
    NSAutoresizingMaskOptions, NSBitmapImageFileType, NSBitmapImageRep, NSColor, NSPasteboard, NSPasteboardTypeFileURL,
    NSPasteboardWriting, NSTitlebarSeparatorStyle, NSVisualEffectBlendingMode, NSVisualEffectMaterial,
    NSVisualEffectState, NSVisualEffectView, NSWindow, NSWindowOrderingMode, NSWorkspace,
};
use objc2_foundation::{NSArray, NSDictionary, NSInteger, NSPoint, NSRect, NSSize, NSString, NSURL};
use objc2_quick_look_ui::{QLPreviewItem, QLPreviewPanel, QLPreviewPanelDataSource};

struct SourceIvars {
    urls: RefCell<Vec<Retained<NSURL>>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = SourceIvars]
    struct PreviewSource;

    unsafe impl NSObjectProtocol for PreviewSource {}

    unsafe impl QLPreviewPanelDataSource for PreviewSource {
        #[unsafe(method(numberOfPreviewItemsInPreviewPanel:))]
        fn count(&self, _panel: Option<&QLPreviewPanel>) -> NSInteger {
            self.ivars().urls.borrow().len() as NSInteger
        }

        #[unsafe(method_id(previewPanel:previewItemAtIndex:))]
        fn item(
            &self,
            _panel: Option<&QLPreviewPanel>,
            index: NSInteger,
        ) -> Option<Retained<ProtocolObject<dyn QLPreviewItem>>> {
            let urls = self.ivars().urls.borrow();
            urls.get(index as usize).map(|u| ProtocolObject::from_retained(u.clone()))
        }
    }
);

impl PreviewSource {
    fn new(mtm: MainThreadMarker) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(SourceIvars { urls: RefCell::default() });
        unsafe { msg_send![super(this), init] }
    }
}

thread_local! {
    // The panel holds its data source weakly; keep ours alive on the main thread.
    static SOURCE: RefCell<Option<Retained<PreviewSource>>> = const { RefCell::new(None) };
}

fn file_url(path: &str) -> Retained<NSURL> {
    NSURL::fileURLWithPath(&NSString::from_str(path))
}

pub enum QuickLook {
    /// Open the panel, or close it if already showing.
    Toggle,
    /// Refresh the items only if the panel is open (selection changed).
    Update,
    Close,
}

/// Must run on the main thread. The panel is ordered front without becoming key,
/// so the file list keeps keyboard focus — arrow keys move the selection like Finder.
pub fn quick_look(mtm: MainThreadMarker, paths: &[String], index: usize, action: QuickLook) {
    let panel = unsafe { QLPreviewPanel::sharedPreviewPanel(mtm) };
    let Some(panel) = panel else { return };
    let visible = panel.isVisible();
    match action {
        QuickLook::Close | QuickLook::Toggle if visible => return panel.orderOut(None),
        QuickLook::Close | QuickLook::Update if !visible => return,
        _ if paths.is_empty() => return panel.orderOut(None),
        _ => {}
    }
    SOURCE.with_borrow_mut(|slot| {
        let source = slot.get_or_insert_with(|| PreviewSource::new(mtm));
        *source.ivars().urls.borrow_mut() = paths.iter().map(|p| file_url(p)).collect();
        unsafe {
            panel.setDataSource(Some(ProtocolObject::from_ref(&**source)));
            panel.reloadData();
            panel.setCurrentPreviewItemIndex(index as NSInteger);
        }
    });
    if !visible {
        panel.orderFront(None);
    }
}

pub fn quick_look_visible(mtm: MainThreadMarker) -> bool {
    let exists = unsafe { QLPreviewPanel::sharedPreviewPanelExists(mtm) };
    exists && unsafe { QLPreviewPanel::sharedPreviewPanel(mtm) }.is_some_and(|p| p.isVisible())
}

/// The icon Finder would show for `path`, rendered as a `px`×`px` PNG.
pub fn icon_png(path: &str, px: f64) -> Option<Vec<u8>> {
    let image = NSWorkspace::sharedWorkspace().iconForFile(&NSString::from_str(path));
    let mut rect = NSRect::new(NSPoint::ZERO, NSSize::new(px, px));
    let cg = unsafe { image.CGImageForProposedRect_context_hints(&mut rect, None, None) }?;
    let rep = NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), &cg);
    let png = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }?;
    Some(png.to_vec())
}

/// Puts file URLs on the general pasteboard so Finder and other apps can paste them.
pub fn write_files(paths: &[String]) -> bool {
    let pb = NSPasteboard::generalPasteboard();
    pb.clearContents();
    let urls: Vec<_> =
        paths.iter().map(|p| ProtocolObject::<dyn NSPasteboardWriting>::from_retained(file_url(p))).collect();
    pb.writeObjects(&NSArray::from_retained_slice(&urls))
}

pub fn read_files() -> Vec<String> {
    let pb = NSPasteboard::generalPasteboard();
    let Some(items) = pb.pasteboardItems() else { return vec![] };
    items
        .iter()
        .filter_map(|item| item.stringForType(unsafe { NSPasteboardTypeFileURL }))
        .filter_map(|s| NSURL::URLWithString(&s))
        .filter_map(|u| u.path())
        .map(|p| p.to_string())
        .collect()
}

const BLUR_RADIUS: c_int = 24;

type CgsConnection = usize;
type SetBlurFn = unsafe extern "C" fn(CgsConnection, c_int, c_int) -> c_int;
type ConnectionFn = unsafe extern "C" fn() -> CgsConnection;

unsafe extern "C" {
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
}

fn dlsym_fn<T>(symbol: &[u8]) -> Option<T> {
    const RTLD_DEFAULT: *mut c_void = -2isize as *mut c_void;
    let ptr = unsafe { dlsym(RTLD_DEFAULT, symbol.as_ptr().cast()) };
    (!ptr.is_null()).then(|| unsafe { std::mem::transmute_copy(&ptr) })
}

/// Frosted-glass window: the desktop behind is blurred by WindowServer
/// (`CGSSetWindowBackgroundBlurRadius`, private) and CSS tints each surface.
/// Ported from monocode. Must run on the main thread.
pub fn enable_glass(window: &NSWindow) {
    window.setOpaque(false);
    // Fully clear + shadow draws a chamfered gap at the corners; 1% alpha doesn't.
    window.setBackgroundColor(Some(&NSColor::clearColor().colorWithAlphaComponent(0.01)));
    window.setHasShadow(true);
    window.setTitlebarSeparatorStyle(NSTitlebarSeparatorStyle::None);

    // A near-invisible effect view below the WKWebView keeps CSS backdrop
    // filters stable during repaints; a plain NSView doesn't.
    if let Some(content) = window.contentView() {
        let backing = NSVisualEffectView::initWithFrame(NSVisualEffectView::alloc(window.mtm()), content.bounds());
        backing.setMaterial(NSVisualEffectMaterial::UnderWindowBackground);
        backing.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
        backing.setState(NSVisualEffectState::Active);
        backing.setAlphaValue(0.01);
        backing.setAutoresizingMask(
            NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
        );
        content.addSubview_positioned_relativeTo(&backing, NSWindowOrderingMode::Below, None);
    }

    set_blur(window, BLUR_RADIUS);
}

/// Changes the WindowServer blur radius behind `window` (0 disables it).
pub fn set_blur(window: &NSWindow, radius: c_int) {
    let set_blur = dlsym_fn::<SetBlurFn>(b"CGSSetWindowBackgroundBlurRadius\0");
    let connection = dlsym_fn::<ConnectionFn>(b"CGSDefaultConnectionForThread\0")
        .or_else(|| dlsym_fn(b"CGSMainConnectionID\0"))
        .map(|f| unsafe { f() });
    if let (Some(set_blur), Some(conn)) = (set_blur, connection.filter(|c| *c != 0)) {
        unsafe { set_blur(conn, window.windowNumber() as c_int, radius) };
    }
}
