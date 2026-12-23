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

const polaritySource = extract(
    'async function applyLibraryPolarity(polarity)',
    "libraryGrid?.addEventListener('contextmenu'"
);
const availabilitySource = extract(
    'function dustInteractionReady()',
    'function setDustMode(enabled)'
);

(async () => {
    {
        const renderCalls = [];
        const context = {
            libraryContextSelection: ['frame-1', 'frame-2'],
            closeLibraryContextMenu() {},
            invoke: async (command, args) => {
                assert.equal(command, 'set_frames_film_polarity');
                assert.equal(args.polarity, 'positive');
                return args.frameIds.map(id => ({ id, inversion_enabled: false }));
            },
            upsertLibraryItem() {},
            rememberItem() {},
            liveThumbnailById: new Map([
                ['frame-1', 'old-positive-1'],
                ['frame-2', 'old-positive-2'],
                ['frame-3', 'keep'],
            ]),
            activeId: null,
            currentImageRequestToken: 1,
            renderLibraryAndFilmstrip: async skipFetch => {
                renderCalls.push(skipFetch);
            },
            showToast() {},
            i18nText: key => key,
        };
        vm.createContext(context);
        vm.runInContext(polaritySource, context);
        await context.applyLibraryPolarity('positive');
        assert.equal(context.liveThumbnailById.has('frame-1'), false);
        assert.equal(context.liveThumbnailById.has('frame-2'), false);
        assert.equal(context.liveThumbnailById.get('frame-3'), 'keep');
        assert.deepEqual(renderCalls, [true]);
    }

    {
        const button = {
            disabled: false,
            title: '',
            attributes: {},
            setAttribute(name, value) {
                this.attributes[name] = value;
            },
        };
        const context = {
            activeId: 'frame-1',
            activeProxyIsFull: true,
            activeFrameKeepsRollAnchorNegative: false,
            proxyWidth: 1024,
            proxyHeight: 683,
            btnDust: button,
            isDustMode: false,
            i18nText: key => key === 'develop.dust' ? 'Dust & Scratch' : 'Proxy pending',
        };
        vm.createContext(context);
        vm.runInContext(availabilitySource, context);
        assert.equal(context.updateDustModeAvailability(), true);
        assert.equal(button.disabled, false);
        assert.equal(button.title, 'Dust & Scratch');
        assert.equal(button.attributes['aria-label'], 'Dust & Scratch');
    }

    console.log('UI maintenance regression tests passed.');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
