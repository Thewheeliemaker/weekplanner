import './style.css'
import { supabase } from './supabase.js'
import { dutchHolidays } from './holidays.js'
import { AISLES, AISLE_IDS, MAX_AMOUNT, recogniseAisle, parseItem, formatItem, itemKey, splitInput, completeProduct } from './groceries.js'
import { aisleIcon } from './aisleIcons.js'

const FAMILY = ['Siem', 'Mare', 'Merel', 'Rick']
const COLUMNS = FAMILY.concat(['Algemeen'])
const DAY_ORDER = ['maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag', 'zondag']
const DAY_LABELS = { maandag: 'Maandag', dinsdag: 'Dinsdag', woensdag: 'Woensdag', donderdag: 'Donderdag', vrijdag: 'Vrijdag', zaterdag: 'Zaterdag', zondag: 'Zondag' }
const DAY_ABBR = { maandag: 'Ma', dinsdag: 'Di', woensdag: 'Wo', donderdag: 'Do', vrijdag: 'Vr', zaterdag: 'Za', zondag: 'Zo' }

const state = { entries: [], groceries: [], addType: 'eenmalig', weekOffset: 0, filterWho: null, currentUser: null, addForDate: null, editId: null, detailId: null, weather: null }

// ── preferences ──
function loadPrefs() {
  try { return JSON.parse(localStorage.getItem('wp-prefs') || '{}') } catch { return {} }
}
function savePref(key, val) {
  const p = loadPrefs(); p[key] = val
  try { localStorage.setItem('wp-prefs', JSON.stringify(p)) } catch {}
}
function pref(key, def) { const v = loadPrefs()[key]; return v === undefined ? def : v }

async function dbWrite(action, table, { data, id, ids, silent } = {}) {
  const password = localStorage.getItem('wp-auth')
  let resp
  try {
    resp = await fetch('/api/data', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, action, table, data, id, ids, silent, currentUser: state.currentUser })
    })
  } catch {
    setOffline(true)
    return { error: { message: 'offline' } }
  }
  const result = await resp.json().catch(() => ({ error: 'Ongeldig antwoord' }))
  if (!resp.ok) return { error: { message: result.error } }
  return { data: result.data, error: null }
}

// ── helpers ──
const $ = (id) => document.getElementById(id)
const toastEl = $('toast')
let toastTimer = null
function toast(msg) { toastEl.textContent = msg; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.hidden = true }, 3800) }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]) }
function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s }
// ── offline support ──
// Last successful data loads are kept in localStorage so the app still shows something without internet.
function cacheSave(key, rows) { try { localStorage.setItem('wp-cache-' + key, JSON.stringify({ at: Date.now(), rows })) } catch {} }
function cacheLoad(key) { try { return JSON.parse(localStorage.getItem('wp-cache-' + key) || 'null') } catch { return null } }
let offlineSince = null
function setOffline(on, cachedAt) {
  let el = document.getElementById('offlineBanner')
  if (!on) { if (el) el.hidden = true; offlineSince = null; return }
  if (!el) { el = document.createElement('div'); el.id = 'offlineBanner'; el.className = 'offline-banner'; el.setAttribute('role', 'status'); document.body.prepend(el) }
  if (cachedAt) offlineSince = cachedAt
  const when = offlineSince ? ' Je ziet de versie van ' + new Date(offlineSince).toLocaleString('nl-NL', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) + '.' : ''
  el.textContent = 'Offline.' + when + ' Wijzigen kan weer zodra je internet hebt.'
  el.hidden = false
}
window.addEventListener('offline', () => setOffline(true))
window.addEventListener('online', () => { if (state.currentUser) { loadEntries(); loadGroceries() } })
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}) })
}

// iOS only opens the keyboard when focus() runs synchronously inside the tap, so focus right away
// (the element must already be visible), and retry on the next frame as a fallback for other browsers.
function focusSoon(id) {
  const el = $(id); if (!el) return
  el.focus()
  requestAnimationFrame(() => { if (document.activeElement !== el) el.focus() })
}

// ── snackbar (delete with undo) ──
const snackEl = $('snackbar'), snackMsgEl = $('snackbar-msg'), snackUndoBtn = $('snackbar-undo')
let snackTimer = null
let snackOwner = null
function undoSnack(msg, onUndo, owner = null) {
  clearTimeout(snackTimer); snackMsgEl.textContent = msg; snackEl.hidden = false; snackOwner = owner
  let handled = false
  const close = () => { snackEl.hidden = true; snackUndoBtn.onclick = null }
  snackUndoBtn.onclick = () => { if (handled) return; handled = true; close(); onUndo() }
  snackTimer = setTimeout(() => { if (!handled) close() }, 5000)
}

async function deleteOneWithUndo(table, id, data, label) {
  const { error } = await dbWrite('delete', table, { id })
  if (error) { toast('Verwijderen mislukt.'); return }
  undoSnack(capitalize(label) + ' verwijderd.', async () => {
    const clone = { ...data, id }
    const { error: e2 } = await dbWrite('insert', table, { data: clone, silent: true })
    if (e2) toast('Herstellen mislukt.')
  })
}

// docs: rows in DB shape (snake_case), including id
async function deleteManyWithUndo(table, docs, label) {
  if (docs.length === 0) { toast('Niets te verwijderen.'); return }
  const ids = docs.map(d => d.id)
  const { error } = await dbWrite('delete_many', table, { ids })
  if (error) { toast('Verwijderen mislukt.'); return }
  undoSnack(docs.length + ' item(en) verwijderd (' + label + ').', async () => {
    const { error: e2 } = await dbWrite('insert', table, { data: docs, silent: true })
    if (e2) toast('Herstellen mislukt.')
  })
}

// ── modal ──
const modalOverlay = $('modalOverlay'), modalBox = $('modalBox')
function showChoiceModal(title, message, choices, cancelLabel = 'Annuleren') {
  return new Promise(resolve => {
    modalBox.innerHTML = '<h3>' + esc(title) + '</h3><p class="modal-msg">' + esc(message) + '</p><div class="modal-actions">' +
      choices.map(c => '<button type="button" class="btn ' + (c.variant || 'btn-ghost') + '" data-id="' + esc(c.id) + '">' + esc(c.label) + '</button>').join('') +
      '<button type="button" class="btn btn-ghost" id="modal-cancel">' + esc(cancelLabel) + '</button></div>'
    modalOverlay.hidden = false
    let done = false
    const finish = r => { if (done) return; done = true; modalOverlay.hidden = true; resolve(r) }
    modalBox.querySelectorAll('[data-id]').forEach(btn => btn.addEventListener('click', () => finish(btn.getAttribute('data-id'))))
    $('modal-cancel').addEventListener('click', () => finish(null))
    modalOverlay.addEventListener('click', function oc(ev) { if (ev.target === modalOverlay) { modalOverlay.removeEventListener('click', oc); finish(null) } })
  })
}

// ── weather ──
// ── weather icons: inline SVG so they look the same on every device (emoji differ per platform) ──
// Colours come from CSS (--wx-sun / --wx-cloud / --wx-rain), so light and dark both work.
const WX_PARTS = {
  sun: '<g class="wx-sun"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></g>',
  sunPeek: '<g class="wx-sun"><path d="M12 2v2M4.93 4.93l1.41 1.41M20 12h2M19.07 4.93l-1.41 1.41M15.95 12.65a4 4 0 0 0-5.93-4.13"/></g>',
  cloudLow: '<g class="wx-cloud"><path d="M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z"/></g>',
  cloud: '<g class="wx-cloud"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></g>',
  cloudTop: '<g class="wx-cloud"><path d="M4 14.9A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.5 8.24"/></g>',
  fog: '<g class="wx-cloud"><path d="M4 14.9A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.5 8.24M16 17H7M17 21H9"/></g>',
  drizzle: '<g class="wx-rain"><path d="M8 19v1M8 14v1M16 19v1M16 14v1M12 21v1M12 16v1"/></g>',
  rain: '<g class="wx-rain"><path d="M16 14v6M8 14v6M12 16v6"/></g>',
  snow: '<g class="wx-rain"><path d="M8 15h.01M8 19h.01M12 17h.01M12 21h.01M16 15h.01M16 19h.01"/></g>',
  bolt: '<g class="wx-sun"><path d="m13 12-3 5h4l-3 5"/></g>',
  showerCloud: '<g class="wx-cloud"><path d="M3 20a5 5 0 1 1 8.9-4H13a3 3 0 0 1 2 5.24"/></g>',
  showerRain: '<g class="wx-rain"><path d="M11 20v2M7 19v2"/></g>'
}
function wxKind(code) {
  if (code === 0) return 'sun'
  if (code <= 2) return 'partly'
  if (code === 3) return 'cloud'
  if (code <= 48) return 'fog'
  if (code <= 57) return 'drizzle'
  if (code <= 67) return 'rain'
  if (code <= 77) return 'snow'
  if (code <= 82) return 'showers'
  if (code <= 86) return 'snow'
  return 'thunder'
}
const WX_ICON = {
  sun: WX_PARTS.sun,
  partly: WX_PARTS.sunPeek + WX_PARTS.cloudLow,
  cloud: WX_PARTS.cloud,
  fog: WX_PARTS.fog,
  drizzle: WX_PARTS.cloudTop + WX_PARTS.drizzle,
  rain: WX_PARTS.cloudTop + WX_PARTS.rain,
  snow: WX_PARTS.cloudTop + WX_PARTS.snow,
  showers: WX_PARTS.sunPeek + WX_PARTS.showerCloud + WX_PARTS.showerRain,
  thunder: WX_PARTS.cloudTop + WX_PARTS.bolt
}
function svgIcon(inner, label) {
  return `<svg class="wx-ico" viewBox="0 0 24 24" fill="none" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${label}">${inner}</svg>`
}
function weatherIcon(code) { return svgIcon(WX_ICON[wxKind(code)], weatherDesc(code)) }
function sunHoursIcon() { return svgIcon(WX_PARTS.sun, 'zonuren') }

const weatherCache = { data: null, fetched: 0, weekStart: '' }
let locationCoords = { lat: 52.09, lon: 5.12, name: 'Utrecht' }

async function loadLocation() {
  try {
    const cached = JSON.parse(localStorage.getItem('wp-location') || 'null')
    if (cached && cached.lat) { locationCoords = cached; return }
  } catch {}
  try {
    const { data } = await supabase.from('settings').select('value').eq('id', 'location').single()
    if (data && data.value && data.value.lat) {
      locationCoords = data.value
      try { localStorage.setItem('wp-location', JSON.stringify(locationCoords)) } catch {}
    }
  } catch {}
}

