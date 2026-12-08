//! Pure-Rust native 3-node Lid-Pkg inspection engine (zero Python / OpenCV dependency).
//!
//! Executes the full Lid-Pkg DAG natively:
//!   1. `shared_preprocess`: Gaussian blur + threshold + 15x15 morph close/open + center-weighted CC
//!   2. `objects`: multi-sigma edge scan + supported rim selection + Lid/Pkg separation +
//!      pose fit + shared-radius fit + exposed lower-rim trace + signed clearance
//!   3. `unweld_analysis`: LID polygon rasterization + L2 EDT + weld seam ring & 4-side brightness
//!   4. 5-state priority classification: FAULT > UNWELDED > SKEW > GOOD / UNKNOWN

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::time::Instant;

const SIDES: [Side; 4] = [Side::Top, Side::Bottom, Side::Left, Side::Right];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum Side {
    Top,
    Bottom,
    Left,
    Right,
}

impl Side {
    fn idx(self) -> usize {
        match self {
            Side::Top => 0,
            Side::Bottom => 1,
            Side::Left => 2,
            Side::Right => 3,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Side::Top => "top",
            Side::Bottom => "bottom",
            Side::Left => "left",
            Side::Right => "right",
        }
    }

    fn label_zh(self) -> &'static str {
        match self {
            Side::Top => "上侧 (Top)",
            Side::Bottom => "下侧 (Bottom)",
            Side::Left => "左侧 (Left)",
            Side::Right => "右侧 (Right)",
        }
    }

    fn is_horizontal(self) -> bool {
        matches!(self, Side::Top | Side::Bottom)
    }

    fn inward_sign(self) -> f64 {
        match self {
            Side::Top | Side::Left => 1.0,
            Side::Bottom | Side::Right => -1.0,
        }
    }

    fn outward_sign(self) -> f64 {
        -self.inward_sign()
    }
}

/// Tunable runtime parameters for Lid-Pkg pure-Rust execution.
/// Defaults match `Lid-Pkg-分類結果.agentcv/manifest.agentcv.json`.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LidPkgParams {
    // Node 1: shared_preprocess
    pub seed_level: u8,
    pub min_area_px: usize,
    // Node 2: objects
    pub objects_seed_level: u8,
    pub nominal_sigma: f64,
    pub pixel_tolerance_px: f64,
    pub candidate_score_delta: f64,
    // Node 3: unweld_analysis
    pub ring_inner_px: f64,
    pub ring_outer_px: f64,
    pub interior_margin_px: f64,
    pub minimum_band_pixels: usize,
    pub minimum_interior_pixels: usize,
    pub side_band_frac: f64,
    pub side_span_start: f64,
    pub side_span_end: f64,
    pub contrast_offset: f64,
    pub min_ring_bright_frac: f64,
    pub min_side_bright_frac: f64,
    pub min_ring_contrast_delta: f64,
}

impl Default for LidPkgParams {
    fn default() -> Self {
        Self {
            seed_level: 55,
            min_area_px: 50_000,
            objects_seed_level: 65,
            nominal_sigma: 1.5,
            pixel_tolerance_px: 4.0,
            candidate_score_delta: 2.0,
            ring_inner_px: 5.0,
            ring_outer_px: 30.0,
            interior_margin_px: 80.0,
            minimum_band_pixels: 2_000,
            minimum_interior_pixels: 5_000,
            side_band_frac: 0.25,
            side_span_start: 0.20,
            side_span_end: 0.80,
            contrast_offset: 45.0,
            min_ring_bright_frac: 0.35,
            min_side_bright_frac: 0.20,
            min_ring_contrast_delta: 35.0,
        }
    }
}

