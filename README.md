**English** | [Español](README.es.md)

# Academics

A desktop app that puts your Blackboard deadlines and courses in one place,
with reminders before things are due. Made for UCJC's Blackboard.

Deadlines come from your personal Blackboard calendar; each one is matched to
its course through your Blackboard account, with the course's professors and
topics. Available in English and Spanish.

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

## First run

1. **Language:** choose **English** or **Español** at the top right.
2. **Sign in:** type your UCJC username and password, keep **Remember on this
   computer** ticked, and press **Sign in**. A Blackboard window opens, the app
   fills in the UCJC login page for you, and the window closes once you're in.
   From then on, the app signs in by itself.
3. **Calendar link:** the app asks for your personal Blackboard calendar link
   once. See [Getting your Blackboard calendar link](#getting-your-blackboard-calendar-link)
   below, paste it in and press **Save**.

Your deadlines and courses appear straight away. Closing the window keeps the
app running in the system tray (Windows: bottom right, maybe behind the **^**
arrow; Mac: the menu bar), so reminders keep coming. Click the tray icon for
**Open**, **Quick add…**, **Sync now**, **Start at login** and **Quit**.

## Getting your Blackboard calendar link

1. Log into Blackboard and open **Calendario**.
2. Click **Ajustes del calendario**.
3. Click the **···** menu in the top right, then **Compartir calendario**.
4. Copy the link it gives you.
5. Paste it into the "Calendar link" box the app shows the first time, and
   press **Save**. To change it later, click **Calendar link** at the top right.

That link is effectively a password: anyone who has it can read your
calendar. It's stored only in a settings file on your computer
(`%APPDATA%\com.olivia.academicsapp` on Windows,
`~/Library/Application Support/com.olivia.academicsapp` on Mac), and only
ever sent to Blackboard itself.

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

## How course matching works

The calendar feed doesn't name the course of a deadline. Each event's `UID`
does contain its Blackboard gradebook item id
(`…GradableItem-_1524007_1`). After you sign in, the app reads your course
list and each course's gradebook items from Blackboard's REST API
(`/learn/api/public/v1/…`), using the sign-in window's cookies, and matches
the ids. The Blackboard window gets no access to the app's own commands.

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
  ics-parser.ts       Hand-written .ics parser (reads the gradebook id from UID)
  styles.css
index.html

src-tauri/            Rust backend
  src/lib.rs          Settings file, feed fetching, Blackboard sign-in window,
                      saved login and auto-fill, REST API calls, tray, start at login
  Cargo.toml
  tauri.conf.json     App config (name, window, bundle identifier)
  capabilities/       What the main window is allowed to do
  icons/              App icon in every size, plus the Mac menu-bar icon

.github/workflows/    Windows and Mac installers on GitHub Actions
PLAN.md               Roadmap and progress
README.es.md          This README in Spanish
```
