#!/usr/bin/env python3
"""
High-precision Hybrid AI + FX matting for New Year dance videos -> Side-by-Side Alpha-Split video.
Supports both:
  - --mode greenscreen (e.g. `2027舞蹈新年祝福(绿幕).mp4`): BiRefNet person matte + clean-plate green-screen FX matte
    for 3D "新年快乐", red/gold confetti, and colorful fireworks + studio green despill.
  - --mode black (e.g. `真人舞蹈新年祝福.mp4`): BiRefNet person matte + black-background luminous FX matte.

Runs in WSL2 conda env `lhmpp` using local BiRefNet-general-epoch_244.pth on CUDA.
"""

import argparse
import os
import sys
import time
import cv2
import numpy as np
import torch
from PIL import Image
from torchvision import transforms

LHMPP_ROOT = "/home/zhangqiang/ai_digitalhuman/LHM-plusplus"
BIREFNET_DIR = os.path.join(LHMPP_ROOT, "engine", "BiRefNet")
DEFAULT_WEIGHTS = "/mnt/f/AI_DigitalHuman/models/LHM-plusplus/pretrained_models/BiRefNet-general-epoch_244.pth"

sys.path.insert(0, LHMPP_ROOT)
sys.path.insert(0, BIREFNET_DIR)
from engine.BiRefNet.models.birefnet import BiRefNet
from engine.BiRefNet.utils import check_state_dict
from engine.BiRefNet.image_proc import FB_blur_fusion_foreground_estimator_2


def keep_main_component(alpha_f32: np.ndarray, thresh: float = 0.25) -> np.ndarray:
    """Keep the main dancing person silhouette while preserving soft anti-aliased edges."""
    binary = (alpha_f32 > thresh).astype(np.uint8)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(binary, connectivity=8)
    if num_labels <= 2:
        return alpha_f32
    areas = stats[1:, cv2.CC_STAT_AREA]
    main_label = 1 + int(np.argmax(areas))
    main_mask = (labels == main_label).astype(np.uint8)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))
    keep_region = cv2.dilate(main_mask, kernel, iterations=1)
    return alpha_f32 * keep_region.astype(np.float32)


