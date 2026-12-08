**English** | [Español](README.es.md)

# Academics

A desktop app that puts your Blackboard deadlines and courses in one place,
with reminders before things are due. Made for UCJC's Blackboard.

Deadlines come straight from your Blackboard calendar once you're signed in,
each with its course, professors and topics. Nothing to set up besides
signing in. Available in English and Spanish.

## Install

1. **Get access.** This repository is private: ask its owner to invite you,
   then accept the invitation from the email GitHub sends you.
2. **Download** from the repository's [**Releases**](../../releases) page,
   under the newest version (X.Y.Z is the version number):
   - Windows: **`Academics_X.Y.Z_x64-setup.exe`**
   - Mac (Apple Silicon or Intel): **`Academics_X.Y.Z_universal.dmg`**

Then follow the steps for your computer.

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

## First run

1. **Language:** choose **English** or **Español** at the top right.
2. **Sign in:** type your UCJC username and password, keep **Remember on this
   computer** ticked, and press **Sign in**. A Blackboard window opens, the app
   fills in the UCJC login page for you, and the window closes once you're in.
   From then on, the app signs in by itself.

Your deadlines and courses appear straight away. Closing the window keeps the
app running in the system tray (Windows: bottom right, maybe behind the **^**
arrow; Mac: the menu bar), so reminders keep coming. Click the tray icon for
**Open**, **Quick add…**, **Sync now**, **Start at login** and **Quit**.

Older versions asked for your Blackboard calendar link. It's no longer
needed; if you saved one, it's only used while you're signed out, so
reminders keep working.

## What it does

- **Sign in to Blackboard** in a window the app opens. The app opens only
  when signed in; **Sign out** is at the top right. With **Remember** ticked,
  your login is kept in the Windows Credential Manager or the macOS Keychain
  (never in the settings file) and filled only into the UCJC login page.
  **Forget saved login** on the sign-in screen removes it.
- **Upcoming deadlines**, grouped into Overdue (last 7 days), Today,
  Tomorrow, Next 7 days and Later. **Done** moves an item into a collapsed
  "Past deadlines" section, where **Undo** brings it back.
- **Your own assignments and exams**, for things that aren't on Blackboard:
  **+ Add** on "Upcoming" (or **Quick add…** in the tray menu). Pick a course,
  or None to keep it grey; exams get a label. They work like Blackboard
  deadlines (Done, reminders, calendar) and **✎** edits or deletes them. They're
  kept only on your computer.
- **List / Week / Month** switch on "Upcoming": the month and week views
  show deadlines as course-coloured chips; click a day to see its deadlines
  and mark them Done.
- **Courses** from Blackboard, each with its own colour, its professors and a
  **Topics** list. Only this academic year's courses are shown; the rest are
  under "Show past courses". The **⋯** menu on a course moves it between the
  two if the automatic split gets one wrong. Click a course to see only its
  deadlines.
- **Updates** from the last 14 days: announcements (click to read) and new
  or changed grades, with a notification for each. Tick **Added** to also see
  new content professors add; click a file to save it in
  `Downloads/Academics/<course>` and open it. New items get a dot until you
  open them or press **Mark all as read**.
- **Sync** at launch and every 30 minutes, plus **Sync now** next to "Upcoming".
- **Reminders**: one notification the day before a deadline and one on the
  day, never repeated. Items marked Done are skipped.
- **Tray / menu bar**: closing the window keeps the app running, so sync and
  reminders continue.
- **English / Español** switch at the top right.
- **Sync between your devices**: Done marks, your own assignments and exams,
  Show/Hide course fixes, professor edits and Updates read marks are the same
  on every device you sign in on (Mac, Windows, iPhone). **Synced** next to
  **Sign out** shows it's on. See [Sync between devices](#sync-between-devices).

## Sync between devices

Nothing to set up: signing in with your username and password on each
device is enough. Changes reach your other devices within seconds while the
app is open (it checks every 30 seconds and when you switch to it).

How it stays private:

- The synced data is **encrypted on your device** before it's sent, with a
  key made from your Blackboard password and user id (Argon2id, slow on
  purpose; XChaCha20-Poly1305). The server only stores unreadable data.
- The server is a small Supabase database (`supabase/schema.sql`). It never
  gets your password, your name or Blackboard id, or your deadlines; only a
  scrambled id, a scrambled token, and the encrypted data.
- The derived key (never the password) is kept in the Keychain / Credential
  Manager. **Sign out** forgets it.
- **Trade-off:** if that database ever leaked, someone could try guessing your
  password against it offline. The slow key makes each guess expensive, so a
  strong password is safe; a weak one isn't.

If you **change your Blackboard password**, sign in once on a device that
still has sync on: it switches your synced data to the new password. If it
says **Sync off**, hover over it for what to do. If you signed in by typing
in Blackboard's own page (not the app's username and password fields), sync
stays off until you sign in with them.

The language and the List / Week / Month choice stay per device.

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
academic year (e.g. `2026-27_…`, September to August).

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
Files › On My iPhone › Academics, and reminders come at 18:00 the evening
before and 7:30 on the day, even with the app closed.

## Installers and releases

Windows and Mac installers are built by GitHub Actions
(`.github/workflows/build.yml`), so no Windows PC is needed:

- **On a release:** pushing a tag like `v0.7.0` builds them and attaches
  them to one **draft** GitHub Release. Drafts are only visible to people who
  can edit the repository: press **Publish release** on the Releases page so
  invited friends can download it.
- **Any time:** the repo's **Actions** tab → **Build installers** → **Run
  workflow**. The installers appear as downloads under that run.

Windows gets a setup `.exe` (recommended) and an `.msi`; Mac gets a `.dmg`
with one app for Apple Silicon and Intel. The Mac app is ad-hoc signed
(`signingIdentity: "-"` in `tauri.conf.json`), not notarised.

On this private repository, Mac build minutes count ten times and Windows
twice against GitHub's 2,000 free minutes a month: about 200 minutes per
release.

## Versions and branches

- `main` always builds and works. New work happens on `feature/…`, `fix/…`
  or `docs/…` branches and is merged through a pull request.
- Commit messages start with `feat:`, `fix:`, `docs:` or `chore:`.
- Versions follow `MAJOR.MINOR.PATCH` and are tagged `vX.Y.Z` on `main`.
  The version number lives in `package.json`, `src-tauri/Cargo.toml` and
  `src-tauri/tauri.conf.json`; keep all three in step.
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
                      saved login and auto-fill, REST API calls, tray, start at login
  Cargo.toml
  tauri.conf.json     App config (name, window, bundle identifier)
  capabilities/       What the main window is allowed to do
  icons/              App icon in every size, plus the Mac menu-bar icon

.github/workflows/    Windows and Mac installers on GitHub Actions
PLAN.md               Roadmap and progress
README.es.md          This README in Spanish
```
