// English / Spanish text for the whole app.
//
// Every visible string goes through `t()`. Static text in index.html is
// marked with data-i18n="key" (text), data-i18n-placeholder="key" or
// data-i18n-title="key" and filled in by `applyStaticText()`.
// Course names, topics and deadline titles come from Blackboard and are
// shown as they are.

export type Language = "en" | "es";

/** Plural helper: picks the singular or plural form for n. */
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

const en = {
  appSubtitle: "Blackboard assignments & courses, in one place",
  calendarLink: "Calendar link",
  signOut: "Sign out",
  languageLabel: "Language",

  settingsTitle: "Settings",
  settingsDone: "Done",
  settingsGeneral: "General",
  settingsBlackboard: "University & Blackboard",
  settingSaved: "Saved.",
  defaultViewLabel: "Upcoming opens in",
  defaultViewHint: "The view the app starts in. Same on all your devices.",
  defaultViewLast: "The last one I used",
  siteLabel: "University website",
  siteHint: "Your university's Blackboard address. Changing it asks you to sign in there.",
  siteChangedSignIn: "University website changed. Sign in to continue.",
  loginLabel: "Saved login",
  noSavedLogin: "No login saved on this device.",
  changeLogin: "Change login",
  addLogin: "Save a login",
  loginBothNeeded: "Type both your username and password.",
  loginSaved: "Login saved. It's used from your next sign-in.",
  settingsCourses: "Courses",
  settingsReminders: "Reminders",
  rowDetailsHint: "Tap for the course and notes",
  settingsSync: "Sync",
  settingsAbout: "About",
  settingsDev: "Developer",
  aboutVersion: (v: string) => `Version ${v}`,
  aboutWhat: "Your Blackboard deadlines, news and courses in one place, with reminders.",
  aboutDataLabel: "Your data",
  aboutData:
    "Settings and your own items are saved on this device. Your login is in the Keychain (Credential Manager on Windows). If sync is on, an encrypted copy is kept online that only your devices can read.",
  aboutCreditsLabel: "Credits",
  aboutCredits: "Built with Tauri. Settings icon from Feather (MIT licence).",
  devTapsLeft: (n: number) => `${n} more ${plural(n, "tap", "taps")} to turn on developer options.`,
  devNowOn: "Developer options are on (on this device). See Developer.",
  devAlreadyOn: "Developer options are already on.",
  devNowOff: "Developer options are off.",
  devHint: "For checking that things work. Only on this device.",
  devTestReminder: "Test reminder",
  devTestReminderHint: "Computers: right away. Phones: in 10 seconds, so you can lock the phone first.",
  devSend: "Send",
  devTestTitle: "Test reminder",
  devTestBody: "Reminders work on this device.",
  devTestSent: "Sent.",
  devTestScheduled: "Arrives in 10 seconds.",
  devNoPermission: "Notifications are turned off for Academics in the system settings.",
  devUpcomingReminders: "Upcoming reminders",
  devNone: "None.",
  devMore: (n: number) => `…and ${n} more`,
  devSyncLog: "Sync log (since the app opened)",
  devSyncWhy: {
    timer: "Every 30 s",
    focus: "Back to the app",
    change: "Changed here",
    start: "App opened",
    manual: "Sync now",
    again: "Changed during a sync",
  },
  devSyncSent: "sent",
  devSyncReceived: "received",
  devSyncBoth: "sent and received",
  devSyncNothing: "nothing new",
  devSyncError: (code: string) => `failed: ${code}`,
  devResets: "Resets",
  devClearNotified: "Forget sent reminders",
  devResetUpdates: "Re-check new content",
  devClearedNotified: "Done: reminders already sent may come again.",
  devUpdatesReset: "Done: new content is being checked again from scratch.",
  devTurnOff: "Turn off developer options",
  syncThisDevice: "Sync this device",
  syncOffHere: "Off on this device. Changes made here stay here until you turn it back on.",
  syncSignInFirst: "Sign in to Blackboard to sync.",
  syncedAt: (time: string) => `Synced at ${time}. It syncs after every change, when you come back to the app, and every 30 seconds while it's open.`,
  syncDevicesNow: "Sync now",
  syncWhatLabel: "What syncs",
  syncWhat:
    "Done marks, your own assignments and exams, course names, colours and on/off, professor fixes, read news, the view Upcoming opens in, and reminder settings.",
  syncNotWhat:
    "Not synced (each device has its own): language, university website, how often to check Blackboard, folded cards.",
  syncPrivacyLabel: "Privacy",
  syncPrivacy:
    "Encrypted on your device with a key made from your Blackboard password, which never leaves it. The server only stores data it can't read.",
  remindersHint:
    "Same on all your devices. Phones remind you even when the app is closed; computers while it's running (it stays in the menu bar).",
  remindDayBefore: "The day before",
  remindDayBeforeHint: "“Due tomorrow”: at a time you choose, or exactly 24 hours before each deadline (18:00 for all-day ones).",
  remindAtTime: "At",
  reminderBadTime: "Type the time as hh:mm (24 h), e.g. 18:30. The previous time is kept.",
  remindSameTime: "24 hours before",
  remindSameDay: "On the day",
  remindSameDayHint: "“Due today”, for what's still ahead at that time.",
  remindExams: "Exams: an earlier reminder",
  remindExamsHint: "For items marked as exams, at the day-before reminder's time (18:00 if that one is off).",
  remindExamsOff: "No",
  remindExams2: "2 days before",
  remindExams3: "3 days before",
  remindExams7: "A week before",
  coursesSettingsHint:
    "Turn a course off to hide its deadlines, news and reminders. Give it a shorter name, or tap its dot to pick a colour. Same on all your devices.",
  coursesOnGroup: "On",
  coursesOffGroup: "Hidden courses",
  courseColor: "Colour",
  courseColorFor: (name: string) => `Colour for ${name}`,
  colorNumber: (n: number) => `Colour ${n}`,
  renameCourse: (name: string) => `Your name for ${name}`,
  onBlackboardAs: (name: string) => `On Blackboard: ${name}`,
  courseOnOff: "Show this course",
  showCourseNamed: (name: string) => `Show ${name}`,
  hiddenDeadlines: (n: number) =>
    `${n} ${plural(n, "deadline", "deadlines")} hidden from courses you turned off`,
  checkEveryLabel: "Check Blackboard for new deadlines and news",
  downloadFolderLabel: "Save files in",
  downloadFolderHint: "Files you download from Updates go here, sorted by course. On this computer only.",
  downloadFolderChoose: "Choose folder…",
  downloadFolderDefault: "Use the default",
  downloadFolderMissing: "The folder for downloads isn't there any more: choose another in Settings → General.",
  checkEveryHint: "Only on this device. It always checks once when the app opens.",
  checkOnOpen: "When I open the app",
  check15: "Every 15 minutes",
  check30: "Every 30 minutes",
  check60: "Every hour",
  checkManual: "Only when I press Sync now",

  signInTitle: "Sign in to Blackboard",
  signInHint:
    "The app uses your Blackboard account to find which course each deadline belongs to. " +
    "Type your university username and password to sign in automatically, or leave them empty " +
    "and sign in yourself in the window that opens.",
  signInButton: "Sign in",
  username: "University username",
  password: "Password",
  rememberLogin: "Remember on this computer (saved in the Keychain)",
  savedLoginAs: (user: string) => `Signs in automatically as ${user}.`,
  forgetLogin: "Forget saved login",
  signingIn: "Signing in to Blackboard…",
  autoSignInFailed:
    "Couldn't sign in automatically. Finish in the Blackboard window, or forget the saved login if your password changed.",
  signInChecking: "Checking your Blackboard sign-in…",
  signInBadUrl: "That doesn't look like a web address, e.g. https://ucjc.blackboard.com",
  signInWaiting: "Sign in in the Blackboard window. It closes by itself once you're in.",
  signInWindowClosed: "The sign-in window was closed before signing in finished.",
  signInTimeout: "Stopped waiting after 10 minutes. Press Sign in to try again.",
  signInOpenFailed: (err: string) => `Couldn't open the sign-in window: ${err}`,
  phoneSignInHint:
    "The app uses your Blackboard account to find which course each deadline belongs to. " +
    "Type your university username and password: the app signs in for you.",
  phoneNeedsLogin: "Type your university username and password first.",
  phoneWrongLogin: "Blackboard didn't accept that username and password. Check them and try again.",
  phoneSignInFailed: (err: string) => `Couldn't sign in: ${err}`,
  rememberLoginPhone: "Remember on this phone (saved in the Keychain)",
  signedOut: "Signed out.",
  sessionEnded: "Your Blackboard session ended. Sign in again.",
  cantReachBlackboard: (err: string) => `Couldn't reach Blackboard: ${err}`,

  calendarHint:
    "From Blackboard: Calendario > Ajustes del calendario > the “…” menu > " +
    "Compartir calendario. Paste the link it gives you below. It's stored only on this computer.",
  save: "Save",
  pasteLinkFirst: "Paste your calendar link first.",

  upcoming: "Upcoming",
  syncNow: "Sync now",
  syncing: "Syncing…",
  synced: (time: string) => `Synced ${time}`,
  syncedDetail: (events: number, minutes: number | null) =>
    `${events} ${plural(events, "event", "events")}. ` +
    (minutes === null ? "Checks again when you open the app." : `Checks again every ${minutes} minutes.`),
  syncFailed: (err: string) => `Sync failed: ${err}`,
  addLinkFirst: "Add your calendar link first.",
  noCalendarYet: "No calendar synced yet.",
  signInToSync: "Sign in to Blackboard to load your deadlines.",
  deviceSynced: "Synced",
  deviceSyncedDetail: "Done marks, your own items and course fixes are the same on all your devices.",
  deviceSyncing: "Syncing…",
  deviceSyncOff: "Sync off",
  deviceSyncNeedsPassword: "To sync with your other devices, sign out and sign in again with your username and password.",
  deviceSyncWrongKey: "Your synced data was set up with a different password. Sign in on a device that still uses it once, so it can switch over.",
  deviceSyncFailed: "Sync failed",
  nothingYet: "Nothing here yet. Try Sync now.",
  nothingDue: "Nothing due right now.",
  showingOnly: (course: string) => `Showing only ${course}`,
  showAll: "Show all",
  done: "Done",
  undo: "Undo",
  addItem: "+ Add",
  addItemHint: "Add an assignment or exam that isn't on Blackboard",
  addItemTitle: "Add an assignment or exam",
  editItemTitle: "Edit",
  itemTitle: "Title",
  itemType: "Type",
  typeAssignment: "Assignment",
  typeExam: "Exam",
  itemCourse: "Course",
  noCourse: "None (grey)",
  itemDate: "Date",
  itemTime: "Time (optional, 24 h)",
  datePlaceholder: "dd/mm/yyyy",
  pickDate: "Pick from a calendar",
  badDate: "Type the date as dd/mm/yyyy, e.g. 05/03/2027",
  badTime: "Type the time as hh:mm (24 h), e.g. 14:30, or leave it empty",
  itemNotes: "Notes (optional)",
  cancel: "Cancel",
  deleteItem: "Delete",
  deleteSure: "Click again to delete",
  editItem: "Edit",
  examBadge: "Exam",
  ownBadgeHint: "Added by you",
  allDay: "All day",
  pastDeadlines: (n: number) => `Past deadlines (${n})`,
  groupOverdue: "Overdue",
  groupToday: "Today",
  viewLabel: "View",
  viewList: "List",
  viewWeek: "Week",
  viewMonth: "Month",
  previous: "Previous",
  next: "Next",
  todayButton: "Today",
  moreCount: (n: number) => `+${n} more`,
  nothingThisDay: "Nothing due this day.",
  groupTomorrow: "Tomorrow",
  groupWeek: "Next 7 days",
  groupLater: "Later",

  courses: "Courses",
  coursesHint:
    "Your courses this academic year, from Blackboard. Click a course to see only its deadlines.",
  loadingCourses: "Loading your courses from Blackboard…",
  noCurrentCourses: "No current courses found.",
  unmatched: (n: number) =>
    `${n} ${plural(n, "deadline", "deadlines")} couldn't be matched to a course.`,
  coursesUpdateFailed: (err: string) => `Couldn't update courses from Blackboard: ${err}`,
  nothingDueShort: "nothing due",
  upcomingCount: (n: number) => `${n} upcoming`,
  filterByCourse: "Click to show only this course's deadlines",
  more: "More",
  moreFor: (course: string) => `More options for ${course}`,
  hideCourse: "Hide course",
  showCourse: "Show course",
  addProfessor: "Add professor",
  topicsDone: (done: number, n: number) => `Topics (${done} of ${n} done)`,
  topicProgressTitle: "Topics ticked off",
  showPastCourses: (n: number) => `Show hidden courses (${n})`,
  hidePastCourses: "Collapse hidden courses",

  updates: "Updates",
  addedToggle: "Added",
  addedTitle: "Also show new content professors add to your courses",
  markAllRead: "Mark all as read",
  newCount: (n: number) => `${n} new`,
  unread: "New",
  loadingUpdates: "Checking Blackboard for updates…",
  noUpdates: (days: number) => `Nothing new in the last ${days} days.`,
  updatesFailed: (err: string) => `Couldn't check for updates: ${err}`,
  kindAnnouncement: "Announcement",
  kindNewGrade: "New grade",
  kindGradeChanged: "Grade changed",
  kindAdded: "Added",
  showMore: (n: number) => `Show ${n} more`,
  showLess: "Show less",
  addedClickHint: "Click to download (or open in Blackboard if it isn't a file)",
  downloading: "Downloading…",
  savedTo: (course: string) => `Saved in Downloads › Academics › ${course}`,
  savedFiles: (n: number, course: string) => `${n} files saved in Downloads › Academics › ${course}`,
  openedInBlackboard: "No file to download: opened it instead",
  savedToPhone: (course: string) => `Saved in Files › Academics › ${course}`,
  savedFilesPhone: (n: number, course: string) => `${n} files saved in Files › Academics › ${course}`,
  downloadFailed: (err: string) => `Couldn't download: ${err}`,
  notifyAnnouncements: (n: number) => (n === 1 ? "New announcement" : `${n} new announcements`),
  notifyGrades: (n: number) => (n === 1 ? "New grade" : `${n} new grades`),

  notifyDueToday: (n: number) => (n === 1 ? "Due today" : `${n} things due today`),
  notifyDueTomorrow: (n: number) => (n === 1 ? "Due tomorrow" : `${n} things due tomorrow`),
  notifyExamSoon: (n: number, days: number) =>
    `${n === 1 ? "Exam" : `${n} exams`} in ${days === 7 ? "a week" : `${days} days`}`,

  trayOpen: "Open Academics",
  trayAdd: "Quick add…",
  traySync: "Sync now",
  trayLogin: "Start at login",
  trayQuit: "Quit Academics",
};

