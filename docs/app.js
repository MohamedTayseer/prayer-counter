// Prayer counter for praying seated on a chair, standing, or standing for the first rak'ah only.
// The front camera finds the face. Coming toward the phone makes the face bigger ("near");
// moving back makes it smaller ("far"). Each move is compared with the one just before it
// (not with a fixed size), so it works standing, sitting, and when switching between them.
// The bows and the hand raises seen so far are matched against the shape of the prayer
// (reading -> ruku -> rising -> sujood -> sitting -> sujood -> next rak'ah ... -> last tashahhud)
// to decide which step each bow was; see align.js. The middle tashahhud ends when both hands
// come up beside the face for "Allahu Akbar".
// After the last tashahhud, turning the head right then left (the salam) ends the prayer.
// The shoulders (body tool) help when the face alone hardly shows a bow, or is hidden in it.
// "First rak'ah standing": the phone is set for sitting, so standing up takes the face out through
// the top of the picture. The clock starts then; sitting down on the chair is seen when the face
// comes back and settles at its sitting place.
// Standing prayer: from a phone on the floor the face is too small, so the body tool is the main
// eye: the bend of the back, the arms and the head turn (see bodyStep).
// "تلقائي" (automatic, the default): no way of praying is chosen and nothing is learned before the
// prayer. The clock starts at the opening takbeer, or when the face goes up out of the picture
// (standing up above a phone set for sitting). Standing is only taken from what is seen (the face
// going up out of the picture, or peeking in at its top); the sitting place is learned when the
// person really sits down. A small face with the whole body in the picture = the body tool.

// Version of this app (shown on the start screen; see CHANGELOG.md).
const APP_VERSION = 44;

import { buildSteps, alignPrayer, timeline, COST } from "./align.js?v=70";
import { prayerTimes } from "./prayertimes.js?v=70";
import { DAY_FROM_H, prayerDays, dayKey, keyDay, shiftDay, daysBack } from "./qada.js?v=70";
import { qiblaBearing, facing, turnBy } from "./qibla.js?v=70";
import { dbxConnected, dbxWaiting, dbxConnectUrl, dbxFinishConnect, dbxDisconnect, dbxQueue, dbxFlush, dbxReturn } from "./dropbox.js?v=70";

const MP_VERSION = "0.10.14";
const MP_BUNDLE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/vision_bundle.mjs`;
const MP_WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`;
const MP_MODEL = "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite";
const MP_HAND_MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const MP_POSE_MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

const PRAYERS = {
  fajr: { name: "الفجر", n: 2 },
  dhuhr: { name: "الظهر", n: 4 },
  asr: { name: "العصر", n: 4 },
  maghrib: { name: "المغرب", n: 3 },
  isha: { name: "العشاء", n: 4 },
};
const ORD = ["", "الأولى", "الثانية", "الثالثة", "الرابعة"];
const HIST_KEY = "prayerCounter.history";
const SENS_KEY = "prayerCounter.sens2";      // + ".front" / ".lap" (v15: a new key, for the new default in front)
const PLACE_KEY = "prayerCounter.place";
const DIAG_KEY = "prayerCounter.diag";
const POSTURE_KEY = "prayerCounter.posture2"; // v13: a new key, so everyone starts on "تلقائي"

// How the prayer is done. Standing needs the phone on the floor in front of the place of sujood,
// leaning back so it looks up at the face. Standing first: the phone is set for sitting, and the
// standing part happens above the picture.
const POSTURES = {
  auto: { name: "تلقائي", calib: "",
    hint: "حط الموبايل قدامك زي ما بتحطه وانت قاعد. ابدأ قاعد أو واقف، والبرنامج بيعرف لوحده إمتى وقفت وإمتى قعدت." },
  sit: { name: "قاعد على الكرسي", calib: "اقعد مستقيم وبص للموبايل" },
  stand: { name: "واقف", calib: "اقف مستقيم وبص للموبايل",
    hint: "حط الموبايل على الأرض بعد مكان السجود بشوية، مسنود لورا، وابعد لحد ما جسمك كله يبان في الصورة." },
  mixed: { name: "أول ركعة واقف", calib: "اقعد مستقيم على الكرسي وبص للموبايل",
    hint: "حط الموبايل قدامك على ترابيزة، مظبوط عليك وانت قاعد. العدّ بيبدأ لما تقوم تقف." },
};

// Where the phone is. Each place keeps its own sensitivity: on the lap the face is closer,
// so leaning in makes it grow faster. In front 1.25 since v15 (28 Oct: his bows grew the face only
// 10-30%; at 1.35 the sitting between the sujoods was missed and the bows ran together).
const PLACES = {
  front: { name: "قدامي", sens: 1.25, hint: "حط الموبايل قدامك على ترابيزة أو على الأرض، في مستوى وشك." },
  lap: { name: "على رجلي", sens: 1.6, hint: "حط الموبايل على رجلك والشاشة لفوق ناحية وشك." },
};

// Tuning
const CALIB_MS = 3000;       // sit straight this long to learn the normal face size
const NEAR_HOLD_MS = 200;    // must stay near this long to count
const FAR_HOLD_MS = 300;     // must stay far this long to count
const LOST_AS_NEAR_MS = 500; // face gone this long after growing = still leaning in
// Head turns are measured from the person's own "facing the phone" turn (the phone may stand a
// little to one side, or the face tool may lean one way): see noteYaw.
const SALAM_YAW = 0.2;       // how far the head must turn for the salam (his turns can be as small as 0.25)
const SALAM_YAW2 = 0.15;     // ...the turn to the other side, once one side was seen, needs a bit less
const SALAM_KEEP = 0.65;     // a turn going on stays a turn down to this share of what it needed
const SALAM_GAP_MS = 8000;   // the two turns of the salam come within this time of each other
const SALAM_LOST_YAW = 0.15; // face lost right after turning at least this far = a turn to that side
const SALAM_HOLD_MS = 200;
const SALAM_HOLD2_MS = 100;  // the second turn (2 Nov: his was over in a few frames)
const SALAM_ARM_MS = 5000;   // salam is only watched 5 s into the last tashahhud (5 Nov: a glance while
                             // sitting up from the last sujood was taken for its first turn; his salam
                             // comes 11 s or more into it)
// The salam begins to the right. To the phone's front camera that is a "-" turn: so was the first turn seen
// in 23 of the 24 salams recorded (in the 24th the right turn was not seen at all). When one of his two
// turns is not seen (6-7 Nov), the other one is enough:
const SALAM_RIGHT = -1;
const SALAM_LONG_MS = 600;   // a full salam turn lasts this long and goes this far (his: 0.8-2 s, 0.3-0.9;
const SALAM_FULL = 0.28;     // looking to the side in the last sitting: 0.1-0.4 s, or about 0.2)
const SALAM_LOST2_MS = 250;  // after the first turn, the face lost this long (back from that turn) = the second
                             // (6 Nov, Asr: the face tool lost the face turned left; the turn never showed)
const SALAM_ONE_MS = 2000;   // after a full right turn, facing the phone again this long = the left one was missed
const SALAM_QUICK = 0.5;     // (v36) a right turn this far counts as the first turn even if seen in one frame only
const SALAM_QUICK_MAX = 1.0; // ...but not beyond this (the face tool's odd frames: 1.5-2.3)
const HANDS_ARM_MS = 3000;   // raised hands are only watched 3 s into the middle tashahhud
const HANDS_HOLD_MS = 250;   // hands must stay up this long
const RUKU_SOON_MS = 6000;   // after the takbeer before ruku, a smaller bow counts for this long
const RUKU_SOON_SCORE = 0.6; // ...this much of a full lean is enough then
const RUKU_SOON_AFTER_MS = 1500; // (a raise this soon after the reading began is the takbeer that began it -
                             // standing up for rak'ah 3 - not the one before ruku: 6 Nov, Asr)
const MIN_BOW_MS = 1000;     // a bow shorter than this is a twitch, not a ruku or sujood
// A takbeer makes the face look like a bow (5 Nov: the face 10-30% bigger and a little lower, the
// hands beside it) while the shoulders stay put; in a real ruku or sujood they go well down. So while
// the hands are up, and this long after, the face alone cannot start a bow: the shoulders must too.
const TAKBEER_FACE_MS = 500;
const TAKBEER_SH = 0.3;      // ...the shoulders this far into a lean (a real bow: 0.6-3 within 0.3 s)
// A face turned far to the side is looking away, not bowing (21 Oct, Fajr: the head turned 1.3 to the
// side and down for 2 s was taken for a bow; in all the real bows recorded it turned 0.24 at most).
const TURNED_AWAY = 0.5;
const AWAY_TURN_MS = 300;      // ...turned away this long in a bow younger than AWAY_BOW_MAX_MS: not a bow
const AWAY_BOW_MAX_MS = 3000;
// Be sure, not slow (7 Nov: the 1 s screen hold of v23 made the app feel slow): the screen shows each step
// at once, and a doubtful move waits instead. A face that looks bowed while the shoulders, seen, stay
// upright is doubtful (a takbeer's face, a hand at the face): it counts only after this long. When the
// shoulders go down with the face - every real ruku and sujood of 6-7 Nov - it counts at once.
const NEAR_DOUBT_MS = 1000;
// (v33) A shallow bow: the face and the shoulders both this far into a lean at once, for NEAR_DOUBT_MS, is a
// bow even though neither reached a whole one (13 Nov, Dhuhr: a 2nd sujood with the face at 0.8-1.0 and the
// shoulders at 0.8 for 2 s was not counted; in all the records before, nothing else ever came near this)
const BOTH_NEAR = 0.7;
const MIN_RISE_MS = 800;     // a rise shorter than this between two bows is a twitch too (a real one measures 1 s+)
const FRAME_MS = 66;         // look at the camera about 15 times a second
// "first rak'ah standing" (phone set for sitting)
const AWAY_MS = 500;         // face gone through the top this long = stood up
const AWAY_ANY_MS = 3000;    // before the start: face gone this long anywhere = stood up too
const VISIT_MIN_MS = 500;    // a standing ruku: the face shows from the top and goes back up and out,
const VISIT_MAX_MS = 10000;  // ...after this long at least and at most
const SIT_MS = 1500;         // face resting at its sitting place this long = sat down on the chair
// shoulders (body tool): a full lean = down by half their width, or this much wider (closer) at the
// normal sensitivity
const SH_DOWN = 0.5;
const SH_GROW = 0.3;
const SH_FAR = 0.4;          // shoulders back to this little lean = upright again
const SH_NEAR_LOST = 0.6;    // face gone and shoulders this far into a lean = bowed
const SH_GOOD_BOWS = 2;      // (v42) the shoulders went well down in this many bows of the prayer: see sh.good
// standing prayer: the body tool is the main eye (the face is too small from the floor)
const BODY_NEAR = 45;        // the back bent this far from standing (degrees) = bowed
const BODY_UPRIGHT = 30;     // back to this little = upright (standing, or sitting on the floor); a raise
                             // counts only this upright
const BODY_LOST_MS = 800;    // body gone this long while bending on the way down (sujood) = bowed
const BODY_LOST_LEAN = 36;   // ...bent at least this far, and still going down (8 degrees in the last
                             // 1.2 s), when it was lost
const BODY_RISE = 60;        // upright again also when coming up this much from the deepest bend of the
                             // bow, or to 40% of it (sitting up from sujood while leaning forward a little)
// "تلقائي" (automatic)
const AUTO_TOP = 0.25;       // before sitting down is known: a face last seen this high in the picture and
                             // then gone left through the top; after standing up was seen, a face this
                             // high is peeking in (still standing). Sitting, his face is at 0.37-0.42
const AUTO_HIGH_MS = 5000;   // ...but resting this long whole in the picture, it is not peeking: maybe sitting
const AUTO_UNDO_MS = 15000;  // "sat down" that turns out to be a standing ruku seen from below: the face goes
                             // back up out of the picture within this time (his ruku 7 s, rising 3 s)
const AUTO_DEEP = 1.3;       // the face back from standing grows this much over how it came in: sitting
                             // down went straight on into a sujood (or a standing ruku), a bow at once
const AUTO_FACE_W = 0.1;     // a face at least this wide (share of the picture) = the face tool watches; a
                             // smaller one (or none) with the whole body in the picture = the body tool
const AUTO_DECIDE_MS = 1000; // ...what it sees must stay the same this long before the start
const AUTO_FACE_KEEP_MS = 1500; // ...a face big enough seen this recently keeps the face tool (standing at
                                // the phone the face comes and goes at the top edge)
const AUTO_NONE_MS = 6000;   // nothing seen at all this long after the camera starts = standing above it

const SIM = new URLSearchParams(location.search).has("sim"); // test mode: no camera, feed values by hand
let simNow = 0;
const now = () => (SIM ? simNow : Date.now());

const $ = (id) => document.getElementById(id);
const ar = (n) => Number(n).toLocaleString("ar-EG");

// ---------- storage (may be blocked: never let it break the page) ----------
function load(key, fallback) {
  try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
}

const settings = {
  place: PLACES[load(PLACE_KEY, "front")] ? load(PLACE_KEY, "front") : "front",
  posture: POSTURES[load(POSTURE_KEY, "auto")] ? load(POSTURE_KEY, "auto") : "auto",
  sens: 1.35,
};
const isAuto = () => settings.posture === "auto";
// Sensitivity is kept per setup: sitting with the phone in front, sitting with it on the lap,
// standing (phone on the floor), and standing first (phone on a table, at arm's length). The
// automatic mode uses the sitting ones (its face is watched the same way).
const sensSlot = () => (settings.posture === "sit" || isAuto() ? settings.place : settings.posture);
function loadSens() {
  const def = settings.posture === "sit" || isAuto() ? PLACES[settings.place].sens : 1.35;
  settings.sens = Number(load(`${SENS_KEY}.${sensSlot()}`, def)) || def;
}
loadSens();

const app = {
  mode: "home",      // home | calib | check | takbeer | pray | done
  key: null,
  qadaDay: null,     // (v37) started as the makeup prayer of this day (a dayKey), else null
  n: 0,              // rak'ahs of this prayer
  match: null,       // the latest match of the bows to the prayer (align.js)
  alignedAt: 0,
  cued: new Set(),   // steps whose sound was already played
  steps: [],
  ptr: 0,
  starts: [],
  t0: 0,
  end: 0,
  drawnPtr: -1,
  waitFrom: 0,       // automatic: when the wait for the takbeer began (the first look of the camera)
  waitHome: null,    // automatic: where the face usually is while waiting ({cy, h}; follows it in ~3 s,
                     // so standing up after tapping the phone is measured from where it was)
};

// ---------- face tracking state ----------
// Two signals say "bowed": the face gets bigger (closer to the phone) and it moves down in the
// picture. valley/home = size and place of the face while upright; peak/low = biggest size and
// lowest place while bowed. Each move is measured from the end of the move before it.
const DOWN_FACES = 1.0;     // moving down by one face height counts as a full lean
const RISE_FACES = 0.6;     // moving back up by this many face heights counts as rising
const FAR_SCORE = 0.35;     // ...and back this close to the upright size and place (lean score) too
const BACK_UP_FACES = 0.3;  // sitting back up: the face this close to its upright height (face heights),
const BACK_UP_SIZE = 0.92;  // ...this much smaller than at the deepest of the bow, the shoulders back up
const BACK_UP_HANDS_SH = 0.6; // (v34) ...or both hands raised in the bow and the shoulders back to this (see backUpright)
const det = {
  ema: 0, pose: "far", cand: null, candSince: 0, valley: 0, peak: 0,
  pos: null, home: null, low: null, score: 0,
  lastSeen: 0, lastSize: 0, lastYaw: 0, yawHist: [], seen: false,
  calib: [], calibStart: 0,
  prevValley: 0, prevHome: null, // upright size and place before the current bow (to undo a twitch)
  still: null,                    // where the face has been resting during this bow, and since when
  upY: null, prevUpY: null,       // highest face place while upright (this pause / the one before the bow)
  seat: null,                     // where and how big the face is sitting upright (learned at the start)
  raw: null,                      // the face place last seen, not smoothed
  nearBy: "face",                 // what showed the bow coming: the face or the shoulders (or both: BOTH_NEAR)
  bothSince: 0,                   // the face and the shoulders both well into a lean since (BOTH_NEAR)
  farAt: 0,                       // when the last bow ended
  farBy: "face",                  // what showed it ending
  refresh: false,                 // learn the upright face afresh when it shows again
  upSince: 0,                     // "first rak'ah standing": the face at the top of the picture since
  cyHist: [],                     // [t, cy] of the face over its last 0.8 s in sight (was it going up?)
  relearn: 0,                     // automatic, started by the button: learn the upright face once it rests
  relearnStill: null,             // ...where it is resting, and since when
};
// What the camera saw during the prayer: the bows and the hand raises. The steps on the screen are
// worked out from these by matching them against the shape of the prayer (align.js).
const obs = { bows: [], raises: [], sits: [] };
// "First rak'ah standing" with the phone set for sitting. on = standing, out of the picture;
// visit = the face came back at visit.t and is not yet known to be sitting; used = this prayer
// went through standing out of the picture; still = (automatic) the face resting whole, high up in
// the picture while standing: where and since when.
const stand = { on: false, used: false, visit: null, ruku: null, still: null };
// Shoulders from the body tool: sy = their middle height, sw = the width between them (both as
// shares of the picture height), home = the same while upright, score = how far into a lean.
// flat: in this prayer a real bow went by while the shoulders, seen, never went down - they cannot tell a
// bow here (19 Oct: the phone placed so they hardly moved), so they do not overrule the face (v28)
// good (v42): in this prayer two bows counted as parts of it had the shoulders going well down, so they do
// show the bows here: a face that looks bowed while they stay upright is no bow, however long, and they
// are never taken for flat (3 Dec, Dhuhr and Asr: a lean to the phone and a look down at the tashahhud,
// the shoulders under 0.2, counted as bows; one of them made them "flat", and more such leans counted)
const sh = { seen: false, sy: 0, sw: 0, home: null, score: 0, lastSeen: 0, flat: false, good: false };
// base = the head turn while facing the phone: the middle value of the last 10 s while upright
const sal = { side: 0, since: 0, peak: 0, first: 0, firstAt: 0, firstLen: 0, firstPeak: 0, backAt: 0, base: 0, yaws: [], yawAt: 0 };
// up = a raise is going on (both hands up); a new raise needs the hands to come down first.
// rukuSoon = the takbeer before ruku was seen in this reading step.
const hands = { since: 0, up: false, downSince: 0, rukuSoon: null, lastUpAt: 0, upFrom: 0 }; // lastUpAt: hands (or arms) last seen up
// Standing prayer by the body tool. use = the body is the main eye for this prayer (null = not
// decided yet); ref = the direction of the back while standing (3D, from the hips to the
// shoulders); lean = how far the back is bent from it now (degrees); last = the body last seen.
const body = { use: null, ref: null, calib: [], calibStart: 0, calibMiss: 0, seen: false, lastSeen: 0, yawAt: 0, lean: 0, peak: 0, leans: [], last: null };
// Automatic mode before the start: the tool that should watch, by what is seen now (cand), since when;
// faceAt = when a face big enough for the face tool was last seen.
const autoEye = { cand: null, since: 0, faceAt: 0 };

function resetTracking() {
  Object.assign(det, {
    ema: 0, pose: "far", cand: null, candSince: 0, valley: 0, peak: 0, pos: null, home: null, low: null, score: 0,
    lastSeen: 0, lastSize: 0, lastYaw: 0, yawHist: [], seen: false, calib: [], calibStart: 0,
    prevValley: 0, prevHome: null, still: null, upY: null, prevUpY: null, seat: null, raw: null,
    nearBy: "face", bothSince: 0, farAt: 0, farBy: "face", refresh: false, upSince: 0, cyHist: [], relearn: 0, relearnStill: null,
  });
  obs.bows = []; obs.raises = []; obs.sits = [];
  Object.assign(stand, { on: false, used: false, visit: null, ruku: null, still: null });
  Object.assign(sh, { seen: false, sy: 0, sw: 0, home: null, score: 0, lastSeen: 0, flat: false, good: false });
  Object.assign(sal, { side: 0, since: 0, peak: 0, first: 0, firstAt: 0, firstLen: 0, firstPeak: 0, backAt: 0, base: 0, yaws: [], yawAt: 0 });
  Object.assign(hands, { since: 0, up: false, downSince: 0, rukuSoon: null, lastUpAt: 0, upFrom: 0 });
  Object.assign(body, { use: null, ref: null, calib: [], calibStart: 0, calibMiss: 0, seen: false, lastSeen: 0, yawAt: 0, lean: 0, peak: 0, leans: [], last: null });
  Object.assign(autoEye, { cand: null, since: 0, faceAt: 0 });
  app.waitFrom = 0; app.waitHome = null;
  Object.assign(wb, { ref: null, since: 0, hist: [], cur: null, last: null });
  rec.reset();
}

// How far into a bow the face is right now: 1 = enough to count. Size and moving down add up,
// so a small lean that also drops the head is still caught.
function leanScore(size) {
  let s = Math.max(0, (size / det.valley - 1) / (settings.sens - 1));
  if (det.pos && det.home) {
    const dy = (det.pos.cy - det.home.cy) / det.home.h; // + = lower in the picture, in face heights
    const dx = Math.abs(det.pos.cx - det.home.cx) / det.home.h;
    s += Math.max(0, dy) / DOWN_FACES + (0.5 * dx) / DOWN_FACES;
  }
  return s;
}

// Sat back up in the middle of this bow, seen by the height of the face and by the shoulders: the face
// is back at about its upright height and the shoulders, which went down into this bow, are back up -
// even while the face still looks bigger than upright (30 Oct, three prayers: rising from ruku quickly,
// the head still a little forward, the face stayed 10-17% bigger; the ruku and the first sujood ran
// together, the steps fell one behind and the tashahhud and the salam were missed).
function backUpright(bow) {
  const p = det.pos, home = det.home;
  if (!p || !home || !bow || bow.e != null || !sh.seen || !sh.home) return false;
  // (v34) or both hands raised now, gone up inside this bow - the raise of rising from ruku - with the shoulders
  // nearly back up (14 Nov, Maghrib: up for 0.5 s only, the shoulders under SH_FAR for 0.3 s and the face 5%
  // short of BACK_UP_SIZE; the ruku and the 1st sujood ran together and the screen was one behind for 21 s)
  const handsNow = hands.upFrom >= bow.s + 300 && now() - hands.lastUpAt <= 300;
  // (and back to a fifth of their deepest in it: 8 Nov, shoulders held at 0.6 after a 1.7 "bow" were still in it)
  if (handsNow && (bow.shPeak || 0) >= 1 && sh.score <= Math.min(BACK_UP_HANDS_SH, bow.shPeak / 5) && p.cy <= home.cy + BACK_UP_FACES * home.h) return true;
  return (bow.shPeak || 0) >= 1 && sh.score <= SH_FAR && p.cy <= home.cy + BACK_UP_FACES * home.h && det.lastSize <= det.peak * BACK_UP_SIZE;
}

