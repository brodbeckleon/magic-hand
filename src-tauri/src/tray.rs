//! Tray / menu-bar icon. Menu actions are forwarded to the frontend as `tray-action` events;
//! the frontend owns the state and sends back translated labels.

use serde::Deserialize;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, Wry};

const DEBOUNCE: Duration = Duration::from_millis(500);

pub struct Tray {
    icon: TrayIcon<Wry>,
    prev: MenuItem<Wry>,
    next: MenuItem<Wry>,
    pause: MenuItem<Wry>,
    show: MenuItem<Wry>,
    toggle: MenuItem<Wry>,
    recalibrate: MenuItem<Wry>,
    quit: MenuItem<Wry>,
}

#[derive(Debug, Deserialize)]
pub struct TrayLabels {
    /// "Previous slide" / "Next slide": the same keys as a swipe, without gestures. Older
    /// frontends do not send them; the English defaults stay then.
    #[serde(default)]
    prev: String,
    #[serde(default)]
    next: String,
    pause: String,
    show: String,
    /// "Hide bar" / "Show bar" while presenting; empty = not presenting (item disabled).
    #[serde(default)]
    toggle: String,
    recalibrate: String,
    quit: String,
    tooltip: String,
}

/// Menu items whose clicks go to the frontend as `tray-action` events (the rest is handled here).
pub const FORWARDED: [&str; 5] = ["prev", "next", "pause", "toggle", "recalibrate"];

fn create(app: &AppHandle<Wry>) -> tauri::Result<Tray> {
    // Slide keys first: the way to present without gestures (the frontend gives the focus back to
    // the presentation before sending, see slideKeys.ts).
    let prev = MenuItem::with_id(app, "prev", "Previous slide", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "next", "Next slide", true, None::<&str>)?;
    let pause = MenuItem::with_id(app, "pause", "Pause", true, None::<&str>)?;
    let show = MenuItem::with_id(app, "show", "Show Magic Hand", true, None::<&str>)?;
    // Also the only way to bring a hidden bar back on Linux, which reports no tray clicks.
    let toggle = MenuItem::with_id(app, "toggle", "Hide bar", false, None::<&str>)?;
    let recalibrate = MenuItem::with_id(app, "recalibrate", "Recalibrate", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[
            &prev,
            &next,
            &sep2,
            &pause,
            &show,
            &toggle,
            &recalibrate,
            &sep,
            &quit,
        ],
    )?;

    // Windows reports a double-click as two clicks: a second one right after must not undo the first.
    let last_click: Mutex<Option<Instant>> = Mutex::new(None);
    let mut builder = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("Magic Hand")
        .on_menu_event(|app, event| match event.id().as_ref() {
            "quit" => app.exit(0),
            "show" => crate::window::show_main(app),
            id if FORWARDED.contains(&id) => {
                let _ = app.emit("tray-action", id.to_string());
            }
            _ => {}
        })
        .on_tray_icon_event(move |tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let mut last = last_click.lock().unwrap();
                if last.is_some_and(|t| t.elapsed() < DEBOUNCE) {
                    return;
                }
                *last = Some(Instant::now());
                let app = tray.app_handle();
                // While presenting, the icon hides and shows the bar; otherwise it opens the window.
                if crate::window::is_pill(app) {
                    let _ = app.emit("tray-action", "toggle");
                } else {
                    crate::window::show_main(app);
                }
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let icon = builder.build(app)?;
    Ok(Tray {
        icon,
        prev,
        next,
        pause,
        show,
        toggle,
        recalibrate,
        quit,
    })
}

/// Updates the menu texts (language, Pause vs Resume) and the tooltip (current state).
#[tauri::command]
pub fn update_tray(tray: State<'_, Tray>, labels: TrayLabels) -> Result<(), String> {
    let r: tauri::Result<()> = (|| {
        if !labels.prev.is_empty() {
            tray.prev.set_text(&labels.prev)?;
        }
        if !labels.next.is_empty() {
            tray.next.set_text(&labels.next)?;
        }
        tray.pause.set_text(&labels.pause)?;
        tray.show.set_text(&labels.show)?;
        tray.toggle.set_enabled(!labels.toggle.is_empty())?;
        if !labels.toggle.is_empty() {
            tray.toggle.set_text(&labels.toggle)?;
        }
        tray.recalibrate.set_text(&labels.recalibrate)?;
        tray.quit.set_text(&labels.quit)?;
        tray.icon.set_tooltip(Some(&labels.tooltip))?;
        Ok(())
    })();
    r.map_err(|e| e.to_string())
}

pub fn manage(app: &AppHandle<Wry>) -> tauri::Result<()> {
    let tray = create(app)?;
    app.manage(tray);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_with_the_slide_items() {
        let l: TrayLabels = serde_json::from_str(
            r#"{"prev":"Vorherige Folie","next":"Nächste Folie","pause":"Pause","show":"S","toggle":"","recalibrate":"R","quit":"Q","tooltip":"T"}"#,
        )
        .unwrap();
        assert_eq!((l.prev.as_str(), l.next.as_str()), ("Vorherige Folie", "Nächste Folie"));
    }

    #[test]
    fn labels_without_the_slide_items_or_the_toggle() {
        let l: TrayLabels = serde_json::from_str(
            r#"{"pause":"P","show":"S","recalibrate":"R","quit":"Q","tooltip":"T"}"#,
        )
        .unwrap();
        assert!(l.prev.is_empty() && l.next.is_empty() && l.toggle.is_empty());
    }

    #[test]
    fn slide_items_reach_the_frontend() {
        assert!(FORWARDED.contains(&"prev") && FORWARDED.contains(&"next"));
        // Handled natively, never forwarded.
        assert!(!FORWARDED.contains(&"quit") && !FORWARDED.contains(&"show"));
    }
}
