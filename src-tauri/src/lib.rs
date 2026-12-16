// This is the "backend" of the app. Every `#[tauri::command]` function below
// can be called from the TypeScript frontend (see src/main.ts) via `invoke()`.
//
// Kept deliberately small and boring: each command does one obvious thing
// (an HTTP fetch, or a read/write of a local JSON file). The more interesting
// logic — parsing the calendar feed, deciding what to show — lives in
// TypeScript, so the Rust side stays easy to read while you're still getting
// comfortable with the language.

#[cfg(target_os = "android")]
mod android_files;
mod secrets;
mod sync;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};

/// One topic/unit within a course, e.g. "Usabilidad" with its description.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Topic {
    pub title: String,
    pub description: String,
    /// Its Blackboard content id (a folder, usually): where its files are.
    /// Topics saved before this have none until the course is next read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// The Blackboard folder it's in ("Contenido del curso"), if any: with
    /// its title, the topic's download folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent: Option<String>,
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
    /// Your own short name for the course (Settings → Courses), or None.
    #[serde(default)]
    pub nickname: Option<String>,
    /// Everything else the frontend keeps per course (topics ticked off, …).
    /// Kept as it is, so a field Rust doesn't list is never dropped on save.
    #[serde(flatten)]
    pub extra: serde_json::Map<String, Value>,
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
    /// State of the Updates section (grades seen, read items, the "Added"
    /// toggle…). Its shape is owned by the frontend (`UpdatesState` in main.ts);
    /// Rust only stores it.
    #[serde(default)]
    pub updates: Value,
    /// How the Upcoming card shows deadlines: "list", "week" or "month".
    #[serde(default)]
    pub upcoming_view: Option<String>,
    /// Assignments and exams you added yourself (not on Blackboard). Their
    /// shape is owned by the frontend (`OwnItem` in main.ts).
    #[serde(default)]
    pub own_items: Vec<Value>,
    /// Sync between devices: the last synced document and its server version.
    /// Shape owned by the frontend (device-sync.ts); the key is in the Keychain.
    #[serde(default)]
    pub sync: Value,
    /// The Settings page's choices. Shape owned by the frontend (`Settings` in
    /// main.ts); Rust only stores it.
    #[serde(default)]
    pub settings: Value,
    /// Whose data the fields above are: "<Blackboard site>|<user id>", set
    /// when someone signs in. None until the first sign-in after updating.
    #[serde(default)]
    pub account: Option<String>,
    /// That person's Blackboard username: their downloads go in a folder
    /// named after it.
    #[serde(default)]
    pub account_name: Option<String>,
    /// Other accounts' data on this device, put away while someone else uses
    /// the app (account key → their fields). Shape owned by the frontend.
    #[serde(default)]
    pub profiles: Value,
    /// Logins saved on this device, without passwords (those are in the
    /// Keychain): [{ site, username }]. Shape owned by the frontend.
    #[serde(default)]
    pub saved_accounts: Value,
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

/// Builds a `Cookie:` header for the Blackboard site. On phones it comes from
/// the app's own sign-in (see `blackboard_sign_in_direct`).
#[cfg(mobile)]
fn cookie_header(app: &AppHandle, base: &Url) -> Result<String, String> {
    use reqwest::cookie::CookieStore;
    let jar = app.state::<PhoneSession>().jar();
    jar.cookies(base)
        .and_then(|value| value.to_str().ok().map(str::to_string))
        .filter(|value| !value.is_empty())
        .ok_or_else(|| NOT_SIGNED_IN.to_string())
}

/// Builds a `Cookie:` header from the app's cookie store for the Blackboard site.
#[cfg(desktop)]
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

#[derive(Debug, Serialize)]
pub struct BlackboardUser {
    pub id: String,
    pub user_name: Option<String>,
}

/// Who is signed in to Blackboard, or None if nobody is.
#[tauri::command]
async fn blackboard_user_id(app: AppHandle, base_url: String) -> Result<Option<BlackboardUser>, String> {
    let base = parse_base_url(&base_url)?;
    let cookie = match cookie_header(&app, &base) {
        Ok(cookie) => cookie,
        Err(e) if e == NOT_SIGNED_IN => return Ok(None),
        Err(e) => return Err(e),
    };
    match get_json(&reqwest::Client::new(), &base, &cookie, "/learn/api/public/v1/users/me?fields=id,userName").await {
        Ok(me) => Ok(me["id"].as_str().map(|id| BlackboardUser {
            id: id.to_string(),
            user_name: me["userName"].as_str().map(str::to_string),
        })),
        Err(e) if e == NOT_SIGNED_IN => Ok(None),
        Err(e) => Err(e),
    }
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
    // Someone else may sign in next: forget this person's sync key too.
    sync::forget_keys();
    #[cfg(mobile)]
    {
        app.state::<PhoneSession>().reset();
        // The university's login page ran in the app's own view: its cookies
        // would bring the session back at the next launch.
        if let Some(main) = app.get_webview_window("main") {
            main.clear_all_browsing_data()
                .map_err(|e| format!("couldn't sign out: {e}"))?;
        }
        return Ok(());
    }
    #[allow(unreachable_code)]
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
        id: item["id"].as_str().map(str::to_string),
        parent: None,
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
    let parent = contents_folder
        .and_then(|f| f["title"].as_str())
        .map(|t| t.trim().to_string());
    let (items, in_folder) = match contents_folder.and_then(|f| f["id"].as_str()) {
        Some(folder_id) => {
            let path = format!(
                "/learn/api/public/v1/courses/{course_id}/contents/{folder_id}/children?{FIELDS}"
            );
            match get_all_pages(&client, &base, &cookie, &path).await {
                Ok(children) => (children, true),
                Err(e) if e == NOT_SIGNED_IN => return Err(e),
                Err(_) => (top_level, false),
            }
        }
        None => (top_level, false),
    };

    // Topics inside the contents folder: their downloads go under it.
    let parent = if in_folder { parent } else { None };
    Ok(CourseDetails {
        instructors,
        topics: items
            .iter()
            .filter_map(topic_from_item)
            .map(|topic| Topic { parent: parent.clone(), ..topic })
            .collect(),
    })
}

// --- Deadlines from Blackboard's calendar ---------------------------------------

/// One deadline (a gradebook item with a due date) from Blackboard's calendar.
#[derive(Debug, Serialize)]
pub struct Deadline {
    /// Gradebook item id, e.g. "_1524007_1" (the same id the calendar feed used).
    pub id: String,
    pub course_id: Option<String>,
    pub title: String,
    pub start: Option<String>,
}

/// "2026-12-01T00:00:00.000Z"-style dates only, so they can't change the URL.
fn valid_timestamp(text: &str) -> bool {
    !text.is_empty() && text.chars().all(|c| c.is_ascii_digit() || "-:.TZ".contains(c))
}

/// Your deadlines from Blackboard's calendar (Calendario), for the given
/// date ranges (each `[since, until]`; Blackboard limits how long one can be).
/// Replaces the calendar link: no feed to set up, and each deadline comes with
/// its course. Errors: NOT_SIGNED_IN.
#[tauri::command]
async fn blackboard_deadlines(
    app: AppHandle,
    base_url: String,
    ranges: Vec<(String, String)>,
) -> Result<Vec<Deadline>, String> {
    let base = parse_base_url(&base_url)?;
    let cookie = cookie_header(&app, &base)?;
    let client = reqwest::Client::new();
    let mut deadlines: Vec<Deadline> = Vec::new();
    for (since, until) in ranges {
        if !valid_timestamp(&since) || !valid_timestamp(&until) {
            return Err("unexpected date range".into());
        }
        let items = get_all_pages(
            &client,
            &base,
            &cookie,
            &format!("/learn/api/public/v1/calendars/items?since={since}&until={until}"),
        )
        .await?;
        for item in items {
            if item["type"].as_str() != Some("GradebookColumn") {
                continue; // class sessions, personal events…
            }
            let Some(id) = item["id"].as_str() else { continue };
            if deadlines.iter().any(|d| d.id == id) {
                continue; // ranges can overlap at their edges
            }
            deadlines.push(Deadline {
                id: id.to_string(),
                course_id: item["calendarId"].as_str().map(str::to_string),
                title: item["title"].as_str().unwrap_or_default().trim().to_string(),
                start: item["end"]
                    .as_str()
                    .or_else(|| item["start"].as_str())
                    .map(str::to_string),
            });
        }
    }
    Ok(deadlines)
}

// --- Updates (announcements, grades, new content) ---------------------------

#[derive(Debug, Serialize)]
pub struct Announcement {
    pub id: String,
    pub title: String,
    /// The announcement's text, without HTML; paragraphs separated by "\n".
    pub text: String,
    pub created: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Grade {
    pub column_id: String,
    pub column: String,
    /// The grade as shown to students, e.g. "8.5 / 10" or "Apto".
    pub display: String,
}

/// One content item of a course (folders included, for their dates). The
/// frontend decides what counts as newly added (see `recordContents`).
#[derive(Debug, Serialize)]
pub struct NewContent {
    pub id: String,
    pub title: String,
    pub created: Option<String>,
    /// Last change; a folder's changes when it's made visible.
    pub modified: Option<String>,
    pub parent_id: Option<String>,
    pub folder: bool,
}

// --- Downloading course files -----------------------------------------------

/// A name that is safe as one file or folder name on Mac and Windows.
fn safe_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    let short: String = trimmed.chars().take(150).collect();
    if short.is_empty() {
        "file".into()
    } else {
        short
    }
}

/// Computers: whether a file may be opened straight away. Documents, images,
/// audio, video and archives only: anything else (an app, a script, a
/// shortcut, a web page) is shown in its folder instead, as files the app
/// saves don't get the "downloaded from the internet" mark that makes the
/// system warn before running them.
#[cfg_attr(mobile, allow(dead_code))]
fn opens_safely(path: &std::path::Path) -> bool {
    const SAFE: &[&str] = &[
        "pdf", "doc", "docx", "odt", "rtf", "txt", "md", "csv", "xls", "xlsx", "ods", "ppt", "pptx", "odp",
        "pages", "numbers", "key", "epub", "png", "jpg", "jpeg", "gif", "webp", "heic", "bmp", "tif", "tiff",
        "mp3", "m4a", "wav", "ogg", "flac", "mp4", "m4v", "mov", "webm", "avi", "mkv", "zip",
    ];
    path.extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .is_some_and(|e| SAFE.contains(&e.as_str()))
}