// The hands are up for a takbeer, or were a moment ago, and the shoulders have not gone down: what the
// face shows is the takbeer, not a bow (5 Nov: every such "bow" had the shoulders under 0.2; with the
// shoulders not seen this cannot be told, and the face counts as before).
function takbeerFace(t) {
  return sh.seen && sh.home != null && sh.score < TAKBEER_SH && hands.lastUpAt > 0 && t - hands.lastUpAt < TAKBEER_FACE_MS;
}
// The shoulders are seen and have not gone down: in every real ruku and sujood they do (see NEAR_DOUBT_MS).
const shUpright = () => !sh.flat && sh.seen && sh.home != null && sh.score < TAKBEER_SH;
// How long a bow must be seen before it counts (see NEAR_DOUBT_MS).
// (v42) shoulders that showed this prayer's bows (sh.good) and stay upright: the face alone never makes a bow
const nearHold = () => (det.nearBy === "face" && shUpright() ? (sh.good ? Infinity : NEAR_DOUBT_MS) : NEAR_HOLD_MS);
// The head is turned far from the person's own "facing the phone" turn (see TURNED_AWAY).
// (not while just back from standing, and not for a turn reading the face tool cannot give - a face
// seen from above, standing over the phone, reads -3 to -7: 19 Oct, Isha)
const turnedAway = () => !stand.visit && Math.abs(det.lastYaw) < 2 && Math.abs(det.lastYaw - sal.base) > TURNED_AWAY;

// How far into a bow the shoulders are: in ruku and sujood they come down and closer (wider).
// The sensitivity setting works on them the same way as on the face.
function shoulderScore() {
  const h = sh.home;
  const grow = SH_GROW * (settings.sens - 1) / 0.35;
  return Math.max(0, (sh.sy - h.sy) / (SH_DOWN * h.sw)) + Math.max(0, (sh.sw / h.sw - 1) / grow);
}
function trackShoulders(s, t) {
  sh.seen = s != null;
  if (!s) { sh.score = 0; return; }
  const fresh = t - sh.lastSeen > 500;
  sh.sy = fresh ? s.sy : sh.sy * 0.5 + s.sy * 0.5;
  sh.sw = fresh ? s.sw : sh.sw * 0.5 + s.sw * 0.5;
  sh.lastSeen = t;
  sh.score = sh.home ? shoulderScore() : 0;
}
// While upright, the shoulders' upright place follows them slowly (like the face's). It is not first
// learned with the hands up, or just down: raised arms lift the shoulders (7 Nov: learned during the
// opening takbeer, they read 0.6 "bowed" for the whole first reading).
function followShoulders(t) {
  if (!sh.seen) return;
  if (!sh.home) { if (det.score < 0.3 && !stand.visit && !(hands.lastUpAt > 0 && t - hands.lastUpAt < 700)) sh.home = { sy: sh.sy, sw: sh.sw }; return; }
  if (sh.score < 0.3 && det.score < 0.3) sh.home = { sy: sh.home.sy * 0.95 + sh.sy * 0.05, sw: sh.home.sw * 0.95 + sh.sw * 0.05 };
}

// w = face width as a share of the picture width (null = no face), yaw = head turn (-1..1 roughly),
// handsUp = a hand is raised beside the face, pos = face centre and height as shares of the picture,
// shoulders = { sy, sw } from the body tool (null = not seen), b = the whole body (bodyOf; null = not seen)
function onObservation(w, yaw, t, handsUp = false, pos = null, shoulders = null, b = null) {
  det.seen = w != null;
  if (w != null) {
    const p = pos || { cx: 0.5, cy: 0.45, h: w };
    // back in the picture after standing (or after a bow the shoulders ended): no smoothing with before
    const fresh = app.mode === "pray" && (stand.on || det.refresh);
    det.lastSeen = t;
    det.raw = { ...p };
    det.cyHist.push([t, p.cy]);
    while (det.cyHist.length && t - det.cyHist[0][0] > 800) det.cyHist.shift();
    det.ema = det.ema && !fresh ? det.ema * 0.5 + w * 0.5 : w;
    det.pos = det.pos && !fresh ? { cx: det.pos.cx * 0.5 + p.cx * 0.5, cy: det.pos.cy * 0.5 + p.cy * 0.5, h: det.pos.h * 0.5 + p.h * 0.5 } : { ...p };
  }
  body.seen = b != null;
  const waiting = isAuto() && app.mode === "takbeer"; // automatic: before the start
  if (waiting && !app.waitFrom) app.waitFrom = t;
  if (waiting && w != null) { const h0 = app.waitHome; app.waitHome = h0 ? { cy: h0.cy * 0.97 + det.pos.cy * 0.03, h: h0.h * 0.97 + det.pos.h * 0.03 } : { cy: det.pos.cy, h: det.pos.h }; }
  if (app.mode === "calib" || app.mode === "check" || waiting) decideBody(b, w, t);
  if (b) {
    body.lastSeen = t; body.last = b;
    if (isAuto() && body.use && (waiting || !body.ref)) autoBodyLearn(b, t);
    if (body.ref) {
      body.lean = leanOf(b);
      body.leans.push([t, body.lean]);
      while (body.leans.length && t - body.leans[0][0] > 1200) body.leans.shift();
    }
  }
  // standing prayer by the body: its arms are the hands and its head turn is the turn (nothing
  // while it is still being decided, so the face's and the body's turns are never mixed)
  // Watched by the face: the body tool's arms count too (it follows a quick takbeer that the hand
  // tool, looking only every other frame, can miss). Which one saw it goes into the record.
  const armsUp = !body.use && !!(b && b.armsUp);
  if (app.mode === "pray") noteArms(armsUp, t);
  const raiseBy = body.use ? "body" : handsUp && armsUp ? "hands+arms" : handsUp ? "hands" : "arms";
  if (body.use) handsUp = !!(b && b.raised);
  else if (armsUp) handsUp = true;
  if (handsUp && !(t - hands.lastUpAt <= 400)) hands.upFrom = t; // (v31: when the hands last went up)
  if (handsUp) hands.lastUpAt = t;
  const turn = body.use ? (b ? b.yaw : null) : body.use === false && w != null ? yaw : null; // (b.yaw: null without the head)
  if (turn != null) {
    if (body.use) body.yawAt = t;
    det.lastYaw = turn;
    det.yawHist.push([t, turn]);
    while (det.yawHist.length && t - det.yawHist[0][0] > 700) det.yawHist.shift();
    noteYaw(turn, t);
  }
  trackShoulders(shoulders, t);
  if (app.mode === "calib") return body.use ? bodyCalibStep(b, t) : body.use === false ? calibStep(w, t) : bodyWaitMsg();
  // (automatic, watched by the face: nothing is learned before the start, so any raise is the takbeer)
  if (waiting) waitWatch(w, t); // (v31: a ruku and a sujood while waiting = the takbeer was missed)
  if (app.mode === "takbeer") return takbeerStep(handsUp && (waiting && !body.use ? true : uprightNow()), t, w);
  if (app.mode !== "pray") return;

  if (body.use) bodyStep(b, t);
  else {
    if (stand.on) awayStep(t, w); // standing: only a standing ruku or sitting down can show
    if (!stand.on) bowStep(w, t);
  }

  const raiseAt = handsEdge(handsUp && uprightNow(), t);
  if (raiseAt) onRaise(raiseAt, t, raiseBy);
  if (t - app.alignedAt >= 1000) realign(t); // pauses keep growing: the best match can change with time
  salamCheck(body.use ? b?.yaw != null : w != null, det.lastYaw, t);
  if (app.mode === "pray") updateView(t);
  rec.sample(t);
}

// ---------- standing prayer: the body tool is the main eye ----------
// From a phone on the floor the face is too small for the face tool, but the body tool sees the
// whole person. How far the back is bent from standing - the 3D line from the hips to the
// shoulders, whatever angle the phone looks from - tells upright (standing, or sitting on the
// floor) from bowed (ruku, sujood). Both wrists above the shoulders = a raise; the nose between
// the ears = the head turn for the salam.

// Is the body tool the main eye for this prayer? Only for a standing prayer, and only when the
// body tool works on this phone (in the test mode: the first frame with a body or a face decides).
// Waits while it loads. Its head turns start the "facing the phone" value afresh.
function decideBody(b, w, t) {
  if (isAuto()) return autoEyeStep(b, w, t);
  if (body.use != null) return;
  if (settings.posture !== "stand") body.use = false;
  else if (SIM) { if (b) body.use = true; else if (w != null) body.use = false; }
  else if (poseDetector) body.use = true;
  else if (diag.pose !== "loading") body.use = false; // no body tool here: the face does it, as before
  if (body.use) sal.yaws = [];
}

// Automatic mode, before the start and in the placement check: which tool watches is decided from
// what is seen, and may change until the prayer starts (bending down to tap the phone shows a big
// face for a moment). A face big enough for the face tool, seen in the last 3 s = the face. The whole
// body - head, hips AND feet - with no such face (phone on the floor, a few metres away) = the body:
// standing at a table the body tool sees the head and the hips too (21 Oct, Dhuhr: it took the body
// and lost count once he sat), but never the feet. A change must hold a second. On the lap (or with
// no body tool) it is always the face.
function autoEyeStep(b, w, t) {
  if (w != null && w >= AUTO_FACE_W) autoEye.faceAt = t;
  let want = null;
  if (settings.place === "lap" || (!SIM && diag.pose === "off")) want = false;
  else if (autoEye.faceAt && t - autoEye.faceAt < AUTO_FACE_KEEP_MS) want = false;
  else if (b && b.head && b.hips && b.feet) want = true;
  if (want == null) return; // nothing to go by in this frame
  if (want === body.use) { autoEye.cand = null; return; }
  if (body.use != null) {
    if (autoEye.cand !== want) { autoEye.cand = want; autoEye.since = t; return; }
    if (t - autoEye.since < AUTO_DECIDE_MS) return;
  }
  body.use = want;
  autoEye.cand = null;
  sal.yaws = []; // the face's and the body's head turns are never mixed
  body.calib = []; body.ref = null;
}
// The automatic mode with the body tool: the upright back is learned while waiting for the takbeer
// (the last 2 s with the hips in the picture), so nothing has to be held still for it.
function autoBodyLearn(b, t) {
  if (!b.hips) return;
  body.calib.push([t, b.up]);
  while (body.calib.length && t - body.calib[0][0] > 2000) body.calib.shift();
  const s = body.calib.reduce((a, [, u]) => ({ x: a.x + u.x, y: a.y + u.y, z: a.z + u.z }), { x: 0, y: 0, z: 0 });
  const n = Math.hypot(s.x, s.y, s.z) || 1;
  body.ref = { x: s.x / n, y: s.y / n, z: s.z / n };
}
function bodyWaitMsg() {
  $("calibMsg").textContent = "ثانية… أداة الجسم بتتحمّل";
  $("calibBar").style.width = "0%";
}
function leanOf(b) {
  const r = body.ref, u = b.up;
  const c = Math.max(-1, Math.min(1, r.x * u.x + r.y * u.y + r.z * u.z));
  return (Math.acos(c) * 180) / Math.PI;
}

// Learn the standing back: 3 s standing still with the shoulders and the hips in the picture.
function bodyCalibStep(b, t) {
  const msg = $("calibMsg");
  if (!b || !b.hips) {
    // a moment without it (the tool flickers) does not start the learning again
    if (!body.calibMiss) body.calibMiss = t;
    if (t - body.calibMiss > 700) { body.calib = []; body.calibStart = 0; $("calibBar").style.width = "0%"; }
    msg.textContent = !b ? "مش شايفك. اقف قدام الموبايل بحيث يبان جسمك كله." : "مش شايف وسطك. ابعد شوية أو ميّل الموبايل لورا.";
    return;
  }
  body.calibMiss = 0;
  if (!body.calibStart) body.calibStart = t;
  body.calib.push(b.up);
  const p = Math.min(1, (t - body.calibStart) / CALIB_MS);
  $("calibBar").style.width = `${Math.round(p * 100)}%`;
  const left = Math.ceil((CALIB_MS - (t - body.calibStart)) / 1000);
  msg.textContent = left > 0 ? `${POSTURES.stand.calib}… ${ar(left)}` : "تمام";
  if (p >= 1 && body.calib.length >= 8) {
    const s = body.calib.reduce((a, u) => ({ x: a.x + u.x, y: a.y + u.y, z: a.z + u.z }), { x: 0, y: 0, z: 0 });
    const n = Math.hypot(s.x, s.y, s.z) || 1;
    body.ref = { x: s.x / n, y: s.y / n, z: s.z / n };
    body.lean = leanOf(b);
    waitForTakbeer();
  }
}

// Upright ("far") or bowed ("near") from the bend of the back, with the same holds and twitch
// rules as the face. The body lost for a moment while bending (in a sujood) = bowed.
function bodyStep(b, t) {
  const bow = obs.bows[obs.bows.length - 1];
  let want = det.pose;
  if (b) {
    if (det.pose === "near") body.peak = Math.max(body.peak, body.lean);
    // upright again: as upright as a raise needs - or well up from the deepest bend of this bow
    // (sitting up from sujood while still leaning forward a little)
    const farAt = Math.max(BODY_UPRIGHT, body.peak - BODY_RISE, body.peak * 0.4);
    if (det.pose === "far" && body.lean >= BODY_NEAR) want = "near";
    else if (det.pose === "near" && body.lean <= farAt) want = "far";
  } else {
    // body lost: on the way down into a sujood (bent far, still going down) it is a bow; otherwise
    // wait for it (a frame or two without it does not cancel a move that is going on)
    const before = body.leans.length ? body.leans[0][1] : body.lean;
    const goingDown = body.lean >= BODY_LOST_LEAN && body.lean - before >= 8;
    if (det.pose === "far" && t - body.lastSeen > BODY_LOST_MS && goingDown) want = "near";
    else return;
  }

  if (want !== det.pose) {
    if (det.cand !== want) { det.cand = want; det.candSince = t; }
    else if (t - det.candSince >= (want === "near" ? NEAR_HOLD_MS : FAR_HOLD_MS)) {
      const moveStart = det.candSince;
      det.pose = want; det.cand = null;
      if (want === "near") {
        const raisedSince = bow && obs.raises.some((r) => r.t >= bow.e - 200); // a raise proves the rise was real
        if (bow && bow.e != null && !bow.virtual && !bow.ignored && !raisedSince && moveStart - bow.e < MIN_RISE_MS) {
          bow.e = null; // the rise before was too short to be real: the bow before goes on
          rec.event(t, "undo: short rise");
        } else {
          obs.bows.push({ s: moveStart, e: null, lostLowMs: 0, lostSince: 0 });
          body.peak = body.lean;
          rec.event(t, "near (body)");
        }
      } else {
        const open = obs.bows[obs.bows.length - 1];
        if (open && open.e == null && !open.virtual && moveStart - open.s < MIN_BOW_MS) {
          obs.bows.pop(); // too short to be a ruku or sujood: a twitch
          rec.event(t, "undo: short bow");
        } else {
          if (open && open.e == null) open.e = moveStart;
          rec.event(t, "far (body)");
        }
      }
      realign(t);
    }
  } else det.cand = null;
}

// Upright ("far") or bowed ("near"), from the face and the shoulders. Each move is measured from
// the end of the move before it.
function bowStep(w, t) {
  const down = 1 + (settings.sens - 1) * 0.7; // away: face this many times smaller than the peak
  // a bow too short to count (a twitch) is forgotten once no bow follows it right away
  const twitch = obs.bows[obs.bows.length - 1];
  // (not while a new bow is already starting in time to be joined to it)
  const joining = det.cand === "near" && twitch && det.candSince - twitch.e < MIN_RISE_MS;
  if (twitch?.short && det.pose === "far" && t - twitch.e >= MIN_RISE_MS && !joining) { obs.bows.pop(); rec.event(t, "undo: short bow"); realign(t); }
  const bow = obs.bows[obs.bows.length - 1];
  // just back at the sitting place after standing: a bow counts only once the face has settled there
  const visit = stand.visit;
  // automatic, no sitting place known yet: a face that grew well past how it came in from standing went
  // straight on into a sujood (or it is a standing ruku, undone when the face goes back up): a bow now
  const deep = (sz) => visit && !visit.seatAt && isAuto() && !det.seat && visit.entry && sz >= AUTO_DEEP * visit.entry.size;
  const canBow = !visit || visit.seatAt > 0 || deep(det.lastSize);
  // right after the takbeer before ruku a ruku is expected, so a smaller bow is enough
  const soon = hands.rukuSoon && hands.rukuSoon.ptr === app.ptr && t - hands.rukuSoon.at <= RUKU_SOON_MS;
  const need = soon ? RUKU_SOON_SCORE : 1;
  const shOn = sh.seen && sh.home != null; // the shoulders can be compared with upright
  // the shoulders went into this bow too, so they can tell when it is over
  if (det.pose === "near" && bow && bow.e == null && shOn) { bow.shPeak = Math.max(bow.shPeak || 0, sh.score); bow.shSeen = true; }
  const shShowed = (bow?.shPeak || 0) >= 1;
  let want = det.pose;
  if (w == null || det.pose !== "far") det.bothSince = 0; // (see BOTH_NEAR: only while upright, face seen)
  if (w != null) {
    const size = det.ema;
    det.lastSize = size;
    // automatic mode: the face was not seen at the start (nothing is learned before it), so its first
    // sight is upright
    if (!det.valley) { det.valley = size; det.home = { ...det.pos }; det.upY = det.pos.cy; det.score = 0; }
    if (det.refresh) { // the face shows again after the shoulders ended a bow without it
      if (det.pose === "far") { det.valley = size; det.home = { ...det.pos }; det.upY = det.pos.cy; }
      det.refresh = false;
    }
    if (det.pose === "far") {
      det.score = leanScore(size);
      const both = shOn && det.score >= BOTH_NEAR && sh.score >= BOTH_NEAR && !turnedAway();
      det.bothSince = !both ? 0 : det.bothSince || t;
      // keep the smallest upright size; follow very slowly if the person settles closer
      det.valley = size < det.valley ? size : det.valley + (size - det.valley) * 0.002;
      det.upY = det.upY == null ? det.pos.cy : Math.min(det.upY, det.pos.cy);
      if (det.score < 0.3 && det.home) det.home = { cx: det.home.cx * 0.95 + det.pos.cx * 0.05, cy: det.home.cy * 0.95 + det.pos.cy * 0.05, h: det.home.h * 0.95 + det.pos.h * 0.05 };
      followShoulders(t);
      // automatic: the face cut off by the top edge for a moment while standing up fits (the first
      // rak'ah, or just after "sitting down") = stood up (sitting up straighter does not do that)
      if (isAuto() && !visit && mayStandUp()) {
        if (det.pos.cy - det.pos.h / 2 > 0.06) det.upSince = 0;
        else if (!det.upSince) det.upSince = t;
        else if (t - det.upSince >= AWAY_MS) return goAway(t);
      }
      if (visit && visitRest(visit, size, t)) return; // not sitting after all: standing again
      if (det.relearn) relearnStep(size, t);
      if (!det.relearn && (!visit || visit.seatAt > 0 || deep(size))) {
        if (det.score >= need && !takbeerFace(t) && !turnedAway()) { want = "near"; det.nearBy = "face"; }
        else if (shOn && sh.score >= need) { want = "near"; det.nearBy = "shoulders"; }
        else if (det.bothSince && t - det.bothSince >= NEAR_DOUBT_MS) {
          want = "near"; det.nearBy = "both";
          if (det.cand !== "near") { det.cand = "near"; det.candSince = det.bothSince; } // (it began then)
        }
      }
    } else {
      det.peak = Math.max(det.peak, size);
      if (!det.low || det.pos.cy > det.low.cy) det.low = { ...det.pos };
      const back = (det.low.cy - det.pos.cy) / det.low.h; // moved back up, in face heights
      // over: much smaller than at its deepest, or well back up - or back to about its upright size and
      // place (28 Oct: small bows; sitting up between the sujoods was neither, and the bows ran together;
      // not for a bow only the shoulders showed: the face never left its upright place in it)
      if (size <= det.peak / down || (back >= RISE_FACES && size <= det.peak * 1.02) || (!bow?.byShoulders && leanScore(size) < FAR_SCORE)) { want = "far"; det.farBy = "face"; }
      // the shoulders are back up and the face shows no lean either (a bow the face hardly showed)
      else if (leanScore(size) < 0.6 && ((shOn && shShowed && sh.score <= SH_FAR) || (bow?.byShoulders && !sh.seen))) { want = "far"; det.farBy = "shoulders"; }
      // the face back at its upright height and the shoulders back up, the face still a bit bigger
      else if (backUpright(bow)) { want = "far"; det.farBy = "back"; }
      if (bow?.lostSince) { bow.lostLowMs += t - bow.lostSince; bow.lostSince = 0; }
      // looking away in what began as a bow (21 Oct, Fajr: the face went down, then the head turned 1.2 to
      // the side): a young "bow" whose head stays turned away is no bow at all
      if (bow && bow.e == null && !bow.virtual && turnedAway()) {
        if (!bow.awaySince) bow.awaySince = t;
        else if (t - bow.awaySince >= AWAY_TURN_MS && t - bow.s < AWAY_BOW_MAX_MS) {
          obs.bows.pop();
          det.pose = "far"; det.cand = null; det.score = 0;
          det.valley = det.prevValley || det.valley;
          if (det.prevHome) det.home = det.prevHome;
          rec.event(t, "undo: looking away, not a bow");
          realign(t);
          return;
        }
      } else if (bow) bow.awaySince = 0;
      if (want === "near" && satDown(size, t)) want = "far";
    }
  } else if (det.pose === "far") {
    // "first rak'ah standing": the face left through the top of the picture = stood up. Lost on the
    // way up, too fast for the face tool (back in the picture but not yet sitting, last seen well
    // above the sitting place): stood up as well, after a little longer.
    if (mayStandUp()) {
      const gone = t - det.lastSeen, s = det.seat, p = det.raw;
      if (gone >= AWAY_MS && leftAbove()) return goAway(t);
      if (gone >= AWAY_ANY_MS && visit && s && p && p.cy < s.cy - 0.5 * s.h) return goAway(t);
    }
    if (t - det.lastSeen > LOST_AS_NEAR_MS && canBow && !det.relearn) {
      // face left the picture while coming close or going down (head bent in sujood). When the
      // shoulders ended the last bow while the face was still hidden, its last place is from inside
      // that bow: only once the face has been seen again.
      const atBottom = det.pos && det.pos.cy + det.pos.h / 2 > 0.92;
      const faceSinceUp = det.farBy !== "shoulders" || det.lastSeen >= det.farAt;
      // (hands over the face in a takbeer, or looking away: not a bow; nor while the shoulders stay
      // upright - 7 Nov, Isha: a hand at the face hid it for 3.7 s and that was taken for the ruku)
      if (faceSinceUp && (det.score >= 0.5 || atBottom) && !takbeerFace(t) && !turnedAway() && !shUpright()) { want = "near"; det.nearBy = "face"; }
      else if (shOn && sh.score >= SH_NEAR_LOST) { want = "near"; det.nearBy = "shoulders"; }
    }
  } else if (det.pose === "near") {
    // Face gone while bowed. If it was back at its upright height (or at the top edge) it left
    // through the top of the picture: the person stood up. Otherwise it went down (sujood).
    // Shoulders that showed the bow and are back up say it is over even when the face is still hidden.
    // (Back at its upright height only counts if it was going up when it was lost: a face lost while
    // going down or staying down is in sujood, even close to its upright height - 28 Oct, Dhuhr: small
    // bows, a sujood was cut short that way.)
    const p = det.pos, home = det.home;
    const rising = det.cyHist.length && p && (det.cyHist[0][1] - det.raw.cy) / (p.h || 0.1) >= 0.25;
    const backUp = p && ((home && p.cy <= home.cy + 0.5 * home.h && rising) || p.cy - p.h / 2 < 0.05);
    if (shOn && shShowed && sh.score <= SH_FAR) { want = "far"; det.farBy = "shoulders"; }
    else if (backUp) {
      if (t - det.lastSeen > LOST_AS_NEAR_MS) { want = "far"; det.farBy = "face"; }
    } else {
      det.peak = Math.max(det.peak, det.lastSize * 1.25); // lost while bowed: it got even closer
      if (bow && bow.e == null && !bow.lostSince) bow.lostSince = det.lastSeen;
    }
  }

  // (v28) a frame or two without the face does not cancel a move going on (the face tool misses frames;
  // missing every other one, a ruku was counted only at its very end, too short, and lost)
  if (w == null && det.cand && want === det.pose && t - det.lastSeen <= 300) return;
  if (want !== det.pose) {
    if (det.cand !== want) { det.cand = want; det.candSince = t; }
    else if (t - det.candSince >= (want === "near" ? nearHold() : FAR_HOLD_MS)) {
      const moveStart = det.candSince;
      det.pose = want; det.cand = null;
      if (want === "near") {
        const raisedSince = bow && obs.raises.some((r) => r.t >= bow.e - 200); // a raise proves the rise was real
        // (v31) so do both hands raised while coming up from it, even while the face still looked close
        // (9 Nov, Maghrib: up from the ruku with the hands raised, the face up for only 0.2 s, then the
        // sujood: the ruku and the sujood were joined into one bow)
        // (hands that went up inside the bow: not those of the takbeer before it, still up as it began)
        const handsRose = bow && bow.e != null && hands.upFrom >= bow.s + 300 && hands.lastUpAt >= bow.e - 1500;
        if (bow && bow.e != null && !bow.virtual && !bow.ignored && !raisedSince && !handsRose && moveStart - bow.e < MIN_RISE_MS) {
          // the rise before was too short to be real (a flicker): the bow before goes on
          bow.e = null; bow.short = false;
          det.peak = Math.max(det.peak, det.lastSize);
          if (det.prevHome) det.home = det.prevHome;
          rec.event(t, "undo: short rise");
        } else {
          if (bow?.short) { obs.bows.pop(); rec.event(t, "undo: short bow"); } // a twitch, not joined
          det.prevValley = det.valley; det.prevHome = det.home ? { ...det.home } : null;
          det.peak = det.lastSize; det.low = det.pos ? { ...det.pos } : null;
          det.still = null; det.prevUpY = det.upY;
          const byShoulders = det.nearBy === "shoulders";
          obs.bows.push({ s: moveStart, e: null, lostLowMs: 0, lostSince: 0, byShoulders, shPeak: shOn ? sh.score : 0 });
          rec.event(t, byShoulders ? "near (shoulders)" : det.nearBy === "both" ? "near (face+shoulders)" : "near");
          if (stand.visit) sitConfirmed(t, false); // settled on the chair, then bowed
        }
      } else {
        const open = obs.bows[obs.bows.length - 1]; // (sitting down removes its bow)
        if (open?.lostSince) { open.lostLowMs += t - open.lostSince; open.lostSince = 0; }
        if (open && open.e == null && !open.virtual && moveStart - open.s < MIN_BOW_MS && open.lostLowMs < 1500) {
          // too short to be a ruku or sujood: a twitch - unless the face goes straight back into the bow
          // (a flicker split one bow into short pieces: the "short rise" above joins them; 21 Oct, Fajr:
          // a deep sujood at the bottom edge was cut in two and both pieces were thrown away). Forgotten
          // when no bow follows right away (see the start of bowStep). The matching does not see it.
          open.e = moveStart; open.short = true;
          det.valley = det.prevValley || det.lastSize;
          if (det.prevHome) det.home = det.prevHome;
          det.score = 0;
        } else {
          det.valley = det.lastSize; if (det.pos) det.home = { ...det.pos };
          det.score = 0; // upright again: start measuring the next bow from zero
          det.upY = det.pos ? det.pos.cy : null;
          det.farAt = t;
          // the shoulders ended it while the face is still hidden: its last size and place are from
          // inside the bow, so learn the upright face afresh when it shows again
          det.refresh = !det.seen && det.farBy === "shoulders";
          if (sh.seen) sh.home = { sy: sh.sy, sw: sh.sw };
          if (open && open.e == null) open.e = moveStart;
          // a bow (long enough) that the shoulders, seen all along, did not follow: if the matching counts
          // it as a part of the prayer, they cannot tell here (see realign; v32: not for a bow left out as
          // extra - 12 Nov, hands over the face for a moment made one and the shoulders were not trusted after)
          if (open && !open.virtual && open.shSeen && (open.shPeak || 0) < TAKBEER_SH && moveStart - open.s >= MIN_BOW_MS) open.flatSh = true;
          rec.event(t, det.farBy === "shoulders" ? "far (shoulders)" : det.farBy === "back" ? "far (back up)" : "far");
        }
      }
      realign(t);
    }
  } else det.cand = null;
}

