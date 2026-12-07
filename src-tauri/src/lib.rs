// This is the "backend" of the app. Every `#[tauri::command]` function below
// can be called from the TypeScript frontend (see src/main.ts) via `invoke()`.
//
// Kept deliberately small and boring: each command does one obvious thing
// (an HTTP fetch, or a read/write of a local JSON file). The more interesting
// logic — parsing the calendar feed, deciding what to show — lives in
// TypeScript, so the Rust side stays easy to read while you're still getting
// comfortable with the language.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};

/// One topic/unit within a course, e.g. "Usabilidad" with its description.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Topic {
    pub title: String,
    pub description: String,
}

/// Everything we know about a single course, beyond what the calendar feed gives us.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Course {
    /// Blackboard's own course id (e.g. "2025-26_76019_116908_P1.JM1"), used
    /// to match this course up with events from the calendar feed later.
    pub id: String,
    pub name: String,
    pub professor: Option<String>,
    #[serde(default)]
    pub topics: Vec<Topic>,
    /// Blackboard gradebook item ids (e.g. "_1524007_1") that belong to this
    /// course. Calendar events carry the same id in their UID, which is how a
    /// deadline is matched to its course.
    #[serde(default)]
    pub gradebook_item_ids: Vec<String>,
    /// Blackboard's course code, e.g. "2025-26_76019_116908_P1.JM1". The
    /// leading academic year is how current and past courses are told apart.
    #[serde(default)]
    pub code: Option<String>,
    /// Blackboard's availability for the course: "Yes", "No", "Disabled" or "Term".
    #[serde(default)]
    pub available: Option<String>,
    /// Professor names from Blackboard (the course's Instructor role).
    /// `professor` above, when set, is your own text and takes priority.
    #[serde(default)]
    pub instructors: Vec<String>,
    /// Index of the course's colour in the app's palette (see main.ts).
    #[serde(default)]
    pub color: Option<u32>,
}

/// Everything the app persists between launches, stored as one JSON file.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppConfig {
    /// The personal Blackboard calendar feed URL (Calendario > Ajustes del
    /// calendario > "..." > Compartir calendario). Treat this like a
    /// password — it's a bearer link, anyone with it can read the calendar.
    pub ics_url: Option<String>,
    /// Your Blackboard site, e.g. "https://ucjc.blackboard.com".
    #[serde(default)]
    pub blackboard_url: Option<String>,
    #[serde(default)]
    pub courses: Vec<Course>,
    /// UIDs of calendar events you've marked as done in the dashboard.
    /// `default` means config files saved before this field existed still load.
    #[serde(default)]
    pub done_event_ids: Vec<String>,
    /// Manual fixes to the automatic current/past split: courses you've
    /// hidden (moved to past) and courses you've shown (moved to current).
    #[serde(default)]
    pub hidden_course_ids: Vec<String>,
    #[serde(default)]
    pub shown_course_ids: Vec<String>,
    /// Reminders already sent, as "<event uid>|today" or "<event uid>|tomorrow",
    /// so each deadline is notified at most once per kind, even across restarts.
    #[serde(default)]
    pub notified_keys: Vec<String>,
    /// "en" or "es"; None follows the computer's language.
    #[serde(default)]
    pub language: Option<String>,
}

/// Where we store config.json: Tauri's per-OS "app data" directory
/// (on macOS this is ~/Library/Application Support/com.olivia.academicsapp).
fn config_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("couldn't resolve app data dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("couldn't create app data dir: {e}"))?;
    Ok(dir.join("config.json"))
}

#[tauri::command]
fn load_config(app: AppHandle) -> Result<AppConfig, String> {
    let path = config_path(&app)?;
    if !path.exists() {
        // First run: nothing saved yet, that's fine.
        return Ok(AppConfig::default());
    }
    let text = fs::read_to_string(&path).map_err(|e| format!("couldn't read config: {e}"))?;
    serde_json::from_str(&text).map_err(|e| format!("couldn't parse config: {e}"))
}

#[tauri::command]
fn save_config(app: AppHandle, config: AppConfig) -> Result<(), String> {
    let path = config_path(&app)?;
    let text = serde_json::to_string_pretty(&config)
        .map_err(|e| format!("couldn't serialize config: {e}"))?;
    fs::write(&path, text).map_err(|e| format!("couldn't write config: {e}"))
}