/// Files embedded in a content item's HTML body: links to the Blackboard file
/// store (`bbcswebdav`) on the same site, named from their `data-bbfile`
/// description (Ultra) or the link's address. Other links are ignored, so the
/// session cookie only ever goes to the Blackboard site.
fn embedded_files(body: &str, base: &Url) -> Vec<(String, Url)> {
    fn attr(tag: &str, name: &str) -> Option<String> {
        for quote in ['"', '\''] {
            let start = format!("{name}={quote}");
            if let Some(i) = tag.find(&start) {
                let rest = &tag[i + start.len()..];
                return rest.find(quote).map(|end| decode_entities(&rest[..end]));
            }
        }
        None
    }
    fn decode_entities(text: &str) -> String {
        text.replace("&quot;", "\"")
            .replace("&#34;", "\"")
            .replace("&#39;", "'")
            .replace("&apos;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&")
    }

    let mut files: Vec<(String, Url)> = Vec::new();
    let mut rest = body;
    while let Some(i) = rest.find("<a ") {
        let tag_end = rest[i..].find('>').map_or(rest.len(), |e| i + e);
        let tag = &rest[i..tag_end];
        rest = &rest[tag_end..];
        let Some(href) = attr(tag, "href") else { continue };
        // The API may leave Blackboard's placeholder for its own address.
        let href = href.replace("@X@EmbeddedFile.requestUrlStub@X@", "/");
        if !href.contains("bbcswebdav") {
            continue;
        }
        let Ok(url) = base.join(&href) else { continue };
        if url.host_str() != base.host_str() || url.scheme() != "https" {
            continue;
        }
        let described = attr(tag, "data-bbfile")
            .and_then(|json| serde_json::from_str::<Value>(&json).ok())
            .and_then(|v| {
                v["linkName"]
                    .as_str()
                    .or(v["alternativeText"].as_str())
                    .map(str::to_string)
            });
        let from_url = url
            .path_segments()
            .and_then(|mut s| s.next_back().map(str::to_string))
            .unwrap_or_else(|| "file".into());
        let name = safe_file_name(&described.unwrap_or(from_url));
        if !files.iter().any(|(_, u)| *u == url) {
            files.push((name, url));
        }
    }
    files
}

/// The folder a course's downloads go in: your chosen folder (Settings →
/// General), else Downloads/Academics, then the course's name. Phones: the
/// app's Documents folder (shown as "Academics" in the Files app).
fn course_folder(app: &AppHandle, course_name: &str) -> Result<std::path::PathBuf, String> {
    let root = downloads_root(app)?;
    let user = load_config(app.clone()).ok().and_then(|c| c.account_name).filter(|n| !n.trim().is_empty());
    Ok(match user {
        Some(user) => root.join(safe_file_name(&user)).join(safe_file_name(course_name)),
        None => root.join(safe_file_name(course_name)),
    })
}

/// Moves course folders downloaded before downloads had a per-person folder
/// into `user`'s, once (a folder already there is left alone). Returns how
/// many it moved.
#[tauri::command]
fn downloads_move_to_user_folder(app: AppHandle, user: String, course_names: Vec<String>) -> Result<u32, String> {
    if user.trim().is_empty() {
        return Ok(0);
    }
    let root = match downloads_root(&app) {
        Ok(root) => root,
        Err(_) => return Ok(0),
    };
    let target = root.join(safe_file_name(&user));
    let mut moved = 0;
    for name in course_names {
        let from = root.join(safe_file_name(&name));
        let to = target.join(safe_file_name(&name));
        if from.is_dir() && !to.exists() {
            std::fs::create_dir_all(&target).map_err(|e| e.to_string())?;
            if std::fs::rename(&from, &to).is_ok() {
                moved += 1;
            }
        }
    }
    Ok(moved)
}

/// Where downloads go, before the person's and the course's folders.
fn downloads_root(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    #[cfg(desktop)]
    {
        let chosen = load_config(app.clone())
            .ok()
            .and_then(|c| c.settings["download_folder"].as_str().map(std::path::PathBuf::from))
            .filter(|p| p.is_absolute());
        let root = match chosen {
            // Not recreated if it's gone (a renamed folder, an unplugged drive).
            Some(dir) if !dir.is_dir() => return Err("FOLDER_MISSING".into()),
            Some(dir) => dir,
            None => app
                .path()
                .download_dir()
                .map_err(|e| format!("couldn't find the Downloads folder: {e}"))?
                .join("Academics"),
        };
        Ok(root)
    }
    // Android: the phone's Downloads/Academics, visible in the Files app.
    #[cfg(target_os = "android")]
    {
        let _ = app;
        Ok(android_files::downloads_dir()?.join("Academics"))
    }
    // iPhone: the app's Documents, shown in Files › On My iPhone › Academics.
    #[cfg(target_os = "ios")]
    {
        app.path()
            .document_dir()
            .map_err(|e| format!("couldn't find the Documents folder: {e}"))
    }
}

/// Whether reminders can arrive on time: on Android, "Alarms & reminders" must
/// be allowed (`open`: open that switch if it isn't). Elsewhere always true.
#[tauri::command]
fn exact_alarms(open: bool) -> Result<bool, String> {
    #[cfg(target_os = "android")]
    return android_files::exact_alarms(open);
    #[cfg(not(target_os = "android"))]
    {
        let _ = open;
        Ok(true)
    }
}

/// Phones: shows a file (opened in an app that can) or a folder (in Files).
#[cfg(mobile)]
fn phone_show(app: &AppHandle, path: &std::path::Path, folder: bool) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        let _ = app;
        android_files::open(path, folder)
    }
    #[cfg(target_os = "ios")]
    {
        use tauri_plugin_opener::OpenerExt;
        let _ = folder;
        // The Files app's own link opens the file or the folder.
        let link = Url::from_file_path(path)
            .map_err(|_| "couldn't open it".to_string())?
            .as_str()
            .replacen("file://", "shareddocuments://", 1);
        app.opener()
            .open_url(link, None::<&str>)
            .map_err(|e| format!("couldn't open it: {e}"))
    }
}

/// Everything in a course's content, folders included (for "Download everything").
#[tauri::command]
async fn blackboard_course_contents(
    app: AppHandle,
    base_url: String,
    course_id: String,
) -> Result<Vec<NewContent>, String> {
    if !valid_id(&course_id) {
        return Err("unexpected id".into());
    }
    let base = parse_base_url(&base_url)?;
    let cookie = cookie_header(&app, &base)?;
    let client = reqwest::Client::new();
    let items = get_all_pages(
        &client,
        &base,
        &cookie,
        &format!(
            "/learn/api/public/v1/courses/{course_id}/contents?recursive=true&fields=id,title,created,modified,parentId,contentHandler.id"
        ),
    )
    .await?;
    Ok(items
        .iter()
        .filter_map(|c| {
            Some(NewContent {
                id: c["id"].as_str()?.to_string(),
                title: c["title"].as_str()?.trim().to_string(),
                created: c["created"].as_str().map(str::to_string),
                modified: c["modified"].as_str().map(str::to_string),
                parent_id: c["parentId"].as_str().map(str::to_string),
                folder: c["contentHandler"]["id"].as_str() == Some("resource/x-bb-folder"),
            })
        })
        .collect())
}

// --- Your files per topic ----------------------------------------------------
//
// A topic's folder is its course's download folder plus its Blackboard
// folders (as downloads name them): its downloaded files and the ones you
// attach live there together. Kept on each device, not synced.

fn topic_dir(app: &AppHandle, course_name: &str, subfolders: &[String]) -> Result<std::path::PathBuf, String> {
    let mut folder = course_folder(app, course_name)?;
    for name in subfolders.iter().take(6) {
        let name = safe_file_name(name);
        if !name.is_empty() && name != "file" {
            folder = folder.join(name);
        }
    }
    Ok(folder)
}

/// A file path inside the topic's folder, refusing anything that leaves it.
fn topic_file_path(app: &AppHandle, course_name: &str, subfolders: &[String], relative: &str) -> Result<std::path::PathBuf, String> {
    let relative = std::path::Path::new(relative);
    if relative.as_os_str().is_empty()
        || !relative
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)))
    {
        return Err("unexpected file name".into());
    }
    Ok(topic_dir(app, course_name, subfolders)?.join(relative))
}

#[derive(Debug, Serialize)]
pub struct TopicFile {
    /// Its path inside the topic's folder ("Slides/1.pdf").
    pub path: String,
    pub name: String,
}

/// The files in a topic's folder (and its subfolders, a few levels down).
#[tauri::command]
fn topic_files(app: AppHandle, course_name: String, subfolders: Vec<String>) -> Result<Vec<TopicFile>, String> {
    fn walk(dir: &std::path::Path, prefix: &str, depth: u32, out: &mut Vec<TopicFile>) {
        let Ok(entries) = fs::read_dir(dir) else { return };
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name().to_string_lossy().to_lowercase());
        for entry in entries {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let path = if prefix.is_empty() { name.clone() } else { format!("{prefix}/{name}") };
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_dir() {
                if depth < 3 {
                    walk(&entry.path(), &path, depth + 1, out);
                }
            } else if kind.is_file() && out.len() < 200 {
                out.push(TopicFile { path, name });
            }
        }
    }
    let dir = topic_dir(&app, &course_name, &subfolders)?;
    let mut files = Vec::new();
    walk(&dir, "", 0, &mut files);
    Ok(files)
}

/// Copies files you picked into a topic's folder ("name (2).pdf" if the
/// name is taken). Returns the names they got.
#[tauri::command]
fn topic_attach(app: AppHandle, course_name: String, subfolders: Vec<String>, paths: Vec<String>) -> Result<Vec<String>, String> {
    let dir = topic_dir(&app, &course_name, &subfolders)?;
    fs::create_dir_all(&dir).map_err(|e| format!("couldn't create {}: {e}", dir.display()))?;
    let mut copied = Vec::new();
    for path in paths {
        // Phones give file:// addresses; computers plain paths.
        let source = match Url::parse(&path) {
            Ok(url) if url.scheme() == "file" => url.to_file_path().map_err(|_| "unexpected file address".to_string())?,
            _ => std::path::PathBuf::from(&path),
        };
        let name = source
            .file_name()
            .map(|n| safe_file_name(&n.to_string_lossy()))
            .filter(|n| !n.is_empty())
            .ok_or("unexpected file name")?;
        let stem = std::path::Path::new(&name).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        let ext = std::path::Path::new(&name).extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
        let mut target = dir.join(&name);
        let mut n = 2;
        while target.exists() {
            target = dir.join(format!("{stem} ({n}){ext}"));
            n += 1;
        }
        fs::copy(&source, &target).map_err(|e| format!("couldn't attach {name}: {e}"))?;
        copied.push(target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or(name));
    }
    Ok(copied)
}

// --- Topic files between devices (see sync.rs) ----------------------------------

/// The most a synced topic file can be: bigger ones stay on their device.
const TOPIC_SYNC_MAX_BYTES: u64 = 10 * 1024 * 1024;

/// Runs a sync server call with the current vault, or the old one the last
/// sync found if your data hasn't moved from it yet.
async fn with_vault_key<T, F, Fut>(call: F) -> Result<T, String>
where
    F: Fn(sync::VaultKey) -> Fut,
    Fut: std::future::Future<Output = Result<T, String>>,
{
    let keys = sync::load_keys().ok_or("NO_KEY")?;
    match call(keys.current.clone()).await {
        Err(e) if e == "WRONG_KEY" || e == "NO_VAULT" => match sync::old_vault() {
            Some(old) => call(old).await,
            None => Err(e),
        },
        other => other,
    }
}

