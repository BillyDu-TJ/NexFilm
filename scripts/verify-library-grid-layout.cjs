const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');
const chromeCandidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];
const browser = chromeCandidates.find(candidate => candidate && fs.existsSync(candidate));
if (!browser) {
    throw new Error('Chrome or Edge was not found. Set CHROME_PATH to run the library grid layout check.');
}

const styleHref = pathToFileURL(path.join(root, 'ui', 'style.css')).href;
const referenceHref = pathToFileURL(path.join(root, 'ui', 'reference.css')).href;

const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<link rel="stylesheet" href="${styleHref}">
<link rel="stylesheet" href="${referenceHref}">
<style>
*, *::before, *::after { box-sizing: border-box; }
html, body { width: 100%; height: 100%; margin: 0; }
.grid { display: grid; }
.flex { display: flex; }
.flex-col { flex-direction: column; }
.relative { position: relative; }
.overflow-hidden { overflow: hidden; }
#fixture-root { width: 920px; height: 760px; }
#view-library { width: 920px !important; height: 760px !important; display: flex !important; flex-direction: column; }
#view-library > .library-content { flex: 1 1 auto; width: 100% !important; height: 100% !important; min-height: 0; }
#theme-probe { display: none; }
</style>
<style id="scenario-style"></style>
</head>
<body data-theme="light">
<div id="fixture-root">
    <section id="view-library" class="flex flex-col is-active" aria-hidden="false">
        <div class="view-content library-content flex-1">
            <div id="library-grid" class="grid">
                <div class="library-item overflow-hidden relative" data-card="0"></div>
                <div class="library-item overflow-hidden relative selected" data-card="1"></div>
                <div class="library-item overflow-hidden relative" data-card="2"></div>
                <div class="library-item overflow-hidden relative" data-card="3"></div>
                <div class="library-item overflow-hidden relative" data-card="4"></div>
                <div class="library-item overflow-hidden relative" data-card="5"></div>
            </div>
        </div>
    </section>
</div>
<div style="position: absolute; left: -10000px; top: 0; width: 920px;">
    <section id="view-history">
        <div class="library-content view-content">
            <div id="history-internal-grid" class="grid">
                <div class="library-item overflow-hidden relative"></div>
            </div>
        </div>
    </section>
</div>
<div id="develop-inspector">
    <div class="control-group">
        <span class="control-group-actions">
            <button id="btn-wb-eyedropper" class="text-zinc-400 hover:text-white p-1 is-active" type="button"></button>
        </span>
    </div>
