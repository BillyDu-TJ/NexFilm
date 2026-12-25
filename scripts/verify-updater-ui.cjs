const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const uiRoot = path.join(root, 'ui');
const targetRoot = path.join(root, 'target');
const appVersion = JSON.parse(
    fs.readFileSync(path.join(root, 'tauri.conf.json'), 'utf8')
).version;
if (typeof appVersion !== 'string' || !appVersion.trim()) {
    throw new Error('tauri.conf.json must declare a non-empty application version.');
}
const displayedAppVersion = `v${appVersion.replace(/^v/, '')}`;
const browserCandidates = [
    process.env.CHROME_PATH,
    process.env.EDGE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];
const browser = browserCandidates.find(candidate => candidate && fs.existsSync(candidate));
if (!browser) throw new Error('Chrome or Edge was not found for the updater UI test.');

function createTestPage() {
    const source = fs.readFileSync(path.join(uiRoot, 'index.html'), 'utf8');
    const stub = `<script>
window.__uiErrors = [];
window.__eventHandlers = new Map();
window.__mockState = {
    busy: false,
    installCalls: 0,
    installMode: 'reject',
    checkDelay: 0,
    checkResult: {
        status: 'up_to_date',
        available: false,
        currentVersion: ${JSON.stringify(appVersion)}
    }
};
window.addEventListener('error', event => window.__uiErrors.push(
    String(event.message || event.error) + '@' + (event.filename || '') + ':' + event.lineno
));
window.addEventListener('unhandledrejection', event => window.__uiErrors.push(
    'rejection: ' + String(event.reason)
));
const nativeConsoleError = console.error.bind(console);
console.error = (...args) => {
    window.__uiErrors.push('console: ' + args.map(String).join(' '));
    nativeConsoleError(...args);
};
window.__emit = (name, payload) => {
    for (const handler of window.__eventHandlers.get(name) || []) {
        handler({ event: name, payload });
    }
};
window.__TAURI__ = {
    core: {
        invoke: async (command, args) => {
            if (command === 'get_rolls' || command === 'get_filmstrip'
                || command === 'get_calibration_profiles' || command === 'get_scanner_profiles'
                || command === 'get_builtin_luts' || command === 'get_user_cameras'
                || command === 'get_user_films') {
                return [];
            }
            if (command === 'check_for_update') {
                if (window.__mockState.checkDelay) {
                    await new Promise(resolve => setTimeout(resolve, window.__mockState.checkDelay));
                }
                if (window.__mockState.checkError) throw new Error('mock check timeout');
                return window.__mockState.checkResult;
            }
            if (command === 'get_updater_busy_state') {
                return {
                    busy: window.__mockState.busy,
                    installing: false,
                    importActive: false,
                    exportActive: false,
                    autoInvertActive: false,
                    messageCode: window.__mockState.busy ? 'APP_BUSY_EXPORT_OR_IMPORT' : null
                };
            }
            if (command === 'install_and_relaunch_update') {
                window.__mockState.installCalls += 1;
                if (window.__mockState.installMode === 'reject') {
                    throw new Error('mock install or backup failure');
                }
                return new Promise(() => {});
            }
            if (command === 'download_update') return null;
            return null;
        },
        convertFileSrc: (filePath, protocol) => protocol + '://localhost/' + encodeURIComponent(filePath)
    },
    event: {
        listen: async (name, handler) => {
            const handlers = window.__eventHandlers.get(name) || [];
            handlers.push(handler);
            window.__eventHandlers.set(name, handlers);
            return () => {
                const current = window.__eventHandlers.get(name) || [];
                window.__eventHandlers.set(name, current.filter(entry => entry !== handler));
            };
        }
    },
    app: { getVersion: async () => ${JSON.stringify(appVersion)} }
};
</script>`;
    return source.replace('<head>', `<head>\n<base href="/ui/">\n${stub}`);
}

