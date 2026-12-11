//! Thin AppKit bridge: window glass, Quick Look, sharing, Open With, Finder icons and the file pasteboard.

use std::cell::RefCell;
use std::ffi::c_int;
use std::ptr::NonNull;
use std::sync::OnceLock;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{AllocAnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel};
use objc2_app_kit::{
    NSAlert, NSAlertFirstButtonReturn, NSAlertStyle, NSAutoresizingMaskOptions, NSBitmapImageFileType,
    NSBitmapImageRep, NSColor, NSEvent, NSEventModifierFlags, NSEventType, NSImage, NSMenu,
    NSMenuDidAddItemNotification, NSMenuDidBeginTrackingNotification, NSPasteboard, NSPasteboardTypeFileURL,
    NSPasteboardWriting, NSSharingServicePicker, NSTitlebarSeparatorStyle, NSView, NSVisualEffectBlendingMode,
    NSVisualEffectMaterial, NSVisualEffectState, NSVisualEffectView, NSWindow, NSWindowDelegate, NSWindowOrderingMode,
    NSWorkspace,
};
use objc2_foundation::{
    NSArray, NSDictionary, NSError, NSFileManager, NSInteger, NSNotification, NSNotificationCenter, NSPoint, NSRect,
    NSRectEdge, NSSize, NSString, NSURL,
};
use objc2_quick_look_thumbnailing::{
    QLThumbnailGenerationRequest, QLThumbnailGenerationRequestRepresentationTypes, QLThumbnailGenerator,
    QLThumbnailRepresentation,
};
use objc2_quick_look_ui::{QLPreviewItem, QLPreviewPanel, QLPreviewPanelDataSource, QLPreviewPanelDelegate};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

/// A key pressed while the Quick Look panel is key, replayed in the webview.
#[derive(Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
pub struct PanelKey {
    key: String,
    shift: bool,
    meta: bool,
    alt: bool,
    ctrl: bool,
}

/// DOM `KeyboardEvent.key` for an AppKit virtual key code, if it's a named key.
fn dom_key(code: u16) -> Option<&'static str> {
    Some(match code {
        36 => "Enter",
        48 => "Tab",
        49 => " ",
        51 => "Backspace",
        53 => "Escape",
        115 => "Home",
        119 => "End",
        123 => "ArrowLeft",
        124 => "ArrowRight",
        125 => "ArrowDown",
        126 => "ArrowUp",
        _ => return None,
    })
}

fn forward_key(event: &NSEvent) -> bool {
    let Some(app) = APP.get() else { return false };
    if event.r#type() != NSEventType::KeyDown {
        return false;
    }
    let key = match dom_key(event.keyCode()) {
        Some(k) => k.to_owned(),
        None => match event.charactersIgnoringModifiers() {
            Some(c) if !c.is_empty() => c.to_string(),
            _ => return false,
        },
    };
    let flags = event.modifierFlags();
    let key = PanelKey {
        key,
        shift: flags.contains(NSEventModifierFlags::Shift),
        meta: flags.contains(NSEventModifierFlags::Command),
        alt: flags.contains(NSEventModifierFlags::Option),
        ctrl: flags.contains(NSEventModifierFlags::Control),
    };
    app.emit("quicklook-key", key).is_ok()
}

static APP: OnceLock<AppHandle> = OnceLock::new();

// Observer tokens live as long as the app: dropping one drops the observation. Thread-local because
// AppKit is main-thread only and objc2's tokens are neither `Send` nor `Sync`.
thread_local! {
    static MENU_OBSERVERS: RefCell<Vec<Retained<ProtocolObject<dyn NSObjectProtocol>>>> = const { RefCell::new(Vec::new()) };
}

/// Lets the Quick Look panel forward the keys it doesn't handle to the webview.
pub fn init(app: &AppHandle) {
    let _ = APP.set(app.clone());
    show_menu_images();
}

/// macOS 27 hides menu item images for apps linked against the 27 SDK unless the item asks for
/// them (NSMenuItem.preferredImageVisibility), and muda only ever sets the image itself — so every
/// tag dot and Open With icon comes up blank. muda keeps its menu items to itself, so rather than
/// reaching for them, watch for menus gaining items and for menus about to be shown and opt their
/// images in. A no-op before macOS 27, where the selector doesn't exist.
fn show_menu_images() {
    let center = NSNotificationCenter::defaultCenter();
    // Items are attached when the menu is built and drawn on a later click: watch both moments.
    let names = unsafe { [NSMenuDidAddItemNotification, NSMenuDidBeginTrackingNotification] };
    MENU_OBSERVERS.with_borrow_mut(|observers| {
        observers.extend(names.into_iter().map(|name| {
            let block = RcBlock::new(|note: NonNull<NSNotification>| {
                // Menus are AppKit's main-thread objects and only change there.
                if MainThreadMarker::new().is_none() {
                    return;
                }
                // SAFETY: AppKit passes the notification it just posted.
                let menu = unsafe { note.as_ref() }.object().and_then(|o| o.downcast::<NSMenu>().ok());
                if let Some(menu) = menu {
                    reveal_images(&menu);
                }
            });
            unsafe { center.addObserverForName_object_queue_usingBlock(Some(name), None, None, &block) }
        }));
    });
}