def smoothstep(edge0, edge1, x):
    t = np.clip((x - edge0) / np.maximum(edge1 - edge0, 1e-6), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def despill_green(rgb_f32: np.ndarray, strength: float = 1.0) -> np.ndarray:
    """Remove green screen color spill while preserving natural skin, white sneakers, and cyan/gold fireworks."""
    r = rgb_f32[:, :, 0]
    g = rgb_f32[:, :, 1]
    b = rgb_f32[:, :, 2]
    limit = np.maximum(r, b)
    spill = np.maximum(0.0, g - limit)
    out = rgb_f32.copy()
    out[:, :, 1] = g - spill * strength
    # Compensate luminance slightly with neutral/warm fill so white shoes & hair edges stay bright
    out[:, :, 0] = np.clip(r + spill * strength * 0.12, 0.0, 1.0)
    out[:, :, 2] = np.clip(b + spill * strength * 0.12, 0.0, 1.0)
    return np.clip(out, 0.0, 1.0)


def build_green_clean_plate(frames_rgb_f32, person_alphas):
    """Estimate smooth per-pixel studio green-screen background plate from early FX-free frames."""
    h, w, _ = frames_rgb_f32[0].shape
    sample_n = min(30, len(frames_rgb_f32))
    accum = np.zeros((h, w, 3), dtype=np.float64)
    weight = np.zeros((h, w, 1), dtype=np.float64)
    for i in range(sample_n):
        # Use pixels well outside the person mask
        dil = cv2.dilate((person_alphas[i] > 0.05).astype(np.uint8), np.ones((25, 25), np.uint8))
        bg_mask = (dil == 0).astype(np.float64)[:, :, None]
        accum += frames_rgb_f32[i].astype(np.float64) * bg_mask
        weight += bg_mask

    valid = (weight[:, :, 0] > 0).astype(np.uint8)
    plate = np.zeros((h, w, 3), dtype=np.float32)
    plate[valid > 0] = (accum[valid > 0] / weight[valid > 0]).astype(np.float32)

    # Smoothly inpaint behind the person's standing position using OpenCV Telea on downscaled plate
    sh, sw = h // 4, w // 4
    plate_sm = cv2.resize(plate, (sw, sh), interpolation=cv2.INTER_AREA)
    hole_sm = (cv2.resize(valid, (sw, sh), interpolation=cv2.INTER_NEAREST) == 0).astype(np.uint8) * 255
    plate_u8 = np.clip(plate_sm * 255.0, 0, 255).astype(np.uint8)
    inpainted = cv2.inpaint(plate_u8, hole_sm, 15, cv2.INPAINT_TELEA).astype(np.float32) / 255.0
    inpainted = cv2.GaussianBlur(inpainted, (0, 0), 5.0)
    return cv2.resize(inpainted, (w, h), interpolation=cv2.INTER_LINEAR)


def extract_greenscreen_fx_alpha(rgb_f32: np.ndarray, bg_plate: np.ndarray, person_alpha: np.ndarray) -> np.ndarray:
    """Extract clean alpha for 3D '新年快乐', red/gold confetti, and colorful fireworks over green screen."""
    h, w, _ = rgb_f32.shape
    diff = rgb_f32 - bg_plate
    bg_gdom = bg_plate[:, :, 1] - np.maximum(bg_plate[:, :, 0], bg_plate[:, :, 2])
    cur_gdom = rgb_f32[:, :, 1] - np.maximum(rgb_f32[:, :, 0], rgb_f32[:, :, 2])

    # Non-green chroma drop (catches red/gold text, red/gold confetti, pink/gold fireworks)
    gdom_drop = np.maximum(0.0, bg_gdom - cur_gdom)
    # Positive brightness lift in R or B (catches bright white/cyan/gold firework bursts)
    rb_lift = np.maximum(np.maximum(diff[:, :, 0], 0.0), np.maximum(diff[:, :, 2], 0.0))
    # Overall RGB distance from studio green plate
    abs_max = np.max(np.abs(diff), axis=2)

    fx_signal = np.maximum(gdom_drop * 1.18, np.maximum(rb_lift * 1.25, abs_max * 0.92))

    # Exclude floor shadow / floor marker tape in bottom 22% of frame
    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
    upper_zone = 1.0 - smoothstep(0.74, 0.82, yy)
    fx_signal = fx_signal * upper_zone

    # Also suppress faint green shadow halo directly outside person's lower legs/shoes
    # (Shadows make green darker: diff < 0 while gdom remains positive)
    is_dark_green_shadow = (cur_gdom > 0.14) & (diff[:, :, 0] <= 0.02) & (diff[:, :, 2] <= 0.02)
    fx_signal = np.where(is_dark_green_shadow, 0.0, fx_signal)

    alpha_fx = smoothstep(0.095, 0.30, fx_signal)
    # Keep tiny compression speckles at 0
    alpha_fx = np.where(alpha_fx > 0.02, alpha_fx, 0.0).astype(np.float32)
    return alpha_fx


def extract_black_fx_alpha(rgb_f32: np.ndarray, floor_y_ratio: float = 0.84) -> np.ndarray:
    """Extract alpha for glowing fireworks, confetti, and '新年快乐' text on pure black studio bg."""
    h, w, _ = rgb_f32.shape
    max_c = np.max(rgb_f32, axis=2)
    min_c = np.min(rgb_f32, axis=2)
    chroma = max_c - min_c
    fx_energy = max_c + 0.55 * chroma

    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
    in_floor = smoothstep(floor_y_ratio, floor_y_ratio + 0.08, yy)
    low_chroma = 1.0 - smoothstep(0.03, 0.08, chroma)
    bg_floor = 0.072 + 0.055 * in_floor * low_chroma

    alpha_fx = smoothstep(bg_floor, 0.45, fx_energy)
    alpha_fx = np.where(alpha_fx > 0.015, np.power(alpha_fx, 1.08), 0.0).astype(np.float32)
    return alpha_fx


def make_even_mult(val: int, mult: int = 16) -> int:
    return max(mult, int(round(val / mult) * mult))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True, help="Input MP4 path")
    parser.add_argument("--output-raw", required=True, help="Output video-only AVI path for ffmpeg H.264 encode")
    parser.add_argument("--poster", required=True, help="Output festive poster JPG path")
    parser.add_argument("--check", required=True, help="Output diagnostic matte check JPG path")
    parser.add_argument("--mode", choices=["greenscreen", "black"], default="greenscreen")
    parser.add_argument("--weights", default=DEFAULT_WEIGHTS)
    parser.add_argument("--target-height", type=int, default=960, help="Single-view output height (multiple of 16)")
    parser.add_argument("--batch-size", type=int, default=4)
    args = parser.parse_args()

    t0 = time.time()
    cap = cv2.VideoCapture(args.input)
    if not cap.isOpened():
        raise RuntimeError(f"Failed to open input video: {args.input}")

    fps = cap.get(cv2.CAP_PROP_FPS) or 24.0
    orig_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    orig_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    frames_bgr = []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        frames_bgr.append(frame)
    cap.release()
    n_frames = len(frames_bgr)
    frames_rgb_f32 = [cv2.cvtColor(f, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0 for f in frames_bgr]
    print(f"[1/4] Loaded {n_frames} frames ({orig_w}x{orig_h} @ {fps:.2f} fps, mode={args.mode}) in {time.time() - t0:.1f}s")

    # Load BiRefNet on CUDA
    t1 = time.time()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    torch.set_float32_matmul_precision("high")
    model = BiRefNet(bb_pretrained=False)
    state_dict = torch.load(args.weights, map_location="cpu")
    state_dict = check_state_dict(state_dict)
    model.load_state_dict(state_dict)
    model.to(device).eval()
    print(f"[2/4] BiRefNet ready on {device} in {time.time() - t1:.1f}s")

    tfm = transforms.Compose([
        transforms.Resize((1024, 1024)),
        transforms.ToTensor(),
        transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225]),
    ])

    t2 = time.time()
    person_alphas = []
    bs = max(1, args.batch_size)
    with torch.no_grad(), torch.amp.autocast("cuda", dtype=torch.float16, enabled=(device == "cuda")):
        for start in range(0, n_frames, bs):
            batch_frames = frames_bgr[start : start + bs]
            tensors = [
                tfm(Image.fromarray(cv2.cvtColor(f, cv2.COLOR_BGR2RGB)))
                for f in batch_frames
            ]
            inp = torch.stack(tensors, dim=0).to(device)
            preds = model(inp)[-1].sigmoid().float().cpu().numpy()
            for p in preds:
                m_person = cv2.resize(p[0], (orig_w, orig_h), interpolation=cv2.INTER_LINEAR)
                m_person = keep_main_component(m_person)
                m_person = np.clip((m_person - 0.03) / 0.955, 0.0, 1.0)
                person_alphas.append(m_person)
            if (start // bs) % 12 == 0 or start + bs >= n_frames:
                print(f"      Segmented {min(start + bs, n_frames)}/{n_frames} frames...")

    bg_plate = None
    if args.mode == "greenscreen":
        bg_plate = build_green_clean_plate(frames_rgb_f32, person_alphas)
        print("      Clean-plate studio green model built.")

    fx_alphas = []
    total_alphas = []
    for idx in range(n_frames):
        if args.mode == "greenscreen":
            m_fx = extract_greenscreen_fx_alpha(frames_rgb_f32[idx], bg_plate, person_alphas[idx])
        else:
            m_fx = extract_black_fx_alpha(frames_rgb_f32[idx])
        m_total = np.maximum(person_alphas[idx], m_fx)
        fx_alphas.append(m_fx)
        total_alphas.append(m_total)
    print(f"[3/4] Hybrid BiRefNet + FX segmentation done in {time.time() - t2:.1f}s")

    # Compute union bbox: keep ALL fireworks + "新年快乐" horizontally & on top,
    # and anchor bottom edge cleanly to sneaker soles of the person!
    x_min, y_min, x_max = orig_w, orig_h, 0
    person_y_max = 0
    for mp, mt in zip(person_alphas, total_alphas):
        ys, xs = np.where(mt > 0.18)
        if len(xs) > 0:
            x_min = min(x_min, int(xs.min()))
            x_max = max(x_max, int(xs.max()))
            y_min = min(y_min, int(ys.min()))
        py, _ = np.where(mp > 0.25)
        if len(py) > 0:
            person_y_max = max(person_y_max, int(py.max()))

    pad_x = 12
    pad_top = 18
    pad_bot = 8  # Sneaker soles sit right on the 3D hologram pedestal y = 0

    cx0 = max(0, x_min - pad_x)
    cx1 = min(orig_w, x_max + pad_x)
    cy0 = max(0, y_min - pad_top)
    cy1 = min(orig_h, person_y_max + pad_bot)

    crop_w = cx1 - cx0
    crop_h = cy1 - cy0
    out_h = make_even_mult(args.target_height, 16)
    out_w = make_even_mult(int(round(out_h * (crop_w / crop_h))), 16)
    print(
        f"      Union bbox: x=[{x_min},{x_max}] y=[{y_min},{person_y_max}] -> "
        f"crop [{cx0}:{cx1}, {cy0}:{cy1}] ({crop_w}x{crop_h}) -> SBS {out_w*2}x{out_h}"
    )

    bg_plate_crop_rs = None
    if bg_plate is not None:
        bg_plate_crop_rs = cv2.resize(bg_plate[cy0:cy1, cx0:cx1], (out_w, out_h), interpolation=cv2.INTER_AREA)

    # Pick festive smiling clasp-hands frame (~92% through video) for poster & QR medallion
    poster_idx = min(n_frames - 1, int(round(n_frames * 0.92)))

    os.makedirs(os.path.dirname(os.path.abspath(args.output_raw)), exist_ok=True)
    fourcc = cv2.VideoWriter_fourcc(*"MJPG")
    writer = cv2.VideoWriter(args.output_raw, fourcc, fps, (out_w * 2, out_h))
    if not writer.isOpened():
        raise RuntimeError(f"Failed to open VideoWriter: {args.output_raw}")

    qa_indices = [
        0,
        int(round(n_frames * 0.25)),
        int(round(n_frames * 0.50)),
        int(round(n_frames * 0.72)),
        int(round(n_frames * 0.84)),
        poster_idx,
    ]
    qa_tiles = []
    poster_rgb_saved = None
    poster_ap_saved = None
    poster_at_saved = None

    t3 = time.time()
    for idx in range(n_frames):
        rgb_rs = cv2.resize(frames_rgb_f32[idx][cy0:cy1, cx0:cx1], (out_w, out_h), interpolation=cv2.INTER_AREA)
        ap_rs = np.clip(cv2.resize(person_alphas[idx][cy0:cy1, cx0:cx1], (out_w, out_h), interpolation=cv2.INTER_LINEAR), 0.0, 1.0)
        af_rs = np.clip(cv2.resize(fx_alphas[idx][cy0:cy1, cx0:cx1], (out_w, out_h), interpolation=cv2.INTER_LINEAR), 0.0, 1.0)
        at_rs = np.clip(cv2.resize(total_alphas[idx][cy0:cy1, cx0:cx1], (out_w, out_h), interpolation=cv2.INTER_LINEAR), 0.0, 1.0)

        # Clean person foreground estimation
        fg_est = FB_blur_fusion_foreground_estimator_2(rgb_rs, ap_rs, r=35)
        blend_w = np.clip((ap_rs - 0.55) / 0.37, 0.0, 1.0)[:, :, None]
        rgb_person = rgb_rs * blend_w + fg_est * (1.0 - blend_w)

        if args.mode == "greenscreen":
            # Despill green bounce on person edges, hair, and white sneakers
            edge_mask = np.clip(1.0 - smoothstep(0.65, 0.98, ap_rs), 0.28, 1.0)[:, :, None]
            rgb_person = rgb_person * (1.0 - edge_mask) + despill_green(rgb_person, strength=0.92) * edge_mask

            # Un-mix studio green screen color from translucent fireworks & confetti
            # Solid opaque FX (red/gold "新年快乐" & confetti): direct un-mix + strong despill
            # Additive/glowing fireworks: subtract bg_plate contribution & despill green halo
            unmix = (rgb_rs - (1.0 - af_rs[:, :, None]) * bg_plate_crop_rs) / np.maximum(af_rs[:, :, None], 0.28)
            unmix = np.clip(unmix, 0.0, 1.0)
            rgb_fx = despill_green(unmix, strength=0.95)
            # Keep glowing sparks bright & punchy
            max_fx = np.max(rgb_fx, axis=2, keepdims=True)
            spark_lift = np.clip(np.where(max_fx > 0.35, 1.12, 1.0), 1.0, 1.15)
            rgb_fx = np.clip(rgb_fx * spark_lift, 0.0, 1.0)
        else:
            max_rgb = np.max(rgb_rs, axis=2, keepdims=True)
            norm_hue = rgb_rs / np.maximum(max_rgb, 1e-4)
            vivid_val = np.clip(np.power(np.clip(max_rgb / 0.55, 0.0, 1.0), 0.45) * 1.05, 0.55, 1.0)
            rgb_fx = np.clip(norm_hue * vivid_val, 0.0, 1.0)

        person_w = np.clip(ap_rs / np.maximum(at_rs, 1e-4), 0.0, 1.0)[:, :, None]
        rgb_clean = rgb_person * person_w + rgb_fx * (1.0 - person_w)

        if idx == poster_idx:
            poster_rgb_saved = rgb_clean.copy()
            poster_ap_saved = ap_rs.copy()
            poster_at_saved = at_rs.copy()

        # Zero far exterior (>10px outside total matte) for cleaner H.264 compression
        fg_support = cv2.dilate((at_rs > 0.015).astype(np.uint8), np.ones((17, 17), np.uint8))
        rgb_clean = np.where(fg_support[:, :, None] > 0, rgb_clean, 0.0)

        left_bgr = cv2.cvtColor(np.clip(rgb_clean * 255.0, 0, 255).astype(np.uint8), cv2.COLOR_RGB2BGR)
        a_u8 = np.clip(at_rs * 255.0, 0, 255).astype(np.uint8)
        right_bgr = cv2.cvtColor(a_u8, cv2.COLOR_GRAY2BGR)

        sbs = np.concatenate([left_bgr, right_bgr], axis=1)
        writer.write(sbs)

        if idx in qa_indices:
            bg_bright = np.zeros((out_h, out_w, 3), dtype=np.float32)
            bg_bright[:, :, 0] = np.linspace(0.68, 0.52, out_h)[:, None]
            bg_bright[:, :, 1] = np.linspace(0.74, 0.58, out_h)[:, None]
            bg_bright[:, :, 2] = np.linspace(0.78, 0.64, out_h)[:, None]
            fg_bgr_f = left_bgr.astype(np.float32) / 255.0
            comp_bright = np.clip(fg_bgr_f * at_rs[:, :, None] + bg_bright * (1.0 - at_rs[:, :, None]), 0.0, 1.0)

            bg_dark = np.zeros((out_h, out_w, 3), dtype=np.float32)
            bg_dark[:, :, 0] = np.linspace(0.22, 0.08, out_h)[:, None]
            bg_dark[:, :, 1] = np.linspace(0.16, 0.08, out_h)[:, None]
            bg_dark[:, :, 2] = np.linspace(0.18, 0.10, out_h)[:, None]
            comp_dark = np.clip(fg_bgr_f * at_rs[:, :, None] + bg_dark * (1.0 - at_rs[:, :, None]), 0.0, 1.0)

            tw = 200
            th = int(round(tw * out_h / out_w))
            tile = np.concatenate([
                cv2.resize((comp_bright * 255.0).astype(np.uint8), (tw, th)),
                cv2.resize((comp_dark * 255.0).astype(np.uint8), (tw, th)),
                cv2.resize(right_bgr, (tw, th)),
            ], axis=0)
            qa_tiles.append(tile)

    writer.release()

    # Save festive smiling poster composited onto rich crimson-gold studio backdrop
    if poster_rgb_saved is not None:
        os.makedirs(os.path.dirname(os.path.abspath(args.poster)), exist_ok=True)
        yy, xx = np.mgrid[0:out_h, 0:out_w].astype(np.float32)
        nx, ny = xx / out_w, yy / out_h
        bg_top = np.array([42, 10, 20], np.float32) / 255.0
        bg_bot = np.array([10, 5, 14], np.float32) / 255.0
        poster_bg = bg_top[None, None, :] * (1.0 - ny[..., None]) + bg_bot[None, None, :] * ny[..., None]
        pd = np.sqrt(((nx - 0.5) / 0.48) ** 2 + ((ny - 0.42) / 0.52) ** 2)
        poster_bg += np.array([0.48, 0.14, 0.08], np.float32) * np.exp(-pd * pd * 2.1)[..., None] * 0.45
        p_floor = np.exp(-(((nx - 0.5) / 0.38) ** 2 + ((ny - 0.93) / 0.08) ** 2))[..., None]
        poster_bg += np.array([0.55, 0.36, 0.10], np.float32) * p_floor * 0.42
        p_rim = np.clip(poster_ap_saved - cv2.GaussianBlur(poster_ap_saved, (0, 0), max(2, out_w // 80)), 0.0, 1.0)
        poster = poster_rgb_saved * poster_at_saved[..., None] + poster_bg * (1.0 - poster_at_saved[..., None])
        poster = np.clip(poster + np.array([1.0, 0.80, 0.30], np.float32) * p_rim[..., None] * 0.45, 0.0, 1.0)
        cv2.imwrite(
            args.poster,
            cv2.cvtColor((poster * 255.0).astype(np.uint8), cv2.COLOR_RGB2BGR),
            [cv2.IMWRITE_JPEG_QUALITY, 92],
        )

    if qa_tiles:
        os.makedirs(os.path.dirname(os.path.abspath(args.check)), exist_ok=True)
        cv2.imwrite(args.check, np.concatenate(qa_tiles, axis=1), [cv2.IMWRITE_JPEG_QUALITY, 90])

    print(f"[4/4] SBS raw video + poster + QA sheet written in {time.time() - t3:.1f}s (total {time.time() - t0:.1f}s)")


if __name__ == "__main__":
    main()
