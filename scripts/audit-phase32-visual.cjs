// Phase 3.2 visual audit: captures the Develop LUT panel in both themes and
// pins the single-slot routing states (built-in print hidden domain, external
// custom visible domain, stylized look with disabled paper controls).
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const puppeteer = require(path.join(__dirname, '..', 'website', 'node_modules', 'puppeteer-core'));
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const publicRoot = path.join(root, 'website', 'public');
const demoRoot = path.join(publicRoot, 'workspace-demo');
const outputRoot = path.join(root, 'target', 'phase32-visual-audit');
const chromePath = process.env.CHROME_PATH
    || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

// Always re-sync: the demo is a build artifact and must reflect the current
// ui/ sources and the rebuilt LUT bundle.
execFileSync(process.execPath, [path.join(root, 'website', 'scripts', 'sync-workspace-demo.mjs')], {
    stdio: 'inherit',
});
fs.mkdirSync(outputRoot, { recursive: true });

const mimeTypes = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
};

function startServer() {
    const server = http.createServer((request, response) => {
        const requestPath = decodeURIComponent((request.url || '').split('?')[0]);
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

async function capturePanel(page, name) {
    await page.$eval('#inspector-print', element => element.scrollIntoView({ block: 'center' }));
    await wait(350);
    const clip = await page.evaluate(() => {
        const panel = document.getElementById('inspector-print');
        const rect = panel.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
    await page.screenshot({
        path: path.join(outputRoot, `${name}.png`),
        clip: {
            x: Math.max(0, clip.x),
            y: Math.max(0, clip.y),
            width: Math.min(clip.width, 430),
            height: Math.max(0, clip.height),
        },
    });
    console.log(`[audit] wrote ${name}.png`);
}

async function setTheme(page, theme) {
    await page.evaluate(value => localStorage.setItem('nexfilm-theme', value), theme);
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForSelector('#view-library');
    await page.evaluate(() => {
        if (typeof switchView === 'function') switchView('library');
    });
    await page.waitForFunction(
        () => document.querySelector('#view-library')?.classList.contains('is-active'),
        { timeout: 15000 },
    );
    await wait(800);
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
    await page.click('#nav-develop');
    await page.waitForFunction(
        () => document.querySelector('#view-develop')?.classList.contains('is-active'),
        { timeout: 15000 },
    );
    await wait(1500);

    const builtinPrint = await page.evaluate(async () => {
        const lutData = await window.__TAURI__.core.invoke('load_3d_lut', {
            path: 'builtin:cinema-print/kodak-2383-d60',
        });
        await applyLUT(lutData, 'builtin:cinema-print/kodak-2383-d60', true, {
            lutDomain: 'cineon_log',
            lutStage: 'print',
        });
        return {
            domainHidden: document.getElementById('lut-domain-field')?.hidden,
            opacityDisabled: document.getElementById('lut-opacity')?.disabled,
            tintDisabled: document.getElementById('paper-base-tint')?.disabled,
            contrastDisabled: document.getElementById('print-contrast')?.disabled,
            tintHidden: document.getElementById('paper-tint-field')?.hidden,
            contrastHidden: document.getElementById('print-contrast-field')?.hidden,
            selected: document.getElementById('select-builtin-lut')?.selectedOptions?.[0]?.textContent,
        };
    });
    if (builtinPrint.domainHidden !== true
        || builtinPrint.opacityDisabled !== false
        || builtinPrint.tintDisabled !== false
        || builtinPrint.contrastDisabled !== false
        || builtinPrint.tintHidden !== false
        || builtinPrint.contrastHidden !== false) {
        throw new Error(`built-in print routing probe failed: ${JSON.stringify(builtinPrint)}`);
    }
    await capturePanel(page, `ui-print-builtin-2383-${theme}`);

    const externalCustom = await page.evaluate(async () => {
        const lutData = await window.__TAURI__.core.invoke('load_3d_lut', {
            path: 'assets/luts/Kodak 2383.cube.gz',
        });
        await applyLUT(lutData, 'assets/luts/Kodak 2383.cube.gz', true, {
            lutDomain: 'display_srgb',
            lutStage: 'look',
        });
        return {
            domainHidden: document.getElementById('lut-domain-field')?.hidden,
            domainDisabled: document.getElementById('select-lut-domain')?.disabled,
            tintDisabled: document.getElementById('paper-base-tint')?.disabled,
            tintHidden: document.getElementById('paper-tint-field')?.hidden,
            contrastHidden: document.getElementById('print-contrast-field')?.hidden,
        };
    });
    if (externalCustom.domainHidden !== false
        || externalCustom.domainDisabled !== false
        || externalCustom.tintDisabled !== true
        || externalCustom.tintHidden !== true
        || externalCustom.contrastHidden !== true) {
        throw new Error(`external custom routing probe failed: ${JSON.stringify(externalCustom)}`);
    }
    await capturePanel(page, `ui-custom-lut-domain-${theme}`);

    const externalCineon = await page.evaluate(async () => {
        const select = document.getElementById('select-lut-domain');
        select.value = 'cineon_log';
        select.dispatchEvent(new Event('change'));
        await new Promise(resolve => setTimeout(resolve, 200));
        return {
            domainHidden: document.getElementById('lut-domain-field')?.hidden,
            tintDisabled: document.getElementById('paper-base-tint')?.disabled,
            contrastDisabled: document.getElementById('print-contrast')?.disabled,
            tintHidden: document.getElementById('paper-tint-field')?.hidden,
            contrastHidden: document.getElementById('print-contrast-field')?.hidden,
            domainValue: document.getElementById('select-lut-domain')?.value,
        };
    });
    if (externalCineon.domainHidden !== false
        || externalCineon.tintDisabled !== false
        || externalCineon.contrastDisabled !== false
        || externalCineon.tintHidden !== false
        || externalCineon.contrastHidden !== false
        || externalCineon.domainValue !== 'cineon_log') {
        throw new Error(`external Cineon routing probe failed: ${JSON.stringify(externalCineon)}`);
    }
    await capturePanel(page, `ui-custom-lut-cineon-${theme}`);

    const stylized = await page.evaluate(async () => {
        const lutData = await window.__TAURI__.core.invoke('load_3d_lut', {
            path: 'builtin:stylized/kodak-portra-400',
        });
        await applyLUT(lutData, 'builtin:stylized/kodak-portra-400', true, {
            lutDomain: 'display_srgb',
            lutStage: 'look',
        });
        return {
            domainHidden: document.getElementById('lut-domain-field')?.hidden,
            tintDisabled: document.getElementById('paper-base-tint')?.disabled,
            contrastDisabled: document.getElementById('print-contrast')?.disabled,
            tintHidden: document.getElementById('paper-tint-field')?.hidden,
            contrastHidden: document.getElementById('print-contrast-field')?.hidden,
            opacityDisabled: document.getElementById('lut-opacity')?.disabled,
            selected: document.getElementById('select-builtin-lut')?.selectedOptions?.[0]?.textContent,
        };
    });
    if (stylized.domainHidden !== true
        || stylized.tintDisabled !== true
        || stylized.contrastDisabled !== true
        || stylized.tintHidden !== true
        || stylized.contrastHidden !== true
        || stylized.opacityDisabled !== false) {
        throw new Error(`stylized look routing probe failed: ${JSON.stringify(stylized)}`);
    }
    await capturePanel(page, `ui-stylized-look-${theme}`);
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
        console.log(`[audit] Phase 3.2 UI routing audit written to ${outputRoot}`);
    } finally {
        await browser.close();
        server.close();
    }
})().catch(error => {
    console.error(error);
    process.exit(1);
});
