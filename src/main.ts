import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { downloadDir, join } from "@tauri-apps/api/path";
import { ask, open as openDialog } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
  Schedule,
  cancel,
  pending,
} from "@tauri-apps/plugin-notification";
import { parseIcs, type CalendarEvent } from "./ics-parser";
import {
  captureLocal,
  docToLocal,
  emptyDoc,
  mergeDocs,
  parseDoc,
  type Syncable,
  type SyncDoc,
} from "./device-sync";
import {
  applyStaticText,
  defaultLanguage,
  locale,
  setLanguage,
  t,
  type Language,
} from "./i18n";

// --- Types mirroring src-tauri/src/lib.rs -----------------------------

interface Topic {
  title: string;
  description: string;
  /** Its Blackboard content id (where its files are), if known. */
  id?: string;
  /** The Blackboard folder it's in ("Contenido del curso"), if any. */
  parent?: string;
}

interface TopicFile {
  /** Inside the topic's folder ("Slides/1.pdf"). */
  path: string;
  name: string;
}

/** One of your topic files on the sync server (see Settings.topic_files). */
interface SyncedTopicFile {
  course_id: string;
  topic_id: string | null;
  topic_title: string;
  /** Its name in the topic's folder. */
  name: string;
  size: number;
  /** Its own encryption key (hex): only ever inside the encrypted vault. */
  key: string;
  at: string;
}

function isSyncedTopicFile(value: unknown): value is SyncedTopicFile {
  const f = value as SyncedTopicFile;
  return (
    typeof f === "object" &&
    f !== null &&
    typeof f.course_id === "string" &&
    (f.topic_id === null || typeof f.topic_id === "string") &&
    typeof f.topic_title === "string" &&
    typeof f.name === "string" &&
    !f.name.includes("/") &&
    !f.name.includes("\\") &&
    typeof f.key === "string" &&
    /^[0-9a-f]{64}$/.test(f.key)
  );
}

/** Whether a synced file belongs to this topic. */
function inTopic(file: SyncedTopicFile, course: Course, topic: Topic): boolean {
  return file.course_id === course.id && (file.topic_id && topic.id ? file.topic_id === topic.id : file.topic_title === topic.title);
}

/** The topic a synced file belongs to, if this device has it. */
function topicOfFile(file: SyncedTopicFile): { course: Course; topic: Topic } | null {
  const course = config.courses.find((c) => c.id === file.course_id);
  const topic = course?.topics.find((t2) => inTopic(file, course, t2));
  return course && topic ? { course, topic } : null;
}

/** A topic's folders inside its course's download folder: as its last
 *  download found them, else its Blackboard folder and its title. */
function topicFolderPath(course: Course, topic: Topic): string[] {
  return topicFolders.get(downloadKey(course, topic)) ?? (topic.parent ? [topic.parent, topic.title] : [topic.title]);
}

interface Course {
  id: string;
  name: string;
  professor: string | null;
  topics: Topic[];
  /** Blackboard gradebook item ids in this course; events match on these. */
  gradebook_item_ids: string[];
  /** Blackboard course code, e.g. "2025-26_76019_116908_P1.JM1". */
  code: string | null;
  /** Blackboard availability: "Yes", "No", "Disabled" or "Term". */
  available: string | null;
  /** Professor names from Blackboard; `professor`, if set, overrides them. */
  instructors: string[];
  /** Index into COURSE_COLORS, given once and kept so colours never shuffle. */
  color: number | null;
  /** Your own short name for it (Settings → Courses), or null for Blackboard's. */
  nickname: string | null;
  /** Titles of the topics you've ticked off (synced). */
  topics_done: string[];
  /** What you add on the course's page (synced), or null if nothing yet. */
  info: CourseInfo | null;
  /** Topic title → the day it was covered in class ("YYYY-MM-DD"; synced),
   *  or null if none. */
  topic_dates: Record<string, string> | null;
}

function isTopicDates(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d))
  );
}

/** Your own notes about a course, on its page. */
interface CourseInfo {
  email: string;
  hours: string;
  room: string;
  notes: string;
}

function isCourseInfo(value: unknown): value is CourseInfo {
  const v = value as CourseInfo;
  return (
    typeof v === "object" &&
    v !== null &&
    ["email", "hours", "room", "notes"].every((k) => typeof (v as unknown as Record<string, unknown>)[k] === "string")
  );
}

/** As returned by the `blackboard_course_details` command. */
interface CourseDetails {
  instructors: string[];
  topics: Topic[];
}

/** One course as returned by the `blackboard_courses` command. */
interface BlackboardCourse {
  id: string;
  name: string;
  code: string | null;
  available: string | null;
  gradebook_item_ids: string[];
}

interface AppConfig {
  ics_url: string | null;
  blackboard_url: string | null;
  courses: Course[];
  done_event_ids: string[];
  hidden_course_ids: string[];
  shown_course_ids: string[];
  notified_keys: string[];
  /** "en" or "es"; null means follow the computer's language. */
  language: Language | null;
  updates: UpdatesState;
  upcoming_view: UpcomingView | null;
  own_items: OwnItem[];
  /** Sync between devices: last synced document and its server version. */
  sync: { doc: SyncDoc; version: number } | null;
  /** The Settings page's choices (see Settings). */
  settings: Settings;
  /** Whose data this is: "<Blackboard site>|<user id>" (see switchAccount). */
  account: string | null;
  /** That person's Blackboard username (their downloads folder's name). */
  account_name: string | null;
  /** Other accounts' data on this device, put away while someone else uses
   *  the app. */
  profiles: Record<string, Profile>;
  /** Logins saved on this device (passwords are in the Keychain). */
  saved_accounts: SavedAccount[];
}

interface SavedAccount {
  site: string;
  username: string;
}

/** One person's data. Everything else in AppConfig belongs to the device
 *  (language, appearance, download folder, the Blackboard address…). */
type Profile = Pick<
  AppConfig,
  | "ics_url"
  | "courses"
  | "done_event_ids"
  | "hidden_course_ids"
  | "shown_course_ids"
  | "notified_keys"
  | "updates"
  | "own_items"
  | "sync"
>;

const PROFILE_FIELDS = [
  "ics_url",
  "courses",
  "done_event_ids",
  "hidden_course_ids",
  "shown_course_ids",
  "notified_keys",
  "updates",
  "own_items",
  "sync",
] as const satisfies readonly (keyof Profile)[];

function emptyProfile(): Profile {
  return {
    ics_url: null,
    courses: [],
    done_event_ids: [],
    hidden_course_ids: [],
    shown_course_ids: [],
    notified_keys: [],
    updates: emptyUpdatesState(),
    own_items: [],
    sync: null,
  };
}

/** How often to check Blackboard for new deadlines and news. */
type CheckEvery = "open" | "15" | "30" | "60" | "manual";

/** When to remind you of deadlines. Times are "HH:MM"; null turns one off. Synced. */
interface ReminderSettings {
  /** "Due tomorrow", the day before: at a time, or "same": exactly 24 hours
   *  before each deadline (18:00 for all-day ones). */
  day_before: string | "same" | null;
  /** "Due today", the morning of. */
  same_day: string | null;
  /** Exams only: an extra reminder this many days before (at the day-before time). */
  exam_days: number | null;
}

function defaultReminders(): ReminderSettings {
  return { day_before: "18:00", same_day: "07:30", exam_days: null };
}

/** A synced or saved value that really is a ReminderSettings. */
function isReminderSettings(value: unknown): value is ReminderSettings {
  const time = (v: unknown) => v === null || (typeof v === "string" && /^\d{2}:\d{2}$/.test(v));
  const r = value as ReminderSettings;
  return (
    typeof value === "object" && value !== null && (time(r.day_before) || r.day_before === "same") &&
    time(r.same_day) &&
    (r.exam_days === null || (typeof r.exam_days === "number" && r.exam_days > 0))
  );
}

interface Settings {
  /** The Upcoming view the app opens in; "last": the one you used last. Synced. */
  default_view: UpcomingView | "last";
  reminders: ReminderSettings;
  /** Null: this device's default (phones: on opening; computers: 30 min). Per device. */
  check_every: CheckEvery | null;
  /** Sync between devices on this device. Per device. */
  sync_enabled: boolean;
  /** Computers: where downloads go; null: Downloads/Academics. Per device. */
  download_folder: string | null;
  /** Light or dark, or as the system is. Per device. */
  appearance: Appearance;
  /** Colours and fonts (Original, Burgundy…). Per device. */
  look: Look;
  /** Computers: the university's login page(s), learned from a sign-in on
   *  this Blackboard site; the saved login is only filled there (and on
   *  Blackboard itself). Per device. */
  login_pages: { site: string; hosts: string[] } | null;
  /** The main page's cards, first to last. Per device. */
  card_order: CardName[];
  /** You signed out here: no signing in by itself until you sign in again. */
  signed_out: boolean;
  /** Notify about new files on Blackboard (one per course, per check). Per device. */
  notify_files: boolean;
  /** Android: asked once to allow "Alarms & reminders" (exact reminder times). Per device. */
  exact_alarms_asked: boolean;
  /** Your topic files on the sync server: file id → where it belongs and its
   *  key, or null once deleted (so deleting reaches every device). Synced. */
  topic_files: Record<string, SyncedTopicFile | null>;
}

type Appearance = "system" | "light" | "dark";

type Look = "original" | "burgundy";
const LOOKS: Look[] = ["original", "burgundy"];

type CardName = "upcoming" | "updates" | "courses";
const CARD_NAMES: CardName[] = ["upcoming", "updates", "courses"];

/** A saved order, fixed up: each card once, any missing one at the end. */
function cardOrder(): CardName[] {
  const saved = Array.isArray(config.settings.card_order) ? config.settings.card_order : [];
  const order = saved.filter((c, i): c is CardName => CARD_NAMES.includes(c) && saved.indexOf(c) === i);
  for (const c of CARD_NAMES) if (!order.includes(c)) order.push(c);
  return order;
}

/** The order shown: phones, all three; computers, Upcoming always first (the
 *  wide left column, which the month calendar needs), then the other two. */
function shownCardOrder(): CardName[] {
  const order = cardOrder();
  return isPhone ? order : ["upcoming", ...order.filter((c) => c !== "upcoming")];
}

/** Puts the cards in your order: on computers Upcoming on the left and the
 *  others stacked on the right; on phones, top to bottom. */
function applyCardOrder(): void {
  const columns = document.querySelector<HTMLDivElement>(".columns")!;
  const column = columns.querySelector<HTMLDivElement>(".column")!;
  const card = (name: CardName) => document.querySelector<HTMLElement>(`[data-card="${name}"]`)!;
  const [first, ...rest] = shownCardOrder();
  columns.insertBefore(card(first), column);
  for (const name of rest) column.appendChild(card(name));
}

const cardOrderList = document.querySelector<HTMLOListElement>("#card-order")!;

function renderCardOrder(): void {
  cardOrderList.innerHTML = "";
  document.querySelector('[data-i18n="cardOrderHint"]')!.textContent = isPhone
    ? t().cardOrderHint
    : t().cardOrderHintComputer;
  // Computers: only the cards on the right can be moved.
  const order = shownCardOrder().filter((c) => isPhone || c !== "upcoming");
  const label: Record<CardName, string> = {
    upcoming: t().upcoming,
    updates: t().updates,
    courses: t().courses,
  };
  order.forEach((name, i) => {
    const item = document.createElement("li");
    const text = document.createElement("span");
    text.textContent = label[name];
    const move = (to: number, arrow: string, title: string) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "card-order-move";
      button.textContent = arrow;
      button.title = title;
      button.setAttribute("aria-label", `${title}: ${label[name]}`);
      button.disabled = to < 0 || to >= order.length;
      button.addEventListener("click", async () => {
        const next = [...order];
        [next[i], next[to]] = [next[to], next[i]];
        config.settings.card_order = isPhone ? next : ["upcoming", ...next];
        await saveConfig();
        applyCardOrder();
        renderCardOrder();
        cardOrderList.querySelectorAll<HTMLButtonElement>("button")[to * 2 + (arrow === "↑" ? 0 : 1)]?.focus();
      });
      return button;
    };
    item.append(text, move(i - 1, "↑", t().cardOrderUp), move(i + 1, "↓", t().cardOrderDown));
    cardOrderList.appendChild(item);
  });
}

// Settings → General → Appearance. Also kept in localStorage, so the right
// colours show from the first frame, before the settings file is read.
const APPEARANCE_KEY = "appearance";

function applyAppearance(appearance: Appearance): void {
  if (appearance === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = appearance;
  localStorage.setItem(APPEARANCE_KEY, appearance);
  // The window's title bar (computers); phones follow the page.
  void getCurrentWindow()
    .setTheme(appearance === "system" ? null : appearance)
    .catch(() => {});
}

{
  const early = localStorage.getItem(APPEARANCE_KEY);
  if (early === "light" || early === "dark") document.documentElement.dataset.theme = early;
}

// Settings → General → Theme. Also kept in localStorage, like Appearance.
const LOOK_KEY = "look";

function applyLook(look: Look): void {
  if (look === "original") delete document.documentElement.dataset.look;
  else document.documentElement.dataset.look = look;
  localStorage.setItem(LOOK_KEY, look);
}

{
  const early = localStorage.getItem(LOOK_KEY) as Look | null;
  if (early && early !== "original" && LOOKS.includes(early)) document.documentElement.dataset.look = early;
}

const lookInputs = document.querySelectorAll<HTMLInputElement>('input[name="look"]');
for (const input of lookInputs) {
  input.addEventListener("change", async () => {
    if (!input.checked) return;
    config.settings.look = input.value as Look;
    applyLook(config.settings.look);
    await saveConfig();
  });
}

const appearanceInputs = document.querySelectorAll<HTMLInputElement>('input[name="appearance"]');
for (const input of appearanceInputs) {
  input.addEventListener("change", async () => {
    if (!input.checked) return;
    config.settings.appearance = input.value as Appearance;
    applyAppearance(config.settings.appearance);
    await saveConfig();
  });
}

function defaultSettings(): Settings {
  return {
    default_view: "last",
    check_every: null,
    sync_enabled: true,
    download_folder: null,
    appearance: "system",
    look: "original",
    login_pages: null,
    reminders: defaultReminders(),
    card_order: [...CARD_NAMES],
    signed_out: false,
    notify_files: true,
    exact_alarms_asked: false,
    topic_files: {},
  };
}

/** An assignment or exam you added yourself. */
interface OwnItem {
  id: string;
  title: string;
  kind: "assignment" | "exam";
  /** Course id, or null for none (shown grey). */
  course_id: string | null;
  /** "YYYY-MM-DD" */
  date: string;
  /** "HH:MM", or null for all day. */
  time: string | null;
  notes: string;
}

type UpcomingView = "list" | "week" | "month";

// What `blackboard_updates` returns, per course. A part is null when
// Blackboard refused it.
interface Announcement {
  id: string;
  title: string;
  text: string;
  created: string | null;
}

interface Grade {
  column_id: string;
  column: string;
  display: string;
}

interface NewContent {
  id: string;
  title: string;
  created: string | null;
  /** Last change; a folder's changes when it's made visible. */
  modified: string | null;
  parent_id: string | null;
  folder: boolean;
}

interface CourseUpdates {
  course_id: string;
  announcements: Announcement[] | null;
  grades: Grade[] | null;
  contents: NewContent[] | null;
}

/** A grade the app noticed appearing or changing, dated when it noticed. */
interface GradeChange {
  id: string;
  course_id: string;
  column: string;
  old: string | null;
  new: string;
  at: string;
}

/** Saved state of the Updates section (stored as config.updates). */
interface UpdatesState {
  /** When Updates first synced; older announcements are never notified. */
  since: string | null;
  /** Last grade seen per "<course id>|<column id>". */
  grades: Record<string, string>;
  /** Courses whose grades were recorded at least once: the first time is silent. */
  grade_courses: string[];
  grade_changes: GradeChange[];
  /** Announcements already notified. */
  notified_ids: string[];
  /** Everything up to this time counts as read ("Mark all as read"). */
  read_before: string | null;
  /** Items opened since then. */
  read_ids: string[];
  /** The "Added" toggle: also show new course content. */
  show_added: boolean;
  /** "<course id>|<content id>" → when it counts as added (see recordContents). */
  content_seen: Record<string, string>;
  /** Courses whose content was recorded at least once. */
  content_courses: string[];
  /** When a course ("<course id>") or a topic ("<course id>|<topic title>")
   *  was last downloaded in full on this device: what's added after is new.
   *  Single items downloaded (from Updates): "<course id>#<content id>". */
  downloaded: Record<string, string>;
  /** Content added before this (when new-file marks started) never counts as new. */
  files_since: string | null;
}

function emptyUpdatesState(): UpdatesState {
  return {
    since: null,
    grades: {},
    grade_courses: [],
    grade_changes: [],
    notified_ids: [],
    read_before: null,
    read_ids: [],
    show_added: false,
    content_seen: {},
    content_courses: [],
    downloaded: {},
    files_since: null,
  };
}

/** One row of the Updates list. */
interface FeedItem {
  id: string;
  /** For "added" items: the Blackboard content to open (if it has no files). */
  contentId: string | null;
  /** For "added" items: where its files are (an Ultra page's files are on
   *  its hidden body blocks, not on the page). */
  fileIds: string[];
  /** For "added" items: the Blackboard folders it's in, outermost first, to
   *  save its files in matching subfolders. */
  folders: string[];
  kind: "announcement" | "newGrade" | "gradeChanged" | "added";
  course: Course | undefined;
  title: string;
  text: string | null;
  date: Date;
}

// --- State ---------------------------------------------------------------

let config: AppConfig = {
  ics_url: null,
  blackboard_url: null,
  courses: [],
  done_event_ids: [],
  hidden_course_ids: [],
  shown_course_ids: [],
  notified_keys: [],
  language: null,
  updates: emptyUpdatesState(),
  upcoming_view: null,
  settings: defaultSettings(),
  own_items: [],
  sync: null,
  account: null,
  account_name: null,
  profiles: {},
  saved_accounts: [],
};
/** Deadlines from the Blackboard calendar feed. */
let feedEvents: CalendarEvent[] = [];
/** Everything shown: the feed plus your own items (see rebuildEvents). */
/** Every deadline and own item; `events` leaves out courses you turned off. */
let allEvents: CalendarEvent[] = [];
let events: CalendarEvent[] = [];
/** Course id the dashboard is filtered to, or null for all courses. */
let selectedCourseId: string | null = null;
/** Whether the "Past deadlines" section is expanded (kept across re-renders). */
let pastOpen = false;

/** How many days back missed (not done) deadlines stay in the main list. */
const OVERDUE_DAYS = 7;
/** True while a Blackboard course match is running. */
let matching = false;
/** Whether past courses are listed under the current ones. */
let showPastCourses = false;
/** Courses whose professors/topics were fetched since the app started. */
const detailsLoaded = new Set<string>();
/** Courses whose Topics list is expanded (kept across re-renders). */


/** Kept only for setups from before the address had to be typed in. */
const UCJC_BLACKBOARD_URL = "https://ucjc.blackboard.com";
/** How often the calendar is synced while the app is open and signed in. */
let autoSyncTimer: number | null = null;
/** True while a calendar sync is running, so the timer never overlaps one. */
let syncing = false;
/** When the last successful sync finished, for the "Synced 14:02" line. */
let lastSynced: Date | null = null;

/** Updates are shown for this many days back. */
const UPDATES_DAYS = 14;
/** Rows shown before "Show more". */
const UPDATES_SHOWN = 10;
/** Announcements and grades older than this are never notified. */
const NOTIFY_WITHIN_DAYS = 2;
/** Latest answer from Blackboard, kept in memory (fetched at every sync). */
let fetchedUpdates: CourseUpdates[] = [];
let updatesLoaded = false;
let updatesError: string | null = null;
/** True while updates are being fetched. */
let updating = false;
let updatesExpanded = false;
/** Announcements whose text is open (kept across re-renders). */
const openAnnouncements = new Set<string>();
/** First day of the month or week (Monday) the calendar views show. */
let calendarAnchor: Date | null = null;
/** Day clicked in the week/month view; its deadlines are listed below. */
let selectedDay: Date | null = null;

/** Download progress or result per "Added" row. */
const downloadStatus = new Map<string, string>();

// --- Elements --------------------------------------------------------------

const icsForm = document.querySelector<HTMLFormElement>("#ics-form")!;
const icsUrlInput = document.querySelector<HTMLInputElement>("#ics-url-input")!;
const syncButton = document.querySelector<HTMLButtonElement>("#sync-button")!;
const syncStatus = document.querySelector<HTMLSpanElement>("#sync-status")!;
const settingsStatus = document.querySelector<HTMLParagraphElement>("#settings-status")!;
const settingsButton = document.querySelector<HTMLButtonElement>("#settings-button")!;
const settingsPage = document.querySelector<HTMLElement>("#settings-page")!;
const settingsClose = document.querySelector<HTMLButtonElement>("#settings-close")!;
const defaultViewSelect = document.querySelector<HTMLSelectElement>("#default-view-select")!;
const checkEverySelect = document.querySelector<HTMLSelectElement>("#check-every-select")!;
const settingsLoginText = document.querySelector<HTMLSpanElement>("#settings-login-text")!;
const settingsForgetLogin = document.querySelector<HTMLButtonElement>("#settings-forget-login")!;
const settingsChangeLogin = document.querySelector<HTMLButtonElement>("#settings-change-login")!;
const changeLoginForm = document.querySelector<HTMLFormElement>("#change-login-form")!;
const changeLoginUsername = document.querySelector<HTMLInputElement>("#change-login-username")!;
const changeLoginPassword = document.querySelector<HTMLInputElement>("#change-login-password")!;
const changeLoginCancel = document.querySelector<HTMLButtonElement>("#change-login-cancel")!;
const loginStatus = document.querySelector<HTMLParagraphElement>("#login-status")!;
const settingsCoursesList = document.querySelector<HTMLDivElement>("#settings-courses-list")!;
const remindDayBeforeOn = document.querySelector<HTMLInputElement>("#remind-day-before-on")!;
const remindModeAt = document.querySelector<HTMLInputElement>("#remind-mode-at")!;
const remindMode24h = document.querySelector<HTMLInputElement>("#remind-mode-24h")!;
const remindAtChoice = document.querySelector<HTMLLabelElement>("#remind-at-choice")!;
const remind24hChoice = document.querySelector<HTMLLabelElement>("#remind-24h-choice")!;
const remindDayBeforeTime = document.querySelector<HTMLInputElement>("#remind-day-before-time")!;
const remindSameDayOn = document.querySelector<HTMLInputElement>("#remind-same-day-on")!;
const remindSameDayTime = document.querySelector<HTMLInputElement>("#remind-same-day-time")!;
const remindExamDays = document.querySelector<HTMLSelectElement>("#remind-exam-days")!;
const reminderStatus = document.querySelector<HTMLParagraphElement>("#reminder-status")!;
const syncEnabledInput = document.querySelector<HTMLInputElement>("#sync-enabled")!;
const syncSettingsStatus = document.querySelector<HTMLParagraphElement>("#sync-settings-status")!;
const syncSettingsDetail = document.querySelector<HTMLParagraphElement>("#sync-settings-detail")!;
const syncNowButton = document.querySelector<HTMLButtonElement>("#sync-now-button")!;
const devTab = document.querySelector<HTMLButtonElement>("#dev-tab")!;
const aboutVersion = document.querySelector<HTMLButtonElement>("#about-version")!;
const devUnlockStatus = document.querySelector<HTMLParagraphElement>("#dev-unlock-status")!;
const devReminders = document.querySelector<HTMLUListElement>("#dev-reminders")!;
const devSyncLog = document.querySelector<HTMLUListElement>("#dev-sync-log")!;
const devStatus = document.querySelector<HTMLParagraphElement>("#dev-status")!;
const hiddenDeadlinesHint = document.querySelector<HTMLButtonElement>("#hidden-deadlines-hint")!;
const assignmentsList = document.querySelector<HTMLDivElement>("#assignments-list")!;
const signInGate = document.querySelector<HTMLElement>("#sign-in-gate")!;
const appContent = document.querySelector<HTMLDivElement>("#app-content")!;
const blackboardUrlInput = document.querySelector<HTMLInputElement>("#blackboard-url-input")!;
const signInButton = document.querySelector<HTMLButtonElement>("#sign-in-button")!;
const signInStatus = document.querySelector<HTMLParagraphElement>("#sign-in-status")!;
const phoneWebSignInRow = document.querySelector<HTMLDivElement>("#phone-web-sign-in-row")!;
/** The login typed for the last phone sign-in, for "Sign in on your
 *  university's page" (not kept anywhere else). */
let phoneLastLogin: { username: string; password: string } | null = null;
document.querySelector("#phone-web-sign-in")!.addEventListener("click", async () => {
  phoneWebSignInRow.hidden = true;
  signInStatus.textContent = t().signingIn;
  const login = phoneLastLogin;
  phoneLastLogin = null;
  await phoneWebSignIn(blackboardBase(), login, false);
});
const signOutButton = document.querySelector<HTMLButtonElement>("#sign-out-button")!;
const signOutStatus = document.querySelector<HTMLParagraphElement>("#sign-out-status")!;
const otherAccountsSetting = document.querySelector<HTMLDivElement>("#other-accounts-setting")!;
const otherAccountsText = document.querySelector<HTMLSpanElement>("#other-accounts-text")!;

function renderOtherAccounts(): void {
  const n = otherAccountsCount();
  otherAccountsSetting.hidden = n === 0;
  otherAccountsText.textContent = t().otherAccounts(n);
}

document.querySelector("#other-accounts-forget")!.addEventListener("click", async () => {
  config.profiles = {};
  await saveConfig();
  renderOtherAccounts();
});
const languageSelect = document.querySelector<HTMLSelectElement>("#language-select")!;
const loginFields = document.querySelector<HTMLDivElement>("#login-fields")!;
const loginUsername = document.querySelector<HTMLInputElement>("#login-username")!;
const loginPassword = document.querySelector<HTMLInputElement>("#login-password")!;
const loginRemember = document.querySelector<HTMLInputElement>("#login-remember")!;
const savedLogin = document.querySelector<HTMLParagraphElement>("#saved-login")!;
const savedLoginText = document.querySelector<HTMLSpanElement>("#saved-login-text")!;
const forgetLoginButton = document.querySelector<HTMLButtonElement>("#forget-login-button")!;
const savedAccountsBox = document.querySelector<HTMLDivElement>("#saved-accounts")!;
const savedAccountsList = document.querySelector<HTMLDivElement>("#saved-accounts-list")!;
const signInTypeHint = document.querySelector<HTMLParagraphElement>("#sign-in-type-hint")!;
const siteRow = document.querySelector<HTMLDivElement>("#site-row")!;
const savedAccountsBack = document.querySelector<HTMLButtonElement>("#saved-accounts-back")!;
const shortSite = document.querySelector<HTMLLabelElement>("#short-site")!;
const shortSiteInput = document.querySelector<HTMLInputElement>("#short-site-input")!;
const siteModeToggle = document.querySelector<HTMLButtonElement>("#site-mode-toggle")!;
/** The full address box instead of the short name (universities with their
 *  own address, like learn.bu.edu). */
let fullSiteAddress = false;
const SHORT_SITE = /^https:\/\/([a-z0-9-]+)\.blackboard\.com\/?$/i;

/** Shows the short-name box or the full address box for the address now in
 *  the (full) website box. */
function syncSiteFields(): void {
  const url = blackboardUrlInput.value.trim();
  const short = SHORT_SITE.exec(url);
  if (short) {
    fullSiteAddress = false;
    shortSiteInput.value = short[1].toLowerCase();
  } else if (url === "") {
    shortSiteInput.value = "";
  } else {
    fullSiteAddress = true;
  }
  renderSiteMode();
}

function renderSiteMode(): void {
  shortSite.hidden = fullSiteAddress;
  blackboardUrlInput.hidden = !fullSiteAddress;
  siteModeToggle.textContent = fullSiteAddress ? t().useShortSite : t().useFullSite;
}

shortSiteInput.addEventListener("input", () => {
  const name = shortSiteInput.value.trim().toLowerCase().replace(/\.blackboard\.com.*$/, "");
  blackboardUrlInput.value = name ? `https://${name}.blackboard.com` : "";
});
shortSiteInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") void signIn();
});
siteModeToggle.addEventListener("click", () => {
  fullSiteAddress = !fullSiteAddress;
  if (!fullSiteAddress) syncSiteFields();
  renderSiteMode();
  (fullSiteAddress ? blackboardUrlInput : shortSiteInput).focus();
});
savedAccountsBack.addEventListener("click", () => {
  typingNewLogin = false;
  blackboardUrlInput.value = blackboardBase();
  loginUsername.value = "";
  loginPassword.value = "";
  signInStatus.textContent = "";
  void refreshSavedLogin();
});
/** "Use another account": type a new login while others stay saved. */
let typingNewLogin = false;

