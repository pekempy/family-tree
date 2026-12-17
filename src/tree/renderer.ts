import { formatGedDate } from '@shared/dates';
import { primaryRecentLabel } from '@shared/recent';
import type { GraphPerson } from '@shared/types';
import { mediaUrl } from '../lib/api';
import { BADGE_H, BADGE_W, BRANCH_COUNT, CARD_H, CARD_W, badgeCenter, type Layout, type LayoutNode } from './layout';

/**
 * Canvas 2D tree renderer.
 *
 * Everything is drawn in world coordinates under a single transform. Only nodes and connector
 * segments intersecting the viewport are touched, and the amount of detail per card depends on its
 * on-screen size (level of detail), so cost per frame tracks what is visible, not tree size.
 * Frames are drawn on demand (dirty flag + rAF), never on a timer.
 */

interface Camera { tx: number; ty: number; zoom: number }

export interface RendererCallbacks {
  onNodeClick: (id: string, node: LayoutNode) => void;
  onCameraChange?: (zoom: number) => void;
  /** A folded-branch badge was clicked. */
  onMoreClick?: (key: string, node: LayoutNode) => void;
}

export interface FrameStats { frames: number; avgMs: number; p95Ms: number; maxMs: number; lastMs: number; visibleNodes: number; lod: number }

interface Palette {
  bg: string; surface: string; surface2: string; line: string; ink: string; ink2: string; ink3: string;
  accent: string; accentInk: string; male: string; female: string; unknown: string; edge: string; focus: string; ok: string; danger: string;
  /** Branch colours, indexed by LayoutNode.branch. */
  branch: string[];
}

