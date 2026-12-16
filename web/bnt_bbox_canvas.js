import { app } from "../../../scripts/app.js";
import { api } from "../../../scripts/api.js";

const NODE_NAME = "BNTBoundingBoxCanvas";
const SWATCHES = ["#ff5555", "#ffb86c", "#f1fa8c", "#50fa7b", "#8be9fd", "#bd93f9", "#ff79c6", "#4dabf7"];
const GRAY = "#9e9e9e";          // outline used for colorless boxes
// Built-in swatch palettes. The editor starts on "Default" (everything below, in this order).
const PALETTE_NEUTRAL = ["#000000", "#404040", "#808080", "#bfbfbf", "#ffffff"];
const PALETTE_BRIGHT = ["#ff0000", "#ff8000", "#ffff00", "#00c800", "#00ffff", "#0000ff", "#8000ff", "#ff00ff", "#8b5a2b"];
const PALETTE_DARK = ["#8b0000", "#b35900", "#808000", "#006400", "#008080", "#00008b", "#4b0082", "#8b008b", "#4a2c12"];
const COLOR_SWATCHES = [...PALETTE_NEUTRAL, ...SWATCHES, ...PALETTE_BRIGHT, ...PALETTE_DARK];
const BUILTIN_PALETTES = [
    ["default", "Default", COLOR_SWATCHES],
    ["neutrals", "Neutrals", PALETTE_NEUTRAL],
    ["soft", "Soft", SWATCHES],
    ["bright", "Bright", PALETTE_BRIGHT],
    ["dark", "Dark", PALETTE_DARK],
];
// Pivot for the Boxes-tab scale slider: [id, label, x, y] on the bounding box of all boxes.
const SCALE_ANCHORS = [
    ["tl", "Top Left", 0, 0], ["t", "Top", 0.5, 0], ["tr", "Top Right", 1, 0],
    ["l", "Left", 0, 0.5], ["c", "Center", 0.5, 0.5], ["r", "Right", 1, 0.5],
    ["bl", "Bottom Left", 0, 1], ["b", "Bottom", 0.5, 1], ["br", "Bottom Right", 1, 1],
];
const HANDLE_PX = 6;
const MIN_SIZE = 0.01;           // normalised
const MAX_PALETTE = 5;
const MAX_HISTORY = 100;
const RADIUS_K = 0.025;          // corner radius = RADIUS_K * min(canvas w, h)  (same in node.py preview)
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const TAB_KEY = "bntbbox_bbox_canvas_tab";
const HINT = "Drag to draw · Dbl-click edits · Alt+drag clones · Alt+click cycles · Del · Ctrl+D/Z/Y/V";

// Fixed layout metrics. Nothing inside the widget may influence its own height.
const WIDGET_MIN_H = 480;       // smallest height the widget may be given
const WIDGET_PREF_H = 640;      // only used by older frontends that lay widgets out at a fixed height
const CAPTION_SHARE = 0.30;     // summary_caption gets at most this share of the space it competes for
const MAIN_MIN_H = 400;
const SIDE_W = 405;
const PROPS_MIN_H = 140;          // box editor: takes whatever the layer list leaves free (scrolls when short)
const LIST_MAX_H = 300;           // layer list grows with its rows up to this height, then scrolls
const BOTTOM_PAD = 12;          // keeps the canvas clear of the node's bottom edge
const MARGIN_LIMIT = 512;        // what you may type into the margin box (the slider only spans +-MARGIN_MAX)
const MARGIN_MAX = 128;         // template margin slider range, workspace px (negative = shrink)

const GRID_STYLES = [
    ["dots", "Dots"], ["lines", "Lines"], ["crosses", "Crosses"],
    ["checker", "Checker"], ["center", "Center cross"], ["thirds", "Rule of thirds"],
];
const GRID_MODES = [["off", "No Grid"], ["display", "Display Only"], ["snap", "Snap to Grid"]];
// Guide-style grids snap magnetically to these fractions instead of to a step size.
const GUIDES = { center: [0, 0.5, 1], thirds: [0, 1 / 3, 2 / 3, 1] };

const cells = (cols, rows) => {
    const out = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push([c / cols, r / rows, 1 / cols, 1 / rows]);
    return out;
};
// [id, label, () => [[x, y, w, h], ...]] - all normalised and stretched to the canvas bounds
const TEMPLATES = [
    ["cols3", "3 vertical bars", () => cells(3, 1)],
    ["cols4", "4 vertical bars", () => cells(4, 1)],
    ["rows3", "3 horizontal bars", () => cells(1, 3)],
    ["rows4", "4 horizontal bars", () => cells(1, 4)],
    ["split_v", "Vertical 1×1 (2 columns)", () => cells(2, 1)],
    ["split_h", "Horizontal 1×1 (2 rows)", () => cells(1, 2)],
    ["g2", "2×2 grid", () => cells(2, 2)],
    ["g3", "3×3 grid", () => cells(3, 3)],
    ["g4", "4×4 grid", () => cells(4, 4)],
    ["bricks", "6 bricks", () => {
        const out = [];
        [0.4, 0.6, 0.4].forEach((s, r) => out.push([0, r / 3, s, 1 / 3], [s, r / 3, 1 - s, 1 / 3]));
        return out;
    }],
];

const LIB_KEY = "bntbbox_bbox_canvas_templates_v1";
const PAL_KEY = "bntbbox_bbox_canvas_palettes_v1";
function makeLibrary(key, valid) {
    return {
        items: [],
        subs: new Set(),           // per-node callbacks that refresh their UI when the library changes
        load() {
            try {
                const v = JSON.parse(localStorage.getItem(key) || "[]");
                this.items = Array.isArray(v) ? v.filter((t) => t && typeof t.id === "string" && typeof t.label === "string" && valid(t)) : [];
            } catch { this.items = []; }
        },
        save() {
            try { localStorage.setItem(key, JSON.stringify(this.items)); } catch { /* storage unavailable */ }
            this.subs.forEach((f) => f());
        },
    };
}
const library = makeLibrary(LIB_KEY, (t) => Array.isArray(t.rects));      // layouts: {id, label, rects, props?}
const paletteLib = makeLibrary(PAL_KEY, (t) => Array.isArray(t.colors) && (t.colors = t.colors.filter((c) => typeof c === "string" && HEX_RE.test(c))));  // swatch palettes: {id, label, colors}
library.load();
paletteLib.load();

function hslToHex(h, s, l) {
    const a = s * Math.min(l, 1 - l);
    const f = (n) => {
        const k = (n + h / 30) % 12;
        return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
    };
    return `#${f(0)}${f(8)}${f(4)}`;
}

const SVG_ATTR = 'viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const EYE_ON = `<svg ${SVG_ATTR}><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_OFF = `<svg ${SVG_ATTR}><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const pad2 = (n) => String(n).padStart(2, "0");
let uid = 0;
const newId = () => "b" + Date.now().toString(36) + (uid++);

function el(tag, style = {}, props = {}) {
    const e = document.createElement(tag);
    Object.assign(e.style, style);
    Object.assign(e, props);
    return e;
}

function hexToRgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function btn(text, title, onClick) {
    const b = el("button", {
        padding: "2px 8px", cursor: "pointer", fontSize: "12px", whiteSpace: "nowrap",
        background: "var(--comfy-input-bg, #333)", color: "var(--input-text, #ddd)",
        border: "1px solid var(--border-color, #555)", borderRadius: "4px",
    }, { textContent: text, title });
    b.addEventListener("click", (e) => { e.preventDefault(); onClick(e); });
    return b;
}

function setEnabled(b, on) {
    b.disabled = !on;
    b.style.opacity = on ? 1 : 0.4;
    b.style.cursor = on ? "pointer" : "default";
}

function inputStyle() {
    return {
        width: "100%", boxSizing: "border-box", fontSize: "12px", padding: "3px 5px",
        background: "var(--comfy-input-bg, #222)", color: "var(--input-text, #ddd)",
        border: "1px solid var(--border-color, #555)", borderRadius: "4px",
    };
}

function wrapText(ctx, str, maxW) {
    const lines = [];
    for (const para of String(str).split("\n")) {
        let line = "";
        for (const word of para.split(/\s+/)) {
            const t = line ? line + " " + word : word;
            if (line && ctx.measureText(t).width > maxW) { lines.push(line); line = word; }
            else line = t;
        }
        lines.push(line);
    }
    return lines;
}

// What a box shows inside itself / in the layer list.
function boxContent(b) {
    if (b.kind === "text") {
        const t = b.text ? `"${b.text}"` : "";
        return [t, b.caption].filter(Boolean).join(" — ");
    }
    return b.caption || "";
}

// Normalise a stored/imported box. `fresh` forces a new id.
function normBox(b, fresh) {
    const tb = b.tplBase;
    const hasBase = tb && [tb.x, tb.y, tb.w, tb.h].every((n) => Number.isFinite(+n));
    return {
        ...(hasBase ? { tplBase: { x: +tb.x, y: +tb.y, w: +tb.w, h: +tb.h } } : {}),
        id: (!fresh && b.id) || newId(),
        kind: b.kind === "text" ? "text" : "object",
        caption: String(b.caption ?? ""),
        text: String(b.text ?? ""),
        palette: Array.isArray(b.palette) ? b.palette.filter((c) => typeof c === "string" && HEX_RE.test(c)).slice(0, MAX_PALETTE) : [],
        hidden: !!b.hidden,
        x: clamp(+b.x || 0, 0, 1), y: clamp(+b.y || 0, 0, 1),
        w: clamp(+b.w || 0.1, 0, 1), h: clamp(+b.h || 0.1, 0, 1),
    };
}

function itemToBox(it, space, fmt, W, H) {
    const v = it?.bbox;
    if (!Array.isArray(v) || v.length < 4 || v.some((n) => !isFinite(+n))) return null;
    const [a, b, c, d] = v.map(Number);
    const xyxy = /xyxy|xmin.*ymin/i.test(String(fmt || ""));
    let [x1, y1, x2, y2] = xyxy ? [a, b, c, d] : [b, a, d, c];
    const toX = (n) => (space === "normalized_1000" ? n / 1000 : space === "normalized_0_1" ? n : space === "pixel" ? n / W : n / W + 0.5);
    const toY = (n) => (space === "normalized_1000" ? n / 1000 : space === "normalized_0_1" ? n : space === "pixel" ? n / H : n / H + 0.5);
    x1 = clamp(toX(x1), 0, 1); x2 = clamp(toX(x2), 0, 1);
    y1 = clamp(toY(y1), 0, 1); y2 = clamp(toY(y2), 0, 1);
    if (x1 > x2) [x1, x2] = [x2, x1];
    if (y1 > y2) [y1, y2] = [y2, y1];
    if (x2 - x1 < 0.001 || y2 - y1 < 0.001) return null;
    return normBox({ kind: it.label, caption: it.caption, text: it.text, palette: it.palette, x: x1, y: y1, w: x2 - x1, h: y2 - y1 }, true);
}

// "folder/name.png [input]" (ComfyUI combo value) -> /view query parts
function parseComboImage(v) {
    const m = String(v).match(/^(.*?)(?: \[(input|output|temp)\])?$/);
    const full = m[1];
    const i = full.lastIndexOf("/");
    return {
        filename: i >= 0 ? full.slice(i + 1) : full,
        subfolder: i >= 0 ? full.slice(0, i) : "",
        type: m[2] || "input",
    };
}

