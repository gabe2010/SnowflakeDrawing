import './style.css';
import { History } from './history';
import { hydrateIcons, spokes } from './icons';
import { drawStroke, symmetricPoints } from './render';
import type { Point, Settings, Stroke, Tool } from './types';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const INKS = [
  { name: 'White', value: '#ffffff' },
  { name: 'Frost', value: '#cfeeff' },
  { name: 'Sky', value: '#6cc4f5' },
  { name: 'Cobalt', value: '#2563c9' },
  { name: 'Navy', value: '#13245a' },
  { name: 'Violet', value: '#7c5ce0' },
  { name: 'Rose', value: '#ec6f9f' },
  { name: 'Gold', value: '#f3c14b' },
  { name: 'Charcoal', value: '#1b1f2a' },
];

const BACKGROUNDS = [
  { name: 'Midnight', value: '#10203a' },
  { name: 'Ice', value: '#e3f1fb' },
  { name: 'White', value: '#ffffff' },
  { name: 'Black', value: '#000000' },
  { name: 'Transparent', value: 'transparent' },
];

const SIZE_PRESETS = [512, 1024, 2048, 4096];
const MIN_CANVAS = 128;
const MAX_CANVAS = 4096;
const MIN_FOLDS = 2;
const MAX_FOLDS = 9;

const SETTINGS_KEY = 'snowflake.settings.v1';
const DRAWING_KEY = 'snowflake.drawing.v1';

const DEFAULTS: Settings = {
  tool: 'pen',
  color: '#ffffff',
  sizePx: 18,
  folds: 6,
  mirror: true,
  guides: true,
  canvasSize: 2048,
  background: '#10203a',
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function $<T extends HTMLElement>(sel: string): T {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`Missing element ${sel}`);
  return el;
}

/** Largest pen size offered for a canvas: an eighth of its width. */
const maxPenPx = (canvas: number) => Math.max(16, Math.round(canvas / 8));

/** The size slider is quadratic, so small sizes get most of its travel. */
const SLIDER_MAX = 1000;
const sliderToPx = (v: number, canvas: number) =>
  Math.round(1 + (maxPenPx(canvas) - 1) * (v / SLIDER_MAX) ** 2);
const pxToSlider = (px: number, canvas: number) =>
  Math.round(SLIDER_MAX * Math.sqrt((px - 1) / (maxPenPx(canvas) - 1)));

function isLight(color: string): boolean {
  if (color === 'transparent') return true;
  const m = /^#?([0-9a-f]{6})$/i.exec(color);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6;
}

function loadSettings(): Settings {
  try {
    const s = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') };
    s.canvasSize = clamp(Math.round(s.canvasSize) || DEFAULTS.canvasSize, MIN_CANVAS, MAX_CANVAS);
    s.folds = clamp(Math.round(s.folds) || DEFAULTS.folds, MIN_FOLDS, MAX_FOLDS);
    s.sizePx = clamp(Math.round(s.sizePx) || DEFAULTS.sizePx, 1, maxPenPx(s.canvasSize));
    return s;
  } catch {
    return { ...DEFAULTS };
  }
}

