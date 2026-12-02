// (v40, v41) The words at the tashahhud. v41: his recorded words (docs/voice) play with the audio
// player, like the tone (works on silent). When they do not play, the phone's voice is tried, and when
// that does not start either, the tone plays; the test button says what happened.
// Runs in a hidden Chrome with a fake speech engine and a fake audio player:  node tests/voice-sims.mjs
// own = the recording plays; nofile-* = the recording fails, then the phone's voice: silent = taken but
// nothing starts (his iPhone on silent since the Dec 2026 update), error = an error, works = it starts.
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const p = path.join(ROOT, u.endsWith("/") ? u + "index.html" : u);
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css" };
  res.writeHead(200, { "Content-Type": types[path.extname(p)] || "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = path.join(process.env.LOCALAPPDATA || "", "ms-playwright");
const exe = fs.readdirSync(base).flatMap((d) => [path.join(base, d, "chrome-headless-shell-win64", "chrome-headless-shell.exe")]).filter((e) => fs.existsSync(e)).sort().reverse()[0];
const browser = await chromium.launch({ executablePath: exe, headless: true });

const fake = (mode) => {
  window.__speech = { spoken: [], canceled: 0, tones: 0, words: [] };
  class U { constructor(text) { this.text = text; this.onstart = null; this.onerror = null; this.onend = null; } }
  window.SpeechSynthesisUtterance = U;
  const voices = [{ name: "Maged", lang: "ar-SA", localService: true }];
  const synth = {
    speaking: false, pending: false,
    getVoices: () => voices,
    addEventListener() {},
    cancel() { window.__speech.canceled++; this.speaking = false; },
    speak(u) {
      window.__speech.spoken.push(u.text);
      if (u.text.trim() === "") return; // the silent unlock word
      if (mode.endsWith("works")) setTimeout(() => { this.speaking = true; u.onstart?.({}); }, 60);
      if (mode.endsWith("error")) setTimeout(() => u.onerror?.({ error: "not-allowed" }), 60);
    },
  };
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
  HTMLMediaElement.prototype.play = function () {
    const own = this.src.includes("/voice/");
    if (own && mode.startsWith("nofile")) return Promise.reject(new DOMException("no file", "NotSupportedError"));
    if (!this.muted) { if (own) window.__speech.words.push(this.src.split("/voice/")[1]); else window.__speech.tones++; }
    return Promise.resolve();
  };
};

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed++; };
try {
  for (const mode of ["own", "nofile-silent", "nofile-error", "nofile-works"]) {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.addInitScript(fake, mode);
    await page.goto(`http://127.0.0.1:${server.address().port}/docs/?sim`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!window.__pc, null, { timeout: 30000 });
    const r = await page.evaluate(async () => {
      const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
      document.querySelector('[data-alert="voice"]').click();
      document.getElementById("testSound").click();
      const right = { words: [...window.__speech.words] };
      await wait(1900);
      const note = document.getElementById("soundNote");
      return { right, spoken: window.__speech.spoken, canceled: window.__speech.canceled, words: window.__speech.words, tones: window.__speech.tones, note: !note || note.hidden ? "" : note.textContent };
    });
    const said = r.spoken.includes("التشهد الأوسط");
    if (mode === "own") {
      check(r.right.words.join() === "middle.wav?v=1", `${mode}: his recorded words play inside the tap (${r.right.words.join()})`);
      check(!said, `${mode}: the phone's voice is not used`);
      check(r.tones === 0, `${mode}: no tone`);
      check(r.note.includes("ده صوتك"), `${mode}: the note says it is his voice (${r.note})`);
    } else {
      check(r.words.length === 0, `${mode}: the recording did not play`);
      check(said, `${mode}: then the phone's voice is asked for`);
      check(r.canceled === 0, `${mode}: no cancel just before speaking`);
      if (mode === "nofile-works") {
        check(r.tones === 0, `${mode}: no tone when the words start`);
        check(r.note.includes("بدأ يقول"), `${mode}: the note says the words started (${r.note.slice(0, 40)}...)`);
      } else {
        check(r.tones === 1, `${mode}: the tone plays instead (tones ${r.tones})`);
        check(r.note.includes("ما اشتغلش"), `${mode}: the note says the words did not play (${r.note.slice(0, 60)}...)`);
      }
    }
    check(errors.length === 0, `${mode}: no page errors ${errors.join(" | ")}`);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
