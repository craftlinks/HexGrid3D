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
import type { ExperimentPreset, IshidaParams, RingRuleParams } from "../presets";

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

  for (let i = 0; i < n; i++) {
    colors[i * 4 + 3] = 1.0;
  }

  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);
  const activeCol = preset.ring?.activeColor ?? [1.0, 1.0, 1.0];

  switch (preset.initMode) {
    case "center-1": {
      const idx = cy * width + cx;
      state[idx] = 1;
      colors[idx * 4] = 1.0;
      colors[idx * 4 + 1] = 0.0;
      colors[idx * 4 + 2] = 0.0;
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
        state[idx] = 1;
        colors[idx * 4] = 0.95;
        colors[idx * 4 + 1] = 0.97;
        colors[idx * 4 + 2] = 1.0;
        tokens[idx] = initTok;
      }
      break;
    }
    case "sparse-binary": {
      const density = preset.initDensity ?? 0.05;
      for (let i = 0; i < n; i++) {
        if (rng() < density) {
          state[i] = 1;
          colors[i * 4] = activeCol[0];
          colors[i * 4 + 1] = activeCol[1];
          colors[i * 4 + 2] = activeCol[2];
        }
      }
      break;
    }
    case "density-50": {
      for (let i = 0; i < n; i++) {
        if (rng() < 0.5) {
          state[i] = 1;
          colors[i * 4] = activeCol[0];
          colors[i * 4 + 1] = activeCol[1];
          colors[i * 4 + 2] = activeCol[2];
        }
      }
      break;
    }
    case "sparse-rgb": {
      const density = preset.initDensity ?? 0.02;
      for (let i = 0; i < n; i++) {
        if (rng() < density) {
          state[i] = 1;
          colors[i * 4] = rng() * 0.5 + 0.15;
          colors[i * 4 + 1] = rng() * 0.5 + 0.15;
          colors[i * 4 + 2] = rng() * 0.5 + 0.15;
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
    this.colorsA.fill(0);
    this.colorsB.fill(0);
    for (let i = 0; i < n; i++) {
      this.colorsA[i * 4 + 3] = 1.0;
      this.colorsB[i * 4 + 3] = 1.0;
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
    const activeCol = this.preset.ring?.activeColor ?? [0.95, 0.97, 1.0];
    const isRgbContinuous =
      this.preset.family === "ring-lenia" ||
      this.preset.family === "gaussian-lenia" ||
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
        this.colorsA[i4 + 3] = 1;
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
      case "young-1984":
      case "ring-lenia":
      case "gaussian-lenia":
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

  private stepRingRule(): void {
    const ring = this.preset.ring!;
    this.ensureRingTables(ring);
    const innerTables = this.innerTables!;
    const outerTables = this.outerTables!;
    const { width, height } = this;
    const src = this.colorsA;
    const dst = this.colorsB;
    const w2 = ring.outerWeight;
    const family = this.preset.family;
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
        let ir = 0, ig = 0, ib = 0;
        for (let k = 0; k < inLen; k += 2) {
          const nx = wrap(x + inTab[k], width);
          const ny = wrap(y + inTab[k + 1], height);
          const j4 = (ny * width + nx) * 4;
          ir += src[j4];
          ig += src[j4 + 1];
          ib += src[j4 + 2];
        }

        let or = 0, og = 0, ob = 0;
        for (let k = 0; k < outLen; k += 2) {
          const nx = wrap(x + outTab[k], width);
          const ny = wrap(y + outTab[k + 1], height);
          const j4 = (ny * width + nx) * 4;
          or += src[j4];
          og += src[j4 + 1];
          ob += src[j4 + 2];
        }

        const i = y * width + x;
        const i4 = i * 4;
        let nr = 0, ng = 0, nb = 0;

        if (family === "young-1984") {
          const s = ir + or * w2;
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
        } else if (family === "gaussian-lenia") {
          const sigma = Math.max(bandMax, 0.005);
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
        dst[i4 + 3] = 1.0;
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
    const glowNorm = 1 / Math.max(p.initTokens * 0.6, 1.0);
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
        colors[i4] = 0.95;
        colors[i4 + 1] = 0.97;
        colors[i4 + 2] = 1.0;
      } else {
        const glow = Math.min(total * glowNorm, 1.0) * 0.22;
        colors[i4] = glow * 0.35;
        colors[i4 + 1] = glow * 0.65;
        colors[i4 + 2] = glow;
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
