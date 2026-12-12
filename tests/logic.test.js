/* Tests af beregningslogikken. Kør:  TZ=Europe/Copenhagen node --test tests/  */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../logic.js');

const at = (key, hhmm) => { const [h, m] = hhmm.split(':').map(Number); const d = L.parseKey(key); d.setHours(h, m, 0, 0); return d.toISOString(); };
const idxOf = (data, todayKey) => L.buildIndex(Object.assign({ days: [], episodes: [], intakes: [], meds: [], factors: [] }, data), todayKey || '2026-12-12');
const day = (date, o) => Object.assign({ date, headache: null, meds: null, factors: {}, details: {} }, o);

test('tidszone er Europe/Copenhagen under test', () => {
  assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, 'Europe/Copenhagen');
});

test('manglende registrering er ikke det samme som en hovedpinefri dag', () => {
  const idx = idxOf({ days: [day('2026-12-01', { headache: 'no', headacheAt: at('2026-12-01', '20:00') })] });
  assert.equal(L.deriveDay('2026-12-01', idx).headache, 'no');
  assert.equal(L.deriveDay('2026-12-02', idx).headache, 'missing');
  const st = L.periodStats(['2026-12-01', '2026-12-02'], idx);
  assert.equal(st.freeDays, 1); assert.equal(st.missingDays, 1); assert.equal(st.answeredDays, 1);
});

test('delvist registreret dag: hovedpine registreret, medicin ikke', () => {
  const idx = idxOf({ episodes: [{ id: 'e1', start: at('2026-12-03', '08:00'), status: 'ended', end: at('2026-12-03', '12:00') }] });
  const d = L.deriveDay('2026-12-03', idx);
  assert.equal(d.headache, 'yes');
  assert.equal(d.meds, 'missing');
  const st = L.periodStats(['2026-12-03'], idx);
  assert.equal(st.meds.answeredDays, 0);
  assert.equal(st.meds.missingDays, 1);
});

test('senere "nej" efter registreret anfald: dagen er hovedpinedag og markeres som modstrid', () => {
  const idx = idxOf({
    episodes: [{ id: 'e1', start: at('2026-12-04', '07:30'), status: 'ended', end: at('2026-12-04', '10:00') }],
    days: [day('2026-12-04', { headache: 'no', headacheAt: at('2026-12-04', '20:00') })],
  });
  const d = L.deriveDay('2026-12-04', idx);
  assert.equal(d.headache, 'yes');
  assert.equal(d.headacheConflict, true);
});

test('"nej" om morgenen og hovedpine senere samme dag: opdateres uden modstrid', () => {
  const idx = idxOf({
    episodes: [{ id: 'e1', start: at('2026-12-05', '15:00'), status: 'ongoing', confirmedUntil: at('2026-12-05', '15:00') }],
    days: [day('2026-12-05', { headache: 'no', headacheAt: at('2026-12-05', '09:00') })],
  }, '2026-12-05');
  const d = L.deriveDay('2026-12-05', idx);
  assert.equal(d.headache, 'yes');
  assert.equal(d.headacheConflict, false);
  assert.equal(d.startedAfterNo, true);
});

test('senere "ingen medicin" efter registreret medicin: medicindag + modstrid; medicin efter "ingen": ingen modstrid', () => {
  const idx = idxOf({
    intakes: [{ id: 'i1', name: 'X', time: at('2026-12-06', '09:00') }, { id: 'i2', name: 'Y', time: at('2026-12-07', '18:00') }],
    days: [day('2026-12-06', { meds: 'none', medsAt: at('2026-12-06', '21:00') }), day('2026-12-07', { meds: 'none', medsAt: at('2026-12-07', '10:00') })],
  });
  const a = L.deriveDay('2026-12-06', idx), b = L.deriveDay('2026-12-07', idx);
  assert.equal(a.meds, 'yes'); assert.equal(a.medsConflict, true);
  assert.equal(b.meds, 'yes'); assert.equal(b.medsConflict, false); assert.equal(b.medsAfterNo, true);
});

