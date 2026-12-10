/**
 * Zero-allocation TypeScript CPU simulation engine with 1:1 mathematical parity
 * to the WGSL compute shaders (`hex_ca.wgsl` and `ishida_gather.wgsl`),
 * plus interactive hex brush painting and optional stochastic Ishida comparison mode.
 */

import {
  axialDeltaToOffsetDelta,
  buildParityOffsetTable,
  buildSpiralOffsets,
  EVEN_R_NEIGHBORS,
  wrap,
} from "../hex/coords";
import type { ExperimentPreset, IshidaParams, RingRuleParams, RuleFamily } from "../presets";

export function isDiscretePackedFamily(family: RuleFamily): boolean {
  return (
    family === "hex-life-ca" ||
    family === "hex-generations" ||
    family === "hex-cyclic" ||
    family === "hex-rgb-mandala" ||
    family === "young-gradient" ||
    family === "young-rosettes" ||
    family === "young-coupled" ||
    family === "bell-lenia"
  );
}

export function isAlphaPackedPreset(preset: ExperimentPreset): boolean {
  return (
    isDiscretePackedFamily(preset.family) ||
    (preset.family === "gaussian-lenia" && (preset.ring?.palette ?? 0) > 0)
  );
}

const LENIA_PALS: Record<number, readonly [number, number, number][]> = {
  1: [[0, 0, 0], [22, 36, 94], [52, 124, 244], [148, 224, 255], [255, 252, 234]],
  2: [[0, 0, 0], [14, 42, 82], [24, 146, 188], [96, 238, 198], [240, 255, 246]],
  3: [[0, 0, 0], [16, 58, 52], [38, 154, 112], [150, 242, 148], [246, 255, 224]],
  4: [[0, 0, 0], [44, 20, 92], [124, 62, 204], [222, 114, 246], [255, 236, 255]],
  5: [[0, 0, 0], [76, 18, 60], [192, 46, 84], [252, 152, 54], [255, 248, 208]],
};

export function leniaPaletteRgb(v: number, palId: number): [number, number, number] {
  if (v <= 0.002) return [0, 0, 0];
  const stops = LENIA_PALS[palId] ?? LENIA_PALS[1];
  const t = Math.max(0, Math.min(1, v)) * 4;
  const seg = Math.min(Math.floor(t), 3);
  const f = t - seg;
  const a = stops[seg];
  const b = stops[seg + 1];
  return [
    (a[0] + (b[0] - a[0]) * f) / 255,
    (a[1] + (b[1] - a[1]) * f) / 255,
    (a[2] + (b[2] - a[2]) * f) / 255,
  ];
}

const CYCLIC_PAL8: readonly [number, number, number][] = [
  [255 / 255, 56 / 255, 92 / 255],
  [255 / 255, 138 / 255, 42 / 255],
  [244 / 255, 224 / 255, 54 / 255],
  [72 / 255, 232 / 255, 96 / 255],
  [38 / 255, 226 / 255, 214 / 255],
  [46 / 255, 138 / 255, 255 / 255],
  [136 / 255, 76 / 255, 255 / 255],
  [232 / 255, 62 / 255, 216 / 255],
];

export function cyclicColorRgb(state: number, kStates: number): [number, number, number] {
  if (kStates === 8) return CYCLIC_PAL8[state & 7];
  const h = (state % Math.max(kStates, 1)) / Math.max(kStates, 1);
  const s = 0.84;
  const v = 0.96;
  const f = (n: number) => {
    const k = (n + h * 6) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)];
}

export function discreteActiveColor(preset: ExperimentPreset, stateVal = 1): [number, number, number] {
  if (preset.family === "hex-life-ca") {
    const cm = preset.discrete?.colorMode ?? 0;
    if (cm === 0) return [35 / 255, 175 / 255, 1.0];
    if (cm === 1) return [248 / 255, 128 / 255, 76 / 255];
    if (cm === 2) return [235 / 255, 170 / 255, 178 / 255];
    if (cm === 3) return [235 / 255, 240 / 255, 1.0];
    return [244 / 255, 180 / 255, 42 / 255];
  }
  if (preset.family === "hex-generations") {
    const cm = preset.discrete?.colorMode ?? 0;
    const states = Math.max(preset.discrete?.states ?? 3, 3);
    if (stateVal <= 0) return [0, 0, 0];
    if (cm === 0) {
      if (stateVal === 1) return [195 / 255, 245 / 255, 1.0];
      const frac = 1.0 - (stateVal - 2) / Math.max(states - 2, 1);
      return [
        (18 + (38 - 18) * frac) / 255,
        (36 + (96 - 36) * frac) / 255,
        (95 + (212 - 95) * frac) / 255,
      ];
    }
    if (stateVal === 1) return [255 / 255, 248 / 255, 212 / 255];
    if (stateVal === 2) return [252 / 255, 152 / 255, 62 / 255];
    if (stateVal === 3) return [188 / 255, 62 / 255, 92 / 255];
    if (stateVal === 4) return [86 / 255, 28 / 255, 98 / 255];
    return [34 / 255, 18 / 255, 56 / 255];
  }
  if (preset.family === "hex-cyclic") {
    return cyclicColorRgb(stateVal, Math.max(preset.discrete?.states ?? 8, 2));
  }
  if (preset.family === "hex-rgb-mandala") {
    if (stateVal === 1) return [248 / 255, 44 / 255, 52 / 255];
    if (stateVal === 2) return [34 / 255, 228 / 255, 72 / 255];
    if (stateVal === 3) return [36 / 255, 108 / 255, 255 / 255];
    return [0, 0, 0];
  }
  if (preset.family === "young-gradient") {
    return stateVal > 0 ? [200 / 255, 200 / 255, 140 / 255] : [0, 0, 0];
  }
  if (preset.family === "young-rosettes") {
    if ((stateVal & 2) !== 0) return [20 / 255, 14 / 255, 12 / 255];
    if ((stateVal & 1) !== 0) return [138 / 255, 86 / 255, 30 / 255];
    return [194 / 255, 140 / 255, 62 / 255];
  }
  if (preset.family === "young-coupled") {
    const a = stateVal & 1;
    const b = (stateVal >> 1) & 1;
    if (a && b) return [240 / 255, 232 / 255, 1.0];
    if (a) return [52 / 255, 218 / 255, 245 / 255];
    if (b) return [242 / 255, 74 / 255, 146 / 255];
    return [0, 0, 0];
  }
  if (preset.family === "bell-lenia" || (preset.family === "gaussian-lenia" && (preset.ring?.palette ?? 0) > 0)) {
    return leniaPaletteRgb(stateVal, preset.ring?.palette ?? 1);
  }
  return preset.ring?.activeColor ?? [1, 1, 1];
}