#[derive(Debug, Serialize)]
pub struct SyncedFile {
    pub id: String,
    pub key: String,
    pub size: u64,
}

/// Encrypts one of a topic's files and puts it on the sync server.
/// Errors: TOO_BIG (over 10 MB), NO_KEY, NO_VAULT, FULL, WRONG_KEY.
#[tauri::command]
async fn topic_upload(app: AppHandle, course_name: String, subfolders: Vec<String>, name: String) -> Result<SyncedFile, String> {
    let file = topic_file_path(&app, &course_name, &subfolders, &name)?;
    let size = fs::metadata(&file).map_err(|e| format!("couldn't read {name}: {e}"))?.len();
    if size > TOPIC_SYNC_MAX_BYTES {
        return Err("TOO_BIG".into());
    }
    let bytes = fs::read(&file).map_err(|e| format!("couldn't read {name}: {e}"))?;
    let (id, key) = sync::new_file_key();
    let data = sync::seal_file(&id, &key, &bytes)?;
    with_vault_key(|vault| {
        let (id, data) = (id.clone(), data.clone());
        async move { sync::file_put(&vault, &id, &data).await }
    })
    .await?;
    Ok(SyncedFile { id, key, size })
}

/// Gets a synced file from the server into the topic's folder (if it isn't
/// there yet). Errors: NOT_FOUND (no longer on the server), NO_KEY…
#[tauri::command]
async fn topic_fetch(app: AppHandle, course_name: String, subfolders: Vec<String>, name: String, id: String, key: String) -> Result<(), String> {
    let file = topic_file_path(&app, &course_name, &subfolders, &name)?;
    if file.is_file() {
        return Ok(());
    }
    let data = with_vault_key(|vault| {
        let id = id.clone();
        async move { sync::file_get(&vault, &id).await }
    })
    .await?
    .ok_or("NOT_FOUND")?;
    let bytes = sync::open_file(&id, &key, &data)?;
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("couldn't create {}: {e}", dir.display()))?;
    }
    fs::write(&file, bytes).map_err(|e| format!("couldn't save {name}: {e}"))
}

/// Deletes a synced file from the server.
#[tauri::command]
async fn topic_unsync(id: String) -> Result<bool, String> {
    with_vault_key(|vault| {
        let id = id.clone();
        async move { sync::file_delete(&vault, &id).await }
    })
    .await
}

/// Opens one of a topic's files (phones: in the Files app).
#[tauri::command]
fn topic_open_file(app: AppHandle, course_name: String, subfolders: Vec<String>, path: String) -> Result<(), String> {
    #[cfg(desktop)]
    use tauri_plugin_opener::OpenerExt;
    let file = topic_file_path(&app, &course_name, &subfolders, &path)?;
    if !file.is_file() {
        return Err("that file isn't there anymore".into());
    }
    #[cfg(desktop)]
    {
        if !opens_safely(&file) {
            return app
                .opener()
                .reveal_item_in_dir(&file)
                .map_err(|e| format!("couldn't show it: {e}"));
        }
        app.opener()
            .open_path(file.to_string_lossy(), None::<&str>)
            .map_err(|e| format!("couldn't open it: {e}"))
    }
    #[cfg(mobile)]
    {
        phone_show(&app, &file, false)
    }
}

/// Deletes one of a topic's files (the app asks first).
#[tauri::command]
fn topic_delete_file(app: AppHandle, course_name: String, subfolders: Vec<String>, path: String) -> Result<(), String> {
    let file = topic_file_path(&app, &course_name, &subfolders, &path)?;
    fs::remove_file(&file).map_err(|e| format!("couldn't delete it: {e}"))
}

/// Opens a course's download folder (Finder / Explorer; phones: Files).
#[tauri::command]
fn blackboard_show_course_folder(
    app: AppHandle,
    course_name: String,
    // A topic's Blackboard folders inside the course (as downloads name
    // them): opens the deepest one that exists.
    subfolders: Option<Vec<String>>,
) -> Result<(), String> {
    #[cfg(desktop)]
    use tauri_plugin_opener::OpenerExt;
    let mut folder = course_folder(&app, &course_name)?;
    if !folder.is_dir() {
        return Err("nothing downloaded yet".into());
    }
    for name in subfolders.unwrap_or_default().iter().take(6) {
        let name = safe_file_name(name);
        if name.is_empty() || name == "file" {
            continue;
        }
        let next = folder.join(name);
        if !next.is_dir() {
            break;
        }
        folder = next;
    }
    #[cfg(desktop)]
    {
        app.opener()
            .open_path(folder.to_string_lossy(), None::<&str>)
            .map_err(|e| format!("couldn't open the folder: {e}"))
    }
    #[cfg(mobile)]
    {
        phone_show(&app, &folder, true)
    }
}

/// Downloads the files attached to one content item (or, failing that, the
/// files embedded in its text) into
/// Downloads/Academics/<course>/, then opens the file (one) or shows it in
/// Finder / Explorer (several). On phones: into the app's Documents folder,
/// which the Files app shows (On My iPhone > Academics), then opens the file
/// or folder there, where it can be previewed and shared. Returns the saved paths; an empty list means
/// the item has no files (a link, a page…), so the frontend opens Blackboard.
#[tauri::command]
async fn blackboard_download(
    app: AppHandle,
    base_url: String,
    course_id: String,
    course_name: String,
    // The Blackboard folders the item is in, outermost first.
    subfolders: Vec<String>,
    content_id: String,
    // Part of "Download everything": files already there are skipped, and
    // nothing is opened afterwards.
    bulk: Option<bool>,
) -> Result<Vec<String>, String> {
    let bulk = bulk.unwrap_or(false);
    if !valid_id(&course_id) || !valid_id(&content_id) {
        return Err("unexpected id".into());
    }
    let base = parse_base_url(&base_url)?;
    let cookie = cookie_header(&app, &base)?;
    let client = reqwest::Client::new();
    let files = item_files(&client, &base, &cookie, &course_id, &content_id).await?;
    let folder = item_folder(&app, &course_name, &subfolders)?;
    if !files.is_empty() {
        fs::create_dir_all(&folder).map_err(|e| format!("couldn't create {}: {e}", folder.display()))?;
    }
    download_files(&app, &client, &cookie, &folder, files, bulk).await
}

/// What an item has to download: its attachments, or else the files embedded
/// in its text (Ultra pages keep files added in their editor as links in the body).
async fn item_files(
    client: &reqwest::Client,
    base: &Url,
    cookie: &str,
    course_id: &str,
    content_id: &str,
) -> Result<Vec<(String, Url)>, String> {
    let item = format!("/learn/api/public/v1/courses/{course_id}/contents/{content_id}");
    let attachments = match get_all_pages(
        client,
        base,
        cookie,
        &format!("{item}/attachments?fields=id,fileName"),
    )
    .await
    {
        Ok(list) => list,
        Err(e) if e == NOT_SIGNED_IN => return Err(e),
        Err(_) => Vec::new(), // not a file item
    };

    let mut files: Vec<(String, Url)> = Vec::new();
    for attachment in &attachments {
        let Some(id) = attachment["id"].as_str().filter(|id| valid_id(id)) else {
            continue;
        };
        let name = safe_file_name(attachment["fileName"].as_str().unwrap_or("file"));
        let url = base
            .join(&format!("{item}/attachments/{id}/download"))
            .map_err(|e| format!("bad API path: {e}"))?;
        files.push((name, url));
    }
    if files.is_empty() {
        match get_json(client, base, cookie, &format!("{item}?fields=body")).await {
            Ok(json) => files = embedded_files(json["body"].as_str().unwrap_or_default(), base),
            Err(e) if e == NOT_SIGNED_IN => return Err(e),
            Err(_) => {}
        }
    }
    Ok(files)
}

/// Where an item's files go: the course's folder, then its Blackboard folders
/// (at most 6 deep; names made safe, so none can climb out with "..").
fn item_folder(app: &AppHandle, course_name: &str, subfolders: &[String]) -> Result<std::path::PathBuf, String> {
    let mut folder = course_folder(app, course_name)?;
    for name in subfolders.iter().take(6) {
        let name = safe_file_name(name);
        if !name.is_empty() && name != "file" {
            folder = folder.join(name);
        }
    }
    Ok(folder)
}

/// A topic's files on Blackboard, without downloading them: their paths
/// inside the topic's folder (as `topic_files` gives them), one item at a time.
#[tauri::command]
async fn blackboard_item_files(
    app: AppHandle,
    base_url: String,
    course_id: String,
    content_id: String,
    course_name: String,
    // The item's Blackboard folders (as for blackboard_download).
    subfolders: Vec<String>,
    // The topic's folders (as for topic_files).
    topic_subfolders: Vec<String>,
) -> Result<Vec<String>, String> {
    if !valid_id(&course_id) || !valid_id(&content_id) {
        return Err("unexpected id".into());
    }
    let base = parse_base_url(&base_url)?;
    let cookie = cookie_header(&app, &base)?;
    let files = item_files(&reqwest::Client::new(), &base, &cookie, &course_id, &content_id).await?;
    let folder = item_folder(&app, &course_name, &subfolders)?;
    let topic = topic_dir(&app, &course_name, &topic_subfolders)?;
    let Ok(inside) = folder.strip_prefix(&topic) else { return Ok(Vec::new()) };
    Ok(files
        .into_iter()
        .map(|(name, _)| {
            inside
                .join(name)
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/")
        })
        .collect())
}

/// Downloads an item's files into `folder`; then opens them, unless `bulk`
/// (which also skips files already there).
async fn download_files(
    app: &AppHandle,
    client: &reqwest::Client,
    cookie: &str,
    folder: &std::path::Path,
    files: Vec<(String, Url)>,
    bulk: bool,
) -> Result<Vec<String>, String> {
    #[cfg(desktop)]
    use tauri_plugin_opener::OpenerExt;
    let mut saved = Vec::new();
    for (name, url) in files {
        let path = folder.join(&name);
        if bulk && path.exists() {
            continue; // downloaded before
        }
        // reqwest drops the Cookie header if Blackboard redirects to another site.
        let response = client
            .get(url)
            .header(reqwest::header::COOKIE, cookie)
            .send()
            .await
            .map_err(|e| format!("download failed: {e}"))?;
        let status = response.status();
        if status == reqwest::StatusCode::UNAUTHORIZED {
            return Err(NOT_SIGNED_IN.into());
        }
        if !status.is_success() {
            return Err(format!("download failed: HTTP {}", status.as_u16()));
        }
        // A login page instead of the file means the session has ended.
        let is_html = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.starts_with("text/html"));
        if is_html && !name.to_lowercase().ends_with(".html") && !name.to_lowercase().ends_with(".htm") {
            return Err(NOT_SIGNED_IN.into());
        }
        let bytes = response
            .bytes()
            .await
            .map_err(|e| format!("download failed: {e}"))?;
        fs::write(&path, &bytes).map_err(|e| format!("couldn't save {name}: {e}"))?;
        saved.push(path);
    }

    if bulk {
        return Ok(saved.iter().map(|p| p.to_string_lossy().into_owned()).collect());
    }
    #[cfg(mobile)]
    if let Some(first) = saved.first() {
        // The file (one) or its folder (several).
        if saved.len() == 1 {
            phone_show(app, first, false)
        } else {
            phone_show(app, folder, true)
        }
        .map_err(|e| format!("saved, but {e}"))?;
    }
    #[cfg(desktop)]
    match saved.as_slice() {
        [] => {}
        [one] if opens_safely(one) => app
            .opener()
            .open_path(one.to_string_lossy(), None::<&str>)
            .map_err(|e| format!("saved, but couldn't open it: {e}"))?,
        [first, ..] => app
            .opener()
            .reveal_item_in_dir(first)
            .map_err(|e| format!("saved, but couldn't show it: {e}"))?,
    }
    Ok(saved.iter().map(|p| p.to_string_lossy().into_owned()).collect())
}

