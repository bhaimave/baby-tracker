const DB_NAME = "baby-tracker-db";
const LEGACY_DB_NAME = "feeding-tracker-db"; // the original breastfeeding tracker (same site only)
const STORE = "state";
const STATE_KEY = "main";
const LOCALE = "en-NZ";
const MODULES = ["breast", "bottle", "nappy", "sleep", "meds"];
const BOTTLE_PRESETS = [30, 60, 90, 120, 150, 180];
// Common things parents log for babies in NZ. This is only a logging list - it is not dose advice.
// Anything else can be added with "Other" and is remembered in the dropdown.
const MEDS = [
  { value: "Pamol", label: "Pamol (paracetamol)" },
  { value: "Rhuger", label: "Rhuger" },
  { value: "Panadol", label: "Panadol (paracetamol)" },
  { value: "Ibuprofen", label: "Ibuprofen (e.g. Nurofen)" },
  { value: "Infacol", label: "Infacol (wind / colic)" },
  { value: "Gaviscon Infant", label: "Gaviscon Infant" },
  { value: "Vitamin D drops", label: "Vitamin D drops" },
  { value: "Probiotic drops", label: "Probiotic drops" },
  { value: "Saline nose drops", label: "Saline nose drops" },
  { value: "Hydralyte", label: "Hydralyte (oral rehydration)" }
];
const NAPPY = {
  pee: { label: "Pee", emoji: "💧" },
  poo: { label: "Poo", emoji: "💩" },
  mixed: { label: "Mixed", emoji: "💧💩" }
};
const ENTRY_TITLES = { bottle: "Edit bottle feed", nappy: "Edit nappy", sleep: "Edit sleep", meds: "Edit administered" };

let db, state, showAll = false, historyFilter = "all", tickCount = 0, entryCtx = null;

/* ---------- Small helpers ---------- */
const $ = id => document.getElementById(id);
const now = () => Date.now();
const pad = n => String(n).padStart(2, "0");
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const sideName = s => s === "left" ? "Left" : "Right";
const fmtTime = ms => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const fmtClock = ms => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtDate = ms => new Date(ms).toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const fmtDMY = ms => { const d = new Date(ms); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; };
const fmtDM = ms => { const d = new Date(ms); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`; };
const fmtDuration = ms => {
  const mins = Math.max(0, Math.round(ms / 60000));
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
};
// Live timers show mm:ss (total minutes and seconds), switching to hh:mm:ss once past an hour.
const fmtClockDuration = ms => {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total >= 3600) return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total % 3600 / 60))}:${pad(total % 60)}`;
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
};
// hh:mm durations (sleep, awake, time since)
const fmtHM = ms => { const m = Math.max(0, Math.round(ms / 60000)); return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
const fmtAgo = ms => { const m = Math.max(0, Math.floor(ms / 60000)); return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
const fmtHMS = ms => {
  const t = Math.max(0, Math.floor(ms / 1000));
  return `${pad(Math.floor(t / 3600))}:${pad(Math.floor(t % 3600 / 60))}:${pad(t % 60)}`;
};
const elapsed = (a, b) => Math.max(0, b - a);
const dayStart = (t = now()) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const dayStartOffset = back => { const d = new Date(); d.setDate(d.getDate() - back); d.setHours(0, 0, 0, 0); return d.getTime(); };
const lastLabel = ms => `${dayStart(ms) === dayStart() ? "" : fmtDM(ms) + " "}${fmtClock(ms)} · ${fmtAgo(now() - ms)} ago`;
const latest = (list, key = "at") => list.reduce((best, x) => (!best || x[key] > best[key]) ? x : best, null);

/* ---------- Storage ---------- */
function defaultPrefs() {
  return {
    theme: "green", mode: "dark", showTimer: true, lastMl: null, customMeds: [],
    modules: { breast: true, bottle: true, nappy: true, sleep: true, meds: true }
  };
}
function normalise(s) {
  s = s || {};
  const old = s.prefs || {};
  const prefs = Object.assign(defaultPrefs(), old);
  prefs.modules = Object.assign(defaultPrefs().modules, old.modules || {});
  // Drop any saved custom names that are now built into the list (e.g. Rhuger), ignoring upper/lower case.
  const builtIn = MEDS.map(m => m.value.toLowerCase());
  prefs.customMeds = (Array.isArray(old.customMeds) ? old.customMeds : []).filter(n => !builtIn.includes(String(n).toLowerCase()));
  // The original app used a dark green and three light colours; keep those looking the same.
  if (!old.mode) prefs.mode = (old.theme || "green") === "green" ? "dark" : "light";
  return {
    feeds: Array.isArray(s.feeds) ? s.feeds : [],
    active: s.active || null,
    bottles: Array.isArray(s.bottles) ? s.bottles : [],
    nappies: Array.isArray(s.nappies) ? s.nappies : [],
    sleeps: Array.isArray(s.sleeps) ? s.sleeps : [],
    sleepActive: s.sleepActive || null,
    meds: Array.isArray(s.meds) ? s.meds : [],
    prefs
  };
}
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
  });
}
function idbGet(database) {
  return new Promise((resolve, reject) => {
    const req = database.transaction(STORE, "readonly").objectStore(STORE).get(STATE_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}
// If the original Feeding tracker was used on this same site, copy its data across (the original is left untouched).
async function readLegacy() {
  try {
    if (!indexedDB.databases) return null;
    const list = await indexedDB.databases();
    if (!list.some(d => d.name === LEGACY_DB_NAME)) return null;
    const old = await new Promise((resolve, reject) => {
      const r = indexedDB.open(LEGACY_DB_NAME);
      r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    });
    if (!old.objectStoreNames.contains(STORE)) { old.close(); return null; }
    const val = await idbGet(old);
    old.close();
    return val;
  } catch (e) { return null; }
}
async function readState() {
  const saved = await idbGet(db);
  if (saved) return { s: normalise(saved), migrated: false };
  const legacy = await readLegacy();
  if (legacy && ((legacy.feeds && legacy.feeds.length) || legacy.active)) return { s: normalise(legacy), migrated: true };
  return { s: normalise(null), migrated: false };
}
function saveState() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(state, STATE_KEY);
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
  });
}
const prefs = () => state.prefs;
const modOn = m => !!state.prefs.modules[m];

