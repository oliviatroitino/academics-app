# Academics app — plan

Source: the "What's here and what isn't yet" section of `README.md`, plus
gaps found reading the code (December 2026). Tick boxes as you go.

## Step 0 — Run it once (about 10 minutes)

- [x] `npm run tauri dev` (first Rust build: about 3 to 5 minutes)
- [x] Paste your Blackboard calendar link, Save, then Sync now
- [x] Confirm events appear and a "due today" notification fires (if anything is due)

## Step 1 — Check the parser against your real feed (about 15 to 30 minutes)

`src/ics-parser.ts` has never seen a real Blackboard feed. Course names are
guessed from `"Item - COURSE"` in SUMMARY (`guessCourseName`).

- [x] Save one real feed to a local file **outside git** (the link is a password)
- [x] Look at 3 to 5 events: which field holds the course name? SUMMARY, DESCRIPTION, CATEGORIES?
- [x] Update `guessCourseName` to match what you see
- [x] Check `DTSTART` format: if it has `TZID=...`, confirm times show correctly
      (TZID is currently ignored and read as local time)
- [x] Delete the saved feed file when done

## Step 2 — Small fixes found in the code (about 1 hour total)

- [x] **Overdue items vanish.** `renderAssignments` (`src/main.ts`) hides
      everything before today, so a missed deadline from yesterday is not shown.
      Done: shows the last 7 days (`OVERDUE_DAYS` in `src/main.ts`).
- [x] **Events are lost on restart.** Synced events live only in memory. Either
      sync on startup, or cache the last sync in the config file.
- [x] **"Done" button on each deadline.** Done items are struck through, skip notifications,
      and are saved in `done_event_ids` in the config file.
- [x] **Done items move to a collapsed "Past deadlines" section** (with Undo).
- [x] **Courses don't link to events.** The feed has no course name (checked Dec 2026),
      only the gradebook item id in each UID. Done: "Match with Blackboard" signs in once
      in a second window, reads your courses and their gradebook items from Blackboard's
      REST API, and matches on that id. Professor shown on deadlines; click a course to filter.
- [x] **Sign-in is required to open the app** (sign-in screen, Sign out in the header).
      Courses are refreshed from Blackboard each time you enter.
- [x] **Past courses hidden by default.** Current = course code starts with this academic
      year (e.g. "2026-27_"); "Show past courses" lists the rest.
- [x] **Fix the current/past split by hand.** "⋯" menu on each course: Hide course moves
      it to past courses, Show course moves it to the main list. Choices that differ from
      the automatic split are saved in `hidden_course_ids` / `shown_course_ids`.

## Step 3 — Automatic sync and reminders (about half a day)

Sync runs on launch and every 30 minutes; "Sync now" still works.

- [x] Sync once on app launch
- [x] Sync on a timer while the app is open: every 30 minutes (`SYNC_EVERY_MINUTES`)
- [x] Avoid repeat notifications: sent reminders saved in `notified_keys`
- [x] Reminder the day before a deadline, as well as on the day
- [x] Keep running in the menu bar / system tray when the window is closed, with
      "Start at login" (tray menu). Sync and reminders run even when signed out of Blackboard.

## Step 4 — Auto-fill course topics and professors (about 1 day)

Done through Blackboard's REST API rather than reading the "Contenido" web
pages: students can read `/courses/{id}/users?role=Instructor` and
`/courses/{id}/contents` (checked Dec 2026).

- [x] Research: cookies are shared; Rust reads them with `cookies_for_url` (done for course matching)
- [x] Add a "Sign in to Blackboard" window on the Rust side (`blackboard_open_sign_in` in `lib.rs`)
- [x] Professors from the course's Instructor role; your own text in the box overrides them
- [x] Topics: items of the "Contenido…" folder if there is one, else the course's top-level items
- [x] Save into `config.courses`, and show a collapsible "Topics (N)" list in the Courses panel
- [x] Handle an expired login (ask to sign in again): goes back to the sign-in screen
- [x] Checked the topic lists and professors against the real courses (Dec 2026)

## Step 5 — Windows, Android and iOS

Tauri builds all of these from the same code. Windows is close; phones need
two pieces reworked.

### Windows (a few hours)

- [x] GitHub Actions builds the Windows installers (`.github/workflows/build.yml`):
      on version tags into a draft GitHub Release, or on demand as a download
- [ ] Install on a Windows PC (the `.exe` setup or the `.msi`)
- [ ] Test sign-in window, cookie reading, notifications and the system tray icon
- [ ] Test "Start at login" (uses the Windows registry instead of a Launch Agent)

### iPhone (done, Dec 2026)

- [x] **Sign-in:** the app reads Blackboard's login form and posts it itself,
      with a cookie jar (no second window). Saved login in the iPhone's Keychain.
