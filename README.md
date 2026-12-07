# Academics

A desktop app that puts your Blackboard (UCJC) deadlines and courses in one
place. Deadlines come from your personal Blackboard calendar feed; each one
is matched to its course through your Blackboard account.

Built with [Tauri](https://tauri.app): a TypeScript/HTML/CSS frontend
(plain, no framework) talking to a small Rust backend. Runs on macOS today;
Windows, Android and iOS are planned (see [PLAN.md](PLAN.md), Step 5).

## What it does

- **Sign in to Blackboard** in a window the app opens. The app opens only
  when signed in; **Sign out** is at the top right. Type your university
  username and password on the sign-in screen and tick **Remember** to have
  the app sign in by itself from then on: the login is kept in the macOS
  Keychain (never in the config file) and filled only into the UCJC login
  page. **Forget saved login** removes it.
- **Upcoming deadlines** from your calendar, with overdue (last 7 days) in red
  and due-today in orange. **Done** moves an item into a collapsed
  "Past deadlines" section, where **Undo** brings it back.
- **Courses** from Blackboard, matched to deadlines exactly. Only this
  academic year's courses are shown; the rest are under "Show past courses".
  The **⋯** menu on a course moves it between the two if the automatic split
  gets one wrong. Type a professor under each course; click a course to see
  only its deadlines.
- **Sync** at launch and every 30 minutes, plus **Sync now** next to "Upcoming".
- **Reminders**: one notification the day before a deadline and one on the
  day, never repeated. Items marked Done are skipped.
- **Menu bar / tray**: closing the window keeps the app running in the menu
  bar, so sync and reminders continue. Its menu has Open, Sync now,
  **Start at login** and Quit.

## Getting your Blackboard calendar link

1. Log into Blackboard and open **Calendario**.
2. Click **Ajustes del calendario**.
3. Click the **···** menu in the top right, then **Compartir calendario**.
4. Copy the link it gives you.
5. Paste it into the "Calendar link" box the app shows the first time, and
   press **Save**. To change it later, click **Calendar link** at the top right.

That link is effectively a password: anyone who has it can read your
calendar. It's stored only in a local config file on your machine (Tauri's
app-data directory, `~/Library/Application Support/com.olivia.academicsapp`
on macOS), and only ever sent to Blackboard itself.

## How course matching works

The calendar feed doesn't name the course of a deadline. Each event's `UID`
does contain its Blackboard gradebook item id
(`…GradableItem-_1524007_1`). After you sign in, the app reads your course
list and each course's gradebook items from Blackboard's REST API
(`/learn/api/public/v1/…`), using the sign-in window's cookies, and matches
the ids. The Blackboard window gets no access to the app's own commands.

A course counts as current when its Blackboard code starts with this
academic year (e.g. `2026-27_…`, September to August).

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

## Building and installing the app

```sh
npm run tauri build -- --bundles app
cp -R src-tauri/target/release/bundle/macos/Academics.app /Applications/
```

Replace the old copy in Applications when updating (quit it first). Turn on
**Start at login** from the installed app's menu bar icon, not from the dev
version: the dev version only works while `npm run tauri dev` is running.

## Windows builds

Windows installers are built by GitHub Actions
(`.github/workflows/windows-build.yml`), so no Windows PC is needed to make
them:

- **On a release:** pushing a tag like `v0.3.0` builds them and attaches
  them to a draft GitHub Release. Publish it from the repo's Releases page.
- **Any time:** the repo's **Actions** tab → **Windows build** → **Run
  workflow**. The installers appear as a download under that run.

Two installers are made: a setup `.exe` (recommended) and an `.msi`.
They're unsigned, so Windows SmartScreen shows a warning the first time:
click **More info → Run anyway**.

## Versions and branches

- `main` always builds and works. New work happens on `feature/…`, `fix/…`
  or `docs/…` branches and is merged through a pull request.
- Commit messages start with `feat:`, `fix:`, `docs:` or `chore:`.
- Versions follow `MAJOR.MINOR.PATCH` and are tagged `vX.Y.Z` on `main`.
  The version number lives in `package.json`, `src-tauri/Cargo.toml` and
  `src-tauri/tauri.conf.json`; keep all three in step.

## Project layout

```
src/                  Frontend (TypeScript, no framework)
  main.ts             Sign-in screen, syncing, dashboard, courses, reminders
  ics-parser.ts       Hand-written .ics parser (reads the gradebook id from UID)
  styles.css
index.html

src-tauri/            Rust backend
  src/lib.rs          Config file, feed fetching, Blackboard sign-in window and
                      REST API calls, menu bar / tray, start at login
  Cargo.toml
  tauri.conf.json     App config (name, window, bundle identifier)
  capabilities/       What the main window is allowed to do

PLAN.md               Roadmap and progress
```
