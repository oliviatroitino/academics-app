**English** | [Español](README.es.md)

# Academics

An app for Mac, Windows, iPhone and Android that puts your Blackboard deadlines,
courses, news and files in one place, with reminders before things are due.

Deadlines come straight from your Blackboard calendar once you're signed in,
each with its course, professors and topics. Nothing to set up besides
signing in. Works with your university's Blackboard. Available in English
and Spanish.

## Install

1. **Download** from the repository's [**Releases**](../../releases) page,
   under the newest version (X.Y.Z is the version number):
   - Windows: **`Academics_X.Y.Z_x64-setup.exe`**
   - Mac (Apple Silicon or Intel): **`Academics_X.Y.Z_universal.dmg`**
   - Android: **`Academics_X.Y.Z_android.apk`** (open the Releases page on
     the phone)

Then follow the steps for your device.

### Windows

1. **Install.** Open the downloaded file. Windows SmartScreen will say it
   "protected your PC", because the app isn't signed with a paid certificate:
   click **More info**, then **Run anyway**, and follow the installer.
2. **Open Academics** from the Start menu.

To update, download and run the newer setup file the same way; your settings
and saved login are kept. To uninstall: **Settings → Apps → Installed apps →
Academics → Uninstall**.

### Mac

1. **Install.** Open the downloaded `.dmg` and drag **Academics** into
   **Applications**.
2. **Open it the first time.** The app isn't notarised by Apple (that needs a
   paid developer account), so macOS blocks the first launch:
   - Open **Academics** from Applications. macOS says it can't verify the
     app: click **Done** (or **OK**).
   - Open **System Settings → Privacy & Security**, scroll down to the message
     about Academics and click **Open Anyway**, then confirm with your Mac
     password.
   - On macOS 14 or older, instead right-click the app → **Open** → **Open**.

   After that it opens normally. When it first uses your saved login, macOS
   asks for your Mac login password to read the Keychain: choose
   **Always Allow**.

To update, download the newer `.dmg`, quit Academics, and drag it into
Applications again (replace); the first-launch step may be needed again.
Settings and saved login are kept. To uninstall, drag Academics from
Applications to the Bin.

### iPhone

There's no iPhone download yet: Apple only allows that with a paid developer
account. To put it on your own iPhone with a free Apple ID, see
[Building and installing on an iPhone](#building-and-installing-on-an-iphone).

### Android

Needs Android 11 or newer.

1. **Install.** Open the downloaded `.apk`. Android asks to allow installing
   apps from your browser (or Files): turn **Allow from this source** on, go
   back, and tap **Install**. Google Play Protect may say it doesn't know the
   app: tap **More details → Install anyway**.
2. **Open Academics** and sign in. The first time it sets up reminders it
   asks to allow **Alarms & reminders**, so they arrive on time: turn it on.

Downloads go to **Downloads/Academics** (Files app). To update, install the
newer `.apk` the same way; settings and saved login are kept. To uninstall:
press and hold the app → **Uninstall**.

## First run

1. **Language:** choose **English** or **Español** at the top right.
2. **Sign in:** type your university's name as in its Blackboard address
   (`<name>.blackboard.com`; **My university uses a different address** for
   any other), your university username and password, keep **Remember on
   this computer** ticked, and press **Sign in**. A Blackboard window opens
   and the app fills in your university's login page for you (the first time
   on a new login page, it asks before filling). The window closes once
   you're in, and from then on the app signs in by itself.

Saved logins appear as **Saved accounts** on the sign-in screen, so you can
switch between accounts (Settings → Account → **Other accounts**).

Your deadlines and courses appear straight away. Closing the window keeps the
app running in the system tray (Windows: bottom right, maybe behind the **^**
arrow; Mac: the menu bar), so reminders keep coming. Click the tray icon for
**Open**, **Quick add…**, **Sync now**, **Start at login** and **Quit**.

If your university's login doesn't work in the app (for example, it only
takes a passkey), **Can't sign in? Use only your calendar link** on the
sign-in screen still shows your deadlines and reminders from Blackboard's
calendar link. Updates, course names, downloads and sync need signing in.