// key: localStorage slot; the week view and the today view each keep their own range
async function fetchWeather(days, key = 'wp-weather') {
  const startStr = ymd(days[0])
  const endStr = ymd(days[days.length - 1])
  const isWeek = key === 'wp-weather'
  const now = Date.now()
  try {
    const cached = JSON.parse(localStorage.getItem(key) || 'null')
    if (cached && cached.weekStart === startStr && cached.end === endStr && (now - cached.fetched) < 3 * 3600000) {
      if (isWeek) { weatherCache.data = cached.data; weatherCache.fetched = cached.fetched; weatherCache.weekStart = startStr }
      return cached.data
    }
  } catch {}
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${locationCoords.lat}&longitude=${locationCoords.lon}&daily=weather_code,temperature_2m_max,precipitation_sum,precipitation_probability_max,sunshine_duration&timezone=Europe/Amsterdam&start_date=${startStr}&end_date=${endStr}`
  try {
    const resp = await fetch(url)
    if (!resp.ok) return null
    const json = await resp.json()
    const result = {}
    const d = json.daily
    for (let i = 0; i < d.time.length; i++) {
      result[d.time[i]] = {
        code: d.weather_code[i],
        temp: Math.round(d.temperature_2m_max[i]),
        rain: Math.round(d.precipitation_sum[i] * 10) / 10,
        rainPct: d.precipitation_probability_max[i],
        sun: Math.round((d.sunshine_duration[i] || 0) / 3600 * 10) / 10
      }
    }
    const store = { data: result, fetched: now, weekStart: startStr, end: endStr }
    try { localStorage.setItem(key, JSON.stringify(store)) } catch {}
    if (isWeek) { weatherCache.data = result; weatherCache.fetched = now; weatherCache.weekStart = startStr }
    return result
  } catch { return null }
}

function weatherHtml(dateStr, weather) {
  if (!weather || !weather[dateStr]) return ''
  const w = weather[dateStr]
  return `<div class="weather-row">${weatherIcon(w.code)} ${w.temp}° ${w.rainPct}% ${w.rain}mm ${sunHoursIcon()}${w.sun}u</div>`
}

const WEATHER_DESC = [[0, 'Zonnig'], [2, 'Half bewolkt'], [3, 'Bewolkt'], [48, 'Mistig'], [55, 'Motregen'], [57, 'Motregen'], [63, 'Regen'], [67, 'IJzel'], [75, 'Sneeuw'], [77, 'Korrelsneeuw'], [82, 'Buien'], [86, 'Sneeuwbuien'], [99, 'Onweer']]
function weatherDesc(code) { for (const [max, label] of WEATHER_DESC) if (code <= max) return label; return 'Bewolkt' }

function weatherChipHtml(dateStr, weather) {
  if (!weather || !weather[dateStr]) return ''
  const w = weather[dateStr]
  return `<span class="weather-chip">${weatherIcon(w.code)} ${w.temp}° ${w.rainPct}% ${w.rain}mm ${sunHoursIcon()}${w.sun}u</span>`
}

// ── date helpers ──
function mondayOf(d) { const x = new Date(d); const day = x.getDay() || 7; x.setDate(x.getDate() - (day - 1)); x.setHours(0, 0, 0, 0); return x }
function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') }
function isoWeekNum(d) {
  const dd = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const dayNum = dd.getUTCDay() || 7
  dd.setUTCDate(dd.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(dd.getUTCFullYear(), 0, 1))
  return Math.ceil(((dd - yearStart) / 86400000 + 1) / 7)
}
function getWeekDays(offsetWeeks) {
  const base = new Date(); base.setDate(base.getDate() + offsetWeeks * 7)
  const monday = mondayOf(base); const days = []
  for (let i = 0; i < 7; i++) { const dd = new Date(monday); dd.setDate(monday.getDate() + i); days.push(dd) }
  return days
}
function dayNameOf(d) { return DAY_ORDER[d.getDay() === 0 ? 6 : d.getDay() - 1] }
function monthDay(str) { return str ? str.slice(5) : '' }
function shortDate(d) { return d.toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' }) }
function fmtDateFull(iso) { try { return new Date(iso + 'T00:00:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' }) } catch { return iso } }
function todayInfo() { const d = new Date(); return { iso: ymd(d), weekday: DAY_LABELS[dayNameOf(d)] } }

// Person colours come from CSS classes (.p-Siem etc.), so light/dark is handled by the stylesheet
function personClass(name) { return 'p-' + (FAMILY.includes(name) ? name : 'Algemeen') }
function chipHtml(who) {
  if (who === 'Algemeen' || !FAMILY.includes(who)) return '<span class="chip p-Algemeen">Algemeen</span>'
  return `<span class="chip ${personClass(who)}">${esc(who)}</span>`
}
// Colour class + optional split style for an entry (first person; two-tone when two people)
function entryColor(e) {
  if (e.category === 'eten') return { cls: 'p-Eten', style: '' }
  const names = whoList(e).filter(n => FAMILY.includes(n))
  if (names.length >= 2) return { cls: personClass(names[0]) + ' is-split', style: `--split-a:var(--${names[0].toLowerCase()}-bg);--split-b:var(--${names[1].toLowerCase()}-bg)` }
  return { cls: personClass(names[0] || 'Algemeen'), style: '' }
}

// ── Supabase data helpers (snake_case ↔ camelCase) ──
function rowToEntry(r) {
  return { id: r.id, title: r.title, who: r.who, type: r.type, weekday: r.weekday, date: r.date, endDate: r.end_date, time: r.time || '', note: r.note || '', category: r.category, skipDates: r.skip_dates || [], source: r.source, opFysiekBord: r.op_fysiek_bord, photoId: r.photo_id, reminderMinutes: r.reminder_minutes, birthYear: r.birth_year, createdAt: r.created_at }
}
function entryToRow(e) {
  return { title: e.title, who: e.who, type: e.type, weekday: e.weekday || null, date: e.date || null, end_date: e.endDate || null, time: e.time || '', note: e.note || '', category: e.category || null, skip_dates: e.skipDates || [], source: e.source || 'handmatig', op_fysiek_bord: e.opFysiekBord ?? false, photo_id: e.photoId || null, reminder_minutes: e.reminderMinutes ?? null, birth_year: e.birthYear || null }
}

// ── data loading ──
async function loadEntries() {
  const cutoff = new Date()
  cutoff.setMonth(cutoff.getMonth() - 3)
  const cutoffStr = ymd(cutoff)
  const [recurring, dated] = await Promise.all([
    supabase.from('entries').select('*').in('type', ['wekelijks', 'jaarlijks']),
    supabase.from('entries').select('*').in('type', ['eenmalig', 'periode']).or('date.gte.' + cutoffStr + ',end_date.gte.' + cutoffStr + ',date.is.null')
  ])
  if (recurring.error || dated.error) {
    const c = cacheLoad('entries')
    if (c) { state.entries = c.rows.map(rowToEntry); setOffline(true, c.at); renderTasks(); renderWeek() }
    else toast('Kon items niet laden.')
    return
  }
  const rows = (recurring.data || []).concat(dated.data || [])
  cacheSave('entries', rows); setOffline(false)
  state.entries = rows.map(rowToEntry)
  renderTasks(); renderWeek()
}
async function loadGroceries() {
  const { data, error } = await supabase.from('boodschappen').select('*').order('created_at', { ascending: true }).limit(300)
  let rows = data
  if (error) { const c = cacheLoad('groceries'); if (!c) { toast('Kon boodschappenlijst niet laden.'); return } rows = c.rows; setOffline(true, c.at) } else cacheSave('groceries', rows)
  state.groceries = rows.map(r => ({ id: r.id, naam: r.naam, afgevinkt: r.afgevinkt, createdAt: r.created_at }))
  renderGroceries()
}

// Archive (for suggestions) and the aisles the family chose themselves
const groceryMeta = { archive: [], aisles: {} }
async function loadGroceryMeta() {
  const { data, error } = await supabase.from('settings').select('id, value').in('id', ['grocery_archive', 'grocery_aisles'])
  const rows = error ? cacheLoad('grocery-meta')?.rows : data
  if (!rows) return
  if (!error) cacheSave('grocery-meta', rows)
  const get = id => rows.find(r => r.id === id)?.value
  groceryMeta.archive = Array.isArray(get('grocery_archive')) ? get('grocery_archive') : []
  groceryMeta.aisles = get('grocery_aisles') || {}
  renderGroceries()
}

// ── realtime subscriptions ──
const notifyBannerEl = $('notifyBanner'), notifyTextEl = $('notifyText'), notifyCloseEl = $('notifyClose')
let notifyTimer = null
function showInAppNotify(msg) {
  notifyTextEl.textContent = msg
  notifyBannerEl.hidden = false
  clearTimeout(notifyTimer)
  notifyTimer = setTimeout(() => { notifyBannerEl.hidden = true }, 6000)
  try { navigator.vibrate?.(200) } catch {}
}
if (notifyCloseEl) notifyCloseEl.addEventListener('click', () => { notifyBannerEl.hidden = true; clearTimeout(notifyTimer) })

// Per-person preference for new-item notifications ('all' | 'mine' | 'none'), shared via settings notify_pref_<Name>
let myNotifyPref = 'all'
async function loadNotifyPref() {
  if (!state.currentUser) return
  try {
    const { data } = await supabase.from('settings').select('value').eq('id', 'notify_pref_' + state.currentUser).maybeSingle()
    myNotifyPref = data && typeof data.value === 'string' ? data.value : 'all'
  } catch {}
  const sel = $('pref-notify-scope'); if (sel) sel.value = myNotifyPref
}
function involvesMe(row) {
  const who = String(row.who || '').split(',').map(x => x.trim())
  return who.includes(state.currentUser) || who.includes('Algemeen')
}

function notifyNewEntry(row) {
  if (myNotifyPref === 'none') return
  if (myNotifyPref === 'mine' && !involvesMe(row)) return
  const title = row.title || 'Nieuw item'
  const who = row.who || ''
  const msg = title + (who && who !== 'Algemeen' ? ' (' + who + ')' : '')
  showInAppNotify('Nieuw op het bord: ' + msg)
}

function subscribeRealtime() {
  supabase.channel('planbord')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'entries' }, (payload) => { notifyNewEntry(payload.new); loadEntries() })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'entries' }, () => loadEntries())
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'entries' }, () => loadEntries())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'boodschappen' }, () => loadGroceries())
    .subscribe()
}

// ── board / task list ──
function getNewSeenAt() { try { return localStorage.getItem('wp-new-seen-at') || '' } catch { return '' } }
function markNewAsSeen() { try { localStorage.setItem('wp-new-seen-at', new Date().toISOString()) } catch {}; updateNewBadge() }

function updateNewBadge() {
  const badge = $('newBadge')
  if (!badge) return
  const seenAt = getNewSeenAt()
  const unread = state.entries.filter(e => !e.opFysiekBord && e.createdAt && e.createdAt > seenAt).length + agendaItems().length
  if (unread > 0) { badge.textContent = unread; badge.hidden = false }
  else badge.hidden = true
  try { if ('setAppBadge' in navigator) { unread > 0 ? navigator.setAppBadge(unread) : navigator.clearAppBadge() } } catch {}
}

function renderTasks() {
  const ul = $('taskList'), empty = $('taskEmpty')
  const pending = state.entries.filter(e => !e.opFysiekBord).slice().reverse()
  const segCnt = $('segBoardCount'); segCnt.textContent = pending.length; segCnt.hidden = pending.length === 0
  renderAgendaTodo()
  updateNewBadge()
  if (pending.length === 0) { ul.innerHTML = ''; empty.hidden = false; return }
  empty.hidden = true
  ul.innerHTML = pending.map(e => {
    let when = e.type === 'eenmalig' ? fmtDateFull(e.date || '')
      : e.type === 'jaarlijks' ? ('Jaarlijks · ' + (e.date ? shortDate(new Date(e.date + 'T00:00:00')) : ''))
      : e.type === 'periode' ? (fmtDateFull(e.date || '') + ' t/m ' + fmtDateFull(e.endDate || ''))
      : (DAY_LABELS[e.weekday] ? 'Elke ' + DAY_LABELS[e.weekday].toLowerCase() : '')
    if (e.time) when += (when ? ' · ' : '') + e.time
    if (e.endDate && e.type === 'wekelijks') when += ' (t/m ' + fmtDateFull(e.endDate) + ')'
    return `<li class="task-row"><button class="task-check" data-id="${esc(e.id)}" aria-label="Markeer als overgezet"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l5 5L20 6"></path></svg></button><div class="task-body"><div class="task-title">${esc(e.title)} ${e.category === 'eten' ? '' : chipHtml(e.who)}</div>${when ? `<div class="task-when mono">${esc(when)}</div>` : ''}${e.note ? `<div class="task-note">${esc(e.note)}</div>` : ''}<span class="task-source">${e.source === 'handmatig' ? 'handmatig' : e.source === 'foto' ? 'via foto' : 'via beschrijving'}</span></div></li>`
  }).join('')
  ul.querySelectorAll('.task-check').forEach(btn => btn.addEventListener('click', async () => {
    const { error } = await dbWrite('update', 'entries', { id: btn.dataset.id, data: { op_fysiek_bord: true } })
    if (error) toast('Kon niet bijwerken.'); else { toast('Overgezet op het bord.'); loadEntries() }
  }))

  const archiveList = $('archiveList'), archiveCount = $('archiveCount')
  const recent = state.entries.slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, 20)
  archiveCount.textContent = `(${recent.length})`
  if (recent.length === 0) { archiveList.innerHTML = '<p class="empty-note">Nog geen items.</p>'; return }
  archiveList.innerHTML = recent.map(e => {
    let when = e.type === 'eenmalig' ? fmtDateFull(e.date || '')
      : e.type === 'jaarlijks' ? ('Jaarlijks · ' + (e.date ? shortDate(new Date(e.date + 'T00:00:00')) : ''))
      : e.type === 'periode' ? (fmtDateFull(e.date || '') + ' t/m ' + fmtDateFull(e.endDate || ''))
      : (DAY_LABELS[e.weekday] ? 'Elke ' + DAY_LABELS[e.weekday].toLowerCase() : '')
    if (e.time) when += (when ? ' · ' : '') + e.time
    return `<li class="task-row"><div class="task-body"><div class="task-title">${esc(e.title)} ${e.category === 'eten' ? '' : chipHtml(e.who)}</div>${when ? `<div class="task-when mono">${esc(when)}</div>` : ''}</div></li>`
  }).join('')
}


// ── work-agenda list: items you're tagged in that you still need to block in your work roster ──
// Done-state per person in settings agenda_done_<Name> as { entryId: signature }. If date/time changes
// after ticking it off, the signature no longer matches and the item comes back as "gewijzigd".
let agendaDone = {}
// Whether this person uses the list at all (settings agenda_enabled_<Name>, off by default).
// Off: no "Mijn werkagenda" switch on the board and no count in the badges.
let agendaEnabled = false
function agendaSig(e) { return [e.type, e.date || '', e.endDate || '', e.weekday || '', e.time || ''].join('|') }
async function loadAgendaDone() {
  if (!state.currentUser) return
  try {
    const me = state.currentUser
    const { data } = await supabase.from('settings').select('id, value').in('id', ['agenda_done_' + me, 'agenda_enabled_' + me])
    const done = (data || []).find(r => r.id === 'agenda_done_' + me)
    const enabled = (data || []).find(r => r.id === 'agenda_enabled_' + me)
    agendaDone = done && done.value && typeof done.value === 'object' && !Array.isArray(done.value) ? done.value : {}
    agendaEnabled = !!(enabled && enabled.value === true)
  } catch {}
  $('pref-agenda').checked = agendaEnabled
  renderAgendaTodo()
}
async function saveAgendaDone() {
  // Drop ids of entries that no longer exist (only when entries are loaded, so nothing is lost offline)
  if (state.entries.length) {
    const ids = new Set(state.entries.map(e => e.id))
    agendaDone = Object.fromEntries(Object.entries(agendaDone).filter(([id]) => ids.has(id)))
  }
  const { error } = await dbWrite('upsert', 'settings', { data: { id: 'agenda_done_' + state.currentUser, value: agendaDone } })
  if (error) toast('Opslaan mislukt.')
  return !error
}
function nextOccurrence(e, today) {
  if (e.type === 'eenmalig') return e.date
  if (e.type === 'periode') return e.date >= today ? e.date : today
  if (e.type === 'jaarlijks') { const y = Number(today.slice(0, 4)); const d = y + e.date.slice(4); return d >= today ? d : (y + 1) + e.date.slice(4) }
  const from = new Date((e.date && e.date > today ? e.date : today) + 'T12:00:00')
  for (let i = 0; i < 7; i++) { const d = new Date(from); d.setDate(from.getDate() + i); if (dayNameOf(d) === e.weekday) return ymd(d) }
  return today
}
// A stored row that is really a public holiday (same title + date as the calculated list)
function isStoredHoliday(e) {
  if (!e.date || !whoList(e).includes('Algemeen')) return false
  return dutchHolidays(Number(e.date.slice(0, 4))).some(h => h.date === e.date && h.title === e.title)
}
function agendaItems() {
  const me = state.currentUser
  if (!me || !agendaEnabled) return []
  const today = ymd(new Date())
  return state.entries.filter(e => {
    const who = whoList(e)
    if (!who.includes(me) && !who.includes('Algemeen')) return false   // tagged by name, or for everyone
    if (e.source === 'foto') return false              // your own scanned work shifts
    if (isBirthday(e) || e.category === 'eten') return false             // birthdays and dinner
    if (isStoredHoliday(e)) return false               // public holidays stored as Algemeen rows (migration 007)
    if (agendaDone[e.id] === agendaSig(e)) return false
    if (e.type === 'eenmalig') return !!e.date && e.date >= today
    if (e.type === 'periode') return (e.endDate || e.date || '') >= today
    if (e.type === 'wekelijks') return !e.endDate || e.endDate >= today
    return !!e.date
  }).map(e => ({ e, next: nextOccurrence(e, today) }))
    .sort((a, b) => (a.next + (a.e.time || '')).localeCompare(b.next + (b.e.time || '')))
}
function renderAgendaTodo() {
  const list = $('agendaTodo'); if (!list) return
  const items = agendaItems(), today = ymd(new Date())
  // Without the list there is nothing to switch to: hide the switch and stay on the physical board
  document.querySelector('#view-board .seg').hidden = !agendaEnabled
  if (!agendaEnabled && !$('agendaPane').hidden) showBoardPane('board')
  const cnt = $('segAgendaCount'); cnt.textContent = items.length; cnt.hidden = items.length === 0
  $('agendaEmpty').hidden = items.length > 0
  $('clearAgenda').hidden = items.length < 2
  list.innerHTML = items.map(({ e, next }) => {
    const d = new Date(next + 'T12:00:00')
    const weekly = e.type === 'wekelijks'
    const dateHtml = weekly ? `<b>${DAY_ABBR[e.weekday]}</b><span>wekelijks</span>` : `<b>${d.getDate()}</b><span>${d.toLocaleDateString('nl-NL', { month: 'short' })}</span>`
    let when = weekly ? 'Elke ' + (DAY_LABELS[e.weekday] || '').toLowerCase() + (e.date && e.date > today ? ' vanaf ' + fmtDateFull(e.date) : '') + (e.endDate ? ' t/m ' + fmtDateFull(e.endDate) : '')
      : e.type === 'periode' ? capitalize(fmtDateFull(e.date)) + ' t/m ' + fmtDateFull(e.endDate)
      : capitalize(fmtDateFull(next)) + (e.type === 'jaarlijks' ? ' · jaarlijks' : '')
    if (e.time) when += ' · ' + e.time
    const others = whoList(e).filter(n => n !== state.currentUser && FAMILY.includes(n))
    if (others.length) when += ' · met ' + others.join(' & ')
    const changed = agendaDone[e.id] && agendaDone[e.id] !== agendaSig(e)
    return `<li class="todo-item ${entryColor(e).cls.replace(' is-split', '')}" data-id="${esc(e.id)}"><div class="todo-date${weekly ? ' is-recurring' : ''}">${dateHtml}</div><div class="todo-body"><div class="todo-title">${esc(e.title)}${changed ? '<span class="todo-new">gewijzigd</span>' : ''}</div><div class="todo-when">${esc(when)}</div>${e.note ? `<div class="todo-note">${esc(e.note)}</div>` : ''}</div><button type="button" class="todo-check" data-id="${esc(e.id)}" aria-label="${esc(e.title)}: geblokt in werkagenda"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l5 5L20 6"></path></svg>Geblokt</button></li>`
  }).join('')
  list.querySelectorAll('.todo-check').forEach(b => b.addEventListener('click', () => markAgendaDone([b.dataset.id], b.closest('.todo-item'))))
  updateNewBadge()
}
async function markAgendaDone(ids, el) {
  const before = { ...agendaDone }
  ids.forEach(id => { const e = state.entries.find(x => x.id === id); if (e) agendaDone[id] = agendaSig(e) })
  if (el) { el.classList.add('is-leaving'); setTimeout(renderAgendaTodo, 200) } else renderAgendaTodo()
  if (!(await saveAgendaDone())) { agendaDone = before; renderAgendaTodo(); return }
  undoSnack(ids.length === 1 ? 'Gemarkeerd als geblokt.' : ids.length + ' afspraken gemarkeerd als geblokt.', async () => { agendaDone = before; renderAgendaTodo(); await saveAgendaDone() })
}
$('pref-agenda').addEventListener('change', async ev => {
  const value = ev.target.checked
  const { error } = await dbWrite('upsert', 'settings', { data: { id: 'agenda_enabled_' + state.currentUser, value } })
  if (error) { toast('Opslaan mislukt.'); ev.target.checked = agendaEnabled; return }
  agendaEnabled = value
  renderAgendaTodo()
  toast(value ? '"Mijn werkagenda" staat aan op het Bord.' : '"Mijn werkagenda" is uitgezet.')
})
$('clearAgenda').addEventListener('click', () => { const ids = agendaItems().map(x => x.e.id); if (ids.length) markAgendaDone(ids) })

