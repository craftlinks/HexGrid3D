/**
 * Complete catalog of original HexGrid3D experiments recovered from git history
 * (commits ee16673 through fb05e68, Feb 21 – Mar 13, 2024), plus a smooth
 * Gaussian Hex-Lenia extension sharing the exact same tiled hex kernel.
 */

export type RuleFamily =
  | "first-ca"
  | "rgb-ca"
  | "continuous-ca"
  | "young-1984"
  | "ring-lenia"
  | "gaussian-lenia"
  | "atomic-diffusion"
  | "ishida-2020";

export type InitMode = "center-1" | "center-2x2" | "sparse-rgb" | "sparse-binary" | "density-50";

export interface BasePreset {
  id: string;
  name: string;
  commit: string;
  date: string;
  family: RuleFamily;
  description: string;
  defaultGrid: [number, number];
  initMode: InitMode;
  initDensity?: number;
  seed: number;
  recommendedSteps: number;
}

export interface ContinuousParams {
  bandMin: number;
  bandMax: number;
  divisor: number;
}

export interface RingRuleParams {
  innerMin: number;
  innerMax: number;
  outerMin: number;
  outerMax: number;
  outerWeight: number;
  /** Output RGB for active Young 1984 cells (1,0,0 in 80ab788; 1,1,1 in 6b3d7ed/9d1579e). */
  activeColor?: [number, number, number];
  /** Alive band / Gaussian growth params (Ring-Lenia: [bandMin, bandMax, outputScale]; Gaussian: [mu, sigma, dt]). */
  bandMin?: number;
  bandMax?: number;
  outputScale?: number;
}

export interface IshidaParams {
  binSize: number;
  residualRate: number;
  removalRate: number;
  initTokens: number;
  morphogenesis: number;
  /** Optional comparison toggle: reproduce the original biased random-walk scatter from ff31916/455acd9. */
  stochasticWalk?: boolean;
}

export type ExperimentPreset = BasePreset & {
  continuous?: ContinuousParams;
  ring?: RingRuleParams;
  ishida?: IshidaParams;
};