#[cfg_attr(mobile, allow(dead_code))]
const PAGE_LABEL: &str = "blackboard-page";

/// Opens a course in a Blackboard window (signed in, sharing the app's
/// session). Like the sign-in window, it has no access to the app's commands.
#[tauri::command]
async fn blackboard_open_course(
    app: AppHandle,
    base_url: String,
    course_id: String,
) -> Result<(), String> {
    if !valid_id(&course_id) {
        return Err("unexpected course id".into());
    }
    let base = parse_base_url(&base_url)?;
    let fallback = base
        .join(&format!("/ultra/courses/{course_id}/outline"))
        .map_err(|e| format!("bad course address: {e}"))?;
    // Blackboard knows the right address for the course (Ultra or Original).
    let url = match cookie_header(&app, &base) {
        Ok(cookie) => get_json(
            &reqwest::Client::new(),
            &base,
            &cookie,
            &format!("/learn/api/public/v1/courses/{course_id}?fields=externalAccessUrl"),
        )
        .await
        .ok()
        .and_then(|c| c["externalAccessUrl"].as_str().and_then(|u| Url::parse(u).ok()))
        .filter(|u| u.scheme() == "https" && u.host_str() == base.host_str())
        .unwrap_or(fallback),
        Err(_) => fallback,
    };
    open_blackboard_page(&app, url)
}

/// Opens one content item: a web link at its own address (in the browser),
/// anything else (a page, a test…) at its place in Blackboard. Falls back
/// to the course when Blackboard doesn't say where the item is.
#[tauri::command]
async fn blackboard_open_content(
    app: AppHandle,
    base_url: String,
    course_id: String,
    content_id: String,
) -> Result<(), String> {
    if !valid_id(&course_id) || !valid_id(&content_id) {
        return Err("unexpected id".into());
    }
    let base = parse_base_url(&base_url)?;
    let cookie = cookie_header(&app, &base)?;
    let item = get_json(
        &reqwest::Client::new(),
        &base,
        &cookie,
        &format!("/learn/api/public/v1/courses/{course_id}/contents/{content_id}?fields=contentHandler,links"),
    )
    .await
    .unwrap_or_default();

    // A web link: its own address, only http(s).
    if item["contentHandler"]["id"].as_str() == Some("resource/x-bb-externallink") {
        if let Some(link) = item["contentHandler"]["url"]
            .as_str()
            .and_then(|u| Url::parse(u).ok())
            .filter(|u| u.scheme() == "https" || u.scheme() == "http")
        {
            use tauri_plugin_opener::OpenerExt;
            #[cfg(mobile)]
            let with = Some("inAppBrowser");
            #[cfg(desktop)]
            let with = None::<&str>;
            return app
                .opener()
                .open_url(link.as_str(), with)
                .map_err(|e| format!("couldn't open the link: {e}"));
        }
    }

    // Anything else: Blackboard's own address for the item, on the same site.
    let page = item["links"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|l| l["type"].as_str() == Some("HTML") || l["rel"].as_str() == Some("alternate"))
        .and_then(|l| l["href"].as_str())
        .and_then(|href| base.join(href).ok())
        .filter(|u| u.scheme() == "https" && u.host_str() == base.host_str());
    match page {
        Some(url) => open_blackboard_page(&app, url),
        None => blackboard_open_course(app, base_url, course_id).await,
    }
}

/// Opens a Blackboard address in the Blackboard window (computers) or the
/// in-app browser (phones).
fn open_blackboard_page(app: &AppHandle, url: Url) -> Result<(), String> {
    // Phones have one window: open Blackboard in the in-app browser instead
    // (it has its own sign-in, the app's session can't be shared with it).
    #[cfg(mobile)]
    {
        use tauri_plugin_opener::OpenerExt;
        return app
            .opener()
            .open_url(url.as_str(), Some("inAppBrowser"))
            .map_err(|e| format!("couldn't open Blackboard: {e}"));
    }
    #[cfg(desktop)]
    if let Some(window) = app.get_webview_window(PAGE_LABEL) {
        window
            .navigate(url)
            .map_err(|e| format!("couldn't open Blackboard: {e}"))?;
        #[cfg(desktop)]
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    #[cfg(desktop)]
    return WebviewWindowBuilder::new(app, PAGE_LABEL, WebviewUrl::External(url))
        .title("Blackboard")
        .inner_size(1100.0, 800.0)
        .build()
        .map(|_| ())
        .map_err(|e| format!("couldn't open Blackboard: {e}"));
}

/// What's new in one course. A part is `None` when Blackboard refused it, so
/// the frontend can tell "couldn't read grades" from "no grades".
#[derive(Debug, Serialize)]
pub struct CourseUpdates {
    pub course_id: String,
    pub announcements: Option<Vec<Announcement>>,
    pub grades: Option<Vec<Grade>>,
    pub contents: Option<Vec<NewContent>>,
}

/// Like `html_to_text`, but keeps paragraphs and line breaks as "\n".
fn html_to_paragraphs(html: &str) -> String {
    const BREAKS: [&str; 9] = ["<br", "</p", "</div", "</li", "</h1", "</h2", "</h3", "</h4", "</tr"];
    let mut marked = String::with_capacity(html.len());
    let mut i = 0;
    while i < html.len() {
        let rest = html[i..].as_bytes();
        let starts = |tag: &str| {
            rest.len() >= tag.len() && rest[..tag.len()].eq_ignore_ascii_case(tag.as_bytes())
        };
        if BREAKS.iter().any(|tag| starts(tag)) {
            marked.push_str("\u{1}");
        }
        let c = html[i..].chars().next().unwrap();
        marked.push(c);
        i += c.len_utf8();
    }
    marked
        .split('\u{1}')
        .map(html_to_text)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/// "8.50" -> "8.5", "10.0" -> "10".
fn tidy_number(n: f64) -> String {
    let text = format!("{:.2}", n);
    text.trim_end_matches('0').trim_end_matches('.').to_string()
}

/// The grade a student sees, or None when nothing is graded yet.
fn grade_display(grade: &Value, possible: Option<f64>) -> Option<String> {
    if grade["exempt"].as_bool() == Some(true) {
        return None;
    }
    let display = &grade["displayGrade"];
    let text = display["text"]
        .as_str()
        .or_else(|| grade["text"].as_str())
        .map(str::trim)
        .filter(|t| !t.is_empty());
    let score = display["score"].as_f64().or_else(|| grade["score"].as_f64());
    let shown = match (text, score) {
        (Some(text), _) => text.to_string(),
        (None, Some(score)) => tidy_number(score),
        (None, None) => return None,
    };
    // A plain number gets "/ points possible" when the column has them.
    match (shown.replace(',', ".").parse::<f64>(), possible) {
        (Ok(n), Some(p)) if p > 0.0 => Some(format!("{} / {}", tidy_number(n), tidy_number(p))),
        (Ok(n), _) => Some(tidy_number(n)),
        _ => Some(shown),
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Announcements, your grades and course content for the given courses.
/// Errors: NOT_SIGNED_IN when the session has ended.
#[tauri::command]
async fn blackboard_updates(
    app: AppHandle,
    base_url: String,
    course_ids: Vec<String>,
) -> Result<Vec<CourseUpdates>, String> {
    let base = parse_base_url(&base_url)?;
    let cookie = cookie_header(&app, &base)?;
    let client = reqwest::Client::new();

    let me = get_json(&client, &base, &cookie, "/learn/api/public/v1/users/me?fields=id").await?;
    let user_id = me["id"].as_str().unwrap_or_default().to_string();
    if !valid_id(&user_id) {
        return Err("couldn't read your Blackboard user id".into());
    }

    // Only NOT_SIGNED_IN stops everything; any other refusal leaves that part out.
    async fn part(
        client: &reqwest::Client,
        base: &Url,
        cookie: &str,
        path: &str,
    ) -> Result<Option<Vec<Value>>, String> {
        match get_all_pages(client, base, cookie, path).await {
            Ok(items) => Ok(Some(items)),
            Err(e) if e == NOT_SIGNED_IN => Err(e),
            Err(_) => Ok(None),
        }
    }

    let mut all = Vec::new();
    for course_id in course_ids.into_iter().filter(|id| valid_id(id)) {
        let api = format!("/learn/api/public/v1/courses/{course_id}");

        let announcements = part(
            &client,
            &base,
            &cookie,
            &format!("{api}/announcements?fields=id,title,body,created,draft"),
        )
        .await?
        .map(|items| {
            items
                .iter()
                .filter(|a| a["draft"].as_bool() != Some(true))
                .filter_map(|a| {
                    Some(Announcement {
                        id: a["id"].as_str()?.to_string(),
                        title: a["title"].as_str().unwrap_or_default().trim().to_string(),
                        text: html_to_paragraphs(a["body"].as_str().unwrap_or_default()),
                        created: a["created"].as_str().map(str::to_string),
                    })
                })
                .collect()
        });

        // Column names and points; calculated columns (totals) are left out,
        // since they change with every other grade.
        let columns = part(
            &client,
            &base,
            &cookie,
            &format!("{api}/gradebook/columns?fields=id,name,score.possible,grading.type"),
        )
        .await?;
        let grades = match columns {
            None => None,
            Some(columns) => part(
                &client,
                &base,
                &cookie,
                &format!("/learn/api/public/v2/courses/{course_id}/gradebook/users/{user_id}"),
            )
            .await?
            .map(|grades| {
                grades
                    .iter()
                    .filter_map(|g| {
                        let column_id = g["columnId"].as_str()?;
                        let column = columns.iter().find(|c| c["id"].as_str() == Some(column_id))?;
                        if column["grading"]["type"].as_str() == Some("Calculated") {
                            return None;
                        }
                        Some(Grade {
                            column_id: column_id.to_string(),
                            column: column["name"].as_str().unwrap_or_default().trim().to_string(),
                            display: grade_display(g, column["score"]["possible"].as_f64())?,
                        })
                    })
                    .collect()
            }),
        };

        let contents = part(
            &client,
            &base,
            &cookie,
            &format!("{api}/contents?recursive=true&fields=id,title,created,modified,parentId,contentHandler.id"),
        )
        .await?
        .map(|items| {
            items
                .iter()
                .filter_map(|c| {
                    Some(NewContent {
                        id: c["id"].as_str()?.to_string(),
                        title: c["title"].as_str()?.trim().to_string(),
                        created: c["created"].as_str().map(str::to_string),
                        modified: c["modified"].as_str().map(str::to_string),
                        parent_id: c["parentId"].as_str().map(str::to_string),
                        folder: c["contentHandler"]["id"].as_str() == Some("resource/x-bb-folder"),
                    })
                })
                .collect()
        });

        all.push(CourseUpdates {
            course_id,
            announcements,
            grades,
            contents,
        });
    }
    Ok(all)
}

// --- Saved Blackboard login --------------------------------------------------
//
// macOS only offers saved passwords to Safari and to apps the website itself
// has linked, so the app keeps its own copy: in the macOS Keychain (Windows:
// Credential Manager), never in config.json. When the sign-in window loads the
// login page, the app fills the username and password in and submits the form.
//
// The login is only ever typed into the app's own sign-in screen and filled
// into pages on the Blackboard site or the university's own domain (see
// `may_fill_login`), never sent anywhere else.

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedLogin {
    pub username: String,
    pub password: String,
}

/// A login typed without "Remember", used for the current sign-in window only.
#[derive(Default)]
struct OneTimeLogin(std::sync::Mutex<Option<SavedLogin>>);

/// The sign-in window's current sign-in: which sites the saved login may be
/// filled into, and the other sites it went through (to learn the login page).
#[derive(Default)]
struct SignInPages(std::sync::Mutex<SignInPagesState>);

#[derive(Default)]
struct SignInPagesState {
    /// Login pages learned before (from the frontend's settings), plus any
    /// you agreed to fill in during this sign-in.
    allowed: Vec<String>,
    /// HTTPS sites other than Blackboard loaded during this sign-in.
    visited: Vec<String>,
    /// Sites you said "Not now" to during this sign-in.
    declined: Vec<String>,
    /// The "fill in here?" question, in the app's language.
    prompt: FillPrompt,
}

/// The question asked the first time a login form shows on a site the login
/// isn't filled on yet. `message` has "{host}" where the site goes.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct FillPrompt {
    pub title: String,
    pub message: String,
    pub fill: String,
    pub skip: String,
}

/// Where a page "navigates" to say it shows a login form (caught, never loaded).
const FILL_ASK_HOST: &str = "academics-fill.invalid";

/// JavaScript for pages the login isn't filled on yet: waits up to 10 s for a
/// login form (a password field, or a username/email field on its own), then
/// says so by "navigating" to FILL_ASK_HOST, once per site and sign-in.
const LOGIN_PROBE_SCRIPT: &str = r#"(function () {
  if (sessionStorage.getItem("academicsAsked")) return;
  function visible(el) { return el.offsetParent !== null || el.getClientRects().length > 0; }
  function loginForm() {
    var i, inputs = document.querySelectorAll("input");
    for (i = 0; i < inputs.length; i++) {
      var el = inputs[i];
      if (!visible(el)) continue;
      var type = (el.getAttribute("type") || "text").toLowerCase();
      var hint = ((el.name || "") + " " + (el.id || "") + " " + (el.getAttribute("autocomplete") || "")).toLowerCase();
      if (type === "password" || type === "email"
          || (type === "text" && /user|email|login|identifier|loginfmt|upn/.test(hint))) return true;
    }
    return false;
  }
  var tries = 0;
  var timer = setInterval(function () {
    tries++;
    var found = false;
    try { found = loginForm(); } catch (e) {}
    if (found) {
      clearInterval(timer);
      sessionStorage.setItem("academicsAsked", "1");
      location.href = "https://academics-fill.invalid/ask";
    } else if (tries > 50) {
      clearInterval(timer);
    }
  }, 200);
})();"#;

/// Asks whether to fill the login in on the site `window_label` shows; if
/// yes, the site is allowed for this sign-in (and learned once it works) and
/// the login is filled in.
fn ask_to_fill(app: &AppHandle, window_label: &str) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
    let Some(window) = app.get_webview_window(window_label) else { return };
    let Some(host) = window.url().ok().and_then(|u| u.host_str().map(str::to_string)) else { return };
    let prompt = {
        let state = app.state::<SignInPages>();
        let Ok(pages) = state.0.lock() else { return };
        if pages.declined.contains(&host) || pages.allowed.contains(&host) {
            return;
        }
        pages.prompt.clone()
    };
    if prompt.title.is_empty() {
        return; // nothing to ask with
    }
    #[cfg(desktop)]
    {
        let _ = window.show();
        let _ = window.set_focus();
    }
    let dialog = app
        .dialog()
        .message(prompt.message.replace("{host}", &host))
        .title(prompt.title)
        .buttons(MessageDialogButtons::OkCancelCustom(prompt.fill, prompt.skip));
    #[cfg(desktop)]
    let dialog = dialog.parent(&window);
    let app = app.clone();
    let label = window_label.to_string();
    dialog.show(move |fill| {
        {
            let state = app.state::<SignInPages>();
            let Ok(mut pages) = state.0.lock() else { return };
            if !fill {
                pages.declined.push(host);
                return;
            }
            pages.allowed.push(host);
        }
        let one_time = app.state::<OneTimeLogin>().0.lock().ok().and_then(|l| l.clone());
        if let (Some(login), Some(window)) = (one_time.or_else(load_saved_login), app.get_webview_window(&label)) {
            let _ = window.eval(fill_login_script(&login, true));
        }
    });
}

