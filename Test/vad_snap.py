#!/usr/bin/env python
"""用 fsmn-vad（funasr）的语音区间校正 lrc 行首时间：落在静音/前奏里的行，吸附到下一个人声段起点。

用法（Test\\.venv-ai）：
  python vad_snap.py --audio "孙燕姿 - 我怀念的.mp3" --lrc "Test/final/孙燕姿 - 我怀念的.lrc" --out Test/out/yanzi_vad.lrc
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
from pathlib import Path

import av
import numpy as np
import soundfile as sf

LRC_RE = re.compile(r"^\[(\d+):(\d+)(?:\.(\d+))?\](.*)$")


def parse_lrc(path: str) -> list[tuple[int, str]]:
    lines = []
    for raw in Path(path).read_text(encoding="utf-8").splitlines():
        m = LRC_RE.match(raw.strip())
        if not m:
            continue
        mm, ss, frac, text = m.groups()
        ms = int(mm) * 60000 + int(ss) * 1000 + int((frac or "0").ljust(3, "0")[:3])
        text = text.strip()
        if text:
            lines.append((ms, text))
    lines.sort()
    return lines


def speech_spans(audio_path: str) -> list[list[int]]:
    from funasr import AutoModel

    chunks: list[np.ndarray] = []
    with av.open(audio_path) as container:
        stream = container.streams.audio[0]
        resampler = av.AudioResampler(format="flt", layout="mono", rate=16000)
        for frame in container.decode(stream):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
    audio = np.concatenate(chunks).astype(np.float32)
    wav = os.path.join(tempfile.gettempdir(), "vad_snap_16k.wav")
    sf.write(wav, audio, 16000)
    model = AutoModel(model="fsmn-vad", disable_update=True, disable_pbar=True, device="cpu")
    res = model.generate(input=wav, cache={}, batch_size_s=60)
    return [[int(s), int(e)] for s, e in res[0]["value"]]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--lrc", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    spans = speech_spans(args.audio)
    lines = parse_lrc(args.lrc)

    # 短于 1.5s 且起点为 0 的段视为前奏噪声，不参与吸附
    spans = [s for s in spans if not (s[0] == 0 and s[1] - s[0] < 1500)]
    starts = [s[0] for s in spans]

    def inside(t: int, pad: int = 400) -> bool:
        return any(a - pad <= t <= b + pad for a, b in spans)

    changes = []
    fixed = []
    for i, (t, text) in enumerate(lines):
        nt = t
        if not inside(t):
            # 找该时间之后最近的人声段起点（30s 内才吸附：前奏/间奏较长也适用）
            cand = [s for s in starts if s >= t - 200]
            if cand and cand[0] - t <= 30000:
                nt = cand[0]
        if nt != t:
            changes.append({"index": i, "text": text, "old_ms": t, "new_ms": nt})
        fixed.append((nt, text))

    order = sorted(fixed)
    lrc = ["[by:Test/vad_snap.py]", "[re:fsmn-vad 校正]", "[offset:0]"]
    for t, text in order:
        ms = max(0, t)
        lrc.append(f"[{ms // 60000:02d}:{(ms // 1000) % 60:02d}.{ms % 1000 // 10:02d}]{text}")
    Path(args.out).write_text("\n".join(lrc) + "\n", encoding="utf-8")

    print(json.dumps({"spans": len(spans), "lines": len(lines), "changes": changes[:10]}, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