const testPage = createTestPage();
const server = http.createServer((request, response) => {
    const requestedPath = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (requestedPath === '/__updater_ui_test.html') {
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

function waitForDevToolsUrl(child, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
        let stderr = '';
        const timer = setTimeout(() => {
            reject(new Error(`Chrome/Edge did not expose DevTools within ${timeoutMs}ms: ${stderr}`));
        }, timeoutMs);
        child.stderr.on('data', chunk => {
            stderr += chunk.toString();
            const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
            if (!match) return;
            clearTimeout(timer);
            resolve(match[1]);
        });
        child.once('exit', code => {
            clearTimeout(timer);
            reject(new Error(`Browser exited before DevTools was ready (${code}): ${stderr}`));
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
    const profileDir = path.join(targetRoot, `updater-ui-profile-${process.pid}`);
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
        `http://127.0.0.1:${port}/__updater_ui_test.html`,
    ];
    const child = childProcess.spawn(browser, browserArgs, {
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
    });
    let cdp = null;
    try {
        const webSocketUrl = await waitForDevToolsUrl(child);
        let targets = [];
        for (let attempt = 0; attempt < 40; attempt += 1) {
            const response = await fetch(
                new URL('/json/list', webSocketUrl.replace(/^ws:/, 'http:')
                    .replace(/\/devtools\/browser\/.*$/, ''))
            );
            targets = await response.json();
            if (targets.some(target => target.type === 'page')) break;
            await sleep(100);
        }
        const page = targets.find(target => target.type === 'page');
        if (!page) throw new Error('Browser did not expose a page target.');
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
                if (await evaluate(expression)) return;
                await sleep(100);
            }
            throw new Error(`Timed out waiting for: ${expression}`);
        };

        await waitFor(
            `document.getElementById('app-version')?.textContent === ${JSON.stringify(displayedAppVersion)}`
        );
        const version = await evaluate("document.getElementById('app-version').textContent");
        assert.equal(version, displayedAppVersion, 'the app version must come from Tauri');

        const pillPosition = await evaluate(`(() => {
            setUpdaterPill('available', { version: '1.2.3' });
            const menu = document.getElementById('native-menu-bar').getBoundingClientRect();
            const pill = document.getElementById('update-pill');
            const rect = pill.getBoundingClientRect();
            return {
                hidden: pill.hidden,
                marginLeft: getComputedStyle(pill).marginLeft,
                menuRightGap: menu.right - rect.right,
                viewportRightGap: window.innerWidth - rect.right
            };
        })()`);
        assert.equal(pillPosition.hidden, false);
        assert.notEqual(pillPosition.marginLeft, '0px', 'the update pill needs an explicit auto margin');
        assert.ok(pillPosition.menuRightGap < 24, `the update pill is not at the menu right edge: ${pillPosition.menuRightGap}px`);
        assert.ok(pillPosition.viewportRightGap < 40, 'the update pill is not close to the right edge');

        const layers = await evaluate(`(() => {
            const z = id => Number.parseInt(getComputedStyle(document.getElementById(id)).zIndex, 10);
            return {
                updater: z('updater-modal'),
                sponsor: z('sponsor-modal'),
                density: z('density-calibration-modal'),
                calibration: z('calibration-profile-modal')
            };
        })()`);
        assert.equal(layers.updater, 120);
        assert.ok(layers.updater > layers.sponsor);
        assert.ok(layers.updater > layers.density);
        assert.ok(layers.updater > layers.calibration);

        const injection = await evaluate(`(() => {
            const notes = '<img src=x onerror="window.__xssAttack = true"><script>window.__xssAttack = true<\\/script>';
            openUpdaterModal({
                mode: 'available',
                currentVersion: '1.2.2',
                version: '1.2.3',
                notes
            });
            return {
                images: updaterNotes.querySelectorAll('img').length,
                scripts: updaterNotes.querySelectorAll('script').length,
                text: updaterNotes.textContent,
                xss: Boolean(window.__xssAttack),
                linkActionsHidden: document.querySelector('.updater-link-actions').hidden,
                linkActionsDisplay: getComputedStyle(document.querySelector('.updater-link-actions')).display,
                primaryJustify: getComputedStyle(document.querySelector('.updater-primary-actions')).justifyContent
            };
        })()`);
        assert.equal(injection.images, 0);
        assert.equal(injection.scripts, 0);
        assert.match(injection.text, /<img src=x/);
        assert.equal(injection.xss, false);
        assert.equal(injection.linkActionsHidden, true);
        assert.equal(injection.linkActionsDisplay, 'none');
        // Chromium versions report the same resolved alignment as either the
        // flex keyword or the newer flow-relative computed value.
        assert.ok(
            ['flex-end', 'flow-end'].includes(injection.primaryJustify),
            `Unexpected updater footer alignment: ${injection.primaryJustify}`
        );

        const downloadRace = await evaluate(`(() => {
            updaterView = {
                mode: 'downloading',
                currentVersion: '1.2.2',
                version: '1.2.3',
                percent: 10,
                busy: false
            };
            window.__emit('update_download_progress', {
                version: '1.2.3',
                percent: 42
            });
            const before = window.__mockState.checkResult;
            window.__mockState.checkResult = {
                status: 'available',
                available: true,
                currentVersion: '1.2.2',
                version: '9.9.9'
            };
            runUpdaterCheck(true);
            const observed = {
                mode: updaterView.mode,
                version: updaterView.version,
                percent: updaterView.percent,
                pillText: updatePillLabel.textContent,
                modalOpen: updaterModal.classList.contains('is-open')
            };
            window.__mockState.checkResult = before;
            return observed;
        })()`);
        assert.equal(downloadRace.mode, 'downloading');
        assert.equal(downloadRace.version, '1.2.3');
        assert.equal(downloadRace.percent, 42);
        assert.match(downloadRace.pillText, /42%|42 %/);
        assert.equal(downloadRace.modalOpen, true);

        const readySurvivesCheckError = await evaluate(`(async () => {
            const readyView = {
                mode: 'ready',
                currentVersion: '1.2.2',
                version: '1.2.3',
                notes: 'Downloaded package'
            };
            openUpdaterModal(readyView);
            window.__mockState.checkError = true;
            await runUpdaterCheck(true);
            window.__mockState.checkError = false;
            return {
                mode: updaterView.mode,
                version: updaterView.version,
                action: btnUpdatePrimary.dataset.action,
                pillReady: updatePill.classList.contains('is-ready'),
                modalOpen: updaterModal.classList.contains('is-open')
            };
        })()`);
        assert.equal(readySurvivesCheckError.mode, 'ready');
        assert.equal(readySurvivesCheckError.version, '1.2.3');
        assert.equal(readySurvivesCheckError.action, 'install');
        assert.equal(readySurvivesCheckError.pillReady, true);
        assert.equal(readySurvivesCheckError.modalOpen, true);

        const readyCheckLock = await evaluate(`(async () => {
            window.__mockState.checkDelay = 250;
            window.__mockState.checkResult = {
                status: 'ready_to_install',
                available: true,
                currentVersion: '1.2.2',
                version: '1.2.3',
                date: '2026-11-24',
                notes: 'Downloaded package'
            };
            openUpdaterModal({
                mode: 'ready',
                currentVersion: '1.2.2',
                version: '1.2.3',
                notes: 'Downloaded package'
            });
            const installCallsBefore = window.__mockState.installCalls;
            const pendingCheck = runUpdaterCheck(true);
            await new Promise(resolve => setTimeout(resolve, 60));
            const during = {
                mode: updaterView.mode,
                primaryDisabled: btnUpdatePrimary.disabled,
                skipDisabled: btnUpdateSkip.disabled,
                installCalls: window.__mockState.installCalls - installCallsBefore
            };
            await installUpdaterUpdate();
            const afterAttempt = {
                installCalls: window.__mockState.installCalls - installCallsBefore,
                mode: updaterView.mode
            };
            await pendingCheck;
            const after = {
                mode: updaterView.mode,
                primaryDisabled: btnUpdatePrimary.disabled,
                skipDisabled: btnUpdateSkip.disabled
            };
            window.__mockState.checkDelay = 0;
            return { during, afterAttempt, after };
        })()`);
        assert.equal(
            readyCheckLock.during.primaryDisabled,
            true,
            'Restart and Install must be disabled while a manual check is in flight'
        );
        assert.equal(
            readyCheckLock.during.skipDisabled,
            true,
            'Skip must be disabled while a manual check is in flight'
        );
        assert.equal(
            readyCheckLock.during.installCalls,
            0,
            'an install click must not race a manual update check'
        );
        assert.equal(readyCheckLock.afterAttempt.installCalls, 0);
        assert.equal(readyCheckLock.afterAttempt.mode, 'ready');
        assert.equal(
            readyCheckLock.after.primaryDisabled,
            false,
            'the install action must re-enable when the check finishes'
        );
        assert.equal(readyCheckLock.after.skipDisabled, false);

        const installingCheckGuards = await evaluate(`(async () => {
            const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
            const readyView = {
                mode: 'ready',
                currentVersion: '1.2.2',
                version: '1.2.3',
                notes: 'Downloaded package'
            };
            window.__mockState.checkDelay = 220;
            window.__mockState.checkResult = {
                status: 'up_to_date',
                available: false,
                currentVersion: '1.2.2'
            };
            openUpdaterModal(readyView);
            const successCheck = runUpdaterCheck(true);
            await wait(50);
            window.__emit('update_install_started');
            const duringSuccess = updaterView.mode;
            await successCheck;
            const afterSuccess = {
                mode: updaterView.mode,
                closeDisabled: btnCloseUpdater.disabled
            };

            openUpdaterModal(readyView);
            window.__mockState.checkError = true;
            const failedCheck = runUpdaterCheck(true);
            await wait(50);
            window.__emit('update_install_started');
            await failedCheck;
            const afterFailure = {
                mode: updaterView.mode,
                closeDisabled: btnCloseUpdater.disabled
            };
            window.__mockState.checkDelay = 0;
            window.__mockState.checkError = false;
            openUpdaterModal(readyView);
            return { duringSuccess, afterSuccess, afterFailure };
        })()`);
        assert.equal(installingCheckGuards.duringSuccess, 'installing');
        assert.deepEqual(
            installingCheckGuards.afterSuccess,
            { mode: 'installing', closeDisabled: true },
            'a successful check response must not overwrite installing state'
        );
        assert.deepEqual(
            installingCheckGuards.afterFailure,
            { mode: 'installing', closeDisabled: true },
            'a failed check response must not overwrite installing state'
        );

        const busyState = await evaluate(`(() => {
            window.__mockState.busy = true;
            openUpdaterModal({
                mode: 'ready',
                currentVersion: '1.2.2',
                version: '1.2.3',
                busy: true
            });
            return {
                disabled: btnUpdatePrimary.disabled,
                busyVisible: !updaterBusyNote.hidden,
                skipDisabled: btnUpdateSkip.disabled
            };
        })()`);
        assert.equal(busyState.disabled, true, 'restart must be disabled while app work is active');
        assert.equal(busyState.busyVisible, true);
        assert.equal(busyState.skipDisabled, true);
        await evaluate('window.__mockState.busy = false; true');

        const retry = await evaluate(`(async () => {
            window.__mockState.installMode = 'reject';
            const start = window.__mockState.installCalls;
            for (const stage of ['backup', 'install']) {
                openUpdaterModal({
                    mode: 'error',
                    currentVersion: '1.2.2',
                    version: '1.2.3',
                    error: 'mock install or backup failure',
                    errorStage: stage
                });
                btnUpdatePrimary.click();
                await new Promise(resolve => setTimeout(resolve, 120));
            }
            return {
                calls: window.__mockState.installCalls - start,
                mode: updaterView.mode,
                action: btnUpdatePrimary.dataset.action
            };
        })()`);
        assert.equal(retry.calls, 2, 'backup/install failures must make Retry invoke the backend again');
        assert.equal(retry.mode, 'error');
        assert.equal(retry.action, 'install');

        const installing = await evaluate(`(() => {
            window.__mockState.installMode = 'pending';
            openUpdaterModal({
                mode: 'installing',
                currentVersion: '1.2.2',
                version: '1.2.3'
            });
            closeUpdaterModal();
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
            updaterModal.click();
            return {
                open: updaterModal.classList.contains('is-open'),
                closeDisabled: btnCloseUpdater.disabled,
                ariaHidden: updaterModal.getAttribute('aria-hidden')
            };
        })()`);
        assert.equal(installing.open, true, 'the installing modal must not close');
        assert.equal(installing.closeDisabled, true, 'the close button must be disabled during install');
        assert.equal(installing.ariaHidden, 'false');

        await evaluate("document.body.dataset.theme = 'light'; true");
        await sleep(120);
        await evaluate("document.body.dataset.theme = 'dark'; true");
        await sleep(120);
        const errors = await evaluate('window.__uiErrors');
        assert.deepEqual(errors, [], `updater UI produced runtime errors: ${errors.join('; ')}`);

        console.log('Updater pill, modal, retry, race, busy-lock and theme behavior verified.');
    } finally {
        if (cdp) cdp.close();
        child.kill();
        await new Promise(resolve => {
            if (child.exitCode !== null) resolve();
            else {
                child.once('exit', resolve);
                setTimeout(resolve, 3000);
            }
        });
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

main()
    .catch(error => {
        console.error(error.stack || error);
        process.exitCode = 1;
    })
    .finally(() => {
        server.close();
    });
