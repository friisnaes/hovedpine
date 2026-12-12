/* Hovedpinedagbog – tekster, valgmuligheder og kilder.
   Kontrolleret mod kilderne 12. december 2026. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HC = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CHECKED = '12. december 2026';

  /* Observationsfaktorer. Hver har ét neutralt spørgsmål, en fast definition,
     "ved ikke", og en på forhånd valgt tidsrelation (lag) til sammenligningen:
     lag 0 = værdien på samme dato (bruges kun for natten op til dagen),
     lag 1 = værdien fra dagen før, så faktoren ligger før en eventuel ny hovedpine. */
  const FACTOR_TEMPLATES = [
    { type: 'sleep_hours', name: 'Søvn (timer)', question: 'Hvor mange timer sov du i nat, omtrent?',
      definition: 'Natten op til denne dag. Tid i søvn, ikke tid i sengen. Et skøn er fint.',
      options: [['lt6', 'Under 6 timer'], ['6to8', '6–8 timer'], ['gt8', 'Over 8 timer']],
      lag: 0, groupA: ['lt6'], groupALabel: 'Under 6 timers søvn natten før', groupB: ['6to8', 'gt8'], groupBLabel: '6 timer eller mere' },
    { type: 'sleep_quality', name: 'Søvnkvalitet', question: 'Hvordan sov du i nat?',
      definition: 'Din egen oplevelse af natten op til denne dag.',
      options: [['good', 'Godt'], ['mid', 'Middel'], ['poor', 'Dårligt']],
      lag: 0, groupA: ['poor'], groupALabel: 'Dårlig nat', groupB: ['good', 'mid'], groupBLabel: 'God eller middel nat' },
    { type: 'skipped_meal', name: 'Oversprunget måltid', question: 'Sprang du et hovedmåltid over i dag?',
      definition: 'Morgenmad, frokost eller aftensmad, som du normalt spiser, men ikke fik.',
      options: [['no', 'Nej'], ['yes', 'Ja']],
      lag: 1, groupA: ['yes'], groupALabel: 'Dagen efter et oversprunget måltid', groupB: ['no'], groupBLabel: 'Dagen efter ingen oversprungne måltider' },
    { type: 'fluid', name: 'Væske', question: 'Hvor meget drak du i dag i forhold til normalt?',
      definition: 'Vand, te, kaffe og anden drikke samlet, sammenlignet med en almindelig dag for dig.',
      options: [['less', 'Mindre end normalt'], ['usual', 'Som normalt'], ['more', 'Mere end normalt']],
      lag: 1, groupA: ['less'], groupALabel: 'Dagen efter mindre væske', groupB: ['usual', 'more'], groupBLabel: 'Dagen efter normal eller mere væske' },
    { type: 'caffeine', name: 'Koffein', question: 'Hvor meget koffein fik du i dag i forhold til normalt?',
      definition: 'Kaffe, te, cola og energidrik, sammenlignet med en almindelig dag for dig.',
      options: [['less', 'Mindre end normalt'], ['usual', 'Som normalt'], ['more', 'Mere end normalt']],
      lag: 1, groupA: ['less', 'more'], groupALabel: 'Dagen efter mere eller mindre end normalt', groupB: ['usual'], groupBLabel: 'Dagen efter normal mængde' },
    { type: 'alcohol', name: 'Alkohol', question: 'Drak du alkohol i dag?',
      definition: 'En genstand er fx et glas vin, en almindelig øl eller 4 cl spiritus.',
      options: [['none', 'Nej'], ['1to2', '1–2 genstande'], ['3plus', '3 eller flere']],
      lag: 1, groupA: ['1to2', '3plus'], groupALabel: 'Dagen efter alkohol', groupB: ['none'], groupBLabel: 'Dagen efter ingen alkohol' },
    { type: 'stress', name: 'Stress', question: 'Hvor stresset følte du dig i dag?',
      definition: 'Din egen vurdering af dagen som helhed.',
      options: [['low', 'Lidt eller slet ikke'], ['some', 'Noget'], ['high', 'Meget']],
      lag: 1, groupA: ['high'], groupALabel: 'Dagen efter en meget stresset dag', groupB: ['low', 'some'], groupBLabel: 'Dagen efter mindre stress' },
    { type: 'exercise', name: 'Motion', question: 'Motionerede du i dag?',
      definition: 'Mindst 20 minutter samlet, hvor pulsen kom op (fx rask gang, cykling, svømning).',
      options: [['no', 'Nej'], ['yes', 'Ja']],
      lag: 1, groupA: ['yes'], groupALabel: 'Dagen efter motion', groupB: ['no'], groupBLabel: 'Dagen efter ingen motion' },
    { type: 'screen', name: 'Skærmbrug', question: 'Hvor meget skærmtid havde du i dag i forhold til normalt?',
      definition: 'Telefon, tablet, computer og tv samlet, sammenlignet med en almindelig dag for dig.',
      options: [['less', 'Mindre end normalt'], ['usual', 'Som normalt'], ['more', 'Mere end normalt']],
      lag: 1, groupA: ['more'], groupALabel: 'Dagen efter mere skærmtid', groupB: ['less', 'usual'], groupBLabel: 'Dagen efter normal eller mindre' },
    { type: 'hotflash', name: 'Nattesved eller hedeture', question: 'Har du haft nattesved eller hedeture det seneste døgn?',
      definition: 'Det seneste døgn op til registreringen.',
      options: [['no', 'Nej'], ['some', 'Lidt'], ['much', 'Meget']],
      lag: 0, groupA: ['some', 'much'], groupALabel: 'Døgn med nattesved eller hedeture', groupB: ['no'], groupBLabel: 'Døgn uden' },
    { type: 'activity', name: 'Selvvalgt aktivitet', custom: true,
      question: 'Har du {X} i over 1 time i dag?',
      definition: 'Samlet over 1 time i løbet af dagen.',
      suggestions: ['strikket', 'siddet i sofaen', 'lavet husarbejde', 'arbejdet ved computer'],
      options: [['no', 'Nej'], ['yes', 'Ja']],
      lag: 1, groupA: ['yes'], groupALabel: 'Dagen efter', groupB: ['no'], groupBLabel: 'Dagen efter ikke' },
  ];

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
    { kind: 'Praktisk oplysning', title: 'Region Nordjylland: Akut hjælp', url: 'https://rn.dk/akut', use: 'Lægevagtens nummer.' },
    { kind: 'Praktisk oplysning', title: 'Region Syddanmark: Lægevagten', url: 'https://en.regionsyddanmark.dk/healthcare/emergency-medical-services/medical-helpline', use: 'Lægevagtens nummer.' },
    { kind: 'Praktisk oplysning', title: 'Aarhus Kommune: Lægevagten i Region Midtjylland', url: 'https://international.aarhus.dk/live/health/acute-illness-injuries-and-emergencies', use: 'Lægevagtens nummer.' },
    { kind: 'Praktisk oplysning', title: 'Region Hovedstaden: Akuttelefonen 1813', url: 'https://www.regionh.dk/english/healthcare-services/emergency/pages/emergency-helpline-1813.aspx', use: 'Akuttelefonens nummer.' },
    { kind: 'Praktisk oplysning', title: 'Region Østdanmark, 17.8.2026: 1813 og 1818 fortsætter', url: 'https://via.ritzau.dk/pressemeddelelse/15093826/regioner-styrker-den-akutte-hjaelp-til-borgere-i-psykisk-krise', use: 'Numrene gælder fortsat efter sammenlægningen.' },
  ];

  const PRODUCT_CHOICES = [
    'En dag tæller som hovedpinedag, hvis du har svaret ja, eller et registreret forløb dækker dagen.',
    'Et forløb uden sluttid tæller kun som sikker hovedpine til det tidspunkt, du sidst har bekræftet det. Dagene derefter står som "uafklaret" og tæller ikke med.',
    'Ved modstridende oplysninger tæller dagen som hovedpinedag (eller medicindag), indtil du selv har afklaret det. Intet slettes uden dit valg.',
    'Statistik bruger kun dage med svar. Manglende dage vises altid og regnes aldrig op til en hel måned.',
    'Sammenligningen af en faktor bruger kun dage efter en bekræftet hovedpinefri dag og kræver mindst 5 dage i hver gruppe og mindst 3 nye hovedpiner i alt. Ellers vises kun tidslinjen.',
    'Dagsfaktorer sammenlignes med hovedpine dagen efter, så faktoren ligger før hovedpinen i tid. Søvn og hedeture gælder natten eller døgnet op til dagen.',
    'Migrænedage er dine egne markeringer. Appen stiller ingen diagnose.',
  ];

  return { CHECKED, FACTOR_TEMPLATES, REGIONS, SOURCES, PRODUCT_CHOICES };
});
