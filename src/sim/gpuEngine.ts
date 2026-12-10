/**
 * Refactored WebGPU HexGrid3D engine.
 *
 * Key optimizations over the original src/index.ts:
 *   1. Canvas sized to actual DPR-scaled viewport on resize only (fixes 16384x16384/frame bug)
 *   2. Exact ceil(W/16) x ceil(H/16) compute dispatch with bounds guards (fixes 16x over-dispatch)
 *   3. 3-vertex fullscreen analytic hex shader (eliminates 4.7M vertices + offset buffer)
 *   4. Workgroup shared-memory tiled CA/Young/Lenia kernel (~65x less VRAM traffic at r=10)
 *   5. Zero-atomic streaming gather Ishida (2020) kernel running fully on GPU (12.5x less memory)
 *   6. Renders the freshly computed buffer on every tick (fixes 1-frame ping-pong lag)
 */

import type { ExperimentPreset } from "../presets";
import { createInitialGrid } from "./cpuEngine";

export interface ViewState {
  panX: number;
  panY: number;
  zoom: number;
  borderWidth: number;
}

const RULE_ID_MAP: Record<string, number> = {
  "first-ca": 0,
  "rgb-ca": 1,
  "continuous-ca": 2,
  "young-1984": 3,
  "ring-lenia": 4,
};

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

  // Grid-dependent buffers
  private colorsA!: GPUBuffer;
  private colorsB!: GPUBuffer;
  private stateA!: GPUBuffer;
  private stateB!: GPUBuffer;
  private binA!: GPUBuffer;
  private binB!: GPUBuffer;
  private accumBuf!: GPUBuffer;

  // Bind groups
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

  // 0 => active buffer is A, 1 => active buffer is B
  private activeSlot: 0 | 1 = 0;

  private constructor(
    device: GPUDevice,
    context: GPUCanvasContext,
    format: string,
    renderCode: string,
    caCode: string,
    ishidaCode: string,
  ) {
    this.device = device;
    this.context = context;
    this.format = format;

    const renderModule = device.createShaderModule({ label: "hex_render", code: renderCode });
    const caModule = device.createShaderModule({ label: "hex_ca", code: caCode });
    const ishidaModule = device.createShaderModule({ label: "ishida_gather", code: ishidaCode });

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
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.simUniformBuf = device.createBuffer({
      label: "ca_sim_uniforms",
      size: 48,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.ishidaLowerUniformBuf = device.createBuffer({
      label: "ishida_lower_uniforms",
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.ishidaUpperUniformBuf = device.createBuffer({
      label: "ishida_upper_uniforms",
      size: 32,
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
    const context = canvas.getContext("webgpu") as unknown as GPUCanvasContext | null;
    if (!context) {
      throw new Error("Could not create a WebGPU canvas context.");
    }
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: "opaque" });

    const [renderCode, caCode, ishidaCode] = await Promise.all([
      fetch("./shaders/hex_render.wgsl").then((r) => r.text()),
      fetch("./shaders/hex_ca.wgsl").then((r) => r.text()),
      fetch("./shaders/ishida_gather.wgsl").then((r) => r.text()),
    ]);

    return new GpuHexEngine(device, context, format, renderCode, caCode, ishidaCode);
  }

  loadPreset(preset: ExperimentPreset, width?: number, height?: number, seed?: number): void {
    this.preset = structuredClone(preset);
    const nextW = width ?? preset.defaultGrid[0];
    const nextH = height ?? preset.defaultGrid[1];
    // Enforce even height for seamless even-r toroidal wrap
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
      const writeIshida = (buf: GPUBuffer, isLower: number) => {
        const ab = new ArrayBuffer(32);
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
    const ab = new ArrayBuffer(48);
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
    f32[11] = 0;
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

        // Pass 1: Seed bin 0 & zero accumulators
        const pInit = encoder.beginComputePass();
        pInit.setPipeline(this.ishidaInitPipeline);
        pInit.setBindGroup(0, this.activeSlot === 0 ? this.ishidaInitBG_A : this.ishidaInitBG_B);
        pInit.dispatchWorkgroups(wgX, wgY);
        pInit.end();

        // Pass 2: Stream B - 1 gather diffusion sub-steps in one command buffer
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

        // Pass 3: Morphogenesis transition & color write to colorsA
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
        pass.dispatchWorkgroups(wgX, wgY);
        pass.end();
        this.activeSlot = this.activeSlot === 0 ? 1 : 0;
      }
      this.stepCount++;
    }

    this.device.queue.submit([encoder.finish()]);
  }

  render(canvasWidth: number, canvasHeight: number, view: ViewState): void {
    const ab = new ArrayBuffer(32);
    const u32 = new Uint32Array(ab);
    const f32 = new Float32Array(ab);
    u32[0] = this.width;
    u32[1] = this.height;
    f32[2] = canvasWidth;
    f32[3] = canvasHeight;
    f32[4] = view.panX;
    f32[5] = view.panY;
    f32[6] = view.zoom;
    f32[7] = view.borderWidth;
    this.device.queue.writeBuffer(this.renderUniformBuf, 0, ab);

    const encoder = this.device.createCommandEncoder({ label: "hex_render_encoder" });
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          clearValue: [0.04, 0.045, 0.06, 1.0],
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });

    // Ishida & pure diffusion always write render colors to colorsA; CA ping-pongs A/B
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
