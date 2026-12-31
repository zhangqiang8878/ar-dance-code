#!/usr/bin/env python3
"""
Hybrid AI + Luminous FX matting for `真人舞蹈新年祝福.mp4` -> Side-by-Side Alpha-Split video.
Runs in WSL2 conda env `lhmpp` using local BiRefNet-general-epoch_244.pth on CUDA.

Combines:
  1. BiRefNet neural foreground matte for the dancing person (keeps dark black jacket & pants 100% solid)
  2. Luminous FX matte for the black-background fireworks, golden confetti, and glowing "新年快乐" banner

Output:
  - Left half:  clean foreground RGB (natural person + vivid un-premultiplied fireworks/text)
  - Right half: crisp grayscale alpha matte
  - Cropped so sneaker soles align cleanly to bottom edge (y = 0 on the 3D AR holographic pedestal)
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


def extract_luminous_fx_alpha(rgb_f32: np.ndarray, floor_y_ratio: float = 0.84) -> np.ndarray:
    """Extract alpha for glowing fireworks, confetti, and '新年快乐' text on pure black studio bg."""
    h, w, _ = rgb_f32.shape
    max_c = np.max(rgb_f32, axis=2)
    min_c = np.min(rgb_f32, axis=2)
    chroma = max_c - min_c
    fx_energy = max_c + 0.55 * chroma

    # Subtle dark gray floor reflection near bottom has low chroma (~0) and max_c <= 0.085
    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
    in_floor = smoothstep(floor_y_ratio, floor_y_ratio + 0.08, yy)
    low_chroma = 1.0 - smoothstep(0.03, 0.08, chroma)
    bg_floor = 0.072 + 0.055 * in_floor * low_chroma

    alpha_fx = smoothstep(bg_floor, 0.45, fx_energy)
    # Keep dim outer black-blend fringes transparent so fireworks never darken bright rooms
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
    print(f"[1/4] Loaded {n_frames} frames ({orig_w}x{orig_h} @ {fps:.2f} fps) in {time.time() - t0:.1f}s")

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
    fx_alphas = []
    total_alphas = []
    bs = max(1, args.batch_size)
    with torch.no_grad(), torch.amp.autocast("cuda", dtype=torch.float16, enabled=(device == "cuda")):
        for start in range(0, n_frames, bs):
            batch_frames = frames_bgr[start : start + bs]
            rgb_list = [cv2.cvtColor(f, cv2.COLOR_BGR2RGB) for f in batch_frames]
            tensors = [tfm(Image.fromarray(r)) for r in rgb_list]
            inp = torch.stack(tensors, dim=0).to(device)
            preds = model(inp)[-1].sigmoid().float().cpu().numpy()
            for r_u8, p in zip(rgb_list, preds):
                m_person = cv2.resize(p[0], (orig_w, orig_h), interpolation=cv2.INTER_LINEAR)
                m_person = keep_main_component(m_person)
                m_person = np.clip((m_person - 0.03) / 0.955, 0.0, 1.0)

                rgb_f32 = r_u8.astype(np.float32) / 255.0
                m_fx = extract_luminous_fx_alpha(rgb_f32)
                m_total = np.maximum(m_person, m_fx)

                person_alphas.append(m_person)
                fx_alphas.append(m_fx)
                total_alphas.append(m_total)
            if (start // bs) % 15 == 0 or start + bs >= n_frames:
                print(f"      Segmented {min(start + bs, n_frames)}/{n_frames} frames...")
    print(f"[3/4] Hybrid BiRefNet + Luminous FX segmentation done in {time.time() - t2:.1f}s")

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
    pad_top = 24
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

    # Save festive smiling poster (~90% through video: smiling + pointing + "新年快乐" + full fireworks!)
    poster_idx = min(n_frames - 1, int(round(n_frames * 0.90)))
    os.makedirs(os.path.dirname(os.path.abspath(args.poster)), exist_ok=True)
    p_rgb = cv2.cvtColor(frames_bgr[poster_idx][cy0:cy1, cx0:cx1], cv2.COLOR_BGR2RGB)
    p_rgb = cv2.resize(p_rgb, (out_w, out_h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
    p_ap = cv2.resize(np.clip(person_alphas[poster_idx][cy0:cy1, cx0:cx1], 0.0, 1.0), (out_w, out_h), interpolation=cv2.INTER_LINEAR)
    p_at = cv2.resize(np.clip(total_alphas[poster_idx][cy0:cy1, cx0:cx1], 0.0, 1.0), (out_w, out_h), interpolation=cv2.INTER_LINEAR)

    # Festive dark crimson-gold-indigo holographic studio backdrop for poster
    yy, xx = np.mgrid[0:out_h, 0:out_w].astype(np.float32)
    nx, ny = xx / out_w, yy / out_h
    bg_top = np.array([28, 10, 22], np.float32) / 255.0
    bg_bot = np.array([8, 6, 16], np.float32) / 255.0
    poster_bg = bg_top[None, None, :] * (1.0 - ny[..., None]) + bg_bot[None, None, :] * ny[..., None]
    pd = np.sqrt(((nx - 0.5) / 0.48) ** 2 + ((ny - 0.45) / 0.52) ** 2)
    poster_bg += np.array([0.42, 0.14, 0.08], np.float32) * np.exp(-pd * pd * 2.1)[..., None] * 0.42
    p_floor = np.exp(-(((nx - 0.5) / 0.38) ** 2 + ((ny - 0.93) / 0.08) ** 2))[..., None]
    poster_bg += np.array([0.55, 0.36, 0.10], np.float32) * p_floor * 0.42

    p_rim = np.clip(p_ap - cv2.GaussianBlur(p_ap, (0, 0), max(2, out_w // 80)), 0.0, 1.0)
    poster = p_rgb * p_at[..., None] + poster_bg * (1.0 - p_at[..., None])
    poster = np.clip(poster + np.array([1.0, 0.80, 0.30], np.float32) * p_rim[..., None] * 0.50, 0.0, 1.0)
    cv2.imwrite(
        args.poster,
        cv2.cvtColor((poster * 255.0).astype(np.uint8), cv2.COLOR_RGB2BGR),
        [cv2.IMWRITE_JPEG_QUALITY, 92],
    )

    os.makedirs(os.path.dirname(os.path.abspath(args.output_raw)), exist_ok=True)
    fourcc = cv2.VideoWriter_fourcc(*"MJPG")
    writer = cv2.VideoWriter(args.output_raw, fourcc, fps, (out_w * 2, out_h))
    if not writer.isOpened():
        raise RuntimeError(f"Failed to open VideoWriter: {args.output_raw}")

    qa_indices = [0, 48, 115, 155, 195, poster_idx]
    qa_tiles = []

    t3 = time.time()
    for idx in range(n_frames):
        rgb_crop = cv2.cvtColor(frames_bgr[idx][cy0:cy1, cx0:cx1], cv2.COLOR_BGR2RGB)
        ap_crop = person_alphas[idx][cy0:cy1, cx0:cx1]
        af_crop = fx_alphas[idx][cy0:cy1, cx0:cx1]
        at_crop = total_alphas[idx][cy0:cy1, cx0:cx1]

        rgb_rs = cv2.resize(rgb_crop, (out_w, out_h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
        ap_rs = np.clip(cv2.resize(ap_crop, (out_w, out_h), interpolation=cv2.INTER_LINEAR), 0.0, 1.0)
        af_rs = np.clip(cv2.resize(af_crop, (out_w, out_h), interpolation=cv2.INTER_LINEAR), 0.0, 1.0)
        at_rs = np.clip(cv2.resize(at_crop, (out_w, out_h), interpolation=cv2.INTER_LINEAR), 0.0, 1.0)

        # Clean person edge estimation (removes dark studio boundary bleed around hair/sneakers)
        fg_est = FB_blur_fusion_foreground_estimator_2(rgb_rs, ap_rs, r=35)
        blend_w = np.clip((ap_rs - 0.55) / 0.37, 0.0, 1.0)[:, :, None]
        rgb_person = rgb_rs * blend_w + fg_est * (1.0 - blend_w)

        # Un-premultiply luminous fireworks & "新年快乐" glow against black so sparks stay
        # pure vivid gold/magenta/cyan even over bright sunlit camera rooms (zero dark halo)
        max_rgb = np.max(rgb_rs, axis=2, keepdims=True)
        norm_hue = rgb_rs / np.maximum(max_rgb, 1e-4)
        vivid_val = np.clip(np.power(np.clip(max_rgb / 0.55, 0.0, 1.0), 0.45) * 1.05, 0.55, 1.0)
        rgb_fx = np.clip(norm_hue * vivid_val, 0.0, 1.0)

        person_w = np.clip(ap_rs / np.maximum(at_rs, 1e-4), 0.0, 1.0)[:, :, None]
        rgb_clean = rgb_person * person_w + rgb_fx * (1.0 - person_w)

        # Zero far exterior (>10px outside total matte) for cleaner H.264 compression
        fg_support = cv2.dilate((at_rs > 0.015).astype(np.uint8), np.ones((17, 17), np.uint8))
        rgb_clean = np.where(fg_support[:, :, None] > 0, rgb_clean, 0.0)

        left_bgr = cv2.cvtColor(np.clip(rgb_clean * 255.0, 0, 255).astype(np.uint8), cv2.COLOR_RGB2BGR)
        a_u8 = np.clip(at_rs * 255.0, 0, 255).astype(np.uint8)
        right_bgr = cv2.cvtColor(a_u8, cv2.COLOR_GRAY2BGR)

        sbs = np.concatenate([left_bgr, right_bgr], axis=1)
        writer.write(sbs)

        if idx in qa_indices:
            # Build visual QA tile: top=bright room composite, mid=dark room composite, bot=alpha matte
            bg_bright = np.zeros((out_h, out_w, 3), dtype=np.float32)
            bg_bright[:, :, 0] = np.linspace(0.68, 0.52, out_h)[:, None]  # B
            bg_bright[:, :, 1] = np.linspace(0.74, 0.58, out_h)[:, None]  # G
            bg_bright[:, :, 2] = np.linspace(0.78, 0.64, out_h)[:, None]  # R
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
    if qa_tiles:
        os.makedirs(os.path.dirname(os.path.abspath(args.check)), exist_ok=True)
        cv2.imwrite(args.check, np.concatenate(qa_tiles, axis=1), [cv2.IMWRITE_JPEG_QUALITY, 90])

    print(f"[4/4] SBS raw video + QA sheet written in {time.time() - t3:.1f}s (total {time.time() - t0:.1f}s)")


if __name__ == "__main__":
    main()
