import { EXPERIMENT_PRESETS, getPresetById, type ExperimentPreset } from "./presets";
import { CpuHexEngine } from "./sim/cpuEngine";
import { GpuHexEngine, type ViewState } from "./sim/gpuEngine";

const SQRT3 = Math.sqrt(3);

function renderCpuToCanvas(
  ctx: CanvasRenderingContext2D,
  engine: CpuHexEngine,
  view: ViewState,
): void {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  ctx.fillStyle = "#0a0b0f";
  ctx.fillRect(0, 0, cw, ch);

  const gw = engine.width;
  const gh = engine.height;
  const worldW = (gw + 0.5) * SQRT3;
  const worldH = gh * 1.5 + 0.5;
  const pxPerUnit = Math.min(cw / worldW, ch / worldH) * view.zoom;
  const ox = cw * 0.5 - worldW * 0.5 * pxPerUnit + view.panX * pxPerUnit;
  const oy = ch * 0.5 - worldH * 0.5 * pxPerUnit + view.panY * pxPerUnit;
  const r = Math.max(pxPerUnit * (1 - view.borderWidth * 0.5), 1);

  const colors = engine.getColors();
  for (let y = 0; y < gh; y++) {
    const xShift = (y & 1) === 0 ? 0.5 : 0.0;
    const cy = oy + (gh - 1 - y) * 1.5 * pxPerUnit + pxPerUnit;
    for (let x = 0; x < gw; x++) {
      const i4 = (y * gw + x) * 4;
      const cr = Math.round(Math.min(colors[i4], 1) * 255);
      const cg = Math.round(Math.min(colors[i4 + 1], 1) * 255);
      const cb = Math.round(Math.min(colors[i4 + 2], 1) * 255);
      if (cr === 0 && cg === 0 && cb === 0) continue;
      const cx = ox + (x + xShift + 0.5) * SQRT3 * pxPerUnit;
      ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const ang = (Math.PI / 3) * (k + 0.5);
        const vx = cx + r * Math.cos(ang);
        const vy = cy + r * Math.sin(ang);
        if (k === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
      }
      ctx.closePath();
      ctx.fill();
    }
  }
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById("hex-canvas") as HTMLCanvasElement;
  const presetSelect = document.getElementById("preset-select") as HTMLSelectElement;
  const gridSelect = document.getElementById("grid-select") as HTMLSelectElement;
  const speedSlider = document.getElementById("speed-slider") as HTMLInputElement;
  const speedVal = document.getElementById("speed-val") as HTMLElement;
  const borderCheckbox = document.getElementById("border-toggle") as HTMLInputElement;
  const playBtn = document.getElementById("play-btn") as HTMLButtonElement;
  const stepBtn = document.getElementById("step-btn") as HTMLButtonElement;
  const resetBtn = document.getElementById("reset-btn") as HTMLButtonElement;
  const descEl = document.getElementById("preset-desc") as HTMLElement;
  const hudEl = document.getElementById("hud-stats") as HTMLElement;
  const paramsContainer = document.getElementById("dynamic-params") as HTMLElement;

  for (const p of EXPERIMENT_PRESETS) {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = `[${p.commit}] ${p.name}`;
    presetSelect.appendChild(opt);
  }
  presetSelect.value = "young-1984-v3";

  let gpuEngine: GpuHexEngine | null = null;
  let cpuEngine: CpuHexEngine | null = null;
  let ctx2d: CanvasRenderingContext2D | null = null;
  let backend = "WebGPU";

  try {
    gpuEngine = await GpuHexEngine.create(canvas);
  } catch (err) {
    console.warn("WebGPU unavailable, falling back to Canvas2D CPU engine:", err);
    backend = "CPU (Canvas2D fallback)";
    ctx2d = canvas.getContext("2d");
  }

  const view: ViewState = { panX: 0, panY: 0, zoom: 1.0, borderWidth: 0.05 };
  let running = true;
  let stepsPerSecond = 20;
  let currentPreset: ExperimentPreset = structuredClone(getPresetById(presetSelect.value));
  let gridDim = currentPreset.defaultGrid[0];
  gridSelect.value = String(gridDim);

  // DPR-aware resize observer (only resizes swapchain when viewport changes!)
  const updateCanvasSize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  };
  new ResizeObserver(updateCanvasSize).observe(canvas);
  updateCanvasSize();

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
      const row = document.createElement("label");
      row.className = "param-row";
      const span = document.createElement("span");
      span.textContent = `${label}: ${value.toFixed(step < 0.01 ? 3 : step < 1 ? 2 : 0)}`;
      const input = document.createElement("input");
      input.type = "range";
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(value);
      input.oninput = () => {
        const v = Number(input.value);
        span.textContent = `${label}: ${v.toFixed(step < 0.01 ? 3 : step < 1 ? 2 : 0)}`;
        onChange(v);
        gpuEngine?.uploadSimUniforms();
      };
      row.append(span, input);
      paramsContainer.appendChild(row);
    };

    if (currentPreset.ring) {
      const r = currentPreset.ring;
      addSlider("Outer Weight (w2)", -2.0, 0.2, 0.01, r.outerWeight, (v) => {
        r.outerWeight = v;
        if (gpuEngine) gpuEngine.preset.ring!.outerWeight = v;
        if (cpuEngine) cpuEngine.preset.ring!.outerWeight = v;
      });
    }
    if (currentPreset.ishida) {
      const ip = currentPreset.ishida;
      addSlider("Morphogenesis (m)", 0.05, 0.95, 0.01, ip.morphogenesis, (v) => {
        ip.morphogenesis = v;
        if (gpuEngine) gpuEngine.preset.ishida!.morphogenesis = v;
        if (cpuEngine) cpuEngine.preset.ishida!.morphogenesis = v;
      });
      addSlider("Residual Rate", 0.01, 0.2, 0.005, ip.residualRate, (v) => {
        ip.residualRate = v;
        if (gpuEngine) gpuEngine.preset.ishida!.residualRate = v;
        if (cpuEngine) cpuEngine.preset.ishida!.residualRate = v;
      });
      addSlider("Removal Rate", 0.001, 0.04, 0.001, ip.removalRate, (v) => {
        ip.removalRate = v;
        if (gpuEngine) gpuEngine.preset.ishida!.removalRate = v;
        if (cpuEngine) cpuEngine.preset.ishida!.removalRate = v;
      });
    }
  };

  const loadSelected = (useDefaultGrid = false) => {
    currentPreset = structuredClone(getPresetById(presetSelect.value));
    if (useDefaultGrid) {
      gridDim = currentPreset.defaultGrid[0];
      gridSelect.value = String(gridDim);
    }
    descEl.textContent = `${currentPreset.date} · commit ${currentPreset.commit} — ${currentPreset.description}`;
    view.panX = 0;
    view.panY = 0;
    view.zoom = 1.0;

    if (gpuEngine) {
      gpuEngine.loadPreset(currentPreset, gridDim, gridDim);
    } else {
      cpuEngine = new CpuHexEngine(currentPreset, gridDim, gridDim);
    }
    renderParamControls();
  };

  presetSelect.onchange = () => loadSelected(true);
  gridSelect.onchange = () => {
    gridDim = Number(gridSelect.value);
    loadSelected(false);
  };
  speedSlider.oninput = () => {
    stepsPerSecond = Number(speedSlider.value);
    speedVal.textContent = `${stepsPerSecond} Hz`;
  };
  borderCheckbox.onchange = () => {
    view.borderWidth = borderCheckbox.checked ? 0.05 : 0.0;
  };
  playBtn.onclick = () => {
    running = !running;
    playBtn.textContent = running ? "Pause" : "Play";
  };
  stepBtn.onclick = () => {
    running = false;
    playBtn.textContent = "Play";
    gpuEngine?.step(1);
    cpuEngine?.step();
  };
  resetBtn.onclick = () => loadSelected(false);

  // Pan & zoom interactions
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener("pointerdown", (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    const scale = (gridDim * SQRT3) / Math.max(canvas.clientWidth, 1) / view.zoom;
    view.panX += dx * scale;
    view.panY -= dy * scale;
  });
  canvas.addEventListener("pointerup", () => {
    dragging = false;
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

  loadSelected(true);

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
        gpuEngine?.step(toRun);
        if (cpuEngine) {
          for (let i = 0; i < toRun; i++) cpuEngine.step();
        }
      }
    }

    if (gpuEngine) {
      gpuEngine.render(canvas.width, canvas.height, view);
    } else if (cpuEngine && ctx2d) {
      renderCpuToCanvas(ctx2d, cpuEngine, view);
    }

    const stepNum = gpuEngine ? gpuEngine.stepCount : cpuEngine?.stepCount ?? 0;
    hudEl.textContent = `${backend} · ${gridDim}×${gridDim} hexes · step ${stepNum} · ${fpsSmooth.toFixed(0)} FPS`;
    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

bootstrap();