/** The university's short name from its Blackboard site: "ucjc" for
 *  https://ucjc.blackboard.com. */
function siteHost(site: string): string {
  try {
    const labels = new URL(site).host.split(".").filter((l) => l !== "www");
    return labels[0] ?? site;
  } catch {
    return site;
  }
}

/** Whether the app may sign in by itself: only with exactly one saved login.
 *  With several, you pick one on the sign-in screen each time. */
function canSignInAutomatically(): boolean {
  return savedUsername !== null && config.saved_accounts.length < 2 && !config.settings.signed_out;
}

/** Adds (or keeps) a saved account in the list. */
async function rememberAccount(site: string, username: string): Promise<void> {
  if (!site || !username) return;
  if (config.saved_accounts.some((a) => a.site === site && a.username === username)) return;
  config.saved_accounts.push({ site, username });
  await saveConfig();
}

/** The sign-in screen's list of saved logins (shown with 2 or more). */
function renderSavedAccounts(): void {
  const accounts = config.saved_accounts;
  savedAccountsList.innerHTML = "";
  const site = (() => {
    try {
      return new URL(blackboardUrlInput.value.trim()).origin;
    } catch {
      return blackboardBase();
    }
  })();
  for (const account of accounts) {
    const choice = document.createElement("label");
    choice.className = "reminder-choice saved-account";
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "saved-account";
    radio.checked = account.site === site && account.username === savedUsername;
    radio.addEventListener("change", async () => {
      try {
        await invoke("use_saved_account", { site: account.site, username: account.username });
      } catch {
        // Its password is gone from the Keychain: drop it from the list.
        config.saved_accounts = config.saved_accounts.filter((a) => a !== account);
        await saveConfig();
        signInStatus.textContent = t().savedAccountGone;
        await refreshSavedLogin();
        return;
      }
      // The website goes with the login, so they never mismatch.
      blackboardUrlInput.value = account.site;
      config.blackboard_url = account.site;
      await saveConfig();
      signInStatus.textContent = "";
      await refreshSavedLogin();
    });
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = account.username;
    name.title = account.username;
    const host = document.createElement("span");
    host.className = "site";
    host.textContent = siteHost(account.site);
    const forget = document.createElement("button");
    forget.type = "button";
    forget.className = "link-button";
    forget.textContent = t().forgetAccount;
    forget.addEventListener("click", async (e) => {
      e.preventDefault();
      await invoke("forget_saved_account", { site: account.site, username: account.username }).catch(() => {});
      // The login in use too, if it's this one (same site and username).
      if (account.username === savedUsername && account.site === blackboardBase()) {
        await invoke("forget_login").catch(() => {});
      }
      config.saved_accounts = config.saved_accounts.filter((a) => a !== account);
      await saveConfig();
      await refreshSavedLogin();
    });
    choice.append(radio, name, host, forget);
    savedAccountsList.appendChild(choice);
  }
}

document.querySelector("#another-account-button")!.addEventListener("click", () => {
  typingNewLogin = true;
  // A new account may be at another university: start from an empty name.
  blackboardUrlInput.value = "";
  fullSiteAddress = false;
  loginUsername.value = "";
  loginPassword.value = "";
  void refreshSavedLogin().then(() => shortSiteInput.focus());
});

/** Username of the login saved in the Keychain, or null if none is saved. */
let savedUsername: string | null = null;
const matchStatus = document.querySelector<HTMLParagraphElement>("#match-status")!;
const coursesList = document.querySelector<HTMLDivElement>("#courses-list")!;
const coursesCount = document.querySelector<HTMLSpanElement>("#courses-count")!;
const updatesList = document.querySelector<HTMLDivElement>("#updates-list")!;
const updatesNew = document.querySelector<HTMLSpanElement>("#updates-new")!;
const showAddedInput = document.querySelector<HTMLInputElement>("#show-added")!;
const markReadButton = document.querySelector<HTMLButtonElement>("#mark-read-button")!;
const viewButtons = document.querySelectorAll<HTMLButtonElement>(".view-switch button");
const addItemButton = document.querySelector<HTMLButtonElement>("#add-item-button")!;
const itemDialog = document.querySelector<HTMLDialogElement>("#item-dialog")!;
const itemForm = document.querySelector<HTMLFormElement>("#item-form")!;
const itemDialogTitle = document.querySelector<HTMLHeadingElement>("#item-dialog-title")!;
const itemTitle = document.querySelector<HTMLInputElement>("#item-title")!;
const itemType = document.querySelector<HTMLSelectElement>("#item-type")!;
const itemCourse = document.querySelector<HTMLSelectElement>("#item-course")!;
const itemDate = document.querySelector<HTMLInputElement>("#item-date")!;
const itemTime = document.querySelector<HTMLInputElement>("#item-time")!;
const itemDatePicker = document.querySelector<HTMLButtonElement>("#item-date-picker")!;
const itemDatePopup = document.querySelector<HTMLDivElement>("#item-date-popup")!;
/** First day of the month shown in the date pop-up. */
let pickerMonth = new Date();
const itemNotes = document.querySelector<HTMLTextAreaElement>("#item-notes")!;
const itemDelete = document.querySelector<HTMLButtonElement>("#item-delete")!;
const itemCancel = document.querySelector<HTMLButtonElement>("#item-cancel")!;
/** Own item being edited in the dialog, or null when adding a new one. */
let editingItem: OwnItem | null = null;

// --- Persistence -----------------------------------------------------------

async function loadConfig(): Promise<void> {
  config = await invoke<AppConfig>("load_config");
  config.own_items ??= [];
  for (const course of config.courses) {
    course.nickname ??= null;
    course.topics_done ??= [];
    course.info ??= null;
    course.topic_dates ??= null;
  }
  rebuildEvents();
  // Settings saved before Updates existed have no (or a partial) state.
  config.updates = { ...emptyUpdatesState(), ...(config.updates ?? {}) };
  config.settings = { ...defaultSettings(), ...(config.settings ?? {}) };
  config.account ??= null;
  config.account_name ??= null;
  if (!Array.isArray(config.saved_accounts)) config.saved_accounts = [];
  if (!config.profiles || typeof config.profiles !== "object") config.profiles = {};
  if (!["system", "light", "dark"].includes(config.settings.appearance)) config.settings.appearance = "system";
  applyAppearance(config.settings.appearance);
  if (!LOOKS.includes(config.settings.look)) config.settings.look = "original";
  applyLook(config.settings.look);
  // Set up before the address had to be typed in: that was UCJC's.
  if (!config.blackboard_url && !config.ics_url && config.courses.length > 0) {
    config.blackboard_url = UCJC_BLACKBOARD_URL;
  }
  if (!isReminderSettings(config.settings.reminders)) config.settings.reminders = defaultReminders();
  showAddedInput.checked = config.updates.show_added;
  icsUrlInput.value = config.ics_url ?? "";
  if (assignCourseColors()) await saveConfig();
  blackboardUrlInput.value = blackboardBase();
}

async function saveConfig(): Promise<void> {
  await invoke("save_config", { config });
  // Only a change to what syncs needs to reach your other devices.
  if (!applyingSync && hasUnsyncedChanges()) scheduleDeviceSync("change");
}

// --- Sync between devices ------------------------------------------------------
//
// See device-sync.ts (what syncs, merging) and src-tauri/src/sync.rs (key,
// encryption, server). Runs after every change (1.5 s later), when the window
// gets focus, and every 30 s while the app is open.

const DEVICE_SYNC_EVERY_SECONDS = 30;
let deviceSyncReady = false;
let deviceSyncRunning = false;
let deviceSyncAgain = false;
let deviceSyncTimer: number | null = null;
/** True while the app saves what it just received, so that save isn't synced back. */
let applyingSync = false;
/** A password typed for this sign-in only (not saved), used once to make the sync key. */
let pendingSyncPassword: string | null = null;
const deviceSyncStatus = document.querySelector<HTMLButtonElement>("#device-sync-status")!;
const deviceSyncDetail = document.querySelector<HTMLElement>("#device-sync-detail")!;

// Tap or click "Synced" / "Sync off" for the details (phones have no hover).
function toggleSyncDetail(open: boolean): void {
  deviceSyncDetail.hidden = !open;
  deviceSyncStatus.setAttribute("aria-expanded", String(open));
}
deviceSyncStatus.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleSyncDetail(deviceSyncDetail.hidden);
});
document.addEventListener("click", (e) => {
  if (!deviceSyncDetail.hidden && e.target !== deviceSyncDetail) toggleSyncDetail(false);
});

interface SyncPulled {
  data: string;
  version: number;
  /** The data is from an old vault: saving it moves it to the current one. */
  rekey: boolean;
  /** An old vault's data next to the current one: merge it in, then drop it. */
  extra: string | null;
}

/** The latest sync status, also shown in Settings → Sync. */
let deviceSyncNote: { text: string; detail: string } | null = null;
let lastDeviceSync: Date | null = null;
/** The last syncs, why they ran and what came of them, newest first
 *  (Settings → Developer). */
const syncLog: { at: Date; text: string }[] = [];
type SyncReason = "timer" | "focus" | "change" | "start" | "manual" | "again";

function logSync(reason: SyncReason, outcome: string): void {
  syncLog.unshift({ at: new Date(), text: `${t().devSyncWhy[reason]} → ${outcome}` });
  syncLog.splice(30);
  if (!devTab.hidden) renderDevLog();
}

/** Whether this device has changes the last sync didn't include. */
function hasUnsyncedChanges(): boolean {
  if (!config.sync) return true;
  return JSON.stringify(captureLocal(config.sync.doc, localSyncable())) !== JSON.stringify(config.sync.doc);
}

function showDeviceSync(text: string, detail: string): void {
  deviceSyncNote = { text, detail };
  renderSyncSettings();
  deviceSyncStatus.hidden = false;
  deviceSyncStatus.textContent = text;
  deviceSyncStatus.title = detail;
  deviceSyncDetail.textContent = detail;
}

function localSyncable(): Syncable {
  const professors: Record<string, string | null> = {};
  for (const course of config.courses) professors[course.id] = course.professor;
  return {
    done_event_ids: config.done_event_ids,
    own_items: config.own_items,
    hidden_course_ids: config.hidden_course_ids,
    shown_course_ids: config.shown_course_ids,
    professors,
    read_before: config.updates.read_before,
    read_ids: config.updates.read_ids,
    prefs: coursePrefs(),
  };
}

/** Synced settings: the default view, and each course's name and colour. */
function coursePrefs(): Record<string, unknown> {
  const prefs: Record<string, unknown> = {
    default_view: config.settings.default_view,
    reminders: config.settings.reminders,
  };
  for (const course of config.courses) {
    prefs[`course_name:${course.id}`] = course.nickname;
    prefs[`course_color:${course.id}`] = course.color;
    prefs[`topics_done:${course.id}`] = course.topics_done;
    prefs[`course_info:${course.id}`] = course.info;
    prefs[`topic_dates:${course.id}`] = course.topic_dates;
  }
  for (const [id, file] of Object.entries(config.settings.topic_files)) prefs[`topic_file:${id}`] = file;
  return prefs;
}

function applyLocalSyncable(synced: Syncable): void {
  config.done_event_ids = synced.done_event_ids;
  config.own_items = synced.own_items as OwnItem[];
  config.hidden_course_ids = synced.hidden_course_ids;
  config.shown_course_ids = synced.shown_course_ids;
  for (const course of config.courses) {
    if (course.id in synced.professors) course.professor = synced.professors[course.id];
  }
  config.updates.read_before = synced.read_before;
  config.updates.read_ids = synced.read_ids;
  for (const course of config.courses) {
    const name = synced.prefs[`course_name:${course.id}`];
    if (name === null || typeof name === "string") course.nickname = name;
    const color = synced.prefs[`course_color:${course.id}`];
    if (typeof color === "number" && isColor(color)) course.color = color;
    const done = synced.prefs[`topics_done:${course.id}`];
    if (Array.isArray(done) && done.every((d) => typeof d === "string")) course.topics_done = done;
    const info = synced.prefs[`course_info:${course.id}`];
    // Copies, so editing them later never changes the synced document too.
    if (info === null || isCourseInfo(info)) course.info = info && { ...info };
    const dates = synced.prefs[`topic_dates:${course.id}`];
    if (dates === null || isTopicDates(dates)) course.topic_dates = dates && { ...dates };
  }
  if (isReminderSettings(synced.prefs.reminders)) config.settings.reminders = synced.prefs.reminders;
  // Topic files: new ones show up to fetch; deleted ones go from here too.
  const files = { ...config.settings.topic_files };
  for (const [name, value] of Object.entries(synced.prefs)) {
    if (!name.startsWith("topic_file:")) continue;
    const id = name.slice("topic_file:".length);
    if (!/^[0-9a-f]{32}$/.test(id)) continue;
    if (value === null) {
      const known = files[id];
      if (known) deletedElsewhere.push(known);
      files[id] = null;
    } else if (isSyncedTopicFile(value)) {
      files[id] = { ...value };
    }
  }
  config.settings.topic_files = files;
  const view = synced.prefs.default_view;
  if (view === "last" || view === "list" || view === "week" || view === "month") {
    config.settings.default_view = view;
  }
}

// --- Blackboard files not on this device yet ---------------------------------------
//
// Each topic also lists its files on Blackboard that aren't downloaded here
// (faded, with a download icon): tapping one downloads it and opens it.
// Blackboard is asked once per course each time the app runs.

/** A topic's file on Blackboard: its path inside the topic's folder, and
 *  the item it comes from (with the item's folders, for downloading it). */
interface BlackboardTopicFile {
  path: string;
  item: NewContent;
  chain: string[];
}

/** Topic key (downloadKey) → its Blackboard files, once listed. */
const topicBlackboardFiles = new Map<string, BlackboardTopicFile[]>();
/** Courses listed (or being listed) this run. */
const listedCourses = new Set<string>();

async function listCourseBlackboardFiles(course: Course): Promise<void> {
  if (listedCourses.has(course.id) || calendarOnly()) return;
  listedCourses.add(course.id);
  let contents: NewContent[];
  try {
    contents = await invoke<NewContent[]>("blackboard_course_contents", { baseUrl: blackboardBase(), courseId: course.id });
  } catch {
    listedCourses.delete(course.id); // e.g. signed out: try again next time
    return;
  }
  const byId = new Map(contents.map((c) => [c.id, c]));
  for (const topic of course.topics) {
    const root =
      (topic.id ? byId.get(topic.id) : undefined) ??
      contents.find((c) => c.folder && c.title === topic.title) ??
      contents.find((c) => c.title === topic.title);
    if (!root) continue;
    const items = contents.filter((c) => !c.folder && isWithin(c, root.id, byId));
    const found: BlackboardTopicFile[] = [];
    // Three at a time, like downloads.
    const queue = [...items];
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        const chain = folderChain(item, byId);
        try {
          const paths = await invoke<string[]>("blackboard_item_files", {
            baseUrl: blackboardBase(),
            courseId: course.id,
            contentId: item.id,
            courseName: displayName(course),
            subfolders: chain,
            topicSubfolders: topicFolderPath(course, topic),
          });
          for (const path of paths) found.push({ path, item, chain });
        } catch {
          // Not a file, or not reachable: nothing to list.
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    found.sort((a, b) => a.path.localeCompare(b.path));
    topicBlackboardFiles.set(downloadKey(course, topic), found);
    void topicFileRefreshers.get(downloadKey(course, topic))?.();
  }
}

/** Blackboard files being downloaded right now (by path in the topic). */
const fetchingBlackboardFiles = new Set<string>();

/** Synced topic files being downloaded right now (by file id). */
const fetchingTopicFiles = new Set<string>();

/** Topic files deleted on another device, to delete here too. */
const deletedElsewhere: SyncedTopicFile[] = [];

async function removeDeletedTopicFiles(): Promise<void> {
  for (const file of deletedElsewhere.splice(0)) {
    const place = topicOfFile(file);
    if (!place) continue;
    await invoke("topic_delete_file", {
      courseName: displayName(place.course),
      subfolders: topicFolderPath(place.course, place.topic),
      path: file.name,
    }).catch(() => undefined);
    void topicFileRefreshers.get(downloadKey(place.course, place.topic))?.();
  }
}

/** Puts files just attached to a topic on the sync server (when sync is on).
 *  Returns an error line for the ones that couldn't go, or null. */
async function uploadTopicFiles(course: Course, topic: Topic, names: string[]): Promise<string | null> {
  if (!deviceSyncReady) return null;
  const errors: string[] = [];
  for (const name of names) {
    try {
      const sent = await invoke<{ id: string; key: string; size: number }>("topic_upload", {
        courseName: displayName(course),
        subfolders: topicFolderPath(course, topic),
        name,
      });
      config.settings.topic_files = {
        ...config.settings.topic_files,
        [sent.id]: {
          course_id: course.id,
          topic_id: topic.id ?? null,
          topic_title: topic.title,
          name,
          size: sent.size,
          key: sent.key,
          at: new Date().toISOString(),
        },
      };
      await saveConfig();
    } catch (err) {
      const code = String(err);
      errors.push(
        code === "TOO_BIG"
          ? t().topicFileTooBig(name)
          : code === "FULL"
            ? t().topicFileServerFull
            : code === "SERVER_FULL"
              ? t().syncServerFull
              : t().topicFileNotSynced(name, code),
      );
    }
  }
  return errors.length > 0 ? errors.join(" ") : null;
}

/** After signing in: gets the sync key ready, then syncs. */
async function startDeviceSync(): Promise<void> {
  const password = pendingSyncPassword;
  pendingSyncPassword = null;
  if (!config.settings.sync_enabled || calendarOnly()) {
    renderSyncSettings();
    return;
  }
  try {
    deviceSyncReady = await invoke<boolean>("sync_unlock", { baseUrl: blackboardBase(), password });
  } catch (err) {
    deviceSyncReady = false;
    showDeviceSync(t().deviceSyncFailed, String(err));
    return;
  }
  if (deviceSyncReady) void syncDevices("start");
  else showDeviceSync(t().deviceSyncOff, t().deviceSyncNeedsPassword);
}

/** `forget`: also drop the last synced document (signing out, another site).
 *  Turning sync off keeps it, so turning it back on only sends what changed
 *  here meanwhile instead of overriding the other devices' newer changes. */
function stopDeviceSync(forget = true): void {
  deviceSyncReady = false;
  deviceSyncStatus.hidden = true;
  toggleSyncDetail(false);
  deviceSyncNote = null;
  if (forget) config.sync = null;
  renderSyncSettings();
}

function scheduleDeviceSync(reason: SyncReason): void {
  if (!deviceSyncReady) return;
  if (deviceSyncTimer !== null) window.clearTimeout(deviceSyncTimer);
  deviceSyncTimer = window.setTimeout(() => {
    deviceSyncTimer = null;
    void syncDevices(reason);
  }, 1500);
}

/** Sends this device's changes and takes in the other devices'. */
async function syncDevices(reason: SyncReason): Promise<void> {
  if (!deviceSyncReady) return;
  if (deviceSyncRunning) {
    deviceSyncAgain = true;
    return;
  }
  deviceSyncRunning = true;
  try {
    // Someone else may save in between: then read again, merge again (3 tries).
    for (let attempt = 0; attempt < 3; attempt++) {
      const local = captureLocal(config.sync?.doc ?? emptyDoc(), localSyncable());
      const pulled = await invoke<SyncPulled | null>("sync_pull");
      const remote = pulled ? parseDoc(pulled.data) : null;
      const extra = pulled?.extra ? parseDoc(pulled.extra) : null;
      let merged = remote ? mergeDocs(local, remote) : local;
      if (extra) merged = mergeDocs(merged, extra);
      let version = pulled?.version ?? 0;
      const sending = !remote || pulled?.rekey || extra !== null || JSON.stringify(merged) !== JSON.stringify(remote);
      if (sending) {
        try {
          version = await invoke<number>("sync_push", {
            data: JSON.stringify(merged),
            baseVersion: version,
            rekey: pulled?.rekey ?? false,
          });
        } catch (err) {
          if (String(err) === "CONFLICT") continue;
          throw err;
        }
        // The old vault's data is in now: its files move over and it goes.
        if (extra) await invoke("sync_drop_extra");
      }
      // Changes made here while this sync was talking to the server (a delete,
      // a Done…) aren't in `merged`: keep them (stamped now, so they win), and
      // send them on another round.
      const meanwhile = captureLocal(local, localSyncable());
      let result = merged;
      if (JSON.stringify(meanwhile) !== JSON.stringify(local)) {
        result = mergeDocs(merged, meanwhile);
        deviceSyncAgain = true;
      }
      const before = JSON.stringify(localSyncable());
      const known: Record<string, string | null> = localSyncable().professors;
      applyLocalSyncable(docToLocal(result, known));
      config.sync = { doc: result, version };
      applyingSync = true;
      try {
        await saveConfig();
      } finally {
        applyingSync = false;
      }
      const received = JSON.stringify(localSyncable()) !== before;
      await removeDeletedTopicFiles();
      if (received) {
        rebuildEvents();
        renderAll();
        void updateReminders();
      }
      lastDeviceSync = new Date();
      showDeviceSync(t().deviceSynced, t().deviceSyncedDetail);
      logSync(
        reason,
        sending && received
          ? t().devSyncBoth
          : sending
            ? t().devSyncSent
            : received
              ? t().devSyncReceived
              : t().devSyncNothing,
      );
      break;
    }
  } catch (err) {
    const code = String(err);
    logSync(reason, t().devSyncError(code));
    if (code === "NO_KEY") {
      deviceSyncReady = false;
      showDeviceSync(t().deviceSyncOff, t().deviceSyncNeedsPassword);
    } else if (code === "WRONG_KEY") {
      showDeviceSync(t().deviceSyncOff, t().deviceSyncWrongKey);
    } else {
      showDeviceSync(t().deviceSyncFailed, code);
    }
  } finally {
    deviceSyncRunning = false;
    // The status above was drawn while still running ("Syncing…"): redraw.
    renderSyncSettings();
    if (deviceSyncAgain) {
      deviceSyncAgain = false;
      scheduleDeviceSync("again");
    }
  }
}

window.setInterval(() => {
  if (document.visibilityState === "visible") void syncDevices("timer");
}, DEVICE_SYNC_EVERY_SECONDS * 1000);
/** Coming back to the app: sync, unless it did in the last 15 seconds. */
function syncOnReturn(): void {
  if (lastDeviceSync && Date.now() - lastDeviceSync.getTime() < 15 * 1000) return;
  void syncDevices("focus");
}
window.addEventListener("focus", syncOnReturn);
// Phones don't send "focus" when you come back to the app: this covers them.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") syncOnReturn();
});

