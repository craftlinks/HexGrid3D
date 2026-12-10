/**
 * Head-to-head CPU benchmarks comparing original HexGrid3D algorithms
 * against the refactored implementations.
 */

import { EVEN_R_NEIGHBORS, wrap } from "../src/hex/coords";
import { getPresetById } from "../src/presets";
import { CpuHexEngine } from "../src/sim/cpuEngine";

/**
 * Faithful reproduction of original `src/simulation/simulation.ts` from commit `ff31916`
 * (with `next_state_buffer.fill(0)` already hoisted outside the cell loop, so we compare
 * fairly against the best working original CPU version, PLUS a separate measurement of
 * the `2d4f5e2` inner-loop `.fill(0)` bug).
 */
function runOriginalIshidaStep(
  current: Int32Array,
  next: Int32Array,
  dims: [number, number],
  includeInnerFillBug: boolean,
): void {
  const binSize = 24;
  const residualRate = 0.05;
  const removalRate = 0.008;
  const initTokenNumber = 10000;
  const morphogenesis = 0.6;
  const [W, H] = dims;

  const directions: [number, number][] = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 0],
    [0, -1],
    [1, -1],
  ];

  const index = (x: number, y: number) => {
    const _x = (x + W) % W;
    const _y = (y + H) % H;
    return _y * (W * (binSize + 1)) + _x * (binSize + 1);
  };

  const getTokens = (x: number, y: number, buf: Int32Array) =>
    buf.subarray(index(x, y) + 1, index(x, y) + binSize + 1);

  const neighbor = (x: number, y: number, dir: [number, number]): [number, number] => {
    const par = y & 1;
    return dir[1] === 0 ? [x + dir[0], y] : [x + dir[0] - par, y + dir[1]];
  };

  if (!includeInnerFillBug) next.fill(0);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (includeInnerFillBug) next.fill(0);
      const st = current[index(x, y)];
      const tok = getTokens(x, y, current);
      if (st > 0) tok[0] = initTokenNumber;
    }
  }

  for (let b = 0; b < binSize - 1; b++) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const cTokens = getTokens(x, y, current);
        if (cTokens[b] === 0) continue;
        let _x = x - (y & 1);
        let _y = y - 1;
        let nc: [number, number] = [_x, _y];
        const avail = cTokens[b];
        const share = Math.round((avail * (1.0 - residualRate)) / 7);
        getTokens(x, y, next)[b + 1] += share;
        cTokens[b] -= share;

        let nTokens = getTokens(nc[0], nc[1], next);
        for (let i = 0; i < 6; i++) {
          if (cTokens[b] <= 0) break;
          cTokens[b] -= share;
          nTokens = getTokens(nc[0], nc[1], next);
          nTokens[b + 1] += share;
          nc = neighbor(nc[0], nc[1], directions[i]);
        }
        cTokens[b] -= avail * residualRate;
        nTokens[b] += avail * residualRate;
        while (cTokens[b] > 0) {
          const rd = Math.floor(Math.random() * 7);
          cTokens[b] -= 1;
          if (rd <= 5) {
            nc = neighbor(x, y, directions[rd]);
            nTokens = getTokens(nc[0], nc[1], next);
            nTokens[b + 1] += 1;
          } else {
            nTokens[b] += 1;
          }
        }
      }
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const nt = getTokens(x, y, next);
        if (nt[b] < initTokenNumber * removalRate) nt[b] = 0;
        if (nt[b + 1] < initTokenNumber * removalRate) nt[b + 1] = 0;
        const ct = getTokens(x, y, current);
        ct[b] = nt[b];
        ct[b + 1] = nt[b + 1];
        nt[b] = 0;
        nt[b + 1] = 0;
      }
    }
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let lower = 0;
      let upper = 0;
      for (let b = 0; b < binSize / 2 - 1; b++) lower += getTokens(x, y, current)[b];
      for (let b = binSize / 2; b < binSize; b++) upper += getTokens(x, y, current)[b];
      upper += lower;
      if (lower > upper * morphogenesis) next[index(x, y)] = 1;
      else if (lower < upper * morphogenesis) next[index(x, y)] = 0;
      else next[index(x, y)] = current[index(x, y)];
    }
  }
}

/** Naive stepping `spiral()` equivalent to original `hexgrid3d_compute.wgsl` (for CPU algorithmic comparison). */
function runOriginalYoungSpiralStep(src: Float32Array, dst: Float32Array, W: number, H: number): void {
  const dirs = EVEN_R_NEIGHBORS;
  const spiralSum = (cx: number, cy: number, rMin: number, rMax: number): number => {
    let sum = 0;
    for (let rad = rMin; rad <= rMax; rad++) {
      let x = cx;
      let y = cy;
      for (let j = 0; j < rad; j++) {
        const par = y & 1;
        x -= par;
        y -= 1;
      }
      for (let k = 0; k < 6; k++) {
        for (let l = 0; l < rad; l++) {
          const wx = wrap(x, W);
          const wy = wrap(y, H);
          sum += src[(wy * W + wx) * 4];
          const d = dirs[wy & 1][k];
          x += d[0];
          y += d[1];
        }
      }
    }
    return sum;
  };

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const s1 = spiralSum(x, y, 5, 10) * -0.21;
      const s2 = spiralSum(x, y, 1, 4);
      const i4 = (y * W + x) * 4;
      const v = s1 + s2 > 0 ? 1 : s1 + s2 < 0 ? 0 : src[i4];
      dst[i4] = v;
      dst[i4 + 1] = v;
      dst[i4 + 2] = v;
      dst[i4 + 3] = 1;
    }
  }
}