/// Fetches the raw text of a URL. Used for the ICS calendar feed, but kept
/// generic in case there's ever a second thing worth fetching this way.
///
/// This has to happen in Rust rather than a plain `fetch()` in the frontend
/// because the calendar feed URL isn't on a domain the webview is allowed to
/// call directly (see src-tauri/capabilities/default.json) — Tauri commands
/// aren't bound by that restriction.
#[tauri::command]
async fn fetch_text(url: String) -> Result<String, String> {
    let response = reqwest::get(&url)
        .await
        .map_err(|e| format!("request failed: {e}"))?;

    if !response.status().is_success() {
        return Err(format!("server responded with {}", response.status()));
    }

    response
        .text()
        .await
        .map_err(|e| format!("couldn't read response body: {e}"))
}

// --- Blackboard sign-in and course matching ---------------------------------
//
// The calendar feed doesn't name the course of each deadline, only its
// gradebook item id. Blackboard's REST API (the one its own website uses) can
// list your courses and each course's gradebook items, but only when signed in.
//
// So: we open Blackboard in a second window, you sign in there as usual, and
// then we read that window's cookies (the app's own cookie store, nothing
// leaves this computer except requests to Blackboard itself) and send them
// with our API requests. The Blackboard window gets no access to the app's
// commands: capabilities/default.json only covers the "main" window.

const SIGN_IN_LABEL: &str = "blackboard-sign-in";
/// Returned to the frontend when Blackboard says we're not signed in.
const NOT_SIGNED_IN: &str = "NOT_SIGNED_IN";

#[derive(Debug, Serialize)]
pub struct BlackboardCourse {
    pub id: String,
    pub name: String,
    pub code: Option<String>,
    pub available: Option<String>,
    pub gradebook_item_ids: Vec<String>,
}

fn parse_base_url(base_url: &str) -> Result<Url, String> {
    Url::parse(base_url).map_err(|e| format!("bad Blackboard address: {e}"))
}

/// Builds a `Cookie:` header from the app's cookie store for the Blackboard site.
fn cookie_header(app: &AppHandle, base: &Url) -> Result<String, String> {
    // Every window shares one cookie store; prefer the sign-in window if open.
    let window = app
        .get_webview_window(SIGN_IN_LABEL)
        .or_else(|| app.get_webview_window("main"))
        .ok_or("no window to read cookies from")?;
    let cookies = window
        .cookies_for_url(base.clone())
        .map_err(|e| format!("couldn't read cookies: {e}"))?;
    if cookies.is_empty() {
        return Err(NOT_SIGNED_IN.into());
    }
    Ok(cookies
        .iter()
        .map(|c| format!("{}={}", c.name(), c.value()))
        .collect::<Vec<_>>()
        .join("; "))
}

/// GETs one Blackboard API path and parses the JSON answer.
/// Errors: NOT_SIGNED_IN for 401, or when Blackboard answers with a login page
/// instead of JSON; "HTTP <code>" for other failures.
async fn get_json(
    client: &reqwest::Client,
    base: &Url,
    cookie: &str,
    path: &str,
) -> Result<Value, String> {
    let url = base.join(path).map_err(|e| format!("bad API path: {e}"))?;
    let response = client
        .get(url)
        .header(reqwest::header::COOKIE, cookie)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|e| format!("request failed: {e}"))?;
    let status = response.status();
    if status == reqwest::StatusCode::UNAUTHORIZED {
        return Err(NOT_SIGNED_IN.into());
    }
    if !status.is_success() {
        return Err(format!("HTTP {}", status.as_u16()));
    }
    let text = response
        .text()
        .await
        .map_err(|e| format!("couldn't read response: {e}"))?;
    // A signed-out request is often redirected to the HTML login page.
    serde_json::from_str(&text).map_err(|_| NOT_SIGNED_IN.to_string())
}

