#!/usr/bin/env python
"""用 whisper.cpp（pywhispercpp）跑 App 内同款 ggml 模型，识别整首歌并输出 txt/json/lrc。

用法：
  python asr_test.py --model-id tiny --model Test/models/ggml-tiny-q5_1.bin \
      --audio "邓丽欣-他不准我哭03.flac" --lang yue --out Test/out/cookies_tiny

输出：
  <out>.json  段级结果（含时间戳）
  <out>.txt   纯文本（校对/评估用）
  <out>.lrc   带时间轴歌词初稿（人工校对用）
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import av
import numpy as np


def decode_audio(path: str, sample_rate: int = 16000) -> np.ndarray:
    """任意音频 -> 16kHz 单声道 float32。用 PyAV 内置 ffmpeg 库，不依赖外部 ffmpeg.exe。"""
    chunks: list[np.ndarray] = []
    with av.open(path) as container:
        stream = container.streams.audio[0]
        resampler = av.AudioResampler(format="flt", layout="mono", rate=sample_rate)
        for frame in container.decode(stream):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):
            chunks.append(out.to_ndarray().reshape(-1))
    if not chunks:
        raise RuntimeError(f"解码失败，没有音频帧: {path}")
    return np.concatenate(chunks).astype(np.float32)


def fmt_ts(ms: int) -> str:
    ms = max(0, int(ms))
    return f"[{ms // 60000:02d}:{(ms // 1000) % 60:02d}.{ms % 1000 // 10:02d}]"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model-id", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--audio", required=True)
    ap.add_argument("--lang", default="auto", choices=["auto", "zh", "yue", "en", "ja"])
    ap.add_argument("--out", required=True)
    ap.add_argument("--threads", type=int, default=10)
    ap.add_argument("--prompt", default=None)
    args = ap.parse_args()

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)

    t0 = time.time()
    audio = decode_audio(args.audio)
    decode_s = time.time() - t0
    dur_s = len(audio) / 16000.0

    from pywhispercpp.model import Model

    t1 = time.time()
    model = Model(
        args.model,
        n_threads=args.threads,
        print_progress=False,
        print_realtime=False,
        print_timestamps=False,
        redirect_whispercpp_logs_to=str(out.with_suffix(".whisper.log")),
    )
    load_s = time.time() - t1

    # 与 App 内 src/services/whisperAsr.ts 的 ASR_LANGUAGES 保持一致
    app_prompts = {
        "zh": "以下是普通话歌曲的歌词，请用简体中文输出歌词。",
        "yue": "以下是粤语歌曲的歌词，请用粤语口语用字输出。",
    }
    prompt = args.prompt if args.prompt is not None else app_prompts.get(args.lang, "")
    params = dict(
        language="" if args.lang == "auto" else args.lang,
        detect_language=args.lang == "auto",
        initial_prompt=prompt,
        max_len=0,
        token_timestamps=False,
        suppress_nst=True,
        temperature=0,
        no_context=False,
    )
    t2 = time.time()
    segments = model.transcribe(audio, **params)
    infer_s = time.time() - t2

    # whisper.cpp 的 segment t0/t1 单位是 10ms，pywhispercpp 原样返回，这里换成毫秒
    lines = [
        {"start": int(s.t0) * 10, "end": int(s.t1) * 10, "text": s.text.strip()}
        for s in segments
        if s.text.strip()
    ]
    lrc_lines = [
        {"start": int(s.t0) * 10, "text": s.text.strip()}
        for s in segments
        if s.text.strip()
    ]

    meta = {
        "model_id": args.model_id,
        "model_file": str(Path(args.model).name),
        "audio": str(Path(args.audio).name),
        "lang": args.lang,
        "duration_s": round(dur_s, 2),
        "decode_s": round(decode_s, 2),
        "load_s": round(load_s, 2),
        "infer_s": round(infer_s, 2),
        "rtf": round(infer_s / dur_s, 3) if dur_s else None,
        "segments": lines,
    }
    out.with_suffix(".json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    out.with_suffix(".txt").write_text(
        "\n".join(l["text"] for l in lines) + "\n", encoding="utf-8"
    )
    lrc = ["[by:Test/asr_test.py]", f"[re:whisper.cpp {args.model_id}]", "[offset:0]"]
    lrc += [f"{fmt_ts(l['start'])}{l['text']}" for l in lrc_lines]
    out.with_suffix(".lrc").write_text("\n".join(lrc) + "\n", encoding="utf-8")

    print(
        json.dumps(
            {
                "model": args.model_id,
                "audio": Path(args.audio).name,
                "duration_s": round(dur_s, 1),
                "infer_s": round(infer_s, 1),
                "rtf": round(infer_s / dur_s, 3) if dur_s else None,
                "segments": len(lines),
                "chars": sum(len(l["text"]) for l in lines),
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
