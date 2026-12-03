// Weather AI — počasie z Open-Meteo priamo v prehliadači, komentár z /api/commentary (Gemini).
import { LANGS, PERSONAS, T, wmo } from './i18n.js?v=1';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const CACHE_KEY = 'weather:v2';
const PLACE_KEY = 'weather:place';
const PERSONA_KEY = 'weather:persona';
const FRESH_MS = 30 * 60 * 1000;

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* súkromné okno */ } },
};

const state = {
  lang: pickLang(),
  persona: PERSONAS.includes(store.get(PERSONA_KEY)) ? store.get(PERSONA_KEY) : 'cynic',
  place: store.get(PLACE_KEY), // {lat, lon, name, gps}
  wx: null,
  comm: null,       // {cynic:{text,outfit},…}
  commLang: null,
  commState: 'idle', // idle | loading | error | ok
  fetchedAt: 0,
};
const t = () => T[state.lang];

function pickLang() {
  const q = new URLSearchParams(location.search).get('lang');
  if (LANGS.includes(q)) { store.set('weather:lang', q); return q; }
  const saved = store.get('weather:lang');
  if (LANGS.includes(saved)) return saved;
  const nav = (navigator.language || 'en').slice(0, 2);
  return LANGS.includes(nav) ? nav : 'en';
}

// ---------- Ikony ----------
const ICONS = {
  clear: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>',
  night: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z"/>',
  partly: '<path d="M8.5 4.8a3.6 3.6 0 0 1 5.6 2.1M4 9.8a3.6 3.6 0 0 1 1.7-3.9M3.2 4.2l1.2 1.2"/><path d="M7.5 19.5h9.8a3.7 3.7 0 0 0 .4-7.4 5.2 5.2 0 0 0-10-.6 4 4 0 0 0-.2 8Z"/>',
  cloudy: '<path d="M7 18.5h10.3a4 4 0 0 0 .5-8 5.6 5.6 0 0 0-10.8-.6A4.3 4.3 0 0 0 7 18.5Z"/>',
  fog: '<path d="M4 9h16M6 13h13M4 17h14"/>',
  rain: '<path d="M7 14.5h10.3a4 4 0 0 0 .5-8 5.6 5.6 0 0 0-10.8-.6A4.3 4.3 0 0 0 7 14.5Z"/><path d="M9 17.5l-1 2.5M13 17.5l-1 2.5M17 17.5l-1 2.5"/>',
  snow: '<path d="M7 14.5h10.3a4 4 0 0 0 .5-8 5.6 5.6 0 0 0-10.8-.6A4.3 4.3 0 0 0 7 14.5Z"/><path d="M9 18.5h.01M13 18.5h.01M17 18.5h.01M11 21h.01M15 21h.01" stroke-width="2.4"/>',
  storm: '<path d="M7 14.5h10.3a4 4 0 0 0 .5-8 5.6 5.6 0 0 0-10.8-.6A4.3 4.3 0 0 0 7 14.5Z"/><path d="M12.5 15.5 10.5 19h3l-2 3.5"/>',
};
const icon = (sky, night = false) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[sky === 'clear' && night ? 'night' : sky] || ICONS.cloudy}</svg>`;

// ---------- Dáta ----------
async function fetchWeather({ lat, lon }) {
  const u = new URL('https://api.open-meteo.com/v1/forecast');
  u.search = new URLSearchParams({
    latitude: lat.toFixed(4), longitude: lon.toFixed(4),
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,is_day,weather_code',
    hourly: 'temperature_2m,weather_code',
    daily: 'temperature_2m_max,temperature_2m_min,weather_code',
    forecast_days: '3', timezone: 'auto',
  });
  const r = await fetch(u);
  if (!r.ok) throw new Error('weather ' + r.status);
  const d = await r.json();
  const today = d.current.time.slice(0, 10);
  const hours = [];
  d.hourly.time.forEach((tm, i) => {
    if (tm.startsWith(today)) hours.push({ h: +tm.slice(11, 13), temp: d.hourly.temperature_2m[i], code: d.hourly.weather_code[i] });
  });
  const day = (i) => ({ max: d.daily.temperature_2m_max[i], min: d.daily.temperature_2m_min[i], code: d.daily.weather_code[i], date: d.daily.time[i] });
  return {
    temp: d.current.temperature_2m,
    feels: d.current.apparent_temperature,
    humidity: d.current.relative_humidity_2m,
    wind: d.current.wind_speed_10m,
    code: d.current.weather_code,
    isDay: d.current.is_day === 1,
    time: d.current.time,
    hours,
    days: [day(1), day(2)],
  };
}

async function reverseName(lat, lon) {
  try {
    const u = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=12&accept-language=${state.lang}`;
    const a = (await (await fetch(u)).json()).address || {};
    return a.city || a.town || a.village || a.hamlet || a.suburb || a.municipality || a.county || null;
  } catch { return null; }
}