function loadDrawing(): Stroke[] {
  try {
    const d = JSON.parse(localStorage.getItem(DRAWING_KEY) ?? 'null');
    if (d?.v === 1 && Array.isArray(d.strokes)) return d.strokes;
  } catch {
    /* ignore corrupt data */
  }
  return [];
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const settings = loadSettings();
const history = new History(loadDrawing());

interface ActiveStroke {
  pointerId: number;
  pointerType: string;
  stroke: Stroke;
}

let S = settings.canvasSize;
let active: ActiveStroke | null = null;
let hover: { x: number; y: number } | null = null;
/** Once an Apple Pencil (or any stylus) is used, finger touches stop drawing: palm rejection. */
let penSeen = false;

// ---------------------------------------------------------------------------
// Canvases
// ---------------------------------------------------------------------------

const paper = $<HTMLDivElement>('#paper');
const drawCanvas = $<HTMLCanvasElement>('#draw');
const overlay = $<HTMLCanvasElement>('#overlay');
const dctx = drawCanvas.getContext('2d')!;
const octx = overlay.getContext('2d')!;

/** Holds every finished stroke; the visible canvas is this plus the stroke in progress. */
const committed = document.createElement('canvas');
const cctx = committed.getContext('2d')!;

let frameQueued = false;
function requestFrame(): void {
  if (frameQueued) return;
  frameQueued = true;
  requestAnimationFrame(() => {
    frameQueued = false;
    render();
    drawOverlay();
  });
}

function render(): void {
  dctx.clearRect(0, 0, S, S);
  dctx.drawImage(committed, 0, 0);
  if (active) drawStroke(dctx, active.stroke, S, false);
}

/** Redraw every visible stroke from scratch (after undo, redo, clear or resize). */
function rebuild(): void {
  cctx.clearRect(0, 0, S, S);
  for (const s of history.visible()) drawStroke(cctx, s, S, true);
  requestFrame();
}

function applyCanvasSize(size: number): void {
  settings.canvasSize = clamp(Math.round(size) || S, MIN_CANVAS, MAX_CANVAS);
  S = settings.canvasSize;
  drawCanvas.width = drawCanvas.height = S;
  committed.width = committed.height = S;
  settings.sizePx = clamp(settings.sizePx, 1, maxPenPx(S));
  rebuild();
  syncUI();
  scheduleSave();
}

function sizeOverlay(): void {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(paper.clientWidth * dpr));
  if (overlay.width !== w) overlay.width = overlay.height = w;
  updateSizePreview();
  requestFrame();
}
new ResizeObserver(sizeOverlay).observe(paper);

/** Guides and the brush cursor. Drawn at screen resolution and never exported. */
function drawOverlay(): void {
  const W = overlay.width;
  const dpr = window.devicePixelRatio || 1;
  octx.clearRect(0, 0, W, W);
  const rgb = isLight(settings.background) ? '20, 40, 70' : '255, 255, 255';
  const c = W / 2;

  if (settings.guides) {
    const n = settings.folds;
    octx.lineWidth = dpr;
    octx.lineCap = 'round';
    const ray = (angle: number) => {
      octx.beginPath();
      octx.moveTo(c, c);
      octx.lineTo(c + Math.cos(angle) * W, c + Math.sin(angle) * W);
      octx.stroke();
    };
    // Arms: one per fold, the first straight up.
    octx.strokeStyle = `rgba(${rgb}, 0.28)`;
    octx.setLineDash([]);
    for (let k = 0; k < n; k++) ray(-Math.PI / 2 + (Math.PI * 2 * k) / n);
    // With mirroring, there is also a mirror line halfway between each pair of arms.
    if (settings.mirror) {
      octx.strokeStyle = `rgba(${rgb}, 0.16)`;
      octx.setLineDash([4 * dpr, 6 * dpr]);
      for (let k = 0; k < n; k++) ray(-Math.PI / 2 + (Math.PI * (2 * k + 1)) / n);
      octx.setLineDash([]);
    }
    octx.fillStyle = `rgba(${rgb}, 0.4)`;
    octx.beginPath();
    octx.arc(c, c, 2.5 * dpr, 0, Math.PI * 2);
    octx.fill();
  }

  if (hover) {
    const r = Math.max(1.5 * dpr, (settings.sizePx / 2) * (W / S));
    const pts = symmetricPoints(hover.x, hover.y, settings.folds, settings.mirror);
    octx.lineWidth = 1.25 * dpr;
    pts.forEach(([x, y], i) => {
      octx.strokeStyle = `rgba(${rgb}, ${i === 0 ? 0.85 : 0.25})`;
      octx.beginPath();
      octx.arc(x * W, y * W, r, 0, Math.PI * 2);
      octx.stroke();
    });
  }
}

// ---------------------------------------------------------------------------
// Pointer input
// ---------------------------------------------------------------------------

function toCanvasSpace(e: PointerEvent): [number, number] {
  const r = drawCanvas.getBoundingClientRect();
  return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
}

