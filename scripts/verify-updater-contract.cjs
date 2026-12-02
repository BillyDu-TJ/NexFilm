const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const cargo = read('Cargo.toml');
const lock = read('Cargo.lock');
const config = JSON.parse(read('tauri.conf.json'));
const capabilities = JSON.parse(read('capabilities/default.json'));
const mainRust = read('src/main.rs');
const updaterRust = read('src/updater.rs');
const buildRust = read('build.rs');
const persistenceRust = read('src/persistence.rs');
const index = read('ui/index.html');
const mainJs = read('ui/main.js');
const workflow = read('.github/workflows/release.yml');
const mirrorScript = read('scripts/sync-release-to-r2.mjs');

assert.match(cargo, /^version = "1\.2\.3"$/m);
assert.match(lock, /name = "nexfilm_engine"\r?\nversion = "1\.2\.3"/);
assert.equal(config.version, '1.2.3');
assert.equal(config.bundle.createUpdaterArtifacts, true);
assert.equal(config.bundle.windows.nsis.installMode, 'currentUser');
assert.equal(config.plugins.updater.windows.installMode, 'passive');
assert.ok(
  config.plugins.updater.endpoints.includes('https://dl.nexfilm.tech/updater.json'),
);
assert.ok(
  typeof config.plugins.updater.pubkey === 'string'
    && config.plugins.updater.pubkey.length > 60
    && !config.plugins.updater.pubkey.includes('__'),
  'tauri.conf.json must contain a real minisign public key',
);

for (const dependency of [
  'tauri-plugin-updater = "2"',
  'tauri-plugin-process = "2"',
  'tauri-plugin-opener = "2"',
]) {
  assert.ok(cargo.includes(dependency), `missing ${dependency}`);
}
assert.match(
  cargo,
  /\[dev-dependencies\][\s\S]*?tauri = \{ version = "2\.0", features = \["test"\] \}/,
  'updater tests need the Tauri test feature',
);
for (const permission of ['updater:default', 'process:allow-restart']) {
  assert.ok(capabilities.permissions.includes(permission), `missing ${permission}`);
}

for (const command of [
  'check_for_update',
  'download_update',
  'install_and_relaunch_update',
  'skip_update_version',
  'snooze_update',
  'get_update_preferences',
  'get_updater_busy_state',
  'open_manual_download_url',
]) {
  assert.ok(
    mainRust.includes(`updater::${command}`),
    `updater command is not registered: ${command}`,
  );
}
assert.ok(mainRust.includes('updater::UpdaterState::default()'));
assert.ok(persistenceRust.includes('VACUUM INTO'));
assert.ok(updaterRust.includes('APP_BUSY_EXPORT_OR_IMPORT'));
assert.ok(updaterRust.includes('update_download_progress'));
assert.ok(updaterRust.includes('update_ready'));

for (const id of [
  'app-version',
  'update-pill',
  'menu-check-update',
  'updater-modal',
  'btn-update-primary',
  'btn-update-snooze',
  'btn-update-skip',
]) {
  assert.ok(index.includes(`id="${id}"`), `missing updater UI element #${id}`);
}
assert.doesNotMatch(index, />v1\.1</);
for (const invocation of [
  "invoke('check_for_update'",
  "invoke('download_update'",
  "invoke('install_and_relaunch_update'",
  "invoke('snooze_update'",
  "invoke('skip_update_version'",
  "invoke('get_updater_busy_state'",
]) {
  assert.ok(mainJs.includes(invocation), `missing frontend invocation ${invocation}`);
}

assert.match(workflow, /--target aarch64-apple-darwin --bundles app,dmg/);
assert.match(workflow, /--target x86_64-apple-darwin --bundles app,dmg/);
assert.ok(workflow.includes('TAURI_SIGNING_PRIVATE_KEY'));
assert.ok(workflow.includes('TAURI_SIGNING_PRIVATE_KEY_PASSWORD'));
assert.ok(mirrorScript.includes("key: 'updater.json'"));
assert.match(workflow, /includeUpdaterJson:\s*false/);
assert.ok(
  fs.existsSync(path.join(root, 'scripts', 'verify-updater-ui.cjs')),
  'the browser-level updater verification script is missing',
);
assert.match(workflow, /node scripts\/verify-updater-ui\.cjs/);
assert.match(
  buildRust,
  /MANIFESTDEPENDENCY:type='win32' name='Microsoft\.Windows\.Common-Controls'/,
  'Windows unit tests that link Tauri need the Common Controls v6 manifest',
);
for (const platform of ['windows-x86_64', 'darwin-aarch64', 'darwin-x86_64']) {
  assert.ok(mirrorScript.includes(platform), `missing updater platform ${platform}`);
}

console.log('Updater configuration, UI hooks, build pipeline, and R2 manifest verified.');