// --- Settings page -------------------------------------------------------------
//
// Opened from ⚙ in the header, in place of the main page (or the sign-in
// screen). Each choice is saved as soon as it changes.

function openSettings(): void {
  fillSettings();
  // From the sign-in screen: only this device's own settings and About.
  const locked = appContent.hidden;
  settingsPage.classList.toggle("settings-locked", locked);
  if (locked) {
    const active = document.querySelector<HTMLElement>(".settings-nav [data-section].active");
    if (!active || active.hasAttribute("data-account")) showSettingsSection("general");
  }
  settingsPage.hidden = false;
  document.body.classList.add("in-settings");
  settingsButton.setAttribute("aria-expanded", "true");
  window.scrollTo(0, 0);
}

function closeSettings(): void {
  settingsPage.hidden = true;
  document.body.classList.remove("in-settings");
  settingsButton.setAttribute("aria-expanded", "false");
  settingsStatus.textContent = "";
  loginStatus.textContent = "";
  closeChangeLogin();
}

function showSettingsSection(name: string): void {
  const tab = document.querySelector(`.settings-nav [data-section="${name}"]`);
  if (settingsPage.classList.contains("settings-locked") && tab?.hasAttribute("data-account")) name = "general";
  for (const tab of document.querySelectorAll<HTMLButtonElement>(".settings-nav [data-section]")) {
    const active = tab.dataset.section === name;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  }
  for (const panel of document.querySelectorAll<HTMLElement>(".settings-panel")) {
    panel.hidden = panel.dataset.panel !== name;
  }
}

/** Puts the current values into the page's fields. */
function fillSettings(): void {
  renderCardOrder();
  defaultViewSelect.value = config.settings.default_view;
  checkEverySelect.value = checkEvery();
  icsUrlInput.value = config.ics_url ?? "";
  // Your login and its university (changing either means another account).
  const university = blackboardBase() ? siteHost(blackboardBase()) : "";
  settingsLoginText.textContent = savedUsername
    ? university
      ? `${savedUsername} · ${university}`
      : savedUsername
    : t().noSavedLogin;
  settingsChangeLogin.textContent = savedUsername ? t().changePassword : t().addLogin;
  renderSwitchAccounts();
  closeChangeLogin();
  renderSettingsCourses();
  fillReminderSettings();
  notifyFilesInput.checked = config.settings.notify_files;
  renderSyncSettings();
  void renderAbout();
  if (devUnlocked()) void renderDev();
  renderOtherAccounts();
  void renderDownloadFolder();
  for (const input of appearanceInputs) input.checked = input.value === config.settings.appearance;
  for (const input of lookInputs) input.checked = input.value === config.settings.look;
  renderLoginPages();
}

// Settings → General → Save files in (computers only).

const downloadFolderSetting = document.querySelector<HTMLDivElement>("#download-folder-setting")!;
const downloadFolderPath = document.querySelector<HTMLElement>("#download-folder-path")!;
const downloadFolderDefault = document.querySelector<HTMLButtonElement>("#download-folder-default")!;

async function renderDownloadFolder(): Promise<void> {
  downloadFolderSetting.hidden = isPhone;
  if (isPhone) return;
  const chosen = config.settings.download_folder;
  downloadFolderPath.textContent = chosen ?? (await join(await downloadDir(), "Academics").catch(() => "Downloads/Academics"));
  downloadFolderDefault.hidden = chosen === null;
}

document.querySelector("#download-folder-choose")!.addEventListener("click", async () => {
  const picked = await openDialog({
    directory: true,
    multiple: false,
    defaultPath: config.settings.download_folder ?? undefined,
    title: t().downloadFolderChoose,
  }).catch(() => null);
  if (typeof picked !== "string") return; // cancelled
  config.settings.download_folder = picked;
  await saveConfig();
  void renderDownloadFolder();
});

downloadFolderDefault.addEventListener("click", async () => {
  config.settings.download_folder = null;
  await saveConfig();
  void renderDownloadFolder();
});

// Settings → About, and the developer options it unlocks (tap the version 7
// times). Developer options are per device (localStorage), off by default.

const DEV_KEY = "dev-options";
let versionTaps = 0;

function devUnlocked(): boolean {
  return localStorage.getItem(DEV_KEY) === "on";
}

function showDevTab(): void {
  devTab.hidden = !devUnlocked();
}

async function renderAbout(): Promise<void> {
  const version = await getVersion().catch(() => "?");
  aboutVersion.textContent = t().aboutVersion(version);
}

aboutVersion.addEventListener("click", () => {
  if (devUnlocked()) {
    devUnlockStatus.textContent = t().devAlreadyOn;
    return;
  }
  versionTaps++;
  const left = 7 - versionTaps;
  if (left <= 0) {
    localStorage.setItem(DEV_KEY, "on");
    versionTaps = 0;
    showDevTab();
    devUnlockStatus.textContent = t().devNowOn;
    void renderDev();
  } else if (left <= 3) {
    devUnlockStatus.textContent = t().devTapsLeft(left);
  }
});

async function renderDev(): Promise<void> {
  renderDevLog();
  devReminders.innerHTML = "";
  const add = (text: string) => {
    const li = document.createElement("li");
    li.textContent = text;
    devReminders.appendChild(li);
  };
  const when = (d: Date) =>
    d.toLocaleString(locale(), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  if (isPhone) {
    // What the phone has actually scheduled.
    const scheduled = await pending().catch(() => []);
    if (scheduled.length === 0) add(t().devNone);
    for (const n of scheduled.slice(0, 15)) add(`${n.title ?? ""}${n.body ? ` — ${n.body.split("\n")[0]}` : ""}`);
    if (scheduled.length > 15) add(t().devMore(scheduled.length - 15));
  } else {
    const now = new Date();
    const upcoming = plannedReminders(now).filter((p) => p.at > now);
    if (upcoming.length === 0) add(t().devNone);
    for (const p of upcoming.slice(0, 15)) add(`${when(p.at)} · ${p.title}: ${p.events.map((e) => e.summary).join(", ")}`);
    if (upcoming.length > 15) add(t().devMore(upcoming.length - 15));
  }
}

function renderDevLog(): void {
  devSyncLog.innerHTML = "";
  if (syncLog.length === 0) {
    const li = document.createElement("li");
    li.textContent = t().devNone;
    devSyncLog.appendChild(li);
  }
  for (const entry of syncLog) {
    const li = document.createElement("li");
    li.textContent = `${formatTime(entry.at)} · ${entry.text}`;
    devSyncLog.appendChild(li);
  }
}

document.querySelector("#dev-test-reminder")!.addEventListener("click", async () => {
  if (!(await ensureNotificationPermission())) {
    devStatus.textContent = t().devNoPermission;
    return;
  }
  if (isPhone) {
    // In 10 s, so there's time to lock the phone and see it arrive.
    const at = new Date(Date.now() + 10 * 1000);
    sendNotification({ id: 9999, title: t().devTestTitle, body: t().devTestBody, schedule: Schedule.at(asPhoneLocalTime(at)) });
    devStatus.textContent = t().devTestScheduled;
  } else {
    sendNotification({ title: t().devTestTitle, body: t().devTestBody });
    devStatus.textContent = t().devTestSent;
  }
});

document.querySelector("#dev-clear-notified")!.addEventListener("click", async () => {
  config.notified_keys = [];
  await saveConfig();
  await updateReminders();
  devStatus.textContent = t().devClearedNotified;
  void renderDev();
});

// Test for new-file marks: the newest item of one topic counts as just added
// (mark, course dot and notification), until that topic is downloaded.
document.querySelector("#dev-fake-new-file")!.addEventListener("click", async () => {
  const now = new Date().toISOString();
  for (const course of config.courses.filter(isShown)) {
    const contents = fetchedUpdates.find((c) => c.course_id === course.id)?.contents;
    if (!contents) continue;
    const byId = new Map(contents.map((c) => [c.id, c]));
    for (const topic of course.topics) {
      const root =
        (topic.id ? byId.get(topic.id) : undefined) ?? contents.find((c) => c.title === topic.title);
      if (!root) continue;
      const item = contents
        .filter((c) => !c.folder && c.title !== "ultraDocumentBody" && isWithin(c, root.id, byId))
        .sort((a, b) => (b.created ?? "").localeCompare(a.created ?? ""))[0];
      if (!item) continue;
      const state = config.updates;
      if (!state.files_since || state.files_since >= now) state.files_since = new Date(Date.now() - 1000).toISOString();
      state.content_seen = { ...state.content_seen, [`${course.id}|${item.id}`]: now };
      await saveConfig();
      renderAll();
      if (config.settings.notify_files) await notifyNewFiles([{ course_id: course.id, items: [item] }]);
      devStatus.textContent = t().devFakedNewFile(displayName(course), topic.title);
      return;
    }
  }
  devStatus.textContent = t().devNoTopicFiles;
});

document.querySelector("#dev-reset-updates")!.addEventListener("click", async () => {
  config.updates.content_seen = {};
  config.updates.content_courses = [];
  await saveConfig();
  devStatus.textContent = t().devUpdatesReset;
  void syncUpdates();
});

// Empties the signed-in account's data here and its synced copy (for data
// another account's left in it), then reloads with only what Blackboard has.
document.querySelector("#dev-start-fresh")!.addEventListener("click", async () => {
  const yes = await ask(t().devStartFreshAsk, { title: t().devStartFresh, kind: "warning" });
  if (!yes) return;
  let sync: AppConfig["sync"] = null;
  if (deviceSyncReady) {
    try {
      const pulled = await invoke<SyncPulled | null>("sync_pull");
      const doc = emptyDoc();
      const version = await invoke<number>("sync_push", {
        data: JSON.stringify(doc),
        baseVersion: pulled?.version ?? 0,
        rekey: pulled?.rekey ?? false,
      });
      if (pulled?.extra) await invoke("sync_drop_extra");
      sync = { doc, version };
    } catch (err) {
      devStatus.textContent = String(err);
      return;
    }
  }
  stopDeviceSync(false);
  Object.assign(config, emptyProfile());
  config.sync = sync;
  applyingSync = true;
  try {
    await saveConfig();
  } finally {
    applyingSync = false;
  }
  location.reload();
});

document.querySelector("#dev-off")!.addEventListener("click", () => {
  localStorage.removeItem(DEV_KEY);
  showDevTab();
  showSettingsSection("about");
  devUnlockStatus.textContent = t().devNowOff;
});

showDevTab();

// Settings → Sync: on/off for this device, the latest status, Sync now.

function renderSyncSettings(): void {
  const on = config.settings.sync_enabled;
  syncEnabledInput.checked = on;
  syncEnabledInput.setAttribute("aria-label", t().syncThisDevice);
  syncNowButton.disabled = !on || !deviceSyncReady || deviceSyncRunning;
  let status: string;
  let detail = "";
  if (!on) {
    status = t().syncOffHere;
  } else if (appContent.hidden) {
    status = t().syncSignInFirst;
  } else if (deviceSyncRunning) {
    status = t().deviceSyncing;
  } else if (deviceSyncNote && deviceSyncNote.text !== t().deviceSynced) {
    status = deviceSyncNote.text;
    detail = deviceSyncNote.detail;
  } else if (lastDeviceSync) {
    status = t().syncedAt(formatTime(lastDeviceSync));
  } else {
    status = t().deviceSyncing;
  }
  syncSettingsStatus.textContent = status;
  syncSettingsDetail.textContent = detail;
}

syncEnabledInput.addEventListener("change", async () => {
  config.settings.sync_enabled = syncEnabledInput.checked;
  if (syncEnabledInput.checked) {
    await saveConfig();
    if (!appContent.hidden) await startDeviceSync();
  } else {
    stopDeviceSync(false);
    await saveConfig();
  }
  renderSyncSettings();
});

// Delete synced data: your encrypted copy on the server goes, and sync turns
// off here (each device keeps its own data; others re-upload if still on).
const syncDeleteButton = document.querySelector<HTMLButtonElement>("#sync-delete-button")!;
syncDeleteButton.addEventListener("click", async () => {
  const yes = await ask(t().syncDeleteAsk, { title: t().syncDelete, kind: "warning" });
  if (!yes) return;
  syncDeleteButton.disabled = true;
  syncSettingsStatus.textContent = t().syncDeleting;
  syncSettingsDetail.textContent = "";
  let deleted: boolean;
  try {
    // The key opening your copy: computers keep it only while sync runs, so
    // with sync off it's made again here (from the saved login).
    if (!deviceSyncReady && !appContent.hidden) {
      await invoke<boolean>("sync_unlock", { baseUrl: blackboardBase(), password: null }).catch(() => false);
    }
    deleted = await invoke<boolean>("sync_delete");
  } catch (err) {
    const code = String(err);
    // One line: what went wrong and what to do.
    syncSettingsStatus.textContent = code === "NO_KEY" ? t().syncDeleteNoKey : t().syncDeleteFailed(code);
    syncSettingsDetail.textContent = "";
    syncDeleteButton.disabled = false;
    return;
  }
  config.settings.sync_enabled = false;
  // Its files went with it (they stay on this device).
  config.settings.topic_files = {};
  stopDeviceSync(false);
  await saveConfig();
  renderSyncSettings();
  // False: the server had no copy (already deleted, or never synced).
  syncSettingsStatus.textContent = deleted ? t().syncDeleted : t().syncNothingToDelete;
  syncDeleteButton.disabled = false;
});

/** About → Privacy policy: headings and paragraphs from the language's text. */
function renderPrivacyPolicy(): void {
  const box = document.querySelector<HTMLDivElement>("#privacy-policy")!;
  box.replaceChildren();
  for (const [heading, text] of t().privacyPolicy) {
    if (heading) {
      const h = document.createElement("h4");
      h.textContent = heading;
      box.appendChild(h);
    }
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent = text;
    box.appendChild(p);
  }
}

syncNowButton.addEventListener("click", async () => {
  syncNowButton.disabled = true;
  syncSettingsStatus.textContent = t().deviceSyncing;
  await syncDevices("manual");
  renderSyncSettings();
});

// Settings → Reminders: each reminder on/off with its time, typed (with the
// half hours suggested), plus an earlier one for exams. The day-before one can
// also come exactly 24 hours before each deadline. Saved and applied right away.

/** The half hours from 05:00 to 23:30, suggested in the time boxes. */
function fillHalfHours(): void {
  const list = document.querySelector<HTMLDataListElement>("#half-hours")!;
  if (list.options.length > 0) return;
  for (let minutes = 5 * 60; minutes < 24 * 60; minutes += 30) {
    list.appendChild(new Option(`${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`));
  }
}

/** Last valid times typed, kept while a reminder is off so turning it back on restores them. */
let lastDayBeforeTime = defaultReminders().day_before!;
let lastSameDayTime = defaultReminders().same_day!;
let lastDayBeforeMode: "at" | "same" = "at";

function fillReminderSettings(): void {
  fillHalfHours();
  const r = config.settings.reminders;
  if (r.day_before && r.day_before !== "same") lastDayBeforeTime = r.day_before;
  if (r.day_before) lastDayBeforeMode = r.day_before === "same" ? "same" : "at";
  if (r.same_day) lastSameDayTime = r.same_day;

  const off = r.day_before === null;
  const same = r.day_before === "same" || (off && lastDayBeforeMode === "same");
  remindDayBeforeOn.checked = !off;
  remindModeAt.checked = !same;
  remindMode24h.checked = same;
  remindModeAt.disabled = remindMode24h.disabled = off;
  remindDayBeforeTime.value = lastDayBeforeTime;
  remindDayBeforeTime.disabled = off || same;
  // The choice not taken (or both, when the reminder is off) is greyed.
  remindAtChoice.classList.toggle("unchosen", off || same);
  remind24hChoice.classList.toggle("unchosen", off || !same);

  remindSameDayOn.checked = r.same_day !== null;
  remindSameDayTime.value = lastSameDayTime;
  remindSameDayTime.disabled = r.same_day === null;

  remindExamDays.value = r.exam_days === null ? "" : String(r.exam_days);
  remindDayBeforeOn.setAttribute("aria-label", t().remindDayBefore);
  remindSameDayOn.setAttribute("aria-label", t().remindSameDay);
  remindDayBeforeTime.setAttribute("aria-label", t().remindDayBefore);
  remindSameDayTime.setAttribute("aria-label", t().remindSameDay);
}

async function saveReminderSettings(): Promise<void> {
  // A typed time: "9", "930", "9.30", "09:30" and "9:30h" all mean 09:30.
  const dayBefore = parseTime(remindDayBeforeTime.value);
  const sameDay = parseTime(remindSameDayTime.value);
  reminderStatus.textContent = dayBefore && sameDay ? "" : t().reminderBadTime;
  if (dayBefore) lastDayBeforeTime = dayBefore;
  if (sameDay) lastSameDayTime = sameDay;

  config.settings.reminders = {
    day_before: !remindDayBeforeOn.checked
      ? null
      : remindMode24h.checked
        ? "same"
        : lastDayBeforeTime,
    same_day: remindSameDayOn.checked ? lastSameDayTime : null,
    exam_days: remindExamDays.value ? Number(remindExamDays.value) : null,
  };
  fillReminderSettings();
  await saveConfig();
  await updateReminders();
}

for (const control of [
  remindDayBeforeOn,
  remindModeAt,
  remindMode24h,
  remindDayBeforeTime,
  remindSameDayOn,
  remindSameDayTime,
  remindExamDays,
]) {
  control.addEventListener("change", () => void saveReminderSettings());
}
for (const box of [remindDayBeforeTime, remindSameDayTime]) {
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter") box.blur();
  });
}

// Computers: reminders go out at their time while the app runs. Only once
// deadlines have loaded: before that, sent marks would look stale and be dropped.
window.setInterval(() => {
  if (!isPhone && lastSynced) void sendReminders();
}, 60 * 1000);

// Settings → Courses: one row per course, with its colour, your own name for
// it and an on/off switch (off: its deadlines, news and reminders are hidden,
// and it moves to hidden courses). Shown courses first.

/** Course whose colour choices are open, if any. */
let paletteOpenFor: string | null = null;

function renderSettingsCourses(): void {
  settingsCoursesList.innerHTML = "";
  if (config.courses.length === 0) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = t().loadingCourses;
    settingsCoursesList.appendChild(empty);
    return;
  }
  const byName = (a: Course, b: Course) => displayName(a).localeCompare(displayName(b));
  const groups: [string, Course[]][] = [
    [t().coursesOnGroup, config.courses.filter(isShown).sort(byName)],
    [t().coursesOffGroup, config.courses.filter((c) => !isShown(c)).sort(byName)],
  ];
  for (const [title, courses] of groups) {
    if (courses.length === 0) continue;
    const heading = document.createElement("h3");
    heading.className = "settings-group";
    heading.textContent = title;
    settingsCoursesList.appendChild(heading);
    for (const course of courses) settingsCoursesList.appendChild(renderCourseSetting(course));
  }
}

// Settings → Courses → Download all files: everything the course has on
// Blackboard so far, into its download folder, sorted by Blackboard folder.
// Files already there are skipped, so running it again only fetches new ones.

interface DownloadAllState {
  running: boolean;
  stopping: boolean;
  done: number;
  total: number;
  saved: number;
  failed: number;
  error: string | null;
}

const downloadAllStates = new Map<string, DownloadAllState>();
/** The live parts of each course's row, updated without redrawing the list. */
const downloadAllViews = new Map<string, { button: HTMLButtonElement; open: HTMLButtonElement; status: HTMLSpanElement }>();

function renderDownloadAll(course: Course): HTMLDivElement {
  const box = document.createElement("div");
  box.className = "course-download";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "link-button";
  button.addEventListener("click", () => {
    const state = downloadAllStates.get(course.id);
    if (state?.running) {
      state.stopping = true;
      showDownloadAll(course.id);
      showTopicDownload(course.id);
    } else {
      void downloadEverything(course);
    }
  });
  const open = document.createElement("button");
  open.type = "button";
  open.className = "link-button";
  open.textContent = t().downloadAllOpen;
  open.addEventListener("click", async () => {
    try {
      await invoke("blackboard_show_course_folder", { courseName: displayName(course) });
    } catch (err) {
      const state = downloadAllStates.get(course.id);
      if (state) state.error = String(err);
      showDownloadAll(course.id);
    }
  });
  const status = document.createElement("span");
  status.className = "hint course-download-status";
  box.append(button, open, status);
  downloadAllViews.set(course.id, { button, open, status });
  showDownloadAll(course.id);
  return box;
}

function showDownloadAll(courseId: string): void {
  const view = downloadAllViews.get(courseId);
  if (!view) return;
  const state = downloadAllStates.get(courseId);
  view.button.textContent = state?.running ? t().downloadAllStop : t().downloadAll;
  view.button.disabled = state?.stopping ?? false;
  view.open.hidden = !state || state.running;
  let text = "";
  if (state?.error) text = state.error;
  else if (state?.running && state.total === 0) text = t().downloadAllListing;
  else if (state?.running) text = t().downloadAllProgress(state.done, state.total, state.saved);
  else if (state) {
    text = state.saved === 0 ? t().downloadAllNothingNew : t().downloadAllSaved(state.saved);
    if (state.failed > 0) text += ` ${t().downloadAllFailed(state.failed)}`;
    if (state.done < state.total) text += ` ${t().downloadAllStopped}`;
  }
  view.status.textContent = text;
}

/** The Blackboard folders an item is in, outermost first. An Ultra page's
 *  hidden body blocks ("ultraDocumentBody") count as the page itself. */
function folderChain(item: NewContent, byId: Map<string, NewContent>): string[] {
  const folders: string[] = [];
  let parent = byId.get(item.parent_id ?? "");
  if (item.title === "ultraDocumentBody") parent = byId.get(parent?.parent_id ?? "");
  for (let hops = 0; parent && hops < 20; hops++) {
    if (parent.title !== "ultraDocumentBody") folders.unshift(parent.title);
    parent = byId.get(parent.parent_id ?? "");
  }
  return folders;
}

/** Where a download's progress is kept: the course, or one of its topics. */
function downloadKey(course: Course, topic?: Topic): string {
  return topic ? `${course.id}|${topic.title}` : course.id;
}

/** A topic's Blackboard items (not folders) added since you last downloaded
 *  it (or its whole course), from the latest Updates check. */
function newTopicItems(course: Course, topic: Topic): NewContent[] {
  const contents = fetchedUpdates.find((c) => c.course_id === course.id)?.contents;
  if (!contents) return [];
  const byId = new Map(contents.map((c) => [c.id, c]));
  const root =
    (topic.id ? byId.get(topic.id) : undefined) ??
    contents.find((c) => c.folder && c.title === topic.title) ??
    contents.find((c) => c.title === topic.title);
  if (!root) return [];
  const state = config.updates;
  const since = [state.files_since, state.downloaded[course.id], state.downloaded[downloadKey(course, topic)]]
    .filter((x): x is string => Boolean(x))
    .sort()
    .pop();
  if (!since) return [];
  return contents.filter((c) => {
    if (c.folder || c.title === "ultraDocumentBody" || !isWithin(c, root.id, byId)) return false;
    const seen = state.content_seen[`${course.id}|${c.id}`];
    const fetched = state.downloaded[`${course.id}#${c.id}`];
    return Boolean(seen && seen > since && !(fetched && fetched >= seen));
  });
}

/** Whether any of a course's topics has new files (a dot in Courses). */
function courseHasNewFiles(course: Course): boolean {
  return course.topics.some((topic) => newTopicItems(course, topic).length > 0);
}

/** Whether `item` is `root` or inside it. */
function isWithin(item: NewContent, rootId: string, byId: Map<string, NewContent>): boolean {
  let current: NewContent | undefined = item;
  for (let hops = 0; current && hops < 20; hops++) {
    if (current.id === rootId) return true;
    current = byId.get(current.parent_id ?? "");
  }
  return false;
}

/** Downloads a course's files, or only one topic's (its Blackboard folder),
 *  into the course's download folder, sorted by Blackboard folder. */
