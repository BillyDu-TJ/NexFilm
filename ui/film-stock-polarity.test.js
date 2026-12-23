const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
const start = main.indexOf('const POSITIVE_FILM_KEYWORDS');
const end = main.indexOf('function syncRollPolarityFromFilmInput', start);
assert.ok(start >= 0 && end > start, 'film stock polarity helpers must exist in main.js');

const context = {};
vm.createContext(context);
vm.runInContext(main.slice(start, end), context);

const keywordCases = [
    ['Kodak E100VS', 'positive'],
    ['Kodak E100', 'positive'],
    ['Kodak E100G', 'positive'],
    ['Fujifilm Velvia 50', 'positive'],
    ['Fujifilm Provia 100F', 'positive'],
    ['Fujifilm Astia 100F', 'positive'],
    ['Kodak Ektachrome E100', 'positive'],
    ['Agfa CT precisa 100', 'positive'],
    ['Fomapan R 100', 'positive'],
    ['Kodak 5294', 'positive'],
    ['E-6 slide film', 'positive'],
    ['E6 reversal', 'positive'],
    ['正片', 'positive'],
    ['反转片', 'positive'],
    ['Kodak Portra 400', 'negative'],
    ['Kodak Gold 200', 'negative'],
    ['Kodak Ultramax 400', 'negative'],
    ['Kodak Ektar 100', 'negative'],
    ['Kodak ColorPlus 200', 'negative'],
    ['Cinestill 800T', 'negative'],
    ['Kodak 5219 500T', 'negative'],
    ['Fomapan 100', 'negative'],
    ['Fomapan 400', 'negative'],
    ['Ilford HP5+', 'negative'],
    ['Ilford FP4+', 'negative'],
    ['Kodak Tri-X 400', 'negative'],
    ['Kodak TMAX 400', 'negative'],
    ['Ilford Delta 3200', 'negative'],
    ['Fujifilm Acros 100', 'negative'],
    ['Kentmere 400', 'negative'],
    ['Lucky C200', 'negative'],
    ['Harman Phoenix 200', 'negative'],
    ['负片', 'negative'],
    ['', null],
    ['   ', null],
    ['My Custom Film', null],
];

for (const [name, expected] of keywordCases) {
    assert.equal(
        context.filmStockPolarity(name),
        expected,
        `${JSON.stringify(name)} polarity hint`
    );
    assert.equal(
        context.filmStockImpliesPositive(name),
        expected === 'positive',
        `${JSON.stringify(name)} implies positive`
    );
}

const selectWithOption = (value, groupLabel) => ({
    selectedOptions: [{
        value,
        textContent: value,
        parentElement: groupLabel ? { tagName: 'OPTGROUP', label: groupLabel } : null,
    }],
});

assert.equal(context.filmStockImpliesPositive(selectWithOption('Fujifilm Velvia 50', 'Slide/Reversal')), true);
assert.equal(context.filmStockImpliesPositive(selectWithOption('Kodak Portra 400', 'Color Negative')), false);
assert.equal(context.filmStockPolarity(selectWithOption('Custom Reversal', 'User Defined')), 'positive');
assert.equal(context.filmStockPolarity(selectWithOption('Custom Negative', 'User Defined')), 'negative');
assert.equal(context.filmStockPolarity(selectWithOption('__new__', 'Slide/Reversal')), null);
assert.equal(context.filmStockImpliesPositive(selectWithOption('', 'Slide/Reversal')), false);
assert.equal(context.filmStockImpliesPositive(null), false);

assert.match(main, /autoDetectPolarity: true/, 'loose imports must request automatic polarity detection');
assert.match(main, /autoDetectPolarity \}/, 'roll imports must forward the explicit-polarity decision');
assert.match(main, /auto_detected_positive_count/, 'import_complete must surface auto-detected positive frames');

console.log('Film stock polarity keyword tests passed.');
