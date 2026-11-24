#!/usr/bin/env node

/**
 * Copy one GitHub Release's installer and updater assets to the public R2
 * mirror. GitHub remains canonical; every downloaded file is checked against
 * the SHA256 digest reported by GitHub before it is uploaded.
 *
 * Usage:
 *   node scripts/sync-release-to-r2.mjs --tag v1.2.2
 *   node scripts/sync-release-to-r2.mjs --tag v1.2.2 --dry-run
 *   node scripts/sync-release-to-r2.mjs --tag v1.2.2 --notes-file NOTES.md
 */

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import {
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { spawnSync } from 'node:child_process';

const REPO = 'BillyDu-TJ/NexFilm';
const DEFAULT_PUBLIC_BASE_URL = 'https://dl.nexfilm.tech';
const INSTALLER_PATTERNS = [
  /aarch64\.dmg$/i,
  /x64-setup\.exe$/i,
  /x64\.dmg$/i,
];
const UPDATER_TARGETS = [
  { key: 'windows-x86_64', bundle: /x64-setup\.exe$/i },
  { key: 'darwin-aarch64', bundle: /aarch64.*\.app\.tar\.gz$/i },
  { key: 'darwin-x86_64', bundle: /x64.*\.app\.tar\.gz$/i },
];

export function readArg(name, argv = process.argv) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

function requireValue(name, value) {
  if (!value) {
    throw new Error(`Missing ${name}.`);
  }
  return value;
}

export function parseTagVersion(tag) {
  const version = String(tag || '').replace(/^v/i, '');
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Release tag must look like v1.2.3: ${tag}`);
  }
  return version;
}

export function needsUpdaterAssets(tag, includeUpdater = false) {
  if (includeUpdater) return true;
  const [major, minor, patch] = parseTagVersion(tag)
    .split(/[-+]/, 1)[0]
    .split('.')
    .map(Number);
  return major > 1 || (major === 1 && (minor > 2 || (minor === 2 && patch >= 2)));
}

export function selectReleaseAssets(allAssets, { includeUpdater = false } = {}) {
  const assets = Array.isArray(allAssets) ? allAssets : [];
  const installers = [
    ...new Map(
      assets
        .filter((asset) =>
          INSTALLER_PATTERNS.some((pattern) => pattern.test(asset.name)),
        )
        .map((asset) => [asset.name, asset]),
    ).values(),
  ];
  const missingInstallers = INSTALLER_PATTERNS.filter(
    (pattern) => !installers.some((asset) => pattern.test(asset.name)),
  );
  const updater = [];
  const missingUpdater = [];
  if (includeUpdater) {
    for (const target of UPDATER_TARGETS) {
      const matches = assets.filter((asset) => target.bundle.test(asset.name));
      const bundle = matches[0];
      if (matches.length > 1) {
        missingUpdater.push(
          `${target.key} has ambiguous bundles: ${matches.map((entry) => entry.name).join(', ')}`,
        );
        continue;
      }
      if (!bundle) {
        missingUpdater.push(`${target.key} bundle`);
        continue;
      }
      const signatureName = `${bundle.name}.sig`;
      const signature = assets.find((asset) => asset.name === signatureName);
      updater.push(bundle);
      if (signature) updater.push(signature);
      else missingUpdater.push(`${target.key} signature`);
    }
  }
  const selected = [];
  const seen = new Set();
  for (const asset of [...installers, ...updater]) {
    if (!seen.has(asset.name)) {
      seen.add(asset.name);
      selected.push(asset);
    }
  }
  return {
    installers,
    updater,
    selected,
    missing: [
      ...missingInstallers.map((pattern) => `${pattern} installer`),
      ...missingUpdater,
    ],
  };
}

export function releaseNotesFromBody(body) {
  const source = String(body || '').trim();
  if (!source) return '';
  const lines = source.split(/\r?\n/);
  const cutoff = lines.findIndex((line) =>
    /^#{1,6}\s*(?:📥\s*)?(?:download|下载)/i.test(line.trim()),
  );
  return (cutoff >= 0 ? lines.slice(0, cutoff) : lines).join('\n').trim();
}

export function buildUpdaterManifest({
  tag,
  publishedAt,
  notes,
  publicBaseUrl,
  platforms,
}) {
  const version = parseTagVersion(tag);
  const manifestPlatforms = {};
  for (const [key, asset] of Object.entries(platforms || {})) {
    if (!asset?.name || !asset?.signature?.trim()) {
      throw new Error(`Updater platform ${key} is missing its asset or signature.`);
    }
    manifestPlatforms[key] = {
      signature: asset.signature.trim(),
      url: mirrorUrl(publicBaseUrl, tag, basename(asset.name)),
    };
  }
  for (const { key } of UPDATER_TARGETS) {
    if (!manifestPlatforms[key]) {
      throw new Error(`Updater manifest is missing platform ${key}.`);
    }
  }
  return {
    version,
    notes,
    pub_date: publishedAt || new Date().toISOString(),
    platforms: manifestPlatforms,
  };
}

function contentTypeFor(name) {
  if (name.endsWith('.json')) return 'application/json';
  if (name.endsWith('.sig')) return 'text/plain';
  return 'application/octet-stream';
}

function cacheControlFor(name) {
  return name.endsWith('.json')
    ? 'no-cache, max-age=0, must-revalidate'
    : 'public, max-age=31536000, immutable';
}

function platformFor(name) {
  if (/aarch64\.dmg$/i.test(name)) return 'macos-arm64';
  if (/x64\.dmg$/i.test(name)) return 'macos-x64';
  if (/x64-setup\.exe$/i.test(name)) return 'windows-x64';
  return 'other';
}

export function mirrorUrl(baseUrl, tag, name) {
  return `${baseUrl.replace(/\/+$/, '')}/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
}

async function downloadAsset(url, target) {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/octet-stream',
      'User-Agent': 'NexFilm-Release-Mirror',
    },
  });
  if (!response.ok || !response.body) {
    throw new Error(`Cannot download ${url}: HTTP ${response.status}`);
  }
  await pipeline(
    Readable.fromWeb(response.body),
    createWriteStream(target, { flags: 'wx' }),
  );
}

