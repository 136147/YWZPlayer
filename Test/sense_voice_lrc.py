#!/usr/bin/env python
"""SenseVoiceSmall + fsmn-vad 分段识别 -> lrc。

思路：fsmn-vad 先给出人声段；每段单独喂给 SenseVoice 得到该段文本；
段内文本按标点拆句，再按字数比例在段时长内分配时间轴。
这样行首时间由 VAD 段边界锚定（对前奏/间奏特别有效），段内为近似。

用法（Test\\.venv-ai）：
  python sense_voice_lrc.py --audio "孙燕姿 - 我怀念的.mp3" --lang zh --out Test/out2/yanzi_sensevoice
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

PUNCT = "，。！？；、…,.!?;: "
SENT_RE = re.compile(f"[{re.escape(PUNCT)}]+")


def decode16k(path: str) -> np.ndarray:
    chunks: list[np.ndarray] = []
    with av.open(path) as container:
        stream = container.streams.audio[0]
        resampler = av.AudioResampler(format="flt", layout="mono", rate=16000)
        for frame in container.decode(stream):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):
            chunks.append(out.to_ndarray().reshape(-1))
    return np.concatenate(chunks).astype(np.float32)


def fmt_ts(ms: float) -> str:
    ms = max(0, int(ms))
    return f"[{ms // 60000:02d}:{(ms // 1000) % 60:02d}.{ms % 1000 // 10:02d}]"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--lang", default="zh", choices=["zh", "yue", "auto"])
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    from funasr import AutoModel
    from funasr.utils.postprocess_utils import rich_transcription_postprocess

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)

    audio = decode16k(args.audio)
    dur = len(audio) / 16000.0
    tmpdir = Path(tempfile.mkdtemp(prefix="sv_"))
    sf.write(tmpdir / "full.wav", audio, 16000)

    t0 = time.time()
    vad = AutoModel(model="fsmn-vad", disable_update=True, disable_pbar=True, device="cpu")
    vad_res = vad.generate(input=str(tmpdir / "full.wav"), cache={}, batch_size_s=60)
    print("vad first", vad_res[0].get("value", [])[:3])

    vad_files = []
    spans = []
    for idx, (s, e) in enumerate(vad_res[0]["value"]):
        s_ms, e_ms = int(s), int(e)
        if e_ms - s_ms < 300:
            continue
        seg = audio[s_ms * 16 : e_ms * 16]
        f = tmpdir / f"seg_{idx:03d}.wav"
        sf.write(f, seg, 16000)
        vad_files.append(str(f))
        spans.append((s_ms, e_ms))

    print("spans", len(spans), "vad_s", round(time.time() - t0, 1))

    t1 = time.time()
    model = AutoModel(
        model="iic/SenseVoiceSmall",
        disable_update=True,
        disable_pbar=True,
        device="cpu",
    )
    res = model.generate(
        input=vad_files,
        cache={},
        language=args.lang,
        use_itn=True,
        batch_size_s=60,
    )
    infer_s = time.time() - t1
    print("infer_s", round(infer_s, 1), "items", len(res))

    lines: list[dict] = []
    full_text = []
    for (s_ms, e_ms), rec in zip(spans, res):
        text = rich_transcription_postprocess(rec.get("text", "")).strip()
        full_text.append(text)
        sents = [x.strip() for x in SENT_RE.split(text) if x.strip()]
        if not sents:
            continue
        total = sum(len(x) for x in sents)
        pos = s_ms
        for sent in sents:
            share = (e_ms - s_ms) * len(sent) / total
            lines.append({"start": int(pos), "text": sent, "end": int(pos + share)})
            pos += share

    meta = {
        "model": "SenseVoiceSmall",
        "audio": Path(args.audio).name,
        "lang": args.lang,
        "duration_s": round(dur, 2),
        "infer_s": round(infer_s, 2),
        "spans": len(spans),
        "full_text": "".join(full_text),
        "lines": lines,
    }
    out.with_suffix(".json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    out.with_suffix(".txt").write_text(meta["full_text"] + "\n", encoding="utf-8")
    lrc = ["[by:Test/sense_voice_lrc.py]", "[re:SenseVoiceSmall+fsmn-vad]", "[offset:0]"]
    for l in lines:
        lrc.append(fmt_ts(l["start"]) + l["text"])
    out.with_suffix(".lrc").write_text("\n".join(lrc) + "\n", encoding="utf-8")
    print(json.dumps({"dur": round(dur, 1), "chars": len(meta["full_text"]), "lines": len(lines)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