async function downloadEverything(course: Course, topic?: Topic): Promise<void> {
  const key = downloadKey(course, topic);
  const show = () => {
    showTopicDownload(key);
    if (!topic) showDownloadAll(course.id);
  };
  const state: DownloadAllState = {
    running: true,
    stopping: false,
    done: 0,
    total: 0,
    saved: 0,
    failed: 0,
    error: null,
  };
  downloadAllStates.set(key, state);
  show();
  try {
    const contents = await invoke<NewContent[]>("blackboard_course_contents", {
      baseUrl: blackboardBase(),
      courseId: course.id,
    });
    const byId = new Map(contents.map((c) => [c.id, c]));
    let queue = contents.filter((c) => !c.folder);
    if (topic) {
      // Its folder by id; topics saved before ids were kept: by title.
      const root =
        (topic.id ? byId.get(topic.id) : undefined) ??
        contents.find((c) => c.folder && c.title === topic.title) ??
        contents.find((c) => c.title === topic.title);
      queue = root ? queue.filter((c) => isWithin(c, root.id, byId)) : [];
      // Where its files go: the folders above it, then its own.
      if (root) topicFolders.set(key, root.folder ? [...folderChain(root, byId), root.title] : folderChain(root, byId));
    }
    state.total = queue.length;
    show();
    // Three at a time, like the course details.
    const worker = async () => {
      for (let item = queue.shift(); item && !state.stopping; item = queue.shift()) {
        try {
          const saved = await invoke<string[]>("blackboard_download", {
            baseUrl: blackboardBase(),
            courseId: course.id,
            courseName: displayName(course),
            subfolders: folderChain(item, byId),
            contentId: item.id,
            bulk: true,
          });
          state.saved += saved.length;
        } catch (err) {
          const code = String(err);
          if (code === "NOT_SIGNED_IN" || code === "FOLDER_MISSING") {
            state.error = code === "FOLDER_MISSING" ? t().downloadFolderMissing : t().sessionEnded;
            state.stopping = true;
          } else {
            state.failed++;
          }
        }
        state.done++;
        show();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  } catch (err) {
    state.error = String(err) === "NOT_SIGNED_IN" ? t().sessionEnded : t().downloadAllCouldntList(String(err));
  }
  state.running = false;
  state.stopping = false;
  // Everything there is now on this device: nothing counts as new any more.
  if (state.error === null && state.done === state.total) {
    config.updates.downloaded = { ...config.updates.downloaded, [key]: new Date().toISOString() };
    await saveConfig();
    renderAll();
  }
  show();
  if (topic) void topicFileRefreshers.get(key)?.();
  else for (const t2 of course.topics) void topicFileRefreshers.get(downloadKey(course, t2))?.();
}

/** Each downloaded topic's folders inside the course's download folder. */
const topicFolders = new Map<string, string[]>();

/** "Show in Finder" and the like, for this device. */
function showFolderLabel(): string {
  if (isPhone) return t().openInFiles;
  return navigator.userAgent.includes("Windows") ? t().showInExplorer : t().showInFinder;
}

/** The live parts of each topic's download (icon and status line). */
const topicDownloadViews = new Map<string, { button: HTMLButtonElement; status: HTMLDivElement; open: HTMLButtonElement; text: HTMLSpanElement }>();

const DOWNLOAD_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
const STOP_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1"/></svg>';

function showTopicDownload(key: string): void {
  const view = topicDownloadViews.get(key);
  if (!view) return;
  const state = downloadAllStates.get(key);
  const running = state?.running ?? false;
  view.button.innerHTML = running ? STOP_ICON : DOWNLOAD_ICON;
  const label = running ? t().downloadAllStop : key.includes("|") ? t().topicDownload : t().downloadAll;
  view.button.title = label;
  view.button.setAttribute("aria-label", label);
  view.button.disabled = state?.stopping ?? false;
  view.button.classList.toggle("running", running);
  let text = "";
  if (state?.error) text = state.error;
  else if (state?.running && state.total === 0) text = t().downloadAllListing;
  else if (state?.running) text = t().topicDownloadProgress(state.done, state.total);
  else if (state && state.total === 0) text = t().topicDownloadNothing;
  else if (state) {
    text = state.saved === 0 ? t().downloadAllNothingNew : t().downloadAllSaved(state.saved);
    if (state.failed > 0) text += ` ${t().downloadAllFailed(state.failed)}`;
    if (state.done < state.total) text += ` ${t().downloadAllStopped}`;
  }
  view.text.textContent = text;
  view.status.hidden = text === "";
  // Its files are there (new or already downloaded): offer the folder.
  view.open.hidden = !state || running || state.error !== null || state.total === 0;
  view.open.lastElementChild!.textContent = showFolderLabel();
}

/** A download icon and its status line (progress, Show in Finder): for one
 *  topic, or (no topic) the whole course, sharing Settings' Download all. */
function downloadControls(course: Course, topic?: Topic): { button: HTMLButtonElement; status: HTMLDivElement } {
  const key = downloadKey(course, topic);
  const download = document.createElement("button");
  download.type = "button";
  download.className = "topic-download";
  download.addEventListener("click", () => {
    const state = downloadAllStates.get(key);
    if (state?.running) {
      state.stopping = true;
      showTopicDownload(key);
      if (!topic) showDownloadAll(course.id);
    } else {
      void downloadEverything(course, topic);
    }
  });
  const status = document.createElement("div");
  status.className = "hint topic-download-status";
  const statusText = document.createElement("span");
  const openFolder = document.createElement("button");
  openFolder.type = "button";
  openFolder.className = "topic-open-folder";
  openFolder.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg><span></span>';
  openFolder.addEventListener("click", async () => {
    try {
      await invoke("blackboard_show_course_folder", {
        courseName: displayName(course),
        subfolders: topicFolders.get(key) ?? null,
      });
    } catch (err) {
      statusText.textContent = String(err);
    }
  });
  status.append(statusText, openFolder);
  topicDownloadViews.set(key, { button: download, status, open: openFolder, text: statusText });
  showTopicDownload(key);
  return { button: download, status };
}

/** Redraws a topic's file list (after a download or an attach). */
const topicFileRefreshers = new Map<string, () => Promise<void>>();

function errorLine(text: string): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "hint";
  li.textContent = text;
  return li;
}

/** Lists a topic's files: tap to open, × to delete (asks first). */
async function renderTopicFiles(
  course: Course,
  topic: Topic,
  list: HTMLUListElement,
  count: HTMLSpanElement,
  onCount: (n: number) => void,
): Promise<void> {
  const where = { courseName: displayName(course), subfolders: topicFolderPath(course, topic) };
  let files: TopicFile[] = [];
  try {
    files = await invoke<TopicFile[]>("topic_files", where);
  } catch {
    files = [];
  }
  // Synced files: which local ones are on the server, and which aren't here yet.
  const synced = Object.entries(config.settings.topic_files).filter(
    (e): e is [string, SyncedTopicFile] => e[1] !== null && inTopic(e[1], course, topic),
  );
  const syncedId = (path: string) => synced.find(([, f]) => f.name === path)?.[0] ?? null;
  const missing = synced.filter(([, f]) => !files.some((file) => file.path === f.name));
  const onBlackboard = (topicBlackboardFiles.get(downloadKey(course, topic)) ?? []).filter(
    (f) => !files.some((file) => file.path === f.path),
  );
  const total = files.length + missing.length + onBlackboard.length;
  count.textContent = total > 0 ? t().topicFileCount(total) : "";
  onCount(total);
  list.replaceChildren();
  const rerender = () => renderTopicFiles(course, topic, list, count, onCount);
  /** Deletes a synced file everywhere: the server, the list, every device. */
  const unsync = async (id: string) => {
    config.settings.topic_files = { ...config.settings.topic_files, [id]: null };
    await saveConfig();
    await invoke("topic_unsync", { id }).catch(() => undefined);
  };
  for (const file of onBlackboard) {
    const fetchKey = `${downloadKey(course, topic)}|${file.path}`;
    const li = document.createElement("li");
    li.className = "topic-file not-here";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "topic-file-open";
    open.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.88 18.09A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.29"/></svg>';
    const name = document.createElement("span");
    name.textContent = file.path;
    open.appendChild(name);
    open.title = file.path;
    const status = document.createElement("div");
    status.className = "hint topic-file-status";
    status.textContent = t().downloading;
    status.hidden = !fetchingBlackboardFiles.has(fetchKey);
    open.disabled = fetchingBlackboardFiles.has(fetchKey);
    const error = document.createElement("div");
    error.className = "hint topic-file-error";
    error.hidden = true;
    open.addEventListener("click", async () => {
      if (fetchingBlackboardFiles.has(fetchKey)) return;
      fetchingBlackboardFiles.add(fetchKey);
      open.disabled = true;
      error.hidden = true;
      status.hidden = false;
      try {
        await invoke<string[]>("blackboard_download", {
          baseUrl: blackboardBase(),
          courseId: course.id,
          courseName: displayName(course),
          subfolders: file.chain,
          contentId: file.item.id,
          bulk: true,
        });
        fetchingBlackboardFiles.delete(fetchKey);
        await invoke("topic_open_file", { ...where, path: file.path });
        await rerender();
      } catch (err) {
        fetchingBlackboardFiles.delete(fetchKey);
        const code = String(err);
        open.disabled = false;
        status.hidden = true;
        error.textContent = code === "NOT_SIGNED_IN" ? t().sessionEnded : code === "FOLDER_MISSING" ? t().downloadFolderMissing : code;
        error.hidden = false;
      }
    });
    li.append(open, status, error);
    list.appendChild(li);
  }
  for (const [id, file] of missing) {
    const li = document.createElement("li");
    li.className = "topic-file not-here";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "topic-file-open";
    open.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.88 18.09A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.29"/></svg>';
    const name = document.createElement("span");
    name.textContent = file.name;
    open.appendChild(name);
    open.title = file.name;
    const error = document.createElement("div");
    error.className = "hint topic-file-error";
    error.hidden = true;
    const status = document.createElement("div");
    status.className = "hint topic-file-status";
    status.textContent = t().downloading;
    status.hidden = !fetchingTopicFiles.has(id);
    open.disabled = fetchingTopicFiles.has(id);
    open.addEventListener("click", async () => {
      // Once: more taps while it downloads do nothing.
      if (fetchingTopicFiles.has(id)) return;
      fetchingTopicFiles.add(id);
      open.disabled = true;
      error.hidden = true;
      status.hidden = false;
      try {
        await invoke("topic_fetch", { ...where, name: file.name, id, key: file.key });
        await invoke("topic_open_file", { ...where, path: file.name });
        fetchingTopicFiles.delete(id);
        await rerender();
      } catch (err) {
        fetchingTopicFiles.delete(id);
        const code = String(err);
        open.disabled = false;
        status.hidden = true;
        error.textContent = code === "NO_KEY" ? t().topicFileSyncOff : code === "NOT_FOUND" ? t().topicFileGone : code;
        error.hidden = false;
      }
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "topic-file-delete";
    remove.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
    remove.title = t().topicFileDelete;
    remove.setAttribute("aria-label", t().topicFileDeleteNamed(file.name));
    remove.addEventListener("click", async () => {
      const yes = await ask(t().topicFileDeleteEverywhereAsk(file.name), { title: t().topicFileDelete, kind: "warning" });
      if (!yes) return;
      await unsync(id);
      await rerender();
    });
    li.append(open, remove, status, error);
    list.appendChild(li);
  }
  for (const file of files) {
    const li = document.createElement("li");
    li.className = "topic-file";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "topic-file-open";
    open.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/></svg>';
    const name = document.createElement("span");
    name.textContent = file.path;
    open.appendChild(name);
    open.title = file.path;
    // Errors on their own line (a long name would cut them off).
    const error = document.createElement("div");
    error.className = "hint topic-file-error";
    error.hidden = true;
    const showError = (err: unknown) => {
      error.textContent = String(err);
      error.hidden = false;
    };
    open.addEventListener("click", async () => {
      error.hidden = true;
      try {
        await invoke("topic_open_file", { ...where, path: file.path });
      } catch (err) {
        showError(err);
      }
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "topic-file-delete";
    remove.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
    remove.title = t().topicFileDelete;
    remove.setAttribute("aria-label", t().topicFileDeleteNamed(file.name));
    remove.addEventListener("click", async () => {
      const id = syncedId(file.path);
      const question = id ? t().topicFileDeleteEverywhereAsk(file.name) : t().topicFileDeleteAsk(file.name);
      const yes = await ask(question, { title: t().topicFileDelete, kind: "warning" });
      if (!yes) return;
      error.hidden = true;
      try {
        await invoke("topic_delete_file", { ...where, path: file.path });
      } catch (err) {
        showError(err);
        return;
      }
      if (id) await unsync(id);
      await rerender();
    });
    li.append(open, remove, error);
    list.appendChild(li);
  }
}

/** Topics whose description is opened up on the course page (closed by default). */
const openTopics = new Set<string>();

function renderCourseSetting(course: Course): HTMLDivElement {
  const row = document.createElement("div");
  row.className = "course-setting";
  if (!isShown(course)) row.classList.add("off");
  row.style.setProperty("--course-color", courseColor(course));

  const colorButton = document.createElement("button");
  colorButton.type = "button";
  colorButton.className = "color-dot";
  colorButton.title = t().courseColor;
  colorButton.setAttribute("aria-label", t().courseColorFor(displayName(course)));
  colorButton.setAttribute("aria-expanded", String(paletteOpenFor === course.id));
  colorButton.addEventListener("click", () => {
    paletteOpenFor = paletteOpenFor === course.id ? null : course.id;
    renderSettingsCourses();
  });

  // The name shown, ready to edit (add a note, cut a word…): saved on Enter or
  // leaving the field. Emptying it, or typing Blackboard's name, goes back to
  // Blackboard's.
  const main = document.createElement("div");
  main.className = "course-setting-main";
  const rename = document.createElement("input");
  rename.type = "text";
  rename.className = "course-rename";
  rename.value = displayName(course);
  rename.placeholder = course.name;
  rename.setAttribute("aria-label", t().renameCourse(course.name));
  rename.addEventListener("keydown", (e) => {
    if (e.key === "Enter") rename.blur();
  });
  rename.addEventListener("change", async () => {
    const typed = rename.value.trim().replace(/\s+/g, " ");
    course.nickname = typed === "" || typed === course.name ? null : typed;
    await saveConfig();
    renderAll();
    renderSettingsCourses();
  });
  main.appendChild(rename);
  if (course.nickname) {
    const original = document.createElement("span");
    original.className = "hint course-original";
    original.textContent = t().onBlackboardAs(course.name);
    main.appendChild(original);
  }
  main.appendChild(renderDownloadAll(course));

  const toggle = document.createElement("label");
  toggle.className = "switch";
  toggle.title = t().courseOnOff;
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = isShown(course);
  checkbox.setAttribute("aria-label", t().showCourseNamed(displayName(course)));
  checkbox.addEventListener("change", async () => {
    await setShown(course, checkbox.checked);
    renderSettingsCourses();
  });
  const slider = document.createElement("span");
  slider.className = "slider";
  toggle.append(checkbox, slider);

  row.append(colorButton, main, toggle);

  if (paletteOpenFor === course.id) {
    const palette = document.createElement("div");
    palette.className = "color-palette";
    COLOR_ORDER.forEach((index) => {
      const color = COURSE_COLORS[index]!;
      const swatch = document.createElement("button");
      swatch.type = "button";
      swatch.className = "swatch";
      swatch.style.setProperty("--swatch", color);
      swatch.setAttribute("aria-label", t().colorNumber(COLOR_ORDER.indexOf(index) + 1));
      if (course.color === index) swatch.classList.add("chosen");
      swatch.addEventListener("click", async () => {
        course.color = index;
        paletteOpenFor = null;
        await saveConfig();
        renderAll();
        renderSettingsCourses();
      });
      palette.appendChild(swatch);
    });
    row.appendChild(palette);
  }
  return row;
}

hiddenDeadlinesHint.addEventListener("click", () => {
  openSettings();
  showSettingsSection("courses");
});

function closeChangeLogin(): void {
  changeLoginForm.hidden = true;
  changeLoginPassword.value = "";
}

settingsButton.addEventListener("click", () => {
  if (settingsPage.hidden) openSettings();
  else closeSettings();
});
settingsClose.addEventListener("click", closeSettings);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !settingsPage.hidden && !document.querySelector("dialog[open]")) closeSettings();
});
for (const tab of document.querySelectorAll<HTMLButtonElement>(".settings-nav [data-section]")) {
  tab.addEventListener("click", () => showSettingsSection(tab.dataset.section!));
}
showSettingsSection("general");

defaultViewSelect.addEventListener("change", async () => {
  config.settings.default_view = defaultViewSelect.value as Settings["default_view"];
  await saveConfig();
});

checkEverySelect.addEventListener("change", async () => {
  config.settings.check_every = checkEverySelect.value as CheckEvery;
  await saveConfig();
  startAutoSync();
  renderSyncStatus();
});

/** Settings → Account: the other saved accounts, to switch to in one step. */
const switchAccountButton = document.querySelector<HTMLButtonElement>("#switch-account-button")!;
const switchAccountList = document.querySelector<HTMLDivElement>("#switch-account-list")!;

function otherSavedAccounts(): SavedAccount[] {
  const site = blackboardBase();
  return config.saved_accounts.filter((a) => !(a.site === site && a.username === savedUsername));
}

function renderSwitchAccounts(): void {
  const others = otherSavedAccounts();
  switchAccountButton.hidden = others.length === 0 || calendarOnly();
  switchAccountList.hidden = true;
  switchAccountList.innerHTML = "";
  for (const account of others) {
    const button = document.createElement("button");
    button.type = "button";
    const name = document.createElement("span");
    name.textContent = account.username;
    const site = document.createElement("span");
    site.className = "site";
    site.textContent = siteHost(account.site);
    button.append(name, site);
    button.addEventListener("click", () => void switchToAccount(account));
    switchAccountList.appendChild(button);
  }
}

switchAccountButton.addEventListener("click", () => {
  switchAccountList.hidden = !switchAccountList.hidden;
});

/** Signs out and straight in as another saved account (the app then
 *  reloads with that person's data). */
async function switchToAccount(account: SavedAccount): Promise<void> {
  signOutStatus.textContent = t().signingIn;
  try {
    await invoke("use_saved_account", { site: account.site, username: account.username });
  } catch {
    config.saved_accounts = config.saved_accounts.filter((a) => a !== account);
    await saveConfig();
    signOutStatus.textContent = t().savedAccountGone;
    renderSwitchAccounts();
    return;
  }
  await invoke("blackboard_sign_out").catch(() => {});
  stopDeviceSync();
  config.blackboard_url = account.site;
  config.settings.signed_out = false;
  await saveConfig();
  blackboardUrlInput.value = account.site;
  closeSettings();
  showGate(t().signingIn);
  await refreshSavedLogin();
  void signIn();
}

settingsChangeLogin.addEventListener("click", () => {
  changeLoginForm.hidden = false;
  loginStatus.textContent = "";
  changeLoginUsername.value = savedUsername ?? "";
  // A saved login: only its password changes (another username is another
  // account: Switch account, or Use another account when signing in).
  changeLoginUsername.hidden = savedUsername !== null;
  (savedUsername ? changeLoginPassword : changeLoginUsername).focus();
});
changeLoginCancel.addEventListener("click", closeChangeLogin);

// Saves the new login in the Keychain (in place of the old one). A new
// password also means a new sync key: made now, if you're signed in.
changeLoginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const username = changeLoginUsername.value.trim();
  const password = changeLoginPassword.value;
  if (!username || !password) {
    loginStatus.textContent = t().loginBothNeeded;
    return;
  }
  try {
    await invoke("save_login", { username, password, site: blackboardBase() });
  } catch (err) {
    loginStatus.textContent = String(err);
    return;
  }
  await rememberAccount(blackboardBase(), username);
  await refreshSavedLogin();
  fillSettings();
  loginStatus.textContent = t().loginSaved;
  if (!appContent.hidden) {
    pendingSyncPassword = password;
    void startDeviceSync();
  }
});

settingsForgetLogin.addEventListener("click", async () => {
  try {
    const username = savedUsername;
    await invoke("forget_login");
    if (username) {
      await invoke("forget_saved_account", { site: blackboardBase(), username });
      config.saved_accounts = config.saved_accounts.filter(
        (a) => !(a.site === blackboardBase() && a.username === username),
      );
      await saveConfig();
    }
  } catch (err) {
    settingsLoginText.textContent = String(err);
    return;
  }
  await refreshSavedLogin();
  fillSettings();
});

// --- Collapsible cards ---------------------------------------------------------
//
// Tapping a card's title folds it down to the title. Which cards are folded is
// kept on this device only (each screen has its own room): Courses starts folded.

const FOLDED_KEY = "folded-cards";
const FOLDED_BY_DEFAULT: Record<string, boolean> = { courses: true };

function foldedCards(): Record<string, boolean> {
  try {
    return { ...FOLDED_BY_DEFAULT, ...JSON.parse(localStorage.getItem(FOLDED_KEY) ?? "{}") };
  } catch {
    return { ...FOLDED_BY_DEFAULT };
  }
}

function setFolded(card: HTMLElement, folded: boolean): void {
  card.classList.toggle("collapsed", folded);
  card.querySelector(".card-toggle")?.setAttribute("aria-expanded", String(!folded));
}

for (const card of document.querySelectorAll<HTMLElement>("[data-card]")) {
  const name = card.dataset.card!;
  setFolded(card, foldedCards()[name] ?? false);
  card.querySelector(".card-toggle")?.addEventListener("click", () => {
    const folded = !card.classList.contains("collapsed");
    setFolded(card, folded);
    localStorage.setItem(FOLDED_KEY, JSON.stringify({ ...foldedCards(), [name]: folded }));
  });
}

// --- Helpers -----------------------------------------------------------------

function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Course names are compared ignoring case and extra spaces. */
function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function courseForEvent(event: CalendarEvent): Course | undefined {
  // Own items and deadlines read from Blackboard's calendar know their course.
  if (event.ownId || event.courseId) return config.courses.find((c) => c.id === event.courseId);
  const itemId = event.gradebookItemId;
  if (!itemId) return undefined;
  return config.courses.find((c) => c.gradebook_item_ids.includes(itemId));
}

function isDone(event: CalendarEvent): boolean {
  return config.done_event_ids.includes(event.uid);
}

function matchesFilter(event: CalendarEvent): boolean {
  return selectedCourseId === null || courseForEvent(event)?.id === selectedCourseId;
}

async function toggleDone(event: CalendarEvent): Promise<void> {
  if (isDone(event)) {
    config.done_event_ids = config.done_event_ids.filter((id) => id !== event.uid);
  } else {
    config.done_event_ids.push(event.uid);
  }
  await saveConfig();
  renderAll();
  // Phones: a deadline marked Done shouldn't remind you later.
  if (isPhone) void updateReminders();
}

function renderAll(): void {
  const hidden = hiddenUpcomingCount();
  hiddenDeadlinesHint.hidden = hidden === 0;
  hiddenDeadlinesHint.textContent = hidden > 0 ? t().hiddenDeadlines(hidden) : "";
  if (!settingsPage.hidden) renderSettingsCourses();
  renderViewSwitch();
  renderAssignments();
  renderUpdates();
  renderCourses();
  // Not while typing in it: that would throw away what's being typed.
  if (openCourseId !== null && !coursePage.contains(document.activeElement)) renderCoursePage();
}

// --- Calendar sync -----------------------------------------------------------

// --- Blackboard sign-in ---------------------------------------------------
//
// The app opens only once you're signed in to Blackboard: course matching
// (and later, course topics) needs a Blackboard session.

/** The Blackboard site: saved address, else the calendar link's site, else
 *  none yet ("": the first screen asks for it). */
function blackboardBase(): string {
  if (config.blackboard_url) return config.blackboard_url;
  try {
    if (config.ics_url) return new URL(config.ics_url).origin;
  } catch {
    // Not a valid link.
  }
  return "";
}

/** The question asked before filling the login in on a new login page. */
function fillPrompt(): { title: string; message: string; fill: string; skip: string } {
  return {
    title: t().fillPromptTitle,
    message: t().fillPromptMessage,
    fill: t().fillPromptFill,
    skip: t().fillPromptSkip,
  };
}

/** Login pages learned for the current Blackboard site. */
function learnedLoginPages(): string[] {
  const learned = config.settings.login_pages;
  return learned && learned.site === blackboardBase() ? learned.hosts : [];
}

const loginPageText = document.querySelector<HTMLSpanElement>("#login-page-text")!;
const loginPageForget = document.querySelector<HTMLButtonElement>("#login-page-forget")!;

const loginPageLine = document.querySelector<HTMLParagraphElement>("#login-page-line")!;

/** The university's login page, read-only: learned ones with ✎ to forget
 *  them (universities do change them). */
function renderLoginPages(): void {
  const hosts = learnedLoginPages();
  loginPageLine.hidden = hosts.length === 0;
  loginPageText.textContent = hosts.length > 0 ? t().loginPageIs(hosts.join(", ")) : "";
  loginPageForget.hidden = hosts.length === 0;
}

