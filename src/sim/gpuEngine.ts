/**
 * Refactored WebGPU HexGrid3D engine with:
 *   - 3-vertex fullscreen analytic hex renderer + GPU hover kernel/brush overlay
 *   - 16x16 shared-memory tiled CA / Young (1984) / Ring-Lenia / Gaussian-Lenia compute
 *   - Zero-atomic streaming-gather Ishida (2020) & isotropic hex diffusion compute
 *   - Direct interactive hex brush painting & clear onto GPU buffers
 */

import { axialDeltaToOffsetDelta, buildSpiralOffsets, wrap } from "../hex/coords";
import type { ExperimentPreset } from "../presets";
import {
  createInitialGrid,
  createRng,
  discreteActiveColor,
  isAlphaPackedPreset,
} from "./cpuEngine";

export interface ViewState {
  panX: number;
  panY: number;
  zoom: number;
  borderWidth: number;
  hoverCol: number;
  hoverRow: number;
  showKernelOverlay: boolean;
  showBrushFootprint: boolean;
  brushRadius: number;
}

const RULE_ID_MAP: Record<string, number> = {
  "first-ca": 0,
  "rgb-ca": 1,
  "continuous-ca": 2,
  "young-1984": 3,
  "ring-lenia": 4,
  "gaussian-lenia": 5,
  "hex-life-ca": 6,
  "hex-generations": 7,
  "hex-cyclic": 8,
  "hex-rgb-mandala": 9,
  "young-aniso": 10,
  "young-gradient": 11,
  "young-rosettes": 12,
  "young-coupled": 13,
  "bell-lenia": 14,
  "cyclic-lenia": 15,
};

export function getKernelRingBounds(preset: ExperimentPreset): {
  innerMin: number;
  innerMax: number;
  outerMin: number;
  outerMax: number;
} {
  if (preset.ring) {
    return {
      innerMin: preset.ring.innerMin,
      innerMax: preset.ring.innerMax,
      outerMin: preset.ring.outerMin,
      outerMax: preset.ring.outerMax,
    };
  }
  if (preset.family === "ishida-2020") {
    const half = Math.floor((preset.ishida?.binSize ?? 24) / 2);
    return { innerMin: 1, innerMax: Math.min(half, 10), outerMin: Math.min(half + 1, 10), outerMax: 0 };
  }
  // 1-ring CAs and pure diffusion
  return { innerMin: 1, innerMax: 1, outerMin: 0, outerMax: 0 };
}

export class GpuHexEngine {
  private device: GPUDevice;
  private context: GPUCanvasContext;
  private format: string;

  private renderPipeline: GPURenderPipeline;
  private caPipeline: GPUComputePipeline;
  private ishidaInitPipeline: GPUComputePipeline;
  private ishidaDiffusePipeline: GPUComputePipeline;
  private ishidaTransitionPipeline: GPUComputePipeline;
  private pureDiffusionPipeline: GPUComputePipeline;

  private renderUniformBuf: GPUBuffer;
  private simUniformBuf: GPUBuffer;
  private ishidaLowerUniformBuf: GPUBuffer;
  private ishidaUpperUniformBuf: GPUBuffer;

  private colorsA!: GPUBuffer;
  private colorsB!: GPUBuffer;
  private stateA!: GPUBuffer;
  private stateB!: GPUBuffer;
  private binA!: GPUBuffer;
  private binB!: GPUBuffer;
  private accumBuf!: GPUBuffer;

  private renderBG_A!: GPUBindGroup;
  private renderBG_B!: GPUBindGroup;
  private caBG_AB!: GPUBindGroup;
  private caBG_BA!: GPUBindGroup;

  private ishidaInitBG_A!: GPUBindGroup;
  private ishidaInitBG_B!: GPUBindGroup;
  private ishidaDiffLower_AB!: GPUBindGroup;
  private ishidaDiffLower_BA!: GPUBindGroup;
  private ishidaDiffUpper_AB!: GPUBindGroup;
  private ishidaDiffUpper_BA!: GPUBindGroup;
  private ishidaTrans_AB_binA!: GPUBindGroup;
  private ishidaTrans_AB_binB!: GPUBindGroup;
  private ishidaTrans_BA_binA!: GPUBindGroup;
  private ishidaTrans_BA_binB!: GPUBindGroup;
  private pureDiff_AB!: GPUBindGroup;
  private pureDiff_BA!: GPUBindGroup;

