import {
    PRICE_RATING_LEVELS, PRICE_RATING_DEFAULT, DEFAULT_PREIS_GEWICHT_BY_ANZEIGE,
    PRICE_COHORT_CACHE_PREFIX, PRICE_RATING_CACHE_PREFIX, PRICE_RATING_UI_CACHE_PREFIX,
    PRICE_VIP_EQUIP_CACHE_PREFIX, PRICE_DATA_STORE_KEY, PRICE_DATA_STORE_VERSION,
    PRICE_DATA_STORE_MAX_ADS, PRICE_DATA_STORE_MAX_COHORTS, MAKE_MODEL_CACHE_PREFIX,
    MAKE_MODEL_AD_CACHE_PREFIX, MAKE_NAMES_CACHE_KEY, PRICE_COHORT_CACHE_TTL_MS,
    PRICE_RATING_UI_CACHE_TTL_MS, DEBUG_SCOPE_PREFIX, PRICE_COHORT_NARROW_SPREAD,
} from '../../config/constants.js';
import { getUnsafeWindow } from '../../platform/page-window.js';
import { cleanText, tokenize } from '../../core/text/normalize.js';
import { collectConfigMatches } from '../../core/search/config-matches.js';
import { classifyDescription } from '../../core/dom/sources.js';
import { getDescriptionEl, getFeatureItems, getTechDataDl, queryVisible } from '../../core/dom/selectors.js';
import { extractRawEquipmentItems, findConfigEntryForRawLabel } from '../../core/search/automode.js';
import { runtimeState } from '../../config/runtime-state.js';
import { debugLog, isDebugEnabled, getPriceRating, isPriceRatingEnabled } from '../../config/feature-flags/index.js';
import { isSearchResultsPage, isVehicleDetailPage } from '../../core/page-context.js';
import { requestIdle } from '../../core/util/request-idle.js';

export { isVehicleDetailPage };

export function isPriceRatingDebugEnabled() {
    return isDebugEnabled('price');
}

export function priceRatingDebugLog(...args) {
    if (!isPriceRatingDebugEnabled()) return;
    debugLog('price', ...args);
}

export function isPriceRatingPerfDebugEnabled() {
    return isDebugEnabled('perf');
}

export function pricePerfMarkStart() {
    return (typeof performance !== 'undefined' && performance.now)
        ? performance.now()
        : Date.now();
}

export function pricePerfMarkEnd(label, startMs, warnMs) {
    const end = (typeof performance !== 'undefined' && performance.now)
        ? performance.now()
        : Date.now();
    const duration = Math.round((end - startMs) * 10) / 10;
    if (isPriceRatingPerfDebugEnabled()) {
        const level = duration >= (warnMs || 50) ? 'warn' : 'info';
        const prefix = DEBUG_SCOPE_PREFIX.perf || '[mobilede Perf]';
        console[level](prefix, label, duration + 'ms');
    }
    return duration;
}

export function getAdIdFromUrl(href) {
    const u = new URL(href || location.href);
    const id = u.searchParams.get('id');
    if (id) return String(id);
    const m = u.pathname.match(/\/auto-inserat\/([^/]+)/);
    return m ? m[1] : null;
}

export function getPageInitialState() {
    try {
        const st = getUnsafeWindow().__INITIAL_STATE__;
        return st && typeof st === 'object' ? st : null;
    } catch (e) {
        return null;
    }
}

export function getVipAdFromState(adId) {
    const id = adId || getAdIdFromUrl();
    if (!id) return null;
    const state = getPageInitialState();
    const ad = state?.search?.vip?.ads?.[id]?.data?.ad;
    return ad || null;
}

export function parseEuroAmount(str) {
    if (str == null) return null;
    if (typeof str === 'number' && !Number.isNaN(str)) return str;
    const m = String(str).replace(/\s/g, '').replace(/\./g, '').replace(',', '.').match(/([\d.]+)/);
    return m ? parseFloat(m[1]) : null;
}

export function parseKm(str) {
    if (!str) return null;
    const m = String(str).replace(/\s/g, '').match(/([\d.]+)/);
    return m ? parseInt(m[1].replace(/\./g, ''), 10) : null;
}

export function parseYear(str) {
    if (!str) return null;
    const m = String(str).match(/(19|20)\d{2}/);
    return m ? parseInt(m[0], 10) : null;
}

/** mobile.de pw-Parameter = Leistung in kW (nicht PS). */
export const PS_TO_KW = 0.73549875;

export function parsePower(str) {
    if (str == null || str === '') return { kw: null, ps: null };
    const s = String(str);
    const kwM = s.match(/([\d.,]+)\s*kW/i);
    const psM = s.match(/([\d.,]+)\s*PS/i);
    // Deutsche Notation wie in `parseEuroAmount`: Punkt trennt Tausender,
    // Komma ist das Dezimalzeichen. Beide zu entfernen machte aus „150,5 kW“
    // 1505 kW; `(\d+)` ohne Punkt las „736 kW (1.001 PS)“ als 1 PS, weil nur
    // die Ziffern hinter dem Tausenderpunkt übrig blieben.
    const kwRaw = kwM ? parseFloat(kwM[1].replace(/\./g, '').replace(',', '.')) : NaN;
    const psRaw = psM ? parseFloat(psM[1].replace(/\./g, '').replace(',', '.')) : NaN;
    let kw = Number.isFinite(kwRaw) ? Math.round(kwRaw) : null;
    let ps = Number.isFinite(psRaw) ? Math.round(psRaw) : null;
    if (kw == null && ps != null) kw = Math.round(ps * PS_TO_KW);
    if (ps == null && kw != null) ps = Math.round(kw / PS_TO_KW);
    return {
        kw: Number.isFinite(kw) && kw > 0 ? kw : null,
        ps: Number.isFinite(ps) && ps > 0 ? ps : null
    };
}

export function parsePs(str) {
    return parsePower(str).ps;
}

export function attrByTag(attributes, tag) {
    if (!Array.isArray(attributes)) return null;
    const a = attributes.find(x => x && x.tag === tag);
    return a ? a.value : null;
}

export function resolveNumericId(v) {
    if (v == null || v === '') return null;
    const n = typeof v === 'number' ? v : parseInt(String(v), 10);
    return Number.isFinite(n) && n > 0 ? String(n) : null;
}

/** mobile.de ms-Parameter: makeId;modelId;modelGroupId; (numerische IDs, nicht Anzeigenamen). */
export function parseMsParam(ms) {
    if (!ms || typeof ms !== 'string') return null;
    const parts = ms.split(';');
    const makeId = (parts[0] || '').trim();
    if (!makeId || !/^\d+$/.test(makeId)) return null;
    const modelId = (parts[1] || '').trim();
    const modelGroupId = (parts[2] || '').trim();
    return {
        makeId,
        modelId: modelId && /^\d+$/.test(modelId) ? modelId : null,
        modelGroupId: modelGroupId && /^\d+$/.test(modelGroupId) ? modelGroupId : null
    };
}

export function formatMsParam(makeId, modelId, modelGroupId) {
    const m = resolveNumericId(makeId);
    if (!m) return null;
    const mod = resolveNumericId(modelId);
    const grp = resolveNumericId(modelGroupId);
    if (mod) return m + ';' + mod + ';' + (grp || '') + ';';
    return m + ';;;';
}

export function getMsFromPageUrl(href) {
    try {
        const u = new URL(href || location.href);
        return u.searchParams.get('ms');
    } catch (e) {
        return null;
    }
}

export function extractIdsFromAd(ad) {
    if (!ad) return {};
    const makeId = resolveNumericId(
        ad.makeId ?? ad.make?.id ?? ad.make?.key ?? ad.vehicle?.makeId
    );
    const modelId = resolveNumericId(
        ad.modelId ?? ad.model?.id ?? ad.model?.key ?? ad.vehicle?.modelId
    );
    const modelGroupId = resolveNumericId(
        ad.modelGroupId ?? ad.modelGroup?.id ?? ad.vehicle?.modelGroupId
    );
    return { makeId, modelId, modelGroupId };
}

export function normalizeMakeModelLabel(s) {
    return cleanText(s || '').replace(/\s+/g, ' ').trim();
}

export function scoreMakeModelLabelMatch(label, target) {
    const l = normalizeMakeModelLabel(label);
    const t = normalizeMakeModelLabel(target);
    if (!l || !t) return -1;
    if (l === t) return 1000;
    if (l.startsWith(t)) return 500 + t.length;
    if (t.startsWith(l)) return 100 + l.length;
    return -1;
}

