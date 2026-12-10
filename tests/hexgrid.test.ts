import { describe, expect, test } from "bun:test";
import {
  axialDeltaToOffsetDelta,
  axialToOffset,
  buildParityOffsetTable,
  buildSpiralOffsets,
  EVEN_R_NEIGHBORS,
  offsetToAxial,
  uvToHexOffset,
  wrap,
  wrapIndex,
} from "../src/hex/coords";
import { EXPERIMENT_PRESETS, getPresetById } from "../src/presets";
import { decodeSharedConfig, encodeSharedConfig } from "../src/share";
import { CpuHexEngine } from "../src/sim/cpuEngine";

describe("even-r hex coordinates", () => {
  test("offset <-> axial roundtrip across positive and negative coords", () => {
    for (let y = -15; y <= 15; y++) {
      for (let x = -15; x <= 15; x++) {
        const ax = offsetToAxial(x, y);
        const back = axialToOffset(ax.q, ax.r);
        expect(back).toEqual({ x, y });
      }
    }
  });

  test("ring 1 axial offsets match EVEN_R_NEIGHBORS for both parities", () => {
    const [evenTab, oddTab] = buildParityOffsetTable(1, 1);
    const asSet = (tab: Int32Array) => {
      const s = new Set<string>();
      for (let i = 0; i < tab.length; i += 2) {
        s.add(`${tab[i]},${tab[i + 1]}`);
      }
      return s;
    };
    const expectedEven = new Set(EVEN_R_NEIGHBORS[0].map(([dx, dy]) => `${dx},${dy}`));
    const expectedOdd = new Set(EVEN_R_NEIGHBORS[1].map(([dx, dy]) => `${dx},${dy}`));
    expect(asSet(evenTab)).toEqual(expectedEven);
    expect(asSet(oddTab)).toEqual(expectedOdd);
  });

  test("hex spiral counts match 3*R*(R+1) and halo fits within [-R, R]", () => {
    const r10 = buildSpiralOffsets(1, 10);
    expect(r10.length).toBe(3 * 10 * 11);
    for (const par of [0, 1] as const) {
      for (const { dq, dr } of r10) {
        const [dx, dy] = axialDeltaToOffsetDelta(dq, dr, par);
        expect(Math.abs(dx)).toBeLessThanOrEqual(10);
        expect(Math.abs(dy)).toBeLessThanOrEqual(10);
      }
    }
  });

  test("toroidal wrap works for non-power-of-2 dimensions (e.g. 100x100)", () => {
    expect(wrap(-1, 100)).toBe(99);
    expect(wrap(-101, 100)).toBe(99);
    expect(wrap(100, 100)).toBe(0);
    expect(wrapIndex(-1, -1, 100, 100)).toBe(99 * 100 + 99);
  });

  test("uvToHexOffset maps viewport center to center hex and outside to null", () => {
    const center = uvToHexOffset(0.5, 0.5, 100, 100, 1000, 1000, 0, 0, 1.0);
    expect(center).not.toBeNull();
    expect(Math.abs(center!.x - 50)).toBeLessThanOrEqual(1);
    expect(Math.abs(center!.y - 50)).toBeLessThanOrEqual(1);
    expect(uvToHexOffset(-0.5, 0.5, 100, 100, 1000, 1000, 0, 0, 1.0)).toBeNull();
  });
});