loginPageForget.addEventListener("click", async () => {
  const hosts = learnedLoginPages().join(", ");
  const yes = await ask(t().loginPageForgetAsk(hosts), { title: t().loginPageEdit, kind: "info" });
  if (!yes) return;
  config.settings.login_pages = null;
  await saveConfig();
  renderLoginPages();
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function checkSession(): Promise<boolean> {
  return invoke<boolean>("blackboard_check_session", { baseUrl: blackboardBase() });
}

/** Shows the sign-in screen instead of the app. */
function showGate(message: string): void {
  // Sync and reminders keep running here: they only need the calendar link.
  appContent.hidden = true;
  signInGate.hidden = false;
  signInStatus.textContent = message;
}

/** Hides the sign-in screen and loads everything. */
/** Shows the app for whoever is signed in: if that's not the person whose
 *  data is loaded, switches to theirs first (switchAccount reloads the page). */
async function enterApp(): Promise<void> {
  if (!calendarOnly() && (await switchAccount())) return;
  showApp();
}

/** Puts the loaded data away under its owner and loads the signed-in
 *  person's (empty the first time), then reloads so nothing of the previous
 *  person stays in memory. True if it switched. The first sign-in after
 *  updating claims the data already here. */
async function switchAccount(): Promise<boolean> {
  const site = blackboardBase();
  const user = await invoke<{ id: string; user_name: string | null } | null>("blackboard_user_id", {
    baseUrl: site,
  }).catch(() => null);
  if (!user) return false;
  const key = `${site}|${user.id}`;
  if (config.account === key) {
    if (!config.account_name && user.user_name) {
      config.account_name = user.user_name;
      await saveConfig();
    }
    return false;
  }
  if (config.account === null && config.profiles[key]) {
    // Nobody loaded (after leaving calendar-link-only): bring theirs back.
    await loadProfile(key, user.user_name);
    location.reload();
    return true;
  }
  if (config.account === null) {
    // The data already here is this person's, and so are the downloads.
    config.account = key;
    config.account_name = user.user_name;
    if (user.user_name) {
      await invoke("downloads_move_to_user_folder", {
        user: user.user_name,
        courseNames: config.courses.map(displayName),
      }).catch(() => undefined);
    }
    await saveConfig();
    return false;
  }
  await loadProfile(key, user.user_name);
  location.reload();
  return true;
}

/** Using the app with only a calendar link (no Blackboard sign-in). */
function calendarOnly(): boolean {
  return config.account?.startsWith("calendar|") ?? false;
}

/** A calendar link's profile key (the link itself stays in the profile). */
function calendarKey(link: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < link.length; i++) {
    a = Math.imul(a ^ link.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ link.charCodeAt(link.length - 1 - i), 0x811c9dc5) >>> 0;
  }
  return `calendar|${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}`;
}

/** Puts the loaded person's data away under their key (if any) and loads
 *  `key`'s (empty if new; `key` null leaves nobody loaded), then saves
 *  without syncing. The caller reloads the page. */
async function loadProfile(key: string | null, name: string | null): Promise<void> {
  if (config.account !== null) {
    const current = {} as Record<string, unknown>;
    for (const field of PROFILE_FIELDS) current[field] = config[field];
    config.profiles[config.account] = current as Profile;
  }
  const next = (key !== null && config.profiles[key]) || emptyProfile();
  if (key !== null) delete config.profiles[key];
  Object.assign(config, next);
  config.account = key;
  config.account_name = name;
  stopDeviceSync(false);
  applyingSync = true; // no sync of the half-switched data
  try {
    await saveConfig();
  } finally {
    applyingSync = false;
  }
}

/** Other accounts with data put away on this device. */
function otherAccountsCount(): number {
  return Object.keys(config.profiles).length;
}

function showApp(): void {
  if (config.settings.signed_out) {
    config.settings.signed_out = false;
    void saveConfig();
  }
  signInGate.hidden = true;
  appContent.hidden = false;
  document.documentElement.classList.toggle("calendar-only-mode", calendarOnly());
  renderAll();
  void matchCourses();
  void syncCalendar();
  void startDeviceSync();
}

/** The "Check Blackboard" setting, or this device's default. */
function checkEvery(): CheckEvery {
  return config.settings.check_every ?? (isPhone ? "open" : "30");
}

/** Minutes between checks while the app is open, or null for none. */
function checkMinutes(): number | null {
  const every = checkEvery();
  return every === "open" || every === "manual" ? null : Number(every);
}

function startAutoSync(): void {
  stopAutoSync();
  const minutes = checkMinutes();
  if (minutes === null) return;
  autoSyncTimer = window.setInterval(() => {
    void syncCalendar();
  }, minutes * 60 * 1000);
}

/** Back in the app (phones pause timers in the background): check again if
 *  the last check is older than the chosen interval (5 min for "on opening"). */
function checkOnReturn(): void {
  if (checkEvery() === "manual" || appContent.hidden || !lastSynced) return;
  const minutes = checkMinutes() ?? 5;
  if (Date.now() - lastSynced.getTime() > minutes * 60 * 1000) void syncCalendar();
}
window.addEventListener("focus", checkOnReturn);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") checkOnReturn();
});

function stopAutoSync(): void {
  if (autoSyncTimer !== null) window.clearInterval(autoSyncTimer);
  autoSyncTimer = null;
}

/** Syncs now and then as often as Settings says, signed in to Blackboard or not:
 *  the calendar link is enough for deadlines and reminders. Started once at
 *  launch and kept running while the app is in the menu bar / tray. */
function startBackgroundWork(): void {
  // Signed out with an old calendar link saved: deadlines and reminders still
  // work from the link. Signed in, entering the app syncs from Blackboard.
  if (config.ics_url) void syncCalendar();
  else void ensureNotificationPermission();
  startAutoSync();
}

/** Shows either the username/password fields or the "signs in as …" line. */
/** True on phones: sign-in happens without a Blackboard window. */
let isPhone = false;

// A line under the sticky header once the page scrolls under it.
window.addEventListener(
  "scroll",
  () => document.querySelector(".app-header")?.classList.toggle("scrolled", window.scrollY > 4),
  { passive: true },
);

async function refreshSavedLogin(): Promise<void> {
  savedUsername = await invoke<string | null>("saved_login_username").catch(() => null);
  if (savedUsername === null) typingNewLogin = false;
  // A login saved before there were several: keep it as this site's account
  // (once: with a list already, the website may since have been changed).
  const site = blackboardBase();
  if (savedUsername && site && config.saved_accounts.length === 0) {
    await invoke("keep_saved_account", { site }).catch(() => {});
    await rememberAccount(site, savedUsername);
  }
  // Saved accounts: pick one. Otherwise (or "Use another account"): type.
  const picking = config.saved_accounts.length > 0 && !typingNewLogin;
  savedAccountsBox.hidden = !picking;
  signInTypeHint.hidden = picking;
  siteRow.hidden = picking;
  loginFields.hidden = picking;
  savedLogin.hidden = true;
  savedLoginText.textContent = "";
  savedAccountsBack.hidden = !(typingNewLogin && config.saved_accounts.length > 0);
  siteModeToggle.hidden = picking;
  syncSiteFields();
  renderSavedAccounts();
}

/** `automatic`: started by the app (at launch, or when the session ended)
 *  with a saved login. The Blackboard window then stays hidden unless the
 *  sign-in doesn't finish by itself within 20 seconds. */
async function signIn(automatic = false): Promise<void> {
  if (!savedAccountsBox.hidden && !savedAccountsList.querySelector("input:checked")) {
    signInStatus.textContent = t().pickAccount;
    return;
  }
  let baseUrl: string;
  try {
    baseUrl = new URL(blackboardUrlInput.value.trim()).origin;
  } catch {
    signInStatus.textContent = t().signInBadUrl;
    return;
  }
  if (baseUrl !== config.blackboard_url) {
    config.blackboard_url = baseUrl;
    await saveConfig();
  }

  signInButton.disabled = true;
  phoneWebSignInRow.hidden = true;
  try {
    if (await checkSession().catch(() => false)) {
      enterApp();
      return;
    }
    // A login typed now: saved in the Keychain if "Remember" is ticked,
    // otherwise used for this sign-in only.
    let oneTimeLogin: { username: string; password: string } | null = null;
    const username = loginUsername.value.trim();
    const password = loginPassword.value;
    if ((savedUsername === null || typingNewLogin) && username && password) {
      if (loginRemember.checked) {
        await invoke("save_login", { username, password, site: baseUrl });
        await rememberAccount(baseUrl, username);
        typingNewLogin = false;
        await refreshSavedLogin();
      } else {
        oneTimeLogin = { username, password };
      }
    }
    loginPassword.value = "";
    // Used once after signing in to make the sync key (saved logins are read in Rust).
    pendingSyncPassword = oneTimeLogin?.password ?? null;

    // Phones: the app signs in itself, no Blackboard window. Universities
    // that sign in on their own page get it shown in the app's window
    // (phoneWebSignIn), which comes back here when done.
    if (isPhone) {
      signInStatus.textContent = t().signingIn;
      if (savedUsername === null && oneTimeLogin === null) {
        // Nothing to fill in: you type it on the login page itself.
        await phoneWebSignIn(baseUrl, null, automatic);
        return;
      }
      if (learnedLoginPages().length > 0) {
        // This university signs in on its own page: straight there.
        await phoneWebSignIn(baseUrl, oneTimeLogin, automatic);
        return;
      }
      try {
        await invoke("blackboard_sign_in_direct", { baseUrl, login: oneTimeLogin });
        enterApp();
      } catch (err) {
        const code = String(err);
        // Blackboard's own form refused it: most universities (UCJC too)
        // sign in on their own page instead, so go there with the login,
        // which is then learned for next time.
        if (code === "OTHER_LOGIN_PAGE" || code === "WRONG_LOGIN") {
          await phoneWebSignIn(baseUrl, oneTimeLogin, automatic);
          return;
        }
        signInStatus.textContent = code === "NO_LOGIN" ? t().phoneNeedsLogin : t().phoneSignInFailed(code);
      }
      return;
    }

    const autofill = savedUsername !== null || oneTimeLogin !== null;
    let visible = !(automatic && autofill);

    await invoke("blackboard_open_sign_in", {
      baseUrl,
      login: oneTimeLogin,
      loginPages: learnedLoginPages(),
      fillPrompt: fillPrompt(),
      visible,
    });
    signInStatus.textContent = autofill ? t().signingIn : t().signInWaiting;

    // Check every 2 seconds, for up to 10 minutes, whether sign-in worked.
    for (let i = 0; i < 300; i++) {
      await sleep(2000);
      if (!visible && i === 10) {
        // Automatic sign-in didn't finish within 20 s: let the user see why.
        await invoke("blackboard_show_sign_in");
        visible = true;
        signInStatus.textContent = t().autoSignInFailed;
      }
      if (!(await invoke<boolean>("blackboard_sign_in_is_open"))) {
        signInStatus.textContent = t().signInWindowClosed;
        return;
      }
      if (await checkSession().catch(() => false)) {
        // The other sites this sign-in went through hold the login page: the
        // saved login may be filled there from now on.
        const pages = await invoke<string[]>("blackboard_sign_in_pages").catch(() => []);
        if (pages.length > 0) {
          config.settings.login_pages = { site: baseUrl, hosts: pages };
          await saveConfig();
        }
        await invoke("blackboard_close_sign_in");
        enterApp();
        return;
      }
    }
    signInStatus.textContent = t().signInTimeout;
  } catch (err) {
    signInStatus.textContent = t().signInOpenFailed(String(err));
  } finally {
    signInButton.disabled = false;
  }
}

/** Settings → Blackboard → Sign out: back to the sign-in screen. */
/** How the last phone web sign-in ended, read from the address the app came
 *  back to ("?signin=done" / "cancelled"); null if it didn't just happen. */
const phoneSignInOutcome = new URLSearchParams(location.search).get("signin");
if (phoneSignInOutcome) history.replaceState(null, "", location.pathname);

/** Phones, universities with their own login page: reuses a session left
 *  from last time, else shows the login page in the app's window. After a
 *  Cancel, an automatic sign-in doesn't open it again by itself. */
async function phoneWebSignIn(
  baseUrl: string,
  login: { username: string; password: string } | null,
  automatic: boolean,
): Promise<void> {
  if (await invoke<boolean>("blackboard_phone_resume", { baseUrl }).catch(() => false)) {
    enterApp();
    return;
  }
  if (automatic && phoneSignInOutcome === "cancelled") {
    signInStatus.textContent = t().phoneSignInCancelled;
    return;
  }
  signInStatus.textContent = t().phoneOpeningLoginPage;
  try {
    await invoke("blackboard_phone_web_sign_in", {
      baseUrl,
      login,
      loginPages: learnedLoginPages(),
      fillPrompt: fillPrompt(),
      barText: t().phoneSignInBar,
      cancelText: t().cancel,
    });
  } catch (err) {
    signInStatus.textContent = t().phoneSignInFailed(String(err));
  }
}

/** Back from a phone web sign-in that worked: learn the login page. */
async function learnPhoneLoginPages(): Promise<void> {
  if (phoneSignInOutcome !== "done") return;
  const pages = await invoke<string[]>("blackboard_sign_in_pages").catch(() => []);
  if (pages.length > 0) {
    config.settings.login_pages = { site: blackboardBase(), hosts: pages };
    await saveConfig();
  }
}

async function signOut(): Promise<void> {
  signOutStatus.textContent = "";
  try {
    await invoke("blackboard_sign_out");
    config.settings.signed_out = true;
    if (calendarOnly()) {
      // Put the calendar's data away; signing in brings the account's back.
      await loadProfile(null, null);
      location.reload();
      return;
    }
    stopDeviceSync();
    await saveConfig();
    closeSettings();
    showGate(t().signedOut);
  } catch (err) {
    signOutStatus.textContent = `${err}`;
  }
}

// --- Blackboard course matching ---------------------------------------------

function unmatchedCount(): number {
  return events.filter((e) => e.gradebookItemId && !courseForEvent(e)).length;
}

/** Replaces the course list with your Blackboard courses, keeping any
 *  professor/topics already typed in (matched by id, then by name). */
function applyBlackboardCourses(fetched: BlackboardCourse[]): void {
  const previous = config.courses;
  // A course new on this device (or back after being gone) starts from the
  // last synced name, colour and ticks, not empty: an empty one would count
  // as you clearing them and wipe them on your other devices.
  const synced = config.sync?.doc.prefs ?? {};
  const syncedName = (id: string): string | null => {
    const v = synced[`course_name:${id}`]?.value;
    return typeof v === "string" ? v : null;
  };
  const syncedColor = (id: string): number | null => {
    const v = synced[`course_color:${id}`]?.value;
    return typeof v === "number" && isColor(v) ? v : null;
  };
  const syncedInfo = (id: string): CourseInfo | null => {
    const v = synced[`course_info:${id}`]?.value;
    return isCourseInfo(v) ? v : null;
  };
  const syncedDates = (id: string): Record<string, string> | null => {
    const v = synced[`topic_dates:${id}`]?.value;
    return isTopicDates(v) ? v : null;
  };
  const syncedDone = (id: string): string[] => {
    const v = synced[`topics_done:${id}`]?.value;
    return Array.isArray(v) && v.every((d) => typeof d === "string") ? v : [];
  };
  config.courses = fetched.map((c) => {
    const old =
      previous.find((p) => p.id === c.id) ??
      previous.find((p) => normalizeName(p.name) === normalizeName(c.name));
    return {
      id: c.id,
      name: c.name,
      professor: old?.professor ?? null,
      topics: old?.topics ?? [],
      instructors: old?.instructors ?? [],
      color: old ? old.color : syncedColor(c.id),
      nickname: old ? old.nickname : syncedName(c.id),
      topics_done: old ? old.topics_done : syncedDone(c.id),
      info: old ? (old.info ?? null) : syncedInfo(c.id),
      topic_dates: old ? (old.topic_dates ?? null) : syncedDates(c.id),
      gradebook_item_ids: c.gradebook_item_ids,
      code: c.code,
      available: c.available,
    };
  });
}

/** Fetches your courses from Blackboard and matches deadlines to them.
 *  If the Blackboard session has ended, goes back to the sign-in screen. */
/** The professor to show: your own text if you typed one, else Blackboard's. */
function professorFor(course: Course): string | null {
  return course.professor ?? (course.instructors.length > 0 ? course.instructors.join(", ") : null);
}

/** Fetches professors and topics from Blackboard for the given courses, once
 *  per app start each, three at a time. Failures leave the old values. */