function measureMs(fn: () => void, iters: number): number {
  const t0 = performance.now();
  for (let i = 0; i < iters; i++) fn();
  return (performance.now() - t0) / iters;
}

console.log("=== HexGrid3D Performance Benchmark ===\n");

// 1. Ishida (2020) at 100x100
{
  const W = 100;
  const H = 100;
  const stride = 25;
  const seedBuf = () => {
    const a = new Int32Array(W * H * stride);
    const b = new Int32Array(W * H * stride);
    const center = Math.floor((W * H) / 2 + W / 2);
    for (const idx of [center, center + 1, center + W, center + W + 1]) {
      a[idx * stride] = 1;
    }
    return [a, b] as const;
  };

  // Original 2d4f5e2 with inner-loop fill(0) bug (1 step is slow!)
  const [aBug, bBug] = seedBuf();
  const msBuggy = measureMs(() => runOriginalIshidaStep(aBug, bBug, [W, H], true), 1);

  // Original ff31916 (fill(0) hoisted, still subarray GC storm + 25-bin layout)
  const [aOrig, bOrig] = seedBuf();
  // Warm up 1 step
  runOriginalIshidaStep(aOrig, bOrig, [W, H], false);
  const msOrig = measureMs(() => runOriginalIshidaStep(bOrig, aOrig, [W, H], false), 5);

  // Refactored zero-alloc streaming-gather CPU engine
  const engine = new CpuHexEngine(getPresetById("ishida-2020-default"), W, H);
  engine.step(); // warmup
  const msRefactored = measureMs(() => engine.step(), 20);

  console.log("1. Ishida (2020) Morphogenesis — 100x100 grid (24 bins):");
  console.log(`   Original 2d4f5e2 (inner fill(0) bug):     ${msBuggy.toFixed(2)} ms/step`);
  console.log(`   Original ff31916 (subarray scatter):      ${msOrig.toFixed(2)} ms/step`);
  console.log(`   Refactored streaming-gather (CPU):        ${msRefactored.toFixed(2)} ms/step`);
  console.log(
    `   Speedup vs 2d4f5e2: ${(msBuggy / msRefactored).toFixed(1)}x  |  vs ff31916: ${(msOrig / msRefactored).toFixed(1)}x`,
  );
  console.log(
    `   Memory/cell: 200 B (2x25 Int32) -> 24 B CPU / 16 B GPU (${(200 / 16).toFixed(1)}x reduction on GPU)\n`,
  );
}

// 2. Young (1984) Variation 3 (r=1..10, 330 neighbors/cell) at 128x128
{
  const W = 128;
  const H = 128;
  const engine = new CpuHexEngine(getPresetById("young-1984-v3"), W, H);
  const srcCopy = new Float32Array(engine.getColors());
  const dstCopy = new Float32Array(srcCopy.length);

  runOriginalYoungSpiralStep(srcCopy, dstCopy, W, H); // warmup
  const msNaive = measureMs(() => runOriginalYoungSpiralStep(srcCopy, dstCopy, W, H), 5);

  engine.step(); // warmup
  const msRefactored = measureMs(() => engine.step(), 10);

  console.log("2. Young (1984) Variation 3 (r=1..10, 330 neighbors/cell) — 128x128 grid:");
  console.log(`   Original double spiral() stepping (CPU):  ${msNaive.toFixed(2)} ms/step`);
  console.log(`   Refactored parity offset table (CPU):     ${msRefactored.toFixed(2)} ms/step`);
  console.log(`   CPU algorithmic speedup:                  ${(msNaive / msRefactored).toFixed(1)}x`);
  console.log(
    `   GPU global VRAM loads/cell (workgroup 16x16 tiled): 330 -> ~5.06 (~65x reduction)\n`,
  );
}

// 3. Static GPU Resource Comparison (512x512 grid)
{
  const W = 512;
  const H = 512;
  const origCanvasPx = 16384 * 16384;
  const fixedCanvasPx = 1920 * 1080;
  const origVerts = W * H * 18;
  const fixedVerts = 3;
  const origThreads = (W / 4) * (H / 4) * 256;
  const fixedThreads = Math.ceil(W / 16) * Math.ceil(H / 16) * 256;

  console.log("3. WebGPU Pipeline Improvements (512x512 grid):");
  console.log(
    `   Swapchain pixels/frame: ${(origCanvasPx / 1e6).toFixed(1)}M (reallocated every tick!) -> ${(fixedCanvasPx / 1e6).toFixed(2)}M (on resize only) [${(origCanvasPx / fixedCanvasPx).toFixed(0)}x]`,
  );
  console.log(
    `   Vertex invocations/frame: ${origVerts.toLocaleString()} -> ${fixedVerts} [${(origVerts / fixedVerts).toLocaleString()}x]`,
  );
  console.log(
    `   Compute threads/step: ${origThreads.toLocaleString()} (16x over-dispatch!) -> ${fixedThreads.toLocaleString()} [${(origThreads / fixedThreads).toFixed(0)}x]`,
  );
}
