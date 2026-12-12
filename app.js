/* Hovedpinedagbog – brugerflade. Ingen eksterne scripts, ingen server, ingen sporing. */
(function () {
  'use strict';
  const L = window.HL, C = window.HC;
  const APP_VERSION = '1.1.0';
  const DB_MAIN = 'hovedpinedagbog';
  const DB_DEMO = 'hovedpinedagbog-eksempeldata';
  const DATA_STORES = ['days', 'episodes', 'intakes', 'meds', 'factors', 'events', 'profile', 'settings'];
  const MAX_FACTORS = 2;

  const S = { days: [], episodes: [], intakes: [], meds: [], factors: [], events: [], profile: [], settings: [] };
  let settings = {};
  let store = null;
  let demo = false;
  let idx = null;
  let F = null; // formular-tilstand for "Registrér dagen"
  let sheetCtx = null;
  let calMonth = null;
  let ovPeriod = { kind: '28', month: null };
  let reportPeriod = { kind: '28', month: null };
  let pendingImport = null;
  let expPrefill = null;
  const LOWISH = ['low', 'lt6'];
  let swWaiting = null;

  const $ = (sel) => document.querySelector(sel);
  const main = () => $('#main');

  /* ---------- Hjælpere ---------- */
  function esc(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  const nowIso = () => new Date().toISOString();
  const today = () => L.dateKey(new Date());
  function localIso(key, time) {
    const [h, m] = (time || '12:00').split(':').map(Number);
    const d = L.parseKey(key); d.setHours(h, m, 0, 0); return d.toISOString();
  }
  function timeOf(iso) { return L.fmtTime(iso); }
  function keyOf(iso) { return L.dateKey(new Date(iso)); }
  function relDay(key) {
    const t = today();
    if (key === t) return 'i dag';
    if (key === L.addDays(t, -1)) return 'i går';
    return L.fmtDate(key, true).toLowerCase();
  }
  function setting(k, def) { return settings[k] !== undefined ? settings[k] : def; }

  /* ---------- Lagring ---------- */
  async function openStore(isDemo) {
    demo = isDemo;
    store = new window.HDB.Store(isDemo ? DB_DEMO : DB_MAIN);
    await store.open();
    await load();
  }
  async function load() {
    const all = await store.dumpAll(DATA_STORES);
    DATA_STORES.forEach((s) => (S[s] = all[s] || []));
    settings = {};
    S.settings.forEach((r) => (settings[r.key] = r.value));
    rebuild();
  }
  function rebuild() { idx = L.buildIndex(S, today()); }
  function stamp(rec) { rec.updatedAt = nowIso(); if (!rec.createdAt) rec.createdAt = rec.updatedAt; return rec; }

  async function save(storeName, rec) {
    try {
      await store.put(storeName, rec);
    } catch (e) {
      toast('Kunne ikke gemme. Prøv igen. Dine tidligere data er ikke ændret.');
      throw e;
    }
    const keyField = storeName === 'days' ? 'date' : (storeName === 'profile' || storeName === 'settings') ? 'key' : 'id';
    const i = S[storeName].findIndex((r) => r[keyField] === rec[keyField]);
    if (i >= 0) S[storeName][i] = rec; else S[storeName].push(rec);
    if (storeName === 'settings') settings[rec.key] = rec.value;
    rebuild();
    if (!demo) askPersist();
  }
  async function remove(storeName, key) {
    try { await store.del(storeName, key); } catch (e) { toast('Kunne ikke slette. Prøv igen.'); throw e; }
    const keyField = storeName === 'days' ? 'date' : (storeName === 'profile' || storeName === 'settings') ? 'key' : 'id';
    S[storeName] = S[storeName].filter((r) => r[keyField] !== key);
    rebuild();
  }
  async function setSetting(k, v) { await save('settings', { key: k, value: v, updatedAt: nowIso() }); }
  let persistAsked = false;
  function askPersist() {
    if (persistAsked || !navigator.storage || !navigator.storage.persist) return;
    persistAsked = true;
    navigator.storage.persist().catch(() => {});
  }

  function getDay(key) { return S.days.find((d) => d.date === key) || null; }
  async function saveDayPatch(key, patch) {
    const cur = getDay(key) || { date: key, headache: null, meds: null, factors: {}, details: {} };
    const rec = JSON.parse(JSON.stringify(cur));
    if ('headache' in patch && patch.headache !== cur.headache) rec.headacheAt = nowIso();
    if ('meds' in patch && patch.meds !== cur.meds) rec.medsAt = nowIso();
    Object.assign(rec, patch);
    if (!rec.factors) rec.factors = {};
    if (!rec.details) rec.details = {};
    await save('days', stamp(rec));
    return rec;
  }

  /* ---------- Tema og tekststørrelse ---------- */
  function applyLook() {
    const theme = setting('theme', 'soft');
    const size = setting('textSize', 'normal');
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.size = size;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#16181a' : theme === 'light' ? '#ffffff' : '#e9e5de');
  }

  /* ---------- Toast og ark ---------- */
  let toastTimer = null;
  let toastAction = null;
  function toast(text, actionLabel, actionFn) {
    const t = $('#toast');
    toastAction = actionFn || null;
    t.innerHTML = '<span>' + esc(text) + '</span>' + (actionLabel ? ' <button type="button" class="linkbtn" data-act="toast-action">' + esc(actionLabel) + '</button>' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; toastAction = null; }, actionLabel ? 8000 : 4000);
  }
  function openSheet(html, ctx) {
    sheetCtx = ctx || null;
    const r = $('#sheet');
    r.innerHTML = '<div class="sheet-backdrop" data-act="sheet-close"></div><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' + html + '</div>';
    r.hidden = false;
    document.body.classList.add('sheet-open');
    const f = r.querySelector('h2, [autofocus]');
    if (f) { f.setAttribute('tabindex', '-1'); f.focus(); }
  }
  function closeSheet() {
    const r = $('#sheet'); r.hidden = true; r.innerHTML = ''; sheetCtx = null;
    document.body.classList.remove('sheet-open');
  }

  /* ---------- UI-byggesten ---------- */
  function choice(name, options, selected, opts) {
    const o = opts || {};
    return '<div class="choices' + (o.cols ? ' cols-' + o.cols : '') + (o.cls ? ' ' + o.cls : '') + '" role="group" aria-label="' + esc(o.label || name) + '">' +
      options.map(([v, lab, aria]) => {
        const on = selected === v;
        return '<button type="button" class="choice' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="choose" data-name="' + esc(name) + '" data-value="' + esc(v) + '"' + (aria ? ' aria-label="' + esc(aria) + '"' : '') + '>' +
          '<span class="mark" aria-hidden="true">' + (on ? '✓' : '') + '</span>' + esc(lab) + '</button>';
      }).join('') + '</div>';
  }
  function back(href, label) {
    return '<a class="back" href="' + href + '"><span aria-hidden="true">‹</span> ' + esc(label || 'Tilbage') + '</a>';
  }
  function demoBanner() {
    return demo ? '<div class="demo-banner" role="note"><strong>Eksempeldata.</strong> Det her er opdigtede registreringer til afprøvning, ikke dine. <a href="#/mere/eksempel">Tilbage til mine data</a></div>' : '';
  }
  const HEADACHE_TXT = { yes: 'Hovedpine', no: 'Ingen hovedpine', unknown: 'Ved ikke', uncertain: 'Uafklaret forløb', missing: 'Ikke registreret' };
  const MEDS_TXT = { yes: 'Akutmedicin taget', none: 'Ingen akutmedicin', unknown: 'Ved ikke', missing: 'Ikke registreret' };
  const IMPACT_OPTS = [['normal', 'Kunne det sædvanlige'], ['limited', 'Måtte begrænse aktiviteter'], ['stopped', 'Måtte stoppe eller ligge ned']];
  const IMPACT_TXT = Object.fromEntries(IMPACT_OPTS);
  const DURATION_OPTS = [['<4h', 'Under 4 timer'], ['4-24h', '4–24 timer'], ['>24h', 'Over et døgn'], ['ongoing', 'Fortsætter'], ['unknown', 'Ved ikke']];
  const DURATION_TXT = Object.fromEntries(DURATION_OPTS);
  const YNU = [['yes', 'Ja'], ['no', 'Nej'], ['unknown', 'Ved ikke']];
  const AURA_OPTS = [['no', 'Nej'], ['known', 'Min kendte aura'], ['unsure', 'Usikker'], ['other', 'Andre symptomer']];
  const PLACES = ['Venstre side', 'Højre side', 'Begge sider', 'Pande', 'Tindinger', 'Bag øjet', 'Nakke og baghoved', 'Hele hovedet'];
  const CHARS = ['Dunkende eller bankende', 'Trykkende eller strammende', 'Jagende eller stikkende', 'Andet'];

  function activeFactorsOn(key) {
    return S.factors.filter((f) => L.factorActiveOn(f, key) && factorTpl(f)).sort((a, b) => (a.order || 0) - (b.order || 0));
  }
  function factorTpl(f) { return C.templateFor(f); }
  function activeMeds() { return S.meds.filter((m) => !m.archived).sort((a, b) => (a.order || 0) - (b.order || 0)); }
  function medLabel(it) { const n = L.intakeName(it, idx.medsById); return n; }
  function ongoingEpisodes() { return S.episodes.filter((e) => e.status === 'ongoing').sort((a, b) => a.start < b.start ? -1 : 1); }

  /* ---------- Router ---------- */
  function parseRoute() {
    const h = (location.hash || '#/idag').replace(/^#\/?/, '');
    const parts = h.split('/');
    return { parts, tab: parts[0] || 'idag' };
  }
  const TAB_OF = { idag: 'idag', anfald: 'idag', registrer: 'idag', kalender: 'kalender', dag: 'kalender', forloeb: 'kalender', overblik: 'moenstre', moenstre: 'moenstre', laege: 'moenstre', mere: 'mere', hjaelp: 'mere', vejledning: 'mere', om: 'mere' };

  function render() {
    const r = parseRoute();
    const p = r.parts;
    let html = '';
    let title = 'Hovedpinedagbog';
    try {
      switch (r.tab) {
        case 'idag': html = viewToday(); title = 'I dag'; break;
        case 'anfald': html = viewAttack(p[1]); title = 'Hovedpine i gang'; break;
        case 'registrer': html = viewRegister(L.isValidKey(p[1]) ? p[1] : today()); title = 'Registrér dagen'; break;
        case 'kalender': html = viewCalendar(); title = 'Kalender'; break;
        case 'dag': html = viewDay(L.isValidKey(p[1]) ? p[1] : today()); title = 'Dag'; break;
        case 'forloeb': html = viewEpisode(p[1]); title = 'Forløb'; break;
        case 'overblik': html = viewPatterns('tal'); title = 'Mønstre'; break;
        case 'moenstre': html = viewPatterns(p[1], p[2]); title = 'Mønstre'; break;
        case 'laege': html = viewReport(); title = 'Oversigt til lægen'; break;
        case 'mere': html = viewMore(p[1]); title = 'Mere'; break;
        case 'hjaelp': html = viewHelp(); title = 'Hjælp ved alvorlige symptomer'; break;
        case 'vejledning': html = viewGuide(); title = 'Sådan bruger du appen'; break;
        case 'om': html = viewAbout(); title = 'Om appen'; break;
        default: html = viewToday();
      }
    } catch (e) {
      console.error(e);
      html = '<div class="card"><h1>Noget gik galt</h1><p>Visningen kunne ikke vises. Dine gemte data er ikke ændret.</p><p><a href="#/idag">Gå til I dag</a></p></div>';
    }
    const keepScroll = render.lastHash === location.hash;
    const y = window.scrollY;
    main().innerHTML = demoBanner() + html;
    document.title = title + ' · Hovedpinedagbog';
    const tab = TAB_OF[r.tab] || 'idag';
    document.querySelectorAll('.nav a').forEach((a) => {
      const on = a.dataset.tab === tab;
      a.classList.toggle('on', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    document.body.classList.toggle('calm', r.tab === 'anfald');
    if (keepScroll) window.scrollTo(0, y);
    else {
      window.scrollTo(0, 0);
      const h1 = main().querySelector('h1');
      if (h1 && render.lastHash !== undefined) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: true }); }
    }
    render.lastHash = location.hash;
    if (r.tab === 'mere' && p[1] === 'backup') afterBackupRender();
  }

  /* ================= I DAG ================= */
  function viewToday() {
    const t = today();
    const d = L.deriveDay(t, idx);
    const y = L.deriveDay(L.addDays(t, -1), idx);
    const ong = ongoingEpisodes();
    let h = '<h1 class="date-title">' + esc(L.fmtDate(t, true)) + '</h1>';

    ong.forEach((ep) => {
      const sk = keyOf(ep.start);
      const cu = ep.confirmedUntil || ep.start;
      const stale = L.hoursBetween(cu, nowIso()) > 12;
      h += '<section class="card ongoing" aria-label="Hovedpine i gang">' +
        '<h2>Hovedpine i gang</h2>' +
        '<p>Startede ' + esc(relDay(sk)) + ' kl. ' + esc(timeOf(ep.start)) + (ep.startApprox ? ' (omtrent)' : '') + '.</p>' +
        (stale ? '<p class="muted">Sidst bekræftet ' + esc(relDay(keyOf(cu))) + ' kl. ' + esc(timeOf(cu)) + '. Er den stadig i gang?</p>' : '') +
        '<div class="btn-col">' +
        '<button class="btn" data-act="ep-end" data-id="' + ep.id + '">Hovedpinen er slut</button>' +
        '<button class="btn" data-act="ep-continue" data-id="' + ep.id + '">Den fortsætter</button>' +
        '<button class="btn" data-act="ep-unsure" data-id="' + ep.id + '">Usikker på, hvornår den sluttede</button>' +
        '</div></section>';
    });

    if (d.headacheConflict || d.medsConflict) {
      h += '<div class="note"><p>Der er modstridende oplysninger for i dag.</p><a class="btn" href="#/dag/' + t + '">Se og afklar</a></div>';
    }

    if (!d.day || (d.day.headache == null && d.day.meds == null)) {
      h += '<p class="status">I dag er ikke registreret endnu.</p>';
    } else {
      h += '<p class="status">I dag: ' + esc(HEADACHE_TXT[d.headache].toLowerCase()) + ' · ' + esc(MEDS_TXT[d.meds].toLowerCase()) + '. <a href="#/registrer/' + t + '">Ret</a></p>';
    }

    h += '<div class="big-actions">' +
      '<button class="btn big primary" data-act="ep-start">Hovedpine startet nu</button>' +
      '<button class="btn big" data-act="med-sheet" data-date="' + t + '">Registrér medicin</button>' +
      '<a class="btn big" href="#/registrer/' + t + '">Registrér dagen</a>' +
      '</div>';

    const ax = activeExperiment();
    if (ax) {
      const a = L.experimentAnalysis(ax, t, idx, null);
      h += '<p class="status small">Test i gang: ' + esc(ax.title) + ' – dag ' + a.daysDone + ' af ' + a.length + '. <a href="#/moenstre/test">Se testen</a></p>';
    }
    if (d.intakes.length) {
      h += '<section class="card"><h2>Medicin i dag</h2><ul class="plain">' +
        d.intakes.map((it) => '<li>' + esc(timeOf(it.time)) + (it.timeApprox ? ' (omtrent)' : '') + ' · ' + esc(medLabel(it)) + (it.amount ? ' · ' + esc(it.amount) : '') + '</li>').join('') +
        '</ul></section>';
    }

    const yk = L.addDays(t, -1);
    const anyData = S.days.length + S.episodes.length + S.intakes.length > 0;
    if (anyData && y.headache === 'missing' && y.meds === 'missing') {
      h += '<p class="muted">I går (' + esc(L.fmtDate(yk, true).toLowerCase()) + ') er ikke registreret. <a href="#/registrer/' + yk + '">Registrér i går</a></p>';
    }

    const lb = setting('lastBackup', null);
    const firstData = S.days.map((x) => x.date).sort()[0];
    if (!demo && firstData && L.compareKeys(firstData, L.addDays(t, -14)) <= 0 && (!lb || L.hoursBetween(lb, nowIso()) > 24 * 30)) {
      h += '<p class="muted">Det er en god idé at gemme en backup en gang imellem. <a href="#/mere/backup">Backup</a></p>';
    }

    h += '<p class="help-link"><a href="#/hjaelp">Hjælp ved alvorlige symptomer</a></p>';
    return h;
  }

  /* ---------- Hurtig registrering af anfald ---------- */
  async function startEpisode() {
    const recent = ongoingEpisodes().find((e) => L.hoursBetween(e.start, nowIso()) < 0.05);
    if (recent) { location.hash = '#/anfald/' + recent.id; return; }
    const t = nowIso();
    const ep = stamp({ id: uid(), start: t, startApprox: false, status: 'ongoing', confirmedUntil: t, end: null, endApprox: false, note: '' });
    await save('episodes', ep);
    location.hash = '#/anfald/' + ep.id;
  }
  function viewAttack(id) {
    const ep = S.episodes.find((e) => e.id === id);
    if (!ep) return '<h1>Forløbet findes ikke</h1><p><a href="#/idag">Tilbage til I dag</a></p>';
    const ended = ep.status !== 'ongoing';
    return '<div class="calm-view">' +
      '<h1>' + (ended ? 'Forløbet er gemt' : 'Gemt kl. ' + esc(timeOf(ep.start))) + '</h1>' +
      '<p class="calm-text">' + (ended ? 'Du kan tilføje detaljer senere.' : 'Du behøver ikke gøre mere nu. Detaljer kan tilføjes senere.') + '</p>' +
      '<div class="btn-col">' +
      '<button class="btn big" data-act="med-sheet" data-date="' + today() + '">Registrér medicin</button>' +
      (ended ? '' : '<button class="btn big" data-act="ep-end" data-id="' + ep.id + '">Hovedpinen er slut</button>') +
      '<a class="btn" href="#/forloeb/' + ep.id + '">Ret starttid eller tilføj note</a>' +
      '<a class="btn" href="#/idag">Tilbage til I dag</a>' +
      '</div></div>';
  }
  function endSheet(id) {
    const ep = S.episodes.find((e) => e.id === id);
    if (!ep) return;
    const n = new Date();
    openSheet('<h2 id="sheet-title">Hvornår sluttede hovedpinen?</h2>' +
      '<div class="btn-col">' +
      '<button class="btn big" data-act="ep-end-now" data-id="' + id + '">Lige nu (kl. ' + esc(L.pad(n.getHours()) + ':' + L.pad(n.getMinutes())) + ')</button>' +
      '</div>' +
      '<fieldset class="field"><legend>Eller vælg tidspunkt</legend>' +
      '<label>Dato <input type="date" id="end-date" value="' + today() + '" min="' + keyOf(ep.start) + '" max="' + today() + '"></label>' +
      '<label>Klokken <input type="time" id="end-time" value="' + L.pad(n.getHours()) + ':' + L.pad(n.getMinutes()) + '"></label>' +
      '<label class="check"><input type="checkbox" id="end-approx" checked> Tidspunktet er omtrentligt</label>' +
      '<button class="btn" data-act="ep-end-at" data-id="' + id + '">Gem sluttidspunkt</button></fieldset>' +
      '<div class="btn-col"><button class="btn" data-act="ep-unsure" data-id="' + id + '">Jeg er usikker på sluttidspunktet</button>' +
      '<button class="btn ghost" data-act="sheet-close">Annullér</button></div>');
  }
  async function endEpisode(id, endIso, approx) {
    const ep = S.episodes.find((e) => e.id === id);
    if (!ep) return;
    if (new Date(endIso) < new Date(ep.start)) { toast('Sluttidspunktet ligger før starten. Ret tidspunktet.'); return false; }
    if (new Date(endIso) > new Date(Date.now() + 5 * 60000)) { toast('Sluttidspunktet ligger i fremtiden.'); return false; }
    const rec = Object.assign({}, ep, { status: 'ended', end: endIso, endApprox: !!approx });
    await save('episodes', stamp(rec));
    closeSheet();
    toast('Gemt: hovedpinen sluttede ' + relDay(keyOf(endIso)) + ' kl. ' + timeOf(endIso) + '.');
    return true;
  }

  /* ---------- Medicinark ---------- */
  function medSheet(dateKey) {
    const isToday = dateKey === today();
    const n = new Date();
    const time = isToday ? L.pad(n.getHours()) + ':' + L.pad(n.getMinutes()) : '12:00';
    const meds = activeMeds();
    openSheet('<h2 id="sheet-title">Registrér medicin</h2>' +
      '<p class="muted">' + esc(L.fmtDate(dateKey, true)) + '. Tryk på præparatet for at gemme.</p>' +
      '<div class="time-row"><label>Klokken <input type="time" id="med-time" value="' + time + '"></label>' +
      '<label class="check"><input type="checkbox" id="med-approx"' + (isToday ? '' : ' checked') + '> Omtrent</label></div>' +
      (meds.length ? '<div class="btn-col">' + meds.map((m) => '<button class="btn big" data-act="med-take" data-id="' + m.id + '">' + esc(m.name) + (m.strength ? ' <span class="muted">' + esc(m.strength) + '</span>' : '') + '</button>').join('') + '</div>'
        : '<p>Din medicinliste er tom. Skriv navnet herunder. Du kan gemme det på listen, så det kræver ét tryk næste gang.</p>') +
      '<details class="field"' + (meds.length ? '' : ' open') + '><summary>Andet præparat</summary>' +
      '<label>Navn <input type="text" id="med-other-name" autocomplete="off" maxlength="80"></label>' +
      '<label class="check"><input type="checkbox" id="med-other-save" checked> Gem på min liste</label>' +
      '<button class="btn" data-act="med-take-other">Gem</button></details>' +
      '<button class="btn ghost" data-act="sheet-close">Luk</button>', { dateKey });
  }
  async function takeMed(medId, name) {
    const ctx = sheetCtx || { dateKey: today() };
    const time = ($('#med-time') || {}).value || '12:00';
    const approx = !!($('#med-approx') || {}).checked;
    const iso = localIso(ctx.dateKey, time);
    if (new Date(iso) > new Date(Date.now() + 5 * 60000)) { toast('Tidspunktet ligger i fremtiden. Ret klokkeslættet.'); return; }
    let mid = medId;
    if (!mid && name) {
      if (($('#med-other-save') || {}).checked) {
        const m = stamp({ id: uid(), name: name.trim(), strength: '', cls: 'unknown', archived: false, order: S.meds.length });
        await save('meds', m); mid = m.id;
      }
    }
    const it = stamp({ id: uid(), medId: mid || null, name: mid ? null : name.trim(), cls: mid ? null : 'unknown', time: iso, timeApprox: approx, amount: '' });
    if (mid) { const m = S.meds.find((x) => x.id === mid); it.name = m ? m.name : null; }
    await save('intakes', it);
    closeSheet();
    toast('Gemt: ' + medLabel(it) + ' kl. ' + timeOf(iso) + '.', 'Fortryd', async () => { await remove('intakes', it.id); toast('Registreringen er fjernet.'); render(); });
    render();
  }

  /* ================= REGISTRÉR DAGEN ================= */
  function initForm(key) {
    const d = L.deriveDay(key, idx);
    const day = d.day || {};
    F = {
      key,
      headache: day.headache || null,
      medsChoice: d.intakes.length ? 'list' : (day.meds || null),
      peakPain: Number.isInteger(day.peakPain) ? day.peakPain : null,
      impact: day.impact || null,
      duration: day.duration || null,
      factors: Object.assign({}, day.factors || {}),
      details: Object.assign({ places: [], chars: [] }, JSON.parse(JSON.stringify(day.details || {}))),
      autoYes: false,
    };
    if (d.headache === 'yes' && day.headache !== 'yes') { F.headache = 'yes'; F.autoYes = true; }
  }
  function viewRegister(key) {
    if (!F || F.key !== key) initForm(key);
    const d = L.deriveDay(key, idx);
    const isToday = key === today();
    if (L.compareKeys(key, today()) > 0) return '<h1>Fremtidig dato</h1><p>Du kan kun registrere dage, der er begyndt.</p>' + back('#/idag');
    let h = back(isToday ? '#/idag' : '#/dag/' + key) + '<h1>' + (isToday ? 'Registrér i dag' : 'Registrér ' + esc(L.fmtDate(key, true).toLowerCase())) + '</h1>';

    h += '<section class="q"><h2 id="q-head">' + (isToday ? 'Har du haft hovedpine i dag?' : 'Havde du hovedpine denne dag?') + '</h2>';
    if (d.confirmedEps.length) {
      h += '<p class="muted">Registreret forløb: ' + d.confirmedEps.map((ep) => epSpanText(ep)).map(esc).join('; ') + '.</p>';
    }
    if (F.autoYes) h += '<p class="muted">"Ja" er valgt, fordi der er registreret hovedpine denne dag.</p>';
    h += choice('headache', YNU, F.headache, { label: 'Hovedpine', cols: 3 }) + '</section>';

    h += '<section class="q"><h2>' + (isToday ? 'Har du taget akutmedicin mod hovedpine i dag?' : 'Tog du akutmedicin mod hovedpine denne dag?') + '</h2>';
    if (d.intakes.length) {
      h += '<ul class="plain intakes">' + d.intakes.map((it) => '<li>' + esc(timeOf(it.time)) + (it.timeApprox ? ' (omtrent)' : '') + ' · ' + esc(medLabel(it)) + ' <button class="linkbtn" data-act="intake-edit" data-id="' + it.id + '">Ret</button></li>').join('') + '</ul>';
    }
    h += choice('medsChoice', [['none', 'Ingen'], ['list', d.intakes.length ? 'Tilføj fra min liste' : 'Vælg fra min liste'], ['unknown', 'Ved ikke']], F.medsChoice, { label: 'Akutmedicin' }) + '</section>';

    if (F.headache === 'yes') {
      h += '<section class="q"><h2>Dagens højeste smerte</h2>' + painScale(F.peakPain) + '</section>';
      h += '<section class="q"><h2>Påvirkning</h2>' + choice('impact', IMPACT_OPTS, F.impact, { label: 'Påvirkning' }) + '</section>';
      const ended = d.confirmedEps.filter((ep) => ep.status === 'ended');
      if (ended.length && ended.length === d.confirmedEps.length) {
        const hrs = Math.max(...ended.map(L.episodeDurationHours).filter((x) => x !== null));
        h += '<section class="q"><h2>Varighed</h2><p>Fra det registrerede forløb: ' + esc(L.fmtHours(hrs)) + '.</p></section>';
      }
    }

    h += factorsSection(key, isToday);

    const det = F.details;
    const anyDet = det.nausea || det.lightSound || det.worseActivity || det.aura || det.note || det.likeKnownMigraine || (det.places || []).length || (det.chars || []).length;
    h += '<details class="q details"' + (anyDet || F.duration ? ' open' : '') + '><summary>Tilføj detaljer (frivilligt)</summary>' +
      (F.headache === 'yes' ? '<h3>Omtrentlig varighed</h3>' + choice('duration', DURATION_OPTS, F.duration, { label: 'Varighed', cols: 2 }) : '') +
      '<h3>Kvalme</h3>' + choice('det:nausea', YNU, det.nausea || null, { cols: 3 }) +
      '<h3>Generet af lys eller lyd</h3>' + choice('det:lightSound', YNU, det.lightSound || null, { cols: 3 }) +
      '<h3>Værre ved almindelig aktivitet (fx gå på trapper)</h3>' + choice('det:worseActivity', YNU, det.worseActivity || null, { cols: 3 }) +
      '<h3>Aura eller andre symptomer</h3>' + choice('det:aura', AURA_OPTS, det.aura || null, { cols: 2 }) +
      ((det.aura === 'other' || det.aura === 'unsure') ? '<div class="note"><p>Nye eller anderledes symptomer, fx lammelser, talebesvær, synstab eller forvirring, er ikke nødvendigvis aura og bør vurderes af en læge.</p><a href="#/hjaelp">Hvornår skal jeg søge hjælp?</a></div>' +
        '<label class="field">Beskriv kort <input type="text" data-field="det:otherSymptoms" value="' + esc(det.otherSymptoms || '') + '" maxlength="200"></label>' : '') +
      '<h3>Hvor sad smerterne?</h3>' + multi('det:places', PLACES, det.places || []) +
      '<h3>Hvordan føltes de?</h3>' + multi('det:chars', CHARS, det.chars || []) +
      '<label class="field">Kort note <textarea data-field="det:note" rows="3" maxlength="1000">' + esc(det.note || '') + '</textarea></label>' +
      '<label class="check"><input type="checkbox" data-field="det:likeKnownMigraine"' + (det.likeKnownMigraine ? ' checked' : '') + '> Ligner min kendte migræne (din egen vurdering)</label>' +
      '</details>';

    h += '<div class="save-bar"><button class="btn big primary" data-act="reg-save">Gem</button></div>';
    return h;
  }
  function painScale(v) {
    let s = '<div class="pain" role="group" aria-label="Smerte fra 0 til 10">';
    for (let i = 0; i <= 10; i++) {
      const on = v === i;
      s += '<button type="button" class="choice pain-btn' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="choose" data-name="peakPain" data-value="' + i + '" aria-label="' + i + (i === 0 ? ', ingen smerte' : i === 10 ? ', værst tænkelige smerte' : '') + '">' + (on ? '✓' : '') + i + '</button>';
    }
    return s + '</div><div class="pain-ends"><span>0 = ingen smerte</span><span>10 = værst tænkelige</span></div>';
  }
  function multi(name, opts, sel) {
    return '<div class="choices cols-2" role="group">' + opts.map((o) => {
      const on = sel.includes(o);
      return '<button type="button" class="choice' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="toggle" data-name="' + esc(name) + '" data-value="' + esc(o) + '"><span class="mark" aria-hidden="true">' + (on ? '✓' : '') + '</span>' + esc(o) + '</button>';
    }).join('') + '</div>';
  }
  function epSpanText(ep) {
    const s = relDay(keyOf(ep.start)) + ' kl. ' + timeOf(ep.start) + (ep.startApprox ? ' (omtrent)' : '');
    if (ep.status === 'ended' && ep.end) return s + ' til ' + (keyOf(ep.end) !== keyOf(ep.start) ? relDay(keyOf(ep.end)) + ' ' : '') + 'kl. ' + timeOf(ep.end) + (ep.endApprox ? ' (omtrent)' : '');
    if (ep.status === 'endUnknown') return s + ', sluttid ukendt';
    return s + ', fortsætter';
  }

  async function saveRegistration(resolution) {
    const key = F.key;
    const d = L.deriveDay(key, idx);
    // Modstrid: et "nej" må ikke lydløst tilsidesætte registreret hovedpine eller medicin.
    if (F.headache === 'no' && d.confirmedEps.length && !resolution) {
      openSheet('<h2 id="sheet-title">Der er registreret hovedpine denne dag</h2>' +
        '<p>' + esc('Forløb: ' + d.confirmedEps.map(epSpanText).join('; ') + '.') + '</p>' +
        '<p>"Nej" betyder ingen hovedpine på noget tidspunkt af dagen. Hvad er rigtigt?</p>' +
        '<div class="btn-col"><button class="btn big" data-act="reg-resolve" data-r="keep-yes">Der var hovedpine – gem som "Ja"</button>' +
        '<button class="btn" data-act="reg-resolve" data-r="delete-eps">Forløbet var en fejl – slet det</button>' +
        '<button class="btn ghost" data-act="sheet-close">Tilbage til formularen</button></div>' +
        (d.confirmedEps.some((ep) => episodeSpansOtherDays(ep, key)) ? '<p class="muted small">Bemærk: forløbet dækker også andre dage. Sletter du det, forsvinder det også fra dem.</p>' : ''));
      return;
    }
    if (F.medsChoice === 'none' && d.intakes.length && !resolution) {
      openSheet('<h2 id="sheet-title">Der er registreret medicin denne dag</h2>' +
        '<p>' + esc(d.intakes.map((it) => timeOf(it.time) + ' ' + medLabel(it)).join(', ')) + '.</p>' +
        '<p>Hvad er rigtigt?</p>' +
        '<div class="btn-col"><button class="btn big" data-act="reg-resolve" data-r="keep-meds">Medicinen er rigtig – behold den</button>' +
        '<button class="btn" data-act="reg-resolve" data-r="delete-intakes">Registreringen var en fejl – slet den</button>' +
        '<button class="btn ghost" data-act="sheet-close">Tilbage til formularen</button></div>');
      return;
    }
    const patch = {};
    if (F.headache) patch.headache = F.headache;
    if (F.medsChoice === 'none' || F.medsChoice === 'unknown') patch.meds = F.medsChoice;
    else if (F.medsChoice === 'list') patch.meds = null; // medicinen står som registreringer
    if (F.headache === 'yes') {
      patch.peakPain = F.peakPain; patch.impact = F.impact; patch.duration = F.duration;
    } else if (F.headache === 'no' || F.headache === 'unknown') {
      patch.peakPain = null; patch.impact = null; patch.duration = null;
    }
    const facs = {};
    activeFactorsOn(key).forEach((f) => { if (F.factors[f.id]) facs[f.id] = F.factors[f.id]; });
    const existing = getDay(key);
    patch.factors = Object.assign({}, (existing && existing.factors) || {}, facs);
    patch.details = F.details;
    const nothing = !F.headache && !F.medsChoice && !Object.keys(facs).length && !hasDetails(F.details);
    if (nothing) { toast('Intet er valgt endnu. Vælg mindst ét svar, eller gå tilbage.'); return; }
    await saveDayPatch(key, patch);
    const noMedPicked = F.medsChoice === 'list' && !L.deriveDay(key, idx).intakes.length;
    F = null;
    toast(noMedPicked ? 'Gemt. Medicin er ikke valgt, så medicin står som ikke registreret.' : 'Gemt.');
    location.hash = key === today() ? '#/idag' : '#/dag/' + key;
  }
  function hasDetails(det) {
    return !!(det && (det.nausea || det.lightSound || det.worseActivity || det.aura || det.note || det.otherSymptoms || det.likeKnownMigraine || (det.places || []).length || (det.chars || []).length));
  }
  function episodeSpansOtherDays(ep, key) {
    const cov = L.episodeCoverage(ep, today());
    return cov.confirmed.concat(cov.uncertain).some((k) => k !== key);
  }

  /* ================= KALENDER ================= */
  function viewCalendar() {
    const t = today();
    if (!calMonth) calMonth = t.slice(0, 7) + '-01';
    const first = L.parseKey(calMonth);
    const lastKey = L.dateKey(new Date(first.getFullYear(), first.getMonth() + 1, 0));
    const startPad = (first.getDay() + 6) % 7;
    const keys = L.rangeKeys(calMonth, lastKey);
    const pastKeys = keys.filter((k) => L.compareKeys(k, t) <= 0);
    const st = L.periodStats(pastKeys, idx);
    let h = '<h1>Kalender</h1><div class="month-nav"><button class="btn" data-act="cal-prev" aria-label="Forrige måned">‹</button>' +
      '<h2 class="month-title">' + esc(L.cap(L.MONTHS[first.getMonth()]) + ' ' + first.getFullYear()) + '</h2>' +
      '<button class="btn" data-act="cal-next" aria-label="Næste måned"' + (L.compareKeys(L.addDays(lastKey, 1), t) > 0 ? ' disabled' : '') + '>›</button></div>';
    h += '<div class="cal">' + ['man', 'tir', 'ons', 'tor', 'fre', 'lør', 'søn'].map((w) => '<div class="cal-h" aria-hidden="true">' + w + '</div>').join('');
    for (let i = 0; i < startPad; i++) h += '<div class="cal-c empty" aria-hidden="true"></div>';
    keys.forEach((k) => {
      const future = L.compareKeys(k, t) > 0;
      const dd = L.parseKey(k).getDate();
      if (future) { h += '<div class="cal-c future" aria-hidden="true"><span class="dn">' + dd + '</span></div>'; return; }
      const dv = st.derived.get(k);
      const ev = S.events.some((e) => e.date === k);
      const parts = [];
      const sym = { yes: ['H', 'hovedpine'], no: ['–', 'ingen hovedpine'], unknown: ['?', 'ved ikke'], uncertain: ['?', 'uafklaret forløb'], missing: ['', 'ikke registreret'] }[dv.headache];
      parts.push(sym[1]);
      if (dv.meds === 'yes') parts.push('akutmedicin');
      if (dv.headacheConflict || dv.medsConflict) parts.push('modstridende oplysninger');
      if (ev) parts.push('begivenhed');
      h += '<a class="cal-c h-' + dv.headache + (k === t ? ' today' : '') + '" href="#/dag/' + k + '" aria-label="' + esc(L.fmtDate(k, true) + ': ' + parts.join(', ')) + '">' +
        '<span class="dn">' + dd + '</span><span class="sym">' + esc(sym[0]) + '</span>' +
        '<span class="marks">' + (dv.meds === 'yes' ? '<span class="m">M</span>' : '') + (dv.headacheConflict || dv.medsConflict ? '<span class="x">!</span>' : '') + (ev ? '<span class="e">•</span>' : '') + '</span></a>';
    });
    h += '</div>';
    h += '<ul class="legend"><li><span class="sym-demo h-yes">H</span> Hovedpine</li><li><span class="sym-demo h-no">–</span> Ingen hovedpine</li><li><span class="sym-demo">?</span> Ved ikke eller uafklaret</li><li><span class="sym-demo blank"></span> Ikke registreret</li><li><span class="m">M</span> Akutmedicin</li><li><span class="x">!</span> Modstridende, tryk for at afklare</li><li><span class="e">•</span> Begivenhed</li></ul>';
    h += '<p class="summary">' + esc(L.plural(st.headacheDays, 'hovedpinedag', 'hovedpinedage')) + ' blandt ' + esc(L.plural(st.answeredDays, 'dag', 'dage')) + ' med svar. ' + esc(L.plural(st.missingDays, 'dag mangler', 'dage mangler')) + '.</p>';
    return h;
  }

  /* ================= DAG ================= */
  function viewDay(key) {
    const t = today();
    const d = L.deriveDay(key, idx);
    const day = d.day || {};
    let h = back('#/kalender', 'Kalender') +
      '<div class="day-nav"><a class="btn" href="#/dag/' + L.addDays(key, -1) + '" aria-label="Forrige dag">‹</a><h1>' + esc(L.fmtDate(key, true)) + '</h1>' +
      (L.compareKeys(key, t) < 0 ? '<a class="btn" href="#/dag/' + L.addDays(key, 1) + '" aria-label="Næste dag">›</a>' : '<span class="btn-ph"></span>') + '</div>';

    if (d.headacheConflict) {
      h += '<div class="note"><p><strong>Modstridende oplysninger.</strong> Du har svaret "Nej" til hovedpine, men der er registreret hovedpine: ' + esc(d.confirmedEps.map(epSpanText).join('; ')) + '. Dagen tæller som hovedpinedag, indtil du har afklaret det.</p>' +
        '<div class="btn-col"><button class="btn" data-act="day-resolve" data-r="keep-yes" data-key="' + key + '">Der var hovedpine – ret svaret til "Ja"</button>' +
        '<button class="btn" data-act="day-resolve" data-r="delete-eps" data-key="' + key + '">Forløbet var en fejl – slet det</button></div></div>';
    } else if (d.startedAfterNo) {
      h += '<p class="muted">Hovedpinen startede efter dagens registrering, så dagen tæller nu som hovedpinedag.</p>';
    }
    if (d.medsConflict) {
      h += '<div class="note"><p><strong>Modstridende oplysninger.</strong> Du har svaret "Ingen" akutmedicin, men der er registreret medicin. Dagen tæller som medicindag, indtil du har afklaret det.</p>' +
        '<div class="btn-col"><button class="btn" data-act="day-resolve" data-r="keep-meds" data-key="' + key + '">Medicinen er rigtig – fjern "Ingen"</button>' +
        '<button class="btn" data-act="day-resolve" data-r="delete-intakes" data-key="' + key + '">Registreringen var en fejl – slet den</button></div></div>';
    }

    h += '<section class="card"><h2>Hovedpine</h2><p class="big-status">' + esc(HEADACHE_TXT[d.headache]) + '</p>';
    if (d.headache === 'uncertain') h += '<p class="muted">Et forløb er ikke afsluttet, og dagen er ikke bekræftet. Den tæller ikke med, før du har svaret.</p>';
    if (d.headache === 'yes') {
      const rows = [];
      rows.push(['Højeste smerte', d.peakPain !== null ? d.peakPain + ' af 10' : 'Ikke oplyst']);
      rows.push(['Påvirkning', d.impact ? IMPACT_TXT[d.impact] : 'Ikke oplyst']);
      if (day.duration) rows.push(['Varighed', DURATION_TXT[day.duration]]);
      if (d.continuing) rows.push(['Forløb', 'Fortsættelse fra dagen før']);
      if (d.migraineMark) rows.push(['Din markering', 'Ligner min kendte migræne']);
      h += '<dl class="rows">' + rows.map(([a, b]) => '<dt>' + esc(a) + '</dt><dd>' + esc(b) + '</dd>').join('') + '</dl>';
    }
    const det = day.details || {};
    const ds = [];
    if (det.nausea) ds.push('Kvalme: ' + ({ yes: 'ja', no: 'nej', unknown: 'ved ikke' })[det.nausea]);
    if (det.lightSound) ds.push('Lys/lyd: ' + ({ yes: 'ja', no: 'nej', unknown: 'ved ikke' })[det.lightSound]);
    if (det.worseActivity) ds.push('Værre ved aktivitet: ' + ({ yes: 'ja', no: 'nej', unknown: 'ved ikke' })[det.worseActivity]);
    if (det.aura) ds.push('Aura: ' + Object.fromEntries(AURA_OPTS)[det.aura].toLowerCase());
    if (det.otherSymptoms) ds.push('Andre symptomer: ' + det.otherSymptoms);
    if ((det.places || []).length) ds.push('Sted: ' + det.places.join(', ').toLowerCase());
    if ((det.chars || []).length) ds.push('Karakter: ' + det.chars.join(', ').toLowerCase());
    if (det.note) ds.push('Note: ' + det.note);
    if (ds.length) h += '<ul class="plain small">' + ds.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>';
    h += '<a class="btn" href="#/registrer/' + key + '">' + (d.day ? 'Ret dagens registrering' : 'Registrér dagen') + '</a></section>';

    const eps = d.confirmedEps.concat(d.uncertainEps);
    h += '<section class="card"><h2>Forløb</h2>';
    if (eps.length) h += '<ul class="plain">' + eps.map((ep) => '<li>' + esc(epSpanText(ep)) + ' <a href="#/forloeb/' + ep.id + '">Ret</a></li>').join('') + '</ul>';
    else h += '<p class="muted">Ingen registrerede forløb.</p>';
    h += '<button class="btn" data-act="ep-add" data-key="' + key + '">Tilføj forløb</button></section>';

    h += '<section class="card"><h2>Akutmedicin</h2><p>' + esc(MEDS_TXT[d.meds]) + '</p>';
    if (d.intakes.length) h += '<ul class="plain">' + d.intakes.map((it) => '<li>' + esc(timeOf(it.time)) + (it.timeApprox ? ' (omtrent)' : '') + ' · ' + esc(medLabel(it)) + (it.amount ? ' · ' + esc(it.amount) : '') + ' <button class="linkbtn" data-act="intake-edit" data-id="' + it.id + '">Ret</button></li>').join('') + '</ul>';
    h += '<button class="btn" data-act="med-sheet" data-date="' + key + '">Tilføj medicin</button></section>';

    const facs = activeFactorsOn(key);
    if (facs.length || Object.keys(d.factors).length) {
      h += '<section class="card"><h2>Det følger jeg</h2><dl class="rows">';
      S.factors.forEach((f) => {
        const tpl = factorTpl(f); if (!tpl) return;
        const active = facs.includes(f);
        const v = d.factors[f.id];
        if (!active && v === undefined) return;
        const lab = v === undefined ? 'Ikke besvaret' : v === 'unknown' ? 'Ved ikke' : (Object.fromEntries(tpl.options)[v] || v);
        h += '<dt>' + esc(f.name) + '</dt><dd>' + esc(lab) + '</dd>';
      });
      h += '</dl></section>';
    }

    const evs = S.events.filter((e) => e.date === key);
    h += '<section class="card"><h2>Begivenheder</h2>' + (evs.length ? '<ul class="plain">' + evs.map((e) => '<li>' + esc(EVENT_KIND[e.kind] || 'Begivenhed') + ': ' + esc(e.title) + (e.note ? ' – ' + esc(e.note) : '') + ' <a href="' + (e.kind === 'experiment' ? '#/moenstre/test' : '#/mere/begivenheder/' + e.id) + '">' + (e.kind === 'experiment' ? 'Se' : 'Ret') + '</a></li>').join('') + '</ul>' : '<p class="muted">Ingen.</p>') +
      '<a class="btn" href="#/mere/begivenheder/ny/' + key + '">Tilføj begivenhed</a></section>';
    return h;
  }
  async function resolveDay(key, r) {
    const d = L.deriveDay(key, idx);
    if (r === 'keep-yes') { await saveDayPatch(key, { headache: 'yes' }); toast('Rettet til "Ja".'); }
    if (r === 'delete-eps') {
      for (const ep of d.confirmedEps) await remove('episodes', ep.id);
      toast('Forløbet er slettet.');
    }
    if (r === 'keep-meds') { await saveDayPatch(key, { meds: null }); toast('"Ingen" er fjernet. Medicinen står.'); }
    if (r === 'delete-intakes') {
      for (const it of d.intakes) await remove('intakes', it.id);
      toast('Medicinregistreringen er slettet.');
    }
  }

  /* ---------- Forløbsredigering ---------- */
  function viewEpisode(id) {
    const ep = S.episodes.find((e) => e.id === id);
    if (!ep) return back('#/kalender') + '<h1>Forløbet findes ikke</h1>';
    const sd = new Date(ep.start);
    const ed = ep.end ? new Date(ep.end) : null;
    const st = ep.status;
    return back('#/dag/' + keyOf(ep.start), 'Dagen') + '<h1>Ret forløb</h1>' +
      '<form id="ep-form" class="stack" data-id="' + ep.id + '">' +
      '<fieldset class="field"><legend>Start</legend><label>Dato <input type="date" name="sdate" required value="' + L.dateKey(sd) + '" max="' + today() + '"></label>' +
      '<label>Klokken <input type="time" name="stime" required value="' + L.pad(sd.getHours()) + ':' + L.pad(sd.getMinutes()) + '"></label>' +
      '<label class="check"><input type="checkbox" name="sapprox"' + (ep.startApprox ? ' checked' : '') + '> Omtrentligt</label></fieldset>' +
      '<fieldset class="field"><legend>Status</legend>' +
      ['ongoing', 'ended', 'endUnknown'].map((v) => '<label class="check"><input type="radio" name="status" value="' + v + '"' + (st === v ? ' checked' : '') + '> ' + ({ ongoing: 'Fortsætter', ended: 'Sluttet', endUnknown: 'Usikker på sluttid' })[v] + '</label>').join('') +
      '</fieldset>' +
      '<fieldset class="field"><legend>Slut (kun hvis sluttet)</legend><label>Dato <input type="date" name="edate" value="' + (ed ? L.dateKey(ed) : '') + '" max="' + today() + '"></label>' +
      '<label>Klokken <input type="time" name="etime" value="' + (ed ? L.pad(ed.getHours()) + ':' + L.pad(ed.getMinutes()) : '') + '"></label>' +
      '<label class="check"><input type="checkbox" name="eapprox"' + (ep.endApprox ? ' checked' : '') + '> Omtrentligt</label></fieldset>' +
      '<label class="field">Note <textarea name="note" rows="2" maxlength="500">' + esc(ep.note || '') + '</textarea></label>' +
      '<p class="error" id="ep-err" role="alert"></p>' +
      '<button class="btn big primary" type="submit">Gem</button>' +
      '<button class="btn danger" type="button" data-act="ep-delete" data-id="' + ep.id + '">Slet forløbet</button></form>';
  }
  async function submitEpisode(form) {
    const id = form.dataset.id;
    const ep = S.episodes.find((e) => e.id === id);
    const fd = new FormData(form);
    const err = (m) => { form.querySelector('#ep-err').textContent = m; };
    const start = localIso(fd.get('sdate'), fd.get('stime'));
    if (!L.isValidKey(fd.get('sdate')) || !fd.get('stime')) return err('Angiv startdato og klokkeslæt.');
    if (new Date(start) > new Date(Date.now() + 5 * 60000)) return err('Starten ligger i fremtiden.');
    const status = fd.get('status');
    const rec = Object.assign({}, ep, { start, startApprox: !!fd.get('sapprox'), status, note: String(fd.get('note') || '').slice(0, 500) });
    if (status === 'ended') {
      if (!L.isValidKey(fd.get('edate')) || !fd.get('etime')) return err('Angiv slutdato og klokkeslæt, eller vælg en anden status.');
      const end = localIso(fd.get('edate'), fd.get('etime'));
      if (new Date(end) < new Date(start)) return err('Slut ligger før start.');
      if (new Date(end) > new Date(Date.now() + 5 * 60000)) return err('Slut ligger i fremtiden.');
      rec.end = end; rec.endApprox = !!fd.get('eapprox');
    } else { rec.end = null; rec.endApprox = false; }
    if (!rec.confirmedUntil || new Date(rec.confirmedUntil) < new Date(start)) rec.confirmedUntil = start;
    await save('episodes', stamp(rec));
    toast('Forløbet er gemt.');
    location.hash = '#/dag/' + keyOf(start);
  }

  /* ---------- Ret medicinregistrering ---------- */
  function intakeSheet(id) {
    const it = S.intakes.find((x) => x.id === id);
    if (!it) return;
    const d = new Date(it.time);
    const meds = S.meds;
    openSheet('<h2 id="sheet-title">Ret medicin</h2><form id="intake-form" class="stack" data-id="' + id + '">' +
      '<label>Præparat <select name="medId">' + meds.map((m) => '<option value="' + m.id + '"' + (m.id === it.medId ? ' selected' : '') + '>' + esc(m.name) + (m.archived ? ' (skjult)' : '') + '</option>').join('') +
      (it.medId ? '' : '<option value="" selected>' + esc(it.name || 'Ukendt') + '</option>') + '</select></label>' +
      '<label>Dato <input type="date" name="date" value="' + L.dateKey(d) + '" max="' + today() + '"></label>' +
      '<label>Klokken <input type="time" name="time" value="' + L.pad(d.getHours()) + ':' + L.pad(d.getMinutes()) + '"></label>' +
      '<label class="check"><input type="checkbox" name="approx"' + (it.timeApprox ? ' checked' : '') + '> Omtrentligt tidspunkt</label>' +
      '<label>Mængde (valgfrit) <input type="text" name="amount" value="' + esc(it.amount || '') + '" maxlength="60" placeholder="fx 2 tabletter"></label>' +
      '<p class="error" id="it-err" role="alert"></p>' +
      '<button class="btn primary" type="submit">Gem</button>' +
      '<button class="btn danger" type="button" data-act="intake-delete" data-id="' + id + '">Slet registreringen</button>' +
      '<button class="btn ghost" type="button" data-act="sheet-close">Annullér</button></form>');
  }
  async function submitIntake(form) {
    const it = S.intakes.find((x) => x.id === form.dataset.id);
    const fd = new FormData(form);
    const iso = localIso(fd.get('date'), fd.get('time'));
    if (new Date(iso) > new Date(Date.now() + 5 * 60000)) { form.querySelector('#it-err').textContent = 'Tidspunktet ligger i fremtiden.'; return; }
    const medId = fd.get('medId') || null;
    const m = medId ? S.meds.find((x) => x.id === medId) : null;
    const rec = Object.assign({}, it, { medId, name: m ? m.name : it.name, time: iso, timeApprox: !!fd.get('approx'), amount: String(fd.get('amount') || '').slice(0, 60) });
    await save('intakes', stamp(rec));
    closeSheet(); toast('Medicinen er gemt.'); render();
  }

  /* ================= OVERBLIK ================= */
  function periodKeys(p) {
    const t = today();
    if (p.kind === 'month') {
      const m = p.month || t.slice(0, 7) + '-01';
      const f = L.parseKey(m);
      let last = L.dateKey(new Date(f.getFullYear(), f.getMonth() + 1, 0));
      if (L.compareKeys(last, t) > 0) last = t;
      return { keys: L.rangeKeys(m, last), label: L.cap(L.MONTHS[f.getMonth()]) + ' ' + f.getFullYear() + (last === t && m.slice(0, 7) === t.slice(0, 7) ? ' (indtil i dag)' : '') };
    }
    const n = p.kind === '84' ? 84 : 28;
    const keys = L.rangeKeys(L.addDays(t, -(n - 1)), t);
    return { keys, label: n === 28 ? 'Seneste 4 uger' : 'Seneste 12 uger' };
  }
  function periodPicker(p, act) {
    const opts = [['28', '4 uger'], ['84', '12 uger'], ['month', 'Måned']];
    let s = '<div class="choices cols-3" role="group" aria-label="Periode">' + opts.map(([v, l]) => '<button type="button" class="choice' + (p.kind === v ? ' on' : '') + '" aria-pressed="' + (p.kind === v) + '" data-act="' + act + '" data-value="' + v + '"><span class="mark" aria-hidden="true">' + (p.kind === v ? '✓' : '') + '</span>' + l + '</button>').join('') + '</div>';
    if (p.kind === 'month') {
      const m = p.month || today().slice(0, 7) + '-01';
      const f = L.parseKey(m);
      s += '<div class="month-nav"><button class="btn" data-act="' + act + '-prev" aria-label="Forrige måned">‹</button><span>' + esc(L.cap(L.MONTHS[f.getMonth()]) + ' ' + f.getFullYear()) + '</span><button class="btn" data-act="' + act + '-next" aria-label="Næste måned"' + (m.slice(0, 7) >= today().slice(0, 7) ? ' disabled' : '') + '>›</button></div>';
    }
    return s;
  }
  function viewOverview() {
    const pk = periodKeys(ovPeriod);
    const st = L.periodStats(pk.keys, idx);
    let h = periodPicker(ovPeriod, 'ov-period') + '<p class="muted">' + esc(pk.label) + ': ' + esc(L.fmtDateShort(pk.keys[0])) + '–' + esc(L.fmtDateShort(pk.keys[pk.keys.length - 1])) + ' (' + pk.keys.length + ' dage).</p>';

    const extra = [];
    if (st.unknownDays) extra.push(L.plural(st.unknownDays, 'dag', 'dage') + ' med "ved ikke"');
    if (st.uncertainDays) extra.push(L.plural(st.uncertainDays, 'dag', 'dage') + ' med uafklaret forløb');
    h += '<section class="card"><h2>Hovedpinedage</h2><p class="lead">' + esc(L.plural(st.headacheDays, 'hovedpinedag', 'hovedpinedage')) + ' blandt ' + esc(L.plural(st.answeredDays, 'registreret dag', 'registrerede dage')) + '. ' + esc(L.plural(st.missingDays, 'dag mangler', 'dage mangler')) + '.</p>' +
      (extra.length ? '<p class="muted">Desuden ' + esc(extra.join(' og ')) + '. De tæller ikke med som hverken hovedpine eller hovedpinefri.</p>' : '') +
      (st.conflicts ? '<p class="muted">' + esc(L.plural(st.conflicts, 'dag har', 'dage har')) + ' modstridende oplysninger. <a href="#/kalender">Se kalenderen</a> (mærket "!").</p>' : '') +
      (st.migraineDays ? '<p>Du har selv markeret ' + esc(L.plural(st.migraineDays, 'dag', 'dage')) + ' som "ligner min kendte migræne".</p>' : '') +
      '</section>';

    if (st.headacheDays) {
      h += '<section class="card"><h2>Påvirkning</h2><dl class="rows">' +
        '<dt>Måtte stoppe eller ligge ned</dt><dd>' + esc(L.plural(st.stoppedDays, 'dag', 'dage')) + '</dd>' +
        '<dt>Måtte begrænse aktiviteter</dt><dd>' + esc(L.plural(st.limitedDays, 'dag', 'dage')) + '</dd>' +
        '<dt>Kunne det sædvanlige</dt><dd>' + esc(L.plural(st.headacheDays - st.stoppedDays - st.limitedDays - st.impactMissing, 'dag', 'dage')) + '</dd>' +
        (st.impactMissing ? '<dt>Ikke oplyst</dt><dd>' + esc(L.plural(st.impactMissing, 'dag', 'dage')) + '</dd>' : '') + '</dl></section>';
      h += '<section class="card"><h2>Smerte og varighed</h2>' +
        (st.painCount ? '<p>Dagens højeste smerte var typisk (median) ' + esc(fmtNum(st.painMedian)) + ' af 10, højst ' + esc(st.painMax) + '. Opgivet på ' + esc(L.plural(st.painCount, 'dag', 'dage')) + ' af ' + esc(st.headacheDays) + '.</p>' : '<p class="muted">Ingen smerteangivelser i perioden.</p>') +
        '<dl class="rows">' + [['<4h', 'Under 4 timer'], ['4-24h', '4–24 timer'], ['>24h', 'Over et døgn'], ['ongoing', 'Fortsatte'], ['unknown', 'Ved ikke'], ['missing', 'Ikke oplyst']].filter(([k]) => st.durations[k]).map(([k, l]) => '<dt>' + l + '</dt><dd>' + esc(L.plural(st.durations[k], 'dag', 'dage')) + '</dd>').join('') + '</dl></section>';
    }

    const m = st.meds;
    h += '<section class="card"><h2>Akutmedicin</h2><p class="lead">' + esc(L.plural(m.medDays, 'dag', 'dage')) + ' med akutmedicin blandt ' + esc(L.plural(m.answeredDays, 'dag', 'dage')) + ' med svar om medicin. ' + esc(L.plural(m.missingDays, 'dag', 'dage')) + ' uden svar.</p>';
    if (m.byName.length) h += '<h3>Pr. præparat</h3><dl class="rows">' + m.byName.map((x) => '<dt>' + esc(x.name) + '</dt><dd>' + esc(L.plural(x.days, 'dag', 'dage')) + (x.intakes !== x.days ? ' (' + x.intakes + ' registreringer)' : '') + '</dd>').join('') + '</dl>';
    const gs = m.groups.filter((g) => g.days);
    if (gs.length) h += '<h3>Pr. lægemiddelklasse</h3><dl class="rows">' + gs.map((g) => '<dt>' + esc(g.label) + '</dt><dd>' + esc(L.plural(g.days, 'dag', 'dage')) + '</dd>').join('') + '</dl>';
    if (m.unclassifiedDays) h += '<p class="muted">' + esc(L.plural(m.unclassifiedDays, 'dag', 'dage')) + ' med præparater uden angivet klasse. Klassen kan angives under Mere → Min medicinliste.</p>';
    h += '<details><summary>Om antallet af medicindage</summary>' + mohInfo() + '</details></section>';

    if (pk.keys.length > 7) {
      const rows = L.weeklyRows(pk.keys, idx);
      h += '<section class="card"><h2>Uge for uge</h2><table class="tbl"><thead><tr><th scope="col">Uge</th><th scope="col">Hoved&shy;pine</th><th scope="col">Svar</th><th scope="col">Mangler</th><th scope="col">Medicin</th></tr></thead><tbody>' +
        rows.map((r) => '<tr><th scope="row">' + r.week + (r.days < 7 ? '*' : '') + '</th><td>' + r.headacheDays + '</td><td>' + r.answeredDays + '</td><td>' + r.missingDays + '</td><td>' + r.medDays + '</td></tr>').join('') +
        '</tbody></table>' + (rows.some((r) => r.days < 7) ? '<p class="muted small">* Ugen er kun delvist med i perioden.</p>' : '') + '<p class="muted small">Tallene er antal dage. "Svar" er dage med ja eller nej til hovedpine. "Mangler" omfatter dage uden svar, "ved ikke" og uafklarede forløb.</p></section>';
    }

    h += '<a class="btn big" href="#/laege">Oversigt til lægen</a>';
    return h;
  }
  function fmtNum(x) { return x === null ? '–' : (Math.round(x * 10) / 10).toString().replace('.', ','); }
  function mohInfo() {
    return '<p>Lægen bruger antallet af <strong>dage</strong> med akutmedicin, ikke antallet af tabletter. Flere doser eller flere præparater samme dag tæller som én medicindag.</p>' +
      '<p>Den internationale klassifikation (ICHD-3) beskriver medicinoverforbrugshovedpine, når der er hovedpine mindst 15 dage om måneden, og akutmedicin er brugt regelmæssigt i mere end 3 måneder:</p>' +
      '<ul><li>mindst 10 dage om måneden med triptaner, ergotamin, opioider eller kombinationspræparater</li><li>mindst 15 dage om måneden med almindelige smertestillende (paracetamol og NSAID tælles samlet)</li><li>mindst 10 dage samlet ved blandet brug af flere klasser.</li></ul>' +
      '<p>Grænserne bygger på ekspertvurdering og er <strong>ikke sikre forbrugsgrænser</strong>. Én måneds tælling er ikke nok til en diagnose; lægen ser på hovedpinens hyppighed og mønsteret over længere tid.</p>' +
      '<p><strong>Drøft dit forbrug med lægen. Stop eller ændr ikke din behandling på egen hånd.</strong></p>';
  }

  function patternsNav(sub) {
    const items = [['', 'Faktorer'], ['test', 'Test en ændring'], ['tal', 'Hovedpine og medicin']];
    return '<nav class="subnav" aria-label="Mønstre">' + items.map(([k, l]) => '<a href="#/moenstre' + (k ? '/' + k : '') + '" class="choice' + ((sub || '') === k ? ' on' : '') + '"' + ((sub || '') === k ? ' aria-current="page"' : '') + '>' + l + '</a>').join('') + '</nav>';
  }
  function viewPatterns(sub, arg) {
    if (sub === 'faktor') return viewFactorDetail(arg);
    const h = '<h1>Mønstre</h1>' + patternsNav(sub);
    if (sub === 'test') return h + viewTests();
    if (sub === 'tal') return h + viewOverview();
    return h + viewTriggers();
  }
  function analysisKeys() {
    const firsts = S.factors.map(L.factorFirstDay).filter(Boolean).sort();
    if (!firsts.length) return [];
    return L.rangeKeys(firsts[0], today());
  }
  function runAnalysis() {
    const keys = analysisKeys();
    const fw = S.factors.map((f) => ({ factor: f, tpl: factorTpl(f) })).filter((x) => x.tpl);
    return { keys, res: L.patternAnalysis(fw, keys, idx) };
  }
  const pct = (x) => x === null ? '–' : Math.round(x * 100) + '\u00a0%';
  const CLS_TXT = { clear: 'Tydelig forskel i dine data', possible: 'Mulig forskel – værd at teste', none: 'Ingen tydelig forskel', few: 'For få data endnu' };
  function patternRow(r, withLinks) {
    return '<li class="pat"><p class="pat-h"><strong>' + esc(r.aLabel) + '</strong>' + (r.cls === 'clear' || r.cls === 'possible' ? ' <span class="badge b-' + r.cls + '">' + esc(CLS_TXT[r.cls]) + '</span>' : '') + '</p>' +
      '<p>Ny hovedpine på <strong>' + r.kA + ' af ' + r.nA + '</strong> dage (' + pct(r.rateA) + ').<br><span class="muted">' + esc(r.bLabel) + ': ' + r.kB + ' af ' + r.nB + ' dage (' + pct(r.rateB) + ').</span></p>' +
      (withLinks ? '<p class="small links"><a href="#/moenstre/faktor/' + esc(r.factorId) + '">Se tidslinje</a><button type="button" class="linkbtn" data-act="exp-prefill" data-id="' + esc(r.factorId) + '" data-dir="' + (r.direction === 'worse' ? (LOWISH.includes(r.contrast) ? 'up' : 'down') : (LOWISH.includes(r.contrast) ? 'down' : 'up')) + '">Test en ændring</button></p>' : '') +
      '</li>';
  }
  function viewTriggers() {
    if (!S.factors.length) return '<p>Du følger ingen faktorer endnu. <a href="#/mere/faktorer">Vælg faktorer</a></p>';
    const { keys, res } = runAnalysis();
    const rows = res.rows;
    const worse = rows.filter((r) => (r.cls === 'clear' || r.cls === 'possible') && r.direction === 'worse').sort((a, b) => a.q - b.q);
    const better = rows.filter((r) => (r.cls === 'clear' || r.cls === 'possible') && r.direction === 'better').sort((a, b) => a.q - b.q);
    const none = rows.filter((r) => r.cls === 'none');
    const few = rows.filter((r) => r.cls === 'few');
    let h = '<p>' + esc('Bygger på alle dine data: ' + keys.length + ' dage fra ' + L.fmtDate(keys[0]) + '.') + ' Tallene viser, hvor ofte der kom <strong>ny</strong> hovedpine dagen efter (søvn og hedeture: samme dag). Det er sammenhænge i dine data, ikke beviser for årsager.</p>' +
      '<details><summary>Sådan skal tallene læses</summary><ul class="small">' +
      '<li>Det er sammenhænge i dine egne data – ikke beviser for årsager. Ting, der følges ad, kan ikke skilles ad her.</li>' +
      '<li>Kun dage efter en hovedpinefri dag tæller med, så en ny hovedpine kan skelnes fra en, der fortsætter.</li>' +
      '<li>"Tydelig forskel" holder også efter korrektion for, at mange faktorer testes på én gang. "Mulig forskel" kan sagtens være tilfældig.</li>' +
      '<li>Der kræves mindst ' + L.PATTERN.MIN_GROUP + ' sammenlignelige dage i hver gruppe og ' + L.PATTERN.MIN_EVENTS + ' nye hovedpiner. Det tager ofte flere måneder.</li>' +
      '<li>Den bedste prøve er at skrue på én ting i 3–4 uger under "Test en ændring".</li></ul></details>';
    if (!res.tests) h += '<div class="note"><p>Der er endnu ikke nok data til at sammenligne. Det er helt normalt i starten – bliv ved med at registrere faktorerne, også på de gode dage. Indtil da kan du se tidslinjen for hver faktor herunder.</p></div>';
    h += '<section class="card"><h2>Mulige dårlige for dig</h2>' + (worse.length ? '<ul class="plain pats">' + worse.map((r) => patternRow(r, true)).join('') + '</ul>' : '<p class="muted">Ingen endnu.</p>') + '</section>';
    h += '<section class="card"><h2>Mulige gode for dig</h2>' + (better.length ? '<ul class="plain pats">' + better.map((r) => patternRow(r, true)).join('') + '</ul>' : '<p class="muted">Ingen endnu.</p>') + '</section>';
    if (none.length) h += '<details class="card"><summary>Ingen tydelig forskel (' + none.length + ')</summary><p class="small muted">"Ingen tydelig forskel i dine registreringer" er et helt legitimt resultat.</p><ul class="plain pats">' + none.map((r) => patternRow(r, false)).join('') + '</ul></details>';
    if (few.length) h += '<details class="card"><summary>For få data endnu (' + few.length + ')</summary><ul class="plain pats">' + few.map((r) => patternRow(r, false)).join('') + '</ul></details>';
    h += '<h2>Alle faktorer</h2><ul class="menu">' + S.factors.slice().sort((a, b) => (a.order || 0) - (b.order || 0)).map((f) => '<li><a href="#/moenstre/faktor/' + esc(f.id) + '"><span>' + esc(f.name) + (L.factorActiveOn(f, today()) ? '' : ' (slået fra)') + '</span><span class="muted small">Tidslinje og tal</span></a></li>').join('') + '</ul>';
    return h;
  }
  function viewFactorDetail(id) {
    const f = S.factors.find((x) => x.id === id);
    if (!f) return back('#/moenstre', 'Mønstre') + '<h1>Faktoren findes ikke</h1>';
    const tpl = factorTpl(f);
    const { res } = runAnalysis();
    const rows = res.rows.filter((r) => r.factorId === id);
    const optTxt = Object.fromEntries(tpl.options);
    let h = back('#/moenstre', 'Mønstre') + '<h1>' + esc(f.name) + '</h1><p class="muted small">' + esc(tpl.hint) + ' Fulgt fra ' + esc(L.fmtDate(L.factorFirstDay(f))) + '.</p>';
    const keys = L.rangeKeys(L.addDays(today(), -27), today()).filter((k) => L.factorActiveOn(f, k));
    if (keys.length) {
      const startPad = (L.parseKey(keys[0]).getDay() + 6) % 7;
      h += '<h2>Seneste 4 uger</h2><div class="tl" aria-label="Tidslinje">' + ['man', 'tir', 'ons', 'tor', 'fre', 'lør', 'søn'].map((w) => '<div class="cal-h" aria-hidden="true">' + w + '</div>').join('');
      for (let i = 0; i < startPad; i++) h += '<div class="tl-c empty" aria-hidden="true"></div>';
      keys.forEach((k) => {
        const dv = L.deriveDay(k, idx);
        const v = dv.day && dv.day.factors ? dv.day.factors[f.id] : undefined;
        const hs = { yes: 'H', no: '–', unknown: '?', uncertain: '?', missing: '' }[dv.headache];
        const lab = L.fmtDate(k) + ': ' + HEADACHE_TXT[dv.headache].toLowerCase() + '; ' + f.name.toLowerCase() + ': ' + (v === undefined ? 'ikke besvaret' : v === 'unknown' ? 'ved ikke' : (optTxt[v] || v).toLowerCase());
        h += '<div class="tl-c h-' + dv.headache + '" role="img" aria-label="' + esc(lab) + '"><span class="dn">' + L.parseKey(k).getDate() + '</span><span class="sym">' + hs + '</span><span class="fv">' + esc(v === undefined ? '' : v === 'unknown' ? '?' : (tpl.short[v] || v)) + '</span></div>';
      });
      h += '</div><p class="muted small">Øverst: H = hovedpine, – = ingen. Nederst: ' + esc(tpl.options.map(([v, l]) => tpl.short[v] + ' = ' + l.toLowerCase()).join(', ')) + ', ? = ved ikke.' + (tpl.lag ? ' Husk: faktoren sammenlignes med dagen efter.' : '') + '</p>';
    }
    h += '<h2>Sammenligning over hele perioden</h2><ul class="plain pats">' + rows.map((r) => {
      const ex = r.excluded;
      return patternRow(r, false).replace('</li>', '<p class="small muted">' + esc(CLS_TXT[r.cls]) + '. Ikke med: ' + (ex.previousNotFree + ex.outcomeMissing) + ' dage efter hovedpine eller uden svar, ' + (ex.factorMissing + ex.factorUnknown) + ' uden svar om faktoren.</p></li>');
    }).join('') + '</ul>';
    h += '<button type="button" class="btn" data-act="exp-prefill" data-id="' + esc(f.id) + '" data-dir="down">Test en ændring med ' + esc(f.name.toLowerCase()) + '</button>';
    return h;
  }
  function experiments() { return S.events.filter((e) => e.kind === 'experiment').sort((a, b) => a.date < b.date ? 1 : -1); }
  function activeExperiment() {
    return experiments().find((e) => !L.experimentAnalysis(e, today(), idx, null).finished) || null;
  }
  function distTxt(tpl, dist) {
    if (!tpl) return '';
    const parts = tpl.options.filter(([v]) => dist[v]).map(([v, l]) => l + ' ' + dist[v]);
    if (dist.unknown) parts.push('ved ikke ' + dist.unknown);
    return parts.length ? parts.join(' · ') : 'ingen svar';
  }
  function expResultHtml(e) {
    const f = e.factorId ? S.factors.find((x) => x.id === e.factorId) : null;
    const tpl = f ? factorTpl(f) : null;
    const a = L.experimentAnalysis(e, today(), idx, f);
    const B = a.before, D = a.during;
    let h = '<table class="tbl wide-first"><thead><tr><th></th><th scope="col">Før (' + B.days + ' d)</th><th scope="col">Under (' + D.days + ' d)</th></tr></thead><tbody>' +
      '<tr><th scope="row">Hovedpinedage</th><td>' + B.headacheDays + ' af ' + B.answeredDays + '</td><td>' + D.headacheDays + ' af ' + D.answeredDays + '</td></tr>' +
      '<tr><th scope="row">Dage uden svar</th><td>' + B.missingDays + '</td><td>' + D.missingDays + '</td></tr>' +
      '<tr><th scope="row">Medicindage</th><td>' + B.medDays + '</td><td>' + D.medDays + '</td></tr></tbody></table>';
    if (tpl) h += '<p class="small"><strong>' + esc(f.name) + '</strong> før: ' + esc(distTxt(tpl, B.factorDist)) + '.<br>Under: ' + esc(distTxt(tpl, D.factorDist)) + '.</p>';
    if (!a.finished) {
      h += '<p class="small muted">Vent med at konkludere, til testen er slut.</p>';
    } else if (B.answeredDays < 14 || D.answeredDays < 14) {
      h += '<p>For få dage med svar til at sige noget om forskellen.</p>';
    } else {
      const rb = B.headacheDays / B.answeredDays, rd = D.headacheDays / D.answeredDays;
      h += '<p><strong>' + (rd < rb ? 'Færre' : rd > rb ? 'Flere' : 'Lige så mange') + ' hovedpinedage under testen</strong> (' + pct(rd) + ' mod ' + pct(rb) + ' af dagene med svar).</p>' +
        '<p class="small">' + (a.p !== null && a.p < 0.05 ? 'Forskellen er så stor, at den næppe kun er tilfældig. Den kan stadig skyldes naturlige udsving eller andre ændringer i perioden.' : 'Forskellen kan sagtens være tilfældig.') + ' Den bliver mere troværdig, hvis billedet vender, når du skruer tilbage igen.</p>';
    }
    return h;
  }
  function viewTests() {
    const act = activeExperiment();
    let h = '<p>Den bedste måde at finde ud af, hvad der virker for dig: skru op eller ned for <strong>én</strong> ting i 3–4 uger, og registrér som sædvanligt. Appen sammenligner med lige så mange dage før.</p>' +
      '<details><summary>Godt at vide</summary><ul class="small"><li>Én ændring ad gangen – ellers kan man ikke se, hvad der gjorde forskellen.</li><li>Hovedpine svinger af sig selv. Starter man en test i en dårlig periode, ser næsten alt ud til at hjælpe.</li><li>Gentag gerne: skru tilbage bagefter, og se om billedet vender.</li><li>Lav ikke om på din medicin som en test. Det skal aftales med lægen.</li><li>Prøv aldrig bevidst at fremprovokere hovedpine.</li></ul></details>';
    if (act) {
      const a = L.experimentAnalysis(act, today(), idx, null);
      h += '<section class="card"><h2>I gang: ' + esc(act.title) + '</h2><p>Dag ' + a.daysDone + ' af ' + a.length + ' (startede ' + esc(L.fmtDate(act.date)) + ').</p>' + expResultHtml(act) +
        '<button type="button" class="btn" data-act="exp-end" data-id="' + act.id + '">Afslut testen nu</button><button type="button" class="btn danger" data-act="exp-delete" data-id="' + act.id + '">Slet testen</button></section>';
    } else {
      const pf = expPrefill || {};
      const facs = activeFactorsOn(today());
      h += '<section class="card"><h2>Start en test</h2><form id="exp-form" class="stack">' +
        '<label class="field">Hvad vil du ændre? <select name="factorId"><option value="">Andet (skriv selv herunder)</option>' + facs.map((f) => '<option value="' + esc(f.id) + '"' + (pf.factorId === f.id ? ' selected' : '') + '>' + esc(f.name) + '</option>').join('') + '</select></label>' +
        '<fieldset class="field"><legend>Retning</legend><label class="check"><input type="radio" name="dir" value="down"' + (pf.dir !== 'up' ? ' checked' : '') + '> Skru ned (mindre)</label><label class="check"><input type="radio" name="dir" value="up"' + (pf.dir === 'up' ? ' checked' : '') + '> Skru op (mere)</label></fieldset>' +
        '<label class="field">Kort beskrivelse (valgfrit) <input type="text" name="title" maxlength="60" placeholder="fx Mobilen væk efter kl. 20"></label>' +
        '<fieldset class="field"><legend>Varighed</legend><label class="check"><input type="radio" name="len" value="21"> 3 uger</label><label class="check"><input type="radio" name="len" value="28" checked> 4 uger</label></fieldset>' +
        '<p class="muted small">Testen starter i dag.</p><p class="error" id="exp-err" role="alert"></p><button class="btn big primary" type="submit">Start testen i dag</button></form></section>';
    }
    const done = experiments().filter((e) => e !== act);
    if (done.length) {
      h += '<h2>Afsluttede test</h2>' + done.map((e) => '<section class="card"><h3>' + esc(e.title) + '</h3><p class="muted small">' + esc(L.fmtDateShort(e.date)) + ', ' + (e.length || 28) + ' dage.</p>' + expResultHtml(e) +
        (act ? '' : '<button type="button" class="btn" data-act="exp-reverse" data-id="' + e.id + '">Test det modsatte nu</button>') + '<button type="button" class="btn ghost" data-act="exp-delete" data-id="' + e.id + '">Slet</button></section>').join('');
    }
    return h;
  }
  async function startExperiment(factorId, dir, title, len) {
    if (activeExperiment()) { toast('Der kører allerede en test. Afslut den først.'); return false; }
    const f = factorId ? S.factors.find((x) => x.id === factorId) : null;
    const tpl = f ? factorTpl(f) : null;
    const noun = tpl ? (tpl.noun || tpl.yesPhrase || f.name.toLowerCase()) : '';
    const t = title || (f ? (dir === 'up' ? 'Mere ' : 'Mindre ') + noun : '');
    if (!t) return false;
    await save('events', stamp({ id: uid(), kind: 'experiment', date: today(), length: len || 28, factorId: f ? f.id : null, direction: dir, title: t.charAt(0).toUpperCase() + t.slice(1), note: '' }));
    expPrefill = null;
    toast('Testen er startet. Registrér som sædvanligt – også ' + (f ? f.name.toLowerCase() : 'faktorerne') + '.');
    return true;
  }
  async function submitExperiment(form) {
    const fd = new FormData(form);
    const factorId = fd.get('factorId') || null;
    const title = String(fd.get('title') || '').trim();
    if (!factorId && !title) { form.querySelector('#exp-err').textContent = 'Vælg en faktor, eller skriv hvad du vil ændre.'; return; }
    if (await startExperiment(factorId, fd.get('dir') === 'up' ? 'up' : 'down', title, Number(fd.get('len')) === 21 ? 21 : 28)) render();
  }

  function factorsSection(key, isToday) {
    const facs = activeFactorsOn(key);
    if (!facs.length) return '<section class="q"><h2>Dagens faktorer</h2><p class="muted">Ingen faktorer er slået til. <a href="#/mere/faktorer">Vælg faktorer</a></p></section>';
    let h = '<section class="q factors"><h2>Dagens faktorer</h2><p class="muted small">' + (isToday ? 'I dag' : 'Denne dag') + ' i forhold til en almindelig dag for dig. Spring over, hvis du ikke ved det.</p>';
    facs.forEach((f) => {
      const tpl = factorTpl(f);
      h += '<div class="frow"><div class="flabel">' + esc(f.name) + (tpl.lag === 0 ? ' <span class="muted small">(natten/døgnet op til)</span>' : '') + '</div>' +
        choice('factor:' + f.id, tpl.options.concat([['unknown', '?', 'Ved ikke']]), F.factors[f.id] || null, { label: f.name, cls: 'fchoices' }) + '</div>';
    });
    const rest = facs.filter((f) => !F.factors[f.id] && factorTpl(f).normal);
    if (rest.length) h += '<button type="button" class="btn" data-act="factors-rest">Resten var som normalt (' + rest.length + ')</button>';
    h += '<p class="muted small"><a href="#/mere/faktorer">Slå faktorer til og fra</a></p></section>';
    return h;
  }
  async function ensureDefaultFactors() {
    if (demo || setting('factorsInit', false)) return;
    if (!S.factors.length) {
      const t = today();
      const recs = C.FACTOR_CATALOG.filter((x) => x.defaultOn).map((x, i) => stamp({ id: uid(), type: x.type, name: x.name, periods: [{ from: t, to: null }], order: i }));
      await store.putMany('factors', recs);
      S.factors.push(...recs);
      rebuild();
    }
    await setSetting('factorsInit', true);
  }
  /* ================= OVERSIGT TIL LÆGEN ================= */
  function viewReport() {
    const pk = periodKeys(reportPeriod);
    let h = '<div class="no-print">' + back('#/moenstre/tal', 'Mønstre') + '<h1>Oversigt til lægen</h1>' + periodPicker(reportPeriod, 'rp-period') +
      '<label class="field">Din vigtigste note eller dit spørgsmål til lægen <textarea id="doc-note" rows="3" maxlength="600" data-setting="doctorNote">' + esc(setting('doctorNote', '')) + '</textarea></label>' +
      '<label class="field">Navn øverst på oversigten (valgfrit) <input type="text" id="doc-name" maxlength="80" data-setting="reportName" value="' + esc(setting('reportName', '')) + '"></label>' +
      '<button class="btn big primary" data-act="print">Udskriv eller gem som PDF</button>' +
      '<p class="muted small">Vælg "Gem som PDF" i udskriftsvinduet, hvis du vil sende eller gemme den. På iPhone: Del → Udskriv → knib ud på forhåndsvisningen → Del → Gem i Filer.</p></div>' +
      '<div id="report" class="report">' + reportHtml(pk) + '</div>';
    return h;
  }
  function reportHtml(pk) {
    const st = L.periodStats(pk.keys, idx);
    const m = st.meds;
    const from = pk.keys[0], to = pk.keys[pk.keys.length - 1];
    const name = setting('reportName', '');
    let h = (demo ? '<p class="r-demo"><strong>EKSEMPELDATA – opdigtede registreringer, ikke en rigtig patient.</strong></p>' : '') + '<header><h2>Hovedpinedagbog – oversigt til lægen</h2><p>' + (name ? esc(name) + ' · ' : '') + 'Periode ' + esc(L.fmtDateShort(from)) + '–' + esc(L.fmtDateShort(to)) + ' (' + pk.keys.length + ' dage). Udskrevet ' + esc(L.fmtDateShort(today())) + '.</p></header>';
    h += '<div class="r-grid"><div><h3>Registreringsdækning</h3><p>Hovedpine besvaret ja/nej: ' + st.answeredDays + ' af ' + pk.keys.length + ' dage. Medicin besvaret: ' + m.answeredDays + ' af ' + pk.keys.length + ' dage.' + (st.unknownDays + st.uncertainDays ? ' "Ved ikke"/uafklaret: ' + (st.unknownDays + st.uncertainDays) + '.' : '') + (st.conflicts ? ' Modstridende, ikke afklaret: ' + st.conflicts + '.' : '') + '</p>' +
      '<h3>Hovedpine</h3><p><strong>' + st.headacheDays + ' hovedpinedage</strong> blandt ' + st.answeredDays + ' registrerede dage.' + (st.migraineDays ? ' Heraf ' + st.migraineDays + ' dage, som patienten selv har markeret som "ligner min kendte migræne".' : '') + '</p>' +
      '<p>Måtte stoppe eller ligge ned: ' + st.stoppedDays + ' dage. Måtte begrænse aktiviteter: ' + st.limitedDays + ' dage.' + (st.impactMissing ? ' Påvirkning ikke oplyst: ' + st.impactMissing + '.' : '') + '</p>' +
      '<p>Højeste smerte pr. dag, median ' + esc(fmtNum(st.painMedian)) + ' af 10' + (st.painMax !== null ? ', maks. ' + st.painMax : '') + ' (opgivet på ' + st.painCount + ' dage). Varighed: ' + esc([['<4h', 'under 4 t'], ['4-24h', '4–24 t'], ['>24h', 'over et døgn'], ['ongoing', 'fortsatte'], ['unknown', 'ved ikke'], ['missing', 'ikke oplyst']].filter(([k]) => st.durations[k]).map(([k, l]) => l + ': ' + st.durations[k]).join(', ') || '–') + '.</p></div>' +
      '<div><h3>Akutmedicin</h3><p><strong>' + m.medDays + ' medicindage</strong> (unikke datoer) blandt ' + m.answeredDays + ' dage med svar.</p>' +
      (m.byName.length ? '<table class="tbl"><thead><tr><th>Præparat</th><th>Dage</th><th>Registr.</th></tr></thead><tbody>' + m.byName.map((x) => '<tr><td>' + esc(x.name) + ' <span class="muted">(' + esc(L.MED_CLASSES[x.cls].label.split(' (')[0].toLowerCase()) + ')</span></td><td>' + x.days + '</td><td>' + x.intakes + '</td></tr>').join('') + '</tbody></table>' : '') +
      (m.groups.some((g) => g.days) ? '<p>Pr. klasse: ' + esc(m.groups.filter((g) => g.days).map((g) => g.label.split(' (')[0] + ' ' + g.days + ' dage').join('; ')) + (m.unclassifiedDays ? '; uden angivet klasse ' + m.unclassifiedDays + ' dage' : '') + '.</p>' : '') +
      '</div></div>';
    h += '<h3>Kalender</h3>' + reportCalendar(pk.keys, st);
    const prof = S.profile.filter((p) => p.text);
    const evs = S.events.filter((e) => e.date >= from && e.date <= to).sort((a, b) => a.date < b.date ? -1 : 1);
    if (prof.length || evs.length) {
      h += '<h3>Baggrund og daterede ændringer</h3><ul>';
      prof.forEach((p) => { h += '<li>' + esc(PROFILE_CAT[p.cat] || 'Andet') + ': ' + esc(p.text) + (p.start ? ' (fra ' + esc(L.fmtDateShort(p.start)) + (p.end ? ' til ' + esc(L.fmtDateShort(p.end)) : '') + ')' : '') + '</li>'; });
      evs.forEach((e) => { h += '<li>' + esc(L.fmtDateShort(e.date)) + ' – ' + esc(EVENT_KIND[e.kind] || 'Begivenhed') + ': ' + esc(e.title) + (e.note ? ' (' + esc(e.note) + ')' : '') + '</li>'; });
      h += '</ul>';
    }
    if (S.factors.length) {
      const { keys: ak, res } = runAnalysis();
      const shown = res.rows.filter((r) => r.cls === 'clear' || r.cls === 'possible').sort((x, y) => x.q - y.q).slice(0, 6);
      h += '<h3>Egne faktorer (beskrivende, ' + ak.length + ' dage fra ' + esc(L.fmtDateShort(ak[0])) + ')</h3>';
      h += shown.length ? '<ul>' + shown.map((r) => '<li>' + esc(r.aLabel) + ': ny hovedpine ' + r.kA + '/' + r.nA + ' dage; ' + esc(r.bLabel.toLowerCase()) + ': ' + r.kB + '/' + r.nB + ' (' + (r.cls === 'clear' ? 'tydelig forskel efter korrektion for mange test' : 'mulig forskel') + ').</li>').join('') + '</ul>'
        : '<p>Ingen tydelige sammenhænge i registreringerne endnu (' + res.tests + ' sammenligninger med nok data).</p>';
      const exps = experiments().filter((e) => e.date <= to);
      if (exps.length) h += '<p>Test af ændringer: ' + exps.map((e) => { const x = L.experimentAnalysis(e, today(), idx, null); return esc(e.title) + ' fra ' + esc(L.fmtDateShort(e.date)) + ': hovedpinedage ' + x.before.headacheDays + '/' + x.before.answeredDays + ' før, ' + x.during.headacheDays + '/' + x.during.answeredDays + ' under' + (x.finished ? '' : ' (i gang)'); }).join('; ') + '.</p>';
    }
    const note = setting('doctorNote', '');
    if (note) h += '<h3>Patientens note</h3><p class="r-note">' + esc(note) + '</p>';
    h += '<footer>Lavet med en privat hovedpinedagbog. Migrænemarkeringer er patientens egne vurderinger; appen stiller ingen diagnose. Tallene er beskrivende og ikke opskaleret; dage uden svar er angivet. Sammenhænge mellem faktorer og hovedpine er ikke beviser for årsager.</footer>';
    return h;
  }
  function reportCalendar(keys, st) {
    const startPad = (L.parseKey(keys[0]).getDay() + 6) % 7;
    let h = '<div class="r-cal">' + ['ma', 'ti', 'on', 'to', 'fr', 'lø', 'sø'].map((w) => '<div class="rc-h">' + w + '</div>').join('');
    for (let i = 0; i < startPad; i++) h += '<div class="rc-c empty"></div>';
    keys.forEach((k) => {
      const d = st.derived.get(k);
      const s = { yes: 'H', no: '–', unknown: '?', uncertain: '?', missing: '' }[d.headache];
      h += '<div class="rc-c h-' + d.headache + '"><span class="dn">' + L.parseKey(k).getDate() + '.' + (L.parseKey(k).getMonth() + 1) + '</span> <b>' + s + '</b>' + (d.peakPain !== null && d.headache === 'yes' ? '<span class="pp">' + d.peakPain + '</span>' : '') + (d.meds === 'yes' ? '<span class="m">M</span>' : '') + (d.migraineMark ? '<span class="mg">*</span>' : '') + '</div>';
    });
    return h + '</div><p class="small">H = hovedpine (tal = højeste smerte 0–10), – = ingen hovedpine, ? = ved ikke/uafklaret, tom = ikke registreret, M = akutmedicin, * = patientens markering "ligner min kendte migræne".</p>';
  }

  /* ================= MERE ================= */
  const EVENT_KIND = { treatment: 'Behandling', exercise: 'Ny øvelse', medchange: 'Medicinændring', other: 'Andet', change: 'Ændring jeg følger', experiment: 'Test af ændring' };
  const EVENT_FORM_KINDS = ['treatment', 'exercise', 'medchange', 'other'];
  const PROFILE_CAT = { diagnosis: 'Lægestillet diagnose', menopause: 'Menopause-status', fixedmed: 'Fast medicin', hormone: 'Hormonbehandling', supplement: 'Vitamin eller kosttilskud', other: 'Andet' };

  function viewMore(sub) {
    const p = parseRoute().parts;
    switch (sub) {
      case 'medicin': return viewMedList(p[2]);
      case 'faktorer': return viewFactors();
      case 'begivenheder': return viewEvents(p[2], p[3]);
      case 'baggrund': return viewProfile(p[2]);
      case 'paamindelse': return viewReminder();
      case 'backup': return viewBackup();
      case 'udseende': return viewLook();
      case 'telefon': return viewPhone();
      case 'eksempel': return viewDemo();
      case 'slet': return viewDeleteAll();
      default: break;
    }
    const items = [
      ['#/mere/medicin', 'Min medicinliste', activeMeds().length ? L.plural(activeMeds().length, 'præparat', 'præparater') : 'Tom'],
      ['#/mere/faktorer', 'Mine faktorer', L.plural(S.factors.filter((f) => L.factorActiveOn(f, today())).length, 'faktor slået til', 'faktorer slået til')],
      ['#/mere/begivenheder', 'Behandlinger og begivenheder', 'Fysioterapi, kiropraktor, nye øvelser'],
      ['#/mere/baggrund', 'Baggrundsoplysninger', 'Frivilligt'],
      ['#/laege', 'Oversigt til lægen', 'Udskriv eller gem som PDF'],
      ['#/mere/paamindelse', 'Påmindelse i min kalender', settingRemText()],
      ['#/mere/backup', 'Backup og gendannelse', setting('lastBackup') ? 'Seneste ' + L.fmtDateShort(keyOf(setting('lastBackup'))) : 'Ingen backup endnu'],
      ['#/mere/telefon', 'Min telefon og region', (setting('phone') === 'iphone' ? 'iPhone' : setting('phone') === 'android' ? 'Android' : 'Ikke valgt') + ' · ' + ((C.REGIONS.find((r) => r.id === setting('region')) || {}).name || 'region ikke valgt')],
      ['#/mere/udseende', 'Udseende og tekststørrelse', ({ soft: 'Blødt', dark: 'Mørkt', light: 'Lyst' })[setting('theme', 'soft')]],
      ['#/hjaelp', 'Hjælp ved alvorlige symptomer', ''],
      ['#/vejledning', 'Sådan bruger du appen', ''],
      ['#/om', 'Om appen og kilder', ''],
      ['#/mere/eksempel', demo ? 'Tilbage til mine data' : 'Prøv med eksempeldata', demo ? 'Du ser eksempeldata nu' : 'Holdes adskilt fra dine data'],
    ];
    return '<h1>Mere</h1><ul class="menu">' + items.map(([href, t, s]) => '<li><a href="' + href + '"><span>' + esc(t) + '</span>' + (s ? '<span class="muted small">' + esc(s) + '</span>' : '') + '</a></li>').join('') + '</ul>' +
      '<p class="muted small">Version ' + APP_VERSION + '. <a href="#/mere/slet">Slet alle data</a></p>';
  }
  function settingRemText() {
    const r = setting('reminders', null);
    return r && r.length ? r.map((x) => 'kl. ' + x.time).join(' og ') : 'Ikke oprettet';
  }

  /* ---------- Medicinliste ---------- */
  function viewMedList(editId) {
    const m = editId && editId !== 'ny' ? S.meds.find((x) => x.id === editId) : null;
    if (editId) {
      const v = m || { name: '', strength: '', cls: 'unknown' };
      return back('#/mere/medicin', 'Min medicinliste') + '<h1>' + (m ? 'Ret præparat' : 'Nyt præparat') + '</h1>' +
        '<form id="med-form" class="stack" data-id="' + (m ? m.id : '') + '">' +
        '<label class="field">Navn <input type="text" name="name" required maxlength="80" value="' + esc(v.name) + '" autocomplete="off"></label>' +
        '<label class="field">Styrke (valgfrit) <input type="text" name="strength" maxlength="40" value="' + esc(v.strength || '') + '" placeholder="fx 500 mg"></label>' +
        '<label class="field">Lægemiddelklasse <select name="cls">' + Object.entries(L.MED_CLASSES).map(([k, c]) => '<option value="' + k + '"' + (v.cls === k ? ' selected' : '') + '>' + esc(c.label) + '</option>').join('') + '</select></label>' +
        '<p class="muted small">Vælg kun en klasse, hvis du er sikker, fx fordi det står på pakningen eller lægen har sagt det. Ellers lad den stå på "Ved ikke". Appen gætter aldrig klassen ud fra navnet.</p>' +
        '<p class="error" id="med-err" role="alert"></p>' +
        '<button class="btn big primary" type="submit">Gem</button>' +
        (m ? '<button class="btn" type="button" data-act="med-archive" data-id="' + m.id + '">' + (m.archived ? 'Vis på listen igen' : 'Skjul fra listen') + '</button><p class="muted small">Skjulte præparater forsvinder fra hurtigvalget, men tidligere registreringer bevares.</p>' : '') +
        '</form>';
    }
    const all = S.meds.slice().sort((a, b) => (a.archived - b.archived) || ((a.order || 0) - (b.order || 0)));
    return back('#/mere', 'Mere') + '<h1>Min medicinliste</h1><p>Akutmedicin, du tager mod hovedpine. Listen gør det hurtigt at registrere. Fast medicin skrives under Baggrundsoplysninger.</p>' +
      (all.length ? '<ul class="menu">' + all.map((x) => '<li><a href="#/mere/medicin/' + x.id + '"><span>' + esc(x.name) + (x.strength ? ' ' + esc(x.strength) : '') + (x.archived ? ' (skjult)' : '') + '</span><span class="muted small">' + esc(L.MED_CLASSES[x.cls] ? L.MED_CLASSES[x.cls].label : 'Ved ikke') + '</span></a></li>').join('') + '</ul>' : '<p class="muted">Listen er tom.</p>') +
      '<a class="btn big" href="#/mere/medicin/ny">Tilføj præparat</a>';
  }
  async function submitMed(form) {
    const fd = new FormData(form);
    const name = String(fd.get('name') || '').trim();
    if (!name) { form.querySelector('#med-err').textContent = 'Skriv et navn.'; return; }
    const id = form.dataset.id;
    const cur = id ? S.meds.find((x) => x.id === id) : null;
    const rec = Object.assign({}, cur || { id: uid(), archived: false, order: S.meds.length }, { name, strength: String(fd.get('strength') || '').trim(), cls: L.MED_CLASSES[fd.get('cls')] ? fd.get('cls') : 'unknown' });
    await save('meds', stamp(rec));
    toast('Gemt.');
    location.hash = '#/mere/medicin';
  }

  /* ---------- Observationsfaktorer ---------- */
  function viewFactors() {
    const t = today();
    const n = S.factors.filter((f) => L.factorActiveOn(f, t)).length;
    let h = back('#/mere', 'Mere') + '<h1>Mine faktorer</h1>' +
      '<p>Det, du registrerer hver dag. Slå til og fra efter behov. Historikken gemmes. En faktor følges kun fra den dag, den er slået til; tidligere dage udfyldes ikke bagud.</p>' +
      '<p class="small"><strong>' + n + ' slået til.</strong>' + (n > 12 ? ' Mange faktorer gør registreringen længere og giver flere tilfældige "fund". Overvej at slå nogle fra.' : '') + '</p>' +
      '<details><summary>Godt at vide</summary><p>Listen er valgmuligheder, ikke dokumenterede årsager.</p>' +
      '<p>Faktorer, der følges ad, kan ikke skilles ad i statistikken: sidder du både meget foran tv og strikker samme aftener, kan appen ikke se, hvilken af dem der evt. betyder noget. Det kan en test af én ændring ad gangen.</p>' +
      '<p>Træthed, trang til sødt og ømme nakkemuskler kan være tidlige tegn på et anfald, der allerede er på vej. Derfor sammenlignes dagens faktorer med hovedpine <em>dagen efter</em>.</p>' +
      '<p>Appen giver ingen kostforbud og opfordrer aldrig til at fremprovokere hovedpine.</p></details>';
    const groups = C.CATEGORIES.map((cat) => [cat, C.FACTOR_CATALOG.filter((x) => x.cat === cat).map((x) => ({ type: x.type, name: x.name, hint: x.hint, rec: S.factors.find((f) => f.type === x.type && !f.custom) }))]);
    const own = S.factors.filter((f) => f.custom).map((f) => ({ type: f.type, name: f.name, hint: (f.kind === 'yesno' ? 'Ja eller nej' : 'Lidt, normalt eller meget'), rec: f }));
    if (own.length) groups.push(['Egne', own]);
    groups.forEach(([cat, items]) => {
      h += '<h2>' + esc(cat) + '</h2><ul class="menu toggles">' + items.map((it) => {
        const on = !!(it.rec && L.factorActiveOn(it.rec, t));
        return '<li><button type="button" class="tog' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="factor-toggle" data-type="' + esc(it.type) + '">' +
          '<span class="tname">' + esc(it.name) + '<span class="muted small">' + esc(it.hint) + '</span></span><span class="tstate">' + (on ? '✓ Til' : 'Fra') + '</span></button></li>';
      }).join('') + '</ul>';
    });
    h += '<h2>Tilføj din egen faktor</h2><form id="custom-factor-form" class="stack">' +
      '<label class="field">Navn <input type="text" name="name" required maxlength="40" placeholder="fx Havearbejde"></label>' +
      '<fieldset class="field"><legend>Hvordan vil du svare?</legend><label class="check"><input type="radio" name="kind" value="level" checked> Lidt, normalt eller meget</label><label class="check"><input type="radio" name="kind" value="yesno"> Ja eller nej</label></fieldset>' +
      '<p class="error" id="cf-err" role="alert"></p><button class="btn primary" type="submit">Tilføj og slå til fra i dag</button></form>';
    return h;
  }
  async function toggleFactor(type) {
    const t = today();
    const tpl = C.FACTOR_CATALOG.find((x) => x.type === type);
    let rec = S.factors.find((f) => f.type === type);
    if (!rec) {
      if (!tpl) return;
      rec = { id: uid(), type, name: tpl.name, periods: [{ from: t, to: null }], order: S.factors.length };
      await save('factors', stamp(rec)); toast(tpl.name + ' er slået til fra i dag.'); render(); return;
    }
    const periods = L.factorPeriods(rec).map((p) => Object.assign({}, p));
    const next = Object.assign({}, rec, { periods });
    delete next.activatedOn; delete next.deactivatedOn;
    if (L.factorActiveOn(rec, t)) {
      const last = periods[periods.length - 1];
      last.to = t; // slået fra fra og med i dag; tidligere svar bevares
      if (last.to <= last.from) periods.pop();
      if (!periods.length) { await remove('factors', rec.id); toast(rec.name + ' er slået fra.'); render(); return; }
      toast(rec.name + ' er slået fra. Historikken er gemt.');
    } else {
      const last = periods[periods.length - 1];
      if (last && last.to && last.to >= t) last.to = null;
      else periods.push({ from: t, to: null });
      toast(rec.name + ' er slået til fra i dag.');
    }
    await save('factors', stamp(next));
    render();
  }
  async function submitCustomFactor(form) {
    const fd = new FormData(form);
    const name = String(fd.get('name') || '').trim();
    if (!name) { form.querySelector('#cf-err').textContent = 'Skriv et navn.'; return; }
    if (S.factors.some((f) => f.name.toLowerCase() === name.toLowerCase())) { form.querySelector('#cf-err').textContent = 'Der findes allerede en faktor med det navn.'; return; }
    const rec = stamp({ id: uid(), type: 'custom-' + uid().slice(0, 8), custom: true, kind: fd.get('kind') === 'yesno' ? 'yesno' : 'level', name: name.slice(0, 40), periods: [{ from: today(), to: null }], order: S.factors.length });
    await save('factors', rec);
    toast(name + ' er tilføjet og slået til fra i dag.');
    render();
  }
  /* ---------- Begivenheder ---------- */
  function viewEvents(id, dateArg) {
    if (id) {
      const e = id === 'ny' ? null : S.events.find((x) => x.id === id);
      const v = e || { date: L.isValidKey(dateArg) ? dateArg : today(), kind: 'treatment', title: '', note: '' };
      return back('#/mere/begivenheder', 'Behandlinger og ændringer') + '<h1>' + (e ? 'Ret begivenhed' : 'Ny begivenhed') + '</h1>' +
        '<form id="event-form" class="stack" data-id="' + (e ? e.id : '') + '">' +
        '<label class="field">Dato <input type="date" name="date" required value="' + v.date + '"></label>' +
        '<fieldset class="field"><legend>Type</legend>' + EVENT_FORM_KINDS.map((k) => '<label class="check"><input type="radio" name="kind" value="' + k + '"' + (v.kind === k ? ' checked' : '') + '> ' + esc(EVENT_KIND[k]) + '</label>').join('') + '</fieldset>' +
        '<label class="field">Kort titel <input type="text" name="title" required maxlength="80" value="' + esc(v.title) + '" placeholder="fx Fysioterapeut, nakkeøvelser"></label>' +
        '<label class="field">Note (valgfrit) <textarea name="note" rows="2" maxlength="400">' + esc(v.note || '') + '</textarea></label>' +
        '<p class="muted small">Vil du bevidst skrue op eller ned for noget, så brug <a href="#/moenstre/test">Test en ændring</a> under Mønstre.</p>' +
        '<p class="error" id="ev-err" role="alert"></p><button class="btn big primary" type="submit">Gem</button>' +
        (e ? '<button class="btn danger" type="button" data-act="event-delete" data-id="' + e.id + '">Slet</button>' : '') + '</form>';
    }
    const list = S.events.filter((e) => e.kind !== 'experiment').sort((a, b) => a.date < b.date ? 1 : -1);
    return back('#/mere', 'Mere') + '<h1>Behandlinger og ændringer</h1><p>Noter fx fysioterapeut, kiropraktor, massør, tandlæge, nye øvelser eller en ændring, du vil følge. Det vises i kalenderen.</p>' +
      (list.length ? '<ul class="menu">' + list.map((e) => '<li><a href="#/mere/begivenheder/' + e.id + '"><span>' + esc(e.title) + '</span><span class="muted small">' + esc(L.fmtDateShort(e.date) + ' · ' + EVENT_KIND[e.kind]) + '</span></a></li>').join('') + '</ul>' : '<p class="muted">Ingen endnu.</p>') +
      '<a class="btn big" href="#/mere/begivenheder/ny">Tilføj</a><p class="small"><a href="#/moenstre/test">Test en ændring</a> ligger under Mønstre.</p>';
  }
  async function submitEvent(form) {
    const fd = new FormData(form);
    const title = String(fd.get('title') || '').trim();
    if (!title || !L.isValidKey(fd.get('date'))) { form.querySelector('#ev-err').textContent = 'Angiv dato og titel.'; return; }
    const id = form.dataset.id;
    const cur = id ? S.events.find((x) => x.id === id) : null;
    const rec = Object.assign({}, cur || { id: uid() }, { date: fd.get('date'), kind: EVENT_FORM_KINDS.includes(fd.get('kind')) ? fd.get('kind') : 'other', title, note: String(fd.get('note') || '').trim() });
    await save('events', stamp(rec));
    toast('Gemt.'); location.hash = '#/mere/begivenheder';
  }

  /* ---------- Baggrund ---------- */
  function viewProfile(editId) {
    if (editId) {
      const p = editId === 'ny' ? null : S.profile.find((x) => x.key === editId);
      const v = p || { cat: 'diagnosis', text: '', start: '', end: '' };
      return back('#/mere/baggrund', 'Baggrundsoplysninger') + '<h1>' + (p ? 'Ret oplysning' : 'Ny oplysning') + '</h1><form id="profile-form" class="stack" data-key="' + (p ? p.key : '') + '">' +
        '<label class="field">Type <select name="cat">' + Object.entries(PROFILE_CAT).map(([k, l]) => '<option value="' + k + '"' + (v.cat === k ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select></label>' +
        '<label class="field">Beskrivelse <input type="text" name="text" required maxlength="160" value="' + esc(v.text) + '"></label>' +
        '<label class="field">Startdato (valgfrit) <input type="date" name="start" value="' + esc(v.start || '') + '"></label>' +
        '<label class="field">Stopdato (valgfrit) <input type="date" name="end" value="' + esc(v.end || '') + '"></label>' +
        '<p class="muted small">Når noget ændrer sig, så sæt en stopdato og opret en ny linje. Så kan lægen se, hvornår ændringen skete.</p>' +
        '<p class="error" id="pr-err" role="alert"></p><button class="btn big primary" type="submit">Gem</button>' +
        (p ? '<button class="btn danger" type="button" data-act="profile-delete" data-key="' + p.key + '">Slet</button>' : '') + '</form>';
    }
    const list = S.profile.slice().sort((a, b) => (a.cat + (a.start || '')) < (b.cat + (b.start || '')) ? -1 : 1);
    return back('#/mere', 'Mere') + '<h1>Baggrundsoplysninger</h1><p>Alt her er frivilligt. Det du ikke ved, kan bare stå tomt. Du bliver ikke spurgt om det hver dag.</p>' +
      (list.length ? '<ul class="menu">' + list.map((p) => '<li><a href="#/mere/baggrund/' + p.key + '"><span>' + esc(p.text) + '</span><span class="muted small">' + esc(PROFILE_CAT[p.cat] + (p.start ? ' · fra ' + L.fmtDateShort(p.start) : '') + (p.end ? ' til ' + L.fmtDateShort(p.end) : '')) + '</span></a></li>').join('') + '</ul>' : '<p class="muted">Intet registreret.</p>') +
      '<a class="btn big" href="#/mere/baggrund/ny">Tilføj oplysning</a>';
  }
  async function submitProfile(form) {
    const fd = new FormData(form);
    const text = String(fd.get('text') || '').trim();
    const err = (m) => { form.querySelector('#pr-err').textContent = m; };
    if (!text) return err('Skriv en beskrivelse.');
    const start = fd.get('start') || '', end = fd.get('end') || '';
    if (start && end && end < start) return err('Stopdatoen ligger før startdatoen.');
    const key = form.dataset.key || 'p-' + uid();
    const cur = S.profile.find((x) => x.key === key);
    await save('profile', stamp(Object.assign({}, cur || { key }, { cat: PROFILE_CAT[fd.get('cat')] ? fd.get('cat') : 'other', text, start, end })));
    toast('Gemt.'); location.hash = '#/mere/baggrund';
  }

  /* ---------- Påmindelse ---------- */
  function viewReminder() {
    const rems = setting('reminders', null) || [{ time: '20:00', text: 'Hvordan gik dagen?' }];
    const phone = setting('phone', null);
    let h = back('#/mere', 'Mere') + '<h1>Påmindelse i min kalender</h1>' +
      '<p>En webapp kan ikke love at sende beskeder, når den er lukket. Derfor lægger du i stedet en daglig påmindelse i telefonens egen kalender. Den ringer på samme måde som dine andre aftaler.</p>' +
      '<p class="muted small">Én påmindelse er normalt nok. Der er ingen påmindelser om medicin eller anfald – dem registrerer du, når de sker.</p>' +
      '<form id="rem-form" class="stack">';
    rems.slice(0, 2).forEach((r, i) => {
      h += '<fieldset class="field"><legend>Påmindelse ' + (i + 1) + '</legend><label>Klokken <input type="time" name="time' + i + '" value="' + esc(r.time) + '" required></label>' +
        '<label>Tekst <input type="text" name="text' + i + '" value="' + esc(r.text) + '" maxlength="60"></label>' +
        (i === 1 ? '<button class="btn ghost" type="button" data-act="rem-remove">Fjern påmindelse 2</button>' : '') + '</fieldset>';
    });
    if (rems.length < 2) h += '<button class="btn ghost" type="button" data-act="rem-add">Tilføj en påmindelse mere (højst to)</button>';
    h += '<button class="btn big primary" type="submit" name="go" value="ics">Hent kalenderfil (.ics)</button>';
    if (phone !== 'iphone') h += '<button class="btn big" type="submit" name="go" value="google">Opret i Google Kalender</button>';
    h += '</form>';
    h += '<h2>Sådan gør du</h2>' + (phone === 'android' ?
      '<p><strong>Android:</strong> "Opret i Google Kalender" åbner en færdig gentagende begivenhed; tryk Gem. Påmindelsens alarmtid følger din kalenders standard (typisk 10 eller 30 minutter før) – ret den til "Ved start", hvis du vil. Kalenderfilen (.ics) virker i fx Samsung Kalender; Google Kalender-appen kan ikke selv åbne .ics-filer.</p>' :
      phone === 'iphone' ? '<p><strong>iPhone:</strong> Tryk "Hent kalenderfil". Vælg "Tilføj alle" eller "Tilføj til kalender". Virker det ikke fra appen på hjemmeskærmen, så åbn appen i Safari og prøv derfra.</p>' :
        '<p>Vælg din telefon under <a href="#/mere/telefon">Min telefon og region</a>, så får du den rigtige vejledning.</p>') +
      '<p class="muted small">Påmindelsen ligger i din kalender. Du sletter den dér, hvis du ikke vil have den mere. Appen kan ikke se, om den er oprettet.</p>';
    return h;
  }
  async function submitReminder(form, go) {
    const fd = new FormData(form);
    const rems = [];
    for (let i = 0; i < 2; i++) {
      const t = fd.get('time' + i);
      if (t) rems.push({ time: t, text: String(fd.get('text' + i) || 'Hvordan gik dagen?').trim() || 'Hvordan gik dagen?' });
    }
    if (!rems.length) return;
    await setSetting('reminders', rems);
    const url = location.origin + location.pathname;
    if (go === 'google') {
      window.open(L.googleCalendarUrl({ time: rems[0].time, text: rems[0].text, url }), '_blank', 'noopener');
      if (rems[1]) toast('Google Kalender åbner med påmindelse 1. Kom tilbage og tryk igen for påmindelse 2.');
      return;
    }
    const ics = L.buildICS({ reminders: rems, url, now: new Date() });
    downloadFile('hovedpinedagbog-paamindelse.ics', ics, 'text/calendar');
    toast('Kalenderfilen er hentet. Åbn den for at lægge påmindelsen i kalenderen.');
  }

  /* ---------- Backup ---------- */
  function viewBackup() {
    const lb = setting('lastBackup', null);
    let h = back('#/mere', 'Mere') + '<h1>Backup og gendannelse</h1>' +
      '<p>Dine registreringer ligger kun på denne telefon, i browserens lager. De sendes ikke nogen steder hen. Lageret kan blive slettet, fx hvis du rydder browserdata, skifter telefon eller ikke har brugt appen i lang tid. Derfor er en backup vigtig.</p>' +
      '<p><strong>Seneste backup:</strong> ' + (lb ? esc(L.fmtDate(keyOf(lb), true)) + ' kl. ' + esc(timeOf(lb)) : 'ingen endnu') + '.</p>' +
      '<p class="muted small" id="persist-status"></p>' +
      '<button class="btn big primary" data-act="export">Gem backupfil</button>' +
      '<p class="muted small">Backupfilen indeholder følsomme helbredsoplysninger i læsbar form. Den er ikke krypteret. Gem den et sikkert sted, fx i din egen iCloud eller Google Drev, og send den kun til nogen, du stoler på.</p>' +
      '<h2>Gendan fra backupfil</h2><p>Vælg en backupfil. Appen tjekker filen og viser, hvad der vil ske, før noget ændres.</p>' +
      '<label class="btn big file-btn">Vælg backupfil<input type="file" id="import-file" accept=".json,application/json"></label>' +
      '<div id="import-result"></div>';
    if (setting('lastSnapshot', null)) h += '<h2>Fortryd</h2><p class="small">Før seneste gendannelse (' + esc(L.fmtDateShort(keyOf(setting('lastSnapshot')))) + ') gemte appen en kopi af dine data.</p><button class="btn" data-act="undo-import">Fortryd seneste gendannelse</button>';
    return h;
  }
  function afterBackupRender() {
    const el = $('#persist-status');
    if (el && navigator.storage && navigator.storage.persisted) {
      navigator.storage.persisted().then((p) => { el.textContent = p ? 'Browseren har lovet at beholde dine data (vedvarende lager).' : 'Browseren har ikke givet vedvarende lager. Læg appen på hjemmeskærmen og tag jævnligt backup.'; }).catch(() => {});
    }
    if (pendingImport) showImportPlan();
  }
  async function exportBackup() {
    const data = {};
    DATA_STORES.forEach((s) => (data[s] = S[s]));
    const b = L.makeBackup(data, new Date());
    const name = 'hovedpinedagbog-backup-' + today() + (demo ? '-EKSEMPELDATA' : '') + '.json';
    const ok = await downloadFile(name, JSON.stringify(b, null, 1), 'application/json', true);
    if (ok && !demo) { await setSetting('lastBackup', nowIso()); render(); }
  }
  async function downloadFile(name, text, type, preferShare) {
    const blob = new Blob([text], { type });
    if (preferShare && navigator.canShare && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
      try {
        const file = new File([blob], name, { type });
        if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return true; }
      } catch (e) { if (e && e.name === 'AbortError') return false; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    return true;
  }
  async function readImport(file) {
    pendingImport = null;
    const out = $('#import-result');
    let obj;
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error('size');
      obj = JSON.parse(await file.text());
    } catch (e) {
      out.innerHTML = '<div class="note" role="alert"><p>Filen kunne ikke læses som en backup. Intet er ændret.</p></div>';
      return;
    }
    const v = L.validateBackup(obj);
    if (!v.ok) {
      out.innerHTML = '<div class="note" role="alert"><p>Filen kan ikke bruges. Intet er ændret.</p><ul>' + v.errors.map((e) => '<li>' + esc(e) + '</li>').join('') + '</ul></div>';
      return;
    }
    pendingImport = { obj, v };
    showImportPlan();
  }
  function showImportPlan() {
    const out = $('#import-result'); if (!out || !pendingImport) return;
    const { obj, v } = pendingImport;
    const cur = {}; DATA_STORES.forEach((s) => (cur[s] = S[s]));
    const plan = L.mergePlan(cur, obj.data);
    const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
    out.innerHTML = '<div class="card"><h3>Filen er gyldig</h3><p>Lavet ' + (v.exportedAt ? esc(L.fmtDate(keyOf(v.exportedAt), true)) : 'på ukendt dato') + '. Den indeholder ' + esc(L.plural(v.summary.days, 'dag', 'dage')) + ', ' + esc(L.plural(v.summary.episodes, 'forløb', 'forløb')) + ' og ' + esc(L.plural(v.summary.intakes, 'medicinregistrering', 'medicinregistreringer')) + '.</p>' +
      '<p>Appen har nu ' + esc(L.plural(S.days.length, 'dag', 'dage')) + ', ' + esc(L.plural(S.episodes.length, 'forløb', 'forløb')) + ' og ' + esc(L.plural(S.intakes.length, 'medicinregistrering', 'medicinregistreringer')) + '.</p>' +
      '<h3>Vælg</h3><p><strong>Flet (anbefalet):</strong> tilføjer ' + sum(plan.add) + ' nye poster og opdaterer ' + sum(plan.update) + ' med en nyere version fra filen. ' + sum(plan.same) + ' poster er allerede ens eller nyere i appen. Intet slettes, og der opstår ikke dubletter.</p>' +
      '<button class="btn big primary" data-act="import-merge">Flet med mine data</button>' +
      '<p><strong>Erstat:</strong> alle data i appen udskiftes med filens indhold.</p>' +
      '<button class="btn" data-act="import-replace">Erstat alle mine data</button>' +
      '<p class="muted small">Før begge dele gemmer appen en kopi af dine nuværende data, så du kan fortryde.</p>' +
      '<button class="btn ghost" data-act="import-cancel">Annullér</button></div>';
  }
  async function doImport(mode) {
    if (!pendingImport) return;
    const cur = {}; DATA_STORES.forEach((s) => (cur[s] = S[s]));
    let next;
    if (mode === 'replace') {
      if (!confirm('Alle data i appen bliver erstattet med filens indhold. Fortsæt?')) return;
      next = {}; DATA_STORES.forEach((s) => (next[s] = pendingImport.obj.data[s] || []));
      // Behold telefon, tema og region, hvis filen ikke har dem.
      const keepKeys = ['theme', 'textSize', 'phone', 'region'];
      keepKeys.forEach((k) => { if (!next.settings.some((r) => r.key === k) && settings[k] !== undefined) next.settings.push({ key: k, value: settings[k] }); });
    } else {
      next = L.mergePlan(cur, pendingImport.obj.data).result;
    }
    const snapAt = nowIso();
    try {
      await store.put('snapshots', { id: 'last', at: snapAt, data: cur });
      next.settings = next.settings.filter((r) => r.key !== 'lastSnapshot').concat([{ key: 'lastSnapshot', value: snapAt }]);
      await store.replaceAll(next, DATA_STORES);
    } catch (e) {
      toast('Gendannelsen mislykkedes. Dine data er ikke ændret.');
      return;
    }
    pendingImport = null;
    await load(); applyLook();
    toast(mode === 'replace' ? 'Data er erstattet med backupfilen.' : 'Backupfilen er flettet ind.');
    location.hash = '#/moenstre/tal';
  }
  async function undoImport() {
    const snap = await store.get('snapshots', 'last');
    if (!snap) { toast('Der er ingen kopi at fortryde til.'); return; }
    if (!confirm('Dine data sættes tilbage til, som de var før seneste gendannelse. Fortsæt?')) return;
    try {
      const data = snap.data; data.settings = (data.settings || []).filter((r) => r.key !== 'lastSnapshot');
      await store.replaceAll(data, DATA_STORES);
      await store.del('snapshots', 'last');
    } catch (e) { toast('Det lykkedes ikke. Intet er ændret.'); return; }
    await load(); applyLook(); toast('Gendannelsen er fortrudt.'); render();
  }

  /* ---------- Udseende, telefon, eksempeldata, slet ---------- */
  function viewLook() {
    return back('#/mere', 'Mere') + '<h1>Udseende og tekststørrelse</h1><h2>Tema</h2>' +
      choice('set:theme', [['soft', 'Blødt (standard)'], ['dark', 'Mørkt'], ['light', 'Lyst']], setting('theme', 'soft')) +
      '<h2>Tekststørrelse</h2>' + choice('set:textSize', [['normal', 'Normal'], ['large', 'Større'], ['xlarge', 'Størst']], setting('textSize', 'normal')) +
      '<p class="muted small">Telefonens egen indstilling for større tekst virker også.</p>';
  }
  function viewPhone() {
    const reg = setting('region', null);
    return back('#/mere', 'Mere') + '<h1>Min telefon og region</h1><h2>Telefon</h2>' +
      choice('set:phone', [['iphone', 'iPhone'], ['android', 'Android']], setting('phone', null), { cols: 2 }) +
      '<p class="muted small">Bruges kun til at vise den rigtige vejledning.</p><h2>Region</h2><p class="small">Bruges til at vise det rigtige nummer til lægevagten på hjælpesiden.</p>' +
      choice('set:region', C.REGIONS.map((r) => [r.id, r.name]), reg);
  }
  function viewDemo() {
    if (demo) return back('#/mere', 'Mere') + '<h1>Eksempeldata</h1><p>Du ser opdigtede eksempeldata. Dine egne data er ikke berørt.</p><button class="btn big primary" data-act="demo-off">Tilbage til mine data</button><button class="btn" data-act="demo-reset">Nulstil eksempeldata</button>';
    return back('#/mere', 'Mere') + '<h1>Prøv med eksempeldata</h1><p>Se, hvordan kalender og mønstre ser ud med fire måneders opdigtede registreringer. I eksemplet er der bevidst lagt en sammenhæng ind, så man kan se, hvordan den vises. Eksempeldata ligger i et helt separat lager og blandes aldrig med dine egne. Et banner viser hele tiden, at det er eksempeldata.</p><button class="btn big primary" data-act="demo-on">Vis eksempeldata</button>';
  }
  function viewDeleteAll() {
    return back('#/mere', 'Mere') + '<h1>Slet alle data</h1><p>Alle registreringer, din medicinliste og dine indstillinger på denne telefon slettes. Det kan ikke fortrydes. Gem en backup først, hvis du vil kunne få dem tilbage.</p>' +
      '<label class="field">Skriv SLET for at bekræfte <input type="text" id="del-confirm" autocomplete="off"></label><button class="btn danger big" data-act="delete-all">Slet alle data</button>';
  }

  /* ================= HJÆLP, VEJLEDNING, OM ================= */
  function viewHelp() {
    const reg = C.REGIONS.find((r) => r.id === setting('region'));
    let h = '<h1>Hjælp ved alvorlige symptomer</h1><p>Appen kan ikke vurdere, om noget er alvorligt. Er du i tvivl, så kontakt en læge.</p>' +
      '<section class="card urgent"><h2>Ring 112 med det samme ved</h2><ul>' +
      '<li>pludselig, meget voldsom hovedpine, der er på sit højeste inden for et minut eller to ("den værste nogensinde")</li>' +
      '<li>hovedpine med lammelse eller svaghed i den ene side, skæv mund, talebesvær, pludseligt synstab, forvirring, kramper eller sløvhed</li>' +
      '<li>hovedpine med feber, stiv nakke og udslæt eller påvirket bevidsthed</li>' +
      '<li>hovedpine efter et slag mod hovedet, der bliver værre, eller hvis du kaster op eller bliver sløv</li></ul>' +
      '<a class="btn big call" href="tel:112">Ring 112</a></section>' +
      '<section class="card"><h2>Kontakt egen læge samme dag, eller lægevagten uden for åbningstid, ved</h2><ul>' +
      '<li>ny hovedpine eller hovedpine, der er markant anderledes end den, du kender – det gælder især efter 50-årsalderen</li>' +
      '<li>ny hovedpine sammen med synsforstyrrelser (tåget syn, dobbeltsyn, forbigående synstab), smerter i kæben, når du tygger, ømhed ved tindingen eller i hovedbunden, feber, træthed eller vægttab. Mister du synet, så ring 112.</li>' +
      '<li>hovedpine, der tiltager over uger, vækker dig om natten eller forværres markant, når du hoster eller presser</li>' +
      '<li>aura, der varer over en time, eller symptomer, der ikke ligner din kendte aura. Nye neurologiske symptomer skal ikke forklares som aura.</li></ul>';
    if (reg) h += '<p><strong>' + esc(reg.name) + ':</strong> ' + esc(reg.service) + ' ' + esc(reg.phone) + '. ' + esc(reg.note) + '</p><a class="btn big call" href="tel:' + esc(reg.tel) + '">Ring ' + esc(reg.phone) + '</a>';
    else h += '<p>Vælg din region under <a href="#/mere/telefon">Min telefon og region</a>, så vises det rigtige nummer her.</p>';
    h += '<p class="small">Egen læge: nummeret står på dit sundhedskort.</p>' +
      '<details><summary>Numre i alle regioner</summary><ul>' + C.REGIONS.map((r) => '<li>' + esc(r.name) + ': ' + esc(r.service) + ' <a href="tel:' + esc(r.tel) + '">' + esc(r.phone) + '</a></li>').join('') + '</ul><p class="muted small">1813 gælder kun Region Hovedstaden. Kontrolleret ' + esc(C.CHECKED) + '.</p></details></section>' +
      '<p class="small">Kilder: Sundhed.dk (Lægehåndbogen og Patienthåndbogen) og regionernes egne sider. Se <a href="#/om">Om appen</a>.</p>';
    return h;
  }
  function viewGuide() {
    const phone = setting('phone', null);
    return back('#/mere', 'Mere') + '<h1>Sådan bruger du appen</h1>' +
      '<section class="card"><h2>Hver aften</h2><p>Tryk "Registrér dagen". Svar på hovedpine og medicin, og tryk dig gennem dagens faktorer: lidt, normalt eller meget i forhold til en almindelig dag. "Resten var som normalt" klarer resten med ét tryk. Registrér også de gode dage – det er sammenligningen mellem gode og dårlige dage, der kan vise noget.</p></section>' +
      '<section class="card"><h2>Mønstre</h2><p>Efter nogle måneder viser Mønstre, hvilke faktorer der følges med flere eller færre nye hovedpiner. Det er kandidater, ikke beviser. Under "Test en ændring" skruer du op eller ned for én ting i 3–4 uger og ser, hvad der sker.</p></section>' +
      '<section class="card"><h2>Når hovedpinen starter</h2><p>Tryk "Hovedpine startet nu". Det gemmes straks med tidspunktet. Resten kan vente. Når den er slut, så tryk "Hovedpinen er slut" – eller "Usikker", hvis du ikke ved hvornår.</p></section>' +
      '<section class="card"><h2>Medicin</h2><p>Læg den medicin, du plejer at tage mod hovedpine, på din liste under Mere. Så kræver det ét tryk at registrere den.</p></section>' +
      '<section class="card"><h2>Glemt en dag?</h2><p>Det gør ikke noget. Gå til Kalender, tryk på dagen, og registrér den, hvis du kan huske det. Ellers står den bare som ikke registreret – det er helt i orden.</p></section>' +
      '<section class="card"><h2>Ret noget</h2><p>Alt kan rettes fra Kalender: tryk på dagen.</p></section>' +
      '<section class="card"><h2>Læg appen på hjemmeskærmen</h2>' +
      (phone !== 'android' ? '<p><strong>iPhone:</strong> Åbn adressen i Safari. Tryk Del-knappen (firkanten med pilen) → "Føj til hjemmeskærm" → Tilføj.</p>' : '') +
      (phone !== 'iphone' ? '<p><strong>Android:</strong> Åbn adressen i Chrome. Tryk menuen (tre prikker) → "Installér app" eller "Føj til startskærm".</p>' : '') +
      '<p class="small">Appen virker også uden internet, når den først er åbnet én gang.</p></section>' +
      '<section class="card"><h2>Backup</h2><p>Gem en backupfil en gang om måneden under Mere → Backup. Dine data ligger kun på telefonen.</p></section>';
  }
  function viewAbout() {
    let h = back('#/mere', 'Mere') + '<h1>Om appen</h1>' +
      '<p>En privat dagbog til hovedpine og migræne. Den hjælper dig og din læge med et retvisende overblik og lader dig forsigtigt undersøge dine egne observationer.</p>' +
      '<section class="card"><h2>Det gør appen ikke</h2><ul><li>Den stiller ingen diagnose og forudsiger ikke anfald.</li><li>Den anbefaler ikke ændringer i medicin.</li><li>Den påstår ikke, at en observeret sammenhæng er en årsag.</li><li>Den er ikke en akut vurdering.</li></ul></section>' +
      '<section class="card"><h2>Dine data</h2><p>Alt gemmes kun på denne telefon i browserens lager (IndexedDB). Der er ingen konto, ingen server, ingen reklamer og ingen måling af brug. Data er ikke krypteret af appen; de er beskyttet af telefonens egen skærmlås. Backupfiler er heller ikke krypterede.</p></section>' +
      '<section class="card"><h2>Mine produktvalg</h2><p class="small">Valg, der er truffet for denne app, og som ikke kommer fra kilderne:</p><ul class="small">' + C.PRODUCT_CHOICES.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>' +
      '<details><summary>Regneeksempel for sammenligningen</summary><p class="small">Du følger søvn i 20 dage. 12 dage er sammenlignelige: dagen før var hovedpinefri, og du har svaret om både søvn og hovedpine. 5 af dem havde under 6 timers søvn natten før, og ny hovedpine kom på 3 af de 5. 7 havde 6–8 timers søvn, og ny hovedpine kom på 2 af de 7. Appen viser "3 af 5" og "2 af 7" – og ingen konklusion. De sidste 8 dage er ikke med: 6 fordi dagen før havde hovedpine eller manglede svar, og 2 fordi søvn var "ved ikke".</p></details></section>' +
      '<section class="card"><h2>Kilder</h2><p class="small">Kontrolleret ' + esc(C.CHECKED) + '. Kliniske anbefalinger, klassifikation og usikker forskning er mærket for sig.</p><ul class="sources">' +
      C.SOURCES.map((s) => '<li><span class="muted small">' + esc(s.kind) + '</span><br><a href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.title) + '</a><br><span class="small">' + esc(s.use) + '</span></li>').join('') + '</ul></section>' +
      '<p class="muted small">Version ' + APP_VERSION + '.</p>';
    return h;
  }

  /* ================= EKSEMPELDATA ================= */
  function seedDemo() {
    let s = 11;
    const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    const pick = (arr, w) => { const r = rnd(); let acc = 0; for (let i = 0; i < arr.length; i++) { acc += w[i]; if (r < acc) return arr[i]; } return arr[arr.length - 1]; };
    const t = today();
    const N = 180;
    const first = L.addDays(t, -N);
    const meds = [
      { id: 'demo-med-1', name: 'Panodil (eksempel)', strength: '500 mg', cls: 'paracetamol', archived: false, order: 0 },
      { id: 'demo-med-2', name: 'Sumatriptan (eksempel)', strength: '50 mg', cls: 'triptan', archived: false, order: 1 },
      { id: 'demo-med-3', name: 'Ipren (eksempel)', strength: '200 mg', cls: 'nsaid', archived: false, order: 2 },
    ].map(stamp);
    const factors = C.FACTOR_CATALOG.filter((x) => x.defaultOn).map((x, i) => stamp({ id: 'demo-f-' + x.type, type: x.type, name: x.name, periods: [{ from: first, to: null }], order: i }));
    const fid = (type) => 'demo-f-' + type;
    const expStart = L.addDays(t, -50);
    const expEnd = L.addDays(expStart, 27);
    const days = [], intakes = [], episodes = [];
    let prevHead = false;
    let prevVals = null;
    L.rangeKeys(first, L.addDays(t, -1)).forEach((k, i) => {
      const inExp = k >= expStart && k <= expEnd;
      const v = {
        sleep_hours: pick(['lt6', '6to8', 'gt8'], [0.25, 0.65, 0.10]),
        fluid: pick(['low', 'usual', 'high'], [0.25, 0.6, 0.15]),
        sugar: pick(['low', 'usual', 'high'], [0.2, 0.6, 0.2]),
        alcohol: pick(['none', '1to2', '3plus'], [0.7, 0.25, 0.05]),
        tv: pick(['low', 'usual', 'high'], [0.2, 0.55, 0.25]),
        phone: inExp ? pick(['low', 'usual', 'high'], [0.7, 0.25, 0.05]) : pick(['low', 'usual', 'high'], [0.15, 0.5, 0.35]),
        knitting: pick(['low', 'usual', 'high'], [0.3, 0.5, 0.2]),
        exercise: pick(['no', 'yes'], [0.65, 0.35]),
        walk: pick(['no', 'yes'], [0.45, 0.55]),
        stress: pick(['low', 'usual', 'high'], [0.25, 0.55, 0.2]),
      };
      // Opdigtet sammenhæng til eksemplet: meget mobilskærm og kort søvn øger risikoen, gåtur sænker den.
      let risk = 0.15;
      if (prevVals && prevVals.phone === 'high') risk += 0.45;
      if (v.sleep_hours === 'lt6') risk += 0.2;
      if (prevVals && prevVals.walk === 'yes') risk -= 0.1;
      let head = prevHead ? rnd() < 0.3 : rnd() < risk;
      const missing = rnd() < 0.07;
      prevVals = v;
      prevHead = missing ? false : head;
      if (missing) { prevHead = head; return; }
      const facVals = {};
      Object.keys(v).forEach((type) => { facVals[fid(type)] = rnd() < 0.04 ? 'unknown' : v[type]; });
      const day = { date: k, headache: rnd() < 0.03 ? 'unknown' : head ? 'yes' : 'no', headacheAt: localIso(k, '20:30'), meds: null, medsAt: localIso(k, '20:30'), factors: facVals, details: {} };
      if (day.headache === 'yes') {
        day.peakPain = 3 + Math.floor(rnd() * 6);
        day.impact = day.peakPain >= 7 ? 'stopped' : day.peakPain >= 5 ? 'limited' : 'normal';
        if (day.peakPain >= 6) day.details.likeKnownMigraine = true;
        if (rnd() < 0.75) intakes.push({ id: 'demo-it-' + i, medId: day.peakPain >= 6 ? 'demo-med-2' : 'demo-med-1', name: null, time: localIso(k, '15:10'), timeApprox: false, amount: '' });
        else day.meds = 'none';
      } else day.meds = rnd() < 0.96 ? 'none' : 'unknown';
      days.push(stamp(day));
    });
    const k1 = L.addDays(t, -9);
    episodes.push(stamp({ id: 'demo-ep-1', start: localIso(k1, '22:15'), startApprox: false, status: 'ended', end: localIso(L.addDays(k1, 1), '06:40'), endApprox: true, confirmedUntil: localIso(k1, '22:15'), note: 'Eksempel: hen over midnat' }));
    const events = [
      stamp({ id: 'demo-ev-1', date: L.addDays(t, -20), kind: 'treatment', title: 'Fysioterapeut (eksempel)', note: 'Nakkeøvelser' }),
      stamp({ id: 'demo-exp-1', date: expStart, kind: 'experiment', length: 28, factorId: fid('phone'), direction: 'down', title: 'Mindre mobilskærm (eksempel)', note: '' }),
    ];
    const profile = [stamp({ key: 'p-demo-1', cat: 'supplement', text: 'D-vitamin (eksempel)', start: L.addDays(t, -200), end: '' })];
    return { days, episodes, intakes: intakes.map(stamp), meds, factors, events, profile, settings: [{ key: 'theme', value: settings.theme || 'soft' }, { key: 'textSize', value: settings.textSize || 'normal' }, { key: 'phone', value: settings.phone || null }, { key: 'region', value: settings.region || null }, { key: 'factorsInit', value: true }] };
  }
  /* ================= HÆNDELSER ================= */
  document.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    if (el.tagName === 'BUTTON' && el.type === 'submit' && el.form) return; // håndteres af submit
    ev.preventDefault();
    try { await handle(act, el); } catch (e) { console.error(e); }
  });
  async function handle(act, el) {
    const id = el.dataset.id;
    switch (act) {
      case 'toast-action': { const fn = toastAction; $('#toast').hidden = true; toastAction = null; if (fn) await fn(); break; }
      case 'sheet-close': closeSheet(); break;
      case 'ep-start': await startEpisode(); break;
      case 'ep-end': endSheet(id); break;
      case 'ep-end-now': await endEpisode(id, nowIso(), false); render(); break;
      case 'ep-end-at': {
        const dk = $('#end-date').value, tm = $('#end-time').value;
        if (!L.isValidKey(dk) || !tm) { toast('Vælg dato og klokkeslæt.'); break; }
        await endEpisode(id, localIso(dk, tm), $('#end-approx').checked); render(); break;
      }
      case 'ep-continue': {
        const ep = S.episodes.find((e) => e.id === id);
        if (ep) { await save('episodes', stamp(Object.assign({}, ep, { confirmedUntil: nowIso() }))); toast('Noteret: hovedpinen fortsætter.'); render(); }
        break;
      }
      case 'ep-unsure': {
        const ep = S.episodes.find((e) => e.id === id);
        if (ep) { await save('episodes', stamp(Object.assign({}, ep, { status: 'endUnknown' }))); closeSheet(); toast('Gemt som "usikker på sluttid". Kun de dage, du har bekræftet, tæller som hovedpinedage.'); render(); }
        break;
      }
      case 'ep-add': {
        const key = el.dataset.key;
        const ep = stamp({ id: uid(), start: localIso(key, '12:00'), startApprox: true, status: 'endUnknown', confirmedUntil: localIso(key, '12:00'), end: null, endApprox: false, note: '' });
        await save('episodes', ep); location.hash = '#/forloeb/' + ep.id; break;
      }
      case 'ep-delete': {
        if (!confirm('Slet forløbet? Det kan ikke fortrydes.')) break;
        const ep = S.episodes.find((e) => e.id === id);
        await remove('episodes', id); toast('Forløbet er slettet.');
        location.hash = '#/dag/' + (ep ? keyOf(ep.start) : today()); break;
      }
      case 'med-sheet': medSheet(el.dataset.date || today()); break;
      case 'med-take': await takeMed(id); break;
      case 'med-take-other': {
        const n = ($('#med-other-name') || {}).value || '';
        if (!n.trim()) { toast('Skriv navnet på præparatet.'); break; }
        await takeMed(null, n); break;
      }
      case 'intake-edit': intakeSheet(id); break;
      case 'intake-delete': {
        if (!confirm('Slet medicinregistreringen?')) break;
        await remove('intakes', id); closeSheet(); toast('Slettet.'); render(); break;
      }
      case 'choose': {
        const name = el.dataset.name; let v = el.dataset.value;
        if (name.startsWith('set:')) {
          const k = name.slice(4);
          await setSetting(k, v); applyLook(); render(); break;
        }
        if (!F) break;
        if (name === 'peakPain') v = Number(v);
        if (name.startsWith('factor:')) { const fid = name.slice(7); F.factors[fid] = F.factors[fid] === v ? undefined : v; }
        else if (name.startsWith('det:')) { const k = name.slice(4); F.details[k] = F.details[k] === v ? null : v; }
        else if (name === 'medsChoice' && v === 'list') { F.medsChoice = 'list'; render(); medSheet(F.key); break; }
        else { F[name] = F[name] === v ? null : v; if (name === 'headache') F.autoYes = false; }
        render(); break;
      }
      case 'toggle': {
        if (!F) break;
        const k = el.dataset.name.slice(4);
        const arr = F.details[k] || (F.details[k] = []);
        const i = arr.indexOf(el.dataset.value);
        if (i >= 0) arr.splice(i, 1); else arr.push(el.dataset.value);
        render(); break;
      }
      case 'reg-save': await saveRegistration(null); break;
      case 'reg-resolve': {
        const r = el.dataset.r;
        const key = F.key;
        closeSheet();
        if (r === 'keep-yes') { F.headache = 'yes'; render(); toast('"Ja" er valgt. Tryk Gem, når du er klar.'); }
        if (r === 'delete-eps') { await resolveDay(key, 'delete-eps'); await saveRegistration(null); }
        if (r === 'keep-meds') { F.medsChoice = 'list'; render(); toast('Medicinen beholdes. Tryk Gem, når du er klar.'); }
        if (r === 'delete-intakes') { await resolveDay(key, 'delete-intakes'); await saveRegistration(null); }
        break;
      }
      case 'day-resolve': {
        if (el.dataset.r.startsWith('delete') && !confirm('Slette registreringen? Det kan ikke fortrydes.')) break;
        await resolveDay(el.dataset.key, el.dataset.r); render(); break;
      }
      case 'cal-prev': case 'cal-next': {
        const f = L.parseKey(calMonth);
        calMonth = L.dateKey(new Date(f.getFullYear(), f.getMonth() + (act === 'cal-prev' ? -1 : 1), 1)); render(); break;
      }
      case 'ov-period': case 'rp-period': {
        const p = act === 'ov-period' ? ovPeriod : reportPeriod;
        p.kind = el.dataset.value; if (p.kind === 'month' && !p.month) p.month = today().slice(0, 7) + '-01'; render(); break;
      }
      case 'ov-period-prev': case 'ov-period-next': case 'rp-period-prev': case 'rp-period-next': {
        const p = act.startsWith('ov') ? ovPeriod : reportPeriod;
        const f = L.parseKey(p.month);
        p.month = L.dateKey(new Date(f.getFullYear(), f.getMonth() + (act.endsWith('prev') ? -1 : 1), 1)); render(); break;
      }
      case 'print': {
        const n = $('#doc-note'), nm = $('#doc-name');
        if (n) await setSetting('doctorNote', n.value.slice(0, 600));
        if (nm) await setSetting('reportName', nm.value.slice(0, 80));
        const r = $('#report'); if (r) r.innerHTML = reportHtml(periodKeys(reportPeriod));
        window.print(); break;
      }
      case 'factor-toggle': await toggleFactor(el.dataset.type); break;
      case 'factors-rest': {
        if (!F) break;
        activeFactorsOn(F.key).forEach((f) => { const tpl = factorTpl(f); if (!F.factors[f.id] && tpl.normal) F.factors[f.id] = tpl.normal; });
        render(); break;
      }
      case 'exp-prefill': expPrefill = { factorId: id, dir: el.dataset.dir }; location.hash = '#/moenstre/test'; render(); break;
      case 'exp-end': {
        if (!confirm('Afslut testen nu? Resultatet beregnes ud fra dagene indtil nu.')) break;
        const e = S.events.find((x) => x.id === id);
        const a = L.experimentAnalysis(e, today(), idx, null);
        await save('events', stamp(Object.assign({}, e, { length: Math.max(1, a.daysDone), endedEarly: true }))); render(); break;
      }
      case 'exp-delete': { if (!confirm('Slet testen? Dine daglige registreringer bevares.')) break; await remove('events', id); render(); break; }
      case 'exp-reverse': {
        const e = S.events.find((x) => x.id === id);
        if (await startExperiment(e.factorId, e.direction === 'up' ? 'down' : 'up', 'Tilbage: ' + e.title.charAt(0).toLowerCase() + e.title.slice(1), e.length > 21 ? 28 : 21)) render();
        break;
      }
      case 'med-archive': {
        const m = S.meds.find((x) => x.id === id);
        await save('meds', stamp(Object.assign({}, m, { archived: !m.archived }))); location.hash = '#/mere/medicin'; break;
      }
      case 'event-delete': { if (!confirm('Slet begivenheden?')) break; await remove('events', id); location.hash = '#/mere/begivenheder'; break; }
      case 'profile-delete': { if (!confirm('Slet oplysningen?')) break; await remove('profile', el.dataset.key); location.hash = '#/mere/baggrund'; break; }
      case 'rem-add': { const r = (setting('reminders', null) || [{ time: '20:00', text: 'Hvordan gik dagen?' }]).slice(0, 1); r.push({ time: '09:00', text: 'Registrér i går, hvis du ikke nåede det' }); await setSetting('reminders', r); render(); break; }
      case 'rem-remove': { const r = (setting('reminders', null) || []).slice(0, 1); await setSetting('reminders', r); render(); break; }
      case 'export': await exportBackup(); break;
      case 'import-merge': await doImport('merge'); break;
      case 'import-replace': await doImport('replace'); break;
      case 'import-cancel': pendingImport = null; $('#import-result').innerHTML = ''; break;
      case 'undo-import': await undoImport(); break;
      case 'demo-on': await switchDemo(true); break;
      case 'demo-off': await switchDemo(false); break;
      case 'demo-reset': await store.clearAll(DATA_STORES); await store.replaceAll(seedDemo(), DATA_STORES); await load(); toast('Eksempeldata er nulstillet.'); render(); break;
      case 'delete-all': {
        if (($('#del-confirm') || {}).value !== 'SLET') { toast('Skriv SLET for at bekræfte.'); break; }
        await store.clearAll(DATA_STORES.concat(['snapshots'])); await load(); applyLook(); toast('Alle data er slettet.'); location.hash = '#/idag'; break;
      }
      case 'sw-reload': if (swWaiting) swWaiting.postMessage('skipWaiting'); break;
      default: break;
    }
  }
  async function switchDemo(on) {
    const keep = { theme: settings.theme, textSize: settings.textSize, phone: settings.phone, region: settings.region };
    if (on) {
      sessionStorage.setItem('demo', '1');
      await openStore(true);
      if (!S.days.length) { await store.replaceAll(seedDemo(), DATA_STORES); await load(); }
    } else {
      sessionStorage.removeItem('demo');
      await openStore(false);
      await ensureDefaultFactors();
    }
    void keep;
    applyLook(); F = null; location.hash = '#/idag'; render();
  }

  document.addEventListener('submit', async (ev) => {
    const form = ev.target;
    ev.preventDefault();
    try {
      if (form.id === 'ep-form') await submitEpisode(form);
      else if (form.id === 'intake-form') await submitIntake(form);
      else if (form.id === 'med-form') await submitMed(form);
      else if (form.id === 'custom-factor-form') await submitCustomFactor(form);
      else if (form.id === 'exp-form') await submitExperiment(form);
      else if (form.id === 'event-form') await submitEvent(form);
      else if (form.id === 'profile-form') await submitProfile(form);
      else if (form.id === 'rem-form') await submitReminder(form, ev.submitter ? ev.submitter.value : 'ics');
    } catch (e) { console.error(e); }
  });
  document.addEventListener('input', (ev) => {
    const el = ev.target;
    if (el.dataset.field && F) {
      const k = el.dataset.field.slice(4);
      F.details[k] = el.type === 'checkbox' ? el.checked : el.value;
    }
  });
  document.addEventListener('change', async (ev) => {
    const el = ev.target;
    if (el.dataset.field && F && el.type === 'checkbox') { F.details[el.dataset.field.slice(4)] = el.checked; }
    if (el.dataset.setting) { await setSetting(el.dataset.setting, el.value.slice(0, 600)); const r = $('#report'); if (r) r.innerHTML = reportHtml(periodKeys(reportPeriod)); }
    if (el.id === 'import-file' && el.files && el.files[0]) await readImport(el.files[0]);
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });

  window.addEventListener('hashchange', () => {
    const p = parseRoute();
    if (p.tab !== 'registrer') F = null;
    closeSheet();
    render();
  });
  window.addEventListener('error', () => toast('Noget gik galt. Dine gemte data er ikke ændret.'));
  window.addEventListener('unhandledrejection', () => toast('Noget gik galt. Dine gemte data er ikke ændret.'));
  document.addEventListener('visibilitychange', () => {
    // Ny dag, mens appen var åben i baggrunden: genberegn.
    if (document.visibilityState === 'visible' && idx && idx.todayKey !== today()) { rebuild(); render(); }
  });

  /* ---------- Service worker ---------- */
  function registerSW() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
    navigator.serviceWorker.register('sw.js').then((reg) => {
      const showUpdate = (w) => {
        swWaiting = w;
        const b = $('#update');
        b.innerHTML = 'En ny version er klar. Dine data bevares. <button class="linkbtn" data-act="sw-reload">Opdatér nu</button>';
        b.hidden = false;
      };
      if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (!w) return;
        w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdate(w); });
      });
    }).catch(() => {});
    // Genindlæs kun, når en ny version overtager en tidligere – ikke ved allerførste besøg.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
  }

  /* ---------- Start ---------- */
  async function init() {
    try {
      await openStore(sessionStorage.getItem('demo') === '1');
    } catch (e) {
      main().innerHTML = '<div class="card"><h1>Lageret kan ikke åbnes</h1><p>' + esc(e && e.message ? e.message : 'Browseren tillader ikke lokal lagring.') + '</p><p>Er du i privat browsing, så åbn appen i et almindeligt vindue.</p></div>';
      return;
    }
    applyLook();
    try { await ensureDefaultFactors(); } catch (e) { console.error(e); }
    if (!location.hash) history.replaceState(null, '', '#/idag');
    render();
    registerSW();
  }
  window.__hovedpine = { get S() { return S; }, get idx() { return idx; }, L, reload: async () => { await load(); render(); } };
  init();
})();
