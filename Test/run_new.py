#!/usr/bin/env python
"""跑新增模型：whisper.cpp 的 large-v3-q5 / turbo-q8 / 粤语 small 微调。
输出到 Test/out2/；结果打印汇总，供后续 evaluate2 使用。

用法：
  python run_new.py               # 全部
  python run_new.py --only largev3_q5,cantonese_small
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PY = str(ROOT / "Test" / ".venv" / "Scripts" / "python.exe")
OUT = ROOT / "Test" / "out2"

AUDIO = {
    "cookies": ROOT / "邓丽欣-他不准我哭03.flac",
    "yanzi": ROOT / "孙燕姿 - 我怀念的.mp3",
}
MODELS = {
    "largev3_q5": ROOT / "Test" / "models" / "ggml-large-v3-q5_0.bin",
    "turbo_q8": ROOT / "Test" / "models" / "ggml-large-v3-turbo-q8_0.bin",
    "cantonese_small": ROOT / "Test" / "models" / "ggml-small-cantonese.bin",
}
JOBS = [
    ("largev3_q5", "cookies", "yue"),
    ("largev3_q5", "yanzi", "zh"),
    ("turbo_q8", "cookies", "yue"),
    ("turbo_q8", "yanzi", "zh"),
    ("cantonese_small", "cookies", "zh"),
    ("cantonese_small", "cookies", "yue"),
    ("cantonese_small", "yanzi", "zh"),
]


def run_one(model_key: str, song: str, lang: str) -> dict:
    model = MODELS[model_key]
    if not model.exists():
        return {"job": f"{song}_{model_key}_{lang}", "error": f"missing {model.name}"}
    tag = f"{song}_{model_key}_{lang}"
    out = OUT / tag
    cmd = [
        PY,
        str(ROOT / "Test" / "asr_test.py"),
        "--model-id", model_key,
        "--model", str(model),
        "--audio", str(AUDIO[song]),
        "--lang", lang,
        "--out", str(out),
    ]
    t = time.time()
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", timeout=3600)
    except subprocess.TimeoutExpired:
        return {"job": tag, "error": "timeout"}
    rec = {"job": tag, "rc": p.returncode, "sec": round(time.time() - t, 1)}
    if p.returncode != 0:
        rec["error"] = (p.stderr or p.stdout)[-500:]
        return rec
    try:
        rec.update(json.loads(p.stdout.strip().splitlines()[-1]))
    except Exception:
        rec["stdout"] = p.stdout[-300:]
    return rec


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    args = ap.parse_args()
    only = {x.strip() for x in args.only.split(",") if x.strip()}
    OUT.mkdir(parents=True, exist_ok=True)
    log = OUT / "batch2.log"
    summary = []
    with log.open("a" if log.exists() else "w", encoding="utf-8") as lf:
        for i, (m, song, lang) in enumerate(JOBS, 1):
            tag = f"{song}_{m}_{lang}"
            if only and tag not in only:
                continue
            print(f"[{i}/{len(JOBS)}] {tag}", flush=True)
            rec = run_one(m, song, lang)
            summary.append(rec)
            lf.write(json.dumps(rec, ensure_ascii=False) + "\n")
            lf.flush()
            print(json.dumps(rec, ensure_ascii=False), flush=True)
    (OUT / "batch2_summary.jsonl").write_text(
        "\n".join(json.dumps(r, ensure_ascii=False) for r in summary), encoding="utf-8"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
