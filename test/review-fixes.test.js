import test from 'node:test';
import assert from 'node:assert/strict';

import { runtimeState } from '../src/config/runtime-state.js';
import { suchKonfigurationenDefault } from '../src/config/defaults/ausstattung.js';
import { removeSpiegellessMirrorBegriffe } from '../src/config/migration/index.js';
import { findConfigEntryForRawLabel, stringsMatchForHighlight } from '../src/core/search/automode.js';
import { collectConfigMatches } from '../src/core/search/config-matches.js';
import { cleanText, tokenize } from '../src/core/text/normalize.js';
import { summarizeConfigImport } from '../src/popup/import-summary.js';

function mitDefaults(fn) {
    const vorher = runtimeState.suchKonfigurationen;
    runtimeState.suchKonfigurationen = suchKonfigurationenDefault;
    try { fn(); } finally { runtimeState.suchKonfigurationen = vorher; }
}

const zuordnung = label => findConfigEntryForRawLabel(label)?.anzeige || null;

const treffer = text => collectConfigMatches(
    [{ id: 'features', confidence: 'high', tokens: tokenize(text) }],
    suchKonfigurationenDefault
).map(h => h.anzeige);

test('kürzere Rohbegriffe gelten nicht als das speziellere Merkmal', () => mitDefaults(() => {
    for (const label of ['Tempomat', 'Radio', 'Leder', 'Lenkrad', 'Kamera', 'Fahrwerk', 'Heckklappe']) {
        assert.equal(zuordnung(label), null, label);
    }
    assert.notEqual(zuordnung('Notbremsassistent'), 'Bremsassistent');
}));

test('echte Listeneinträge werden weiter zugeordnet', () => mitDefaults(() => {
    assert.equal(zuordnung('Abstandstempomat'), 'Abstandstempomat');
    assert.equal(zuordnung('Sitzheizung vorne'), 'Sitzheizung');
    assert.equal(zuordnung('Xenonscheinwerfer'), 'Bi-/Xenon-Scheinwerfer');
    assert.equal(zuordnung('Elektr. Heckklappe'), 'Elektr. Heckklappe');
}));

test('Tempomat wird nicht vom Abstandstempomat verdeckt', () => {
    assert.equal(stringsMatchForHighlight('Tempomat', { anzeige: 'Abstandstempomat' }), false);
});

test('Sitz-Angaben markieren keine Außenspiegel', () => {
    for (const text of ['Elektr. verstellbare Sitze', 'Sitze heizbar beide']) {
        assert.ok(!treffer(text).some(a => a.startsWith('Außenspiegel')), text);
    }
    const spiegel = treffer('Außenspiegel elektr. verstell- und heizbar, beide');
    assert.ok(spiegel.includes('Außenspiegel beheizbar'));
    assert.ok(spiegel.includes('Außenspiegel elektr. verstellbar'));
});

test('verneinte Ausstattung ist kein Treffer', () => mitDefaults(() => {
    for (const text of ['ohne Anhängerkupplung', 'ohne Panorama Schiebedach', 'keine elektr. Heckklappe']) {
        assert.deepEqual(treffer(text), [], text);
        assert.equal(zuordnung(text), null, text);
    }
    assert.ok(treffer('ohne Navi, Anhängerkupplung').includes('Anhängerkupplung'));
}));

test('AdBlue und CarPlay bleiben ein Wort', () => {
    assert.equal(cleanText('AdBlue-Technologie'), 'adblue technologie');
    assert.ok(treffer('AdBlue-Technologie').includes('AdBlue / SCR'));
    assert.ok(treffer('Apple CarPlay').includes('Apple Carplay'));
});

test('Migration entfernt Spiegel-Begriffe ohne „Spiegel“ nur bei altem Schema', () => {
    const alt = [{ anzeige: 'Außenspiegel elektr. verstellbar', begriffe: ['elek spiegel', 'elektr verstell'] }];
    assert.deepEqual(removeSpiegellessMirrorBegriffe(alt, 13)[0].begriffe, ['elek spiegel']);
    assert.deepEqual(removeSpiegellessMirrorBegriffe(alt, 14)[0].begriffe, alt[0].begriffe);
});

test('Import mit kaputtem Eintrag wird abgelehnt', () => {
    assert.equal(summarizeConfigImport('{"suchKonfigurationen":[null]}', 14).ok, false);
    assert.equal(summarizeConfigImport('{"mergeGruppenConfig":[{"basis":1}]}', 14).ok, false);
    assert.equal(summarizeConfigImport('{"suchKonfigurationen":[{"anzeige":"A","begriffe":["a"]}]}', 14).ok, true);
});
