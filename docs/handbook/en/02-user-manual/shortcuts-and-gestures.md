---
id: shortcuts-and-gestures
track: user-manual
trackOrder: 2
chapterOrder: 7
kicker: "02 / User Manual"
title: "Keyboard Shortcuts, Modifiers & Mouse Gestures Reference"
subtitle: "Audited directly against the v1.3 interface code: global navigation, Library & filmstrip, canvas/crop/perspective, sliders & curves, Dust & Scratch, and Strip Auto-Crop."
readingTime: 7
inApp: true
sinceVersion: "v1.3.0"
aliases: ["shortcuts"]
---

## Global & View Navigation Shortcuts {#global-and-navigation}

Every shortcut below is audited directly against `ui/main.js`, `ui/import-controls.js`, and `ui/strip-workbench.js` in the current v1.3 codebase — no unimplemented hotkeys are listed. On macOS, use <kbd>⌘</kbd> for <kbd>Ctrl</kbd> and <kbd>Option</kbd> for <kbd>Alt</kbd>.

<table class="doc-table">
    <thead>
        <tr><th>Shortcut</th><th>Action</th><th>Context &amp; Constraints</th></tr>
    </thead>
    <tbody>
        <tr><td><kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>⌘</kbd>+<kbd>Z</kbd></td><td><strong>Undo</strong></td><td>Active in <strong>Develop</strong> view when no modal overlay is open and focus is not inside a text input.</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd> / <kbd>Shift</kbd>+<kbd>⌘</kbd>+<kbd>Z</kbd></td><td><strong>Redo</strong></td><td>Active in <strong>Develop</strong> view when no modal overlay is open and focus is not inside a text input.</td></tr>
        <tr><td><kbd>←</kbd> / <kbd>→</kbd></td><td><strong>Previous / Next frame</strong></td><td>Active when the filmstrip is visible, no modal is open, and focus is not in an input or select. Preserves current canvas zoom.</td></tr>
        <tr><td><kbd>Esc</kbd></td><td><strong>Close overlay or cancel current action</strong></td><td>Dismisses Export, Copy Settings, Contact Sheet, Density Calibration, Calibration Profile, Relocate Roll, Sponsor, Updater, and Strip Auto-Crop modals; closes Library context menu and top menus; cancels inline numeric input; in Dust mode, cancels an active stroke first, then exits Dust mode.</td></tr>
        <tr><td><kbd>↓</kbd></td><td><strong>Open dropdown menu</strong></td><td>When focused on a top menu trigger or import dropdown button.</td></tr>
        <tr><td><kbd>Tab</kbd></td><td><strong>Modal focus cycle</strong></td><td>Traps and cycles keyboard focus inside the Sponsor dialog.</td></tr>
    </tbody>
</table>

## Library & Filmstrip Interactions {#library-and-filmstrip}

<table class="doc-table">
    <thead>
        <tr><th>Gesture / Key</th><th>Action</th><th>Notes</th></tr>
    </thead>
    <tbody>
        <tr><td><strong>Click</strong></td><td>Select single frame</td><td>Switches active selection in Library grid or filmstrip.</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<strong>Click</strong> / <kbd>⌘</kbd>+<strong>Click</strong></td><td>Additive toggle selection</td><td>Adds or removes the clicked frame without clearing existing selections.</td></tr>
        <tr><td><kbd>Shift</kbd>+<strong>Click</strong></td><td>Range selection</td><td>Selects every frame between the anchor frame and the clicked frame.</td></tr>
        <tr><td><strong>Double-Click</strong> (Library tile)</td><td>Open directly in Develop</td><td>Skipped while importing or in density reference selection mode.</td></tr>
        <tr><td><strong>Right-Click</strong> (Library tile)</td><td>Open Library context menu</td><td>Exposes <strong>Switch to Negative</strong>, <strong>Switch to Positive</strong>, <strong>Strip Auto-Crop</strong>, and <strong>Calibrate Film</strong> for the clicked item or current selection.</td></tr>
        <tr><td><strong>Right-Click</strong> (Develop filmstrip)</td><td>Delete frame prompt</td><td>Selects that filmstrip item and prompts to delete it.</td></tr>
        <tr><td><strong>Mouse Wheel</strong> (over filmstrip)</td><td>Horizontal scroll</td><td>Converts vertical wheel motion into horizontal scrolling along the roll strip.</td></tr>
        <tr><td><kbd>Enter</kbd> / <kbd>Space</kbd></td><td>Activate badge action</td><td>Works when focus is on an interactive badge control.</td></tr>
    </tbody>