test('flere registreringer og flere præparater samme dag giver én medicindag', () => {
  const meds = [
    { id: 'p', name: 'Panodil', cls: 'paracetamol' }, { id: 'n', name: 'Ipren', cls: 'nsaid' },
    { id: 't', name: 'Sumatriptan', cls: 'triptan' }, { id: 'u', name: 'Noget nyt', cls: 'unknown' },
  ];
  const k = '2026-12-08';
  const intakes = [
    { id: '1', medId: 'p', time: at(k, '08:00') }, { id: '2', medId: 'p', time: at(k, '14:00') },
    { id: '3', medId: 'n', time: at(k, '16:00') }, { id: '4', medId: 't', time: at(k, '17:00') },
    { id: '5', medId: 'u', time: at('2026-12-09', '10:00') },
  ];
  const idx = idxOf({ meds, intakes });
  const st = L.periodStats([k, '2026-12-09'], idx);
  assert.equal(st.meds.medDays, 2);
  const g = Object.fromEntries(st.meds.groups.map((x) => [x.group, x.days]));
  assert.equal(g.nonopioid, 1, 'paracetamol + NSAID samme dag = 1 dag i den samlede klasse');
  assert.equal(g.triptan, 1);
  assert.equal(st.meds.unclassifiedDays, 1, 'ukendt præparat registreres, men gættes ikke i en klasse');
  const pan = st.meds.byName.find((x) => x.name === 'Panodil');
  assert.equal(pan.days, 1); assert.equal(pan.intakes, 2);
});

test('forløb hen over midnat giver to hovedpinedage; dag 2 er fortsættelse', () => {
  const idx = idxOf({ episodes: [{ id: 'e', start: at('2026-11-20', '22:00'), status: 'ended', end: at('2026-11-21', '06:00') }] });
  const a = L.deriveDay('2026-11-20', idx), b = L.deriveDay('2026-11-21', idx);
  assert.equal(a.headache, 'yes'); assert.equal(b.headache, 'yes');
  assert.equal(a.continuing, false); assert.equal(b.continuing, true);
  assert.equal(L.periodStats(['2026-11-20', '2026-11-21'], idx).headacheDays, 2);
});

test('forløb, der slutter præcis ved midnat, tæller ikke den næste dag', () => {
  const idx = idxOf({ episodes: [{ id: 'e', start: at('2026-11-20', '20:00'), status: 'ended', end: at('2026-11-21', '00:00') }] });
  assert.equal(L.deriveDay('2026-11-21', idx).headache, 'missing');
});

test('glemt afslutning skaber ikke ugevis af sikre hovedpinedage', () => {
  const idx = idxOf({ episodes: [{ id: 'e', start: at('2026-12-01', '10:00'), status: 'ongoing', confirmedUntil: at('2026-12-01', '10:00') }] }, '2026-12-12');
  const keys = L.rangeKeys('2026-12-01', '2026-12-12');
  const st = L.periodStats(keys, idx);
  assert.equal(st.headacheDays, 1);
  assert.equal(st.uncertainDays, 11);
  assert.equal(st.answeredDays, 1);
});

test('"fortsætter" bekræfter dagene frem til bekræftelsen', () => {
  const idx = idxOf({ episodes: [{ id: 'e', start: at('2026-12-01', '10:00'), status: 'ongoing', confirmedUntil: at('2026-12-03', '09:00') }] }, '2026-12-05');
  const st = L.periodStats(L.rangeKeys('2026-12-01', '2026-12-05'), idx);
  assert.equal(st.headacheDays, 3); assert.equal(st.uncertainDays, 2);
});

test('"usikker på sluttid" tæller kun bekræftede dage', () => {
  const idx = idxOf({ episodes: [{ id: 'e', start: at('2026-12-01', '10:00'), status: 'endUnknown', confirmedUntil: at('2026-12-01', '10:00') }] }, '2026-12-05');
  const st = L.periodStats(L.rangeKeys('2026-12-01', '2026-12-05'), idx);
  assert.equal(st.headacheDays, 1); assert.equal(st.uncertainDays, 0); assert.equal(st.missingDays, 4);
});

test('redigering af forløb giver korrekt genberegning', () => {
  const ep = { id: 'e', start: at('2026-12-01', '10:00'), status: 'ended', end: at('2026-12-01', '18:00') };
  let st = L.periodStats(L.rangeKeys('2026-12-01', '2026-12-03'), idxOf({ episodes: [ep] }));
  assert.equal(st.headacheDays, 1);
  const edited = Object.assign({}, ep, { end: at('2026-12-03', '08:00') });
  st = L.periodStats(L.rangeKeys('2026-12-01', '2026-12-03'), idxOf({ episodes: [edited] }));
  assert.equal(st.headacheDays, 3);
  assert.equal(L.episodeDurationHours(edited), 46);
});