/// Makes the images on a menu's items visible, whatever AppKit's default policy is.
fn reveal_images(menu: &NSMenu) {
    for item in menu.itemArray().iter() {
        if item.image().is_none() || !item.respondsToSelector(sel!(setPreferredImageVisibility:)) {
            continue;
        }
        // SAFETY: the selector exists from macOS 27 on; `NSMenuItemImageVisibilityVisible` is 1.
        let _: () = unsafe { msg_send![&*item, setPreferredImageVisibility: 1isize] };
    }
}

struct SourceIvars {
    urls: RefCell<Vec<Retained<NSURL>>>,
    /// Each item's icon on screen, for the zoom in and out; `None` when scrolled away.
    frames: RefCell<Vec<Option<NSRect>>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = SourceIvars]
    struct PreviewSource;

    unsafe impl NSObjectProtocol for PreviewSource {}

    unsafe impl NSWindowDelegate for PreviewSource {}

    unsafe impl QLPreviewPanelDelegate for PreviewSource {
        /// The panel takes key focus, so arrows/space/esc land here instead of the
        /// file list. Replay them in the webview so the selection moves and the
        /// panel follows, like Finder.
        #[unsafe(method(previewPanel:handleEvent:))]
        fn handle_event(&self, _panel: Option<&QLPreviewPanel>, event: Option<&NSEvent>) -> bool {
            event.is_some_and(forward_key)
        }

        /// Where the panel zooms from and back to, like Finder; a zero rect fades instead.
        #[unsafe(method(previewPanel:sourceFrameOnScreenForPreviewItem:))]
        fn source_frame(&self, panel: Option<&QLPreviewPanel>, item: &ProtocolObject<dyn QLPreviewItem>) -> NSRect {
            self.index_of(panel, item)
                .and_then(|i| self.ivars().frames.borrow().get(i).copied().flatten())
                .unwrap_or(NSRect::ZERO)
        }

        /// The image drawn during the zoom: the file's Finder icon.
        #[unsafe(method_id(previewPanel:transitionImageForPreviewItem:contentRect:))]
        fn transition_image(
            &self,
            panel: Option<&QLPreviewPanel>,
            item: &ProtocolObject<dyn QLPreviewItem>,
            content: *mut NSRect,
        ) -> Option<Retained<NSImage>> {
            let icon = self.icon_of(panel, item);
            // Out-param: the part of the image showing the document; for an icon, all of it.
            if let Some(icon) = &icon
                && !content.is_null()
            {
                // SAFETY: AppKit passes a writable rect for the duration of the call.
                unsafe { *content = NSRect::new(NSPoint::ZERO, icon.size()) };
            }
            icon
        }
    }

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
        let this = Self::alloc(mtm).set_ivars(SourceIvars { urls: RefCell::default(), frames: RefCell::default() });
        unsafe { msg_send![super(this), init] }
    }

    fn icon_of(
        &self,
        panel: Option<&QLPreviewPanel>,
        item: &ProtocolObject<dyn QLPreviewItem>,
    ) -> Option<Retained<NSImage>> {
        let path = self.ivars().urls.borrow().get(self.index_of(panel, item)?)?.path()?;
        Some(NSWorkspace::sharedWorkspace().iconForFile(&path))
    }

    /// Matched by URL, not identity: the panel may hand back an item from before the
    /// selection last changed. Falls back to the panel's current index.
    fn index_of(&self, panel: Option<&QLPreviewPanel>, item: &ProtocolObject<dyn QLPreviewItem>) -> Option<usize> {
        let urls = self.ivars().urls.borrow();
        let path = unsafe { item.previewItemURL() }.and_then(|u| u.path());
        path.and_then(|p| urls.iter().position(|u| u.path().is_some_and(|q| q.isEqualToString(&p))))
            .or_else(|| panel.and_then(|p| usize::try_from(unsafe { p.currentPreviewItemIndex() }).ok()))
            .filter(|&i| i < urls.len())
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

/// A webview rect (CSS pixels, origin top-left) in `view`'s coordinates. The webview fills
/// the content view, whose y axis points up unless flipped.
fn view_rect(view: &NSView, a: &Anchor) -> NSRect {
    let y = if view.isFlipped() { a.y } else { view.bounds().size.height - a.y - a.height };
    NSRect::new(NSPoint::new(a.x, y), NSSize::new(a.width, a.height))
}

/// Converts a webview rect to screen coordinates.
fn to_screen(window: &NSWindow, anchor: &Anchor) -> Option<NSRect> {
    let view = window.contentView()?;
    Some(window.convertRectToScreen(view.convertRect_toView(view_rect(&view, anchor), None)))
}

/// Must run on the main thread. The panel becomes key when shown; keys it doesn't
/// use come back through `previewPanel:handleEvent:` and are replayed in the webview.
/// `frames` are the items' icons in webview coordinates, which the panel zooms from.
pub fn quick_look(
    mtm: MainThreadMarker,
    window: Option<&NSWindow>,
    paths: &[String],
    frames: &[Option<Anchor>],
    index: usize,
    action: QuickLook,
) {
    let panel = unsafe { QLPreviewPanel::sharedPreviewPanel(mtm) };
    let Some(panel) = panel else { return };
    let visible = panel.isVisible();
    let screen: Vec<_> = frames.iter().map(|f| f.as_ref().zip(window).and_then(|(a, w)| to_screen(w, a))).collect();
    SOURCE.with_borrow(|slot| {
        if let Some(source) = slot {
            *source.ivars().frames.borrow_mut() = screen.clone();
        }
    });
    match action {
        // `close` (not `orderOut`) runs the zoom back to the item.
        QuickLook::Close | QuickLook::Toggle if visible => return panel.close(),
        QuickLook::Close | QuickLook::Update if !visible => return,
        _ if paths.is_empty() => return panel.close(),
        _ => {}
    }
    SOURCE.with_borrow_mut(|slot| {
        let source = slot.get_or_insert_with(|| PreviewSource::new(mtm));
        *source.ivars().urls.borrow_mut() = paths.iter().map(|p| file_url(p)).collect();
        *source.ivars().frames.borrow_mut() = screen;
        unsafe {
            panel.setDataSource(Some(ProtocolObject::from_ref(&**source)));
            panel.setDelegate(Some(AsRef::<AnyObject>::as_ref(&**source)));
            panel.reloadData();
            panel.setCurrentPreviewItemIndex(index as NSInteger);
        }
    });
    if !visible {
        panel.makeKeyAndOrderFront(None);
    }
}

thread_local! {
    // Keep the picker alive while its popover is up.
    static PICKER: RefCell<Option<Retained<NSSharingServicePicker>>> = const { RefCell::new(None) };
}

/// A rect in the webview's coordinates: CSS pixels, origin top-left.
#[derive(serde::Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
pub struct Anchor {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Shows the system Share menu for `paths` next to `anchor`. Must run on the main thread.
pub fn share(window: &NSWindow, paths: &[String], anchor: Anchor) {
    let Some(view) = window.contentView() else { return };
    let urls: Vec<_> = paths.iter().map(|p| file_url(p)).collect();
    let items = NSArray::from_retained_slice(&urls);
    // SAFETY: NSSharingServicePicker takes an untyped array of shareable objects; NSURL is one.
    let items = unsafe { &*(&*items as *const NSArray<NSURL>).cast::<NSArray<AnyObject>>() };
    let picker = unsafe { NSSharingServicePicker::initWithItems(NSSharingServicePicker::alloc(), items) };
    picker.showRelativeToRect_ofView_preferredEdge(view_rect(&view, &anchor), &view, NSRectEdge::MinY);
    PICKER.with_borrow_mut(|slot| *slot = Some(picker));
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
pub struct App {
    name: String,
    path: String,
}

/// Apps that can open `path`, the default one first.
pub fn open_with_apps(path: &str) -> Vec<App> {
    let ws = NSWorkspace::sharedWorkspace();
    let url = file_url(path);
    let default = ws.URLForApplicationToOpenURL(&url);
    let fm = NSFileManager::defaultManager();
    let mut seen = std::collections::HashSet::new();
    default
        .into_iter()
        .chain(ws.URLsForApplicationsToOpenURL(&url))
        .filter_map(|u| u.path())
        .map(|p| p.to_string())
        .filter(|p| seen.insert(p.clone()))
        .map(|path| {
            let name = fm.displayNameAtPath(&NSString::from_str(&path)).to_string();
            App { name: name.strip_suffix(".app").unwrap_or(&name).to_owned(), path }
        })
        .collect()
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

/// A Quick Look thumbnail of `path` (Finder's own, from the system cache when it has one)
/// fitting `px`×`px`, as PNG. Blocks until Quick Look answers; call off the main thread.
pub fn thumbnail_png(path: &str, px: f64) -> Option<Vec<u8>> {
    let request = unsafe {
        QLThumbnailGenerationRequest::initWithFileAtURL_size_scale_representationTypes(
            QLThumbnailGenerationRequest::alloc(),
            &file_url(path),
            NSSize::new(px, px),
            1.0,
            QLThumbnailGenerationRequestRepresentationTypes::Thumbnail,
        )
    };
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    // The block runs on Quick Look's own queue, not this thread: capture only Send state.
    let done = RcBlock::new(move |rep: *mut QLThumbnailRepresentation, _error: *mut NSError| {
        // SAFETY: Quick Look passes a valid representation or null.
        let image = unsafe { rep.as_ref() }.map(|r| unsafe { r.CGImage() });
        let rep = image.map(|cg| NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), &cg));
        let png = rep.and_then(|r| unsafe {
            r.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
        });
        let _ = tx.try_send(png.map(|d| d.to_vec()));
    });
    unsafe {
        QLThumbnailGenerator::sharedGenerator().generateBestRepresentationForRequest_completionHandler(&request, &done)
    };
    // Quick Look answers from its cache in milliseconds; three seconds is generous and keeps
    // a stuck generator from holding a blocking thread for the rest of the session.
    rx.recv_timeout(std::time::Duration::from_secs(3)).ok().flatten()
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

const BLUR_RADIUS: c_int = 60;

type CgsConnection = usize;
type SetBlurFn = unsafe extern "C" fn(CgsConnection, c_int, c_int) -> c_int;
type ConnectionFn = unsafe extern "C" fn() -> CgsConnection;

fn dlsym_fn<T>(symbol: &std::ffi::CStr) -> Option<T> {
    let ptr = unsafe { libc::dlsym(libc::RTLD_DEFAULT, symbol.as_ptr()) };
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
    let set_blur = dlsym_fn::<SetBlurFn>(c"CGSSetWindowBackgroundBlurRadius");
    let connection = dlsym_fn::<ConnectionFn>(c"CGSDefaultConnectionForThread")
        .or_else(|| dlsym_fn(c"CGSMainConnectionID"))
        .map(|f| unsafe { f() });
    if let (Some(set_blur), Some(conn)) = (set_blur, connection.filter(|c| *c != 0)) {
        unsafe { set_blur(conn, window.windowNumber() as c_int, radius) };
    }
}

/// Runs `body` inside `tell application "Finder"`, with `args` available as `argv`.
pub fn finder(body: &str, args: &[String]) -> crate::error::Result<()> {
    let script = format!("on run argv\ntell application \"Finder\"\n{body}\nend tell\nend run");
    let out = std::process::Command::new("/usr/bin/osascript").arg("-e").arg(script).args(args).output()?;
    if out.status.success() {
        Ok(())
    } else {
        Err(crate::error::Error::Msg(String::from_utf8_lossy(&out.stderr).trim().to_owned()))
    }
}

/// Modal alert; true when the user picks `action`. A destructive action is a warning whose
/// default (Return) is Cancel; otherwise `action` is the default.
pub fn confirm(mtm: MainThreadMarker, message: &str, info: &str, action: &str, destructive: bool) -> bool {
    let alert = NSAlert::new(mtm);
    alert.setAlertStyle(if destructive { NSAlertStyle::Warning } else { NSAlertStyle::Informational });
    alert.setMessageText(&NSString::from_str(message));
    alert.setInformativeText(&NSString::from_str(info));
    let act = alert.addButtonWithTitle(&NSString::from_str(action));
    let cancel = alert.addButtonWithTitle(&NSString::from_str("Cancel"));
    if destructive {
        act.setHasDestructiveAction(true);
        // Cancel is the default (Return) so a stray keypress can't destroy work.
        act.setKeyEquivalent(&NSString::from_str(""));
        cancel.setKeyEquivalent(&NSString::from_str("\r"));
    }
    alert.runModal() == NSAlertFirstButtonReturn
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thumbnails_an_image() {
        let d = tempfile::tempdir().unwrap();
        let png = d.path().join("a.png");
        // A 1×1 PNG: no system files or NSWorkspace needed.
        const PIXEL: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01\0\0\0\x01\x08\x06\0\0\0\x1f\x15\xc4\x89\0\0\0\rIDATx\x9cc\xf8\xcf\xc0\xf0\x1f\0\x05\0\x01\xff\x89\x99=\x1d\0\0\0\0IEND\xaeB`\x82";
        std::fs::write(&png, PIXEL).unwrap();
        let thumb = thumbnail_png(png.to_str().unwrap(), 64.0).unwrap();
        assert!(thumb.starts_with(b"\x89PNG"));
    }
}
