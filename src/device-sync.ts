// What syncs between your devices, and how two devices' changes are merged.
//
// The synced data is a "document" of small entries, each stamped with when it
// last changed. Merging two documents keeps, per entry, the newer one: so a
// Done mark set on the iPhone and a professor fixed on the Mac both survive,
// whatever order the devices sync in. Encryption and the server are in Rust
// (src-tauri/src/sync.rs); this file never sees a key.

/** One synced value and when it last changed (ms since 1970). */
export interface Stamped<T> {
  value: T;
  at: number;
}

export interface SyncDoc {
  v: 1;
  /** Deadline uid → marked Done or not. */
  done: Record<string, Stamped<boolean>>;
  /** Own item id → the item, or null once deleted. */
  own: Record<string, Stamped<unknown | null>>;
  /** Course id → "hidden" / "shown" (your fix to current/past), or null (automatic). */
  courses: Record<string, Stamped<"hidden" | "shown" | null>>;
  /** Course id → your professor fix, or null (from Blackboard). */
  professors: Record<string, Stamped<string | null>>;
  /** Updates: "Mark all as read" time, and items opened since. */
  read_before: Stamped<string | null>;
  read_ids: Record<string, number>;
  /** Settings that follow you between devices (e.g. default_view). Missing in
   *  documents made before v0.10: then empty. */
  prefs: Record<string, Stamped<unknown>>;
}

export function emptyDoc(): SyncDoc {
  return {
    v: 1,
    done: {},
    own: {},
    courses: {},
    professors: {},
    read_before: { value: null, at: 0 },
    read_ids: {},
    prefs: {},
  };
}

/** The parts of the app's settings that sync. */
export interface Syncable {
  done_event_ids: string[];
  own_items: { id: string }[];
  hidden_course_ids: string[];
  shown_course_ids: string[];
  /** Courses known on this device, with their professor fix (or null). */
  professors: Record<string, string | null>;
  read_before: string | null;
  read_ids: string[];
  /** Synced settings, by name. */
  prefs: Record<string, unknown>;
}

function newer<T>(a: Stamped<T> | undefined, b: Stamped<T> | undefined): Stamped<T> | undefined {
  if (!a) return b;
  if (!b) return a;
  return b.at > a.at ? b : a;
}

function mergeMap<T>(
  a: Record<string, Stamped<T>>,
  b: Record<string, Stamped<T>>,
): Record<string, Stamped<T>> {
  const out: Record<string, Stamped<T>> = { ...a };
  for (const [key, entry] of Object.entries(b)) out[key] = newer(out[key], entry)!;
  return out;
}

/** Both devices' changes, keeping the newer one per entry. */
export function mergeDocs(a: SyncDoc, b: SyncDoc): SyncDoc {
  const readIds = { ...a.read_ids };
  for (const [id, at] of Object.entries(b.read_ids)) readIds[id] = Math.max(readIds[id] ?? 0, at);
  // "Mark all as read" only ever moves forward.
  const readBefore =
    (a.read_before.value ?? "") >= (b.read_before.value ?? "") ? a.read_before : b.read_before;
  return {
    v: 1,
    done: mergeMap(a.done, b.done),
    own: mergeMap(a.own, b.own),
    courses: mergeMap(a.courses, b.courses),
    professors: mergeMap(a.professors, b.professors),
    read_before: readBefore,
    read_ids: readIds,
    prefs: mergeMap(a.prefs ?? {}, b.prefs ?? {}),
  };
}

/** A setting's "nothing set" value: null, or an empty list. */
function isEmptyPref(value: unknown): boolean {
  return value === null || value === undefined || (Array.isArray(value) && value.length === 0);
}

/** Records what changed on this device since `doc` was last applied. */
export function captureLocal(doc: SyncDoc, local: Syncable, now = Date.now()): SyncDoc {
  const next: SyncDoc = structuredClone(doc);

  const done = new Set(local.done_event_ids);
  for (const uid of done) if (next.done[uid]?.value !== true) next.done[uid] = { value: true, at: now };
  for (const [uid, entry] of Object.entries(next.done)) {
    if (entry.value && !done.has(uid)) next.done[uid] = { value: false, at: now };
  }

  const own = new Map(local.own_items.map((item) => [item.id, item]));
  for (const [id, item] of own) {
    if (JSON.stringify(next.own[id]?.value ?? null) !== JSON.stringify(item)) {
      next.own[id] = { value: item, at: now };
    }
  }
  for (const [id, entry] of Object.entries(next.own)) {
    if (entry.value !== null && !own.has(id)) next.own[id] = { value: null, at: now };
  }

  const state = (id: string): "hidden" | "shown" | null =>
    local.hidden_course_ids.includes(id) ? "hidden" : local.shown_course_ids.includes(id) ? "shown" : null;
  const courseIds = new Set([
    ...local.hidden_course_ids,
    ...local.shown_course_ids,
    ...Object.keys(next.courses),
  ]);
  for (const id of courseIds) {
    if ((next.courses[id]?.value ?? null) !== state(id)) next.courses[id] = { value: state(id), at: now };
  }

  // Only courses this device knows: another device's courses stay as they are.
  for (const [id, professor] of Object.entries(local.professors)) {
    if ((next.professors[id]?.value ?? null) !== professor) {
      next.professors[id] = { value: professor, at: now };
    }
  }

  if (local.read_before !== next.read_before.value && (local.read_before ?? "") > (next.read_before.value ?? "")) {
    next.read_before = { value: local.read_before, at: now };
  }
  for (const id of local.read_ids) if (!(id in next.read_ids)) next.read_ids[id] = now;

  next.prefs ??= {};
  for (const [name, value] of Object.entries(local.prefs)) {
    if (JSON.stringify(next.prefs[name]?.value) !== JSON.stringify(value)) {
      // A setting this device has never synced that is still empty (a new
      // version's default: no topics ticked, no name) counts as the oldest,
      // so a value another device already set always wins over it.
      const neverSynced = !(name in next.prefs);
      next.prefs[name] = { value, at: neverSynced && isEmptyPref(value) ? 0 : now };
    }
  }

  return next;
}

/** The synced values to put back into the app's settings. */
export function docToLocal(doc: SyncDoc, known: Record<string, string | null>): Syncable {
  const professors: Record<string, string | null> = {};
  for (const id of Object.keys(known)) professors[id] = doc.professors[id]?.value ?? known[id];
  return {
    done_event_ids: Object.entries(doc.done)
      .filter(([, e]) => e.value)
      .map(([uid]) => uid),
    own_items: Object.values(doc.own)
      .map((e) => e.value)
      .filter((v): v is { id: string } => v !== null && typeof v === "object"),
    hidden_course_ids: Object.entries(doc.courses)
      .filter(([, e]) => e.value === "hidden")
      .map(([id]) => id),
    shown_course_ids: Object.entries(doc.courses)
      .filter(([, e]) => e.value === "shown")
      .map(([id]) => id),
    professors,
    read_before: doc.read_before.value,
    read_ids: Object.keys(doc.read_ids),
    prefs: Object.fromEntries(Object.entries(doc.prefs ?? {}).map(([name, e]) => [name, e.value])),
  };
}

/** Reads a document from the server's (decrypted) text; unknown or broken → empty. */
export function parseDoc(text: string): SyncDoc {
  try {
    const raw = JSON.parse(text);
    if (raw?.v !== 1) return emptyDoc();
    return mergeDocs(emptyDoc(), { ...emptyDoc(), ...raw });
  } catch {
    return emptyDoc();
  }
}
