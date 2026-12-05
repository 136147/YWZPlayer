#!/usr/bin/env python
"""SenseVoiceSmall（阿里 FunAudioLLM，funasr 调用）识别整首歌，输出 text/json/lrc。

用法（在 Test\\.venv-ai 里跑，torch+funasr 环境）：
  python sense_voice_test.py --audio "孙燕姿 - 我怀念的.mp3" --lang zh --out Test/out2/yanzi_sensevoice

说明：
  - 模型 iic/SenseVoiceSmall 从 modelscope 下载（本机 CDN 速度好），首次约 1GB。
  - 内置 fsmn-vad 切分长音频，句子级时间戳来自 VAD 段边界（SenseVoice 不是对齐模型）。
  - 粤语用 language="yue"（SenseVoice 支持 zh/en/yue/ja/ko）。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
import time
from pathlib import Path

import av
import numpy as np
import soundfile as sf


def decode_to_wav(path: str) -> str:
    chunks: list[np.ndarray] = []
    with av.open(path) as container:
        stream = container.streams.audio[0]
        resampler = av.AudioResampler(format="flt", layout="mono", rate=16000)
        for frame in container.decode(stream):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):
            chunks.append(out.to_ndarray().reshape(-1))
    audio = np.concatenate(chunks).astype(np.float32)
    wav = os.path.join(tempfile.gettempdir(), "sv_input16k.wav")
    sf.write(wav, audio, 16000)
    return wav


def fmt_ts(ms: float) -> str:
    ms = max(0, int(ms))
    return f"[{ms // 60000:02d}:{(ms // 1000) % 60:02d}.{ms % 1000 // 10:02d}]"


PUNCT = "，。！？；、…,.!?;: "


def split_sentences(text: str) -> list[str]:
    parts = re.split(f"[{re.escape(PUNCT)}]+", text)
    return [p.strip() for p in parts if p.strip()]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--lang", default="zh", choices=["zh", "yue", "auto", "en"])
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    from funasr import AutoModel
    from funasr.utils.postprocess_utils import rich_transcription_postprocess

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)

    t0 = time.time()
    wav = decode_to_wav(args.audio)
    dec_s = time.time() - t0

    t1 = time.time()
    model = AutoModel(
        model="iic/SenseVoiceSmall",
        vad_model="fsmn-vad",
        vad_kwargs={"max_single_segment_time": 30000},
        disable_update=True,
        disable_pbar=True,
        device="cpu",
    )
    load_s = time.time() - t1

    t2 = time.time()
    res = model.generate(
        input=wav,
        cache={},
        language=args.lang,
        use_itn=True,
        batch_size_s=60,
        merge_vad=True,
        merge_length_s=15,
    )
    infer_s = time.time() - t2

    rec = res[0]
    raw_text = rec.get("text", "")
    text = rich_transcription_postprocess(raw_text)
    ts = rec.get("timestamp") or []
    sentences = split_sentences(text)

    # 句子级时间戳：优先用 rec.timestamp（fsmn-vad 或 sensevoice 输出），没有就按字数均分到 VAD 段
    lrc_lines: list[dict] = []
    if ts and all(isinstance(x, (list, tuple)) and len(x) == 2 for x in ts):
        # 情况 A：每字符一个 [start,end] 时间戳
        if len(ts) >= len(text):
            pos = 0
            for sent in sentences:
                m = text.find(sent, pos)
                if m < 0:
                    continue
                lrc_lines.append({"start": float(ts[m][0]), "text": sent})
                pos = m + len(sent)
        else:
            for (s, e), sent in zip(ts, sentences):
                lrc_lines.append({"start": float(s), "text": sent})

    meta = {
        "model": "SenseVoiceSmall",
        "audio": Path(args.audio).name,
        "lang": args.lang,
        "duration_s": round(len(av.open(args.audio).decode(audio=0)) if False else 0, 2),
        "decode_s": round(dec_s, 2),
        "load_s": round(load_s, 2),
        "infer_s": round(infer_s, 2),
        "text": text,
        "raw_text": raw_text,
        "timestamp": ts,
        "sentences": lrc_lines,
    }
    out.with_suffix(".json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    out.with_suffix(".txt").write_text(text + "\n", encoding="utf-8")
    if lrc_lines:
        lrc = ["[by:Test/sense_voice_test.py]", "[re:SenseVoiceSmall]", "[offset:0]"]
        lrc += [f"{fmt_ts(l['start'])}{l['text']}" for l in lrc_lines]
        out.with_suffix(".lrc").write_text("\n".join(lrc) + "\n", encoding="utf-8")

    print(
        json.dumps(
            {
                "model": "SenseVoiceSmall",
                "audio": Path(args.audio).name,
                "lang": args.lang,
                "infer_s": round(infer_s, 1),
                "chars": len(text),
                "timestamps": len(ts),
                "sentences": len(lrc_lines),
                "text_head": text[:120],
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
