"""Brugerfladetest af hovedpinedagbogen i en rigtig browser (Chrome via Playwright).
Kør fra repo-roden:  python3 tests/ui_test.py
Starter selv en lokal webserver på en ledig port. Bruger dansk tidszone og telefonstørrelse."""
import json, os, re, shutil, subprocess, sys, tempfile, time, threading, http.server, socketserver, functools
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.environ.get('OUT', '/tmp/hovedpine-ui')
os.makedirs(OUT, exist_ok=True)
PORT = int(os.environ.get('PORT', '0'))  # 0 = vælg en ledig port
results = []

def check(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('OK   ' if cond else 'FEJL ') + name + (('  – ' + str(detail)) if detail and not cond else ''))

# Kopi af appen, så opdateringstesten kan ændre sw.js uden at røre originalen
SITE = tempfile.mkdtemp(prefix='hp-site-')
for f in ['index.html', 'styles.css', 'logic.js', 'content.js', 'db.js', 'app.js', 'sw.js', 'manifest.webmanifest']:
    shutil.copy(os.path.join(ROOT, f), SITE)
shutil.copytree(os.path.join(ROOT, 'icons'), os.path.join(SITE, 'icons'))

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()
socketserver.TCPServer.allow_reuse_address = True
httpd = socketserver.TCPServer(('127.0.0.1', PORT), functools.partial(Quiet, directory=SITE))
threading.Thread(target=httpd.serve_forever, daemon=True).start()
PORT = httpd.server_address[1]
URL = f'http://localhost:{PORT}/'

def shot(page, name):
    # Skærmbilleder er kun til dokumentation; en hængende første optagelse i testmiljøet må ikke vælte testen.
    for _ in range(3):
        try:
            page.screenshot(path=f'{OUT}/{name}', full_page=True, timeout=8000); return
        except Exception:
            pass

def no_hscroll(page):
    return page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')

