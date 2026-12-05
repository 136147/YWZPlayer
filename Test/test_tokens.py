#!/usr/bin/env python
"""验证 whisper.cpp 底层能力：
1. token 级时间（_pywhispercpp.whisper_full_get_token_data 的 t0/t1/t_dtw）；
2. silero VAD（whisper_vad_*）是否能把前奏音乐判成非语音。

跑法：Test\\.venv\\Scripts\\python Test\\test_tokens.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "Test"))

import _pywhispercpp as pw  # noqa: E402
from asr_test import decode_audio  # noqa: E402

MODEL = ROOT / "Test" / "models" / "ggml-tiny-q5_1.bin"
VAD = ROOT / "Test" / "models" / "ggml-silero-v5.1.2.bin"
AUDIO = ROOT / "孙燕姿 - 我怀念的.mp3"


def introspect() -> None:
    for name in ("whisper_vad_init_from_file_with_params", "whisper_vad_default_context_params",
                 "whisper_vad_default_params", "whisper_vad_detect_speech", "whisper_vad_segments_from_samples",
                 "whisper_vad_probs", "whisper_full_get_token_data"):
        fn = getattr(pw, name, None)
        print(name, "=", getattr(fn, "__doc__", None))


def token_test(audio: np.ndarray) -> None:
    from pywhispercpp.model import Model

    m = Model(str(MODEL), n_threads=8, print_progress=False, print_realtime=False,
              print_timestamps=False, redirect_whispercpp_logs_to=str(ROOT / "Test" / "out2" / "tiny.whisper.log"))
    m.transcribe(audio, language="zh", token_timestamps=True, max_len=0, suppress_nst=True, temperature=0, no_context=False)
    ctx = getattr(m, "_ctx", None)
    print("ctx attr:", type(ctx))
    try:
        n = pw.whisper_full_n_segments(ctx)
    except Exception as e:
        print("n_segments error", e)
        return
    print("segments:", n)
    for i in range(min(n, 3)):
        t0, t1 = pw.whisper_full_get_segment_t0(ctx, i), pw.whisper_full_get_segment_t1(ctx, i)
        text = pw.whisper_full_get_segment_text(ctx, i).decode("utf-8", "replace")
        nt = pw.whisper_full_n_tokens(ctx, i)
        print(f"seg{i} t0={t0} t1={t1} tokens={nt} text={text[:20]}")
        for j in range(min(nt, 6)):
            try:
                td = pw.whisper_full_get_token_data(ctx, i, j)
                attrs = {k: getattr(td, k, "?") for k in ("t0", "t1", "t_dtw", "id")}
                print("   tok", j, attrs, pw.whisper_full_get_token_text(ctx, i, j))
            except Exception as e:
                print("   token data error:", e)
                break


def vad_test(audio: np.ndarray) -> None:
    if not VAD.exists():
        print("VAD model missing:", VAD)
        return
    try:
        cparams = pw.whisper_vad_default_context_params()
        vctx = pw.whisper_vad_init_from_file_with_params(str(VAD), cparams)
        segs = pw.whisper_vad_segments_from_samples(vctx, audio)
        n = pw.whisper_vad_segments_n_segments(segs)
        print("vad segments:", n)
        for i in range(min(n, 8)):
            t0 = pw.whisper_vad_segments_get_segment_t0(segs, i)
            t1 = pw.whisper_vad_segments_get_segment_t1(segs, i)
            print(f"  vad{i} t0={t0} t1={t1}  ({t0*10/1000:.2f}s - {t1*10/1000:.2f}s)")
        pw.whisper_vad_free_segments(segs)
        pw.whisper_vad_free(vctx)
    except Exception as e:
        print("vad error:", type(e).__name__, e)


def main() -> int:
    introspect()
    audio = decode_audio(str(AUDIO))
    print("audio s:", round(len(audio) / 16000, 1))
    # token 测试只取前 40s，快
    token_test(audio[: 16000 * 40])
    vad_test(audio)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
