// Unified workgroup-tiled WebGPU compute shader for all Phase 2 hex-grid rules:
//   rule_id = 0: First CA in Hexagon (ee16673)
//   rule_id = 1: RGB Channel Hex CA (e841288)
//   rule_id = 2: Continuous Neighbor CA (5c27adc)
//   rule_id = 3: Young (1984) Local Activator-Inhibitor (80ab788, 6b3d7ed, 9d1579e)
//   rule_id = 4: Ring-Difference Continuous RGB Hex Lenia / CA (3d63175..b4e5b1d)
//
// Optimizations vs original hexgrid3d_compute.wgsl:
//   - Exact (ceil(W/16), ceil(H/16)) workgroup dispatch + bounds guard (fixes 16x over-dispatch)
//   - 16x16 workgroup with 10-cell shared-memory halo (36x36 tile = 1296 vec4f = 20.7 KB)
//     reduces global VRAM loads for Young 1984 (r=10) from ~330 to ~5 loads per thread (~65x)
//   - Single-pass axial (dq, dr) enumeration replaces redundant double spiral() walks
//   - Signed i32 toroidal wrap fixes unsigned underflow on non-power-of-2 grid sizes

struct SimParams {
    grid_width: u32,
    grid_height: u32,
    rule_id: u32,
    inner_min: i32,
    inner_max: i32,
    outer_min: i32,
    outer_max: i32,
    outer_weight: f32,
    active_r: f32,
    active_g: f32,
    active_b: f32,
    _pad: f32,
};

@group(0) @binding(0) var<uniform> sp: SimParams;
@group(0) @binding(1) var<storage, read> current_colors: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> next_colors: array<vec4f>;

const WG_SIZE: u32 = 16u;
const HALO: i32 = 10;
const TILE_DIM: i32 = 36; // 16 + 2 * 10
const TILE_CELLS: u32 = 1296u; // 36 * 36

var<workgroup> tile: array<vec4f, 1296>;

fn wrap_i32(v: i32, n: i32) -> i32 {
    let m = v % n;
    return select(m, m + n, m < 0);
}

fn wrap_index(x: i32, y: i32, w: i32, h: i32) -> u32 {
    return u32(wrap_i32(y, h)) * u32(w) + u32(wrap_i32(x, w));
}

fn tile_read(lx: i32, ly: i32) -> vec3f {
    return tile[u32(ly * TILE_DIM + lx)].rgb;
}

