const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const root = path.resolve(__dirname, '..');
const lutDir = path.join(root, 'assets', 'luts');
const manifest = JSON.parse(fs.readFileSync(path.join(lutDir, 'manifest.json'), 'utf8'));
const licenses = fs.readFileSync(path.join(lutDir, 'LICENSES.md'), 'utf8');
const allowedLicenses = new Set(['CC BY-SA 4.0', 'GPL-3.0-only']);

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
assert.ok(totalBytes >= 3 * 1024 * 1024, `LUT bundle is unexpectedly small: ${totalBytes} B`);
assert.ok(totalBytes <= 6 * 1024 * 1024, `LUT bundle exceeds the 6 MB budget: ${totalBytes} B`);

for (const entry of manifest.luts) {
    assert.ok(entry.id.startsWith('builtin:'), `${entry.file} has no stable builtin id`);
    assert.ok(manifest.categories.some(category => category.id === entry.category), `${entry.id} has no category`);
    assert.equal(entry.default_domain, 'display_srgb');
    assert.ok(allowedLicenses.has(entry.license), `${entry.id} has an unexpected license: ${entry.license}`);
    assert.ok(entry.source && entry.source.trim(), `${entry.id} has no source record`);
    assert.ok(licenses.includes(entry.id), `${entry.id} is missing from LICENSES.md`);
    assert.ok(licenses.includes(entry.file), `${entry.file} is missing from LICENSES.md`);
    assert.match(entry.file, /\.cube\.gz$/, `${entry.file} is not a compressed LUT`);
}

function parseCube(file) {
    const compressed = fs.readFileSync(path.join(lutDir, file));
    const text = zlib.gunzipSync(compressed).toString('utf8');
    assert.ok(!/LUT_1D_SIZE/.test(text), `${file} is still a 1D LUT`);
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

const samplesById = new Map();
const bwGrades = [];
for (const entry of manifest.luts) {
    const cube = parseCube(entry.file);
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
    if (entry.category === 'bw-paper') {
        for (const [label, color] of [
            ['red', [1, 0, 0]],
            ['green', [0, 1, 0]],
            ['blue', [0, 0, 1]],
            ['sky', [0.35, 0.58, 0.86]],
        ]) {
            const output = sampleTetrahedral(cube, color);
            const spread = Math.max(...output) - Math.min(...output);
            assert.ok(
                spread <= 0.025,
                `${entry.id} retains ${label} chroma (${spread}): ${output}`,
            );
        }
        bwGrades.push([
            sampleTetrahedral(cube, [0.25, 0.25, 0.25]),
            sampleTetrahedral(cube, [0.75, 0.75, 0.75]),
        ]);
    }
    samplesById.set(entry.id, {
        skin: sampleTetrahedral(cube, [0.86, 0.66, 0.56]),
        sky: sampleTetrahedral(cube, [0.36, 0.62, 0.86]),
        shadow: sampleTetrahedral(cube, [0.16, 0.14, 0.17]),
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
            maximumDelta > 0.03,
            `${entry.id} is effectively an identity LUT (${maximumDelta})`,
        );
    }
}

assert.equal(bwGrades.length, 7);
for (let index = 0; index < bwGrades.length - 1; index += 1) {
    assert.ok(
        luma(bwGrades[index][0]) > luma(bwGrades[index + 1][0]),
        'MGFB contrast grades are not monotonically increasing at the low end',
    );
    assert.ok(
        luma(bwGrades[index][1]) < luma(bwGrades[index + 1][1]),
        'MGFB contrast grades are not monotonically increasing at the high end',
    );
}

const distinguishedIds = [
    'builtin:color-print/kodak-portra-endura',
    'builtin:cinema-print/kodak-2383-d60',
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
            maximumDifference > 0.02,
            `${distinguishedIds[left]} and ${distinguishedIds[right]} are too similar (${maximumDifference})`,
        );
    }
}

console.log(
    `Verified ${manifest.luts.length} compressed 33^3 LUTs across `
    + `${manifest.categories.length} groups (${(totalBytes / 1024 / 1024).toFixed(2)} MB).`,
);