</table>

## Canvas, Crop & Perspective Controls {#canvas-crop-and-perspective}

<table class="doc-table">
    <thead>
        <tr><th>Key / Gesture</th><th>Action</th><th>Precision &amp; Scope</th></tr>
    </thead>
    <tbody>
        <tr><td><strong>Mouse Wheel</strong> (preview canvas)</td><td>Cursor-anchored zoom</td><td>Smooth zoom centered on the pointer for checking grain and focus.</td></tr>
        <tr><td><strong>Left / Middle Drag</strong> or <kbd>Space</kbd>+<strong>Drag</strong></td><td>Pan canvas</td><td>Works in normal preview, blank Crop space, and Dust mode (Space is not intercepted while typing).</td></tr>
        <tr><td><strong>Double-Click</strong> (preview canvas)</td><td>Reset zoom &amp; pan to fit</td><td>Active outside Crop, Perspective, and Dust modes and off calibration handles.</td></tr>
        <tr><td><kbd>Enter</kbd></td><td>Confirm &amp; exit Crop mode</td><td>Applies current crop framing while Crop mode is active.</td></tr>
        <tr><td><kbd>Shift</kbd>+<strong>Drag</strong> (rotation)</td><td>Fine precision rotation</td><td>Applies to outer crop rotation handle, Crop Rotation slider, and Perspective Fine Rotate slider (<code>0.1×</code> speed down to <code>0.01°</code>).</td></tr>
        <tr><td><kbd>←</kbd> / <kbd>→</kbd> / <kbd>↑</kbd> / <kbd>↓</kbd></td><td>Step rotation angle</td><td>When focused on Crop Rotation or Fine Rotate slider: <code>0.1°</code> per press, or <code>0.01°</code> while holding <kbd>Shift</kbd>.</td></tr>
        <tr><td><kbd>Enter</kbd> / <kbd>Esc</kbd></td><td>Commit / cancel rotation input</td><td>Inside the Crop rotation numeric input field.</td></tr>
    </tbody>
</table>

## Inspector Sliders, Sharpening Mask & Curves {#inspector-sliders-and-curves}

<table class="doc-table">
    <thead>
        <tr><th>Key / Gesture</th><th>Action</th><th>Scope &amp; Multipliers</th></tr>
    </thead>
    <tbody>
        <tr><td><strong>Click slider</strong> → <strong>Wheel</strong></td><td>Armed precision wheel adjust</td><td>Anti-accidental guard: scrolling over an unarmed slider scrolls the inspector panel; clicking it first arms fine wheel stepping.</td></tr>
        <tr><td><kbd>Shift</kbd>+<strong>Wheel</strong> (armed slider)</td><td>Coarse step (<code>5×</code>)</td><td>Faster sweeps across exposure, density, or contrast ranges.</td></tr>
        <tr><td><kbd>Alt</kbd>+<strong>Wheel</strong> (armed slider)</td><td>Ultra-fine step (<code>0.25×</code>)</td><td>Micro-adjustments for Printer Lights and color balance.</td></tr>
        <tr><td><strong>Double-Click</strong> (any slider)</td><td>Reset to default value</td><td>Works on every enabled range slider in Develop and Geometry panels.</td></tr>
        <tr><td><strong>Click value readout</strong> → Type → <kbd>Enter</kbd> / <kbd>Esc</kbd></td><td>Direct numeric entry</td><td><kbd>Enter</kbd> commits and records undo history; <kbd>Esc</kbd> restores the previous value.</td></tr>
        <tr><td><kbd>Alt</kbd>+<strong>Drag Sharpening slider</strong></td><td>Live grayscale signal / mask view</td><td>Dragging <strong>Amount / Radius / Detail</strong> shows edge contrast signal; dragging <strong>Masking</strong> shows the binary edge mask. Release to restore color.</td></tr>
        <tr><td><kbd>←</kbd> / <kbd>Home</kbd> and <kbd>→</kbd> / <kbd>End</kbd></td><td>Switch scope mode</td><td>When focused on Histogram / Waveform tabs (<kbd>←</kbd>/<kbd>Home</kbd> for Histogram, <kbd>→</kbd>/<kbd>End</kbd> for Waveform).</td></tr>
        <tr><td><kbd>↑</kbd> / <kbd>↓</kbd> / <kbd>PageUp</kbd> / <kbd>PageDown</kbd> / <kbd>Home</kbd> / <kbd>End</kbd></td><td>Scroll inspector panels</td><td>When focused on the inspector module scrollbar.</td></tr>
        <tr><td><strong>Click empty curve canvas</strong></td><td>Add control point</td><td>Adds a point to the active Tone Curve channel (up to 16 points).</td></tr>
        <tr><td><strong>Right-Click</strong> (interior point)</td><td>Delete control point</td><td>Removes an interior curve point; endpoints remain locked.</td></tr>
        <tr><td><strong>Double-Click</strong> (curve point)</td><td>Delete point or reset endpoint</td><td>Removes an interior point, or resets the first/last endpoint to <code>(0, 0)</code> / <code>(1, 1)</code>.</td></tr>
    </tbody>
