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

    try {
        const scenario = new URLSearchParams(window.location.search).get('scenario') || 'virtualized';
        const grid = document.getElementById('library-grid');
        const cards = Array.from(grid.querySelectorAll('.library-item'));
        const metrics = loadGridMetrics(grid);

        if (scenario === 'virtualized') {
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
        } else if (scenario === 'legacy-transform') {
            cards.forEach((card, index) => {
                const row = Math.floor(index / metrics.columns);
                const column = index % metrics.columns;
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

function validateResult(result) {
    assert.equal(
        result.prefersReducedMotion,
        false,
        'the layout check must run with default animations enabled'
    );
    assert.ok(result.waitMs > 350, 'the layout check must observe cards after the entrance animation window');
    assert.equal(result.cards.length, 6, 'all six simulated library cards must be measured');
    for (const [index, card] of result.cards.entries()) {
        assert.equal(card.animationName, 'none', `card ${index} must not bind nexfilm-item-in`);
        assert.equal(card.transform, 'none', `card ${index} must not keep a transform`);
        assert.ok(card.width > 0 && card.height > 0, `card ${index} must have a measurable box`);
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

fs.mkdirSync(path.join(root, 'target'), { recursive: true });
let tempDir = null;
try {
    tempDir = fs.mkdtempSync(path.join(root, 'target', 'verify-library-grid-layout-'));
    const htmlPath = path.join(tempDir, 'verify-library-grid-layout.html');
    fs.writeFileSync(htmlPath, html);
    const htmlUrl = pathToFileURL(htmlPath).href;

    for (const scenario of ['virtualized', 'legacy-transform']) {
        const result = runScenario(htmlUrl, scenario);
        validateResult(result);
        console.log(
            `Library grid layout passed (${scenario}): 6 cards, ` +
            `${result.uniqueLeftValues.length} columns, 0 overlaps, history animation retained.`
        );
    }
    console.log('Library grid layout regression verified with default CSS animations enabled.');
} finally {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
}
