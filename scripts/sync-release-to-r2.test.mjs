import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import {
  buildUpdaterManifest,
  main,
  needsUpdaterAssets,
  parseTagVersion,
  releaseNotesFromBody,
  selectReleaseAssets,
} from './sync-release-to-r2.mjs';

const root = resolve(import.meta.dirname, '..');
const targetRoot = join(root, 'target');

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function startMockGithubRelease({ tag, files, releaseBody = 'Changes', digestOverrides = {} }) {
  const assetBodies = new Map(
    Object.entries(files).map(([name, contents]) => [
      name,
      Buffer.isBuffer(contents) ? contents : Buffer.from(contents),
    ]),
  );
  const server = createServer();
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  server.on('request', (request, response) => {
    const url = new URL(request.url || '/', baseUrl);
    if (url.pathname === `/repos/BillyDu-TJ/NexFilm/releases/tags/${tag}`) {
      const assets = [...assetBodies.entries()].map(([name, contents]) => ({
        name,
        browser_download_url: `${baseUrl}/assets/${encodeURIComponent(name)}`,
        digest: `sha256:${digestOverrides[name] || sha256(contents)}`,
      }));
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          tag_name: tag,
          body: releaseBody,
          published_at: '2026-11-24T12:00:00Z',
          html_url: `https://github.com/BillyDu-TJ/NexFilm/releases/tag/${tag}`,
          assets,
        }),
      );
      return;
    }
    if (url.pathname.startsWith('/assets/')) {
      const name = decodeURIComponent(url.pathname.slice('/assets/'.length));
      const contents = assetBodies.get(name);
      if (contents) {
        response.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': contents.length,
        });
        response.end(contents);
      } else {
        response.writeHead(404);
        response.end('not found');
      }
      return;
    }
    response.writeHead(404);
    response.end('not found');
  });
  return {
    baseUrl,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  };
}

async function withMirrorEnvironment(baseUrl, mirrorTempRoot, run) {
  const previousApi = process.env.NEXFILM_GITHUB_API_BASE_URL;
  const previousTemp = process.env.NEXFILM_MIRROR_TMPDIR;
  process.env.NEXFILM_GITHUB_API_BASE_URL = baseUrl;
  process.env.NEXFILM_MIRROR_TMPDIR = mirrorTempRoot;
  try {
    return await run();
  } finally {
    if (previousApi === undefined) delete process.env.NEXFILM_GITHUB_API_BASE_URL;
    else process.env.NEXFILM_GITHUB_API_BASE_URL = previousApi;
    if (previousTemp === undefined) delete process.env.NEXFILM_MIRROR_TMPDIR;
    else process.env.NEXFILM_MIRROR_TMPDIR = previousTemp;
  }
}

const asset = (name) => ({
  name,
  browser_download_url: `https://github.com/example/${name}`,
});

const releaseAssets = [
  asset('NexFilm.Engine_1.2.2_aarch64.dmg'),
  asset('NexFilm.Engine_1.2.2_x64.dmg'),
  asset('NexFilm.Engine_1.2.2_x64-setup.exe'),
  asset('NexFilm.Engine_1.2.2_x64-setup.exe.sig'),
  asset('NexFilm.Engine_1.2.2_aarch64.app.tar.gz'),
  asset('NexFilm.Engine_1.2.2_aarch64.app.tar.gz.sig'),
  asset('NexFilm.Engine_1.2.2_x64.app.tar.gz'),
  asset('NexFilm.Engine_1.2.2_x64.app.tar.gz.sig'),
];

test('release versions and updater rollout use the first updater-capable tag', () => {
  assert.equal(parseTagVersion('v1.2.2'), '1.2.2');
  assert.equal(needsUpdaterAssets('v1.2.1'), false);
  assert.equal(needsUpdaterAssets('v1.2.2'), true);
  assert.equal(needsUpdaterAssets('v1.3.0'), true);
  assert.throws(() => parseTagVersion('latest'));
});

