const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const puppeteer = require(path.join(__dirname, '..', 'website', 'node_modules', 'puppeteer-core'));

const root = path.resolve(__dirname, '..');
const publicRoot = path.join(root, 'website', 'public');
const demoRoot = path.join(publicRoot, 'workspace-demo');
const outputRoot = path.join(root, 'target', 'ui-visual-audit');
const chromePath = process.env.CHROME_PATH
    || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

if (!fs.existsSync(path.join(demoRoot, 'index.html'))) {
    throw new Error('workspace-demo is missing; run node website/scripts/sync-workspace-demo.mjs first');
}

const mimeTypes = {
    '.css': 'text/css; charset=utf-8',
    '.gif': 'image/gif',
    '.html': 'text/html; charset=utf-8',
    '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
};

function startServer() {
    const server = http.createServer((request, response) => {
        const requestPath = decodeURIComponent((request.url || '/').split('?')[0]);
        const resolved = path.resolve(publicRoot, `.${requestPath}`);
        if (!resolved.startsWith(publicRoot)) {
            response.writeHead(403);
            response.end('Forbidden');
            return;
        }
        let filePath = resolved;
        try {
            if (fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, 'index.html');
        } catch {
            response.writeHead(404);
            response.end('Not found');
            return;
        }
        try {
            const body = fs.readFileSync(filePath);
            response.writeHead(200, {
                'Content-Type': mimeTypes[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
                'Cache-Control': 'no-store',
            });
            response.end(body);
        } catch {
            response.writeHead(404);
            response.end('Not found');
        }
    });
    return new Promise(resolve => {
        server.listen(0, '127.0.0.1', () => resolve({
            server,
            url: `http://127.0.0.1:${server.address().port}/workspace-demo/`,
        }));
    });
}

async function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitForSelector(page, selector, timeout = 15000) {
    await page.waitForSelector(selector, { timeout });
}

async function setTheme(page, theme) {
    await page.evaluate(value => localStorage.setItem('nexfilm-theme', value), theme);
    await page.reload({ waitUntil: 'networkidle2' });
    await waitForSelector(page, '#view-library');
    const state = await page.evaluate(() => ({
        className: document.getElementById('view-library')?.className,
        bodyTheme: document.body.dataset.theme,
        bodyText: document.body.innerText.slice(0, 160),
    }));
    console.log(`[audit] ${theme}`, state);
    await page.evaluate(() => {
        if (typeof switchView === 'function') switchView('library');
    });
    await page.waitForFunction(
        () => document.querySelector('#view-library')?.classList.contains('is-active'),
        { timeout: 15000 },
    );
    await wait(1200);
    const lutProbe = await page.evaluate(async () => {
        const current = await window.__TAURI__.core.invoke('load_3d_lut', {
            path: 'builtin:color-print/kodak-portra-endura',
        });
        const legacy = await window.__TAURI__.core.invoke('load_3d_lut', {
            path: 'C:/OldInstall/assets/luts/Kodak 2383.cube',
        });
        return {
            size: current.size,
            bytes: current.data.length,
            is1d: current.is_1d,
            legacySize: legacy.size,
            legacyBytes: legacy.data.length,
        };
    });
    if (lutProbe.size !== 33
        || lutProbe.is1d
        || lutProbe.bytes !== 33 ** 3 * 16
        || lutProbe.legacySize !== 33
        || lutProbe.legacyBytes !== 33 ** 3 * 16) {
        throw new Error(`browser .cube.gz probe failed: ${JSON.stringify(lutProbe)}`);
    }
}

async function openDevelop(page) {
    await page.click('#nav-develop');
    await page.waitForFunction(
        () => document.querySelector('#view-develop')?.classList.contains('is-active'),
        { timeout: 10000 },
    );
    await wait(1600);
}

async function capture(page, name) {
    await page.screenshot({ path: path.join(outputRoot, `${name}.png`), fullPage: false });
}

async function captureInspector(page, name) {
    const clip = await page.evaluate(() => {
        const inspector = document.getElementById('develop-inspector');
        const rect = inspector.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
    await page.screenshot({
        path: path.join(outputRoot, `${name}.png`),
        clip: {
            x: Math.max(0, clip.x),
            y: Math.max(0, clip.y),
            width: Math.min(clip.width, 420),
            height: Math.max(0, clip.height),
        },
    });
}

async function openToolsMenu(page) {
    await page.evaluate(() => {
        const trigger = Array.from(document.querySelectorAll('#native-menu-bar .menu-trigger'))
            .find(button => button.textContent.trim().toLowerCase() === 'tools');
        trigger?.click();
    });
    await wait(250);
}

async function openLibraryContextMenu(page, { multi = false } = {}) {
    await page.click('#nav-library');
    await page.waitForFunction(
        () => document.querySelector('#view-library')?.classList.contains('is-active'),
        { timeout: 10000 },
    );
    await waitForSelector(page, '#library-grid .library-item');
    const items = await page.$$('#library-grid .library-item');
    if (multi && items.length >= 3) {
        await items[0].click();
        await page.keyboard.down('Control');
        await items[1].click();
        await items[2].click();
        await page.keyboard.up('Control');
        await items[2].click({ button: 'right' });
    } else {
        await items[0].click({ button: 'right' });
    }
    await wait(250);
}

async function openRollImport(page) {
    await page.click('#btn-import');
    await waitForSelector(page, '#import-choice-modal:not(.pointer-events-none)');
    await page.click('#btn-import-by-roll');
    await page.waitForFunction(
        () => !document.getElementById('roll-metadata-modal')?.classList.contains('pointer-events-none'),
        { timeout: 10000 },
    );
    await wait(250);
}

async function showStripBanner(page) {
    await page.evaluate(() => {
        const banner = document.getElementById('strip-suggestion-banner');
        if (banner) banner.hidden = false;
    });
    await wait(200);
    const segment = await page.evaluate(() => {
        const buttons = Array.from(document.querySelectorAll('#inspector-mode .inspector-film-segment > button'));
        return {
            count: buttons.length,
            widths: buttons.map(button => Math.round(button.getBoundingClientRect().width)),
            heights: buttons.map(button => Math.round(button.getBoundingClientRect().height)),
            active: buttons.filter(button => button.classList.contains('is-active')).map(button => button.id),
            domainHidden: document.getElementById('lut-domain-field')?.hidden,
        };
    });
    if (segment.count !== 3
        || Math.max(...segment.widths) - Math.min(...segment.widths) > 1
        || new Set(segment.heights).size !== 1
        || segment.active.length !== 1
        || segment.domainHidden !== true) {
        throw new Error(`film mode/domain UI probe failed: ${JSON.stringify(segment)}`);
    }
}

async function showStripWorkbench(page) {
    await page.evaluate(() => {
        const modal = document.getElementById('strip-workbench-modal');
        if (!modal) return;
        modal.hidden = false;
        modal.setAttribute('aria-hidden', 'false');
        const count = document.getElementById('strip-workbench-count');
        if (count) count.textContent = '3';
        const list = document.getElementById('strip-workbench-strip-list');
        if (list) {
            const preview = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
                '<svg xmlns="http://www.w3.org/2000/svg" width="116" height="84"><rect width="116" height="84" fill="#9f745a"/><rect x="18" y="10" width="80" height="64" fill="#d8bfa8"/></svg>'
            );
            list.innerHTML = ['Portra 400 · Strip 1', 'Portra 400 · Strip 2', 'Vision3 · Strip 3']
                .map((label, index) => `
                    <button type="button" class="strip-workbench-strip${index === 0 ? ' is-active' : ''}">
                        <img src="${preview}" alt="">
                        <span><strong>${label}</strong><small>Horizontal · ${index === 0 ? 5 : 4} frames</small></span>
                        <span class="strip-workbench-strip-count">${index === 0 ? 5 : 4}</span>
                    </button>
                `).join('');
        }
        const empty = document.getElementById('strip-workbench-empty');
        if (empty) empty.hidden = true;
        const status = document.getElementById('strip-workbench-status');
        if (status) status.textContent = '5 frames detected';
        const canvas = document.getElementById('strip-workbench-canvas');
        if (canvas) {
            canvas.width = 980;
            canvas.height = 420;
            const context = canvas.getContext('2d');
            const gradient = context.createLinearGradient(0, 0, 980, 420);
            gradient.addColorStop(0, '#d9c8b4');
            gradient.addColorStop(0.5, '#8e6b59');
            gradient.addColorStop(1, '#2d2624');
            context.fillStyle = gradient;
            context.fillRect(0, 0, 980, 420);
            context.fillStyle = 'rgba(255,255,255,.18)';
            for (let index = 0; index < 5; index += 1) {
                context.fillRect(32 + index * 190, 42, 160, 330);
            }
            context.strokeStyle = '#4893dd';
            context.lineWidth = 4;
            for (let index = 0; index < 5; index += 1) {
                context.strokeRect(24 + index * 190, 34, 176, 348);
            }
        }
    });
    await wait(300);
}

async function auditTheme(browser, url, theme) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
    page.on('pageerror', error => console.error(`[audit:${theme}] pageerror`, error.message));
    page.on('console', message => {
        if (message.type() === 'error') console.error(`[audit:${theme}] console`, message.text());
    });
    await page.goto(url, { waitUntil: 'networkidle2' });
    await setTheme(page, theme);

    await openDevelop(page);
    const filmModeProbe = await page.evaluate(() => {
        const state = captureEditState();
        if (!state) return { error: 'no edit state' };
        updateUIFromParams({ ...state.params, film_mode: 'BW' }, state.geom);
        const bwActive = document.getElementById('btn-mode-bw')?.classList.contains('is-active');
        const saturationDisabled = document.getElementById('saturation')?.disabled;
        updateUIFromParams(state.params, state.geom);
        const restoredColor = document.getElementById('btn-mode-negative')?.classList.contains('is-active')
            && document.getElementById('saturation')?.disabled === false;
        return { bwActive, saturationDisabled, restoredColor };
    });
    if (!filmModeProbe.bwActive
        || filmModeProbe.saturationDisabled !== true
        || !filmModeProbe.restoredColor) {
        throw new Error(`BW restore probe failed: ${JSON.stringify(filmModeProbe)}`);
    }
    const bwSourceProbe = await page.evaluate(async () => {
        if (document.getElementById('btn-mode-positive')?.disabled) {
            return { skipped: 'positive view unavailable before Auto Invert' };
        }
        await selectFilmMode('positive');
        const positive = captureEditState();
        await selectFilmMode('bw');
        const bw = captureEditState();
        await selectFilmMode('negative');
        const restored = captureEditState();
        return {
            positiveMode: positive?.params?.film_mode,
            positivePolarity: positive?.params?.film_polarity,
            positiveInversion: positive?.params?.inversion_enabled,
            bwMode: bw?.params?.film_mode,
            bwPolarity: bw?.params?.film_polarity,
            bwInversion: bw?.params?.inversion_enabled,
            restoredMode: restored?.params?.film_mode,
            restoredInversion: restored?.params?.inversion_enabled,
        };
    });
    if (!bwSourceProbe.skipped
        && (bwSourceProbe.positivePolarity !== 'positive'
            || bwSourceProbe.positiveInversion !== false
            || bwSourceProbe.bwMode !== 'BW'
            || bwSourceProbe.bwPolarity !== 'positive'
            || bwSourceProbe.bwInversion !== false
            || bwSourceProbe.restoredMode !== 'Color'
            || bwSourceProbe.restoredInversion !== false)) {
        throw new Error(`BW source probe failed: ${JSON.stringify(bwSourceProbe)}`);
    }
    await page.evaluate(() => {
        document.getElementById('inspector-controls').scrollTop = 0;
    });
    await wait(200);
    await capture(page, `develop-top-${theme}`);
    await captureInspector(page, `develop-inspector-top-${theme}`);

    await page.$eval('#inspector-print', element => element.scrollIntoView({ block: 'center' }));
    await wait(300);
    await captureInspector(page, `print-panel-${theme}`);

    await openToolsMenu(page);
    await capture(page, `tools-menu-${theme}`);

    await openLibraryContextMenu(page);
    await capture(page, `library-context-menu-${theme}`);
    await page.hover('#library-context-menu [data-library-context-action="negative"]');
    await wait(150);
    await capture(page, `library-context-menu-hover-${theme}`);
    await page.keyboard.press('Escape');
    await openLibraryContextMenu(page, { multi: true });
    await capture(page, `library-context-menu-multi-${theme}`);

    await page.keyboard.press('Escape');
    await openRollImport(page);
    await capture(page, `roll-import-${theme}`);
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
        document.getElementById('roll-metadata-modal')?.classList.add('opacity-0', 'pointer-events-none');
    });

    await showStripBanner(page);
    await capture(page, `strip-banner-${theme}`);
    await showStripWorkbench(page);
    await capture(page, `strip-workbench-${theme}`);

    await page.evaluate(() => {
        document.getElementById('strip-workbench-modal').hidden = true;
        document.getElementById('nav-develop').click();
    });
    await wait(300);
    await page.click('#btn-mode-bw');
    await wait(300);
    const bwState = await page.evaluate(() => ({
        active: document.querySelector('#inspector-mode .inspector-film-segment > button.is-active')?.id,
        saturationDisabled: document.getElementById('saturation')?.disabled,
    }));
    if (bwState.active !== 'btn-mode-bw' || bwState.saturationDisabled !== true) {
        throw new Error(`B&W mode probe failed: ${JSON.stringify(bwState)}`);
    }
    await page.click('#btn-mode-negative');
    await wait(300);

    const lutData = await page.evaluate(async () => {
        return window.__TAURI__.core.invoke('load_3d_lut', {
            path: 'builtin:color-print/kodak-portra-endura',
        });
    });
    await page.evaluate(async data => {
        await applyLUT(data, 'C:/Custom/Test.cube.gz', true, { lutDomain: 'display_srgb' });
    }, lutData);
    await wait(200);
    const customDomainVisible = await page.evaluate(
        () => document.getElementById('lut-domain-field')?.hidden === false,
    );
    if (!customDomainVisible) throw new Error('custom LUT did not reveal the input domain');
    await page.select('#select-builtin-lut', 'builtin:color-print/kodak-portra-endura');
    await page.waitForFunction(
        () => document.getElementById('lut-domain-field')?.hidden === true,
        { timeout: 10000 },
    );

    await page.close();
}

async function main() {
    fs.mkdirSync(outputRoot, { recursive: true });
    const { server, url } = await startServer();
    const browser = await puppeteer.launch({
        executablePath: chromePath,
        headless: 'new',
        args: [
            '--no-sandbox',
            '--disable-gpu-sandbox',
            '--enable-webgl',
            '--use-angle=swiftshader',
            '--hide-scrollbars',
        ],
    });
    try {
        for (const theme of ['light', 'dark']) await auditTheme(browser, url, theme);
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
    const files = fs.readdirSync(outputRoot).filter(name => name.endsWith('.png')).sort();
    console.log(`Visual audit screenshots (${files.length}):`);
    for (const file of files) console.log(`  target/ui-visual-audit/${file}`);
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