- [x] **Deadlines straight from Blackboard** (`calendars/items`), on every device:
      no calendar link to set up; an old link is only a backup while signed out.
- [x] **Reminders** scheduled with the phone: 18:00 the evening before, 7:30 on
      the day; rescheduled after every sync, Done and edit. Works around two
      iOS bugs in the notification plugin 2.4.0 (cancelAll, local time).
- [x] **Phone layout:** safe areas, sticky top bar, stacked rows, dots in the month view.
- [x] **Downloads** into Files › Academics › course; links and pages open in
      the in-app browser, at the item itself.
- [x] Installed on a real iPhone with a free Apple account (7 days at a time).
      Debug build only for now: Xcode 16.3 hides the plugins' Swift start-up
      functions in release builds. Recheck when the plugins or Xcode update.

### Android (done, Dec 2026: v0.22.0)

- [x] Android project (`tauri android init`), tested on an emulator
- [x] Saved login and sync key: encrypted with the Android Keystore
- [x] Reminders: right time zone, exact alarms (asks once for "Alarms &
      reminders")
- [x] Downloads in Downloads/Academics, opened in the phone's apps and Files
- [x] Signed `.apk` in the GitHub release (no store account needed)
- [ ] Test on a real Android phone

## Your own assignments and exams (done, Dec 2026)

- [x] "+ Add" in Upcoming and "Quick add…" in the tray menu: title, Assignment or
      Exam, course or None (grey), date (dd/mm/yyyy, own small calendar), optional
      24-hour time, notes
- [x] Shown in list, week and month with Done, reminders and the course filter;
      exams labelled; ✎ to edit or delete (second click confirms)
- [x] Kept in the local settings file (`own_items`), never sent to Blackboard

## Mac download (done, Dec 2026)

- [x] The GitHub Actions build (`build.yml`, was `windows-build.yml`) also makes a
      universal Mac `.dmg`; both platforms go into one draft release per tag
- [x] Ad-hoc signed (`signingIdentity: "-"`), not notarised: first launch needs
      Privacy & Security → Open Anyway (steps in the README)
- [ ] Install the `.dmg` from a release and check the first-launch steps

## Calendar views (done, Dec 2026)

- [x] List / Week / Month switch in the Upcoming card, remembered
- [x] Month: Monday-first grid, up to 3 course-coloured chips per day, "+N more"
- [x] Week: 7 columns with time and title; a list of days on narrow windows
- [x] Click a day to list its deadlines (with Done) under the calendar; ‹ › and Today

## Updates feed (done, Dec 2026)

- [x] "Updates" card, like Blackboard's Activity tab: announcements and grades
      from the last 14 days; "Added" toggle (off by default) for new course content
- [x] Grades: remembered at each sync, new/changed ones listed (first sync silent)
- [x] Unread dots, "N new" badge, Mark all as read; course filter applies
- [x] Notifications for new announcements and grades
- [x] Click an Added file: saved to Downloads/Academics/<course> and opened;
      items without files open the course in a Blackboard window
- [x] Check grade-change detection when a professor next grades something
      (works, Dec 2026)

## Saved login (done, Dec 2026)

- [x] Username/password on the sign-in screen, saved in the macOS Keychain
      (Windows: Credential Manager) when "Remember" is ticked
- [x] Filled into the UCJC login page (only `ucjc.blackboard.com` / `ucjc.edu`, https)
      and submitted; automatic, hidden sign-in at launch and when the session ends
- [ ] Check it on Windows (Credential Manager) once a PC is available

## Visual pass (done, Dec 2026)

- [x] English / Spanish switch (`src/i18n.ts`), dates and tray menu included
- [x] Deadlines grouped: Overdue / Today / Tomorrow / Next 7 days / Later
- [x] A kept colour per course, on deadlines and course cards
- [x] Larger window, two columns on wide windows, spacing and dark mode
- [x] One-colour menu-bar icon (Mac) and a new app icon in every size

## Settings (in progress, Dec 2026)

A Settings page behind ⚙ in the top bar, one section at a time (tabs on phones).
Each section is its own branch and PR.

- [x] Fold the main cards by tapping their title; Courses starts folded (#25)
- [x] General: language, the Upcoming view the app opens in (synced)
- [x] University & Blackboard: editable university website, saved login with
      Change login / Forget, how often to check Blackboard (per device, with
      "when I open the app"), the calendar link backup
- [x] Mac builds signed with your Apple Development certificate
      (`npm run build:mac`), so "Always Allow" survives updates
- [x] Courses: one row per course with on/off, rename and colour
- [x] Reminders: day-before and on-the-day times, on/off, extra rule for exams
- [x] **Compact List rows:** a toggle (or tap a row) to show each deadline on
      one line: the title cut with "…" when too long, date and time on the
      right; the course line appears only when a row is expanded
- [x] Sync between devices: status, last synced, Sync now, turn off here
- [x] Dev section, unlocked by tapping the version in About 7 times: test
      reminder, scheduled reminders, sync log, clear "notified" marks
- [x] About (version, check for updates); later Appearance (light/dark) with
      the aesthetic update
- [x] **GitHub Mac build stays unsigned** (decided 9 Dec 2026): signing it
      with the Apple Development certificate would put your email and full
      name in every public `.dmg`. Cost: friends' Macs ask for Keychain access
      once after each update. Your own Mac builds stay signed
      (`npm run build:mac`). If ever wanted: a paid Developer ID ($99/year)
      shows the name but not the email, and allows notarising.
- [x] **Topic checklist per course:** tick off a course's topics as you study
      them, with the progress as a percentage next to the course name (synced).
- [x] **Download everything, per course** (Settings → Courses → Download all
      files): everything the course has so far, sorted by Blackboard folder;
      files already there are skipped; progress, Stop and Open folder.
- [x] **Move "Sign out" into Settings** (Blackboard → Session), out of the
      main page.
- [x] **One profile per account:** each person who signs in on a device has
      their own calendar link, own items, Done marks, courses, Updates and
      sync; the others' are kept apart and come back when they sign in again
      (Settings → Blackboard → Other accounts, with Forget). Device settings
      stay shared. Stored like before, not encrypted. Downloads go in a
      folder per person (Academics/<username>/<course>). Developer → Start
      this account fresh empties an account's data here and in its sync.
- [x] **Username fields don't auto-capitalize:** the sign-in screen's (and
      Change login's) username starts with a capital letter by itself. Add
      `autocapitalize="off" autocorrect="off" spellcheck="false"`.
- **Known limit: passkeys.** A university login that asks for a passkey
      ("Scan QR Code" / security key, a macOS/iOS sheet) can't work in the
      app's sign-in window: Apple only offers passkeys to browsers and to apps
      the website has linked (associated domains). Use the page's other
      sign-in options (password, Authenticator notification).
- [x] **Calendar link only:** for universities the app can't sign in to
      (passkey-only): "Can't sign in? Use only your calendar link" on the
      sign-in screen. Its own profile; deadlines, reminders, own items and
      Done marks only (no Updates, Courses, downloads or sync). Sign out
      puts it away.
- [x] **Course page:** each course opens on its own page: what's coming up,
      the topic checklist (moved off the main page) with a date per topic
      (covered in class, to review, planned…), and the professor's email, office hours,
      classroom and notes (synced).
- [x] **Files per topic (#63):** attach your own class notes to each topic. Too
      big for the encrypted sync: kept in the topic's folder on each device
      (inside the per-person downloads folder). Design (decided Dec 2026):
      the topic's own folder (with its Blackboard downloads), a paperclip
      icon to attach, the title opens the description and the topic's
      files (open; × deletes after asking).
- [x] **Mark new Blackboard files on a topic:** "2 new" by the topic and a
      dot on its download icon, a dot on the course in Courses, until you
      download them (the topic, the course, or the item from Updates).
- [x] **Notification for new files:** one per course per check, with the
      names; switch in Settings → Reminders.
- [x] **Sync topic files between devices:** files attached with the
      paperclip go to the sync server, encrypted with their own key (in the
      vault): up to 10 MB each, 100 MB per person (`sync_files`). Other
      devices list them and download one when tapped; deleting deletes
      everywhere. Topics also list Blackboard files not on this device yet.
- [ ] **Course grades on the course page:** see a course's grades (and
      what's still ungraded) in its own page (needs design).
- [ ] **Academics (top left) goes home:** clicking or tapping the app's
      name on any page (a course, Settings) brings you back to the home page.
- [ ] **New grade in Updates opens that grade:** tapping a "new grade"
      update opens Blackboard on that grade (not just the course).
- [ ] **Themes:** colour themes besides light and dark (Settings →
      General → Appearance) (needs design).
- [x] **Custom card order on the homepage:** Settings → General → Main
      page, ↑ ↓ per card. Phones: all three; computers: Upcoming stays on the
      left (the calendar needs the width), Updates and Courses swap on the
      right. Per device.
- [x] **Pick a saved account on the sign-in screen:** with more than one
      login saved on a device, choose one from a list (university + username)
      instead of retyping the website and login. Needs one Keychain entry per
      account (today there's a single saved login per device) and a list of
      accounts with their Blackboard site.
- [x] **Settings → Account:** your login (change password), its login
      page read-only with ✎, Sign out and Switch account (straight into
      another saved account). Check Blackboard and the calendar link moved
      to Sync; What syncs and Privacy to About.
- [x] **Deadline cards layout (all of them, for consistency):** the date,
      ✎ and Done fixed at the top beside the title (not centred on the
      card's height); notes and the course line use the card's full width
      below (#59). Phones: dd/mm on closed cards, the full date when
      opened; Feather pencil instead of the tiny ✎.
- [x] **Downloads per topic on the course page:** a download icon next to
      each topic's date downloads its files; the checkbox marks it done;
      clicking the topic's title opens/closes its description (#60). Also
      Show in Finder (the topic's own folder) and Download all on the
      Topics card.
- [x] **Test with a second person:** Switch account both ways, and
      saved accounts on the phone (adding one with "Use another account",
      picking each, signing out stays signed out). Done with a U-tad
      account (Dec 2026).
- [x] **App Store check:** done Dec 2026, see "Publishing" below.

## Publishing: App Store, TestFlight, Google Play

Checked Dec 2026 against Apple's guidelines of Oct 16, 2026. Today the app
ships as GitHub releases (Mac, Windows) and is installed on iPhones by hand.

**Blocker:** permission from Anthology (Blackboard's owner).
- [ ] Email UCJC's IT / e-learning team first (draft in EMAILS.md, local
      only): ask for their support, or a letter, for the Anthology request,
      and whether they'd enable it as an official integration.
- [ ] Email Anthology for permission (draft in EMAILS.md, local only): to use
      Blackboard's name to describe the app (Apple 5.2.1, Play's IP
      policy) and to access Blackboard with the student's own session
      (Apple 5.2.2: "specifically permitted ... Authorization must be
      provided upon request"). Or the official route: the REST API with an
      app key, which each university's admin registers.

**Needed (about a day in total):**
- [x] **Security audit of the whole project** (Dec 2026): fixed in v0.22.0
      (dependencies, safer file opening, database limits, page security
      policy, login auto-fill, pinned workflow, no Android backups).
- [ ] **Sync design follow-ups from the audit** (needs design).
- [ ] Paid Apple Developer Program account (99 USD/year): App Store and
      TestFlight need it. Google Play: one-time 25 USD.
- [x] Privacy policy in the app (About → Privacy policy, EN/ES) and in
      PRIVACY.md (Dec 2026).
- [x] Privacy policy contact and public copy: the repo is public now, so
      "the app's GitHub page" works as the contact and PRIVACY.md on
      GitHub is the web copy for the store listing (Dec 2026).
- [x] Delete your synced data: `sync_delete` on the server and Settings →
      Sync → Delete synced data (server copy + sync off here).
- [ ] Apple privacy labels and Google Play's Data safety form.
- [ ] Review demo: reviewers have no university login. A demo mode with
      sample courses and deadlines, or a test account from a university.
- [ ] Export compliance: `ITSAppUsesNonExemptEncryption` in Info.plist
      (sync uses standard encryption).
- [ ] Store listing: screenshots, description, icon, age rating, support
      address. No Blackboard logo; its name only as a description ("works
      with Blackboard Learn") if Anthology allows it.

**Paid app (eventually: cheap, one-time):**
- Order: ask Anthology while it's free, but say up front a small price is
  planned (Apple 5.2.2 names "monetizes access to" a third-party service).
  Expect a partner programme or commercial terms rather than a plain yes.
- [ ] EU trader status (Digital Services Act): the App Store and Google
      Play show the seller's name, address, phone and email publicly. Use
      a business address or PO box, not home.
- [ ] Ask a gestor: registering as autónoma, and declaring the store
      payouts. Store cut: 15% (Apple Small Business, Google's first 1M).
- [ ] Price options: one-time price, or free with an optional tip
      (in-app purchase).

**Support without the stores (needs no permission):**
- [ ] GitHub Sponsors on the repo, linked from the GitHub releases page.
- [x] Buy Me a Coffee (buymeacoffee.com/oliviatroitino) as the repo's
      Sponsor button (`.github/FUNDING.yml`). Replaces the Ko-fi idea.

**Already fine:** logins in the Keychain; no Sign in with Apple needed
(4.8 exempts existing education accounts); no in-app account deletion
needed (the app doesn't create accounts).

## Back burner

- [x] **Sync between devices** (done, Dec 2026). Done marks, own items,
      Show/Hide fixes, professor edits and Updates read marks, in one encrypted
      vault per person on Supabase (`supabase/schema.sql`). Key derived from the
      Blackboard password + user id (Argon2id), so no extra code or account.
      Chosen over a sync code and email codes; trade-off: a leaked database
      could be used to guess weak passwords offline. Language and view stay
      per device. Android: needs a place for the key (no keyring there).

- [x] **Sign-in for any university** (computers): the login page is learned
      from your first sign-in there (Settings → Blackboard → Login page, with
      Forget), two-step logins (email, then password) are filled, and new users
      type their Blackboard address (no UCJC default).
- [x] **Phones at universities with their own login page:** the login page
      opens in the app's window (with a Cancel bar), the saved login is filled
      on learned pages, and the app comes back once Blackboard answers as you.