const MAX_IMAGES_IN_FLIGHT = 8;
const MAX_CACHED_IMAGES = 1500;
/** Viewports narrower than this (CSS px) are treated as phones. */
const NARROW_PX = 640;
const MIN_ZOOM = 0.0004;
const MAX_ZOOM = 3;
const HALF_W = CARD_W / 2;
const HALF_H = CARD_H / 2;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class TreeRenderer {
  private ctx: CanvasRenderingContext2D;
  private cam: Camera = { tx: 0, ty: 0, zoom: 0.8 };
  private layout: Layout | null = null;
  /** Indices of nodes that carry a folded-branch badge. */
  private moreIdx: number[] = [];
  /** Visible nodes this frame, split into uncoloured and per-branch (reused to avoid allocation). */
  private neutralVis: number[] = [];
  private branchVis: number[][] = Array.from({ length: BRANCH_COUNT }, () => []);
  private w = 0;
  private h = 0;
  /** Pixels at the right edge covered by the slide-over drawer; the camera centres in the remaining space. */
  private insetRight = 0;
  private dpr = 1;
  private dirty = true;
  private raf = 0;
  private destroyed = false;
  private pal!: Palette;
  private focusId: string | null = null;
  private selectedId: string | null = null;
  private homeId: string | null = null;
  private showConfidence = false;
  private confidenceRange: { min: number; max: number } | null = null;
  private hoverIdx = -1;
  private fade = 1;
  private fadeStart = 0;
  private anim: { from: Camera; to: Camera; t0: number; dur: number } | null = null;

  private textCache = new Map<string, string>();
  private fontSerif = 'serif';
  private fontSans = 'sans-serif';
  private images = new Map<string, HTMLImageElement | 'loading' | 'error'>();
  private imageOrder: string[] = [];
  /** Photos requested by the current frame, in draw order, and how many downloads are running. */
  private want: string[] = [];
  private wantSet = new Set<string>();
  private inFlight = 0;

  private pointers = new Map<number, { x: number; y: number }>();
  private dragStart: { x: number; y: number; tx: number; ty: number; moved: boolean; time: number } | null = null;
  /** Smoothed pointer velocity (px/ms) of the primary drag, used to carry a touch fling. */
  private vel = { x: 0, y: 0, t: 0, vx: 0, vy: 0 };
  private fling: { vx: number; vy: number; t: number } | null = null;
  private lastTap: { x: number; y: number; t: number } | null = null;
  private pinch: { dist: number; zoom: number; wx: number; wy: number } | null = null;

  private frameTimes: number[] = [];
  private frameCount = 0;
  private lastMs = 0;
  private visibleNodes = 0;
  private lastLod = 0;
  private cleanup: (() => void)[] = [];

  constructor(private canvas: HTMLCanvasElement, private cb: RendererCallbacks) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.readPalette();
    this.bindEvents();
  }

  // ------------------------------------------------------------ public API

  get zoom() { return this.cam.zoom; }

  /** Replace the layout. `anchorId` keeps that person at the same screen position across the swap. */
  setLayout(layout: Layout, opts: { anchorId?: string | null; initial?: boolean } = {}) {
    const old = this.layout;
    const anchor = opts.anchorId ?? null;
    let keep: { sx: number; sy: number } | null = null;
    if (old && anchor && !opts.initial) {
      const oi = old.byId.get(anchor);
      if (oi !== undefined) {
        const n = old.nodes[oi];
        keep = { sx: n.x * this.cam.zoom + this.cam.tx, sy: n.y * this.cam.zoom + this.cam.ty };
      }
    }
    this.layout = layout;
    this.moreIdx = [];
    layout.nodes.forEach((n, i) => { if (n.more) this.moreIdx.push(i); });
    this.hoverIdx = -1;
    this.anim = null;
    this.fling = null;
    const ni = anchor ? layout.byId.get(anchor) : undefined;
    if (keep && ni !== undefined) {
      const n = layout.nodes[ni];
      this.cam.tx = keep.sx - n.x * this.cam.zoom;
      this.cam.ty = keep.sy - n.y * this.cam.zoom;
      this.startFade();
      this.flyTo(anchor!, { zoom: Math.max(this.cam.zoom, 0.55), duration: 420 });
    } else if (ni !== undefined && (layout.nodes.length > 150 || (this.w < NARROW_PX && this.fitZoom() < 0.3))) {
      // A phone cannot fit a whole chart legibly: open on the anchor at a zoom where cards show names and photos.
      this.cam.zoom = this.w < NARROW_PX ? 0.62 : 0.75;
      this.centerOn(layout.nodes[ni].x, layout.nodes[ni].y);
      this.startFade();
    } else {
      this.fit(false);
      this.startFade();
    }
    this.invalidate();
  }

  setHighlight(focusId: string | null, selectedId: string | null, homeId: string | null = null) {
    if (focusId === this.focusId && selectedId === this.selectedId && homeId === this.homeId) return;
    this.focusId = focusId;
    this.selectedId = selectedId;
    this.homeId = homeId;
    this.invalidate();
  }

  /** Re-reads colours and typefaces from the CSS variables on <html>. */
  refreshTheme() {
    this.readPalette();
    this.textCache.clear();
    this.invalidate();
    // Canvas text does not wait for web fonts: load them, then redraw with real metrics.
    void Promise.all([`600 16px ${this.fontSerif}`, `13px ${this.fontSans}`, `italic 11px ${this.fontSans}`].map((f) => document.fonts.load(f)))
      .then(() => { this.textCache.clear(); this.invalidate(); });
  }

  setInsetRight(px: number) { this.insetRight = px; }

  setShowConfidence(show: boolean) {
    if (this.showConfidence === show) return;
    this.showConfidence = show;
    this.invalidate();
  }

  setConfidenceFilter(range: { min: number; max: number } | null) {
    const prev = this.confidenceRange;
    if (prev === null && range === null) return;
    if (prev && range && prev.min === range.min && prev.max === range.max) return;
    this.confidenceRange = range;
    this.invalidate();
  }

  private isDimmedByConfidence(p: GraphPerson): boolean {
    if (!this.confidenceRange) return false;
    const cf = p.cf;
    if (cf === undefined) return true;
    return cf < this.confidenceRange.min || cf > this.confidenceRange.max;
  }

  resize(width: number, height: number) {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = width;
    this.h = height;
    this.canvas.width = Math.max(1, Math.round(width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(height * this.dpr));
    this.invalidate();
  }

  /** Zoom at which the whole chart fits the viewport (never above 1). */
  private fitZoom() {
    const l = this.layout;
    if (!l || !this.w) return 1;
    const narrow = this.w < NARROW_PX;
    const padX = narrow ? 20 : 80, padY = narrow ? 72 : 80;
    const bw = l.bounds.maxX - l.bounds.minX;
    const bh = l.bounds.maxY - l.bounds.minY;
    return clamp(Math.min((this.w - this.insetRight - padX * 2) / bw, (this.h - padY * 2) / bh, 1), MIN_ZOOM, 1);
  }

  fit(animate = true) {
    const l = this.layout;
    if (!l || !this.w) return;
    const zoom = this.fitZoom();
    const target = this.camFor((l.bounds.minX + l.bounds.maxX) / 2, (l.bounds.minY + l.bounds.maxY) / 2, zoom);
    if (animate) this.animateTo(target, 500); else { this.cam = target; this.invalidate(); this.cb.onCameraChange?.(this.cam.zoom); }
  }

  flyTo(id: string, opts: { zoom?: number; duration?: number } = {}) {
    const l = this.layout;
    const i = l?.byId.get(id);
    if (!l || i === undefined) return false;
    const n = l.nodes[i];
    const zoom = clamp(opts.zoom ?? Math.max(this.cam.zoom, 0.9), MIN_ZOOM, MAX_ZOOM);
    this.animateTo(this.camFor(n.x, n.y, zoom), opts.duration ?? this.flightDuration(n.x, n.y, zoom));
    return true;
  }

  zoomBy(factor: number, cx = this.w / 2, cy = this.h / 2, animate = false) {
    const zoom = clamp(this.cam.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    const wx = (cx - this.cam.tx) / this.cam.zoom;
    const wy = (cy - this.cam.ty) / this.cam.zoom;
    const target = { zoom, tx: cx - wx * zoom, ty: cy - wy * zoom };
    if (animate) this.animateTo(target, 220); else { this.cam = target; this.anim = null; this.invalidate(); this.cb.onCameraChange?.(zoom); }
  }

  stats(): FrameStats {
    const t = [...this.frameTimes].sort((a, b) => a - b);
    const n = t.length;
    return {
      frames: this.frameCount,
      avgMs: n ? t.reduce((a, b) => a + b, 0) / n : 0,
      p95Ms: n ? t[Math.floor(n * 0.95)] : 0,
      maxMs: n ? t[n - 1] : 0,
      lastMs: this.lastMs,
      visibleNodes: this.visibleNodes,
      lod: this.lastLod,
    };
  }

  resetStats() { this.frameTimes = []; this.frameCount = 0; }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    for (const fn of this.cleanup) fn();
  }

  // ------------------------------------------------------------ camera helpers

  private camFor(wx: number, wy: number, zoom: number): Camera {
    return { zoom, tx: (this.w - this.insetRight) / 2 - wx * zoom, ty: this.h / 2 - wy * zoom };
  }

  private centerOn(wx: number, wy: number) {
    this.cam = this.camFor(wx, wy, this.cam.zoom);
    this.cb.onCameraChange?.(this.cam.zoom);
  }

  private flightDuration(wx: number, wy: number, zoom: number) {
    const cx = ((this.w - this.insetRight) / 2 - this.cam.tx) / this.cam.zoom;
    const cy = (this.h / 2 - this.cam.ty) / this.cam.zoom;
    const dist = Math.hypot(wx - cx, wy - cy) * Math.min(this.cam.zoom, zoom);
    return clamp(280 + Math.sqrt(dist) * 14, 280, 900);
  }

  private animateTo(to: Camera, dur: number) {
    this.fling = null;
    this.anim = { from: { ...this.cam }, to, t0: performance.now(), dur };
    this.invalidate();
  }

  private startFade() { this.fade = 0; this.fadeStart = performance.now(); }

  // ------------------------------------------------------------ drawing

  private invalidate() {
    this.dirty = true;
    if (!this.raf && !this.destroyed) this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.raf = 0;
    if (this.destroyed) return;
    let animating = false;
    if (this.anim) {
      const t = clamp((now - this.anim.t0) / this.anim.dur, 0, 1);
      const e = easeInOut(t);
      const { from, to } = this.anim;
      // Interpolate zoom in log space and keep the world point under the screen centre travelling smoothly.
      const z = Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * e);
      const fx = (this.w / 2 - from.tx) / from.zoom, fy = (this.h / 2 - from.ty) / from.zoom;
      const tx2 = (this.w / 2 - to.tx) / to.zoom, ty2 = (this.h / 2 - to.ty) / to.zoom;
      const wx = fx + (tx2 - fx) * e, wy = fy + (ty2 - fy) * e;
      this.cam = { zoom: z, tx: this.w / 2 - wx * z, ty: this.h / 2 - wy * z };
      if (t >= 1) { this.cam = to; this.anim = null; }
      this.cb.onCameraChange?.(this.cam.zoom);
      animating = !!this.anim;
    }
    if (this.fling) {
      const f = this.fling;
      const dt = clamp(now - f.t, 0, 48);
      f.t = now;
      this.cam.tx += f.vx * dt;
      this.cam.ty += f.vy * dt;
      const decay = Math.exp(-dt / 320);
      f.vx *= decay; f.vy *= decay;
      if (Math.hypot(f.vx, f.vy) < 0.03) this.fling = null; else animating = true;
    }
    if (this.fade < 1) { this.fade = clamp((now - this.fadeStart) / 260, 0, 1); animating = animating || this.fade < 1; }
    const t0 = performance.now();
    this.draw();
    this.lastMs = performance.now() - t0;
    this.frameCount++;
    this.frameTimes.push(this.lastMs);
    if (this.frameTimes.length > 240) this.frameTimes.shift();
    this.dirty = false;
    if (animating || this.dirty) this.invalidate();
  };

  private lodFor(cardPx: number) {
    if (cardPx < 12) return 0;
    if (cardPx < 56) return 1;
    if (cardPx < 130) return 2;
    return 3;
  }

  private draw() {
    const { ctx, cam, dpr, pal } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const l = this.layout;
    if (!l) return;
    const k = cam.zoom * dpr;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    this.want.length = 0;
    this.wantSet.clear();
    ctx.setTransform(k, 0, 0, k, cam.tx * dpr, cam.ty * dpr);
    ctx.globalAlpha = this.fade;

    const z = cam.zoom;
    const vx0 = -cam.tx / z, vy0 = -cam.ty / z, vx1 = (this.w - cam.tx) / z, vy1 = (this.h - cam.ty) / z;
    const cardPx = CARD_W * z;
    const lod = this.lodFor(cardPx);
    this.lastLod = lod;

    // ---- connectors (single batched path per style)
    const edgeDim = this.confidenceRange ? 0.35 : 1;
    ctx.lineCap = 'butt';
    const e = l.edges;
    for (const g of l.edgeGroups) {
      const colored = g.branch >= 0;
      ctx.strokeStyle = colored ? pal.branch[g.branch] : pal.edge;
      ctx.lineWidth = colored ? Math.max(1.8 / z, 1.4) : Math.max(1.4 / z, 1);
      ctx.globalAlpha = (colored ? this.fade * 0.7 : this.fade) * edgeDim;
      ctx.beginPath();
      for (let i = g.start; i < g.end; i += 4) {
        const x1 = e[i], y1 = e[i + 1], x2 = e[i + 2], y2 = e[i + 3];
        if ((x1 < vx0 && x2 < vx0) || (x1 > vx1 && x2 > vx1) || (y1 < vy0 && y2 < vy0) || (y1 > vy1 && y2 > vy1)) continue;
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();
    }
    ctx.strokeStyle = pal.accent;
    ctx.globalAlpha = this.fade * 0.8 * edgeDim;
    ctx.lineWidth = Math.max(2 / z, 1.6);
    ctx.beginPath();
    const c = l.coupleEdges;
    for (let i = 0; i < c.length; i += 4) {
      const x1 = c[i], y1 = c[i + 1], x2 = c[i + 2], y2 = c[i + 3];
      if (Math.max(x1, x2) < vx0 || Math.min(x1, x2) > vx1 || Math.max(y1, y2) < vy0 || Math.min(y1, y2) > vy1) continue;
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
    }
    ctx.stroke();
    ctx.globalAlpha = this.fade;

    // ---- nodes
    const vis: number[] = [];
    const nodes = l.nodes;
    const mx = HALF_W, my = HALF_H;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.x + mx < vx0 || n.x - mx > vx1 || n.y + my < vy0 || n.y - my > vy1) continue;
      vis.push(i);
    }
    this.visibleNodes = vis.length;

    const renderPass = (subset: number[], alpha: number) => {
      if (!subset.length) return;
      ctx.globalAlpha = alpha;
      this.neutralVis.length = 0;
      for (const b of this.branchVis) b.length = 0;
      for (const i of subset) {
        const br = nodes[i].branch;
        if (br === undefined) this.neutralVis.push(i); else this.branchVis[br].push(i);
      }
      if (lod === 0) this.drawDots(subset, nodes, z);
      else if (lod === 1) this.drawBlocks(subset, nodes);
      else this.drawCards(subset, nodes, lod);
    };

    if (this.confidenceRange) {
      const dim: number[] = [];
      const lit: number[] = [];
      for (const i of vis) (this.isDimmedByConfidence(nodes[i].p) ? dim : lit).push(i);
      renderPass(dim, this.fade * 0.14);
      renderPass(lit, this.fade);
    } else {
      renderPass(vis, this.fade);
    }
    this.drawMarkers(vis, nodes, lod);
    this.pumpImages();

    ctx.globalAlpha = 1;
  }

  private sexColor(p: GraphPerson) {
    return p.x === 'M' ? this.pal.male : p.x === 'F' ? this.pal.female : this.pal.unknown;
  }

  /** Far zoom: one coloured rectangle per person, batched per colour. */
  private drawDots(vis: number[], nodes: LayoutNode[], z: number) {
    const { ctx, pal } = this;
    const minSide = 2.5 / z;
    const w = Math.max(CARD_W, minSide), h = Math.max(CARD_H, minSide);
    for (const sex of ['M', 'F', 'U'] as const) {
      ctx.fillStyle = sex === 'M' ? pal.male : sex === 'F' ? pal.female : pal.unknown;
      ctx.beginPath();
      for (const i of this.neutralVis) {
        const n = nodes[i];
        if (n.p.x !== sex) continue;
        ctx.rect(n.x - w / 2, n.y - h / 2, w, h);
      }
      ctx.fill();
    }
    for (let b = 0; b < BRANCH_COUNT; b++) {
      const list = this.branchVis[b];
      if (!list.length) continue;
      ctx.fillStyle = pal.branch[b];
      ctx.beginPath();
      for (const i of list) { const n = nodes[i]; ctx.rect(n.x - w / 2, n.y - h / 2, w, h); }
      ctx.fill();
    }
  }

  /** Mid-far zoom: plain cards with a sex-coloured stripe; no text. */
  private drawBlocks(vis: number[], nodes: LayoutNode[]) {
    const { ctx, pal } = this;
    ctx.fillStyle = pal.surface;
    ctx.strokeStyle = pal.line;
    ctx.lineWidth = 1 / this.cam.zoom;
    ctx.beginPath();
    for (const i of vis) { const n = nodes[i]; ctx.rect(n.x - HALF_W, n.y - HALF_H, CARD_W, CARD_H); }
    ctx.fill();
    ctx.stroke();
    const baseAlpha = ctx.globalAlpha;
    for (let b = 0; b < BRANCH_COUNT; b++) {
      const list = this.branchVis[b];
      if (!list.length) continue;
      ctx.beginPath();
      for (const i of list) { const n = nodes[i]; ctx.rect(n.x - HALF_W, n.y - HALF_H, CARD_W, CARD_H); }
      ctx.fillStyle = pal.branch[b];
      ctx.globalAlpha = baseAlpha * 0.22;
      ctx.fill();
      ctx.globalAlpha = baseAlpha * 0.7;
      ctx.strokeStyle = pal.branch[b];
      ctx.lineWidth = 1.6 / this.cam.zoom;
      ctx.stroke();
      ctx.globalAlpha = baseAlpha;
    }
    for (const sex of ['M', 'F', 'U'] as const) {
      ctx.fillStyle = sex === 'M' ? pal.male : sex === 'F' ? pal.female : pal.unknown;
      ctx.beginPath();
      for (const i of vis) {
        const n = nodes[i];
        if (n.p.x !== sex) continue;
        ctx.rect(n.x - HALF_W, n.y - HALF_H, 14, CARD_H);
      }
      ctx.fill();
    }
    // Far-ish zoom: still show who has a photo.
    if (this.cam.zoom * CARD_W >= 28) {
      for (const i of vis) { const n = nodes[i]; if (n.p.ph) this.drawAvatar(n, n.x - HALF_W + 56, n.y, 36); }
    }
  }

  /** Focus / selection / hover rings, shared by all LODs. */
  private drawMarkers(vis: number[], nodes: LayoutNode[], lod: number) {
    const { ctx, pal } = this;
    const z = this.cam.zoom;
    // Match the cards' corner radius (blocks at far LODs are tighter) and keep
    // rings concentric by growing the radius with the padding.
    const baseR = lod >= 2 ? 10 : 6;
    const ring = (i: number, color: string, width: number, pad: number, fillAlpha = 0) => {
      const n = nodes[i];
      const p = pad / z;
      ctx.beginPath();
      ctx.roundRect(n.x - HALF_W - p, n.y - HALF_H - p, CARD_W + p * 2, CARD_H + p * 2, baseR + p);
      if (fillAlpha) {
        ctx.globalAlpha = fillAlpha;
        ctx.fillStyle = color;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = width / z;
      ctx.stroke();
    };
    const prevAlpha = ctx.globalAlpha;
    ctx.globalAlpha = 1;
    for (const i of vis) {
      const n = nodes[i];
      if (n.id === this.focusId && !n.dup) ring(i, pal.focus, 2.5, 3);
      if (n.id === this.selectedId) ring(i, pal.accent, 2, lod === 0 ? 7 : 6);
    }
    if (this.hoverIdx >= 0 && vis.includes(this.hoverIdx)) {
      // A soft accent wash with a thin edge hugging the card — no floating grey box.
      ring(this.hoverIdx, pal.accent, 1.5, 0, 0.09);
    }
    ctx.globalAlpha = prevAlpha;
  }

  private drawCards(vis: number[], nodes: LayoutNode[], lod: number) {
    const { ctx, pal } = this;
    const z = this.cam.zoom;
    const R = 10;
    const detailed = lod === 3;

    // base fill + border in two batched passes
    ctx.fillStyle = pal.surface;
    ctx.beginPath();
    for (const i of vis) { const n = nodes[i]; ctx.roundRect(n.x - HALF_W, n.y - HALF_H, CARD_W, CARD_H, R); }
    ctx.fill();
    ctx.strokeStyle = pal.line;
    ctx.lineWidth = 1.2 / z;
    ctx.beginPath();
    for (const i of this.neutralVis) { const n = nodes[i]; if (!n.dup) ctx.roundRect(n.x - HALF_W, n.y - HALF_H, CARD_W, CARD_H, R); }
    ctx.stroke();
    ctx.setLineDash([6 / z, 4 / z]);
    ctx.beginPath();
    for (const i of this.neutralVis) { const n = nodes[i]; if (n.dup) ctx.roundRect(n.x - HALF_W, n.y - HALF_H, CARD_W, CARD_H, R); }
    ctx.stroke();
    ctx.setLineDash([]);

    // branch-coloured cards: a light tint plus a coloured border
    const baseAlpha = ctx.globalAlpha;
    for (let b = 0; b < BRANCH_COUNT; b++) {
      const list = this.branchVis[b];
      if (!list.length) continue;
      ctx.beginPath();
      for (const i of list) { const n = nodes[i]; ctx.roundRect(n.x - HALF_W, n.y - HALF_H, CARD_W, CARD_H, R); }
      ctx.fillStyle = pal.branch[b];
      ctx.globalAlpha = baseAlpha * 0.07;
      ctx.fill();
      ctx.globalAlpha = baseAlpha * 0.7;
      ctx.strokeStyle = pal.branch[b];
      ctx.lineWidth = 1.5 / z;
      ctx.beginPath();
      for (const i of list) { const n = nodes[i]; if (!n.dup) ctx.roundRect(n.x - HALF_W, n.y - HALF_H, CARD_W, CARD_H, R); }
      ctx.stroke();
      ctx.setLineDash([6 / z, 4 / z]);
      ctx.beginPath();
      for (const i of list) { const n = nodes[i]; if (n.dup) ctx.roundRect(n.x - HALF_W, n.y - HALF_H, CARD_W, CARD_H, R); }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = baseAlpha;
    }

    // sex stripe along the left edge
    for (const sex of ['M', 'F', 'U'] as const) {
      ctx.fillStyle = sex === 'M' ? pal.male : sex === 'F' ? pal.female : pal.unknown;
      ctx.beginPath();
      for (const i of vis) {
        const n = nodes[i];
        if (n.p.x !== sex) continue;
        ctx.roundRect(n.x - HALF_W, n.y - HALF_H, 7, CARD_H, [R, 0, 0, R]);
      }
      ctx.fill();
    }

    // text
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const textX = detailed ? 84 : 76;
    const maxW = CARD_W - textX - 12;
    for (const i of vis) {
      const n = nodes[i];
      const p = n.p;
      const left = n.x - HALF_W;
      ctx.fillStyle = pal.ink;
      if (!detailed) {
        this.drawAvatar(n, left + 42, n.y, 28);
        ctx.fillStyle = pal.ink;
        ctx.font = `600 17px ${this.fontSerif}`;
        ctx.fillText(this.ellipsize(`n:${p.id}`, p.n || 'Unknown', maxW, ctx.font), left + textX, n.y - 2);
        ctx.fillStyle = pal.ink2;
        ctx.font = `13px ${this.fontSans}`;
        const span = lifeSpan(p);
        if (span) ctx.fillText(span, left + textX, n.y + 20);
        continue;
      }
      this.drawAvatar(n, left + 46, n.y, 31);
      ctx.fillStyle = pal.ink;
      ctx.font = `600 16px ${this.fontSerif}`;
      ctx.fillText(this.ellipsize(`n:${p.id}`, p.n || 'Unknown', maxW, ctx.font), left + textX, n.y - 14);
      ctx.fillStyle = pal.ink2;
      ctx.font = `12.5px ${this.fontSans}`;
      const birth = p.bd ? `b. ${formatGedDate(p.bd)}` : p.b ? `b. ${p.b}` : '';
      const death = p.dd ? `d. ${formatGedDate(p.dd)}` : p.d ? `d. ${p.d}` : p.lv ? '' : p.dc ? 'deceased' : '';
      const dates = [birth, death].filter(Boolean).join('  ');
      if (dates) ctx.fillText(this.ellipsize(`d:${p.id}`, dates, maxW, ctx.font), left + textX, n.y + 4);
      const place = p.bp ?? p.dp;
      if (place) {
        ctx.fillStyle = pal.ink3;
        ctx.fillText(this.ellipsize(`p:${p.id}`, place, maxW, ctx.font), left + textX, n.y + 22);
      }
      if (n.dup) {
        ctx.fillStyle = pal.ink3;
        ctx.font = `italic 11px ${this.fontSans}`;
        ctx.fillText('shown elsewhere', left + textX, n.y + HALF_H - 5);
      }
    }
    this.drawHomeBadge(vis, nodes);
    this.drawRecentBadges(vis, nodes);
    if (this.showConfidence) this.drawConfidenceBadges(vis, nodes);
    this.drawBadges(vis, nodes);
  }

  private drawHomeBadge(vis: number[], nodes: LayoutNode[]) {
    if (!this.homeId) return;
    const { ctx, pal } = this;
    for (const i of vis) {
      const n = nodes[i];
      if (n.id !== this.homeId || n.dup) continue;
      const bw = 42;
      const bh = 18;
      const bx = n.x + HALF_W - bw - 8;
      const by = n.y - HALF_H - bh / 2;
      ctx.fillStyle = pal.accent;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, bh / 2);
      ctx.fill();
      ctx.fillStyle = pal.accentInk;
      ctx.font = `600 10.5px ${this.fontSans}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Home', bx + bw / 2, by + bh / 2 + 0.5);
    }
  }

  private drawRecentBadges(vis: number[], nodes: LayoutNode[]) {
    const { ctx, pal } = this;
    ctx.font = `600 10px ${this.fontSans}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const bh = 18;
    for (const i of vis) {
      const n = nodes[i];
      if (n.dup) continue;
      const label = primaryRecentLabel(n.p.nk);
      if (!label) continue;
      const bw = Math.max(38, Math.ceil(ctx.measureText(label).width) + 14);
      const homeOffset = n.id === this.homeId ? 48 : 0;
      const bx = n.x + HALF_W - bw - 8 - homeOffset;
      const by = n.y - HALF_H - bh / 2;
      ctx.fillStyle = pal.ok;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, bh / 2);
      ctx.fill();
      ctx.fillStyle = pal.accentInk;
      ctx.fillText(label, bx + bw / 2, by + bh / 2 + 0.5);
    }
  }

  private drawConfidenceBadges(vis: number[], nodes: LayoutNode[]) {
    const { ctx, pal } = this;
    const total = 10;
    const step = (Math.PI * 2) / total;
    const gap = 0.14;
    const outerR = 13.5;
    const ringR = 10.2;
    const prevAlpha = ctx.globalAlpha;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 9.5px ${this.fontSans}`;
    ctx.lineCap = 'butt';

    for (const i of vis) {
      const n = nodes[i];
      const cf = n.p.cf;
      if (n.dup || !cf || cf < 1 || cf > 10) continue;

      const cx = n.x - HALF_W + 4;
      const cy = n.y - HALF_H - 2;

      // Solid disc backing so the ring reads crisply over the top-left corner of the card.
      ctx.globalAlpha = prevAlpha;
      ctx.fillStyle = pal.surface;
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 1;
      ctx.stroke();

      const fillColor = cf >= 8 ? pal.ok : cf >= 5 ? pal.focus : pal.danger;
      ctx.lineWidth = 3;
      for (let s = 0; s < total; s++) {
        const a0 = -Math.PI / 2 + s * step + gap / 2;
        const a1 = -Math.PI / 2 + (s + 1) * step - gap / 2;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, a0, a1);
        if (s < cf) {
          ctx.globalAlpha = prevAlpha;
          ctx.strokeStyle = fillColor;
        } else {
          ctx.globalAlpha = prevAlpha * 0.45;
          ctx.strokeStyle = pal.line;
        }
        ctx.stroke();
      }

      ctx.globalAlpha = prevAlpha;
      ctx.fillStyle = pal.ink;
      ctx.fillText(String(cf), cx, cy + 0.5);
    }
    ctx.globalAlpha = prevAlpha;
  }

  private drawBadges(vis: number[], nodes: LayoutNode[]) {
    const l = this.layout;
    if (!l || !this.moreIdx.length) return;
    const { ctx, pal } = this;
    const orientation = l.params.orientation;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 13px ${this.fontSans}`;
    for (const i of vis) {
      const n = nodes[i];
      if (!n.more) continue;
      const c = badgeCenter(n, orientation);
      ctx.fillStyle = pal.accent;
      ctx.beginPath();
      ctx.roundRect(c.x - BADGE_W / 2, c.y - BADGE_H / 2, BADGE_W, BADGE_H, BADGE_H / 2);
      ctx.fill();
      ctx.fillStyle = pal.accentInk;
      ctx.fillText(`+${n.more.count.toLocaleString()}`, c.x, c.y + 0.5);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  /** Folded-branch badge under a screen point, or -1. Badges only exist at card zoom levels. */
  private hitBadge(sx: number, sy: number, touch = false): number {
    const l = this.layout;
    if (!l || this.lastLod < 2) return -1;
    const z = this.cam.zoom;
    const wx = (sx - this.cam.tx) / z, wy = (sy - this.cam.ty) / z;
    // Fingers need roughly a 44 x 36 px target even though the drawn badge is smaller.
    const hw = Math.max(BADGE_W / 2, touch ? 22 / z : 0), hh = Math.max(BADGE_H / 2, touch ? 18 / z : 0);
    for (const i of this.moreIdx) {
      const n = l.nodes[i];
      const c = badgeCenter(n, l.params.orientation);
      if (Math.abs(wx - c.x) <= hw && Math.abs(wy - c.y) <= hh) return i;
    }
    return -1;
  }

  private drawAvatar(n: LayoutNode, cx: number, cy: number, r: number) {
    const { ctx, pal } = this;
    const photo = n.p.ph;
    const img = photo ? this.getImage(photo) : null;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    if (img) {
      const s = Math.min(img.naturalWidth, img.naturalHeight) || 1;
      ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, cx - r, cy - r, r * 2, r * 2);
    } else {
      const baseAlpha = ctx.globalAlpha;
      ctx.fillStyle = pal.surface2;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      ctx.fillStyle = this.sexColor(n.p);
      ctx.globalAlpha = baseAlpha * 0.9;
      ctx.font = `600 ${Math.round(r * 0.72)}px ${this.fontSerif}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(initials(n.p), cx, cy + 1);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.globalAlpha = baseAlpha;
    }
    ctx.restore();
    ctx.strokeStyle = pal.line;
    ctx.lineWidth = 1 / this.cam.zoom;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  /** The photo if it has loaded; otherwise asks for it and returns null. */
  private getImage(mediaId: string): HTMLImageElement | null {
    const hit = this.images.get(mediaId);
    if (hit && hit !== 'loading' && hit !== 'error') return hit;
    if (!hit && !this.wantSet.has(mediaId)) { this.wantSet.add(mediaId); this.want.push(mediaId); }
    return null;
  }

  /** Starts loading the photos this frame asked for, a few at a time, in the order they were drawn. */
  private pumpImages() {
    for (let i = 0; i < this.want.length && this.inFlight < MAX_IMAGES_IN_FLIGHT; i++) {
      const id = this.want[i];
      if (this.images.has(id)) continue;
      this.images.set(id, 'loading');
      this.imageOrder.push(id);
      if (this.imageOrder.length > MAX_CACHED_IMAGES) this.images.delete(this.imageOrder.shift()!);
      this.inFlight++;
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        this.inFlight--;
        if (this.images.get(id) === 'loading') this.images.set(id, img);
        this.invalidate();
      };
      img.onerror = () => {
        this.inFlight--;
        if (this.images.get(id) === 'loading') this.images.set(id, 'error');
        // A failed photo (offline blip, server restart) gets another chance later.
        setTimeout(() => { if (this.images.get(id) === 'error') this.images.delete(id); }, 15000);
        this.invalidate();
      };
      img.src = mediaUrl(id, 'thumb');
    }
  }

  /** Truncate with an ellipsis to fit `maxW` world units; cached because measureText is the hot spot. */
  private ellipsize(key: string, text: string, maxW: number, font: string): string {
    const ck = `${key}|${font}|${maxW}`;
    const hit = this.textCache.get(ck);
    if (hit !== undefined) return hit;
    const ctx = this.ctx;
    let out = text;
    if (ctx.measureText(out).width > maxW) {
      let lo = 0, hi = text.length;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (ctx.measureText(text.slice(0, mid) + '…').width <= maxW) lo = mid; else hi = mid - 1;
      }
      out = text.slice(0, lo).trimEnd() + '…';
    }
    if (this.textCache.size > 20000) this.textCache.clear();
    this.textCache.set(ck, out);
    return out;
  }

  private readPalette() {
    const cs = getComputedStyle(document.documentElement);
    const v = (name: string) => cs.getPropertyValue(name).trim();
    this.fontSerif = v('--ft-serif') || this.fontSerif;
    this.fontSans = v('--ft-sans') || this.fontSans;
    this.pal = {
      bg: v('--c-bg'), surface: v('--c-surface'), surface2: v('--c-surface-2'), line: v('--c-line'),
      ink: v('--c-ink'), ink2: v('--c-ink-2'), ink3: v('--c-ink-3'), accent: v('--c-accent'), accentInk: v('--c-accent-ink'),
      male: v('--c-male'), female: v('--c-female'), unknown: v('--c-unknown'), edge: v('--c-edge'), focus: v('--c-focus'), ok: v('--c-ok') || '#4f7a49', danger: v('--c-danger') || '#b23a2e',
      branch: Array.from({ length: BRANCH_COUNT }, (_, i) => v(`--c-b${i}`)),
    };
  }

  // ------------------------------------------------------------ input

  private hit(sx: number, sy: number, fuzz = 0): number {
    const l = this.layout;
    if (!l) return -1;
    const z = this.cam.zoom;
    const wx = (sx - this.cam.tx) / z, wy = (sy - this.cam.ty) / z;
    // Tiny cards still get a usable target (min 8 screen px, more for a finger).
    const hx = Math.max(HALF_W, (4 + fuzz) / z), hy = Math.max(HALF_H, (4 + fuzz) / z);
    const nodes = l.nodes;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      if (Math.abs(wx - n.x) <= hx && Math.abs(wy - n.y) <= hy) return i;
    }
    return -1;
  }

  private bindEvents() {
    const cv = this.canvas;
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      cv.addEventListener(type, fn as EventListener, opts);
      this.cleanup.push(() => cv.removeEventListener(type, fn as EventListener));
    };
    const pos = (e: PointerEvent | WheelEvent) => {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    on('wheel', (e) => {
      e.preventDefault();
      const p = pos(e);
      this.anim = null;
      this.fling = null;
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      // Pinch gestures arrive with ctrlKey and small deltas, so they get a finer factor.
      const factor = Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0016));
      if (e.shiftKey && !e.ctrlKey) {
        this.cam.tx -= dy; this.invalidate();
        return;
      }
      this.zoomBy(factor, p.x, p.y);
    }, { passive: false });

    on('pointerdown', (e) => {
      try { cv.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      const p = pos(e);
      this.pointers.set(e.pointerId, p);
      this.anim = null;
      this.fling = null;
      if (this.pointers.size === 1) {
        const t = performance.now();
        this.dragStart = { x: p.x, y: p.y, tx: this.cam.tx, ty: this.cam.ty, moved: false, time: t };
        this.vel = { x: p.x, y: p.y, t, vx: 0, vy: 0 };
      } else if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.cam.zoom, wx: (mx - this.cam.tx) / this.cam.zoom, wy: (my - this.cam.ty) / this.cam.zoom };
        if (this.dragStart) this.dragStart.moved = true;
      }
    });

    on('pointermove', (e) => {
      const p = pos(e);
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, p);
      if (this.pinch && this.pointers.size >= 2) {
        const [a, b] = [...this.pointers.values()];
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const zoom = clamp(this.pinch.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / this.pinch.dist), MIN_ZOOM, MAX_ZOOM);
        this.cam = { zoom, tx: mx - this.pinch.wx * zoom, ty: my - this.pinch.wy * zoom };
        this.invalidate();
        this.cb.onCameraChange?.(zoom);
        return;
      }
      const d = this.dragStart;
      if (d && this.pointers.size === 1) {
        const dx = p.x - d.x, dy = p.y - d.y;
        // A resting finger jitters more than a mouse, so touch gets a wider tap slop.
        if (!d.moved && Math.hypot(dx, dy) > (e.pointerType === 'mouse' ? 4 : 10)) d.moved = true;
        if (d.moved) {
          const t = performance.now(), dtm = t - this.vel.t;
          if (dtm > 0) {
            this.vel = { x: p.x, y: p.y, t, vx: this.vel.vx * 0.6 + ((p.x - this.vel.x) / dtm) * 0.4, vy: this.vel.vy * 0.6 + ((p.y - this.vel.y) / dtm) * 0.4 };
          }
          this.cam.tx = d.tx + dx;
          this.cam.ty = d.ty + dy;
          cv.style.cursor = 'grabbing';
          this.invalidate();
        }
        return;
      }
      if (e.pointerType === 'mouse') {
        const idx = this.hit(p.x, p.y);
        if (idx !== this.hoverIdx) {
          this.hoverIdx = idx;
          this.invalidate();
        }
        cv.style.cursor = idx >= 0 || this.hitBadge(p.x, p.y) >= 0 ? 'pointer' : 'grab';
      }
    });

    const end = (e: PointerEvent) => {
      const d = this.dragStart;
      const p = pos(e);
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinch = null;
      if (this.pointers.size === 0) {
        const touch = e.pointerType !== 'mouse';
        const now = performance.now();
        if (d && !d.moved && now - d.time < 700 && e.type === 'pointerup') {
          const badge = this.hitBadge(p.x, p.y, touch);
          const idx = badge >= 0 ? badge : this.hit(p.x, p.y, touch ? 8 : 0);
          if (idx >= 0 && this.layout) {
            const n = this.layout.nodes[idx];
            if (badge >= 0 && n.more) this.cb.onMoreClick?.(n.more.key, n);
            else this.cb.onNodeClick(n.id, n);
            this.lastTap = null;
          } else if (now - d.time < 300) {
            // Double tap on empty canvas zooms in around the tap.
            const lt = this.lastTap;
            if (lt && now - lt.t < 350 && Math.hypot(p.x - lt.x, p.y - lt.y) < 32) { this.zoomBy(2.2, p.x, p.y, true); this.lastTap = null; }
            else this.lastTap = { x: p.x, y: p.y, t: now };
          }
        } else if (d?.moved && touch && e.type === 'pointerup' && now - this.vel.t < 90 && Math.hypot(this.vel.vx, this.vel.vy) > 0.2) {
          this.fling = { vx: this.vel.vx, vy: this.vel.vy, t: now };
          this.invalidate();
        }
        this.dragStart = null;
        cv.style.cursor = this.hoverIdx >= 0 ? 'pointer' : 'grab';
      }
    };
    on('pointerup', end);
    on('pointercancel', end);
    on('pointerleave', () => { if (this.hoverIdx !== -1 && this.pointers.size === 0) { this.hoverIdx = -1; this.invalidate(); } });

    on('keydown', (e) => {
      const step = 120;
      switch (e.key) {
        case 'ArrowLeft': this.cam.tx += step; break;
        case 'ArrowRight': this.cam.tx -= step; break;
        case 'ArrowUp': this.cam.ty += step; break;
        case 'ArrowDown': this.cam.ty -= step; break;
        case '+': case '=': this.zoomBy(1.25, undefined, undefined, true); return;
        case '-': case '_': this.zoomBy(0.8, undefined, undefined, true); return;
        case '0': this.fit(); return;
        default: return;
      }
      e.preventDefault();
      this.anim = null;
      this.invalidate();
    });
  }
}

function lifeSpan(p: GraphPerson): string {
  if (p.b && p.d) return `${p.b} – ${p.d}`;
  if (p.b) return p.dc ? `${p.b} – ` : `b. ${p.b}`;
  if (p.d) return `d. ${p.d}`;
  return '';
}

function initials(p: GraphPerson): string {
  const a = p.g.trim()[0] ?? '';
  const b = p.s.trim()[0] ?? '';
  return (a + b).toUpperCase() || '?';
}