test('installer selection remains limited to the three website downloads', () => {
  const selection = selectReleaseAssets(releaseAssets, { includeUpdater: false });
  assert.equal(selection.installers.length, 3);
  assert.equal(selection.selected.length, 3);
  assert.deepEqual(selection.missing, []);
});

test('updater selection requires every bundle and signature', () => {
  const selection = selectReleaseAssets(releaseAssets, { includeUpdater: true });
  assert.equal(selection.updater.length, 6);
  assert.equal(selection.selected.length, 8);
  assert.deepEqual(selection.missing, []);

  const missingSignature = selectReleaseAssets(
    releaseAssets.filter((entry) => !entry.name.endsWith('aarch64.app.tar.gz.sig')),
    { includeUpdater: true },
  );
  assert.ok(missingSignature.missing.includes('darwin-aarch64 signature'));
});

test('updater manifest points every target at its signed mirrored package', () => {
  const manifest = buildUpdaterManifest({
    tag: 'v1.2.2',
    publishedAt: '2026-11-24T12:00:00Z',
    notes: 'Bug fixes',
    publicBaseUrl: 'https://dl.nexfilm.tech/',
    platforms: {
      'windows-x86_64': {
        name: 'NexFilm.Engine_1.2.2_x64-setup.exe',
        signature: ' windows-signature \n',
      },
      'darwin-aarch64': {
        name: 'NexFilm.Engine_1.2.2_aarch64.app.tar.gz',
        signature: 'arm-signature\n',
      },
      'darwin-x86_64': {
        name: 'NexFilm.Engine_1.2.2_x64.app.tar.gz',
        signature: 'intel-signature\n',
      },
    },
  });
  assert.equal(manifest.version, '1.2.2');
  assert.equal(manifest.platforms['windows-x86_64'].signature, 'windows-signature');
  assert.equal(
    manifest.platforms['darwin-aarch64'].url,
    'https://dl.nexfilm.tech/v1.2.2/NexFilm.Engine_1.2.2_aarch64.app.tar.gz',
  );
});

test('updater notes omit the manual download block', () => {
  const notes = releaseNotesFromBody(
    ['### Changes', '- Faster import', '', '### 📥 下载指南 (Download)', '- Download here'].join('\n'),
  );
  assert.equal(notes, '### Changes\n- Faster import');
});

