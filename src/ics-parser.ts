// A small, hand-written parser for the subset of the iCalendar format
// (RFC 5545) that Blackboard's "Compartir calendario" feed actually uses.
// No dependency pulled in for this on purpose — the format is simple enough,
// and it means you can read every line of what's happening to your data.
//
// Checked against a real UCJC feed (December 2026): each VEVENT has DTSTART,
// DTEND, SUMMARY, UID, DTSTAMP and sometimes DESCRIPTION. No field names the
// course. The UID holds the Blackboard gradebook item id, e.g.
// "_blackboard.platform.gradebook2.GradableItem-_1109843_1", which main.ts
// matches against each course's gradebook items fetched from Blackboard.

export interface CalendarEvent {
  uid: string;
  summary: string;
  description: string;
  location: string;
  start: Date;
  end: Date | null;
  allDay: boolean;
  /** Blackboard gradebook item id from the UID (e.g. "_1109843_1"), if present. */
  gradebookItemId: string | null;
  /** Set for items you added yourself (not from the calendar feed). */
  ownId?: string;
  /** Your own items: their course, or null for none (grey). */
  courseId?: string | null;
  /** Your own items: true for an exam. */
  exam?: boolean;
}

/** Undo RFC 5545 TEXT escaping: \n \, \; \\ */
function unescapeText(value: string): string {
  return value
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

/** Undo RFC 5545 line folding: a CRLF/LF followed by a space or tab means
 *  "this is a continuation of the previous line", not a new line. */
function unfold(raw: string): string[] {
  const normalized = raw.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const unfolded: string[] = [];
  for (const line of lines) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else {
      unfolded.push(line);
    }
  }
  return unfolded;
}

/** Parses "NAME;PARAM=VALUE;PARAM2=VALUE2:the value" into its parts. */
function splitProperty(line: string): { name: string; params: Record<string, string>; value: string } {
  const colonIndex = line.indexOf(":");
  const head = colonIndex === -1 ? line : line.slice(0, colonIndex);
  const value = colonIndex === -1 ? "" : line.slice(colonIndex + 1);

  const [name, ...paramParts] = head.split(";");
  const params: Record<string, string> = {};
  for (const part of paramParts) {
    const eq = part.indexOf("=");
    if (eq !== -1) {
      params[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1);
    }
  }
  return { name: name.toUpperCase(), params, value };
}

/** Parses DTSTART/DTEND-style values: "20260527", "20260527T235900",
 *  or "20260527T235900Z". TZID (e.g. Europe/Madrid) is treated as local
 *  time in the browser's own timezone, which is fine as long as you're
 *  in the same timezone as your university — flag it in the README. */
function parseIcsDate(value: string): { date: Date; allDay: boolean } {
  const clean = value.trim();

  if (/^\d{8}$/.test(clean)) {
    const year = Number(clean.slice(0, 4));
    const month = Number(clean.slice(4, 6)) - 1;
    const day = Number(clean.slice(6, 8));
    return { date: new Date(year, month, day), allDay: true };
  }

  const match = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (!match) {
    // Fall back to "now" rather than throwing, so one malformed event
    // doesn't take down the whole sync.
    return { date: new Date(), allDay: false };
  }
  const [, y, mo, d, h, mi, s, zulu] = match;
  if (zulu) {
    return {
      date: new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s))),
      allDay: false,
    };
  }
  return {
    date: new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)),
    allDay: false,
  };
}

/** "_blackboard.platform.gradebook2.GradableItem-_1109843_1" -> "_1109843_1" */
function gradebookItemIdFromUid(uid: string): string | null {
  const match = uid.match(/GradableItem-(_\d+_\d+)$/);
  return match ? match[1] : null;
}

export function parseIcs(raw: string): CalendarEvent[] {
  const lines = unfold(raw);
  const events: CalendarEvent[] = [];
  let current: Record<string, string> | null = null;

  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      current = {};
      continue;
    }
    if (line === "END:VEVENT") {
      if (current) {
        const summary = unescapeText(current.SUMMARY ?? "(untitled)");
        const startInfo = current.DTSTART ? parseIcsDate(current.DTSTART) : { date: new Date(), allDay: false };
        const endInfo = current.DTEND ? parseIcsDate(current.DTEND) : null;
        const uid = current.UID ?? crypto.randomUUID();
        events.push({
          uid,
          summary,
          description: unescapeText(current.DESCRIPTION ?? ""),
          location: unescapeText(current.LOCATION ?? ""),
          start: startInfo.date,
          end: endInfo?.date ?? null,
          allDay: startInfo.allDay,
          gradebookItemId: gradebookItemIdFromUid(uid),
        });
      }
      current = null;
      continue;
    }
    if (current === null) {
      // Outside a VEVENT block (calendar-level metadata) — not needed here.
      continue;
    }

    const { name, value } = splitProperty(line);
    // Keep the first occurrence of each field; some feeds repeat them.
    if (!(name in current)) {
      current[name] = value;
    }
  }

  events.sort((a, b) => a.start.getTime() - b.start.getTime());
  return events;
}