/// GETs a Blackboard API path and follows `paging.nextPage` until the end,
/// returning every item from each page's `results`. Errors as in `get_json`.
async fn get_all_pages(
    client: &reqwest::Client,
    base: &Url,
    cookie: &str,
    first_path: &str,
) -> Result<Vec<Value>, String> {
    let mut results = Vec::new();
    let mut next = Some(first_path.to_string());
    while let Some(path) = next {
        let page = get_json(client, base, cookie, &path).await?;
        if let Some(items) = page["results"].as_array() {
            results.extend(items.iter().cloned());
        }
        next = page["paging"]["nextPage"].as_str().map(str::to_string);
    }
    Ok(results)
}

/// Lists your Blackboard courses, each with the ids of its gradebook items.
#[tauri::command]
async fn blackboard_courses(
    app: AppHandle,
    base_url: String,
) -> Result<Vec<BlackboardCourse>, String> {
    let base = parse_base_url(&base_url)?;
    let cookie = cookie_header(&app, &base)?;
    let client = reqwest::Client::new();

    let memberships = get_all_pages(
        &client,
        &base,
        &cookie,
        "/learn/api/public/v1/users/me/courses?expand=course\
         &fields=courseId,course.name,course.courseId,course.availability.available",
    )
    .await?;

    let mut courses = Vec::new();
    for membership in memberships {
        let Some(id) = membership["courseId"].as_str() else {
            continue;
        };
        let name = membership["course"]["name"]
            .as_str()
            .unwrap_or(id)
            .to_string();
        let path = format!("/learn/api/public/v1/courses/{id}/gradebook/columns?fields=id");
        // Some old or closed courses refuse this; skip them rather than fail.
        let columns = match get_all_pages(&client, &base, &cookie, &path).await {
            Ok(columns) => columns,
            Err(e) if e == NOT_SIGNED_IN => return Err(e),
            Err(_) => Vec::new(),
        };
        courses.push(BlackboardCourse {
            id: id.to_string(),
            name,
            code: membership["course"]["courseId"]
                .as_str()
                .map(str::to_string),
            available: membership["course"]["availability"]["available"]
                .as_str()
                .map(str::to_string),
            gradebook_item_ids: columns
                .iter()
                .filter_map(|c| c["id"].as_str().map(str::to_string))
                .collect(),
        });
    }
    Ok(courses)
}

/// Whether the app currently has a working Blackboard session.
#[tauri::command]
async fn blackboard_check_session(app: AppHandle, base_url: String) -> Result<bool, String> {
    let base = parse_base_url(&base_url)?;
    let cookie = match cookie_header(&app, &base) {
        Ok(cookie) => cookie,
        Err(e) if e == NOT_SIGNED_IN => return Ok(false),
        Err(e) => return Err(e),
    };
    let client = reqwest::Client::new();
    match get_json(
        &client,
        &base,
        &cookie,
        "/learn/api/public/v1/users/me?fields=id",
    )
    .await
    {
        Ok(_) => Ok(true),
        Err(e) if e == NOT_SIGNED_IN => Ok(false),
        Err(e) => Err(e),
    }
}

/// Signs out by clearing the app's web data (cookies included). The app's own
/// settings live in config.json, not in web storage, so they are kept.
#[tauri::command]
async fn blackboard_sign_out(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(SIGN_IN_LABEL) {
        let _ = window.close();
    }
    let main = app
        .get_webview_window("main")
        .ok_or("main window not found")?;
    main.clear_all_browsing_data()
        .map_err(|e| format!("couldn't sign out: {e}"))
}

#[derive(Debug, Serialize)]
pub struct CourseDetails {
    pub instructors: Vec<String>,
    pub topics: Vec<Topic>,
}

