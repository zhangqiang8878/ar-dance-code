#!/usr/bin/env python3
"""
High-precision offline AI matting for `魏总跳舞.mp4` -> Side-by-Side Alpha-Split video.
Runs in WSL2 conda env `lhmpp` using local BiRefNet-general-epoch_244.pth on CUDA.

Output:
  - Left half:  decontaminated foreground RGB (Photoroom FB blur-fusion estimator, halo-free)
  - Right half: crisp grayscale alpha matte
  - Tightly cropped across all frames so sneaker soles align cleanly to bottom edge (y = 0 in AR)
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
    """Remove tiny disconnected background specks while preserving soft silhouette edges."""
    binary = (alpha_f32 > thresh).astype(np.uint8)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(binary, connectivity=8)
    if num_labels <= 2:
        return alpha_f32
    areas = stats[1:, cv2.CC_STAT_AREA]
    main_label = 1 + int(np.argmax(areas))
    # Dilate main component slightly so anti-aliased edge pixels remain untouched
    main_mask = (labels == main_label).astype(np.uint8)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))
    keep_region = cv2.dilate(main_mask, kernel, iterations=1)
    return alpha_f32 * keep_region.astype(np.float32)


def make_even_mult(val: int, mult: int = 16) -> int:
    return max(mult, int(round(val / mult) * mult))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True, help="Input MP4 path")
    parser.add_argument("--output-raw", required=True, help="Output video-only AVI/MP4 path for ffmpeg mux")
    parser.add_argument("--poster", required=True, help="Output smiling poster JPG path")
    parser.add_argument("--check", required=True, help="Output diagnostic matte check JPG path")
    parser.add_argument("--weights", default=DEFAULT_WEIGHTS)
    parser.add_argument("--target-height", type=int, default=864, help="Single-view output height (multiple of 16)")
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
    alphas = []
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
                m = cv2.resize(p[0], (orig_w, orig_h), interpolation=cv2.INTER_LINEAR)
                m = keep_main_component(m)
                # Suppress ultra-faint compression floor (<0.025 -> 0) and solidify interior (>0.985 -> 1)
                m = np.clip((m - 0.025) / 0.96, 0.0, 1.0)
                alphas.append(m)
            if (start // bs) % 15 == 0 or start + bs >= n_frames:
                print(f"      Segmented {min(start + bs, n_frames)}/{n_frames} frames...")
    print(f"[3/4] BiRefNet inference done in {time.time() - t2:.1f}s")

    # Compute union bounding box across all frames so feet sit right at y=0 and frame is tightly utilized
    x_min, y_min, x_max, y_max = orig_w, orig_h, 0, 0
    for m in alphas:
        ys, xs = np.where(m > 0.20)
        if len(xs) == 0:
            continue
        x_min = min(x_min, int(xs.min()))
        x_max = max(x_max, int(xs.max()))
        y_min = min(y_min, int(ys.min()))
        y_max = max(y_max, int(ys.max()))

    box_w = x_max - x_min + 1
    box_h = y_max - y_min + 1
    pad_x = int(round(box_w * 0.055))
    pad_top = int(round(box_h * 0.045))
    pad_bot = 6  # Tiny 6px sole margin so sneakers sit right on the AR floor plane y = 0!

    cx0 = max(0, x_min - pad_x)
    cx1 = min(orig_w, x_max + pad_x)
    cy0 = max(0, y_min - pad_top)
    cy1 = min(orig_h, y_max + pad_bot)

    crop_w = cx1 - cx0
    crop_h = cy1 - cy0
    out_h = make_even_mult(args.target_height, 16)
    out_w = make_even_mult(int(round(out_h * (crop_w / crop_h))), 16)
    print(
        f"      Union bbox: x=[{x_min},{x_max}] y=[{y_min},{y_max}] -> "
        f"crop [{cx0}:{cx1}, {cy0}:{cy1}] ({crop_w}x{crop_h}) -> SBS {out_w*2}x{out_h}"
    )

    # Save smiling hologram poster from late frame (~85% through video where he points & smiles)
    poster_idx = min(n_frames - 1, int(n_frames * 0.85))
    os.makedirs(os.path.dirname(os.path.abspath(args.poster)), exist_ok=True)
    p_rgb = cv2.cvtColor(frames_bgr[poster_idx][cy0:cy1, cx0:cx1], cv2.COLOR_BGR2RGB)
    p_rgb = cv2.resize(p_rgb, (out_w, out_h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
    p_a = cv2.resize(np.clip(alphas[poster_idx][cy0:cy1, cx0:cx1], 0.0, 1.0), (out_w, out_h), interpolation=cv2.INTER_LINEAR)
    yy, xx = np.mgrid[0:out_h, 0:out_w].astype(np.float32)
    nx, ny = xx / out_w, yy / out_h
    bg_top = np.array([13, 21, 34], np.float32) / 255.0
    bg_bot = np.array([4, 6, 11], np.float32) / 255.0
    poster_bg = bg_top[None, None, :] * (1.0 - ny[..., None]) + bg_bot[None, None, :] * ny[..., None]
    pd = np.sqrt(((nx - 0.5) / 0.46) ** 2 + ((ny - 0.55) / 0.58) ** 2)
    poster_bg = poster_bg + np.array([0.05, 0.28, 0.38], np.float32) * np.exp(-pd * pd * 2.2)[..., None] * 0.55
    p_glow = np.exp(-(((nx - 0.5) / 0.36) ** 2 + ((ny - 0.93) / 0.09) ** 2))[..., None]
    poster_bg = poster_bg + np.array([0.12, 0.42, 0.52], np.float32) * p_glow * 0.35
    p_rim = np.clip(p_a - cv2.GaussianBlur(p_a, (0, 0), max(2, out_w // 80)), 0.0, 1.0)
    poster = p_rgb * p_a[..., None] + poster_bg * (1.0 - p_a[..., None])
    poster = np.clip(poster + np.array([0.18, 0.88, 1.0], np.float32) * p_rim[..., None] * 0.55, 0.0, 1.0)
    cv2.imwrite(
        args.poster,
        cv2.cvtColor((poster * 255.0).astype(np.uint8), cv2.COLOR_RGB2BGR),
        [cv2.IMWRITE_JPEG_QUALITY, 92],
    )

    # Write Side-by-Side Alpha-Split lossless-ish intermediate video (MJPG in AVI for fast handoff to ffmpeg H.264)
    os.makedirs(os.path.dirname(os.path.abspath(args.output_raw)), exist_ok=True)
    fourcc = cv2.VideoWriter_fourcc(*"MJPG")
    writer = cv2.VideoWriter(args.output_raw, fourcc, fps, (out_w * 2, out_h))
    if not writer.isOpened():
        raise RuntimeError(f"Failed to open VideoWriter: {args.output_raw}")

    # Pick 6 sample indices for visual QA contact sheet
    qa_indices = [int(round(i * (n_frames - 1) / 5)) for i in range(6)]
    qa_tiles = []

    t3 = time.time()
    for idx in range(n_frames):
        rgb_crop = cv2.cvtColor(frames_bgr[idx][cy0:cy1, cx0:cx1], cv2.COLOR_BGR2RGB)
        a_crop = alphas[idx][cy0:cy1, cx0:cx1]

        rgb_rs = cv2.resize(rgb_crop, (out_w, out_h), interpolation=cv2.INTER_AREA)
        a_rs = cv2.resize(a_crop, (out_w, out_h), interpolation=cv2.INTER_LINEAR)
        a_rs = np.clip(a_rs, 0.0, 1.0)

        # Photoroom Fast Foreground Estimation removes white studio halo on hair/hands/jacket edges!
        fg_est = FB_blur_fusion_foreground_estimator_2(rgb_rs.astype(np.float32) / 255.0, a_rs, r=45)
        # Keep interior (alpha > 0.92) 100% original crisp texture, use fg_est on boundary + exterior bleed
        blend_w = np.clip((a_rs - 0.55) / 0.37, 0.0, 1.0)[:, :, None]
        rgb_clean = rgb_rs.astype(np.float32) / 255.0 * blend_w + fg_est * (1.0 - blend_w)

        # Zero far exterior (>14px outside matte) to neutral dark-gray for better H.264 compression
        fg_support = cv2.dilate((a_rs > 0.01).astype(np.uint8), np.ones((21, 21), np.uint8))
        rgb_clean = np.where(fg_support[:, :, None] > 0, rgb_clean, 0.0)

        left_bgr = cv2.cvtColor(np.clip(rgb_clean * 255.0, 0, 255).astype(np.uint8), cv2.COLOR_RGB2BGR)
        a_u8 = np.clip(a_rs * 255.0, 0, 255).astype(np.uint8)
        right_bgr = cv2.cvtColor(a_u8, cv2.COLOR_GRAY2BGR)

        sbs = np.concatenate([left_bgr, right_bgr], axis=1)
        writer.write(sbs)

        if idx in qa_indices:
            # Build visual QA tile: top=composited on dark gradient room, bottom=alpha matte
            bg_dark = np.zeros((out_h, out_w, 3), dtype=np.float32)
            bg_dark[:, :, 0] = np.linspace(0.24, 0.08, out_h)[:, None]  # B
            bg_dark[:, :, 1] = np.linspace(0.18, 0.09, out_h)[:, None]  # G
            bg_dark[:, :, 2] = np.linspace(0.15, 0.11, out_h)[:, None]  # R
            # Add checkerboard subtle floor lines near bottom
            bg_dark[int(out_h * 0.88):, :, :] += 0.06
            fg_bgr_f = cv2.cvtColor(np.clip(rgb_clean * 255.0, 0, 255).astype(np.uint8), cv2.COLOR_RGB2BGR).astype(np.float32) / 255.0
            comp = fg_bgr_f * a_rs[:, :, None] + bg_dark * (1.0 - a_rs[:, :, None])
            comp_u8 = np.clip(comp * 255.0, 0, 255).astype(np.uint8)
            tile = np.concatenate([
                cv2.resize(comp_u8, (240, int(round(240 * out_h / out_w)))),
                cv2.resize(right_bgr, (240, int(round(240 * out_h / out_w)))),
            ], axis=0)
            qa_tiles.append(tile)

    writer.release()
    if qa_tiles:
        os.makedirs(os.path.dirname(os.path.abspath(args.check)), exist_ok=True)
        cv2.imwrite(args.check, np.concatenate(qa_tiles, axis=1), [cv2.IMWRITE_JPEG_QUALITY, 90])

    print(f"[4/4] SBS raw video + QA sheet written in {time.time() - t3:.1f}s (total {time.time() - t0:.1f}s)")


if __name__ == "__main__":
    main()