async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

function expectedSha256(asset) {
  return typeof asset.digest === 'string' && asset.digest.startsWith('sha256:')
    ? asset.digest.slice('sha256:'.length)
    : '';
}

function uploadToR2({ bucket, accountId, file, key, name, dryRun }) {
  const args = [
    's3',
    'cp',
    file,
    `s3://${bucket}/${key}`,
    '--endpoint-url',
    `https://${accountId}.r2.cloudflarestorage.com`,
    '--content-type',
    contentTypeFor(name),
    '--cache-control',
    cacheControlFor(name),
    '--no-progress',
  ];
  if (dryRun) {
    console.log(`[dry-run] aws ${args.join(' ')}`);
    return;
  }
  const result = spawnSync('aws', args, {
    stdio: 'inherit',
    env: {
      ...process.env,
      AWS_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
      AWS_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
      AWS_DEFAULT_REGION: 'auto',
    },
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`aws s3 cp failed for ${key} with exit code ${result.status}.`);
  }
}

export async function main(argv = process.argv) {
  const tag = requireValue('--tag', readArg('--tag', argv));
  const githubApiBaseUrl = (
    process.env.NEXFILM_GITHUB_API_BASE_URL || 'https://api.github.com'
  ).replace(/\/+$/, '');
  const dryRun = argv.includes('--dry-run');
  const includeUpdater =
    needsUpdaterAssets(tag) || argv.includes('--include-updater');
  const publicBaseUrl = (
    process.env.R2_PUBLIC_BASE_URL || DEFAULT_PUBLIC_BASE_URL
  ).replace(/\/+$/, '');
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;

  let bucket = '';
  let accountId = '';
  if (!dryRun) {
    bucket = requireValue('R2_BUCKET', process.env.R2_BUCKET);
    accountId = requireValue('R2_ACCOUNT_ID', process.env.R2_ACCOUNT_ID);
    requireValue('R2_ACCESS_KEY_ID', process.env.R2_ACCESS_KEY_ID);
    requireValue('R2_SECRET_ACCESS_KEY', process.env.R2_SECRET_ACCESS_KEY);
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'NexFilm-Release-Mirror',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const releaseResponse = await fetch(
    `${githubApiBaseUrl}/repos/${REPO}/releases/tags/${encodeURIComponent(tag)}`,
    { headers },
  );
  if (!releaseResponse.ok) {
    throw new Error(
      `Cannot read GitHub release ${tag}: HTTP ${releaseResponse.status}`,
    );
  }
  const release = await releaseResponse.json();
  const selection = selectReleaseAssets(release.assets, { includeUpdater });
  if (selection.missing.length > 0) {
    throw new Error(
      `Release ${tag} is missing required assets: ${selection.missing.join(', ')}`,
    );
  }
  const updaterPackageNames = new Set(
    selection.updater
      .filter((asset) => !asset.name.endsWith('.sig'))
      .map((asset) => asset.name),
  );
  const updaterSignatureNames = new Set(
    selection.updater
      .filter((asset) => asset.name.endsWith('.sig'))
      .map((asset) => asset.name),
  );

  const mirrorTempRoot = process.env.NEXFILM_MIRROR_TMPDIR || tmpdir();
  const workDir = await mkdtemp(join(mirrorTempRoot, `nexfilm-mirror-${tag}-`));
  const downloaded = new Map();
  console.log(
    `[mirror] ${dryRun ? 'Validating' : 'Copying'} ${selection.selected.length} assets from ${tag}`,
  );

  try {
    for (const asset of selection.selected) {
      const name = basename(asset.name);
      const target = join(workDir, name);
      console.log(`[mirror] Downloading ${name}`);
      await downloadAsset(asset.browser_download_url, target);
      const size = (await stat(target)).size;
      const sha256 = await sha256File(target);
      const expected = expectedSha256(asset);
      if (expected && expected.toLowerCase() !== sha256) {
        throw new Error(
          `SHA256 mismatch for ${name}: GitHub says ${expected}, downloaded ${sha256}.`,
        );
      }
      downloaded.set(name, {
        name,
        path: target,
        size,
        sha256,
        githubUrl: asset.browser_download_url,
      });
      uploadToR2({
        bucket,
        accountId,
        file: target,
        key: `${tag}/${name}`,
        name,
        dryRun,
      });
      console.log(
        `[mirror] ${dryRun ? 'Verified' : 'Uploaded'} ${name} (${size} bytes, sha256 ${sha256.slice(0, 12)}...)`,
      );
    }

    const installerAssets = selection.installers.map((asset) => {
      const file = downloaded.get(asset.name);
      return {
        name: file.name,
        platform: platformFor(file.name),
        size: file.size,
        sha256: file.sha256,
        url: mirrorUrl(publicBaseUrl, tag, file.name),
        githubUrl: file.githubUrl,
      };
    });
    const latestManifest = {
      schemaVersion: 1,
      tag,
      publishedAt: release.published_at,
      generatedAt: new Date().toISOString(),
      source: release.html_url,
      mirrorBaseUrl: publicBaseUrl,
      assets: installerAssets,
    };
    const latestFile = join(workDir, 'latest.json');
    await writeFile(latestFile, `${JSON.stringify(latestManifest, null, 2)}\n`);
    uploadToR2({
      bucket,
      accountId,
      file: latestFile,
      key: 'latest.json',
      name: 'latest.json',
      dryRun,
    });
    uploadToR2({
      bucket,
      accountId,
      file: latestFile,
      key: `${tag}/latest.json`,
      name: 'latest.json',
      dryRun,
    });

    let updaterManifest = null;
    if (includeUpdater) {
      const platforms = {};
      for (const target of UPDATER_TARGETS) {
        const packageName = [...updaterPackageNames].find((name) =>
          target.bundle.test(name),
        );
        const signatureName = `${packageName}.sig`;
        if (!updaterSignatureNames.has(signatureName)) {
          throw new Error(`Missing updater signature for ${packageName}.`);
        }
        const signaturePath = downloaded.get(signatureName)?.path;
        if (!signaturePath) {
          throw new Error(`Updater signature ${signatureName} was not downloaded.`);
        }
        platforms[target.key] = {
          name: packageName,
          signature: await readFile(signaturePath, 'utf8'),
        };
      }
      const notesFile = readArg('--notes-file', argv);
      const notes = notesFile
        ? (await readFile(resolve(notesFile), 'utf8')).trim()
        : releaseNotesFromBody(release.body);
      updaterManifest = buildUpdaterManifest({
        tag,
        publishedAt: release.published_at,
        notes,
        publicBaseUrl,
        platforms,
      });
      const updaterFile = join(workDir, 'updater.json');
      await writeFile(updaterFile, `${JSON.stringify(updaterManifest, null, 2)}\n`);
      uploadToR2({
        bucket,
        accountId,
        file: updaterFile,
        key: 'updater.json',
        name: 'updater.json',
        dryRun,
      });
      uploadToR2({
        bucket,
        accountId,
        file: updaterFile,
        key: `${tag}/updater.json`,
        name: 'updater.json',
        dryRun,
      });
    }

    const manifestOut = readArg('--manifest-out', argv);
    if (manifestOut) {
      const outputPath = resolve(manifestOut);
      await writeFile(outputPath, `${JSON.stringify(latestManifest, null, 2)}\n`);
      console.log(`[mirror] Wrote latest manifest to ${outputPath}`);
    }
    const updaterManifestOut = readArg('--updater-manifest-out', argv);
    if (updaterManifestOut) {
      const outputPath = resolve(updaterManifestOut);
      await writeFile(
        outputPath,
        `${JSON.stringify(updaterManifest, null, 2)}\n`,
      );
      console.log(`[mirror] Wrote updater manifest to ${outputPath}`);
    }
    if (dryRun) {
      console.log('[dry-run] latest.json');
      console.log(JSON.stringify(latestManifest, null, 2));
      if (updaterManifest) {
        console.log('[dry-run] updater.json');
        console.log(JSON.stringify(updaterManifest, null, 2));
      }
    }
    console.log(
      `[mirror] ${dryRun ? 'Dry run complete' : 'Mirror complete'}: ${publicBaseUrl}/${tag}/`,
    );
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((error) => {
    console.error(`[mirror] ${error.stack || error.message || error}`);
    process.exit(1);
  });
}
