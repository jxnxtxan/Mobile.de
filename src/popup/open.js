'use strict';

import {
    SCHEMA_VERSION,
    STORAGE_KEYS,
    POPUP_OVERLAY_Z_INDEX,
    FEATURE_FLAG_DEFINITIONS,
    SRP_SORT_OPTIONS,
    PRICE_RATING_LEVELS,
    DEBUG_SCOPE_DEFINITIONS,
    DEFAULT_PREIS_GEWICHT_BY_ANZEIGE,
    } from '../config/constants.js';
import { cleanText } from '../core/text/normalize.js';
import { runtimeState } from '../config/runtime-state.js';
import { speichereConfig } from '../config/persistence.js';
import { suchKonfigurationenDefault } from '../config/defaults/ausstattung.js';
import { techDataKonfigurationenDefault } from '../config/defaults/tech.js';
import { mergeGruppenConfigDefault } from '../config/defaults/merge-groups.js';
import {
    applyPreisGewichtDefaults,
    clearAllPreisGewichte,
} from '../config/migration/index.js';
import {
    mergeListOrder,
    getConfigListUi,
    mergeConfigListUi,
    getDebugConfig,
    mergeDebugConfig,
    persistDebugConfig,
    persistDebugDerived,
    featureFlagsDefault,
    ladeFeatureFlags,
    findSrpSortOption,
    mergeSrpSort,
    mergePriceRating,
    clampInt,
    clampNum,
    getPriceRating,
    getSrpSort,
} from '../config/feature-flags/index.js';
import {
    applySaveOrdering,
    orderIndicesByArrayPosition,
} from '../config/ordering.js';
import { clearResults } from '../ui/results/render.js';
import { verfuegbareTechFelder } from '../ui/results/tech.js';
import {
    mergePreviewText,
    mergeModifierCandidates,
    analyzeMergeOrder,
    mergePreviewFromCandidates
} from '../core/search/merge-groups.js';
import { summarizeConfigImport } from './import-summary.js';
import { invalidateAndRefreshVehicleResults } from '../ui/results/refresh.js';
import {
    pricePerfMarkStart,
    pricePerfMarkEnd,
    readPriceDataStore,
    mergePriceDataStoreImport,
    notifyCohortCacheUpdated,
    clearPriceRatingUi,
    preisBewertungAktualisieren,
    getPreisGewichtForConfig,
} from '../features/price-rating/index.js';
import { scheduleSrpPageRefresh } from '../lifecycle/srp-refresh.js';
import {
    resetSrpSortOverrideAndApply,
    isSearchResultsPage,
    runManualCohortLog,
    runManualSrpStatusLog,
    isSrpLogCardEnabled,
    syncDebugLogCardsOnPage,
    appendSrpDebugLog,
} from '../features/srp-sort/index.js';
import { isVehicleDetailPage } from '../core/page-context.js';
import { refreshMapsLinkBehavior } from '../lifecycle/maps-link.js';
import { KONFIG_TAB_HELP_HTML } from './help/tabs.js';

