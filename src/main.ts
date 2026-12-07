import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { parseIcs, type CalendarEvent } from "./ics-parser";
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
};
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
const topicsOpen = new Set<string>();

const DEFAULT_BLACKBOARD_URL = "https://ucjc.blackboard.com";
/** How often the calendar is synced while the app is open and signed in. */
const SYNC_EVERY_MINUTES = 30;
let autoSyncTimer: number | null = null;
/** True while a calendar sync is running, so the timer never overlaps one. */
let syncing = false;
/** When the last successful sync finished, for the "Synced 14:02" line. */
let lastSynced: Date | null = null;

// --- Elements --------------------------------------------------------------

const icsForm = document.querySelector<HTMLFormElement>("#ics-form")!;
const icsUrlInput = document.querySelector<HTMLInputElement>("#ics-url-input")!;
const syncButton = document.querySelector<HTMLButtonElement>("#sync-button")!;
const syncStatus = document.querySelector<HTMLSpanElement>("#sync-status")!;
const settingsCard = document.querySelector<HTMLElement>("#settings-card")!;
const settingsStatus = document.querySelector<HTMLParagraphElement>("#settings-status")!;
const calendarLinkButton = document.querySelector<HTMLButtonElement>("#calendar-link-button")!;
const assignmentsList = document.querySelector<HTMLDivElement>("#assignments-list")!;
const signInGate = document.querySelector<HTMLElement>("#sign-in-gate")!;
const appContent = document.querySelector<HTMLDivElement>("#app-content")!;
const blackboardUrlInput = document.querySelector<HTMLInputElement>("#blackboard-url-input")!;
const signInButton = document.querySelector<HTMLButtonElement>("#sign-in-button")!;
const signInStatus = document.querySelector<HTMLParagraphElement>("#sign-in-status")!;
const signOutButton = document.querySelector<HTMLButtonElement>("#sign-out-button")!;
const languageSelect = document.querySelector<HTMLSelectElement>("#language-select")!;
const loginFields = document.querySelector<HTMLDivElement>("#login-fields")!;
const loginUsername = document.querySelector<HTMLInputElement>("#login-username")!;
const loginPassword = document.querySelector<HTMLInputElement>("#login-password")!;
const loginRemember = document.querySelector<HTMLInputElement>("#login-remember")!;
const savedLogin = document.querySelector<HTMLParagraphElement>("#saved-login")!;
const savedLoginText = document.querySelector<HTMLSpanElement>("#saved-login-text")!;
const forgetLoginButton = document.querySelector<HTMLButtonElement>("#forget-login-button")!;

/** Username of the login saved in the Keychain, or null if none is saved. */
let savedUsername: string | null = null;
const matchStatus = document.querySelector<HTMLParagraphElement>("#match-status")!;
const coursesList = document.querySelector<HTMLDivElement>("#courses-list")!;

// --- Persistence -----------------------------------------------------------

async function loadConfig(): Promise<void> {
  config = await invoke<AppConfig>("load_config");
  icsUrlInput.value = config.ics_url ?? "";
  if (assignCourseColors()) await saveConfig();
  blackboardUrlInput.value = blackboardBase();
}

async function saveConfig(): Promise<void> {
  await invoke("save_config", { config });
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
}

function renderAll(): void {
  renderAssignments();
  renderCourses();
}

// --- Calendar sync -----------------------------------------------------------

// --- Blackboard sign-in ---------------------------------------------------
//
// The app opens only once you're signed in to Blackboard: course matching
// (and later, course topics) needs a Blackboard session.

/** The Blackboard site: saved address, else the calendar link's site, else UCJC's. */
function blackboardBase(): string {
  if (config.blackboard_url) return config.blackboard_url;
  try {
    if (config.ics_url) return new URL(config.ics_url).origin;
  } catch {
    // Not a valid link; fall through to the default.
  }
  return DEFAULT_BLACKBOARD_URL;
}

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
  signOutButton.hidden = true;
  calendarLinkButton.hidden = true;
  signInGate.hidden = false;
  signInStatus.textContent = message;
}

/** Hides the sign-in screen and loads everything. */
function enterApp(): void {
  signInGate.hidden = true;
  appContent.hidden = false;
  signOutButton.hidden = false;
  calendarLinkButton.hidden = false;
  // The calendar link card is set-up only: shown while no link is saved.
  settingsCard.hidden = config.ics_url !== null;
  renderAll();
  void matchCourses();
}

function startAutoSync(): void {
  stopAutoSync();
  autoSyncTimer = window.setInterval(() => {
    if (config.ics_url) void syncCalendar();
  }, SYNC_EVERY_MINUTES * 60 * 1000);
}