/// JavaScript for every sign-in page: links and buttons that would open a new
/// tab or window (portals like "go to Blackboard" buttons) open in this one
/// instead, so the sign-in can carry on to Blackboard.
const SAME_WINDOW_SCRIPT: &str = r#"(function () {
  if (window.__academicsSameWindow) return;
  window.__academicsSameWindow = true;
  window.open = function (url) {
    if (url) location.href = String(url);
    return null;
  };
  document.addEventListener("click", function (e) {
    var el = e.target;
    while (el && el.tagName !== "A") el = el.parentElement;
    if (el && el.target && el.target !== "_self" && el.href) {
      e.preventDefault();
      location.href = el.href;
    }
  }, true);
})();"#;

/// After a page of a sign-in loads: fills the login in if the site is allowed;
/// else, if there's a login to fill, watches for a login form to ask about.
fn fill_or_probe(window: &tauri::Webview, url: &Url, blackboard_host: &str) {
    if url.scheme() == "https" {
        let _ = window.eval(SAME_WINDOW_SCRIPT);
    }
    let app = window.app_handle();
    let allowed = {
        let state = app.state::<SignInPages>();
        let Ok(mut pages) = state.0.lock() else { return };
        if let Some(host) = url.host_str().filter(|h| url.scheme() == "https" && *h != blackboard_host) {
            if !pages.visited.iter().any(|v| v == host) {
                pages.visited.push(host.to_string());
                if pages.visited.len() > 4 {
                    pages.visited.remove(0);
                }
            }
        }
        if may_fill_login(url, blackboard_host, &pages.allowed) {
            Some(true)
        } else if url.scheme() == "https"
            && url.host_str().is_some_and(|h| !pages.declined.iter().any(|d| d == h))
        {
            Some(false)
        } else {
            None
        }
    };
    let Some(allowed) = allowed else { return };
    let one_time = app.state::<OneTimeLogin>().0.lock().ok().and_then(|l| l.clone());
    let Some(login) = one_time.or_else(load_saved_login) else { return };
    if allowed {
        let two_step = url.host_str() != Some(blackboard_host);
        let _ = window.eval(fill_login_script(&login, two_step));
    } else {
        let _ = window.eval(LOGIN_PROBE_SCRIPT);
    }
}

/// The login in use, in the device's secret store (see secrets.rs).
const LOGIN_SECRET: &str = "login";

fn load_saved_login() -> Option<SavedLogin> {
    serde_json::from_str(&secrets::get(LOGIN_SECRET)?).ok()
}

/// One saved account's own secret (the one in use is also in "login").
fn account_secret(site: &str, username: &str) -> String {
    format!("login:{site}|{username}")
}

/// Keeps the login in use as `site`'s saved account too (for logins saved
/// before there were several).
#[tauri::command]
fn keep_saved_account(site: String) -> Result<(), String> {
    let Some(login) = load_saved_login() else { return Ok(()) };
    let name = account_secret(&site, &login.username);
    if secrets::get(&name).is_some() {
        return Ok(());
    }
    let json = serde_json::to_string(&login).map_err(|e| e.to_string())?;
    secrets::set(&name, &json)
}

/// Makes a saved account the login in use.
#[tauri::command]
fn use_saved_account(site: String, username: String) -> Result<(), String> {
    let json = secrets::get(&account_secret(&site, &username)).ok_or("NO_SAVED_ACCOUNT")?;
    secrets::set(LOGIN_SECRET, &json)
}

/// Forgets one saved account (the login in use is the frontend's call: the
/// same username may be saved for another site).
#[tauri::command]
fn forget_saved_account(site: String, username: String) -> Result<(), String> {
    secrets::delete(&account_secret(&site, &username))
}

/// The saved username, if a login is saved (the password never leaves Rust).
#[tauri::command]
fn saved_login_username() -> Option<String> {
    load_saved_login().map(|login| login.username)
}

/// Saves the login in use; with `site`, also as that site's saved account.
#[tauri::command]
fn save_login(username: String, password: String, site: Option<String>) -> Result<(), String> {
    let json = serde_json::to_string(&SavedLogin { username: username.clone(), password })
        .map_err(|e| e.to_string())?;
    if let Some(site) = site.filter(|s| !s.is_empty()) {
        secrets::set(&account_secret(&site, &username), &json)?;
    }
    secrets::set(LOGIN_SECRET, &json)
}

#[tauri::command]
fn forget_login() -> Result<(), String> {
    secrets::delete(LOGIN_SECRET)
}

// --- Sync between devices (see sync.rs) ---------------------------------------------

/// Gets the sync key ready after signing in. With a password (typed now, or
/// the saved login) it derives the key; without one it keeps the stored key
/// if it belongs to this Blackboard user. Returns whether sync can run.
#[tauri::command]
async fn sync_unlock(app: AppHandle, base_url: String, password: Option<String>) -> Result<bool, String> {
    let base = parse_base_url(&base_url)?;
    let cookie = cookie_header(&app, &base)?;
    let me = get_json(&reqwest::Client::new(), &base, &cookie, "/learn/api/public/v1/users/me?fields=id").await?;
    let user_id = me["id"].as_str().ok_or("Blackboard didn't say who you are")?.to_string();
    let host = base.host_str().unwrap_or_default().to_string();

    let password = password
        .filter(|p| !p.is_empty())
        .or_else(|| load_saved_login().map(|login| login.password));
    match password {
        Some(password) => {
            let key = tauri::async_runtime::spawn_blocking(move || sync::derive_key(&host, &user_id, &password))
                .await
                .map_err(|e| e.to_string())??;
            sync::remember_key(key)?;
            Ok(true)
        }
        None => match sync::load_keys() {
            Some(keys) if keys.current.owner == sync::owner_id(&host, &user_id) => Ok(true),
            Some(_) => {
                sync::forget_keys(); // someone else's
                Ok(false)
            }
            None => Ok(false),
        },
    }
}