function addSamples(e: PointerEvent): void {
  if (!active) return;
  const coalesced = e.getCoalescedEvents?.() ?? [];
  const samples = coalesced.length ? coalesced : [e];
  const pts = active.stroke.points;
  for (const ev of samples) {
    const [x, y] = toCanvasSpace(ev);
    const p = ev.pointerType === 'pen' ? Math.max(0.05, ev.pressure) : 0.5;
    const last = pts[pts.length - 1];
    if (last && last[0] === x && last[1] === y) continue;
    pts.push([x, y, p] as Point);
  }
}

paper.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'pen') {
    penSeen = true;
    // A palm often lands before the pencil: let the pencil take over.
    if (active?.pointerType === 'touch') cancelStroke();
  } else if (e.pointerType === 'touch') {
    if (penSeen) return;
  } else if (e.button !== 0) {
    return;
  }
  if (active) return;

  e.preventDefault();
  paper.setPointerCapture(e.pointerId);
  active = {
    pointerId: e.pointerId,
    pointerType: e.pointerType,
    stroke: {
      kind: 'stroke',
      tool: settings.tool,
      color: settings.color,
      size: settings.sizePx / S,
      folds: settings.folds,
      mirror: settings.mirror,
      pressure: e.pointerType === 'pen' && settings.tool === 'pen',
      points: [],
    },
  };
  addSamples(e);
  requestFrame();
});

paper.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'touch') {
    const [x, y] = toCanvasSpace(e);
    hover = { x, y };
  }
  if (active && e.pointerId === active.pointerId) addSamples(e);
  requestFrame();
});

const finish = (e: PointerEvent) => {
  if (active && e.pointerId === active.pointerId) commitStroke();
};
paper.addEventListener('pointerup', finish);
paper.addEventListener('pointercancel', finish);
paper.addEventListener('pointerleave', () => {
  hover = null;
  requestFrame();
});

function commitStroke(): void {
  if (!active) return;
  const s = active.stroke;
  active = null;
  if (s.points.length > 0) {
    drawStroke(cctx, s, S, true);
    history.push(s);
    afterHistoryChange();
  }
  requestFrame();
}