test('lokal dato og sommertid (forår og efterår 2026)', () => {
  // 29. marts 2026: klokken springer fra 02:00 til 03:00.
  assert.equal(L.addDays('2026-03-28', 1), '2026-03-29');
  assert.equal(L.addDays('2026-03-29', 1), '2026-03-30');
  assert.equal(L.rangeKeys('2026-03-27', '2026-03-31').length, 5);
  assert.equal(L.dateKey(new Date('2026-03-28T23:30:00Z')), '2026-03-29'); // 00:30 dansk vintertid
  assert.equal(L.dateKey(new Date('2026-10-24T22:30:00Z')), '2026-10-25'); // 00:30 dansk sommertid
  assert.equal(L.rangeKeys('2026-10-24', '2026-10-27').length, 4);
  // Forløb hen over efterårets skift: 22:00 til 06:00 = 9 timer (en ekstra time om natten).
  const ep = { id: 'e', start: at('2026-10-24', '22:00'), status: 'ended', end: at('2026-10-25', '06:00') };
  assert.equal(L.episodeDurationHours(ep), 9);
  const idx = idxOf({ episodes: [ep] });
  assert.equal(L.periodStats(['2026-10-24', '2026-10-25', '2026-10-26'], idx).headacheDays, 2);
  // Uge-start over skift
  assert.equal(L.weekStart('2026-03-29'), '2026-03-23');
  assert.equal(L.isoWeek('2026-12-12'), 50);
  assert.equal(L.isoWeek('2027-01-01'), 53);
});

test('ingen opskalering: tal og nævnere', () => {
  const days = [];
  const keys = L.rangeKeys('2026-11-01', '2026-11-28');
  keys.forEach((k, i) => {
    if (i < 4) return; // 4 mangler
    days.push(day(k, { headache: i % 3 === 0 ? 'yes' : 'no', headacheAt: at(k, '21:00') }));
  });
  const st = L.periodStats(keys, idxOf({ days }));
  assert.equal(st.days, 28); assert.equal(st.missingDays, 4); assert.equal(st.answeredDays, 24);
  assert.equal(st.headacheDays, keys.slice(4).filter((_, j) => (j + 4) % 3 === 0).length);
});

/* Regneeksemplet fra "Om appen" (præcis samme data bruges i brugerfladetesten):
   20 dage. 12 sammenlignelige: 5 med under 6 timers søvn (ny hovedpine 3),
   7 med 6–8 timers søvn (ny hovedpine 2). 8 udelades: 6 fordi dagen før havde hovedpine
   eller manglede svar, 2 fordi søvn var "ved ikke". */
const EXAMPLE = [
  ['no', '6to8'], ['yes', 'lt6'], ['no', '6to8'], ['yes', 'lt6'], ['no', '6to8'], ['yes', 'lt6'], ['no', '6to8'],
  ['no', 'lt6'], ['no', 'lt6'], ['yes', '6to8'], ['no', '6to8'], ['yes', '6to8'], ['no', 'unknown'], ['no', '6to8'],
  ['no', 'unknown'], ['no', '6to8'], ['no', 'unknown'], ['no', '6to8'], ['no', '6to8'], ['no', '6to8'],
];
function sleepExample(firstKey) {
  const fac = { id: 'f', type: 'sleep_hours', activatedOn: firstKey, lag: 0, groupA: ['lt6'], groupB: ['6to8', 'gt8'], groupALabel: 'A', groupBLabel: 'B' };
  const keys = L.rangeKeys(firstKey, L.addDays(firstKey, EXAMPLE.length - 1));
  const days = keys.map((k, i) => day(k, { headache: EXAMPLE[i][0], headacheAt: at(k, '21:00'), factors: { f: EXAMPLE[i][1] } }));
  return { fac, days, keys };
}
module.exports.EXAMPLE = EXAMPLE;