// Switch on the board screen: physical board / my work agenda (remembered per device)
function showBoardPane(which) {
  try { localStorage.setItem('wp-board-pane', which) } catch {}
  $('boardPane').hidden = which !== 'board'
  $('agendaPane').hidden = which !== 'agenda'
  document.querySelectorAll('.seg-btn').forEach(b => { const on = b.dataset.board === which; b.classList.toggle('is-active', on); b.setAttribute('aria-selected', on ? 'true' : 'false') })
}
document.querySelectorAll('.seg-btn').forEach(b => b.addEventListener('click', () => showBoardPane(b.dataset.board)))
showBoardPane((() => { try { return localStorage.getItem('wp-board-pane') || 'board' } catch { return 'board' } })())

$('clearBoard').addEventListener('click', async () => {
  const pending = state.entries.filter(e => !e.opFysiekBord)
  if (pending.length === 0) { toast('Niets te wissen.'); return }
  const choice = await showChoiceModal(
    'Alles als verwerkt markeren',
    pending.length + ' item(s) worden als "overgezet op het bord" gemarkeerd. Ze verdwijnen van deze lijst maar blijven op het weekoverzicht staan.',
    [{ id: 'confirm', label: 'Ja, markeer alles', variant: 'btn-primary' }]
  )
  if (choice !== 'confirm') return
  const ids = pending.map(e => e.id)
  const { error } = await dbWrite('update_many', 'entries', { ids, data: { op_fysiek_bord: true } })
  if (error) { toast('Markeren mislukt.'); return }
  toast(pending.length + ' items als verwerkt gemarkeerd.')
  loadEntries()
})

function whoList(e) { return e.who ? e.who.split(',').map(s => s.trim()) : [] }
function entryHasWho(e, col) { return whoList(e).includes(col) }

// ── week table ──
function isBirthday(e) { return e.type === 'jaarlijks' && e.birthYear }
// Dutch holidays are calculated, not stored. Skipped when a stored entry with the same title+date exists.
function holidayEntries() {
  const days = getWeekDays(state.weekOffset)
  const years = [...new Set([days[0].getFullYear(), days[6].getFullYear(), new Date().getFullYear(), new Date(Date.now() + 7 * 86400000).getFullYear()])]
  const out = []
  for (const y of years) for (const h of dutchHolidays(y)) {
    if (state.entries.some(e => e.date === h.date && e.title === h.title)) continue
    out.push({ id: 'feestdag-' + h.date, title: h.title, who: 'Algemeen', type: 'eenmalig', date: h.date, endDate: null, time: '', note: '', category: 'bijzonder', skipDates: [], opFysiekBord: true, isHoliday: true })
  }
  return out
}
function visibleEntries() {
  const base = pref('showBirthdays', true) ? state.entries : state.entries.filter(e => !isBirthday(e))
  return base.concat(holidayEntries())
}
function findEntry(id) { return state.entries.find(e => e.id === id) || holidayEntries().find(e => e.id === id) }

// ── overlap detection ──
// Timed items (not dinner, not holidays) whose 1-hour windows overlap on the same day.
const DEFAULT_DURATION = 60
function toMin(t) { const [h, m] = t.split(':').map(Number); return h * 60 + m }
function timedItemsOn(dName, dStr, list) {
  return list.filter(e => e.category !== 'eten' && !e.isHoliday && entryMatchesDay(e, dName, dStr) && showTimeForDay(e, dStr))
}
function overlaps(a, b, dStr) {
  const sa = toMin(showTimeForDay(a, dStr)), sb = toMin(showTimeForDay(b, dStr))
  return sa < sb + DEFAULT_DURATION && sb < sa + DEFAULT_DURATION
}
let weekConflicts = new Map()
function buildConflictMap(days) {
  const map = new Map(), list = visibleEntries()
  for (const day of days) {
    const dName = dayNameOf(day), dStr = ymd(day)
    const items = timedItemsOn(dName, dStr, list)
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      if (!overlaps(items[i], items[j], dStr)) continue
      for (const [x, y] of [[items[i], items[j]], [items[j], items[i]]]) {
        const k = x.id + '|' + dStr
        if (!map.has(k)) map.set(k, [])
        map.get(k).push(y)
      }
    }
  }
  return map
}
function conflictsFor(e, dStr) {
  if (!showTimeForDay(e, dStr) || e.category === 'eten' || e.isHoliday) return []
  const d = new Date(dStr + 'T12:00:00')
  return timedItemsOn(dayNameOf(d), dStr, visibleEntries()).filter(o => o.id !== e.id && overlaps(e, o, dStr))
}
function conflictBadge(e, dStr) {
  const others = weekConflicts.get(e.id + '|' + dStr)
  if (!others || others.length === 0) return ''
  const txt = 'Overlapt met: ' + others.map(o => (showTimeForDay(o, dStr) + ' ' + o.title + (o.who && o.who !== 'Algemeen' ? ' (' + o.who.split(',').join(' & ') + ')' : ''))).join(', ')
  return '<span class="ci-warn" title="' + esc(txt) + '" aria-label="' + esc(txt) + '">⚠</span>'
}
function entryMatchesDay(e, dName, dStr) {
  if (e.skipDates && e.skipDates.indexOf(dStr) >= 0) return false
  if (e.type === 'eenmalig') return e.date === dStr
  if (e.type === 'jaarlijks') return !!e.date && monthDay(e.date) === monthDay(dStr)
  if (e.type === 'periode') return !!e.date && !!e.endDate && dStr >= e.date && dStr <= e.endDate
  if (e.weekday !== dName) return false
  if (e.date && dStr < e.date) return false
  if (e.endDate && dStr > e.endDate) return false
  return true
}

function showTimeForDay(e, dStr) {
  if (!e.time) return ''
  if (e.type === 'periode' && e.date !== dStr) return ''
  return e.time
}

function ageForYear(birthYear, displayYear) { return birthYear ? displayYear - birthYear : null }

function entryIconHtml(e, col) {
  if (e.type === 'jaarlijks' && e.birthYear) return '<span class="ci-icon-emoji">🎂</span>'
  if (e.isHoliday) return '<span class="ci-icon-emoji">🇳🇱</span>'
  if (col === 'Algemeen' && e.category === 'eten') return '<svg class="ci-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3v7a2 2 0 0 0 2 2v9M6 3v7M9 3v7M15 3c-1.5 0-2 2-2 4s.5 4 2 4v10"></path></svg>'
  if (col === 'Algemeen') return ''
  return ''
}

function entryAgeBadge(e, dStr) {
  if (e.type !== 'jaarlijks' || !e.birthYear || !dStr) return ''
  const year = parseInt(dStr.slice(0, 4))
  const age = ageForYear(e.birthYear, year)
  return age > 0 ? '<span class="ci-age">' + age + ' jr</span>' : ''
}
function entryTooltip(e) {
  let tt = e.note || ''
  if (e.type === 'periode') tt = ('periode t/m ' + fmtDateFull(e.endDate)) + (tt ? ' • ' + tt : '')
  else if (e.endDate) tt += (tt ? ' • ' : '') + 't/m ' + fmtDateFull(e.endDate)
  if (e.type === 'jaarlijks') tt += (tt ? ' • ' : '') + 'jaarlijks terugkerend'
  return tt
}

async function handleEntryDeleteClick(id, dStr) {
  const entry = state.entries.find(e => e.id === id)
  if (!entry) return
  if (entry.type === 'wekelijks' || entry.type === 'jaarlijks') {
    const onceLabel = entry.type === 'jaarlijks' ? 'Alleen dit jaar' : 'Alleen deze week'
    const choice = await showChoiceModal('Terugkerend item', '"' + entry.title + '" komt vaker voor. Wat wil je verwijderen?',
      [{ id: 'once', label: onceLabel, variant: 'btn-ghost' }, { id: 'series', label: 'De hele reeks', variant: 'btn-danger' }])
    if (choice === 'once') {
      const prevSkip = entry.skipDates ? entry.skipDates.slice() : []
      const newSkip = prevSkip.concat([dStr])
      const { error } = await dbWrite('update', 'entries', { id, data: { skip_dates: newSkip } })
      if (error) { toast('Aanpassen mislukt.'); return }
      undoSnack('Overgeslagen: ' + entry.title + '.', async () => {
        await dbWrite('update', 'entries', { id, data: { skip_dates: prevSkip } })
        loadEntries()
      })
      loadEntries()
    } else if (choice === 'series') {
      await deleteOneWithUndo('entries', id, { ...entryToRow(entry), created_at: entry.createdAt }, 'item')
      loadEntries()
    }
  } else {
    await deleteOneWithUndo('entries', id, { ...entryToRow(entry), created_at: entry.createdAt }, 'item')
    loadEntries()
  }
}

function renderWeek() {
  const days = getWeekDays(state.weekOffset)
  weekConflicts = buildConflictMap(days)
  const todayStr = ymd(new Date())
  $('weekNum').textContent = String(isoWeekNum(days[0]))
  $('weekRange').textContent = shortDate(days[0]) + ' – ' + shortDate(days[6]) + ' ' + days[6].getFullYear()
  $('weekToday').hidden = state.weekOffset === 0

  const visibleCols = state.filterWho ? [state.filterWho] : COLUMNS
  const filterNote = $('weekFilterNote')
  if (state.filterWho) {
    filterNote.hidden = false
    filterNote.innerHTML = 'Filter: ' + esc(state.filterWho) + ' <button type="button" id="clearColFilter">Toon iedereen</button>'
    $('clearColFilter').addEventListener('click', () => { state.filterWho = null; renderWeek() })
  } else { filterNote.hidden = true; filterNote.innerHTML = '' }

  const theadHtml = '<thead><tr><th class="day-th">Dag</th>' + visibleCols.map(col => {
    const active = state.filterWho === col
    const cls = 'col-clickable' + (active ? ' is-filtered' : '')
    return `<th class="${cls} ${personClass(col)}" data-col="${esc(col)}">${esc(col)}</th>`
  }).join('') + '</tr></thead>'

  const rows = days.map(day => {
    const dName = dayNameOf(day), dStr = ymd(day), isToday = dStr === todayStr
    const tds = visibleCols.map(col => {
      const items = visibleEntries().filter(e => entryHasWho(e, col) && entryMatchesDay(e, dName, dStr))
        .sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'))
      const body = items.map(e => {
        const t = showTimeForDay(e, dStr)
        const c = e.category === 'eten' ? 'p-Eten' : personClass(col)
        return `<div class="ci ${c}${e.opFysiekBord ? '' : ' is-pending'}${state.flashId === e.id ? ' is-new' : ''}" data-id="${esc(e.id)}" title="${esc(entryTooltip(e) || (e.opFysiekBord ? '' : 'Nog op het bord zetten'))}">${entryIconHtml(e, col)}${t ? `<span class="ci-time mono">${esc(t)}</span>` : ''}<span class="ci-title">${esc(e.title)}</span>${entryAgeBadge(e, dStr)}${conflictBadge(e, dStr)}${e.note ? '<svg class="ci-note" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>' : ''}${e.isHoliday ? '' : `<button class="ci-del" data-id="${esc(e.id)}" data-date="${esc(dStr)}" aria-label="Verwijderen">×</button>`}</div>`
      }).join('')
      return `<td${col === 'Algemeen' ? ' class="col-algemeen"' : ''}>${body}<button class="cell-add" data-date="${esc(dStr)}" data-dayname="${esc(dName)}" data-who="${esc(col)}">+</button></td>`
    }).join('')
    const wHtml = state.weather ? weatherHtml(dStr, state.weather) : ''
    return `<tr class="${isToday ? 'is-today' : ''}"><td class="day-td"><div class="day-head"><span class="day-abbr">${DAY_ABBR[dName]}</span> <span class="day-num mono">${shortDate(day)}</span></div>${wHtml}<button class="day-add" data-date="${esc(dStr)}" data-dayname="${esc(dName)}" aria-label="Item toevoegen op ${DAY_LABELS[dName]}">+</button></td>${tds}</tr>`
  }).join('')

  const table = $('weekTable')
  table.innerHTML = theadHtml + '<tbody>' + rows + '</tbody>'
  table.style.minWidth = state.filterWho ? '0' : ''
  table.style.setProperty('--col-count', String(visibleCols.length))
  table.querySelectorAll('thead th[data-col]').forEach(th => {
    th.title = state.filterWho === th.dataset.col ? 'Klik om iedereen te tonen' : 'Klik om alleen ' + th.dataset.col + ' te tonen'
    th.addEventListener('click', () => { state.filterWho = state.filterWho === th.dataset.col ? null : th.dataset.col; renderWeek() })
  })
  table.querySelectorAll('.ci-del').forEach(btn => btn.addEventListener('click', ev => { ev.stopPropagation(); handleEntryDeleteClick(btn.dataset.id, btn.dataset.date) }))
  table.querySelectorAll('.ci[data-id]').forEach(div => { const tr = div.closest('tr'); const dStr = tr ? tr.querySelector('.day-add')?.dataset.date : null; div.addEventListener('click', () => openDetailEntry(div.dataset.id, div, dStr)) })
  table.querySelectorAll('.day-add').forEach(btn => btn.addEventListener('click', () => openItemForDay(btn.dataset.date, btn.dataset.dayname)))
  table.querySelectorAll('.cell-add').forEach(btn => btn.addEventListener('click', () => openItemForDay(btn.dataset.date, btn.dataset.dayname, btn.dataset.who)))

  renderWhoFilter()
  renderWeekAgenda(days, todayStr)
  renderToday()
  loadWeather(days)
}

let weatherLoading = false
async function loadWeather(days) {
  if (!pref('showWeather', true)) { state.weather = null; return }
  if (weatherLoading) return
  const weekKey = ymd(days[0])
  if (state.weather && weatherCache.weekStart === weekKey && (Date.now() - weatherCache.fetched) < 3 * 3600000) return
  weatherLoading = true
  const today = new Date()
  const maxForecast = new Date(today); maxForecast.setDate(maxForecast.getDate() + 16)
  if (days[0] > maxForecast || days[6] < today) { state.weather = null; weatherLoading = false; return }
  const weather = await fetchWeather(days)
  state.weather = weather
  weatherLoading = false
  if (weather) renderWeek()
}

const SVG = {
  note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>',
  warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"></path></svg>',
  eat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3v7a2 2 0 0 0 2 2v9M6 3v7M9 3v7M16 3c-1.5 0-2.5 2-2.5 4.5S14.5 12 16 12v9"></path></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0"></path></svg>',
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="3"></rect><path d="M3 9h18M8 2v4M16 2v4"></path></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"></path></svg>'
}

// Sort: timed items first (by time), then holidays, birthdays, other all-day items, dinner last
function itemRank(e) { return e.isHoliday ? 1 : isBirthday(e) ? 2 : e.category === 'eten' ? 4 : 3 }
function sortForDay(dStr) {
  return (a, b) => {
    const ta = showTimeForDay(a, dStr), tb = showTimeForDay(b, dStr)
    if (ta && tb) return ta.localeCompare(tb)
    if (ta) return -1
    if (tb) return 1
    return itemRank(a) - itemRank(b)
  }
}
function itemsOn(d) {
  const dStr = ymd(d), dName = dayNameOf(d)
  return visibleEntries().filter(e => entryMatchesDay(e, dName, dStr)).sort(sortForDay(dStr))
}

// One colour block for an entry on a given day. size: 'lg' | '' | 'sm'
function blockHtml(e, dStr, size = '') {
  const c = entryColor(e)
  const t = showTimeForDay(e, dStr)
  const names = whoList(e).filter(n => FAMILY.includes(n))
  const meta = []
  if (names.length) meta.push(names.join(' & '))
  if (e.isHoliday) meta.push('Nationale feestdag')
  if (e.category === 'eten') meta.push('Avondeten')
  if (isBirthday(e)) { const age = ageForYear(e.birthYear, parseInt(dStr.slice(0, 4))); if (age > 0) meta.push('wordt ' + age) }
  if (!e.opFysiekBord) meta.push('nog op het bord zetten')
  const clashes = conflictsFor(e, dStr)
  const pre = e.isHoliday ? '🇳🇱 ' : isBirthday(e) ? '🎂 ' : e.category === 'eten' ? `<span class="blk-icons">${SVG.eat}</span> ` : ''
  const post = (e.note ? ` <span class="blk-icons" title="Heeft een notitie">${SVG.note}</span>` : '') +
    (clashes.length ? ` <span class="blk-icons blk-warn" title="Overlapt met ${esc(clashes.map(o => o.title).join(', '))}">${SVG.warn}</span>` : '')
  return `<div class="blk ${size} ${c.cls}${e.opFysiekBord ? '' : ' is-pending'}${state.flashId === e.id ? ' is-new' : ''}" style="${c.style}" data-id="${esc(e.id)}" data-date="${esc(dStr)}" role="button" tabindex="0">${t ? `<div class="blk-time">${esc(t)}</div>` : ''}<div class="blk-body"><div class="blk-title">${pre}${esc(e.title)}${post}</div>${meta.length ? `<div class="blk-meta">${esc(meta.join(' · '))}</div>` : ''}</div></div>`
}