function viewUrl({ filename, subfolder, type }) {
    return api.apiURL("/view?" + new URLSearchParams({ filename, subfolder: subfolder || "", type: type || "input" }));
}

// Best-effort preview URL for a node feeding our `image` input, without executing anything.
function previewUrlFor(up) {
    try {
        const src = up.imgs?.[0]?.src;
        if (src) return src;
        const out = app.nodeOutputs?.[String(up.id)]?.images?.[0];
        if (out?.filename) return viewUrl(out);
        const wi = up.widgets?.find((w) => w.name === "image" && typeof w.value === "string" && w.value);
        if (wi) return viewUrl(parseComboImage(wi.value));
    } catch { /* ignore */ }
    return null;
}

// Number a simple upstream node (Primitive, Int constant...) is currently set to.
function numberFromNode(up, slot) {
    try {
        const out = up.outputs?.[slot];
        const ws = up.widgets || [];
        const named = ws.find((w) => w.name === out?.name && typeof w.value === "number");
        if (named) return Number(named.value);
        const nums = ws.filter((w) => typeof w.value === "number");
        const numericOut = /^(INT|FLOAT|NUMBER)$/i.test(String(out?.type || ""));
        if (nums.length === 1 && (numericOut || up.type === "PrimitiveNode")) return Number(nums[0].value);
    } catch { /* ignore */ }
    return null;
}