type Strings = typeof en;

const es: Strings = {
  appSubtitle: "Entregas y asignaturas de Blackboard, en un solo sitio",
  calendarLink: "Enlace del calendario",
  signOut: "Cerrar sesión",
  languageLabel: "Idioma",

  settingsTitle: "Ajustes",
  settingsDone: "Hecho",
  settingsGeneral: "General",
  settingsBlackboard: "Universidad y Blackboard",
  settingSaved: "Guardado.",
  defaultViewLabel: "Próximas entregas se abre en",
  defaultViewHint: "La vista con la que empieza la app. Igual en todos tus dispositivos.",
  defaultViewLast: "La última que usé",
  siteLabel: "Web de la universidad",
  siteHint: "La dirección de Blackboard de tu universidad. Si la cambias, tendrás que iniciar sesión allí.",
  siteChangedSignIn: "Has cambiado la web de la universidad. Inicia sesión para seguir.",
  loginLabel: "Inicio de sesión guardado",
  noSavedLogin: "No hay ningún inicio de sesión guardado en este dispositivo.",
  changeLogin: "Cambiar",
  addLogin: "Guardar un inicio de sesión",
  loginBothNeeded: "Escribe tu usuario y tu contraseña.",
  loginSaved: "Guardado. Se usará la próxima vez que inicies sesión.",
  settingsCourses: "Asignaturas",
  settingsReminders: "Avisos",
  rowDetailsHint: "Toca para ver la asignatura y las notas",
  settingsSync: "Sincronización",
  settingsAbout: "Acerca de",
  settingsDev: "Desarrollo",
  aboutVersion: (v) => `Versión ${v}`,
  aboutWhat: "Tus entregas, novedades y asignaturas de Blackboard en un solo sitio, con avisos.",
  aboutDataLabel: "Tus datos",
  aboutData:
    "Los ajustes y tus entregas propias se guardan en este dispositivo. Tu inicio de sesión, en el Llavero (Administrador de credenciales en Windows). Si la sincronización está activada, se guarda una copia cifrada en línea que solo pueden leer tus dispositivos.",
  aboutCreditsLabel: "Créditos",
  aboutCredits: "Hecha con Tauri. Icono de ajustes de Feather (licencia MIT).",
  devTapsLeft: (n) => `${n} ${plural(n, "toque más", "toques más")} para activar las opciones de desarrollo.`,
  devNowOn: "Opciones de desarrollo activadas (en este dispositivo). Mira en Desarrollo.",
  devAlreadyOn: "Las opciones de desarrollo ya están activadas.",
  devNowOff: "Opciones de desarrollo desactivadas.",
  devHint: "Para comprobar que todo funciona. Solo en este dispositivo.",
  devTestReminder: "Aviso de prueba",
  devTestReminderHint: "Ordenador: al momento. Teléfono: en 10 segundos, para que puedas bloquearlo antes.",
  devSend: "Enviar",
  devTestTitle: "Aviso de prueba",
  devTestBody: "Los avisos funcionan en este dispositivo.",
  devTestSent: "Enviado.",
  devTestScheduled: "Llega en 10 segundos.",
  devNoPermission: "Las notificaciones de Academics están desactivadas en los ajustes del sistema.",
  devUpcomingReminders: "Próximos avisos",
  devNone: "Ninguno.",
  devMore: (n) => `…y ${n} más`,
  devSyncLog: "Registro de sincronización (desde que se abrió la app)",
  devSyncWhy: {
    timer: "Cada 30 s",
    focus: "Vuelta a la app",
    change: "Cambio aquí",
    start: "App abierta",
    manual: "Sincronizar ahora",
    again: "Cambio durante otra sincronización",
  },
  devSyncSent: "enviado",
  devSyncReceived: "recibido",
  devSyncBoth: "enviado y recibido",
  devSyncNothing: "nada nuevo",
  devSyncError: (code) => `error: ${code}`,
  devResets: "Reinicios",
  devClearNotified: "Olvidar avisos enviados",
  devResetUpdates: "Volver a buscar contenido nuevo",
  devClearedNotified: "Hecho: los avisos ya enviados pueden volver a llegar.",
  devUpdatesReset: "Hecho: se vuelve a buscar contenido nuevo desde cero.",
  devTurnOff: "Desactivar las opciones de desarrollo",
  syncThisDevice: "Sincronizar este dispositivo",
  syncOffHere: "Desactivada en este dispositivo. Lo que cambies aquí se queda aquí hasta que la vuelvas a activar.",
  syncSignInFirst: "Inicia sesión en Blackboard para sincronizar.",
  syncedAt: (time) => `Sincronizado a las ${time}. Se sincroniza tras cada cambio, al volver a la app y cada 30 segundos mientras está abierta.`,
  syncDevicesNow: "Sincronizar ahora",
  syncWhatLabel: "Qué se sincroniza",
  syncWhat:
    "Las marcas de Hecho, tus entregas y exámenes propios, los nombres, colores y activación de las asignaturas, los profesores corregidos, las novedades leídas, la vista con la que se abre Próximas entregas y los ajustes de avisos.",
  syncNotWhat:
    "No se sincroniza (cada dispositivo tiene el suyo): idioma, web de la universidad, cada cuánto mirar Blackboard y las tarjetas plegadas.",
  syncPrivacyLabel: "Privacidad",
  syncPrivacy:
    "Se cifra en tu dispositivo con una clave hecha a partir de tu contraseña de Blackboard, que nunca sale de él. El servidor solo guarda datos que no puede leer.",
  remindersHint:
    "Igual en todos tus dispositivos. El teléfono avisa aunque la app esté cerrada; el ordenador, mientras la app está abierta (se queda en la barra de menús).",
  remindDayBefore: "El día anterior",
  remindDayBeforeHint: "«Entrega mañana»: a la hora que elijas, o justo 24 horas antes de cada entrega (18:00 si no tiene hora).",
  remindAtTime: "A las",
  reminderBadTime: "Escribe la hora como hh:mm (24 h), p. ej. 18:30. Se mantiene la hora anterior.",
  remindSameTime: "24 horas antes",
  remindSameDay: "El mismo día",
  remindSameDayHint: "«Entrega hoy», con lo que aún queda a esa hora.",
  remindExams: "Exámenes: un aviso antes",
  remindExamsHint: "Para lo marcado como examen, a la hora del aviso del día anterior (18:00 si ese aviso está desactivado).",
  remindExamsOff: "No",
  remindExams2: "2 días antes",
  remindExams3: "3 días antes",
  remindExams7: "Una semana antes",
  coursesSettingsHint:
    "Desactiva una asignatura para ocultar sus entregas, novedades y avisos. Ponle un nombre más corto, o toca su punto para elegir un color. Igual en todos tus dispositivos.",
  coursesOnGroup: "Activadas",
  coursesOffGroup: "Asignaturas ocultas",
  courseColor: "Color",
  courseColorFor: (name) => `Color de ${name}`,
  colorNumber: (n) => `Color ${n}`,
  renameCourse: (name) => `Tu nombre para ${name}`,
  onBlackboardAs: (name) => `En Blackboard: ${name}`,
  courseOnOff: "Mostrar esta asignatura",
  showCourseNamed: (name) => `Mostrar ${name}`,
  hiddenDeadlines: (n) =>
    `${n} ${plural(n, "entrega oculta", "entregas ocultas")} de asignaturas desactivadas`,
  checkEveryLabel: "Buscar entregas y novedades en Blackboard",
  downloadFolderLabel: "Guardar archivos en",
  downloadFolderHint: "Los archivos que descargas desde Novedades van aquí, ordenados por asignatura. Solo en este ordenador.",
  downloadFolderChoose: "Elegir carpeta…",
  downloadFolderDefault: "Usar la predeterminada",
  downloadFolderMissing: "La carpeta de descargas ya no existe: elige otra en Ajustes → General.",
  checkEveryHint: "Solo en este dispositivo. Siempre mira una vez al abrir la app.",
  checkOnOpen: "Al abrir la app",
  check15: "Cada 15 minutos",
  check30: "Cada 30 minutos",
  check60: "Cada hora",
  checkManual: "Solo al pulsar Sincronizar",

  signInTitle: "Inicia sesión en Blackboard",
  signInHint:
    "La app usa tu cuenta de Blackboard para saber a qué asignatura pertenece cada entrega. " +
    "Escribe tu usuario y contraseña de la universidad para entrar automáticamente, o déjalos vacíos " +
    "y entra tú en la ventana que se abre.",
  signInButton: "Iniciar sesión",
  username: "Usuario de la universidad",
  password: "Contraseña",
  rememberLogin: "Recordar en este ordenador (se guarda en el Llavero)",
  savedLoginAs: (user) => `Inicia sesión automáticamente como ${user}.`,
  forgetLogin: "Olvidar inicio de sesión",
  signingIn: "Iniciando sesión en Blackboard…",
  autoSignInFailed:
    "No se pudo iniciar sesión automáticamente. Termina en la ventana de Blackboard, u olvida el inicio de sesión guardado si cambiaste la contraseña.",
  signInChecking: "Comprobando tu sesión de Blackboard…",
  signInBadUrl: "Eso no parece una dirección web, p. ej. https://ucjc.blackboard.com",
  signInWaiting: "Inicia sesión en la ventana de Blackboard. Se cierra sola cuando hayas entrado.",
  signInWindowClosed: "La ventana de inicio de sesión se cerró antes de terminar.",
  signInTimeout: "Se dejó de esperar tras 10 minutos. Pulsa Iniciar sesión para volver a intentarlo.",
  signInOpenFailed: (err) => `No se pudo abrir la ventana de inicio de sesión: ${err}`,
  phoneSignInHint:
    "La app usa tu cuenta de Blackboard para saber a qué asignatura pertenece cada entrega. " +
    "Escribe tu usuario y contraseña de la universidad: la app inicia sesión por ti.",
  phoneNeedsLogin: "Escribe primero tu usuario y contraseña de la universidad.",
  phoneWrongLogin: "Blackboard no ha aceptado ese usuario y contraseña. Revísalos y vuelve a intentarlo.",
  phoneSignInFailed: (err) => `No se pudo iniciar sesión: ${err}`,
  rememberLoginPhone: "Recordar en este teléfono (guardado en el Llavero)",
  signedOut: "Sesión cerrada.",
  sessionEnded: "Tu sesión de Blackboard ha caducado. Vuelve a iniciar sesión.",
  cantReachBlackboard: (err) => `No se pudo conectar con Blackboard: ${err}`,

  calendarHint:
    "En Blackboard: Calendario > Ajustes del calendario > menú “…” > " +
    "Compartir calendario. Pega aquí el enlace que te da. Solo se guarda en este ordenador.",
  save: "Guardar",
  pasteLinkFirst: "Primero pega el enlace de tu calendario.",

  upcoming: "Próximas entregas",
  syncNow: "Sincronizar",
  syncing: "Sincronizando…",
  synced: (time) => `Sincronizado a las ${time}`,
  syncedDetail: (events, minutes) =>
    `${events} ${plural(events, "evento", "eventos")}. ` +
    (minutes === null ? "Vuelve a mirar al abrir la app." : `Vuelve a mirar cada ${minutes} minutos.`),
  syncFailed: (err) => `Error al sincronizar: ${err}`,
  addLinkFirst: "Primero añade el enlace de tu calendario.",
  noCalendarYet: "Todavía no se ha sincronizado el calendario.",
  signInToSync: "Inicia sesión en Blackboard para cargar tus entregas.",
  deviceSynced: "Sincronizado",
  deviceSyncedDetail: "Las marcas de Hecho, tus entregas propias y los ajustes de asignaturas son iguales en todos tus dispositivos.",
  deviceSyncing: "Sincronizando…",
  deviceSyncOff: "Sincronización desactivada",
  deviceSyncNeedsPassword: "Para sincronizar con tus otros dispositivos, cierra sesión y vuelve a iniciarla con tu usuario y contraseña.",
  deviceSyncWrongKey: "Tus datos sincronizados se configuraron con otra contraseña. Inicia sesión una vez en un dispositivo que aún la use para que se actualicen.",
  deviceSyncFailed: "Error al sincronizar",
  nothingYet: "Aún no hay nada. Prueba a sincronizar.",
  nothingDue: "No tienes entregas pendientes.",
  showingOnly: (course) => `Solo ${course}`,
  showAll: "Ver todas",
  done: "Hecho",
  undo: "Deshacer",
  addItem: "+ Añadir",
  addItemHint: "Añadir una entrega o examen que no está en Blackboard",
  addItemTitle: "Añadir una entrega o examen",
  editItemTitle: "Editar",
  itemTitle: "Título",
  itemType: "Tipo",
  typeAssignment: "Entrega",
  typeExam: "Examen",
  itemCourse: "Asignatura",
  noCourse: "Ninguna (gris)",
  itemDate: "Fecha",
  itemTime: "Hora (opcional, 24 h)",
  datePlaceholder: "dd/mm/aaaa",
  pickDate: "Elegir en un calendario",
  badDate: "Escribe la fecha como dd/mm/aaaa, p. ej. 05/03/2027",
  badTime: "Escribe la hora como hh:mm (24 h), p. ej. 14:30, o déjala vacía",
  itemNotes: "Notas (opcional)",
  cancel: "Cancelar",
  deleteItem: "Eliminar",
  deleteSure: "Pulsa otra vez para eliminar",
  editItem: "Editar",
  examBadge: "Examen",
  ownBadgeHint: "Añadido por ti",
  allDay: "Todo el día",
  pastDeadlines: (n) => `Entregas pasadas (${n})`,
  groupOverdue: "Atrasadas",
  groupToday: "Hoy",
  viewLabel: "Vista",
  viewList: "Lista",
  viewWeek: "Semana",
  viewMonth: "Mes",
  previous: "Anterior",
  next: "Siguiente",
  todayButton: "Hoy",
  moreCount: (n) => `+${n} más`,
  nothingThisDay: "No hay entregas este día.",
  groupTomorrow: "Mañana",
  groupWeek: "Próximos 7 días",
  groupLater: "Más adelante",

  courses: "Asignaturas",
  coursesHint:
    "Tus asignaturas de este curso, desde Blackboard. Pulsa una asignatura para ver solo sus entregas.",
  loadingCourses: "Cargando tus asignaturas de Blackboard…",
  noCurrentCourses: "No se han encontrado asignaturas de este curso.",
  unmatched: (n) =>
    `${n} ${plural(n, "entrega no se pudo", "entregas no se pudieron")} asociar a una asignatura.`,
  coursesUpdateFailed: (err) => `No se pudieron actualizar las asignaturas: ${err}`,
  nothingDueShort: "sin entregas",
  upcomingCount: (n) => `${n} ${plural(n, "pendiente", "pendientes")}`,
  filterByCourse: "Pulsa para ver solo las entregas de esta asignatura",
  more: "Más",
  moreFor: (course) => `Más opciones de ${course}`,
  hideCourse: "Ocultar asignatura",
  showCourse: "Mostrar asignatura",
  addProfessor: "Añadir profesor",
  topicsDone: (done, n) => `Temas (${done} de ${n} hechos)`,
  topicProgressTitle: "Temas marcados como hechos",
  showPastCourses: (n) => `Ver asignaturas ocultas (${n})`,
  hidePastCourses: "Plegar asignaturas ocultas",

  updates: "Novedades",
  addedToggle: "Añadido",
  addedTitle: "Mostrar también el contenido nuevo que añaden los profesores",
  markAllRead: "Marcar todo como leído",
  newCount: (n) => (n === 1 ? "1 nueva" : `${n} nuevas`),
  unread: "Nuevo",
  loadingUpdates: "Buscando novedades en Blackboard…",
  noUpdates: (days) => `Nada nuevo en los últimos ${days} días.`,
  updatesFailed: (err) => `No se pudieron buscar novedades: ${err}`,
  kindAnnouncement: "Anuncio",
  kindNewGrade: "Nota nueva",
  kindGradeChanged: "Nota cambiada",
  kindAdded: "Añadido",
  showMore: (n) => `Ver ${n} más`,
  showLess: "Ver menos",
  addedClickHint: "Pulsa para descargar (o abrir en Blackboard si no es un archivo)",
  downloading: "Descargando…",
  savedTo: (course) => `Guardado en Descargas › Academics › ${course}`,
  savedFiles: (n, course) => `${n} archivos guardados en Descargas › Academics › ${course}`,
  openedInBlackboard: "No hay archivo que descargar: se ha abierto en su lugar",
  savedToPhone: (course) => `Guardado en Archivos › Academics › ${course}`,
  savedFilesPhone: (n, course) => `${n} archivos guardados en Archivos › Academics › ${course}`,
  downloadFailed: (err) => `No se pudo descargar: ${err}`,
  notifyAnnouncements: (n) => (n === 1 ? "Anuncio nuevo" : `${n} anuncios nuevos`),
  notifyGrades: (n) => (n === 1 ? "Nota nueva" : `${n} notas nuevas`),

  notifyDueToday: (n) => (n === 1 ? "Entrega hoy" : `${n} entregas hoy`),
  notifyDueTomorrow: (n) => (n === 1 ? "Entrega mañana" : `${n} entregas mañana`),
  notifyExamSoon: (n, days) =>
    `${n === 1 ? "Examen" : `${n} exámenes`} ${days === 7 ? "dentro de una semana" : `dentro de ${days} días`}`,

  trayOpen: "Abrir Academics",
  trayAdd: "Añadir rápido…",
  traySync: "Sincronizar",
  trayLogin: "Abrir al iniciar sesión",
  trayQuit: "Salir de Academics",
};

