// (v38) Two faces in the picture, in a hidden Chrome:  node tests/faces-sims.mjs [--docs <dir>]
// The face followed is the one praying: the nearest to where it was a moment ago, and one facing the
// phone over one seen from the side - not the biggest (27 Nov: a bigger face high in the picture,
// seen from the side, was followed for a whole prayer).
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
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${server.address().port}/?sim`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__pc, null, { timeout: 30000 });
  const r = await page.evaluate(() => {
    // a face box (shares of a 640x480 picture) with its eyes and nose: yaw = nose off the eyes' middle, in eye gaps
    const face = (name, cx, cy, w, yaw) => {
      const W = 640, H = 480, bw = w * W, bh = w * W * 0.75;
      const ex = cx, gap = 0.3 * w;
      return { name, boundingBox: { originX: cx * W - bw / 2, originY: cy * H - bh / 2, width: bw, height: bh },
        keypoints: [{ x: ex - gap / 2, y: cy }, { x: ex + gap / 2, y: cy }, { x: ex + yaw * gap, y: cy + 0.02 }] };
    };
    const him = (yaw = -0.1, cy = 0.6) => face("him", 0.52, cy, 0.22, yaw);
    const other = face("other", 0.48, 0.25, 0.36, -1.0); // bigger, high, seen from the side (27 Nov)
    const pick = (list) => __pc.pickFace(list, 640, 480)?.name;
    const out = {};
    out.alone = pick([other]);                     // one face: taken, whatever it is
    out.noTrack = pick([other, him()]);            // nothing followed yet: the one facing the phone
    const frontOther = face("frontOther", 0.48, 0.25, 0.36, 0);
    out.noTrackTurned = pick([frontOther, him(-1.1)]); // nothing followed: the face toward the phone
    out.noTrackBothFront = pick([face("small", 0.5, 0.6, 0.2, 0), face("big", 0.5, 0.4, 0.3, 0)]); // both facing: the biggest (as before)
    __pc.feed(0.22, -0.1, 1000000, false, { cx: 0.52, cy: 0.6, h: 0.165 }); // he is followed now
    out.tracked = pick([other, him()]);
    out.salam = pick([other, him(-1.1, 0.6)]);     // his head turned at the salam: still him
    out.bow = pick([other, him(-0.2, 0.68)]);      // bowing: lower, still him
    out.trackTurned = pick([frontOther, him(-1.1)]); // followed: his turned head beats a far face toward the phone
    out.loneFar = pick([other]) ?? null;           // followed, and only the side face far away is seen: not him
    out.loneTurned = pick([him(-1.1)]);            // only his turned head (salam): him
    out.lost = __pc.pickFace([frontOther, him(-1.1)], 640, 480, 1000000 + 5000)?.name; // lost 5 s ago: as if nothing followed
    return out;
  });
  want("one face only: taken", r.alone === "other", r);
  want("nothing followed yet: the face toward the phone, not the bigger side face", r.noTrack === "him", r);
  want("two faces toward the phone, nothing followed: the bigger (as before)", r.noTrackBothFront === "big", r);
  want("followed: him, not the bigger face high up", r.tracked === "him", r);
  want("his head turned at the salam: still him", r.salam === "him", r);
  want("bowing (lower): still him", r.bow === "him", r);
  want("followed: his turned head beats another face toward the phone", r.trackTurned === "him" && r.noTrackTurned === "frontOther", r);
  want("followed: a lone side face far away is not taken; his own turned head is", r.loneFar === null && r.loneTurned === "him", r);
  want("lost a while ago: no longer followed", r.lost === "frontOther", r);
  want("no page errors", !errors.length, errors);
  await page.close();
} finally { await browser.close(); server.close(); }
process.exitCode = failed ? 1 : 0;
