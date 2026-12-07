//! Camera access in the Linux webview (WebKitGTK). macOS (WKWebView) and Windows (WebView2) grant
//! it through their own permission flow; WebKitGTK denies a request nobody answers, so the app
//! answers the camera request itself (only the camera: no microphone, no screen).

use tauri::webview::{PermissionKind, PermissionResponse};

/// Answer to a webview permission request: the camera on Linux; everything else as the platform
/// decides.
pub fn permission(kind: PermissionKind) -> PermissionResponse {
    if cfg!(target_os = "linux") && kind == PermissionKind::Camera {
        PermissionResponse::Allow
    } else {
        PermissionResponse::Default
    }
}

/// Turns on camera capture in WebKitGTK (on by default in recent versions, not in all). Debug
/// builds started with MAGIC_HAND_MOCK_CAMERA=1 get WebKitGTK's test camera instead of a real
/// one, so the native smoke test can check camera access on a machine without a camera.
#[cfg(target_os = "linux")]
pub fn enable_media_stream<R: tauri::Runtime>(w: &tauri::WebviewWindow<R>) -> tauri::Result<()> {
    let mock = cfg!(debug_assertions) && std::env::var_os("MAGIC_HAND_MOCK_CAMERA").is_some();
    w.with_webview(move |wv| {
        use webkit2gtk::{SettingsExt, WebViewExt};
        if let Some(settings) = wv.inner().settings() {
            settings.set_enable_media_stream(true);
            if mock {
                settings.set_enable_mock_capture_devices(true);
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_only_the_camera_and_only_on_linux() {
        let camera = permission(PermissionKind::Camera);
        if cfg!(target_os = "linux") {
            assert!(matches!(camera, PermissionResponse::Allow));
        } else {
            assert!(matches!(camera, PermissionResponse::Default));
        }
        for kind in [
            PermissionKind::Microphone,
            PermissionKind::DisplayCapture,
            PermissionKind::Geolocation,
        ] {
            assert!(matches!(permission(kind), PermissionResponse::Default));
        }
    }
}
