// Phase 4A visual audit: toolbar, exclusive Dust panel, Visualize Spots,
// canvas pins/source link, and the no-active-image disabled state in both
// themes. All output stays under target/phase4a-visual-audit/.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const puppeteer = require(path.join(__dirname, '..', 'website', 'node_modules', 'puppeteer-core'));
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const publicRoot = path.join(root, 'website', 'public');
const outputRoot = path.join(root, 'target', 'phase4a-visual-audit');
const chromePath = process.env.CHROME_PATH
    || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

execFileSync(process.execPath, [path.join(root, 'website', 'scripts', 'sync-workspace-demo.mjs')], {
    stdio: 'inherit',
});
fs.mkdirSync(outputRoot, { recursive: true });

const mimeTypes = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
};

function startServer() {
    const server = http.createServer((request, response) => {
        console.log('[audit:server]', request.method, request.url);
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

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function openDevelop(page, url, theme) {
    page.on('requestfailed', request => {
        console.error('[audit:requestfailed]', request.url(), request.failure()?.errorText);
    });
    try {
        await page.goto(url, { waitUntil: 'load', timeout: 30000 });
    } catch (error) {
        console.error('[audit:goto]', url, error.message, await page.title().catch(() => '(no title)'));
        throw error;
    }
    await page.evaluate(value => localStorage.setItem('nexfilm-theme', value), theme);
    await page.reload({ waitUntil: 'load', timeout: 30000 });
    await page.waitForSelector('#view-library');
    await wait(900);
    await page.click('#nav-develop');
    await page.waitForFunction(
        () => document.querySelector('#view-develop')?.classList.contains('is-active'),
        { timeout: 15000 },
    );
    await wait(1500);
    const state = await page.evaluate(() => {
        const view = document.getElementById('view-develop');
        const toolbar = document.querySelector('#view-develop > div:first-child > div:first-child');
        const body = document.body.getBoundingClientRect();
        return {
            theme: document.body.dataset.theme,
            inner: [window.innerWidth, window.innerHeight],
            body: [body.width, body.height],
            viewDisplay: getComputedStyle(view).display,
            viewRect: view.getBoundingClientRect().toJSON(),
            inspector: document.getElementById('develop-inspector').getBoundingClientRect().toJSON(),
            panel: document.getElementById('dust-panel')?.getBoundingClientRect().toJSON(),
            toolbar: toolbar?.getBoundingClientRect().toJSON(),
            scroll: [window.scrollX, window.scrollY],
            bodyScroll: [document.body.scrollWidth, document.body.scrollHeight],
            toolbarBackground: getComputedStyle(toolbar).backgroundColor,
            toolbarColor: getComputedStyle(toolbar).color,
        };
    });
    console.log('[audit:page]', state);
    if (state.theme !== theme) {
        throw new Error(`Theme mismatch: wanted ${theme}, got ${state.theme}`);
    }
}

async function clipRect(page, selector) {
    return page.evaluate(query => {
        const element = document.querySelector(query);
        if (!element) throw new Error(`Missing ${query}`);
        const rect = element.getBoundingClientRect();
        return {
            x: Math.max(0, rect.x),
            y: Math.max(0, rect.y),
            width: Math.max(1, rect.width),
            height: Math.max(1, rect.height),
        };
    }, selector);
}

async function captureElement(page, selector, name) {
    const clip = await clipRect(page, selector);
    console.log(`[audit:clip] ${selector}`, clip);
    const element = await page.$(selector);
    if (!element) throw new Error(`Missing ${selector}`);
    await element.screenshot({ path: path.join(outputRoot, `${name}.png`) });
    console.log(`[audit] wrote ${name}.png`);
}

async function setDustDemoState(page) {
    const state = await page.evaluate(() => {
        setDustMode(true);
        currentDustSpots = [
            {
                id: 'audit-spot-one',
                kind: 'spot',
                mode: 'heal',
                source: 'manual',
                points: [[0.38, 0.42]],
                radius: 0.025,
                feather: 0.45,
                opacity: 0.9,
                source_offset: [0.12, 0.03],
                enabled: true,
            },
            {
                id: 'audit-stroke-one',
                kind: 'stroke',
                mode: 'clone',
                source: 'manual',
                points: [[0.56, 0.62], [0.63, 0.59], [0.71, 0.64]],
                radius: 0.012,
                feather: 0.6,
                opacity: 0.8,
                source_offset: [-0.08, 0.07],
                enabled: true,
            },
        ];
        selectedDustSpotId = 'audit-spot-one';
        dustPointer = [0.47, 0.52];
        updateDustPanelState();
        drawDustOverlay();
        requestRender();
        return {
            active: isDustMode,
            panelHidden: document.getElementById('dust-panel').classList.contains('hidden'),
            count: currentDustSpots.length,
            overlayActive: document.getElementById('dust-overlay').classList.contains('is-active'),
            mapping: [
                dustSourceUvToCanvasPoint([0.38, 0.42]),
                dustSourceUvToCanvasPoint([0.56, 0.62]),
                dustSourceUvToCanvasPoint([0.63, 0.59]),
                dustSourceUvToCanvasPoint([0.71, 0.64]),
            ],
            size: [dustOverlay.clientWidth, dustOverlay.clientHeight],
            proxy: [proxyWidth, proxyHeight],
            rings: currentDustSpots.map(spot => dustSpotRadiusCanvas(spot)),
            geom: current_geom,
            panelRect: dustPanel.getBoundingClientRect().toJSON(),
            inspectorRect: document.getElementById('develop-inspector').getBoundingClientRect().toJSON(),
            titleRect: document.getElementById('dust-panel-title').getBoundingClientRect().toJSON(),
        };
    });
    console.log('[audit:dust]', {
        active: state.active,
        panelHidden: state.panelHidden,
        count: state.count,
        overlayActive: state.overlayActive,
        size: state.size,
        proxy: state.proxy,
        panelRect: state.panelRect,
        inspectorRect: state.inspectorRect,
        titleRect: state.titleRect,
    });
    await wait(500);
    if (!state.active || state.panelHidden || state.count !== 2 || !state.overlayActive) {
        throw new Error(`Dust mode state failed: ${JSON.stringify(state)}`);
    }
}

async function setVisualize(page, enabled) {
    const state = await page.evaluate(next => {
        dustVisualizeSpots = next;
        dustVisualizeThreshold = 35;
        updateDustPanelState();
        requestRender();
        return {
            checked: document.getElementById('dust-visualize').checked,
            thresholdDisabled: document.getElementById('dust-threshold').disabled,
        };
    }, enabled);
    await wait(500);
    if (state.checked !== enabled || state.thresholdDisabled === enabled) {
        throw new Error(`Visualize Spots state failed: ${JSON.stringify(state)}`);
    }
}

async function auditTheme(browser, url, theme) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
    page.on('pageerror', error => console.error(`[audit:${theme}] pageerror`, error.message));
    page.on('console', message => {
        if (message.type() === 'error' && !message.text().includes('404')) {
            console.error(`[audit:${theme}] console`, message.text());
        }
    });
    await openDevelop(page, url, theme);
    await setDustDemoState(page);
    await captureElement(
        page,
        '#view-develop > div:first-child > div:first-child',
        `dust-toolbar-${theme}`
    );
    await captureElement(page, '#dust-panel', `dust-panel-${theme}`);
    await captureElement(page, '#preview-viewport', `dust-canvas-annotations-${theme}`);

    await setVisualize(page, true);
    await captureElement(page, '#preview-viewport', `dust-visualize-on-${theme}`);
    await captureElement(page, '#dust-panel', `dust-visualize-panel-on-${theme}`);

    await setVisualize(page, false);
    await captureElement(page, '#preview-viewport', `dust-visualize-off-${theme}`);

    await page.evaluate(() => {
        activeId = null;
        btnDust.disabled = true;
        currentDustSpots = [];
        selectedDustSpotId = null;
        dustPanel.classList.remove('hidden');
        dustPanel.setAttribute('aria-hidden', 'false');
        updateDustPanelState();
    });
    await wait(250);
    await captureElement(page, '#dust-panel', `dust-disabled-${theme}`);
    await page.close();
}

(async () => {
    const { server, url } = await startServer();
    const browser = await puppeteer.launch({
        executablePath: chromePath,
        headless: 'new',
        args: ['--no-sandbox', '--disable-gpu-sandbox'],
    });
    try {
        await auditTheme(browser, url, 'light');
        await auditTheme(browser, url, 'dark');
        console.log(`[audit] Phase 4A visual audit written to ${outputRoot}`);
    } finally {
        await browser.close();
        server.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
