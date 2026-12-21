// ==UserScript==
// @name            Mobile.de Ausstattungssuche mit modernem Popup & Import/Export (Generalisiertes Merging mit Merge-Konfiguration)
// @namespace       https://github.com/jxnxtxan/Mobile.de
// @version         2.16.59
// @author          jxnxtxan
// @description     Sucht bestimmte Ausstattungen & Technische Daten auf mobile.de. Preisbewertung mit Ausstattungs-Korrektur (VIP + SRP). Token-basierte Match-Engine, SPA-Robustheit, Konfig-Popup mit Filter, Drag&Drop, Reset, Backup und Schema-Versionierung.
// @description:en  Highlights chosen equipment and technical data on mobile.de listings and rates used-car prices adjusted for equipment (detail and search result pages). Config popup with import/export.
// @license         MIT
// @icon            https://www.google.com/s2/favicons?sz=64&domain=mobile.de
// @homepage        https://github.com/jxnxtxan/Mobile.de
// @homepageURL     https://github.com/jxnxtxan/Mobile.de
// @source          https://github.com/jxnxtxan/Mobile.de.git
// @supportURL      https://github.com/jxnxtxan/Mobile.de/issues
// @downloadURL     https://raw.githubusercontent.com/jxnxtxan/Mobile.de/main/mobile-ausstattungssuche.js
// @updateURL       https://raw.githubusercontent.com/jxnxtxan/Mobile.de/main/mobile-ausstattungssuche.js
// @match           http://suchen.mobile.de/fahrzeuge/details.html*
// @match           https://suchen.mobile.de/fahrzeuge/details.html*
// @match           http://suchen.mobile.de/auto-inserat/*
// @match           https://suchen.mobile.de/auto-inserat/*
// @match           http://suchen.mobile.de/fahrzeuge/search.html*
// @match           https://suchen.mobile.de/fahrzeuge/search.html*
// @grant           GM_getValue
// @grant           GM_registerMenuCommand
// @grant           GM_setValue
// @grant           unsafeWindow
// @run-at          document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  const SCHEMA_VERSION = 14;
  const PAGE_UI_Z_INDEX = 2147483e3;
  const POPUP_OVERLAY_Z_INDEX = 2147483647;
  const STORAGE_KEYS = {
    config: "mobilede_config",
    techConfig: "mobilede_techconfig",
    mergeGroups: "mobilede_mergeGruppen",
    featureFlags: "mobilede_feature_flags",
    version: "mobilede_config_version",
    backupPrefix: "mobilede_config_backup_"
  };
  const FEATURE_FLAG_DEFINITIONS = [
    {
      key: "mapsLink",
      title: "Standort als Google-Maps-Link",
      description: 'Macht Standort-Texte (z.B. „DE-92690 Pressath") anklickbar. Ein Klick öffnet Google Maps mit der Adresse als Suche.',
      default: true
    },
    {
      key: "autoMode",
      title: "Automodus (vollständige Ausstattungsliste)",
      description: "Zeigt alle Einträge aus Ausstattungsliste und strukturierter Beschreibung. Treffer aus deiner Konfiguration werden farbig hervorgehoben. Unbekannte Zeilen können per „+ Konfig“ ins Popup übernommen werden.",
      default: false
    }
  ];
  const LIST_ORDER_DEFAULT = {
    mode: "alphabet",
    scopes: {
      ausstattungFavorites: false,
      ausstattung: false,
      tech: false
    },
    applyToVehicleResults: false
  };
  const SRP_SORT_OPTIONS = [
    { id: "rel_up", label: "Standard-Sortierung", sb: "rel", od: "up" },
    { id: "p_up", label: "Preis (niedrigster zuerst)", sb: "p", od: "up" },
    { id: "p_down", label: "Preis (höchster zuerst)", sb: "p", od: "down" },
    { id: "ml_up", label: "Kilometerstand (niedrigster zuerst)", sb: "ml", od: "up" },
    { id: "ml_down", label: "Kilometerstand (höchster zuerst)", sb: "ml", od: "down" },
    { id: "fr_up", label: "Erstzulassung (älteste zuerst)", sb: "fr", od: "up" },
    { id: "fr_down", label: "Erstzulassung (jüngste zuerst)", sb: "fr", od: "down" },
    { id: "doc_up", label: "Inserate (älteste zuerst)", sb: "doc", od: "up" },
    { id: "doc_down", label: "Inserate (neueste zuerst)", sb: "doc", od: "down" }
  ];
  const SRP_SORT_DEFAULT = { enabled: true, sortId: "p_up" };
  const PRICE_RATING_LEVELS = [
    { id: "VERY_GOOD", label: "Sehr guter Preis" },
    { id: "GOOD", label: "Guter Preis" },
    { id: "FAIR", label: "Fairer Preis" },
    { id: "INCREASED", label: "Erhöhter Preis" },
    { id: "HIGH", label: "Hoher Preis" }
  ];
  const PRICE_RATING_DEFAULT = {
    enabled: true,
    enabledVip: true,
    enabledSrp: true,
    mobileFallback: true,
    useModelRange: true,
    keyUseMileage: true,
    keyUseYear: true,
    keyUsePower: true,
    keyKmBucket: 5e3,
    keyYearBucket: 1,
    keyPowerBucket: 10,
    onlyFavoriteWeights: false,
    minComparables: 10,

aufschlagModus: "prozent",
    punktZuProzent: 0.03,
    punktZuEuro: 800,
    maxAdjustPct: 0.2,
    kmToleranceAbs: 1e4,
    yearTolerance: 1,
    powerToleranceKw: 0,
    thresholds: [
      { maxPct: -0.12, level: 0 },
      { maxPct: -0.04, level: 1 },
      { maxPct: 0.04, level: 2 },
      { maxPct: 0.12, level: 3 },
      { maxPct: Infinity, level: 4 }
    ]
  };
  const DEFAULT_PREIS_GEWICHT_BY_ANZEIGE = {
    "head-up display": 2.5,
    "360 grad kamera": 2,
    "panoramadach": 1.8,
    "matrix scheinwerfer": 1.5,
    "bang & olufsen sound system": 2,
    "burmester sound system": 2.5,
    "harman kardon sound system": 1.5,
    "bose sound system": 1.2,
    "elektr. sitzeinstellung mit memory-funktion": 1.2,
    "anhängerkupplung": 1,
    "abstandstempomat": 1,
    "nachtsicht assistent": 1.5,
    "laser licht": 1.5,
    "luftfederung": 1.5,
    "massagesitze": 1,
    "sitzbelüftung": 1,
    "standheizung": 1,
    "softclose": 0.8,
    "standbelüftung": 0.5,
    "akustikverglasung": 0.5,
    "seitenscheiben akustikverglasung": 0.5,
    "volldigitales kombiinstrument": 0.5,
    "totwinkel-assistent": 0.5,
    "dachhimmel alcantara": 0.5,
    "lenkradheizung": 0.3,
    "hinterachslenkung": 1,
    "keramikbremse": 2,
    "adaptives fahrwerk": 1,
    "lederausstattung": 1,
    "4-zonen-klimaautomatik": 0.5
  };
  const PRICE_COHORT_CACHE_PREFIX = "mobilede_price_cohort_";
  const PRICE_RATING_CACHE_PREFIX = "mobilede_price_rating_";
  const PRICE_COHORT_NARROW_SPREAD = 0.05;
  const PRICE_RATING_UI_CACHE_PREFIX = "mobilede_price_rating_ui_";
  const PRICE_VIP_EQUIP_CACHE_PREFIX = "mobilede_price_vip_equip_";
  const PRICE_DATA_STORE_KEY = "mobilede_price_data_store_v1";
  const PRICE_DATA_STORE_VERSION = 1;
  const PRICE_DATA_STORE_MAX_ADS = 1500;
  const PRICE_DATA_STORE_MAX_COHORTS = 500;
  const MAKE_MODEL_CACHE_PREFIX = "mobilede_mkmd_models_";
  const MAKE_MODEL_AD_CACHE_PREFIX = "mobilede_mkmd_ad_";
  const MAKE_NAMES_CACHE_KEY = "mobilede_mkmd_make_names";
  const PRICE_COHORT_CACHE_TTL_MS = 20 * 60 * 1e3;
  const PRICE_RATING_UI_CACHE_TTL_MS = 3 * 60 * 1e3;
  const DEBUG_SCOPE_DEFINITIONS = [
    { key: "price", label: "Preisbewertung", prefix: "[mobilede Preis]" },
    { key: "perf", label: "Performance", prefix: "[mobilede Perf]" },
    { key: "ausstattung", label: "Ausstattungssuche", prefix: "[mobilede Ausstattung]" },
    { key: "tech", label: "Technische Daten", prefix: "[mobilede Tech]" },
    { key: "merge", label: "Merge/Normalisierung", prefix: "[mobilede Merge]" },
    { key: "ui", label: "UI/Config", prefix: "[mobilede UI]" }
  ];
  const DEBUG_SCOPE_PREFIX = DEBUG_SCOPE_DEFINITIONS.reduce((acc, def) => {
    acc[def.key] = def.prefix;
    return acc;
  }, {});
  const suchKonfigurationenDefault = [
    { begriffe: ["360 grad", "360 kamera", "360 cam", "umfeld kamera", "surround cam"], anzeige: "360 Grad Kamera", farbe: "red", aktiv: true },
    { begriffe: ["scheiben abgedunk", "abgedunk scheib"], anzeige: "Abgedunkelte Scheiben", aktiv: true },
    { begriffe: ["anti blockiersystem", "antiblocksicherung", "abs brems"], anzeige: "ABS", aktiv: false },
    { begriffe: ["tempomat abstand", "adapt temp", "acc"], anzeige: "Abstandstempomat", farbe: "orange", aktiv: true },
    { begriffe: ["abstands warn", "distance warn"], anzeige: "Abstandswarner", aktiv: false },
    { begriffe: ["adapt kurv licht", "kurvenlicht adaptiv"], anzeige: "Adaptives Kurvenlicht", aktiv: true },
    { begriffe: ["adblue technologie", "adblue hinweis", "scr system"], anzeige: "AdBlue / SCR", aktiv: true },
    { begriffe: ["akustikverglasung", "akustik verglasung", "frontscheibe akus"], anzeige: "Akustikverglasung", aktiv: true },
    { begriffe: ["alarmanlage", "diebstahlwarnanlage"], anzeige: "Alarmanlage", aktiv: true },
    { begriffe: ["4wd", "allrad"], anzeige: "Allrad", farbe: "orange", aktiv: true },
    { begriffe: ["ambiente beleuchtung", "ambiente licht", "stimmungslicht"], anzeige: "Ambiente-Beleuchtung", aktiv: true },
    { begriffe: ["android auto"], anzeige: "Android Auto", aktiv: true },
    { begriffe: ["anhängevorrichtung", "anhängerkupplung", "ahk"], anzeige: "Anhängerkupplung", farbe: "red", aktiv: true, nurInFeatures: true },
    { begriffe: ["anhängevorrichtung schwenkbar", "anhängerkupplung schwenkbar"], anzeige: "Anhängerkupplung schwenkbar", aktiv: true },
    { begriffe: ["apple carplay", "apple car play"], anzeige: "Apple Carplay", aktiv: true },
    { begriffe: ["armlehne"], anzeige: "Armlehne", aktiv: false },
    { begriffe: ["aussen innen mit abblendautomat", "aussen innenspiegel mit abblendautomatik", "aeussen innen mit abblendautomatik", "aussen innenspiegel mit abblendautomatik und regensensor", "innen aussen spiegel abblend"], anzeige: "Außen-/Innenspiegel automatisch abblendend", aktiv: true },
    { begriffe: ["spiegel klappbar", "elek spiegel klapp", "außenspiegel anklappbar", "außenspiegel klappbar", "aussenspiegel elektr anklapp", "spiegel elektr anklappbar"], anzeige: "Außenspiegel anklappbar", aktiv: true },
    { begriffe: ["aussenspiegel mit abblendautomatik", "aeussenspiegel mit abblendautomatik"], anzeige: "Außenspiegel automatisch abblendend", aktiv: true },
    { begriffe: ["außenspiegel heizung", "außenspiegel beheiz", "außenspiegel heiz", "spiegel verstell und heizbar", "aussenspiegel verstell heizbar", "spiegel heizbar", "spiegel beheiz", "spiegel verstell heizbar"], anzeige: "Außenspiegel beheizbar", aktiv: true },
    { begriffe: ["außenspiegel elek verst", "elek spiegel", "aussenspiegel elektr verstell", "spiegel elektr verstell"], anzeige: "Außenspiegel elektr. verstellbar", aktiv: true },
    { begriffe: ["bang & olufsen", "b&o", "bang olufsen"], anzeige: "Bang & Olufsen Sound System", farbe: "red", aktiv: true, nurInFeatures: true },
    { begriffe: ["beats"], anzeige: "Beats Sound System", farbe: "red", aktiv: true, nurInFeatures: true },
    { begriffe: ["berganfahrassist", "berganfahr", "hill start", "hill hold", "anfahrassist"], anzeige: "Berganfahrassistent", aktiv: true },
    { begriffe: ["bi xenon", "scheinwerfer xenon", "xenon scheinwerfer"], anzeige: "Bi-/Xenon-Scheinwerfer", aktiv: true },
    { begriffe: ["bluetooth", "blue tooth"], anzeige: "Bluetooth", aktiv: true },
    { begriffe: ["bose"], anzeige: "BOSE Sound System", farbe: "red", aktiv: true },
    { begriffe: ["brems assist", "brake assist"], verboten: ["notbrems", "not brems"], anzeige: "Bremsassistent", aktiv: true },
    { begriffe: ["burmester"], anzeige: "Burmester Sound System", farbe: "red", aktiv: true, nurInFeatures: true },
    { begriffe: ["business paket professional", "business paket"], anzeige: "Business Paket", aktiv: true },
    { begriffe: ["canton"], anzeige: "Canton Sound System", farbe: "red", aktiv: true, nurInFeatures: true },
    { begriffe: ["dachhimmel alcantara", "himmel alcant"], anzeige: "Dachhimmel Alcantara", aktiv: true },
    { begriffe: ["dachhimmel anth", "himmel anth", "dachhimmel schwarz", "dachhim schwarz"], anzeige: "Dachhimmel Anthrazit / Schwarz", aktiv: true },
    { begriffe: ["elek fenst"], anzeige: "Elektr. Fensterheber", aktiv: true },
    { begriffe: ["elek heckklappe"], anzeige: "Elektr. Heckklappe", aktiv: true },
    { begriffe: ["sitz elek verstell", "sitzeinstellung", "sitz einstellung", "elektr sitz"], anzeige: "Elektr. Sitzeinstellung", aktiv: true },
    { begriffe: ["memory sitz", "sitz memory", "sitz elek verstell memory"], anzeige: "Elektr. Sitzeinstellung mit Memory-Funktion", farbe: "red", aktiv: true },
    { begriffe: ["elek wegfahrsperre", "elektrisch wegfahrsper", "wegfahrsperre elek"], anzeige: "Elektr. Wegfahrsperre", aktiv: false },
    { begriffe: ["elektronisches stabilit", "fahrstabilität", "fahrstabilitaet"], anzeige: "ESP", aktiv: true },
    { begriffe: ["blendfrei fernlicht", "anti blend licht", "fernlicht assist", "auto fernlicht"], anzeige: "Fernlicht Assistent", farbe: "orange", aktiv: true },
    { begriffe: ["freisprecheinrichtung", "freisprechanlage", "hands free einricht"], anzeige: "Freisprecheinrichtung", aktiv: true },
    { begriffe: ["garantie"], anzeige: "Garantie", aktiv: false },
    { begriffe: ["harman kardon", "h&k", "harman"], anzeige: "Harman Kardon Sound System", farbe: "red", aktiv: true, nurInFeatures: true },
    { begriffe: ["head up", "head-up", "hud"], anzeige: "Head-Up Display", farbe: "red", aktiv: true },
    { begriffe: ["heckantrieb", "antrieb heck"], anzeige: "Heckantrieb", aktiv: false },
    { begriffe: ["induktiv laden", "induktion laden", "induktionsladen", "wireless charge"], anzeige: "Induktionsladeschale für Smartphone (Wireless Charging)", aktiv: false },
    { begriffe: ["innenraumfilter aktiv", "innenraum aktivkohlefilt", "aktivkohle geruchs", "innenraumfilter geruch"], anzeige: "Innenraumfilter Aktivkohle", aktiv: true },
    { begriffe: ["innenspiegel abblend", "inne spiegel auto"], anzeige: "Innenspiegel autom. abblendend", aktiv: true },
    { begriffe: ["klima automatik", "klimaautomatic", "klima autom"], anzeige: "Klimaautomatik", aktiv: false },
    { begriffe: ["lederlenkrad", "leder lenkrad"], anzeige: "Lederlenkrad", aktiv: false },
    { begriffe: ["lenkradheizung", "beheizbares lenkrad", "lenkrad heizung", "lenkrad beheiz"], anzeige: "Lenkradheizung", aktiv: true },
    { begriffe: ["lichtsensor"], anzeige: "Lichtsensor", aktiv: true },
    { begriffe: ["matrix led", "matrix scheinwerfer", "matrix beam", "matrix licht"], anzeige: "Matrix Scheinwerfer", farbe: "red", aktiv: true },
    { begriffe: ["multifunktionslenkrad", "multifunktion lenkrad", "multifunk lenkr"], anzeige: "Multifunktionslenkrad", aktiv: true },
    { begriffe: ["nebelscheinwerfer", "nebel scheinwerfer"], anzeige: "Nebelscheinwerfer", aktiv: false },
    { begriffe: ["panorama", "panoramadach", "glas dach"], anzeige: "Panoramadach", farbe: "orange", aktiv: true },
    { begriffe: ["panorama schiebedach", "schiebedach panorama", "panorama schieb"], verboten: ["ohne panorama"], anzeige: "Panoramadach elektr. schiebbar", farbe: "orange", aktiv: true },
    { begriffe: ["pdc", "park dist contr"], anzeige: "Park-Distance-Control", aktiv: true },
    { begriffe: ["park assist", "park hilfe"], anzeige: "Parkassistent", aktiv: true },
    { begriffe: ["porsche dynam licht", "porsche dynamic light", "dynam licht syst"], verboten: ["licht system plus", "porsche dynam licht plus"], anzeige: "Porsche Dynamic Light System (PDLS)", aktiv: true },
    { begriffe: ["pdls plus", "porsche dynam licht plus", "dynam licht system plus"], anzeige: "Porsche Dynamic Light System Plus (PDLS+)", aktiv: true },
    { begriffe: ["quattro"], anzeige: "Quattro / Allrad", farbe: "orange", aktiv: true },
    { begriffe: ["radio dab", "empfang dab", "radioempfang dab", "radio digital dab"], anzeige: "Radio digital (DAB / DAB+)", aktiv: true },
    { begriffe: ["regensensor"], anzeige: "Regensensor", aktiv: true },
    { begriffe: ["reifen druck", "druck kontrolle"], anzeige: "Reifendruck Kontrollsystem", aktiv: true },
    { begriffe: ["rückfahrkamera", "rückfahrkamerasystem"], anzeige: "Rückfahrkamera", aktiv: true },
    { begriffe: ["scheckheft gepflegt", "scheckheft"], anzeige: "Scheckheftgepflegt", farbe: "red", aktiv: true },
    { begriffe: ["keyless", "schlüssel frei", "schlüssellose zentral"], anzeige: "Schlüssellose Zentralverriegelung (Keyless)", farbe: "orange", aktiv: true },
    { begriffe: ["seiten airbag", "airbag seite"], anzeige: "Seitenairbag", aktiv: false },
    { begriffe: ["seitenscheibe akus", "türscheiben akus", "seitenscheibe verglasung"], anzeige: "Seitenscheiben Akustikverglasung", aktiv: true, nurInFeatures: true },
    { begriffe: ["sitzbelüftung", "sitz belüftung", "sitzkühlung", "sitz kühlung"], anzeige: "Sitzbelüftung", farbe: "red", aktiv: true },
    { begriffe: ["sitzheizung", "sitz heizung", "heizung sitz"], anzeige: "Sitzheizung", farbe: "orange", aktiv: true },
    { begriffe: ["servoschließung tür", "soft close", "softclose"], verboten: ["pedal", "virtuell"], anzeige: "Softclose", aktiv: true },
    { begriffe: ["sonnenschutzverglasung"], anzeige: "Sonnenschutzverglasung", aktiv: true },
    { begriffe: ["sonnenschutzverglasung abgedunkelt"], anzeige: "Sonnenschutzverglasung abgedunkelt", aktiv: true },
    { begriffe: ["spurhalte assist", "lane assist"], anzeige: "Spurhalteassistent", aktiv: true },
    { begriffe: ["standbelüf"], anzeige: "Standbelüftung", aktiv: true },
    { begriffe: ["standheizung", "standhei"], anzeige: "Standheizung", aktiv: true },
    { begriffe: ["start stop", "auto stop"], anzeige: "Start/Stopp-Automatik", aktiv: true },
    { begriffe: ["tempolimit anzeige", "tempo limit hinwe", "geschwind limit hinwe"], anzeige: "Tempolimit-Anzeige", aktiv: true },
    { begriffe: ["totwinkel", "blind spot"], anzeige: "Totwinkel-Assistent", aktiv: true },
    { begriffe: ["traktionskontrolle", "traction control", "traktio kontr", "antischlupf", "antrieb schlupf", "asr"], anzeige: "Traktionskontrolle", aktiv: false },
    { begriffe: ["verkehrszeichen", "road sign"], anzeige: "Verkehrszeichenerkennung", aktiv: true },
    { begriffe: ["digital cockpit", "virtual cockpit", "volldigit kombiinstrument", "kombiinstrument digital"], anzeige: "Volldigitales Kombiinstrument", aktiv: true },
    { begriffe: ["winter paket", "kalt paket"], anzeige: "Winterpaket", aktiv: true },
    { begriffe: ["zentral verriegelung", "central lock", "zentralverriegelung"], anzeige: "Zentralverriegelung", aktiv: true },
{ begriffe: ["4 zonen klima", "vier zonen klima", "4 zonen klimaautomatik"], anzeige: "4-Zonen-Klimaautomatik", aktiv: true },
    { begriffe: ["adaptives fahrwerk", "adaptive fahrwerk", "daempferregelung", "adaptive daempfer", "dynamic chassis control"], verboten: ["luft"], anzeige: "Adaptives Fahrwerk", aktiv: true },
    { begriffe: ["hinterachslenkung", "allradlenkung", "hinterradlenkung", "integral aktivlenkung", "all wheel steering"], anzeige: "Hinterachslenkung", farbe: "orange", aktiv: true },
    { begriffe: ["keramikbremse", "keramik bremse", "carbon keramik", "ceramic brake", "pccb"], anzeige: "Keramikbremse", farbe: "red", aktiv: true },
    { begriffe: ["laserlicht", "laser licht", "laserscheinwerfer", "laser scheinwerfer"], anzeige: "Laser Licht", farbe: "orange", aktiv: true },
    { begriffe: ["lederausstattung", "leder ausstattung", "vollleder", "nappaleder", "ledersitze"], verboten: ["kunstleder", "teilleder", "lederoptik"], anzeige: "Lederausstattung", aktiv: true },
    { begriffe: ["luftfederung", "luftfahrwerk", "air suspension"], anzeige: "Luftfederung", farbe: "orange", aktiv: true },
    { begriffe: ["massagesitz", "massage sitz", "massagefunktion", "sitzmassage"], anzeige: "Massagesitze", farbe: "orange", aktiv: true },
    { begriffe: ["nachtsicht", "night vision", "nachtsichtassistent"], anzeige: "Nachtsicht Assistent", farbe: "orange", aktiv: true }
  ];
  const techDataKonfigurationenDefault = [
    { begriff: "Fahrzeugzustand", aktiv: true },
    { begriff: "Erstzulassung", aktiv: true },
    { begriff: "Innenausstattung", aktiv: true },
    { begriff: "Farbe (Hersteller)", aktiv: true },
    { begriff: "Farbe", aktiv: true }
  ];
  const mergeGruppenConfigDefault = [
    { basis: "außenspiegel", order: ["elektr. verstellbar", "beheizbar", "anklappbar", "automatisch abblend."], aktiv: true }
  ];
  function gmGetValue(key, defaultValue) {
    return GM_getValue(key, defaultValue);
  }
  function gmSetValue(key, value) {
    GM_setValue(key, value);
  }
  function gmRegisterMenuCommand(caption, onClick) {
    if (typeof GM_registerMenuCommand !== "function") return;
    try {
      GM_registerMenuCommand(caption, onClick);
    } catch (e) {
    }
  }
  function ladeConfig(key) {
    try {
      const str = gmGetValue(key, null);
      if (!str) return null;
      return JSON.parse(str);
    } catch (e) {
      console.warn("Fehler beim Laden der Konfiguration:", key, e);
      return null;
    }
  }
  function speichereConfig(key, data) {
    try {
      gmSetValue(key, JSON.stringify(data));
    } catch (e) {
      console.error("Fehler beim Speichern der Konfiguration:", key, e);
    }
  }
  const runtimeState = {
    suchKonfigurationen: [],
    techDataKonfigurationen: [],
    mergeGruppenConfig: [],
    featureFlags: {},
    pendingAusstattungPrefill: null
  };
  function srpSortDefault() {
    return JSON.parse(JSON.stringify(SRP_SORT_DEFAULT));
  }
  function findSrpSortOption(sortId) {
    return SRP_SORT_OPTIONS.find((o) => o.id === sortId) || SRP_SORT_OPTIONS[0];
  }
  function mergeSrpSort(stored) {
    const d = srpSortDefault();
    if (!stored || typeof stored !== "object") return d;
    const sortId = SRP_SORT_OPTIONS.some((o) => o.id === stored.sortId) ? stored.sortId : d.sortId;
    return { enabled: stored.enabled !== false, sortId };
  }
  function priceRatingDefault() {
    const d = JSON.parse(JSON.stringify(PRICE_RATING_DEFAULT));
    d.thresholds = PRICE_RATING_DEFAULT.thresholds.map((t) => ({ ...t }));
    return d;
  }
  function intOr(value, fallback) {
    const n = parseInt(value, 10);
    return Number.isFinite(n) ? n : fallback;
  }
  function numOr(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }
  function clampInt(value, min, max, fallback) {
    const n = parseInt(value, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }
  function clampNum(value, min, max, fallback) {
    const n = typeof value === "number" ? value : parseFloat(String(value).replace(",", "."));
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }
  function thresholdsAscending(thresholds) {
    if (!Array.isArray(thresholds) || thresholds.length !== 5) return false;
    for (let i = 1; i < 4; i++) {
      if (!(thresholds[i].maxPct > thresholds[i - 1].maxPct)) return false;
    }
    return thresholds[4].maxPct === Infinity;
  }
  function mergePriceRating(stored) {
    const d = priceRatingDefault();
    if (!stored || typeof stored !== "object") return d;
    const out = { ...d, ...stored };
    if (Array.isArray(stored.thresholds) && stored.thresholds.length === 5) {
      out.thresholds = stored.thresholds.map((t, i) => {
        let maxPct = typeof t.maxPct === "number" ? t.maxPct : d.thresholds[i].maxPct;
        if (maxPct >= 999 || maxPct === null) maxPct = Infinity;
        return {
          maxPct,
          level: typeof t.level === "number" ? t.level : d.thresholds[i].level
        };
      });
      if (!thresholdsAscending(out.thresholds)) out.thresholds = d.thresholds;
    }
    out.enabled = stored.enabled !== false;
    out.useModelRange = stored.useModelRange !== false;
    out.keyUseMileage = stored.keyUseMileage !== false;
    out.keyUseYear = stored.keyUseYear !== false;
    out.keyUsePower = stored.keyUsePower !== false;
    out.keyKmBucket = Math.max(500, Math.min(5e4, intOr(out.keyKmBucket, d.keyKmBucket)));
    out.keyYearBucket = Math.max(1, Math.min(5, intOr(out.keyYearBucket, d.keyYearBucket)));
    out.keyPowerBucket = Math.max(1, Math.min(50, intOr(out.keyPowerBucket, d.keyPowerBucket)));
    out.onlyFavoriteWeights = stored.onlyFavoriteWeights === true;
    out.minComparables = Math.max(5, Math.min(50, intOr(out.minComparables, d.minComparables)));
    out.punktZuEuro = Math.max(100, Math.min(5e3, intOr(out.punktZuEuro, d.punktZuEuro)));
    out.punktZuProzent = Math.max(5e-3, Math.min(0.1, numOr(out.punktZuProzent, d.punktZuProzent)));
    if (stored.aufschlagModus === "euro" || stored.aufschlagModus === "prozent") {
      out.aufschlagModus = stored.aufschlagModus;
    } else {
      const eigenerEuroWert = typeof stored.punktZuEuro === "number" && stored.punktZuEuro !== d.punktZuEuro;
      out.aufschlagModus = eigenerEuroWert ? "euro" : "prozent";
    }
    out.maxAdjustPct = Math.max(0.05, Math.min(0.25, numOr(out.maxAdjustPct, d.maxAdjustPct)));
    out.kmToleranceAbs = Math.max(0, Math.min(2e5, intOr(out.kmToleranceAbs, d.kmToleranceAbs)));
    out.yearTolerance = Math.max(0, Math.min(3, intOr(out.yearTolerance, d.yearTolerance)));
    out.powerToleranceKw = Math.max(0, Math.min(80, intOr(out.powerToleranceKw, d.powerToleranceKw)));
    if (stored.kmToleranceAbs == null && typeof stored.kmTolerancePct === "number") {
      out.kmToleranceAbs = d.kmToleranceAbs;
    }
    if (stored.powerToleranceKw == null && typeof stored.powerTolerancePct === "number") {
      out.powerToleranceKw = d.powerToleranceKw;
    }
    return out;
  }
  function getPriceRating(flags) {
    return mergePriceRating(flags && flags.priceRating);
  }
  function isPriceRatingEnabled(prCfg) {
    const pr = prCfg || getPriceRating(runtimeState.featureFlags);
    return pr.enabled !== false;
  }
  function getSrpSort(flags) {
    return mergeSrpSort(flags && flags.srpSort);
  }
  const SRP_SORT_OVERRIDE_STORAGE_KEY = "mobilede_srp_sort_user_choice";
  const SRP_SORT_APPLIED_STORAGE_KEY = "mobilede_srp_sort_applied";
  const SRP_FINGERPRINT_EXCLUDE = new Set(["sb", "od", "ref", "refId", "page", "pageNumber", "offset"]);
  function srpSortParamsEqual(a, b) {
    return a && b && a.sb === b.sb && a.od === b.od;
  }
  function getStoredSrpSortApplied() {
    try {
      const raw = sessionStorage.getItem(SRP_SORT_APPLIED_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.fp !== "string") return null;
      return parsed;
    } catch (e) {
      return null;
    }
  }
  function markSrpSortApplied(fp, sb, od) {
    try {
      sessionStorage.setItem(SRP_SORT_APPLIED_STORAGE_KEY, JSON.stringify({ fp, sb, od }));
    } catch (e) {
    }
  }
  function clearStoredSrpSortApplied() {
    try {
      sessionStorage.removeItem(SRP_SORT_APPLIED_STORAGE_KEY);
    } catch (e) {
    }
  }
  function getStoredSrpUserChoice() {
    try {
      const raw = sessionStorage.getItem(SRP_SORT_OVERRIDE_STORAGE_KEY);
      if (!raw) return null;
      if (raw.charAt(0) === "{") {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.fp === "string") {
          return {
            fp: parsed.fp,
            sb: parsed.sb != null ? parsed.sb : null,
            od: parsed.od || "up"
          };
        }
      }
      if (raw.indexOf("/") !== -1) return { fp: raw, sb: null, od: "up" };
    } catch (e) {
    }
    return null;
  }
  function setStoredSrpUserChoice(choice) {
    try {
      sessionStorage.setItem(SRP_SORT_OVERRIDE_STORAGE_KEY, JSON.stringify(choice));
    } catch (e) {
    }
  }
  function clearStoredSrpUserChoice() {
    try {
      sessionStorage.removeItem(SRP_SORT_OVERRIDE_STORAGE_KEY);
    } catch (e) {
    }
  }
  function listOrderDefault() {
    return JSON.parse(JSON.stringify(LIST_ORDER_DEFAULT));
  }
  function mergeListOrder(stored) {
    const d = listOrderDefault();
    if (!stored || typeof stored !== "object") return d;
    return {
      ...d,
      ...stored,
      scopes: { ...d.scopes, ...stored.scopes || {} }
    };
  }
  function getConfigListUi(flags) {
    return flags && flags.configListUi === "split" ? "split" : "classic";
  }
  function mergeConfigListUi(stored, defaults) {
    const v = stored && stored.configListUi;
    return { ...defaults, configListUi: v === "split" ? "split" : "classic" };
  }
  function debugConfigDefault() {
    const scopes = {};
    DEBUG_SCOPE_DEFINITIONS.forEach((def) => {
      scopes[def.key] = false;
    });
    return { enabled: false, showSrpLogCard: false, scopes };
  }
  function mergeDebugConfig(stored, legacyFlags) {
    const d = debugConfigDefault();
    if (stored && typeof stored === "object") {
      const scopes = { ...d.scopes, ...stored.scopes || {} };
      return {
        enabled: stored.enabled === true,
        showSrpLogCard: stored.showSrpLogCard === true,
        scopes
      };
    }
    const hasLegacy = legacyFlags && typeof legacyFlags === "object";
    if (!hasLegacy) return d;
    const legacyPrice = legacyFlags.priceRatingDebug === true;
    const legacyPerf = legacyFlags.priceRatingPerfDebug === true;
    return {
      enabled: legacyPrice || legacyPerf,
      showSrpLogCard: stored && stored.showSrpLogCard === true,
      scopes: { ...d.scopes, price: legacyPrice, perf: legacyPerf }
    };
  }
  function getDebugConfig(flags) {
    const merged = mergeDebugConfig(flags && flags.debug, flags || runtimeState.featureFlags);
    return merged;
  }
  function isDebugEnabled(scope, flags) {
    const dbg = getDebugConfig(runtimeState.featureFlags);
    if (!dbg.enabled) return false;
    if (!scope) return true;
    return dbg.scopes[scope] === true;
  }
  function debugLog(scope, ...args) {
    if (!isDebugEnabled(scope)) return;
    const prefix = DEBUG_SCOPE_PREFIX[scope] || "[mobilede Debug]";
    console.info(prefix, ...args);
  }
  function persistDebugConfig(nextDebugConfig) {
    const merged = ladeFeatureFlags();
    merged.debug = mergeDebugConfig(nextDebugConfig, merged);
    merged.priceRatingDebug = merged.debug.enabled && merged.debug.scopes.price === true;
    merged.priceRatingPerfDebug = merged.debug.enabled && merged.debug.scopes.perf === true;
    speichereConfig(STORAGE_KEYS.featureFlags, merged);
    runtimeState.featureFlags = merged;
  }
  function withDerivedDebugMaster(dbg) {
    const scopes = { ...dbg && dbg.scopes || {} };
    const anyOn = Object.values(scopes).some((v) => v === true) || dbg && dbg.showSrpLogCard === true;
    return { ...dbg, scopes, enabled: !!anyOn };
  }
  function persistDebugDerived(patch) {
    const dbg = getDebugConfig(ladeFeatureFlags());
    const next = {
      ...dbg,
      ...patch,
      scopes: { ...dbg.scopes, ...patch && patch.scopes || {} }
    };
    persistDebugConfig(withDerivedDebugMaster(next));
  }
  function featureFlagsDefault() {
    const obj = {};
    FEATURE_FLAG_DEFINITIONS.forEach((d) => {
      obj[d.key] = !!d.default;
    });
    obj.listOrder = listOrderDefault();
    obj.srpSort = srpSortDefault();
    obj.priceRating = priceRatingDefault();
    obj.configListUi = "classic";
    obj.debug = debugConfigDefault();
    obj.priceRatingDebug = false;
    obj.priceRatingPerfDebug = false;
    return obj;
  }
  function ladeFeatureFlags() {
    const stored = ladeConfig(STORAGE_KEYS.featureFlags);
    const defaults = featureFlagsDefault();
    if (!stored || typeof stored !== "object") return defaults;
    const merged = mergeConfigListUi(stored, { ...defaults, ...stored });
    merged.listOrder = mergeListOrder(stored.listOrder);
    merged.srpSort = mergeSrpSort(stored.srpSort);
    merged.priceRating = mergePriceRating(stored.priceRating);
    merged.debug = mergeDebugConfig(stored.debug, stored);
    merged.priceRatingDebug = merged.debug.enabled && merged.debug.scopes.price === true;
    merged.priceRatingPerfDebug = merged.debug.enabled && merged.debug.scopes.perf === true;
    return merged;
  }
  function unionBegriffeMitDefaults(userConfig, defaults) {
    if (!Array.isArray(userConfig)) return userConfig;
    const defaultByAnzeige = new Map();
    defaults.forEach((d) => {
      if (d && d.anzeige) defaultByAnzeige.set(d.anzeige.trim().toLowerCase(), d);
    });
    let added = 0;
    const merged = userConfig.map((item) => {
      const key = (item.anzeige || "").trim().toLowerCase();
      const def = defaultByAnzeige.get(key);
      if (!def || !Array.isArray(def.begriffe)) return item;
      const existing = new Set((item.begriffe || []).map((b) => String(b).toLowerCase().trim()));
      const additions = def.begriffe.filter((b) => !existing.has(String(b).toLowerCase().trim()));
      if (additions.length === 0) return item;
      added += additions.length;
      return { ...item, begriffe: [...item.begriffe || [], ...additions] };
    });
    if (added > 0) {
      console.info(`mobilede: ${added} neue Default-Begriffe in User-Config integriert.`);
    }
    return merged;
  }
  const ANZEIGE_RENAMES = {
    "seitenspiegel anklappbar": "Außenspiegel anklappbar"
  };
  function applyAnzeigeRenames(userConfig) {
    if (!Array.isArray(userConfig)) return userConfig;
    let renamed = 0;
    userConfig.forEach((item) => {
      const key = (item.anzeige || "").trim().toLowerCase();
      if (ANZEIGE_RENAMES[key]) {
        item.anzeige = ANZEIGE_RENAMES[key];
        renamed++;
      }
    });
    if (renamed > 0) console.info(`mobilede: ${renamed} Anzeige-Text(e) auf neuen Default umbenannt.`);
    return userConfig;
  }
  const ANZEIGE_PROPERTY_UPDATES = {
    "seitenscheiben akustikverglasung": { nurInFeatures: true },
    "bremsassistent": { verboten: ["notbrems", "not brems"] }
  };
  function applyAnzeigePropertyUpdates(userConfig) {
    if (!Array.isArray(userConfig)) return userConfig;
    let touched = 0;
    userConfig.forEach((item) => {
      const key = (item.anzeige || "").trim().toLowerCase();
      const upd = ANZEIGE_PROPERTY_UPDATES[key];
      if (!upd) return;
      if (upd.nurInFeatures === true && item.nurInFeatures !== true) {
        item.nurInFeatures = true;
        touched++;
      }
      if (Array.isArray(upd.verboten) && upd.verboten.length > 0) {
        const existing = new Set((item.verboten || []).map((v) => String(v).toLowerCase().trim()));
        const additions = upd.verboten.filter((v) => !existing.has(String(v).toLowerCase().trim()));
        if (additions.length > 0) {
          item.verboten = [...item.verboten || [], ...additions];
          touched++;
        }
      }
    });
    if (touched > 0) console.info(`mobilede: ${touched} Match-Korrektur(en) auf Default-Einträge angewandt.`);
    return userConfig;
  }
  function addMissingDefaultEntries(userConfig, defaults) {
    if (!Array.isArray(userConfig)) return userConfig;
    const userKeys = new Set(
      userConfig.map((c) => (c.anzeige || "").trim().toLowerCase()).filter(Boolean)
    );
    const missing = defaults.filter((d) => {
      const k = (d.anzeige || "").trim().toLowerCase();
      return k && !userKeys.has(k);
    });
    if (missing.length === 0) return userConfig;
    console.info(
      `mobilede: ${missing.length} neue Default-Eintraege ergaenzt: ` + missing.map((m) => m.anzeige).join(", ")
    );
    return [...userConfig, ...missing.map((d) => JSON.parse(JSON.stringify(d)))];
  }
  const BEGRIFF_EXCLUSIVE_OWNERS = [
    { begriff: "verstell und heizbar", ownerAnzeige: "Außenspiegel beheizbar" }
  ];
  function dedupeAmbiguousBegriffeAcrossConfigs(userConfig) {
    if (!Array.isArray(userConfig)) return userConfig;
    let anyChanged = false;
    const merged = userConfig.map((item) => {
      const anzeigeKey = (item.anzeige || "").trim().toLowerCase();
      if (!Array.isArray(item.begriffe)) return item;
      let begriffe = [...item.begriffe];
      let itemChanged = false;
      BEGRIFF_EXCLUSIVE_OWNERS.forEach((rule) => {
        const ownerKey = rule.ownerAnzeige.trim().toLowerCase();
        const bKey = rule.begriff.trim().toLowerCase();
        if (anzeigeKey === ownerKey) return;
        const before = begriffe.length;
        begriffe = begriffe.filter((b) => (b || "").trim().toLowerCase() !== bKey);
        if (begriffe.length !== before) itemChanged = true;
      });
      if (itemChanged) {
        anyChanged = true;
        return { ...item, begriffe };
      }
      return item;
    });
    if (anyChanged) {
      console.info("mobilede: Mehrdeutige Begriffe aus Konflikt-Einträgen entfernt (z. B. „verstell und heizbar“ nur bei Außenspiegel beheizbar).");
    }
    return merged;
  }
  function removeSpiegellessMirrorBegriffe(userConfig, storedVersion) {
    if (!Array.isArray(userConfig)) return userConfig;
    if (typeof storedVersion === "number" && storedVersion >= 14) return userConfig;
    const obsolete = {
      "außenspiegel beheizbar": ["verstell und heizbar", "heizbar beide", "elektr verstell heizbar", "verstell heizbar beide"],
      "außenspiegel elektr. verstellbar": ["elektr verstell"]
    };
    return userConfig.map((item) => {
      const drop = obsolete[(item.anzeige || "").trim().toLowerCase()];
      if (!drop || !Array.isArray(item.begriffe)) return item;
      const begriffe = item.begriffe.filter((b) => !drop.includes(String(b).toLowerCase().trim()));
      return begriffe.length === item.begriffe.length ? item : { ...item, begriffe };
    });
  }
  function migrateAusstattungFavorit(userConfig) {
    if (!Array.isArray(userConfig)) return userConfig;
    let updated = false;
    const merged = userConfig.map((item) => {
      if (item.favorit !== void 0) return item;
      updated = true;
      return { ...item, favorit: false };
    });
    if (updated) console.info("mobilede: favorit-Feld in Ausstattungs-Config ergänzt.");
    return merged;
  }
  function migrateAusstattungPreisGewicht(userConfig) {
    if (!Array.isArray(userConfig)) return userConfig;
    let updated = false;
    const merged = userConfig.map((item) => {
      if (item.preisGewicht !== void 0 && item.preisGewicht !== null) return item;
      const key = (item.anzeige || "").trim().toLowerCase();
      const def = DEFAULT_PREIS_GEWICHT_BY_ANZEIGE[key];
      if (def == null) return item;
      updated = true;
      return { ...item, preisGewicht: def };
    });
    if (updated) console.info("mobilede: preisGewicht-Defaults für Premium-Ausstattungen ergänzt.");
    return merged;
  }
  function applyPreisGewichtDefaults(userConfig, force) {
    if (!Array.isArray(userConfig)) return userConfig;
    return userConfig.map((item) => {
      const key = (item.anzeige || "").trim().toLowerCase();
      const def = DEFAULT_PREIS_GEWICHT_BY_ANZEIGE[key];
      if (def == null) return item;
      if (typeof item.preisGewicht === "number" && item.preisGewicht > 0) return item;
      return { ...item, preisGewicht: def };
    });
  }
  function clearAllPreisGewichte(userConfig) {
    if (!Array.isArray(userConfig)) return userConfig;
    return userConfig.map((item) => ({ ...item, preisGewicht: 0 }));
  }
  function migrateMergeGroups(userMerge, defaults) {
    if (!Array.isArray(userMerge)) return userMerge;
    let updated = false;
    const byBasis = new Map(defaults.map((g) => [g.basis.toLowerCase(), g]));
    const merged = userMerge.map((g) => {
      let next = g;
      if (g.aktiv === void 0) {
        updated = true;
        next = { ...next, aktiv: true };
      }
      const def = byBasis.get((g.basis || "").toLowerCase());
      if (!def) return next;
      const existingOrder = new Set((next.order || []).map((o) => o.toLowerCase()));
      const additions = (def.order || []).filter((o) => !existingOrder.has(o.toLowerCase()));
      if (additions.length === 0) return next;
      updated = true;
      return { ...next, order: [...next.order || [], ...additions] };
    });
    if (updated) console.info("mobilede: Merge-Gruppen mit Schema-Updates ergänzt.");
    return merged;
  }
  function migratePriceRatingMaxAdjust(priceRating, storedVersion) {
    if (!priceRating || typeof priceRating !== "object") return priceRating;
    if (typeof storedVersion === "number" && storedVersion >= 12) return priceRating;
    if (priceRating.maxAdjustPct !== 0.12) return priceRating;
    console.info("mobilede: Preisbewertung max. Ausstattungs-Korrektur 12 % → 20 %.");
    return { ...priceRating, maxAdjustPct: 0.2 };
  }
  function migratePriceRatingMinComparables(priceRating, storedVersion) {
    if (!priceRating || typeof priceRating !== "object") return priceRating;
    if (typeof storedVersion === "number" && storedVersion >= 13) return priceRating;
    if (priceRating.minComparables !== 20) return priceRating;
    console.info("mobilede: Preisbewertung Mindestanzahl Vergleichsfahrzeuge 20 → 10.");
    return { ...priceRating, minComparables: 10 };
  }
  function migrateIfNeeded() {
    const stored = ladeConfig(STORAGE_KEYS.version);
    if (stored === SCHEMA_VERSION) return;
    const userConfig = ladeConfig(STORAGE_KEYS.config);
    if (Array.isArray(userConfig)) {
      let next = applyAnzeigeRenames(userConfig);
      next = unionBegriffeMitDefaults(next, suchKonfigurationenDefault);
      next = applyAnzeigePropertyUpdates(next);
      next = addMissingDefaultEntries(next, suchKonfigurationenDefault);
      next = migrateAusstattungFavorit(next);
      next = migrateAusstattungPreisGewicht(next);
      next = dedupeAmbiguousBegriffeAcrossConfigs(next);
      next = removeSpiegellessMirrorBegriffe(next, stored);
      speichereConfig(STORAGE_KEYS.config, next);
    }
    const userMerge = ladeConfig(STORAGE_KEYS.mergeGroups);
    if (Array.isArray(userMerge)) {
      const next = migrateMergeGroups(userMerge, mergeGruppenConfigDefault);
      speichereConfig(STORAGE_KEYS.mergeGroups, next);
    }
    const userFlags = ladeConfig(STORAGE_KEYS.featureFlags);
    if (userFlags && typeof userFlags === "object") {
      const mergedFlags = mergeConfigListUi(userFlags, { ...featureFlagsDefault(), ...userFlags });
      mergedFlags.listOrder = mergeListOrder(userFlags.listOrder);
      mergedFlags.srpSort = mergeSrpSort(userFlags.srpSort);
      mergedFlags.priceRating = mergePriceRating(
        migratePriceRatingMinComparables(
          migratePriceRatingMaxAdjust(userFlags.priceRating, stored),
          stored
        )
      );
      speichereConfig(STORAGE_KEYS.featureFlags, mergedFlags);
    }
    speichereConfig(STORAGE_KEYS.version, SCHEMA_VERSION);
  }
  function bootstrapConfig() {
    migrateIfNeeded();
    runtimeState.suchKonfigurationen = migrateAusstattungPreisGewicht(
      dedupeAmbiguousBegriffeAcrossConfigs(
        ladeConfig(STORAGE_KEYS.config) || suchKonfigurationenDefault
      )
    );
    runtimeState.techDataKonfigurationen = ladeConfig(STORAGE_KEYS.techConfig) || techDataKonfigurationenDefault;
    runtimeState.mergeGruppenConfig = ladeConfig(STORAGE_KEYS.mergeGroups) || mergeGruppenConfigDefault;
    runtimeState.featureFlags = ladeFeatureFlags();
    runtimeState.pendingAusstattungPrefill = null;
  }
  let configPopupOpener = null;
  let configButtonCreator = null;
  function registerConfigPopupOpener(fn) {
    configPopupOpener = fn;
  }
  function openConfigPopup() {
    if (typeof configPopupOpener === "function") configPopupOpener();
  }
  function registerConfigButtonCreator(fn) {
    configButtonCreator = fn;
  }
  function ensureConfigButton() {
    if (!document.querySelector("#mobilede-config-btn") && typeof configButtonCreator === "function") {
      configButtonCreator();
    }
  }
  function getFavoriteAnzeigeKeys(config) {
    const keys = new Set();
    if (!Array.isArray(config)) return keys;
    config.forEach((item) => {
      if (item && item.favorit === true && item.anzeige) {
        keys.add(String(item.anzeige).trim().toLowerCase());
      }
    });
    return keys;
  }
  function partitionEntriesByFavorites(entries, favoriteKeys) {
    if (!favoriteKeys || favoriteKeys.size === 0) return entries;
    const fav = [];
    const rest = [];
    entries.forEach((e) => {
      const key = (e.anzeige || "").trim().toLowerCase();
      if (favoriteKeys.has(key)) fav.push(e);
      else rest.push(e);
    });
    return fav.concat(rest);
  }
  function queryVisible(selector, root) {
    const scope = document;
    for (const el of scope.querySelectorAll(selector)) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return el;
    }
    return null;
  }
  function getCardShellClassName() {
    const ref = queryVisible("article[data-testid='vip-technical-data-box']") || queryVisible("article[data-testid='vip-key-features-box']");
    const cls = ref ? String(ref.className || "").trim() : "";
    return cls || "mobilede-card-shell";
  }
  function getFeatureItems() {
    return Array.from(document.querySelectorAll("ul[data-testid='vip-features-list'] li"));
  }
  function getDescriptionEl() {
    return document.querySelector("div[data-testid='vip-vehicle-description-text']");
  }
  function getTechDataDl() {
    return document.querySelector("article[data-testid='vip-technical-data-box'] dl");
  }
  function getZusatzEl() {
    const desc = getDescriptionEl();
    if (!desc) return null;
    const candidate = desc.parentElement && desc.parentElement.nextElementSibling;
    if (candidate && candidate.textContent && candidate.textContent.trim().length > 20) {
      return candidate;
    }
    return null;
  }
  function isAutoModeEnabled() {
    return !!(runtimeState.featureFlags && runtimeState.featureFlags.autoMode === true);
  }
  function getListOrder(flags) {
    return mergeListOrder(flags && flags.listOrder);
  }
  function isManualScope(scopeKey, flags) {
    const lo = getListOrder(runtimeState.featureFlags);
    if (lo.mode !== "manual") return false;
    return !!(lo.scopes && lo.scopes[scopeKey]);
  }
  function hasAnyManualListScope(flags) {
    const lo = getListOrder(runtimeState.featureFlags);
    if (lo.mode !== "manual") return false;
    const s = lo.scopes || {};
    return !!(s.ausstattung || s.ausstattungFavorites || s.tech);
  }
  function shouldApplyOrderToVehicleResults(flags) {
    const lo = getListOrder(runtimeState.featureFlags);
    return lo.mode === "manual" && !!lo.applyToVehicleResults && hasAnyManualListScope();
  }
  function getConfigOrderIndexMap(config, keyFn) {
    const map = new Map();
    if (!Array.isArray(config)) return map;
    config.forEach((item, idx) => {
      const k = keyFn(item);
      if (k && !map.has(k)) map.set(k, idx);
    });
    return map;
  }
  function sortEntriesByConfigOrder(entries, config, favoriteKeys, flags) {
    const lo = getListOrder(runtimeState.featureFlags);
    const useConfigOrder = lo.mode === "manual" && lo.applyToVehicleResults && (isManualScope("ausstattung") || isManualScope("ausstattungFavorites"));
    if (!useConfigOrder) {
      const out = [...entries].sort((a, b) => (a.anzeige || "").localeCompare(b.anzeige || "", "de"));
      return partitionEntriesByFavorites(out, favoriteKeys);
    }
    const keyFn = (item) => (item.anzeige || "").trim().toLowerCase();
    const orderMap = getConfigOrderIndexMap(config, keyFn);
    const favOnly = isManualScope("ausstattungFavorites") && !isManualScope("ausstattung");
    const sorted = [...entries].sort((a, b) => {
      const ka = (a.anzeige || "").trim().toLowerCase();
      const kb = (b.anzeige || "").trim().toLowerCase();
      const af = favoriteKeys && favoriteKeys.has(ka);
      const bf = favoriteKeys && favoriteKeys.has(kb);
      if (af !== bf) return af ? -1 : 1;
      if (favOnly && !af && !bf) {
        return (a.anzeige || "").localeCompare(b.anzeige || "", "de");
      }
      const ia = orderMap.has(ka) ? orderMap.get(ka) : 999999;
      const ib = orderMap.has(kb) ? orderMap.get(kb) : 999999;
      if (ia !== ib) return ia - ib;
      return (a.anzeige || "").localeCompare(b.anzeige || "", "de");
    });
    return sorted;
  }
  function applySaveOrdering(ausConfig, techConfig, listOrder) {
    const lo = mergeListOrder(listOrder);
    const cmpAus = (a, b) => (a.anzeige || "").trim().localeCompare((b.anzeige || "").trim(), "de");
    const cmpTech = (a, b) => (a.begriff || "").trim().localeCompare((b.begriff || "").trim(), "de");
    if (lo.mode !== "manual") {
      ausConfig.sort(cmpAus);
      techConfig.sort(cmpTech);
      return;
    }
    if (!lo.scopes.ausstattung) {
      if (lo.scopes.ausstattungFavorites) {
        const nonFavSorted = ausConfig.filter((x) => !x.favorit).sort(cmpAus);
        let j = 0;
        for (let i = 0; i < ausConfig.length; i++) {
          if (!ausConfig[i].favorit) ausConfig[i] = nonFavSorted[j++];
        }
      } else {
        ausConfig.sort(cmpAus);
      }
    }
    if (!lo.scopes.tech) {
      techConfig.sort(cmpTech);
    }
  }
  function orderIndicesByArrayPosition(indices) {
    return [...indices].sort((a, b) => a - b);
  }
  function cleanText(text) {
    if (!text) return "";
    return String(text).normalize("NFC").replace(/(Ad)Blue|(Car)Play|(Iso)Fix/g, (m) => m.charAt(0) + m.slice(1).toLowerCase()).replace(/([a-zäöüß])([A-ZÄÖÜ])/g, "$1 $2").replace(/ä/g, "ae").replace(/Ä/g, "Ae").replace(/ö/g, "oe").replace(/Ö/g, "Oe").replace(/ü/g, "ue").replace(/Ü/g, "Ue").replace(/ß/g, "ss").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[–—\-]+/g, " ").replace(/[\n\r\t]+/g, " ").replace(/[,;:|()\[\]"'\/+]/g, " ").replace(/\s{2,}/g, " ").trim().toLowerCase();
  }
  function tokenize(text) {
    const cleaned = cleanText(text);
    if (!cleaned) return [];
    return cleaned.split(/\s+/).filter(Boolean);
  }
  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  function classifyDescription(rawText) {
    if (!rawText) return "low";
    const items = rawText.split(/,/).map((s) => s.trim()).filter(Boolean);
    if (items.length >= 12) return "high";
    if (items.length >= 6) {
      const shortRatio = items.filter((it) => it.split(/\s+/).length <= 5).length / items.length;
      if (shortRatio >= 0.6) return "high";
    }
    return "low";
  }
  function extractSources() {
    const sources = [];
    const featureItems = getFeatureItems();
    if (featureItems.length > 0) {
      const text = featureItems.map((li) => li.textContent.trim()).filter(Boolean).join(" | ");
      sources.push({ id: "features", confidence: "high", text, tokens: tokenize(text) });
    }
    const techDl = getTechDataDl();
    if (techDl) {
      const text = techDl.textContent.replace(/\s+/g, " ").trim();
      sources.push({ id: "tech", confidence: "high", text, tokens: tokenize(text) });
    }
    const desc = getDescriptionEl();
    if (desc) {
      const rawText = desc.textContent.replace(/\s+/g, " ").trim();
      const confidence = classifyDescription(rawText);
      const text = rawText.replace(/,/g, " ");
      sources.push({ id: "description", confidence, text, tokens: tokenize(text) });
    }
    const zusatz = getZusatzEl();
    if (zusatz) {
      const text = zusatz.textContent.trim();
      sources.push({ id: "zusatz", confidence: "low", text, tokens: tokenize(text) });
    }
    return sources;
  }
  const MAX_WORD_GAP = { 1: 0, 2: 3, 3: 6, 4: 10, 5: 14 };
  function getMaxWordGap(parts) {
    return MAX_WORD_GAP[parts] || (parts > 5 ? parts * 3 : 0);
  }
  function tokenMatches(token, part, compound) {
    if (!token || !part) return false;
    if (token === part) return true;
    if (part.length < 4) return false;
    if (compound) return token.includes(part);
    if (token.startsWith(part) || token.endsWith(part)) return true;
    if (part.length >= 5 && token.includes(part)) return true;
    return false;
  }
  function findPositions(tokens, part, compound) {
    const positions = [];
    for (let i = 0; i < tokens.length; i++) {
      if (tokenMatches(tokens[i], part, compound)) positions.push(i);
    }
    return positions;
  }
  function matchInTokens(tokens, parts, maxGap, compound) {
    if (parts.length === 0 || tokens.length === 0) return null;
    if (parts.length === 1) {
      const pos = findPositions(tokens, parts[0], compound);
      if (pos.length === 0) return null;
      return { startIdx: pos[0], endIdx: pos[0] };
    }
    const positionLists = parts.map((p) => findPositions(tokens, p, compound));
    for (const list of positionLists) {
      if (list.length === 0) return null;
    }
    const pointers = new Array(positionLists.length).fill(0);
    let best = null;
    while (true) {
      const current = positionLists.map((list, i) => list[pointers[i]]);
      const min = Math.min(...current);
      const max = Math.max(...current);
      if (max - min <= maxGap) {
        if (!best || max - min < best.endIdx - best.startIdx) {
          best = { startIdx: min, endIdx: max };
          if (max - min === parts.length - 1) return best;
        }
      }
      const minListIdx = current.indexOf(min);
      pointers[minListIdx]++;
      if (pointers[minListIdx] >= positionLists[minListIdx].length) break;
    }
    return best;
  }
  const NEGATIONS = new Set(["ohne", "kein", "keine", "keinen"]);
  const NEGATION_FILLER = /^(elektr|elek|elektrisch[a-z]*|automatisch[a-z]*)\.?$/;
  function isNegatedMatch(tokens, window2) {
    const prev = tokens[window2.startIdx - 1];
    if (NEGATIONS.has(prev)) return true;
    return NEGATIONS.has(tokens[window2.startIdx - 2]) && NEGATION_FILLER.test(prev || "");
  }
  function isForbiddenInWindow(tokens, window2, verboten) {
    if (!verboten || verboten.length === 0) return false;
    const slice = tokens.slice(window2.startIdx, window2.endIdx + 1).join(" ");
    const pattern = new RegExp(verboten.map(escapeRegex).join("|"), "i");
    return pattern.test(slice);
  }
  function begriffMatchScore(begriff) {
    return tokenize(begriff).length;
  }
  function windowKey(srcId, window2) {
    return srcId + ":" + window2.startIdx + ":" + window2.endIdx;
  }
  function isOnlyFeaturesSource(src) {
    if (!src || !src.id) return false;
    return src.id === "features" || src.id === "tech";
  }
  function collectConfigMatches(sources, configs) {
    const candidates = [];
    const configList = isManualScope("ausstattung") || isManualScope("ausstattungFavorites") ? [...configs] : [...configs].sort((a, b) => (a.anzeige || "").localeCompare(b.anzeige || "", "de"));
    configList.forEach((cfg) => {
      if (!cfg.aktiv) return;
      if (!Array.isArray(cfg.begriffe) || cfg.begriffe.length === 0) return;
      const onlyHigh = cfg.nurInFeatures === true;
      const compound = cfg.compound === true;
      for (const src of sources) {
        if (onlyHigh && !isOnlyFeaturesSource(src)) continue;
        for (const begriff of cfg.begriffe) {
          const parts = tokenize(begriff);
          if (parts.length === 0) continue;
          const maxGap = getMaxWordGap(parts.length);
          const window2 = matchInTokens(src.tokens, parts, maxGap, compound);
          if (!window2 || isNegatedMatch(src.tokens, window2)) continue;
          if (cfg.verboten && cfg.verboten.length > 0) {
            const forbiddenParts = cfg.verboten.map((v) => cleanText(v)).filter(Boolean);
            if (isForbiddenInWindow(src.tokens, window2, forbiddenParts)) {
              continue;
            }
          }
          const snippetTokens = src.tokens.slice(
            Math.max(0, window2.startIdx - 2),
            Math.min(src.tokens.length, window2.endIdx + 3)
          );
          candidates.push({
            anzeige: cfg.anzeige,
            farbe: (cfg.farbe || "#66ff66").toLowerCase(),
            source: src.id,
            confidence: src.confidence,
            snippet: snippetTokens.join(" "),
            begriff,
            window: window2,
            score: begriffMatchScore(begriff)
          });
        }
      }
    });
    const bestPerAnzeigeWindow = new Map();
    candidates.forEach((c) => {
      const key = windowKey(c.source, c.window) + ":" + cleanText(c.anzeige);
      const prev = bestPerAnzeigeWindow.get(key);
      if (!prev || c.score > prev.score) bestPerAnzeigeWindow.set(key, c);
    });
    return [...bestPerAnzeigeWindow.values()].map((c) => ({
      anzeige: c.anzeige,
      farbe: c.farbe,
      source: c.source,
      confidence: c.confidence,
      snippet: c.snippet,
      begriff: c.begriff
    }));
  }
  function isAussenInnenCombinedSpiegel(text) {
    const c = cleanText(text || "");
    if (!c) return false;
    const hasInnenMirror = /innenspiegel/.test(c);
    if (!hasInnenMirror) return false;
    return /aussenspiegel|seitenspiegel|aussen/.test(c);
  }
  function isInnenSpiegelOnly(text) {
    const c = cleanText(text || "");
    if (/aussenspiegel|seitenspiegel/.test(c)) return false;
    if (isAussenInnenCombinedSpiegel(text)) return false;
    return /innenspiegel/.test(c);
  }
  function isAussenSpiegelOnly(text) {
    const c = cleanText(text || "");
    if (!c) return false;
    if (isAussenInnenCombinedSpiegel(text)) return false;
    if (/innenspiegel/.test(c) && !/aussenspiegel|seitenspiegel/.test(c)) return false;
    return /aussenspiegel|seitenspiegel/.test(c);
  }
  function normalizeOrderKey(text) {
    return cleanText(text || "").replace(/\./g, "").replace(/\s{2,}/g, " ").trim();
  }
  function orderIndexOf(modifier, order) {
    const m = normalizeOrderKey(modifier);
    if (!m || !Array.isArray(order)) return -1;
    return order.findIndex((key) => {
      const k = normalizeOrderKey(key);
      return !!k && m.includes(k);
    });
  }
  function sortByOrder(mods, order) {
    const rank = (mod) => {
      const i = orderIndexOf(mod, order);
      return i === -1 ? 999 : i;
    };
    return mods.sort((a, b) => rank(a) - rank(b));
  }
  function entryMatchesMergeGroup(entry, group) {
    if (!group || group.aktiv === false || !group.basis) return false;
    const a = cleanText(entry.anzeige || "");
    const basis = cleanText(group.basis);
    if (basis && /aussenspiegel/.test(basis)) {
      return isAussenSpiegelOnly(entry.anzeige);
    }
    return !!(basis && a.includes(basis));
  }
  function mergeModifierFromEntry(anzeige, group) {
    const basis = cleanText(group.basis);
    const original = cleanText(anzeige);
    let m = cleanText(anzeige);
    if (basis && m.includes(basis)) {
      m = m.replace(basis, "").trim();
    } else if (isAussenSpiegelOnly(anzeige)) {
      m = m.replace(/^aussenspiegel\s*/i, "").trim();
    } else if (isAussenInnenCombinedSpiegel(anzeige)) {
      m = m.replace(/^(aussen|innen|aussen innen|innen aussen)\s*-?\s*\/?\s*/i, "").trim();
    }
    const out = m || original;
    if (out !== original) {
      debugLog("merge", "Merge-Modifier extrahiert", { basis, original, modifier: out });
    }
    return out;
  }
  function aussenModifiersFromRawLabel(rawLabel) {
    const c = cleanText(rawLabel || "");
    const mods = [];
    if (!/aussenspiegel|seitenspiegel/.test(c)) return mods;
    if (/heizbar|beheiz/.test(c)) mods.push("beheizbar");
    if (/anklapp|klappbar/.test(c)) mods.push("anklappbar");
    if (/verstell/.test(c)) mods.push("elektr. verstellbar");
    if (/abblend/.test(c)) mods.push("automatisch abblend.");
    return mods;
  }
  function enrichAussenMergeFromRaw(entries, rawItems) {
    const group = runtimeState.mergeGruppenConfig.find((g) => g && g.aktiv !== false && /aussenspiegel/.test(cleanText(g.basis || "")));
    if (!group) return entries;
    const basisClean = cleanText(group.basis);
    const basisCap = group.basis.charAt(0).toUpperCase() + group.basis.slice(1);
    const targetIdx = entries.findIndex((e) => {
      const c = cleanText(e.anzeige || "");
      if (!c.startsWith(basisClean)) return false;
      if (isAussenInnenCombinedSpiegel(e.anzeige) || isInnenSpiegelOnly(e.anzeige)) {
        return false;
      }
      return true;
    });
    if (targetIdx === -1) return entries;
    const hintSet = new Set();
    rawItems.forEach((raw) => {
      aussenModifiersFromRawLabel(raw.label).forEach((m) => hintSet.add(m));
    });
    if (hintSet.size === 0) return entries;
    const entry = entries[targetIdx];
    let tail = entry.anzeige.replace(new RegExp("^" + basisCap.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*", "i"), "").trim();
    const mods = tail ? tail.split(",").map((s) => s.trim()).filter(Boolean) : [];
    hintSet.forEach((h) => {
      const hk = h.toLowerCase();
      if (!mods.some((m) => m.toLowerCase().includes(hk) || hk.includes(m.toLowerCase()))) {
        mods.push(h);
      }
    });
    sortByOrder(mods, group.order || []);
    const out = [...entries];
    out[targetIdx] = {
      ...entry,
      anzeige: basisCap + (mods.length ? " " + mods.join(", ") : "")
    };
    return out;
  }
  function subsetDedup(entries) {
    const tokenSets = entries.map((e) => new Set(tokenize(e.anzeige)));
    const result = [];
    for (let i = 0; i < entries.length; i++) {
      const a = tokenSets[i];
      let dropped = false;
      for (let j = 0; j < entries.length; j++) {
        if (i === j) continue;
        const b = tokenSets[j];
        if (b.size <= a.size) continue;
        let containsAll = true;
        for (const t of a) {
          if (!b.has(t)) {
            containsAll = false;
            break;
          }
        }
        if (containsAll) {
          dropped = true;
          break;
        }
      }
      if (!dropped) result.push(entries[i]);
    }
    return result;
  }
  function pickMergedEntryMeta(matching) {
    const meta = {
      highlighted: matching.some((e) => e.highlighted !== false)
    };
    if (matching.some((e) => e.learnable)) meta.learnable = true;
    const rawLabel = matching.map((e) => e.rawLabel).find(Boolean);
    if (rawLabel) meta.rawLabel = rawLabel;
    const begriff = matching.map((e) => e.begriff).find(Boolean);
    if (begriff) meta.begriff = begriff;
    const snippet = matching.map((e) => e.snippet).find(Boolean);
    if (snippet) meta.snippet = snippet;
    if (matching.some((e) => e.configInactive)) meta.configInactive = true;
    return meta;
  }
  function mergePreviewText(group, maxModifiers = 3) {
    const basis = (group && group.basis || "").trim();
    if (!basis) return null;
    const mods = (group && group.order || []).map((m) => String(m || "").trim()).filter(Boolean).slice(0, maxModifiers);
    if (mods.length < 2) return null;
    const basisCap = basis.charAt(0).toUpperCase() + basis.slice(1);
    return {
      from: mods.map((m) => basisCap + " " + m),
      to: basisCap + " " + mods.join(", ")
    };
  }
  function displayModifier(anzeige, group) {
    const basis = String(group.basis || "").trim();
    const re = new RegExp("^\\s*" + escapeRegex(basis) + "\\s*", "i");
    if (basis && re.test(anzeige)) {
      const rest = anzeige.replace(re, "").trim();
      if (rest) return rest;
    }
    return mergeModifierFromEntry(anzeige, group);
  }
  function mergeModifierCandidates(group, ausstattung) {
    if (!group || !String(group.basis || "").trim()) return [];
    const g = { ...group, aktiv: true };
    const seen = new Set();
    const out = [];
    (ausstattung || []).forEach((e) => {
      if (!e || e.aktiv === false || !e.anzeige) return;
      if (!entryMatchesMergeGroup(e, g)) return;
      const key = normalizeOrderKey(mergeModifierFromEntry(e.anzeige, g));
      if (!key || key === normalizeOrderKey(g.basis) || seen.has(key)) return;
      seen.add(key);
      out.push({ anzeige: e.anzeige, modifier: displayModifier(e.anzeige, g), key });
    });
    return out;
  }
  function analyzeMergeOrder(group, candidates) {
    const order = group && group.order || [];
    const chips = order.map(() => ({ state: "unmatched", hits: [], shadowedBy: [] }));
    const uncovered = [];
    (candidates || []).forEach((c) => {
      const first = orderIndexOf(c.key, order);
      if (first === -1) {
        uncovered.push(c);
        return;
      }
      chips[first].hits.push(c);
      order.forEach((key, i) => {
        if (i === first) return;
        const k = normalizeOrderKey(key);
        if (k && c.key.includes(k) && !chips[i].shadowedBy.includes(first)) {
          chips[i].shadowedBy.push(first);
        }
      });
    });
    chips.forEach((ch) => {
      if (ch.hits.length) ch.state = "ok";
      else if (ch.shadowedBy.length) ch.state = "shadowed";
    });
    return { chips, uncovered };
  }
  function mergePreviewFromCandidates(group, candidates, max = 4) {
    if (!group || !String(group.basis || "").trim()) return null;
    const list = [...candidates || []];
    const order = group.order || [];
    list.sort((a, b) => {
      const ia = orderIndexOf(a.key, order);
      const ib = orderIndexOf(b.key, order);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    });
    const pick = list.slice(0, max);
    if (pick.length < 2) return null;
    const merged = generalizedMergeEntries(
      pick.map((c) => ({ anzeige: c.anzeige })),
      [{ ...group, aktiv: true }]
    );
    if (merged.length !== 1) return null;
    return { from: pick.map((c) => c.anzeige), to: merged[0].anzeige, total: list.length };
  }
  function generalizedMergeEntries(entries, gruppen) {
    if (!Array.isArray(gruppen) || gruppen.length === 0) return entries;
    let result = [...entries];
    gruppen.forEach((group) => {
      if (!group || !group.basis || group.aktiv === false) return;
      const matching = result.filter((e) => entryMatchesMergeGroup(e, group));
      if (matching.length <= 1) return;
      result = result.filter((e) => !entryMatchesMergeGroup(e, group));
      let modifiers = matching.map((e) => mergeModifierFromEntry(e.anzeige, group)).filter(Boolean);
      modifiers = Array.from(new Set(modifiers));
      sortByOrder(modifiers, group.order || []);
      const basisCap = group.basis.charAt(0).toUpperCase() + group.basis.slice(1);
      const merged = basisCap + (modifiers.length ? " " + modifiers.join(", ") : "");
      const bestConf = matching.some((e) => e.confidence === "high") ? "high" : "low";
      const sources = [...new Set(matching.map((e) => e.source))].join(",");
      result.push({
        anzeige: merged,
        farbe: matching[0].farbe,
        source: sources,
        confidence: bestConf,
        ...pickMergedEntryMeta(matching)
      });
    });
    return result;
  }
  function isPlausibleEquipmentLabel(label, source) {
    const t = (label || "").trim();
    if (!t) return false;
    if (source === "features") return true;
    if (t.length > 72) return false;
    if (t.split(/\s+/).filter(Boolean).length > 10) return false;
    const low = t.toLowerCase();
    if (/willkommen|gmbh\b|https?:|www\.|@[\w.-]|fußnote|weitere ausstattung\s*:|sonderausstattung\s*:/i.test(low)) {
      return false;
    }
    return true;
  }
  function splitDescriptionIntoFeatures(rawText) {
    const normalized = rawText.replace(/\b(weitere ausstattung|sonderausstattung)\s*:/gi, ", ").replace(/\s{2,}/g, " ").trim();
    const parts = normalized.split(/,/).map((s) => s.trim()).filter(Boolean);
    if (parts.length === 0) return [];
    const merged = [];
    const orphanOnly = /^(beide|links|rechts|vorn|hinten|optional)$/i;
    for (const part of parts) {
      if (merged.length > 0 && orphanOnly.test(part)) {
        merged[merged.length - 1] = merged[merged.length - 1] + ", " + part;
      } else {
        merged.push(part);
      }
    }
    return merged;
  }
  function extractRawEquipmentItems() {
    const byKey = new Map();
    const sourcePriority = { features: 2, description: 1 };
    function add(label, source, confidence) {
      const trimmed = (label || "").trim();
      if (!trimmed) return;
      if (!isPlausibleEquipmentLabel(trimmed, source)) return;
      const key = cleanText(trimmed);
      if (!key) return;
      const entry = { label: trimmed, source, confidence };
      const existing = byKey.get(key);
      if (!existing || sourcePriority[source] > sourcePriority[existing.source]) {
        byKey.set(key, entry);
      }
    }
    getFeatureItems().forEach((li) => add(li.textContent, "features", "high"));
    const desc = getDescriptionEl();
    if (desc) {
      const rawText = desc.textContent.replace(/\s+/g, " ").trim();
      if (classifyDescription(rawText) === "high") {
        splitDescriptionIntoFeatures(rawText).forEach((part) => add(part, "description", "high"));
      }
    }
    return [...byKey.values()].sort((a, b) => a.label.localeCompare(b.label, "de"));
  }
  function tokenJaccard(textA, textB) {
    const A = new Set(tokenize(textA));
    const B = new Set(tokenize(textB));
    if (A.size === 0 || B.size === 0) return 0;
    let inter = 0;
    for (const t of A) {
      if (B.has(t)) inter++;
    }
    return inter / (A.size + B.size - inter);
  }
  function labelContains(rawLabel, candidate, compound) {
    const tokens = tokenize(rawLabel);
    const parts = tokenize(candidate);
    const window2 = matchInTokens(tokens, parts, getMaxWordGap(parts.length), compound);
    return !!window2 && !isNegatedMatch(tokens, window2);
  }
  function stringsMatchForHighlight(rawLabel, hit) {
    const r = cleanText(rawLabel);
    if (!r) return false;
    const candidates = [hit.anzeige, hit.begriff, hit.snippet].filter(Boolean);
    for (const raw of candidates) {
      const c = cleanText(raw);
      if (!c) continue;
      if (r === c) return true;
      if (raw !== hit.snippet && labelContains(rawLabel, raw)) return true;
      if (tokenJaccard(rawLabel, raw) >= 0.6) return true;
    }
    return false;
  }
  function rawLabelMatchQuality(r, rawLabel, candidate, compound) {
    const c = cleanText(candidate || "");
    if (!c) return { quality: 0, len: 0 };
    if (c === r) return { quality: 3, len: c.length };
    if (labelContains(rawLabel, candidate, compound)) return { quality: 2, len: c.length };
    if (!/\b(ohne|kein|keine|keinen)\b/.test(r) && tokenJaccard(rawLabel, candidate) >= 0.6) {
      return { quality: 1, len: 0 };
    }
    return { quality: 0, len: 0 };
  }
  function findConfigEntryForRawLabel(rawLabel) {
    const r = cleanText(rawLabel);
    if (!r) return null;
    let best = null;
    let bestQuality = 0;
    let bestLen = -1;
    for (const cfg of runtimeState.suchKonfigurationen) {
      if (!cfg) continue;
      if ((cfg.verboten || []).some((v) => cleanText(v) && r.includes(cleanText(v)))) continue;
      const candidates = [cfg.anzeige].concat(Array.isArray(cfg.begriffe) ? cfg.begriffe : []);
      for (const cand of candidates) {
        const { quality, len } = rawLabelMatchQuality(r, rawLabel, cand, cfg.compound === true);
        if (quality === 0) continue;
        if (quality > bestQuality || quality === bestQuality && len > bestLen) {
          best = cfg;
          bestQuality = quality;
          bestLen = len;
        }
      }
      if (bestQuality === 3) break;
    }
    return best;
  }
  function rawCoveredByEntryLabel(rawLabel, entryAnzeige, entryHighlighted) {
    if (!entryAnzeige || false) return false;
    if (stringsMatchForHighlight(rawLabel, { anzeige: entryAnzeige })) return true;
    if (isInnenSpiegelOnly(rawLabel)) {
      return isInnenSpiegelOnly(entryAnzeige) || isAussenInnenCombinedSpiegel(entryAnzeige);
    }
    if (isAussenInnenCombinedSpiegel(rawLabel)) {
      return isAussenInnenCombinedSpiegel(entryAnzeige);
    }
    if (isAussenSpiegelOnly(rawLabel) && isAussenSpiegelOnly(entryAnzeige)) {
      const r = cleanText(rawLabel);
      const e = cleanText(entryAnzeige);
      if (/heizbar|beheiz/.test(r) && /heizbar|beheiz/.test(e)) return true;
      if (/anklapp/.test(r) && /anklapp/.test(e)) return true;
      if (/verstell/.test(r) && /verstell/.test(e)) return true;
      return stringsMatchForHighlight(rawLabel, { anzeige: entryAnzeige });
    }
    return false;
  }
  function consolidateAutoModeResults(entries, rawItems) {
    const byAnzeigeKey = new Map();
    entries.forEach((e) => {
      const k = cleanText(e.anzeige);
      if (!k) return;
      const prev = byAnzeigeKey.get(k);
      if (!prev) {
        byAnzeigeKey.set(k, e);
        return;
      }
      if (e.highlighted && !prev.highlighted) byAnzeigeKey.set(k, e);
    });
    let list = [...byAnzeigeKey.values()];
    const highlighted = list.filter((e) => e.highlighted);
    let neutral = list.filter((e) => !e.highlighted);
    let mergedHi = generalizedMergeEntries(highlighted, runtimeState.mergeGruppenConfig);
    mergedHi = subsetDedup(mergedHi);
    const aussenHighlight = mergedHi.some((e) => isAussenSpiegelOnly(e.anzeige));
    const mirrorNeutralLabels = [];
    const keptNeutral = [];
    neutral.forEach((n) => {
      const label = n.rawLabel || n.anzeige;
      if (mergedHi.some((h) => rawCoveredByEntryLabel(label, h.anzeige))) {
        return;
      }
      if (aussenHighlight && isAussenSpiegelOnly(label)) {
        mirrorNeutralLabels.push(n.anzeige);
        return;
      }
      keptNeutral.push(n);
    });
    if (mirrorNeutralLabels.length > 0) {
      const uniq = [...new Set(mirrorNeutralLabels)];
      const shortUniq = uniq.filter((l) => !mergedHi.some((h) => rawCoveredByEntryLabel(l, h.anzeige)));
      if (shortUniq.length === 0) ;
      else {
        keptNeutral.push({
          anzeige: "Außenspiegel (weitere, nicht in Konfig): " + shortUniq.join(", "),
          farbe: "#b0b0b0",
          source: "features",
          confidence: "high",
          highlighted: false,
          learnable: true,
          rawLabel: shortUniq[0]
        });
      }
    }
    let out = [...mergedHi, ...keptNeutral];
    out = enrichAussenMergeFromRaw(out, rawItems || []);
    out = subsetDedup(out);
    return sortEntriesByConfigOrder(out, runtimeState.suchKonfigurationen, getFavoriteAnzeigeKeys(runtimeState.suchKonfigurationen));
  }
  function buildUnifiedResults(rawItems, configHits) {
    const usedRawKeys = new Set();
    const usedHitIndexes = new Set();
    const results = [];
    configHits.forEach((hit, hitIdx) => {
      let rawMatch = null;
      let rawKey = null;
      for (const raw of rawItems) {
        const key = cleanText(raw.label);
        if (usedRawKeys.has(key)) continue;
        if (stringsMatchForHighlight(raw.label, hit)) {
          rawMatch = raw;
          rawKey = key;
          break;
        }
      }
      if (rawMatch) {
        usedRawKeys.add(rawKey);
        usedHitIndexes.add(hitIdx);
        results.push({
          anzeige: hit.anzeige,
          farbe: (hit.farbe || "#66ff66").toLowerCase(),
          source: hit.source || rawMatch.source,
          confidence: hit.confidence || rawMatch.confidence,
          snippet: hit.snippet,
          begriff: hit.begriff,
          highlighted: true,
          learnable: false,
          rawLabel: rawMatch.label
        });
      }
    });
    configHits.forEach((hit, hitIdx) => {
      if (usedHitIndexes.has(hitIdx)) return;
      results.push({
        anzeige: hit.anzeige,
        farbe: (hit.farbe || "#66ff66").toLowerCase(),
        source: hit.source,
        confidence: hit.confidence,
        snippet: hit.snippet,
        begriff: hit.begriff,
        highlighted: true,
        learnable: false
      });
    });
    rawItems.forEach((raw) => {
      const key = cleanText(raw.label);
      if (usedRawKeys.has(key)) return;
      const covered = results.some((e) => e.highlighted && rawCoveredByEntryLabel(raw.label, e.anzeige));
      if (covered) return;
      const cfg = findConfigEntryForRawLabel(raw.label);
      if (cfg) {
        const anzeigeKey = cleanText(cfg.anzeige || "");
        if (results.some((e) => cleanText(e.anzeige) === anzeigeKey)) return;
        results.push({
          anzeige: cfg.anzeige || raw.label,
          farbe: (cfg.farbe || "#66ff66").toLowerCase(),
          source: raw.source,
          confidence: raw.confidence,
          highlighted: true,
          configInactive: cfg.aktiv === false,
          learnable: false,
          rawLabel: raw.label
        });
        return;
      }
      results.push({
        anzeige: raw.label,
        farbe: "#b0b0b0",
        source: raw.source,
        confidence: raw.confidence,
        highlighted: false,
        learnable: true,
        rawLabel: raw.label
      });
    });
    return consolidateAutoModeResults(results, rawItems);
  }
  function dedupeConfigMatchesByAnzeige(matches) {
    const byAnzeige = new Map();
    for (const item of matches) {
      const existing = byAnzeige.get(item.anzeige);
      if (!existing) {
        byAnzeige.set(item.anzeige, item);
        continue;
      }
      const existingHigh = existing.confidence === "high";
      const itemHigh = item.confidence === "high";
      if (!existingHigh && itemHigh) byAnzeige.set(item.anzeige, item);
    }
    return [...byAnzeige.values()];
  }
  function hashString(str) {
    let h = 0;
    const s = String(str || "");
    for (let i = 0; i < s.length; i++) {
      h = (h << 5) - h + s.charCodeAt(i) | 0;
    }
    return String(h);
  }
  const FIELD_SEP = "";
  const ENTRY_SEP = "";
  const LIST_SEP = "";
  function norm(value) {
    return String(value == null ? "" : value).trim().toLowerCase();
  }
  function normList(value) {
    return Array.isArray(value) ? value.map(norm).join(LIST_SEP) : norm(value);
  }
  function flag(value) {
    return value === true ? "1" : "0";
  }
  function fingerprintActiveConfigs(configs) {
    if (!Array.isArray(configs) || !configs.length) return "0";
    const parts = [];
    for (const cfg of configs) {
      if (!cfg) continue;
      parts.push([
        cfg.aktiv === false ? "0" : "1",
        flag(cfg.favorit),
        norm(cfg.anzeige || cfg.begriff),
        norm(cfg.farbe),
        flag(cfg.nurInFeatures),
        flag(cfg.compound),
        normList(cfg.begriffe),
        normList(cfg.verboten)
      ].join(FIELD_SEP));
    }
    return hashString(parts.join(ENTRY_SEP));
  }
  function fingerprintMergeGroups(groups) {
    if (!Array.isArray(groups) || !groups.length) return "0";
    const parts = groups.map((g) => {
      if (!g) return "";
      return [
        g.aktiv === false ? "0" : "1",
        norm(g.basis),
        normList(g.order)
      ].join(FIELD_SEP);
    });
    return hashString(parts.join(ENTRY_SEP));
  }
  function fingerprintListOrder(listOrder) {
    if (!listOrder || typeof listOrder !== "object") return "0";
    const scopes = listOrder.scopes || {};
    return [
      norm(listOrder.mode),
      flag(listOrder.applyToVehicleResults),
      flag(scopes.ausstattung),
      flag(scopes.ausstattungFavorites),
      flag(scopes.tech)
    ].join(FIELD_SEP);
  }
  let entriesCache = null;
  let entriesCacheSig = "";
  let committedInputSig = "";
  function computeResultsInputSignature() {
    const items = getFeatureItems();
    const desc = getDescriptionEl();
    const tech = getTechDataDl();
    const descText = desc ? desc.textContent : "";
    const featureTexts = items.map((li) => (li.textContent || "").trim()).join("");
    const flags = runtimeState.featureFlags || {};
    const parts = [
      isAutoModeEnabled() ? "1" : "0",
      String(items.length),
      hashString(featureTexts),
      String(descText.length),
      hashString(descText),
      tech ? hashString(tech.textContent) : "0",
      fingerprintActiveConfigs(runtimeState.suchKonfigurationen),
      fingerprintActiveConfigs(runtimeState.techDataKonfigurationen),
      fingerprintMergeGroups(runtimeState.mergeGruppenConfig),
      fingerprintListOrder(flags.listOrder)
    ];
    return parts.join("");
  }
  function invalidateResultsCache() {
    entriesCache = null;
    entriesCacheSig = "";
    committedInputSig = "";
  }
  function markResultsInputCommitted(sig) {
    committedInputSig = sig || computeResultsInputSignature();
  }
  function resultsAnchoredCorrectly(anchor) {
    const next = anchor && anchor.nextElementSibling;
    if (!next) return false;
    if (next.classList.contains("mobilede-tech-article")) {
      const after = next.nextElementSibling;
      return !!(after && after.classList.contains("mobilede-result-article"));
    }
    return next.classList.contains("mobilede-result-article");
  }
  function shouldSkipResultsRender(anchor, sig) {
    if (!resultsAnchoredCorrectly(anchor)) return false;
    const current = sig || computeResultsInputSignature();
    return current === committedInputSig;
  }
  function getCachedResultEntries(computeFn, sig) {
    const current = sig || computeResultsInputSignature();
    if (entriesCache && current === entriesCacheSig) return entriesCache;
    const entries = computeFn();
    entriesCache = entries;
    entriesCacheSig = current;
    return entries;
  }
  function collectRawConfigHits() {
    const sources = extractSources();
    if (sources.length === 0) return [];
    return dedupeConfigMatchesByAnzeige(
      collectConfigMatches(sources, runtimeState.suchKonfigurationen)
    );
  }
  function getResultEntries(inputSignature) {
    return getCachedResultEntries(() => {
      if (isAutoModeEnabled()) {
        const rawItems = extractRawEquipmentItems();
        return buildUnifiedResults(rawItems, collectRawConfigHits());
      }
      return sucheBegriffe();
    }, inputSignature);
  }
  function openLearnConfig(label, source) {
    const trimmed = (label || "").trim();
    if (!trimmed) return;
    if (findConfigEntryForRawLabel(trimmed)) {
      runtimeState.pendingAusstattungPrefill = null;
      openConfigPopup();
      return;
    }
    runtimeState.pendingAusstattungPrefill = { label: trimmed, source: source || "features" };
    openConfigPopup();
  }
  function finalizeAusstattungResults(entries) {
    let unique = subsetDedup([...entries]);
    unique = generalizedMergeEntries(unique, runtimeState.mergeGruppenConfig);
    unique = enrichAussenMergeFromRaw(unique, extractRawEquipmentItems());
    unique = subsetDedup(unique);
    return sortEntriesByConfigOrder(unique, runtimeState.suchKonfigurationen, getFavoriteAnzeigeKeys(runtimeState.suchKonfigurationen));
  }
  function sucheBegriffe() {
    let unique = collectRawConfigHits();
    if (unique.length === 0) return [];
    unique = finalizeAusstattungResults(unique);
    debugLog("ausstattung", "Gefundene Begriffe", unique.map((i) => `${i.anzeige} [${i.source}]`));
    return unique;
  }
  const resultCss = "article.mobilede-tech-article,article.mobilede-result-article,#mobilede-config-btn-wrap{position:relative;z-index:10000;box-sizing:border-box}article.mobilede-tech-article,article.mobilede-result-article{margin:0 0 16px;padding:12px 16px}.mobilede-card-shell{background:#7f7f7f1a;border:1px solid rgba(127,127,127,.28);border-radius:12px}.mobilede-result-card,.mobilede-tech-card{--mdr-text:inherit;--mdr-muted:rgba(255,255,255,.65);--mdr-divider:rgba(255,255,255,.12);box-sizing:border-box;width:100%;padding:0;margin:0;background:transparent;color:var(--mdr-text);font-size:14px;line-height:1.45;text-align:left}.mobilede-section-title{margin:0 0 8px;font-size:15px;font-weight:600;line-height:1.3;color:inherit}.mobilede-subsection-title{grid-column:1/-1;margin:0 0 4px;font-size:13px;font-weight:600;line-height:1.3;color:var(--mdr-muted)}.mobilede-result-grid{display:grid;grid-template-columns:1fr;gap:4px 0;align-items:start}@media(min-width:560px){.mobilede-result-grid{grid-template-columns:repeat(2,minmax(0,1fr));column-gap:20px}}.mobilede-result-row{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;min-width:0}.mobilede-result-hit{flex:1;min-width:0;overflow-wrap:anywhere;display:inline-block;padding-left:.6em;text-indent:-.6em}.mobilede-result-hit--help{cursor:help}.mobilede-result-fav-divider{grid-column:1/-1;border-top:1px solid rgba(255,255,255,.22);margin:8px 0 6px;height:0}.mobilede-result-legend{width:100%;margin-top:10px;font-size:11px;line-height:1.4;opacity:.7;color:var(--mdr-muted)}.mobilede-result-empty{color:var(--mdr-muted)}.mobilede-learn-btn{flex-shrink:0;cursor:pointer;font-size:11px;padding:2px 6px;border:1px solid rgba(255,255,255,.25);border-radius:4px;background:#ffffff14;color:#e0e0e0;font-family:inherit}.mobilede-learn-btn:hover{background:#ffffff24}.mobilede-tech-list{display:flex;flex-direction:column;gap:8px}.mobilede-tech-row{display:grid;grid-template-columns:1fr;gap:2px 0;align-items:start}@media(min-width:560px){.mobilede-tech-row{grid-template-columns:minmax(8rem,38%) 1fr;column-gap:16px}}.mobilede-tech-label{font-weight:500;color:var(--mdr-muted)}.mobilede-tech-value{overflow-wrap:anywhere}";
  function injectResultStyles() {
    if (document.getElementById("mobilede-result-style")) return;
    const st = document.createElement("style");
    st.id = "mobilede-result-style";
    st.textContent = resultCss;
    document.head.appendChild(st);
  }
  function sucheTechnischeDaten() {
    const techDataBereich = getTechDataDl();
    if (!techDataBereich) return [];
    const dtElements = techDataBereich.querySelectorAll("dt");
    const daten = [];
    const useManualOrder = isManualScope("tech") && shouldApplyOrderToVehicleResults();
    const configs = useManualOrder ? runtimeState.techDataKonfigurationen : [...runtimeState.techDataKonfigurationen].sort((a, b) => (a.begriff || "").trim().localeCompare((b.begriff || "").trim(), "de"));
    configs.forEach((cfg) => {
      if (!cfg || !cfg.aktiv) return;
      const gesucht = (cfg.begriff || "").trim().toLowerCase();
      if (!gesucht) return;
      for (const dt of dtElements) {
        if ((dt.textContent || "").trim().toLowerCase() === gesucht) {
          const dd = dt.nextElementSibling;
          if (dd && dd.tagName.toLowerCase() === "dd") {
            daten.push({ title: cfg.begriff, value: dd.textContent.trim() });
          }
          break;
        }
      }
    });
    return daten;
  }
  function verfuegbareTechFelder() {
    const dl = getTechDataDl();
    if (!dl) return [];
    const out = [];
    const seen = new Set();
    dl.querySelectorAll("dt").forEach((dt) => {
      const label = (dt.textContent || "").trim();
      const key = label.toLowerCase();
      if (!label || seen.has(key)) return;
      seen.add(key);
      const dd = dt.nextElementSibling;
      const value = dd && dd.tagName.toLowerCase() === "dd" ? dd.textContent.trim() : "";
      out.push({ label, value });
    });
    return out;
  }
  function technischeDatenHinzufuegen(parentElement) {
    const technischeDaten = sucheTechnischeDaten();
    if (technischeDaten.length === 0) {
      debugLog("tech", "Keine konfigurierten technischen Daten gefunden");
      return;
    }
    debugLog("tech", "Technische Daten gerendert", { count: technischeDaten.length });
    injectResultStyles();
    const techArticle = document.createElement("article");
    techArticle.className = getCardShellClassName() + " mobilede-tech-article";
    const techContainer = document.createElement("div");
    techContainer.className = "mobilede-tech-card";
    const title = document.createElement("div");
    title.className = "mobilede-section-title";
    title.textContent = "Technische Daten:";
    techContainer.appendChild(title);
    const list = document.createElement("div");
    list.className = "mobilede-tech-list";
    technischeDaten.forEach((d) => {
      const row = document.createElement("div");
      row.className = "mobilede-tech-row";
      const label = document.createElement("div");
      label.className = "mobilede-tech-label";
      label.textContent = d.title + ":";
      const value = document.createElement("div");
      value.className = "mobilede-tech-value";
      value.textContent = d.value;
      row.appendChild(label);
      row.appendChild(value);
      list.appendChild(row);
    });
    techContainer.appendChild(list);
    techArticle.appendChild(techContainer);
    parentElement.parentNode.insertBefore(techArticle, parentElement);
  }
  function appendResultRow(columns, item, autoMode) {
    const el = document.createElement("div");
    el.className = "mobilede-result-row";
    const isLow = item.confidence === "low";
    const isHighlight = autoMode ? item.highlighted !== false : true;
    const span = document.createElement("span");
    span.className = "mobilede-result-hit";
    const inactiveSuffix = item.configInactive ? " (inaktiv)" : "";
    span.textContent = `- ${item.anzeige}${inactiveSuffix}${isLow ? " *" : ""}`;
    span.style.color = item.farbe || "#66ff66";
    if (isHighlight) span.classList.add("mobilede-result-hit--help");
    if (item.configInactive) {
      span.style.fontStyle = "italic";
      span.style.opacity = "0.75";
    }
    if (autoMode && !isHighlight) {
      span.title = `Quelle: ${item.source || "unbekannt"}`;
      span.style.opacity = "0.92";
    } else {
      const sourceLabel = isLow ? `Nur in Beschreibung gefunden (Quelle: ${item.source})` : `Quelle: ${item.source}`;
      const inactiveNote = item.configInactive ? "\nIn deiner Konfiguration, aber deaktiviert – aktivieren zum Highlighten per Suchbegriff." : "";
      const trigger2 = item.begriff ? `
Trigger: "${item.begriff}"` : "";
      const snippet = item.snippet ? `
Kontext: …${item.snippet}…` : "";
      span.title = sourceLabel + inactiveNote + trigger2 + snippet;
      if (isLow) {
        span.style.fontStyle = "italic";
        span.style.opacity = "0.85";
      }
    }
    el.appendChild(span);
    if (autoMode && item.learnable && !isHighlight) {
      const learnBtn = document.createElement("button");
      learnBtn.type = "button";
      learnBtn.className = "mobilede-learn-btn";
      learnBtn.textContent = "+ Konfig";
      learnBtn.title = "Neuen Eintrag in der Konfiguration anlegen";
      learnBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openLearnConfig(item.rawLabel || item.anzeige, item.source);
      });
      el.appendChild(learnBtn);
    }
    columns.appendChild(el);
  }
  function ergebnisHinzufuegen(force) {
    const zielBereich = document.querySelector("article[data-testid='vip-key-features-box']");
    if (!zielBereich) {
      if (document.querySelector(".mobilede-result-article, .mobilede-tech-article")) {
        clearResults();
      }
      return;
    }
    const inputSignature = computeResultsInputSignature();
    if (!force && shouldSkipResultsRender(zielBereich, inputSignature)) return;
    document.querySelectorAll(".mobilede-result-article, .mobilede-tech-article").forEach((el) => el.remove());
    injectResultStyles();
    const autoMode = isAutoModeEnabled();
    const gefundeneTexte = getResultEntries(inputSignature);
    const article = document.createElement("article");
    article.className = getCardShellClassName() + " mobilede-result-article";
    const ergebnisBereich = document.createElement("div");
    ergebnisBereich.id = "ergebnisBereich";
    ergebnisBereich.className = "mobilede-result-card";
    article.appendChild(ergebnisBereich);
    const title = document.createElement("div");
    title.className = "mobilede-section-title";
    title.textContent = autoMode ? "Ausstattung (vollständig):" : "Gefundene Begriffe:";
    ergebnisBereich.appendChild(title);
    if (gefundeneTexte.length > 0) {
      const favKeys = getFavoriteAnzeigeKeys(runtimeState.suchKonfigurationen);
      const favCount = gefundeneTexte.filter((i) => favKeys.has((i.anzeige || "").trim().toLowerCase())).length;
      const columns = document.createElement("div");
      columns.className = "mobilede-result-grid";
      gefundeneTexte.forEach((item, index) => {
        if (index === 0 && favCount > 0) {
          const favTitle = document.createElement("div");
          favTitle.className = "mobilede-subsection-title";
          favTitle.textContent = "Favoriten";
          columns.appendChild(favTitle);
        }
        if (favCount > 0 && favCount < gefundeneTexte.length && index === favCount) {
          const divider = document.createElement("div");
          divider.className = "mobilede-result-fav-divider";
          divider.setAttribute("aria-hidden", "true");
          columns.appendChild(divider);
        }
        appendResultRow(columns, item, autoMode);
      });
      ergebnisBereich.appendChild(columns);
      const legendParts = [];
      if (autoMode) {
        legendParts.push("Grau = nur auf der Seite gefunden · Farbig = in deiner Konfiguration erkannt · (inaktiv) = Eintrag vorhanden, aber deaktiviert");
      }
      const hasLow = gefundeneTexte.some((i) => i.confidence === "low");
      if (hasLow) {
        legendParts.push("* = nur in Beschreibungstext gefunden (geringere Sicherheit)");
      }
      if (legendParts.length > 0) {
        const legend = document.createElement("div");
        legend.className = "mobilede-result-legend";
        legend.textContent = legendParts.join(" · ");
        ergebnisBereich.appendChild(legend);
      }
    } else {
      const keine = document.createElement("div");
      keine.className = "mobilede-result-empty";
      keine.textContent = autoMode ? "Keine Ausstattungseinträge auf der Seite gefunden." : "Keine der gesuchten Begriffe gefunden.";
      ergebnisBereich.appendChild(keine);
    }
    zielBereich.parentNode.insertBefore(article, zielBereich.nextSibling);
    technischeDatenHinzufuegen(article);
    markResultsInputCommitted(inputSignature);
  }
  function clearResults() {
    document.querySelectorAll(".mobilede-result-article, .mobilede-tech-article").forEach((el) => el.remove());
    invalidateResultsCache();
  }
  function getUnsafeWindow() {
    try {
      return typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
    } catch (e) {
      return window;
    }
  }
  function isSearchResultsPage() {
    return /\/fahrzeuge\/search\.html/.test(location.pathname);
  }
  function isVehicleDetailPage() {
    return /\/fahrzeuge\/details\.html/.test(location.pathname) || /\/auto-inserat\//.test(location.pathname);
  }
  function requestIdle(fn, timeoutMs) {
    if (typeof requestIdleCallback === "function") {
      return requestIdleCallback(fn, { timeout: timeoutMs || 350 });
    }
    return setTimeout(fn, Math.min(timeoutMs || 350, 220));
  }
  function isPriceRatingDebugEnabled() {
    return isDebugEnabled("price");
  }
  function priceRatingDebugLog(...args) {
    if (!isPriceRatingDebugEnabled()) return;
    debugLog("price", ...args);
  }
  function isPriceRatingPerfDebugEnabled() {
    return isDebugEnabled("perf");
  }
  function pricePerfMarkStart() {
    return typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
  }
  function pricePerfMarkEnd(label, startMs, warnMs) {
    const end = typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
    const duration = Math.round((end - startMs) * 10) / 10;
    if (isPriceRatingPerfDebugEnabled()) {
      const level = duration >= (warnMs || 50) ? "warn" : "info";
      const prefix = DEBUG_SCOPE_PREFIX.perf || "[mobilede Perf]";
      console[level](prefix, label, duration + "ms");
    }
    return duration;
  }
  function getAdIdFromUrl(href) {
    const u = new URL(location.href);
    const id = u.searchParams.get("id");
    if (id) return String(id);
    const m = u.pathname.match(/\/auto-inserat\/([^/]+)/);
    return m ? m[1] : null;
  }
  function getPageInitialState() {
    try {
      const st = getUnsafeWindow().__INITIAL_STATE__;
      return st && typeof st === "object" ? st : null;
    } catch (e) {
      return null;
    }
  }
  function getVipAdFromState(adId) {
    var _a, _b, _c, _d, _e;
    const id = adId || getAdIdFromUrl();
    if (!id) return null;
    const state = getPageInitialState();
    const ad = (_e = (_d = (_c = (_b = (_a = state == null ? void 0 : state.search) == null ? void 0 : _a.vip) == null ? void 0 : _b.ads) == null ? void 0 : _c[id]) == null ? void 0 : _d.data) == null ? void 0 : _e.ad;
    return ad || null;
  }
  function parseEuroAmount(str) {
    if (str == null) return null;
    if (typeof str === "number" && !Number.isNaN(str)) return str;
    const m = String(str).replace(/\s/g, "").replace(/\./g, "").replace(",", ".").match(/([\d.]+)/);
    return m ? parseFloat(m[1]) : null;
  }
  function parseKm(str) {
    if (!str) return null;
    const m = String(str).replace(/\s/g, "").match(/([\d.]+)/);
    return m ? parseInt(m[1].replace(/\./g, ""), 10) : null;
  }
  function parseYear(str) {
    if (!str) return null;
    const m = String(str).match(/(19|20)\d{2}/);
    return m ? parseInt(m[0], 10) : null;
  }
  const PS_TO_KW = 0.73549875;
  function parsePower(str) {
    if (str == null || str === "") return { kw: null, ps: null };
    const s = String(str);
    const kwM = s.match(/([\d.,]+)\s*kW/i);
    const psM = s.match(/([\d.,]+)\s*PS/i);
    const kwRaw = kwM ? parseFloat(kwM[1].replace(/\./g, "").replace(",", ".")) : NaN;
    const psRaw = psM ? parseFloat(psM[1].replace(/\./g, "").replace(",", ".")) : NaN;
    let kw = Number.isFinite(kwRaw) ? Math.round(kwRaw) : null;
    let ps = Number.isFinite(psRaw) ? Math.round(psRaw) : null;
    if (kw == null && ps != null) kw = Math.round(ps * PS_TO_KW);
    if (ps == null && kw != null) ps = Math.round(kw / PS_TO_KW);
    return {
      kw: Number.isFinite(kw) && kw > 0 ? kw : null,
      ps: Number.isFinite(ps) && ps > 0 ? ps : null
    };
  }
  function attrByTag(attributes, tag) {
    if (!Array.isArray(attributes)) return null;
    const a = attributes.find((x) => x && x.tag === tag);
    return a ? a.value : null;
  }
  function resolveNumericId(v) {
    if (v == null || v === "") return null;
    const n = typeof v === "number" ? v : parseInt(String(v), 10);
    return Number.isFinite(n) && n > 0 ? String(n) : null;
  }
  function parseMsParam(ms) {
    if (!ms || typeof ms !== "string") return null;
    const parts = ms.split(";");
    const makeId = (parts[0] || "").trim();
    if (!makeId || !/^\d+$/.test(makeId)) return null;
    const modelId = (parts[1] || "").trim();
    const modelGroupId = (parts[2] || "").trim();
    return {
      makeId,
      modelId: modelId && /^\d+$/.test(modelId) ? modelId : null,
      modelGroupId: modelGroupId && /^\d+$/.test(modelGroupId) ? modelGroupId : null
    };
  }
  function formatMsParam(makeId, modelId, modelGroupId) {
    const m = resolveNumericId(makeId);
    if (!m) return null;
    const mod = resolveNumericId(modelId);
    const grp = resolveNumericId(modelGroupId);
    if (mod) return m + ";" + mod + ";" + (grp || "") + ";";
    return m + ";;;";
  }
  function getMsFromPageUrl(href) {
    try {
      const u = new URL(href || location.href);
      return u.searchParams.get("ms");
    } catch (e) {
      return null;
    }
  }
  function extractIdsFromAd(ad) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    if (!ad) return {};
    const makeId = resolveNumericId(
      ad.makeId ?? ((_a = ad.make) == null ? void 0 : _a.id) ?? ((_b = ad.make) == null ? void 0 : _b.key) ?? ((_c = ad.vehicle) == null ? void 0 : _c.makeId)
    );
    const modelId = resolveNumericId(
      ad.modelId ?? ((_d = ad.model) == null ? void 0 : _d.id) ?? ((_e = ad.model) == null ? void 0 : _e.key) ?? ((_f = ad.vehicle) == null ? void 0 : _f.modelId)
    );
    const modelGroupId = resolveNumericId(
      ad.modelGroupId ?? ((_g = ad.modelGroup) == null ? void 0 : _g.id) ?? ((_h = ad.vehicle) == null ? void 0 : _h.modelGroupId)
    );
    return { makeId, modelId, modelGroupId };
  }
  function normalizeMakeModelLabel(s) {
    return cleanText(s || "").replace(/\s+/g, " ").trim();
  }
  function scoreMakeModelLabelMatch(label, target) {
    const l = normalizeMakeModelLabel(label);
    const t = normalizeMakeModelLabel(target);
    if (!l || !t) return -1;
    if (l === t) return 1e3;
    if (l.startsWith(t)) return 500 + t.length;
    if (t.startsWith(l)) return 100 + l.length;
    return -1;
  }
  function matchSelectOptionValue(selectEl, target) {
    if (!selectEl || !target) return null;
    let best = null;
    let bestScore = -1;
    for (const opt of selectEl.options) {
      if (!opt.value) continue;
      const score = scoreMakeModelLabelMatch(opt.textContent, target);
      if (score > bestScore) {
        bestScore = score;
        best = opt.value;
      }
    }
    return bestScore >= 100 ? best : null;
  }
  function readMakeModelCache(makeId) {
    try {
      const raw = sessionStorage.getItem(MAKE_MODEL_CACHE_PREFIX + makeId);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }
  function writeMakeModelCache(makeId, map) {
    try {
      sessionStorage.setItem(MAKE_MODEL_CACHE_PREFIX + makeId, JSON.stringify(map));
    } catch (e) {
    }
  }
  function readAdMakeModelCache(adId) {
    if (!adId) return null;
    try {
      const raw = sessionStorage.getItem(MAKE_MODEL_AD_CACHE_PREFIX + adId);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }
  function writeAdMakeModelCache(adId, data) {
    if (!adId || !data) return;
    try {
      sessionStorage.setItem(MAKE_MODEL_AD_CACHE_PREFIX + adId, JSON.stringify(data));
    } catch (e) {
    }
  }
  function modelIdFromCache(map, modelName) {
    if (!map || !modelName) return null;
    const target = normalizeMakeModelLabel(modelName);
    let best = null;
    let bestScore = -1;
    for (const [label, id] of Object.entries(map)) {
      const score = scoreMakeModelLabelMatch(label, target);
      if (score > bestScore) {
        bestScore = score;
        best = id;
      }
    }
    return bestScore >= 100 ? best : null;
  }
  function loadModelOptionsForMakeId(makeId) {
    const cached = readMakeModelCache(makeId);
    if (cached && Object.keys(cached).length > 2) {
      return Promise.resolve(cached);
    }
    return new Promise((resolve) => {
      const mk = document.querySelector('select[name="mk"]');
      const md = document.querySelector('select[name="md"]');
      if (!mk || !md) {
        resolve(null);
        return;
      }
      const collect = () => {
        const map = {};
        for (const opt of md.options) {
          if (!opt.value) continue;
          const label = (opt.textContent || "").trim();
          if (label) map[label] = opt.value;
        }
        if (Object.keys(map).length < 2) return null;
        writeMakeModelCache(makeId, map);
        return map;
      };
      if (mk.value === String(makeId) && md.options.length > 2) {
        resolve(collect());
        return;
      }
      mk.value = String(makeId);
      mk.dispatchEvent(new Event("change", { bubbles: true }));
      const startToken = priceRatingFetchToken;
      let tries = 0;
      const poll = () => {
        if (priceRatingFetchToken !== startToken) {
          resolve(null);
          return;
        }
        const map = collect();
        if (map) {
          resolve(map);
          return;
        }
        if (++tries > 40) {
          resolve(null);
          return;
        }
        setTimeout(poll, 100);
      };
      poll();
    });
  }
  function applyMakeModelIdsToProfile(profile, makeId, modelId, modelGroupId) {
    if (!profile) return profile;
    const mk = resolveNumericId(makeId);
    const md = resolveNumericId(modelId);
    const mg = resolveNumericId(modelGroupId);
    if (mk) profile.makeId = mk;
    if (md) profile.modelId = md;
    if (mg) profile.modelGroupId = mg;
    profile.searchMs = formatMsParam(profile.makeId, profile.modelId, profile.modelGroupId) || profile.searchMs || "";
    return profile;
  }
  async function resolveMakeModelIdsForProfile(profile) {
    if (!profile) return profile;
    const adId = profile.id;
    const cachedAd = readAdMakeModelCache(adId);
    if (cachedAd && cachedAd.makeId) {
      return applyMakeModelIdsToProfile(profile, cachedAd.makeId, cachedAd.modelId, cachedAd.modelGroupId);
    }
    const pageMs = getMsFromPageUrl();
    if (pageMs) {
      const parsed = parseMsParam(pageMs);
      if (parsed) {
        applyMakeModelIdsToProfile(profile, parsed.makeId, parsed.modelId, parsed.modelGroupId);
        writeAdMakeModelCache(adId, {
          makeId: profile.makeId,
          modelId: profile.modelId,
          modelGroupId: profile.modelGroupId,
          searchMs: profile.searchMs
        });
        return profile;
      }
    }
    const fromAd = extractIdsFromAd(getVipAdFromState(adId));
    if (fromAd.makeId) {
      applyMakeModelIdsToProfile(profile, fromAd.makeId, fromAd.modelId, fromAd.modelGroupId);
      writeAdMakeModelCache(adId, {
        makeId: profile.makeId,
        modelId: profile.modelId,
        modelGroupId: profile.modelGroupId,
        searchMs: profile.searchMs
      });
      return profile;
    }
    if (profile.makeId && profile.modelId) {
      profile.searchMs = formatMsParam(profile.makeId, profile.modelId, profile.modelGroupId) || profile.searchMs;
      return profile;
    }
    let makeId = profile.makeId || matchSelectOptionValue(document.querySelector('select[name="mk"]'), profile.make) || getMakeIdByName(profile.make);
    if (!makeId) return profile;
    let modelId = profile.modelId || matchSelectOptionValue(document.querySelector('select[name="md"]'), profile.model);
    if (!modelId && profile.model) {
      const map = await loadModelOptionsForMakeId(makeId);
      modelId = modelIdFromCache(map, profile.model);
    }
    applyMakeModelIdsToProfile(profile, makeId, modelId, profile.modelGroupId);
    writeAdMakeModelCache(adId, {
      makeId: profile.makeId,
      modelId: profile.modelId,
      modelGroupId: profile.modelGroupId,
      searchMs: profile.searchMs
    });
    return profile;
  }
  function enrichProfileWithSearchMs(profile, adId) {
    if (!profile) return profile;
    const cachedAd = readAdMakeModelCache(adId || profile.id);
    if (cachedAd && cachedAd.makeId) {
      return applyMakeModelIdsToProfile(profile, cachedAd.makeId, cachedAd.modelId, cachedAd.modelGroupId);
    }
    const fromAd = extractIdsFromAd(getVipAdFromState(adId || profile.id));
    if (fromAd.makeId) {
      applyMakeModelIdsToProfile(profile, fromAd.makeId, fromAd.modelId, fromAd.modelGroupId);
      return profile;
    }
    const pageMs = getMsFromPageUrl();
    if (pageMs) {
      const parsed = parseMsParam(pageMs);
      if (parsed) {
        applyMakeModelIdsToProfile(profile, parsed.makeId, parsed.modelId, parsed.modelGroupId);
        return profile;
      }
    }
    const mk = document.querySelector('select[name="mk"]');
    const md = document.querySelector('select[name="md"]');
    const makeId = matchSelectOptionValue(mk, profile.make) || getMakeIdByName(profile.make);
    const modelId = matchSelectOptionValue(md, profile.model);
    if (makeId || modelId) {
      applyMakeModelIdsToProfile(profile, makeId || profile.makeId, modelId || profile.modelId, profile.modelGroupId);
    }
    return profile;
  }
  function buildVehicleProfileFromAd(ad, adId) {
    var _a, _b;
    if (!ad) return null;
    const attrs = ad.attributes || [];
    const ids = extractIdsFromAd(ad);
    const power = parsePower(attrByTag(attrs, "power"));
    return {
      id: String(adId || ad.id || getAdIdFromUrl() || ""),
      make: ad.make || "",
      model: ad.model || "",
      makeId: ids.makeId || "",
      modelId: ids.modelId || "",
      modelGroupId: ids.modelGroupId || "",
      searchMs: formatMsParam(ids.makeId, ids.modelId, ids.modelGroupId) || "",
      modelRange: attrByTag(attrs, "modelRange") || "",
      trimLine: attrByTag(attrs, "trimLine") || "",
      title: ad.title || "",
      subTitle: ad.subTitle || "",
      priceGross: ((_a = ad.price) == null ? void 0 : _a.grossAmount) ?? parseEuroAmount((_b = ad.price) == null ? void 0 : _b.gross),
      mileageKm: parseKm(attrByTag(attrs, "mileage")),
      firstRegistrationYear: parseYear(attrByTag(attrs, "firstRegistration")),
      powerKw: power.kw,
      powerPs: power.ps,
      fuel: attrByTag(attrs, "fuel") || "",
      transmission: attrByTag(attrs, "transmission") || "",
      category: attrByTag(attrs, "category") || "",
      features: Array.isArray(ad.features) ? ad.features : [],
      priceRating: ad.priceRating || null,
      attributes: attrs
    };
  }
  function getVipPriceRatingAnchor() {
    const cta = queryVisible('article[data-testid="main-cta-box"]');
    if (cta) {
      const area = cta.querySelector('[data-testid="main-price-area"]');
      if (area) return area;
      const label = cta.querySelector('[data-testid="vip-price-label"]');
      if (label) return label.parentElement || label;
    }
    const aside = document.querySelector("aside.iKWwq");
    if (aside) {
      const row = aside.querySelector(".wNWsk");
      if (row) return row;
      const label = aside.querySelector('[data-testid="vip-price-label"]');
      if (label) {
        return label.closest(".wNWsk") || label.parentElement || label;
      }
    }
    return queryVisible('[data-testid="vip-price-box"]') || document.querySelector('[data-testid="vip-price-box"]');
  }
  function readVipVariant(box, title) {
    if (!box || !title) return "";
    const lines = String(box.innerText || "").split("\n").map((s) => s.trim()).filter(Boolean);
    const idx = lines.indexOf(title);
    if (idx === -1) return "";
    const next = lines[idx + 1] || "";
    return /€/.test(next) ? "" : next;
  }
  function readVipTitleAndVariant(box) {
    const titleEl = queryVisible('[data-testid="vip-ad-title"]') || box && box.querySelector("h1, h2, h3") || document.querySelector("h1, h2");
    const title = titleEl ? (titleEl.textContent || "").replace(/\s+/g, " ").trim() : "";
    return { title, subTitle: readVipVariant(box, title) };
  }
  function extractNativePriceRatingFromScriptText(text, adId) {
    if (!text || !adId) return null;
    const needle = '\\"priceRating\\":{';
    let searchFrom = 0;
    while (true) {
      const start = text.indexOf(needle, searchFrom);
      if (start === -1) return null;
      const openBrace = start + needle.length - 1;
      const closeBrace = text.indexOf("}", openBrace);
      if (closeBrace === -1) return null;
      const idMatch = text.slice(closeBrace, closeBrace + 400).match(/\\"id\\":(\d+)/);
      if (idMatch && idMatch[1] === String(adId)) {
        const raw = text.slice(openBrace, closeBrace + 1).replace(/\\"/g, '"');
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed.thresholdLabels) && typeof parsed.vehiclePriceOffset === "number") {
            return parsed;
          }
          return null;
        } catch (e) {
          return null;
        }
      }
      searchFrom = closeBrace + 1;
    }
  }
  function readNativePriceRatingFromDom(adId) {
    if (!adId) return null;
    const scripts = document.querySelectorAll("script");
    for (const script of scripts) {
      const text = script.textContent;
      if (!text || !text.includes("priceRating")) continue;
      const rating = extractNativePriceRatingFromScriptText(text, adId);
      if (rating) return rating;
    }
    return null;
  }
  function buildVehicleProfileDomFallback() {
    const id = getAdIdFromUrl();
    const box = queryVisible('article[data-testid="main-cta-box"]');
    const priceEl = box && box.querySelector('[data-testid="vip-price-label"]') || queryVisible('[data-testid="vip-price-label"]') || document.querySelector('[data-testid="vip-price-label"]');
    const priceGross = priceEl ? parseEuroAmount(priceEl.textContent) : null;
    const techDl = getTechDataDl();
    const attrs = {};
    if (techDl) {
      techDl.querySelectorAll("dt").forEach((dt) => {
        const dd = dt.nextElementSibling;
        if (dd) attrs[dt.textContent.trim()] = dd.textContent.trim();
      });
    }
    const power = parsePower(attrs["Leistung"]);
    const { title, subTitle } = readVipTitleAndVariant(box);
    const { make, model } = splitMakeModelFromTitle(title);
    priceRatingDebugLog("VIP-Profil aus Seiteninhalt", { title, subTitle, make, model });
    return {
      id: id || "",
      make,
      model,
      modelRange: attrs["Baureihe"] || "",
      trimLine: attrs["Ausstattungslinie"] || "",
      title,
      subTitle,
      priceGross,
      mileageKm: parseKm(attrs["Kilometerstand"]),
      firstRegistrationYear: parseYear(attrs["Erstzulassung"]),
      powerKw: power.kw,
      powerPs: power.ps,
      fuel: attrs["Kraftstoffart"] || "",
      transmission: attrs["Getriebe"] || "",
      category: attrs["Kategorie"] || "",
      features: getFeatureItems().map((li) => li.textContent.trim()),
      priceRating: readNativePriceRatingFromDom(id),
      attributes: []
    };
  }
  let vehicleProfileMemo = { key: "", ts: 0, profile: null };
  function getVehicleProfileMemoKey(adId) {
    const id = adId || getAdIdFromUrl() || "";
    const cfg = getPriceRating(runtimeState.featureFlags);
    const desc = isVehicleDetailPage() && getDescriptionEl() ? (getDescriptionEl().textContent || "").length : 0;
    return [
      location.pathname,
      id,
      cfg.onlyFavoriteWeights ? 1 : 0,
      cfg.kmToleranceAbs,
      cfg.yearTolerance,
      cfg.powerToleranceKw,
      desc
    ].join("|");
  }
  function buildVehicleProfile(adId) {
    const memoKey = getVehicleProfileMemoKey(adId);
    const now = Date.now();
    if (vehicleProfileMemo.key === memoKey && now - vehicleProfileMemo.ts < 1200) {
      return vehicleProfileMemo.profile ? { ...vehicleProfileMemo.profile } : null;
    }
    const id = adId || getAdIdFromUrl();
    const ad = getVipAdFromState(id);
    let profile = null;
    if (ad) profile = buildVehicleProfileFromAd(ad, id);
    else if (isVehicleDetailPage()) profile = buildVehicleProfileDomFallback();
    const enriched = enrichProfileWithSearchMs(profile, id);
    if (enriched && enriched.priceGross == null) {
      vehicleProfileMemo = { key: "", ts: 0, profile: null };
      return enriched;
    }
    vehicleProfileMemo = { key: memoKey, ts: now, profile: enriched ? { ...enriched } : null };
    return enriched;
  }
  function getPreisGewichtForConfig(cfg, prCfg) {
    if (!cfg) return 0;
    const pr = prCfg || getPriceRating(runtimeState.featureFlags);
    if (pr.onlyFavoriteWeights && cfg.favorit !== true) return 0;
    const w = cfg.preisGewicht;
    if (typeof w === "number" && Number.isFinite(w)) return w > 0 ? w : 0;
    const key = (cfg.anzeige || "").trim().toLowerCase();
    return DEFAULT_PREIS_GEWICHT_BY_ANZEIGE[key] || 0;
  }
  function matchTitleTokensToConfigs(text, configs, keys, breakdown) {
    if (!text) return;
    const parts = String(text).split(/[+/,·|]/).map((s) => cleanText(s)).filter(Boolean);
    const blob = cleanText(text);
    configs.forEach((cfg) => {
      if (!cfg.aktiv) return;
      if (cfg.nurInFeatures === true) return;
      const key = (cfg.anzeige || "").trim().toLowerCase();
      if (!key || keys.has(key)) return;
      const weight = getPreisGewichtForConfig(cfg);
      if (weight <= 0) return;
      let hit = false;
      for (const b of cfg.begriffe || []) {
        const bt = cleanText(b);
        if (!bt || bt.length < 2) continue;
        if (blob.includes(bt)) {
          hit = true;
          break;
        }
        for (const p of parts) {
          if (p.includes(bt) || p.length >= 4 && bt.startsWith(p)) {
            hit = true;
            break;
          }
        }
        if (hit) break;
      }
      if (!hit) return;
      keys.add(key);
      breakdown.push({
        key,
        label: cfg.anzeige,
        weight,
        source: "title"
      });
    });
  }
  function equipmentFingerprintForTexts(texts, configs) {
    const keys = new Set();
    const breakdown = [];
    const sources = [];
    if (texts.titleBlob) {
      sources.push({
        id: "title",
        confidence: "high",
        text: texts.titleBlob,
        tokens: tokenize(texts.titleBlob)
      });
    }
    if (texts.featuresText) {
      sources.push({
        id: "features",
        confidence: "high",
        text: texts.featuresText,
        tokens: tokenize(texts.featuresText)
      });
    }
    if (texts.descriptionText) {
      const conf = classifyDescription(texts.descriptionText);
      sources.push({
        id: "description",
        confidence: conf,
        text: texts.descriptionText.replace(/,/g, " "),
        tokens: tokenize(texts.descriptionText)
      });
    }
    const hits = collectConfigMatches(sources, configs);
    hits.forEach((hit) => {
      const cfg = configs.find((c) => cleanText(c.anzeige) === cleanText(hit.anzeige));
      const key = (hit.anzeige || "").trim().toLowerCase();
      if (!key || keys.has(key)) return;
      const weight = getPreisGewichtForConfig(cfg);
      if (weight <= 0) return;
      keys.add(key);
      breakdown.push({
        key,
        label: hit.anzeige,
        weight,
        source: hit.source || "match"
      });
    });
    matchTitleTokensToConfigs(texts.titleBlob || "", configs, keys, breakdown);
    const score = breakdown.reduce((s, b) => s + b.weight, 0);
    return { keys, score, breakdown };
  }
  function equipmentFingerprintFromProfile(profile) {
    const configs = runtimeState.suchKonfigurationen;
    if (isVehicleDetailPage() && document.querySelector('[data-testid="vip-features-list"]')) {
      const rawItems = extractRawEquipmentItems();
      const keys = new Set();
      const breakdown = [];
      rawItems.forEach((raw) => {
        const cfg = findConfigEntryForRawLabel(raw.label);
        if (!cfg || !cfg.aktiv) return;
        const key = (cfg.anzeige || "").trim().toLowerCase();
        if (!key || keys.has(key)) return;
        const weight = getPreisGewichtForConfig(cfg);
        if (weight <= 0) return;
        keys.add(key);
        breakdown.push({
          key,
          label: cfg.anzeige,
          weight,
          source: raw.source || "features"
        });
      });
      matchTitleTokensToConfigs(
        [profile.title, profile.subTitle].filter(Boolean).join(" "),
        configs,
        keys,
        breakdown
      );
      const score = breakdown.reduce((s, b) => s + b.weight, 0);
      return { keys, score, breakdown };
    }
    const featuresText = (profile.features || []).join(" | ");
    const descEl = isVehicleDetailPage() ? getDescriptionEl() : null;
    const descriptionText = descEl ? descEl.textContent.replace(/\s+/g, " ").trim() : "";
    return equipmentFingerprintForTexts({
      titleBlob: [profile.title, profile.subTitle].filter(Boolean).join(" "),
      featuresText,
      descriptionText
    }, configs);
  }
  function buildCohortSearchUrl(profile, prCfg) {
    const useModelRange = !prCfg || prCfg.useModelRange !== false;
    const u = new URL("https://suchen.mobile.de/fahrzeuge/search.html");
    u.searchParams.set("isSearchRequest", "true");
    u.searchParams.set("scopeId", "C");
    u.searchParams.set("vc", "Car");
    u.searchParams.set("s", "Car");
    u.searchParams.set("dam", "false");
    const modelGroupId = useModelRange ? profile.modelGroupId : null;
    const ms = useModelRange ? profile.searchMs || formatMsParam(profile.makeId, profile.modelId, modelGroupId) : formatMsParam(profile.makeId, profile.modelId, null);
    if (ms) {
      u.searchParams.set("ms", ms);
    } else if (profile.makeId) {
      u.searchParams.set("mk", profile.makeId);
      if (profile.modelId) u.searchParams.set("md", profile.modelId);
    } else if (profile.make && profile.model) {
      u.searchParams.set("userInput", (profile.make + " " + profile.model).trim());
    } else if (profile.make) {
      u.searchParams.set("userInput", profile.make.trim());
    }
    if (profile.mileageKm != null) {
      const tolKm = Math.max(0, parseInt(prCfg.kmToleranceAbs, 10) || 0);
      const min = Math.max(0, Math.floor(profile.mileageKm - tolKm));
      const max = Math.ceil(profile.mileageKm + tolKm);
      u.searchParams.set("ml", min + ":" + max);
    }
    if (profile.firstRegistrationYear != null) {
      const yTol = Math.max(0, parseInt(prCfg.yearTolerance, 10) || 0);
      const yMin = profile.firstRegistrationYear - yTol;
      const yMax = profile.firstRegistrationYear + yTol;
      u.searchParams.set("fr", yMin + ":" + yMax);
    }
    const powerKw = profile.powerKw != null ? profile.powerKw : profile.powerPs != null ? Math.round(profile.powerPs * PS_TO_KW) : null;
    if (powerKw != null) {
      const pTolKw = Math.max(0, parseInt(prCfg.powerToleranceKw, 10) || 0);
      const pMin = Math.max(1, Math.floor(powerKw - pTolKw));
      const pMax = Math.ceil(powerKw + pTolKw);
      u.searchParams.set("pw", pMin + ":" + pMax);
    }
    return u.toString();
  }
  function cohortYearBucketSize(pr) {
    const yearBucketRaw = Math.max(1, parseInt(pr && pr.keyYearBucket, 10) || 1);
    const yearTol = Math.max(0, parseInt(pr && pr.yearTolerance, 10) || 0);
    return Math.max(yearBucketRaw, yearTol * 2 + 1);
  }
  function profileForCohortCacheKey(profile, prCfg) {
    const pr = prCfg || getPriceRating(runtimeState.featureFlags);
    const useModelRange = pr.useModelRange !== false;
    const useMileage = pr.keyUseMileage !== false;
    const useYear = pr.keyUseYear !== false;
    const usePower = pr.keyUsePower !== false;
    const kmBucket = Math.max(500, parseInt(pr.keyKmBucket, 10) || 5e3);
    const yearBucket = cohortYearBucketSize(pr);
    const powerBucket = Math.max(1, parseInt(pr.keyPowerBucket, 10) || 10);
    const p = {
      makeId: profile.makeId || "",
      modelId: profile.modelId || "",
      make: profile.make || "",
      model: profile.model || "",
      modelRange: useModelRange ? profile.modelRange || "" : "",
      mileageKm: useMileage ? profile.mileageKm : null,
      firstRegistrationYear: useYear ? profile.firstRegistrationYear : null,
      powerKw: usePower ? profile.powerKw : null,
      powerPs: usePower ? profile.powerPs : null
    };
    if (p.mileageKm != null) {
      const tolKm = Math.max(0, parseInt(pr.kmToleranceAbs, 10) || 0);
      const min = Math.max(0, Math.floor(p.mileageKm - tolKm));
      const max = Math.ceil(p.mileageKm + tolKm);
      const mid = Math.round((min + max) / 2);
      p.mileageKm = Math.round(mid / kmBucket) * kmBucket;
    }
    if (p.firstRegistrationYear != null) {
      p.firstRegistrationYear = Math.floor(p.firstRegistrationYear / yearBucket) * yearBucket;
    }
    if (p.powerKw == null && p.powerPs != null) {
      p.powerKw = Math.round(p.powerPs * PS_TO_KW);
    }
    if (p.powerKw != null) {
      const pTolKw = Math.max(0, parseInt(pr.powerToleranceKw, 10) || 0);
      const min = Math.max(1, Math.floor(p.powerKw - pTolKw));
      const max = Math.ceil(p.powerKw + pTolKw);
      const mid = Math.round((min + max) / 2);
      p.powerKw = Math.round(mid / powerBucket) * powerBucket;
      p.powerPs = null;
    }
    return p;
  }
  function cohortCacheKey(profile, prCfg) {
    const p = profileForCohortCacheKey(profile, prCfg);
    const mk = resolveNumericId(p.makeId) || "";
    const md = resolveNumericId(p.modelId) || "";
    return [
      mk || (p.make || "").toLowerCase(),
      md,
      p.modelRange,
      p.mileageKm,
      p.firstRegistrationYear,
      p.powerKw || p.powerPs
    ].join("|").toLowerCase();
  }
  async function waitForVipAdInState(adId, timeoutMs = 3500) {
    const id = adId || getAdIdFromUrl();
    if (!id) return null;
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const ad = getVipAdFromState(id);
      if (ad) return ad;
      await new Promise((r) => setTimeout(r, 80));
    }
    return getVipAdFromState(id);
  }
  async function ensureVehicleProfileReady(profile) {
    if (!profile || !profile.id) return profile;
    let ad = getVipAdFromState(profile.id);
    if (!ad) {
      ad = await waitForVipAdInState(profile.id);
      if (ad) {
        vehicleProfileMemo = { key: "", ts: 0, profile: null };
        const rebuilt = buildVehicleProfile(profile.id);
        if (rebuilt) Object.assign(profile, rebuilt);
      }
    }
    await resolveMakeModelIdsForProfile(profile);
    if (!resolveNumericId(profile.modelId) && profile.model) {
      await new Promise((r) => setTimeout(r, 350));
      vehicleProfileMemo = { key: "", ts: 0, profile: null };
      const rebuilt = buildVehicleProfile(profile.id);
      if (rebuilt) Object.assign(profile, rebuilt);
      await resolveMakeModelIdsForProfile(profile);
    }
    return profile;
  }
  function cohortHumanLabel(profile, prCfg) {
    if (!profile) return null;
    const p = profileForCohortCacheKey(profile, prCfg);
    const model = [p.make || p.makeId || "", p.model || p.modelId || ""].filter(Boolean).join(" ").trim();
    const parts = [];
    if (model) parts.push(model);
    if (typeof p.firstRegistrationYear === "number") {
      const size = cohortYearBucketSize(prCfg || getPriceRating(runtimeState.featureFlags));
      const end = p.firstRegistrationYear + size - 1;
      parts.push("EZ " + (size > 1 ? p.firstRegistrationYear + "–" + end : p.firstRegistrationYear));
    }
    if (typeof p.mileageKm === "number") parts.push("km ~" + p.mileageKm.toLocaleString("de-DE"));
    if (typeof p.powerKw === "number") parts.push("kW ~" + p.powerKw);
    return parts.join(" | ");
  }
  function createEmptyPriceDataStore() {
    return {
      version: PRICE_DATA_STORE_VERSION,
      updatedTs: Date.now(),
      adsById: {},
      cohortsByKey: {},
      anchorsByAdId: {}
    };
  }
  function readPriceDataStore() {
    try {
      const raw = localStorage.getItem(PRICE_DATA_STORE_KEY);
      if (!raw) return createEmptyPriceDataStore();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return createEmptyPriceDataStore();
      if (parsed.version !== PRICE_DATA_STORE_VERSION) return createEmptyPriceDataStore();
      parsed.adsById = parsed.adsById && typeof parsed.adsById === "object" ? parsed.adsById : {};
      parsed.cohortsByKey = parsed.cohortsByKey && typeof parsed.cohortsByKey === "object" ? parsed.cohortsByKey : {};
      parsed.anchorsByAdId = parsed.anchorsByAdId && typeof parsed.anchorsByAdId === "object" ? parsed.anchorsByAdId : {};
      return parsed;
    } catch (e) {
      return createEmptyPriceDataStore();
    }
  }
  function prunePriceDataStore(store, nowTs) {
    if (!store || typeof store !== "object") return createEmptyPriceDataStore();
    const now = nowTs || Date.now();
    const maxAge = PRICE_COHORT_CACHE_TTL_MS;
    const cohorts = Object.entries(store.cohortsByKey || {}).filter(([, c]) => c && typeof c.ts === "number" && now - c.ts <= maxAge && Array.isArray(c.adIds) && c.adIds.length > 0).sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
    const keptCohorts = cohorts.slice(0, PRICE_DATA_STORE_MAX_COHORTS);
    store.cohortsByKey = Object.fromEntries(keptCohorts);
    const anchors = Object.entries(store.anchorsByAdId || {}).filter(([, a]) => a && typeof a.ts === "number" && now - a.ts <= maxAge).sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0)).slice(0, 300);
    store.anchorsByAdId = Object.fromEntries(anchors);
    const keepAdIds = new Set();
    keptCohorts.forEach(([, c]) => {
      (c.adIds || []).forEach((id) => keepAdIds.add(String(id)));
    });
    anchors.forEach(([id]) => keepAdIds.add(String(id)));
    Object.entries(store.adsById || {}).forEach(([id, ad]) => {
      if (!ad || typeof ad !== "object") return;
      if (typeof ad.ts === "number" && now - ad.ts <= maxAge) keepAdIds.add(String(id));
    });
    const ads = Object.entries(store.adsById || {}).filter(([id, ad]) => keepAdIds.has(String(id)) && ad && typeof ad === "object").sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0)).slice(0, PRICE_DATA_STORE_MAX_ADS);
    store.adsById = Object.fromEntries(ads);
    store.updatedTs = now;
    return store;
  }
  function writePriceDataStore(store) {
    try {
      const pruned = prunePriceDataStore(store, Date.now());
      localStorage.setItem(PRICE_DATA_STORE_KEY, JSON.stringify(pruned));
      return true;
    } catch (e) {
      return false;
    }
  }
  function normalizeAdForPriceStore(profile, ts) {
    if (!profile || !profile.id) return null;
    const id = String(profile.id);
    const out = {
      id,
      ts: ts || Date.now(),
      make: profile.make || "",
      model: profile.model || "",
      makeId: profile.makeId || "",
      modelId: profile.modelId || "",
      modelGroupId: profile.modelGroupId || "",
      modelRange: profile.modelRange || "",
      title: profile.title || "",
      priceGross: typeof profile.priceGross === "number" ? profile.priceGross : null,
      mileageKm: typeof profile.mileageKm === "number" ? profile.mileageKm : null,
      firstRegistrationYear: typeof profile.firstRegistrationYear === "number" ? profile.firstRegistrationYear : null,
      powerKw: typeof profile.powerKw === "number" ? profile.powerKw : null,
      powerPs: typeof profile.powerPs === "number" ? profile.powerPs : null,
      fuel: profile.fuel || "",
      transmission: profile.transmission || "",
      equipment: profile.equipment && typeof profile.equipment.score === "number" ? {
        score: profile.equipment.score,
        breakdown: Array.isArray(profile.equipment.breakdown) ? profile.equipment.breakdown : []
      } : null,
      equipmentFromVipCache: !!profile.equipmentFromVipCache
    };
    return out;
  }
  function mergePriceDataStoreAdEntry(prev, ad, ts) {
    const merged = { ...prev || {}, ...ad, ts: ts || Date.now() };
    if (prev && prev.equipmentFromVipCache && prev.equipment) {
      merged.equipment = prev.equipment;
      merged.equipmentFromVipCache = true;
    }
    return merged;
  }
  function writePriceDataStoreCohort(cacheKey, items, ts) {
    if (!cacheKey || !Array.isArray(items) || !items.length) return;
    const now = ts || Date.now();
    const store = readPriceDataStore();
    const adIds = [];
    items.forEach((item) => {
      const ad = normalizeAdForPriceStore(item, now);
      if (!ad) return;
      store.adsById[ad.id] = mergePriceDataStoreAdEntry(store.adsById[ad.id], ad, now);
      adIds.push(ad.id);
    });
    if (!adIds.length) return;
    const uniqueAdIds = [...new Set(adIds)];
    store.cohortsByKey[cacheKey] = {
      ts: now,
      adIds: uniqueAdIds,
      count: uniqueAdIds.length,
      vipDetails: items.filter((c) => c && c.equipmentFromVipCache).length
    };
    writePriceDataStore(store);
  }
  function readPriceDataStoreCohort(cacheKey) {
    if (!cacheKey) return null;
    const store = readPriceDataStore();
    const cohort = store.cohortsByKey[cacheKey];
    if (!cohort || typeof cohort.ts !== "number") return null;
    if (Date.now() - cohort.ts > PRICE_COHORT_CACHE_TTL_MS) return null;
    const out = [];
    (cohort.adIds || []).forEach((id) => {
      const ad = store.adsById[String(id)];
      if (!ad || typeof ad !== "object") return;
      const item = { ...ad };
      if (item.equipment && typeof item.equipment.score === "number") {
        item.equipmentFromVipCache = !!item.equipmentFromVipCache;
      }
      out.push(item);
    });
    return out.length ? out : null;
  }
  function mergePriceDataStoreImport(rawStore) {
    if (!rawStore || typeof rawStore !== "object") return { mergedAds: 0, mergedCohorts: 0, mergedAnchors: 0 };
    const incomingAds = rawStore.adsById && typeof rawStore.adsById === "object" ? rawStore.adsById : {};
    const incomingCohorts = rawStore.cohortsByKey && typeof rawStore.cohortsByKey === "object" ? rawStore.cohortsByKey : {};
    const incomingAnchors = rawStore.anchorsByAdId && typeof rawStore.anchorsByAdId === "object" ? rawStore.anchorsByAdId : {};
    const store = readPriceDataStore();
    let mergedAds = 0;
    let mergedCohorts = 0;
    let mergedAnchors = 0;
    Object.entries(incomingAds).forEach(([id, ad]) => {
      if (!ad || typeof ad !== "object") return;
      const key = String(id);
      const prev = store.adsById[key];
      const inTs = typeof ad.ts === "number" ? ad.ts : 0;
      const prevTs = prev && typeof prev.ts === "number" ? prev.ts : 0;
      if (!prev || inTs >= prevTs) {
        store.adsById[key] = { ...prev, ...ad, id: key };
        mergedAds += 1;
      }
    });
    Object.entries(incomingCohorts).forEach(([key, cohort]) => {
      if (!cohort || typeof cohort !== "object" || !Array.isArray(cohort.adIds)) return;
      const prev = store.cohortsByKey[key];
      const inTs = typeof cohort.ts === "number" ? cohort.ts : 0;
      const prevTs = prev && typeof prev.ts === "number" ? prev.ts : 0;
      if (!prev || inTs >= prevTs) {
        store.cohortsByKey[key] = {
          ts: inTs || Date.now(),
          adIds: cohort.adIds.map((v) => String(v)).filter(Boolean),
          count: typeof cohort.count === "number" ? cohort.count : cohort.adIds.length,
          vipDetails: typeof cohort.vipDetails === "number" ? cohort.vipDetails : 0
        };
        mergedCohorts += 1;
      }
    });
    store.anchorsByAdId = store.anchorsByAdId && typeof store.anchorsByAdId === "object" ? store.anchorsByAdId : {};
    Object.entries(incomingAnchors).forEach(([id, anchor]) => {
      if (!anchor || typeof anchor !== "object") return;
      const key = String(id);
      const prev = store.anchorsByAdId[key];
      const inTs = typeof anchor.ts === "number" ? anchor.ts : 0;
      const prevTs = prev && typeof prev.ts === "number" ? prev.ts : 0;
      if (!prev || inTs >= prevTs) {
        store.anchorsByAdId[key] = { ...prev, ...anchor };
        mergedAnchors += 1;
      }
    });
    const ok = writePriceDataStore(store);
    return ok ? { mergedAds, mergedCohorts, mergedAnchors } : { mergedAds: 0, mergedCohorts: 0, mergedAnchors: 0 };
  }
  function profileFromVipCohortAnchor(anchor) {
    if (!anchor || typeof anchor !== "object") return null;
    return {
      makeId: anchor.makeId || "",
      modelId: anchor.modelId || "",
      make: anchor.make || "",
      model: anchor.model || "",
      modelRange: anchor.modelRange || "",
      mileageKm: anchor.mileageKm,
      firstRegistrationYear: anchor.firstRegistrationYear,
      powerKw: anchor.powerKw,
      powerPs: null
    };
  }
  function readVipCohortAnchors() {
    const store = readPriceDataStore();
    const now = Date.now();
    return Object.entries(store.anchorsByAdId || {}).filter(([, a]) => a && typeof a.ts === "number" && now - a.ts <= PRICE_COHORT_CACHE_TTL_MS).map(([adId, anchor]) => ({ adId, anchor }));
  }
  function persistVipCohortAnchor(profile, prCfg) {
    if (!profile || !profile.id) return;
    const pr = prCfg || getPriceRating(runtimeState.featureFlags);
    if (!(profile.makeId || profile.make) || !(profile.modelId || profile.model)) return;
    const cacheKey = cohortCacheKey(profile, pr);
    if (!cacheKey) return;
    const bucketed = profileForCohortCacheKey(profile, pr);
    const anchor = {
      cacheKey,
      makeId: bucketed.makeId || "",
      modelId: bucketed.modelId || "",
      modelRange: bucketed.modelRange || "",
      mileageKm: bucketed.mileageKm,
      firstRegistrationYear: bucketed.firstRegistrationYear,
      powerKw: bucketed.powerKw,
      make: profile.make || "",
      model: profile.model || "",
      ts: Date.now()
    };
    const store = readPriceDataStore();
    store.anchorsByAdId = store.anchorsByAdId && typeof store.anchorsByAdId === "object" ? store.anchorsByAdId : {};
    store.anchorsByAdId[String(profile.id)] = anchor;
    writePriceDataStore(store);
    priceRatingDebugLog("VIP-Kohorten-Anker gespeichert", { adId: profile.id, cacheKey });
  }
  function cohortCacheStorageKey(key) {
    return PRICE_COHORT_CACHE_PREFIX + key;
  }
  function readCohortCache(key) {
    const fromStore = readPriceDataStoreCohort(key);
    if (fromStore && fromStore.length) return fromStore;
    const storageKey = cohortCacheStorageKey(key);
    try {
      let raw = localStorage.getItem(storageKey);
      if (!raw) {
        raw = sessionStorage.getItem(storageKey);
        if (raw) {
          try {
            localStorage.setItem(storageKey, raw);
            sessionStorage.removeItem(storageKey);
          } catch (e) {
          }
        }
      }
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || Date.now() - parsed.ts > PRICE_COHORT_CACHE_TTL_MS) return null;
      const items = parsed.items || null;
      if (Array.isArray(items) && items.length) writePriceDataStoreCohort(key, items, parsed.ts || Date.now());
      return items;
    } catch (e) {
      return null;
    }
  }
  function notifyCohortCacheUpdated() {
    try {
      localStorage.setItem(PRICE_COHORT_CACHE_PREFIX + "_updated", String(Date.now()));
    } catch (e) {
    }
  }
  const COHORT_GENERATION_KEY = PRICE_COHORT_CACHE_PREFIX + "_generation";
  function cohortContentSignature(items) {
    return (items || []).map((it) => it ? it.id + ":" + it.priceGross + ":" + (it.equipment ? it.equipment.score : "") : "").sort().join(",");
  }
  function readCohortGeneration() {
    try {
      return localStorage.getItem(COHORT_GENERATION_KEY) || "0";
    } catch (e) {
      return "0";
    }
  }
  function writeCohortCache(key, items) {
    try {
      const before = cohortContentSignature(readCohortCache(key));
      writePriceDataStoreCohort(key, items, Date.now());
      localStorage.setItem(cohortCacheStorageKey(key), JSON.stringify({
        ts: Date.now(),
        items
      }));
      if (cohortContentSignature(readCohortCache(key)) !== before) {
        localStorage.setItem(COHORT_GENERATION_KEY, String(Date.now()) + Math.random().toString(36).slice(2, 6));
        notifyCohortCacheUpdated();
      }
    } catch (e) {
    }
  }
  function mergeCohortCache(key, newItems) {
    if (!key || !Array.isArray(newItems) || !newItems.length) return 0;
    const existing = readCohortCache(key) || [];
    const byId = new Map();
    existing.forEach((it) => {
      if (it && it.id) byId.set(String(it.id), it);
    });
    newItems.forEach((it) => {
      if (it && it.id) byId.set(String(it.id), it);
    });
    const merged = [...byId.values()];
    if (merged.length < 1) return 0;
    writeCohortCache(key, merged);
    return merged.length;
  }
  function findCohortItemsFromStoreByProfile(profile, prCfg) {
    if (!profile) return [];
    const pr = prCfg || getPriceRating(runtimeState.featureFlags);
    const store = readPriceDataStore();
    const now = Date.now();
    const byId = new Map();
    Object.entries(store.cohortsByKey || {}).forEach(([, cohort]) => {
      if (!cohort || typeof cohort.ts !== "number" || now - cohort.ts > PRICE_COHORT_CACHE_TTL_MS) return;
      (cohort.adIds || []).forEach((id) => {
        const ad = store.adsById[String(id)];
        if (!ad || typeof ad !== "object") return;
        const item = { ...ad };
        if (item.equipment && typeof item.equipment.score === "number") {
          item.equipmentFromVipCache = !!item.equipmentFromVipCache;
        }
        if (!itemMatchesCohortProfile(item, profile, pr)) return;
        byId.set(String(id), item);
      });
    });
    return [...byId.values()];
  }
  function prunePriceStorage(storage, nowTs) {
    const now = Date.now();
    const rules = [
      [PRICE_RATING_UI_CACHE_PREFIX, PRICE_RATING_UI_CACHE_TTL_MS],
      [PRICE_VIP_EQUIP_CACHE_PREFIX, PRICE_COHORT_CACHE_TTL_MS],
      [PRICE_COHORT_CACHE_PREFIX, PRICE_COHORT_CACHE_TTL_MS]
    ];
    let removed = 0;
    try {
      const target = storage || localStorage;
      const keys = [];
      for (let i = 0; i < target.length; i++) keys.push(target.key(i));
      keys.forEach((key) => {
        const rule = rules.find(([prefix]) => String(key).startsWith(prefix));
        if (!rule || key === PRICE_COHORT_CACHE_PREFIX + "_updated" || key === COHORT_GENERATION_KEY) return;
        let ts = 0;
        try {
          ts = JSON.parse(target.getItem(key)).ts || 0;
        } catch (e) {
        }
        if (now - ts <= rule[1]) return;
        target.removeItem(key);
        removed++;
      });
    } catch (e) {
    }
    return removed;
  }
  let priceStoreReadMemo = { raw: null, store: null };
  function readPriceDataStoreReadonly() {
    const raw = localStorage.getItem(PRICE_DATA_STORE_KEY);
    if (!priceStoreReadMemo.store || priceStoreReadMemo.raw !== raw) {
      priceStoreReadMemo = { raw, store: readPriceDataStore() };
    }
    return priceStoreReadMemo.store;
  }
  function vipEquipCacheStorageKey(adId) {
    return PRICE_VIP_EQUIP_CACHE_PREFIX + String(adId || "");
  }
  function readVipEquipCache(adId) {
    if (!adId) return null;
    try {
      const store = readPriceDataStoreReadonly();
      const ad = store.adsById[String(adId)];
      if (ad && ad.equipmentFromVipCache && ad.equipment && typeof ad.equipment.score === "number") {
        return ad.equipment;
      }
    } catch (e) {
    }
    try {
      const raw = localStorage.getItem(vipEquipCacheStorageKey(adId));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.equipment || typeof parsed.equipment.score !== "number") return null;
      if (Date.now() - (parsed.ts || 0) > PRICE_COHORT_CACHE_TTL_MS) return null;
      return parsed.equipment;
    } catch (e) {
      return null;
    }
  }
  function writeVipEquipCache(adId, equipment) {
    if (!adId || !equipment || typeof equipment.score !== "number") return;
    try {
      const store = readPriceDataStore();
      const key = String(adId);
      const prev = store.adsById[key] || { id: key };
      store.adsById[key] = {
        ...prev,
        id: key,
        ts: Date.now(),
        equipment: {
          score: equipment.score,
          breakdown: Array.isArray(equipment.breakdown) ? equipment.breakdown : []
        },
        equipmentFromVipCache: true
      };
      writePriceDataStore(store);
      localStorage.setItem(vipEquipCacheStorageKey(adId), JSON.stringify({
        ts: Date.now(),
        equipment: {
          score: equipment.score,
          breakdown: Array.isArray(equipment.breakdown) ? equipment.breakdown : []
        }
      }));
    } catch (e) {
    }
  }
  function profileFromSearchPageUrl(href) {
    try {
      const u = new URL(href, location.origin);
      if (!/\/fahrzeuge\/search\.html/.test(u.pathname)) return null;
      const p = {
        make: "",
        model: "",
        makeId: "",
        modelId: "",
        modelGroupId: "",
        searchMs: "",
        searchMsList: [],
        modelIdList: [],
        modelRange: "",
        mileageKm: null,
        firstRegistrationYear: null,
        powerKw: null,
        powerPs: null,
        fuel: "",
        transmission: ""
      };
      const msValues = u.searchParams.getAll("ms").filter(Boolean);
      if (msValues.length) {
        p.searchMsList = msValues;
        p.searchMs = msValues[0];
        const parsedList = msValues.map((v) => parseMsParam(v)).filter(Boolean);
        if (parsedList.length) {
          p.makeId = parsedList[0].makeId || "";
          p.modelId = parsedList[0].modelId || "";
          p.modelGroupId = parsedList[0].modelGroupId || "";
          p.modelIdList = [...new Set(parsedList.map((x) => x.modelId || "").filter(Boolean))];
        }
      }
      const midRange = (param) => {
        const v = u.searchParams.get(param);
        if (!v || !v.includes(":")) return null;
        const a = parseInt(v.split(":")[0], 10);
        const b = parseInt(v.split(":")[1], 10);
        if (Number.isNaN(a) || Number.isNaN(b)) return null;
        return Math.round((a + b) / 2);
      };
      p.mileageKm = midRange("ml");
      p.firstRegistrationYear = midRange("fr");
      p.powerKw = midRange("pw");
      return p;
    } catch (e) {
      return null;
    }
  }
  function parseCohortItemsFromState(state, excludeId) {
    const rawList = findSrpListingsInState(state);
    return rawList.map(normalizeComparableAd).filter(Boolean).filter((c) => !excludeId || String(c.id) !== String(excludeId));
  }
  function cohortItemsFromSrpCards(excludeId) {
    if (typeof document === "undefined") return [];
    const items = [];
    const seen = new Set();
    listingRootsFromRoot(document.body).forEach((card) => {
      const prof = profileFromSrpCard(card);
      if (!prof || !prof.id || prof.priceGross == null) return;
      const id = String(prof.id);
      if (seen.has(id) || excludeId && id === String(excludeId)) return;
      seen.add(id);
      items.push(prof.equipment ? prof : attachEquipmentFingerprint(prof));
    });
    return items;
  }
  function countSrpListingCards() {
    if (typeof document === "undefined") return 0;
    return listingRootsFromRoot(document.body).length;
  }
  function pickSrpStatusSource(stateItems, stateRawCount, cardItems, cardCount) {
    if (Array.isArray(stateItems) && stateItems.length) {
      return { source: "state", items: stateItems, rawListings: stateRawCount || 0 };
    }
    if (Array.isArray(cardItems) && cardItems.length) {
      return { source: "cards", items: cardItems, rawListings: cardCount || cardItems.length };
    }
    return { source: null, items: [], rawListings: Math.max(stateRawCount || 0, cardCount || 0) };
  }
  function cohortItemsFromSearchPage(excludeId) {
    const state = getPageInitialState();
    const fromState = state ? parseCohortItemsFromState(state, excludeId) : [];
    if (fromState.length) return fromState;
    return cohortItemsFromSrpCards(excludeId);
  }
  function enrichCohortItemFromSearchContext(item, searchProfile) {
    if (!item || !searchProfile) return item;
    const out = { ...item };
    if (!out.makeId && searchProfile.makeId) out.makeId = String(searchProfile.makeId);
    if (!out.modelId && searchProfile.modelId) out.modelId = String(searchProfile.modelId);
    if (!out.modelGroupId && searchProfile.modelGroupId) out.modelGroupId = String(searchProfile.modelGroupId);
    return out;
  }
  function sameMakeModelForCohort(item, profile) {
    const norm2 = (v) => String(v || "").trim().toLowerCase();
    const iMakeId = norm2(item && item.makeId);
    const iModelId = norm2(item && item.modelId);
    const pMakeId = norm2(profile && profile.makeId);
    const pModelId = norm2(profile && profile.modelId);
    if (iMakeId && iModelId && pMakeId && pModelId) {
      return iMakeId === pMakeId && iModelId === pModelId;
    }
    const iMake = norm2(item && item.make);
    const iModel = norm2(item && item.model);
    const pMake = norm2(profile && profile.make);
    const pModel = norm2(profile && profile.model);
    return !!(iMake && iModel && pMake && pModel && iMake === pMake && iModel === pModel);
  }
  function itemMatchesCohortProfile(item, profile, prCfg) {
    if (!item || !profile) return false;
    if (!sameMakeModelForCohort(item, profile)) return false;
    const pr = prCfg || getPriceRating(runtimeState.featureFlags);
    if (pr.keyUseMileage !== false && profile.mileageKm != null) {
      if (item.mileageKm == null) return false;
      const tol = Math.max(0, parseInt(pr.kmToleranceAbs, 10) || 0);
      if (Math.abs(item.mileageKm - profile.mileageKm) > tol) return false;
    }
    if (pr.keyUseYear !== false && profile.firstRegistrationYear != null) {
      if (item.firstRegistrationYear == null) return false;
      const tol = Math.max(0, parseInt(pr.yearTolerance, 10) || 0);
      if (Math.abs(item.firstRegistrationYear - profile.firstRegistrationYear) > tol) return false;
    }
    if (pr.keyUsePower !== false) {
      const pKw = profile.powerKw != null ? profile.powerKw : profile.powerPs != null ? Math.round(profile.powerPs * PS_TO_KW) : null;
      const iKw = item.powerKw != null ? item.powerKw : item.powerPs != null ? Math.round(item.powerPs * PS_TO_KW) : null;
      if (pKw != null) {
        if (iKw == null) return false;
        const tol = Math.max(0, parseInt(pr.powerToleranceKw, 10) || 0);
        if (Math.abs(iKw - pKw) > tol) return false;
      }
    }
    return true;
  }
  function cohortItemsForSearchProfile(items, searchProfile, prCfg) {
    if (!searchProfile || !(searchProfile.makeId || searchProfile.make)) return [];
    const pr = prCfg || getPriceRating(runtimeState.featureFlags);
    return (items || []).map((it) => enrichCohortItemFromSearchContext(it, searchProfile)).filter((it) => itemMatchesCohortProfile(it, searchProfile, pr));
  }
  function syncCohortCacheFromSearchPage() {
    if (!isSearchResultsPage()) return;
    const items = cohortItemsFromSearchPage(null);
    const generationBefore = readCohortGeneration();
    if (items.length < 3) {
      priceRatingDebugLog("SRP-Cache-Sync übersprungen: zu wenige SRP-Treffer", { count: items.length });
      return;
    }
    const prCfg = getPriceRating(runtimeState.featureFlags);
    const urlProf = profileFromSearchPageUrl(location.href);
    const enriched = urlProf ? items.map((it) => enrichCohortItemFromSearchContext(it, urlProf)) : items;
    const cacheKeyForItem = (item) => {
      if (!item) return "";
      const ctx = urlProf ? enrichCohortItemFromSearchContext(item, urlProf) : item;
      return cohortCacheKey(ctx, prCfg);
    };
    const byKey = new Map();
    enriched.forEach((item) => {
      if (!item || !(item.makeId || item.make) || !(item.modelId || item.model)) return;
      const key = cacheKeyForItem(item);
      if (!key) return;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(item);
    });
    let written = 0;
    let anchorMerged = 0;
    if (urlProf && (urlProf.makeId || urlProf.make) && (urlProf.modelId || urlProf.model)) {
      const searchKey = cohortCacheKey(urlProf, prCfg);
      const searchCohort = cohortItemsForSearchProfile(enriched, urlProf, prCfg);
      if (searchCohort.length >= 3) {
        writeCohortCache(searchKey, searchCohort);
        written += 1;
        priceRatingDebugLog("Kohorte unter Such-URL-Key gecacht", {
          searchKey,
          count: searchCohort.length,
          cohortHuman: cohortHumanLabel(urlProf, prCfg)
        });
      }
    }
    readVipCohortAnchors().forEach(({ adId, anchor }) => {
      const anchorProf = profileFromVipCohortAnchor(anchor);
      if (!anchorProf) return;
      const anchorKey = anchor.cacheKey || cohortCacheKey(anchorProf, prCfg);
      if (!anchorKey) return;
      const forAnchor = enriched.filter(
        (it) => it && itemMatchesCohortProfile(it, anchorProf, prCfg)
      );
      if (forAnchor.length < 3) return;
      const mergedCount = mergeCohortCache(anchorKey, forAnchor);
      if (mergedCount >= 3) {
        anchorMerged += 1;
        priceRatingDebugLog("SRP-Kohorte in VIP-Anker-Key gemerged", {
          adId,
          anchorKey,
          count: mergedCount
        });
      }
    });
    if (!byKey.size && !written && !anchorMerged) {
      priceRatingDebugLog("SRP-Cache-Sync übersprungen: keine modellgenauen Cache-Keys aus Treffern ableitbar");
      return;
    }
    byKey.forEach((cohortItems, key) => {
      if (cohortItems.length < 3) return;
      writeCohortCache(key, cohortItems);
      written += 1;
    });
    if (!written && !anchorMerged) {
      priceRatingDebugLog("SRP-Cache-Sync übersprungen: modellgenaue Kohorten zu klein", { groups: byKey.size });
      return;
    }
    if (readCohortGeneration() !== generationBefore) {
      document.querySelectorAll("[data-mobilede-price-rated]").forEach((el) => {
        if (el.dataset.mobiledePriceRated !== "pending") delete el.dataset.mobiledePriceRated;
      });
      scanSrpPriceBadges();
    }
    const top = [...byKey.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 6).map(([key, list]) => ({ cacheKey: key, count: list.length }));
    priceRatingDebugLog("Kohorten aus SRP gecacht", {
      totalItems: items.length,
      groups: byKey.size,
      writtenGroups: written,
      anchorMerged,
      searchUrlKey: urlProf ? cohortCacheKey(urlProf, prCfg) : null,
      topGroups: top
    });
    debugLog("ui", "SRP-Kohorten in Cache synchronisiert", { groups: byKey.size, writtenGroups: written, anchorMerged });
  }
  function findSrpListingsInState(state) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k, _l, _m, _n, _o, _p;
    if (!state || typeof state !== "object") return [];
    const tryList = (v) => {
      if (!v) return [];
      if (Array.isArray(v)) return v;
      if (Array.isArray(v.items)) return v.items;
      if (Array.isArray(v.ads)) return v.ads;
      if (Array.isArray(v.results)) return v.results;
      if (Array.isArray(v.searchResults)) return v.searchResults;
      if (Array.isArray(v.listings)) return v.listings;
      if (typeof v === "object") {
        const vals = Object.values(v);
        if (vals.length && vals.every((x) => x && (x.id || x.ad || x.data))) {
          return vals.map((x) => {
            var _a2;
            return x.ad || ((_a2 = x.data) == null ? void 0 : _a2.ad) || x;
          });
        }
      }
      return [];
    };
    const explicitPaths = [
      (_b = (_a = state == null ? void 0 : state.search) == null ? void 0 : _a.srp) == null ? void 0 : _b.ads,
      (_d = (_c = state == null ? void 0 : state.search) == null ? void 0 : _c.srp) == null ? void 0 : _d.items,
      (_f = (_e = state == null ? void 0 : state.search) == null ? void 0 : _e.srp) == null ? void 0 : _f.searchResults,
      (_h = (_g = state == null ? void 0 : state.search) == null ? void 0 : _g.srp) == null ? void 0 : _h.results,
      (_j = (_i = state == null ? void 0 : state.search) == null ? void 0 : _i.srp) == null ? void 0 : _j.resultList,
      (_l = (_k = state == null ? void 0 : state.search) == null ? void 0 : _k.srp) == null ? void 0 : _l.listings,
      (_m = state == null ? void 0 : state.search) == null ? void 0 : _m.results,
      (_n = state == null ? void 0 : state.search) == null ? void 0 : _n.resultList,
      (_o = state == null ? void 0 : state.search) == null ? void 0 : _o.listings
    ];
    for (const p of explicitPaths) {
      const list = tryList(p);
      if (list.length >= 3) return list;
    }
    const isAdLike = (entry) => {
      var _a2;
      if (!entry) return false;
      const ad = (entry == null ? void 0 : entry.ad) || ((_a2 = entry == null ? void 0 : entry.data) == null ? void 0 : _a2.ad) || entry;
      if (!ad || typeof ad !== "object") return false;
      return !!(ad.id || ad.adId || ad.mobileAdId) && !!(ad.price || ad.prices || ad.make || ad.model || ad.title || ad.vehicleDescription);
    };
    let best = [];
    const queue = [(_p = state == null ? void 0 : state.search) == null ? void 0 : _p.srp, state == null ? void 0 : state.search, state].filter(Boolean);
    const seen = typeof WeakSet !== "undefined" ? new WeakSet() : null;
    let visited = 0;
    const MAX_OBJECTS = 4e3;
    while (queue.length && visited < MAX_OBJECTS) {
      const cur = queue.shift();
      if (!cur || typeof cur !== "object") continue;
      if (seen) {
        if (seen.has(cur)) continue;
        seen.add(cur);
      }
      visited += 1;
      const candidate = tryList(cur);
      if (candidate.length >= 3) {
        const adLikeCount = candidate.reduce((acc, x) => acc + (isAdLike(x) ? 1 : 0), 0);
        if (adLikeCount >= Math.max(3, Math.floor(candidate.length * 0.5))) {
          if (adLikeCount > best.length) best = candidate;
        }
      }
      if (Array.isArray(cur)) {
        cur.forEach((v) => {
          if (v && typeof v === "object") queue.push(v);
        });
      } else {
        Object.values(cur).forEach((v) => {
          if (v && typeof v === "object") queue.push(v);
        });
      }
    }
    return best;
  }
  function attachEquipmentFingerprint(prof) {
    const cachedEquip = readVipEquipCache(prof.id);
    if (cachedEquip) {
      prof.equipment = cachedEquip;
      prof.equipmentFromVipCache = true;
    } else {
      prof.equipment = equipmentFingerprintFromProfile(prof);
    }
    return prof;
  }
  function normalizeComparableAd(raw) {
    var _a;
    const ad = (raw == null ? void 0 : raw.ad) || ((_a = raw == null ? void 0 : raw.data) == null ? void 0 : _a.ad) || raw;
    if (!ad || !ad.price) return null;
    const price = ad.price.grossAmount ?? parseEuroAmount(ad.price.gross);
    if (price == null || price <= 0) return null;
    const prof = buildVehicleProfileFromAd(ad, ad.id);
    if (!prof) return null;
    return attachEquipmentFingerprint(prof);
  }
  function countCohortVipDetailCount(items) {
    return (items || []).filter((c) => c && c.equipmentFromVipCache).length;
  }
  function countCohortComparablePrices(items) {
    return (items || []).filter((c) => c && typeof c.priceGross === "number" && c.priceGross > 0).length;
  }
  function cohortCacheWriteSet(rawCached, storeScan) {
    const byId = new Map();
    (rawCached || []).forEach((it) => {
      if (it && it.id) byId.set(String(it.id), it);
    });
    let added = 0;
    (storeScan || []).forEach((it) => {
      if (!it || !it.id) return;
      if (!byId.has(String(it.id))) added++;
      byId.set(String(it.id), it);
    });
    return { items: [...byId.values()], added };
  }
  function mergeCohortSourcesFromCacheAndStore(profile, prCfg) {
    const cacheKey = cohortCacheKey(profile, prCfg);
    const rawCached = readCohortCache(cacheKey) || [];
    const cached = rawCached.filter((it) => itemMatchesCohortProfile(it, profile, prCfg));
    const storeScan = findCohortItemsFromStoreByProfile(profile, prCfg);
    const byId = new Map();
    cached.forEach((it) => {
      if (it && it.id) byId.set(String(it.id), it);
    });
    storeScan.forEach((it) => {
      if (it && it.id) byId.set(String(it.id), it);
    });
    const items = enrichCohortItemsWithVipCache([...byId.values()]);
    const write = cohortCacheWriteSet(rawCached, storeScan);
    return {
      cacheKey,
      items,
      writeItems: write.items,
      cachedLen: cached.length,
      storeScanLen: storeScan.length,
      shouldWrite: items.length >= 3 && write.added > 0
    };
  }
  function ratingCohortMetaMatches(rating, cohortRes) {
    if (!rating || !rating.ok) return false;
    const items = cohortRes && cohortRes.items || [];
    if (countCohortComparablePrices(items) !== (rating.cohortCount || 0)) return false;
    if (countCohortVipDetailCount(items) !== (rating.cohortVipDetailCount || 0)) return false;
    return true;
  }
  function enrichCohortItemsWithVipCache(items) {
    if (!Array.isArray(items)) return [];
    return items.map((c) => {
      if (!c || !c.id) return c;
      const cachedEquip = readVipEquipCache(c.id);
      if (!cachedEquip) return c;
      return { ...c, equipment: cachedEquip, equipmentFromVipCache: true };
    });
  }
  const cohortComparablesMemo = new Map();
  const COHORT_COMPARABLES_MEMO_TTL_MS = 1500;
  function pruneCohortComparablesMemo(nowTs) {
    const now = nowTs || Date.now();
    cohortComparablesMemo.forEach((entry, key) => {
      if (!entry || typeof entry.ts !== "number" || now - entry.ts >= COHORT_COMPARABLES_MEMO_TTL_MS) {
        cohortComparablesMemo.delete(key);
      }
    });
  }
  function excludeOwnAdFromCohort(items, profile) {
    const ownId = profile && profile.id != null ? String(profile.id) : "";
    if (!ownId) return items || [];
    return (items || []).filter((it) => !it || String(it.id) !== ownId);
  }
  function cohortMemoSignature(profile) {
    const p = profile || {};
    return [p.id, p.mileageKm, p.firstRegistrationYear, p.powerKw, p.powerPs].map((v) => v == null ? "" : String(v)).join("|");
  }
  function getCohortComparables(profile, prCfg) {
    const uniqueModelCount = (list) => {
      const s = new Set();
      (list || []).forEach((item) => {
        const mk = (item && (item.makeId || item.make) || "").toLowerCase();
        const md = (item && (item.modelId || item.model) || "").toLowerCase();
        if (mk || md) s.add(mk + "|" + md);
      });
      return s.size;
    };
    const now = Date.now();
    pruneCohortComparablesMemo(now);
    const cacheKey = cohortCacheKey(profile, prCfg);
    const memoSig = cohortMemoSignature(profile);
    const memo = cohortComparablesMemo.get(cacheKey);
    if (memo && memo.sig === memoSig && now - memo.ts < COHORT_COMPARABLES_MEMO_TTL_MS) {
      priceRatingDebugLog("Kohorte aus Memo", {
        cacheKey,
        count: memo.value && memo.value.items ? memo.value.items.length : 0
      });
      return memo.value;
    }
    const merged = mergeCohortSourcesFromCacheAndStore(profile, prCfg);
    const mergedOthers = excludeOwnAdFromCohort(merged.items, profile);
    if (mergedOthers.length >= 3) {
      if (merged.shouldWrite) writeCohortCache(merged.cacheKey, merged.writeItems);
      const storeSource = merged.cachedLen && merged.storeScanLen ? "cache+store" : merged.storeScanLen ? "store-scan" : "local-cache";
      priceRatingDebugLog("Kohorte aus Cache/Store (vereinigt)", {
        cacheKey: merged.cacheKey,
        count: mergedOthers.length,
        comparablePrices: countCohortComparablePrices(mergedOthers),
        vipDetails: countCohortVipDetailCount(mergedOthers),
        cachedLen: merged.cachedLen,
        storeScanLen: merged.storeScanLen,
        uniqueModelsInSource: uniqueModelCount(merged.items),
        storeSource
      });
      const out2 = {
        items: mergedOthers,
        fromCache: true,
        cacheKey: merged.cacheKey,
        storeScan: merged.storeScanLen > 0
      };
      cohortComparablesMemo.set(cacheKey, { ts: Date.now(), sig: memoSig, value: out2 });
      return out2;
    }
    if (isSearchResultsPage()) {
      const urlProf = profileFromSearchPageUrl(location.href);
      const urlHasMakeModel = urlProf && (urlProf.makeId || urlProf.make) && (urlProf.modelId || urlProf.model);
      if (urlHasMakeModel && !sameMakeModelForCohort(urlProf, profile)) {
        priceRatingDebugLog("SRP ignoriert: URL-Profil passt nicht zum angeforderten Profil", {
          cacheKey,
          urlMake: urlProf.makeId || urlProf.make,
          urlModel: urlProf.modelId || urlProf.model,
          profMake: profile.makeId || profile.make,
          profModel: profile.modelId || profile.model
        });
      } else {
        const enrichCtx = urlHasMakeModel && sameMakeModelForCohort(urlProf, profile) ? urlProf : profile;
        const fromPage = enrichCohortItemsWithVipCache(
          cohortItemsFromSearchPage(profile.id)
        ).map((item) => enrichCohortItemFromSearchContext(item, enrichCtx)).filter((item) => itemMatchesCohortProfile(item, profile, prCfg));
        if (fromPage.length >= 3) {
          writeCohortCache(cacheKey, fromPage);
          priceRatingDebugLog("Kohorte von aktueller SRP", {
            cacheKey,
            count: fromPage.length,
            vipDetails: countCohortVipDetailCount(fromPage),
            uniqueModelsInSource: uniqueModelCount(fromPage),
            storeSource: "current-srp"
          });
          const out2 = { items: fromPage, fromCache: false, fromPage: true, cacheKey };
          cohortComparablesMemo.set(cacheKey, { ts: Date.now(), sig: memoSig, value: out2 });
          return out2;
        }
        priceRatingDebugLog("SRP ohne ausreichend Treffer", { cacheKey, count: fromPage.length });
      }
    }
    priceRatingDebugLog("Keine Kohorte — Vergleichssuche nötig", { cacheKey });
    const out = { items: [], needsManualSearch: true, cacheKey };
    cohortComparablesMemo.set(cacheKey, { ts: Date.now(), sig: memoSig, value: out });
    return out;
  }
  async function openCohortSearchTab(profile) {
    const resolved = await resolveMakeModelIdsForProfile(profile || buildVehicleProfile());
    const url = buildCohortSearchUrl(resolved, getPriceRating(runtimeState.featureFlags));
    window.open(url, "_blank", "noopener");
  }
  function median(nums) {
    const arr = nums.filter((n) => typeof n === "number" && !Number.isNaN(n)).sort((a, b) => a - b);
    if (!arr.length) return null;
    const mid = Math.floor(arr.length / 2);
    return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
  }
  function cohortPriceSpread(nums) {
    const arr = (nums || []).filter((n) => typeof n === "number" && n > 0).sort((a, b) => a - b);
    if (arr.length < 4) return null;
    const q = (p) => {
      const pos = (arr.length - 1) * p;
      const lo = Math.floor(pos);
      const hi = Math.ceil(pos);
      return arr[lo] + (arr[hi] - arr[lo]) * (pos - lo);
    };
    const mid = q(0.5);
    return mid > 0 ? (q(0.75) - q(0.25)) / mid : null;
  }
  function mobileMarketPriceFromRating(priceRating) {
    if (!priceRating) return null;
    const labels = priceRating.thresholdLabels;
    if (!Array.isArray(labels) || labels.length < 2) return null;
    const amounts = labels.map(parseEuroAmount).filter((n) => n != null);
    if (amounts.length < 2) return null;
    const mid = Math.floor((amounts.length - 1) / 2);
    return (amounts[mid] + amounts[mid + 1]) / 2;
  }
  function clampAdjust(base, delta, maxPct) {
    const cap = base * (maxPct || PRICE_RATING_DEFAULT.maxAdjustPct);
    if (delta > cap) return cap;
    if (delta < -cap) return -cap;
    return delta;
  }
  function deviationToLevel(devPct, thresholds) {
    const th = thresholds || PRICE_RATING_DEFAULT.thresholds;
    for (let i = 0; i < th.length; i++) {
      if (devPct <= th[i].maxPct) {
        return th[i].level;
      }
    }
    return 4;
  }
  const MIN_KNOWN_EQUIPMENT_COMPARABLES = 3;
  function equipmentAdjustCapPct(maxAdjustPct, baseSource) {
    const cap = typeof maxAdjustPct === "number" ? maxAdjustPct : PRICE_RATING_DEFAULT.maxAdjustPct;
    return baseSource === "mobile" ? cap / 2 : cap;
  }
  function equipmentBaseline(comparables, equipScores) {
    const known = (comparables || []).filter((c) => c && c.equipmentFromVipCache && c.equipment && typeof c.equipment.score === "number").map((c) => c.equipment.score);
    if (known.length >= MIN_KNOWN_EQUIPMENT_COMPARABLES) {
      return { medianEquip: median(known), basis: "known", knownCount: known.length };
    }
    const all = equipScores || [];
    return { medianEquip: all.length ? median(all) || 0 : 0, basis: "all", knownCount: known.length };
  }
  function computePriceRating(profile, comparables, options) {
    var _a, _b;
    const prCfg = getPriceRating(runtimeState.featureFlags);
    const ownEquip = (options == null ? void 0 : options.equipment) || (profile.equipmentFromVipCache && profile.equipment && !isVehicleDetailPage() ? profile.equipment : null) || equipmentFingerprintFromProfile(profile);
    const ownScore = ownEquip.score;
    const price = profile.priceGross;
    priceRatingDebugLog("Preisbewertung Start", {
      adId: profile && profile.id,
      price,
      ownScore,
      comparables: Array.isArray(comparables) ? comparables.length : 0,
      minComparables: prCfg.minComparables,
      aufschlagModus: prCfg.aufschlagModus,
      punktZuProzent: prCfg.punktZuProzent,
      punktZuEuro: prCfg.punktZuEuro,
      maxAdjustPct: prCfg.maxAdjustPct,
      useModelRange: prCfg.useModelRange !== false,
      keyUseMileage: prCfg.keyUseMileage !== false,
      keyUseYear: prCfg.keyUseYear !== false,
      keyUsePower: prCfg.keyUsePower !== false,
      keyKmBucket: prCfg.keyKmBucket,
      keyYearBucket: prCfg.keyYearBucket,
      keyPowerBucket: prCfg.keyPowerBucket,
      kmToleranceAbs: prCfg.kmToleranceAbs,
      yearTolerance: prCfg.yearTolerance,
      powerToleranceKw: prCfg.powerToleranceKw
    });
    if (price == null || price <= 0) {
      priceRatingDebugLog("Preisbewertung Abbruch: kein Preis", { adId: profile && profile.id, price });
      return { ok: false, reason: "no_price" };
    }
    let basePrice = null;
    let cohortCount = 0;
    let usedMobileFallback = false;
    let baseSource = "cohort";
    const equipScores = (comparables || []).map((c) => c.equipment && c.equipment.score || 0);
    const prices = (comparables || []).map((c) => c.priceGross).filter((n) => n > 0);
    if (prices.length >= prCfg.minComparables) {
      basePrice = median(prices);
      cohortCount = prices.length;
      priceRatingDebugLog("Baseline aus Kohorte", { cohortCount, basePrice: Math.round(basePrice || 0) });
    } else if (prCfg.mobileFallback && profile.priceRating) {
      basePrice = mobileMarketPriceFromRating(profile.priceRating);
      usedMobileFallback = true;
      baseSource = "mobile";
      cohortCount = prices.length;
      priceRatingDebugLog("Baseline aus mobile-Fallback", {
        cohortCount,
        mobileLabel: ((_a = profile.priceRating) == null ? void 0 : _a.ratingLabel) || null,
        basePrice: Math.round(basePrice || 0)
      });
    } else if (prices.length >= 5) {
      basePrice = median(prices);
      cohortCount = prices.length;
      usedMobileFallback = true;
      priceRatingDebugLog("Baseline aus kleiner Kohorte (Fallback-Flag)", { cohortCount, basePrice: Math.round(basePrice || 0) });
    }
    if (basePrice == null || basePrice <= 0) {
      priceRatingDebugLog("Preisbewertung Abbruch: keine Baseline", {
        adId: profile && profile.id,
        cohortCount: prices.length,
        mobileFallback: prCfg.mobileFallback
      });
      return { ok: false, reason: "no_baseline", cohortCount: prices.length };
    }
    const equipBaseline = equipmentBaseline(comparables, equipScores);
    const medianEquip = equipBaseline.medianEquip;
    const equipDelta = ownScore - (medianEquip || 0);
    const euroProPunkt = prCfg.aufschlagModus === "euro" ? prCfg.punktZuEuro : basePrice * prCfg.punktZuProzent;
    const rawAdjust = equipDelta * euroProPunkt;
    const adjustCapPct = equipmentAdjustCapPct(prCfg.maxAdjustPct, baseSource);
    const adjust = clampAdjust(basePrice, rawAdjust, adjustCapPct);
    const adjustedExpected = basePrice + adjust;
    const devPct = (price - adjustedExpected) / adjustedExpected;
    const level = deviationToLevel(devPct, prCfg.thresholds);
    const label = PRICE_RATING_LEVELS[level] && PRICE_RATING_LEVELS[level].label || "Fairer Preis";
    priceRatingDebugLog("Preisbewertung Rechenweg", {
      basePrice: Math.round(basePrice),
      ownScore,
      medianEquip,
      equipBasis: equipBaseline.basis,
      equipKnownCount: equipBaseline.knownCount,
      equipDelta,
      euroProPunkt: Math.round(euroProPunkt),
      rawAdjust: Math.round(rawAdjust),
      baseSource,
      adjustCapPct,
      adjustEuro: Math.round(adjust),
      adjustedExpected: Math.round(adjustedExpected),
      devPct: Math.round(devPct * 1e4) / 100,
      level,
      label
    });
    const priceSpread = baseSource === "cohort" ? cohortPriceSpread(prices) : null;
    const narrowCohort = priceSpread != null && priceSpread < PRICE_COHORT_NARROW_SPREAD;
    if (narrowCohort) priceRatingDebugLog("Kohorte zu einheitlich", { priceSpread, cohortCount });
    const minP = prices.length ? Math.min(...prices) : basePrice * 0.85;
    const maxP = prices.length ? Math.max(...prices) : basePrice * 1.15;
    const span = maxP - minP || 1;
    const offset = Math.max(0, Math.min(100, Math.round((price - minP) / span * 100)));
    const topBreakdown = [...ownEquip.breakdown].sort((a, b) => b.weight - a.weight).slice(0, 5);
    return {
      ok: true,
      label,
      level,
      offset,
      price,
      basePrice: Math.round(basePrice),
      adjustedExpected: Math.round(adjustedExpected),
      devPct,
      devEuro: Math.round(price - adjustedExpected),
      ownScore,
      medianEquip,
      equipBasis: equipBaseline.basis,
      equipKnownCount: equipBaseline.knownCount,
      equipDelta,
      adjustEuro: Math.round(adjust),
      adjustCapPct,
      euroProPunkt: Math.round(euroProPunkt),
      aufschlagModus: prCfg.aufschlagModus,
      baseSource,
      cohortCount,
      usedMobileFallback,
      insufficientCohort: cohortCount < prCfg.minComparables,
      priceSpread,
      narrowCohort,
      breakdown: topBreakdown,
      mobileLabel: ((_b = profile.priceRating) == null ? void 0 : _b.ratingLabel) || null,
      cohortVipDetailCount: 0
    };
  }
  function enrichRatingWithCohortMeta(rating, cohortRes) {
    if (!rating) return rating;
    const items = cohortRes && cohortRes.items || [];
    const prCfg = getPriceRating(runtimeState.featureFlags);
    rating.cohortCount = countCohortComparablePrices(items);
    rating.cohortVipDetailCount = countCohortVipDetailCount(items);
    rating.insufficientCohort = rating.cohortCount < prCfg.minComparables;
    if (cohortRes && cohortRes.cacheKey) rating.cohortCacheKey = cohortRes.cacheKey;
    return rating;
  }
  function formatOneDecimal(n) {
    return n.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }
  function formatCohortCountText(rating, opts) {
    const forModal = opts && opts.forModal;
    let txt = forModal ? rating.cohortCount + " Vergleichsfahrzeuge" : "Vergleich: " + rating.cohortCount + " Fahrzeuge";
    if (rating.cohortVipDetailCount > 0) {
      txt += " (davon " + rating.cohortVipDetailCount + " mit VIP-Details)";
    }
    if (forModal && rating.usedMobileFallback && rating.cohortCount > 0) {
      txt += " (mobile.de-Marktpreis als Basis)";
    }
    if (rating.narrowCohort) {
      const pct = Math.round((rating.priceSpread || 0) * 1e3) / 10;
      txt += forModal ? " — die Preise liegen sehr eng beieinander (Streuung " + pct.toLocaleString("de-DE") + " %), meist weil sie aus einer nach Preis sortierten oder gefilterten Suche stammen. Einstufung unsicher; für eine verlässliche Einordnung die Vergleichssuche ohne Preisfilter und Preissortierung öffnen" : " · Vergleichsgruppe sehr einheitlich, Einstufung unsicher";
    }
    if (rating.insufficientCohort && rating.cohortCount > 0) {
      txt += forModal ? " — wenige Treffer, Ergebnis mit Vorsicht" : rating.baseSource === "mobile" ? " (weniger als Minimum — mobile.de-Marktpreis als Basis)" : " (weniger als Minimum — Einstufung unsicher)";
    } else if (!forModal && rating.usedMobileFallback && rating.cohortCount === 0) {
      txt += " (nur mobile.de-Marktpreis, keine Kohorte im Cache)";
    }
    return txt;
  }
  function ratingCacheSignature() {
    const text = JSON.stringify([
      getPriceRating(runtimeState.featureFlags),
      runtimeState.suchKonfigurationen,
      runtimeState.mergeGruppenConfig
    ]);
    let hash = 5381;
    for (let i = 0; i < text.length; i++) hash = (hash * 33 ^ text.charCodeAt(i)) >>> 0;
    return hash.toString(36) + "|" + readCohortGeneration();
  }
  function readRatingCache(adId) {
    try {
      const raw = sessionStorage.getItem(PRICE_RATING_CACHE_PREFIX + adId);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || Date.now() - parsed.ts > PRICE_COHORT_CACHE_TTL_MS) return null;
      if (parsed.sig !== ratingCacheSignature()) return null;
      return parsed.rating;
    } catch (e) {
      return null;
    }
  }
  function readRatingUiCache(adId) {
    if (!adId) return null;
    try {
      const raw = localStorage.getItem(PRICE_RATING_UI_CACHE_PREFIX + adId);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || Date.now() - (parsed.ts || 0) > PRICE_RATING_UI_CACHE_TTL_MS) return null;
      if (parsed.sig !== ratingCacheSignature()) return null;
      return parsed.rating || null;
    } catch (e) {
      return null;
    }
  }
  function writeRatingCache(adId, rating) {
    try {
      const sig = ratingCacheSignature();
      sessionStorage.setItem(PRICE_RATING_CACHE_PREFIX + adId, JSON.stringify({
        ts: Date.now(),
        sig,
        rating
      }));
      localStorage.setItem(PRICE_RATING_UI_CACHE_PREFIX + adId, JSON.stringify({
        ts: Date.now(),
        sig,
        rating
      }));
    } catch (e) {
    }
  }
  let priceRatingFetchToken = 0;
  let staleRatingRetryTimer = null;
  function cancelStaleRatingRetry() {
    if (staleRatingRetryTimer === null) return;
    clearTimeout(staleRatingRetryTimer);
    staleRatingRetryTimer = null;
  }
  const MAX_STALE_RATING_RETRIES = 3;
  let staleRatingRetryCount = 0;
  function resetStaleRatingRetries() {
    staleRatingRetryCount = 0;
  }
  function priceRatingFetchTokenIncrement() {
    priceRatingFetchToken++;
    cancelStaleRatingRetry();
    vehicleProfileMemo = { key: "", ts: 0, profile: null };
  }
  function scheduleStaleRatingRetry(profile) {
    const adId = profile && profile.id ? String(profile.id) : "";
    if (!adId) {
      renderVipPriceRatingWidget(null, false);
      return;
    }
    if (staleRatingRetryCount >= MAX_STALE_RATING_RETRIES) {
      priceRatingDebugLog("Kein weiterer Wiederholungslauf: Obergrenze erreicht", {
        adId,
        versuche: staleRatingRetryCount
      });
      return;
    }
    staleRatingRetryCount += 1;
    cancelStaleRatingRetry();
    const startToken = priceRatingFetchToken;
    staleRatingRetryTimer = setTimeout(() => {
      staleRatingRetryTimer = null;
      if (priceRatingFetchToken !== startToken) return;
      if (!isVehicleDetailPage()) return;
      const current = buildVehicleProfile();
      if (!current || String(current.id) !== adId) return;
      preisBewertungAktualisieren({ force: true });
    }, 80);
  }
  let vipRatingUpdateInFlight = false;
  let vipRatingLastRunSig = "";
  let vipRatingLastRunTs = 0;
  let vipRatingUiBootstrapped = false;
  function resetVipRatingUiOnNavigation() {
    vipRatingUiBootstrapped = false;
    resetStaleRatingRetries();
    invalidateVipRatingCacheForReload();
  }
  function disconnectSrpPriceRatingObserver() {
    if (srpPriceRatingIo) {
      srpPriceRatingIo.disconnect();
      srpPriceRatingIo = null;
    }
  }
  const inflightRatingByAdId = new Map();
  let srpPriceRatingIo = null;
  function injectPriceRatingStyles() {
    if (document.getElementById("mobilede-price-rating-style")) return;
    const st = document.createElement("style");
    st.id = "mobilede-price-rating-style";
    st.textContent = `
.mobilede-price-rating,.mobilede-srp-price-badge,.mobilede-srp-debug-card{
  position:relative;z-index:2147483000;
}
.mobilede-price-rating{
  display:flex;flex-direction:column;gap:6px;margin-top:10px;padding-top:10px;
  border-top:1px solid rgba(255,255,255,.08);font-size:13px;line-height:1.35;
}
.mobilede-price-rating--sidebar{
  margin-top:8px;padding-top:8px;width:100%;box-sizing:border-box;
}
.mobilede-price-rating--sidebar .mobilede-price-rating__bar{width:18px;}
.mobilede-price-rating__row{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;}
.mobilede-price-rating__bars{display:flex;gap:3px;align-items:center;}
.mobilede-price-rating__bar{
  width:22px;height:6px;border-radius:2px;background:rgba(255,255,255,.15);
}
.mobilede-price-rating__bar--on{background:#3ddc84;}
.mobilede-price-rating__bar--on.level-0{background:#2ecc71;}
.mobilede-price-rating__bar--on.level-1{background:#52d869;}
.mobilede-price-rating__bar--on.level-2{background:#f0c040;}
.mobilede-price-rating__bar--on.level-3{background:#e8a040;}
.mobilede-price-rating__bar--on.level-4{background:#e07070;}
.mobilede-price-rating__label{font-weight:600;color:var(--mdr-text,#f2f3f5);}
.mobilede-price-rating__sub{font-size:11px;opacity:.75;color:var(--mdr-muted,#aeb0ba);}
.mobilede-price-rating__tag{
  font-size:10px;padding:1px 6px;border-radius:4px;
  background:rgba(255,255,255,.08);color:var(--mdr-muted,#aeb0ba);
}
.mobilede-price-rating__info{
  cursor:pointer;display:inline-flex;align-items:center;justify-content:center;
  width:18px;height:18px;border-radius:50%;
  border:1px solid rgba(174,176,186,.65);background:transparent;color:var(--mdr-muted,#aeb0ba);
  font-size:12px;font-weight:700;line-height:1;padding:0;
  font-family:"Segoe UI",Tahoma,Arial,sans-serif;
}
.mobilede-price-rating__info:hover{
  border-color:rgba(255,255,255,.9);background:rgba(255,255,255,.08);color:#fff;
}
.mobilede-price-rating--loading .mobilede-price-rating__bars{opacity:.4;}
.mobilede-price-rating-modal{
  position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;
  background:rgba(0,0,0,.55);padding:16px;box-sizing:border-box;
}
.mobilede-price-rating-modal__box{
  max-width:420px;width:100%;max-height:85vh;overflow:auto;
  background:#25262c;color:#f2f3f5;border-radius:10px;padding:16px 18px;
  box-shadow:0 12px 40px rgba(0,0,0,.45);font-size:13px;line-height:1.45;
}
.mobilede-price-rating-modal__box h4{margin:0 0 8px;font-size:15px;}
.mobilede-price-rating-modal__box p{margin:0 0 10px;opacity:.9;}
.mobilede-price-rating-modal__box ul{margin:0 0 12px;padding-left:18px;}
.mobilede-price-rating-modal__open-search{
  display:block;margin:0 0 12px;padding:8px 14px;border-radius:6px;border:1px solid #1976d2;
  cursor:pointer;background:#1976d2;color:#fff;font:inherit;font-size:13px;
}
.mobilede-price-rating-modal__open-search:hover{filter:brightness(1.08);}
.mobilede-price-rating-modal__close{
  margin-top:8px;padding:8px 14px;border-radius:6px;border:0;cursor:pointer;
  background:#3a3d46;color:#f0f1f3;font:inherit;
}
.mobilede-srp-price-badge{
  display:inline-flex;align-items:center;gap:4px;margin-left:6px;vertical-align:middle;
  font-size:11px;line-height:1;white-space:nowrap;
}
.mobilede-srp-price-badge__bars{display:flex;gap:2px;}
.mobilede-srp-price-badge__bar{width:10px;height:4px;border-radius:1px;background:rgba(255,255,255,.2);}
.mobilede-srp-price-badge__bar--on{background:#3ddc84;}
.mobilede-srp-price-badge__bar--on.level-0{background:#2ecc71;}
.mobilede-srp-price-badge__bar--on.level-1{background:#52d869;}
.mobilede-srp-price-badge__bar--on.level-2{background:#f0c040;}
.mobilede-srp-price-badge__bar--on.level-3{background:#e8a040;}
.mobilede-srp-price-badge__bar--on.level-4{background:#e07070;}
.mobilede-srp-price-badge__text{opacity:.9;font-weight:500;}
.mobilede-srp-price-badge--level-0 .mobilede-srp-price-badge__text{color:#2ecc71;}
.mobilede-srp-price-badge--level-1 .mobilede-srp-price-badge__text{color:#52d869;}
.mobilede-srp-price-badge--level-2 .mobilede-srp-price-badge__text{color:#f0c040;}
.mobilede-srp-price-badge--level-3 .mobilede-srp-price-badge__text{color:#e8a040;}
.mobilede-srp-price-badge--level-4 .mobilede-srp-price-badge__text{color:#e07070;}
.mobilede-srp-price-badge--unsure .mobilede-srp-price-badge__text{opacity:.6;font-style:italic;}
/* Im Preisbereich der Karte (CSS-Grid: Preis | mobile.de-Bewertung):
   eigene dritte Spalte in der Preiszeile, direkt neben dem mobile.de-Balken. */
.mobilede-srp-price-badge--in-price{grid-column:3;grid-row:1;align-self:center;margin-left:0;}
.mobilede-srp-debug-card{
  /* Ein natives "TOP"-Ribbon ragt per Rotation ca. 14-20px über den eigenen
     Kartenrand nach oben heraus und blutet dadurch in das direkt davor
     liegende Element, unabhängig davon, ob es wirklich verschachtelt ist.
     margin-bottom haelt dagegen ausreichend Abstand zur folgenden Karte. */
  margin:10px 0 36px;padding:10px 12px;border:1px solid rgba(255,255,255,.10);border-radius:10px;
  background:linear-gradient(180deg,rgba(64,68,79,.55),rgba(52,56,66,.45));
  box-shadow:inset 0 1px 0 rgba(255,255,255,.04);color:#f0f1f3;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;
  width:100%;box-sizing:border-box;
}
.mobilede-srp-debug-card__title{font-size:13px;font-weight:600;line-height:1.25;margin-bottom:8px;opacity:.95;}
.mobilede-srp-debug-card__actions{display:flex;flex-wrap:wrap;gap:6px;}
.mobilede-srp-debug-card__btn{
  appearance:none;cursor:pointer;padding:6px 10px;border-radius:8px;border:1px solid rgba(255,255,255,.14);
  background:rgba(255,255,255,.045);color:#f0f1f3;font-size:12px;line-height:1.2;
}
.mobilede-srp-debug-card__btn:hover{background:rgba(255,255,255,.10);}
.mobilede-srp-debug-card__btn:disabled{
  opacity:.45;cursor:not-allowed;background:rgba(255,255,255,.02);
  border-color:rgba(255,255,255,.08);color:rgba(240,241,243,.6);
}
.mobilede-srp-debug-card__log{
  margin-top:8px;max-height:220px;overflow:auto;border-radius:8px;border:1px solid rgba(255,255,255,.09);
  background:rgba(0,0,0,.22);padding:7px 8px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  font-size:11px;line-height:1.4;color:#dfe2e8;white-space:pre-wrap;word-break:break-word;
}
.mobilede-srp-debug-card__log-line{margin-bottom:5px;}
.mobilede-srp-debug-card__log-line:last-child{margin-bottom:0;}
.mobilede-srp-debug-card__log-line--warn{color:#ffd59e;}
.mobilede-srp-debug-card__log-line--error{color:#ffb6b6;}
.mobilede-srp-debug-card--detail{
  margin-top:8px;margin-bottom:14px;
  border-color:rgba(255,255,255,.08);
  background:linear-gradient(180deg,rgba(58,62,73,.35),rgba(46,50,60,.28));
  box-shadow:none;
}
.mobilede-srp-debug-card--detail .mobilede-srp-debug-card__title{
  font-size:12.5px;margin-bottom:7px;opacity:.9;
}
.mobilede-srp-debug-card--detail .mobilede-srp-debug-card__log{
  max-height:160px;background:rgba(0,0,0,.16);border-color:rgba(255,255,255,.07);
}
`;
    document.head.appendChild(st);
  }
  function renderRatingBars(level, small) {
    const wrap = document.createElement("div");
    wrap.className = small ? "mobilede-srp-price-badge__bars" : "mobilede-price-rating__bars";
    const filled = level >= 0 ? 5 - level : 0;
    for (let i = 0; i < 5; i++) {
      const bar = document.createElement("span");
      bar.className = (small ? "mobilede-srp-price-badge__bar" : "mobilede-price-rating__bar") + (i < filled ? " mobilede-" + (small ? "srp-price-badge" : "price-rating") + "__bar--on" : "") + (i < filled ? " level-" + level : "");
      wrap.appendChild(bar);
    }
    return wrap;
  }
  function formatPunktProzent(frac) {
    return (Math.round((frac || 0) * 1e3) / 10).toLocaleString("de-DE") + " %";
  }
  function openPriceRatingModal(rating, profile) {
    document.querySelectorAll(".mobilede-price-rating-modal").forEach((el) => el.remove());
    const overlay = document.createElement("div");
    overlay.className = "mobilede-price-rating-modal";
    const box = document.createElement("div");
    box.className = "mobilede-price-rating-modal__box";
    const h = document.createElement("h4");
    h.textContent = "Preisbewertung (ausstattungsbereinigt)";
    box.appendChild(h);
    if (rating.needsCohortSearch) {
      const pBlock = document.createElement("p");
      pBlock.textContent = "Für den Median-Basispreis die Vergleichssuche öffnen und auf der Suchergebnisseite bleiben (Liste muss laden). Geöffnete Inserate helfen zusätzlich für präzisere Ausstattungs-Scores (inkl. Beschreibungstext), erhöhen aber nicht die Kohortenanzahl. Die Trefferliste wird lokal zwischengespeichert (auch im neuen Tab) — keine Hintergrund-Anfragen.";
      box.appendChild(pBlock);
      if (profile) {
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "mobilede-price-rating-modal__open-search";
        openBtn.textContent = "Vergleichssuche öffnen";
        openBtn.addEventListener("click", () => openCohortSearchTab(profile));
        box.appendChild(openBtn);
      }
    }
    const p1 = document.createElement("p");
    p1.textContent = rating.label + " — Angebot " + rating.price.toLocaleString("de-DE") + " € vs. erwartet ~" + rating.adjustedExpected.toLocaleString("de-DE") + " € (" + (rating.devEuro >= 0 ? "+" : "") + rating.devEuro.toLocaleString("de-DE") + " €, " + formatOneDecimal(rating.devPct * 100) + " %).";
    box.appendChild(p1);
    const p2 = document.createElement("p");
    p2.textContent = formatCohortCountText(rating, { forModal: true }) + ". Basispreis Median: " + rating.basePrice.toLocaleString("de-DE") + " €. Ausstattung: dein Score " + formatOneDecimal(rating.ownScore) + " vs. Median " + formatOneDecimal(rating.medianEquip || 0) + (rating.equipBasis === "known" ? " (aus " + rating.equipKnownCount + " Fahrzeugen mit Detaildaten)" : " (unbekannte Ausstattung = 0)") + " (Δ " + formatOneDecimal(rating.equipDelta) + (typeof rating.euroProPunkt === "number" ? " × " + rating.euroProPunkt.toLocaleString("de-DE") + " €/Punkt" + (rating.aufschlagModus === "euro" ? "" : " (" + formatPunktProzent(getPriceRating(runtimeState.featureFlags).punktZuProzent) + " vom Basispreis)") : "") + " → " + (rating.adjustEuro >= 0 ? "+" : "") + rating.adjustEuro.toLocaleString("de-DE") + " €" + (typeof rating.adjustCapPct === "number" ? ", max. " + Math.round(rating.adjustCapPct * 100) + " %" + (rating.baseSource === "mobile" ? " — halbe Kappung auf mobile.de-Marktpreis" : "") : "") + ").";
    box.appendChild(p2);
    if (rating.mobileLabel) {
      const pm = document.createElement("p");
      pm.textContent = "mobile.de: " + rating.mobileLabel + ".";
      box.appendChild(pm);
    }
    if (rating.breakdown && rating.breakdown.length) {
      const ul = document.createElement("ul");
      rating.breakdown.forEach((b) => {
        const li = document.createElement("li");
        li.textContent = b.label + " (" + b.weight.toLocaleString("de-DE") + " Pkt., " + b.source + ")";
        ul.appendChild(li);
      });
      box.appendChild(ul);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.className = "mobilede-price-rating-modal__close";
    close.textContent = "Schließen";
    close.addEventListener("click", () => overlay.remove());
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) overlay.remove();
    });
    box.appendChild(close);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  }
  function renderVipPriceRatingWidget(rating, loading) {
    const anchor = getVipPriceRatingAnchor();
    if (!anchor) return;
    injectPriceRatingStyles();
    const mainPriceBox = document.querySelector('[data-testid="vip-price-box"]');
    if (mainPriceBox && mainPriceBox !== anchor && !anchor.contains(mainPriceBox)) {
      mainPriceBox.querySelectorAll(".mobilede-price-rating").forEach((el) => el.remove());
    }
    const inSidebar = anchor.classList.contains("wNWsk") || !!anchor.closest("aside.iKWwq");
    let wrap = anchor.querySelector(".mobilede-price-rating");
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.className = "mobilede-price-rating" + (inSidebar ? " mobilede-price-rating--sidebar" : "");
      anchor.appendChild(wrap);
    } else if (inSidebar) {
      wrap.classList.add("mobilede-price-rating--sidebar");
    }
    wrap.classList.toggle("mobilede-price-rating--loading", !!loading);
    wrap.innerHTML = "";
    const row = document.createElement("div");
    row.className = "mobilede-price-rating__row";
    if (loading) {
      const lab = document.createElement("span");
      lab.className = "mobilede-price-rating__label";
      lab.textContent = "Vergleich wird geladen…";
      row.appendChild(lab);
      wrap.appendChild(row);
      return;
    }
    if (!rating || !rating.ok) {
      const lab = document.createElement("span");
      lab.className = "mobilede-price-rating__sub";
      if (rating && rating.needsCohortSearch) {
        lab.textContent = "Vergleichssuche manuell öffnen (ⓘ)";
      } else {
        lab.textContent = rating && rating.reason === "no_baseline" ? "Preisbewertung: zu wenig Vergleichsdaten" : "Preisbewertung nicht verfügbar";
      }
      row.appendChild(lab);
      if (rating && rating.needsCohortSearch) {
        const info2 = document.createElement("button");
        info2.type = "button";
        info2.className = "mobilede-price-rating__info";
        info2.setAttribute("aria-label", "Vergleichssuche manuell öffnen");
        info2.textContent = "?";
        const prof = buildVehicleProfile();
        info2.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (prof) openCohortSearchTab(prof);
        });
        row.appendChild(info2);
      }
      wrap.appendChild(row);
      return;
    }
    row.appendChild(renderRatingBars(rating.level, false));
    const label = document.createElement("span");
    label.className = "mobilede-price-rating__label";
    label.textContent = rating.label;
    row.appendChild(label);
    const tag = document.createElement("span");
    tag.className = "mobilede-price-rating__tag";
    tag.textContent = "ausstattungsbereinigt";
    row.appendChild(tag);
    const info = document.createElement("button");
    info.type = "button";
    info.className = "mobilede-price-rating__info";
    info.setAttribute("aria-label", "Details zur Preisbewertung");
    info.textContent = "?";
    info.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openPriceRatingModal(rating, buildVehicleProfile());
    });
    row.appendChild(info);
    wrap.appendChild(row);
    const sub = document.createElement("div");
    sub.className = "mobilede-price-rating__sub";
    let subTxt = formatCohortCountText(rating);
    subTxt += " · Erwartet ~" + rating.adjustedExpected.toLocaleString("de-DE") + " €";
    sub.textContent = subTxt;
    wrap.appendChild(sub);
  }
  function computeAndCacheRatingForProfile(profile) {
    const t0 = pricePerfMarkStart();
    const prCfg = getPriceRating(runtimeState.featureFlags);
    persistVipCohortAnchor(profile, prCfg);
    const cohortRes = getCohortComparables(profile, prCfg);
    const rating = enrichRatingWithCohortMeta(
      computePriceRating(profile, cohortRes.items),
      cohortRes
    );
    if (cohortRes.needsManualSearch) rating.needsCohortSearch = true;
    if (profile.id && rating.ok) writeRatingCache(profile.id, rating);
    priceRatingDebugLog("Bewertung berechnet", {
      adId: profile.id,
      ok: rating.ok,
      cohortCount: rating.cohortCount,
      vipDetails: rating.cohortVipDetailCount,
      cacheKey: cohortRes.cacheKey,
      ownScore: rating.ownScore,
      medianEquip: rating.medianEquip,
      adjustEuro: rating.adjustEuro
    });
    pricePerfMarkEnd("priceRatingCompute", t0, 50);
    return rating;
  }
  function computeAndCacheRatingForProfileAsync(profile) {
    const adId = profile && profile.id ? String(profile.id) : "";
    if (!adId) {
      return new Promise((resolve, reject) => {
        requestIdle(() => {
          try {
            resolve(computeAndCacheRatingForProfile(profile));
          } catch (err) {
            reject(err);
          }
        }, 500);
      });
    }
    if (inflightRatingByAdId.has(adId)) return inflightRatingByAdId.get(adId);
    const p = new Promise((resolve, reject) => {
      requestIdle(() => {
        try {
          resolve(computeAndCacheRatingForProfile(profile));
        } catch (err) {
          reject(err);
        }
      }, 500);
    }).finally(() => inflightRatingByAdId.delete(adId));
    inflightRatingByAdId.set(adId, p);
    return p;
  }
  function equipmentSignature(equipment) {
    if (!equipment || typeof equipment.score !== "number") return "";
    return equipment.score + "|" + (equipment.breakdown || []).map((b) => JSON.stringify(b)).sort().join(",");
  }
  function syncVipEquipmentCache(profile) {
    if (!profile || !profile.id || !isVehicleDetailPage()) return;
    persistVipCohortAnchor(profile, getPriceRating(runtimeState.featureFlags));
    const equipment = equipmentFingerprintFromProfile(profile);
    if (equipment && typeof equipment.score === "number") {
      const changed = equipmentSignature(readVipEquipCache(profile.id)) !== equipmentSignature(equipment);
      writeVipEquipCache(profile.id, equipment);
      priceRatingDebugLog("VIP-Ausstattung gecacht", {
        adId: profile.id,
        score: equipment.score,
        features: equipment.breakdown.length,
        fromDescription: equipment.breakdown.some((b) => b.source === "description" || b.source === "match")
      });
      if (changed) notifyCohortCacheUpdated();
    }
  }
  function invalidateVipRatingCacheForReload() {
    const id = getAdIdFromUrl();
    if (!id) return;
    cohortComparablesMemo.clear();
    try {
      sessionStorage.removeItem(PRICE_RATING_CACHE_PREFIX + id);
      localStorage.removeItem(PRICE_RATING_UI_CACHE_PREFIX + id);
    } catch (e) {
    }
  }
  function getVipRatingRunSignature(profile) {
    const pr = getPriceRating(runtimeState.featureFlags);
    const th = (pr.thresholds || []).map((t) => String(t.maxPct)).join(",");
    return [
      location.pathname,
      profile && profile.id ? String(profile.id) : "",
      profile && profile.makeId ? String(profile.makeId) : "",
      profile && profile.modelId ? String(profile.modelId) : "",
      profile && profile.modelGroupId ? String(profile.modelGroupId) : "",
      pr.enabled !== false ? 1 : 0,
      pr.enabledVip ? 1 : 0,
      pr.mobileFallback ? 1 : 0,
      pr.useModelRange ? 1 : 0,
      pr.onlyFavoriteWeights ? 1 : 0,
      pr.minComparables,
      pr.aufschlagModus,
      pr.punktZuProzent,
      pr.punktZuEuro,
      pr.maxAdjustPct,
      pr.kmToleranceAbs,
      pr.yearTolerance,
      pr.powerToleranceKw,
      th
    ].join("|");
  }
  async function preisBewertungAktualisieren(opts) {
    const options = opts || {};
    const perfStart = pricePerfMarkStart();
    const prCfg = getPriceRating(runtimeState.featureFlags);
    if (!isVehicleDetailPage() || !isPriceRatingEnabled(prCfg) || !prCfg.enabledVip) {
      priceRatingDebugLog("Preisbewertung übersprungen", {
        isVehicleDetailPage: isVehicleDetailPage(),
        enabled: isPriceRatingEnabled(prCfg),
        enabledVip: prCfg.enabledVip
      });
      document.querySelectorAll(".mobilede-price-rating").forEach((el) => el.remove());
      vipRatingUiBootstrapped = false;
      return;
    }
    if (!options.force && vipRatingUpdateInFlight) {
      priceRatingDebugLog("Preisbewertung übersprungen: Update läuft bereits");
      return;
    }
    const profile = buildVehicleProfile();
    if (!profile || !profile.id) {
      priceRatingDebugLog("Preisbewertung übersprungen: kein Fahrzeugprofil");
      return;
    }
    const runSig = getVipRatingRunSignature(profile);
    const now = Date.now();
    if (!options.force && runSig === vipRatingLastRunSig && now - vipRatingLastRunTs < 2500) {
      priceRatingDebugLog("Preisbewertung übersprungen: identische Signatur", { adId: profile.id });
      return;
    }
    vipRatingUpdateInFlight = true;
    try {
      const token = ++priceRatingFetchToken;
      priceRatingDebugLog("Preisbewertung Lauf gestartet", { adId: profile.id, token, force: !!options.force });
      if (!vipRatingUiBootstrapped) {
        renderVipPriceRatingWidget(null, true);
        vipRatingUiBootstrapped = true;
      }
      const cohortKeyBefore = cohortCacheKey(profile, prCfg);
      try {
        await ensureVehicleProfileReady(profile);
      } catch (e) {
      }
      const cohortKeyAfter = cohortCacheKey(profile, prCfg);
      if (cohortKeyBefore !== cohortKeyAfter) {
        cohortComparablesMemo.delete(cohortKeyBefore);
        cohortComparablesMemo.delete(cohortKeyAfter);
        priceRatingDebugLog("Kohorten-Key nach ID-Auflösung geändert", {
          adId: profile.id,
          before: cohortKeyBefore,
          after: cohortKeyAfter
        });
      }
      if (token !== priceRatingFetchToken) {
        priceRatingDebugLog("Preisbewertung Lauf verworfen: Token gewechselt", { adId: profile.id, token });
        renderVipPriceRatingWidget(readRatingUiCache(profile.id) || null, false);
        scheduleStaleRatingRetry(profile);
        return;
      }
      persistVipCohortAnchor(profile, prCfg);
      syncVipEquipmentCache(profile);
      const cohortResForUi = getCohortComparables(profile, prCfg);
      const uiCached = readRatingUiCache(profile.id);
      const uiCacheValid = uiCached && uiCached.ok && ratingCohortMetaMatches(uiCached, cohortResForUi);
      if (uiCacheValid) {
        renderVipPriceRatingWidget(
          enrichRatingWithCohortMeta({ ...uiCached }, cohortResForUi),
          false
        );
      }
      const cached = readRatingCache(profile.id);
      const cohortRes = cohortResForUi;
      if (cached && cached.ok && !cached.needsCohortSearch && ratingCohortMetaMatches(cached, cohortRes)) {
        if (cohortRes.items.length || !cached.usedMobileFallback) {
          const rating2 = enrichRatingWithCohortMeta({ ...cached }, cohortRes);
          renderVipPriceRatingWidget(rating2, false);
          resetStaleRatingRetries();
          vipRatingLastRunSig = runSig;
          vipRatingLastRunTs = Date.now();
          priceRatingDebugLog("Preisbewertung aus Session-Cache gerendert", {
            adId: profile.id,
            cohortCount: rating2.cohortCount,
            usedMobileFallback: rating2.usedMobileFallback
          });
          pricePerfMarkEnd("preisBewertungAktualisieren_cached", perfStart, 50);
          return;
        }
        priceRatingDebugLog("Session-Cache vorhanden, aber Recompute nötig", {
          adId: profile.id,
          usedMobileFallback: cached.usedMobileFallback
        });
      } else if (cached && cached.ok) {
        priceRatingDebugLog("Session-Cache verworfen: Kohorten-Metadaten geändert", {
          adId: profile.id,
          cachedCount: cached.cohortCount,
          freshCount: countCohortComparablePrices(cohortRes.items),
          cachedVip: cached.cohortVipDetailCount,
          freshVip: countCohortVipDetailCount(cohortRes.items)
        });
      }
      let rating;
      try {
        rating = await computeAndCacheRatingForProfileAsync(profile);
      } catch (err) {
        console.error("[mobilede Preis]", err);
        renderVipPriceRatingWidget({ ok: false, reason: "error" }, false);
        return;
      }
      if (token !== priceRatingFetchToken) {
        priceRatingDebugLog("Preisbewertung Recompute verworfen: Token gewechselt", { adId: profile.id, token });
        renderVipPriceRatingWidget(readRatingUiCache(profile.id) || null, false);
        scheduleStaleRatingRetry(profile);
        return;
      }
      renderVipPriceRatingWidget(rating, false);
      resetStaleRatingRetries();
      vipRatingLastRunSig = runSig;
      vipRatingLastRunTs = Date.now();
      priceRatingDebugLog("Preisbewertung neu berechnet und gerendert", {
        adId: profile.id,
        ok: rating && rating.ok,
        reason: rating && rating.reason ? rating.reason : null
      });
      pricePerfMarkEnd("preisBewertungAktualisieren_recompute", perfStart, 50);
    } catch (err) {
      console.error("[mobilede Preis]", err);
      renderVipPriceRatingWidget({ ok: false, reason: "error" }, false);
    } finally {
      vipRatingUpdateInFlight = false;
    }
  }
  function findSrpListingRoots() {
    return [...listingRootsFromRoot(document.body)];
  }
  function extractAdIdFromHref(href) {
    if (!href) return null;
    try {
      const u = new URL(href, location.origin);
      const id = u.searchParams.get("id");
      if (id) return id;
      const m = u.pathname.match(/\/auto-inserat\/([^/?#]+)/);
      return m ? m[1] : null;
    } catch (e) {
      return null;
    }
  }
  let srpMakesCache = null;
  function readStoredMakes() {
    try {
      const arr = JSON.parse(sessionStorage.getItem(MAKE_NAMES_CACHE_KEY) || "null");
      const makes = Array.isArray(arr) ? arr.filter((m) => m && m.name) : [];
      if (makes.length) {
        srpMakesCache = makes;
        return makes;
      }
    } catch (e) {
      priceRatingDebugLog("Markenliste nicht lesbar", { error: String(e) });
    }
    return [];
  }
  function getSrpMakes() {
    if (srpMakesCache) return srpMakesCache;
    if (typeof document === "undefined") return [];
    const sel = document.querySelector('select[name="mk"]');
    if (!sel) return readStoredMakes();
    const makes = [];
    for (const opt of sel.options) {
      if (!opt.value) continue;
      const name = opt.textContent.trim();
      if (name) makes.push({ name, id: String(opt.value) });
    }
    makes.sort((a, b) => b.name.length - a.name.length);
    if (!makes.length) return readStoredMakes();
    srpMakesCache = makes;
    try {
      sessionStorage.setItem(MAKE_NAMES_CACHE_KEY, JSON.stringify(makes));
    } catch (e) {
      priceRatingDebugLog("Markenliste nicht speicherbar", { error: String(e) });
    }
    return makes;
  }
  function getSrpMakeNames() {
    return getSrpMakes().map((m) => m.name);
  }
  function getMakeIdByName(name) {
    const n = String(name || "").trim().toLowerCase();
    if (!n) return "";
    const hit = getSrpMakes().find((m) => m.name.toLowerCase() === n);
    return hit ? String(hit.id) : "";
  }
  function splitMakeModelFromTitle(title, makeNames) {
    const text = String(title || "").replace(/\s+/g, " ").trim();
    if (!text) return { make: "", model: "" };
    const lower = text.toLowerCase();
    for (const name of getSrpMakeNames()) {
      if (!lower.startsWith(name.toLowerCase())) continue;
      return { make: name, model: text.slice(name.length).trim() };
    }
    const sp = text.indexOf(" ");
    if (sp === -1) return { make: text, model: "" };
    return { make: text.slice(0, sp), model: text.slice(sp + 1).trim() };
  }
  function parseSrpAttributeLine(text) {
    const out = { firstRegistrationYear: null, mileageKm: null, powerKw: null, powerPs: null, fuel: "" };
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean) return out;
    let afterPower = false;
    for (const raw of clean.split("•")) {
      const part = raw.trim();
      if (!part) continue;
      const ez = part.match(/EZ\s*(?:\d{1,2}\s*\/\s*)?((?:19|20)\d{2})/i);
      if (ez) {
        out.firstRegistrationYear = parseInt(ez[1], 10);
        continue;
      }
      const km = part.match(/^([\d.]+)\s*km$/i);
      if (km) {
        out.mileageKm = parseKm(km[1]);
        continue;
      }
      if (/^[\d.,]+\s*kW\b/i.test(part)) {
        const power = parsePower(part);
        out.powerKw = power.kw;
        out.powerPs = power.ps;
        afterPower = true;
        continue;
      }
      if (afterPower && !out.fuel) {
        out.fuel = part.replace(/[\d.,]+\s*(?:l|kWh|kg|m³)\s*\/\s*100\s*km.*$/i, "").trim();
      }
    }
    return out;
  }
  function profileFromSrpCard(card) {
    const link = card.querySelector('a[href*="details.html?id="], a[href*="/auto-inserat/"]');
    if (!link) return null;
    const id = extractAdIdFromHref(link.getAttribute("href"));
    if (!id) return null;
    const state = getPageInitialState();
    if (state) {
      const listings = findSrpListingsInState(state);
      const hit = listings.find((raw) => {
        var _a;
        const ad = (raw == null ? void 0 : raw.ad) || ((_a = raw == null ? void 0 : raw.data) == null ? void 0 : _a.ad) || raw;
        return ad && String(ad.id) === String(id);
      });
      if (hit) {
        const prof = normalizeComparableAd(hit);
        if (prof) return prof;
      }
    }
    const titleEl = card.querySelector('[data-testid="listing-title-card-view"]');
    const variantEl = titleEl ? titleEl.nextElementSibling : null;
    const cardText = card.textContent.replace(/\s+/g, " ").trim();
    const title = titleEl ? (titleEl.getAttribute("title") || titleEl.textContent).trim() : link.textContent.trim() || cardText.slice(0, 200);
    const subTitle = variantEl ? (variantEl.getAttribute("title") || variantEl.textContent).trim() : "";
    const { make, model } = splitMakeModelFromTitle(title);
    const priceEl = card.querySelector('[data-testid="main-price-label"], [data-testid="price-label"]');
    const priceText = priceEl ? priceEl.textContent : (cardText.match(/([\d.]+)\s*€/) || [])[0];
    const attrEl = card.querySelector('[data-testid="listing-details-attributes"], [data-testid="listing-details"]');
    const attrs = parseSrpAttributeLine(attrEl ? attrEl.textContent : cardText);
    return {
      id,
      make,
      model,
      title,
      subTitle,
      priceGross: parseEuroAmount(priceText),
      mileageKm: attrs.mileageKm,
      firstRegistrationYear: attrs.firstRegistrationYear,
      powerKw: attrs.powerKw,
      powerPs: attrs.powerPs,
      fuel: attrs.fuel,
      transmission: "",
features: [...card.querySelectorAll('[data-testid="highlights-item"]')].map((el) => el.textContent.trim()).filter(Boolean),
      priceRating: null,
      attributes: []
    };
  }
  function ratingUnsureReason(rating) {
    if (!rating || !rating.ok) return null;
    if (rating.narrowCohort) return "narrow";
    if (rating.insufficientCohort && rating.baseSource === "cohort") return "small";
    return null;
  }
  function renderSrpPriceBadge(card, rating, loading) {
    injectPriceRatingStyles();
    const priceSection = card.querySelector('[data-testid$="-price-section"]');
    const link = priceSection ? null : card.querySelector('a[href*="details.html?id="], a[href*="/auto-inserat/"]');
    if (!priceSection && !link) return;
    let badge = card.querySelector(".mobilede-srp-price-badge");
    if (!badge) {
      badge = document.createElement("span");
      badge.title = "Preisbewertung (ausstattungsbereinigt)";
    }
    if (priceSection) {
      if (badge.parentElement !== priceSection) priceSection.appendChild(badge);
    } else if (!badge.isConnected) {
      link.parentElement ? link.parentElement.insertBefore(badge, link.nextSibling) : link.after(badge);
    }
    badge.className = "mobilede-srp-price-badge" + (priceSection ? " mobilede-srp-price-badge--in-price" : "");
    badge.innerHTML = "";
    if (!rating || !rating.ok) {
      badge.remove();
      return;
    }
    const unsure = ratingUnsureReason(rating);
    if (unsure) {
      badge.classList.add("mobilede-srp-price-badge--unsure");
      badge.appendChild(renderRatingBars(-1, true));
      const u = document.createElement("span");
      u.className = "mobilede-srp-price-badge__text";
      u.textContent = "unsicher";
      badge.appendChild(u);
      const grund = unsure === "narrow" ? "Vergleichsfahrzeuge zu einheitlich im Preis (meist durch Preissortierung oder Preisfilter)" : "Nur " + rating.cohortCount + " Vergleichsfahrzeuge (Minimum " + getPriceRating(runtimeState.featureFlags).minComparables + ")";
      badge.title = grund + " — rechnerisch " + rating.label + ", erwartet ~" + rating.adjustedExpected.toLocaleString("de-DE") + " €";
      return;
    }
    badge.classList.add("mobilede-srp-price-badge--level-" + rating.level);
    badge.appendChild(renderRatingBars(rating.level, true));
    const shortLabels = ["Sehr gut", "Gut", "Fair", "Erhöht", "Hoch"];
    const t = document.createElement("span");
    t.className = "mobilede-srp-price-badge__text";
    t.textContent = shortLabels[rating.level] || rating.label.split(" ")[0];
    badge.appendChild(t);
    badge.title = rating.label + " — erwartet ~" + rating.adjustedExpected.toLocaleString("de-DE") + " €";
  }
  function withCachedVipEquipment(profile) {
    if (!profile || !profile.id) return profile;
    const cachedEquip = readVipEquipCache(profile.id);
    if (!cachedEquip) return profile;
    return { ...profile, equipment: cachedEquip, equipmentFromVipCache: true };
  }
  function loadSrpCardRating(card) {
    const prCfg = getPriceRating(runtimeState.featureFlags);
    if (!isPriceRatingEnabled(prCfg) || !prCfg.enabledSrp) return;
    if (card.dataset.mobiledePriceRated === "1") return;
    const profile = withCachedVipEquipment(profileFromSrpCard(card));
    if (!profile || !profile.id) return;
    const cached = readRatingCache(profile.id);
    if (cached && cached.ok) {
      card.dataset.mobiledePriceRated = "1";
      renderSrpPriceBadge(card, cached);
      return;
    }
    card.dataset.mobiledePriceRated = "pending";
    computeAndCacheRatingForProfileAsync(profile).then((rating) => {
      if (!card.isConnected) return;
      card.dataset.mobiledePriceRated = "1";
      renderSrpPriceBadge(card, rating);
    }).catch(() => {
      delete card.dataset.mobiledePriceRated;
    });
  }
  const srpRatingQueue = [];
  let srpRatingQueueRunning = false;
  let srpRatingLastInteractionMs = 0;
  function markSrpInteraction() {
    srpRatingLastInteractionMs = Date.now();
  }
  function enqueueSrpCard(card) {
    if (!card || card.dataset.mobiledePriceRated) return;
    if (!srpRatingQueue.includes(card)) srpRatingQueue.push(card);
    if (!srpRatingQueueRunning) {
      srpRatingQueueRunning = true;
      requestIdle(runSrpRatingQueue, 220);
    }
  }
  function runSrpRatingQueue() {
    const t0 = pricePerfMarkStart();
    const prCfg = getPriceRating(runtimeState.featureFlags);
    if (!isSearchResultsPage() || !isPriceRatingEnabled(prCfg) || !prCfg.enabledSrp) {
      srpRatingQueue.length = 0;
      srpRatingQueueRunning = false;
      return;
    }
    if (Date.now() - srpRatingLastInteractionMs < 140) {
      requestIdle(runSrpRatingQueue, 180);
      return;
    }
    let processed = 0;
    while (srpRatingQueue.length && processed < 4) {
      const card = srpRatingQueue.shift();
      if (!card || !card.isConnected || card.dataset.mobiledePriceRated) continue;
      loadSrpCardRating(card);
      processed++;
    }
    pricePerfMarkEnd("scanSrpBadges_chunk", t0, 16);
    if (srpRatingQueue.length) {
      requestIdle(runSrpRatingQueue, 160);
    } else {
      srpRatingQueueRunning = false;
    }
  }
  function ensureSrpPriceRatingObserver() {
    const prCfg = getPriceRating(runtimeState.featureFlags);
    if (!isSearchResultsPage() || !isPriceRatingEnabled(prCfg) || !prCfg.enabledSrp) {
      if (srpPriceRatingIo) {
        srpPriceRatingIo.disconnect();
        srpPriceRatingIo = null;
      }
      return;
    }
    if (srpPriceRatingIo) return;
    srpPriceRatingIo = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const card = entry.target;
        srpPriceRatingIo.unobserve(card);
        enqueueSrpCard(card);
      });
    }, { rootMargin: "120px" });
  }
  const SRP_LISTING_LINK_SELECTOR = 'a[href*="details.html?id="], a[href*="/auto-inserat/"]';
  const SRP_LISTING_CARD_SELECTOR = 'article, li, [data-testid*="result"], [class*="result"]';
  function closestListingCard(link) {
    const parent = link.parentElement;
    if (!parent) return link;
    return parent.closest("article") || parent.closest(SRP_LISTING_CARD_SELECTOR) || parent;
  }
  function firstSrpListingCard() {
    if (typeof document === "undefined") return null;
    for (const link of document.querySelectorAll(SRP_LISTING_LINK_SELECTOR)) {
      const card = closestListingCard(link);
      if (!card) continue;
      const r = card.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return card;
    }
    return null;
  }
  function listingRootsFromRoot(root) {
    var _a;
    const cards = new Set();
    if (!root || root.nodeType !== 1) return cards;
    const addCard = (a) => {
      const card = closestListingCard(a);
      if (card) cards.add(card);
    };
    if ((_a = root.matches) == null ? void 0 : _a.call(root, SRP_LISTING_LINK_SELECTOR)) addCard(root);
    root.querySelectorAll(SRP_LISTING_LINK_SELECTOR).forEach(addCard);
    return cards;
  }
  function scanSrpPriceBadgesInRoots(roots) {
    const prCfg = getPriceRating(runtimeState.featureFlags);
    if (!isSearchResultsPage() || !isPriceRatingEnabled(prCfg) || !prCfg.enabledSrp) return;
    ensureSrpPriceRatingObserver();
    const cards = new Set();
    (roots || [document.body]).forEach((root) => {
      listingRootsFromRoot(root).forEach((card) => cards.add(card));
    });
    cards.forEach((card) => {
      if (card.dataset.mobiledePriceRated) return;
      if (srpPriceRatingIo) srpPriceRatingIo.observe(card);
      else enqueueSrpCard(card);
    });
  }
  function scanSrpPriceBadges() {
    scanSrpPriceBadgesInRoots([document.body]);
  }
  function clearPriceRatingUi() {
    document.querySelectorAll(".mobilede-price-rating, .mobilede-srp-price-badge").forEach((el) => el.remove());
    document.querySelectorAll("[data-mobilede-price-rated]").forEach((el) => {
      delete el.dataset.mobiledePriceRated;
    });
    findSrpListingRoots().forEach((card) => {
      delete card.dataset.mobiledePriceRated;
    });
    srpRatingQueue.length = 0;
  }
  let lastUrl = location.href;
  function syncLastUrl(href) {
    lastUrl = href || location.href;
  }
  const SRP_DEBUG_LOG_MAX_ENTRIES = 100;
  let srpDebugLogEntries = [];
  function notifyUser(msg, kind) {
    if (typeof window.__mobiledeShowToast === "function") {
      window.__mobiledeShowToast(msg, kind);
    }
  }
  let srpSortUserOverrideFp = null;
  let applyingDefaultSrpSort = false;
  let lastSrpFingerprint = null;
  let lastPolledSrpSort = null;
  let srpSortMo = null;
  let srpSortPollTimerId = null;
  let srpSortOnPageshow = null;
  function isSrpLogCardEnabled(flags) {
    const dbg = getDebugConfig(flags || runtimeState.featureFlags);
    return dbg && dbg.showSrpLogCard === true;
  }
  function serializeSrpDebugPayload(payload) {
    if (payload == null) return "";
    if (typeof payload === "string") return payload;
    try {
      return JSON.stringify(payload, null, 2);
    } catch (e) {
      return String(payload);
    }
  }
  function appendSrpDebugLog(level, label, payload) {
    const ts = ( new Date()).toLocaleTimeString("de-DE", { hour12: false });
    const line = `[${ts}] ${String(level || "info").toUpperCase()} ${label}${payload == null ? "" : "\n" + serializeSrpDebugPayload(payload)}`;
    srpDebugLogEntries.push({ level: level || "info", text: line });
    if (srpDebugLogEntries.length > SRP_DEBUG_LOG_MAX_ENTRIES) {
      srpDebugLogEntries = srpDebugLogEntries.slice(-SRP_DEBUG_LOG_MAX_ENTRIES);
    }
    renderSrpDebugLogCard();
  }
  function clearSrpDebugLog() {
    srpDebugLogEntries = [];
    renderSrpDebugLogCard();
  }
  function getSrpDebugLogText() {
    if (!srpDebugLogEntries.length) return "Noch keine Logs vorhanden.";
    return srpDebugLogEntries.map((e) => e.text).join("\n\n");
  }
  async function copySrpDebugLogToClipboard(sourceBtn) {
    const safeToast = notifyUser;
    const setButtonFeedback = (tempLabel) => {
      if (!sourceBtn) return;
      const base = sourceBtn.dataset.defaultLabel || "⧉ Copy";
      if (sourceBtn._copyResetTimer) clearTimeout(sourceBtn._copyResetTimer);
      sourceBtn.textContent = tempLabel;
      sourceBtn.disabled = true;
      sourceBtn._copyResetTimer = setTimeout(() => {
        sourceBtn.textContent = base;
        sourceBtn.disabled = false;
        sourceBtn._copyResetTimer = null;
      }, 1100);
    };
    const text = getSrpDebugLogText();
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        setButtonFeedback("Kopiert!");
        safeToast("Debug-Logs kopiert", "success");
        return;
      }
    } catch (e) {
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "readonly");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      if (ok) {
        setButtonFeedback("Kopiert!");
        safeToast("Debug-Logs kopiert", "success");
      } else safeToast("Kopieren nicht moeglich", "warn");
    } catch (e2) {
      safeToast("Kopieren nicht moeglich", "warn");
      setButtonFeedback("Fehler");
    }
  }
  function runManualCohortLog() {
    const prof = buildVehicleProfile();
    if (!prof || !prof.id) {
      console.warn("[mobilede Preis]", "Kein Fahrzeugprofil auf dieser Seite");
      appendSrpDebugLog("warn", "Kohorten-Check nicht moeglich", { reason: "Kein Fahrzeugprofil auf dieser Seite" });
      notifyUser("Nur auf einer Fahrzeugdetailseite mit Inserat-ID", "warn");
      return;
    }
    const prCfg = getPriceRating(runtimeState.featureFlags);
    const cohortRes = getCohortComparables(prof, prCfg);
    const payload = {
      profileId: prof.id,
      cacheKey: cohortRes.cacheKey,
      cohortHuman: cohortHumanLabel(prof, prCfg),
      count: cohortRes.items.length,
      vipDetails: countCohortVipDetailCount(cohortRes.items),
      needsManualSearch: !!cohortRes.needsManualSearch
    };
    console.info("[mobilede Preis]", "Manueller Kohorten-Check", payload);
    appendSrpDebugLog("info", "Manueller Kohorten-Check", payload);
    notifyUser("Kohorte wurde geloggt", "success");
  }
  function runManualSrpStatusLog() {
    if (!isSearchResultsPage()) {
      console.warn("[mobilede Preis]", "SRP-Status nur auf Suchergebnisseite verfügbar");
      appendSrpDebugLog("warn", "SRP-Status nicht verfuegbar", { reason: "Nicht auf Suchergebnisseite" });
      notifyUser("Nur auf einer Suchergebnisseite (SRP)", "warn");
      return;
    }
    const state = getPageInitialState();
    const stateItems = state ? parseCohortItemsFromState(state, null) : [];
    const stateRawCount = state ? findSrpListingsInState(state).length : 0;
    const needCards = !stateItems.length;
    const picked = pickSrpStatusSource(
      stateItems,
      stateRawCount,
      needCards ? cohortItemsFromSrpCards(null) : [],
      needCards ? countSrpListingCards() : 0
    );
    if (!picked.source) {
      const reason = "Weder __INITIAL_STATE__ noch Inseratskarten mit Preis gefunden";
      console.warn("[mobilede Preis]", "SRP-Status: " + reason);
      appendSrpDebugLog("warn", "SRP-Status ohne Inserate", {
        reason,
        hasInitialState: !!state,
        cardsFound: picked.rawListings
      });
      notifyUser("Keine Inserate auf dieser Ergebnisliste erkannt", "warn");
      return;
    }
    const items = picked.items;
    const prof = profileFromSearchPageUrl(location.href);
    const prCfg = getPriceRating(runtimeState.featureFlags);
    const enrichedForLog = prof ? items.map((it) => enrichCohortItemFromSearchContext(it, prof)) : items;
    const grouped = {};
    enrichedForLog.forEach((item) => {
      if (!item || !(item.makeId || item.make) || !(item.modelId || item.model)) return;
      const key = cohortCacheKey(item, prCfg);
      grouped[key] = (grouped[key] || 0) + 1;
    });
    const topGroups = Object.entries(grouped).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([key, count]) => ({ cacheKey: key, count }));
    const hasMultiModelMs = !!(prof && Array.isArray(prof.searchMsList) && prof.searchMsList.length > 1);
    const cacheKey = prof && (prof.makeId || prof.make || prof.modelId || prof.model) ? hasMultiModelMs ? null : cohortCacheKey(prof, prCfg) : null;
    const cached = cacheKey ? readCohortCache(cacheKey) : null;
    const anchorCount = readVipCohortAnchors().length;
    const payload = {
      url: location.href,
      source: picked.source,
      rawListings: picked.rawListings,
      parsedComparables: items.length,
      cacheKey,
      cohortHuman: prof ? cohortHumanLabel(prof, prCfg) : null,
      cachedCount: Array.isArray(cached) ? cached.length : 0,
      vipAnchors: anchorCount,
      modelGroupsDetected: topGroups,
      profileFromUrl: prof ? {
        makeId: prof.makeId || "",
        modelId: prof.modelId || "",
        modelGroupId: prof.modelGroupId || "",
        modelIdList: Array.isArray(prof.modelIdList) ? prof.modelIdList : [],
        msCount: Array.isArray(prof.searchMsList) ? prof.searchMsList.length : 0,
        mileageKm: prof.mileageKm,
        firstRegistrationYear: prof.firstRegistrationYear,
        powerKw: prof.powerKw
      } : null
    };
    console.info("[mobilede Preis]", "Manueller SRP-Status", payload);
    appendSrpDebugLog("info", "Manueller SRP-Status", payload);
    notifyUser("SRP-Status wurde geloggt", "success");
  }
  function runManualPriceRatingUiLog() {
    if (!isVehicleDetailPage()) {
      appendSrpDebugLog("warn", "Preisbewertung-UI nicht verfuegbar", { reason: "Nicht auf Detailseite" });
      notifyUser("Nur auf einer Fahrzeugdetailseite", "warn");
      return;
    }
    const profile = buildVehicleProfile();
    const adId = profile && profile.id ? String(profile.id) : null;
    const wrap = document.querySelector(".mobilede-price-rating");
    const row = wrap ? wrap.querySelector(".mobilede-price-rating__row") : null;
    const bars = wrap ? wrap.querySelectorAll(".mobilede-price-rating__bar") : [];
    const barsOn = wrap ? wrap.querySelectorAll(".mobilede-price-rating__bar--on") : [];
    const labelEl = wrap ? wrap.querySelector(".mobilede-price-rating__label") : null;
    const tagEl = wrap ? wrap.querySelector(".mobilede-price-rating__tag") : null;
    const subEl = wrap ? wrap.querySelector(".mobilede-price-rating__sub") : null;
    const infoEl = wrap ? wrap.querySelector(".mobilede-price-rating__info") : null;
    const csInfo = infoEl ? getComputedStyle(infoEl) : null;
    const csTag = tagEl ? getComputedStyle(tagEl) : null;
    const ratingCache = adId ? readRatingUiCache(adId) || readRatingCache(adId) : null;
    const payload = {
      profileId: adId,
      cohortHuman: profile ? cohortHumanLabel(profile, getPriceRating(runtimeState.featureFlags)) : null,
      hasWidget: !!wrap,
      widgetClass: wrap ? wrap.className : null,
      hasRow: !!row,
      barsTotal: bars ? bars.length : 0,
      barsOn: barsOn ? barsOn.length : 0,
      labelText: labelEl ? labelEl.textContent.trim() : "",
      tagText: tagEl ? tagEl.textContent.trim() : "",
      subText: subEl ? subEl.textContent.trim() : "",
      infoButtonText: infoEl ? infoEl.textContent.trim() : "",
      infoButtonStyle: csInfo ? {
        width: csInfo.width,
        height: csInfo.height,
        lineHeight: csInfo.lineHeight,
        fontSize: csInfo.fontSize,
        fontWeight: csInfo.fontWeight,
        fontFamily: csInfo.fontFamily,
        borderRadius: csInfo.borderRadius,
        borderTop: csInfo.borderTopWidth + " " + csInfo.borderTopStyle + " " + csInfo.borderTopColor
      } : null,
      tagStyle: csTag ? {
        fontSize: csTag.fontSize,
        lineHeight: csTag.lineHeight,
        padding: csTag.padding
      } : null,
      ratingCache: ratingCache ? {
        ok: !!ratingCache.ok,
        label: ratingCache.label || null,
        level: typeof ratingCache.level === "number" ? ratingCache.level : null,
        price: typeof ratingCache.price === "number" ? ratingCache.price : null,
        adjustedExpected: typeof ratingCache.adjustedExpected === "number" ? ratingCache.adjustedExpected : null,
        basePrice: typeof ratingCache.basePrice === "number" ? ratingCache.basePrice : null,
        devEuro: typeof ratingCache.devEuro === "number" ? ratingCache.devEuro : null,
        devPct: typeof ratingCache.devPct === "number" ? Math.round(ratingCache.devPct * 1e4) / 100 : null,
        mobileLabel: ratingCache.mobileLabel || null,
        cohortCount: typeof ratingCache.cohortCount === "number" ? ratingCache.cohortCount : null,
        cohortVipDetailCount: typeof ratingCache.cohortVipDetailCount === "number" ? ratingCache.cohortVipDetailCount : null,
        usedMobileFallback: !!ratingCache.usedMobileFallback,
        insufficientCohort: !!ratingCache.insufficientCohort,
        cohortQuality: ratingCache.insufficientCohort ? "small-cohort-fallback" : "cohort-ok"
      } : null
    };
    console.info("[mobilede Preis]", "Manuelle Preisbewertung-UI", payload);
    appendSrpDebugLog("info", "Manuelle Preisbewertung-UI", payload);
    notifyUser("Preisbewertung-UI wurde geloggt", "success");
  }
  function renderDebugLogIntoCard(cardId) {
    const existing = document.getElementById(cardId);
    if (!existing) return;
    const logBox = existing.querySelector(".mobilede-srp-debug-card__log");
    const copyBtn = existing.querySelector('.mobilede-srp-debug-card__btn[data-copy-log="1"]');
    if (copyBtn) {
      const hasLogs = srpDebugLogEntries.length > 0;
      copyBtn.disabled = !hasLogs;
      copyBtn.title = hasLogs ? "Logs in Zwischenablage kopieren" : "Keine Logs zum Kopieren vorhanden";
    }
    if (!logBox) return;
    logBox.innerHTML = "";
    if (srpDebugLogEntries.length === 0) {
      logBox.textContent = "Noch keine Logs vorhanden.";
      return;
    }
    srpDebugLogEntries.slice().reverse().forEach((entry) => {
      const line = document.createElement("div");
      line.className = "mobilede-srp-debug-card__log-line mobilede-srp-debug-card__log-line--" + entry.level;
      line.textContent = entry.text;
      logBox.appendChild(line);
    });
  }
  function renderSrpDebugLogCard() {
    renderDebugLogIntoCard("mobilede-srp-debug-card");
    renderDebugLogIntoCard("mobilede-detail-debug-card");
    wireDebugCardCopyButtons();
  }
  function wireDebugCardCopyButtons() {
    const cards = ["mobilede-srp-debug-card", "mobilede-detail-debug-card"];
    cards.forEach((cardId) => {
      const card = document.getElementById(cardId);
      if (!card) return;
      const buttons = card.querySelectorAll(".mobilede-srp-debug-card__btn");
      buttons.forEach((btn) => {
        const txt = (btn.textContent || "").toLowerCase();
        if (!txt.includes("copy")) return;
        btn.onclick = () => {
          copySrpDebugLogToClipboard(btn);
        };
      });
    });
  }
  function removeSrpDebugLogCard() {
    const existing = document.getElementById("mobilede-srp-debug-card");
    if (existing) existing.remove();
  }
  function removeDetailDebugLogCard() {
    const existing = document.getElementById("mobilede-detail-debug-card");
    if (existing) existing.remove();
  }
  function syncDebugLogCardsOnPage() {
    if (!isSrpLogCardEnabled(runtimeState.featureFlags)) {
      removeSrpDebugLogCard();
      removeDetailDebugLogCard();
      return;
    }
    if (isSearchResultsPage()) ensureSrpDebugLogCard();
    else removeSrpDebugLogCard();
    if (isVehicleDetailPage()) ensureDetailDebugLogCard();
    else removeDetailDebugLogCard();
  }
  function ensureSrpDebugLogCard() {
    if (!isSearchResultsPage() || !isSrpLogCardEnabled(runtimeState.featureFlags)) {
      removeSrpDebugLogCard();
      return;
    }
    injectPriceRatingStyles();
    const summarySection = document.querySelector(
      "div.leHcX article.A3G6X.vTKPY section.HaBLt.ku0Os.Ln3aV"
    );
    const summaryArticle = summarySection ? summarySection.closest("article.A3G6X.vTKPY") : null;
    const leftFilterSection = document.querySelector('section[data-testid="search-column-content-section"]');
    const topBtn = leftFilterSection && leftFilterSection.querySelector('button[data-testid="dsp-button-top"]');
    const fallbackParent = topBtn ? topBtn.parentElement : leftFilterSection ? leftFilterSection.querySelector('[data-testid="search-column-content"]') : null;
    const resultListHeader = !summarySection && !fallbackParent ? document.querySelector('article[data-testid="result-list-header"]') : null;
    const firstCard = !summarySection && !fallbackParent && !resultListHeader ? firstSrpListingCard() : null;
    if (!summarySection && !fallbackParent && !resultListHeader && !firstCard) return;
    let card = document.getElementById("mobilede-srp-debug-card");
    if (!card) {
      card = document.createElement("div");
      card.id = "mobilede-srp-debug-card";
      card.className = "mobilede-srp-debug-card";
      const title = document.createElement("div");
      title.className = "mobilede-srp-debug-card__title";
      title.textContent = "Mobile.de Debug-Logs";
      card.appendChild(title);
      const actions = document.createElement("div");
      actions.className = "mobilede-srp-debug-card__actions";
      const bSrp = document.createElement("button");
      bSrp.type = "button";
      bSrp.className = "mobilede-srp-debug-card__btn";
      bSrp.textContent = "SRP-Status jetzt loggen";
      bSrp.addEventListener("click", runManualSrpStatusLog);
      actions.appendChild(bSrp);
      const bClear = document.createElement("button");
      bClear.type = "button";
      bClear.className = "mobilede-srp-debug-card__btn";
      bClear.textContent = "Logs leeren";
      bClear.addEventListener("click", clearSrpDebugLog);
      actions.appendChild(bClear);
      const bCopy = document.createElement("button");
      bCopy.type = "button";
      bCopy.className = "mobilede-srp-debug-card__btn";
      bCopy.textContent = "⧉ Copy";
      bCopy.dataset.defaultLabel = bCopy.textContent;
      bCopy.dataset.copyLog = "1";
      bCopy.title = "Logs in Zwischenablage kopieren";
      bCopy.addEventListener("click", () => {
        copySrpDebugLogToClipboard(bCopy);
      });
      actions.appendChild(bCopy);
      card.appendChild(actions);
      const logBox = document.createElement("div");
      logBox.className = "mobilede-srp-debug-card__log";
      card.appendChild(logBox);
    }
    if (summaryArticle) {
      const shouldMove = card.parentElement !== summaryArticle.parentElement || card.previousElementSibling !== summaryArticle;
      if (shouldMove) summaryArticle.insertAdjacentElement("afterend", card);
    } else if (summarySection) {
      const shouldMove = card.parentElement !== summarySection.parentElement || card.previousElementSibling !== summarySection;
      if (shouldMove) summarySection.insertAdjacentElement("afterend", card);
    } else if (topBtn) {
      const shouldMove = card.parentElement !== topBtn.parentElement || card.previousElementSibling !== topBtn;
      if (shouldMove) topBtn.insertAdjacentElement("afterend", card);
    } else if (fallbackParent && !card.parentElement) {
      fallbackParent.prepend(card);
    } else if (fallbackParent) {
      if (card.parentElement !== fallbackParent) fallbackParent.appendChild(card);
    } else if (resultListHeader) {
      const shouldMove = card.parentElement !== resultListHeader.parentElement || card.previousElementSibling !== resultListHeader;
      if (shouldMove) resultListHeader.insertAdjacentElement("afterend", card);
    } else if (firstCard) {
      const shouldMove = card.parentElement !== firstCard.parentElement || card.previousElementSibling !== firstCard;
      if (shouldMove) firstCard.insertAdjacentElement("afterend", card);
    }
    renderSrpDebugLogCard();
    wireDebugCardCopyButtons();
  }
  function ensureDetailDebugLogCard() {
    if (!isVehicleDetailPage() || !isSrpLogCardEnabled(runtimeState.featureFlags)) {
      removeDetailDebugLogCard();
      return;
    }
    injectPriceRatingStyles();
    const galleryArticle = document.querySelector('article[data-testid="gallery-main-focus-container"]');
    if (!galleryArticle || !galleryArticle.parentElement) return;
    let card = document.getElementById("mobilede-detail-debug-card");
    if (!card) {
      card = document.createElement("div");
      card.id = "mobilede-detail-debug-card";
      card.className = "mobilede-srp-debug-card mobilede-srp-debug-card--detail";
      const title = document.createElement("div");
      title.className = "mobilede-srp-debug-card__title";
      title.textContent = "Mobile.de Debug-Logs (Detailseite)";
      card.appendChild(title);
      const actions = document.createElement("div");
      actions.className = "mobilede-srp-debug-card__actions";
      const bCohort = document.createElement("button");
      bCohort.type = "button";
      bCohort.className = "mobilede-srp-debug-card__btn";
      bCohort.textContent = "Kohorte jetzt loggen";
      bCohort.addEventListener("click", runManualCohortLog);
      actions.appendChild(bCohort);
      const bRatingUi = document.createElement("button");
      bRatingUi.type = "button";
      bRatingUi.className = "mobilede-srp-debug-card__btn";
      bRatingUi.textContent = "Preisbewertung-UI loggen";
      bRatingUi.addEventListener("click", runManualPriceRatingUiLog);
      actions.appendChild(bRatingUi);
      const bClear = document.createElement("button");
      bClear.type = "button";
      bClear.className = "mobilede-srp-debug-card__btn";
      bClear.textContent = "Logs leeren";
      bClear.addEventListener("click", clearSrpDebugLog);
      actions.appendChild(bClear);
      const bCopy = document.createElement("button");
      bCopy.type = "button";
      bCopy.className = "mobilede-srp-debug-card__btn";
      bCopy.textContent = "⧉ Copy";
      bCopy.dataset.defaultLabel = bCopy.textContent;
      bCopy.dataset.copyLog = "1";
      bCopy.title = "Logs in Zwischenablage kopieren";
      bCopy.addEventListener("click", () => {
        copySrpDebugLogToClipboard(bCopy);
      });
      actions.appendChild(bCopy);
      card.appendChild(actions);
      const logBox = document.createElement("div");
      logBox.className = "mobilede-srp-debug-card__log";
      card.appendChild(logBox);
    }
    const shouldMove = card.parentElement !== galleryArticle.parentElement || card.previousElementSibling !== galleryArticle;
    if (shouldMove) galleryArticle.insertAdjacentElement("afterend", card);
    renderSrpDebugLogCard();
    wireDebugCardCopyButtons();
  }
  function hasSrpSortUserOverride(fp) {
    const choice = getStoredSrpUserChoice();
    return srpSortUserOverrideFp === fp || !!(choice && choice.fp === fp);
  }
  function markSrpSortUserOverride(sort) {
    const fp = getSrpSearchFingerprint();
    const current = sort || parseSortFromUrl();
    srpSortUserOverrideFp = fp;
    setStoredSrpUserChoice({
      fp,
      sb: current.sb,
      od: current.od || "up"
    });
  }
  function clearSrpSortUserOverride() {
    srpSortUserOverrideFp = null;
    clearStoredSrpUserChoice();
  }
  function clearSrpSortSessionState() {
    clearSrpSortUserOverride();
    clearStoredSrpSortApplied();
  }
  function getSrpSearchFingerprint() {
    const u = new URL(location.href);
    const parts = [];
    for (const [k, v] of u.searchParams.entries()) {
      if (SRP_FINGERPRINT_EXCLUDE.has(k)) continue;
      parts.push(k + "=" + v);
    }
    parts.sort((a, b) => a.localeCompare(b));
    return u.pathname + (parts.length ? "?" + parts.join("&") : "");
  }
  function getSrpConfigSort() {
    const opt = findSrpSortOption(getSrpSort(runtimeState.featureFlags).sortId);
    return { sb: opt.sb, od: opt.od };
  }
  function urlSortMatchesUserChoice(fp) {
    const choice = getStoredSrpUserChoice();
    if (!choice || choice.fp !== fp) return false;
    return srpSortParamsEqual(parseSortFromUrl(), choice);
  }
  function parseSortFromUrl(href) {
    const u = new URL(location.href);
    return { sb: u.searchParams.get("sb"), od: u.searchParams.get("od") || "up" };
  }
  function detectUserSortAfterReload(fp) {
    const srp = getSrpSort(runtimeState.featureFlags);
    if (!srp.enabled) return false;
    if (urlSortMatchesUserChoice(fp)) {
      srpSortUserOverrideFp = fp;
      return true;
    }
    const current = parseSortFromUrl();
    const configSort = getSrpConfigSort();
    if (srpSortParamsEqual(current, configSort)) return false;
    const applied = getStoredSrpSortApplied();
    if (applied && applied.fp === fp && !srpSortParamsEqual(current, applied)) {
      markSrpSortUserOverride(current);
      return true;
    }
    return false;
  }
  function applySrpDefaultSort(force) {
    if (!isSearchResultsPage()) return;
    const srp = getSrpSort(runtimeState.featureFlags);
    if (!srp.enabled) return;
    const fp = getSrpSearchFingerprint();
    if (!force && (hasSrpSortUserOverride(fp) || urlSortMatchesUserChoice(fp))) return;
    const configSort = getSrpConfigSort();
    const current = parseSortFromUrl();
    if (srpSortParamsEqual(current, configSort)) {
      markSrpSortApplied(fp, configSort.sb, configSort.od);
      return;
    }
    applyingDefaultSrpSort = true;
    try {
      const u = new URL(location.href);
      u.searchParams.set("sb", configSort.sb);
      u.searchParams.set("od", configSort.od);
      const newUrl = u.toString();
      markSrpSortApplied(fp, configSort.sb, configSort.od);
      syncLastUrl(newUrl);
      location.replace(newUrl);
    } finally {
      applyingDefaultSrpSort = false;
    }
  }
  function resetSrpSortOverrideAndApply() {
    clearSrpSortSessionState();
    applySrpDefaultSort(true);
  }
  function bindSrpSortDropdown() {
    if (!isSearchResultsPage()) return;
    const sel = document.getElementById("sorting-menu-dropdown");
    if (!sel || sel.dataset.mobiledeSrpBound === "1") return;
    sel.dataset.mobiledeSrpBound = "1";
    const onUserSort = () => {
      if (applyingDefaultSrpSort) return;
      markSrpSortUserOverride(parseSortFromUrl());
    };
    sel.addEventListener("change", onUserSort, true);
    sel.addEventListener("input", onUserSort, true);
    sel.addEventListener("pointerdown", () => {
      sel.dataset.mobiledeSortTouched = "1";
    }, true);
  }
  function pollSrpSortFromUrl() {
    if (!isSearchResultsPage() || applyingDefaultSrpSort) return;
    const srp = getSrpSort(runtimeState.featureFlags);
    if (!srp.enabled) return;
    const fp = getSrpSearchFingerprint();
    const current = parseSortFromUrl();
    const configSort = getSrpConfigSort();
    const key = fp + "|" + (current.sb || "") + "|" + current.od;
    if (lastPolledSrpSort === key) return;
    const prev = lastPolledSrpSort;
    lastPolledSrpSort = key;
    if (prev === null) return;
    if (!srpSortParamsEqual(current, configSort)) {
      markSrpSortUserOverride(current);
    }
  }
  function destroySrpSortBehavior() {
    if (srpSortMo) {
      srpSortMo.disconnect();
      srpSortMo = null;
    }
    if (srpSortPollTimerId != null) {
      clearInterval(srpSortPollTimerId);
      srpSortPollTimerId = null;
    }
    if (srpSortOnPageshow) {
      window.removeEventListener("pageshow", srpSortOnPageshow);
      srpSortOnPageshow = null;
    }
  }
  function syncSrpPolledSortKey(fp) {
    const cur = parseSortFromUrl();
    lastPolledSrpSort = fp + "|" + (cur.sb || "") + "|" + cur.od;
  }
  function handleSrpUrlChange() {
    if (!isSearchResultsPage()) return;
    bindSrpSortDropdown();
    const fp = getSrpSearchFingerprint();
    if (fp !== lastSrpFingerprint) {
      lastSrpFingerprint = fp;
      lastPolledSrpSort = null;
      clearSrpSortSessionState();
      applySrpDefaultSort(false);
      return;
    }
    pollSrpSortFromUrl();
  }
  function ensureSrpSortBehavior() {
    if (!isSearchResultsPage()) {
      destroySrpSortBehavior();
      return;
    }
    if (srpSortPollTimerId != null) return;
    const fp = getSrpSearchFingerprint();
    lastSrpFingerprint = fp;
    lastPolledSrpSort = null;
    const choice = getStoredSrpUserChoice();
    if (choice && choice.fp === fp) srpSortUserOverrideFp = fp;
    bindSrpSortDropdown();
    if (!detectUserSortAfterReload(fp)) {
      applySrpDefaultSort(false);
    }
    syncSrpPolledSortKey(fp);
    srpSortMo = new MutationObserver(() => bindSrpSortDropdown());
    srpSortMo.observe(document.body, { childList: true, subtree: true });
    srpSortOnPageshow = () => {
      if (!isSearchResultsPage()) return;
      const fpNow = getSrpSearchFingerprint();
      if (detectUserSortAfterReload(fpNow)) syncSrpPolledSortKey(fpNow);
    };
    window.addEventListener("pageshow", srpSortOnPageshow);
    srpSortPollTimerId = setInterval(pollSrpSortFromUrl, 400);
  }
  function initSrpSortBehavior() {
    destroySrpSortBehavior();
    ensureSrpSortBehavior();
  }
  const scheduledJobs = new Map();
  let schedulerTickPending = false;
  const taskPriority = { ui: 0, network: 1, rating: 2 };
  function scheduleTask(key, type, job) {
    if (!key || typeof job !== "function") return;
    const existing = scheduledJobs.get(key);
    if (existing && existing.type === type) return;
    scheduledJobs.set(key, { type: type || "ui", job });
    if (schedulerTickPending) return;
    schedulerTickPending = true;
    requestIdle(runScheduledTasks, 220);
  }
  function runScheduledTasks() {
    schedulerTickPending = false;
    if (!scheduledJobs.size) return;
    const popupOpen = isConfigPopupOpen();
    const items = [...scheduledJobs.entries()].sort((a, b) => (taskPriority[a[1].type] ?? 99) - (taskPriority[b[1].type] ?? 99));
    scheduledJobs.clear();
    let deferredCount = 0;
    items.forEach(([key, task]) => {
      if (popupOpen && task.type !== "ui") {
        scheduledJobs.set(key, task);
        deferredCount++;
        return;
      }
      const t0 = pricePerfMarkStart();
      try {
        task.job();
      } catch (e) {
        console.error(e);
      }
      pricePerfMarkEnd("task:" + task.type, t0, 16);
    });
    if (deferredCount > 0 && !schedulerTickPending) {
      schedulerTickPending = true;
      requestIdle(runScheduledTasks, 400);
    }
  }
  function isConfigPopupOpen() {
    const overlay = document.querySelector("#mobilede-config-overlay");
    return !!(overlay && overlay.querySelector(".mc-popup"));
  }
  const IGNORE_SELECTOR = [
    ".mobilede-result-article",
    ".mobilede-tech-article",
    "#mobilede-config-btn-wrap",
    "#mobilede-config-overlay",
    "#mobilede-config-popup",
    ".mobilede-srp-price-badge",
    ".mobilede-price-rating",
    "#mobilede-srp-debug-card",
    ".mobilede-srp-debug-card"
  ].join(", ");
  const VIP_CONTENT_SELECTOR = [
    '[data-testid*="vip"]',
    '[data-testid*="features"]',
    '[data-testid*="description"]',
    '[data-testid*="technical"]',
    "main"
  ].join(", ");
  const SRP_CONTENT_SELECTOR = [
    '[data-testid*="result"]',
    '[data-testid="search"]',
    '[data-testid*="search"]',
    "main"
  ].join(", ");
  function isIgnoredNode(node) {
    var _a, _b;
    if (!node || node.nodeType !== 1) return false;
    if ((_a = node.matches) == null ? void 0 : _a.call(node, IGNORE_SELECTOR)) return true;
    if ((_b = node.closest) == null ? void 0 : _b.call(node, IGNORE_SELECTOR)) return true;
    const id = node.id || "";
    if (id.startsWith("mobilede-")) return true;
    return false;
  }
  function isRelevantContentElement(el) {
    var _a, _b, _c;
    if (!el || isIgnoredNode(el)) return false;
    if (isSearchResultsPage()) return !!((_a = el.closest) == null ? void 0 : _a.call(el, SRP_CONTENT_SELECTOR));
    if (isVehicleDetailPage()) return !!((_b = el.closest) == null ? void 0 : _b.call(el, VIP_CONTENT_SELECTOR));
    return !!((_c = el.closest) == null ? void 0 : _c.call(el, "main, article"));
  }
  function collectRelevantAddedRoots(mutations) {
    const roots = new Set();
    for (const m of mutations) {
      if (m.type === "characterData") {
        const el = m.target.parentElement;
        if (el && isRelevantContentElement(el)) roots.add(el);
        continue;
      }
      for (const node of m.addedNodes) {
        if (node.nodeType === 1 && isRelevantContentElement(node)) roots.add(node);
      }
    }
    return roots;
  }
  function mutationAffectsPageContent(mutation) {
    if (mutation.type === "characterData") {
      const el2 = mutation.target.parentElement;
      return isRelevantContentElement(el2);
    }
    if (isIgnoredNode(mutation.target)) return false;
    const elements = [...mutation.addedNodes, ...mutation.removedNodes].filter((n) => n.nodeType === 1);
    if (elements.length && elements.every(isIgnoredNode)) return false;
    for (const node of mutation.addedNodes) {
      if (node.nodeType === 1 && !isIgnoredNode(node)) return true;
    }
    for (const node of mutation.removedNodes) {
      if (node.nodeType === 1 && !isIgnoredNode(node)) return true;
    }
    const el = mutation.target.nodeType === 1 ? mutation.target : mutation.target.parentElement;
    return isRelevantContentElement(el);
  }
  const SRP_DEBOUNCE_MS = 450;
  const SRP_MAX_WAIT_MS = 1800;
  const SRP_THROTTLE_MS = 1200;
  let srpDebounceTimer = null;
  let srpDebounceDeadline = 0;
  let srpThrottleAt = 0;
  let srpIdlePending = false;
  let pendingSrpForce = false;
  let pendingSrpFullScan = false;
  const pendingSrpRoots = new Set();
  let lastCohortSyncSig = "";
  function cohortListingFingerprint(rawItems) {
    const sample = (rawItems || []).slice(0, 64).map((raw) => {
      var _a, _b, _c;
      const ad = (raw == null ? void 0 : raw.ad) || ((_a = raw == null ? void 0 : raw.data) == null ? void 0 : _a.ad) || raw;
      if (!ad) return "";
      return String(ad.id || "") + ":" + String(((_b = ad.price) == null ? void 0 : _b.grossAmount) ?? ((_c = ad.price) == null ? void 0 : _c.gross) ?? "");
    });
    return hashString(sample.join(","));
  }
  function computeCohortSyncSignature() {
    if (!isSearchResultsPage()) return "";
    const state = getPageInitialState();
    if (!state) return location.pathname + location.search;
    const rawItems = findSrpListingsInState(state);
    return [
      location.pathname,
      location.search,
      rawItems.length,
      cohortListingFingerprint(rawItems)
    ].join("|");
  }
  function hasPendingSrpWork() {
    return pendingSrpForce || pendingSrpFullScan || pendingSrpRoots.size > 0;
  }
  function armSrpTimer() {
    const now = Date.now();
    if (!srpDebounceDeadline) srpDebounceDeadline = now + SRP_MAX_WAIT_MS;
    clearTimeout(srpDebounceTimer);
    const delay = pendingSrpForce ? 0 : Math.max(0, Math.min(SRP_DEBOUNCE_MS, srpDebounceDeadline - now));
    srpDebounceTimer = setTimeout(onSrpTimer, delay);
  }
  function onSrpTimer() {
    srpDebounceTimer = null;
    srpDebounceDeadline = 0;
    if (srpIdlePending) {
      if (hasPendingSrpWork()) armSrpTimer();
      return;
    }
    if (!pendingSrpForce && Date.now() - srpThrottleAt < SRP_THROTTLE_MS) {
      armSrpTimer();
      return;
    }
    srpIdlePending = true;
    requestIdle(() => {
      srpIdlePending = false;
      srpThrottleAt = Date.now();
      const runForce = pendingSrpForce;
      pendingSrpForce = false;
      runSrpPageRefresh(runForce);
    }, 360);
  }
  function scheduleSrpPageRefresh(options) {
    if (!isSearchResultsPage()) return;
    const opts = options || {};
    if (opts.force) pendingSrpForce = true;
    let added = 0;
    if (opts.roots) {
      for (const node of opts.roots) {
        if (!node || node.nodeType !== 1) continue;
        if (node === document.body) {
          pendingSrpFullScan = true;
          continue;
        }
        pendingSrpRoots.add(node);
        added++;
      }
    }
    if (opts.fullScan || !added) pendingSrpFullScan = true;
    armSrpTimer();
  }
  function runSrpPageRefresh(force) {
    if (!isSearchResultsPage()) {
      pendingSrpRoots.clear();
      pendingSrpFullScan = false;
      return;
    }
    const cohortSig = computeCohortSyncSignature();
    if (force || cohortSig !== lastCohortSyncSig) {
      lastCohortSyncSig = cohortSig;
      syncCohortCacheFromSearchPage();
    }
    const fullScan = force || pendingSrpFullScan || !pendingSrpRoots.size;
    const roots = fullScan ? [document.body] : [...pendingSrpRoots];
    pendingSrpRoots.clear();
    pendingSrpFullScan = false;
    scanSrpPriceBadgesInRoots(roots);
  }
  function resetSrpPageRefreshState() {
    clearTimeout(srpDebounceTimer);
    srpDebounceTimer = null;
    srpDebounceDeadline = 0;
    srpIdlePending = false;
    pendingSrpForce = false;
    pendingSrpFullScan = false;
    pendingSrpRoots.clear();
    lastCohortSyncSig = "";
  }
  const RESULTS_DEBOUNCE_MS = 400;
  const RESULTS_MAX_WAIT_MS = 1500;
  const RESULTS_THROTTLE_MS = 900;
  let resultsDebounceTimer = null;
  let resultsDebounceDeadline = 0;
  let resultsThrottleAt = 0;
  let resultsIdlePending = false;
  let pendingResultsForce = false;
  let pendingResultsRefresh = false;
  function invalidateAndRefreshVehicleResults() {
    invalidateResultsCache();
    scheduleVehicleResultsRefresh(true);
  }
  function armResultsTimer() {
    const now = Date.now();
    if (!resultsDebounceDeadline) resultsDebounceDeadline = now + RESULTS_MAX_WAIT_MS;
    clearTimeout(resultsDebounceTimer);
    const delay = pendingResultsForce ? 0 : Math.max(0, Math.min(RESULTS_DEBOUNCE_MS, resultsDebounceDeadline - now));
    resultsDebounceTimer = setTimeout(onResultsTimer, delay);
  }
  function onResultsTimer() {
    resultsDebounceTimer = null;
    resultsDebounceDeadline = 0;
    if (resultsIdlePending) {
      if (pendingResultsRefresh) armResultsTimer();
      return;
    }
    if (!pendingResultsForce && Date.now() - resultsThrottleAt < RESULTS_THROTTLE_MS) {
      armResultsTimer();
      return;
    }
    resultsIdlePending = true;
    requestIdle(() => {
      resultsIdlePending = false;
      resultsThrottleAt = Date.now();
      const runForce = pendingResultsForce;
      pendingResultsForce = false;
      pendingResultsRefresh = false;
      ergebnisHinzufuegen(runForce);
    }, 320);
  }
  function scheduleVehicleResultsRefresh(force) {
    if (!isVehicleDetailPage()) return;
    if (force) pendingResultsForce = true;
    pendingResultsRefresh = true;
    armResultsTimer();
  }
  function resetVehicleResultsRefreshState() {
    clearTimeout(resultsDebounceTimer);
    resultsDebounceTimer = null;
    resultsDebounceDeadline = 0;
    resultsIdlePending = false;
    pendingResultsForce = false;
    pendingResultsRefresh = false;
  }
  const TRIGGER_DEBOUNCE_MS = 300;
  const TRIGGER_MAX_WAIT_MS = 1200;
  let observer = null;
  let triggerTimer = null;
  let triggerDeadline = 0;
  const pendingSrpRootQueue = new Set();
  function startObserver() {
    if (observer) observer.disconnect();
    observer = new MutationObserver((mutations) => {
      if (!mutations.some(mutationAffectsPageContent)) return;
      if (isSearchResultsPage()) {
        for (const root of collectRelevantAddedRoots(mutations)) pendingSrpRootQueue.add(root);
      }
      trigger(false);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  function trigger(immediate, srpRoots) {
    if (immediate) {
      clearTimeout(triggerTimer);
      triggerTimer = null;
      triggerDeadline = 0;
      runTrigger(true);
      return;
    }
    const now = Date.now();
    if (!triggerDeadline) triggerDeadline = now + TRIGGER_MAX_WAIT_MS;
    clearTimeout(triggerTimer);
    const delay = Math.max(0, Math.min(TRIGGER_DEBOUNCE_MS, triggerDeadline - now));
    triggerTimer = setTimeout(() => runTrigger(false), delay);
  }
  function runTrigger(immediate) {
    triggerTimer = null;
    triggerDeadline = 0;
    if (isVehicleDetailPage()) {
      if (!hasActiveSelectionInsideResults()) {
        scheduleVehicleResultsRefresh(immediate);
        scheduleTask("rating:vip-refresh", "rating", () => {
          preisBewertungAktualisieren();
        });
      }
    }
    if (isSearchResultsPage()) {
      const roots = pendingSrpRootQueue.size ? [...pendingSrpRootQueue] : null;
      pendingSrpRootQueue.clear();
      scheduleSrpPageRefresh({ force: immediate, fullScan: immediate, roots });
    } else {
      pendingSrpRootQueue.clear();
    }
    scheduleTask("ui:page-chrome", "ui", () => {
      syncDebugLogCardsOnPage();
      ensureConfigButton();
    });
  }
  function resetTriggerState() {
    clearTimeout(triggerTimer);
    triggerTimer = null;
    triggerDeadline = 0;
    pendingSrpRootQueue.clear();
  }
  function hasActiveSelectionInsideResults() {
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return false;
    for (let i = 0; i < sel.rangeCount; i++) {
      const range = sel.getRangeAt(i);
      const nodes = [range.startContainer, range.endContainer];
      for (const node of nodes) {
        if (!node) continue;
        const el = node.nodeType === 1 ? node : node.parentElement;
        if (!el) continue;
        if (el.closest(".mobilede-result-article, .mobilede-tech-article")) return true;
      }
    }
    return false;
  }
  const STANDORT_RE = /^[A-Z]{2}-\d{4,5}\s+\S.*$/;
  const EXCLUDE_SELECTOR = "#mobilede-config-popup, #mobilede-config-overlay, .mobilede-result-article, .mobilede-tech-article, #mobilede-srp-debug-card";
  const MAPS_SCAN_DEBOUNCE_MS = 400;
  const MAPS_SCAN_MAX_WAIT_MS = 1600;
  let mapsMo = null;
  let mapsDebounceTimer = null;
  let mapsDebounceDeadline = 0;
  let mapsIdlePending = false;
  const pendingScanRoots = new Set();
  function isMapsEnabled() {
    return !!(runtimeState.featureFlags && runtimeState.featureFlags.mapsLink !== false);
  }
  function isExcluded(el) {
    return !!(el && el.closest && el.closest(EXCLUDE_SELECTOR));
  }
  function removeAllMapsLinks() {
    document.querySelectorAll('[data-mobilede-standort="1"]').forEach(unlinkStandortElement);
  }
  function unlinkStandortElement(el) {
    const ctl = el._mobileDeMapsCtl;
    if (ctl && typeof ctl.abort === "function") {
      try {
        ctl.abort();
      } catch (_) {
      }
    }
    el._mobileDeMapsCtl = null;
    el.style.cursor = "";
    el.style.textDecoration = "";
    el.style.textDecorationStyle = "";
    el.style.textUnderlineOffset = "";
    el.style.opacity = "";
    el.removeAttribute("role");
    el.removeAttribute("tabindex");
    el.removeAttribute("title");
    delete el.dataset.mobiledeStandort;
  }
  function linkStandortElement(el, txt) {
    el.style.cursor = "pointer";
    el.style.textDecoration = "underline";
    el.style.textDecorationStyle = "dotted";
    el.style.textUnderlineOffset = "3px";
    el.title = "In Google Maps öffnen: " + txt;
    el.setAttribute("role", "link");
    el.setAttribute("tabindex", "0");
    const existing = el._mobileDeMapsCtl;
    if (el.dataset.mobiledeStandort === "1" && existing && !existing.signal.aborted) return;
    if (existing && typeof existing.abort === "function") {
      try {
        existing.abort();
      } catch (_) {
      }
    }
    el.dataset.mobiledeStandort = "1";
    const ac = new AbortController();
    el._mobileDeMapsCtl = ac;
    const opts = { signal: ac.signal };
    el.addEventListener("mouseenter", () => {
      if (!isMapsEnabled()) return;
      el.style.textDecorationStyle = "solid";
      el.style.opacity = "0.85";
    }, opts);
    el.addEventListener("mouseleave", () => {
      el.style.textDecorationStyle = "dotted";
      el.style.opacity = "";
    }, opts);
    const open = () => {
      const url = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(txt);
      window.open(url, "_blank", "noopener,noreferrer");
    };
    el.addEventListener(
      "click",
      (e) => {
        if (!isMapsEnabled()) return;
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
        open();
      },
      { capture: true, signal: ac.signal }
    );
    el.addEventListener("keydown", (e) => {
      if (!isMapsEnabled()) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    }, opts);
  }
  function scanStandortInRoot(root) {
    if (!root || root.nodeType !== 1 || !isMapsEnabled()) return;
    if (isExcluded(root)) return;
    const nodes = root === document.body ? root.querySelectorAll("div, span, p, address") : collectElementsUnderRoot(root);
    for (const el of nodes) {
      if (!el || !el.dataset) continue;
      if (el.children && el.children.length > 0) continue;
      if (isExcluded(el)) continue;
      if (el.dataset.mobiledeStandort === "1") continue;
      const txt = (el.textContent || "").trim();
      if (txt.length < 6 || txt.length > 80) continue;
      if (!STANDORT_RE.test(txt)) continue;
      linkStandortElement(el, txt);
    }
  }
  function collectElementsUnderRoot(root) {
    const out = [];
    if (matchesStandortCandidate(root)) out.push(root);
    root.querySelectorAll("div, span, p, address").forEach((el) => out.push(el));
    return out;
  }
  function matchesStandortCandidate(el) {
    return el && (el.tagName === "DIV" || el.tagName === "SPAN" || el.tagName === "P" || el.tagName === "ADDRESS");
  }
  function enqueueMapsScanRoot(node) {
    if (!node || node.nodeType !== 1 || isExcluded(node)) return;
    pendingScanRoots.add(node);
  }
  function flushPendingScans() {
    mapsIdlePending = false;
    if (!isMapsEnabled() || !pendingScanRoots.size) return;
    const roots = [...pendingScanRoots];
    pendingScanRoots.clear();
    for (const root of roots) scanStandortInRoot(root);
  }
  function scheduleIncrementalScan() {
    if (!isMapsEnabled()) return;
    const now = Date.now();
    if (!mapsDebounceDeadline) mapsDebounceDeadline = now + MAPS_SCAN_MAX_WAIT_MS;
    clearTimeout(mapsDebounceTimer);
    const delay = Math.max(0, Math.min(MAPS_SCAN_DEBOUNCE_MS, mapsDebounceDeadline - now));
    mapsDebounceTimer = setTimeout(() => {
      mapsDebounceTimer = null;
      mapsDebounceDeadline = 0;
      if (mapsIdlePending) {
        if (pendingScanRoots.size) scheduleIncrementalScan();
        return;
      }
      mapsIdlePending = true;
      requestIdle(flushPendingScans, 350);
    }, delay);
  }
  function onMapsDomMutation(mutations) {
    if (!isMapsEnabled()) return;
    for (const m of mutations) {
      if (m.type === "characterData") {
        enqueueMapsScanRoot(m.target.parentElement);
        continue;
      }
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1) continue;
        enqueueMapsScanRoot(node);
      }
    }
    if (pendingScanRoots.size) scheduleIncrementalScan();
  }
  function stopMapsLinkObserver() {
    if (mapsMo) {
      mapsMo.disconnect();
      mapsMo = null;
    }
    clearTimeout(mapsDebounceTimer);
    mapsDebounceTimer = null;
    mapsDebounceDeadline = 0;
    mapsIdlePending = false;
    pendingScanRoots.clear();
  }
  function startMapsLinkObserver() {
    stopMapsLinkObserver();
    mapsMo = new MutationObserver(onMapsDomMutation);
    mapsMo.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  function verlinkeStandortAufGoogleMaps() {
    if (!isMapsEnabled()) {
      removeAllMapsLinks();
      return;
    }
    scanStandortInRoot(document.body);
  }
  function refreshMapsLinkBehavior() {
    stopMapsLinkObserver();
    if (!isMapsEnabled()) {
      removeAllMapsLinks();
      return;
    }
    startMapsLinkObserver();
    requestIdle(() => verlinkeStandortAufGoogleMaps(), 200);
  }
  function onUrlChange() {
    if (location.href === lastUrl) return;
    syncLastUrl(location.href);
    resetVipRatingUiOnNavigation();
    clearResults();
    priceRatingFetchTokenIncrement();
    clearPriceRatingUi();
    startObserver();
    resetTriggerState();
    resetSrpPageRefreshState();
    resetVehicleResultsRefreshState();
    trigger(true);
    refreshMapsLinkBehavior();
    if (isSearchResultsPage()) {
      ensureSrpSortBehavior();
      handleSrpUrlChange();
      ensureSrpPriceRatingObserver();
      scheduleSrpPageRefresh({ force: true, fullScan: true });
      syncDebugLogCardsOnPage();
    } else {
      destroySrpSortBehavior();
      disconnectSrpPriceRatingObserver();
      syncDebugLogCardsOnPage();
      scheduleTask("rating:vip-after-nav", "rating", () => {
        preisBewertungAktualisieren({ force: true });
      });
    }
    setTimeout(ensureConfigButton, 600);
  }
  function onStorageCohortUpdate(e) {
    if (e.key !== PRICE_COHORT_CACHE_PREFIX + "_updated") return;
    if (!isVehicleDetailPage()) return;
    invalidateVipRatingCacheForReload();
    priceRatingFetchTokenIncrement();
    scheduleTask("rating:vip-storage-refresh", "rating", () => {
      preisBewertungAktualisieren({ force: true });
    });
  }
  function initApp() {
    prunePriceStorage();
    if (isVehicleDetailPage()) invalidateVipRatingCacheForReload();
    window.addEventListener("popstate", onUrlChange);
    window.addEventListener("hashchange", onUrlChange);
    setInterval(onUrlChange, 1e3);
    window.addEventListener("scroll", markSrpInteraction, { passive: true });
    window.addEventListener("pointermove", markSrpInteraction, { passive: true });
    window.addEventListener("storage", onStorageCohortUpdate);
    startObserver();
    trigger(true);
    refreshMapsLinkBehavior();
    scheduleTask("rating:vip-initial-detail", "rating", () => {
      preisBewertungAktualisieren({ force: true });
    });
    initSrpSortBehavior();
    scheduleTask("rating:srp-observer-init", "rating", () => ensureSrpPriceRatingObserver());
    scheduleTask("ui:debug-log-cards-init", "ui", () => syncDebugLogCardsOnPage());
  }
  function findInvalidImportList(obj) {
    const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
    const stringList = (v) => v == null || Array.isArray(v) && v.every((x) => typeof x === "string");
    const optionalString = (v) => v == null || typeof v === "string";
    const rules = {
      suchKonfigurationen: (e) => optionalString(e.anzeige) && stringList(e.begriffe) && stringList(e.verboten),
      techDataKonfigurationen: (e) => optionalString(e.begriff),
      mergeGruppenConfig: (e) => optionalString(e.basis) && stringList(e.order)
    };
    return Object.keys(rules).find((key) => Array.isArray(obj[key]) && !obj[key].every((e) => isObject(e) && rules[key](e))) || "";
  }
  function summarizeConfigImport(text, currentSchema) {
    const raw = String(text || "").trim();
    if (!raw) return { ok: false, empty: true, message: "" };
    let obj;
    try {
      obj = JSON.parse(raw);
    } catch (err) {
      return { ok: false, message: "Kein gültiges JSON: " + (err && err.message ? err.message : err) };
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      return { ok: false, message: "Kein Konfigurations-Objekt erkannt." };
    }
    const invalid = findInvalidImportList(obj);
    if (invalid) {
      return { ok: false, message: "Ungültiger Eintrag in „" + invalid + "“ — nichts importiert." };
    }
    const parts = [];
    const count = (arr, one, many) => arr.length + " " + (arr.length === 1 ? one : many);
    if (Array.isArray(obj.suchKonfigurationen)) {
      parts.push(count(obj.suchKonfigurationen, "Ausstattung", "Ausstattungen"));
    }
    if (Array.isArray(obj.techDataKonfigurationen)) {
      parts.push(count(obj.techDataKonfigurationen, "Tech-Feld", "Tech-Felder"));
    }
    if (Array.isArray(obj.mergeGruppenConfig)) {
      parts.push(count(obj.mergeGruppenConfig, "Merge-Gruppe", "Merge-Gruppen"));
    }
    if (obj.featureFlags && typeof obj.featureFlags === "object") parts.push("Einstellungen");
    if (obj.priceDataStore && typeof obj.priceDataStore === "object") {
      const ads = Object.keys(obj.priceDataStore.adsById || {}).length;
      parts.push("Preisdaten (" + ads + " Inserate)");
    }
    if (!parts.length) {
      return { ok: false, message: "Die Datei enthält keine bekannten Konfigurationsteile." };
    }
    const schema = typeof obj.__version === "number" ? obj.__version : null;
    let note = "";
    if (schema == null) note = "ohne Schema-Angabe";
    else if (schema !== currentSchema) {
      note = "Schema v" + schema + " (aktuell v" + currentSchema + ")";
    } else note = "Schema v" + schema;
    return { ok: true, parts, schema, message: parts.join(" · ") + " · " + note };
  }
  const KONFIG_TAB_HELP_HTML = new Map([
    ["aus", `
<h4>Was macht das?</h4>
<p>Hier konfigurierst du, welche Ausstattungsbegriffe (z.B. „Sitzheizung", „Panoramadach") auf einer mobile.de-Detailseite gesucht und im Ergebnis angezeigt werden.</p>
<h4>So bedienst du es:</h4>
<ul>
<li><strong>Aktiv-Schalter (links)</strong>: Eintrag ein-/ausschalten. Inaktive werden ignoriert.</li>
<li><strong>Anzeigetext</strong>: Wie der Treffer im Ergebnisbereich erscheint (z.B. „Sitzheizung").</li>
<li><strong>Farbe</strong>: Hintergrundakzent im Ergebnis. Klick auf das Quadrat öffnet einen Color-Picker; alternativ Hex-Code (<code>#66ff66</code>) oder Schlüsselwort (<code>red</code>, <code>orange</code>).</li>
<li><strong>Nur Ausstattungsliste</strong>: Treffer werden <strong>nur</strong> in der strukturierten Ausstattungsliste / Tech-Daten gezählt. Beschreibungstext wird ignoriert. Empfohlen für sicherheitskritische Begriffe wie „Anhängerkupplung" oder Sound-Systeme.</li>
<li><strong>Wortteil-Suche</strong>: Erlaubt Treffer auch mitten in zusammengesetzten Wörtern (z.B. „heizung" findet „Standheizung"). Vorsicht: kann False-Positives erzeugen.</li>
<li><strong>Details [N]</strong> öffnet erweiterte Optionen mit den eigentlichen Suchbegriffen und Verboten (Komma-getrennt).</li>
<li><strong>Stern (☆/★)</strong>: Favorit markieren. Favoriten erscheinen oben (eigener Block mit Trenner) und im Suchergebnis auf der Fahrzeugseite zuerst.</li>
<li><strong>Listen-Reihenfolge</strong> (Tab Config): Modus <em>Manuell</em> + Bereich „Gesamte Ausstattungsliste“ oder „Favoriten“ aktiviert Drag&amp;Drop (⋮⋮) mit sichtbarer Zeilenbewegung. Modus <em>Alphabetisch</em>: Speichern sortiert nach Anzeigetext.</li>
<li><strong>Spaltenköpfe</strong> sortieren die Anzeige (bei manueller Reihenfolge deaktiviert).</li>
<li><strong>Ziehen</strong> (⋮⋮): ganze Zeile als Vorschau; Live-Platzhalter beim Ziehen.</li>
<li><strong>Filter</strong> „nur aktive“ / „nur Favoriten“ und <strong>Alle Einträge</strong> (Ein/Aus für alle Einträge im Tab) stehen in einer Zeile.</li>
<li><strong>Auf Standard zurücksetzen…</strong> steht dezent unten links im Footer (mit Rückfrage, per Rückgängig umkehrbar).</li>
<li><strong>Listen-Layout</strong> (Tab Config): Umschaltung zwischen diesem klassischen Grid und der Split-View (Liste + Editor).</li>
</ul>`],
    ["aus_split", `
<h4>Was macht das?</h4>
<p>Wie im klassischen Modus — Ausstattungsbegriffe für die mobile.de-Detailseite konfigurieren.</p>
<h4>Split-View:</h4>
<ul>
<li><strong>Liste links</strong>: Kompakte Zeilen (Aktiv, Favorit, Name, Farbe, Badges). Eintrag anklicken → Editor rechts.</li>
<li><strong>Editor rechts</strong>: Anzeigetext, Suchbegriffe und Verbote als <strong>Chips</strong> (Enter oder Komma zum Hinzufügen, × zum Entfernen).</li>
<li><strong>Duplizieren</strong> und <strong>Löschen</strong> oben im Editor-Kopf; darunter <strong>Preisgewicht</strong>, <strong>Farbe</strong>, <strong>Nur Ausstattungsliste</strong> und <strong>Wortteil-Suche</strong>.</li>
<li><strong>Sortierung</strong> über Dropdown in der Toolbar (bei manueller Reihenfolge deaktiviert).</li>
<li><strong>Filter</strong> inkl. „Mit Verboten“; Favoriten-Block und Drag&amp;Drop (⋮⋮) wie bisher.</li>
<li>Auf schmalen Bildschirmen: Editor als Sheet von unten („Fertig“ zum Schließen).</li>
<li>Layout umschalten: Tab <strong>Config</strong> → <strong>Listen-Layout</strong>.</li>
</ul>`],
    ["tech", `
<h4>Was macht das?</h4>
<p>Hier wählst du, welche technischen Datenfelder (aus dem mobile.de-Tech-Daten-Block) zusätzlich im Ergebnis angezeigt werden, z.B. „Erstzulassung" oder „Fahrzeugzustand".</p>
<h4>So bedienst du es:</h4>
<ul>
<li><strong>Aktiv-Schalter</strong> zum Ein-/Ausblenden.</li>
<li><strong>Begriff</strong>: Muss exakt mit dem <code>&lt;dt&gt;</code>-Label aus dem mobile.de-Tech-Daten-Block übereinstimmen (Groß-/Kleinschreibung egal).</li>
<li><strong>Suche</strong>, <strong>Alle Einträge</strong> (Ein/Aus für alle Tech-Einträge) und <strong>Spaltenköpfe</strong> wie auf der Ausstattungs-Seite. <strong>Auf Standard zurücksetzen…</strong> unten links im Footer. Bei bis zu 8 Einträgen blendet die Werkzeugleiste Suche, Filter und Sortierung aus.</li>
<li><strong>Listen-Reihenfolge</strong> (Tab Config): Bereich „Tech-Daten“ + Modus Manuell → Drag&amp;Drop; optional Reihenfolge auf der Fahrzeugseite übernehmen.</li>
<li><strong>Reihenfolge</strong> per Drag&amp;Drop (⋮⋮) mit Live-Vorschau in der Liste.</li>
<li><strong>Listen-Layout</strong> (Tab Config): optional Split-View (Liste + Editor).</li>
</ul>`],
    ["tech_split", `
<h4>Was macht das?</h4>
<p>Technische Datenfelder aus dem mobile.de-Tech-Block für die Ergebnisanzeige wählen.</p>
<h4>Split-View:</h4>
<ul>
<li><strong>Liste links</strong>: Aktiv-Schalter und gekürzter Begriff — Zeile anklicken für den Editor.</li>
<li><strong>Editor rechts</strong>: Begriff (exakt wie <code>&lt;dt&gt;</code>-Label), Löschen oben. Aktiv/inaktiv per Schalter in der Liste.</li>
<li><strong>Auf diesem Inserat verfügbar</strong>: Auf einer Fahrzeugseite legt ein Klick auf einen Vorschlag das Feld mit exaktem Label an.</li>
<li><strong>Sortierung</strong> per Dropdown; Drag&amp;Drop bei manueller Tech-Reihenfolge (Config).</li>
<li>Layout: Tab <strong>Config</strong> → <strong>Listen-Layout</strong>.</li>
</ul>`],
    ["merge", `
<h4>Was macht das?</h4>
<p>Mehrere getrennt gefundene Einträge mit gleichem Basis-Wort werden zu <strong>einer</strong> Zeile zusammengefasst. Beispiel: „Außenspiegel beheizbar", „Außenspiegel anklappbar", „Außenspiegel elektr. verstellbar" → eine Zeile <strong>Außenspiegel beheizbar, anklappbar, elektr. verstellbar</strong>.</p>
<h4>So bedienst du es:</h4>
<ul>
<li><strong>Aktiv-Schalter</strong>: Inaktive Gruppen werden beim Zusammenfassen auf der Fahrzeugseite ignoriert.</li>
<li><strong>Basis</strong>: Das gemeinsame Wort, nach dem gruppiert wird (z.B. <code>außenspiegel</code>). Klein- und Großschreibung egal.</li>
<li><strong>Reihenfolge</strong>: Komma-getrennte Liste der Modifizierer-Schlüsselwörter in der gewünschten Reihenfolge im zusammengefassten Eintrag (z.B. <code>elektr. verstellbar, beheizbar, anklappbar</code>). Ein Schlüsselwort greift, wenn es im Zusatz des Anzeige-Namens vorkommt (Groß/klein, Umlaute und Punkte egal). Treffer, die in keiner Reihenfolge auftauchen, kommen ans Ende. Vorschläge aus der Ausstattung und Treffer-Prüfung gibt es im Split-View.</li>
<li><strong>Spaltenköpfe</strong> zum Sortieren, <strong>Filter „nur aktive“</strong> und <strong>Alle Einträge</strong> (Ein/Aus) in einer Zeile wie bei Ausstattung. Speichern sortiert alphabetisch nach Basis. <strong>Auf Standard zurücksetzen…</strong> unten links im Footer. Bei bis zu 8 Einträgen blendet die Werkzeugleiste Suche, Filter und Sortierung aus.</li>
<li><strong>Listen-Layout</strong> (Tab Config): optional Split-View.</li>
</ul>`],
    ["merge_split", `
<h4>Was macht das?</h4>
<p>Merge-Gruppen fassen mehrere Treffer mit gleicher Basis zu einer Zeile zusammen.</p>
<h4>Split-View:</h4>
<ul>
<li><strong>Liste links</strong>: Aktiv, Basis (gekürzt), Badge mit Anzahl Modifier.</li>
<li><strong>Editor rechts</strong>: Basis-Feld; Modifier-Reihenfolge als <strong>Chips</strong>. Löschen oben, Aktiv per Schalter in der Liste.</li>
<li><strong>Aus Ausstattung</strong>: Vorschläge aus aktiven Einträgen im Reiter Ausstattung, die mit der Basis beginnen und noch keinen Chip haben — Klick übernimmt, <strong>Alle übernehmen</strong> fügt alle an. Eigene Begriffe gehen weiter per Enter/Komma.</li>
<li><strong>Sortieren</strong>: Chips am <strong>⠿</strong> ziehen. Die Reihenfolge bestimmt die Reihenfolge im zusammengefassten Eintrag.</li>
<li><strong>Markierung</strong>: grün umrandet = wirkt; orange = überflüssig, weil ein früherer Chip denselben Eintrag schon abdeckt (z. B. „klappbar“ nach „anklappbar“); gestrichelt = trifft keinen Eintrag. <strong>Unwirksame entfernen</strong> räumt beides auf.</li>
<li><strong>Beispiel</strong> zeigt mit echten Einträgen, was auf der Fahrzeugseite daraus wird.</li>
<li><strong>Sortierung</strong> per Dropdown in der Toolbar.</li>
<li>Layout: Tab <strong>Config</strong> → <strong>Listen-Layout</strong>.</li>
</ul>`],
    ["ie", `
<h4>Was macht das?</h4>
<p>Komplette Konfiguration als JSON sichern oder einspielen – praktisch zum Wechsel zwischen Browsern oder zum Verteilen einer Standardkonfiguration.</p>
<h4>So bedienst du es:</h4>
<ul>
<li><strong>Export aktualisieren</strong> generiert das aktuelle JSON. <strong>Kopieren</strong> legt es in die Zwischenablage; <strong>Herunterladen</strong> speichert eine Datei <code>mobilede-config-YYYY-MM-DD.json</code>.</li>
<li><strong>Import</strong>: JSON entweder per <strong>Drag&amp;Drop</strong> der Datei auf die Drop-Zone oder direkt in die Textarea einfügen. <strong>Importieren</strong> überschreibt die aktuelle Konfiguration; ein automatisches Backup wird vorher angelegt und kann per <strong>Rückgängig</strong> im Footer zurückgeholt werden.</li>
</ul>`],
    ["config", `
<h4>Was macht das?</h4>
<p>Hier schaltest du Zusatz-Features des Skripts global ein oder aus. Änderungen werden mit <strong>Speichern</strong> übernommen und greifen sofort – auch ohne Seiten-Reload.</p>
<h4>So bedienst du es:</h4>
<ul>
<li>Jede Karte beschreibt ein Feature und besitzt einen Toggle.</li>
<li><strong>Automodus:</strong> Aus = nur Treffer aus deiner Ausstattungs-Konfiguration (wie bisher). An = vollständige Liste aus Ausstattungsliste und strukturierter Beschreibung; Konfig-Treffer farbig, unbekannte Zeilen mit <strong>+ Konfig</strong> übernehmbar.</li>
<li>Beim Deaktivieren werden bereits aktive Manipulationen (z.B. die Maps-Verlinkung) auf der gerade geöffneten Detailseite optisch zurückgenommen.</li>
<li><strong>Listen-Reihenfolge:</strong> Alphabetisch vs. manuell (Drag&amp;Drop). Bereiche: Favoriten, gesamte Ausstattungsliste, Tech-Daten (mehrfach wählbar). Optional: Reihenfolge in den Ergebnisblöcken auf der Fahrzeugseite.</li>
<li><strong>Suchergebnis-Sortierung:</strong> Standard-Sortierung für die PKW-Suchergebnisseite (z.&nbsp;B. Preis aufsteigend). Beim Öffnen einer neuen Suche wird sie gesetzt; änderst du sie danach im Dropdown von mobile.de, bleibt deine Wahl bis zur nächsten Suche (auch nach Seiten-Reload). Auf der Suchergebnisseite öffnest du dieses Popup über das Tampermonkey-Menü.</li>
<li>Neue Features werden automatisch mit ihren Standardwerten ergänzt; bestehende Einstellungen bleiben erhalten.</li>
<li><strong>Defaults zurücksetzen</strong> für alle Feature-Flags: Footer neben <strong>Rückgängig</strong>.</li>
<li><strong>Listen-Layout:</strong> Schaltet die Tabs Ausstattung, Tech-Daten und Merge-Gruppen zwischen klassischem Grid und Split-View (Liste + Editor) um. Gilt nach <strong>Speichern</strong>.</li>
<li><strong>Bereiche:</strong> Links wählst du Allgemein, Listen &amp; Sortierung, Suchergebnisse, Preisbewertung und — wenn freigeschaltet — Debug.</li>
<li><strong>Preisbewertung:</strong> Vergleichsgruppe, Ausstattungs-Aufschlag, Preis-Stufen; Cache-Key-Details unter „Erweitert“. Die <strong>Gewichte</strong> pflegst du am Eintrag im Reiter <strong>Ausstattung</strong> (Feld „Preisgewicht“: leer = Standard, 0 = aus). Änderungen mit starker Auswirkung fragen per Warnung nach.</li>
<li><strong>Debug:</strong> 5× auf den Einleitungstext klicken blendet den Bereich ein, nochmal 5× blendet ihn aus und schaltet alle Debug-Ausgaben ab. Beim Öffnen ist er nur sichtbar, wenn ein Modul oder die Log-Cards an sind. Debug-Schalter wirken sofort und lassen offene Änderungen unberührt.</li>
</ul>`]
  ]);
  function oeffneKonfigPopup() {
    const popupPerfStart = pricePerfMarkStart();
    const existingOverlay = document.querySelector("#mobilede-config-overlay");
    if (existingOverlay) {
      if (existingOverlay.querySelector(".mc-popup")) return;
      existingOverlay.remove();
    }
    let aktuelleAusstattungsKonfig = JSON.parse(JSON.stringify(runtimeState.suchKonfigurationen));
    let aktuelleTechKonfigurationen = JSON.parse(JSON.stringify(runtimeState.techDataKonfigurationen));
    let aktuelleMergeGruppen = JSON.parse(JSON.stringify(runtimeState.mergeGruppenConfig));
    let aktuelleFeatureFlags = mergeConfigListUi(
      runtimeState.featureFlags || {},
      { ...featureFlagsDefault(), ...runtimeState.featureFlags || {} }
    );
    aktuelleFeatureFlags.listOrder = mergeListOrder(aktuelleFeatureFlags.listOrder);
    aktuelleFeatureFlags.srpSort = mergeSrpSort(aktuelleFeatureFlags.srpSort);
    aktuelleFeatureFlags.priceRating = mergePriceRating(aktuelleFeatureFlags.priceRating);
    aktuelleFeatureFlags.debug = mergeDebugConfig(aktuelleFeatureFlags.debug, aktuelleFeatureFlags);
    aktuelleFeatureFlags.priceRatingDebug = aktuelleFeatureFlags.debug.enabled && aktuelleFeatureFlags.debug.scopes.price === true;
    aktuelleFeatureFlags.priceRatingPerfDebug = aktuelleFeatureFlags.debug.enabled && aktuelleFeatureFlags.debug.scopes.perf === true;
    let baselineAus = JSON.parse(JSON.stringify(aktuelleAusstattungsKonfig));
    let baselineTech = JSON.parse(JSON.stringify(aktuelleTechKonfigurationen));
    let baselineMerge = JSON.parse(JSON.stringify(aktuelleMergeGruppen));
    let baselineFlags = JSON.parse(JSON.stringify(aktuelleFeatureFlags));
    function refreshSaveBaseline() {
      baselineAus = JSON.parse(JSON.stringify(aktuelleAusstattungsKonfig));
      baselineTech = JSON.parse(JSON.stringify(aktuelleTechKonfigurationen));
      baselineMerge = JSON.parse(JSON.stringify(aktuelleMergeGruppen));
      baselineFlags = JSON.parse(JSON.stringify(aktuelleFeatureFlags));
      baselineFlags.listOrder = mergeListOrder(baselineFlags.listOrder);
      baselineFlags.srpSort = mergeSrpSort(baselineFlags.srpSort);
      baselineFlags.priceRating = mergePriceRating(baselineFlags.priceRating);
      baselineFlags.configListUi = getConfigListUi(baselineFlags);
    }
    function syncDebugFromStorage() {
      const stored = ladeFeatureFlags();
      [aktuelleFeatureFlags, baselineFlags].forEach((target) => {
        target.debug = JSON.parse(JSON.stringify(stored.debug));
        target.priceRatingDebug = stored.priceRatingDebug;
        target.priceRatingPerfDebug = stored.priceRatingPerfDebug;
      });
    }
    let dirty = false;
    let saveBtnRef = null;
    let activeTabIndex = 0;
    const undoStack = [];
    let expandedAusstattungIndex = null;
    let selectedAusIndex = null;
    let selectedTechIndex = null;
    let selectedMergeIndex = null;
    const konfigHelpPanels = {};
    const helpExpandedByTab = { aus: false, tech: false, merge: false, ie: false, config: false };
    const SCRIPT_UI_VERSION = "2.16.59";
    let ausSort = { key: "config", dir: "asc" };
    let techSort = { key: "config", dir: "asc" };
    let mergeSort = { key: "config", dir: "asc" };
    const prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function syncSaveBtn() {
      if (!saveBtnRef) return;
      saveBtnRef.disabled = !dirty;
      saveBtnRef.classList.toggle("mc-btn--save-idle", !dirty);
      if (dirty) {
        saveBtnRef.textContent = "Speichern";
      } else if (saveBtnRef.textContent !== "✔ Gespeichert") {
        saveBtnRef.textContent = "Speichern";
      }
    }
    function recomputeDirty() {
      dirty = collectPendingChanges().length > 0;
      syncSaveBtn();
    }
    function markDirty() {
      recomputeDirty();
    }
    function arrayChangeSummary(before, after) {
      const list = (arr) => [...arr || []].map((s) => String(s).trim()).filter(Boolean);
      const b = list(before);
      const a = list(after);
      if (JSON.stringify(b) === JSON.stringify(a)) return null;
      const bSet = new Set(b.map(cleanText));
      const aSet = new Set(a.map(cleanText));
      const added = [...aSet].filter((x) => !bSet.has(x)).length;
      const removed = [...bSet].filter((x) => !aSet.has(x)).length;
      if (added === 0 && removed === 0) {
        return [...b].sort().join("\0") === [...a].sort().join("\0") ? "Reihenfolge" : "geändert";
      }
      const parts = [];
      if (added > 0) parts.push("+" + added);
      if (removed > 0) parts.push("−" + removed);
      return parts.join(" / ");
    }
    function renameAndCountLines(baseline, current, field) {
      const lines = [];
      const names = (list) => list.map((i) => String(i[field] || "").trim());
      const before = names(baseline);
      const after = names(current);
      const gone = before.filter((n) => !after.includes(n));
      after.filter((n) => n && !before.includes(n)).forEach((n) => {
        const old = gone.find((o) => cleanText(o) === cleanText(n));
        if (old) lines.push("✎ " + old + " → " + n);
      });
      if (baseline.length !== current.length) {
        lines.push("Anzahl Einträge: " + baseline.length + " → " + current.length);
      }
      return lines;
    }
    function orderChangedByKey(baseline, current, keyFn) {
      const bKeys = baseline.map(keyFn);
      const cKeys = current.map(keyFn);
      if (bKeys.length !== cKeys.length) return false;
      const bSorted = [...bKeys].sort().join("\0");
      const cSorted = [...cKeys].sort().join("\0");
      if (bSorted !== cSorted) return false;
      return bKeys.join("\0") !== cKeys.join("\0");
    }
    function diffAusstattungLists(baseline, current, sectionLabel) {
      const lines = [];
      const keyFn = (item) => cleanText(item.anzeige || "");
      const baseMap = new Map();
      baseline.forEach((item) => {
        const k = keyFn(item);
        if (k) baseMap.set(k, item);
      });
      const curMap = new Map();
      current.forEach((item) => {
        const k = keyFn(item);
        if (k) curMap.set(k, item);
      });
      curMap.forEach((item, k) => {
        if (!baseMap.has(k)) {
          lines.push("+ Neu (Ausstattung): " + (item.anzeige || k).trim());
        }
      });
      baseMap.forEach((item, k) => {
        if (!curMap.has(k)) {
          lines.push("− Entfernt (Ausstattung): " + (item.anzeige || k).trim());
        }
      });
      curMap.forEach((after, k) => {
        const before = baseMap.get(k);
        if (!before) return;
        const name = (after.anzeige || before.anzeige || k).trim();
        if (!!before.aktiv !== !!after.aktiv) {
          lines.push("✎ " + name + ": aktiv " + (before.aktiv ? "Aktiv" : "Aus") + " → " + (after.aktiv ? "Aktiv" : "Aus"));
        }
        if ((before.farbe || "") !== (after.farbe || "")) {
          lines.push("✎ " + name + ": Farbe geändert");
        }
        if (!!before.favorit !== !!after.favorit) {
          lines.push("✎ " + name + ": Favorit " + (before.favorit ? "ja" : "nein") + " → " + (after.favorit ? "ja" : "nein"));
        }
        if (!!before.nurInFeatures !== !!after.nurInFeatures) {
          lines.push("✎ " + name + ": nur in Feature-Liste " + (before.nurInFeatures ? "an" : "aus") + " → " + (after.nurInFeatures ? "an" : "aus"));
        }
        if (!!before.compound !== !!after.compound) {
          lines.push("✎ " + name + ": Substring-Match " + (before.compound ? "an" : "aus") + " → " + (after.compound ? "an" : "aus"));
        }
        const bSum = arrayChangeSummary(before.begriffe, after.begriffe);
        if (bSum) lines.push("✎ " + name + ": Suchbegriffe (" + bSum + ")");
        const vSum = arrayChangeSummary(before.verboten, after.verboten);
        if (vSum) lines.push("✎ " + name + ": Verbotene Wörter (" + vSum + ")");
        const wFmt = (w) => typeof w === "number" ? w + " Pkt." : "Standard";
        const wB = typeof before.preisGewicht === "number" ? before.preisGewicht : null;
        const wA = typeof after.preisGewicht === "number" ? after.preisGewicht : null;
        if (wB !== wA) {
          lines.push("✎ " + name + ": Preis-Gewicht " + wFmt(wB) + " → " + wFmt(wA));
        }
      });
      if (orderChangedByKey(baseline, current, keyFn)) {
        lines.push("Reihenfolge in " + sectionLabel + " geändert");
      }
      const extra = renameAndCountLines(baseline, current, "anzeige");
      lines.push(...extra.filter((l) => !l.startsWith("Anzahl") || !lines.some((x) => /^[+−] /.test(x))));
      return lines;
    }
    function diffTechLists(baseline, current) {
      const lines = [];
      const keyFn = (item) => cleanText(item.begriff || "");
      const baseMap = new Map();
      baseline.forEach((item) => {
        const k = keyFn(item);
        if (k) baseMap.set(k, item);
      });
      const curMap = new Map();
      current.forEach((item) => {
        const k = keyFn(item);
        if (k) curMap.set(k, item);
      });
      curMap.forEach((item, k) => {
        if (!baseMap.has(k)) lines.push("+ Neu (Tech): " + (item.begriff || k).trim());
      });
      baseMap.forEach((item, k) => {
        if (!curMap.has(k)) lines.push("− Entfernt (Tech): " + (item.begriff || k).trim());
      });
      curMap.forEach((after, k) => {
        const before = baseMap.get(k);
        if (!before) return;
        const name = (after.begriff || before.begriff || k).trim();
        if (!!before.aktiv !== !!after.aktiv) {
          lines.push("✎ " + name + ": aktiv " + (before.aktiv ? "Aktiv" : "Aus") + " → " + (after.aktiv ? "Aktiv" : "Aus"));
        }
      });
      if (orderChangedByKey(baseline, current, keyFn)) {
        lines.push("Reihenfolge in Tech-Daten geändert");
      }
      const extra = renameAndCountLines(baseline, current, "begriff");
      lines.push(...extra.filter((l) => !l.startsWith("Anzahl") || !lines.some((x) => /^[+−] /.test(x))));
      return lines;
    }
    function diffMergeLists(baseline, current) {
      const lines = [];
      const keyFn = (item) => cleanText(item.basis || "");
      const baseMap = new Map();
      baseline.forEach((item) => {
        const k = keyFn(item);
        if (k) baseMap.set(k, item);
      });
      const curMap = new Map();
      current.forEach((item) => {
        const k = keyFn(item);
        if (k) curMap.set(k, item);
      });
      curMap.forEach((item, k) => {
        if (!baseMap.has(k)) lines.push("+ Neu (Merge): " + (item.basis || k).trim());
      });
      baseMap.forEach((item, k) => {
        if (!curMap.has(k)) lines.push("− Entfernt (Merge): " + (item.basis || k).trim());
      });
      curMap.forEach((after, k) => {
        const before = baseMap.get(k);
        if (!before) return;
        const name = (after.basis || before.basis || k).trim();
        if (!!before.aktiv !== !!after.aktiv) {
          lines.push("✎ " + name + ": aktiv " + (before.aktiv ? "Aktiv" : "Aus") + " → " + (after.aktiv ? "Aktiv" : "Aus"));
        }
        const oSum = arrayChangeSummary(before.order, after.order);
        if (oSum) lines.push("✎ " + name + ": Merge-Reihenfolge (" + oSum + ")");
      });
      if (orderChangedByKey(baseline, current, keyFn)) {
        lines.push("Reihenfolge in Merge-Gruppen geändert");
      }
      const extra = renameAndCountLines(baseline, current, "basis");
      lines.push(...extra.filter((l) => !l.startsWith("Anzahl") || !lines.some((x) => /^[+−] /.test(x))));
      return lines;
    }
    function diffListOrder(baseline, current) {
      const lines = [];
      const b = mergeListOrder(baseline && baseline.listOrder);
      const c = mergeListOrder(current && current.listOrder);
      if (b.mode !== c.mode) {
        lines.push("Listen-Reihenfolge: Modus " + (b.mode === "manual" ? "manuell" : "alphabetisch") + " → " + (c.mode === "manual" ? "manuell" : "alphabetisch"));
      }
      const scopeLabels = {
        ausstattungFavorites: "Favoriten",
        ausstattung: "Ausstattungsliste",
        tech: "Tech-Daten"
      };
      Object.keys(scopeLabels).forEach((k) => {
        if (!!b.scopes[k] !== !!c.scopes[k]) {
          lines.push("Listen-Reihenfolge: " + scopeLabels[k] + " manuell " + (c.scopes[k] ? "an" : "aus"));
        }
      });
      if (!!b.applyToVehicleResults !== !!c.applyToVehicleResults) {
        lines.push("Listen-Reihenfolge: Fahrzeugseite " + (c.applyToVehicleResults ? "übernimmt Reihenfolge" : "alphabetisch/Favoriten"));
      }
      return lines;
    }
    function srpSortLabel(flags) {
      return findSrpSortOption(getSrpSort(flags).sortId).label;
    }
    function diffSrpSort(baseline, current) {
      const lines = [];
      const b = getSrpSort(baseline);
      const c = getSrpSort(current);
      if (!!b.enabled !== !!c.enabled) {
        lines.push("Suchergebnis-Sortierung: " + (c.enabled ? "an" : "aus"));
      }
      if (b.enabled && c.enabled && b.sortId !== c.sortId) {
        lines.push("Suchergebnis-Sortierung: " + srpSortLabel(baseline) + " → " + srpSortLabel(current));
      }
      return lines;
    }
    function diffPriceRating(baseline, current) {
      const lines = [];
      const b = getPriceRating(baseline);
      const c = getPriceRating(current);
      if (!!b.enabled !== !!c.enabled) {
        lines.push("Preisbewertung gesamt: " + (c.enabled ? "an" : "aus"));
      }
      if (!!b.enabledVip !== !!c.enabledVip) {
        lines.push("Preisbewertung VIP: " + (c.enabledVip ? "an" : "aus"));
      }
      if (!!b.enabledSrp !== !!c.enabledSrp) {
        lines.push("Preisbewertung SRP: " + (c.enabledSrp ? "an" : "aus"));
      }
      if (!!b.mobileFallback !== !!c.mobileFallback) {
        lines.push("Preisbewertung mobile-Fallback: " + (c.mobileFallback ? "an" : "aus"));
      }
      if (!!b.useModelRange !== !!c.useModelRange) {
        lines.push("Preisbewertung Baureihe-Filter: " + (c.useModelRange ? "an" : "aus"));
      }
      if (!!b.keyUseMileage !== !!c.keyUseMileage) {
        lines.push("Preisbewertung Cache-Key km: " + (c.keyUseMileage ? "an" : "aus"));
      }
      if (!!b.keyUseYear !== !!c.keyUseYear) {
        lines.push("Preisbewertung Cache-Key EZ: " + (c.keyUseYear ? "an" : "aus"));
      }
      if (!!b.keyUsePower !== !!c.keyUsePower) {
        lines.push("Preisbewertung Cache-Key Leistung: " + (c.keyUsePower ? "an" : "aus"));
      }
      if (b.keyKmBucket !== c.keyKmBucket) {
        lines.push("Preisbewertung Cache-Key km-Schritt: " + b.keyKmBucket + " → " + c.keyKmBucket);
      }
      if (b.keyYearBucket !== c.keyYearBucket) {
        lines.push("Preisbewertung Cache-Key EZ-Schritt: " + b.keyYearBucket + " → " + c.keyYearBucket);
      }
      if (b.keyPowerBucket !== c.keyPowerBucket) {
        lines.push("Preisbewertung Cache-Key kW-Schritt: " + b.keyPowerBucket + " → " + c.keyPowerBucket);
      }
      if (b.minComparables !== c.minComparables) {
        lines.push("Preisbewertung min. Vergleiche: " + b.minComparables + " → " + c.minComparables);
      }
      if (b.aufschlagModus !== c.aufschlagModus) {
        const name = (m) => m === "euro" ? "€ je Punkt" : "% vom Basispreis";
        lines.push("Preisbewertung Aufschlag: " + name(b.aufschlagModus) + " → " + name(c.aufschlagModus));
      }
      if (b.punktZuProzent !== c.punktZuProzent) {
        lines.push("Preisbewertung %/Punkt: " + Math.round(b.punktZuProzent * 1e3) / 10 + " → " + Math.round(c.punktZuProzent * 1e3) / 10);
      }
      if (b.punktZuEuro !== c.punktZuEuro) {
        lines.push("Preisbewertung €/Punkt: " + b.punktZuEuro + " → " + c.punktZuEuro);
      }
      if (b.maxAdjustPct !== c.maxAdjustPct) {
        lines.push("Preisbewertung max. Korrektur: " + Math.round(b.maxAdjustPct * 100) + "% → " + Math.round(c.maxAdjustPct * 100) + "%");
      }
      if (b.kmToleranceAbs !== c.kmToleranceAbs) {
        lines.push("Preisbewertung km-Toleranz (± km): " + b.kmToleranceAbs + " → " + c.kmToleranceAbs);
      }
      if (b.yearTolerance !== c.yearTolerance) {
        lines.push("Preisbewertung EZ-Toleranz (± Jahre): " + b.yearTolerance + " → " + c.yearTolerance);
      }
      if (b.powerToleranceKw !== c.powerToleranceKw) {
        lines.push("Preisbewertung Leistung-Toleranz (± kW): " + b.powerToleranceKw + " → " + c.powerToleranceKw);
      }
      if (!!b.onlyFavoriteWeights !== !!c.onlyFavoriteWeights) {
        lines.push("Preisbewertung nur Favoriten-Gewichte: " + (c.onlyFavoriteWeights ? "an" : "aus"));
      }
      b.thresholds.forEach((bt, i) => {
        const ct = c.thresholds[i];
        if (!ct || bt.maxPct === ct.maxPct) return;
        const fmt = (v) => v === Infinity ? "∞" : Math.round(v * 100) + "%";
        lines.push("Preisbewertung Schwelle „" + PRICE_RATING_LEVELS[i].label + "“: " + fmt(bt.maxPct) + " → " + fmt(ct.maxPct));
      });
      return lines;
    }
    function diffFeatureFlags(baseline, current) {
      const lines = diffListOrder(baseline, current);
      lines.push(...diffSrpSort(baseline, current));
      lines.push(...diffPriceRating(baseline, current));
      if (getConfigListUi(baseline) !== getConfigListUi(current)) {
        const labels = { classic: "Klassisch", split: "Split-View" };
        lines.push("Listen-Layout: " + labels[getConfigListUi(baseline)] + " → " + labels[getConfigListUi(current)]);
      }
      FEATURE_FLAG_DEFINITIONS.forEach((def) => {
        const bOn = baseline[def.key] !== false;
        const cOn = current[def.key] !== false;
        if (bOn !== cOn) {
          lines.push(def.title + ": " + (bOn ? "Aktiv" : "Aus") + " → " + (cOn ? "Aktiv" : "Aus"));
        }
      });
      return lines;
    }
    function collectPendingChanges() {
      const lines = [];
      lines.push(...diffAusstattungLists(baselineAus, aktuelleAusstattungsKonfig, "Ausstattung"));
      lines.push(...diffTechLists(baselineTech, aktuelleTechKonfigurationen));
      lines.push(...diffMergeLists(baselineMerge, aktuelleMergeGruppen));
      lines.push(...diffFeatureFlags(baselineFlags, aktuelleFeatureFlags));
      return lines;
    }
    function injectStyles() {
      if (document.getElementById("mobilede-config-style")) return;
      const st = document.createElement("style");
      st.id = "mobilede-config-style";
      st.textContent = `
#mobilede-config-overlay.mc-overlay-root{
  position:fixed;inset:0;z-index:${POPUP_OVERLAY_Z_INDEX};
  --mc-bg:#1a1b20;--mc-surface:#25262c;--mc-elevated:#32333a;--mc-border:#4a4b55;
  --mc-text:#f2f3f5;--mc-muted:#aeb0ba;--mc-accent:#2196f3;--mc-danger:#e57373;
  --mc-warn:#ffb74d;--mc-ok:#81c784;--mc-radius:10px;
  --mc-bg-soft:rgba(255,255,255,.07);
  backdrop-filter:blur(4px);
  -webkit-backdrop-filter:blur(4px);
}
.mc-popup{
  box-sizing:border-box;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;
  color:var(--mc-text);background:var(--mc-surface);border-radius:var(--mc-radius);
  width:100%;max-width:920px;height:88vh;max-height:calc(100vh - 32px);display:flex;flex-direction:column;
  min-height:0;box-shadow:0 18px 50px rgba(0,0,0,.55);outline:none;
}
.mc-popup.mc-popup--config-split{max-width:1040px;}
.mc-popup--config-split .mc-popup__scroll{display:flex;flex-direction:column;min-height:0;}
.mc-popup--config-split .mc-panel--split-host.mc-panel--active{
  flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column;gap:8px;
}
.mc-config-split-root{
  display:flex;flex-direction:column;flex:1;min-height:0;min-width:0;overflow:hidden;
}
/* Klassisch: Split-Shell nicht nur [hidden] — sonst bleiben leere Liste+Editor-Kästen sichtbar */
.mc-panel:not(.mc-panel--split-host) > .mc-config-split-root{
  display:none!important;height:0!important;min-height:0!important;margin:0!important;padding:0!important;border:none!important;overflow:hidden!important;
}
.mc-panel.mc-panel--split-host > .mc-aus-list-scroll,
.mc-panel.mc-panel--split-host > .mc-tech-list-scroll,
.mc-panel.mc-panel--split-host > .mc-merge-list-scroll{
  display:none!important;
}
.mc-config-split{
  display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:12px;
  flex:1;min-height:0;min-width:0;align-items:start;
}
.mc-config-split__list-scroll{
  overflow-y:auto;overflow-x:hidden;min-height:0;max-height:100%;
  -webkit-overflow-scrolling:touch;border:1px solid var(--mc-border);border-radius:10px;
  background:rgba(0,0,0,.08);padding:8px;
}
.mc-config-split__list{
  display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));
  gap:6px;align-content:start;
}
.mc-config-split__list > .mc-section-head,
.mc-config-split__list > .mc-section-divider,
.mc-config-split__list > .mc-empty-state{grid-column:1/-1;}
.mc-config-split__editor{
  position:sticky;top:0;align-self:start;max-height:100%;overflow-y:auto;
  padding:12px;border-radius:10px;box-sizing:border-box;
  background:rgba(0,0,0,.12);border:1px solid var(--mc-border);
}
.mc-config-split__editor-placeholder{color:var(--mc-muted);font-size:13px;line-height:1.45;padding:8px 4px;}
.mc-config-split__editor-title{font-size:12px;font-weight:600;color:var(--mc-muted);margin:0 0 10px;text-transform:uppercase;letter-spacing:.04em;}
.mc-config-split__editor-fields{display:flex;flex-direction:column;gap:12px;}
.mc-config-split__editor-field{display:flex;flex-direction:column;gap:5px;}
.mc-config-split__editor-footer{
  margin-top:4px;padding-top:12px;
  display:flex;flex-direction:column;gap:10px;
}
.mc-config-split__editor-color-row{
  display:flex;align-items:center;gap:8px;
}
.mc-config-split__editor-color-row .mc-color-row{flex:1;min-width:0;display:flex;align-items:center;gap:8px;}
.mc-config-split__editor-color-row .mc-color-hex-input{flex:1;min-width:0;}
.mc-config-split__editor-color-row .mc-color-native-hidden{
  position:absolute;width:0;height:0;opacity:0;pointer-events:none;padding:0;border:0;
}
.mc-config-split__editor-color-swatch{
  width:38px;height:38px;min-width:38px;flex-shrink:0;border-radius:8px;
  border:none;padding:0;cursor:pointer;
}
.mc-config-split__editor-options{
  display:flex;flex-direction:column;gap:0;
  border:1px solid var(--mc-border);border-radius:8px;background:rgba(0,0,0,.1);overflow:hidden;
}
.mc-config-split__editor-check{
  display:flex;align-items:flex-start;gap:10px;padding:10px 12px;
  font-size:13px;line-height:1.35;cursor:pointer;user-select:none;
  border-bottom:1px solid var(--mc-border);
}
.mc-config-split__editor-check:last-child{border-bottom:none;}
.mc-config-split__editor-check:hover{background:rgba(255,255,255,.03);}
.mc-config-split__editor-check input[type=checkbox]{
  margin:2px 0 0;flex-shrink:0;accent-color:var(--mc-accent);width:15px;height:15px;
}
.mc-config-split__editor-check-text{flex:1;min-width:0;}
.mc-config-split__editor-check-title{display:block;color:var(--mc-text);font-weight:500;}
.mc-config-split__editor-check-hint{display:block;font-size:11px;color:var(--mc-muted);margin-top:2px;line-height:1.35;}
.mc-config-split__editor-actions{
  display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;
  padding-top:10px;border-top:1px dashed var(--mc-border);margin-top:2px;
}
.mc-config-split__editor-head{
  position:sticky;top:-12px;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:8px;
  margin:-12px -12px 12px;padding:10px 12px;border-bottom:1px solid var(--mc-border);
  background:linear-gradient(rgba(0,0,0,.12),rgba(0,0,0,.12)),var(--mc-surface);border-radius:10px 10px 0 0;
}
.mc-config-split__editor-head .mc-config-split__editor-title{margin:0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.mc-config-split__editor-head .mc-config-split__editor-actions{padding-top:0;border-top:none;margin-top:0;flex-wrap:nowrap;}
.mc-config-split__editor-head .mc-btn{padding:4px 10px;font-size:12px;}
.mc-config-split__list-item.mc-card{
  display:flex;flex-direction:row;flex-wrap:wrap;align-items:center;
  gap:6px;padding:6px 8px;margin:0;min-height:0;cursor:pointer;
  border:1px solid var(--mc-border);background:var(--mc-elevated);border-radius:8px;
  box-sizing:border-box;
}
.mc-config-split__list-item.mc-card:hover{background:rgba(255,255,255,.04);}
.mc-config-split__list-item--selected.mc-card{
  border-left:3px solid var(--mc-accent);padding-left:6px;
  background:rgba(33,150,243,.1);box-shadow:inset 0 0 0 1px rgba(33,150,243,.15);
}
.mc-config-split__list-item--inactive{opacity:.55;}
.mc-config-split__list-item-controls{
  display:flex;align-items:center;gap:4px;flex-shrink:0;
}
.mc-config-split__list-item-main{
  display:flex;align-items:center;gap:6px;flex:1;min-width:0;
}
.mc-config-split__list-item-label{
  flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-size:13px;line-height:1.25;
}
.mc-config-split__list-item-meta{
  display:flex;align-items:center;gap:4px;flex-shrink:0;flex-wrap:wrap;
}
.mc-config-split__list-item-badges{display:flex;flex-wrap:wrap;gap:3px;}
.mc-config-split__badge{font-size:10px;padding:2px 5px;border-radius:4px;background:rgba(255,255,255,.08);color:var(--mc-muted);white-space:nowrap;}
.mc-config-split__color-dot{width:12px;height:12px;border-radius:3px;flex-shrink:0;border:1px solid rgba(255,255,255,.2);}
.mc-config-split__warn{font-size:13px;color:var(--mc-warn);flex-shrink:0;line-height:1;}
.mc-config-split__list-item .mc-drag-handle{width:22px;min-width:22px;font-size:11px;padding:0;}
.mc-drag-spacer{width:26px;min-width:26px;flex-shrink:0;}
.mc-card__main-row--aus > .mc-drag-spacer{box-sizing:border-box;}
.mc-config-split__list-item .mc-fav-btn{width:30px;height:30px;min-width:30px;font-size:15px;}
.mc-config-split__list-item .mc-toggle-wrap{min-height:0;}
.mc-config-split--tech .mc-config-split__list,
.mc-config-split--merge .mc-config-split__list{grid-template-columns:1fr;}
.mc-chip-input{
  display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 8px;min-height:38px;
  border:1px solid var(--mc-border);border-radius:8px;background:var(--mc-elevated);
}
.mc-chip-input input{
  flex:1;min-width:80px;border:none;background:transparent;color:var(--mc-text);
  font-size:13px;padding:4px 2px;outline:none;
}
.mc-chip{
  display:inline-flex;align-items:center;gap:2px;font-size:12px;padding:2px 4px 2px 8px;border-radius:6px;
  background:var(--mc-elevated);border:1px solid var(--mc-border);color:var(--mc-text);
  max-width:100%;
}
.mc-chip__text{
  cursor:text;padding:2px 0;border-radius:3px;outline:none;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:min(200px,100%);
}
.mc-chip__text:hover{background:rgba(255,255,255,.06);}
.mc-chip__edit{
  border:1px solid var(--mc-accent);background:var(--mc-surface);color:var(--mc-text);
  font-size:12px;padding:2px 6px;border-radius:4px;min-width:72px;max-width:min(200px,100%);
  box-sizing:border-box;
}
.mc-chip--warn{border-color:rgba(255,152,0,.45);background:rgba(255,152,0,.12);}
.mc-chip--dup{border-color:var(--mc-danger);background:rgba(229,57,53,.15);}
.mc-chip__x{border:none;background:transparent;color:var(--mc-muted);cursor:pointer;padding:0 2px;font-size:14px;line-height:1;}
.mc-chip__x:hover{color:var(--mc-text);}
.mc-config-split__sheet-backdrop{
  display:none;position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:8;
}
.mc-config-split__sheet-backdrop--open{display:block;}
.mc-config-split__sheet{
  display:none;position:fixed;left:0;right:0;bottom:0;max-height:80vh;z-index:9;
  background:var(--mc-surface);border-top:1px solid var(--mc-border);border-radius:12px 12px 0 0;
  flex-direction:column;box-shadow:0 -8px 32px rgba(0,0,0,.45);
}
.mc-config-split__sheet--open{display:flex;}
.mc-config-split__sheet-head{display:flex;justify-content:flex-end;padding:8px 12px;border-bottom:1px solid var(--mc-border);}
.mc-config-split__sheet-body{overflow-y:auto;padding:12px 16px 20px;flex:1;min-height:0;}
.mc-toolbar-sort{display:flex;align-items:center;gap:6px;}
.mc-toolbar-sort label{
  font-size:10px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;
  color:var(--mc-muted);white-space:nowrap;min-width:4.5rem;
}
.mc-toolbar-sort select{
  border:1px solid var(--mc-border);background:var(--mc-elevated);color:var(--mc-text);
  border-radius:8px;font-size:12px;padding:6px 8px;min-height:32px;
}
.mc-toolbar-split-only{display:none;}
.mc-popup--config-split .mc-toolbar-split-only{display:flex;}
.mc-popup--config-split .mc-toolbar-classic-only{display:none;}
@media(max-width:719px){
  .mc-config-split{
grid-template-columns:1fr;
grid-template-rows:minmax(140px,1fr) auto;
  }
  .mc-config-split__list{grid-template-columns:1fr;}
  .mc-config-split__editor{position:relative;max-height:min(45vh,320px);}
}
@media(max-width:559px){
  .mc-config-split .mc-config-split__editor{display:none;}
  .mc-config-split{grid-template-rows:1fr;}
}
.mc-popup__head{
  position:sticky;top:0;z-index:4;background:var(--mc-surface);
  border-bottom:1px solid var(--mc-border);padding:14px 16px 0;
}
.mc-popup__head-row{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:8px;}
.mc-popup__title{margin:0;font-size:19px;font-weight:600;line-height:1.2;}
.mc-popup__ver{font-size:11px;color:var(--mc-muted);font-weight:400;margin-top:2px;}
.mc-btn{
  appearance:none;border:1px solid var(--mc-border);background:var(--mc-elevated);color:var(--mc-text);
  border-radius:8px;padding:7px 12px;font-size:13px;cursor:pointer;line-height:1.2;display:inline-flex;align-items:center;gap:6px;
}
.mc-btn:disabled{opacity:.45;cursor:not-allowed;}
.mc-btn:hover:not(:disabled){filter:brightness(1.06);}
.mc-btn--primary{background:#1976d2;border-color:#1976d2;color:#fff;}
.mc-btn--ghost{background:transparent;border-color:var(--mc-border);}
.mc-btn--danger{background:rgba(229,115,115,.15);border-color:#c62828;color:#ffcdd2;}
.mc-btn--toggle-active{background:rgba(25,118,210,.2);border-color:#1976d2;color:#d3e7ff;}
.mc-btn--action-dup:hover:not(:disabled){
  filter:none;background:rgba(33,150,243,.2);border-color:#2196f3;color:#90caf9;
}
.mc-btn--action-del:hover:not(:disabled){
  filter:none;background:rgba(229,57,53,.2);border-color:#c62828;color:#ffcdd2;
}
.mc-btn--action-prem:hover:not(:disabled){
  filter:none;opacity:1;background:rgba(229,57,53,.2);border-color:#c62828;color:#ffcdd2;
}
.mc-btn--action-clearw:hover:not(:disabled){
  filter:none;background:rgba(229,57,53,.2);border-color:#c62828;color:#ffcdd2;
}
.mc-icon-btn{background:transparent;border:none;color:var(--mc-muted);padding:6px;cursor:pointer;border-radius:8px;line-height:0;}
.mc-icon-btn:hover{color:#fff;background:var(--mc-elevated);}
/* overflow-x:auto laesst den Browser auch senkrecht clippen (sichtbares
   overflow-y wird dadurch zu auto). Die 4px Innenabstand geben dem Fokusring
   der Tabs Platz, die negativen Aussenabstaende halten die Tabs trotzdem am
   bisherigen Platz. */
.mc-tabs-strip{
  display:flex;flex-wrap:nowrap;gap:6px;margin:6px -4px 0;padding:4px 4px 10px;
  overflow-x:auto;-webkit-overflow-scrolling:touch;
}
@media(max-width:699px){.mc-tabs-strip{scrollbar-width:thin}}
.mc-tab{
  flex-shrink:0;border:1px solid var(--mc-border);background:var(--mc-elevated);color:var(--mc-muted);
  border-radius:999px;padding:6px 12px;font-size:13px;cursor:pointer;white-space:nowrap;
}
.mc-tab:focus{outline:2px solid var(--mc-accent);outline-offset:2px;}
.mc-tab--active{border-color:#5c6bc0;background:#30334a;color:#fff;}
.mc-tab--config{margin-left:auto;}
.mc-tab-badge{opacity:.85;font-size:12px;margin-left:4px;}
.mc-popup__scroll{flex:1;min-height:0;overflow-y:auto;padding:12px 16px 8px;}
.mc-panel{display:none;flex-direction:column;min-height:0;gap:8px;}
.mc-panel--active{display:flex;}
.mc-toolbar{display:flex;flex-direction:column;align-items:stretch;gap:10px;margin-bottom:4px;padding:12px;
  background:rgba(0,0,0,.12);border:1px solid var(--mc-border);border-radius:10px;}
.mc-toolbar--minimal{padding:8px 12px;gap:0;}
.mc-toolbar-meta{font-size:11px;color:var(--mc-muted);width:100%;}
.mc-toolbar-stats{font-size:12px;color:var(--mc-text);width:100%;line-height:1.35;}
.mc-toolbar-hint{font-size:11px;color:var(--mc-muted);width:100%;line-height:1.35;margin-top:2px;}
.mc-toolbar-help-slot{margin-left:auto;display:flex;align-items:center;flex-shrink:0;align-self:center;}
.mc-toolbar__row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;width:100%;}
.mc-toolbar__row--search{display:flex;align-items:center;gap:8px;}
.mc-toolbar__row--search .mc-toolbar-zone--search{flex:1;min-width:0;}
.mc-toolbar__row--meta{align-items:flex-end;justify-content:space-between;gap:12px;}
.mc-toolbar-meta-col{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;}
.mc-toolbar-meta-col .mc-toolbar-stats,.mc-toolbar-meta-col .mc-toolbar-hint{width:100%;}
.mc-toolbar__row--meta > .mc-btn--primary{flex-shrink:0;align-self:flex-end;}
.mc-toolbar__row--controls{align-items:center;gap:12px;}
.mc-toolbar__row--controls .mc-toolbar-zone--anzeige{flex:1 1 auto;min-width:0;}
.mc-toolbar__row--controls .mc-toolbar-zone--bulk{flex:0 0 auto;}
.mc-toolbar__row--controls .mc-toolbar-zone--bulk:first-child:last-child{margin-left:auto;}
.mc-toolbar-zone{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0;}
.mc-toolbar-zone--stack{flex-direction:column;align-items:flex-start;gap:6px;}
.mc-toolbar-zone__label{
  font-size:10px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;
  color:var(--mc-muted);flex-shrink:0;min-width:4.5rem;
}
.mc-toolbar-zone__body{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0;flex:1;}
.mc-toolbar-zone--stack .mc-toolbar-zone__body{width:100%;}
.mc-btn-group{display:inline-flex;align-items:stretch;}
.mc-btn-group .mc-btn{border-radius:0;margin:0;}
.mc-btn-group .mc-btn:first-child{border-top-left-radius:8px;border-bottom-left-radius:8px;}
.mc-btn-group .mc-btn:last-child{border-top-right-radius:8px;border-bottom-right-radius:8px;}
.mc-btn-group .mc-btn + .mc-btn{margin-left:-1px;}
.mc-foot-sep{
  display:inline-block;width:1px;height:24px;background:var(--mc-border);margin:0 4px;flex-shrink:0;
}
.mc-foot-reset{display:none;}
.mc-foot-reset.mc-foot-reset--visible{display:inline-flex;}
.mc-toolbar-toggle{display:inline-flex;align-items:center;gap:8px;padding:3px 14px 3px 5px;
  background:rgba(255,255,255,.04);border:1px solid var(--mc-border);border-radius:999px;
  font-size:13px;color:var(--mc-text);cursor:pointer;user-select:none;align-self:center;
  transition:background .15s ease,border-color .15s ease;}
.mc-toolbar-toggle:hover{background:rgba(255,255,255,.07);border-color:var(--mc-border-strong,#5a5d66);}
.mc-toolbar-toggle:has(input:checked){background:rgba(25,118,210,.18);border-color:#1976d2;}
.mc-toolbar-toggle > .mc-toggle{flex-shrink:0;}
.mc-toolbar-toggle--plain{
  padding:0;background:transparent;border:none;border-radius:0;
}
.mc-toolbar-toggle--plain:hover{background:transparent;border:none;}
.mc-toolbar-toggle--plain:has(input:checked){background:transparent;border:none;}
/* Kompakte Werkzeugleiste: Zeilen fließen in eine Reihe, Zonen-Beschriftungen nur für Screenreader. */
.mc-toolbar{flex-direction:row;flex-wrap:wrap;align-items:center;gap:8px 10px;padding:10px 12px;}
.mc-toolbar > .mc-toolbar__row{display:contents;}
.mc-toolbar .mc-toolbar-zone__label,.mc-toolbar .mc-toolbar-sort label{
  position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;min-width:0;
}
.mc-toolbar .mc-toolbar-zone--search{order:1;flex:1 1 240px;min-width:180px;}
.mc-toolbar .mc-toolbar-sort{order:2;}
.mc-toolbar .mc-toolbar-zone--anzeige{order:3;flex:0 1 auto;}
/* Ein/Aus, „+ Neu“ und „?“ immer rechtsbündig — auch wenn sie in eine zweite Zeile umbrechen. */
.mc-toolbar .mc-toolbar-zone--bulk{order:4;flex:0 0 auto;margin-left:auto;padding-left:0;border-left:none;}
.mc-toolbar .mc-toolbar__row--meta > .mc-btn--primary{order:5;align-self:center;}
.mc-toolbar .mc-toolbar-help-slot{order:6;margin-left:0;}
.mc-toolbar .mc-toolbar-meta-col{order:10;flex:1 1 100%;}
.mc-toolbar .mc-toolbar-stats{font-size:11px;color:var(--mc-muted);}
.mc-toolbar-hint:empty{display:none;}
.mc-toolbar-toggle{padding:2px 10px 2px 4px;font-size:12px;}
/* Wenige Einträge: Suche, Filter, Sortierung und Sammelschalter lohnen nicht. */
.mc-toolbar--few .mc-toolbar-zone--search,.mc-toolbar--few .mc-toolbar-sort,
.mc-toolbar--few .mc-toolbar-zone--anzeige,.mc-toolbar--few .mc-toolbar-zone--bulk{display:none!important;}
.mc-toolbar--few .mc-toolbar-meta-col{order:0;flex:1 1 auto;}
.mc-toolbar:not(:has(.mc-toolbar-zone--bulk)) .mc-toolbar__row--meta > .mc-btn--primary{margin-left:auto;}
.mc-col-sort-header{
  padding:6px 10px;margin-bottom:8px;
  background:rgba(0,0,0,.2);border:1px solid var(--mc-border);border-radius:8px;
  box-sizing:border-box;
}
.mc-aus-grid{
  display:grid;
  grid-template-columns:26px 38px 44px minmax(100px,1.35fr) 142px minmax(9.2rem,0.95fr) minmax(8.2rem,0.9fr) minmax(5.8rem,auto);
  gap:8px;align-items:center;
}
.mc-tech-grid{
  display:grid;
  grid-template-columns:26px 44px minmax(120px,1fr) 76px;
  gap:8px;align-items:center;
}
.mc-merge-grid{
  display:grid;
  grid-template-columns:44px minmax(140px,1.05fr) minmax(200px,1.2fr) 72px;
  gap:10px;align-items:center;
}
.mc-col-sort-header.mc-aus-grid{min-width:720px;}
.mc-col-sort-header.mc-tech-grid{min-width:420px;}
.mc-col-sort-header.mc-merge-grid{min-width:580px;}
.mc-col-sort-spacer,.mc-col-sort-inert{display:block;min-height:1px;min-width:0;overflow:hidden;pointer-events:none;}
.mc-col-sort-btn{
  appearance:none;border:1px solid transparent;background:transparent;
  color:var(--mc-muted);font-size:11px;font-weight:600;line-height:1.2;
  padding:5px 4px;border-radius:6px;cursor:pointer;white-space:nowrap;
  width:100%;box-sizing:border-box;text-align:center;min-width:0;
}
.mc-col-sort-btn:hover{color:var(--mc-text);background:rgba(255,255,255,.07);border-color:var(--mc-border);}
.mc-col-sort-btn--active{color:#fff;border-color:#5c6bc0;background:#30334a;}
.mc-col-sort-btn--left{text-align:left;padding-left:6px;}
.mc-section-head{font-size:12px;font-weight:600;color:var(--mc-muted);text-transform:uppercase;letter-spacing:.04em;margin:10px 0 4px;padding:0 2px;}
.mc-section-head:first-child{margin-top:0;}
.mc-section-divider{border:none;border-top:1px solid var(--mc-border);margin:12px 0 8px;}
.mc-fav-btn{
  flex-shrink:0;border:1px solid var(--mc-border);background:transparent;color:var(--mc-muted);
  border-radius:8px;width:38px;height:38px;font-size:18px;line-height:1;cursor:pointer;padding:0;
  display:inline-flex;align-items:center;justify-content:center;
}
.mc-fav-btn:hover{background:rgba(255,255,255,.06);color:#f5d442;}
.mc-fav-btn--on{color:#f5d442;border-color:rgba(245,212,66,.45);background:rgba(245,212,66,.12);}
.mc-card--inactive-merge{opacity:.72;}
.mc-help-btn{min-width:36px;padding:7px 10px;justify-content:center;font-weight:600;}
.mc-help-btn .mc-help-btn__q{font-size:15px;line-height:1;}
.mc-help-panel{
  box-sizing:border-box;width:100%;align-self:stretch;
  max-height:0;overflow:hidden;transition:max-height .32s ease,opacity .2s ease,margin .2s ease;
  opacity:0;margin:0;padding:0;border:1px solid transparent;border-radius:10px;background:transparent;
}
.mc-help-panel--open{
  flex:0 0 auto;
  max-height:min(70vh,720px);overflow-y:auto;opacity:1;margin-bottom:8px;
  border-color:var(--mc-border);background:var(--mc-bg-soft);
}
.mc-help-panel__head{display:flex;justify-content:flex-end;align-items:center;padding:6px 8px 0;}
.mc-help-panel__close{padding:4px;}
.mc-help-panel__body{padding:4px 12px 12px;font-size:13px;line-height:1.45;color:var(--mc-text);}
.mc-help-panel__body h4{margin:10px 0 6px;font-size:13px;font-weight:600;color:var(--mc-text);}
.mc-help-panel__body h4:first-child{margin-top:0;}
.mc-help-panel__body p{margin:0 0 8px;}
.mc-help-panel__body ul{margin:0 0 4px;padding-left:20px;}
.mc-help-panel__body li{margin:4px 0;}
.mc-help-panel__body code{font-size:12px;background:rgba(0,0,0,.25);padding:1px 5px;border-radius:4px;}
.mc-input,.mc-textarea,.mc-popup select{
  border:1px solid var(--mc-border);background:var(--mc-elevated);color:var(--mc-text);border-radius:8px;font-size:13px;
}
.mc-input{padding:8px 10px;min-height:38px;}
.mc-textarea{padding:8px 10px;resize:vertical;}
.mc-searchbox{flex:1;min-width:160px;display:flex;align-items:center;gap:6px;border:1px solid var(--mc-border);
  background:var(--mc-elevated);border-radius:8px;padding:2px 8px;}
.mc-searchbox input{flex:1;border:none;background:transparent;color:var(--mc-text);padding:6px 4px;outline:none;}
.mc-search-clear{border:none;background:transparent;color:var(--mc-muted);cursor:pointer;font-size:16px;line-height:1;padding:4px;}
.mc-card{
  border:1px solid var(--mc-border);border-radius:10px;background:var(--mc-elevated);
  padding:10px;margin-bottom:6px;display:flex;flex-direction:column;gap:8px;
}
.mc-card--invalid{border-color:#e53935;}
.mc-card__err{font-size:11px;color:#ffcdd2;margin:0;}
.mc-card__main-row{display:flex;align-items:flex-start;gap:8px;}
.mc-card__main-row--aus{
  display:grid;
  grid-template-columns:26px 38px 44px minmax(100px,1.35fr) 142px minmax(9.2rem,0.95fr) minmax(8.2rem,0.9fr) minmax(5.8rem,auto);
  gap:8px;align-items:center;min-width:720px;
}
.mc-card__main-row--tech{
  display:grid;
  grid-template-columns:26px 44px minmax(120px,1fr) 76px;
  gap:8px;align-items:center;min-width:420px;
}
.mc-card__main-row--merge.mc-merge-grid{
  display:grid;align-items:center;min-width:580px;
}
.mc-aus-list-scroll,.mc-tech-list-scroll,.mc-merge-list-scroll{overflow-x:auto;max-width:100%;-webkit-overflow-scrolling:touch;}
.mc-card__main-row--merge > .mc-toggle-wrap{
  flex-shrink:0;display:flex;align-items:center;justify-content:center;
  align-self:center;min-height:38px;
}
.mc-card__main-row--merge .mc-input{
  min-width:0;width:100%;box-sizing:border-box;min-height:38px;
}
.mc-merge-modifier{
  resize:none;overflow:hidden;line-height:1.35;padding:8px 10px;
  min-height:38px;max-height:38px;field-sizing:fixed;
}
.mc-merge-modifier--expanded{
  max-height:min(200px,40vh);overflow-y:auto;white-space:pre-wrap;word-break:break-word;
  z-index:2;position:relative;box-shadow:0 4px 14px rgba(0,0,0,.35);
}
.mc-card__main-row--merge > .mc-btn{
  justify-self:stretch;align-self:center;white-space:nowrap;min-height:38px;padding:6px 10px;
}
.mc-card__main-row--tech > .mc-drag-handle,
.mc-card__main-row--tech > .mc-toggle-wrap,
.mc-card__main-row--tech > .mc-btn{
  box-sizing:border-box;min-height:38px;
}
.mc-card__main-row--tech > .mc-drag-handle{display:inline-flex;align-items:center;}
.mc-card__main-row--aus .mc-color-row input[type=color]{
  height:38px;min-height:38px;box-sizing:border-box;width:46px;padding:3px;
  flex-shrink:0;
}
.mc-card__main-row--aus .mc-pill{
  box-sizing:border-box;min-height:38px;padding:6px 10px;font-size:12px;line-height:1.2;
}
.mc-drag-handle{
  cursor:grab;user-select:none;touch-action:none;color:var(--mc-muted);font-size:15px;line-height:1.2;
  padding:6px 4px;border-radius:6px;flex-shrink:0;
}
.mc-drag-handle:active{cursor:grabbing;}
.mc-drag-handle--disabled{opacity:0.35;cursor:not-allowed;}
.mc-drag-handle--active{cursor:grabbing;}
.mc-card--drag-source-hidden{display:none!important;}
.mc-drag-float{
  opacity:1;background:var(--mc-surface,#25262c);
  box-shadow:0 10px 28px rgba(0,0,0,.5);outline:2px solid var(--mc-accent);
  border-radius:8px;pointer-events:none;box-sizing:border-box;
}
.mc-card--drop-target{box-shadow:inset 0 3px 0 var(--mc-accent);}
.mc-drop-placeholder{
  box-sizing:border-box;background:rgba(33,150,243,.12);border:2px dashed var(--mc-accent);
  border-radius:8px;margin:4px 0;pointer-events:none;transition:height .12s ease;
}
.mc-list-dragging{user-select:none;cursor:grabbing;}
.mc-list-dragging *{cursor:grabbing!important;}
.mc-config-panel{display:flex;flex-direction:column;gap:14px;min-height:0;}
.mc-config-body{display:flex;flex-direction:column;gap:16px;}
.mc-config-header{
  display:flex;align-items:flex-start;justify-content:space-between;gap:12px;
  padding:12px 14px;border-radius:10px;border:1px solid var(--mc-border);background:rgba(0,0,0,.12);
}
.mc-config-intro{margin:0;font-size:13px;line-height:1.5;color:var(--mc-muted);flex:1;min-width:0;}
.mc-config-intro strong{color:var(--mc-text);font-weight:600;}
.mc-config-section{display:flex;flex-direction:column;gap:10px;}
.mc-config-layout{display:grid;grid-template-columns:176px minmax(0,1fr);gap:18px;align-items:start;}
.mc-config-nav{display:flex;flex-direction:column;gap:4px;position:sticky;top:0;}
.mc-config-nav-btn{
  text-align:left;border:1px solid transparent;background:transparent;color:var(--mc-muted);
  padding:8px 10px;border-radius:8px;font-size:13px;cursor:pointer;font-family:inherit;
}
.mc-config-nav-btn:hover{background:var(--mc-bg-soft);color:var(--mc-text);}
.mc-config-nav-btn[aria-current="page"]{
  background:rgba(33,150,243,.15);border-color:rgba(33,150,243,.4);color:var(--mc-text);font-weight:600;
}
.mc-config-content{display:flex;flex-direction:column;gap:16px;min-width:0;}
@media(max-width:719px){
  .mc-config-layout{grid-template-columns:1fr;}
  .mc-config-nav{flex-direction:row;flex-wrap:wrap;position:static;}
}
.mc-pr-group{display:flex;flex-direction:column;gap:6px;margin-top:16px;}
.mc-weight-editor{display:flex;flex-direction:column;gap:4px;}
.mc-tech-suggest{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 8px;}
.mc-ie-json>summary{cursor:pointer;font-size:12px;color:var(--mc-muted);padding:4px 0;}
.mc-ie-json[open]>summary{margin-bottom:6px;}
.mc-ie-summary{font-size:12px;line-height:1.4;color:var(--mc-muted);flex:1;min-width:0;}
.mc-ie-summary--ok{color:var(--mc-ok);}
.mc-ie-summary--error{color:var(--mc-danger);}
.mc-ie-group--collapsible>summary{cursor:pointer;}
.mc-merge-preview{
  font-size:12px;line-height:1.5;color:var(--mc-muted);padding:8px 10px;border-radius:8px;
  border:1px dashed var(--mc-border);background:rgba(0,0,0,.12);
}
.mc-merge-preview__from{color:var(--mc-muted);}
.mc-merge-preview__arrow{font-size:11px;margin:2px 0;}
.mc-merge-preview__to{color:var(--mc-text);font-weight:600;}
.mc-merge-order{display:flex;flex-direction:column;gap:8px;}
.mc-merge-assist{display:flex;flex-direction:column;gap:6px;}
.mc-merge-assist[hidden]{display:none;}
.mc-merge-assist .mc-tech-suggest{margin:0;}
.mc-merge-assist__status{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:12px;color:var(--mc-muted);}
.mc-merge-assist__status--warn{color:var(--mc-warn);}
.mc-chip-input--sortable .mc-chip{cursor:grab;}
.mc-chip__grip{color:var(--mc-muted);font-size:11px;margin:0 4px 0 -4px;cursor:grab;user-select:none;}
.mc-chip--dragging{opacity:.4;}
.mc-chip--drop-before{box-shadow:-3px 0 0 var(--mc-accent);}
.mc-chip--drop-after{box-shadow:3px 0 0 var(--mc-accent);}
.mc-chip--hit{border-color:rgba(76,175,80,.45);}
.mc-chip--shadowed{border-color:rgba(255,152,0,.45);background:rgba(255,152,0,.10);}
.mc-chip--unmatched{border-style:dashed;opacity:.6;}
.mc-chip--unmatched .mc-chip__text{text-decoration:line-through;text-decoration-color:rgba(255,255,255,.35);}
.mc-tech-suggest[hidden]{display:none;}
.mc-tech-suggest__label{font-size:12px;color:var(--mc-muted);margin-right:2px;}
.mc-weight-editor__input{max-width:160px;}
.mc-weight-editor__hint{font-size:11px;color:var(--mc-muted);}
.mc-pr-weight-summary{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;}
.mc-pr-weight-chip{
  display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;font-size:12px;
  border:1px solid var(--mc-border);background:rgba(0,0,0,.18);color:var(--mc-text);cursor:pointer;font-family:inherit;
}
.mc-pr-weight-chip:hover{border-color:var(--mc-accent);}
.mc-pr-weight-chip__w{color:#f0c878;font-weight:600;}
.mc-pr-group-hint{font-size:12px;line-height:1.45;color:var(--mc-muted);}
.mc-pr-advanced{
  margin-top:16px;border:1px solid var(--mc-border);border-radius:8px;padding:8px 12px;background:rgba(0,0,0,.12);
}
.mc-pr-advanced>summary{cursor:pointer;font-size:12px;font-weight:600;color:var(--mc-muted);padding:4px 0;}
.mc-config-section-title{
  font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--mc-muted);
  padding:0 2px;
}
.mc-config-features{display:flex;flex-direction:column;gap:8px;}
.mc-pr-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px 14px;margin-top:8px;}
.mc-pr-field{display:flex;flex-direction:column;gap:4px;}
.mc-pr-field--impact .mc-label-sm{color:#f0c878;}
.mc-pr-weights{
  max-height:280px;overflow:auto;border:1px solid var(--mc-border);border-radius:8px;
  margin-top:8px;background:rgba(0,0,0,.12);
}
.mc-pr-weight-row{
  display:grid;grid-template-columns:1fr 72px;gap:8px;align-items:center;
  padding:6px 10px;border-bottom:1px solid var(--mc-border);font-size:12px;
}
.mc-pr-weight-row:last-child{border-bottom:none;}
.mc-pr-weight-row--inactive{opacity:.55;}
.mc-pr-weight-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.mc-pr-weight-inp{width:100%;padding:4px 6px;font-size:12px;}
.mc-pr-top{
  display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 14px;align-items:start;
}
.mc-pr-head-block{
  grid-column:1;display:flex;flex-direction:column;gap:4px;min-width:0;
}
.mc-pr-head-left{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;}
.mc-pr-beta-badge{
display:inline-block;padding:2px 8px;border-radius:4px;font-size:10px;font-weight:700;
letter-spacing:.04em;text-transform:uppercase;color:#1a1d24;background:#f0c878;
}
.mc-pr-beta-notice{
  width:fit-content;max-width:100%;
  padding:6px 10px;border-radius:6px;font-size:12px;line-height:1.4;
  color:#e8dcc8;background:rgba(240,200,120,.12);border:1px solid rgba(240,200,120,.28);
}
.mc-pr-master-control{
  grid-column:2;display:flex;flex-shrink:0;align-items:center;gap:10px 12px;
}
.mc-pr-master-control .mc-feature-aside{flex-direction:column;min-width:76px;padding:0;align-self:auto;}
.mc-pr-body--disabled{opacity:.5;pointer-events:none;user-select:none;}
.mc-pr-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;}
.mc-pr-thresholds{display:flex;flex-direction:column;gap:8px;margin-top:8px;}
.mc-pr-threshold-row{display:grid;grid-template-columns:1fr 88px;gap:8px;align-items:center;font-size:12px;}
.mc-list-order-card{margin-top:0;padding:16px 18px;display:flex;flex-direction:column;gap:8px;}
.mc-list-order-card > .mc-feature-desc{margin-bottom:2px;}
.mc-lo-body{display:flex;flex-direction:column;gap:14px;}
.mc-lo-hint{
  font-size:12px;line-height:1.45;color:var(--mc-muted);padding:8px 10px;border-radius:8px;
  background:rgba(0,0,0,.14);border:1px solid var(--mc-border);
}
.mc-lo-hint--active{color:#b8d4f0;border-color:rgba(33,150,243,.35);background:rgba(33,150,243,.1);}
.mc-lo-section{display:flex;flex-direction:column;gap:8px;}
.mc-lo-section-title{
  font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--mc-muted);
}
.mc-lo-segment{
  display:inline-flex;align-self:flex-start;flex-wrap:wrap;gap:0;padding:3px;border-radius:10px;
  background:rgba(0,0,0,.22);border:1px solid var(--mc-border);
}
.mc-lo-segment-btn{
  border:none;background:transparent;color:var(--mc-muted);font-size:13px;font-weight:500;
  padding:8px 14px;border-radius:8px;cursor:pointer;white-space:nowrap;transition:background .15s,color .15s;
}
.mc-lo-segment-btn:hover:not(.mc-lo-segment-btn--active){color:var(--mc-text);background:rgba(255,255,255,.06);}
.mc-lo-segment-btn--active{background:var(--mc-accent);color:#fff;box-shadow:0 1px 4px rgba(0,0,0,.25);}
.mc-lo-segment-btn:focus-visible{outline:2px solid var(--mc-accent);outline-offset:2px;}
.mc-lo-scope-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;}
.mc-lo-scope-item{
  display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:10px;cursor:pointer;
  border:1px solid var(--mc-border);background:rgba(0,0,0,.12);transition:border-color .15s,background .15s,opacity .15s;
}
.mc-lo-scope-item:hover:not(.mc-lo-scope-item--disabled){border-color:#5c6bc0;background:rgba(92,107,192,.12);}
.mc-lo-scope-item--on{border-color:var(--mc-accent);background:rgba(33,150,243,.12);}
.mc-lo-scope-item--disabled{opacity:.45;cursor:not-allowed;}
.mc-lo-scope-item input[type=checkbox]{margin-top:2px;flex-shrink:0;accent-color:var(--mc-accent);}
.mc-lo-scope-text{display:flex;flex-direction:column;gap:2px;min-width:0;}
.mc-lo-scope-label{font-size:13px;font-weight:600;line-height:1.25;}
.mc-lo-scope-sub{font-size:11px;color:var(--mc-muted);line-height:1.35;}
.mc-lo-divider{height:1px;background:var(--mc-border);margin:2px 0;}
.mc-srp-body{display:flex;flex-direction:column;gap:12px;}
.mc-srp-select-wrap{display:flex;flex-direction:column;gap:6px;}
.mc-srp-select-wrap--disabled{opacity:.45;pointer-events:none;}
.mc-srp-select{
  width:100%;max-width:100%;padding:8px 10px;border-radius:8px;border:1px solid var(--mc-border);
  background:var(--mc-elevated);color:var(--mc-text);font-size:13px;font-family:inherit;
}
.mc-srp-select:focus-visible{outline:2px solid var(--mc-accent);outline-offset:2px;}
/* Eigener Pfeil statt Browser-Standard: der klebte mit 8px Innenabstand fast am Rand. */
#mobilede-config-overlay .mc-popup select{
  -webkit-appearance:none;appearance:none;padding-right:32px;
  background-color:var(--mc-elevated);
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'%3E%3Cpath d='M2.5 4.5 6 8l3.5-3.5' fill='none' stroke='%23aeb0ba' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat:no-repeat;background-position:right 10px center;background-size:12px 12px;cursor:pointer;
}
#mobilede-config-overlay .mc-popup select:disabled{cursor:not-allowed;opacity:.6;}
.mc-lo-veh{
  display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:10px;cursor:pointer;
  border:1px dashed var(--mc-border);background:rgba(0,0,0,.08);
}
.mc-lo-veh--disabled{opacity:.45;cursor:not-allowed;}
.mc-lo-veh--on{border-color:var(--mc-accent);border-style:solid;background:rgba(33,150,243,.08);}
.mc-lo-veh input[type=checkbox]{margin-top:2px;flex-shrink:0;accent-color:var(--mc-accent);}
.mc-col-sort-header--disabled .mc-col-sort-btn{opacity:0.4;pointer-events:none;cursor:default;}
.mc-toggle-wrap{display:flex;align-items:center;gap:8px;flex-shrink:0;}
.mc-toggle{position:relative;width:40px;height:22px;flex-shrink:0;}
.mc-toggle input{opacity:0;width:0;height:0;}
.mc-toggle span{
  position:absolute;inset:0;background:#555;border-radius:999px;transition:background .2s;
}
.mc-toggle span::before{
  content:'';position:absolute;height:16px;width:16px;left:3px;top:3px;background:#fff;border-radius:50%;transition:transform .2s;
}
.mc-toggle input:checked+span{background:#1976d2;}
.mc-toggle input:checked+span::before{transform:translateX(18px);}
.mc-card__header-line{display:flex;align-items:center;gap:10px;flex:1;min-width:0;}
.mc-card__main-row--aus .mc-card__title-input{min-width:0;width:100%;}
.mc-card__main-row--aus .mc-color-row{min-width:0;width:100%;}
.mc-card__title-input{flex:1 1 auto;flex-shrink:1;min-width:120px;font-weight:600;font-size:15px;}
.mc-card__title-input.inactive{opacity:.55;font-weight:500;}
.mc-color-row{display:flex;align-items:center;gap:8px;flex-shrink:1;min-width:0;}
.mc-card__main-row--aus .mc-color-row input.mc-color-hex-input{width:100%;min-width:0;max-width:88px;}
.mc-card__main-row--aus .mc-pill{max-width:100%;box-sizing:border-box;}
.mc-card__main-row--feature{
  display:flex;align-items:stretch;justify-content:space-between;gap:16px;min-height:56px;
}
.mc-feature-card{padding:16px 18px;}
.mc-feature-text{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:6px;justify-content:center;}
.mc-feature-title{font-weight:600;font-size:15px;line-height:1.25;}
.mc-feature-desc{font-size:12.5px;color:var(--mc-muted);line-height:1.45;max-width:52em;}
.mc-feature-aside{
  display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;
  flex-shrink:0;align-self:stretch;min-width:76px;padding:2px 0;
}
.mc-feature-status{
  font-size:11px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:var(--mc-muted);
  padding:4px 10px;border-radius:999px;border:1px solid var(--mc-border);background:rgba(0,0,0,.18);
  white-space:nowrap;line-height:1.2;
}
.mc-feature-status--on{color:#bfe5c5;border-color:#3e8e4a;background:rgba(76,175,80,.18);}
.mc-lo-scope-item--disabled input[type=checkbox]{pointer-events:none;}
.mc-pill-row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;}
.mc-card__main-row--aus > .mc-pill{min-width:0;}
.mc-pill{
  display:inline-flex;align-items:center;gap:4px;border:1px solid var(--mc-border);border-radius:999px;
  padding:4px 8px;font-size:12px;background:rgba(0,0,0,.15);cursor:pointer;user-select:none;
}
.mc-pill input{margin:0;}
.mc-pill--on{border-color:#5c6bc0;background:#34374d;}
.mc-info{font-size:12px;color:var(--mc-muted);cursor:help;}
.mc-card__expand{
  margin-left:0;min-height:38px;padding:6px 14px;font-size:12px;gap:6px;font-weight:500;
  flex-shrink:0;line-height:1.2;justify-self:end;width:100%;max-width:100%;
  background:rgba(255,255,255,.04);border-color:#5f6470;color:var(--mc-text);
  transition:background .15s,border-color .15s,box-shadow .15s;
}
.mc-card__expand:hover{background:rgba(33,150,243,.14);border-color:var(--mc-accent);}
.mc-card__expand:focus-visible{outline:2px solid var(--mc-accent);outline-offset:2px;box-shadow:0 0 0 3px rgba(33,150,243,.18);}
.mc-card__expand-icon{display:inline-block;color:var(--mc-accent);transition:transform .18s ease;}
.mc-card__expand[aria-expanded="true"] .mc-card__expand-icon{transform:rotate(180deg);}
.mc-advanced{display:none;flex-direction:column;gap:6px;padding-top:4px;border-top:1px dashed var(--mc-border);}
.mc-advanced--open{display:flex;}
.mc-label-sm{font-size:11px;color:var(--mc-muted);}
.mc-popup__foot{
  position:sticky;bottom:0;z-index:4;background:linear-gradient(180deg,rgba(37,38,44,.2),var(--mc-surface) 18%);
  border-top:1px solid var(--mc-border);padding:10px 16px 14px;display:flex;align-items:center;gap:10px;flex-wrap:wrap;
}
.mc-foot-left{flex:1;min-width:140px;display:flex;align-items:center;gap:8px;}
.mc-foot-right{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-left:auto;}
@media(max-width:699px){
  .mc-toolbar-zone{flex-direction:column;align-items:flex-start;}
  .mc-toolbar-zone__label{min-width:0;}
  .mc-toolbar-sort label{min-width:0;}
}
.mc-status-btn{border:none;background:transparent;padding:4px 6px;cursor:pointer;font-size:13px;border-radius:8px;text-align:left;}
.mc-status-btn:hover{background:var(--mc-elevated);}
.mc-status-ok{color:var(--mc-ok);}
.mc-status-warn{color:var(--mc-warn);}
.mc-issue-pop{
  position:absolute;bottom:48px;left:16px;max-width:min(420px,90vw);max-height:40vh;overflow:auto;
  background:var(--mc-elevated);border:1px solid var(--mc-border);border-radius:10px;padding:10px 12px;
  font-size:12px;box-shadow:0 8px 30px rgba(0,0,0,.5);display:none;z-index:6;
}
.mc-issue-pop--open{display:block;}
.mc-issue-pop ul{margin:6px 0 0 18px;padding:0;}
.mc-toast-host{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;display:flex;flex-direction:column;gap:8px;pointer-events:none;}
.mc-toast{
  pointer-events:auto;min-width:220px;max-width:min(92vw,420px);padding:10px 14px;border-radius:10px;
  font-size:13px;box-shadow:0 8px 28px rgba(0,0,0,.45);border:1px solid rgba(255,255,255,.12);
}
.mc-toast--success{background:#1b3a1f;color:#e8f5e9;}
.mc-toast--warn{background:#3a2e1b;color:#ffe0b2;}
.mc-toast--error{background:#3a1b1b;color:#ffcdd2;}
.mc-modal-backdrop{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:2147483646;display:flex;align-items:center;justify-content:center;padding:20px;}
.mc-modal{background:var(--mc-surface);border:1px solid var(--mc-border);border-radius:12px;padding:16px 18px;max-width:420px;width:100%;color:var(--mc-text);}
.mc-modal p{margin:0 0 14px;font-size:14px;line-height:1.45;white-space:pre-wrap;}
.mc-modal--wide{max-width:520px;}
.mc-modal__title{margin:0 0 10px;font-size:16px;font-weight:600;}
.mc-changelog{margin:0 0 14px;padding:0 0 0 18px;max-height:40vh;overflow-y:auto;font-size:13px;line-height:1.5;color:var(--mc-text);}
.mc-changelog li{margin:4px 0;}
.mc-modal-actions{display:flex;justify-content:flex-end;gap:8px;}
.mc-btn--primary.mc-btn--save-idle{
  opacity:1;background:var(--mc-elevated);border-color:var(--mc-border);color:var(--mc-muted);cursor:default;
}
.mc-foot-reset--subtle{border-color:transparent;background:transparent;color:var(--mc-muted);font-size:12px;}
.mc-foot-reset--subtle:hover{color:#ffcdd2;border-color:rgba(229,115,115,.5);background:rgba(229,115,115,.08);}
.mc-ie-panel{display:flex;flex-direction:column;gap:12px;min-height:0;flex:1;}
.mc-ie-header{
  display:flex;align-items:flex-start;justify-content:space-between;gap:12px;
  padding:12px 14px;border-radius:10px;border:1px solid var(--mc-border);background:rgba(0,0,0,.12);
}
.mc-ie-group{
  display:flex;flex-direction:column;gap:10px;
  padding:12px;border-radius:12px;border:1px solid var(--mc-border);background:rgba(0,0,0,.10);
}
.mc-ie-group__title{
  font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--mc-muted);padding:0 2px;
}
.mc-ie-intro{margin:0;font-size:13px;line-height:1.5;color:var(--mc-muted);flex:1;min-width:0;}
.mc-ie-intro strong{color:var(--mc-text);font-weight:600;}
.mc-ie-grid{
  display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:stretch;flex:1;min-height:0;
}
@media(max-width:760px){.mc-ie-grid{grid-template-columns:1fr;}}
.mc-ie-card{
  display:flex;flex-direction:column;gap:10px;min-width:0;min-height:300px;
  padding:14px 16px;border:1px solid var(--mc-border);border-radius:12px;background:var(--mc-elevated);
}
.mc-ie-card--export{border-color:rgba(33,150,243,.32);box-shadow:inset 0 1px 0 rgba(33,150,243,.08);}
.mc-ie-card--import{border-color:rgba(129,199,132,.28);box-shadow:inset 0 1px 0 rgba(129,199,132,.08);}
.mc-ie-card__head{display:flex;flex-direction:column;gap:4px;}
.mc-ie-card__title{font-size:15px;font-weight:600;line-height:1.25;display:flex;align-items:center;gap:8px;}
.mc-ie-card__title::before{content:'';width:8px;height:8px;border-radius:50%;flex-shrink:0;}
.mc-ie-card--export .mc-ie-card__title::before{background:var(--mc-accent);}
.mc-ie-card--import .mc-ie-card__title::before{background:var(--mc-ok);}
.mc-ie-card__desc{font-size:12px;color:var(--mc-muted);line-height:1.4;}
.mc-ie-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;}
.mc-ie-code{
  flex:1;min-height:220px;width:100%;box-sizing:border-box;resize:vertical;
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.45;
  border:1px solid var(--mc-border);background:rgba(0,0,0,.22);color:var(--mc-text);border-radius:8px;
}
.mc-ie-code[readonly]{cursor:default;opacity:.95;}
.mc-ie-meta{font-size:11px;color:var(--mc-muted);line-height:1.35;margin-top:-4px;}
.mc-ie-import-footer{display:flex;align-items:center;gap:10px;justify-content:flex-end;margin-top:auto;padding-top:2px;}
.mc-dropzone{
  flex-shrink:0;border:2px dashed var(--mc-border);border-radius:10px;padding:14px 12px;
  text-align:center;cursor:pointer;background:rgba(0,0,0,.14);
  display:flex;flex-direction:column;align-items:center;gap:4px;transition:border-color .15s,background .15s;
}
.mc-dropzone--hover{border-color:var(--mc-accent);background:rgba(33,150,243,.1);}
.mc-dropzone__icon{font-size:24px;line-height:1;opacity:.75;}
.mc-dropzone__main{font-size:13px;font-weight:500;color:var(--mc-text);}
.mc-dropzone__sub{font-size:11px;color:var(--mc-muted);line-height:1.35;}
.mc-empty{padding:22px;text-align:center;color:var(--mc-muted);font-size:14px;border:1px dashed var(--mc-border);border-radius:10px;}
`;
      document.head.appendChild(st);
    }
    injectStyles();
    function mkBtn(variant, label, onClick) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "mc-btn" + (variant === "primary" ? " mc-btn--primary" : variant === "ghost" ? " mc-btn--ghost" : variant === "danger" ? " mc-btn--danger" : variant === "dup" ? " mc-btn--ghost mc-btn--action-dup" : variant === "del" ? " mc-btn--ghost mc-btn--action-del" : variant === "prem" ? " mc-btn--ghost mc-btn--action-prem" : variant === "clearw" ? " mc-btn--ghost mc-btn--action-clearw" : variant === "toggle" ? " mc-btn--ghost mc-btn--toggle" : "");
      b.textContent = label;
      if (onClick) b.addEventListener("click", onClick);
      return b;
    }
    function mkToolbarZone(label, stack) {
      const zone = document.createElement("div");
      zone.className = "mc-toolbar-zone";
      const lbl = document.createElement("span");
      lbl.className = "mc-toolbar-zone__label";
      lbl.textContent = label;
      zone.setAttribute("role", "group");
      zone.setAttribute("aria-label", label);
      const body = document.createElement("div");
      body.className = "mc-toolbar-zone__body";
      zone.appendChild(lbl);
      zone.appendChild(body);
      return { zone, body };
    }
    function mkBtnGroup(buttons) {
      const g = document.createElement("div");
      g.className = "mc-btn-group";
      buttons.forEach((btn) => g.appendChild(btn));
      return g;
    }
    const TOOLBAR_FEW_ENTRIES = 8;
    function buildListToolbar(opts) {
      const {
        searchPlaceholder,
        onSearch,
        filters = [],
        bulk,
        onNeu,
        neuLabel = "+ Neu"
      } = opts;
      const toolbar = document.createElement("div");
      toolbar.className = "mc-toolbar";
      const metaStats = document.createElement("div");
      metaStats.className = "mc-toolbar-stats";
      const metaHint = document.createElement("div");
      metaHint.className = "mc-toolbar-hint";
      const searchRow = document.createElement("div");
      searchRow.className = "mc-toolbar__row mc-toolbar__row--search";
      const searchZone = mkToolbarZone("Suche");
      searchZone.zone.classList.add("mc-toolbar-zone--search");
      const search = mkSearchBox(searchPlaceholder, onSearch);
      searchZone.body.appendChild(search);
      searchRow.appendChild(searchZone.zone);
      toolbar.appendChild(searchRow);
      const filterCbs = [];
      if (filters.length || bulk) {
        const controlRow = document.createElement("div");
        controlRow.className = "mc-toolbar__row mc-toolbar__row--controls";
        if (filters.length) {
          const displayZone = mkToolbarZone("Anzeige");
          displayZone.zone.classList.add("mc-toolbar-zone--anzeige");
          filters.forEach((f) => {
            const wrap = document.createElement("label");
            wrap.className = "mc-toolbar-toggle";
            if (f.title) wrap.title = f.title;
            const toggle = mkToggle(!!f.initial, () => {
              if (f.onChange) f.onChange();
              else onSearch();
            });
            const cb = toggle.querySelector("input");
            filterCbs.push(cb);
            wrap.appendChild(toggle);
            const txt = document.createElement("span");
            txt.textContent = f.label;
            wrap.appendChild(txt);
            displayZone.body.appendChild(wrap);
          });
          controlRow.appendChild(displayZone.zone);
        }
        if (bulk) {
          const bulkZone = mkToolbarZone("Alle Einträge");
          bulkZone.zone.classList.add("mc-toolbar-zone--bulk");
          const onBtn = mkBtn("ghost", "Ein", () => bulk.onAll(true));
          const offBtn = mkBtn("ghost", "Aus", () => bulk.onAll(false));
          onBtn.title = "Alle Einträge im Tab aktivieren";
          offBtn.title = "Alle Einträge im Tab deaktivieren";
          bulkZone.body.appendChild(mkBtnGroup([onBtn, offBtn]));
          controlRow.appendChild(bulkZone.zone);
        }
        toolbar.appendChild(controlRow);
      }
      const metaRow = document.createElement("div");
      metaRow.className = "mc-toolbar__row mc-toolbar__row--meta";
      const metaCol = document.createElement("div");
      metaCol.className = "mc-toolbar-meta-col";
      metaCol.appendChild(metaStats);
      metaCol.appendChild(metaHint);
      metaRow.appendChild(metaCol);
      if (onNeu) {
        metaRow.appendChild(mkBtn("primary", neuLabel, onNeu));
      }
      toolbar.appendChild(metaRow);
      function setDensity(total) {
        const few = total <= TOOLBAR_FEW_ENTRIES;
        toolbar.classList.toggle("mc-toolbar--few", few);
        if (!few) return;
        if (search._input && search._input.value) search._input.value = "";
        filterCbs.forEach((cb) => {
          cb.checked = false;
        });
      }
      return { toolbar, searchRow, search, metaStats, metaHint, filterCbs, setDensity };
    }
    function mkHelpPanel(htmlContent) {
      const wrap = document.createElement("div");
      wrap.className = "mc-help-panel";
      wrap.setAttribute("role", "region");
      const head2 = document.createElement("div");
      head2.className = "mc-help-panel__head";
      const closeBtn2 = document.createElement("button");
      closeBtn2.type = "button";
      closeBtn2.className = "mc-icon-btn mc-help-panel__close";
      closeBtn2.setAttribute("aria-label", "Hilfe schließen");
      closeBtn2.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.3 5.71a1 1 0 00-1.41 0L12 10.59 7.11 5.7A1 1 0 105.7 7.11L10.59 12 5.7 16.89a1 1 0 101.41 1.41L12 13.41l4.89 4.89a1 1 0 001.41-1.41L13.41 12l4.89-4.89a1 1 0 000-1.4z"/></svg>';
      const body = document.createElement("div");
      body.className = "mc-help-panel__body";
      body.innerHTML = htmlContent;
      head2.appendChild(closeBtn2);
      wrap.appendChild(head2);
      wrap.appendChild(body);
      return { wrap, closeBtn: closeBtn2, body };
    }
    function mkHelpButton(label) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mc-btn mc-btn--ghost mc-help-btn";
      btn.setAttribute("aria-label", label);
      const q = document.createElement("span");
      q.className = "mc-help-btn__q";
      q.setAttribute("aria-hidden", "true");
      q.textContent = "?";
      btn.appendChild(q);
      return btn;
    }
    function konfigHelpKey(baseKey) {
      if (baseKey === "aus" || baseKey === "tech" || baseKey === "merge") {
        return getConfigListUi(aktuelleFeatureFlags) === "split" ? baseKey + "_split" : baseKey;
      }
      return baseKey;
    }
    function refreshKonfigHelpPanels() {
      Object.keys(konfigHelpPanels).forEach((baseKey) => {
        const p = konfigHelpPanels[baseKey];
        if (!p || !p.body) return;
        const html = KONFIG_TAB_HELP_HTML.get(konfigHelpKey(baseKey));
        if (html) p.body.innerHTML = html;
      });
    }
    function installKonfigTabHelp(baseKey, panelId, regionAriaLabel, btnLabel, toolbarEl, metaEl, panelColumn, beforeNode) {
      const html = KONFIG_TAB_HELP_HTML.get(konfigHelpKey(baseKey));
      if (!html) return;
      const { wrap, closeBtn: closeBtn2, body } = mkHelpPanel(html);
      wrap.id = panelId;
      wrap.setAttribute("aria-label", regionAriaLabel);
      konfigHelpPanels[baseKey] = { wrap, body };
      const btn = mkHelpButton(btnLabel);
      btn.setAttribute("aria-controls", panelId);
      function applyHelpState() {
        const o = helpExpandedByTab[baseKey];
        btn.setAttribute("aria-expanded", o ? "true" : "false");
        wrap.classList.toggle("mc-help-panel--open", o);
      }
      btn.addEventListener("click", () => {
        helpExpandedByTab[baseKey] = !helpExpandedByTab[baseKey];
        applyHelpState();
      });
      closeBtn2.addEventListener("click", () => {
        helpExpandedByTab[baseKey] = false;
        applyHelpState();
      });
      const slot = document.createElement("div");
      slot.className = "mc-toolbar-help-slot";
      slot.appendChild(btn);
      toolbarEl.appendChild(slot);
      panelColumn.insertBefore(wrap, beforeNode);
      applyHelpState();
    }
    function useConfigSplitView() {
      return getConfigListUi(aktuelleFeatureFlags) === "split";
    }
    let popupRef = null;
    function syncPopupConfigLayoutClass() {
      if (!popupRef) return;
      const split = useConfigSplitView();
      popupRef.classList.toggle("mc-popup--config-split", split);
      [panelAus, panelTech, panelMerge].forEach((p) => {
        p.classList.toggle("mc-panel--split-host", split);
      });
    }
    function syncAllTabSelectionOnUiModeSwitch() {
      if (useConfigSplitView()) {
        if (expandedAusstattungIndex !== null) selectedAusIndex = expandedAusstattungIndex;
        expandedAusstattungIndex = null;
      } else if (selectedAusIndex !== null) {
        expandedAusstattungIndex = selectedAusIndex;
      }
    }
    function onConfigListUiChanged() {
      syncPopupConfigLayoutClass();
      syncAllTabSelectionOnUiModeSwitch();
      refreshKonfigHelpPanels();
      syncSplitToolbarVisibility();
      renderAusstattung();
      renderTechData();
      renderMergeConfig();
    }
    function mkChipInput(tokens, opts) {
      const { variant = "neutral", onChange, sortable = false, decorateChip } = opts || {};
      const wrap = document.createElement("div");
      wrap.className = "mc-chip-input" + (sortable ? " mc-chip-input--sortable" : "");
      let dragFrom = -1;
      const inp = document.createElement("input");
      inp.type = "text";
      inp.setAttribute("autocomplete", "off");
      inp.placeholder = opts && opts.placeholder ? opts.placeholder : "Hinzufügen…";
      function normDupSet(arr) {
        const seen = new Map();
        (arr || []).forEach((t) => {
          const k = String(t).trim().toLowerCase();
          if (k) seen.set(k, (seen.get(k) || 0) + 1);
        });
        return seen;
      }
      function applyChipEdit(index, raw, prevVal) {
        const trimmed = String(raw || "").trim();
        if (!trimmed) {
          tokens.splice(index, 1);
          onChange([...tokens]);
          return true;
        }
        if (trimmed === prevVal) return false;
        tokens[index] = trimmed;
        onChange([...tokens]);
        return true;
      }
      function startChipEdit(index, textEl) {
        if (wrap._chipEditEnd) wrap._chipEditEnd(true);
        const prev = tokens[index];
        const editInp = document.createElement("input");
        editInp.type = "text";
        editInp.className = "mc-chip__edit";
        editInp.value = prev;
        textEl.replaceWith(editInp);
        wrap.classList.add("mc-chip-input--editing");
        editInp.focus();
        editInp.select();
        let done = false;
        function finish(save) {
          if (done) return;
          done = true;
          wrap._chipEditEnd = null;
          wrap.classList.remove("mc-chip-input--editing");
          if (save) applyChipEdit(index, editInp.value, prev);
          renderChips();
        }
        wrap._chipEditEnd = finish;
        editInp.addEventListener("blur", () => {
          setTimeout(() => {
            if (done) return;
            if (document.activeElement === editInp) return;
            finish(true);
          }, 0);
        });
        editInp.addEventListener("keydown", (e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            finish(true);
          } else if (e.key === "Escape") {
            e.preventDefault();
            finish(false);
          }
        });
      }
      function bindChipText(textEl, index) {
        textEl.title = "Klicken zum Bearbeiten";
        textEl.addEventListener("mousedown", (e) => {
          e.preventDefault();
          e.stopPropagation();
          startChipEdit(index, textEl);
        });
      }
      function renderChips() {
        if (wrap._chipEditEnd) {
          wrap._chipEditEnd(true);
          return;
        }
        wrap.querySelectorAll(".mc-chip").forEach((c) => c.remove());
        const dup = normDupSet(tokens);
        (tokens || []).forEach((tok, i) => {
          const chip = document.createElement("span");
          const k = String(tok).trim().toLowerCase();
          chip.className = "mc-chip" + (variant === "warn" ? " mc-chip--warn" : "");
          if (dup.get(k) > 1) chip.classList.add("mc-chip--dup");
          if (sortable) bindChipDrag(chip, i);
          const textEl = document.createElement("span");
          textEl.className = "mc-chip__text";
          textEl.textContent = tok;
          bindChipText(textEl, i);
          chip.appendChild(textEl);
          const x = document.createElement("button");
          x.type = "button";
          x.className = "mc-chip__x";
          x.setAttribute("aria-label", "Entfernen");
          x.textContent = "×";
          x.addEventListener("click", (e) => {
            e.stopPropagation();
            if (wrap._chipEditEnd) wrap._chipEditEnd(true);
            tokens.splice(i, 1);
            onChange([...tokens]);
            renderChips();
          });
          chip.appendChild(x);
          if (decorateChip) decorateChip(chip, tok, i);
          wrap.insertBefore(chip, inp);
        });
      }
      function clearDropMarks() {
        wrap.querySelectorAll(".mc-chip--drop-before, .mc-chip--drop-after").forEach((c) => {
          c.classList.remove("mc-chip--drop-before", "mc-chip--drop-after");
        });
      }
      function bindChipDrag(chip, index) {
        const grip = document.createElement("span");
        grip.className = "mc-chip__grip";
        grip.textContent = "⠿";
        grip.title = "Ziehen zum Sortieren";
        grip.setAttribute("aria-hidden", "true");
        chip.appendChild(grip);
        chip.draggable = true;
        chip.addEventListener("dragstart", (e) => {
          if (wrap._chipEditEnd) wrap._chipEditEnd(true);
          dragFrom = index;
          chip.classList.add("mc-chip--dragging");
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", String(index));
          e.stopPropagation();
        });
        chip.addEventListener("dragend", (e) => {
          dragFrom = -1;
          chip.classList.remove("mc-chip--dragging");
          clearDropMarks();
          e.stopPropagation();
        });
        chip.addEventListener("dragover", (e) => {
          if (dragFrom < 0) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "move";
          const r = chip.getBoundingClientRect();
          const after = e.clientX > r.left + r.width / 2;
          clearDropMarks();
          if (dragFrom !== index) chip.classList.add(after ? "mc-chip--drop-after" : "mc-chip--drop-before");
        });
        chip.addEventListener("drop", (e) => {
          if (dragFrom < 0) return;
          e.preventDefault();
          e.stopPropagation();
          const r = chip.getBoundingClientRect();
          const after = e.clientX > r.left + r.width / 2;
          const from = dragFrom;
          dragFrom = -1;
          clearDropMarks();
          let to = index + (after ? 1 : 0);
          if (from < to) to--;
          if (from === to) return;
          const [moved] = tokens.splice(from, 1);
          tokens.splice(to, 0, moved);
          onChange([...tokens]);
          renderChips();
        });
      }
      function addToken(raw, keepInput) {
        const parts = String(raw).split(",").map((s) => s.trim()).filter(Boolean);
        if (!parts.length) return;
        if (wrap._chipEditEnd) wrap._chipEditEnd(true);
        let changed = false;
        parts.forEach((p) => {
          if (!tokens.some((t) => String(t).trim().toLowerCase() === p.toLowerCase())) {
            tokens.push(p);
            changed = true;
          }
        });
        if (changed) {
          onChange([...tokens]);
          renderChips();
        }
        if (!keepInput) inp.value = "";
      }
      inp.addEventListener("keydown", (e) => {
        if (wrap.querySelector(".mc-chip__edit")) return;
        if (e.key === "Enter" || e.key === ",") {
          e.preventDefault();
          addToken(inp.value);
        } else if (e.key === "Backspace" && !inp.value && tokens.length) {
          tokens.pop();
          onChange([...tokens]);
          renderChips();
        }
      });
      inp.addEventListener("blur", () => {
        if (wrap._chipEditEnd || wrap.querySelector(".mc-chip__edit")) return;
        if (inp.value.trim()) addToken(inp.value);
      });
      wrap.appendChild(inp);
      renderChips();
      return {
        wrap,
        focusInput: () => inp.focus(),
        refresh: renderChips,
        addTokens: (list) => addToken((list || []).join(","), true),
        removeIndices: (idxs) => {
          const drop2 = new Set(idxs || []);
          if (!drop2.size) return;
          for (let i = tokens.length - 1; i >= 0; i--) if (drop2.has(i)) tokens.splice(i, 1);
          onChange([...tokens]);
          renderChips();
        }
      };
    }
    function mkConfigSplitShell(tabId) {
      const root = document.createElement("div");
      root.className = "mc-config-split-root mc-config-split-root--" + tabId;
      const backdrop = document.createElement("div");
      backdrop.className = "mc-config-split__sheet-backdrop";
      const sheet = document.createElement("div");
      sheet.className = "mc-config-split__sheet";
      sheet.dataset.tab = tabId;
      const sheetHead = document.createElement("div");
      sheetHead.className = "mc-config-split__sheet-head";
      const sheetDone = mkBtn("ghost", "Fertig", () => closeEditorSheet());
      sheetHead.appendChild(sheetDone);
      const sheetBody = document.createElement("div");
      sheetBody.className = "mc-config-split__sheet-body";
      const split = document.createElement("div");
      split.className = "mc-config-split mc-config-split--" + tabId;
      const listScroll = document.createElement("div");
      listScroll.className = "mc-config-split__list-scroll";
      const list = document.createElement("div");
      list.className = "mc-config-split__list";
      listScroll.appendChild(list);
      const editor = document.createElement("div");
      editor.className = "mc-config-split__editor";
      split.appendChild(listScroll);
      split.appendChild(editor);
      root.appendChild(split);
      root.appendChild(backdrop);
      sheet.appendChild(sheetHead);
      sheet.appendChild(sheetBody);
      root.appendChild(sheet);
      function closeEditorSheet() {
        backdrop.classList.remove("mc-config-split__sheet-backdrop--open");
        sheet.classList.remove("mc-config-split__sheet--open");
        if (editor.parentElement !== split) split.appendChild(editor);
      }
      function openEditorSheet() {
        if (window.matchMedia("(min-width: 560px)").matches) return;
        sheetBody.innerHTML = "";
        sheetBody.appendChild(editor);
        backdrop.classList.add("mc-config-split__sheet-backdrop--open");
        sheet.classList.add("mc-config-split__sheet--open");
      }
      backdrop.addEventListener("click", closeEditorSheet);
      return { root, split, listScroll, list, editor, sheetBody, openEditorSheet, closeEditorSheet };
    }
    function mkSortDropdown(sortState, options, locked, onChange) {
      const wrap = document.createElement("div");
      wrap.className = "mc-toolbar-sort mc-toolbar-split-only";
      const lab = document.createElement("label");
      lab.textContent = "Sortierung";
      const sel = document.createElement("select");
      sel.disabled = false;
      options.forEach((o) => {
        const opt = document.createElement("option");
        opt.value = o.key + ":" + o.dir;
        opt.textContent = o.label;
        if (sortState.key === o.key && sortState.dir === o.dir) opt.selected = true;
        sel.appendChild(opt);
      });
      sel.addEventListener("change", () => {
        const [key, dir] = sel.value.split(":");
        sortState.key = key;
        sortState.dir = dir;
        onChange();
      });
      wrap.appendChild(lab);
      wrap.appendChild(sel);
      return wrap;
    }
    function mkSplitListItem(opts) {
      const row = document.createElement("div");
      row.className = "mc-card mc-config-split__list-item";
      if (opts.selected) row.classList.add("mc-config-split__list-item--selected");
      if (opts.inactive) row.classList.add("mc-config-split__list-item--inactive");
      if (opts.dragSection) row.dataset.dragSection = opts.dragSection;
      const controls = document.createElement("div");
      controls.className = "mc-config-split__list-item-controls";
      if (opts.handle) controls.appendChild(opts.handle);
      if (opts.toggleWrap) controls.appendChild(opts.toggleWrap);
      if (opts.favBtn) controls.appendChild(opts.favBtn);
      row.appendChild(controls);
      const main = document.createElement("div");
      main.className = "mc-config-split__list-item-main";
      if (opts.colorDot) main.appendChild(opts.colorDot);
      const lab = document.createElement("span");
      lab.className = "mc-config-split__list-item-label";
      lab.textContent = opts.label || "";
      if (opts.title) lab.title = opts.title;
      main.appendChild(lab);
      row.appendChild(main);
      if (opts.badges && opts.badges.length || opts.warn) {
        const meta = document.createElement("div");
        meta.className = "mc-config-split__list-item-meta";
        if (opts.badges && opts.badges.length) {
          const bw = document.createElement("span");
          bw.className = "mc-config-split__list-item-badges";
          opts.badges.forEach((t) => {
            const b = document.createElement("span");
            b.className = "mc-config-split__badge";
            b.textContent = t;
            bw.appendChild(b);
          });
          meta.appendChild(bw);
        }
        if (opts.warn) {
          const w = document.createElement("span");
          w.className = "mc-config-split__warn";
          w.textContent = "⚠";
          w.title = opts.warn;
          meta.appendChild(w);
        }
        row.appendChild(meta);
      }
      row.addEventListener("click", (e) => {
        if (e.target.closest("button, label, input, .mc-toggle, .mc-drag-handle, .mc-fav-btn")) return;
        opts.onSelect();
      });
      return row;
    }
    function fillEditorPlaceholder(editorEl, msg) {
      editorEl.innerHTML = "";
      const p = document.createElement("div");
      p.className = "mc-config-split__editor-placeholder";
      p.textContent = "Eintrag in der Liste wählen oder „+ Neu“ klicken.";
      editorEl.appendChild(p);
    }
    function fmtGewicht(w) {
      return String(Math.round(w * 10) / 10).replace(".", ",");
    }
    function standardPreisGewicht(item) {
      const key = (item && item.anzeige || "").trim().toLowerCase();
      const d = DEFAULT_PREIS_GEWICHT_BY_ANZEIGE[key];
      return typeof d === "number" ? d : null;
    }
    function wirksamesPreisGewicht(item) {
      return getPreisGewichtForConfig(item, mergePriceRating(aktuelleFeatureFlags.priceRating));
    }
    function mkPreisGewichtEditor(item, onChanged) {
      const wrap = document.createElement("div");
      wrap.className = "mc-weight-editor";
      const inp = document.createElement("input");
      inp.type = "number";
      inp.className = "mc-input mc-weight-editor__input";
      inp.min = "0";
      inp.max = "10";
      inp.step = "0.1";
      const std = standardPreisGewicht(item);
      inp.placeholder = std != null ? "Standard: " + fmtGewicht(std) : "leer = kein Gewicht";
      inp.value = typeof item.preisGewicht === "number" ? String(item.preisGewicht) : "";
      const hint = document.createElement("div");
      hint.className = "mc-weight-editor__hint";
      function syncHint() {
        const eff = wirksamesPreisGewicht(item);
        const src = typeof item.preisGewicht === "number" ? item.preisGewicht > 0 ? "eigener Wert" : "bewusst aus" : std != null ? "Standard" : "kein Gewicht";
        hint.textContent = "Wirksam: " + fmtGewicht(eff) + " Punkte (" + src + ") · 0 = aus, leer = Standard" + (item.aktiv ? "" : " · Eintrag ist inaktiv und zählt nicht");
      }
      inp.addEventListener("change", () => {
        const raw = inp.value.trim();
        const prev = item.preisGewicht;
        const next = raw === "" ? void 0 : clampNum(raw, 0, 10, 0);
        if (next === prev) {
          inp.value = typeof prev === "number" ? String(prev) : "";
          return;
        }
        pushUndo({ kind: "ausstattung", data: snapshotAus() });
        if (next === void 0) delete item.preisGewicht;
        else item.preisGewicht = next;
        inp.value = typeof item.preisGewicht === "number" ? String(item.preisGewicht) : "";
        markDirty();
        syncHint();
        if (onChanged) onChanged();
      });
      syncHint();
      wrap.appendChild(inp);
      wrap.appendChild(hint);
      return wrap;
    }
    function mkConfigSplitEditorField(labelText, el) {
      const grp = document.createElement("div");
      grp.className = "mc-config-split__editor-field";
      const lb = document.createElement("div");
      lb.className = "mc-label-sm";
      lb.textContent = labelText;
      grp.appendChild(lb);
      grp.appendChild(el);
      return grp;
    }
    function mkConfigSplitEditorCheck(checked, checkTitle, hint, onChange) {
      const lab = document.createElement("label");
      lab.className = "mc-config-split__editor-check";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = !!checked;
      cb.addEventListener("change", () => onChange(cb.checked));
      const txt = document.createElement("span");
      txt.className = "mc-config-split__editor-check-text";
      const tTitle = document.createElement("span");
      tTitle.className = "mc-config-split__editor-check-title";
      tTitle.textContent = checkTitle;
      txt.appendChild(tTitle);
      if (hint) {
        const tHint = document.createElement("span");
        tHint.className = "mc-config-split__editor-check-hint";
        tHint.textContent = hint;
        txt.appendChild(tHint);
      }
      lab.appendChild(cb);
      lab.appendChild(txt);
      return { lab, cb };
    }
    function mkConfigSplitOptionsField(checks) {
      const optionsField = document.createElement("div");
      optionsField.className = "mc-config-split__editor-field";
      const lbOpt = document.createElement("div");
      lbOpt.className = "mc-label-sm";
      lbOpt.textContent = "Optionen";
      const optionsBox = document.createElement("div");
      optionsBox.className = "mc-config-split__editor-options";
      checks.forEach((c) => {
        optionsBox.appendChild(mkConfigSplitEditorCheck(c.checked, c.title, c.hint, c.onChange).lab);
      });
      optionsField.appendChild(lbOpt);
      optionsField.appendChild(optionsBox);
      return optionsField;
    }
    function mkConfigSplitEditorFooter() {
      const footer = document.createElement("div");
      footer.className = "mc-config-split__editor-footer";
      return footer;
    }
    function pinEditorHeader(editor) {
      const title2 = editor.querySelector(":scope > .mc-config-split__editor-title");
      const actions = editor.querySelector(".mc-config-split__editor-actions");
      if (!title2 || !actions) return;
      const head2 = document.createElement("div");
      head2.className = "mc-config-split__editor-head";
      editor.insertBefore(head2, title2);
      head2.appendChild(title2);
      head2.appendChild(actions);
    }
    function mkConfigSplitEditorActions() {
      const actions = document.createElement("div");
      actions.className = "mc-config-split__editor-actions";
      return actions;
    }
    function mkToggle(checked, onChange) {
      const lab = document.createElement("label");
      lab.className = "mc-toggle";
      const inp = document.createElement("input");
      inp.type = "checkbox";
      inp.checked = !!checked;
      const span = document.createElement("span");
      lab.appendChild(inp);
      lab.appendChild(span);
      inp.addEventListener("change", () => onChange(inp.checked));
      return lab;
    }
    let mergeModifierExpandedEl = null;
    function mkMergeModifierField(group, rowEl) {
      const ta = document.createElement("textarea");
      ta.className = "mc-input mc-merge-modifier";
      ta.rows = 1;
      ta.value = (group.order || []).join(", ");
      ta.placeholder = "Modifier, kommagetrennt";
      ta.title = "Reihenfolge der Zusätze, z. B. beheizbar, anklappbar, elektr. verstellbar";
      ta.setAttribute("autocomplete", "off");
      function applyOrder() {
        group.order = ta.value.split(",").map((s) => s.trim()).filter(Boolean);
        markDirty();
        refreshValidationUI();
      }
      function resizeExpanded() {
        ta.style.height = "auto";
        const h = Math.max(38, Math.min(ta.scrollHeight + 2, 200));
        ta.style.height = h + "px";
      }
      function collapse() {
        if (mergeModifierExpandedEl === ta) mergeModifierExpandedEl = null;
        ta.classList.remove("mc-merge-modifier--expanded");
        if (rowEl) rowEl.classList.remove("mc-merge-row--modifier-open");
        ta.style.height = "";
      }
      function expand() {
        if (mergeModifierExpandedEl && mergeModifierExpandedEl !== ta) {
          mergeModifierExpandedEl.blur();
        }
        mergeModifierExpandedEl = ta;
        ta.classList.add("mc-merge-modifier--expanded");
        if (rowEl) rowEl.classList.add("mc-merge-row--modifier-open");
        resizeExpanded();
      }
      ta.addEventListener("focus", expand);
      ta.addEventListener("input", () => {
        applyOrder();
        if (ta.classList.contains("mc-merge-modifier--expanded")) resizeExpanded();
      });
      ta.addEventListener("blur", () => {
        applyOrder();
        collapse();
      });
      return ta;
    }
    function namedColorToHex(name) {
      const m = { orange: "#ff9800", red: "#f44336", green: "#4caf50", blue: "#2196f3", purple: "#9c27b0" };
      const k = String(name || "").trim().toLowerCase();
      return m[k] || "";
    }
    function normalizeHexColor(v) {
      let s = String(v || "").trim();
      if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
      const n = namedColorToHex(s);
      return n || "#66ff66";
    }
    function mkColorInput(value, onChange, opts) {
      const styledPicker = !!(opts && opts.styledPicker);
      const wrap = document.createElement("div");
      wrap.className = "mc-color-row";
      const hex = normalizeHexColor(value);
      const colorInp = document.createElement("input");
      colorInp.type = "color";
      colorInp.value = hex;
      colorInp.className = "mc-input" + (styledPicker ? " mc-color-native-hidden" : "");
      const textInp = document.createElement("input");
      textInp.type = "text";
      textInp.className = "mc-input mc-color-hex-input";
      textInp.value = value || "";
      textInp.placeholder = "#66ff66";
      let swatch = null;
      function syncSwatch() {
        if (swatch) swatch.style.background = normalizeHexColor(textInp.value || value);
      }
      function applyFromPicker() {
        textInp.value = colorInp.value;
        onChange(colorInp.value);
        syncSwatch();
      }
      textInp.addEventListener("input", () => {
        const h = normalizeHexColor(textInp.value);
        colorInp.value = h;
        onChange(textInp.value.trim());
        syncSwatch();
      });
      colorInp.addEventListener("input", applyFromPicker);
      if (styledPicker) {
        swatch = document.createElement("button");
        swatch.type = "button";
        swatch.className = "mc-config-split__editor-color-swatch";
        swatch.title = "Farbe wählen";
        syncSwatch();
        swatch.addEventListener("click", () => colorInp.click());
        wrap.appendChild(swatch);
      }
      wrap.appendChild(colorInp);
      wrap.appendChild(textInp);
      return wrap;
    }
    function mkDragHandle(enabled) {
      const h = document.createElement("div");
      h.className = "mc-drag-handle" + (enabled === false ? " mc-drag-handle--disabled" : "");
      h.textContent = "⋮⋮";
      h.title = enabled === false ? "Manuelle Reihenfolge im Config-Tab aktivieren (Bereich + Modus „Manuell“)" : "Ziehen zum Sortieren (nur vertikal)";
      h.draggable = false;
      return h;
    }
    const activeDragCancels = new Set();
    const cleanupOnClose = new Set();
    function setupListDragReorder(opts) {
      const {
        container,
        handle,
        card,
        indexAttr,
        getFromIndex,
        isEnabled,
        getSection,
        canDropInSection,
        onDrop
      } = opts;
      if (!isEnabled()) return;
      let dragFrom = null;
      let placeholder = null;
      let floatPreview = null;
      let slotHeight = 48;
      let activePointerId = null;
      let dragOffsetY = 0;
      let dragAnchorLeft = 0;
      let dragWidth = 0;
      let lastClientY = 0;
      let scrollParent = null;
      let autoScrollRaf = null;
      const SCROLL_EDGE_PX = 96;
      const SCROLL_MAX_PX = 28;
      let dragScrollLoopActive = false;
      function cardIndex(el) {
        return parseInt(el.getAttribute(indexAttr), 10);
      }
      function listCards() {
        return [...container.querySelectorAll(".mc-card[" + indexAttr + "]")].filter((c) => !c.classList.contains("mc-card--drag-source-hidden"));
      }
      function eligibleCards() {
        const all = listCards();
        if (!canDropInSection || !getSection) return all;
        const fromSec = getSection(card);
        return all.filter((c) => canDropInSection(fromSec, getSection(c)));
      }
      function getScrollParent() {
        if (scrollParent) return scrollParent;
        const listPane = container.closest(".mc-config-split__list-scroll");
        if (listPane) {
          scrollParent = listPane;
          return scrollParent;
        }
        const preferred = container.closest(".mc-popup__scroll");
        let best = null;
        let bestOverflow = 0;
        let p = container;
        while (p) {
          const overflow = p.scrollHeight - p.clientHeight;
          if (overflow > bestOverflow) {
            const oy = window.getComputedStyle(p).overflowY;
            if (oy === "auto" || oy === "scroll" || oy === "overlay" || p.classList.contains("mc-popup__scroll")) {
              best = p;
              bestOverflow = overflow;
            }
          }
          p = p.parentElement;
        }
        scrollParent = best || preferred || container;
        return scrollParent;
      }
      function getEdgeViewportRect() {
        const sp = getScrollParent();
        const sr = sp.getBoundingClientRect();
        return { top: sr.top, bottom: sr.bottom, scrollEl: sp };
      }
      function getPopupClipRect() {
        const popup2 = container.closest(".mc-popup");
        return popup2 ? popup2.getBoundingClientRect() : null;
      }
      function clampFloatPreviewBox(top, left, width, height) {
        const pr = getPopupClipRect();
        if (!pr) return { top, left, width };
        const w = Math.min(width, Math.max(0, pr.right - pr.left));
        const l = Math.max(pr.left, Math.min(pr.right - w, left));
        const h = height || slotHeight;
        const t = Math.max(pr.top, Math.min(pr.bottom - h, top));
        return { top: t, left: l, width: w };
      }
      function stopAutoScroll() {
        dragScrollLoopActive = false;
        if (autoScrollRaf) cancelAnimationFrame(autoScrollRaf);
        autoScrollRaf = null;
      }
      function syncFloatAnchorX() {
        const cr = container.getBoundingClientRect();
        const box = clampFloatPreviewBox(cr.top, cr.left, cr.width, slotHeight);
        dragAnchorLeft = box.left;
        dragWidth = box.width;
        if (floatPreview) {
          floatPreview.style.left = box.left + "px";
          floatPreview.style.width = box.width + "px";
        }
      }
      function applyAutoScroll(clientY) {
        const vp = getEdgeViewportRect();
        const sp = vp.scrollEl;
        const maxTop = Math.max(0, sp.scrollHeight - sp.clientHeight);
        if (maxTop < 1) return false;
        let delta = 0;
        if (clientY < vp.top) {
          delta = -SCROLL_MAX_PX;
        } else if (clientY < vp.top + SCROLL_EDGE_PX) {
          const power = (vp.top + SCROLL_EDGE_PX - clientY) / SCROLL_EDGE_PX;
          delta = -Math.max(5, Math.round(SCROLL_MAX_PX * Math.min(1, power)));
        } else if (clientY > vp.bottom) {
          delta = SCROLL_MAX_PX;
        } else if (clientY > vp.bottom - SCROLL_EDGE_PX) {
          const power = (clientY - (vp.bottom - SCROLL_EDGE_PX)) / SCROLL_EDGE_PX;
          delta = Math.max(5, Math.round(SCROLL_MAX_PX * Math.min(1, power)));
        }
        if (delta === 0) return false;
        const before = sp.scrollTop;
        sp.scrollBy(0, delta);
        if (sp.scrollTop === before) {
          sp.scrollTop = Math.max(0, Math.min(maxTop, before + delta));
        }
        if (sp.scrollTop === before) return false;
        syncFloatAnchorX();
        return true;
      }
      function dragScrollLoop() {
        if (!dragScrollLoopActive || dragFrom === null) {
          stopAutoScroll();
          return;
        }
        applyAutoScroll(lastClientY);
        updatePlaceholderAtY(lastClientY);
        updateFloatPreviewY(lastClientY);
        autoScrollRaf = requestAnimationFrame(dragScrollLoop);
      }
      function startDragScrollLoop() {
        if (dragScrollLoopActive) return;
        dragScrollLoopActive = true;
        if (autoScrollRaf === null) autoScrollRaf = requestAnimationFrame(dragScrollLoop);
      }
      function clearDragUi() {
        stopAutoScroll();
        scrollParent = null;
        container.classList.remove("mc-list-dragging");
        handle.classList.remove("mc-drag-handle--active");
        container.querySelectorAll(".mc-card--drop-target").forEach((el) => el.classList.remove("mc-card--drop-target"));
        card.classList.remove("mc-card--drag-source-hidden");
        card.style.display = "";
        if (floatPreview && floatPreview.parentNode) floatPreview.remove();
        floatPreview = null;
        if (placeholder && placeholder.parentNode) placeholder.remove();
        placeholder = null;
        dragFrom = null;
        activePointerId = null;
      }
      function createFloatPreview(pointerY) {
        const rect = card.getBoundingClientRect();
        dragOffsetY = pointerY - rect.top;
        dragAnchorLeft = rect.left;
        dragWidth = rect.width;
        floatPreview = card.cloneNode(true);
        floatPreview.classList.add("mc-drag-float");
        floatPreview.classList.remove("mc-card--drag-source-hidden");
        floatPreview.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
        floatPreview.style.position = "fixed";
        floatPreview.style.zIndex = "2147483647";
        floatPreview.style.margin = "0";
        const popup2 = container.closest(".mc-popup");
        (popup2 || document.body).appendChild(floatPreview);
        const h = floatPreview.offsetHeight || slotHeight;
        const box = clampFloatPreviewBox(pointerY - dragOffsetY, dragAnchorLeft, dragWidth, h);
        dragAnchorLeft = box.left;
        dragWidth = box.width;
        floatPreview.style.left = box.left + "px";
        floatPreview.style.top = box.top + "px";
        floatPreview.style.width = box.width + "px";
      }
      function updateFloatPreviewY(pointerY) {
        if (!floatPreview) return;
        const h = floatPreview.offsetHeight || slotHeight;
        const box = clampFloatPreviewBox(pointerY - dragOffsetY, dragAnchorLeft, dragWidth, h);
        floatPreview.style.top = box.top + "px";
        floatPreview.style.left = box.left + "px";
        floatPreview.style.width = box.width + "px";
      }
      function ensurePlaceholder() {
        if (!placeholder) {
          placeholder = document.createElement("div");
          placeholder.className = "mc-drop-placeholder";
          placeholder.setAttribute("aria-hidden", "true");
        }
        placeholder.style.height = Math.max(28, slotHeight) + "px";
        return placeholder;
      }
      function findInsertBeforeCard(clientY) {
        const cards = eligibleCards();
        if (!cards.length) return null;
        for (const c of cards) {
          const r = c.getBoundingClientRect();
          if (clientY < r.top + r.height / 2) return c;
        }
        return null;
      }
      function updatePlaceholderAtY(clientY) {
        const ph = ensurePlaceholder();
        const before = findInsertBeforeCard(clientY);
        container.querySelectorAll(".mc-card--drop-target").forEach((el) => el.classList.remove("mc-card--drop-target"));
        if (before) {
          before.classList.add("mc-card--drop-target");
          if (ph.nextSibling !== before) before.parentNode.insertBefore(ph, before);
        } else {
          const cards = eligibleCards();
          const last = cards[cards.length - 1];
          if (last) {
            last.classList.add("mc-card--drop-target");
            const after = last.nextSibling;
            if (ph !== after) last.parentNode.insertBefore(ph, after);
          } else if (!ph.parentNode) {
            container.appendChild(ph);
          }
        }
      }
      function computeToIndex() {
        if (!placeholder || !placeholder.parentNode || dragFrom === null) return dragFrom;
        let next = placeholder.nextElementSibling;
        while (next) {
          if (next.matches && next.matches(".mc-card[" + indexAttr + "]") && !next.classList.contains("mc-card--drag-source-hidden")) {
            return cardIndex(next);
          }
          next = next.nextElementSibling;
        }
        const cards = eligibleCards();
        if (!cards.length) return dragFrom;
        const lastIdx = cardIndex(cards[cards.length - 1]);
        return lastIdx + 1;
      }
      function detachDragListeners() {
        activeDragCancels.delete(abortPointerDrag);
        stopAutoScroll();
        document.removeEventListener("pointermove", onPointerMove, true);
        document.removeEventListener("pointerup", onPointerUp, true);
        document.removeEventListener("pointercancel", onPointerUp, true);
        handle.removeEventListener("pointermove", onPointerMove);
        try {
          handle.releasePointerCapture(activePointerId);
        } catch (_e) {
        }
      }
      function abortPointerDrag() {
        detachDragListeners();
        if (dragFrom === null) return;
        clearDragUi();
      }
      function endPointerDrag() {
        detachDragListeners();
        if (dragFrom === null) return;
        const from = dragFrom;
        const to = computeToIndex();
        clearDragUi();
        if (from === to) return;
        onDrop(from, to);
      }
      function onPointerMove(e) {
        if (dragFrom === null || e.pointerId !== activePointerId) return;
        e.preventDefault();
        lastClientY = e.clientY;
        updatePlaceholderAtY(lastClientY);
        updateFloatPreviewY(lastClientY);
      }
      function onPointerUp(e) {
        if (e.pointerId !== activePointerId) return;
        endPointerDrag();
      }
      handle.addEventListener("pointerdown", (e) => {
        if (!isEnabled() || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        dragFrom = getFromIndex();
        activePointerId = e.pointerId;
        lastClientY = e.clientY;
        scrollParent = null;
        slotHeight = card.offsetHeight || 48;
        container.classList.add("mc-list-dragging");
        handle.classList.add("mc-drag-handle--active");
        createFloatPreview(e.clientY);
        card.classList.add("mc-card--drag-source-hidden");
        card.style.display = "none";
        ensurePlaceholder();
        updatePlaceholderAtY(e.clientY);
        startDragScrollLoop();
        try {
          handle.setPointerCapture(e.pointerId);
        } catch (_e) {
        }
        activeDragCancels.add(abortPointerDrag);
        handle.addEventListener("pointermove", onPointerMove);
        document.addEventListener("pointermove", onPointerMove, true);
        document.addEventListener("pointerup", onPointerUp, true);
        document.addEventListener("pointercancel", onPointerUp, true);
      });
    }
    function getAusListOrder() {
      return mergeListOrder(aktuelleFeatureFlags.listOrder);
    }
    function isPopupManualScope(scopeKey) {
      const lo = getAusListOrder();
      if (lo.mode !== "manual") return false;
      return !!(lo.scopes && lo.scopes[scopeKey]);
    }
    function ausDragEnabledForSection(section) {
      if (!isPopupManualScope("ausstattung") && !isPopupManualScope("ausstattungFavorites")) return false;
      if (isPopupManualScope("ausstattung")) return true;
      return section === "fav" && isPopupManualScope("ausstattungFavorites");
    }
    function ausShowsDragHandles() {
      return isPopupManualScope("ausstattung") || isPopupManualScope("ausstattungFavorites");
    }
    function mkAusDragSpacer() {
      const sp = document.createElement("div");
      sp.className = "mc-drag-spacer";
      sp.setAttribute("aria-hidden", "true");
      return sp;
    }
    function techDragEnabled() {
      return isPopupManualScope("tech");
    }
    function listOrderMetaHint(kind) {
      const lo = getAusListOrder();
      const split = useConfigSplitView();
      if (lo.mode === "manual") {
        if (kind === "aus") {
          const parts = [];
          if (isPopupManualScope("ausstattung")) parts.push("gesamte Liste");
          else if (isPopupManualScope("ausstattungFavorites")) parts.push("Favoriten");
          let msg = "Manuelle Reihenfolge" + (parts.length ? " (" + parts.join(", ") + ")" : "");
          if (split && columnSortLockedForAus()) msg += " · Sort-Dropdown deaktiviert";
          if (ausShowsDragHandles()) msg += " · Ziehen (⋮⋮) zum Sortieren";
          return msg;
        }
        if (kind === "tech" && isPopupManualScope("tech")) {
          let msg = "Manuelle Reihenfolge (Tech) · Ziehen (⋮⋮) zum Sortieren";
          if (split && columnSortLockedForTech()) msg += " · Sort-Dropdown deaktiviert";
          return msg;
        }
      }
      return "";
    }
    function columnSortLockedForAus() {
      const lo = getAusListOrder();
      return lo.mode === "manual" && (isPopupManualScope("ausstattung") || isPopupManualScope("ausstattungFavorites"));
    }
    function columnSortLockedForTech() {
      return isPopupManualScope("tech");
    }
    function mkSearchBox(placeholder, onInput) {
      const box = document.createElement("div");
      box.className = "mc-searchbox";
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("width", "16");
      svg.setAttribute("height", "16");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.style.opacity = "0.55";
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("fill", "currentColor");
      path.setAttribute("d", "M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z");
      svg.appendChild(path);
      const inp = document.createElement("input");
      inp.type = "search";
      inp.placeholder = placeholder;
      inp.autocomplete = "off";
      const clear = document.createElement("button");
      clear.type = "button";
      clear.className = "mc-search-clear";
      clear.textContent = "×";
      clear.title = "Leeren";
      clear.style.display = "none";
      function emit() {
        onInput(inp.value);
      }
      inp.addEventListener("input", () => {
        clear.style.display = inp.value ? "block" : "none";
        emit();
      });
      clear.addEventListener("click", () => {
        inp.value = "";
        clear.style.display = "none";
        emit();
      });
      box.appendChild(svg);
      box.appendChild(inp);
      box.appendChild(clear);
      box._input = inp;
      return box;
    }
    function mkEmptyState(text) {
      const d = document.createElement("div");
      d.className = "mc-empty";
      d.textContent = text;
      return d;
    }
    function compareBoolVal(v) {
      return v === true ? 1 : 0;
    }
    function sortIndices(indices, items, key, dir, valueFn) {
      if (!key || key === "config") return [...indices];
      const mult = dir === "desc" ? -1 : 1;
      return [...indices].sort((ia, ib) => {
        const va = valueFn(items[ia], ia, key);
        const vb = valueFn(items[ib], ib, key);
        let cmp = 0;
        if (typeof va === "boolean" || typeof vb === "boolean") {
          cmp = compareBoolVal(va) - compareBoolVal(vb);
        } else if (typeof va === "number" && typeof vb === "number") {
          cmp = va - vb;
        } else {
          cmp = String(va ?? "").localeCompare(String(vb ?? ""), void 0, { sensitivity: "base" });
        }
        if (cmp === 0) return ia - ib;
        return mult * cmp;
      });
    }
    function partitionFavoriteIndices(indices, items) {
      const fav = [];
      const rest = [];
      indices.forEach((i) => {
        if (items[i] && items[i].favorit === true) fav.push(i);
        else rest.push(i);
      });
      return { fav, rest };
    }
    function mkSectionHead(text) {
      const h = document.createElement("div");
      h.className = "mc-section-head";
      h.textContent = text;
      return h;
    }
    function mkSectionDivider() {
      const d = document.createElement("hr");
      d.className = "mc-section-divider";
      return d;
    }
    function mkColSortBtn(label, sortKey, title2, getState, setState, onChange, opts) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mc-col-sort-btn" + (opts && opts.left ? " mc-col-sort-btn--left" : "");
      btn.title = title2 || "Nach „" + label + "“ sortieren (Klick wechselt ↑/↓)";
      function syncBtn() {
        const s = getState();
        const on = s.key === sortKey;
        btn.classList.toggle("mc-col-sort-btn--active", on);
        btn.textContent = label + (on ? s.dir === "asc" ? " ↑" : " ↓" : "");
      }
      btn.addEventListener("click", () => {
        const s = getState();
        if (s.key === sortKey) setState({ key: sortKey, dir: s.dir === "asc" ? "desc" : "asc" });
        else setState({ key: sortKey, dir: "asc" });
        onChange();
      });
      btn._syncColSort = syncBtn;
      syncBtn();
      return btn;
    }
    function mkColumnSortHeader(rootClass, cells, getState, setState, onChange, gridClass) {
      const row = document.createElement("div");
      row.className = "mc-col-sort-header " + rootClass + (gridClass ? " " + gridClass : "");
      const syncFns = [];
      cells.forEach((cell) => {
        if (cell.spacer) {
          const sp = document.createElement("span");
          sp.className = "mc-col-sort-spacer " + cell.spacer;
          sp.setAttribute("aria-hidden", "true");
          row.appendChild(sp);
          return;
        }
        const btn = mkColSortBtn(cell.label, cell.key, cell.title, getState, setState, onChange, cell);
        syncFns.push(btn._syncColSort);
        row.appendChild(btn);
      });
      row._syncColSort = () => syncFns.forEach((fn) => fn());
      return row;
    }
    function mkFavBtn(item, onToggle) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mc-fav-btn" + (item.favorit === true ? " mc-fav-btn--on" : "");
      btn.textContent = item.favorit === true ? "★" : "☆";
      btn.title = item.favorit === true ? "Favorit entfernen" : "Als Favorit markieren";
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        item.favorit = !item.favorit;
        markDirty();
        onToggle();
      });
      return btn;
    }
    const overlay = document.createElement("div");
    overlay.id = "mobilede-config-overlay";
    overlay.className = "mc-overlay-root";
    Object.assign(overlay.style, {
      position: "fixed",
      top: "0",
      left: "0",
      right: "0",
      bottom: "0",
      width: "100vw",
      height: "100vh",
      zIndex: String(POPUP_OVERLAY_Z_INDEX),
      backgroundColor: "rgba(0, 0, 0, 0.72)",
      opacity: "0",
      transition: "opacity 0.25s ease",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: "16px",
      boxSizing: "border-box"
    });
    document.body.appendChild(overlay);
    const toastHost = document.createElement("div");
    toastHost.className = "mc-toast-host";
    overlay.appendChild(toastHost);
    function showToast(msg, kind) {
      const t = document.createElement("div");
      t.className = "mc-toast mc-toast--" + (kind === "success" ? "success" : kind === "warn" ? "warn" : "error");
      t.textContent = msg;
      toastHost.appendChild(t);
      setTimeout(() => {
        t.style.opacity = "0";
        t.style.transition = "opacity .35s";
        setTimeout(() => t.remove(), 400);
      }, 3200);
    }
    window.__mobiledeShowToast = showToast;
    function confirmAsync(msg, opts) {
      return new Promise((resolve) => {
        const back = document.createElement("div");
        back.className = "mc-modal-backdrop";
        const modal = document.createElement("div");
        modal.className = "mc-modal";
        const p = document.createElement("p");
        p.textContent = msg;
        const row = document.createElement("div");
        row.className = "mc-modal-actions";
        const no = mkBtn("ghost", "Abbrechen", () => {
          back.remove();
          resolve(false);
        });
        const yes = mkBtn(
          opts && opts.danger ? "danger" : "primary",
          opts && opts.yesLabel || "Bestätigen",
          () => {
            back.remove();
            resolve(true);
          }
        );
        row.appendChild(no);
        row.appendChild(yes);
        modal.appendChild(p);
        modal.appendChild(row);
        back.appendChild(modal);
        overlay.appendChild(back);
        if (opts && opts.focusCancel) no.focus();
        else yes.focus();
      });
    }
    function confirmSaveWithChangelog(changes) {
      return new Promise((resolve) => {
        const back = document.createElement("div");
        back.className = "mc-modal-backdrop";
        const modal = document.createElement("div");
        modal.className = "mc-modal mc-modal--wide";
        const h = document.createElement("h3");
        h.className = "mc-modal__title";
        h.textContent = "Änderungen speichern?";
        const ul = document.createElement("ul");
        ul.className = "mc-changelog";
        changes.forEach((line) => {
          const li = document.createElement("li");
          li.textContent = line;
          ul.appendChild(li);
        });
        const row = document.createElement("div");
        row.className = "mc-modal-actions";
        const no = mkBtn("ghost", "Abbrechen", () => {
          back.remove();
          resolve(false);
        });
        const yes = mkBtn("primary", "Speichern", () => {
          back.remove();
          resolve(true);
        });
        row.appendChild(no);
        row.appendChild(yes);
        modal.appendChild(h);
        modal.appendChild(ul);
        modal.appendChild(row);
        back.appendChild(modal);
        overlay.appendChild(back);
        yes.focus();
      });
    }
    function escListener(e) {
      var _a;
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const modals = overlay.querySelectorAll(".mc-modal-backdrop");
      if (modals.length) {
        (_a = modals[modals.length - 1].querySelector(".mc-modal-actions button")) == null ? void 0 : _a.click();
        return;
      }
      tryCloseFromUser();
    }
    document.addEventListener("keydown", escListener);
    function removeOverlay() {
      for (const cancel of [...activeDragCancels]) cancel();
      activeDragCancels.clear();
      for (const fn of cleanupOnClose) {
        try {
          fn();
        } catch (_e) {
        }
      }
      cleanupOnClose.clear();
      purgeListDragArtifacts();
      document.removeEventListener("keydown", escListener);
      document.body.style.overflow = prevBodyOverflow;
      try {
        delete window.__mobiledeShowToast;
      } catch (_e) {
        window.__mobiledeShowToast = void 0;
      }
      overlay.remove();
    }
    let closeConfirmOpen = false;
    async function tryCloseFromUser() {
      if (!dirty) {
        removeOverlay();
        return;
      }
      if (closeConfirmOpen) return;
      closeConfirmOpen = true;
      try {
        const ok = await confirmAsync("Ungespeicherte Änderungen verwerfen und schließen?", {
          yesLabel: "Verwerfen",
          danger: true,
          focusCancel: true
        });
        if (ok) removeOverlay();
      } finally {
        closeConfirmOpen = false;
      }
    }
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) tryCloseFromUser();
    });
    function pushUndo(entry) {
      if (undoStack.length >= 10) undoStack.shift();
      undoStack.push(entry);
      syncUndoBtn();
    }
    function snapshotAus() {
      return JSON.parse(JSON.stringify(aktuelleAusstattungsKonfig));
    }
    function snapshotTech() {
      return JSON.parse(JSON.stringify(aktuelleTechKonfigurationen));
    }
    function snapshotMerge() {
      return JSON.parse(JSON.stringify(aktuelleMergeGruppen));
    }
    function snapshotFlags() {
      return JSON.parse(JSON.stringify(aktuelleFeatureFlags));
    }
    function pushFlagsUndo() {
      pushUndo({ kind: "flags", data: snapshotFlags() });
    }
    let undoBtnRef = null;
    function syncUndoBtn() {
      if (undoBtnRef) undoBtnRef.disabled = undoStack.length === 0;
    }
    function restoreFlags(restored) {
      restored.priceRating = mergePriceRating(restored.priceRating);
      restored.listOrder = mergeListOrder(restored.listOrder);
      restored.srpSort = mergeSrpSort(restored.srpSort);
      restored.debug = aktuelleFeatureFlags.debug;
      restored.priceRatingDebug = aktuelleFeatureFlags.priceRatingDebug;
      restored.priceRatingPerfDebug = aktuelleFeatureFlags.priceRatingPerfDebug;
      aktuelleFeatureFlags = restored;
    }
    function performUndo() {
      const u = undoStack.pop();
      if (!u) return;
      if (u.kind === "all") {
        restoreFlags(u.flags);
        aktuelleAusstattungsKonfig = u.aus;
        aktuelleTechKonfigurationen = u.tech;
        aktuelleMergeGruppen = u.merge;
      } else if (u.kind === "ausstattung") aktuelleAusstattungsKonfig = u.data;
      else if (u.kind === "tech") aktuelleTechKonfigurationen = u.data;
      else if (u.kind === "merge") aktuelleMergeGruppen = u.data;
      else if (u.kind === "flags") restoreFlags(u.data);
      markDirty();
      renderAusstattung();
      renderTechData();
      renderMergeConfig();
      renderConfig();
      refreshExportArea();
      refreshValidationUI();
      updateTabBadges();
      showToast("Letzte Änderung rückgängig gemacht", "success");
      syncUndoBtn();
      recomputeDirty();
    }
    const popup = document.createElement("div");
    popup.className = "mc-popup";
    popup.tabIndex = -1;
    popupRef = popup;
    const head = document.createElement("div");
    head.className = "mc-popup__head";
    const headRow = document.createElement("div");
    headRow.className = "mc-popup__head-row";
    const titleBlock = document.createElement("div");
    const title = document.createElement("h2");
    title.className = "mc-popup__title";
    title.textContent = "Konfiguration";
    const ver = document.createElement("div");
    ver.className = "mc-popup__ver";
    ver.textContent = "Skript UI v" + SCRIPT_UI_VERSION + " · Schema " + SCHEMA_VERSION;
    titleBlock.appendChild(title);
    titleBlock.appendChild(ver);
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "mc-icon-btn";
    closeBtn.setAttribute("aria-label", "Schließen");
    closeBtn.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M18.3 5.71a1 1 0 00-1.41 0L12 10.59 7.11 5.7A1 1 0 105.7 7.11L10.59 12 5.7 16.89a1 1 0 101.41 1.41L12 13.41l4.89 4.89a1 1 0 001.41-1.41L13.41 12l4.89-4.89a1 1 0 000-1.4z"/></svg>';
    closeBtn.addEventListener("click", tryCloseFromUser);
    headRow.appendChild(titleBlock);
    headRow.appendChild(closeBtn);
    head.appendChild(headRow);
    const tabStrip = document.createElement("div");
    tabStrip.className = "mc-tabs-strip";
    tabStrip.setAttribute("role", "tablist");
    head.appendChild(tabStrip);
    const scroll = document.createElement("div");
    scroll.className = "mc-popup__scroll";
    const panelAus = document.createElement("div");
    panelAus.className = "mc-panel mc-panel--active";
    panelAus.setAttribute("role", "tabpanel");
    const panelTech = document.createElement("div");
    panelTech.className = "mc-panel";
    panelTech.setAttribute("role", "tabpanel");
    const panelMerge = document.createElement("div");
    panelMerge.className = "mc-panel";
    const panelIE = document.createElement("div");
    panelIE.className = "mc-panel";
    const panelConfig = document.createElement("div");
    panelConfig.className = "mc-panel";
    panelConfig.setAttribute("role", "tabpanel");
    scroll.appendChild(panelAus);
    scroll.appendChild(panelTech);
    scroll.appendChild(panelMerge);
    scroll.appendChild(panelIE);
    scroll.appendChild(panelConfig);
    const footWrap = document.createElement("div");
    footWrap.style.position = "relative";
    const issuePop = document.createElement("div");
    issuePop.className = "mc-issue-pop";
    const foot = document.createElement("div");
    foot.className = "mc-popup__foot";
    const footLeft = document.createElement("div");
    footLeft.className = "mc-foot-left";
    const statusBtn = document.createElement("button");
    statusBtn.type = "button";
    statusBtn.className = "mc-status-btn mc-status-ok";
    statusBtn.textContent = "✔ Alles ok";
    const footRight = document.createElement("div");
    footRight.className = "mc-foot-right";
    const undoBtn = mkBtn("ghost", "Rückgängig", () => performUndo());
    undoBtn.disabled = true;
    undoBtnRef = undoBtn;
    const footerResetHandlers = [null, null, null, null, null];
    const btnResetTab = mkBtn("ghost", "Auf Standard zurücksetzen…", () => {
      const fn = footerResetHandlers[activeTabIndex];
      if (fn) fn();
    });
    btnResetTab.classList.add("mc-foot-reset", "mc-foot-reset--subtle");
    btnResetTab.title = "Diesen Reiter auf die Standardwerte zurücksetzen (mit Rückfrage, per Rückgängig umkehrbar)";
    function syncFooterReset(tabIdx) {
      const fn = footerResetHandlers[tabIdx];
      btnResetTab.classList.toggle("mc-foot-reset--visible", !!fn);
      btnResetTab.disabled = !fn;
    }
    const cancelBtn = mkBtn("ghost", "Abbrechen", () => tryCloseFromUser());
    const saveBtn = mkBtn("primary", "Speichern", null);
    saveBtnRef = saveBtn;
    syncSaveBtn();
    footLeft.appendChild(statusBtn);
    footLeft.appendChild(btnResetTab);
    footRight.appendChild(undoBtn);
    footRight.appendChild(cancelBtn);
    footRight.appendChild(saveBtn);
    foot.appendChild(footLeft);
    foot.appendChild(footRight);
    footWrap.appendChild(issuePop);
    footWrap.appendChild(foot);
    popup.appendChild(head);
    popup.appendChild(scroll);
    popup.appendChild(footWrap);
    overlay.appendChild(popup);
    requestAnimationFrame(() => {
      overlay.style.opacity = "1";
      pricePerfMarkEnd("popupOpen", popupPerfStart, 50);
    });
    const tabButtons = [];
    function mkTab(label, idx) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "mc-tab" + (idx === 0 ? " mc-tab--active" : "");
      if (label === "Config") b.classList.add("mc-tab--config");
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", idx === 0 ? "true" : "false");
      b.dataset.tabIndex = String(idx);
      const spanMain = document.createElement("span");
      spanMain.textContent = label;
      const badge = document.createElement("span");
      badge.className = "mc-tab-badge";
      b.appendChild(spanMain);
      b.appendChild(badge);
      b.addEventListener("click", () => setActiveTab(idx));
      tabStrip.appendChild(b);
      tabButtons.push({ btn: b, badge, labelSpan: spanMain });
      return badge;
    }
    mkTab("Ausstattung", 0);
    mkTab("Tech-Daten", 1);
    mkTab("Merge-Gruppen", 2);
    mkTab("Import / Export", 3);
    mkTab("Config", 4);
    const panels = [panelAus, panelTech, panelMerge, panelIE, panelConfig];
    function setActiveTab(idx) {
      activeTabIndex = idx;
      tabButtons.forEach((t, i) => {
        const on = i === idx;
        t.btn.classList.toggle("mc-tab--active", on);
        t.btn.setAttribute("aria-selected", on ? "true" : "false");
      });
      panels.forEach((p, i) => p.classList.toggle("mc-panel--active", i === idx));
      syncFooterReset(idx);
      tabButtons[idx].btn.focus();
    }
    tabStrip.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        setActiveTab((activeTabIndex + 1) % panels.length);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setActiveTab((activeTabIndex + panels.length - 1) % panels.length);
      }
    });
    const ausTb = buildListToolbar({
      searchPlaceholder: "Filter (Anzeigetext oder Begriff)…",
      onSearch: () => {
        renderAusstattung();
      },
      filters: [
        { label: "nur aktive", title: "Nur aktive Einträge anzeigen" },
        { label: "nur Favoriten", title: "Nur favorisierte Einträge anzeigen" },
        { label: "mit Verboten", title: "Nur Einträge mit verbotenen Begriffen" },
        { label: "mit Gewicht", title: "Nur Einträge, die in der Preisbewertung zählen (Gewicht > 0)" }
      ],
      bulk: { onAll: (flag2) => bulkAusAlle(flag2) },
      onNeu: () => {
        aktuelleAusstattungsKonfig.unshift({ begriffe: [], anzeige: "", farbe: "#66ff66", aktiv: true });
        ausTb.search._input.value = "";
        onlyCb.checked = false;
        favOnlyCb.checked = false;
        verbotenOnlyCb.checked = false;
        gewichtOnlyCb.checked = false;
        selectedAusIndex = 0;
        expandedAusstattungIndex = useConfigSplitView() ? null : 0;
        markDirty();
        renderAusstattung();
        showToast("Neuer Ausstattungseintrag", "success");
      }
    });
    const ausToolbar = ausTb.toolbar;
    const ausSearch = ausTb.search;
    const ausMetaStats = ausTb.metaStats;
    const ausMetaHint = ausTb.metaHint;
    const onlyCb = ausTb.filterCbs[0];
    const favOnlyCb = ausTb.filterCbs[1];
    const verbotenOnlyCb = ausTb.filterCbs[2];
    const gewichtOnlyCb = ausTb.filterCbs[3];
    const ausSortDropdown = mkSortDropdown(ausSort, [
      { key: "anzeige", dir: "asc", label: "Anzeige A–Z" },
      { key: "anzeige", dir: "desc", label: "Anzeige Z–A" },
      { key: "aktiv", dir: "desc", label: "Aktiv zuerst" },
      { key: "favorit", dir: "desc", label: "Favoriten zuerst" },
      { key: "begriffeCount", dir: "desc", label: "Meiste Begriffe" }
    ], false, () => renderAusstattung());
    const ausToolbarMetaRow = ausToolbar.querySelector(".mc-toolbar__row--meta");
    if (ausToolbarMetaRow) ausToolbarMetaRow.insertBefore(ausSortDropdown, ausToolbarMetaRow.firstChild);
    function syncSplitToolbarVisibility() {
      ausSortDropdown.querySelector("select").disabled = columnSortLockedForAus();
    }
    footerResetHandlers[0] = async () => {
      const ok = await confirmAsync("Ausstattungs-Konfiguration auf Defaults zurücksetzen? Aktueller Stand wird vorher gesichert.");
      if (!ok) return;
      pushUndo({ kind: "ausstattung", data: snapshotAus() });
      speichereConfig(STORAGE_KEYS.backupPrefix + Date.now() + "_config", aktuelleAusstattungsKonfig);
      aktuelleAusstattungsKonfig = JSON.parse(JSON.stringify(suchKonfigurationenDefault));
      markDirty();
      renderAusstattung();
      showToast("Ausstattung auf Standard zurückgesetzt (Backup angelegt)", "success");
    };
    const ausstattungContainer = document.createElement("div");
    ausstattungContainer.className = "mc-aus-list-scroll mc-config-classic-root";
    const ausSplitShell = mkConfigSplitShell("aus");
    ausSplitShell.root.classList.add("mc-config-split-root");
    ausSplitShell.root.hidden = true;
    const ausSplit = ausSplitShell;
    panelAus.appendChild(ausToolbar);
    panelAus.appendChild(ausstattungContainer);
    panelAus.appendChild(ausSplit.root);
    installKonfigTabHelp("aus", "mc-konfig-help-aus", "Hilfe zum Tab Ausstattung", "Hilfe zu Ausstattung", ausTb.searchRow, null, panelAus, ausstattungContainer);
    function ausCompareValue(item, idx, key) {
      switch (key) {
        case "anzeige":
          return (item.anzeige || "").trim();
        case "aktiv":
          return item.aktiv === true;
        case "favorit":
          return item.favorit === true;
        case "farbe":
          return normalizeHexColor(item.farbe || "");
        case "nurInFeatures":
          return item.nurInFeatures === true;
        case "compound":
          return item.compound === true;
        case "begriffeCount":
          return Array.isArray(item.begriffe) ? item.begriffe.length : 0;
        case "config":
        default:
          return idx;
      }
    }
    function mkAusColumnSortHeader() {
      return mkColumnSortHeader("mc-col-sort-header--aus", [
        { spacer: "mc-col-sort-inert" },
        { spacer: "mc-col-sort-inert" },
        { key: "aktiv", label: "Aktiv" },
        { key: "anzeige", label: "Anzeige", left: true },
        { key: "farbe", label: "Farbe" },
        { key: "nurInFeatures", label: "Ausst.-Liste", title: "Nur Ausstattungsliste" },
        { key: "compound", label: "Wortteil", title: "Wortteil-Suche" },
        { key: "begriffeCount", label: "Details", title: "Anzahl Begriffe" }
      ], () => ausSort, (s) => {
        ausSort = s;
      }, () => {
        renderAusstattung();
      }, "mc-aus-grid");
    }
    function ausstattungSichtbar(item) {
      const f = ausSearch._input.value.trim().toLowerCase();
      if (onlyCb.checked && !item.aktiv) return false;
      if (favOnlyCb.checked && item.favorit !== true) return false;
      if (verbotenOnlyCb.checked && !(Array.isArray(item.verboten) && item.verboten.length)) return false;
      if (gewichtOnlyCb.checked && wirksamesPreisGewicht(item) <= 0) return false;
      if (!f) return true;
      if ((item.anzeige || "").toLowerCase().includes(f)) return true;
      if ((item.begriffe || []).some((b) => String(b).toLowerCase().includes(f))) return true;
      if ((item.verboten || []).some((b) => String(b).toLowerCase().includes(f))) return true;
      return false;
    }
    function duplicateAusEntry(idx) {
      pushUndo({ kind: "ausstattung", data: snapshotAus() });
      const copy = JSON.parse(JSON.stringify(aktuelleAusstattungsKonfig[idx]));
      copy.anzeige = (copy.anzeige || "") + " (Kopie)";
      aktuelleAusstattungsKonfig.splice(idx + 1, 0, copy);
      selectedAusIndex = idx + 1;
      expandedAusstattungIndex = useConfigSplitView() ? null : selectedAusIndex;
      markDirty();
      renderAusstattung();
      showToast("Eintrag dupliziert", "success");
    }
    function sanitizeSelectedAusIndex() {
      if (selectedAusIndex === null) return;
      const n = aktuelleAusstattungsKonfig.length;
      if (!Number.isInteger(selectedAusIndex) || selectedAusIndex < 0 || selectedAusIndex >= n) {
        selectedAusIndex = null;
      }
    }
    function reorderSelectedAusAfterDrop(from, to) {
      if (selectedAusIndex === null) return;
      const insertAt = from < to ? to - 1 : to;
      if (selectedAusIndex === from) {
        selectedAusIndex = insertAt;
        return;
      }
      let e = selectedAusIndex;
      if (from < e) e--;
      if (insertAt <= e) e++;
      selectedAusIndex = e;
    }
    function selectAusIndex(idx, openSheet) {
      selectedAusIndex = idx;
      syncSplitToolbarVisibility();
      if (openSheet !== false && useConfigSplitView()) {
        fillAusEditor(idx);
        ausSplit.openEditorSheet();
      } else if (useConfigSplitView()) {
        fillAusEditor(idx);
      }
      ausSplit.list.querySelectorAll(".mc-config-split__list-item").forEach((el) => {
        const i = parseInt(el.dataset.cfgIndex, 10);
        el.classList.toggle("mc-config-split__list-item--selected", i === idx);
      });
    }
    function fillAusEditor(idx) {
      const editor = ausSplit.editor;
      editor.innerHTML = "";
      if (idx === null || !aktuelleAusstattungsKonfig[idx]) {
        fillEditorPlaceholder(editor);
        return;
      }
      const item = aktuelleAusstattungsKonfig[idx];
      const title2 = document.createElement("div");
      title2.className = "mc-config-split__editor-title";
      title2.textContent = (item.anzeige || "").trim() || "Neuer Eintrag";
      editor.appendChild(title2);
      const fields = document.createElement("div");
      fields.className = "mc-config-split__editor-fields";
      const inpAnz = document.createElement("input");
      inpAnz.type = "text";
      inpAnz.className = "mc-input";
      inpAnz.value = item.anzeige || "";
      inpAnz.addEventListener("input", () => {
        item.anzeige = inpAnz.value;
        markDirty();
        refreshValidationUI();
        title2.textContent = (item.anzeige || "").trim() || "Neuer Eintrag";
      });
      fields.appendChild(mkConfigSplitEditorField("Anzeigetext", inpAnz));
      if (!Array.isArray(item.begriffe)) item.begriffe = [];
      const chipB = mkChipInput(item.begriffe, {
        onChange: (arr) => {
          item.begriffe = arr;
          markDirty();
          refreshValidationUI();
          renderAusstattungSplitListOnly();
        }
      });
      fields.appendChild(mkConfigSplitEditorField("Suchbegriffe (Komma oder Enter · Klick auf Chip zum Bearbeiten)", chipB.wrap));
      if (!Array.isArray(item.verboten)) item.verboten = [];
      const chipV = mkChipInput(item.verboten, {
        variant: "warn",
        onChange: (arr) => {
          item.verboten = arr;
          markDirty();
          refreshValidationUI();
          renderAusstattungSplitListOnly();
        }
      });
      fields.appendChild(mkConfigSplitEditorField("Verbotene Begriffe", chipV.wrap));
      fields.appendChild(mkConfigSplitEditorField(
        "Preisgewicht (Punkte für die Preisbewertung)",
        mkPreisGewichtEditor(item, () => renderAusstattungSplitListOnly())
      ));
      editor.appendChild(fields);
      const footer = mkConfigSplitEditorFooter();
      const colorField = document.createElement("div");
      colorField.className = "mc-config-split__editor-field";
      const lbC = document.createElement("div");
      lbC.className = "mc-label-sm";
      lbC.textContent = "Farbe";
      const colorRowWrap = document.createElement("div");
      colorRowWrap.className = "mc-config-split__editor-color-row";
      const colorRow = mkColorInput(item.farbe || "", (v) => {
        item.farbe = v;
        markDirty();
        renderAusstattungSplitListOnly();
      }, { styledPicker: true });
      colorRowWrap.appendChild(colorRow);
      colorField.appendChild(lbC);
      colorField.appendChild(colorRowWrap);
      footer.appendChild(colorField);
      footer.appendChild(mkConfigSplitOptionsField([
        {
          checked: item.nurInFeatures === true,
          title: "Nur Ausstattungsliste",
          hint: "Treffer nur in der strukturierten Liste, nicht im Beschreibungstext",
          onChange: (v) => {
            item.nurInFeatures = v;
            markDirty();
            renderAusstattungSplitListOnly();
          }
        },
        {
          checked: item.compound === true,
          title: "Wortteil-Suche",
          hint: 'Treffer auch mitten im Wort (z. B. „heizung" findet „Standheizung")',
          onChange: (v) => {
            item.compound = v;
            markDirty();
            renderAusstattungSplitListOnly();
          }
        }
      ]));
      const actions = mkConfigSplitEditorActions();
      actions.appendChild(mkBtn("dup", "Duplizieren", () => duplicateAusEntry(idx)));
      actions.appendChild(mkBtn("del", "Löschen", async () => {
        const ok = await confirmAsync("Eintrag wirklich löschen?");
        if (!ok) return;
        pushUndo({ kind: "ausstattung", data: snapshotAus() });
        aktuelleAusstattungsKonfig.splice(idx, 1);
        if (selectedAusIndex === idx) selectedAusIndex = null;
        else if (selectedAusIndex !== null && selectedAusIndex > idx) selectedAusIndex--;
        markDirty();
        renderAusstattung();
        showToast("Eintrag entfernt", "success");
      }));
      footer.appendChild(actions);
      editor.appendChild(footer);
      pinEditorHeader(editor);
    }
    function countAusaktiv() {
      const t = aktuelleAusstattungsKonfig.length;
      const a = aktuelleAusstattungsKonfig.filter((i) => i.aktiv).length;
      return { a, t };
    }
    function getVisibleAusIndices() {
      const ix = [];
      aktuelleAusstattungsKonfig.forEach((item, idx) => {
        if (ausstattungSichtbar(item)) ix.push(idx);
      });
      return ix;
    }
    function bulkAusAlle(flag2) {
      pushUndo({ kind: "ausstattung", data: snapshotAus() });
      aktuelleAusstattungsKonfig.forEach((i) => {
        i.aktiv = flag2;
      });
      markDirty();
      renderAusstattung();
      showToast(flag2 ? "Alle Einträge aktiviert" : "Alle Einträge deaktiviert", "success");
    }
    function cardIssuesAus(idx, item) {
      const errs = [];
      if (!item.anzeige || !item.anzeige.trim()) errs.push("Anzeigetext fehlt");
      if (!Array.isArray(item.begriffe) || item.begriffe.length === 0) errs.push("Keine Suchbegriffe");
      const key = (item.anzeige || "").trim().toLowerCase();
      if (key) {
        const dup = aktuelleAusstattungsKonfig.findIndex((other, j) => j !== idx && (other.anzeige || "").trim().toLowerCase() === key);
        if (dup !== -1) errs.push("Doppelter Anzeigetext");
      }
      return errs;
    }
    function sanitizeExpandedAusstattungIndex() {
      if (expandedAusstattungIndex === null) return;
      const n = aktuelleAusstattungsKonfig.length;
      if (!Number.isInteger(expandedAusstattungIndex) || expandedAusstattungIndex < 0 || expandedAusstattungIndex >= n) {
        expandedAusstattungIndex = null;
      }
    }
    function applyAusAccordionStateToAusCards() {
      sanitizeExpandedAusstattungIndex();
      ausstattungContainer.querySelectorAll(".mc-card").forEach((card) => {
        const ci = parseInt(card.dataset.cfgIndex, 10);
        const item = aktuelleAusstattungsKonfig[ci];
        if (!item) return;
        const panel = card.querySelector(".mc-advanced");
        const eb = card.querySelector(".mc-card__expand");
        const mainLab = eb && eb.querySelector(".mc-card__expand-main");
        const isOpen = expandedAusstattungIndex !== null && expandedAusstattungIndex === ci;
        if (panel) panel.classList.toggle("mc-advanced--open", isOpen);
        const nPart = Array.isArray(item.begriffe) ? item.begriffe.length : 0;
        const vPart = Array.isArray(item.verboten) ? item.verboten.length : 0;
        const begriffeW = nPart === 1 ? "Begriff" : "Begriffe";
        const verboteW = vPart === 1 ? "Verbot" : "Verbote";
        if (eb) {
          eb.setAttribute("aria-expanded", String(isOpen));
          eb.title = "Details anzeigen / verbergen — " + nPart + " " + begriffeW + ", " + vPart + " " + verboteW;
          eb.setAttribute(
            "aria-label",
            (isOpen ? "Details-Bereich verbergen. Blendet die Felder für Suchbegriffe und verbotene Wörter aus." : "Details-Bereich anzeigen. Öffnet die Felder zum Bearbeiten von Suchbegriffen und verbotenen Wörtern.") + " Aktuell " + nPart + " " + begriffeW + " und " + vPart + " " + verboteW + "."
          );
        }
        if (mainLab) mainLab.textContent = "Details [" + nPart + "]";
      });
    }
    function reorderExpandedAusAfterDrop(from, to) {
      if (expandedAusstattungIndex === null) return;
      const insertAt = from < to ? to - 1 : to;
      if (expandedAusstattungIndex === from) {
        expandedAusstattungIndex = insertAt;
        return;
      }
      let e = expandedAusstattungIndex;
      if (from < e) e--;
      if (insertAt <= e) e++;
      expandedAusstattungIndex = e;
    }
    function appendAusstattungCard(index, dragSection) {
      const item = aktuelleAusstattungsKonfig[index];
      if (!item) return;
      const section = dragSection || "rest";
      const card = document.createElement("div");
      card.className = "mc-card";
      card.dataset.cfgIndex = String(index);
      card.dataset.dragSection = section;
      card.draggable = false;
      const errs = cardIssuesAus(index, item);
      if (errs.length) {
        card.classList.add("mc-card--invalid");
        const er = document.createElement("p");
        er.className = "mc-card__err";
        er.textContent = errs.join(" · ");
        card.appendChild(er);
      }
      const rowTop = document.createElement("div");
      rowTop.className = "mc-card__main-row mc-card__main-row--aus mc-aus-grid";
      const dragOn = ausDragEnabledForSection(section);
      const toggleEl = mkToggle(item.aktiv === true, (v) => {
        item.aktiv = v;
        markDirty();
        renderAusstattung();
        refreshValidationUI();
      });
      const titleInp = document.createElement("input");
      titleInp.type = "text";
      titleInp.className = "mc-card__title-input mc-input" + (!item.aktiv ? " inactive" : "");
      titleInp.value = item.anzeige || "";
      titleInp.placeholder = "Anzeigetext";
      titleInp.addEventListener("input", () => {
        item.anzeige = titleInp.value;
        markDirty();
        refreshValidationUI();
      });
      const panelId = "mc-card-panel-" + index;
      const colorRow = mkColorInput(item.farbe || "", (v) => {
        item.farbe = v;
        markDirty();
      });
      if (dragOn) rowTop.appendChild(mkDragHandle(true));
      else rowTop.appendChild(mkAusDragSpacer());
      rowTop.appendChild(mkFavBtn(item, () => renderAusstattung()));
      const tw = document.createElement("div");
      tw.className = "mc-toggle-wrap";
      tw.appendChild(toggleEl);
      rowTop.appendChild(tw);
      rowTop.appendChild(titleInp);
      rowTop.appendChild(colorRow);
      const pf = document.createElement("label");
      pf.className = "mc-pill" + (item.nurInFeatures ? " mc-pill--on" : "");
      pf.title = "Nur in der strukturierten Ausstattungsliste suchen, Beschreibungstext ignorieren";
      const pfc = document.createElement("input");
      pfc.type = "checkbox";
      pfc.checked = item.nurInFeatures === true;
      pfc.addEventListener("change", () => {
        item.nurInFeatures = pfc.checked;
        pf.classList.toggle("mc-pill--on", pfc.checked);
        markDirty();
      });
      pf.appendChild(pfc);
      pf.appendChild(document.createTextNode("Nur Ausstattungsliste "));
      const inf1 = document.createElement("span");
      inf1.className = "mc-info";
      inf1.textContent = "?";
      inf1.title = pf.title;
      pf.appendChild(inf1);
      const pc = document.createElement("label");
      pc.className = "mc-pill" + (item.compound ? " mc-pill--on" : "");
      pc.title = 'Treffer auch mitten im Wort erlauben (z.B. „heizung" findet „Standheizung")';
      const pcc = document.createElement("input");
      pcc.type = "checkbox";
      pcc.checked = item.compound === true;
      pcc.addEventListener("change", () => {
        item.compound = pcc.checked;
        pc.classList.toggle("mc-pill--on", pcc.checked);
        markDirty();
      });
      pc.appendChild(pcc);
      pc.appendChild(document.createTextNode("Wortteil-Suche "));
      const inf2 = document.createElement("span");
      inf2.className = "mc-info";
      inf2.textContent = "?";
      inf2.title = pc.title;
      pc.appendChild(inf2);
      rowTop.appendChild(pf);
      rowTop.appendChild(pc);
      const expandBtn = document.createElement("button");
      expandBtn.type = "button";
      expandBtn.className = "mc-btn mc-btn--ghost mc-card__expand";
      expandBtn.setAttribute("aria-controls", panelId);
      const expandIcon = document.createElement("span");
      expandIcon.className = "mc-card__expand-icon";
      expandIcon.setAttribute("aria-hidden", "true");
      expandIcon.textContent = "▾";
      const expandLabelWrap = document.createElement("span");
      expandLabelWrap.className = "mc-card__expand-label-wrap";
      const expandMainLabel = document.createElement("span");
      expandMainLabel.className = "mc-card__expand-main";
      expandMainLabel.setAttribute("aria-hidden", "true");
      expandLabelWrap.appendChild(expandMainLabel);
      expandBtn.appendChild(expandIcon);
      expandBtn.appendChild(expandLabelWrap);
      rowTop.appendChild(expandBtn);
      card.appendChild(rowTop);
      const adv = document.createElement("div");
      adv.id = panelId;
      adv.className = "mc-advanced" + (expandedAusstattungIndex !== null && expandedAusstattungIndex === index ? " mc-advanced--open" : "");
      function updateExpandButton() {
        const isOpen = expandedAusstattungIndex !== null && expandedAusstattungIndex === index;
        const n = Array.isArray(item.begriffe) ? item.begriffe.length : 0;
        const v = Array.isArray(item.verboten) ? item.verboten.length : 0;
        const begriffeW = n === 1 ? "Begriff" : "Begriffe";
        const verboteW = v === 1 ? "Verbot" : "Verbote";
        expandBtn.setAttribute("aria-expanded", String(isOpen));
        expandMainLabel.textContent = "Details [" + n + "]";
        expandBtn.title = "Details anzeigen / verbergen — " + n + " " + begriffeW + ", " + v + " " + verboteW;
        expandBtn.setAttribute(
          "aria-label",
          (isOpen ? "Details-Bereich verbergen. Blendet die Felder für Suchbegriffe und verbotene Wörter aus." : "Details-Bereich anzeigen. Öffnet die Felder zum Bearbeiten von Suchbegriffen und verbotenen Wörtern.") + " Aktuell " + n + " " + begriffeW + " und " + v + " " + verboteW + "."
        );
      }
      function toggleAdvanced() {
        if (expandedAusstattungIndex === index) expandedAusstattungIndex = null;
        else expandedAusstattungIndex = index;
        applyAusAccordionStateToAusCards();
      }
      updateExpandButton();
      expandBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleAdvanced();
      });
      const lb1 = document.createElement("div");
      lb1.className = "mc-label-sm";
      lb1.textContent = "Begriffe (Komma-getrennt)";
      const txtBegriffe = document.createElement("textarea");
      txtBegriffe.className = "mc-textarea";
      txtBegriffe.rows = 3;
      txtBegriffe.value = (item.begriffe || []).join(", ");
      txtBegriffe.addEventListener("input", () => {
        item.begriffe = txtBegriffe.value.split(",").map((s) => s.trim()).filter(Boolean);
        markDirty();
        refreshValidationUI();
        updateExpandButton();
      });
      const lb2 = document.createElement("div");
      lb2.className = "mc-label-sm";
      lb2.textContent = "Verbotene Wörter";
      const txtVerboten = document.createElement("textarea");
      txtVerboten.className = "mc-textarea";
      txtVerboten.rows = 2;
      txtVerboten.value = (item.verboten || []).join(", ");
      txtVerboten.addEventListener("input", () => {
        item.verboten = txtVerboten.value.split(",").map((s) => s.trim()).filter(Boolean);
        markDirty();
        updateExpandButton();
      });
      const btnLoeschen = mkBtn("ghost", "Löschen", () => {
        pushUndo({ kind: "ausstattung", data: snapshotAus() });
        const ix = parseInt(card.dataset.cfgIndex, 10);
        aktuelleAusstattungsKonfig.splice(ix, 1);
        if (expandedAusstattungIndex !== null) {
          if (expandedAusstattungIndex === ix) expandedAusstattungIndex = null;
          else if (expandedAusstattungIndex > ix) expandedAusstattungIndex--;
        }
        markDirty();
        renderAusstattung();
        showToast("Eintrag entfernt", "success");
      });
      btnLoeschen.style.alignSelf = "flex-end";
      adv.appendChild(lb1);
      adv.appendChild(txtBegriffe);
      adv.appendChild(lb2);
      adv.appendChild(txtVerboten);
      const lbW = document.createElement("div");
      lbW.className = "mc-label-sm";
      lbW.textContent = "Preisgewicht (Punkte für die Preisbewertung)";
      adv.appendChild(lbW);
      adv.appendChild(mkPreisGewichtEditor(item));
      adv.appendChild(btnLoeschen);
      card.appendChild(adv);
      if (dragOn) setupListDragReorder({
        container: ausstattungContainer,
        handle: card.querySelector(".mc-drag-handle"),
        card,
        indexAttr: "data-cfg-index",
        getFromIndex: () => parseInt(card.dataset.cfgIndex, 10),
        isEnabled: () => ausDragEnabledForSection(section),
        getSection: (c) => c.dataset.dragSection || "rest",
        canDropInSection: (fromSec, toSec) => {
          if (isPopupManualScope("ausstattung")) return true;
          return fromSec === toSec;
        },
        onDrop: (from, to) => {
          if (from === to) return;
          pushUndo({ kind: "ausstattung", data: snapshotAus() });
          const moved = aktuelleAusstattungsKonfig[from];
          aktuelleAusstattungsKonfig.splice(from, 1);
          const insertAt = from < to ? to - 1 : to;
          aktuelleAusstattungsKonfig.splice(insertAt, 0, moved);
          reorderExpandedAusAfterDrop(from, to);
          markDirty();
          renderAusstattung();
        }
      });
      ausstattungContainer.appendChild(card);
    }
    function appendAusListRow(index, dragSection) {
      const item = aktuelleAusstattungsKonfig[index];
      if (!item) return;
      const section = dragSection || "rest";
      const dragOn = ausDragEnabledForSection(section);
      const handle = dragOn ? mkDragHandle(true) : null;
      const toggleEl = mkToggle(item.aktiv === true, (v) => {
        item.aktiv = v;
        markDirty();
        renderAusstattung();
        refreshValidationUI();
      });
      const tw = document.createElement("div");
      tw.className = "mc-toggle-wrap";
      tw.appendChild(toggleEl);
      const favBtn = mkFavBtn(item, () => renderAusstattung());
      const dot = document.createElement("span");
      dot.className = "mc-config-split__color-dot";
      dot.style.background = normalizeHexColor(item.farbe || "");
      const badges = [];
      if (item.nurInFeatures) badges.push("Ausstattung");
      if (item.compound) badges.push("Wortteil");
      const vCount = Array.isArray(item.verboten) ? item.verboten.length : 0;
      if (vCount) badges.push(vCount + " verboten");
      const wEff = item.aktiv ? wirksamesPreisGewicht(item) : 0;
      if (wEff > 0) badges.push("⚖ " + fmtGewicht(wEff));
      const errs = cardIssuesAus(index, item);
      const row = mkSplitListItem({
        index,
        dragSection: section,
        selected: selectedAusIndex === index,
        inactive: !item.aktiv,
        handle,
        toggleWrap: tw,
        favBtn,
        colorDot: dot,
        label: (item.anzeige || "").trim() || "(ohne Anzeige)",
        title: item.anzeige || "",
        badges,
        warn: errs.length ? errs.join(" · ") : null,
        onSelect: () => selectAusIndex(index, true)
      });
      row.dataset.cfgIndex = String(index);
      row.dataset.dragSection = section;
      if (dragOn && handle) setupListDragReorder({
        container: ausSplit.list,
        handle,
        card: row,
        indexAttr: "data-cfg-index",
        getFromIndex: () => parseInt(row.dataset.cfgIndex, 10),
        isEnabled: () => ausDragEnabledForSection(section),
        getSection: (c) => c.dataset.dragSection || "rest",
        canDropInSection: (fromSec, toSec) => {
          if (isPopupManualScope("ausstattung")) return true;
          return fromSec === toSec;
        },
        onDrop: (from, to) => {
          if (from === to) return;
          pushUndo({ kind: "ausstattung", data: snapshotAus() });
          const moved = aktuelleAusstattungsKonfig[from];
          aktuelleAusstattungsKonfig.splice(from, 1);
          const insertAt = from < to ? to - 1 : to;
          aktuelleAusstattungsKonfig.splice(insertAt, 0, moved);
          reorderSelectedAusAfterDrop(from, to);
          markDirty();
          renderAusstattung();
        }
      });
      ausSplit.list.appendChild(row);
    }
    function getSortedAusVisibleIndices() {
      const vis = getVisibleAusIndices();
      const manualFull = isPopupManualScope("ausstattung");
      const manualFavOnly = isPopupManualScope("ausstattungFavorites") && !manualFull;
      const sortKey = columnSortLockedForAus() ? "config" : ausSort.key;
      const sortDir = ausSort.dir;
      const { fav, rest } = partitionFavoriteIndices(vis, aktuelleAusstattungsKonfig);
      let sortedFav;
      let sortedRest;
      if (manualFull) {
        sortedFav = orderIndicesByArrayPosition(fav);
        sortedRest = orderIndicesByArrayPosition(rest);
      } else if (manualFavOnly) {
        sortedFav = orderIndicesByArrayPosition(fav);
        sortedRest = sortIndices(rest, aktuelleAusstattungsKonfig, sortKey, sortDir, ausCompareValue);
      } else {
        sortedFav = sortIndices(fav, aktuelleAusstattungsKonfig, sortKey, sortDir, ausCompareValue);
        sortedRest = sortIndices(rest, aktuelleAusstattungsKonfig, sortKey, sortDir, ausCompareValue);
      }
      return { vis, sortedFav, sortedRest, favVis: vis.filter((i) => aktuelleAusstattungsKonfig[i].favorit === true).length };
    }
    function renderAusstattungSplitListOnly() {
      if (!useConfigSplitView()) return;
      const sel = selectedAusIndex;
      ausSplit.list.innerHTML = "";
      const { vis, sortedFav, sortedRest, favVis } = getSortedAusVisibleIndices();
      if (!vis.length) return;
      function renderBlock(indices, heading, dragSection) {
        if (!indices.length) return;
        if (heading) ausSplit.list.appendChild(mkSectionHead(heading));
        indices.forEach((idx) => appendAusListRow(idx, dragSection));
      }
      if (sortedFav.length && sortedRest.length) {
        renderBlock(sortedFav, "Favoriten", "fav");
        ausSplit.list.appendChild(mkSectionDivider());
        renderBlock(sortedRest, "Weitere Einträge", "rest");
      } else if (sortedFav.length) {
        renderBlock(sortedFav, favVis < vis.length ? "Favoriten" : null, "fav");
      } else {
        renderBlock(sortedRest, null, "rest");
      }
      if (sel !== null) {
        ausSplit.list.querySelectorAll(".mc-config-split__list-item").forEach((el) => {
          el.classList.toggle("mc-config-split__list-item--selected", parseInt(el.dataset.cfgIndex, 10) === sel);
        });
      }
    }
    function renderAusstattungSplit() {
      sanitizeSelectedAusIndex();
      ausSplit.list.innerHTML = "";
      const { a, t } = countAusaktiv();
      ausTb.setDensity(t);
      const { vis, sortedFav, sortedRest, favVis } = getSortedAusVisibleIndices();
      ausMetaStats.textContent = vis.length + " sichtbar · " + a + " von " + t + " aktiv · " + favVis + " Favoriten";
      ausMetaHint.textContent = listOrderMetaHint("aus");
      syncSplitToolbarVisibility();
      if (aktuelleAusstattungsKonfig.length === 0) {
        ausSplit.list.appendChild(mkEmptyState("Noch keine Einträge."));
        fillEditorPlaceholder(ausSplit.editor);
        updateTabBadges();
        refreshValidationUI();
        return;
      }
      if (vis.length === 0) {
        ausSplit.list.appendChild(mkEmptyState("Keine Treffer für den aktuellen Filter."));
        fillEditorPlaceholder(ausSplit.editor);
        updateTabBadges();
        refreshValidationUI();
        return;
      }
      function renderBlock(indices, heading, dragSection) {
        if (!indices.length) return;
        if (heading) ausSplit.list.appendChild(mkSectionHead(heading));
        indices.forEach((idx) => appendAusListRow(idx, dragSection));
      }
      if (sortedFav.length && sortedRest.length) {
        renderBlock(sortedFav, "Favoriten", "fav");
        ausSplit.list.appendChild(mkSectionDivider());
        renderBlock(sortedRest, "Weitere Einträge", "rest");
      } else if (sortedFav.length) {
        renderBlock(sortedFav, favVis < vis.length ? "Favoriten" : null, "fav");
      } else {
        renderBlock(sortedRest, null, "rest");
      }
      if (selectedAusIndex === null || !vis.includes(selectedAusIndex)) {
        selectedAusIndex = vis[0];
      }
      fillAusEditor(selectedAusIndex);
      selectAusIndex(selectedAusIndex, false);
      updateTabBadges();
      refreshValidationUI();
    }
    function renderAusstattungClassic() {
      sanitizeExpandedAusstattungIndex();
      purgeListDragArtifacts();
      ausstattungContainer.innerHTML = "";
      const { a, t } = countAusaktiv();
      ausTb.setDensity(t);
      const vis = getVisibleAusIndices();
      const favVis = vis.filter((i) => aktuelleAusstattungsKonfig[i].favorit === true).length;
      ausMetaStats.textContent = vis.length + " sichtbar · " + a + " von " + t + " aktiv · " + favVis + " Favoriten";
      ausMetaHint.textContent = listOrderMetaHint("aus");
      if (aktuelleAusstattungsKonfig.length === 0) {
        ausstattungContainer.appendChild(mkEmptyState("Noch keine Einträge."));
        updateTabBadges();
        refreshValidationUI();
        return;
      }
      if (vis.length === 0) {
        ausstattungContainer.appendChild(mkEmptyState("Keine Treffer für den aktuellen Filter."));
        updateTabBadges();
        refreshValidationUI();
        return;
      }
      const colHeader = mkAusColumnSortHeader();
      if (columnSortLockedForAus()) colHeader.classList.add("mc-col-sort-header--disabled");
      ausstattungContainer.appendChild(colHeader);
      const { sortedFav, sortedRest } = getSortedAusVisibleIndices();
      colHeader._syncColSort();
      function renderAusBlock(indices, heading, dragSection) {
        if (!indices.length) return;
        if (heading) ausstattungContainer.appendChild(mkSectionHead(heading));
        indices.forEach((idx) => appendAusstattungCard(idx, dragSection));
      }
      if (sortedFav.length && sortedRest.length) {
        renderAusBlock(sortedFav, "Favoriten", "fav");
        ausstattungContainer.appendChild(mkSectionDivider());
        renderAusBlock(sortedRest, "Weitere Einträge", "rest");
      } else if (sortedFav.length) {
        renderAusBlock(sortedFav, favVis < vis.length ? "Favoriten" : null, "fav");
      } else {
        renderAusBlock(sortedRest, null, "rest");
      }
      updateTabBadges();
      refreshValidationUI();
    }
    function renderAusstattung() {
      ausstattungContainer.hidden = useConfigSplitView();
      ausSplit.root.hidden = !useConfigSplitView();
      syncPopupConfigLayoutClass();
      syncSplitToolbarVisibility();
      if (useConfigSplitView()) renderAusstattungSplit();
      else renderAusstattungClassic();
    }
    const techTb = buildListToolbar({
      searchPlaceholder: "Suche (Begriff)…",
      onSearch: () => {
        renderTechData();
      },
      bulk: { onAll: (flag2) => bulkTechAlle(flag2) },
      onNeu: () => {
        aktuelleTechKonfigurationen.push({ begriff: "", aktiv: true });
        selectedTechIndex = aktuelleTechKonfigurationen.length - 1;
        markDirty();
        renderTechData();
      }
    });
    const techToolbar = techTb.toolbar;
    const techSearch = techTb.search;
    const techMetaStats = techTb.metaStats;
    const techMetaHint = techTb.metaHint;
    const techSortDropdown = mkSortDropdown(techSort, [
      { key: "begriff", dir: "asc", label: "Begriff A–Z" },
      { key: "begriff", dir: "desc", label: "Begriff Z–A" },
      { key: "aktiv", dir: "desc", label: "Aktiv zuerst" }
    ], false, () => renderTechData());
    const techMetaRow = techToolbar.querySelector(".mc-toolbar__row--meta");
    if (techMetaRow) techMetaRow.insertBefore(techSortDropdown, techMetaRow.firstChild);
    footerResetHandlers[1] = async () => {
      const ok = await confirmAsync("Tech-Konfiguration auf Defaults zurücksetzen? Aktueller Stand wird vorher gesichert.");
      if (!ok) return;
      pushUndo({ kind: "tech", data: snapshotTech() });
      speichereConfig(STORAGE_KEYS.backupPrefix + Date.now() + "_techconfig", aktuelleTechKonfigurationen);
      aktuelleTechKonfigurationen = JSON.parse(JSON.stringify(techDataKonfigurationenDefault));
      markDirty();
      renderTechData();
      showToast("Tech-Daten auf Standard zurückgesetzt", "success");
    };
    const techContainer = document.createElement("div");
    techContainer.className = "mc-tech-list-scroll mc-config-classic-root";
    const techSplitShell = mkConfigSplitShell("tech");
    techSplitShell.root.hidden = true;
    const techSplit = techSplitShell;
    const techSuggest = document.createElement("div");
    techSuggest.className = "mc-tech-suggest";
    function renderTechSuggestions() {
      techSuggest.innerHTML = "";
      const vorhanden = new Set(aktuelleTechKonfigurationen.map((t) => (t.begriff || "").trim().toLowerCase()));
      const felder = verfuegbareTechFelder().filter((f) => !vorhanden.has(f.label.toLowerCase()));
      if (!felder.length) {
        techSuggest.hidden = true;
        return;
      }
      techSuggest.hidden = false;
      const lab = document.createElement("span");
      lab.className = "mc-tech-suggest__label";
      lab.textContent = "Auf diesem Inserat verfügbar:";
      techSuggest.appendChild(lab);
      felder.forEach((f) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "mc-pr-weight-chip mc-tech-suggest__chip";
        b.textContent = "+ " + f.label;
        if (f.value) b.title = f.label + ": " + f.value;
        b.addEventListener("click", () => {
          pushUndo({ kind: "tech", data: snapshotTech() });
          aktuelleTechKonfigurationen.push({ begriff: f.label, aktiv: true });
          selectedTechIndex = aktuelleTechKonfigurationen.length - 1;
          markDirty();
          renderTechData();
          showToast("„" + f.label + "“ hinzugefügt", "success");
        });
        techSuggest.appendChild(b);
      });
    }
    panelTech.appendChild(techToolbar);
    panelTech.appendChild(techSuggest);
    panelTech.appendChild(techContainer);
    panelTech.appendChild(techSplit.root);
    installKonfigTabHelp("tech", "mc-konfig-help-tech", "Hilfe zum Tab Tech-Daten", "Hilfe zu Tech-Daten", techTb.searchRow, null, panelTech, techContainer);
    function techCompareValue(item, idx, key) {
      switch (key) {
        case "begriff":
          return (item.begriff || "").trim();
        case "aktiv":
          return item.aktiv === true;
        case "config":
        default:
          return idx;
      }
    }
    function mkTechColumnSortHeader() {
      return mkColumnSortHeader("mc-col-sort-header--tech", [
        { spacer: "mc-col-sort-inert" },
        { key: "aktiv", label: "Aktiv" },
        { key: "begriff", label: "Begriff", left: true },
        { spacer: "mc-col-sort-spacer--del" }
      ], () => techSort, (s) => {
        techSort = s;
      }, () => {
        renderTechData();
      }, "mc-tech-grid");
    }
    function techSichtbar(item) {
      const f = techSearch._input.value.trim().toLowerCase();
      if (!f) return true;
      return String(item.begriff || "").toLowerCase().includes(f);
    }
    function getVisibleTechIndices() {
      const ix = [];
      aktuelleTechKonfigurationen.forEach((item, idx) => {
        if (techSichtbar(item)) ix.push(idx);
      });
      return ix;
    }
    function bulkTechAlle(flag2) {
      pushUndo({ kind: "tech", data: snapshotTech() });
      aktuelleTechKonfigurationen.forEach((i) => {
        i.aktiv = flag2;
      });
      markDirty();
      renderTechData();
      showToast("Alle Tech-Zeilen " + (flag2 ? "aktiviert" : "deaktiviert"), "success");
    }
    function cardIssuesTech(item) {
      const errs = [];
      if (!String(item.begriff || "").trim()) errs.push("Begriff fehlt");
      return errs;
    }
    function sanitizeSelectedTechIndex() {
      if (selectedTechIndex === null) return;
      if (selectedTechIndex < 0 || selectedTechIndex >= aktuelleTechKonfigurationen.length) {
        selectedTechIndex = null;
      }
    }
    function selectTechIndex(idx, openSheet) {
      selectedTechIndex = idx;
      if (useConfigSplitView()) {
        fillTechEditor(idx);
        if (openSheet !== false) techSplit.openEditorSheet();
        techSplit.list.querySelectorAll(".mc-config-split__list-item").forEach((el) => {
          el.classList.toggle("mc-config-split__list-item--selected", parseInt(el.dataset.techIndex, 10) === idx);
        });
      }
    }
    function fillTechEditor(idx) {
      const editor = techSplit.editor;
      editor.innerHTML = "";
      if (idx === null || !aktuelleTechKonfigurationen[idx]) {
        fillEditorPlaceholder(editor);
        return;
      }
      const item = aktuelleTechKonfigurationen[idx];
      const title2 = document.createElement("div");
      title2.className = "mc-config-split__editor-title";
      title2.textContent = (item.begriff || "").trim() || "Neuer Tech-Eintrag";
      editor.appendChild(title2);
      const fields = document.createElement("div");
      fields.className = "mc-config-split__editor-fields";
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "mc-input";
      inp.value = item.begriff || "";
      inp.placeholder = "z. B. Fahrzeugzustand";
      inp.addEventListener("input", () => {
        item.begriff = inp.value;
        title2.textContent = (item.begriff || "").trim() || "Neuer Tech-Eintrag";
        markDirty();
        refreshValidationUI();
        renderTechSplitListOnly();
      });
      fields.appendChild(mkConfigSplitEditorField("Begriff (exakt wie mobile.de dt-Label)", inp));
      editor.appendChild(fields);
      const footer = mkConfigSplitEditorFooter();
      const actions = mkConfigSplitEditorActions();
      actions.appendChild(mkBtn("del", "Löschen", async () => {
        const ok = await confirmAsync("Tech-Eintrag löschen?");
        if (!ok) return;
        pushUndo({ kind: "tech", data: snapshotTech() });
        aktuelleTechKonfigurationen.splice(idx, 1);
        if (selectedTechIndex === idx) selectedTechIndex = null;
        else if (selectedTechIndex !== null && selectedTechIndex > idx) selectedTechIndex--;
        markDirty();
        renderTechData();
      }));
      footer.appendChild(actions);
      editor.appendChild(footer);
      pinEditorHeader(editor);
    }
    function appendTechListRow(index) {
      const item = aktuelleTechKonfigurationen[index];
      if (!item) return;
      const handle = mkDragHandle(techDragEnabled());
      const toggleEl = mkToggle(item.aktiv === true, (v) => {
        item.aktiv = v;
        markDirty();
        renderTechData();
        refreshValidationUI();
      });
      const tw = document.createElement("div");
      tw.className = "mc-toggle-wrap";
      tw.appendChild(toggleEl);
      const errs = cardIssuesTech(item);
      const row = mkSplitListItem({
        index,
        selected: selectedTechIndex === index,
        inactive: !item.aktiv,
        handle,
        toggleWrap: tw,
        label: (item.begriff || "").trim() || "(ohne Begriff)",
        title: item.begriff || "",
        warn: errs.length ? errs.join(" · ") : null,
        onSelect: () => selectTechIndex(index, true)
      });
      row.dataset.techIndex = String(index);
      setupListDragReorder({
        container: techSplit.list,
        handle,
        card: row,
        indexAttr: "data-tech-index",
        getFromIndex: () => parseInt(row.dataset.techIndex, 10),
        isEnabled: techDragEnabled,
        onDrop: (from, to) => {
          if (from === to) return;
          pushUndo({ kind: "tech", data: snapshotTech() });
          const moved = aktuelleTechKonfigurationen[from];
          aktuelleTechKonfigurationen.splice(from, 1);
          const insertAt = from < to ? to - 1 : to;
          aktuelleTechKonfigurationen.splice(insertAt, 0, moved);
          if (selectedTechIndex === from) selectedTechIndex = insertAt;
          else if (selectedTechIndex !== null) {
            if (from < selectedTechIndex && insertAt >= selectedTechIndex) selectedTechIndex--;
            else if (from > selectedTechIndex && insertAt <= selectedTechIndex) selectedTechIndex++;
          }
          markDirty();
          renderTechData();
        }
      });
      techSplit.list.appendChild(row);
    }
    function getSortedTechVisibleIndices() {
      const vis = getVisibleTechIndices();
      const techSortKey = columnSortLockedForTech() ? "config" : techSort.key;
      return isPopupManualScope("tech") ? orderIndicesByArrayPosition(vis) : sortIndices(vis, aktuelleTechKonfigurationen, techSortKey, techSort.dir, techCompareValue);
    }
    function renderTechSplitListOnly() {
      if (!useConfigSplitView()) return;
      const sel = selectedTechIndex;
      techSplit.list.innerHTML = "";
      getSortedTechVisibleIndices().forEach((idx) => appendTechListRow(idx));
      if (sel !== null) {
        techSplit.list.querySelectorAll(".mc-config-split__list-item").forEach((el) => {
          el.classList.toggle("mc-config-split__list-item--selected", parseInt(el.dataset.techIndex, 10) === sel);
        });
      }
    }
    function renderTechDataSplit() {
      sanitizeSelectedTechIndex();
      techSplit.list.innerHTML = "";
      const total = aktuelleTechKonfigurationen.length;
      techTb.setDensity(total);
      const vis = getVisibleTechIndices();
      const act = aktuelleTechKonfigurationen.filter((t) => t.aktiv).length;
      techMetaStats.textContent = vis.length + " von " + total + " sichtbar · " + act + " aktiv";
      renderTechSuggestions();
      techMetaHint.textContent = listOrderMetaHint("tech");
      techSortDropdown.querySelector("select").disabled = columnSortLockedForTech();
      if (aktuelleTechKonfigurationen.length === 0) {
        techSplit.list.appendChild(mkEmptyState("Keine Tech-Parameter."));
        fillEditorPlaceholder(techSplit.editor);
        updateTabBadges();
        refreshValidationUI();
        return;
      }
      if (!vis.length) {
        techSplit.list.appendChild(mkEmptyState("Keine Treffer."));
        fillEditorPlaceholder(techSplit.editor);
        updateTabBadges();
        refreshValidationUI();
        return;
      }
      const sortedVis = getSortedTechVisibleIndices();
      sortedVis.forEach((index) => appendTechListRow(index));
      if (selectedTechIndex === null || !vis.includes(selectedTechIndex)) {
        selectedTechIndex = vis[0];
      }
      fillTechEditor(selectedTechIndex);
      selectTechIndex(selectedTechIndex, false);
      updateTabBadges();
      refreshValidationUI();
    }
    function purgeListDragArtifacts() {
      document.querySelectorAll(".mc-drop-placeholder").forEach((el) => el.remove());
      document.querySelectorAll(".mc-card--drop-target").forEach((el) => el.classList.remove("mc-card--drop-target"));
    }
    function renderTechDataClassic() {
      purgeListDragArtifacts();
      techContainer.innerHTML = "";
      const total = aktuelleTechKonfigurationen.length;
      techTb.setDensity(total);
      const vis = getVisibleTechIndices();
      const act = aktuelleTechKonfigurationen.filter((t) => t.aktiv).length;
      const sortedVis = getSortedTechVisibleIndices();
      techMetaStats.textContent = vis.length + " von " + total + " sichtbar · " + act + " aktiv";
      renderTechSuggestions();
      techMetaHint.textContent = listOrderMetaHint("tech");
      if (aktuelleTechKonfigurationen.length === 0) {
        techContainer.appendChild(mkEmptyState("Keine Tech-Parameter."));
        updateTabBadges();
        refreshValidationUI();
        return;
      }
      if (!vis.length) {
        techContainer.appendChild(mkEmptyState("Keine Treffer."));
        updateTabBadges();
        refreshValidationUI();
        return;
      }
      const techColHeader = mkTechColumnSortHeader();
      if (columnSortLockedForTech()) techColHeader.classList.add("mc-col-sort-header--disabled");
      techContainer.appendChild(techColHeader);
      techColHeader._syncColSort();
      sortedVis.forEach((index) => {
        const item = aktuelleTechKonfigurationen[index];
        if (!item) return;
        const card = document.createElement("div");
        card.className = "mc-card";
        card.dataset.techIndex = String(index);
        const te = cardIssuesTech(item);
        if (te.length) {
          card.classList.add("mc-card--invalid");
          const er = document.createElement("p");
          er.className = "mc-card__err";
          er.textContent = te.join(" · ");
          card.appendChild(er);
        }
        const row = document.createElement("div");
        row.className = "mc-card__main-row mc-card__main-row--tech mc-tech-grid";
        const handle = mkDragHandle(techDragEnabled());
        const toggleEl = mkToggle(item.aktiv === true, (v) => {
          item.aktiv = v;
          markDirty();
          renderTechData();
          refreshValidationUI();
        });
        const tw = document.createElement("div");
        tw.className = "mc-toggle-wrap";
        tw.appendChild(toggleEl);
        const input = document.createElement("input");
        input.type = "text";
        input.className = "mc-input";
        input.style.flex = "1";
        input.value = item.begriff || "";
        input.placeholder = "z. B. Fahrzeugzustand";
        input.addEventListener("input", () => {
          item.begriff = input.value;
          markDirty();
          refreshValidationUI();
        });
        row.appendChild(handle);
        row.appendChild(tw);
        const mid = document.createElement("div");
        mid.style.flex = "1";
        mid.style.minWidth = "0";
        mid.appendChild(input);
        row.appendChild(mid);
        const btnDel = mkBtn("ghost", "Löschen", () => {
          pushUndo({ kind: "tech", data: snapshotTech() });
          const ix = parseInt(card.dataset.techIndex, 10);
          aktuelleTechKonfigurationen.splice(ix, 1);
          markDirty();
          renderTechData();
        });
        row.appendChild(btnDel);
        card.appendChild(row);
        setupListDragReorder({
          container: techContainer,
          handle,
          card,
          indexAttr: "data-tech-index",
          getFromIndex: () => parseInt(card.dataset.techIndex, 10),
          isEnabled: techDragEnabled,
          onDrop: (from, to) => {
            if (from === to) return;
            pushUndo({ kind: "tech", data: snapshotTech() });
            const moved = aktuelleTechKonfigurationen[from];
            aktuelleTechKonfigurationen.splice(from, 1);
            const insertAt = from < to ? to - 1 : to;
            aktuelleTechKonfigurationen.splice(insertAt, 0, moved);
            markDirty();
            renderTechData();
          }
        });
        techContainer.appendChild(card);
      });
      updateTabBadges();
      refreshValidationUI();
    }
    function renderTechData() {
      techContainer.hidden = useConfigSplitView();
      techSplit.root.hidden = !useConfigSplitView();
      if (useConfigSplitView()) renderTechDataSplit();
      else renderTechDataClassic();
    }
    const mergeTb = buildListToolbar({
      searchPlaceholder: "Suche nach Basis…",
      onSearch: () => {
        renderMergeConfig();
      },
      filters: [
        { label: "nur aktive", title: "Nur aktive Merge-Gruppen anzeigen" }
      ],
      bulk: { onAll: (flag2) => bulkMergeAlle(flag2) },
      onNeu: () => {
        aktuelleMergeGruppen.push({ basis: "", order: [], aktiv: true });
        selectedMergeIndex = aktuelleMergeGruppen.length - 1;
        markDirty();
        renderMergeConfig();
      }
    });
    const mergeToolbar = mergeTb.toolbar;
    const mergeSearch = mergeTb.search;
    const mergeMetaStats = mergeTb.metaStats;
    const mergeMetaHint = mergeTb.metaHint;
    const mergeOnlyCb = mergeTb.filterCbs[0];
    const mergeSortDropdown = mkSortDropdown(mergeSort, [
      { key: "basis", dir: "asc", label: "Basis A–Z" },
      { key: "basis", dir: "desc", label: "Basis Z–A" },
      { key: "aktiv", dir: "desc", label: "Aktiv zuerst" },
      { key: "orderCount", dir: "desc", label: "Meiste Modifier" }
    ], false, () => renderMergeConfig());
    const mergeMetaRow = mergeToolbar.querySelector(".mc-toolbar__row--meta");
    if (mergeMetaRow) mergeMetaRow.insertBefore(mergeSortDropdown, mergeMetaRow.firstChild);
    footerResetHandlers[2] = async () => {
      const ok = await confirmAsync("Merge-Gruppen auf Defaults zurücksetzen? Aktueller Stand wird vorher gesichert.");
      if (!ok) return;
      pushUndo({ kind: "merge", data: snapshotMerge() });
      speichereConfig(STORAGE_KEYS.backupPrefix + Date.now() + "_mergeGruppen", aktuelleMergeGruppen);
      aktuelleMergeGruppen = JSON.parse(JSON.stringify(mergeGruppenConfigDefault));
      markDirty();
      renderMergeConfig();
      showToast("Merge-Gruppen auf Standard zurückgesetzt", "success");
    };
    const mergeContainer = document.createElement("div");
    mergeContainer.className = "mc-merge-list-scroll mc-config-classic-root";
    const mergeSplitShell = mkConfigSplitShell("merge");
    mergeSplitShell.root.hidden = true;
    const mergeSplit = mergeSplitShell;
    panelMerge.appendChild(mergeToolbar);
    panelMerge.appendChild(mergeContainer);
    panelMerge.appendChild(mergeSplit.root);
    installKonfigTabHelp("merge", "mc-konfig-help-merge", "Hilfe zum Tab Merge-Gruppen", "Hilfe zu Merge-Gruppen", mergeTb.searchRow, null, panelMerge, mergeContainer);
    function mergeCompareValue(group, idx, key) {
      switch (key) {
        case "basis":
          return (group.basis || "").trim();
        case "aktiv":
          return group.aktiv !== false;
        case "orderCount":
          return Array.isArray(group.order) ? group.order.length : 0;
        case "config":
        default:
          return idx;
      }
    }
    function mkMergeColumnSortHeader() {
      return mkColumnSortHeader("mc-col-sort-header--merge", [
        { key: "aktiv", label: "Aktiv" },
        { key: "basis", label: "Basis", left: true },
        { key: "orderCount", label: "Modifier", title: "Anzahl Modifizierer" },
        { spacer: "mc-col-sort-spacer--del" }
      ], () => mergeSort, (s) => {
        mergeSort = s;
      }, () => {
        renderMergeConfig();
      }, "mc-merge-grid");
    }
    function mergeSichtbar(g) {
      if (mergeOnlyCb.checked && g.aktiv === false) return false;
      const f = mergeSearch._input.value.trim().toLowerCase();
      if (!f) return true;
      if ((g.basis || "").toLowerCase().includes(f)) return true;
      if ((g.order || []).some((o) => String(o).toLowerCase().includes(f))) return true;
      return false;
    }
    function getVisibleMergeIndices() {
      const ix = [];
      aktuelleMergeGruppen.forEach((g, idx) => {
        if (mergeSichtbar(g)) ix.push(idx);
      });
      return ix;
    }
    function bulkMergeAlle(flag2) {
      pushUndo({ kind: "merge", data: snapshotMerge() });
      aktuelleMergeGruppen.forEach((g) => {
        g.aktiv = flag2;
      });
      markDirty();
      renderMergeConfig();
      showToast("Alle Merge-Gruppen " + (flag2 ? "aktiviert" : "deaktiviert"), "success");
    }
    function cardIssuesMerge(g) {
      const errs = [];
      if (!(g.basis || "").trim()) errs.push("Basis fehlt");
      if (!Array.isArray(g.order) || !g.order.length) errs.push("Reihenfolge leer");
      return errs;
    }
    function sanitizeSelectedMergeIndex() {
      if (selectedMergeIndex === null) return;
      if (selectedMergeIndex < 0 || selectedMergeIndex >= aktuelleMergeGruppen.length) {
        selectedMergeIndex = null;
      }
    }
    function selectMergeIndex(idx, openSheet) {
      selectedMergeIndex = idx;
      if (useConfigSplitView()) {
        fillMergeEditor(idx);
        if (openSheet !== false) mergeSplit.openEditorSheet();
        mergeSplit.list.querySelectorAll(".mc-config-split__list-item").forEach((el) => {
          el.classList.toggle("mc-config-split__list-item--selected", parseInt(el.dataset.mergeIndex, 10) === idx);
        });
      }
    }
    function fillMergeEditor(idx) {
      const editor = mergeSplit.editor;
      editor.innerHTML = "";
      if (idx === null || !aktuelleMergeGruppen[idx]) {
        fillEditorPlaceholder(editor);
        return;
      }
      const group = aktuelleMergeGruppen[idx];
      const title2 = document.createElement("div");
      title2.className = "mc-config-split__editor-title";
      title2.textContent = (group.basis || "").trim() || "Neue Merge-Gruppe";
      editor.appendChild(title2);
      const fields = document.createElement("div");
      fields.className = "mc-config-split__editor-fields";
      const inpB = document.createElement("input");
      inpB.type = "text";
      inpB.className = "mc-input";
      inpB.value = group.basis || "";
      inpB.placeholder = "Basis, z. B. außenspiegel";
      inpB.addEventListener("input", () => {
        group.basis = inpB.value;
        title2.textContent = (group.basis || "").trim() || "Neue Merge-Gruppe";
        markDirty();
        refreshValidationUI();
        renderMergeSplitListOnly();
      });
      fields.appendChild(mkConfigSplitEditorField("Basis", inpB));
      if (!Array.isArray(group.order)) group.order = [];
      let analysis = { chips: [], uncovered: [] };
      let candidates = [];
      function recompute() {
        candidates = mergeModifierCandidates(group, aktuelleAusstattungsKonfig);
        analysis = analyzeMergeOrder(group, candidates);
      }
      recompute();
      function decorateMergeChip(chip, tok, i) {
        const st = analysis.chips[i];
        if (!st) return;
        const textEl = chip.querySelector(".mc-chip__text");
        if (st.state === "ok") {
          chip.classList.add("mc-chip--hit");
          if (textEl) textEl.title = "Trifft: " + st.hits.map((h) => h.anzeige).join(", ") + " · Klicken zum Bearbeiten";
        } else if (st.state === "shadowed") {
          chip.classList.add("mc-chip--shadowed");
          const by = st.shadowedBy.map((j) => "„" + group.order[j] + "“").join(", ");
          if (textEl) textEl.title = "Überflüssig: wird schon von " + by + " abgedeckt";
        } else {
          chip.classList.add("mc-chip--unmatched");
          if (textEl) textEl.title = "Trifft keinen aktiven Eintrag im Reiter Ausstattung";
        }
      }
      const chipO = mkChipInput(group.order, {
        sortable: true,
        placeholder: "Eigener Begriff…",
        decorateChip: decorateMergeChip,
        onChange: (arr) => {
          group.order = arr;
          recompute();
          syncMergeAssist();
          syncMergePreview();
          markDirty();
          refreshValidationUI();
          renderMergeSplitListOnly();
        }
      });
      const assist = document.createElement("div");
      assist.className = "mc-merge-assist";
      function syncMergeAssist() {
        assist.innerHTML = "";
        chipO.refresh();
        const basisLeer = !(group.basis || "").trim();
        if (basisLeer) {
          assist.hidden = true;
          return;
        }
        assist.hidden = false;
        if (!candidates.length) {
          const p = document.createElement("div");
          p.className = "mc-merge-assist__status mc-merge-assist__status--warn";
          p.textContent = "Kein aktiver Eintrag im Reiter Ausstattung beginnt mit dieser Basis — die Gruppe greift dann nur bei automatisch erkannten Treffern.";
          assist.appendChild(p);
          return;
        }
        if (analysis.uncovered.length) {
          const row = document.createElement("div");
          row.className = "mc-tech-suggest mc-merge-assist__suggest";
          const lab = document.createElement("span");
          lab.className = "mc-tech-suggest__label";
          lab.textContent = "Aus Ausstattung:";
          row.appendChild(lab);
          analysis.uncovered.forEach((c) => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "mc-pr-weight-chip mc-tech-suggest__chip";
            b.textContent = "+ " + c.modifier;
            b.title = c.anzeige;
            b.addEventListener("click", () => chipO.addTokens([c.modifier]));
            row.appendChild(b);
          });
          if (analysis.uncovered.length > 1) {
            row.appendChild(mkBtn("ghost", "Alle übernehmen", () => {
              chipO.addTokens(analysis.uncovered.map((c) => c.modifier));
            }));
          }
          assist.appendChild(row);
        }
        const unwirksam = [];
        analysis.chips.forEach((c, i) => {
          if (c.state !== "ok") unwirksam.push(i);
        });
        const status = document.createElement("div");
        status.className = "mc-merge-assist__status" + (unwirksam.length ? " mc-merge-assist__status--warn" : "");
        const nSortiert = candidates.length - analysis.uncovered.length;
        const txt = document.createElement("span");
        txt.textContent = nSortiert + " von " + candidates.length + " Ausstattungs-Einträgen einsortiert" + (unwirksam.length ? " · " + unwirksam.length + " Chip" + (unwirksam.length === 1 ? "" : "s") + " ohne Wirkung" : "") + " · Chips am ⠿ ziehen zum Sortieren";
        status.appendChild(txt);
        if (unwirksam.length) {
          status.appendChild(mkBtn("ghost", "Unwirksame entfernen", () => chipO.removeIndices(unwirksam)));
        }
        assist.appendChild(status);
      }
      const orderWrap = document.createElement("div");
      orderWrap.className = "mc-merge-order";
      orderWrap.appendChild(chipO.wrap);
      orderWrap.appendChild(assist);
      fields.appendChild(mkConfigSplitEditorField("Modifier-Reihenfolge", orderWrap));
      const preview = document.createElement("div");
      preview.className = "mc-merge-preview";
      function syncMergePreview() {
        preview.innerHTML = "";
        const real = mergePreviewFromCandidates(group, candidates);
        const pv = real || mergePreviewText(group);
        if (!pv) {
          preview.textContent = "Mindestens zwei Modifier eintragen, dann erscheint hier ein Beispiel.";
          return;
        }
        const from = document.createElement("div");
        from.className = "mc-merge-preview__from";
        from.textContent = pv.from.join("  ·  ");
        const arrow = document.createElement("div");
        arrow.className = "mc-merge-preview__arrow";
        arrow.textContent = "↓ wird auf der Fahrzeugseite zu";
        const to = document.createElement("div");
        to.className = "mc-merge-preview__to";
        to.textContent = pv.to;
        preview.appendChild(from);
        preview.appendChild(arrow);
        preview.appendChild(to);
        if (!real || real.total > real.from.length) {
          const note = document.createElement("div");
          note.className = "mc-merge-preview__arrow";
          note.textContent = real ? "Beispiel mit " + real.from.length + " von " + real.total + " passenden Einträgen" : "Nur aus den Chips gebildet — es gibt keine zwei passenden Ausstattungs-Einträge";
          preview.appendChild(note);
        }
      }
      syncMergeAssist();
      syncMergePreview();
      inpB.addEventListener("input", () => {
        recompute();
        syncMergeAssist();
        syncMergePreview();
      });
      fields.appendChild(mkConfigSplitEditorField("Beispiel", preview));
      editor.appendChild(fields);
      const footer = mkConfigSplitEditorFooter();
      const actions = mkConfigSplitEditorActions();
      actions.appendChild(mkBtn("del", "Löschen", async () => {
        const ok = await confirmAsync("Merge-Gruppe löschen?");
        if (!ok) return;
        pushUndo({ kind: "merge", data: snapshotMerge() });
        aktuelleMergeGruppen.splice(idx, 1);
        if (selectedMergeIndex === idx) selectedMergeIndex = null;
        else if (selectedMergeIndex !== null && selectedMergeIndex > idx) selectedMergeIndex--;
        markDirty();
        renderMergeConfig();
        showToast("Merge-Gruppe entfernt", "success");
      }));
      footer.appendChild(actions);
      editor.appendChild(footer);
      pinEditorHeader(editor);
    }
    function appendMergeListRow(index) {
      const group = aktuelleMergeGruppen[index];
      if (!group) return;
      const toggleEl = mkToggle(group.aktiv !== false, (v) => {
        group.aktiv = v;
        markDirty();
        renderMergeConfig();
        refreshValidationUI();
      });
      const tw = document.createElement("div");
      tw.className = "mc-toggle-wrap";
      tw.appendChild(toggleEl);
      const nMod = Array.isArray(group.order) ? group.order.length : 0;
      const badges = [nMod + " Modifier"];
      const errs = cardIssuesMerge(group);
      const row = mkSplitListItem({
        index,
        selected: selectedMergeIndex === index,
        inactive: group.aktiv === false,
        toggleWrap: tw,
        label: (group.basis || "").trim() || "(ohne Basis)",
        title: group.basis || "",
        badges,
        warn: errs.length ? errs.join(" · ") : null,
        onSelect: () => selectMergeIndex(index, true)
      });
      row.dataset.mergeIndex = String(index);
      mergeSplit.list.appendChild(row);
    }
    function getSortedMergeVisibleIndices() {
      const vis = getVisibleMergeIndices();
      return sortIndices(vis, aktuelleMergeGruppen, mergeSort.key, mergeSort.dir, mergeCompareValue);
    }
    function renderMergeSplitListOnly() {
      if (!useConfigSplitView()) return;
      const sel = selectedMergeIndex;
      mergeSplit.list.innerHTML = "";
      getSortedMergeVisibleIndices().forEach((idx) => appendMergeListRow(idx));
      if (sel !== null) {
        mergeSplit.list.querySelectorAll(".mc-config-split__list-item").forEach((el) => {
          el.classList.toggle("mc-config-split__list-item--selected", parseInt(el.dataset.mergeIndex, 10) === sel);
        });
      }
    }
    function mergeMetaHintText() {
      if (useConfigSplitView()) return "Sortierung über Dropdown · Speichern nach Basis";
      return "Spaltenköpfe sortieren die Anzeige · Speichern nach Basis";
    }
    function renderMergeConfigSplit() {
      sanitizeSelectedMergeIndex();
      mergeSplit.list.innerHTML = "";
      const total = aktuelleMergeGruppen.length;
      mergeTb.setDensity(total);
      const vis = getVisibleMergeIndices();
      const act = aktuelleMergeGruppen.filter((g) => g.aktiv !== false).length;
      mergeMetaStats.textContent = vis.length + " von " + total + " sichtbar · " + act + " aktiv";
      mergeMetaHint.textContent = mergeMetaHintText();
      if (aktuelleMergeGruppen.length === 0) {
        mergeSplit.list.appendChild(mkEmptyState("Keine Merge-Gruppen."));
        fillEditorPlaceholder(mergeSplit.editor);
        updateTabBadges();
        refreshValidationUI();
        return;
      }
      if (!vis.length) {
        mergeSplit.list.appendChild(mkEmptyState("Keine Treffer für den aktuellen Filter."));
        fillEditorPlaceholder(mergeSplit.editor);
        updateTabBadges();
        refreshValidationUI();
        return;
      }
      getSortedMergeVisibleIndices().forEach((index) => appendMergeListRow(index));
      if (selectedMergeIndex === null || !vis.includes(selectedMergeIndex)) {
        selectedMergeIndex = vis[0];
      }
      fillMergeEditor(selectedMergeIndex);
      selectMergeIndex(selectedMergeIndex, false);
      updateTabBadges();
      refreshValidationUI();
    }
    function renderMergeConfigClassic() {
      purgeListDragArtifacts();
      mergeContainer.innerHTML = "";
      const total = aktuelleMergeGruppen.length;
      mergeTb.setDensity(total);
      const vis = getVisibleMergeIndices();
      const act = aktuelleMergeGruppen.filter((g) => g.aktiv !== false).length;
      const sortedVis = getSortedMergeVisibleIndices();
      mergeMetaStats.textContent = vis.length + " von " + total + " sichtbar · " + act + " aktiv";
      mergeMetaHint.textContent = mergeMetaHintText();
      if (aktuelleMergeGruppen.length === 0) {
        mergeContainer.appendChild(mkEmptyState("Keine Merge-Gruppen."));
        updateTabBadges();
        refreshValidationUI();
        return;
      }
      if (!vis.length) {
        mergeContainer.appendChild(mkEmptyState("Keine Treffer für den aktuellen Filter."));
        updateTabBadges();
        refreshValidationUI();
        return;
      }
      const mergeColHeader = mkMergeColumnSortHeader();
      mergeContainer.appendChild(mergeColHeader);
      mergeColHeader._syncColSort();
      sortedVis.forEach((index) => {
        const group = aktuelleMergeGruppen[index];
        if (!group) return;
        const card = document.createElement("div");
        card.className = "mc-card" + (group.aktiv === false ? " mc-card--inactive-merge" : "");
        const me = cardIssuesMerge(group);
        if (me.length) {
          card.classList.add("mc-card--invalid");
          const er = document.createElement("p");
          er.className = "mc-card__err";
          er.textContent = me.join(" · ");
          card.appendChild(er);
        }
        const rowTop = document.createElement("div");
        rowTop.className = "mc-card__main-row mc-card__main-row--merge mc-merge-grid";
        const toggleEl = mkToggle(group.aktiv !== false, (v) => {
          group.aktiv = v;
          markDirty();
          renderMergeConfig();
          refreshValidationUI();
        });
        const tw = document.createElement("div");
        tw.className = "mc-toggle-wrap";
        tw.appendChild(toggleEl);
        rowTop.appendChild(tw);
        const inputBasis = document.createElement("input");
        inputBasis.type = "text";
        inputBasis.className = "mc-input";
        inputBasis.value = group.basis || "";
        inputBasis.placeholder = "Basis, z. B. außenspiegel";
        inputBasis.title = "Gemeinsamer Anzeige-Präfix für zusammengefasste Treffer";
        inputBasis.addEventListener("input", () => {
          group.basis = inputBasis.value;
          markDirty();
          refreshValidationUI();
        });
        const inputOrder = mkMergeModifierField(group, rowTop);
        rowTop.appendChild(inputBasis);
        rowTop.appendChild(inputOrder);
        const btnDel = mkBtn("ghost", "Löschen", () => {
          pushUndo({ kind: "merge", data: snapshotMerge() });
          aktuelleMergeGruppen.splice(index, 1);
          markDirty();
          renderMergeConfig();
          showToast("Merge-Gruppe entfernt", "success");
        });
        rowTop.appendChild(btnDel);
        card.appendChild(rowTop);
        mergeContainer.appendChild(card);
      });
      updateTabBadges();
      refreshValidationUI();
    }
    function renderMergeConfig() {
      mergeContainer.hidden = useConfigSplitView();
      mergeSplit.root.hidden = !useConfigSplitView();
      if (useConfigSplitView()) renderMergeConfigSplit();
      else renderMergeConfigClassic();
    }
    const iePanel = document.createElement("div");
    iePanel.className = "mc-ie-panel";
    const ieHeader = document.createElement("div");
    ieHeader.className = "mc-ie-header";
    const ieIntro = document.createElement("p");
    ieIntro.className = "mc-ie-intro";
    ieIntro.innerHTML = "<strong>Backup &amp; Teilen:</strong> Konfiguration als JSON exportieren oder einspielen. Vor dem Import wird automatisch ein Backup angelegt — per <strong>Rückgängig</strong> im Footer wiederherstellbar. Schema <strong>v" + SCHEMA_VERSION + "</strong>.";
    ieHeader.appendChild(ieIntro);
    const ieGridConfig = document.createElement("div");
    ieGridConfig.className = "mc-ie-grid";
    const ieGridPrice = document.createElement("div");
    ieGridPrice.className = "mc-ie-grid";
    const ieGroupConfig = document.createElement("div");
    ieGroupConfig.className = "mc-ie-group";
    const ieGroupConfigTitle = document.createElement("div");
    ieGroupConfigTitle.className = "mc-ie-group__title";
    ieGroupConfigTitle.textContent = "Konfiguration";
    const ieGroupPrice = document.createElement("details");
    ieGroupPrice.className = "mc-ie-group mc-ie-group--collapsible";
    const ieGroupPriceTitle = document.createElement("summary");
    ieGroupPriceTitle.className = "mc-ie-group__title";
    ieGroupPriceTitle.textContent = "Preisdaten-Sync — Inserate und Vergleichsgruppen zwischen Browsern übertragen";
    const cardEx = document.createElement("div");
    cardEx.className = "mc-ie-card mc-ie-card--export";
    const exHead = document.createElement("div");
    exHead.className = "mc-ie-card__head";
    const exTitle = document.createElement("div");
    exTitle.className = "mc-ie-card__title";
    exTitle.textContent = "Export";
    const exDesc = document.createElement("div");
    exDesc.className = "mc-ie-card__desc";
    exDesc.textContent = "Aktuelle Konfiguration als JSON — kopieren oder als Datei speichern.";
    exHead.appendChild(exTitle);
    exHead.appendChild(exDesc);
    const exActions = document.createElement("div");
    exActions.className = "mc-ie-actions";
    const exBtnGroup = document.createElement("div");
    exBtnGroup.className = "mc-btn-group";
    const exportArea = document.createElement("textarea");
    exportArea.className = "mc-textarea mc-ie-code";
    exportArea.readOnly = true;
    exportArea.rows = 12;
    exportArea.setAttribute("aria-label", "Export JSON");
    const exMeta = document.createElement("div");
    exMeta.className = "mc-ie-meta";
    exMeta.textContent = "Dateiname: mobilede-config-YYYY-MM-DD.json";
    function buildExportPayload() {
      return {
        __version: SCHEMA_VERSION,
        suchKonfigurationen: aktuelleAusstattungsKonfig,
        techDataKonfigurationen: aktuelleTechKonfigurationen,
        mergeGruppenConfig: aktuelleMergeGruppen,
        featureFlags: aktuelleFeatureFlags
      };
    }
    function refreshExportArea() {
      exportArea.value = JSON.stringify(buildExportPayload(), null, 2);
    }
    const btnCopyExport = mkBtn("ghost", "Kopieren", async () => {
      refreshExportArea();
      const text = exportArea.value || "";
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
        else {
          exportArea.select();
          document.execCommand("copy");
        }
        showToast("In Zwischenablage kopiert", "success");
      } catch (_e) {
        exportArea.select();
        try {
          document.execCommand("copy");
          showToast("Kopiert (Fallback)", "success");
        } catch (_e2) {
          showToast("Konnte nicht kopieren", "error");
        }
      }
    });
    const btnDownloadExport = mkBtn("primary", "Download", () => {
      refreshExportArea();
      const blob = new Blob([exportArea.value], { type: "application/json" });
      const a = document.createElement("a");
      const y = new Date();
      const dateStr = y.getFullYear() + "-" + String(y.getMonth() + 1).padStart(2, "0") + "-" + String(y.getDate()).padStart(2, "0");
      a.download = "mobilede-config-" + dateStr + ".json";
      a.href = URL.createObjectURL(blob);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2500);
      showToast("Datei gestartet", "success");
    });
    exBtnGroup.appendChild(btnCopyExport);
    exActions.appendChild(exBtnGroup);
    exActions.appendChild(btnDownloadExport);
    cardEx.appendChild(exHead);
    cardEx.appendChild(exActions);
    cardEx.appendChild(exMeta);
    const exJson = document.createElement("details");
    exJson.className = "mc-ie-json";
    const exJsonSum = document.createElement("summary");
    exJsonSum.textContent = "JSON anzeigen";
    exJson.appendChild(exJsonSum);
    exJson.appendChild(exportArea);
    exJson.addEventListener("toggle", () => {
      if (exJson.open) refreshExportArea();
    });
    cardEx.appendChild(exJson);
    const cardIm = document.createElement("div");
    cardIm.className = "mc-ie-card mc-ie-card--import";
    const imHead = document.createElement("div");
    imHead.className = "mc-ie-card__head";
    const imTitle = document.createElement("div");
    imTitle.className = "mc-ie-card__title";
    imTitle.textContent = "Import";
    const imDesc = document.createElement("div");
    imDesc.className = "mc-ie-card__desc";
    imDesc.textContent = "JSON-Datei laden oder einfügen — ersetzt die Konfiguration im Popup (Speichern nicht vergessen).";
    imHead.appendChild(imTitle);
    imHead.appendChild(imDesc);
    const drop = document.createElement("div");
    drop.className = "mc-dropzone";
    drop.setAttribute("role", "button");
    drop.setAttribute("tabindex", "0");
    const dropIcon = document.createElement("span");
    dropIcon.className = "mc-dropzone__icon";
    dropIcon.setAttribute("aria-hidden", "true");
    dropIcon.textContent = "⬆";
    const dropMain = document.createElement("span");
    dropMain.className = "mc-dropzone__main";
    dropMain.textContent = "JSON-Datei hierher ziehen";
    const dropSub = document.createElement("span");
    dropSub.className = "mc-dropzone__sub";
    dropSub.textContent = "oder klicken zum Auswählen";
    drop.appendChild(dropIcon);
    drop.appendChild(dropMain);
    drop.appendChild(dropSub);
    drop.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fileInp.click();
      }
    });
    const fileInp = document.createElement("input");
    fileInp.type = "file";
    fileInp.accept = "application/json,.json";
    fileInp.style.display = "none";
    drop.addEventListener("click", () => fileInp.click());
    drop.addEventListener("dragover", (e) => {
      e.preventDefault();
      drop.classList.add("mc-dropzone--hover");
    });
    drop.addEventListener("dragleave", () => drop.classList.remove("mc-dropzone--hover"));
    drop.addEventListener("drop", (e) => {
      e.preventDefault();
      drop.classList.remove("mc-dropzone--hover");
      const file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      const r = new FileReader();
      r.onload = () => {
        importArea.value = String(r.result || "");
        syncImportSummary();
        showToast("Datei eingeladen – bitte prüfen", "success");
      };
      r.readAsText(file);
    });
    fileInp.addEventListener("change", () => {
      const file = fileInp.files && fileInp.files[0];
      if (!file) return;
      const r = new FileReader();
      r.onload = () => {
        importArea.value = String(r.result || "");
        syncImportSummary();
        showToast("Datei eingeladen", "success");
      };
      r.readAsText(file);
      fileInp.value = "";
    });
    const importArea = document.createElement("textarea");
    importArea.className = "mc-textarea mc-ie-code";
    importArea.rows = 10;
    importArea.placeholder = "JSON einfügen oder aus Datei laden…";
    importArea.setAttribute("aria-label", "Import JSON");
    const imFooter = document.createElement("div");
    imFooter.className = "mc-ie-import-footer";
    const imSummary = document.createElement("div");
    imSummary.className = "mc-ie-summary";
    imSummary.setAttribute("aria-live", "polite");
    function syncImportSummary() {
      const sum = summarizeConfigImport(importArea.value, SCHEMA_VERSION);
      imSummary.textContent = sum.empty ? "" : sum.ok ? "Enthält: " + sum.message : sum.message;
      imSummary.classList.toggle("mc-ie-summary--ok", !!sum.ok);
      imSummary.classList.toggle("mc-ie-summary--error", !sum.ok && !sum.empty);
      btnImport.disabled = !sum.ok;
    }
    importArea.addEventListener("input", syncImportSummary);
    const btnImport = mkBtn("primary", "Import durchführen", async () => {
      const text = importArea.value.trim();
      if (!text) {
        showToast("Import: Textfeld ist leer", "warn");
        return;
      }
      try {
        JSON.parse(text);
      } catch (err) {
        showToast("Ungültiges JSON: " + err, "error");
        return;
      }
      const sum = summarizeConfigImport(text, SCHEMA_VERSION);
      if (!sum.ok) {
        showToast(sum.message, "error");
        return;
      }
      const ok = await confirmAsync("Import ersetzt die Konfiguration im Popup durch: " + sum.message + ".\n\nVorher wird automatisch ein Backup angelegt; übernommen wird erst mit Speichern. Fortfahren?");
      if (!ok) return;
      try {
        const obj = JSON.parse(text);
        const ts = Date.now();
        pushUndo({ kind: "all", aus: snapshotAus(), tech: snapshotTech(), merge: snapshotMerge(), flags: snapshotFlags() });
        speichereConfig(STORAGE_KEYS.backupPrefix + ts + "_config", aktuelleAusstattungsKonfig);
        speichereConfig(STORAGE_KEYS.backupPrefix + ts + "_techconfig", aktuelleTechKonfigurationen);
        speichereConfig(STORAGE_KEYS.backupPrefix + ts + "_mergeGruppen", aktuelleMergeGruppen);
        if (Array.isArray(obj.suchKonfigurationen)) aktuelleAusstattungsKonfig = obj.suchKonfigurationen;
        if (Array.isArray(obj.techDataKonfigurationen)) aktuelleTechKonfigurationen = obj.techDataKonfigurationen;
        if (Array.isArray(obj.mergeGruppenConfig)) aktuelleMergeGruppen = obj.mergeGruppenConfig;
        if (obj.featureFlags && typeof obj.featureFlags === "object") {
          aktuelleFeatureFlags = mergeConfigListUi(
            obj.featureFlags,
            { ...featureFlagsDefault(), ...obj.featureFlags }
          );
          aktuelleFeatureFlags.listOrder = mergeListOrder(aktuelleFeatureFlags.listOrder);
          aktuelleFeatureFlags.srpSort = mergeSrpSort(aktuelleFeatureFlags.srpSort);
          aktuelleFeatureFlags.priceRating = mergePriceRating(aktuelleFeatureFlags.priceRating);
          aktuelleFeatureFlags.debug = mergeDebugConfig(aktuelleFeatureFlags.debug, aktuelleFeatureFlags);
          aktuelleFeatureFlags.priceRatingDebug = aktuelleFeatureFlags.debug.enabled && aktuelleFeatureFlags.debug.scopes.price === true;
          aktuelleFeatureFlags.priceRatingPerfDebug = aktuelleFeatureFlags.debug.enabled && aktuelleFeatureFlags.debug.scopes.perf === true;
        }
        let mergeInfo = "";
        if (obj.priceDataStore && typeof obj.priceDataStore === "object") {
          const merged = mergePriceDataStoreImport(obj.priceDataStore);
          if (merged.mergedAds || merged.mergedCohorts) {
            notifyCohortCacheUpdated();
          }
          mergeInfo = " · Preisdaten: " + merged.mergedAds + " Ads, " + merged.mergedCohorts + " Kohorten";
        }
        markDirty();
        onConfigListUiChanged();
        renderConfig();
        refreshExportArea();
        showToast("Import angewendet. Backup-Zeitstempel: " + ts + mergeInfo + ". Bitte Speichern klicken.", "success");
      } catch (e2) {
        showToast("Fehler beim Import: " + e2, "error");
      }
    });
    imFooter.appendChild(imSummary);
    imFooter.appendChild(btnImport);
    btnImport.disabled = true;
    cardIm.appendChild(imHead);
    cardIm.appendChild(drop);
    cardIm.appendChild(fileInp);
    cardIm.appendChild(importArea);
    cardIm.appendChild(imFooter);
    const cardStoreEx = document.createElement("div");
    cardStoreEx.className = "mc-ie-card mc-ie-card--export";
    const storeExHead = document.createElement("div");
    storeExHead.className = "mc-ie-card__head";
    const storeExTitle = document.createElement("div");
    storeExTitle.className = "mc-ie-card__title";
    storeExTitle.textContent = "Preisdaten-Export";
    const storeExDesc = document.createElement("div");
    storeExDesc.className = "mc-ie-card__desc";
    storeExDesc.textContent = "Lokalen Preisdaten-Store (Inserate + Kohorten) als JSON exportieren.";
    storeExHead.appendChild(storeExTitle);
    storeExHead.appendChild(storeExDesc);
    const storeExActions = document.createElement("div");
    storeExActions.className = "mc-ie-actions";
    const storeExBtnGroup = document.createElement("div");
    storeExBtnGroup.className = "mc-btn-group";
    const storeExportArea = document.createElement("textarea");
    storeExportArea.className = "mc-textarea mc-ie-code";
    storeExportArea.readOnly = true;
    storeExportArea.rows = 12;
    storeExportArea.setAttribute("aria-label", "Preisdaten Export JSON");
    const storeExMeta = document.createElement("div");
    storeExMeta.className = "mc-ie-meta";
    function buildPriceStoreExportPayload() {
      return {
        priceDataStore: readPriceDataStore()
      };
    }
    function refreshPriceStoreExportArea() {
      const payload = buildPriceStoreExportPayload();
      const store = payload.priceDataStore || {};
      const adsCount = Object.keys(store.adsById || {}).length;
      const cohortsCount = Object.keys(store.cohortsByKey || {}).length;
      storeExportArea.value = JSON.stringify(payload, null, 2);
      storeExMeta.textContent = "Dateiname: mobilede-preisdaten-YYYY-MM-DD.json · " + adsCount + " Inserate · " + cohortsCount + " Kohorten";
    }
    const btnStoreCopyExport = mkBtn("ghost", "Kopieren", async () => {
      refreshPriceStoreExportArea();
      const text = storeExportArea.value || "";
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
        else {
          storeExportArea.select();
          document.execCommand("copy");
        }
        showToast("Preisdaten in Zwischenablage kopiert", "success");
      } catch (_e) {
        storeExportArea.select();
        try {
          document.execCommand("copy");
          showToast("Kopiert (Fallback)", "success");
        } catch (_e2) {
          showToast("Konnte nicht kopieren", "error");
        }
      }
    });
    const btnStoreDownloadExport = mkBtn("primary", "Download", () => {
      refreshPriceStoreExportArea();
      const blob = new Blob([storeExportArea.value], { type: "application/json" });
      const a = document.createElement("a");
      const y = new Date();
      const dateStr = y.getFullYear() + "-" + String(y.getMonth() + 1).padStart(2, "0") + "-" + String(y.getDate()).padStart(2, "0");
      a.download = "mobilede-preisdaten-" + dateStr + ".json";
      a.href = URL.createObjectURL(blob);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2500);
      showToast("Preisdaten-Datei gestartet", "success");
    });
    storeExBtnGroup.appendChild(btnStoreCopyExport);
    storeExActions.appendChild(storeExBtnGroup);
    storeExActions.appendChild(btnStoreDownloadExport);
    cardStoreEx.appendChild(storeExHead);
    cardStoreEx.appendChild(storeExActions);
    cardStoreEx.appendChild(storeExMeta);
    const storeJson = document.createElement("details");
    storeJson.className = "mc-ie-json";
    const storeJsonSum = document.createElement("summary");
    storeJsonSum.textContent = "JSON anzeigen";
    storeJson.appendChild(storeJsonSum);
    storeJson.appendChild(storeExportArea);
    storeJson.addEventListener("toggle", () => {
      if (storeJson.open) refreshPriceStoreExportArea();
    });
    cardStoreEx.appendChild(storeJson);
    const cardStoreIm = document.createElement("div");
    cardStoreIm.className = "mc-ie-card mc-ie-card--import";
    const storeImHead = document.createElement("div");
    storeImHead.className = "mc-ie-card__head";
    const storeImTitle = document.createElement("div");
    storeImTitle.className = "mc-ie-card__title";
    storeImTitle.textContent = "Preisdaten-Import";
    const storeImDesc = document.createElement("div");
    storeImDesc.className = "mc-ie-card__desc";
    storeImDesc.textContent = "JSON laden/einfügen und mit lokalem Preisdaten-Store zusammenführen (neuester Zeitstempel gewinnt).";
    storeImHead.appendChild(storeImTitle);
    storeImHead.appendChild(storeImDesc);
    const storeDrop = document.createElement("div");
    storeDrop.className = "mc-dropzone";
    storeDrop.setAttribute("role", "button");
    storeDrop.setAttribute("tabindex", "0");
    const storeDropIcon = document.createElement("span");
    storeDropIcon.className = "mc-dropzone__icon";
    storeDropIcon.setAttribute("aria-hidden", "true");
    storeDropIcon.textContent = "⬆";
    const storeDropMain = document.createElement("span");
    storeDropMain.className = "mc-dropzone__main";
    storeDropMain.textContent = "Preisdaten-JSON hierher ziehen";
    const storeDropSub = document.createElement("span");
    storeDropSub.className = "mc-dropzone__sub";
    storeDropSub.textContent = "oder klicken zum Auswählen";
    storeDrop.appendChild(storeDropIcon);
    storeDrop.appendChild(storeDropMain);
    storeDrop.appendChild(storeDropSub);
    storeDrop.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        storeFileInp.click();
      }
    });
    const storeFileInp = document.createElement("input");
    storeFileInp.type = "file";
    storeFileInp.accept = "application/json,.json";
    storeFileInp.style.display = "none";
    storeDrop.addEventListener("click", () => storeFileInp.click());
    storeDrop.addEventListener("dragover", (e) => {
      e.preventDefault();
      storeDrop.classList.add("mc-dropzone--hover");
    });
    storeDrop.addEventListener("dragleave", () => storeDrop.classList.remove("mc-dropzone--hover"));
    const storeImportArea = document.createElement("textarea");
    storeImportArea.className = "mc-textarea mc-ie-code";
    storeImportArea.rows = 10;
    storeImportArea.placeholder = "Preisdaten-JSON einfügen oder aus Datei laden…";
    storeImportArea.setAttribute("aria-label", "Preisdaten Import JSON");
    storeDrop.addEventListener("drop", (e) => {
      e.preventDefault();
      storeDrop.classList.remove("mc-dropzone--hover");
      const file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      const r = new FileReader();
      r.onload = () => {
        storeImportArea.value = String(r.result || "");
        showToast("Preisdaten-Datei eingeladen", "success");
      };
      r.readAsText(file);
    });
    storeFileInp.addEventListener("change", () => {
      const file = storeFileInp.files && storeFileInp.files[0];
      if (!file) return;
      const r = new FileReader();
      r.onload = () => {
        storeImportArea.value = String(r.result || "");
        showToast("Preisdaten-Datei eingeladen", "success");
      };
      r.readAsText(file);
      storeFileInp.value = "";
    });
    const storeImFooter = document.createElement("div");
    storeImFooter.className = "mc-ie-import-footer";
    const btnStoreImport = mkBtn("primary", "Preisdaten importieren", () => {
      const text = storeImportArea.value.trim();
      if (!text) {
        showToast("Import: Textfeld ist leer", "warn");
        return;
      }
      try {
        const obj = JSON.parse(text);
        const source = obj && obj.priceDataStore ? obj.priceDataStore : obj;
        const merged = mergePriceDataStoreImport(source);
        notifyCohortCacheUpdated();
        appendSrpDebugLog("info", "Preisdaten-Store Import (Konfig-Tab)", merged);
        showToast("Preisdaten importiert: " + merged.mergedAds + " Ads, " + merged.mergedCohorts + " Kohorten", "success");
        refreshPriceStoreExportArea();
      } catch (err) {
        showToast("Ungültiges Preisdaten-JSON: " + err, "error");
      }
    });
    storeImFooter.appendChild(btnStoreImport);
    cardStoreIm.appendChild(storeImHead);
    cardStoreIm.appendChild(storeDrop);
    cardStoreIm.appendChild(storeFileInp);
    cardStoreIm.appendChild(storeImportArea);
    cardStoreIm.appendChild(storeImFooter);
    ieGridConfig.appendChild(cardEx);
    ieGridConfig.appendChild(cardIm);
    ieGridPrice.appendChild(cardStoreEx);
    ieGridPrice.appendChild(cardStoreIm);
    ieGroupConfig.appendChild(ieGroupConfigTitle);
    ieGroupConfig.appendChild(ieGridConfig);
    ieGroupPrice.appendChild(ieGroupPriceTitle);
    ieGroupPrice.appendChild(ieGridPrice);
    iePanel.appendChild(ieHeader);
    iePanel.appendChild(ieGroupConfig);
    iePanel.appendChild(ieGroupPrice);
    panelIE.appendChild(iePanel);
    installKonfigTabHelp("ie", "mc-konfig-help-ie", "Hilfe zum Tab Import / Export", "Hilfe zu Import und Export", ieHeader, null, iePanel, null);
    const configPanel = document.createElement("div");
    configPanel.className = "mc-config-panel";
    const configHeader = document.createElement("div");
    configHeader.className = "mc-config-header";
    const configIntro = document.createElement("p");
    configIntro.className = "mc-config-intro";
    configIntro.innerHTML = "<strong>Skript-Einstellungen</strong> — Änderungen gelten nach <strong>Speichern</strong>. Details im „?“.";
    configHeader.appendChild(configIntro);
    const configContainer = document.createElement("div");
    configContainer.className = "mc-config-body";
    configPanel.appendChild(configHeader);
    configPanel.appendChild(configContainer);
    panelConfig.appendChild(configPanel);
    installKonfigTabHelp("config", "mc-konfig-help-config", "Hilfe zum Tab Config", "Hilfe zu Config", configHeader, null, configPanel, configContainer);
    let configDebugUnlockClicks = 0;
    let configDebugUnlockTimer = null;
    let configDebugUiUnlocked = !!getDebugConfig(aktuelleFeatureFlags).enabled;
    cleanupOnClose.add(() => clearTimeout(configDebugUnlockTimer));
    configIntro.addEventListener("click", () => {
      configDebugUnlockClicks++;
      clearTimeout(configDebugUnlockTimer);
      configDebugUnlockTimer = setTimeout(() => {
        configDebugUnlockClicks = 0;
      }, 1500);
      if (configDebugUnlockClicks < 5) return;
      configDebugUnlockClicks = 0;
      const visible = !!getDebugConfig(aktuelleFeatureFlags).enabled || configDebugUiUnlocked;
      if (visible) {
        const scopes = {};
        DEBUG_SCOPE_DEFINITIONS.forEach((def) => {
          scopes[def.key] = false;
        });
        persistDebugConfig({ enabled: false, showSrpLogCard: false, scopes });
        syncDebugLogCardsOnPage();
        configDebugUiUnlocked = false;
        syncDebugFromStorage();
        if (activeConfigSection === "debug") activeConfigSection = "general";
        renderConfig();
        showToast("Debug-Bereich ausgeblendet — alle Debug-Ausgaben aus", "success");
      } else {
        configDebugUiUnlocked = true;
        activeConfigSection = "debug";
        renderConfig();
        showToast("Debug-Bereich eingeblendet", "success");
      }
    });
    footerResetHandlers[4] = async () => {
      const ok = await confirmAsync("Alle Feature-Flags auf Standard zurücksetzen?");
      if (!ok) return;
      pushFlagsUndo();
      const keepDebug = {
        debug: aktuelleFeatureFlags.debug,
        priceRatingDebug: aktuelleFeatureFlags.priceRatingDebug,
        priceRatingPerfDebug: aktuelleFeatureFlags.priceRatingPerfDebug
      };
      aktuelleFeatureFlags = { ...featureFlagsDefault(), ...keepDebug };
      markDirty();
      onConfigListUiChanged();
      renderConfig();
      showToast("Feature-Flags zurückgesetzt", "success");
    };
    function onListOrderChanged() {
      aktuelleFeatureFlags.listOrder = mergeListOrder(aktuelleFeatureFlags.listOrder);
      markDirty();
      updateTabBadges();
      renderAusstattung();
      renderTechData();
      renderConfig();
    }
    function jumpToAusEntry(idx) {
      if (!aktuelleAusstattungsKonfig[idx]) return;
      if (ausSearch && ausSearch._input && ausSearch._input.value) ausSearch._input.value = "";
      ausTb.filterCbs.forEach((cb) => {
        cb.checked = false;
      });
      setActiveTab(0);
      if (useConfigSplitView()) {
        renderAusstattung();
        selectAusIndex(idx, true);
      } else {
        expandedAusstattungIndex = idx;
        renderAusstattung();
      }
      const el = panelAus.querySelector('[data-cfg-index="' + idx + '"]');
      if (el) el.scrollIntoView({ block: "nearest" });
    }
    let activeConfigSection = "general";
    const CONFIG_SECTIONS = [
      { key: "general", label: "Allgemein" },
      { key: "lists", label: "Listen & Sortierung" },
      { key: "srp", label: "Suchergebnisse" },
      { key: "price", label: "Preisbewertung" },
      { key: "debug", label: "Debug" }
    ];
    function renderConfig() {
      configContainer.innerHTML = "";
      const debugVisible = !!getDebugConfig(aktuelleFeatureFlags).enabled || configDebugUiUnlocked;
      if (activeConfigSection === "debug" && !debugVisible) activeConfigSection = "general";
      const cfgLayout = document.createElement("div");
      cfgLayout.className = "mc-config-layout";
      const cfgNav = document.createElement("nav");
      cfgNav.className = "mc-config-nav";
      cfgNav.setAttribute("aria-label", "Bereiche der Einstellungen");
      CONFIG_SECTIONS.forEach((sec) => {
        if (sec.key === "debug" && !debugVisible) return;
        const b = document.createElement("button");
        b.type = "button";
        b.className = "mc-config-nav-btn";
        b.textContent = sec.label;
        if (sec.key === activeConfigSection) b.setAttribute("aria-current", "page");
        b.addEventListener("click", () => {
          if (activeConfigSection === sec.key) return;
          activeConfigSection = sec.key;
          renderConfig();
          panelConfig.scrollTop = 0;
          configContainer.scrollTop = 0;
        });
        cfgNav.appendChild(b);
      });
      const cfgContent = document.createElement("div");
      cfgContent.className = "mc-config-content";
      cfgLayout.appendChild(cfgNav);
      cfgLayout.appendChild(cfgContent);
      configContainer.appendChild(cfgLayout);
      function mountConfigSection(key, el) {
        if (key === activeConfigSection) cfgContent.appendChild(el);
      }
      aktuelleFeatureFlags.listOrder = mergeListOrder(aktuelleFeatureFlags.listOrder);
      aktuelleFeatureFlags.srpSort = mergeSrpSort(aktuelleFeatureFlags.srpSort);
      const lo = aktuelleFeatureFlags.listOrder;
      const srp = aktuelleFeatureFlags.srpSort;
      function listOrderHintText() {
        if (lo.mode !== "manual") {
          return "Alphabetisch: Beim Speichern werden Ausstattung und Tech-Daten nach Anzeigetext sortiert.";
        }
        const parts = [];
        if (lo.scopes.ausstattungFavorites) parts.push("Favoriten");
        if (lo.scopes.ausstattung) parts.push("gesamte Ausstattungsliste");
        if (lo.scopes.tech) parts.push("Tech-Daten");
        if (!parts.length) {
          return "Manuell: Wähle mindestens einen Bereich — dann erscheint am Griff ⋮⋮ Drag-and-Drop.";
        }
        let msg = "Manuell aktiv: Ziehen per ⋮⋮ in " + parts.join(", ") + ".";
        if (lo.applyToVehicleResults) {
          msg += " Dieselbe Reihenfolge gilt auf der Fahrzeugdetailseite.";
        }
        return msg;
      }
      function appendFeaturesSection() {
        if (!FEATURE_FLAG_DEFINITIONS.length) return;
        const featSec = document.createElement("div");
        featSec.className = "mc-config-section";
        const featSecTitle = document.createElement("div");
        featSecTitle.className = "mc-config-section-title";
        featSecTitle.textContent = "Features";
        featSec.appendChild(featSecTitle);
        const featList = document.createElement("div");
        featList.className = "mc-config-features";
        FEATURE_FLAG_DEFINITIONS.forEach((def) => {
          const card = document.createElement("div");
          card.className = "mc-card mc-feature-card";
          const row = document.createElement("div");
          row.className = "mc-card__main-row mc-card__main-row--feature";
          const txtCol = document.createElement("div");
          txtCol.className = "mc-feature-text";
          const title2 = document.createElement("div");
          title2.className = "mc-feature-title";
          title2.textContent = def.title;
          const desc = document.createElement("div");
          desc.className = "mc-feature-desc";
          desc.textContent = def.description || "";
          txtCol.appendChild(title2);
          if (def.description) txtCol.appendChild(desc);
          const aside = document.createElement("div");
          aside.className = "mc-feature-aside";
          const current = aktuelleFeatureFlags[def.key];
          const statusLbl = document.createElement("span");
          statusLbl.className = "mc-feature-status" + (current !== false ? " mc-feature-status--on" : "");
          statusLbl.textContent = current !== false ? "Aktiv" : "Aus";
          const toggleEl = mkToggle(current !== false, (v) => {
            pushFlagsUndo();
            aktuelleFeatureFlags[def.key] = v;
            markDirty();
            statusLbl.textContent = v ? "Aktiv" : "Aus";
            statusLbl.classList.toggle("mc-feature-status--on", v);
            updateTabBadges();
          });
          aside.appendChild(statusLbl);
          aside.appendChild(toggleEl);
          row.appendChild(txtCol);
          row.appendChild(aside);
          card.appendChild(row);
          featList.appendChild(card);
        });
        featSec.appendChild(featList);
        mountConfigSection("general", featSec);
      }
      appendFeaturesSection();
      function syncListOrderUi() {
        const manual = lo.mode === "manual";
        const hasScope = manual && (lo.scopes.ausstattung || lo.scopes.ausstattungFavorites || lo.scopes.tech);
        loHint.textContent = listOrderHintText();
        loHint.classList.toggle("mc-lo-hint--active", manual && hasScope);
        modeBtns.forEach(({ val, btn }) => {
          const on = lo.mode === val;
          btn.classList.toggle("mc-lo-segment-btn--active", on);
          btn.setAttribute("aria-checked", on ? "true" : "false");
        });
        scopeUi.forEach(({ key, wrap, cb }) => {
          const on = !!lo.scopes[key];
          wrap.classList.toggle("mc-lo-scope-item--on", manual && on);
          wrap.classList.toggle("mc-lo-scope-item--disabled", !manual);
          cb.disabled = !manual;
          cb.checked = manual && on;
        });
        vehWrap.classList.toggle("mc-lo-veh--disabled", !hasScope);
        vehWrap.classList.toggle("mc-lo-veh--on", hasScope && !!lo.applyToVehicleResults);
        vehCb.disabled = !hasScope;
        vehCb.checked = hasScope && !!lo.applyToVehicleResults;
      }
      const uiListCard = document.createElement("div");
      uiListCard.className = "mc-card mc-list-order-card";
      const uiHead = document.createElement("div");
      uiHead.className = "mc-feature-title";
      uiHead.textContent = "Listen-Layout";
      const uiDesc = document.createElement("div");
      uiDesc.className = "mc-feature-desc";
      uiDesc.textContent = "Gilt für die Tabs Ausstattung, Tech-Daten und Merge-Gruppen. Split-View: kompakte Liste links, Editor rechts (auf schmalen Screens als Sheet).";
      const uiMode = document.createElement("div");
      uiMode.className = "mc-lo-segment";
      uiMode.setAttribute("role", "radiogroup");
      uiMode.setAttribute("aria-label", "Listen-Layout");
      const uiLayoutBtns = [];
      function syncUiLayoutBtns() {
        const cur = getConfigListUi(aktuelleFeatureFlags);
        uiLayoutBtns.forEach(({ val, btn }) => {
          btn.classList.toggle("mc-lo-segment-btn--active", cur === val);
          btn.setAttribute("aria-checked", cur === val ? "true" : "false");
        });
      }
      [["classic", "Klassisch"], ["split", "Split-View (neu)"]].forEach(([val, lab]) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "mc-lo-segment-btn";
        btn.textContent = lab;
        btn.setAttribute("role", "radio");
        btn.addEventListener("click", () => {
          pushFlagsUndo();
          aktuelleFeatureFlags.configListUi = val;
          syncUiLayoutBtns();
          markDirty();
          onConfigListUiChanged();
        });
        uiLayoutBtns.push({ val, btn });
        uiMode.appendChild(btn);
      });
      uiListCard.appendChild(uiHead);
      uiListCard.appendChild(uiDesc);
      uiListCard.appendChild(uiMode);
      syncUiLayoutBtns();
      const uiListSec = document.createElement("div");
      uiListSec.className = "mc-config-section";
      const uiListSecTitle = document.createElement("div");
      uiListSecTitle.className = "mc-config-section-title";
      uiListSecTitle.textContent = "Konfig-Popup";
      uiListSec.appendChild(uiListSecTitle);
      uiListSec.appendChild(uiListCard);
      mountConfigSection("general", uiListSec);
      const loCard = document.createElement("div");
      loCard.className = "mc-card mc-list-order-card";
      const loHead = document.createElement("div");
      loHead.className = "mc-feature-title";
      loHead.textContent = "Listen-Reihenfolge";
      const loDesc = document.createElement("div");
      loDesc.className = "mc-feature-desc";
      loDesc.textContent = "Steuert Sortierung beim Speichern und optional Drag-and-Drop im Konfig-Popup.";
      const loHint = document.createElement("div");
      loHint.className = "mc-lo-hint";
      const loBody = document.createElement("div");
      loBody.className = "mc-lo-body";
      const modeSec = document.createElement("div");
      modeSec.className = "mc-lo-section";
      const modeTitle = document.createElement("div");
      modeTitle.className = "mc-lo-section-title";
      modeTitle.textContent = "Modus";
      const loMode = document.createElement("div");
      loMode.className = "mc-lo-segment";
      loMode.setAttribute("role", "radiogroup");
      loMode.setAttribute("aria-label", "Sortiermodus");
      const modeBtns = [];
      [["alphabet", "Alphabetisch"], ["manual", "Manuell"]].forEach(([val, lab]) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "mc-lo-segment-btn";
        btn.textContent = lab;
        btn.setAttribute("role", "radio");
        btn.addEventListener("click", () => {
          pushFlagsUndo();
          lo.mode = val;
          syncListOrderUi();
          onListOrderChanged();
        });
        modeBtns.push({ val, btn });
        loMode.appendChild(btn);
      });
      modeSec.appendChild(modeTitle);
      modeSec.appendChild(loMode);
      const scopeSec = document.createElement("div");
      scopeSec.className = "mc-lo-section";
      const scopeTitle = document.createElement("div");
      scopeTitle.className = "mc-lo-section-title";
      scopeTitle.textContent = "Bereiche (nur bei Manuell)";
      const loScopeGrid = document.createElement("div");
      loScopeGrid.className = "mc-lo-scope-grid";
      const scopeUi = [];
      [
        ["ausstattungFavorites", "Favoriten", "Nur Stern-Einträge im Ausstattungs-Tab"],
        ["ausstattung", "Gesamte Ausstattungsliste", "Alle Zeilen inkl. Favoriten & Rest"],
        ["tech", "Tech-Daten", "Reihenfolge im Tech-Daten-Tab"]
      ].forEach(([key, lab, sub]) => {
        const wrap = document.createElement("label");
        wrap.className = "mc-lo-scope-item";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.addEventListener("change", () => {
          pushFlagsUndo();
          lo.scopes[key] = cb.checked;
          syncListOrderUi();
          onListOrderChanged();
        });
        const text = document.createElement("span");
        text.className = "mc-lo-scope-text";
        const labEl = document.createElement("span");
        labEl.className = "mc-lo-scope-label";
        labEl.textContent = lab;
        const subEl = document.createElement("span");
        subEl.className = "mc-lo-scope-sub";
        subEl.textContent = sub;
        text.appendChild(labEl);
        text.appendChild(subEl);
        wrap.appendChild(cb);
        wrap.appendChild(text);
        loScopeGrid.appendChild(wrap);
        scopeUi.push({ key, wrap, cb });
      });
      scopeSec.appendChild(scopeTitle);
      scopeSec.appendChild(loScopeGrid);
      const vehSec = document.createElement("div");
      vehSec.className = "mc-lo-section";
      const vehTitle = document.createElement("div");
      vehTitle.className = "mc-lo-section-title";
      vehTitle.textContent = "Fahrzeugdetailseite";
      const vehWrap = document.createElement("label");
      vehWrap.className = "mc-lo-veh";
      const vehCb = document.createElement("input");
      vehCb.type = "checkbox";
      vehCb.addEventListener("change", () => {
        pushFlagsUndo();
        lo.applyToVehicleResults = vehCb.checked;
        syncListOrderUi();
        onListOrderChanged();
      });
      const vehText = document.createElement("span");
      vehText.className = "mc-lo-scope-text";
      const vehLab = document.createElement("span");
      vehLab.className = "mc-lo-scope-label";
      vehLab.textContent = "Reihenfolge übernehmen";
      const vehSub = document.createElement("span");
      vehSub.className = "mc-lo-scope-sub";
      vehSub.textContent = "Gefundene Begriffe / Tech-Daten in derselben Reihenfolge wie hier";
      vehText.appendChild(vehLab);
      vehText.appendChild(vehSub);
      vehWrap.appendChild(vehCb);
      vehWrap.appendChild(vehText);
      vehSec.appendChild(vehTitle);
      vehSec.appendChild(vehWrap);
      const loDivider = document.createElement("div");
      loDivider.className = "mc-lo-divider";
      loBody.appendChild(modeSec);
      loBody.appendChild(scopeSec);
      loBody.appendChild(loDivider);
      loBody.appendChild(vehSec);
      loCard.appendChild(loHead);
      loCard.appendChild(loDesc);
      loCard.appendChild(loHint);
      loCard.appendChild(loBody);
      syncListOrderUi();
      const loSec = document.createElement("div");
      loSec.className = "mc-config-section";
      const loSecTitle = document.createElement("div");
      loSecTitle.className = "mc-config-section-title";
      loSecTitle.textContent = "Listen & Sortierung";
      loSec.appendChild(loSecTitle);
      loSec.appendChild(loCard);
      mountConfigSection("lists", loSec);
      const srpCard = document.createElement("div");
      srpCard.className = "mc-card mc-list-order-card";
      const srpHead = document.createElement("div");
      srpHead.className = "mc-feature-title";
      srpHead.textContent = "Standard-Sortierung (Suchergebnisse)";
      const srpDesc = document.createElement("div");
      srpDesc.className = "mc-feature-desc";
      srpDesc.textContent = "Beim Öffnen einer Suche wird diese Sortierung gesetzt. Änderst du sie danach im Dropdown von mobile.de, bleibt deine Wahl bis zur nächsten Suche.";
      const srpBody = document.createElement("div");
      srpBody.className = "mc-srp-body";
      const srpEnableRow = document.createElement("div");
      srpEnableRow.className = "mc-card__main-row mc-card__main-row--feature";
      const srpEnableTxt = document.createElement("div");
      srpEnableTxt.className = "mc-feature-text";
      const srpEnableLab = document.createElement("div");
      srpEnableLab.className = "mc-feature-title";
      srpEnableLab.textContent = "Auf Suchergebnisseiten anwenden";
      srpEnableTxt.appendChild(srpEnableLab);
      const srpEnableAside = document.createElement("div");
      srpEnableAside.className = "mc-feature-aside";
      const srpEnableStatus = document.createElement("span");
      srpEnableStatus.className = "mc-feature-status" + (srp.enabled ? " mc-feature-status--on" : "");
      srpEnableStatus.textContent = srp.enabled ? "Aktiv" : "Aus";
      const srpEnableToggle = mkToggle(!!srp.enabled, (v) => {
        pushFlagsUndo();
        srp.enabled = v;
        aktuelleFeatureFlags.srpSort = srp;
        markDirty();
        srpEnableStatus.textContent = v ? "Aktiv" : "Aus";
        srpEnableStatus.classList.toggle("mc-feature-status--on", v);
        syncSrpSortUi();
        updateTabBadges();
      });
      srpEnableAside.appendChild(srpEnableStatus);
      srpEnableAside.appendChild(srpEnableToggle);
      srpEnableRow.appendChild(srpEnableTxt);
      srpEnableRow.appendChild(srpEnableAside);
      const srpSelectWrap = document.createElement("div");
      srpSelectWrap.className = "mc-srp-select-wrap";
      const srpSelectLab = document.createElement("label");
      srpSelectLab.className = "mc-lo-section-title";
      srpSelectLab.textContent = "Sortierung";
      const srpSelect = document.createElement("select");
      srpSelect.className = "mc-srp-select";
      srpSelect.setAttribute("aria-label", "Standard-Sortierung Suchergebnisse");
      SRP_SORT_OPTIONS.forEach((opt) => {
        const o = document.createElement("option");
        o.value = opt.id;
        o.textContent = opt.label;
        srpSelect.appendChild(o);
      });
      srpSelect.value = srp.sortId;
      srpSelect.addEventListener("change", () => {
        pushFlagsUndo();
        srp.sortId = srpSelect.value;
        aktuelleFeatureFlags.srpSort = srp;
        markDirty();
        updateTabBadges();
      });
      srpSelectLab.setAttribute("for", "mc-srp-sort-select");
      srpSelect.id = "mc-srp-sort-select";
      srpSelectWrap.appendChild(srpSelectLab);
      srpSelectWrap.appendChild(srpSelect);
      function syncSrpSortUi() {
        const on = !!srp.enabled;
        srpSelectWrap.classList.toggle("mc-srp-select-wrap--disabled", !on);
        srpSelect.disabled = !on;
      }
      syncSrpSortUi();
      srpBody.appendChild(srpEnableRow);
      srpBody.appendChild(srpSelectWrap);
      srpCard.appendChild(srpHead);
      srpCard.appendChild(srpDesc);
      srpCard.appendChild(srpBody);
      const srpSec = document.createElement("div");
      srpSec.className = "mc-config-section";
      const srpSecTitle = document.createElement("div");
      srpSecTitle.className = "mc-config-section-title";
      srpSecTitle.textContent = "Suchergebnisse";
      srpSec.appendChild(srpSecTitle);
      srpSec.appendChild(srpCard);
      mountConfigSection("srp", srpSec);
      const pr = mergePriceRating(aktuelleFeatureFlags.priceRating);
      async function confirmPrImpact(message) {
        return confirmAsync(
          "⚠ Starke Auswirkung auf die Preisbewertung\n\n" + message + "\n\nTrotzdem übernehmen?"
        );
      }
      async function confirmMasterPrToggle(enabling) {
        if (enabling) {
          return confirmAsync(
            "Preisbewertung aktivieren (Beta)\n\nDie ausstattungsbereinigte Preisbewertung ist experimentell. Bewertungen und Schwellen können sich mit Skript-Updates ändern. Geplant ist, die Funktion später dauerhaft ohne Beta-Kennzeichnung anzubieten.\n\nJetzt aktivieren?"
          );
        }
        return confirmAsync(
          "Preisbewertung deaktivieren\n\nEs werden keine Preis-Badges mehr auf Fahrzeugdetail- und Suchergebnisseiten angezeigt. Deine Einstellungen bleiben gespeichert.\n\nJetzt deaktivieren?"
        );
      }
      const prCard = document.createElement("div");
      prCard.className = "mc-card mc-list-order-card";
      const prTop = document.createElement("div");
      prTop.className = "mc-pr-top";
      const prHeadLeft = document.createElement("div");
      prHeadLeft.className = "mc-pr-head-left";
      const prHead = document.createElement("div");
      prHead.className = "mc-feature-title";
      prHead.textContent = "Preisbewertung (ausstattungsbereinigt)";
      const prBetaBadge = document.createElement("span");
      prBetaBadge.className = "mc-pr-beta-badge";
      prBetaBadge.textContent = "Beta";
      prBetaBadge.title = "Experimentelle Funktion — kann sich noch ändern";
      prHeadLeft.appendChild(prHead);
      prHeadLeft.appendChild(prBetaBadge);
      const prMasterControl = document.createElement("div");
      prMasterControl.className = "mc-pr-master-control";
      const prMasterLabel = document.createElement("div");
      prMasterLabel.className = "mc-feature-title";
      prMasterLabel.textContent = "Preisbewertung aktiv";
      const prMasterAside = document.createElement("div");
      prMasterAside.className = "mc-feature-aside";
      const prMasterStatus = document.createElement("span");
      prMasterStatus.className = "mc-feature-status" + (pr.enabled !== false ? " mc-feature-status--on" : "");
      prMasterStatus.textContent = pr.enabled !== false ? "Aktiv" : "Aus";
      const prMasterToggle = mkToggle(pr.enabled !== false, async (v) => {
        const wasOn = pr.enabled !== false;
        if (v !== wasOn) {
          const ok = await confirmMasterPrToggle(v);
          if (!ok) {
            prMasterToggle.querySelector("input").checked = wasOn;
            return;
          }
        }
        pr.enabled = v;
        syncPrFlags();
        prMasterStatus.textContent = v ? "Aktiv" : "Aus";
        prMasterStatus.classList.toggle("mc-feature-status--on", v);
        updatePrBodyState();
        updateTabBadges();
      });
      prMasterAside.appendChild(prMasterStatus);
      prMasterAside.appendChild(prMasterToggle);
      prMasterControl.appendChild(prMasterLabel);
      prMasterControl.appendChild(prMasterAside);
      const prBetaNotice = document.createElement("div");
      prBetaNotice.className = "mc-pr-beta-notice";
      prBetaNotice.textContent = "Experimentelle Funktion: Verhalten und Schwellen können sich noch ändern.";
      const prHeadBlock = document.createElement("div");
      prHeadBlock.className = "mc-pr-head-block";
      prHeadBlock.appendChild(prHeadLeft);
      prHeadBlock.appendChild(prBetaNotice);
      prTop.appendChild(prHeadBlock);
      prTop.appendChild(prMasterControl);
      const prDesc = document.createElement("div");
      prDesc.className = "mc-feature-desc";
      prDesc.textContent = "Vergleicht den Preis mit ähnlichen Inseraten und rechnet Ausstattungs-Unterschiede heraus. Vergleichsfahrzeuge kommen von der Suchergebnisseite (ⓘ → Vergleichssuche); geöffnete Inserate liefern zusätzlich Ausstattungs-Details. Die Gewichte je Ausstattung pflegst du im Reiter Ausstattung.";
      prCard.appendChild(prTop);
      prCard.appendChild(prDesc);
      const prBody = document.createElement("div");
      prBody.className = "mc-srp-body";
      function syncPrFlags() {
        pushFlagsUndo();
        aktuelleFeatureFlags.priceRating = mergePriceRating(pr);
        markDirty();
      }
      function updatePrBodyState() {
        const on = pr.enabled !== false;
        prBody.classList.toggle("mc-pr-body--disabled", !on);
      }
      function mkPrToggleRow(label, getVal, setVal, impactMsg, afterChange) {
        const row = document.createElement("div");
        row.className = "mc-card__main-row mc-card__main-row--feature";
        const txt = document.createElement("div");
        txt.className = "mc-feature-text";
        const t = document.createElement("div");
        t.className = "mc-feature-title";
        t.textContent = label;
        txt.appendChild(t);
        const aside = document.createElement("div");
        aside.className = "mc-feature-aside";
        const st = document.createElement("span");
        st.className = "mc-feature-status" + (getVal() ? " mc-feature-status--on" : "");
        st.textContent = getVal() ? "Aktiv" : "Aus";
        const tog = mkToggle(getVal(), async (v) => {
          if (v !== getVal()) {
            let ok = true;
            if (impactMsg) ok = await confirmPrImpact(impactMsg);
            if (!ok) {
              tog.querySelector("input").checked = getVal();
              return;
            }
          }
          setVal(v);
          syncPrFlags();
          st.textContent = v ? "Aktiv" : "Aus";
          st.classList.toggle("mc-feature-status--on", v);
          updateTabBadges();
          if (afterChange) afterChange();
        });
        aside.appendChild(st);
        aside.appendChild(tog);
        row.appendChild(txt);
        row.appendChild(aside);
        return row;
      }
      function mkPrNumberField(label, key, min, max, opts) {
        const field = document.createElement("div");
        field.className = "mc-pr-field" + (opts && opts.impact ? " mc-pr-field--impact" : "");
        const lb = document.createElement("div");
        lb.className = "mc-label-sm";
        lb.textContent = label;
        const inp = document.createElement("input");
        inp.type = "number";
        inp.className = "mc-input mc-pr-weight-inp";
        inp.min = String(min);
        inp.max = String(max);
        if (opts && opts.step) inp.step = String(opts.step);
        const display = opts && opts.display ? opts.display : (v) => v;
        const parse = opts && opts.parse ? opts.parse : (v) => clampInt(v, min, max, pr[key]);
        inp.value = String(display(pr[key]));
        inp.addEventListener("change", async () => {
          const prev = pr[key];
          const next = parse(inp.value);
          inp.value = String(display(next));
          if (next === prev) return;
          if (opts && opts.impact) {
            const ok = await confirmPrImpact(
              opts.warn || label + ": " + display(prev) + " → " + display(next)
            );
            if (!ok) {
              inp.value = String(display(prev));
              return;
            }
          }
          pr[key] = next;
          syncPrFlags();
        });
        field.appendChild(lb);
        field.appendChild(inp);
        return field;
      }
      updatePrBodyState();
      function mkPrGroup(title2, hint, parent) {
        const g = document.createElement("div");
        g.className = "mc-pr-group";
        const t = document.createElement("div");
        t.className = "mc-lo-section-title";
        t.textContent = title2;
        g.appendChild(t);
        if (hint) {
          const h = document.createElement("div");
          h.className = "mc-pr-group-hint";
          h.textContent = hint;
          g.appendChild(h);
        }
        prBody.appendChild(g);
        return g;
      }
      function mkPrGridIn(group) {
        const grid = document.createElement("div");
        grid.className = "mc-pr-grid";
        group.appendChild(grid);
        return grid;
      }
      const grpGeneral = mkPrGroup("Anzeige");
      grpGeneral.appendChild(mkPrToggleRow("Auf Fahrzeugdetailseite", () => !!pr.enabledVip, (v) => {
        pr.enabledVip = v;
      }));
      grpGeneral.appendChild(mkPrToggleRow("Badge in Suchergebnissen", () => !!pr.enabledSrp, (v) => {
        pr.enabledSrp = v;
      }));
      const grpCohort = mkPrGroup(
        "Vergleichsgruppe",
        "Welche Inserate als vergleichbar gelten. Reichen sie nicht, dient der mobile.de-Marktpreis als Basis."
      );
      grpCohort.appendChild(mkPrToggleRow(
        "mobile.de als Fallback",
        () => !!pr.mobileFallback,
        (v) => {
          pr.mobileFallback = v;
        },
        "Ohne Fallback zeigt die Bewertung bei zu wenig Vergleichsfahrzeugen ggf. gar nichts an."
      ));
      grpCohort.appendChild(mkPrToggleRow(
        "Baureihe in Vergleichssuche",
        () => pr.useModelRange !== false,
        (v) => {
          pr.useModelRange = v;
        },
        "Wenn aus: ignoriert Baureihe/Modelgruppe im Vergleich (hilfreich, wenn Baureihe oft fehlt)."
      ));
      const cohortGrid = mkPrGridIn(grpCohort);
      cohortGrid.appendChild(mkPrNumberField("Min. Vergleichsfahrzeuge", "minComparables", 5, 50, {
        impact: true,
        warn: "Weniger Vergleiche = ungenauere, aber schnellere Bewertung. Mehr = stabiler, aber strenger Filter."
      }));
      cohortGrid.appendChild(mkPrNumberField("km-Toleranz Suche (± km)", "kmToleranceAbs", 0, 2e5, {
        impact: true,
        step: 500,
        warn: "Abweichung in Kilometer (±) für die Vergleichssuche."
      }));
      cohortGrid.appendChild(mkPrNumberField("EZ-Toleranz (± Jahre)", "yearTolerance", 0, 3, {
        impact: true,
        warn: "Größere EZ-Spanne in der Vergleichssuche."
      }));
      cohortGrid.appendChild(mkPrNumberField("Leistung-Toleranz (± kW)", "powerToleranceKw", 0, 80, {
        impact: true,
        step: 1,
        warn: "Abweichung in kW (±) für die Vergleichssuche."
      }));
      const grpEquip = mkPrGroup(
        "Ausstattung",
        "Aufschlag je Ausstattungspunkt gegenüber dem Median der Vergleichsfahrzeuge — als Anteil am Basispreis oder fester Euro-Betrag, gedeckelt in % des Basispreises."
      );
      grpEquip.appendChild(mkPrToggleRow(
        "Nur Favoriten-Gewichte",
        () => !!pr.onlyFavoriteWeights,
        (v) => {
          pr.onlyFavoriteWeights = v;
        },
        "Nur Ausstattungen mit Stern zählen für die Preis-Korrektur — alle anderen Gewichte werden ignoriert.",
() => {
          renderAusstattung();
          renderConfig();
        }
      ));
      grpEquip.appendChild(mkPrToggleRow(
        "Aufschlag in % vom Basispreis",
        () => pr.aufschlagModus !== "euro",
        (v) => {
          pr.aufschlagModus = v ? "prozent" : "euro";
        },
        "Aufschlag je Ausstattungspunkt umstellen: an = Anteil am Basispreis (skaliert mit dem Fahrzeugwert), aus = fester Euro-Betrag. Bewertungen ändern sich dadurch.",
        () => renderConfig()
      ));
      const equipGrid = mkPrGridIn(grpEquip);
      if (pr.aufschlagModus === "euro") {
        equipGrid.appendChild(mkPrNumberField("€ pro Ausstattungspunkt", "punktZuEuro", 100, 5e3, {
          impact: true,
          warn: "Direkter Multiplikator: 1 Punkt mehr Ausstattung ≈ so viele Euro höherer Erwartungspreis."
        }));
      } else {
        equipGrid.appendChild(mkPrNumberField("% vom Basispreis pro Punkt", "punktZuProzent", 0.5, 10, {
          impact: true,
          step: 0.5,
          display: (v) => Math.round(v * 1e3) / 10,
          parse: (v) => {
            const n = parseFloat(String(v).replace(",", "."));
            if (!Number.isFinite(n)) return pr.punktZuProzent;
            return Math.round(Math.max(0.5, Math.min(10, n)) * 10) / 1e3;
          },
          warn: "1 Punkt mehr Ausstattung ≈ so viel Prozent des Basispreises höherer Erwartungspreis (bei 20.000 € und 3 % also 600 €)."
        }));
      }
      equipGrid.appendChild(mkPrNumberField("Max. Ausstattungs-Korrektur (%)", "maxAdjustPct", 5, 25, {
        impact: true,
        step: 1,
        display: (v) => Math.round(v * 100),
        parse: (v) => clampInt(v, 5, 25, Math.round(pr.maxAdjustPct * 100)) / 100,
        warn: "Deckelt, wie stark die Ausstattung den erwarteten Preis nach oben/unten schieben darf."
      }));
      const prAdvanced = document.createElement("details");
      prAdvanced.className = "mc-pr-advanced";
      const prAdvSummary = document.createElement("summary");
      prAdvSummary.textContent = "Erweitert: Cache-Key";
      prAdvanced.appendChild(prAdvSummary);
      const prAdvHint = document.createElement("div");
      prAdvHint.className = "mc-pr-group-hint";
      prAdvHint.textContent = "Wie zwischengespeicherte Vergleichsgruppen wiedergefunden werden. Nur bei Bedarf ändern.";
      prAdvanced.appendChild(prAdvHint);
      prAdvanced.appendChild(mkPrToggleRow(
        "Cache-Key: km berücksichtigen",
        () => pr.keyUseMileage !== false,
        (v) => {
          pr.keyUseMileage = v;
        },
        "Wenn aus: Kilometerstand wird beim Cache-Matching ignoriert."
      ));
      prAdvanced.appendChild(mkPrToggleRow(
        "Cache-Key: EZ berücksichtigen",
        () => pr.keyUseYear !== false,
        (v) => {
          pr.keyUseYear = v;
        },
        "Wenn aus: Erstzulassungsjahr wird beim Cache-Matching ignoriert."
      ));
      prAdvanced.appendChild(mkPrToggleRow(
        "Cache-Key: Leistung berücksichtigen",
        () => pr.keyUsePower !== false,
        (v) => {
          pr.keyUsePower = v;
        },
        "Wenn aus: Leistung (kW/PS) wird beim Cache-Matching ignoriert."
      ));
      const advGrid = mkPrGridIn(prAdvanced);
      advGrid.appendChild(mkPrNumberField("Cache-Key km-Schritt", "keyKmBucket", 500, 5e4, {
        impact: true,
        step: 500,
        warn: "Rundet km im Cache-Key auf diesen Schritt (größer = tolerantere Cache-Treffer)."
      }));
      advGrid.appendChild(mkPrNumberField("Cache-Key EZ-Schritt (Jahre)", "keyYearBucket", 1, 5, {
        impact: true,
        step: 1,
        warn: "Rundet Erstzulassung im Cache-Key auf diesen Schritt."
      }));
      advGrid.appendChild(mkPrNumberField("Cache-Key kW-Schritt", "keyPowerBucket", 1, 50, {
        impact: true,
        step: 1,
        warn: "Rundet Leistung im Cache-Key auf diesen Schritt (größer = toleranter)."
      }));
      const thTitle = document.createElement("div");
      thTitle.className = "mc-lo-section-title";
      thTitle.style.marginTop = "12px";
      thTitle.textContent = "Preis-Stufen (Abweichung vom erwarteten Preis)";
      prBody.appendChild(thTitle);
      const thHint = document.createElement("div");
      thHint.className = "mc-feature-desc";
      thHint.textContent = "Grenzen in % unter/über dem ausstattungsbereinigten Erwartungspreis. „Hoher Preis“ gilt für alles darüber.";
      prBody.appendChild(thHint);
      const thWrap = document.createElement("div");
      thWrap.className = "mc-pr-thresholds";
      pr.thresholds.slice(0, 4).forEach((th, i) => {
        const row = document.createElement("div");
        row.className = "mc-pr-threshold-row";
        const lab = document.createElement("span");
        lab.textContent = PRICE_RATING_LEVELS[i].label + " bis";
        const inp = document.createElement("input");
        inp.type = "number";
        inp.className = "mc-input";
        inp.step = "1";
        inp.value = String(Math.round(th.maxPct * 100));
        inp.addEventListener("change", async () => {
          const prev = th.maxPct;
          let next = parseInt(inp.value, 10) / 100;
          if (Number.isNaN(next)) {
            inp.value = String(Math.round(prev * 100));
            return;
          }
          if (i === 0 && next > -0.02) next = -0.02;
          const lower = i > 0 ? pr.thresholds[i - 1].maxPct : -Infinity;
          const upper = i < 3 ? pr.thresholds[i + 1].maxPct : Infinity;
          if (!(next > lower && next < upper)) {
            showToast("Grenze muss zwischen der vorherigen und der nächsten Stufe liegen.", "warn");
            inp.value = String(Math.round(prev * 100));
            return;
          }
          if (next === prev) return;
          const ok = await confirmPrImpact(
            "Schwelle „" + PRICE_RATING_LEVELS[i].label + "“: " + Math.round(prev * 100) + "% → " + Math.round(next * 100) + "%. Verschiebt die gesamte 5-Stufen-Einteilung."
          );
          if (!ok) {
            inp.value = String(Math.round(prev * 100));
            return;
          }
          pr.thresholds[i].maxPct = next;
          syncPrFlags();
        });
        row.appendChild(lab);
        row.appendChild(inp);
        thWrap.appendChild(row);
      });
      const thHigh = document.createElement("div");
      thHigh.className = "mc-pr-threshold-row";
      thHigh.style.opacity = "0.7";
      thHigh.textContent = PRICE_RATING_LEVELS[4].label + ": alles darüber";
      thWrap.appendChild(thHigh);
      prBody.appendChild(thWrap);
      const grpWeights = mkPrGroup(
        "Ausstattungs-Gewichte",
        "Gepflegt wird das Gewicht direkt am Eintrag im Reiter Ausstattung (Feld „Preisgewicht“). Hier die Einträge, die aktuell zählen — Klick springt zum Eintrag."
      );
      const weighted = aktuelleAusstattungsKonfig.map((item, idx) => ({ item, idx, w: wirksamesPreisGewicht(item) })).filter((x) => x.item && x.item.aktiv !== false && x.w > 0).sort((a, b) => b.w - a.w || (a.item.anzeige || "").localeCompare(b.item.anzeige || "", "de"));
      const wtSummary = document.createElement("div");
      wtSummary.className = "mc-pr-weight-summary";
      if (!weighted.length) {
        const empty = document.createElement("div");
        empty.className = "mc-pr-group-hint";
        empty.textContent = pr.onlyFavoriteWeights ? "Keine Favoriten mit Gewicht — „Nur Favoriten-Gewichte“ ist an." : "Keine Ausstattung mit Gewicht — die Bewertung ignoriert Ausstattungsunterschiede.";
        wtSummary.appendChild(empty);
      }
      weighted.forEach(({ item, idx, w }) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "mc-pr-weight-chip";
        chip.title = "Im Reiter Ausstattung bearbeiten";
        const name = document.createElement("span");
        name.textContent = item.anzeige || "(ohne Anzeige)";
        const wt = document.createElement("span");
        wt.className = "mc-pr-weight-chip__w";
        wt.textContent = fmtGewicht(w);
        chip.appendChild(name);
        chip.appendChild(wt);
        chip.addEventListener("click", () => jumpToAusEntry(idx));
        wtSummary.appendChild(chip);
      });
      grpWeights.appendChild(wtSummary);
      const wtBulk = document.createElement("div");
      wtBulk.className = "mc-pr-actions";
      wtBulk.appendChild(mkBtn("prem", "Premium-Defaults setzen", async () => {
        const ok = await confirmPrImpact(
          "Setzt für alle bekannten Premium-Ausstattungen (HUD, 360°, B&O, …) die Standard-Gewichte. Eigene Gewichte > 0 bleiben erhalten; bewusst ausgeschaltete (0) werden wieder auf Standard gesetzt."
        );
        if (!ok) return;
        pushUndo({ kind: "ausstattung", data: snapshotAus() });
        aktuelleAusstattungsKonfig = applyPreisGewichtDefaults(aktuelleAusstattungsKonfig);
        markDirty();
        renderAusstattung();
        renderConfig();
        showToast("Premium-Gewichte übernommen", "success");
      }));
      wtBulk.appendChild(mkBtn("clearw", "Alle Gewichte auf 0", async () => {
        const ok = await confirmPrImpact(
          "Alle Ausstattungs-Gewichte werden auf 0 (= aus) gesetzt — die Preisbewertung ignoriert dann Ausstattungs-Unterschiede."
        );
        if (!ok) return;
        pushUndo({ kind: "ausstattung", data: snapshotAus() });
        aktuelleAusstattungsKonfig = clearAllPreisGewichte(aktuelleAusstattungsKonfig);
        markDirty();
        renderAusstattung();
        renderConfig();
        showToast("Alle Gewichte auf 0 gesetzt", "success");
      }));
      grpWeights.appendChild(wtBulk);
      prBody.appendChild(prAdvanced);
      prCard.appendChild(prBody);
      const prSec = document.createElement("div");
      prSec.className = "mc-config-section";
      const prSecTitle = document.createElement("div");
      prSecTitle.className = "mc-config-section-title";
      prSecTitle.textContent = "Preisbewertung";
      prSec.appendChild(prSecTitle);
      prSec.appendChild(prCard);
      mountConfigSection("price", prSec);
      function appendPriceDebugSection() {
        const dbgCfg = getDebugConfig(aktuelleFeatureFlags);
        if (!dbgCfg.enabled && !configDebugUiUnlocked) return;
        const areAllScopesEnabled = (cfg) => {
          const scopes = cfg && cfg.scopes || {};
          return DEBUG_SCOPE_DEFINITIONS.every((def) => scopes[def.key] === true);
        };
        const afterDebugPersist = (toastMsg) => {
          syncDebugFromStorage();
          renderConfig();
          if (toastMsg) showToast(toastMsg, "success");
        };
        const dbgSec = document.createElement("div");
        dbgSec.className = "mc-config-section";
        const dbgTitle = document.createElement("div");
        dbgTitle.className = "mc-config-section-title";
        dbgTitle.textContent = "Debug (Entwickler)";
        dbgSec.appendChild(dbgTitle);
        const dbgCard = document.createElement("div");
        dbgCard.className = "mc-card mc-list-order-card";
        const dbgDesc = document.createElement("div");
        dbgDesc.className = "mc-feature-desc";
        dbgDesc.textContent = "Schreibt modulare Debug-Infos in die Browser-Konsole. Schalter wirken sofort (ohne Speichern) und lassen offene Änderungen unberührt. 5× auf den Einleitungstext oben klicken blendet diesen Bereich aus und schaltet dabei alle Debug-Ausgaben ab. Beim nächsten Öffnen ist er nur sichtbar, wenn ein Modul oder die Log-Cards an sind.";
        dbgCard.appendChild(dbgDesc);
        const dbgRow = document.createElement("div");
        dbgRow.className = "mc-pr-actions";
        dbgRow.style.marginTop = "10px";
        const dbgOff = mkBtn("dbg-off", "Debug ausschalten", () => {
          const scopes = {};
          DEBUG_SCOPE_DEFINITIONS.forEach((def) => {
            scopes[def.key] = false;
          });
          persistDebugConfig({ enabled: false, showSrpLogCard: false, scopes });
          syncDebugLogCardsOnPage();
          afterDebugPersist("Debug-Modus deaktiviert");
        });
        const allOnNow = areAllScopesEnabled(dbgCfg);
        const dbgAllOn = mkBtn("dbg-all-on", allOnNow ? "Alle Module aus" : "Alle Module an", () => {
          const nextAllOn = !areAllScopesEnabled(getDebugConfig(aktuelleFeatureFlags));
          const scopes = {};
          DEBUG_SCOPE_DEFINITIONS.forEach((def) => {
            scopes[def.key] = nextAllOn;
          });
          persistDebugDerived({ scopes });
          afterDebugPersist(nextAllOn ? "Alle Debug-Module aktiviert" : "Alle Debug-Module deaktiviert");
        });
        const onVip = isVehicleDetailPage();
        const onSrp = isSearchResultsPage();
        const dbgLog = mkBtn("dbg-log", "Kohorte jetzt loggen", () => {
          runManualCohortLog();
        });
        dbgLog.disabled = !onVip;
        if (!onVip) dbgLog.title = "Nur auf einer Fahrzeugdetailseite verfügbar";
        const dbgSrpLog = mkBtn("dbg-srp-log", "SRP-Status jetzt loggen", () => {
          runManualSrpStatusLog();
        });
        dbgSrpLog.disabled = !onSrp;
        if (!onSrp) dbgSrpLog.title = "Nur auf einer Suchergebnisseite verfügbar";
        const srpLogCardsOn = isSrpLogCardEnabled(aktuelleFeatureFlags);
        const dbgSrpCard = mkBtn(
          "toggle",
          "Debug-Log-Cards: " + (srpLogCardsOn ? "an" : "aus"),
          () => {
            const nextOn = !isSrpLogCardEnabled(aktuelleFeatureFlags);
            persistDebugDerived({ showSrpLogCard: nextOn });
            syncDebugLogCardsOnPage();
            if (nextOn) {
              appendSrpDebugLog("info", "Debug-Log-Cards aktiviert", {
                page: isSearchResultsPage() ? "srp" : isVehicleDetailPage() ? "detail" : "other"
              });
            }
            afterDebugPersist("Debug-Log-Cards " + (nextOn ? "aktiviert" : "deaktiviert"));
          }
        );
        dbgAllOn.classList.toggle("mc-btn--toggle-active", allOnNow);
        dbgAllOn.setAttribute("aria-pressed", allOnNow ? "true" : "false");
        dbgSrpCard.classList.toggle("mc-btn--toggle-active", srpLogCardsOn);
        dbgSrpCard.setAttribute("aria-pressed", srpLogCardsOn ? "true" : "false");
        dbgRow.appendChild(dbgOff);
        dbgRow.appendChild(dbgAllOn);
        dbgRow.appendChild(dbgLog);
        dbgRow.appendChild(dbgSrpLog);
        dbgRow.appendChild(dbgSrpCard);
        dbgCard.appendChild(dbgRow);
        const scopeList = document.createElement("div");
        scopeList.className = "mc-pr-actions";
        scopeList.style.marginTop = "10px";
        DEBUG_SCOPE_DEFINITIONS.forEach((def) => {
          const scopeOn = getDebugConfig(aktuelleFeatureFlags).scopes[def.key] === true;
          const btn = mkBtn(
            "dbg-scope-" + def.key,
            def.label + ": " + (scopeOn ? "an" : "aus"),
            () => {
              const nowCfg = getDebugConfig(aktuelleFeatureFlags);
              const next = !nowCfg.scopes[def.key];
              persistDebugDerived({ scopes: { [def.key]: next } });
              afterDebugPersist(def.label + (next ? " Debug aktiv" : " Debug aus"));
            }
          );
          btn.classList.toggle("mc-btn--toggle-active", scopeOn);
          btn.setAttribute("aria-pressed", scopeOn ? "true" : "false");
          scopeList.appendChild(btn);
        });
        dbgCard.appendChild(scopeList);
        dbgSec.appendChild(dbgCard);
        mountConfigSection("debug", dbgSec);
      }
      appendPriceDebugSection();
    }
    let allIssues = [];
    function collectValidation() {
      const issues = [];
      aktuelleAusstattungsKonfig.forEach((item, idx) => {
        cardIssuesAus(idx, item).forEach((msg) => issues.push("[Ausstattung #" + (idx + 1) + "] " + msg));
      });
      aktuelleTechKonfigurationen.forEach((item, idx) => {
        cardIssuesTech(item).forEach((msg) => issues.push("[Tech #" + (idx + 1) + "] " + msg));
      });
      aktuelleMergeGruppen.forEach((g, idx) => {
        cardIssuesMerge(g).forEach((msg) => issues.push("[Merge #" + (idx + 1) + "] " + msg));
      });
      return issues;
    }
    function refreshValidationUI() {
      allIssues = collectValidation();
      if (allIssues.length === 0) {
        statusBtn.className = "mc-status-btn mc-status-ok";
        statusBtn.textContent = "✔ Alles ok";
      } else {
        statusBtn.className = "mc-status-btn mc-status-warn";
        statusBtn.textContent = "⚠ " + allIssues.length + " Hinweis" + (allIssues.length !== 1 ? "e" : "");
      }
    }
    let issuePopoverOpen = false;
    statusBtn.addEventListener("click", () => {
      issuePopoverOpen = !issuePopoverOpen;
      if (!issuePopoverOpen || allIssues.length === 0) {
        issuePop.classList.remove("mc-issue-pop--open");
        issuePop.innerHTML = "";
        return;
      }
      issuePop.innerHTML = "<strong>Validierung</strong><ul>" + allIssues.slice(0, 40).map((t) => "<li>" + t.replace(/</g, "&lt;") + "</li>").join("") + (allIssues.length > 40 ? "<li>…</li>" : "") + "</ul>";
      issuePop.classList.add("mc-issue-pop--open");
    });
    popup.addEventListener("click", (e) => {
      if (!issuePop.contains(e.target) && e.target !== statusBtn) {
        issuePop.classList.remove("mc-issue-pop--open");
      }
    });
    function updateTabBadges() {
      const { a, t } = countAusaktiv();
      if (tabButtons[0]) {
        tabButtons[0].labelSpan.textContent = "Ausstattung";
        tabButtons[0].badge.textContent = "[" + a + " / " + t + "]";
      }
      const ta = aktuelleTechKonfigurationen.filter((i) => i.aktiv).length;
      const tt = aktuelleTechKonfigurationen.length;
      if (tabButtons[1]) {
        tabButtons[1].labelSpan.textContent = "Tech-Daten";
        tabButtons[1].badge.textContent = "[" + ta + " / " + tt + "]";
      }
      const ma = aktuelleMergeGruppen.filter((g) => g.aktiv !== false).length;
      const tm = aktuelleMergeGruppen.length;
      if (tabButtons[2]) {
        tabButtons[2].labelSpan.textContent = "Merge-Gruppen";
        tabButtons[2].badge.textContent = "[" + ma + " / " + tm + "]";
      }
      if (tabButtons[3]) {
        tabButtons[3].labelSpan.textContent = "Import / Export";
        tabButtons[3].badge.textContent = "";
      }
      if (tabButtons[4]) {
        tabButtons[4].labelSpan.textContent = "Config";
        tabButtons[4].badge.textContent = "";
      }
    }
    saveBtn.addEventListener("click", async () => {
      if (!dirty) return;
      const changes = collectPendingChanges();
      if (changes.length === 0) {
        dirty = false;
        syncSaveBtn();
        return;
      }
      const okChangelog = await confirmSaveWithChangelog(changes);
      if (!okChangelog) return;
      const issuesTxt = collectValidation();
      if (issuesTxt.length > 0) {
        const preview = issuesTxt.slice(0, 10).join("\n") + (issuesTxt.length > 10 ? "\n…und " + (issuesTxt.length - 10) + " weitere" : "");
        const okSave = await confirmAsync("Es gibt Hinweise:\n\n" + preview + "\n\nTrotzdem speichern?");
        if (!okSave) {
          refreshValidationUI();
          return;
        }
      }
      aktuelleFeatureFlags.listOrder = mergeListOrder(aktuelleFeatureFlags.listOrder);
      aktuelleFeatureFlags.srpSort = mergeSrpSort(aktuelleFeatureFlags.srpSort);
      aktuelleFeatureFlags.priceRating = mergePriceRating(aktuelleFeatureFlags.priceRating);
      aktuelleFeatureFlags.debug = mergeDebugConfig(aktuelleFeatureFlags.debug, aktuelleFeatureFlags);
      aktuelleFeatureFlags.priceRatingDebug = aktuelleFeatureFlags.debug.enabled && aktuelleFeatureFlags.debug.scopes.price === true;
      aktuelleFeatureFlags.priceRatingPerfDebug = aktuelleFeatureFlags.debug.enabled && aktuelleFeatureFlags.debug.scopes.perf === true;
      applySaveOrdering(
        aktuelleAusstattungsKonfig,
        aktuelleTechKonfigurationen,
        aktuelleFeatureFlags.listOrder
      );
      aktuelleMergeGruppen.sort((x, y) => (x.basis || "").localeCompare(y.basis || ""));
      speichereConfig(STORAGE_KEYS.config, aktuelleAusstattungsKonfig);
      speichereConfig(STORAGE_KEYS.techConfig, aktuelleTechKonfigurationen);
      speichereConfig(STORAGE_KEYS.mergeGroups, aktuelleMergeGruppen);
      speichereConfig(STORAGE_KEYS.featureFlags, aktuelleFeatureFlags);
      speichereConfig(STORAGE_KEYS.version, SCHEMA_VERSION);
      const srpSortBefore = JSON.stringify(mergeSrpSort(runtimeState.featureFlags.srpSort));
      runtimeState.suchKonfigurationen = JSON.parse(JSON.stringify(aktuelleAusstattungsKonfig));
      runtimeState.techDataKonfigurationen = JSON.parse(JSON.stringify(aktuelleTechKonfigurationen));
      runtimeState.mergeGruppenConfig = JSON.parse(JSON.stringify(aktuelleMergeGruppen));
      runtimeState.featureFlags = JSON.parse(JSON.stringify(aktuelleFeatureFlags));
      runtimeState.featureFlags.priceRating = mergePriceRating(runtimeState.featureFlags.priceRating);
      refreshMapsLinkBehavior();
      refreshSaveBaseline();
      dirty = false;
      undoStack.length = 0;
      syncUndoBtn();
      syncSaveBtn();
      saveBtn.disabled = true;
      saveBtn.textContent = "✔ Gespeichert";
      showToast("Konfiguration gespeichert — Popup bleibt offen.", "success");
      if (isSearchResultsPage() && JSON.stringify(mergeSrpSort(runtimeState.featureFlags.srpSort)) !== srpSortBefore) {
        resetSrpSortOverrideAndApply();
      }
      clearResults();
      clearPriceRatingUi();
      invalidateAndRefreshVehicleResults();
      preisBewertungAktualisieren({ force: true });
      scheduleSrpPageRefresh({ force: true, fullScan: true });
      renderAusstattung();
      renderTechData();
      renderMergeConfig();
      renderConfig();
      updateTabBadges();
      refreshValidationUI();
      setTimeout(() => syncSaveBtn(), 1600);
    });
    refreshExportArea();
    refreshPriceStoreExportArea();
    try {
      renderAusstattung();
      renderTechData();
      renderMergeConfig();
      renderConfig();
      updateTabBadges();
      refreshValidationUI();
      syncUndoBtn();
      syncFooterReset(activeTabIndex);
    } catch (popupRenderErr) {
      console.error("[mobilede] Konfig-Popup: Fehler beim Rendern", popupRenderErr);
      showToast("Popup teilweise fehlerhaft — siehe Browser-Konsole (F12)", "error");
    }
    if (runtimeState.pendingAusstattungPrefill && runtimeState.pendingAusstattungPrefill.label) {
      const label = runtimeState.pendingAusstattungPrefill.label.trim();
      const cleaned = cleanText(label);
      const begriffe = [];
      if (cleaned) begriffe.push(cleaned);
      const rawNorm = label.toLowerCase().trim();
      if (rawNorm && rawNorm !== cleaned && !begriffe.includes(rawNorm)) {
        begriffe.push(rawNorm);
      }
      if (begriffe.length === 0) begriffe.push(rawNorm || label);
      aktuelleAusstattungsKonfig.unshift({
        begriffe,
        anzeige: label,
        farbe: "#66ff66",
        aktiv: true,
        favorit: false
      });
      expandedAusstattungIndex = useConfigSplitView() ? null : 0;
      selectedAusIndex = 0;
      runtimeState.pendingAusstattungPrefill = null;
      markDirty();
      setActiveTab(0);
      renderAusstattung();
      updateTabBadges();
      refreshValidationUI();
    }
    requestAnimationFrame(() => {
      overlay.style.opacity = "1";
      if (tabButtons[0]) tabButtons[0].btn.focus();
    });
  }
  function erstelleKonfigButton() {
    if (document.querySelector("#mobilede-config-btn")) return;
    const orphanWrap = document.querySelector("#mobilede-config-btn-wrap");
    if (orphanWrap && !orphanWrap.querySelector("#mobilede-config-btn")) orphanWrap.remove();
    const targetDiv = queryVisible('[data-testid="main-actions"]') || queryVisible('article[data-testid="main-cta-box"]') || document.querySelector(".Va7Gr") || queryVisible("article[data-testid='vip-key-features-box']") || document.querySelector("article[data-testid='vip-key-features-box']");
    if (!targetDiv) return;
    const wrap = document.createElement("div");
    wrap.id = "mobilede-config-btn-wrap";
    Object.assign(wrap.style, {
      position: "relative",
      zIndex: String(PAGE_UI_Z_INDEX),
      display: "block",
      width: "100%",
      flex: "1 1 100%",
      flexBasis: "100%",
      gridColumn: "1 / -1",
      marginTop: "8px",
      boxSizing: "border-box"
    });
    const button = document.createElement("button");
    button.id = "mobilede-config-btn";
    button.type = "button";
    button.setAttribute("aria-label", "Ausstattungssuche konfigurieren");
    button.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" style="vertical-align:-3px;margin-right:6px"><path fill="currentColor" d="M19.43 12.98c.04-.32.07-.64.07-.98s-.03-.66-.07-.98l2.11-1.65c.19-.15.24-.42.12-.64l-2-3.46c-.12-.22-.39-.3-.61-.22l-2.49 1c-.52-.4-1.08-.73-1.69-.98l-.38-2.65C14.46 2.18 14.25 2 14 2h-4c-.25 0-.46.18-.49.42l-.38 2.65c-.61.25-1.17.59-1.69.98l-2.49-1c-.23-.09-.49 0-.61.22l-2 3.46c-.13.22-.07.49.12.64l2.11 1.65c-.04.32-.07.65-.07.98s.03.66.07.98l-2.11 1.65c-.19.15-.24.42-.12.64l2 3.46c.12.22.39.3.61.22l2.49-1c.52.4 1.08.73 1.69.98l.38 2.65c.03.24.24.42.49.42h4c.25 0 .46-.18.49-.42l.38-2.65c.61-.25 1.17-.59 1.69-.98l2.49 1c.23.09.49 0 .61-.22l2-3.46c.12-.22.07-.49-.12-.64l-2.11-1.65zM12 15.5c-1.93 0-3.5-1.57-3.5-3.5s1.57-3.5 3.5-3.5 3.5 1.57 3.5 3.5-1.57 3.5-3.5 3.5z"/></svg><span>Konfiguration</span>';
    Object.assign(button.style, {
      cursor: "pointer",
      padding: "11px 14px",
      border: "1px solid rgba(255,255,255,.12)",
      borderRadius: "8px",
      background: "linear-gradient(180deg,#3a3d46,#2e3138)",
      color: "#f0f1f3",
      fontFamily: "system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif",
      fontSize: "14px",
      fontWeight: "500",
      boxShadow: "0 2px 8px rgba(0,0,0,.25)",
      transition: "filter .15s, box-shadow .15s",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      width: "100%",
      boxSizing: "border-box"
    });
    button.addEventListener("mouseenter", () => {
      button.style.filter = "brightness(1.08)";
      button.style.boxShadow = "0 4px 14px rgba(0,0,0,.35)";
    });
    button.addEventListener("mouseleave", () => {
      button.style.filter = "";
      button.style.boxShadow = "0 2px 8px rgba(0,0,0,.25)";
    });
    button.addEventListener("click", oeffneKonfigPopup);
    wrap.appendChild(button);
    targetDiv.appendChild(wrap);
  }
  bootstrapConfig();
  initApp();
  setTimeout(erstelleKonfigButton, 3e3);
  registerConfigPopupOpener(oeffneKonfigPopup);
  registerConfigButtonCreator(erstelleKonfigButton);
  gmRegisterMenuCommand("Mobile.de Ausstattungssuche – Konfiguration", oeffneKonfigPopup);

})();