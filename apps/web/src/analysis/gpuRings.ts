/**
 * KV rings on the GPU for the WebGPU session: zeroed storage buffers wrapped as
 * ORT tensors, and each step's rows copied into their slot with
 * copyBufferToBuffer on ORT's own device and queue (so after the run that made them).
 */

import type { DeviceRings } from '@autovj/core';

interface Buffer {
  destroy(): void;
}

interface CommandEncoder {
  copyBufferToBuffer(src: Buffer, srcOffset: number, dst: Buffer, dstOffset: number, size: number): void;
  finish(): unknown;
}

interface Device {
  createBuffer(desc: { size: number; usage: number }): Buffer;
  createCommandEncoder(): CommandEncoder;
  queue: { submit(buffers: unknown[]): void };
}

interface GpuTensor {
  readonly gpuBuffer: Buffer;
}

interface OrtWithGpu {
  Tensor: {
    fromGpuBuffer(buffer: Buffer, options: { dataType: 'float32'; dims: readonly number[]; dispose?: () => void }): unknown;
  };
}

/** GPUBufferUsage.COPY_SRC | COPY_DST | STORAGE, spelled out so this runs where the constants are not global. */
const USAGE = 0x0004 | 0x0008 | 0x0080;

export function gpuRings(ort: OrtWithGpu, device: Device): DeviceRings {
  let batch: CommandEncoder | null = null;
  return {
    create(dims) {
      // WebGPU zero-fills new buffers.
      const buffer = device.createBuffer({ size: dims.reduce((a, b) => a * b, 4), usage: USAGE });
      return ort.Tensor.fromGpuBuffer(buffer, { dataType: 'float32', dims, dispose: () => buffer.destroy() });
    },
    beginBatch() {
      batch = device.createCommandEncoder();
    },
    writeRows(ring, rows, slot, groups, frames, rowFloats) {
      const src = (rows as GpuTensor).gpuBuffer;
      const dst = (ring as GpuTensor).gpuBuffer;
      const bytes = rowFloats * 4;
      const encoder = batch ?? device.createCommandEncoder();
      for (let g = 0; g < groups; g++) encoder.copyBufferToBuffer(src, g * bytes, dst, (g * frames + slot) * bytes, bytes);
      if (!batch) device.queue.submit([encoder.finish()]);
    },
    endBatch() {
      if (!batch) return;
      const enc = batch;
      batch = null;
      device.queue.submit([enc.finish()]);
    },
  };
}
