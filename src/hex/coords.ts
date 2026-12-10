/**
 * Pointy-top even-r hexagonal grid coordinate utilities.
 *
 * Matches the original HexGrid3D offset convention:
 *   - Even rows (y & 1 === 0) are shifted right by +0.5 hex widths.
 *   - Odd rows  (y & 1 === 1) are unshifted.
 *
 * All wrapping uses signed Euclidean modulo so non-power-of-2 grid sizes
 * (such as 100x100 for Ishida 2020) wrap cleanly without unsigned underflow.
 */

export const SQRT3 = Math.sqrt(3);
export const INV_SQRT3 = 1 / SQRT3;

export interface AxialCoord {
  q: number;
  r: number;
}

export interface OffsetCoord {
  x: number;
  y: number;
}

/** 6 neighbor deltas for even rows (y & 1 === 0) and odd rows (y & 1 === 1). */
export const EVEN_R_NEIGHBORS: readonly [
  readonly [readonly [number, number], ...readonly [number, number][]],
  readonly [readonly [number, number], ...readonly [number, number][]],
] = [
  // par = 0 (even y)
  [
    [1, 0],  // R
    [1, 1],  // UR
    [0, 1],  // UL
    [-1, 0], // L
    [0, -1], // DL
    [1, -1], // DR
  ],
  // par = 1 (odd y)
  [
    [1, 0],   // R
    [0, 1],   // UR
    [-1, 1],  // UL
    [-1, 0],  // L
    [-1, -1], // DL
    [0, -1],  // DR
  ],
] as const;

/** Signed Euclidean modulo in [0, n). */
export function wrap(v: number, n: number): number {
  const m = v % n;
  return m < 0 ? m + n : m;
}

/** Flat cell index with toroidal wrapping for arbitrary positive grid dimensions. */
export function wrapIndex(x: number, y: number, width: number, height: number): number {
  return wrap(y, height) * width + wrap(x, width);
}

/** Convert even-r offset (x, y) to axial (q, r). */
export function offsetToAxial(x: number, y: number): AxialCoord {
  return {
    q: x - ((y + (y & 1)) >> 1),
    r: y,
  };
}

/** Convert axial (q, r) to even-r offset (x, y). */
export function axialToOffset(q: number, r: number): OffsetCoord {
  return {
    x: q + ((r + (r & 1)) >> 1),
    y: r,
  };
}

/** Hex Manhattan distance in axial coordinates. */
export function axialDistance(dq: number, dr: number): number {
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
}

/** Precomputed axial offset entry for fast single-pass ring/spiral summation. */
export interface SpiralOffset {
  dq: number;
  dr: number;
  dist: number;
}

/**
 * Enumerate all axial (dq, dr) offsets with distance in [minRadius, maxRadius].
 * Replaces the original O(R^2) redundant down-left stepping in `spiral()`.
 */
export function buildSpiralOffsets(minRadius: number, maxRadius: number): SpiralOffset[] {
  const offsets: SpiralOffset[] = [];
  for (let dq = -maxRadius; dq <= maxRadius; dq++) {
    const drMin = Math.max(-maxRadius, -dq - maxRadius);
    const drMax = Math.min(maxRadius, -dq + maxRadius);
    for (let dr = drMin; dr <= drMax; dr++) {
      const dist = axialDistance(dq, dr);
      if (dist >= minRadius && dist <= maxRadius) {
        offsets.push({ dq, dr, dist });
      }
    }
  }
  return offsets;
}

/**
 * Convert an axial offset (dq, dr) from an even-r cell with row parity `par` (0 or 1)
 * directly to a relative offset delta (dx, dy).
 */
export function axialDeltaToOffsetDelta(dq: number, dr: number, par: 0 | 1): [number, number] {
  const baseShift = (par + (par & 1)) >> 1; // 0 for even, 1 for odd
  const nr = par + dr;
  const newShift = (nr + (nr & 1)) >> 1;
  return [dq + newShift - baseShift, dr];
}

/**
 * Precompute parity-indexed flat (dx, dy) lookup tables for a given radius range.
 * Allows O(1) inner loops with zero branches and zero coordinate conversions.
 */
export function buildParityOffsetTable(
  minRadius: number,
  maxRadius: number,
): [Int32Array, Int32Array] {
  const offsets = buildSpiralOffsets(minRadius, maxRadius);
  const evenTable = new Int32Array(offsets.length * 2);
  const oddTable = new Int32Array(offsets.length * 2);
  for (let i = 0; i < offsets.length; i++) {
    const { dq, dr } = offsets[i];
    const [edx, edy] = axialDeltaToOffsetDelta(dq, dr, 0);
    const [odx, ody] = axialDeltaToOffsetDelta(dq, dr, 1);
    evenTable[i * 2] = edx;
    evenTable[i * 2 + 1] = edy;
    oddTable[i * 2] = odx;
    oddTable[i * 2 + 1] = ody;
  }
  return [evenTable, oddTable];
}

/**
 * Map a normalized canvas position `(u, v)` in [0, 1]x[0, 1] (where v=0 is bottom,
 * matching WebGPU clip space) to an exact even-r hex cell `(x, y)` or `null` if outside.
 * Matches `src/shaders/hex_render.wgsl` 1:1.
 */
export function uvToHexOffset(
  u: number,
  v: number,
  gridWidth: number,
  gridHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  panX: number,
  panY: number,
  zoom: number,
): OffsetCoord | null {
  const worldW = (gridWidth + 0.5) * SQRT3;
  const worldH = gridHeight * 1.5 + 0.5;
  const scale =
    Math.max(worldW / Math.max(canvasWidth, 1), worldH / Math.max(canvasHeight, 1)) /
    Math.max(zoom, 0.05);

  const pxCentered = (u - 0.5) * canvasWidth;
  const pyCentered = (v - 0.5) * canvasHeight;

  const wx = pxCentered * scale + worldW * 0.5 - panX;
  const wy = pyCentered * scale + worldH * 0.5 - panY;

  const sx = wx - 0.5 * SQRT3;
  const sy = wy - 1.0;

  const qf = INV_SQRT3 * sx - (1 / 3) * sy;
  const rf = (2 / 3) * sy;
  const sf = -qf - rf;

  let rq = Math.round(qf);
  let rr = Math.round(rf);
  const rs = Math.round(sf);

  const dq = Math.abs(rq - qf);
  const dr = Math.abs(rr - rf);
  const ds = Math.abs(rs - sf);

  if (dq > dr && dq > ds) {
    rq = -rr - rs;
  } else if (dr > ds) {
    rr = -rq - rs;
  }

  const row = rr | 0;
  const col = (rq | 0) + ((row + (row & 1)) >> 1);
  if (col < 0 || col >= gridWidth || row < 0 || row >= gridHeight) {
    return null;
  }
  return { x: col, y: row };
}