impl LidPkgParams {
    pub fn apply_overrides(&mut self, overrides: &Value) {
        let Some(map) = overrides.as_object() else {
            return;
        };
        for (path, val) in map {
            let Some(v) = val.as_f64().filter(|n| n.is_finite()) else {
                continue;
            };
            let key = path.rsplit('.').next().unwrap_or(path.as_str());
            match key {
                "seedLevel" => {
                    let clamped = v.clamp(0.0, 255.0).round() as u8;
                    if path.starts_with("objects") {
                        self.objects_seed_level = clamped;
                    } else {
                        self.seed_level = clamped;
                    }
                }
                "minAreaPx" => self.min_area_px = v.max(100.0).round() as usize,
                "pixelTolerancePx" => self.pixel_tolerance_px = v.max(0.0),
                "candidateScoreDelta" => self.candidate_score_delta = v.max(0.0),
                "contrastOffset" => self.contrast_offset = v,
                "minRingBrightFrac" => self.min_ring_bright_frac = v.clamp(0.0, 1.0),
                "minSideBrightFrac" => self.min_side_bright_frac = v.clamp(0.0, 1.0),
                "minRingContrastDelta" => self.min_ring_contrast_delta = v,
                _ => {}
            }
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LidPkgInspectionResult {
    pub valid: bool,
    pub outcome: String,     // "OK" | "NG" | "FAULT"
    pub category_id: String, // "GOOD" | "UNWELDED" | "SKEW" | "UNKNOWN" | "FAULT"
    pub category_label: String,
    pub fault_code: Option<String>,
    pub reason: Option<String>,
    pub width: usize,
    pub height: usize,
    pub timings_ms: LidPkgTimings,
    // Node 1: shared_preprocess
    pub shared_bbox: Option<[usize; 4]>,
    pub shared_area_px: usize,
    // Node 2: objects
    pub skew_supported: bool,
    pub contained_supported: bool,
    pub independent_supports: bool,
    pub nominal_clearance_px: Option<f64>,
    pub family_minimum_px: Option<f64>,
    pub max_normal_residual_px: Option<f64>,
    pub side_margins_px: HashMap<String, f64>,
    // Node 3: unweld_analysis
    pub unwelded_supported: bool,
    pub welded_supported: bool,
    pub ring_bright_fraction: Option<f64>,
    pub min_side_bright_fraction: Option<f64>,
    pub ring_contrast_delta: Option<f64>,
    pub interior_median: Option<f64>,
    pub adaptive_bright_threshold: Option<f64>,
    pub band_pixels: usize,
    pub interior_pixels: usize,
    pub sides_bright_fraction: HashMap<String, f64>,
    // HMI-ready check values & vector overlays
    pub values_by_check: Value,
    pub overlays: Vec<Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LidPkgTimings {
    pub decode_ms: f64,
    pub shared_preprocess_ms: f64,
    pub objects_ms: f64,
    pub unweld_analysis_ms: f64,
    pub total_ms: f64,
}

// ── BMP Image Decoder (pure Rust, zero external crates) ───────────────────────

pub struct GrayImage {
    pub w: usize,
    pub h: usize,
    pub gray: Vec<u8>,
}

fn read_u32_le(bytes: &[u8], offset: usize) -> Result<u32, String> {
    let raw = bytes
        .get(offset..offset + 4)
        .ok_or("BMP 头被截断")?;
    Ok(u32::from_le_bytes(raw.try_into().unwrap()))
}

fn bgr_to_gray(b: u8, g: u8, r: u8) -> u8 {
    // OpenCV exact fixed-point BGR2GRAY weights: 0.114*B + 0.587*G + 0.299*R
    ((1868 * (b as u32) + 9617 * (g as u32) + 4899 * (r as u32) + 8192) >> 14) as u8
}

pub fn decode_bmp_gray(bytes: &[u8]) -> Result<GrayImage, String> {
    if bytes.get(..2) != Some(b"BM") {
        return Err("不是有效的 BMP 图像文件".into());
    }
    let dib = read_u32_le(bytes, 14)? as usize;
    let header_end = 14usize.checked_add(dib).ok_or("BMP DIB 头长度无效")?;
    let offset = read_u32_le(bytes, 10)? as usize;
    if dib < 40 || header_end > offset || offset > bytes.len() || bytes[26..28] != [1, 0] {
        return Err("不支持的 BMP 头格式".into());
    }
    let width = read_u32_le(bytes, 18)? as i32;
    let height = read_u32_le(bytes, 22)? as i32;
    if width <= 0 || height == 0 {
        return Err("BMP 尺寸无效".into());
    }
    let (w, h) = (width as usize, height.unsigned_abs() as usize);
    let count = w
        .checked_mul(h)
        .filter(|&c| c > 0 && c <= 32 * 1024 * 1024)
        .ok_or("BMP 像素规模超限")?;
    let bpp = u16::from_le_bytes(bytes[28..30].try_into().unwrap());
    let compression = read_u32_le(bytes, 30)?;
    let standard_bitfields = bpp == 32
        && compression == 3
        && offset >= 66
        && read_u32_le(bytes, 54)? == 0x00ff0000
        && read_u32_le(bytes, 58)? == 0x0000ff00
        && read_u32_le(bytes, 62)? == 0x000000ff;
    if !matches!(bpp, 8 | 24 | 32) || (compression != 0 && !standard_bitfields) {
        return Err(format!("不支持的 BMP 位深/压缩格式 (bpp={bpp}, comp={compression})"));
    }
    let channels = (bpp as usize) / 8;
    let stride = (w * channels + 3) & !3;
    let rows = bytes
        .get(offset..offset + stride * h)
        .ok_or("BMP 像素数据被截断")?;
    let palette = if bpp == 8 {
        let declared = read_u32_le(bytes, 46)? as usize;
        let entries = if declared == 0 { 256 } else { declared };
        if entries > 256 || offset - header_end < entries * 4 {
            return Err("BMP 调色板无效".into());
        }
        &bytes[header_end..header_end + entries * 4]
    } else {
        &[]
    };

    let mut gray = Vec::with_capacity(count);
    if bpp == 8
        && palette
            .chunks_exact(4)
            .enumerate()
            .all(|(i, e)| e[..3] == [i as u8; 3])
    {
        for y in 0..h {
            let row = if height < 0 { y } else { h - 1 - y };
            gray.extend_from_slice(&rows[row * stride..row * stride + w]);
        }
        return Ok(GrayImage { w, h, gray });
    }

    for y in 0..h {
        let row = if height < 0 { y } else { h - 1 - y };
        for px in rows[row * stride..row * stride + w * channels].chunks_exact(channels) {
            let g = if bpp == 8 {
                let idx = (px[0] as usize) * 4;
                let c = palette.get(idx..idx + 3).ok_or("BMP 调色板越界")?;
                bgr_to_gray(c[0], c[1], c[2])
            } else {
                bgr_to_gray(px[0], px[1], px[2])
            };
            gray.push(g);
        }
    }
    Ok(GrayImage { w, h, gray })
}

pub fn load_gray_image(path: &Path) -> Result<GrayImage, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("读取图像失败 {}: {e}", path.display()))?;
    if bytes.get(..2) == Some(b"BM") {
        return decode_bmp_gray(&bytes);
    }
    #[cfg(target_os = "macos")]
    {
        let tmp = std::env::temp_dir().join(format!(
            "agentcv-factory-sips-{}-{}.bmp",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let status = std::process::Command::new("/usr/bin/sips")
            .args(["-s", "format", "bmp"])
            .arg(path)
            .args(["--out"])
            .arg(&tmp)
            .output()
            .map_err(|e| format!("调用 sips 解码失败: {e}"))?;
        let res = if status.status.success() {
            std::fs::read(&tmp)
                .map_err(|e| e.to_string())
                .and_then(|b| decode_bmp_gray(&b))
        } else {
            Err("仅支持原生 BMP（非 BMP 转换失败）".into())
        };
        let _ = std::fs::remove_file(&tmp);
        return res;
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("当前纯原生终端仅支持直接解码 BMP 图像".into())
    }
}

// ── Image Processing Primitives (exact OpenCV-aligned math) ───────────────────

#[inline]
fn reflect101(mut idx: isize, len: usize) -> usize {
    if len <= 1 {
        return 0;
    }
    let max = (len - 1) as isize;
    while idx < 0 || idx > max {
        if idx < 0 {
            idx = -idx;
        }
        if idx > max {
            idx = 2 * max - idx;
        }
    }
    idx as usize
}

fn gaussian_kernel_1d(ksize: usize, sigma: f64) -> Vec<f64> {
    let half = (ksize / 2) as isize;
    let s = if sigma <= 0.0 {
        0.3 * (((ksize as f64) - 1.0) * 0.5 - 1.0) + 0.8
    } else {
        sigma
    };
    let denom = 2.0 * s * s;
    let mut k = Vec::with_capacity(ksize);
    let mut sum = 0.0;
    for i in -half..=half {
        let v = (-((i * i) as f64) / denom).exp();
        k.push(v);
        sum += v;
    }
    for v in &mut k {
        *v /= sum;
    }
    k
}

fn gaussian_blur_u8(src: &[u8], w: usize, h: usize, ksize_opt: Option<usize>, sigma: f64) -> Vec<u8> {
    let ksize = match ksize_opt {
        Some(k) if k > 0 => k | 1,
        _ => ((sigma * 3.0 * 2.0 + 1.0).round().max(1.0) as usize) | 1,
    };
    if ksize <= 1 || w == 0 || h == 0 {
        return src.to_vec();
    }
    let kernel = gaussian_kernel_1d(ksize, sigma);
    let half = (ksize / 2) as isize;
    let mut tmp = vec![0.0f64; w * h];
    // Horizontal pass
    for y in 0..h {
        let row_off = y * w;
        let row = &src[row_off..row_off + w];
        let out_row = &mut tmp[row_off..row_off + w];
        for x in 0..w {
            let mut acc = 0.0;
            for (ki, &kv) in kernel.iter().enumerate() {
                let sx = reflect101(x as isize + ki as isize - half, w);
                acc += (row[sx] as f64) * kv;
            }
            out_row[x] = acc;
        }
    }
    // Vertical pass
    let mut dst = vec![0u8; w * h];
    for y in 0..h {
        for x in 0..w {
            let mut acc = 0.0;
            for (ki, &kv) in kernel.iter().enumerate() {
                let sy = reflect101(y as isize + ki as isize - half, h);
                acc += tmp[sy * w + x] * kv;
            }
            dst[y * w + x] = acc.round().clamp(0.0, 255.0) as u8;
        }
    }
    dst
}

fn morph_rect_binary(src: &[u8], w: usize, h: usize, ksize: usize, dilate: bool) -> Vec<u8> {
    let r = (ksize / 2) as isize;
    let mut tmp = vec![0u8; w * h];
    let target = if dilate { 255u8 } else { 0u8 };
    let other = if dilate { 0u8 } else { 255u8 };

    // Horizontal pass using prefix sums of target count (O(W*H))
    let mut pref = vec![0i32; w + 1];
    for y in 0..h {
        let row = &src[y * w..(y + 1) * w];
        pref[0] = 0;
        for x in 0..w {
            pref[x + 1] = pref[x] + i32::from(row[x] == target);
        }
        let out = &mut tmp[y * w..(y + 1) * w];
        for x in 0..w {
            let x0 = (x as isize - r).max(0) as usize;
            let x1 = ((x as isize + r + 1).min(w as isize)) as usize;
            out[x] = if pref[x1] - pref[x0] > 0 { target } else { other };
        }
    }

    // Vertical pass using column prefix sums
    let mut dst = vec![0u8; w * h];
    let mut vpref = vec![0i32; h + 1];
    for x in 0..w {
        vpref[0] = 0;
        for y in 0..h {
            vpref[y + 1] = vpref[y] + i32::from(tmp[y * w + x] == target);
        }
        for y in 0..h {
            let y0 = (y as isize - r).max(0) as usize;
            let y1 = ((y as isize + r + 1).min(h as isize)) as usize;
            dst[y * w + x] = if vpref[y1] - vpref[y0] > 0 { target } else { other };
        }
    }
    dst
}

struct ConnectedComponent {
    bbox: [usize; 4], // [x, y, w, h]
    area: usize,
    centroid: [f64; 2],
}

fn connected_components_8(bw: &[u8], w: usize, h: usize) -> Vec<ConnectedComponent> {
    let mut visited = vec![0u8; w * h];
    let mut queue = Vec::new();
    let mut comps = Vec::new();
    let dirs: [(isize, isize); 8] = [
        (-1, -1), (0, -1), (1, -1),
        (-1, 0),           (1, 0),
        (-1, 1),  (0, 1),  (1, 1),
    ];

    for sy in 0..h {
        for sx in 0..w {
            let start = sy * w + sx;
            if bw[start] == 0 || visited[start] != 0 {
                continue;
            }
            visited[start] = 1;
            queue.clear();
            queue.push((sx, sy));
            let mut head = 0usize;
            let (mut min_x, mut min_y, mut max_x, mut max_y) = (sx, sy, sx, sy);
            let mut area = 0usize;
            let (mut sum_x, mut sum_y) = (0u64, 0u64);

            while head < queue.len() {
                let (cx, cy) = queue[head];
                head += 1;
                area += 1;
                sum_x += cx as u64;
                sum_y += cy as u64;
                min_x = min_x.min(cx);
                max_x = max_x.max(cx);
                min_y = min_y.min(cy);
                max_y = max_y.max(cy);

                for &(dx, dy) in &dirs {
                    let nx = cx as isize + dx;
                    let ny = cy as isize + dy;
                    if nx >= 0 && ny >= 0 && nx < w as isize && ny < h as isize {
                        let (ux, uy) = (nx as usize, ny as usize);
                        let nidx = uy * w + ux;
                        if bw[nidx] != 0 && visited[nidx] == 0 {
                            visited[nidx] = 1;
                            queue.push((ux, uy));
                        }
                    }
                }
            }

            comps.push(ConnectedComponent {
                bbox: [min_x, min_y, max_x - min_x + 1, max_y - min_y + 1],
                area,
                centroid: [sum_x as f64 / area as f64, sum_y as f64 / area as f64],
            });
        }
    }
    comps
}

#[inline]
fn remap_bilinear(gray: &[u8], w: usize, h: usize, x: f64, y: f64) -> f64 {
    if !x.is_finite() || !y.is_finite() {
        return 0.0;
    }
    // OpenCV INTER_LINEAR with BORDER_CONSTANT = 0
    if x < 0.0 || y < 0.0 || x > (w as f64 - 1.0) || y > (h as f64 - 1.0) {
        return 0.0;
    }
    let x0 = x.floor() as usize;
    let y0 = y.floor() as usize;
    let x1 = (x0 + 1).min(w - 1);
    let y1 = (y0 + 1).min(h - 1);
    let fx = x - x0 as f64;
    let fy = y - y0 as f64;
    let v00 = gray[y0 * w + x0] as f64;
    let v10 = gray[y0 * w + x1] as f64;
    let v01 = gray[y1 * w + x0] as f64;
    let v11 = gray[y1 * w + x1] as f64;
    let top = v00 + (v10 - v00) * fx;
    let bot = v01 + (v11 - v01) * fx;
    top + (bot - top) * fy
}

fn gradient_1d(v: &[f64]) -> Vec<f64> {
    let n = v.len();
    if n == 0 {
        return Vec::new();
    }
    if n == 1 {
        return vec![0.0];
    }
    let mut g = vec![0.0; n];
    g[0] = v[1] - v[0];
    for i in 1..n - 1 {
        g[i] = 0.5 * (v[i + 1] - v[i - 1]);
    }
    g[n - 1] = v[n - 1] - v[n - 2];
    g
}

fn median_slice(values: &[f64]) -> f64 {
    let mut buf: Vec<f64> = values.iter().copied().filter(|v| v.is_finite()).collect();
    if buf.is_empty() {
        return f64::NAN;
    }
    buf.sort_by(f64::total_cmp);
    let mid = buf.len() / 2;
    if buf.len() % 2 == 0 {
        0.5 * (buf[mid - 1] + buf[mid])
    } else {
        buf[mid]
    }
}

fn quantile_slice(values: &[f64], q: f64) -> f64 {
    let mut buf: Vec<f64> = values.iter().copied().filter(|v| v.is_finite()).collect();
    if buf.is_empty() {
        return f64::NAN;
    }
    buf.sort_by(f64::total_cmp);
    if buf.len() == 1 {
        return buf[0];
    }
    let pos = q.clamp(0.0, 1.0) * (buf.len() - 1) as f64;
    let lo = pos.floor() as usize;
    let hi = pos.ceil() as usize;
    let frac = pos - lo as f64;
    buf[lo] + (buf[hi] - buf[lo]) * frac
}

fn polyfit_line(xs: &[f64], ys: &[f64]) -> Option<(f64, f64)> {
    let n = xs.len();
    if n < 2 || ys.len() != n {
        return None;
    }
    let mean_x = xs.iter().sum::<f64>() / n as f64;
    let mean_y = ys.iter().sum::<f64>() / n as f64;
    let mut num = 0.0;
    let mut den = 0.0;
    for (&x, &y) in xs.iter().zip(ys.iter()) {
        let dx = x - mean_x;
        num += dx * (y - mean_y);
        den += dx * dx;
    }
    if den.abs() < 1e-12 {
        return Some((0.0, mean_y));
    }
    let slope = num / den;
    let intercept = mean_y - slope * mean_x;
    Some((slope, intercept))
}

// Exact L2 Euclidean Distance Transform (Felzenszwalb-Huttenlocher separable parabola envelope)
fn squared_edt_line(input: &[f64], output: &mut [f64], sites: &mut Vec<usize>, cuts: &mut Vec<f64>) {
    sites.clear();
    cuts.clear();
    for (x, &value) in input.iter().enumerate() {
        if !value.is_finite() {
            continue;
        }
        let xf = x as f64;
        loop {
            let Some(&prev) = sites.last() else {
                sites.push(x);
                cuts.push(f64::NEG_INFINITY);
                break;
            };
            let pf = prev as f64;
            let cut = ((value + xf * xf) - (input[prev] + pf * pf)) / (2.0 * (xf - pf));
            if cut <= *cuts.last().unwrap() {
                sites.pop();
                cuts.pop();
            } else {
                sites.push(x);
                cuts.push(cut);
                break;
            }
        }
    }
    if sites.is_empty() {
        output.fill(f64::INFINITY);
        return;
    }
    let mut k = 0usize;
    for (x, out) in output.iter_mut().enumerate() {
        let xf = x as f64;
        while k + 1 < sites.len() && cuts[k + 1] < xf {
            k += 1;
        }
        let site = sites[k];
        let dx = xf - site as f64;
        *out = dx * dx + input[site];
    }
}

fn distance_transform_l2(mask: &[u8], w: usize, h: usize) -> Vec<f32> {
    let size = w * h;
    if size == 0 {
        return Vec::new();
    }
    let extent = w.max(h);
    let mut rows = vec![0.0; size];
    let mut input = vec![0.0; extent];
    let mut output = vec![0.0; extent];
    let mut sites = Vec::with_capacity(extent);
    let mut cuts = Vec::with_capacity(extent);
    for (src, dst) in mask.chunks_exact(w).zip(rows.chunks_exact_mut(w)) {
        for (n, &px) in input.iter_mut().zip(src) {
            *n = if px == 0 { 0.0 } else { f64::INFINITY };
        }
        squared_edt_line(&input[..w], dst, &mut sites, &mut cuts);
    }
    let mut res = vec![0.0f32; size];
    for x in 0..w {
        for y in 0..h {
            input[y] = rows[y * w + x];
        }
        squared_edt_line(&input[..h], &mut output[..h], &mut sites, &mut cuts);
        for y in 0..h {
            res[y * w + x] = output[y].sqrt() as f32;
        }
    }
    res
}

fn extract_boundary_points(mask: &[u8], w: usize, h: usize) -> Vec<(f64, f64)> {
    let size = w * h;
    let Some(first) = mask.iter().position(|&px| px != 0) else {
        return Vec::new();
    };
    let start = ((first % w) as isize, (first / w) as isize);
    let dirs = [
        (-1, 0), (-1, -1), (0, -1), (1, -1),
        (1, 0), (1, 1), (0, 1), (-1, 1),
    ];
    let active = |x: isize, y: isize| {
        x >= 0 && y >= 0 && x < w as isize && y < h as isize && mask[y as usize * w + x as usize] != 0
    };
    let mut points = vec![(start.0 as f64, start.1 as f64)];
    let mut current = start;
    let mut direction = 0usize;
    let mut first_step = None;
    for _ in 0..size.saturating_mul(8) {
        let Some(next) = (0..8).map(|k| (direction + k) % 8).find(|&k| {
            let (dx, dy) = dirs[k];
            active(current.0 + dx, current.1 + dy)
        }) else {
            break;
        };
        if current == start && first_step == Some(next) {
            break;
        }
        first_step.get_or_insert(next);
        current = (current.0 + dirs[next].0, current.1 + dirs[next].1);
        direction = (next + 5) % 8;
        if current != start {
            points.push((current.0 as f64, current.1 as f64));
        }
    }
    points
}

// ── Node 1: shared_preprocess ─────────────────────────────────────────────────

struct SharedPreprocessOut {
    bbox: Option<[usize; 4]>,
    area_px: usize,
}

fn run_shared_preprocess(gray: &[u8], w: usize, h: usize, seed_level: u8, min_area: usize) -> SharedPreprocessOut {
    let blur = gaussian_blur_u8(gray, w, h, Some(5), 1.2);
    let bw: Vec<u8> = blur.iter().map(|&v| if v > seed_level { 255 } else { 0 }).collect();
    // MORPH_CLOSE (dilate then erode) then MORPH_OPEN (erode then dilate) with 15x15 rect
    let closed = morph_rect_binary(&morph_rect_binary(&bw, w, h, 15, true), w, h, 15, false);
    let opened = morph_rect_binary(&morph_rect_binary(&closed, w, h, 15, false), w, h, 15, true);
    let comps = connected_components_8(&opened, w, h);

    let mut best: Option<ConnectedComponent> = None;
    let mut best_score = -1e18f64;
    for c in comps {
        if c.area < min_area {
            continue;
        }
        let dx = c.centroid[0] - (w as f64) * 0.5;
        let dy = c.centroid[1] - (h as f64) * 0.5;
        let dist = (dx * dx + dy * dy).sqrt();
        let score = (c.area as f64) - dist * 500.0;
        if score > best_score {
            best_score = score;
            best = Some(c);
        }
    }
    match best {
        Some(c) => SharedPreprocessOut {
            bbox: Some(c.bbox),
            area_px: c.area,
        },
        None => SharedPreprocessOut {
            bbox: None,
            area_px: 0,
        },
    }
}

// ── Node 2: objects (full multi-sigma coherent Lid/Pkg geometry) ──────────────

#[derive(Clone, Debug)]
struct ScanLine {
    pos: f64,
    slope: f64,
    strength: f64,
    supported_flank: Option<EdgeInfo>,
}

#[derive(Clone, Debug)]
struct EdgeInfo {
    pos: f64,
    slope: f64,
    kind: &'static str, // "measured" | "measured-separator" | "estimated"
    edge_interval_px: f64,
    points: Vec<[f64; 2]>,
    rms: f64,
    coverage: f64,
    separator_contrast: f64,
}

#[derive(Clone, Debug)]
struct JointCandidate {
    score: f64,
    lines: [ScanLine; 4],
}

#[derive(Clone, Debug)]
struct PoseModel {
    cx: f64,
    cy: f64,
    w: f64,
    h: f64,
    theta: f64,
    r: f64,
    normal_residual_px: [f64; 4],
    measured_sides: [bool; 4],
    traced_radius: Option<f64>,
    traced_outline: Option<Vec<[f64; 2]>>,
}

#[derive(Clone, Debug)]
struct RadiusFitInfo {
    score: f64,
    coverage: f64,
    supported_corners: usize,
    family_radius_range: [f64; 2],
    per_corner_score: [Option<f64>; 4],
}

#[derive(Clone, Debug)]
struct EdgeTrial {
    sigma: f64,
    joint: Vec<JointCandidate>,
    lid: [EdgeInfo; 4],
    pkg: [EdgeInfo; 4],
    margins: [f64; 4],
    visible_pkg_sides: Vec<Side>,
    pkg_anchor_valid: bool,
}

#[derive(Clone, Debug)]
struct CoherentCandidate {
    candidate_index: usize,
    sigma: f64,
    lid_model: Option<PoseModel>,
    pkg_model: Option<PoseModel>,
    score: Option<f64>,
    min_clearance_px: Option<f64>,
    minimum_point: Option<[f64; 2]>,
    family_minimum_px: Option<f64>,
    max_measured_normal_residual_px: Option<f64>,
    quality: bool,
    independent: bool,
    visible_pkg_sides: Vec<Side>,
    lid_edges: [EdgeInfo; 4],
    pkg_edges: [EdgeInfo; 4],
}

fn locate_objects_bbox(g: &[u8], w: usize, h: usize, seed_level: u8) -> Option<[usize; 4]> {
    let bw: Vec<u8> = g.iter().map(|&v| if v > seed_level { 255 } else { 0 }).collect();
    let comps = connected_components_8(&bw, w, h);
    comps.into_iter().max_by_key(|c| c.area).map(|c| c.bbox)
}

fn sample_strip(
    g: &[u8],
    w: usize,
    h: usize,
    side: Side,
    pos: f64,
    slope: f64,
    bbox: [usize; 4],
    normal_radius: i32,
) -> (Vec<f64>, Vec<f64>, Vec<f64>, Vec<Vec<f64>>) {
    let [bx, by, bw, bh] = bbox;
    let hz = side.is_horizontal();
    let mid = if hz {
        bx as f64 + bw as f64 * 0.5
    } else {
        by as f64 + bh as f64 * 0.5
    };
    let t_start = if hz {
        bx as f64 + 0.22 * bw as f64
    } else {
        by as f64 + 0.22 * bh as f64
    };
    let t_end = if hz {
        bx as f64 + 0.78 * bw as f64
    } else {
        by as f64 + 0.78 * bh as f64
    };
    let n_tang = 121usize;
    let tang: Vec<f64> = (0..n_tang)
        .map(|i| t_start + (t_end - t_start) * (i as f64) / ((n_tang - 1) as f64))
        .collect();
    let n0 = (pos - normal_radius as f64).floor() as i32;
    let n1 = (pos + normal_radius as f64).ceil() as i32;
    let normal: Vec<f64> = (n0..=n1).map(|v| v as f64).collect();
    let nn = normal.len();
    let mut profiles = vec![vec![0.0; nn]; n_tang];
    let mut mean_prof = vec![0.0; nn];
    for (ti, &tv) in tang.iter().enumerate() {
        let shift = slope * (tv - mid);
        for (ni, &nv) in normal.iter().enumerate() {
            let coord_n = nv + shift;
            let val = if hz {
                remap_bilinear(g, w, h, tv, coord_n)
            } else {
                remap_bilinear(g, w, h, coord_n, tv)
            };
            profiles[ti][ni] = val;
            mean_prof[ni] += val;
        }
    }
    for v in &mut mean_prof {
        *v /= n_tang as f64;
    }
    (normal, mean_prof, tang, profiles)
}

fn scan_all_sides(g: &[u8], w: usize, h: usize, bbox: [usize; 4]) -> [Vec<ScanLine>; 4] {
    let [bx, by, bw, bh] = bbox;
    let cx = bx as f64 + bw as f64 * 0.5;
    let cy = by as f64 + bh as f64 * 0.5;
    let normal_range = 70i32;
    let n_tang = 121usize;

    let mut out_all: [Vec<ScanLine>; 4] = [Vec::new(), Vec::new(), Vec::new(), Vec::new()];
    for side in SIDES {
        let hz = side.is_horizontal();
        let base = match side {
            Side::Top => by as i32,
            Side::Bottom => (by + bh) as i32,
            Side::Left => bx as i32,
            Side::Right => (bx + bw) as i32,
        };
        let normal: Vec<f64> = ((base - normal_range)..(base + normal_range))
            .map(|v| v as f64)
            .collect();
        let nn = normal.len();
        let t_start = if hz {
            bx as f64 + 0.22 * bw as f64
        } else {
            by as f64 + 0.22 * bh as f64
        };
        let t_end = if hz {
            bx as f64 + 0.78 * bw as f64
        } else {
            by as f64 + 0.78 * bh as f64
        };
        let tang: Vec<f64> = (0..n_tang)
            .map(|i| t_start + (t_end - t_start) * (i as f64) / ((n_tang - 1) as f64))
            .collect();
        let mid = if hz { cx } else { cy };
        let sign = side.inward_sign();

        let mut cands = Vec::new();
        let mut p = vec![0.0; nn];
        let mut k = 0i32;
        while k <= 60 {
            let slope = -0.06 + (k as f64) * 0.002;
            k += 1;
            p.fill(0.0);
            for &tv in &tang {
                let shift = slope * (tv - mid);
                for (ni, &nv) in normal.iter().enumerate() {
                    let cn = nv + shift;
                    p[ni] += if hz {
                        remap_bilinear(g, w, h, tv, cn)
                    } else {
                        remap_bilinear(g, w, h, cn, tv)
                    };
                }
            }
            for v in &mut p {
                *v /= n_tang as f64;
            }
            let grad = gradient_1d(&p);
            for j in 9..(nn - 9) {
                let zj = sign * grad[j];
                if zj <= 3.0 {
                    continue;
                }
                let local_max = (j - 2..=j + 2)
                    .map(|idx| sign * grad[idx])
                    .fold(f64::NEG_INFINITY, f64::max);
                if zj >= local_max {
                    cands.push(ScanLine {
                        pos: normal[j],
                        slope,
                        strength: zj,
                        supported_flank: None,
                    });
                }
            }
        }

        cands.sort_by(|a, b| b.strength.total_cmp(&a.strength));
        let mut nms: Vec<ScanLine> = Vec::new();
        for c in cands {
            if nms.iter().all(|r| (c.pos - r.pos).abs() > 4.0) {
                nms.push(c);
                if nms.len() == 7 {
                    break;
                }
            }
        }
        out_all[side.idx()] = nms;
    }
    out_all
}

fn choose_joint(rows: &[Vec<ScanLine>; 4]) -> Vec<JointCandidate> {
    let mut cands = Vec::new();
    for ts in &rows[0] {
        for bs in &rows[1] {
            for ls in &rows[2] {
                for rs in &rows[3] {
                    let wd = rs.pos - ls.pos;
                    let ht = bs.pos - ts.pos;
                    let aa = [ts.slope, bs.slope, -ls.slope, -rs.slope];
                    let mean_a = aa.iter().sum::<f64>() * 0.25;
                    let var_a = aa.iter().map(|v| (v - mean_a).powi(2)).sum::<f64>() * 0.25;
                    let ad = var_a.sqrt();
                    let score = ts.strength.max(1.0).ln()
                        + bs.strength.max(1.0).ln()
                        + ls.strength.max(1.0).ln()
                        + rs.strength.max(1.0).ln()
                        - ((wd - 683.0) / 10.0).powi(2)
                        - ((ht - 529.0) / 12.0).powi(2)
                        - (ad / 0.015).powi(2);
                    cands.push(JointCandidate {
                        score,
                        lines: [ts.clone(), bs.clone(), ls.clone(), rs.clone()],
                    });
                }
            }
        }
    }
    cands.sort_by(|a, b| b.score.total_cmp(&a.score));
    cands.truncate(5);
    cands
}

fn exterior_edge(g: &[u8], w: usize, h: usize, side: Side, bbox: [usize; 4]) -> EdgeInfo {
    let [bx, by, bw, bh] = bbox;
    let hz = side.is_horizontal();
    let base = match side {
        Side::Top => by as f64,
        Side::Bottom => (by + bh) as f64,
        Side::Left => bx as f64,
        Side::Right => (bx + bw) as f64,
    };
    let (normal, _, tang, profiles) = sample_strip(g, w, h, side, base, 0.0, bbox, 70);
    let mut xs = Vec::new();
    let mut ys = Vec::new();
    for (ti, prof) in profiles.iter().enumerate() {
        let hit = if matches!(side, Side::Top | Side::Left) {
            prof.iter().position(|&v| v > 80.0)
        } else {
            prof.iter().rposition(|&v| v > 80.0)
        };
        if let Some(j) = hit {
            xs.push(tang[ti]);
            ys.push(normal[j]);
        }
    }
    if xs.len() < 2 {
        return EdgeInfo {
            pos: base,
            slope: 0.0,
            kind: "measured",
            edge_interval_px: 3.0,
            points: Vec::new(),
            rms: f64::INFINITY,
            coverage: 0.0,
            separator_contrast: 0.0,
        };
    }
    let (mut slope, mut intercept) = polyfit_line(&xs, &ys).unwrap_or((0.0, base));
    let mut keep = vec![true; xs.len()];
    for _ in 0..3 {
        let errs: Vec<f64> = xs
            .iter()
            .zip(ys.iter())
            .map(|(&x, &y)| (y - (slope * x + intercept)).abs())
            .collect();
        let mad = median_slice(&errs);
        let thresh = (3.0 * mad).max(2.0);
        let next_keep: Vec<bool> = errs.iter().map(|&e| e < thresh).collect();
        let kx: Vec<f64> = xs.iter().zip(&next_keep).filter(|(_, &k)| k).map(|(&x, _)| x).collect();
        let ky: Vec<f64> = ys.iter().zip(&next_keep).filter(|(_, &k)| k).map(|(&y, _)| y).collect();
        if kx.len() >= 2 {
            keep = next_keep;
            if let Some((s, ic)) = polyfit_line(&kx, &ky) {
                slope = s;
                intercept = ic;
            }
        }
    }
    let mid = if hz {
        bx as f64 + bw as f64 * 0.5
    } else {
        by as f64 + bh as f64 * 0.5
    };
    let pos = slope * mid + intercept;
    let mut sq_sum = 0.0;
    let mut kept_cnt = 0usize;
    let mut points = Vec::new();
    for ((&x, &y), &k) in xs.iter().zip(ys.iter()).zip(keep.iter()) {
        if k {
            kept_cnt += 1;
            let e = y - (slope * x + intercept);
            sq_sum += e * e;
            points.push(if hz { [x, y] } else { [y, x] });
        }
    }
    let rms = if kept_cnt > 0 {
        (sq_sum / kept_cnt as f64).sqrt()
    } else {
        f64::INFINITY
    };
    let coverage = kept_cnt as f64 / xs.len() as f64;
    EdgeInfo {
        pos,
        slope,
        kind: "measured",
        edge_interval_px: 3.0,
        points,
        rms,
        coverage,
        separator_contrast: 0.0,
    }
}

fn split_thirds(len: usize) -> [(usize, usize); 3] {
    let base = len / 3;
    let rem = len % 3;
    let s0 = base + usize::from(rem > 0);
    let s1 = base + usize::from(rem > 1);
    [(0, s0), (s0, s0 + s1), (s0 + s1, len)]
}

fn lid_rim_flank(g: &[u8], w: usize, h: usize, side: Side, rim: &ScanLine, bbox: [usize; 4]) -> Option<EdgeInfo> {
    let (normal, _, tang, profiles) = sample_strip(g, w, h, side, rim.pos, rim.slope, bbox, 8);
    let center = bbox[1] as f64 + bbox[3] as f64 * 0.5;
    let polarity = if side == Side::Left { 1.0 } else { -1.0 };
    let candidates: Vec<usize> = normal
        .iter()
        .enumerate()
        .filter(|(_, &n)| (n - rim.pos).abs() <= 3.0)
        .map(|(i, _)| i)
        .collect();
    if candidates.is_empty() {
        return None;
    }
    let mut positions = Vec::with_capacity(3);
    let mut support = Vec::with_capacity(3);
    let nn = normal.len();
    for (a, b) in split_thirds(profiles.len()) {
        if a >= b {
            return None;
        }
        let mut med_strip = vec![0.0; nn];
        let mut col = Vec::with_capacity(b - a);
        for j in 0..nn {
            col.clear();
            for row in &profiles[a..b] {
                col.push(row[j]);
            }
            med_strip[j] = median_slice(&col);
        }
        let grad: Vec<f64> = gradient_1d(&med_strip).into_iter().map(|v| polarity * v).collect();
        let peak = *candidates
            .iter()
            .max_by(|&&i, &&j| grad[i].total_cmp(&grad[j]))?;
        if grad[peak] < 12.0 || peak == 0 || peak + 1 >= nn {
            return None;
        }
        let (ga, gb, gc) = (grad[peak - 1], grad[peak], grad[peak + 1]);
        let curv = ga - 2.0 * gb + gc;
        let frac = if curv < 0.0 {
            (0.5 * (ga - gc) / curv).clamp(-0.5, 0.5)
        } else {
            0.0
        };
        let pos = normal[peak] + frac;
        let y = median_slice(&tang[a..b]);
        positions.push(pos);
        support.push([pos + rim.slope * (y - center), y]);
    }
    let pmax = positions.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let pmin = positions.iter().copied().fold(f64::INFINITY, f64::min);
    if pmax - pmin > 2.0 {
        return None;
    }
    Some(EdgeInfo {
        pos: median_slice(&positions),
        slope: rim.slope,
        kind: "measured",
        edge_interval_px: 3.0,
        points: support,
        rms: 0.0,
        coverage: 1.0,
        separator_contrast: 0.0,
    })
}

fn weak_pkg_flank(
    g: &[u8],
    w: usize,
    h: usize,
    side: Side,
    rim: &ScanLine,
    bbox: [usize; 4],
    min_separation: f64,
) -> Option<EdgeInfo> {
    let (mut normal, _, _, mut profiles) = sample_strip(g, w, h, side, rim.pos, rim.slope, bbox, 24);
    if side == Side::Left {
        normal.reverse();
        for row in &mut profiles {
            row.reverse();
        }
    }
    let direction = if side == Side::Left { -1.0 } else { 1.0 };
    let nn = normal.len();
    let peaks: Vec<usize> = (0..nn)
        .filter(|&i| {
            let off = direction * (normal[i] - rim.pos);
            off > min_separation && off <= 13.0
        })
        .collect();
    let slopes: Vec<usize> = (0..nn)
        .filter(|&i| {
            let off = direction * (normal[i] - rim.pos);
            off > min_separation && off <= 19.0
        })
        .collect();
    if peaks.is_empty() {
        return None;
    }
    let mut positions = Vec::with_capacity(3);
    for (a, b) in split_thirds(profiles.len()) {
        if a >= b {
            return None;
        }
        let mut prof = vec![0.0; nn];
        let mut col = Vec::with_capacity(b - a);
        for j in 0..nn {
            col.clear();
            for row in &profiles[a..b] {
                col.push(row[j]);
            }
            prof[j] = median_slice(&col);
        }
        let peak = *peaks.iter().max_by(|&&i, &&j| prof[i].total_cmp(&prof[j]))?;
        if peak < 4 || peak + 8 > nn {
            return None;
        }
        let sh_in = prof[peak - 4..peak - 1]
            .iter()
            .copied()
            .fold(f64::INFINITY, f64::min);
        let sh_out = prof[peak + 4..peak + 8]
            .iter()
            .copied()
            .fold(f64::INFINITY, f64::min);
        if prof[peak] - sh_in < 8.0 || prof[peak] - sh_out < 8.0 {
            return None;
        }
        let outer: Vec<usize> = slopes
            .iter()
            .copied()
            .filter(|&s| s > peak && s >= 1 && s + 1 < nn)
            .collect();
        if outer.is_empty() {
            return None;
        }
        let best_out = *outer
            .iter()
            .max_by(|&&i, &&j| (prof[i - 1] - prof[i + 1]).total_cmp(&(prof[j - 1] - prof[j + 1])))?;
        positions.push(normal[best_out]);
    }
    let pmax = positions.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let pmin = positions.iter().copied().fold(f64::INFINITY, f64::min);
    if pmax - pmin > 3.0 {
        return None;
    }
    Some(EdgeInfo {
        pos: median_slice(&positions),
        slope: rim.slope,
        kind: "estimated",
        edge_interval_px: 11.0,
        points: Vec::new(),
        rms: f64::INFINITY,
        coverage: 0.0,
        separator_contrast: 0.0,
    })
}

fn choose_supported_rims(
    g: &[u8],
    w: usize,
    h: usize,
    bbox: [usize; 4],
    rows: &[Vec<ScanLine>; 4],
) -> Vec<JointCandidate> {
    let joint = choose_joint(rows);
    if joint.is_empty() {
        return joint;
    }
    let mut constrained = rows.clone();
    let mut changed = [false; 4];

    for (side, outward) in [(Side::Left, -1.0), (Side::Right, 1.0)] {
        let s = side.idx();
        if rows[s].is_empty() {
            continue;
        }
        let picked = &joint[0].lines[s];
        let rim = &rows[s][0];
        let separation = outward * (rim.pos - picked.pos);
        if separation <= 6.0 || rim.strength < 4.0 * picked.strength {
            continue;
        }
        let outer = exterior_edge(g, w, h, side, bbox);
        if (outer.pos - rim.pos).abs() > 3.0 {
            continue;
        }
        if lid_rim_flank(g, w, h, side, rim, bbox).is_some() {
            constrained[s] = vec![rim.clone()];
            changed[s] = true;
        }
    }

    if changed.iter().all(|&c| !c) {
        return joint;
    }

    for side in [Side::Left, Side::Right] {
        let s = side.idx();
        let picked = &joint[0].lines[s];
        let is_top_row = !rows[s].is_empty()
            && (picked.pos - rows[s][0].pos).abs() < 1e-9
            && (picked.slope - rows[s][0].slope).abs() < 1e-9;
        if !changed[s] && is_top_row {
            let outer = exterior_edge(g, w, h, side, bbox);
            if (outer.pos - picked.pos).abs() <= 3.0 {
                constrained[s] = vec![picked.clone()];
                changed[s] = true;
                continue;
            }
            let outward = if side == Side::Left { -1.0 } else { 1.0 };
            let gap = outward * (outer.pos - picked.pos);
            if !(gap > 0.0 && gap <= 6.0) {
                continue;
            }
            let has_neighbor = rows[s][1..]
                .iter()
                .any(|q| {
                    let dist = outward * (q.pos - outer.pos);
                    dist >= 0.0 && dist <= 6.0
                });
            if !has_neighbor {
                continue;
            }
            if let Some(flank) = lid_rim_flank(g, w, h, side, picked, bbox) {
                let mut cloned = picked.clone();
                cloned.supported_flank = Some(flank);
                constrained[s] = vec![cloned];
                changed[s] = true;
            }
        }
    }

    choose_joint(&constrained)
}

fn refine_lid_edge(
    g: &[u8],
    w: usize,
    h: usize,
    side: Side,
    line: &ScanLine,
    ext: &EdgeInfo,
    bbox: [usize; 4],
) -> EdgeInfo {
    if let Some(ref flank) = line.supported_flank {
        return flank.clone();
    }
    let sign = side.outward_sign();
    let (normal, mean_p, tang, profiles) = sample_strip(g, w, h, side, line.pos, line.slope, bbox, 18);
    if (ext.pos - line.pos).abs() < 5.0 {
        return EdgeInfo {
            kind: "measured",
            edge_interval_px: 3.0,
            ..ext.clone()
        };
    }
    let nn = normal.len();
    let mut cand = Vec::new();
    for j in 2..(nn.saturating_sub(2)) {
        let off = (normal[j] - line.pos) * sign;
        if off >= 1.0 && off <= 9.0 {
            let local_min = mean_p[j - 2..=j + 2]
                .iter()
                .copied()
                .fold(f64::INFINITY, f64::min);
            if mean_p[j] <= local_min {
                cand.push(j);
            }
        }
    }
    if let Some(&j) = cand.iter().min_by(|&&a, &&b| mean_p[a].total_cmp(&mean_p[b])) {
        let lo_max = mean_p[j.saturating_sub(7)..j]
            .iter()
            .copied()
            .fold(f64::NEG_INFINITY, f64::max);
        let hi_max = mean_p[(j + 1)..(j + 8).min(nn)]
            .iter()
            .copied()
            .fold(f64::NEG_INFINITY, f64::max);
        let strength = lo_max.min(hi_max) - mean_p[j];
        if strength >= 6.0 {
            let hz = side.is_horizontal();
            let mid = if hz {
                bbox[0] as f64 + bbox[2] as f64 * 0.5
            } else {
                bbox[1] as f64 + bbox[3] as f64 * 0.5
            };
            let mut pts = Vec::with_capacity(tang.len());
            let k0 = j.saturating_sub(3).max(1);
            let k1 = (j + 4).min(nn - 1);
            for (ti, prof) in profiles.iter().enumerate() {
                let mut best_k = k0;
                for k in k0..k1 {
                    if prof[k] < prof[best_k] {
                        best_k = k;
                    }
                }
                let nval = normal[best_k] + line.slope * (tang[ti] - mid);
                pts.push(if hz { [tang[ti], nval] } else { [nval, tang[ti]] });
            }
            return EdgeInfo {
                pos: normal[j],
                slope: line.slope,
                kind: "measured-separator",
                edge_interval_px: 3.0,
                points: pts,
                rms: 0.0,
                coverage: 1.0,
                separator_contrast: strength,
            };
        }
    }
    EdgeInfo {
        pos: line.pos + sign * 3.0,
        slope: line.slope,
        kind: "estimated",
        edge_interval_px: 6.0,
        points: Vec::new(),
        rms: f64::INFINITY,
        coverage: 0.0,
        separator_contrast: 0.0,
    }
}

fn linepoints(side: Side, pos: f64, slope: f64, bbox: [usize; 4]) -> [[f64; 2]; 2] {
    let [bx, by, bw, bh] = bbox;
    let hz = side.is_horizontal();
    let mid = if hz {
        bx as f64 + bw as f64 * 0.5
    } else {
        by as f64 + bh as f64 * 0.5
    };
    let a = if hz {
        bx as f64 + 0.22 * bw as f64
    } else {
        by as f64 + 0.22 * bh as f64
    };
    let b = if hz {
        bx as f64 + 0.78 * bw as f64
    } else {
        by as f64 + 0.78 * bh as f64
    };
    let pa = pos + slope * (a - mid);
    let pb = pos + slope * (b - mid);
    if hz {
        [[a, pa], [b, pb]]
    } else {
        [[pa, a], [pb, b]]
    }
}

fn rot_pt(p: [f64; 2], theta: f64) -> [f64; 2] {
    // Equivalent to p @ [[c, -s], [s, c]] = [p.x*c + p.y*s, -p.x*s + p.y*c]
    let (s, c) = theta.sin_cos();
    [p[0] * c + p[1] * s, -p[0] * s + p[1] * c]
}

fn rot_t_pt(p: [f64; 2], theta: f64) -> [f64; 2] {
    // Equivalent to p @ [[c, s], [-s, c]] = [p.x*c - p.y*s, p.x*s + p.y*c]
    let (s, c) = theta.sin_cos();
    [p[0] * c - p[1] * s, p[0] * s + p[1] * c]
}

fn pose_from_edges(edges: &[EdgeInfo; 4], bbox: [usize; 4]) -> Option<PoseModel> {
    let slopes: Vec<f64> = SIDES
        .iter()
        .filter(|&&s| edges[s.idx()].kind != "estimated")
        .map(|&s| (if s.is_horizontal() { 1.0 } else { -1.0 }) * edges[s.idx()].slope)
        .collect();
    if slopes.is_empty() || slopes.iter().any(|v| !v.is_finite()) {
        return None;
    }
    let theta = median_slice(&slopes).atan();
    let mut loc = [0.0; 4];
    let mut residual = [0.0; 4];
    let mut measured = [false; 4];
    for side in SIDES {
        let s = side.idx();
        let q = &edges[s];
        let fallback = linepoints(side, q.pos, q.slope, bbox);
        let pts: &[[f64; 2]] = if q.points.is_empty() {
            &fallback
        } else {
            &q.points
        };
        let ax = if side.is_horizontal() { 1 } else { 0 };
        let zs: Vec<f64> = pts.iter().map(|&p| rot_pt(p, theta)[ax]).collect();
        let m = median_slice(&zs);
        let errs: Vec<f64> = zs.iter().map(|&v| (v - m).abs()).collect();
        loc[s] = m;
        residual[s] = quantile_slice(&errs, 0.9);
        measured[s] = q.kind != "estimated";
    }
    let w = loc[Side::Right.idx()] - loc[Side::Left.idx()];
    let h = loc[Side::Bottom.idx()] - loc[Side::Top.idx()];
    let cen = rot_t_pt(
        [
            0.5 * (loc[Side::Right.idx()] + loc[Side::Left.idx()]),
            0.5 * (loc[Side::Bottom.idx()] + loc[Side::Top.idx()]),
        ],
        theta,
    );
    if ![cen[0], cen[1], w, h, residual[0], residual[1], residual[2], residual[3]]
        .iter()
        .all(|v| v.is_finite())
    {
        return None;
    }
    Some(PoseModel {
        cx: cen[0],
        cy: cen[1],
        w,
        h,
        theta,
        r: 65.0,
        normal_residual_px: residual,
        measured_sides: measured,
        traced_radius: None,
        traced_outline: None,
    })
}

fn sdf_point(p: [f64; 2], m: &PoseModel) -> f64 {
    let z = rot_pt([p[0] - m.cx, p[1] - m.cy], m.theta);
    let qx = z[0].abs() - (m.w * 0.5 - m.r);
    let qy = z[1].abs() - (m.h * 0.5 - m.r);
    let ox = qx.max(0.0);
    let oy = qy.max(0.0);
    (ox * ox + oy * oy).sqrt() + qx.max(qy).min(0.0) - m.r
}

fn model_arcs(m: &PoseModel, r: f64, full: bool) -> (Vec<[f64; 2]>, Vec<[f64; 2]>, Vec<usize>) {
    let samples = 41usize;
    let (a0, a1) = if full { (0.0, 90.0) } else { (5.0, 85.0) };
    let mut pts = Vec::with_capacity(4 * samples);
    let mut ns = Vec::with_capacity(4 * samples);
    let mut ci = Vec::with_capacity(4 * samples);
    let corners = [
        (-1.0, -1.0, 180.0),
        (1.0, -1.0, 270.0),
        (1.0, 1.0, 0.0),
        (-1.0, 1.0, 90.0),
    ];
    for (idx, &(sx, sy, base_a)) in corners.iter().enumerate() {
        let cx = sx * (m.w * 0.5 - r);
        let cy = sy * (m.h * 0.5 - r);
        for k in 0..samples {
            let deg = base_a + a0 + (a1 - a0) * (k as f64) / ((samples - 1) as f64);
            let rad = deg.to_radians();
            let (sn, cs) = rad.sin_cos();
            let lp = [cx + cs * r, cy + sn * r];
            let wp = rot_t_pt(lp, m.theta);
            let wn = rot_t_pt([cs, sn], m.theta);
            pts.push([wp[0] + m.cx, wp[1] + m.cy]);
            ns.push(wn);
            ci.push(idx);
        }
    }
    (pts, ns, ci)
}

fn model_boundary(m: &PoseModel) -> Vec<[f64; 2]> {
    if m.traced_radius == Some(m.r) {
        if let Some(ref tr) = m.traced_outline {
            return tr.clone();
        }
    }
    let (pts, _, ci) = model_arcs(m, m.r, true);
    let side_samples = 61usize;
    let mut out = Vec::with_capacity(4 * (41 + side_samples - 2));
    for i in 0..4 {
        let a_slice: Vec<[f64; 2]> = pts
            .iter()
            .zip(&ci)
            .filter(|(_, &c)| c == i)
            .map(|(&p, _)| p)
            .collect();
        let b_first = *pts
            .iter()
            .zip(&ci)
            .find(|(_, &c)| c == (i + 1) % 4)
            .unwrap()
            .0;
        let a_last = *a_slice.last().unwrap();
        out.extend_from_slice(&a_slice);
        for k in 1..(side_samples - 1) {
            let t = (k as f64) / ((side_samples - 1) as f64);
            out.push([
                a_last[0] + (b_first[0] - a_last[0]) * t,
                a_last[1] + (b_first[1] - a_last[1]) * t,
            ]);
        }
    }
    out
}

fn trace_exposed_lower_rim(g: &[u8], w: usize, h: usize, m: &PoseModel) -> PoseModel {
    let nominal = model_boundary(m);
    let n = nominal.len();
    let core_x = m.w * 0.5 - m.r;
    let core_y = m.h * 0.5 - m.r;
    let mut rays = vec![[0.0, 0.0]; n];
    let mut lower = vec![false; n];
    for (i, &p) in nominal.iter().enumerate() {
        let loc = rot_pt([p[0] - m.cx, p[1] - m.cy], m.theta);
        lower[i] = loc[1] >= core_y - 8.0;
        let rx = loc[0] - loc[0].clamp(-core_x, core_x);
        let ry = loc[1] - loc[1].clamp(-core_y, core_y);
        let mut r = rot_t_pt([rx, ry], m.theta);
        let norm = (r[0] * r[0] + r[1] * r[1]).sqrt().max(1e-8);
        r[0] /= norm;
        r[1] /= norm;
        rays[i] = r;
    }

    let offsets: Vec<f64> = (-18..=22).map(|v| v as f64).collect();
    let no = offsets.len();
    let mut shifts = vec![0.0; n];
    let mut valid = vec![false; n];
    let mut row = vec![0.0; no];

    for i in 0..n {
        if !lower[i] {
            continue;
        }
        for (oi, &off) in offsets.iter().enumerate() {
            let px = nominal[i][0] + off * rays[i][0];
            let py = nominal[i][1] + off * rays[i][1];
            row[oi] = remap_bilinear(g, w, h, px, py);
        }
        let mut best = f64::INFINITY;
        for j in 6..(no - 6) {
            let v = row[j];
            let inside = row[j - 6..j].iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let outside = row[j + 1..j + 7].iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let lmin = row[j - 2..=j + 2].iter().copied().fold(f64::INFINITY, f64::min);
            if v > lmin || inside < 105.0 || inside - v < 45.0 || outside - v < 18.0 {
                continue;
            }
            let cost = v + offsets[j].abs();
            if cost < best {
                best = cost;
                shifts[i] = offsets[j];
                valid[i] = true;
            }
        }
    }

    let mut accepted = vec![false; n];
    let mut smooth = vec![0.0; n];
    for i in 0..n {
        if !valid[i] {
            continue;
        }
        let lo = i.saturating_sub(2);
        let hi = (i + 3).min(n);
        let sup: Vec<f64> = (lo..hi).filter(|&k| valid[k]).map(|k| shifts[k]).collect();
        if sup.len() >= 3 {
            let smax = sup.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let smin = sup.iter().copied().fold(f64::INFINITY, f64::min);
            if smax - smin <= 8.0 {
                accepted[i] = true;
                smooth[i] = median_slice(&sup);
            }
        }
    }

    let anchors: Vec<usize> = (0..n).filter(|&i| accepted[i]).collect();
    if anchors.len() < 3 {
        return m.clone();
    }
    let mut dist = vec![0.0; n];
    for i in 1..n {
        let dx = nominal[i][0] - nominal[i - 1][0];
        let dy = nominal[i][1] - nominal[i - 1][1];
        dist[i] = dist[i - 1] + (dx * dx + dy * dy).sqrt();
    }
    for pair in anchors.windows(2) {
        let (left, right) = (pair[0], pair[1]);
        if right > left + 1
            && dist[right] - dist[left] <= 50.0
            && (smooth[right] - smooth[left]).abs() <= 8.0
        {
            let span = (dist[right] - dist[left]).max(1e-9);
            for k in left..=right {
                let t = (dist[k] - dist[left]) / span;
                smooth[k] = smooth[left] + (smooth[right] - smooth[left]) * t;
            }
        }
    }

    let traced: Vec<[f64; 2]> = (0..n)
        .map(|i| [nominal[i][0] + smooth[i] * rays[i][0], nominal[i][1] + smooth[i] * rays[i][1]])
        .collect();
    let mut out = m.clone();
    if traced != nominal {
        out.traced_radius = Some(out.r);
        out.traced_outline = Some(traced);
    }
    out
}

fn fit_radius(g: &[u8], w: usize, h: usize, m: &PoseModel, is_lid: bool, lid_opt: Option<&PoseModel>) -> (PoseModel, RadiusFitInfo) {
    struct RTrial {
        r: f64,
        per_corner: [Option<f64>; 4],
        per_cov: [Option<f64>; 4],
        score: f64,
    }
    let mut trials = Vec::new();
    let mut r = 40.0;
    while r <= 140.1 {
        let (pts, ns, ci) = model_arcs(m, r, false);
        let np = pts.len();
        let mut grad = vec![0.0; np];
        let mut visible = vec![true; np];
        for i in 0..np {
            let v0 = remap_bilinear(g, w, h, pts[i][0] + ns[i][0] * (-6.0), pts[i][1] + ns[i][1] * (-6.0));
            let v4 = remap_bilinear(g, w, h, pts[i][0] + ns[i][0] * 6.0, pts[i][1] + ns[i][1] * 6.0);
            let raw = (v0 - v4) / 12.0;
            let weight = if is_lid {
                ((v0 - 100.0) / 80.0).clamp(0.0, 1.0)
            } else {
                ((110.0 - v4) / 60.0).clamp(0.0, 1.0)
            };
            grad[i] = raw * weight;
            if let Some(lid) = lid_opt {
                visible[i] = sdf_point(pts[i], lid) > 4.0;
            }
        }
        let mut per = [None; 4];
        let mut cov = [None; 4];
        for c in 0..4 {
            let mut sum_g = 0.0;
            let mut over = 0usize;
            let mut cnt = 0usize;
            for i in 0..np {
                if ci[i] == c && visible[i] {
                    cnt += 1;
                    sum_g += grad[i].clamp(0.0, 20.0);
                    if grad[i] > 3.0 {
                        over += 1;
                    }
                }
            }
            if cnt >= 9 {
                per[c] = Some(sum_g / cnt as f64);
                cov[c] = Some(over as f64 / cnt as f64);
            }
        }
        trials.push(RTrial {
            r,
            per_corner: per,
            per_cov: cov,
            score: 0.0,
        });
        r += 2.0;
    }

    let mut peaks = [0.0f64; 4];
    for c in 0..4 {
        peaks[c] = trials
            .iter()
            .map(|t| t.per_corner[c].unwrap_or(0.0))
            .fold(0.0, f64::max);
    }
    for t in &mut trials {
        let mut vals = Vec::new();
        for c in 0..4 {
            if let Some(v) = t.per_corner[c] {
                if peaks[c] > 2.0 {
                    vals.push(v / peaks[c]);
                }
            }
        }
        t.score = if vals.len() >= 2 {
            vals.iter().sum::<f64>() / vals.len() as f64
        } else {
            0.0
        };
    }

    let best_idx = trials
        .iter()
        .enumerate()
        .max_by(|(_, a), (_, b)| a.score.total_cmp(&b.score))
        .map(|(i, _)| i)
        .unwrap_or(0);
    let best = &trials[best_idx];
    let near: Vec<f64> = trials
        .iter()
        .filter(|t| t.score >= best.score * 0.8)
        .map(|t| t.r)
        .collect();
    let fmin = near.iter().copied().fold(f64::INFINITY, f64::min);
    let fmax = near.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let covs: Vec<f64> = best.per_cov.iter().filter_map(|&v| v).collect();
    let coverage = if covs.is_empty() {
        0.0
    } else {
        covs.iter().sum::<f64>() / covs.len() as f64
    };
    let supported_corners = best
        .per_corner
        .iter()
        .filter(|&&v| v.is_some_and(|x| x >= 2.0))
        .count();

    let mut out_m = m.clone();
    out_m.r = best.r;
    (
        out_m,
        RadiusFitInfo {
            score: best.score,
            coverage,
            supported_corners,
            family_radius_range: [fmin, fmax],
            per_corner_score: best.per_corner,
        },
    )
}

fn coherent_candidate(
    g: &[u8],
    w: usize,
    h: usize,
    lid_edges_in: &[EdgeInfo; 4],
    pkg_edges_in: &[EdgeInfo; 4],
    pkg_anchor_valid: bool,
    visible_pkg_sides: &[Side],
    bbox: [usize; 4],
    joint_score: f64,
    candidate_index: usize,
    sigma: f64,
) -> CoherentCandidate {
    let make_missing = |pkg_e: [EdgeInfo; 4]| CoherentCandidate {
        candidate_index,
        sigma,
        lid_model: None,
        pkg_model: None,
        score: None,
        min_clearance_px: None,
        minimum_point: None,
        family_minimum_px: None,
        max_measured_normal_residual_px: None,
        quality: false,
        independent: pkg_anchor_valid,
        visible_pkg_sides: visible_pkg_sides.to_vec(),
        lid_edges: lid_edges_in.clone(),
        pkg_edges: pkg_e,
    };

    let Some(lid_m0) = pose_from_edges(lid_edges_in, bbox) else {
        return make_missing(pkg_edges_in.clone());
    };
    let Some(mut pkg_m0) = pose_from_edges(pkg_edges_in, bbox) else {
        return make_missing(pkg_edges_in.clone());
    };

    let mut pkg_edges = pkg_edges_in.clone();
    let mut rejected_any = false;
    let pairs = [
        (Side::Left, Side::Right, 708.0),
        (Side::Right, Side::Left, 708.0),
        (Side::Top, Side::Bottom, 550.0),
        (Side::Bottom, Side::Top, 550.0),
    ];
    for (k, op, dim) in pairs {
        let ki = k.idx();
        let oi = op.idx();
        if pkg_m0.measured_sides[ki]
            && pkg_m0.normal_residual_px[ki] > 5.0
            && pkg_m0.measured_sides[oi]
            && pkg_m0.normal_residual_px[oi] <= 5.0
        {
            rejected_any = true;
            pkg_edges[ki] = EdgeInfo {
                pos: pkg_edges_in[oi].pos + (if matches!(k, Side::Left | Side::Top) { -1.0 } else { 1.0 }) * dim,
                slope: pkg_edges_in[oi].slope,
                kind: "estimated",
                edge_interval_px: 8.0,
                points: Vec::new(),
                rms: f64::INFINITY,
                coverage: 0.0,
                separator_contrast: 0.0,
            };
        }
    }
    if rejected_any {
        match pose_from_edges(&pkg_edges, bbox) {
            Some(m) => pkg_m0 = m,
            None => return make_missing(pkg_edges),
        }
    }

    let (mut lid_m, lid_fit) = fit_radius(g, w, h, &lid_m0, true, None);
    let (pkg_m, pkg_fit) = fit_radius(g, w, h, &pkg_m0, false, Some(&lid_m));

    let shape_penalty = ((lid_m.w - 687.0) / 6.0).powi(2) + ((lid_m.h - 532.0) / 6.0).powi(2);
    let mean_pc = |pcs: &[Option<f64>; 4]| -> f64 {
        let vs: Vec<f64> = pcs.iter().filter_map(|&v| v).collect();
        if vs.is_empty() { 0.0 } else { vs.iter().sum::<f64>() / vs.len() as f64 }
    };
    let shape_support = mean_pc(&lid_fit.per_corner_score) + mean_pc(&pkg_fit.per_corner_score);
    let score = joint_score - shape_penalty + 0.15 * shape_support;

    let trace_lower = lid_edges_in[Side::Bottom.idx()].kind == "estimated"
        && visible_pkg_sides.contains(&Side::Bottom);
    if trace_lower {
        lid_m = trace_exposed_lower_rim(g, w, h, &lid_m);
    }

    let pts = model_boundary(&lid_m);
    let mut min_cl = f64::INFINITY;
    let mut min_pt = [0.0, 0.0];
    for &p in &pts {
        let cl = -sdf_point(p, &pkg_m);
        if cl < min_cl {
            min_cl = cl;
            min_pt = p;
        }
    }

    let mut fam_min = f64::INFINITY;
    for &lr in &lid_fit.family_radius_range {
        let mut lm = lid_m.clone();
        lm.r = lr;
        if trace_lower && (lr - lid_m.r).abs() > 1e-9 {
            lm = trace_exposed_lower_rim(g, w, h, &lm);
        }
        let lpts = model_boundary(&lm);
        for &pr in &pkg_fit.family_radius_range {
            let mut pm = pkg_m.clone();
            pm.r = pr;
            let mut cm = f64::INFINITY;
            for &p in &lpts {
                cm = cm.min(-sdf_point(p, &pm));
            }
            fam_min = fam_min.min(cm);
        }
    }

    if !score.is_finite() || !min_cl.is_finite() || !fam_min.is_finite() {
        return make_missing(pkg_edges);
    }

    let mut max_res = 0.0f64;
    for m in [&lid_m, &pkg_m] {
        for s in 0..4 {
            if m.measured_sides[s] {
                max_res = max_res.max(m.normal_residual_px[s]);
            }
        }
    }
    let dim_ok = (lid_m.w - 687.0).abs() <= 10.0
        && (lid_m.h - 532.0).abs() <= 10.0
        && (pkg_m.w - 708.0).abs() <= 10.0
        && (pkg_m.h - 550.0).abs() <= 10.0;
    let rad_ok = lid_fit.score >= 0.7
        && lid_fit.coverage >= 0.7
        && lid_fit.supported_corners >= 3
        && pkg_fit.score >= 0.7
        && pkg_fit.coverage >= 0.7
        && pkg_fit.supported_corners >= 3;
    let quality = pkg_anchor_valid && max_res <= 5.0 && dim_ok && rad_ok;

    CoherentCandidate {
        candidate_index,
        sigma,
        lid_model: Some(lid_m),
        pkg_model: Some(pkg_m),
        score: Some(score),
        min_clearance_px: Some(min_cl),
        minimum_point: Some(min_pt),
        family_minimum_px: Some(fam_min),
        max_measured_normal_residual_px: Some(max_res),
        quality,
        independent: pkg_anchor_valid,
        visible_pkg_sides: visible_pkg_sides.to_vec(),
        lid_edges: lid_edges_in.clone(),
        pkg_edges,
    }
}

fn candidate_lid_edges(
    g: &[u8],
    w: usize,
    h: usize,
    bbox: [usize; 4],
    joint: &JointCandidate,
    base: &EdgeTrial,
) -> [EdgeInfo; 4] {
    let mut lid: Vec<EdgeInfo> = Vec::with_capacity(4);
    for side in SIDES {
        let s = side.idx();
        let ext = exterior_edge(g, w, h, side, bbox);
        let mut e = refine_lid_edge(g, w, h, side, &joint.lines[s], &ext, bbox);
        let outside = (ext.pos - base.pkg[s].pos) * side.inward_sign();
        if base.pkg_anchor_valid && outside < -8.0 && (ext.pos - e.pos).abs() < 12.0 {
            e = EdgeInfo {
                kind: "measured",
                edge_interval_px: 3.0,
                ..ext
            };
        }
        lid.push(e);
    }
    lid.try_into().unwrap()
}

fn display_candidate<'a>(
    nominal: &'a [CoherentCandidate],
    ranked: &'a CoherentCandidate,
    joint: &[JointCandidate],
) -> &'a CoherentCandidate {
    if nominal.iter().any(|c| c.quality) || nominal.is_empty() {
        return ranked;
    }
    let direct = &nominal[0];
    for side in SIDES {
        let s = side.idx();
        let measured = &direct.lid_edges[s];
        let fitted = &ranked.lid_edges[s];
        if (measured.pos - fitted.pos).abs() <= 2.0 * measured.edge_interval_px {
            continue;
        }
        if measured.separator_contrast > 0.0
            && measured.separator_contrast >= 2.0 * fitted.separator_contrast.max(6.0)
        {
            return direct;
        }
        let dir = if matches!(side, Side::Left | Side::Top) { -1.0 } else { 1.0 };
        let outer_rim = &joint[direct.candidate_index].lines[s];
        let other_rim = &joint[ranked.candidate_index].lines[s];
        let weak_inner = fitted.kind == "measured-separator"
            && dir * (measured.pos - fitted.pos) > 0.0
            && outer_rim.strength >= 3.0 * other_rim.strength;
        if (fitted.kind == "estimated" || weak_inner)
            && measured.kind == "measured"
            && direct.independent
            && !direct.visible_pkg_sides.contains(&side)
            && measured.coverage >= 0.9
            && measured.rms <= measured.edge_interval_px
        {
            return direct;
        }
    }
    ranked
}

struct ObjectsOut {
    valid: bool,
    skew_supported: bool,
    contained_supported: bool,
    independent_supports: bool,
    nominal_clearance_px: Option<f64>,
    family_minimum_px: Option<f64>,
    max_normal_residual_px: Option<f64>,
    side_margins: HashMap<String, f64>,
    lid_surface: Option<Vec<[f64; 2]>>,
    overlays: Vec<Value>,
}

fn run_objects_node(gray: &[u8], w: usize, h: usize, params: &LidPkgParams) -> ObjectsOut {
    let g_nom = gaussian_blur_u8(gray, w, h, None, params.nominal_sigma);
    let Some(bbox) = locate_objects_bbox(&g_nom, w, h, params.objects_seed_level) else {
        return ObjectsOut {
            valid: false,
            skew_supported: false,
            contained_supported: false,
            independent_supports: false,
            nominal_clearance_px: None,
            family_minimum_px: None,
            max_normal_residual_px: None,
            side_margins: HashMap::new(),
            lid_surface: None,
            overlays: Vec::new(),
        };
    };

    let sigmas = [1.0f64, 1.5, 2.5];
    let mut blurred_by_sigma = Vec::with_capacity(3);
    let mut all_trials = Vec::with_capacity(3);
    let mut selected_idx = 1usize;

    for (_si, &sigma) in sigmas.iter().enumerate() {
        let gg = if (sigma - params.nominal_sigma).abs() < 1e-9 {
            g_nom.clone()
        } else {
            gaussian_blur_u8(gray, w, h, None, sigma)
        };
        let rows = scan_all_sides(&gg, w, h, bbox);
        let joint = choose_supported_rims(&gg, w, h, bbox, &rows);
        if joint.is_empty() {
            blurred_by_sigma.push(gg);
            continue;
        }
        let exts: [EdgeInfo; 4] = SIDES
            .map(|side| exterior_edge(&gg, w, h, side, bbox));
        let mut lid: [EdgeInfo; 4] = SIDES
            .map(|side| refine_lid_edge(&gg, w, h, side, &joint[0].lines[side.idx()], &exts[side.idx()], bbox));

        let mut gaps = [0.0f64; 4];
        let mut visible = [false; 4];
        for side in SIDES {
            let s = side.idx();
            gaps[s] = (lid[s].pos - exts[s].pos) * side.inward_sign();
            visible[s] = gaps[s] > 4.0;
        }
        let hs: Vec<Side> = [Side::Top, Side::Bottom]
            .into_iter()
            .filter(|s| visible[s.idx()])
            .collect();
        let vs: Vec<Side> = [Side::Left, Side::Right]
            .into_iter()
            .filter(|s| visible[s.idx()])
            .collect();
        let ah = hs
            .iter()
            .copied()
            .max_by(|a, b| gaps[a.idx()].total_cmp(&gaps[b.idx()]))
            .unwrap_or(Side::Bottom);
        let av = vs
            .iter()
            .copied()
            .max_by(|a, b| gaps[a.idx()].total_cmp(&gaps[b.idx()]))
            .unwrap_or(Side::Left);
        let a = 0.5 * (exts[ah.idx()].slope - exts[av.idx()].slope);

        let mut pkg_opt: [Option<EdgeInfo>; 4] = [None, None, None, None];
        for side in SIDES {
            let s = side.idx();
            if visible[s] {
                pkg_opt[s] = Some(EdgeInfo {
                    kind: "measured",
                    edge_interval_px: 3.0,
                    ..exts[s].clone()
                });
            }
        }
        let mut weak_bottom_found = false;
        if hs.is_empty() {
            if let Some(wb) = weak_pkg_flank(&g_nom, w, h, Side::Bottom, &joint[0].lines[Side::Bottom.idx()], bbox, 4.0) {
                pkg_opt[Side::Bottom.idx()] = Some(wb);
                weak_bottom_found = true;
                if vs.is_empty() {
                    for side in [Side::Left, Side::Right] {
                        if let Some(fl) = lid_rim_flank(&g_nom, w, h, side, &joint[0].lines[side.idx()], bbox) {
                            lid[side.idx()] = fl;
                        }
                    }
                }
            }
        }
        for side in [Side::Top, Side::Bottom] {
            let s = side.idx();
            if pkg_opt[s].is_none() {
                let delta = if side == ah {
                    0.0
                } else if side == Side::Bottom {
                    550.0
                } else {
                    -550.0
                };
                pkg_opt[s] = Some(EdgeInfo {
                    pos: exts[ah.idx()].pos + delta,
                    slope: a,
                    kind: "estimated",
                    edge_interval_px: 11.0,
                    points: Vec::new(),
                    rms: f64::INFINITY,
                    coverage: 0.0,
                    separator_contrast: 0.0,
                });
            }
        }
        for side in [Side::Left, Side::Right] {
            let s = side.idx();
            if pkg_opt[s].is_none() {
                let delta = if side == av {
                    0.0
                } else if side == Side::Right {
                    708.0
                } else {
                    -708.0
                };
                pkg_opt[s] = Some(EdgeInfo {
                    pos: exts[av.idx()].pos + delta,
                    slope: -a,
                    kind: "estimated",
                    edge_interval_px: 11.0,
                    points: Vec::new(),
                    rms: f64::INFINITY,
                    coverage: 0.0,
                    separator_contrast: 0.0,
                });
            }
        }
        if vs.is_empty() && hs.is_empty() && weak_bottom_found {
            if let Some(wl) = weak_pkg_flank(&g_nom, w, h, Side::Left, &joint[0].lines[Side::Left.idx()], bbox, 4.0) {
                pkg_opt[Side::Left.idx()] = Some(wl);
            }
        }
        let pkg: [EdgeInfo; 4] = pkg_opt.map(|o| o.unwrap());
        if !hs.is_empty() && !vs.is_empty() {
            for side in SIDES {
                let s = side.idx();
                let outside = (exts[s].pos - pkg[s].pos) * side.inward_sign();
                if outside < -8.0 && (exts[s].pos - lid[s].pos).abs() < 12.0 {
                    lid[s] = EdgeInfo {
                        kind: "measured",
                        edge_interval_px: 3.0,
                        ..exts[s].clone()
                    };
                }
            }
        }

        let mut margins = [0.0f64; 4];
        for side in SIDES {
            let s = side.idx();
            let hz = side.is_horizontal();
            let mid = if hz {
                bbox[0] as f64 + bbox[2] as f64 * 0.5
            } else {
                bbox[1] as f64 + bbox[3] as f64 * 0.5
            };
            let xy = linepoints(side, lid[s].pos, lid[s].slope, bbox);
            let q = &pkg[s];
            let norm_f = (1.0 + q.slope * q.slope).sqrt();
            let sign = side.inward_sign();
            let d0 = {
                let (n, t) = if hz { (xy[0][1], xy[0][0]) } else { (xy[0][0], xy[0][1]) };
                (n - (q.pos + q.slope * (t - mid))) * sign / norm_f
            };
            let d1 = {
                let (n, t) = if hz { (xy[1][1], xy[1][0]) } else { (xy[1][0], xy[1][1]) };
                (n - (q.pos + q.slope * (t - mid))) * sign / norm_f
            };
            margins[s] = d0.min(d1);
        }

        if (sigma - params.nominal_sigma).abs() < 1e-9 {
            selected_idx = all_trials.len();
        }
        all_trials.push(EdgeTrial {
            sigma,
            joint,
            lid,
            pkg,
            margins,
            visible_pkg_sides: SIDES.into_iter().filter(|s| visible[s.idx()]).collect(),
            pkg_anchor_valid: !hs.is_empty() && !vs.is_empty(),
        });
        blurred_by_sigma.push(gg);
    }

    if all_trials.is_empty() {
        return ObjectsOut {
            valid: false,
            skew_supported: false,
            contained_supported: false,
            independent_supports: false,
            nominal_clearance_px: None,
            family_minimum_px: None,
            max_normal_residual_px: None,
            side_margins: HashMap::new(),
            lid_surface: None,
            overlays: Vec::new(),
        };
    }

    let selected = &all_trials[selected_idx.min(all_trials.len() - 1)];
    let mut candidates = Vec::new();
    for (ti, base) in all_trials.iter().enumerate() {
        let gg = &blurred_by_sigma[ti];
        for (ci, jcand) in base.joint.iter().enumerate() {
            let lid_edges = if ci == 0 {
                base.lid.clone()
            } else {
                candidate_lid_edges(gg, w, h, bbox, jcand, base)
            };
            candidates.push(coherent_candidate(
                gg,
                w,
                h,
                &lid_edges,
                &base.pkg,
                base.pkg_anchor_valid,
                &base.visible_pkg_sides,
                bbox,
                jcand.score,
                ci,
                base.sigma,
            ));
        }
    }

    let rank = |c: &CoherentCandidate| c.score.unwrap_or(f64::NEG_INFINITY);
    let nominal: Vec<CoherentCandidate> = candidates
        .iter()
        .filter(|c| (c.sigma - params.nominal_sigma).abs() < 1e-9)
        .cloned()
        .collect();
    let best = nominal
        .iter()
        .max_by(|a, b| rank(a).total_cmp(&rank(b)))
        .unwrap();
    let displayed = display_candidate(&nominal, best, &selected.joint);

    let independent = all_trials.iter().all(|q| q.pkg_anchor_valid);
    let mut skew = false;
    let mut side_margins = HashMap::new();
    for side in SIDES {
        let s = side.idx();
        let high = all_trials
            .iter()
            .map(|q| q.margins[s] + q.pkg[s].edge_interval_px + q.lid[s].edge_interval_px)
            .fold(f64::NEG_INFINITY, f64::max);
        side_margins.insert(side.name().to_string(), selected.margins[s]);
        if independent && high < 0.0 && selected.lid[s].kind != "estimated" {
            skew = true;
        }
    }

    let winners: Vec<&CoherentCandidate> = sigmas
        .iter()
        .filter_map(|&sig| {
            candidates
                .iter()
                .filter(|c| (c.sigma - sig).abs() < 1e-9)
                .max_by(|a, b| rank(a).total_cmp(&rank(b)))
        })
        .collect();
    let mut plausible = Vec::new();
    for win in &winners {
        if let Some(ws) = win.score {
            for c in &candidates {
                if (c.sigma - win.sigma).abs() < 1e-9
                    && c.quality
                    && c.score.is_some_and(|sc| sc >= ws - params.candidate_score_delta)
                {
                    plausible.push(c);
                }
            }
        }
    }

    let quality = independent && winners.len() == sigmas.len() && winners.iter().all(|q| q.quality);
    let min_family = plausible
        .iter()
        .filter_map(|c| c.family_minimum_px)
        .fold(None, |acc: Option<f64>, v| Some(acc.map_or(v, |a| a.min(v))));
    let best_nominal_min = best.min_clearance_px;
    let contained = !skew
        && quality
        && best_nominal_min.is_some_and(|v| v >= -params.pixel_tolerance_px)
        && min_family.is_some_and(|v| v >= -params.pixel_tolerance_px);

    let shown = if skew { &nominal[0] } else { displayed };
    let _minimum_point = shown.minimum_point;
    let nominal_min = shown.min_clearance_px;

    // Reconstruct LID surface contour for Node 3 (unweld_analysis)
    let measured_lid_cnt = shown.lid_edges.iter().filter(|e| e.kind != "estimated").count();
    let lid_surface = if measured_lid_cnt >= 3 {
        let surf_model = if let Some(ref lm) = shown.lid_model {
            Some(lm.clone())
        } else if let Some(m) = pose_from_edges(&shown.lid_edges, bbox) {
            if m.w > 0.0 && m.h > 0.0 {
                Some(fit_radius(&g_nom, w, h, &m, true, None).0)
            } else {
                None
            }
        } else {
            None
        };
        surf_model.map(|m| model_boundary(&m))
    } else {
        None
    };

    // Build HMI-compatible vector overlays (exact anchors expected by WysiwygCanvas)
    let mut overlays = Vec::new();
    let mut side_mids: HashMap<(bool, Side), [f64; 2]> = HashMap::new();
    for (is_lid, tag, model_opt, edges) in [
        (true, "lid", &shown.lid_model, &shown.lid_edges),
        (false, "pkg", &shown.pkg_model, &shown.pkg_edges),
    ] {
        if let Some(m) = model_opt {
            let mut pts = model_boundary(m);
            if let Some(&first) = pts.first() {
                pts.push(first);
            }
            overlays.push(json!({
                "id": format!("{tag}-model"),
                "type": "polyline",
                "label": if m.traced_outline.is_some() { "LID 外轮廓（下沿暗缝跟踪）" } else if is_lid { "LID 单姿态共同半径模型" } else { "PKG 单姿态共同半径模型" },
                "checkId": "chk_lid_clearance",
                "nodeId": "objects",
                "instanceId": "model_min",
                "role": if is_lid { "geometry" } else { "datum" },
                "closed": true,
                "geometry": { "points": pts.iter().map(|p| json!({"x": p[0], "y": p[1]})).collect::<Vec<_>>() }
            }));
        }
        for side in SIDES {
            let e = &edges[side.idx()];
            let pts = linepoints(side, e.pos, e.slope, bbox);
            side_mids.insert(
                (is_lid, side),
                [0.5 * (pts[0][0] + pts[1][0]), 0.5 * (pts[0][1] + pts[1][1])],
            );
            overlays.push(json!({
                "id": format!("{tag}-{}", side.name()),
                "type": "line",
                "label": format!("{tag} {} {}", side.name(), e.kind),
                "checkId": "chk_lid_clearance",
                "nodeId": "objects",
                "instanceId": side.name(),
                "role": if is_lid { "geometry" } else { "datum" },
                "closed": false,
                "geometry": { "points": [{"x": pts[0][0], "y": pts[0][1]}, {"x": pts[1][0], "y": pts[1][1]}] }
            }));
        }
    }
    for side in SIDES {
        if let (Some(p_lid), Some(p_pkg)) = (side_mids.get(&(true, side)), side_mids.get(&(false, side))) {
            overlays.push(json!({
                "id": format!("clearance-{}", side.name()),
                "type": "polyline",
                "label": format!("{} 余量", side.label_zh()),
                "checkId": "chk_lid_clearance",
                "nodeId": "objects",
                "instanceId": side.name(),
                "role": "measurement",
                "closed": false,
                "geometry": { "points": [[p_pkg[0], p_pkg[1]], [p_lid[0], p_lid[1]]] }
            }));
        }
    }

    ObjectsOut {
        valid: true,
        skew_supported: skew,
        contained_supported: contained,
        independent_supports: independent,
        nominal_clearance_px: nominal_min,
        family_minimum_px: min_family,
        max_normal_residual_px: shown.max_measured_normal_residual_px,
        side_margins,
        lid_surface,
        overlays,
    }
}

// ── Node 3: unweld_analysis (direct pure-Rust port of manifest Rust node) ─────

#[derive(Clone, Copy, Default)]
struct Brightness {
    pixels: usize,
    bright: usize,
    sum: u64,
}

impl Brightness {
    fn add(&mut self, gray: u8, threshold: f64) {
        self.pixels += 1;
        self.bright += usize::from((gray as f64) >= threshold);
        self.sum += gray as u64;
    }

    fn bright_fraction(self) -> f64 {
        self.bright as f64 / self.pixels.max(1) as f64
    }

    fn mean(self) -> f64 {
        self.sum as f64 / self.pixels.max(1) as f64
    }

    fn contrast(self, interior_median: f64) -> f64 {
        if self.pixels == 0 {
            0.0
        } else {
            self.mean() - interior_median
        }
    }
}

struct UnweldOut {
    ready: bool,
    unwelded_supported: bool,
    welded_supported: bool,
    ring_bright_fraction: Option<f64>,
    min_side_bright_fraction: Option<f64>,
    ring_contrast_delta: Option<f64>,
    interior_median: Option<f64>,
    adaptive_bright_threshold: Option<f64>,
    band_pixels: usize,
    interior_pixels: usize,
    sides_bright_fraction: HashMap<String, f64>,
    overlays: Vec<Value>,
}

fn round_prec(v: f64, prec: f64) -> f64 {
    (v * prec).round() / prec
}

fn contour_overlay(id: &str, label: &str, role: &str, mask: &[u8], w: usize, h: usize, x0: usize, y0: usize) -> Option<Value> {
    let contour = extract_boundary_points(mask, w, h);
    if contour.len() < 2 {
        return None;
    }
    let turns = contour.windows(3).filter_map(|pts| {
        let [(ax, ay), (bx, by), (cx, cy)] = [pts[0], pts[1], pts[2]];
        ((bx - ax, by - ay) != (cx - bx, cy - by)).then_some((bx, by))
    });
    let points: Vec<Value> = std::iter::once(contour[0])
        .chain(turns)
        .chain([*contour.last().unwrap(), contour[0]])
        .map(|(x, y)| json!({"x": x + x0 as f64, "y": y + y0 as f64}))
        .collect();
    Some(json!({
        "id": id,
        "type": "polyline",
        "label": label,
        "checkId": "chk_weld_ring_bright",
        "nodeId": "unweld_analysis",
        "instanceId": "default",
        "role": role,
        "closed": true,
        "geometry": { "points": points }
    }))
}

fn run_unweld_analysis(
    gray: &[u8],
    w: usize,
    h: usize,
    lid_surface: Option<&[[f64; 2]]>,
    params: &LidPkgParams,
) -> UnweldOut {
    let valid_surface = lid_surface.filter(|verts| {
        verts.len() >= 3
            && verts.len() <= 2048
            && verts
                .iter()
                .all(|p| p[0].is_finite() && p[1].is_finite() && p[0] >= 0.0 && p[1] >= 0.0 && p[0] < w as f64 && p[1] < h as f64)
    });

    let Some(vertices) = valid_surface else {
        return UnweldOut {
            ready: false,
            unwelded_supported: false,
            welded_supported: false,
            ring_bright_fraction: None,
            min_side_bright_fraction: None,
            ring_contrast_delta: None,
            interior_median: None,
            adaptive_bright_threshold: None,
            band_pixels: 0,
            interior_pixels: 0,
            sides_bright_fraction: HashMap::new(),
            overlays: Vec::new(),
        };
    };

    let (min_x, max_x) = vertices
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), p| (lo.min(p[0]), hi.max(p[0])));
    let (min_y, max_y) = vertices
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), p| (lo.min(p[1]), hi.max(p[1])));
    let (x, y) = (min_x.floor() as usize, min_y.floor() as usize);
    let (bw, bh) = (max_x.ceil() as usize + 1 - x, max_y.ceil() as usize + 1 - y);
    let (x0, y0) = (x.saturating_sub(1), y.saturating_sub(1));
    let x1 = (x + bw + 1).min(w);
    let y1 = (y + bh + 1).min(h);
    let (crop_w, crop_h) = (x1 - x0, y1 - y0);

    let mut solid = vec![0u8; crop_w * crop_h];
    let n = vertices.len();
    for (row, py) in solid.chunks_exact_mut(crop_w).zip(y0..y1) {
        let scan_y = py as f64 + 0.5;
        let mut crossings = Vec::new();
        for i in 0..n {
            let a = vertices[i];
            let b = vertices[(i + 1) % n];
            if (a[1] > scan_y) != (b[1] > scan_y) {
                crossings.push(a[0] + (scan_y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
            }
        }
        crossings.sort_by(f64::total_cmp);
        for pair in crossings.chunks_exact(2) {
            let left = ((pair[0] - 0.5).ceil() as usize).max(x0) - x0;
            let right = ((pair[1] - 0.5).ceil() as usize).min(x1) - x0;
            if left < right {
                row[left..right].fill(255);
            }
        }
    }

    let distances = distance_transform_l2(&solid, crop_w, crop_h);
    let mut interior = Vec::new();
    let mut ring = Vec::new();
    for (dy, row) in distances.chunks_exact(crop_w).enumerate() {
        let py = y0 + dy;
        let g_row = &gray[py * w + x0..py * w + x1];
        for (dx, (&dist, &gv)) in row.iter().zip(g_row).enumerate() {
            let d = f64::from(dist);
            if d > params.interior_margin_px {
                interior.push(f64::from(gv));
            }
            if d > 0.0 && d >= params.ring_inner_px && d <= params.ring_outer_px {
                ring.push((x0 + dx, py));
            }
        }
    }

    let mut overlays = Vec::new();
    if let Some(ov) = contour_overlay("lid-weld-outer", "焊道搜索基准：LID 外轮廓", "geometry", &solid, crop_w, crop_h, x0, y0) {
        overlays.push(ov);
    }

    let band_pixels = ring.len();
    let interior_pixels = interior.len();
    if band_pixels < params.minimum_band_pixels || interior_pixels < params.minimum_interior_pixels {
        return UnweldOut {
            ready: false,
            unwelded_supported: false,
            welded_supported: false,
            ring_bright_fraction: None,
            min_side_bright_fraction: None,
            ring_contrast_delta: None,
            interior_median: None,
            adaptive_bright_threshold: None,
            band_pixels,
            interior_pixels,
            sides_bright_fraction: HashMap::new(),
            overlays,
        };
    }

    let median = median_slice(&interior);
    let threshold = median + params.contrast_offset;
    let x_at = |frac: f64| (x as f64 + frac * bw as f64) as usize;
    let y_at = |frac: f64| (y as f64 + frac * bh as f64) as usize;
    let span_x = x_at(params.side_span_start)..=x_at(params.side_span_end);
    let span_y = y_at(params.side_span_start)..=y_at(params.side_span_end);
    let (left, right) = (x_at(params.side_band_frac), x_at(1.0 - params.side_band_frac));
    let (top, bottom) = (y_at(params.side_band_frac), y_at(1.0 - params.side_band_frac));

    let mut whole_ring = Brightness::default();
    let mut sides = [Brightness::default(); 4];
    let mut local_ring = vec![0u8; crop_w * crop_h];
    for &(px, py) in &ring {
        local_ring[(py - y0) * crop_w + (px - x0)] = 255;
        let gv = gray[py * w + px];
        whole_ring.add(gv, threshold);
        let in_side = [
            py < top && span_x.contains(&px),
            py > bottom && span_x.contains(&px),
            px < left && span_y.contains(&py),
            px > right && span_y.contains(&py),
        ];
        for (s, inside) in sides.iter_mut().zip(in_side) {
            if inside {
                s.add(gv, threshold);
            }
        }
    }

    if let Some(ov) = contour_overlay("lid-inner-edge", "LID 内边缘（环带靠 PKG 侧）", "datum", &local_ring, crop_w, crop_h, x0, y0) {
        overlays.push(ov);
    }

    let weak_side = sides
        .iter()
        .map(|s| s.bright_fraction())
        .fold(1.0, f64::min);
    let bright = whole_ring.bright_fraction();
    let delta = whole_ring.contrast(median);
    let welded = bright >= params.min_ring_bright_frac
        && weak_side >= params.min_side_bright_frac
        && delta >= params.min_ring_contrast_delta;
    let unwelded = !welded;

    let mut sides_map = HashMap::new();
    for (side, br) in SIDES.into_iter().zip(sides) {
        sides_map.insert(side.name().to_string(), round_prec(br.bright_fraction(), 10_000.0));
    }

    UnweldOut {
        ready: true,
        unwelded_supported: unwelded,
        welded_supported: welded,
        ring_bright_fraction: Some(round_prec(bright, 10_000.0)),
        min_side_bright_fraction: Some(round_prec(weak_side, 10_000.0)),
        ring_contrast_delta: Some(round_prec(delta, 100.0)),
        interior_median: Some(round_prec(median, 100.0)),
        adaptive_bright_threshold: Some(round_prec(threshold, 100.0)),
        band_pixels,
        interior_pixels,
        sides_bright_fraction: sides_map,
        overlays,
    }
}

// ── Public Pipeline Entry Point ───────────────────────────────────────────────

pub fn inspect_lid_pkg_gray(
    img: &GrayImage,
    decode_ms: f64,
    params: &LidPkgParams,
) -> LidPkgInspectionResult {
    let t_total = Instant::now();

    let t1 = Instant::now();
    let shared = run_shared_preprocess(&img.gray, img.w, img.h, params.seed_level, params.min_area_px);
    let shared_ms = t1.elapsed().as_secs_f64() * 1000.0;

    let t2 = Instant::now();
    let objects = if shared.bbox.is_some() {
        run_objects_node(&img.gray, img.w, img.h, params)
    } else {
        ObjectsOut {
            valid: false,
            skew_supported: false,
            contained_supported: false,
            independent_supports: false,
            nominal_clearance_px: None,
            family_minimum_px: None,
            max_normal_residual_px: None,
            side_margins: HashMap::new(),
            lid_surface: None,
            overlays: Vec::new(),
        }
    };
    let objects_ms = t2.elapsed().as_secs_f64() * 1000.0;

    let t3 = Instant::now();
    let unweld = if shared.bbox.is_some() {
        run_unweld_analysis(&img.gray, img.w, img.h, objects.lid_surface.as_deref(), params)
    } else {
        UnweldOut {
            ready: false,
            unwelded_supported: false,
            welded_supported: false,
            ring_bright_fraction: None,
            min_side_bright_fraction: None,
            ring_contrast_delta: None,
            interior_median: None,
            adaptive_bright_threshold: None,
            band_pixels: 0,
            interior_pixels: 0,
            sides_bright_fraction: HashMap::new(),
            overlays: Vec::new(),
        }
    };
    let unweld_ms = t3.elapsed().as_secs_f64() * 1000.0;
    let total_ms = decode_ms + t_total.elapsed().as_secs_f64() * 1000.0;

    // 5-state priority decision matching `classificationSpec` (lid-pkg-three-class-r6)
    let (outcome, category_id, category_label, fault_code, reason) = if shared.bbox.is_none() {
        (
            "NG",
            "UNKNOWN",
            "证据不足／无法判定",
            None,
            Some("未检出有效主工件（面积低于门限）".to_string()),
        )
    } else if unweld.unwelded_supported {
        ("NG", "UNWELDED", "未焊（周围焊缝亮带缺失）", None, None)
    } else if !unweld.unwelded_supported && objects.skew_supported {
        ("NG", "SKEW", "歪斜（盖板超出底座）", None, None)
    } else if !unweld.unwelded_supported
        && unweld.welded_supported
        && !objects.skew_supported
        && objects.contained_supported
    {
        ("OK", "GOOD", "正常（已焊且对齐合格）", None, None)
    } else {
        (
            "NG",
            "UNKNOWN",
            "证据不足／无法判定",
            None,
            Some("边界或焊道证据不足，按防呆规则归为待确认".to_string()),
        )
    };

    // Build HMI `valuesByCheck` matching `bundle-contract.js` check IDs
    let gate_ok = shared.bbox.is_some();
    let gate_ev = shared
        .bbox
        .map(|b| format!("外接框 {}×{} px", b[2], b[3]))
        .unwrap_or_else(|| "主工件未定位".into());

    let weld_ring_pct = unweld.ring_bright_fraction.map(|v| round_prec(v * 100.0, 100.0));
    let weld_side_pct = unweld.min_side_bright_fraction.map(|v| round_prec(v * 100.0, 100.0));
    let clearance_instances: Vec<Value> = {
        let mut rows = Vec::new();
        if let Some(nom) = objects.nominal_clearance_px {
            rows.push(json!({
                "instanceId": "model_min",
                "label": "整体模型最小余量",
                "value": round_prec(nom, 100.0),
                "status": "MEASURED",
                "evidence": format!("同分族最小 {:.2} px", objects.family_minimum_px.unwrap_or(nom))
            }));
        }
        for side in SIDES {
            if let Some(&m) = objects.side_margins.get(side.name()) {
                rows.push(json!({
                    "instanceId": side.name(),
                    "label": side.label_zh(),
                    "value": round_prec(m, 100.0),
                    "status": "MEASURED",
                    "evidence": format!("{} 余量 {:.2} px", side.name(), m)
                }));
            }
        }
        rows
    };

    let values_by_check = json!({
        "gate_shared_preprocess": [{
            "instanceId": "main",
            "label": "主工件连通面积",
            "value": if gate_ok { json!(shared.area_px) } else { Value::Null },
            "status": if gate_ok { "MEASURED" } else { "NOT_FOUND" },
            "evidence": gate_ev
        }],
        "chk_weld_ring_bright": [{
            "instanceId": "ring",
            "label": "整环亮带占比",
            "value": weld_ring_pct,
            "status": if weld_ring_pct.is_some() { "MEASURED" } else { "NOT_FOUND" },
            "evidence": format!("环带 {} px · 阈值 {:.1}", unweld.band_pixels, unweld.adaptive_bright_threshold.unwrap_or(0.0))
        }],
        "chk_weld_side_bright": [{
            "instanceId": "weakest_side",
            "label": "最弱侧焊缝亮带",
            "value": weld_side_pct,
            "status": if weld_side_pct.is_some() { "MEASURED" } else { "NOT_FOUND" },
            "evidence": format!("T:{:.0}% B:{:.0}% L:{:.0}% R:{:.0}%",
                unweld.sides_bright_fraction.get("top").copied().unwrap_or(0.0) * 100.0,
                unweld.sides_bright_fraction.get("bottom").copied().unwrap_or(0.0) * 100.0,
                unweld.sides_bright_fraction.get("left").copied().unwrap_or(0.0) * 100.0,
                unweld.sides_bright_fraction.get("right").copied().unwrap_or(0.0) * 100.0)
        }],
        "chk_weld_contrast": [{
            "instanceId": "contrast",
            "label": "环带-内腔灰度差",
            "value": unweld.ring_contrast_delta,
            "status": if unweld.ring_contrast_delta.is_some() { "MEASURED" } else { "NOT_FOUND" },
            "evidence": format!("内腔中位 {:.1} gray", unweld.interior_median.unwrap_or(0.0))
        }],
        "chk_lid_clearance": clearance_instances,
        "chk_pkg_model_quality": [{
            "instanceId": "residual",
            "label": "边缘拟合 90% 残差",
            "value": objects.max_normal_residual_px.map(|v| round_prec(v, 100.0)),
            "status": if objects.max_normal_residual_px.is_some() { "MEASURED" } else { "NOT_FOUND" },
            "evidence": "四侧实测边到统一圆角矩形残差"
        }]
    });

    let mut overlays = objects.overlays;
    overlays.extend(unweld.overlays);

    LidPkgInspectionResult {
        valid: gate_ok && objects.valid && unweld.ready,
        outcome: outcome.to_string(),
        category_id: category_id.to_string(),
        category_label: category_label.to_string(),
        fault_code,
        reason,
        width: img.w,
        height: img.h,
        timings_ms: LidPkgTimings {
            decode_ms: round_prec(decode_ms, 100.0),
            shared_preprocess_ms: round_prec(shared_ms, 100.0),
            objects_ms: round_prec(objects_ms, 100.0),
            unweld_analysis_ms: round_prec(unweld_ms, 100.0),
            total_ms: round_prec(total_ms, 100.0),
        },
        shared_bbox: shared.bbox,
        shared_area_px: shared.area_px,
        skew_supported: objects.skew_supported,
        contained_supported: objects.contained_supported,
        independent_supports: objects.independent_supports,
        nominal_clearance_px: objects.nominal_clearance_px.map(|v| round_prec(v, 1000.0)),
        family_minimum_px: objects.family_minimum_px.map(|v| round_prec(v, 1000.0)),
        max_normal_residual_px: objects.max_normal_residual_px.map(|v| round_prec(v, 1000.0)),
        side_margins_px: objects
            .side_margins
            .into_iter()
            .map(|(k, v)| (k, round_prec(v, 1000.0)))
            .collect(),
        unwelded_supported: unweld.unwelded_supported,
        welded_supported: unweld.welded_supported,
        ring_bright_fraction: unweld.ring_bright_fraction,
        min_side_bright_fraction: unweld.min_side_bright_fraction,
        ring_contrast_delta: unweld.ring_contrast_delta,
        interior_median: unweld.interior_median,
        adaptive_bright_threshold: unweld.adaptive_bright_threshold,
        band_pixels: unweld.band_pixels,
        interior_pixels: unweld.interior_pixels,
        sides_bright_fraction: unweld.sides_bright_fraction,
        values_by_check,
        overlays,
    }
}

pub fn inspect_lid_pkg_file(path: &Path, params: &LidPkgParams) -> Result<LidPkgInspectionResult, String> {
    let t0 = Instant::now();
    let img = load_gray_image(path)?;
    let decode_ms = t0.elapsed().as_secs_f64() * 1000.0;
    Ok(inspect_lid_pkg_gray(&img, decode_ms, params))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn pure_rust_lid_pkg_matches_33_image_reference_baseline() {
        let project_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("Lid-Pkg-分類結果.agentcv");
        let manifest_path = project_dir.join("manifest.agentcv.json");
        if !manifest_path.exists() {
            eprintln!("Skipping 33-image differential test: {:?} not present", manifest_path);
            return;
        }
        let raw = std::fs::read_to_string(&manifest_path).expect("read manifest");
        let doc: Value = serde_json::from_str(&raw).expect("parse manifest");
        let project = &doc["project"];
        let images = project["images"].as_array().expect("images array");
        assert_eq!(images.len(), 33, "expected 33 Lid-Pkg benchmark images");

        let mut runs_by_id: HashMap<&str, &Value> = HashMap::new();
        for r in project["algorithmRuns"].as_array().into_iter().flatten() {
            if let Some(id) = r.get("runId").or_else(|| r.get("id")).and_then(Value::as_str) {
                runs_by_id.insert(id, r);
            }
        }
        let mut unit_runs_by_img: HashMap<&str, Vec<&Value>> = HashMap::new();
        for ex in project["datasetExecutions"].as_array().into_iter().flatten() {
            for u in ex["units"].as_array().into_iter().flatten() {
                let Some(iid) = u["imageIds"].as_array().and_then(|a| a.first()).and_then(Value::as_str) else {
                    continue;
                };
                let resolved: Vec<&Value> = u["runIds"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|rid| rid.as_str().and_then(|s| runs_by_id.get(s).copied()))
                    .collect();
                let replace = unit_runs_by_img
                    .get(iid)
                    .map_or(true, |prev| resolved.len() >= prev.len());
                if replace {
                    unit_runs_by_img.insert(iid, resolved);
                }
            }
        }

        let params = LidPkgParams::default();
        let mut matched = 0usize;
        let mut mismatches = Vec::new();
        let mut max_ms = 0.0f64;
        let mut sum_ms = 0.0f64;
        let mut max_ring_diff = 0.0f64;
        let mut max_clearance_diff = 0.0f64;

        for img in images {
            let iid = img["id"].as_str().unwrap();
            let name = img["name"].as_str().unwrap_or(iid);
            let sha = img["contentSha256"].as_str().expect("contentSha256");
            let bmp_path = project_dir.join("assets").join(format!("{sha}.bmp"));
            assert!(bmp_path.exists(), "missing asset {:?}", bmp_path);

            let ref_runs = unit_runs_by_img.get(iid).expect("reference runs");
            let find_node = |nid: &str| {
                ref_runs
                    .iter()
                    .find(|r| r["schemeNodeId"].as_str() == Some(nid))
                    .map(|r| &r["result"])
            };
            let ref_obj = find_node("objects").expect("ref objects");
            let ref_unw = find_node("unweld_analysis").expect("ref unweld");
            let ref_unw_sup = ref_unw["unweldedSupported"].as_bool().unwrap_or(false);
            let ref_wld_sup = ref_unw["weldedSupported"].as_bool().unwrap_or(false);
            let ref_skw_sup = ref_obj["skewSupported"].as_bool().unwrap_or(false);
            let ref_cnt_sup = ref_obj["containedSupported"].as_bool().unwrap_or(false);
            let ref_cat = if ref_unw_sup {
                "UNWELDED"
            } else if !ref_unw_sup && ref_skw_sup {
                "SKEW"
            } else if !ref_unw_sup && ref_wld_sup && !ref_skw_sup && ref_cnt_sup {
                "GOOD"
            } else {
                "UNKNOWN"
            };

            let got = inspect_lid_pkg_file(&bmp_path, &params).expect("pure rust inspect");
            max_ms = max_ms.max(got.timings_ms.total_ms);
            sum_ms += got.timings_ms.total_ms;

            if let (Some(rf), Some(gf)) = (ref_unw["ringBrightFraction"].as_f64(), got.ring_bright_fraction) {
                max_ring_diff = max_ring_diff.max((rf - gf).abs());
            }
            if let (Some(rc), Some(gc)) = (ref_obj["modelClearance"]["nominalPx"].as_f64(), got.nominal_clearance_px) {
                max_clearance_diff = max_clearance_diff.max((rc - gc).abs());
            }

            if got.category_id == ref_cat {
                matched += 1;
            } else {
                mismatches.push(format!(
                    "{name}: ref={ref_cat} got={} (ref_cl={:?} got_cl={:?} ref_ring={:?} got_ring={:?})",
                    got.category_id,
                    ref_obj["modelClearance"]["nominalPx"].as_f64(),
                    got.nominal_clearance_px,
                    ref_unw["ringBrightFraction"].as_f64(),
                    got.ring_bright_fraction
                ));
            }
        }

        eprintln!(
            "[Lid-Pkg pure-Rust 33-image benchmark] matched={matched}/33 avg={:.1}ms max={:.1}ms max_ring_diff={:.4} max_clearance_diff={:.3}px",
            sum_ms / 33.0,
            max_ms,
            max_ring_diff,
            max_clearance_diff
        );
        if !mismatches.is_empty() {
            eprintln!("Mismatches:\n{}", mismatches.join("\n"));
        }
        assert_eq!(matched, 33, "expected 33/33 pure-Rust classification parity");
    }
}
