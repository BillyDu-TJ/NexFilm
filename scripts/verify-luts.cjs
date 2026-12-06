const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const root = path.resolve(__dirname, '..');
const lutDir = path.join(root, 'assets', 'luts');
const manifest = JSON.parse(fs.readFileSync(path.join(lutDir, 'manifest.json'), 'utf8'));
const licenses = fs.readFileSync(path.join(lutDir, 'LICENSES.md'), 'utf8');
const allowedLicenses = new Set(['CC BY-SA 4.0', 'GPL-3.0-only']);
const printCategories = new Set(['color-print', 'cinema-print', 'bw-paper']);
const stageForCategory = category => (printCategories.has(category) ? 'print' : 'look');

const CINEON_OFFSET = 10 ** ((95 - 685) / 300);
const CINEON_BLACK = 95 / 1023;
const CINEON_WHITE = 685 / 1023;
const MIDGRAY_SRGB = 0.4614;

assert.equal(manifest.version, 1);
assert.equal(manifest.categories.length, 4);
assert.ok(!manifest.categories.some(category => category.id === 'scanner'));
assert.equal(manifest.luts.length, 23);
assert.equal(new Set(manifest.luts.map(entry => entry.id)).size, manifest.luts.length);
assert.equal(new Set(manifest.luts.map(entry => entry.file)).size, manifest.luts.length);

const bundledFiles = fs.readdirSync(lutDir).filter(name => name.endsWith('.cube.gz'));
assert.equal(bundledFiles.length, manifest.luts.length);
assert.deepEqual(
    bundledFiles.slice().sort(),
    manifest.luts.map(entry => entry.file).sort(),
);
const totalBytes = bundledFiles.reduce(
    (sum, name) => sum + fs.statSync(path.join(lutDir, name)).size,
    0,
);
assert.ok(totalBytes >= 1.5 * 1024 * 1024, `LUT bundle is unexpectedly small: ${totalBytes} B`);
assert.ok(totalBytes <= 5 * 1024 * 1024, `LUT bundle exceeds the 5 MB budget: ${totalBytes} B`);

for (const entry of manifest.luts) {
    assert.ok(entry.id.startsWith('builtin:'), `${entry.file} has no stable builtin id`);
    const category = manifest.categories.find(item => item.id === entry.category);
    assert.ok(category, `${entry.id} has no category`);
    const expectedStage = stageForCategory(entry.category);
    assert.equal(entry.stage, expectedStage, `${entry.id} has the wrong stage`);
    assert.equal(
        entry.default_domain,
        expectedStage === 'print' ? 'cineon_log' : 'display_srgb',
        `${entry.id} has the wrong default domain`,
    );
    assert.ok(allowedLicenses.has(entry.license), `${entry.id} has an unexpected license: ${entry.license}`);
    assert.ok(entry.source && entry.source.trim(), `${entry.id} has no source record`);
    assert.ok(licenses.includes(entry.id), `${entry.id} is missing from LICENSES.md`);
    assert.ok(licenses.includes(entry.file), `${entry.file} is missing from LICENSES.md`);
    assert.match(entry.file, /\.cube\.gz$/, `${entry.file} is not a compressed LUT`);
}
assert.ok(
    !licenses.includes('spektrafilm 3bb2c2d') && !licenses.includes('Derived from spektrafilm'),
    'LICENSES.md still attributes a bundled LUT to a spektrafilm export',
);

function parseCube(file, stage) {
    const compressed = fs.readFileSync(path.join(lutDir, file));
    const text = zlib.gunzipSync(compressed).toString('utf8');
    assert.ok(!/LUT_1D_SIZE/.test(text), `${file} is still a 1D LUT`);
    if (stage === 'print') {
        assert.match(text, /^INPUT_DOMAIN\s+CINEON_LOG\s*$/m, `${file} does not declare Cineon Log input`);
    }
    const sizeMatch = text.match(/^LUT_3D_SIZE\s+(\d+)\s*$/m);
    assert.ok(sizeMatch, `${file} has no LUT_3D_SIZE`);
    const size = Number(sizeMatch[1]);
    assert.equal(size, 33, `${file} is not 33^3`);
    assert.match(text, /^DOMAIN_MIN\s+0(?:\.0+)?\s+0(?:\.0+)?\s+0(?:\.0+)?\s*$/m);
    assert.match(text, /^DOMAIN_MAX\s+1(?:\.0+)?\s+1(?:\.0+)?\s+1(?:\.0+)?\s*$/m);
    const values = [];
    for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#') || /^[A-Z_]/.test(trimmed)) continue;
        const parts = trimmed.split(/\s+/).map(Number);
        if (parts.length !== 3 || parts.some(value => !Number.isFinite(value))) continue;
        values.push(parts);
    }
    assert.equal(values.length, 33 ** 3, `${file} has ${values.length} entries`);
    return { size, values };
}

