(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.NexFilmSettingsCopy = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const SETTING_FIELDS = {
        filmMode: { params: ['film_mode'] },
        filmBase: {
            params: ['inversion_enabled'],
            extra: ['base_density', 'base_color', 'base_source', 'invert_active']
        },
        densityLimits: {
            params: ['d_min', 'd_max', 'd_min_offset', 'd_max_offset', 'positive_preprocess']
        },
        printerRed: { params: ['exp_r'] },
        printerGreen: { params: ['exp_g'] },
        printerBlue: { params: ['exp_b'] },
        temperature: { params: ['temperature'] },
        tint: { params: ['tint'] },
        exposure: { params: ['exposure'] },
        gamma: { params: ['gamma'] },
        contrast: { params: ['contrast'] },
        highlights: { params: ['highlights'] },
        shadows: { params: ['shadows'] },
        saturation: { params: ['saturation'] },
        curve: { params: ['curve_rgb', 'curve_red', 'curve_green', 'curve_blue'] },
        sharpen: {
            params: [
                'sharpening_amount', 'sharpening_radius',
                'sharpening_detail', 'sharpening_masking'
            ]
        },
        texture: { params: ['texture'] },
        clarity: { params: ['clarity'] },
        dehaze: { params: ['dehaze'] },
        lut: {
            params: [
                'lut_path', 'lut_id', 'lut_domain',
                'print_paper_tint', 'print_contrast'
            ]
        },
        lutOpacity: { params: ['lut_opacity'] },
        sprocketPoint: {
            params: ['sprocket_uv', 'sprocket_target_color', 'sprocket_target_color_version']
        },
        sprocketTolerance: { params: ['sprocket_tolerance'] },
        sprocketFeather: { params: ['sprocket_feather'] },
        workingSpace: { params: ['working_colorspace'] },
        crop: { geom: ['crop_rect', 'calibration_points', 'calibration_confirmed'] },
        rotateFlip: { geom: ['flip_h', 'flip_v', 'rotate_90_count'] },
        perspective: {
            geom: [
                'angle', 'perspective_vertical', 'perspective_horizontal',
                'perspective_aspect', 'lens_distortion', 'perspective_scale', 'constrain_crop'
            ]
        }
    };

    const LEGACY_GROUPS = {
        crop: ['crop'],
        transform: ['rotateFlip', 'perspective'],
        sprocket: ['sprocketPoint', 'sprocketTolerance', 'sprocketFeather'],
        edit: Object.keys(SETTING_FIELDS).filter(key => ![
            'crop', 'rotateFlip', 'perspective',
            'sprocketPoint', 'sprocketTolerance', 'sprocketFeather'
        ].includes(key))
    };

    function cloneSettingsValue(value) {
        return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    }

    function mergeSelectedKeys(target, source, keys) {
        keys.forEach(key => {
            if (source?.[key] !== undefined) target[key] = cloneSettingsValue(source[key]);
        });
    }

    function normalizedSprocketTargetColor(value) {
        if ((!Array.isArray(value) && !ArrayBuffer.isView(value)) || value.length < 3) {
            return null;
        }
        const components = Array.from(value);
        if (!components.every(component => Number.isFinite(Number(component)))) {
            return null;
        }
        return components.map(Number);
    }

    function copySprocketPointParams(target, source) {
        const targetColor = normalizedSprocketTargetColor(source?.sprocket_target_color);
        target.sprocket_target_color = targetColor;
        target.sprocket_target_color_version = targetColor
            ? (source?.sprocket_target_color_version ?? null)
            : null;
    }

    function mergeSprocketPointParams(target, source) {
        const hasTargetColor = Object.prototype.hasOwnProperty.call(
            source || {},
            'sprocket_target_color'
        );
        const hasVersion = Object.prototype.hasOwnProperty.call(
            source || {},
            'sprocket_target_color_version'
        );
        if (!hasTargetColor) {
            // A version without its sample would reintroduce the retired-v1
            // migration on an unrelated target colour.
            if (hasVersion) delete target.sprocket_target_color_version;
            return;
        }
        const targetColor = normalizedSprocketTargetColor(source.sprocket_target_color);
        if (!targetColor) {
            target.sprocket_target_color = null;
            target.sprocket_target_color_version = null;
            return;
        }
        target.sprocket_target_color = targetColor;
        target.sprocket_target_color_version = hasVersion
            ? (source.sprocket_target_color_version ?? null)
            : null;
    }

    function normalizeSettings(settings) {
        const expanded = (settings || []).flatMap(setting => LEGACY_GROUPS[setting] || [setting]);
        return Array.from(new Set(expanded)).filter(setting => SETTING_FIELDS[setting]);
    }

    function createCopyPayload(params, geom, settings, extra = {}) {
        const selectedSettings = normalizeSettings(settings);
        if (selectedSettings.length === 0) throw new Error('At least one setting is required.');
        const sourcePolarity = extra?.film_polarity || params?.film_polarity || 'negative';

        const selectedParams = {};
        const selectedGeom = {};
        const selectedExtra = {};
        selectedSettings.forEach(setting => {
            const fields = SETTING_FIELDS[setting];
            mergeSelectedKeys(selectedParams, params, fields.params || []);
            mergeSelectedKeys(selectedGeom, geom, fields.geom || []);
            mergeSelectedKeys(selectedExtra, extra, fields.extra || []);
        });
        if (selectedSettings.includes('sprocketPoint')) {
            copySprocketPointParams(selectedParams, params);
        }

        const result = {
            settings: selectedSettings,
            params: selectedParams,
            geom: selectedGeom,
            extra: {
                ...selectedExtra,
                film_polarity: sourcePolarity
            }
        };
        return result;
    }

    function mergeCopyPayload(params, geom, payload, extra = {}) {
        const nextParams = cloneSettingsValue(params);
        const nextGeom = cloneSettingsValue(geom);
        const nextExtra = cloneSettingsValue(extra) || {};
        let selectedSettings = normalizeSettings(payload?.settings || payload?.modules);
        const sourcePolarity = payload?.extra?.film_polarity
            || payload?.params?.film_polarity
            || 'negative';
        const targetPolarity = nextParams.film_polarity || 'negative';
        const polarityMismatch = sourcePolarity !== targetPolarity;
        if (polarityMismatch) {
            selectedSettings = selectedSettings.filter(
                setting => setting !== 'filmBase' && setting !== 'densityLimits'
            );
        }

        selectedSettings.forEach(setting => {
            const fields = SETTING_FIELDS[setting];
            mergeSelectedKeys(nextParams, payload?.params, fields.params || []);
            mergeSelectedKeys(nextGeom, payload?.geom, fields.geom || []);
            mergeSelectedKeys(nextExtra, payload?.extra, fields.extra || []);
        });
        if (selectedSettings.includes('sprocketPoint')) {
            mergeSprocketPointParams(nextParams, payload?.params);
        }
        if (targetPolarity === 'positive') {
            nextParams.inversion_enabled = false;
        }

        const result = { params: nextParams, geom: nextGeom, extra: nextExtra };
        if (polarityMismatch) {
            result.warnings = ['film_polarity_mismatch'];
        }
        return result;
    }

    return { cloneSettingsValue, createCopyPayload, mergeCopyPayload, normalizeSettings };
});