  width = 128;
  height = 128;
  preset!: ExperimentPreset;
  stepCount = 0;

  private activeSlot: 0 | 1 = 0;
  private paintRng = createRng(2026);
  private singleColorScratch = new Float32Array(4);
  private singleU32Scratch = new Uint32Array(1);
  private singleF32Scratch = new Float32Array(1);

  private constructor(
    device: GPUDevice,
    context: GPUCanvasContext,
    format: string,
    renderModule: GPUShaderModule,
    caModule: GPUShaderModule,
    ishidaModule: GPUShaderModule,
  ) {
    this.device = device;
    this.context = context;
    this.format = format;

    this.renderPipeline = device.createRenderPipeline({
      label: "hex_render_pipeline",
      layout: "auto",
      vertex: { module: renderModule, entryPoint: "vs" },
      fragment: {
        module: renderModule,
        entryPoint: "fs",
        targets: [{ format: this.format }],
      },
    });

    this.caPipeline = device.createComputePipeline({
      label: "hex_ca_pipeline",
      layout: "auto",
      compute: { module: caModule, entryPoint: "main" },
    });

    this.ishidaInitPipeline = device.createComputePipeline({
      label: "ishida_init_pipeline",
      layout: "auto",
      compute: { module: ishidaModule, entryPoint: "init_step" },
    });

    this.ishidaDiffusePipeline = device.createComputePipeline({
      label: "ishida_diffuse_pipeline",
      layout: "auto",
      compute: { module: ishidaModule, entryPoint: "diffuse_step" },
    });

    this.ishidaTransitionPipeline = device.createComputePipeline({
      label: "ishida_transition_pipeline",
      layout: "auto",
      compute: { module: ishidaModule, entryPoint: "transition_step" },
    });

    this.pureDiffusionPipeline = device.createComputePipeline({
      label: "pure_diffusion_pipeline",
      layout: "auto",
      compute: { module: ishidaModule, entryPoint: "pure_diffusion_step" },
    });

    this.renderUniformBuf = device.createBuffer({
      label: "render_uniforms",
      size: 64,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.simUniformBuf = device.createBuffer({
      label: "ca_sim_uniforms",
      size: 64,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.ishidaLowerUniformBuf = device.createBuffer({
      label: "ishida_lower_uniforms",
      size: 64,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.ishidaUpperUniformBuf = device.createBuffer({
      label: "ishida_upper_uniforms",
      size: 64,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }

  static async create(canvas: HTMLCanvasElement): Promise<GpuHexEngine> {
    if (!navigator.gpu) {
      throw new Error("WebGPU is not available in this browser.");
    }
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) {
      throw new Error("Could not acquire a WebGPU adapter.");
    }
    const device = await adapter.requestDevice();
    device.addEventListener?.("uncapturederror", (ev) => {
      console.error("[WebGPU uncapturederror]", ev.error.message);
    });
    const [renderCode, caCode, ishidaCode] = await Promise.all([
      fetch("./shaders/hex_render.wgsl").then((r) => r.text()),
      fetch("./shaders/hex_ca.wgsl").then((r) => r.text()),
      fetch("./shaders/ishida_gather.wgsl").then((r) => r.text()),
    ]);

    const renderModule = device.createShaderModule({ label: "hex_render", code: renderCode });
    const caModule = device.createShaderModule({ label: "hex_ca", code: caCode });
    const ishidaModule = device.createShaderModule({ label: "ishida_gather", code: ishidaCode });

    const checkMod = async (name: string, mod: GPUShaderModule): Promise<string[]> => {
      const info = await mod.getCompilationInfo?.();
      if (!info) return [];
      return info.messages
        .filter((m) => m.type === "error")
        .map((m) => `[WGSL ${name} L${m.lineNum}:${m.linePos}] ${m.message}`);
    };
    const errors = (
      await Promise.all([
        checkMod("hex_render", renderModule),
        checkMod("hex_ca", caModule),
        checkMod("ishida_gather", ishidaModule),
      ])
    ).flat();
    if (errors.length > 0) {
      for (const e of errors) console.error(e);
      throw new Error(errors.join(" | "));
    }

    // Acquire canvas WebGPU context only after shaders compile cleanly so
    // Canvas2D fallback remains usable if WebGPU initialization fails.
    const context = canvas.getContext("webgpu") as unknown as GPUCanvasContext | null;
    if (!context) {
      throw new Error("Could not create a WebGPU canvas context.");
    }
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: "opaque" });

    return new GpuHexEngine(device, context, format, renderModule, caModule, ishidaModule);
  }

  loadPreset(preset: ExperimentPreset, width?: number, height?: number, seed?: number): void {
    this.preset = structuredClone(preset);
    const nextW = width ?? preset.defaultGrid[0];
    const nextH = height ?? preset.defaultGrid[1];
    const safeH = nextH % 2 === 0 ? nextH : nextH + 1;

    const needsRealloc = !this.colorsA || nextW !== this.width || safeH !== this.height;
    this.width = nextW;
    this.height = safeH;

    if (needsRealloc) {
      this.allocateGridBuffers();
    }

    const init = createInitialGrid(this.preset, this.width, this.height, seed);
    this.device.queue.writeBuffer(this.colorsA, 0, init.colors);
    this.device.queue.writeBuffer(this.colorsB, 0, init.colors);
    this.device.queue.writeBuffer(this.stateA, 0, init.state);
    this.device.queue.writeBuffer(this.stateB, 0, init.state);
    this.device.queue.writeBuffer(this.binA, 0, init.tokens);
    this.device.queue.writeBuffer(this.binB, 0, init.tokens);

    this.activeSlot = 0;
    this.stepCount = 0;
    this.uploadSimUniforms();
  }

  clear(): void {
    const n = this.width * this.height;
    const defaultAlpha = isAlphaPackedPreset(this.preset) ? 0.0 : 1.0;
    const zerosColor = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) zerosColor[i * 4 + 3] = defaultAlpha;
    const zerosU32 = new Uint32Array(n);
    const zerosF32 = new Float32Array(n);

    this.device.queue.writeBuffer(this.colorsA, 0, zerosColor);
    this.device.queue.writeBuffer(this.colorsB, 0, zerosColor);
    this.device.queue.writeBuffer(this.stateA, 0, zerosU32);
    this.device.queue.writeBuffer(this.stateB, 0, zerosU32);
    this.device.queue.writeBuffer(this.binA, 0, zerosF32);
    this.device.queue.writeBuffer(this.binB, 0, zerosF32);
    this.activeSlot = 0;
    this.stepCount = 0;
  }

  /** Paint or erase a hex disk directly into the active GPU state/color buffers. */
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

    const colorTarget =
      this.preset.family === "ishida-2020" || this.preset.family === "atomic-diffusion"
        ? this.colorsA
        : this.activeSlot === 0
          ? this.colorsA
          : this.colorsB;
    const stateTarget = this.activeSlot === 0 ? this.stateA : this.stateB;
    const binTarget = this.activeSlot === 0 ? this.binA : this.binB;

    for (const { dq, dr } of offsets) {
      const [dx, dy] = axialDeltaToOffsetDelta(dq, dr, par);
      const nx = wrap(cx + dx, this.width);
      const ny = wrap(cy + dy, this.height);
      const idx = ny * this.width + nx;

      if (erase) {
        this.singleColorScratch[0] = 0;
        this.singleColorScratch[1] = 0;
        this.singleColorScratch[2] = 0;
        this.singleColorScratch[3] = isDiscrete ? 0 : 1;
        this.singleU32Scratch[0] = 0;
        this.singleF32Scratch[0] = 0;
      } else if (isDiscrete) {
        const s =
          this.preset.family === "hex-cyclic"
            ? Math.floor(this.paintRng() * Math.max(this.preset.discrete?.states ?? 8, 2))
            : 1;
        const col = discreteActiveColor(this.preset, s);
        this.singleColorScratch[0] = col[0];
        this.singleColorScratch[1] = col[1];
        this.singleColorScratch[2] = col[2];
        this.singleColorScratch[3] = s;
        this.singleU32Scratch[0] = s;
        this.singleF32Scratch[0] = initTok;
      } else {
        if (this.preset.family === "first-ca" || this.preset.family === "rgb-ca") {
          this.singleColorScratch[0] = 1.0;
          this.singleColorScratch[1] = 0.0;
          this.singleColorScratch[2] = 0.0;
        } else if (isRgbContinuous) {
          this.singleColorScratch[0] = 0.25 + this.paintRng() * 0.55;
          this.singleColorScratch[1] = 0.25 + this.paintRng() * 0.55;
          this.singleColorScratch[2] = 0.25 + this.paintRng() * 0.55;
        } else {
          this.singleColorScratch[0] = activeCol[0];
          this.singleColorScratch[1] = activeCol[1];
          this.singleColorScratch[2] = activeCol[2];
        }
        this.singleColorScratch[3] = 1;
        this.singleU32Scratch[0] = 1;
        this.singleF32Scratch[0] = initTok;
      }

      this.device.queue.writeBuffer(colorTarget, idx * 16, this.singleColorScratch);
      this.device.queue.writeBuffer(stateTarget, idx * 4, this.singleU32Scratch);
      this.device.queue.writeBuffer(binTarget, idx * 4, this.singleF32Scratch);
    }
  }

  /** Upload a full RGBA color buffer (used when CPU stochastic Ishida mode renders via GPU hex shader). */
  uploadColors(rgba: Float32Array): void {
    const target =
      this.preset.family === "ishida-2020" || this.preset.family === "atomic-diffusion"
        ? this.colorsA
        : this.activeSlot === 0
          ? this.colorsA
          : this.colorsB;
    this.device.queue.writeBuffer(target, 0, rgba);
  }

  private allocateGridBuffers(): void {
    this.colorsA?.destroy();
    this.colorsB?.destroy();
    this.stateA?.destroy();
    this.stateB?.destroy();
    this.binA?.destroy();
    this.binB?.destroy();
    this.accumBuf?.destroy();

    const n = this.width * this.height;
    const colorBytes = n * 16;
    const scalarBytes = n * 4;
    const accumBytes = n * 8;
    const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;

    this.colorsA = this.device.createBuffer({ label: "colors_A", size: colorBytes, usage });
    this.colorsB = this.device.createBuffer({ label: "colors_B", size: colorBytes, usage });
    this.stateA = this.device.createBuffer({ label: "state_A", size: scalarBytes, usage });
    this.stateB = this.device.createBuffer({ label: "state_B", size: scalarBytes, usage });
    this.binA = this.device.createBuffer({ label: "bin_A", size: scalarBytes, usage });
    this.binB = this.device.createBuffer({ label: "bin_B", size: scalarBytes, usage });
    this.accumBuf = this.device.createBuffer({ label: "ishida_accum", size: accumBytes, usage });

    const rLayout = this.renderPipeline.getBindGroupLayout(0);
    this.renderBG_A = this.device.createBindGroup({
      layout: rLayout,
      entries: [
        { binding: 0, resource: { buffer: this.renderUniformBuf } },
        { binding: 1, resource: { buffer: this.colorsA } },
      ],
    });
    this.renderBG_B = this.device.createBindGroup({
      layout: rLayout,
      entries: [
        { binding: 0, resource: { buffer: this.renderUniformBuf } },
        { binding: 1, resource: { buffer: this.colorsB } },
      ],
    });

    const caLayout = this.caPipeline.getBindGroupLayout(0);
    this.caBG_AB = this.device.createBindGroup({
      layout: caLayout,
      entries: [
        { binding: 0, resource: { buffer: this.simUniformBuf } },
        { binding: 1, resource: { buffer: this.colorsA } },
        { binding: 2, resource: { buffer: this.colorsB } },
      ],
    });
    this.caBG_BA = this.device.createBindGroup({
      layout: caLayout,
      entries: [
        { binding: 0, resource: { buffer: this.simUniformBuf } },
        { binding: 1, resource: { buffer: this.colorsB } },
        { binding: 2, resource: { buffer: this.colorsA } },
      ],
    });

    const initLayout = this.ishidaInitPipeline.getBindGroupLayout(0);
    this.ishidaInitBG_A = this.device.createBindGroup({
      layout: initLayout,
      entries: [
        { binding: 0, resource: { buffer: this.ishidaLowerUniformBuf } },
        { binding: 1, resource: { buffer: this.stateA } },
        { binding: 4, resource: { buffer: this.binA } },
        { binding: 5, resource: { buffer: this.accumBuf } },
      ],
    });
    this.ishidaInitBG_B = this.device.createBindGroup({
      layout: initLayout,
      entries: [
        { binding: 0, resource: { buffer: this.ishidaLowerUniformBuf } },
        { binding: 1, resource: { buffer: this.stateB } },
        { binding: 4, resource: { buffer: this.binA } },
        { binding: 5, resource: { buffer: this.accumBuf } },
      ],
    });

    const diffLayout = this.ishidaDiffusePipeline.getBindGroupLayout(0);
    const makeDiffBG = (uBuf: GPUBuffer, bIn: GPUBuffer, bOut: GPUBuffer) =>
      this.device.createBindGroup({
        layout: diffLayout,
        entries: [
          { binding: 0, resource: { buffer: uBuf } },
          { binding: 3, resource: { buffer: bIn } },
          { binding: 4, resource: { buffer: bOut } },
          { binding: 5, resource: { buffer: this.accumBuf } },
        ],
      });

    this.ishidaDiffLower_AB = makeDiffBG(this.ishidaLowerUniformBuf, this.binA, this.binB);
    this.ishidaDiffLower_BA = makeDiffBG(this.ishidaLowerUniformBuf, this.binB, this.binA);
    this.ishidaDiffUpper_AB = makeDiffBG(this.ishidaUpperUniformBuf, this.binA, this.binB);
    this.ishidaDiffUpper_BA = makeDiffBG(this.ishidaUpperUniformBuf, this.binB, this.binA);

    const transLayout = this.ishidaTransitionPipeline.getBindGroupLayout(0);
    const makeTransBG = (sIn: GPUBuffer, sOut: GPUBuffer, lastBin: GPUBuffer) =>
      this.device.createBindGroup({
        layout: transLayout,
        entries: [
          { binding: 0, resource: { buffer: this.ishidaUpperUniformBuf } },
          { binding: 1, resource: { buffer: sIn } },
          { binding: 2, resource: { buffer: sOut } },
          { binding: 3, resource: { buffer: lastBin } },
          { binding: 5, resource: { buffer: this.accumBuf } },
          { binding: 6, resource: { buffer: this.colorsA } },
        ],
      });

    this.ishidaTrans_AB_binA = makeTransBG(this.stateA, this.stateB, this.binA);
    this.ishidaTrans_AB_binB = makeTransBG(this.stateA, this.stateB, this.binB);
    this.ishidaTrans_BA_binA = makeTransBG(this.stateB, this.stateA, this.binA);
    this.ishidaTrans_BA_binB = makeTransBG(this.stateB, this.stateA, this.binB);

    const pureLayout = this.pureDiffusionPipeline.getBindGroupLayout(0);
    this.pureDiff_AB = this.device.createBindGroup({
      layout: pureLayout,
      entries: [
        { binding: 0, resource: { buffer: this.ishidaLowerUniformBuf } },
        { binding: 3, resource: { buffer: this.binA } },
        { binding: 4, resource: { buffer: this.binB } },
        { binding: 6, resource: { buffer: this.colorsA } },
      ],
    });
    this.pureDiff_BA = this.device.createBindGroup({
      layout: pureLayout,
      entries: [
        { binding: 0, resource: { buffer: this.ishidaLowerUniformBuf } },
        { binding: 3, resource: { buffer: this.binB } },
        { binding: 4, resource: { buffer: this.binA } },
        { binding: 6, resource: { buffer: this.colorsA } },
      ],
    });
  }

  uploadSimUniforms(): void {
    if (this.preset.family === "ishida-2020" || this.preset.family === "atomic-diffusion") {
      const p = this.preset.ishida ?? {
        binSize: 24,
        residualRate: 0.05,
        removalRate: 0.008,
        initTokens: 10000,
        morphogenesis: 0.6,
      };
      const fg = p.fgColor ?? [0.95, 0.97, 1.0];
      const glow = p.glowColor ?? [0.08, 0.16, 0.24];
      const writeIshida = (buf: GPUBuffer, isLower: number) => {
        const ab = new ArrayBuffer(64);
        const u32 = new Uint32Array(ab);
        const f32 = new Float32Array(ab);
        u32[0] = this.width;
        u32[1] = this.height;
        u32[2] = isLower;
        u32[3] = 0;
        f32[4] = p.residualRate;
        f32[5] = p.initTokens * p.removalRate;
        f32[6] = p.initTokens;
        f32[7] = p.morphogenesis;
        f32[8] = fg[0];
        f32[9] = fg[1];
        f32[10] = fg[2];
        f32[11] = 0;
        f32[12] = glow[0];
        f32[13] = glow[1];
        f32[14] = glow[2];
        f32[15] = 0;
        this.device.queue.writeBuffer(buf, 0, ab);
      };
      writeIshida(this.ishidaLowerUniformBuf, 1);
      writeIshida(this.ishidaUpperUniformBuf, 0);
      return;
    }

    const ring = this.preset.ring ?? {
      innerMin: 1,
      innerMax: 1,
      outerMin: 2,
      outerMax: 2,
      outerWeight: -1.0,
      activeColor: [1, 1, 1],
    };
    const [ar, ag, abColor] = ring.activeColor ?? [1, 1, 1];
    const cParams = this.preset.continuous ?? { bandMin: 2.0, bandMax: 3.8, divisor: 1.85 };

    let bandMin = ring.bandMin ?? 0.0;
    let bandMax = ring.bandMax ?? 1.0;
    let outputScale = ring.outputScale ?? 0.5;
    if (this.preset.family === "continuous-ca") {
      bandMin = cParams.bandMin;
      bandMax = cParams.bandMax;
      outputScale = 1 / Math.max(cParams.divisor, 0.05);
    } else if (this.preset.family === "gaussian-lenia") {
      bandMin = ring.bandMin ?? 0.18;
      bandMax = ring.bandMax ?? 0.06;
      outputScale = ring.outputScale ?? 0.15;
    }

    const dp = this.preset.discrete ?? {};
    let auxU0 = 0;
    if (this.preset.family === "hex-life-ca") {
      const bMask = (dp.birthMask ?? 2) & 0xff;
      const sMask = (dp.surviveMask ?? 127) & 0xff;
      const cMode = (dp.colorMode ?? 0) & 0xff;
      auxU0 = bMask | (sMask << 8) | (cMode << 16);
    } else if (this.preset.family === "hex-generations") {
      const bMask = (dp.birthMask ?? 4) & 0xff;
      const sMask = (dp.surviveMask ?? 2) & 0xff;
      const states = Math.max(dp.states ?? 3, 3) & 0xff;
      const cMode = (dp.colorMode ?? 0) & 0xff;
      auxU0 = (bMask | (sMask << 8) | (states << 16) | (cMode << 24)) >>> 0;
    } else if (this.preset.family === "hex-cyclic") {
      const kStates = Math.max(dp.states ?? 8, 2) & 0xff;
      const thresh = Math.max(dp.threshold ?? 1, 1) & 0xff;
      auxU0 = kStates | (thresh << 8);
    } else if (this.preset.family === "bell-lenia") {
      const shells = Math.max(ring.shells ?? 1, 1) & 0xff;
      const pal = Math.max(ring.palette ?? 1, 1) & 0xff;
      auxU0 = shells | (pal << 8);
    } else if (this.preset.family === "gaussian-lenia") {
      auxU0 = (ring.palette ?? 0) & 0xff;
    }

    const ab = new ArrayBuffer(64);
    const u32 = new Uint32Array(ab);
    const i32 = new Int32Array(ab);
    const f32 = new Float32Array(ab);
    u32[0] = this.width;
    u32[1] = this.height;
    u32[2] = RULE_ID_MAP[this.preset.family] ?? 0;
    i32[3] = ring.innerMin;
    i32[4] = ring.innerMax;
    i32[5] = ring.outerMin;
    i32[6] = ring.outerMax;
    f32[7] = ring.outerWeight;
    f32[8] = ar;
    f32[9] = ag;
    f32[10] = abColor;
    f32[11] = bandMin;
    f32[12] = bandMax;
    f32[13] = outputScale;
    u32[14] = auxU0;
    u32[15] = 0;
    this.device.queue.writeBuffer(this.simUniformBuf, 0, ab);
  }

  step(steps = 1): void {
    const wgX = Math.ceil(this.width / 16);
    const wgY = Math.ceil(this.height / 16);
    const encoder = this.device.createCommandEncoder({ label: "hex_step_encoder" });

    for (let s = 0; s < steps; s++) {
      if (this.preset.family === "ishida-2020") {
        const binSize = this.preset.ishida?.binSize ?? 24;
        const halfBins = Math.floor(binSize / 2);

        const pInit = encoder.beginComputePass();
        pInit.setPipeline(this.ishidaInitPipeline);
        pInit.setBindGroup(0, this.activeSlot === 0 ? this.ishidaInitBG_A : this.ishidaInitBG_B);
        pInit.dispatchWorkgroups(wgX, wgY);
        pInit.end();

        let curBinIsA = true;
        for (let t = 0; t < binSize - 1; t++) {
          const isLower = t < halfBins;
          const bg = isLower
            ? curBinIsA
              ? this.ishidaDiffLower_AB
              : this.ishidaDiffLower_BA
            : curBinIsA
              ? this.ishidaDiffUpper_AB
              : this.ishidaDiffUpper_BA;
          const pDiff = encoder.beginComputePass();
          pDiff.setPipeline(this.ishidaDiffusePipeline);
          pDiff.setBindGroup(0, bg);
          pDiff.dispatchWorkgroups(wgX, wgY);
          pDiff.end();
          curBinIsA = !curBinIsA;
        }

        const pTrans = encoder.beginComputePass();
        pTrans.setPipeline(this.ishidaTransitionPipeline);
        const transBG =
          this.activeSlot === 0
            ? curBinIsA
              ? this.ishidaTrans_AB_binA
              : this.ishidaTrans_AB_binB
            : curBinIsA
              ? this.ishidaTrans_BA_binA
              : this.ishidaTrans_BA_binB;
        pTrans.setBindGroup(0, transBG);
        pTrans.dispatchWorkgroups(wgX, wgY);
        pTrans.end();

        this.activeSlot = this.activeSlot === 0 ? 1 : 0;
      } else if (this.preset.family === "atomic-diffusion") {
        const pass = encoder.beginComputePass();
        pass.setPipeline(this.pureDiffusionPipeline);
        pass.setBindGroup(0, this.activeSlot === 0 ? this.pureDiff_AB : this.pureDiff_BA);
        pass.dispatchWorkgroups(wgX, wgY);
        pass.end();
        this.activeSlot = this.activeSlot === 0 ? 1 : 0;
      } else {
        const pass = encoder.beginComputePass();
        pass.setPipeline(this.caPipeline);
        pass.setBindGroup(0, this.activeSlot === 0 ? this.caBG_AB : this.caBG_BA);
        pass.dispatchWorkgroups(Math.ceil(this.width / 8), Math.ceil(this.height / 8));
        pass.end();
        this.activeSlot = this.activeSlot === 0 ? 1 : 0;
      }
      this.stepCount++;
    }

    this.device.queue.submit([encoder.finish()]);
  }

  render(canvasWidth: number, canvasHeight: number, view: ViewState): void {
    const k = getKernelRingBounds(this.preset);
    const flags = (view.showKernelOverlay ? 1 : 0) | (view.showBrushFootprint ? 2 : 0);

    const ab = new ArrayBuffer(64);
    const u32 = new Uint32Array(ab);
    const i32 = new Int32Array(ab);
    const f32 = new Float32Array(ab);
    u32[0] = this.width;
    u32[1] = this.height;
    f32[2] = canvasWidth;
    f32[3] = canvasHeight;
    f32[4] = view.panX;
    f32[5] = view.panY;
    f32[6] = view.zoom;
    f32[7] = view.borderWidth;
    i32[8] = view.hoverCol;
    i32[9] = view.hoverRow;
    i32[10] = k.innerMin;
    i32[11] = k.innerMax;
    i32[12] = k.outerMin;
    i32[13] = k.outerMax;
    i32[14] = view.brushRadius;
    u32[15] = flags;
    this.device.queue.writeBuffer(this.renderUniformBuf, 0, ab);

    const encoder = this.device.createCommandEncoder({ label: "hex_render_encoder" });
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          clearValue: [0.035, 0.04, 0.055, 1.0],
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });

    const useA =
      this.preset.family === "ishida-2020" ||
      this.preset.family === "atomic-diffusion" ||
      this.activeSlot === 0;

    pass.setPipeline(this.renderPipeline);
    pass.setBindGroup(0, useA ? this.renderBG_A : this.renderBG_B);
    pass.draw(3, 1);
    pass.end();

    this.device.queue.submit([encoder.finish()]);
  }
}
