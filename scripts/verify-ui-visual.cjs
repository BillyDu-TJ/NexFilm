#!/usr/bin/env node
/**
 * Local-only headless Chrome UI visual & structural patrol.
 * Verifies INV-01 (multi-photo non-overlapping library grid) and
 * INV-05 (no toolbar overflow in default 1360x860 viewport), across light & dark themes.
 * Writes screenshots + ui-matrix.jpg strictly to target/ui-visual-regression/.
 * NEVER runs in cloud CI.
 */
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_ROOT = path.join(ROOT, 'website', 'public');
const DEMO_ROOT = path.join(PUBLIC_ROOT, 'workspace-demo');
const OUT_ROOT = path.join(ROOT, 'target', 'ui-visual-regression');
const COMPOSE_SCRIPT = path.join(ROOT, 'scripts', 'visual-regression', 'compose_matrix.py');
const PUPPETEER_PATH = path.join(ROOT, 'website', 'node_modules', 'puppeteer-core');
const CHROME_CANDIDATES = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
].filter(Boolean);

const VIEWPORT = { width: 1360, height: 860 };

const MIME_TYPES = {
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

function findChrome() {
    return CHROME_CANDIDATES.find(p => fs.existsSync(p)) || null;
}

function startServer() {
    const server = http.createServer((req, res) => {
        const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
        const resolved = path.resolve(PUBLIC_ROOT, `.${reqPath}`);
        if (!resolved.startsWith(PUBLIC_ROOT)) {
            res.writeHead(403);
            res.end('Forbidden');
            return;
        }
        let filePath = resolved;
        try {
            if (fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, 'index.html');
        } catch {
            res.writeHead(404);
            res.end('Not found');
            return;
        }
        try {
            const body = fs.readFileSync(filePath);
            res.writeHead(200, {
                'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
                'Cache-Control': 'no-store',
            });
            res.end(body);
        } catch {
            res.writeHead(404);
            res.end('Not found');
        }
    });
    return new Promise(resolve => {
        server.listen(0, '127.0.0.1', () => resolve({
            server,
            url: `http://127.0.0.1:${server.address().port}/workspace-demo/`,
        }));
    });
}

function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function main() {
    if (!fs.existsSync(path.join(DEMO_ROOT, 'index.html'))) {
        console.error('[ui-visual] Missing website/public/workspace-demo/index.html.');
        process.exit(1);
    }
    if (!fs.existsSync(PUPPETEER_PATH)) {
        console.error('[ui-visual] Missing website/node_modules/puppeteer-core.');
        process.exit(1);
    }
    const chromePath = findChrome();
    if (!chromePath) {
        console.error('[ui-visual] Chrome executable not found. Set CHROME_PATH.');
        process.exit(1);
    }

    const puppeteer = require(PUPPETEER_PATH);
    fs.mkdirSync(OUT_ROOT, { recursive: true });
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

    const checks = [];
    const screenshots = [];
    const pageErrors = [];

    try {
        for (const theme of ['dark', 'light']) {
            const page = await browser.newPage();
            await page.setViewport(VIEWPORT);
            page.on('pageerror', err => pageErrors.push(`[${theme}] ${err.message}`));

            await page.goto(url, { waitUntil: 'networkidle2' });
            await page.evaluate(value => localStorage.setItem('nexfilm-theme', value), theme);
            await page.reload({ waitUntil: 'networkidle2' });
            await page.waitForSelector('#view-library', { timeout: 15000 });
            await page.evaluate(() => {
                if (typeof switchView === 'function') switchView('library');
            });
            await page.waitForFunction(
                () => document.querySelector('#view-library')?.classList.contains('is-active'),
                { timeout: 15000 },
            );
            await page.waitForSelector('#library-grid .library-item', { timeout: 15000 });
            await wait(800);

            // INV-01: library grid renders multiple distinct, non-overlapping cards.
            const libCheck = await page.evaluate(() => {
                const cards = Array.from(document.querySelectorAll('#library-grid .library-item'))
                    .map(el => {
                        const r = el.getBoundingClientRect();
                        return { x: r.left, y: r.top, w: r.width, h: r.height };
                    })
                    .filter(r => r.w > 40 && r.h > 40);
                let maxDist = 0;
                for (let i = 0; i < cards.length; i += 1) {
                    for (let j = i + 1; j < cards.length; j += 1) {
                        const d = Math.hypot(cards[i].x - cards[j].x, cards[i].y - cards[j].y);
                        if (d > maxDist) maxDist = d;
                    }
                }
                return { visibleCards: cards.length, maxDist: Math.round(maxDist) };
            });
            const libOk = libCheck.visibleCards >= 2 && libCheck.maxDist > 20;
            checks.push({ id: `library_${theme}`, ok: libOk, detail: libCheck });
            const libFile = `library-${theme}.png`;
            await page.screenshot({ path: path.join(OUT_ROOT, libFile), fullPage: false });
            screenshots.push({ file: libFile, label: `Library (${theme}) · ${libCheck.visibleCards} cards`, ok: libOk });

            // Develop view + INV-05 toolbar overflow check.
            await page.click('#nav-develop');
            await page.waitForFunction(
                () => document.querySelector('#view-develop')?.classList.contains('is-active'),
                { timeout: 10000 },
            );
            await wait(1200);
            const devCheck = await page.evaluate(() => {
                const vw = window.innerWidth;
                const canvas = document.querySelector('#preview-canvas');
                const cr = canvas ? canvas.getBoundingClientRect() : null;
                const toolbar = document.querySelector('#view-develop > div:first-child');
                const overflowing = [];
                if (toolbar) {
                    for (const btn of toolbar.querySelectorAll('button')) {
                        const r = btn.getBoundingClientRect();
                        if (r.width === 0 || r.height === 0) continue;
                        if (r.right > vw + 2) {
                            overflowing.push({ id: btn.id || btn.textContent.trim(), right: Math.round(r.right), vw });
                        }
                    }
                }
                return {
                    canvasW: cr ? Math.round(cr.width) : 0,
                    canvasH: cr ? Math.round(cr.height) : 0,
                    overflowing,
                };
            });
            const devOk = devCheck.canvasW > 100 && devCheck.canvasH > 100 && devCheck.overflowing.length === 0;
            checks.push({ id: `develop_${theme}`, ok: devOk, detail: devCheck });
            const devFile = `develop-${theme}.png`;
            await page.screenshot({ path: path.join(OUT_ROOT, devFile), fullPage: false });
            screenshots.push({ file: devFile, label: `Develop (${theme}) · overflow=${devCheck.overflowing.length}`, ok: devOk });

            await page.close();
        }
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }

    const ok = checks.every(c => c.ok) && pageErrors.length === 0;
    const report = {
        ok,
        viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
        timestamp: new Date().toISOString(),
        checks,
        pageErrors,
        screenshots,
    };
    const reportPath = path.join(OUT_ROOT, 'report.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');

    const pyCmd = process.platform === 'win32' ? 'python' : 'python3';
    spawnSync(pyCmd, [COMPOSE_SCRIPT, '--run-dir', OUT_ROOT, '--ui-mode'], { cwd: ROOT, stdio: 'inherit' });

    console.log(`[ui-visual] Checks: ${checks.filter(c => c.ok).length}/${checks.length} passed, pageErrors=${pageErrors.length}`);
    for (const c of checks) {
        console.log(`  - ${c.id}: ${c.ok ? 'PASS' : 'FAIL'} ${JSON.stringify(c.detail)}`);
    }
    if (pageErrors.length > 0) {
        console.error('Page errors:', pageErrors);
    }
    console.log(`[ui-visual] Matrix: ${path.join(OUT_ROOT, 'ui-matrix.jpg')}`);
    if (!ok) process.exit(1);
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
