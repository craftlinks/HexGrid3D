import {
  axialDistance,
  offsetToAxial,
  SQRT3,
  uvToHexOffset,
} from "./hex/coords";
import {
  EXPERIMENT_PRESETS,
  getPresetById,
  type ExperimentPreset,
  type InitMode,
} from "./presets";
import { decodeSharedConfig, encodeSharedConfig } from "./share";
import { CpuHexEngine } from "./sim/cpuEngine";
import { getKernelRingBounds, GpuHexEngine, type ViewState } from "./sim/gpuEngine";

function renderCpuToCanvas(
  ctx: CanvasRenderingContext2D,
  engine: CpuHexEngine,
  view: ViewState,
): void {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  ctx.fillStyle = "#090b10";
  ctx.fillRect(0, 0, cw, ch);

  const gw = engine.width;
  const gh = engine.height;
  const worldW = (gw + 0.5) * SQRT3;
  const worldH = gh * 1.5 + 0.5;
  const scale =
    Math.max(worldW / Math.max(cw, 1), worldH / Math.max(ch, 1)) / Math.max(view.zoom, 0.05);
  const pxPerUnit = 1 / scale;
  const r = Math.max(pxPerUnit * (1 - view.borderWidth * 0.6), 0.9);

  const colors = engine.getColors();
  const k = getKernelRingBounds(engine.preset);
  const hasHover = view.hoverCol >= 0 && view.hoverRow >= 0;
  const hoverAx = hasHover ? offsetToAxial(view.hoverCol, view.hoverRow) : null;

  for (let y = 0; y < gh; y++) {
    const xShift = (y & 1) === 0 ? 0.5 : 0.0;
    const wy = y * 1.5 + 1.0;
    // Match WebGPU clip convention: wy increases upward -> screen y = ch * 0.5 - (wy - worldH*0.5 + panY) / scale
    const cy = ch * 0.5 - (wy - worldH * 0.5 + view.panY) * pxPerUnit;
    if (cy < -r * 2 || cy > ch + r * 2) continue;

    for (let x = 0; x < gw; x++) {
      const wx = (x + xShift + 0.5) * SQRT3;
      const cx = cw * 0.5 + (wx - worldW * 0.5 + view.panX) * pxPerUnit;
      if (cx < -r * 2 || cx > cw + r * 2) continue;

      const i4 = (y * gw + x) * 4;
      let cr = colors[i4];
      let cg = colors[i4 + 1];
      let cb = colors[i4 + 2];

      let overlayHit = false;
      if (hoverAx && (view.showKernelOverlay || view.showBrushFootprint)) {
        const ax = offsetToAxial(x, y);
        const dist = axialDistance(ax.q - hoverAx.q, ax.r - hoverAx.r);
        if (view.showKernelOverlay) {
          if (dist >= k.innerMin && dist <= k.innerMax && k.innerMax > 0) {
            cr = cr * 0.65 + 0.16 * 0.35;
            cg = cg * 0.65 + 0.94 * 0.35;
            cb = cb * 0.65 + 0.56 * 0.35;
            overlayHit = true;
          } else if (dist >= k.outerMin && dist <= k.outerMax && k.outerMax > 0) {
            cr = cr * 0.72 + 1.0 * 0.28;
            cg = cg * 0.72 + 0.44 * 0.28;
            cb = cb * 0.72 + 0.26 * 0.28;
            overlayHit = true;
          }
        }
        if (view.showBrushFootprint && dist <= view.brushRadius) {
          cr = cr * 0.75 + 0.3 * 0.25;
          cg = cg * 0.75 + 0.86 * 0.25;
          cb = cb * 0.75 + 1.0 * 0.25;
          overlayHit = true;
        }
        if (dist === 0) {
          cr = 1;
          cg = 1;
          cb = 1;
          overlayHit = true;
        }
      }

      if (!overlayHit && cr <= 0.004 && cg <= 0.004 && cb <= 0.004) continue;

      ctx.fillStyle = `rgb(${Math.round(Math.min(cr, 1) * 255)},${Math.round(Math.min(cg, 1) * 255)},${Math.round(Math.min(cb, 1) * 255)})`;
      ctx.beginPath();
      for (let v = 0; v < 6; v++) {
        const ang = (Math.PI / 3) * (v + 0.5);
        const vx = cx + r * Math.cos(ang);
        const vy = cy + r * Math.sin(ang);
        if (v === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
      }
      ctx.closePath();
      ctx.fill();
    }
  }
}

const PRESET_GROUPS: { label: string; families: string[] }[] = [
  { label: "Phase 2A · Early Hex Cellular Automata", families: ["first-ca", "rgb-ca", "continuous-ca"] },
  {
    label: "1-Ring Hex CA Zoo · 10 Variations",
    families: ["hex-life-ca", "hex-generations", "hex-cyclic", "hex-rgb-mandala"],
  },
  {
    label: "Phase 2B · Young (1984) Morphogenesis",
    families: ["young-1984", "young-aniso", "young-gradient", "young-rosettes", "young-coupled"],
  },
  {
    label: "Phase 2C · Hex Ring-Lenia & Smooth Lenia",
    families: ["ring-lenia", "gaussian-lenia", "bell-lenia", "cyclic-lenia"],
  },
  { label: "Phase 3 · Ishida (2020) & Hex Diffusion", families: ["ishida-2020", "atomic-diffusion"] },
];

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById("hex-canvas") as HTMLCanvasElement;
  const badgeEl = document.getElementById("backend-badge") as HTMLElement;
  const presetSelect = document.getElementById("preset-select") as HTMLSelectElement;
  const gridSelect = document.getElementById("grid-select") as HTMLSelectElement;
  const initSelect = document.getElementById("init-select") as HTMLSelectElement;
  const speedSlider = document.getElementById("speed-slider") as HTMLInputElement;
  const speedVal = document.getElementById("speed-val") as HTMLElement;
  const brushSlider = document.getElementById("brush-slider") as HTMLInputElement;
  const brushVal = document.getElementById("brush-val") as HTMLElement;
  const toolPaintBtn = document.getElementById("tool-paint") as HTMLButtonElement;
  const toolPanBtn = document.getElementById("tool-pan") as HTMLButtonElement;
  const kernelToggle = document.getElementById("kernel-toggle") as HTMLInputElement;
  const borderToggle = document.getElementById("border-toggle") as HTMLInputElement;
  const playBtn = document.getElementById("play-btn") as HTMLButtonElement;
  const stepBtn = document.getElementById("step-btn") as HTMLButtonElement;
  const resetBtn = document.getElementById("reset-btn") as HTMLButtonElement;
  const clearBtn = document.getElementById("clear-btn") as HTMLButtonElement;
  const randomizeBtn = document.getElementById("randomize-btn") as HTMLButtonElement;
  const shareBtn = document.getElementById("share-btn") as HTMLButtonElement;
  const exportBtn = document.getElementById("export-btn") as HTMLButtonElement;
  const toastEl = document.getElementById("toast") as HTMLElement;
  const descEl = document.getElementById("preset-desc") as HTMLElement;
  const hudStatsEl = document.getElementById("hud-stats") as HTMLElement;
  const hudHoverEl = document.getElementById("hud-hover") as HTMLElement;
  const paramsContainer = document.getElementById("dynamic-params") as HTMLElement;

  // Populate grouped presets
  for (const group of PRESET_GROUPS) {
    const og = document.createElement("optgroup");
    og.label = group.label;
    for (const p of EXPERIMENT_PRESETS) {
      if (!group.families.includes(p.family)) continue;
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent =
        p.commit === "ca-zoo" ||
        p.commit === "young-zoo" ||
        p.commit === "lenia-zoo" ||
        p.commit === "ishida-zoo"
          ? p.name
          : `[${p.commit}] ${p.name}`;
      og.appendChild(opt);
    }
    presetSelect.appendChild(og);
  }

  let gpuEngine: GpuHexEngine | null = null;
  let cpuEngine: CpuHexEngine | null = null;
  let ctx2d: CanvasRenderingContext2D | null = null;
  let backend = "WebGPU";

  try {
    gpuEngine = await GpuHexEngine.create(canvas);
  } catch (err) {
    console.warn("WebGPU unavailable, falling back to Canvas2D CPU engine:", err);
    backend = "CPU Canvas2D";
    badgeEl.textContent = "CPU Fallback";
    badgeEl.classList.add("fallback");
    ctx2d = canvas.getContext("2d");
  }

  const view: ViewState = {
    panX: 0,
    panY: 0,
    zoom: 1.0,
    borderWidth: 0.05,
    hoverCol: -1,
    hoverRow: -1,
    showKernelOverlay: true,
    showBrushFootprint: true,
    brushRadius: 1,
  };

  let running = true;
  let stepsPerSecond = 20;
  let toolMode: "paint" | "pan" = "paint";

  // Restore from URL hash (#cfg=...) or ?preset=<id>, else start on Young (1984) Labyrinth
  const shared = decodeSharedConfig(window.location.hash);
  const queryPresetId = new URLSearchParams(window.location.search).get("preset");
  let initialPresetId = "young-1984-v3";
  if (queryPresetId && EXPERIMENT_PRESETS.some((p) => p.id === queryPresetId)) {
    initialPresetId = queryPresetId;
  }
  let currentPreset: ExperimentPreset = shared
    ? shared.preset
    : structuredClone(getPresetById(initialPresetId));
  let gridDim = shared ? shared.gridDim : currentPreset.defaultGrid[0];
  presetSelect.value = currentPreset.id;
  gridSelect.value = String(gridDim);
  initSelect.value = currentPreset.initMode;

  const isCpuStochasticIshida = () =>
    currentPreset.family === "ishida-2020" && Boolean(currentPreset.ishida?.stochasticWalk);

  let toastTimer: number | null = null;
  const showToast = (msg: string) => {
    toastEl.textContent = msg;
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.textContent = "";
    }, 2400);
  };

  const viewportEl = canvas.parentElement ?? document.body;
  const updateCanvasSize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = viewportEl.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  };
  new ResizeObserver(updateCanvasSize).observe(viewportEl);
  updateCanvasSize();

  const syncUniforms = () => {
    if (gpuEngine) {
      gpuEngine.preset = structuredClone(currentPreset);
      gpuEngine.uploadSimUniforms();
    }
    if (cpuEngine) {
      cpuEngine.preset = structuredClone(currentPreset);
    }
  };

  const loadCurrentPreset = (resetView = false) => {
    descEl.textContent =
      currentPreset.commit === "ca-zoo"
        ? `1-ring 6-neighbor CA — ${currentPreset.description}`
        : currentPreset.commit === "young-zoo"
          ? `Young (1984) variation — ${currentPreset.description}`
          : currentPreset.commit === "lenia-zoo"
            ? `Hex-Lenia scan discovery — ${currentPreset.description}`
            : currentPreset.commit === "ishida-zoo"
              ? `Ishida (2020) scan discovery — ${currentPreset.description}`
              : `${currentPreset.date} · commit ${currentPreset.commit} — ${currentPreset.description}`;
    initSelect.value = currentPreset.initMode;
    gridSelect.value = String(gridDim);

    if (resetView) {
      view.panX = 0;
      view.panY = 0;
      view.zoom = 1.0;
    }

    if (gpuEngine) {
      gpuEngine.loadPreset(currentPreset, gridDim, gridDim);
    }
    if (!gpuEngine || isCpuStochasticIshida()) {
      cpuEngine = new CpuHexEngine(currentPreset, gridDim, gridDim);
      if (gpuEngine && isCpuStochasticIshida()) {
        gpuEngine.uploadColors(cpuEngine.getColors());
      }
    } else {
      cpuEngine = null;
    }
    renderParamControls();
  };

  const renderParamControls = () => {
    paramsContainer.innerHTML = "";

    const addSlider = (
      label: string,
      min: number,
      max: number,
      step: number,
      value: number,
      onChange: (v: number) => void,
    ) => {
      const decimals = step < 0.005 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
      const row = document.createElement("label");
      row.className = "param-row";
      const header = document.createElement("span");
      const valStrong = document.createElement("strong");
      valStrong.textContent = value.toFixed(decimals);
      header.append(`${label}: `, valStrong);
      const input = document.createElement("input");
      input.type = "range";
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(value);
      input.oninput = () => {
        const v = Number(input.value);
        valStrong.textContent = v.toFixed(decimals);
        onChange(v);
        syncUniforms();
      };
      row.append(header, input);
      paramsContainer.appendChild(row);
    };

    const addToggle = (label: string, checked: boolean, onChange: (c: boolean) => void) => {
      const row = document.createElement("label");
      row.className = "checkbox";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = checked;
      input.onchange = () => onChange(input.checked);
      const span = document.createElement("span");
      span.textContent = label;
      row.append(input, span);
      paramsContainer.appendChild(row);
    };

    const addBitmaskRow = (
      label: string,
      mask: number,
      onChange: (nextMask: number) => void,
    ) => {
      const wrapEl = document.createElement("div");
      wrapEl.className = "bitmask-row";
      const lbl = document.createElement("span");
      lbl.className = "bitmask-label";
      lbl.textContent = label;
      const pills = document.createElement("div");
      pills.className = "bitmask-pills";
      let cur = mask;
      for (let k = 0; k <= 6; k++) {
        const bit = 1 << k;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "bit-pill" + ((cur & bit) !== 0 ? " active" : "");
        btn.textContent = String(k);
        btn.onclick = () => {
          cur ^= bit;
          btn.classList.toggle("active", (cur & bit) !== 0);
          onChange(cur);
          syncUniforms();
        };
        pills.appendChild(btn);
      }
      wrapEl.append(lbl, pills);
      paramsContainer.appendChild(wrapEl);
    };

    // Init density slider for sparse initializations
    if (
      currentPreset.initMode === "sparse-binary" ||
      currentPreset.initMode === "sparse-rgb" ||
      currentPreset.initMode === "center-patch" ||
      currentPreset.initMode === "coupled-random"
    ) {
      addSlider("Init Density", 0.005, 0.6, 0.005, currentPreset.initDensity ?? 0.05, (v) => {
        currentPreset.initDensity = v;
      });
    }

    if (currentPreset.family === "hex-life-ca") {
      const dp = (currentPreset.discrete ??= { birthMask: 2, surviveMask: 127, colorMode: 0 });
      addBitmaskRow("Birth (B)", dp.birthMask ?? 2, (m) => (dp.birthMask = m));
      addBitmaskRow("Survive (S)", dp.surviveMask ?? 127, (m) => (dp.surviveMask = m));
    }

    if (currentPreset.family === "hex-generations") {
      const dp = (currentPreset.discrete ??= { birthMask: 4, surviveMask: 2, states: 3, colorMode: 0 });
      addBitmaskRow("Birth (B)", dp.birthMask ?? 4, (m) => (dp.birthMask = m));
      addBitmaskRow("Survive (S)", dp.surviveMask ?? 2, (m) => (dp.surviveMask = m));
      addSlider("Refractory States (C)", 3, 8, 1, dp.states ?? 3, (v) => (dp.states = Math.round(v)));
    }

    if (currentPreset.family === "hex-cyclic") {
      const dp = (currentPreset.discrete ??= { states: 8, threshold: 1 });
      addSlider("Phase States (K)", 3, 16, 1, dp.states ?? 8, (v) => {
        dp.states = Math.round(v);
        loadCurrentPreset(false);
      });
      addSlider("Threshold (T)", 1, 4, 1, dp.threshold ?? 1, (v) => (dp.threshold = Math.round(v)));
    }

    if (currentPreset.family === "continuous-ca") {
      const c = (currentPreset.continuous ??= { bandMin: 2.0, bandMax: 3.8, divisor: 1.85 });
      addSlider("Band Min", 0.2, 4.0, 0.05, c.bandMin, (v) => (c.bandMin = v));
      addSlider("Band Max", 1.0, 6.0, 0.05, c.bandMax, (v) => (c.bandMax = v));
      addSlider("Divisor", 0.5, 4.0, 0.05, c.divisor, (v) => (c.divisor = v));
    }

    if (currentPreset.ring) {
      const r = currentPreset.ring;
      if (currentPreset.family === "bell-lenia") {
        addSlider("Kernel Radius (R)", 4, 10, 1, r.innerMax, (v) => (r.innerMax = Math.round(v)));
        addSlider("Shell Width (w)", 0.08, 0.35, 0.01, r.outerWeight, (v) => (r.outerWeight = v));
        addSlider("Growth Mean (μ)", 0.08, 0.35, 0.002, r.bandMin ?? 0.15, (v) => (r.bandMin = v));
        addSlider("Growth Width (σ)", 0.008, 0.06, 0.001, r.bandMax ?? 0.018, (v) => (r.bandMax = v));
        addSlider("Time Step (dt)", 0.02, 0.25, 0.01, r.outputScale ?? 0.1, (v) => (r.outputScale = v));
      } else if (currentPreset.family === "cyclic-lenia") {
        addSlider("Kernel Radius (R)", 4, 10, 1, r.innerMax, (v) => (r.innerMax = Math.round(v)));
        addSlider("Chase Strength", 0.0, 1.5, 0.05, r.outerWeight, (v) => (r.outerWeight = v));
        addSlider("Growth Mean (μ)", 0.08, 0.4, 0.005, r.bandMin ?? 0.22, (v) => (r.bandMin = v));
        addSlider("Growth Width (σ)", 0.015, 0.12, 0.005, r.bandMax ?? 0.055, (v) => (r.bandMax = v));
        addSlider("Time Step (dt)", 0.02, 0.25, 0.01, r.outputScale ?? 0.11, (v) => (r.outputScale = v));
      } else {
        addSlider("Inner Ring Min", 1, 8, 1, r.innerMin, (v) => {
          r.innerMin = Math.min(v, r.innerMax);
        });
        addSlider("Inner Ring Max", 1, 9, 1, r.innerMax, (v) => {
          r.innerMax = Math.max(v, r.innerMin);
        });
        addSlider("Outer Ring Min", 1, 10, 1, r.outerMin, (v) => {
          r.outerMin = Math.min(v, r.outerMax);
        });
        addSlider("Outer Ring Max", 1, 10, 1, r.outerMax, (v) => {
          r.outerMax = Math.max(v, r.outerMin);
        });
        addSlider("Outer Weight (w2)", -2.0, 1.0, 0.01, r.outerWeight, (v) => {
          r.outerWeight = v;
        });

        if (currentPreset.family === "young-aniso") {
          addSlider("Anisotropy (Aspect)", 1.0, 3.0, 0.05, r.bandMin ?? 2.1, (v) => (r.bandMin = v));
          addSlider("Stripe Angle (deg)", 0, 180, 5, Math.round(((r.bandMax ?? 0) * 180) / Math.PI), (v) => {
            r.bandMax = (v * Math.PI) / 180;
          });
        } else if (currentPreset.family === "young-gradient") {
          addSlider("Left w2", -0.45, -0.08, 0.005, r.bandMin ?? -0.32, (v) => (r.bandMin = v));
          addSlider("Right w2", -0.45, -0.08, 0.005, r.bandMax ?? -0.155, (v) => (r.bandMax = v));
        } else if (currentPreset.family === "young-rosettes") {
          addSlider("Melanin Rim Strength", 0.2, 1.2, 0.05, r.bandMin ?? 0.65, (v) => (r.bandMin = v));
        } else if (currentPreset.family === "young-coupled") {
          addSlider("Inhibit (B → A)", 0.1, 1.0, 0.02, r.bandMin ?? 0.52, (v) => (r.bandMin = v));
          addSlider("Activate (A → B)", 0.1, 1.0, 0.02, r.bandMax ?? 0.42, (v) => (r.bandMax = v));
        }

        if (currentPreset.family === "ring-lenia" || currentPreset.family === "gaussian-lenia") {
          const isGauss = currentPreset.family === "gaussian-lenia";
          addToggle("Smooth Gaussian Growth (Hex-Lenia)", isGauss, (checked) => {
            currentPreset.family = checked ? "gaussian-lenia" : "ring-lenia";
            if (checked) {
              r.bandMin = 0.18;
              r.bandMax = 0.06;
              r.outputScale = 0.15;
            } else {
              r.bandMin = 0.0;
              r.bandMax = 1.0;
              r.outputScale = 0.5;
            }
            syncUniforms();
            renderParamControls();
          });

          if (isGauss) {
            addSlider("Growth Mean (μ)", 0.02, 0.6, 0.005, r.bandMin ?? 0.18, (v) => (r.bandMin = v));
            addSlider("Growth Width (σ)", 0.01, 0.25, 0.005, r.bandMax ?? 0.06, (v) => (r.bandMax = v));
            addSlider("Time Step (dt)", 0.02, 0.5, 0.01, r.outputScale ?? 0.15, (v) => (r.outputScale = v));
          } else {
            addSlider("Alive Band Min", -0.5, 1.0, 0.02, r.bandMin ?? 0.0, (v) => (r.bandMin = v));
            addSlider("Alive Band Max", 0.2, 3.0, 0.05, r.bandMax ?? 1.0, (v) => (r.bandMax = v));
            addSlider("Output Scale", 0.1, 1.5, 0.05, r.outputScale ?? 0.5, (v) => (r.outputScale = v));
          }
        }
      }
    }

    if (currentPreset.ishida) {
      const ip = currentPreset.ishida;
      addSlider("Morphogenesis (m)", 0.05, 0.95, 0.01, ip.morphogenesis, (v) => (ip.morphogenesis = v));
      addSlider("Residual Rate", 0.01, 0.2, 0.005, ip.residualRate, (v) => (ip.residualRate = v));
      addSlider("Removal Rate", 0.001, 0.04, 0.001, ip.removalRate, (v) => (ip.removalRate = v));
      addSlider("Histogram Bins", 8, 48, 2, ip.binSize, (v) => (ip.binSize = Math.round(v / 2) * 2));
      addToggle(
        "Original Stochastic Walk (ff31916 / 455acd9 mode)",
        Boolean(ip.stochasticWalk),
        (checked) => {
          ip.stochasticWalk = checked;
          loadCurrentPreset(false);
        },
      );
    }

    if (paramsContainer.children.length === 0) {
      const note = document.createElement("p");
      note.className = "empty-note";
      note.textContent = "Fixed 6-neighbor rule. Use Brush or Clear to draw custom seeds.";
      paramsContainer.appendChild(note);
    }
  };

  // UI event wiring
  presetSelect.onchange = () => {
    currentPreset = structuredClone(getPresetById(presetSelect.value));
    gridDim = currentPreset.defaultGrid[0];
    loadCurrentPreset(true);
  };

  gridSelect.onchange = () => {
    gridDim = Number(gridSelect.value);
    loadCurrentPreset(false);
  };

  initSelect.onchange = () => {
    currentPreset.initMode = initSelect.value as InitMode;
    loadCurrentPreset(false);
  };

  speedSlider.oninput = () => {
    stepsPerSecond = Number(speedSlider.value);
    speedVal.textContent = `${stepsPerSecond} Hz`;
  };

  brushSlider.oninput = () => {
    view.brushRadius = Number(brushSlider.value);
    brushVal.textContent = view.brushRadius === 0 ? "1 cell" : `${view.brushRadius} ring${view.brushRadius > 1 ? "s" : ""}`;
  };

  const setToolMode = (mode: "paint" | "pan") => {
    toolMode = mode;
    view.showBrushFootprint = mode === "paint";
    toolPaintBtn.classList.toggle("active", mode === "paint");
    toolPanBtn.classList.toggle("active", mode === "pan");
    canvas.classList.toggle("pan-mode", mode === "pan");
  };
  toolPaintBtn.onclick = () => setToolMode("paint");
  toolPanBtn.onclick = () => setToolMode("pan");

  kernelToggle.onchange = () => {
    view.showKernelOverlay = kernelToggle.checked;
  };
  borderToggle.onchange = () => {
    view.borderWidth = borderToggle.checked ? 0.05 : 0.0;
  };

  const togglePlay = () => {
    running = !running;
    playBtn.textContent = running ? "Pause" : "Play";
  };

  const stepOnce = () => {
    running = false;
    playBtn.textContent = "Play";
    if (isCpuStochasticIshida() && cpuEngine) {
      cpuEngine.step();
      gpuEngine?.uploadColors(cpuEngine.getColors());
    } else if (gpuEngine) {
      gpuEngine.step(1);
    } else {
      cpuEngine?.step();
    }
  };

  playBtn.onclick = togglePlay;
  stepBtn.onclick = stepOnce;
  resetBtn.onclick = () => loadCurrentPreset(false);
  clearBtn.onclick = () => {
    gpuEngine?.clear();
    cpuEngine?.clear();
    showToast("Grid cleared — paint seeds with left-click!");
  };

  randomizeBtn.onclick = () => {
    if (currentPreset.ring) {
      const r = currentPreset.ring;
      if (currentPreset.family === "young-1984") {
        r.innerMin = 1;
        r.innerMax = 1 + Math.floor(Math.random() * 4);
        r.outerMin = r.innerMax + 1;
        r.outerMax = Math.min(10, r.outerMin + 2 + Math.floor(Math.random() * 4));
        r.outerWeight = Number((-0.08 - Math.random() * 0.28).toFixed(2));
      } else if (currentPreset.family === "gaussian-lenia") {
        r.outerWeight = Number((-0.1 - Math.random() * 0.5).toFixed(2));
        r.bandMin = Number((0.1 + Math.random() * 0.22).toFixed(3));
        r.bandMax = Number((0.03 + Math.random() * 0.07).toFixed(3));
      } else {
        r.innerMin = 1 + Math.floor(Math.random() * 2);
        r.innerMax = r.innerMin + Math.floor(Math.random() * 2);
        r.outerMin = r.innerMax + 1;
        r.outerMax = Math.min(8, r.outerMin + 1 + Math.floor(Math.random() * 3));
        r.outerWeight = Number((-0.15 - Math.random() * 1.15).toFixed(2));
      }
      loadCurrentPreset(false);
      showToast("Randomized ring parameters!");
    } else if (currentPreset.ishida) {
      const ip = currentPreset.ishida;
      ip.morphogenesis = Number((0.25 + Math.random() * 0.5).toFixed(2));
      ip.residualRate = Number((0.03 + Math.random() * 0.08).toFixed(3));
      ip.removalRate = Number((0.004 + Math.random() * 0.012).toFixed(3));
      loadCurrentPreset(false);
      showToast("Randomized Ishida parameters!");
    } else if (currentPreset.family === "hex-life-ca" || currentPreset.family === "hex-generations") {
      const dp = (currentPreset.discrete ??= {});
      let b = 0;
      let s = 0;
      for (let k = 1; k <= 5; k++) {
        if (Math.random() < 0.35) b |= 1 << k;
        if (Math.random() < 0.5) s |= 1 << k;
      }
      if (b === 0) b = 1 << (1 + Math.floor(Math.random() * 2));
      dp.birthMask = b;
      dp.surviveMask = s;
      if (currentPreset.family === "hex-generations") {
        dp.states = 3 + Math.floor(Math.random() * 5);
      }
      currentPreset.seed = Math.floor(Math.random() * 100000);
      loadCurrentPreset(false);
      showToast("Randomized 6-neighbor B/S rule!");
    } else if (currentPreset.family === "hex-cyclic") {
      const dp = (currentPreset.discrete ??= {});
      dp.states = 5 + Math.floor(Math.random() * 8);
      dp.threshold = Math.random() < 0.75 ? 1 : 2;
      currentPreset.seed = Math.floor(Math.random() * 100000);
      loadCurrentPreset(false);
      showToast(`Randomized Cyclic CA (K=${dp.states}, T=${dp.threshold})!`);
    } else if (currentPreset.continuous) {
      const c = currentPreset.continuous;
      c.bandMin = Number((1.2 + Math.random() * 1.4).toFixed(2));
      c.bandMax = Number((c.bandMin + 1.2 + Math.random() * 1.8).toFixed(2));
      c.divisor = Number((1.4 + Math.random() * 1.0).toFixed(2));
      loadCurrentPreset(false);
      showToast("Randomized continuous CA band!");
    } else {
      currentPreset.seed = Math.floor(Math.random() * 100000);
      loadCurrentPreset(false);
      showToast("Reseeded!");
    }
  };

  shareBtn.onclick = async () => {
    const encoded = encodeSharedConfig({ presetId: currentPreset.id, gridDim, preset: currentPreset });
    const url = `${window.location.origin}${window.location.pathname}#cfg=${encoded}`;
    window.history.replaceState(null, "", `#cfg=${encoded}`);
    try {
      await navigator.clipboard.writeText(url);
      showToast("Copied share URL to clipboard!");
    } catch {
      showToast("Updated URL hash with current config!");
    }
  };

  exportBtn.onclick = () => {
    // Render one fresh frame synchronously before exporting
    if (gpuEngine) gpuEngine.render(canvas.width, canvas.height, view);
    else if (cpuEngine && ctx2d) renderCpuToCanvas(ctx2d, cpuEngine, view);

    const a = document.createElement("a");
    a.download = `hexgrid-${currentPreset.id}-t${gpuEngine?.stepCount ?? cpuEngine?.stepCount ?? 0}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
    showToast("Exported PNG snapshot!");
  };

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.code === "Space") {
      e.preventDefault();
      togglePlay();
    } else if (e.key === ".") {
      stepOnce();
    } else if (e.key === "r" || e.key === "R") {
      loadCurrentPreset(false);
    } else if (e.key === "c" || e.key === "C") {
      clearBtn.click();
    } else if (e.key === "k" || e.key === "K") {
      kernelToggle.checked = !kernelToggle.checked;
      view.showKernelOverlay = kernelToggle.checked;
    } else if (e.key === "b" || e.key === "B") {
      borderToggle.checked = !borderToggle.checked;
      view.borderWidth = borderToggle.checked ? 0.05 : 0.0;
    }
  });

  // Pointer interactions: hover picking, hex brush paint/erase, pan & zoom
  let activeDrag: "none" | "pan" | "paint" | "erase" = "none";
  let lastX = 0;
  let lastY = 0;

  const pickHexFromEvent = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const u = (e.clientX - rect.left) / Math.max(rect.width, 1);
    const v = 1.0 - (e.clientY - rect.top) / Math.max(rect.height, 1);
    return uvToHexOffset(
      u,
      v,
      gridDim,
      gridDim,
      canvas.width,
      canvas.height,
      view.panX,
      view.panY,
      view.zoom,
    );
  };

  const applyBrushAt = (e: PointerEvent, erase: boolean) => {
    const cell = pickHexFromEvent(e);
    if (!cell) return;
    if (isCpuStochasticIshida() && cpuEngine) {
      cpuEngine.paintHex(cell.x, cell.y, view.brushRadius, erase);
      gpuEngine?.uploadColors(cpuEngine.getColors());
    } else if (gpuEngine) {
      gpuEngine.paintHex(cell.x, cell.y, view.brushRadius, erase);
    } else {
      cpuEngine?.paintHex(cell.x, cell.y, view.brushRadius, erase);
    }
  };

  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  canvas.addEventListener("pointerdown", (e) => {
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);

    const wantsPan = toolMode === "pan" || e.button === 1 || e.altKey;
    if (wantsPan) {
      activeDrag = "pan";
    } else if (e.button === 2 || e.shiftKey) {
      activeDrag = "erase";
      applyBrushAt(e, true);
    } else {
      activeDrag = "paint";
      applyBrushAt(e, false);
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    const cell = pickHexFromEvent(e);
    if (cell) {
      view.hoverCol = cell.x;
      view.hoverRow = cell.y;
      const ax = offsetToAxial(cell.x, cell.y);
      const s = -ax.q - ax.r;
      hudHoverEl.textContent = `offset (${cell.x}, ${cell.y}) · cube (${ax.q}, ${ax.r}, ${s})`;
    } else {
      view.hoverCol = -1;
      view.hoverRow = -1;
      hudHoverEl.textContent = "Hover a hex cell to inspect coordinates";
    }

    if (activeDrag === "pan") {
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      const worldW = (gridDim + 0.5) * SQRT3;
      const worldH = gridDim * 1.5 + 0.5;
      const scale =
        Math.max(worldW / Math.max(canvas.clientWidth, 1), worldH / Math.max(canvas.clientHeight, 1)) /
        Math.max(view.zoom, 0.05);
      view.panX += dx * scale;
      view.panY -= dy * scale;
    } else if (activeDrag === "paint") {
      applyBrushAt(e, false);
    } else if (activeDrag === "erase") {
      applyBrushAt(e, true);
    }
  });

  canvas.addEventListener("pointerup", () => {
    activeDrag = "none";
  });

  canvas.addEventListener("pointerleave", () => {
    view.hoverCol = -1;
    view.hoverRow = -1;
    activeDrag = "none";
    hudHoverEl.textContent = "Hover a hex cell to inspect coordinates";
  });

  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      view.zoom = Math.max(0.5, Math.min(24, view.zoom * factor));
    },
    { passive: false },
  );

  loadCurrentPreset(true);

  let lastTime = performance.now();
  let accumulator = 0;
  let fpsSmooth = 60;

  const frame = (now: number) => {
    const dt = Math.min((now - lastTime) / 1000, 0.1);
    lastTime = now;
    if (dt > 0) fpsSmooth = fpsSmooth * 0.9 + (1 / dt) * 0.1;

    if (running) {
      accumulator += dt * stepsPerSecond;
      const toRun = Math.min(Math.floor(accumulator), 8);
      if (toRun > 0) {
        accumulator -= toRun;
        if (isCpuStochasticIshida() && cpuEngine) {
          for (let i = 0; i < toRun; i++) cpuEngine.step();
          gpuEngine?.uploadColors(cpuEngine.getColors());
        } else if (gpuEngine) {
          gpuEngine.step(toRun);
        } else if (cpuEngine) {
          for (let i = 0; i < toRun; i++) cpuEngine.step();
        }
      }
    }

    if (gpuEngine) {
      gpuEngine.render(canvas.width, canvas.height, view);
    } else if (cpuEngine && ctx2d) {
      renderCpuToCanvas(ctx2d, cpuEngine, view);
    }

    const stepNum = isCpuStochasticIshida()
      ? (cpuEngine?.stepCount ?? 0)
      : (gpuEngine ? gpuEngine.stepCount : (cpuEngine?.stepCount ?? 0));
    const modeTag = isCpuStochasticIshida() ? `${backend} + Stochastic CPU` : backend;
    hudStatsEl.textContent = `${modeTag} · ${gridDim}×${gridDim} · step ${stepNum} · ${fpsSmooth.toFixed(0)} FPS`;
    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

bootstrap();