#[derive(Debug, Serialize)]
pub struct SyncPulled {
    /// The decrypted data (JSON text, made by the frontend).
    pub data: String,
    pub version: i64,
    /// The data is from an old vault (before a password change, or from a
    /// version before v0.23.0): save it with `rekey` to move it over.
    pub rekey: bool,
    /// An old vault's data, found next to the current one: merge it in, save,
    /// then call `sync_drop_extra`.
    pub extra: Option<String>,
}

/// Reads and decrypts your vault, or None if there's none yet. Also finds your
/// data in an old vault (see sync.rs, "Old vaults").
/// Errors: NO_KEY (sign in with your password first), WRONG_KEY.
#[tauri::command]
async fn sync_pull() -> Result<Option<SyncPulled>, String> {
    let keys = sync::load_keys().ok_or("NO_KEY")?;
    let current = sync::get(&keys.current).await?;
    let mut old = None;
    for place in sync::old_vaults(&keys, false) {
        match sync::get(&place).await {
            Ok(Some(found)) => {
                old = Some((place, found));
                break;
            }
            Ok(None) => {}
            Err(e) if e == "WRONG_KEY" => {}
            Err(e) => return Err(e),
        }
    }
    let Some((place, (old_data, old_version))) = old else {
        sync::old_vaults_done();
        if keys.previous.is_some() {
            // Nothing left under the old password's key.
            sync::store_keys(&sync::StoredKeys { current: keys.current.clone(), previous: None })?;
        }
        return Ok(current
            .map(|(data, version)| -> Result<SyncPulled, String> {
                Ok(SyncPulled { data: sync::decrypt(&keys.current, &data)?, version, rekey: false, extra: None })
            })
            .transpose()?);
    };
    let old_text = sync::decrypt(&place, &old_data)?;
    sync::set_old_vault(Some(place));
    Ok(Some(match current {
        None => SyncPulled { data: old_text, version: old_version, rekey: true, extra: None },
        Some((data, version)) => SyncPulled {
            data: sync::decrypt(&keys.current, &data)?,
            version,
            rekey: false,
            extra: Some(old_text),
        },
    }))
}

/// Encrypts and saves the merged data, based on `base_version`; returns
/// the new version. `rekey`: move the old vault the last pull found to the
/// current key at the same time.
/// Errors: NO_KEY, WRONG_KEY, CONFLICT (pull, merge and try again).
#[tauri::command]
async fn sync_push(data: String, base_version: i64, rekey: bool) -> Result<i64, String> {
    let keys = sync::load_keys().ok_or("NO_KEY")?;
    let sealed = sync::encrypt(&keys.current, &data)?;
    if !rekey {
        return sync::put(&keys.current, &sealed, base_version).await;
    }
    let old = sync::old_vault().ok_or("CONFLICT")?;
    let version = sync::move_vault(&old, &keys.current, &sealed, base_version).await?;
    sync::old_vaults_done();
    Ok(version)
}

/// After the old vault's data (`extra`) was merged in and saved: moves its
/// files to the current vault and deletes it.
#[tauri::command]
async fn sync_drop_extra() -> Result<(), String> {
    let keys = sync::load_keys().ok_or("NO_KEY")?;
    let Some(old) = sync::old_vault() else { return Ok(()) };
    sync::absorb(&old, &keys.current).await?;
    sync::old_vaults_done();
    Ok(())
}

/// Deletes your encrypted copy on the sync server (Settings → Sync). True if
/// there was one. Errors: NO_KEY (sign in with your password first), WRONG_KEY.
#[tauri::command]
async fn sync_delete() -> Result<bool, String> {
    let keys = sync::load_keys().ok_or("NO_KEY")?;
    let mut deleted = sync::delete(&keys.current).await?;
    // Old vaults too (before a password change, or from older versions).
    for place in sync::old_vaults(&keys, true) {
        if let Ok(true) = sync::delete(&place).await {
            deleted = true;
        }
    }
    sync::old_vaults_done();
    Ok(deleted)
}

// --- Signing in on phones -------------------------------------------------------
//
// Phones can't open a second (Blackboard) window, and Android can't read a web
// view's cookies, so on phones the app signs in itself: it loads the login
// page, sends the same form the page would (with your saved username and
// password) and keeps Blackboard's cookies in its own jar.

/// Blackboard's cookies from the app's own sign-in (phones).
#[derive(Default)]
struct PhoneSession(std::sync::Mutex<std::sync::Arc<reqwest::cookie::Jar>>);

impl PhoneSession {
    fn jar(&self) -> std::sync::Arc<reqwest::cookie::Jar> {
        self.0.lock().unwrap().clone()
    }
    fn reset(&self) {
        *self.0.lock().unwrap() = Default::default();
    }
}

/// Whether this is a phone build (no second windows, no tray).
#[tauri::command]
fn is_phone() -> bool {
    cfg!(mobile)
}

fn attribute(tag: &str, name: &str) -> Option<String> {
    let needle = format!("{name}=\"");
    let start = tag.find(&needle)? + needle.len();
    let end = start + tag[start..].find('"')?;
    Some(
        tag[start..end]
            .replace("&quot;", "\"")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&"),
    )
}

/// The fields of the page's login form (`<form … name="login">`), as the
/// browser would send them: every named input with its value.
fn login_form_fields(html: &str) -> Option<(String, Vec<(String, String)>)> {
    let form_start = html
        .match_indices("<form")
        .map(|(i, _)| i)
        .find(|&i| html[i..].split('>').next().is_some_and(|tag| tag.contains("name=\"login\"")))?;
    let form_tag_end = form_start + html[form_start..].find('>')?;
    let action = attribute(&html[form_start..form_tag_end], "action")?;
    let form_end = form_tag_end + html[form_tag_end..].find("</form>").unwrap_or(html.len() - form_tag_end);
    let body = &html[form_tag_end..form_end];
    let fields = body
        .match_indices("<input")
        .filter_map(|(i, _)| {
            let tag = body[i..].split('>').next()?;
            let name = attribute(tag, "name")?;
            Some((name, attribute(tag, "value").unwrap_or_default()))
        })
        .collect();
    Some((action, fields))
}

// --- Phones: signing in on the university's own login page -------------------
//
// Phones have one window, so for a university that signs in on its own page
// (or Microsoft's, Google's…) the app shows that page in its own window, fills
// the saved login there as computers do (learned login pages only), and as
// soon as Blackboard answers as you, copies the session into the app and goes
// back to the app's own page ("?signin=done"). A bar at the bottom cancels
// ("?signin=cancelled").

/// The sign-in in progress on the phone, if any.
#[derive(Default)]
struct PhoneWebSignIn(std::sync::Mutex<Option<PhoneWebSignInState>>);

struct PhoneWebSignInState {
    base: Url,
    /// The app's own page, to come back to.
    app_url: Url,
    bar_text: String,
    cancel_text: String,
}

/// Where the Cancel bar "navigates" to: caught before it loads.
#[cfg_attr(desktop, allow(dead_code))]
const PHONE_CANCEL_HOST: &str = "academics-sign-in.invalid";

/// Copies the main window's Blackboard cookies into the phone's session and
/// says whether Blackboard answers as you with them.
#[cfg_attr(desktop, allow(dead_code))]
async fn adopt_webview_session(app: &AppHandle, base: &Url) -> Result<bool, String> {
    let window = app.get_webview_window("main").ok_or("no window")?;
    let cookies = window
        .cookies_for_url(base.clone())
        .map_err(|e| format!("couldn't read cookies: {e}"))?;
    if cookies.is_empty() {
        return Ok(false);
    }
    let session = app.state::<PhoneSession>();
    session.reset();
    let jar = session.jar();
    for cookie in &cookies {
        jar.add_cookie_str(&format!("{}={}", cookie.name(), cookie.value()), base);
    }
    let header = cookies
        .iter()
        .map(|c| format!("{}={}", c.name(), c.value()))
        .collect::<Vec<_>>()
        .join("; ");
    match get_json(&reqwest::Client::new(), base, &header, "/learn/api/public/v1/users/me?fields=id").await {
        Ok(_) => Ok(true),
        Err(e) if e == NOT_SIGNED_IN => {
            session.reset();
            Ok(false)
        }
        Err(e) => Err(e),
    }
}

/// Phones: signs in with a session left from an earlier sign-in on the
/// university's page, if it's still valid.
#[tauri::command]
async fn blackboard_phone_resume(app: AppHandle, base_url: String) -> Result<bool, String> {
    let base = parse_base_url(&base_url)?;
    adopt_webview_session(&app, &base).await
}

/// Phones: shows Blackboard's sign-in (and the university's login page it
/// leads to) in the app's window. `login`: one typed without "Remember";
/// else the saved one is filled, on learned login pages only.
#[tauri::command]
fn blackboard_phone_web_sign_in(
    app: AppHandle,
    base_url: String,
    login: Option<SavedLogin>,
    login_pages: Vec<String>,
    fill_prompt: FillPrompt,
    bar_text: String,
    cancel_text: String,
) -> Result<(), String> {
    let base = parse_base_url(&base_url)?;
    let window = app.get_webview_window("main").ok_or("no window")?;
    let mut app_url = window.url().map_err(|e| e.to_string())?;
    app_url.set_query(None);
    app_url.set_fragment(None);
    *app.state::<OneTimeLogin>().0.lock().map_err(|e| e.to_string())? = login;
    {
        let state = app.state::<SignInPages>();
        let mut pages = state.0.lock().map_err(|e| e.to_string())?;
        pages.allowed = login_pages;
        pages.prompt = fill_prompt;
        pages.visited.clear();
        pages.declined.clear();
    }
    *app.state::<PhoneWebSignIn>().0.lock().map_err(|e| e.to_string())? = Some(PhoneWebSignInState {
        base: base.clone(),
        app_url,
        bar_text,
        cancel_text,
    });
    window.navigate(base).map_err(|e| format!("couldn't open Blackboard: {e}"))
}

/// Ends the phone's web sign-in: back to the app's page with the outcome.
#[cfg_attr(desktop, allow(dead_code))]
fn finish_phone_web_sign_in(app: &AppHandle, outcome: &str) {
    let Some(state) = app.state::<PhoneWebSignIn>().0.lock().ok().and_then(|mut s| s.take()) else {
        return;
    };
    if outcome == "done" {
        if let Ok(mut login) = app.state::<OneTimeLogin>().0.lock() {
            *login = None;
        }
    }
    let mut back = state.app_url;
    back.set_query(Some(&format!("signin={outcome}")));
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.navigate(back);
    }
}

