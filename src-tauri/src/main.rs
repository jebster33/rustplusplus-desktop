//! Rust++ desktop shell. Window, tray, single instance, notifications and
//! autostart live here; everything else is in `rustpp-core`.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod host;

use std::sync::Arc;

use rustpp_core::controller::Controller;
use rustpp_core::store::{LoadSource, Store, FILE_NAME};
use serde_json::json;
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{TrayIconBuilder, TrayIconEvent};
use tauri::{App, Manager, RunEvent, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as _};

use crate::commands::focus_main;
use crate::host::DesktopHost;

fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();
    rustpp_core::init();

    let app = tauri::Builder::default()
        // a second launch would fight over the Rust+ connection and double
        // every notification, so it only brings this one to the front
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| focus_main(app)))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--autostart"])))
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            setup(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_state,
            commands::start_pairing,
            commands::clear_credentials,
            commands::import_credentials,
            commands::export_credentials,
            commands::select_server,
            commands::remove_server,
            commands::rename_server,
            commands::reconnect,
            commands::add_server_manually,
            commands::refresh_map,
            commands::set_switch,
            commands::refresh_device,
            commands::remove_device,
            commands::update_device,
            commands::send_team_message,
            commands::promote_to_leader,
            commands::update_settings,
            commands::set_alert_rule,
            commands::bulk_set_alerts,
            commands::reset_alerts,
            commands::mark_events_read,
            commands::clear_events,
            commands::test_notification,
            commands::save_camera,
            commands::remove_camera,
            commands::open_camera,
            commands::close_camera,
            commands::camera_input,
            commands::window_minimize,
            commands::window_maximize,
            commands::window_close,
            commands::open_external,
        ])
        .build(tauri::generate_context!())
        .expect("failed to start Rust++");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            if let Some(ctl) = handle.try_state::<Controller>() {
                ctl.shutdown();
            }
        }
    });
}

fn setup(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let paths = app.path();
    let data_dir = paths.app_data_dir()?;
    // where the Electron build kept its file (Electron's userData)
    let config = paths.config_dir()?;
    let legacy = [config.join("Rust++").join(FILE_NAME), config.join("rustpp-desktop").join(FILE_NAME)];

    let (store, report) = Store::open(&data_dir, &legacy);
    match &report.source {
        LoadSource::Legacy(p) => tracing::info!("imported settings from {}", p.display()),
        LoadSource::Backup => tracing::warn!("main settings file was unreadable, restored the backup"),
        _ => {}
    }
    if let Some(q) = &report.quarantined {
        tracing::warn!("unreadable settings file kept at {}", q.display());
    }
    if !report.reset_fields.is_empty() {
        tracing::warn!("reset invalid saved values: {:?}", report.reset_fields);
    }

    let host = Arc::new(DesktopHost::new(app.handle().clone()));
    let ctl = Controller::new(host.clone(), store);
    app.manage(ctl.clone());
    app.manage(host.clone());

    let settings = ctl.settings();
    build_tray(app, &ctl, &host, settings.master_mute)?;

    // keep the OS entry in line with the setting, e.g. after a reinstall
    let autolaunch = app.autolaunch();
    if settings.launch_on_startup != autolaunch.is_enabled().unwrap_or(false) {
        let _ = if settings.launch_on_startup { autolaunch.enable() } else { autolaunch.disable() };
    }

    if let Some(main) = app.get_webview_window("main") {
        if !settings.start_minimized {
            main.show()?;
        }
        let ctl_close = ctl.clone();
        let window = main.clone();
        main.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if ctl_close.settings().minimize_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        });
    }

    tauri::async_runtime::spawn(async move { ctl.start() });
    Ok(())
}

fn build_tray(app: &App, ctl: &Controller, host: &DesktopHost, muted: bool) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Rust++", true, None::<&str>)?;
    let mute = CheckMenuItem::with_id(app, "mute", "Mute all sounds", true, muted, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[&open, &PredefinedMenuItem::separator(app)?, &mute, &PredefinedMenuItem::separator(app)?, &quit],
    )?;
    host.set_mute_item(mute.clone());

    let ctl = ctl.clone();
    TrayIconBuilder::with_id("main")
        .icon(Image::from_bytes(include_bytes!("../../resources/tray.png"))?)
        .tooltip("Rust++")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "open" => focus_main(app),
            "mute" => {
                let muted = mute.is_checked().unwrap_or(false);
                ctl.update_settings(&json!({ "masterMute": muted }));
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::DoubleClick { .. } = event {
                focus_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}
