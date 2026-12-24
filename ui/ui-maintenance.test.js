const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const i18nSource = fs.readFileSync(path.join(__dirname, 'i18n.js'), 'utf8');
const referenceCss = fs.readFileSync(path.join(__dirname, 'reference.css'), 'utf8');
const styleCss = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');

function toolbarButtonMarkup(source, id) {
    const idIndex = source.indexOf(`id="${id}"`);
    assert.ok(idIndex >= 0, `missing toolbar button #${id}`);
    const start = source.lastIndexOf('<button', idIndex);
    const end = source.indexOf('</button>', idIndex);
    assert.ok(start >= 0 && end > start, `invalid toolbar button markup #${id}`);
    return source.slice(start, end);
}

function loadI18n(locale) {
    const context = {
        localStorage: {
            getItem: key => key === 'nexfilm-language' ? locale : null,
            setItem() {},
        },
        document: {
            readyState: 'loading',
            addEventListener() {},
        },
        window: {},
    };
    vm.createContext(context);
    vm.runInContext(i18nSource, context);
    return context.window.NexFilmI18n;
}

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
        const toolbarButtons = [
            ['btn-rotate-left', 'develop.rotateLeftLabel', 'develop.rotateLeft', 'Rotate Left'],
            ['btn-rotate-right', 'develop.rotateRightLabel', 'develop.rotateRight', 'Rotate Right'],
            ['btn-flip-h', 'develop.flipHorizontalLabel', 'develop.flipHorizontal', 'Flip H'],
            ['btn-flip-v', 'develop.flipVerticalLabel', 'develop.flipVertical', 'Flip V'],
            ['btn-dust', 'develop.dustLabel', 'develop.dust', 'Dust'],
        ];
        for (const [id, labelKey, fullKey, label] of toolbarButtons) {
            const button = toolbarButtonMarkup(html, id);
            assert.ok(
                button.includes(`<span data-i18n="${labelKey}">${label}</span>`),
                `#${id} must use the short toolbar label ${labelKey}`
            );
            assert.ok(
                button.includes(`data-i18n-title="${fullKey}"`),
                `#${id} title must keep the full ${fullKey} key`
            );
            assert.ok(
                button.includes(`data-i18n-aria-label="${fullKey}"`),
                `#${id} aria-label must keep the full ${fullKey} key`
            );
        }

        const enI18n = loadI18n('en');
        const zhI18n = loadI18n('zh-CN');
        const labelEntries = [
            ['develop.rotateLeftLabel', 'Rotate Left', '逆时针旋转'],
            ['develop.rotateRightLabel', 'Rotate Right', '顺时针旋转'],
            ['develop.flipHorizontalLabel', 'Flip H', '水平翻转'],
            ['develop.flipVerticalLabel', 'Flip V', '垂直翻转'],
            ['develop.dustLabel', 'Dust', '除尘'],
        ];
        for (const [key, enText, zhText] of labelEntries) {
            assert.equal(enI18n.t(key), enText, `missing English label ${key}`);
            assert.equal(zhI18n.t(key), zhText, `missing Chinese label ${key}`);
        }

        const fullEntries = [
            ['develop.rotateLeft', 'Rotate Counterclockwise', '逆时针旋转'],
            ['develop.rotateRight', 'Rotate Clockwise', '顺时针旋转'],
            ['develop.flipHorizontal', 'Flip Horizontal', '水平翻转'],
            ['develop.flipVertical', 'Flip Vertical', '垂直翻转'],
            ['develop.dust', 'Dust & Scratch', '除尘'],
        ];
        for (const [key, enText, zhText] of fullEntries) {
            assert.equal(enI18n.t(key), enText, `full label ${key} changed`);
            assert.equal(zhI18n.t(key), zhText, `full Chinese label ${key} changed`);
        }
        assert.equal(enI18n.translateLegacy('Rotate Left'), 'Rotate Left');
        assert.equal(enI18n.translateLegacy('Rotate Right'), 'Rotate Right');

        const compactToolbar = referenceCss.match(
            /@media\s*\(min-width:\s*1101px\)\s*and\s*\(max-width:\s*1500px\)\s*\{([\s\S]*?)\n\}/
        );
        assert.ok(compactToolbar, 'reference.css must own the 1101px-1500px toolbar rules');
        assert.ok(
            compactToolbar[1].includes('#view-develop > div:first-child > div:first-child')
            && compactToolbar[1].includes('#view-develop .transform-tools')
            && compactToolbar[1].includes('#view-develop .toolbar-btn')
            && compactToolbar[1].includes('#view-develop .crop-tools > .toolbar-btn')
            && compactToolbar[1].includes('padding-inline')
            && compactToolbar[1].includes('font-size'),
            'the compact toolbar breakpoint must tighten padding, gap and font size'
        );

        const disabledToolbarRule = referenceCss.match(/\.toolbar-btn:disabled\s*\{([^}]*)\}/s);
        assert.ok(disabledToolbarRule, 'reference.css must style disabled toolbar buttons');
        assert.match(disabledToolbarRule[1], /opacity:\s*\.42\s*!important/);
        assert.match(disabledToolbarRule[1], /cursor:\s*not-allowed\s*!important/);
        assert.ok(
            !/\.toolbar-btn:disabled\s*\{[^}]*opacity:\s*1(?:\.0)?\s*!important/s.test(styleCss),
            'style.css must not lock disabled toolbar buttons to full opacity'
        );
    }

    {
        const frozenLibraryCardRule =
            /#library-grid\s+\.library-item[^{}]*\{[^}]*animation:\s*none\s*!important\s*;[^}]*transform:\s*none\s*!important\s*;[^}]*\}/;
        assert.match(
            styleCss,
            frozenLibraryCardRule,
            'style.css must disable animation and transforms on #library-grid .library-item'
        );
        assert.match(
            referenceCss,
            frozenLibraryCardRule,
            'reference.css must keep animation and transforms disabled on #library-grid .library-item'
        );

        assert.match(
            styleCss,
            /@keyframes\s+nexfilm-item-in\s*\{/,
            'style.css must keep the shared nexfilm-item-in keyframes'
        );
        assert.match(
            styleCss,
            /\.library-item\s*\{[^}]*animation:\s*nexfilm-item-in\b/,
            'generic .library-item animation must remain available to the history grid'
        );
        assert.doesNotMatch(
            styleCss,
            /#history-internal-grid\s+\.library-item[^{}]*\{[^}]*animation:\s*none\s*!important/,
            'history grid library items must retain their entrance animation'
        );

        for (const selector of ['.roll-row', '.film-item']) {
            const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const rules = [
                ...styleCss.matchAll(new RegExp(`${escapedSelector}\\s*\\{([^}]*)\\}`, 'g')),
            ];
            assert.ok(
                rules.some(match => /animation:\s*nexfilm-item-in\b/.test(match[1])),
                `${selector} must retain its nexfilm-item-in animation`
            );
        }

        const hoverOutlineRule = referenceCss.match(/\.library-item:hover\s*\{([^}]*)\}/);
        assert.ok(hoverOutlineRule, 'reference.css must keep the library card hover outline rule');
        assert.match(
            hoverOutlineRule[1],
            /outline:\s*1px\s+solid\s+var\(--ui-muted\)\s*!important/,
            'hover styling must keep its visible outline'
        );
        const selectedOutlineRule = referenceCss.match(/\.library-item\.selected\s*\{([^}]*)\}/);
        assert.ok(selectedOutlineRule, 'reference.css must keep the library card selected outline rule');
        assert.match(
            selectedOutlineRule[1],
            /outline:\s*3px\s+solid\s+var\(--ui-brand\)\s*!important/,
            'selected library cards must keep their high-contrast outline'
        );

        const eyedropperActiveRule = referenceCss.match(
            /#develop-inspector\s+#btn-wb-eyedropper\.is-active\s*\{([^}]*)\}/
        );
        assert.ok(
            eyedropperActiveRule,
            'reference.css must define the white-balance eyedropper active state'
        );
        assert.match(
            eyedropperActiveRule[1],
            /background:\s*var\(--ui-surface-soft\)\s*!important/,
            'active eyedropper must use the themed soft surface background'
        );
        assert.match(
            eyedropperActiveRule[1],
            /color:\s*var\(--ui-brand\)\s*!important/,
            'active eyedropper must use the themed brand color'
        );
    }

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
