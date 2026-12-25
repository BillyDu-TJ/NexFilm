(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.NexFilmExport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const TOKENS = ['{Roll}', '{Camera}', '{Film}', '{Date}', '{Original}', '{Seq}'];
    const DEFAULT_NAMING_TEMPLATE = '{Roll}_{Seq}';
    const NAMING_PRESETS = [
        { id: 'roll_seq', template: '{Roll}_{Seq}' },
        { id: 'original_seq', template: '{Original}_{Seq}' },
        { id: 'roll_original_seq', template: '{Roll}_{Original}_{Seq}' },
        { id: 'date_roll_seq', template: '{Date}_{Roll}_{Seq}' },
        { id: 'custom', template: null },
    ];
    const MISSING_SEGMENT = '\u001f';
    const INVALID_FILENAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;
    const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

    function findNamingPreset(presetId) {
        return NAMING_PRESETS.find(preset => preset.id === presetId) || null;
    }

    function resolveNamingTemplate(presetId, customTemplate) {
        const preset = findNamingPreset(presetId);
        if (!preset) return DEFAULT_NAMING_TEMPLATE;
        if (preset.id === 'custom') {
            return typeof customTemplate === 'string' ? customTemplate : DEFAULT_NAMING_TEMPLATE;
        }
        return preset.template;
    }

    function normalizeNamingPreferences(saved = {}) {
        const preferences = saved && typeof saved === 'object' ? saved : {};
        const requested = findNamingPreset(preferences.namingPreset);
        if (requested && requested.id !== 'custom') {
            return {
                namingPreset: requested.id,
                customNamingTemplate: typeof preferences.customNamingTemplate === 'string'
                    ? preferences.customNamingTemplate
                    : DEFAULT_NAMING_TEMPLATE,
                namingTemplate: requested.template,
            };
        }
        if (requested) {
            const customNamingTemplate = typeof preferences.customNamingTemplate === 'string'
                ? preferences.customNamingTemplate
                : typeof preferences.namingTemplate === 'string'
                    ? preferences.namingTemplate
                    : DEFAULT_NAMING_TEMPLATE;
            return {
                namingPreset: 'custom',
                customNamingTemplate,
                namingTemplate: customNamingTemplate,
            };
        }
        const legacyTemplate = typeof preferences.namingTemplate === 'string'
            ? preferences.namingTemplate
            : DEFAULT_NAMING_TEMPLATE;
        const matched = NAMING_PRESETS.find(preset => preset.template !== null && preset.template === legacyTemplate);
        if (matched) {
            return {
                namingPreset: matched.id,
                customNamingTemplate: DEFAULT_NAMING_TEMPLATE,
                namingTemplate: matched.template,
            };
        }
        return {
            namingPreset: 'custom',
            customNamingTemplate: legacyTemplate,
            namingTemplate: legacyTemplate,
        };
    }

    function isExportSeparator(character) {
        return character === '_' || character === '-' || /\s/.test(character);
    }

    function omitMissingSegments(value) {
        let collapsed = '';
        let previousMissing = false;
        for (const character of String(value)) {
            if (character === MISSING_SEGMENT) {
                if (!previousMissing) collapsed += character;
                previousMissing = true;
            } else {
                collapsed += character;
                previousMissing = false;
            }
        }
        const characters = Array.from(collapsed);
        let start = 0;
        while (start < characters.length && characters[start] === MISSING_SEGMENT) {
            start += 1;
            while (start < characters.length && isExportSeparator(characters[start])) start += 1;
        }
        const result = [];
        for (let index = start; index < characters.length; index += 1) {
            const character = characters[index];
            if (character === MISSING_SEGMENT) {
                while (result.length && isExportSeparator(result[result.length - 1])) result.pop();
                continue;
            }
            result.push(character);
        }
        return result.join('');
    }

    function sanitizeFileStem(value) {
        let stem = String(value || '')
            .replace(INVALID_FILENAME_CHARS, '_')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/[. ]+$/g, '');
        if (!stem) stem = 'Export';
        if (WINDOWS_RESERVED_NAMES.test(stem)) stem = '_' + stem;
        return Array.from(stem).slice(0, 180).join('');
    }

    function formatExportTemplate(template, metadata = {}) {
        const replacements = {
            '{Roll}': metadata.roll || '',
            '{Camera}': metadata.camera || '',
            '{Film}': metadata.film || '',
            '{Date}': metadata.date || '',
            '{Original}': metadata.original || '',
            '{Seq}': metadata.seq || '001',
        };
        let result = String(template || '');
        for (const token of TOKENS) {
            const value = String(replacements[token]).trim();
            result = result.split(token).join(value || MISSING_SEGMENT);
        }
        return sanitizeFileStem(omitMissingSegments(result));
    }

    function findUnknownTokens(template) {
        return [...String(template || '').matchAll(/\{[^{}]+\}/g)]
            .map(match => match[0])
            .filter(token => !TOKENS.includes(token));
    }

    function validateExportSettings(settings) {
        if (!String(settings.namingTemplate || '').trim()) {
            return 'Enter a filename template.';
        }
        const unknownTokens = findUnknownTokens(settings.namingTemplate);
        if (unknownTokens.length) return 'Unknown filename token: ' + unknownTokens[0];
        if (settings.resizeMode === 'long_edge') {
            const edge = Number(settings.longEdge);
            if (!Number.isInteger(edge) || edge < 256 || edge > 32768) {
                return 'Long edge must be between 256 and 32768 pixels.';
            }
        }
        if ((settings.format === undefined || settings.format === 'jpeg')
            && settings.quality !== undefined) {
            const quality = Number(settings.quality);
            if (settings.quality === null
                || !Number.isInteger(quality)
                || quality < 40
                || quality > 100) {
                return 'JPEG quality must be between 40 and 100.';
            }
        }
        return null;
    }

    function describeResize(settings) {
        if (settings.resizeMode !== 'long_edge') return 'Original dimensions';
        return settings.longEdge + ' px long edge' + (settings.allowUpscale ? ', enlargement allowed' : '');
    }

    function createExportInvokeArgs(exportIds, outputDir, settings) {
        return {
            exportIds: Array.from(exportIds || []),
            outputDir,
            format: settings.format,
            colorSpace: settings.colorSpace,
            resizeMode: settings.resizeMode,
            longEdge: Number(settings.longEdge),
            allowUpscale: Boolean(settings.allowUpscale),
            sharpening: settings.sharpening,
            namingTemplate: settings.namingTemplate,
            conflictPolicy: settings.conflictPolicy,
            quality: Number(settings.quality),
            writeExif: Boolean(settings.writeExif),
        };
    }

    return {
        TOKENS,
        NAMING_PRESETS,
        createExportInvokeArgs,
        describeResize,
        findUnknownTokens,
        formatExportTemplate,
        normalizeNamingPreferences,
        resolveNamingTemplate,
        sanitizeFileStem,
        validateExportSettings,
    };
});
