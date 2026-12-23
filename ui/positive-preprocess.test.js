const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
const i18n = fs.readFileSync(path.join(__dirname, 'i18n.js'), 'utf8');

function extract(startMarker, endMarker) {
    const start = main.indexOf(startMarker);
    const end = main.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start, `missing source range ${startMarker}`);
    return main.slice(start, end);
}

assert.match(main, /function defaultPositivePreprocess\(/);
assert.match(main, /function normalizePositivePreprocess\(/);
assert.match(main, /let currentPositivePreprocess = defaultPositivePreprocess\(\);/);
assert.match(main, /positive_preprocess: normalizePositivePreprocess\(currentPositivePreprocess\)/);
assert.match(main, /currentPositivePreprocess = normalizePositivePreprocess\(params\.positive_preprocess\)/);
assert.match(main, /currentPositivePreprocess = defaultPositivePreprocess\(\)/);
assert.match(main, /uniform int u_positive_preprocess_enabled;/);
assert.match(main, /uniform vec3 u_positive_wb_gain;/);
assert.match(main, /uniform float u_positive_exposure_ev;/);
assert.match(main, /uniform float u_positive_shadow_lift;/);
assert.match(main, /uniform float u_positive_highlight_rolloff;/);
assert.match(main, /vec3 applyPositivePreprocess\(vec3 rgb\)/);
assert.match(main, /float black_anchor = smoothstep\(0\.0015, 0\.006, y\);/);
assert.match(main, /float shadow_gain = 1\.0 \+ shadowLift \* 1\.25 \* exp\(-y \/ 0\.085\) \* black_anchor;/);
assert.match(main, /float y_lifted = y \* shadow_gain;/);
assert.match(main, /float chroma = smoothstep\(0\.002, 0\.01, y\);/);
assert.match(main, /color = mix\(vec3\(y_lifted\), color \* shadow_gain, chroma\);/);
assert.doesNotMatch(main, /shadowLift \* 1\.45 \* y/);
assert.match(main, /float knee = mix\(0\.96, 0\.68, rolloff\);/);
assert.match(main, /float yOut = knee \+ span \* \(excess \/ \(excess \+ span\)\);/);
assert.match(main, /u_positive_preprocess_enabled_loc = gl\.getUniformLocation/);
assert.match(main, /currentPositivePreprocess = normalizePositivePreprocess\(\{/);
assert.match(main, /async function runAutoPreprocessRoll\(rollId\)/);
assert.match(main, /invoke\('auto_preprocess_positive_roll'/);
assert.match(main, /await runAutoPreprocessRoll\(rollId\);/);
assert.match(main, /positiveRollSupportsPreprocess\(rollId\)/);
assert.match(i18n, /'develop\.autoPreprocessRoll'/);
assert.match(i18n, /'develop\.processingPositiveRoll'/);
assert.match(i18n, /'develop\.rollPositivePreprocessComplete'/);

const helperSource = extract(
    'function defaultPositivePreprocess()',
    'function resetLocalDensityDefaults(polarity)'
);
{
    const context = {};
    vm.createContext(context);
    vm.runInContext(helperSource, context);
    assert.deepEqual(JSON.parse(JSON.stringify(context.defaultPositivePreprocess())), {
        enabled: false,
        wb_gain: [1.0, 1.0, 1.0],
        exposure_ev: 0,
        shadow_lift: 0,
        highlight_rolloff: 0
    });
    const normalized = context.normalizePositivePreprocess({
        enabled: 1,
        wb_gain: [2.0, 0.4, 'bad'],
        exposure_ev: 9,
        shadow_lift: -2,
        highlight_rolloff: 0.45
    });
    assert.equal(normalized.enabled, true);
    assert.deepEqual(Array.from(normalized.wb_gain), [1.22, 0.82, 1.0]);
    assert.equal(normalized.exposure_ev, 1.8);
    assert.equal(normalized.shadow_lift, 0);
    assert.equal(normalized.highlight_rolloff, 0.45);
}

const layoutSource = extract(
    'function rollHasCompleteAnchors(rollId)',
    'function updateFilmModeButtons()'
);
function button() {
    const segment = {
        classes: new Set(),
        classList: {
            toggle(name, active) {
                if (active) segment.classes.add(name);
                else segment.classes.delete(name);
            }
        }
    };
    return {
        hidden: false,
        disabled: false,
        title: '',
        attributes: {},
        closest() { return segment; },
        setAttribute(name, value) { this.attributes[name] = value; },
        segment
    };
}
function layoutContext({ polarity, loose }) {
    const roll = {
        roll_id: 'roll-1',
        format: loose ? 'Loose' : '135',
        film_stock: loose ? 'Loose Import' : 'E100',
        density_anchors: {
            d_min_base: { scope: 'roll' },
            d_max_full_exposure: { scope: 'roll' }
        }
    };
    const auto = button();
    const autoRoll = button();
    const context = {
        currentFilmPolarity: polarity,
        current_geom: { calibration_points: null },
        activeId: 'frame-1',
        isCalibrationMode: false,
        autoInvertRollProgress: null,
        btnAutoColor: auto,
        btnAutoColorRoll: autoRoll,
        allRolls: [roll],
        getDevelopRollId: () => roll.roll_id,
        isLooseImportRoll: candidate => candidate.format === 'Loose',
        pipelineRequiresFilmArea: () => true,
        i18nText: key => key,
        updateInvertActionLayout: null,
        updateAutoInvertAvailability: null
    };
    vm.createContext(context);
    vm.runInContext(layoutSource, context);
    context.updateAutoInvertAvailability();
    return context;
}
{
    const positive = layoutContext({ polarity: 'positive', loose: false });
    assert.equal(positive.btnAutoColorRoll.hidden, false);
    assert.equal(positive.btnAutoColorRoll.disabled, false);
    assert.equal(positive.btnAutoColorRoll.title, 'develop.autoPreprocessRoll');

    const positiveLoose = layoutContext({ polarity: 'positive', loose: true });
    assert.equal(positiveLoose.btnAutoColorRoll.hidden, true);
    assert.equal(positiveLoose.btnAutoColorRoll.disabled, true);

    const negative = layoutContext({ polarity: 'negative', loose: false });
    assert.equal(negative.btnAutoColorRoll.hidden, false);
    assert.equal(negative.btnAutoColorRoll.disabled, false);
    assert.equal(negative.btnAutoColorRoll.title, 'develop.autoInvertRoll');
}

console.log('Positive preprocess UI contract tests passed.');
