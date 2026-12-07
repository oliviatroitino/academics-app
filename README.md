# Academics

A desktop app that pulls your Blackboard (UCJC) assignments and course
information into one place: deadlines from your personal calendar feed,
course/professor info entered by hand for now.

Built with [Tauri](https://tauri.app) — a TypeScript/HTML/CSS frontend
(plain, no framework) talking to a small Rust backend.

## First-time setup on your Mac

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

3. **Node.js** (v18 or newer) — if you don't already have it, the easiest
   route is [nvm](https://github.com/nvm-sh/nvm) or just downloading it from
   [nodejs.org](https://nodejs.org).

Then, from this project folder:

```sh
npm install
npm run tauri dev
```

The first `cargo` build will take a few minutes while it compiles Tauri's
dependencies — that's normal, and only happens once (later builds are
incremental). A window should open once it's done.

## Getting your Blackboard calendar link

1. Log into Blackboard and open **Calendario**.
2. Click **Ajustes del calendario**.
3. Click the **···** menu in the top right, then **Compartir calendario**.
4. Copy the link it gives you.
5. Paste it into the "Calendar feed" box at the top of the app and hit Save,
   then **Sync now**.

That link is effectively a password — anyone who has it can read your
calendar. It's stored only in a local config file on your machine (via
Tauri's app-data directory), never sent anywhere except back to Blackboard
itself when the app fetches it.

## What's here and what isn't yet

Working now:
- Saving your calendar feed URL locally.
- Fetching and parsing it (hand-written `.ics` parser in
  `src/ics-parser.ts` — no external dependency for this).
- A dashboard of upcoming events, with overdue/due-today highlighted.
- A native notification when something's due today, on each sync.
- Manually adding courses with a professor name.

Not built yet, on purpose — these were the next planned steps when this
scaffold was handed off:
- **Course topics/professor auto-fill.** Confirmed feasible: each course's
  Blackboard "Contenido" page has a "Profesores del curso" section and a
  "Contenido del curso" list with per-topic descriptions. The plan is an
  embedded Blackboard login inside the app (you sign in once, same as a
  browser) that reads those pages — this needs a webview component added to
  the Rust side, which is a bigger chunk of work than what's here.
- **Automatic/background sync or scheduled reminders** — right now, sync is
  manual (the "Sync now" button); nothing runs on a timer yet.
- **Verifying the calendar feed's actual field layout.** The parser has
  never seen a real Blackboard feed (the URL is yours alone to hold) —
  matching assignments to course names (`guessedCourseName` in
  `src/ics-parser.ts`) is a best-effort guess based on common Blackboard
  conventions, worth checking against your real data and adjusting.

## Project layout

```
src/                  Frontend (TypeScript, no framework)
  main.ts             App logic: syncing, rendering, notifications
  ics-parser.ts        Hand-written .ics parser
  styles.css
index.html

src-tauri/            Rust backend
  src/lib.rs           Commands: load_config, save_config, fetch_text
  Cargo.toml
  tauri.conf.json      App config (window size, bundle identifier, etc.)
  capabilities/        What the frontend is allowed to do
```