test('faktorsammenligning: regneeksemplet giver 3 af 5 og 2 af 7 med 8 udeladte dage', () => {
  const { fac, days, keys } = sleepExample('2026-11-01');
  const r = L.factorComparison(fac, keys, idxOf({ days }, '2026-12-12'));
  assert.equal(r.groupA.n, 5); assert.equal(r.groupA.newHeadache, 3);
  assert.equal(r.groupB.n, 7); assert.equal(r.groupB.newHeadache, 2);
  assert.equal(r.excluded.previousNotFree, 6);
  assert.equal(r.excluded.factorUnknown, 2);
  assert.equal(r.groupA.n + r.groupB.n + Object.values(r.excluded).reduce((a, b) => a + b, 0), 20);
  assert.equal(r.enough, true);
});

test('faktorsammenligning: udelader dage før aktivering, ved ikke, og dage efter hovedpine', () => {
  const fac = { id: 'f', activatedOn: '2026-11-05', lag: 1, groupA: ['yes'], groupB: ['no'], groupALabel: 'A', groupBLabel: 'B' };
  const days = [
    day('2026-11-04', { headache: 'no', factors: {} }),
    day('2026-11-05', { headache: 'no', factors: { f: 'unknown' } }),
    day('2026-11-06', { headache: 'yes', factors: { f: 'yes' } }),
    day('2026-11-07', { headache: 'no', factors: { f: 'no' } }),
    day('2026-11-08', { headache: 'no', factors: {} }),
    day('2026-11-09', { headache: 'yes', factors: {} }),
  ];
  const r = L.factorComparison(fac, L.rangeKeys('2026-11-05', '2026-11-09'), idxOf({ days }));
  // 05: faktor fra 04 (før aktivering) -> notCollected
  // 06: D-1 fri, faktor fra 05 = unknown -> factorUnknown
  // 07: D-1 (06) hovedpine -> previousNotFree
  // 08: D-1 fri, faktor fra 07 = no -> gruppe B, ingen hovedpine
  // 09: D-1 fri, faktor fra 08 mangler -> factorMissing
  assert.deepEqual(r.excluded, { notCollected: 1, factorMissing: 1, factorUnknown: 1, previousNotFree: 1, outcomeMissing: 0, otherValue: 0 });
  assert.equal(r.groupB.n, 1); assert.equal(r.groupA.n, 0); assert.equal(r.enough, false);
});

test('backup: validering afviser ugyldige filer uden at ændre noget', () => {
  assert.equal(L.validateBackup(null).ok, false);
  assert.equal(L.validateBackup({ app: 'andet', format: 1, data: {} }).ok, false);
  assert.match(L.validateBackup({ app: 'hovedpinedagbog', format: 99, data: {} }).errors[0], /nyere version/);
  assert.equal(L.validateBackup({ app: 'hovedpinedagbog', format: 1, data: { days: 'x' } }).ok, false);
  assert.equal(L.validateBackup({ app: 'hovedpinedagbog', format: 1, data: { days: [{ date: '2026-02-30' }] } }).ok, false);
  assert.equal(L.validateBackup({ app: 'hovedpinedagbog', format: 1, data: { days: [{ date: '2026-02-03', peakPain: 11 }] } }).ok, false);
  assert.equal(L.validateBackup({ app: 'hovedpinedagbog', format: 1, data: { intakes: [{ id: 'a', time: 'nej' }] } }).ok, false);
  assert.equal(L.validateBackup({ app: 'hovedpinedagbog', format: 1, data: { episodes: [{ id: 'a', start: at('2026-01-01', '10:00'), status: 'ongoing' }, { id: 'a', start: at('2026-01-01', '10:00'), status: 'ongoing' }] } }).ok, false);
  const ok = L.validateBackup(L.makeBackup({ days: [day('2026-12-01', { headache: 'no' })] }));
  assert.equal(ok.ok, true); assert.equal(ok.summary.days, 1);
});

