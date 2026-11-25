const assert = require('node:assert/strict');
const { updateRangeSelection, getViewSelectableIds } = require('./selection.js');

const order = ['a', 'b', 'c', 'd', 'e'];

let result = updateRangeSelection({
    orderedIds: order, selectedIds: [], anchorId: null, targetId: 'b', shiftKey: false, additive: false
});
assert.deepEqual(result, { selectedIds: ['b'], anchorId: 'b' });

result = updateRangeSelection({
    orderedIds: order, selectedIds: result.selectedIds, anchorId: result.anchorId, targetId: 'e', shiftKey: true, additive: false
});
assert.deepEqual(result, { selectedIds: ['b', 'c', 'd', 'e'], anchorId: 'b' });

result = updateRangeSelection({
    orderedIds: order, selectedIds: ['a'], anchorId: 'b', targetId: 'd', shiftKey: true, additive: true
});
assert.deepEqual(result, { selectedIds: ['a', 'b', 'c', 'd'], anchorId: 'b' });

result = updateRangeSelection({
    orderedIds: order, selectedIds: ['a', 'c'], anchorId: 'c', targetId: 'c', shiftKey: false, additive: true
});
assert.deepEqual(result, { selectedIds: ['a'], anchorId: 'c' });

result = updateRangeSelection({
    orderedIds: order, selectedIds: ['a'], anchorId: 'missing', targetId: 'd', shiftKey: true, additive: false
});
assert.deepEqual(result, { selectedIds: ['d'], anchorId: 'd' });

const historySelectable = getViewSelectableIds({
    currentView: 'history',
    historyRollId: 'roll-history',
    libraryItemIds: ['library-only'],
    historyItemIds: ['history-a', 'history-b'],
});
assert.deepEqual([...historySelectable], ['history-a', 'history-b']);
assert.equal(historySelectable.has('library-only'), false);

const developSelectable = getViewSelectableIds({
    currentView: 'develop',
    developFilmstripItemIds: ['frame-a', 'frame-b', 'frame-c'],
    activeId: 'frame-active',
});
assert.deepEqual(
    [...developSelectable],
    ['frame-a', 'frame-b', 'frame-c', 'frame-active']
);

const crossViewSelectable = getViewSelectableIds({
    currentView: 'library',
    libraryItemIds: ['library-a'],
});
assert.equal(crossViewSelectable.has('history-a'), false);
assert.deepEqual([...crossViewSelectable], ['library-a']);

assert.equal(getViewSelectableIds({
    currentView: 'history',
    historyRollId: null,
    historyItemIds: ['history-a'],
}).size, 0);
assert.equal(getViewSelectableIds({
    currentView: 'calibration',
    historyRollId: 'roll-history',
    historyItemIds: ['history-a'],
    developFilmstripItemIds: ['frame-a'],
}).size, 0);

console.log('Selection module tests passed.');