function indexOf(size, r, g, b) {
    return (b * size + g) * size + r;
}

function sampleTetrahedral(cube, rgb) {
    const { size, values } = cube;
    const position = rgb.map(value => Math.min(1, Math.max(0, value)) * (size - 1));
    const low = position.map(value => Math.floor(value));
    const high = low.map(value => Math.min(value + 1, size - 1));
    const f = position.map((value, channel) => value - low[channel]);
    const texel = (r, g, b) => values[indexOf(size, r, g, b)];
    const c000 = texel(low[0], low[1], low[2]);
    const c111 = texel(high[0], high[1], high[2]);
    const c100 = texel(high[0], low[1], low[2]);
    const c010 = texel(low[0], high[1], low[2]);
    const c001 = texel(low[0], low[1], high[2]);
    const c110 = texel(high[0], high[1], low[2]);
    const c101 = texel(high[0], low[1], high[2]);
    const c011 = texel(low[0], high[1], high[2]);
    const [r, g, b] = f;
    let weights;
    let colors;
    if (r > g) {
        if (g > b) {
            weights = [1 - r, r - g, g - b, b];
            colors = [c000, c100, c110, c111];
        } else if (r > b) {
            weights = [1 - r, r - b, b - g, g];
            colors = [c000, c100, c101, c111];
        } else {
            weights = [1 - b, b - r, r - g, g];
            colors = [c000, c001, c101, c111];
        }
    } else if (b > g) {
        weights = [1 - b, b - g, g - r, r];
        colors = [c000, c001, c011, c111];
    } else if (b > r) {
        weights = [1 - g, g - b, b - r, r];
        colors = [c000, c010, c011, c111];
    } else {
        weights = [1 - g, g - r, r - b, b];
        colors = [c000, c010, c110, c111];
    }
    return [0, 1, 2].map(channel =>
        weights.reduce((sum, weight, index) => sum + weight * colors[index][channel], 0)
    );
}

function luma(rgb) {
    return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}