</div>
<div id="theme-probe"></div>
<pre id="result">pending</pre>
<script>
(async function () {
    const resultElement = document.getElementById('result');
    const WAIT_MS = 420;
    const GAP = 12;
    const MIN_ITEM_WIDTH = 190;

    function finish(payload) {
        resultElement.textContent = JSON.stringify(payload);
    }

    function wait(milliseconds) {
        return new Promise(resolve => setTimeout(resolve, milliseconds));
    }

    function rectOf(element) {
        const rect = element.getBoundingClientRect();
        return {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
        };
    }

    function overlapArea(a, b) {
        const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        return width > 0 && height > 0 ? width * height : 0;
    }

    function loadGridMetrics(grid) {
        const width = grid.clientWidth || grid.parentElement.clientWidth;
        const columns = Math.max(1, Math.floor((width + GAP) / (MIN_ITEM_WIDTH + GAP)));
        const itemWidth = (width - GAP * (columns - 1)) / columns;
        const itemHeight = itemWidth * 0.75;
        const rowStride = itemHeight + GAP;
        return { width, columns, itemWidth, itemHeight, rowStride };
    }

    function applyLeftTopAbsoluteLayout(grid, cards, metrics) {
        const rowCount = Math.ceil(cards.length / metrics.columns);
        grid.style.display = 'block';
        grid.style.position = 'relative';
        grid.style.height = Math.max(0, rowCount * metrics.rowStride - GAP) + 'px';
        cards.forEach((card, index) => {
            const row = Math.floor(index / metrics.columns);
            const column = index % metrics.columns;
            card.style.position = 'absolute';
            card.style.left = column * (metrics.itemWidth + GAP) + 'px';
            card.style.top = row * metrics.rowStride + 'px';
            card.style.width = metrics.itemWidth + 'px';
            card.style.height = metrics.itemHeight + 'px';
            card.style.transform = 'none';
        });
    }

    try {
        const scenario = new URLSearchParams(window.location.search).get('scenario') || 'virtualized';
        const grid = document.getElementById('library-grid');
        const cards = Array.from(grid.querySelectorAll('.library-item'));
        const metrics = loadGridMetrics(grid);
        const scenarioStyle = document.getElementById('scenario-style');
        let testAnimationOverride = false;

        if (scenario === 'virtualized' || scenario === 'virtualized-legacy-animation') {
            if (scenario === 'virtualized-legacy-animation') {
                // Re-enable the entrance animation from a later, higher-specificity
                // test rule. The identity transform also overrides production
                // transform:none so this run cannot rely on that declaration for layout.
                scenarioStyle.textContent =
                    '#fixture-root #library-grid .library-item {' +
                    'animation: nexfilm-item-in 220ms cubic-bezier(.22, 1, .36, 1) both !important;' +
                    'transform: translate3d(0px, 0px, 0px) !important;' +
                    '}';
                testAnimationOverride = true;
            }
            applyLeftTopAbsoluteLayout(grid, cards, metrics);
        } else if (scenario === 'legacy-transform') {
            // Historical failure mode: old JS wrote absolute coordinates only
            // through inline translate3d, leaving left/top at their effective
            // 0,0 default and switching the grid to block. Production
            // transform:none!important therefore collapses every tile.
            const rowCount = Math.ceil(cards.length / metrics.columns);
            grid.style.display = 'block';
            grid.style.position = 'relative';
            grid.style.height = Math.max(0, rowCount * metrics.rowStride - GAP) + 'px';
            cards.forEach((card, index) => {
                const row = Math.floor(index / metrics.columns);
                const column = index % metrics.columns;
                card.style.position = 'absolute';
                card.style.left = '0px';
                card.style.top = '0px';
                card.style.width = metrics.itemWidth + 'px';
                card.style.height = metrics.itemHeight + 'px';
                card.style.transform =
                    'translate3d(' + column * (metrics.itemWidth + GAP) + 'px, ' +
                    row * metrics.rowStride + 'px, 0)';
            });
        } else {
            throw new Error('Unknown scenario: ' + scenario);
        }

        await wait(WAIT_MS);

        const cardStates = cards.map(card => {
            const computed = getComputedStyle(card);
            const rect = rectOf(card);
            return {
                animationName: computed.animationName,
                transform: computed.transform,
                ...rect,
            };
        });
        const overlaps = [];
        for (let leftIndex = 0; leftIndex < cardStates.length; leftIndex++) {
            for (let rightIndex = leftIndex + 1; rightIndex < cardStates.length; rightIndex++) {
                const area = overlapArea(cardStates[leftIndex], cardStates[rightIndex]);
                if (area > 1) {
                    overlaps.push({ leftIndex, rightIndex, area });
                }
            }
        }

        const historyCard = document.querySelector('#history-internal-grid .library-item');
        const historyStyle = getComputedStyle(historyCard);
        const eyedropper = document.getElementById('btn-wb-eyedropper');
        const probe = document.getElementById('theme-probe');
        const themeChecks = {};
        cards[1].style.setProperty('transition', 'none', 'important');

        for (const theme of ['light', 'dark']) {
            document.body.dataset.theme = theme;
            await wait(180);
            probe.style.color = 'var(--ui-brand)';
            probe.style.backgroundColor = 'var(--ui-surface-soft)';
            const selectedStyle = getComputedStyle(cards[1]);
            const eyedropperStyle = getComputedStyle(eyedropper);
            const probeStyle = getComputedStyle(probe);
            themeChecks[theme] = {
                selectedOutlineStyle: selectedStyle.outlineStyle,
                selectedOutlineWidth: parseFloat(selectedStyle.outlineWidth),
                selectedOutlineColor: selectedStyle.outlineColor,
                expectedOutlineColor: probeStyle.color,
                eyedropperColor: eyedropperStyle.color,
                eyedropperBackground: eyedropperStyle.backgroundColor,
                expectedBrandColor: probeStyle.color,
                expectedSurfaceSoft: probeStyle.backgroundColor,
            };
        }

        finish({
            ok: true,
            scenario,
            waitMs: WAIT_MS,
            prefersReducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
            cards: cardStates,
            uniqueLeftValues: [...new Set(cardStates.map(card => Math.round(card.left * 100) / 100))],
            overlaps,
            historyAnimationName: historyStyle.animationName,
            testAnimationOverride,
            themes: themeChecks,
        });
    } catch (error) {
        finish({ ok: false, error: error && error.stack ? error.stack : String(error) });
    }
})();
</script>
</body>
</html>`;

function decodeEntities(value) {
    return value
        .replaceAll('&quot;', '"')
        .replaceAll('&#39;', "'")
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&amp;', '&');
}

function runScenario(htmlUrl, scenario) {
    const url = `${htmlUrl}?scenario=${encodeURIComponent(scenario)}`;
    const run = childProcess.spawnSync(browser, [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--allow-file-access-from-files',
        '--force-prefers-no-reduced-motion',
        '--force-device-scale-factor=1',
        '--window-size=1200,900',
        '--virtual-time-budget=1400',
        '--dump-dom',
        url,
    ], { encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024 });
    if (run.error) throw run.error;
    if (run.status !== 0) {
        throw new Error(
            `Browser exited with status ${run.status} for ${scenario}: ${run.stderr.trim()}`
        );
    }
    const match = run.stdout.match(/<pre id="result">([\s\S]*?)<\/pre>/);
    if (!match) {
        throw new Error(
            `Browser did not return a layout result for ${scenario}: ${run.stderr.trim()}`
        );
    }
    const rawResult = decodeEntities(match[1]).trim();
    if (rawResult === 'pending') {
        throw new Error(`Browser layout check did not finish for ${scenario}`);
    }
    const result = JSON.parse(rawResult);
    if (!result.ok) {
        throw new Error(`Browser layout check failed for ${scenario}: ${result.error}`);
    }
    return result;
}

function validateCommonResult(result) {
    assert.equal(
        result.prefersReducedMotion,
        false,
        'the layout check must run with default animations enabled'
    );
    assert.ok(result.waitMs > 350, 'the layout check must observe cards after the entrance animation window');
    assert.equal(result.cards.length, 6, 'all six simulated library cards must be measured');
    for (const [index, card] of result.cards.entries()) {
        assert.ok(card.width > 0 && card.height > 0, `card ${index} must have a measurable box`);
    }
    assert.equal(
        result.historyAnimationName,
        'nexfilm-item-in',
        '#history-internal-grid .library-item must keep its entrance animation'
    );
    for (const theme of ['light', 'dark']) {
        const check = result.themes[theme];
        assert.ok(check, `missing ${theme} theme validation`);
        assert.equal(
            check.selectedOutlineStyle,
            'solid',
            `${theme} theme must preserve the selected card outline`
        );
        assert.ok(
            check.selectedOutlineWidth >= 2,
            `${theme} theme selected outline must stay visible`
        );
        assert.equal(
            check.selectedOutlineColor,
            check.expectedOutlineColor,
            `${theme} theme selected outline must use the brand color`
        );
        assert.equal(
            check.eyedropperColor,
            check.expectedBrandColor,
            `${theme} theme active eyedropper must use the brand color`
        );
        assert.equal(
            check.eyedropperBackground,
            check.expectedSurfaceSoft,
            `${theme} theme active eyedropper must use the soft surface background`
        );
        assert.notEqual(
            check.eyedropperColor,
            check.eyedropperBackground,
            `${theme} theme active eyedropper must remain visible`
        );
    }
}

function validateProductionLayout(result) {
    validateCommonResult(result);
    for (const [index, card] of result.cards.entries()) {
        assert.equal(card.animationName, 'none', `card ${index} must not bind nexfilm-item-in`);
        assert.equal(card.transform, 'none', `card ${index} must not keep a transform`);
    }
    assert.ok(
        result.uniqueLeftValues.length >= 2,
        'cards must be laid out across multiple columns'
    );
    assert.deepEqual(
        result.overlaps,
        [],
        `library cards overlap by more than 1px²: ${JSON.stringify(result.overlaps)}`
    );
}

function validateAnimationIndependentResult(result) {
    validateCommonResult(result);
    assert.equal(
        result.testAnimationOverride,
        true,
        'the isolation run must apply its higher-specificity animation override'
    );
    for (const [index, card] of result.cards.entries()) {
        assert.equal(
            card.animationName,
            'nexfilm-item-in',
            `card ${index} must have nexfilm-item-in active during the isolation run`
        );
        assert.notEqual(
            card.transform,
            'none',
            `card ${index} must not depend on production transform:none during the isolation run`
        );
    }
    assert.ok(
        result.uniqueLeftValues.length >= 2,
        'left/top positioned cards must stay in multiple columns while animation is active'
    );
    assert.deepEqual(
        result.overlaps,
        [],
        `left/top positioned cards overlap while animation is active: ${JSON.stringify(result.overlaps)}`
    );
}

function validateLegacyFailureMode(result) {
    assert.equal(
        result.prefersReducedMotion,
        false,
        'the legacy failure mode must be observed with default animations enabled'
    );
    assert.equal(result.cards.length, 6, 'all six legacy-positioned cards must be measured');
    for (const [index, card] of result.cards.entries()) {
        assert.equal(card.animationName, 'none', `legacy card ${index} must not bind nexfilm-item-in`);
        assert.equal(
            card.transform,
            'none',
            `legacy card ${index} must have its inline translate3d suppressed by production CSS`
        );
        assert.ok(card.width > 0 && card.height > 0, `legacy card ${index} must have a measurable box`);
    }
    // Overlap is expected here because old JS relied solely on the suppressed
    // inline transform. This scenario is a failure-mode probe, not a pass condition.
}

fs.mkdirSync(path.join(root, 'target'), { recursive: true });
let tempDir = null;
try {
    tempDir = fs.mkdtempSync(path.join(root, 'target', 'verify-library-grid-layout-'));
    const htmlPath = path.join(tempDir, 'verify-library-grid-layout.html');
    fs.writeFileSync(htmlPath, html);
    const htmlUrl = pathToFileURL(htmlPath).href;

    const virtualized = runScenario(htmlUrl, 'virtualized');
    validateProductionLayout(virtualized);
    console.log(
        `Library grid layout passed (virtualized): 6 cards, ` +
        `${virtualized.uniqueLeftValues.length} columns, 0 overlaps, history animation and themes retained.`
    );

    const animationIndependent = runScenario(htmlUrl, 'virtualized-legacy-animation');
    validateAnimationIndependentResult(animationIndependent);
    console.log(
        `JS layout independence passed (virtualized-legacy-animation): 6 cards, ` +
        `${animationIndependent.uniqueLeftValues.length} columns, 0 overlaps while ` +
        `nexfilm-item-in is active and test transform is not none (left/top owns layout).`
    );

    const legacyFailure = runScenario(htmlUrl, 'legacy-transform');
    validateLegacyFailureMode(legacyFailure);
    console.log(
        `Historical legacy-transform failure mode reproduced (diagnostic only, not a layout pass): ` +
        `6 absolutely positioned cards keep computed transform=none and produce ` +
        `${legacyFailure.overlaps.length} overlapping pairs because left/top are absent.`
    );
    console.log(
        'Library grid regression verified: production left/top layout and JS animation-independent ' +
        'layout pass; legacy inline-translate3d-only positioning is documented as incompatible.'
    );
} finally {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
}