// Automatic, started with the button: the upright face is the one that rests 1 s (size within 10%,
// place within a third of a face), or whatever it is 6 s after the start.
function relearnStep(size, t) {
  const st = det.relearnStill;
  if (!st || Math.abs(size - st.size) > 0.1 * st.size || Math.abs(det.pos.cy - st.cy) > 0.33 * det.pos.h) det.relearnStill = { size, cy: det.pos.cy, t };
  else if (t - st.t < 1000 && t - det.relearn < 6000) return;
  else {
    det.valley = size; det.home = { ...det.pos }; det.upY = det.pos.cy; det.score = 0;
    det.relearn = 0; det.relearnStill = null;
    rec.event(t, "upright learned");
  }
}

// ---------- "first rak'ah standing" with the phone set for sitting ----------
// Standing, the face is above the picture or peeks in at its top edge. Two things can show then: a
// standing ruku, seen from below (the face much closer to the phone than when sitting, looking down
// at it), and sitting down on the chair (the face settles at its sitting place).

// Where the face is, compared with where it sits: "top" = well above it, or up at the top edge and
// above it (standing, peeking in), "big" = much closer than sitting (a standing ruku), "seat" =
// about where it sits.
// Automatic mode before sitting down was seen (no sitting place yet): "top" = cut off by the top edge,
// or - once standing up was seen (high) - high in the picture (peeking in); before that a whole face
// high in the picture may be sitting, never taken for standing. Never "big" (nothing to compare
// with): a standing ruku seen from below is first taken for sitting down, and put right when the face
// goes back up (see goAway).
function seatView(p, size, high = false) {
  const s = det.seat;
  if (!s) return p.cy - p.h / 2 <= 0.06 || (high && p.cy < AUTO_TOP) ? "top" : "seat";
  if (p.cy < s.cy - 0.5 * s.h || (p.cy - p.h / 2 <= 0.06 && p.cy < s.cy - 0.25 * s.h)) return "top";
  return size / s.size >= 1.6 ? "big" : "seat";
}

// Standing: nothing is counted, except a standing ruku seen from below (big face for 1 s or more,
// over when it is gone for half a second), and the face coming to its sitting place (maybe sitting
// down: see startVisit).
function awayStep(t, w) {
  const r = stand.ruku;
  const view = w != null ? seatView(det.pos, det.ema, true) : null;
  if (view === "big") {
    if (r) r.last = t; else stand.ruku = { s: t, last: t };
    return;
  }
  if (r && t - r.last > 500) {
    stand.ruku = null;
    if (r.last - r.s >= 1000) {
      obs.bows.push({ s: r.s, e: r.last, lostLowMs: 0, lostSince: 0 });
      rec.event(t, "ruku (standing)");
      realign(t);
    }
  }
  // automatic: a face resting whole in the picture, high up, for long is not peeking in (that comes
  // and goes at the top edge): maybe sitting after all, with the face high in the picture (or higher
  // than where it sat before)
  if (view === "top" && isAuto() && det.raw.cy - det.raw.h / 2 >= 0.08) {
    const st = stand.still;
    if (!st || Math.abs(det.ema - st.size) > 0.15 * st.size || Math.abs(det.pos.cy - st.cy) > Math.max(0.5 * det.pos.h, 0.04)) stand.still = { t, size: det.ema, cy: det.pos.cy };
    else if (t - st.t >= AUTO_HIGH_MS && !stand.ruku) { stand.still = null; startVisit(t, true); return; }
  } else stand.still = null;
  if (view === "seat" && !stand.ruku) startVisit(t);
}

// The face left its sitting place again before sitting down was sure: still standing. If it had
// come to rest there for a moment (1-10 s) and then went back up, that was a standing ruku seen
// from below at about the sitting size.
function backAway(t) {
  const v = stand.visit, len = v ? det.lastSeen - v.t : 0;
  if (v?.seatAt && v.inside && len >= 1000 && len <= VISIT_MAX_MS) {
    obs.bows.push({ s: v.t, e: det.lastSeen, lostLowMs: 0, lostSince: 0 });
    rec.event(t, "ruku (standing)");
  }
  Object.assign(stand, { on: true, visit: null, still: null });
  det.pose = "far"; det.cand = null; det.score = 0;
  rec.event(t, "not sitting yet");
  realign(t);
}

// The face left through the top of the picture (judged from where it was last seen): at the top
// edge and above where it sits, or well above where it sits. (A face that sits right at the top
// edge can flicker there; standing up is then seen when it stays gone - see takbeerStep.)
// Automatic, no sitting place yet: also a face last seen high in the picture - if that was a face height
// or more above where it usually is (a seated face high in the picture, lost for a moment, is not
// standing up). Where it usually is: its upright place in the prayer, or before the start, its place
// while waiting.
function leftAbove() {
  const p = det.raw, s = det.seat;
  if (!p) return false;
  if (!s) {
    if (p.cy - p.h / 2 < 0.06) return true;
    if (!isAuto() || p.cy >= AUTO_TOP) return false;
    const ref = app.mode === "pray" ? det.home : app.waitHome;
    return !ref || stand.used || p.cy < ref.cy - p.h; // (its own height: a big face before must not count)
  }
  return (p.cy - p.h / 2 < 0.06 && p.cy < s.cy - 0.25 * s.h) || p.cy < s.cy - 0.75 * s.h;
}

// Standing up fits now: "first rak'ah standing" that started by standing up out of the picture (the
// phone is set for sitting), and not sat down yet (or no bow since sitting down). A prayer started
// with the face in sight (hands raised) has the phone seeing the person standing: v7's way.
// Automatic mode (face, phone in front): also a prayer that started in sight, but only before its
// first bow (a sitting prayer stays sitting); and right after sitting down (within a standing ruku's
// time) even with one bow counted since: that "sitting" was a standing ruku seen from below. Two bows
// since (the two sujoods) = really sitting.
function mayStandUp() {
  const auto = isAuto();
  if (auto) { if (settings.place === "lap" || body.use) return false; }
  else if (settings.posture !== "mixed" || !stand.used) return false;
  const sit = obs.sits[obs.sits.length - 1];
  const real = (b) => !b.ignored && !b.virtual && !b.short;
  if (!sit) return stand.used || !obs.bows.some(real);
  const since = obs.bows.filter((b) => real(b) && b.s >= sit.t).length;
  if (auto && det.lastSeen - sit.t <= AUTO_UNDO_MS && since <= 1) return true;
  return since === 0;
}

function goAway(t) {
  // Since the face came back: the visit going on, or the sitting down it ended in (with no bow since:
  // that was not the real sitting down, so it is undone).
  const v = stand.visit, sit = !v && obs.sits.length ? obs.sits.pop() : null;
  let ruku = null;
  if (sit) {
    rec.event(t, "undo: sat down");
    if (isAuto()) {
      // automatic: it was a standing ruku seen from below; a bow counted in it was that ruku (it keeps
      // its times). The place learned there was not the sitting place.
      const gone = obs.bows.filter((b) => !b.virtual && b.s >= sit.t);
      if (gone.length) {
        obs.bows = obs.bows.filter((b) => b.virtual || b.s < sit.t);
        ruku = { s: gone[0].s, e: gone[gone.length - 1].e ?? det.lastSeen, lostLowMs: 0, lostSince: 0 };
      } else if (sit.bow) ruku = { s: sit.bow.s, e: det.lastSeen, lostLowMs: 0, lostSince: 0 }; // (satDown took it)
      det.seat = obs.sits[obs.sits.length - 1]?.seat || null;
    }
  }
  const from = v ? v.t : sit?.t, inside = v ? v.inside : sit?.inside;
  // The face came all the way into the picture and went back up and out within a standing ruku's
  // time, with no bow counted in between: a standing ruku seen from below, even if it held still
  // like sitting for a moment (a face only showing at the top edge while standing is not one).
  const len = from == null ? 0 : det.lastSeen - from;
  if (!ruku && inside && len >= VISIT_MIN_MS && len <= VISIT_MAX_MS) ruku = { s: from, e: det.lastSeen, lostLowMs: 0, lostSince: 0 };
  if (ruku) {
    obs.bows.push(ruku);
    rec.event(t, "ruku (standing)");
  }
  Object.assign(stand, { on: true, used: true, visit: null, still: null });
  det.pose = "far"; det.cand = null; det.score = 0; det.upSince = 0;
  rec.event(t, "stood up");
  realign(t);
}

// The face is back at its sitting place after standing. Until it is known that the person sat down,
// the sitting place learned at the start is the upright place (sitting down itself leans in a bit,
// so no bow yet).
function startVisit(t, high = false) {
  const s = det.seat || { cx: det.pos.cx, cy: det.pos.cy, h: det.pos.h, size: det.ema };
  stand.on = false;
  stand.visit = { t, seatAt: 0, inside: false, still: null, high }; // high: resting high up for long (automatic)
  det.pose = "far"; det.cand = null; det.score = 0;
  det.valley = s.size; det.home = { cx: s.cx, cy: s.cy, h: s.h };
  det.upY = null; det.prevHome = null; det.prevValley = 0; det.still = null; det.refresh = false; det.upSince = 0;
  sh.home = null;
  rec.event(t, "face back");
}

// While the face is back but not yet known to be sitting. Once it rests (0.3 s) somewhere that can
// be the chair - not at the top edge, not well above where it sat at the start, about the size it had
// then (people do not sit down in exactly the same place) - that place is upright and a bow can
// count from there. Resting there 1.5 s = sat down. In the picture longer than a standing ruku can
// last = sitting too. Going up to the top again (or much closer before it settled) = still standing:
// returns true then.
function visitRest(v, size, t) {
  const p = det.pos, s = det.seat;
  // (a visit that began by resting high up ends only by going up to the top edge)
  const view = v.high ? (p.cy - p.h / 2 <= 0.06 ? "top" : "seat") : seatView(p, size, true);
  if (view === "top" || (view === "big" && !v.seatAt)) { backAway(t); return true; }
  if (det.raw.cy - det.raw.h / 2 >= 0.08) { // the whole face came into the picture
    v.inside = true;
    if (!v.entry) v.entry = { size, cx: p.cx, cy: p.cy, h: p.h };
  }
  // automatic, no sitting place known yet: it can only rest where it is about the size it came in
  // with (much bigger = gone on into a sujood or a ruku: see bowStep)
  const ratio = s ? size / s.size : v.entry ? size / v.entry.size : 1;
  const chairLike = ratio >= 0.6 && ratio <= (s ? 1.6 : AUTO_DEEP);
  // resting there = size within 15% and place within half a face (at least 4% of the picture: faces
  // jitter); the rest only counts while the face looks like sitting on the chair
  const still = chairLike && v.still && Math.abs(size - v.still.size) <= 0.15 * v.still.size && Math.abs(p.cy - v.still.cy) <= Math.max(0.5 * p.h, 0.04);
  if (!still) v.still = { size, cy: p.cy, t };
  const rest = t - v.still.t;
  if (!v.seatAt && rest >= 300) {
    v.seatAt = v.still.t;
    det.valley = size; det.home = { ...p }; det.upY = p.cy; det.score = 0; // bows are measured from here
    if (sh.seen) sh.home = { sy: sh.sy, sw: sh.sw };
  }
  if ((v.seatAt && rest >= SIT_MS) || t - v.t > VISIT_MAX_MS) sitConfirmed(t, rest >= 300);
  return false;
}

// Sat down at the moment the face came back. settled = resting upright now (measure from here).
function sitConfirmed(t, settled) {
  const v = stand.visit;
  stand.visit = null;
  const sit = { t: v.t, inside: v.inside };
  obs.sits.push(sit);
  if (settled) {
    det.valley = det.lastSize; det.home = { ...det.pos }; det.score = 0; det.upY = det.pos.cy;
    if (sh.seen) sh.home = { sy: sh.sy, sw: sh.sw };
  }
  learnSeat(sit);
  rec.event(t, "sat down");
  realign(t);
}
// Automatic mode: where the face sits from now on (it was not known before the prayer).
function learnSeat(sit) {
  if (!isAuto() || !det.home || !det.valley) return;
  sit.seat = { cx: det.home.cx, cy: det.home.cy, h: det.home.h, size: det.valley };
  det.seat = sit.seat;
}

// Standing -> sitting on the chair, when the phone sees the person standing too (the face never
// leaves the picture; only once): the face drops far down in the picture without coming closer,
// and then rests there. That is not a ruku or a sujood (those bring the face closer, and it comes
// back up). After 2 s of rest the "bow" is turned into a "sat down" moment.
function satDown(size, t) {
  const bow = obs.bows[obs.bows.length - 1];
  const mixedLike = settings.posture === "mixed" || (isAuto() && settings.place !== "lap" && !body.use);
  if (!mixedLike || stand.used || obs.sits.length || !bow || bow.e != null || bow.virtual || !det.prevHome || !det.pos) return false;
  // automatic: sitting down can only come in rak'ah 1 (before it, at most a standing ruku was seen)
  if (isAuto() && obs.bows.filter((b) => !b.ignored && !b.virtual).length > 2) return false;
  const ref = det.still;
  // resting = size within 15% and place within half a face (at least 4% of the picture: faces jitter)
  if (!ref || Math.abs(size - ref.size) > 0.15 * ref.size || Math.abs(det.pos.cy - ref.cy) > Math.max(0.5 * det.pos.h, 0.04)) {
    det.still = { size, cy: det.pos.cy, t };
    return false;
  }
  // the highest the face was while upright before the bow (automatic: its usual upright place, so one
  // stray frame high up does not make a drop)
  const top = isAuto() ? det.prevHome.cy : det.prevUpY ?? det.prevHome.cy;
  const drop = (det.pos.cy - top) / det.pos.h; // in face heights
  if (t - ref.t < 2000 || drop < 1.5 || det.peak > (det.prevValley || det.valley) * 1.15) return false;
  obs.bows.pop();
  const sit = { t: bow.s, bow }; // (the bow it was taken from, in case this turns out to be a ruku)
  obs.sits.push(sit);
  // upright again, right away, at the new (sitting) place
  det.pose = "far"; det.cand = null; det.still = null;
  det.valley = det.lastSize;
  det.home = { ...det.pos };
  det.score = 0;
  det.upY = det.pos.cy;
  learnSeat(sit);
  rec.event(t, "sat down");
  realign(t);
  return true;
}

// The person is upright (seen from the face) - needed before a hand raise can count.
function uprightNow() {
  if (body.use) return body.seen && body.ref != null && body.lean < BODY_UPRIGHT;
  if (!det.seen || !det.valley) return false;
  // (the shoulders upright under a face that only looks bowed: the takbeer's own face, 5 Nov)
  const shUp = sh.seen && sh.home != null && sh.score < TAKBEER_SH;
  if (det.pose === "far") return det.score < 1 || (shUp && det.score < 2);
  // ...or a bow only just begun by the face while the shoulders never went down: the takbeer again
  const open = obs.bows[obs.bows.length - 1];
  if (shUp && open && open.e == null && (open.shPeak || 0) < TAKBEER_SH && now() - open.s < MIN_BOW_MS) return true;
  // (or sat back up in the middle of the bow: the raise of rising from ruku, the face still bigger)
  return det.lastSize <= (det.prevValley || det.valley) * (1 + (settings.sens - 1) * 0.6) || backUpright(obs.bows[obs.bows.length - 1]);
}

// Returns the time a new raise began (both hands up, held), or 0. After a raise the hands must
// come down before the next one can count, so one long raise is never counted twice.
function handsEdge(up, t) {
  if (up) {
    hands.downSince = 0;
    if (hands.up) return 0;
    if (!hands.since) hands.since = t;
    if (t - hands.since >= HANDS_HOLD_MS) { hands.up = true; const at = hands.since; hands.since = 0; return at; }
    return 0;
  }
  hands.since = 0;
  if (hands.up) {
    if (!hands.downSince) hands.downSince = t;
    if (t - hands.downSince >= 300) { hands.up = false; hands.downSince = 0; }
  }
  return 0;
}

// Both hands went up: the person is upright. The raise is kept as a clue for the matching
// (before / after ruku, standing up for rak'ah 3); a bow that still seems to go on is over.
function onRaise(at, t, by = "hands") {
  obs.raises.push({ t: at });
  rec.event(t, `raise (${by})`);
  if (det.pose === "near") {
    const bow = obs.bows[obs.bows.length - 1];
    // a "bow" begun less than a second before the hands went up was the takbeer's own face (a real
    // ruku lasts longer before the raise of rising from it): no bow at all (5 Nov, Isha: such a half
    // second was kept as the first ruku and every step after it was one off)
    if (bow && bow.e == null && !bow.virtual && at - bow.s < MIN_BOW_MS) {
      obs.bows.pop();
      det.pose = "far"; det.cand = null; det.score = 0;
      det.valley = det.prevValley || det.lastSize;
      if (det.prevHome) det.home = det.prevHome;
      rec.event(t, "undo: the takbeer, not a bow");
      realign(t);
      return;
    }
    if (bow && bow.e == null) bow.e = Math.max(at, bow.s);
    det.pose = "far"; det.cand = null;
    det.valley = det.lastSize;
    if (det.pos) det.home = { ...det.pos };
    det.score = 0;
    rec.event(t, "far (hands)");
  }
  realign(t);
}

