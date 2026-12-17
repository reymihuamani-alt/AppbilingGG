/* Clonavoz — interfaz web para clonar voces con el motor local de VoiceStudio.
   Habla con la API compatible con ElevenLabs de VoiceStudio (/elevenlabs/v1/...). */
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const LANGS = [
  ['', 'Automático', 'Auto'], ['es', 'Español', 'Spanish'], ['en', 'Inglés', 'English'],
  ['pt', 'Portugués', 'Portuguese'], ['fr', 'Francés', 'French'], ['it', 'Italiano', 'Italian'],
  ['de', 'Alemán', 'German'], ['qu', 'Quechua', 'Quechua'], ['ja', 'Japonés', 'Japanese'],
  ['zh', 'Chino', 'Chinese'], ['ko', 'Coreano', 'Korean'], ['ru', 'Ruso', 'Russian'],
];

const SCRIPTS = [
  'Hoy amaneció despejado, así que salí temprano a caminar. El aire estaba fresco y las calles todavía tranquilas. Me detuve a comprar pan, saludé al vecino y volví a casa con ganas de empezar el día.',
  'Cuando era niño pasaba las vacaciones en casa de mis abuelos. Recuerdo el olor a café por las mañanas, las historias que contaban en la sobremesa y las noches llenas de estrellas.',
  '¿Sabías que la música puede cambiar nuestro estado de ánimo en segundos? Una canción alegre nos llena de energía, mientras que una melodía suave nos ayuda a relajarnos después de un día largo.',
  'Para preparar un buen ceviche necesitas pescado fresco, limón, cebolla roja, ají y un poco de sal. Lo importante es no dejarlo demasiado tiempo: unos minutos bastan para que quede perfecto.',
];