// Tap (or Enter) opens the detail sheet. Horizontal swipes are reserved for changing weeks.
function wireBlocks(root) {
  root.querySelectorAll('.blk[data-id]').forEach(el => {
    const id = el.dataset.id, dStr = el.dataset.date
    el.addEventListener('click', () => openDetailEntry(id, el, dStr))
    el.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openDetailEntry(id, el, dStr) } })
  })
}

function renderWhoFilter() {
  const wrap = $('whoFilter'); if (!wrap) return
  wrap.innerHTML = `<button type="button" class="who-chip is-all${state.filterWho ? '' : ' is-on'}" data-who="">Iedereen</button>` +
    COLUMNS.map(n => `<button type="button" class="who-chip ${personClass(n)}${state.filterWho === n ? ' is-on' : ''}" data-who="${esc(n)}">${esc(n)}</button>`).join('')
  wrap.querySelectorAll('.who-chip').forEach(b => b.addEventListener('click', () => { state.filterWho = b.dataset.who || null; renderWeek() }))
}

function renderWeekAgenda(days, todayStr) {
  const wrap = $('weekAgenda'); if (!wrap) return
  wrap.innerHTML = days.map(day => {
    const dName = dayNameOf(day), dStr = ymd(day), isToday = dStr === todayStr
    const items = itemsOn(day).filter(e => !state.filterWho || entryHasWho(e, state.filterWho))
    const itemsHtml = items.length === 0
      ? `<div class="agenda-empty">Niets gepland · <button type="button" class="agenda-empty-add" data-date="${esc(dStr)}" data-dayname="${esc(dName)}">+ toevoegen</button></div>`
      : items.map(e => blockHtml(e, dStr)).join('')
    const wChip = state.weather ? weatherChipHtml(dStr, state.weather) : ''
    return `<div class="agenda-day${isToday ? ' is-today' : ''}" data-date="${esc(dStr)}"><div class="agenda-day-head"><span class="agenda-day-name">${DAY_LABELS[dName]} ${day.getDate()}</span>${isToday ? '<span class="agenda-today-pill">vandaag</span>' : ''}${wChip}<button class="agenda-day-add" data-date="${esc(dStr)}" data-dayname="${esc(dName)}" aria-label="Item toevoegen op ${DAY_LABELS[dName]}">+</button></div><div class="agenda-items">${itemsHtml}</div></div>`
  }).join('')
  wireBlocks(wrap)
  wrap.querySelectorAll('.agenda-day-add, .agenda-empty-add').forEach(btn => btn.addEventListener('click', () => openItemForDay(btn.dataset.date, btn.dataset.dayname, state.filterWho || undefined)))
}

// ── today view ──
let todayWeather = null, todayWeatherAt = 0
async function loadTodayWeather() {
  if (!pref('showWeather', true)) { todayWeather = null; renderToday(); return }
  if (todayWeather && Date.now() - todayWeatherAt < 3 * 3600000) return
  const w = await fetchWeather(nextDays(7), 'wp-weather-today')
  if (w) { todayWeather = w; todayWeatherAt = Date.now(); renderToday() }
}
// Today plus the following days (rolling, not Monday–Sunday)
function nextDays(n) {
  const start = new Date(); start.setHours(0, 0, 0, 0)
  return Array.from({ length: n }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d })
}
function weatherCardHtml(w) {
  return `<div class="today-weather-icon" aria-hidden="true">${weatherIcon(w.code)}</div><div><div class="today-weather-main">${w.temp}° <span>${esc(weatherDesc(w.code).toLowerCase())}</span></div><div class="today-weather-sub">${w.rainPct}% kans op regen · ${w.rain} mm · ${sunHoursIcon()} ${w.sun} uur zon</div></div>`
}
function greeting(h) { return h < 6 ? 'Goedenacht' : h < 12 ? 'Goedemorgen' : h < 18 ? 'Goedemiddag' : 'Goedenavond' }
function renderToday() {
  const view = $('view-today'); if (!view) return
  const now = new Date(), todayStr = ymd(now)
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1)
  $('todayDate').textContent = capitalize(now.toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' })) + ' · week ' + isoWeekNum(now)
  $('todayGreet').textContent = greeting(now.getHours()) + (state.currentUser ? ' ' + state.currentUser : '')

  const wEl = $('todayWeather'), w = todayWeather && todayWeather[todayStr]
  if (w) {
    wEl.hidden = false
    wEl.innerHTML = weatherCardHtml(w)
  } else wEl.hidden = true

  const items = itemsOn(now)
  const main = items.filter(e => showTimeForDay(e, todayStr) || itemRank(e) === 3)
  const minis = items.filter(e => !main.includes(e))
  $('todayList').innerHTML = items.length === 0
    ? '<div class="today-empty">Niets gepland vandaag.</div>'
    : main.map(e => blockHtml(e, todayStr, 'lg')).join('') + (minis.length ? `<div class="today-minis">${minis.map(e => blockHtml(e, todayStr)).join('')}</div>` : '')

  const tStr = ymd(tomorrow), tw = todayWeather && todayWeather[tStr]
  $('tomorrowLabel').textContent = 'Morgen · ' + tomorrow.toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric' })
  const twEl = $('tomorrowWeather')
  twEl.hidden = !tw
  if (tw) twEl.innerHTML = weatherCardHtml(tw)
  const tItems = itemsOn(tomorrow)
  $('tomorrowList').innerHTML = tItems.length ? tItems.map(e => blockHtml(e, tStr, 'sm')).join('') : '<div class="agenda-empty">Niets gepland</div>'

  $('todayStrip').innerHTML = nextDays(7).map(d => {
    const dStr = ymd(d), its = itemsOn(d)
    const people = [...new Set(its.flatMap(e => whoList(e)).filter(n => FAMILY.includes(n)))].slice(0, 4)
    const dw = todayWeather && todayWeather[dStr]
    return `<button type="button" class="strip-day${dStr === todayStr ? ' is-today' : ''}" data-date="${dStr}" aria-label="${DAY_LABELS[dayNameOf(d)]}: ${its.length} items"><span>${DAY_ABBR[dayNameOf(d)].toLowerCase()}</span><span class="strip-count">${its.length}</span><span class="strip-wx">${dw ? weatherIcon(dw.code) + dw.temp + '°' : '&nbsp;'}</span><span class="strip-dots">${people.map(n => `<span class="${personClass(n)}"></span>`).join('')}</span></button>`
  }).join('')

  wireBlocks(view)
  view.querySelectorAll('.strip-day').forEach(b => b.addEventListener('click', () => goToDay(b.dataset.date)))
}
function goToDay(dStr) {
  state.weekOffset = Math.round((mondayOf(new Date(dStr + 'T12:00:00')) - mondayOf(new Date())) / (7 * 86400000))
  showView('week')
  renderWeek()
  requestAnimationFrame(() => {
    const el = document.querySelector(`.agenda-day[data-date="${dStr}"]`)
    if (el && el.offsetParent) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  })
}

// ── week nav ──
function animateWeek(direction) {
  const wrap = $('weekTable').closest('.week-table-wrap'), agenda = $('weekAgenda')
  const cls = direction === 'left' ? 'slide-left' : 'slide-right'
  wrap.classList.add(cls); agenda.classList.add(cls)
  setTimeout(() => { renderWeek(); wrap.classList.remove(cls); agenda.classList.remove(cls) }, 150)
  const hint = $('swipeHint')
  if (hint && !hint.hidden) { hint.hidden = true; localStorage.setItem('wp-swipe-seen', '1') }
}
$('weekPrev').addEventListener('click', () => { state.weekOffset -= 1; animateWeek('right') })
$('weekNext').addEventListener('click', () => { state.weekOffset += 1; animateWeek('left') })
$('weekToday').addEventListener('click', () => { state.weekOffset = 0; renderWeek() })

const weekJumpDate = $('weekJumpDate')
function syncWeekJumpValue() {
  const days = getWeekDays(state.weekOffset)
  weekJumpDate.value = ymd(days[0])
}
weekJumpDate.addEventListener('focus', syncWeekJumpValue)
weekJumpDate.addEventListener('click', (ev) => {
  ev.stopPropagation()
  syncWeekJumpValue()
})
weekJumpDate.addEventListener('change', () => {
  if (!weekJumpDate.value) return
  const picked = new Date(weekJumpDate.value + 'T12:00:00')
  const todayMon = mondayOf(new Date())
  const pickedMon = mondayOf(picked)
  const diffWeeks = Math.round((pickedMon - todayMon) / (7 * 86400000))
  state.weekOffset = diffWeeks
  renderWeek()
})

// ── keyboard nav (desktop) ──
document.addEventListener('keydown', (ev) => {
  if (ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA' || ev.target.tagName === 'SELECT' || ev.target.isContentEditable) return
  if (ev.key === 'ArrowLeft') { state.weekOffset -= 1; animateWeek('right') }
  else if (ev.key === 'ArrowRight') { state.weekOffset += 1; animateWeek('left') }
})

// ── swipe nav (mobile) ──
;(function () {
  const el = $('view-week')
  let startX = 0, startY = 0
  el.addEventListener('touchstart', e => { startX = e.touches[0].clientX; startY = e.touches[0].clientY }, { passive: true })
  el.addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - startX, dy = e.changedTouches[0].clientY - startY
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return
    if (dx < 0) { state.weekOffset += 1; animateWeek('left') }
    else { state.weekOffset -= 1; animateWeek('right') }
  }, { passive: true })
})()

// ── sticky header heights (topbar + week bar) as CSS variables ──
;(function () {
  const root = document.documentElement, topbar = document.querySelector('.topbar'), weekbar = $('weekSticky')
  const update = () => {
    root.style.setProperty('--topbar-h', topbar.offsetHeight + 'px')
    root.style.setProperty('--weekbar-h', (weekbar && weekbar.offsetParent ? weekbar.offsetHeight : 0) + 'px')
  }
  if ('ResizeObserver' in window) { const ro = new ResizeObserver(update); ro.observe(topbar); if (weekbar) ro.observe(weekbar) }
  window.addEventListener('resize', update)
  window.addEventListener('scroll', () => { if (weekbar) weekbar.classList.toggle('is-stuck', weekbar.getBoundingClientRect().top <= topbar.offsetHeight + 1 && window.scrollY > 0) }, { passive: true })
  update()
})()

// ── views / tabs ──
const VIEWS = ['today', 'week', 'groceries', 'board', 'profile']
const mobileQuery = window.matchMedia('(max-width: 760px)')
function defaultView() { return mobileQuery.matches ? 'today' : 'week' }
let currentView = null
function showView(view) {
  currentView = view
  document.body.dataset.view = view
  document.querySelectorAll('.tab').forEach(b => { const on = b.dataset.view === view; b.classList.toggle('is-active', on); b.setAttribute('aria-selected', on ? 'true' : 'false') })
  $('avatarBtn').classList.toggle('is-active', view === 'profile')
  VIEWS.forEach(v => { $('view-' + v).hidden = v !== view })
  closeFabMenu(); closeInlineDetail()
  if (view === 'board') markNewAsSeen()
  if (view === 'groceries' && state.currentUser) loadGroceryMeta()
  if (view === 'profile') { syncPushToggle(); loadNotifyPref() }
  if (view === 'profile') { $('profileUser').textContent = state.currentUser || '—'; $('profileAvatar').textContent = state.currentUser ? state.currentUser.charAt(0).toUpperCase() : '—'; $('profileAvatar').className = 'profile-avatar' + (state.currentUser ? ' ' + personClass(state.currentUser) : '') }
  if (view === 'today') { renderToday(); loadTodayWeather() }
  window.scrollTo(0, 0)
}
document.querySelectorAll('.tab').forEach(btn => btn.addEventListener('click', () => showView(btn.dataset.view)))
$('avatarBtn').addEventListener('click', () => showView(currentView === 'profile' ? defaultView() : 'profile'))

// ── floating add button (mobile) ──
const fab = $('fab'), fabMenu = $('fabMenu')
function closeFabMenu() { if (!fabMenu) return; fabMenu.hidden = true; fab.classList.remove('is-open'); fab.setAttribute('aria-expanded', 'false') }
fab.addEventListener('click', ev => {
  ev.stopPropagation()
  const open = fabMenu.hidden
  fabMenu.hidden = !open; fab.classList.toggle('is-open', open); fab.setAttribute('aria-expanded', String(open))
})
document.addEventListener('click', ev => { if (!fabMenu.hidden && !fabMenu.contains(ev.target)) closeFabMenu() })
fabMenu.addEventListener('click', ev => {
  const b = ev.target.closest('[data-fab]'); if (!b) return
  const action = b.dataset.fab
  closeFabMenu()
  if (action === 'item') { hideAllPanels(); state.addForDate = null; state.editId = null; itemPanel.hidden = false; resetItemPanel() }
  else if (action === 'dinner') { if (dinnerPanel.hidden) $('btnNewDinner').click() }
  else if (action === 'grocery') { hideAllPanels(); groceryPanel.hidden = false; focusSoon('gq-input') }
  else if (action === 'scan') { showView('board'); if (photoPanel.hidden) $('btnPhoto').click() }
})

// ── item form ──
function resetItemPanel() {
  state.editId = null
  $('quick-text').value = ''
  $('quick-text').placeholder = 'Bijv. Rick elke dinsdag tennisles 20:50 tot eind oktober'
  $('quickAddBox').hidden = false
  $('itemForm').hidden = true
  $('quick-hint').hidden = true
  $('f-submit').textContent = 'Toevoegen'
  $('f-back').hidden = false
  $('itemPanelTitle').textContent = 'Nieuwe afspraak'
  focusSoon('quick-text')
}

const itemPanel = $('itemPanel'), groceryPanel = $('groceryPanel'), dinnerPanel = $('dinnerPanel'), photoPanel = $('photoPanel'), archivePanel = $('groceryArchivePanel'), groceryItemPanel = $('groceryItemPanel')
const FORM_SHEETS = [itemPanel, groceryPanel, dinnerPanel, archivePanel, groceryItemPanel]
const addDropdownMenu = $('addDropdownMenu')
function hideAllPanels() { closeFormSheets(); closeInlineDetail() }
// Form sheets: show a backdrop and lock page scroll while one is open
const formBackdrop = $('formBackdrop')
function closeFormSheets() { commitItemName(); FORM_SHEETS.forEach(el => { el.hidden = true }) }
function syncFormSheets() {
  const open = FORM_SHEETS.some(el => !el.hidden)
  if (formBackdrop.hidden === open) formBackdrop.hidden = !open // only write on change (avoids observer loops)
  document.body.classList.toggle('sheet-open', open)
}
const sheetObserver = new MutationObserver(syncFormSheets)
FORM_SHEETS.forEach(el => sheetObserver.observe(el, { attributes: true, attributeFilter: ['hidden'] }))
formBackdrop.addEventListener('click', closeFormSheets)
document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !formBackdrop.hidden) closeFormSheets() })
$('btnAddToggle').addEventListener('click', (ev) => { ev.stopPropagation(); addDropdownMenu.hidden = !addDropdownMenu.hidden })
document.addEventListener('click', () => { if (addDropdownMenu && !addDropdownMenu.hidden) addDropdownMenu.hidden = true })
$('btnNewItem').addEventListener('click', () => { const was = itemPanel.hidden; hideAllPanels(); state.addForDate = null; state.editId = null; if (was) { itemPanel.hidden = false; resetItemPanel() } })