// ---------- which step is it? ----------
// Match everything seen so far against the shape of the prayer (align.js) and show the result.
// When a clue shows an earlier step was counted wrong, the whole list is corrected, not just the
// current step.
function realign(t, final = false) {
  if (app.mode !== "pray" && !final) return;
  app.alignedAt = t;
  // rak'ahs prayed standing in sight of the phone ("first rak'ah standing" that began out of the
  // picture: none, its standing ruku is often unseen). Automatic: "first rak'ah standing" once a
  // standing part or a sitting down was seen; watched by the body = a standing prayer.
  const auto = isAuto();
  const mixed = settings.posture === "mixed" || (auto && !body.use && (stand.used || obs.sits.length > 0));
  const standing = settings.posture === "stand" || (auto && body.use) ? app.n : mixed && !stand.used ? 1 : 0;
  // (v28) has every ruku of this prayer so far come after a raise (two at least)? Then a "ruku" without
  // one is doubtful (align.js noRaiseRuku). In October the raises were often not seen: then nothing changes.
  // (v32: not the newest bow, which is the one being judged: 12 Nov, a ruku whose raise was too quick to
  // see made the rule fall away, and a lean before it was shown as the ruku for 2 s)
  const newest = obs.bows.filter((b) => !b.short && !b.ignored).at(-1);
  const rk = app.match ? app.match.pairs.filter((p) => p.j % 3 === 0).map((p) => app.match.bows[p.a]).filter((b) => b !== newest) : [];
  const rukuRaises = rk.length >= 2 && rk.every((b) => b.virtual || obs.raises.some((r) => r.t >= b.s - COST.takbeerMs && r.t <= b.s + 300));
  const res = alignPrayer({
    n: app.n, bows: obs.bows.filter((b) => !b.short), raises: obs.raises, sits: obs.sits, mixed, standing, // (not a twitch waiting to be joined)
    handsOn: SIM || diag.hands === "ready", rukuRaises, t0: app.t0, now: t,
  });
  // (v42) the shoulders went well down in two bows of this prayer: from now on they are trusted (see sh.good)
  if (!sh.good && res.pairs.filter((p) => !res.bows[p.a].virtual && (res.bows[p.a].shPeak || 0) >= 1).length >= SH_GOOD_BOWS) {
    sh.good = true; rec.event(t, "shoulders good");
    // (v42) and the bows just before the first one they went down in, that they saw and did not follow,
    // were no bows (3 Dec, Asr: a lean to the phone before the first ruku was shown as the ruku): left out,
    // and the steps matched again. Only those right before it: one further back, with other bows between,
    // was a real bow they could not show yet (28 Oct, Dhuhr: a sujood, the shoulders' upright place not
    // yet right)
    const real = obs.bows.filter((b) => !b.virtual && !b.ignored && !b.short && b.e != null);
    const first = real.findIndex((b) => (b.shPeak || 0) >= 1);
    const flatOnes = [];
    for (let i = first - 1; i >= 0 && real[i].shSeen && (real[i].shPeak || 0) < TAKBEER_SH; i--) flatOnes.push(real[i]);
    if (flatOnes.length) { for (const b of flatOnes) { b.ignored = true; rec.event(t, `undo: the shoulders did not bow (${rec.rel(b.s)})`); } return realign(t, final); }
  }
  const tl = timeline({ steps: app.steps, pairs: res.pairs, bows: res.bows, raises: obs.raises, t0: app.t0, now: t, armMs: HANDS_ARM_MS });
  const moved = tl.ptr !== app.ptr;
  app.ptr = tl.ptr;
  app.starts = tl.starts;
  app.match = res;
  // (v42) flat only from two such bows, and never once the shoulders showed a bow (see sh.good)
  if (!sh.flat && !sh.good && !final && res.pairs.filter((p) => res.bows[p.a].flatSh).length >= 2) { sh.flat = true; rec.event(t, "shoulders flat"); }
  const cur = app.steps[app.ptr];
  if (moved) {
    rec.event(t, `step ${app.ptr}`);
    if (cur.last) Object.assign(sal, { side: 0, since: t, peak: 0, first: 0, firstAt: 0, firstLen: 0, firstPeak: 0, backAt: 0 });
  }
  if (final) return; // the last look when the prayer ends: no sound, nothing to draw
  if (cur.tone && !app.cued.has(app.ptr)) { app.cued.add(app.ptr); cue(cur.tone); }
  // after the takbeer before ruku a ruku is expected: a smaller bow is enough for a few seconds
  const lastRaise = obs.raises[obs.raises.length - 1];
  hands.rukuSoon = cur.label.startsWith("القراءة") && lastRaise && lastRaise.t >= app.starts[app.ptr] + RUKU_SOON_AFTER_MS
    ? { at: lastRaise.t, ptr: app.ptr } : null;
  renderLive(moved);
}

// What each bow was counted as, for the record.
function matchText() {
  const res = app.match;
  if (!res) return "";
  const names = ["ruku", "sujood1", "sujood2"];
  const label = new Map(res.pairs.map((p) => [res.bows[p.a], `r${Math.floor(p.j / 3) + 1}-${names[p.j % 3]}`]));
  return obs.bows.filter((b) => !b.short).map((b) => `${rec.rel(b.s)}-${b.e == null ? "" : rec.rel(b.e)}:${b.ignored ? "removed" : label.get(b) || "extra"}${b.virtual ? "(added)" : ""}`).join(" ")
    + (obs.sits.length ? ` | sat down ${obs.sits.map((x) => rec.rel(x.t)).join(",")}` : "")
    + ` | missed ${res.misses}, extra ${res.extras}, cost ${res.cost.toFixed(1)}`;
}

// ---------- record of each prayer, to check a missed step afterwards ----------
// 4 samples a second: time (tenths of a second): size vs upright (%), lean score (%),
// face height in the picture (%), head turn (%), bowed (1/0), shoulders' lean score (%), hands seen.
// Size and height are -1 when no face, the shoulders' score when they are not seen, hands when
// the hand tool is not running. Standing prayer by the body: the back's bend (degrees, -1 = no
// body) and arms raised (1/0); the head turn is then the body's. From v13: the face's real width
// (per mille of the picture width, -1 = no face) and standing (0 = no, 1 = standing out of the
// picture, 2 = the face back and not yet known to be sitting). From v15: the face's height (per mille
// of the picture height).
const rec = {
  t0: 0, lastAt: 0, samples: [], events: [],
  reset() { this.t0 = 0; this.lastAt = 0; this.samples = []; this.events = []; },
  start(t) { this.reset(); this.t0 = t; },
  rel(t) { return Math.round((t - this.t0) / 100); },
  sample(t, force = false) {
    if (!this.t0 || (t - this.lastAt < 100 && !force)) return; // (10 a second since v24; ~4 before)
    this.lastAt = t;
    const seen = det.seen && det.valley;
    const size = seen ? Math.round((det.lastSize / det.valley) * 100) : -1;
    const cy = det.seen && det.pos ? Math.round(det.pos.cy * 100) : -1; // (also when the body watches)
    const shs = sh.seen && sh.home ? Math.round(sh.score * 100) : -1;
    const hc = handDetector && wantHands() ? lastHandCount : -1;
    const bl = body.use && body.seen ? Math.round(body.lean) : -1;
    const arms = body.seen && (body.use ? body.last?.raised : body.last?.armsUp) ? 1 : 0;
    const fw = det.seen ? Math.round(det.ema * 1000) : -1;
    const st = stand.on ? 1 : stand.visit ? 2 : 0;
    const fh = det.seen && det.raw ? Math.round(det.raw.h * 1000) : -1;
    const cx = det.seen && det.pos ? Math.round(det.pos.cx * 100) : -1; // (v28: where the face is across the picture)
    this.samples.push(`${this.rel(t)}:${size},${Math.round(det.score * 100)},${cy},${Math.round(det.lastYaw * 100)},${det.pose === "near" ? 1 : 0},${shs},${hc},${bl},${arms},${fw},${st},${fh},${hands.lastUpAt === t ? 1 : 0},${cx}`); // (13th: hands or arms raised now, v24)
  },
  event(t, what) { if (this.t0) this.events.push(`${this.rel(t)}:${what}`); },
};

// Is the hand detector needed on this frame? Everywhere except the last tashahhud (and while
// standing out of the picture).
function wantHands() {
  if (body.use) return false; // standing prayer by the body: its arms are watched instead
  if (app.mode === "takbeer" || app.mode === "calib" || app.mode === "check") return true;
  return app.mode === "pray" && !stand.on && !app.steps[app.ptr]?.last;
}
// The body tool: during the prayer (not while standing out of the picture), in the placement
// check, and from the start when it is the main eye (standing prayer).
function wantPose() {
  if (app.mode === "check") return true;
  if (body.use !== false && settings.posture === "stand" && (app.mode === "calib" || app.mode === "takbeer")) return true;
  if (isAuto() && app.mode === "takbeer") return true; // automatic: the arms for the takbeer, and the whole body
  return app.mode === "pray" && !stand.on;
}

function calibStep(w, t) {
  const msg = $("calibMsg");
  if (w == null) {
    if (t - det.lastSeen > 700) { det.calib = []; det.calibStart = 0; }
    msg.textContent = "مش شايف وشك. بص للموبايل.";
    $("calibBar").style.width = "0%";
    return;
  }
  if (!det.calibStart) det.calibStart = t;
  det.calib.push(w);
  const p = Math.min(1, (t - det.calibStart) / CALIB_MS);
  $("calibBar").style.width = `${Math.round(p * 100)}%`;
  const left = Math.ceil((CALIB_MS - (t - det.calibStart)) / 1000);
  msg.textContent = left > 0 ? `${POSTURES[settings.posture].calib}… ${ar(left)}` : "تمام";
  // "first rak'ah standing" needs room above the sitting face, to see it leave when standing up
  const room = settings.posture === "mixed" ? 0.08 : 0.05;
  if (det.pos && det.pos.cy - det.pos.h / 2 < room) msg.textContent = "وشك على حافة الصورة من فوق. ارفع الموبايل أو ميّله لورا شوية.";
  if (p >= 1 && det.calib.length >= 10) {
    const sorted = [...det.calib].sort((a, b) => a - b);
    det.valley = sorted[Math.floor(sorted.length / 2)];
    det.ema = det.valley;
    det.lastSize = det.valley;
    det.home = det.pos ? { ...det.pos } : { cx: 0.5, cy: 0.45, h: det.valley };
    det.seat = { ...det.home, size: det.valley }; // "first rak'ah standing": where sitting down will bring the face back
    waitForTakbeer();
  }
}

// After the face is learned: wait for the hands to go up for the opening "Allahu Akbar".
// The prayer clock starts at the moment the hands went up. "First rak'ah standing": it starts when
// the person stands up (the face leaves through the top of the picture).
function waitForTakbeer() {
  app.mode = "takbeer";
  hands.since = 0;
  $("calibBar").style.width = "100%";
  $("startNow").hidden = false;
  takbeerMsg();
}
function takbeerMsg() {
  const msg = $("calibMsg");
  if (settings.posture === "mixed") msg.textContent = "قوم اقف وكبّر. العدّ هيبدأ أول ما تقوم.";
  else if (body.use && !body.seen) msg.textContent = "مش شايفك. اقف قدام الموبايل بحيث يبان جسمك كله.";
  else if (diag.hands === "loading" && !body.use && !(isAuto() && diag.pose === "ready")) msg.textContent = "ثانية… أداة الإيد لسه بتتحمّل";
  else if (isAuto() && !body.use) msg.textContent = det.seen ? "كبّر وابدأ الصلاة، قاعد أو واقف. العدّ بيبدأ لوحده." : "مش شايف وشك. لو قمت وقفت، العدّ بيبدأ لوحده.";
  else msg.textContent = "ارفع إيدك وكبّر تكبيرة الإحرام";
}
// (v31) The takbeer not seen (9 Nov, Dhuhr: the counting began only in the second rak'ah and stayed a
// rak'ah behind to the end; the hand tool was likely still loading). Automatic, watched by the face:
// while waiting, a bow, a rise, and a second bow (a ruku, then a sujood) mean the prayer has begun. It
// starts then, with both bows counted. Bows are measured from the smallest steady face seen (upright).
const WAIT_BOW_MS = 900;       // a bow while waiting: at least this long (and at most WAIT_BOW_MAX_MS)
const WAIT_BOW_MAX_MS = 8000;
const WAIT_RISE_MS = 6000;     // the second bow within this long of the first one's end
const WAIT_SETTLED_MS = 1500;  // the upright face known this long before the first bow
// (v35) From the first bow's start to the second's at least this long: a ruku and the rise after it.
// 18 Nov, Dhuhr: adjusting the phone before the prayer, a 1.5 s lean, up 0.8 s and another lean started
// the prayer by itself. In the replays of every real prayer with the takbeer left out, a ruku and its
// rise took 2.6 s or more (most 3.5-4.5 s); the two that started sooner (1.5 and 1.9 s) were early.
const WAIT_PAIR_MS = 2500;
// (v36) 21 Nov, Isha: after 2 minutes of waiting, looking far to the side (head turn 1.2-9, the face at
// the edge of the picture) made two "bows" that started the prayer. A bow with the face turned this far
// most of the time is not a ruku or a sujood (his are 0.0-0.3; one or two odd frames of the face tool
// in a real ruku can be 1.3-1.8, so not the odd frame).
const WAIT_TURN_MAX = 0.6;
const WAIT_AWAY_SHARE = 0.5;
const wb = { ref: null, since: 0, hist: [], cur: null, last: null };
function waitWatch(w, t) {
  if (!isAuto() || body.use || settings.place === "lap") return;
  if (w == null) return; // (a face gone in a bow keeps the bow as it is: a sujood out of the picture)
  const p = det.raw, ema = det.ema;
  wb.hist.push([t, ema, p.cy, p.h]);
  while (wb.hist.length && t - wb.hist[0][0] > 1000) wb.hist.shift();
  const inBow = wb.cur && wb.cur.e == null;
  if (!inBow && wb.hist.length >= 4 && t - wb.hist[0][0] >= 700) {
    const ws = wb.hist.map((x) => x[1]), m = ws.reduce((a, b) => a + b) / ws.length;
    const mean = (k) => wb.hist.reduce((a, x) => a + x[k], 0) / wb.hist.length;
    if (Math.max(...ws) - Math.min(...ws) < 0.08 * m) { // steady
      const r = wb.ref;
      if (!r || m < r.w) { wb.ref = { w: m, cy: mean(2), h: mean(3), pos: { ...det.pos } }; if (!wb.since) wb.since = t; }
      else if (m < r.w * 1.08) wb.ref = { w: r.w * 0.95 + m * 0.05, cy: r.cy * 0.95 + mean(2) * 0.05, h: r.h * 0.95 + mean(3) * 0.05, pos: r.pos };
    }
  }
  const r = wb.ref;
  if (!r) return;
  const lean = Math.max(0, (ema / r.w - 1) / (settings.sens - 1)) + Math.max(0, (p.cy - r.cy) / r.h) / DOWN_FACES;
  if (!wb.cur || wb.cur.e != null) {
    if (lean >= 1) wb.cur = { s: t, e: null, upSince: 0, n: 1, nAway: Math.abs(det.lastYaw) > WAIT_TURN_MAX ? 1 : 0, away: false };
    return;
  }
  const b = wb.cur;
  b.n++; if (Math.abs(det.lastYaw) > WAIT_TURN_MAX) b.nAway++;
  b.away = b.nAway >= WAIT_AWAY_SHARE * b.n;
  if (lean >= 1) b.upSince = 0;
  else if (lean < 0.5) {
    if (!b.upSince) b.upSince = t;
    else if (t - b.upSince >= 300) {
      b.e = b.upSince;
      const len = b.e - b.s;
      if (len >= WAIT_BOW_MS && len <= WAIT_BOW_MAX_MS && b.s - wb.since >= WAIT_SETTLED_MS && !b.away) wb.last = b;
      else if (len > WAIT_BOW_MAX_MS || b.away) wb.last = null;
      return;
    }
  }
  const a = wb.last;
  if (a && b !== a && !b.away && t - b.s >= WAIT_BOW_MS && b.s - a.e <= WAIT_RISE_MS && b.s - a.e >= 200 && b.s - a.s >= WAIT_PAIR_MS) lateStart(a, b, t);
}
function lateStart(a, b, t) {
  const r = wb.ref;
  startPrayer(Math.max(app.waitFrom || 0, wb.since, a.s - 9000));
  if (app.mode !== "pray") return;
  det.valley = r.w; det.prevValley = r.w; det.home = { ...r.pos }; det.prevHome = { ...r.pos }; det.upY = r.pos.cy;
  det.relearn = 0;
  det.pose = "near"; det.cand = null; det.nearBy = "face";
  det.peak = det.ema; det.lastSize = det.ema; det.low = det.pos ? { ...det.pos } : null; det.still = null;
  det.score = leanScore(det.ema);
  obs.bows.push({ s: a.s, e: a.e, virtual: true }, { s: b.s, e: null, lostLowMs: 0, lostSince: 0, byShoulders: false, shPeak: 0 });
  rec.event(t, `takbeer not seen: started by two bows while waiting (${((a.e - a.s) / 1000).toFixed(1)}s, up ${((b.s - a.e) / 1000).toFixed(1)}s, then this one)`);
  realign(t);
}

function takbeerStep(up, t, w) {
  const mixed = settings.posture === "mixed";
  // standing up starts the clock too: "first rak'ah standing", and the automatic mode watched by the
  // face (not on the lap). Automatic: only from what is seen - the face left through the top, or was
  // last seen in the upper half and stays gone, or nothing at all was seen since the camera started.
  // (Not while the body tool sees the whole person: then the phone sees him, he is not above it.)
  const wholeBody = (body.seen && body.last?.head && body.last?.hips && body.last?.feet) || autoEye.cand === true;
  const auto = isAuto() && settings.place !== "lap" && !body.use && !wholeBody;
  if ((mixed || auto) && w == null && det.lastSeen) {
    const gone = t - det.lastSeen;
    if ((leftAbove() && gone >= AWAY_MS) || (gone >= AWAY_ANY_MS && (mixed || det.raw.cy < 0.5))) return startPrayer(det.lastSeen, true);
  }
  // ...or it went up to the top of the picture and stays there (still peeking in while standing)
  if ((mixed || auto) && w != null && det.pos) {
    if (seatView(det.pos, det.ema) !== "top") det.upSince = 0;
    else if (!det.upSince) det.upSince = t;
    else if (t - det.upSince >= AWAY_MS) return startPrayer(det.upSince, true);
  }
  if (auto && !det.lastSeen && !body.lastSeen && app.waitFrom && t - app.waitFrom >= AUTO_NONE_MS) return startPrayer(app.waitFrom, true);
  // no hand tool on this phone: start now (automatic: unless the body tool can see the arms)
  if (diag.hands === "off" && !SIM && !mixed && !body.use && (!isAuto() || diag.pose === "off")) return startPrayer(t);
  takbeerMsg();
  const at = handsEdge(up, t); // the hands stay "up" into the prayer, so this raise is not counted again
  if (at) startPrayer(at);
}

// The two fix buttons work on the bows, and the matching does the rest:
// "فاتتك حركة" adds a bow the camera did not see; "حسبت زيادة" removes the last bow counted.
function addMissedBow(t) {
  const last = obs.bows[obs.bows.length - 1];
  if (last && last.e == null) obs.bows.splice(obs.bows.length - 1, 0, { s: last.s - 1, e: last.s - 1, virtual: true });
  else obs.bows.push({ s: t, e: t, virtual: true });
  rec.event(t, "button: missed move");
  realign(t);
}
function removeLastBow(t) {
  for (let i = obs.bows.length - 1; i >= 0; i--) {
    const b = obs.bows[i];
    if (b.ignored || b.short) continue;
    if (b.virtual) obs.bows.splice(i, 1); else b.ignored = true;
    rec.event(t, "button: extra move");
    break;
  }
  realign(t);
}

// The person's own "facing the phone" head turn: the middle value of the last 10 s while upright
// (4 a second; not while a salam turn is going on). Salam turns are measured from it.
function noteYaw(yaw, t) {
  if (t - sal.yawAt < 250 || sal.side !== 0) return;
  const upright = app.mode === "calib" || app.mode === "takbeer"
    || (app.mode === "pray" && !stand.on && det.pose === "far" && (body.use ? body.lean < BODY_UPRIGHT : det.score < 1));
  if (!upright) return;
  sal.yawAt = t;
  sal.yaws.push(yaw);
  if (sal.yaws.length > 40) sal.yaws.shift();
  const sorted = [...sal.yaws].sort((a, b) => a - b);
  sal.base = sorted[Math.floor(sorted.length / 2)];
}

// Salam: the head turns to one side, then to the other. A turn going on stays a turn down to a bit
// less than it needed (the face tool wobbles), and the second side needs a bit less than the first.
function salamCheck(seen, yaw, t) {
  const cur = app.steps[app.ptr];
  if (!cur.last || t - app.starts[app.ptr] < SALAM_ARM_MS) return;
  const pending = sal.first && t - sal.firstAt < SALAM_GAP_MS; // the first turn was just seen
  const need = (s) => (pending && s === -sal.first ? SALAM_YAW2 : SALAM_YAW);
  let side = 0, rel = 0;
  const lostFor = t - (body.use ? body.yawAt : det.lastSeen);
  // (v28, watched by the face: these three come from how the face tool sees his salam) a full right turn
  // seen and the head back from it: the face lost now is the second turn, turned too far for the face
  // tool (6 Nov, Asr: the turn to the left never showed, only the face gone 0.4 s)
  const byFace = !body.use;
  const fullRight = sal.first === SALAM_RIGHT && sal.firstLen >= SALAM_LONG_MS && sal.firstPeak >= SALAM_FULL;
  if (byFace && !seen && pending && fullRight && sal.side === 0 && lostFor >= SALAM_LOST2_MS) return finish(t, "salam");
  if (seen) {
    rel = yaw - sal.base;
    if (sal.side && Math.sign(rel) === sal.side && Math.abs(rel) > need(sal.side) * SALAM_KEEP) side = sal.side;
    else side = rel > need(1) ? 1 : rel < -need(-1) ? -1 : 0;
  } else if (lostFor <= 300) {
    // the face lost for a moment (the face tool often drops a turned face for a frame or two): the
    // turn going on goes on (v20, 2 Nov: a quick second turn was cut by such gaps and never counted)
    side = sal.side;
  } else if (lostFor < 2000) {
    // the face tool often loses a face turned far away: use the strongest turn just before
    // (only for a while: an old turn must not stay as half a salam)
    const strongest = det.yawHist.reduce((a, [, y]) => (Math.abs(y - sal.base) > Math.abs(a) ? y - sal.base : a), 0);
    if (Math.abs(strongest) > SALAM_LOST_YAW) { side = Math.sign(strongest); rel = strongest; } // (how far it went)
  }

  // (v36) 22 Nov, Asr: his right turn was so quick that the face tool saw it in one frame (0.7), then
  // the left one; the right one was never counted and the prayer did not end at the salam
  const quick = seen && side === SALAM_RIGHT && !pending && rel <= -SALAM_QUICK && rel >= -SALAM_QUICK_MAX;
  // (v39) when he first comes back from a full right turn (1 Dec, Dhuhr: his left turn read as small
  // right turns, so "facing the phone again" kept starting over and the salam was never counted)
  if (side !== sal.side && side === 0 && sal.side === SALAM_RIGHT && pending && fullRight && !sal.backAt) sal.backAt = t;
  if (side !== sal.side) { sal.side = side; sal.since = t; sal.peak = Math.abs(rel); if (!quick) return; }
  if (side) sal.peak = Math.max(sal.peak, Math.abs(rel)); // (how far this turn has gone)
  // (v28) a full right turn, then facing the phone again this long: the left turn was not seen
  if (byFace && side === 0 && pending && fullRight && t - sal.since >= SALAM_ONE_MS) return finish(t, "salam");
  // (v39) ...and that long after he first came back from it, whatever the face tool reads meanwhile
  if (byFace && pending && fullRight && sal.backAt && t - sal.backAt >= SALAM_ONE_MS) return finish(t, "salam");
  const second = pending && side === -sal.first; // (quick and small: held half as long)
  if (side === 0 || (!quick && t - sal.since < (second ? SALAM_HOLD2_MS : SALAM_HOLD_MS))) return;
  if (second) return finish(t, "salam");
  // (v28) a full turn to the left with no right turn just before it: the right one was missed (7 Nov,
  // Dhuhr: the face grew as in a right turn, but the turn never showed) - this was the last turn
  if (byFace && side === -SALAM_RIGHT && t - sal.since >= SALAM_LONG_MS && sal.peak >= SALAM_FULL) return finish(t, "salam");
  if (sal.first !== side || !pending) { rec.event(t, `salam turn ${side > 0 ? "+" : "-"}`); sal.firstLen = 0; sal.firstPeak = 0; sal.backAt = 0; }
  sal.first = side; sal.firstAt = t;
  sal.firstLen = Math.max(sal.firstLen, t - sal.since); sal.firstPeak = Math.max(sal.firstPeak, sal.peak);
}

// ---------- sound: spoken words (built into the phone, no internet) or a tone ----------
const ALERT_KEY = "prayerCounter.alert";
const ALERTS = { voice: "كلام", tone: "نغمة", off: "من غير صوت" };
const CUE_WORDS = { 1: "التشهد الأوسط", 2: "التشهد الأخير" };
settings.alert = ALERTS[load(ALERT_KEY, "voice")] ? load(ALERT_KEY, "voice") : "voice";

