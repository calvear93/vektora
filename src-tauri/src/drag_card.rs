//! The card of a tab that is carried out of the windows of the app. A page draws
//! nothing outside its window, so there it is a small window of the system: it follows
//! the pointer, is on top of all, and takes neither the pointer nor the keyboard.
//!
//! It lives in a thread of its own, from when a tab leaves its window until the tab is
//! let go. When no button of the pointer is down any more it ends by itself: it is never
//! left on the screen by a page that did not say so.

use serde::{Deserialize, Serialize};

/// The colors of the card, as `0xRRGGBB`.
#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
pub struct Ink {
    pub accent: u32,
    pub background: u32,
    pub foreground: u32,
    pub line: u32,
}

/// What letting the tab go does: over another window of the app, and over none.
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
pub struct Hints {
    pub other: String,
    pub own: String,
}

/// A tab that is carried, as the page tells of it.
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
pub struct Carried {
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    pub hints: Hints,
    pub ink: Ink,
}

/// What the card says.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Card {
    pub title: String,
    pub hint: String,
    pub ink: Ink,
    /// How many pixels of the screen one of the page takes.
    pub scale: f64,
}

/// The longest title that is written: a line of it is all there is room for.
const LONGEST: usize = 48;

/// The card of a tab over a window of the app, or over none.
pub fn card_of(tab: &Carried, is_over_other: bool, scale: f64) -> Card {
    let mut title: String = tab.label.chars().take(LONGEST).collect();

    if tab.label.chars().count() > LONGEST {
        title.push('…');
    }

    Card {
        title,
        hint: if is_over_other { &tab.hints.other } else { &tab.hints.own }.clone(),
        ink: tab.ink,
        scale: scale.clamp(1.0, 4.0),
    }
}

/// A color as the system takes it: the red at the end.
#[cfg_attr(not(windows), allow(dead_code))]
fn system_color(color: u32) -> u32 {
    (color & 0xFF) << 16 | (color & 0xFF00) | (color >> 16 & 0xFF)
}

/// Shows the card, or changes what it says. Gives whether there is one: only Windows.
#[cfg(windows)]
pub fn show(card: Card) -> bool {
    native::show(card)
}

#[cfg(not(windows))]
pub fn show(_card: Card) -> bool {
    false
}

/// Hides the card, for the page draws the tab itself while it is over its window.
pub fn hide() {
    #[cfg(windows)]
    native::hide();
}

/// Ends the card.
pub fn end() {
    #[cfg(windows)]
    native::end();
}

#[cfg(windows)]
mod native {
    use super::{system_color, Card};
    use parking_lot::Mutex;
    use std::cell::RefCell;
    use std::ptr::{null, null_mut};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::Duration;
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows_sys::Win32::Graphics::Gdi::*;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::*;

    /// How far from the pointer the card is.
    const AWAY: f64 = 14.0;
    const PADDING: f64 = 12.0;
    const MARK: f64 = 10.0;
    const TITLE: f64 = 13.0;
    const HINT: f64 = 12.0;
    const GAP: f64 = 4.0;
    const RADIUS: f64 = 10.0;
    const WIDEST: f64 = 360.0;
    const OPACITY: u8 = 240;

    /// How often it goes to where the pointer is.
    const STEP: Duration = Duration::from_millis(8);

    struct Shared {
        card: Mutex<Card>,
        is_changed: AtomicBool,
        is_shown: AtomicBool,
        is_over: AtomicBool,
    }

    static CURRENT: Mutex<Option<Arc<Shared>>> = Mutex::new(None);

    thread_local! {
        /// What the window of this thread paints.
        static PAINTED: RefCell<Card> = RefCell::new(Card::default());
    }

    pub fn show(card: Card) -> bool {
        let mut current = CURRENT.lock();

        if let Some(shared) = current.as_ref().filter(|shared| !shared.is_over.load(Ordering::Relaxed)) {
            let mut shown = shared.card.lock();

            if *shown != card {
                *shown = card;
                shared.is_changed.store(true, Ordering::Release);
            }
            shared.is_shown.store(true, Ordering::Release);

            return true;
        }

        let shared = Arc::new(Shared {
            card: Mutex::new(card),
            is_changed: AtomicBool::new(true),
            is_shown: AtomicBool::new(true),
            is_over: AtomicBool::new(false),
        });
        let own = shared.clone();
        let started = std::thread::Builder::new()
            .name("drag-card".into())
            .spawn(move || {
                follow(&own);
                own.is_over.store(true, Ordering::Release);
            })
            .is_ok();

        if started {
            *current = Some(shared);
        }

        started
    }