</table>

## Dust & Scratch Repair Shortcuts {#dust-and-scratch-shortcuts}

Active in **Develop** view when no modal overlay is open and focus is not inside a text input.

<table class="doc-table">
    <thead>
        <tr><th>Key / Gesture</th><th>Action</th><th>Notes</th></tr>
    </thead>
    <tbody>
        <tr><td><kbd>Q</kbd> / <kbd>J</kbd></td><td>Toggle Dust &amp; Scratch mode</td><td>Opens or closes the exclusive retouch panel (exits Crop, Perspective, and Film Area editing).</td></tr>
        <tr><td><kbd>[</kbd> / <kbd>]</kbd></td><td>Decrease / increase brush size</td><td>Active while Dust &amp; Scratch mode is open.</td></tr>
        <tr><td><kbd>Shift</kbd>+<kbd>[</kbd> / <kbd>Shift</kbd>+<kbd>]</kbd> (or <kbd>{</kbd> / <kbd>}</kbd>)</td><td>Decrease / increase feather (±5%)</td><td>Ranges from <code>0%</code> to <code>100%</code>.</td></tr>
        <tr><td><kbd>A</kbd></td><td>Toggle Visualize Spots</td><td>Displays high-contrast dust edges controlled by the Threshold slider.</td></tr>
        <tr><td><kbd>Alt</kbd>+<strong>Click canvas</strong></td><td>Pick Clone source point</td><td>Sets a temporary manual source point in Dust mode.</td></tr>
        <tr><td><strong>Click / Drag</strong></td><td>Spot or continuous scratch repair</td><td>Evaluated non-destructively in source-linear space via <code>dust_spots</code>.</td></tr>
        <tr><td><kbd>Space</kbd>+<strong>Drag</strong></td><td>Pan canvas while retouching</td><td>Moves around the frame without accidentally painting a repair spot.</td></tr>
        <tr><td><kbd>Esc</kbd></td><td>Cancel stroke / exit Dust mode</td><td>Cancels an active paint stroke first; pressing again exits Dust &amp; Scratch mode.</td></tr>
    </tbody>
</table>

> [!NOTE] Retired Shortcut
> The legacy `H` shortcut (pin overlay toggle) was removed alongside the pin overlay. Use <kbd>Q</kbd> / <kbd>J</kbd> to toggle Dust &amp; Scratch mode.

## Strip Auto-Crop Workbench & Contact Sheet Preview {#strip-workbench-and-contact-sheet}

<table class="doc-table">
    <thead>
        <tr><th>Context</th><th>Key / Gesture</th><th>Action</th></tr>
    </thead>
    <tbody>
        <tr><td><strong>Strip Auto-Crop Workbench</strong></td><td><strong>Mouse Wheel</strong> (strip canvas)</td><td>Cursor-anchored zoom (<code>0.25×–8×</code>).</td></tr>
        <tr><td><strong>Strip Auto-Crop Workbench</strong></td><td><kbd>Space</kbd>+<strong>Drag</strong></td><td>Pan across the strip scan canvas.</td></tr>
        <tr><td><strong>Strip Auto-Crop Workbench</strong></td><td><kbd>Delete</kbd> / <kbd>Backspace</kbd></td><td>Delete the currently selected frame box (when not editing an input).</td></tr>
        <tr><td><strong>Strip Auto-Crop Workbench</strong></td><td><kbd>Esc</kbd></td><td>Close the Strip Auto-Crop workbench.</td></tr>
        <tr><td><strong>Contact Sheet Modal</strong></td><td><kbd>Shift</kbd>+<strong>Mouse Wheel</strong></td><td>Horizontal scroll across the contact sheet preview.</td></tr>
        <tr><td><strong>Contact Sheet Modal</strong></td><td><kbd>Esc</kbd></td><td>Close the Contact Sheet export preview modal.</td></tr>
    </tbody>
</table>