test('backup: gentagen import giver ingen dubletter, og nyeste version vinder', () => {
  const cur = { days: [Object.assign(day('2026-12-01', { headache: 'no' }), { updatedAt: '2026-12-02T10:00:00Z' })], intakes: [{ id: 'i1', time: at('2026-12-01', '08:00'), updatedAt: '2026-12-01T08:00:00Z' }] };
  const inc = { days: [Object.assign(day('2026-12-01', { headache: 'yes' }), { updatedAt: '2026-12-01T10:00:00Z' }), Object.assign(day('2026-12-02', { headache: 'no' }), { updatedAt: '2026-12-02T10:00:00Z' })], intakes: [{ id: 'i1', time: at('2026-12-01', '08:00'), updatedAt: '2026-12-01T08:00:00Z' }, { id: 'i2', time: at('2026-12-02', '08:00'), updatedAt: '2026-12-02T08:00:00Z' }] };
  const p1 = L.mergePlan(cur, inc);
  assert.equal(p1.result.days.length, 2); assert.equal(p1.result.intakes.length, 2);
  assert.equal(p1.result.days.find((d) => d.date === '2026-12-01').headache, 'no', 'appens nyere version beholdes');
  const p2 = L.mergePlan(p1.result, inc);
  assert.equal(p2.result.days.length, 2); assert.equal(p2.result.intakes.length, 2);
  assert.equal(Object.values(p2.add).reduce((a, b) => a + b, 0), 0);
});

test('kalenderfil (.ics): gyldig struktur, CRLF, linjer på højst 75 oktetter, højst to påmindelser', () => {
  const ics = L.buildICS({ reminders: [{ time: '20:00', text: 'Hvordan gik dagen?' }, { time: '09:00', text: 'x' }, { time: '10:00', text: 'y' }], url: 'https://eksempel.github.io/hovedpine/', now: new Date('2026-12-12T08:00:00Z'), startKey: '2026-12-12' });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n')); assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 2);
  assert.match(ics, /DTSTART;TZID=Europe\/Copenhagen:20261212T200000/);
  assert.match(ics, /RRULE:FREQ=DAILY/); assert.match(ics, /BEGIN:VALARM/); assert.match(ics, /TRIGGER:PT0M/);
  assert.match(ics, /BEGIN:VTIMEZONE/);
  ics.split('\r\n').forEach((line) => assert.ok(Buffer.byteLength(line, 'utf8') <= 75, 'for lang linje: ' + line));
  assert.ok(!/[^\r]\n/.test(ics), 'kun CRLF');
  const g = L.googleCalendarUrl({ time: '20:00', text: 'Hvordan gik dagen?', startKey: '2026-12-12' });
  assert.match(g, /recur=RRULE%3AFREQ%3DDAILY/); assert.match(g, /dates=20261212T200000%2F20261212T200500/);
});

test('ugeoversigt viser dækning pr. uge', () => {
  const keys = L.rangeKeys('2026-11-30', '2026-12-13');
  const days = keys.slice(0, 10).map((k, i) => day(k, { headache: i === 2 ? 'yes' : 'no' }));
  const rows = L.weeklyRows(keys, idxOf({ days }, '2026-12-13'));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].answeredDays, 7); assert.equal(rows[0].headacheDays, 1);
  assert.equal(rows[1].answeredDays, 3); assert.equal(rows[1].missingDays, 4);
});

test('Fishers eksakte test matcher referenceværdier (scipy)', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' ≠ ' + b);
  near(L.fisherExact(6, 10, 5, 30), 0.014448446748956087);
  near(L.fisherExact(3, 5, 2, 7), 0.558080808080808);
  near(L.fisherExact(0, 10, 10, 20), 0.010993737230618788);
  near(L.fisherExact(12, 30, 8, 60), 0.006694569836325813);
  assert.equal(L.fisherExact(0, 0, 3, 10), 1);
});

test('Benjamini–Hochberg-korrektion', () => {
  const q = L.bhAdjust([0.01, 0.04, 0.03, 0.5]);
  assert.deepEqual(q.map((x) => Math.round(x * 1000) / 1000), [0.04, 0.053, 0.053, 0.5]);
});