function stopAutoSync(): void {
  if (autoSyncTimer !== null) window.clearInterval(autoSyncTimer);
  autoSyncTimer = null;
}

/** Syncs now and every SYNC_EVERY_MINUTES, signed in to Blackboard or not:
 *  the calendar link is enough for deadlines and reminders. Started once at
 *  launch and kept running while the app is in the menu bar / tray. */
function startBackgroundWork(): void {
  if (config.ics_url) void syncCalendar();
  else void ensureNotificationPermission();
  startAutoSync();
}

/** Shows either the username/password fields or the "signs in as …" line. */
async function refreshSavedLogin(): Promise<void> {
  savedUsername = await invoke<string | null>("saved_login_username").catch(() => null);
  loginFields.hidden = savedUsername !== null;
  savedLogin.hidden = savedUsername === null;
  savedLoginText.textContent = savedUsername ? t().savedLoginAs(savedUsername) : "";
}

/** `automatic`: started by the app (at launch, or when the session ended)
 *  with a saved login. The Blackboard window then stays hidden unless the
 *  sign-in doesn't finish by itself within 20 seconds. */
async function signIn(automatic = false): Promise<void> {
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
    if (savedUsername === null && username && password) {
      if (loginRemember.checked) {
        await invoke("save_login", { username, password });
        await refreshSavedLogin();
      } else {
        oneTimeLogin = { username, password };
      }
    }
    loginPassword.value = "";
    const autofill = savedUsername !== null || oneTimeLogin !== null;
    let visible = !(automatic && autofill);

    await invoke("blackboard_open_sign_in", { baseUrl, login: oneTimeLogin, visible });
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

async function signOut(): Promise<void> {
  try {
    await invoke("blackboard_sign_out");
    showGate(t().signedOut);
  } catch (err) {
    syncStatus.textContent = `${err}`;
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
      color: old?.color ?? null,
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
  if (matching) return;
  matching = true;
  try {
    const fetched = await invoke<BlackboardCourse[]>("blackboard_courses", {
      baseUrl: blackboardBase(),
    });
    applyBlackboardCourses(fetched);
    assignCourseColors();
    await saveConfig();
    renderAll();
    void loadCourseDetails(config.courses.filter(isShown));
    const left = unmatchedCount();
    matchStatus.textContent = left > 0 ? t().unmatched(left) : "";
  } catch (err) {
    if (String(err) === "NOT_SIGNED_IN") {
      showGate(t().sessionEnded);
      if (savedUsername) void signIn(true);
    } else {
      matchStatus.textContent = t().coursesUpdateFailed(String(err));
    }
  } finally {
    matching = false;
  }
}

async function syncCalendar(): Promise<void> {
  if (!config.ics_url) {
    syncStatus.textContent = t().addLinkFirst;
    return;
  }

  if (syncing) return;
  syncing = true;
  syncButton.disabled = true;
  syncStatus.textContent = t().syncing;
  try {
    const raw = await invoke<string>("fetch_text", { url: config.ics_url });
    events = parseIcs(raw);
    renderAll();
    await sendReminders();
    lastSynced = new Date();
    renderSyncStatus();
    // New deadlines that aren't in any course yet: ask Blackboard again.
    if (unmatchedCount() > 0) void matchCourses();
  } catch (err) {
    syncStatus.textContent = t().syncFailed(String(err));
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
  renderSyncStatus();
  renderAll();
  void invoke("set_tray_labels", {
    labels: {
      open: t().trayOpen,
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
  syncStatus.title = t().syncedDetail(events.length, SYNC_EVERY_MINUTES);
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
function formatDue(event: CalendarEvent, group: Group | null): string {
  const timeOnly = group === "today" || group === "tomorrow";
  if (event.allDay) return timeOnly ? t().allDay : formatDay(event.start);
  const time = formatTime(event.start);
  return timeOnly ? time : `${formatDay(event.start)}, ${time}`;
}

// --- Dashboard ---------------------------------------------------------------

/** `group` is null for rows in "Past deadlines". */
function renderAssignmentRow(event: CalendarEvent, group: Group | null): HTMLDivElement {
  const done = isDone(event);
  const row = document.createElement("div");
  row.className = "assignment";
  if (done) row.classList.add("done");
  else if (group === "overdue") row.classList.add("overdue");
  else if (group === "today") row.classList.add("today");

  const course = courseForEvent(event);
  if (course) row.style.setProperty("--course-color", courseColor(course));

  const left = document.createElement("div");
  left.className = "left";
  const title = document.createElement("div");
  title.className = "title";
  title.textContent = event.summary;
  left.appendChild(title);

  if (course) {
    const courseLine = document.createElement("div");
    courseLine.className = "course";
    const dot = document.createElement("span");
    dot.className = "course-dot";
    const prof = professorFor(course);
    courseLine.append(dot, prof ? `${course.name} · ${prof}` : course.name);
    left.appendChild(courseLine);
  }

  const due = document.createElement("div");
  due.className = "due";
  due.textContent = formatDue(event, group);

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
  right.appendChild(doneButton);

  row.appendChild(left);
  row.appendChild(right);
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
    label.append(dot, t().showingOnly(selected.name));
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
  return events.some((e) => courseForEvent(e)?.id === course.id && e.start >= year.start);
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
  await saveConfig();
  renderAll();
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
  button.setAttribute("aria-label", t().moreFor(course.name));
  button.addEventListener("click", (e) => {
    e.stopPropagation(); // don't also filter by this course
    const wasOpen = wrapper.querySelector(".course-menu") !== null;
    closeCourseMenus();
    if (wasOpen) return;

    const menu = document.createElement("div");
    menu.className = "course-menu";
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

/** Distinct colours that read well on light and dark backgrounds. Red is left
 *  out so a course never looks like the "overdue" colour. */
const COURSE_COLORS = [
  "#0a84ff", // blue
  "#30a46c", // green
  "#f76b15", // orange
  "#8e4ec6", // purple
  "#12a594", // teal
  "#d6409f", // pink
  "#e2a336", // amber
  "#3e63dd", // indigo
  "#00a2c7", // cyan
  "#978365", // bronze
  "#6e56cf", // violet
];

/** Gives each shown course without a colour the least-used one, so the
 *  courses you see differ as much as possible. Returns true if any changed. */
function assignCourseColors(): boolean {
  const used = new Array(COURSE_COLORS.length).fill(0);
  for (const c of config.courses) {
    if (c.color !== null && isShown(c)) used[c.color % COURSE_COLORS.length]++;
  }
  let changed = false;
  for (const c of config.courses) {
    if (c.color !== null) continue;
    const least = used.indexOf(Math.min(...used));
    c.color = least;
    if (isShown(c)) used[least]++;
    changed = true;
  }
  return changed;
}

function courseColor(course: Course): string {
  return COURSE_COLORS[(course.color ?? 0) % COURSE_COLORS.length];
}

function renderCourseEntry(course: Course, past: boolean): HTMLDivElement {
  const entry = document.createElement("div");
  entry.className = "course-entry";
  entry.style.setProperty("--course-color", courseColor(course));
  if (past) entry.classList.add("past-course");
  if (course.id === selectedCourseId) entry.classList.add("selected");
  entry.title = t().filterByCourse;
  entry.addEventListener("click", () => {
    selectedCourseId = selectedCourseId === course.id ? null : course.id;
    renderAll();
  });

  const header = document.createElement("div");
  header.className = "course-header";
  const name = document.createElement("div");
  name.className = "name";
  name.textContent = course.name;
  const count = document.createElement("div");
  count.className = "count";
  const n = upcomingCount(course);
  count.textContent = n === 0 ? t().nothingDueShort : t().upcomingCount(n);
  const headerRight = document.createElement("div");
  headerRight.className = "course-header-right";
  headerRight.append(count, renderCourseMenuButton(course));
  header.append(name, headerRight);
  entry.appendChild(header);

  // Professor comes from Blackboard; you can overwrite it here. Saved when you
  // leave the field or press Enter. Emptying it (or typing Blackboard's names
  // back) returns to Blackboard's value.
  const professor = document.createElement("input");
  professor.type = "text";
  professor.className = "professor-input";
  professor.placeholder = t().addProfessor;
  professor.value = professorFor(course) ?? "";
  professor.addEventListener("click", (e) => e.stopPropagation());
  professor.addEventListener("keydown", (e) => {
    if (e.key === "Enter") professor.blur();
  });
  professor.addEventListener("change", async () => {
    const typed = professor.value.trim();
    course.professor = typed === "" || typed === course.instructors.join(", ") ? null : typed;
    await saveConfig();
    renderAll();
  });
  entry.appendChild(professor);

  if (course.topics.length > 0) {
    const topics = document.createElement("details");
    topics.className = "topics";
    topics.open = topicsOpen.has(course.id);
    topics.addEventListener("click", (e) => e.stopPropagation()); // don't filter
    topics.addEventListener("toggle", () => {
      if (topics.open) topicsOpen.add(course.id);
      else topicsOpen.delete(course.id);
    });
    const summary = document.createElement("summary");
    summary.textContent = t().topics(course.topics.length);
    topics.appendChild(summary);
    const list = document.createElement("ol");
    for (const topic of course.topics) {
      const item = document.createElement("li");
      const title = document.createElement("div");
      title.className = "topic-title";
      title.textContent = topic.title;
      item.appendChild(title);
      if (topic.description) {
        const description = document.createElement("div");
        description.className = "topic-description";
        description.textContent = topic.description;
        item.appendChild(description);
      }
      list.appendChild(item);
    }
    topics.appendChild(list);
    entry.appendChild(topics);
  }
  return entry;
}

function renderCourses(): void {
  coursesList.innerHTML = "";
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

// --- Notifications -----------------------------------------------------------

async function ensureNotificationPermission(): Promise<boolean> {
  let granted = await isPermissionGranted();
  if (!granted) {
    const result = await requestPermission();
    granted = result === "granted";
  }
  return granted;
}

/** Sends at most one "due today" and one "due tomorrow" notification per
 *  deadline, ever: sent ones are remembered in config.notified_keys. Runs
 *  after every sync, so with the 30-minute timer a reminder arrives within
 *  half an hour of the day starting (if the app is open). Done items are skipped. */
async function sendReminders(): Promise<void> {
  const now = new Date();
  const today = startOfToday();
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const dayAfter = new Date(today);
  dayAfter.setDate(dayAfter.getDate() + 2);

  const notYetSent = (e: CalendarEvent, kind: string) =>
    !config.notified_keys.includes(`${e.uid}|${kind}`);

  // Due today and not already past (a timed deadline earlier today is overdue).
  const dueToday = events.filter(
    (e) =>
      !isDone(e) &&
      e.start >= today &&
      e.start < tomorrow &&
      (e.allDay || e.start > now) &&
      notYetSent(e, "today"),
  );
  const dueTomorrow = events.filter(
    (e) => !isDone(e) && e.start >= tomorrow && e.start < dayAfter && notYetSent(e, "tomorrow"),
  );

  // Forget reminders for deadlines no longer in the calendar, so the list stays small.
  const uids = new Set(events.map((e) => e.uid));
  const kept = config.notified_keys.filter((key) => uids.has(key.split("|")[0]));
  const pruned = kept.length !== config.notified_keys.length;
  config.notified_keys = kept;

  if (dueToday.length === 0 && dueTomorrow.length === 0) {
    if (pruned) await saveConfig();
    return;
  }
  if (!(await ensureNotificationPermission())) return;

  const describe = (e: CalendarEvent) => {
    const course = courseForEvent(e)?.name;
    const time = e.allDay ? "" : ` (${formatTime(e.start)})`;
    return `${e.summary}${time}${course ? ` — ${course}` : ""}`;
  };

  if (dueToday.length > 0) {
    sendNotification({
      title: t().notifyDueToday(dueToday.length),
      body: dueToday.map(describe).join("\n"),
    });
    for (const e of dueToday) config.notified_keys.push(`${e.uid}|today`);
  }
  if (dueTomorrow.length > 0) {
    sendNotification({
      title: t().notifyDueTomorrow(dueTomorrow.length),
      body: dueTomorrow.map(describe).join("\n"),
    });
    for (const e of dueTomorrow) config.notified_keys.push(`${e.uid}|tomorrow`);
  }
  await saveConfig();
}

// --- Wiring -----------------------------------------------------------

icsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const link = icsUrlInput.value.trim();
  if (!link) {
    settingsStatus.textContent = t().pasteLinkFirst;
    return;
  }
  config.ics_url = link;
  await saveConfig();
  settingsStatus.textContent = "";
  settingsCard.hidden = true;
  void syncCalendar();
});

calendarLinkButton.addEventListener("click", () => {
  settingsCard.hidden = !settingsCard.hidden;
  if (!settingsCard.hidden) icsUrlInput.focus();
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

// "Sync now" in the menu bar / tray menu.
void listen("tray-sync", () => {
  void syncCalendar();
});

languageSelect.addEventListener("change", async () => {
  config.language = languageSelect.value as Language;
  await saveConfig();
  applyLanguage();
});

forgetLoginButton.addEventListener("click", async () => {
  try {
    await invoke("forget_login");
  } catch (err) {
    signInStatus.textContent = String(err);
  }
  await refreshSavedLogin();
});

loginPassword.addEventListener("keydown", (e) => {
  if (e.key === "Enter") void signIn();
});

window.addEventListener("DOMContentLoaded", async () => {
  await loadConfig();
  applyLanguage();
  await refreshSavedLogin();
  startBackgroundWork();
  showGate(t().signInChecking);
  signInButton.disabled = true;
  let signInAutomatically = false;
  try {
    if (await checkSession()) {
      enterApp();
    } else {
      showGate("");
      signInAutomatically = savedUsername !== null;
    }
  } catch (err) {
    showGate(t().cantReachBlackboard(String(err)));
  } finally {
    signInButton.disabled = false;
  }
  if (signInAutomatically) void signIn(true);
});
