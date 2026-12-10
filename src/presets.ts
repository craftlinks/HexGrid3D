/**
 * Complete catalog of original HexGrid3D experiments recovered from git history
 * (commits ee16673 through fb05e68, Feb 21 – Mar 13, 2024), plus a smooth
 * Gaussian Hex-Lenia extension sharing the exact same tiled hex kernel.
 */

export type RuleFamily =
  | "first-ca"
  | "rgb-ca"
  | "continuous-ca"
  | "hex-life-ca"
  | "hex-generations"
  | "hex-cyclic"
  | "hex-rgb-mandala"
  | "young-1984"
  | "young-aniso"
  | "young-gradient"
  | "young-rosettes"
  | "young-coupled"
  | "ring-lenia"
  | "gaussian-lenia"
  | "bell-lenia"
  | "cyclic-lenia"
  | "atomic-diffusion"
  | "ishida-2020";

export type InitMode =
  | "center-1"
  | "center-2x2"
  | "center-rosette"
  | "center-patch"
  | "spiral-tips"
  | "uniform-cyclic"
  | "coupled-random"
  | "gaussian-blobs"
  | "asym-blobs"
  | "rgb-blobs"
  | "sparse-rgb"
  | "sparse-binary"
  | "density-50";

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

export interface DiscreteCaParams {
  /** Bitmask for neighbor counts 0..6 that trigger birth (e.g. B2 = 1 << 2 = 4). */
  birthMask?: number;
  /** Bitmask for neighbor counts 0..6 that sustain survival (e.g. S34 = (1<<3)|(1<<4) = 24). */
  surviveMask?: number;
  /** Number of states: refractory count C for Generations (3..8) or phase count K for Cyclic CA (3..16). */
  states?: number;
  /** Neighbor count threshold T for Cyclic Hex CA (1..4). */
  threshold?: number;
  /** Palette selector inside WGSL/CPU shader. */
  colorMode?: number;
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
  /** Optional number of radial bell shells (1..3) for bell-lenia. */
  shells?: number;
  /** Optional colormap ID (0=raw RGB, 1=Solar, 2=Bio, 3=Jade, 4=Amethyst, 5=Fire) for scalar Lenia modes. */
  palette?: number;
}

export interface IshidaParams {
  binSize: number;
  residualRate: number;
  removalRate: number;
  initTokens: number;
  morphogenesis: number;
  /** Optional comparison toggle: reproduce the original biased random-walk scatter from ff31916/455acd9. */
  stochasticWalk?: boolean;
  /** Optional active-cell RGB color [0..1]. */
  fgColor?: [number, number, number];
  /** Optional token-aura glow RGB color [0..1] for inactive cells. */
  glowColor?: [number, number, number];
}