/// Turns a Blackboard HTML snippet into plain text: drops tags, decodes the
/// common entities and collapses whitespace.
fn html_to_text(html: &str) -> String {
    let mut text = String::with_capacity(html.len());
    let mut in_tag = false;
    for c in html.chars() {
        match c {
            '<' => {
                in_tag = true;
                text.push(' '); // so "<p>a</p><p>b</p>" doesn't become "ab"
            }
            '>' => in_tag = false,
            _ if !in_tag => text.push(c),
            _ => {}
        }
    }
    let text = text
        .replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&");
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn topic_from_item(item: &Value) -> Option<Topic> {
    let title = item["title"].as_str()?.trim().to_string();
    if title.is_empty() {
        return None;
    }
    let html = item["body"]
        .as_str()
        .or_else(|| item["description"].as_str())
        .unwrap_or("");
    Some(Topic {
        title,
        description: html_to_text(html),
    })
}

/// Professors and topics of one course.
///
/// Topics: if the course has a top-level folder whose title contains
/// "contenido" (UCJC's "Contenido del curso"), its items are the topics;
/// otherwise the course's top-level items are used. A course whose contents
/// can't be read just gets no topics.
#[tauri::command]
async fn blackboard_course_details(
    app: AppHandle,
    base_url: String,
    course_id: String,
) -> Result<CourseDetails, String> {
    // Ids look like "_155452_1"; refuse anything else so it can't change the URL path.
    if course_id.is_empty()
        || !course_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_')
    {
        return Err(format!("unexpected course id: {course_id}"));
    }
    let base = parse_base_url(&base_url)?;
    let cookie = cookie_header(&app, &base)?;
    let client = reqwest::Client::new();

    let members = match get_all_pages(
        &client,
        &base,
        &cookie,
        &format!("/learn/api/public/v1/courses/{course_id}/users?role=Instructor&expand=user&fields=user.name"),
    )
    .await
    {
        Ok(members) => members,
        Err(e) if e == NOT_SIGNED_IN => return Err(e),
        Err(_) => Vec::new(), // some courses may refuse this; just no names
    };
    let instructors = members
        .iter()
        .filter_map(|m| {
            let name = &m["user"]["name"];
            let full = [
                name["given"].as_str(),
                name["middle"].as_str(),
                name["family"].as_str(),
            ]
            .into_iter()
            .flatten()
            .map(str::trim)
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
            (!full.is_empty()).then_some(full)
        })
        .collect();

    const FIELDS: &str = "fields=id,title,body,description,hasChildren";
    let top_level = match get_all_pages(
        &client,
        &base,
        &cookie,
        &format!("/learn/api/public/v1/courses/{course_id}/contents?{FIELDS}"),
    )
    .await
    {
        Ok(items) => items,
        Err(e) if e == NOT_SIGNED_IN => return Err(e),
        Err(_) => Vec::new(),
    };

    let contents_folder = top_level.iter().find(|item| {
        item["hasChildren"].as_bool() == Some(true)
            && item["title"]
                .as_str()
                .map(|t| t.to_lowercase().contains("contenido"))
                .unwrap_or(false)
    });
    let items = match contents_folder.and_then(|f| f["id"].as_str()) {
        Some(folder_id) => {
            let path = format!(
                "/learn/api/public/v1/courses/{course_id}/contents/{folder_id}/children?{FIELDS}"
            );
            match get_all_pages(&client, &base, &cookie, &path).await {
                Ok(children) => children,
                Err(e) if e == NOT_SIGNED_IN => return Err(e),
                Err(_) => top_level,
            }
        }
        None => top_level,
    };

    Ok(CourseDetails {
        instructors,
        topics: items.iter().filter_map(topic_from_item).collect(),
    })
}

/// Opens (or brings forward) a window showing Blackboard, to sign in there.
#[tauri::command]
async fn blackboard_open_sign_in(app: AppHandle, base_url: String) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(SIGN_IN_LABEL) {
        return window.set_focus().map_err(|e| e.to_string());
    }
    let base = parse_base_url(&base_url)?;
    WebviewWindowBuilder::new(&app, SIGN_IN_LABEL, WebviewUrl::External(base))
        .title("Sign in to Blackboard")
        .inner_size(900.0, 750.0)
        .build()
        .map(|_| ())
        .map_err(|e| format!("couldn't open sign-in window: {e}"))
}

