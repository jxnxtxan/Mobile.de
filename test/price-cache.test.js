import test from 'node:test';
import assert from 'node:assert/strict';

import {
    PRICE_COHORT_CACHE_PREFIX,
    PRICE_RATING_UI_CACHE_PREFIX,
    PRICE_VIP_EQUIP_CACHE_PREFIX,
} from '../src/config/constants.js';
import {
    prunePriceStorage,
    readCohortGeneration,
    readRatingCache,
    writeCohortCache,
    writeRatingCache,
} from '../src/features/price-rating/index.js';

function fakeStorage() {
    const data = new Map();
    return {
        data,
        get length() { return data.size; },
        key: i => [...data.keys()][i],
        getItem: k => (data.has(k) ? data.get(k) : null),
        setItem: (k, v) => { data.set(k, String(v)); },
        removeItem: k => { data.delete(k); },
    };
}

function mitStorage(fn) {
    const vorher = [globalThis.localStorage, globalThis.sessionStorage];
    globalThis.localStorage = fakeStorage();
    globalThis.sessionStorage = fakeStorage();
    try { fn(); } finally { [globalThis.localStorage, globalThis.sessionStorage] = vorher; }
}

const auto = (id, priceGross) => ({ id, priceGross, make: 'Audi', model: 'A6' });

test('unveränderte Kohorte meldet sich nicht erneut', () => mitStorage(() => {
    const items = [auto('1', 100), auto('2', 200), auto('3', 300)];
    writeCohortCache('k', items);
    const erste = readCohortGeneration();
    localStorage.removeItem(PRICE_COHORT_CACHE_PREFIX + '_updated');
    writeCohortCache('k', items);
    assert.equal(readCohortGeneration(), erste);
    assert.equal(localStorage.getItem(PRICE_COHORT_CACHE_PREFIX + '_updated'), null);
    writeCohortCache('k', [...items, auto('4', 400)]);
    assert.notEqual(readCohortGeneration(), erste);
}));

test('Rating-Cache verfällt mit neuen Vergleichsdaten', () => mitStorage(() => {
    writeRatingCache('9', { ok: true });
    assert.equal(readRatingCache('9').ok, true);
    writeCohortCache('k', [auto('1', 100)]);
    assert.equal(readRatingCache('9'), null);
}));

test('Aufräumen löscht nur abgelaufene Preis-Einträge', () => mitStorage(() => {
    const alt = JSON.stringify({ ts: 1 });
    const neu = JSON.stringify({ ts: Date.now() });
    for (const prefix of [PRICE_RATING_UI_CACHE_PREFIX, PRICE_VIP_EQUIP_CACHE_PREFIX, PRICE_COHORT_CACHE_PREFIX]) {
        localStorage.setItem(prefix + 'alt', alt);
        localStorage.setItem(prefix + 'neu', neu);
    }
    localStorage.setItem('fremd', alt);
    assert.equal(prunePriceStorage(localStorage), 3);
    assert.equal(localStorage.getItem('fremd'), alt);
    assert.equal(localStorage.length, 4);
}));