let actx = null;
let arVoice = null;
function pickVoice() {
  try {
    const voices = speechSynthesis.getVoices();
    arVoice = voices.find((v) => v.lang?.toLowerCase().startsWith("ar")) || null;
  } catch { arVoice = null; }
}
try { pickVoice(); speechSynthesis.addEventListener?.("voiceschanged", pickVoice); } catch { /* no speech */ }

// Must run inside a tap: phones only allow sound that a tap started.
function initAudio() {
  // iPhone: treat our sound as playback, so the silent switch does not mute it
  try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch { /* ignore */ }
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    actx.resume();
    const b = actx.createBuffer(1, 1, 22050); // a silent blip unlocks the sound on iPhone
    const src = actx.createBufferSource();
    src.buffer = b; src.connect(actx.destination); src.start(0);
  } catch { actx = null; }
  // unlock the tone players: play them silently once inside the tap
  for (const a of tonePlayers()) {
    try {
      a.muted = true;
      a.play().then(() => { if (a.muted) { a.pause(); a.currentTime = 0; a.muted = false; } }).catch(() => { a.muted = false; });
    } catch { /* ignore */ }
  }
  // (v43, 18 Dec) his recorded words are unlocked with a moment of silence in their player, never with
  // the words themselves: in v41-v42 he heard both tashahhud words together when a prayer started (the
  // words were played "muted" for the unlock, and the iPhone let them be heard). The words go back in
  // after it, still muted until a real cue (or the test button, maybe in the same tap) plays them.
  for (const a of wordPlayers()) {
    try {
      a.unlocking = true;
      a.muted = true;
      a.src = silenceWav();
      a.play().then(() => { if (a.unlocking) { a.pause(); wordsBack(a); } }).catch(() => { if (a.unlocking) wordsBack(a); });
    } catch { /* ignore */ }
  }
  try {
    const u = new SpeechSynthesisUtterance(" ");
    u.volume = 0;
    speechSynthesis.speak(u); // unlocks speaking later without a tap
    pickVoice();
  } catch { /* no speech */ }
}

// kind 1 = middle tashahhud, 2 = last tashahhud; test = from the test button (says on the screen how it went)
function cue(kind, test = false) {
  try { navigator.vibrate?.(kind === 1 ? 180 : [180, 140, 180]); } catch { /* ignore */ }
  if (settings.alert === "off") return;
  if (settings.alert === "voice" && playWords(kind, test)) return;
  if (settings.alert === "voice" && speak(CUE_WORDS[kind], kind, test)) return;
  if (settings.alert === "voice") voiceNote("no speech here", test);
  beep(kind);
}

// (v41) 3 Dec: the words in his own voice (docs/voice, recorded on the PC with his OK), played by the
// same audio player as the tone: since an iPhone update the phone's own speaking voice keeps quiet when
// the phone is on silent, the audio player does not. The phone's voice
// below is only used when the recording does not play.
let words = null;
function wordPlayers() {
  if (!words) {
    const make = (src) => { const a = new Audio(src); a.wordsSrc = src; a.unlocking = false; try { a.preload = "auto"; } catch { /* ignore */ } return a; };
    try { words = { 1: make("voice/middle.wav?v=1"), 2: make("voice/last.wav?v=1") }; } catch { words = {}; }
  }
  return Object.values(words);
}
let silenceUrl = null;
const silenceWav = () => (silenceUrl = silenceUrl || toneWav(0)); // 0.05 s of silence
function wordsBack(a) {
  a.unlocking = false;
  a.src = a.wordsSrc; // (stays muted: only playWords unmutes)
}
function playWords(kind, test) {
  wordPlayers();
  const a = words[kind];
  if (!a) return false;
  try {
    if (a.unlocking) wordsBack(a);
    a.muted = false;
    a.currentTime = 0;
    a.play().then(() => { if (test) voiceNote("own voice", test); }).catch((e) => {
      voiceNote(`own voice failed ${e?.name || "?"}`, test);
      if (!speak(CUE_WORDS[kind], kind, test)) beep(kind);
    });
    return true;
  } catch { return false; }
}

// (v40) 3 Dec: after an iPhone update the spoken words stayed silent (the tone still played) and the
// app could not tell: speak() was taken as done. Now the words must START within SPEAK_START_MS, or the
// tone plays instead, and the record (and the test button) say why, so the next log shows the cause.
const SPEAK_START_MS = 1500;
let speakTry = 0, speakNow = null;
function speak(text, kind, test) {
  try {
    if (!window.speechSynthesis) return false;
    // only an earlier cue still speaking is cut (not always, as before: a cancel just before speaking is
    // one of the things that can silence it on iPhone; the silent unlock word of the tap just goes first)
    if (speakNow && speechSynthesis.speaking) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = arVoice?.lang || "ar-SA";
    if (arVoice) u.voice = arVoice;
    u.rate = 0.9;
    u.volume = 1;
    const id = ++speakTry;
    let started = false, failed = false;
    const fail = (why) => {
      if (started || failed || id !== speakTry) return;
      failed = true;
      voiceNote(why, test);
      beep(kind);
    };
    u.onstart = () => { started = true; if (id === speakTry) voiceNote("started", test); };
    u.onerror = (e) => fail(`error ${e?.error || "?"}`);
    speakNow = u; // (kept until the next one: Safari can drop an utterance nothing holds)
    speechSynthesis.speak(u);
    setTimeout(() => fail("did not start"), SPEAK_START_MS);
    return true;
  } catch { return false; }
}

// what happened to the spoken words: in the record while praying, on the screen after the test button
function voiceNote(what, test) {
  let n = 0;
  try { n = speechSynthesis.getVoices().length; } catch { /* none */ }
  const who = arVoice ? `${arVoice.name} ${arVoice.lang}${arVoice.localService === false ? " online" : ""}` : "no arabic voice";
  if (rec.t0 && app.mode === "pray") rec.event(now(), `voice ${what} (${n} voices, ${who})`);
  if (!test) return;
  const el = $("soundNote");
  if (!el) return;
  el.hidden = false;
  el.textContent = what === "own voice" ? "ده صوتك. بيشتغل والموبايل silent كمان."
    : what === "started"
    ? `الموبايل بدأ يقول الكلام (${who}). لو ما سمعتش حاجة، غالبا الموبايل على الصامت: الكلام بيسكت معاه، النغمة لأ.`
    : `الكلام ما اشتغلش على الموبايل ده (${what === "did not start" ? "ما بدأش" : what === "no speech here" ? "مفيش كلام في المتصفح ده" : what}، ${ar(n)} صوت، ${who})، فهتسمع النغمة بداله.`;
}

// The tones are small WAV files made here (no download) and played with the normal audio
// player, which iPhone plays reliably; the Web Audio tone below is only a fallback.
function toneWav(count) {
  const rate = 22050, beepLen = 0.32, gap = 0.12;
  const total = Math.round(rate * (count * beepLen + Math.max(0, count - 1) * gap + 0.05));
  const data = new Int16Array(total);
  for (let b = 0; b < count; b++) {
    const start = Math.round(rate * b * (beepLen + gap));
    const len = Math.round(rate * beepLen);
    for (let i = 0; i < len; i++) {
      const tt = i / rate;
      const env = Math.min(1, tt / 0.02) * Math.exp(-tt * 9); // quick rise, soft fade
      data[start + i] = Math.round(Math.sin(2 * Math.PI * 720 * tt) * env * 0.6 * 32767);
    }
  }
  const buf = new ArrayBuffer(44 + data.byteLength);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + data.byteLength, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, data.byteLength, true);
  new Int16Array(buf, 44).set(data);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}
let tones = null;
function tonePlayers() {
  if (!tones) {
    try { tones = { 1: new Audio(toneWav(1)), 2: new Audio(toneWav(2)) }; } catch { tones = {}; }
  }
  return Object.values(tones);
}

function beep(count) {
  tonePlayers();
  const a = tones[count];
  if (a) {
    try {
      a.muted = false;
      a.currentTime = 0;
      a.play().catch(() => webBeep(count));
      return;
    } catch { /* fall back */ }
  }
  webBeep(count);
}

function webBeep(count) {
  if (!actx) return;
  try { if (actx.state !== "running") actx.resume(); } catch { /* ignore */ } // the camera can pause the sound
  for (let i = 0; i < count; i++) {
    const at = actx.currentTime + 0.05 + i * 0.42;
    const o = actx.createOscillator();
    const g = actx.createGain();
    o.type = "sine";
    o.frequency.value = 720;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.35, at + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.32);
    o.connect(g).connect(actx.destination);
    o.start(at);
    o.stop(at + 0.35);
  }
}

// ---------- keep the screen on ----------
let wakeLock = null;
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request("screen"); } catch { wakeLock = null; }
}
document.addEventListener("visibilitychange", () => {
  if (app.mode === "pray") rec.event(now(), document.hidden ? "screen hidden" : "screen back"); // (v30)
  if (document.visibilityState === "visible" && (app.mode === "pray" || app.mode === "calib" || app.mode === "takbeer")) keepAwake();
});

// ---------- status line (so a problem on the phone can be seen and reported) ----------
const diag = { face: "-", hands: "-", pose: "-", frames: 0, faces: 0, handsUp: 0, err: "" };
let diagShownAt = 0;
function setDiagVisible(on) {
  document.body.classList.toggle("show-diag", on);
  save(DIAG_KEY, on);
}
function showDiag(force) {
  const t = Date.now();
  if (!force && t - diagShownAt < 500) return;
  diagShownAt = t;
  const v = $("video");
  const shText = (sh.seen ? (sh.home ? sh.score.toFixed(2) : "seen") : "-")
    + (body.use ? ` · back bend: ${body.seen && body.ref ? `${Math.round(body.lean)}°` : body.seen ? "seen" : "-"}${body.last?.raised ? " · arms up" : ""}` : "");
  const text = `face: ${diag.face} · hands: ${diag.hands} · body: ${diag.pose} · frames: ${diag.frames} · faces: ${diag.faces} · hands up: ${diag.handsUp} · shoulders: ${shText} · turn: ${det.lastYaw.toFixed(2)} · size: ${det.valley ? (det.lastSize / det.valley).toFixed(2) : "-"} · video: ${v.videoWidth}x${v.videoHeight}` + (qibla.raw ? ` · compass: ${qibla.raw}${qibla.upright ? " upright" : " flat"}` : "") + (diag.err ? ` · error: ${diag.err}` : "");
  for (const el of document.querySelectorAll(".diag")) el.textContent = text;
}

// ---------- camera + face detection ----------
let detector = null;
let handDetector = null; // optional: without it the middle tashahhud ends at the ruku lean
let poseDetector = null; // optional: the shoulders help the face see a bow
let tick = 0, lastHandsUp = false, lastHandCount = 0, lastHandRes = null, lastShoulders = null, lastBody = null;
let stream = null;
let loopOn = false;
let lastVideoTime = -1;
// (v30) The camera can stop under the prayer (8 Nov: a phone call; the screen stayed on the step it
// was on). With no new picture for a moment the app plays the video again, then asks for the camera
// afresh, and goes on where it was. What happened goes into the record.
const CAM_STALL_MS = 1500;   // no new picture this long = the camera stopped
const CAM_RETRY_MS = 1500;   // then: ask for the camera afresh this long after each try
const CAM_TRIES = 5;         // (at most, each time it stops)
const cam = { lastFrameAt: 0, stalledAt: 0, tries: 0, restarting: false, gen: 0, errors: new Set() };

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("timeout")), ms))]);

async function loadHands(files) {
  diag.hands = "loading";
  try {
    const { HandLandmarker } = await import(MP_BUNDLE);
    handDetector = await withTimeout(HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: MP_HAND_MODEL, delegate: "CPU" },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.4,
    }), 60000);
    diag.hands = "ready"; diag.handsAt = Date.now();
  } catch (e) {
    handDetector = null;
    diag.hands = "off";
    diag.err = "hands: " + String(e?.message || e);
  }
}

async function loadPose(files) {
  diag.pose = "loading";
  try {
    const { PoseLandmarker } = await import(MP_BUNDLE);
    poseDetector = await withTimeout(PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: MP_POSE_MODEL, delegate: "CPU" },
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: 0.4,
      minPosePresenceConfidence: 0.4,
      minTrackingConfidence: 0.4,
    }), 60000);
    diag.pose = "ready"; diag.poseAt = Date.now();
  } catch (e) {
    poseDetector = null;
    diag.pose = "off";
    diag.err = "body: " + String(e?.message || e);
  }
}

const CAMERA = { video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false };
async function startCamera() {
  cam.gen++; cam.lastFrameAt = 0; cam.stalledAt = 0; cam.tries = 0; cam.restarting = false; cam.errors.clear();
  const msg = $("calibMsg");
  if (!navigator.mediaDevices?.getUserMedia) {
    msg.textContent = "الموبايل مش سامح بالكاميرا هنا. لازم تفتح الصفحة من رابط https.";
    return false;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia(CAMERA);
    watchTrack(stream);
  } catch {
    msg.textContent = "الكاميرا اتقفلت. اسمح للصفحة تستخدم الكاميرا من إعدادات المتصفح وجرب تاني.";
    return false;
  }
  const video = $("video");
  video.srcObject = stream;
  await video.play().catch(() => {});

  if (!detector) {
    msg.textContent = "بنحمّل أداة التعرّف على الوش… (أول مرة بس)";
    diag.face = "loading";
    showDiag(true);
    try {
      const { FaceDetector, FilesetResolver } = await import(MP_BUNDLE);
      const files = await FilesetResolver.forVisionTasks(MP_WASM);
      const make = (delegate) => FaceDetector.createFromOptions(files, {
        baseOptions: { modelAssetPath: MP_MODEL, delegate },
        runningMode: "VIDEO",
        minDetectionConfidence: 0.4,
      });
      // CPU: the GPU path can hang on iPhone, and this small model is fast enough on CPU
      detector = await withTimeout(make("CPU"), 30000);
      diag.face = "ready";
      showDiag(true);
      loadHands(files); // in the background: the prayer must never wait for them
      loadPose(files);
    } catch (e) {
      diag.err = String(e?.message || e);
      diag.face = "failed";
      showDiag(true);
      msg.textContent = "معرفتش أحمّل أداة التعرّف على الوش. اتأكد إن النت شغال وجرب تاني.";
      stopCamera();
      return false;
    }
  }
  loopOn = true;
  frame();
  return true;
}

function stopCamera() {
  loopOn = false;
  cam.gen++;
  if (stream) stream.getTracks().forEach((tr) => tr.stop());
  stream = null;
  const video = $("video");
  video.srcObject = null;
  document.querySelector(".cam-wrap").prepend(video); // back to the big preview for next time
}

// One look a frame. An error in it is written down and the next look still comes (v30: before,
// one error would have stopped the looking for the rest of the prayer).
function frame() {
  if (!loopOn) return;
  try { look(); } catch (e) { loopError(e); }
  setTimeout(frame, FRAME_MS); // a plain timer: animation frames can be held back by the browser
}
function loopError(e) {
  const m = String(e?.message || e).slice(0, 100);
  diag.err = m;
  if (!cam.errors.has(m) && cam.errors.size < 5) { cam.errors.add(m); rec.event(now(), `error: ${m}`); }
}

function look() {
  const video = $("video");
  if (!(video.readyState >= 2 && video.currentTime !== lastVideoTime)) { camWatch(Date.now(), video); return; }
  {
    lastVideoTime = video.currentTime;
    let w = null, yaw = 0, box = null, handsUp = false, pos = null;
    const t = Date.now();
    camSeen(t);
    try {
      const res = detector.detectForVideo(video, performance.now());
      diag.frames++;
      const d = pickFace(res.detections, video.videoWidth, video.videoHeight, t);
      if (d) diag.faces++;
      // (v38) in the record: more than one face seen during the prayer (at most once in 10 s)
      if (res.detections?.length > 1 && app.mode === "pray" && t - (diag.manyLog || 0) > 10000) { diag.manyLog = t; rec.event(t, `${res.detections.length} faces seen`); }
      if (d) {
        box = d.boundingBox;
        w = box.width / video.videoWidth;
        pos = {
          cx: (box.originX + box.width / 2) / video.videoWidth,
          cy: (box.originY + box.height / 2) / video.videoHeight,
          h: box.height / video.videoHeight,
        };
        if (d.keypoints?.length >= 3) yaw = faceYaw(d);
      }
      const runHands = handDetector && wantHands();
      const runPose = poseDetector && wantPose();
      // The hand tool and the body tool take turns when both are needed, and during the prayer:
      // about 7 looks a second each is enough there, and saves battery. When the body is the main
      // eye (standing prayer) it looks on every frame.
      const odd = (tick++ & 1) === 1;
      const turns = (runHands && runPose) || (app.mode === "pray" && !body.use);
      if (runHands) {
        if (!turns || !odd) {
          lastHandRes = handDetector.detectForVideo(video, performance.now());
          lastHandsUp = handsRaised(lastHandRes, box, video);
          lastHandCount = lastHandRes?.landmarks?.length || 0;
          noteHands(lastHandRes, box, video, lastHandsUp, t);
        }
        handsUp = lastHandsUp;
        if (handsUp) diag.handsUp++;
      } else { lastHandsUp = false; lastHandCount = 0; lastHandRes = null; }
      if (!runPose) { lastShoulders = null; lastBody = null; }
      else if (!turns || odd) {
        try {
          const pres = poseDetector.detectForVideo(video, performance.now());
          lastShoulders = shouldersOf(pres, video);
          lastBody = bodyOf(pres, (video.videoWidth || 640) / (video.videoHeight || 480));
        } catch (e) { lastShoulders = null; lastBody = null; diag.err = "body: " + String(e?.message || e); }
      }
    } catch (e) { diag.err = String(e?.message || e); }
    showDiag();
    if (app.mode === "calib" || app.mode === "takbeer" || app.mode === "check") drawOverlay(box, lastHandRes, video, handsUp, lastShoulders, body.use ? lastBody : null);
    if (app.mode === "check") checkStep(w, handsUp, lastHandCount, t, pos, lastShoulders, lastBody);
    onObservation(w, yaw, t, handsUp, pos, lastShoulders, lastBody);
    if (app.mode === "pray") renderMeter();
  }
}

// A new picture came: if the camera had stopped, it is back.
function camSeen(t) {
  if (cam.stalledAt) rec.event(t, `camera back after ${((t - cam.lastFrameAt) / 1000).toFixed(1)}s`);
  cam.lastFrameAt = t; cam.stalledAt = 0; cam.tries = 0;
}
// No new picture: during the prayer (and while waiting for its start), on the screen, after a moment
// play the video again; then ask for the camera afresh (a call or another app can take it).
function camWatch(t, video) {
  if (!cam.lastFrameAt || document.hidden || cam.restarting) return;
  if (app.mode !== "pray" && app.mode !== "takbeer") return;
  if (t - cam.lastFrameAt < CAM_STALL_MS) return;
  if (!cam.stalledAt) {
    cam.stalledAt = t;
    const tr = stream?.getVideoTracks?.()[0];
    rec.event(t, `camera stopped (${tr ? tr.readyState + (tr.muted ? ", muted" : "") : "no camera"}${video.paused ? ", paused" : ""})`);
    video.play().catch(() => {});
  } else if (t - cam.stalledAt >= CAM_RETRY_MS && cam.tries < CAM_TRIES) restartCamera();
}
async function restartCamera() {
  const gen = cam.gen;
  cam.restarting = true; cam.tries++;
  try {
    if (stream) stream.getTracks().forEach((tr) => tr.stop()); // (the phone gives the camera to one at a time)
    const s = await navigator.mediaDevices.getUserMedia(CAMERA);
    if (gen !== cam.gen || !loopOn) { s.getTracks().forEach((tr) => tr.stop()); return; } // (the prayer ended meanwhile)
    stream = s; watchTrack(s);
    const video = $("video");
    video.srcObject = s;
    await video.play().catch(() => {});
    rec.event(now(), "camera asked again");
  } catch (e) {
    if (gen === cam.gen) rec.event(now(), `camera not given: ${String(e?.name || e).slice(0, 40)}`);
  } finally {
    cam.restarting = false;
    if (gen === cam.gen && cam.stalledAt) cam.stalledAt = now();
  }
}
// The phone's own word on the camera, into the record.
function watchTrack(s) {
  const tr = s?.getVideoTracks?.()[0];
  if (!tr) return;
  for (const k of ["mute", "unmute", "ended"]) tr.addEventListener(k, () => { if (app.mode === "pray" && stream === s) rec.event(now(), `camera ${k}`); });
}

// A raise = BOTH hands up beside the face, as for a takbeer: one hand on each side of the face,
// out to the side (not folded in front of the chest), between a bit above the face and a bit
// below the chin. One hand (scratching), hands on the chest, the lap or the floor never count.
function handsRaised(res, faceBox, video) {
  const list = res?.landmarks;
  if (!faceBox || !list || list.length < 2) return false;
  const W = video.videoWidth, H = video.videoHeight;
  const fcx = (faceBox.originX + faceBox.width / 2) / W;
  const fw = faceBox.width / W, fh = faceBox.height / H;
  const top = faceBox.originY / H - 0.5 * fh;
  const low = (faceBox.originY + faceBox.height) / H + 0.6 * fh;
  let left = false, right = false;
  for (const pts of list) {
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
    const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    if (cy < top || cy > low) continue;              // not at the height of a takbeer
    const side = (cx - fcx) / fw;                     // in face widths from the middle of the face
    if (side <= -0.3 && side >= -2.5) left = true;
    else if (side >= 0.3 && side <= 2.5) right = true;
  }
  return left && right;
}

// For the record: each time two hands come up above the chest, how long and where they were at
// their highest, and whether it counted as a raise - to see why a takbeer was or was not seen.
// Places are from the middle of the face, in face widths (x) and face heights (y, + = lower);
// a raise needs both hands 0.3-2.5 widths out to the side and y between -1.0 and +1.1.
const handLog = { since: 0, last: 0, counted: false, best: null };
function handPair(res, faceBox, video) {
  const list = res?.landmarks;
  if (!faceBox || !list || list.length < 2) return null;
  const W = video.videoWidth || 640, H = video.videoHeight || 480;
  const fcx = (faceBox.originX + faceBox.width / 2) / W, fcy = (faceBox.originY + faceBox.height / 2) / H;
  const fw = faceBox.width / W, fh = faceBox.height / H;
  const at = list.slice(0, 2).map((pts) => ({
    x: (pts.reduce((a, p) => a + p.x, 0) / pts.length - fcx) / fw,
    y: (pts.reduce((a, p) => a + p.y, 0) / pts.length - fcy) / fh,
  })).sort((a, b) => a.x - b.x);
  const low = Math.max(at[0].y, at[1].y);
  if (low > 3) return null; // in the lap, not raised
  return { low, text: at.map((p) => `(${p.x.toFixed(1)},${p.y.toFixed(1)})`).join("") };
}
function noteHands(res, faceBox, video, counted, t) {
  if (app.mode !== "pray" || !rec.t0) return;
  const pair = handPair(res, faceBox, video);
  if (pair) {
    if (!handLog.since) Object.assign(handLog, { since: t, counted: false, best: null });
    handLog.last = t;
    handLog.counted ||= counted;
    if (!handLog.best || pair.low < handLog.best.low) handLog.best = pair;
  } else if (handLog.since && t - handLog.last > 400) flushHands(t);
}
function flushHands(t) {
  if (handLog.since) {
    rec.event(t, `hands up ${((handLog.last - handLog.since) / 1000).toFixed(1)}s ${handLog.best.text}${handLog.counted ? " = raise" : ""}`);
    handLog.since = 0;
  }
  if (armLog.since) {
    rec.event(t, `arms up ${((armLog.last - armLog.since) / 1000).toFixed(1)}s`);
    armLog.since = 0;
  }
}
// ...and each time the body tool sees both arms up beside the head (prayers watched by the face).
const armLog = { since: 0, last: 0 };
function noteArms(up, t) {
  if (up) { if (!armLog.since) armLog.since = t; armLog.last = t; }
  else if (armLog.since && t - armLog.last > 400) {
    rec.event(t, `arms up ${((armLog.last - armLog.since) / 1000).toFixed(1)}s`);
    armLog.since = 0;
  }
}