export function oeffneKonfigPopup() {
    const popupPerfStart = pricePerfMarkStart();
    const existingOverlay = document.querySelector('#mobilede-config-overlay');
    if (existingOverlay) {
        if (existingOverlay.querySelector('.mc-popup')) return;
        existingOverlay.remove();
    }

    let aktuelleAusstattungsKonfig = JSON.parse(JSON.stringify(runtimeState.suchKonfigurationen));
    let aktuelleTechKonfigurationen = JSON.parse(JSON.stringify(runtimeState.techDataKonfigurationen));
    let aktuelleMergeGruppen = JSON.parse(JSON.stringify(runtimeState.mergeGruppenConfig));
    let aktuelleFeatureFlags = mergeConfigListUi(
        runtimeState.featureFlags || {},
        { ...featureFlagsDefault(), ...(runtimeState.featureFlags || {}) }
    );
    aktuelleFeatureFlags.listOrder = mergeListOrder(aktuelleFeatureFlags.listOrder);
    aktuelleFeatureFlags.srpSort = mergeSrpSort(aktuelleFeatureFlags.srpSort);
    aktuelleFeatureFlags.priceRating = mergePriceRating(aktuelleFeatureFlags.priceRating);
    aktuelleFeatureFlags.debug = mergeDebugConfig(aktuelleFeatureFlags.debug, aktuelleFeatureFlags);
    aktuelleFeatureFlags.priceRatingDebug = aktuelleFeatureFlags.debug.enabled
        && aktuelleFeatureFlags.debug.scopes.price === true;
    aktuelleFeatureFlags.priceRatingPerfDebug = aktuelleFeatureFlags.debug.enabled
        && aktuelleFeatureFlags.debug.scopes.perf === true;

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

    /**
     * Debug-Schalter speichern sofort. Danach nur den Debug-Teil aus dem Speicher
     * übernehmen — in Arbeitsstand und Baseline —, statt alle Flags neu zu laden:
     * das hatte offene, ungespeicherte Änderungen still verworfen.
     */
    function syncDebugFromStorage() {
        const stored = ladeFeatureFlags();
        [aktuelleFeatureFlags, baselineFlags].forEach(target => {
            target.debug = JSON.parse(JSON.stringify(stored.debug));
            target.priceRatingDebug = stored.priceRatingDebug;
            target.priceRatingPerfDebug = stored.priceRatingPerfDebug;
        });
    }

    let dirty = false;
    let saveBtnRef = null;
    let activeTabIndex = 0;
    const undoStack = [];
    /** Max. eine Ausstattungs-Card mit geöffnetem Details-Panel — Array-Index in `aktuelleAusstattungsKonfig`. */
    let expandedAusstattungIndex = null;
    let selectedAusIndex = null;
    let selectedTechIndex = null;
    let selectedMergeIndex = null;
    const konfigHelpPanels = {};
    /** Hilfe-Panel je Tab (Ausstattung, Tech, Merge, Import/Export, Config) — vermeidet Zustandsverlust beim Tab-Wechsel. */
    const helpExpandedByTab = { aus: false, tech: false, merge: false, ie: false, config: false };
    const SCRIPT_UI_VERSION = __USERSCRIPT_VERSION__;
    let ausSort = { key: 'config', dir: 'asc' };
    let techSort = { key: 'config', dir: 'asc' };
    let mergeSort = { key: 'config', dir: 'asc' };

    const prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function syncSaveBtn() {
        if (!saveBtnRef) return;
        saveBtnRef.disabled = !dirty;
        saveBtnRef.classList.toggle('mc-btn--save-idle', !dirty);
        if (dirty) {
            saveBtnRef.textContent = 'Speichern';
        } else if (saveBtnRef.textContent !== '✔ Gespeichert') {
            saveBtnRef.textContent = 'Speichern';
        }
    }

    function recomputeDirty() {
        dirty = collectPendingChanges().length > 0;
        syncSaveBtn();
    }

    /** Setzt dirty anhand des echten Diff zur Popup-Baseline (nicht nur „jemals geändert“). */
    function markDirty() {
        recomputeDirty();
    }

    /** Reihenfolge und Groß-/Kleinschreibung zählen mit: beides wird gespeichert. */
    function arrayChangeSummary(before, after) {
        const list = arr => [...(arr || [])].map(s => String(s).trim()).filter(Boolean);
        const b = list(before);
        const a = list(after);
        if (JSON.stringify(b) === JSON.stringify(a)) return null;
        const bSet = new Set(b.map(cleanText));
        const aSet = new Set(a.map(cleanText));
        const added = [...aSet].filter(x => !bSet.has(x)).length;
        const removed = [...bSet].filter(x => !aSet.has(x)).length;
        if (added === 0 && removed === 0) {
            return [...b].sort().join('\0') === [...a].sort().join('\0') ? 'Reihenfolge' : 'geändert';
        }
        const parts = [];
        if (added > 0) parts.push('+' + added);
        if (removed > 0) parts.push('−' + removed);
        return parts.join(' / ');
    }

    /** Umbenennung nur in der Schreibweise, sowie weggefallene Doppeleinträge. */
    function renameAndCountLines(baseline, current, field) {
        const lines = [];
        const names = list => list.map(i => String(i[field] || '').trim());
        const before = names(baseline);
        const after = names(current);
        // Nur Namen, die es vorher so nicht gab: fast gleiche Doppeleinträge
        // sollen nicht schon beim Öffnen als Änderung gelten.
        const gone = before.filter(n => !after.includes(n));
        after.filter(n => n && !before.includes(n)).forEach(n => {
            const old = gone.find(o => cleanText(o) === cleanText(n));
            if (old) lines.push('✎ ' + old + ' → ' + n);
        });
        if (baseline.length !== current.length) {
            lines.push('Anzahl Einträge: ' + baseline.length + ' → ' + current.length);
        }
        return lines;
    }

    function orderChangedByKey(baseline, current, keyFn) {
        const bKeys = baseline.map(keyFn);
        const cKeys = current.map(keyFn);
        if (bKeys.length !== cKeys.length) return false;
        const bSorted = [...bKeys].sort().join('\0');
        const cSorted = [...cKeys].sort().join('\0');
        if (bSorted !== cSorted) return false;
        return bKeys.join('\0') !== cKeys.join('\0');
    }

    function diffAusstattungLists(baseline, current, sectionLabel) {
        const lines = [];
        const keyFn = item => cleanText(item.anzeige || '');
        const baseMap = new Map();
        baseline.forEach(item => {
            const k = keyFn(item);
            if (k) baseMap.set(k, item);
        });
        const curMap = new Map();
        current.forEach(item => {
            const k = keyFn(item);
            if (k) curMap.set(k, item);
        });

        curMap.forEach((item, k) => {
            if (!baseMap.has(k)) {
                lines.push('+ Neu (Ausstattung): ' + (item.anzeige || k).trim());
            }
        });
        baseMap.forEach((item, k) => {
            if (!curMap.has(k)) {
                lines.push('− Entfernt (Ausstattung): ' + (item.anzeige || k).trim());
            }
        });
        curMap.forEach((after, k) => {
            const before = baseMap.get(k);
            if (!before) return;
            const name = (after.anzeige || before.anzeige || k).trim();
            if (!!before.aktiv !== !!after.aktiv) {
                lines.push('✎ ' + name + ': aktiv ' + (before.aktiv ? 'Aktiv' : 'Aus') + ' → ' + (after.aktiv ? 'Aktiv' : 'Aus'));
            }
            if ((before.farbe || '') !== (after.farbe || '')) {
                lines.push('✎ ' + name + ': Farbe geändert');
            }
            if (!!before.favorit !== !!after.favorit) {
                lines.push('✎ ' + name + ': Favorit ' + (before.favorit ? 'ja' : 'nein') + ' → ' + (after.favorit ? 'ja' : 'nein'));
            }
            if (!!before.nurInFeatures !== !!after.nurInFeatures) {
                lines.push('✎ ' + name + ': nur in Feature-Liste ' + (before.nurInFeatures ? 'an' : 'aus') + ' → ' + (after.nurInFeatures ? 'an' : 'aus'));
            }
            if (!!before.compound !== !!after.compound) {
                lines.push('✎ ' + name + ': Substring-Match ' + (before.compound ? 'an' : 'aus') + ' → ' + (after.compound ? 'an' : 'aus'));
            }
            const bSum = arrayChangeSummary(before.begriffe, after.begriffe);
            if (bSum) lines.push('✎ ' + name + ': Suchbegriffe (' + bSum + ')');
            const vSum = arrayChangeSummary(before.verboten, after.verboten);
            if (vSum) lines.push('✎ ' + name + ': Verbotene Wörter (' + vSum + ')');
            const wFmt = w => (typeof w === 'number' ? w + ' Pkt.' : 'Standard');
            const wB = typeof before.preisGewicht === 'number' ? before.preisGewicht : null;
            const wA = typeof after.preisGewicht === 'number' ? after.preisGewicht : null;
            if (wB !== wA) {
                lines.push('✎ ' + name + ': Preis-Gewicht ' + wFmt(wB) + ' → ' + wFmt(wA));
            }
        });
        if (orderChangedByKey(baseline, current, keyFn)) {
            lines.push('Reihenfolge in ' + sectionLabel + ' geändert');
        }
        const extra = renameAndCountLines(baseline, current, 'anzeige');
        // „Anzahl“ nur melden, wenn Neu/Entfernt den Unterschied nicht schon erklärt.
        lines.push(...extra.filter(l => !l.startsWith('Anzahl') || !lines.some(x => /^[+−] /.test(x))));
        return lines;
    }

    function diffTechLists(baseline, current) {
        const lines = [];
        const keyFn = item => cleanText(item.begriff || '');
        const baseMap = new Map();
        baseline.forEach(item => {
            const k = keyFn(item);
            if (k) baseMap.set(k, item);
        });
        const curMap = new Map();
        current.forEach(item => {
            const k = keyFn(item);
            if (k) curMap.set(k, item);
        });

        curMap.forEach((item, k) => {
            if (!baseMap.has(k)) lines.push('+ Neu (Tech): ' + (item.begriff || k).trim());
        });
        baseMap.forEach((item, k) => {
            if (!curMap.has(k)) lines.push('− Entfernt (Tech): ' + (item.begriff || k).trim());
        });
        curMap.forEach((after, k) => {
            const before = baseMap.get(k);
            if (!before) return;
            const name = (after.begriff || before.begriff || k).trim();
            if (!!before.aktiv !== !!after.aktiv) {
                lines.push('✎ ' + name + ': aktiv ' + (before.aktiv ? 'Aktiv' : 'Aus') + ' → ' + (after.aktiv ? 'Aktiv' : 'Aus'));
            }
        });
        if (orderChangedByKey(baseline, current, keyFn)) {
            lines.push('Reihenfolge in Tech-Daten geändert');
        }
        const extra = renameAndCountLines(baseline, current, 'begriff');
        // „Anzahl“ nur melden, wenn Neu/Entfernt den Unterschied nicht schon erklärt.
        lines.push(...extra.filter(l => !l.startsWith('Anzahl') || !lines.some(x => /^[+−] /.test(x))));
        return lines;
    }

    function diffMergeLists(baseline, current) {
        const lines = [];
        const keyFn = item => cleanText(item.basis || '');
        const baseMap = new Map();
        baseline.forEach(item => {
            const k = keyFn(item);
            if (k) baseMap.set(k, item);
        });
        const curMap = new Map();
        current.forEach(item => {
            const k = keyFn(item);
            if (k) curMap.set(k, item);
        });

        curMap.forEach((item, k) => {
            if (!baseMap.has(k)) lines.push('+ Neu (Merge): ' + (item.basis || k).trim());
        });
        baseMap.forEach((item, k) => {
            if (!curMap.has(k)) lines.push('− Entfernt (Merge): ' + (item.basis || k).trim());
        });
        curMap.forEach((after, k) => {
            const before = baseMap.get(k);
            if (!before) return;
            const name = (after.basis || before.basis || k).trim();
            if (!!before.aktiv !== !!after.aktiv) {
                lines.push('✎ ' + name + ': aktiv ' + (before.aktiv ? 'Aktiv' : 'Aus') + ' → ' + (after.aktiv ? 'Aktiv' : 'Aus'));
            }
            const oSum = arrayChangeSummary(before.order, after.order);
            if (oSum) lines.push('✎ ' + name + ': Merge-Reihenfolge (' + oSum + ')');
        });
        if (orderChangedByKey(baseline, current, keyFn)) {
            lines.push('Reihenfolge in Merge-Gruppen geändert');
        }
        const extra = renameAndCountLines(baseline, current, 'basis');
        // „Anzahl“ nur melden, wenn Neu/Entfernt den Unterschied nicht schon erklärt.
        lines.push(...extra.filter(l => !l.startsWith('Anzahl') || !lines.some(x => /^[+−] /.test(x))));
        return lines;
    }

    function diffListOrder(baseline, current) {
        const lines = [];
        const b = mergeListOrder(baseline && baseline.listOrder);
        const c = mergeListOrder(current && current.listOrder);
        if (b.mode !== c.mode) {
            lines.push('Listen-Reihenfolge: Modus ' +
                (b.mode === 'manual' ? 'manuell' : 'alphabetisch') + ' → ' +
                (c.mode === 'manual' ? 'manuell' : 'alphabetisch'));
        }
        const scopeLabels = {
            ausstattungFavorites: 'Favoriten',
            ausstattung: 'Ausstattungsliste',
            tech: 'Tech-Daten'
        };
        Object.keys(scopeLabels).forEach(k => {
            if (!!b.scopes[k] !== !!c.scopes[k]) {
                lines.push('Listen-Reihenfolge: ' + scopeLabels[k] + ' manuell ' +
                    (c.scopes[k] ? 'an' : 'aus'));
            }
        });
        if (!!b.applyToVehicleResults !== !!c.applyToVehicleResults) {
            lines.push('Listen-Reihenfolge: Fahrzeugseite ' +
                (c.applyToVehicleResults ? 'übernimmt Reihenfolge' : 'alphabetisch/Favoriten'));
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
            lines.push('Suchergebnis-Sortierung: ' + (c.enabled ? 'an' : 'aus'));
        }
        if (b.enabled && c.enabled && b.sortId !== c.sortId) {
            lines.push('Suchergebnis-Sortierung: ' + srpSortLabel(baseline) + ' → ' + srpSortLabel(current));
        }
        return lines;
    }

    function diffPriceRating(baseline, current) {
        const lines = [];
        const b = getPriceRating(baseline);
        const c = getPriceRating(current);
        if (!!b.enabled !== !!c.enabled) {
            lines.push('Preisbewertung gesamt: ' + (c.enabled ? 'an' : 'aus'));
        }
        if (!!b.enabledVip !== !!c.enabledVip) {
            lines.push('Preisbewertung VIP: ' + (c.enabledVip ? 'an' : 'aus'));
        }
        if (!!b.enabledSrp !== !!c.enabledSrp) {
            lines.push('Preisbewertung SRP: ' + (c.enabledSrp ? 'an' : 'aus'));
        }
        if (!!b.mobileFallback !== !!c.mobileFallback) {
            lines.push('Preisbewertung mobile-Fallback: ' + (c.mobileFallback ? 'an' : 'aus'));
        }
        if (!!b.useModelRange !== !!c.useModelRange) {
            lines.push('Preisbewertung Baureihe-Filter: ' + (c.useModelRange ? 'an' : 'aus'));
        }
        if (!!b.keyUseMileage !== !!c.keyUseMileage) {
            lines.push('Preisbewertung Cache-Key km: ' + (c.keyUseMileage ? 'an' : 'aus'));
        }
        if (!!b.keyUseYear !== !!c.keyUseYear) {
            lines.push('Preisbewertung Cache-Key EZ: ' + (c.keyUseYear ? 'an' : 'aus'));
        }
        if (!!b.keyUsePower !== !!c.keyUsePower) {
            lines.push('Preisbewertung Cache-Key Leistung: ' + (c.keyUsePower ? 'an' : 'aus'));
        }
        if (b.keyKmBucket !== c.keyKmBucket) {
            lines.push('Preisbewertung Cache-Key km-Schritt: ' + b.keyKmBucket + ' → ' + c.keyKmBucket);
        }
        if (b.keyYearBucket !== c.keyYearBucket) {
            lines.push('Preisbewertung Cache-Key EZ-Schritt: ' + b.keyYearBucket + ' → ' + c.keyYearBucket);
        }
        if (b.keyPowerBucket !== c.keyPowerBucket) {
            lines.push('Preisbewertung Cache-Key kW-Schritt: ' + b.keyPowerBucket + ' → ' + c.keyPowerBucket);
        }
        if (b.minComparables !== c.minComparables) {
            lines.push('Preisbewertung min. Vergleiche: ' + b.minComparables + ' → ' + c.minComparables);
        }
        if (b.aufschlagModus !== c.aufschlagModus) {
            const name = m => (m === 'euro' ? '€ je Punkt' : '% vom Basispreis');
            lines.push('Preisbewertung Aufschlag: ' + name(b.aufschlagModus) + ' → ' + name(c.aufschlagModus));
        }
        if (b.punktZuProzent !== c.punktZuProzent) {
            lines.push('Preisbewertung %/Punkt: ' + Math.round(b.punktZuProzent * 1000) / 10
                + ' → ' + Math.round(c.punktZuProzent * 1000) / 10);
        }
        if (b.punktZuEuro !== c.punktZuEuro) {
            lines.push('Preisbewertung €/Punkt: ' + b.punktZuEuro + ' → ' + c.punktZuEuro);
        }
        if (b.maxAdjustPct !== c.maxAdjustPct) {
            lines.push('Preisbewertung max. Korrektur: ' + Math.round(b.maxAdjustPct * 100) + '% → '
                + Math.round(c.maxAdjustPct * 100) + '%');
        }
        if (b.kmToleranceAbs !== c.kmToleranceAbs) {
            lines.push('Preisbewertung km-Toleranz (± km): ' + b.kmToleranceAbs + ' → ' + c.kmToleranceAbs);
        }
        if (b.yearTolerance !== c.yearTolerance) {
            lines.push('Preisbewertung EZ-Toleranz (± Jahre): ' + b.yearTolerance + ' → ' + c.yearTolerance);
        }
        if (b.powerToleranceKw !== c.powerToleranceKw) {
            lines.push('Preisbewertung Leistung-Toleranz (± kW): ' + b.powerToleranceKw + ' → ' + c.powerToleranceKw);
        }
        if (!!b.onlyFavoriteWeights !== !!c.onlyFavoriteWeights) {
            lines.push('Preisbewertung nur Favoriten-Gewichte: ' + (c.onlyFavoriteWeights ? 'an' : 'aus'));
        }
        b.thresholds.forEach((bt, i) => {
            const ct = c.thresholds[i];
            if (!ct || bt.maxPct === ct.maxPct) return;
            const fmt = v => (v === Infinity ? '∞' : Math.round(v * 100) + '%');
            lines.push('Preisbewertung Schwelle „' + PRICE_RATING_LEVELS[i].label + '“: '
                + fmt(bt.maxPct) + ' → ' + fmt(ct.maxPct));
        });
        return lines;
    }

    function diffFeatureFlags(baseline, current) {
        const lines = diffListOrder(baseline, current);
        lines.push(...diffSrpSort(baseline, current));
        lines.push(...diffPriceRating(baseline, current));
        if (getConfigListUi(baseline) !== getConfigListUi(current)) {
            const labels = { classic: 'Klassisch', split: 'Split-View' };
            lines.push('Listen-Layout: ' + labels[getConfigListUi(baseline)] + ' → ' + labels[getConfigListUi(current)]);
        }
        FEATURE_FLAG_DEFINITIONS.forEach(def => {
            const bOn = baseline[def.key] !== false;
            const cOn = current[def.key] !== false;
            if (bOn !== cOn) {
                lines.push(def.title + ': ' + (bOn ? 'Aktiv' : 'Aus') + ' → ' + (cOn ? 'Aktiv' : 'Aus'));
            }
        });
        return lines;
    }

    function collectPendingChanges() {
        const lines = [];
        lines.push(...diffAusstattungLists(baselineAus, aktuelleAusstattungsKonfig, 'Ausstattung'));
        lines.push(...diffTechLists(baselineTech, aktuelleTechKonfigurationen));
        lines.push(...diffMergeLists(baselineMerge, aktuelleMergeGruppen));
        lines.push(...diffFeatureFlags(baselineFlags, aktuelleFeatureFlags));
        return lines;
    }

    function injectStyles() {
        if (document.getElementById('mobilede-config-style')) return;
        const st = document.createElement('style');
        st.id = 'mobilede-config-style';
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
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mc-btn'
            + (variant === 'primary' ? ' mc-btn--primary'
                : variant === 'ghost' ? ' mc-btn--ghost'
                    : variant === 'danger' ? ' mc-btn--danger'
                        : variant === 'dup' ? ' mc-btn--ghost mc-btn--action-dup'
                            : variant === 'del' ? ' mc-btn--ghost mc-btn--action-del'
                                : variant === 'prem' ? ' mc-btn--ghost mc-btn--action-prem'
                                        : variant === 'clearw' ? ' mc-btn--ghost mc-btn--action-clearw'
                                    : variant === 'toggle' ? ' mc-btn--ghost mc-btn--toggle' : '');
        b.textContent = label;
        if (onClick) b.addEventListener('click', onClick);
        return b;
    }

    function mkToolbarZone(label, stack) {
        const zone = document.createElement('div');
        zone.className = 'mc-toolbar-zone' + (stack ? ' mc-toolbar-zone--stack' : '');
        const lbl = document.createElement('span');
        lbl.className = 'mc-toolbar-zone__label';
        lbl.textContent = label;
        zone.setAttribute('role', 'group');
        zone.setAttribute('aria-label', label);
        const body = document.createElement('div');
        body.className = 'mc-toolbar-zone__body';
        zone.appendChild(lbl);
        zone.appendChild(body);
        return { zone, body };
    }

    function mkBtnGroup(buttons) {
        const g = document.createElement('div');
        g.className = 'mc-btn-group';
        buttons.forEach(btn => g.appendChild(btn));
        return g;
    }

    /**
     * Einheitliche Listen-Toolbar (Suche, Filter, Bulk, Neu, Meta).
     * @returns {{ toolbar, searchRow, search, metaStats, metaHint, filterCbs?: HTMLInputElement[] }}
     */
    const TOOLBAR_FEW_ENTRIES = 8;

    function buildListToolbar(opts) {
        const {
            searchPlaceholder,
            onSearch,
            filters = [],
            bulk,
            onNeu,
            neuLabel = '+ Neu'
        } = opts;

        const toolbar = document.createElement('div');
        toolbar.className = 'mc-toolbar';

        const metaStats = document.createElement('div');
        metaStats.className = 'mc-toolbar-stats';
        const metaHint = document.createElement('div');
        metaHint.className = 'mc-toolbar-hint';

        const searchRow = document.createElement('div');
        searchRow.className = 'mc-toolbar__row mc-toolbar__row--search';
        const searchZone = mkToolbarZone('Suche', false);
        searchZone.zone.classList.add('mc-toolbar-zone--search');
        const search = mkSearchBox(searchPlaceholder, onSearch);
        searchZone.body.appendChild(search);
        searchRow.appendChild(searchZone.zone);

        toolbar.appendChild(searchRow);

        const filterCbs = [];
        if (filters.length || bulk) {
            const controlRow = document.createElement('div');
            controlRow.className = 'mc-toolbar__row mc-toolbar__row--controls';
            if (filters.length) {
                const displayZone = mkToolbarZone('Anzeige', false);
                displayZone.zone.classList.add('mc-toolbar-zone--anzeige');
                filters.forEach(f => {
                    const wrap = document.createElement('label');
                    wrap.className = 'mc-toolbar-toggle';
                    if (f.title) wrap.title = f.title;
                    const toggle = mkToggle(!!f.initial, () => {
                        if (f.onChange) f.onChange();
                        else onSearch();
                    });
                    const cb = toggle.querySelector('input');
                    filterCbs.push(cb);
                    wrap.appendChild(toggle);
                    const txt = document.createElement('span');
                    txt.textContent = f.label;
                    wrap.appendChild(txt);
                    displayZone.body.appendChild(wrap);
                });
                controlRow.appendChild(displayZone.zone);
            }
            if (bulk) {
                const bulkZone = mkToolbarZone('Alle Einträge', false);
                bulkZone.zone.classList.add('mc-toolbar-zone--bulk');
                const onBtn = mkBtn('ghost', 'Ein', () => bulk.onAll(true));
                const offBtn = mkBtn('ghost', 'Aus', () => bulk.onAll(false));
                onBtn.title = 'Alle Einträge im Tab aktivieren';
                offBtn.title = 'Alle Einträge im Tab deaktivieren';
                bulkZone.body.appendChild(mkBtnGroup([onBtn, offBtn]));
                controlRow.appendChild(bulkZone.zone);
            }
            toolbar.appendChild(controlRow);
        }

        const metaRow = document.createElement('div');
        metaRow.className = 'mc-toolbar__row mc-toolbar__row--meta';
        const metaCol = document.createElement('div');
        metaCol.className = 'mc-toolbar-meta-col';
        metaCol.appendChild(metaStats);
        metaCol.appendChild(metaHint);
        metaRow.appendChild(metaCol);
        if (onNeu) {
            metaRow.appendChild(mkBtn('primary', neuLabel, onNeu));
        }
        toolbar.appendChild(metaRow);

        /**
         * Ab wenigen Einträgen nur Statistik, „+ Neu“ und Hilfe zeigen. Suche und
         * Filter werden dabei zurückgesetzt — ausgeblendet, aber noch aktiv, wären
         * gefilterte Einträge sonst unerreichbar. Vor dem Sichtbarkeits-Filter aufrufen.
         */
        function setDensity(total) {
            const few = total <= TOOLBAR_FEW_ENTRIES;
            toolbar.classList.toggle('mc-toolbar--few', few);
            if (!few) return;
            if (search._input && search._input.value) search._input.value = '';
            filterCbs.forEach(cb => { cb.checked = false; });
        }

        return { toolbar, searchRow, search, metaStats, metaHint, filterCbs, setDensity };
    }

    function mkHelpPanel(htmlContent) {
        const wrap = document.createElement('div');
        wrap.className = 'mc-help-panel';
        wrap.setAttribute('role', 'region');
        const head = document.createElement('div');
        head.className = 'mc-help-panel__head';
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'mc-icon-btn mc-help-panel__close';
        closeBtn.setAttribute('aria-label', 'Hilfe schließen');
        closeBtn.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.3 5.71a1 1 0 00-1.41 0L12 10.59 7.11 5.7A1 1 0 105.7 7.11L10.59 12 5.7 16.89a1 1 0 101.41 1.41L12 13.41l4.89 4.89a1 1 0 001.41-1.41L13.41 12l4.89-4.89a1 1 0 000-1.4z"/></svg>';
        const body = document.createElement('div');
        body.className = 'mc-help-panel__body';
        body.innerHTML = htmlContent;
        head.appendChild(closeBtn);
        wrap.appendChild(head);
        wrap.appendChild(body);
        return { wrap, closeBtn, body };
    }

    function mkHelpButton(label) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mc-btn mc-btn--ghost mc-help-btn';
        btn.setAttribute('aria-label', label);
        const q = document.createElement('span');
        q.className = 'mc-help-btn__q';
        q.setAttribute('aria-hidden', 'true');
        q.textContent = '?';
        btn.appendChild(q);
        return btn;
    }

    function konfigHelpKey(baseKey) {
        if (baseKey === 'aus' || baseKey === 'tech' || baseKey === 'merge') {
            return getConfigListUi(aktuelleFeatureFlags) === 'split' ? baseKey + '_split' : baseKey;
        }
        return baseKey;
    }

    function refreshKonfigHelpPanels() {
        Object.keys(konfigHelpPanels).forEach(baseKey => {
            const p = konfigHelpPanels[baseKey];
            if (!p || !p.body) return;
            const html = KONFIG_TAB_HELP_HTML.get(konfigHelpKey(baseKey));
            if (html) p.body.innerHTML = html;
        });
    }

    function installKonfigTabHelp(baseKey, panelId, regionAriaLabel, btnLabel, toolbarEl, metaEl, panelColumn, beforeNode) {
        const html = KONFIG_TAB_HELP_HTML.get(konfigHelpKey(baseKey));
        if (!html) return;
        const { wrap, closeBtn, body } = mkHelpPanel(html);
        wrap.id = panelId;
        wrap.setAttribute('aria-label', regionAriaLabel);
        konfigHelpPanels[baseKey] = { wrap, body };
        const btn = mkHelpButton(btnLabel);
        btn.setAttribute('aria-controls', panelId);
        function applyHelpState() {
            const o = helpExpandedByTab[baseKey];
            btn.setAttribute('aria-expanded', o ? 'true' : 'false');
            wrap.classList.toggle('mc-help-panel--open', o);
        }
        btn.addEventListener('click', () => {
            helpExpandedByTab[baseKey] = !helpExpandedByTab[baseKey];
            applyHelpState();
        });
        closeBtn.addEventListener('click', () => {
            helpExpandedByTab[baseKey] = false;
            applyHelpState();
        });
        const slot = document.createElement('div');
        slot.className = 'mc-toolbar-help-slot';
        slot.appendChild(btn);
        if (metaEl && metaEl.parentElement === toolbarEl) toolbarEl.insertBefore(slot, metaEl);
        else toolbarEl.appendChild(slot);
        panelColumn.insertBefore(wrap, beforeNode);
        applyHelpState();
    }

    function useConfigSplitView() {
        return getConfigListUi(aktuelleFeatureFlags) === 'split';
    }

    let popupRef = null;

    function syncPopupConfigLayoutClass() {
        if (!popupRef) return;
        const split = useConfigSplitView();
        popupRef.classList.toggle('mc-popup--config-split', split);
        [panelAus, panelTech, panelMerge].forEach(p => {
            p.classList.toggle('mc-panel--split-host', split);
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
        const { variant = 'neutral', onChange, sortable = false, decorateChip } = opts || {};
        const wrap = document.createElement('div');
        wrap.className = 'mc-chip-input' + (sortable ? ' mc-chip-input--sortable' : '');
        let dragFrom = -1;
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.setAttribute('autocomplete', 'off');
        inp.placeholder = opts && opts.placeholder ? opts.placeholder : 'Hinzufügen…';

        function normDupSet(arr) {
            const seen = new Map();
            (arr || []).forEach(t => {
                const k = String(t).trim().toLowerCase();
                if (k) seen.set(k, (seen.get(k) || 0) + 1);
            });
            return seen;
        }

        function applyChipEdit(index, raw, prevVal) {
            const trimmed = String(raw || '').trim();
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
            const editInp = document.createElement('input');
            editInp.type = 'text';
            editInp.className = 'mc-chip__edit';
            editInp.value = prev;
            textEl.replaceWith(editInp);
            wrap.classList.add('mc-chip-input--editing');
            editInp.focus();
            editInp.select();
            let done = false;
            function finish(save) {
                if (done) return;
                done = true;
                wrap._chipEditEnd = null;
                wrap.classList.remove('mc-chip-input--editing');
                if (save) applyChipEdit(index, editInp.value, prev);
                renderChips();
            }
            wrap._chipEditEnd = finish;
            editInp.addEventListener('blur', () => {
                setTimeout(() => {
                    if (done) return;
                    if (document.activeElement === editInp) return;
                    finish(true);
                }, 0);
            });
            editInp.addEventListener('keydown', e => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                    e.preventDefault();
                    finish(true);
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    finish(false);
                }
            });
        }

        function bindChipText(textEl, index) {
            textEl.title = 'Klicken zum Bearbeiten';
            textEl.addEventListener('mousedown', e => {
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
            wrap.querySelectorAll('.mc-chip').forEach(c => c.remove());
            const dup = normDupSet(tokens);
            (tokens || []).forEach((tok, i) => {
                const chip = document.createElement('span');
                const k = String(tok).trim().toLowerCase();
                chip.className = 'mc-chip' + (variant === 'warn' ? ' mc-chip--warn' : '');
                if (dup.get(k) > 1) chip.classList.add('mc-chip--dup');
                if (sortable) bindChipDrag(chip, i);
                const textEl = document.createElement('span');
                textEl.className = 'mc-chip__text';
                textEl.textContent = tok;
                bindChipText(textEl, i);
                chip.appendChild(textEl);
                const x = document.createElement('button');
                x.type = 'button';
                x.className = 'mc-chip__x';
                x.setAttribute('aria-label', 'Entfernen');
                x.textContent = '×';
                x.addEventListener('click', e => {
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
            wrap.querySelectorAll('.mc-chip--drop-before, .mc-chip--drop-after').forEach(c => {
                c.classList.remove('mc-chip--drop-before', 'mc-chip--drop-after');
            });
        }

        // Reihenfolge per Ziehen am Griff; der Text bleibt zum Bearbeiten klickbar.
        function bindChipDrag(chip, index) {
            const grip = document.createElement('span');
            grip.className = 'mc-chip__grip';
            grip.textContent = '⠿';
            grip.title = 'Ziehen zum Sortieren';
            grip.setAttribute('aria-hidden', 'true');
            chip.appendChild(grip);
            chip.draggable = true;
            chip.addEventListener('dragstart', e => {
                if (wrap._chipEditEnd) wrap._chipEditEnd(true);
                dragFrom = index;
                chip.classList.add('mc-chip--dragging');
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(index));
                e.stopPropagation();
            });
            chip.addEventListener('dragend', e => {
                dragFrom = -1;
                chip.classList.remove('mc-chip--dragging');
                clearDropMarks();
                e.stopPropagation();
            });
            chip.addEventListener('dragover', e => {
                if (dragFrom < 0) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'move';
                const r = chip.getBoundingClientRect();
                const after = e.clientX > r.left + r.width / 2;
                clearDropMarks();
                if (dragFrom !== index) chip.classList.add(after ? 'mc-chip--drop-after' : 'mc-chip--drop-before');
            });
            chip.addEventListener('drop', e => {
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
            const parts = String(raw).split(',').map(s => s.trim()).filter(Boolean);
            if (!parts.length) return;
            if (wrap._chipEditEnd) wrap._chipEditEnd(true);
            let changed = false;
            parts.forEach(p => {
                if (!tokens.some(t => String(t).trim().toLowerCase() === p.toLowerCase())) {
                    tokens.push(p);
                    changed = true;
                }
            });
            if (changed) {
                onChange([...tokens]);
                renderChips();
            }
            if (!keepInput) inp.value = '';
        }

        inp.addEventListener('keydown', e => {
            if (wrap.querySelector('.mc-chip__edit')) return;
            if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault();
                addToken(inp.value);
            } else if (e.key === 'Backspace' && !inp.value && tokens.length) {
                tokens.pop();
                onChange([...tokens]);
                renderChips();
            }
        });
        inp.addEventListener('blur', () => {
            if (wrap._chipEditEnd || wrap.querySelector('.mc-chip__edit')) return;
            if (inp.value.trim()) addToken(inp.value);
        });

        wrap.appendChild(inp);
        renderChips();
        return {
            wrap,
            focusInput: () => inp.focus(),
            refresh: renderChips,
            addTokens: list => addToken((list || []).join(','), true),
            removeIndices: idxs => {
                const drop = new Set(idxs || []);
                if (!drop.size) return;
                for (let i = tokens.length - 1; i >= 0; i--) if (drop.has(i)) tokens.splice(i, 1);
                onChange([...tokens]);
                renderChips();
            }
        };
    }

    function mkConfigSplitShell(tabId) {
        const root = document.createElement('div');
        root.className = 'mc-config-split-root mc-config-split-root--' + tabId;

        const backdrop = document.createElement('div');
        backdrop.className = 'mc-config-split__sheet-backdrop';
        const sheet = document.createElement('div');
        sheet.className = 'mc-config-split__sheet';
        sheet.dataset.tab = tabId;
        const sheetHead = document.createElement('div');
        sheetHead.className = 'mc-config-split__sheet-head';
        const sheetDone = mkBtn('ghost', 'Fertig', () => closeEditorSheet(tabId));
        sheetHead.appendChild(sheetDone);
        const sheetBody = document.createElement('div');
        sheetBody.className = 'mc-config-split__sheet-body';

        const split = document.createElement('div');
        split.className = 'mc-config-split mc-config-split--' + tabId;
        const listScroll = document.createElement('div');
        listScroll.className = 'mc-config-split__list-scroll';
        const list = document.createElement('div');
        list.className = 'mc-config-split__list';
        listScroll.appendChild(list);
        const editor = document.createElement('div');
        editor.className = 'mc-config-split__editor';
        split.appendChild(listScroll);
        split.appendChild(editor);

        root.appendChild(split);
        root.appendChild(backdrop);
        sheet.appendChild(sheetHead);
        sheet.appendChild(sheetBody);
        root.appendChild(sheet);

        function closeEditorSheet() {
            backdrop.classList.remove('mc-config-split__sheet-backdrop--open');
            sheet.classList.remove('mc-config-split__sheet--open');
            if (editor.parentElement !== split) split.appendChild(editor);
        }
        function openEditorSheet() {
            if (window.matchMedia('(min-width: 560px)').matches) return;
            sheetBody.innerHTML = '';
            sheetBody.appendChild(editor);
            backdrop.classList.add('mc-config-split__sheet-backdrop--open');
            sheet.classList.add('mc-config-split__sheet--open');
        }
        backdrop.addEventListener('click', closeEditorSheet);

        return { root, split, listScroll, list, editor, sheetBody, openEditorSheet, closeEditorSheet };
    }

    function mkSortDropdown(sortState, options, locked, onChange) {
        const wrap = document.createElement('div');
        wrap.className = 'mc-toolbar-sort mc-toolbar-split-only';
        const lab = document.createElement('label');
        lab.textContent = 'Sortierung';
        const sel = document.createElement('select');
        sel.disabled = !!locked;
        options.forEach(o => {
            const opt = document.createElement('option');
            opt.value = o.key + ':' + o.dir;
            opt.textContent = o.label;
            if (sortState.key === o.key && sortState.dir === o.dir) opt.selected = true;
            sel.appendChild(opt);
        });
        sel.addEventListener('change', () => {
            const [key, dir] = sel.value.split(':');
            sortState.key = key;
            sortState.dir = dir;
            onChange();
        });
        wrap.appendChild(lab);
        wrap.appendChild(sel);
        return wrap;
    }

    function mkSplitListItem(opts) {
        const row = document.createElement('div');
        row.className = 'mc-card mc-config-split__list-item';
        if (opts.selected) row.classList.add('mc-config-split__list-item--selected');
        if (opts.inactive) row.classList.add('mc-config-split__list-item--inactive');
        if (opts.dragSection) row.dataset.dragSection = opts.dragSection;

        const controls = document.createElement('div');
        controls.className = 'mc-config-split__list-item-controls';
        if (opts.handle) controls.appendChild(opts.handle);
        if (opts.toggleWrap) controls.appendChild(opts.toggleWrap);
        if (opts.favBtn) controls.appendChild(opts.favBtn);
        row.appendChild(controls);

        const main = document.createElement('div');
        main.className = 'mc-config-split__list-item-main';
        if (opts.colorDot) main.appendChild(opts.colorDot);
        const lab = document.createElement('span');
        lab.className = 'mc-config-split__list-item-label';
        lab.textContent = opts.label || '';
        if (opts.title) lab.title = opts.title;
        main.appendChild(lab);
        row.appendChild(main);

        if ((opts.badges && opts.badges.length) || opts.warn) {
            const meta = document.createElement('div');
            meta.className = 'mc-config-split__list-item-meta';
            if (opts.badges && opts.badges.length) {
                const bw = document.createElement('span');
                bw.className = 'mc-config-split__list-item-badges';
                opts.badges.forEach(t => {
                    const b = document.createElement('span');
                    b.className = 'mc-config-split__badge';
                    b.textContent = t;
                    bw.appendChild(b);
                });
                meta.appendChild(bw);
            }
            if (opts.warn) {
                const w = document.createElement('span');
                w.className = 'mc-config-split__warn';
                w.textContent = '⚠';
                w.title = opts.warn;
                meta.appendChild(w);
            }
            row.appendChild(meta);
        }

        row.addEventListener('click', e => {
            if (e.target.closest('button, label, input, .mc-toggle, .mc-drag-handle, .mc-fav-btn')) return;
            opts.onSelect();
        });
        return row;
    }

    function fillEditorPlaceholder(editorEl, msg) {
        editorEl.innerHTML = '';
        const p = document.createElement('div');
        p.className = 'mc-config-split__editor-placeholder';
        p.textContent = msg || 'Eintrag in der Liste wählen oder „+ Neu“ klicken.';
        editorEl.appendChild(p);
    }

    function fmtGewicht(w) {
        return String(Math.round(w * 10) / 10).replace('.', ',');
    }
    function standardPreisGewicht(item) {
        const key = ((item && item.anzeige) || '').trim().toLowerCase();
        const d = DEFAULT_PREIS_GEWICHT_BY_ANZEIGE[key];
        return typeof d === 'number' ? d : null;
    }
    /** Wirksames Gewicht wie in der Bewertung (inkl. „Nur Favoriten“ aus dem Arbeitsstand). */
    function wirksamesPreisGewicht(item) {
        return getPreisGewichtForConfig(item, mergePriceRating(aktuelleFeatureFlags.priceRating));
    }

    /**
     * Preisgewicht direkt am Ausstattungs-Eintrag: leer = Standardgewicht (falls es
     * eins gibt), 0 = bewusst aus, sonst 0–10 Punkte.
     */
    function mkPreisGewichtEditor(item, onChanged) {
        const wrap = document.createElement('div');
        wrap.className = 'mc-weight-editor';
        const inp = document.createElement('input');
        inp.type = 'number';
        inp.className = 'mc-input mc-weight-editor__input';
        inp.min = '0';
        inp.max = '10';
        inp.step = '0.1';
        const std = standardPreisGewicht(item);
        inp.placeholder = std != null ? 'Standard: ' + fmtGewicht(std) : 'leer = kein Gewicht';
        inp.value = typeof item.preisGewicht === 'number' ? String(item.preisGewicht) : '';
        const hint = document.createElement('div');
        hint.className = 'mc-weight-editor__hint';
        function syncHint() {
            const eff = wirksamesPreisGewicht(item);
            const src = typeof item.preisGewicht === 'number'
                ? (item.preisGewicht > 0 ? 'eigener Wert' : 'bewusst aus')
                : (std != null ? 'Standard' : 'kein Gewicht');
            hint.textContent = 'Wirksam: ' + fmtGewicht(eff) + ' Punkte (' + src + ') · 0 = aus, leer = Standard'
                + (item.aktiv ? '' : ' · Eintrag ist inaktiv und zählt nicht');
        }
        inp.addEventListener('change', () => {
            const raw = inp.value.trim();
            const prev = item.preisGewicht;
            const next = raw === '' ? undefined : clampNum(raw, 0, 10, 0);
            if (next === prev) {
                inp.value = typeof prev === 'number' ? String(prev) : '';
                return;
            }
            pushUndo({ kind: 'ausstattung', data: snapshotAus() });
            if (next === undefined) delete item.preisGewicht;
            else item.preisGewicht = next;
            inp.value = typeof item.preisGewicht === 'number' ? String(item.preisGewicht) : '';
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
        const grp = document.createElement('div');
        grp.className = 'mc-config-split__editor-field';
        const lb = document.createElement('div');
        lb.className = 'mc-label-sm';
        lb.textContent = labelText;
        grp.appendChild(lb);
        grp.appendChild(el);
        return grp;
    }

    function mkConfigSplitEditorCheck(checked, checkTitle, hint, onChange) {
        const lab = document.createElement('label');
        lab.className = 'mc-config-split__editor-check';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = !!checked;
        cb.addEventListener('change', () => onChange(cb.checked));
        const txt = document.createElement('span');
        txt.className = 'mc-config-split__editor-check-text';
        const tTitle = document.createElement('span');
        tTitle.className = 'mc-config-split__editor-check-title';
        tTitle.textContent = checkTitle;
        txt.appendChild(tTitle);
        if (hint) {
            const tHint = document.createElement('span');
            tHint.className = 'mc-config-split__editor-check-hint';
            tHint.textContent = hint;
            txt.appendChild(tHint);
        }
        lab.appendChild(cb);
        lab.appendChild(txt);
        return { lab, cb };
    }

    function mkConfigSplitOptionsField(checks) {
        const optionsField = document.createElement('div');
        optionsField.className = 'mc-config-split__editor-field';
        const lbOpt = document.createElement('div');
        lbOpt.className = 'mc-label-sm';
        lbOpt.textContent = 'Optionen';
        const optionsBox = document.createElement('div');
        optionsBox.className = 'mc-config-split__editor-options';
        checks.forEach(c => {
            optionsBox.appendChild(mkConfigSplitEditorCheck(c.checked, c.title, c.hint, c.onChange).lab);
        });
        optionsField.appendChild(lbOpt);
        optionsField.appendChild(optionsBox);
        return optionsField;
    }

    function mkConfigSplitEditorFooter() {
        const footer = document.createElement('div');
        footer.className = 'mc-config-split__editor-footer';
        return footer;
    }

    /**
     * Titel und Aktionen (Duplizieren/Löschen) als fixierter Kopf oben im Editor —
     * vorher lagen sie unter Farbe/Optionen außerhalb des sichtbaren Bereichs.
     */
    function pinEditorHeader(editor) {
        const title = editor.querySelector(':scope > .mc-config-split__editor-title');
        const actions = editor.querySelector('.mc-config-split__editor-actions');
        if (!title || !actions) return;
        const head = document.createElement('div');
        head.className = 'mc-config-split__editor-head';
        editor.insertBefore(head, title);
        head.appendChild(title);
        head.appendChild(actions);
    }

    function mkConfigSplitEditorActions() {
        const actions = document.createElement('div');
        actions.className = 'mc-config-split__editor-actions';
        return actions;
    }

    function mkToggle(checked, onChange) {
        const lab = document.createElement('label');
        lab.className = 'mc-toggle';
        const inp = document.createElement('input');
        inp.type = 'checkbox';
        inp.checked = !!checked;
        const span = document.createElement('span');
        lab.appendChild(inp);
        lab.appendChild(span);
        inp.addEventListener('change', () => onChange(inp.checked));
        return lab;
    }

    let mergeModifierExpandedEl = null;

    function mkMergeModifierField(group, rowEl) {
        const ta = document.createElement('textarea');
        ta.className = 'mc-input mc-merge-modifier';
        ta.rows = 1;
        ta.value = (group.order || []).join(', ');
        ta.placeholder = 'Modifier, kommagetrennt';
        ta.title = 'Reihenfolge der Zusätze, z. B. beheizbar, anklappbar, elektr. verstellbar';
        ta.setAttribute('autocomplete', 'off');

        function applyOrder() {
            group.order = ta.value.split(',').map(s => s.trim()).filter(Boolean);
            markDirty();
            refreshValidationUI();
        }

        function resizeExpanded() {
            ta.style.height = 'auto';
            const h = Math.max(38, Math.min(ta.scrollHeight + 2, 200));
            ta.style.height = h + 'px';
        }

        function collapse() {
            if (mergeModifierExpandedEl === ta) mergeModifierExpandedEl = null;
            ta.classList.remove('mc-merge-modifier--expanded');
            if (rowEl) rowEl.classList.remove('mc-merge-row--modifier-open');
            ta.style.height = '';
        }

        function expand() {
            if (mergeModifierExpandedEl && mergeModifierExpandedEl !== ta) {
                mergeModifierExpandedEl.blur();
            }
            mergeModifierExpandedEl = ta;
            ta.classList.add('mc-merge-modifier--expanded');
            if (rowEl) rowEl.classList.add('mc-merge-row--modifier-open');
            resizeExpanded();
        }

        ta.addEventListener('focus', expand);
        ta.addEventListener('input', () => {
            applyOrder();
            if (ta.classList.contains('mc-merge-modifier--expanded')) resizeExpanded();
        });
        ta.addEventListener('blur', () => {
            applyOrder();
            collapse();
        });

        return ta;
    }

    function namedColorToHex(name) {
        const m = { orange: '#ff9800', red: '#f44336', green: '#4caf50', blue: '#2196f3', purple: '#9c27b0' };
        const k = String(name || '').trim().toLowerCase();
        return m[k] || '';
    }

    function normalizeHexColor(v) {
        let s = String(v || '').trim();
        if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
        const n = namedColorToHex(s);
        return n || '#66ff66';
    }

    function mkColorInput(value, onChange, opts) {
        const styledPicker = !!(opts && opts.styledPicker);
        const wrap = document.createElement('div');
        wrap.className = 'mc-color-row';
        const hex = normalizeHexColor(value);
        const colorInp = document.createElement('input');
        colorInp.type = 'color';
        colorInp.value = hex;
        colorInp.className = 'mc-input' + (styledPicker ? ' mc-color-native-hidden' : '');
        const textInp = document.createElement('input');
        textInp.type = 'text';
        textInp.className = 'mc-input mc-color-hex-input';
        textInp.value = value || '';
        textInp.placeholder = '#66ff66';
        let swatch = null;
        function syncSwatch() {
            if (swatch) swatch.style.background = normalizeHexColor(textInp.value || value);
        }
        function applyFromPicker() {
            textInp.value = colorInp.value;
            onChange(colorInp.value);
            syncSwatch();
        }
        textInp.addEventListener('input', () => {
            const h = normalizeHexColor(textInp.value);
            colorInp.value = h;
            onChange(textInp.value.trim());
            syncSwatch();
        });
        colorInp.addEventListener('input', applyFromPicker);
        if (styledPicker) {
            swatch = document.createElement('button');
            swatch.type = 'button';
            swatch.className = 'mc-config-split__editor-color-swatch';
            swatch.title = 'Farbe wählen';
            syncSwatch();
            swatch.addEventListener('click', () => colorInp.click());
            wrap.appendChild(swatch);
        }
        wrap.appendChild(colorInp);
        wrap.appendChild(textInp);
        return wrap;
    }

    function mkDragHandle(enabled) {
        const h = document.createElement('div');
        h.className = 'mc-drag-handle' + (enabled === false ? ' mc-drag-handle--disabled' : '');
        h.textContent = '⋮⋮';
        h.title = enabled === false
            ? 'Manuelle Reihenfolge im Config-Tab aktivieren (Bereich + Modus „Manuell“)'
            : 'Ziehen zum Sortieren (nur vertikal)';
        h.draggable = false;
        return h;
    }

    /**
     * Abbruchfunktionen laufender Drags. Ein Drag registriert seine globalen
     * Listener erst bei `pointerdown` und räumt sie in `endPointerDrag` weg.
     * Wird das Popup währenddessen geschlossen (Escape greift, weil ein noch
     * nicht abgelegter Drag `dirty` nicht setzt), bleiben sonst drei
     * document-Listener und der Auto-Scroll-Loop auf abgetrennten Knoten übrig.
     */
    const activeDragCancels = new Set();

    /**
     * Aufräumarbeiten für `removeOverlay`. Als Registry, damit Blöcke weiter
     * unten im Aufbau ihre Timer selbst anmelden können, ohne dass
     * `removeOverlay` deren Variablen vorwärts referenzieren muss.
     */
    const cleanupOnClose = new Set();

    /** Vertikales Pointer-Sortieren mit Snap-Platzhalter (kein HTML5-Drag-Ghost). */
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
            return [...container.querySelectorAll('.mc-card[' + indexAttr + ']')]
                .filter(c => !c.classList.contains('mc-card--drag-source-hidden'));
        }

        function eligibleCards() {
            const all = listCards();
            if (!canDropInSection || !getSection) return all;
            const fromSec = getSection(card);
            return all.filter(c => canDropInSection(fromSec, getSection(c)));
        }

        function getScrollParent() {
            if (scrollParent) return scrollParent;
            const listPane = container.closest('.mc-config-split__list-scroll');
            if (listPane) {
                scrollParent = listPane;
                return scrollParent;
            }
            const preferred = container.closest('.mc-popup__scroll');
            let best = null;
            let bestOverflow = 0;
            let p = container;
            while (p) {
                const overflow = p.scrollHeight - p.clientHeight;
                if (overflow > bestOverflow) {
                    const oy = window.getComputedStyle(p).overflowY;
                    if (oy === 'auto' || oy === 'scroll' || oy === 'overlay' ||
                        p.classList.contains('mc-popup__scroll')) {
                        best = p;
                        bestOverflow = overflow;
                    }
                }
                p = p.parentElement;
            }
            scrollParent = best || preferred || container;
            return scrollParent;
        }

        /** Scroll-Viewport (volle Höhe, X egal — auch Maus links/rechts neben dem Popup). */
        function getEdgeViewportRect() {
            const sp = getScrollParent();
            const sr = sp.getBoundingClientRect();
            return { top: sr.top, bottom: sr.bottom, scrollEl: sp };
        }

        function getPopupClipRect() {
            const popup = container.closest('.mc-popup');
            return popup ? popup.getBoundingClientRect() : null;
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
                floatPreview.style.left = box.left + 'px';
                floatPreview.style.width = box.width + 'px';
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
            container.classList.remove('mc-list-dragging');
            handle.classList.remove('mc-drag-handle--active');
            container.querySelectorAll('.mc-card--drop-target').forEach(el => el.classList.remove('mc-card--drop-target'));
            card.classList.remove('mc-card--drag-source-hidden');
            card.style.display = '';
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
            floatPreview.classList.add('mc-drag-float');
            floatPreview.classList.remove('mc-card--drag-source-hidden');
            floatPreview.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
            floatPreview.style.position = 'fixed';
            floatPreview.style.zIndex = '2147483647';
            floatPreview.style.margin = '0';
            const popup = container.closest('.mc-popup');
            (popup || document.body).appendChild(floatPreview);
            const h = floatPreview.offsetHeight || slotHeight;
            const box = clampFloatPreviewBox(pointerY - dragOffsetY, dragAnchorLeft, dragWidth, h);
            dragAnchorLeft = box.left;
            dragWidth = box.width;
            floatPreview.style.left = box.left + 'px';
            floatPreview.style.top = box.top + 'px';
            floatPreview.style.width = box.width + 'px';
        }

        function updateFloatPreviewY(pointerY) {
            if (!floatPreview) return;
            const h = floatPreview.offsetHeight || slotHeight;
            const box = clampFloatPreviewBox(pointerY - dragOffsetY, dragAnchorLeft, dragWidth, h);
            floatPreview.style.top = box.top + 'px';
            floatPreview.style.left = box.left + 'px';
            floatPreview.style.width = box.width + 'px';
        }

        function ensurePlaceholder() {
            if (!placeholder) {
                placeholder = document.createElement('div');
                placeholder.className = 'mc-drop-placeholder';
                placeholder.setAttribute('aria-hidden', 'true');
            }
            placeholder.style.height = Math.max(28, slotHeight) + 'px';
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
            container.querySelectorAll('.mc-card--drop-target').forEach(el => el.classList.remove('mc-card--drop-target'));
            if (before) {
                before.classList.add('mc-card--drop-target');
                if (ph.nextSibling !== before) before.parentNode.insertBefore(ph, before);
            } else {
                const cards = eligibleCards();
                const last = cards[cards.length - 1];
                if (last) {
                    last.classList.add('mc-card--drop-target');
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
                if (next.matches && next.matches('.mc-card[' + indexAttr + ']') &&
                    !next.classList.contains('mc-card--drag-source-hidden')) {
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
            document.removeEventListener('pointermove', onPointerMove, true);
            document.removeEventListener('pointerup', onPointerUp, true);
            document.removeEventListener('pointercancel', onPointerUp, true);
            handle.removeEventListener('pointermove', onPointerMove);
            try { handle.releasePointerCapture(activePointerId); } catch (_e) { /* ignore */ }
        }

        /** Beendet den Drag ohne `onDrop` — die Ablage gilt als verworfen. */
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

        handle.addEventListener('pointerdown', e => {
            if (!isEnabled() || e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            dragFrom = getFromIndex();
            activePointerId = e.pointerId;
            lastClientY = e.clientY;
            scrollParent = null;
            slotHeight = card.offsetHeight || 48;
            container.classList.add('mc-list-dragging');
            handle.classList.add('mc-drag-handle--active');
            createFloatPreview(e.clientY);
            card.classList.add('mc-card--drag-source-hidden');
            card.style.display = 'none';
            ensurePlaceholder();
            updatePlaceholderAtY(e.clientY);
            startDragScrollLoop();
            try { handle.setPointerCapture(e.pointerId); } catch (_e) { /* ignore */ }
            activeDragCancels.add(abortPointerDrag);
            handle.addEventListener('pointermove', onPointerMove);
            document.addEventListener('pointermove', onPointerMove, true);
            document.addEventListener('pointerup', onPointerUp, true);
            document.addEventListener('pointercancel', onPointerUp, true);
        });
    }

    function getAusListOrder() {
        return mergeListOrder(aktuelleFeatureFlags.listOrder);
    }

    function isPopupManualScope(scopeKey) {
        const lo = getAusListOrder();
        if (lo.mode !== 'manual') return false;
        return !!(lo.scopes && lo.scopes[scopeKey]);
    }

    function ausDragEnabledForSection(section) {
        if (!isPopupManualScope('ausstattung') && !isPopupManualScope('ausstattungFavorites')) return false;
        if (isPopupManualScope('ausstattung')) return true;
        return section === 'fav' && isPopupManualScope('ausstattungFavorites');
    }

    function ausShowsDragHandles() {
        return isPopupManualScope('ausstattung') || isPopupManualScope('ausstattungFavorites');
    }

    function mkAusDragSpacer() {
        const sp = document.createElement('div');
        sp.className = 'mc-drag-spacer';
        sp.setAttribute('aria-hidden', 'true');
        return sp;
    }

    function techDragEnabled() {
        return isPopupManualScope('tech');
    }

    function listOrderMetaHint(kind) {
        const lo = getAusListOrder();
        const split = useConfigSplitView();
        if (lo.mode === 'manual') {
            if (kind === 'aus') {
                const parts = [];
                if (isPopupManualScope('ausstattung')) parts.push('gesamte Liste');
                else if (isPopupManualScope('ausstattungFavorites')) parts.push('Favoriten');
                let msg = 'Manuelle Reihenfolge' + (parts.length ? ' (' + parts.join(', ') + ')' : '');
                if (split && columnSortLockedForAus()) msg += ' · Sort-Dropdown deaktiviert';
                if (ausShowsDragHandles()) msg += ' · Ziehen (⋮⋮) zum Sortieren';
                return msg;
            }
            if (kind === 'tech' && isPopupManualScope('tech')) {
                let msg = 'Manuelle Reihenfolge (Tech) · Ziehen (⋮⋮) zum Sortieren';
                if (split && columnSortLockedForTech()) msg += ' · Sort-Dropdown deaktiviert';
                return msg;
            }
        }
        // Alphabetischer Modus braucht keinen Dauerhinweis — nur manuelle Reihenfolge wird erklärt.
        return '';
    }

    function columnSortLockedForAus() {
        const lo = getAusListOrder();
        return lo.mode === 'manual' && (isPopupManualScope('ausstattung') || isPopupManualScope('ausstattungFavorites'));
    }

    function columnSortLockedForTech() {
        return isPopupManualScope('tech');
    }

    function mkSearchBox(placeholder, onInput) {
        const box = document.createElement('div');
        box.className = 'mc-searchbox';
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('width', '16');
        svg.setAttribute('height', '16');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.style.opacity = '0.55';
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('fill', 'currentColor');
        path.setAttribute('d', 'M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z');
        svg.appendChild(path);
        const inp = document.createElement('input');
        inp.type = 'search';
        inp.placeholder = placeholder;
        inp.autocomplete = 'off';
        const clear = document.createElement('button');
        clear.type = 'button';
        clear.className = 'mc-search-clear';
        clear.textContent = '×';
        clear.title = 'Leeren';
        clear.style.display = 'none';
        function emit() { onInput(inp.value); }
        inp.addEventListener('input', () => {
            clear.style.display = inp.value ? 'block' : 'none';
            emit();
        });
        clear.addEventListener('click', () => {
            inp.value = '';
            clear.style.display = 'none';
            emit();
        });
        box.appendChild(svg);
        box.appendChild(inp);
        box.appendChild(clear);
        box._input = inp;
        return box;
    }

    function mkEmptyState(text) {
        const d = document.createElement('div');
        d.className = 'mc-empty';
        d.textContent = text;
        return d;
    }

    function compareBoolVal(v) {
        return v === true ? 1 : 0;
    }

    function sortIndices(indices, items, key, dir, valueFn) {
        if (!key || key === 'config') return [...indices];
        const mult = dir === 'desc' ? -1 : 1;
        return [...indices].sort((ia, ib) => {
            const va = valueFn(items[ia], ia, key);
            const vb = valueFn(items[ib], ib, key);
            let cmp = 0;
            if (typeof va === 'boolean' || typeof vb === 'boolean') {
                cmp = compareBoolVal(va) - compareBoolVal(vb);
            } else if (typeof va === 'number' && typeof vb === 'number') {
                cmp = va - vb;
            } else {
                cmp = String(va ?? '').localeCompare(String(vb ?? ''), undefined, { sensitivity: 'base' });
            }
            if (cmp === 0) return ia - ib;
            return mult * cmp;
        });
    }

    function partitionFavoriteIndices(indices, items) {
        const fav = [];
        const rest = [];
        indices.forEach(i => {
            if (items[i] && items[i].favorit === true) fav.push(i);
            else rest.push(i);
        });
        return { fav, rest };
    }

    function mkSectionHead(text) {
        const h = document.createElement('div');
        h.className = 'mc-section-head';
        h.textContent = text;
        return h;
    }

    function mkSectionDivider() {
        const d = document.createElement('hr');
        d.className = 'mc-section-divider';
        return d;
    }

    function mkColSortBtn(label, sortKey, title, getState, setState, onChange, opts) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mc-col-sort-btn'
            + (opts && opts.left ? ' mc-col-sort-btn--left' : '');
        btn.title = title || ('Nach „' + label + '“ sortieren (Klick wechselt ↑/↓)');
        function syncBtn() {
            const s = getState();
            const on = s.key === sortKey;
            btn.classList.toggle('mc-col-sort-btn--active', on);
            btn.textContent = label + (on ? (s.dir === 'asc' ? ' ↑' : ' ↓') : '');
        }
        btn.addEventListener('click', () => {
            const s = getState();
            if (s.key === sortKey) setState({ key: sortKey, dir: s.dir === 'asc' ? 'desc' : 'asc' });
            else setState({ key: sortKey, dir: 'asc' });
            onChange();
        });
        btn._syncColSort = syncBtn;
        syncBtn();
        return btn;
    }

    function mkColumnSortHeader(rootClass, cells, getState, setState, onChange, gridClass) {
        const row = document.createElement('div');
        row.className = 'mc-col-sort-header ' + rootClass + (gridClass ? ' ' + gridClass : '');
        const syncFns = [];
        cells.forEach(cell => {
            if (cell.spacer) {
                const sp = document.createElement('span');
                sp.className = 'mc-col-sort-spacer ' + cell.spacer;
                sp.setAttribute('aria-hidden', 'true');
                row.appendChild(sp);
                return;
            }
            const btn = mkColSortBtn(cell.label, cell.key, cell.title, getState, setState, onChange, cell);
            syncFns.push(btn._syncColSort);
            row.appendChild(btn);
        });
        row._syncColSort = () => syncFns.forEach(fn => fn());
        return row;
    }

    function mkFavBtn(item, onToggle) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mc-fav-btn' + (item.favorit === true ? ' mc-fav-btn--on' : '');
        btn.textContent = item.favorit === true ? '★' : '☆';
        btn.title = item.favorit === true ? 'Favorit entfernen' : 'Als Favorit markieren';
        btn.addEventListener('click', e => {
            e.stopPropagation();
            item.favorit = !item.favorit;
            markDirty();
            onToggle();
        });
        return btn;
    }

    const overlay = document.createElement('div');
    overlay.id = 'mobilede-config-overlay';
    overlay.className = 'mc-overlay-root';
    Object.assign(overlay.style, {
        position: 'fixed', top: '0', left: '0', right: '0', bottom: '0',
        width: '100vw', height: '100vh', zIndex: String(POPUP_OVERLAY_Z_INDEX),
        backgroundColor: 'rgba(0, 0, 0, 0.72)', opacity: '0',
        transition: 'opacity 0.25s ease',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: '16px', boxSizing: 'border-box'
    });
    document.body.appendChild(overlay);

    const toastHost = document.createElement('div');
    toastHost.className = 'mc-toast-host';
    overlay.appendChild(toastHost);

    function showToast(msg, kind) {
        const t = document.createElement('div');
        t.className = 'mc-toast mc-toast--' + (kind === 'success' ? 'success' : kind === 'warn' ? 'warn' : 'error');
        t.textContent = msg;
        toastHost.appendChild(t);
        setTimeout(() => {
            t.style.opacity = '0';
            t.style.transition = 'opacity .35s';
            setTimeout(() => t.remove(), 400);
        }, 3200);
    }
    window.__mobiledeShowToast = showToast;

    function confirmAsync(msg, opts) {
        return new Promise(resolve => {
            const back = document.createElement('div');
            back.className = 'mc-modal-backdrop';
            const modal = document.createElement('div');
            modal.className = 'mc-modal';
            const p = document.createElement('p');
            p.textContent = msg;
            const row = document.createElement('div');
            row.className = 'mc-modal-actions';
            const no = mkBtn('ghost', 'Abbrechen', () => { back.remove(); resolve(false); });
            const yes = mkBtn(
                opts && opts.danger ? 'danger' : 'primary',
                (opts && opts.yesLabel) || 'Bestätigen',
                () => { back.remove(); resolve(true); }
            );
            row.appendChild(no);
            row.appendChild(yes);
            modal.appendChild(p);
            modal.appendChild(row);
            back.appendChild(modal);
            overlay.appendChild(back);
            // Bei zerstörerischen Fragen landet ein versehentliches Enter auf „Abbrechen“.
            if (opts && opts.focusCancel) no.focus();
            else yes.focus();
        });
    }

    function confirmSaveWithChangelog(changes) {
        return new Promise(resolve => {
            const back = document.createElement('div');
            back.className = 'mc-modal-backdrop';
            const modal = document.createElement('div');
            modal.className = 'mc-modal mc-modal--wide';
            const h = document.createElement('h3');
            h.className = 'mc-modal__title';
            h.textContent = 'Änderungen speichern?';
            const ul = document.createElement('ul');
            ul.className = 'mc-changelog';
            changes.forEach(line => {
                const li = document.createElement('li');
                li.textContent = line;
                ul.appendChild(li);
            });
            const row = document.createElement('div');
            row.className = 'mc-modal-actions';
            const no = mkBtn('ghost', 'Abbrechen', () => { back.remove(); resolve(false); });
            const yes = mkBtn('primary', 'Speichern', () => { back.remove(); resolve(true); });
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
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        const modals = overlay.querySelectorAll('.mc-modal-backdrop');
        if (modals.length) {
            // Offene Rückfrage: Escape bricht nur sie ab (erster Knopf = „Abbrechen“).
            modals[modals.length - 1].querySelector('.mc-modal-actions button')?.click();
            return;
        }
        tryCloseFromUser();
    }
    document.addEventListener('keydown', escListener);

    function removeOverlay() {
        for (const cancel of [...activeDragCancels]) cancel();
        activeDragCancels.clear();
        for (const fn of cleanupOnClose) {
            try { fn(); } catch (_e) { /* Aufräumen darf das Schließen nicht blockieren */ }
        }
        cleanupOnClose.clear();
        purgeListDragArtifacts();
        document.removeEventListener('keydown', escListener);
        document.body.style.overflow = prevBodyOverflow;
        try { delete window.__mobiledeShowToast; } catch (_e) { window.__mobiledeShowToast = undefined; }
        overlay.remove();
    }

    /** Abbrechen, Escape, ✕ und Klick daneben: gleicher Pfad, bei offenen Änderungen mit Rückfrage. */
    let closeConfirmOpen = false;
    async function tryCloseFromUser() {
        if (!dirty) {
            removeOverlay();
            return;
        }
        if (closeConfirmOpen) return;
        closeConfirmOpen = true;
        try {
            const ok = await confirmAsync('Ungespeicherte Änderungen verwerfen und schließen?', {
                yesLabel: 'Verwerfen',
                danger: true,
                focusCancel: true
            });
            if (ok) removeOverlay();
        } finally {
            closeConfirmOpen = false;
        }
    }

    overlay.addEventListener('click', e => {
        if (e.target === overlay) tryCloseFromUser();
    });

    function pushUndo(entry) {
        if (undoStack.length >= 10) undoStack.shift();
        undoStack.push(entry);
        syncUndoBtn();
    }

    function snapshotAus() { return JSON.parse(JSON.stringify(aktuelleAusstattungsKonfig)); }
    function snapshotTech() { return JSON.parse(JSON.stringify(aktuelleTechKonfigurationen)); }
    function snapshotMerge() { return JSON.parse(JSON.stringify(aktuelleMergeGruppen)); }
    function snapshotFlags() { return JSON.parse(JSON.stringify(aktuelleFeatureFlags)); }
    /** Vor jeder Änderung im Config-Reiter — Debug ist davon ausgenommen (wirkt sofort). */
    function pushFlagsUndo() { pushUndo({ kind: 'flags', data: snapshotFlags() }); }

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
        if (u.kind === 'all') {
            restoreFlags(u.flags);
            aktuelleAusstattungsKonfig = u.aus;
            aktuelleTechKonfigurationen = u.tech;
            aktuelleMergeGruppen = u.merge;
        } else if (u.kind === 'ausstattung') aktuelleAusstattungsKonfig = u.data;
        else if (u.kind === 'tech') aktuelleTechKonfigurationen = u.data;
        else if (u.kind === 'merge') aktuelleMergeGruppen = u.data;
        else if (u.kind === 'flags') restoreFlags(u.data);
        markDirty();
        renderAusstattung();
        renderTechData();
        renderMergeConfig();
        renderConfig();
        refreshExportArea();
        refreshValidationUI();
        updateTabBadges();
        showToast('Letzte Änderung rückgängig gemacht', 'success');
        syncUndoBtn();
        recomputeDirty();
    }

    const popup = document.createElement('div');
    popup.className = 'mc-popup';
    popup.tabIndex = -1;
    popupRef = popup;

    const head = document.createElement('div');
    head.className = 'mc-popup__head';
    const headRow = document.createElement('div');
    headRow.className = 'mc-popup__head-row';
    const titleBlock = document.createElement('div');
    const title = document.createElement('h2');
    title.className = 'mc-popup__title';
    title.textContent = 'Konfiguration';
    const ver = document.createElement('div');
    ver.className = 'mc-popup__ver';
    ver.textContent = 'Skript UI v' + SCRIPT_UI_VERSION + ' · Schema ' + SCHEMA_VERSION;
    titleBlock.appendChild(title);
    titleBlock.appendChild(ver);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'mc-icon-btn';
    closeBtn.setAttribute('aria-label', 'Schließen');
    closeBtn.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M18.3 5.71a1 1 0 00-1.41 0L12 10.59 7.11 5.7A1 1 0 105.7 7.11L10.59 12 5.7 16.89a1 1 0 101.41 1.41L12 13.41l4.89 4.89a1 1 0 001.41-1.41L13.41 12l4.89-4.89a1 1 0 000-1.4z"/></svg>';
    closeBtn.addEventListener('click', tryCloseFromUser);
    headRow.appendChild(titleBlock);
    headRow.appendChild(closeBtn);
    head.appendChild(headRow);

    const tabStrip = document.createElement('div');
    tabStrip.className = 'mc-tabs-strip';
    tabStrip.setAttribute('role', 'tablist');
    head.appendChild(tabStrip);

    const scroll = document.createElement('div');
    scroll.className = 'mc-popup__scroll';

    const panelAus = document.createElement('div');
    panelAus.className = 'mc-panel mc-panel--active';
    panelAus.setAttribute('role', 'tabpanel');
    const panelTech = document.createElement('div');
    panelTech.className = 'mc-panel';
    panelTech.setAttribute('role', 'tabpanel');
    const panelMerge = document.createElement('div');
    panelMerge.className = 'mc-panel';
    const panelIE = document.createElement('div');
    panelIE.className = 'mc-panel';
    const panelConfig = document.createElement('div');
    panelConfig.className = 'mc-panel';
    panelConfig.setAttribute('role', 'tabpanel');

    scroll.appendChild(panelAus);
    scroll.appendChild(panelTech);
    scroll.appendChild(panelMerge);
    scroll.appendChild(panelIE);
    scroll.appendChild(panelConfig);

    const footWrap = document.createElement('div');
    footWrap.style.position = 'relative';
    const issuePop = document.createElement('div');
    issuePop.className = 'mc-issue-pop';
    const foot = document.createElement('div');
    foot.className = 'mc-popup__foot';
    const footLeft = document.createElement('div');
    footLeft.className = 'mc-foot-left';
    const statusBtn = document.createElement('button');
    statusBtn.type = 'button';
    statusBtn.className = 'mc-status-btn mc-status-ok';
    statusBtn.textContent = '✔ Alles ok';
    const footRight = document.createElement('div');
    footRight.className = 'mc-foot-right';
    const undoBtn = mkBtn('ghost', 'Rückgängig', () => performUndo());
    undoBtn.disabled = true;
    undoBtnRef = undoBtn;
    const footerResetHandlers = [null, null, null, null, null];
    // Selten gebraucht und zerstörerisch: dezent links statt rot neben Rückgängig.
    const btnResetTab = mkBtn('ghost', 'Auf Standard zurücksetzen…', () => {
        const fn = footerResetHandlers[activeTabIndex];
        if (fn) fn();
    });
    btnResetTab.classList.add('mc-foot-reset', 'mc-foot-reset--subtle');
    btnResetTab.title = 'Diesen Reiter auf die Standardwerte zurücksetzen (mit Rückfrage, per Rückgängig umkehrbar)';
    function syncFooterReset(tabIdx) {
        const fn = footerResetHandlers[tabIdx];
        btnResetTab.classList.toggle('mc-foot-reset--visible', !!fn);
        btnResetTab.disabled = !fn;
    }
    const cancelBtn = mkBtn('ghost', 'Abbrechen', () => tryCloseFromUser());
    const saveBtn = mkBtn('primary', 'Speichern', null);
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
        overlay.style.opacity = '1';
        pricePerfMarkEnd('popupOpen', popupPerfStart, 50);
    });

    const tabButtons = [];
    function mkTab(label, idx) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mc-tab' + (idx === 0 ? ' mc-tab--active' : '');
        if (label === 'Config') b.classList.add('mc-tab--config');
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', idx === 0 ? 'true' : 'false');
        b.dataset.tabIndex = String(idx);
        const spanMain = document.createElement('span');
        spanMain.textContent = label;
        const badge = document.createElement('span');
        badge.className = 'mc-tab-badge';
        b.appendChild(spanMain);
        b.appendChild(badge);
        b.addEventListener('click', () => setActiveTab(idx));
        tabStrip.appendChild(b);
        tabButtons.push({ btn: b, badge, labelSpan: spanMain });
        return badge;
    }
    mkTab('Ausstattung', 0);
    mkTab('Tech-Daten', 1);
    mkTab('Merge-Gruppen', 2);
    mkTab('Import / Export', 3);
    mkTab('Config', 4);

    const panels = [panelAus, panelTech, panelMerge, panelIE, panelConfig];

    function setActiveTab(idx) {
        activeTabIndex = idx;
        tabButtons.forEach((t, i) => {
            const on = i === idx;
            t.btn.classList.toggle('mc-tab--active', on);
            t.btn.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        panels.forEach((p, i) => p.classList.toggle('mc-panel--active', i === idx));
        syncFooterReset(idx);
        tabButtons[idx].btn.focus();
    }

    tabStrip.addEventListener('keydown', e => {
        if (e.key === 'ArrowRight') {
            e.preventDefault();
            setActiveTab((activeTabIndex + 1) % panels.length);
        } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            setActiveTab((activeTabIndex + panels.length - 1) % panels.length);
        }
    });

    /** --- Ausstattung --- */
    const ausTb = buildListToolbar({
        searchPlaceholder: 'Filter (Anzeigetext oder Begriff)…',
        onSearch: () => { renderAusstattung(); },
        filters: [
            { label: 'nur aktive', title: 'Nur aktive Einträge anzeigen' },
            { label: 'nur Favoriten', title: 'Nur favorisierte Einträge anzeigen' },
            { label: 'mit Verboten', title: 'Nur Einträge mit verbotenen Begriffen' },
            { label: 'mit Gewicht', title: 'Nur Einträge, die in der Preisbewertung zählen (Gewicht > 0)' }
        ],
        bulk: { onAll: flag => bulkAusAlle(flag) },
        onNeu: () => {
            aktuelleAusstattungsKonfig.unshift({ begriffe: [], anzeige: '', farbe: '#66ff66', aktiv: true });
            ausTb.search._input.value = '';
            onlyCb.checked = false;
            favOnlyCb.checked = false;
            verbotenOnlyCb.checked = false;
            gewichtOnlyCb.checked = false;
            selectedAusIndex = 0;
            expandedAusstattungIndex = useConfigSplitView() ? null : 0;
            markDirty();
            renderAusstattung();
            showToast('Neuer Ausstattungseintrag', 'success');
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
        { key: 'anzeige', dir: 'asc', label: 'Anzeige A–Z' },
        { key: 'anzeige', dir: 'desc', label: 'Anzeige Z–A' },
        { key: 'aktiv', dir: 'desc', label: 'Aktiv zuerst' },
        { key: 'favorit', dir: 'desc', label: 'Favoriten zuerst' },
        { key: 'begriffeCount', dir: 'desc', label: 'Meiste Begriffe' }
    ], false, () => renderAusstattung());
    // „Duplizieren“ steht im Editor des gewählten Eintrags — kein zweiter Knopf in der Toolbar.
    const ausToolbarMetaRow = ausToolbar.querySelector('.mc-toolbar__row--meta');
    if (ausToolbarMetaRow) ausToolbarMetaRow.insertBefore(ausSortDropdown, ausToolbarMetaRow.firstChild);
    function syncSplitToolbarVisibility() {
        ausSortDropdown.querySelector('select').disabled = columnSortLockedForAus();
    }
    footerResetHandlers[0] = async () => {
        const ok = await confirmAsync('Ausstattungs-Konfiguration auf Defaults zurücksetzen? Aktueller Stand wird vorher gesichert.');
        if (!ok) return;
        pushUndo({ kind: 'ausstattung', data: snapshotAus() });
        speichereConfig(STORAGE_KEYS.backupPrefix + Date.now() + '_config', aktuelleAusstattungsKonfig);
        aktuelleAusstattungsKonfig = JSON.parse(JSON.stringify(suchKonfigurationenDefault));
        markDirty();
        renderAusstattung();
        showToast('Ausstattung auf Standard zurückgesetzt (Backup angelegt)', 'success');
    };

    const ausstattungContainer = document.createElement('div');
    ausstattungContainer.className = 'mc-aus-list-scroll mc-config-classic-root';
    const ausSplitShell = mkConfigSplitShell('aus');
    ausSplitShell.root.classList.add('mc-config-split-root');
    ausSplitShell.root.hidden = true;
    const ausSplit = ausSplitShell;
    panelAus.appendChild(ausToolbar);
    panelAus.appendChild(ausstattungContainer);
    panelAus.appendChild(ausSplit.root);
    installKonfigTabHelp('aus', 'mc-konfig-help-aus', 'Hilfe zum Tab Ausstattung', 'Hilfe zu Ausstattung', ausTb.searchRow, null, panelAus, ausstattungContainer);

    function ausCompareValue(item, idx, key) {
        switch (key) {
            case 'anzeige': return (item.anzeige || '').trim();
            case 'aktiv': return item.aktiv === true;
            case 'favorit': return item.favorit === true;
            case 'farbe': return normalizeHexColor(item.farbe || '');
            case 'nurInFeatures': return item.nurInFeatures === true;
            case 'compound': return item.compound === true;
            case 'begriffeCount': return Array.isArray(item.begriffe) ? item.begriffe.length : 0;
            case 'config':
            default: return idx;
        }
    }

    function mkAusColumnSortHeader() {
        return mkColumnSortHeader('mc-col-sort-header--aus', [
            { spacer: 'mc-col-sort-inert' },
            { spacer: 'mc-col-sort-inert' },
            { key: 'aktiv', label: 'Aktiv' },
            { key: 'anzeige', label: 'Anzeige', left: true },
            { key: 'farbe', label: 'Farbe' },
            { key: 'nurInFeatures', label: 'Ausst.-Liste', title: 'Nur Ausstattungsliste' },
            { key: 'compound', label: 'Wortteil', title: 'Wortteil-Suche' },
            { key: 'begriffeCount', label: 'Details', title: 'Anzahl Begriffe' }
        ], () => ausSort, s => { ausSort = s; }, () => { renderAusstattung(); }, 'mc-aus-grid');
    }

    function ausstattungSichtbar(item) {
        const f = ausSearch._input.value.trim().toLowerCase();
        if (onlyCb.checked && !item.aktiv) return false;
        if (favOnlyCb.checked && item.favorit !== true) return false;
        if (verbotenOnlyCb.checked && !(Array.isArray(item.verboten) && item.verboten.length)) return false;
        if (gewichtOnlyCb.checked && wirksamesPreisGewicht(item) <= 0) return false;
        if (!f) return true;
        if ((item.anzeige || '').toLowerCase().includes(f)) return true;
        if ((item.begriffe || []).some(b => String(b).toLowerCase().includes(f))) return true;
        if ((item.verboten || []).some(b => String(b).toLowerCase().includes(f))) return true;
        return false;
    }

    function duplicateAusEntry(idx) {
        pushUndo({ kind: 'ausstattung', data: snapshotAus() });
        const copy = JSON.parse(JSON.stringify(aktuelleAusstattungsKonfig[idx]));
        copy.anzeige = (copy.anzeige || '') + ' (Kopie)';
        aktuelleAusstattungsKonfig.splice(idx + 1, 0, copy);
        selectedAusIndex = idx + 1;
        expandedAusstattungIndex = useConfigSplitView() ? null : selectedAusIndex;
        markDirty();
        renderAusstattung();
        showToast('Eintrag dupliziert', 'success');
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
        ausSplit.list.querySelectorAll('.mc-config-split__list-item').forEach(el => {
            const i = parseInt(el.dataset.cfgIndex, 10);
            el.classList.toggle('mc-config-split__list-item--selected', i === idx);
        });
    }

    function fillAusEditor(idx) {
        const editor = ausSplit.editor;
        editor.innerHTML = '';
        if (idx === null || !aktuelleAusstattungsKonfig[idx]) {
            fillEditorPlaceholder(editor);
            return;
        }
        const item = aktuelleAusstattungsKonfig[idx];
        const title = document.createElement('div');
        title.className = 'mc-config-split__editor-title';
        title.textContent = (item.anzeige || '').trim() || 'Neuer Eintrag';
        editor.appendChild(title);

        const fields = document.createElement('div');
        fields.className = 'mc-config-split__editor-fields';

        const inpAnz = document.createElement('input');
        inpAnz.type = 'text';
        inpAnz.className = 'mc-input';
        inpAnz.value = item.anzeige || '';
        inpAnz.addEventListener('input', () => {
            item.anzeige = inpAnz.value;
            markDirty();
            refreshValidationUI();
            title.textContent = (item.anzeige || '').trim() || 'Neuer Eintrag';
        });
        fields.appendChild(mkConfigSplitEditorField('Anzeigetext', inpAnz));

        if (!Array.isArray(item.begriffe)) item.begriffe = [];
        const chipB = mkChipInput(item.begriffe, {
            onChange: arr => {
                item.begriffe = arr;
                markDirty();
                refreshValidationUI();
                renderAusstattungSplitListOnly();
            }
        });
        fields.appendChild(mkConfigSplitEditorField('Suchbegriffe (Komma oder Enter · Klick auf Chip zum Bearbeiten)', chipB.wrap));

        if (!Array.isArray(item.verboten)) item.verboten = [];
        const chipV = mkChipInput(item.verboten, {
            variant: 'warn',
            onChange: arr => {
                item.verboten = arr;
                markDirty();
                refreshValidationUI();
                renderAusstattungSplitListOnly();
            }
        });
        fields.appendChild(mkConfigSplitEditorField('Verbotene Begriffe', chipV.wrap));
        fields.appendChild(mkConfigSplitEditorField(
            'Preisgewicht (Punkte für die Preisbewertung)',
            mkPreisGewichtEditor(item, () => renderAusstattungSplitListOnly())
        ));

        editor.appendChild(fields);

        const footer = mkConfigSplitEditorFooter();

        const colorField = document.createElement('div');
        colorField.className = 'mc-config-split__editor-field';
        const lbC = document.createElement('div');
        lbC.className = 'mc-label-sm';
        lbC.textContent = 'Farbe';
        const colorRowWrap = document.createElement('div');
        colorRowWrap.className = 'mc-config-split__editor-color-row';
        const colorRow = mkColorInput(item.farbe || '', v => {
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
                title: 'Nur Ausstattungsliste',
                hint: 'Treffer nur in der strukturierten Liste, nicht im Beschreibungstext',
                onChange: v => {
                    item.nurInFeatures = v;
                    markDirty();
                    renderAusstattungSplitListOnly();
                }
            },
            {
                checked: item.compound === true,
                title: 'Wortteil-Suche',
                hint: 'Treffer auch mitten im Wort (z. B. „heizung" findet „Standheizung")',
                onChange: v => {
                    item.compound = v;
                    markDirty();
                    renderAusstattungSplitListOnly();
                }
            }
        ]));

        const actions = mkConfigSplitEditorActions();
        actions.appendChild(mkBtn('dup', 'Duplizieren', () => duplicateAusEntry(idx)));
        actions.appendChild(mkBtn('del', 'Löschen', async () => {
            const ok = await confirmAsync('Eintrag wirklich löschen?');
            if (!ok) return;
            pushUndo({ kind: 'ausstattung', data: snapshotAus() });
            aktuelleAusstattungsKonfig.splice(idx, 1);
            if (selectedAusIndex === idx) selectedAusIndex = null;
            else if (selectedAusIndex !== null && selectedAusIndex > idx) selectedAusIndex--;
            markDirty();
            renderAusstattung();
            showToast('Eintrag entfernt', 'success');
        }));
        footer.appendChild(actions);

        editor.appendChild(footer);
        pinEditorHeader(editor);
    }

    function countAusaktiv() {
        const t = aktuelleAusstattungsKonfig.length;
        const a = aktuelleAusstattungsKonfig.filter(i => i.aktiv).length;
        return { a, t };
    }

    function getVisibleAusIndices() {
        const ix = [];
        aktuelleAusstattungsKonfig.forEach((item, idx) => {
            if (ausstattungSichtbar(item)) ix.push(idx);
        });
        return ix;
    }

    function bulkAusAlle(flag) {
        pushUndo({ kind: 'ausstattung', data: snapshotAus() });
        aktuelleAusstattungsKonfig.forEach(i => { i.aktiv = flag; });
        markDirty();
        renderAusstattung();
        showToast(flag ? 'Alle Einträge aktiviert' : 'Alle Einträge deaktiviert', 'success');
    }

    function cardIssuesAus(idx, item) {
        const errs = [];
        if (!item.anzeige || !item.anzeige.trim()) errs.push('Anzeigetext fehlt');
        if (!Array.isArray(item.begriffe) || item.begriffe.length === 0) errs.push('Keine Suchbegriffe');
        const key = (item.anzeige || '').trim().toLowerCase();
        if (key) {
            const dup = aktuelleAusstattungsKonfig.findIndex((other, j) =>
                j !== idx && (other.anzeige || '').trim().toLowerCase() === key);
            if (dup !== -1) errs.push('Doppelter Anzeigetext');
        }
        return errs;
    }

    function sanitizeExpandedAusstattungIndex() {
        if (expandedAusstattungIndex === null) return;
        const n = aktuelleAusstattungsKonfig.length;
        if (!Number.isInteger(expandedAusstattungIndex) || expandedAusstattungIndex < 0 ||
            expandedAusstattungIndex >= n) {
            expandedAusstattungIndex = null;
        }
    }

    function applyAusAccordionStateToAusCards() {
        sanitizeExpandedAusstattungIndex();
        ausstattungContainer.querySelectorAll('.mc-card').forEach(card => {
            const ci = parseInt(card.dataset.cfgIndex, 10);
            const item = aktuelleAusstattungsKonfig[ci];
            if (!item) return;
            const panel = card.querySelector('.mc-advanced');
            const eb = card.querySelector('.mc-card__expand');
            const mainLab = eb && eb.querySelector('.mc-card__expand-main');
            const isOpen = expandedAusstattungIndex !== null && expandedAusstattungIndex === ci;
            if (panel) panel.classList.toggle('mc-advanced--open', isOpen);
            const nPart = Array.isArray(item.begriffe) ? item.begriffe.length : 0;
            const vPart = Array.isArray(item.verboten) ? item.verboten.length : 0;
            const begriffeW = nPart === 1 ? 'Begriff' : 'Begriffe';
            const verboteW = vPart === 1 ? 'Verbot' : 'Verbote';
            if (eb) {
                eb.setAttribute('aria-expanded', String(isOpen));
                eb.title = 'Details anzeigen / verbergen — ' + nPart + ' ' + begriffeW + ', ' + vPart + ' ' + verboteW;
                eb.setAttribute('aria-label',
                    (isOpen
                        ? 'Details-Bereich verbergen. Blendet die Felder für Suchbegriffe und verbotene Wörter aus.'
                        : 'Details-Bereich anzeigen. Öffnet die Felder zum Bearbeiten von Suchbegriffen und verbotenen Wörtern.') +
                    ' Aktuell ' + nPart + ' ' + begriffeW + ' und ' + vPart + ' ' + verboteW + '.');
            }
            if (mainLab) mainLab.textContent = 'Details [' + nPart + ']';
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
            const section = dragSection || 'rest';
            const card = document.createElement('div');
            card.className = 'mc-card';
            card.dataset.cfgIndex = String(index);
            card.dataset.dragSection = section;
            card.draggable = false;

            const errs = cardIssuesAus(index, item);
            if (errs.length) {
                card.classList.add('mc-card--invalid');
                const er = document.createElement('p');
                er.className = 'mc-card__err';
                er.textContent = errs.join(' · ');
                card.appendChild(er);
            }

            const rowTop = document.createElement('div');
            rowTop.className = 'mc-card__main-row mc-card__main-row--aus mc-aus-grid';

            const dragOn = ausDragEnabledForSection(section);

            const toggleEl = mkToggle(item.aktiv === true, v => {
                item.aktiv = v;
                markDirty();
                renderAusstattung();
                refreshValidationUI();
            });

            const titleInp = document.createElement('input');
            titleInp.type = 'text';
            titleInp.className = 'mc-card__title-input mc-input' + (!item.aktiv ? ' inactive' : '');
            titleInp.value = item.anzeige || '';
            titleInp.placeholder = 'Anzeigetext';
            titleInp.addEventListener('input', () => {
                item.anzeige = titleInp.value;
                markDirty();
                refreshValidationUI();
            });

            const panelId = 'mc-card-panel-' + index;

            const colorRow = mkColorInput(item.farbe || '', v => {
                item.farbe = v;
                markDirty();
            });

            if (dragOn) rowTop.appendChild(mkDragHandle(true));
            else rowTop.appendChild(mkAusDragSpacer());
            rowTop.appendChild(mkFavBtn(item, () => renderAusstattung()));
            const tw = document.createElement('div');
            tw.className = 'mc-toggle-wrap';
            tw.appendChild(toggleEl);
            rowTop.appendChild(tw);
            rowTop.appendChild(titleInp);
            rowTop.appendChild(colorRow);

            const pf = document.createElement('label');
            pf.className = 'mc-pill' + (item.nurInFeatures ? ' mc-pill--on' : '');
            pf.title = 'Nur in der strukturierten Ausstattungsliste suchen, Beschreibungstext ignorieren';
            const pfc = document.createElement('input');
            pfc.type = 'checkbox';
            pfc.checked = item.nurInFeatures === true;
            pfc.addEventListener('change', () => {
                item.nurInFeatures = pfc.checked;
                pf.classList.toggle('mc-pill--on', pfc.checked);
                markDirty();
            });
            pf.appendChild(pfc);
            pf.appendChild(document.createTextNode('Nur Ausstattungsliste '));
            const inf1 = document.createElement('span');
            inf1.className = 'mc-info';
            inf1.textContent = '?';
            inf1.title = pf.title;
            pf.appendChild(inf1);

            const pc = document.createElement('label');
            pc.className = 'mc-pill' + (item.compound ? ' mc-pill--on' : '');
            pc.title = 'Treffer auch mitten im Wort erlauben (z.B. „heizung" findet „Standheizung")';
            const pcc = document.createElement('input');
            pcc.type = 'checkbox';
            pcc.checked = item.compound === true;
            pcc.addEventListener('change', () => {
                item.compound = pcc.checked;
                pc.classList.toggle('mc-pill--on', pcc.checked);
                markDirty();
            });
            pc.appendChild(pcc);
            pc.appendChild(document.createTextNode('Wortteil-Suche '));
            const inf2 = document.createElement('span');
            inf2.className = 'mc-info';
            inf2.textContent = '?';
            inf2.title = pc.title;
            pc.appendChild(inf2);

            rowTop.appendChild(pf);
            rowTop.appendChild(pc);

            const expandBtn = document.createElement('button');
            expandBtn.type = 'button';
            expandBtn.className = 'mc-btn mc-btn--ghost mc-card__expand';
            expandBtn.setAttribute('aria-controls', panelId);
            const expandIcon = document.createElement('span');
            expandIcon.className = 'mc-card__expand-icon';
            expandIcon.setAttribute('aria-hidden', 'true');
            expandIcon.textContent = '▾';
            const expandLabelWrap = document.createElement('span');
            expandLabelWrap.className = 'mc-card__expand-label-wrap';
            const expandMainLabel = document.createElement('span');
            expandMainLabel.className = 'mc-card__expand-main';
            expandMainLabel.setAttribute('aria-hidden', 'true');
            expandLabelWrap.appendChild(expandMainLabel);
            expandBtn.appendChild(expandIcon);
            expandBtn.appendChild(expandLabelWrap);
            rowTop.appendChild(expandBtn);

            card.appendChild(rowTop);

            const adv = document.createElement('div');
            adv.id = panelId;
            adv.className = 'mc-advanced' + (expandedAusstattungIndex !== null && expandedAusstattungIndex === index ? ' mc-advanced--open' : '');
            function updateExpandButton() {
                const isOpen = expandedAusstattungIndex !== null && expandedAusstattungIndex === index;
                const n = Array.isArray(item.begriffe) ? item.begriffe.length : 0;
                const v = Array.isArray(item.verboten) ? item.verboten.length : 0;
                const begriffeW = n === 1 ? 'Begriff' : 'Begriffe';
                const verboteW = v === 1 ? 'Verbot' : 'Verbote';
                expandBtn.setAttribute('aria-expanded', String(isOpen));
                expandMainLabel.textContent = 'Details [' + n + ']';
                expandBtn.title = 'Details anzeigen / verbergen — ' + n + ' ' + begriffeW + ', ' + v + ' ' + verboteW;
                expandBtn.setAttribute('aria-label',
                    (isOpen
                        ? 'Details-Bereich verbergen. Blendet die Felder für Suchbegriffe und verbotene Wörter aus.'
                        : 'Details-Bereich anzeigen. Öffnet die Felder zum Bearbeiten von Suchbegriffen und verbotenen Wörtern.') +
                    ' Aktuell ' + n + ' ' + begriffeW + ' und ' + v + ' ' + verboteW + '.');
            }
            function toggleAdvanced() {
                if (expandedAusstattungIndex === index) expandedAusstattungIndex = null;
                else expandedAusstattungIndex = index;
                applyAusAccordionStateToAusCards();
            }
            updateExpandButton();
            expandBtn.addEventListener('click', e => {
                e.stopPropagation();
                toggleAdvanced();
            });
            const lb1 = document.createElement('div');
            lb1.className = 'mc-label-sm';
            lb1.textContent = 'Begriffe (Komma-getrennt)';
            const txtBegriffe = document.createElement('textarea');
            txtBegriffe.className = 'mc-textarea';
            txtBegriffe.rows = 3;
            txtBegriffe.value = (item.begriffe || []).join(', ');
            txtBegriffe.addEventListener('input', () => {
                item.begriffe = txtBegriffe.value.split(',').map(s => s.trim()).filter(Boolean);
                markDirty();
                refreshValidationUI();
                updateExpandButton();
            });
            const lb2 = document.createElement('div');
            lb2.className = 'mc-label-sm';
            lb2.textContent = 'Verbotene Wörter';
            const txtVerboten = document.createElement('textarea');
            txtVerboten.className = 'mc-textarea';
            txtVerboten.rows = 2;
            txtVerboten.value = (item.verboten || []).join(', ');
            txtVerboten.addEventListener('input', () => {
                item.verboten = txtVerboten.value.split(',').map(s => s.trim()).filter(Boolean);
                markDirty();
                updateExpandButton();
            });
            const btnLoeschen = mkBtn('ghost', 'Löschen', () => {
                pushUndo({ kind: 'ausstattung', data: snapshotAus() });
                const ix = parseInt(card.dataset.cfgIndex, 10);
                aktuelleAusstattungsKonfig.splice(ix, 1);
                if (expandedAusstattungIndex !== null) {
                    if (expandedAusstattungIndex === ix) expandedAusstattungIndex = null;
                    else if (expandedAusstattungIndex > ix) expandedAusstattungIndex--;
                }
                markDirty();
                renderAusstattung();
                showToast('Eintrag entfernt', 'success');
            });
            btnLoeschen.style.alignSelf = 'flex-end';

            adv.appendChild(lb1);
            adv.appendChild(txtBegriffe);
            adv.appendChild(lb2);
            adv.appendChild(txtVerboten);
            const lbW = document.createElement('div');
            lbW.className = 'mc-label-sm';
            lbW.textContent = 'Preisgewicht (Punkte für die Preisbewertung)';
            adv.appendChild(lbW);
            adv.appendChild(mkPreisGewichtEditor(item));
            adv.appendChild(btnLoeschen);
            card.appendChild(adv);

            if (dragOn) setupListDragReorder({
                container: ausstattungContainer,
                handle: card.querySelector('.mc-drag-handle'),
                card,
                indexAttr: 'data-cfg-index',
                getFromIndex: () => parseInt(card.dataset.cfgIndex, 10),
                isEnabled: () => ausDragEnabledForSection(section),
                getSection: c => c.dataset.dragSection || 'rest',
                canDropInSection: (fromSec, toSec) => {
                    if (isPopupManualScope('ausstattung')) return true;
                    return fromSec === toSec;
                },
                onDrop: (from, to) => {
                    if (from === to) return;
                    pushUndo({ kind: 'ausstattung', data: snapshotAus() });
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
        const section = dragSection || 'rest';
        const dragOn = ausDragEnabledForSection(section);
        const handle = dragOn ? mkDragHandle(true) : null;
        const toggleEl = mkToggle(item.aktiv === true, v => {
            item.aktiv = v;
            markDirty();
            renderAusstattung();
            refreshValidationUI();
        });
        const tw = document.createElement('div');
        tw.className = 'mc-toggle-wrap';
        tw.appendChild(toggleEl);
        const favBtn = mkFavBtn(item, () => renderAusstattung());
        const dot = document.createElement('span');
        dot.className = 'mc-config-split__color-dot';
        dot.style.background = normalizeHexColor(item.farbe || '');
        const badges = [];
        if (item.nurInFeatures) badges.push('Ausstattung');
        if (item.compound) badges.push('Wortteil');
        const vCount = Array.isArray(item.verboten) ? item.verboten.length : 0;
        if (vCount) badges.push(vCount + ' verboten');
        // Inaktive Einträge zählen in der Bewertung nicht — dann auch kein ⚖.
        const wEff = item.aktiv ? wirksamesPreisGewicht(item) : 0;
        if (wEff > 0) badges.push('⚖ ' + fmtGewicht(wEff));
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
            label: (item.anzeige || '').trim() || '(ohne Anzeige)',
            title: item.anzeige || '',
            badges,
            warn: errs.length ? errs.join(' · ') : null,
            onSelect: () => selectAusIndex(index, true)
        });
        row.dataset.cfgIndex = String(index);
        row.dataset.dragSection = section;
        if (dragOn && handle) setupListDragReorder({
            container: ausSplit.list,
            handle,
            card: row,
            indexAttr: 'data-cfg-index',
            getFromIndex: () => parseInt(row.dataset.cfgIndex, 10),
            isEnabled: () => ausDragEnabledForSection(section),
            getSection: c => c.dataset.dragSection || 'rest',
            canDropInSection: (fromSec, toSec) => {
                if (isPopupManualScope('ausstattung')) return true;
                return fromSec === toSec;
            },
            onDrop: (from, to) => {
                if (from === to) return;
                pushUndo({ kind: 'ausstattung', data: snapshotAus() });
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
        const manualFull = isPopupManualScope('ausstattung');
        const manualFavOnly = isPopupManualScope('ausstattungFavorites') && !manualFull;
        const sortKey = columnSortLockedForAus() ? 'config' : ausSort.key;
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
        return { vis, sortedFav, sortedRest, favVis: vis.filter(i => aktuelleAusstattungsKonfig[i].favorit === true).length };
    }

    function renderAusstattungSplitListOnly() {
        if (!useConfigSplitView()) return;
        const sel = selectedAusIndex;
        ausSplit.list.innerHTML = '';
        const { vis, sortedFav, sortedRest, favVis } = getSortedAusVisibleIndices();
        if (!vis.length) return;
        function renderBlock(indices, heading, dragSection) {
            if (!indices.length) return;
            if (heading) ausSplit.list.appendChild(mkSectionHead(heading));
            indices.forEach(idx => appendAusListRow(idx, dragSection));
        }
        if (sortedFav.length && sortedRest.length) {
            renderBlock(sortedFav, 'Favoriten', 'fav');
            ausSplit.list.appendChild(mkSectionDivider());
            renderBlock(sortedRest, 'Weitere Einträge', 'rest');
        } else if (sortedFav.length) {
            renderBlock(sortedFav, favVis < vis.length ? 'Favoriten' : null, 'fav');
        } else {
            renderBlock(sortedRest, null, 'rest');
        }
        if (sel !== null) {
            ausSplit.list.querySelectorAll('.mc-config-split__list-item').forEach(el => {
                el.classList.toggle('mc-config-split__list-item--selected', parseInt(el.dataset.cfgIndex, 10) === sel);
            });
        }
    }

    function renderAusstattungSplit() {
        sanitizeSelectedAusIndex();
        ausSplit.list.innerHTML = '';
        const { a, t } = countAusaktiv();
        ausTb.setDensity(t);
        const { vis, sortedFav, sortedRest, favVis } = getSortedAusVisibleIndices();
        ausMetaStats.textContent = vis.length + ' sichtbar · ' + a + ' von ' + t + ' aktiv · ' + favVis + ' Favoriten';
        ausMetaHint.textContent = listOrderMetaHint('aus');
        syncSplitToolbarVisibility();
        if (aktuelleAusstattungsKonfig.length === 0) {
            ausSplit.list.appendChild(mkEmptyState('Noch keine Einträge.'));
            fillEditorPlaceholder(ausSplit.editor);
            updateTabBadges();
            refreshValidationUI();
            return;
        }
        if (vis.length === 0) {
            ausSplit.list.appendChild(mkEmptyState('Keine Treffer für den aktuellen Filter.'));
            fillEditorPlaceholder(ausSplit.editor);
            updateTabBadges();
            refreshValidationUI();
            return;
        }
        function renderBlock(indices, heading, dragSection) {
            if (!indices.length) return;
            if (heading) ausSplit.list.appendChild(mkSectionHead(heading));
            indices.forEach(idx => appendAusListRow(idx, dragSection));
        }
        if (sortedFav.length && sortedRest.length) {
            renderBlock(sortedFav, 'Favoriten', 'fav');
            ausSplit.list.appendChild(mkSectionDivider());
            renderBlock(sortedRest, 'Weitere Einträge', 'rest');
        } else if (sortedFav.length) {
            renderBlock(sortedFav, favVis < vis.length ? 'Favoriten' : null, 'fav');
        } else {
            renderBlock(sortedRest, null, 'rest');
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
        ausstattungContainer.innerHTML = '';
        const { a, t } = countAusaktiv();
        ausTb.setDensity(t);
        const vis = getVisibleAusIndices();
        const favVis = vis.filter(i => aktuelleAusstattungsKonfig[i].favorit === true).length;
        ausMetaStats.textContent = vis.length + ' sichtbar · ' + a + ' von ' + t + ' aktiv · ' + favVis + ' Favoriten';
        ausMetaHint.textContent = listOrderMetaHint('aus');
        if (aktuelleAusstattungsKonfig.length === 0) {
            ausstattungContainer.appendChild(mkEmptyState('Noch keine Einträge.'));
            updateTabBadges();
            refreshValidationUI();
            return;
        }
        if (vis.length === 0) {
            ausstattungContainer.appendChild(mkEmptyState('Keine Treffer für den aktuellen Filter.'));
            updateTabBadges();
            refreshValidationUI();
            return;
        }

        const colHeader = mkAusColumnSortHeader();
        if (columnSortLockedForAus()) colHeader.classList.add('mc-col-sort-header--disabled');
        ausstattungContainer.appendChild(colHeader);

        const { sortedFav, sortedRest } = getSortedAusVisibleIndices();
        colHeader._syncColSort();

        function renderAusBlock(indices, heading, dragSection) {
            if (!indices.length) return;
            if (heading) ausstattungContainer.appendChild(mkSectionHead(heading));
            indices.forEach(idx => appendAusstattungCard(idx, dragSection));
        }

        if (sortedFav.length && sortedRest.length) {
            renderAusBlock(sortedFav, 'Favoriten', 'fav');
            ausstattungContainer.appendChild(mkSectionDivider());
            renderAusBlock(sortedRest, 'Weitere Einträge', 'rest');
        } else if (sortedFav.length) {
            renderAusBlock(sortedFav, favVis < vis.length ? 'Favoriten' : null, 'fav');
        } else {
            renderAusBlock(sortedRest, null, 'rest');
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

    /** --- Tech --- */
    const techTb = buildListToolbar({
        searchPlaceholder: 'Suche (Begriff)…',
        onSearch: () => { renderTechData(); },
        bulk: { onAll: flag => bulkTechAlle(flag) },
        onNeu: () => {
            aktuelleTechKonfigurationen.push({ begriff: '', aktiv: true });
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
        { key: 'begriff', dir: 'asc', label: 'Begriff A–Z' },
        { key: 'begriff', dir: 'desc', label: 'Begriff Z–A' },
        { key: 'aktiv', dir: 'desc', label: 'Aktiv zuerst' }
    ], false, () => renderTechData());
    const techMetaRow = techToolbar.querySelector('.mc-toolbar__row--meta');
    if (techMetaRow) techMetaRow.insertBefore(techSortDropdown, techMetaRow.firstChild);
    footerResetHandlers[1] = async () => {
        const ok = await confirmAsync('Tech-Konfiguration auf Defaults zurücksetzen? Aktueller Stand wird vorher gesichert.');
        if (!ok) return;
        pushUndo({ kind: 'tech', data: snapshotTech() });
        speichereConfig(STORAGE_KEYS.backupPrefix + Date.now() + '_techconfig', aktuelleTechKonfigurationen);
        aktuelleTechKonfigurationen = JSON.parse(JSON.stringify(techDataKonfigurationenDefault));
        markDirty();
        renderTechData();
        showToast('Tech-Daten auf Standard zurückgesetzt', 'success');
    };

    const techContainer = document.createElement('div');
    techContainer.className = 'mc-tech-list-scroll mc-config-classic-root';
    const techSplitShell = mkConfigSplitShell('tech');
    techSplitShell.root.hidden = true;
    const techSplit = techSplitShell;
    // Vorschläge aus dem geöffneten Inserat: Klick legt das Feld mit exaktem Label an.
    const techSuggest = document.createElement('div');
    techSuggest.className = 'mc-tech-suggest';
    function renderTechSuggestions() {
        techSuggest.innerHTML = '';
        const vorhanden = new Set(aktuelleTechKonfigurationen.map(t => (t.begriff || '').trim().toLowerCase()));
        const felder = verfuegbareTechFelder().filter(f => !vorhanden.has(f.label.toLowerCase()));
        if (!felder.length) {
            techSuggest.hidden = true;
            return;
        }
        techSuggest.hidden = false;
        const lab = document.createElement('span');
        lab.className = 'mc-tech-suggest__label';
        lab.textContent = 'Auf diesem Inserat verfügbar:';
        techSuggest.appendChild(lab);
        felder.forEach(f => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'mc-pr-weight-chip mc-tech-suggest__chip';
            b.textContent = '+ ' + f.label;
            if (f.value) b.title = f.label + ': ' + f.value;
            b.addEventListener('click', () => {
                pushUndo({ kind: 'tech', data: snapshotTech() });
                aktuelleTechKonfigurationen.push({ begriff: f.label, aktiv: true });
                selectedTechIndex = aktuelleTechKonfigurationen.length - 1;
                markDirty();
                renderTechData();
                showToast('„' + f.label + '“ hinzugefügt', 'success');
            });
            techSuggest.appendChild(b);
        });
    }
    panelTech.appendChild(techToolbar);
    panelTech.appendChild(techSuggest);
    panelTech.appendChild(techContainer);
    panelTech.appendChild(techSplit.root);
    installKonfigTabHelp('tech', 'mc-konfig-help-tech', 'Hilfe zum Tab Tech-Daten', 'Hilfe zu Tech-Daten', techTb.searchRow, null, panelTech, techContainer);

    function techCompareValue(item, idx, key) {
        switch (key) {
            case 'begriff': return (item.begriff || '').trim();
            case 'aktiv': return item.aktiv === true;
            case 'config':
            default: return idx;
        }
    }

    function mkTechColumnSortHeader() {
        return mkColumnSortHeader('mc-col-sort-header--tech', [
            { spacer: 'mc-col-sort-inert' },
            { key: 'aktiv', label: 'Aktiv' },
            { key: 'begriff', label: 'Begriff', left: true },
            { spacer: 'mc-col-sort-spacer--del' }
        ], () => techSort, s => { techSort = s; }, () => { renderTechData(); }, 'mc-tech-grid');
    }

    function techSichtbar(item) {
        const f = techSearch._input.value.trim().toLowerCase();
        if (!f) return true;
        return String(item.begriff || '').toLowerCase().includes(f);
    }

    function getVisibleTechIndices() {
        const ix = [];
        aktuelleTechKonfigurationen.forEach((item, idx) => {
            if (techSichtbar(item)) ix.push(idx);
        });
        return ix;
    }

    function bulkTechAlle(flag) {
        pushUndo({ kind: 'tech', data: snapshotTech() });
        aktuelleTechKonfigurationen.forEach(i => { i.aktiv = flag; });
        markDirty();
        renderTechData();
        showToast('Alle Tech-Zeilen ' + (flag ? 'aktiviert' : 'deaktiviert'), 'success');
    }

    function cardIssuesTech(item) {
        const errs = [];
        if (!String(item.begriff || '').trim()) errs.push('Begriff fehlt');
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
            techSplit.list.querySelectorAll('.mc-config-split__list-item').forEach(el => {
                el.classList.toggle('mc-config-split__list-item--selected', parseInt(el.dataset.techIndex, 10) === idx);
            });
        }
    }

    function fillTechEditor(idx) {
        const editor = techSplit.editor;
        editor.innerHTML = '';
        if (idx === null || !aktuelleTechKonfigurationen[idx]) {
            fillEditorPlaceholder(editor);
            return;
        }
        const item = aktuelleTechKonfigurationen[idx];
        const title = document.createElement('div');
        title.className = 'mc-config-split__editor-title';
        title.textContent = (item.begriff || '').trim() || 'Neuer Tech-Eintrag';
        editor.appendChild(title);
        const fields = document.createElement('div');
        fields.className = 'mc-config-split__editor-fields';
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'mc-input';
        inp.value = item.begriff || '';
        inp.placeholder = 'z. B. Fahrzeugzustand';
        inp.addEventListener('input', () => {
            item.begriff = inp.value;
            title.textContent = (item.begriff || '').trim() || 'Neuer Tech-Eintrag';
            markDirty();
            refreshValidationUI();
            renderTechSplitListOnly();
        });
        fields.appendChild(mkConfigSplitEditorField('Begriff (exakt wie mobile.de dt-Label)', inp));
        editor.appendChild(fields);

        const footer = mkConfigSplitEditorFooter();
        // „Aktiv“ schaltet der Schalter in der Liste — hier nicht doppelt.

        const actions = mkConfigSplitEditorActions();
        actions.appendChild(mkBtn('del', 'Löschen', async () => {
            const ok = await confirmAsync('Tech-Eintrag löschen?');
            if (!ok) return;
            pushUndo({ kind: 'tech', data: snapshotTech() });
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
        const toggleEl = mkToggle(item.aktiv === true, v => {
            item.aktiv = v;
            markDirty();
            renderTechData();
            refreshValidationUI();
        });
        const tw = document.createElement('div');
        tw.className = 'mc-toggle-wrap';
        tw.appendChild(toggleEl);
        const errs = cardIssuesTech(item);
        const row = mkSplitListItem({
            index,
            selected: selectedTechIndex === index,
            inactive: !item.aktiv,
            handle,
            toggleWrap: tw,
            label: (item.begriff || '').trim() || '(ohne Begriff)',
            title: item.begriff || '',
            warn: errs.length ? errs.join(' · ') : null,
            onSelect: () => selectTechIndex(index, true)
        });
        row.dataset.techIndex = String(index);
        setupListDragReorder({
            container: techSplit.list,
            handle,
            card: row,
            indexAttr: 'data-tech-index',
            getFromIndex: () => parseInt(row.dataset.techIndex, 10),
            isEnabled: techDragEnabled,
            onDrop: (from, to) => {
                if (from === to) return;
                pushUndo({ kind: 'tech', data: snapshotTech() });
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
        const techSortKey = columnSortLockedForTech() ? 'config' : techSort.key;
        return isPopupManualScope('tech')
            ? orderIndicesByArrayPosition(vis)
            : sortIndices(vis, aktuelleTechKonfigurationen, techSortKey, techSort.dir, techCompareValue);
    }

    function renderTechSplitListOnly() {
        if (!useConfigSplitView()) return;
        const sel = selectedTechIndex;
        techSplit.list.innerHTML = '';
        getSortedTechVisibleIndices().forEach(idx => appendTechListRow(idx));
        if (sel !== null) {
            techSplit.list.querySelectorAll('.mc-config-split__list-item').forEach(el => {
                el.classList.toggle('mc-config-split__list-item--selected', parseInt(el.dataset.techIndex, 10) === sel);
            });
        }
    }

    function renderTechDataSplit() {
        sanitizeSelectedTechIndex();
        techSplit.list.innerHTML = '';
        const total = aktuelleTechKonfigurationen.length;
        techTb.setDensity(total);
        const vis = getVisibleTechIndices();
        const act = aktuelleTechKonfigurationen.filter(t => t.aktiv).length;
        techMetaStats.textContent = vis.length + ' von ' + total + ' sichtbar · ' + act + ' aktiv';
        renderTechSuggestions();
        techMetaHint.textContent = listOrderMetaHint('tech');
        techSortDropdown.querySelector('select').disabled = columnSortLockedForTech();
        if (aktuelleTechKonfigurationen.length === 0) {
            techSplit.list.appendChild(mkEmptyState('Keine Tech-Parameter.'));
            fillEditorPlaceholder(techSplit.editor);
            updateTabBadges();
            refreshValidationUI();
            return;
        }
        if (!vis.length) {
            techSplit.list.appendChild(mkEmptyState('Keine Treffer.'));
            fillEditorPlaceholder(techSplit.editor);
            updateTabBadges();
            refreshValidationUI();
            return;
        }
        const sortedVis = getSortedTechVisibleIndices();
        sortedVis.forEach(index => appendTechListRow(index));
        if (selectedTechIndex === null || !vis.includes(selectedTechIndex)) {
            selectedTechIndex = vis[0];
        }
        fillTechEditor(selectedTechIndex);
        selectTechIndex(selectedTechIndex, false);
        updateTabBadges();
        refreshValidationUI();
    }

    /**
     * Ein `container.innerHTML = ''` räumt nur den eigenen Container auf. Beim
     * Wechsel zwischen Classic- und Split-Ansicht (oder zwischen den Tabs)
     * bleibt ein abgebrochener Drag-Placeholder im anderen Container stehen,
     * deshalb dokumentweit aufräumen.
     */
    function purgeListDragArtifacts() {
        document.querySelectorAll('.mc-drop-placeholder').forEach(el => el.remove());
        document.querySelectorAll('.mc-card--drop-target').forEach(el =>
            el.classList.remove('mc-card--drop-target'));
    }

    function renderTechDataClassic() {
        purgeListDragArtifacts();
        techContainer.innerHTML = '';
        const total = aktuelleTechKonfigurationen.length;
        techTb.setDensity(total);
        const vis = getVisibleTechIndices();
        const act = aktuelleTechKonfigurationen.filter(t => t.aktiv).length;
        const sortedVis = getSortedTechVisibleIndices();
        techMetaStats.textContent = vis.length + ' von ' + total + ' sichtbar · ' + act + ' aktiv';
        renderTechSuggestions();
        techMetaHint.textContent = listOrderMetaHint('tech');

        if (aktuelleTechKonfigurationen.length === 0) {
            techContainer.appendChild(mkEmptyState('Keine Tech-Parameter.'));
            updateTabBadges();
            refreshValidationUI();
            return;
        }
        if (!vis.length) {
            techContainer.appendChild(mkEmptyState('Keine Treffer.'));
            updateTabBadges();
            refreshValidationUI();
            return;
        }

        const techColHeader = mkTechColumnSortHeader();
        if (columnSortLockedForTech()) techColHeader.classList.add('mc-col-sort-header--disabled');
        techContainer.appendChild(techColHeader);
        techColHeader._syncColSort();

        sortedVis.forEach(index => {
            const item = aktuelleTechKonfigurationen[index];
            if (!item) return;
            const card = document.createElement('div');
            card.className = 'mc-card';
            card.dataset.techIndex = String(index);

            const te = cardIssuesTech(item);
            if (te.length) {
                card.classList.add('mc-card--invalid');
                const er = document.createElement('p');
                er.className = 'mc-card__err';
                er.textContent = te.join(' · ');
                card.appendChild(er);
            }

            const row = document.createElement('div');
            row.className = 'mc-card__main-row mc-card__main-row--tech mc-tech-grid';
            const handle = mkDragHandle(techDragEnabled());

            const toggleEl = mkToggle(item.aktiv === true, v => {
                item.aktiv = v;
                markDirty();
                renderTechData();
                refreshValidationUI();
            });
            const tw = document.createElement('div');
            tw.className = 'mc-toggle-wrap';
            tw.appendChild(toggleEl);

            const input = document.createElement('input');
            input.type = 'text';
            input.className = 'mc-input';
            input.style.flex = '1';
            input.value = item.begriff || '';
            input.placeholder = 'z. B. Fahrzeugzustand';
            input.addEventListener('input', () => {
                item.begriff = input.value;
                markDirty();
                refreshValidationUI();
            });

            row.appendChild(handle);
            row.appendChild(tw);

            const mid = document.createElement('div');
            mid.style.flex = '1';
            mid.style.minWidth = '0';
            mid.appendChild(input);
            row.appendChild(mid);

            const btnDel = mkBtn('ghost', 'Löschen', () => {
                pushUndo({ kind: 'tech', data: snapshotTech() });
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
                indexAttr: 'data-tech-index',
                getFromIndex: () => parseInt(card.dataset.techIndex, 10),
                isEnabled: techDragEnabled,
                onDrop: (from, to) => {
                    if (from === to) return;
                    pushUndo({ kind: 'tech', data: snapshotTech() });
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

    /** --- Merge --- */
    const mergeTb = buildListToolbar({
        searchPlaceholder: 'Suche nach Basis…',
        onSearch: () => { renderMergeConfig(); },
        filters: [
            { label: 'nur aktive', title: 'Nur aktive Merge-Gruppen anzeigen' }
        ],
        bulk: { onAll: flag => bulkMergeAlle(flag) },
        onNeu: () => {
            aktuelleMergeGruppen.push({ basis: '', order: [], aktiv: true });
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
        { key: 'basis', dir: 'asc', label: 'Basis A–Z' },
        { key: 'basis', dir: 'desc', label: 'Basis Z–A' },
        { key: 'aktiv', dir: 'desc', label: 'Aktiv zuerst' },
        { key: 'orderCount', dir: 'desc', label: 'Meiste Modifier' }
    ], false, () => renderMergeConfig());
    const mergeMetaRow = mergeToolbar.querySelector('.mc-toolbar__row--meta');
    if (mergeMetaRow) mergeMetaRow.insertBefore(mergeSortDropdown, mergeMetaRow.firstChild);
    footerResetHandlers[2] = async () => {
        const ok = await confirmAsync('Merge-Gruppen auf Defaults zurücksetzen? Aktueller Stand wird vorher gesichert.');
        if (!ok) return;
        pushUndo({ kind: 'merge', data: snapshotMerge() });
        speichereConfig(STORAGE_KEYS.backupPrefix + Date.now() + '_mergeGruppen', aktuelleMergeGruppen);
        aktuelleMergeGruppen = JSON.parse(JSON.stringify(mergeGruppenConfigDefault));
        markDirty();
        renderMergeConfig();
        showToast('Merge-Gruppen auf Standard zurückgesetzt', 'success');
    };

    const mergeContainer = document.createElement('div');
    mergeContainer.className = 'mc-merge-list-scroll mc-config-classic-root';
    const mergeSplitShell = mkConfigSplitShell('merge');
    mergeSplitShell.root.hidden = true;
    const mergeSplit = mergeSplitShell;
    panelMerge.appendChild(mergeToolbar);
    panelMerge.appendChild(mergeContainer);
    panelMerge.appendChild(mergeSplit.root);
    installKonfigTabHelp('merge', 'mc-konfig-help-merge', 'Hilfe zum Tab Merge-Gruppen', 'Hilfe zu Merge-Gruppen', mergeTb.searchRow, null, panelMerge, mergeContainer);

    function mergeCompareValue(group, idx, key) {
        switch (key) {
            case 'basis': return (group.basis || '').trim();
            case 'aktiv': return group.aktiv !== false;
            case 'orderCount': return Array.isArray(group.order) ? group.order.length : 0;
            case 'config':
            default: return idx;
        }
    }

    function mkMergeColumnSortHeader() {
        return mkColumnSortHeader('mc-col-sort-header--merge', [
            { key: 'aktiv', label: 'Aktiv' },
            { key: 'basis', label: 'Basis', left: true },
            { key: 'orderCount', label: 'Modifier', title: 'Anzahl Modifizierer' },
            { spacer: 'mc-col-sort-spacer--del' }
        ], () => mergeSort, s => { mergeSort = s; }, () => { renderMergeConfig(); }, 'mc-merge-grid');
    }

    function mergeSichtbar(g) {
        if (mergeOnlyCb.checked && g.aktiv === false) return false;
        const f = mergeSearch._input.value.trim().toLowerCase();
        if (!f) return true;
        if ((g.basis || '').toLowerCase().includes(f)) return true;
        if ((g.order || []).some(o => String(o).toLowerCase().includes(f))) return true;
        return false;
    }

    function getVisibleMergeIndices() {
        const ix = [];
        aktuelleMergeGruppen.forEach((g, idx) => {
            if (mergeSichtbar(g)) ix.push(idx);
        });
        return ix;
    }

    function bulkMergeAlle(flag) {
        pushUndo({ kind: 'merge', data: snapshotMerge() });
        aktuelleMergeGruppen.forEach(g => { g.aktiv = flag; });
        markDirty();
        renderMergeConfig();
        showToast('Alle Merge-Gruppen ' + (flag ? 'aktiviert' : 'deaktiviert'), 'success');
    }

    function cardIssuesMerge(g) {
        const errs = [];
        if (!(g.basis || '').trim()) errs.push('Basis fehlt');
        if (!Array.isArray(g.order) || !g.order.length) errs.push('Reihenfolge leer');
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
            mergeSplit.list.querySelectorAll('.mc-config-split__list-item').forEach(el => {
                el.classList.toggle('mc-config-split__list-item--selected', parseInt(el.dataset.mergeIndex, 10) === idx);
            });
        }
    }

    function fillMergeEditor(idx) {
        const editor = mergeSplit.editor;
        editor.innerHTML = '';
        if (idx === null || !aktuelleMergeGruppen[idx]) {
            fillEditorPlaceholder(editor);
            return;
        }
        const group = aktuelleMergeGruppen[idx];
        const title = document.createElement('div');
        title.className = 'mc-config-split__editor-title';
        title.textContent = (group.basis || '').trim() || 'Neue Merge-Gruppe';
        editor.appendChild(title);
        const fields = document.createElement('div');
        fields.className = 'mc-config-split__editor-fields';
        const inpB = document.createElement('input');
        inpB.type = 'text';
        inpB.className = 'mc-input';
        inpB.value = group.basis || '';
        inpB.placeholder = 'Basis, z. B. außenspiegel';
        inpB.addEventListener('input', () => {
            group.basis = inpB.value;
            title.textContent = (group.basis || '').trim() || 'Neue Merge-Gruppe';
            markDirty();
            refreshValidationUI();
            renderMergeSplitListOnly();
        });
        fields.appendChild(mkConfigSplitEditorField('Basis', inpB));
        if (!Array.isArray(group.order)) group.order = [];
        // Kandidaten = aktive Ausstattungs-Einträge mit dieser Basis; pro Render neu,
        // damit Basis-Änderungen sofort greifen.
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
            const textEl = chip.querySelector('.mc-chip__text');
            if (st.state === 'ok') {
                chip.classList.add('mc-chip--hit');
                if (textEl) textEl.title = 'Trifft: ' + st.hits.map(h => h.anzeige).join(', ') + ' · Klicken zum Bearbeiten';
            } else if (st.state === 'shadowed') {
                chip.classList.add('mc-chip--shadowed');
                const by = st.shadowedBy.map(j => '„' + group.order[j] + '“').join(', ');
                if (textEl) textEl.title = 'Überflüssig: wird schon von ' + by + ' abgedeckt';
            } else {
                chip.classList.add('mc-chip--unmatched');
                if (textEl) textEl.title = 'Trifft keinen aktiven Eintrag im Reiter Ausstattung';
            }
        }
        const chipO = mkChipInput(group.order, {
            sortable: true,
            placeholder: 'Eigener Begriff…',
            decorateChip: decorateMergeChip,
            onChange: arr => {
                group.order = arr;
                recompute();
                syncMergeAssist();
                syncMergePreview();
                markDirty();
                refreshValidationUI();
                renderMergeSplitListOnly();
            }
        });

        // Vorschläge + Status unter den Chips.
        const assist = document.createElement('div');
        assist.className = 'mc-merge-assist';
        function syncMergeAssist() {
            assist.innerHTML = '';
            // Chips neu zeichnen, damit die Markierungen zur neuen Analyse passen.
            chipO.refresh();
            const basisLeer = !(group.basis || '').trim();
            if (basisLeer) {
                assist.hidden = true;
                return;
            }
            assist.hidden = false;
            if (!candidates.length) {
                const p = document.createElement('div');
                p.className = 'mc-merge-assist__status mc-merge-assist__status--warn';
                p.textContent = 'Kein aktiver Eintrag im Reiter Ausstattung beginnt mit dieser Basis — die Gruppe greift dann nur bei automatisch erkannten Treffern.';
                assist.appendChild(p);
                return;
            }
            if (analysis.uncovered.length) {
                const row = document.createElement('div');
                row.className = 'mc-tech-suggest mc-merge-assist__suggest';
                const lab = document.createElement('span');
                lab.className = 'mc-tech-suggest__label';
                lab.textContent = 'Aus Ausstattung:';
                row.appendChild(lab);
                analysis.uncovered.forEach(c => {
                    const b = document.createElement('button');
                    b.type = 'button';
                    b.className = 'mc-pr-weight-chip mc-tech-suggest__chip';
                    b.textContent = '+ ' + c.modifier;
                    b.title = c.anzeige;
                    b.addEventListener('click', () => chipO.addTokens([c.modifier]));
                    row.appendChild(b);
                });
                if (analysis.uncovered.length > 1) {
                    row.appendChild(mkBtn('ghost', 'Alle übernehmen', () => {
                        chipO.addTokens(analysis.uncovered.map(c => c.modifier));
                    }));
                }
                assist.appendChild(row);
            }
            const unwirksam = [];
            analysis.chips.forEach((c, i) => { if (c.state !== 'ok') unwirksam.push(i); });
            const status = document.createElement('div');
            status.className = 'mc-merge-assist__status' + (unwirksam.length ? ' mc-merge-assist__status--warn' : '');
            const nSortiert = candidates.length - analysis.uncovered.length;
            const txt = document.createElement('span');
            txt.textContent = nSortiert + ' von ' + candidates.length + ' Ausstattungs-Einträgen einsortiert'
                + (unwirksam.length ? ' · ' + unwirksam.length + ' Chip' + (unwirksam.length === 1 ? '' : 's') + ' ohne Wirkung' : '')
                + ' · Chips am ⠿ ziehen zum Sortieren';
            status.appendChild(txt);
            if (unwirksam.length) {
                status.appendChild(mkBtn('ghost', 'Unwirksame entfernen', () => chipO.removeIndices(unwirksam)));
            }
            assist.appendChild(status);
        }
        const orderWrap = document.createElement('div');
        orderWrap.className = 'mc-merge-order';
        orderWrap.appendChild(chipO.wrap);
        orderWrap.appendChild(assist);
        fields.appendChild(mkConfigSplitEditorField('Modifier-Reihenfolge', orderWrap));
        // Vorschau, was die Gruppe auf der Fahrzeugseite bewirkt.
        const preview = document.createElement('div');
        preview.className = 'mc-merge-preview';
        function syncMergePreview() {
            preview.innerHTML = '';
            const real = mergePreviewFromCandidates(group, candidates);
            const pv = real || mergePreviewText(group);
            if (!pv) {
                preview.textContent = 'Mindestens zwei Modifier eintragen, dann erscheint hier ein Beispiel.';
                return;
            }
            const from = document.createElement('div');
            from.className = 'mc-merge-preview__from';
            from.textContent = pv.from.join('  ·  ');
            const arrow = document.createElement('div');
            arrow.className = 'mc-merge-preview__arrow';
            arrow.textContent = '↓ wird auf der Fahrzeugseite zu';
            const to = document.createElement('div');
            to.className = 'mc-merge-preview__to';
            to.textContent = pv.to;
            preview.appendChild(from);
            preview.appendChild(arrow);
            preview.appendChild(to);
            if (!real || real.total > real.from.length) {
                const note = document.createElement('div');
                note.className = 'mc-merge-preview__arrow';
                note.textContent = real
                    ? 'Beispiel mit ' + real.from.length + ' von ' + real.total + ' passenden Einträgen'
                    : 'Nur aus den Chips gebildet — es gibt keine zwei passenden Ausstattungs-Einträge';
                preview.appendChild(note);
            }
        }
        syncMergeAssist();
        syncMergePreview();
        inpB.addEventListener('input', () => {
            recompute();
            syncMergeAssist();
            syncMergePreview();
        });
        fields.appendChild(mkConfigSplitEditorField('Beispiel', preview));
        editor.appendChild(fields);

        const footer = mkConfigSplitEditorFooter();
        // „Aktiv“ schaltet der Schalter in der Liste — hier nicht doppelt.

        const actions = mkConfigSplitEditorActions();
        actions.appendChild(mkBtn('del', 'Löschen', async () => {
            const ok = await confirmAsync('Merge-Gruppe löschen?');
            if (!ok) return;
            pushUndo({ kind: 'merge', data: snapshotMerge() });
            aktuelleMergeGruppen.splice(idx, 1);
            if (selectedMergeIndex === idx) selectedMergeIndex = null;
            else if (selectedMergeIndex !== null && selectedMergeIndex > idx) selectedMergeIndex--;
            markDirty();
            renderMergeConfig();
            showToast('Merge-Gruppe entfernt', 'success');
        }));
        footer.appendChild(actions);
        editor.appendChild(footer);
        pinEditorHeader(editor);
    }

    function appendMergeListRow(index) {
        const group = aktuelleMergeGruppen[index];
        if (!group) return;
        const toggleEl = mkToggle(group.aktiv !== false, v => {
            group.aktiv = v;
            markDirty();
            renderMergeConfig();
            refreshValidationUI();
        });
        const tw = document.createElement('div');
        tw.className = 'mc-toggle-wrap';
        tw.appendChild(toggleEl);
        const nMod = Array.isArray(group.order) ? group.order.length : 0;
        const badges = [nMod + ' Modifier'];
        const errs = cardIssuesMerge(group);
        const row = mkSplitListItem({
            index,
            selected: selectedMergeIndex === index,
            inactive: group.aktiv === false,
            toggleWrap: tw,
            label: (group.basis || '').trim() || '(ohne Basis)',
            title: group.basis || '',
            badges,
            warn: errs.length ? errs.join(' · ') : null,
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
        mergeSplit.list.innerHTML = '';
        getSortedMergeVisibleIndices().forEach(idx => appendMergeListRow(idx));
        if (sel !== null) {
            mergeSplit.list.querySelectorAll('.mc-config-split__list-item').forEach(el => {
                el.classList.toggle('mc-config-split__list-item--selected', parseInt(el.dataset.mergeIndex, 10) === sel);
            });
        }
    }

    function mergeMetaHintText() {
        if (useConfigSplitView()) return 'Sortierung über Dropdown · Speichern nach Basis';
        return 'Spaltenköpfe sortieren die Anzeige · Speichern nach Basis';
    }

    function renderMergeConfigSplit() {
        sanitizeSelectedMergeIndex();
        mergeSplit.list.innerHTML = '';
        const total = aktuelleMergeGruppen.length;
        mergeTb.setDensity(total);
        const vis = getVisibleMergeIndices();
        const act = aktuelleMergeGruppen.filter(g => g.aktiv !== false).length;
        mergeMetaStats.textContent = vis.length + ' von ' + total + ' sichtbar · ' + act + ' aktiv';
        mergeMetaHint.textContent = mergeMetaHintText();
        if (aktuelleMergeGruppen.length === 0) {
            mergeSplit.list.appendChild(mkEmptyState('Keine Merge-Gruppen.'));
            fillEditorPlaceholder(mergeSplit.editor);
            updateTabBadges();
            refreshValidationUI();
            return;
        }
        if (!vis.length) {
            mergeSplit.list.appendChild(mkEmptyState('Keine Treffer für den aktuellen Filter.'));
            fillEditorPlaceholder(mergeSplit.editor);
            updateTabBadges();
            refreshValidationUI();
            return;
        }
        getSortedMergeVisibleIndices().forEach(index => appendMergeListRow(index));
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
        mergeContainer.innerHTML = '';
        const total = aktuelleMergeGruppen.length;
        mergeTb.setDensity(total);
        const vis = getVisibleMergeIndices();
        const act = aktuelleMergeGruppen.filter(g => g.aktiv !== false).length;
        const sortedVis = getSortedMergeVisibleIndices();
        mergeMetaStats.textContent = vis.length + ' von ' + total + ' sichtbar · ' + act + ' aktiv';
        mergeMetaHint.textContent = mergeMetaHintText();
        if (aktuelleMergeGruppen.length === 0) {
            mergeContainer.appendChild(mkEmptyState('Keine Merge-Gruppen.'));
            updateTabBadges();
            refreshValidationUI();
            return;
        }
        if (!vis.length) {
            mergeContainer.appendChild(mkEmptyState('Keine Treffer für den aktuellen Filter.'));
            updateTabBadges();
            refreshValidationUI();
            return;
        }

        const mergeColHeader = mkMergeColumnSortHeader();
        mergeContainer.appendChild(mergeColHeader);
        mergeColHeader._syncColSort();

        sortedVis.forEach(index => {
            const group = aktuelleMergeGruppen[index];
            if (!group) return;
            const card = document.createElement('div');
            card.className = 'mc-card' + (group.aktiv === false ? ' mc-card--inactive-merge' : '');

            const me = cardIssuesMerge(group);
            if (me.length) {
                card.classList.add('mc-card--invalid');
                const er = document.createElement('p');
                er.className = 'mc-card__err';
                er.textContent = me.join(' · ');
                card.appendChild(er);
            }

            const rowTop = document.createElement('div');
            rowTop.className = 'mc-card__main-row mc-card__main-row--merge mc-merge-grid';

            const toggleEl = mkToggle(group.aktiv !== false, v => {
                group.aktiv = v;
                markDirty();
                renderMergeConfig();
                refreshValidationUI();
            });
            const tw = document.createElement('div');
            tw.className = 'mc-toggle-wrap';
            tw.appendChild(toggleEl);
            rowTop.appendChild(tw);

            const inputBasis = document.createElement('input');
            inputBasis.type = 'text';
            inputBasis.className = 'mc-input';
            inputBasis.value = group.basis || '';
            inputBasis.placeholder = 'Basis, z. B. außenspiegel';
            inputBasis.title = 'Gemeinsamer Anzeige-Präfix für zusammengefasste Treffer';
            inputBasis.addEventListener('input', () => {
                group.basis = inputBasis.value;
                markDirty();
                refreshValidationUI();
            });

            const inputOrder = mkMergeModifierField(group, rowTop);

            rowTop.appendChild(inputBasis);
            rowTop.appendChild(inputOrder);

            const btnDel = mkBtn('ghost', 'Löschen', () => {
                pushUndo({ kind: 'merge', data: snapshotMerge() });
                aktuelleMergeGruppen.splice(index, 1);
                markDirty();
                renderMergeConfig();
                showToast('Merge-Gruppe entfernt', 'success');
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

    /** --- Import / Export --- */
    const iePanel = document.createElement('div');
    iePanel.className = 'mc-ie-panel';
    const ieHeader = document.createElement('div');
    ieHeader.className = 'mc-ie-header';
    const ieIntro = document.createElement('p');
    ieIntro.className = 'mc-ie-intro';
    ieIntro.innerHTML = '<strong>Backup &amp; Teilen:</strong> Konfiguration als JSON exportieren oder einspielen. '
        + 'Vor dem Import wird automatisch ein Backup angelegt — per <strong>Rückgängig</strong> im Footer wiederherstellbar. '
        + 'Schema <strong>v' + SCHEMA_VERSION + '</strong>.';
    ieHeader.appendChild(ieIntro);
    const ieGridConfig = document.createElement('div');
    ieGridConfig.className = 'mc-ie-grid';
    const ieGridPrice = document.createElement('div');
    ieGridPrice.className = 'mc-ie-grid';
    const ieGroupConfig = document.createElement('div');
    ieGroupConfig.className = 'mc-ie-group';
    const ieGroupConfigTitle = document.createElement('div');
    ieGroupConfigTitle.className = 'mc-ie-group__title';
    ieGroupConfigTitle.textContent = 'Konfiguration';
    // Spezialthema: eingeklappt, damit die Konfiguration im Vordergrund steht.
    const ieGroupPrice = document.createElement('details');
    ieGroupPrice.className = 'mc-ie-group mc-ie-group--collapsible';
    const ieGroupPriceTitle = document.createElement('summary');
    ieGroupPriceTitle.className = 'mc-ie-group__title';
    ieGroupPriceTitle.textContent = 'Preisdaten-Sync — Inserate und Vergleichsgruppen zwischen Browsern übertragen';

    const cardEx = document.createElement('div');
    cardEx.className = 'mc-ie-card mc-ie-card--export';
    const exHead = document.createElement('div');
    exHead.className = 'mc-ie-card__head';
    const exTitle = document.createElement('div');
    exTitle.className = 'mc-ie-card__title';
    exTitle.textContent = 'Export';
    const exDesc = document.createElement('div');
    exDesc.className = 'mc-ie-card__desc';
    exDesc.textContent = 'Aktuelle Konfiguration als JSON — kopieren oder als Datei speichern.';
    exHead.appendChild(exTitle);
    exHead.appendChild(exDesc);
    const exActions = document.createElement('div');
    exActions.className = 'mc-ie-actions';
    const exBtnGroup = document.createElement('div');
    exBtnGroup.className = 'mc-btn-group';
    const exportArea = document.createElement('textarea');
    exportArea.className = 'mc-textarea mc-ie-code';
    exportArea.readOnly = true;
    exportArea.rows = 12;
    exportArea.setAttribute('aria-label', 'Export JSON');
    const exMeta = document.createElement('div');
    exMeta.className = 'mc-ie-meta';
    exMeta.textContent = 'Dateiname: mobilede-config-YYYY-MM-DD.json';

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

    const btnCopyExport = mkBtn('ghost', 'Kopieren', async () => {
        refreshExportArea();
        const text = exportArea.value || '';
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
            else { exportArea.select(); document.execCommand('copy'); }
            showToast('In Zwischenablage kopiert', 'success');
        } catch (_e) {
            exportArea.select();
            try { document.execCommand('copy'); showToast('Kopiert (Fallback)', 'success'); }
            catch (_e2) { showToast('Konnte nicht kopieren', 'error'); }
        }
    });
    const btnDownloadExport = mkBtn('primary', 'Download', () => {
        refreshExportArea();
        const blob = new Blob([exportArea.value], { type: 'application/json' });
        const a = document.createElement('a');
        const y = new Date();
        const dateStr = y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0');
        a.download = 'mobilede-config-' + dateStr + '.json';
        a.href = URL.createObjectURL(blob);
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2500);
        showToast('Datei gestartet', 'success');
    });
    exBtnGroup.appendChild(btnCopyExport);
    exActions.appendChild(exBtnGroup);
    exActions.appendChild(btnDownloadExport);
    cardEx.appendChild(exHead);
    cardEx.appendChild(exActions);
    cardEx.appendChild(exMeta);
    // JSON nur auf Wunsch — Kopieren/Download holen ohnehin den aktuellen Stand.
    const exJson = document.createElement('details');
    exJson.className = 'mc-ie-json';
    const exJsonSum = document.createElement('summary');
    exJsonSum.textContent = 'JSON anzeigen';
    exJson.appendChild(exJsonSum);
    exJson.appendChild(exportArea);
    exJson.addEventListener('toggle', () => { if (exJson.open) refreshExportArea(); });
    cardEx.appendChild(exJson);

    const cardIm = document.createElement('div');
    cardIm.className = 'mc-ie-card mc-ie-card--import';
    const imHead = document.createElement('div');
    imHead.className = 'mc-ie-card__head';
    const imTitle = document.createElement('div');
    imTitle.className = 'mc-ie-card__title';
    imTitle.textContent = 'Import';
    const imDesc = document.createElement('div');
    imDesc.className = 'mc-ie-card__desc';
    imDesc.textContent = 'JSON-Datei laden oder einfügen — ersetzt die Konfiguration im Popup (Speichern nicht vergessen).';
    imHead.appendChild(imTitle);
    imHead.appendChild(imDesc);
    const drop = document.createElement('div');
    drop.className = 'mc-dropzone';
    drop.setAttribute('role', 'button');
    drop.setAttribute('tabindex', '0');
    const dropIcon = document.createElement('span');
    dropIcon.className = 'mc-dropzone__icon';
    dropIcon.setAttribute('aria-hidden', 'true');
    dropIcon.textContent = '⬆';
    const dropMain = document.createElement('span');
    dropMain.className = 'mc-dropzone__main';
    dropMain.textContent = 'JSON-Datei hierher ziehen';
    const dropSub = document.createElement('span');
    dropSub.className = 'mc-dropzone__sub';
    dropSub.textContent = 'oder klicken zum Auswählen';
    drop.appendChild(dropIcon);
    drop.appendChild(dropMain);
    drop.appendChild(dropSub);
    drop.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInp.click(); }
    });
    const fileInp = document.createElement('input');
    fileInp.type = 'file';
    fileInp.accept = 'application/json,.json';
    fileInp.style.display = 'none';
    drop.addEventListener('click', () => fileInp.click());
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('mc-dropzone--hover'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('mc-dropzone--hover'));
    drop.addEventListener('drop', e => {
        e.preventDefault();
        drop.classList.remove('mc-dropzone--hover');
        const file = e.dataTransfer.files && e.dataTransfer.files[0];
        if (!file) return;
        const r = new FileReader();
        r.onload = () => {
            importArea.value = String(r.result || '');
            syncImportSummary();
            showToast('Datei eingeladen – bitte prüfen', 'success');
        };
        r.readAsText(file);
    });
    fileInp.addEventListener('change', () => {
        const file = fileInp.files && fileInp.files[0];
        if (!file) return;
        const r = new FileReader();
        r.onload = () => {
            importArea.value = String(r.result || '');
            syncImportSummary();
            showToast('Datei eingeladen', 'success');
        };
        r.readAsText(file);
        fileInp.value = '';
    });

    const importArea = document.createElement('textarea');
    importArea.className = 'mc-textarea mc-ie-code';
    importArea.rows = 10;
    importArea.placeholder = 'JSON einfügen oder aus Datei laden…';
    importArea.setAttribute('aria-label', 'Import JSON');
    const imFooter = document.createElement('div');
    imFooter.className = 'mc-ie-import-footer';
    const imSummary = document.createElement('div');
    imSummary.className = 'mc-ie-summary';
    imSummary.setAttribute('aria-live', 'polite');
    /** Vorschau des Inhalts, bevor der Import die Konfiguration ersetzt. */
    function syncImportSummary() {
        const sum = summarizeConfigImport(importArea.value, SCHEMA_VERSION);
        imSummary.textContent = sum.empty ? '' : (sum.ok ? 'Enthält: ' + sum.message : sum.message);
        imSummary.classList.toggle('mc-ie-summary--ok', !!sum.ok);
        imSummary.classList.toggle('mc-ie-summary--error', !sum.ok && !sum.empty);
        btnImport.disabled = !sum.ok;
    }
    importArea.addEventListener('input', syncImportSummary);

    const btnImport = mkBtn('primary', 'Import durchführen', async () => {
        const text = importArea.value.trim();
        if (!text) {
            showToast('Import: Textfeld ist leer', 'warn');
            return;
        }
        try {
            JSON.parse(text);
        } catch (err) {
            showToast('Ungültiges JSON: ' + err, 'error');
            return;
        }
        const sum = summarizeConfigImport(text, SCHEMA_VERSION);
        if (!sum.ok) {
            showToast(sum.message, 'error');
            return;
        }
        const ok = await confirmAsync('Import ersetzt die Konfiguration im Popup durch: ' + sum.message
            + '.\n\nVorher wird automatisch ein Backup angelegt; übernommen wird erst mit Speichern. Fortfahren?');
        if (!ok) return;
        try {
            const obj = JSON.parse(text);
            const ts = Date.now();
            pushUndo({ kind: 'all', aus: snapshotAus(), tech: snapshotTech(), merge: snapshotMerge(), flags: snapshotFlags() });
            speichereConfig(STORAGE_KEYS.backupPrefix + ts + '_config', aktuelleAusstattungsKonfig);
            speichereConfig(STORAGE_KEYS.backupPrefix + ts + '_techconfig', aktuelleTechKonfigurationen);
            speichereConfig(STORAGE_KEYS.backupPrefix + ts + '_mergeGruppen', aktuelleMergeGruppen);

            if (Array.isArray(obj.suchKonfigurationen)) aktuelleAusstattungsKonfig = obj.suchKonfigurationen;
            if (Array.isArray(obj.techDataKonfigurationen)) aktuelleTechKonfigurationen = obj.techDataKonfigurationen;
            if (Array.isArray(obj.mergeGruppenConfig)) aktuelleMergeGruppen = obj.mergeGruppenConfig;
            if (obj.featureFlags && typeof obj.featureFlags === 'object') {
                aktuelleFeatureFlags = mergeConfigListUi(
                    obj.featureFlags,
                    { ...featureFlagsDefault(), ...obj.featureFlags }
                );
                aktuelleFeatureFlags.listOrder = mergeListOrder(aktuelleFeatureFlags.listOrder);
                aktuelleFeatureFlags.srpSort = mergeSrpSort(aktuelleFeatureFlags.srpSort);
                // Dieselbe Kette wie beim Popup-Start. Fehlte sie, konnte eine
                // Datei mit unvollständigem `priceRating` (z. B. ohne
                // thresholds) das folgende renderConfig() abbrechen lassen.
                aktuelleFeatureFlags.priceRating = mergePriceRating(aktuelleFeatureFlags.priceRating);
                aktuelleFeatureFlags.debug = mergeDebugConfig(aktuelleFeatureFlags.debug, aktuelleFeatureFlags);
                aktuelleFeatureFlags.priceRatingDebug = aktuelleFeatureFlags.debug.enabled
                    && aktuelleFeatureFlags.debug.scopes.price === true;
                aktuelleFeatureFlags.priceRatingPerfDebug = aktuelleFeatureFlags.debug.enabled
                    && aktuelleFeatureFlags.debug.scopes.perf === true;
            }
            let mergeInfo = '';
            if (obj.priceDataStore && typeof obj.priceDataStore === 'object') {
                const merged = mergePriceDataStoreImport(obj.priceDataStore);
                if (merged.mergedAds || merged.mergedCohorts) {
                    notifyCohortCacheUpdated();
                }
                mergeInfo = ' · Preisdaten: ' + merged.mergedAds + ' Ads, ' + merged.mergedCohorts + ' Kohorten';
            }
            markDirty();
            onConfigListUiChanged();
            renderConfig();
            refreshExportArea();
            showToast('Import angewendet. Backup-Zeitstempel: ' + ts + mergeInfo + '. Bitte Speichern klicken.', 'success');
        } catch (e2) {
            showToast('Fehler beim Import: ' + e2, 'error');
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

    const cardStoreEx = document.createElement('div');
    cardStoreEx.className = 'mc-ie-card mc-ie-card--export';
    const storeExHead = document.createElement('div');
    storeExHead.className = 'mc-ie-card__head';
    const storeExTitle = document.createElement('div');
    storeExTitle.className = 'mc-ie-card__title';
    storeExTitle.textContent = 'Preisdaten-Export';
    const storeExDesc = document.createElement('div');
    storeExDesc.className = 'mc-ie-card__desc';
    storeExDesc.textContent = 'Lokalen Preisdaten-Store (Inserate + Kohorten) als JSON exportieren.';
    storeExHead.appendChild(storeExTitle);
    storeExHead.appendChild(storeExDesc);
    const storeExActions = document.createElement('div');
    storeExActions.className = 'mc-ie-actions';
    const storeExBtnGroup = document.createElement('div');
    storeExBtnGroup.className = 'mc-btn-group';
    const storeExportArea = document.createElement('textarea');
    storeExportArea.className = 'mc-textarea mc-ie-code';
    storeExportArea.readOnly = true;
    storeExportArea.rows = 12;
    storeExportArea.setAttribute('aria-label', 'Preisdaten Export JSON');
    const storeExMeta = document.createElement('div');
    storeExMeta.className = 'mc-ie-meta';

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
        storeExMeta.textContent = 'Dateiname: mobilede-preisdaten-YYYY-MM-DD.json · '
            + adsCount + ' Inserate · ' + cohortsCount + ' Kohorten';
    }
    const btnStoreCopyExport = mkBtn('ghost', 'Kopieren', async () => {
        refreshPriceStoreExportArea();
        const text = storeExportArea.value || '';
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
            else { storeExportArea.select(); document.execCommand('copy'); }
            showToast('Preisdaten in Zwischenablage kopiert', 'success');
        } catch (_e) {
            storeExportArea.select();
            try { document.execCommand('copy'); showToast('Kopiert (Fallback)', 'success'); }
            catch (_e2) { showToast('Konnte nicht kopieren', 'error'); }
        }
    });
    const btnStoreDownloadExport = mkBtn('primary', 'Download', () => {
        refreshPriceStoreExportArea();
        const blob = new Blob([storeExportArea.value], { type: 'application/json' });
        const a = document.createElement('a');
        const y = new Date();
        const dateStr = y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0');
        a.download = 'mobilede-preisdaten-' + dateStr + '.json';
        a.href = URL.createObjectURL(blob);
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2500);
        showToast('Preisdaten-Datei gestartet', 'success');
    });
    storeExBtnGroup.appendChild(btnStoreCopyExport);
    storeExActions.appendChild(storeExBtnGroup);
    storeExActions.appendChild(btnStoreDownloadExport);
    cardStoreEx.appendChild(storeExHead);
    cardStoreEx.appendChild(storeExActions);
    cardStoreEx.appendChild(storeExMeta);
    const storeJson = document.createElement('details');
    storeJson.className = 'mc-ie-json';
    const storeJsonSum = document.createElement('summary');
    storeJsonSum.textContent = 'JSON anzeigen';
    storeJson.appendChild(storeJsonSum);
    storeJson.appendChild(storeExportArea);
    storeJson.addEventListener('toggle', () => { if (storeJson.open) refreshPriceStoreExportArea(); });
    cardStoreEx.appendChild(storeJson);

    const cardStoreIm = document.createElement('div');
    cardStoreIm.className = 'mc-ie-card mc-ie-card--import';
    const storeImHead = document.createElement('div');
    storeImHead.className = 'mc-ie-card__head';
    const storeImTitle = document.createElement('div');
    storeImTitle.className = 'mc-ie-card__title';
    storeImTitle.textContent = 'Preisdaten-Import';
    const storeImDesc = document.createElement('div');
    storeImDesc.className = 'mc-ie-card__desc';
    storeImDesc.textContent = 'JSON laden/einfügen und mit lokalem Preisdaten-Store zusammenführen (neuester Zeitstempel gewinnt).';
    storeImHead.appendChild(storeImTitle);
    storeImHead.appendChild(storeImDesc);
    const storeDrop = document.createElement('div');
    storeDrop.className = 'mc-dropzone';
    storeDrop.setAttribute('role', 'button');
    storeDrop.setAttribute('tabindex', '0');
    const storeDropIcon = document.createElement('span');
    storeDropIcon.className = 'mc-dropzone__icon';
    storeDropIcon.setAttribute('aria-hidden', 'true');
    storeDropIcon.textContent = '⬆';
    const storeDropMain = document.createElement('span');
    storeDropMain.className = 'mc-dropzone__main';
    storeDropMain.textContent = 'Preisdaten-JSON hierher ziehen';
    const storeDropSub = document.createElement('span');
    storeDropSub.className = 'mc-dropzone__sub';
    storeDropSub.textContent = 'oder klicken zum Auswählen';
    storeDrop.appendChild(storeDropIcon);
    storeDrop.appendChild(storeDropMain);
    storeDrop.appendChild(storeDropSub);
    storeDrop.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); storeFileInp.click(); }
    });
    const storeFileInp = document.createElement('input');
    storeFileInp.type = 'file';
    storeFileInp.accept = 'application/json,.json';
    storeFileInp.style.display = 'none';
    storeDrop.addEventListener('click', () => storeFileInp.click());
    storeDrop.addEventListener('dragover', e => { e.preventDefault(); storeDrop.classList.add('mc-dropzone--hover'); });
    storeDrop.addEventListener('dragleave', () => storeDrop.classList.remove('mc-dropzone--hover'));
    const storeImportArea = document.createElement('textarea');
    storeImportArea.className = 'mc-textarea mc-ie-code';
    storeImportArea.rows = 10;
    storeImportArea.placeholder = 'Preisdaten-JSON einfügen oder aus Datei laden…';
    storeImportArea.setAttribute('aria-label', 'Preisdaten Import JSON');
    storeDrop.addEventListener('drop', e => {
        e.preventDefault();
        storeDrop.classList.remove('mc-dropzone--hover');
        const file = e.dataTransfer.files && e.dataTransfer.files[0];
        if (!file) return;
        const r = new FileReader();
        r.onload = () => {
            storeImportArea.value = String(r.result || '');
            showToast('Preisdaten-Datei eingeladen', 'success');
        };
        r.readAsText(file);
    });
    storeFileInp.addEventListener('change', () => {
        const file = storeFileInp.files && storeFileInp.files[0];
        if (!file) return;
        const r = new FileReader();
        r.onload = () => {
            storeImportArea.value = String(r.result || '');
            showToast('Preisdaten-Datei eingeladen', 'success');
        };
        r.readAsText(file);
        storeFileInp.value = '';
    });
    const storeImFooter = document.createElement('div');
    storeImFooter.className = 'mc-ie-import-footer';
    const btnStoreImport = mkBtn('primary', 'Preisdaten importieren', () => {
        const text = storeImportArea.value.trim();
        if (!text) {
            showToast('Import: Textfeld ist leer', 'warn');
            return;
        }
        try {
            const obj = JSON.parse(text);
            const source = obj && obj.priceDataStore ? obj.priceDataStore : obj;
            const merged = mergePriceDataStoreImport(source);
            notifyCohortCacheUpdated();
            appendSrpDebugLog('info', 'Preisdaten-Store Import (Konfig-Tab)', merged);
            showToast('Preisdaten importiert: ' + merged.mergedAds + ' Ads, ' + merged.mergedCohorts + ' Kohorten', 'success');
            refreshPriceStoreExportArea();
        } catch (err) {
            showToast('Ungültiges Preisdaten-JSON: ' + err, 'error');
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
    installKonfigTabHelp('ie', 'mc-konfig-help-ie', 'Hilfe zum Tab Import / Export', 'Hilfe zu Import und Export', ieHeader, null, iePanel, null);

    /** --- Config (Feature-Flags) --- */
    const configPanel = document.createElement('div');
    configPanel.className = 'mc-config-panel';
    const configHeader = document.createElement('div');
    configHeader.className = 'mc-config-header';
    const configIntro = document.createElement('p');
    configIntro.className = 'mc-config-intro';
    configIntro.innerHTML = '<strong>Skript-Einstellungen</strong> — Änderungen gelten nach <strong>Speichern</strong>. '
        + 'Details im „?“.';
    configHeader.appendChild(configIntro);
    const configContainer = document.createElement('div');
    configContainer.className = 'mc-config-body';
    configPanel.appendChild(configHeader);
    configPanel.appendChild(configContainer);
    panelConfig.appendChild(configPanel);
    installKonfigTabHelp('config', 'mc-konfig-help-config', 'Hilfe zum Tab Config', 'Hilfe zu Config', configHeader, null, configPanel, configContainer);

    let configDebugUnlockClicks = 0;
    let configDebugUnlockTimer = null;
    let configDebugUiUnlocked = !!getDebugConfig(aktuelleFeatureFlags).enabled;
    cleanupOnClose.add(() => clearTimeout(configDebugUnlockTimer));
    configIntro.addEventListener('click', () => {
        configDebugUnlockClicks++;
        clearTimeout(configDebugUnlockTimer);
        configDebugUnlockTimer = setTimeout(() => { configDebugUnlockClicks = 0; }, 1500);
        if (configDebugUnlockClicks < 5) return;
        configDebugUnlockClicks = 0;
        // Echtes Ein-/Ausblenden des Debug-Bereichs. Ausblenden schaltet alle
        // Debug-Ausgaben ab — sonst liefe unsichtbar weiter Logging.
        const visible = !!getDebugConfig(aktuelleFeatureFlags).enabled || configDebugUiUnlocked;
        if (visible) {
            const scopes = {};
            DEBUG_SCOPE_DEFINITIONS.forEach(def => { scopes[def.key] = false; });
            persistDebugConfig({ enabled: false, showSrpLogCard: false, scopes });
            syncDebugLogCardsOnPage();
            configDebugUiUnlocked = false;
            syncDebugFromStorage();
            if (activeConfigSection === 'debug') activeConfigSection = 'general';
            renderConfig();
            showToast('Debug-Bereich ausgeblendet — alle Debug-Ausgaben aus', 'success');
        } else {
            configDebugUiUnlocked = true;
            activeConfigSection = 'debug';
            renderConfig();
            showToast('Debug-Bereich eingeblendet', 'success');
        }
    });
    footerResetHandlers[4] = async () => {
        const ok = await confirmAsync('Alle Feature-Flags auf Standard zurücksetzen?');
        if (!ok) return;
        pushFlagsUndo();
        const keepDebug = {
            debug: aktuelleFeatureFlags.debug,
            priceRatingDebug: aktuelleFeatureFlags.priceRatingDebug,
            priceRatingPerfDebug: aktuelleFeatureFlags.priceRatingPerfDebug
        };
        // Debug wirkt sofort und ist nicht Teil von „Speichern“ — beim Zurücksetzen behalten.
        aktuelleFeatureFlags = { ...featureFlagsDefault(), ...keepDebug };
        markDirty();
        onConfigListUiChanged();
        renderConfig();
        showToast('Feature-Flags zurückgesetzt', 'success');
    };

    function onListOrderChanged() {
        aktuelleFeatureFlags.listOrder = mergeListOrder(aktuelleFeatureFlags.listOrder);
        markDirty();
        updateTabBadges();
        renderAusstattung();
        renderTechData();
        renderConfig();
    }

    /** Aus der Gewichts-Übersicht zum Eintrag im Reiter Ausstattung springen. */
    function jumpToAusEntry(idx) {
        if (!aktuelleAusstattungsKonfig[idx]) return;
        // Suche und Filter zurücksetzen — sonst ist der Zieleintrag evtl. gar nicht in der Liste.
        if (ausSearch && ausSearch._input && ausSearch._input.value) ausSearch._input.value = '';
        ausTb.filterCbs.forEach(cb => { cb.checked = false; });
        setActiveTab(0);
        if (useConfigSplitView()) {
            renderAusstattung();
            selectAusIndex(idx, true);
        } else {
            expandedAusstattungIndex = idx;
            renderAusstattung();
        }
        const el = panelAus.querySelector('[data-cfg-index="' + idx + '"]');
        if (el) el.scrollIntoView({ block: 'nearest' });
    }

    /** Unterbereich im Config-Reiter — bleibt über renderConfig() hinweg erhalten. */
    let activeConfigSection = 'general';
    const CONFIG_SECTIONS = [
        { key: 'general', label: 'Allgemein' },
        { key: 'lists', label: 'Listen & Sortierung' },
        { key: 'srp', label: 'Suchergebnisse' },
        { key: 'price', label: 'Preisbewertung' },
        { key: 'debug', label: 'Debug' }
    ];

    function renderConfig() {
        configContainer.innerHTML = '';
        const debugVisible = !!getDebugConfig(aktuelleFeatureFlags).enabled || configDebugUiUnlocked;
        if (activeConfigSection === 'debug' && !debugVisible) activeConfigSection = 'general';
        const cfgLayout = document.createElement('div');
        cfgLayout.className = 'mc-config-layout';
        const cfgNav = document.createElement('nav');
        cfgNav.className = 'mc-config-nav';
        cfgNav.setAttribute('aria-label', 'Bereiche der Einstellungen');
        CONFIG_SECTIONS.forEach(sec => {
            if (sec.key === 'debug' && !debugVisible) return;
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'mc-config-nav-btn';
            b.textContent = sec.label;
            if (sec.key === activeConfigSection) b.setAttribute('aria-current', 'page');
            b.addEventListener('click', () => {
                if (activeConfigSection === sec.key) return;
                activeConfigSection = sec.key;
                renderConfig();
                panelConfig.scrollTop = 0;
                configContainer.scrollTop = 0;
            });
            cfgNav.appendChild(b);
        });
        const cfgContent = document.createElement('div');
        cfgContent.className = 'mc-config-content';
        cfgLayout.appendChild(cfgNav);
        cfgLayout.appendChild(cfgContent);
        configContainer.appendChild(cfgLayout);
        /** Sektionen werden wie bisher gebaut, eingehängt wird nur der aktive Bereich. */
        function mountConfigSection(key, el) {
            if (key === activeConfigSection) cfgContent.appendChild(el);
        }
        aktuelleFeatureFlags.listOrder = mergeListOrder(aktuelleFeatureFlags.listOrder);
        aktuelleFeatureFlags.srpSort = mergeSrpSort(aktuelleFeatureFlags.srpSort);
        const lo = aktuelleFeatureFlags.listOrder;
        const srp = aktuelleFeatureFlags.srpSort;

        function listOrderHintText() {
            if (lo.mode !== 'manual') {
                return 'Alphabetisch: Beim Speichern werden Ausstattung und Tech-Daten nach Anzeigetext sortiert.';
            }
            const parts = [];
            if (lo.scopes.ausstattungFavorites) parts.push('Favoriten');
            if (lo.scopes.ausstattung) parts.push('gesamte Ausstattungsliste');
            if (lo.scopes.tech) parts.push('Tech-Daten');
            if (!parts.length) {
                return 'Manuell: Wähle mindestens einen Bereich — dann erscheint am Griff ⋮⋮ Drag-and-Drop.';
            }
            let msg = 'Manuell aktiv: Ziehen per ⋮⋮ in ' + parts.join(', ') + '.';
            if (lo.applyToVehicleResults) {
                msg += ' Dieselbe Reihenfolge gilt auf der Fahrzeugdetailseite.';
            }
            return msg;
        }

        function appendFeaturesSection() {
            if (!FEATURE_FLAG_DEFINITIONS.length) return;
            const featSec = document.createElement('div');
            featSec.className = 'mc-config-section';
            const featSecTitle = document.createElement('div');
            featSecTitle.className = 'mc-config-section-title';
            featSecTitle.textContent = 'Features';
            featSec.appendChild(featSecTitle);
            const featList = document.createElement('div');
            featList.className = 'mc-config-features';

            FEATURE_FLAG_DEFINITIONS.forEach(def => {
                const card = document.createElement('div');
                card.className = 'mc-card mc-feature-card';

                const row = document.createElement('div');
                row.className = 'mc-card__main-row mc-card__main-row--feature';

                const txtCol = document.createElement('div');
                txtCol.className = 'mc-feature-text';
                const title = document.createElement('div');
                title.className = 'mc-feature-title';
                title.textContent = def.title;
                const desc = document.createElement('div');
                desc.className = 'mc-feature-desc';
                desc.textContent = def.description || '';
                txtCol.appendChild(title);
                if (def.description) txtCol.appendChild(desc);

                const aside = document.createElement('div');
                aside.className = 'mc-feature-aside';
                const current = aktuelleFeatureFlags[def.key];
                const statusLbl = document.createElement('span');
                statusLbl.className = 'mc-feature-status' + ((current !== false) ? ' mc-feature-status--on' : '');
                statusLbl.textContent = (current !== false) ? 'Aktiv' : 'Aus';
                const toggleEl = mkToggle(current !== false, v => {
                    pushFlagsUndo();
                    aktuelleFeatureFlags[def.key] = v;
                    markDirty();
                    statusLbl.textContent = v ? 'Aktiv' : 'Aus';
                    statusLbl.classList.toggle('mc-feature-status--on', v);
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
            mountConfigSection('general', featSec);
        }

        appendFeaturesSection();

        function syncListOrderUi() {
            const manual = lo.mode === 'manual';
            const hasScope = manual &&
                (lo.scopes.ausstattung || lo.scopes.ausstattungFavorites || lo.scopes.tech);
            loHint.textContent = listOrderHintText();
            loHint.classList.toggle('mc-lo-hint--active', manual && hasScope);
            modeBtns.forEach(({ val, btn }) => {
                const on = lo.mode === val;
                btn.classList.toggle('mc-lo-segment-btn--active', on);
                btn.setAttribute('aria-checked', on ? 'true' : 'false');
            });
            scopeUi.forEach(({ key, wrap, cb }) => {
                const on = !!lo.scopes[key];
                wrap.classList.toggle('mc-lo-scope-item--on', manual && on);
                wrap.classList.toggle('mc-lo-scope-item--disabled', !manual);
                cb.disabled = !manual;
                cb.checked = manual && on;
            });
            vehWrap.classList.toggle('mc-lo-veh--disabled', !hasScope);
            vehWrap.classList.toggle('mc-lo-veh--on', hasScope && !!lo.applyToVehicleResults);
            vehCb.disabled = !hasScope;
            vehCb.checked = hasScope && !!lo.applyToVehicleResults;
        }

        const uiListCard = document.createElement('div');
        uiListCard.className = 'mc-card mc-list-order-card';
        const uiHead = document.createElement('div');
        uiHead.className = 'mc-feature-title';
        uiHead.textContent = 'Listen-Layout';
        const uiDesc = document.createElement('div');
        uiDesc.className = 'mc-feature-desc';
        uiDesc.textContent = 'Gilt für die Tabs Ausstattung, Tech-Daten und Merge-Gruppen. Split-View: kompakte Liste links, Editor rechts (auf schmalen Screens als Sheet).';
        const uiMode = document.createElement('div');
        uiMode.className = 'mc-lo-segment';
        uiMode.setAttribute('role', 'radiogroup');
        uiMode.setAttribute('aria-label', 'Listen-Layout');
        const uiLayoutBtns = [];
        function syncUiLayoutBtns() {
            const cur = getConfigListUi(aktuelleFeatureFlags);
            uiLayoutBtns.forEach(({ val, btn }) => {
                btn.classList.toggle('mc-lo-segment-btn--active', cur === val);
                btn.setAttribute('aria-checked', cur === val ? 'true' : 'false');
            });
        }
        [['classic', 'Klassisch'], ['split', 'Split-View (neu)']].forEach(([val, lab]) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'mc-lo-segment-btn';
            btn.textContent = lab;
            btn.setAttribute('role', 'radio');
            btn.addEventListener('click', () => {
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

        const uiListSec = document.createElement('div');
        uiListSec.className = 'mc-config-section';
        const uiListSecTitle = document.createElement('div');
        uiListSecTitle.className = 'mc-config-section-title';
        uiListSecTitle.textContent = 'Konfig-Popup';
        uiListSec.appendChild(uiListSecTitle);
        uiListSec.appendChild(uiListCard);
        mountConfigSection('general', uiListSec);

        const loCard = document.createElement('div');
        loCard.className = 'mc-card mc-list-order-card';
        const loHead = document.createElement('div');
        loHead.className = 'mc-feature-title';
        loHead.textContent = 'Listen-Reihenfolge';
        const loDesc = document.createElement('div');
        loDesc.className = 'mc-feature-desc';
        loDesc.textContent = 'Steuert Sortierung beim Speichern und optional Drag-and-Drop im Konfig-Popup.';
        const loHint = document.createElement('div');
        loHint.className = 'mc-lo-hint';
        const loBody = document.createElement('div');
        loBody.className = 'mc-lo-body';

        const modeSec = document.createElement('div');
        modeSec.className = 'mc-lo-section';
        const modeTitle = document.createElement('div');
        modeTitle.className = 'mc-lo-section-title';
        modeTitle.textContent = 'Modus';
        const loMode = document.createElement('div');
        loMode.className = 'mc-lo-segment';
        loMode.setAttribute('role', 'radiogroup');
        loMode.setAttribute('aria-label', 'Sortiermodus');
        const modeBtns = [];
        [['alphabet', 'Alphabetisch'], ['manual', 'Manuell']].forEach(([val, lab]) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'mc-lo-segment-btn';
            btn.textContent = lab;
            btn.setAttribute('role', 'radio');
            btn.addEventListener('click', () => {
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

        const scopeSec = document.createElement('div');
        scopeSec.className = 'mc-lo-section';
        const scopeTitle = document.createElement('div');
        scopeTitle.className = 'mc-lo-section-title';
        scopeTitle.textContent = 'Bereiche (nur bei Manuell)';
        const loScopeGrid = document.createElement('div');
        loScopeGrid.className = 'mc-lo-scope-grid';
        const scopeUi = [];
        [
            ['ausstattungFavorites', 'Favoriten', 'Nur Stern-Einträge im Ausstattungs-Tab'],
            ['ausstattung', 'Gesamte Ausstattungsliste', 'Alle Zeilen inkl. Favoriten & Rest'],
            ['tech', 'Tech-Daten', 'Reihenfolge im Tech-Daten-Tab']
        ].forEach(([key, lab, sub]) => {
            const wrap = document.createElement('label');
            wrap.className = 'mc-lo-scope-item';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.addEventListener('change', () => {
                pushFlagsUndo();
                lo.scopes[key] = cb.checked;
                syncListOrderUi();
                onListOrderChanged();
            });
            const text = document.createElement('span');
            text.className = 'mc-lo-scope-text';
            const labEl = document.createElement('span');
            labEl.className = 'mc-lo-scope-label';
            labEl.textContent = lab;
            const subEl = document.createElement('span');
            subEl.className = 'mc-lo-scope-sub';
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

        const vehSec = document.createElement('div');
        vehSec.className = 'mc-lo-section';
        const vehTitle = document.createElement('div');
        vehTitle.className = 'mc-lo-section-title';
        vehTitle.textContent = 'Fahrzeugdetailseite';
        const vehWrap = document.createElement('label');
        vehWrap.className = 'mc-lo-veh';
        const vehCb = document.createElement('input');
        vehCb.type = 'checkbox';
        vehCb.addEventListener('change', () => {
            pushFlagsUndo();
            lo.applyToVehicleResults = vehCb.checked;
            syncListOrderUi();
            onListOrderChanged();
        });
        const vehText = document.createElement('span');
        vehText.className = 'mc-lo-scope-text';
        const vehLab = document.createElement('span');
        vehLab.className = 'mc-lo-scope-label';
        vehLab.textContent = 'Reihenfolge übernehmen';
        const vehSub = document.createElement('span');
        vehSub.className = 'mc-lo-scope-sub';
        vehSub.textContent = 'Gefundene Begriffe / Tech-Daten in derselben Reihenfolge wie hier';
        vehText.appendChild(vehLab);
        vehText.appendChild(vehSub);
        vehWrap.appendChild(vehCb);
        vehWrap.appendChild(vehText);
        vehSec.appendChild(vehTitle);
        vehSec.appendChild(vehWrap);

        const loDivider = document.createElement('div');
        loDivider.className = 'mc-lo-divider';
        loBody.appendChild(modeSec);
        loBody.appendChild(scopeSec);
        loBody.appendChild(loDivider);
        loBody.appendChild(vehSec);
        loCard.appendChild(loHead);
        loCard.appendChild(loDesc);
        loCard.appendChild(loHint);
        loCard.appendChild(loBody);
        syncListOrderUi();

        const loSec = document.createElement('div');
        loSec.className = 'mc-config-section';
        const loSecTitle = document.createElement('div');
        loSecTitle.className = 'mc-config-section-title';
        loSecTitle.textContent = 'Listen & Sortierung';
        loSec.appendChild(loSecTitle);
        loSec.appendChild(loCard);
        mountConfigSection('lists', loSec);

        const srpCard = document.createElement('div');
        srpCard.className = 'mc-card mc-list-order-card';
        const srpHead = document.createElement('div');
        srpHead.className = 'mc-feature-title';
        srpHead.textContent = 'Standard-Sortierung (Suchergebnisse)';
        const srpDesc = document.createElement('div');
        srpDesc.className = 'mc-feature-desc';
        srpDesc.textContent = 'Beim Öffnen einer Suche wird diese Sortierung gesetzt. Änderst du sie danach im Dropdown von mobile.de, bleibt deine Wahl bis zur nächsten Suche.';
        const srpBody = document.createElement('div');
        srpBody.className = 'mc-srp-body';

        const srpEnableRow = document.createElement('div');
        srpEnableRow.className = 'mc-card__main-row mc-card__main-row--feature';
        const srpEnableTxt = document.createElement('div');
        srpEnableTxt.className = 'mc-feature-text';
        const srpEnableLab = document.createElement('div');
        srpEnableLab.className = 'mc-feature-title';
        srpEnableLab.textContent = 'Auf Suchergebnisseiten anwenden';
        srpEnableTxt.appendChild(srpEnableLab);
        const srpEnableAside = document.createElement('div');
        srpEnableAside.className = 'mc-feature-aside';
        const srpEnableStatus = document.createElement('span');
        srpEnableStatus.className = 'mc-feature-status' + (srp.enabled ? ' mc-feature-status--on' : '');
        srpEnableStatus.textContent = srp.enabled ? 'Aktiv' : 'Aus';
        const srpEnableToggle = mkToggle(!!srp.enabled, v => {
            pushFlagsUndo();
            srp.enabled = v;
            aktuelleFeatureFlags.srpSort = srp;
            markDirty();
            srpEnableStatus.textContent = v ? 'Aktiv' : 'Aus';
            srpEnableStatus.classList.toggle('mc-feature-status--on', v);
            syncSrpSortUi();
            updateTabBadges();
        });
        srpEnableAside.appendChild(srpEnableStatus);
        srpEnableAside.appendChild(srpEnableToggle);
        srpEnableRow.appendChild(srpEnableTxt);
        srpEnableRow.appendChild(srpEnableAside);

        const srpSelectWrap = document.createElement('div');
        srpSelectWrap.className = 'mc-srp-select-wrap';
        const srpSelectLab = document.createElement('label');
        srpSelectLab.className = 'mc-lo-section-title';
        srpSelectLab.textContent = 'Sortierung';
        const srpSelect = document.createElement('select');
        srpSelect.className = 'mc-srp-select';
        srpSelect.setAttribute('aria-label', 'Standard-Sortierung Suchergebnisse');
        SRP_SORT_OPTIONS.forEach(opt => {
            const o = document.createElement('option');
            o.value = opt.id;
            o.textContent = opt.label;
            srpSelect.appendChild(o);
        });
        srpSelect.value = srp.sortId;
        srpSelect.addEventListener('change', () => {
            pushFlagsUndo();
            srp.sortId = srpSelect.value;
            aktuelleFeatureFlags.srpSort = srp;
            markDirty();
            updateTabBadges();
        });
        srpSelectLab.setAttribute('for', 'mc-srp-sort-select');
        srpSelect.id = 'mc-srp-sort-select';
        srpSelectWrap.appendChild(srpSelectLab);
        srpSelectWrap.appendChild(srpSelect);

        function syncSrpSortUi() {
            const on = !!srp.enabled;
            srpSelectWrap.classList.toggle('mc-srp-select-wrap--disabled', !on);
            srpSelect.disabled = !on;
        }
        syncSrpSortUi();

        srpBody.appendChild(srpEnableRow);
        srpBody.appendChild(srpSelectWrap);
        srpCard.appendChild(srpHead);
        srpCard.appendChild(srpDesc);
        srpCard.appendChild(srpBody);

        const srpSec = document.createElement('div');
        srpSec.className = 'mc-config-section';
        const srpSecTitle = document.createElement('div');
        srpSecTitle.className = 'mc-config-section-title';
        srpSecTitle.textContent = 'Suchergebnisse';
        srpSec.appendChild(srpSecTitle);
        srpSec.appendChild(srpCard);
        mountConfigSection('srp', srpSec);

        // Bewusst eine Kopie: syncPrFlags() sichert den alten Stand für Rückgängig,
        // bevor es pr übernimmt. Mit derselben Referenz war der Snapshot schon verändert.
        const pr = mergePriceRating(aktuelleFeatureFlags.priceRating);

        async function confirmPrImpact(message) {
            return confirmAsync(
                '⚠ Starke Auswirkung auf die Preisbewertung\n\n' + message + '\n\nTrotzdem übernehmen?'
            );
        }

        async function confirmMasterPrToggle(enabling) {
            if (enabling) {
                return confirmAsync(
                    'Preisbewertung aktivieren (Beta)\n\n'
                    + 'Die ausstattungsbereinigte Preisbewertung ist experimentell. Bewertungen und Schwellen '
                    + 'können sich mit Skript-Updates ändern. Geplant ist, die Funktion später dauerhaft '
                    + 'ohne Beta-Kennzeichnung anzubieten.\n\nJetzt aktivieren?'
                );
            }
            return confirmAsync(
                'Preisbewertung deaktivieren\n\n'
                + 'Es werden keine Preis-Badges mehr auf Fahrzeugdetail- und Suchergebnisseiten angezeigt. '
                + 'Deine Einstellungen bleiben gespeichert.\n\nJetzt deaktivieren?'
            );
        }

        const prCard = document.createElement('div');
        prCard.className = 'mc-card mc-list-order-card';
        const prTop = document.createElement('div');
        prTop.className = 'mc-pr-top';
        const prHeadLeft = document.createElement('div');
        prHeadLeft.className = 'mc-pr-head-left';
        const prHead = document.createElement('div');
        prHead.className = 'mc-feature-title';
        prHead.textContent = 'Preisbewertung (ausstattungsbereinigt)';
        const prBetaBadge = document.createElement('span');
        prBetaBadge.className = 'mc-pr-beta-badge';
        prBetaBadge.textContent = 'Beta';
        prBetaBadge.title = 'Experimentelle Funktion — kann sich noch ändern';
        prHeadLeft.appendChild(prHead);
        prHeadLeft.appendChild(prBetaBadge);
        const prMasterControl = document.createElement('div');
        prMasterControl.className = 'mc-pr-master-control';
        const prMasterLabel = document.createElement('div');
        prMasterLabel.className = 'mc-feature-title';
        prMasterLabel.textContent = 'Preisbewertung aktiv';
        const prMasterAside = document.createElement('div');
        prMasterAside.className = 'mc-feature-aside';
        const prMasterStatus = document.createElement('span');
        prMasterStatus.className = 'mc-feature-status' + (pr.enabled !== false ? ' mc-feature-status--on' : '');
        prMasterStatus.textContent = pr.enabled !== false ? 'Aktiv' : 'Aus';
        const prMasterToggle = mkToggle(pr.enabled !== false, async v => {
            const wasOn = pr.enabled !== false;
            if (v !== wasOn) {
                const ok = await confirmMasterPrToggle(v);
                if (!ok) {
                    prMasterToggle.querySelector('input').checked = wasOn;
                    return;
                }
            }
            pr.enabled = v;
            syncPrFlags();
            prMasterStatus.textContent = v ? 'Aktiv' : 'Aus';
            prMasterStatus.classList.toggle('mc-feature-status--on', v);
            updatePrBodyState();
            updateTabBadges();
        });
        prMasterAside.appendChild(prMasterStatus);
        prMasterAside.appendChild(prMasterToggle);
        prMasterControl.appendChild(prMasterLabel);
        prMasterControl.appendChild(prMasterAside);
        const prBetaNotice = document.createElement('div');
        prBetaNotice.className = 'mc-pr-beta-notice';
        prBetaNotice.textContent = 'Experimentelle Funktion: Verhalten und Schwellen können sich noch ändern.';
        const prHeadBlock = document.createElement('div');
        prHeadBlock.className = 'mc-pr-head-block';
        prHeadBlock.appendChild(prHeadLeft);
        prHeadBlock.appendChild(prBetaNotice);
        prTop.appendChild(prHeadBlock);
        prTop.appendChild(prMasterControl);
        const prDesc = document.createElement('div');
        prDesc.className = 'mc-feature-desc';
        prDesc.textContent = 'Vergleicht den Preis mit ähnlichen Inseraten und rechnet Ausstattungs-Unterschiede heraus. '
            + 'Vergleichsfahrzeuge kommen von der Suchergebnisseite (ⓘ → Vergleichssuche); geöffnete Inserate liefern '
            + 'zusätzlich Ausstattungs-Details. Die Gewichte je Ausstattung pflegst du im Reiter Ausstattung.';
        prCard.appendChild(prTop);
        prCard.appendChild(prDesc);
        const prBody = document.createElement('div');
        prBody.className = 'mc-srp-body';

        function syncPrFlags() {
            // aktuelleFeatureFlags.priceRating hält hier noch den alten Stand (pr ist eine Kopie).
            pushFlagsUndo();
            aktuelleFeatureFlags.priceRating = mergePriceRating(pr);
            markDirty();
        }

        function updatePrBodyState() {
            const on = pr.enabled !== false;
            prBody.classList.toggle('mc-pr-body--disabled', !on);
        }

        function mkPrToggleRow(label, getVal, setVal, impactMsg, afterChange) {
            const row = document.createElement('div');
            row.className = 'mc-card__main-row mc-card__main-row--feature';
            const txt = document.createElement('div');
            txt.className = 'mc-feature-text';
            const t = document.createElement('div');
            t.className = 'mc-feature-title';
            t.textContent = label;
            txt.appendChild(t);
            const aside = document.createElement('div');
            aside.className = 'mc-feature-aside';
            const st = document.createElement('span');
            st.className = 'mc-feature-status' + (getVal() ? ' mc-feature-status--on' : '');
            st.textContent = getVal() ? 'Aktiv' : 'Aus';
            const tog = mkToggle(getVal(), async v => {
                if (v !== getVal()) {
                    let ok = true;
                    if (impactMsg) ok = await confirmPrImpact(impactMsg);
                    if (!ok) {
                        tog.querySelector('input').checked = getVal();
                        return;
                    }
                }
                setVal(v);
                syncPrFlags();
                st.textContent = v ? 'Aktiv' : 'Aus';
                st.classList.toggle('mc-feature-status--on', v);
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
            const field = document.createElement('div');
            field.className = 'mc-pr-field' + (opts && opts.impact ? ' mc-pr-field--impact' : '');
            const lb = document.createElement('div');
            lb.className = 'mc-label-sm';
            lb.textContent = label;
            const inp = document.createElement('input');
            inp.type = 'number';
            inp.className = 'mc-input mc-pr-weight-inp';
            inp.min = String(min);
            inp.max = String(max);
            if (opts && opts.step) inp.step = String(opts.step);
            const display = opts && opts.display ? opts.display : v => v;
            // Standard: ganze Zahl in [min, max]; 0 bleibt 0, Unlesbares → alter Wert.
            const parse = opts && opts.parse ? opts.parse : v => clampInt(v, min, max, pr[key]);
            inp.value = String(display(pr[key]));
            inp.addEventListener('change', async () => {
                const prev = pr[key];
                const next = parse(inp.value);
                // Geklemmten Wert sofort zeigen, nicht den getippten.
                inp.value = String(display(next));
                if (next === prev) return;
                if (opts && opts.impact) {
                    const ok = await confirmPrImpact(
                        opts.warn || (label + ': ' + display(prev) + ' → ' + display(next))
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
        function mkPrGroup(title, hint, parent) {
            const g = document.createElement('div');
            g.className = 'mc-pr-group';
            const t = document.createElement('div');
            t.className = 'mc-lo-section-title';
            t.textContent = title;
            g.appendChild(t);
            if (hint) {
                const h = document.createElement('div');
                h.className = 'mc-pr-group-hint';
                h.textContent = hint;
                g.appendChild(h);
            }
            (parent || prBody).appendChild(g);
            return g;
        }
        function mkPrGridIn(group) {
            const grid = document.createElement('div');
            grid.className = 'mc-pr-grid';
            group.appendChild(grid);
            return grid;
        }

        const grpGeneral = mkPrGroup('Anzeige');
        grpGeneral.appendChild(mkPrToggleRow('Auf Fahrzeugdetailseite', () => !!pr.enabledVip, v => { pr.enabledVip = v; }));
        grpGeneral.appendChild(mkPrToggleRow('Badge in Suchergebnissen', () => !!pr.enabledSrp, v => { pr.enabledSrp = v; }));

        const grpCohort = mkPrGroup(
            'Vergleichsgruppe',
            'Welche Inserate als vergleichbar gelten. Reichen sie nicht, dient der mobile.de-Marktpreis als Basis.'
        );
        grpCohort.appendChild(mkPrToggleRow(
            'mobile.de als Fallback',
            () => !!pr.mobileFallback,
            v => { pr.mobileFallback = v; },
            'Ohne Fallback zeigt die Bewertung bei zu wenig Vergleichsfahrzeugen ggf. gar nichts an.'
        ));
        grpCohort.appendChild(mkPrToggleRow(
            'Baureihe in Vergleichssuche',
            () => pr.useModelRange !== false,
            v => { pr.useModelRange = v; },
            'Wenn aus: ignoriert Baureihe/Modelgruppe im Vergleich (hilfreich, wenn Baureihe oft fehlt).'
        ));
        const cohortGrid = mkPrGridIn(grpCohort);
        cohortGrid.appendChild(mkPrNumberField('Min. Vergleichsfahrzeuge', 'minComparables', 5, 50, {
            impact: true,
            warn: 'Weniger Vergleiche = ungenauere, aber schnellere Bewertung. Mehr = stabiler, aber strenger Filter.'
        }));
        cohortGrid.appendChild(mkPrNumberField('km-Toleranz Suche (± km)', 'kmToleranceAbs', 0, 200000, {
            impact: true,
            step: 500,
            warn: 'Abweichung in Kilometer (±) für die Vergleichssuche.'
        }));
        cohortGrid.appendChild(mkPrNumberField('EZ-Toleranz (± Jahre)', 'yearTolerance', 0, 3, {
            impact: true,
            warn: 'Größere EZ-Spanne in der Vergleichssuche.'
        }));
        cohortGrid.appendChild(mkPrNumberField('Leistung-Toleranz (± kW)', 'powerToleranceKw', 0, 80, {
            impact: true,
            step: 1,
            warn: 'Abweichung in kW (±) für die Vergleichssuche.'
        }));

        const grpEquip = mkPrGroup(
            'Ausstattung',
            'Aufschlag je Ausstattungspunkt gegenüber dem Median der Vergleichsfahrzeuge — als Anteil am Basispreis oder fester Euro-Betrag, gedeckelt in % des Basispreises.'
        );
        grpEquip.appendChild(mkPrToggleRow(
            'Nur Favoriten-Gewichte',
            () => !!pr.onlyFavoriteWeights,
            v => { pr.onlyFavoriteWeights = v; },
            'Nur Ausstattungen mit Stern zählen für die Preis-Korrektur — alle anderen Gewichte werden ignoriert.',
            // Gewichts-Übersicht unten und ⚖-Badges im Reiter Ausstattung hängen daran.
            () => {
                renderAusstattung();
                renderConfig();
            }
        ));
        grpEquip.appendChild(mkPrToggleRow(
            'Aufschlag in % vom Basispreis',
            () => pr.aufschlagModus !== 'euro',
            v => { pr.aufschlagModus = v ? 'prozent' : 'euro'; },
            'Aufschlag je Ausstattungspunkt umstellen: an = Anteil am Basispreis (skaliert mit dem Fahrzeugwert), '
                + 'aus = fester Euro-Betrag. Bewertungen ändern sich dadurch.',
            () => renderConfig()
        ));
        const equipGrid = mkPrGridIn(grpEquip);
        if (pr.aufschlagModus === 'euro') {
            equipGrid.appendChild(mkPrNumberField('€ pro Ausstattungspunkt', 'punktZuEuro', 100, 5000, {
                impact: true,
                warn: 'Direkter Multiplikator: 1 Punkt mehr Ausstattung ≈ so viele Euro höherer Erwartungspreis.'
            }));
        } else {
            equipGrid.appendChild(mkPrNumberField('% vom Basispreis pro Punkt', 'punktZuProzent', 0.5, 10, {
                impact: true,
                step: 0.5,
                display: v => Math.round(v * 1000) / 10,
                parse: v => {
                    const n = parseFloat(String(v).replace(',', '.'));
                    if (!Number.isFinite(n)) return pr.punktZuProzent;
                    return Math.round(Math.max(0.5, Math.min(10, n)) * 10) / 1000;
                },
                warn: '1 Punkt mehr Ausstattung ≈ so viel Prozent des Basispreises höherer Erwartungspreis '
                    + '(bei 20.000 € und 3 % also 600 €).'
            }));
        }
        equipGrid.appendChild(mkPrNumberField('Max. Ausstattungs-Korrektur (%)', 'maxAdjustPct', 5, 25, {
            impact: true,
            step: 1,
            display: v => Math.round(v * 100),
            parse: v => clampInt(v, 5, 25, Math.round(pr.maxAdjustPct * 100)) / 100,
            warn: 'Deckelt, wie stark die Ausstattung den erwarteten Preis nach oben/unten schieben darf.'
        }));

        // Selten gebraucht — standardmäßig eingeklappt, wird am Ende der Sektion angehängt.
        const prAdvanced = document.createElement('details');
        prAdvanced.className = 'mc-pr-advanced';
        const prAdvSummary = document.createElement('summary');
        prAdvSummary.textContent = 'Erweitert: Cache-Key';
        prAdvanced.appendChild(prAdvSummary);
        const prAdvHint = document.createElement('div');
        prAdvHint.className = 'mc-pr-group-hint';
        prAdvHint.textContent = 'Wie zwischengespeicherte Vergleichsgruppen wiedergefunden werden. Nur bei Bedarf ändern.';
        prAdvanced.appendChild(prAdvHint);
        prAdvanced.appendChild(mkPrToggleRow(
            'Cache-Key: km berücksichtigen',
            () => pr.keyUseMileage !== false,
            v => { pr.keyUseMileage = v; },
            'Wenn aus: Kilometerstand wird beim Cache-Matching ignoriert.'
        ));
        prAdvanced.appendChild(mkPrToggleRow(
            'Cache-Key: EZ berücksichtigen',
            () => pr.keyUseYear !== false,
            v => { pr.keyUseYear = v; },
            'Wenn aus: Erstzulassungsjahr wird beim Cache-Matching ignoriert.'
        ));
        prAdvanced.appendChild(mkPrToggleRow(
            'Cache-Key: Leistung berücksichtigen',
            () => pr.keyUsePower !== false,
            v => { pr.keyUsePower = v; },
            'Wenn aus: Leistung (kW/PS) wird beim Cache-Matching ignoriert.'
        ));
        const advGrid = mkPrGridIn(prAdvanced);
        advGrid.appendChild(mkPrNumberField('Cache-Key km-Schritt', 'keyKmBucket', 500, 50000, {
            impact: true,
            step: 500,
            warn: 'Rundet km im Cache-Key auf diesen Schritt (größer = tolerantere Cache-Treffer).'
        }));
        advGrid.appendChild(mkPrNumberField('Cache-Key EZ-Schritt (Jahre)', 'keyYearBucket', 1, 5, {
            impact: true,
            step: 1,
            warn: 'Rundet Erstzulassung im Cache-Key auf diesen Schritt.'
        }));
        advGrid.appendChild(mkPrNumberField('Cache-Key kW-Schritt', 'keyPowerBucket', 1, 50, {
            impact: true,
            step: 1,
            warn: 'Rundet Leistung im Cache-Key auf diesen Schritt (größer = toleranter).'
        }));

        const thTitle = document.createElement('div');
        thTitle.className = 'mc-lo-section-title';
        thTitle.style.marginTop = '12px';
        thTitle.textContent = 'Preis-Stufen (Abweichung vom erwarteten Preis)';
        prBody.appendChild(thTitle);
        const thHint = document.createElement('div');
        thHint.className = 'mc-feature-desc';
        thHint.textContent = 'Grenzen in % unter/über dem ausstattungsbereinigten Erwartungspreis. „Hoher Preis“ gilt für alles darüber.';
        prBody.appendChild(thHint);
        const thWrap = document.createElement('div');
        thWrap.className = 'mc-pr-thresholds';
        pr.thresholds.slice(0, 4).forEach((th, i) => {
            const row = document.createElement('div');
            row.className = 'mc-pr-threshold-row';
            const lab = document.createElement('span');
            lab.textContent = PRICE_RATING_LEVELS[i].label + ' bis';
            const inp = document.createElement('input');
            inp.type = 'number';
            inp.className = 'mc-input';
            inp.step = '1';
            inp.value = String(Math.round(th.maxPct * 100));
            inp.addEventListener('change', async () => {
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
                    showToast('Grenze muss zwischen der vorherigen und der nächsten Stufe liegen.', 'warn');
                    inp.value = String(Math.round(prev * 100));
                    return;
                }
                if (next === prev) return;
                const ok = await confirmPrImpact(
                    'Schwelle „' + PRICE_RATING_LEVELS[i].label + '“: '
                    + Math.round(prev * 100) + '% → ' + Math.round(next * 100) + '%. '
                    + 'Verschiebt die gesamte 5-Stufen-Einteilung.'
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
        const thHigh = document.createElement('div');
        thHigh.className = 'mc-pr-threshold-row';
        thHigh.style.opacity = '0.7';
        thHigh.textContent = PRICE_RATING_LEVELS[4].label + ': alles darüber';
        thWrap.appendChild(thHigh);
        prBody.appendChild(thWrap);

        const grpWeights = mkPrGroup(
            'Ausstattungs-Gewichte',
            'Gepflegt wird das Gewicht direkt am Eintrag im Reiter Ausstattung (Feld „Preisgewicht“). '
            + 'Hier die Einträge, die aktuell zählen — Klick springt zum Eintrag.'
        );
        const weighted = aktuelleAusstattungsKonfig
            .map((item, idx) => ({ item, idx, w: wirksamesPreisGewicht(item) }))
            .filter(x => x.item && x.item.aktiv !== false && x.w > 0)
            .sort((a, b) => b.w - a.w || (a.item.anzeige || '').localeCompare(b.item.anzeige || '', 'de'));
        const wtSummary = document.createElement('div');
        wtSummary.className = 'mc-pr-weight-summary';
        if (!weighted.length) {
            const empty = document.createElement('div');
            empty.className = 'mc-pr-group-hint';
            empty.textContent = pr.onlyFavoriteWeights
                ? 'Keine Favoriten mit Gewicht — „Nur Favoriten-Gewichte“ ist an.'
                : 'Keine Ausstattung mit Gewicht — die Bewertung ignoriert Ausstattungsunterschiede.';
            wtSummary.appendChild(empty);
        }
        weighted.forEach(({ item, idx, w }) => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'mc-pr-weight-chip';
            chip.title = 'Im Reiter Ausstattung bearbeiten';
            const name = document.createElement('span');
            name.textContent = item.anzeige || '(ohne Anzeige)';
            const wt = document.createElement('span');
            wt.className = 'mc-pr-weight-chip__w';
            wt.textContent = fmtGewicht(w);
            chip.appendChild(name);
            chip.appendChild(wt);
            chip.addEventListener('click', () => jumpToAusEntry(idx));
            wtSummary.appendChild(chip);
        });
        grpWeights.appendChild(wtSummary);

        const wtBulk = document.createElement('div');
        wtBulk.className = 'mc-pr-actions';
        wtBulk.appendChild(mkBtn('prem', 'Premium-Defaults setzen', async () => {
            const ok = await confirmPrImpact(
                'Setzt für alle bekannten Premium-Ausstattungen (HUD, 360°, B&O, …) die Standard-Gewichte. '
                + 'Eigene Gewichte > 0 bleiben erhalten; bewusst ausgeschaltete (0) werden wieder auf Standard gesetzt.'
            );
            if (!ok) return;
            pushUndo({ kind: 'ausstattung', data: snapshotAus() });
            aktuelleAusstattungsKonfig = applyPreisGewichtDefaults(aktuelleAusstattungsKonfig, false);
            markDirty();
            renderAusstattung();
            renderConfig();
            showToast('Premium-Gewichte übernommen', 'success');
        }));
        wtBulk.appendChild(mkBtn('clearw', 'Alle Gewichte auf 0', async () => {
            const ok = await confirmPrImpact(
                'Alle Ausstattungs-Gewichte werden auf 0 (= aus) gesetzt — die Preisbewertung ignoriert dann Ausstattungs-Unterschiede.'
            );
            if (!ok) return;
            pushUndo({ kind: 'ausstattung', data: snapshotAus() });
            aktuelleAusstattungsKonfig = clearAllPreisGewichte(aktuelleAusstattungsKonfig);
            markDirty();
            renderAusstattung();
            renderConfig();
            showToast('Alle Gewichte auf 0 gesetzt', 'success');
        }));
        grpWeights.appendChild(wtBulk);

        prBody.appendChild(prAdvanced);

        prCard.appendChild(prBody);

        const prSec = document.createElement('div');
        prSec.className = 'mc-config-section';
        const prSecTitle = document.createElement('div');
        prSecTitle.className = 'mc-config-section-title';
        prSecTitle.textContent = 'Preisbewertung';
        prSec.appendChild(prSecTitle);
        prSec.appendChild(prCard);
        mountConfigSection('price', prSec);

        function appendPriceDebugSection() {
            const dbgCfg = getDebugConfig(aktuelleFeatureFlags);
            if (!dbgCfg.enabled && !configDebugUiUnlocked) return;
            const areAllScopesEnabled = (cfg) => {
                const scopes = (cfg && cfg.scopes) || {};
                return DEBUG_SCOPE_DEFINITIONS.every(def => scopes[def.key] === true);
            };
            /** Debug wirkt sofort, übernimmt aber nur den Debug-Teil — offene Änderungen bleiben. */
            const afterDebugPersist = (toastMsg) => {
                syncDebugFromStorage();
                renderConfig();
                if (toastMsg) showToast(toastMsg, 'success');
            };
            const dbgSec = document.createElement('div');
            dbgSec.className = 'mc-config-section';
            const dbgTitle = document.createElement('div');
            dbgTitle.className = 'mc-config-section-title';
            dbgTitle.textContent = 'Debug (Entwickler)';
            dbgSec.appendChild(dbgTitle);
            const dbgCard = document.createElement('div');
            dbgCard.className = 'mc-card mc-list-order-card';
            const dbgDesc = document.createElement('div');
            dbgDesc.className = 'mc-feature-desc';
            dbgDesc.textContent = 'Schreibt modulare Debug-Infos in die Browser-Konsole. Schalter wirken sofort '
                + '(ohne Speichern) und lassen offene Änderungen unberührt. '
                + '5× auf den Einleitungstext oben klicken blendet diesen Bereich aus und schaltet dabei alle '
                + 'Debug-Ausgaben ab. Beim nächsten Öffnen ist er nur sichtbar, wenn ein Modul oder die Log-Cards an sind.';
            dbgCard.appendChild(dbgDesc);
            const dbgRow = document.createElement('div');
            dbgRow.className = 'mc-pr-actions';
            dbgRow.style.marginTop = '10px';
            const dbgOff = mkBtn('dbg-off', 'Debug ausschalten', () => {
                const scopes = {};
                DEBUG_SCOPE_DEFINITIONS.forEach(def => { scopes[def.key] = false; });
                persistDebugConfig({ enabled: false, showSrpLogCard: false, scopes });
                syncDebugLogCardsOnPage();
                afterDebugPersist('Debug-Modus deaktiviert');
            });
            const allOnNow = areAllScopesEnabled(dbgCfg);
            const dbgAllOn = mkBtn('dbg-all-on', allOnNow ? 'Alle Module aus' : 'Alle Module an', () => {
                const nextAllOn = !areAllScopesEnabled(getDebugConfig(aktuelleFeatureFlags));
                const scopes = {};
                DEBUG_SCOPE_DEFINITIONS.forEach(def => { scopes[def.key] = nextAllOn; });
                persistDebugDerived({ scopes });
                afterDebugPersist(nextAllOn ? 'Alle Debug-Module aktiviert' : 'Alle Debug-Module deaktiviert');
            });
            const onVip = isVehicleDetailPage();
            const onSrp = isSearchResultsPage();
            const dbgLog = mkBtn('dbg-log', 'Kohorte jetzt loggen', () => {
                runManualCohortLog();
            });
            dbgLog.disabled = !onVip;
            if (!onVip) dbgLog.title = 'Nur auf einer Fahrzeugdetailseite verfügbar';
            const dbgSrpLog = mkBtn('dbg-srp-log', 'SRP-Status jetzt loggen', () => {
                runManualSrpStatusLog();
            });
            dbgSrpLog.disabled = !onSrp;
            if (!onSrp) dbgSrpLog.title = 'Nur auf einer Suchergebnisseite verfügbar';
            const srpLogCardsOn = isSrpLogCardEnabled(aktuelleFeatureFlags);
            const dbgSrpCard = mkBtn(
                'toggle',
                'Debug-Log-Cards: ' + (srpLogCardsOn ? 'an' : 'aus'),
                () => {
                    const nextOn = !isSrpLogCardEnabled(aktuelleFeatureFlags);
                    persistDebugDerived({ showSrpLogCard: nextOn });
                    syncDebugLogCardsOnPage();
                    if (nextOn) {
                        appendSrpDebugLog('info', 'Debug-Log-Cards aktiviert', {
                            page: isSearchResultsPage() ? 'srp' : (isVehicleDetailPage() ? 'detail' : 'other'),
                        });
                    }
                    afterDebugPersist('Debug-Log-Cards ' + (nextOn ? 'aktiviert' : 'deaktiviert'));
                }
            );
            dbgAllOn.classList.toggle('mc-btn--toggle-active', allOnNow);
            dbgAllOn.setAttribute('aria-pressed', allOnNow ? 'true' : 'false');
            dbgSrpCard.classList.toggle('mc-btn--toggle-active', srpLogCardsOn);
            dbgSrpCard.setAttribute('aria-pressed', srpLogCardsOn ? 'true' : 'false');
            dbgRow.appendChild(dbgOff);
            dbgRow.appendChild(dbgAllOn);
            dbgRow.appendChild(dbgLog);
            dbgRow.appendChild(dbgSrpLog);
            dbgRow.appendChild(dbgSrpCard);
            dbgCard.appendChild(dbgRow);

            const scopeList = document.createElement('div');
            scopeList.className = 'mc-pr-actions';
            scopeList.style.marginTop = '10px';
            DEBUG_SCOPE_DEFINITIONS.forEach(def => {
                const scopeOn = getDebugConfig(aktuelleFeatureFlags).scopes[def.key] === true;
                const btn = mkBtn(
                    'dbg-scope-' + def.key,
                    def.label + ': ' + (scopeOn ? 'an' : 'aus'),
                    () => {
                        const nowCfg = getDebugConfig(aktuelleFeatureFlags);
                        const next = !nowCfg.scopes[def.key];
                        persistDebugDerived({ scopes: { [def.key]: next } });
                        afterDebugPersist(def.label + (next ? ' Debug aktiv' : ' Debug aus'));
                    }
                );
                btn.classList.toggle('mc-btn--toggle-active', scopeOn);
                btn.setAttribute('aria-pressed', scopeOn ? 'true' : 'false');
                scopeList.appendChild(btn);
            });
            dbgCard.appendChild(scopeList);
            dbgSec.appendChild(dbgCard);
            mountConfigSection('debug', dbgSec);
        }
        appendPriceDebugSection();
    }

    /** Validation + footer status */
    let allIssues = [];

    function collectValidation() {
        const issues = [];
        aktuelleAusstattungsKonfig.forEach((item, idx) => {
            cardIssuesAus(idx, item).forEach(msg => issues.push('[Ausstattung #' + (idx + 1) + '] ' + msg));
        });
        aktuelleTechKonfigurationen.forEach((item, idx) => {
            cardIssuesTech(item).forEach(msg => issues.push('[Tech #' + (idx + 1) + '] ' + msg));
        });
        aktuelleMergeGruppen.forEach((g, idx) => {
            cardIssuesMerge(g).forEach(msg => issues.push('[Merge #' + (idx + 1) + '] ' + msg));
        });
        return issues;
    }

    function refreshValidationUI() {
        allIssues = collectValidation();
        if (allIssues.length === 0) {
            statusBtn.className = 'mc-status-btn mc-status-ok';
            statusBtn.textContent = '✔ Alles ok';
        } else {
            statusBtn.className = 'mc-status-btn mc-status-warn';
            statusBtn.textContent = '⚠ ' + allIssues.length + ' Hinweis' + (allIssues.length !== 1 ? 'e' : '');
        }
    }

    let issuePopoverOpen = false;
    statusBtn.addEventListener('click', () => {
        issuePopoverOpen = !issuePopoverOpen;
        if (!issuePopoverOpen || allIssues.length === 0) {
            issuePop.classList.remove('mc-issue-pop--open');
            issuePop.innerHTML = '';
            return;
        }
        issuePop.innerHTML = '<strong>Validierung</strong><ul>'
            + allIssues.slice(0, 40).map(t => '<li>' + t.replace(/</g, '&lt;') + '</li>').join('')
            + (allIssues.length > 40 ? '<li>…</li>' : '')
            + '</ul>';
        issuePop.classList.add('mc-issue-pop--open');
    });

    popup.addEventListener('click', e => {
        if (!issuePop.contains(e.target) && e.target !== statusBtn) {
            issuePop.classList.remove('mc-issue-pop--open');
        }
    });

    function updateTabBadges() {
        const { a, t } = countAusaktiv();
        if (tabButtons[0]) {
            tabButtons[0].labelSpan.textContent = 'Ausstattung';
            tabButtons[0].badge.textContent = '[' + a + ' / ' + t + ']';
        }
        const ta = aktuelleTechKonfigurationen.filter(i => i.aktiv).length;
        const tt = aktuelleTechKonfigurationen.length;
        if (tabButtons[1]) {
            tabButtons[1].labelSpan.textContent = 'Tech-Daten';
            tabButtons[1].badge.textContent = '[' + ta + ' / ' + tt + ']';
        }
        const ma = aktuelleMergeGruppen.filter(g => g.aktiv !== false).length;
        const tm = aktuelleMergeGruppen.length;
        if (tabButtons[2]) {
            tabButtons[2].labelSpan.textContent = 'Merge-Gruppen';
            tabButtons[2].badge.textContent = '[' + ma + ' / ' + tm + ']';
        }
        if (tabButtons[3]) {
            tabButtons[3].labelSpan.textContent = 'Import / Export';
            tabButtons[3].badge.textContent = '';
        }
        if (tabButtons[4]) {
            tabButtons[4].labelSpan.textContent = 'Config';
            tabButtons[4].badge.textContent = '';
        }
    }

    /** Save */
    saveBtn.addEventListener('click', async () => {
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
            const preview = issuesTxt.slice(0, 10).join('\n') + (issuesTxt.length > 10 ? '\n…und ' + (issuesTxt.length - 10) + ' weitere' : '');
            const okSave = await confirmAsync('Es gibt Hinweise:\n\n' + preview + '\n\nTrotzdem speichern?');
            if (!okSave) {
                refreshValidationUI();
                return;
            }
        }
        aktuelleFeatureFlags.listOrder = mergeListOrder(aktuelleFeatureFlags.listOrder);
        aktuelleFeatureFlags.srpSort = mergeSrpSort(aktuelleFeatureFlags.srpSort);
        aktuelleFeatureFlags.priceRating = mergePriceRating(aktuelleFeatureFlags.priceRating);
        aktuelleFeatureFlags.debug = mergeDebugConfig(aktuelleFeatureFlags.debug, aktuelleFeatureFlags);
        aktuelleFeatureFlags.priceRatingDebug = aktuelleFeatureFlags.debug.enabled
            && aktuelleFeatureFlags.debug.scopes.price === true;
        aktuelleFeatureFlags.priceRatingPerfDebug = aktuelleFeatureFlags.debug.enabled
            && aktuelleFeatureFlags.debug.scopes.perf === true;
        applySaveOrdering(
            aktuelleAusstattungsKonfig,
            aktuelleTechKonfigurationen,
            aktuelleFeatureFlags.listOrder
        );
        aktuelleMergeGruppen.sort((x, y) => (x.basis || '').localeCompare(y.basis || ''));

        speichereConfig(STORAGE_KEYS.config, aktuelleAusstattungsKonfig);
        speichereConfig(STORAGE_KEYS.techConfig, aktuelleTechKonfigurationen);
        speichereConfig(STORAGE_KEYS.mergeGroups, aktuelleMergeGruppen);
        speichereConfig(STORAGE_KEYS.featureFlags, aktuelleFeatureFlags);
        speichereConfig(STORAGE_KEYS.version, SCHEMA_VERSION);

        // Kopien statt Referenzen: sonst wirkten spätere, noch ungespeicherte
        // Popup-Änderungen sofort live (und „Abbrechen“ nähme sie nicht zurück).
        const srpSortBefore = JSON.stringify(mergeSrpSort(runtimeState.featureFlags.srpSort));
        runtimeState.suchKonfigurationen = JSON.parse(JSON.stringify(aktuelleAusstattungsKonfig));
        runtimeState.techDataKonfigurationen = JSON.parse(JSON.stringify(aktuelleTechKonfigurationen));
        runtimeState.mergeGruppenConfig = JSON.parse(JSON.stringify(aktuelleMergeGruppen));
        runtimeState.featureFlags = JSON.parse(JSON.stringify(aktuelleFeatureFlags));
        // JSON macht aus der letzten Schwelle (Infinity) null — merge stellt sie wieder her.
        runtimeState.featureFlags.priceRating = mergePriceRating(runtimeState.featureFlags.priceRating);
        refreshMapsLinkBehavior();

        refreshSaveBaseline();
        dirty = false;
        undoStack.length = 0;
        syncUndoBtn();
        syncSaveBtn();
        saveBtn.disabled = true;
        saveBtn.textContent = '✔ Gespeichert';
        showToast('Konfiguration gespeichert — Popup bleibt offen.', 'success');
        if (isSearchResultsPage()
            && JSON.stringify(mergeSrpSort(runtimeState.featureFlags.srpSort)) !== srpSortBefore) {
            resetSrpSortOverrideAndApply();
        }
        clearResults();
        clearPriceRatingUi();
        invalidateAndRefreshVehicleResults();
        // Das Entfernen eigener Knoten löst keinen Observer-Lauf aus: selbst neu anstoßen.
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
        console.error('[mobilede] Konfig-Popup: Fehler beim Rendern', popupRenderErr);
        showToast('Popup teilweise fehlerhaft — siehe Browser-Konsole (F12)', 'error');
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
            farbe: '#66ff66',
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
        overlay.style.opacity = '1';
        if (tabButtons[0]) tabButtons[0].btn.focus();
    });
}

// ============================================================
