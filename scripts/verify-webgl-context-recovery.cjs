const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const uiRoot = path.join(root, 'ui');
const targetRoot = path.join(root, 'target');
const browserCandidates = [
    process.env.EDGE_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];
const browser = browserCandidates.find(candidate => candidate && fs.existsSync(candidate));
if (!browser) throw new Error('Microsoft Edge was not found for the WebGL recovery test.');

const mainSource = fs.readFileSync(path.join(uiRoot, 'main.js'), 'utf8');
assert.match(
    mainSource,
    /previewCanvas\.addEventListener\('webglcontextlost', onWebGLContextLost, false\)/,
    'the preview canvas must register a webglcontextlost handler'
);
assert.match(
    mainSource,
    /previewCanvas\.addEventListener\('webglcontextrestored', onWebGLContextRestored, false\)/,
    'the preview canvas must register a webglcontextrestored handler'
);
assert.match(mainSource, /event\.preventDefault\(\)/, 'context loss must be made recoverable');
assert.match(
    mainSource,
    /isResolutionUpgrade:\s*true/,
    'active preview resolution upgrades must request the guarded load path'
);
assert.match(
    mainSource,
    /preview_resolution_upgrade_rejected/,
    'a downgraded resolution upgrade must emit a structured diagnostic'
);
assert.match(
    mainSource,
    /function revealPreviewCanvasIfReady\(/,
    'canvas reveal must go through the context and placeholder guard'
);
assert.match(
    mainSource,
    /activeFrameKeepsRollAnchorNegative/,
    'WebGL recovery must preserve the complete-Roll negative placeholder'
);
assert.match(
    mainSource,
    /if \(tex\) \{\s*gl\.deleteTexture\(tex\);/,
    'context restoration must release the placeholder texture before re-uploading'
);
assert.match(
    mainSource,
    /updateCanvasTransform\(proxyWidth, proxyHeight\)/,
    'context restoration must restore the canvas transform before revealing it'
);
assert.match(
    mainSource,
    /webGLRestoreAttempts/,
    'proxy restoration retries must be bounded separately from canvas rebuilds'
);

fs.mkdirSync(targetRoot, { recursive: true });

function createTestPage() {
    const source = fs.readFileSync(path.join(uiRoot, 'index.html'), 'utf8');
    const stub = `<script>
window.__TAURI__ = {
    core: {
        invoke: async (command) => {
            const values = {
                get_filmstrip: [],
                get_rolls: [],
                list_calibration_profiles: [],
                list_scanner_profiles: [],
                load_builtin_luts: [],
                get_source_orientation: 1
            };
            return Object.prototype.hasOwnProperty.call(values, command) ? values[command] : null;
        },
        convertFileSrc: (filePath, protocol) => protocol + '://localhost/' + encodeURIComponent(filePath)
    },
    event: { listen: async () => () => {} },
    app: { getVersion: async () => '1.2.2' }
};
</script>`;
    return source.replace('<head>', `<head>\n<base href="/ui/">\n${stub}`);
}

const testPage = createTestPage();
const server = http.createServer((request, response) => {
    const requestedPath = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (requestedPath === '/__webgl_context_test.html') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(testPage);
        return;
    }
    if (!requestedPath.startsWith('/ui/')) {
        response.writeHead(404);
        response.end('not found');
        return;
    }
    const filePath = path.resolve(uiRoot, requestedPath.slice('/ui/'.length));
    if (!filePath.startsWith(`${uiRoot}${path.sep}`) || !fs.existsSync(filePath)) {
        response.writeHead(404);
        response.end('not found');
        return;
    }
    const extension = path.extname(filePath).toLowerCase();
    const contentTypes = {
        '.js': 'text/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.html': 'text/html; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
    };
    response.writeHead(200, { 'Content-Type': contentTypes[extension] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(response);
});

function listen(server) {
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    });
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function waitForProcessExit(child, timeoutMs = 5000) {
    if (child.exitCode !== null) return Promise.resolve();
    return new Promise(resolve => {
        const timer = setTimeout(resolve, timeoutMs);
        child.once('exit', () => {
            clearTimeout(timer);
            resolve();
        });
    });
}

function waitForDevToolsUrl(child, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
        let stderr = '';
        const timer = setTimeout(() => {
            reject(new Error(`Edge did not expose DevTools within ${timeoutMs}ms: ${stderr}`));
        }, timeoutMs);
        child.stderr.on('data', chunk => {
            stderr += chunk.toString();
            const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
            if (!match) return;
            clearTimeout(timer);
            resolve({ webSocketUrl: match[1], stderr: () => stderr });
        });
        child.once('exit', code => {
            clearTimeout(timer);
            reject(new Error(`Edge exited before DevTools was ready (${code}): ${stderr}`));
        });
    });
}

