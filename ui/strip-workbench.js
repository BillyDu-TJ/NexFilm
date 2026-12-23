(() => {
    'use strict';

    const invoke = window.__TAURI__?.core?.invoke;
    let options = null;
    let modal = null;
    let canvas = null;
    let ctx = null;
    let strips = [];
    let activeIndex = -1;
    let selectedFrame = -1;
    let zoom = 1;
    let panX = 0;
    let panY = 0;
    let drag = null;
    let spaceHeld = false;
    let batchTiffOutputDir = null;

    const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));
    const t = (key, params) => options?.i18nText?.(key, params) || key;
    const dataUrl = (encoded) => encoded?.startsWith?.('data:')
        ? encoded
        : `data:image/jpeg;base64,${encoded || ''}`;
    const normalizeQuarterTurns = (value) => {
        const turns = Math.trunc(Number(value) || 0);
        return ((turns % 4) + 4) % 4;
    };
    const currentSafeInset = () => clamp(
        Number(document.getElementById('strip-safe-inset')?.value || 0.015) || 0,
        0,
        0.12
    );
    function updateRangeFill(input, rawValue) {
        if (!input?.style) return;
        const fallbackMin = input.id === 'strip-frame-angle' ? -8 : 0;
        const fallbackMax = input.id === 'strip-frame-angle'
            ? 8
            : input.id === 'strip-safe-inset'
                ? 0.12
                : 100;
        const hasMin = input.min !== undefined && input.min !== null && input.min !== '';
        const hasMax = input.max !== undefined && input.max !== null && input.max !== '';
        const minimum = hasMin ? Number(input.min) : fallbackMin;
        const maximum = hasMax ? Number(input.max) : fallbackMax;
        const value = Number(rawValue ?? input.value);
        if (!Number.isFinite(minimum) || !Number.isFinite(maximum)
            || maximum <= minimum || !Number.isFinite(value)) {
            return;
        }
        const percent = `${clamp((value - minimum) / (maximum - minimum) * 100, 0, 100)}%`;
        if (typeof input.style.setProperty === 'function') {
            input.style.setProperty('--val', percent);
        } else {
            input.style['--val'] = percent;
        }
    }
    function initializeBaseRegions(frames, inset) {
        const safeInset = clamp(Number(inset) || 0, 0, 0.12);
        const scale = Math.max(0.05, 1 - 2 * safeInset);
        for (const frame of frames || []) {
            const width = Math.max(1e-6, Number(frame.width) || 0);
            const height = Math.max(1e-6, Number(frame.height) || 0);
            frame.base_region = {
                cx: (Number(frame.x) || 0) + width / 2,
                cy: (Number(frame.y) || 0) + height / 2,
                width: width / scale,
                height: height / scale,
            };
        }
    }
    function syncFrameBaseRegion(frame, inset) {
        if (!frame) return;
        const safeInset = clamp(Number(inset) || 0, 0, 0.12);
        const scale = Math.max(0.05, 1 - 2 * safeInset);
        const width = Math.max(1e-6, Number(frame.width) || 0);
        const height = Math.max(1e-6, Number(frame.height) || 0);
        frame.base_region = {
            cx: (Number(frame.x) || 0) + width / 2,
            cy: (Number(frame.y) || 0) + height / 2,
            width: width / scale,
            height: height / scale,
        };
    }
    function applySafeInsetToFrame(frame, inset) {
        if (!frame) return;
        if (!frame.base_region) {
            syncFrameBaseRegion(frame, inset);
            return;
        }
        const safeInset = clamp(Number(inset) || 0, 0, 0.12);
        const scale = Math.max(0.05, 1 - 2 * safeInset);
        const width = clamp(frame.base_region.width * scale, 0.02, 1);
        const height = clamp(frame.base_region.height * scale, 0.02, 1);
        frame.width = width;
        frame.height = height;
        frame.x = clamp(frame.base_region.cx - width / 2, 0, Math.max(0, 1 - width));
        frame.y = clamp(frame.base_region.cy - height / 2, 0, Math.max(0, 1 - height));
    }
    function applySafeInset(inset) {
        const strip = activeStrip();
        if (!strip) return;
        const safeInset = clamp(Number(inset) || 0, 0, 0.12);
        for (const frame of strip.frames || []) {
            applySafeInsetToFrame(frame, safeInset);
        }
    }
    function canvasPalette() {
        const dark = document.body?.dataset?.theme === 'dark';
        return {
            selectedStroke: '#f4c95d',
            selectedFill: 'rgba(244,201,93,.12)',
            unselectedStroke: dark ? '#4893dd' : '#0a5aa8',
            unselectedFill: dark ? 'rgba(72,147,221,.08)' : 'rgba(10,90,168,.06)',
            selectedBadge: '#f4c95d',
            selectedBadgeText: '#2b2108',
            unselectedBadge: dark ? '#4893dd' : '#0a5aa8',
            unselectedBadgeText: '#f8fbff',
            topEdge: '#ffad4d',
        };
    }
    const ORIENTATION_TOP_EDGES = ['top', 'left', 'bottom', 'right'];
    const ORIENTATION_STATES = [
        { topEdge: 'top', badge: '', stateKey: 'strip.orientation0' },
        { topEdge: 'left', badge: '↻90°', stateKey: 'strip.orientationRight90' },
        { topEdge: 'bottom', badge: '180°', stateKey: 'strip.orientation180' },
        { topEdge: 'right', badge: '↺90°', stateKey: 'strip.orientationLeft90' },
    ];
    function getFrameOrientation(frame) {
        const turns = normalizeQuarterTurns(frame?.rotate_90_count);
        const state = ORIENTATION_STATES[turns] || ORIENTATION_STATES[0];
        return {
            turns,
            topEdge: state.topEdge || ORIENTATION_TOP_EDGES[turns],
            badge: state.badge,
            stateKey: state.stateKey,
        };
    }

    function constrainTiltedResize({
        start,
        edge,
        candidateWidth,
        candidateHeight,
        imageWidth,
        imageHeight,
    }) {
        const width0 = Number(start.width) || 0;
        const height0 = Number(start.height) || 0;
        const strideW = Math.max(1e-6, Number(imageWidth) || 1);
        const strideH = Math.max(1e-6, Number(imageHeight) || 1);
        const center0X = (Number(start.x) || 0) + width0 / 2;
        const center0Y = (Number(start.y) || 0) + height0 / 2;
        const radians = (Number(start.angle_degrees) || 0) * Math.PI / 180;
        const cosine = Math.cos(radians);
        const sine = Math.sin(radians);
        const signX = String(edge || '').endsWith('left')
            ? -1
            : String(edge || '').endsWith('right')
                ? 1
                : 0;
        const signY = String(edge || '').startsWith('top')
            ? -1
            : String(edge || '').startsWith('bottom')
                ? 1
                : 0;
        const geometryAt = (width, height) => {
            const localCenterX = signX * (width - width0) / 2;
            const localCenterY = signY * (height - height0) / 2;
            const centerX = center0X
                + localCenterX * cosine
                - localCenterY * (strideH / strideW) * sine;
            const centerY = center0Y
                + localCenterY * cosine
                + localCenterX * (strideW / strideH) * sine;
            return {
                x: centerX - width / 2,
                y: centerY - height / 2,
                centerX,
                centerY,
            };
        };
        const base = geometryAt(width0, height0);
        const candidate = geometryAt(candidateWidth, candidateHeight);
        let scale = 1;
        const requireRange = (baseValue, candidateValue) => {
            if (baseValue < 0 || baseValue > 1) {
                scale = 0;
                return;
            }
            const delta = candidateValue - baseValue;
            if (baseValue + delta < 0 && delta < -1e-12) {
                scale = Math.min(scale, -baseValue / delta);
            }
            if (baseValue + delta > 1 && delta > 1e-12) {
                scale = Math.min(scale, (1 - baseValue) / delta);
            }
        };
        requireRange(base.x, candidate.x);
        requireRange(base.x + width0, candidate.x + candidateWidth);
        requireRange(base.y, candidate.y);
        requireRange(base.y + height0, candidate.y + candidateHeight);
        scale = clamp(scale, 0, 1);
        const width = width0 + (candidateWidth - width0) * scale;
        const height = height0 + (candidateHeight - height0) * scale;
        const geometry = geometryAt(width, height);
        return {
            width,
            height,
            x: clamp(geometry.x, 0, Math.max(0, 1 - width)),
            y: clamp(geometry.y, 0, Math.max(0, 1 - height)),
            centerX: geometry.centerX,
            centerY: geometry.centerY,
        };
    }

    function computeZoomPan({ currentZoom, currentPanX, currentPanY, nextZoom, layout, offsetX, offsetY }) {
        const ratio = nextZoom / currentZoom;
        const pointX = offsetX - layout.left;
        const pointY = offsetY - layout.top;
        let panX = currentPanX;
        let panY = currentPanY;
        panX += (layout.width * 0.5 - pointX) * (ratio - 1);
        panY += (layout.height * 0.5 - pointY) * (ratio - 1);
        return {
            zoom: nextZoom,
            panX,
            panY,
        };
    }

    function computeAddedFrameBox({ axis, imageAspect, aspect, previous, angle }) {
        const safeAspect = clamp(Number(aspect) || 1.5, 0.3, 4);
        const safeImageAspect = Math.max(1e-6, Number(imageAspect) || 1);
        let width;
        let height;
        if (axis === 'vertical') {
            height = 0.18;
            width = height / safeImageAspect * safeAspect;
        } else {
            width = 0.18;
            height = width * safeImageAspect / safeAspect;
        }
        const longest = Math.max(width, height);
        if (longest > 0.95) {
            const scale = 0.95 / longest;
            width *= scale;
            height *= scale;
        }
        width = Math.min(0.95, width);
        height = Math.min(0.95, height);
        let x;
        let y;
        if (previous && axis === 'vertical') {
            x = previous.x;
            y = previous.y + previous.height + 0.01;
        } else if (previous) {
            x = Math.min(0.95 - width, previous.x + previous.width + 0.01);
            y = previous.y;
        } else {
            x = 0.05;
            y = (1 - height) / 2;
        }
        return {
            x: clamp(x, 0, Math.max(0, 1 - width)),
            y: clamp(y, 0, Math.max(0, 1 - height)),
            width,
            height,
            angle_degrees: Number(angle) || 0,
        };
    }

    async function loadStrips(frameItems) {
        const parents = new Map();
        for (const item of frameItems || []) {
            if (!item?.id) continue;
            const parentId = item.source_region?.parent_frame_id || item.id;
            if (!parents.has(parentId)) {
                parents.set(parentId, {
                    parentId,
                    item,
                    useExisting: Boolean(item.source_region),
                });
            } else if (item.source_region) {
                parents.get(parentId).useExisting = true;
            }
        }
        const next = [];
        const safeInset = currentSafeInset();
        for (const entry of parents.values()) {
            const detection = await invoke('detect_strip_frames', {
                frameId: entry.parentId,
                safeInset,
                useExisting: entry.useExisting,
            });
            let preview = '';
            try {
                preview = await invoke('get_embedded_preview', { id: entry.parentId });
            } catch (error) {
                console.debug('strip preview unavailable', error);
            }
            const frames = (detection.frames || []).map((frame, index) => ({
                ...frame,
                frame_index: frame.frame_index || index + 1,
                rotate_90_count: normalizeQuarterTurns(frame.rotate_90_count),
            }));
            initializeBaseRegions(frames, safeInset);
            next.push({
                ...detection,
                item: entry.item,
                rollId: detection.roll_id,
                preview,
                image: null,
                frames,
            });
        }
        strips = next;
        activeIndex = strips.length ? 0 : -1;
        selectedFrame = strips[0]?.frames?.length ? 0 : -1;
        await selectStrip(activeIndex);
    }

    async function loadImage(strip) {
        if (!strip?.preview) return null;
        return new Promise((resolve) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => resolve(null);
            image.src = dataUrl(strip.preview);
        });
    }

    function renderStripList() {
        const list = document.getElementById('strip-workbench-strip-list');
        const count = document.getElementById('strip-workbench-count');
        if (count) count.textContent = String(strips.length);
        if (!list) return;
        list.replaceChildren();
        strips.forEach((strip, index) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `strip-workbench-strip${index === activeIndex ? ' is-active' : ''}`;
            const image = document.createElement('img');
            image.src = strip.preview ? dataUrl(strip.preview) : '';
            image.alt = '';
            const label = document.createElement('span');
            const name = document.createElement('strong');
            name.textContent = strip.file_path.split(/[\\/]/).pop() || strip.file_path;
            const meta = document.createElement('small');
            meta.textContent = `${strip.axis === 'vertical' ? t('strip.vertical') : t('strip.horizontal')} · ${strip.frames.length} ${t('strip.frames')}`;
            label.append(name, meta);
            const badge = document.createElement('span');
            badge.className = 'strip-workbench-strip-count';
            badge.textContent = String(strip.frames.length);
            button.append(image, label, badge);
            button.addEventListener('click', () => void selectStrip(index));
            list.appendChild(button);
        });
    }

    async function selectStrip(index) {
        activeIndex = index;
        selectedFrame = strips[index]?.frames?.length ? 0 : -1;
        zoom = 1;
        panX = 0;
        panY = 0;
        if (strips[index] && !strips[index].image && strips[index].preview) {
            strips[index].image = await loadImage(strips[index]);
        }
        const aspect = document.getElementById('strip-frame-aspect');
        if (aspect && strips[index]?.gate_aspect) {
            aspect.value = String(strips[index].gate_aspect);
        }
        renderStripList();
        syncControls();
        draw();
    }

    function activeStrip() {
        return strips[activeIndex] || null;
    }

    function selectedRegion() {
        return activeStrip()?.frames?.[selectedFrame] || null;
    }

    function syncControls() {
        const frame = selectedRegion();
        const angle = document.getElementById('strip-frame-angle');
        if (angle) angle.value = String(frame?.angle_degrees || 0);
        const angleValue = document.getElementById('strip-frame-angle-value');
        if (angleValue) angleValue.textContent = `${Number(frame?.angle_degrees || 0).toFixed(1)}°`;
        updateRangeFill(angle, Number(frame?.angle_degrees || 0));
        for (const id of ['btn-strip-rotate-ccw', 'btn-strip-rotate-cw', 'btn-strip-apply-orientation']) {
            const button = document.getElementById(id);
            if (button) button.disabled = !frame;
        }
        const resetButton = document.getElementById('btn-strip-rotate-reset');
        if (resetButton) {
            resetButton.disabled = !frame
                || normalizeQuarterTurns(frame.rotate_90_count) === 0;
        }
        const orientationState = document.getElementById('strip-orientation-state');
        if (orientationState) {
            if (frame) {
                const orientation = getFrameOrientation(frame);
                const frameNumber = frame.frame_index || selectedFrame + 1;
                orientationState.textContent =
                    `#${frameNumber} · ${t(orientation.stateKey)}`;
                orientationState.dataset.state = orientation.stateKey;
            } else {
                orientationState.textContent = t('strip.orientationEmpty');
                orientationState.dataset.state = 'none';
            }
        }
        const safeInset = document.getElementById('strip-safe-inset');
        const safeInsetValue = document.getElementById('strip-safe-inset-value');
        if (safeInset) updateRangeFill(safeInset, Number(safeInset.value || 0));
        if (safeInsetValue) {
            safeInsetValue.textContent = Number(safeInset?.value || 0).toFixed(3);
        }
        const empty = document.getElementById('strip-workbench-empty');
        if (empty) empty.hidden = Boolean(activeStrip()?.image);
        const status = document.getElementById('strip-workbench-status');
        if (status && !status.textContent) {
            status.textContent = activeStrip()
                ? `${activeStrip().frames.length} ${t('strip.framesDetected')}`
                : t('strip.noStrip');
        }
        const zoomLabel = document.getElementById('strip-workbench-zoom');
        if (zoomLabel) zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    }

    function canvasSize() {
        const dpr = window.devicePixelRatio || 1;
        const width = canvas.clientWidth || 800;
        const height = canvas.clientHeight || 600;
        if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
            canvas.width = Math.round(width * dpr);
            canvas.height = Math.round(height * dpr);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return { width, height, dpr };
    }

    function imageLayout(strip, size) {
        const imageWidth = strip?.image?.naturalWidth || strip?.source_width || 1;
        const imageHeight = strip?.image?.naturalHeight || strip?.source_height || 1;
        const fit = Math.min(size.width / imageWidth, size.height / imageHeight) * 0.94;
        const scale = fit * zoom;
        const width = imageWidth * scale;
        const height = imageHeight * scale;
        const left = (size.width - width) / 2 + panX;
        const top = (size.height - height) / 2 + panY;
        return { left, top, width, height, scale, imageWidth, imageHeight };
    }

    function frameCanvasRect(frame, layout) {
        const centerX = layout.left + (frame.x + frame.width / 2) * layout.width;
        const centerY = layout.top + (frame.y + frame.height / 2) * layout.height;
        return {
            centerX,
            centerY,
            width: frame.width * layout.width,
            height: frame.height * layout.height,
        };
    }

    function measureCanvasText(context, text, fallbackPerCharacter = 6.5) {
        const measured = typeof context.measureText === 'function'
            ? Number(context.measureText(text)?.width)
            : NaN;
        return Number.isFinite(measured) && measured > 0
            ? measured
            : String(text).length * fallbackPerCharacter;
    }

    function fillCanvasPill(context, x, y, width, height) {
        if (typeof context.beginPath === 'function'
            && typeof context.roundRect === 'function'
            && typeof context.fill === 'function') {
            context.beginPath();
            context.roundRect(x, y, width, height, height / 2);
            context.fill();
            return;
        }
        context.fillRect?.(x, y, width, height);
    }

    function drawSelectedFramePreview() {
        const previewCanvas = document.getElementById('strip-frame-preview-canvas');
        const empty = document.getElementById('strip-orientation-empty');
        const previewCtx = previewCanvas?.getContext?.('2d') || null;
        const strip = activeStrip();
        const frame = selectedRegion();
        if (empty) empty.hidden = Boolean(frame);
        if (!previewCanvas || !previewCtx) return;

        const cssWidth = Math.max(1, Number(previewCanvas.clientWidth) || 240);
        const cssHeight = Math.max(1, Number(previewCanvas.clientHeight) || 120);
        const dpr = Math.max(1, Number(window.devicePixelRatio) || 1);
        const pixelWidth = Math.max(1, Math.round(cssWidth * dpr));
        const pixelHeight = Math.max(1, Math.round(cssHeight * dpr));
        if (previewCanvas.width !== pixelWidth) previewCanvas.width = pixelWidth;
        if (previewCanvas.height !== pixelHeight) previewCanvas.height = pixelHeight;
        previewCtx.setTransform?.(dpr, 0, 0, dpr, 0, 0);
        previewCtx.clearRect?.(0, 0, cssWidth, cssHeight);
        if (!strip?.image || !frame) return;

        const image = strip.image;
        const imageWidth = Math.max(1, Number(image.naturalWidth) || Number(strip.source_width) || 1);
        const imageHeight = Math.max(1, Number(image.naturalHeight) || Number(strip.source_height) || 1);
        const frameWidth = Math.max(1e-6, Number(frame.width) || 0) * imageWidth;
        const frameHeight = Math.max(1e-6, Number(frame.height) || 0) * imageHeight;
        const orientation = getFrameOrientation(frame);
        const outputWidth = orientation.turns % 2 === 0 ? frameWidth : frameHeight;
        const outputHeight = orientation.turns % 2 === 0 ? frameHeight : frameWidth;
        const padding = 8;
        const scale = Math.min(
            Math.max(1, cssWidth - padding * 2) / outputWidth,
            Math.max(1, cssHeight - padding * 2) / outputHeight
        );
        if (!(scale > 0) || !Number.isFinite(scale)) return;
        const drawWidth = outputWidth * scale;
        const drawHeight = outputHeight * scale;
        const left = (cssWidth - drawWidth) / 2;
        const top = (cssHeight - drawHeight) / 2;
        const centerX = (frame.x + frame.width / 2) * imageWidth;
        const centerY = (frame.y + frame.height / 2) * imageHeight;

        previewCtx.save?.();
        previewCtx.beginPath?.();
        previewCtx.rect?.(left, top, drawWidth, drawHeight);
        previewCtx.clip?.();
        previewCtx.translate?.(cssWidth / 2, cssHeight / 2);
        previewCtx.scale?.(scale, scale);
        previewCtx.rotate?.((orientation.turns * Math.PI) / 2);
        previewCtx.rotate?.((-Number(frame.angle_degrees || 0) * Math.PI) / 180);
        previewCtx.translate?.(-centerX, -centerY);
        previewCtx.drawImage?.(image, 0, 0, imageWidth, imageHeight);
        previewCtx.restore?.();

        previewCtx.save?.();
        previewCtx.strokeStyle = 'rgba(244, 211, 94, .35)';
        previewCtx.lineWidth = 1;
        previewCtx.strokeRect?.(
            left + 0.5,
            top + 0.5,
            Math.max(0, drawWidth - 1),
            Math.max(0, drawHeight - 1)
        );
        previewCtx.restore?.();
    }

    function draw(renderPreview = true) {
        if (renderPreview !== false) drawSelectedFramePreview();
        if (!ctx || !canvas) return;
        const size = canvasSize();
        ctx.clearRect(0, 0, size.width, size.height);
        const strip = activeStrip();
        if (!strip) return;
        const layout = imageLayout(strip, size);
        if (strip.image) {
            ctx.drawImage(strip.image, layout.left, layout.top, layout.width, layout.height);
        }
        const palette = canvasPalette();
        strip.frames.forEach((frame, index) => {
            const rect = frameCanvasRect(frame, layout);
            const selected = index === selectedFrame;
            ctx.save();
            ctx.translate(rect.centerX, rect.centerY);
            ctx.rotate((frame.angle_degrees || 0) * Math.PI / 180);
            ctx.lineWidth = selected ? 2.5 : 1.5;
            ctx.strokeStyle = selected ? palette.selectedStroke : palette.unselectedStroke;
            ctx.fillStyle = selected ? palette.selectedFill : palette.unselectedFill;
            ctx.fillRect(-rect.width / 2, -rect.height / 2, rect.width, rect.height);
            ctx.strokeRect(-rect.width / 2, -rect.height / 2, rect.width, rect.height);
            const orientation = getFrameOrientation(frame);
            const halfWidth = rect.width / 2;
            const halfHeight = rect.height / 2;
            const frameNumber = frame.frame_index || index + 1;
            const label = `#${frameNumber}`;
            const badgeLabel = orientation.turns === 0
                ? label
                : `${label} ${orientation.badge}`;
            ctx.font = orientation.turns === 0
                ? '700 11px system-ui, sans-serif'
                : '700 10px system-ui, sans-serif';
            const badgeWidth = Math.max(
                orientation.turns === 0 ? 26 : 38,
                measureCanvasText(ctx, badgeLabel) + 12
            );
            const badgeHeight = 18;
            const badgeLeft = -halfWidth + 5;
            const badgeTop = -halfHeight + 5;
            ctx.fillStyle = selected ? palette.selectedBadge : palette.unselectedBadge;
            fillCanvasPill(ctx, badgeLeft, badgeTop, badgeWidth, badgeHeight);
            ctx.fillStyle = selected
                ? palette.selectedBadgeText
                : palette.unselectedBadgeText;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(
                badgeLabel,
                badgeLeft + badgeWidth / 2,
                badgeTop + badgeHeight / 2 + 0.5
            );
            ctx.textAlign = 'start';
            ctx.textBaseline = 'alphabetic';
            if (selected
                && orientation.turns !== 0
                && typeof ctx.beginPath === 'function'
                && typeof ctx.moveTo === 'function'
                && typeof ctx.lineTo === 'function'
                && typeof ctx.stroke === 'function'
                && typeof ctx.fill === 'function') {
                ctx.strokeStyle = palette.topEdge;
                ctx.fillStyle = palette.topEdge;
                ctx.lineWidth = 3.5;
                ctx.beginPath();
                if (orientation.topEdge === 'top') {
                    ctx.moveTo(-halfWidth + 2, -halfHeight + 1.5);
                    ctx.lineTo(halfWidth - 2, -halfHeight + 1.5);
                } else if (orientation.topEdge === 'bottom') {
                    ctx.moveTo(-halfWidth + 2, halfHeight - 1.5);
                    ctx.lineTo(halfWidth - 2, halfHeight - 1.5);
                } else if (orientation.topEdge === 'left') {
                    ctx.moveTo(-halfWidth + 1.5, -halfHeight + 2);
                    ctx.lineTo(-halfWidth + 1.5, halfHeight - 2);
                } else {
                    ctx.moveTo(halfWidth - 1.5, -halfHeight + 2);
                    ctx.lineTo(halfWidth - 1.5, halfHeight - 2);
                }
                ctx.stroke();

                const topText = t('strip.previewTopLabel');
                ctx.font = '700 9px system-ui, sans-serif';
                const topLabelWidth = Math.max(
                    18,
                    measureCanvasText(ctx, topText, 5.5) + 10
                );
                const topLabelHeight = 13;
                let topLabelX = 0;
                let topLabelY = 0;
                if (orientation.topEdge === 'top') {
                    topLabelY = -halfHeight + topLabelHeight / 2 + 5;
                } else if (orientation.topEdge === 'bottom') {
                    topLabelY = halfHeight - topLabelHeight / 2 - 5;
                } else if (orientation.topEdge === 'left') {
                    topLabelX = -halfWidth + topLabelWidth / 2 + 5;
                } else {
                    topLabelX = halfWidth - topLabelWidth / 2 - 5;
                }
                const maxLabelX = Math.max(0, halfWidth - topLabelWidth / 2 - 2);
                const maxLabelY = Math.max(0, halfHeight - topLabelHeight / 2 - 2);
                topLabelX = clamp(topLabelX, -maxLabelX, maxLabelX);
                topLabelY = clamp(topLabelY, -maxLabelY, maxLabelY);
                ctx.fillStyle = 'rgba(12,14,18,.82)';
                fillCanvasPill(
                    ctx,
                    topLabelX - topLabelWidth / 2,
                    topLabelY - topLabelHeight / 2,
                    topLabelWidth,
                    topLabelHeight
                );
                ctx.fillStyle = palette.topEdge;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(topText, topLabelX, topLabelY + 0.5);
                ctx.textAlign = 'start';
                ctx.textBaseline = 'alphabetic';
            }
            ctx.restore();
        });
    }

    function pointerToImagePixels(event, layout) {
        return {
            x: (event.offsetX - layout.left) / Math.max(1e-6, layout.scale),
            y: (event.offsetY - layout.top) / Math.max(1e-6, layout.scale),
        };
    }

    function hitFrame(event, layout) {
        const strip = activeStrip();
        if (!strip) return null;
        const point = pointerToImagePixels(event, layout);
        for (let index = strip.frames.length - 1; index >= 0; index--) {
            const frame = strip.frames[index];
            const centerX = (frame.x + frame.width / 2) * layout.imageWidth;
            const centerY = (frame.y + frame.height / 2) * layout.imageHeight;
            const radians = -(frame.angle_degrees || 0) * Math.PI / 180;
            const dx = point.x - centerX;
            const dy = point.y - centerY;
            const localX = dx * Math.cos(radians) - dy * Math.sin(radians);
            const localY = dx * Math.sin(radians) + dy * Math.cos(radians);
            const nx = localX / Math.max(1e-6, frame.width * layout.imageWidth / 2);
            const ny = localY / Math.max(1e-6, frame.height * layout.imageHeight / 2);
            if (Math.abs(nx) <= 1.03 && Math.abs(ny) <= 1.03) {
                let edge = null;
                const nearX = Math.abs(nx) > 0.86;
                const nearY = Math.abs(ny) > 0.86;
                if (nearX && nearY) {
                    edge = `${ny < 0 ? 'top' : 'bottom'}-${nx < 0 ? 'left' : 'right'}`;
                } else if (nearX) {
                    edge = nx < 0 ? 'left' : 'right';
                } else if (nearY) {
                    edge = ny < 0 ? 'top' : 'bottom';
                }
                return { index, edge, point };
            }
        }
        return null;
    }

    function beginDrag(event) {
        if (event.button !== 0 && event.button !== 1) return;
        const size = canvasSize();
        const strip = activeStrip();
        if (!strip) return;
        const layout = imageLayout(strip, size);
        const hit = hitFrame(event, layout);
        const panning = event.button === 1 || spaceHeld || !hit;
        if (hit) {
            selectedFrame = hit.index;
            syncControls();
            draw();
        }
        drag = {
            panning,
            startX: event.clientX,
            startY: event.clientY,
            startPanX: panX,
            startPanY: panY,
            startFrame: hit ? { ...strip.frames[hit.index] } : null,
            edge: hit?.edge || null,
            layout,
        };
        canvas.classList.add('is-dragging');
        canvas.setPointerCapture?.(event.pointerId);
        event.preventDefault();
    }

    function updateDrag(event) {
        if (!drag) return;
        const dxPixels = event.clientX - drag.startX;
        const dyPixels = event.clientY - drag.startY;
        if (drag.panning) {
            panX = drag.startPanX + dxPixels;
            panY = drag.startPanY + dyPixels;
            draw();
            return;
        }
        const strip = activeStrip();
        const frame = strip?.frames?.[selectedFrame];
        if (!frame || !drag.startFrame) return;
        const start = drag.startFrame;
        const imageWidth = Math.max(1, drag.layout.imageWidth);
        const imageHeight = Math.max(1, drag.layout.imageHeight);
        const dx = dxPixels / Math.max(1e-6, drag.layout.scale);
        const dy = dyPixels / Math.max(1e-6, drag.layout.scale);
        const radians = -(start.angle_degrees || 0) * Math.PI / 180;
        const localDx = dx * Math.cos(radians) - dy * Math.sin(radians);
        const localDy = dx * Math.sin(radians) + dy * Math.cos(radians);
        if (!drag.edge) {
            frame.x = clamp(start.x + dx / imageWidth, 0, 1 - frame.width);
            frame.y = clamp(start.y + dy / imageHeight, 0, 1 - frame.height);
            syncFrameBaseRegion(frame, currentSafeInset());
            draw();
            return;
        }
        let width = start.width;
        let height = start.height;
        const edge = drag.edge;
        const isCorner = edge.includes('-');
        if (isCorner) {
            const signX = edge.endsWith('left') ? -1 : 1;
            const signY = edge.startsWith('top') ? -1 : 1;
            width = clamp(start.width + signX * localDx / imageWidth, 0.02, 1);
            height = clamp(start.height + signY * localDy / imageHeight, 0.02, 1);
        } else if (edge === 'left' || edge === 'right') {
            const sign = edge === 'left' ? -1 : 1;
            width = clamp(start.width + sign * localDx / imageWidth, 0.02, 1);
        } else {
            const sign = edge === 'top' ? -1 : 1;
            height = clamp(start.height + sign * localDy / imageHeight, 0.02, 1);
        }
        const constrained = constrainTiltedResize({
            start,
            edge,
            candidateWidth: width,
            candidateHeight: height,
            imageWidth,
            imageHeight,
        });
        frame.width = constrained.width;
        frame.height = constrained.height;
        frame.x = constrained.x;
        frame.y = constrained.y;
        syncFrameBaseRegion(frame, currentSafeInset());
        draw();
    }

    function endDrag(event) {
        if (!drag) return;
        drag = null;
        canvas.classList.remove('is-dragging');
        canvas.releasePointerCapture?.(event.pointerId);
        draw();
    }

    function addFrame() {
        const strip = activeStrip();
        if (!strip) return;
        const aspect = clamp(Number(document.getElementById('strip-frame-aspect')?.value || 1.5), 0.3, 4);
        const imageAspect = strip.source_width / Math.max(1, strip.source_height);
        const previous = selectedRegion();
        const box = computeAddedFrameBox({
            axis: strip.axis,
            imageAspect,
            aspect,
            previous,
            angle: Number(document.getElementById('strip-frame-angle')?.value || 0),
        });
        const addedFrame = {
            ...box,
            frame_index: strip.frames.length + 1,
            rotate_90_count: 0,
        };
        syncFrameBaseRegion(addedFrame, currentSafeInset());
        strip.frames.push(addedFrame);
        selectedFrame = strip.frames.length - 1;
        syncControls();
        draw();
        renderStripList();
    }

    function deleteFrame() {
        const strip = activeStrip();
        if (!strip || selectedFrame < 0) return;
        strip.frames.splice(selectedFrame, 1);
        strip.frames.forEach((frame, index) => { frame.frame_index = index + 1; });
        selectedFrame = Math.min(selectedFrame, strip.frames.length - 1);
        syncControls();
        renderStripList();
        draw();
    }

    function clearFrames() {
        const strip = activeStrip();
        if (!strip) return;
        strip.frames = [];
        selectedFrame = -1;
        syncControls();
        renderStripList();
        draw();
    }

    async function detectActive() {
        const strip = activeStrip();
        if (!strip) return;
        setStatus(t('strip.detecting'));
        try {
            const aspectValue = Number(document.getElementById('strip-frame-aspect')?.value);
            const detection = await invoke('detect_strip_frames', {
                frameId: strip.parent_frame_id,
                safeInset: Number(document.getElementById('strip-safe-inset')?.value || 0.015),
                useExisting: false,
                frameAspect: Number.isFinite(aspectValue) && aspectValue > 0 ? aspectValue : undefined,
            });
            const safeInset = currentSafeInset();
            strip.frames = detection.frames.map((frame, index) => ({
                ...frame,
                frame_index: index + 1,
                rotate_90_count: normalizeQuarterTurns(frame.rotate_90_count),
            }));
            initializeBaseRegions(strip.frames, safeInset);
            selectedFrame = strip.frames.length ? 0 : -1;
            syncControls();
            draw();
            renderStripList();
            setStatus(`${strip.frames.length} ${t('strip.framesDetected')}`);
        } catch (error) {
            setStatus(String(error));
        }
    }

    function setStatus(message) {
        const status = document.getElementById('strip-workbench-status');
        if (status) status.textContent = message;
    }

    function regionsFor(strip) {
        return strip.frames.map((frame, index) => ({
            x: frame.x,
            y: frame.y,
            width: frame.width,
            height: frame.height,
            angle_degrees: frame.angle_degrees || 0,
            parent_frame_id: strip.parent_frame_id,
            frame_index: index + 1,
            existing_frame_id: frame.existing_frame_id || undefined,
            rotate_90_count: normalizeQuarterTurns(frame.rotate_90_count),
        }));
    }

    async function exportSubframes(frameId, regions) {
        try {
            const result = await invoke('export_strip_subframes_as_tiff', {
                frameId,
                frames: regions,
                outputDir: batchTiffOutputDir || undefined,
            });
            if (result && typeof result === 'object' && !Array.isArray(result)
                && result.cancelled === true) {
                return { cancelled: true };
            }
            const written = Array.isArray(result) ? result : result?.written;
            if (!batchTiffOutputDir && Array.isArray(written) && written.length) {
                const separator = Math.max(written[0].lastIndexOf('/'), written[0].lastIndexOf('\\'));
                if (separator > 0) batchTiffOutputDir = written[0].slice(0, separator);
            }
            return { cancelled: false };
        } catch (error) {
            if (String(error) === 'Cancelled') return { cancelled: true };
            // A failed TIFF export must not masquerade as a completed split.
            // Let confirmSplit collect the reason and surface it in the toast.
            throw error;
        }
    }

    async function splitOne(strip) {
        if (!strip.frames.length) return;
        const regions = regionsFor(strip);
        await invoke('split_strip_frame', {
            frameId: strip.parent_frame_id,
            frames: regions,
        });
        if (document.getElementById('strip-save-tiff')?.checked) {
            const result = await exportSubframes(strip.parent_frame_id, regions);
            return Boolean(result?.cancelled);
        }
        return false;
    }

    async function ultraWideCandidates(rollId, currentParents) {
        if (!options?.getRollCandidateIds) return [];
        const seen = new Set(currentParents);
        const candidates = await options.getRollCandidateIds(rollId);
        return (candidates || []).filter(id => !seen.has(id));
    }

    async function confirmSplit() {
        const splitTargets = strips.filter(strip => strip.frames?.length);
        if (!splitTargets.length) return;
        const saveTiff = Boolean(document.getElementById('strip-save-tiff')?.checked);
        if (saveTiff && splitTargets.length > 1) {
            options?.showToast?.(t('strip.batchTiffHint'), 'info');
        }
        setStatus(t('strip.splitting'));
        const failures = [];
        try {
            const currentParents = new Set(strips.map(item => item.parent_frame_id));
            const applyRoll = Boolean(document.getElementById('strip-apply-roll')?.checked);
            const extra = applyRoll
                ? await ultraWideCandidates(splitTargets[0].roll_id, currentParents)
                : [];
            let exportCancelled = false;
            for (const strip of splitTargets) {
                try {
                    const cancelled = await splitOne(strip);
                    if (cancelled) {
                        exportCancelled = true;
                        break;
                    }
                } catch (error) {
                    failures.push(error);
                    console.warn('Strip split skipped', strip.parent_frame_id, error);
                }
            }
            for (const frameId of exportCancelled ? [] : extra) {
                try {
                    const aspectValue = Number(document.getElementById('strip-frame-aspect')?.value);
                    const detection = await invoke('detect_strip_frames', {
                        frameId,
                        safeInset: Number(document.getElementById('strip-safe-inset')?.value || 0.015),
                        useExisting: false,
                        frameAspect: Number.isFinite(aspectValue) && aspectValue > 0 ? aspectValue : undefined,
                    });
                    const regions = detection.frames.map((frame, index) => ({
                        x: frame.x,
                        y: frame.y,
                        width: frame.width,
                        height: frame.height,
                        angle_degrees: frame.angle_degrees || 0,
                        parent_frame_id: frameId,
                        frame_index: index + 1,
                        existing_frame_id: frame.existing_frame_id || undefined,
                        rotate_90_count: normalizeQuarterTurns(frame.rotate_90_count),
                    }));
                    await invoke('split_strip_frame', {
                        frameId,
                        frames: regions,
                    });
                    if (saveTiff) {
                        const result = await exportSubframes(frameId, regions);
                        if (result?.cancelled) break;
                    }
                } catch (error) {
                    failures.push(error);
                    console.warn('Strip batch split skipped', frameId, error);
                }
            }
            await options?.onChanged?.();
            close();
            if (failures.length > 0) {
                const first = failures[0];
                const reason = first instanceof Error
                    ? first.message
                    : String(first || '');
                options?.showToast?.(
                    reason
                        ? `${t('strip.splitPartial', { count: failures.length })} ${reason}`
                        : t('strip.splitPartial', { count: failures.length }),
                    'error'
                );
            } else {
                options?.showToast?.(t('strip.splitDone'), 'success');
            }
        } catch (error) {
            setStatus(`${t('strip.splitFailed')}: ${error}`);
        }
    }

    async function restoreOriginal() {
        const strip = activeStrip();
        if (!strip) return;
        try {
            await invoke('restore_strip_parent', { frameId: strip.parent_frame_id });
            await options?.onChanged?.();
            close();
            options?.showToast?.(t('strip.restored'), 'success');
        } catch (error) {
            setStatus(`${t('strip.restoreFailed')}: ${error}`);
        }
    }

    function close() {
        if (!modal) return;
        modal.hidden = true;
        modal.setAttribute('aria-hidden', 'true');
        strips = [];
        activeIndex = -1;
        selectedFrame = -1;
        drag = null;
        zoom = 1;
        panX = 0;
        panY = 0;
        batchTiffOutputDir = null;
    }

    async function open(frameItems) {
        if (!options || !modal) return;
        zoom = 1;
        panX = 0;
        panY = 0;
        batchTiffOutputDir = null;
        modal.hidden = false;
        modal.setAttribute('aria-hidden', 'false');
        setStatus(t('strip.loading'));
        try {
            await loadStrips(frameItems);
            setStatus(activeStrip()
                ? `${activeStrip().frames.length} ${t('strip.framesDetected')}`
                : t('strip.noStrip'));
        } catch (error) {
            setStatus(`${t('strip.detectFailed')}: ${error}`);
        }
    }

    function init(config) {
        options = config || {};
        modal = document.getElementById('strip-workbench-modal');
        canvas = document.getElementById('strip-workbench-canvas');
        ctx = canvas?.getContext('2d') || null;
        if (!modal || !canvas || !ctx) return;

        document.getElementById('btn-close-strip-workbench')?.addEventListener('click', close);
        modal.addEventListener('pointerdown', (event) => {
            if (event.target === modal) close();
        });
        document.getElementById('btn-strip-detection')?.addEventListener('click', detectActive);
        document.getElementById('btn-strip-add-frame')?.addEventListener('click', addFrame);
        document.getElementById('btn-strip-delete-frame')?.addEventListener('click', deleteFrame);
        document.getElementById('btn-strip-clear-frames')?.addEventListener('click', clearFrames);
        document.getElementById('btn-strip-confirm')?.addEventListener('click', confirmSplit);
        document.getElementById('btn-strip-restore')?.addEventListener('click', restoreOriginal);
        const angleInput = document.getElementById('strip-frame-angle');
        const safeInsetInput = document.getElementById('strip-safe-inset');
        updateRangeFill(angleInput, Number(angleInput?.value || 0));
        updateRangeFill(safeInsetInput, Number(safeInsetInput?.value || 0.015));
        angleInput?.addEventListener('input', (event) => {
            const value = Number(event.target.value || 0);
            const frame = selectedRegion();
            if (frame) frame.angle_degrees = value;
            const label = document.getElementById('strip-frame-angle-value');
            if (label) label.textContent = `${value.toFixed(1)}°`;
            updateRangeFill(event.target, value);
            draw();
        });
        const rotateSelectedFrame = (delta) => {
            const frame = selectedRegion();
            if (!frame) return;
            frame.rotate_90_count = normalizeQuarterTurns(
                normalizeQuarterTurns(frame.rotate_90_count) + delta
            );
            syncControls();
            draw();
        };
        document.getElementById('btn-strip-rotate-ccw')?.addEventListener('click', () => {
            rotateSelectedFrame(-1);
        });
        document.getElementById('btn-strip-rotate-cw')?.addEventListener('click', () => {
            rotateSelectedFrame(1);
        });
        document.getElementById('btn-strip-rotate-reset')?.addEventListener('click', () => {
            const frame = selectedRegion();
            if (!frame) return;
            frame.rotate_90_count = 0;
            syncControls();
            draw();
        });
        document.getElementById('btn-strip-apply-orientation')?.addEventListener('click', () => {
            const strip = activeStrip();
            const frame = selectedRegion();
            if (!strip || !frame) return;
            const rotation = normalizeQuarterTurns(frame.rotate_90_count);
            const angle = Number(frame.angle_degrees) || 0;
            strip.frames.forEach((candidate) => {
                candidate.rotate_90_count = rotation;
                candidate.angle_degrees = angle;
            });
            syncControls();
            draw();
        });
        safeInsetInput?.addEventListener('input', (event) => {
            const value = clamp(Number(event.target.value || 0) || 0, 0, 0.12);
            const label = document.getElementById('strip-safe-inset-value');
            if (label) label.textContent = value.toFixed(3);
            updateRangeFill(event.target, value);
            applySafeInset(value);
            draw(false);
            drawSelectedFramePreview();
        });
        document.getElementById('strip-frame-aspect')?.addEventListener('change', () => {
            void detectActive();
        });
        canvas.addEventListener('pointerdown', beginDrag);
        canvas.addEventListener('pointermove', updateDrag);
        canvas.addEventListener('pointerup', endDrag);
        canvas.addEventListener('pointercancel', endDrag);
        canvas.addEventListener('wheel', (event) => {
            event.preventDefault();
            const next = clamp(zoom * Math.exp(-event.deltaY * 0.001), 0.25, 8);
            const size = canvasSize();
            const strip = activeStrip();
            const layout = imageLayout(strip, size);
            const view = computeZoomPan({
                currentZoom: zoom,
                currentPanX: panX,
                currentPanY: panY,
                nextZoom: next,
                layout,
                offsetX: event.offsetX,
                offsetY: event.offsetY,
            });
            zoom = view.zoom;
            panX = view.panX;
            panY = view.panY;
            syncControls();
            draw();
        }, { passive: false });
        window.addEventListener('keydown', (event) => {
            if (modal.hidden) return;
            if (event.key === 'Escape') close();
            const target = event.target;
            const isEditable = target instanceof HTMLElement && (
                target.matches('input, textarea, select') || target.isContentEditable
            );
            if (isEditable) return;
            if (event.code === 'Space') {
                spaceHeld = true;
                event.preventDefault();
            }
            if (event.key === 'Delete' || event.key === 'Backspace') deleteFrame();
        });
        window.addEventListener('keyup', (event) => {
            if (event.code === 'Space') spaceHeld = false;
        });
        window.addEventListener('resize', () => {
            if (!modal.hidden) draw();
        });
    }

    window.NexFilmStripWorkbench = {
        init,
        open,
        close,
        _test: {
            t,
            computeZoomPan,
            computeAddedFrameBox,
            constrainTiltedResize,
            getFrameOrientation,
            normalizeQuarterTurns,
            drawSelectedFramePreview,
            getActiveFrames: () => activeStrip()?.frames || [],
            setOptions: (value) => {
                options = value;
            },
        },
    };
})();