/* ---------- Breast feeding (unchanged behaviour) ---------- */
function activeSegment() { return state.active?.segments.find(x => x.end === null) || null; }
function activeElapsed(feed, at = now()) {
  return (feed?.segments || []).reduce((sum, s) => sum + segmentDuration(s, at), 0);
}
function recommendation() {
  const completed = state.feeds.filter(f => f.completed && f.segments?.length).sort((a, b) => b.end - a.end);
  if (!completed.length) return { side: "left", reason: "Default starting side — change it any time" };
  const last = completed[0];
  const used = [...last.segments].sort((a, b) => a.start - b.start);
  const unique = new Set(used.map(s => s.side));
  const lastSide = used[used.length - 1].side;
  if (unique.size > 1) return { side: lastSide, reason: "Both sides used last time — start on the side you finished on" };
  return { side: lastSide === "left" ? "right" : "left", reason: "One side used last time — start on the opposite side" };
}
function startOrSwitch(side) {
  const t = now();
  if (!state.active) {
    state.active = { id: uid(), start: t, end: null, currentSide: side, paused: false, segments: [{ side, start: t, end: null }] };
  } else {
    const current = activeSegment();
    if (current?.side === side) return;
    if (current) current.end = t;
    state.active.segments.push({ side, start: t, end: null });
    state.active.currentSide = side;
    state.active.paused = false;
  }
  saveState().then(render);
}
async function togglePause() {
  if (!state.active) return;
  const t = now();
  if (state.active.paused) {
    const side = state.active.currentSide || state.active.segments.at(-1)?.side || "left";
    state.active.segments.push({ side, start: t, end: null });
    state.active.paused = false;
  } else {
    const current = activeSegment();
    if (current) current.end = t;
    state.active.currentSide = current?.side || state.active.currentSide || "left";
    state.active.paused = true;
  }
  await saveState(); render();
}
async function completeFeed() {
  if (!state.active) return;
  const t = now(), seg = activeSegment();
  if (seg) seg.end = t;
  const feed = { ...state.active, end: t, completed: true };
  state.feeds.push(feed); state.active = null;
  await saveState(); toast("Feeding saved"); render();
}
async function discardActive() {
  if (!state.active) return;
  if (!confirm("Discard this unfinished feeding? It won't be added to history.")) return;
  state.active = null; await saveState(); render(); toast("Unfinished feed discarded");
}
function segmentDuration(seg, at = now()) { return elapsed(seg.start, seg.end ?? at); }
function feedDuration(feed) { return (feed.segments || []).reduce((sum, s) => sum + segmentDuration(s, feed.end || now()), 0); }
function feedSummary(feed) {
  const segs = [...(feed.segments || [])].sort((a, b) => a.start - b.start);
  const sides = [...new Set(segs.map(s => s.side))].map(sideName).join(" + ");
  return `${sides} · ${fmtDuration(feedDuration(feed))}`;
}