function srgbToLinear(value) {
    const v = Math.min(1, Math.max(0, value));
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function linearToCineonCode(linear) {
    const scaled = Math.max(linear, 0) * (1 - CINEON_OFFSET) + CINEON_OFFSET;
    const code = (685 + 300 * Math.log10(scaled)) / 1023;
    return Math.min(1, Math.max(CINEON_BLACK, code));
}

function displayToCineonCode(value) {
    return linearToCineonCode(srgbToLinear(value));
}

const samplesById = new Map();
const bwGrades = [];
const ladderSamples = new Map();
const printCount = { color: 0, cinema: 0, bw: 0 };
for (const entry of manifest.luts) {
    const cube = parseCube(entry.file, entry.stage);
    const stage = entry.stage;

    if (stage === 'print') {
        const black = sampleTetrahedral(cube, [CINEON_BLACK, CINEON_BLACK, CINEON_BLACK]);
        const white = sampleTetrahedral(cube, [CINEON_WHITE, CINEON_WHITE, CINEON_WHITE]);
        assert.ok(
            luma(black) <= 0.06,
            `${entry.id} lifts the paper black too far: ${black}`,
        );
        assert.ok(
            luma(white) >= 0.91,
            `${entry.id} never reaches a printable white: ${white}`,
        );
        let previousLuma = -Infinity;
        for (let step = 0; step <= 128; step += 1) {
            const code = CINEON_BLACK + (step / 128) * (CINEON_WHITE - CINEON_BLACK);
            const output = sampleTetrahedral(cube, [code, code, code]);
            const currentLuma = luma(output);
            assert.ok(
                currentLuma + 1e-5 >= previousLuma,
                `${entry.id} print gray axis is not monotonic at code ${code}`,
            );
            previousLuma = currentLuma;
        }
        let previousWorkingLuma = -Infinity;
        let increasingSteps = 0;
        for (let step = 0; step <= 32; step += 1) {
            const code = 200 / 1023 + (step / 32) * ((800 - 200) / 1023);
            const output = sampleTetrahedral(cube, [code, code, code]);
            const currentLuma = luma(output);
            if (step > 0 && currentLuma > previousWorkingLuma) {
                increasingSteps += 1;
            }
            if (step > 0) {
                assert.ok(
                    currentLuma >= previousWorkingLuma,
                    `${entry.id} print gray axis decreases inside the 200..800 working range`,
                );
            }
            previousWorkingLuma = currentLuma;
        }
        assert.ok(
            increasingSteps >= 24,
            `${entry.id} print gray axis has almost no progression in the 200..800 working range`,
        );

        for (const linear of [2, 4]) {
            const code = linearToCineonCode(linear);
            const output = sampleTetrahedral(cube, [code, code, code]);
            assert.ok(
                output.every(value => value < 0.999999),
                `${entry.id} hard-clips the ${linear}x highlight shoulder: ${output}`,
            );
            assert.ok(
                luma(output) <= luma(white) + 0.05,
                `${entry.id} shoulder escapes the paper base: ${output}`,
            );
        }

        const midCode = displayToCineonCode(MIDGRAY_SRGB);
        const middle = sampleTetrahedral(cube, [midCode, midCode, midCode]);
        if (/^builtin:cinema-print\/kodak-2383-d(55|60|65)$/.test(entry.id)) {
            ladderSamples.set(entry.id, {
                white: sampleTetrahedral(cube, [CINEON_WHITE, CINEON_WHITE, CINEON_WHITE]),
                mid: middle,
            });
        }
        assert.ok(
            luma(middle) >= 0.44 && luma(middle) <= 0.50,
            `${entry.id} moves Cineon mid-grey to ${luma(middle)}`,
        );
        assert.ok(
            Math.max(...middle) - Math.min(...middle) <= 0.035,
            `${entry.id} mid-grey chroma exceeds the print gate: ${middle}`,
        );
        if (entry.category === 'color-print') {
            let previousWorkingLuma = -Infinity;
            const workSteps = [];
            for (let step = 0; step <= 32; step += 1) {
                const code = 256 / 1023 + (step / 32) * ((634 - 256) / 1023);
                const output = sampleTetrahedral(cube, [code, code, code]);
                const currentLuma = luma(output);
                if (step > 0) workSteps.push(currentLuma - previousWorkingLuma);
                previousWorkingLuma = currentLuma;
            }
            const positive = workSteps.filter(value => value > 0);
            const median = positive
                .slice()
                .sort((a, b) => a - b)[Math.floor(positive.length / 2)];
            const ratio = Math.max(...workSteps) / median;
            assert.ok(
                ratio <= 2.6,
                `${entry.id} mid-tone adjacent step ratio is ${ratio.toFixed(2)} (> 2.6)`,
            );
        }
    } else {
        const black = sampleTetrahedral(cube, [0, 0, 0]);
        const white = sampleTetrahedral(cube, [1, 1, 1]);
        assert.ok(
            black.every(value => value <= 0.10),
            `${entry.id} lifts black too far: ${black}`,
        );
        assert.ok(
            white.every(value => value >= 0.65 && value <= 1.02),
            `${entry.id} has an unreasonable white point: ${white}`,
        );
        let previous = [-Infinity, -Infinity, -Infinity];
        let previousLuma = -Infinity;
        for (let step = 0; step <= 64; step += 1) {
            const value = step / 64;
            const output = sampleTetrahedral(cube, [value, value, value]);
            output.forEach((channel, index) => {
                assert.ok(
                    channel + 1e-5 >= previous[index],
                    `${entry.id} gray axis is not monotonic at ${value}: ${output}`,
                );
            });
            const currentLuma = luma(output);
            assert.ok(
                currentLuma + 1e-5 >= previousLuma,
                `${entry.id} luminance is not monotonic at ${value}`,
            );
            previous = output;
            previousLuma = currentLuma;
        }
        const middle = sampleTetrahedral(cube, [0.5, 0.5, 0.5]);
        assert.ok(
            luma(middle) >= 0.42 && luma(middle) <= 0.86,
            `${entry.id} shifts perceptual mid-grey to ${luma(middle)}`,
        );
    }

    if (entry.category === 'bw-paper') {
        printCount.bw += 1;
        for (const [label, color] of [
            ['red', [1, 0, 0]],
            ['green', [0, 1, 0]],
            ['blue', [0, 0, 1]],
            ['sky', [0.35, 0.58, 0.86]],
        ]) {
            const code = color.map(displayToCineonCode);
            const output = sampleTetrahedral(cube, code);
            const spread = Math.max(...output) - Math.min(...output);
            assert.ok(
                spread <= 1e-5,
                `${entry.id} retains ${label} chroma (${spread}): ${output}`,
            );
        }
        bwGrades.push([
            sampleTetrahedral(cube, [300 / 1023, 300 / 1023, 300 / 1023]),
            sampleTetrahedral(cube, [600 / 1023, 600 / 1023, 600 / 1023]),
        ]);
    } else if (entry.category === 'color-print') {
        printCount.color += 1;
    } else if (entry.category === 'cinema-print') {
        printCount.cinema += 1;
    }

    const sample = rgb => sampleTetrahedral(
        cube,
        stage === 'print' ? rgb.map(displayToCineonCode) : rgb,
    );
    samplesById.set(entry.id, {
        skin: sample([0.86, 0.66, 0.56]),
        sky: sample([0.36, 0.62, 0.86]),
        shadow: sample([0.16, 0.14, 0.17]),
    });
    if (entry.category !== 'bw-paper') {
        const inputs = {
            skin: [0.86, 0.66, 0.56],
            sky: [0.36, 0.62, 0.86],
            shadow: [0.16, 0.14, 0.17],
        };
        const maximumDelta = Object.keys(inputs).reduce((maximum, key) => {
            const output = samplesById.get(entry.id)[key];
            return Math.max(
                maximum,
                ...output.map((value, index) => Math.abs(value - inputs[key][index])),
            );
        }, 0);
        assert.ok(
            maximumDelta > 0.02,
            `${entry.id} is effectively an identity LUT (${maximumDelta})`,
        );
    }
}

assert.equal(printCount.color, 6);
assert.equal(printCount.cinema, 4);
assert.equal(printCount.bw, 7);
assert.equal(bwGrades.length, 7);
for (let index = 0; index < bwGrades.length - 1; index += 1) {
    assert.ok(
        luma(bwGrades[index][0]) > luma(bwGrades[index + 1][0]) + 1e-5,
        'MGFB contrast grades are not monotonically increasing at the low end',
    );
    assert.ok(
        luma(bwGrades[index][1]) < luma(bwGrades[index + 1][1]) - 1e-5,
        'MGFB contrast grades are not monotonically increasing at the high end',
    );
}

const distinguishedIds = [
    'builtin:color-print/kodak-portra-endura',
    'builtin:color-print/kodak-supra-endura',
    'builtin:color-print/kodak-ultra-endura',
    'builtin:color-print/kodak-endura-premier',
    'builtin:color-print/kodak-ektacolor-edge',
    'builtin:color-print/fujifilm-crystal-archive',
    'builtin:cinema-print/kodak-2383-d60',
    'builtin:cinema-print/kodak-2393',
    'builtin:stylized/kodak-portra-400',
    'builtin:stylized/fujifilm-fp-100c',
];
for (let left = 0; left < distinguishedIds.length; left += 1) {
    for (let right = left + 1; right < distinguishedIds.length; right += 1) {
        const a = samplesById.get(distinguishedIds[left]);
        const b = samplesById.get(distinguishedIds[right]);
        const maximumDifference = ['skin', 'sky', 'shadow'].reduce((maximum, key) => {
            const patchDifference = Math.max(...a[key].map((value, index) =>
                Math.abs(value - b[key][index])
            ));
            return Math.max(maximum, patchDifference);
        }, 0);
        assert.ok(
            maximumDifference > 0.015,
            `${distinguishedIds[left]} and ${distinguishedIds[right]} are too similar (${maximumDifference})`,
        );
    }
}

const variants2383 = [
    'builtin:cinema-print/kodak-2383-d55',
    'builtin:cinema-print/kodak-2383-d60',
    'builtin:cinema-print/kodak-2383-d65',
];
const warmth = rgb => rgb[0] - rgb[2];
for (const field of ['white', 'mid']) {
    const [d55, d60, d65] = variants2383.map(id => warmth(ladderSamples.get(id)[field]));
    assert.ok(
        d55 - d60 >= 0.015 && d60 - d65 >= 0.015,
        `2383 ${field} ladder is not warm->cool: D55=${d55.toFixed(4)} `
        + `D60=${d60.toFixed(4)} D65=${d65.toFixed(4)}`,
    );
}

console.log(
    `Verified ${manifest.luts.length} compressed 33^3 LUTs across `
    + `${manifest.categories.length} groups (${(totalBytes / 1024 / 1024).toFixed(2)} MB): `
    + `${printCount.color + printCount.cinema + printCount.bw} print-stage, `
    + `${manifest.luts.length - printCount.color - printCount.cinema - printCount.bw} look-stage.`,
);
