// (v37) Makeup (qada) prayers, in a hidden Chrome:  node tests/qada-sims.mjs [--docs <dir>]
// A whole day's prayers made up after 3 at night count for the day before (not twice for the new day);
// the combining, the margin, a prayer already saved and no place move nothing; the report's note puts
// one back; the picker sets a day; the start screen's missed prayers can be marked or started as makeup.
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const DOCS = path.resolve(argv.includes("--docs") ? argv[argv.indexOf("--docs") + 1] : path.join(ROOT, "docs"));
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const p = path.join(DOCS, u.endsWith("/") ? u + "index.html" : u);
  if (!p.startsWith(DOCS) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css" };
  res.writeHead(200, { "Content-Type": types[path.extname(p)] || "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = path.join(process.env.LOCALAPPDATA || "", "ms-playwright");
const exe = fs.readdirSync(base).map((d) => path.join(base, d, "chrome-headless-shell-win64", "chrome-headless-shell.exe")).filter((e) => fs.existsSync(e)).sort().reverse()[0];
const browser = await chromium.launch({ executablePath: exe, headless: true });
let failed = 0;
const want = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `   got: ${JSON.stringify(got)}`}`); if (!ok) failed++; };
const url = `http://127.0.0.1:${server.address().port}/?sim`;

// a page whose history and place are set before the app starts (Cairo; the page's own time zone)
async function open(hist, where = { lat: 30.044, lon: 31.236, at: 1 }) {
  const page = await browser.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.evaluate(([h, w]) => {
    localStorage.clear();
    localStorage.setItem("prayerCounter.history", JSON.stringify(h));
    if (w) localStorage.setItem("prayerCounter.where", JSON.stringify(w));
  }, [hist, where]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__pc, null, { timeout: 30000 });
  return page;
}
// local moments, built in the page's time zone: [month (1-12), day, hour, minute]
const at = (page, m, d, h, mi) => page.evaluate(([m, d, h, mi]) => new Date(2026, m - 1, d, h, mi).getTime(), [m, d, h, mi]);
const rec = (t, key) => ({ id: t, v: 36, key, name: { fajr: "الفجر", dhuhr: "الظهر", asr: "العصر", maghrib: "المغرب", isha: "العشاء" }[key], n: key === "fajr" ? 2 : key === "maghrib" ? 3 : 4, t0: t, end: t + 300000, how: "salam", segs: [] });
const dk = (page, m, d) => page.evaluate(([m, d]) => new Date(2026, m - 1, d, 12).toDateString(), [m, d]);

try {
  // ---- 1. a whole day's prayers made up after 3 at night, then the new day's own ----
  {
    const p0 = await browser.newPage(); await p0.goto(url, { waitUntil: "domcontentloaded" });
    const T = async (m, d, h, mi) => at(p0, m, d, h, mi);
    const hist = [
      rec(await T(11, 12, 3, 30), "dhuhr"), rec(await T(11, 12, 3, 32), "asr"), rec(await T(11, 12, 3, 34), "isha"),
      rec(await T(11, 12, 3, 36), "maghrib"), rec(await T(11, 12, 3, 38), "fajr"),
      rec(await T(11, 12, 5, 5), "fajr"), rec(await T(11, 12, 12, 0), "dhuhr"), rec(await T(11, 12, 12, 10), "asr"),
      rec(await T(11, 12, 17, 5), "maghrib"), rec(await T(11, 12, 17, 15), "isha"),
    ].reverse(); // (newest first, as saved)
    await p0.close();
    const page = await open(hist);
    const dA = await dk(page, 11, 11), dB = await dk(page, 11, 12), dZ = await dk(page, 11, 10);
    await page.evaluate((t) => { __pc.setClock(t); __pc.renderTimes(); }, await at(page, 11, 12, 18, 0));
    const days = await page.evaluate(() => __pc.days());
    const by = (k) => hist.filter((r) => days[r.id].day === k).map((r) => r.key).sort().join(",");
    want("made up after 3 at night: the 5 count for the day before, moved by the rule", hist.slice(5).every((r) => days[r.id].day === dA && days[r.id].by === "auto"), days);
    want("the new day keeps its own 5 once each (Asr after the Dhuhr adhan, Isha after the Maghrib adhan stay)", by(dB) === "asr,dhuhr,fajr,isha,maghrib", by(dB));
    const st = await page.evaluate(() => Object.fromEntries(Object.entries(__pc.times().rows).map(([k, r]) => [k, r?.state])));
    want("the adhan buttons: all 5 done today", Object.values(st).every((s) => s === "done"), st);
    const missed = await page.evaluate(() => document.getElementById("missed").innerText);
    want("start screen: yesterday's all saved", missed.includes("كل صلوات اليوم ده اتسجلت"), missed);

    // the day before yesterday: all 5 missing; mark Dhuhr as prayed (two taps)
    await page.selectOption("#missedDay", "2");
    let n = await page.evaluate(() => document.querySelectorAll("#missed .missed-list li").length);
    want("start screen: the day before yesterday shows 5 missed", n === 5, n);
    await page.click('#missed li[data-key="dhuhr"] .mdone');
    n = await page.evaluate(() => __pc.history().length);
    want("one tap on 'صلّيتها خلاص' only asks", n === hist.length, n);
    await page.click('#missed li[data-key="dhuhr"] .mdone');
    const h0 = await page.evaluate(() => __pc.history()[0]);
    n = await page.evaluate(() => document.querySelectorAll("#missed .missed-list li").length);
    want("the second tap saves it for that day (no camera)", h0.marked === true && h0.key === "dhuhr" && h0.day === dZ && n === 4, { h0, n });

    // the report of the made-up Dhuhr: the note and its button put it back on its own day
    await page.evaluate(() => document.getElementById("openHistory").click());
    await page.click(`#histList li[data-id="${hist[9].id}"] .open`);
    const note = await page.evaluate(() => document.getElementById("rDay").innerText);
    want("report: 'اتحسبت قضا الظهر بتاع إمبارح' with the button", note.includes("اتحسبت قضا الظهر بتاع إمبارح") && note.includes("لأ، دي صلاة النهارده"), note);
    await page.click("#rDay .day-undo");
    const d2 = await page.evaluate(() => __pc.days());
    want("the button puts it back on its own day (set by hand)", d2[hist[9].id].day === dB && d2[hist[9].id].by === "me", d2[hist[9].id]);
    const note2 = await page.evaluate(() => document.getElementById("rDay").innerText);
    want("then no note, only the picker", !note2.includes("قضا الظهر") && !!(await page.$("#rDaySel")), note2);
    // the picker: the new day's Dhuhr set to yesterday by hand
    await page.evaluate(() => document.getElementById("rHistory").click());
    await page.click(`#histList li[data-id="${hist[3].id}"] .qada`);
    await page.selectOption("#rDaySel", dA);
    const d3 = await page.evaluate(() => __pc.days());
    const note3 = await page.evaluate(() => document.getElementById("rDay").innerText);
    want("the picker sets another day", d3[hist[3].id].day === dA && d3[hist[3].id].by === "me" && note3.includes("قضا الظهر بتاع إمبارح"), { d: d3[hist[3].id], note3 });
    await page.evaluate(() => document.getElementById("rHistory").click());
    const tags = await page.evaluate(() => [...document.querySelectorAll("#histList .qada-tag")].length);
    want("the history tags the makeup prayers", tags === 6, tags); // (4 by the rule + the picked Dhuhr + the marked one)

    // a missed prayer started as makeup from the start screen: the camera screen says so, the record keeps the day
    await page.evaluate(() => document.getElementById("hHome").click());
    await page.selectOption("#missedDay", "2");
    await page.evaluate(() => document.querySelector('[data-posture="auto"]').click());
    await page.click('#missed li[data-key="asr"] .mstart');
    await page.waitForTimeout(30);
    const title = await page.evaluate(() => document.getElementById("calibTitle").textContent);
    want("started as makeup: the title says 'قضا العصر بتاع أول إمبارح'", title === "قضا العصر بتاع أول إمبارح", title);
    const saved = await page.evaluate(async () => {
      const W = 0.2, cy0 = 0.45, h0 = 0.15; let t = __pc.clock();
      const up = (ms, hands = false) => { for (let i = 0; i < ms / 100; i++) __pc.feed(W, -0.2, (t += 100), hands, { cx: 0.5, cy: cy0, h: h0 }); };
      up(3500); up(600, true); up(4000);
      const name = document.getElementById("pName").textContent;
      document.getElementById("btnStop").click();
      return { name, r: __pc.history()[0] };
    });
    want("...the prayer screen says 'قضا العصر' and the record counts for that day", saved.name === "قضا العصر" && saved.r.key === "asr" && saved.r.day === dZ && /qada for/.test(saved.r.trace?.events || ""), { name: saved.name, day: saved.r.day });
    want("no page errors (1)", !page.errors.length, page.errors);
    await page.close();
  }

  // ---- 2. what must NOT move ----
  {
    const p0 = await browser.newPage(); await p0.goto(url, { waitUntil: "domcontentloaded" });
    const T = async (m, d, h, mi) => at(p0, m, d, h, mi);
    const already = [rec(await T(11, 11, 12, 0), "dhuhr"), rec(await T(11, 12, 3, 30), "dhuhr")];
    const margin = [rec(await T(11, 12, 16, 40), "maghrib"), rec(await T(11, 12, 3, 300), "fajr")]; // less than 30 min before the adhan
    await p0.close();
    let page = await open([...already, ...margin].reverse());
    let d = await page.evaluate(() => __pc.days());
    const dB = await dk(page, 11, 12);
    want("a Dhuhr at night stays when yesterday's Dhuhr is already saved", d[already[1].id].day === dB && !d[already[1].id].by, d[already[1].id]);
    want("a prayer less than 30 min before its adhan stays (Maghrib, Fajr)", margin.every((r) => d[r.id].day === dB && !d[r.id].by), margin.map((r) => d[r.id]));
    want("no page errors (2)", !page.errors.length, page.errors);
    await page.close();
    page = await open([already[1]], null);
    d = await page.evaluate(() => __pc.days());
    want("no place set: nothing moves", d[already[1].id].day === dB && !d[already[1].id].by, d[already[1].id]);
    want("no page errors (3)", !page.errors.length, page.errors);
    await page.close();
    page = await open([]);
    want("a new phone (no history): no missed prayers shown", await page.evaluate(() => document.getElementById("missed").hidden), "shown");
    await page.close();
  }
} finally { await browser.close(); server.close(); }
process.exitCode = failed ? 1 : 0;