export function matchSelectOptionValue(selectEl, target) {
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

export function readMakeModelCache(makeId) {
    try {
        const raw = sessionStorage.getItem(MAKE_MODEL_CACHE_PREFIX + makeId);
        return raw ? JSON.parse(raw) : null;
    } catch (e) {
        return null;
    }
}

export function writeMakeModelCache(makeId, map) {
    try {
        sessionStorage.setItem(MAKE_MODEL_CACHE_PREFIX + makeId, JSON.stringify(map));
    } catch (e) { /* noop */ }
}

export function readAdMakeModelCache(adId) {
    if (!adId) return null;
    try {
        const raw = sessionStorage.getItem(MAKE_MODEL_AD_CACHE_PREFIX + adId);
        return raw ? JSON.parse(raw) : null;
    } catch (e) {
        return null;
    }
}

export function writeAdMakeModelCache(adId, data) {
    if (!adId || !data) return;
    try {
        sessionStorage.setItem(MAKE_MODEL_AD_CACHE_PREFIX + adId, JSON.stringify(data));
    } catch (e) { /* noop */ }
}

export function modelIdFromCache(map, modelName) {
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

/** Lädt Modell-Optionen für Marke (select[name=md]) – IDs wie auf mobile.de-Suche. */
export function loadModelOptionsForMakeId(makeId) {
    const cached = readMakeModelCache(makeId);
    if (cached && Object.keys(cached).length > 2) {
        return Promise.resolve(cached);
    }
    return new Promise(resolve => {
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
                const label = (opt.textContent || '').trim();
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
        mk.dispatchEvent(new Event('change', { bubbles: true }));
        const startToken = priceRatingFetchToken;
        let tries = 0;
        const poll = () => {
            // Ohne diesen Abbruch lief der Poll nach einer SPA-Navigation bis
            // zu vier Sekunden weiter und schrieb die Modell-Liste einer
            // fremden Seite unter `makeId` in den Cache.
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

export function applyMakeModelIdsToProfile(profile, makeId, modelId, modelGroupId) {
    if (!profile) return profile;
    const mk = resolveNumericId(makeId);
    const md = resolveNumericId(modelId);
    const mg = resolveNumericId(modelGroupId);
    if (mk) profile.makeId = mk;
    if (md) profile.modelId = md;
    if (mg) profile.modelGroupId = mg;
    profile.searchMs = formatMsParam(profile.makeId, profile.modelId, profile.modelGroupId) || profile.searchMs || '';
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

    // Auf der Detailseite gibt es die Auswahlfelder nicht; dort greift die in
    // der Sitzung gemerkte Markenliste, sonst bliebe die Vergleichssuche ohne
    // Marken- und Modellfilter und lieferte fremde Fahrzeuge.
    let makeId = profile.makeId
        || matchSelectOptionValue(document.querySelector('select[name="mk"]'), profile.make)
        || getMakeIdByName(profile.make);
    if (!makeId) return profile;

    let modelId = profile.modelId
        || matchSelectOptionValue(document.querySelector('select[name="md"]'), profile.model);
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

export function enrichProfileWithSearchMs(profile, adId) {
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

export function buildVehicleProfileFromAd(ad, adId) {
    if (!ad) return null;
    const attrs = ad.attributes || [];
    const ids = extractIdsFromAd(ad);
    const power = parsePower(attrByTag(attrs, 'power'));
    return {
        id: String(adId || ad.id || getAdIdFromUrl() || ''),
        make: ad.make || '',
        model: ad.model || '',
        makeId: ids.makeId || '',
        modelId: ids.modelId || '',
        modelGroupId: ids.modelGroupId || '',
        searchMs: formatMsParam(ids.makeId, ids.modelId, ids.modelGroupId) || '',
        modelRange: attrByTag(attrs, 'modelRange') || '',
        trimLine: attrByTag(attrs, 'trimLine') || '',
        title: ad.title || '',
        subTitle: ad.subTitle || '',
        priceGross: ad.price?.grossAmount ?? parseEuroAmount(ad.price?.gross),
        mileageKm: parseKm(attrByTag(attrs, 'mileage')),
        firstRegistrationYear: parseYear(attrByTag(attrs, 'firstRegistration')),
        powerKw: power.kw,
        powerPs: power.ps,
        fuel: attrByTag(attrs, 'fuel') || '',
        transmission: attrByTag(attrs, 'transmission') || '',
        category: attrByTag(attrs, 'category') || '',
        features: Array.isArray(ad.features) ? ad.features : [],
        priceRating: ad.priceRating || null,
        attributes: attrs
    };
}

/**
 * Anker für VIP-Preisbewertung: Sidebar-Preiszeile (48.950 € / Guter Preis),
 * nicht die ausführliche Preis-Box weiter unten mit Finanzierung.
 */
export function getVipPriceRatingAnchor() {
    // Sichtbare Sidebar-Box zuerst: `main-cta-box` enthält Preiszeile, Händler
    // und Aktionen. Ohne diesen Pfad blieb nur die `vip-price-box` weiter unten
    // im Inhalt übrig — also genau die Finanzierungs-Box, die hier nicht
    // gemeint ist.
    //
    // `main-price-area` ist ein normaler Block; direktes Kind `label.parentElement`
    // dagegen eine flex-row (nowrap) mit genau Preis + nativem mobile.de-Badge als
    // einzigen zwei Kindern. Ein drittes, eigenes Kind quetscht dort Preis und Badge
    // zusammen — sichtbar als vertikal umbrechende Preisziffern. `area` verträgt das
    // zusätzliche Kind als neue Zeile, ohne die bestehenden zu stauchen.
    const cta = queryVisible('article[data-testid="main-cta-box"]');
    if (cta) {
        const area = cta.querySelector('[data-testid="main-price-area"]');
        if (area) return area;
        const label = cta.querySelector('[data-testid="vip-price-label"]');
        if (label) return label.parentElement || label;
    }
    const aside = document.querySelector('aside.iKWwq');
    if (aside) {
        const row = aside.querySelector('.wNWsk');
        if (row) return row;
        const label = aside.querySelector('[data-testid="vip-price-label"]');
        if (label) {
            return label.closest('.wNWsk') || label.parentElement || label;
        }
    }
    return queryVisible('[data-testid="vip-price-box"]')
        || document.querySelector('[data-testid="vip-price-box"]');
}

/**
 * Die Variante steht in der Kontaktbox direkt unter dem Titel („Audi S6“ /
 * „Avant 3.0 TDI, Matrix, Std-Hz., B&O“). Ein eigenes Merkmal hat sie nicht,
 * und das Nachbarelement des Titels ist leer — deshalb über die Textzeilen.
 */
export function readVipVariant(box, title) {
    if (!box || !title) return '';
    const lines = String(box.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
    const idx = lines.indexOf(title);
    // -1 (Titel taucht nicht wortgleich in der Box auf) darf nicht auf
    // lines[0] zurückfallen — das wäre die Titelzeile selbst, keine Variante.
    if (idx === -1) return '';
    const next = lines[idx + 1] || '';
    return /€/.test(next) ? '' : next;
}

function readVipTitleAndVariant(box) {
    const titleEl = queryVisible('[data-testid="vip-ad-title"]')
        || (box && box.querySelector('h1, h2, h3'))
        || document.querySelector('h1, h2');
    const title = titleEl ? (titleEl.textContent || '').replace(/\s+/g, ' ').trim() : '';
    return { title, subTitle: readVipVariant(box, title) };
}

/**
 * mobile.de liefert seine eigene Preisbewertung nicht mehr über
 * window.__INITIAL_STATE__, sondern serverseitig eingebettet in den
 * Next.js-Flight-Skripten der Seite — als JSON-Zeichenkette mit escapten
 * Anführungszeichen (\"priceRating\":{...}). Dieselben Skripte enthalten auch
 * die Karten der „Ähnliche Fahrzeuge"-Liste mit eigenem priceRating-Block,
 * deshalb zählt erst die direkt folgende Ad-ID als Treffer.
 */
export function extractNativePriceRatingFromScriptText(text, adId) {
    if (!text || !adId) return null;
    const needle = '\\"priceRating\\":{';
    let searchFrom = 0;
    while (true) {
        const start = text.indexOf(needle, searchFrom);
        if (start === -1) return null;
        const openBrace = start + needle.length - 1;
        const closeBrace = text.indexOf('}', openBrace);
        if (closeBrace === -1) return null;
        const idMatch = text.slice(closeBrace, closeBrace + 400).match(/\\"id\\":(\d+)/);
        if (idMatch && idMatch[1] === String(adId)) {
            const raw = text.slice(openBrace, closeBrace + 1).replace(/\\"/g, '"');
            try {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed.thresholdLabels) && typeof parsed.vehiclePriceOffset === 'number') {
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

export function readNativePriceRatingFromDom(adId) {
    if (!adId) return null;
    const scripts = document.querySelectorAll('script');
    for (const script of scripts) {
        const text = script.textContent;
        if (!text || !text.includes('priceRating')) continue;
        const rating = extractNativePriceRatingFromScriptText(text, adId);
        if (rating) return rating;
    }
    return null;
}

export function buildVehicleProfileDomFallback() {
    const id = getAdIdFromUrl();
    const box = queryVisible('article[data-testid="main-cta-box"]');
    const priceEl = (box && box.querySelector('[data-testid="vip-price-label"]'))
        || queryVisible('[data-testid="vip-price-label"]')
        || document.querySelector('[data-testid="vip-price-label"]');
    const priceGross = priceEl ? parseEuroAmount(priceEl.textContent) : null;
    const techDl = getTechDataDl();
    const attrs = {};
    if (techDl) {
        techDl.querySelectorAll('dt').forEach(dt => {
            const dd = dt.nextElementSibling;
            if (dd) attrs[dt.textContent.trim()] = dd.textContent.trim();
        });
    }
    const power = parsePower(attrs['Leistung']);
    const { title, subTitle } = readVipTitleAndVariant(box);
    // Ohne Marke und Modell beginnt der Kohortenschlüssel mit „|||“, die
    // Vergleichssuche läuft ohne Modellfilter und keine Zuordnung greift.
    const { make, model } = splitMakeModelFromTitle(title);
    priceRatingDebugLog('VIP-Profil aus Seiteninhalt', { title, subTitle, make, model });
    return {
        id: id || '',
        make,
        model,
        modelRange: attrs['Baureihe'] || '',
        trimLine: attrs['Ausstattungslinie'] || '',
        title,
        subTitle,
        priceGross,
        mileageKm: parseKm(attrs['Kilometerstand']),
        firstRegistrationYear: parseYear(attrs['Erstzulassung']),
        powerKw: power.kw,
        powerPs: power.ps,
        fuel: attrs['Kraftstoffart'] || '',
        transmission: attrs['Getriebe'] || '',
        category: attrs['Kategorie'] || '',
        features: getFeatureItems().map(li => li.textContent.trim()),
        priceRating: readNativePriceRatingFromDom(id),
        attributes: []
    };
}

export let vehicleProfileMemo = { key: '', ts: 0, profile: null };

export function getVehicleProfileMemoKey(adId) {
    const id = adId || getAdIdFromUrl() || '';
    const cfg = getPriceRating(runtimeState.featureFlags);
    const desc = isVehicleDetailPage() && getDescriptionEl()
        ? (getDescriptionEl().textContent || '').length
        : 0;
    return [
        location.pathname,
        id,
        cfg.onlyFavoriteWeights ? 1 : 0,
        cfg.kmToleranceAbs,
        cfg.yearTolerance,
        cfg.powerToleranceKw,
        desc
    ].join('|');
}

export function buildVehicleProfile(adId) {
    const memoKey = getVehicleProfileMemoKey(adId);
    const now = Date.now();
    if (vehicleProfileMemo.key === memoKey && (now - vehicleProfileMemo.ts) < 1200) {
        return vehicleProfileMemo.profile ? { ...vehicleProfileMemo.profile } : null;
    }
    const id = adId || getAdIdFromUrl();
    const ad = getVipAdFromState(id);
    let profile = null;
    if (ad) profile = buildVehicleProfileFromAd(ad, id);
    else if (isVehicleDetailPage()) profile = buildVehicleProfileDomFallback();
    const enriched = enrichProfileWithSearchMs(profile, id);
    // Ein Profil ohne Preis stammt aus noch nicht fertig gerendertem DOM.
    // Memoisiert hätte es den fehlenden Preis für bis zu 1,2 s festgeschrieben
    // und die Bewertung wäre auf dem alten Stand stehengeblieben.
    if (enriched && enriched.priceGross == null) {
        vehicleProfileMemo = { key: '', ts: 0, profile: null };
        return enriched;
    }
    vehicleProfileMemo = { key: memoKey, ts: now, profile: enriched ? { ...enriched } : null };
    return enriched;
}

export function getPreisGewichtForConfig(cfg, prCfg) {
    if (!cfg) return 0;
    const pr = prCfg || getPriceRating(runtimeState.featureFlags);
    if (pr.onlyFavoriteWeights && cfg.favorit !== true) return 0;
    // Eingetragene Zahl gilt — auch 0 (= bewusst aus). Nur ohne Eintrag greift der Standard.
    const w = cfg.preisGewicht;
    if (typeof w === 'number' && Number.isFinite(w)) return w > 0 ? w : 0;
    const key = (cfg.anzeige || '').trim().toLowerCase();
    return DEFAULT_PREIS_GEWICHT_BY_ANZEIGE[key] || 0;
}

export function matchTitleTokensToConfigs(text, configs, keys, breakdown) {
    if (!text) return;
    const parts = String(text).split(/[+/,·|]/).map(s => cleanText(s)).filter(Boolean);
    const blob = cleanText(text);
    configs.forEach(cfg => {
        if (!cfg.aktiv) return;
        if (cfg.nurInFeatures === true) return;
        const key = (cfg.anzeige || '').trim().toLowerCase();
        if (!key || keys.has(key)) return;
        const weight = getPreisGewichtForConfig(cfg);
        if (weight <= 0) return;
        let hit = false;
        for (const b of (cfg.begriffe || [])) {
            const bt = cleanText(b);
            if (!bt || bt.length < 2) continue;
            if (blob.includes(bt)) { hit = true; break; }
            for (const p of parts) {
                // Rückwärts nur als Abkürzung am Begriffsanfang („Pano“ → „panorama“):
                // kurze Stücke wie „S“, „P“ oder „LED“ stecken sonst in fast jedem
                // Begriff („led“ in „leder“) und ergaben Dutzende Phantom-Punkte.
                if (p.includes(bt) || (p.length >= 4 && bt.startsWith(p))) {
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
            source: 'title'
        });
    });
}

export function equipmentFingerprintForTexts(texts, configs) {
    const keys = new Set();
    const breakdown = [];
    const sources = [];
    if (texts.titleBlob) {
        sources.push({
            id: 'title',
            confidence: 'high',
            text: texts.titleBlob,
            tokens: tokenize(texts.titleBlob)
        });
    }
    if (texts.featuresText) {
        sources.push({
            id: 'features',
            confidence: 'high',
            text: texts.featuresText,
            tokens: tokenize(texts.featuresText)
        });
    }
    if (texts.descriptionText) {
        const conf = classifyDescription(texts.descriptionText);
        sources.push({
            id: 'description',
            confidence: conf,
            text: texts.descriptionText.replace(/,/g, ' '),
            tokens: tokenize(texts.descriptionText)
        });
    }
    const hits = collectConfigMatches(sources, configs);
    hits.forEach(hit => {
        const cfg = configs.find(c => cleanText(c.anzeige) === cleanText(hit.anzeige));
        const key = (hit.anzeige || '').trim().toLowerCase();
        if (!key || keys.has(key)) return;
        const weight = getPreisGewichtForConfig(cfg);
        if (weight <= 0) return;
        keys.add(key);
        breakdown.push({
            key,
            label: hit.anzeige,
            weight,
            source: hit.source || 'match'
        });
    });
    matchTitleTokensToConfigs(texts.titleBlob || '', configs, keys, breakdown);
    const score = breakdown.reduce((s, b) => s + b.weight, 0);
    return { keys, score, breakdown };
}

export function equipmentFingerprintFromProfile(profile) {
    const configs = runtimeState.suchKonfigurationen;
    if (isVehicleDetailPage() && document.querySelector('[data-testid="vip-features-list"]')) {
        const rawItems = extractRawEquipmentItems();
        const keys = new Set();
        const breakdown = [];
        rawItems.forEach(raw => {
            const cfg = findConfigEntryForRawLabel(raw.label);
            if (!cfg || !cfg.aktiv) return;
            const key = (cfg.anzeige || '').trim().toLowerCase();
            if (!key || keys.has(key)) return;
            const weight = getPreisGewichtForConfig(cfg);
            if (weight <= 0) return;
            keys.add(key);
            breakdown.push({
                key,
                label: cfg.anzeige,
                weight,
                source: raw.source || 'features'
            });
        });
        matchTitleTokensToConfigs(
            [profile.title, profile.subTitle].filter(Boolean).join(' '),
            configs,
            keys,
            breakdown
        );
        const score = breakdown.reduce((s, b) => s + b.weight, 0);
        return { keys, score, breakdown };
    }
    const featuresText = (profile.features || []).join(' | ');
    const descEl = isVehicleDetailPage() ? getDescriptionEl() : null;
    const descriptionText = descEl ? descEl.textContent.replace(/\s+/g, ' ').trim() : '';
    return equipmentFingerprintForTexts({
        titleBlob: [profile.title, profile.subTitle].filter(Boolean).join(' '),
        featuresText,
        descriptionText
    }, configs);
}

export function profileFromComparableAd(ad) {
    if (!ad) return null;
    const id = ad.id || ad.adId;
    return buildVehicleProfileFromAd(ad, id);
}

export function buildCohortSearchUrl(profile, prCfg) {
    const useModelRange = !prCfg || prCfg.useModelRange !== false;
    const u = new URL('https://suchen.mobile.de/fahrzeuge/search.html');
    u.searchParams.set('isSearchRequest', 'true');
    u.searchParams.set('scopeId', 'C');
    u.searchParams.set('vc', 'Car');
    u.searchParams.set('s', 'Car');
    u.searchParams.set('dam', 'false');
    const modelGroupId = useModelRange ? profile.modelGroupId : null;
    const ms = useModelRange
        ? (profile.searchMs || formatMsParam(profile.makeId, profile.modelId, modelGroupId))
        : formatMsParam(profile.makeId, profile.modelId, null);
    if (ms) {
        u.searchParams.set('ms', ms);
    } else if (profile.makeId) {
        u.searchParams.set('mk', profile.makeId);
        if (profile.modelId) u.searchParams.set('md', profile.modelId);
    } else if (profile.make && profile.model) {
        u.searchParams.set('userInput', (profile.make + ' ' + profile.model).trim());
    } else if (profile.make) {
        u.searchParams.set('userInput', profile.make.trim());
    }
    if (profile.mileageKm != null) {
        const tolKm = Math.max(0, parseInt(prCfg.kmToleranceAbs, 10) || 0);
        const min = Math.max(0, Math.floor(profile.mileageKm - tolKm));
        const max = Math.ceil(profile.mileageKm + tolKm);
        u.searchParams.set('ml', min + ':' + max);
    }
    if (profile.firstRegistrationYear != null) {
        // Gleiche Auswertung wie bei Laufleistung und Leistung oben und wie in
        // `itemMatchesCohortProfile`. Ein `|| 1` würde bei Toleranz 0 eine
        // Suche über ±1 Jahr bauen, deren Treffer der Filter danach verwirft.
        const yTol = Math.max(0, parseInt(prCfg.yearTolerance, 10) || 0);
        const yMin = profile.firstRegistrationYear - yTol;
        const yMax = profile.firstRegistrationYear + yTol;
        u.searchParams.set('fr', yMin + ':' + yMax);
    }
    const powerKw = profile.powerKw != null
        ? profile.powerKw
        : (profile.powerPs != null ? Math.round(profile.powerPs * PS_TO_KW) : null);
    if (powerKw != null) {
        const pTolKw = Math.max(0, parseInt(prCfg.powerToleranceKw, 10) || 0);
        const pMin = Math.max(1, Math.floor(powerKw - pTolKw));
        const pMax = Math.ceil(powerKw + pTolKw);
        u.searchParams.set('pw', pMin + ':' + pMax);
    }
    return u.toString();
}

/** Gleiche Filter-Mitten wie in buildCohortSearchUrl / profileFromSearchPageUrl (Cache-Treffer VIP ↔ SRP). */
/** EZ-Gruppengröße im Cache-Key: mindestens so breit wie die Toleranz (±1 → 3 Jahre). */
export function cohortYearBucketSize(pr) {
    const yearBucketRaw = Math.max(1, parseInt(pr && pr.keyYearBucket, 10) || 1);
    const yearTol = Math.max(0, parseInt(pr && pr.yearTolerance, 10) || 0);
    return Math.max(yearBucketRaw, (yearTol * 2) + 1);
}

export function profileForCohortCacheKey(profile, prCfg) {
    const pr = prCfg || getPriceRating(runtimeState.featureFlags);
    const useModelRange = pr.useModelRange !== false;
    const useMileage = pr.keyUseMileage !== false;
    const useYear = pr.keyUseYear !== false;
    const usePower = pr.keyUsePower !== false;
    const kmBucket = Math.max(500, parseInt(pr.keyKmBucket, 10) || 5000);
    const yearBucket = cohortYearBucketSize(pr);
    const powerBucket = Math.max(1, parseInt(pr.keyPowerBucket, 10) || 10);
    const p = {
        makeId: profile.makeId || '',
        modelId: profile.modelId || '',
        make: profile.make || '',
        model: profile.model || '',
        modelRange: useModelRange ? (profile.modelRange || '') : '',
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

export function cohortCacheKey(profile, prCfg) {
    const p = profileForCohortCacheKey(profile, prCfg);
    const mk = resolveNumericId(p.makeId) || '';
    const md = resolveNumericId(p.modelId) || '';
    return [
        mk || (p.make || '').toLowerCase(),
        md,
        p.modelRange,
        p.mileageKm,
        p.firstRegistrationYear,
        p.powerKw || p.powerPs
    ].join('|').toLowerCase();
}

/** VIP-State nach SPA/Parkplatz-Navigation oft verzögert — kurz warten. */
export async function waitForVipAdInState(adId, timeoutMs = 3500) {
    const id = adId || getAdIdFromUrl();
    if (!id) return null;
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
        const ad = getVipAdFromState(id);
        if (ad) return ad;
        await new Promise(r => setTimeout(r, 80));
    }
    return getVipAdFromState(id);
}

export async function ensureVehicleProfileReady(profile) {
    if (!profile || !profile.id) return profile;
    let ad = getVipAdFromState(profile.id);
    if (!ad) {
        ad = await waitForVipAdInState(profile.id);
        if (ad) {
            vehicleProfileMemo = { key: '', ts: 0, profile: null };
            const rebuilt = buildVehicleProfile(profile.id);
            if (rebuilt) Object.assign(profile, rebuilt);
        }
    }
    await resolveMakeModelIdsForProfile(profile);
    if (!resolveNumericId(profile.modelId) && profile.model) {
        await new Promise(r => setTimeout(r, 350));
        vehicleProfileMemo = { key: '', ts: 0, profile: null };
        const rebuilt = buildVehicleProfile(profile.id);
        if (rebuilt) Object.assign(profile, rebuilt);
        await resolveMakeModelIdsForProfile(profile);
    }
    return profile;
}

export function cohortHumanLabel(profile, prCfg) {
    if (!profile) return null;
    const p = profileForCohortCacheKey(profile, prCfg);
    const model = [p.make || p.makeId || '', p.model || p.modelId || '']
        .filter(Boolean)
        .join(' ')
        .trim();
    const parts = [];
    if (model) parts.push(model);
    if (typeof p.firstRegistrationYear === 'number') {
        // Gruppenanfang allein („2013“) las sich wie ein falsches Baujahr.
        const size = cohortYearBucketSize(prCfg || getPriceRating(runtimeState.featureFlags));
        const end = p.firstRegistrationYear + size - 1;
        parts.push('EZ ' + (size > 1 ? p.firstRegistrationYear + '–' + end : p.firstRegistrationYear));
    }
    if (typeof p.mileageKm === 'number') parts.push('km ~' + p.mileageKm.toLocaleString('de-DE'));
    if (typeof p.powerKw === 'number') parts.push('kW ~' + p.powerKw);
    return parts.join(' | ');
}

export function createEmptyPriceDataStore() {
    return {
        version: PRICE_DATA_STORE_VERSION,
        updatedTs: Date.now(),
        adsById: {},
        cohortsByKey: {},
        anchorsByAdId: {}
    };
}

export function readPriceDataStore() {
    try {
        const raw = localStorage.getItem(PRICE_DATA_STORE_KEY);
        if (!raw) return createEmptyPriceDataStore();
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return createEmptyPriceDataStore();
        if (parsed.version !== PRICE_DATA_STORE_VERSION) return createEmptyPriceDataStore();
        parsed.adsById = parsed.adsById && typeof parsed.adsById === 'object' ? parsed.adsById : {};
        parsed.cohortsByKey = parsed.cohortsByKey && typeof parsed.cohortsByKey === 'object' ? parsed.cohortsByKey : {};
        parsed.anchorsByAdId = parsed.anchorsByAdId && typeof parsed.anchorsByAdId === 'object' ? parsed.anchorsByAdId : {};
        return parsed;
    } catch (e) {
        return createEmptyPriceDataStore();
    }
}

export function prunePriceDataStore(store, nowTs) {
    if (!store || typeof store !== 'object') return createEmptyPriceDataStore();
    const now = nowTs || Date.now();
    const maxAge = PRICE_COHORT_CACHE_TTL_MS;
    const cohorts = Object.entries(store.cohortsByKey || {})
        .filter(([, c]) => c && typeof c.ts === 'number' && (now - c.ts) <= maxAge && Array.isArray(c.adIds) && c.adIds.length > 0)
        .sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
    const keptCohorts = cohorts.slice(0, PRICE_DATA_STORE_MAX_COHORTS);
    store.cohortsByKey = Object.fromEntries(keptCohorts);

    const anchors = Object.entries(store.anchorsByAdId || {})
        .filter(([, a]) => a && typeof a.ts === 'number' && (now - a.ts) <= maxAge)
        .sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0))
        .slice(0, 300);
    store.anchorsByAdId = Object.fromEntries(anchors);

    const keepAdIds = new Set();
    keptCohorts.forEach(([, c]) => {
        (c.adIds || []).forEach(id => keepAdIds.add(String(id)));
    });
    anchors.forEach(([id]) => keepAdIds.add(String(id)));
    Object.entries(store.adsById || {}).forEach(([id, ad]) => {
        if (!ad || typeof ad !== 'object') return;
        if (typeof ad.ts === 'number' && (now - ad.ts) <= maxAge) keepAdIds.add(String(id));
    });

    const ads = Object.entries(store.adsById || {})
        .filter(([id, ad]) => keepAdIds.has(String(id)) && ad && typeof ad === 'object')
        .sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0))
        .slice(0, PRICE_DATA_STORE_MAX_ADS);
    store.adsById = Object.fromEntries(ads);
    store.updatedTs = now;
    return store;
}

export function writePriceDataStore(store) {
    try {
        const pruned = prunePriceDataStore(store, Date.now());
        localStorage.setItem(PRICE_DATA_STORE_KEY, JSON.stringify(pruned));
        return true;
    } catch (e) {
        return false;
    }
}

export function normalizeAdForPriceStore(profile, ts) {
    if (!profile || !profile.id) return null;
    const id = String(profile.id);
    const out = {
        id,
        ts: ts || Date.now(),
        make: profile.make || '',
        model: profile.model || '',
        makeId: profile.makeId || '',
        modelId: profile.modelId || '',
        modelGroupId: profile.modelGroupId || '',
        modelRange: profile.modelRange || '',
        title: profile.title || '',
        priceGross: typeof profile.priceGross === 'number' ? profile.priceGross : null,
        mileageKm: typeof profile.mileageKm === 'number' ? profile.mileageKm : null,
        firstRegistrationYear: typeof profile.firstRegistrationYear === 'number' ? profile.firstRegistrationYear : null,
        powerKw: typeof profile.powerKw === 'number' ? profile.powerKw : null,
        powerPs: typeof profile.powerPs === 'number' ? profile.powerPs : null,
        fuel: profile.fuel || '',
        transmission: profile.transmission || '',
        equipment: profile.equipment && typeof profile.equipment.score === 'number'
            ? {
                score: profile.equipment.score,
                breakdown: Array.isArray(profile.equipment.breakdown) ? profile.equipment.breakdown : []
            }
            : null,
        equipmentFromVipCache: !!profile.equipmentFromVipCache
    };
    return out;
}

export function upsertPriceDataStoreAds(items, ts) {
    if (!Array.isArray(items) || !items.length) return;
    const store = readPriceDataStore();
    const now = ts || Date.now();
    items.forEach(item => {
        const ad = normalizeAdForPriceStore(item, now);
        if (!ad) return;
        store.adsById[ad.id] = mergePriceDataStoreAdEntry(store.adsById[ad.id], ad, now);
    });
    writePriceDataStore(store);
}

/** SRP-Kohorte darf echte VIP-Ausstattung nicht mit SRP-Fingerprint überschreiben. */
export function mergePriceDataStoreAdEntry(prev, ad, ts) {
    const merged = { ...(prev || {}), ...ad, ts: ts || Date.now() };
    if (prev && prev.equipmentFromVipCache && prev.equipment) {
        merged.equipment = prev.equipment;
        merged.equipmentFromVipCache = true;
    }
    return merged;
}

export function writePriceDataStoreCohort(cacheKey, items, ts) {
    if (!cacheKey || !Array.isArray(items) || !items.length) return;
    const now = ts || Date.now();
    const store = readPriceDataStore();
    const adIds = [];
    items.forEach(item => {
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
        vipDetails: items.filter(c => c && c.equipmentFromVipCache).length
    };
    writePriceDataStore(store);
}

export function readPriceDataStoreCohort(cacheKey) {
    if (!cacheKey) return null;
    const store = readPriceDataStore();
    const cohort = store.cohortsByKey[cacheKey];
    if (!cohort || typeof cohort.ts !== 'number') return null;
    if (Date.now() - cohort.ts > PRICE_COHORT_CACHE_TTL_MS) return null;
    const out = [];
    (cohort.adIds || []).forEach(id => {
        const ad = store.adsById[String(id)];
        if (!ad || typeof ad !== 'object') return;
        const item = { ...ad };
        if (item.equipment && typeof item.equipment.score === 'number') {
            item.equipmentFromVipCache = !!item.equipmentFromVipCache;
        }
        out.push(item);
    });
    return out.length ? out : null;
}

export function mergePriceDataStoreImport(rawStore) {
    if (!rawStore || typeof rawStore !== 'object') return { mergedAds: 0, mergedCohorts: 0, mergedAnchors: 0 };
    const incomingAds = rawStore.adsById && typeof rawStore.adsById === 'object' ? rawStore.adsById : {};
    const incomingCohorts = rawStore.cohortsByKey && typeof rawStore.cohortsByKey === 'object' ? rawStore.cohortsByKey : {};
    const incomingAnchors = rawStore.anchorsByAdId && typeof rawStore.anchorsByAdId === 'object' ? rawStore.anchorsByAdId : {};
    const store = readPriceDataStore();
    let mergedAds = 0;
    let mergedCohorts = 0;
    let mergedAnchors = 0;

    Object.entries(incomingAds).forEach(([id, ad]) => {
        if (!ad || typeof ad !== 'object') return;
        const key = String(id);
        const prev = store.adsById[key];
        const inTs = typeof ad.ts === 'number' ? ad.ts : 0;
        const prevTs = prev && typeof prev.ts === 'number' ? prev.ts : 0;
        if (!prev || inTs >= prevTs) {
            store.adsById[key] = { ...prev, ...ad, id: key };
            mergedAds += 1;
        }
    });
    Object.entries(incomingCohorts).forEach(([key, cohort]) => {
        if (!cohort || typeof cohort !== 'object' || !Array.isArray(cohort.adIds)) return;
        const prev = store.cohortsByKey[key];
        const inTs = typeof cohort.ts === 'number' ? cohort.ts : 0;
        const prevTs = prev && typeof prev.ts === 'number' ? prev.ts : 0;
        if (!prev || inTs >= prevTs) {
            store.cohortsByKey[key] = {
                ts: inTs || Date.now(),
                adIds: cohort.adIds.map(v => String(v)).filter(Boolean),
                count: typeof cohort.count === 'number' ? cohort.count : cohort.adIds.length,
                vipDetails: typeof cohort.vipDetails === 'number' ? cohort.vipDetails : 0
            };
            mergedCohorts += 1;
        }
    });
    store.anchorsByAdId = store.anchorsByAdId && typeof store.anchorsByAdId === 'object' ? store.anchorsByAdId : {};
    Object.entries(incomingAnchors).forEach(([id, anchor]) => {
        if (!anchor || typeof anchor !== 'object') return;
        const key = String(id);
        const prev = store.anchorsByAdId[key];
        const inTs = typeof anchor.ts === 'number' ? anchor.ts : 0;
        const prevTs = prev && typeof prev.ts === 'number' ? prev.ts : 0;
        if (!prev || inTs >= prevTs) {
            store.anchorsByAdId[key] = { ...prev, ...anchor };
            mergedAnchors += 1;
        }
    });
    const ok = writePriceDataStore(store);
    return ok ? { mergedAds, mergedCohorts, mergedAnchors } : { mergedAds: 0, mergedCohorts: 0, mergedAnchors: 0 };
}

export function profileFromVipCohortAnchor(anchor) {
    if (!anchor || typeof anchor !== 'object') return null;
    return {
        makeId: anchor.makeId || '',
        modelId: anchor.modelId || '',
        make: anchor.make || '',
        model: anchor.model || '',
        modelRange: anchor.modelRange || '',
        mileageKm: anchor.mileageKm,
        firstRegistrationYear: anchor.firstRegistrationYear,
        powerKw: anchor.powerKw,
        powerPs: null
    };
}

export function readVipCohortAnchors() {
    const store = readPriceDataStore();
    const now = Date.now();
    return Object.entries(store.anchorsByAdId || {})
        .filter(([, a]) => a && typeof a.ts === 'number' && (now - a.ts) <= PRICE_COHORT_CACHE_TTL_MS)
        .map(([adId, anchor]) => ({ adId, anchor }));
}

export function persistVipCohortAnchor(profile, prCfg) {
    if (!profile || !profile.id) return;
    const pr = prCfg || getPriceRating(runtimeState.featureFlags);
    if (!(profile.makeId || profile.make) || !(profile.modelId || profile.model)) return;
    const cacheKey = cohortCacheKey(profile, pr);
    if (!cacheKey) return;
    const bucketed = profileForCohortCacheKey(profile, pr);
    const anchor = {
        cacheKey,
        makeId: bucketed.makeId || '',
        modelId: bucketed.modelId || '',
        modelRange: bucketed.modelRange || '',
        mileageKm: bucketed.mileageKm,
        firstRegistrationYear: bucketed.firstRegistrationYear,
        powerKw: bucketed.powerKw,
        make: profile.make || '',
        model: profile.model || '',
        ts: Date.now()
    };
    const store = readPriceDataStore();
    store.anchorsByAdId = store.anchorsByAdId && typeof store.anchorsByAdId === 'object' ? store.anchorsByAdId : {};
    store.anchorsByAdId[String(profile.id)] = anchor;
    writePriceDataStore(store);
    priceRatingDebugLog('VIP-Kohorten-Anker gespeichert', { adId: profile.id, cacheKey });
}

export function cohortCacheStorageKey(key) {
    return PRICE_COHORT_CACHE_PREFIX + key;
}

export function readCohortCache(key) {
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
                } catch (e) { /* noop */ }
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

export function notifyCohortCacheUpdated() {
    try {
        localStorage.setItem(PRICE_COHORT_CACHE_PREFIX + '_updated', String(Date.now()));
    } catch (e) { /* noop */ }
}

const COHORT_GENERATION_KEY = PRICE_COHORT_CACHE_PREFIX + '_generation';

function cohortContentSignature(items) {
    return (items || [])
        .map(it => it ? it.id + ':' + it.priceGross + ':' + (it.equipment ? it.equipment.score : '') : '')
        .sort()
        .join(',');
}

export function readCohortGeneration() {
    try {
        return localStorage.getItem(COHORT_GENERATION_KEY) || '0';
    } catch (e) {
        return '0';
    }
}

export function writeCohortCache(key, items) {
    try {
        // Gemeldet wird nur, was sich im Gespeicherten ändert. Ein Vergleich mit
        // `items` schlüge dauerhaft an, falls der Speicher Einträge verwirft.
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
    } catch (e) { /* noop */ }
}

export function mergeCohortCache(key, newItems) {
    if (!key || !Array.isArray(newItems) || !newItems.length) return 0;
    const existing = readCohortCache(key) || [];
    const byId = new Map();
    existing.forEach(it => {
        if (it && it.id) byId.set(String(it.id), it);
    });
    newItems.forEach(it => {
        if (it && it.id) byId.set(String(it.id), it);
    });
    const merged = [...byId.values()];
    if (merged.length < 1) return 0;
    writeCohortCache(key, merged);
    return merged.length;
}

export function findCohortItemsFromStoreByProfile(profile, prCfg) {
    if (!profile) return [];
    const pr = prCfg || getPriceRating(runtimeState.featureFlags);
    const store = readPriceDataStore();
    const now = Date.now();
    const byId = new Map();
    Object.entries(store.cohortsByKey || {}).forEach(([, cohort]) => {
        if (!cohort || typeof cohort.ts !== 'number' || (now - cohort.ts) > PRICE_COHORT_CACHE_TTL_MS) return;
        (cohort.adIds || []).forEach(id => {
            const ad = store.adsById[String(id)];
            if (!ad || typeof ad !== 'object') return;
            const item = { ...ad };
            if (item.equipment && typeof item.equipment.score === 'number') {
                item.equipmentFromVipCache = !!item.equipmentFromVipCache;
            }
            if (!itemMatchesCohortProfile(item, profile, pr)) return;
            byId.set(String(id), item);
        });
    });
    return [...byId.values()];
}

/** Löscht abgelaufene Einträge je Inserat/Kohorte; sonst wächst localStorage unbegrenzt. */
export function prunePriceStorage(storage, nowTs) {
    const now = nowTs || Date.now();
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
        keys.forEach(key => {
            const rule = rules.find(([prefix]) => String(key).startsWith(prefix));
            if (!rule || key === PRICE_COHORT_CACHE_PREFIX + '_updated' || key === COHORT_GENERATION_KEY) return;
            let ts = 0;
            try {
                ts = JSON.parse(target.getItem(key)).ts || 0;
            } catch (e) { /* unlesbar: entfernen */ }
            if (now - ts <= rule[1]) return;
            target.removeItem(key);
            removed++;
        });
    } catch (e) { /* noop */ }
    return removed;
}

/** Nur zum Lesen: der Speicher wird pro Vergleichsfahrzeug abgefragt. */
let priceStoreReadMemo = { raw: null, store: null };

function readPriceDataStoreReadonly() {
    const raw = localStorage.getItem(PRICE_DATA_STORE_KEY);
    if (!priceStoreReadMemo.store || priceStoreReadMemo.raw !== raw) {
        priceStoreReadMemo = { raw, store: readPriceDataStore() };
    }
    return priceStoreReadMemo.store;
}

export function vipEquipCacheStorageKey(adId) {
    return PRICE_VIP_EQUIP_CACHE_PREFIX + String(adId || '');
}

export function readVipEquipCache(adId) {
    if (!adId) return null;
    try {
        const store = readPriceDataStoreReadonly();
        const ad = store.adsById[String(adId)];
        if (ad && ad.equipmentFromVipCache && ad.equipment && typeof ad.equipment.score === 'number') {
            return ad.equipment;
        }
    } catch (e) { /* noop */ }
    try {
        const raw = localStorage.getItem(vipEquipCacheStorageKey(adId));
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !parsed.equipment || typeof parsed.equipment.score !== 'number') return null;
        if (Date.now() - (parsed.ts || 0) > PRICE_COHORT_CACHE_TTL_MS) return null;
        return parsed.equipment;
    } catch (e) {
        return null;
    }
}

export function writeVipEquipCache(adId, equipment) {
    if (!adId || !equipment || typeof equipment.score !== 'number') return;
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
    } catch (e) { /* noop */ }
}

export function profileFromSearchPageUrl(href) {
    try {
        const u = new URL(href, location.origin);
        if (!/\/fahrzeuge\/search\.html/.test(u.pathname)) return null;
        const p = {
            make: '',
            model: '',
            makeId: '',
            modelId: '',
            modelGroupId: '',
            searchMs: '',
            searchMsList: [],
            modelIdList: [],
            modelRange: '',
            mileageKm: null,
            firstRegistrationYear: null,
            powerKw: null,
            powerPs: null,
            fuel: '',
            transmission: ''
        };
        const msValues = u.searchParams.getAll('ms').filter(Boolean);
        if (msValues.length) {
            p.searchMsList = msValues;
            p.searchMs = msValues[0];
            const parsedList = msValues
                .map(v => parseMsParam(v))
                .filter(Boolean);
            if (parsedList.length) {
                p.makeId = parsedList[0].makeId || '';
                p.modelId = parsedList[0].modelId || '';
                p.modelGroupId = parsedList[0].modelGroupId || '';
                p.modelIdList = [...new Set(parsedList.map(x => x.modelId || '').filter(Boolean))];
            }
        }
        const midRange = param => {
            const v = u.searchParams.get(param);
            if (!v || !v.includes(':')) return null;
            const a = parseInt(v.split(':')[0], 10);
            const b = parseInt(v.split(':')[1], 10);
            if (Number.isNaN(a) || Number.isNaN(b)) return null;
            return Math.round((a + b) / 2);
        };
        p.mileageKm = midRange('ml');
        p.firstRegistrationYear = midRange('fr');
        p.powerKw = midRange('pw');
        return p;
    } catch (e) {
        return null;
    }
}

export function parseCohortItemsFromState(state, excludeId) {
    const rawList = findSrpListingsInState(state);
    return rawList
        .map(normalizeComparableAd)
        .filter(Boolean)
        .filter(c => !excludeId || String(c.id) !== String(excludeId));
}

/** Vergleichsfahrzeuge aus den gerenderten Karten der Ergebnisliste. */
export function cohortItemsFromSrpCards(excludeId) {
    if (typeof document === 'undefined') return [];
    const items = [];
    const seen = new Set();
    listingRootsFromRoot(document.body).forEach(card => {
        const prof = profileFromSrpCard(card);
        if (!prof || !prof.id || prof.priceGross == null) return;
        const id = String(prof.id);
        if (seen.has(id) || (excludeId && id === String(excludeId))) return;
        seen.add(id);
        items.push(prof.equipment ? prof : attachEquipmentFingerprint(prof));
    });
    return items;
}

/** Anzahl erkannter Inseratskarten auf der Ergebnisliste (Diagnose). */
export function countSrpListingCards() {
    if (typeof document === 'undefined') return 0;
    return listingRootsFromRoot(document.body).length;
}

/**
 * Quelle für den SRP-Status: __INITIAL_STATE__, falls er Inserate liefert,
 * sonst die Inseratskarten — dieselbe Reihenfolge wie cohortItemsFromSearchPage.
 */
export function pickSrpStatusSource(stateItems, stateRawCount, cardItems, cardCount) {
    if (Array.isArray(stateItems) && stateItems.length) {
        return { source: 'state', items: stateItems, rawListings: stateRawCount || 0 };
    }
    if (Array.isArray(cardItems) && cardItems.length) {
        return { source: 'cards', items: cardItems, rawListings: cardCount || cardItems.length };
    }
    return { source: null, items: [], rawListings: Math.max(stateRawCount || 0, cardCount || 0) };
}

/**
 * Vergleichsfahrzeuge der aktuellen Ergebnisliste. Seit mobile.de die Seiten
 * über Next.js ausliefert, fehlt __INITIAL_STATE__; ohne den Kartenfallback
 * käme nie eine Kohorte zustande und jede Bewertung blieb leer.
 */
export function cohortItemsFromSearchPage(excludeId) {
    const state = getPageInitialState();
    const fromState = state ? parseCohortItemsFromState(state, excludeId) : [];
    if (fromState.length) return fromState;
    return cohortItemsFromSrpCards(excludeId);
}

/** SRP-Treffer mit ms/URL-Kontext anreichern, damit Cache-Keys zu VIP (3500|335|…) passen. */
export function enrichCohortItemFromSearchContext(item, searchProfile) {
    if (!item || !searchProfile) return item;
    const out = { ...item };
    if (!out.makeId && searchProfile.makeId) out.makeId = String(searchProfile.makeId);
    if (!out.modelId && searchProfile.modelId) out.modelId = String(searchProfile.modelId);
    if (!out.modelGroupId && searchProfile.modelGroupId) out.modelGroupId = String(searchProfile.modelGroupId);
    return out;
}

export function sameMakeModelForCohort(item, profile) {
    const norm = v => String(v || '').trim().toLowerCase();
    const iMakeId = norm(item && item.makeId);
    const iModelId = norm(item && item.modelId);
    const pMakeId = norm(profile && profile.makeId);
    const pModelId = norm(profile && profile.modelId);
    // IDs sind eindeutiger, taugen aber nur wenn beide Seiten sie kennen. Ohne
    // __INITIAL_STATE__ hat die Detailseite keine IDs, die Karten der
    // Ergebnisliste je nach Such-URL schon — dann zählen die Namen.
    if (iMakeId && iModelId && pMakeId && pModelId) {
        return iMakeId === pMakeId && iModelId === pModelId;
    }
    const iMake = norm(item && item.make);
    const iModel = norm(item && item.model);
    const pMake = norm(profile && profile.make);
    const pModel = norm(profile && profile.model);
    return !!(iMake && iModel && pMake && pModel && iMake === pMake && iModel === pModel);
}

/** Treffer innerhalb der Such-Toleranzen (wie buildCohortSearchUrl), nicht exakter Bucket-Key pro Inserat. */
export function itemMatchesCohortProfile(item, profile, prCfg) {
    if (!item || !profile) return false;
    if (!sameMakeModelForCohort(item, profile)) return false;
    const pr = prCfg || getPriceRating(runtimeState.featureFlags);
    // Kennt das Profil einen Wert, muss das Vergleichsfahrzeug ihn auch haben —
    // sonst rutschen Einträge ohne km/EZ/Leistung (Neuwagen, andere Motoren) durch.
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
        const pKw = profile.powerKw != null
            ? profile.powerKw
            : (profile.powerPs != null ? Math.round(profile.powerPs * PS_TO_KW) : null);
        const iKw = item.powerKw != null
            ? item.powerKw
            : (item.powerPs != null ? Math.round(item.powerPs * PS_TO_KW) : null);
        if (pKw != null) {
            if (iKw == null) return false;
            const tol = Math.max(0, parseInt(pr.powerToleranceKw, 10) || 0);
            if (Math.abs(iKw - pKw) > tol) return false;
        }
    }
    return true;
}

export function cohortItemsForSearchProfile(items, searchProfile, prCfg) {
    if (!searchProfile || !(searchProfile.makeId || searchProfile.make)) return [];
    const pr = prCfg || getPriceRating(runtimeState.featureFlags);
    return (items || [])
        .map(it => enrichCohortItemFromSearchContext(it, searchProfile))
        .filter(it => itemMatchesCohortProfile(it, searchProfile, pr));
}

/**
 * Kohorte aus Suchergebnisliste (__INITIAL_STATE__) — kein fetch, kein VIP-Besuch.
 * Einzelne Inseratsseiten füllen den Cache nicht; Tab teilt localStorage.
 */
export function syncCohortCacheFromSearchPage() {
    if (!isSearchResultsPage()) return;
    const items = cohortItemsFromSearchPage(null);
    const generationBefore = readCohortGeneration();
    if (items.length < 3) {
        priceRatingDebugLog('SRP-Cache-Sync übersprungen: zu wenige SRP-Treffer', { count: items.length });
        return;
    }
    const prCfg = getPriceRating(runtimeState.featureFlags);
    const urlProf = profileFromSearchPageUrl(location.href);
    const enriched = urlProf
        ? items.map(it => enrichCohortItemFromSearchContext(it, urlProf))
        : items;
    const cacheKeyForItem = item => {
        if (!item) return '';
        const ctx = urlProf ? enrichCohortItemFromSearchContext(item, urlProf) : item;
        return cohortCacheKey(ctx, prCfg);
    };
    const byKey = new Map();
    enriched.forEach(item => {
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
            priceRatingDebugLog('Kohorte unter Such-URL-Key gecacht', {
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
        const forAnchor = enriched.filter(it =>
            it && itemMatchesCohortProfile(it, anchorProf, prCfg)
        );
        if (forAnchor.length < 3) return;
        const mergedCount = mergeCohortCache(anchorKey, forAnchor);
        if (mergedCount >= 3) {
            anchorMerged += 1;
            priceRatingDebugLog('SRP-Kohorte in VIP-Anker-Key gemerged', {
                adId,
                anchorKey,
                count: mergedCount
            });
        }
    });
    if (!byKey.size && !written && !anchorMerged) {
        priceRatingDebugLog('SRP-Cache-Sync übersprungen: keine modellgenauen Cache-Keys aus Treffern ableitbar');
        return;
    }
    byKey.forEach((cohortItems, key) => {
        if (cohortItems.length < 3) return;
        writeCohortCache(key, cohortItems);
        written += 1;
    });
    if (!written && !anchorMerged) {
        priceRatingDebugLog('SRP-Cache-Sync übersprungen: modellgenaue Kohorten zu klein', { groups: byKey.size });
        return;
    }
    // Neue Vergleichsdaten: auch bereits bewertete (oder ergebnislose) Karten neu rechnen.
    if (readCohortGeneration() !== generationBefore) {
        document.querySelectorAll('[data-mobilede-price-rated]').forEach(el => {
            if (el.dataset.mobiledePriceRated !== 'pending') delete el.dataset.mobiledePriceRated;
        });
        scanSrpPriceBadges();
    }
    const top = [...byKey.entries()]
        .sort((a, b) => b[1].length - a[1].length)
        .slice(0, 6)
        .map(([key, list]) => ({ cacheKey: key, count: list.length }));
    priceRatingDebugLog('Kohorten aus SRP gecacht', {
        totalItems: items.length,
        groups: byKey.size,
        writtenGroups: written,
        anchorMerged,
        searchUrlKey: urlProf ? cohortCacheKey(urlProf, prCfg) : null,
        topGroups: top
    });
    debugLog('ui', 'SRP-Kohorten in Cache synchronisiert', { groups: byKey.size, writtenGroups: written, anchorMerged });
}

export function findSrpListingsInState(state) {
    if (!state || typeof state !== 'object') return [];
    const tryList = (v) => {
        if (!v) return [];
        if (Array.isArray(v)) return v;
        if (Array.isArray(v.items)) return v.items;
        if (Array.isArray(v.ads)) return v.ads;
        if (Array.isArray(v.results)) return v.results;
        if (Array.isArray(v.searchResults)) return v.searchResults;
        if (Array.isArray(v.listings)) return v.listings;
        if (typeof v === 'object') {
            const vals = Object.values(v);
            if (vals.length && vals.every(x => x && (x.id || x.ad || x.data))) {
                return vals.map(x => x.ad || x.data?.ad || x);
            }
        }
        return [];
    };
    const explicitPaths = [
        state?.search?.srp?.ads,
        state?.search?.srp?.items,
        state?.search?.srp?.searchResults,
        state?.search?.srp?.results,
        state?.search?.srp?.resultList,
        state?.search?.srp?.listings,
        state?.search?.results,
        state?.search?.resultList,
        state?.search?.listings
    ];
    for (const p of explicitPaths) {
        const list = tryList(p);
        if (list.length >= 3) return list;
    }

    const isAdLike = (entry) => {
        if (!entry) return false;
        const ad = entry?.ad || entry?.data?.ad || entry;
        if (!ad || typeof ad !== 'object') return false;
        return !!(ad.id || ad.adId || ad.mobileAdId)
            && !!(ad.price || ad.prices || ad.make || ad.model || ad.title || ad.vehicleDescription);
    };

    let best = [];
    const queue = [state?.search?.srp, state?.search, state].filter(Boolean);
    const seen = typeof WeakSet !== 'undefined' ? new WeakSet() : null;
    let visited = 0;
    const MAX_OBJECTS = 4000;
    while (queue.length && visited < MAX_OBJECTS) {
        const cur = queue.shift();
        if (!cur || typeof cur !== 'object') continue;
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
            cur.forEach(v => {
                if (v && typeof v === 'object') queue.push(v);
            });
        } else {
            Object.values(cur).forEach(v => {
                if (v && typeof v === 'object') queue.push(v);
            });
        }
    }
    return best;
}

/**
 * Ausstattungswert eines Vergleichsfahrzeugs: bevorzugt die beim Besuch der
 * Detailseite gespeicherten Angaben, sonst der Abgleich über Titel und Variante.
 */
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

export function normalizeComparableAd(raw) {
    const ad = raw?.ad || raw?.data?.ad || raw;
    if (!ad || !ad.price) return null;
    const price = ad.price.grossAmount ?? parseEuroAmount(ad.price.gross);
    if (price == null || price <= 0) return null;
    const prof = buildVehicleProfileFromAd(ad, ad.id);
    if (!prof) return null;
    return attachEquipmentFingerprint(prof);
}

export function countCohortVipDetailCount(items) {
    return (items || []).filter(c => c && c.equipmentFromVipCache).length;
}

export function countCohortComparablePrices(items) {
    return (items || []).filter(c => c && typeof c.priceGross === 'number' && c.priceGross > 0).length;
}

/** Cache-Key-Kohorte und Store-Scan zusammenführen (verhindert 5 vs. 21 beim Reload). */
/**
 * Was in den Kohorten-Cache zurückgeschrieben wird: der ungefilterte Cache plus
 * neue Store-Treffer. So schrumpft ein Profil den gemeinsamen Cache nicht auf
 * seine eigene Toleranz-Auswahl.
 */
export function cohortCacheWriteSet(rawCached, storeScan) {
    const byId = new Map();
    (rawCached || []).forEach(it => {
        if (it && it.id) byId.set(String(it.id), it);
    });
    let added = 0;
    (storeScan || []).forEach(it => {
        if (!it || !it.id) return;
        if (!byId.has(String(it.id))) added++;
        byId.set(String(it.id), it);
    });
    return { items: [...byId.values()], added };
}

export function mergeCohortSourcesFromCacheAndStore(profile, prCfg) {
    const cacheKey = cohortCacheKey(profile, prCfg);
    const rawCached = readCohortCache(cacheKey) || [];
    // Die Toleranz gilt für dieses Profil — andere Profile mit demselben Key
    // brauchen evtl. genau die hier aussortierten Einträge.
    const cached = rawCached.filter(it => itemMatchesCohortProfile(it, profile, prCfg));
    const storeScan = findCohortItemsFromStoreByProfile(profile, prCfg);
    const byId = new Map();
    cached.forEach(it => {
        if (it && it.id) byId.set(String(it.id), it);
    });
    storeScan.forEach(it => {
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

export function ratingCohortMetaMatches(rating, cohortRes) {
    if (!rating || !rating.ok) return false;
    const items = (cohortRes && cohortRes.items) || [];
    if (countCohortComparablePrices(items) !== (rating.cohortCount || 0)) return false;
    if (countCohortVipDetailCount(items) !== (rating.cohortVipDetailCount || 0)) return false;
    return true;
}

/** VIP-Besuch kann nach SRP-Cache kommen — beim Lesen erneut anreichern. */
export function enrichCohortItemsWithVipCache(items) {
    if (!Array.isArray(items)) return [];
    return items.map(c => {
        if (!c || !c.id) return c;
        const cachedEquip = readVipEquipCache(c.id);
        if (!cachedEquip) return c;
        return { ...c, equipment: cachedEquip, equipmentFromVipCache: true };
    });
}

export const cohortComparablesMemo = new Map();
export const COHORT_COMPARABLES_MEMO_TTL_MS = 1500;

export function pruneCohortComparablesMemo(nowTs) {
    const now = nowTs || Date.now();
    cohortComparablesMemo.forEach((entry, key) => {
        if (!entry || typeof entry.ts !== 'number' || (now - entry.ts) >= COHORT_COMPARABLES_MEMO_TTL_MS) {
            cohortComparablesMemo.delete(key);
        }
    });
}

/**
 * Das bewertete Inserat steht oft selbst im Kohorten-Cache (gleicher Key) und
 * würde sonst den eigenen Median mitbestimmen.
 */
export function excludeOwnAdFromCohort(items, profile) {
    const ownId = profile && profile.id != null ? String(profile.id) : '';
    if (!ownId) return items || [];
    return (items || []).filter(it => !it || String(it.id) !== ownId);
}

/** Kohorte nur aus localStorage-Cache oder aktueller Suchseite — kein Hintergrund-fetch. */
/** Profil-Merkmale, von denen das Kohorten-Ergebnis abhängt (Memo-Gültigkeit). */
export function cohortMemoSignature(profile) {
    const p = profile || {};
    return [p.id, p.mileageKm, p.firstRegistrationYear, p.powerKw, p.powerPs]
        .map(v => (v == null ? '' : String(v)))
        .join('|');
}

export function getCohortComparables(profile, prCfg) {
    const uniqueModelCount = (list) => {
        const s = new Set();
        (list || []).forEach(item => {
            const mk = (item && (item.makeId || item.make) || '').toLowerCase();
            const md = (item && (item.modelId || item.model) || '').toLowerCase();
            if (mk || md) s.add(mk + '|' + md);
        });
        return s.size;
    };
    const now = Date.now();
    pruneCohortComparablesMemo(now);
    const cacheKey = cohortCacheKey(profile, prCfg);
    // Das Ergebnis hängt vom Profil ab (eigenes Inserat raus, Toleranz ab dessen
    // km/EZ/kW) — der Memo gilt deshalb nur für dasselbe Profil, nicht den ganzen Key.
    const memoSig = cohortMemoSignature(profile);
    const memo = cohortComparablesMemo.get(cacheKey);
    if (memo && memo.sig === memoSig && (now - memo.ts) < COHORT_COMPARABLES_MEMO_TTL_MS) {
        priceRatingDebugLog('Kohorte aus Memo', {
            cacheKey,
            count: memo.value && memo.value.items ? memo.value.items.length : 0
        });
        return memo.value;
    }
    const merged = mergeCohortSourcesFromCacheAndStore(profile, prCfg);
    const mergedOthers = excludeOwnAdFromCohort(merged.items, profile);
    if (mergedOthers.length >= 3) {
        if (merged.shouldWrite) writeCohortCache(merged.cacheKey, merged.writeItems);
        const storeSource = merged.cachedLen && merged.storeScanLen
            ? 'cache+store'
            : (merged.storeScanLen ? 'store-scan' : 'local-cache');
        priceRatingDebugLog('Kohorte aus Cache/Store (vereinigt)', {
            cacheKey: merged.cacheKey,
            count: mergedOthers.length,
            comparablePrices: countCohortComparablePrices(mergedOthers),
            vipDetails: countCohortVipDetailCount(mergedOthers),
            cachedLen: merged.cachedLen,
            storeScanLen: merged.storeScanLen,
            uniqueModelsInSource: uniqueModelCount(merged.items),
            storeSource
        });
        const out = {
            items: mergedOthers,
            fromCache: true,
            cacheKey: merged.cacheKey,
            storeScan: merged.storeScanLen > 0
        };
        cohortComparablesMemo.set(cacheKey, { ts: Date.now(), sig: memoSig, value: out });
        return out;
    }

    if (isSearchResultsPage()) {
        const urlProf = profileFromSearchPageUrl(location.href);
        const urlHasMakeModel = urlProf && (urlProf.makeId || urlProf.make) && (urlProf.modelId || urlProf.model);
        if (urlHasMakeModel && !sameMakeModelForCohort(urlProf, profile)) {
            priceRatingDebugLog('SRP ignoriert: URL-Profil passt nicht zum angeforderten Profil', {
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
            )
                .map(item => enrichCohortItemFromSearchContext(item, enrichCtx))
                .filter(item => itemMatchesCohortProfile(item, profile, prCfg));
            if (fromPage.length >= 3) {
                writeCohortCache(cacheKey, fromPage);
                priceRatingDebugLog('Kohorte von aktueller SRP', {
                    cacheKey,
                    count: fromPage.length,
                    vipDetails: countCohortVipDetailCount(fromPage),
                    uniqueModelsInSource: uniqueModelCount(fromPage),
                    storeSource: 'current-srp'
                });
                const out = { items: fromPage, fromCache: false, fromPage: true, cacheKey };
                cohortComparablesMemo.set(cacheKey, { ts: Date.now(), sig: memoSig, value: out });
                return out;
            }
            priceRatingDebugLog('SRP ohne ausreichend Treffer', { cacheKey, count: fromPage.length });
        }
    }

    priceRatingDebugLog('Keine Kohorte — Vergleichssuche nötig', { cacheKey });
    const out = { items: [], needsManualSearch: true, cacheKey };
    cohortComparablesMemo.set(cacheKey, { ts: Date.now(), sig: memoSig, value: out });
    return out;
}

async function openCohortSearchTab(profile) {
    const resolved = await resolveMakeModelIdsForProfile(profile || buildVehicleProfile());
    const url = buildCohortSearchUrl(resolved, getPriceRating(runtimeState.featureFlags));
    window.open(url, '_blank', 'noopener');
}

export function median(nums) {
    const arr = nums.filter(n => typeof n === 'number' && !Number.isNaN(n)).sort((a, b) => a - b);
    if (!arr.length) return null;
    const mid = Math.floor(arr.length / 2);
    return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

/** Streuung der Vergleichspreise: (Q3 − Q1) / Median; unter vier Preisen null. */
export function cohortPriceSpread(nums) {
    const arr = (nums || []).filter(n => typeof n === 'number' && n > 0).sort((a, b) => a - b);
    if (arr.length < 4) return null;
    const q = p => {
        const pos = (arr.length - 1) * p;
        const lo = Math.floor(pos);
        const hi = Math.ceil(pos);
        return arr[lo] + (arr[hi] - arr[lo]) * (pos - lo);
    };
    const mid = q(0.5);
    return mid > 0 ? (q(0.75) - q(0.25)) / mid : null;
}

/**
 * Marktpreis aus der mobile.de-Bewertung: Mitte des Fair-Bereichs (bei sechs
 * Grenzen also zwischen der 3. und 4.). `vehiclePriceOffset` taugt dafür nicht —
 * er ist die Position des Angebots innerhalb *seines eigenen* Bereichs (z. B. 84 =
 * weit oben in „Guter Preis“), nicht über die ganze Skala.
 */
export function mobileMarketPriceFromRating(priceRating) {
    if (!priceRating) return null;
    const labels = priceRating.thresholdLabels;
    if (!Array.isArray(labels) || labels.length < 2) return null;
    const amounts = labels.map(parseEuroAmount).filter(n => n != null);
    if (amounts.length < 2) return null;
    const mid = Math.floor((amounts.length - 1) / 2);
    return (amounts[mid] + amounts[mid + 1]) / 2;
}

export function clampAdjust(base, delta, maxPct) {
    const cap = base * (maxPct || PRICE_RATING_DEFAULT.maxAdjustPct);
    if (delta > cap) return cap;
    if (delta < -cap) return -cap;
    return delta;
}

export function deviationToLevel(devPct, thresholds) {
    const th = thresholds || PRICE_RATING_DEFAULT.thresholds;
    for (let i = 0; i < th.length; i++) {
        if (devPct <= th[i].maxPct) {
            return th[i].level;
        }
    }
    return 4;
}

export const MIN_KNOWN_EQUIPMENT_COMPARABLES = 3;

/**
 * Der mobile.de-Marktpreis enthält Ausstattung vermutlich schon teilweise —
 * dort nur die halbe Kappung, sonst würde doppelt gezählt.
 */
export function equipmentAdjustCapPct(maxAdjustPct, baseSource) {
    const cap = typeof maxAdjustPct === 'number' ? maxAdjustPct : PRICE_RATING_DEFAULT.maxAdjustPct;
    return baseSource === 'mobile' ? cap / 2 : cap;
}

/**
 * Ausstattung kennt man nur von Vergleichsfahrzeugen, deren Detailseite besucht
 * wurde. Zählten die übrigen mit 0 Punkten, bekäme jedes angesehene Inserat den
 * vollen Bonus — deshalb ab 3 bekannten nur diese als Vergleichsbasis.
 */
export function equipmentBaseline(comparables, equipScores) {
    const known = (comparables || [])
        .filter(c => c && c.equipmentFromVipCache && c.equipment && typeof c.equipment.score === 'number')
        .map(c => c.equipment.score);
    if (known.length >= MIN_KNOWN_EQUIPMENT_COMPARABLES) {
        return { medianEquip: median(known), basis: 'known', knownCount: known.length };
    }
    const all = equipScores || [];
    return { medianEquip: all.length ? (median(all) || 0) : 0, basis: 'all', knownCount: known.length };
}

export function computePriceRating(profile, comparables, options) {
    const prCfg = getPriceRating(runtimeState.featureFlags);
    // Auf der Ergebnisliste trägt das Profil ggf. schon die beim Detailseiten-
    // Besuch gespeicherte Ausstattung — genauer als der Titelabgleich.
    const ownEquip = options?.equipment
        || (profile.equipmentFromVipCache && profile.equipment && !isVehicleDetailPage() ? profile.equipment : null)
        || equipmentFingerprintFromProfile(profile);
    const ownScore = ownEquip.score;
    const price = profile.priceGross;
    priceRatingDebugLog('Preisbewertung Start', {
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
        priceRatingDebugLog('Preisbewertung Abbruch: kein Preis', { adId: profile && profile.id, price });
        return { ok: false, reason: 'no_price' };
    }

    let basePrice = null;
    let cohortCount = 0;
    let usedMobileFallback = false;
    let baseSource = 'cohort';
    const equipScores = (comparables || []).map(c => (c.equipment && c.equipment.score) || 0);
    const prices = (comparables || []).map(c => c.priceGross).filter(n => n > 0);

    if (prices.length >= prCfg.minComparables) {
        basePrice = median(prices);
        cohortCount = prices.length;
        priceRatingDebugLog('Baseline aus Kohorte', { cohortCount, basePrice: Math.round(basePrice || 0) });
    } else if (prCfg.mobileFallback && profile.priceRating) {
        basePrice = mobileMarketPriceFromRating(profile.priceRating);
        usedMobileFallback = true;
        baseSource = 'mobile';
        cohortCount = prices.length;
        priceRatingDebugLog('Baseline aus mobile-Fallback', {
            cohortCount,
            mobileLabel: profile.priceRating?.ratingLabel || null,
            basePrice: Math.round(basePrice || 0)
        });
    } else if (prices.length >= 5) {
        basePrice = median(prices);
        cohortCount = prices.length;
        usedMobileFallback = true;
        priceRatingDebugLog('Baseline aus kleiner Kohorte (Fallback-Flag)', { cohortCount, basePrice: Math.round(basePrice || 0) });
    }

    if (basePrice == null || basePrice <= 0) {
        priceRatingDebugLog('Preisbewertung Abbruch: keine Baseline', {
            adId: profile && profile.id,
            cohortCount: prices.length,
            mobileFallback: prCfg.mobileFallback
        });
        return { ok: false, reason: 'no_baseline', cohortCount: prices.length };
    }

    const equipBaseline = equipmentBaseline(comparables, equipScores);
    const medianEquip = equipBaseline.medianEquip;
    const equipDelta = ownScore - (medianEquip || 0);
    const euroProPunkt = prCfg.aufschlagModus === 'euro'
        ? prCfg.punktZuEuro
        : basePrice * prCfg.punktZuProzent;
    const rawAdjust = equipDelta * euroProPunkt;
    const adjustCapPct = equipmentAdjustCapPct(prCfg.maxAdjustPct, baseSource);
    const adjust = clampAdjust(basePrice, rawAdjust, adjustCapPct);
    const adjustedExpected = basePrice + adjust;
    const devPct = (price - adjustedExpected) / adjustedExpected;
    const level = deviationToLevel(devPct, prCfg.thresholds);
    const label = (PRICE_RATING_LEVELS[level] && PRICE_RATING_LEVELS[level].label) || 'Fairer Preis';
    priceRatingDebugLog('Preisbewertung Rechenweg', {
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
        devPct: Math.round(devPct * 10000) / 100,
        level,
        label
    });

    const priceSpread = baseSource === 'cohort' ? cohortPriceSpread(prices) : null;
    const narrowCohort = priceSpread != null && priceSpread < PRICE_COHORT_NARROW_SPREAD;
    if (narrowCohort) priceRatingDebugLog('Kohorte zu einheitlich', { priceSpread, cohortCount });

    const minP = prices.length ? Math.min(...prices) : basePrice * 0.85;
    const maxP = prices.length ? Math.max(...prices) : basePrice * 1.15;
    const span = maxP - minP || 1;
    const offset = Math.max(0, Math.min(100, Math.round(((price - minP) / span) * 100)));

    const topBreakdown = [...ownEquip.breakdown]
        .sort((a, b) => b.weight - a.weight)
        .slice(0, 5);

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
        mobileLabel: profile.priceRating?.ratingLabel || null,
        cohortVipDetailCount: 0
    };
}

export function enrichRatingWithCohortMeta(rating, cohortRes) {
    if (!rating) return rating;
    const items = (cohortRes && cohortRes.items) || [];
    const prCfg = getPriceRating(runtimeState.featureFlags);
    rating.cohortCount = countCohortComparablePrices(items);
    rating.cohortVipDetailCount = countCohortVipDetailCount(items);
    rating.insufficientCohort = rating.cohortCount < prCfg.minComparables;
    if (cohortRes && cohortRes.cacheKey) rating.cohortCacheKey = cohortRes.cacheKey;
    return rating;
}

function formatOneDecimal(n) {
    return n.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export function formatCohortCountText(rating, opts) {
    const forModal = opts && opts.forModal;
    let txt = forModal
        ? (rating.cohortCount + ' Vergleichsfahrzeuge')
        : ('Vergleich: ' + rating.cohortCount + ' Fahrzeuge');
    if (rating.cohortVipDetailCount > 0) {
        txt += ' (davon ' + rating.cohortVipDetailCount + ' mit VIP-Details)';
    }
    if (forModal && rating.usedMobileFallback && rating.cohortCount > 0) {
        txt += ' (mobile.de-Marktpreis als Basis)';
    }
    if (rating.narrowCohort) {
        const pct = Math.round((rating.priceSpread || 0) * 1000) / 10;
        txt += forModal
            ? ' — die Preise liegen sehr eng beieinander (Streuung ' + pct.toLocaleString('de-DE') + ' %), meist weil sie aus '
                + 'einer nach Preis sortierten oder gefilterten Suche stammen. Einstufung unsicher; für eine verlässliche '
                + 'Einordnung die Vergleichssuche ohne Preisfilter und Preissortierung öffnen'
            : ' · Vergleichsgruppe sehr einheitlich, Einstufung unsicher';
    }
    if (rating.insufficientCohort && rating.cohortCount > 0) {
        txt += forModal
            ? ' — wenige Treffer, Ergebnis mit Vorsicht'
            : (rating.baseSource === 'mobile'
                ? ' (weniger als Minimum — mobile.de-Marktpreis als Basis)'
                : ' (weniger als Minimum — Einstufung unsicher)');
    } else if (!forModal && rating.usedMobileFallback && rating.cohortCount === 0) {
        txt += ' (nur mobile.de-Marktpreis, keine Kohorte im Cache)';
    }
    return txt;
}

/** Ändern sich Einstellungen oder Vergleichsdaten, gilt ein Cache-Eintrag nicht mehr. */
export function ratingCacheSignature() {
    const text = JSON.stringify([
        getPriceRating(runtimeState.featureFlags),
        runtimeState.suchKonfigurationen,
        runtimeState.mergeGruppenConfig
    ]);
    let hash = 5381;
    for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
    return hash.toString(36) + '|' + readCohortGeneration();
}

export function readRatingCache(adId) {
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

export function readRatingUiCache(adId) {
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

export function writeRatingCache(adId, rating) {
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
    } catch (e) { /* noop */ }
}

export let priceRatingFetchToken = 0;

let staleRatingRetryTimer = null;

function cancelStaleRatingRetry() {
    if (staleRatingRetryTimer === null) return;
    clearTimeout(staleRatingRetryTimer);
    staleRatingRetryTimer = null;
}

/**
 * Ein verworfener Lauf plante bisher unbegrenzt einen neuen mit `force`. Der
 * umgeht jede Bremse, erhöht den Token und verwirft dadurch den noch laufenden
 * Nachbarlauf, der wieder einen Retry plante: zwei Läufe hielten sich endlos
 * gegenseitig am Leben. Die Kette bricht nach wenigen Versuchen ab, ein regulär
 * beendeter Lauf setzt sie zurück.
 */
const MAX_STALE_RATING_RETRIES = 3;
let staleRatingRetryCount = 0;

function resetStaleRatingRetries() {
    staleRatingRetryCount = 0;
}

/**
 * Zentraler Invalidierungspunkt: wird bei SPA-Navigation und nach einem
 * Kohorten-Update aus dem Storage gerufen. Alles, was auf die vorige Seite
 * gehört, verliert hier seine Gültigkeit.
 */
export function priceRatingFetchTokenIncrement() {
    priceRatingFetchToken++;
    cancelStaleRatingRetry();
    vehicleProfileMemo = { key: '', ts: 0, profile: null };
}

function scheduleStaleRatingRetry(profile) {
    const adId = profile && profile.id ? String(profile.id) : '';
    if (!adId) {
        renderVipPriceRatingWidget(null, false);
        return;
    }
    if (staleRatingRetryCount >= MAX_STALE_RATING_RETRIES) {
        priceRatingDebugLog('Kein weiterer Wiederholungslauf: Obergrenze erreicht', {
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

export let vipRatingUpdateInFlight = false;
export let vipRatingLastRunSig = '';
export let vipRatingLastRunTs = 0;
export let vipRatingUiBootstrapped = false;

export function resetVipRatingUiOnNavigation() {
    vipRatingUiBootstrapped = false;
    resetStaleRatingRetries();
    invalidateVipRatingCacheForReload();
}

export function disconnectSrpPriceRatingObserver() {
    if (srpPriceRatingIo) {
        srpPriceRatingIo.disconnect();
        srpPriceRatingIo = null;
    }
}
export const inflightRatingByAdId = new Map();
export let srpPriceRatingIo = null;

export function injectPriceRatingStyles() {
    if (document.getElementById('mobilede-price-rating-style')) return;
    const st = document.createElement('style');
    st.id = 'mobilede-price-rating-style';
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

export function renderRatingBars(level, small) {
    const wrap = document.createElement('div');
    wrap.className = small ? 'mobilede-srp-price-badge__bars' : 'mobilede-price-rating__bars';
    // Wie die mobile.de-Skala: mehr Balken = besserer Preis (Stufe 0 → 5, Stufe 4 → 1).
    // level < 0 (Ladezustand) → keine aktiven Balken.
    const filled = level >= 0 ? 5 - level : 0;
    for (let i = 0; i < 5; i++) {
        const bar = document.createElement('span');
        bar.className = (small ? 'mobilede-srp-price-badge__bar' : 'mobilede-price-rating__bar')
            + (i < filled ? ' mobilede-' + (small ? 'srp-price-badge' : 'price-rating') + '__bar--on' : '')
            + (i < filled ? ' level-' + level : '');
        wrap.appendChild(bar);
    }
    return wrap;
}

/** 0.03 → „3 %“, 0.025 → „2,5 %“. */
export function formatPunktProzent(frac) {
    return (Math.round((frac || 0) * 1000) / 10).toLocaleString('de-DE') + ' %';
}

export function openPriceRatingModal(rating, profile) {
    document.querySelectorAll('.mobilede-price-rating-modal').forEach(el => el.remove());
    const overlay = document.createElement('div');
    overlay.className = 'mobilede-price-rating-modal';
    const box = document.createElement('div');
    box.className = 'mobilede-price-rating-modal__box';
    const h = document.createElement('h4');
    h.textContent = 'Preisbewertung (ausstattungsbereinigt)';
    box.appendChild(h);
    if (rating.needsCohortSearch) {
        const pBlock = document.createElement('p');
        pBlock.textContent = 'Für den Median-Basispreis die Vergleichssuche öffnen und auf der '
            + 'Suchergebnisseite bleiben (Liste muss laden). Geöffnete Inserate helfen zusätzlich für präzisere '
            + 'Ausstattungs-Scores (inkl. Beschreibungstext), erhöhen aber nicht die Kohortenanzahl. '
            + 'Die Trefferliste wird lokal zwischengespeichert (auch im neuen Tab) — keine Hintergrund-Anfragen.';
        box.appendChild(pBlock);
        if (profile) {
            const openBtn = document.createElement('button');
            openBtn.type = 'button';
            openBtn.className = 'mobilede-price-rating-modal__open-search';
            openBtn.textContent = 'Vergleichssuche öffnen';
            openBtn.addEventListener('click', () => openCohortSearchTab(profile));
            box.appendChild(openBtn);
        }
    }
    const p1 = document.createElement('p');
    p1.textContent = rating.label + ' — Angebot ' + rating.price.toLocaleString('de-DE') + ' € vs. erwartet ~'
        + rating.adjustedExpected.toLocaleString('de-DE') + ' € (' +
        (rating.devEuro >= 0 ? '+' : '') + rating.devEuro.toLocaleString('de-DE') + ' €, ' +
        formatOneDecimal(rating.devPct * 100) + ' %).';
    box.appendChild(p1);
    const p2 = document.createElement('p');
    p2.textContent = formatCohortCountText(rating, { forModal: true }) + '. Basispreis Median: ' + rating.basePrice.toLocaleString('de-DE')
        + ' €. Ausstattung: dein Score ' + formatOneDecimal(rating.ownScore) + ' vs. Median '
        + formatOneDecimal(rating.medianEquip || 0)
        + (rating.equipBasis === 'known'
            ? ' (aus ' + rating.equipKnownCount + ' Fahrzeugen mit Detaildaten)'
            : ' (unbekannte Ausstattung = 0)')
        + ' (Δ ' + formatOneDecimal(rating.equipDelta)
        + (typeof rating.euroProPunkt === 'number'
            ? ' × ' + rating.euroProPunkt.toLocaleString('de-DE') + ' €/Punkt'
                + (rating.aufschlagModus === 'euro' ? '' : ' (' + formatPunktProzent(getPriceRating(runtimeState.featureFlags).punktZuProzent) + ' vom Basispreis)')
            : '')
        + ' → '
        + (rating.adjustEuro >= 0 ? '+' : '') + rating.adjustEuro.toLocaleString('de-DE') + ' €'
        + (typeof rating.adjustCapPct === 'number'
            ? ', max. ' + Math.round(rating.adjustCapPct * 100) + ' %'
                + (rating.baseSource === 'mobile' ? ' — halbe Kappung auf mobile.de-Marktpreis' : '')
            : '')
        + ').';
    box.appendChild(p2);
    if (rating.mobileLabel) {
        const pm = document.createElement('p');
        pm.textContent = 'mobile.de: ' + rating.mobileLabel + '.';
        box.appendChild(pm);
    }
    if (rating.breakdown && rating.breakdown.length) {
        const ul = document.createElement('ul');
        rating.breakdown.forEach(b => {
            const li = document.createElement('li');
            li.textContent = b.label + ' (' + b.weight.toLocaleString('de-DE') + ' Pkt., ' + b.source + ')';
            ul.appendChild(li);
        });
        box.appendChild(ul);
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'mobilede-price-rating-modal__close';
    close.textContent = 'Schließen';
    close.addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
    box.appendChild(close);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
}

export function renderVipPriceRatingWidget(rating, loading) {
    const anchor = getVipPriceRatingAnchor();
    if (!anchor) return;
    injectPriceRatingStyles();
    const mainPriceBox = document.querySelector('[data-testid="vip-price-box"]');
    if (mainPriceBox && mainPriceBox !== anchor && !anchor.contains(mainPriceBox)) {
        mainPriceBox.querySelectorAll('.mobilede-price-rating').forEach(el => el.remove());
    }
    const inSidebar = anchor.classList.contains('wNWsk')
        || !!anchor.closest('aside.iKWwq');
    let wrap = anchor.querySelector('.mobilede-price-rating');
    if (!wrap) {
        wrap = document.createElement('div');
        wrap.className = 'mobilede-price-rating' + (inSidebar ? ' mobilede-price-rating--sidebar' : '');
        anchor.appendChild(wrap);
    } else if (inSidebar) {
        wrap.classList.add('mobilede-price-rating--sidebar');
    }
    wrap.classList.toggle('mobilede-price-rating--loading', !!loading);
    wrap.innerHTML = '';
    const row = document.createElement('div');
    row.className = 'mobilede-price-rating__row';
    if (loading) {
        const lab = document.createElement('span');
        lab.className = 'mobilede-price-rating__label';
        lab.textContent = 'Vergleich wird geladen…';
        row.appendChild(lab);
        wrap.appendChild(row);
        return;
    }
    if (!rating || !rating.ok) {
        const lab = document.createElement('span');
        lab.className = 'mobilede-price-rating__sub';
        if (rating && rating.needsCohortSearch) {
            lab.textContent = 'Vergleichssuche manuell öffnen (ⓘ)';
        } else {
            lab.textContent = rating && rating.reason === 'no_baseline'
                ? 'Preisbewertung: zu wenig Vergleichsdaten'
                : 'Preisbewertung nicht verfügbar';
        }
        row.appendChild(lab);
        if (rating && rating.needsCohortSearch) {
            const info = document.createElement('button');
            info.type = 'button';
            info.className = 'mobilede-price-rating__info';
            info.setAttribute('aria-label', 'Vergleichssuche manuell öffnen');
            info.textContent = '?';
            const prof = buildVehicleProfile();
            info.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                if (prof) openCohortSearchTab(prof);
            });
            row.appendChild(info);
        }
        wrap.appendChild(row);
        return;
    }
    row.appendChild(renderRatingBars(rating.level, false));
    const label = document.createElement('span');
    label.className = 'mobilede-price-rating__label';
    label.textContent = rating.label;
    row.appendChild(label);
    const tag = document.createElement('span');
    tag.className = 'mobilede-price-rating__tag';
    tag.textContent = 'ausstattungsbereinigt';
    row.appendChild(tag);
    const info = document.createElement('button');
    info.type = 'button';
    info.className = 'mobilede-price-rating__info';
    info.setAttribute('aria-label', 'Details zur Preisbewertung');
    info.textContent = '?';
    info.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        openPriceRatingModal(rating, buildVehicleProfile());
    });
    row.appendChild(info);
    wrap.appendChild(row);
    const sub = document.createElement('div');
    sub.className = 'mobilede-price-rating__sub';
    let subTxt = formatCohortCountText(rating);
    subTxt += ' · Erwartet ~' + rating.adjustedExpected.toLocaleString('de-DE') + ' €';
    sub.textContent = subTxt;
    wrap.appendChild(sub);
}

export function computeAndCacheRatingForProfile(profile) {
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
    priceRatingDebugLog('Bewertung berechnet', {
        adId: profile.id,
        ok: rating.ok,
        cohortCount: rating.cohortCount,
        vipDetails: rating.cohortVipDetailCount,
        cacheKey: cohortRes.cacheKey,
        ownScore: rating.ownScore,
        medianEquip: rating.medianEquip,
        adjustEuro: rating.adjustEuro
    });
    pricePerfMarkEnd('priceRatingCompute', t0, 50);
    return rating;
}

export function computeAndCacheRatingForProfileAsync(profile) {
    const adId = profile && profile.id ? String(profile.id) : '';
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
    if (!equipment || typeof equipment.score !== 'number') return '';
    return equipment.score + '|' + (equipment.breakdown || [])
        .map(b => JSON.stringify(b))
        .sort()
        .join(',');
}

export function syncVipEquipmentCache(profile) {
    if (!profile || !profile.id || !isVehicleDetailPage()) return;
    persistVipCohortAnchor(profile, getPriceRating(runtimeState.featureFlags));
    const equipment = equipmentFingerprintFromProfile(profile);
    if (equipment && typeof equipment.score === 'number') {
        const changed = equipmentSignature(readVipEquipCache(profile.id)) !== equipmentSignature(equipment);
        writeVipEquipCache(profile.id, equipment);
        priceRatingDebugLog('VIP-Ausstattung gecacht', {
            adId: profile.id,
            score: equipment.score,
            features: equipment.breakdown.length,
            fromDescription: equipment.breakdown.some(b => b.source === 'description' || b.source === 'match')
        });
        // Andere Detail-Tabs rechnen auf dieses Signal hin neu und melden sich
        // selbst wieder. Ohne die Prüfung läuft das zwischen zwei Tabs endlos.
        if (changed) notifyCohortCacheUpdated();
    }
}

export function invalidateVipRatingCacheForReload() {
    const id = getAdIdFromUrl();
    if (!id) return;
    cohortComparablesMemo.clear();
    try {
        sessionStorage.removeItem(PRICE_RATING_CACHE_PREFIX + id);
        localStorage.removeItem(PRICE_RATING_UI_CACHE_PREFIX + id);
    } catch (e) { /* noop */ }
}

export function getVipRatingRunSignature(profile) {
    const pr = getPriceRating(runtimeState.featureFlags);
    const th = (pr.thresholds || []).map(t => String(t.maxPct)).join(',');
    return [
        location.pathname,
        profile && profile.id ? String(profile.id) : '',
        profile && profile.makeId ? String(profile.makeId) : '',
        profile && profile.modelId ? String(profile.modelId) : '',
        profile && profile.modelGroupId ? String(profile.modelGroupId) : '',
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
    ].join('|');
}

export async function preisBewertungAktualisieren(opts) {
    const options = opts || {};
    const perfStart = pricePerfMarkStart();
    const prCfg = getPriceRating(runtimeState.featureFlags);
    if (!isVehicleDetailPage() || !isPriceRatingEnabled(prCfg) || !prCfg.enabledVip) {
        priceRatingDebugLog('Preisbewertung übersprungen', {
            isVehicleDetailPage: isVehicleDetailPage(),
            enabled: isPriceRatingEnabled(prCfg),
            enabledVip: prCfg.enabledVip
        });
        document.querySelectorAll('.mobilede-price-rating').forEach(el => el.remove());
        vipRatingUiBootstrapped = false;
        return;
    }
    if (!options.force && vipRatingUpdateInFlight) {
        priceRatingDebugLog('Preisbewertung übersprungen: Update läuft bereits');
        return;
    }
    const profile = buildVehicleProfile();
    if (!profile || !profile.id) {
        priceRatingDebugLog('Preisbewertung übersprungen: kein Fahrzeugprofil');
        return;
    }
    const runSig = getVipRatingRunSignature(profile);
    const now = Date.now();
    if (!options.force && runSig === vipRatingLastRunSig && (now - vipRatingLastRunTs) < 2500) {
        priceRatingDebugLog('Preisbewertung übersprungen: identische Signatur', { adId: profile.id });
        return;
    }
    vipRatingUpdateInFlight = true;
    try {
        const token = ++priceRatingFetchToken;
        priceRatingDebugLog('Preisbewertung Lauf gestartet', { adId: profile.id, token, force: !!options.force });

        if (!vipRatingUiBootstrapped) {
            renderVipPriceRatingWidget(null, true);
            vipRatingUiBootstrapped = true;
        }

        const cohortKeyBefore = cohortCacheKey(profile, prCfg);
        try {
            await ensureVehicleProfileReady(profile);
        } catch (e) { /* noop */ }
        const cohortKeyAfter = cohortCacheKey(profile, prCfg);
        if (cohortKeyBefore !== cohortKeyAfter) {
            cohortComparablesMemo.delete(cohortKeyBefore);
            cohortComparablesMemo.delete(cohortKeyAfter);
            priceRatingDebugLog('Kohorten-Key nach ID-Auflösung geändert', {
                adId: profile.id,
                before: cohortKeyBefore,
                after: cohortKeyAfter
            });
        }

        if (token !== priceRatingFetchToken) {
            priceRatingDebugLog('Preisbewertung Lauf verworfen: Token gewechselt', { adId: profile.id, token });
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
                const rating = enrichRatingWithCohortMeta({ ...cached }, cohortRes);
                renderVipPriceRatingWidget(rating, false);
                resetStaleRatingRetries();
                vipRatingLastRunSig = runSig;
                vipRatingLastRunTs = Date.now();
                priceRatingDebugLog('Preisbewertung aus Session-Cache gerendert', {
                    adId: profile.id,
                    cohortCount: rating.cohortCount,
                    usedMobileFallback: rating.usedMobileFallback
                });
                pricePerfMarkEnd('preisBewertungAktualisieren_cached', perfStart, 50);
                return;
            }
            priceRatingDebugLog('Session-Cache vorhanden, aber Recompute nötig', {
                adId: profile.id,
                usedMobileFallback: cached.usedMobileFallback
            });
        } else if (cached && cached.ok) {
            priceRatingDebugLog('Session-Cache verworfen: Kohorten-Metadaten geändert', {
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
            console.error('[mobilede Preis]', err);
            renderVipPriceRatingWidget({ ok: false, reason: 'error' }, false);
            return;
        }
        if (token !== priceRatingFetchToken) {
            priceRatingDebugLog('Preisbewertung Recompute verworfen: Token gewechselt', { adId: profile.id, token });
            renderVipPriceRatingWidget(readRatingUiCache(profile.id) || null, false);
            scheduleStaleRatingRetry(profile);
            return;
        }
        renderVipPriceRatingWidget(rating, false);
        resetStaleRatingRetries();
        vipRatingLastRunSig = runSig;
        vipRatingLastRunTs = Date.now();
        priceRatingDebugLog('Preisbewertung neu berechnet und gerendert', {
            adId: profile.id,
            ok: rating && rating.ok,
            reason: rating && rating.reason ? rating.reason : null
        });
        pricePerfMarkEnd('preisBewertungAktualisieren_recompute', perfStart, 50);
    } catch (err) {
        console.error('[mobilede Preis]', err);
        renderVipPriceRatingWidget({ ok: false, reason: 'error' }, false);
    } finally {
        vipRatingUpdateInFlight = false;
    }
}

export function findSrpListingRoots() {
    return [...listingRootsFromRoot(document.body)];
}

export function extractAdIdFromHref(href) {
    if (!href) return null;
    try {
        const u = new URL(href, location.origin);
        const id = u.searchParams.get('id');
        if (id) return id;
        const m = u.pathname.match(/\/auto-inserat\/([^/?#]+)/);
        return m ? m[1] : null;
    } catch (e) {
        return null;
    }
}

/**
 * Markennamen aus dem Marken-Filter der Ergebnisseite. Nur damit lassen sich
 * mehrteilige Marken („Alfa Romeo“, „Land Rover“, „DS Automobiles“) vom Modell
 * trennen; eine eigene Liste würde bei neuen Marken veralten.
 */
let srpMakesCache = null;

/**
 * Das Markenauswahlfeld steht nur auf der Suchseite, die Detailseite braucht es
 * aber doppelt: um mehrteilige Marken abzutrennen („Alfa Romeo Giulia“ sonst
 * als „Alfa“ + „Romeo Giulia“) und um die Marken-Kennnummer für die
 * Vergleichssuche zu bekommen. Ohne sie sucht mobile.de über alle Marken.
 */
function readStoredMakes() {
    try {
        const arr = JSON.parse(sessionStorage.getItem(MAKE_NAMES_CACHE_KEY) || 'null');
        const makes = Array.isArray(arr) ? arr.filter(m => m && m.name) : [];
        if (makes.length) {
            srpMakesCache = makes;
            return makes;
        }
    } catch (e) {
        priceRatingDebugLog('Markenliste nicht lesbar', { error: String(e) });
    }
    return [];
}

function getSrpMakes() {
    if (srpMakesCache) return srpMakesCache;
    if (typeof document === 'undefined') return [];
    const sel = document.querySelector('select[name="mk"]');
    if (!sel) return readStoredMakes();
    const makes = [];
    for (const opt of sel.options) {
        if (!opt.value) continue;
        const name = opt.textContent.trim();
        if (name) makes.push({ name, id: String(opt.value) });
    }
    // Längste zuerst, damit „Alfa Romeo“ vor einem kürzeren Treffer greift.
    makes.sort((a, b) => b.name.length - a.name.length);
    if (!makes.length) return readStoredMakes();
    srpMakesCache = makes;
    try {
        sessionStorage.setItem(MAKE_NAMES_CACHE_KEY, JSON.stringify(makes));
    } catch (e) {
        priceRatingDebugLog('Markenliste nicht speicherbar', { error: String(e) });
    }
    return makes;
}

export function getSrpMakeNames() {
    return getSrpMakes().map(m => m.name);
}

export function getMakeIdByName(name) {
    const n = String(name || '').trim().toLowerCase();
    if (!n) return '';
    const hit = getSrpMakes().find(m => m.name.toLowerCase() === n);
    return hit ? String(hit.id) : '';
}

export function splitMakeModelFromTitle(title, makeNames) {
    const text = String(title || '').replace(/\s+/g, ' ').trim();
    if (!text) return { make: '', model: '' };
    const lower = text.toLowerCase();
    for (const name of (makeNames || getSrpMakeNames())) {
        if (!lower.startsWith(name.toLowerCase())) continue;
        return { make: name, model: text.slice(name.length).trim() };
    }
    const sp = text.indexOf(' ');
    if (sp === -1) return { make: text, model: '' };
    return { make: text.slice(0, sp), model: text.slice(sp + 1).trim() };
}

/**
 * Attributzeile einer Ergebniskarte, etwa
 * „Unfallfrei • EZ 10/2020 • 74.335 km • 110 kW (150 PS) • Benzin“.
 * Bei Neu- und Vorführwagen hängt die Verbrauchsangabe am Kraftstoff
 * („Benzin6,1 l/100km (komb.) • 139 g CO₂/km“), deshalb wird pro Abschnitt
 * verankert geprüft: eine freie Suche nach „km“ las „4,0 l/100km“ als
 * Kilometerstand 100 und „18,5 kWh/100km“ als Leistung.
 */
export function parseSrpAttributeLine(text) {
    const out = { firstRegistrationYear: null, mileageKm: null, powerKw: null, powerPs: null, fuel: '' };
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return out;
    let afterPower = false;
    for (const raw of clean.split('•')) {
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
            out.fuel = part.replace(/[\d.,]+\s*(?:l|kWh|kg|m³)\s*\/\s*100\s*km.*$/i, '').trim();
        }
    }
    return out;
}

export function profileFromSrpCard(card) {
    const link = card.querySelector('a[href*="details.html?id="], a[href*="/auto-inserat/"]');
    if (!link) return null;
    const id = extractAdIdFromHref(link.getAttribute('href'));
    if (!id) return null;

    const state = getPageInitialState();
    if (state) {
        const listings = findSrpListingsInState(state);
        const hit = listings.find(raw => {
            const ad = raw?.ad || raw?.data?.ad || raw;
            return ad && String(ad.id) === String(id);
        });
        if (hit) {
            const prof = normalizeComparableAd(hit);
            if (prof) return prof;
        }
    }

    // Der Titel steht in einem eigenen Span, direkt gefolgt von der Variante mit
    // den Ausstattungskürzeln. Der Linktext umfasst dagegen auch Preis,
    // Preisbewertung und Händler und verrauscht damit den Ausstattungsabgleich.
    const titleEl = card.querySelector('[data-testid="listing-title-card-view"]');
    const variantEl = titleEl ? titleEl.nextElementSibling : null;
    const cardText = card.textContent.replace(/\s+/g, ' ').trim();
    const title = titleEl
        ? (titleEl.getAttribute('title') || titleEl.textContent).trim()
        : (link.textContent.trim() || cardText.slice(0, 200));
    const subTitle = variantEl
        ? (variantEl.getAttribute('title') || variantEl.textContent).trim()
        : '';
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
        transmission: '',
        // Händler-Highlights mit Häkchen („Anhängerkupplung“, „Assistenz-Paket Stadt“).
        features: [...card.querySelectorAll('[data-testid="highlights-item"]')]
            .map(el => el.textContent.trim())
            .filter(Boolean),
        priceRating: null,
        attributes: []
    };
}

/**
 * Warum eine Bewertung nur als „unsicher“ gezeigt werden sollte: 'narrow' (Preise
 * der Vergleichsgruppe zu einheitlich), 'small' (weniger Vergleichsfahrzeuge als
 * das Minimum, Basis trotzdem diese Kohorte) oder null.
 */
export function ratingUnsureReason(rating) {
    if (!rating || !rating.ok) return null;
    if (rating.narrowCohort) return 'narrow';
    if (rating.insufficientCohort && rating.baseSource === 'cohort') return 'small';
    return null;
}

export function renderSrpPriceBadge(card, rating, loading) {
    injectPriceRatingStyles();
    // Anker: Preisbereich der Karte (Preis + mobile.de-Preisbalken). Fallback
    // für ältere Layouts: direkt hinter dem Inseratslink.
    const priceSection = card.querySelector('[data-testid$="-price-section"]');
    const link = priceSection ? null
        : card.querySelector('a[href*="details.html?id="], a[href*="/auto-inserat/"]');
    if (!priceSection && !link) return;
    let badge = card.querySelector('.mobilede-srp-price-badge');
    if (!badge) {
        badge = document.createElement('span');
        badge.title = 'Preisbewertung (ausstattungsbereinigt)';
    }
    if (priceSection) {
        if (badge.parentElement !== priceSection) priceSection.appendChild(badge);
    } else if (!badge.isConnected) {
        link.parentElement ? link.parentElement.insertBefore(badge, link.nextSibling)
            : link.after(badge);
    }
    badge.className = 'mobilede-srp-price-badge' + (priceSection ? ' mobilede-srp-price-badge--in-price' : '');
    badge.innerHTML = '';
    if (loading) {
        badge.appendChild(renderRatingBars(-1, true));
        const t = document.createElement('span');
        t.className = 'mobilede-srp-price-badge__text';
        t.textContent = '…';
        badge.appendChild(t);
        return;
    }
    if (!rating || !rating.ok) {
        // Markierung bleibt: sonst rechnet jede DOM-Änderung die Karte erneut.
        // Neue Vergleichsdaten heben sie in syncCohortCacheFromSearchPage auf.
        badge.remove();
        return;
    }
    const unsure = ratingUnsureReason(rating);
    if (unsure) {
        badge.classList.add('mobilede-srp-price-badge--unsure');
        badge.appendChild(renderRatingBars(-1, true));
        const u = document.createElement('span');
        u.className = 'mobilede-srp-price-badge__text';
        u.textContent = 'unsicher';
        badge.appendChild(u);
        const grund = unsure === 'narrow'
            ? 'Vergleichsfahrzeuge zu einheitlich im Preis (meist durch Preissortierung oder Preisfilter)'
            : 'Nur ' + rating.cohortCount + ' Vergleichsfahrzeuge (Minimum '
                + getPriceRating(runtimeState.featureFlags).minComparables + ')';
        badge.title = grund + ' — rechnerisch ' + rating.label + ', erwartet ~'
            + rating.adjustedExpected.toLocaleString('de-DE') + ' €';
        return;
    }
    badge.classList.add('mobilede-srp-price-badge--level-' + rating.level);
    badge.appendChild(renderRatingBars(rating.level, true));
    const shortLabels = ['Sehr gut', 'Gut', 'Fair', 'Erhöht', 'Hoch'];
    const t = document.createElement('span');
    t.className = 'mobilede-srp-price-badge__text';
    t.textContent = shortLabels[rating.level] || rating.label.split(' ')[0];
    badge.appendChild(t);
    badge.title = rating.label + ' — erwartet ~' + rating.adjustedExpected.toLocaleString('de-DE') + ' €';
}

/**
 * Hängt die beim Detailseiten-Besuch gespeicherte Ausstattung an ein Profil;
 * ohne Cache-Eintrag bleibt es unverändert (computePriceRating nimmt dann den
 * Titelabgleich).
 */
export function withCachedVipEquipment(profile) {
    if (!profile || !profile.id) return profile;
    const cachedEquip = readVipEquipCache(profile.id);
    if (!cachedEquip) return profile;
    return { ...profile, equipment: cachedEquip, equipmentFromVipCache: true };
}

export function loadSrpCardRating(card) {
    const prCfg = getPriceRating(runtimeState.featureFlags);
    if (!isPriceRatingEnabled(prCfg) || !prCfg.enabledSrp) return;
    if (card.dataset.mobiledePriceRated === '1') return;
    const profile = withCachedVipEquipment(profileFromSrpCard(card));
    if (!profile || !profile.id) return;

    const cached = readRatingCache(profile.id);
    if (cached && cached.ok) {
        card.dataset.mobiledePriceRated = '1';
        renderSrpPriceBadge(card, cached, false);
        return;
    }

    card.dataset.mobiledePriceRated = 'pending';
    computeAndCacheRatingForProfileAsync(profile).then(rating => {
        if (!card.isConnected) return;
        card.dataset.mobiledePriceRated = '1';
        renderSrpPriceBadge(card, rating, false);
    }).catch(() => {
        delete card.dataset.mobiledePriceRated;
    });
}

export const srpRatingQueue = [];
export let srpRatingQueueRunning = false;
export let srpRatingLastInteractionMs = 0;

export function markSrpInteraction() {
    srpRatingLastInteractionMs = Date.now();
}

export function enqueueSrpCard(card) {
    if (!card || card.dataset.mobiledePriceRated) return;
    if (!srpRatingQueue.includes(card)) srpRatingQueue.push(card);
    if (!srpRatingQueueRunning) {
        srpRatingQueueRunning = true;
        requestIdle(runSrpRatingQueue, 220);
    }
}

export function runSrpRatingQueue() {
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
    pricePerfMarkEnd('scanSrpBadges_chunk', t0, 16);
    if (srpRatingQueue.length) {
        requestIdle(runSrpRatingQueue, 160);
    } else {
        srpRatingQueueRunning = false;
    }
}

export function ensureSrpPriceRatingObserver() {
    const prCfg = getPriceRating(runtimeState.featureFlags);
    if (!isSearchResultsPage() || !isPriceRatingEnabled(prCfg) || !prCfg.enabledSrp) {
        if (srpPriceRatingIo) {
            srpPriceRatingIo.disconnect();
            srpPriceRatingIo = null;
        }
        return;
    }
    if (srpPriceRatingIo) return;
    srpPriceRatingIo = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (!entry.isIntersecting) return;
            const card = entry.target;
            srpPriceRatingIo.unobserve(card);
            enqueueSrpCard(card);
        });
    }, { rootMargin: '120px' });
}

const SRP_LISTING_LINK_SELECTOR = 'a[href*="details.html?id="], a[href*="/auto-inserat/"]';
const SRP_LISTING_CARD_SELECTOR = 'article, li, [data-testid*="result"], [class*="result"]';

/**
 * Der Link selbst trägt oft ein data-testid wie "top-result-listing-1-link",
 * das [data-testid*="result"] bereits erfüllt — closest() vom Link aus stoppte
 * dadurch direkt am Link, statt zur wirklichen Karten-Wrapper-Div hochzulaufen.
 * Eigene Blöcke landeten so als Kind der Anzeige statt als Geschwister davor.
 * Die Suche beginnt deshalb erst beim Elternelement des Links.
 *
 * Die innere Wrapper-Div (z. B. "top-result-listing-1") matcht ebenfalls schon
 * [data-testid*="result"] und lässt closest() dort stoppen — die eigentliche
 * Kartengrenze ist aber das umschließende <article>, das bei gesponserten
 * Treffern zusätzlich das "TOP"-Ribbon trägt. Landet ein eigener Block als
 * erstes Kind in diesem <article> (weil er nur vor die innere Div gesetzt
 * wurde), zeichnet sich das Ribbon über den eigenen Block statt über die
 * Anzeige. Ein vorhandenes <article> hat deshalb Vorrang vor der Wrapper-Div.
 */
function closestListingCard(link) {
    const parent = link.parentElement;
    if (!parent) return link;
    return parent.closest('article') || parent.closest(SRP_LISTING_CARD_SELECTOR) || parent;
}

/** Erste sichtbare Ergebniskarte, als stabiler Anker für eigene Blöcke. */
export function firstSrpListingCard() {
    if (typeof document === 'undefined') return null;
    for (const link of document.querySelectorAll(SRP_LISTING_LINK_SELECTOR)) {
        const card = closestListingCard(link);
        if (!card) continue;
        const r = card.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return card;
    }
    return null;
}

function listingRootsFromRoot(root) {
    const cards = new Set();
    if (!root || root.nodeType !== 1) return cards;
    const addCard = a => {
        const card = closestListingCard(a);
        if (card) cards.add(card);
    };
    if (root.matches?.(SRP_LISTING_LINK_SELECTOR)) addCard(root);
    root.querySelectorAll(SRP_LISTING_LINK_SELECTOR).forEach(addCard);
    return cards;
}

export function scanSrpPriceBadgesInRoots(roots) {
    const prCfg = getPriceRating(runtimeState.featureFlags);
    if (!isSearchResultsPage() || !isPriceRatingEnabled(prCfg) || !prCfg.enabledSrp) return;
    ensureSrpPriceRatingObserver();
    const cards = new Set();
    (roots || [document.body]).forEach(root => {
        listingRootsFromRoot(root).forEach(card => cards.add(card));
    });
    cards.forEach(card => {
        if (card.dataset.mobiledePriceRated) return;
        if (srpPriceRatingIo) srpPriceRatingIo.observe(card);
        else enqueueSrpCard(card);
    });
}

export function scanSrpPriceBadges() {
    scanSrpPriceBadgesInRoots([document.body]);
}

export function clearPriceRatingUi() {
    document.querySelectorAll('.mobilede-price-rating, .mobilede-srp-price-badge').forEach(el => el.remove());
    document.querySelectorAll('[data-mobilede-price-rated]').forEach(el => {
        delete el.dataset.mobiledePriceRated;
    });
    findSrpListingRoots().forEach(card => { delete card.dataset.mobiledePriceRated; });
    srpRatingQueue.length = 0;
}