/* ---------- Bottle, nappy, sleep, administered ---------- */
async function logBottle() {
  const ml = Math.round(Number($("bottle-ml").value));
  if (!Number.isFinite(ml) || ml <= 0 || ml > 1000) { toast("Enter a volume in mL"); return; }
  state.bottles.push({ id: uid(), at: now(), ml });
  prefs().lastMl = ml;
  await saveState(); render(); toast(`Bottle feed logged · ${ml} mL`);
}
async function logNappy(kind) {
  state.nappies.push({ id: uid(), at: now(), kind });
  await saveState(); render(); toast(`Nappy logged · ${NAPPY[kind].label}`);
}
async function toggleSleep() {
  const t = now();
  if (state.sleepActive) {
    state.sleeps.push({ id: state.sleepActive.id || uid(), start: state.sleepActive.start, end: t });
    const dur = t - state.sleepActive.start;
    state.sleepActive = null;
    await saveState(); render(); toast(`Sleep saved · ${fmtHM(dur)}`);
  } else {
    state.sleepActive = { id: uid(), start: t };
    await saveState(); render(); toast("Sleep started");
  }
}
async function discardSleep() {
  if (!state.sleepActive) return;
  if (!confirm("Discard this sleep? It won't be added to history.")) return;
  state.sleepActive = null; await saveState(); render(); toast("Sleep discarded");
}
function medOptions() { return [...MEDS, ...prefs().customMeds.map(n => ({ value: n, label: n }))]; }
function buildMedSelect() {
  const sel = $("med-select"), cur = sel.value;
  sel.innerHTML = "";
  const add = (v, l) => { const o = document.createElement("option"); o.value = v; o.textContent = l; sel.append(o); };
  add("", "Choose…");
  medOptions().forEach(m => add(m.value, m.label));
  add("__other", "Other (type a name)…");
  sel.value = [...sel.options].some(o => o.value === cur) ? cur : "";
  $("med-custom").classList.toggle("hidden", sel.value !== "__other");
}
async function logMed() {
  const sel = $("med-select").value;
  let name = sel;
  if (!sel) { toast("Choose what was given"); return; }
  if (sel === "__other") {
    name = $("med-custom").value.trim().replace(/\s+/g, " ");
    if (!name) { toast("Type the name first"); return; }
    const known = medOptions().find(m => m.value.toLowerCase() === name.toLowerCase());
    if (known) name = known.value;
    else prefs().customMeds.push(name);
  }
  state.meds.push({ id: uid(), at: now(), name });
  await saveState();
  buildMedSelect();
  if (sel === "__other") { $("med-select").value = name; $("med-custom").value = ""; $("med-custom").classList.add("hidden"); }
  render(); toast(`Logged · ${name}`);
}
async function removeCustomMed(name) {
  prefs().customMeds = prefs().customMeds.filter(n => n !== name);
  await saveState(); buildMedSelect(); render();
}