const state = {
  base: localStorage.getItem('cv.base') || 'http://127.0.0.1:3900',
  key: sessionStorage.getItem('cv.key') || '',
  connected: false,
  voices: [],
  selected: localStorage.getItem('cv.voice') || '',
  samples: { clone: null, convert: null }, // { blob, name, duration }
  busy: false,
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

function fmtTime(s) {
  s = Math.max(0, Math.round(s));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function setBusy(btn, on, label) {
  if (on) {
    btn.dataset.label = btn.textContent;
    btn.innerHTML = '<span class="spin"></span>' + (label || 'Procesando…');
    btn.disabled = true;
  } else {
    btn.textContent = btn.dataset.label || btn.textContent;
    btn.disabled = false;
  }
}

function colorFor(str) {
  let h = 0;
  for (const c of str) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 70% 72%)`;
}

let actx;
function audioCtx() {
  if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
  return actx;
}

/* ───────────── API ───────────── */

class ApiError extends Error {
  constructor(message, status, network = false) {
    super(message);
    this.status = status;
    this.network = network;
  }
}

async function api(path, opts = {}) {
  const headers = new Headers(opts.headers || {});
  if (state.key) headers.set('xi-api-key', state.key);
  let res;
  try {
    res = await fetch(state.base.replace(/\/+$/, '') + '/elevenlabs' + path, { ...opts, headers });
  } catch (e) {
    throw new ApiError('No se pudo contactar con VoiceStudio.', 0, true);
  }
  if (!res.ok) {
    let message = `Error ${res.status}`;
    try {
      const body = await res.json();
      const d = body.detail ?? body;
      if (typeof d === 'string') message = d;
      else if (Array.isArray(d)) message = d.map((x) => x.msg || JSON.stringify(x)).join('; ');
      else if (d && d.message) message = d.message;
    } catch { /* cuerpo no JSON */ }
    if (res.status === 401) message = 'Clave API incorrecta o requerida. ' + message;
    throw new ApiError(message, res.status);
  }
  return res;
}

function explainError(err) {
  if (err.network) {
    $('#connHelp').open = true;
    return 'No hay respuesta. ¿Está abierto VoiceStudio y agregaste OMNIVOICE_ALLOWED_ORIGINS? Mira los pasos abajo.';
  }
  if (err.status === 403) {
    $('#connHelp').open = true;
    return 'VoiceStudio rechazó esta página: ' + err.message;
  }
  return err.message;
}

/* ───────────── conexión ───────────── */

function setStatus(kind, text) {
  const pill = $('#statusPill');
  pill.className = 'status-pill ' + kind;
  $('#statusText').textContent = text;
}

async function connect() {
  state.base = $('#baseUrl').value.trim() || 'http://127.0.0.1:3900';
  state.key = $('#apiKey').value.trim();
  localStorage.setItem('cv.base', state.base);
  if (state.key) sessionStorage.setItem('cv.key', state.key);
  else sessionStorage.removeItem('cv.key');

  const btn = $('#connectBtn');
  setBusy(btn, true, 'Conectando…');
  setStatus('busy', 'Conectando…');
  setMsg('connMsg', '');
  try {
    await loadVoices();
    state.connected = true;
    setStatus('ok', 'Conectado');
    setMsg('connMsg', `Conectado a VoiceStudio · ${state.voices.length - 1} voz(es) clonada(s).`, 'ok');
  } catch (err) {
    state.connected = false;
    setStatus('bad', 'Sin conexión');
    setMsg('connMsg', explainError(err), 'err');
  } finally {
    setBusy(btn, false);
    refreshButtons();
  }
}

/* ───────────── voces ───────────── */

async function loadVoices() {
  const res = await api('/v1/voices');
  const body = await res.json();
  const list = Array.isArray(body) ? body : body.voices || [];
  // Las clonadas primero; la voz por defecto del motor al final.
  state.voices = list.sort((a, b) => (a.voice_id === 'default') - (b.voice_id === 'default'));
  if (!state.voices.some((v) => v.voice_id === state.selected)) {
    state.selected = state.voices[0]?.voice_id || '';
  }
  renderVoices();
}

function renderVoices() {
  const ul = $('#voices');
  ul.innerHTML = '';
  if (!state.voices.length) {
    ul.innerHTML = '<li class="muted small">Aún no hay voces.</li>';
  }
  for (const v of state.voices) {
    const li = document.createElement('li');
    li.className = 'voice' + (v.voice_id === state.selected ? ' sel' : '');
    li.tabIndex = 0;
    const isDefault = v.voice_id === 'default';
    const lang = v.labels?.language;
    li.innerHTML = `
      <span class="av"></span>
      <span class="meta"><b></b><span></span></span>
      ${isDefault ? '' : '<button class="del" type="button" title="Borrar voz" aria-label="Borrar voz">✕</button>'}`;
    const name = isDefault ? 'Voz del motor' : v.name || v.voice_id;
    $('.av', li).textContent = name.slice(0, 1).toUpperCase();
    $('.av', li).style.background = isDefault ? '#888' : colorFor(v.voice_id);
    $('.meta b', li).textContent = name;
    $('.meta span', li).textContent = isDefault ? 'Predeterminada' : 'Clonada' + (lang && lang !== 'Auto' ? ' · ' + lang : '');
    li.addEventListener('click', (e) => {
      if (e.target.closest('.del')) return;
      selectVoice(v.voice_id);
    });
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') selectVoice(v.voice_id); });
    const del = $('.del', li);
    if (del) del.addEventListener('click', () => deleteVoice(v));
    ul.appendChild(li);
  }
  for (const sel of $$('.voiceSelect')) {
    sel.innerHTML = '';
    for (const v of state.voices) {
      const o = document.createElement('option');
      o.value = v.voice_id;
      o.textContent = v.voice_id === 'default' ? 'Voz del motor (predeterminada)' : v.name || v.voice_id;
      sel.appendChild(o);
    }
    sel.value = state.selected;
  }
}

function selectVoice(id) {
  state.selected = id;
  localStorage.setItem('cv.voice', id);
  renderVoices();
}

async function deleteVoice(v) {
  if (!confirm(`¿Borrar la voz “${v.name}”? Esta acción no se puede deshacer.`)) return;
  try {
    await api('/v1/voices/' + encodeURIComponent(v.voice_id), { method: 'DELETE' });
    toast('Voz borrada');
    await loadVoices();
  } catch (err) {
    toast(explainError(err), 6000);
  }
}

/* ───────────── audio: WAV, análisis, dibujo ───────────── */

async function decode(blob) {
  const buf = await blob.arrayBuffer();
  return await audioCtx().decodeAudioData(buf);
}

// Mezcla a mono y remuestrea a 24 kHz (suficiente para voz y liviano de enviar).
async function toMono24k(audio) {
  const rate = 24000;
  const len = Math.ceil(audio.duration * rate);
  const off = new OfflineAudioContext(1, len, rate);
  const src = off.createBufferSource();
  src.buffer = audio;
  src.connect(off.destination);
  src.start();
  const out = await off.startRendering();
  return out.getChannelData(0);
}

function encodeWav(samples, rate) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

// Recorta silencios al inicio y al final, dejando un pequeño margen.
function trimSilence(x, rate) {
  const win = Math.round(rate * 0.02);
  const thr = 0.01;
  let a = 0, b = x.length;
  const rms = (i) => { let s = 0; for (let j = i; j < Math.min(i + win, x.length); j++) s += x[j] * x[j]; return Math.sqrt(s / win); };
  while (a < x.length && rms(a) < thr) a += win;
  while (b > a && rms(Math.max(0, b - win)) < thr) b -= win;
  const pad = Math.round(rate * 0.15);
  return x.subarray(Math.max(0, a - pad), Math.min(x.length, b + pad));
}

function analyse(x, rate) {
  let peak = 0, sum = 0, clip = 0;
  for (const s of x) {
    const a = Math.abs(s);
    if (a > peak) peak = a;
    if (a > 0.99) clip++;
    sum += s * s;
  }
  return { duration: x.length / rate, peak, rms: Math.sqrt(sum / (x.length || 1)), clipRatio: clip / (x.length || 1) };
}

function qualityReport(q) {
  const tips = [];
  let ok = true;
  if (q.duration < 5) { tips.push('muy corta (graba al menos 10 s)'); ok = false; }
  else if (q.duration < 10) tips.push('algo corta; 10–30 s da mejor parecido');
  else if (q.duration > 60) tips.push('larga; con 30 s basta');
  if (q.rms < 0.015) { tips.push('volumen muy bajo, acércate al micrófono'); ok = false; }
  if (q.clipRatio > 0.001) { tips.push('hay saturación, aléjate un poco'); ok = false; }
  const text = `Duración ${q.duration.toFixed(1)} s · ` +
    (tips.length ? (ok ? 'Bien, aunque ' : 'Ojo: ') + tips.join('; ') + '.' : 'Buena calidad para clonar ✓');
  return { text, ok: ok && !tips.length };
}

function drawWave(canvas, x) {
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  g.clearRect(0, 0, W, H);
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent');
  const step = x.length / W;
  for (let i = 0; i < W; i++) {
    let mx = 0;
    const end = Math.min(x.length, Math.floor((i + 1) * step));
    for (let j = Math.floor(i * step); j < end; j++) { const a = Math.abs(x[j]); if (a > mx) mx = a; }
    const h = Math.max(1, mx * H * 0.95);
    g.fillRect(i, (H - h) / 2, 1, h);
  }
}

/* ───────────── grabadora ───────────── */

class Recorder {
  constructor(root, kind) {
    this.root = root;
    this.kind = kind;
    this.mic = $('.mic', root);
    this.time = $('.rec-time', root);
    this.meter = $('.meter', root);
    this.hint = $('.rec-hint', root);
    this.maxSec = kind === 'clone' ? 60 : 120;
    this.mic.addEventListener('click', () => (this.rec ? this.stop() : this.start()));
    $('input[type=file]', root).addEventListener('change', (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) handleSample(this.kind, f, f.name);
    });
  }

  async start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      toast('Tu navegador no permite grabar aquí. Usa “Subir archivo”, o abre la página por https/localhost.', 6000);
      return;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch {
      toast('No se pudo usar el micrófono. Revisa los permisos del navegador.', 5000);
      return;
    }
    const ctx = audioCtx();
    await ctx.resume();
    this.src = ctx.createMediaStreamSource(this.stream);
    this.an = ctx.createAnalyser();
    this.an.fftSize = 1024;
    this.src.connect(this.an);
    this.levels = [];

    this.chunks = [];
    this.rec = new MediaRecorder(this.stream);
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.onstop = () => this.finish();
    this.rec.start(250);
    this.t0 = performance.now();
    this.mic.classList.add('on');
    this.mic.setAttribute('aria-label', 'Detener');
    this.hint.textContent = 'Grabando… pulsa de nuevo para terminar';
    this.loop();
  }

  loop() {
    if (!this.rec) return;
    const el = (performance.now() - this.t0) / 1000;
    this.time.textContent = fmtTime(el) + (this.kind === 'clone' && el < 10 ? '  · sigue hablando…' : '');
    const d = new Float32Array(this.an.fftSize);
    this.an.getFloatTimeDomainData(d);
    let pk = 0;
    for (const s of d) pk = Math.max(pk, Math.abs(s));
    this.levels.push(pk);
    const g = this.meter.getContext('2d');
    const W = this.meter.width, H = this.meter.height;
    g.clearRect(0, 0, W, H);
    const bars = this.levels.slice(-Math.floor(W / 4));
    bars.forEach((l, i) => {
      const h = Math.max(2, Math.min(1, l * 1.4) * H);
      g.fillStyle = l > 0.98 ? '#ff5d5d' : '#b388ff';
      g.fillRect(i * 4, (H - h) / 2, 3, h);
    });
    if (el >= this.maxSec) { this.stop(); return; }
    this.raf = requestAnimationFrame(() => this.loop());
  }

  stop() {
    if (!this.rec) return;
    cancelAnimationFrame(this.raf);
    this.rec.stop();
    this.stream.getTracks().forEach((t) => t.stop());
    this.src.disconnect();
    this.mic.classList.remove('on');
    this.mic.setAttribute('aria-label', 'Grabar');
    this.hint.textContent = 'Pulsa el micrófono para grabar otra vez';
  }

  finish() {
    const blob = new Blob(this.chunks, { type: this.rec.mimeType || 'audio/webm' });
    this.rec = null;
    handleSample(this.kind, blob, 'grabacion');
  }
}

async function handleSample(kind, blob, name) {
  const box = $(kind === 'clone' ? '#cloneSample' : '#convertSample');
  let sample;
  try {
    const decoded = await decode(blob);
    let x = await toMono24k(decoded);
    x = trimSilence(x, 24000);
    const q = analyse(x, 24000);
    sample = { blob: encodeWav(x, 24000), name: name.replace(/\.[^.]+$/, '') + '.wav', duration: q.duration };
    drawWave($('.wave', box), x);
    $('.wave', box).hidden = false;
    const qEl = $('.quality', box);
    if (qEl) {
      const r = qualityReport(q);
      qEl.textContent = r.text;
      qEl.className = 'small quality ' + (r.ok ? 'ok' : 'warn');
    }
  } catch {
    // El navegador no pudo decodificarlo (p. ej. un video): se envía tal cual
    // y VoiceStudio lo convierte.
    sample = { blob, name: name || 'audio', duration: 0 };
    $('.wave', box).hidden = true;
    const qEl = $('.quality', box);
    if (qEl) { qEl.textContent = 'No pude analizar este archivo aquí; VoiceStudio intentará procesarlo.'; qEl.className = 'small quality warn'; }
  }
  state.samples[kind] = sample;
  const audio = $('audio', box);
  if (audio.src) URL.revokeObjectURL(audio.src);
  audio.src = URL.createObjectURL(sample.blob);
  box.hidden = false;
  if (kind === 'clone' && !$('#voiceName').value.trim()) {
    $('#voiceName').value = 'Mi voz ' + new Date().toLocaleDateString('es');
  }
  refreshButtons();
}

/* ───────────── acciones ───────────── */

function refreshButtons() {
  $('#createVoiceBtn').disabled = !(state.samples.clone && $('#consent').checked && $('#voiceName').value.trim());
  $('#convertBtn').disabled = !state.samples.convert;
}

function requireConnection() {
  if (state.connected) return true;
  toast('Primero conéctate con VoiceStudio (paso 1).');
  $('#connCard').scrollIntoView({ behavior: 'smooth' });
  return false;
}

async function createVoice() {
  if (!requireConnection()) return;
  const btn = $('#createVoiceBtn');
  const s = state.samples.clone;
  const fd = new FormData();
  fd.append('name', $('#voiceName').value.trim());
  fd.append('files', s.blob, s.name);
  const lang = LANGS.find((l) => l[0] === $('#voiceLang').value);
  fd.append('labels', JSON.stringify({ language: lang ? lang[2] : 'Auto' }));
  setBusy(btn, true, 'Creando voz…');
  setMsg('cloneMsg', '');
  try {
    const res = await api('/v1/voices/add', { method: 'POST', body: fd });
    const { voice_id } = await res.json();
    await loadVoices();
    selectVoice(voice_id);
    setMsg('cloneMsg', '¡Voz creada! Ahora ve a “Generar habla” para escucharla.', 'ok');
    toast('Voz clonada lista ✓');
    showTab('speak');
    $('#speakText').focus();
  } catch (err) {
    setMsg('cloneMsg', explainError(err), 'err');
  } finally {
    setBusy(btn, false);
    refreshButtons();
  }
}

const EXT = { mp3: 'mp3', wav: 'wav', opus: 'opus' };

async function speak() {
  if (!requireConnection()) return;
  const text = $('#speakText').value.trim();
  if (!text) { setMsg('speakMsg', 'Escribe algún texto primero.', 'warn'); return; }
  const voice = $('#speakVoice').value || 'default';
  const format = $('#format').value;
  const body = {
    text,
    model_id: 'eleven_multilingual_v2',
    voice_settings: { speed: parseFloat($('#speed').value) },
  };
  if ($('#speakLang').value) body.language_code = $('#speakLang').value;
  const btn = $('#speakBtn');
  setBusy(btn, true, 'Generando… (puede tardar)');
  setMsg('speakMsg', '');
  const t0 = performance.now();
  try {
    const res = await api(`/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=${format}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const blob = await res.blob();
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    addResult({ blob, text, voice, ext: EXT[format.split('_')[0]], note: `generado en ${secs} s` });
    setMsg('speakMsg', '');
  } catch (err) {
    setMsg('speakMsg', explainError(err), 'err');
  } finally {
    setBusy(btn, false);
  }
}