function openItemForDay(dateStr, dayName, who) {
  hideAllPanels()
  state.addForDate = { date: dateStr, dayName, who: who || null }
  itemPanel.hidden = false
  resetItemPanel()
  const el = $('quick-text')
  el.placeholder = who ? 'Item voor ' + who + ' op ' + DAY_LABELS[dayName] + '…' : 'Item voor ' + DAY_LABELS[dayName] + '…'
}
let _detailOutsideHandler = null
function closeInlineDetail() {
  document.querySelectorAll('.detail-popover, .detail-inline, .detail-sheet, .sheet-backdrop').forEach(el => el.remove())
  if (_detailOutsideHandler) { document.removeEventListener('click', _detailOutsideHandler); _detailOutsideHandler = null }
  state.detailId = null
}

function positionPopover(pop, anchor) {
  document.body.appendChild(pop)
  const ar = anchor.getBoundingClientRect()
  const pr = pop.getBoundingClientRect()
  let top = ar.bottom + 6
  let left = ar.left
  if (top + pr.height > window.innerHeight - 12) top = ar.top - pr.height - 6
  if (top < 12) top = 12
  if (left + pr.width > window.innerWidth - 12) left = window.innerWidth - pr.width - 12
  if (left < 12) left = 12
  pop.style.top = top + 'px'
  pop.style.left = left + 'px'
}

const REMINDER_LABELS = { 0: 'Op het moment zelf', 15: '15 minuten van tevoren', 30: '30 minuten van tevoren', 60: '1 uur van tevoren', 1440: '1 dag van tevoren' }
function openDetailEntry(id, clickedEl, dateStr) {
  const e = findEntry(id)
  if (!e) return
  const wasOpen = state.detailId === id
  closeInlineDetail()
  if (wasOpen) return
  state.detailId = id
  const dStr = dateStr || ymd(new Date())
  let when
  if (e.type === 'wekelijks') when = 'Elke ' + (DAY_LABELS[e.weekday] || '').toLowerCase() + (e.endDate ? ' t/m ' + fmtDateFull(e.endDate) : '')
  else if (e.type === 'periode') when = fmtDateFull(e.date) + ' t/m ' + fmtDateFull(e.endDate)
  else if (e.type === 'jaarlijks') when = fmtDateFull(dStr) + ' · jaarlijks'
  else when = fmtDateFull(e.date)
  if (e.time) when += ' · ' + e.time
  const names = whoList(e).filter(n => FAMILY.includes(n))
  const c = entryColor(e)
  const rows = []
  if (e.note) rows.push(`<div class="detail-row">${SVG.note}<span>${esc(e.note)}</span></div>`)
  if (e.reminderMinutes != null) rows.push(`<div class="detail-row">${SVG.bell}<span>Herinnering: ${esc(REMINDER_LABELS[e.reminderMinutes] || e.reminderMinutes + ' min van tevoren')}</span></div>`)
  if (isBirthday(e)) { const age = ageForYear(e.birthYear, parseInt(dStr.slice(0, 4))); rows.push(`<div class="detail-row"><span>🎂</span><span>Geboren in ${e.birthYear}${age > 0 ? ', wordt ' + age : ''}</span></div>`) }
  const clashes = conflictsFor(e, dStr)
  if (clashes.length) rows.push(`<div class="detail-row is-warn">${SVG.warn}<span>Overlapt met ${esc(clashes.map(o => o.title + (whoList(o).some(n => FAMILY.includes(n)) ? ' (' + whoList(o).join(' & ') + ')' : '') + ' om ' + showTimeForDay(o, dStr)).join(', '))}</span></div>`)
  if (e.isHoliday) rows.push(`<div class="detail-row">${SVG.cal}<span>Nationale feestdag, automatisch toegevoegd</span></div>`)
  else rows.push(`<div class="detail-row"><span class="detail-status-dot" style="background:${e.opFysiekBord ? 'var(--good)' : 'var(--warn-line)'}"></span><span>${e.opFysiekBord ? 'Staat op het fysieke bord' : 'Nog op het fysieke bord zetten'}</span></div>`)
  const inner = `<div class="sheet-grip"></div><div class="detail-hero ${c.cls}" style="${c.style}"><div class="detail-who">${esc(names.join(' & ') || (e.category === 'eten' ? 'Avondeten' : 'Algemeen'))}</div><div class="detail-title">${e.isHoliday ? '🇳🇱 ' : ''}${esc(e.title)}</div><div class="detail-when">${esc(when)}</div><button type="button" class="detail-close" aria-label="Sluiten">${SVG.x}</button></div><div class="detail-rows">${rows.join('')}</div>${e.isHoliday ? '' : `<div class="detail-actions"><button type="button" class="btn btn-primary detail-edit">Bewerken</button><button type="button" class="btn btn-danger detail-delete">Verwijderen</button></div>`}`

  const inTable = clickedEl && clickedEl.closest('.week-table')
  const box = document.createElement('div')
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', e.title)
  if (inTable) {
    box.className = 'detail-popover'
    box.innerHTML = `<div class="detail-sheet-inner">${inner}</div>`
    box.addEventListener('click', ev => ev.stopPropagation())
    positionPopover(box, clickedEl)
    _detailOutsideHandler = () => closeInlineDetail()
    setTimeout(() => document.addEventListener('click', _detailOutsideHandler), 0)
  } else {
    const backdrop = document.createElement('div')
    backdrop.className = 'sheet-backdrop'
    backdrop.addEventListener('click', () => closeInlineDetail())
    box.className = 'detail-sheet'
    box.innerHTML = inner
    document.body.append(backdrop, box)
  }
  box.querySelector('.detail-close').addEventListener('click', () => closeInlineDetail())
  box.querySelector('.detail-edit')?.addEventListener('click', () => { closeInlineDetail(); openEditEntry(e.id) })
  box.querySelector('.detail-delete')?.addEventListener('click', () => { closeInlineDetail(); handleEntryDeleteClick(e.id, dStr) })
  box.querySelector('.detail-close').focus({ preventScroll: true })
}
document.addEventListener('keydown', ev => { if (ev.key === 'Escape') { closeInlineDetail(); closeFabMenu() } })

function openEditEntry(id) {
  const e = state.entries.find(x => x.id === id)
  if (!e) return
  state.editId = id
  state.addForDate = null
  hideAllPanels()
  $('itemForm').reset()
  $('quickAddBox').hidden = true
  $('itemForm').hidden = false
  $('quick-hint').hidden = true
  $('f-title').value = e.title
  setWho(e.who)
  setTimePicker(e.time || '')
  $('f-note').value = e.note || ''
  $('categoryField').hidden = e.who !== 'Algemeen'
  if (e.category) $('f-category').value = e.category
  const typeMap = { wekelijks: $('typeWeekly'), jaarlijks: $('typeYearly'), eenmalig: $('typeOnce'), periode: $('typePeriod') }
  ;(typeMap[e.type] || $('typeOnce')).click()
  if (e.weekday) $('f-weekday').value = e.weekday
  if (e.date) $('f-date').value = e.date
  if (e.endDate) $('f-enddate').value = e.endDate
  syncEndDateMin()
  if (e.reminderMinutes != null) $('f-reminder').value = String(e.reminderMinutes)
  $('f-birthyear').value = e.birthYear || ''
  $('f-submit').textContent = 'Opslaan'
  $('f-back').hidden = true
  $('itemPanelTitle').textContent = 'Afspraak bewerken'
  itemPanel.hidden = false
}

$('quick-cancel').addEventListener('click', () => itemPanel.hidden = true)
$('f-cancel').addEventListener('click', () => itemPanel.hidden = true)
$('f-back').addEventListener('click', () => { $('itemForm').hidden = true; $('quickAddBox').hidden = false; focusSoon('quick-text') })
$('quick-manual').addEventListener('click', () => {
  $('itemForm').reset(); setTimePicker(''); $('categoryField').hidden = true; $('quick-hint').hidden = true
  const day = state.addForDate ? state.addForDate.date : todayInfo().iso
  $('f-date').value = day
  $('f-weekday').value = dayNameOf(new Date(day + 'T12:00:00'))
  $('typeOnce').click()
  if (state.addForDate && state.addForDate.who) setWho(state.addForDate.who)
  else if (state.currentUser) setWho(state.currentUser)
  $('quickAddBox').hidden = true; $('itemForm').hidden = false; focusSoon('f-title')
})

$('quick-text').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); $('quick-parse').click() }
})

$('quick-parse').addEventListener('click', async () => {
  const text = $('quick-text').value.trim()
  if (!text) { toast('Typ eerst wat je wilt toevoegen.'); return }
  const btn = $('quick-parse')
  btn.disabled = true; btn.textContent = 'Bezig…'
  try {
    const parseBody = { text, password: localStorage.getItem('wp-auth') }
    if (state.addForDate) {
      parseBody.contextDate = state.addForDate.date
      if (state.addForDate.who) parseBody.contextWho = state.addForDate.who
    }
    if (state.currentUser) parseBody.currentUser = state.currentUser
    const resp = await fetch('/api/parse', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(parseBody) })
    if (!resp.ok) throw new Error('API error')
    const d = await resp.json()
    $('itemForm').reset(); setTimePicker('')
    if (d.title) $('f-title').value = d.title
    if (d.time) setTimePicker(d.time)
    if (d.note) $('f-note').value = d.note
    if (d.date) $('f-date').value = d.date
    else if (state.addForDate) $('f-date').value = state.addForDate.date
    if (d.end_date) $('f-enddate').value = d.end_date
    if (d.weekday) $('f-weekday').value = d.weekday
    const typeMap = { wekelijks: typeWeekly, jaarlijks: typeYearly, eenmalig: typeOnce, periode: typePeriod }
    const typeBtn = typeMap[d.type] || typeOnce
    typeBtn.click()
    if (d.who) setWho(d.who)
    else if (state.addForDate && state.addForDate.who) setWho(state.addForDate.who)
    else if (state.currentUser) setWho(state.currentUser)
    $('categoryField').hidden = true
    $('quick-hint').textContent = 'AI-interpretatie van: "' + text + '" — controleer en pas aan.'
    $('quick-hint').hidden = false
    $('quickAddBox').hidden = true; $('itemForm').hidden = false
  } catch (e) {
    toast('Kon tekst niet interpreteren. Probeer handmatig.')
  } finally { btn.disabled = false; btn.textContent = 'Interpreteer' }
})

const whoHidden = $('f-who'), categoryField = $('categoryField'), whoTags = $('f-who-tags')
const selectedWho = new Set()
function syncWho() {
  whoHidden.value = [...selectedWho].join(',')
  whoTags.querySelectorAll('.who-tag').forEach(b => b.classList.toggle('is-active', selectedWho.has(b.dataset.who)))
  categoryField.hidden = !selectedWho.has('Algemeen') || selectedWho.size > 1
}
function setWho(names) { selectedWho.clear(); (Array.isArray(names) ? names : names.split(',')).filter(Boolean).forEach(n => selectedWho.add(n.trim())); syncWho() }
whoTags.addEventListener('click', e => {
  const tag = e.target.closest('.who-tag'); if (!tag) return
  const name = tag.dataset.who
  if (selectedWho.has(name)) selectedWho.delete(name); else selectedWho.add(name)
  syncWho()
})

const p2 = n => String(n).padStart(2, '0')
const timeH = $('f-time-h'), timeM = $('f-time-m'), timeHidden = $('f-time')
for (let h = 0; h < 24; h++) { const o = document.createElement('option'); o.value = p2(h); o.textContent = p2(h); timeH.appendChild(o) }
for (let m = 0; m < 60; m += 5) { const o = document.createElement('option'); o.value = p2(m); o.textContent = p2(m); timeM.appendChild(o) }
function syncTime() { timeHidden.value = (timeH.value && timeM.value) ? timeH.value + ':' + timeM.value : '' }
function setTimePicker(val) { if (!val) { timeH.value = ''; timeM.value = '' } else { const [h, m] = val.split(':'); timeH.value = h; const mn = Math.round(parseInt(m) / 5) * 5; timeM.value = p2(mn >= 60 ? 55 : mn) }; syncTime() }
timeH.addEventListener('change', () => { if (timeH.value && !timeM.value) timeM.value = '00'; syncTime() })
timeM.addEventListener('change', syncTime)

const typeWeekly = $('typeWeekly'), typeYearly = $('typeYearly'), typeOnce = $('typeOnce'), typePeriod = $('typePeriod')
const weekdayField = $('weekdayField'), endDateField = $('endDateField'), dateRow = $('dateRow')
const endDateFieldLabel = $('endDateFieldLabel'), dateField = $('dateField'), dateFieldLabel = $('dateFieldLabel'), dateFieldHint = $('dateFieldHint')

function setTypeButtons(active) { [typeWeekly, typeYearly, typeOnce, typePeriod].forEach(b => b.classList.toggle('is-active', b === active)) }

typeWeekly.addEventListener('click', () => {
  state.addType = 'wekelijks'; setTypeButtons(typeWeekly)
  if ($('f-date').value) $('f-weekday').value = dayNameOf(new Date($('f-date').value + 'T12:00:00'))
  weekdayField.hidden = false; dateRow.hidden = false; dateField.hidden = false; endDateField.hidden = false
  dateFieldLabel.textContent = 'Vanaf'; endDateFieldLabel.textContent = 'Tot en met'
  dateFieldHint.hidden = true; syncEndDateMin(); $('birthYearField').hidden = true
})
typeYearly.addEventListener('click', () => { state.addType = 'jaarlijks'; setTypeButtons(typeYearly); weekdayField.hidden = true; dateRow.hidden = false; dateField.hidden = false; endDateField.hidden = true; dateFieldLabel.textContent = 'Datum (dit jaar)'; dateFieldHint.hidden = false; $('f-enddate').value = ''; $('birthYearField').hidden = false })
typeOnce.addEventListener('click', () => { state.addType = 'eenmalig'; setTypeButtons(typeOnce); weekdayField.hidden = true; dateRow.hidden = false; dateField.hidden = false; endDateField.hidden = true; dateFieldLabel.textContent = 'Datum'; dateFieldHint.hidden = true; $('f-enddate').value = ''; $('birthYearField').hidden = true })
typePeriod.addEventListener('click', () => {
  state.addType = 'periode'; setTypeButtons(typePeriod)
  weekdayField.hidden = true; dateRow.hidden = false; dateField.hidden = false; endDateField.hidden = false
  dateFieldLabel.textContent = 'Vanaf'; endDateFieldLabel.textContent = 'Tot en met'
  dateFieldHint.hidden = true; syncEndDateMin(); $('birthYearField').hidden = true
})

function syncEndDateMin() {
  const startVal = $('f-date').value
  const endEl = $('f-enddate')
  if (startVal) {
    endEl.min = startVal
    if (!endEl.value || endEl.value < startVal) endEl.value = startVal
  }
}
$('f-date').addEventListener('change', syncEndDateMin)

// First date (from today, within 8 weeks) on which a new/edited item would overlap with existing timed items
function findClashForNew({ type, weekday, date, endDate, time, editId }) {
  const candidate = { id: '__new__', type, weekday, date, endDate, time, skipDates: [], category: null }
  const list = visibleEntries().filter(e => e.id !== editId)
  const dates = []
  if (type === 'wekelijks') {
    const start = new Date(); start.setHours(0, 0, 0, 0)
    for (let i = 0; i < 56; i++) { const d = new Date(start); d.setDate(start.getDate() + i); dates.push(d) }
  } else if (date) dates.push(new Date(date + 'T12:00:00'))
  for (const d of dates) {
    const dName = dayNameOf(d), dStr = ymd(d)
    if (!entryMatchesDay(candidate, dName, dStr) || !showTimeForDay(candidate, dStr)) continue
    const items = timedItemsOn(dName, dStr, list).filter(o => overlaps(candidate, o, dStr))
    if (items.length) return { date: dStr, items }
  }
  return null
}

// After saving: reload, show the item's week (when in the week view), scroll to it and let it light up briefly
async function revealSaved(id, dateStr) {
  state.flashId = id || null
  if (currentView === 'week' && dateStr) {
    const target = Math.round((mondayOf(new Date(dateStr + 'T12:00:00')) - mondayOf(new Date())) / (7 * 86400000))
    if (target !== state.weekOffset) { state.weekOffset = target; renderWeek() } // switch right away, data follows
  }
  await loadEntries()
  if (!id) return
  requestAnimationFrame(() => {
    const el = [...document.querySelectorAll('[data-id="' + id + '"]')].find(x => x.offsetParent && (x.classList.contains('blk') || x.classList.contains('ci')))
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  })
  setTimeout(() => { if (state.flashId === id) state.flashId = null }, 2500)
}