function connectCdp(webSocketUrl) {
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(webSocketUrl);
        const pending = new Map();
        let nextId = 0;
        socket.addEventListener('open', () => {
            resolve({
                send(method, params = {}) {
                    return new Promise((commandResolve, commandReject) => {
                        const id = ++nextId;
                        pending.set(id, { resolve: commandResolve, reject: commandReject });
                        socket.send(JSON.stringify({ id, method, params }));
                    });
                },
                close() {
                    socket.close();
                },
            });
        });
        socket.addEventListener('message', event => {
            const message = JSON.parse(event.data);
            if (!message.id) return;
            const request = pending.get(message.id);
            if (!request) return;
            pending.delete(message.id);
            if (message.error) request.reject(new Error(message.error.message));
            else request.resolve(message.result);
        });
        socket.addEventListener('error', reject);
        socket.addEventListener('close', () => {
            for (const request of pending.values()) {
                request.reject(new Error('DevTools connection closed'));
            }
            pending.clear();
        });
    });
}

async function main() {
    const port = await listen(server);
    const profileDir = path.join(targetRoot, `webgl-context-profile-${process.pid}`);
    const browserArgs = [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu-sandbox',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--use-angle=swiftshader',
        '--disable-background-networking',
        '--disable-default-apps',
        '--no-first-run',
        '--remote-debugging-port=0',
        `--user-data-dir=${profileDir}`,
        `http://127.0.0.1:${port}/__webgl_context_test.html`,
    ];
    const child = childProcess.spawn(browser, browserArgs, {
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
    });
    let cdp = null;
    try {
        const devTools = await waitForDevToolsUrl(child);
        let targets = [];
        for (let attempt = 0; attempt < 40; attempt += 1) {
            const response = await fetch(
                new URL('/json/list', devTools.webSocketUrl.replace(/^ws:/, 'http:')
                    .replace(/\/devtools\/browser\/.*$/, ''))
            );
            targets = await response.json();
            if (targets.some(target => target.type === 'page')) break;
            await sleep(100);
        }
        const page = targets.find(target => target.type === 'page');
        if (!page) throw new Error('Edge did not expose a page target.');
        cdp = await connectCdp(page.webSocketDebuggerUrl);
        await cdp.send('Page.enable');
        await cdp.send('Runtime.enable');

        const evaluate = async expression => {
            const result = await cdp.send('Runtime.evaluate', {
                expression,
                awaitPromise: true,
                returnByValue: true,
            });
            if (result.exceptionDetails) {
                throw new Error(result.exceptionDetails.text || 'Runtime evaluation failed');
            }
            return result.result.value;
        };
        const waitFor = async (expression, timeoutMs = 10000) => {
            const started = Date.now();
            while (Date.now() - started < timeoutMs) {
                try {
                    if (await evaluate(expression)) return;
                } catch (error) {
                    if (Date.now() - started >= timeoutMs) throw error;
                }
                await sleep(100);
            }
            throw new Error(`Timed out waiting for: ${expression}`);
        };
        const waitForReady = (timeoutMs = 15000) => waitFor(
            "document.getElementById('preview-canvas')?.dataset.webglState === 'ready'",
            timeoutMs
        );
        const reloadPage = async () => {
            await cdp.send('Page.reload', { ignoreCache: true });
            await sleep(350);
            await waitForReady();
        };
        const installSyntheticFrame = async () => {
            await evaluate(`(() => {
                switchView('develop');
                const canvas = document.getElementById('preview-canvas');
                const wrapper = document.getElementById('canvas-wrapper');
                activeId = 'webgl-context-test';
                proxyPixels = new Uint16Array(4 * 4 * 4).fill(32768);
                proxyWidth = 4;
                proxyHeight = 4;
                activeProxyIsFull = true;
                currentProxyDomain = 'prophoto_estimate';
                currentBaseDensity = [0, 0, 0];
                proxyHasAnalyzedBase = false;
                autoInvertAppliedActiveImage = false;
                activeFrameKeepsRollAnchorNegative = false;
                missingFileId = null;
                wrapper.style.display = 'block';
                wrapper.style.width = '640px';
                wrapper.style.height = '360px';
                canvas.style.display = 'block';
                requestRender();
                return true;
            })()`);
            await sleep(200);
        };
        const armLossContext = async () => {
            const ready = await evaluate(`(() => {
                const canvas = document.getElementById('preview-canvas');
                const context = canvas.getContext('webgl2');
                window.__lossContext = context?.getExtension('WEBGL_lose_context') || null;
                return Boolean(window.__lossContext) && !context.isContextLost();
            })()`);
            assert.equal(ready, true, 'WEBGL_lose_context is unavailable');
        };
        const loseContext = async () => {
            await armLossContext();
            await evaluate('window.__lossContext.loseContext(); true');
            await waitFor(
                "document.getElementById('preview-canvas')?.dataset.webglState === 'lost'",
                5000
            );
        };
        const restoreContext = async () => {
            await evaluate('window.__lossContext.restoreContext(); true');
            await waitForReady(10000);
        };
        const canvasState = () => evaluate(`(() => {
            const canvas = document.getElementById('preview-canvas');
            const notice = document.getElementById('webgl-recovery-ui');
            const context = canvas.getContext('webgl2');
            return {
                state: canvas.dataset.webglState,
                display: getComputedStyle(canvas).display,
                noticeHidden: getComputedStyle(notice).display === 'none',
                noticeDisplay: getComputedStyle(notice).display,
                noticeBackground: getComputedStyle(notice).backgroundColor,
                noticeState: notice.dataset.state,
                noticeParent: notice.parentElement?.id || '',
                webglUnsupportedToasts: Array.from(
                    document.querySelectorAll('#toast-container .diagnostic-toast-message')
                ).filter(element => element.textContent.includes('WebGL2 is not supported')).length,
                contextLost: context?.isContextLost?.() ?? true,
                attempt: Number(canvas.dataset.webglRebuildAttempt || 0),
                eventsBound: canvas.dataset.webglEventsBound === 'true'
            };
        })()`);
        const captureScreenshot = async name => {
            const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png' });
            fs.writeFileSync(
                path.join(targetRoot, name),
                Buffer.from(screenshot.data, 'base64')
            );
        };

        // 1. Normal in-place context restoration must repaint and reveal.
        await reloadPage();
        await installSyntheticFrame();
        await loseContext();
        const lostState = await canvasState();
        assert.equal(lostState.state, 'lost');
        assert.equal(lostState.display, 'none', 'the lost canvas must be hidden to avoid Sad Canvas');
        assert.equal(lostState.noticeHidden, false, 'the recovery notice must be visible');
        assert.equal(lostState.noticeState, 'recovering');
        await captureScreenshot('phase1-webgl-context-lost.png');

        await restoreContext();
        const restoredState = await canvasState();
        assert.equal(restoredState.state, 'ready');
        assert.equal(restoredState.contextLost, false, 'the restored WebGL context is still lost');
        assert.equal(restoredState.display, 'block', 'the restored preview canvas was not revealed');
        assert.equal(restoredState.noticeHidden, true, 'the recovery notice was not dismissed');
        assert.equal(
            restoredState.noticeParent,
            'preview-viewport',
            'the recovery notice must stay outside the zoomed canvas wrapper'
        );
        await captureScreenshot('phase1-webgl-context-restored.png');

        // 2. No active frame must return to ready without revealing the canvas.
        await reloadPage();
        await loseContext();
        await restoreContext();
        const idleState = await canvasState();
        assert.equal(idleState.state, 'ready');
        assert.equal(idleState.display, 'none', 'an idle frame must keep the canvas hidden');
        assert.equal(idleState.noticeHidden, true);

        // 3. Missing and complete-Roll negative placeholders must stay untouched.
        await installSyntheticFrame();
        await evaluate("missingFileId = activeId; previewCanvas.style.display = 'block'; true");
        await loseContext();
        await restoreContext();
        const missingState = await canvasState();
        assert.equal(missingState.state, 'ready');
        assert.equal(missingState.display, 'none', 'a missing file must not reveal the canvas');
        assert.equal(missingState.noticeHidden, true);

        await evaluate(`(() => {
            missingFileId = null;
            activeFrameKeepsRollAnchorNegative = true;
            previewCanvas.style.display = 'block';
            return true;
        })()`);
        await loseContext();
        await restoreContext();
        const rollNegativeState = await canvasState();
        assert.equal(rollNegativeState.state, 'ready');
        assert.equal(
            rollNegativeState.display,
            'none',
            'a complete-Roll negative must keep its thumbnail placeholder'
        );
        assert.equal(rollNegativeState.noticeHidden, true);

        // 4. A lost context that is never restored must rebuild the DOM canvas.
        await reloadPage();
        await installSyntheticFrame();
        await evaluate(`(() => {
            window.__fallbackOldCanvas = document.getElementById('preview-canvas');
            return true;
        })()`);
        await loseContext();
        await waitFor(`(() => {
            const canvas = document.getElementById('preview-canvas');
            return canvas !== window.__fallbackOldCanvas
                && canvas.dataset.webglState === 'ready';
        })()`, 15000);
        const rebuiltState = await canvasState();
        assert.equal(rebuiltState.state, 'ready');
        assert.equal(rebuiltState.display, 'block');
        assert.equal(rebuiltState.noticeHidden, true);
        assert.ok(rebuiltState.attempt >= 1, 'the fallback rebuild did not report its attempt');
        assert.equal(rebuiltState.eventsBound, true, 'the replacement canvas did not bind WebGL events');

        // The replacement node must still receive context events and recover.
        await loseContext();
        await restoreContext();
        const rebuiltRecovery = await canvasState();
        assert.equal(rebuiltRecovery.state, 'ready');
        assert.equal(rebuiltRecovery.display, 'block');

        // 5. If replacement contexts cannot be created, stop after two retries.
        await reloadPage();
        await installSyntheticFrame();
        await loseContext();
        await evaluate(`(() => {
            window.__originalGetContext = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function(type, ...args) {
                if (type === 'webgl2') return null;
                return window.__originalGetContext.call(this, type, ...args);
            };
            return true;
        })()`);
        await waitFor(`(() => {
            const canvas = document.getElementById('preview-canvas');
            return canvas.dataset.webglState === 'failed'
                && canvas.dataset.webglRebuildAttempt === '3';
        })()`, 15000);
        const failedState = await canvasState();
        assert.equal(failedState.state, 'failed');
        assert.equal(failedState.display, 'none', 'the failed canvas must not expose Sad Canvas');
        assert.notEqual(failedState.noticeHidden, true, 'the failure notice must remain visible');
        assert.ok(failedState.attempt <= 3, 'canvas rebuild retries are unbounded');
        assert.equal(
            failedState.webglUnsupportedToasts,
            0,
            'the fallback recovery path must not stack duplicate WebGL2 error toasts'
        );
        assert.notEqual(
            failedState.noticeBackground.replaceAll(' ', ''),
            'rgb(255,255,255)',
            'the recovery notice must never become a pure white block'
        );
        await captureScreenshot('phase1-webgl-context-failed.png');

        await evaluate('window.__failedCanvas = document.getElementById("preview-canvas"); true');
        await sleep(1400);
        const stableFailure = await evaluate(`(() => {
            const canvas = document.getElementById('preview-canvas');
            return {
                sameCanvas: canvas === window.__failedCanvas,
                state: canvas.dataset.webglState,
                attempt: Number(canvas.dataset.webglRebuildAttempt || 0)
            };
        })()`);
        assert.equal(stableFailure.sameCanvas, true, 'failed recovery kept replacing the canvas');
        assert.equal(stableFailure.state, 'failed');
        assert.ok(stableFailure.attempt <= 3);
        await evaluate('HTMLCanvasElement.prototype.getContext = window.__originalGetContext; true');

        console.log('WebGL context loss, recovery, fallback rebuild and bounded failure verified.');
    } finally {
        if (cdp) cdp.close();
        child.kill();
        await waitForProcessExit(child);
        server.closeAllConnections?.();
        await new Promise(resolve => server.close(resolve));
        const resolvedProfile = path.resolve(profileDir);
        if (!resolvedProfile.startsWith(`${targetRoot}${path.sep}`)) {
            throw new Error(`Refusing to remove a profile outside target/: ${resolvedProfile}`);
        }
        for (let attempt = 0; attempt < 10; attempt += 1) {
            try {
                fs.rmSync(resolvedProfile, { recursive: true, force: true });
                break;
            } catch (error) {
                if (attempt === 9) {
                    console.warn(`Could not remove the temporary browser profile: ${error}`);
                    break;
                }
                await sleep(200 * (attempt + 1));
            }
        }
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
