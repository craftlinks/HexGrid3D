// Minimal WebGPU ambient declarations so the project builds cleanly offline
// without requiring external @webgpu/types installation.
interface GPUAdapter {
  requestDevice(descriptor?: Record<string, unknown>): Promise<GPUDevice>;
}

interface GPUDevice {
  limits: {
    maxTextureDimension2D: number;
    maxComputeWorkgroupStorageSize: number;
    maxComputeInvocationsPerWorkgroup: number;
  };
  queue: GPUQueue;
  lost: Promise<{ reason?: string; message: string }>;
  addEventListener?(type: string, listener: (ev: { error: { message: string } }) => void): void;
  createShaderModule(descriptor: { label?: string; code: string }): GPUShaderModule;
  createBuffer(descriptor: { label?: string; size: number; usage: number; mappedAtCreation?: boolean }): GPUBuffer;
  createComputePipeline(descriptor: Record<string, unknown>): GPUComputePipeline;
  createRenderPipeline(descriptor: Record<string, unknown>): GPURenderPipeline;
  createBindGroup(descriptor: Record<string, unknown>): GPUBindGroup;
  createCommandEncoder(descriptor?: { label?: string }): GPUCommandEncoder;
  destroy(): void;
}

interface GPUQueue {
  writeBuffer(buffer: GPUBuffer, bufferOffset: number, data: ArrayBufferView | ArrayBuffer, dataOffset?: number, size?: number): void;
  submit(commandBuffers: GPUCommandBuffer[]): void;
  onSubmittedWorkDone(): Promise<void>;
}

interface GPUShaderModule {
  getCompilationInfo?(): Promise<{
    messages: Array<{ type: string; lineNum: number; linePos: number; message: string }>;
  }>;
}
interface GPUBuffer {
  size: number;
  destroy(): void;
}
interface GPUComputePipeline {
  getBindGroupLayout(index: number): GPUBindGroupLayout;
}
interface GPURenderPipeline {
  getBindGroupLayout(index: number): GPUBindGroupLayout;
}
interface GPUBindGroupLayout {}
interface GPUBindGroup {}
interface GPUCommandBuffer {}
interface GPUTextureView {}
interface GPUTexture {
  createView(): GPUTextureView;
}
interface GPUCommandEncoder {
  beginComputePass(descriptor?: Record<string, unknown>): GPUComputePassEncoder;
  beginRenderPass(descriptor: Record<string, unknown>): GPURenderPassEncoder;
  copyBufferToBuffer(src: GPUBuffer, srcOffset: number, dst: GPUBuffer, dstOffset: number, size: number): void;
  clearBuffer(buffer: GPUBuffer, offset?: number, size?: number): void;
  finish(): GPUCommandBuffer;
}
interface GPUComputePassEncoder {
  setPipeline(pipeline: GPUComputePipeline): void;
  setBindGroup(index: number, bindGroup: GPUBindGroup): void;
  dispatchWorkgroups(x: number, y?: number, z?: number): void;
  end(): void;
}
interface GPURenderPassEncoder {
  setPipeline(pipeline: GPURenderPipeline): void;
  setBindGroup(index: number, bindGroup: GPUBindGroup): void;
  draw(vertexCount: number, instanceCount?: number, firstVertex?: number, firstInstance?: number): void;
  end(): void;
}
interface GPUCanvasContext {
  configure(config: { device: GPUDevice; format: string; alphaMode?: string }): void;
  getCurrentTexture(): GPUTexture;
}

declare const GPUBufferUsage: {
  MAP_READ: number;
  MAP_WRITE: number;
  COPY_SRC: number;
  COPY_DST: number;
  INDEX: number;
  VERTEX: number;
  UNIFORM: number;
  STORAGE: number;
  INDIRECT: number;
  QUERY_RESOLVE: number;
};

interface Navigator {
  gpu?: {
    requestAdapter(options?: Record<string, unknown>): Promise<GPUAdapter | null>;
    getPreferredCanvasFormat(): string;
  };
}