$('itemForm').addEventListener('submit', async (ev) => {
  ev.preventDefault()
  const title = $('f-title').value.trim(), who = whoHidden.value, time = $('f-time').value
  const note = $('f-note').value.trim(), weekday = $('f-weekday').value
  const date = $('f-date').value, endDate = $('f-enddate').value
  const category = selectedWho.has('Algemeen') && selectedWho.size === 1 ? $('f-category').value : null
  const reminderVal = $('f-reminder').value
  if (!title || !who) { toast('Vul in ieder geval \'wat\' en wie in.'); return }
  if ((state.addType === 'eenmalig' || state.addType === 'jaarlijks') && !date) { toast('Kies een datum.'); return }
  if (state.addType === 'periode' && (!date || !endDate)) { toast('Kies een begin- en einddatum.'); return }
  if (state.addType === 'periode' && date > endDate) { toast('De einddatum ligt voor de begindatum.'); return }

  if (time) {
    const clash = findClashForNew({ type: state.addType, weekday, date, endDate, time, editId: state.editId })
    if (clash) {
      const others = clash.items.map(o => '"' + o.title + '"' + (o.who && o.who !== 'Algemeen' ? ' (' + o.who.split(',').join(' & ') + ')' : '') + ' om ' + showTimeForDay(o, clash.date)).join(', ')
      const choice = await showChoiceModal('Overlap', 'Op ' + fmtDateFull(clash.date) + ' rond ' + time + ' staat ook: ' + others + '.', [{ id: 'save', label: 'Toch opslaan', variant: 'btn-primary' }])
      if (choice !== 'save') return
    }
  }

  const submitBtn = $('f-submit'); submitBtn.disabled = true
  const row = {
    title, who, type: state.addType,
    weekday: state.addType === 'wekelijks' ? weekday : null,
    date: (state.addType === 'eenmalig' || state.addType === 'jaarlijks' || state.addType === 'periode') ? date : (state.addType === 'wekelijks' && date) ? date : null,
    end_date: (state.addType === 'wekelijks' && endDate) ? endDate : (state.addType === 'periode' ? endDate : null),
    time: time || '', note, category,
    reminder_minutes: reminderVal !== '' ? parseInt(reminderVal) : null,
    birth_year: (state.addType === 'jaarlijks' && $('f-birthyear').value) ? parseInt($('f-birthyear').value) : null
  }
  let error, saved
  const wasEdit = !!state.editId
  const old = wasEdit ? state.entries.find(x => x.id === state.editId) : null
  // Moved to another day: save it as a new entry (so the family gets the "new item" push) and remove the old one.
  // It counts as new for the physical board too; old skip dates belonged to the old day.
  let oldNotRemoved = false
  const dayChanged = old && ((old.date || null) !== row.date || (old.weekday || null) !== row.weekday)
  if (dayChanged) {
    const newRow = { ...entryToRow(old), ...row, skip_dates: [], op_fysiek_bord: false }
    ;({ data: saved, error } = await dbWrite('insert', 'entries', { data: newRow }))
    if (!error) {
      const { error: delErr } = await dbWrite('delete', 'entries', { id: old.id })
      if (delErr) oldNotRemoved = true
    }
  } else if (wasEdit) {
    ({ data: saved, error } = await dbWrite('update', 'entries', { id: state.editId, data: row }))
  } else {
    row.source = 'handmatig'; row.op_fysiek_bord = false
    ;({ data: saved, error } = await dbWrite('insert', 'entries', { data: row }))
  }
  submitBtn.disabled = false
  if (error) { toast(wasEdit ? 'Opslaan mislukt.' : 'Toevoegen mislukt.'); return }
  const savedId = (saved && saved[0] && saved[0].id) || state.editId
  const whenTxt = row.type === 'wekelijks' ? 'elke ' + row.weekday : fmtDateFull(row.date)
  toast(oldNotRemoved ? 'Verplaatst, maar de oude versie staat er nog — verwijder die even.'
    : (dayChanged ? 'Verplaatst' : wasEdit ? 'Opgeslagen' : 'Toegevoegd') + ' · ' + whenTxt)
  state.editId = null; itemPanel.hidden = true
  revealSaved(savedId, row.type === 'wekelijks' ? null : row.date)
})

// ── groceries ──
function groceryToRow(g) { return { id: g.id, naam: g.naam, afgevinkt: !!g.afgevinkt, created_at: g.createdAt } }
function openGrocery(key) { return state.groceries.find(g => !g.afgevinkt && itemKey(g.naam) === key) }

// items: [{ name, amount }]. For products that are already on the list you choose: raise the amount there,
// or leave the double one out. New products are added straight away.
async function addGroceries(items) {
  const fresh = new Map(), already = []
  for (const it of items) {
    const item = { name: capitalize(it.name.slice(0, 60)), amount: it.amount }, key = itemKey(item.name)
    if (!key) continue
    const there = openGrocery(key)
    if (there) already.push({ there, item }); else fresh.set(key, item)
  }
  let failed = false
  if (fresh.size) {
    const { error } = await dbWrite('insert', 'boodschappen', { data: [...fresh.values()].map(x => ({ naam: formatItem(x), afgevinkt: false })) })
    if (error) failed = true
  }
  if (failed) { toast('Toevoegen mislukt.'); return false }
  const messages = []
  if (fresh.size) messages.push(fresh.size === 1 ? formatItem([...fresh.values()][0]) + ' toegevoegd.' : fresh.size + ' boodschappen toegevoegd.')
  if (messages.length) toast(messages.join(' '))
  await loadGroceries()
  if (already.length) await resolveDoubles(already)
  return true
}
async function resolveDoubles(doubles) {
  const changes = doubles.map(({ there, item }) => {
    const old = parseItem(there.naam)
    return { id: there.id, name: old.name, from: old.amount, to: Math.min(MAX_AMOUNT, old.amount + item.amount) }
  })
  document.activeElement?.blur() // closes the keyboard, which would cover the question
  const one = changes.length === 1 ? changes[0] : null
  const message = one ? `${one.name} staat al op de lijst (${one.from}×).` : 'Deze staan al op de lijst: ' + changes.map(c => `${c.name} (${c.from}×)`).join(', ') + '.'
  const choice = await showChoiceModal(one ? 'Dubbel product' : 'Dubbele producten', message + ' Wat wil je doen?',
    [{ id: 'raise', label: one ? `Aantal verhogen naar ${one.to}×` : 'Aantallen verhogen', variant: 'btn-primary' }],
    one ? 'Dubbele verwijderen' : 'Dubbelen verwijderen')
  if (choice !== 'raise') return
  const results = await Promise.all(changes.map(c => dbWrite('update', 'boodschappen', { id: c.id, data: { naam: formatItem({ name: c.name, amount: c.to }) } })))
  toast(results.some(r => r.error) ? 'Aantal verhogen mislukt.' : changes.map(c => `${c.name} ${c.to}×`).join(', ') + '.')
  await loadGroceries()
}
// Clear the field right away so you can keep typing; put the text back if saving failed
async function submitGroceryInput(input, text = input.value) {
  const items = splitInput(text).map(parseItem)
  if (items.length === 0) return false
  input.value = ''; if (input.id === 'g-input') fieldAmount = 1
  renderField()
  const ok = await addGroceries(items)
  if (!ok && !input.value) { input.value = text; renderField() }
  return ok
}
// A pasted list (one product per line) becomes comma separated, otherwise the lines would stick together
;['g-input', 'gq-input'].forEach(id => $(id).addEventListener('paste', ev => {
  const text = ev.clipboardData?.getData('text') || ''
  if (!/\n/.test(text.trim())) return
  ev.preventDefault()
  const el = ev.target
  el.setRangeText(text.trim().split(/\s*\n\s*/).filter(Boolean).join(', '), el.selectionStart, el.selectionEnd, 'end')
  el.dispatchEvent(new Event('input'))
}))

// Inline completion: the rest of the product appears in grey behind what you type (the part after the
// last comma). Enter takes it over, the + button adds exactly what was typed.
let completion = null // { full, typed }
// Amount set with the button inside the field, for the product being typed. An amount in the text
// itself ("2x melk") wins; stepping then moves it from the text to the button.
let fieldAmount = 1, fieldText = ''
function typedItem() {
  const last = $('g-input').value.split(/[,;]/).pop(), item = parseItem(last)
  return { last, name: item.name, explicit: item.name !== last.replace(/\s+/g, ' ').trim(), amount: item.amount }
}
function renderAmount() {
  const t = typedItem()
  fieldText = $('g-input').value
  if (!fieldText.trim()) fieldAmount = 1
  const n = t.explicit ? t.amount : fieldAmount, field = $('fieldAmount').parentElement
  $('fieldAmount').hidden = !t.name
  $('fieldAmount').classList.toggle('is-more', n > 1)
  $('fa-minus').hidden = n <= 1
  $('fa-plus').firstElementChild.textContent = n + '×'
  $('fa-plus').setAttribute('aria-label', 'Aantal ' + n + ', tik voor één meer')
  field.classList.toggle('has-amount', !!t.name)
  field.classList.toggle('has-more', !!t.name && n > 1)
}
function renderField(ev) { renderAmount(); renderCompletion(ev) }
function stepFieldAmount(d) {
  const input = $('g-input'), t = typedItem(), suggested = !!completion
  if (t.explicit) input.value = input.value.slice(0, input.value.length - t.last.length) + t.last.match(/^\s*/)[0] + t.name
  fieldAmount = Math.min(MAX_AMOUNT, Math.max(1, (t.explicit ? t.amount : fieldAmount) + d))
  renderAmount()
  if (suggested) renderCompletion() // the field got narrower or wider
}
$('fa-plus').addEventListener('click', () => stepFieldAmount(1))
$('fa-minus').addEventListener('click', () => stepFieldAmount(-1))
function withAmount(text) { return fieldAmount > 1 && !typedItem().explicit && typedItem().name ? text.trimEnd() + ' ' + fieldAmount + '×' : text }
// A comma starts the next product: write the chosen amount into the text, so it stays with this one
function onFieldInput(ev) {
  const input = ev.target, v = input.value, before = fieldText
  // (compare with the previous text: dictation and paste insert more than one character at a time)
  const added = v.startsWith(before) ? v.slice(before.length) : ''
  const bareNumber = /(^|[,;])\s*\d+$/.test(before) // "1," may become "1,5 liter"
  if (fieldAmount > 1 && /^\s*[,;]/.test(added) && !bareNumber) {
    input.value = before.trimEnd() + ' ' + fieldAmount + '×' + added.trimStart()
    fieldAmount = 1
  }
  renderField(ev)
}
function renderCompletion(ev) {
  const input = $('g-input'), ghost = $('groceryGhost')
  completion = null; ghost.textContent = ''
  if (ev?.inputType?.startsWith('delete')) return // backspace = "not that one"
  const { name } = parseItem(input.value.split(/[,;]/).pop())
  if (!name || !input.value.endsWith(name) || input.selectionStart !== input.value.length) return
  const full = completeProduct(name, groceryMeta.archive.map(x => x.naam))
  if (!full) return
  const typed = document.createElement('span'); typed.textContent = input.value
  ghost.append(typed, full.slice(name.length))
  // No room to show it: then Enter must not add something you cannot see
  if (ghost.scrollWidth > ghost.clientWidth) { ghost.textContent = ''; return }
  completion = { full, typed: name }
}
function completedText() {
  const v = $('g-input').value
  return completion ? v.slice(0, v.length - completion.typed.length) + completion.full : v
}
$('g-input').addEventListener('input', onFieldInput)
$('g-input').addEventListener('blur', () => { document.body.classList.remove('is-typing'); completion = null; $('groceryGhost').textContent = '' })
$('g-input').addEventListener('focus', () => { document.body.classList.add('is-typing'); renderCompletion() })
$('g-input').addEventListener('keydown', ev => {
  if (ev.isComposing) return
  const atEnd = ev.target.selectionStart === ev.target.value.length
  if (!atEnd) { completion = null; $('groceryGhost').textContent = '' }
  if (ev.key === 'Enter') { ev.preventDefault(); submitGroceryInput(ev.target, withAmount(completedText())) }
  else if (ev.key === 'ArrowRight' && completion) { ev.preventDefault(); ev.target.value = completedText(); renderField() }
})
// Tapping + must not take the focus (and the keyboard) away from the field
$('groceryForm').addEventListener('mousedown', ev => { if (ev.target.closest('button')) ev.preventDefault() })

$('btnNewGrocery').addEventListener('click', () => { const was = groceryPanel.hidden; hideAllPanels(); groceryPanel.hidden = !was; if (!groceryPanel.hidden) focusSoon('gq-input') })
$('gq-cancel').addEventListener('click', () => groceryPanel.hidden = true)
$('groceryQuickForm').addEventListener('submit', ev => { ev.preventDefault(); submitGroceryInput($('gq-input')).then(ok => { if (ok) groceryPanel.hidden = true }) })
$('groceryForm').addEventListener('submit', ev => { ev.preventDefault(); submitGroceryInput($('g-input'), withAmount($('g-input').value)) })
const afterClear = () => { loadGroceries(); loadGroceryMeta() }
$('clearGroceries').addEventListener('click', () => { if (state.groceries.length === 0) { toast('Lijst is al leeg.'); return }; deleteManyWithUndo('boodschappen', state.groceries.map(groceryToRow), 'boodschappenlijst gewist').then(afterClear) })
$('clearCheckedGroceries').addEventListener('click', () => { const checked = state.groceries.filter(g => g.afgevinkt); if (checked.length === 0) { toast('Nog niets afgevinkt.'); return }; deleteManyWithUndo('boodschappen', checked.map(groceryToRow), 'afgevinkte items gewist').then(afterClear) })

// ── dinner quick add ──
$('btnNewDinner').addEventListener('click', () => { const was = dinnerPanel.hidden; hideAllPanels(); dinnerPanel.hidden = !was; if (!dinnerPanel.hidden) { if (!$('d-date').value) $('d-date').value = todayInfo().iso; focusSoon('d-title') } })
$('d-cancel').addEventListener('click', () => dinnerPanel.hidden = true)
$('dinnerQuickForm').addEventListener('submit', async (ev) => {
  ev.preventDefault()
  const title = $('d-title').value.trim(), date = $('d-date').value, note = $('d-note').value.trim()
  if (!title || !date) { toast('Vul in wat we eten en de datum.'); return }
  const btn = ev.target.querySelector('button[type="submit"]'); btn.disabled = true
  const { data: saved, error } = await dbWrite('insert', 'entries', { data: { title, who: 'Algemeen', type: 'eenmalig', date, time: '', note, category: 'eten', source: 'handmatig', op_fysiek_bord: false } })
  btn.disabled = false
  if (error) { toast('Toevoegen mislukt.'); return }
  toast('Avondeten toegevoegd · ' + fmtDateFull(date)); $('d-title').value = ''; $('d-note').value = ''; dinnerPanel.hidden = true
  revealSaved(saved && saved[0] && saved[0].id, date)
})

// ── rooster scan: several screenshots at once, only the chosen person's shifts ──
const scanImages = [] // { dataUrl, data, mimeType }
const MAX_SCAN_IMAGES = 12

$('btnPhoto').addEventListener('click', () => {
  if (photoPanel.hidden) {
    $('scan-who').innerHTML = FAMILY.map(c => '<option value="' + esc(c) + '"' + (c === state.currentUser ? ' selected' : '') + '>' + esc(c) + '</option>').join('')
  }
  photoPanel.hidden = !photoPanel.hidden
})

function resetScan() {
  scanImages.length = 0
  $('photo-input').value = ''
  $('photo-results').hidden = true; $('photo-results').innerHTML = ''
  $('photo-status').textContent = ''
  renderScanThumbs()
}
$('photo-cancel').addEventListener('click', () => { photoPanel.hidden = true; resetScan() })

// Shrink to max 1600px on the long side as JPEG: phone screenshots stay readable but upload fast
function shrinkImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale)
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85)
      resolve({ dataUrl, data: dataUrl.split(',')[1], mimeType: 'image/jpeg' })
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Kon afbeelding niet openen')) }
    img.src = url
  })
}

async function addScanFiles(files) {
  const imgs = [...files].filter(f => f.type.startsWith('image/'))
  if (scanImages.length + imgs.length > MAX_SCAN_IMAGES) toast(`Maximaal ${MAX_SCAN_IMAGES} screenshots tegelijk.`)
  for (const f of imgs.slice(0, MAX_SCAN_IMAGES - scanImages.length)) {
    try { scanImages.push(await shrinkImage(f)) } catch { toast('Een afbeelding kon niet worden geopend.') }
  }
  $('photo-results').hidden = true
  renderScanThumbs()
}

