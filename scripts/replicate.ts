/**
 * Replicates all landmark HexGrid3D experiments headlessly, records quantitative
 * telemetry across steps, and dumps RGBA frames for PNG visualization.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { EXPERIMENT_PRESETS, type ExperimentPreset } from "../src/presets";
import { CpuHexEngine, type GridMetrics } from "../src/sim/cpuEngine";

export interface ReplicatedRun {
  id: string;
  name: string;
  commit: string;
  date: string;
  family: string;
  grid: [number, number];
  stepsRun: number;
  msPerStep: number;
  initial: GridMetrics;
  midpoint: GridMetrics;
  final: GridMetrics;
  converged: boolean;
  frameFile: string;
}

const outDir = "runs";
mkdirSync(outDir, { recursive: true });

// Replicate representative presets covering every phase of HexGrid3D's git history
const SELECTED_IDS = [
  "first-ca",
  "rgb-ca",
  "continuous-ca",
  "young-1984-v1",
  "young-1984-v2",
  "young-1984-v3",
  "real-cool-ca",
  "incredible-ca",
  "lenia-perhaps",
  "another-cool-lenia",
  "another-lenia",
  "atomic-diffusion",
  "ishida-2020-default",
  "ishida-2020-v1",
  "ishida-2020-v2",
  "ishida-2020-v3",
];

const results: ReplicatedRun[] = [];

for (const id of SELECTED_IDS) {
  const preset = EXPERIMENT_PRESETS.find((p) => p.id === id) as ExperimentPreset;
  const [W, H] = preset.defaultGrid;
  const steps = preset.recommendedSteps;
  const midStep = Math.floor(steps / 2);

  const engine = new CpuHexEngine(preset, W, H);
  const initial = engine.getMetrics();
  let midpoint = initial;

  const t0 = performance.now();
  for (let s = 1; s <= steps; s++) {
    engine.step();
    if (s === midStep) midpoint = engine.getMetrics();
  }
  const elapsedMs = performance.now() - t0;
  const finalMetrics = engine.getMetrics();

  // Export raw uint8 RGBA buffer for hex-accurate PNG rendering
  const colors = engine.getColors();
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H * 4; i++) {
    rgba[i] = Math.max(0, Math.min(255, Math.round(colors[i] * 255)));
  }
  const frameFile = `${outDir}/${preset.id}.rgba`;
  writeFileSync(frameFile, rgba);

  const run: ReplicatedRun = {
    id: preset.id,
    name: preset.name,
    commit: preset.commit,
    date: preset.date,
    family: preset.family,
    grid: [W, H],
    stepsRun: steps,
    msPerStep: Number((elapsedMs / steps).toFixed(3)),
    initial,
    midpoint,
    final: finalMetrics,
    converged: finalMetrics.changedCells === 0,
    frameFile,
  };
  results.push(run);

  console.log(
    `[${preset.commit}] ${preset.id.padEnd(20)} | ${W}x${H} | ${steps} steps | ` +
      `active: ${(initial.activeRatio * 100).toFixed(1)}% -> ${(finalMetrics.activeRatio * 100).toFixed(1)}% ` +
      `(${finalMetrics.activeCells} cells, Δ=${finalMetrics.changedCells}) | ${run.msPerStep.toFixed(2)} ms/step`,
  );
}

writeFileSync(`${outDir}/summary.json`, JSON.stringify(results, null, 2));
console.log(`\nSaved ${results.length} replicated runs to ${outDir}/summary.json`);
