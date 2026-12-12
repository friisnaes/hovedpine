/* Hovedpinedagbog – beregningslogik.
   Rene funktioner uden DOM og uden lagring, så de kan testes i Node.
   Alle datoer er lokale kalenderdatoer på formen ÅÅÅÅ-MM-DD.
   Tidspunkter gemmes som ISO-tekst (UTC) og omregnes til lokal dato her. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HL = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FORMAT_VERSION = 1;
  const APP_ID = 'hovedpinedagbog';

  /* ---------- Datoer ---------- */
  const pad = (n) => String(n).padStart(2, '0');
  function dateKey(d) {
    const x = d instanceof Date ? d : new Date(d);
    return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate());
  }
  function parseKey(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d, 0, 0, 0, 0);
  }
  function addDays(key, n) {
    const d = parseKey(key);
    return dateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
  }
  function dayStart(key) { return parseKey(key); }
  function dayEnd(key) { return parseKey(addDays(key, 1)); } // eksklusiv
  function compareKeys(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function rangeKeys(from, to) {
    const out = [];
    if (compareKeys(from, to) > 0) return out;
    let k = from;
    let guard = 0;
    while (compareKeys(k, to) <= 0 && guard < 4000) { out.push(k); k = addDays(k, 1); guard++; }
    return out;
  }
  function isValidKey(k) {
    if (typeof k !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(k)) return false;
    return dateKey(parseKey(k)) === k;
  }
  function isValidIso(s) {
    return typeof s === 'string' && !isNaN(new Date(s).getTime());
  }
  function hoursBetween(a, b) { return (new Date(b) - new Date(a)) / 3600000; }

  /* ---------- Forløb (episoder) ----------
     status: 'ongoing' (i gang), 'ended' (sluttet, end kendt), 'endUnknown' (usikker på sluttid)
     confirmedUntil: seneste tidspunkt hun har bekræftet, at det stadig var i gang.
     Regel: kun bekræftede døgn tæller som sikre hovedpinedage. Et glemt forløb skaber
     derfor ikke ugevis af hovedpinedage; de efterfølgende døgn bliver 'usikre'. */
  function episodeCoverage(ep, todayKey) {
    const confirmed = [];
    const uncertain = [];
    if (!ep || !isValidIso(ep.start)) return { confirmed, uncertain, invalid: true };
    const startKey = dateKey(new Date(ep.start));
    if (ep.status === 'ended' && isValidIso(ep.end)) {
      const endMs = new Date(ep.end).getTime();
      if (endMs < new Date(ep.start).getTime()) return { confirmed: [startKey], uncertain, invalid: true };
      const lastKey = dateKey(new Date(Math.max(endMs - 1, new Date(ep.start).getTime())));
      return { confirmed: rangeKeys(startKey, lastKey), uncertain, invalid: false };
    }
    const cu = isValidIso(ep.confirmedUntil) ? ep.confirmedUntil : ep.start;
    const cuKey = compareKeys(dateKey(new Date(cu)), startKey) < 0 ? startKey : dateKey(new Date(cu));
    confirmed.push(...rangeKeys(startKey, cuKey));
    if (ep.status === 'ongoing' && todayKey && compareKeys(todayKey, cuKey) > 0) {
      uncertain.push(...rangeKeys(addDays(cuKey, 1), todayKey));
    }
    return { confirmed, uncertain, invalid: false };
  }

  function episodeDurationHours(ep) {
    if (ep && ep.status === 'ended' && isValidIso(ep.end) && isValidIso(ep.start)) {
      const h = hoursBetween(ep.start, ep.end);
      return h >= 0 ? h : null;
    }
    return null;
  }

  /* ---------- Indeks over data ---------- */
  function buildIndex(data, todayKey) {
    const idx = {
      days: new Map(),
      epByKey: new Map(), // key -> [{ep, kind:'confirmed'|'uncertain'}]
      intakesByKey: new Map(),
      medsById: new Map(),
      todayKey,
    };
    (data.days || []).forEach((d) => idx.days.set(d.date, d));
    (data.meds || []).forEach((m) => idx.medsById.set(m.id, m));
    (data.episodes || []).forEach((ep) => {
      const cov = episodeCoverage(ep, todayKey);
      cov.confirmed.forEach((k) => push(idx.epByKey, k, { ep, kind: 'confirmed' }));
      cov.uncertain.forEach((k) => push(idx.epByKey, k, { ep, kind: 'uncertain' }));
    });
    (data.intakes || []).forEach((it) => {
      if (!isValidIso(it.time)) return;
      push(idx.intakesByKey, dateKey(new Date(it.time)), it);
    });
    return idx;
  }
  function push(map, k, v) { if (!map.has(k)) map.set(k, []); map.get(k).push(v); }

  /* ---------- Afledt status for én kalenderdag ----------
     Hovedpine: 'yes' | 'no' (bekræftet hovedpinefri) | 'unknown' (svaret "ved ikke")
                | 'uncertain' (kun et ikke-bekræftet igangværende forløb) | 'missing'
     Medicin:   'yes' | 'none' | 'unknown' | 'missing'
     Et senere "nej" sletter aldrig en registreret hovedpine eller medicin:
     så bliver dagen 'yes' med conflict = true, indtil hun selv afklarer. */
  function deriveDay(key, idx) {
    const day = idx.days.get(key) || null;
    const eps = idx.epByKey.get(key) || [];
    const confirmedEps = eps.filter((e) => e.kind === 'confirmed').map((e) => e.ep);
    const uncertainEps = eps.filter((e) => e.kind === 'uncertain').map((e) => e.ep);
    const intakes = (idx.intakesByKey.get(key) || []).slice().sort((a, b) => a.time < b.time ? -1 : 1);

    let headache = 'missing';
    let headacheConflict = false;
    let startedAfterNo = false;
    const ans = day ? day.headache : null;
    if (ans === 'yes' || confirmedEps.length) {
      headache = 'yes';
      if (ans === 'no') {
        const answeredAt = day.headacheAt ? new Date(day.headacheAt).getTime() : null;
        confirmedEps.forEach((ep) => {
          const st = new Date(ep.start).getTime();
          if (answeredAt === null || st <= answeredAt) headacheConflict = true;
          else startedAfterNo = true;
        });
      }
    } else if (ans === 'no') headache = 'no';
    else if (ans === 'unknown') headache = uncertainEps.length ? 'uncertain' : 'unknown';
    else if (uncertainEps.length) headache = 'uncertain';

    let meds = 'missing';
    let medsConflict = false;
    let medsAfterNo = false;
    const mAns = day ? day.meds : null;
    if (intakes.length) {
      meds = 'yes';
      if (mAns === 'none') {
        const at = day.medsAt ? new Date(day.medsAt).getTime() : null;
        intakes.forEach((it) => {
          if (at === null || new Date(it.time).getTime() <= at) medsConflict = true;
          else medsAfterNo = true;
        });
      }
    } else if (mAns === 'none') meds = 'none';
    else if (mAns === 'unknown') meds = 'unknown';

    // Ny hovedpine vs. fortsættelse: en hovedpinedag, hvor et forløb, der begyndte før dagen, dækker den.
    const continuing = confirmedEps.some((ep) => dateKey(new Date(ep.start)) < key);
    const startsToday = confirmedEps.some((ep) => dateKey(new Date(ep.start)) === key);

    return {
      key, day, headache, headacheConflict, startedAfterNo, meds, medsConflict, medsAfterNo,
      intakes, confirmedEps, uncertainEps, continuing, startsToday,
      peakPain: day && Number.isInteger(day.peakPain) ? day.peakPain : null,
      impact: day && day.impact ? day.impact : null,
      migraineMark: !!(day && day.details && day.details.likeKnownMigraine === true),
      factors: (day && day.factors) || {},
    };
  }

  function deriveRange(keys, idx) {
    const m = new Map();
    keys.forEach((k) => m.set(k, deriveDay(k, idx)));
    return m;
  }

  /* ---------- Lægemiddelklasser (ICHD-3, afsnit 8.2) ----------
     Ikke-opioide analgetika (paracetamol, NSAID inkl. acetylsalicylsyre, andre) er ÉN klasse i ICHD-3. */
  const MED_CLASSES = {
    paracetamol: { label: 'Paracetamol', group: 'nonopioid' },
    nsaid: { label: 'NSAID (fx ibuprofen, naproxen, acetylsalicylsyre)', group: 'nonopioid' },
    triptan: { label: 'Triptan', group: 'triptan' },
    combination: { label: 'Kombinationspræparat (fx med koffein eller kodein)', group: 'combination' },
    opioid: { label: 'Opioid', group: 'opioid' },
    ergotamine: { label: 'Ergotamin', group: 'ergotamine' },
    other: { label: 'Andet', group: null },
    unknown: { label: 'Ved ikke', group: null },
  };
  const ICHD_GROUPS = {
    nonopioid: { label: 'Ikke-opioide smertestillende (paracetamol og NSAID samlet)', days: 15 },
    triptan: { label: 'Triptaner', days: 10 },
    combination: { label: 'Kombinationspræparater', days: 10 },
    opioid: { label: 'Opioider', days: 10 },
    ergotamine: { label: 'Ergotamin', days: 10 },
  };
  const ICHD_MIXED_DAYS = 10; // 8.2.6: samlet ≥10 dage, når ingen enkelt klasse er overforbrugt
  const ICHD_HEADACHE_DAYS = 15;

  function intakeClass(it, medsById) {
    const m = it.medId ? medsById.get(it.medId) : null;
    const cls = (m && m.cls) || it.cls || 'unknown';
    return MED_CLASSES[cls] ? cls : 'unknown';
  }
  function intakeName(it, medsById) {
    const m = it.medId ? medsById.get(it.medId) : null;
    return (m && m.name) || it.name || 'Ukendt præparat';
  }

  function medicationSummary(keys, derived, idx) {
    const allDays = new Set();
    const byGroup = {}; Object.keys(ICHD_GROUPS).forEach((g) => (byGroup[g] = new Set()));
    const unclassifiedDays = new Set();
    const byName = new Map();
    let answered = 0;
    keys.forEach((k) => {
      const dv = derived.get(k);
      if (dv.meds === 'yes' || dv.meds === 'none') answered++;
      dv.intakes.forEach((it) => {
        allDays.add(k);
        const cls = intakeClass(it, idx.medsById);
        const g = MED_CLASSES[cls].group;
        if (g) byGroup[g].add(k); else unclassifiedDays.add(k);
        const nm = intakeName(it, idx.medsById);
        if (!byName.has(nm)) byName.set(nm, { name: nm, cls, days: new Set(), intakes: 0 });
        const e = byName.get(nm); e.days.add(k); e.intakes++;
      });
    });
    const groups = Object.keys(ICHD_GROUPS).map((g) => ({ group: g, label: ICHD_GROUPS[g].label, days: byGroup[g].size, threshold: ICHD_GROUPS[g].days }));
    const classifiedDays = new Set(); Object.values(byGroup).forEach((s) => s.forEach((k) => classifiedDays.add(k)));
    return {
      medDays: allDays.size,
      answeredDays: answered,
      missingDays: keys.length - answered,
      groups,
      classifiedDays: classifiedDays.size,
      unclassifiedDays: unclassifiedDays.size,
      byName: Array.from(byName.values()).map((e) => ({ name: e.name, cls: e.cls, days: e.days.size, intakes: e.intakes })).sort((a, b) => b.days - a.days),
    };
  }

  /* ---------- Statistik for en periode ---------- */
  function median(arr) {
    if (!arr.length) return null;
    const s = arr.slice().sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function periodStats(keys, idx) {
    const derived = deriveRange(keys, idx);
    let yes = 0, no = 0, unknown = 0, uncertain = 0, missing = 0, conflicts = 0;
    let stopped = 0, limited = 0, impactMissing = 0, migraine = 0;
    const pains = [];
    const durations = { '<4h': 0, '4-24h': 0, '>24h': 0, ongoing: 0, unknown: 0, missing: 0 };
    keys.forEach((k) => {
      const d = derived.get(k);
      if (d.headacheConflict || d.medsConflict) conflicts++;
      switch (d.headache) {
        case 'yes': yes++; break;
        case 'no': no++; break;
        case 'unknown': unknown++; break;
        case 'uncertain': uncertain++; break;
        default: missing++;
      }
      if (d.headache === 'yes') {
        if (d.impact === 'stopped') stopped++;
        else if (d.impact === 'limited') limited++;
        else if (!d.impact) impactMissing++;
        if (d.peakPain !== null) pains.push(d.peakPain);
        if (d.migraineMark) migraine++;
        const dur = d.day && d.day.duration;
        if (dur && durations[dur] !== undefined) durations[dur]++;
        else {
          const ended = d.confirmedEps.map(episodeDurationHours).filter((h) => h !== null);
          if (ended.length) {
            const h = Math.max(...ended);
            durations[h < 4 ? '<4h' : h <= 24 ? '4-24h' : '>24h']++;
          } else durations.missing++;
        }
      }
    });
    return {
      keys, derived,
      days: keys.length,
      headacheDays: yes, freeDays: no, unknownDays: unknown, uncertainDays: uncertain, missingDays: missing,
      answeredDays: yes + no,
      conflicts,
      stoppedDays: stopped, limitedDays: limited, impactMissing,
      migraineDays: migraine,
      painMedian: median(pains), painCount: pains.length,
      painMax: pains.length ? Math.max(...pains) : null,
      durations,
      meds: medicationSummary(keys, derived, idx),
    };
  }

  /* Uge-for-uge (mandag–søndag) til udvikling over tid, altid med dækning. */
  function weekStart(key) {
    const d = parseKey(key);
    const dow = (d.getDay() + 6) % 7; // mandag = 0
    return addDays(key, -dow);
  }
  function isoWeek(key) {
    const d = parseKey(key);
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dayNum = (t.getUTCDay() + 6) % 7;
    t.setUTCDate(t.getUTCDate() - dayNum + 3);
    const firstThu = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
    return 1 + Math.round(((t - firstThu) / 86400000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
  }
  function weeklyRows(keys, idx) {
    const groups = new Map();
    keys.forEach((k) => push(groups, weekStart(k), k));
    return Array.from(groups.entries()).map(([ws, ks]) => {
      const s = periodStats(ks, idx);
      return { weekStart: ws, week: isoWeek(ws), days: ks.length, headacheDays: s.headacheDays, answeredDays: s.answeredDays, missingDays: s.missingDays + s.unknownDays + s.uncertainDays, medDays: s.meds.medDays, painMedian: s.painMedian };
    });
  }

  /* ---------- Personlige observationsfaktorer ----------
     Sammenligning (version 1), fastlagt på forhånd:
     - Udfald: NY hovedpine på dag D = D er hovedpinedag og er ikke en fortsættelse af et forløb fra dagen før.
     - Sammenlignelige dage: D-1 er bekræftet hovedpinefri ('no'), og D har svar (ja/nej).
       (Dage efter en hovedpinedag udelades, fordi man ikke kan skelne ny hovedpine fra fortsættelse.)
     - Faktorværdi: for natlige faktorer (søvn) værdien registreret på D (natten op til D);
       for dagsfaktorer værdien fra D-1, så faktoren ligger FØR udfaldet i tid.
     - Manglende eller "ved ikke" for faktoren: dagen udelades og tælles som manglende.
     - Kun dage efter faktorens aktiveringsdato bruges. */
  /* En faktor kan slås til og fra flere gange. periods: [{from, to}] hvor 'to' er eksklusiv (null = aktiv).
     Ældre poster med activatedOn/deactivatedOn omsættes automatisk. */
  function factorPeriods(f) {
    if (Array.isArray(f.periods) && f.periods.length) return f.periods;
    if (f.activatedOn) return [{ from: f.activatedOn, to: f.deactivatedOn || null }];
    return [];
  }
  function factorActiveOn(f, key) {
    return factorPeriods(f).some((p) => compareKeys(p.from, key) <= 0 && (!p.to || compareKeys(key, p.to) < 0));
  }
  function factorFirstDay(f) {
    const ps = factorPeriods(f);
    return ps.length ? ps.map((p) => p.from).sort()[0] : null;
  }
  function factorValueForOutcome(factor, outcomeKey, idx) {
    const lag = factor.lag || 0;
    const fk = addDays(outcomeKey, -lag);
    if (!factorActiveOn(factor, fk)) return { status: 'notCollected', fk };
    const day = idx.days.get(fk);
    const v = day && day.factors ? day.factors[factor.id] : undefined;
    if (v === undefined || v === null || v === '') return { status: 'missing', fk };
    if (v === 'unknown') return { status: 'unknown', fk };
    return { status: 'ok', value: v, fk };
  }

  function factorComparison(factor, keys, idx) {
    const res = {
      lag: factor.lag || 0,
      groupA: { label: factor.groupALabel, values: factor.groupA, n: 0, newHeadache: 0, keys: [] },
      groupB: { label: factor.groupBLabel, values: factor.groupB, n: 0, newHeadache: 0, keys: [] },
      excluded: { notCollected: 0, factorMissing: 0, factorUnknown: 0, previousNotFree: 0, outcomeMissing: 0, otherValue: 0 },
      considered: 0,
    };
    keys.forEach((k) => {
      res.considered++;
      const fv = factorValueForOutcome(factor, k, idx);
      if (fv.status === 'notCollected') { res.excluded.notCollected++; return; }
      const prev = deriveDay(addDays(k, -1), idx);
      if (prev.headache !== 'no') { res.excluded.previousNotFree++; return; }
      const cur = deriveDay(k, idx);
      if (cur.headache !== 'yes' && cur.headache !== 'no') { res.excluded.outcomeMissing++; return; }
      if (fv.status === 'missing') { res.excluded.factorMissing++; return; }
      if (fv.status === 'unknown') { res.excluded.factorUnknown++; return; }
      const isNew = cur.headache === 'yes' && !cur.continuing;
      let g = null;
      if (factor.groupA.includes(fv.value)) g = res.groupA;
      else if (factor.groupB.includes(fv.value)) g = res.groupB;
      if (!g) { res.excluded.otherValue++; return; }
      g.n++; g.keys.push(k);
      if (isNew) g.newHeadache++;
    });
    const totalNew = res.groupA.newHeadache + res.groupB.newHeadache;
    res.enough = res.groupA.n >= MIN_GROUP && res.groupB.n >= MIN_GROUP && totalNew >= MIN_EVENTS;
    res.minGroup = MIN_GROUP; res.minEvents = MIN_EVENTS;
    return res;
  }
  const MIN_GROUP = 5;
  const MIN_EVENTS = 3;

  /* ---------- Statistik til mønstre over lang tid ----------
     Fishers eksakte test (tosidet) for to andele, og Benjamini–Hochberg-korrektion,
     fordi mange faktorer testes på én gang (ellers dukker tilfældige "fund" op). */
  const lfCache = [0];
  function logFact(n) {
    for (let i = lfCache.length; i <= n; i++) lfCache[i] = lfCache[i - 1] + Math.log(i);
    return lfCache[n];
  }
  function fisherExact(kA, nA, kB, nB) {
    const a = kA, b = nA - kA, c = kB, d = nB - kB;
    const r1 = a + b, r2 = c + d, c1 = a + c, n = r1 + r2;
    if (n === 0 || r1 === 0 || r2 === 0 || c1 === 0 || c1 === n) return 1;
    const lp = (x) => logFact(r1) + logFact(r2) + logFact(c1) + logFact(n - c1) - logFact(n) - logFact(x) - logFact(r1 - x) - logFact(c1 - x) - logFact(r2 - c1 + x);
    const pObs = lp(a);
    let p = 0;
    for (let x = Math.max(0, c1 - r2); x <= Math.min(r1, c1); x++) {
      const v = lp(x);
      if (v <= pObs + 1e-7) p += Math.exp(v);
    }
    return Math.min(1, p);
  }
  function bhAdjust(ps) {
    const m = ps.length;
    const order = ps.map((p, i) => [p, i]).sort((x, y) => x[0] - y[0]);
    const q = new Array(m);
    let min = 1;
    for (let r = m - 1; r >= 0; r--) {
      const [p, i] = order[r];
      min = Math.min(min, (p * m) / (r + 1));
      q[i] = min;
    }
    return q;
  }
  const PATTERN = { MIN_GROUP: 8, MIN_EVENTS: 5, Q_CLEAR: 0.1, P_POSSIBLE: 0.2 };

  /* Alle faktorer og deres sammenligninger på én gang.
     factorsWithTpl: [{ factor, tpl }] hvor tpl.contrasts = [{key, a:[..], b:[..], aLabel, bLabel}] og tpl.lag.
     Klassifikation pr. sammenligning:
       'few'      – for få sammenlignelige dage eller nye hovedpiner
       'clear'    – forskel, der holder efter korrektion for mange test (q ≤ 0,10)
       'possible' – mulig forskel (p < 0,20) – værd at teste
       'none'     – ingen tydelig forskel
     Retning: 'worse' = flere nye hovedpiner i gruppe A; 'better' = færre. */
  function patternAnalysis(factorsWithTpl, keys, idx) {
    const rows = [];
    factorsWithTpl.forEach(({ factor, tpl }) => {
      tpl.contrasts.forEach((ct) => {
        const r = factorComparison(Object.assign({}, factor, { lag: tpl.lag, groupA: ct.a, groupB: ct.b, groupALabel: ct.aLabel, groupBLabel: ct.bLabel }), keys, idx);
        const A = r.groupA, B = r.groupB;
        const enough = A.n >= PATTERN.MIN_GROUP && B.n >= PATTERN.MIN_GROUP && A.newHeadache + B.newHeadache >= PATTERN.MIN_EVENTS;
        const rateA = A.n ? A.newHeadache / A.n : null, rateB = B.n ? B.newHeadache / B.n : null;
        rows.push({
          factorId: factor.id, factorName: factor.name, contrast: ct.key, aLabel: ct.aLabel, bLabel: ct.bLabel,
          nA: A.n, kA: A.newHeadache, nB: B.n, kB: B.newHeadache, rateA, rateB,
          direction: rateA === null || rateB === null || rateA === rateB ? 'same' : rateA > rateB ? 'worse' : 'better',
          enough, p: enough ? fisherExact(A.newHeadache, A.n, B.newHeadache, B.n) : null, q: null, cls: 'few', excluded: r.excluded,
        });
      });
    });
    const tested = rows.filter((r) => r.enough);
    const qs = bhAdjust(tested.map((r) => r.p));
    tested.forEach((r, i) => {
      r.q = qs[i];
      r.cls = r.direction === 'same' ? 'none' : r.q <= PATTERN.Q_CLEAR ? 'clear' : r.p < PATTERN.P_POSSIBLE ? 'possible' : 'none';
    });
    return { rows, tests: tested.length };
  }

  /* Test en ændring: samme antal dage før og under. Kun beskrivende, med dækning og fordeling af faktorens svar. */
  function experimentAnalysis(exp, todayKey, idx, factor) {
    const len = exp.length || 28;
    const plannedEnd = addDays(exp.date, len - 1);
    const end = compareKeys(plannedEnd, todayKey) > 0 ? todayKey : plannedEnd;
    const during = compareKeys(end, exp.date) >= 0 ? rangeKeys(exp.date, end) : [];
    const before = during.length ? rangeKeys(addDays(exp.date, -during.length), addDays(exp.date, -1)) : [];
    const sum = (ks) => {
      const st = periodStats(ks, idx);
      const dist = {};
      if (factor) ks.forEach((k) => { const d = idx.days.get(k); const v = d && d.factors ? d.factors[factor.id] : undefined; if (v !== undefined && v !== null && v !== '') dist[v] = (dist[v] || 0) + 1; });
      return { from: ks[0], to: ks[ks.length - 1], days: ks.length, headacheDays: st.headacheDays, answeredDays: st.answeredDays, missingDays: ks.length - st.answeredDays, medDays: st.meds.medDays, painMedian: st.painMedian, factorDist: dist };
    };
    const b = sum(before), d = sum(during);
    const p = b.answeredDays && d.answeredDays ? fisherExact(d.headacheDays, d.answeredDays, b.headacheDays, b.answeredDays) : null;
    return { daysDone: during.length, length: len, finished: compareKeys(todayKey, plannedEnd) > 0 || !!exp.endedEarly, plannedEnd, before: b, during: d, p };
  }

  /* Før/efter en dateret ændring: kun beskrivende, samme længde før og efter, med dækning. */
  function beforeAfter(changeKey, todayKey, idx, maxDays) {
    const span = maxDays || 28;
    const afterEnd = (() => { const e = addDays(changeKey, span - 1); return compareKeys(e, todayKey) > 0 ? todayKey : e; })();
    const afterKeys = rangeKeys(changeKey, afterEnd);
    const n = afterKeys.length;
    const beforeKeys = n ? rangeKeys(addDays(changeKey, -n), addDays(changeKey, -1)) : [];
    const b = periodStats(beforeKeys, idx);
    const a = periodStats(afterKeys, idx);
    return {
      length: n,
      before: { from: beforeKeys[0], to: beforeKeys[beforeKeys.length - 1], headacheDays: b.headacheDays, answeredDays: b.answeredDays, missingDays: b.days - b.answeredDays, medDays: b.meds.medDays },
      after: { from: afterKeys[0], to: afterKeys[afterKeys.length - 1], headacheDays: a.headacheDays, answeredDays: a.answeredDays, missingDays: a.days - a.answeredDays, medDays: a.meds.medDays },
    };
  }

  /* ---------- Kalenderpåmindelse (.ics) ---------- */
  const VTIMEZONE_CPH = [
    'BEGIN:VTIMEZONE', 'TZID:Europe/Copenhagen',
    'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST',
    'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET',
    'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
    'END:VTIMEZONE',
  ];
  function icsEscape(s) {
    return String(s).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
  }
  function foldLine(line) {
    // RFC 5545: højst 75 oktetter pr. linje; fortsættelseslinjer starter med mellemrum.
    const enc = new TextEncoder();
    if (enc.encode(line).length <= 75) return line;
    const parts = [];
    let cur = '';
    for (const ch of line) {
      const limit = parts.length === 0 ? 75 : 74;
      if (enc.encode(cur + ch).length > limit) { parts.push(cur); cur = ch; }
      else cur += ch;
    }
    parts.push(cur);
    return parts.join('\r\n ');
  }
  function utcStamp(d) {
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z';
  }
  function buildICS(opts) {
    const reminders = opts.reminders; // [{time:'20:00', text:'Hvordan gik dagen?'}]
    const now = opts.now || new Date();
    const startKey = opts.startKey || dateKey(now);
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hovedpinedagbog//DA', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', ...VTIMEZONE_CPH];
    reminders.slice(0, 2).forEach((r, i) => {
      const [hh, mm] = r.time.split(':').map(Number);
      const dt = startKey.replace(/-/g, '') + 'T' + pad(hh) + pad(mm) + '00';
      const text = r.text || 'Hvordan gik dagen?';
      lines.push(
        'BEGIN:VEVENT',
        'UID:hovedpinedagbog-' + (opts.uidSeed || now.getTime()) + '-' + i + '@lokal',
        'DTSTAMP:' + utcStamp(now),
        'DTSTART;TZID=Europe/Copenhagen:' + dt,
        'DURATION:PT5M',
        'RRULE:FREQ=DAILY',
        'SUMMARY:' + icsEscape(text),
        'DESCRIPTION:' + icsEscape('Åbn hovedpinedagbogen og registrér dagen.' + (opts.url ? '\n' + opts.url : '')),
        ...(opts.url ? ['URL:' + opts.url] : []),
        'TRANSP:TRANSPARENT',
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEscape(text), 'TRIGGER:PT0M', 'END:VALARM',
        'END:VEVENT'
      );
    });
    lines.push('END:VCALENDAR');
    return lines.map(foldLine).join('\r\n') + '\r\n';
  }
  function googleCalendarUrl(opts) {
    const [hh, mm] = opts.time.split(':').map(Number);
    const k = (opts.startKey || dateKey(new Date())).replace(/-/g, '');
    const start = k + 'T' + pad(hh) + pad(mm) + '00';
    const endMin = hh * 60 + mm + 5;
    const end = k + 'T' + pad(Math.floor(endMin / 60) % 24) + pad(endMin % 60) + '00';
    const p = new URLSearchParams({
      action: 'TEMPLATE', text: opts.text || 'Hvordan gik dagen?',
      dates: start + '/' + end, ctz: 'Europe/Copenhagen', recur: 'RRULE:FREQ=DAILY',
      details: 'Åbn hovedpinedagbogen og registrér dagen.' + (opts.url ? '\n' + opts.url : ''),
    });
    return 'https://calendar.google.com/calendar/render?' + p.toString();
  }

  /* ---------- Backup: validering og fletning ---------- */
  const STORES = ['days', 'episodes', 'intakes', 'meds', 'factors', 'events', 'profile', 'settings'];
  const ENUMS = {
    headache: ['yes', 'no', 'unknown', null],
    meds: ['none', 'unknown', null],
    impact: ['normal', 'limited', 'stopped', null],
    duration: ['<4h', '4-24h', '>24h', 'ongoing', 'unknown', null],
    epStatus: ['ongoing', 'ended', 'endUnknown'],
  };
  function validateBackup(obj) {
    const errors = [];
    if (!obj || typeof obj !== 'object') return { ok: false, errors: ['Filen er ikke en gyldig datafil.'] };
    if (obj.app !== APP_ID) errors.push('Filen er ikke en backup fra hovedpinedagbogen.');
    if (!Number.isInteger(obj.format)) errors.push('Filen mangler versionsnummer.');
    else if (obj.format > FORMAT_VERSION) errors.push('Filen er lavet af en nyere version af appen (version ' + obj.format + '). Opdatér appen først.');
    if (!obj.data || typeof obj.data !== 'object') errors.push('Filen indeholder ingen data.');
    if (errors.length) return { ok: false, errors };
    const d = obj.data;
    STORES.forEach((s) => {
      if (d[s] !== undefined && !Array.isArray(d[s])) errors.push('Afsnittet "' + s + '" har forkert form.');
    });
    if (errors.length) return { ok: false, errors };
    const seen = {};
    const chk = (cond, msg) => { if (!cond && errors.length < 20) errors.push(msg); };
    (d.days || []).forEach((r, i) => {
      chk(r && isValidKey(r.date), 'Dag nr. ' + (i + 1) + ' har en ugyldig dato.');
      if (!r) return;
      chk(ENUMS.headache.includes(r.headache === undefined ? null : r.headache), 'Dagen ' + r.date + ' har en ugyldig hovedpineværdi.');
      chk(ENUMS.meds.includes(r.meds === undefined ? null : r.meds), 'Dagen ' + r.date + ' har en ugyldig medicinværdi.');
      chk(r.peakPain === undefined || r.peakPain === null || (Number.isInteger(r.peakPain) && r.peakPain >= 0 && r.peakPain <= 10), 'Dagen ' + r.date + ' har en smerteværdi uden for 0–10.');
      chk(ENUMS.impact.includes(r.impact === undefined ? null : r.impact), 'Dagen ' + r.date + ' har en ugyldig påvirkning.');
      chk(ENUMS.duration.includes(r.duration === undefined ? null : r.duration), 'Dagen ' + r.date + ' har en ugyldig varighed.');
    });
    ['episodes', 'intakes', 'meds', 'factors', 'events'].forEach((s) => {
      seen[s] = new Set();
      (d[s] || []).forEach((r, i) => {
        chk(r && typeof r.id === 'string' && r.id.length > 0, 'Post nr. ' + (i + 1) + ' i "' + s + '" mangler id.');
        if (r && r.id) { chk(!seen[s].has(r.id), 'Id ' + r.id + ' findes to gange i "' + s + '".'); seen[s].add(r.id); }
      });
    });
    const dayDates = new Set();
    (d.days || []).forEach((r) => { if (r && r.date) { chk(!dayDates.has(r.date), 'Datoen ' + r.date + ' findes to gange.'); dayDates.add(r.date); } });
    (d.episodes || []).forEach((r) => {
      if (!r) return;
      chk(isValidIso(r.start), 'Et forløb har et ugyldigt starttidspunkt.');
      chk(ENUMS.epStatus.includes(r.status), 'Et forløb har en ugyldig status.');
      chk(r.end === undefined || r.end === null || isValidIso(r.end), 'Et forløb har et ugyldigt sluttidspunkt.');
    });
    (d.intakes || []).forEach((r) => { if (r) chk(isValidIso(r.time), 'En medicinregistrering har et ugyldigt tidspunkt.'); });
    (d.factors || []).forEach((r) => { if (r) chk(factorPeriods(r).length > 0 && factorPeriods(r).every((p) => isValidKey(p.from) && (!p.to || isValidKey(p.to))), 'En faktor mangler en gyldig startdato.'); });
    (d.events || []).forEach((r) => { if (r) chk(isValidKey(r.date), 'En begivenhed har en ugyldig dato.'); });
    if (errors.length) return { ok: false, errors };
    const summary = {};
    STORES.forEach((s) => (summary[s] = (d[s] || []).length));
    return { ok: true, errors: [], summary, exportedAt: obj.exportedAt || null, format: obj.format };
  }

  function keyOf(store, r) {
    if (store === 'days') return r.date;
    if (store === 'profile' || store === 'settings') return r.key;
    return r.id;
  }
  /* Flet: poster identificeres ved id (dage ved dato). Findes posten begge steder,
     beholdes den med senest updatedAt. Gentagen import giver derfor ingen dubletter. */
  function mergePlan(current, incoming) {
    const plan = { add: {}, update: {}, same: {}, result: {} };
    STORES.forEach((s) => {
      const cur = new Map((current[s] || []).map((r) => [keyOf(s, r), r]));
      plan.add[s] = 0; plan.update[s] = 0; plan.same[s] = 0;
      (incoming[s] || []).forEach((r) => {
        const k = keyOf(s, r);
        if (k === undefined || k === null) return;
        if (!cur.has(k)) { cur.set(k, r); plan.add[s]++; return; }
        const c = cur.get(k);
        const cu = c.updatedAt || '';
        const iu = r.updatedAt || '';
        if (JSON.stringify(c) === JSON.stringify(r)) plan.same[s]++;
        else if (iu > cu) { cur.set(k, r); plan.update[s]++; }
        else plan.same[s]++;
      });
      plan.result[s] = Array.from(cur.values());
    });
    return plan;
  }

  function makeBackup(data, now) {
    const out = { app: APP_ID, format: FORMAT_VERSION, exportedAt: (now || new Date()).toISOString(), data: {} };
    STORES.forEach((s) => (out.data[s] = data[s] || []));
    return out;
  }

  /* ---------- Tekst ---------- */
  const MONTHS = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
  const WEEKDAYS = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];
  function fmtDate(key, withWeekday) {
    const d = parseKey(key);
    const s = d.getDate() + '. ' + MONTHS[d.getMonth()];
    return withWeekday ? cap(WEEKDAYS[d.getDay()]) + ' ' + s : s;
  }
  function fmtDateShort(key) { const d = parseKey(key); return d.getDate() + '.' + (d.getMonth() + 1) + '.' + d.getFullYear(); }
  function fmtTime(iso) { const d = new Date(iso); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function fmtHours(h) {
    if (h === null || h === undefined) return '';
    const tot = Math.round(h * 60);
    const hh = Math.floor(tot / 60), mm = tot % 60;
    if (hh === 0) return mm + ' min';
    return hh + ' t' + (mm ? ' ' + mm + ' min' : '');
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  return {
    FORMAT_VERSION, APP_ID, STORES, MED_CLASSES, ICHD_GROUPS, ICHD_MIXED_DAYS, ICHD_HEADACHE_DAYS, MIN_GROUP, MIN_EVENTS, MONTHS, WEEKDAYS,
    dateKey, parseKey, addDays, dayStart, dayEnd, rangeKeys, compareKeys, isValidKey, isValidIso, hoursBetween,
    episodeCoverage, episodeDurationHours, buildIndex, deriveDay, deriveRange,
    intakeClass, intakeName, medicationSummary, periodStats, weeklyRows, weekStart, isoWeek, median,
    factorPeriods, factorActiveOn, factorFirstDay, factorValueForOutcome, factorComparison, beforeAfter,
    fisherExact, bhAdjust, patternAnalysis, experimentAnalysis, PATTERN,
    buildICS, googleCalendarUrl, foldLine,
    validateBackup, mergePlan, makeBackup,
    fmtDate, fmtDateShort, fmtTime, fmtHours, plural, cap, pad,
  };
});