function cancelStroke(): void {
  active = null;
  requestFrame();
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

function afterHistoryChange(): void {
  syncHistoryButtons();
  scheduleSave();
}

function undo(): void {
  if (active || !history.undo()) return;
  rebuild();
  afterHistoryChange();
}

function redo(): void {
  if (active || !history.redo()) return;
  rebuild();
  afterHistoryChange();
}

function clearCanvas(): void {
  if (active || history.isBlank()) return;
  history.push({ kind: 'clear' });
  rebuild();
  afterHistoryChange();
}

function setTool(tool: Tool): void {
  settings.tool = tool;
  syncUI();
  scheduleSave();
}

function setFolds(n: number): void {
  settings.folds = clamp(n, MIN_FOLDS, MAX_FOLDS);
  syncUI();
  requestFrame();
  scheduleSave();
}

function setSizePx(px: number): void {
  settings.sizePx = clamp(Math.round(px), 1, maxPenPx(S));
  syncUI();
  requestFrame();
  scheduleSave();
}

function timestamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function downloadPng(): Promise<void> {
  if (active) return;
  const out = document.createElement('canvas');
  out.width = out.height = S;
  const ctx = out.getContext('2d')!;
  if (settings.background !== 'transparent') {
    ctx.fillStyle = settings.background;
    ctx.fillRect(0, 0, S, S);
  }
  ctx.drawImage(committed, 0, 0);
  const blob = await new Promise<Blob | null>((res) => out.toBlob(res, 'image/png'));
  out.width = out.height = 0; // release the memory straight away (matters on iPad)
  if (!blob) return;

  const name = `snowflake-vibes-${timestamp()}.png`;
  const file = new File([blob], name, { type: 'image/png' });

  // On touch devices the share sheet is the friendliest way to get to Photos.
  const touchDevice = matchMedia('(pointer: coarse)').matches;
  if (touchDevice && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (err) {
      if ((err as DOMException).name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

let saveTimer: number | undefined;
function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(save, 400);
}

function save(): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    const round = (v: number) => Math.round(v * 1e4) / 1e4;
    const strokes = history.visible().map((s) => ({
      ...s,
      points: s.points.map(([x, y, p]) => [round(x), round(y), round(p)]),
    }));
    localStorage.setItem(DRAWING_KEY, JSON.stringify({ v: 1, strokes }));
  } catch {
    /* storage full or unavailable: the drawing just won't survive a reload */
  }
}
window.addEventListener('pagehide', save);

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------

const undoBtn = $<HTMLButtonElement>('#undo');
const redoBtn = $<HTMLButtonElement>('#redo');
const clearBtn = $<HTMLButtonElement>('#clear');
const sizeInput = $<HTMLInputElement>('#size');
const sizeValue = $<HTMLOutputElement>('#size-value');
const sizeDot = $<HTMLSpanElement>('#size-dot');
const inkSwatches = $<HTMLDivElement>('#ink-swatches');
const bgSwatches = $<HTMLDivElement>('#bg-swatches');
const foldsGroup = $<HTMLDivElement>('#folds');
const mirrorSwitch = $<HTMLButtonElement>('#mirror');
const guidesSwitch = $<HTMLButtonElement>('#guides');
const canvasSizeInput = $<HTMLInputElement>('#canvas-size');
const presets = $<HTMLDivElement>('#size-presets');

hydrateIcons();
$<HTMLElement>('#brand-mark').innerHTML = spokes(6, true);

undoBtn.addEventListener('click', undo);
redoBtn.addEventListener('click', redo);
clearBtn.addEventListener('click', clearCanvas);
$<HTMLButtonElement>('#download').addEventListener('click', () => void downloadPng());

document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) =>
  b.addEventListener('click', () => setTool(b.dataset.tool as Tool)),
);

sizeInput.addEventListener('input', () => setSizePx(sliderToPx(+sizeInput.value, S)));

for (const ink of INKS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'swatch';
  b.style.background = ink.value;
  b.title = ink.name;
  b.setAttribute('aria-label', ink.name);
  b.dataset.color = ink.value;
  b.addEventListener('click', () => {
    settings.color = ink.value;
    setTool('pen');
  });
  inkSwatches.appendChild(b);
}
const custom = document.createElement('label');
custom.className = 'swatch custom';
custom.title = 'Pick any colour';
const customInput = document.createElement('input');
customInput.type = 'color';
customInput.setAttribute('aria-label', 'Pick any colour');
customInput.addEventListener('input', () => {
  settings.color = customInput.value;
  setTool('pen');
});
custom.appendChild(customInput);
inkSwatches.appendChild(custom);

for (const bg of BACKGROUNDS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'swatch' + (bg.value === 'transparent' ? ' transparent' : '');
  if (bg.value !== 'transparent') b.style.background = bg.value;
  b.title = `${bg.name} background`;
  b.setAttribute('aria-label', `${bg.name} background`);
  b.dataset.bg = bg.value;
  b.addEventListener('click', () => {
    settings.background = bg.value;
    syncUI();
    requestFrame();
    scheduleSave();
  });
  bgSwatches.appendChild(b);
}