/* ---------- Rendering ---------- */
function render() {
  const p = prefs();
  document.body.dataset.theme = p.theme || "green";
  document.body.dataset.mode = p.mode || "dark";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(document.body).getPropertyValue("--bg").trim() || "#101713";
  document.querySelectorAll("[data-module]").forEach(el => el.classList.toggle("hidden", !modOn(el.dataset.module)));
  document.querySelectorAll("[data-any]").forEach(el => el.classList.toggle("hidden", !el.dataset.any.split(" ").some(modOn)));
  document.querySelectorAll(".switch").forEach(el => { el.checked = modOn(el.dataset.mod); });
  $("show-timer-setting").checked = !!p.showTimer;
  $("theme-setting").value = p.theme || "green";
  $("mode-setting").value = p.mode || "dark";
  const rec = recommendation();
  $("recommended-side").textContent = rec.side.toUpperCase();
  $("recommend-reason").textContent = rec.reason;
  renderSession(); renderSleep(); renderInputs(); renderStats(); renderHistory(); renderCustomMeds();
}
function renderSession() {
  const active = state.active, current = activeSegment(), p = prefs();
  $("app-status").textContent = active ? (active.paused ? "Paused" : "Feeding active") : state.sleepActive ? "Asleep" : "Ready";
  $("live-dot").classList.toggle("active", !!active && !active.paused);
  $("session-timer").classList.toggle("hidden", !p.showTimer);
  $("session-timer").textContent = active ? fmtClockDuration(activeElapsed(active)) : "00:00";
  const displayedSide = current?.side || active?.currentSide;
  $("session-caption").textContent = active ? `Started ${fmtTime(active.start)} · ${active.paused ? "Paused on " + sideName(displayedSide) : sideName(displayedSide) + " active"}` : "No feeding in progress";
  for (const side of ["left", "right"]) {
    const isActive = current?.side === side;
    const used = active?.segments.filter(s => s.side === side) || [];
    const total = used.reduce((n, s) => n + segmentDuration(s), 0);
    const btn = $(side + "-button");
    btn.classList.toggle("active", !!isActive);
    btn.setAttribute("aria-pressed", String(!!isActive));
    $(side + "-state").textContent = isActive ? "Currently feeding" : used.length ? "Used in this session" : "Tap to start";
    $(side + "-time").textContent = used.length ? fmtClockDuration(total) : "";
  }
  $("complete-button").disabled = !active;
  $("pause-button").disabled = !active;
  $("pause-button").textContent = active?.paused ? "Resume feeding" : "Pause feeding";
  $("pause-button").classList.toggle("hidden", !active);
  $("discard-button").classList.toggle("hidden", !active);
  $("switch-hint").textContent = active?.paused ? "Paused. Tap either breast to resume on that side, or use Resume feeding to continue the current side." : active ? "Tap the other breast to switch. The current side will be timed automatically." : "Tap the recommended side, or choose either breast to start.";
}
function renderSleep() {
  const a = state.sleepActive;
  $("sleep-dot").classList.toggle("active", !!a);
  $("sleep-timer").classList.toggle("hidden", !prefs().showTimer);
  $("sleep-timer").textContent = fmtHMS(a ? now() - a.start : 0);
  const last = latest(state.sleeps, "end");
  $("sleep-caption").textContent = a ? `Asleep since ${fmtClock(a.start)}` : last ? `Last sleep ${fmtClock(last.start)} – ${fmtClock(last.end)} · ${fmtHM(last.end - last.start)}` : "Not sleeping";
  const btn = $("sleep-toggle");
  btn.textContent = a ? "Wake up (stop sleep)" : "Start sleep";
  btn.classList.toggle("running", !!a);
  $("sleep-discard").classList.toggle("hidden", !a);
  renderSinceSleep();
}
function renderSinceSleep() {
  const last = latest(state.sleeps, "end");
  $("awake-since").textContent = state.sleepActive ? "Asleep now" : last ? fmtClockDuration(now() - last.end) : "--:--";
}
function renderInputs() {
  const ml = Number($("bottle-ml").value);
  document.querySelectorAll("#bottle-chips .chip").forEach(c => c.classList.toggle("on", Number(c.dataset.ml) === ml));
  if (!$("bottle-ml").value && prefs().lastMl) $("bottle-ml").placeholder = `Last: ${prefs().lastMl}`;
}
function sleepMsToday(at = now()) {
  const from = dayStart(at);
  const overlap = s => Math.max(0, Math.min(s.end ?? at, at) - Math.max(s.start, from));
  return state.sleeps.reduce((n, s) => n + overlap(s), 0) + (state.sleepActive ? overlap(state.sleepActive) : 0);
}
function renderStats() {
  const t = now(), ds = dayStart(t);
  // Breast stats (same rules as the original app)
  const todays = state.feeds.filter(f => f.completed && f.start >= ds);
  const bottlesToday = state.bottles.filter(b => b.at >= ds);
  // Counts everything logged today, even if a section has since been switched off.
  $("today-count").textContent = todays.length + bottlesToday.length;
  $("today-count-note").textContent = todays.length && bottlesToday.length ? "breast + bottle" : todays.length ? "breast" : bottlesToday.length ? "bottle" : "no feeds yet";
  renderSinceFeed();
  $("today-duration").textContent = fmtDuration(todays.reduce((n, f) => n + feedDuration(f), 0));
  let left = 0, right = 0, lt = 0, rt = 0;
  for (const f of state.feeds) for (const s of f.segments || []) {
    if (s.side === "left") left += segmentDuration(s); else right += segmentDuration(s);
  }
  for (const f of todays) for (const s of f.segments || []) {
    if (s.side === "left") lt += segmentDuration(s); else rt += segmentDuration(s);
  }
  $("left-total").textContent = fmtDuration(left); $("right-total").textContent = fmtDuration(right);
  const sum = left + right;
  $("left-bar").style.width = sum ? `${left / sum * 100}%` : "0%";
  $("right-bar").style.width = sum ? `${right / sum * 100}%` : "0%";
  $("left-today").textContent = fmtDuration(lt); $("right-today").textContent = fmtDuration(rt); $("both-today").textContent = fmtDuration(lt + rt);
  renderPerDay();

  // Nappies
  const nToday = state.nappies.filter(n => n.at >= ds);
  $("nappy-count").textContent = nToday.length;
  const parts = Object.keys(NAPPY).map(k => [k, nToday.filter(n => n.kind === k).length]).filter(x => x[1]).map(([k, c]) => `${c} ${NAPPY[k].label.toLowerCase()}`);
  $("nappy-split").textContent = parts.length ? parts.join(" · ") : "none yet";
  const lastN = latest(state.nappies);
  $("nappy-last").textContent = lastN ? `Last: ${NAPPY[lastN.kind]?.label || "Nappy"} ${lastLabel(lastN.at)}` : "";

  // Sleep and awake
  const asleep = sleepMsToday(t);
  const sleepsToday = state.sleeps.filter(s => s.end >= ds).length + (state.sleepActive ? 1 : 0);
  $("sleep-total").textContent = fmtHM(asleep);
  $("sleep-split").textContent = sleepsToday ? `${sleepsToday} sleep${sleepsToday === 1 ? "" : "s"}${state.sleepActive ? " · asleep now" : ""}` : "no sleeps yet";
  $("awake-total").textContent = fmtHM(Math.max(0, (t - ds) - asleep));

  // Bottle
  const bToday = state.bottles.filter(b => b.at >= ds);
  $("bottle-total").textContent = `${bToday.reduce((n, b) => n + b.ml, 0)} mL`;
  $("bottle-split").textContent = bToday.length ? `${bToday.length} feed${bToday.length === 1 ? "" : "s"}` : "no feeds yet";
  const lastB = latest(state.bottles);
  $("bottle-last").textContent = lastB ? `Last: ${lastB.ml} mL ${lastLabel(lastB.at)}` : "";

  // Administered
  renderMedsToday(ds);
  const sel = $("med-select").value;
  const lastM = sel && sel !== "__other" ? latest(state.meds.filter(m => m.name === sel)) : null;
  $("med-last").textContent = !sel || sel === "__other" ? "" : lastM ? `Last given ${lastLabel(lastM.at)}` : "Not logged yet.";
}
function lastFeed() {
  // Looks at all breast and bottle feeds, even if a section has been switched off.
  const c = [];
  if (state.active) c.push({ t: state.active.start, kind: "breast", live: true });
  const f = latest(state.feeds.filter(x => x.completed), "start");
  if (f) c.push({ t: f.start, kind: "breast" });
  const b = latest(state.bottles);
  if (b) c.push({ t: b.at, kind: "bottle", ml: b.ml });
  return c.sort((a, b) => b.t - a.t)[0] || null;
}
function renderSinceFeed() {
  const f = lastFeed();
  $("since-timer").textContent = f ? fmtClockDuration(now() - f.t) : "--:--";
  const when = f ? `${dayStart(f.t) === dayStart() ? "" : fmtDM(f.t) + " "}${fmtClock(f.t)}` : "";
  $("since-caption").textContent = !f ? "No feeds logged yet" :
    f.kind === "bottle" ? `Bottle · ${f.ml} mL · logged ${when}` :
    `Breast · started ${when}${f.live ? " · in progress" : ""}`;
}
function renderPerDay() {
  const box = $("per-day-list"); box.innerHTML = "";
  const rows = [];
  for (let i = 0; i < 7; i++) {
    const from = dayStartOffset(i), to = i === 0 ? Infinity : dayStartOffset(i - 1);
    const total = state.feeds.filter(f => f.completed && f.start >= from && f.start < to).reduce((n, f) => n + feedDuration(f), 0);
    rows.push({ from, total, label: i === 0 ? "Today" : i === 1 ? "Yesterday" : new Date(from).toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short" }) });
  }
  const max = Math.max(...rows.map(r => r.total), 1);
  for (const r of rows) {
    const row = document.createElement("div"); row.className = "per-day-row";
    const label = document.createElement("span"); label.textContent = r.label;
    const track = document.createElement("div"); track.className = "bar-track";
    const fill = document.createElement("div"); fill.className = "bar-fill"; fill.style.width = `${r.total / max * 100}%`;
    track.append(fill);
    const val = document.createElement("strong"); val.textContent = fmtDuration(r.total);
    row.append(label, track, val); box.append(row);
  }
}
function renderMedsToday(ds) {
  const groups = new Map();
  for (const m of state.meds.filter(x => x.at >= ds)) {
    const g = groups.get(m.name) || { name: m.name, count: 0, last: 0 };
    g.count++; g.last = Math.max(g.last, m.at); groups.set(m.name, g);
  }
  const list = [...groups.values()].sort((a, b) => b.last - a.last);
  const box = $("meds-today"); box.innerHTML = "";
  $("meds-empty").classList.toggle("hidden", list.length > 0);
  for (const g of list) {
    const row = document.createElement("div"); row.className = "med-row";
    const left = document.createElement("div");
    const name = document.createElement("strong"); name.textContent = g.name;
    const count = document.createElement("span"); count.className = "med-count"; count.textContent = `×${g.count}`;
    left.append(name, count);
    const when = document.createElement("div"); when.className = "med-when";
    when.append(`last given ${fmtClock(g.last)}`, document.createElement("br"), `${fmtAgo(now() - g.last)} ago`);
    row.append(left, when); box.append(row);
  }
}
function historyEntries() {
  // History always shows every category, even if its section is switched off.
  const out = [];
  for (const f of state.feeds) if (f.completed) out.push({ type: "breast", id: f.id, t: f.start, ref: f });
  for (const b of state.bottles) out.push({ type: "bottle", id: b.id, t: b.at, ref: b });
  for (const n of state.nappies) out.push({ type: "nappy", id: n.id, t: n.at, ref: n });
  for (const s of state.sleeps) out.push({ type: "sleep", id: s.id, t: s.start, ref: s });
  for (const x of state.meds) out.push({ type: "meds", id: x.id, t: x.at, ref: x });
  return out.sort((a, b) => b.t - a.t);
}
function renderHistory() {
  const everything = historyEntries(), ds = dayStart();
  const all = historyFilter === "all" ? everything : everything.filter(e => e.type === historyFilter);
  const catLabel = $("history-filter").selectedOptions[0].textContent;
  const isToday = e => e.type === "sleep" ? e.ref.end >= ds : e.t >= ds;
  const visible = showAll ? all : all.filter(isToday);
  const list = $("history-list"); list.innerHTML = "";
  $("history-empty").classList.toggle("hidden", visible.length > 0);
  const what = historyFilter === "all" ? "activity" : "entries";
  $("history-empty").textContent = all.length && !showAll ? `Nothing logged today yet${historyFilter === "all" ? "" : " for " + catLabel}. Tap “View all” to see earlier ${what}.` :
    historyFilter === "all" ? "Activity will appear here." : `No ${catLabel} entries yet.`;
  $("history-scope").textContent = `${showAll ? "All" : "Today's"} activity${historyFilter === "all" ? "" : " · " + catLabel}, newest first.`;
  let lastDay = null;
  for (const e of visible) {
    if (showAll) {
      const day = fmtDate(e.t);
      if (day !== lastDay) { const h = document.createElement("div"); h.className = "history-day"; h.textContent = day; list.append(h); lastDay = day; }
    }
    list.append(historyItem(e));
  }
  $("show-all-button").textContent = showAll ? "Show today" : "View all";
}
function historyItem(e) {
  const el = document.createElement("div"); el.className = "history-item";
  const lead = document.createElement("div"); lead.className = "history-lead";
  const chip = document.createElement("div"); chip.className = "history-chip";
  const main = document.createElement("div"); main.className = "history-main";
  const cat = document.createElement("div"); cat.className = "history-cat";
  const title = document.createElement("div"); title.className = "history-date";
  const meta = document.createElement("div"); meta.className = "history-meta";
  const side = document.createElement("div"); side.className = "history-side";
  const edit = document.createElement("button"); edit.type = "button"; edit.textContent = "Edit";
  const r = e.ref;
  if (e.type === "breast") {
    chip.textContent = "🤱"; cat.textContent = "Feed - breast";
    title.textContent = feedSummary(r);
    meta.textContent = `${fmtTime(r.start)} – ${fmtTime(r.end)}`;
    const last = [...r.segments].sort((a, b) => a.start - b.start).at(-1)?.side;
    side.textContent = `Ended ${last ? sideName(last) : "—"}`;
    side.append(document.createElement("br"), edit);
    edit.addEventListener("click", () => openEdit(r.id));
  } else {
    if (e.type === "bottle") { chip.textContent = "🍼"; cat.textContent = "Feed - bottle"; title.textContent = `${r.ml} mL`; meta.textContent = fmtTime(r.at); }
    if (e.type === "nappy") { chip.textContent = NAPPY[r.kind]?.emoji || "🧷"; cat.textContent = "Nappy"; title.textContent = NAPPY[r.kind]?.label || r.kind; meta.textContent = fmtTime(r.at); }
    if (e.type === "sleep") {
      chip.textContent = "😴"; cat.textContent = "Sleep"; title.textContent = fmtHM(r.end - r.start);
      const cross = dayStart(r.start) !== dayStart(r.end);
      meta.textContent = `${cross ? fmtDM(r.start) + " " : ""}${fmtClock(r.start)} – ${cross ? fmtDM(r.end) + " " : ""}${fmtClock(r.end)}`;
    }
    if (e.type === "meds") { chip.textContent = "💊"; cat.textContent = "Administered"; title.textContent = r.name; meta.textContent = fmtTime(r.at); }
    side.append(edit);
    edit.addEventListener("click", () => openEntry(e.type, r.id));
  }
  main.append(cat, title, meta); lead.append(chip, main); el.append(lead, side);
  return el;
}
function renderCustomMeds() {
  const box = $("custom-meds-list"); box.innerHTML = "";
  const names = prefs().customMeds;
  $("custom-meds-box").classList.toggle("hidden", !names.length);
  for (const n of names) {
    const b = document.createElement("button"); b.type = "button"; b.className = "chip"; b.setAttribute("aria-label", `Remove ${n} from the list`);
    b.append(n); const x = document.createElement("span"); x.className = "x"; x.textContent = "×"; b.append(x);
    b.addEventListener("click", () => { if (confirm(`Remove “${n}” from the dropdown? Past records are kept.`)) removeCustomMed(n); });
    box.append(b);
  }
}
function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("show"), 2100);
}