test('main mirrors v1.2.2 packages whose macOS names omit the version', async () => {
  await mkdir(targetRoot, { recursive: true });
  const tempRoot = await mkdtemp(join(targetRoot, `sync-r2-${process.pid}-`));
  const files = {
    'NexFilm.Engine_1.2.2_aarch64.dmg': 'arm dmg',
    'NexFilm.Engine_1.2.2_x64.dmg': 'intel dmg',
    'NexFilm.Engine_1.2.2_x64-setup.exe': 'windows installer',
    'NexFilm.Engine_1.2.2_x64-setup.exe.sig': 'windows-signature\n',
    'NexFilm.Engine_aarch64.app.tar.gz': 'arm app bundle',
    'NexFilm.Engine_aarch64.app.tar.gz.sig': 'arm-signature\n',
    'NexFilm.Engine_x64.app.tar.gz': 'intel app bundle',
    'NexFilm.Engine_x64.app.tar.gz.sig': 'intel-signature\n',
  };
  const server = await startMockGithubRelease({
    tag: 'v1.2.2',
    files,
    releaseBody: '### Changes\n- Stable updater\n\n### Download\n- Manual',
  });
  const manifestOut = join(tempRoot, 'latest.json');
  const updaterOut = join(tempRoot, 'updater.json');
  try {
    await withMirrorEnvironment(server.baseUrl, tempRoot, () =>
      main([
        'node',
        'sync-release-to-r2.mjs',
        '--tag',
        'v1.2.2',
        '--dry-run',
        '--manifest-out',
        manifestOut,
        '--updater-manifest-out',
        updaterOut,
      ]),
    );
    const latest = JSON.parse(await readFile(manifestOut, 'utf8'));
    const updater = JSON.parse(await readFile(updaterOut, 'utf8'));
    assert.equal(latest.schemaVersion, 1);
    assert.equal(latest.assets.length, 3);
    assert.equal(updater.version, '1.2.2');
    assert.equal(updater.notes, '### Changes\n- Stable updater');
    assert.equal(
      updater.platforms['darwin-aarch64'].url,
      'https://dl.nexfilm.tech/v1.2.2/NexFilm.Engine_aarch64.app.tar.gz',
    );
    assert.equal(
      updater.platforms['darwin-x86_64'].url,
      'https://dl.nexfilm.tech/v1.2.2/NexFilm.Engine_x64.app.tar.gz',
    );
    assert.equal(updater.platforms['darwin-aarch64'].signature, 'arm-signature');
    const leftovers = (await readdir(tempRoot)).filter((name) =>
      name.startsWith('nexfilm-mirror-'),
    );
    assert.deepEqual(leftovers, [], 'mirror work directory must be cleaned up');
  } finally {
    await server.close();
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('main keeps v1.2.1 website mirroring without updater assets', async () => {
  await mkdir(targetRoot, { recursive: true });
  const tempRoot = await mkdtemp(join(targetRoot, `sync-r2-legacy-${process.pid}-`));
  const files = {
    'NexFilm.Engine_1.2.1_aarch64.dmg': 'legacy arm dmg',
    'NexFilm.Engine_1.2.1_x64.dmg': 'legacy intel dmg',
    'NexFilm.Engine_1.2.1_x64-setup.exe': 'legacy windows installer',
  };
  const server = await startMockGithubRelease({ tag: 'v1.2.1', files });
  const manifestOut = join(tempRoot, 'latest.json');
  try {
    await withMirrorEnvironment(server.baseUrl, tempRoot, () =>
      main([
        'node',
        'sync-release-to-r2.mjs',
        '--tag',
        'v1.2.1',
        '--dry-run',
        '--manifest-out',
        manifestOut,
      ]),
    );
    const latest = JSON.parse(await readFile(manifestOut, 'utf8'));
    assert.equal(latest.tag, 'v1.2.1');
    assert.equal(latest.assets.length, 3);
    assert.deepEqual(
      latest.assets.map((entry) => entry.platform).sort(),
      ['macos-arm64', 'macos-x64', 'windows-x64'],
    );
    await assert.rejects(
      readFile(join(tempRoot, 'updater.json'), 'utf8'),
      /ENOENT/,
      'legacy tags must not produce an updater manifest',
    );
  } finally {
    await server.close();
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('main rejects an asset whose GitHub SHA256 digest does not match', async () => {
  await mkdir(targetRoot, { recursive: true });
  const tempRoot = await mkdtemp(join(targetRoot, `sync-r2-mismatch-${process.pid}-`));
  const files = {
    'NexFilm.Engine_1.2.2_aarch64.dmg': 'arm dmg',
    'NexFilm.Engine_1.2.2_x64.dmg': 'intel dmg',
    'NexFilm.Engine_1.2.2_x64-setup.exe': 'windows installer',
    'NexFilm.Engine_1.2.2_x64-setup.exe.sig': 'windows-signature\n',
    'NexFilm.Engine_aarch64.app.tar.gz': 'arm app bundle',
    'NexFilm.Engine_aarch64.app.tar.gz.sig': 'arm-signature\n',
    'NexFilm.Engine_x64.app.tar.gz': 'intel app bundle',
    'NexFilm.Engine_x64.app.tar.gz.sig': 'intel-signature\n',
  };
  const server = await startMockGithubRelease({
    tag: 'v1.2.2',
    files,
    digestOverrides: {
      'NexFilm.Engine_1.2.2_aarch64.dmg': '0'.repeat(64),
    },
  });
  try {
    await withMirrorEnvironment(server.baseUrl, tempRoot, () =>
      assert.rejects(
        main(['node', 'sync-release-to-r2.mjs', '--tag', 'v1.2.2', '--dry-run']),
        /SHA256 mismatch for NexFilm\.Engine_1\.2\.2_aarch64\.dmg/,
      ),
    );
  } finally {
    await server.close();
    await rm(tempRoot, { recursive: true, force: true });
  }
});
