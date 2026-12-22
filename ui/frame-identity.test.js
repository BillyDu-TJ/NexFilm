const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');

function extract(startMarker, endMarker) {
    const start = main.indexOf(startMarker);
    const end = main.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start, `missing source range ${startMarker}`);
    return main.slice(start, end);
}

const helpersSource = extract('function normalizePath(path)', 'function rememberItem(item)');
const forgetSource = extract('function forgetImageItems(targets)', 'function upsertLibraryItem(item)');
const prewarmSource = extract('function getProxyPrewarmOrder()', 'function queueAdjacentProxyPrewarm(id)');
const badgeSource = extract('function appendCalibrationFrameBadge(container, item)', 'function uniqueImportPaths(paths)');

const subframes = Array.from({ length: 12 }, (_, index) => ({
    id: `subframe-${index + 1}`,
    roll_id: 'strip-roll',
    file_path: 'scans/003.fff',
}));

{
    const context = {
        allLibraryItems: subframes.map(item => ({ ...item })),
        itemIndex: new Map(subframes.map(item => [item.id, { ...item }])),
        liveThumbnailById: new Map(),
        imageStates: new Map(),
        proxyCache: new Map(),
        readyProxyIds: new Set(),
        proxyAnalyzedBaseIds: new Set(),
        proxyPreparePromises: new Map(),
        proxyDisplayPromises: new Map(),
        undoStacks: {},
        redoStacks: {},
        selectedLibraryIds: new Set(['subframe-1']),
        currentImportSessionPaths: ['scans/003.fff'],
        activeImportViewPaths: ['scans/003.fff'],
    };
    vm.createContext(context);
    vm.runInContext(helpersSource + '\n' + forgetSource, context);
    const removed = context.forgetImageItems([{
        id: 'subframe-1',
        roll_id: 'strip-roll',
        file_path: 'scans/003.fff',
    }]);
    assert.deepEqual([...removed], ['subframe-1']);
    assert.equal(context.allLibraryItems.length, 11);
    assert.equal(context.itemIndex.size, 11);
    assert.deepEqual(context.activeImportViewPaths, ['scans/003.fff']);
    assert.deepEqual(context.currentImportSessionPaths, ['scans/003.fff']);
    assert.ok(
        context.allLibraryItems.every(item => item.id !== 'subframe-1'),
        'only the deleted sibling is removed'
    );
}

{
    const context = {
        document: { querySelectorAll: () => [] },
        allLibraryItems: subframes.map(item => ({ ...item })),
        activeImportViewPaths: ['scans/003.fff'],
        currentImportSessionPaths: ['scans/003.fff'],
        currentRollViewId: null,
        isRollEditing: false,
        allRolls: [],
    };
    vm.createContext(context);
    vm.runInContext(helpersSource + '\n' + prewarmSource, context);
    const order = context.getProxyPrewarmOrder();
    assert.equal(order.length, 12, 'all 12 sibling subframes must be queued');
    assert.equal(new Set(order).size, 12, 'prewarm order must contain 12 distinct ids');
    assert.deepEqual(order, subframes.map(item => item.id));
}

{
    const ordered = [
        { id: 'subframe-3', roll_id: 'strip-roll', file_path: 'scans/003.fff' },
        { id: 'subframe-1', roll_id: 'strip-roll', file_path: 'scans/003.fff' },
        { id: 'subframe-2', roll_id: 'strip-roll', file_path: 'scans/003.fff' },
    ];
    const context = {
        document: { querySelectorAll: () => [] },
        allLibraryItems: [
            { id: 'subframe-1', roll_id: 'strip-roll', file_path: 'scans/003.fff' },
            { id: 'subframe-2', roll_id: 'strip-roll', file_path: 'scans/003.fff' },
            { id: 'subframe-3', roll_id: 'strip-roll', file_path: 'scans/003.fff' },
        ],
        activeImportViewPaths: null,
        currentImportSessionPaths: null,
        currentRollViewId: 'strip-roll',
        isRollEditing: true,
        allRolls: [{
            roll_id: 'strip-roll',
            image_paths: ['scans/003.fff', 'scans/003.fff', 'scans/003.fff'],
            frame_ids: ['subframe-3', 'subframe-1', 'subframe-2'],
        }],
    };
    vm.createContext(context);
    vm.runInContext(helpersSource + '\n' + prewarmSource, context);
    assert.deepEqual(context.getProxyPrewarmOrder(), ordered.map(item => item.id));
}

{
    const siblings = [
        { id: 'subframe-1', roll_id: 'strip-roll', file_path: 'scans/003.fff' },
        { id: 'subframe-2', roll_id: 'strip-roll', file_path: 'scans/003.fff' },
    ];
    const appended = [];
    const context = {
        allRolls: [{
            roll_id: 'strip-roll',
            density_anchors: {
                sampled_frame_ids: ['subframe-1'],
                sampled_frame_paths: ['scans/003.fff'],
            },
        }],
        normalizePath: value => String(value || '').replace(/\\/g, '/').toLowerCase(),
        i18nText: key => key,
        document: {
            createElement: () => ({ className: '', textContent: '', title: '' }),
        },
    };
    vm.createContext(context);
    vm.runInContext(badgeSource, context);
    for (const item of siblings) {
        context.appendCalibrationFrameBadge({ appendChild: element => appended.push(element) }, item);
    }
    assert.equal(appended.length, 1, 'sampled_frame_ids must isolate sibling subframes');
}

console.log('Frame identity tests passed.');
