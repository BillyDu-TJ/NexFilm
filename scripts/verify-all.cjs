#!/usr/bin/env node
/**
 * Unified offline verification gate mirroring .github/workflows/release.yml.
 * Strictly offline and CI-safe: never depends on test_picture/, Chrome, or Python.
 *
 * Usage:
 *   node scripts/verify-all.cjs
 *   node scripts/verify-all.cjs --skip-rust
 *   node scripts/verify-all.cjs --only i18n
 *   node scripts/verify-all.cjs --fail-fast
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const skipRust = args.includes('--skip-rust');
const failFast = args.includes('--fail-fast');
const onlyIdx = args.indexOf('--only');
const onlyFilter = onlyIdx >= 0 && args[onlyIdx + 1] ? args[onlyIdx + 1].toLowerCase() : null;

const uiSyntaxFiles = [
    'ui/main.js',
    'ui/strip-workbench.js',
    'ui/develop-interactions.js',
    'ui/settings-copy.js',
    'ui/selection.js',
    'ui/geometry.js',
    'ui/contact-sheet.js',
    'ui/density-math.js',
    'ui/tone-curve.js',
];

const uiUnitTests = fs.readdirSync(path.join(ROOT, 'ui'))
    .filter(name => name.endsWith('.test.js'))
    .sort()
    .map(name => path.join('ui', name));

const contractScripts = [
    'scripts/verify-contact-sheet.cjs',
    'scripts/verify-density-contract.cjs',
    'scripts/verify-i18n-contract.cjs',
    'scripts/verify-histogram-contract.cjs',
    'scripts/verify-geometry-contract.cjs',
    'scripts/verify-library-management-contract.cjs',
    'scripts/verify-ui-startup-order.cjs',
    'scripts/verify-runtime-assets.cjs',
    'scripts/verify-slider-contract.cjs',
    'scripts/verify-updater-contract.cjs',
    'scripts/verify-updater-ui.cjs',
    'scripts/verify-webgl-shaders.cjs',
    'scripts/verify-develop-detail-ui.cjs',
    'scripts/verify-webgl-context-recovery.cjs',
    'scripts/verify-webgl-preview-quality.cjs',
    'scripts/verify-roll-notes-and-linear-export.cjs',
    'scripts/verify-library-grid-layout.cjs',
    'scripts/verify-film-area-ui.cjs',
    'scripts/verify-calibration-profile-ui.cjs',
    'scripts/verify-handbook-sync.cjs',
    'scripts/verify-polarity-contract.cjs',
    'scripts/verify-strip-split-contract.cjs',
    'scripts/verify-lut-contract.cjs',
    'scripts/verify-lut-parity.cjs',
    'scripts/verify-luts.cjs',
    'scripts/verify-film-gate-contract.cjs',
];

const steps = [];
if (!skipRust) {
    steps.push(
        { name: 'cargo fmt --check', cmd: 'cargo', argv: ['fmt', '--check'] },
        {
            name: 'cargo fmt (film_gate_eval)',
            cmd: 'cargo',
            argv: ['fmt', '--manifest-path', 'tools/film_gate_eval/Cargo.toml', '--', '--check'],
        },
        { name: 'cargo test --locked --lib', cmd: 'cargo', argv: ['test', '--locked', '--lib'] },
        {
            name: 'cargo test (film_gate_eval)',
            cmd: 'cargo',
            argv: ['test', '--manifest-path', 'tools/film_gate_eval/Cargo.toml', '--locked', '--offline'],
        },
    );
}

for (const file of uiSyntaxFiles) {
    steps.push({ name: `syntax ${file}`, cmd: process.execPath, argv: ['--check', file] });
}

if (uiUnitTests.length > 0) {
    steps.push({
        name: `node --test ui/*.test.js (${uiUnitTests.length} files)`,
        cmd: process.execPath,
        argv: ['--test', ...uiUnitTests],
    });
}

steps.push({
    name: 'node --test scripts/sync-release-to-r2.test.mjs',
    cmd: process.execPath,
    argv: ['--test', 'scripts/sync-release-to-r2.test.mjs'],
});

for (const script of contractScripts) {
    steps.push({ name: script, cmd: process.execPath, argv: [script] });
}

const selected = onlyFilter
    ? steps.filter(step => step.name.toLowerCase().includes(onlyFilter))
    : steps;

if (selected.length === 0) {
    console.error(`No verification steps matched filter: ${onlyFilter}`);
    process.exit(1);
}

console.log(`[verify-all] Running ${selected.length} offline verification step(s)...\n`);
const results = [];
let failedCount = 0;

for (const step of selected) {
    const start = Date.now();
    process.stdout.write(`> ${step.name} ... `);
    const proc = spawnSync(step.cmd, step.argv, {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, FORCE_COLOR: '0' },
    });
    const elapsed = ((Date.now() - start) / 1000).toFixed(2);
    const ok = proc.status === 0 && !proc.error;
    if (ok) {
        console.log(`PASS (${elapsed}s)`);
        results.push({ name: step.name, ok: true, elapsed });
    } else {
        failedCount += 1;
        console.log(`FAIL (${elapsed}s)`);
        if (proc.error) console.error(proc.error.message);
        const out = `${proc.stdout || ''}\n${proc.stderr || ''}`.trim();
        if (out) {
            const lines = out.split(/\r?\n/);
            const tail = lines.slice(-60).join('\n');
            console.error('--- output tail ---\n' + tail + '\n-------------------');
        }
        results.push({ name: step.name, ok: false, elapsed });
        if (failFast) break;
    }
}

console.log(`\n[verify-all] Summary: ${results.length - failedCount}/${results.length} passed, ${failedCount} failed.`);
if (failedCount > 0) {
    console.error('Failed steps:');
    for (const r of results.filter(item => !item.ok)) {
        console.error(`  - ${r.name} (${r.elapsed}s)`);
    }
    process.exit(1);
}