async function loadCourseDetails(courses: Course[]): Promise<void> {
  const queue = courses.filter((c) => !detailsLoaded.has(c.id));
  if (queue.length === 0) return;
  for (const c of queue) detailsLoaded.add(c.id);

  const worker = async () => {
    for (let course = queue.shift(); course; course = queue.shift()) {
      try {
        const details = await invoke<CourseDetails>("blackboard_course_details", {
          baseUrl: blackboardBase(),
          courseId: course.id,
        });
        course.instructors = details.instructors;
        course.topics = details.topics;
      } catch (err) {
        detailsLoaded.delete(course.id); // try again next time
        if (String(err) === "NOT_SIGNED_IN") return;
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  await saveConfig();
  renderAll();
}

async function matchCourses(): Promise<void> {
  if (matching || calendarOnly()) return;
  matching = true;
  try {
    const fetched = await invoke<BlackboardCourse[]>("blackboard_courses", {
      baseUrl: blackboardBase(),
    });
    applyBlackboardCourses(fetched);
    assignCourseColors();
    rebuildEvents(); // which deadlines are in a course that's off may have changed
    await saveConfig();
    renderAll();
    void loadCourseDetails(config.courses.filter(isShown));
    void syncUpdates();
    const left = unmatchedCount();
    matchStatus.textContent = left > 0 ? t().unmatched(left) : "";
  } catch (err) {
    if (String(err) === "NOT_SIGNED_IN") {
      showGate(t().sessionEnded);
      if (canSignInAutomatically()) void signIn(true);
    } else {
      matchStatus.textContent = t().coursesUpdateFailed(String(err));
    }
  } finally {
    matching = false;
  }
}

/** One deadline from Blackboard's calendar (see blackboard_deadlines). */
interface BlackboardDeadline {
  id: string;
  course_id: string | null;
  title: string;
  start: string | null;
}

/** Date ranges from 60 days ago to 240 days ahead, 30 days each
 *  (Blackboard limits how long one calendar request can be). */
function deadlineRanges(): [string, string][] {
  const day = 24 * 60 * 60 * 1000;
  const ranges: [string, string][] = [];
  for (let from = -60; from < 240; from += 30) {
    ranges.push([
      new Date(Date.now() + from * day).toISOString(),
      new Date(Date.now() + (from + 30) * day).toISOString(),
    ]);
  }
  return ranges;
}

/** Your deadlines, read from Blackboard's calendar while signed in. Ids
 *  match the old calendar feed's, so Done marks and reminders carry over. */
async function fetchDeadlines(): Promise<CalendarEvent[]> {
  const items = await invoke<BlackboardDeadline[]>("blackboard_deadlines", {
    baseUrl: blackboardBase(),
    ranges: deadlineRanges(),
  });
  const deadlines: CalendarEvent[] = [];
  for (const item of items) {
    if (!item.start) continue;
    deadlines.push({
      uid: `_blackboard.platform.gradebook2.GradableItem-${item.id}`,
      summary: item.title || "(untitled)",
      description: "",
      location: "",
      start: new Date(item.start),
      end: null,
      allDay: false,
      gradebookItemId: item.id,
      // Not item's "eventType": UCJC marks practicals as "Examen" too.
      courseId: item.course_id,
    });
  }
  return deadlines;
}

/** Deadlines from Blackboard; the old calendar link only as a backup
 *  (signed out, or Blackboard's calendar not answering). */
async function loadDeadlines(): Promise<CalendarEvent[]> {
  if (calendarOnly() && config.ics_url) {
    return parseIcs(await invoke<string>("fetch_text", { url: config.ics_url }));
  }
  try {
    return await fetchDeadlines();
  } catch (err) {
    if (!config.ics_url) throw err;
    const raw = await invoke<string>("fetch_text", { url: config.ics_url });
    return parseIcs(raw);
  }
}

async function syncCalendar(): Promise<void> {
  if (syncing) return;
  syncing = true;
  syncButton.disabled = true;
  syncStatus.textContent = t().syncing;
  try {
    feedEvents = await loadDeadlines();
    rebuildEvents();
    renderAll();
    await updateReminders();
    lastSynced = new Date();
    renderSyncStatus();
    // New deadlines that aren't in any course yet: ask Blackboard again
    // (which also checks for updates); otherwise just check for updates.
    if (unmatchedCount() > 0) void matchCourses();
    else void syncUpdates();
  } catch (err) {
    syncStatus.textContent =
      String(err) === "NOT_SIGNED_IN"
        ? t().signInToSync
        : String(err) === "SERVER_FULL"
          ? t().syncServerFull
          : t().syncFailed(String(err));
    syncStatus.title = "";
  } finally {
    syncing = false;
    syncButton.disabled = false;
  }
}

// --- Language ----------------------------------------------------------------

/** Applies the chosen (or the computer's) language everywhere, including the
 *  menu bar / tray menu. */
function applyLanguage(): void {
  const language = config.language ?? defaultLanguage();
  setLanguage(language);
  languageSelect.value = language;
  applyStaticText();
  renderSiteMode();
  renderPrivacyPolicy();
  if (isPhone) {
    // No Blackboard window on phones: the app signs in itself.
    document.querySelector('[data-i18n="signInTypeHint"]')!.textContent = t().phoneSignInTypeHint;
    document.querySelector('[data-i18n="rememberLogin"]')!.textContent = t().rememberLoginPhone;
    // Where the login is kept: behind the ?, as it differs by phone.
    rememberHelp.hidden = false;
    rememberWhere.textContent = /Android/i.test(navigator.userAgent) ? t().rememberWhereAndroid : t().rememberWhereIphone;
  }
  renderSyncStatus();
  renderAll();
  void invoke("set_tray_labels", {
    labels: {
      open: t().trayOpen,
      add: t().trayAdd,
      sync: t().traySync,
      login: t().trayLogin,
      quit: t().trayQuit,
    },
  }).catch(() => {
    // No tray on this platform: nothing to relabel.
  });
}

function renderSyncStatus(): void {
  if (!lastSynced) return;
  syncStatus.textContent = t().synced(formatTime(lastSynced));
  syncStatus.title = t().syncedDetail(feedEvents.length, checkMinutes());
}

// --- Dates -------------------------------------------------------------------

function formatTime(date: Date): string {
  return date.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
}

/** "Thu 10 Dec" / "jue, 10 dic" (adds the year only if it isn't this year). */
function formatDay(date: Date): string {
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(locale(), {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** dd/mm, no weekday or year (deadline cards on phones). */
function shortDay(date: Date): string {
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}`;
}

function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

/** All-day items are overdue once their day has passed; timed ones once their time has. */
function isOverdue(event: CalendarEvent): boolean {
  return event.allDay ? event.start < startOfToday() : event.start < new Date();
}

type Group = "overdue" | "today" | "tomorrow" | "week" | "later";

function groupOf(event: CalendarEvent): Group {
  const today = startOfToday();
  if (isOverdue(event)) return "overdue";
  if (event.start < addDays(today, 1)) return "today";
  if (event.start < addDays(today, 2)) return "tomorrow";
  if (event.start < addDays(today, 7)) return "week";
  return "later";
}

function groupTitle(group: Group): string {
  const titles: Record<Group, string> = {
    overdue: t().groupOverdue,
    today: t().groupToday,
    tomorrow: t().groupTomorrow,
    week: t().groupWeek,
    later: t().groupLater,
  };
  return titles[group];
}

/** Under Today / Tomorrow only the time is needed; elsewhere the day too. */
function formatDue(event: CalendarEvent, group: Group | null, short = false): string {
  const timeOnly = group === "today" || group === "tomorrow";
  const day = short ? shortDay(event.start) : formatDay(event.start);
  if (event.allDay) return timeOnly ? t().allDay : day;
  const time = formatTime(event.start);
  return timeOnly ? time : `${day}, ${time}`;
}

// --- Dashboard ---------------------------------------------------------------

/** `group` is null for rows in "Past deadlines". */
/** Deadlines whose row is opened up (course, notes, ✎); the rest are one line. */
const expandedRows = new Set<string>();

function renderAssignmentRow(event: CalendarEvent, group: Group | null): HTMLDivElement {
  const done = isDone(event);
  const row = document.createElement("div");
  row.className = "assignment";
  // One line (title cut with "…", date and Done on the right) until tapped;
  // tapping opens the course line, notes and ✎, and tapping again closes it.
  // Only rows with something to open (a course, your own item's notes and ✎)
  // open; the rest stay one line (calendar link only, no course matched).
  const course = courseForEvent(event);
  const hasDetails = course !== undefined || Boolean(event.ownId);
  const expanded = hasDetails && expandedRows.has(event.uid);
  row.classList.toggle("compact", !expanded);
  if (hasDetails) {
    row.tabIndex = 0;
    row.setAttribute("aria-expanded", String(expanded));
    row.title = expanded ? "" : t().rowDetailsHint;
  }
  const toggleRow = () => {
    if (!hasDetails) return;
    const open = !expandedRows.has(event.uid);
    if (open) expandedRows.add(event.uid);
    else expandedRows.delete(event.uid);
    row.classList.toggle("compact", !open);
    row.setAttribute("aria-expanded", String(open));
    row.title = open ? "" : t().rowDetailsHint;
  };
  row.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("button, a, input")) return;
    toggleRow();
  });
  row.addEventListener("keydown", (e) => {
    if (e.target !== row || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    toggleRow();
  });
  if (done) row.classList.add("done");
  else if (group === "overdue") row.classList.add("overdue");
  else if (group === "today") row.classList.add("today");

  if (course) row.style.setProperty("--course-color", courseColor(course));

  const left = document.createElement("div");
  left.className = "left";
  const title = document.createElement("div");
  title.className = "title";
  if (event.exam) {
    const badge = document.createElement("span");
    badge.className = "exam-badge";
    badge.textContent = t().examBadge;
    title.appendChild(badge);
  }
  title.append(event.summary);
  if (event.ownId) title.title = t().ownBadgeHint;
  left.appendChild(title);

  // Notes and the course line: under the title and the date/buttons, using
  // the card's full width.
  const details = document.createElement("div");
  details.className = "details";
  if (event.ownId && event.description) {
    const notes = document.createElement("div");
    notes.className = "notes";
    notes.textContent = event.description;
    details.appendChild(notes);
  }

  if (course) {
    const courseLine = document.createElement("div");
    courseLine.className = "course";
    const dot = document.createElement("span");
    dot.className = "course-dot";
    const prof = professorFor(course);
    courseLine.append(dot, prof ? `${displayName(course)} · ${prof}` : displayName(course));
    details.appendChild(courseLine);
  }

  const due = document.createElement("div");
  due.className = "due";
  // Phones: dd/mm on a closed card, so the title has room; the full date
  // once it's opened.
  const dueLong = document.createElement("span");
  dueLong.className = "due-long";
  dueLong.textContent = formatDue(event, group);
  const dueShort = document.createElement("span");
  dueShort.className = "due-short";
  dueShort.textContent = formatDue(event, group, true);
  due.append(dueLong, dueShort);

  const doneButton = document.createElement("button");
  doneButton.type = "button";
  doneButton.className = "done-button";
  doneButton.textContent = done ? t().undo : t().done;
  doneButton.addEventListener("click", () => {
    void toggleDone(event);
  });

  const right = document.createElement("div");
  right.className = "right";
  right.appendChild(due);
  const own = event.ownId ? config.own_items.find((i) => i.id === event.ownId) : undefined;
  if (own) {
    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "edit-button";
    // Feather's pencil (the ✎ character was tiny on phones).
    editButton.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>';
    editButton.title = t().editItem;
    editButton.setAttribute("aria-label", t().editItem);
    // Looked up on click: a sync may have swapped in a fresh copy since this row was drawn.
    editButton.addEventListener("click", () =>
      openItemDialog(config.own_items.find((i) => i.id === own.id) ?? own),
    );
    right.appendChild(editButton);
  }
  right.appendChild(doneButton);

  row.appendChild(left);
  row.appendChild(right);
  if (details.childElementCount > 0) row.appendChild(details);
  return row;
}

function renderAssignments(): void {
  assignmentsList.innerHTML = "";

  if (events.length === 0) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = lastSynced ? t().nothingYet : t().noCalendarYet;
    assignmentsList.appendChild(empty);
    return;
  }

  // Filter banner, when a course is selected in the Courses panel.
  const selected = config.courses.find((c) => c.id === selectedCourseId);
  if (selected) {
    const banner = document.createElement("div");
    banner.className = "filter-banner";
    banner.style.setProperty("--course-color", courseColor(selected));
    const label = document.createElement("span");
    const dot = document.createElement("span");
    dot.className = "course-dot";
    label.append(dot, t().showingOnly(displayName(selected)));
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "link-button";
    clear.textContent = t().showAll;
    clear.addEventListener("click", () => {
      selectedCourseId = null;
      renderAll();
    });
    banner.append(label, clear);
    assignmentsList.appendChild(banner);
  }

  if (currentView() !== "list") {
    renderCalendar(currentView() as "week" | "month");
    return;
  }

  // Main list: not done, and either upcoming or missed in the last OVERDUE_DAYS,
  // under Overdue / Today / Tomorrow / Next 7 days / Later headings.
  const cutoff = addDays(startOfToday(), -OVERDUE_DAYS);
  const active = events.filter((e) => !isDone(e) && e.start >= cutoff && matchesFilter(e));

  if (active.length === 0) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = t().nothingDue;
    assignmentsList.appendChild(empty);
  }
  const groups: Group[] = ["overdue", "today", "tomorrow", "week", "later"];
  for (const group of groups) {
    const items = active.filter((e) => groupOf(e) === group);
    if (items.length === 0) continue;
    const heading = document.createElement("h3");
    heading.className = `group-heading group-${group}`;
    heading.textContent = groupTitle(group);
    assignmentsList.appendChild(heading);
    for (const event of items) assignmentsList.appendChild(renderAssignmentRow(event, group));
  }

  // Done items move here, newest first, so they can be undone.
  const doneEvents = events
    .filter((e) => isDone(e) && matchesFilter(e))
    .sort((a, b) => b.start.getTime() - a.start.getTime());
  if (doneEvents.length > 0) {
    const past = document.createElement("details");
    past.className = "past-deadlines";
    past.open = pastOpen;
    past.addEventListener("toggle", () => {
      pastOpen = past.open;
    });
    const summary = document.createElement("summary");
    summary.textContent = t().pastDeadlines(doneEvents.length);
    past.appendChild(summary);
    for (const event of doneEvents) past.appendChild(renderAssignmentRow(event, null));
    assignmentsList.appendChild(past);
  }
}

// --- Week and month views ---------------------------------------------------
//
// The same deadlines as the list (course filter included, done ones faded),
// laid out on a calendar. Weeks start on Monday. Clicking a day lists its
// deadlines under the calendar, with their Done buttons.

function currentView(): UpcomingView {
  return config.upcoming_view ?? "list";
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  );
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** The Monday on or before `date`. */
function startOfWeek(date: Date): Date {
  const day = startOfDay(date);
  return addDays(day, -((day.getDay() + 6) % 7));
}

/** Where the view starts for a given day: its month's 1st, or its week's Monday. */
function anchorFor(view: "week" | "month", day: Date): Date {
  return view === "month" ? new Date(day.getFullYear(), day.getMonth(), 1) : startOfWeek(day);
}

function eventsOn(day: Date): CalendarEvent[] {
  return events
    .filter((e) => matchesFilter(e) && sameDay(e.start, day))
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.getTime() - b.start.getTime());
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function calendarTitle(view: "week" | "month", anchor: Date): string {
  if (view === "month") {
    return capitalize(anchor.toLocaleDateString(locale(), { month: "long", year: "numeric" }));
  }
  const end = addDays(anchor, 6);
  const short = (d: Date) => d.toLocaleDateString(locale(), { day: "numeric", month: "short" });
  return `${short(anchor)} – ${short(end)} ${end.getFullYear()}`;
}

function renderCalendarNav(view: "week" | "month", anchor: Date): HTMLDivElement {
  const nav = document.createElement("div");
  nav.className = "calendar-nav";
  const button = (label: string, title: string, onClick: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "calendar-nav-button";
    b.textContent = label;
    b.title = title;
    b.addEventListener("click", onClick);
    return b;
  };
  const step = (direction: number) => () => {
    calendarAnchor =
      view === "month"
        ? new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1)
        : addDays(anchor, 7 * direction);
    renderAssignments();
  };
  const title = document.createElement("span");
  title.className = "calendar-title";
  title.textContent = calendarTitle(view, anchor);
  const today = button(t().todayButton, t().todayButton, () => {
    selectedDay = startOfToday();
    calendarAnchor = anchorFor(view, selectedDay);
    renderAssignments();
  });
  today.classList.add("today-button");
  nav.append(button("‹", t().previous, step(-1)), title, button("›", t().next, step(1)), today);
  return nav;
}

/** A short coloured label for one deadline inside a day. */
function renderChip(event: CalendarEvent, withTime: boolean): HTMLDivElement {
  const chip = document.createElement("div");
  chip.className = "chip";
  const course = courseForEvent(event);
  if (course) chip.style.setProperty("--course-color", courseColor(course));
  if (isDone(event)) chip.classList.add("done");
  else if (isOverdue(event)) chip.classList.add("overdue");
  const time = withTime && !event.allDay ? `${formatTime(event.start)} ` : "";
  const exam = event.exam ? `${t().examBadge}: ` : "";
  chip.textContent = `${time}${exam}${event.summary}`;
  if (event.exam) chip.classList.add("exam");
  chip.title = course ? `${event.summary} — ${displayName(course)}` : event.summary;
  return chip;
}

function renderDayCell(day: Date, view: "week" | "month", inMonth: boolean): HTMLDivElement {
  const cell = document.createElement("div");
  cell.className = "day";
  if (!inMonth) cell.classList.add("outside");
  if (sameDay(day, startOfToday())) cell.classList.add("is-today");
  if (selectedDay && sameDay(day, selectedDay)) cell.classList.add("selected");

  const number = document.createElement("div");
  number.className = "day-number";
  number.textContent =
    view === "week"
      ? capitalize(day.toLocaleDateString(locale(), { weekday: "short", day: "numeric" }))
      : String(day.getDate());
  cell.appendChild(number);

  const dayEvents = eventsOn(day);
  const max = view === "month" ? 3 : dayEvents.length;
  for (const event of dayEvents.slice(0, max)) cell.appendChild(renderChip(event, view === "week"));
  if (dayEvents.length > max) {
    const more = document.createElement("div");
    more.className = "more";
    // Narrow screens only have room for "+2".
    more.textContent = window.matchMedia("(max-width: 600px)").matches
      ? `+${dayEvents.length - max}`
      : t().moreCount(dayEvents.length - max);
    cell.appendChild(more);
  }
  cell.addEventListener("click", () => {
    selectedDay = selectedDay && sameDay(selectedDay, day) ? null : day;
    renderAssignments();
  });
  return cell;
}

function renderCalendar(view: "week" | "month"): void {
  if (!calendarAnchor) calendarAnchor = anchorFor(view, selectedDay ?? startOfToday());
  const anchor = calendarAnchor;
  assignmentsList.appendChild(renderCalendarNav(view, anchor));

  const grid = document.createElement("div");
  grid.className = `calendar calendar-${view}`;
  if (view === "month") {
    // Weekday names, Monday first.
    const monday = startOfWeek(anchor);
    for (let i = 0; i < 7; i++) {
      const name = document.createElement("div");
      name.className = "weekday";
      name.textContent = capitalize(
        addDays(monday, i).toLocaleDateString(locale(), { weekday: "short" }),
      );
      grid.appendChild(name);
    }
    // Whole weeks from the one containing the 1st to the one containing the last day.
    const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
    for (let day = monday; day <= last || day.getDay() !== 1; day = addDays(day, 1)) {
      grid.appendChild(renderDayCell(day, view, day.getMonth() === anchor.getMonth()));
    }
  } else {
    for (let i = 0; i < 7; i++) grid.appendChild(renderDayCell(addDays(anchor, i), view, true));
  }
  assignmentsList.appendChild(grid);

  // The clicked day's deadlines, with Done buttons.
  if (selectedDay) {
    const heading = document.createElement("h3");
    heading.className = "group-heading";
    heading.textContent = capitalize(formatDay(selectedDay));
    assignmentsList.appendChild(heading);
    const dayEvents = eventsOn(selectedDay);
    if (dayEvents.length === 0) {
      const empty = document.createElement("p");
      empty.className = "hint";
      empty.textContent = t().nothingThisDay;
      assignmentsList.appendChild(empty);
    }
    for (const event of dayEvents) {
      const group = isDone(event) ? null : groupOf(event);
      assignmentsList.appendChild(renderAssignmentRow(event, group));
    }
  }
}

function renderViewSwitch(): void {
  for (const button of viewButtons) {
    button.classList.toggle("active", button.dataset.view === currentView());
    button.setAttribute("aria-pressed", String(button.dataset.view === currentView()));
  }
}

// --- Your own assignments and exams ---------------------------------------------
//
// Items that aren't on Blackboard, kept in the settings file. They're turned
// into calendar events so the list, calendar, Done, reminders and the course
// filter treat them like Blackboard deadlines.

function ownItemToEvent(item: OwnItem): CalendarEvent {
  const [year, month, day] = item.date.split("-").map(Number);
  const [hours, minutes] = (item.time ?? "00:00").split(":").map(Number);
  return {
    uid: `own|${item.id}`,
    summary: item.title,
    description: item.notes,
    location: "",
    start: new Date(year, month - 1, day, hours, minutes),
    end: null,
    allDay: item.time === null,
    gradebookItemId: null,
    ownId: item.id,
    courseId: item.course_id,
    exam: item.kind === "exam",
  };
}

function rebuildEvents(): void {
  allEvents = [...feedEvents, ...config.own_items.map(ownItemToEvent)].sort(
    (a, b) => a.start.getTime() - b.start.getTime(),
  );
  // Courses you turned off (or past ones): their deadlines aren't shown or reminded.
  events = allEvents.filter((e) => {
    const course = courseForEvent(e);
    return !course || isShown(course);
  });
}

/** Deadlines still ahead (not Done) in courses you turned off. */
function hiddenUpcomingCount(): number {
  const now = new Date();
  return allEvents.filter((e) => {
    const course = courseForEvent(e);
    return course && !isShown(course) && !isDone(e) && e.start >= now;
  }).length;
}

/** The name to show: your own for it, else Blackboard's. */
function displayName(course: Course): string {
  return course.nickname?.trim() || course.name;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** "YYYY-MM-DD", how own items store their date. */
function isoDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

// The form shows dates as dd/mm/yyyy and times as 24-hour hh:mm, whatever the
// computer's region: the browser's own date/time boxes follow the system
// (mm/dd/yyyy and AM/PM on a US-English Mac).

/** "2027-03-05" -> "05/03/2027" */
function isoToDmy(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

/** "5/3/2027", "05-03-27", "5.3.2027" -> "2027-03-05"; null if it isn't a real date. */
function dmyToIso(text: string): string | null {
  const match = text.trim().match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})$/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return isoDate(date);
}

/** "9", "9:30", "0930", "9.30", "14h" -> "09:00" / "09:30" / "14:00"; "" -> null;
 *  undefined if it isn't a valid time. */
function parseTime(text: string): string | null | undefined {
  const value = text.trim().toLowerCase().replace(/h$/, "");
  if (value === "") return null;
  const match = value.match(/^(\d{1,2})(?:[:.]?(\d{2}))?$/);
  if (!match) return undefined;
  const hours = Number(match[1]);
  const minutes = Number(match[2] ?? "0");
  if (hours > 23 || minutes > 59) return undefined;
  return `${pad2(hours)}:${pad2(minutes)}`;
}

function fillCourseOptions(current: string | null): void {
  itemCourse.innerHTML = "";
  const none = document.createElement("option");
  none.value = "";
  none.textContent = t().noCourse;
  itemCourse.appendChild(none);
  // Current courses, plus the item's own course if it has since become past.
  const courses = config.courses.filter((c) => isShown(c) || c.id === current);
  for (const course of courses.sort((a, b) => displayName(a).localeCompare(displayName(b)))) {
    const option = document.createElement("option");
    option.value = course.id;
    option.textContent = displayName(course);
    itemCourse.appendChild(option);
  }
  itemCourse.value = current ?? "";
}

function openDatePicker(): void {
  const iso = dmyToIso(itemDate.value);
  const shown = iso ? new Date(`${iso}T00:00`) : startOfToday();
  pickerMonth = new Date(shown.getFullYear(), shown.getMonth(), 1);
  itemDatePopup.hidden = false;
  renderDatePicker();
}

function closeDatePicker(): void {
  itemDatePopup.hidden = true;
}

function renderDatePicker(): void {
  itemDatePopup.innerHTML = "";
  const chosen = dmyToIso(itemDate.value);

  const nav = document.createElement("div");
  nav.className = "mini-nav";
  const step = (label: string, title: string, months: number) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.title = title;
    b.addEventListener("click", () => {
      pickerMonth = new Date(pickerMonth.getFullYear(), pickerMonth.getMonth() + months, 1);
      renderDatePicker();
    });
    return b;
  };
  const title = document.createElement("span");
  title.textContent = capitalize(
    pickerMonth.toLocaleDateString(locale(), { month: "long", year: "numeric" }),
  );
  nav.append(step("‹", t().previous, -1), title, step("›", t().next, 1));
  itemDatePopup.appendChild(nav);

  const grid = document.createElement("div");
  grid.className = "mini-grid";
  const monday = startOfWeek(pickerMonth);
  for (let i = 0; i < 7; i++) {
    const name = document.createElement("span");
    name.className = "mini-weekday";
    name.textContent = capitalize(
      addDays(monday, i).toLocaleDateString(locale(), { weekday: "narrow" }),
    );
    grid.appendChild(name);
  }
  const last = new Date(pickerMonth.getFullYear(), pickerMonth.getMonth() + 1, 0);
  for (let day = monday; day <= last || day.getDay() !== 1; day = addDays(day, 1)) {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "mini-day";
    cell.textContent = String(day.getDate());
    if (day.getMonth() !== pickerMonth.getMonth()) cell.classList.add("outside");
    if (sameDay(day, startOfToday())) cell.classList.add("is-today");
    if (chosen === isoDate(day)) cell.classList.add("chosen");
    const picked = day;
    cell.addEventListener("click", () => {
      itemDate.value = isoToDmy(isoDate(picked));
      itemDate.setCustomValidity("");
      closeDatePicker();
    });
    grid.appendChild(cell);
  }
  itemDatePopup.appendChild(grid);
}

/** Opens the form, empty for a new item or filled in to edit `item`. */
function openItemDialog(item: OwnItem | null): void {
  editingItem = item;
  itemDialogTitle.textContent = item ? t().editItemTitle : t().addItemTitle;
  itemTitle.value = item?.title ?? "";
  itemType.value = item?.kind ?? "assignment";
  fillCourseOptions(item ? item.course_id : selectedCourseId);
  itemDate.value = isoToDmy(item?.date ?? isoDate(selectedDay ?? startOfToday()));
  itemDate.setCustomValidity("");
  itemTime.setCustomValidity("");
  closeDatePicker();
  itemTime.value = item?.time ?? "";
  itemNotes.value = item?.notes ?? "";
  itemDelete.hidden = item === null;
  itemDelete.textContent = t().deleteItem;
  itemDelete.dataset.armed = "";
  itemDialog.showModal();
  itemTitle.focus();
}

async function saveOwnItems(): Promise<void> {
  rebuildEvents();
  await saveConfig();
  renderAll();
  await updateReminders();
}

// --- Courses ---------------------------------------------------------------

function upcomingCount(course: Course): number {
  const today = startOfToday();
  return events.filter((e) => !isDone(e) && e.start >= today && courseForEvent(e)?.id === course.id)
    .length;
}

/** "2026-27" from September 2026 to August 2027. */
function currentAcademicYear(): { label: string; start: Date } {
  const now = new Date();
  const startYear = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
  const end = String((startYear + 1) % 100).padStart(2, "0");
  return { label: `${startYear}-${end}`, start: new Date(startYear, 8, 1) };
}

/** Current = this academic year's course. UCJC course codes start with the
 *  year ("2026-27_..."); without one, a course counts as current if it has a
 *  deadline since September. Courses Blackboard marks unavailable are past. */
function isCurrentCourse(course: Course): boolean {
  if (course.available === "No" || course.available === "Disabled") return false;
  const year = currentAcademicYear();
  const match = course.code?.match(/^(\d{4})-(\d{2})/);
  if (match) return `${match[1]}-${match[2]}` === year.label;
  return allEvents.some((e) => courseForEvent(e)?.id === course.id && e.start >= year.start);
}

/** Whether a course goes in the main list: your manual choice (⋯ menu)
 *  if you made one, otherwise the automatic current/past guess. */
function isShown(course: Course): boolean {
  if (config.shown_course_ids.includes(course.id)) return true;
  if (config.hidden_course_ids.includes(course.id)) return false;
  return isCurrentCourse(course);
}

/** Moves a course to the main list (show) or to past courses (hide). */
async function setShown(course: Course, shown: boolean): Promise<void> {
  config.shown_course_ids = config.shown_course_ids.filter((id) => id !== course.id);
  config.hidden_course_ids = config.hidden_course_ids.filter((id) => id !== course.id);
  // Only record a choice that differs from the automatic one.
  if (shown !== isCurrentCourse(course)) {
    (shown ? config.shown_course_ids : config.hidden_course_ids).push(course.id);
  }
  if (!shown && selectedCourseId === course.id) selectedCourseId = null;
  rebuildEvents();
  await saveConfig();
  renderAll();
  void updateReminders();
  if (shown) void loadCourseDetails([course]);
}

/** Closes any open "⋯" course menu. */
function closeCourseMenus(): void {
  document.querySelectorAll(".course-menu").forEach((menu) => menu.remove());
}

/** The "⋯" button at the top right of a course, with Hide / Show course. */
function renderCourseMenuButton(course: Course): HTMLDivElement {
  const wrapper = document.createElement("div");
  wrapper.className = "course-menu-wrapper";

  const button = document.createElement("button");
  button.type = "button";
  button.className = "course-menu-button";
  button.textContent = "⋯";
  button.title = t().more;
  button.setAttribute("aria-label", t().moreFor(displayName(course)));
  button.addEventListener("click", (e) => {
    e.stopPropagation(); // don't also filter by this course
    const wasOpen = wrapper.querySelector(".course-menu") !== null;
    closeCourseMenus();
    if (wasOpen) return;

    const menu = document.createElement("div");
    menu.className = "course-menu";
    // Show only this course's deadlines (and updates) on the main page.
    const filter = document.createElement("button");
    filter.type = "button";
    const filtered = selectedCourseId === course.id;
    filter.textContent = filtered ? t().courseUnfilter : t().courseFilter;
    filter.addEventListener("click", (event) => {
      event.stopPropagation();
      closeCourseMenus();
      selectedCourseId = filtered ? null : course.id;
      renderAll();
    });
    menu.appendChild(filter);
    const item = document.createElement("button");
    item.type = "button";
    const shown = isShown(course);
    item.textContent = shown ? t().hideCourse : t().showCourse;
    item.addEventListener("click", (event) => {
      event.stopPropagation();
      closeCourseMenus();
      void setShown(course, !shown);
    });
    menu.appendChild(item);
    wrapper.appendChild(menu);
  });
  wrapper.appendChild(button);
  return wrapper;
}

// --- Course colours ----------------------------------------------------------

/** Course colours, by the index saved in each course (and synced). Indexes
 *  never change meaning: retired colours stay as null, so a course on one gets
 *  a new colour instead of silently turning into another. The red is a coral,
 *  apart from the crimson "overdue" label. */
const COURSE_COLORS: (string | null)[] = [
  "#0a84ff", // 0 blue
  "#30a46c", // 1 green
  "#f76b15", // 2 orange
  "#8e4ec6", // 3 purple
  null, // 4 teal (retired: too close to green)
  "#d6409f", // 5 pink
  "#e2a336", // 6 yellow
  null, // 7 indigo (retired: too close to blue)
  null, // 8 cyan (retired: too close to teal)
  null, // 9 bronze (retired)
  null, // 10 violet (retired: too close to purple)
  "#e5484d", // 11 red
  "#7cb518", // 12 lime
];

/** The colours in rainbow order, as the picker shows them. */
const COLOR_ORDER = [0, 1, 12, 6, 2, 11, 5, 3];

function isColor(index: number | null): index is number {
  return index !== null && typeof COURSE_COLORS[index] === "string";
}

/** Gives each course without a (current) colour the least-used one, so the
 *  courses you see differ as much as possible. Returns true if any changed. */
function assignCourseColors(): boolean {
  const used = new Map<number, number>(COLOR_ORDER.map((i) => [i, 0]));
  for (const c of config.courses) {
    if (isColor(c.color) && isShown(c)) used.set(c.color, used.get(c.color)! + 1);
  }
  let changed = false;
  for (const c of config.courses) {
    if (isColor(c.color)) continue;
    const least = COLOR_ORDER.reduce((best, i) => (used.get(i)! < used.get(best)! ? i : best));
    c.color = least;
    if (isShown(c)) used.set(least, used.get(least)! + 1);
    changed = true;
  }
  return changed;
}

function courseColor(course: Course): string {
  return isColor(course.color) ? COURSE_COLORS[course.color]! : COURSE_COLORS[0]!;
}

function renderCourseEntry(course: Course, past: boolean): HTMLDivElement {
  const entry = document.createElement("div");
  entry.className = "course-entry";
  entry.style.setProperty("--course-color", courseColor(course));
  if (past) entry.classList.add("past-course");
  if (course.id === selectedCourseId) entry.classList.add("selected");
  entry.title = t().courseOpenHint;
  entry.addEventListener("click", () => openCoursePage(course.id));

  const header = document.createElement("div");
  header.className = "course-header";
  const name = document.createElement("div");
  name.className = "name";
  name.textContent = displayName(course);
  const count = document.createElement("div");
  count.className = "count";
  const n = upcomingCount(course);
  count.textContent = n === 0 ? t().nothingDueShort : t().upcomingCount(n);
  const headerRight = document.createElement("div");
  headerRight.className = "course-header-right";
  headerRight.append(count, renderCourseMenuButton(course));
  const progress = topicProgress(course);
  if (progress !== null) {
    // How many of the course's topics you've ticked off.
    const percent = document.createElement("span");
    percent.className = "topic-progress";
    percent.textContent = `${progress} %`;
    percent.title = t().topicProgressTitle;
    name.append(" ", percent);
  }
  if (courseHasNewFiles(course)) {
    const dot = document.createElement("span");
    dot.className = "new-dot";
    dot.title = t().newFilesOnBlackboard;
    dot.setAttribute("aria-label", t().newFilesOnBlackboard);
    name.append(" ", dot);
  }
  header.append(name, headerRight);
  entry.appendChild(header);

  // The professor and the topics are edited on the course's page.
  const professor = professorFor(course);
  if (professor) {
    const line = document.createElement("div");
    line.className = "hint course-professor";
    line.textContent = professor;
    entry.appendChild(line);
  }
  return entry;
}

/** A course's topics, each with a tick box, its description and the date
 *  it was covered in class. */
function renderTopicList(course: Course): HTMLOListElement {
  {
    const list = document.createElement("ol");
    for (const topic of course.topics) {
      const item = document.createElement("li");
      const done = course.topics_done.includes(topic.title);
      item.classList.toggle("topic-done", done);
      // Tick a topic off once you've studied it.
      const label = document.createElement("label");
      label.className = "topic-check";
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = done;
      check.addEventListener("change", async () => {
        course.topics_done = check.checked
          ? [...course.topics_done.filter((d) => d !== topic.title), topic.title]
          : course.topics_done.filter((d) => d !== topic.title);
        await saveConfig();
        renderAll();
      });
      // The title opens/closes the description (the checkbox alone ticks it).
      const text = document.createElement("span");
      text.className = "topic-name";
      text.textContent = topic.title;
      label.append(check);
      label.addEventListener("click", (e) => {
        if (e.target !== check) e.preventDefault();
      });
      const key = downloadKey(course, topic);
      // A date of your choosing (covered in class, to review, planned…; synced).
      const row = document.createElement("div");
      row.className = "topic-row";
      const date = document.createElement("input");
      date.type = "date";
      date.className = "topic-date";
      date.setAttribute("aria-label", t().topicDate(topic.title));
      date.value = course.topic_dates?.[topic.title] ?? "";
      // Phones show an empty date box as blank: a calendar icon stands in.
      const dateWrap = document.createElement("span");
      dateWrap.className = "topic-date-wrap";
      dateWrap.classList.toggle("empty", !date.value);
      // Calendar: Feather "calendar" icon (MIT licence, feathericons.com).
      dateWrap.innerHTML =
        '<svg class="topic-date-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>';
      dateWrap.prepend(date);
      // Reset in the phone's date picker empties the box: close the picker too.
      date.addEventListener("input", () => {
        if (!date.value) date.blur();
      });
      date.addEventListener("change", async () => {
        dateWrap.classList.toggle("empty", !date.value);
        if (!date.value) date.blur();
        const dates = { ...(course.topic_dates ?? {}) };
        if (date.value) dates[topic.title] = date.value;
        else delete dates[topic.title];
        course.topic_dates = Object.keys(dates).length > 0 ? dates : null;
        await saveConfig();
      });
      // Title and description on the left, so the text stops before the date.
      const main = document.createElement("div");
      main.className = "topic-main";
      const head = document.createElement("div");
      head.className = "topic-title";
      head.append(label, text);
      main.appendChild(head);
      // Opened by the title: the description and the topic's files.
      const extra = document.createElement("div");
      extra.className = "topic-extra";
      extra.hidden = !openTopics.has(key);
      if (topic.description) {
        const description = document.createElement("div");
        description.className = "topic-description";
        description.textContent = topic.description;
        extra.appendChild(description);
      }
      const filesList = document.createElement("ul");
      filesList.className = "topic-files";
      extra.appendChild(filesList);
      const count = document.createElement("span");
      count.className = "topic-file-count";
      head.appendChild(count);
      let toggleable = false;
      const setToggleable = (yes: boolean) => {
        toggleable = yes;
        text.classList.toggle("has-description", yes);
        if (yes) {
          text.tabIndex = 0;
          text.setAttribute("role", "button");
          text.setAttribute("aria-expanded", String(openTopics.has(key)));
        } else {
          text.removeAttribute("tabindex");
          text.removeAttribute("role");
          text.removeAttribute("aria-expanded");
        }
      };
      const toggle = () => {
        if (!toggleable) return;
        const opening = !openTopics.has(key);
        if (opening) openTopics.add(key);
        else openTopics.delete(key);
        extra.hidden = !opening;
        text.setAttribute("aria-expanded", String(opening));
      };
      text.addEventListener("click", toggle);
      text.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        toggle();
      });
      setToggleable(Boolean(topic.description));
      const refreshFiles = () =>
        renderTopicFiles(course, topic, filesList, count, (n) => setToggleable(Boolean(topic.description) || n > 0));
      topicFileRefreshers.set(key, refreshFiles);
      void refreshFiles();
      // Its files: a download icon beside the date (into the course's folder).
      const { button: download, status } = downloadControls(course, topic);
      main.appendChild(status);
      const fresh = newTopicItems(course, topic).length;
      if (fresh > 0) {
        const mark = document.createElement("span");
        mark.className = "topic-new";
        mark.textContent = t().topicNew(fresh);
        head.appendChild(mark);
        download.classList.add("has-new");
      }
      // Attach your own files (class notes…) into the topic's folder.
      const attach = document.createElement("button");
      attach.type = "button";
      attach.className = "topic-download topic-attach";
      attach.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>';
      attach.title = t().topicAttach;
      attach.setAttribute("aria-label", t().topicAttach);
      attach.addEventListener("click", async () => {
        const picked = await openDialog({ multiple: true, title: t().topicAttach });
        const paths = picked === null ? [] : Array.isArray(picked) ? picked : [picked];
        if (paths.length === 0) return;
        try {
          const names = await invoke<string[]>("topic_attach", {
            courseName: displayName(course),
            subfolders: topicFolderPath(course, topic),
            paths,
          });
          openTopics.add(key);
          extra.hidden = false;
          await refreshFiles();
          const problem = await uploadTopicFiles(course, topic, names);
          if (problem) filesList.appendChild(errorLine(problem));
        } catch (err) {
          filesList.replaceChildren(errorLine(String(err)));
          openTopics.add(key);
          extra.hidden = false;
        }
      });
      const actions = document.createElement("div");
      actions.className = "topic-actions";
      actions.append(dateWrap, attach, download);
      row.append(main, actions);
      // Below the row, so the description and long file names use its whole width.
      item.append(row, extra);
      list.appendChild(item);
    }
    void listCourseBlackboardFiles(course);
    return list;
  }
}

// --- Course page ---------------------------------------------------------------
//
// Opened by tapping a course in Courses, in place of the main page: what's
// coming up, the topics in full, and what you add yourself (synced).

const coursePage = document.querySelector<HTMLElement>("#course-page")!;
const coursePageBody = document.querySelector<HTMLDivElement>("#course-page-body")!;
/** The course whose page is open, if any. */
let openCourseId: string | null = null;
/** Whether "Professor and class" is opened up (closed by default). */
let courseInfoOpen = false;

function openCoursePage(id: string): void {
  if (openCourseId !== id) courseInfoOpen = false;
  openCourseId = id;
  renderCoursePage();
  coursePage.hidden = false;
  document.body.classList.add("in-course");
  window.scrollTo(0, 0);
}

function closeCoursePage(): void {
  openCourseId = null;
  coursePage.hidden = true;
  document.body.classList.remove("in-course");
  coursePageBody.innerHTML = "";
}

document.querySelector("#course-back")!.addEventListener("click", closeCoursePage);

function coursePageCard(title: string): HTMLElement {
  const card = document.createElement("section");
  card.className = "card";
  const h3 = document.createElement("h3");
  h3.textContent = title;
  card.appendChild(h3);
  return card;
}

function renderCoursePage(): void {
  const course = config.courses.find((c) => c.id === openCourseId);
  if (!course) {
    closeCoursePage();
    return;
  }
  coursePageBody.innerHTML = "";
  coursePage.style.setProperty("--course-color", courseColor(course));

  const title = document.createElement("h2");
  title.className = "course-page-title";
  const dot = document.createElement("span");
  dot.className = "course-dot";
  title.append(dot, displayName(course));
  const progress = topicProgress(course);
  if (progress !== null) {
    const percent = document.createElement("span");
    percent.className = "topic-progress";
    percent.textContent = `${progress} %`;
    percent.title = t().topicProgressTitle;
    title.append(percent);
  }
  coursePageBody.appendChild(title);

  const sub = document.createElement("p");
  sub.className = "hint course-page-sub";
  if (course.nickname) sub.append(t().courseBlackboardName(course.name), " ");
  const open = document.createElement("button");
  open.type = "button";
  open.className = "link-button";
  open.textContent = t().courseOpenBlackboard;
  open.addEventListener("click", async () => {
    try {
      await invoke("blackboard_open_course", { baseUrl: blackboardBase(), courseId: course.id });
    } catch (err) {
      open.textContent = String(err);
    }
  });
  sub.appendChild(open);
  coursePageBody.appendChild(sub);

  // Coming up: this course's deadlines not done yet.
  const today = startOfToday();
  const coming = events
    .filter((e) => !isDone(e) && e.start >= today && courseForEvent(e)?.id === course.id)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  const comingCard = coursePageCard(t().courseComingUp);
  if (coming.length === 0) {
    const none = document.createElement("p");
    none.className = "hint";
    none.textContent = t().nothingDueShort;
    comingCard.appendChild(none);
  }
  for (const event of coming) comingCard.appendChild(renderAssignmentRow(event, groupOf(event)));
  // Computers: Coming up and Professor and class side by side (info added
  // below). Phones: Course info is a closed card at the top instead.
  const top = document.createElement("div");
  top.className = "course-page-top";
  top.appendChild(comingCard);
  coursePageBody.appendChild(top);

  // Topics in full, under both.
  const topicsCard = coursePageCard(
    course.topics.length > 0
      ? t().topicsDone(topicsDoneCount(course), course.topics.length)
      : t().courseTopics,
  );
  if (progress !== null) {
    const percent = document.createElement("span");
    percent.className = "topic-progress";
    percent.textContent = `${progress} %`;
    topicsCard.querySelector("h3")!.append(" ", percent);
  }
  // Download all (also in Settings → Courses): top right of the card.
  if (!calendarOnly()) {
    const { button, status } = downloadControls(course);
    const heading = topicsCard.querySelector("h3")!;
    const header = document.createElement("div");
    header.className = "course-card-header";
    heading.replaceWith(header);
    // Computers: the result beside the icon; phones: below the title.
    const actions = document.createElement("div");
    actions.className = "course-card-actions";
    actions.append(status, button);
    header.append(heading, actions);
  }
  if (course.topics.length === 0) {
    const none = document.createElement("p");
    none.className = "hint";
    none.textContent = t().courseNoTopics;
    topicsCard.appendChild(none);
  } else {
    const wrap = document.createElement("div");
    wrap.className = "topics";
    wrap.appendChild(renderTopicList(course));
    topicsCard.appendChild(wrap);
  }
  coursePageBody.appendChild(topicsCard);

  // Professor and class: your own notes, saved when you leave a field.
  const infoCard = document.createElement("details");
  infoCard.className = "card course-info-card";
  infoCard.open = courseInfoOpen;
  infoCard.addEventListener("toggle", () => {
    courseInfoOpen = infoCard.open;
  });
  const infoSummary = document.createElement("summary");
  infoSummary.textContent = isPhone ? t().courseInfoToggle : t().courseInfo;
  infoCard.appendChild(infoSummary);
  const hint = document.createElement("p");
  hint.className = "hint";
  hint.textContent = t().courseInfoHint;
  infoCard.appendChild(hint);
  const fields = document.createElement("div");
  fields.className = "course-info-fields";

  const professorLabel = document.createElement("label");
  professorLabel.append(t().courseProfessor);
  const professor = document.createElement("input");
  professor.type = "text";
  professor.placeholder = t().addProfessor;
  professor.value = professorFor(course) ?? "";
  professor.addEventListener("change", async () => {
    const typed = professor.value.trim();
    course.professor = typed === "" || typed === course.instructors.join(", ") ? null : typed;
    await saveConfig();
    renderCourses();
  });
  professorLabel.appendChild(professor);
  fields.appendChild(professorLabel);

  const field = (key: keyof CourseInfo, label: string, multiline = false, type = "text") => {
    const wrap = document.createElement("label");
    wrap.append(label);
    const input = multiline ? document.createElement("textarea") : document.createElement("input");
    if (input instanceof HTMLInputElement) {
      input.type = type;
      input.autocapitalize = "off";
    }
    input.value = course.info?.[key] ?? "";
    input.addEventListener("change", async () => {
      // A new object: the old one may be the last synced copy's own, and
      // changing that in place would hide the change from sync.
      const info: CourseInfo = { email: "", hours: "", room: "", notes: "", ...(course.info ?? {}) };
      info[key] = input.value.trim();
      course.info = Object.values(info).some((v) => v !== "") ? info : null;
      await saveConfig();
    });
    wrap.appendChild(input);
    fields.appendChild(wrap);
  };
  field("email", t().courseEmail, false, "email");
  field("hours", t().courseHours);
  field("room", t().courseRoom);
  field("notes", t().courseNotes, true);
  infoCard.appendChild(fields);
  if (isPhone) coursePageBody.insertBefore(infoCard, top);
  else top.appendChild(infoCard);
}

/** Ticked-off topics among the course's current ones. */
function topicsDoneCount(course: Course): number {
  return course.topics.filter((topic) => course.topics_done.includes(topic.title)).length;
}

/** Percentage of the course's topics ticked off, or null if it has none. */
function topicProgress(course: Course): number | null {
  if (course.topics.length === 0) return null;
  return Math.round((topicsDoneCount(course) / course.topics.length) * 100);
}

function renderCourses(): void {
  coursesList.innerHTML = "";
  const shownCount = config.courses.filter(isShown).length;
  coursesCount.textContent = shownCount > 0 ? `(${shownCount})` : "";
  if (config.courses.length === 0) {
    const loading = document.createElement("p");
    loading.className = "hint";
    loading.textContent = t().loadingCourses;
    coursesList.appendChild(loading);
    return;
  }

  // Main list, ones with upcoming deadlines first.
  const shown = config.courses
    .filter(isShown)
    .sort((a, b) => upcomingCount(b) - upcomingCount(a));
  // Past courses, plus any you've hidden.
  const past = config.courses.filter((c) => !isShown(c));

  if (shown.length === 0) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = t().noCurrentCourses;
    coursesList.appendChild(empty);
  }
  for (const course of shown) coursesList.appendChild(renderCourseEntry(course, false));

  if (past.length > 0) {
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "link-button course-group-toggle";
    toggle.textContent = showPastCourses ? t().hidePastCourses : t().showPastCourses(past.length);
    toggle.addEventListener("click", () => {
      showPastCourses = !showPastCourses;
      renderCourses();
    });
    coursesList.appendChild(toggle);
    if (showPastCourses) {
      for (const course of past) coursesList.appendChild(renderCourseEntry(course, true));
    }
  }
}

// --- Updates -------------------------------------------------------------------
//
// Announcements and grades (plus new content, with the "Added" toggle) from
// the current courses, fetched with every sync. Grades have no date in
// Blackboard, so the app remembers them and notices when one appears or
// changes; the first time a course is seen its grades are stored quietly.

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

/** Records new and changed grades; returns the changes found this time. */
/** When each content item counts as added. Its creation date isn't enough:
 *  content copied from an earlier year keeps its old date and appears when the
 *  professor makes its folder visible. So:
 *  - the first time a course is read: the later of the item's creation date
 *    and the last change of the folders it's in (a folder changes when it's
 *    made visible);
 *  - after that, an item not seen before counts from now, whatever its dates.
 *  Items no longer there are forgotten. */
function recordContents(fetched: CourseUpdates[], now: string): void {
  const state = config.updates;
  // Courses read this time start afresh; others (refused this time, or
  // hidden) keep what was known, so they don't flood Updates when back.
  const readNow = new Set(fetched.filter((c) => c.contents).map((c) => c.course_id));
  const seen: Record<string, string> = {};
  for (const [key, at] of Object.entries(state.content_seen)) {
    if (!readNow.has(key.slice(0, key.indexOf("|")))) seen[key] = at;
  }
  for (const course of fetched) {
    if (!course.contents) continue;
    const firstTime = !state.content_courses.includes(course.course_id);
    const byId = new Map(course.contents.map((c) => [c.id, c]));
    for (const c of course.contents) {
      const key = `${course.course_id}|${c.id}`;
      const known = state.content_seen[key];
      if (known && !firstTime) {
        seen[key] = known;
      } else if (!firstTime) {
        seen[key] = now;
      } else {
        // The later of its creation and its folders' last change.
        let latest = c.created ?? "";
        for (let parent = byId.get(c.parent_id ?? ""), hops = 0; parent && hops < 20; hops++) {
          if (parent.modified && parent.modified > latest) latest = parent.modified;
          parent = byId.get(parent.parent_id ?? "");
        }
        if (latest) seen[key] = latest;
      }
    }
    if (firstTime) state.content_courses.push(course.course_id);
  }
  state.content_seen = seen;
}

function recordGrades(fetched: CourseUpdates[], now: string): GradeChange[] {
  const state = config.updates;
  const changes: GradeChange[] = [];
  for (const course of fetched) {
    if (!course.grades) continue;
    const known = state.grade_courses.includes(course.course_id);
    for (const grade of course.grades) {
      const key = `${course.course_id}|${grade.column_id}`;
      const old = state.grades[key];
      if (old === grade.display) continue;
      state.grades[key] = grade.display;
      if (!known) continue;
      const change: GradeChange = {
        id: `grade|${key}|${now}`,
        course_id: course.course_id,
        column: grade.column,
        old: old ?? null,
        new: grade.display,
        at: now,
      };
      state.grade_changes.push(change);
      changes.push(change);
    }
    if (!known) state.grade_courses.push(course.course_id);
  }
  // Changes are shown for UPDATES_DAYS; keep them a little longer than that.
  const keepAfter = daysAgo(UPDATES_DAYS * 2);
  state.grade_changes = state.grade_changes.filter((c) => new Date(c.at) >= keepAfter);
  return changes;
}

/** Announcements posted since Updates started (and recently) not yet notified. */
function announcementsToNotify(fetched: CourseUpdates[]): Announcement[] {
  const state = config.updates;
  const since = new Date(state.since ?? Date.now());
  const recent = daysAgo(NOTIFY_WITHIN_DAYS);
  const found: Announcement[] = [];
  for (const course of fetched) {
    for (const a of course.announcements ?? []) {
      if (!a.created || state.notified_ids.includes(a.id)) continue;
      const created = new Date(a.created);
      if (created > since && created > recent) found.push(a);
    }
  }
  state.notified_ids.push(...found.map((a) => a.id));
  state.notified_ids = state.notified_ids.slice(-200);
  return found;
}

async function notifyUpdates(announcements: Announcement[], grades: GradeChange[]): Promise<void> {
  if (announcements.length === 0 && grades.length === 0) return;
  if (!(await ensureNotificationPermission())) return;
  const courseName = (id: string) => {
    const course = config.courses.find((c) => c.id === id);
    return course ? displayName(course) : "";
  };
  if (announcements.length > 0) {
    const courseOf = (a: Announcement) =>
      fetchedUpdates.find((c) => c.announcements?.some((x) => x.id === a.id))?.course_id ?? "";
    sendNotification({
      title: t().notifyAnnouncements(announcements.length),
      body: announcements.map((a) => `${a.title} — ${courseName(courseOf(a))}`).join("\n"),
    });
  }
  if (grades.length > 0) {
    sendNotification({
      title: t().notifyGrades(grades.length),
      body: grades.map((g) => `${g.column}: ${g.new} — ${courseName(g.course_id)}`).join("\n"),
    });
  }
}

const rememberHelp = document.querySelector<HTMLButtonElement>("#remember-help")!;
const rememberWhere = document.querySelector<HTMLParagraphElement>("#remember-where")!;
rememberHelp.addEventListener("click", () => {
  rememberWhere.hidden = !rememberWhere.hidden;
  rememberHelp.setAttribute("aria-expanded", String(!rememberWhere.hidden));
});

const notifyFilesInput = document.querySelector<HTMLInputElement>("#notify-files-on")!;
notifyFilesInput.addEventListener("change", async () => {
  config.settings.notify_files = notifyFilesInput.checked;
  await saveConfig();
});

/** One notification per course with new files on Blackboard: their names. */
async function notifyNewFiles(courses: { course_id: string; items: NewContent[] }[]): Promise<void> {
  if (courses.length === 0 || !(await ensureNotificationPermission())) return;
  for (const { course_id, items } of courses) {
    const course = config.courses.find((c) => c.id === course_id);
    if (!course || !isShown(course)) continue;
    sendNotification({
      title: t().notifyNewFiles(displayName(course), items.length),
      body: items.map((i) => i.title).join("\n"),
    });
  }
}

/** Fetches updates for the current courses. Quietly does nothing when signed out. */
async function syncUpdates(): Promise<void> {
  const courses = config.courses.filter(isShown);
  if (updating || courses.length === 0 || calendarOnly()) return;
  updating = true;
  try {
    const fetched = await invoke<CourseUpdates[]>("blackboard_updates", {
      baseUrl: blackboardBase(),
      courseIds: courses.map((c) => c.id),
    });
    fetchedUpdates = fetched;
    updatesLoaded = true;
    updatesError = null;

    const state = config.updates;
    const now = new Date().toISOString();
    if (state.since === null) {
      // First time: everything already there counts as read.
      state.since = now;
      state.read_before = now;
    }
    const grades = recordGrades(fetched, now);
    recordContents(fetched, now);
    if (state.files_since === null) state.files_since = now;
    // Items noticed for the first time in this check (not a course's first read).
    const newFiles = fetched
      .map((course) => ({
        course_id: course.course_id,
        items: (course.contents ?? []).filter(
          (c) =>
            !c.folder &&
            c.title !== "ultraDocumentBody" &&
            state.content_seen[`${course.course_id}|${c.id}`] === now,
        ),
      }))
      .filter((course) => course.items.length > 0);
    const announcements = announcementsToNotify(fetched);
    const ids = new Set(feedItems(false).map((item) => item.id));
    state.read_ids = state.read_ids.filter((id) => ids.has(id));
    await saveConfig();
    renderUpdates();
    renderAll();
    await notifyUpdates(announcements, grades);
    if (config.settings.notify_files) await notifyNewFiles(newFiles);
  } catch (err) {
    if (String(err) !== "NOT_SIGNED_IN") {
      updatesError = String(err);
      renderUpdates();
    }
  } finally {
    updating = false;
  }
}

/** The Updates rows, newest first: the selected course only when one is
 *  selected (unless `filtered` is false). */
function feedItems(filtered = true): FeedItem[] {
  const cutoff = daysAgo(UPDATES_DAYS);
  const items: FeedItem[] = [];
  const wanted = (courseId: string) =>
    !filtered || selectedCourseId === null || selectedCourseId === courseId;
  const courseById = (id: string) => config.courses.find((c) => c.id === id);

  for (const fetched of fetchedUpdates) {
    if (!wanted(fetched.course_id)) continue;
    const course = courseById(fetched.course_id);
    for (const a of fetched.announcements ?? []) {
      if (!a.created) continue;
      items.push({
        id: `announcement|${a.id}`,
        contentId: null,
        fileIds: [],
        folders: [],
        kind: "announcement",
        course,
        title: a.title,
        text: a.text || null,
        date: new Date(a.created),
      });
    }
    if (config.updates.show_added || !filtered) {
      // Folders aren't listed: the files added inside them are. An Ultra
      // page's hidden body blocks ("ultraDocumentBody") count as the page:
      // one entry, titled like the page, latest date of its parts.
      const contents = fetched.contents ?? [];
      const byId = new Map(contents.map((c) => [c.id, c]));
      const entries = new Map<string, { target: NewContent; when: string; fileIds: string[] }>();
      for (const c of contents) {
        const when = config.updates.content_seen[`${fetched.course_id}|${c.id}`] ?? c.created;
        if (c.folder || !when) continue;
        const parent = c.title === "ultraDocumentBody" ? byId.get(c.parent_id ?? "") : undefined;
        const target = parent ?? c;
        if (target.title === "ultraDocumentBody") continue; // a stray block without its page
        const entry = entries.get(target.id) ?? { target, when, fileIds: [] };
        if (when > entry.when) entry.when = when;
        entry.fileIds.push(c.id);
        entries.set(target.id, entry);
      }
      for (const { target, when, fileIds } of entries.values()) {
        const folders: string[] = [];
        for (let p = byId.get(target.parent_id ?? ""), hops = 0; p && hops < 20; hops++) {
          if (p.title !== "ultraDocumentBody") folders.unshift(p.title);
          p = byId.get(p.parent_id ?? "");
        }
        items.push({
          id: `added|${target.id}`,
          contentId: target.id,
          fileIds: fileIds.includes(target.id) ? fileIds : [target.id, ...fileIds],
          folders,
          kind: "added",
          course,
          title: target.title,
          text: null,
          date: new Date(when),
        });
      }
    }
  }
  for (const change of config.updates.grade_changes) {
    if (!wanted(change.course_id)) continue;
    items.push({
      id: change.id,
      contentId: null,
      fileIds: [],
      folders: [],
      kind: change.old === null ? "newGrade" : "gradeChanged",
      course: courseById(change.course_id),
      title:
        change.old === null
          ? `${change.column}: ${change.new}`
          : `${change.column}: ${change.old} → ${change.new}`,
      text: null,
      date: new Date(change.at),
    });
  }
  return items
    .filter((item) => item.date >= cutoff)
    .sort((a, b) => b.date.getTime() - a.date.getTime());
}

function isUnread(item: FeedItem): boolean {
  const { read_before, read_ids } = config.updates;
  return read_before !== null && item.date > new Date(read_before) && !read_ids.includes(item.id);
}

async function markRead(item: FeedItem): Promise<void> {
  if (!isUnread(item)) return;
  config.updates.read_ids.push(item.id);
  await saveConfig();
  renderUpdates();
}

/** "14:02" today, otherwise "Thu 10 Dec". */
function formatWhen(date: Date): string {
  return date >= startOfToday() ? formatTime(date) : formatDay(date);
}

function kindLabel(item: FeedItem): string {
  switch (item.kind) {
    case "announcement":
      return t().kindAnnouncement;
    case "newGrade":
      return t().kindNewGrade;
    case "gradeChanged":
      return t().kindGradeChanged;
    case "added":
      return t().kindAdded;
  }
}

function renderUpdateRow(item: FeedItem): HTMLDivElement {
  const row = document.createElement("div");
  row.className = `update kind-${item.kind === "added" ? "added" : item.kind === "announcement" ? "announcement" : "grade"}`;
  if (isUnread(item)) row.classList.add("unread");
  if (item.course) row.style.setProperty("--course-color", courseColor(item.course));

  const top = document.createElement("div");
  top.className = "update-top";
  const kind = document.createElement("span");
  kind.className = "kind";
  kind.textContent = kindLabel(item);
  const when = document.createElement("span");
  when.className = "when";
  when.textContent = formatWhen(item.date);
  top.append(kind, when);

  const title = document.createElement("div");
  title.className = "title";
  title.textContent = item.title;
  row.append(top, title);

  if (item.course) {
    const courseLine = document.createElement("div");
    courseLine.className = "course";
    const dot = document.createElement("span");
    dot.className = "course-dot";
    courseLine.append(dot, displayName(item.course));
    row.appendChild(courseLine);
  }

  if (item.kind === "added") row.title = t().addedClickHint;
  const status = downloadStatus.get(item.id);
  if (status) {
    const line = document.createElement("div");
    line.className = "download-status";
    line.textContent = status;
    row.appendChild(line);
  }

  // Announcements open to show their text (plain text, never Blackboard's HTML).
  if (item.text && openAnnouncements.has(item.id)) {
    const text = document.createElement("div");
    text.className = "announcement-text";
    text.textContent = item.text;
    text.addEventListener("click", (e) => e.stopPropagation()); // allow selecting text
    row.appendChild(text);
  }
  row.addEventListener("click", () => {
    if (item.text) {
      if (openAnnouncements.has(item.id)) openAnnouncements.delete(item.id);
      else openAnnouncements.add(item.id);
    }
    if (item.kind === "added") void download(item);
    renderUpdates();
    void markRead(item);
  });
  return row;
}

/** Saves an "Added" item's files to Downloads/Academics/<course> and opens
 *  them; items without files open the course in Blackboard instead. */
async function download(item: FeedItem): Promise<void> {
  const course = item.course;
  if (!course || !item.contentId || downloadStatus.get(item.id) === t().downloading) return;
  downloadStatus.set(item.id, t().downloading);
  renderUpdates();
  try {
    const saved: string[] = [];
    for (const contentId of item.fileIds.length > 0 ? item.fileIds : [item.contentId]) {
      saved.push(
        ...(await invoke<string[]>("blackboard_download", {
          baseUrl: blackboardBase(),
          courseId: course.id,
          // Your short name for the course, if you gave it one.
          courseName: displayName(course),
          subfolders: item.folders,
          contentId,
        })),
      );
    }
    if (saved.length > 0) {
      // Downloaded: it's no longer new on its topic.
      const at = new Date().toISOString();
      const done: Record<string, string> = {};
      for (const id of [item.contentId, ...item.fileIds]) done[`${course.id}#${id}`] = at;
      config.updates.downloaded = { ...config.updates.downloaded, ...done };
      await saveConfig();
      renderAll();
    }
    if (saved.length === 0) {
      await invoke("blackboard_open_content", {
        baseUrl: blackboardBase(),
        courseId: course.id,
        contentId: item.contentId,
      });
      downloadStatus.set(item.id, t().openedInBlackboard);
    } else {
      downloadStatus.set(
        item.id,
        isPhone
          ? saved.length === 1
            ? t().savedToPhone(displayName(course))
            : t().savedFilesPhone(saved.length, displayName(course))
          : saved.length === 1
            ? t().savedTo(displayName(course))
            : t().savedFiles(saved.length, displayName(course)),
      );
    }
  } catch (err) {
    if (String(err) === "FOLDER_MISSING") {
      downloadStatus.set(item.id, t().downloadFolderMissing);
      renderUpdates();
      return;
    }
    if (String(err) === "NOT_SIGNED_IN") {
      downloadStatus.delete(item.id);
      showGate(t().sessionEnded);
      if (canSignInAutomatically()) void signIn(true);
      return;
    }
    downloadStatus.set(item.id, t().downloadFailed(String(err)));
  }
  renderUpdates();
}

function renderUpdates(): void {
  updatesList.innerHTML = "";
  const items = feedItems();
  const unread = items.filter(isUnread).length;
  updatesNew.hidden = unread === 0;
  updatesNew.textContent = t().newCount(unread);
  markReadButton.hidden = unread === 0;

  if (items.length === 0) {
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent =
      updatesError !== null
        ? t().updatesFailed(updatesError)
        : updatesLoaded
          ? t().noUpdates(UPDATES_DAYS)
          : t().loadingUpdates;
    if (updatesError !== null) hint.append(" ", updatesRetryButton());
    updatesList.appendChild(hint);
    return;
  }
  const shown = updatesExpanded ? items : items.slice(0, UPDATES_SHOWN);
  for (const item of shown) updatesList.appendChild(renderUpdateRow(item));
  if (items.length > UPDATES_SHOWN) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "link-button";
    more.textContent = updatesExpanded
      ? t().showLess
      : t().showMore(items.length - UPDATES_SHOWN);
    more.addEventListener("click", () => {
      updatesExpanded = !updatesExpanded;
      renderUpdates();
    });
    updatesList.appendChild(more);
  }
  if (updatesError !== null) {
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent = t().updatesFailed(updatesError);
    hint.append(" ", updatesRetryButton());
    updatesList.appendChild(hint);
  }
}

/** "Try again" after a failed Updates check: checks again right away. */
function updatesRetryButton(): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "link-button";
  button.textContent = updating ? t().checking : t().tryAgain;
  button.disabled = updating;
  button.addEventListener("click", async () => {
    button.disabled = true;
    button.textContent = t().checking;
    await syncUpdates();
    renderUpdates();
  });
  return button;
}

// --- Notifications -----------------------------------------------------------

async function ensureNotificationPermission(): Promise<boolean> {
  let granted = await isPermissionGranted();
  if (!granted) {
    const result = await requestPermission();
    granted = result === "granted";
  }
  return granted;
}

/** Android: reminders can come up to about an hour late unless "Alarms &
 *  reminders" is allowed. Asks once; no means they still come, maybe late. */
async function askExactAlarmsOnce(): Promise<void> {
  if (config.settings.exact_alarms_asked || !/Android/i.test(navigator.userAgent)) return;
  if (await invoke<boolean>("exact_alarms", { open: false }).catch(() => true)) return;
  config.settings.exact_alarms_asked = true;
  await saveConfig();
  const yes = await ask(t().exactAlarmsAsk, { title: t().exactAlarmsTitle, kind: "info" });
  if (yes) await invoke("exact_alarms", { open: true }).catch(() => {});
}

/** Phones schedule reminders with the phone itself, so they arrive even
 *  when the app is closed; computers send them while the app runs. */
async function updateReminders(): Promise<void> {
  if (isPhone) await scheduleReminders();
  else await sendReminders();
}

/** iOS keeps at most 64 scheduled notifications per app. */
const MAX_SCHEDULED = 60;

/** One reminder: when, what it says, and which deadlines it's about. */
interface PlannedReminder {
  at: Date;
  kind: "tomorrow" | "today" | `exam${number}`;
  events: CalendarEvent[];
  title: string;
  body: string;
}

/** `date` at "HH:MM". */
function atTime(date: Date, time: string): Date {
  const [h, m] = time.split(":").map(Number);
  const at = new Date(date);
  at.setHours(h, m, 0, 0);
  return at;
}

/** `days` days before a deadline, at its own time (all-day ones at `allDayTime`). */
function daysBefore(e: CalendarEvent, days: number, allDayTime: string): Date {
  const at = e.allDay ? atTime(e.start, allDayTime) : new Date(e.start);
  at.setDate(at.getDate() - days);
  return at;
}

function describeReminder(e: CalendarEvent): string {
  const course = courseForEvent(e);
  const time = e.allDay ? "" : ` (${formatTime(e.start)})`;
  return `${e.summary}${time}${course ? ` — ${displayName(course)}` : ""}`;
}

/** Every reminder the settings ask for, for deadlines still ahead and not Done,
 *  one per day and kind: the evening before, the morning of, and (for exams)
 *  some days before. Past ones included: computers send those they missed. */
function plannedReminders(now: Date): PlannedReminder[] {
  const r = config.settings.reminders;
  const byDay = new Map<string, CalendarEvent[]>();
  for (const e of events) {
    if (isDone(e) || (e.start <= now && !(e.allDay && sameDay(e.start, now)))) continue;
    const key = isoDate(e.start);
    byDay.set(key, [...(byDay.get(key) ?? []), e]);
  }
  const planned: PlannedReminder[] = [];
  const add = (at: Date, kind: PlannedReminder["kind"], list: CalendarEvent[], title: string) => {
    if (list.length > 0) planned.push({ at, kind, events: list, title, body: list.map(describeReminder).join("\n") });
  };
  for (const dayEvents of byDay.values()) {
    const day = new Date(dayEvents[0].start);
    day.setHours(0, 0, 0, 0);
    if (r.day_before === "same") {
      // Each deadline 24 hours ahead (all-day ones at 18:00), grouped by time.
      const byTime = new Map<number, CalendarEvent[]>();
      for (const e of dayEvents) {
        const at = daysBefore(e, 1, "18:00").getTime();
        byTime.set(at, [...(byTime.get(at) ?? []), e]);
      }
      for (const [at, list] of byTime) add(new Date(at), "tomorrow", list, t().notifyDueTomorrow(list.length));
    } else if (r.day_before) {
      const before = new Date(day);
      before.setDate(before.getDate() - 1);
      add(atTime(before, r.day_before), "tomorrow", dayEvents, t().notifyDueTomorrow(dayEvents.length));
    }
    if (r.same_day) {
      const at = atTime(day, r.same_day);
      const stillAhead = dayEvents.filter((e) => e.allDay || e.start > at);
      add(at, "today", stillAhead, t().notifyDueToday(stillAhead.length));
    }
    if (r.exam_days) {
      // At the day-before reminder's time (or each exam's own, for "same").
      const examDays = r.exam_days;
      const time = r.day_before && r.day_before !== "same" ? r.day_before : "18:00";
      const byTime = new Map<number, CalendarEvent[]>();
      for (const e of dayEvents.filter((e) => e.exam)) {
        const at =
          r.day_before === "same" ? daysBefore(e, examDays, time) : atTime(daysBefore(e, examDays, time), time);
        byTime.set(at.getTime(), [...(byTime.get(at.getTime()) ?? []), e]);
      }
      for (const [at, list] of byTime) {
        add(new Date(at), `exam${examDays}`, list, t().notifyExamSoon(list.length, examDays));
      }
    }
  }
  return planned.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Phones: replaces all scheduled reminders with fresh ones. Runs after every
 *  sync, Done, edit and settings change. */
async function scheduleReminders(): Promise<void> {
  const now = new Date();
  const planned = plannedReminders(now).filter((p) => p.at > now);
  if (!(await ensureNotificationPermission())) return;
  if (planned.length > 0) await askExactAlarmsOnce();
  // Not cancelAll(): on iOS it fails (plugin 2.4 sends no ids).
  const scheduled = await pending();
  if (scheduled.length > 0) await cancel(scheduled.map((n) => n.id));
  planned.slice(0, MAX_SCHEDULED).forEach((reminder, index) => {
    sendNotification({
      id: index + 1,
      title: reminder.title,
      body: reminder.body,
      schedule: Schedule.at(asPhoneLocalTime(reminder.at)),
    });
  });
}

/** The notification plugin's iOS code (still in 2.8.1) reads the time it's
 *  given ("…Z", UTC) as if it were local time: on iPhones, shift it by the
 *  time zone offset so the reminder fires at the right local time. Android
 *  reads it correctly (shifting there made reminders an hour late in Spain).
 *  Check again when the plugin is updated. */
function asPhoneLocalTime(date: Date): Date {
  if (!isPhone || /Android/i.test(navigator.userAgent)) return date;
  return new Date(date.getTime() - date.getTimezoneOffset() * 60 * 1000);
}

/** Reminders whose time has already passed count as sent for an item you just
 *  added or moved: a "due tomorrow" for something typed in a second ago is
 *  noise. (Missed reminders are only caught up on for deadlines you already had.) */
function skipPassedReminders(uid: string): void {
  const now = new Date();
  for (const reminder of plannedReminders(now)) {
    if (reminder.at > now || !reminder.events.some((e) => e.uid === uid)) continue;
    const key = `${uid}|${reminder.kind}`;
    if (!config.notified_keys.includes(key)) config.notified_keys.push(key);
  }
}

/** Computers: a timer for the exact second the next reminder is due (the
 *  minute check below is only a backup, e.g. after the computer slept). */
let nextReminderTimer: number | null = null;

function armNextReminder(now: Date): void {
  if (nextReminderTimer !== null) window.clearTimeout(nextReminderTimer);
  nextReminderTimer = null;
  const next = plannedReminders(now).find((p) => p.at > now);
  if (!next) return;
  // At most an hour ahead: long timers drift, and plans change with syncs anyway.
  const wait = Math.min(next.at.getTime() - now.getTime(), 60 * 60 * 1000);
  nextReminderTimer = window.setTimeout(() => void sendReminders(), wait + 250);
}

/** Computers: sends each reminder whose time has come, once per deadline and
 *  kind (sent ones are remembered in config.notified_keys). Runs every minute
 *  and after every sync, so it's on time while the app runs, and catches up on
 *  missed ones (for deadlines still ahead) when it starts. */
let remindersQueue: Promise<void> = Promise.resolve();

/** One check at a time: two at once (the exact-time timer and a sync, say)
 *  would both see a reminder as unsent and send it twice. */
function sendReminders(): Promise<void> {
  remindersQueue = remindersQueue.then(sendDueReminders, sendDueReminders);
  return remindersQueue;
}

async function sendDueReminders(): Promise<void> {
  const now = new Date();
  const notYetSent = (e: CalendarEvent, kind: string) => !config.notified_keys.includes(`${e.uid}|${kind}`);

  // Forget reminders for deadlines no longer in the calendar, so the list stays small.
  const uids = new Set(allEvents.map((e) => e.uid));
  // The deadline's id is everything before the last "|": own items' ids ("own|…") contain one too.
  const kept = config.notified_keys.filter((key) => uids.has(key.slice(0, key.lastIndexOf("|"))));
  const pruned = kept.length !== config.notified_keys.length;
  config.notified_keys = kept;

  // Only the newest of each deadline's due reminders: no "due tomorrow"
  // arriving with "due today" after the computer was off.
  const due = plannedReminders(now).filter((p) => p.at <= now).reverse();
  const covered = new Set<string>();
  const toSend: PlannedReminder[] = [];
  for (const reminder of due) {
    const list = reminder.events.filter((e) => !covered.has(e.uid) && notYetSent(e, reminder.kind));
    for (const e of reminder.events) covered.add(e.uid);
    if (list.length === 0) continue;
    const title =
      reminder.kind === "today"
        ? t().notifyDueToday(list.length)
        : reminder.kind === "tomorrow"
          ? t().notifyDueTomorrow(list.length)
          : t().notifyExamSoon(list.length, config.settings.reminders.exam_days ?? 0);
    toSend.push({ ...reminder, events: list, title, body: list.map(describeReminder).join("\n") });
  }

  armNextReminder(now);
  if (toSend.length === 0) {
    if (pruned) await saveConfig();
    return;
  }
  if (!(await ensureNotificationPermission())) return;
  for (const reminder of toSend) {
    sendNotification({ title: reminder.title, body: reminder.body });
    for (const e of reminder.events) config.notified_keys.push(`${e.uid}|${reminder.kind}`);
  }
  await saveConfig();
}

// --- Wiring -----------------------------------------------------------

const calendarOnlyFields = document.querySelector<HTMLDivElement>("#calendar-only-fields")!;
const calendarOnlyInput = document.querySelector<HTMLInputElement>("#calendar-only-input")!;
const calendarOnlyStatus = document.querySelector<HTMLParagraphElement>("#calendar-only-status")!;

document.querySelector("#calendar-only-toggle")!.addEventListener("click", () => {
  calendarOnlyFields.hidden = !calendarOnlyFields.hidden;
  if (!calendarOnlyFields.hidden) calendarOnlyInput.focus();
});

document.querySelector("#calendar-only-form")!.addEventListener("submit", async (e) => {
  e.preventDefault();
  const link = calendarOnlyInput.value.trim();
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    calendarOnlyStatus.textContent = t().pasteLinkFirst;
    return;
  }
  if (url.protocol !== "https:") {
    calendarOnlyStatus.textContent = t().calendarOnlyNotCalendar;
    return;
  }
  calendarOnlyStatus.textContent = t().calendarOnlyChecking;
  try {
    const text = await invoke<string>("fetch_text", { url: link });
    if (!text.includes("BEGIN:VCALENDAR")) {
      calendarOnlyStatus.textContent = t().calendarOnlyNotCalendar;
      return;
    }
  } catch (err) {
    calendarOnlyStatus.textContent = t().calendarOnlyFailed(String(err));
    return;
  }
  await loadProfile(calendarKey(link), null);
  config.ics_url = link;
  await saveConfig();
  location.reload();
});

icsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const link = icsUrlInput.value.trim();
  if (!link) {
    settingsStatus.textContent = t().pasteLinkFirst;
    return;
  }
  config.ics_url = link;
  await saveConfig();
  settingsStatus.textContent = t().settingSaved;
  void syncCalendar();
});

