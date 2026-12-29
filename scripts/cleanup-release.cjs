#!/usr/bin/env node
/**
 * Safe, reusable post-release cleanup script.
 * Default mode is --dry-run (prints plan without deleting anything).
 *
 * STRICT SAFETY:
 *   - NEVER touches test_picture/, .visual-baselines/, nexfilm_user.db*, rolls.json.
 *   - Refuses to remove any directory containing reparse points / symlinks / junctions
 *     pointing near test_picture/.
 *   - Preserves Cargo compilation caches in target/.
 *   - Deletes only clean finished worktrees (unless --force-dirty) and branches merged into main.
 *
 * Usage:
 *   node scripts/cleanup-release.cjs --dry-run --all
 *   node scripts/cleanup-release.cjs --apply --all
 *   node scripts/cleanup-release.cjs --apply --target --worktrees --branches
 *   node scripts/cleanup-release.cjs --apply --target --include-visual-runs
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const TEST_PICTURE = path.join(ROOT, 'test_picture');
const TARGET_DIR = path.join(ROOT, 'target');

const TARGET_KEEP = new Set([
    'debug',
    'release',
    'doc',
    'aarch64-apple-darwin',
    'x86_64-pc-windows-msvc',
    'x86_64-apple-darwin',
    'CACHEDIR.TAG',
    '.rustc_info.json',
    'visual-regression',
    'ui-visual-regression',
]);

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const doAll = args.includes('--all');
const doTarget = doAll || args.includes('--target');
const doWorktrees = doAll || args.includes('--worktrees');
const doBranches = doAll || args.includes('--branches');
const includeVisualRuns = args.includes('--include-visual-runs');
const forceDirty = args.includes('--force-dirty');

if (!doTarget && !doWorktrees && !doBranches) {
    console.log('Nothing selected. Use --all or any of --target / --worktrees / --branches (add --apply to execute).');
    process.exit(0);
}

function norm(p) {
    return path.resolve(p).replace(/\//g, '\\').toLowerCase();
}

function isProtectedPath(candidate) {
    const c = norm(candidate);
    const tp = norm(TEST_PICTURE);
    if (c === tp || c.startsWith(tp + '\\') || tp.startsWith(c + '\\')) {
        return true;
    }
    const protectedFiles = [
        '.visual-baselines',
        'nexfilm_user.db',
        'nexfilm_user.db-shm',
        'nexfilm_user.db-wal',
        'rolls.json',
    ];
    return protectedFiles.some(name => c === norm(path.join(ROOT, name)));
}

function hasUnsafeReparsePoint(dirPath) {
    if (!fs.existsSync(dirPath)) return false;
    try {
        const st = fs.lstatSync(dirPath);
        if (st.isSymbolicLink()) return true;
        if (st.isDirectory()) {
            for (const entry of fs.readdirSync(dirPath)) {
                const child = path.join(dirPath, entry);
                const childStat = fs.lstatSync(child);
                if (childStat.isSymbolicLink()) {
                    const target = (() => {
                        try { return fs.readlinkSync(child); } catch { return ''; }
                    })();
                    if (norm(path.resolve(dirPath, target)).includes('test_picture')) {
                        return true;
                    }
                    return true;
                }
            }
        }
    } catch {
        return false;
    }
    return false;
}

function runGit(gitArgs, cwd = ROOT) {
    return spawnSync('git', gitArgs, { cwd, encoding: 'utf8' });
}

function cleanTarget() {
    console.log('\n=== [1] target/ diagnostic artifacts ===');
    if (!fs.existsSync(TARGET_DIR)) {
        console.log('target/ does not exist.');
        return;
    }
    const entries = fs.readdirSync(TARGET_DIR).sort();
    const toRemove = [];
    for (const name of entries) {
        if (TARGET_KEEP.has(name)) {
            if (includeVisualRuns && (name === 'visual-regression' || name === 'ui-visual-regression')) {
                toRemove.push(path.join(TARGET_DIR, name));
            }
            continue;
        }
        toRemove.push(path.join(TARGET_DIR, name));
    }
    console.log(`Found ${toRemove.length} diagnostic item(s) to remove (Cargo cache preserved).`);
    for (const item of toRemove.slice(0, 20)) {
        console.log(`  - ${path.relative(ROOT, item)}`);
    }
    if (toRemove.length > 20) console.log(`  ... and ${toRemove.length - 20} more`);

    if (!apply) return;

    let removed = 0;
    for (const item of toRemove) {
        if (isProtectedPath(item)) {
            throw new Error(`SAFETY ABORT: protected path ${item}`);
        }
        if (hasUnsafeReparsePoint(item)) {
            console.warn(`  [SKIP] reparse point detected: ${item}`);
            continue;
        }
        fs.rmSync(item, { recursive: true, force: true });
        removed += 1;
    }
    console.log(`Removed ${removed} diagnostic item(s) from target/.`);
}

function listWorktrees() {
    const res = runGit(['worktree', 'list', '--porcelain']);
    if (res.status !== 0) throw new Error(`git worktree list failed: ${res.stderr}`);
    const blocks = res.stdout.trim().split(/\r?\n\r?\n/).filter(Boolean);
    const mainNorm = norm(ROOT);
    return blocks
        .map(block => {
            const lines = block.split(/\r?\n/);
            const wtLine = lines.find(l => l.startsWith('worktree '));
            const branchLine = lines.find(l => l.startsWith('branch '));
            return {
                path: wtLine ? wtLine.slice(9).trim() : '',
                branch: branchLine ? branchLine.slice(7).replace(/^refs\/heads\//, '').trim() : null,
            };
        })
        .filter(wt => wt.path && norm(wt.path) !== mainNorm);
}

function cleanWorktrees() {
    console.log('\n=== [2] git worktrees ===');
    const worktrees = listWorktrees();
    if (worktrees.length === 0) {
        console.log('No extra worktrees found.');
        return;
    }
    for (const wt of worktrees) {
        if (isProtectedPath(wt.path)) {
            throw new Error(`SAFETY ABORT: worktree overlaps protected path: ${wt.path}`);
        }
        if (hasUnsafeReparsePoint(wt.path)) {
            console.warn(`  [SKIP] reparse point inside worktree: ${wt.path}`);
            continue;
        }
        const status = fs.existsSync(wt.path) ? runGit(['status', '--porcelain'], wt.path) : { stdout: '' };
        const dirtyCount = (status.stdout || '').trim().split(/\r?\n/).filter(Boolean).length;
        if (dirtyCount > 0 && !forceDirty) {
            console.log(`  [SKIP DIRTY] ${wt.path} (${dirtyCount} dirty file(s), branch=${wt.branch || 'detached'})`);
            continue;
        }
        console.log(`  - ${apply ? 'REMOVE' : 'WOULD REMOVE'} ${wt.path} (branch=${wt.branch || 'detached'}, dirty=${dirtyCount})`);
        if (apply) {
            const argsRm = ['worktree', 'remove'];
            if (dirtyCount > 0 && forceDirty) argsRm.push('--force');
            argsRm.push(wt.path);
            const res = runGit(argsRm);
            if (res.status !== 0) {
                console.warn(`    [WARN] git worktree remove failed: ${res.stderr.trim()}`);
            }
        }
    }
    if (apply) {
        runGit(['worktree', 'prune']);
        const wtParent = path.resolve(ROOT, '..', 'NegativeConverter-wt');
        if (fs.existsSync(wtParent) && !isProtectedPath(wtParent) && fs.readdirSync(wtParent).length === 0) {
            fs.rmdirSync(wtParent);
            console.log(`Removed empty worktree container: ${wtParent}`);
        }
    }
}

function cleanBranches() {
    console.log('\n=== [3] merged local branches ===');
    const activeBranches = new Set(listWorktrees().map(wt => wt.branch).filter(Boolean));
    const res = runGit(['branch', '--merged', 'main', '--format=%(refname:short)']);
    if (res.status !== 0) throw new Error(`git branch --merged failed: ${res.stderr}`);
    const candidates = res.stdout
        .split(/\r?\n/)
        .map(s => s.trim())
        .filter(name => name && name !== 'main' && !activeBranches.has(name));

    if (candidates.length === 0) {
        console.log('No merged removable local branches found.');
        return;
    }
    for (const branch of candidates) {
        console.log(`  - ${apply ? 'DELETE' : 'WOULD DELETE'} ${branch}`);
        if (apply) {
            const del = runGit(['branch', '-d', branch]);
            if (del.status !== 0) {
                console.warn(`    [WARN] git branch -d ${branch} failed: ${del.stderr.trim()}`);
            }
        }
    }
}

function main() {
    console.log(`[cleanup-release] Mode: ${apply ? 'APPLY (destructive)' : 'DRY-RUN (no changes)'}`);
    if (doTarget) cleanTarget();
    if (doWorktrees) cleanWorktrees();
    if (doBranches) cleanBranches();
    if (!apply) {
        console.log('\nDry-run complete. Re-run with --apply to execute.');
    }
}

main();
