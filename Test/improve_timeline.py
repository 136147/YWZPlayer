#!/usr/bin/env python
"""时间轴校对：在 postprocess 的“段内按字数比例”基础上，用音频能量做两件事：
1. 段首静音修剪：每个 whisper segment 的 t0 常常落在静音上（第一段尤其严重，0:00 就出词），
   在段内找第一个持续有声的帧作为真正起点；
2. 行边界对齐 onset：比例分配后，把每行起点吸附到 ±0.8s 内能量上升最快的点（局部 onset 峰值），
   保证单调递增。

用法：
  python improve_timeline.py --input Test/out/yanzi_medium_zh.json \
      --audio "孙燕姿 - 我怀念的.mp3" --out Test/out2/yanzi_medium_lrc2.lrc \
      --title 我怀念的 --artist 孙燕姿 --model medium
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import av
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from asr_test import decode_audio  # noqa: E402
from postprocess import clean_segments, fmt, split_text, to_simplified  # noqa: E402


def envelope(audio: np.ndarray, hop_ms: int = 10, win_ms: int = 30) -> np.ndarray:
    """返回每 hop_ms 一帧的 RMS 能量（平滑后）。"""
    hop = 16 * hop_ms
    win = 16 * win_ms
    n = max(1, (len(audio) - win) // hop + 1)
    env = np.empty(n, dtype=np.float32)
    for i in range(n):
        seg = audio[i * hop : i * hop + win]
        env[i] = float(np.sqrt(np.mean(seg * seg) + 1e-12))
    if n >= 5:
        k = np.ones(5, dtype=np.float32) / 5
        env = np.convolve(env, k, mode="same")
    return env


def frame_to_ms(f: int, hop_ms: int = 10) -> int:
    return int(f * hop_ms)


def find_voice_start(env: np.ndarray, start_ms: int, end_ms: int, hop_ms: int = 10) -> int:
    """在 [start,end] 内找第一个持续有声的帧；找不到返回 start。"""
    a, b = start_ms // hop_ms, min(len(env), end_ms // hop_ms)
    if b - a < 5:
        return start_ms
    seg = env[a:b]
    peak = float(np.percentile(seg, 95))
    if peak <= 1e-5:
        return start_ms
    thr = 0.15 * peak
    f = 0
    for i in range(0, len(seg) - 3):
        if seg[i] > thr and seg[i + 1] > thr and seg[i + 2] > thr:
            f = i
            break
    else:
        return start_ms
    return frame_to_ms(a + f, hop_ms)


def onset_snap(env: np.ndarray, t_ms: int, lo_ms: int, hi_ms: int, hop_ms: int = 10) -> int:
    """在 [lo,hi] 内找能量上升最快的帧，作为行起点。"""
    a, b = max(0, lo_ms // hop_ms), min(len(env) - 2, hi_ms // hop_ms)
    if b <= a + 2:
        return t_ms
    diff = np.diff(env[a:b])
    # 只考虑正向上升，并避免吸附到太弱的噪声
    cand = np.where(diff > 0.02 * float(np.max(env) + 1e-9))[0]
    if len(cand) == 0:
        return t_ms
    # 取上升幅度最大者；平票时取离原位置最近的
    best = max(cand, key=lambda i: (diff[i], -abs((a + i) * hop_ms - t_ms)))
    return frame_to_ms(a + int(best), hop_ms)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--audio", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--title", default="")
    ap.add_argument("--artist", default="")
    ap.add_argument("--model", default="")
    ap.add_argument("--max-repeat", type=int, default=2)
    ap.add_argument("--snap", default="0.8", type=float, help="行起点吸附窗口（秒），0=关闭")
    ap.add_argument("--no-trim", action="store_true")
    args = ap.parse_args()

    data = json.loads(Path(args.input).read_text(encoding="utf-8"))
    segments = clean_segments(data["segments"], args.max_repeat)
    audio = decode_audio(args.audio)
    env = envelope(audio)
    hop = 10
    snap_ms = int(args.snap * 1000)

    out = ["[ti:" + to_simplified(args.title) + "]"]
    if args.artist:
        out.append("[ar:" + to_simplified(args.artist) + "]")
    out += ["[by:whisper.cpp " + args.model + " / Test/improve_timeline.py]", "[offset:0]", ""]

    cursor = 0
    for seg in segments:
        chunks: list[str] = []
        for line in seg["lines"]:
            chunks.extend(split_text(to_simplified(line)))
        if not chunks:
            continue
        start = int(seg["start"])
        end = max(int(seg["end"]), start + 600)
        if not args.no_trim:
            start = max(start, find_voice_start(env, start, end, hop))
        span = max(end - start, 600)
        total = sum(len(c) for c in chunks) or 1
        pos = max(cursor, start)
        for idx, c in enumerate(chunks):
            if idx == 0:
                line_t = pos
            else:
                # 先按字数比例得到理想位置，再吸附到附近 onset
                ideal = pos
                line_t = ideal
                if snap_ms > 0:
                    snapped = onset_snap(env, ideal, pos - snap_ms, pos + snap_ms, hop)
                    line_t = max(snapped, cursor + 300)
                line_t = max(line_t, start)
            out.append(f"{fmt(line_t)}{c}")
            cursor = max(cursor, line_t) + max(600, round(span * len(c) / total))
            pos = cursor
    out.append("")

    dest = Path(args.out)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text("\n".join(out), encoding="utf-8")
    print(f"wrote {dest} ({len(out)} lines)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