    pub fn hide() {
        if let Some(shared) = CURRENT.lock().as_ref() {
            shared.is_shown.store(false, Ordering::Release);
        }
    }

    pub fn end() {
        if let Some(shared) = CURRENT.lock().take() {
            shared.is_over.store(true, Ordering::Release);
        }
    }

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain([0]).collect()
    }

    fn pressed() -> bool {
        // SAFETY: it only reads the state of two buttons
        unsafe {
            GetAsyncKeyState(i32::from(VK_LBUTTON)) < 0
                || GetAsyncKeyState(i32::from(VK_RBUTTON)) < 0
        }
    }

    fn font(size: f64, scale: f64, weight: u32) -> HFONT {
        let face = wide("Segoe UI");

        // SAFETY: the name of the face outlives the call; the caller deletes the font
        unsafe {
            CreateFontW(
                -(size * scale).round() as i32,
                0,
                0,
                0,
                weight as i32,
                0,
                0,
                0,
                u32::from(DEFAULT_CHARSET),
                u32::from(OUT_DEFAULT_PRECIS),
                u32::from(CLIP_DEFAULT_PRECIS),
                u32::from(CLEARTYPE_QUALITY),
                0,
                face.as_ptr(),
            )
        }
    }

    /// The room a line of text takes.
    unsafe fn measure(context: HDC, text: &str, font: HFONT) -> (i32, i32) {
        let old = SelectObject(context, font);
        let mut line = wide(text);
        let mut room = RECT { left: 0, top: 0, right: 0, bottom: 0 };

        DrawTextW(
            context,
            line.as_mut_ptr(),
            -1,
            &mut room,
            DT_CALCRECT | DT_SINGLELINE | DT_NOPREFIX,
        );
        SelectObject(context, old);

        (room.right, room.bottom)
    }

    unsafe fn write(context: HDC, text: &str, font: HFONT, color: u32, mut room: RECT) {
        let old = SelectObject(context, font);
        let mut line = wide(text);

        SetTextColor(context, system_color(color));
        DrawTextW(
            context,
            line.as_mut_ptr(),
            -1,
            &mut room,
            DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS,
        );
        SelectObject(context, old);
    }

    /// The card, on a window of its size.
    unsafe fn paint(window: HWND) {
        let mut painting: PAINTSTRUCT = std::mem::zeroed();
        let context = BeginPaint(window, &mut painting);
        let mut room = RECT { left: 0, top: 0, right: 0, bottom: 0 };

        GetClientRect(window, &mut room);
        PAINTED.with(|painted| {
            let card = painted.borrow();
            let px = |size: f64| (size * card.scale).round() as i32;
            let radius = px(RADIUS) * 2;
            let ground = CreateSolidBrush(system_color(card.ink.background));
            let edge = CreatePen(PS_SOLID, px(1.0), system_color(card.ink.line));
            let (old_brush, old_pen) = (SelectObject(context, ground), SelectObject(context, edge));

            RoundRect(context, 0, 0, room.right, room.bottom, radius, radius);

            // the color of the tab, before its name
            let ink = CreateSolidBrush(system_color(card.ink.accent));
            let none = GetStockObject(NULL_PEN);
            let (title, hint) = (font(TITLE, card.scale, FW_SEMIBOLD), font(HINT, card.scale, FW_NORMAL));
            let (_, tall) = measure(context, &card.title, title);
            let top = px(PADDING) + (tall - px(MARK)) / 2;

            SelectObject(context, ink);
            SelectObject(context, none);
            Ellipse(context, px(PADDING), top, px(PADDING + MARK) + 1, top + px(MARK) + 1);

            SetBkMode(context, TRANSPARENT as i32);

            let right = room.right - px(PADDING);

            write(
                context,
                &card.title,
                title,
                card.ink.foreground,
                RECT { left: px(PADDING + MARK + 8.0), top: px(PADDING), right, bottom: room.bottom },
            );
            write(
                context,
                &card.hint,
                hint,
                card.ink.foreground,
                RECT { left: px(PADDING), top: px(PADDING + GAP) + tall, right, bottom: room.bottom },
            );

            SelectObject(context, old_brush);
            SelectObject(context, old_pen);
            for made in [ground, ink, edge, title, hint] {
                DeleteObject(made);
            }
        });
        EndPaint(window, &painting);
    }

    unsafe extern "system" fn answer(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        match message {
            WM_PAINT => {
                paint(window);
                0
            }
            WM_ERASEBKGND => 1,
            // it is never what the pointer is on, nor what has the keyboard
            WM_NCHITTEST => HTTRANSPARENT as LRESULT,
            WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
            _ => DefWindowProcW(window, message, w, l),
        }
    }

    /// Takes what the card says now, and the size that takes.
    unsafe fn dress(window: HWND, card: Card) {
        let context = GetDC(window);
        let (title, hint) = (font(TITLE, card.scale, FW_SEMIBOLD), font(HINT, card.scale, FW_NORMAL));
        let px = |size: f64| (size * card.scale).round() as i32;
        let (title_wide, title_tall) = measure(context, &card.title, title);
        let (hint_wide, hint_tall) = measure(context, &card.hint, hint);
        let width = (px(PADDING * 2.0) + (title_wide + px(MARK + 8.0)).max(hint_wide)).min(px(WIDEST));
        let height = px(PADDING * 2.0 + GAP) + title_tall + hint_tall;
        let radius = px(RADIUS) * 2;

        DeleteObject(title);
        DeleteObject(hint);
        ReleaseDC(window, context);
        PAINTED.with(|painted| *painted.borrow_mut() = card);
        SetWindowPos(window, null_mut(), 0, 0, width, height, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
        // the region is of the window from here on
        SetWindowRgn(window, CreateRoundRectRgn(0, 0, width + 1, height + 1, radius, radius), 1);
        InvalidateRect(window, null(), 0);
    }

    /// Follows the pointer until the tab is let go.
    fn follow(shared: &Shared) {
        let class = wide("VektoraDragCard");

        // SAFETY: the window is made, used and destroyed in this thread, and what is
        // given by pointer outlives each call
        unsafe {
            let mut look: WNDCLASSEXW = std::mem::zeroed();

            look.cbSize = std::mem::size_of::<WNDCLASSEXW>() as u32;
            look.lpfnWndProc = Some(answer);
            look.lpszClassName = class.as_ptr();
            // the second time it is there already, and that is fine
            RegisterClassExW(&look);

            let window = CreateWindowExW(
                WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE,
                class.as_ptr(),
                null(),
                WS_POPUP,
                0,
                0,
                1,
                1,
                null_mut(),
                null_mut(),
                null_mut(),
                null(),
            );

            if window.is_null() {
                return;
            }

            SetLayeredWindowAttributes(window, 0, OPACITY, LWA_ALPHA);

            let mut is_shown = false;

            while !shared.is_over.load(Ordering::Acquire) && pressed() {
                if shared.is_changed.swap(false, Ordering::AcqRel) {
                    let card = shared.card.lock().clone();

                    dress(window, card);
                }

                let mut at = POINT { x: 0, y: 0 };

                if GetCursorPos(&mut at) != 0 {
                    let away = PAINTED.with(|painted| (AWAY * painted.borrow().scale).round() as i32);

                    SetWindowPos(
                        window,
                        HWND_TOPMOST,
                        at.x + away,
                        at.y + away,
                        0,
                        0,
                        SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                }

                let wanted = shared.is_shown.load(Ordering::Acquire);

                if wanted != is_shown {
                    is_shown = wanted;
                    ShowWindow(window, if wanted { SW_SHOWNOACTIVATE } else { SW_HIDE });
                }

                let mut message: MSG = std::mem::zeroed();

                while PeekMessageW(&mut message, null_mut(), 0, 0, PM_REMOVE) != 0 {
                    DispatchMessageW(&message);
                }
                std::thread::sleep(STEP);
            }

            DestroyWindow(window);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn carried(label: &str) -> Carried {
        Carried {
            label: label.into(),
            hints: Hints { other: "move".into(), own: "open".into() },
            ..Default::default()
        }
    }

    #[test]
    fn the_card_says_what_letting_go_does_where_the_tab_is() {
        assert_eq!(card_of(&carried("api"), true, 1.5).hint, "move");
        assert_eq!(card_of(&carried("api"), false, 1.5).hint, "open");
    }

    #[test]
    fn a_long_name_is_cut_by_letters_and_a_scale_stays_within_reason() {
        let card = card_of(&carried(&"ñ".repeat(60)), false, 40.0);

        assert_eq!(card.title.chars().count(), LONGEST + 1);
        assert!(card.title.ends_with('…'));
        assert_eq!(card.scale, 4.0);
        assert_eq!(card_of(&carried("api"), false, 0.0).scale, 1.0);
    }

    #[test]
    fn a_color_is_given_as_the_system_takes_it() {
        assert_eq!(system_color(0x11_22_33), 0x33_22_11);
    }
}