async function convert() {
  if (!requireConnection()) return;
  const voice = $('#convertVoice').value || 'default';
  const s = state.samples.convert;
  const fd = new FormData();
  fd.append('audio', s.blob, s.name);
  const btn = $('#convertBtn');
  setBusy(btn, true, 'Convirtiendo…');
  setMsg('convertMsg', '');
  try {
    const res = await api(`/v1/speech-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, { method: 'POST', body: fd });
    const blob = await res.blob();
    const respoken = res.headers.get('X-OmniVoice-Fallback') === 'respoken';
    addResult({ blob, text: '(conversión de voz)', voice, ext: 'mp3', note: respoken ? 'transcrito y vuelto a decir' : 'conversión' });
    if (respoken) setMsg('convertMsg', 'No hay motor de conversión instalado: se transcribió y se volvió a decir con la voz elegida.', 'warn');
  } catch (err) {
    setMsg('convertMsg', explainError(err), 'err');
  } finally {
    setBusy(btn, false);
    refreshButtons();
  }
}

function addResult({ blob, text, voice, ext, note }) {
  const v = state.voices.find((x) => x.voice_id === voice);
  const vname = voice === 'default' ? 'Voz del motor' : v?.name || voice;
  const url = URL.createObjectURL(blob);
  const li = document.createElement('li');
  li.innerHTML = `<div class="head"><span></span><a download>Descargar ⤓</a></div><p class="txt"></p><audio controls></audio>`;
  $('.head span', li).textContent = `${vname} · ${note}`;
  $('.txt', li).textContent = text;
  const a = $('a', li);
  a.href = url;
  a.download = `${vname.replace(/[^\w\- áéíóúñ]/gi, '').trim() || 'voz'}-${Date.now()}.${ext}`;
  const audio = $('audio', li);
  audio.src = url;
  $('#results').prepend(li);
  $('#resultsCard').hidden = false;
  audio.play().catch(() => {});
}

/* ───────────── pestañas e inicio ───────────── */

function showTab(name) {
  for (const t of $$('.tab')) {
    const on = t.dataset.tab === name;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', on);
  }
  for (const p of $$('.panel')) p.hidden = p.id !== 'panel-' + name;
}

function fillLangs(sel) {
  for (const [iso, es] of LANGS) {
    const o = document.createElement('option');
    o.value = iso;
    o.textContent = es;
    sel.appendChild(o);
  }
}

function newScript() {
  const cur = $('#scriptText').textContent;
  const opts = SCRIPTS.filter((s) => s !== cur);
  $('#scriptText').textContent = opts[Math.floor(Math.random() * opts.length)];
}

function init() {
  $('#baseUrl').value = state.base;
  $('#apiKey').value = state.key;
  const origin = location.origin && location.origin !== 'null' ? location.origin : 'http://localhost:8000';
  for (const el of $$('.originVal')) el.textContent = origin;
  $('#fileWarn').hidden = location.protocol !== 'file:';

  fillLangs($('#voiceLang'));
  fillLangs($('#speakLang'));
  newScript();

  new Recorder($('.recorder[data-rec=clone]'), 'clone');
  new Recorder($('.recorder[data-rec=convert]'), 'convert');

  $('#connectBtn').addEventListener('click', connect);
  $('#statusPill').addEventListener('click', () => $('#connCard').scrollIntoView({ behavior: 'smooth' }));
  $('#refreshVoices').addEventListener('click', () => (state.connected ? loadVoices().catch((e) => toast(explainError(e))) : connect()));
  $('#newScript').addEventListener('click', newScript);
  $('#consent').addEventListener('change', refreshButtons);
  $('#voiceName').addEventListener('input', refreshButtons);
  $('#createVoiceBtn').addEventListener('click', createVoice);
  $('#speakBtn').addEventListener('click', speak);
  $('#convertBtn').addEventListener('click', convert);
  $('#speakText').addEventListener('input', (e) => ($('#charCount').textContent = `${e.target.value.length} / 4096`));
  $('#speakText').addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') speak(); });
  $('#speed').addEventListener('input', (e) => ($('#speedVal').textContent = parseFloat(e.target.value).toFixed(2) + '×'));
  for (const sel of $$('.voiceSelect')) sel.addEventListener('change', (e) => selectVoice(e.target.value));
  for (const t of $$('.tab')) t.addEventListener('click', () => showTab(t.dataset.tab));
  $('#clearResults').addEventListener('click', () => {
    for (const a of $$('#results a')) URL.revokeObjectURL(a.href);
    $('#results').innerHTML = '';
    $('#resultsCard').hidden = true;
  });
  for (const inp of [$('#baseUrl'), $('#apiKey')]) inp.addEventListener('keydown', (e) => e.key === 'Enter' && connect());

  connect(); // intento silencioso al abrir
}

init();