/// The bar shown at the bottom of the login pages, with Cancel.
#[cfg_attr(desktop, allow(dead_code))]
fn phone_cancel_bar_script(text: &str, cancel: &str) -> String {
    let text = serde_json::to_string(text).unwrap_or_else(|_| "\"\"".into());
    let cancel = serde_json::to_string(cancel).unwrap_or_else(|_| "\"\"".into());
    format!(
        r#"(function (text, cancel) {{
  function add() {{
    if (!document.body || document.getElementById("academics-sign-in-bar")) return;
    var bar = document.createElement("div");
    bar.id = "academics-sign-in-bar";
    bar.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:2147483647;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 16px calc(10px + env(safe-area-inset-bottom));background:#1c1c1e;color:#f5f5f7;font:15px -apple-system,system-ui,sans-serif;box-shadow:0 -1px 0 rgba(255,255,255,0.12)";
    var label = document.createElement("span");
    label.textContent = text;
    var button = document.createElement("button");
    button.textContent = cancel;
    button.style.cssText = "font:inherit;color:#0a84ff;background:none;border:0;padding:6px 0;cursor:pointer";
    button.addEventListener("click", function () {{ location.href = "https://{PHONE_CANCEL_HOST}/cancel"; }});
    bar.appendChild(label);
    bar.appendChild(button);
    document.body.appendChild(bar);
    document.body.style.paddingBottom = "64px";
  }}
  add();
  setTimeout(add, 500);
}})({text}, {cancel});"#
    )
}

/// Phones: watches the pages of a web sign-in (see `PhoneWebSignIn`).
#[cfg_attr(desktop, allow(dead_code))]
fn phone_sign_in_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("phone-sign-in")
        .on_navigation(|webview, url| {
            if url.host_str() == Some(PHONE_CANCEL_HOST) {
                let app = webview.app_handle().clone();
                // Not from inside the navigation callback itself.
                tauri::async_runtime::spawn(async move { finish_phone_web_sign_in(&app, "cancelled") });
                return false;
            }
            if url.host_str() == Some(FILL_ASK_HOST) {
                let app = webview.app_handle().clone();
                tauri::async_runtime::spawn(async move { ask_to_fill(&app, "main") });
                return false;
            }
            true
        })
        .on_page_load(|webview, payload| {
            if payload.event() != tauri::webview::PageLoadEvent::Finished {
                return;
            }
            let app = webview.app_handle().clone();
            let url = payload.url().clone();
            let (base, bar) = {
                let state = app.state::<PhoneWebSignIn>();
                let Ok(guard) = state.0.lock() else { return };
                let Some(sign_in) = guard.as_ref() else { return };
                (sign_in.base.clone(), phone_cancel_bar_script(&sign_in.bar_text, &sign_in.cancel_text))
            };
            if url.scheme() != "https" {
                return; // the app's own page
            }
            let blackboard_host = base.host_str().unwrap_or_default().to_string();
            let _ = webview.eval(&bar);
            fill_or_probe(webview, &url, &blackboard_host);
            // Back on Blackboard: signed in yet?
            if url.host_str() == Some(blackboard_host.as_str()) {
                tauri::async_runtime::spawn(async move {
                    if let Ok(true) = adopt_webview_session(&app, &base).await {
                        finish_phone_web_sign_in(&app, "done");
                    }
                });
            }
        })
        .build()
}

/// Signs in to Blackboard without a window (phones), with the login just
/// typed (`login`) or the saved one. Errors: "NO_LOGIN", "WRONG_LOGIN",
/// "OTHER_LOGIN_PAGE" (the university signs in on its own page).
#[tauri::command]
async fn blackboard_sign_in_direct(
    app: AppHandle,
    base_url: String,
    login: Option<SavedLogin>,
) -> Result<(), String> {
    let login = login.or_else(load_saved_login).ok_or("NO_LOGIN")?;
    let base = parse_base_url(&base_url)?;
    let session = app.state::<PhoneSession>();
    session.reset();
    let client = reqwest::Client::builder()
        .cookie_provider(session.jar())
        .build()
        .map_err(|e| e.to_string())?;

    let page = client
        .get(base.clone())
        .send()
        .await
        .map_err(|e| format!("couldn't reach Blackboard: {e}"))?;
    let page_url = page.url().clone();
    let html = page.text().await.map_err(|e| format!("couldn't read the login page: {e}"))?;
    // Universities that sign in on their own page (or Microsoft's, Google's…)
    // need a window, which phones don't have yet.
    if page_url.host_str() != base.host_str() {
        return Err("OTHER_LOGIN_PAGE".into());
    }
    let (action, mut fields) = login_form_fields(&html).ok_or("OTHER_LOGIN_PAGE")?;
    let target = page_url.join(&action).map_err(|e| format!("bad login address: {e}"))?;
    if target.scheme() != "https" || target.host_str() != base.host_str() {
        return Err("the login form points to another site; not sending the password".into());
    }
    for (name, value) in fields.iter_mut() {
        match name.as_str() {
            "user_id" => *value = login.username.clone(),
            "password" => *value = login.password.clone(),
            _ => {}
        }
    }
    client
        .post(target)
        .form(&fields)
        .send()
        .await
        .map_err(|e| format!("couldn't send the login: {e}"))?;

    // Signed in if Blackboard now answers as you.
    let cookie = cookie_header(&app, &base).map_err(|_| "WRONG_LOGIN".to_string())?;
    match get_json(&reqwest::Client::new(), &base, &cookie, "/learn/api/public/v1/users/me?fields=id").await {
        Ok(_) => Ok(()),
        Err(e) if e == NOT_SIGNED_IN => Err("WRONG_LOGIN".into()),
        Err(e) => Err(e),
    }
}

/// Only fill the login into HTTPS pages on the Blackboard site itself, or on
/// a login page you agreed to fill in (now or at an earlier sign-in:
/// `allowed`, exact sites). Any other site asks first.
fn may_fill_login(url: &Url, blackboard_host: &str, allowed: &[String]) -> bool {
    let Some(host) = url.host_str() else { return false };
    url.scheme() == "https" && (host == blackboard_host || allowed.iter().any(|h| h == host))
}

/// The login pages to remember once Blackboard answers as you: the sites this
/// sign-in went through where you agreed to fill the login in. Other sites it
/// passed through (redirects, portals) aren't remembered, so the login is
/// never filled there without asking.
#[tauri::command]
fn blackboard_sign_in_pages(app: AppHandle) -> Vec<String> {
    app.state::<SignInPages>()
        .0
        .lock()
        .map(|state| state.visited.iter().filter(|h| state.allowed.contains(h)).cloned().collect())
        .unwrap_or_default()
}

/// JavaScript that fills the login in and submits it, on one page (username
/// and password together) or two (email first, then the password, as
/// Microsoft and Google do, often without loading a new page). It watches for
/// up to 20 s and tries each step once per site and sign-in window, so a
/// wrong password doesn't loop.
///
/// Uses plain `for` loops only: UCJC's login page loads Prototype.js, which
/// replaces `Array.prototype.find/filter/map` with versions that break on
/// lists of page elements.
///
/// `two_step`: false on Blackboard's own pages, whose login is always one page
/// (a search box there must not be taken for an email field).
fn fill_login_script(login: &SavedLogin, two_step: bool) -> String {
    let login_json = serde_json::to_string(login).unwrap_or_else(|_| "null".into());
    format!(
        r#"(function (login, twoStep) {{
  if (!login) return;
  var KEY = "academicsAutofill";
  function tried(step) {{ return (sessionStorage.getItem(KEY) || "").indexOf(step) >= 0; }}
  function mark(step) {{ sessionStorage.setItem(KEY, (sessionStorage.getItem(KEY) || "") + step + ";"); }}
  if (tried("password")) return;
  function visible(el) {{ return el.offsetParent !== null || el.getClientRects().length > 0; }}
  function setValue(el, value) {{
    var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(el, value);
    el.dispatchEvent(new Event("input", {{ bubbles: true }}));
    el.dispatchEvent(new Event("change", {{ bubbles: true }}));
  }}
  function textLike(el) {{
    var type = (el.getAttribute("type") || "text").toLowerCase();
    return type === "text" || type === "email";
  }}
  // A field that asks for the username or email on its own (first step).
  function usernameLike(el) {{
    var type = (el.getAttribute("type") || "text").toLowerCase();
    var hint = ((el.name || "") + " " + (el.id || "") + " " + (el.getAttribute("autocomplete") || "")).toLowerCase();
    return type === "email" || /user|email|login|identifier|loginfmt|upn/.test(hint);
  }}
  function submit(scope, field) {{
    setTimeout(function () {{
      var button = scope.querySelector("button[type=submit], input[type=submit]") || scope.querySelector("button");
      if (button) button.click();
      else if (field.form && field.form.requestSubmit) field.form.requestSubmit();
      else if (field.form) field.form.submit();
    }}, 300);
  }}
  function fill() {{
    var i, password = null, username = null;
    var passwords = document.querySelectorAll("input[type=password]");
    for (i = 0; i < passwords.length; i++) {{
      if (visible(passwords[i])) {{ password = passwords[i]; break; }}
    }}
    var inputs;
    if (password) {{
      var scope = password.form || document;
      inputs = scope.querySelectorAll("input");
      for (i = 0; i < inputs.length; i++) {{
        var el = inputs[i];
        if (visible(el) && textLike(el)
            && (el.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING)) {{
          username = el; // keep the last one before the password field
        }}
      }}
      // A second step shows only the password (the username was the first step).
      if (username && !username.readOnly) setValue(username, login.username);
      setValue(password, login.password);
      mark("password");
      submit(scope, password);
      return true;
    }}
    if (!twoStep || tried("username")) return false; // waiting for the password step
    inputs = document.querySelectorAll("input");
    for (i = 0; i < inputs.length; i++) {{
      if (visible(inputs[i]) && textLike(inputs[i]) && usernameLike(inputs[i])) {{ username = inputs[i]; break; }}
    }}
    if (!username) return false;
    setValue(username, login.username);
    mark("username");
    submit(username.form || document, username);
    return false; // keep watching for the password step
  }}
  var tries = 0;
  var timer = setInterval(function () {{
    tries++;
    var finished = false;
    try {{ finished = fill(); }} catch (e) {{ finished = true; }}
    if (finished || tries > 100) clearInterval(timer);
  }}, 200);
}})({login_json}, {two_step});"#
    )
}

/// Dev builds only: after 2 s, describes the page's inputs, forms and frames
/// (types, names, ids and visibility; never values) for the debug log above.
/// Plain loops only, for the same Prototype.js reason as `fill_login_script`.
#[cfg(debug_assertions)]
const DEBUG_PAGE_REPORT: &str = r##"setTimeout(function () {
  try {
    var all = document.querySelectorAll("input"), inputs = [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      inputs.push((el.getAttribute("type") || "text") + "#" + (el.id || "") + "[" + (el.name || "") + "]"
        + (el.offsetParent !== null ? "" : "(hidden)") + (el.form ? "" : "(noform)"));
    }
    var report = "frames=" + document.querySelectorAll("iframe, frame").length
      + " forms=" + document.forms.length
      + " autofill=" + (sessionStorage.getItem("academicsAutofill") || "none")
      + " inputs=" + inputs.join(",");
    location.href = "https://academics-debug.invalid/?" + encodeURIComponent(report);
  } catch (e) {
    location.href = "https://academics-debug.invalid/?error=" + encodeURIComponent(String(e));
  }
}, 2000);"##;