/* ---------- Editing: breast feed (unchanged) ---------- */
function localInput(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function parseInput(v) { return new Date(v).getTime(); }
function openEdit(id) {
  const f = state.feeds.find(x => x.id === id); if (!f) return;
  $("edit-id").value = id; $("edit-start").value = localInput(f.start); $("edit-end").value = localInput(f.end);
  const holder = $("edit-segments"); holder.innerHTML = "";
  f.segments.forEach((s, i) => {
    const box = document.createElement("div"); box.className = "segment-edit"; box.dataset.index = i;
    const title = document.createElement("strong"); title.textContent = `${sideName(s.side)} breast · interval ${i + 1}`;
    const side = document.createElement("select"); side.innerHTML = '<option value="left">Left</option><option value="right">Right</option>'; side.value = s.side; side.className = "segment-side";
    const start = document.createElement("input"); start.type = "datetime-local"; start.step = "1"; start.value = localInput(s.start); start.className = "segment-start";
    const end = document.createElement("input"); end.type = "datetime-local"; end.step = "1"; end.value = localInput(s.end); end.className = "segment-end";
    box.append(title, side, start, end); holder.append(box);
  });
  $("edit-dialog").showModal();
}
async function saveEdit() {
  const f = state.feeds.find(x => x.id === $("edit-id").value); if (!f) return;
  const start = parseInput($("edit-start").value), end = parseInput($("edit-end").value);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) { toast("Check the session start and end times"); return; }
  const segments = [...$("edit-segments").children].map(box => ({
    side: box.querySelector(".segment-side").value,
    start: parseInput(box.querySelector(".segment-start").value),
    end: parseInput(box.querySelector(".segment-end").value)
  }));
  if (!segments.length || segments.some(s => !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.end <= s.start || s.start < start || s.end > end)) {
    toast("Check each breast interval"); return;
  }
  segments.sort((a, b) => a.start - b.start);
  f.start = start; f.end = end; f.segments = segments;
  await saveState(); $("edit-dialog").close(); render(); toast("Feeding updated");
}
async function deleteFeed() {
  const id = $("edit-id").value;
  if (!confirm("Delete this feeding from history?")) return;
  state.feeds = state.feeds.filter(f => f.id !== id);
  await saveState(); $("edit-dialog").close(); render(); toast("Feeding deleted");
}

