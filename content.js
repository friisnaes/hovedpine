/* Hovedpinedagbog – tekster, valgmuligheder og kilder.
   Kontrolleret mod kilderne 12. december 2026. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HC = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CHECKED = '12. december 2026';

  /* Faktorer. Alle er valgmuligheder, ikke dokumenterede årsager.
     Hver faktor har ét kort spørgsmål, en fast definition, "ved ikke", og en på forhånd valgt tidsrelation:
     lag 0 = natten/døgnet op til dagen (søvn, hedeture) sammenlignes med ny hovedpine samme dag.
     lag 1 = dagens værdi sammenlignes med ny hovedpine DAGEN EFTER. Det sikrer, at faktoren kommer før
             hovedpinen, og at fx mere tv, fordi man allerede har ondt, ikke ligner en årsag. */
  const KINDS = {
    level: { options: [['low', 'Lidt'], ['usual', 'Normalt'], ['high', 'Meget']], normal: 'usual',
      short: { low: 'L', usual: 'N', high: 'M' },
      contrasts: (n) => [
        { key: 'high', a: ['high'], b: ['usual'], aLabel: 'Efter dage med meget ' + n, bLabel: 'Efter almindelige dage' },
        { key: 'low', a: ['low'], b: ['usual'], aLabel: 'Efter dage med lidt ' + n, bLabel: 'Efter almindelige dage' },
      ] },
    yesno: { options: [['no', 'Nej'], ['yes', 'Ja']], normal: 'no', short: { no: 'N', yes: 'J' },
      contrasts: (n, t) => [{ key: 'yes', a: ['yes'], b: ['no'], aLabel: 'Efter dage med ' + (t.yesPhrase || n), bLabel: 'Efter dage uden ' + (t.noPhrase || t.yesPhrase || n) }] },
    sleep: { options: [['lt6', 'Under 6 t'], ['6to8', '6–8 t'], ['gt8', 'Over 8 t']], normal: null, short: { lt6: '<6', '6to8': '6–8', gt8: '>8' },
      contrasts: () => [
        { key: 'lt6', a: ['lt6'], b: ['6to8'], aLabel: 'Efter under 6 timers søvn', bLabel: 'Efter 6–8 timers søvn' },
        { key: 'gt8', a: ['gt8'], b: ['6to8'], aLabel: 'Efter over 8 timers søvn', bLabel: 'Efter 6–8 timers søvn' },
      ] },
    quality: { options: [['good', 'God'], ['mid', 'Middel'], ['poor', 'Dårlig']], normal: null, short: { good: 'G', mid: 'M', poor: 'D' },
      contrasts: () => [{ key: 'poor', a: ['poor'], b: ['good', 'mid'], aLabel: 'Efter en dårlig nat', bLabel: 'Efter en god eller middel nat' }] },
    alcohol: { options: [['none', 'Ingen'], ['1to2', '1–2'], ['3plus', '3+']], normal: 'none', short: { none: '0', '1to2': '1–2', '3plus': '3+' },
      contrasts: () => [{ key: 'any', a: ['1to2', '3plus'], b: ['none'], aLabel: 'Efter dage med alkohol', bLabel: 'Efter dage uden alkohol' }] },
    hotflash: { options: [['no', 'Nej'], ['some', 'Lidt'], ['much', 'Meget']], normal: 'no', short: { no: 'N', some: 'L', much: 'M' },
      contrasts: () => [{ key: 'any', a: ['some', 'much'], b: ['no'], aLabel: 'Døgn med hedeture eller nattesved', bLabel: 'Døgn uden' }] },
  };
  const CATEGORIES = ['Søvn og krop', 'Mad og drikke', 'Skærm og stillesiddende', 'Bevægelse', 'Stress og andet'];
  const FACTOR_CATALOG = [
    { type: 'sleep_hours', name: 'Søvn i nat', cat: 'Søvn og krop', kind: 'sleep', lag: 0, defaultOn: true, hint: 'Omtrentlig søvn natten op til dagen, ikke tid i sengen.' },
    { type: 'sleep_quality', name: 'Søvnkvalitet', cat: 'Søvn og krop', kind: 'quality', lag: 0, hint: 'Din oplevelse af natten op til dagen.' },
    { type: 'hotflash', name: 'Hedeture eller nattesved', cat: 'Søvn og krop', kind: 'hotflash', lag: 0, hint: 'Det seneste døgn.' },
    { type: 'fluid', name: 'Væske', noun: 'væske', cat: 'Mad og drikke', kind: 'level', lag: 1, defaultOn: true, hint: 'Alt du har drukket, i forhold til en almindelig dag for dig.' },
    { type: 'sugar', name: 'Sukker og søde sager', noun: 'sukker', cat: 'Mad og drikke', kind: 'level', lag: 1, defaultOn: true, hint: 'Kage, slik, sodavand og lignende, i forhold til normalt.' },
    { type: 'alcohol', name: 'Alkohol (genstande)', cat: 'Mad og drikke', kind: 'alcohol', lag: 1, defaultOn: true, hint: 'En genstand er fx et glas vin eller en almindelig øl.' },
    { type: 'caffeine', name: 'Kaffe og te', noun: 'kaffe og te', cat: 'Mad og drikke', kind: 'level', lag: 1, hint: 'I forhold til en almindelig dag for dig.' },
    { type: 'beef', name: 'Oksekød', cat: 'Mad og drikke', kind: 'yesno', yesPhrase: 'oksekød', lag: 1, hint: 'Spist oksekød i dag.' },
    { type: 'vegetables', name: 'Grøntsager', noun: 'grøntsager', cat: 'Mad og drikke', kind: 'level', lag: 1, hint: 'I forhold til en almindelig dag for dig.' },
    { type: 'skipped_meal', name: 'Sprunget måltid over', cat: 'Mad og drikke', kind: 'yesno', yesPhrase: 'et oversprunget måltid', noPhrase: 'oversprungne måltider', lag: 1, hint: 'Et hovedmåltid, du normalt spiser.' },
    { type: 'tv', name: 'Tv', noun: 'tv', cat: 'Skærm og stillesiddende', kind: 'level', lag: 1, defaultOn: true, hint: 'Tid foran tv, i forhold til en almindelig dag.' },
    { type: 'phone', name: 'Mobilskærm', noun: 'mobilskærm', cat: 'Skærm og stillesiddende', kind: 'level', lag: 1, defaultOn: true, hint: 'Tid på mobil eller tablet, i forhold til normalt.' },
    { type: 'computer', name: 'Arbejdscomputer', noun: 'computerarbejde', cat: 'Skærm og stillesiddende', kind: 'level', lag: 1, hint: 'Tid foran computer, i forhold til normalt.' },
    { type: 'knitting', name: 'Strikning', noun: 'strikning', cat: 'Skærm og stillesiddende', kind: 'level', lag: 1, defaultOn: true, hint: 'Tid med strikketøj, i forhold til normalt.' },
    { type: 'car', name: 'Lang køretur', cat: 'Skærm og stillesiddende', kind: 'yesno', yesPhrase: 'over 1 times kørsel', noPhrase: 'lang køretur', lag: 1, hint: 'Over 1 time i bil i alt.' },
    { type: 'exercise', name: 'Træning', cat: 'Bevægelse', kind: 'yesno', yesPhrase: 'træning', lag: 1, defaultOn: true, hint: 'Mindst 20 minutter, hvor pulsen kom op.' },
    { type: 'walk', name: 'Gåtur', cat: 'Bevægelse', kind: 'yesno', yesPhrase: 'gåtur', lag: 1, defaultOn: true, hint: 'Mindst 20 minutters gang i alt.' },
    { type: 'stretching', name: 'Udstrækning', cat: 'Bevægelse', kind: 'yesno', yesPhrase: 'udstrækning', lag: 1, hint: 'Udstræknings- eller nakkeøvelser.' },
    { type: 'stress', name: 'Stress', noun: 'stress', cat: 'Stress og andet', kind: 'level', lag: 1, defaultOn: true, hint: 'Din egen vurdering af dagen, i forhold til normalt.' },
  ];
  function templateFor(f) {
    if (!f) return null;
    const base = f.custom ? { type: f.type, name: f.name, noun: (f.name || '').toLowerCase(), yesPhrase: (f.name || '').toLowerCase(), cat: 'Egne', kind: f.kind === 'yesno' ? 'yesno' : 'level', lag: 1, hint: f.hint || 'Din egen faktor.' }
      : FACTOR_CATALOG.find((t) => t.type === f.type);
    if (!base) return null;
    const k = KINDS[base.kind];
    return Object.assign({}, base, { options: k.options, normal: k.normal, short: k.short, contrasts: k.contrasts(base.noun || base.name.toLowerCase(), base) });
  }

  /* Lægevagt og akuttelefon. Regionerne Hovedstaden og Sjælland lægges sammen i Region
     Østdanmark 1. januar 2027; regionen har oplyst, at 1813 og 1818 fortsætter. */
  const REGIONS = [
    { id: 'hovedstaden', name: 'Region Hovedstaden', service: 'Akuttelefonen', phone: '1813', tel: '1813', note: 'Hovedstadsområdet og Bornholm (fra 2027 en del af Region Østdanmark).' },
    { id: 'sjaelland', name: 'Region Sjælland', service: 'Lægevagten / akuttelefon', phone: '1818', tel: '1818', note: 'Sjælland, Lolland, Falster og Møn (fra 2027 en del af Region Østdanmark).' },
    { id: 'syddanmark', name: 'Region Syddanmark', service: 'Lægevagten', phone: '70 11 07 07', tel: '+4570110707', note: 'Hverdage kl. 16–8 og hele døgnet i weekender og på helligdage.' },
    { id: 'midtjylland', name: 'Region Midtjylland', service: 'Lægevagten', phone: '70 11 31 31', tel: '+4570113131', note: 'Uden for egen læges åbningstid.' },
    { id: 'nordjylland', name: 'Region Nordjylland', service: 'Lægevagten', phone: '70 15 03 00', tel: '+4570150300', note: 'Kl. 16–8 og i weekender og på helligdage.' },
  ];

  const SOURCES = [
    { kind: 'Patientinformation (Danmark)', title: 'Sundhed.dk: Hovedpinekalender og hovedpinedagbog', url: 'https://www.sundhed.dk/borger/patienthaandbogen/hjerne-og-nerver/sygdomme/migraene/hovedpinekalender-og-hovedpinedagbog/', use: 'Hvad en dagbog og en kalender skal indeholde (bl.a. varighed og medicin).' },
    { kind: 'Klinisk information (Danmark)', title: 'Sundhed.dk Lægehåndbogen: Hovedpine (røde flag)', url: 'https://www.sundhed.dk/sundhedsfaglig/laegehaandbogen/neurologi/symptomer-og-tegn/hovedpine/', use: 'Faresignaler på hjælpesiden.' },
    { kind: 'Patientinformation (Danmark)', title: 'Sundhed.dk: Hovedpine, førstehjælp', url: 'https://www.sundhed.dk/borger/patienthaandbogen/akutte-sygdomme/foerstehjaelp/akutte-medicinske-tilstande/hovedpine/', use: 'Hvornår man skal tilkalde hjælp.' },
    { kind: 'Patientinformation (Danmark)', title: 'Sundhed.dk: Kæmpecelle arteritis', url: 'https://www.sundhed.dk/borger/patienthaandbogen/knogler-muskler-og-led/sygdomme/oevrige-sygdomme/kaempecelle-arteritis/', use: 'Ny hovedpine efter 50 år med tyggesmerter eller synsforstyrrelser.' },
    { kind: 'Klinisk information (Danmark)', title: 'Sundhed.dk Lægehåndbogen: Medicin/stofrelateret hovedpine (Nationalt Videnscenter for Hovedpine og Dansk Hovedpine Selskab)', url: 'https://www.sundhed.dk/sundhedsfaglig/laegehaandbogen/neurologi/tilstande-og-sygdomme/hovedpine/medicin-stofrelateret-hovedpine/', use: 'Medicinoverforbrug og brugen af hovedpinedagbog.' },
    { kind: 'Klassifikation', title: 'ICHD-3 afsnit 8.2: Medication-overuse headache', url: 'https://ichd-3.org/8-headache-attributed-to-a-substance-or-its-withdrawal/8-2-medication-overuse-headache-moh/', use: 'Hvordan medicindage tælles pr. klasse (10 eller 15 dage), og at grænserne bygger på ekspertvurdering.' },
    { kind: 'Klassifikation', title: 'ICHD-3 afsnit 8.2.3: Ikke-opioide smertestillende som én klasse', url: 'https://ichd-3.org/8-headache-attributed-to-a-substance-or-its-withdrawal/8-2-medication-overuse-headache-moh/8-2-3-simple-analgesic-overuse-headache/', use: 'Paracetamol og NSAID tælles samlet.' },
    { kind: 'Klinisk retningslinje (England)', title: 'NICE CG150: Headaches in over 12s', url: 'https://www.nice.org.uk/guidance/cg150', use: 'Brug af dagbog til diagnose og opfølgning. Opdateret senest juni 2025; afsnittet om behandling er under revision.' },
    { kind: 'Forskning (usikker)', title: 'Giffin m.fl. 2003: Premonitory symptoms in migraine', url: 'https://pubmed.ncbi.nlm.nih.gov/12654956/', use: 'Træthed, koncentrationsbesvær og stiv nakke kan komme før et anfald.' },
    { kind: 'Forskning (usikker)', title: 'Schulte m.fl. 2015: Triggers og tidlige symptomer hos 1010 patienter', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4385011', use: 'Mange oplevede "triggere" kan være tidlige symptomer.' },
    { kind: 'Forskning (usikker)', title: 'Turner m.fl. 2014: Nighttime snacking, stress, and migraine activity', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC3959563', use: 'Metodevalg: kun dage efter en hovedpinefri dag bruges i sammenligningen.' },
    { kind: 'Forskning (usikker)', title: 'Holsteen m.fl. 2020: Migræneanfald kunne ikke forudsiges ud fra selvrapporterede triggere', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9645460', use: 'Derfor forudsiger appen ikke anfald.' },
    { kind: 'Forskning (usikker)', title: 'Peris m.fl. 2017: Personlige triggere hos den enkelte (N=1)', url: 'https://pubmed.ncbi.nlm.nih.gov/27179352/', use: 'Personlige mønstre fra dagbog bør efterprøves ved at ændre én faktor ad gangen.' },
    { kind: 'Forskning (usikker)', title: 'Houle m.fl.: Antagelser bag at tildele triggere en årsagsrolle', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC5421357', use: 'Hvorfor sammenlignelige dage er svære at finde i hverdagen.' },
    { kind: 'Praktisk oplysning', title: 'Region Nordjylland: Akut hjælp', url: 'https://rn.dk/akut', use: 'Lægevagtens nummer.' },
    { kind: 'Praktisk oplysning', title: 'Region Syddanmark: Lægevagten', url: 'https://en.regionsyddanmark.dk/healthcare/emergency-medical-services/medical-helpline', use: 'Lægevagtens nummer.' },
    { kind: 'Praktisk oplysning', title: 'Aarhus Kommune: Lægevagten i Region Midtjylland', url: 'https://international.aarhus.dk/live/health/acute-illness-injuries-and-emergencies', use: 'Lægevagtens nummer.' },
    { kind: 'Praktisk oplysning', title: 'Region Hovedstaden: Akuttelefonen 1813', url: 'https://www.regionh.dk/english/healthcare-services/emergency/pages/emergency-helpline-1813.aspx', use: 'Akuttelefonens nummer.' },
    { kind: 'Praktisk oplysning', title: 'Region Østdanmark, 17.8.2026: 1813 og 1818 fortsætter', url: 'https://via.ritzau.dk/pressemeddelelse/15093826/regioner-styrker-den-akutte-hjaelp-til-borgere-i-psykisk-krise', use: 'Numrene gælder fortsat efter sammenlægningen.' },
  ];

  const PRODUCT_CHOICES = [
    'En dag tæller som hovedpinedag, hvis du har svaret ja, eller et registreret forløb dækker dagen.',
    'Et forløb uden sluttid tæller kun som sikker hovedpine til det tidspunkt, du sidst har bekræftet det.',
    'Ved modstridende oplysninger tæller dagen som hovedpinedag (eller medicindag), indtil du selv har afklaret det.',
    'Statistik bruger kun dage med svar. Manglende dage vises altid og regnes aldrig op.',
    'Faktorer sammenlignes kun på dage efter en hovedpinefri dag, så en ny hovedpine kan skelnes fra en fortsættelse.',
    'Dagens faktorer sammenlignes med ny hovedpine dagen efter. Søvn og hedeture gælder natten eller døgnet op til dagen.',
    '"Lidt" og "meget" sammenlignes hver for sig med "normalt". "Ved ikke" og ubesvarede faktorer udelades.',
    'En forskel kaldes kun "tydelig", hvis den holder efter korrektion for, at mange faktorer testes på én gang (Benjamini–Hochberg, q ≤ 0,10). "Mulig" betyder p < 0,20 uden korrektion. Der kræves mindst 8 sammenlignelige dage i hver gruppe og 5 nye hovedpiner.',
    'Selv en tydelig forskel viser en sammenhæng i dine data, ikke en årsag. Den bedste prøve er at skrue på én ting ad gangen i 3–4 uger.',
    'Migrænedage er dine egne markeringer. Appen stiller ingen diagnose.',
  ];

  return { CHECKED, FACTOR_CATALOG, KINDS, CATEGORIES, templateFor, REGIONS, SOURCES, PRODUCT_CHOICES };
});