#[tauri::command]
async fn blackboard_close_sign_in(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(SIGN_IN_LABEL) {
        window.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn blackboard_sign_in_is_open(app: AppHandle) -> bool {
    app.get_webview_window(SIGN_IN_LABEL).is_some()
}

// --- Menu bar / system tray (desktop only) -----------------------------------
//
// Closing the main window only hides it; the app keeps running from an icon in
// the menu bar (Mac) or system tray (Windows), so the 30-minute sync and the
// reminders keep working. "Quit" in the tray menu really stops it.

/// Passed when the app is started at login, so it starts hidden in the tray.
#[cfg(desktop)]
const HIDDEN_ARG: &str = "--hidden";

/// Shows and focuses the main window (from the tray, the Dock, or a second launch).
#[cfg(desktop)]
fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// The tray menu items, kept so their text can follow the app's language.
#[cfg(desktop)]
struct TrayItems {
    open: tauri::menu::MenuItem<tauri::Wry>,
    sync: tauri::menu::MenuItem<tauri::Wry>,
    login: tauri::menu::CheckMenuItem<tauri::Wry>,
    quit: tauri::menu::MenuItem<tauri::Wry>,
}

#[derive(Debug, Deserialize)]
pub struct TrayLabels {
    open: String,
    sync: String,
    login: String,
    quit: String,
}

/// Relabels the tray menu in the app's language. On phones there is no tray,
/// so this does nothing there.
#[tauri::command]
fn set_tray_labels(app: AppHandle, labels: TrayLabels) -> Result<(), String> {
    #[cfg(desktop)]
    if let Some(items) = app.try_state::<TrayItems>() {
        let set = |r: tauri::Result<()>| r.map_err(|e| e.to_string());
        set(items.open.set_text(labels.open))?;
        set(items.sync.set_text(labels.sync))?;
        set(items.login.set_text(labels.login))?;
        set(items.quit.set_text(labels.quit))?;
    }
    #[cfg(mobile)]
    let _ = (app, labels);
    Ok(())
}

#[cfg(desktop)]
fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::TrayIconBuilder;
    use tauri::Emitter;
    use tauri_plugin_autostart::ManagerExt;

    let start_at_login = app.autolaunch().is_enabled().unwrap_or(false);

    let open = MenuItem::with_id(app, "open", "Open Academics", true, None::<&str>)?;
    let sync = MenuItem::with_id(app, "sync", "Sync now", true, None::<&str>)?;
    let login = CheckMenuItem::with_id(
        app,
        "login",
        "Start at login",
        true,
        start_at_login,
        None::<&str>,
    )?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Academics", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &sync, &login, &separator, &quit])?;

    let login_item = login.clone();
    let mut tray = TrayIconBuilder::with_id("main-tray")
        .tooltip("Academics")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "open" => show_main_window(app),
            // The frontend listens for this and runs its usual sync.
            "sync" => {
                let _ = app.emit("tray-sync", ());
            }
            "login" => {
                let autolaunch = app.autolaunch();
                let enabled = autolaunch.is_enabled().unwrap_or(false);
                let _ = if enabled {
                    autolaunch.disable()
                } else {
                    autolaunch.enable()
                };
                // Show what actually happened, even if the change failed.
                let _ = login_item.set_checked(autolaunch.is_enabled().unwrap_or(false));
            }
            "quit" => app.exit(0),
            _ => {}
        });
    // Mac: a one-colour "template" icon, which macOS tints to match the menu
    // bar (dark or light). Windows/Linux: the full-colour app icon, which
    // stays visible on any taskbar colour.
    #[cfg(target_os = "macos")]
    {
        let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-template.png"))?;
        tray = tray.icon_templated(icon);
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    app.manage(TrayItems { open, sync, login, quit });
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder
            // Must come first: a second launch just shows the running app.
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                show_main_window(app);
            }))
            .plugin(tauri_plugin_autostart::init(
                tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                Some(vec![HIDDEN_ARG]),
            ));
    }

    let app = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            #[cfg(desktop)]
            {
                setup_tray(app)?;
                // The window starts hidden (tauri.conf.json); show it unless
                // this launch came from "Start at login".
                if !std::env::args().any(|arg| arg == HIDDEN_ARG) {
                    show_main_window(app.handle());
                }
            }
            #[cfg(mobile)]
            if let Some(window) = app.get_webview_window("main") {
                window.show()?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the main window hides it to the tray instead of quitting.
            #[cfg(desktop)]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            load_config,
            save_config,
            fetch_text,
            blackboard_courses,
            blackboard_course_details,
            blackboard_check_session,
            blackboard_sign_out,
            blackboard_open_sign_in,
            blackboard_close_sign_in,
            blackboard_sign_in_is_open,
            set_tray_labels
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|_app, _event| {
        // Mac: clicking the Dock icon while the window is hidden reopens it.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = _event {
            show_main_window(_app);
        }
    });
}