@compute @workgroup_size(16, 16)
fn main(
    @builtin(global_invocation_id) gid: vec3u,
    @builtin(local_invocation_id) lid: vec3u,
    @builtin(workgroup_id) wgid: vec3u,
) {
    let w = i32(sp.grid_width);
    let h = i32(sp.grid_height);

    // Cooperatively load the 36x36 tile (16x16 workgroup + 10-cell halo) into shared memory
    let origin_x = i32(wgid.x * WG_SIZE) - HALO;
    let origin_y = i32(wgid.y * WG_SIZE) - HALO;
    let flat_tid = lid.y * WG_SIZE + lid.x;

    for (var i = flat_tid; i < TILE_CELLS; i = i + 256u) {
        let tx = i32(i % u32(TILE_DIM));
        let ty = i32(i / u32(TILE_DIM));
        tile[i] = current_colors[wrap_index(origin_x + tx, origin_y + ty, w, h)];
    }

    workgroupBarrier();

    // Bounds guard AFTER barrier to maintain uniform control flow
    if (gid.x >= sp.grid_width || gid.y >= sp.grid_height) {
        return;
    }

    let cx = i32(lid.x) + HALO;
    let cy = i32(lid.y) + HALO;
    let par = i32(gid.y) & 1;
    let out_idx = gid.y * sp.grid_width + gid.x;

    // Fast path for 1-ring rules (rules 0, 1, 2)
    if (sp.rule_id <= 2u) {
        let sum =
            tile_read(cx - 1, cy) +
            tile_read(cx + 1, cy) +
            tile_read(cx - par, cy + 1) +
            tile_read(cx + 1 - par, cy + 1) +
            tile_read(cx - par, cy - 1) +
            tile_read(cx + 1 - par, cy - 1);

        var out_rgb = vec3f(0.0);

        if (sp.rule_id == 0u) {
            // ee16673: First CA in hexagon (total RGB neighbor sum == 1, 2, 3)
            let total = sum.r + sum.g + sum.b;
            if (abs(total - 1.0) < 0.001) {
                out_rgb = vec3f(1.0, 0.0, 0.0);
            } else if (abs(total - 2.0) < 0.001) {
                out_rgb = vec3f(0.0, 1.0, 0.0);
            } else if (abs(total - 3.0) < 0.001) {
                out_rgb = vec3f(0.0, 0.0, 1.0);
            }
        } else if (sp.rule_id == 1u) {
            // e841288: RGB Channel Hex CA
            if (abs(sum.r - 1.0) < 0.001) {
                out_rgb = vec3f(0.0, 1.0, 0.0);
            } else if (abs(sum.g - 2.0) < 0.001) {
                out_rgb = vec3f(0.0, 0.0, 1.0);
            } else if (abs(sum.b - 3.0) < 0.001) {
                out_rgb = vec3f(1.0, 0.0, 0.0);
            } else if (abs(sum.r - 4.0) < 0.001) {
                out_rgb = vec3f(0.0, 1.0, 1.0);
            } else if (abs(sum.g - 5.0) < 0.001) {
                out_rgb = vec3f(1.0, 0.0, 1.0);
            } else if (abs(sum.b - 6.0) < 0.001) {
                out_rgb = vec3f(1.0, 1.0, 0.0);
            }
        } else {
            // 5c27adc: Continuous neighbor CA
            let total = sum.r + sum.g + sum.b;
            if (total > 2.0 && total < 3.8) {
                out_rgb = clamp(sum / 1.85, vec3f(0.0), vec3f(1.0));
            }
        }

        next_colors[out_idx] = vec4f(out_rgb, 1.0);
        return;
    }

    // Single-pass axial (dq, dr) summation for Young (1984) and Ring-Lenia rules
    let max_r = min(max(sp.inner_max, sp.outer_max), HALO);
    let base_shift = (par + (par & 1)) >> 1;

    var inner_sum = vec3f(0.0);
    var outer_sum = vec3f(0.0);

    for (var dq = -max_r; dq <= max_r; dq = dq + 1) {
        let dr_min = max(-max_r, -dq - max_r);
        let dr_max = min(max_r, -dq + max_r);
        for (var dr = dr_min; dr <= dr_max; dr = dr + 1) {
            let dist = max(abs(dq), max(abs(dr), abs(dq + dr)));
            if (dist == 0) {
                continue;
            }
            let in_inner = dist >= sp.inner_min && dist <= sp.inner_max;
            let in_outer = dist >= sp.outer_min && dist <= sp.outer_max;
            if (!in_inner && !in_outer) {
                continue;
            }

            let nr = par + dr;
            let new_shift = (nr + (nr & 1)) >> 1;
            let dx = dq + new_shift - base_shift;
            let c = tile_read(cx + dx, cy + dr);

            if (in_inner) {
                inner_sum = inner_sum + c;
            }
            if (in_outer) {
                outer_sum = outer_sum + c;
            }
        }
    }

    if (sp.rule_id == 3u) {
        // Young (1984): scalar activator-inhibitor (uses luminance / red channel, matching original)
        // Original shader used scalar sum across R channel (80ab788/6b3d7ed/9d1579e)
        let s = inner_sum.r + outer_sum.r * sp.outer_weight;
        if (s > 0.0) {
            next_colors[out_idx] = vec4f(sp.active_r, sp.active_g, sp.active_b, 1.0);
        } else if (s < 0.0) {
            next_colors[out_idx] = vec4f(0.0, 0.0, 0.0, 1.0);
        } else {
            next_colors[out_idx] = vec4f(tile_read(cx, cy), 1.0);
        }
        return;
    }

    // rule_id == 4: Continuous RGB Ring-Lenia / CA (3d63175..b4e5b1d)
    let combined = inner_sum + outer_sum * sp.outer_weight;
    if (
        combined.r > 0.0 && combined.r < 1.0 &&
        combined.g > 0.0 && combined.g < 1.0 &&
        combined.b > 0.0 && combined.b < 1.0
    ) {
        next_colors[out_idx] = vec4f(min(combined * 0.5, vec3f(1.0)), 1.0);
    } else {
        next_colors[out_idx] = vec4f(0.0, 0.0, 0.0, 1.0);
    }
}