describe("simulation invariants & showcase features", () => {
  test("pure hex diffusion conserves total token mass and preserves 6-fold symmetry", () => {
    const preset = { ...getPresetById("atomic-diffusion"), initMode: "center-1" as const };
    const engine = new CpuHexEngine(preset, 32, 32);
    const initialMass = engine.getMetrics().totalMass;
    expect(initialMass).toBeCloseTo(10000, 3);

    for (let i = 0; i < 15; i++) engine.step();

    const afterMass = engine.getMetrics().totalMass;
    expect(Math.abs(afterMass - initialMass) / initialMass).toBeLessThan(1e-5);

    const tokens = engine.getTokens();
    const cx = 16;
    const cy = 16;
    const vals = EVEN_R_NEIGHBORS[cy & 1].map(
      ([dx, dy]) => tokens[(cy + dy) * 32 + (cx + dx)],
    );
    for (let i = 1; i < vals.length; i++) {
      expect(vals[i]).toBeCloseTo(vals[0], 5);
    }
  });

  test("Ishida 2020 streaming gather is isotropic (fixes original n_tokens residual leak bug)", () => {
    const preset = {
      ...getPresetById("ishida-2020-default"),
      initMode: "center-1" as const,
      ishida: {
        binSize: 24,
        residualRate: 0.05,
        removalRate: 0.008,
        initTokens: 10000,
        morphogenesis: 0.35,
      },
    };
    const engine = new CpuHexEngine(preset, 40, 40);
    for (let i = 0; i < 5; i++) engine.step();

    const state = engine.getState();
    const cx = 20;
    const cy = 20;
    const neighborStates = EVEN_R_NEIGHBORS[cy & 1].map(
      ([dx, dy]) => state[(cy + dy) * 40 + (cx + dx)],
    );
    for (let i = 1; i < neighborStates.length; i++) {
      expect(neighborStates[i]).toBe(neighborStates[0]);
    }
  });

  test("paintHex and clear modify exact hex disks (1 + 3*R*(R+1) cells)", () => {
    const engine = new CpuHexEngine(getPresetById("young-1984-v3"), 40, 40);
    engine.clear();
    expect(engine.getMetrics().activeCells).toBe(0);

    engine.paintHex(20, 20, 2, false);
    expect(engine.getMetrics().activeCells).toBe(1 + 3 * 2 * 3); // 19 hexes

    engine.paintHex(20, 20, 1, true);
    expect(engine.getMetrics().activeCells).toBe(19 - 7); // 12 outer ring hexes left
  });

  test("URL hash share config roundtrips tweaked parameters accurately", () => {
    const preset = structuredClone(getPresetById("young-1984-v3"));
    preset.ring!.outerWeight = -0.19;
    preset.ring!.innerMax = 3;
    const hash = `#cfg=${encodeSharedConfig({ presetId: preset.id, gridDim: 256, preset })}`;
    const decoded = decodeSharedConfig(hash);
    expect(decoded).not.toBeNull();
    expect(decoded!.gridDim).toBe(256);
    expect(decoded!.preset.ring!.outerWeight).toBeCloseTo(-0.19, 5);
    expect(decoded!.preset.ring!.innerMax).toBe(3);
  });

  test("all 52 presets execute deterministically without NaN or out-of-range values", () => {
    expect(EXPERIMENT_PRESETS.length).toBe(52);
    for (const preset of EXPERIMENT_PRESETS) {
      const a = new CpuHexEngine(preset, 32, 32);
      const b = new CpuHexEngine(preset, 32, 32);
      for (let s = 0; s < 3; s++) {
        a.step();
        b.step();
      }
      const ca = a.getColors();
      const cb = b.getColors();
      expect(ca.length).toBe(cb.length);
      for (let i = 0; i < ca.length; i++) {
        expect(Number.isFinite(ca[i])).toBe(true);
        expect(ca[i]).toBe(cb[i]);
      }
    }
  });

  test("1-ring Hex CA Zoo presets stay active, preserve 7-copy XOR parity, and roundtrip share URLs", () => {
    const zooIds = [
      "hex-snowflake",
      "hex-parity",
      "hex-coral",
      "bays-hex-life",
      "hex-maze",
      "hex-brians-brain",
      "hex-excitable-waves",
      "hex-comet-gliders",
      "hex-cyclic",
      "hex-rgb-mandala",
    ];
    for (const id of zooIds) {
      const eng = new CpuHexEngine(getPresetById(id), 64, 64);
      for (let s = 0; s < 20; s++) eng.step();
      expect(eng.getMetrics().activeCells).toBeGreaterThan(0);
    }

    // 7-cell XOR parity invariant: 1 seed -> 7 cells at t=1 and 7 cells at t=4 (2^2)
    const parity = new CpuHexEngine(getPresetById("hex-parity"), 64, 64);
    parity.step();
    expect(parity.getMetrics().activeCells).toBe(7);
    for (let s = 0; s < 3; s++) parity.step();
    expect(parity.getMetrics().activeCells).toBe(7);

    // Share config roundtrip for discrete B/S masks
    const brain = structuredClone(getPresetById("hex-brians-brain"));
    brain.discrete!.states = 5;
    brain.discrete!.surviveMask = (1 << 1) | (1 << 2);
    const hash = `#cfg=${encodeSharedConfig({ presetId: brain.id, gridDim: 128, preset: brain })}`;
    const decoded = decodeSharedConfig(hash);
    expect(decoded).not.toBeNull();
    expect(decoded!.preset.discrete!.states).toBe(5);
    expect(decoded!.preset.discrete!.surviveMask).toBe((1 << 1) | (1 << 2));
  });
});