const dictionaries: Record<Language, Strings> = { en, es };

let current: Language = "en";

/** The language to use when none was chosen: Spanish if the computer is in Spanish. */
export function defaultLanguage(): Language {
  return navigator.language.toLowerCase().startsWith("es") ? "es" : "en";
}

export function setLanguage(language: Language): void {
  current = language;
  document.documentElement.lang = language;
}

export function getLanguage(): Language {
  return current;
}

/** The locale for dates and times: 24-hour clock in both languages. */
export function locale(): string {
  return current === "es" ? "es-ES" : "en-GB";
}

/** The current language's text. Use as `t().save` or `t().synced(time)`. */
export function t(): Strings {
  return dictionaries[current];
}

/** Fills in the static text marked with data-i18n attributes in index.html. */
export function applyStaticText(): void {
  const strings = t() as Record<string, unknown>;
  const text = (key: string | undefined) => {
    const value = key ? strings[key] : undefined;
    return typeof value === "string" ? value : null;
  };
  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    const value = text(el.dataset.i18n);
    if (value !== null) el.textContent = value;
  });
  document.querySelectorAll<HTMLInputElement>("[data-i18n-placeholder]").forEach((el) => {
    const value = text(el.dataset.i18nPlaceholder);
    if (value !== null) el.placeholder = value;
  });
  document.querySelectorAll<HTMLElement>("[data-i18n-title]").forEach((el) => {
    const value = text(el.dataset.i18nTitle);
    if (value !== null) el.title = value;
  });
}