function renderScanThumbs() {
  const wrap = $('scanThumbs'), n = scanImages.length
  wrap.hidden = n === 0
  wrap.innerHTML = scanImages.map((im, i) => `<div class="scan-thumb"><img src="${im.dataUrl}" alt="Screenshot ${i + 1}" /><span class="scan-thumb-num">${i + 1}</span><button type="button" class="scan-thumb-del" data-idx="${i}" aria-label="Screenshot ${i + 1} verwijderen">×</button></div>`).join('')
  wrap.querySelectorAll('.scan-thumb-del').forEach(b => b.addEventListener('click', () => { scanImages.splice(Number(b.dataset.idx), 1); renderScanThumbs() }))
  const btn = $('photo-scan')
  btn.hidden = n === 0
  btn.textContent = n === 1 ? 'Lees 1 screenshot' : `Lees ${n} screenshots`
}

$('photo-input').addEventListener('change', ev => addScanFiles(ev.target.files))

$('scan-paste').addEventListener('click', async () => {
  try {
    const items = await navigator.clipboard.read()
    const blobs = []
    for (const item of items) {
      const t = item.types.find(x => x.startsWith('image/'))
      if (t) blobs.push(new File([await item.getType(t)], 'plak.png', { type: t }))
    }
    if (blobs.length) addScanFiles(blobs); else toast('Geen afbeelding op het klembord.')
  } catch { toast('Kan klembord niet lezen. Gebruik "Kies screenshots".') }
})

// Is this shift already in the planner? (same person, date and start time)
function scanAlreadyPlanned(who, date, time) {
  return state.entries.some(e => e.date === date && whoList(e).includes(who) && (e.time || '') === (time || '') && e.source === 'foto')
}

$('photo-scan').addEventListener('click', async () => {
  if (scanImages.length === 0) { toast('Kies eerst een of meer screenshots.'); return }
  const who = $('scan-who').value
  const btn = $('photo-scan'), n = scanImages.length
  btn.disabled = true; btn.textContent = 'Bezig met lezen…'
  $('photo-status').textContent = `AI leest ${n} screenshot${n === 1 ? '' : 's'} en zoekt de diensten van ${who}…`
  try {
    const resp = await fetch('/api/ocr', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ images: scanImages.map(({ data, mimeType }) => ({ data, mimeType })), who, password: localStorage.getItem('wp-auth') })
    })
    const data = await resp.json().catch(() => ({}))
    if (!resp.ok) throw new Error(data.error || 'De scan is mislukt.')
    renderScanResults(data, who)
  } catch (e) {
    toast(e.message || 'Rooster kon niet worden verwerkt.')
    $('photo-status').textContent = e.message || 'Er ging iets mis.'
  } finally { btn.disabled = false; renderScanThumbs() }
})

function renderScanResults(data, who) {
  const entries = data.entries || []
  $('photo-status').textContent = data.summary || ''
  const problems = (data.perImage || []).filter(p => p.error || !p.found)
    .map(p => `<li>Screenshot ${p.screenshot}${p.date ? ' (' + esc(fmtDateFull(p.date)) + ')' : ''}: ${p.error ? 'kon niet gelezen worden' : esc(who) + ' staat er niet op'}</li>`).join('')
  const rows = entries.map((e, i) => {
    const dup = scanAlreadyPlanned(who, e.date, e.time)
    const label = e.title === 'Vrij' ? 'Vrij' : 'Werk' + (e.note ? ' · ' + esc(e.note) : '')
    return `<div class="scan-entry${dup ? ' is-dup' : ''}">
      <input type="checkbox" class="scan-check" data-idx="${i}" ${dup ? '' : 'checked'} aria-label="Dienst ${i + 1} toevoegen" />
      <input type="date" class="scan-date" data-idx="${i}" value="${esc(e.date || '')}" />
      ${e.title === 'Vrij' ? '' : `<input type="time" class="scan-time" data-idx="${i}" value="${esc(e.time || '')}" /><span class="scan-dash">–</span><input type="time" class="scan-endtime" data-idx="${i}" value="${esc(e.end_time || '')}" />`}
      <span class="scan-label">${label}${dup ? ' <em>staat er al</em>' : ''}</span>
    </div>`
  }).join('')
  $('photo-results').innerHTML =
    (problems ? `<ul class="scan-problems">${problems}</ul>` : '') +
    (entries.length ? `<p class="panel-sub" style="margin:8px 0 4px">Controleer de diensten en pas zo nodig aan:</p>${rows}<div class="form-actions" style="margin-top:10px"><button type="button" class="btn btn-primary" id="scan-add-all">Toevoegen aan planner</button></div>` : `<p class="panel-sub">Geen diensten van ${esc(who)} gevonden.</p>`)
  $('photo-results').hidden = false
  $('scan-add-all')?.addEventListener('click', () => addScannedShifts(entries, who))
}

async function addScannedShifts(entries, who) {
  const box = $('photo-results')
  const checks = [...box.querySelectorAll('.scan-check:checked')]
  if (checks.length === 0) { toast('Selecteer minstens één dienst.'); return }
  const addBtn = $('scan-add-all'); addBtn.disabled = true; addBtn.textContent = 'Bezig…'
  const rows = checks.map(cb => {
    const i = cb.dataset.idx, e = entries[Number(i)]
    const date = box.querySelector(`.scan-date[data-idx="${i}"]`).value || e.date
    const isFree = e.title === 'Vrij'
    const time = isFree ? null : (box.querySelector(`.scan-time[data-idx="${i}"]`)?.value || null)
    const end = isFree ? '' : (box.querySelector(`.scan-endtime[data-idx="${i}"]`)?.value || '')
    return { title: who + (isFree ? ' vrij' : ' werken'), who, type: 'eenmalig', weekday: null, date, end_date: null, time, note: end ? 'Tot ' + end : '', category: null, skip_dates: [], source: 'foto', op_fysiek_bord: false, photo_id: null, reminder_minutes: null, birth_year: null }
  })
  const { data: inserted, error } = await dbWrite('insert', 'entries', { data: rows })
  if (error) { toast('Toevoegen mislukt: ' + (error.message || 'onbekende fout')); addBtn.disabled = false; addBtn.textContent = 'Toevoegen aan planner'; return }
  const added = inserted ? inserted.length : rows.length
  toast(added + ' dienst' + (added !== 1 ? 'en' : '') + ' toegevoegd.')
  photoPanel.hidden = true; resetScan()
  loadEntries()
}

// Ticked items go to their own group at the bottom; the rest is grouped per aisle (icon per row), in shop order
function groceryAisle(naam) {
  const own = groceryMeta.aisles[itemKey(naam)]
  return AISLE_IDS.includes(own) ? own : recogniseAisle(parseItem(naam).name)
}
function groceryRowHtml(g) {
  const { name, amount } = parseItem(g.naam), aisle = AISLES.find(a => a.id === groceryAisle(g.naam))
  return `<li class="grocery-item${g.afgevinkt ? ' is-ticked' : ''}"><button type="button" class="check-row grocery-row" data-id="${esc(g.id)}" aria-label="${esc(g.naam)} afvinken (${esc(aisle.label)})"><span class="grocery-check${g.afgevinkt ? ' is-checked' : ''}" aria-hidden="true">${aisleIcon(aisle.id)}<svg class="tick-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l5 5L20 6"></path></svg></span><span class="check-body"><span class="check-title${g.afgevinkt ? ' is-done' : ''}">${esc(name)}</span></span></button><button type="button" class="grocery-amount${amount === 1 ? ' is-one' : ''}" data-id="${esc(g.id)}" aria-label="${esc(name)} aanpassen, aantal nu ${amount}"><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l1-4.5L16.5 4a2 2 0 0 1 3 0l.5.5a2 2 0 0 1 0 3L8.5 19z"></path></svg>${amount}×</span></button></li>`
}
function renderGroceries() {
  const box = $('groceryList'), empty = $('groceryEmpty')
  $('clearCheckedGroceries').hidden = !state.groceries.some(g => g.afgevinkt)
  if (state.groceries.length === 0) { box.innerHTML = ''; empty.hidden = false; return }
  empty.hidden = true
  const sorted = state.groceries.slice().sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '') || a.naam.localeCompare(b.naam))
  const groups = AISLES.map(a => sorted.filter(g => !g.afgevinkt && groceryAisle(g.naam) === a.id))
  groups.push(sorted.filter(g => g.afgevinkt))
  box.innerHTML = groups.filter(x => x.length).map(x => `<ul class="check-list">${x.map(groceryRowHtml).join('')}</ul>`).join('')
  box.querySelectorAll('.grocery-row').forEach(btn => btn.addEventListener('click', () => tickGrocery(btn)))
  box.querySelectorAll('.grocery-amount').forEach(btn => btn.addEventListener('click', () => openGroceryItem(btn.dataset.id)))
}

// ── name, amount and aisle of one item ──
let openItem = null // { id, name, amount, saved, timer }
function openGroceryItem(id) {
  const g = state.groceries.find(x => x.id === id); if (!g) return
  hideAllPanels()
  openItem = { id, ...parseItem(g.naam), saved: g.naam, timer: null }
  $('gi-name').value = openItem.name
  renderGroceryItem()
  groceryItemPanel.hidden = false
}
// Show the change right away; save once after a few quick taps
function saveItem(item, delay) {
  const naam = formatItem(item)
  state.groceries = state.groceries.map(g => g.id === item.id ? { ...g, naam } : g)
  renderGroceryItem(); renderGroceries()
  clearTimeout(item.timer)
  item.timer = setTimeout(async () => {
    if (naam === item.saved) return
    const { error } = await dbWrite('update', 'boodschappen', { id: item.id, data: { naam } })
    if (error) { toast('Opslaan mislukt.'); loadGroceries() } else item.saved = naam
  }, delay)
}
// Called when the name field is left and when the sheet closes (also by tapping next to it)
function commitItemName() {
  if (!openItem || groceryItemPanel.hidden) return
  const typed = parseItem($('gi-name').value), name = capitalize(typed.name), old = openItem.name
  if (!name || (name === old && typed.amount === 1)) { $('gi-name').value = old; return }
  const other = openGrocery(itemKey(name))
  if (other && other.id !== openItem.id) { toast(parseItem(other.naam).name + ' staat al op de lijst, naam niet gewijzigd.'); $('gi-name').value = old; return }
  openItem.name = name
  if (typed.amount > 1) openItem.amount = typed.amount
  $('gi-name').value = name
  saveItem(openItem, 0)
}
$('gi-name').addEventListener('change', commitItemName)
$('gi-name').addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); ev.target.blur() } })
function renderGroceryItem() {
  $('gi-amount').textContent = openItem.amount
  $('gi-minus').disabled = openItem.amount <= 1
  $('gi-plus').disabled = openItem.amount >= MAX_AMOUNT
  const current = groceryAisle(openItem.name)
  $('gi-aisles').innerHTML = AISLES.map(a => `<button type="button" data-aisle="${a.id}" class="${a.id === current ? 'is-on' : ''}" aria-pressed="${a.id === current}">${aisleIcon(a.id)}${esc(a.label)}</button>`).join('')
}
function stepAmount(d) {
  openItem.amount = Math.min(MAX_AMOUNT, Math.max(1, openItem.amount + d))
  saveItem(openItem, 500)
}
$('gi-minus').addEventListener('click', () => stepAmount(-1))
$('gi-plus').addEventListener('click', () => stepAmount(1))
$('gi-close').addEventListener('click', closeFormSheets)
$('gi-done').addEventListener('click', closeFormSheets)
// A chosen aisle is remembered for this product, for the whole family
$('gi-aisles').addEventListener('click', async ev => {
  const b = ev.target.closest('[data-aisle]'); if (!b) return
  commitItemName()
  const key = itemKey(openItem.name), aisle = b.dataset.aisle
  const change = map => { const m = { ...map }; if (aisle === recogniseAisle(openItem.name)) delete m[key]; else m[key] = aisle; return m }
  const before = groceryMeta.aisles
  groceryMeta.aisles = change(before)
  renderGroceryItem(); renderGroceries()
  // Start from the stored version, so choices made on another phone are kept
  const { data, error } = await supabase.from('settings').select('value').eq('id', 'grocery_aisles').maybeSingle()
  const result = error ? { error } : await dbWrite('upsert', 'settings', { data: { id: 'grocery_aisles', value: change(data?.value || {}) } })
  if (result.error) { groceryMeta.aisles = before; renderGroceries(); if (openItem) renderGroceryItem(); toast('Opslaan mislukt.') }
})

// Tap anywhere on a row to tick it off (or tap a ticked one to untick). Ticked items stay on the
// list, struck through at the bottom, until "Wis afgevinkte". Quick successive ticks collect into one
// undo snackbar ("3 items afgevinkt") whose Ongedaan maken unticks them all.
let groceryUndoBuf = []
function setGroceriesTicked(ids, value) {
  state.groceries = state.groceries.map(g => ids.includes(g.id) ? { ...g, afgevinkt: value } : g)
  renderGroceries()
}
async function tickGrocery(btn) {
  const item = state.groceries.find(g => g.id === btn.dataset.id)
  if (!item || btn.disabled) return
  const value = !item.afgevinkt
  btn.disabled = true
  if (value) {
    // show the tick in place for a moment before the row moves down to the ticked items
    btn.querySelector('.grocery-check').classList.add('is-checked')
    btn.querySelector('.check-title').classList.add('is-done')
    await new Promise(r => setTimeout(r, 300))
  }
  setGroceriesTicked([item.id], value)
  const { error } = await dbWrite('update', 'boodschappen', { id: item.id, data: { afgevinkt: value } })
  if (error) { toast('Opslaan mislukt.'); loadGroceries(); return }
  if (!value) return
  if (snackOwner !== 'groceries' || snackEl.hidden) groceryUndoBuf = []
  groceryUndoBuf.push(item.id)
  const ids = groceryUndoBuf.slice()
  undoSnack(ids.length === 1 ? item.naam + ' afgevinkt.' : ids.length + ' items afgevinkt.', async () => {
    groceryUndoBuf = []
    setGroceriesTicked(ids, false)
    const { error: e2 } = await dbWrite('update_many', 'boodschappen', { ids, data: { afgevinkt: false } })
    if (e2) { toast('Herstellen mislukt.'); loadGroceries() }
  }, 'groceries')
}

// ── archive of cleared groceries (filled by /api/data, see api/_lib/groceryArchive.js) ──
function renderArchive(items) {
  const box = $('groceryArchiveList')
  if (items.length === 0) { box.innerHTML = '<p class="empty-note">Nog niets gewist. Vanaf nu komt alles wat je wist hier te staan.</p>'; return }
  // One group per clear action, most recent first
  const groups = new Map()
  items.slice().sort((a, b) => b.at.localeCompare(a.at)).forEach(x => { if (!groups.has(x.at)) groups.set(x.at, []); groups.get(x.at).push(x) })
  box.innerHTML = [...groups].map(([at, list]) => {
    const when = new Date(at).toLocaleString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    return `<p class="archive-when">${esc(capitalize(when))}</p><ul class="check-list">` + list.map(x => {
      const there = !!openGrocery(itemKey(x.naam))
      return `<li><button type="button" class="check-row archive-row" data-naam="${esc(x.naam)}"${there ? ' disabled' : ''}><span class="check-body">${esc(x.naam)}</span><span class="archive-state">${there ? 'Op de lijst' : '+ Terug'}</span></button></li>`
    }).join('') + '</ul>'
  }).join('')
  box.querySelectorAll('.archive-row').forEach(btn => btn.addEventListener('click', async () => {
    const same = [...box.querySelectorAll('.archive-row')].filter(b => itemKey(b.dataset.naam) === itemKey(btn.dataset.naam))
    same.forEach(b => { b.disabled = true })
    const ok = await addGroceries([parseItem(btn.dataset.naam)])
    same.forEach(b => { b.disabled = ok; if (ok) b.querySelector('.archive-state').textContent = 'Op de lijst' })
  }))
}
$('btnGroceryArchive').addEventListener('click', async () => {
  hideAllPanels(); archivePanel.hidden = false
  $('groceryArchiveList').innerHTML = '<p class="empty-note">Laden…</p>'
  const { data, error } = await supabase.from('settings').select('value').eq('id', 'grocery_archive').maybeSingle()
  if (error) { $('groceryArchiveList').innerHTML = '<p class="empty-note">Kon het archief niet laden.</p>'; return }
  renderArchive(Array.isArray(data?.value) ? data.value : [])
})
$('grocery-archive-close').addEventListener('click', () => { archivePanel.hidden = true })

