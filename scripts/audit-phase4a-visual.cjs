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
    await page.evaluate(value => {
        localStorage.setItem('nexfilm-theme', value);
        localStorage.setItem('nexfilm-language', 'en');
    }, theme);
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
        dustPointer = [0.47, 0.52];
        updateDustPanelState();
        drawDustOverlay();
        requestRender();
        return {
            active: isDustMode,
            panelHidden: document.getElementById('dust-panel').classList.contains('hidden'),
            count: currentDustSpots.length,
            overlayActive: document.getElementById('dust-overlay').classList.contains('is-active'),
            showPinsSwitch: Boolean(document.getElementById('dust-show-pins')),
            markerHelpers: [
                typeof drawDustSourceConnector,
                typeof drawDustHandle,
                typeof drawDustPath,
            ],
            hitHelper: typeof dustHitSpot,
            dragState: typeof dustDragging,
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
    if (!state.active
        || state.panelHidden
        || state.count !== 2
        || !state.overlayActive
        || state.showPinsSwitch
        || state.markerHelpers.some(type => type !== 'undefined')
        || state.hitHelper !== 'undefined'
        || state.dragState !== 'undefined') {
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

async function verifyDustShortcutFocus(page) {
    const state = await page.evaluate(() => {
        setDustMode(true);
        const originalSize = dustSizePx;
        const pressBracket = target => {
            target.focus();
            target.dispatchEvent(new KeyboardEvent('keydown', {
                key: ']',
                code: 'BracketRight',
                bubbles: true,
            }));
            return dustSizePx;
        };
        dustSizePx = 9;
        updateDustPanelState();
        const rangeAfter = pressBracket(document.getElementById('dust-size'));
        dustSizePx = 10;
        updateDustPanelState();
        const checkboxAfter = pressBracket(document.getElementById('dust-visualize'));
        dustSizePx = 20;
        updateDustPanelState();
        const textInput = document.createElement('input');
        textInput.type = 'text';
        dustPanel.appendChild(textInput);
        const textAfter = pressBracket(textInput);
        textInput.remove();
        dustSizePx = originalSize;
        updateDustPanelState();
        return { rangeAfter, checkboxAfter, textAfter };
    });
    console.log('[audit:shortcut-focus]', state);
    if (state.rangeAfter !== 10 || state.checkboxAfter !== 12 || state.textAfter !== 20) {
        throw new Error(`Dust shortcut focus handling failed: ${JSON.stringify(state)}`);
    }
}

async function captureZoomedStroke(page, theme) {
    await page.evaluate(() => {
        zoomLevel = 1;
        panX = 0;
        panY = 0;
        updateCanvasTransform(proxyWidth, proxyHeight);
    });
    const routing = await page.evaluate(() => {
        const viewport = document.getElementById('preview-viewport').getBoundingClientRect();
        const wrapper = document.getElementById('canvas-wrapper').getBoundingClientRect();
        const overlay = document.getElementById('dust-overlay').getBoundingClientRect();
        return {
            viewport: viewport.toJSON(),
            wrapper: wrapper.toJSON(),
            overlay: overlay.toJSON(),
            count: currentDustSpots.length,
        };
    });
    await page.mouse.click(
        routing.viewport.x + 4,
        routing.viewport.y + 4
    );
    await wait(120);
    const afterPaddingClick = await page.evaluate(() => ({
        count: currentDustSpots.length,
        painting: Boolean(dustPainting),
    }));
    if (afterPaddingClick.count !== routing.count || afterPaddingClick.painting) {
        throw new Error(
            `Clicking the black viewport padding created a dust spot: ${JSON.stringify(afterPaddingClick)}`
        );
    }
    await page.mouse.move(
        routing.overlay.x + routing.overlay.width / 2,
        routing.overlay.y + routing.overlay.height / 2
    );
    await page.mouse.wheel({ deltaY: -240 });
    await wait(160);
    const wheelZoom = await page.evaluate(() => zoomLevel);
    if (!(wheelZoom > 1.0001)) {
        throw new Error(`Wheel zoom did not bubble through #dust-overlay: ${wheelZoom}`);
    }
    const state = await page.evaluate(() => {
        setDustMode(true);
        zoomLevel = 10;
        panX = 0;
        panY = 0;
        currentDustSpots = [
            {
                id: 'audit-zoomed-stroke',
                kind: 'stroke',
                mode: 'heal',
                source: 'manual',
                points: [
                    [0.468, 0.500],
                    [0.486, 0.496],
                    [0.505, 0.501],
                    [0.524, 0.496],
                    [0.542, 0.502],
                ],
                radius: 0.0026,
                feather: 0.55,
                opacity: 1,
                source_offset: [0.016, 0.014],
                enabled: true,
            },
        ];
        dustPointer = null;
        updateCanvasTransform(proxyWidth, proxyHeight);
        updateDustPanelState();
        drawDustOverlay();
        renderWebGL();
        const overlay = document.getElementById('dust-overlay');
        return {
            zoom: zoomLevel,
            overlayParent: overlay.parentElement?.id || '',
            overlaySize: [overlay.clientWidth, overlay.clientHeight],
            overlayPixels: [overlay.width, overlay.height],
            overlayZIndex: getComputedStyle(overlay).zIndex,
            proxy: [proxyWidth, proxyHeight],
            mapping: dustSourceUvToCanvasPoint([0.505, 0.501]),
            spotCount: currentDustSpots.length,
        };
    });
    console.log(`[audit:${theme}:zoom]`, state);
    await wait(500);
    if (state.zoom !== 10
        || state.overlayParent !== 'preview-viewport'
        || state.overlayZIndex !== '25') {
        throw new Error(`Zoomed dust overlay failed: ${JSON.stringify(state)}`);
    }
    await captureElement(
        page,
        '#preview-viewport',
        `dust-zoomed-stroke-${theme}`
    );
    await page.evaluate(() => {
        zoomLevel = 1;
        panX = 0;
        panY = 0;
        updateCanvasTransform(proxyWidth, proxyHeight);
        drawDustOverlay();
        renderWebGL();
    });
    await wait(200);
}

async function capturePaintingBrush(page, theme) {
    const state = await page.evaluate(() => {
        setDustMode(true);
        zoomLevel = 10;
        panX = 0;
        panY = 0;
        dustSizePx = 28;
        dustFeatherPercent = 45;
        dustPainting = {
            id: 'audit-painting-brush',
            startSourceUv: [0.485, 0.500],
            points: [
                [0.485, 0.500],
                [0.500, 0.495],
                [0.515, 0.502],
                [0.530, 0.496],
                [0.545, 0.503],
            ],
        };
        dustPointer = dustPainting.points[dustPainting.points.length - 1];
        updateCanvasTransform(proxyWidth, proxyHeight);
        updateDustPanelState();
        drawDustOverlay();
        renderWebGL();
        const radius = dustSpotCanvasRadius({
            points: [dustPainting.points[dustPainting.points.length - 1]],
            radius: dustRadiusNormalized(),
            feather: 0,
        });
        return {
            zoom: zoomLevel,
            painting: Boolean(dustPainting),
            points: dustPainting.points.length,
            diameter: radius * 2,
            sliderSize: Number(document.getElementById('dust-size').value),
        };
    });
    console.log(`[audit:${theme}:painting]`, state);
    await wait(500);
    if (!state.painting
        || state.zoom !== 10
        || state.points < 2
        || !(state.diameter > 2)
        || state.sliderSize !== 28) {
        throw new Error(`Painting brush state failed: ${JSON.stringify(state)}`);
    }
    await captureElement(
        page,
        '#preview-viewport',
        `dust-painting-ps-brush-${theme}`
    );
    await page.evaluate(() => {
        dustPainting = null;
        dustPointer = null;
        zoomLevel = 1;
        panX = 0;
        panY = 0;
        updateCanvasTransform(proxyWidth, proxyHeight);
        updateDustPanelState();
        drawDustOverlay();
        renderWebGL();
    });
    await wait(200);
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
    await verifyDustShortcutFocus(page);
    await captureElement(
        page,
        '#view-develop > div:first-child > div:first-child',
        `dust-toolbar-${theme}`
    );
    await captureElement(page, '#dust-panel', `dust-panel-${theme}`);
    await captureElement(page, '#preview-viewport', `dust-canvas-annotations-${theme}`);
    await captureElement(page, '#preview-viewport', `dust-clean-after-strokes-${theme}`);

    await setVisualize(page, true);
    await captureElement(page, '#preview-viewport', `dust-visualize-on-${theme}`);
    await captureElement(page, '#dust-panel', `dust-visualize-panel-on-${theme}`);

    await setVisualize(page, false);
    await captureElement(page, '#preview-viewport', `dust-visualize-off-${theme}`);

    await captureZoomedStroke(page, theme);
    await capturePaintingBrush(page, theme);

    await page.evaluate(() => {
        activeId = null;
        btnDust.disabled = true;
        currentDustSpots = [];
        dustPanel.classList.remove('hidden');
        dustPanel.setAttribute('aria-hidden', 'false');
        updateDustPanelState();
    });
    await wait(250);
    await captureElement(page, '#dust-panel', `dust-disabled-${theme}`);
    await page.close();
}

async function verifyDefaultWindowToolbar(browser, url) {
    const page = await browser.newPage();
    page.on('pageerror', error => console.error('[audit:toolbar-fit] pageerror', error.message));
    try {
        await page.setViewport({ width: 1400, height: 900, deviceScaleFactor: 1 });
        await openDevelop(page, url, 'light');
        for (const viewport of [
            { width: 1400, height: 900, label: '1400x900' },
            { width: 1280, height: 800, label: '1280x800' },
        ]) {
            await page.setViewport({
                width: viewport.width,
                height: viewport.height,
                deviceScaleFactor: 1,
            });
            await wait(250);
            const state = await page.evaluate(() => {
                const toolbar = document.querySelector('#view-develop > div:first-child > div:first-child');
                const btnDust = document.getElementById('btn-dust');
                const labels = Array.from(toolbar.querySelectorAll('.toolbar-btn > span'))
                    .map(element => element.textContent.trim());
                return {
                    locale: document.body.dataset.locale,
                    inner: [window.innerWidth, window.innerHeight],
                    labels,
                    toolbarScrollWidth: toolbar.scrollWidth,
                    toolbarClientWidth: toolbar.clientWidth,
                    btnDustRight: btnDust.getBoundingClientRect().right,
                    toolbarRight: toolbar.getBoundingClientRect().right,
                };
            });
            console.log(`[audit:toolbar-fit:${viewport.label}]`, state);
            if (state.locale !== 'en'
                || state.inner[0] !== viewport.width
                || state.inner[1] !== viewport.height
                || state.toolbarScrollWidth > state.toolbarClientWidth + 1
                || state.btnDustRight > state.toolbarRight + 1) {
                throw new Error(
                    `Toolbar overflow at ${viewport.label}: ${JSON.stringify(state)}`
                );
            }
            if (viewport.width === 1400 && viewport.height === 900) {
                await captureElement(
                    page,
                    '#view-develop > div:first-child > div:first-child',
                    'dust-toolbar-default-1400x900-en'
                );
            }
        }
    } finally {
        await page.close();
    }
}

(async () => {
    const { server, url } = await startServer();
    const browser = await puppeteer.launch({
        executablePath: chromePath,
        headless: 'new',
        args: ['--no-sandbox', '--disable-gpu-sandbox'],
    });
    try {
        await verifyDefaultWindowToolbar(browser, url);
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
