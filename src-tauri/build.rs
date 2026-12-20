fn main() {
    // Every command the UI may call. Listing them makes Tauri generate an
    // "allow-<command>" permission for each, and the capability file grants
    // them to the main window only, so the Steam sign-in window and any page
    // it navigates to get no access to the app.
    const COMMANDS: &[&str] = &[
        "get_state",
        "start_pairing",
        "clear_credentials",
        "import_credentials",
        "export_credentials",
        "select_server",
        "remove_server",
        "rename_server",
        "reconnect",
        "add_server_manually",
        "refresh_map",
        "set_switch",
        "refresh_device",
        "remove_device",
        "update_device",
        "send_team_message",
        "promote_to_leader",
        "update_settings",
        "set_alert_rule",
        "bulk_set_alerts",
        "reset_alerts",
        "mark_events_read",
        "clear_events",
        "test_notification",
        "save_camera",
        "remove_camera",
        "open_camera",
        "close_camera",
        "camera_input",
        "window_minimize",
        "window_maximize",
        "window_close",
        "open_external",
    ];
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)))
        .expect("failed to run tauri-build");
}