for (let n = MIN_FOLDS; n <= MAX_FOLDS; n++) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn';
  b.dataset.folds = String(n);
  b.title = `${n} arms (${n})`;
  b.setAttribute('aria-label', `${n} arms`);
  b.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${spokes(n)}</svg><span>${n}</span>`;
  b.addEventListener('click', () => setFolds(n));
  foldsGroup.appendChild(b);
}

mirrorSwitch.addEventListener('click', () => {
  settings.mirror = !settings.mirror;
  syncUI();
  requestFrame();
  scheduleSave();
});
guidesSwitch.addEventListener('click', () => {
  settings.guides = !settings.guides;
  syncUI();
  requestFrame();
  scheduleSave();
});

canvasSizeInput.addEventListener('change', () => applyCanvasSize(+canvasSizeInput.value));
for (const size of SIZE_PRESETS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn';
  b.textContent = String(size);
  b.dataset.preset = String(size);
  b.title = `${size} × ${size} pixels`;
  b.addEventListener('click', () => applyCanvasSize(size));
  presets.appendChild(b);
}

function syncHistoryButtons(): void {
  undoBtn.disabled = !history.canUndo;
  redoBtn.disabled = !history.canRedo;
  clearBtn.disabled = history.isBlank();
}

function updateSizePreview(): void {
  const scale = paper.clientWidth / S;
  const d = clamp(settings.sizePx * scale, 2, 48);
  sizeDot.style.width = sizeDot.style.height = `${d}px`;
  const preview = sizeDot.parentElement!;
  preview.style.color = settings.color;
  if (settings.tool === 'eraser') {
    sizeDot.style.background = 'transparent';
    sizeDot.style.outline = `1.5px dashed ${isLight(settings.background) ? '#334' : '#cde'}`;
  } else {
    sizeDot.style.background = '';
    sizeDot.style.outline = '';
  }
  preview.style.background =
    settings.background === 'transparent' ? '#ffffff' : settings.background;
}

function syncUI(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.tool === settings.tool)),
  );

  sizeInput.value = String(pxToSlider(settings.sizePx, S));
  sizeInput.setAttribute('aria-valuetext', `${settings.sizePx} pixels`);
  sizeValue.textContent = `${settings.sizePx} px`;
  updateSizePreview();

  let matched = false;
  inkSwatches.querySelectorAll<HTMLButtonElement>('[data-color]').forEach((b) => {
    const on = settings.tool === 'pen' && b.dataset.color === settings.color;
    matched ||= b.dataset.color === settings.color;
    b.setAttribute('aria-pressed', String(on));
  });
  custom.setAttribute('aria-pressed', String(settings.tool === 'pen' && !matched));
  if (!matched) {
    customInput.value = settings.color;
    custom.style.background = settings.color;
  } else {
    custom.style.background = '';
  }

  bgSwatches.querySelectorAll<HTMLButtonElement>('[data-bg]').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.bg === settings.background)),
  );
  paper.classList.toggle('transparent', settings.background === 'transparent');
  paper.style.setProperty(
    '--paper-bg',
    settings.background === 'transparent' ? '#ffffff' : settings.background,
  );

  foldsGroup.querySelectorAll<HTMLButtonElement>('[data-folds]').forEach((b) =>
    b.setAttribute('aria-pressed', String(+b.dataset.folds! === settings.folds)),
  );
  mirrorSwitch.setAttribute('aria-checked', String(settings.mirror));
  guidesSwitch.setAttribute('aria-checked', String(settings.guides));

  canvasSizeInput.value = String(S);
  presets.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) =>
    b.setAttribute('aria-pressed', String(+b.dataset.preset! === S)),
  );

  syncHistoryButtons();
}

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------

window.addEventListener('keydown', (e) => {
  const t = e.target;
  if (t instanceof HTMLInputElement && t.type === 'number') return;
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();

  if (mod && key === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
    return;
  }
  if (mod && key === 'y') {
    e.preventDefault();
    redo();
    return;
  }
  if (mod && key === 's') {
    e.preventDefault();
    void downloadPng();
    return;
  }
  if (mod || e.altKey) return;

  if (key >= '2' && key <= '9') setFolds(+key);
  else if (key === 'p' || key === 'b') setTool('pen');
  else if (key === 'e') setTool('eraser');
  else if (key === 'm') mirrorSwitch.click();
  else if (key === 'g') guidesSwitch.click();
  else if (key === '[') setSizePx(settings.sizePx - Math.max(1, Math.round(settings.sizePx * 0.15)));
  else if (key === ']') setSizePx(settings.sizePx + Math.max(1, Math.round(settings.sizePx * 0.15)));
});

// ---------------------------------------------------------------------------
// Go
// ---------------------------------------------------------------------------

applyCanvasSize(settings.canvasSize);
sizeOverlay();