// (v38) More than one face in the picture: the one praying is the one followed a moment ago (the
// nearest to where it was), and he faces the phone. Before, the biggest face was taken: on 27 Nov a
// second face high in the picture, bigger and seen from the side, was followed instead of him for a
// whole prayer (it "stood up" at the start, nothing was counted right), and in the next prayer it came
// back now and then, cutting a sujood in two so it was missed.
const FACE_SIDE_YAW = 0.6;     // a face turned more than this (nose to the eye gap) is seen from the side
const FACE_SIDE_COST = 0.25;   // ...and loses to one this much nearer the place followed (share of the picture)
const FACE_TRACK_MS = 1500;    // the place followed counts this long after the face was last seen
function faceYaw(d) {
  const k = d?.keypoints;
  if (!k || k.length < 3) return 0;
  const eyeMid = (k[0].x + k[1].x) / 2, eyeGap = Math.abs(k[0].x - k[1].x) || 0.001;
  return (k[2].x - eyeMid) / eyeGap;
}
const FACE_JUMP = 0.25;        // a lone side face this far from the place followed is not him (a frame unseen)
function pickFace(list, W = 1, H = 1, t = 0) {
  if (!list || !list.length) return null;
  const track = det.raw && det.lastSeen && t - det.lastSeen <= FACE_TRACK_MS ? det.raw : null;
  if (list.length === 1) {
    const d = list[0], b = d.boundingBox;
    if (track && Math.abs(faceYaw(d)) > FACE_SIDE_YAW && Math.hypot((b.originX + b.width / 2) / W - track.cx, (b.originY + b.height / 2) / H - track.cy) > FACE_JUMP) return null;
    return d;
  }
  let best = null, bestCost = Infinity;
  for (const d of list) {
    const b = d.boundingBox, side = Math.abs(faceYaw(d)) > FACE_SIDE_YAW ? FACE_SIDE_COST : 0;
    const cx = (b.originX + b.width / 2) / W, cy = (b.originY + b.height / 2) / H;
    // followed: the nearest; nothing followed yet: the biggest that faces the phone
    const cost = track ? Math.hypot(cx - track.cx, cy - track.cy) + side : (side ? 1 : 0) - b.width / W;
    if (cost < bestCost) { best = d; bestCost = cost; }
  }
  return best;
}

// The shoulders from the body tool (points 11 and 12): both must be seen, inside the picture.
// sy = their middle height, sw = the distance between them, both as shares of the picture height.
function shouldersOf(res, video) {
  const lm = res?.landmarks?.[0];
  if (!lm) return null;
  const a = lm[11], b = lm[12];
  const ok = (p) => p && p.visibility > 0.5 && p.x > 0 && p.x < 1 && p.y > 0.01 && p.y < 0.99;
  if (!ok(a) || !ok(b)) return null;
  const W = video.videoWidth || 640, H = video.videoHeight || 480;
  return { sy: (a.y + b.y) / 2, sw: Math.hypot((a.x - b.x) * W, (a.y - b.y) * H) / H, pts: [a, b] };
}

// The whole body from the body tool (null when its shoulders are not seen). up = the direction of
// the back (3D, from the middle of the hips to the middle of the shoulders, length 1); raised =
// both wrists above the shoulders along the back; armsUp = both arms up beside the head as seen in
// the picture (for prayers watched by the face, where the hips are out of the picture); yaw = the
// nose between the ears (0 = facing the phone); head / hips / feet = in the picture. lm = the
// points in the picture, for drawing. aspect = picture width / height.
function bodyOf(res, aspect = 0.75) {
  const lm = res?.landmarks?.[0], wl = res?.worldLandmarks?.[0];
  if (!lm || !wl || lm.length < 29 || wl.length < 29) return null;
  const vis = (i) => lm[i].visibility ?? 0;
  if (vis(11) < 0.5 || vis(12) < 0.5) return null;
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
  const S = mid(wl[11], wl[12]), back = sub(S, mid(wl[23], wl[24]));
  const len = Math.hypot(back.x, back.y, back.z) || 1e-6;
  const up = { x: back.x / len, y: back.y / len, z: back.z / len };
  const above = (w) => { const d = sub(w, S); return d.x * up.x + d.y * up.y + d.z * up.z; }; // metres above the shoulders
  const raised = vis(15) > 0.3 && vis(16) > 0.3 && above(wl[15]) > -0.02 && above(wl[16]) > -0.02;
  const inPic = (i) => vis(i) > 0.5 && lm[i].x > 0 && lm[i].x < 1 && lm[i].y > 0 && lm[i].y < 1;
  // both wrists above the shoulder line, one on each side of the nose, not far out (in shoulder
  // widths, measured in the picture): the hands beside the head, as for a takbeer
  const shW = Math.abs(lm[11].x - lm[12].x) || 1e-3, shY = (lm[11].y + lm[12].y) / 2, nx = lm[0].x;
  const wristUp = (i) => inPic(i) && lm[i].y < shY - 0.15 * shW * aspect && Math.abs(lm[i].x - nx) <= 1.3 * shW;
  const armsUp = inPic(0) && wristUp(15) && wristUp(16) && (lm[15].x - nx) * (lm[16].x - nx) < 0
    && Math.min(Math.abs(lm[15].x - nx), Math.abs(lm[16].x - nx)) >= 0.2 * shW;
  // the head turn only when the nose and both ears are seen (not guessed from outside the picture)
  const gap = Math.abs(lm[7].x - lm[8].x);
  const yaw = inPic(0) && inPic(7) && inPic(8) && gap > 1e-3 ? (lm[0].x - (lm[7].x + lm[8].x) / 2) / gap : null;
  return { up, raised, armsUp, yaw, head: inPic(0), hips: inPic(23) && inPic(24), feet: inPic(27) || inPic(28), lm };
}