## What it does

- **Sign in to Blackboard** in a window the app opens. The app opens only
  when signed in; **Sign out** is at the top right. With **Remember** ticked,
  your login is kept in the Windows Credential Manager, the Keychain or the
  Android Keystore (never in the settings file) and filled only into Blackboard and the login
  pages you said yes to. **Forget** on the sign-in screen removes it.
- **Upcoming deadlines**, grouped into Overdue (last 7 days), Today,
  Tomorrow, Next 7 days and Later. **Done** moves an item into a collapsed
  "Past deadlines" section, where **Undo** brings it back.
- **Your own assignments and exams**, for things that aren't on Blackboard:
  **+ Add** on "Upcoming" (or **Quick add…** in the tray menu). Pick a course,
  or None to keep it grey; exams get a label. They work like Blackboard
  deadlines (Done, reminders, calendar) and the pencil edits or deletes them. They're
  kept only on your computer.
- **List / Week / Month** switch on "Upcoming": the month and week views
  show deadlines as course-coloured chips; click a day to see its deadlines
  and mark them Done.
- **Courses** from Blackboard, each with its own colour and its professors.
  Only this academic year's courses are shown; the rest are under "Show past
  courses". The **⋯** menu on a course moves it between the two if the
  automatic split gets one wrong.
- **A page for each course** (click it): its deadlines, professors and
  **Topics**. Tick topics off as you study them (the course shows the
  percentage), click a title for its description, and use the download icon
  to save a topic's files (or **Download all** for the whole course) into
  `<download folder>/<course>/<topic>`. **Show in Finder / Explorer** (or
  **Open in Files** on phones) opens that folder, and the paperclip
  attaches your own files (notes, exercises) to a topic, synced to your
  other devices. Blackboard files not downloaded on this device yet show
  faded: tap one to get it. Files professors
  add after your last download show as "2 new" on the topic and a dot on
  the course, with a notification (switch in Settings → Reminders).
- **Updates** from the last 14 days: announcements (click to read) and new
  or changed grades, with a notification for each. Tick **Added** to also see
  new content professors add; click a file to save it in your download
  folder (`Downloads/Academics` unless you change it in Settings) and open
  it. New items get a dot until you open them or press **Mark all as read**.
- **Checks Blackboard** when the app opens and every 30 minutes (Settings →
  Sync: 15, 30 or 60 minutes, only when it opens, or only with **Sync
  now** next to "Upcoming"; on the iPhone, when it opens).
- **Reminders**: by default one notification the day before a deadline
  (18:00, or exactly 24 hours before) and one on the day (7:30), never
  repeated; an earlier one for exams if you want. Set them in Settings →
  Reminders. Items marked Done are skipped.
- **Settings** (top right): default view, card order, download folder,
  reminders, sync, accounts, and **About**, with the privacy policy (also in
  [PRIVACY.md](PRIVACY.md)).
- **Tray / menu bar**: closing the window keeps the app running, so sync and
  reminders continue.
- **English / Español** switch at the top right.
- **Sync between your devices**: Done marks, your own assignments and exams,
  course names, colours and Show/Hide, professor fixes, read news, the view
  Upcoming opens in and reminder settings are the same on every device you
  sign in on (Mac, Windows, iPhone, Android). Settings → Sync shows when it last
  synced. See [Sync between devices](#sync-between-devices).

## Sync between devices

Nothing to set up: signing in with your username and password on each
device is enough. It syncs after every change, when you come back to the
app, and every 30 seconds while it's open.

How it stays private:

- The synced data is **encrypted on your device** before it's sent, with a
  key made from your Blackboard password and user id (Argon2id, slow on
  purpose; XChaCha20-Poly1305). The server only stores unreadable data.
- The server is a small Supabase database (`supabase/schema.sql`). It never
  gets your password, your name or Blackboard id, or your deadlines; only a
  scrambled id, a scrambled token, and the encrypted data. The id is made
  from the same key, so nobody without your password can find your copy.
- The derived key (never the password) is kept in the Keychain on the iPhone,
  the Credential Manager on Windows and the Keystore on Android; on the Mac only in memory, made
  again from your saved login. **Sign out** forgets it.
- **Settings → Sync → Delete synced data** deletes your copy from the server
  and turns sync off on that device. Your other devices upload theirs again
  if their sync is still on.
- **Trade-off:** if that database ever leaked, someone could try guessing your
  password against it offline. The slow key makes each guess expensive, so a
  strong password is safe; a weak one isn't.

If you **change your Blackboard password**, sign in once on a device that
still has sync on: it switches your synced data to the new password. If you
signed in by typing in Blackboard's own page (not the app's username and
password fields), sync stays off until you sign in with them.

