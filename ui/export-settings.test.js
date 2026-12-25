const assert = require('node:assert/strict');
const {
    NAMING_PRESETS,
    createExportInvokeArgs,
    describeResize,
    findUnknownTokens,
    formatExportTemplate,
    normalizeNamingPreferences,
    resolveNamingTemplate,
    sanitizeFileStem,
    validateExportSettings,
} = require('./export-settings.js');

assert.equal(sanitizeFileStem('  Roll: 01 / frame*  '), 'Roll_ 01 _ frame_');
assert.equal(sanitizeFileStem('CON'), '_CON');
assert.equal(sanitizeFileStem('...'), 'Export');
assert.equal(
    formatExportTemplate('{Date}_{Roll}_{Original}_{Seq}', {
        date: '2026-08-01', roll: 'R:01', original: 'DSC/001', seq: '007',
    }),
    '2026-08-01_R_01_DSC_001_007'
);
assert.equal(
    formatExportTemplate('{Date}_{Roll}_{Seq}', { roll: 'Kodak Gold200', seq: '001' }),
    'Kodak Gold200_001'
);
assert.equal(
    formatExportTemplate('{Date}_{Roll}_{Seq}', { date: '2026-08-01', seq: '007' }),
    '2026-08-01_007'
);
assert.equal(
    formatExportTemplate('{Roll}_{Original}_{Seq}', { original: 'DSC_1024', seq: '003' }),
    'DSC_1024_003'
);
assert.equal(
    formatExportTemplate('photo_{Date}_{Seq}', { seq: '002' }),
    'photo_002'
);
assert.equal(formatExportTemplate('{Date}_{Roll}_{Seq}', { seq: '004' }), '004');

assert.deepEqual(
    NAMING_PRESETS.map(preset => preset.id),
    ['roll_seq', 'original_seq', 'roll_original_seq', 'date_roll_seq', 'custom']
);
assert.equal(resolveNamingTemplate('roll_seq', 'ignored'), '{Roll}_{Seq}');
assert.equal(resolveNamingTemplate('date_roll_seq', 'ignored'), '{Date}_{Roll}_{Seq}');
assert.equal(resolveNamingTemplate('custom', 'scan_{Original}'), 'scan_{Original}');
assert.equal(resolveNamingTemplate('custom', ''), '');
assert.deepEqual(normalizeNamingPreferences({ namingTemplate: '{Roll}_{Seq}' }), {
    namingPreset: 'roll_seq',
    customNamingTemplate: '{Roll}_{Seq}',
    namingTemplate: '{Roll}_{Seq}',
});
assert.deepEqual(normalizeNamingPreferences({ namingTemplate: '{Original}_{Seq}' }), {
    namingPreset: 'original_seq',
    customNamingTemplate: '{Roll}_{Seq}',
    namingTemplate: '{Original}_{Seq}',
});
assert.deepEqual(normalizeNamingPreferences({ namingTemplate: 'archive_{Roll}_{Seq}' }), {
    namingPreset: 'custom',
    customNamingTemplate: 'archive_{Roll}_{Seq}',
    namingTemplate: 'archive_{Roll}_{Seq}',
});
assert.deepEqual(normalizeNamingPreferences({ namingPreset: 'custom', customNamingTemplate: '', namingTemplate: '{Roll}_{Seq}' }), {
    namingPreset: 'custom',
    customNamingTemplate: '',
    namingTemplate: '',
});
assert.deepEqual(normalizeNamingPreferences({ namingPreset: 'date_roll_seq', customNamingTemplate: 'mine_{Seq}', namingTemplate: 'ignored' }), {
    namingPreset: 'date_roll_seq',
    customNamingTemplate: 'mine_{Seq}',
    namingTemplate: '{Date}_{Roll}_{Seq}',
});
assert.deepEqual(findUnknownTokens('{Roll}_{Unknown}_{Other}'), ['{Unknown}', '{Other}']);
assert.equal(validateExportSettings({ namingTemplate: '', resizeMode: 'original' }), 'Enter a filename template.');
assert.match(
    validateExportSettings({ namingTemplate: '{Roll}', resizeMode: 'long_edge', longEdge: 64 }),
    /between 256 and 32768/
);
assert.equal(validateExportSettings({ namingTemplate: '{Roll}_{Seq}', resizeMode: 'long_edge', longEdge: 4096 }), null);
assert.match(
    validateExportSettings({
        namingTemplate: '{Roll}', resizeMode: 'long_edge', longEdge: 0, quality: 92,
    }),
    /between 256 and 32768/
);
assert.match(
    validateExportSettings({ namingTemplate: '{Roll}', resizeMode: 'original', quality: 0 }),
    /between 40 and 100/
);
assert.equal(
    validateExportSettings({ namingTemplate: '{Roll}', resizeMode: 'original', quality: null }),
    'JPEG quality must be between 40 and 100.'
);
for (const format of ['png', 'tiff16', 'tiff16_linear', 'dng', 'dng_linear']) {
    assert.equal(
        validateExportSettings({
            format, namingTemplate: '{Roll}', resizeMode: 'original', quality: null,
        }),
        null,
        `${format} export must ignore a cleared JPEG quality field`
    );
}
assert.equal(describeResize({ resizeMode: 'original' }), 'Original dimensions');
assert.equal(describeResize({ resizeMode: 'long_edge', longEdge: 2048, allowUpscale: true }), '2048 px long edge, enlargement allowed');

const invokeArgs = createExportInvokeArgs(['image-1'], 'C:\\Exports', {
    format: 'jpeg', colorSpace: 'srgb', resizeMode: 'long_edge', longEdge: '2048',
    allowUpscale: false, sharpening: 'standard', namingTemplate: '{Roll}_{Seq}',
    conflictPolicy: 'unique', quality: '92', writeExif: true,
});
assert.deepEqual(invokeArgs, {
    exportIds: ['image-1'],
    outputDir: 'C:\\Exports',
    format: 'jpeg',
    colorSpace: 'srgb',
    resizeMode: 'long_edge',
    longEdge: 2048,
    allowUpscale: false,
    sharpening: 'standard',
    namingTemplate: '{Roll}_{Seq}',
    conflictPolicy: 'unique',
    quality: 92,
    writeExif: true,
});
assert.ok(!Object.hasOwn(invokeArgs, 'export_ids'), 'Tauri arguments must use camelCase');

console.log('Export settings contract verified.');