// ── theme change re-render ──
if (window.matchMedia) {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { renderTasks(); renderWeek() })
}

// Reminders are sent as push notifications by the server (/api/tick via Supabase pg_cron).

// ── login ──
const loginOverlay = $('loginOverlay')
let selectedMember = null

document.querySelectorAll('.login-member').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.login-member').forEach(b => b.classList.remove('is-selected'))
    btn.classList.add('is-selected')
    selectedMember = btn.dataset.who
    document.documentElement.dataset.user = selectedMember
    $('loginPassRow').hidden = false
    focusSoon('loginPass')
  })
})

// Shared family account in Supabase Auth. Reads from the database require this session (RLS: authenticated only).
const FAMILY_EMAIL = 'gezin@weekplanner.app'
async function ensureDbSession(password) {
  try {
    const { data } = await supabase.auth.getSession()
    if (data.session) return true
    if (!password) return false
    const { error } = await supabase.auth.signInWithPassword({ email: FAMILY_EMAIL, password })
    if (error) console.warn('Supabase-login mislukt:', error.message)
    return !error
  } catch { return false }
}

function saveAuthResponse(json) {
  try { if (json && json.calendarToken) localStorage.setItem('wp-cal-token', json.calendarToken) } catch {}
}

async function skipLogin(user, password) {
  state.currentUser = user; document.documentElement.dataset.user = user
  const av = $('avatarBtn'); av.textContent = user.charAt(0).toUpperCase(); av.className = 'avatar-btn ' + personClass(user) + (currentView === 'profile' ? ' is-active' : '')
  await ensureDbSession(password)
  loginOverlay.hidden = true; init()
}

async function tryLogin() {
  const pass = $('loginPass').value
  if (!pass || !selectedMember) return
  $('loginSubmit').disabled = true; $('loginSubmit').textContent = '…'
  try {
    const resp = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pass }) })
    const ct = resp.headers.get('content-type') || ''
    if (!ct.includes('json')) { await skipLogin(selectedMember); return }
    const json = await resp.json().catch(() => ({}))
    if (resp.ok) {
      localStorage.setItem('wp-auth', pass)
      localStorage.setItem('wp-user', selectedMember)
      saveAuthResponse(json)
      await skipLogin(selectedMember, pass)
    } else {
      $('loginError').textContent = resp.status === 429 ? (json.error || 'Te veel pogingen.') : 'Verkeerd wachtwoord'
      $('loginError').hidden = false
    }
  } catch { $('loginError').hidden = false }
  $('loginSubmit').disabled = false; $('loginSubmit').textContent = 'Open'
}

$('loginSubmit').addEventListener('click', tryLogin)
$('loginPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') tryLogin() })

// ── push subscription ──
const pushPromptEl = $('pushPrompt'), pushEnableBtn = $('pushEnable'), pushDismissBtn = $('pushDismiss')

function pushSupported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window }

function showPushPrompt() {
  if (!pushSupported()) return
  if (Notification.permission === 'granted') { if (!localStorage.getItem('wp-push-off')) doSubscribePush(true); return }
  if (Notification.permission === 'denied') return
  if (localStorage.getItem('wp-push-dismissed')) return
  if (pushPromptEl) pushPromptEl.hidden = false
}

// silent: re-register quietly on app start; otherwise confirm with a toast
async function doSubscribePush(silent = false) {
  try {
    const reg = await navigator.serviceWorker.register('/sw.js')
    await navigator.serviceWorker.ready
    const vapidKey = import.meta.env.VITE_VAPID_PUBLIC_KEY
    if (!vapidKey) return
    let sub = await reg.pushManager.getSubscription()
    if (!sub) {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKey })
    }
    const password = localStorage.getItem('wp-auth')
    const resp = await fetch('/api/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, subscription: sub.toJSON(), user: state.currentUser })
    })
    if (resp.ok) { if (!silent) toast('Meldingen staan aan op deze telefoon.'); return true }
    const err = await resp.json().catch(() => ({})); if (!silent) toast('Aanzetten mislukt: ' + (err.error || resp.status))
  } catch (e) { if (!silent) toast('Aanzetten mislukt: ' + e.message) }
  return false
}

// Profile: notifications on/off for this phone + what to get notified about
const prefPush = $('pref-push'), pushHint = $('pushHint')
async function currentPushSub() {
  try { const reg = await navigator.serviceWorker.getRegistration(); return reg ? await reg.pushManager.getSubscription() : null } catch { return null }
}
async function syncPushToggle() {
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent)
  const standalone = navigator.standalone || window.matchMedia('(display-mode: standalone)').matches
  if (!pushSupported()) {
    prefPush.checked = false; prefPush.disabled = true
    pushHint.textContent = isIOS && !standalone ? 'Op de iPhone werken meldingen alleen in de app op je beginscherm (Safari → deelknop → Zet op beginscherm).' : 'Deze browser ondersteunt geen meldingen.'
    return
  }
  prefPush.disabled = false
  const sub = await currentPushSub()
  prefPush.checked = !!sub && Notification.permission === 'granted' && !localStorage.getItem('wp-push-off')
  pushHint.textContent = Notification.permission === 'denied' ? 'Meldingen zijn geblokkeerd. Zet ze aan via Instellingen → Meldingen → Weekplanner.' : ''
}
prefPush.addEventListener('change', async () => {
  if (prefPush.checked) {
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') { prefPush.checked = false; toast('Meldingen zijn niet toegestaan.'); syncPushToggle(); return }
    try { localStorage.removeItem('wp-push-off'); localStorage.removeItem('wp-push-dismissed') } catch {}
    if (!(await doSubscribePush(false))) prefPush.checked = false
  } else {
    const sub = await currentPushSub()
    if (sub) {
      const endpoint = sub.endpoint
      try { await sub.unsubscribe() } catch {}
      fetch('/api/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: localStorage.getItem('wp-auth'), action: 'unsubscribe', endpoint }) }).catch(() => {})
    }
    try { localStorage.setItem('wp-push-off', '1'); localStorage.setItem('wp-push-dismissed', '1') } catch {}
    toast('Meldingen staan uit op deze telefoon.')
  }
})
$('pref-notify-scope').addEventListener('change', async ev => {
  const value = ev.target.value
  const { error } = await dbWrite('upsert', 'settings', { data: { id: 'notify_pref_' + state.currentUser, value } })
  if (error) { toast('Opslaan mislukt.'); ev.target.value = myNotifyPref; return }
  myNotifyPref = value
  toast(value === 'all' ? 'Je krijgt een melding bij alle nieuwe afspraken.' : value === 'mine' ? 'Je krijgt alleen meldingen voor afspraken waar je bij bent.' : 'Geen meldingen meer bij nieuwe afspraken.')
})

if (pushEnableBtn) pushEnableBtn.addEventListener('click', async () => {
  if (pushPromptEl) pushPromptEl.hidden = true
  const permission = await Notification.requestPermission()
  if (permission === 'granted') { try { localStorage.removeItem('wp-push-off') } catch {}; doSubscribePush(false) }
  else { toast('Notificaties zijn geblokkeerd. Schakel ze in via Instellingen.') }
})
if (pushDismissBtn) pushDismissBtn.addEventListener('click', () => {
  if (pushPromptEl) pushPromptEl.hidden = true
  try { localStorage.setItem('wp-push-dismissed', '1') } catch {}
})

// ── profile prefs ──
const prefWeather = $('pref-weather'), prefBirthdays = $('pref-birthdays'), prefDarkmode = $('pref-darkmode')
prefWeather.checked = pref('showWeather', true)
prefBirthdays.checked = pref('showBirthdays', true)
prefDarkmode.checked = pref('darkMode', false)
// Theme is an explicit choice (unchecked = light, checked = dark); it no longer follows the phone's setting
function applyTheme(dark) {
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
  const meta = document.getElementById('themeColorMeta'); if (meta) meta.content = dark ? '#1a1b1c' : '#ffffff'
}
applyTheme(pref('darkMode', false))
prefWeather.addEventListener('change', () => { savePref('showWeather', prefWeather.checked); state.weather = null; renderWeek() })
prefBirthdays.addEventListener('change', () => { savePref('showBirthdays', prefBirthdays.checked); renderWeek() })
prefDarkmode.addEventListener('change', () => {
  savePref('darkMode', prefDarkmode.checked)
  applyTheme(prefDarkmode.checked)
  renderWeek(); renderTasks()
})
// ── digest opt-out ──
const prefDigest = $('pref-digest')
let digestOptout = []
async function loadDigestPref() {
  try {
    const { data } = await supabase.from('settings').select('value').eq('id', 'digest_optout').single()
    if (data && Array.isArray(data.value)) digestOptout = data.value
  } catch {}
  prefDigest.checked = !digestOptout.includes(state.currentUser)
}
prefDigest.addEventListener('change', async () => {
  const user = state.currentUser
  if (!user) return
  if (prefDigest.checked) digestOptout = digestOptout.filter(u => u !== user)
  else if (!digestOptout.includes(user)) digestOptout.push(user)
  await dbWrite('upsert', 'settings', { data: { id: 'digest_optout', value: digestOptout } })
  toast(prefDigest.checked ? 'Dagelijkse digest ingeschakeld' : 'Dagelijkse digest uitgeschakeld')
})

// ── digest time (gezinsbreed) ──
const prefDigestTime = $('pref-digest-time')
async function loadDigestTime() {
  try {
    const { data } = await supabase.from('settings').select('value').eq('id', 'digest_time').single()
    if (data?.value) prefDigestTime.value = data.value
  } catch {}
}
prefDigestTime.addEventListener('change', async () => {
  const { error } = await dbWrite('upsert', 'settings', { data: { id: 'digest_time', value: prefDigestTime.value } })
  if (error) { toast('Opslaan mislukt.'); return }
  toast(`Digest-tijdstip ingesteld op ${prefDigestTime.value}`)
})

// ── location search ──
const locInput = $('locationInput'), locResults = $('locationResults'), locCurrent = $('locationCurrent')
locCurrent.textContent = locationCoords.name ? `Huidige locatie: ${locationCoords.name}` : ''
let locTimer = null
locInput.addEventListener('input', () => {
  clearTimeout(locTimer)
  const q = locInput.value.trim()
  if (q.length < 2) { locResults.hidden = true; return }
  locTimer = setTimeout(async () => {
    try {
      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=5&language=nl&format=json`)
      const json = await r.json()
      if (!json.results || json.results.length === 0) { locResults.innerHTML = '<li>Geen resultaten</li>'; locResults.hidden = false; return }
      locResults.innerHTML = json.results.map((r, i) => `<li data-idx="${i}">${esc(r.name)} <span class="loc-sub">${esc([r.admin1, r.country].filter(Boolean).join(', '))}</span></li>`).join('')
      locResults.hidden = false
      locResults.querySelectorAll('li').forEach(li => li.addEventListener('click', async () => {
        const loc = json.results[li.dataset.idx]
        if (!loc) return
        locationCoords = { lat: loc.latitude, lon: loc.longitude, name: loc.name }
        try { localStorage.setItem('wp-location', JSON.stringify(locationCoords)) } catch {}
        await dbWrite('upsert', 'settings', { data: { id: 'location', value: locationCoords } })
        locCurrent.textContent = `Huidige locatie: ${loc.name}`
        locInput.value = ''
        locResults.hidden = true
        localStorage.removeItem('wp-weather')
        weatherCache.data = null; weatherCache.fetched = 0
        state.weather = null; renderWeek()
        toast(`Locatie ingesteld op ${loc.name}`)
      }))
    } catch {}
  }, 400)
})

$('btnTestDigest').addEventListener('click', () => {
  const btn = $('btnTestDigest')
  if (btn.disabled) return
  btn.disabled = true
  let sec = 10
  btn.textContent = `Digest over ${sec}s…`
  const iv = setInterval(() => {
    sec--
    if (sec > 0) { btn.textContent = `Digest over ${sec}s…`; return }
    clearInterval(iv)
    btn.textContent = 'Wordt verstuurd…'
    fetch('/api/digest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: localStorage.getItem('wp-auth'), test: true }) })
      .then(r => r.json())
      .then(json => { if (json.ok) toast(`Digest verstuurd naar ${json.sent} apparaat${json.sent !== 1 ? 'en' : ''}!`); else toast(json.error || 'Mislukt.') })
      .catch(() => toast('Digest versturen mislukt.'))
      .finally(() => { btn.disabled = false; btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px;vertical-align:-3px;margin-right:6px"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>Test digest nu versturen' })
  }, 1000)
})

$('btnCopyCalendar').addEventListener('click', () => {
  const token = localStorage.getItem('wp-cal-token')
  if (!token) { toast('Agenda-link niet beschikbaar. Log opnieuw in.'); return }
  const url = window.location.origin + '/api/calendar?token=' + encodeURIComponent(token)
  navigator.clipboard.writeText(url).then(() => toast('Agenda-link gekopieerd!')).catch(() => toast('Kopiëren mislukt.'))
})
$('btnLogout').addEventListener('click', async () => {
  try { await supabase.auth.signOut() } catch {}
  localStorage.removeItem('wp-auth'); localStorage.removeItem('wp-user'); localStorage.removeItem('wp-cal-token')
  ;['entries', 'groceries', 'grocery-meta', 'favorites'].forEach(k => localStorage.removeItem('wp-cache-' + k))
  window.location.reload()
})

// ── init ──
async function init() {
  await Promise.all([loadEntries(), loadGroceries(), loadGroceryMeta(), loadLocation()])
  subscribeRealtime()
  renderWeek()
  loadTodayWeather()
  loadDigestPref()
  loadDigestTime()
  loadNotifyPref()
  loadAgendaDone()
  showPushPrompt()
  if (state.currentUser) {
    setWho(state.currentUser)
  }
  const hint = $('swipeHint')
  if (hint && localStorage.getItem('wp-swipe-seen')) hint.hidden = true

  try {
    const now = new Date()
    const hhmm = now.toLocaleTimeString('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', hour12: false })
    const { data: timePref } = await supabase.from('settings').select('value').eq('id', 'digest_time').single()
    const digestTime = timePref?.value || '07:00'
    if (hhmm >= digestTime && hhmm < '12:00') {
      const today = now.toISOString().slice(0, 10)
      const lastTrigger = localStorage.getItem('wp-digest-trigger')
      if (lastTrigger !== today) {
        localStorage.setItem('wp-digest-trigger', today)
        fetch('/api/digest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: localStorage.getItem('wp-auth') }) })
      }
    }
  } catch {}
}

;(async function boot() {
  const savedPass = localStorage.getItem('wp-auth')
  const savedUser = localStorage.getItem('wp-user')
  // The login overlay starts hidden (see index.html) so returning users never see it flash.
  if (!savedPass || !savedUser) { loginOverlay.hidden = false; return }

  let hasSession = false
  try { const { data } = await supabase.auth.getSession(); hasSession = !!data.session } catch {}

  if (hasSession) {
    // Open right away; re-check the password in the background (e.g. after a password change)
    skipLogin(savedUser)
    verifySavedLogin(savedPass)
    return
  }

  try {
    const resp = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: savedPass }) })
    const ct = resp.headers.get('content-type') || ''
    if (!ct.includes('json')) return skipLogin(savedUser)
    if (resp.ok) { saveAuthResponse(await resp.json().catch(() => ({}))); return skipLogin(savedUser, savedPass) }
    loginOverlay.hidden = false
  } catch {
    // No connection: open with cached data
    return skipLogin(savedUser)
  }
})()

async function verifySavedLogin(password) {
  try {
    const resp = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) })
    if (!(resp.headers.get('content-type') || '').includes('json')) return
    if (resp.ok) { saveAuthResponse(await resp.json().catch(() => ({}))); return }
    if (resp.status === 401) {
      // Saved password no longer valid: sign out and show the login screen
      try { await supabase.auth.signOut() } catch {}
      localStorage.removeItem('wp-auth')
      window.location.reload()
    }
  } catch {}
}

showView(defaultView())