/** Deterministic Mulberry32 PRNG for reproducible experiment runs. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface GridMetrics {
  step: number;
  activeCells: number;
  activeRatio: number;
  meanLuminance: number;
  totalMass: number;
  changedCells: number;
}

export function createInitialGrid(
  preset: ExperimentPreset,
  width: number,
  height: number,
  seedOverride?: number,
): { colors: Float32Array; state: Uint32Array; tokens: Float32Array } {
  const n = width * height;
  const colors = new Float32Array(n * 4);
  const state = new Uint32Array(n);
  const tokens = new Float32Array(n);
  const rng = createRng(seedOverride ?? preset.seed);

  const isDiscrete = isAlphaPackedPreset(preset);
  for (let i = 0; i < n; i++) {
    if (preset.family === "young-rosettes") {
      colors[i * 4] = 194 / 255;
      colors[i * 4 + 1] = 140 / 255;
      colors[i * 4 + 2] = 62 / 255;
      colors[i * 4 + 3] = 0.0;
    } else {
      colors[i * 4 + 3] = isDiscrete ? 0.0 : 1.0;
    }
  }

  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);
  const activeCol = isDiscrete
    ? discreteActiveColor(preset, 1)
    : (preset.ring?.activeColor ?? [1.0, 1.0, 1.0]);

  const setDiscreteCell = (idx: number, stateVal: number) => {
    const col = discreteActiveColor(preset, stateVal);
    state[idx] = stateVal;
    colors[idx * 4] = col[0];
    colors[idx * 4 + 1] = col[1];
    colors[idx * 4 + 2] = col[2];
    colors[idx * 4 + 3] = stateVal;
  };

  switch (preset.initMode) {
    case "center-1": {
      const idx = cy * width + cx;
      if (isDiscrete) {
        setDiscreteCell(idx, 1);
      } else {
        state[idx] = 1;
        colors[idx * 4] = 1.0;
        colors[idx * 4 + 1] = 0.0;
        colors[idx * 4 + 2] = 0.0;
      }
      tokens[idx] = preset.ishida?.initTokens ?? 10000;
      break;
    }
    case "center-2x2": {
      const coords: [number, number][] = [
        [cx, cy],
        [cx + 1, cy],
        [cx, cy + 1],
        [cx + 1, cy + 1],
      ];
      const initTok = preset.ishida?.initTokens ?? 10000;
      for (const [x, y] of coords) {
        const idx = wrap(y, height) * width + wrap(x, width);
        if (isDiscrete) {
          setDiscreteCell(idx, 1);
        } else {
          state[idx] = 1;
          colors[idx * 4] = 0.95;
          colors[idx * 4 + 1] = 0.97;
          colors[idx * 4 + 2] = 1.0;
        }
        tokens[idx] = initTok;
      }
      break;
    }
    case "center-rosette": {
      const dirs = EVEN_R_NEIGHBORS[cy & 1];
      const pts: [number, number][] = [[cx, cy]];
      for (const [dx, dy] of dirs) pts.push([cx + dx, cy + dy]);
      for (const [x, y] of pts) {
        const idx = wrap(y, height) * width + wrap(x, width);
        if (isDiscrete) {
          setDiscreteCell(idx, 1);
        } else {
          state[idx] = 1;
          colors[idx * 4] = activeCol[0];
          colors[idx * 4 + 1] = activeCol[1];
          colors[idx * 4 + 2] = activeCol[2];
        }
      }
      break;
    }
    case "coupled-random": {
      const density = preset.initDensity ?? 0.22;
      for (let i = 0; i < n; i++) {
        const a = rng() < density ? 1 : 0;
        const b = rng() < density ? 1 : 0;
        const s = a | (b << 1);
        if (isDiscrete) {
          setDiscreteCell(i, s);
        } else if (s > 0) {
          state[i] = 1;
          colors[i * 4] = activeCol[0];
          colors[i * 4 + 1] = activeCol[1];
          colors[i * 4 + 2] = activeCol[2];
        }
      }
      break;
    }
    case "gaussian-blobs":
    case "asym-blobs": {
      const asym = preset.initMode === "asym-blobs";
      const areaScale = Math.max(0.5, (width * height) / (96 * 96));
      const nBlobs = Math.max(8, Math.round((asym ? 18 : 30) * areaScale));
      const baseRad = asym ? 4.8 : 4.2;
      const field = new Float32Array(n);
      for (let b = 0; b < nBlobs; b++) {
        const bx = Math.floor(rng() * width);
        const by = Math.floor(rng() * height);
        const amp = 0.78 + rng() * 0.22;
        const rad = baseRad * (0.82 + rng() * 0.34);
        const inv2r2 = 0.5 / (rad * rad);
        const ang = rng() * Math.PI * 2;
        const ox = Math.cos(ang) * 2.2;
        const oy = Math.sin(ang) * 2.2;
        const inv2r2Sub = 0.5 / ((rad * 0.75) * (rad * 0.75));
        const span = Math.ceil(rad * 3.2);
        for (let dy = -span; dy <= span; dy++) {
          const ny = wrap(by + dy, height);
          for (let dx = -span; dx <= span; dx++) {
            const nx = wrap(bx + dx, width);
            const d2 = dx * dx + dy * dy;
            let val = Math.exp(-d2 * inv2r2);
            if (asym) {
              const d2s = (dx - ox) * (dx - ox) + (dy - oy) * (dy - oy);
              val = Math.max(0, val - 0.35 * Math.exp(-d2s * inv2r2Sub));
            }
            const v = amp * val;
            const idx = ny * width + nx;
            if (v > field[idx]) field[idx] = v;
          }
        }
      }
      const palId = preset.ring?.palette ?? 0;
      for (let i = 0; i < n; i++) {
        const v = Math.min(1, field[i]);
        if (v <= 0.002) continue;
        state[i] = 1;
        if (isDiscrete && palId > 0) {
          const col = leniaPaletteRgb(v, palId);
          colors[i * 4] = col[0];
          colors[i * 4 + 1] = col[1];
          colors[i * 4 + 2] = col[2];
          colors[i * 4 + 3] = v;
        } else {
          colors[i * 4] = v;
          colors[i * 4 + 1] = v;
          colors[i * 4 + 2] = v;
          colors[i * 4 + 3] = isDiscrete ? v : 1.0;
        }
      }
      break;
    }
    case "rgb-blobs": {
      const areaScale = Math.max(0.5, (width * height) / (96 * 96));
      const nBlobs = Math.max(8, Math.round(16 * areaScale));
      const baseRad = 4.0;
      for (let ch = 0; ch < 3; ch++) {
        const field = new Float32Array(n);
        for (let b = 0; b < nBlobs; b++) {
          const bx = Math.floor(rng() * width);
          const by = Math.floor(rng() * height);
          const amp = 0.78 + rng() * 0.22;
          const rad = baseRad * (0.82 + rng() * 0.34);
          const inv2r2 = 0.5 / (rad * rad);
          const ang = rng() * Math.PI * 2;
          const ox = Math.cos(ang) * 2.0;
          const oy = Math.sin(ang) * 2.0;
          const inv2r2Sub = 0.5 / ((rad * 0.75) * (rad * 0.75));
          const span = Math.ceil(rad * 3.0);
          for (let dy = -span; dy <= span; dy++) {
            const ny = wrap(by + dy, height);
            for (let dx = -span; dx <= span; dx++) {
              const nx = wrap(bx + dx, width);
              const d2 = dx * dx + dy * dy;
              const d2s = (dx - ox) * (dx - ox) + (dy - oy) * (dy - oy);
              const v = amp * Math.max(0, Math.exp(-d2 * inv2r2) - 0.35 * Math.exp(-d2s * inv2r2Sub));
              const idx = ny * width + nx;
              if (v > field[idx]) field[idx] = v;
            }
          }
        }
        for (let i = 0; i < n; i++) {
          colors[i * 4 + ch] = Math.min(1, field[i]);
          if (field[i] > 0.05) state[i] = 1;
        }
      }
      break;
    }
    case "center-patch": {
      const density = preset.initDensity ?? 0.45;
      const half = Math.max(4, Math.min(10, Math.floor(Math.min(width, height) * 0.08)));
      for (let dy = -half; dy < half; dy++) {
        for (let dx = -half; dx < half; dx++) {
          if (rng() < density) {
            const idx = wrap(cy + dy, height) * width + wrap(cx + dx, width);
            if (isDiscrete) {
              setDiscreteCell(idx, 1);
            } else {
              state[idx] = 1;
              colors[idx * 4] = activeCol[0];
              colors[idx * 4 + 1] = activeCol[1];
              colors[idx * 4 + 2] = activeCol[2];
            }
          }
        }
      }
      break;
    }
    case "spiral-tips": {
      const tips: [number, number][] = [
        [Math.floor(height * 0.3), Math.floor(width * 0.32)],
        [Math.floor(height * 0.65), Math.floor(width * 0.67)],
        [Math.floor(height * 0.33), Math.floor(width * 0.71)],
        [Math.floor(height * 0.71), Math.floor(width * 0.3)],
        [cy, cx],
      ];
      const maxState = Math.max((preset.discrete?.states ?? 6) - 1, 2);
      const setTip = (y: number, x: number, s: number) => {
        const idx = wrap(y, height) * width + wrap(x, width);
        const clamped = Math.min(s, maxState);
        if (isDiscrete) {
          setDiscreteCell(idx, clamped);
        } else {
          state[idx] = clamped > 0 ? 1 : 0;
          colors[idx * 4] = activeCol[0];
          colors[idx * 4 + 1] = activeCol[1];
          colors[idx * 4 + 2] = activeCol[2];
        }
      };
      for (const [ty, tx] of tips) {
        setTip(ty, tx, 1);
        setTip(ty, tx + 1, 1);
        setTip(ty + 1, tx, 2);
        setTip(ty + 1, tx + 1, 3);
        setTip(ty + 2, tx, 4);
      }
      break;
    }
    case "uniform-cyclic": {
      const kStates = Math.max(preset.discrete?.states ?? 8, 2);
      for (let i = 0; i < n; i++) {
        const s = Math.floor(rng() * kStates);
        if (isDiscrete) {
          setDiscreteCell(i, s);
        } else {
          const col = cyclicColorRgb(s, kStates);
          state[i] = s > 0 ? 1 : 0;
          colors[i * 4] = col[0];
          colors[i * 4 + 1] = col[1];
          colors[i * 4 + 2] = col[2];
        }
      }
      break;
    }
    case "sparse-binary": {
      const density = preset.initDensity ?? 0.05;
      for (let i = 0; i < n; i++) {
        if (rng() < density) {
          if (isDiscrete) {
            setDiscreteCell(i, 1);
          } else {
            state[i] = 1;
            colors[i * 4] = activeCol[0];
            colors[i * 4 + 1] = activeCol[1];
            colors[i * 4 + 2] = activeCol[2];
          }
        }
      }
      break;
    }
    case "density-50": {
      for (let i = 0; i < n; i++) {
        if (rng() < 0.5) {
          if (isDiscrete) {
            setDiscreteCell(i, 1);
          } else {
            state[i] = 1;
            colors[i * 4] = activeCol[0];
            colors[i * 4 + 1] = activeCol[1];
            colors[i * 4 + 2] = activeCol[2];
          }
        }
      }
      break;
    }
    case "sparse-rgb": {
      const density = preset.initDensity ?? 0.02;
      for (let i = 0; i < n; i++) {
        if (rng() < density) {
          if (isDiscrete) {
            const s = preset.family === "hex-rgb-mandala" ? 1 + Math.floor(rng() * 3) : 1;
            setDiscreteCell(i, s);
          } else {
            state[i] = 1;
            colors[i * 4] = rng() * 0.5 + 0.15;
            colors[i * 4 + 1] = rng() * 0.5 + 0.15;
            colors[i * 4 + 2] = rng() * 0.5 + 0.15;
          }
        }
      }
      break;
    }
  }

  return { colors, state, tokens };
}

export class CpuHexEngine {
  readonly width: number;
  readonly height: number;
  preset: ExperimentPreset;

  private colorsA: Float32Array;
  private colorsB: Float32Array;
  private stateA: Uint32Array;
  private stateB: Uint32Array;
  private binA: Float32Array;
  private binB: Float32Array;
  private lowerAcc: Float32Array;
  private totalAcc: Float32Array;

  private innerTables: [Int32Array, Int32Array] | null = null;
  private outerTables: [Int32Array, Int32Array] | null = null;
  private cachedRingKey = "";

  private neighborTable: Uint32Array;
  private paintRng = createRng(2026);

  stepCount = 0;
  private lastChangedCells = 0;

  constructor(preset: ExperimentPreset, width?: number, height?: number, seed?: number) {
    this.preset = structuredClone(preset);
    this.width = width ?? preset.defaultGrid[0];
    this.height = height ?? preset.defaultGrid[1];
    const n = this.width * this.height;

    this.colorsA = new Float32Array(n * 4);
    this.colorsB = new Float32Array(n * 4);
    this.stateA = new Uint32Array(n);
    this.stateB = new Uint32Array(n);
    this.binA = new Float32Array(n);
    this.binB = new Float32Array(n);
    this.lowerAcc = new Float32Array(n);
    this.totalAcc = new Float32Array(n);
    this.neighborTable = this.buildNeighborTable();

    this.reset(seed);
  }

  private buildNeighborTable(): Uint32Array {
    const { width, height } = this;
    const table = new Uint32Array(width * height * 6);
    for (let y = 0; y < height; y++) {
      const dirs = EVEN_R_NEIGHBORS[y & 1];
      const rowBase = y * width;
      for (let x = 0; x < width; x++) {
        const base = (rowBase + x) * 6;
        for (let d = 0; d < 6; d++) {
          const nx = wrap(x + dirs[d][0], width);
          const ny = wrap(y + dirs[d][1], height);
          table[base + d] = ny * width + nx;
        }
      }
    }
    return table;
  }

  private ensureRingTables(ring: RingRuleParams): void {
    const key = `${ring.innerMin}:${ring.innerMax}:${ring.outerMin}:${ring.outerMax}`;
    if (key === this.cachedRingKey && this.innerTables && this.outerTables) {
      return;
    }
    this.innerTables = buildParityOffsetTable(ring.innerMin, ring.innerMax);
    this.outerTables = buildParityOffsetTable(ring.outerMin, ring.outerMax);
    this.cachedRingKey = key;
  }

  reset(seed?: number): void {
    const init = createInitialGrid(this.preset, this.width, this.height, seed);
    this.colorsA.set(init.colors);
    this.colorsB.fill(0);
    this.stateA.set(init.state);
    this.stateB.fill(0);
    this.binA.set(init.tokens);
    this.binB.fill(0);
    this.lowerAcc.fill(0);
    this.totalAcc.fill(0);
    this.stepCount = 0;
    this.lastChangedCells = 0;
  }

  clear(): void {
    const n = this.width * this.height;
    const defaultAlpha = isAlphaPackedPreset(this.preset) ? 0.0 : 1.0;
    this.colorsA.fill(0);
    this.colorsB.fill(0);
    for (let i = 0; i < n; i++) {
      this.colorsA[i * 4 + 3] = defaultAlpha;
      this.colorsB[i * 4 + 3] = defaultAlpha;
    }
    this.stateA.fill(0);
    this.stateB.fill(0);
    this.binA.fill(0);
    this.binB.fill(0);
    this.lowerAcc.fill(0);
    this.totalAcc.fill(0);
    this.stepCount = 0;
    this.lastChangedCells = 0;
  }

  /** Paint or erase a hexagonal disk of radius `radius` centered at `(cx, cy)`. */
  paintHex(cx: number, cy: number, radius: number, erase: boolean): void {
    const offsets = buildSpiralOffsets(0, Math.max(0, Math.min(radius, 8)));
    const par = (cy & 1) as 0 | 1;
    const initTok = this.preset.ishida?.initTokens ?? 10000;
    const isDiscrete = isAlphaPackedPreset(this.preset);
    const activeCol = isDiscrete
      ? discreteActiveColor(this.preset, 1)
      : (this.preset.ring?.activeColor ?? [0.95, 0.97, 1.0]);
    const isRgbContinuous =
      this.preset.family === "ring-lenia" ||
      this.preset.family === "gaussian-lenia" ||
      this.preset.family === "cyclic-lenia" ||
      this.preset.family === "continuous-ca";

    for (const { dq, dr } of offsets) {
      const [dx, dy] = axialDeltaToOffsetDelta(dq, dr, par);
      const nx = wrap(cx + dx, this.width);
      const ny = wrap(cy + dy, this.height);
      const idx = ny * this.width + nx;
      const i4 = idx * 4;

      if (erase) {
        this.stateA[idx] = 0;
        this.binA[idx] = 0;
        this.colorsA[i4] = 0;
        this.colorsA[i4 + 1] = 0;
        this.colorsA[i4 + 2] = 0;
        this.colorsA[i4 + 3] = isDiscrete ? 0 : 1;
      } else if (isDiscrete) {
        const s =
          this.preset.family === "hex-cyclic"
            ? Math.floor(this.paintRng() * Math.max(this.preset.discrete?.states ?? 8, 2))
            : 1;
        const col = discreteActiveColor(this.preset, s);
        this.stateA[idx] = s;
        this.binA[idx] = initTok;
        this.colorsA[i4] = col[0];
        this.colorsA[i4 + 1] = col[1];
        this.colorsA[i4 + 2] = col[2];
        this.colorsA[i4 + 3] = s;
      } else {
        this.stateA[idx] = 1;
        this.binA[idx] = initTok;
        if (this.preset.family === "first-ca" || this.preset.family === "rgb-ca") {
          this.colorsA[i4] = 1.0;
          this.colorsA[i4 + 1] = 0.0;
          this.colorsA[i4 + 2] = 0.0;
        } else if (isRgbContinuous) {
          this.colorsA[i4] = 0.25 + this.paintRng() * 0.55;
          this.colorsA[i4 + 1] = 0.25 + this.paintRng() * 0.55;
          this.colorsA[i4 + 2] = 0.25 + this.paintRng() * 0.55;
        } else {
          this.colorsA[i4] = activeCol[0];
          this.colorsA[i4 + 1] = activeCol[1];
          this.colorsA[i4 + 2] = activeCol[2];
        }
        this.colorsA[i4 + 3] = 1;
      }
    }
  }

  getColors(): Float32Array {
    return this.colorsA;
  }

  getState(): Uint32Array {
    return this.stateA;
  }

  getTokens(): Float32Array {
    return this.binA;
  }

  step(): void {
    switch (this.preset.family) {
      case "first-ca":
      case "rgb-ca":
      case "continuous-ca":
        this.stepOneRingCA();
        break;
      case "hex-life-ca":
      case "hex-generations":
      case "hex-cyclic":
      case "hex-rgb-mandala":
        this.stepDiscreteHexCA();
        break;
      case "young-1984":
      case "young-aniso":
      case "young-gradient":
      case "young-rosettes":
      case "young-coupled":
      case "ring-lenia":
      case "gaussian-lenia":
      case "bell-lenia":
      case "cyclic-lenia":
        this.stepRingRule();
        break;
      case "atomic-diffusion":
        this.stepPureDiffusion();
        break;
      case "ishida-2020":
        if (this.preset.ishida?.stochasticWalk) {
          this.stepIshidaStochastic();
        } else {
          this.stepIshidaGather();
        }
        break;
    }
    this.stepCount++;
  }

  private stepOneRingCA(): void {
    const { width, height, neighborTable } = this;
    const src = this.colorsA;
    const dst = this.colorsB;
    const n = width * height;
    const family = this.preset.family;
    const cParams = this.preset.continuous ?? { bandMin: 2.0, bandMax: 3.8, divisor: 1.85 };
    const invDiv = 1 / Math.max(cParams.divisor, 0.05);
    let changed = 0;

    for (let i = 0; i < n; i++) {
      const nb = i * 6;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let d = 0; d < 6; d++) {
        const j4 = neighborTable[nb + d] * 4;
        sr += src[j4];
        sg += src[j4 + 1];
        sb += src[j4 + 2];
      }

      let r = 0;
      let g = 0;
      let b = 0;

      if (family === "first-ca") {
        const total = sr + sg + sb;
        if (Math.abs(total - 1.0) < 1e-3) {
          r = 1;
        } else if (Math.abs(total - 2.0) < 1e-3) {
          g = 1;
        } else if (Math.abs(total - 3.0) < 1e-3) {
          b = 1;
        }
      } else if (family === "rgb-ca") {
        if (Math.abs(sr - 1.0) < 1e-3) {
          g = 1;
        } else if (Math.abs(sg - 2.0) < 1e-3) {
          b = 1;
        } else if (Math.abs(sb - 3.0) < 1e-3) {
          r = 1;
        } else if (Math.abs(sr - 4.0) < 1e-3) {
          g = 1;
          b = 1;
        } else if (Math.abs(sg - 5.0) < 1e-3) {
          r = 1;
          b = 1;
        } else if (Math.abs(sb - 6.0) < 1e-3) {
          r = 1;
          g = 1;
        }
      } else {
        const total = sr + sg + sb;
        if (total > cParams.bandMin && total < cParams.bandMax) {
          r = Math.min(sr * invDiv, 1.0);
          g = Math.min(sg * invDiv, 1.0);
          b = Math.min(sb * invDiv, 1.0);
        }
      }

      const i4 = i * 4;
      if (
        Math.abs(src[i4] - r) > 1e-5 ||
        Math.abs(src[i4 + 1] - g) > 1e-5 ||
        Math.abs(src[i4 + 2] - b) > 1e-5
      ) {
        changed++;
      }
      dst[i4] = r;
      dst[i4 + 1] = g;
      dst[i4 + 2] = b;
      dst[i4 + 3] = 1.0;
    }

    this.colorsA = dst;
    this.colorsB = src;
    this.lastChangedCells = changed;
  }

  private stepDiscreteHexCA(): void {
    const { width, height, neighborTable } = this;
    const src = this.colorsA;
    const dst = this.colorsB;
    const n = width * height;
    const family = this.preset.family;
    const dp = this.preset.discrete ?? {};
    let changed = 0;

    if (family === "hex-life-ca") {
      const bMask = dp.birthMask ?? 2;
      const sMask = dp.surviveMask ?? 127;
      const cMode = dp.colorMode ?? 0;
      const thresh = cMode === 3 ? 0.995 : 0.5;

      for (let i = 0; i < n; i++) {
        const i4 = i * 4;
        const selfA = src[i4 + 3];
        const aliveSelf = selfA >= thresh;
        const nb = i * 6;
        let cnt = 0;
        for (let d = 0; d < 6; d++) {
          if (src[neighborTable[nb + d] * 4 + 3] >= thresh) cnt++;
        }
        const bit = 1 << cnt;
        const nextAlive = aliveSelf ? (sMask & bit) !== 0 : (bMask & bit) !== 0;

        let r = 0, g = 0, b = 0, a = 0;
        if (cMode === 0) {
          if (nextAlive) {
            a = Math.min(selfA + 1, 50);
            const t = Math.min(a / 42, 1);
            r = (35 + 210 * Math.pow(t, 1.6)) / 255;
            g = (175 + 75 * Math.sin(t * Math.PI)) / 255;
            b = (255 - 15 * t) / 255;
          }
        } else if (cMode === 1) {
          if (nextAlive) {
            a = Math.min(selfA + 1, 12);
            const t = Math.min(a / 4, 1);
            r = (248 - 18 * t) / 255;
            g = (128 + 94 * t) / 255;
            b = (76 + 132 * t) / 255;
          }
        } else if (cMode === 2) {
          if (nextAlive) {
            a = Math.min(selfA + 1, 20);
            if (a <= 2.5) { r = 235 / 255; g = 170 / 255; b = 178 / 255; }
            else { r = 106 / 255; g = 206 / 255; b = 152 / 255; }
          }
        } else if (cMode === 3) {
          if (nextAlive) {
            a = 1.0;
            r = 235 / 255; g = 240 / 255; b = 1.0;
          } else {
            const w = Math.min(selfA * 0.8, 0.95);
            if (w > 0.01) {
              a = w;
              r = (75 * Math.pow(w, 1.4)) / 255;
              g = (88 * Math.pow(w, 1.4)) / 255;
              b = (180 * Math.pow(w, 1.1)) / 255;
            }
          }
        } else {
          if (nextAlive) {
            a = 1.0;
            r = 244 / 255; g = 180 / 255; b = 42 / 255;
          }
        }

        if (Math.abs(src[i4 + 3] - a) > 1e-5) changed++;
        dst[i4] = r; dst[i4 + 1] = g; dst[i4 + 2] = b; dst[i4 + 3] = a;
      }
    } else if (family === "hex-generations") {
      const bMask = dp.birthMask ?? 4;
      const sMask = dp.surviveMask ?? 2;
      const states = Math.max(dp.states ?? 3, 3);

      for (let i = 0; i < n; i++) {
        const i4 = i * 4;
        const s = Math.round(Math.max(src[i4 + 3], 0));
        const nb = i * 6;
        let cnt = 0;
        for (let d = 0; d < 6; d++) {
          if (Math.round(Math.max(src[neighborTable[nb + d] * 4 + 3], 0)) === 1) cnt++;
        }
        const bit = 1 << cnt;
        let nextS = 0;
        if (s === 0) nextS = (bMask & bit) !== 0 ? 1 : 0;
        else if (s === 1) nextS = (sMask & bit) !== 0 ? 1 : 2;
        else if (s + 1 < states) nextS = s + 1;
        else nextS = 0;

        if (nextS !== s) changed++;
        const col = discreteActiveColor(this.preset, nextS);
        dst[i4] = col[0]; dst[i4 + 1] = col[1]; dst[i4 + 2] = col[2]; dst[i4 + 3] = nextS;
      }
    } else if (family === "hex-cyclic") {
      const kStates = Math.max(dp.states ?? 8, 2);
      const threshold = Math.max(dp.threshold ?? 1, 1);

      for (let i = 0; i < n; i++) {
        const i4 = i * 4;
        const s = Math.round(Math.max(src[i4 + 3], 0)) % kStates;
        const nxt = (s + 1) % kStates;
        const nb = i * 6;
        let cnt = 0;
        for (let d = 0; d < 6; d++) {
          if ((Math.round(Math.max(src[neighborTable[nb + d] * 4 + 3], 0)) % kStates) === nxt) cnt++;
        }
        const nextS = cnt >= threshold ? nxt : s;
        if (nextS !== s) changed++;
        const col = cyclicColorRgb(nextS, kStates);
        dst[i4] = col[0]; dst[i4 + 1] = col[1]; dst[i4 + 2] = col[2]; dst[i4 + 3] = nextS;
      }
    } else {
      // hex-rgb-mandala
      for (let i = 0; i < n; i++) {
        const i4 = i * 4;
        const s = Math.round(Math.max(src[i4 + 3], 0));
        const nb = i * 6;
        let c1 = 0, c2 = 0, c3 = 0;
        for (let d = 0; d < 6; d++) {
          const v = Math.round(Math.max(src[neighborTable[nb + d] * 4 + 3], 0));
          if (v === 1) c1++;
          else if (v === 2) c2++;
          else if (v === 3) c3++;
        }
        const tot = c1 + c2 + c3;
        let nextS = s;
        if (s === 0) {
          if (tot === 1) nextS = c1 ? 1 : c2 ? 2 : 3;
          else if (tot === 2) nextS = ((c1 + c2 * 2 + c3 * 3) % 3) + 1;
          else nextS = 0;
        } else {
          if (tot >= 5) nextS = 0;
          else if (tot >= 2) nextS = s === 1 ? 2 : s === 2 ? 3 : 1;
        }
        if (nextS !== s) changed++;
        const col = discreteActiveColor(this.preset, nextS);
        dst[i4] = col[0]; dst[i4 + 1] = col[1]; dst[i4 + 2] = col[2]; dst[i4 + 3] = nextS;
      }
    }

    this.colorsA = dst;
    this.colorsB = src;
    this.lastChangedCells = changed;
  }

  private stepRingRule(): void {
    const family = this.preset.family;
    if (family === "young-aniso") {
      this.stepYoungAniso();
      return;
    }
    if (family === "young-rosettes") {
      this.stepYoungRosettes();
      return;
    }
    if (family === "young-coupled") {
      this.stepYoungCoupled();
      return;
    }
    if (family === "bell-lenia") {
      this.stepBellLenia();
      return;
    }
    if (family === "cyclic-lenia") {
      this.stepCyclicLenia();
      return;
    }

    const ring = this.preset.ring!;
    this.ensureRingTables(ring);
    const innerTables = this.innerTables!;
    const outerTables = this.outerTables!;
    const { width, height } = this;
    const src = this.colorsA;
    const dst = this.colorsB;
    const w2 = ring.outerWeight;
    const [ar, ag, ab] = ring.activeColor ?? [1, 1, 1];
    const bandMin = ring.bandMin ?? (family === "gaussian-lenia" ? 0.18 : 0.0);
    const bandMax = ring.bandMax ?? (family === "gaussian-lenia" ? 0.06 : 1.0);
    const outScale = ring.outputScale ?? (family === "gaussian-lenia" ? 0.15 : 0.5);
    let changed = 0;

    for (let y = 0; y < height; y++) {
      const par = y & 1;
      const inTab = innerTables[par];
      const outTab = outerTables[par];
      const inLen = inTab.length;
      const outLen = outTab.length;
      const invInCount = 1 / Math.max(inLen / 2, 1);
      const invOutCount = 1 / Math.max(outLen / 2, 1);

      for (let x = 0; x < width; x++) {
        let ir = 0, ig = 0, ib = 0, ia = 0;
        for (let k = 0; k < inLen; k += 2) {
          const nx = wrap(x + inTab[k], width);
          const ny = wrap(y + inTab[k + 1], height);
          const j4 = (ny * width + nx) * 4;
          ir += src[j4];
          ig += src[j4 + 1];
          ib += src[j4 + 2];
          ia += src[j4 + 3];
        }

        let or = 0, og = 0, ob = 0, oa = 0;
        for (let k = 0; k < outLen; k += 2) {
          const nx = wrap(x + outTab[k], width);
          const ny = wrap(y + outTab[k + 1], height);
          const j4 = (ny * width + nx) * 4;
          or += src[j4];
          og += src[j4 + 1];
          ob += src[j4 + 2];
          oa += src[j4 + 3];
        }

        const i = y * width + x;
        const i4 = i * 4;
        let nr = 0, ng = 0, nb = 0, na = 1.0;

        if (family === "young-1984") {
          const s = ir + or * w2 + bandMin * Math.max(ar, 0.1);
          if (s > 0) {
            nr = ar;
            ng = ag;
            nb = ab;
          } else if (s < 0) {
            nr = 0;
            ng = 0;
            nb = 0;
          } else {
            nr = src[i4];
            ng = src[i4 + 1];
            nb = src[i4 + 2];
          }
        } else if (family === "young-gradient") {
          const xNorm = width > 1 ? x / (width - 1) : 0;
          const w2Local = bandMin + (bandMax - bandMin) * xNorm;
          const s = ia + oa * w2Local;
          const curA = src[i4 + 3];
          na = s > 0 ? 1.0 : s < 0 ? 0.0 : curA;
          if (na > 0.5) {
            nr = (248 + (86 - 248) * xNorm) / 255;
            ng = (188 + (216 - 188) * xNorm) / 255;
            nb = (74 + (196 - 74) * xNorm) / 255;
          }
        } else if (family === "gaussian-lenia") {
          const sigma = Math.max(bandMax, 0.005);
          const palId = ring.palette ?? 0;
          if (palId > 0) {
            const ua = ia * invInCount + oa * invOutCount * w2;
            const da = (ua - bandMin) / sigma;
            const ga = 2 * Math.exp(-0.5 * da * da) - 1;
            na = Math.max(0, Math.min(1, src[i4 + 3] + outScale * ga));
            const col = leniaPaletteRgb(na, palId);
            nr = col[0]; ng = col[1]; nb = col[2];
          } else {
            const ur = ir * invInCount + or * invOutCount * w2;
            const ug = ig * invInCount + og * invOutCount * w2;
            const ub = ib * invInCount + ob * invOutCount * w2;
            const dr = (ur - bandMin) / sigma;
            const dg = (ug - bandMin) / sigma;
            const db = (ub - bandMin) / sigma;
            const gr = 2 * Math.exp(-0.5 * dr * dr) - 1;
            const gg = 2 * Math.exp(-0.5 * dg * dg) - 1;
            const gb = 2 * Math.exp(-0.5 * db * db) - 1;
            nr = Math.max(0, Math.min(1, src[i4] + outScale * gr));
            ng = Math.max(0, Math.min(1, src[i4 + 1] + outScale * gg));
            nb = Math.max(0, Math.min(1, src[i4 + 2] + outScale * gb));
          }
        } else {
          const cr = ir + or * w2;
          const cg = ig + og * w2;
          const cb = ib + ob * w2;
          if (
            cr > bandMin && cr < bandMax &&
            cg > bandMin && cg < bandMax &&
            cb > bandMin && cb < bandMax
          ) {
            nr = Math.max(0, Math.min(1, cr * outScale));
            ng = Math.max(0, Math.min(1, cg * outScale));
            nb = Math.max(0, Math.min(1, cb * outScale));
          }
        }

        if (
          Math.abs(src[i4] - nr) > 1e-5 ||
          Math.abs(src[i4 + 1] - ng) > 1e-5 ||
          Math.abs(src[i4 + 2] - nb) > 1e-5
        ) {
          changed++;
        }
        dst[i4] = nr;
        dst[i4 + 1] = ng;
        dst[i4 + 2] = nb;
        dst[i4 + 3] = na;
      }
    }

    this.colorsA = dst;
    this.colorsB = src;
    this.lastChangedCells = changed;
  }

  private stepYoungAniso(): void {
    const ring = this.preset.ring!;
    const { width, height } = this;
    const src = this.colorsA;
    const dst = this.colorsB;
    const w2 = ring.outerWeight;
    const [ar, ag, ab] = ring.activeColor ?? [238 / 255, 242 / 255, 248 / 255];
    const aspect = Math.max(ring.bandMin ?? 2.1, 1.0);
    const angle = ring.bandMax ?? 0.0;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const ryIn = Math.min(ring.innerMax * 0.86, 4.6);
    const rxIn = Math.max(ryIn / aspect, 0.75);
    const ryOut = Math.min(ring.outerMax * 0.86, 8.6);
    const rxOut = Math.max(ryOut / aspect, 1.5);
    const invRxIn2 = 1 / (rxIn * rxIn);
    const invRyIn2 = 1 / (ryIn * ryIn);
    const invRxOut2 = 1 / (rxOut * rxOut);
    const invRyOut2 = 1 / (ryOut * ryOut);

    // Precompute weighted offset list per row parity
    const tables: { dx: number; dy: number; w: number }[][] = [[], []];
    for (const par of [0, 1]) {
      const baseShift = (par + (par & 1)) >> 1;
      for (let dr = -10; dr <= 10; dr++) {
        const nr = par + dr;
        const shiftDiff = ((nr + (nr & 1)) >> 1) - baseShift;
        const ey = dr * 0.8660254;
        for (let dx = -10; dx <= 10; dx++) {
          if (dx === 0 && dr === 0) continue;
          const dq = dx - shiftDiff;
          const ex = dq + 0.5 * dr;
          const ux = ex * cosA + ey * sinA;
          const uy = -ex * sinA + ey * cosA;
          if (ux * ux * invRxIn2 + uy * uy * invRyIn2 <= 1.0) {
            tables[par].push({ dx, dy: dr, w: 1.0 });
          } else if (ux * ux * invRxOut2 + uy * uy * invRyOut2 <= 1.0) {
            tables[par].push({ dx, dy: dr, w: w2 });
          }
        }
      }
    }

    let changed = 0;
    for (let y = 0; y < height; y++) {
      const tab = tables[y & 1];
      for (let x = 0; x < width; x++) {
        let s = 0;
        for (let k = 0; k < tab.length; k++) {
          const t = tab[k];
          const nx = wrap(x + t.dx, width);
          const ny = wrap(y + t.dy, height);
          s += t.w * src[(ny * width + nx) * 4];
        }
        const i4 = (y * width + x) * 4;
        let nr = src[i4], ng = src[i4 + 1], nb = src[i4 + 2];
        if (s > 0) { nr = ar; ng = ag; nb = ab; }
        else if (s < 0) { nr = 0; ng = 0; nb = 0; }
        if (Math.abs(src[i4] - nr) > 1e-5) changed++;
        dst[i4] = nr; dst[i4 + 1] = ng; dst[i4 + 2] = nb; dst[i4 + 3] = 1.0;
      }
    }
    this.colorsA = dst;
    this.colorsB = src;
    this.lastChangedCells = changed;
  }

  private stepYoungRosettes(): void {
    const ring = this.preset.ring!;
    const { width, height } = this;
    const src = this.colorsA;
    const dst = this.colorsB;
    const w2 = ring.outerWeight;
    const rimStrength = Math.max(ring.bandMin ?? 0.65, 0.2);
    const maxR = Math.min(Math.max(ring.innerMax, ring.outerMax, 6), 10);

    // Build offset list with distance per parity
    const offs: { dx: number; dy: number; dist: number }[][] = [[], []];
    for (const par of [0, 1]) {
      const baseShift = (par + (par & 1)) >> 1;
      for (let dq = -maxR; dq <= maxR; dq++) {
        const drMin = Math.max(-maxR, -dq - maxR);
        const drMax = Math.min(maxR, -dq + maxR);
        for (let dr = drMin; dr <= drMax; dr++) {
          const dist = Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
          if (dist === 0) continue;
          const nr = par + dr;
          const dx = dq + ((nr + (nr & 1)) >> 1) - baseShift;
          offs[par].push({ dx, dy: dr, dist });
        }
      }
    }

    let changed = 0;
    for (let y = 0; y < height; y++) {
      const tab = offs[y & 1];
      for (let x = 0; x < width; x++) {
        const i4 = (y * width + x) * 4;
        const selfS = Math.round(Math.max(src[i4 + 3], 0));
        const selfA = selfS & 1;
        const selfB = (selfS >> 1) & 1;
        let aIn = 0, aOut = 0, aRimIn = 0, aRimOut = 0, bIn = 0, bOut = 0;

        for (let k = 0; k < tab.length; k++) {
          const o = tab[k];
          const nx = wrap(x + o.dx, width);
          const ny = wrap(y + o.dy, height);
          const st = Math.round(Math.max(src[(ny * width + nx) * 4 + 3], 0));
          const na = st & 1;
          const nb = (st >> 1) & 1;
          const d = o.dist;
          if (d >= ring.innerMin && d <= ring.innerMax) aIn += na;
          if (d >= ring.outerMin && d <= ring.outerMax) aOut += na;
          if (d <= 2) { aRimIn += na; bIn += nb; }
          if (d >= 3 && d <= 6) aRimOut += na;
          if (d >= 3 && d <= 5) bOut += nb;
        }

        const sa = aIn + aOut * w2;
        const nextA = sa > 0 ? 1 : sa < 0 ? 0 : selfA;
        const rimDrive = aRimIn - 2.2 * selfA - 0.22 * aRimOut;
        const sb = bIn - 0.34 * bOut + rimStrength * rimDrive;
        const nextB = sb > 0.4 ? 1 : sb < -0.4 ? 0 : selfB;
        const nextS = nextA | (nextB << 1);
        if (nextS !== selfS) changed++;
        const col = discreteActiveColor(this.preset, nextS);
        dst[i4] = col[0]; dst[i4 + 1] = col[1]; dst[i4 + 2] = col[2]; dst[i4 + 3] = nextS;
      }
    }
    this.colorsA = dst;
    this.colorsB = src;
    this.lastChangedCells = changed;
  }

  private stepYoungCoupled(): void {
    const ring = this.preset.ring!;
    this.ensureRingTables(ring);
    const innerTables = this.innerTables!;
    const outerTables = this.outerTables!;
    const { width, height } = this;
    const src = this.colorsA;
    const dst = this.colorsB;
    const w2 = ring.outerWeight;
    const inhibitBA = ring.bandMin ?? 0.52;
    const activateAB = ring.bandMax ?? 0.42;
    let changed = 0;

    for (let y = 0; y < height; y++) {
      const par = y & 1;
      const inTab = innerTables[par];
      const outTab = outerTables[par];
      for (let x = 0; x < width; x++) {
        let aIn = 0, bIn = 0, aOut = 0, bOut = 0;
        for (let k = 0; k < inTab.length; k += 2) {
          const st = Math.round(Math.max(src[(wrap(y + inTab[k + 1], height) * width + wrap(x + inTab[k], width)) * 4 + 3], 0));
          aIn += st & 1;
          bIn += (st >> 1) & 1;
        }
        for (let k = 0; k < outTab.length; k += 2) {
          const st = Math.round(Math.max(src[(wrap(y + outTab[k + 1], height) * width + wrap(x + outTab[k], width)) * 4 + 3], 0));
          aOut += st & 1;
          bOut += (st >> 1) & 1;
        }
        const i4 = (y * width + x) * 4;
        const selfS = Math.round(Math.max(src[i4 + 3], 0));
        const selfA = selfS & 1;
        const selfB = (selfS >> 1) & 1;
        const sa = aIn + w2 * aOut - inhibitBA * bIn;
        const sb = bIn + (w2 - 0.18) * bOut + activateAB * aIn;
        const nextA = sa > 0.5 ? 1 : sa < -0.5 ? 0 : selfA;
        const nextB = sb > 0.5 ? 1 : sb < -0.5 ? 0 : selfB;
        const nextS = nextA | (nextB << 1);
        if (nextS !== selfS) changed++;
        const col = discreteActiveColor(this.preset, nextS);
        dst[i4] = col[0]; dst[i4 + 1] = col[1]; dst[i4 + 2] = col[2]; dst[i4 + 3] = nextS;
      }
    }
    this.colorsA = dst;
    this.colorsB = src;
    this.lastChangedCells = changed;
  }

  private stepBellLenia(): void {
    const ring = this.preset.ring!;
    const { width, height } = this;
    const src = this.colorsA;
    const dst = this.colorsB;
    const R = Math.min(Math.max(ring.innerMax, 3), 10);
    const numShells = Math.max(ring.shells ?? 1, 1);
    const palId = Math.max(ring.palette ?? 1, 1);
    const wShell = Math.max(Math.abs(ring.outerWeight), 0.05);
    const [b0, b1, b2] = ring.activeColor ?? [1, 0, 0];
    const mu = ring.bandMin ?? 0.15;
    const sigma = Math.max(ring.bandMax ?? 0.018, 0.004);
    const dt = ring.outputScale ?? 0.1;

    const tables: { dx: number; dy: number; w: number }[][] = [[], []];
    let sumW = 0;
    for (const par of [0, 1]) {
      const baseShift = (par + (par & 1)) >> 1;
      let total = 0;
      for (let dq = -R; dq <= R; dq++) {
        const drMin = Math.max(-R, -dq - R);
        const drMax = Math.min(R, -dq + R);
        for (let dr = drMin; dr <= drMax; dr++) {
          if (dq === 0 && dr === 0) continue;
          const ex = dq + 0.5 * dr;
          const ey = dr * 0.8660254;
          const rn = Math.hypot(ex, ey) / R;
          if (rn >= 1.0) continue;
          const br = numShells * rn;
          const sIdx = Math.min(Math.floor(br), numShells - 1);
          const frac = br - sIdx;
          const beta = sIdx === 0 ? b0 : sIdx === 1 ? b1 : b2;
          const dSh = (frac - 0.5) / wShell;
          const wt = beta * Math.exp(-0.5 * dSh * dSh);
          if (wt < 1e-4) continue;
          const nr = par + dr;
          const dx = dq + ((nr + (nr & 1)) >> 1) - baseShift;
          tables[par].push({ dx, dy: dr, w: wt });
          total += wt;
        }
      }
      sumW = Math.max(total, 1e-5);
      for (const item of tables[par]) item.w /= sumW;
    }

    let changed = 0;
    for (let y = 0; y < height; y++) {
      const tab = tables[y & 1];
      for (let x = 0; x < width; x++) {
        let u = 0;
        for (let k = 0; k < tab.length; k++) {
          const t = tab[k];
          u += t.w * src[(wrap(y + t.dy, height) * width + wrap(x + t.dx, width)) * 4 + 3];
        }
        const i4 = (y * width + x) * 4;
        const diff = (u - mu) / sigma;
        const growth = 2 * Math.exp(-0.5 * diff * diff) - 1;
        const nextV = Math.max(0, Math.min(1, src[i4 + 3] + dt * growth));
        if (Math.abs(nextV - src[i4 + 3]) > 1e-5) changed++;
        const col = leniaPaletteRgb(nextV, palId);
        dst[i4] = col[0]; dst[i4 + 1] = col[1]; dst[i4 + 2] = col[2]; dst[i4 + 3] = nextV;
      }
    }
    this.colorsA = dst;
    this.colorsB = src;
    this.lastChangedCells = changed;
  }

  private stepCyclicLenia(): void {
    const ring = this.preset.ring!;
    const { width, height } = this;
    const src = this.colorsA;
    const dst = this.colorsB;
    const R = Math.min(Math.max(ring.innerMax, 3), 10);
    const wShell = 0.15;
    const mu = ring.bandMin ?? 0.22;
    const sigma = Math.max(ring.bandMax ?? 0.055, 0.005);
    const dt = ring.outputScale ?? 0.11;
    const chase = Math.max(ring.outerWeight, 0);

    const tables: { dx: number; dy: number; w: number }[][] = [[], []];
    for (const par of [0, 1]) {
      const baseShift = (par + (par & 1)) >> 1;
      let total = 0;
      for (let dq = -R; dq <= R; dq++) {
        const drMin = Math.max(-R, -dq - R);
        const drMax = Math.min(R, -dq + R);
        for (let dr = drMin; dr <= drMax; dr++) {
          if (dq === 0 && dr === 0) continue;
          const ex = dq + 0.5 * dr;
          const ey = dr * 0.8660254;
          const rn = Math.hypot(ex, ey) / R;
          if (rn >= 1.0) continue;
          const dSh = (rn - 0.5) / wShell;
          const wt = Math.exp(-0.5 * dSh * dSh);
          if (wt < 1e-4) continue;
          const nr = par + dr;
          const dx = dq + ((nr + (nr & 1)) >> 1) - baseShift;
          tables[par].push({ dx, dy: dr, w: wt });
          total += wt;
        }
      }
      const norm = Math.max(total, 1e-5);
      for (const item of tables[par]) item.w /= norm;
    }

    let changed = 0;
    for (let y = 0; y < height; y++) {
      const tab = tables[y & 1];
      for (let x = 0; x < width; x++) {
        let ur = 0, ug = 0, ub = 0;
        for (let k = 0; k < tab.length; k++) {
          const t = tab[k];
          const j4 = (wrap(y + t.dy, height) * width + wrap(x + t.dx, width)) * 4;
          ur += t.w * src[j4];
          ug += t.w * src[j4 + 1];
          ub += t.w * src[j4 + 2];
        }
        const i4 = (y * width + x) * 4;
        const dr = (ur - mu) / sigma;
        const dg = (ug - mu) / sigma;
        const db = (ub - mu) / sigma;
        const gsr = 2 * Math.exp(-0.5 * dr * dr) - 1;
        const gsg = 2 * Math.exp(-0.5 * dg * dg) - 1;
        const gsb = 2 * Math.exp(-0.5 * db * db) - 1;
        const nr = Math.max(0, Math.min(1, src[i4] + dt * (0.75 * gsr + chase * (ub - ug))));
        const ng = Math.max(0, Math.min(1, src[i4 + 1] + dt * (0.75 * gsg + chase * (ur - ub))));
        const nb = Math.max(0, Math.min(1, src[i4 + 2] + dt * (0.75 * gsb + chase * (ug - ur))));
        if (Math.abs(nr - src[i4]) > 1e-5 || Math.abs(ng - src[i4 + 1]) > 1e-5) changed++;
        dst[i4] = nr; dst[i4 + 1] = ng; dst[i4 + 2] = nb; dst[i4 + 3] = 1.0;
      }
    }
    this.colorsA = dst;
    this.colorsB = src;
    this.lastChangedCells = changed;
  }

  private stepPureDiffusion(): void {
    const { width, height, neighborTable } = this;
    const n = width * height;
    const src = this.binA;
    const dst = this.binB;
    const colors = this.colorsA;
    const inv7 = 1 / 7;
    const scale = 1 / 800;
    let changed = 0;

    for (let i = 0; i < n; i++) {
      const nb = i * 6;
      const nextVal =
        (src[i] +
          src[neighborTable[nb]] +
          src[neighborTable[nb + 1]] +
          src[neighborTable[nb + 2]] +
          src[neighborTable[nb + 3]] +
          src[neighborTable[nb + 4]] +
          src[neighborTable[nb + 5]]) *
        inv7;
      if (Math.abs(nextVal - src[i]) > 1e-4) changed++;
      dst[i] = nextVal;

      const v = Math.min(nextVal * scale, 1.0);
      const i4 = i * 4;
      colors[i4] = v * 0.4;
      colors[i4 + 1] = v * 0.85;
      colors[i4 + 2] = Math.min(v * 1.2, 1.0);
      colors[i4 + 3] = 1.0;
    }

    this.binA = dst;
    this.binB = src;
    this.lastChangedCells = changed;
  }

  private stepIshidaGather(): void {
    const p: IshidaParams = this.preset.ishida!;
    const { width, height, neighborTable, lowerAcc, totalAcc } = this;
    const n = width * height;
    const halfBins = Math.floor(p.binSize / 2);
    const threshold = p.initTokens * p.removalRate;
    const resRate = p.residualRate;
    const share = (1.0 - resRate) / 7.0;

    let bIn = this.binA;
    let bOut = this.binB;
    const sIn = this.stateA;
    const sOut = this.stateB;

    for (let i = 0; i < n; i++) {
      bIn[i] = sIn[i] > 0 ? p.initTokens : 0;
      lowerAcc[i] = 0;
      totalAcc[i] = 0;
    }

    for (let t = 0; t < p.binSize - 1; t++) {
      const isLower = t < halfBins;
      for (let i = 0; i < n; i++) {
        const selfVal = bIn[i];
        let residual = selfVal * resRate;
        if (residual < threshold) residual = 0;

        totalAcc[i] += residual;
        if (isLower) lowerAcc[i] += residual;

        const nb = i * 6;
        const sum7 =
          selfVal +
          bIn[neighborTable[nb]] +
          bIn[neighborTable[nb + 1]] +
          bIn[neighborTable[nb + 2]] +
          bIn[neighborTable[nb + 3]] +
          bIn[neighborTable[nb + 4]] +
          bIn[neighborTable[nb + 5]];

        let diffused = sum7 * share;
        if (diffused < threshold) diffused = 0;
        bOut[i] = diffused;
      }
      const tmp = bIn;
      bIn = bOut;
      bOut = tmp;
    }

    this.applyIshidaTransition(sIn, sOut, bIn, bOut, p);
  }

  /**
   * Optional stochastic-walk Ishida comparison mode reproducing the random-walk
   * token clumping from commits `ff31916` / `455acd9` without the GC/fill bugs.
   */
  private stepIshidaStochastic(): void {
    const p: IshidaParams = this.preset.ishida!;
    const { width, height, neighborTable, lowerAcc, totalAcc } = this;
    const n = width * height;
    const halfBins = Math.floor(p.binSize / 2);
    const threshold = p.initTokens * p.removalRate;
    const resRate = p.residualRate;
    const shareFrac = (1.0 - resRate) / 7.0;

    let bIn = this.binA;
    let bOut = this.binB;
    const sIn = this.stateA;
    const sOut = this.stateB;

    for (let i = 0; i < n; i++) {
      bIn[i] = sIn[i] > 0 ? p.initTokens : 0;
      lowerAcc[i] = 0;
      totalAcc[i] = 0;
    }

    for (let t = 0; t < p.binSize - 1; t++) {
      const isLower = t < halfBins;
      bOut.fill(0);
      for (let i = 0; i < n; i++) {
        const val = bIn[i];
        if (val <= 0) continue;

        let res = val * resRate;
        if (res < threshold) res = 0;
        totalAcc[i] += res;
        if (isLower) lowerAcc[i] += res;

        const chunk = val * shareFrac;
        bOut[i] += chunk;
        // 6 stochastic neighbor hops (clumps tokens along random walks like ff31916/455acd9)
        let cur = i;
        for (let k = 0; k < 6; k++) {
          const dir = Math.floor(this.paintRng() * 6);
          cur = neighborTable[cur * 6 + dir];
          bOut[cur] += chunk;
        }
      }
      for (let i = 0; i < n; i++) {
        if (bOut[i] < threshold) bOut[i] = 0;
      }
      const tmp = bIn;
      bIn = bOut;
      bOut = tmp;
    }

    this.applyIshidaTransition(sIn, sOut, bIn, bOut, p);
  }

  private applyIshidaTransition(
    sIn: Uint32Array,
    sOut: Uint32Array,
    bIn: Float32Array,
    bOut: Float32Array,
    p: IshidaParams,
  ): void {
    const n = this.width * this.height;
    const colors = this.colorsA;
    const morph = p.morphogenesis;
    const glowNorm = 1 / Math.max(p.initTokens * 0.55, 1.0);
    const fg = p.fgColor ?? [0.95, 0.97, 1.0];
    const glowCol = p.glowColor ?? [0.08, 0.16, 0.24];
    let changed = 0;

    for (let i = 0; i < n; i++) {
      const lower = this.lowerAcc[i];
      const total = this.totalAcc[i] + bIn[i];
      const cutoff = total * morph;

      const prev = sIn[i];
      let next = prev;
      if (lower > cutoff) next = 1;
      else if (lower < cutoff) next = 0;
      if (next !== prev) changed++;
      sOut[i] = next;

      const i4 = i * 4;
      if (next > 0) {
        colors[i4] = fg[0];
        colors[i4 + 1] = fg[1];
        colors[i4 + 2] = fg[2];
      } else {
        const glow = Math.pow(Math.min(total * glowNorm, 1.0), 0.85);
        colors[i4] = glow * glowCol[0];
        colors[i4 + 1] = glow * glowCol[1];
        colors[i4 + 2] = glow * glowCol[2];
      }
      colors[i4 + 3] = 1.0;
    }

    this.stateA = sOut;
    this.stateB = sIn;
    this.binA = bIn;
    this.binB = bOut;
    this.lastChangedCells = changed;
  }

  getMetrics(): GridMetrics {
    const n = this.width * this.height;
    let activeCells = 0;
    let sumLum = 0;
    let totalMass = 0;

    if (this.preset.family === "ishida-2020") {
      for (let i = 0; i < n; i++) {
        if (this.stateA[i] > 0) activeCells++;
        totalMass += this.totalAcc[i];
      }
      sumLum = activeCells;
    } else if (this.preset.family === "atomic-diffusion") {
      for (let i = 0; i < n; i++) {
        const v = this.binA[i];
        totalMass += v;
        if (v > 1.0) activeCells++;
        sumLum += Math.min(v / 800, 1.0);
      }
    } else {
      const c = this.colorsA;
      for (let i = 0; i < n; i++) {
        const lum = (c[i * 4] + c[i * 4 + 1] + c[i * 4 + 2]) / 3;
        sumLum += lum;
        totalMass += lum;
        if (lum > 1e-4) activeCells++;
      }
    }

    return {
      step: this.stepCount,
      activeCells,
      activeRatio: activeCells / n,
      meanLuminance: sumLum / n,
      totalMass,
      changedCells: this.lastChangedCells,
    };
  }
}
