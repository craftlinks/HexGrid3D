// Fullscreen 3-vertex analytic pointy-top even-r hexagonal grid renderer.
// Replaces 18-vertex x (W*H) instanced geometry and the static offsets buffer
// with O(1) pixel-to-hex mapping in the fragment shader.

struct RenderParams {
    grid_width: u32,
    grid_height: u32,
    canvas_width: f32,
    canvas_height: f32,
    pan_x: f32,
    pan_y: f32,
    zoom: f32,
    border_width: f32,
};

@group(0) @binding(0) var<uniform> rp: RenderParams;
@group(0) @binding(1) var<storage, read> colors: array<vec4f>;

struct VSOut {
    @builtin(position) position: vec4f,
    @location(0) uv: vec2f,
};

@vertex
fn vs(@builtin(vertex_index) vi: u32) -> VSOut {
    // Fullscreen triangle covering clip space [-1, 1]^2
    var pos = array<vec2f, 3>(
        vec2f(-1.0, -1.0),
        vec2f(3.0, -1.0),
        vec2f(-1.0, 3.0),
    );
    var out: VSOut;
    let p = pos[vi];
    out.position = vec4f(p, 0.0, 1.0);
    out.uv = p * 0.5 + 0.5;
    return out;
}

const SQRT3: f32 = 1.7320508075688772;
const INV_SQRT3: f32 = 0.5773502691896257;
const HALF_SQRT3: f32 = 0.8660254037844386;

@fragment
fn fs(in: VSOut) -> @location(0) vec4f {
    let gw = f32(rp.grid_width);
    let gh = f32(rp.grid_height);

    // Total world extent of the even-r hex grid (unit outer radius = 1.0)
    let world_w = (gw + 0.5) * SQRT3;
    let world_h = gh * 1.5 + 0.5;

    // Fit the full grid into the viewport preserving aspect ratio
    let scale = max(world_w / max(rp.canvas_width, 1.0), world_h / max(rp.canvas_height, 1.0)) / max(rp.zoom, 0.05);

    // Centered pixel coordinates (y=0 at bottom to match original WebGPU clip orientation)
    let px_centered = (in.uv.x - 0.5) * rp.canvas_width;
    let py_centered = (in.uv.y - 0.5) * rp.canvas_height;

    let wx = px_centered * scale + world_w * 0.5 - rp.pan_x;
    let wy = py_centered * scale + world_h * 0.5 - rp.pan_y;

    // Convert world (wx, wy) to fractional pointy-top axial coordinates (qf, rf).
    // Even-r center of axial (q, r) is:
    //   cx = (q + 0.5 * r + 0.5) * SQRT3
    //   cy = r * 1.5 + 1.0
    let sx = wx - 0.5 * SQRT3;
    let sy = wy - 1.0;

    let qf = INV_SQRT3 * sx - (1.0 / 3.0) * sy;
    let rf = (2.0 / 3.0) * sy;
    let sf = -qf - rf;

    // Cube rounding to nearest integer hex
    var rq = round(qf);
    var rr = round(rf);
    var rs = round(sf);

    let dq = abs(rq - qf);
    let dr = abs(rr - rf);
    let ds = abs(rs - sf);

    if (dq > dr && dq > ds) {
        rq = -rr - rs;
    } else if (dr > ds) {
        rr = -rq - rs;
    }

    let qi = i32(rq);
    let ri = i32(rr);

    // Axial (q, r) -> even-r offset (col, row)
    let row = ri;
    let col = qi + ((ri + (ri & 1)) >> 1);

    if (col < 0 || col >= i32(rp.grid_width) || row < 0 || row >= i32(rp.grid_height)) {
        return vec4f(0.04, 0.045, 0.06, 1.0);
    }

    let idx = u32(row) * rp.grid_width + u32(col);
    var col_rgb = colors[idx].rgb;

    // Optional crisp hex cell border using pointy-top hex SDF
    if (rp.border_width > 0.0001) {
        let cx = (rq + 0.5 * rr + 0.5) * SQRT3;
        let cy = rr * 1.5 + 1.0;
        let local = abs(vec2f(wx - cx, wy - cy));
        let hex_d = max(local.x, local.x * 0.5 + local.y * HALF_SQRT3) / HALF_SQRT3;
        if (hex_d > 1.0 - rp.border_width) {
            col_rgb = mix(col_rgb, vec3f(0.08, 0.09, 0.12), 0.55);
        }
    }

    return vec4f(col_rgb, 1.0);
}