export type ExperimentPreset = BasePreset & {
  continuous?: ContinuousParams;
  discrete?: DiscreteCaParams;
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

  // ── 1-Ring Hex CA Zoo (9 Discrete 6-Neighbor Variations) ──────────────
  {
    id: "hex-snowflake",
    name: "Hex Snowflake (B1/S0–6)",
    commit: "ca-zoo",
    date: "2026-12-10",
    family: "hex-life-ca",
    description:
      "A dead cell crystallizes whenever exactly 1 of its 6 neighbors is alive; live cells never melt, colored by age from cyan tips to violet core.",
    defaultGrid: [128, 128],
    initMode: "center-1",
    seed: 1,
    recommendedSteps: 40,
    discrete: {
      birthMask: 1 << 1,
      surviveMask: 0b1111111,
      colorMode: 0,
    },
  },
  {
    id: "hex-parity",
    name: "Hex Parity Replicator (B135/S0246)",
    commit: "ca-zoo",
    date: "2026-12-10",
    family: "hex-life-ca",
    description:
      "7-cell XOR parity rule: next = (self + 6 neighbors) mod 2. Self-replicates into a nested 7-fold hexaflake fractal.",
    defaultGrid: [128, 128],
    initMode: "center-1",
    seed: 1,
    recommendedSteps: 43,
    discrete: {
      birthMask: (1 << 1) | (1 << 3) | (1 << 5),
      surviveMask: (1 << 0) | (1 << 2) | (1 << 4) | (1 << 6),
      colorMode: 1,
    },
  },
  {
    id: "hex-coral",
    name: "Hex Coral (B1/S0123)",
    commit: "ca-zoo",
    date: "2026-12-10",
    family: "hex-life-ca",
    description:
      "Births on 1 neighbor like Snowflake, but cells with 4 or more neighbors die—carving self-pruning dendritic coral with pink growth tips.",
    defaultGrid: [128, 128],
    initMode: "center-1",
    seed: 1,
    recommendedSteps: 44,
    discrete: {
      birthMask: 1 << 1,
      surviveMask: (1 << 0) | (1 << 1) | (1 << 2) | (1 << 3),
      colorMode: 2,
    },
  },
  {
    id: "bays-hex-life",
    name: "Bays Hex-Life (B2/S34)",
    commit: "ca-zoo",
    date: "2026-12-10",
    family: "hex-life-ca",
    description:
      "Carter Bays’s 6-neighbor analogue of Conway’s Game of Life, sustaining sparse hex gliders and oscillators with decaying indigo wakes.",
    defaultGrid: [128, 128],
    initMode: "sparse-binary",
    initDensity: 0.36,
    seed: 7,
    recommendedSteps: 85,
    discrete: {
      birthMask: 1 << 2,
      surviveMask: (1 << 3) | (1 << 4),
      colorMode: 3,
    },
  },
  {
    id: "hex-maze",
    name: "Hex Maze (B2/S1234)",
    commit: "ca-zoo",
    date: "2026-12-10",
    family: "hex-life-ca",
    description:
      "Generous survival on 1–4 neighbors lets corridors branch from a small seed patch into an organic amber hexagonal labyrinth.",
    defaultGrid: [128, 128],
    initMode: "center-patch",
    initDensity: 0.45,
    seed: 13,
    recommendedSteps: 60,
    discrete: {
      birthMask: 1 << 2,
      surviveMask: (1 << 1) | (1 << 2) | (1 << 3) | (1 << 4),
      colorMode: 4,
    },
  },
  {
    id: "hex-brians-brain",
    name: "Hex Brian’s Brain (B2/S1/C3)",
    commit: "ca-zoo",
    date: "2026-12-10",
    family: "hex-generations",
    description:
      "3-state refractory firing (ready → firing → dying → ready). Adding S1 compensates for 6 vs 8 neighbors to keep electric-cyan gliders and arcs alive.",
    defaultGrid: [128, 128],
    initMode: "sparse-binary",
    initDensity: 0.35,
    seed: 42,
    recommendedSteps: 90,
    discrete: {
      birthMask: 1 << 2,
      surviveMask: 1 << 1,
      states: 3,
      colorMode: 0,
    },
  },
  {
    id: "hex-excitable-waves",
    name: "Hex Excitable Waves (6-state GH)",
    commit: "ca-zoo",
    date: "2026-12-10",
    family: "hex-generations",
    description:
      "6-state Greenberg–Hastings excitable medium: resting cells ignite on any excited neighbor, then cool through 4 refractory phases into hexagonal chemical waves.",
    defaultGrid: [128, 128],
    initMode: "spiral-tips",
    seed: 5,
    recommendedSteps: 75,
    discrete: {
      birthMask: 0b1111110,
      surviveMask: 0,
      states: 6,
      colorMode: 1,
    },
  },
  {
    id: "hex-comet-gliders",
    name: "Hex Comet Gliders (B23/S134/C6)",
    commit: "ca-zoo",
    date: "2026-12-10",
    family: "hex-generations",
    description:
      "6-state excitable hex Generations rule (B23/S134/C6) spontaneously condensing from random soup into self-propelling comet and moth gliders with 4-step orange-to-violet refractory tails.",
    defaultGrid: [128, 128],
    initMode: "sparse-binary",
    initDensity: 0.35,
    seed: 7,
    recommendedSteps: 174,
    discrete: {
      birthMask: (1 << 2) | (1 << 3),
      surviveMask: (1 << 1) | (1 << 3) | (1 << 4),
      states: 6,
      colorMode: 1,
    },
  },
  {
    id: "hex-cyclic",
    name: "Cyclic Hex CA (K=8, T=1)",
    commit: "ca-zoo",
    date: "2026-12-10",
    family: "hex-cyclic",
    description:
      "8-phase rock-paper-scissors lattice: a cell advances s → (s + 1) mod K whenever at least T neighbors hold the next phase, self-organizing noise into rainbow spirals.",
    defaultGrid: [128, 128],
    initMode: "uniform-cyclic",
    seed: 19,
    recommendedSteps: 180,
    discrete: {
      states: 8,
      threshold: 1,
    },
  },
  {
    id: "hex-rgb-mandala",
    name: "Cyclic RGB Mandala (4-state 1-ring)",
    commit: "ca-zoo",
    date: "2026-12-10",
    family: "hex-rgb-mandala",
    description:
      "Empty cells copy a lone neighbor while active cells cycle R → G → B → R on crowding and clear on 5+ neighbors, weaving a crisp 6-fold stained-glass mandala.",
    defaultGrid: [128, 128],
    initMode: "center-1",
    seed: 1,
    recommendedSteps: 44,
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
  {
    id: "young-spots",
    name: "Young (1984) — Cheetah Spots (w₂ = −0.315)",
    commit: "young-zoo",
    date: "2026-12-10",
    family: "young-1984",
    description:
      "Strong outer inhibition (w₂ = −0.315) breaks the activator–inhibitor field into isolated golden cheetah spots.",
    defaultGrid: [128, 128],
    initMode: "sparse-binary",
    initDensity: 0.1,
    seed: 1337,
    recommendedSteps: 45,
    ring: {
      innerMin: 1,
      innerMax: 4,
      outerMin: 5,
      outerMax: 10,
      outerWeight: -0.315,
      activeColor: [248 / 255, 192 / 255, 68 / 255],
    },
  },
  {
    id: "young-inverted-pores",
    name: "Young (1984) — Inverted Pores (w₂ = −0.165)",
    commit: "young-zoo",
    date: "2026-12-10",
    family: "young-1984",
    description:
      "Weak outer inhibition (w₂ = −0.165) flips the symmetry into dark polka-dot pores punched through a bright seafoam field.",
    defaultGrid: [128, 128],
    initMode: "sparse-binary",
    initDensity: 0.12,
    seed: 1337,
    recommendedSteps: 45,
    ring: {
      innerMin: 1,
      innerMax: 4,
      outerMin: 5,
      outerMax: 10,
      outerWeight: -0.165,
      activeColor: [64 / 255, 212 / 255, 192 / 255],
    },
  },
  {
    id: "young-bullseye",
    name: "Young (1984) — Concentric Bullseye (Rosette Seed)",
    commit: "young-zoo",
    date: "2026-12-10",
    family: "young-1984",
    description:
      "A 7-cell symmetric center rosette radiates outward into a 6-fold coral bullseye and lobed petal ring (in 1..3, out 4..8, w₂ = −0.195).",
    defaultGrid: [128, 128],
    initMode: "center-rosette",
    seed: 1,
    recommendedSteps: 44,
    ring: {
      innerMin: 1,
      innerMax: 3,
      outerMin: 4,
      outerMax: 8,
      outerWeight: -0.195,
      activeColor: [244 / 255, 104 / 255, 96 / 255],
      bandMin: 0.05, // subtle positive wavefront bias
    },
  },
  {
    id: "young-zebra",
    name: "Young (1984) — Elliptical Zebra Stripes (Fig. 3)",
    commit: "young-zoo",
    date: "2026-12-10",
    family: "young-aniso",
    description:
      "Young's Fig. 3 anisotropic elliptical kernel (2.1× stretched) breaks rotational symmetry to lock bands into parallel zebra stripes. Sweep Angle to rotate live!",
    defaultGrid: [128, 128],
    initMode: "sparse-binary",
    initDensity: 0.12,
    seed: 21,
    recommendedSteps: 42,
    ring: {
      innerMin: 1,
      innerMax: 5,
      outerMin: 5,
      outerMax: 10,
      outerWeight: -0.225,
      activeColor: [238 / 255, 242 / 255, 248 / 255],
      bandMin: 2.1, // anisotropy aspect ratio
      bandMax: 0.0, // stripe orientation angle (radians)
    },
  },
  {
    id: "young-gradient",
    name: "Young (1984) — Spatial Coat Gradient (w₂(x))",
    commit: "young-zoo",
    date: "2026-12-10",
    family: "young-gradient",
    description:
      "A left-to-right morphogen gradient sweeps w₂ from −0.32 (spots) through −0.21 (stripes) to −0.155 (inverted pores) across a single tissue.",
    defaultGrid: [128, 128],
    initMode: "sparse-binary",
    initDensity: 0.12,
    seed: 9,
    recommendedSteps: 50,
    ring: {
      innerMin: 1,
      innerMax: 3,
      outerMin: 4,
      outerMax: 8,
      outerWeight: -0.22,
      bandMin: -0.32, // left w2
      bandMax: -0.155, // right w2
    },
  },
  {
    id: "young-jaguar",
    name: "Young (1984) — Jaguar Rosettes (Ocelli)",
    commit: "young-zoo",
    date: "2026-12-10",
    family: "young-rosettes",
    description:
      "Two coupled pigment fields: primary spots (w₂ = −0.315) condense into tawny cores while a hollow-ring melanin field blooms into broken black jaguar rims.",
    defaultGrid: [128, 128],
    initMode: "sparse-binary",
    initDensity: 0.1,
    seed: 77,
    recommendedSteps: 45,
    ring: {
      innerMin: 1,
      innerMax: 4,
      outerMin: 5,
      outerMax: 10,
      outerWeight: -0.315,
      bandMin: 0.65, // melanin rim coupling strength
    },
  },
  {
    id: "young-micro-grain",
    name: "Young (1984) — Fine Micro-Grain (r=1 vs 2..3)",
    commit: "young-zoo",
    date: "2026-12-10",
    family: "young-1984",
    description:
      "Tightest multi-ring hex kernel (6 activators vs 30 inhibitors, w₂ = −0.22), producing crisp emerald snakeskin-scale stippling.",
    defaultGrid: [128, 128],
    initMode: "sparse-binary",
    initDensity: 0.18,
    seed: 11,
    recommendedSteps: 35,
    ring: {
      innerMin: 1,
      innerMax: 1,
      outerMin: 2,
      outerMax: 3,
      outerWeight: -0.22,
      activeColor: [136 / 255, 224 / 255, 132 / 255],
    },
  },
  {
    id: "young-coupled-waves",
    name: "Young (1984) — Coupled 2-Channel Waves (A ↔ B)",
    commit: "young-zoo",
    date: "2026-12-10",
    family: "young-coupled",
    description:
      "Asymmetric two-species coupling (A activates B while B inhibits A) breaks Young's static equilibrium into perpetually traveling cyan & magenta Turing waves.",
    defaultGrid: [128, 128],
    initMode: "coupled-random",
    initDensity: 0.22,
    seed: 31,
    recommendedSteps: 60,
    ring: {
      innerMin: 1,
      innerMax: 3,
      outerMin: 4,
      outerMax: 7,
      outerWeight: -0.14,
      bandMin: 0.52, // B inhibits A
      bandMax: 0.42, // A activates B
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
  {
    id: "lenia-orbium",
    name: "Hex-Orbium Ring Cells (Smooth Bell R=10)",
    commit: "lenia-zoo",
    date: "2026-12-10",
    family: "bell-lenia",
    description:
      "Wide smooth 1-ring radial Gaussian bell (R=10, w=0.25, μ=0.15, σ=0.018) sustaining solitary floating hexagonal ring organisms.",
    defaultGrid: [128, 128],
    initMode: "asym-blobs",
    seed: 11,
    recommendedSteps: 200,
    ring: {
      innerMin: 1,
      innerMax: 10,
      outerMin: 0,
      outerMax: 0,
      outerWeight: 0.25, // shell bell width w
      activeColor: [1.0, 0.0, 0.0], // shell peak weights beta
      bandMin: 0.15, // mu
      bandMax: 0.018, // sigma
      outputScale: 0.1, // dt
      shells: 1,
      palette: 1,
    },
  },
  {
    id: "lenia-mitotic",
    name: "Mitotic Hex Microbes (Sharp Bell R=10)",
    commit: "lenia-zoo",
    date: "2026-12-10",
    family: "bell-lenia",
    description:
      "Tightening the smooth radial shell width to w=0.15 (μ=0.15, σ=0.017) drives self-dividing mitotic dumbbells and splitting cellular chains.",
    defaultGrid: [128, 128],
    initMode: "gaussian-blobs",
    seed: 42,
    recommendedSteps: 180,
    ring: {
      innerMin: 1,
      innerMax: 10,
      outerMin: 0,
      outerMax: 0,
      outerWeight: 0.15,
      activeColor: [1.0, 0.0, 0.0],
      bandMin: 0.15,
      bandMax: 0.017,
      outputScale: 0.1,
      shells: 1,
      palette: 2,
    },
  },
  {
    id: "lenia-hydrogeminium",
    name: "Hydrogeminium Swarm (2-Ring Smooth Bell)",
    commit: "lenia-zoo",
    date: "2026-12-10",
    family: "bell-lenia",
    description:
      "Two-shell radial Gaussian kernel β=(0.5, 1.0) at R=10 (μ=0.18, σ=0.022) forming luminous jade organisms with drifting cytoplasm.",
    defaultGrid: [128, 128],
    initMode: "asym-blobs",
    seed: 19,
    recommendedSteps: 180,
    ring: {
      innerMin: 1,
      innerMax: 10,
      outerMin: 0,
      outerMax: 0,
      outerWeight: 0.15,
      activeColor: [0.5, 1.0, 0.0],
      bandMin: 0.18,
      bandMax: 0.022,
      outputScale: 0.1,
      shells: 2,
      palette: 3,
    },
  },
  {
    id: "lenia-geminium",
    name: "Geminium Medusae (3-Ring Smooth Bell)",
    commit: "lenia-zoo",
    date: "2026-12-10",
    family: "bell-lenia",
    description:
      "Three-shell radial Gaussian kernel β=(1.0, 0.5, 0.8) at R=10 (μ=0.22, σ=0.032) weaving multi-ring violet medusae and florets.",
    defaultGrid: [128, 128],
    initMode: "gaussian-blobs",
    seed: 42,
    recommendedSteps: 180,
    ring: {
      innerMin: 1,
      innerMax: 10,
      outerMin: 0,
      outerMax: 0,
      outerWeight: 0.15,
      activeColor: [1.0, 0.5, 0.8],
      bandMin: 0.22,
      bandMax: 0.032,
      outputScale: 0.1,
      shells: 3,
      palette: 4,
    },
  },
  {
    id: "lenia-coral",
    name: "Bioluminescent Coral (Hollow Ring 4..8)",
    commit: "lenia-zoo",
    date: "2026-12-10",
    family: "gaussian-lenia",
    description:
      "Pure hollow hex ring (in 4..8, w₂=0, μ=0.24, σ=0.028) self-organizing into smooth, undulating bioluminescent teal ribbons.",
    defaultGrid: [128, 128],
    initMode: "gaussian-blobs",
    seed: 42,
    recommendedSteps: 150,
    ring: {
      innerMin: 4,
      innerMax: 8,
      outerMin: 9,
      outerMax: 9,
      outerWeight: 0.0,
      bandMin: 0.24,
      bandMax: 0.028,
      outputScale: 0.12,
      palette: 2,
    },
  },
  {
    id: "lenia-ember",
    name: "Mexican-Hat Ember Foam (in 1..3 / out 4..8)",
    commit: "lenia-zoo",
    date: "2026-12-10",
    family: "gaussian-lenia",
    description:
      "Strong negative outer shell (w₂=−0.55, μ=0.13, σ=0.030) drives continuously boiling volcanic cellular foam.",
    defaultGrid: [128, 128],
    initMode: "gaussian-blobs",
    seed: 42,
    recommendedSteps: 140,
    ring: {
      innerMin: 1,
      innerMax: 3,
      outerMin: 4,
      outerMax: 8,
      outerWeight: -0.55,
      bandMin: 0.13,
      bandMax: 0.03,
      outputScale: 0.15,
      palette: 5,
    },
  },
  {
    id: "lenia-lace",
    name: "Double-Shell Amethyst Lace (w₂ = +0.45)",
    commit: "lenia-zoo",
    date: "2026-12-10",
    family: "gaussian-lenia",
    description:
      "Positive double-shell kernel (in 1..2, out 5..7, w₂=+0.45, μ=0.40, σ=0.050) forming intricate woven amethyst tessellations.",
    defaultGrid: [128, 128],
    initMode: "gaussian-blobs",
    seed: 42,
    recommendedSteps: 150,
    ring: {
      innerMin: 1,
      innerMax: 2,
      outerMin: 5,
      outerMax: 7,
      outerWeight: 0.45,
      bandMin: 0.4,
      bandMax: 0.05,
      outputScale: 0.12,
      palette: 4,
    },
  },
  {
    id: "lenia-cyclic-rgb",
    name: "3-Channel Cyclic Smooth Lenia (R → G → B)",
    commit: "lenia-zoo",
    date: "2026-12-10",
    family: "cyclic-lenia",
    description:
      "Three continuous channels coupled by a smooth radial bell (R=8) with cyclic predator–prey chasing (R → G → B → R), creating iridescent swimming blobs.",
    defaultGrid: [128, 128],
    initMode: "rgb-blobs",
    seed: 101,
    recommendedSteps: 160,
    ring: {
      innerMin: 1,
      innerMax: 8,
      outerMin: 0,
      outerMax: 0,
      outerWeight: 0.85, // cyclic chase coupling strength
      bandMin: 0.22, // mu
      bandMax: 0.055, // sigma
      outputScale: 0.11, // dt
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
  {
    id: "ishida-embryo-bloom",
    name: "Ishida (2020) — Hex Embryo Bloom (m=0.66)",
    commit: "ishida-zoo",
    date: "2026-12-10",
    family: "ishida-2020",
    description:
      "7-cell rosette seed at B=24, res=0.07, rem=0.008, m=0.66 budding symmetrically outward into a 6-fold embryonic snowflake labyrinth.",
    defaultGrid: [100, 100],
    initMode: "center-rosette",
    seed: 1,
    recommendedSteps: 55,
    ishida: {
      binSize: 24,
      residualRate: 0.07,
      removalRate: 0.008,
      initTokens: 10000,
      morphogenesis: 0.66,
      stochasticWalk: false,
      fgColor: [240 / 255, 248 / 255, 1.0],
      glowColor: [56 / 255, 138 / 255, 232 / 255],
    },
  },
  {
    id: "ishida-coral-mandala",
    name: "Ishida (2020) — Branching Coral Mandala (m=0.72)",
    commit: "ishida-zoo",
    date: "2026-12-10",
    family: "ishida-2020",
    description:
      "Raising the threshold from 0.66 to 0.72 breaks the 6-fold bloom into delicate aqua coral arms radiating from a center rosette.",
    defaultGrid: [100, 100],
    initMode: "center-rosette",
    seed: 1,
    recommendedSteps: 60,
    ishida: {
      binSize: 24,
      residualRate: 0.07,
      removalRate: 0.008,
      initTokens: 10000,
      morphogenesis: 0.72,
      stochasticWalk: false,
      fgColor: [132 / 255, 244 / 255, 232 / 255],
      glowColor: [26 / 255, 126 / 255, 152 / 255],
    },
  },
  {
    id: "ishida-bilateral-mitosis",
    name: "Ishida (2020) — Bilateral Mitosis (2×2 Seed)",
    commit: "ishida-zoo",
    date: "2026-12-10",
    family: "ishida-2020",
    description:
      "An asymmetric 2×2 seed at res=0.09, m=0.72 breaks 6-fold symmetry into bilateral warm-amber brain-coral lobes.",
    defaultGrid: [100, 100],
    initMode: "center-2x2",
    seed: 1,
    recommendedSteps: 55,
    ishida: {
      binSize: 24,
      residualRate: 0.09,
      removalRate: 0.008,
      initTokens: 10000,
      morphogenesis: 0.72,
      stochasticWalk: false,
      fgColor: [1.0, 198 / 255, 122 / 255],
      glowColor: [168 / 255, 72 / 255, 54 / 255],
    },
  },
  {
    id: "ishida-emerald-filigree",
    name: "Ishida (2020) — Compact Emerald Filigree (B=16)",
    commit: "ishida-zoo",
    date: "2026-12-10",
    family: "ishida-2020",
    description:
      "Shortening the token horizon to B=16 bins (15 hops, res=0.08, m=0.46) weaves a tight radiolarian-like emerald filigree from a 2×2 seed.",
    defaultGrid: [100, 100],
    initMode: "center-2x2",
    seed: 1,
    recommendedSteps: 58,
    ishida: {
      binSize: 16,
      residualRate: 0.08,
      removalRate: 0.008,
      initTokens: 10000,
      morphogenesis: 0.46,
      stochasticWalk: false,
      fgColor: [152 / 255, 242 / 255, 166 / 255],
      glowColor: [34 / 255, 132 / 255, 86 / 255],
    },
  },
  {
    id: "ishida-micro-maze",
    name: "Ishida (2020) — Fine Token Micro-Maze (B=12)",
    commit: "ishida-zoo",
    date: "2026-12-10",
    family: "ishida-2020",
    description:
      "Shortest diffusion range (11 hops, B=12, res=0.09, rem=0.003, m=0.48) producing crisp high-frequency violet micro-stippling.",
    defaultGrid: [100, 100],
    initMode: "sparse-binary",
    initDensity: 0.16,
    seed: 42,
    recommendedSteps: 35,
    ishida: {
      binSize: 12,
      residualRate: 0.09,
      removalRate: 0.003,
      initTokens: 10000,
      morphogenesis: 0.48,
      stochasticWalk: false,
      fgColor: [206 / 255, 168 / 255, 1.0],
      glowColor: [96 / 255, 48 / 255, 162 / 255],
    },
  },
  {
    id: "ishida-token-labyrinth",
    name: "Ishida (2020) — Token-Exchange Labyrinth (B=24)",
    commit: "ishida-zoo",
    date: "2026-12-10",
    family: "ishida-2020",
    description:
      "Classic Turing labyrinth (B=24, res=0.05, rem=0.006, m=0.48) emerging purely from local 1-hop neighbor token exchange.",
    defaultGrid: [100, 100],
    initMode: "sparse-binary",
    initDensity: 0.16,
    seed: 42,
    recommendedSteps: 35,
    ishida: {
      binSize: 24,
      residualRate: 0.05,
      removalRate: 0.006,
      initTokens: 10000,
      morphogenesis: 0.48,
      stochasticWalk: false,
      fgColor: [238 / 255, 244 / 255, 252 / 255],
      glowColor: [56 / 255, 108 / 255, 196 / 255],
    },
  },
  {
    id: "ishida-velvet-coral",
    name: "Ishida (2020) — Broad Velvet Coral (B=36)",
    commit: "ishida-zoo",
    date: "2026-12-10",
    family: "ishida-2020",
    description:
      "Extended 35-hop token horizon (B=36, res=0.04, rem=0.003, m=0.56) scales up the morphogen wavelength into broad rose-coral continents.",
    defaultGrid: [100, 100],
    initMode: "sparse-binary",
    initDensity: 0.16,
    seed: 42,
    recommendedSteps: 35,
    ishida: {
      binSize: 36,
      residualRate: 0.04,
      removalRate: 0.003,
      initTokens: 10000,
      morphogenesis: 0.56,
      stochasticWalk: false,
      fgColor: [252 / 255, 140 / 255, 166 / 255],
      glowColor: [138 / 255, 42 / 255, 92 / 255],
    },
  },
  {
    id: "ishida-token-pores",
    name: "Ishida (2020) — Inverted Token Pores (m=0.38)",
    commit: "ishida-zoo",
    date: "2026-12-10",
    family: "ishida-2020",
    description:
      "Lowering the morphogenesis ratio to m=0.38 flips the symmetry into dark pores carved through a glowing seafoam token sea.",
    defaultGrid: [100, 100],
    initMode: "sparse-binary",
    initDensity: 0.12,
    seed: 42,
    recommendedSteps: 35,
    ishida: {
      binSize: 24,
      residualRate: 0.05,
      removalRate: 0.006,
      initTokens: 10000,
      morphogenesis: 0.38,
      stochasticWalk: false,
      fgColor: [82 / 255, 224 / 255, 210 / 255],
      glowColor: [26 / 255, 98 / 255, 122 / 255],
    },
  },
  {
    id: "ishida-stochastic-amoeba",
    name: "Ishida (2020) — Stochastic-Walk Amoeba (ff31916)",
    commit: "ishida-zoo",
    date: "2026-12-10",
    family: "ishida-2020",
    description:
      "Original stochastic random-walk token diffusion (B=24, res=0.06, rem=0.008, m=0.56): noisy walks break crystal symmetry into organic golden clumps.",
    defaultGrid: [100, 100],
    initMode: "center-2x2",
    seed: 7,
    recommendedSteps: 42,
    ishida: {
      binSize: 24,
      residualRate: 0.06,
      removalRate: 0.008,
      initTokens: 10000,
      morphogenesis: 0.56,
      stochasticWalk: true,
      fgColor: [252 / 255, 214 / 255, 104 / 255],
      glowColor: [156 / 255, 86 / 255, 34 / 255],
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