// The camera picture gets a box around the face, a line across the shoulders, and a dot on each
// joint of each hand seen. The hand dots turn green when both hands are up as for a takbeer.
// Standing prayer by the body: the body's lines instead (green when both arms are up).
function drawOverlay(box, handRes, video, bothUp, shoulders, b = null) {
  const c = $("overlay");
  const ctx = c.getContext("2d");
  c.width = video.videoWidth || 640;
  c.height = video.videoHeight || 480;
  ctx.clearRect(0, 0, c.width, c.height);
  const css = getComputedStyle(document.documentElement);
  const color = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  if (box) {
    ctx.strokeStyle = color("--lamp", "#d6b26b");
    ctx.lineWidth = 4;
    ctx.strokeRect(box.originX, box.originY, box.width, box.height);
  }
  const r = Math.max(4, c.width / 110);
  if (shoulders?.pts) {
    const [a, b] = shoulders.pts;
    ctx.strokeStyle = ctx.fillStyle = color("--lamp", "#d6b26b");
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(a.x * c.width, a.y * c.height);
    ctx.lineTo(b.x * c.width, b.y * c.height);
    ctx.stroke();
    for (const p of [a, b]) {
      ctx.beginPath();
      ctx.arc(p.x * c.width, p.y * c.height, r * 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.fillStyle = bothUp ? color("--ok", "#74c095") : color("--text", "#e6ede9");
  for (const pts of handRes?.landmarks || []) {
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(p.x * c.width, p.y * c.height, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (b?.lm) {
    // shoulders, hips, the two sides, arms and legs; the nose as a dot
    const L = b.lm, lines = [[11, 12], [23, 24], [11, 23], [12, 24], [11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28]];
    ctx.strokeStyle = ctx.fillStyle = b.raised ? color("--ok", "#74c095") : color("--lamp", "#d6b26b");
    ctx.lineWidth = 4;
    for (const [i, j] of lines) {
      if ((L[i].visibility ?? 0) < 0.3 || (L[j].visibility ?? 0) < 0.3) continue;
      ctx.beginPath();
      ctx.moveTo(L[i].x * c.width, L[i].y * c.height);
      ctx.lineTo(L[j].x * c.width, L[j].y * c.height);
      ctx.stroke();
    }
    if ((L[0].visibility ?? 0) >= 0.3) {
      ctx.beginPath();
      ctx.arc(L[0].x * c.width, L[0].y * c.height, r * 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// Placement check: says what the camera sees, so the phone can be moved until the face, the
// shoulders and both raised hands fit in the picture. Raising the hands here does not start a prayer.
const placeCheck = { goodUntil: 0, shAt: 0 };
function checkStep(w, bothUp, handCount, t, pos, shoulders, b = null) {
  const msg = $("calibMsg");
  decideBody(b, w, t);
  if (body.use) return bodyCheckStep(b, t);
  if (body.use == null && settings.posture === "stand" && diag.pose === "loading") { msg.textContent = "ثانية… أداة الجسم بتتحمّل"; return; }
  if (bothUp) placeCheck.goodUntil = t + 1500; // keep the good news on screen a moment
  if (shoulders) placeCheck.shAt = t;
  const bodyOn = diag.pose === "ready";
  const shOk = !bodyOn || t - placeCheck.shAt < 1000; // shoulders seen just now (not judged without the body tool)
  const good = t < placeCheck.goodUntil;
  const noShoulders = "مش شايف كتافك. ابعد الموبايل شوية أو وطّيه.";
  let text;
  if (good) text = !shOk ? `شايف إيديك ✓ بس ${noShoulders}` : bodyOn ? "شايف إيديك الاتنين وكتافك ✓ المكان ده مظبوط" : "شايف إيديك الاتنين ✓ المكان ده مظبوط";
  else if (w == null) text = "مش شايف وشك. حط الموبايل قدامك وبص له.";
  else if (w < 0.07) text = "وشك صغير أوي. قرّب الموبايل شوية.";
  else if (pos && pos.cy - pos.h / 2 < 0.05) text = "وشك على حافة الصورة من فوق. ارفع الموبايل أو ميّله لورا شوية.";
  else if (!shOk) text = noShoulders;
  else if (diag.hands === "loading") text = "شايف وشك ✓ ثانية، أداة الإيد بتتحمّل…";
  else if (diag.hands === "off") text = "شايف وشك ✓ بس أداة الإيد مش شغالة على الموبايل ده.";
  else if (handCount === 1) text = "شايف إيد واحدة بس. ابعد الموبايل شوية علشان الإيدين يبانوا.";
  else if (handCount >= 2) text = "شايف إيديك. ارفعهم جنب وشك زي التكبير.";
  else text = bodyOn ? "شايف وشك وكتافك ✓ ارفع إيديك الاتنين زي التكبير." : "شايف وشك ✓ ارفع إيديك الاتنين زي التكبير.";
  msg.textContent = text;
  msg.classList.toggle("good", good && shOk);
}
// Standing prayer: the body has to be in the picture from the head to the hips at least.
function bodyCheckStep(b, t) {
  const msg = $("calibMsg");
  if (b?.raised && b.head && b.hips) placeCheck.goodUntil = t + 1500;
  const good = t < placeCheck.goodUntil;
  let text;
  if (good) text = "شايفك وشايف إيديك مرفوعة ✓ المكان ده مظبوط";
  else if (!b) text = "مش شايفك. اقف قدام الموبايل بحيث يبان جسمك كله.";
  else if (!b.head) text = "راسك مش باينة. ميّل الموبايل لورا شوية أو ابعد عنه.";
  else if (!b.hips) text = "وسطك مش باين. ابعد عن الموبايل شوية.";
  else text = "شايفك ✓ ارفع إيديك الاتنين زي التكبير.";
  msg.textContent = text;
  msg.classList.toggle("good", good);
}

// ---------- screens ----------
function show(id) {
  for (const s of document.querySelectorAll(".screen")) s.hidden = s.id !== id;
  if (id === "home") { renderTimes(); try { renderSendToday(); } catch { /* not ready yet */ } } // (a prayer may have just been recorded)
  if (id !== "calib") { try { stopQibla(); } catch { /* not ready yet */ } } // (the compass only while waiting)
}

// The hint under the title: the way of praying's, else the phone place's (on the lap the automatic
// mode is sitting only, so its own hint).
const hintText = () => (isAuto() && settings.place === "lap" ? PLACES.lap.hint : POSTURES[settings.posture].hint || PLACES[settings.place].hint);

async function choosePrayer(key, qadaDay = null) {
  initAudio();
  startQibla(); // (inside the tap: the iPhone asks "Allow" for the compass only then)
  keepAwake();
  resetTracking();
  app.key = key;
  app.qadaDay = qadaDay;
  // automatic: nothing to learn first, straight to waiting for the takbeer (or for standing up)
  app.mode = isAuto() ? "takbeer" : "calib";
  $("calibTitle").textContent = qadaDay ? `قضا ${PRAYERS[key].name} بتاع ${dayName(qadaDay)}` : `صلاة ${PRAYERS[key].name}`;
  $("calibMsg").textContent = "بنشغّل الكاميرا…";
  $("calibHint").textContent = hintText();
  $("calibBar").style.width = "0%";
  $("calibBar").parentElement.hidden = isAuto();
  $("calibMsg").classList.remove("good");
  $("startNow").hidden = !isAuto();
  $("calibCancel").textContent = "إلغاء";
  show("calib");
  if (SIM) { $("calibMsg").textContent = "وضع التجربة: مفيش كاميرا"; return; }
  const ok = await startCamera();
  if (!ok) app.mode = "home";
}

async function startPlacementCheck() {
  keepAwake();
  resetTracking();
  app.mode = "check";
  placeCheck.goodUntil = 0; placeCheck.shAt = 0;
  $("calibTitle").textContent = "اختبار مكان الموبايل";
  $("calibMsg").textContent = "بنشغّل الكاميرا…";
  $("calibMsg").classList.remove("good");
  $("calibHint").textContent = hintText();
  $("calibBar").parentElement.hidden = true;
  $("startNow").hidden = true;
  $("calibCancel").textContent = "رجوع";
  show("calib");
  if (SIM) { $("calibMsg").textContent = "وضع التجربة: مفيش كاميرا"; return; }
  const ok = await startCamera();
  if (!ok) app.mode = "home";
}

// away = started by standing up ("first rak'ah standing"): the face is above the picture now.
// byButton = started with the button, not by a takbeer seen.
function startPrayer(t, away = false, byButton = false) {
  if (app.mode !== "calib" && app.mode !== "takbeer") return;
  $("startNow").hidden = true;
  const p = PRAYERS[app.key];
  app.mode = "pray";
  app.n = p.n;
  app.steps = buildSteps(p.n);
  app.ptr = 0;
  app.viewPtr = 0; // (the step on the screen, see renderLive)
  app.starts = [t];
  app.t0 = t;
  app.end = 0;
  app.drawnPtr = -1;
  app.match = null;
  app.alignedAt = t;
  app.cued = new Set();
  obs.bows = []; obs.raises = []; obs.sits = [];
  Object.assign(stand, { on: away, used: away, visit: null, ruku: null, still: null });
  det.pose = "far"; det.cand = null;
  sh.home = null; sh.flat = false; sh.good = false;
  if (isAuto()) {
    // the body about to take over (the whole body seen, no face) when the takbeer came: it does now
    // (its upright back is then learned from the first moments of the prayer)
    if (autoEye.cand === true && !body.use) { body.use = true; sal.yaws = []; body.calib = []; body.ref = null; }
    if (body.use == null) body.use = false; // nothing decided it: the face watches
    det.seat = null; // the sitting place is learned when sitting down is seen
    det.upSince = 0;
    // the face as it is at the takbeer is upright: bows are measured from it (nothing learned before).
    // Started with the button, the face was reaching for the phone: the upright face is learned once
    // it has rested a moment (see bowStep; 28 Oct: a reference taken at the press spoiled rak'ah 1).
    if (!away && !body.use && det.seen && det.ema) { det.valley = det.ema; det.lastSize = det.ema; det.home = { ...det.pos }; det.upY = det.pos.cy; det.score = 0; }
    if (byButton && !away && !body.use) { det.relearn = t; det.relearnStill = null; }
  }
  rec.start(t);
  rec.event(t, `start ${app.key} ${settings.posture}/${settings.place} sens ${settings.sens} hands ${diag.hands} body ${diag.pose}${body.use ? " (watched by the body)" : ""}`);
  // (v31) how long it waited for the takbeer, and when the hand and body tools became ready in that wait
  const w0 = app.waitFrom, sec = (ms) => `${(ms / 1000).toFixed(1)}s`;
  if (w0 && !SIM) rec.event(t, `waited ${sec(now() - w0)}${diag.handsAt > w0 ? `; hands ready after ${sec(diag.handsAt - w0)}` : ""}${diag.poseAt > w0 ? `; body ready after ${sec(diag.poseAt - w0)}` : ""}`);
  if (app.qadaDay) rec.event(t, `qada for ${app.qadaDay}`);
  if (away) rec.event(t, "stood up");
  $("pName").textContent = `${app.qadaDay ? "قضا" : "صلاة"} ${p.name}`;
  // keep the video on screen (small), so the phone does not pause a hidden camera
  const video = $("video");
  $("thumb").appendChild(video);
  video.play().catch(() => {});
  show("pray");
  const f = $("flash");
  f.hidden = false;
  setTimeout(() => { f.hidden = true; }, 1600);
  renderLive(true);
}

function finish(t, how) {
  if (app.mode !== "pray") return;
  app.mode = "done";
  app.end = t;
  stopCamera();
  try { wakeLock?.release(); } catch { /* ignore */ }
  const p = PRAYERS[app.key];
  realign(t, true); // one last look at the whole prayer
  const segs = app.steps.slice(0, app.ptr + 1).map((s, i) => ({
    g: s.g, label: s.label, start: app.starts[i], end: app.starts[i + 1] ?? t,
  }));
  flushHands(t);
  rec.sample(t, true); // (the frame that ended it: the salam's second turn, v24)
  rec.event(t, `end ${how} (facing ${sal.base.toFixed(2)})`);
  const entry = {
    id: app.t0, v: APP_VERSION, key: app.key, name: p.name, n: p.n, place: settings.place, posture: settings.posture,
    t0: app.t0, end: t, how, segs, ...(app.qadaDay ? { day: app.qadaDay } : {}),
    trace: { sens: settings.sens, events: rec.events.join("; "), match: matchText(), samples: rec.samples.join(" ") },
  };
  rec.reset();
  const hist = load(HIST_KEY, []);
  hist.unshift(entry);
  hist.forEach((r, i) => { if (i >= 10) delete r.trace; }); // keep the detailed record of the last 10 only
  save(HIST_KEY, hist.slice(0, 200));
  showReport(entry);
  sendToDropbox(entry);
}

// ---------- the records to Dropbox by themselves (v25, see dropbox.js) ----------
function sendToDropbox(entry) {
  if (!dbxConnected() || !entry?.trace) return;
  dbxQueue(recordFile(entry).name, traceText(entry));
  const line = $("rDbx");
  line.hidden = false; line.textContent = "بيتبعت للـ Dropbox…";
  flushDropbox().then((res) => {
    line.textContent = res.error === "revoked" ? "اتفصل من الـ Dropbox: وصّله تاني من الإعدادات."
      : res.left ? "هيتبعت للـ Dropbox لوحده لما النت يرجع." : "اتبعت للـ Dropbox ✓";
  });
}
async function flushDropbox() {
  const res = dbxWaiting() && dbxConnected() ? await dbxFlush() : { sent: 0, left: dbxWaiting(), error: "" };
  renderDbx();
  return res;
}
let dbxMsg = "";
async function renderDbx() {
  try {
    const on = dbxConnected(), waiting = dbxWaiting();
    $("dbxState").textContent = dbxMsg || (on
      ? `متوصل ✓ — كل تسجيل بيتبعت لوحده بعد الصلاة (Dropbox ← Apps).${waiting ? " فيه تسجيل مستني النت." : ""}`
      : "وصّل الـ Dropbox مرة واحدة، وكل تسجيل هيتبعت لوحده بعد الصلاة.");
    $("dbxConnect").hidden = on;
    $("dbxOff").hidden = !on;
    if (!on) $("dbxOpen").href = await dbxConnectUrl();
    renderTimes(); // (the privacy line says where the records go)
  } catch (e) { console.warn("dropbox:", e); }
}
$("dbxDone").addEventListener("click", async () => {
  const code = $("dbxCode").value;
  if (!code.trim()) { dbxMsg = "الصق الكود اللي ظهرلك في الـ Dropbox الأول."; return renderDbx(); }
  dbxMsg = "بيوصّل…"; renderDbx();
  const err = await dbxFinishConnect(code);
  dbxMsg = err; $("dbxCode").value = "";
  await renderDbx();
  if (!err) flushDropbox();
});
$("dbxOff").addEventListener("click", () => {
  const b = $("dbxOff");
  if (!b.classList.contains("sure")) { b.classList.add("sure"); b.textContent = "متأكد؟ دوس تاني"; return; }
  b.classList.remove("sure"); b.textContent = "افصل الـ Dropbox";
  dbxDisconnect(); dbxMsg = ""; renderDbx();
});
renderDbx();
// Back from Dropbox's "Allow" (v26), with the code in the address: this copy of the app began the
// sign-in, so it finishes it here; or (an iPhone home-screen app sent to Safari) the code is shown big,
// to copy into the home-screen app.
function dbxPanel(title, code, hint) {
  $("dbxPanelTitle").textContent = title;
  $("dbxPanelCode").textContent = code || "";
  $("dbxPanelCopy").hidden = !code;
  $("dbxPanelHint").textContent = hint || "";
  $("dbxPanel").hidden = false;
}
function dbxBack(back) {
  if (!back) return;
  try { history.replaceState(null, "", location.pathname); } catch { /* ignore */ } // (the code off the address)
  if (back.error) return dbxPanel("الـ Dropbox ما اتوصلش", "", /access_denied/.test(back.error) ? "ما وافقتش في صفحة الـ Dropbox. لو حابب، جرّب تاني من الإعدادات." : `الـ Dropbox قال: ${back.error}`);
  if (!back.hasSignIn) return dbxPanel("الكود اللي جه من الـ Dropbox", back.code, "انت فاتح البرنامج هنا في Safari. انسخ الكود، وارجع لبرنامج عداد الصلاة اللي على الشاشة الرئيسية للموبايل، وفي الإعدادات تحت «التسجيلات في الـ Dropbox» الصقه في خانة 2 ودوس «3) تمام».");
  dbxPanel("بيوصّل الـ Dropbox…", "", "");
  return dbxFinishConnect(back.code).then(async (err) => {
    if (err) dbxPanel("الـ Dropbox ما اتوصلش", "", err);
    else { dbxPanel("الـ Dropbox اتوصل ✓", "", "من دلوقتي كل تسجيل هيتبعت لوحده بعد الصلاة."); flushDropbox(); }
    dbxMsg = ""; await renderDbx();
  });
}
$("dbxPanelCopy").addEventListener("click", async () => {
  const b = $("dbxPanelCopy");
  try { await navigator.clipboard.writeText($("dbxPanelCode").textContent); b.textContent = "اتنسخ ✓ — ارجع للبرنامج والصقه"; }
  catch { const r = document.createRange(); r.selectNodeContents($("dbxPanelCode")); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); b.textContent = "معلّم — انسخه من القايمة"; }
});
$("dbxPanelClose").addEventListener("click", () => { $("dbxPanel").hidden = true; });
dbxBack(dbxReturn());
if (dbxWaiting()) flushDropbox(); // (what could not go last time)
window.addEventListener("online", () => { if (dbxWaiting()) flushDropbox(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && dbxWaiting()) flushDropbox(); });

// The record as plain text, to paste in a chat when a step was missed.
function traceText(r) {
  const head = `prayer-counter v${r.v ?? "?"} ${r.name} ${new Date(r.t0).toISOString()} posture=${r.posture} place=${r.place} sens=${r.trace.sens}`;
  const steps = r.segs.map((s, i) => `${i}:${s.label}=${((s.end - s.start) / 1000).toFixed(1)}s`).join(" | ");
  const match = r.trace.match ? `\nMATCH ${r.trace.match}` : "";
  const v = r.v ?? 0;
  const fields = ["t:size,score,y,turn,bowed", "t:size,score,y,turn,bowed,shoulders", "t:size,score,y,turn,bowed,shoulders,hands",
    "t:size,score,y,turn,bowed,shoulders,hands,body,arms", "t:size,score,y,turn,bowed,shoulders,hands,body,arms,face,standing",
    "t:size,score,y,turn,bowed,shoulders,hands,body,arms,face,standing,faceh",
    "t:size,score,y,turn,bowed,shoulders,hands,body,arms,face,standing,faceh,raised",
    "t:size,score,y,turn,bowed,shoulders,hands,body,arms,face,standing,faceh,raised,x"][v >= 28 ? 7 : v >= 24 ? 6 : v >= 15 ? 5 : v >= 13 ? 4 : Math.max(0, Math.min(3, v - 7))];
  return `${head}\nSTEPS ${steps}\nEVENTS ${r.trace.events}${match}\nSAMPLES ${fields} ${r.trace.samples}`;
}

// ---------- rendering ----------
function fmt(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return (h ? `${h}:` : "") + `${mm}:${String(x).padStart(2, "0")}`;
}

const isRakah = (g) => typeof g === "number" && g > 0;
function groupName(g) {
  if (isRakah(g)) return `الركعة ${ORD[g]}`;
  return g === "mid" ? "التشهد الأوسط" : "التشهد الأخير والسلام"; // old saved prayers used 0 for the end
}
// A step skipped by the camera (a few ms long) shows as a dash
const dur = (s, curIdx) => (s.i !== curIdx && s.end - s.start < 300 ? "—" : fmt(s.end - s.start));

// Short names for the six cells of a rak'ah row
const CELL = ["القراءة", "الركوع", "الرفع", "سجدة ١", "الجلسة", "سجدة ٢"];

// One row per rak'ah: six cells (only the ones reached so far) and the rak'ah total at the end.
// The two tashahhuds get their own big band, with space around it.
// segs: [{g,label,start,end}], curIdx: index of the live step or -1
function logHTML(segs, curIdx) {
  const groups = [];
  segs.forEach((s, i) => {
    const last = groups[groups.length - 1];
    if (!last || last.g !== s.g) groups.push({ g: s.g, items: [] });
    groups[groups.length - 1].items.push({ ...s, i });
  });
  return groups.map((gr, gi) => {
    const first = gr.items[0], lastItem = gr.items[gr.items.length - 1];
    const isCur = curIdx >= 0 && gi === groups.length - 1;
    if (!isRakah(gr.g)) {
      return `<li class="band${isCur ? " cur" : ""}"><span class="band-name">${groupName(gr.g)}</span><b class="num">${dur(first, curIdx)}</b></li>`;
    }
    const total = `<div class="cell sum"><span>الكل</span><b class="num">${fmt(lastItem.end - first.start)}</b></div>`;
    const cells = CELL.map((name, k) => {
      const s = gr.items[k];
      if (!s) return `<div class="cell empty"></div>`;
      const label = k === 0 && s.label.startsWith("التشهد") ? "تشهد وقراءة" : name; // old saved prayers
      return `<div class="cell${s.i === curIdx ? " now" : ""}"><span>${label}</span><b class="num">${dur(s, curIdx)}</b></div>`;
    }).join("");
    return `<li class="rk${isCur ? " cur" : ""}"><div class="rk-name">${groupName(gr.g)}</div><div class="rk-row">${cells}${total}</div></li>`;
  }).join("");
}

// The step the screen shows (see renderLive). v23-v27 showed each step only after it had lasted 1 s, and
// that made the app feel slow (7 Nov). v28: at once - unless the move into it is still doubtful (see
// moveDoubtful); then it shows as soon as it is sure, and a move undone before that never shows.
// Run on every frame and every redraw.
function updateView(t) {
  // (a bow cut short a moment ago may still go on - "undo: short rise": its step stays until that is known)
  const bow = obs.bows[obs.bows.length - 1];
  const mayGoOn = app.ptr < app.viewPtr && bow?.short && t - bow.e < MIN_RISE_MS;
  if (app.viewPtr == null || (!mayGoOn && (app.ptr < app.viewPtr || !moveDoubtful(t)))) app.viewPtr = app.ptr;
  return Math.min(app.viewPtr, app.steps.length - 1);
}
// Doubtful: a bow younger than MIN_BOW_MS that the shoulders have not shown (not seen, or not gone down,
// or not to be trusted in this prayer), which may still be a twitch; or a rise younger than MIN_RISE_MS
// while the shoulders that went down into the bow are still down, which may still be a flicker in the
// bow. With his phone as on 6-7 Nov the shoulders show the real bows and rises at once: hardly ever a wait.
function moveDoubtful(t) {
  const bow = obs.bows[obs.bows.length - 1];
  if (app.mode !== "pray" || body.use || !bow || bow.virtual) return false;
  const step = app.steps[app.ptr];
  if (step.pose === "near" && det.pose === "near" && bow.e == null)
    return t - bow.s < MIN_BOW_MS && (sh.flat || (bow.shPeak || 0) < TAKBEER_SH);
  if (step.pose === "far" && det.pose === "far" && bow.e != null && !bow.short)
    return t - bow.e < MIN_RISE_MS && (bow.shPeak || 0) >= 1 && sh.seen && sh.score > SH_FAR;
  return false;
}
function liveSegs(t, upTo = app.ptr) {
  return app.steps.slice(0, upTo + 1).map((s, i) => ({ g: s.g, label: s.label, start: app.starts[i], end: i === upTo ? t : app.starts[i + 1] ?? t }));
}

function renderLive(stepChanged) {
  if (app.mode !== "pray") return;
  const t = now();
  const p = PRAYERS[app.key];
  // The step shows at once; only a doubtful move waits until it is sure (moveDoubtful, NEAR_DOUBT_MS).
  const vp = updateView(t);
  const cur = app.steps[vp];
  $("total").textContent = fmt(t - app.t0);
  $("rakahNow").textContent = isRakah(cur.g) ? `الركعة ${ORD[cur.g]} من ${ar(p.n)} — ${cur.label}`
    : cur.mid ? "التشهد الأوسط — ارفع إيدك وكبّر لما تخلص" : "التشهد الأخير — سلّم لما تخلص";
  const log = $("log");
  log.innerHTML = logHTML(liveSegs(t, vp), vp);
  if (stepChanged || app.drawnPtr !== vp) {
    app.drawnPtr = vp;
    log.querySelector(".cur")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  renderChip(t);
  renderMeter();
}

function renderChip(t) {
  const chip = $("chip");
  let cls = "seen", text = "شايفك";
  const gone = body.use ? !body.seen && t - body.lastSeen > 1000 : !det.seen && t - det.lastSeen > 1000;
  // standing, above the picture: nothing to see until sitting down (automatic: also while the face is
  // back but not yet known to be sitting)
  if (stand.on || (isAuto() && stand.visit)) text = "واقف";
  else if (det.pose === "near") { cls = "near"; text = "قريب"; }
  else if (gone) { cls = "lost"; text = "مش شايفك"; }
  else if (isAuto() && !body.use) text = "قاعد"; // automatic: says what it thinks
  chip.className = `chip ${cls}`;
  chip.textContent = text;
}

function renderMeter() {
  // how far toward "closer" this upright position is (face or shoulders, or the back's bend); full while bowed
  const lean = body.use ? body.lean / BODY_NEAR : Math.max(det.score, sh.seen && sh.home ? sh.score : 0);
  const p = det.pose === "near" ? 1 : stand.on ? 0 : Math.max(0, Math.min(1, lean));
  $("nearBar").style.width = `${Math.round(p * 100)}%`;
}

function showReport(rec) {
  $("rDbx").hidden = true;
  $("rName").textContent = `صلاة ${rec.name}`;
  $("rWhen").textContent = new Date(rec.t0).toLocaleString("ar-EG", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
  $("rTotal").textContent = rec.marked ? "—" : fmt(rec.end - rec.t0);
  const rakahs = new Set(rec.segs.filter((s) => isRakah(s.g)).map((s) => s.g)).size;
  const how = rec.how === "salam" ? "انتهت بالسلام تلقائيًا" : "انتهت بزرار الإنهاء";
  $("rHow").textContent = rec.marked ? "اتسجلت إنك صلّيتها، من غير الكاميرا" : `${ar(rakahs)} من ${ar(rec.n)} ركعات — ${how}`;
  $("rLog").innerHTML = logHTML(rec.segs, -1) + todoHTML();
  app.shown = rec;
  renderDayRow(rec);
  $("rCopy").hidden = !rec.trace;
  $("rCopy").textContent = "ابعت التسجيل";
  $("rTrace").hidden = true;
  show("report");
  $("rLog").scrollTop = 0;
}

// (v37) the day this prayer counts for, on the report: a makeup prayer says so (moved by the rule:
// with the button that puts it back), and the picker sets its day by hand.
function renderDayRow(rec) {
  const box = $("rDay"), info = histDays().get(rec.id);
  if (!info) { box.hidden = true; return; }
  const name = PRAYERS[rec.key]?.name ?? rec.name;
  let html = "";
  if (info.day !== info.base) html += `<p class="day-note">${info.by === "auto" ? "اتحسبت " : ""}قضا ${name} بتاع ${dayName(info.day)}</p>`;
  if (info.by === "auto") html += `<button class="ghost day-undo" data-day="${info.base}">لأ، دي صلاة ${dayName(info.base)}</button>`;
  const B = keyDay(info.base), opts = [];
  for (let i = 0; i < QADA_BACK_DAYS; i++) opts.push(dayKey(shiftDay(B, -i)));
  if (!opts.includes(info.day)) opts.push(info.day);
  html += `<label class="day-pick"><span>${info.day === info.base ? "كانت قضا؟ اختار يومها:" : "اتحسبت ليوم:"}</span>`
    + `<select id="rDaySel">${opts.map((k) => `<option value="${k}"${k === info.day ? " selected" : ""}>${dayName(k)}</option>`).join("")}</select></label>`;
  box.innerHTML = html;
  box.hidden = false;
}
function changeShownDay(day) {
  const r = app.shown && setPrayerDay(app.shown.id, day);
  if (!r) return;
  app.shown = r;
  renderDayRow(r);
  $("rLog").innerHTML = logHTML(r.segs, -1) + todoHTML();
}
$("rDay").addEventListener("click", (e) => { const b = e.target.closest(".day-undo"); if (b) changeShownDay(b.dataset.day); });
$("rDay").addEventListener("change", (e) => { if (e.target.id === "rDaySel") changeShownDay(e.target.value); });

// Today's prayers not in the history yet, at the very bottom of the report (under its steps, so the
// screen stays as it is): one tap starts the next one. The day runs from 3 at night (a late Isha
// belongs to the day before).
const RAKAH_TEXT = { 2: "ركعتين", 3: "٣ ركعات", 4: "٤ ركعات" };
const prayerDay = (t) => new Date(t - DAY_FROM_H * 3600 * 1000).toDateString();

// ---------- makeup (qada) prayers (v37, see qada.js) ----------
// Each saved prayer counts for a day: the day it was prayed on; the day before when it was clearly
// prayed before its own adhan (qada.js; the note on the report says so, one tap puts it back); or the
// day set by hand (the day picker on the report, or a missed prayer started from the start screen).
// The rule uses the app's own adhan times, never the website's (they agree to the minute anyway).
const QADA_BACK_DAYS = 7; // a prayer can be set by hand to its own day or one of the 6 before
const timesCache = new Map();
function appTimesOf(D, w) {
  const k = `${D.y}-${D.m}-${D.d}|${w.lat}|${w.lon}`;
  if (!timesCache.has(k)) timesCache.set(k, prayerTimes(D.y, D.m, D.d, w.lat, w.lon));
  return timesCache.get(k);
}
let daysMemo = { raw: undefined, map: new Map() };
function histDays() {
  let raw = null;
  try { raw = `${localStorage.getItem(HIST_KEY)}|${localStorage.getItem(WHERE_KEY)}`; } catch { /* no storage */ }
  if (raw === null || raw !== daysMemo.raw) daysMemo = { raw, map: prayerDays(load(HIST_KEY, []), load(WHERE_KEY, null), appTimesOf) };
  return daysMemo.map;
}
// the prayers (keys) that count for this day
function doneOn(day) {
  const days = histDays();
  return new Set(load(HIST_KEY, []).filter((r) => days.get(r.id)?.day === day).map((r) => r.key));
}
// "النهارده", "إمبارح", "أول إمبارح", else "الخميس ٢٠ نوفمبر"
function dayName(k) {
  const back = daysBack(prayerDay(now()), k);
  if (back === 0) return "النهارده";
  if (back === 1) return "إمبارح";
  if (back === 2) return "أول إمبارح";
  const D = keyDay(k);
  return new Date(D.y, D.m - 1, D.d, 12).toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long" });
}
// sets by hand the day a saved prayer counts for
function setPrayerDay(id, day) {
  const hist = load(HIST_KEY, []);
  const r = hist.find((x) => x.id === id);
  if (!r) return null;
  r.day = day;
  save(HIST_KEY, hist);
  return r;
}
// "صلّيتها خلاص": a prayer prayed without the app, saved as done for that day (no camera, no steps)
function markPrayed(key, day) {
  const t = now(), p = PRAYERS[key];
  const hist = load(HIST_KEY, []);
  hist.unshift({ id: t, v: APP_VERSION, key, name: p.name, n: p.n, t0: t, end: t, how: "marked", segs: [], day, marked: true });
  save(HIST_KEY, hist.slice(0, 200));
}

function todoHTML() {
  const today = prayerDay(now());
  const done = doneOn(today);
  const left = Object.keys(PRAYERS).filter((k) => !done.has(k));
  if (!left.length) return `<li class="todo"><p class="todo-title">كل صلوات النهارده اتسجلت ✓</p></li>`;
  const buttons = left.map((k) => `<button class="prayer" data-key="${k}"><span>${PRAYERS[k].name}</span><small>${RAKAH_TEXT[PRAYERS[k].n]}</small></button>`).join("");
  return `<li class="todo"><p class="todo-title">صلوات النهارده اللي لسه ما اتسجلتش</p><div class="prayers">${buttons}</div></li>`;
}

// ---------- the adhan times on the start screen (v18) ----------
// Each prayer shows today's adhan time at the phone's place, and under it: the time left (still to
// come; the next one has a gold border), "✓ صلّيتها" (passed and recorded today, the day running from
// 3 at night as above) or how long ago it was (passed, not recorded: orange). Fajr too stays
// today's until 3 at night (v43). The place is asked once and kept ("حدّث مكاني" asks again). The times are worked out
// here (prayertimes.js, the Egyptian method), or taken from aladhan.com (the same method; a month at a
// time, kept; only the area, rounded to 0.1 degree - about 10 km - is sent), with no internet the app's.
const WHERE_KEY = "prayerCounter.where";        // {lat, lon, at}
const TIMES_SRC_KEY = "prayerCounter.timesSrc"; // "app" or "web"
const WEB_TIMES_KEY = "prayerCounter.webTimes"; // {area: "30,31.2", months: {"2026-11": {"1": {fajr: ms, ...}}}}
const WEB_RETRY_MS = 5 * 60000;                 // a month the website did not give is asked again after this
// "قريب من ...": the nearest of these within 45 km (the place itself is all the times need)
const CITIES = [
  ["القاهرة", 30.044, 31.236], ["الجيزة", 30.013, 31.209], ["شبرا الخيمة", 30.128, 31.242], ["حلوان", 29.85, 31.334],
  ["6 أكتوبر", 29.938, 30.914], ["القاهرة الجديدة", 30.03, 31.471], ["العبور", 30.228, 31.479], ["العاشر من رمضان", 30.297, 31.746],
  ["الإسكندرية", 31.2, 29.919], ["بورسعيد", 31.265, 32.302], ["السويس", 29.967, 32.55], ["الإسماعيلية", 30.596, 32.272],
  ["دمياط", 31.417, 31.814], ["المنصورة", 31.041, 31.378], ["طنطا", 30.786, 31.0], ["المحلة الكبرى", 30.97, 31.166],
  ["الزقازيق", 30.587, 31.502], ["بنها", 30.466, 31.185], ["شبين الكوم", 30.552, 31.009], ["كفر الشيخ", 31.111, 30.94],
  ["دمنهور", 31.034, 30.468], ["الفيوم", 29.308, 30.844], ["بني سويف", 29.074, 31.098], ["المنيا", 28.11, 30.75],
  ["أسيوط", 27.181, 31.183], ["سوهاج", 26.557, 31.695], ["قنا", 26.164, 32.727], ["الأقصر", 25.687, 32.639],
  ["أسوان", 24.089, 32.9], ["الغردقة", 27.257, 33.812], ["مرسى مطروح", 31.353, 27.237], ["العريش", 31.132, 33.803],
  ["الطور", 28.241, 33.622], ["شرم الشيخ", 27.916, 34.33], ["الخارجة", 25.44, 30.546],
];
settings.timesSrc = load(TIMES_SRC_KEY, "app") === "web" ? "web" : "app";
const timesMsg = { place: "", web: "" }; // what to say instead about the place / the website right now
const webAsked = new Map();              // month asked from the website -> when (this session)

const localDay = (t) => { const d = new Date(t); return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() }; };
// (v19: in English digits, as he asked: "فاضل 1 س 15 د"; v20: the clock in English too, "2:45 PM")
const clockText = (t) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
// "2 س 15 د": still to come rounded up (the last minute shows "1 د"), gone by rounded down
function durText(ms, up) {
  const mins = Math.max(0, up ? Math.ceil(ms / 60000) : Math.floor(ms / 60000));
  const h = Math.floor(mins / 60), m = mins % 60;
  return h ? (m ? `${h} س ${m} د` : `${h} س`) : `${m} د`;
}
function nearCity(w) {
  let best = null, bestKm = 45;
  for (const [name, lat, lon] of CITIES) {
    const km = Math.hypot((lat - w.lat) * 111, (lon - w.lon) * 111 * Math.cos((w.lat * Math.PI) / 180));
    if (km < bestKm) { best = name; bestKm = km; }
  }
  return best;
}
const areaOf = (w) => ({ lat: Math.round(w.lat * 10) / 10, lon: Math.round(w.lon * 10) / 10 });

// The times of one day (fajr, sunrise, dhuhr, asr, maghrib, isha: moments; from = "web" / "app"): the
// website's when chosen and already kept, else worked out here (and the website asked for its month).
function dayTimes(D, w) {
  if (settings.timesSrc === "web") {
    const a = areaOf(w), key = `${a.lat},${a.lon}`;
    const kept = load(WEB_TIMES_KEY, null);
    const got = kept?.area === key ? kept.months?.[`${D.y}-${D.m}`]?.[D.d] : null;
    if (got) return { ...got, from: "web" };
    askWebMonth(D.y, D.m, a, key);
  }
  return { ...prayerTimes(D.y, D.m, D.d, w.lat, w.lon), from: "app" };
}
function askWebMonth(y, m, a, key) {
  const id = `${key}|${y}-${m}`, last = webAsked.get(id);
  if (last && (last.pending || Date.now() - last.at < WEB_RETRY_MS)) return;
  webAsked.set(id, { at: Date.now(), pending: true });
  fetch(`https://api.aladhan.com/v1/calendar/${y}/${m}?latitude=${a.lat}&longitude=${a.lon}&method=5&iso8601=true`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((j) => {
      const days = {};
      for (const row of j?.data || []) {
        const [dd, mm] = String(row?.date?.gregorian?.date || "").split("-").map(Number);
        const at = (n) => Date.parse(String(row?.timings?.[n] || "").split(" ")[0]);
        const day = { fajr: at("Fajr"), sunrise: at("Sunrise"), dhuhr: at("Dhuhr"), asr: at("Asr"), maghrib: at("Maghrib"), isha: at("Isha") };
        if (mm === m && Object.values(day).every(Number.isFinite)) days[dd] = day;
      }
      if (Object.keys(days).length < 28) throw new Error("not a whole month");
      const kept = load(WEB_TIMES_KEY, null);
      const months = kept?.area === key ? kept.months || {} : {};
      months[`${y}-${m}`] = days;
      for (const old of Object.keys(months).sort((p, q) => { const [a1, b1] = p.split("-").map(Number), [a2, b2] = q.split("-").map(Number); return a2 * 12 + b2 - (a1 * 12 + b1); }).slice(3)) delete months[old];
      save(WEB_TIMES_KEY, { area: key, months });
      webAsked.set(id, { at: Date.now(), pending: false });
      timesMsg.web = "";
      renderTimes();
    })
    .catch(() => {
      webAsked.set(id, { at: Date.now(), pending: false });
      timesMsg.web = "النت مش شغال: المواعيد من البرنامج";
      renderTimes();
    });
}

// Each prayer now: { at, state: "soon" (left = ms to go) | "done" | "due" (since = ms ago) }; next = the
// soonest still to come; null with no place yet.
function timesState(t) {
  const w = load(WHERE_KEY, null);
  if (!w || !Number.isFinite(w.lat) || !Number.isFinite(w.lon)) return null;
  const D = localDay(t - DAY_FROM_H * 3600 * 1000);
  const T = dayTimes(D, w);
  const today = prayerDay(t);
  const done = doneOn(today);
  const rows = {};
  const from = T.from;
  for (const k of Object.keys(PRAYERS)) {
    // (v43, 18 Dec) every prayer, Fajr too, is today's until the day ends at 3 at night: after Isha
    // the Fajr button used to show tomorrow's Fajr, so a Fajr prayed today never kept its ✓ in the
    // evening, and a missed one did not show orange
    const at = T[k];
    if (!Number.isFinite(at)) { rows[k] = null; continue; }
    // prayed today: done, even before its adhan (7 Nov: an Isha prayed before its adhan kept showing
    // the time left)
    rows[k] = done.has(k) ? { at, state: "done", since: t - at }
      : t < at ? { at, state: "soon", left: at - t } : { at, state: "due", since: t - at };
  }
  const next = Object.keys(rows).filter((k) => rows[k]?.state === "soon").sort((p, q) => rows[p].at - rows[q].at)[0] || null;
  return { rows, next, from, w };
}

// (never lets a fault here stop the start screen from showing)
function renderTimes() {
  try { renderTimesNow(); } catch (e) { console.warn("adhan times:", e); }
  try { renderMissed(); } catch (e) { console.warn("missed prayers:", e); }
}

// ---------- the missed prayers of an earlier day, on the start screen (v37) ----------
// Yesterday's prayers not saved yet (the picker can show another of the days before): each can be
// started as that day's makeup prayer, or marked as prayed already (two taps, like "مسح"): the app
// only knows the prayers prayed with it. Drawn again only when it changed (the screen is redrawn
// every 20 s: an open picker or a "متأكد؟" must stay).
let missedBack = 1;
function renderMissed() {
  const box = $("missed");
  if (!load(HIST_KEY, []).length) { box.hidden = true; return; } // (a new phone: nothing missed yet)
  const today = keyDay(prayerDay(now()));
  const day = dayKey(shiftDay(today, -missedBack));
  const done = doneOn(day);
  const left = Object.keys(PRAYERS).filter((k) => !done.has(k));
  const opts = [];
  for (let i = 1; i < QADA_BACK_DAYS; i++) opts.push(`<option value="${i}"${i === missedBack ? " selected" : ""}>${dayName(dayKey(shiftDay(today, -i)))}</option>`);
  const rows = left.map((k) => `<li data-key="${k}"><span class="mname">${PRAYERS[k].name}</span><button class="ghost mstart">ابدأها قضا</button><button class="ghost mdone">صلّيتها خلاص</button></li>`).join("");
  const html = `<label class="missed-head"><span>صلوات فاتتك</span><select id="missedDay">${opts.join("")}</select></label>`
    + (left.length ? `<ul class="missed-list">${rows}</ul>` : `<p class="hint">كل صلوات اليوم ده اتسجلت ✓</p>`);
  box.dataset.day = day;
  box.hidden = false;
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html; }
}
$("missed").addEventListener("change", (e) => {
  if (e.target.id !== "missedDay") return;
  missedBack = Number(e.target.value) || 1;
  renderMissed();
});
$("missed").addEventListener("click", (e) => {
  const li = e.target.closest("li");
  if (!li) return;
  const key = li.dataset.key, day = $("missed").dataset.day;
  if (e.target.closest(".mstart")) { choosePrayer(key, day); return; }
  const b = e.target.closest(".mdone");
  if (!b) return;
  if (!b.classList.contains("sure")) { b.classList.add("sure"); b.textContent = "متأكد؟"; return; }
  markPrayed(key, day);
  renderTimes();
});
function renderTimesNow() {
  const st = timesState(now());
  for (const b of document.querySelectorAll("#prayerButtons .prayer")) {
    const k = b.dataset.key, r = st?.rows[k];
    b.classList.toggle("next", !!r && st.next === k);
    b.dataset.state = r?.state || "";
    const pt = b.querySelector(".pt");
    if (!pt) continue;
    pt.hidden = !r;
    if (!r) continue;
    pt.querySelector(".ptime").textContent = clockText(r.at);
    pt.querySelector(".pleft").textContent = r.state === "soon" ? `فاضل ${durText(r.left, true)}`
      : r.state === "done" ? "✓ صلّيتها" : r.since < 60000 ? "بيأذّن دلوقتي" : `أذّن من ${durText(r.since, false)}`;
  }
  const web = settings.timesSrc === "web";
  let note = "علشان تشوف مواعيد الأذان، البرنامج محتاج يعرف مكانك.";
  if (st) {
    const city = nearCity(st.w);
    note = `مواعيد الأذان حسب مكانك${city ? `: قريب من ${city}` : ""}`;
    if (web) note += st.from === "web" ? " · من aladhan.com" : ` · ${timesMsg.web || "من البرنامج لحد ما توصل من النت"}`;
  }
  $("timesNote").textContent = timesMsg.place || note;
  $("whereBtn").textContent = st ? "حدّث مكاني" : "حدّد مكاني";
  for (const b of document.querySelectorAll("#timesSrcButtons .place")) b.setAttribute("aria-pressed", String(b.dataset.src === settings.timesSrc));
  $("timesSrcHint").textContent = web
    ? "بيجيبها من aladhan.com بنفس الطريقة المصرية، شهر كل مرة. بيتبعت له مكانك التقريبي بس."
    : "بيحسبها البرنامج بطريقة الهيئة المصرية العامة للمساحة، من غير نت.";
  const dbx = dbxConnected() ? " تسجيل كل صلاة بيتبعت لـ Dropbox بتاعك انت بس." : "";
  $("privacyNote").textContent = web
    ? `الكاميرا بتشتغل على الموبايل بس. علشان مواعيد الأذان بيتبعت لـ aladhan.com مكانك التقريبي بس (حوالي 10 كم).${dbx}`
    : dbx ? `الكاميرا ومكانك بيفضلوا على الموبايل بس.${dbx}` : "الكاميرا ومكانك بيفضلوا على الموبايل بس. مفيش تسجيل ولا حاجة بتتبعت لأي مكان.";
}

// ---------- the qibla compass on the camera screen (v22) ----------
// While the app waits for the takbeer: a round compass under the picture. The ring (N E S W, ticks)
// turns with the phone, the Kaaba sits on it at the qibla, the gold mark at the top is the way the
// person faces (the back of a standing phone, the top of one lying flat). Within QIBLA_OK_DEG the
// dial turns green: "متجه للقبلة". The qibla comes from the place kept for the adhan times.
const QIBLA_OK_DEG = 10;
const QIBLA_NONE_MS = 3000; // no compass reading this long after starting = this phone gives none
const qibla = { on: false, heading: null, shown: null, upright: false, accuracy: null, msg: "", since: 0, where: null };
function buildQiblaRing() {
  const pt = (a, r) => [r * Math.sin((a * Math.PI) / 180), -r * Math.cos((a * Math.PI) / 180)].map((v) => v.toFixed(1));
  let html = "";
  for (let a = 0; a < 360; a += 15) {
    const big = a % 90 === 0, [x1, y1] = pt(a, big ? 76 : 84), [x2, y2] = pt(a, 94);
    html += `<line class="qtick${big ? " big" : ""}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"></line>`;
  }
  for (const [a, l] of [[0, "N"], [90, "E"], [180, "S"], [270, "W"]]) {
    const [x, y] = pt(a, 60);
    html += `<text class="qletter${a ? "" : " n"}" data-x="${x}" data-y="${y}" x="${x}" y="${y}">${l}</text>`;
  }
  html += `<g id="qKaaba"><rect class="kaaba-body" x="-12" y="-12" width="24" height="24" rx="2"></rect><rect class="kaaba-band" x="-12" y="-6" width="24" height="4"></rect></g>`;
  $("qRing").innerHTML = html;
}
function startQibla() {
  try {
    if (!$("qRing").firstChild) buildQiblaRing();
    $("qibla").hidden = false;
    Object.assign(qibla, { heading: null, shown: null, msg: "", since: now(), where: load(WHERE_KEY, null) });
    const listen = () => { if (!qibla.on) { window.addEventListener("deviceorientation", onOrient); qibla.on = true; } };
    const D = window.DeviceOrientationEvent;
    if (!D) qibla.msg = "الموبايل ده مش بيدّي البوصلة للبرنامج.";
    else if (!SIM && typeof D.requestPermission === "function") { // (the tests feed the compass by hand)
      D.requestPermission().then((s) => {
        if (s === "granted") listen();
        else qibla.msg = "الموبايل ما سمحش بالبوصلة: اقفل البرنامج وافتحه تاني واسمح بـ «الحركة والاتجاه».";
      }).catch(() => { qibla.msg = "ما قدرتش أشغّل البوصلة. جرّب تاني."; });
    } else listen();
    renderQibla();
  } catch (e) { console.warn("qibla:", e); }
}
function stopQibla() {
  if (qibla.on) window.removeEventListener("deviceorientation", onOrient);
  qibla.on = false;
  $("qibla").hidden = true;
}
function onOrient(e) {
  const w = qibla.where;
  const f = facing(e, w?.lat ?? 0, w?.lon ?? 0);
  if (!f) return;
  qibla.heading = f.heading; qibla.upright = f.upright; qibla.accuracy = f.accuracy;
  qibla.raw = `${Math.round(e.webkitCompassHeading ?? e.alpha ?? -1)}° β${Math.round(e.beta ?? 0)} γ${Math.round(e.gamma ?? 0)} ±${Math.round(e.webkitCompassAccuracy ?? -1)}`; // (for the info line)
}
function renderQibla() {
  const box = $("qibla");
  if (box.hidden) return;
  const w = qibla.where, text = $("qText");
  let on = false;
  if (!w) text.textContent = "علشان القبلة، حدّد مكانك من الشاشة الأولى («حدّد مكاني»).";
  else if (qibla.msg) text.textContent = qibla.msg;
  else if (qibla.heading == null) text.textContent = now() - qibla.since > QIBLA_NONE_MS ? "البوصلة مش شغالة على الموبايل ده." : "بيشغّل البوصلة…";
  else {
    // the ring follows the compass smoothly, always the short way round
    qibla.shown = qibla.shown == null ? qibla.heading : (qibla.shown + turnBy(qibla.heading, qibla.shown) * 0.3 + 360) % 360;
    const h = qibla.shown, q = qiblaBearing(w.lat, w.lon), d = turnBy(q, h);
    $("qRing").setAttribute("transform", `rotate(${(-h).toFixed(1)})`);
    for (const l of $("qRing").querySelectorAll("text")) l.setAttribute("transform", `rotate(${h.toFixed(1)} ${l.dataset.x} ${l.dataset.y})`); // (letters stay upright)
    const kx = 86 * Math.sin((q * Math.PI) / 180), ky = -86 * Math.cos((q * Math.PI) / 180);
    $("qKaaba").setAttribute("transform", `translate(${kx.toFixed(1)} ${ky.toFixed(1)}) rotate(${h.toFixed(1)})`);
    on = Math.abs(d) <= QIBLA_OK_DEG;
    text.textContent = on ? "✓ متجه للقبلة"
      : qibla.accuracy != null && (qibla.accuracy < 0 || qibla.accuracy > 25) ? "البوصلة مش متأكدة: حرّك الموبايل في الهوا على شكل 8"
      : `لف ناحية ${d > 0 ? "اليمين" : "الشمال"} لحد ما الكعبة تيجي تحت العلامة`;
  }
  box.classList.toggle("on", on);
}
setInterval(() => { if (!$("qibla").hidden) renderQibla(); }, 100);

// Asks the phone where it is (the iPhone asks "Allow" the first time) and keeps it.
function askPlace() {
  if (!navigator.geolocation) { timesMsg.place = "الموبايل ده مش بيدّي مكانه للبرنامج."; renderTimes(); return; }
  timesMsg.place = "بيدوّر على مكانك…";
  renderTimes();
  navigator.geolocation.getCurrentPosition((p) => {
    save(WHERE_KEY, { lat: p.coords.latitude, lon: p.coords.longitude, at: Date.now() });
    timesMsg.place = "";
    renderTimes();
  }, (e) => {
    timesMsg.place = e?.code === 1
      ? "الموبايل ما سمحش بالمكان: اسمح بيه من الإعدادات ← الخصوصية ← خدمات الموقع، وبعدين دوس «حدّد مكاني»."
      : "ما عرفتش أوصل لمكانك دلوقتي. جرّب تاني.";
    renderTimes();
  }, { enableHighAccuracy: false, timeout: 20000, maximumAge: 10 * 60000 });
}

// Averages over the last 30 days, one row per prayer: whole prayer and the average length
// of one reading, one ruku, one sujood, and each tashahhud.
const PARTS = [
  ["القراءة", "القراءة"], ["الركوع", "الركوع"], ["السجدة", "السجدة"],
  ["التشهد الأوسط", "تشهد أوسط"], ["التشهد الأخير", "تشهد أخير"],
];
function averagesHTML(hist) {
  const since = Date.now() - 30 * 24 * 3600 * 1000;
  const rows = Object.entries(PRAYERS).map(([key, p]) => {
    const recs = hist.filter((r) => r.key === key && r.t0 >= since && !r.marked);
    if (!recs.length) return "";
    const avg = (list) => (list.length ? fmt(list.reduce((a, b) => a + b, 0) / list.length) : "—");
    const cells = PARTS.map(([prefix, name]) => {
      const list = recs.flatMap((r) => r.segs.filter((x) => x.label.startsWith(prefix) && x.end - x.start >= 300).map((x) => x.end - x.start));
      return `<div class="cell"><span>${name}</span><b class="num">${avg(list)}</b></div>`;
    }).join("");
    const total = `<div class="cell sum"><span>الكل</span><b class="num">${avg(recs.map((r) => r.end - r.t0))}</b></div>`;
    return `<li class="rk"><div class="rk-name">${p.name} <small>(${ar(recs.length)} ${recs.length > 2 && recs.length < 11 ? "مرات" : "مرة"})</small></div><div class="rk-row avg">${cells}${total}</div></li>`;
  }).join("");
  return rows ? `<h3 class="avg-title">المتوسط في آخر ٣٠ يوم</h3><ol class="log avg-list">${rows}</ol>` : "";
}

function showHistory() {
  const hist = load(HIST_KEY, []);
  $("histAvg").innerHTML = averagesHTML(hist);
  const list = $("histList"), days = histDays();
  list.innerHTML = hist.map((r) => {
    const d = days.get(r.id), qada = d && d.day !== d.base ? `<small class="qada-tag">قضا ${dayName(d.day)}</small>` : "";
    return `
    <li data-id="${r.id}">
      <button class="open"><span>صلاة ${r.name}<small>${new Date(r.t0).toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</small>${qada}</span>${r.marked ? `<small class="hint">من غير كاميرا</small>` : `<span class="num">${fmt(r.end - r.t0)}</span>`}</button>
      <button class="qada">قضا</button>
      <button class="del">مسح</button>
    </li>`;
  }).join("");
  $("histEmpty").hidden = hist.length > 0;
  show("history");
}

$("histList").addEventListener("click", (e) => {
  const li = e.target.closest("li");
  if (!li) return;
  const id = Number(li.dataset.id);
  const hist = load(HIST_KEY, []);
  if (e.target.closest(".open") || e.target.closest(".qada")) {
    const rec = hist.find((r) => r.id === id);
    if (rec) showReport(rec);
    if (rec && e.target.closest(".qada")) { $("rDay").scrollIntoView({ block: "center" }); $("rDaySel")?.focus(); }
  } else if (e.target.closest(".del")) {
    const btn = e.target.closest(".del");
    if (!btn.classList.contains("sure")) { btn.classList.add("sure"); btn.textContent = "متأكد؟"; return; }
    save(HIST_KEY, hist.filter((r) => r.id !== id));
    showHistory();
  }
});

// ---------- wiring ----------
function showPlace() {
  for (const b of document.querySelectorAll("#placeButtons .place")) b.setAttribute("aria-pressed", String(b.dataset.place === settings.place));
  for (const b of document.querySelectorAll("#postureButtons .place")) b.setAttribute("aria-pressed", String(b.dataset.posture === settings.posture));
  $("placeRow").hidden = settings.posture !== "sit" && !isAuto(); // standing always uses the floor
  $("postureHint").textContent = isAuto() ? hintText() : POSTURES[settings.posture].hint || "";
  $("sens").value = String(settings.sens);
  sensText();
}
$("postureButtons").addEventListener("click", (e) => {
  const b = e.target.closest(".place");
  if (!b) return;
  settings.posture = b.dataset.posture;
  save(POSTURE_KEY, settings.posture);
  loadSens();
  showPlace();
});
$("placeButtons").addEventListener("click", (e) => {
  const b = e.target.closest(".place");
  if (!b) return;
  settings.place = b.dataset.place;
  save(PLACE_KEY, settings.place);
  loadSens();
  showPlace();
});
$("startNow").addEventListener("click", () => startPrayer(now(), false, true));
function showAlert() {
  for (const b of document.querySelectorAll(".alert-opt")) b.setAttribute("aria-pressed", String(b.dataset.alert === settings.alert));
}
$("alertButtons").addEventListener("click", (e) => {
  const b = e.target.closest(".alert-opt");
  if (!b) return;
  settings.alert = b.dataset.alert;
  save(ALERT_KEY, settings.alert);
  showAlert();
});
$("testSound").addEventListener("click", () => {
  initAudio();
  $("soundNote").hidden = true;
  if (settings.alert === "off") return;
  // (v40) the words right inside the tap: iPhone may drop words a timer starts
  if (settings.alert === "voice") cue(1, true);
  else setTimeout(() => cue(1, true), 150);
});
showAlert();
for (const id of ["chip", "thumb", "camWrap"]) $(id).addEventListener("click", () => setDiagVisible(!document.body.classList.contains("show-diag")));
setDiagVisible(Boolean(load(DIAG_KEY, false)));

function sensText() {
  const pct = Math.round((settings.sens - 1) * 100);
  $("sensText").textContent = `بيحسبها قرب لما وشك يكبر ${ar(pct)}٪ عن الحركة اللي قبلها.`;
}
$("appVer").textContent = `الإصدار ${ar(APP_VERSION)}`;
showPlace();
// the adhan times: where the phone is (asked the first time, not in the tests), where they come from;
// kept fresh while the start screen shows
$("whereBtn").addEventListener("click", askPlace);
$("timesSrcButtons").addEventListener("click", (e) => {
  const b = e.target.closest(".place");
  if (!b) return;
  settings.timesSrc = b.dataset.src;
  save(TIMES_SRC_KEY, settings.timesSrc);
  timesMsg.web = "";
  renderTimes();
});
if (!SIM && !load(WHERE_KEY, null)) askPlace();
renderTimes();
setInterval(() => { if (!$("home").hidden) renderTimes(); }, 20000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && !$("home").hidden) renderTimes(); });
$("sens").addEventListener("input", (e) => {
  settings.sens = Number(e.target.value);
  save(`${SENS_KEY}.${sensSlot()}`, settings.sens);
  sensText();
});

$("prayerButtons").addEventListener("click", (e) => {
  const b = e.target.closest(".prayer");
  if (b) choosePrayer(b.dataset.key);
});
$("calibCancel").addEventListener("click", () => { stopCamera(); app.mode = "home"; show("home"); });
$("btnNext").addEventListener("click", () => { if (app.mode === "pray") addMissedBow(now()); });
$("btnBack").addEventListener("click", () => { if (app.mode === "pray") removeLastBow(now()); });
// The record as a file for the phone's share menu: "Save to Files" -> Dropbox -> "Prayer Counter",
// where it is read without copying and pasting. Where files cannot be shared, it is copied instead.
function recordFile(r) {
  const d = new Date(r.t0), p2 = (x) => String(x).padStart(2, "0");
  const name = `prayer_${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}-${p2(d.getMinutes())}_${r.key}_v${r.v ?? "x"}.txt`;
  return new File([traceText(r)], name, { type: "text/plain" });
}
function copyRecord(r) {
  const text = traceText(r);
  const showBox = () => { const box = $("rTrace"); box.value = text; box.hidden = false; box.focus(); box.select(); };
  try {
    navigator.clipboard.writeText(text)
      .then(() => { $("rCopy").textContent = "اتنسخ — الصقه في الشات"; })
      .catch(showBox);
  } catch { showBox(); }
}
$("rCopy").addEventListener("click", async () => {
  const r = app.shown;
  if (!r?.trace) return;
  const file = recordFile(r);
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] }); // (a title too is saved as a second little file)
      $("rCopy").textContent = "اتبعت ✓";
      return;
    }
  } catch (e) { if (e?.name === "AbortError") return; } // the share menu was closed: nothing to do
  copyRecord(r);
});
// Every record of today at once (v27): he sends them all each night, in one go, with the share menu
// (Save to Files -> Dropbox), where the nightly check on the PC finds them. Today = since 3 at night.
function todaysRecords() {
  const today = prayerDay(now());
  return load(HIST_KEY, []).filter((r) => r.trace && prayerDay(r.t0) === today).reverse(); // (oldest first)
}
function renderSendToday() {
  const n = todaysRecords().length, b = $("sendToday");
  b.hidden = n === 0;
  if (b.dataset.n !== String(n)) { b.dataset.n = String(n); b.textContent = `ابعت تسجيلات النهارده (${n})`; } // (a new prayer: the button is fresh again)
}
$("sendToday").addEventListener("click", async () => {
  const recs = todaysRecords(), b = $("sendToday");
  if (!recs.length) return;
  const files = recs.map(recordFile);
  try {
    if (navigator.canShare?.({ files })) {
      await navigator.share({ files });
      b.textContent = `اتبعتوا ✓ (${files.length})`;
      return;
    }
  } catch (e) { if (e?.name === "AbortError") return; } // (the share menu was closed)
  // no file sharing here: all of them copied as text, one after the other
  try { await navigator.clipboard.writeText(recs.map(traceText).join("\n\n----------\n\n")); b.textContent = "اتنسخوا — الصقهم في الشات"; }
  catch { b.textContent = "الموبايل ده ما بيبعتش ملفات"; }
});
renderSendToday(); // (here: after the prayer day and the history are known)
// the prayers left today, under the report: start one
$("rLog").addEventListener("click", (e) => {
  const b = e.target.closest(".prayer");
  if (b) choosePrayer(b.dataset.key);
});
$("btnStop").addEventListener("click", () => finish(now(), "button"));
$("openHistory").addEventListener("click", showHistory);
$("checkPlace").addEventListener("click", startPlacementCheck);
$("rHistory").addEventListener("click", showHistory);
$("rHome").addEventListener("click", () => { app.mode = "home"; show("home"); });
$("hHome").addEventListener("click", () => { app.mode = "home"; show("home"); });

setInterval(() => renderLive(false), 250);

// Test hook (only with ?sim): feed face values by hand to check the counting logic.
if (SIM) {
  window.__pc = {
    feed(w, yaw = 0, t, handsUp = false, pos = null, shoulders = null, b = null) { simNow = t ?? simNow + 100; onObservation(w, yaw, simNow, handsUp, pos, shoulders, b); },
    body: () => body,
    bodyOf: (res) => bodyOf(res),
    checkBody: (b, t) => { bodyCheckStep(b, t); return $("calibMsg").textContent; },
    state: () => ({ mode: app.mode, ptr: app.ptr, step: app.steps[app.ptr]?.label, group: app.steps[app.ptr]?.g, pose: det.pose, valley: det.valley, peak: det.peak, view: app.steps[app.viewPtr ?? app.ptr]?.label, viewGroup: app.steps[app.viewPtr ?? app.ptr]?.g, viewPtr: app.viewPtr ?? app.ptr }),
    history: () => load(HIST_KEY, []),
    clock: () => now(), // (the sim's clock)
    setClock: (t) => { simNow = t; },
    pickFace: (list, W, H, t) => pickFace(list, W, H, t ?? simNow), // (v38)
    days: () => Object.fromEntries(histDays()), // (v37) id -> { day, base, by }
    // (v30) the camera watch: a real camera (a fake one in the tests) without the looking loop
    camera: {
      cam: () => cam, watch: (t) => camWatch(t, $("video")), seen: (t) => camSeen(t), stream: () => stream,
      start: async () => { stream = await navigator.mediaDevices.getUserMedia(CAMERA); watchTrack(stream); $("video").srcObject = stream; loopOn = true; cam.gen++; },
      stop: () => stopCamera(), events: () => rec.events.slice(),
    },
    handsRaised: (res, box, video) => handsRaised(res, box, video),
    check: (w, bothUp, handCount, t, pos, shoulders) => { checkStep(w, bothUp, handCount, t, pos, shoulders); return $("calibMsg").textContent; },
    obs: () => obs,
    det: () => det,
    stand: () => stand,
    sh: () => sh,
    shouldersOf: (res, video) => shouldersOf(res, video),
    noteHands: (res, box, video, counted, t) => noteHands(res, box, video, counted, t),
    sal: () => sal,
    auto: () => ({ eye: body.use, seat: det.seat, ref: body.ref }),
    diag: () => diag,
    match: () => app.match,
    times: (t) => timesState(t ?? now()),
    renderTimes: () => renderTimes(),
    dbxBack: (back) => dbxBack(back),
    qibla: (e) => { if (e) onOrient(e); renderQibla(); return { ...qibla, on: $("qibla").classList.contains("on"), text: $("qText").textContent, ring: $("qRing").getAttribute("transform"), kaaba: $("qKaaba")?.getAttribute("transform") }; },
    prayerTimes: (...a) => prayerTimes(...a),
    draw: (box, handRes, video, bothUp, shoulders) => drawOverlay(box, handRes, video, bothUp, shoulders),
  };
}
