# HexGrid3D — Living Computation on Hexagonal Grids

Isolated and refactored hexagonal-grid cellular automata and morphogenesis simulation suite, extracted from the original `craftlinks/HexGrid3D` commit history (`c7f6a0b`–`fb05e68`, Feb–Mar 2024).

> Original `main` (which later pivoted to continuous Particle Lenia and Particle Life) is preserved locally at git tag `archive/pre-isolation-main`.

## Quick Start

```bash
# Build browser bundle + shaders -> out/
bun run build

# Build and serve locally at http://localhost:4173
bun run dev

# Run unit tests (hex math, toroidal wrap, mass conservation, 6-fold symmetry)
bun test

# Run head-to-head CPU performance benchmarks vs original algorithms
bun run bench

# Replicate all 16 historical experiments headlessly -> runs/summary.json + runs/*.rgba
bun run replicate
```

## Recovered Experiments (All Selectable as Presets)

| Era | Commit | Preset ID | Model / Rule |
|---|---|---|---|
| Early Hex CA | `ee16673` | `first-ca` | 6-neighbor sum (`1→R, 2→G, 3→B`) hexagonal fractal rings |
| Early Hex CA | `e841288` | `rgb-ca` | Per-channel RGB neighbor transitions (6-fold mandala) |
| Early Hex CA | `5c27adc` | `continuous-ca` | Continuous RGB 6-neighbor band `(2.0, 3.8) → sum/1.85` |
| Young (1984) | `80ab788` | `young-1984-v1` | Activator `r=1..2`, inhibitor `r=3..6` (`w2=-0.15`), red labyrinth |
| Young (1984) | `6b3d7ed` | `young-1984-v2` | Activator `r=1..4`, inhibitor `r=5..10` (`w2=-0.24`), Turing spots |
| Young (1984) | `9d1579e` | `young-1984-v3` | Activator `r=1..4`, inhibitor `r=5..10` (`w2=-0.21`), Turing labyrinth |
| Hex Ring-Lenia | `3d63175` | `real-cool-ca` | Continuous RGB ring diff: `1..2` vs `3..5` (`w2=-0.9`) |
| Hex Ring-Lenia | `ebfe013` | `incredible-ca` | Tight 2-ring interference lattice: `1` vs `2` (`w2=-1.0`) |
| Hex Ring-Lenia | `1e7d68f` | `lenia-perhaps` | `1` vs `3..5` (`w2=-0.33`) |
| Hex Ring-Lenia | `6ca3ef1` | `another-cool-lenia` | `1` vs `3..6` (`w2=-0.10`) |
| Hex Ring-Lenia | `b4e5b1d` | `another-lenia` | Hollow inner `2` vs `4..5` (`w2=-1.10`) |
| Diffusion | `7c24486` | `atomic-diffusion` | Mass-conserving isotropic hex diffusion (ex-atomic scatter) |
| Ishida (2020) | `2d4f5e2` | `ishida-2020-default` | 24-bin token-diffusion morphogenesis (`res=0.05, rem=0.008, m=0.60`) |
| Ishida (2020) | `ff31916` | `ishida-2020-v1` | `res=0.04, rem=0.022, m=0.80` |
| Ishida (2020) | `455acd9` | `ishida-2020-v2` | `res=0.08, rem=0.006, m=0.90` |
| Ishida (2020) | `5979fc8` | `ishida-2020-v3` | `res=0.06, rem=0.008, m=0.20` |

## Key Performance & Correctness Improvements

1. **Fixed `16384×16384` per-frame canvas reallocation** → DPR-aware `ResizeObserver` sizing (~129× fewer shaded pixels, zero per-frame swapchain churn).
2. **Fixed 16× compute over-dispatch & out-of-bounds race writes** → exact `ceil(W/16) × ceil(H/16)` dispatch with post-barrier bounds guards.
3. **Eliminated 4.7M instanced hex vertices + offset storage buffer** → 3-vertex fullscreen analytic pointy-top hex renderer (`src/shaders/hex_render.wgsl`) with pan/zoom and optional SDF borders.
4. **Workgroup shared-memory tiling (`36×36` tile = 20.7 KB)** + single-pass axial `(dq, dr)` ring enumeration (`src/shaders/hex_ca.wgsl`) → reduces Young (1984) `r=1..10` global VRAM reads from 330 to ~5.06 per cell (~65×).
5. **Zero-atomic streaming-gather Ishida (2020)** (`src/shaders/ishida_gather.wgsl` & `src/sim/cpuEngine.ts`) → runs fully on GPU with 12.5× less memory per cell (16 B vs 200 B), fixes 6 original bugs (inner-loop `.fill(0)`, `subarray()` GC storm, residual-token neighbor leak, missing bin 11, `parity(y)` bug, broken end-of-tick reset), and achieves **24.5×–150× CPU speedup**.

## Layout

- `src/hex/coords.ts` — Even-r ↔ axial coordinate math, signed toroidal wrapping, parity offset tables
- `src/presets.ts` — Catalog of all 16 recovered experiments with commit provenance
- `src/shaders/hex_render.wgsl` — Fullscreen analytic pointy-top hex renderer
- `src/shaders/hex_ca.wgsl` — Workgroup-tiled unified CA / Young (1984) / Ring-Lenia compute shader
- `src/shaders/ishida_gather.wgsl` — Zero-atomic streaming-gather Ishida (2020) + hex diffusion shader
- `src/sim/gpuEngine.ts` — WebGPU simulation & rendering driver
- `src/sim/cpuEngine.ts` — Zero-allocation TypeScript reference engine (1:1 parity + Canvas2D fallback)
- `tests/hexgrid.test.ts` — Unit tests for coordinates, symmetry, conservation, and determinism
- `scripts/bench.ts` & `scripts/replicate.ts` — Benchmark and headless experiment replication scripts