def db_count(page, dbname, store):
    return page.evaluate('''([n, s]) => new Promise((res) => { const r = indexedDB.open(n); r.onsuccess = () => { const db = r.result; if (!db.objectStoreNames.contains(s)) { res(-1); return; } const q = db.transaction(s).objectStore(s).count(); q.onsuccess = () => { res(q.result); db.close(); }; }; })''', [dbname, store])

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--disable-gpu', '--disable-background-networking', '--no-first-run', '--disable-sync'])
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True,
                              locale='da-DK', timezone_id='Europe/Copenhagen', accept_downloads=True)
    page = ctx.new_page()
    errors = []
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: d.accept())

    page.goto(URL)
    page.wait_for_selector('h1')
    check('Starter på I dag med rolig status', page.locator('text=I dag er ikke registreret endnu').count() == 1)
    shot(page, '01-idag.png')

    # --- Hovedpinefri dag: tryk og tid ---
    taps = 0
    t0 = time.time()
    page.click('text=Registrér dagen'); taps += 1
    page.click('button.choice:has-text("Nej")'); taps += 1
    page.click('button.choice:has-text("Ingen")'); taps += 1
    n_fac = page.locator('.frow').count()
    check('10 standardfaktorer vises i registreringen', n_fac == 10, n_fac)
    page.click('button:has-text("Resten var som normalt")'); taps += 1
    unanswered = page.evaluate("Array.from(document.querySelectorAll('.frow')).filter(r => !r.querySelector('.choice.on')).map(r => r.querySelector('.flabel').textContent)")
    check('"Resten var som normalt" udfylder alt undtagen søvn (intet "normalt" for søvn)', len(unanswered) == 1 and 'Søvn' in unanswered[0], unanswered)
    page.click('.save-bar button:has-text("Gem")'); taps += 1
    page.wait_for_selector('text=ingen hovedpine')
    check('Hovedpinefri dag med alle faktorer gemt med 5 tryk', taps == 5, taps)
    saved = page.evaluate("window.__hovedpine.S.days[0].factors")
    check('Faktorsvar er gemt for dagen', len(saved) == 9, saved)
    check('I dag viser registreringen', page.locator('.status:has-text("ingen hovedpine")').count() == 1)

    # --- Medicinliste: tilføj to præparater ---
    def add_med(name, strength, cls):
        page.goto(URL + '#/mere/medicin/ny')
        page.fill('input[name=name]', name); page.fill('input[name=strength]', strength)
        page.select_option('select[name=cls]', cls)
        page.click('button:has-text("Gem")')
        page.wait_for_selector('h1:has-text("Min medicinliste")')
    add_med('Sumatriptan', '50 mg', 'triptan')
    add_med('Panodil', '500 mg', 'paracetamol')
    check('Medicinliste har 2 præparater', page.locator('ul.menu li').count() == 2)

    # --- Hurtig registrering under anfald: ét tryk ---
    page.goto(URL + '#/idag'); page.wait_for_selector('h1')
    page.click('text=Hovedpine startet nu')
    page.wait_for_selector('.calm-view h1:has-text("Gemt kl.")')
    check('Anfald gemt med ét tryk og rolig visning', page.evaluate('document.body.classList.contains("calm")'))
    shot(page, '02-anfald.png')
    # Medicin under anfald
    page.click('.calm-view button:has-text("Registrér medicin")')
    page.wait_for_selector('#sheet:not([hidden]) h2')
    page.click('#sheet button:has-text("Sumatriptan")')
    page.wait_for_selector('#toast:has-text("Gemt: Sumatriptan")')
    check('Medicin gemt med ét tryk i arket', page.locator('#sheet').is_hidden())
    page.click('a:has-text("Tilbage til I dag")')
    page.wait_for_selector('.ongoing')
    check('I dag viser igangværende forløb', page.locator('.ongoing h2:has-text("Hovedpine i gang")').count() == 1)
    # Senere "Nej" efter registreret anfald -> modstrid må ikke slette lydløst
    page.click('a.btn:has-text("Registrér dagen")')
    page.wait_for_selector('text="Ja" er valgt, fordi der er registreret hovedpine denne dag.')
    check('Formular forvælger "Ja" pga. registreret forløb', True)
    page.click('section.q button.choice:has-text("Nej")')
    page.click('.save-bar button:has-text("Gem")')
    page.wait_for_selector('#sheet h2:has-text("Der er registreret hovedpine denne dag")')
    check('Senere "Nej" udløser afklaring i stedet for lydløs sletning', True)
    shot(page, '03-modstrid.png')
    page.click('#sheet button:has-text("gem som")')
    # Hovedpinedag: smerte, påvirkning, varighed
    taps = 0
    page.click('button.pain-btn[data-value="6"]'); taps += 1
    page.click('button.choice:has-text("Måtte begrænse aktiviteter")'); taps += 1
    page.click('.save-bar button:has-text("Gem")'); taps += 1
    page.wait_for_selector('.status')
    st = page.inner_text('.status')
    check('Hovedpinedag gemt (hovedpine + medicin)', 'hovedpine' in st and 'akutmedicin taget' in st, st)
    # "Ingen medicin" efter registreret medicin
    page.click('.status a:has-text("Ret")')
    page.click('button.choice:has-text("Ingen")')
    page.click('.save-bar button:has-text("Gem")')
    page.wait_for_selector('#sheet h2:has-text("Der er registreret medicin denne dag")')
    check('Senere "Ingen medicin" udløser afklaring', True)
    page.click('#sheet button:has-text("behold den")')
    page.click('.save-bar button:has-text("Gem")')
    page.wait_for_selector('.status')
    check('Medicinen er bevaret efter afklaring', 'akutmedicin taget' in page.inner_text('.status'))
    # Afslut forløb
    page.click('.ongoing button:has-text("Hovedpinen er slut")')
    page.click('#sheet button:has-text("Lige nu")')
    page.wait_for_selector('#toast:has-text("hovedpinen sluttede")')
    check('Forløb afsluttet', page.locator('.ongoing').count() == 0)

    # --- Kalender og dagvisning ---
    page.click('.nav a[data-tab=kalender]')
    page.wait_for_selector('.cal')
    today_cell = page.locator('.cal-c.today')
    lab = today_cell.get_attribute('aria-label')
    check('Kalender: i dag = hovedpine + medicin (tekst, ikke kun farve)', 'hovedpine' in lab and 'akutmedicin' in lab, lab)
    shot(page, '04-kalender.png')
    today_cell.click()
    page.wait_for_selector('h2:has-text("Forløb")')
    check('Dagvisning viser forløb og medicin', page.locator('text=Sumatriptan').count() >= 1)
    # Ret medicintidspunkt
    page.click('button[data-act=intake-edit]')
    page.fill('#intake-form input[name=amount]', '1 tablet')
    page.click('#intake-form button:has-text("Gem")')
    page.wait_for_selector('text=1 tablet')
    check('Medicinregistrering kan rettes', True)

    # --- Glemt dag: i går registreres bagefter ---
    page.goto(URL + '#/idag'); page.wait_for_selector('h1')
    has_yday = page.locator('a:has-text("Registrér i går")').count() == 1
    check('Roligt link til at registrere i går', has_yday)

    # --- Import: ugyldig fil ændrer intet ---
    before_days = db_count(page, 'hovedpinedagbog', 'days')
    bad = os.path.join(OUT, 'ugyldig.json'); open(bad, 'w').write('{"app":"noget-andet","format":1,"data":{}}')
    page.goto(URL + '#/mere/backup'); page.wait_for_selector('h1')
    page.set_input_files('#import-file', bad)
    page.wait_for_selector('#import-result .note')
    check('Ugyldig importfil afvises', 'kan ikke bruges' in page.inner_text('#import-result'))
    check('Ugyldig import ændrer ingen data', db_count(page, 'hovedpinedagbog', 'days') == before_days)
    notjson = os.path.join(OUT, 'ikke-json.json'); open(notjson, 'w').write('dette er ikke json')
    page.set_input_files('#import-file', notjson)
    page.wait_for_selector('text=kunne ikke læses')
    check('Ikke-JSON afvises', True)

    # --- Eksport ---
    with page.expect_download() as dl:
        page.click('button:has-text("Gem backupfil")')
    path = dl.value.path()
    data = json.load(open(path))
    check('Eksport: versionsmærket fil', data.get('app') == 'hovedpinedagbog' and data.get('format') == 1, data.get('format'))
    check('Eksport indeholder forløb og medicin', len(data['data']['episodes']) == 1 and len(data['data']['intakes']) == 1)

    # --- Import af regneeksemplet (søvn) i en kopi og genimport uden dubletter ---
    EX = [('no', '6to8'), ('yes', 'lt6'), ('no', '6to8'), ('yes', 'lt6'), ('no', '6to8'), ('yes', 'lt6'), ('no', '6to8'),
          ('no', 'lt6'), ('no', 'lt6'), ('yes', '6to8'), ('no', '6to8'), ('yes', '6to8'), ('no', 'unknown'), ('no', '6to8'),
          ('no', 'unknown'), ('no', '6to8'), ('no', 'unknown'), ('no', '6to8'), ('no', '6to8'), ('no', '6to8')]
    keys = page.evaluate('''(n) => { const L = window.HL; const t = L.dateKey(new Date()); return L.rangeKeys(L.addDays(t, -(n + 1)), L.addDays(t, -2)); }''', len(EX))
    days = [{'date': k, 'headache': h, 'headacheAt': k + 'T20:00:00.000Z', 'meds': 'none', 'medsAt': k + 'T20:00:00.000Z',
             'factors': {'fac-ex': s}, 'details': {}, 'updatedAt': '2026-01-01T00:00:00Z'} for k, (h, s) in zip(keys, EX)]
    fac = {'id': 'fac-ex', 'type': 'sleep_hours', 'name': 'Søvn (timer)', 'question': 'Hvor mange timer sov du i nat, omtrent?',
           'definition': 'x', 'activatedOn': keys[0], 'deactivatedOn': None, 'suspicion': ''}
    exfile = os.path.join(OUT, 'regneeksempel.json')
    json.dump({'app': 'hovedpinedagbog', 'format': 1, 'exportedAt': '2026-12-01T10:00:00Z', 'data': {'days': days, 'factors': [fac]}}, open(exfile, 'w'))
    page.goto(URL + '#/mere/backup'); page.wait_for_selector('h1')
    page.set_input_files('#import-file', exfile)
    page.wait_for_selector('text=Filen er gyldig')
    plan_txt = page.inner_text('#import-result')
    page.click('button:has-text("Flet med mine data")')
    page.wait_for_selector('h1:has-text("Mønstre")')
    n_days_1 = db_count(page, 'hovedpinedagbog', 'days')
    page.goto(URL + '#/mere/backup'); page.wait_for_selector('h1')
    page.set_input_files('#import-file', exfile)
    page.wait_for_selector('text=Filen er gyldig')
    m = re.search(r'tilføjer (\d+) nye poster og opdaterer (\d+)', page.inner_text('#import-result'))
    check('Genimport viser 0 nye og 0 opdaterede poster', m and m.group(1) == '0' and m.group(2) == '0', m.group(0) if m else plan_txt)
    page.click('button:has-text("Flet med mine data")')
    page.wait_for_selector('h1:has-text("Mønstre")')
    check('Genimport giver ingen dubletter', db_count(page, 'hovedpinedagbog', 'days') == n_days_1, (n_days_1, db_count(page, 'hovedpinedagbog', 'days')))
    check('Kopi før gendannelse er gemt (fortryd mulig)', db_count(page, 'hovedpinedagbog', 'snapshots') == 1)

    # --- Mønstre: regneeksemplet mod appens tal ---
    page.goto(URL + '#/moenstre/faktor/fac-ex'); page.wait_for_selector('h1:has-text("Søvn (timer)")')
    txt = page.inner_text('main')
    check('Appens sammenligning: 3 af 5', 'Ny hovedpine på 3 af 5 dage' in txt, txt[-500:])
    check('Appens sammenligning: 2 af 7', 'Efter 6–8 timers søvn: 2 af 7 dage' in txt)
    check('Regneeksemplet markeres som "for få data" (under 8 dage pr. gruppe)', 'For få data endnu' in txt)
    page.goto(URL + '#/moenstre'); page.wait_for_selector('h1:has-text("Mønstre")')
    tri = page.inner_text('main')
    check('Mønstre forklarer, at sammenhænge ikke er årsager', 'ikke beviser for årsager' in tri)
    page.goto(URL + '#/moenstre/tal'); page.wait_for_selector('button.choice:has-text("4 uger")')
    ov = page.inner_text('main')
    m = re.search(r'(\d+) hovedpinedage blandt (\d+) registrerede dage\. (\d+) dage mangler', ov)
    check('Overblik viser tal med nævner og manglende dage', bool(m), ov[:300])
    shot(page, '05-overblik.png')

    # --- Lægeoversigt som PDF: én side? ---
    page.goto(URL + '#/laege'); page.wait_for_selector('#report')
    page.fill('#doc-note', 'Er mit medicinforbrug i orden?')
    page.click('h1')
    page.emulate_media(media='print')
    pdf = os.path.join(OUT, 'laegeoversigt.pdf')
    page.pdf(path=pdf, format='A4', print_background=True)
    page.emulate_media(media='screen')
    pages = len(re.findall(rb'/Type\s*/Page[^s]', open(pdf, 'rb').read()))
    check('Lægeoversigt fylder én A4-side (4 uger)', pages == 1, pages)

    # --- Påmindelse (.ics) ---
    page.goto(URL + '#/mere/telefon'); page.click('button.choice:has-text("iPhone")')
    page.click('button.choice:has-text("Region Hovedstaden")')
    page.goto(URL + '#/mere/paamindelse'); page.wait_for_selector('h1')
    check('iPhone: ingen Google-knap', page.locator('button:has-text("Google Kalender")').count() == 0)
    with page.expect_download() as dl:
        page.click('button:has-text("Hent kalenderfil")')
    ics = open(dl.value.path(), 'rb').read().decode('utf-8')
    check('.ics: daglig kl. 20:00 dansk tid med alarm', 'RRULE:FREQ=DAILY' in ics and 'TZID=Europe/Copenhagen' in ics and 'T200000' in ics and 'BEGIN:VALARM' in ics)
    shutil.copy(dl.value.path(), os.path.join(OUT, 'hovedpinedagbog-paamindelse.ics'))
    page.goto(URL + '#/hjaelp'); page.wait_for_selector('h1')
    check('Hjælp viser 1813 for Region Hovedstaden og 112', page.locator('a[href="tel:1813"]').count() >= 1 and page.locator('a[href="tel:112"]').count() == 1)
    shot(page, '06-hjaelp.png')

    # --- Eksempeldata holdes adskilt ---
    main_days = db_count(page, 'hovedpinedagbog', 'days')
    page.goto(URL + '#/mere/eksempel'); page.click('button:has-text("Vis eksempeldata")')
    page.wait_for_selector('.demo-banner'); page.wait_for_selector('.big-actions')
    check('Eksempeldata: tydeligt banner', 'Eksempeldata' in page.inner_text('.demo-banner'))
    page.goto(URL + '#/kalender'); page.wait_for_selector('.demo-banner')
    shot(page, '07-eksempel-kalender.png')
    page.goto(URL + '#/moenstre'); page.wait_for_selector('.demo-banner'); page.wait_for_selector('h1:has-text("Mønstre")')
    shot(page, '08-eksempel-moenstre.png')
    worse = page.inner_text('section.card:has(h2:has-text("Mulige dårlige"))')
    better = page.inner_text('section.card:has(h2:has-text("Mulige gode"))')
    check('Eksempeldata: den indlagte sammenhæng (meget mobilskærm) findes som mulig dårlig', 'meget mobilskærm' in worse, worse[:300])
    check('Eksempeldata: viser både dårlige og gode kandidater med rå tal', ' af ' in worse and ('Ingen endnu' in better or ' af ' in better))
    page.goto(URL + '#/moenstre/test'); page.wait_for_selector('h1')
    tt = page.inner_text('main')
    check('Eksempeldata: afsluttet test viser før/under', 'Mindre mobilskærm (eksempel)' in tt and 'Før (28 d)' in tt, tt[:400])
    shot(page, '08b-eksempel-test.png')
    check('Eksempeldata rører ikke dine data', db_count(page, 'hovedpinedagbog', 'days') == main_days and db_count(page, 'hovedpinedagbog-eksempeldata', 'days') > 20)
    page.goto(URL + '#/laege'); page.wait_for_selector('#report')
    check('Eksempeldata mærket i lægeoversigten', 'EKSEMPELDATA' in page.inner_text('#report'))
    page.click('button.choice:has-text("12 uger")')
    page.emulate_media(media='print')
    pdf2 = os.path.join(OUT, 'laegeoversigt-eksempel-12uger.pdf')
    page.pdf(path=pdf2, format='A4', print_background=True)
    page.emulate_media(media='screen')
    pages2 = len(re.findall(rb'/Type\s*/Page[^s]', open(pdf2, 'rb').read()))
    check('Lægeoversigt 12 uger med eksempeldata: antal sider', pages2 <= 2, pages2)
    page.goto(URL + '#/mere/eksempel'); page.click('button:has-text("Tilbage til mine data")')
    page.wait_for_selector('.demo-banner', state='detached')
    page.wait_for_selector('.big-actions')
    check('Tilbage til egne data', page.locator('.demo-banner').count() == 0)

    # --- Faktorer slås til og fra; test af en ændring startes og afsluttes ---
    page.goto(URL + '#/mere/faktorer'); page.wait_for_selector('h1:has-text("Mine faktorer")')
    page.click('button.tog:has-text("Lang køretur")')
    page.wait_for_selector('button.tog.on:has-text("Lang køretur")')
    page.click('button.tog:has-text("Strikning")')
    page.wait_for_selector('button.tog:not(.on):has-text("Strikning")')
    page.fill('#custom-factor-form input[name=name]', 'Havearbejde'); page.click('#custom-factor-form button[type=submit]')
    try:
        page.wait_for_selector('button.tog.on:has-text("Havearbejde")', timeout=8000)
    except Exception:
        print('DEBUG', page.url, page.inner_text('#cf-err'), page.inner_text('#toast'), page.evaluate("window.__hovedpine.S.factors.map(f=>f.name)"))
        raise
    page.goto(URL + '#/registrer/' + page.evaluate('window.HL.dateKey(new Date())')); page.wait_for_selector('h1')
    labels = page.locator('.flabel').all_inner_texts()
    check('Til/fra og egen faktor slår igennem i registreringen', any('Lang køretur' in l for l in labels) and any('Havearbejde' in l for l in labels), labels)
    check('Slået fra: strikning spørges der ikke om længere', not any('Strikning' in l for l in labels), labels)
    page.goto(URL + '#/mere/faktorer'); page.click('button.tog:has-text("Strikning")')
    page.wait_for_selector('button.tog.on:has-text("Strikning")')
    per = page.evaluate("window.__hovedpine.S.factors.find(f => f.type === 'knitting').periods")
    check('Slået til igen samme dag: én sammenhængende periode', len(per) == 1 and per[0]['to'] is None, per)
    page.goto(URL + '#/moenstre/test'); page.wait_for_selector('#exp-form')
    page.select_option('#exp-form select[name=factorId]', label='Mobilskærm')
    page.click('#exp-form button[type=submit]')
    page.wait_for_selector('h2:has-text("I gang: Mindre mobilskærm")')
    check('Test af ændring startet med automatisk titel', True)
    page.goto(URL + '#/idag'); page.wait_for_selector('h1')
    check('I dag viser den igangværende test', page.locator('text=Test i gang: Mindre mobilskærm').count() == 1)
    page.goto(URL + '#/moenstre/test'); page.click('button:has-text("Afslut testen nu")')
    page.wait_for_selector('h2:has-text("Afsluttede test")')
    check('Test kan afsluttes før tid', True)

    # --- Større tekst og smal skærm: ingen vandret rulning ---
    page.set_viewport_size({'width': 320, 'height': 700})
    page.goto(URL + '#/mere/udseende'); page.click('button.choice:has-text("Størst")')
    bad_views = []
    for v in ['#/idag', '#/registrer/' + keys[-1], '#/kalender', '#/moenstre', '#/moenstre/test', '#/moenstre/tal', '#/moenstre/faktor/fac-ex', '#/laege', '#/mere', '#/hjaelp', '#/mere/backup', '#/mere/faktorer', '#/om', '#/dag/' + keys[3]]:
        page.goto(URL + v); page.wait_for_selector('h1')
        if v.startswith('#/registrer'):
            page.click('button.choice:has-text("Ja")')
        if not no_hscroll(page): bad_views.append(v)
    check('Størst tekst på 320 px: ingen vandret rulning', not bad_views, bad_views)
    page.goto(URL + '#/registrer/' + keys[-1]); page.wait_for_selector('h1')
    page.click('button.choice:has-text("Ja")')
    shot(page, '09-stoerst-tekst-320.png')
    page.goto(URL + '#/mere/udseende'); page.click('button.choice:has-text("Mørkt")'); page.click('button.choice:has-text("Normal")')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.goto(URL + '#/kalender'); page.wait_for_selector('.cal')
    shot(page, '10-moerkt.png')
    page.goto(URL + '#/mere/udseende'); page.click('button.choice:has-text("Blødt")')

    # Mindste skriftstørrelse i brødtekst ved Normal
    fs = page.evaluate("parseFloat(getComputedStyle(document.body).fontSize)")
    check('Brødtekst mindst 17 px', fs >= 17, fs)
    mins = page.evaluate("""() => Array.from(document.querySelectorAll('.btn, .choice, .nav a')).filter(e => e.offsetParent).map(e => e.getBoundingClientRect().height)""")
    check('Trykflader mindst 44 px høje', min(mins) >= 44, min(mins) if mins else None)

    # --- Offline: genåbning uden internet ---
    page.goto(URL + '#/idag'); page.wait_for_selector('h1')
    page.evaluate('navigator.serviceWorker.ready.then(() => true)')
    if page.evaluate('!navigator.serviceWorker.controller'):
        page.reload(); page.wait_for_selector('h1')
    page.wait_for_function('navigator.serviceWorker.controller !== null', timeout=10000)
    ctx.set_offline(True)
    page.reload(); page.wait_for_selector('h1')
    check('Genåbning uden internet virker', page.locator('.big-actions').count() == 1)
    ctx.set_offline(False)

    # --- Opdatering uden tab af data ---
    n_before = db_count(page, 'hovedpinedagbog', 'days') + db_count(page, 'hovedpinedagbog', 'episodes') + db_count(page, 'hovedpinedagbog', 'intakes')
    sw = open(os.path.join(SITE, 'sw.js')).read().replace("hovedpinedagbog-v1.1.0", "hovedpinedagbog-v1.1.1-test")
    open(os.path.join(SITE, 'sw.js'), 'w').write(sw)
    page.reload(); page.wait_for_selector('h1')
    page.evaluate('navigator.serviceWorker.getRegistration().then(r => r.update())')
    try:
        page.wait_for_selector('#update:not([hidden])', timeout=15000)
        banner = True
    except Exception:
        banner = False
    check('Ny version vises som rolig besked', banner)
    if banner:
        with page.expect_navigation():
            page.click('#update button')
        page.wait_for_selector('h1')
    caches = page.evaluate('caches.keys()')
    n_after = db_count(page, 'hovedpinedagbog', 'days') + db_count(page, 'hovedpinedagbog', 'episodes') + db_count(page, 'hovedpinedagbog', 'intakes')
    check('Opdatering: alle data bevaret', n_before == n_after and n_after > 0, (n_before, n_after))
    check('Opdatering: gammel cache ryddet', caches == ['hovedpinedagbog-v1.1.1-test'], caches)

    # --- Konsolfejl ---
    errs = [e for e in errors if 'favicon' not in e]
    check('Ingen konsolfejl eller CSP-brud', not errs, errs[:5])
    browser.close()

httpd.shutdown()
fails = [r for r in results if not r[1]]
print(f'\n{len(results) - len(fails)} af {len(results)} UI-tjek bestået')
sys.exit(1 if fails else 0)
