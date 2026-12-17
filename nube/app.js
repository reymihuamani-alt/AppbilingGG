/* Clonavoz Nube — clona una voz y la hace hablar con Chatterbox Multilingual
   (Replicate), a través de las funciones de /api en Vercel. */
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const LANGS = [
  ['es', 'Español'], ['en', 'Inglés'], ['pt', 'Portugués'], ['fr', 'Francés'], ['it', 'Italiano'],
  ['de', 'Alemán'], ['nl', 'Neerlandés'], ['pl', 'Polaco'], ['ru', 'Ruso'], ['tr', 'Turco'],
  ['ja', 'Japonés'], ['zh', 'Chino'], ['ko', 'Coreano'], ['ar', 'Árabe'], ['hi', 'Hindi'],
];
const SCRIPTS = [
  'Hoy amaneció despejado, así que salí temprano a caminar. El aire estaba fresco y las calles todavía tranquilas. Me detuve a comprar pan, saludé al vecino y volví a casa con ganas de empezar el día.',
  'Cuando era niño pasaba las vacaciones en casa de mis abuelos. Recuerdo el olor a café por las mañanas, las historias que contaban en la sobremesa y las noches llenas de estrellas.',
  '¿Sabías que la música puede cambiar nuestro estado de ánimo en segundos? Una canción alegre nos llena de energía, mientras que una melodía suave nos ayuda a relajarnos después de un día largo.',
  'Para preparar un buen ceviche necesitas pescado fresco, limón, cebolla roja, ají y un poco de sal. Lo importante es no dejarlo demasiado tiempo: unos minutos bastan para que quede perfecto.',
];
const RATE = 24000;
const MAX_SAMPLE_SEC = 20;
const CHUNK = 280;
const COST_PER_CHUNK = 0.0066;
const FILE_URL_TTL = 50 * 60 * 1000; // reutiliza la muestra subida durante 50 min

const state = {
  key: localStorage.getItem('cvn.key') || '',
  ok: false,
  voices: [],
  selected: localStorage.getItem('cvn.voice') || 'default',
  sample: null, // { blob }
  fileUrls: {}, // voiceId -> { url, at }
};

/* ───────────── utilidades ───────────── */

let toastTimer;
function toast(text, ms = 3500) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}
function setMsg(id, text, kind = '') {
  const el = $('#' + id);
  el.textContent = text || '';
  el.className = 'msg' + (kind ? ' ' + kind : '');
}
const fmtTime = (s) => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function setBusy(btn, on, label) {
  if (on) { btn.dataset.label = btn.textContent; btn.innerHTML = '<span class="spin"></span>' + label; btn.disabled = true; }
  else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; }
}
function colorFor(str) { let h = 0; for (const c of str) h = (h * 31 + c.charCodeAt(0)) % 360; return `hsl(${h} 70% 72%)`; }
let actx;
const audioCtx = () => (actx ||= new (window.AudioContext || window.webkitAudioContext)());
const blobToDataUrl = (blob) => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(blob); });

/* ───────────── API ───────────── */