Not synced (each device has its own): language, university website, how
often to check Blackboard, folded cards, and files downloaded from
Blackboard (each device lists the ones it doesn't have; tap one to get it).

Files you attach to a topic sync too: each is encrypted on your device with
its own key (kept only in your encrypted synced data), up to 10 MB per file
and 100 MB in all. Your other devices list them and download one when you
tap it; deleting one deletes it everywhere.

## Where deadlines come from

After you sign in, the app reads your calendar items from Blackboard's REST
API (`/learn/api/public/v1/calendars/items`), using the sign-in window's
cookies, from 60 days ago to 240 days ahead. Each deadline is a gradebook
item and names its course, so no matching is needed. Your course list,
professors and topics come from the same API. The Blackboard window gets no
access to the app's own commands.

An old calendar link (the `.ics` feed) is only a backup while signed out.
That feed doesn't name the course, but each event's `UID` holds the gradebook
item id (`…GradableItem-_1524007_1`), which the app matches against each
course's gradebook items. The ids are the same either way, so Done marks
carry over.

A course counts as current when its Blackboard code starts with this
academic year (e.g. `2026-27_…`, September to August), or, when
the code has no year, when it has a deadline since September.

---

The sections below are for working on the app itself.

## Development setup (macOS)

You'll need three things installed. If you already have them, skip ahead.

1. **Xcode Command Line Tools** (needed to compile anything native on macOS):

   ```sh
   xcode-select --install
   ```

2. **Rust**, via [rustup](https://rustup.rs):

   ```sh
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
   ```

   Restart your terminal afterwards so `cargo` is on your `PATH`.

3. **Node.js** (v18 or newer), from [nvm](https://github.com/nvm-sh/nvm) or
   [nodejs.org](https://nodejs.org).

Then, from this project folder:

```sh
npm install
npm run tauri dev
```

The first build takes a few minutes while Tauri's dependencies compile;
later builds take seconds. Changes to `src/` reload the window instantly;
changes to `src-tauri/` rebuild and restart the app.

Quit the installed Academics app before running the dev version: only one
copy runs at a time, so the dev launch would just show the installed one.

Dev builds print the sign-in window's page addresses and form field types
(never their values) to the terminal, to diagnose automatic sign-in.

## Building and installing the app (Mac)

```sh
npm run tauri build -- --bundles app
cp -R src-tauri/target/release/bundle/macos/Academics.app /Applications/
```

Replace the old copy in Applications when updating (quit it first). Turn on
**Start at login** from the installed app's menu bar icon, not from the dev
version: the dev version only works while `npm run tauri dev` is running.

## Building and installing on an iPhone

Needs a Mac with Xcode, and the iPhone connected by cable.

1. Xcode → Settings → Accounts: add your Apple ID (free).
2. On the iPhone: Settings → Privacy & Security → **Developer Mode** on.
3. Open `src-tauri/gen/apple/academics-app.xcodeproj` once, and under
   **Signing & Capabilities** pick your **(Personal Team)**. Its team id is
   shown in the project's build settings as `DEVELOPMENT_TEAM`.
4. Build and install (`<TEAM>` is that id; `xcrun devicectl list devices`
   shows the iPhone's id):

   ```sh
   APPLE_DEVELOPMENT_TEAM=<TEAM> npm run tauri ios build -- --debug --export-method debugging --target aarch64
   unzip -o src-tauri/gen/apple/build/arm64/Academics.ipa -d /tmp/academics-ipa
   xcrun devicectl device install app --device <IPHONE-ID> /tmp/academics-ipa/Payload/Academics.app
   ```

5. On the iPhone: Settings → General → VPN & Device Management → trust your
   Apple ID, then open Academics.

With a free Apple ID the app stops opening after 7 days: run step 4 again
(settings are kept). It's a debug build because Xcode 16.3 hides the plugins'
Swift start-up functions in release builds. On the iPhone, downloads go to
Files › On My iPhone › Academics, and reminders come at the times set in
Settings → Reminders, even with the app closed.

## Building and installing on Android

Needs Android Studio (for the SDK, the NDK and Java) and the Rust targets
(`rustup target add aarch64-linux-android`). Set `JAVA_HOME`, `ANDROID_HOME`
and `NDK_HOME`, then, with a phone or emulator connected:

```sh
npm run tauri android build -- --debug --target aarch64 --apk
adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
```

Release `.apk`s are signed with the project's key on GitHub (below).

## Installers and releases

Windows, Mac and Android installers are built by GitHub Actions
(`.github/workflows/build.yml`), so no Windows PC is needed:

- **On a release:** pushing a tag like `v0.7.0` builds them and attaches
  them to one **draft** GitHub Release. Drafts are only visible to people who
  can edit the repository: press **Publish release** on the Releases page so
  everyone can download it.
- **Any time:** the repo's **Actions** tab → **Build installers** → **Run
  workflow**. The installers appear as downloads under that run.

Windows gets a setup `.exe` (recommended) and an `.msi`; Mac gets a `.dmg`
with one app for Apple Silicon and Intel; Android gets one `.apk`, signed
with a release key kept in the repository's secrets (`ANDROID_KEYSTORE_BASE64`,
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`;
without them the `.apk` is skipped). Every release must use the same key, or
phones refuse the update. The Mac app is ad-hoc signed
(`signingIdentity: "-"` in `tauri.conf.json`), not notarised.

GitHub Actions minutes are free on public repositories. A release takes
about 15 minutes, longer when no Mac runner is free (re-run a cancelled Mac
job with **Re-run failed jobs**).

## Versions and branches

- `main` always builds and works. New work happens on `feature/…`, `fix/…`
  or `docs/…` branches and is merged through a pull request.
- Commit messages start with `feat:`, `fix:`, `docs:` or `chore:`.
- Versions follow `MAJOR.MINOR.PATCH` and are tagged `vX.Y.Z` on `main`.
  The version number lives in seven files, kept in step: `package.json`,
  `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`,
  `src-tauri/tauri.conf.json`, `src-tauri/gen/apple/project.yml` and
  `src-tauri/gen/apple/academics-app_iOS/Info.plist`.
- This README has a Spanish copy, [README.es.md](README.es.md): update both
  together.

## Project layout

```
src/                  Frontend (TypeScript, no framework)
  main.ts             Sign-in screen, syncing, dashboard, courses, reminders
  i18n.ts             All visible text, in English and Spanish
  ics-parser.ts       Hand-written .ics parser for the old calendar link (backup)
  styles.css
index.html

src-tauri/            Rust backend
  src/lib.rs          Settings file, deadlines, Blackboard sign-in window,
                      saved login and auto-fill, REST API calls, downloads,
                      topic files, tray, start at login
  src/sync.rs         Encryption and the sync server calls
  Cargo.toml
  tauri.conf.json     App config (name, window, bundle identifier)
  capabilities/       What the main window is allowed to do
  icons/              App icon in every size, plus the Mac menu-bar icon
  gen/apple/          The iPhone (Xcode) project
  gen/android/        The Android (Gradle) project

supabase/schema.sql   The sync server's table and functions
.github/workflows/    Windows, Mac and Android installers on GitHub Actions
PLAN.md               Roadmap and progress
PRIVACY.md            Privacy policy (also in the app's About)
README.es.md          This README in Spanish
```