/* ---------- Editing: bottle, nappy, sleep, administered ---------- */
const entryList = type => ({ bottle: state.bottles, nappy: state.nappies, sleep: state.sleeps, meds: state.meds })[type];
function entryField(text, input) {
  const label = document.createElement("label"); label.append(text, input); return label;
}
function entryInput(id, type, value, extra = {}) {
  const i = document.createElement("input"); i.id = id; i.type = type; i.value = value;
  Object.assign(i, extra); return i;
}
function openEntry(type, id) {
  const item = entryList(type).find(x => x.id === id); if (!item) return;
  entryCtx = { type, id };
  $("entry-title").textContent = ENTRY_TITLES[type];
  const box = $("entry-fields"); box.innerHTML = "";
  if (type === "sleep") {
    box.append(entryField("Fell asleep", entryInput("ef-start", "datetime-local", localInput(item.start), { step: "1" })));
    box.append(entryField("Woke up", entryInput("ef-end", "datetime-local", localInput(item.end), { step: "1" })));
  } else {
    box.append(entryField("Date and time", entryInput("ef-time", "datetime-local", localInput(item.at), { step: "1" })));
  }
  if (type === "bottle") box.append(entryField("Volume (mL)", entryInput("ef-ml", "number", item.ml, { min: "1", max: "1000", step: "5", inputMode: "numeric" })));
  if (type === "nappy") {
    const sel = document.createElement("select"); sel.id = "ef-kind";
    for (const [k, v] of Object.entries(NAPPY)) { const o = document.createElement("option"); o.value = k; o.textContent = v.label; sel.append(o); }
    sel.value = item.kind; box.append(entryField("Type", sel));
  }
  if (type === "meds") {
    const sel = document.createElement("select"); sel.id = "ef-name";
    const opts = medOptions();
    if (!opts.some(m => m.value === item.name)) opts.push({ value: item.name, label: item.name });
    for (const m of opts) { const o = document.createElement("option"); o.value = m.value; o.textContent = m.label; sel.append(o); }
    sel.value = item.name; box.append(entryField("What was given", sel));
  }
  $("entry-dialog").showModal();
}
async function saveEntry() {
  if (!entryCtx) return;
  const { type, id } = entryCtx, item = entryList(type).find(x => x.id === id); if (!item) return;
  if (type === "sleep") {
    const start = parseInput($("ef-start").value), end = parseInput($("ef-end").value);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) { toast("Check the sleep start and end times"); return; }
    item.start = start; item.end = end;
  } else {
    const at = parseInput($("ef-time").value);
    if (!Number.isFinite(at)) { toast("Check the date and time"); return; }
    if (type === "bottle") {
      const ml = Math.round(Number($("ef-ml").value));
      if (!Number.isFinite(ml) || ml <= 0 || ml > 1000) { toast("Enter a volume in mL"); return; }
      item.ml = ml;
    }
    if (type === "nappy") item.kind = $("ef-kind").value;
    if (type === "meds") item.name = $("ef-name").value;
    item.at = at;
  }
  await saveState(); $("entry-dialog").close(); render(); toast("Entry updated");
}
async function deleteEntry() {
  if (!entryCtx) return;
  if (!confirm("Delete this entry from history?")) return;
  const { type, id } = entryCtx, list = entryList(type), i = list.findIndex(x => x.id === id);
  if (i >= 0) list.splice(i, 1);
  await saveState(); $("entry-dialog").close(); render(); toast("Entry deleted");
}

