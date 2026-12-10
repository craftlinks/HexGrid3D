/**
 * Compact URL hash serialization so tweaked HexGrid3D parameter discoveries
 * can be bookmarked or shared in a single click.
 */

import { getPresetById, type ExperimentPreset } from "./presets";

export interface SharedConfig {
  presetId: string;
  gridDim: number;
  preset: ExperimentPreset;
}

export function encodeSharedConfig(cfg: SharedConfig): string {
  const payload = {
    id: cfg.presetId,
    g: cfg.gridDim,
    im: cfg.preset.initMode,
    d: cfg.preset.initDensity,
    s: cfg.preset.seed,
    c: cfg.preset.continuous,
    dc: cfg.preset.discrete,
    r: cfg.preset.ring,
    i: cfg.preset.ishida,
  };
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeSharedConfig(hash: string): SharedConfig | null {
  const clean = hash.replace(/^#/, "");
  const match = clean.match(/(?:^|&)cfg=([A-Za-z0-9_-]+)/);
  if (!match) return null;

  try {
    let b64 = match[1].replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4 !== 0) b64 += "=";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;

    if (typeof parsed.id !== "string") return null;
    const base = structuredClone(getPresetById(parsed.id));
    if (typeof parsed.im === "string") {
      base.initMode = parsed.im as ExperimentPreset["initMode"];
    }
    if (typeof parsed.d === "number") base.initDensity = parsed.d;
    if (typeof parsed.s === "number") base.seed = parsed.s;
    if (parsed.c && typeof parsed.c === "object") {
      base.continuous = { ...base.continuous!, ...(parsed.c as Record<string, number>) };
    }
    if (parsed.dc && typeof parsed.dc === "object") {
      base.discrete = { ...base.discrete, ...(parsed.dc as Record<string, number>) };
    }
    if (parsed.r && typeof parsed.r === "object") {
      base.ring = { ...base.ring!, ...(parsed.r as Record<string, unknown>) };
    }
    if (parsed.i && typeof parsed.i === "object") {
      base.ishida = { ...base.ishida!, ...(parsed.i as Record<string, unknown>) };
    }
    const gridDim = typeof parsed.g === "number" && parsed.g >= 32 && parsed.g <= 512 ? parsed.g : base.defaultGrid[0];
    return { presetId: base.id, gridDim, preset: base };
  } catch {
    return null;
  }
}