async function api(path, opts = {}) {
  const headers = { 'x-clave': state.key, ...(opts.headers || {}) };
  let res;
  try { res = await fetch(path, { ...opts, headers }); }
  catch { throw Object.assign(new Error('Sin conexión a internet.'), { status: 0 }); }
  if (!res.ok) {
    let msg = `Error ${res.status}`;
    try { msg = (await res.json()).error || msg; } catch { /* no JSON */ }
    if (res.status === 401) { state.ok = false; setStatus(); $('#keyCard').hidden = false; }
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return res;
}

function setStatus() {
  $('#statusPill').className = 'status-pill ' + (state.ok ? 'ok' : state.key ? 'bad' : '');
  $('#statusText').textContent = state.ok ? 'Listo' : state.key ? 'Revisa la clave' : 'Sin clave';
}

async function login() {
  state.key = $('#appKey').value.trim();
  if (!state.key) { setMsg('keyMsg', 'Escribe la clave.', 'warn'); return; }
  const btn = $('#keyBtn');
  setBusy(btn, true, 'Comprobando…');
  try {
    await api('/api/check');
    state.ok = true;
    localStorage.setItem('cvn.key', state.key);
    setMsg('keyMsg', '');
    $('#keyCard').hidden = true;
    toast('¡Listo! Ya puedes clonar voces.');
  } catch (e) {
    state.ok = false;
    setMsg('keyMsg', e.message, 'err');
  } finally {
    setBusy(btn, false);
    setStatus();
  }
}

/* ───────────── voces (IndexedDB, en este dispositivo) ───────────── */

let dbp;
function db() {
  return (dbp ||= new Promise((ok, ko) => {
    const r = indexedDB.open('clonavoz-nube', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('voices', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  }));
}
async function idb(mode, fn) {
  const d = await db();
  return new Promise((ok, ko) => {
    const tx = d.transaction('voices', mode);
    const req = fn(tx.objectStore('voices'));
    tx.oncomplete = () => ok(req && req.result);
    tx.onerror = () => ko(tx.error);
  });
}
async function loadVoices() {
  state.voices = ((await idb('readonly', (s) => s.getAll())) || []).sort((a, b) => b.createdAt - a.createdAt);
  if (state.selected !== 'default' && !state.voices.some((v) => v.id === state.selected)) state.selected = state.voices[0]?.id || 'default';
  renderVoices();
}

function renderVoices() {
  const ul = $('#voices');
  ul.innerHTML = '';
  const all = [...state.voices, { id: 'default', name: 'Voz del modelo', builtin: true }];
  for (const v of all) {
    const li = document.createElement('li');
    li.className = 'voice' + (v.id === state.selected ? ' sel' : '');
    li.tabIndex = 0;
    li.innerHTML = `<span class="av"></span><span class="meta"><b></b><span></span></span>` +
      (v.builtin ? '' : '<button class="play" type="button" title="Escuchar muestra" aria-label="Escuchar muestra">▶</button><button class="del" type="button" title="Borrar voz" aria-label="Borrar voz">✕</button>');
    $('.av', li).textContent = v.name.slice(0, 1).toUpperCase();
    $('.av', li).style.background = v.builtin ? '#888' : colorFor(v.id);
    $('.meta b', li).textContent = v.name;
    $('.meta span', li).textContent = v.builtin ? 'Predeterminada' : 'Clonada · ' + (LANGS.find((l) => l[0] === v.lang)?.[1] || v.lang);
    li.addEventListener('click', (e) => { if (!e.target.closest('button')) selectVoice(v.id); });
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') selectVoice(v.id); });
    if (!v.builtin) {
      $('.play', li).addEventListener('click', () => { const a = new Audio(URL.createObjectURL(v.blob)); a.play(); });
      $('.del', li).addEventListener('click', () => deleteVoice(v));
    }
    ul.appendChild(li);
  }
  const sel = $('#speakVoice');
  sel.innerHTML = '';
  for (const v of all) {
    const o = document.createElement('option');
    o.value = v.id;
    o.textContent = v.builtin ? 'Voz del modelo (predeterminada)' : v.name;
    sel.appendChild(o);
  }
  sel.value = state.selected;
}

function selectVoice(id) {
  state.selected = id;
  localStorage.setItem('cvn.voice', id);
  const v = state.voices.find((x) => x.id === id);
  if (v) $('#speakLang').value = v.lang;
  renderVoices();
}

async function deleteVoice(v) {
  if (!confirm(`¿Borrar la voz “${v.name}” de este dispositivo?`)) return;
  await idb('readwrite', (s) => s.delete(v.id));
  toast('Voz borrada');
  loadVoices();
}

/* ───────────── audio ───────────── */

async function toMono(audio, rate = RATE) {
  const off = new OfflineAudioContext(1, Math.ceil(audio.duration * rate), rate);
  const src = off.createBufferSource();
  src.buffer = audio;
  src.connect(off.destination);
  src.start();
  return (await off.startRendering()).getChannelData(0);
}

function encodeWav(x, rate) {
  const buf = new ArrayBuffer(44 + x.length * 2);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + x.length * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, x.length * 2, true);
  for (let i = 0; i < x.length; i++) { const s = Math.max(-1, Math.min(1, x[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return new Blob([buf], { type: 'audio/wav' });
}

function trimSilence(x, rate) {
  const win = Math.round(rate * 0.02), thr = 0.01;
  const rms = (i) => { let s = 0; for (let j = i; j < Math.min(i + win, x.length); j++) s += x[j] * x[j]; return Math.sqrt(s / win); };
  let a = 0, b = x.length;
  while (a < x.length && rms(a) < thr) a += win;
  while (b > a && rms(Math.max(0, b - win)) < thr) b -= win;
  const pad = Math.round(rate * 0.15);
  return x.subarray(Math.max(0, a - pad), Math.min(x.length, b + pad));
}

function quality(x, rate) {
  let peak = 0, sum = 0, clip = 0;
  for (const s of x) { const a = Math.abs(s); peak = Math.max(peak, a); if (a > 0.99) clip++; sum += s * s; }
  const dur = x.length / rate, rms = Math.sqrt(sum / (x.length || 1));
  const tips = [];
  let bad = false;
  if (dur < 5) { tips.push('muy corta (graba al menos 10 s)'); bad = true; } else if (dur < 8) tips.push('algo corta; 10–20 s da mejor parecido');
  if (rms < 0.015) { tips.push('volumen muy bajo, acércate al micrófono'); bad = true; }
  if (clip / (x.length || 1) > 0.001) { tips.push('hay saturación, aléjate un poco'); bad = true; }
  return { ok: !tips.length, text: `Duración ${dur.toFixed(1)} s · ` + (tips.length ? (bad ? 'Ojo: ' : 'Bien, aunque ') + tips.join('; ') + '.' : 'Buena calidad para clonar ✓') };
}

function drawWave(canvas, x) {
  const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  g.clearRect(0, 0, W, H);
  g.fillStyle = '#b388ff';
  const step = x.length / W;
  for (let i = 0; i < W; i++) {
    let mx = 0;
    for (let j = Math.floor(i * step); j < Math.min(x.length, Math.floor((i + 1) * step)); j++) mx = Math.max(mx, Math.abs(x[j]));
    const h = Math.max(1, mx * H * 0.95);
    g.fillRect(i, (H - h) / 2, 1, h);
  }
}

async function handleSample(blob) {
  let x;
  try {
    x = await toMono(await audioCtx().decodeAudioData(await blob.arrayBuffer()));
  } catch {
    toast('No pude leer ese archivo. Prueba con MP3, WAV o M4A.', 5000);
    return;
  }
  x = trimSilence(x, RATE);
  let cut = false;
  if (x.length > MAX_SAMPLE_SEC * RATE) { x = x.subarray(0, MAX_SAMPLE_SEC * RATE); cut = true; }
  const q = quality(x, RATE);
  state.sample = { blob: encodeWav(x, RATE) };
  drawWave($('#wave'), x);
  $('#quality').textContent = q.text + (cut ? ` Se usarán los primeros ${MAX_SAMPLE_SEC} s.` : '');
  $('#quality').className = 'small quality ' + (q.ok ? 'ok' : 'warn');
  const a = $('#sampleAudio');
  if (a.src) URL.revokeObjectURL(a.src);
  a.src = URL.createObjectURL(state.sample.blob);
  $('#sample').hidden = false;
  if (!$('#voiceName').value.trim()) $('#voiceName').value = 'Mi voz ' + new Date().toLocaleDateString('es');
  refreshButtons();
}

/* ───────────── grabadora ───────────── */

const rec = {};
async function startRec() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { toast('Tu navegador no permite grabar. Usa “Subir archivo”.', 5000); return; }
  try {
    rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  } catch { toast('No se pudo usar el micrófono. Revisa los permisos del navegador.', 5000); return; }
  const ctx = audioCtx();
  await ctx.resume();
  rec.src = ctx.createMediaStreamSource(rec.stream);
  rec.an = ctx.createAnalyser();
  rec.an.fftSize = 1024;
  rec.src.connect(rec.an);
  rec.levels = [];
  rec.chunks = [];
  rec.mr = new MediaRecorder(rec.stream);
  rec.mr.ondataavailable = (e) => e.data.size && rec.chunks.push(e.data);
  rec.mr.onstop = () => { const b = new Blob(rec.chunks, { type: rec.mr.mimeType || 'audio/webm' }); rec.mr = null; handleSample(b); };
  rec.mr.start(250);
  rec.t0 = performance.now();
  $('#mic').classList.add('on');
  $('#recHint').textContent = 'Grabando… pulsa de nuevo para terminar';
  loopRec();
}
function loopRec() {
  if (!rec.mr) return;
  const el = (performance.now() - rec.t0) / 1000;
  $('#recTime').textContent = fmtTime(el) + (el < 10 ? '  · sigue hablando…' : '');
  const d = new Float32Array(rec.an.fftSize);
  rec.an.getFloatTimeDomainData(d);
  let pk = 0;
  for (const s of d) pk = Math.max(pk, Math.abs(s));
  rec.levels.push(pk);
  const c = $('#meter'), g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  rec.levels.slice(-Math.floor(c.width / 4)).forEach((l, i) => {
    const h = Math.max(2, Math.min(1, l * 1.4) * c.height);
    g.fillStyle = l > 0.98 ? '#ff5d5d' : '#b388ff';
    g.fillRect(i * 4, (c.height - h) / 2, 3, h);
  });
  if (el >= 30) return stopRec();
  rec.raf = requestAnimationFrame(loopRec);
}
function stopRec() {
  if (!rec.mr) return;
  cancelAnimationFrame(rec.raf);
  rec.mr.stop();
  rec.stream.getTracks().forEach((t) => t.stop());
  rec.src.disconnect();
  $('#mic').classList.remove('on');
  $('#recHint').textContent = 'Pulsa el micrófono para grabar otra vez';
}

/* ───────────── guardar voz ───────────── */

function refreshButtons() {
  $('#saveVoiceBtn').disabled = !(state.sample && $('#consent').checked && $('#voiceName').value.trim());
}

async function saveVoice() {
  const v = {
    id: 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: $('#voiceName').value.trim(),
    lang: $('#voiceLang').value,
    blob: state.sample.blob,
    createdAt: Date.now(),
  };
  await idb('readwrite', (s) => s.put(v));
  await loadVoices();
  selectVoice(v.id);
  setMsg('cloneMsg', '¡Voz guardada! Escribe un texto para escucharla.', 'ok');
  state.sample = null;
  $('#sample').hidden = true;
  $('#voiceName').value = '';
  $('#consent').checked = false;
  refreshButtons();
  showTab('speak');
  if (!$('#speakText').value.trim()) $('#speakText').value = 'Hola, esta es mi voz clonada. ¿Qué te parece cómo suena?';
  updateCount();
}

/* ───────────── generar ───────────── */

// Parte el texto en fragmentos de hasta CHUNK caracteres, cortando en frases.
function splitText(text) {
  const parts = text.replace(/\s+/g, ' ').trim().match(/[^.!?…;:\n]+[.!?…;:]*\s*/g) || [];
  const out = [];
  let cur = '';
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
  for (let p of parts) {
    while (p.length > CHUNK) {
      let cutAt = p.lastIndexOf(',', CHUNK);
      if (cutAt < CHUNK / 2) cutAt = p.lastIndexOf(' ', CHUNK);
      if (cutAt <= 0) cutAt = CHUNK;
      push();
      out.push(p.slice(0, cutAt + 1).trim());
      p = p.slice(cutAt + 1);
    }
    if ((cur + p).length > CHUNK) push();
    cur += p;
  }
  push();
  return out;
}

function updateCount() {
  const t = $('#speakText').value;
  $('#charCount').textContent = `${t.length} / 3000`;
  const n = t.trim() ? splitText(t).length : 0;
  $('#chunkInfo').textContent = n > 1 ? `Se generará en ${n} partes` : 'Hasta 3000 caracteres';
  $('#costInfo').textContent = n ? `Costo aproximado en Replicate: US$${(n * COST_PER_CHUNK).toFixed(3)}` : '';
}

function setProgress(p) {
  $('#progress').hidden = p == null;
  $('#progress > div').style.width = Math.round((p || 0) * 100) + '%';
}

async function speak() {
  if (!state.ok) { toast('Primero escribe la clave de acceso.'); $('#keyCard').hidden = false; return; }
  const text = $('#speakText').value.trim();
  if (!text) { setMsg('speakMsg', 'Escribe algún texto primero.', 'warn'); return; }
  const chunks = splitText(text);
  if (chunks.length > 12) { setMsg('speakMsg', 'El texto es muy largo; acórtalo un poco.', 'warn'); return; }
  const voice = state.voices.find((v) => v.id === $('#speakVoice').value);
  const btn = $('#speakBtn');
  setBusy(btn, true, 'Generando…');
  setMsg('speakMsg', 'Preparando… la primera vez puede tardar hasta 1–2 minutos.');
  setProgress(0.03);
  const t0 = performance.now();
  try {
    const outputs = await runWithRetry(chunks, voice);
    setMsg('speakMsg', 'Uniendo el audio…');
    const blob = await joinAudio(outputs);
    addResult(blob, text, voice ? voice.name : 'Voz del modelo', `${((performance.now() - t0) / 1000).toFixed(0)} s`);
    setMsg('speakMsg', '');
  } catch (e) {
    setMsg('speakMsg', e.message, 'err');
  } finally {
    setBusy(btn, false);
    setProgress(null);
  }
}

async function runWithRetry(chunks, voice) {
  try {
    return await run(chunks, voice, true);
  } catch (e) {
    // Si la muestra subida antes caducó, se vuelve a subir una vez.
    if (voice && e.retryable) { delete state.fileUrls[voice.id]; return run(chunks, voice, false); }
    throw e;
  }
}

async function run(chunks, voice, useCache) {
  const body = {
    chunks,
    language: $('#speakLang').value,
    exaggeration: +$('#exaggeration').value,
    cfg: +$('#cfg').value,
  };
  let usedCache = false;
  if (voice) {
    const c = state.fileUrls[voice.id];
    if (useCache && c && Date.now() - c.at < FILE_URL_TTL) { body.fileUrl = c.url; usedCache = true; }
    else body.voice = await blobToDataUrl(voice.blob);
  }
  const res = await api('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const { ids, fileUrl } = await res.json();
  if (voice && fileUrl) state.fileUrls[voice.id] = { url: fileUrl, at: Date.now() };

  const t0 = performance.now();
  for (;;) {
    await sleep(2000);
    const st = await (await api('/api/status?ids=' + ids.join(','))).json();
    const items = st.items;
    const done = items.filter((i) => i.status === 'succeeded').length;
    const failed = items.find((i) => i.status === 'failed' || i.status === 'canceled');
    if (failed) {
      throw Object.assign(new Error('Replicate no pudo generar el audio: ' + (failed.error || failed.status)), { retryable: usedCache });
    }
    const starting = items.some((i) => i.status === 'starting');
    setProgress(0.05 + 0.85 * (done / items.length) + (starting ? 0 : 0.03));
    const secs = Math.round((performance.now() - t0) / 1000);
    setMsg('speakMsg', starting
      ? `Encendiendo el modelo en la nube… (${secs} s)`
      : `Generando ${done}/${items.length}… (${secs} s)`);
    if (done === items.length) return items.map((i) => i.output);
    if (secs > 600) throw new Error('Está tardando demasiado. Inténtalo de nuevo.');
  }
}

async function joinAudio(urls) {
  if (urls.length === 1) {
    return (await api('/api/audio?url=' + encodeURIComponent(urls[0]))).blob();
  }
  const ctx = audioCtx();
  const parts = [];
  for (const u of urls) {
    const buf = await (await api('/api/audio?url=' + encodeURIComponent(u))).arrayBuffer();
    parts.push(await toMono(await ctx.decodeAudioData(buf)));
  }
  const gap = Math.round(RATE * 0.18);
  const out = new Float32Array(parts.reduce((n, p) => n + p.length + gap, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length + gap; }
  return encodeWav(out, RATE);
}

function addResult(blob, text, vname, took) {
  const url = URL.createObjectURL(blob);
  const ext = /wav/.test(blob.type) ? 'wav' : /mpeg|mp3/.test(blob.type) ? 'mp3' : 'wav';
  const li = document.createElement('li');
  li.innerHTML = `<div class="head"><span></span><span><a class="share" href="#" hidden>Compartir</a> <a class="dl" download>Descargar ⤓</a></span></div><p class="txt"></p><audio controls></audio>`;
  $('.head span', li).textContent = `${vname} · ${took}`;
  $('.txt', li).textContent = text;
  const fname = `${vname.replace(/[^\w\- áéíóúñ]/gi, '').trim() || 'voz'}-${Date.now()}.${ext}`;
  const dl = $('.dl', li);
  dl.href = url;
  dl.download = fname;
  const file = new File([blob], fname, { type: blob.type || 'audio/wav' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    const sh = $('.share', li);
    sh.hidden = false;
    sh.addEventListener('click', (e) => { e.preventDefault(); navigator.share({ files: [file] }).catch(() => {}); });
  }
  $('audio', li).src = url;
  $('#results').prepend(li);
  $('#resultsCard').hidden = false;
  $('audio', li).play().catch(() => {});
}

/* ───────────── inicio ───────────── */

function showTab(name) {
  for (const t of $$('.tab')) { const on = t.dataset.tab === name; t.classList.toggle('active', on); t.setAttribute('aria-selected', on); }
  for (const p of $$('.panel')) p.hidden = p.id !== 'panel-' + name;
}

function newScript() {
  const cur = $('#scriptText').textContent;
  const opts = SCRIPTS.filter((s) => s !== cur);
  $('#scriptText').textContent = opts[Math.floor(Math.random() * opts.length)];
}

async function init() {
  for (const sel of [$('#voiceLang'), $('#speakLang')]) {
    for (const [iso, name] of LANGS) { const o = document.createElement('option'); o.value = iso; o.textContent = name; sel.appendChild(o); }
  }
  newScript();
  $('#appKey').value = state.key;
  $('#keyBtn').addEventListener('click', login);
  $('#appKey').addEventListener('keydown', (e) => e.key === 'Enter' && login());
  $('#statusPill').addEventListener('click', () => { $('#keyCard').hidden = false; $('#appKey').focus(); });
  $('#newScript').addEventListener('click', newScript);
  $('#mic').addEventListener('click', () => (rec.mr ? stopRec() : startRec()));
  $('#fileIn').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) handleSample(f); });
  $('#consent').addEventListener('change', refreshButtons);
  $('#voiceName').addEventListener('input', refreshButtons);
  $('#saveVoiceBtn').addEventListener('click', saveVoice);
  $('#speakBtn').addEventListener('click', speak);
  $('#speakText').addEventListener('input', updateCount);
  $('#speakVoice').addEventListener('change', (e) => selectVoice(e.target.value));
  $('#exaggeration').addEventListener('input', (e) => ($('#expVal').textContent = (+e.target.value).toFixed(2)));
  $('#cfg').addEventListener('input', (e) => ($('#cfgVal').textContent = (+e.target.value).toFixed(2)));
  for (const t of $$('.tab')) t.addEventListener('click', () => showTab(t.dataset.tab));
  $('#clearResults').addEventListener('click', () => {
    for (const a of $$('#results a.dl')) URL.revokeObjectURL(a.href);
    $('#results').innerHTML = '';
    $('#resultsCard').hidden = true;
  });

  await loadVoices();
  const v = state.voices.find((x) => x.id === state.selected);
  if (v) $('#speakLang').value = v.lang;
  setStatus();
  if (state.key) {
    try { await api('/api/check'); state.ok = true; $('#keyCard').hidden = true; } catch { /* se muestra la tarjeta */ }
    setStatus();
  }
}

init();