/* ---------- Backup, CSV, restore ---------- */
function download(name, content, type) {
  const blob = new Blob([content], { type }), url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function exportJSON() {
  const { feeds, active, bottles, nappies, sleeps, sleepActive, meds } = state;
  download(`baby-tracker-backup-${new Date().toISOString().slice(0, 10)}.json`,
    JSON.stringify({ format: "baby-tracker-backup", version: 2, exportedAt: now(), feeds, active, bottles, nappies, sleeps, sleepActive, meds, customMeds: prefs().customMeds }, null, 2), "application/json");
}
function exportCSV() {
  const rows = [["Date", "Type", "Start", "End", "Duration minutes", "Volume mL", "Detail"]];
  const out = [];
  const mins = ms => (ms / 60000).toFixed(1);
  for (const f of state.feeds) for (const s of f.segments || [])
    out.push([s.start, [fmtDMY(s.start), "Breast feed", fmtTime(s.start), fmtTime(s.end), mins(segmentDuration(s)), "", sideName(s.side)]]);
  for (const b of state.bottles) out.push([b.at, [fmtDMY(b.at), "Bottle feed", fmtTime(b.at), "", "", b.ml, ""]]);
  for (const n of state.nappies) out.push([n.at, [fmtDMY(n.at), "Nappy", fmtTime(n.at), "", "", "", NAPPY[n.kind]?.label || n.kind]]);
  for (const s of state.sleeps) out.push([s.start, [fmtDMY(s.start), "Sleep", fmtTime(s.start), fmtTime(s.end), mins(s.end - s.start), "", ""]]);
  for (const m of state.meds) out.push([m.at, [fmtDMY(m.at), "Administered", fmtTime(m.at), "", "", "", m.name]]);
  out.sort((a, b) => a[0] - b[0]).forEach(x => rows.push(x[1]));
  const csv = rows.map(r => r.map(v => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\r\n");
  download(`baby-tracker-history-${new Date().toISOString().slice(0, 10)}.csv`, csv, "text/csv;charset=utf-8");
}
async function importJSON(file) {
  try {
    const data = JSON.parse(await file.text());
    const legacy = data.format === "feeding-tracker-backup", modern = data.format === "baby-tracker-backup";
    if (!(legacy || modern) || !Array.isArray(data.feeds)) throw Error("This doesn't look like a tracker backup.");
    if (legacy) {
      if (!confirm(`Restore ${data.feeds.length} breastfeeding sessions from your old Feeding tracker backup? This replaces the breast feeds on this device. Bottle, nappy, sleep and administered records are kept.`)) return;
      state.feeds = data.feeds; state.active = data.active || null;
    } else {
      const count = ["feeds", "bottles", "nappies", "sleeps", "meds"].reduce((n, k) => n + (Array.isArray(data[k]) ? data[k].length : 0), 0);
      if (!confirm(`Restore ${count} saved records? This will replace everything currently on this device.`)) return;
      const keep = state.prefs;
      state = normalise({ ...data, prefs: keep });
      const merged = new Set([...(state.prefs.customMeds || []), ...(Array.isArray(data.customMeds) ? data.customMeds : [])]);
      state.prefs.customMeds = [...merged];
    }
    await saveState(); buildMedSelect(); render(); toast("Backup restored");
  } catch (e) { alert(e.message || "Could not read that backup."); }
}

/* ---------- Wiring ---------- */
function wire() {
  $("left-button").addEventListener("click", () => startOrSwitch("left"));
  $("right-button").addEventListener("click", () => startOrSwitch("right"));
  $("complete-button").addEventListener("click", completeFeed);
  $("pause-button").addEventListener("click", togglePause);
  $("discard-button").addEventListener("click", discardActive);

  // Bottle
  const chips = $("bottle-chips");
  for (const ml of BOTTLE_PRESETS) {
    const b = document.createElement("button"); b.type = "button"; b.className = "chip"; b.dataset.ml = ml; b.textContent = `${ml} mL`;
    b.addEventListener("click", () => { $("bottle-ml").value = ml; renderInputs(); });
    chips.append(b);
  }
  $("bottle-ml").addEventListener("input", renderInputs);
  $("bottle-log").addEventListener("click", logBottle);

  // Nappy, sleep, administered
  document.querySelectorAll(".nappy-button").forEach(b => b.addEventListener("click", () => logNappy(b.dataset.kind)));
  $("sleep-toggle").addEventListener("click", toggleSleep);
  $("sleep-discard").addEventListener("click", discardSleep);
  $("med-select").addEventListener("change", () => {
    $("med-custom").classList.toggle("hidden", $("med-select").value !== "__other");
    renderStats();
  });
  $("med-log").addEventListener("click", logMed);

  // History
  $("show-all-button").addEventListener("click", () => { showAll = !showAll; renderHistory(); });
  $("history-filter").addEventListener("change", e => { historyFilter = e.target.value; renderHistory(); });

  // Settings
  $("show-timer-setting").addEventListener("change", async e => { prefs().showTimer = e.target.checked; await saveState(); render(); });
  $("theme-setting").addEventListener("change", async e => { prefs().theme = e.target.value; await saveState(); render(); });
  $("mode-setting").addEventListener("change", async e => { prefs().mode = e.target.value; await saveState(); render(); });
  document.querySelectorAll(".switch").forEach(sw => sw.addEventListener("change", async () => {
    const mod = sw.dataset.mod;
    if (!sw.checked && mod === "breast" && state.active) { sw.checked = true; toast("Complete or discard the current feeding first"); return; }
    if (!sw.checked && mod === "sleep" && state.sleepActive) { sw.checked = true; toast("Stop the current sleep first"); return; }
    prefs().modules[mod] = sw.checked;
    await saveState(); render();
  }));
  $("export-json").addEventListener("click", exportJSON);
  $("export-csv").addEventListener("click", exportCSV);
  $("import-file").addEventListener("change", e => { if (e.target.files[0]) importJSON(e.target.files[0]); e.target.value = ""; });

  // Dialogs
  $("save-edit").addEventListener("click", saveEdit);
  $("delete-feed").addEventListener("click", deleteFeed);
  $("entry-save").addEventListener("click", saveEntry);
  $("entry-delete").addEventListener("click", deleteEntry);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && state) render(); });
}
async function init() {
  try {
    db = await openDB();
    const res = await readState(); state = res.s;
    wire(); buildMedSelect(); render();
    if (res.migrated) { await saveState(); toast("Brought across your existing feeding records"); }
    setInterval(() => {
      tickCount++;
      renderSinceFeed(); renderSinceSleep();
      if (state.active || state.sleepActive) { renderSession(); renderSleep(); renderStats(); }
      else if (tickCount % 15 === 0) renderStats();
    }, 1000);
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).catch(() => {});
  } catch (e) { $("storage-note").textContent = "Local storage could not be opened. Please use Safari and try again."; console.error(e); }
}
init();
