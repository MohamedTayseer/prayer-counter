// Which prayer day each saved prayer counts for (v37: makeup prayers).
//
// The day runs from 3 at night (DAY_FROM_H). A prayer started well before its own adhan of that day
// cannot be that day's: it is the day before's, made up (qada). Dhuhr at 4 at night is yesterday's.
// Asr from the Dhuhr adhan on and Isha from the Maghrib adhan on stay that day's (prayed with the one
// before). The rule only moves a prayer when it is clearly early (QADA_MARGIN_MS before, so a clock or
// a timetable a few minutes off moves nothing), only one day back, and never into a day where that
// prayer is already saved (nothing counts twice). A day set by hand (r.day) always wins. With no
// place (no adhan times) nothing moves. Worked out each time the history is read, so the prayers
// saved before v37 are sorted out too.
export const DAY_FROM_H = 3;
export const QADA_MARGIN_MS = 30 * 60000;

export const localDay = (t) => { const d = new Date(t); return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() }; };
export const dayKey = (D) => new Date(D.y, D.m - 1, D.d, 12).toDateString(); // (= prayerDay's string)
// (read by hand: toDateString's form "Fri Nov 20 2026" is fixed by the standard, but Date.parse of it
// is left to each browser)
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const keyDay = (k) => { const [, mon, d, y] = String(k).split(" "); return { y: Number(y), m: MONTHS.indexOf(mon) + 1, d: Number(d) }; };
export const shiftDay = (D, n) => localDay(new Date(D.y, D.m - 1, D.d + n, 12).getTime());
export const baseDay = (t) => localDay(t - DAY_FROM_H * 3600000);
// whole days from key a back to key b (b earlier = positive)
export const daysBack = (a, b) => { const A = keyDay(a), B = keyDay(b); return Math.round((Date.UTC(A.y, A.m - 1, A.d) - Date.UTC(B.y, B.m - 1, B.d)) / 86400000); };

// hist: the saved prayers (any order); where: {lat, lon} or null; timesOf(D, where): that day's adhan
// moments {fajr, dhuhr, asr, maghrib, isha}. Returns Map id -> { day, base, by }: day = the day it
// counts for, base = the day it was prayed on, by = "me" (set by hand), "auto" (moved by the rule) or null.
export function prayerDays(hist, where, timesOf) {
  const out = new Map(), done = new Map();
  const add = (k, key) => { if (!done.has(k)) done.set(k, new Set()); done.get(k).add(key); };
  for (const r of hist) if (r.day) { out.set(r.id, { day: r.day, base: dayKey(baseDay(r.t0)), by: "me" }); add(r.day, r.key); }
  const rest = hist.filter((r) => !r.day).sort((a, b) => a.t0 - b.t0);
  for (const r of rest) {
    const B = baseDay(r.t0), base = dayKey(B);
    let day = base, by = null;
    if (looksEarly(r, B, where, timesOf)) {
      const y = dayKey(shiftDay(B, -1));
      if (!done.get(y)?.has(r.key)) { day = y; by = "auto"; }
    }
    out.set(r.id, { day, base, by });
    add(day, r.key);
  }
  return out;
}

function looksEarly(r, B, where, timesOf) {
  if (!where || !Number.isFinite(where.lat) || !Number.isFinite(where.lon) || !Number.isFinite(r.t0)) return false;
  let T;
  try { T = timesOf(B, where); } catch { return false; }
  const from = r.key === "asr" ? T?.dhuhr : r.key === "isha" ? T?.maghrib : T?.[r.key];
  return Number.isFinite(from) && r.t0 < from - QADA_MARGIN_MS;
}