/// Opens (or brings forward) a window showing Blackboard, to sign in there.
///
/// `login`: a login to fill in this time only (typed without "Remember").
/// Without one, the saved login is used, if there is one.
/// `visible`: false for an automatic sign-in; the frontend shows the window
/// (`blackboard_show_sign_in`) if it doesn't finish by itself.
/// `login_pages`: login pages learned before for this Blackboard site.
#[tauri::command]
async fn blackboard_open_sign_in(
    app: AppHandle,
    base_url: String,
    login: Option<SavedLogin>,
    login_pages: Vec<String>,
    fill_prompt: FillPrompt,
    visible: bool,
) -> Result<(), String> {
    *app.state::<OneTimeLogin>().0.lock().map_err(|e| e.to_string())? = login;
    {
        let state = app.state::<SignInPages>();
        let mut pages = state.0.lock().map_err(|e| e.to_string())?;
        pages.allowed = login_pages;
        pages.prompt = fill_prompt;
        if app.get_webview_window(SIGN_IN_LABEL).is_none() {
            pages.visited.clear();
            pages.declined.clear();
        }
    }

    if let Some(window) = app.get_webview_window(SIGN_IN_LABEL) {
        if visible {
            window.show().map_err(|e| e.to_string())?;
            return window.set_focus().map_err(|e| e.to_string());
        }
        return Ok(());
    }
    let base = parse_base_url(&base_url)?;
    let blackboard_host = base.host_str().unwrap_or_default().to_string();
    WebviewWindowBuilder::new(&app, SIGN_IN_LABEL, WebviewUrl::External(base))
        .title("Sign in to Blackboard")
        .inner_size(900.0, 750.0)
        .visible(visible)
        // Dev builds only: the page reports what it contains by "navigating" to
        // this address, which is blocked here and printed to the terminal.
        .on_navigation({
            let app = app.clone();
            move |url| {
                #[cfg(debug_assertions)]
                if url.host_str() == Some("academics-debug.invalid") {
                    eprintln!("[sign-in debug] {}", url.query().unwrap_or(""));
                    return false;
                }
                if url.host_str() == Some(FILL_ASK_HOST) {
                    let app = app.clone();
                    tauri::async_runtime::spawn(async move { ask_to_fill(&app, SIGN_IN_LABEL) });
                    return false;
                }
                true
            }
        })
        .on_page_load(move |window, payload| {
            #[cfg(debug_assertions)]
            {
                let url = payload.url();
                eprintln!(
                    "[sign-in debug] page {:?} {}://{}{} may_fill={}",
                    payload.event(),
                    url.scheme(),
                    url.host_str().unwrap_or(""),
                    url.path(),
                    url.scheme() == "https"
                );
                if payload.event() == tauri::webview::PageLoadEvent::Finished {
                    let _ = window.eval(DEBUG_PAGE_REPORT);
                }
            }
            if payload.event() != tauri::webview::PageLoadEvent::Finished {
                return;
            }
            fill_or_probe(window.as_ref(), payload.url(), &blackboard_host);
        })
        .build()
        .map(|_| ())
        .map_err(|e| format!("couldn't open sign-in window: {e}"))
}

/// Shows an automatic sign-in window that didn't finish by itself.
#[tauri::command]
fn blackboard_show_sign_in(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(SIGN_IN_LABEL) {
        window.show().map_err(|e| e.to_string())?;
        window.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn blackboard_close_sign_in(app: AppHandle) -> Result<(), String> {
    if let Ok(mut login) = app.state::<OneTimeLogin>().0.lock() {
        *login = None; // forget a one-time login once signed in
    }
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
    add: tauri::menu::MenuItem<tauri::Wry>,
    sync: tauri::menu::MenuItem<tauri::Wry>,
    login: tauri::menu::CheckMenuItem<tauri::Wry>,
    quit: tauri::menu::MenuItem<tauri::Wry>,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(mobile, allow(dead_code))] // no tray on phones
pub struct TrayLabels {
    open: String,
    add: String,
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
        set(items.add.set_text(labels.add))?;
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
    let add = MenuItem::with_id(app, "add", "Quick add…", true, None::<&str>)?;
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
    let menu = Menu::with_items(app, &[&open, &add, &sync, &login, &separator, &quit])?;

    let login_item = login.clone();
    let mut tray = TrayIconBuilder::with_id("main-tray")
        .tooltip("Academics")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "open" => show_main_window(app),
            // Shows the window with the "Add an assignment or exam" form open.
            "add" => {
                show_main_window(app);
                let _ = app.emit("tray-add", ());
            }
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
    app.manage(TrayItems {
        open,
        add,
        sync,
        login,
        quit,
    });
    Ok(())
}

// --- Notification banners while the app is in front (macOS) ----------------------
//
// macOS asks an app's notification "delegate" whether to show a banner when the
// app is in front, and without an answer it only files it in Notification
// Center. The notification library (mac-notification-sys, via the
// notification plugin) has a delegate class, NotificationCenterDelegate, that
// doesn't answer; this adds the answer "yes" to that class at launch, through
// the Objective-C runtime, so reminders always show as native banners.
#[cfg(target_os = "macos")]
mod front_banners {
    use std::ffi::{c_char, c_void};

    #[link(name = "objc")]
    extern "C" {
        fn objc_getClass(name: *const c_char) -> *mut c_void;
        fn sel_registerName(name: *const c_char) -> *mut c_void;
        fn class_addMethod(class: *mut c_void, sel: *mut c_void, imp: *const c_void, types: *const c_char) -> bool;
    }

    /// -userNotificationCenter:shouldPresentNotification: → YES.
    extern "C" fn should_present(_this: *mut c_void, _cmd: *mut c_void, _center: *mut c_void, _note: *mut c_void) -> bool {
        true
    }

    pub fn enable() {
        unsafe {
            let class = objc_getClass(c"NotificationCenterDelegate".as_ptr());
            if class.is_null() {
                eprintln!("notification banners: the library's delegate class wasn't found");
                return;
            }
            let sel = sel_registerName(c"userNotificationCenter:shouldPresentNotification:".as_ptr());
            // Returns BOOL; takes self, _cmd, the centre and the notification.
            let types = if cfg!(target_arch = "aarch64") { c"B@:@@" } else { c"c@:@@" };
            class_addMethod(class, sel, should_present as *const c_void, types.as_ptr());
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "macos")]
    front_banners::enable();

    #[cfg_attr(mobile, allow(unused_mut))]
    let mut builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init());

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
        .manage(OneTimeLogin::default())
        .manage(SignInPages::default())
        .plugin(phone_sign_in_plugin())
        .manage(PhoneSession::default())
        .manage(PhoneWebSignIn::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            if let Ok(dir) = app.path().app_data_dir() {
                secrets::set_data_dir(dir);
            }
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
        .on_window_event(|_window, _event| {
            // Closing the main window hides it to the tray instead of quitting.
            #[cfg(desktop)]
            if let tauri::WindowEvent::CloseRequested { api, .. } = _event {
                if _window.label() == "main" {
                    api.prevent_close();
                    let _ = _window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            load_config,
            save_config,
            fetch_text,
            blackboard_courses,
            blackboard_course_details,
            blackboard_updates,
            blackboard_deadlines,
            sync_unlock,
            sync_pull,
            sync_push,
            sync_delete,
            blackboard_download,
            blackboard_open_course,
            blackboard_open_content,
            blackboard_check_session,
            blackboard_user_id,
            downloads_move_to_user_folder,
            blackboard_sign_out,
            blackboard_open_sign_in,
            blackboard_sign_in_direct,
            blackboard_phone_resume,
            blackboard_phone_web_sign_in,
            is_phone,
            blackboard_show_sign_in,
            saved_login_username,
            save_login,
            keep_saved_account,
            use_saved_account,
            forget_saved_account,
            forget_login,
            blackboard_close_sign_in,
            blackboard_sign_in_is_open,
            blackboard_course_contents,
            blackboard_show_course_folder,
            topic_files,
            topic_attach,
            topic_open_file,
            topic_delete_file,
            topic_upload,
            blackboard_item_files,
            topic_fetch,
            topic_unsync,
            blackboard_sign_in_pages,
            exact_alarms,
            sync_drop_extra,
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn finds_the_login_form() {
        let html = r#"<form action="/webapps/portal/execute/changeLocale" name="locale_picker"><input type="hidden" name="x" value="no"></form>
<form action="/webapps/login/" onsubmit="return validate_form( this, false, true );" method="POST" name="login" >
<input type="hidden" name="locale" value="">
<input type="text" name="user_id" id="user_id">
<input type="password" name="password" id="password">
<input type="submit" name="login" value="Iniciar sesi&oacute;n">
<input type="hidden" name="action" value="login">
<input type="hidden" name="blackboard.platform.security.NonceUtil.nonce.ajax" value="abc-123">
</form>"#;
        let (action, fields) = login_form_fields(html).unwrap();
        assert_eq!(action, "/webapps/login/");
        let get = |n: &str| fields.iter().find(|(k, _)| k == n).map(|(_, v)| v.as_str());
        assert_eq!(get("blackboard.platform.security.NonceUtil.nonce.ajax"), Some("abc-123"));
        assert_eq!(get("action"), Some("login"));
        assert_eq!(get("user_id"), Some(""));
        assert_eq!(get("x"), None); // from the other form
    }

    #[test]
    fn file_names_are_safe() {
        assert_eq!(safe_file_name("Tema 4: Apuntes/Parte 1.pdf"), "Tema 4_ Apuntes_Parte 1.pdf");
        assert_eq!(safe_file_name("  ..  "), "file");
        assert_eq!(safe_file_name("Diseño de Interfaces"), "Diseño de Interfaces");
    }

    #[test]
    fn announcement_paragraphs() {
        let html = "<p>Hola a todos,</p><P>La entrega se&nbsp;retrasa.<br>Ánimo</p><div></div>";
        assert_eq!(
            html_to_paragraphs(html),
            "Hola a todos,\nLa entrega se retrasa.\nÁnimo"
        );
    }

    #[test]
    fn grades_as_students_see_them() {
        let graded = json!({"displayGrade": {"score": 8.5, "text": "8.50"}, "score": 8.5});
        assert_eq!(grade_display(&graded, Some(10.0)).as_deref(), Some("8.5 / 10"));
        let text = json!({"displayGrade": {"text": "Apto"}});
        assert_eq!(grade_display(&text, Some(10.0)).as_deref(), Some("Apto"));
        let only_score = json!({"score": 7.0});
        assert_eq!(grade_display(&only_score, None).as_deref(), Some("7"));
        assert_eq!(grade_display(&json!({"status": "NeedsGrading"}), Some(10.0)), None);
        assert_eq!(grade_display(&json!({"score": 9.0, "exempt": true}), None), None);
    }
}