syncButton.addEventListener("click", () => {
  void syncCalendar();
});

signInButton.addEventListener("click", () => {
  void signIn();
});

blackboardUrlInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") void signIn();
});

// Clicking anywhere else closes an open course menu.
document.addEventListener("click", closeCourseMenus);

signOutButton.addEventListener("click", () => {
  void signOut();
});

// "Quick add…" in the menu bar / tray menu: the window is shown by Rust.
void listen("tray-add", () => {
  if (!itemDialog.open) openItemDialog(null);
});

// "Sync now" in the menu bar / tray menu.
void listen("tray-sync", () => {
  void syncCalendar();
});

addItemButton.addEventListener("click", () => openItemDialog(null));

itemCancel.addEventListener("click", () => itemDialog.close());

// Typing clears an earlier "wrong format" message.
itemDate.addEventListener("input", () => itemDate.setCustomValidity(""));
itemTime.addEventListener("input", () => itemTime.setCustomValidity(""));

// 📅 opens a small month calendar under the date box; picking a day fills
// the box. It closes on 📅 again, a click anywhere else in the form, or Esc.
itemDatePicker.addEventListener("click", (e) => {
  e.stopPropagation();
  e.preventDefault(); // inside a <label>: don't also focus the text box
  if (itemDatePopup.hidden) openDatePicker();
  else closeDatePicker();
});
itemDatePopup.addEventListener("click", (e) => {
  e.stopPropagation();
  e.preventDefault();
});
itemDialog.addEventListener("click", closeDatePicker);
itemDialog.addEventListener("cancel", (e) => {
  // Esc closes the calendar first, the form only on a second Esc.
  if (!itemDatePopup.hidden) {
    e.preventDefault();
    closeDatePicker();
  }
});

itemForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = itemTitle.value.trim();
  const date = dmyToIso(itemDate.value);
  const time = parseTime(itemTime.value);
  itemDate.setCustomValidity(date ? "" : t().badDate);
  itemTime.setCustomValidity(time === undefined ? t().badTime : "");
  if (!itemForm.reportValidity() || !title || !date || time === undefined) return;
  const values = {
    title,
    kind: itemType.value === "exam" ? ("exam" as const) : ("assignment" as const),
    course_id: itemCourse.value || null,
    date,
    time,
    notes: itemNotes.value.trim(),
  };
  // The saved copy, found again by id: a sync may have replaced the items
  // while the form was open (it does every 30 s).
  const editing = editingItem && config.own_items.find((i) => i.id === editingItem?.id);
  if (editingItem && !editing) {
    // Deleted on another device meanwhile: keep the edit as a new item.
    config.own_items.push({ id: editingItem.id, ...values });
  } else if (editing) {
    const moved = editing.date !== values.date || editing.time !== values.time;
    Object.assign(editing, values);
    // A new date may need new reminders.
    if (moved) {
      const uid = `own|${editing.id}`;
      config.notified_keys = config.notified_keys.filter((k) => !k.startsWith(`${uid}|`));
    }
  } else {
    config.own_items.push({ id: crypto.randomUUID(), ...values });
  }
  itemDialog.close();
  rebuildEvents();
  skipPassedReminders(`own|${editing?.id ?? editingItem?.id ?? config.own_items[config.own_items.length - 1].id}`);
  await saveOwnItems();
});

// Delete asks for a second click instead of a pop-up.
itemDelete.addEventListener("click", async () => {
  if (!editingItem) return;
  if (itemDelete.dataset.armed !== "yes") {
    itemDelete.dataset.armed = "yes";
    itemDelete.textContent = t().deleteSure;
    return;
  }
  const id = editingItem.id;
  config.own_items = config.own_items.filter((i) => i.id !== id);
  config.done_event_ids = config.done_event_ids.filter((uid) => uid !== `own|${id}`);
  itemDialog.close();
  await saveOwnItems();
});

for (const button of viewButtons) {
  button.addEventListener("click", async () => {
    const view = button.dataset.view as UpcomingView;
    if (view === currentView()) return;
    config.upcoming_view = view;
    if (view !== "list") calendarAnchor = anchorFor(view, selectedDay ?? startOfToday());
    await saveConfig();
    renderAll();
  });
}

showAddedInput.addEventListener("change", async () => {
  config.updates.show_added = showAddedInput.checked;
  await saveConfig();
  renderUpdates();
});

markReadButton.addEventListener("click", async () => {
  config.updates.read_before = new Date().toISOString();
  config.updates.read_ids = [];
  await saveConfig();
  renderUpdates();
});

languageSelect.addEventListener("change", async () => {
  config.language = languageSelect.value as Language;
  await saveConfig();
  applyLanguage();
});

forgetLoginButton.addEventListener("click", async () => {
  try {
    const username = savedUsername;
    await invoke("forget_login");
    if (username) {
      await invoke("forget_saved_account", { site: blackboardBase(), username });
      config.saved_accounts = config.saved_accounts.filter(
        (a) => !(a.site === blackboardBase() && a.username === username),
      );
      await saveConfig();
    }
  } catch (err) {
    signInStatus.textContent = String(err);
  }
  await refreshSavedLogin();
});

loginPassword.addEventListener("keydown", (e) => {
  if (e.key === "Enter") void signIn();
});

window.addEventListener("DOMContentLoaded", async () => {
  isPhone = await invoke<boolean>("is_phone").catch(() => false);
  document.documentElement.classList.toggle("phone", isPhone);
  await loadConfig();
  applyCardOrder();
  // The Upcoming view to open in, unless it's "the one you used last".
  if (config.settings.default_view !== "last") config.upcoming_view = config.settings.default_view;
  applyLanguage();
  await refreshSavedLogin();
  await learnPhoneLoginPages();
  startBackgroundWork();
  showGate(t().signInChecking);
  signInButton.disabled = true;
  let signInAutomatically = false;
  try {
    if (calendarOnly()) {
      void enterApp();
    } else if (await checkSession()) {
      enterApp();
    } else if (
      isPhone &&
      !config.settings.signed_out &&
      (await invoke<boolean>("blackboard_phone_resume", { baseUrl: blackboardBase() }).catch(() => false))
    ) {
      // A session left from signing in on the university's own page.
      enterApp();
    } else {
      showGate(phoneSignInOutcome === "cancelled" ? t().phoneSignInCancelled : "");
      signInAutomatically = canSignInAutomatically() && phoneSignInOutcome !== "cancelled";
    }
  } catch (err) {
    showGate(t().cantReachBlackboard(String(err)));
  } finally {
    signInButton.disabled = false;
  }
  if (signInAutomatically) void signIn(true);
});