test('faktorperioder: slået til, fra og til igen', () => {
  const f = { id: 'f', periods: [{ from: '2026-11-01', to: '2026-11-10' }, { from: '2026-11-20', to: null }] };
  assert.equal(L.factorActiveOn(f, '2026-11-05'), true);
  assert.equal(L.factorActiveOn(f, '2026-11-10'), false);
  assert.equal(L.factorActiveOn(f, '2026-11-15'), false);
  assert.equal(L.factorActiveOn(f, '2026-12-01'), true);
  assert.equal(L.factorFirstDay(f), '2026-11-01');
  assert.equal(L.factorActiveOn({ activatedOn: '2026-11-01', deactivatedOn: '2026-11-03' }, '2026-11-02'), true, 'ældre format virker');
  const fac = Object.assign({}, f, { lag: 1, groupA: ['yes'], groupB: ['no'] });
  const days = L.rangeKeys('2026-11-08', '2026-11-22').map((k) => day(k, { headache: 'no', factors: { f: 'yes' } }));
  const r = L.factorComparison(fac, L.rangeKeys('2026-11-09', '2026-11-22'), idxOf({ days }));
  // Dag D bruger faktoren fra D-1. D-1 aktiv: 8., 9., 20., 21. -> udfaldsdage 9., 10., 21., 22.
  assert.equal(r.groupA.n, 4); assert.equal(r.excluded.notCollected, 10);
});

function synth(effect, n, seed) {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  const keys = L.rangeKeys('2026-01-01', L.addDays('2026-01-01', n - 1));
  let prevX = 'no', prevH = false;
  const days = keys.map((k) => {
    const x = rnd() < 0.4 ? 'yes' : 'no';
    const risk = prevH ? 0.3 : (prevX === 'yes' ? 0.2 + effect : 0.2);
    const h = rnd() < risk;
    prevX = x; prevH = h;
    return day(k, { headache: h ? 'yes' : 'no', factors: { a: x, b: rnd() < 0.5 ? 'yes' : 'no' } });
  });
  const mk = (id) => ({ factor: { id, name: id, periods: [{ from: keys[0], to: null }] }, tpl: { lag: 1, contrasts: [{ key: 'yes', a: ['yes'], b: ['no'], aLabel: 'A', bLabel: 'B' }] } });
  return L.patternAnalysis([mk('a'), mk('b')], keys, idxOf({ days }, keys[keys.length - 1]));
}

test('mønsteranalyse: en stærk sammenhæng findes, og en faktor uden sammenhæng markeres ikke som tydelig', () => {
  const res = synth(0.4, 200, 42);
  const a = res.rows.find((r) => r.factorId === 'a'), b = res.rows.find((r) => r.factorId === 'b');
  assert.equal(a.enough, true);
  assert.equal(a.direction, 'worse');
  assert.equal(a.cls, 'clear');
  assert.notEqual(b.cls, 'clear');
});

test('mønsteranalyse: kort periode giver "for få data"', () => {
  const res = synth(0.4, 15, 7);
  assert.ok(res.rows.every((r) => r.cls === 'few'));
  assert.equal(res.tests, 0);
});

test('mønsteranalyse: uden sammenhænge er falske "tydelige" fund sjældne (100 simulationer)', () => {
  let falseClear = 0;
  for (let i = 1; i <= 100; i++) {
    const res = synth(0, 120, 1000 + i * 7);
    falseClear += res.rows.filter((r) => r.cls === 'clear').length;
  }
  assert.ok(falseClear <= 12, 'for mange falske fund: ' + falseClear + ' af 200');
});

test('test af en ændring: samme antal dage før og under, med fordeling af faktorens svar', () => {
  const days = L.rangeKeys('2026-10-01', '2026-11-30').map((k) => day(k, { headache: k < '2026-11-01' ? (k.endsWith('5') ? 'yes' : 'no') : 'no', factors: { f: k < '2026-11-01' ? 'high' : 'low' } }));
  const exp = { date: '2026-11-01', length: 28 };
  const a = L.experimentAnalysis(exp, '2026-12-12', idxOf({ days }, '2026-12-12'), { id: 'f' });
  assert.equal(a.finished, true); assert.equal(a.during.days, 28); assert.equal(a.before.days, 28);
  assert.equal(a.before.from, '2026-10-04'); assert.equal(a.during.to, '2026-11-28');
  assert.equal(a.during.headacheDays, 0); assert.equal(a.before.headacheDays, 3);
  assert.deepEqual(a.during.factorDist, { low: 28 });
  const running = L.experimentAnalysis({ date: '2026-12-01', length: 28 }, '2026-12-12', idxOf({ days }, '2026-12-12'), null);
  assert.equal(running.finished, false); assert.equal(running.daysDone, 12); assert.equal(running.before.days, 12);
});
