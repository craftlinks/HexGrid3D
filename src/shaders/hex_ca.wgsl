// Unified workgroup-tiled WebGPU compute shader for all Phase 2 hex-grid rules:
//   rule_id = 0: First CA in Hexagon (ee16673)
//   rule_id = 1: RGB Channel Hex CA (e841288)
//   rule_id = 2: Continuous Neighbor CA (5c27adc)
//   rule_id = 3: Young (1984) Local Activator-Inhibitor (80ab788, 6b3d7ed, 9d1579e)
//   rule_id = 4: Ring-Difference Continuous RGB Hex CA (3d63175..b4e5b1d)
//   rule_id = 5: Smooth Gaussian Hex-Lenia (normalized ring kernel + Gaussian growth bell)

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
    band_min: f32,     // ring-lenia band lo / continuous-ca lo / gaussian mu
    band_max: f32,     // ring-lenia band hi / continuous-ca hi / gaussian sigma
    output_scale: f32, // ring-lenia scale / continuous-ca inv-divisor / gaussian dt
    _pad0: f32,
    _pad1: f32,
};

@group(0) @binding(0) var<uniform> sp: SimParams;
@group(0) @binding(1) var<storage, read> current_colors: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> next_colors: array<vec4f>;

const WG_SIZE: u32 = 8u;
const HALO: i32 = 10;
const TILE_DIM: i32 = 28; // 8 + 2 * 10
const TILE_CELLS: u32 = 784u; // 28 * 28 = 12,544 bytes (< 16 KB baseline WebGPU limit)

var<workgroup> tile: array<vec4f, 784>;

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

@compute @workgroup_size(8, 8)
fn main(
    @builtin(global_invocation_id) gid: vec3u,
    @builtin(local_invocation_id) lid: vec3u,
    @builtin(workgroup_id) wgid: vec3u,
) {
    let w = i32(sp.grid_width);
    let h = i32(sp.grid_height);

    let origin_x = i32(wgid.x * WG_SIZE) - HALO;
    let origin_y = i32(wgid.y * WG_SIZE) - HALO;
    let flat_tid = lid.y * WG_SIZE + lid.x;

    for (var i = flat_tid; i < TILE_CELLS; i = i + 64u) {
        let tx = i32(i % u32(TILE_DIM));
        let ty = i32(i / u32(TILE_DIM));
        tile[i] = current_colors[wrap_index(origin_x + tx, origin_y + ty, w, h)];
    }

    workgroupBarrier();

    if (gid.x >= sp.grid_width || gid.y >= sp.grid_height) {
        return;
    }

    let cx = i32(lid.x) + HALO;
    let cy = i32(lid.y) + HALO;
    let par = i32(gid.y) & 1;
    let out_idx = gid.y * sp.grid_width + gid.x;

    // 1-ring rules (0, 1, 2)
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
            let total = sum.r + sum.g + sum.b;
            if (abs(total - 1.0) < 0.001) {
                out_rgb = vec3f(1.0, 0.0, 0.0);
            } else if (abs(total - 2.0) < 0.001) {
                out_rgb = vec3f(0.0, 1.0, 0.0);
            } else if (abs(total - 3.0) < 0.001) {
                out_rgb = vec3f(0.0, 0.0, 1.0);
            }
        } else if (sp.rule_id == 1u) {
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
            let total = sum.r + sum.g + sum.b;
            if (total > sp.band_min && total < sp.band_max) {
                out_rgb = clamp(sum * sp.output_scale, vec3f(0.0), vec3f(1.0));
            }
        }

        next_colors[out_idx] = vec4f(out_rgb, 1.0);
        return;
    }

    // Single-pass axial (dq, dr) ring summation for Young (1984), Ring-Lenia & Gaussian Lenia
    let max_r = min(max(sp.inner_max, sp.outer_max), HALO);
    let base_shift = (par + (par & 1)) >> 1;

    var inner_sum = vec3f(0.0);
    var outer_sum = vec3f(0.0);
    var inner_count: f32 = 0.0;
    var outer_count: f32 = 0.0;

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
                inner_count = inner_count + 1.0;
            }
            if (in_outer) {
                outer_sum = outer_sum + c;
                outer_count = outer_count + 1.0;
            }
        }
    }

    if (sp.rule_id == 3u) {
        // Young (1984): scalar activator-inhibitor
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

    if (sp.rule_id == 5u) {
        // Smooth Gaussian Hex-Lenia (continuous normalized potential + bell growth)
        let curr = tile_read(cx, cy);
        let u = (inner_sum / max(inner_count, 1.0)) + (outer_sum / max(outer_count, 1.0)) * sp.outer_weight;
        let mu = sp.band_min;
        let sigma = max(sp.band_max, 0.005);
        let dt = sp.output_scale;
        let diff = (u - vec3f(mu)) / sigma;
        let growth = 2.0 * exp(-0.5 * diff * diff) - vec3f(1.0);
        let next_c = clamp(curr + dt * growth, vec3f(0.0), vec3f(1.0));
        next_colors[out_idx] = vec4f(next_c, 1.0);
        return;
    }

    // rule_id == 4: Original Continuous RGB Ring-Difference CA (3d63175..b4e5b1d)
    let combined = inner_sum + outer_sum * sp.outer_weight;
    let lo = sp.band_min;
    let hi = sp.band_max;
    if (
        combined.r > lo && combined.r < hi &&
        combined.g > lo && combined.g < hi &&
        combined.b > lo && combined.b < hi
    ) {
        next_colors[out_idx] = vec4f(clamp(combined * sp.output_scale, vec3f(0.0), vec3f(1.0)), 1.0);
    } else {
        next_colors[out_idx] = vec4f(0.0, 0.0, 0.0, 1.0);
    }
}
