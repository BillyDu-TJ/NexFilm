const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
const refreshStart = main.indexOf('const stripSourceRegionFields = [');
const refreshEnd = main.indexOf('window.NexFilmStripWorkbench?.init({', refreshStart);
assert.ok(refreshStart >= 0 && refreshEnd > refreshStart, 'strip refresh helpers are missing');
const refreshSource = main.slice(refreshStart, refreshEnd);

function item(region, overrides = {}) {
    return {
        id: 'frame-1',
        source_region: reg(region),
        embedded_thumbnail_base64: 'embedded-old',
        rendered_thumbnail_base64: 'rendered-old',
        ...overrides,
    };
}

function reg({ x = 0.1, y = 0.1, width = 0.4, height = 0.8, angle = 0, parent = 'strip', index = 1 } = {}) {
    return {
        x,
        y,
        width,
        height,
        angle_degrees: angle,
        parent_frame_id: parent,
        frame_index: index,
    };
}

function createHarness({ prior, next, currentView = 'library' }) {
    const renderCalls = [];
    const resetCalls = [];
    const selectCalls = [];
    const context = {
        allLibraryItems: [prior],
        itemIndex: new Map([[prior.id, { id: prior.id }]]),
        liveThumbnailById: new Map([[prior.id, 'live-thumb']]),
        proxyCache: new Map([[prior.id, { arrayBuffer: 'old' }]]),
        imageStates: new Map([[prior.id, { params: {} }]]),
        readyProxyIds: new Set([prior.id]),
        proxyAnalyzedBaseIds: new Set([prior.id]),
        proxyPreparePromises: new Map([[prior.id, Promise.resolve()]]),
        proxyDisplayPromises: new Map([[prior.id, Promise.resolve()]]),
        undoStacks: { [prior.id]: ['undo'] },
        redoStacks: { [prior.id]: ['redo'] },
        selectedLibraryIds: new Set([prior.id]),
        lastSelectedLibraryId: prior.id,
        lastSelectionScope: 'library',
        activeId: prior.id,
        pendingSelectId: null,
        currentView,
        renderCalls,
        resetCalls,
        selectCalls,
        renderLibraryAndFilmstrip: async (skipFetch) => {
            renderCalls.push(skipFetch);
            if (!skipFetch) context.allLibraryItems = [next];
        },
        resetDevelopViewport: () => {
            resetCalls.push(true);
        },
        selectImage: async (id, options) => {
            selectCalls.push({ id, options });
        },
    };
    vm.createContext(context);
    vm.runInContext(refreshSource, context);
    return context;
}

function assertModifiedCacheCleared(context, id) {
    assert.equal(context.liveThumbnailById.has(id), false);
    assert.equal(context.proxyCache.has(id), false);
    assert.equal(context.imageStates.has(id), false);
    assert.equal(context.readyProxyIds.has(id), false);
    assert.equal(context.proxyAnalyzedBaseIds.has(id), false);
    assert.equal(context.proxyPreparePromises.has(id), false);
    assert.equal(context.proxyDisplayPromises.has(id), false);
    assert.ok(context.itemIndex.has(id), 'itemIndex must remain available');
    assert.deepEqual(context.undoStacks[id], ['undo']);
    assert.deepEqual(context.redoStacks[id], ['redo']);
}

const previous = item(reg());
const changedRegion = item(reg({ x: 0.25, width: 0.3 }));

(async () => {
    {
        const context = createHarness({ prior: previous, next: changedRegion });
        context.allLibraryItems = [changedRegion];
        const change = context.reconcileStripWorkbenchRefresh(
            [previous],
            previous.id,
            new Set([previous.id])
        );
        assert.equal(change.selectionChanged, false);
        assert.equal(change.activeReplacement, null);
        assert.equal(change.activeRegionChanged, true);
        assert.equal(change.modifiedCount, 1);
        assertModifiedCacheCleared(context, previous.id);
    }

    {
        const context = createHarness({ prior: previous, next: changedRegion });
        await context.handleStripWorkbenchChanged();
        assert.deepEqual(context.renderCalls, [false, true]);
        assert.equal(context.resetCalls.length, 0);
        assert.equal(context.selectCalls.length, 0);
        assertModifiedCacheCleared(context, previous.id);
    }

    {
        const context = createHarness({
            prior: previous,
            next: changedRegion,
            currentView: 'develop',
        });
        await context.handleStripWorkbenchChanged();
        assert.deepEqual(context.renderCalls, [false]);
        assert.equal(context.resetCalls.length, 1);
        assert.equal(context.selectCalls.length, 1);
        assert.equal(context.selectCalls[0].id, previous.id);
        assert.equal(context.selectCalls[0].options.force, true);
        assertModifiedCacheCleared(context, previous.id);
    }

    {
        const rotated = item(reg(), { rotate_90_count: 1 });
        const context = createHarness({ prior: previous, next: rotated });
        context.allLibraryItems = [rotated];
        const change = context.reconcileStripWorkbenchRefresh(
            [previous],
            previous.id,
            new Set([previous.id])
        );
        assert.equal(change.modifiedCount, 1);
        assert.equal(change.activeGeometryChanged, true);
        assert.equal(context.imageStates.has(previous.id), false);
        assert.equal(context.liveThumbnailById.has(previous.id), false);
        assert.equal(
            context.proxyCache.has(previous.id),
            true,
            'rotation-only refresh may keep the decoded proxy'
        );
    }

    {
        const rotated = item(reg(), { rotate_90_count: 3 });
        const context = createHarness({
            prior: previous,
            next: rotated,
            currentView: 'develop',
        });
        await context.handleStripWorkbenchChanged();
        assert.deepEqual(context.renderCalls, [false]);
        assert.equal(context.selectCalls.length, 1);
        assert.equal(context.selectCalls[0].id, previous.id);
        assert.equal(context.selectCalls[0].options.force, true);
        assert.equal(context.imageStates.has(previous.id), false);
    }

    {
        const equivalentRotation = item(reg(), { rotate_90_count: 4 });
        const initial = item(reg(), { rotate_90_count: 0 });
        const context = createHarness({ prior: initial, next: equivalentRotation });
        context.allLibraryItems = [equivalentRotation];
        const change = context.reconcileStripWorkbenchRefresh(
            [initial],
            initial.id,
            new Set([initial.id])
        );
        assert.equal(change.modifiedCount, 0);
        assert.equal(context.imageStates.has(initial.id), true);
    }

    console.log('Strip refresh cache invalidation tests passed.');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
