#!/usr/bin/env node
/**
 * Local-only color visual regression orchestrator over read-only test_picture/.
 * NEVER runs in cloud CI; NEVER writes to test_picture/; NEVER commits private images.
 *
 * Usage:
 *   node scripts/verify-visual-pipeline.cjs --init-manifest
 *   node scripts/verify-visual-pipeline.cjs --init-manifest --update-baseline v1.3.0
 *   node scripts/verify-visual-pipeline.cjs --baseline v1.3.0
 *   node scripts/verify-visual-pipeline.cjs --update-baseline v1.4.0
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const TEST_PICTURE_ROOT = path.join(ROOT, 'test_picture');
const BASELINES_ROOT = path.join(ROOT, '.visual-baselines');
const MANIFEST_PATH = path.join(BASELINES_ROOT, 'manifest.json');
const COMPOSE_SCRIPT = path.join(ROOT, 'scripts', 'visual-regression', 'compose_matrix.py');

const SUPPORTED_EXTS = new Set(['.tif', '.tiff', '.dng', '.fff', '.nef', '.cr2', '.arw', '.rw2', '.jpg', '.jpeg', '.png']);

const args = process.argv.slice(2);
const initManifest = args.includes('--init-manifest');
const baselineIdx = args.indexOf('--baseline');
const baselineName = baselineIdx >= 0 ? args[baselineIdx + 1] : null;
const updateIdx = args.indexOf('--update-baseline');
const updateBaselineName = updateIdx >= 0 ? args[updateIdx + 1] : null;

function assertNotInsideTestPicture(targetPath) {
    const resolvedTarget = path.resolve(targetPath).toLowerCase();
    const resolvedProtected = path.resolve(TEST_PICTURE_ROOT).toLowerCase();
    if (resolvedTarget === resolvedProtected || resolvedTarget.startsWith(resolvedProtected + path.sep)) {
        throw new Error(`SAFETY ABORT: refusing to write inside test_picture/: ${targetPath}`);
    }
}

function listImages(dir) {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true })
        .filter(entry => entry.isFile() && SUPPORTED_EXTS.has(path.extname(entry.name).toLowerCase()))
        .map(entry => entry.name)
        .sort();
}

function buildManifest() {
    const samples = [];
    const add = (id, category, relativePath, mode, expectedPolarity = 'negative', assertAutoPolarity = false) => {
        const full = path.join(TEST_PICTURE_ROOT, relativePath);
        if (!fs.existsSync(full)) return;
        samples.push({
            id,
            category,
            relative_path: relativePath.replace(/\\/g, '/'),
            mode,
            expected_polarity: expectedPolarity,
            assert_auto_polarity: assertAutoPolarity,
        });
    };

    const pickFromDir = (dirName, count, mode, idPrefix, options = {}) => {
        const dirPath = path.join(TEST_PICTURE_ROOT, dirName);
        const files = listImages(dirPath);
        let picked = [];
        if (options.preferNames) {
            for (const preferred of options.preferNames) {
                if (files.includes(preferred)) picked.push(preferred);
            }
        }
        for (const f of files) {
            if (picked.length >= count) break;
            if (!picked.includes(f)) picked.push(f);
        }
        picked.forEach((name, idx) => {
            add(
                `${idPrefix}_${String(idx + 1).padStart(2, '0')}`,
                dirName,
                path.posix.join(dirName, name),
                mode,
                options.expectedPolarity || 'negative',
                Boolean(options.assertAutoPolarity),
            );
        });
    };

    pickFromDir('哈苏FFF', 1, 'negative-color', 'hasselblad_fff');
    pickFromDir('红外除尘扫描原片', 1, 'negative-color', 'ir_dust_scan');
    pickFromDir('佳能5DS', 1, 'negative-color', 'canon_5ds');
    pickFromDir('精益8200', 1, 'negative-color', 'plustek_8200');
    pickFromDir('乐凯_异常', 2, 'negative-color', 'lucky_abnormal', {
        preferNames: ['000947900001.tif', '000947900004.tif'],
    });
    pickFromDir('尼康NEF 翻拍', 1, 'negative-color', 'nikon_nef');
    pickFromDir('扫描件', 1, 'negative-color', 'generic_scan');
    pickFromDir('异常发黄_测试', 2, 'negative-color', 'yellow_cast');
    pickFromDir('正片翻拍', 2, 'positive', 'positive_slide', {
        expectedPolarity: 'positive',
        assertAutoPolarity: true,
    });
    pickFromDir('lr拼接_彩负', 1, 'negative-color', 'lr_pano_color');
    pickFromDir('lr拼接_黑白', 1, 'negative-bw', 'lr_pano_bw');

    const rootFiles = listImages(TEST_PICTURE_ROOT);
    const rootArw = rootFiles.find(name => path.extname(name).toLowerCase() === '.arw');
    if (rootArw) {
        add('sony_arw_01', 'root_arw', rootArw, 'negative-color', 'negative', false);
    }

    return {
        version: 1,
        generated_at: new Date().toISOString(),
        note: 'LOCAL ONLY (gitignored). Do not commit this file.',
        samples,
    };
}

function copyDirRecursive(src, dst) {
    assertNotInsideTestPicture(dst);
    fs.rmSync(dst, { recursive: true, force: true });
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        const s = path.join(src, entry.name);
        const d = path.join(dst, entry.name);
        if (entry.isDirectory()) {
            copyDirRecursive(s, d);
        } else if (entry.isFile()) {
            fs.copyFileSync(s, d);
        }
    }
}

function runStamp() {
    return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

function main() {
    if (!fs.existsSync(TEST_PICTURE_ROOT)) {
        console.log('[visual-regression] test_picture/ not found; skipping local visual regression.');
        process.exit(0);
    }

    assertNotInsideTestPicture(BASELINES_ROOT);
    fs.mkdirSync(BASELINES_ROOT, { recursive: true });

    if (initManifest || !fs.existsSync(MANIFEST_PATH)) {
        const manifest = buildManifest();
        fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
        console.log(`[visual-regression] Wrote local manifest with ${manifest.samples.length} samples to .visual-baselines/manifest.json`);
    }

    if (initManifest && !baselineName && !updateBaselineName) {
        process.exit(0);
    }

    const outDir = path.join(ROOT, 'target', 'visual-regression', runStamp());
    assertNotInsideTestPicture(outDir);
    fs.mkdirSync(outDir, { recursive: true });

    console.log(`[visual-regression] Running Rust pipeline harness -> ${path.relative(ROOT, outDir)}`);
    const cargoProc = spawnSync(
        'cargo',
        [
            'test',
            '--lib',
            'visual_regression_harness::run_visual_regression_manifest',
            '--',
            '--ignored',
            '--nocapture',
        ],
        {
            cwd: ROOT,
            stdio: 'inherit',
            env: {
                ...process.env,
                NEXFILM_VISUAL_MANIFEST: MANIFEST_PATH,
                NEXFILM_VISUAL_OUT: outDir,
                NEXFILM_TEST_PICTURE_ROOT: TEST_PICTURE_ROOT,
            },
        },
    );

    if (cargoProc.status !== 0) {
        console.error('[visual-regression] Rust visual harness failed.');
        process.exit(cargoProc.status || 1);
    }

    const effectiveBaseline = baselineName
        ? path.join(BASELINES_ROOT, baselineName)
        : (updateBaselineName ? null : (fs.existsSync(path.join(BASELINES_ROOT, 'v1.3.0')) ? path.join(BASELINES_ROOT, 'v1.3.0') : null));

    const pyArgs = [COMPOSE_SCRIPT, '--run-dir', outDir];
    if (effectiveBaseline && fs.existsSync(path.join(effectiveBaseline, 'metrics.json'))) {
        pyArgs.push('--baseline-dir', effectiveBaseline);
    }

    const pyCmd = process.platform === 'win32' ? 'python' : 'python3';
    const pyProc = spawnSync(pyCmd, pyArgs, { cwd: ROOT, stdio: 'inherit' });

    if (updateBaselineName) {
        const baselineDst = path.join(BASELINES_ROOT, updateBaselineName);
        assertNotInsideTestPicture(baselineDst);
        copyDirRecursive(outDir, baselineDst);
        console.log(`[visual-regression] Updated local baseline: .visual-baselines/${updateBaselineName}/`);
    }

    if (pyProc.status !== 0) {
        console.error('[visual-regression] Visual matrix reported FAILURES. Inspect report.md and matrix.jpg.');
        process.exit(pyProc.status || 1);
    }

    console.log(`[visual-regression] Matrix: ${path.join(outDir, 'matrix.jpg')}`);
    console.log(`[visual-regression] Report: ${path.join(outDir, 'report.md')}`);
}

main();