export const EXPERIMENT_PRESETS: readonly ExperimentPreset[] = [
  // ── Phase 2A: Early Hex Cellular Automata ──────────────────────────────
  {
    id: "first-ca",
    name: "First CA in Hexagon",
    commit: "ee16673",
    date: "2024-02-21",
    family: "first-ca",
    description:
      "6-neighbor sum rule (sum=1 → red, 2 → green, 3 → blue, else black) seeded from a single center cell, generating hexagonal fractal snowflakes.",
    defaultGrid: [128, 128],
    initMode: "center-1",
    seed: 1,
    recommendedSteps: 48,
  },
  {
    id: "rgb-ca",
    name: "RGB Channel Hex CA (“some nice pattern”)",
    commit: "e841288",
    date: "2024-02-22",
    family: "rgb-ca",
    description:
      "Per-channel RGB neighbor counts trigger cyclic color transitions (R=1→G, G=2→B, B=3→R, R=4→C, G=5→M, B=6→Y).",
    defaultGrid: [128, 128],
    initMode: "center-1",
    seed: 1,
    recommendedSteps: 48,
  },
  {
    id: "continuous-ca",
    name: "Continuous Neighbor CA (“random initialization”)",
    commit: "5c27adc",
    date: "2024-02-23",
    family: "continuous-ca",
    description:
      "Total RGB 6-neighbor sum in (2.0, 3.8) maps to sum / 1.85, seeded with sparse random RGB cells.",
    defaultGrid: [128, 128],
    initMode: "sparse-rgb",
    initDensity: 0.25,
    seed: 42,
    recommendedSteps: 40,
    continuous: {
      bandMin: 2.0,
      bandMax: 3.8,
      divisor: 1.85,
    },
  },

  // ── Phase 2B: Young (1984) Local Activator–Inhibitor Morphogenesis ────
  {
    id: "young-1984-v1",
    name: "Young (1984) — Red Spots & Stripes",
    commit: "80ab788",
    date: "2024-02-23",
    family: "young-1984",
    description:
      "David Young (1984) activator–inhibitor model on hex rings: inner r=1..2 (+1.0), outer r=3..6 (−0.15). Converges to organic red spots/stripes.",
    defaultGrid: [128, 128],
    initMode: "sparse-binary",
    initDensity: 0.05,
    seed: 1337,
    recommendedSteps: 30,
    ring: {
      innerMin: 1,
      innerMax: 2,
      outerMin: 3,
      outerMax: 6,
      outerWeight: -0.15,
      activeColor: [1.0, 0.22, 0.22],
    },
  },
  {
    id: "young-1984-v2",
    name: "Young (1984) Variation 2 — Turing Spots",
    commit: "6b3d7ed",
    date: "2024-02-23",
    family: "young-1984",
    description:
      "Wider hex kernel: inner r=1..4 (+1.0), outer r=5..10 (−0.24). Stronger outer inhibition forms isolated Turing spots.",
    defaultGrid: [128, 128],
    initMode: "sparse-binary",
    initDensity: 0.08,
    seed: 1337,
    recommendedSteps: 30,
    ring: {
      innerMin: 1,
      innerMax: 4,
      outerMin: 5,
      outerMax: 10,
      outerWeight: -0.24,
      activeColor: [0.95, 0.95, 0.98],
    },
  },
  {
    id: "young-1984-v3",
    name: "Young (1984) Variation 3 — Labyrinthine Stripes",
    commit: "9d1579e",
    date: "2024-02-23",
    family: "young-1984",
    description:
      "Balanced inhibition: inner r=1..4 (+1.0), outer r=5..10 (−0.21). Transitions from spots into labyrinthine Turing stripes.",
    defaultGrid: [128, 128],
    initMode: "sparse-binary",
    initDensity: 0.08,
    seed: 1337,
    recommendedSteps: 30,
    ring: {
      innerMin: 1,
      innerMax: 4,
      outerMin: 5,
      outerMax: 10,
      outerWeight: -0.21,
      activeColor: [0.95, 0.95, 0.98],
    },
  },

  // ── Phase 2C: Ring-Difference Continuous RGB Hex CA / Lenia (PR #1) ───
  {
    id: "real-cool-ca",
    name: "Real Cool CA, Life",
    commit: "3d63175",
    date: "2024-02-24",
    family: "ring-lenia",
    description:
      "Continuous RGB hex-ring difference rule: inner r=1..2, outer r=3..5 (w2 = −0.9); alive when every RGB channel is in (0, 1), updated to 0.5·(s1+s2).",
    defaultGrid: [128, 128],
    initMode: "sparse-rgb",
    initDensity: 0.02,
    seed: 7,
    recommendedSteps: 50,
    ring: {
      innerMin: 1,
      innerMax: 2,
      outerMin: 3,
      outerMax: 5,
      outerWeight: -0.9,
      bandMin: 0.0,
      bandMax: 1.0,
      outputScale: 0.5,
    },
  },
  {
    id: "incredible-ca",
    name: "Absolutely Incredible CA",
    commit: "ebfe013",
    date: "2024-02-24",
    family: "ring-lenia",
    description:
      "Tight 2-ring hex rule: inner r=1, outer r=2 (w2 = −1.0). Produces fast-propagating crystalline/organic interference fronts.",
    defaultGrid: [128, 128],
    initMode: "sparse-rgb",
    initDensity: 0.015,
    seed: 7,
    recommendedSteps: 60,
    ring: {
      innerMin: 1,
      innerMax: 1,
      outerMin: 2,
      outerMax: 2,
      outerWeight: -1.0,
      bandMin: 0.0,
      bandMax: 1.0,
      outputScale: 0.5,
    },
  },
  {
    id: "lenia-perhaps",
    name: "Lenia Perhaps",
    commit: "1e7d68f",
    date: "2024-02-24",
    family: "ring-lenia",
    description:
      "Inner r=1, outer r=3..5 (w2 = −0.33). Forms undulating Lenia-like wavelets and pulsing cells.",
    defaultGrid: [128, 128],
    initMode: "sparse-rgb",
    initDensity: 0.015,
    seed: 7,
    recommendedSteps: 60,
    ring: {
      innerMin: 1,
      innerMax: 1,
      outerMin: 3,
      outerMax: 5,
      outerWeight: -0.33,
      bandMin: 0.0,
      bandMax: 1.0,
      outputScale: 0.5,
    },
  },
  {
    id: "another-cool-lenia",
    name: "Another Cool Lenia",
    commit: "6ca3ef1",
    date: "2024-02-24",
    family: "ring-lenia",
    description:
      "Inner r=1, outer r=3..6 (w2 = −0.10). Broad weak outer inhibition yields expanding cellular colonies.",
    defaultGrid: [128, 128],
    initMode: "sparse-rgb",
    initDensity: 0.015,
    seed: 7,
    recommendedSteps: 60,
    ring: {
      innerMin: 1,
      innerMax: 1,
      outerMin: 3,
      outerMax: 6,
      outerWeight: -0.1,
      bandMin: 0.0,
      bandMax: 1.0,
      outputScale: 0.5,
    },
  },
  {
    id: "another-lenia",
    name: "Another Lenia (PR #1)",
    commit: "b4e5b1d",
    date: "2024-02-24",
    family: "ring-lenia",
    description:
      "Hollow inner ring r=2, outer r=4..5 (w2 = −1.10). Produces self-sustaining multi-scale traveling rings and filaments.",
    defaultGrid: [128, 128],
    initMode: "sparse-rgb",
    initDensity: 0.015,
    seed: 7,
    recommendedSteps: 60,
    ring: {
      innerMin: 2,
      innerMax: 2,
      outerMin: 4,
      outerMax: 5,
      outerWeight: -1.1,
      bandMin: 0.0,
      bandMax: 1.0,
      outputScale: 0.5,
    },
  },
  {
    id: "smooth-hex-lenia",
    name: "Smooth Hex-Lenia (Gaussian Bell Extension)",
    commit: "refactor",
    date: "2026-12-10",
    family: "gaussian-lenia",
    description:
      "Continuous smooth Hex-Lenia using normalized inner/outer hex ring averages and a Gaussian growth bell 2·exp(−((u−μ)/σ)²/2)−1.",
    defaultGrid: [128, 128],
    initMode: "sparse-rgb",
    initDensity: 0.22,
    seed: 99,
    recommendedSteps: 60,
    ring: {
      innerMin: 1,
      innerMax: 3,
      outerMin: 4,
      outerMax: 7,
      outerWeight: -0.35,
      bandMin: 0.18, // mu
      bandMax: 0.06, // sigma
      outputScale: 0.15, // dt
    },
  },

  // ── Phase 3: Atomic Diffusion & Ishida (2020) Morphogenesis (PR #2) ───
  {
    id: "atomic-diffusion",
    name: "Hex Token Diffusion (ex-“Diffusion with atomics”)",
    commit: "7c24486",
    date: "2024-03-01",
    family: "atomic-diffusion",
    description:
      "6-neighbor hex token diffusion refactored from racy atomic scatter to exact, mass-conserving gather.",
    defaultGrid: [100, 100],
    initMode: "center-2x2",
    seed: 1,
    recommendedSteps: 40,
  },
  {
    id: "ishida-2020-default",
    name: "Ishida (2020) — Emergent Morphogenesis (Default)",
    commit: "2d4f5e2",
    date: "2024-03-06",
    family: "ishida-2020",
    description:
      "Takeshi Ishida (2020) 24-bin token-diffusion morphogenesis on a hex grid (residual=0.05, removal=0.008, m=0.60). Refactored to zero-atomic streaming gather on GPU/CPU.",
    defaultGrid: [100, 100],
    initMode: "center-2x2",
    seed: 1,
    recommendedSteps: 35,
    ishida: {
      binSize: 24,
      residualRate: 0.05,
      removalRate: 0.008,
      initTokens: 10000,
      morphogenesis: 0.6,
      stochasticWalk: false,
    },
  },
  {
    id: "ishida-2020-v1",
    name: "Ishida (2020) — Variation 1 (High Removal / m=0.80)",
    commit: "ff31916",
    date: "2024-03-06",
    family: "ishida-2020",
    description:
      "Higher morphogenesis threshold and removal rate (residual=0.04, removal=0.022, m=0.80). Toggle Stochastic Walk to compare against original ff31916 behavior.",
    defaultGrid: [100, 100],
    initMode: "center-2x2",
    seed: 1,
    recommendedSteps: 35,
    ishida: {
      binSize: 24,
      residualRate: 0.04,
      removalRate: 0.022,
      initTokens: 10000,
      morphogenesis: 0.8,
      stochasticWalk: false,
    },
  },
  {
    id: "ishida-2020-v2",
    name: "Ishida (2020) — Variation 2 (High Residual / m=0.90)",
    commit: "455acd9",
    date: "2024-03-06",
    family: "ishida-2020",
    description:
      "Higher residual retention and m=0.90 (residual=0.08, removal=0.006, N=1000, m=0.90). Toggle Stochastic Walk to compare against original 455acd9.",
    defaultGrid: [100, 100],
    initMode: "center-2x2",
    seed: 1,
    recommendedSteps: 35,
    ishida: {
      binSize: 24,
      residualRate: 0.08,
      removalRate: 0.006,
      initTokens: 1000,
      morphogenesis: 0.9,
      stochasticWalk: false,
    },
  },
  {
    id: "ishida-2020-v3",
    name: "Ishida (2020) — Variation 3 (Low m=0.20 Expansion)",
    commit: "5979fc8",
    date: "2024-03-06",
    family: "ishida-2020",
    description:
      "Low morphogenesis threshold (residual=0.06, removal=0.008, N=1000, m=0.20) producing rapid expanding fronts and labyrinths.",
    defaultGrid: [100, 100],
    initMode: "center-2x2",
    seed: 1,
    recommendedSteps: 35,
    ishida: {
      binSize: 24,
      residualRate: 0.06,
      removalRate: 0.008,
      initTokens: 1000,
      morphogenesis: 0.2,
      stochasticWalk: false,
    },
  },
];

export function getPresetById(id: string): ExperimentPreset {
  const found = EXPERIMENT_PRESETS.find((p) => p.id === id);
  if (!found) {
    throw new Error(`Unknown preset: ${id}`);
  }
  return found;
}