function setupNode(node) {
    const getW = (n) => node.widgets.find((w) => w.name === n);
    const dataW = getW("bbox_data");
    const wW = getW("width");
    const hW = getW("height");
    const capW = getW("summary_caption");

    // Hide the raw JSON widget; it still serialises with the workflow.
    dataW.type = "hidden";
    dataW.hidden = true;
    dataW.computeSize = () => [0, -4];

    const st = {
        boxes: [],        // z-order: index 0 = bottom, last = top
        sel: null,
        gridMode: "snap",  // off | display (visible only) | snap (visible + snapping) - new nodes start snapped
        swatches: COLOR_SWATCHES.slice(),   // the editable swatch list shown in the box editor
        swatchPreset: "default",            // preset the swatch list came from ("" = unsaved)
        gridSize: 32,
        gridStyle: "lines",
        round: false,
        margin: 0,        // template margin slider (px); only boxes spawned by a template follow it
        tplKind: "",       // force boxes added by templates to "object" | "text" ("" = as the template says)
        scaleAnchor: "c",  // pivot of the Boxes-tab scale slider
        tplId: "",         // template currently shown in the dropdown
        bg: null,
        bgSig: "",        // signature of the image source the background belongs to
        drag: null,
        dim: { width: null, height: null },        // live values when width/height are linked inputs
        execDim: { width: null, height: null },    // last values the backend actually used
    };
    let editor = null;    // {id, field, el} while the large text editor is open
    let pollTimer = null;
    let editKey = null;   // coalesces typing into a single undo step
    let hintTimer = null;
    let scaleBase = null;   // box rects captured when a scale-slider drag starts
    let menuEl = null;      // open swatch context menu
    let pickerEl = null;    // hidden colour input used to edit swatches
    const undoStack = [];
    const redoStack = [];

    // ------------------------------------------------------------------ state
    const W = () => Math.max(1, st.dim.width || Number(wW.value) || 512);
    const H = () => Math.max(1, st.dim.height || Number(hW.value) || 512);
    const selBox = () => st.boxes.find((b) => b.id === st.sel && !b.hidden) || null;
    const colorOf = (b) => b.palette[0] || GRAY;
    const visible = () => st.boxes.filter((b) => !b.hidden);
    const visNum = (b) => visible().indexOf(b) + 1;
    const gridOn = () => st.gridMode !== "off";
    const snapOn = () => st.gridMode === "snap";
    const snapshot = () => JSON.stringify({ boxes: st.boxes, sel: st.sel, margin: st.margin });

    function commit() {
        dataW.value = JSON.stringify({
            version: 5, grid: gridOn(), gridMode: st.gridMode, gridSize: st.gridSize, gridStyle: st.gridStyle, round: st.round, margin: st.margin, tplKind: st.tplKind, scaleAnchor: st.scaleAnchor, swatches: st.swatches, swatchPreset: st.swatchPreset, boxes: st.boxes,
        });
        node.graph?.setDirtyCanvas?.(true, true);
    }

    function load() {
        let d = {};
        try { d = JSON.parse(dataW.value || "{}"); } catch { d = {}; }
        const arr = Array.isArray(d) ? d : d.boxes || [];
        st.boxes = arr.map((b) => normBox(b));
        // default is Snap to Grid; older saves only had a boolean (true = show + snap, false = off)
        st.gridMode = GRID_MODES.some(([k]) => k === d.gridMode) ? d.gridMode : d.grid === false ? "off" : "snap";
        st.gridSize = d.gridSize > 1 ? d.gridSize : 32;
        st.gridStyle = GRID_STYLES.some(([k]) => k === d.gridStyle) ? d.gridStyle : "lines";
        st.round = !!d.round;
        st.margin = clamp(Math.round(+d.margin || 0), -MARGIN_LIMIT, MARGIN_LIMIT);
        st.tplKind = d.tplKind === "object" || d.tplKind === "text" ? d.tplKind : "";
        st.scaleAnchor = SCALE_ANCHORS.some((a) => a[0] === d.scaleAnchor) ? d.scaleAnchor : "c";
        scaleBase = null;
        const sw = Array.isArray(d.swatches) ? d.swatches.filter((c) => typeof c === "string" && HEX_RE.test(c)) : null;
        st.swatches = sw || COLOR_SWATCHES.slice();
        st.swatchPreset = typeof d.swatchPreset === "string" ? d.swatchPreset : sw ? "" : "default";
        if (!selBox()) st.sel = null;
        undoStack.length = 0; redoStack.length = 0; editKey = null;
        updateToolbar();
    }

    // ---------------------------------------------------------------- history
    function pushUndo(snap) {
        undoStack.push(snap || snapshot());
        if (undoStack.length > MAX_HISTORY) undoStack.shift();
        redoStack.length = 0;
        editKey = null;
        updateToolbar();
    }
    function beginEdit(key) {              // one undo step per continuous edit of the same field
        if (editKey !== key) { pushUndo(); editKey = key; }
    }
    function restoreSnap(s) {
        const d = JSON.parse(s);
        st.boxes = d.boxes.map((b) => normBox(b));
        st.sel = st.boxes.some((b) => b.id === d.sel && !b.hidden) ? d.sel : null;
        st.margin = clamp(Math.round(+d.margin || 0), -MARGIN_LIMIT, MARGIN_LIMIT);
        editKey = null;
        scaleBase = null;
        commit(); draw(); renderLayers(); renderProps(); updateToolbar();
    }
    function undo() {
        if (!undoStack.length) return;
        redoStack.push(snapshot());
        restoreSnap(undoStack.pop());
    }
    function redo() {
        if (!redoStack.length) return;
        undoStack.push(snapshot());
        restoreSnap(redoStack.pop());
    }

    // --------------------------------------------------------------------- DOM
    // Layout rule: every region is absolutely positioned inside `main`, and
    // `main` takes whatever height ComfyUI gives the widget (small minimum, flex-basis 0).
    // Content changes (layer rows, the property editor, selection) therefore can never
    // resize the canvas, and the widget never grows past the node.
    const root = el("div", {
        display: "flex", flexDirection: "column", gap: "4px", width: "100%", height: "100%",
        minHeight: "0", maxHeight: "100%", padding: `0 0 ${BOTTOM_PAD}px 0`, boxSizing: "border-box",
        color: "var(--input-text, #ddd)", fontSize: "12px", overflow: "hidden",
    });

    root.tabIndex = -1;
    root.style.position = "relative";   // anchors the swatch menu / editor overlays
    root.style.outline = "none";

    const rowStyle = { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", flex: "none", minHeight: "26px", paddingLeft: "10px", boxSizing: "border-box" };
    const panelBoxes = el("div", rowStyle);
    const panelGrid = el("div", rowStyle);
    const selStyle = { ...inputStyle(), width: "auto", padding: "2px 4px" };

    const gridBtn = btn("No Grid", "Click to cycle: No Grid → Display Only → Snap to Grid", () => {
        const i = GRID_MODES.findIndex(([k]) => k === st.gridMode);
        st.gridMode = GRID_MODES[(i + 1) % GRID_MODES.length][0];
        updateToolbar(); commit(); draw();
    });
    gridBtn.style.minWidth = "104px";
    const styleSel = el("select", selStyle, { title: "Grid style" });
    GRID_STYLES.forEach(([k, l]) => styleSel.append(el("option", {}, { value: k, textContent: l })));
    styleSel.addEventListener("change", () => {
        st.gridStyle = styleSel.value;
        if (st.gridMode === "off") st.gridMode = "display";                    // picking a style implies you want to see it
        updateToolbar(); commit(); draw();
    });
    const gridInput = el("input", { ...inputStyle(), width: "54px" }, { type: "number", min: 2, max: 1024, step: 1, value: 32, title: "Grid size (workspace px)" });
    gridInput.addEventListener("change", () => {
        st.gridSize = clamp(parseInt(gridInput.value) || 32, 2, 1024);
        updateToolbar(); commit(); draw();
    });
    const roundBtn = btn("", "Toggle rounded / square box borders", () => {
        st.round = !st.round; updateToolbar(); commit(); draw();
    });
    const undoBtn = btn("↶ Undo", "Undo (Ctrl+Z)", () => undo());
    const redoBtn = btn("↷ Redo", "Redo (Ctrl+Y / Ctrl+Shift+Z)", () => redo());
    panelGrid.append(gridBtn, styleSel, el("span", {}, { textContent: "size" }), gridInput);

    // row 3: templates + margin
    const panelTpl = el("div", rowStyle);
    const tplSel = el("select", selStyle, { title: "Quick layouts - replaces all boxes (undoable)" });
    tplSel.addEventListener("change", () => {
        st.tplId = tplSel.value;
        if (st.tplId) applyTemplate(st.tplId);
        updateToolbar();
    });
    const newTplBtn = btn("New Template", "Save the visible boxes (layout, type, text, description and colours) as a reusable template", () => saveTemplate());
    const delTplBtn = btn("Delete Template", "Delete the selected custom template (built-ins can't be deleted)", () => deleteTemplate());
    const marginSlider = el("input", { width: "150px", accentColor: "#4dabf7" }, {
        type: "range", min: -MARGIN_MAX, max: MARGIN_MAX, step: 1, value: 0,
        title: "Template margin: drag left/down to shrink, right/up to grow the boxes spawned by templates. Double-click to reset.",
    });
    // typed margin: Enter / leaving the box applies it, Esc cancels; junk reverts, big values clamp
    const marginInput = el("input", { ...inputStyle(), width: "58px", textAlign: "right" }, {
        type: "text", value: "0",
        title: "Template margin in px - type a value and press Enter (negative shrinks, positive grows)",
    });
    const commitMarginText = () => {
        const v = Math.round(parseFloat(marginInput.value));
        if (!Number.isFinite(v)) { marginInput.value = String(st.margin); return; }
        const next = clamp(v, -MARGIN_LIMIT, MARGIN_LIMIT);
        if (next !== st.margin) { pushUndo(); st.margin = next; applyMargin(); }
        updateToolbar();
    };
    marginInput.addEventListener("change", commitMarginText);
    marginInput.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") { e.preventDefault(); commitMarginText(); marginInput.blur?.(); }
        else if (e.key === "Escape") { marginInput.value = String(st.margin); marginInput.blur?.(); }
    });
    ["keyup", "pointerdown"].forEach((ev) => marginInput.addEventListener(ev, (e) => e.stopPropagation()));

    const tplKindSel = el("select", selStyle, { title: "Force every box a template adds to this type (existing boxes are not changed)" });
    [["", "As template"], ["object", "obj"], ["text", "text"]].forEach(([v, l]) => tplKindSel.append(el("option", {}, { value: v, textContent: l })));
    tplKindSel.addEventListener("change", () => { st.tplKind = tplKindSel.value; commit(); });
    marginSlider.addEventListener("input", () => {
        const v = parseInt(marginSlider.value) || 0;      // read first: pushUndo() refreshes the slider
        beginEdit("tplMargin");
        st.margin = v;
        applyMargin();
        updateToolbar();
    });
    marginSlider.addEventListener("change", () => { editKey = null; });
    marginSlider.addEventListener("dblclick", () => {
        if (st.margin === 0) return;
        pushUndo();
        st.margin = 0;
        applyMargin();
        updateToolbar();
    });
    panelTpl.append(tplSel, newTplBtn, delTplBtn, el("span", {}, { textContent: "box type" }), tplKindSel, el("span", {}, { textContent: "margin" }), marginSlider, marginInput, el("span", {}, { textContent: "px" }));

    const addBtn = btn("+ Box", "Add a box in the centre", () => {
        pushUndo();
        const b = makeBox(0.3, 0.3, 0.4, 0.4);
        st.boxes.push(b); st.sel = b.id; commit(); draw(); renderLayers(); renderProps();
    });
    const dupBtn = btn("Duplicate", "Duplicate the selected box (Ctrl+D)", () => duplicateSelected());
    const clearBtn = btn("Clear All", "Remove every bounding box, reset the template margin to 0 and clear the template selection", () => {
        if (!st.boxes.length && st.margin === 0 && !st.tplId) return;
        if (st.boxes.length || st.margin !== 0) pushUndo();
        st.boxes = []; st.sel = null; st.margin = 0; st.tplId = "";
        updateToolbar(); commit(); draw(); renderLayers(); renderProps();
    });
    const unhideBtn = btn("Unhide All", "Show every hidden box again", () => {
        if (!st.boxes.some((b) => b.hidden)) return;
        pushUndo();
        st.boxes.forEach((b) => { b.hidden = false; });
        commit(); draw(); renderLayers(); renderProps();
    });
    const importBtn = btn("Import JSON", "Load boxes from a JSON file (editor export or a bbox elements payload)", () => fileInput.click());
    const exportBtn = btn("Export JSON", "Save the boxes to a JSON file", () => exportJson());
    const fileInput = el("input", { display: "none" }, { type: "file", accept: ".json,application/json" });
    fileInput.addEventListener("change", async () => {
        const f = fileInput.files?.[0];
        fileInput.value = "";
        if (!f) return;
        try { importText(await f.text(), `Imported ${f.name}`); }
        catch (err) { flashHint(`Import failed: ${err.message || err}`); }
    });
    const copyBtn = btn("Copy", "Copy the current layout JSON to the clipboard", () => copyJson());
    const pasteBtn = btn("Paste", "Replace the canvas with the layout JSON on the clipboard (or press Ctrl+V on the canvas)", () => pasteJson());
    const hint = el("span", { opacity: 0.6, flex: "1 1 0", minWidth: "40px", textAlign: "right", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }, { textContent: HINT });
    // Scale: drag to rescale every box live (relative to the rects when the drag began, so you can
    // overshoot and come back); on release the slider springs back to 100% and the result is kept.
    const scaleSlider = el("input", { width: "130px", accentColor: "#4dabf7" }, {
        type: "range", min: 10, max: 300, step: 1, value: 100,
        title: "Rescale every box - drag, release to keep the result (the slider returns to 100%)",
    });
    const scaleVal = el("span", { minWidth: "40px", textAlign: "right" }, { textContent: "100%" });
    const scaleAnchorSel = el("select", selStyle, { title: "Pivot the scaling grows/shrinks from (a point on the bounding box of all boxes)" });
    SCALE_ANCHORS.forEach(([k, l]) => scaleAnchorSel.append(el("option", {}, { value: k, textContent: l })));
    scaleAnchorSel.addEventListener("change", () => { st.scaleAnchor = scaleAnchorSel.value; commit(); });
    scaleSlider.addEventListener("input", () => {
        const pct = parseInt(scaleSlider.value) || 100;
        if (!scaleBase) {
            if (!st.boxes.length) return;
            pushUndo();                                                  // the whole drag is one undo step
            scaleBase = st.boxes.map((b) => ({ id: b.id, x: b.x, y: b.y, w: b.w, h: b.h, tplBase: b.tplBase }));
        }
        scaleVal.textContent = pct + "%";
        applyScale(pct / 100);
    });
    scaleSlider.addEventListener("change", () => {
        scaleBase = null;
        scaleSlider.value = 100;
        scaleVal.textContent = "100%";
    });
    panelBoxes.append(addBtn, dupBtn, clearBtn, unhideBtn, roundBtn, el("span", {}, { textContent: "scale" }), scaleSlider, scaleVal, scaleAnchorSel);
    const panelData = el("div", rowStyle);
    panelData.append(importBtn, exportBtn, copyBtn, pasteBtn, fileInput);

    function flashHint(msg) {
        hint.textContent = msg;
        clearTimeout(hintTimer);
        hintTimer = setTimeout(() => { hint.textContent = HINT; }, 4000);
    }

    const main = el("div", { position: "relative", flex: "1 1 0", minHeight: MAIN_MIN_H + "px" });
    const canvasWrap = el("div", {
        position: "absolute", left: "0", top: "0", bottom: "0", right: (SIDE_W + 8) + "px",
        background: "#111", borderRadius: "4px", overflow: "hidden",
    });
    const canvas = el("canvas", { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", outline: "none", touchAction: "none" }, { tabIndex: 0 });
    canvasWrap.append(canvas);

    const side = el("div", {
        position: "absolute", right: "0", top: "0", bottom: "0", width: SIDE_W + "px",
        display: "flex", flexDirection: "column", gap: "6px", overflow: "hidden",
    });
    const layerTitle = el("div", { fontWeight: "bold", flex: "none" }, { textContent: "Layers (top → bottom)" });
    const layerList = el("div", {
        flex: "0 1 auto", minHeight: "0", maxHeight: LIST_MAX_H + "px", overflowY: "auto", border: "1px solid var(--border-color, #555)",
        borderRadius: "4px", background: "var(--comfy-input-bg, #222)",
    });
    const props = el("div", {
        flex: "1 1 0", minHeight: PROPS_MIN_H + "px", overflowY: "auto", overflowX: "hidden",
        display: "flex", flexDirection: "column", gap: "4px",
    });
    side.append(layerTitle, layerList, props);
    main.append(canvasWrap, side);
    // ---- toolbar tabs: one panel visible at a time; Undo/Redo and the status hint stay always visible
    const TABS = [
        ["boxes", "Boxes", panelBoxes, "Add, duplicate, clear and unhide boxes; box corner style"],
        ["grid", "Grid", panelGrid, "Grid display, style and snapping"],
        ["tpl", "Templates", panelTpl, "Layout templates and margin"],
        ["data", "Data", panelData, "Import, export, copy and paste layouts as JSON"],
    ];
    let activeTab = "boxes";
    try { const t = localStorage.getItem(TAB_KEY); if (TABS.some(([k]) => k === t)) activeTab = t; } catch { /* ignore */ }
    const tabBtns = {};
    const tabGroup = el("div", { display: "flex", gap: "2px", flex: "none" });
    TABS.forEach(([k, label, , tip]) => {
        const b = el("button", {
            padding: "3px 12px", cursor: "pointer", fontSize: "12px", whiteSpace: "nowrap",
            color: "var(--input-text, #ddd)", border: "1px solid var(--border-color, #555)", borderRadius: "4px",
        }, { textContent: label, title: tip });
        b.addEventListener("click", (e) => { e.preventDefault(); setToolTab(k); });
        tabBtns[k] = b;
        tabGroup.append(b);
    });
    function setToolTab(k) {
        activeTab = k;
        closeMenu();
        TABS.forEach(([key, , panel]) => { panel.style.display = key === k ? "flex" : "none"; });
        for (const [key, b] of Object.entries(tabBtns)) {
            const on = key === k;
            b.style.background = on ? "var(--comfy-input-bg, #444)" : "transparent";
            b.style.opacity = on ? 1 : 0.65;
            b.style.fontWeight = on ? "bold" : "normal";
            b.style.borderBottom = on ? "2px solid #4dabf7" : "2px solid transparent";
        }
        try { localStorage.setItem(TAB_KEY, k); } catch { /* ignore */ }
    }
    const tabBar = el("div", { display: "flex", alignItems: "center", gap: "6px", flex: "none", minHeight: "28px", paddingLeft: "10px", boxSizing: "border-box" });
    tabBar.append(tabGroup, undoBtn, redoBtn, hint);
    setToolTab(activeTab);
    root.append(tabBar, panelBoxes, panelGrid, panelTpl, panelData, main);

    function updateToolbar() {
        gridBtn.textContent = (GRID_MODES.find(([k]) => k === st.gridMode) || GRID_MODES[0])[1];
        gridBtn.style.outline = st.gridMode === "snap" ? "2px solid #50fa7b" : st.gridMode === "display" ? "2px solid #4dabf7" : "none";
        styleSel.value = st.gridStyle;
        gridInput.value = st.gridSize;
        const guide = !!GUIDES[st.gridStyle];
        gridInput.disabled = guide;
        gridInput.style.opacity = guide ? 0.4 : 1;
        roundBtn.textContent = st.round ? "▢ Rounded" : "□ Square";
        setEnabled(undoBtn, undoStack.length > 0);
        setEnabled(redoBtn, redoStack.length > 0);
        tabBtns.grid.textContent = "Grid" + ({ off: "", display: " (Display)", snap: " (Snap)" }[st.gridMode] || "");
        tabBtns.grid.style.color = st.gridMode === "snap" ? "#50fa7b" : st.gridMode === "display" ? "#4dabf7" : "var(--input-text, #ddd)";
        marginSlider.value = st.margin;
        marginInput.value = String(st.margin);
        tplKindSel.value = st.tplKind;
        scaleAnchorSel.value = st.scaleAnchor;
        if (st.tplId && !TEMPLATES.some((t) => t[0] === st.tplId) && !library.items.some((t) => t.id === st.tplId)) st.tplId = "";
        tplSel.value = st.tplId || "";
        setEnabled(delTplBtn, library.items.some((t) => t.id === st.tplId));
    }

    // ----------------------------------------------------------------- helpers
    function makeBox(x, y, w, h) {
        // Colorless by default: empty palette.
        return { id: newId(), kind: "object", caption: "", text: "", palette: [], hidden: false, x, y, w, h };
    }

    // -> [{ r: [x, y, w, h], p: { kind, caption, text, palette } | null }, ...]  (p is null for built-ins)
    function templateBoxes(id) {
        const builtin = TEMPLATES.find((t) => t[0] === id);
        if (builtin) return builtin[2]().map((r) => ({ r, p: null }));
        const custom = library.items.find((t) => t.id === id);
        if (!custom) return null;
        const out = [];
        custom.rects.forEach((r, i) => {
            if (Array.isArray(r) && r.length === 4 && r.every((n) => Number.isFinite(+n))) out.push({ r: r.map(Number), p: custom.props?.[i] || null });
        });
        return out;
    }

    // Template cell + margin (px): positive grows the box outward, negative shrinks it inward.
    function marginRect(base, m) {
        const dx = m / W(), dy = m / H();
        const fix = (lo, hi) => {
            if (hi - lo < MIN_SIZE) { const c = (lo + hi) / 2; lo = c - MIN_SIZE / 2; hi = c + MIN_SIZE / 2; }
            return [clamp(lo, 0, 1), clamp(hi, 0, 1)];
        };
        const [x1, x2] = fix(base.x - dx, base.x + base.w + dx);
        const [y1, y2] = fix(base.y - dy, base.y + base.h + dy);
        return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }

    // Re-lay-out every box that still belongs to a template (hand-edited boxes are left alone).
    function applyMargin() {
        for (const b of st.boxes) if (b.tplBase) Object.assign(b, marginRect(b.tplBase, st.margin));
        commit(); draw();
    }

    // Scale every box about a pivot on the bounding box of all boxes (hidden ones included).
    // Always computed from the rects captured when the drag started, clamped to the canvas.
    function applyScale(f) {
        if (!scaleBase?.length) return;
        const anchor = SCALE_ANCHORS.find((a) => a[0] === st.scaleAnchor) || SCALE_ANCHORS[4];
        let x1 = 1, y1 = 1, x2 = 0, y2 = 0;
        for (const r of scaleBase) {
            x1 = Math.min(x1, r.x); y1 = Math.min(y1, r.y);
            x2 = Math.max(x2, r.x + r.w); y2 = Math.max(y2, r.y + r.h);
        }
        const px = x1 + (x2 - x1) * anchor[2], py = y1 + (y2 - y1) * anchor[3];
        const fit = (lo, hi) => {
            lo = clamp(lo, 0, 1); hi = clamp(hi, 0, 1);
            if (hi - lo < MIN_SIZE) { const c = clamp((lo + hi) / 2, MIN_SIZE / 2, 1 - MIN_SIZE / 2); lo = c - MIN_SIZE / 2; hi = c + MIN_SIZE / 2; }
            return [lo, hi];
        };
        for (const r of scaleBase) {
            const b = st.boxes.find((x) => x.id === r.id);
            if (!b) continue;
            const [bx1, bx2] = fit(px + (r.x - px) * f, px + (r.x + r.w - px) * f);
            const [by1, by2] = fit(py + (r.y - py) * f, py + (r.y + r.h - py) * f);
            Object.assign(b, { x: bx1, y: by1, w: bx2 - bx1, h: by2 - by1 });
            // a rescaled box is hand-placed and stops following the template margin (back at 100% it rejoins)
            if (f === 1 && r.tplBase) b.tplBase = r.tplBase; else delete b.tplBase;
        }
        commit(); draw();
    }

    function applyTemplate(id) {
        const items = templateBoxes(id);
        if (!items || !items.length) return;
        pushUndo();
        st.boxes = items.map(({ r: [x, y, w, h], p }) => {
            const b = makeBox(x, y, w, h);
            if (p) {
                b.kind = p.kind === "text" ? "text" : "object";
                b.caption = String(p.caption ?? "");
                b.text = String(p.text ?? "");
                b.palette = (Array.isArray(p.palette) ? p.palette : []).filter((c) => typeof c === "string" && HEX_RE.test(c)).slice(0, MAX_PALETTE);
            }
            if (st.tplKind) b.kind = st.tplKind;
            b.tplBase = { x, y, w, h };
            Object.assign(b, marginRect(b.tplBase, st.margin));
            return b;
        });
        st.sel = null;
        commit(); draw(); renderLayers(); renderProps();
    }

    function saveTemplate() {
        const src = visible();
        if (!src.length) { flashHint("Nothing to save - draw some boxes first"); return; }
        const name = (window.prompt("Template name", `My template ${library.items.length + 1}`) || "").trim();
        if (!name) return;
        const r4 = (v) => Math.round(v * 10000) / 10000;
        // save the un-margined cell when the box still follows a template, otherwise its current rect
        const rects = src.map((b) => { const g = b.tplBase || b; return [r4(g.x), r4(g.y), r4(g.w), r4(g.h)]; });
        const props = src.map((b) => ({ kind: b.kind, caption: b.caption, text: b.text, palette: b.palette.slice() }));
        const existing = library.items.find((t) => t.label.toLowerCase() === name.toLowerCase());
        let id;
        if (existing) { existing.rects = rects; existing.props = props; id = existing.id; }
        else { id = "u" + Date.now().toString(36) + (uid++); library.items.push({ id, label: name, rects, props }); }
        st.tplId = id;
        library.save();                      // notifies every node so each rebuilds its dropdown
        flashHint(`Saved template "${name}"`);
    }

    function deleteTemplate() {
        const t = library.items.find((t) => t.id === st.tplId);
        if (!t) return;
        if (!window.confirm(`Delete template "${t.label}"?`)) return;
        library.items = library.items.filter((x) => x.id !== t.id);
        st.tplId = "";
        library.save();
        flashHint(`Deleted template "${t.label}"`);
    }

    function rebuildTemplateOptions() {
        tplSel.replaceChildren();
        tplSel.append(el("option", {}, { value: "", textContent: "Templates…" }));
        const g1 = el("optgroup", {}, { label: "Built-in" });
        TEMPLATES.forEach(([k, l]) => g1.append(el("option", {}, { value: k, textContent: l })));
        tplSel.append(g1);
        if (library.items.length) {
            const g2 = el("optgroup", {}, { label: "Custom" });
            library.items.forEach((t) => g2.append(el("option", {}, { value: t.id, textContent: t.label })));
            tplSel.append(g2);
        }
        updateToolbar();
    }

    function layout() {
        const cw = canvas.clientWidth, ch = canvas.clientHeight, padPx = 8;
        const ar = W() / H();
        let dw = cw - padPx * 2, dh = dw / ar;
        if (dh > ch - padPx * 2) { dh = ch - padPx * 2; dw = dh * ar; }
        return { ox: (cw - dw) / 2, oy: (ch - dh) / 2, dw: Math.max(1, dw), dh: Math.max(1, dh), cw, ch };
    }

    function toNorm(e) {
        const r = canvas.getBoundingClientRect();
        const sx = canvas.clientWidth / (r.width || 1), sy = canvas.clientHeight / (r.height || 1);
        const L = layout();
        return {
            x: ((e.clientX - r.left) * sx - L.ox) / L.dw,
            y: ((e.clientY - r.top) * sy - L.oy) / L.dh,
            L,
        };
    }

    const snap = (v, axis) => {
        if (!snapOn()) return v;
        const guides = GUIDES[st.gridStyle];
        if (guides) {                          // magnetic: only within ~10 screen px of a guide
            const L = layout();
            let best = v, bd = 10 / (axis === "x" ? L.dw : L.dh);
            for (const g of guides) if (Math.abs(v - g) < bd) { bd = Math.abs(v - g); best = g; }
            return best;
        }
        const size = axis === "x" ? W() : H();
        return clamp(Math.round((v * size) / st.gridSize) * st.gridSize / size, 0, 1);
    };

    const handlePoints = (b) => {
        const xm = b.x + b.w / 2, ym = b.y + b.h / 2, x2 = b.x + b.w, y2 = b.y + b.h;
        return [
            ["nw", b.x, b.y], ["n", xm, b.y], ["ne", x2, b.y], ["e", x2, ym],
            ["se", x2, y2], ["s", xm, y2], ["sw", b.x, y2], ["w", b.x, ym],
        ];
    };
    const CURSORS = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };

    function hitHandle(p) {
        const b = selBox();
        if (!b) return null;
        for (const [name, hx, hy] of handlePoints(b)) {
            const dx = (p.x - hx) * p.L.dw, dy = (p.y - hy) * p.L.dh;
            if (Math.abs(dx) <= HANDLE_PX + 2 && Math.abs(dy) <= HANDLE_PX + 2) return name;
        }
        return null;
    }

    const contains = (b, p) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
    const hitsAt = (p) => {                       // hidden boxes are never hit
        const out = [];
        for (let i = st.boxes.length - 1; i >= 0; i--) if (!st.boxes[i].hidden && contains(st.boxes[i], p)) out.push(st.boxes[i]);
        return out; // top-most first
    };

    // ------------------------------------------------------------------ render
    function pathBox(ctx, x, y, w, h, r) {
        ctx.beginPath();
        if (r > 0 && ctx.roundRect) ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
        else ctx.rect(x, y, w, h);
    }

    function drawGrid(ctx, L) {
        if (!gridOn()) return;
        const style = st.gridStyle;
        ctx.save();
        ctx.beginPath(); ctx.rect(L.ox, L.oy, L.dw, L.dh); ctx.clip();
        const guideLine = (fx, fy, alpha, dash) => {
            ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
            ctx.lineWidth = 1;
            ctx.setLineDash(dash || []);
            ctx.beginPath();
            if (fx != null) { ctx.moveTo(L.ox + fx * L.dw, L.oy); ctx.lineTo(L.ox + fx * L.dw, L.oy + L.dh); }
            if (fy != null) { ctx.moveTo(L.ox, L.oy + fy * L.dh); ctx.lineTo(L.ox + L.dw, L.oy + fy * L.dh); }
            ctx.stroke();
            ctx.setLineDash([]);
        };
        if (style === "center") {
            guideLine(0.5, null, 0.5, [6, 4]); guideLine(null, 0.5, 0.5, [6, 4]);
        } else if (style === "thirds") {
            [1 / 3, 2 / 3].forEach((f) => { guideLine(f, null, 0.4); guideLine(null, f, 0.4); });
        } else {
            const sx = (st.gridSize / W()) * L.dw, sy = (st.gridSize / H()) * L.dh;
            let kx = 1; while (sx * kx < 6) kx *= 2;
            let ky = 1; while (sy * ky < 6) ky *= 2;
            const stepX = sx * kx, stepY = sy * ky;
            if (style === "lines") {
                ctx.strokeStyle = "rgba(255,255,255,0.16)";
                ctx.lineWidth = 1;
                ctx.beginPath();
                for (let x = 0; x <= L.dw + 0.5; x += stepX) { ctx.moveTo(L.ox + x, L.oy); ctx.lineTo(L.ox + x, L.oy + L.dh); }
                for (let y = 0; y <= L.dh + 0.5; y += stepY) { ctx.moveTo(L.ox, L.oy + y); ctx.lineTo(L.ox + L.dw, L.oy + y); }
                ctx.stroke();
            } else if (style === "crosses") {
                ctx.strokeStyle = "rgba(255,255,255,0.5)";
                ctx.lineWidth = 1;
                ctx.beginPath();
                for (let x = 0; x <= L.dw + 0.5; x += stepX) {
                    for (let y = 0; y <= L.dh + 0.5; y += stepY) {
                        const px = L.ox + x, py = L.oy + y;
                        ctx.moveTo(px - 3, py); ctx.lineTo(px + 3, py);
                        ctx.moveTo(px, py - 3); ctx.lineTo(px, py + 3);
                    }
                }
                ctx.stroke();
            } else if (style === "checker") {
                ctx.fillStyle = "rgba(255,255,255,0.07)";
                for (let i = 0, x = 0; x < L.dw; x += stepX, i++) {
                    for (let j = 0, y = 0; y < L.dh; y += stepY, j++) {
                        if ((i + j) % 2 === 0) ctx.fillRect(L.ox + x, L.oy + y, Math.min(stepX, L.dw - x), Math.min(stepY, L.dh - y));
                    }
                }
            } else {                                   // dots
                ctx.fillStyle = "rgba(255,255,255,0.55)";
                for (let x = 0; x <= L.dw + 0.5; x += stepX) {
                    for (let y = 0; y <= L.dh + 0.5; y += stepY) ctx.fillRect(L.ox + x - 1, L.oy + y - 1, 2, 2);
                }
            }
        }
        ctx.restore();
    }

    // num === null -> hidden box: always drawn behind, 25% opacity, dotted border, no label
    function drawBox(ctx, L, b, rad, num) {
        const hidden = num === null;
        const colored = b.palette.length > 0;
        const col = colorOf(b);
        const x = L.ox + b.x * L.dw, y = L.oy + b.y * L.dh, w = b.w * L.dw, h = b.h * L.dh;
        const selected = !hidden && b.id === st.sel;

        ctx.save();
        if (hidden) ctx.globalAlpha = 0.25;
        pathBox(ctx, x, y, w, h, rad);
        ctx.fillStyle = colored ? hexToRgba(col, selected ? 0.28 : 0.16) : `rgba(255,255,255,${selected ? 0.12 : 0.05})`;
        ctx.fill();
        ctx.lineWidth = hidden ? 1.5 : colored ? 2 : 1.5;
        ctx.strokeStyle = col;
        ctx.setLineDash(hidden ? [3, 3] : []);
        ctx.stroke();
        ctx.setLineDash([]);

        if (!hidden) {
            ctx.save();
            pathBox(ctx, x, y, w, h, rad);
            ctx.clip();
            const tag = pad2(num);
            ctx.font = "bold 11px sans-serif";
            const tw = Math.min(ctx.measureText(tag).width + 8, Math.max(w, 24));
            ctx.fillStyle = colored ? col : "#666";
            ctx.fillRect(x, y, tw, 16);
            ctx.fillStyle = colored ? "#000" : "#fff";
            ctx.fillText(tag, x + 4, y + 12, tw - 6);

            const content = boxContent(b);
            if (content && w > 30 && h > 34) {
                ctx.font = "11px sans-serif";
                ctx.fillStyle = "rgba(255,255,255,0.88)";
                const lines = wrapText(ctx, content, w - 10);
                const maxLines = Math.max(0, Math.floor((h - 22) / 13));
                lines.slice(0, maxLines).forEach((ln, k) => ctx.fillText(ln, x + 5, y + 30 + k * 13));
            }
            ctx.restore();
        }
        ctx.restore();
    }

    function draw() {
        const dpr = window.devicePixelRatio || 1;
        const cw = canvas.clientWidth, ch = canvas.clientHeight;
        if (!cw || !ch) return;
        if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
            canvas.width = Math.round(cw * dpr);
            canvas.height = Math.round(ch * dpr);
        }
        const ctx = canvas.getContext("2d");
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cw, ch);
        const L = layout();

        ctx.fillStyle = "#262626";
        ctx.fillRect(L.ox, L.oy, L.dw, L.dh);
        if (st.bg) ctx.drawImage(st.bg, L.ox, L.oy, L.dw, L.dh);

        drawGrid(ctx, L);

        const rad = st.round ? Math.max(2, RADIUS_K * Math.min(L.dw, L.dh)) : 0;
        ctx.save();
        ctx.beginPath(); ctx.rect(L.ox, L.oy, L.dw, L.dh); ctx.clip();
        st.boxes.forEach((b) => { if (b.hidden) drawBox(ctx, L, b, rad, null); });   // hidden: behind everything
        let n = 0;
        st.boxes.forEach((b) => { if (!b.hidden) drawBox(ctx, L, b, rad, ++n); });
        ctx.restore();

        const s = selBox();
        if (s) {
            const x = L.ox + s.x * L.dw, y = L.oy + s.y * L.dh, w = s.w * L.dw, h = s.h * L.dh;
            ctx.setLineDash([5, 3]);
            ctx.lineWidth = 1;
            ctx.strokeStyle = "#fff";
            pathBox(ctx, x - 1, y - 1, w + 2, h + 2, rad ? rad + 1 : 0);
            ctx.stroke();
            ctx.setLineDash([]);
            for (const [, hx, hy] of handlePoints(s)) {
                const px = L.ox + hx * L.dw, py = L.oy + hy * L.dh;
                ctx.fillStyle = "#fff";
                ctx.fillRect(px - 4, py - 4, 8, 8);
                ctx.strokeStyle = "#000";
                ctx.strokeRect(px - 4, py - 4, 8, 8);
            }
        }

        ctx.strokeStyle = "rgba(255,255,255,0.25)";
        ctx.lineWidth = 1;
        ctx.strokeRect(L.ox + 0.5, L.oy + 0.5, L.dw, L.dh);
        ctx.fillStyle = "rgba(255,255,255,0.5)";
        ctx.font = "10px sans-serif";
        const linked = st.dim.width || st.dim.height ? " · linked" : "";
        ctx.fillText(`${W()} × ${H()}${linked}`, L.ox + 4, L.oy + L.dh - 5);
    }

    // ---------------------------------------------------------- pointer events
    canvas.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        canvas.focus();
        canvas.setPointerCapture(e.pointerId);
        const p = toNorm(e);
        const before = snapshot(), beforeBoxes = JSON.stringify(st.boxes);

        const hh = hitHandle(p);
        if (hh) {
            st.drag = { mode: "resize", handle: hh, orig: { ...selBox() }, before, beforeBoxes };
            return;
        }

        const hits = hitsAt(p);
        if (hits.length) {
            const cur = selBox();
            const target = cur && contains(cur, p) ? cur : hits[0];
            // Alt+click (no drag) cycles to the next overlapping box - applied on release;
            // Alt+drag clones the box instead (see pointermove).
            let altCycle = null;
            if (e.altKey && hits.length > 1) {
                const idx = cur ? hits.findIndex((h) => h.id === cur.id) : -1;
                altCycle = hits[(idx + 1) % hits.length];
            }
            st.sel = target.id;
            st.drag = { mode: "move", start: p, orig: { ...target }, before, beforeBoxes, altCycle, moved: false, clone: null };
            draw(); renderLayers(); renderProps();
            return;
        }

        st.sel = null;
        const sx = snap(clamp(p.x, 0, 1), "x"), sy = snap(clamp(p.y, 0, 1), "y");
        st.drag = { mode: "draw", sx, sy, box: null, before, beforeBoxes };
        draw(); renderLayers(); renderProps();
    });

    canvas.addEventListener("pointermove", (e) => {
        const p = toNorm(e);
        const d = st.drag;
        if (!d) {
            const hh = hitHandle(p);
            canvas.style.cursor = hh ? CURSORS[hh] : hitsAt(p).length ? "move" : "crosshair";
            return;
        }
        e.stopPropagation();

        if (d.mode === "draw") {
            const ex = snap(clamp(p.x, 0, 1), "x"), ey = snap(clamp(p.y, 0, 1), "y");
            const x1 = Math.min(d.sx, ex), x2 = Math.max(d.sx, ex);
            const y1 = Math.min(d.sy, ey), y2 = Math.max(d.sy, ey);
            if (!d.box) {
                if (x2 - x1 < 0.003 && y2 - y1 < 0.003) return;
                d.box = makeBox(x1, y1, x2 - x1, y2 - y1);
                st.boxes.push(d.box);
                st.sel = d.box.id;
            }
            Object.assign(d.box, { x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
        } else if (d.mode === "move") {
            const o = d.orig, b = selBox();
            if (!b) return;
            if (!d.moved && Math.hypot((p.x - d.start.x) * p.L.dw, (p.y - d.start.y) * p.L.dh) > 3) d.moved = true;
            if (d.moved && e.altKey && !d.clone) {
                // Alt held while dragging: leave a copy where the box started, keep dragging the box
                const c = { ...b, id: newId(), palette: b.palette.slice(), x: o.x, y: o.y, w: o.w, h: o.h };
                if (c.tplBase) c.tplBase = { ...c.tplBase };
                st.boxes.splice(st.boxes.indexOf(b), 0, c);
                d.clone = c;
            } else if (!e.altKey && d.clone) {
                // Alt released again before dropping: no clone after all
                st.boxes = st.boxes.filter((x) => x.id !== d.clone.id);
                d.clone = null;
            }
            let nx = o.x + (p.x - d.start.x), ny = o.y + (p.y - d.start.y);
            nx = snap(nx, "x"); ny = snap(ny, "y");
            b.x = clamp(nx, 0, 1 - o.w);
            b.y = clamp(ny, 0, 1 - o.h);
        } else if (d.mode === "resize") {
            const o = d.orig, b = selBox();
            if (!b) return;
            let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
            const px = snap(clamp(p.x, 0, 1), "x"), py = snap(clamp(p.y, 0, 1), "y");
            if (d.handle.includes("w")) x1 = px;
            if (d.handle.includes("e")) x2 = px;
            if (d.handle.includes("n")) y1 = py;
            if (d.handle.includes("s")) y2 = py;
            if (x1 > x2) [x1, x2] = [x2, x1];
            if (y1 > y2) [y1, y2] = [y2, y1];
            if (x2 - x1 < MIN_SIZE) { if (d.handle.includes("w")) x1 = x2 - MIN_SIZE; else x2 = x1 + MIN_SIZE; }
            if (y2 - y1 < MIN_SIZE) { if (d.handle.includes("n")) y1 = y2 - MIN_SIZE; else y2 = y1 + MIN_SIZE; }
            Object.assign(b, { x: clamp(x1, 0, 1), y: clamp(y1, 0, 1), w: clamp(x2, 0, 1) - clamp(x1, 0, 1), h: clamp(y2, 0, 1) - clamp(y1, 0, 1) });
        }
        draw();
    });

    const endDrag = (e) => {
        if (!st.drag) return;
        try { canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
        const d = st.drag;
        st.drag = null;
        if (d.mode === "draw" && d.box && (d.box.w < MIN_SIZE || d.box.h < MIN_SIZE)) {
            st.boxes = st.boxes.filter((b) => b.id !== d.box.id);
            st.sel = null;
        }
        if (d.mode === "move" && d.altCycle && !d.moved && !d.clone) st.sel = d.altCycle.id;
        if (JSON.stringify(st.boxes) !== d.beforeBoxes) {
            if (d.mode !== "draw") { const mb = selBox(); if (mb) delete mb.tplBase; }   // now hand-placed
            pushUndo(d.before);                                                           // one undo step per gesture
        }
        commit(); draw(); renderLayers(); renderProps();
    };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);

    // Double-click a box: open the large editor for its description (or its text, for text boxes).
    canvas.addEventListener("dblclick", (e) => {
        e.preventDefault(); e.stopPropagation();
        const p = toNorm(e);
        const hits = hitsAt(p);
        if (!hits.length) return;
        const cur = selBox();
        const b = cur && contains(cur, p) ? cur : hits[0];
        st.sel = b.id;
        draw(); renderLayers(); renderProps();
        openEditor(b.kind === "text" ? "text" : "caption");
    });

    canvas.addEventListener("keydown", (e) => {
        const mod = e.ctrlKey || e.metaKey;
        const k = e.key.toLowerCase();
        if ((e.key === "Delete" || e.key === "Backspace") && st.sel) {
            e.preventDefault(); e.stopPropagation();
            deleteSelected();
        } else if (mod && k === "d" && st.sel) {
            e.preventDefault(); e.stopPropagation();
            duplicateSelected();
        } else if (mod && k === "z") {
            e.preventDefault(); e.stopPropagation();
            if (e.shiftKey) redo(); else undo();
        } else if (mod && k === "y") {
            e.preventDefault(); e.stopPropagation();
            redo();
        }
    });

    function deleteSelected() {
        if (!st.sel) return;
        pushUndo();
        st.boxes = st.boxes.filter((b) => b.id !== st.sel);
        st.sel = null;
        commit(); draw(); renderLayers(); renderProps();
    }

    // ------------------------------------------------------------------ layers
    // Reordering only considers visible boxes, so a hidden box in between never "eats" a move.
    function moveLayer(id, how) {
        const i = st.boxes.findIndex((b) => b.id === id);
        if (i < 0) return;
        const vis = st.boxes.map((_, k) => k).filter((k) => !st.boxes[k].hidden);
        const pos = vis.indexOf(i);
        let target = -1;
        if (how === "up" && pos < vis.length - 1) target = vis[pos + 1];
        else if (how === "top" && pos < vis.length - 1) target = vis[vis.length - 1];
        else if (how === "down" && pos > 0) target = vis[pos - 1];
        else if (how === "bottom" && pos > 0) target = vis[0];
        if (target < 0) return;
        pushUndo();
        const [b] = st.boxes.splice(i, 1);
        st.boxes.splice(target, 0, b);
        commit(); draw(); renderLayers();
    }

    function toggleHidden(b) {
        pushUndo();
        b.hidden = !b.hidden;
        if (b.hidden && st.sel === b.id) st.sel = null;
        commit(); draw(); renderLayers(); renderProps();
    }

    function layerRow(b, num) {
        const hidden = num === null;
        const row = el("div", {
            display: "flex", alignItems: "center", gap: "4px", padding: "3px 4px", cursor: hidden ? "default" : "pointer",
            background: b.id === st.sel ? "rgba(77,171,247,0.25)" : "transparent",
            borderBottom: "1px solid rgba(255,255,255,0.06)", opacity: hidden ? 0.55 : 1,
        });
        const eye = el("span", { cursor: "pointer", display: "inline-flex", flex: "none", padding: "0 2px" }, {
            title: hidden ? "Show box" : "Hide box (excluded from output)",
        });
        eye.innerHTML = hidden ? EYE_OFF : EYE_ON;       // static icon markup
        eye.addEventListener("click", (ev) => { ev.stopPropagation(); toggleHidden(b); });

        const sw = el("span", {
            width: "12px", height: "12px", flex: "none", borderRadius: "2px", boxSizing: "border-box",
            background: b.palette.length ? b.palette[0] : "transparent",
            border: b.palette.length ? "none" : "1px dashed " + GRAY,
        });
        const preview = boxContent(b);
        const name = el("span", { flex: "1", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, {
            textContent: `${hidden ? "··" : pad2(num)} ${b.kind === "text" ? "[text]" : "[obj]"}${preview ? " " + preview : ""}`,
            title: preview,
        });
        row.append(eye, sw, name);
        if (!hidden) {
            const mk = (t, title, how) => {
                const x = btn(t, title, (ev) => { ev.stopPropagation(); moveLayer(b.id, how); });
                x.style.padding = "0 4px";
                return x;
            };
            row.append(mk("⤒", "Bring to top", "top"), mk("▲", "Move up", "up"), mk("▼", "Move down", "down"), mk("⤓", "Send to bottom", "bottom"));
            row.addEventListener("click", () => { st.sel = b.id; draw(); renderLayers(); renderProps(); });
        }
        return row;
    }

    function renderLayers() {
        layerList.replaceChildren();
        setEnabled(unhideBtn, st.boxes.some((b) => b.hidden));
        if (!st.boxes.length) {
            layerList.append(el("div", { padding: "6px", opacity: 0.5 }, { textContent: "No boxes yet" }));
            return;
        }
        const vis = visible();
        for (let i = vis.length - 1; i >= 0; i--) layerList.append(layerRow(vis[i], i + 1));
        const hid = st.boxes.filter((b) => b.hidden);
        if (hid.length) {
            layerList.append(el("div", { padding: "3px 6px", opacity: 0.5, fontSize: "11px" }, { textContent: "Hidden (not in output)" }));
            hid.forEach((b) => layerList.append(layerRow(b, null)));
        }
    }

    // -------------------------------------------------------------- properties
    function duplicateSelected() {
        const b = selBox();
        if (!b) return;
        pushUndo();
        let dx = snapOn() && !GUIDES[st.gridStyle] ? st.gridSize / W() : 0.03;
        let dy = snapOn() && !GUIDES[st.gridStyle] ? st.gridSize / H() : 0.03;
        if (b.x + b.w + dx > 1) dx = -dx;
        if (b.y + b.h + dy > 1) dy = -dy;
        const c = {
            ...b, id: newId(), palette: b.palette.slice(),
            x: clamp(b.x + dx, 0, 1 - b.w), y: clamp(b.y + dy, 0, 1 - b.h),
        };
        delete c.tplBase;                                  // a duplicate is hand-placed
        st.boxes.splice(st.boxes.indexOf(b) + 1, 0, c);   // directly above the original
        st.sel = c.id;
        commit(); draw(); renderLayers(); renderProps();
    }

    const stopKeys = (t) => ["keydown", "keyup", "pointerdown"].forEach((ev) => t.addEventListener(ev, (e) => e.stopPropagation()));

    function placeholderFor(b, key) {
        if (key === "text") return "text to render (verbatim)";
        return b.kind === "text" ? "describe the text / its container" : "describe the object";
    }

    function closeEditor() {
        if (!editor) return;
        editor.el.remove();
        editor = null;
        renderProps();
    }

    // Large editor that overlays the canvas area (absolute, so it never affects layout).
    function openEditor(key) {
        const b = selBox();
        if (!b) return;
        if (editor) { editor.el.remove(); editor = null; }
        const overlay = el("div", {
            position: "absolute", left: "0", top: "0", bottom: "0", right: (SIDE_W + 8) + "px",
            zIndex: "5", display: "flex", flexDirection: "column", gap: "6px", padding: "8px",
            boxSizing: "border-box", background: "var(--comfy-menu-bg, #1b1b1b)",
            border: "1px solid var(--border-color, #555)", borderRadius: "4px",
        });
        const head = el("div", { display: "flex", alignItems: "center", gap: "8px", flex: "none" });
        head.append(
            el("b", { flex: "1" }, { textContent: `${pad2(visNum(b))} · ${key === "text" ? "Text (rendered verbatim)" : "Description"}` }),
            btn("Done", "Close (Esc)", closeEditor),
        );
        const ta = el("textarea", { ...inputStyle(), flex: "1", minHeight: "0", resize: "none", fontSize: "14px", lineHeight: "1.4" }, {
            value: b[key] || "", placeholder: placeholderFor(b, key),
        });
        ta.addEventListener("input", () => { beginEdit(`${b.id}:${key}`); b[key] = ta.value; commit(); draw(); renderLayers(); });
        ta.addEventListener("blur", () => { editKey = null; });
        stopKeys(ta);
        ta.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); closeEditor(); } });
        overlay.append(head, ta);
        main.append(overlay);
        editor = { id: b.id, field: key, el: overlay };
        ta.focus();
    }

    // ---- swatch palette: editable list, context menu, presets -------------------
    function closeMenu() {
        if (menuEl) { menuEl.remove(); menuEl = null; }
    }

    function rootPos(e) {                      // pointer position in root coordinates (undoes CSS zoom)
        const r = root.getBoundingClientRect();
        return {
            x: (e.clientX - r.left) * (root.clientWidth / (r.width || 1)),
            y: (e.clientY - r.top) * (root.clientHeight / (r.height || 1)),
        };
    }

    // items: [[label, fn, danger?], ...]
    function openMenu(e, items) {
        closeMenu();
        const m = el("div", {
            position: "absolute", zIndex: "30", minWidth: "140px", padding: "4px 0", fontSize: "12px",
            background: "var(--comfy-menu-bg, #1b1b1b)", border: "1px solid var(--border-color, #555)",
            borderRadius: "4px", boxShadow: "0 4px 14px rgba(0,0,0,0.5)",
        });
        for (const [label, fn, danger] of items) {
            const it = el("div", { padding: "5px 12px", cursor: "pointer", color: danger ? "#ff6b6b" : "var(--input-text, #ddd)" }, { textContent: label });
            it.addEventListener("mouseenter", () => { it.style.background = "rgba(255,255,255,0.1)"; });
            it.addEventListener("mouseleave", () => { it.style.background = "transparent"; });
            it.addEventListener("click", (ev) => { ev.stopPropagation(); closeMenu(); fn(); });
            m.append(it);
        }
        root.append(m);
        const pos = rootPos(e);
        const mw = m.offsetWidth || 150, mh = m.offsetHeight || items.length * 28 + 8;
        m.style.left = clamp(pos.x, 0, Math.max(0, root.clientWidth - mw)) + "px";
        m.style.top = clamp(pos.y, 0, Math.max(0, root.clientHeight - mh)) + "px";
        menuEl = m;
    }

    // Opens the browser's colour picker (via a hidden input placed at the pointer); onValue gets live values.
    function pickColor(e, initial, onValue) {
        if (pickerEl) { pickerEl.remove(); pickerEl = null; }
        const pos = rootPos(e);
        const inp = el("input", {
            position: "absolute", left: pos.x + "px", top: pos.y + "px", width: "1px", height: "1px",
            opacity: "0", pointerEvents: "none", border: "none", padding: "0",
        }, { type: "color", value: initial });
        inp.addEventListener("input", () => onValue(inp.value));
        inp.addEventListener("change", () => { onValue(inp.value); inp.remove(); if (pickerEl === inp) pickerEl = null; });
        root.append(inp);
        pickerEl = inp;
        try { if (typeof inp.showPicker === "function") inp.showPicker(); else inp.click(); } catch { /* picker unavailable */ }
    }

    function addSwatch(e) {
        const used = new Set(st.swatches.map((c) => c.toLowerCase()));
        const c = COLOR_SWATCHES.find((x) => !used.has(x)) || hslToHex(Math.random() * 360, 0.7, 0.55);
        st.swatches.push(c);
        const idx = st.swatches.length - 1;
        commit(); renderProps();
        pickColor(e, c, (v) => { st.swatches[idx] = v; commit(); renderProps(); });
    }

    function changeSwatch(idx, e) {
        pickColor(e, st.swatches[idx], (v) => { st.swatches[idx] = v; commit(); renderProps(); });
    }

    function deleteSwatch(idx) {
        st.swatches.splice(idx, 1);
        commit(); renderProps();
    }

    const presetColors = (id) => {
        const b = BUILTIN_PALETTES.find((p) => p[0] === id);
        if (b) return b[2];
        return paletteLib.items.find((p) => p.id === id)?.colors || null;
    };
    const presetLabel = (id) => BUILTIN_PALETTES.find((p) => p[0] === id)?.[1] || paletteLib.items.find((p) => p.id === id)?.label || "";
    function paletteDirty() {
        const pc = presetColors(st.swatchPreset);
        return !pc || pc.length !== st.swatches.length || pc.some((c, i) => c.toLowerCase() !== st.swatches[i].toLowerCase());
    }

    function choosePalette(id) {
        if (id === "__dirty") return;
        const colors = presetColors(id);
        if (!colors) return;
        if (paletteDirty() && !window.confirm("Discard the unsaved changes to the swatch list?")) { renderProps(); return; }
        st.swatches = colors.slice();
        st.swatchPreset = id;
        commit(); renderProps();
    }

    // Built-in presets can be restored to their original colours after editing the swatch list.
    function resetPalette() {
        const builtin = BUILTIN_PALETTES.find((p) => p[0] === st.swatchPreset);
        if (!builtin) return;
        if (!window.confirm(`Reset the swatch list to the built-in "${builtin[1]}" preset? Your changes to it will be lost.`)) return;
        st.swatches = builtin[2].slice();
        commit(); renderProps();
    }

    function savePalette() {
        const base = presetLabel(st.swatchPreset);
        const name = (window.prompt("Palette preset name", base && paletteDirty() ? `${base} copy` : `My palette ${paletteLib.items.length + 1}`) || "").trim();
        if (!name) return;
        const colors = st.swatches.slice();
        const existing = paletteLib.items.find((p) => p.label.toLowerCase() === name.toLowerCase());
        let id;
        if (existing) { existing.colors = colors; id = existing.id; }
        else { id = "p" + Date.now().toString(36) + (uid++); paletteLib.items.push({ id, label: name, colors }); }
        st.swatchPreset = id;
        commit();
        paletteLib.save();                   // refreshes every node's preset dropdown
        flashHint(`Saved palette "${name}"`);
    }

    function deletePalette() {
        const p = paletteLib.items.find((x) => x.id === st.swatchPreset);
        if (!p) return;
        if (!window.confirm(`Delete palette preset "${p.label}"?`)) return;
        paletteLib.items = paletteLib.items.filter((x) => x.id !== p.id);
        st.swatchPreset = "";                // the swatches stay, as an unsaved palette
        commit();
        paletteLib.save();
        flashHint(`Deleted palette "${p.label}"`);
    }

    // preset row + swatch list; b = selected box (null = nothing selected, swatches can still be edited)
    function paletteSection(b) {
        const dirty = paletteDirty();
        const row = el("div", { display: "flex", gap: "4px", alignItems: "center", flex: "none" });
        const sel = el("select", { ...selStyle, flex: "1 1 0", minWidth: "0" }, { title: "Colour palette presets" });
        if (dirty) {
            const known = presetColors(st.swatchPreset);
            sel.append(el("option", {}, { value: "__dirty", textContent: known ? `${presetLabel(st.swatchPreset)} (modified)` : "Unsaved palette" }));
        }
        const g1 = el("optgroup", {}, { label: "Built-in" });
        BUILTIN_PALETTES.forEach(([k, l]) => g1.append(el("option", {}, { value: k, textContent: l })));
        sel.append(g1);
        if (paletteLib.items.length) {
            const g2 = el("optgroup", {}, { label: "Custom" });
            paletteLib.items.forEach((pr) => g2.append(el("option", {}, { value: pr.id, textContent: pr.label })));
            sel.append(g2);
        }
        sel.value = dirty ? "__dirty" : st.swatchPreset;
        sel.addEventListener("change", () => choosePalette(sel.value));
        const saveBtn = btn("Save", "Save the swatch list as a palette preset", () => savePalette());
        const delBtn = btn("Delete", "Delete the selected custom palette preset", () => deletePalette());
        setEnabled(delBtn, paletteLib.items.some((pr) => pr.id === st.swatchPreset));
        row.append(el("span", { opacity: 0.6, fontSize: "11px" }, { textContent: "Swatches" }), sel, saveBtn, delBtn);

        const tile = { width: "32px", height: "32px", boxSizing: "border-box", borderRadius: "4px", cursor: "pointer" };
        const swRow = el("div", { display: "flex", gap: "3px", flexWrap: "wrap", flex: "none" });
        const none = el("span", { ...tile, border: "1px dashed " + GRAY, textAlign: "center", lineHeight: "30px", fontSize: "16px" },
            { textContent: "∅", title: "No colour (colorless)" });
        none.addEventListener("click", () => { if (!b) return; pushUndo(); b.palette = []; commit(); draw(); renderLayers(); renderProps(); });
        swRow.append(none);
        st.swatches.forEach((c, idx) => {
            const sw = el("span", { ...tile, background: c, border: "1px solid rgba(128,128,128,0.6)" },
                { title: `Set colour ${c} (right-click for options)` });
            sw.addEventListener("click", () => {
                if (!b) return;
                pushUndo();
                if (b.palette.length) b.palette[0] = c; else b.palette.push(c);
                commit(); draw(); renderLayers(); renderProps();
            });
            sw.addEventListener("contextmenu", (e) => {
                e.preventDefault(); e.stopPropagation();
                openMenu(e, [["Change Color", () => changeSwatch(idx, e)], ["Delete", () => deleteSwatch(idx), true]]);
            });
            swRow.append(sw);
        });
        const add = el("span", { ...tile, border: "1px dashed " + GRAY, textAlign: "center", lineHeight: "28px", fontSize: "22px" },
            { textContent: "+", title: "Add a new colour swatch" });
        add.addEventListener("click", (e) => addSwatch(e));
        swRow.append(add);
        const out = [row, swRow];
        if (BUILTIN_PALETTES.some((p) => p[0] === st.swatchPreset)) {
            const resetRow = el("div", { display: "flex", flex: "none" });
            const resetBtn = btn("Reset palette", "Restore the swatch list to the built-in preset (enabled once you have changed it)", () => resetPalette());
            setEnabled(resetBtn, dirty);
            resetRow.append(resetBtn);
            out.push(resetRow);
        }
        return out;
    }

    function renderProps() {
        // Drop the large editor if its box is no longer selected.
        if (editor && editor.id !== st.sel) { editor.el.remove(); editor = null; }
        props.replaceChildren();
        const b = selBox();
        if (!b) {
            props.append(el("div", { opacity: 0.5 }, { textContent: "Select a box to edit it" }), ...paletteSection(null));
            return;
        }

        // obj / text tabs
        const tabs = el("div", { display: "flex", gap: "0", flex: "none" });
        const mkTab = (label, kind) => {
            const active = b.kind === kind;
            const t = el("button", {
                flex: "1", padding: "4px 0", cursor: "pointer", fontSize: "12px",
                background: active ? "var(--comfy-input-bg, #444)" : "transparent",
                color: "var(--input-text, #ddd)", opacity: active ? 1 : 0.6,
                border: "1px solid var(--border-color, #555)",
                borderRadius: kind === "object" ? "4px 0 0 4px" : "0 4px 4px 0",
                fontWeight: active ? "bold" : "normal",
            }, { textContent: label });
            t.addEventListener("click", (e) => {
                e.preventDefault();
                if (b.kind === kind) return;
                pushUndo();
                b.kind = kind; commit(); draw(); renderLayers(); renderProps();
            });
            return t;
        };
        tabs.append(mkTab("obj", "object"), mkTab("text", "text"));
        props.append(tabs);

        const field = (labelText, key) => {
            const wrap = el("div", { display: "flex", flexDirection: "column", gap: "2px", flex: "none" });
            const head = el("div", { display: "flex", alignItems: "center", justifyContent: "space-between" });
            const ex = btn("⤢", "Open a larger editor (or double-click the box)", () => openEditor(key));
            ex.style.padding = "0 6px"; ex.style.lineHeight = "16px";
            head.append(el("span", { opacity: 0.6, fontSize: "11px" }, { textContent: labelText }), ex);
            const ta = el("textarea", { ...inputStyle(), height: "62px", resize: "none" }, {
                value: b[key] || "", placeholder: placeholderFor(b, key),
            });
            ta.addEventListener("input", () => { beginEdit(`${b.id}:${key}`); b[key] = ta.value; commit(); draw(); renderLayers(); });
            ta.addEventListener("blur", () => { editKey = null; });
            stopKeys(ta);
            wrap.append(head, ta);
            return wrap;
        };
        if (b.kind === "text") props.append(field("Text", "text"));
        props.append(field("Description", "caption"));

        const actions = el("div", { display: "flex", gap: "6px", flex: "none" });
        actions.append(
            btn("Duplicate", "Duplicate this box (Ctrl+D)", duplicateSelected),
            btn("Delete box", "Delete selected box", deleteSelected),
        );
        props.append(actions);

        // palette (empty = colourless); "+" only appears while the box has no colour
        const palRow = el("div", { display: "flex", gap: "4px", alignItems: "center", flexWrap: "wrap", flex: "none", minHeight: "24px" });
        palRow.append(el("span", {}, { textContent: "Palette" }));
        if (!b.palette.length) palRow.append(el("span", { opacity: 0.5 }, { textContent: "none (colorless)" }));
        b.palette.forEach((c, idx) => {
            const wrap = el("span", { display: "inline-flex", alignItems: "center" });
            const ci = el("input", { width: "260px", flex: "none", height: "22px", padding: "0", border: "none", background: "none", cursor: "pointer" }, { type: "color", value: c, title: "Box colour" });
            ci.addEventListener("input", () => { beginEdit(`color:${b.id}:${idx}`); b.palette[idx] = ci.value; commit(); draw(); renderLayers(); });
            ci.addEventListener("change", () => { editKey = null; });
            const rm = el("span", { cursor: "pointer", opacity: 0.6, padding: "0 2px" }, { textContent: "×", title: "Remove colour (make colorless)" });
            rm.addEventListener("click", () => { pushUndo(); b.palette.splice(idx, 1); commit(); draw(); renderLayers(); renderProps(); });
            wrap.append(ci, rm);
            palRow.append(wrap);
        });
        if (!b.palette.length) {
            palRow.append(btn("+", "Add colour", () => {
                pushUndo();
                b.palette.push(SWATCHES[st.boxes.indexOf(b) % SWATCHES.length]);
                commit(); draw(); renderLayers(); renderProps();
            }));
        }
        props.append(palRow);

        props.append(...paletteSection(b));

    }

    // --------------------------------------------------------- import / export
    function buildExport() {
        return {
            format: "bnt-bbox-canvas", version: 3,
            width: W(), height: H(),
            summary_caption: capW?.value ?? "",
            grid: gridOn(), gridMode: st.gridMode, gridSize: st.gridSize, gridStyle: st.gridStyle, round: st.round, margin: st.margin,
            boxes: st.boxes,
        };
    }

    function exportJson() {
        const data = buildExport();
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
        const a = el("a", { display: "none" }, { href: url, download: "bntbbox_bboxes.json" });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        flashHint("Exported bntbbox_bboxes.json");
    }

    function importData(d) {
        if (!d || typeof d !== "object") throw new Error("not a JSON object");
        const list = Array.isArray(d) ? d : Array.isArray(d.boxes) ? d.boxes : Array.isArray(d.items) ? d.items : null;
        if (!list) throw new Error("no boxes or items found");
        const space = d.bbox_coord_space || "abs_centralized";
        const boxes = list
            .map((e) => {
                if (!e || typeof e !== "object") return null;
                if (Array.isArray(e.bbox)) return itemToBox(e, space, d.bbox_format, W(), H());
                // stored-format boxes must carry real numbers, otherwise junk JSON would turn into default boxes
                const rect = ["x", "y", "w", "h"].every((k) => typeof e[k] === "number" && isFinite(e[k]));
                return rect && e.w >= 0.001 && e.h >= 0.001 ? normBox(e, true) : null;
            })
            .filter((b) => b && b.w >= 0.001 && b.h >= 0.001);
        if (!boxes.length) throw new Error("no usable boxes found");
        pushUndo();
        st.boxes = boxes;
        st.sel = null;
        if (!Array.isArray(d)) {
            if (GRID_STYLES.some(([k]) => k === d.gridStyle)) st.gridStyle = d.gridStyle;
            if (d.gridSize > 1) st.gridSize = d.gridSize;
            if (GRID_MODES.some(([k]) => k === d.gridMode)) st.gridMode = d.gridMode;
            else if (typeof d.grid === "boolean") st.gridMode = d.grid ? "snap" : "off";
            if (typeof d.round === "boolean") st.round = d.round;
            if (Number.isFinite(+d.margin)) st.margin = clamp(Math.round(+d.margin), -MARGIN_LIMIT, MARGIN_LIMIT);
            // only fill the caption if it is empty, so an import never overwrites your prompt
            const cap = d.summary?.caption ?? d.summary_caption;
            if (cap && capW && !String(capW.value || "").trim()) { capW.value = cap; capW.callback?.(cap); }
        }
        updateToolbar(); commit(); draw(); renderLayers(); renderProps();
    }

    async function writeClipboard(text) {
        try {
            if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
        } catch { /* fall back below (e.g. non-secure origin) */ }
        const ta = el("textarea", { position: "fixed", left: "-9999px", top: "0", opacity: "0" }, { value: text });
        document.body.append(ta);
        ta.select();
        let ok = false;
        try { ok = document.execCommand("copy"); } catch { ok = false; }
        ta.remove();
        return ok;
    }

    function importText(text, label) {
        let d;
        try { d = JSON.parse(text); } catch { throw new Error("not valid JSON"); }
        importData(d);
        flashHint(`${label}: ${st.boxes.length} box${st.boxes.length === 1 ? "" : "es"}`);
    }

    async function copyJson() {
        const n = st.boxes.length;
        const ok = await writeClipboard(JSON.stringify(buildExport(), null, 2));
        flashHint(ok ? `Copied ${n} box${n === 1 ? "" : "es"} to the clipboard` : "Copy failed - clipboard not available here");
    }

    async function pasteJson() {
        let text;
        try { text = await navigator.clipboard.readText(); }
        catch { flashHint("Can't read the clipboard here - click the canvas and press Ctrl+V instead"); return; }
        try { importText(text, "Pasted"); }
        catch (err) { flashHint(`Paste failed: ${err.message || err}`); }
    }

    // ------------------------------------------------------------- integration
    const domWidget = node.addDOMWidget("bntbbox_canvas", "bntbbox_canvas", root, {
        serialize: false,
        hideOnZoom: false,
        getMinHeight: () => WIDGET_MIN_H,
    });
    // Newer frontends size widgets that expose computeLayoutSize by sharing the free space between them;
    // defining computeSize would pin ours to a fixed height and hand every extra pixel to summary_caption.
    if (typeof domWidget.computeLayoutSize !== "function") domWidget.computeSize = (w) => [w, WIDGET_PREF_H];

    // Split the stretch: cap summary_caption at ~30% of the space the two big widgets share,
    // everything else goes to the bbox controls.
    function captionMaxHeight() {
        const top = Number.isFinite(capW?.y) ? capW.y : 230;          // title, sockets, width/height above the caption
        const avail = Math.max(0, node.size[1] - top - 44);           // minus the coord-space row and bottom padding
        return Math.max(80, Math.round(avail * CAPTION_SHARE));
    }
    if (capW?.options && typeof capW.options === "object") capW.options.getMaxHeight = captionMaxHeight;

    // Let the graph's mouse-wheel zoom work over the whole widget. The wheel is only kept
    // for elements that can genuinely scroll in that direction (layer list, long text).
    function canScrollNative(target, dy) {
        for (let n = target; n; n = n.parentElement) {
            if (n.nodeType === 1) {
                const oy = getComputedStyle(n).overflowY;
                if ((n.tagName === "TEXTAREA" || oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight + 1) {
                    if (dy < 0 && n.scrollTop > 0) return true;
                    if (dy > 0 && n.scrollTop + n.clientHeight < n.scrollHeight - 1) return true;
                }
            }
            if (n === root) break;
        }
        return false;
    }
    root.addEventListener("wheel", (e) => {
        closeMenu();
        if (!e.ctrlKey && canScrollNative(e.target, e.deltaY)) { e.stopPropagation(); return; }
        const cv = app.canvas?.canvas;
        if (!cv) return;
        e.preventDefault();
        e.stopPropagation();
        cv.dispatchEvent(new WheelEvent("wheel", e));   // hand it to LiteGraph as if it hit the graph canvas
    }, { passive: false });

    // Ctrl+V while the widget has focus (and no text field does): paste layout JSON.
    // Anything that isn't bbox JSON is left alone so ComfyUI can still paste nodes and images.
    root.addEventListener("paste", (e) => {
        const t = e.target;
        if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.tagName === "SELECT")) return;
        let d;
        try { d = JSON.parse(e.clipboardData?.getData("text/plain") || ""); } catch { return; }
        if (!(Array.isArray(d) || Array.isArray(d?.boxes) || Array.isArray(d?.items))) return;
        e.preventDefault();
        e.stopPropagation();
        try { importData(d); flashHint(`Pasted ${st.boxes.length} box${st.boxes.length === 1 ? "" : "es"} from the clipboard`); }
        catch (err) { flashHint(`Paste failed: ${err.message || err}`); }
    });

    root.addEventListener("pointerdown", (e) => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }, true);
    root.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });

    const ro = new ResizeObserver(() => draw());
    ro.observe(canvasWrap);

    for (const w of [wW, hW]) {
        const cb = w.callback;
        w.callback = function () { cb?.apply(this, arguments); syncDims(); draw(); };
    }

    // ---- width/height as linked inputs -------------------------------------
    const inputIdx = (name) => (node.inputs || []).findIndex((i) => i.name === name || i.widget?.name === name);

    function resolveUpstream(idx) {
        if (idx < 0 || node.inputs[idx].link == null) return null;
        let up = node.getInputNode?.(idx) ?? null;
        let slot = node.getInputLink?.(idx)?.origin_slot ?? 0;
        let hops = 0;
        while (up && up.type === "Reroute" && hops++ < 16) {
            const n = up.getInputNode?.(0);
            if (!n) break;
            slot = up.getInputLink?.(0)?.origin_slot ?? 0;
            up = n;
        }
        return { up, slot, link: node.inputs[idx].link };
    }

    // Linked width/height: read the source's current value (simple constant/primitive nodes),
    // otherwise use what the backend reported on the last run. Unlinked: the widget is used.
    function syncDims() {
        let changed = false;
        for (const name of ["width", "height"]) {
            const r = resolveUpstream(inputIdx(name));
            let v = null;
            if (r) {
                v = r.up ? numberFromNode(r.up, r.slot) : null;
                if (v == null) v = st.execDim[name];
            } else {
                st.execDim[name] = null;
            }
            v = v != null && isFinite(v) && v >= 1 ? Math.round(v) : null;
            if (st.dim[name] !== v) { st.dim[name] = v; changed = true; }
        }
        if (changed) draw();
    }

    // ---- background follows the `image` input -----------------------------
    // Signature = which upstream node/slot (and which preview URL) feeds the input.
    // It changes when an image is plugged in, swapped, or removed.
    function upstreamInfo() {
        const r = resolveUpstream(inputIdx("image"));
        if (!r) return null;
        if (!r.up) return { sig: `link:${r.link}`, url: null };
        return { sig: `${r.up.id}:${r.slot}`, url: previewUrlFor(r.up) };
    }

    const sigOf = (info) => (info ? `${info.sig}|${info.url || ""}` : "");

    function loadBg(url, sig) {
        const img = new Image();
        img.onload = () => { if (st.bgSig === sig) { st.bg = img; draw(); } };
        img.src = url;
    }

    function refreshBg(force) {
        if (!node.graph) return;
        const info = upstreamInfo();
        const sig = sigOf(info);
        if (!force && sig === st.bgSig) return;
        st.bgSig = sig;
        st.bg = null;                       // never keep a stale image
        if (info?.url) loadBg(info.url, sig);
        else draw();                        // unlinked, or no preview until the first run
    }

    const origConn = node.onConnectionsChange;
    node.onConnectionsChange = function () {
        const r = origConn?.apply(this, arguments);
        setTimeout(() => { refreshBg(); syncDims(); }, 0);
        return r;
    };

    // Picks up upstream widget changes (a new file in Load Image, a changed Primitive value...).
    pollTimer = setInterval(() => { refreshBg(); syncDims(); }, 400);

    function ensureNodeFits() {
        try {
            const min = node.computeSize?.();
            if (!min || !node.size) return;
            const dw = Math.max(0, min[0] - node.size[0]), dh = Math.max(0, min[1] - node.size[1]);
            if ((dw || dh) && dw < 400 && dh < 400) node.setSize([node.size[0] + dw, node.size[1] + dh]);
        } catch { /* ignore */ }
    }

    const origConfigure = node.onConfigure;
    node.onConfigure = function () {
        const r = origConfigure?.apply(this, arguments);
        setTimeout(() => { load(); syncDims(); draw(); renderLayers(); renderProps(); refreshBg(true); ensureNodeFits(); }, 0);
        return r;
    };

    // After a run, the backend sends the exact image and resolution it used.
    const origExec = node.onExecuted;
    node.onExecuted = function (msg) {
        origExec?.apply(this, arguments);
        if (Array.isArray(msg?.bntbbox_size)) {
            st.execDim.width = msg.bntbbox_size[0];
            st.execDim.height = msg.bntbbox_size[1];
            syncDims();
        }
        const info = upstreamInfo();
        const sig = sigOf(info);
        st.bgSig = sig;
        const url = msg?.bntbbox_bg?.[0];
        if (url && info) loadBg(url, sig);
        else { st.bg = null; draw(); }
    };

    const origRemoved = node.onRemoved;
    node.onRemoved = function () {
        ro.disconnect();
        if (pollTimer) clearInterval(pollTimer);
        clearTimeout(hintTimer);
        library.subs.delete(rebuildTemplateOptions);
        paletteLib.subs.delete(renderProps);
        origRemoved?.apply(this, arguments);
    };

    node.setSize([Math.max(node.size[0], 960), Math.max(node.size[1], 1160)]);

    library.subs.add(rebuildTemplateOptions);
    paletteLib.subs.add(renderProps);
    rebuildTemplateOptions();
    load(); syncDims(); draw(); renderLayers(); renderProps(); refreshBg(true);
}

app.registerExtension({
    name: "BNT.BBoxCanvas",
    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== NODE_NAME) return;
        const orig = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const r = orig?.apply(this, arguments);
            setupNode(this);
            return r;
        };
    },
});