async function searchPlaces(q) {
  const u = `https://geocoding-api.open-meteo.com/v1/search?count=6&language=${state.lang}&name=${encodeURIComponent(q)}`;
  const r = await fetch(u);
  if (!r.ok) throw new Error('geo');
  return (await r.json()).results || [];
}

async function fetchCommentary(wx, lang) {
  const r = await fetch('/api/commentary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      lang,
      w: {
        temp: wx.temp, feels: wx.feels, humidity: wx.humidity, wind: wx.wind, code: wx.code, isDay: wx.isDay,
        parts: [8, 12, 20].map((h) => wx.hours.find((x) => x.h === h)?.temp ?? null),
        days: wx.days.map(({ max, min, code }) => ({ max, min, code })),
      },
    }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.commentaries) throw new Error(data.error || 'ai');
  return data.commentaries;
}

function geolocate() {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('nogeo'));
    navigator.geolocation.getCurrentPosition(
      (p) => res({ lat: p.coords.latitude, lon: p.coords.longitude }),
      rej,
      { timeout: 10000, maximumAge: 10 * 60 * 1000 },
    );
  });
}

function km(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

// ---------- Tok ----------
async function load(place, { force = false } = {}) {
  state.place = place;
  store.set(PLACE_KEY, place);

  const cached = store.get(CACHE_KEY);
  if (!force && cached && km(cached.place, place) < 5 && Date.now() - cached.at < FRESH_MS) {
    Object.assign(state, { wx: cached.wx, fetchedAt: cached.at });
    if (cached.lang === state.lang && cached.comm) Object.assign(state, { comm: cached.comm, commLang: cached.lang, commState: 'ok' });
    render();
    if (state.commState !== 'ok') loadCommentary();
    return;
  }

  if (!state.wx) showStatus(t().loading, { loading: true });
  setSpinning(true);
  try {
    state.wx = await fetchWeather(place);
    state.fetchedAt = Date.now();
    state.comm = null;
    state.commState = 'idle';
    render();
    saveCache();
    loadCommentary();
  } catch {
    if (!state.wx) showStatus(t().weather_error, { retry: () => load(place, { force: true }) });
  } finally {
    setSpinning(false);
  }
}

async function loadCommentary() {
  const lang = state.lang;
  state.commState = 'loading';
  renderCard();
  try {
    const comm = await fetchCommentary(state.wx, lang);
    if (lang !== state.lang) return;
    Object.assign(state, { comm, commLang: lang, commState: 'ok' });
    saveCache();
  } catch {
    if (lang === state.lang) state.commState = 'error';
  }
  renderCard();
}

function saveCache() {
  store.set(CACHE_KEY, {
    place: state.place, at: state.fetchedAt, wx: state.wx,
    lang: state.commLang, comm: state.commState === 'ok' ? state.comm : null,
  });
}

async function locate() {
  showStatus(t().loading, { loading: true });
  try {
    const pos = await geolocate();
    const name = await reverseName(pos.lat, pos.lon);
    await load({ ...pos, name: name || `${pos.lat.toFixed(2)}, ${pos.lon.toFixed(2)}`, gps: true }, { force: true });
  } catch {
    showPlaceForm(t().geo_denied);
  }
}

// Ak je poloha z GPS a povolenie už je udelené, ticho skontrolujeme, či sa človek nepresunul.
async function recheckGps() {
  if (!state.place?.gps || !navigator.permissions) return;
  try {
    const p = await navigator.permissions.query({ name: 'geolocation' });
    if (p.state !== 'granted') return;
    const pos = await geolocate();
    if (km(pos, state.place) < 5) return;
    const name = await reverseName(pos.lat, pos.lon);
    load({ ...pos, name: name || state.place.name, gps: true }, { force: true });
  } catch { /* nevadí, ostane posledné miesto */ }
}

// ---------- Vykreslenie ----------
function views(...shown) {
  for (const el of $$('[data-view]')) el.hidden = !shown.includes(el.dataset.view);
}

function setSpinning(on) { $('[data-action="refresh"]').classList.toggle('spin', on); }

function showStatus(text, { loading = false, retry = null } = {}) {
  views('status', ...(state.wx ? ['main'] : []));
  const p = $('[data-status]');
  p.textContent = text;
  p.classList.toggle('loading', loading);
  const btn = $('[data-action="retry"]');
  btn.hidden = !retry;
  btn.onclick = retry;
  paintChrome();
}

function showIntro() {
  views('intro', 'place');
  $('[data-place-msg]').hidden = true;
  $('[data-gps-link]').hidden = true;
  $('.place-or').hidden = false;
  paintChrome();
}

function showPlaceForm(msg) {
  views('place', ...(state.wx ? ['main'] : []));
  const m = $('[data-place-msg]');
  m.textContent = msg || '';
  m.hidden = !msg;
  $('.place-or').hidden = true;
  $('[data-gps-link]').hidden = false;
  $('[data-results]').innerHTML = '';
  paintChrome();
  $('#city').focus();
}

function paintChrome() {
  const has = !!state.wx && !$('[data-view="now"]').hidden;
  $('.place-btn').hidden = !state.place || !state.wx;
  $('.sky-actions').hidden = !has;
  $('[data-place]').textContent = state.place?.name || '';
  // farba stavového riadku = horná farba oblohy
  requestAnimationFrame(() => {
    const c = getComputedStyle($('.sky')).getPropertyValue('--sky-a').trim();
    if (c) $('meta[name="theme-color"]').content = c;
  });
}

function render() {
  const w = state.wx, L = t();
  const m = wmo(w.code);
  const sky = $('.sky');
  sky.dataset.sky = m.sky;
  sky.dataset.night = w.isDay ? '0' : '1';

  $('[data-temp]').textContent = Math.round(w.temp);
  $('[data-cond]').textContent = L.wmo[m.key];
  $('[data-feels]').textContent = `· ${L.feels} ${Math.round(w.feels)}°`;
  renderCurve();
  renderFacts();
  renderTabs();
  renderCard();
  $('[data-updated]').textContent = `${L.updated} ${new Date(state.fetchedAt).toLocaleTimeString(state.lang, { hour: '2-digit', minute: '2-digit' })} · Open-Meteo`;
  views('now', 'main');
  paintChrome();
}

function renderCurve() {
  const hours = state.wx.hours;
  const svg = $('[data-curve]'), labels = $('[data-curve-labels]');
  if (hours.length < 2) { svg.innerHTML = ''; labels.innerHTML = ''; return; }
  const W = 240, H = 60;
  const temps = hours.map((x) => x.temp);
  const lo = Math.min(...temps), hi = Math.max(...temps), span = Math.max(hi - lo, 4);
  const mid = (lo + hi) / 2;
  const X = (h) => (h / 23) * W;
  const Y = (v) => H / 2 - ((v - mid) / span) * (H - 8);
  const pts = hours.map((x) => [X(x.h), Y(x.temp)]);
  // vyhladená krivka (Catmull-Rom → Bézier)
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  const nowH = +state.wx.time.slice(11, 13) + +state.wx.time.slice(14, 16) / 60;
  const nowPt = [X(nowH), Y(interp(hours, nowH))];
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = `
    <path class="c-area" d="${d} L${W},${H + 14} L0,${H + 14} Z"/>
    ${[8, 12, 20].map((h) => `<line class="c-tick" x1="${X(h)}" x2="${X(h)}" y1="0" y2="${H + 14}"/>`).join('')}
    <path class="c-line" d="${d}"/>`;
  const dot = $('.now-dot');
  dot.style.left = `${(nowPt[0] / W) * 100}%`;
  dot.style.top = `${(nowPt[1] / H) * 74}px`;
  const L = t();
  labels.innerHTML = [[8, L.morning], [12, L.noon], [20, L.evening]].map(([h, name]) => {
    const x = hours.find((e) => e.h === h);
    if (!x) return '';
    const isNow = Math.abs(nowH - h) < 1.5;
    return `<span style="left:${(h / 23) * 100}%"${isNow ? ' class="is-now"' : ''}><b>${Math.round(x.temp)}°</b>${name}</span>`;
  }).join('');
}

function interp(hours, h) {
  const a = hours.find((x) => x.h === Math.floor(h)), b = hours.find((x) => x.h === Math.ceil(h)) || a;
  if (!a) return hours[0].temp;
  return a.temp + (b.temp - a.temp) * (h - Math.floor(h));
}

function renderFacts() {
  const w = state.wx, L = t();
  const dayName = (date) => {
    const s = new Date(date + 'T12:00').toLocaleDateString(state.lang, { weekday: 'long' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  const day = (d, label) => {
    const m = wmo(d.code);
    return `<div><dt>${label} · ${L.wmo[m.key]}</dt><dd>${Math.round(d.max)}°<small>${Math.round(d.min)}°</small>${icon(m.sky)}</dd></div>`;
  };
  $('[data-facts]').innerHTML = `
    <div><dt>${L.wind}</dt><dd>${Math.round(w.wind)}<small>km/h</small></dd></div>
    <div><dt>${L.humidity}</dt><dd>${Math.round(w.humidity)}<small>%</small></dd></div>
    ${day(w.days[0], L.tomorrow)}
    ${day(w.days[1], dayName(w.days[1].date))}`;
}

function renderTabs() {
  const L = t();
  $('[data-tabs]').innerHTML = PERSONAS.map((p) =>
    `<button type="button" class="tab" role="tab" data-persona="${p}" aria-selected="${p === state.persona}">${L.names[p]}</button>`).join('');
}

function renderCard(animate = false) {
  const card = $('[data-card]'), L = t(), p = state.persona, w = state.wx;
  card.dataset.persona = p;
  const kicker = $('[data-card-kicker]'), mark = $('[data-card-mark]');
  const today = w.time.slice(0, 10).replaceAll('-', '');
  kicker.textContent = {
    cynic: L.heads.cynic,
    theory: `${L.heads.theory} WX-${today}`,
    coach: L.heads.coach,
    optimist: [L.heads.optimist, state.place?.name].filter(Boolean).join(' · '),
  }[p];
  mark.innerHTML = {
    cynic: '<b>★</b>☆☆☆☆',
    theory: L.stamp,
    coach: `${Math.round(w.temp)}°`,
    optimist: `${Math.round(w.temp)}°`,
  }[p];

  const text = $('[data-card-text]'), outfit = $('[data-card-outfit]'), retry = $('[data-action="retry-ai"]');
  retry.hidden = state.commState !== 'error';
  if (state.commState === 'ok' && state.comm?.[p]) {
    text.classList.remove('skeleton');
    text.textContent = state.comm[p].text;
    $('[data-outfit]').textContent = state.comm[p].outfit;
    outfit.hidden = false;
  } else if (state.commState === 'error') {
    text.classList.remove('skeleton');
    text.textContent = L.ai_error;
    outfit.hidden = true;
  } else {
    text.classList.add('skeleton');
    text.innerHTML = `<i></i><i></i><i></i><span class="writing">${L.names[p]} ${L.writing}</span>`;
    outfit.hidden = true;
  }
  if (animate) { card.classList.remove('swap'); void card.offsetWidth; card.classList.add('swap'); }
}

function renderLangs() {
  $('[data-langs]').innerHTML = LANGS.map((l) =>
    `<button type="button" data-lang="${l}" aria-current="${l === state.lang}">${l}</button>`).join('');
}

function applyStatic() {
  const L = t();
  document.documentElement.lang = state.lang;
  for (const el of $$('[data-t]')) el.textContent = L[el.dataset.t];
  for (const el of $$('[data-t-label]')) { el.setAttribute('aria-label', L[el.dataset.tLabel]); el.title = L[el.dataset.tLabel]; }
  for (const el of $$('[data-t-ph]')) el.placeholder = L[el.dataset.tPh];
  $('.place-btn').setAttribute('aria-label', L.place);
  renderLangs();
}

// ---------- Zdieľanie: obrázok 1080×1350 kreslený na canvas ----------
const SHARE_STYLE = {
  cynic:    { bg: '#ffffff', ink: '#121417', font: '"Critic"', size: 64, lh: 1.18, upper: false },
  theory:   { bg: '#d8c28c', ink: '#2a2316', font: '"Dossier"', size: 42, lh: 1.5, upper: false },
  coach:    { bg: '#e2382b', ink: '#ffffff', font: '"Poster"', size: 62, lh: 1.08, upper: true },
  optimist: { bg: '#ffe1ea', ink: '#7b2547', font: '"Postcard"', size: 70, lh: 1.08, upper: false },
};

async function share() {
  const p = state.persona, c = state.comm?.[p];
  if (!c) return;
  const btn = $('[data-action="share"]');
  btn.disabled = true;
  try {
    const st = SHARE_STYLE[p];
    await Promise.all([
      document.fonts.load(`${st.size}px ${st.font}`, c.text),
      document.fonts.load('800 200px "Bricolage"'),
      document.fonts.load('600 40px "Hanken"'),
    ]);
    const W = 1080, H = 1350, cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    const css = getComputedStyle($('.sky'));
    const grad = g.createLinearGradient(0, 0, W * .3, 560);
    grad.addColorStop(0, css.getPropertyValue('--sky-a').trim());
    grad.addColorStop(1, css.getPropertyValue('--sky-b').trim());
    g.fillStyle = grad; g.fillRect(0, 0, W, 560);
    g.fillStyle = css.getPropertyValue('--sky-ink').trim() || '#fff';
    g.font = '600 40px "Hanken"'; g.fillText(state.place?.name || '', 72, 110);
    g.font = '800 260px "Bricolage"'; g.fillText(`${Math.round(state.wx.temp)}°`, 56, 400);
    g.font = '600 40px "Hanken"'; g.fillText(t().wmo[wmo(state.wx.code).key], 72, 480);

    g.fillStyle = st.bg; g.fillRect(0, 560, W, H - 560);
    g.fillStyle = st.ink;
    g.font = '700 28px "Hanken"'; g.globalAlpha = .7;
    g.fillText(t().names[p].toUpperCase(), 72, 640); g.globalAlpha = 1;
    let size = st.size, lines;
    const text = st.upper ? c.text.toUpperCase() : c.text;
    do { g.font = `${size}px ${st.font}`; lines = wrap(g, text, W - 144); size -= 2; } while (lines.length * size * st.lh > 400 && size > 24);
    lines.forEach((ln, i) => g.fillText(ln, 72, 720 + i * (size + 2) * st.lh));
    let y = 720 + lines.length * (size + 2) * st.lh + 40;
    g.font = '700 26px "Hanken"'; g.globalAlpha = .7;
    g.fillText(t().outfit.toUpperCase(), 72, y); g.globalAlpha = 1;
    g.font = '500 34px "Hanken"';
    wrap(g, c.outfit, W - 144).slice(0, 3).forEach((ln, i) => g.fillText(ln, 72, y + 50 + i * 44));
    g.font = '500 30px "Hanken"'; g.globalAlpha = .65;
    g.fillText('weather.markuska.cz', 72, H - 64); g.globalAlpha = 1;

    const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
    const file = new File([blob], 'weather-ai.png', { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Weather AI', text: `${c.text}\n\nhttps://weather.markuska.cz` });
    } else {
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'weather-ai.png' });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  } catch (e) {
    if (e?.name !== 'AbortError') console.warn('share', e);
  } finally {
    btn.disabled = false;
  }
}

function wrap(g, text, max) {
  const out = []; let line = '';
  for (const word of text.split(/\s+/)) {
    const test = line ? line + ' ' + word : word;
    if (g.measureText(test).width > max && line) { out.push(line); line = word; } else line = test;
  }
  if (line) out.push(line);
  return out;
}

// ---------- Udalosti ----------
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-action]');
  if (a) {
    const act = a.dataset.action;
    if (act === 'locate') locate();
    if (act === 'refresh' && state.place) load(state.place, { force: true });
    if (act === 'place') { if ($('[data-view="place"]').hidden) showPlaceForm(); else if (state.wx) render(); }
    if (act === 'share') share();
    if (act === 'retry-ai') loadCommentary();
    return;
  }
  const tab = e.target.closest('.tab');
  if (tab && tab.dataset.persona !== state.persona) {
    state.persona = tab.dataset.persona;
    store.set(PERSONA_KEY, state.persona);
    $$('.tab').forEach((b) => b.setAttribute('aria-selected', b === tab));
    renderCard(true);
    return;
  }
  const lang = e.target.closest('[data-lang]');
  if (lang && lang.dataset.lang !== state.lang) {
    state.lang = lang.dataset.lang;
    store.set('weather:lang', state.lang);
    history.replaceState(null, '', location.pathname);
    applyStatic();
    if (state.wx) { render(); if (state.commLang !== state.lang) loadCommentary(); }
    return;
  }
  const res = e.target.closest('[data-result]');
  if (res) {
    const r = JSON.parse(res.dataset.result);
    load(r, { force: true });
  }
});

// šípky medzi záložkami postáv
document.addEventListener('keydown', (e) => {
  if (!e.target.classList?.contains('tab') || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  const tabs = $$('.tab'), i = tabs.indexOf(e.target);
  const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
  next.focus(); next.click();
});

$('.place-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('#city').value.trim();
  if (!q) return;
  const msg = $('[data-place-msg]'), list = $('[data-results]');
  msg.hidden = true;
  try {
    const res = await searchPlaces(q);
    if (!res.length) { msg.textContent = t().not_found; msg.hidden = false; list.innerHTML = ''; return; }
    list.innerHTML = res.map((r) => {
      const sub = [r.admin1, r.country].filter(Boolean).join(', ');
      const data = JSON.stringify({ lat: r.latitude, lon: r.longitude, name: r.name, gps: false }).replaceAll('"', '&quot;');
      return `<li><button type="button" data-result="${data}">${esc(r.name)}<small>${esc(sub)}</small></button></li>`;
    }).join('');
  } catch {
    msg.textContent = t().weather_error; msg.hidden = false;
  }
});

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.place && Date.now() - state.fetchedAt > FRESH_MS) load(state.place);
});
window.addEventListener('resize', () => state.wx && renderCurve());

// ---------- Štart ----------
applyStatic();
if (location.pathname !== '/') history.replaceState(null, '', '/' + location.search);
if (state.place) { load(state.place); recheckGps(); } else showIntro();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
