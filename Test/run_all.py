#!/usr/bin/env python
"""批量跑：5 个 App 同款 ggml 模型 × 2 首歌。

- 普通话歌（孙燕姿）：language=zh + App 的 zh prompt
- 粤语歌（邓丽欣）：language=yue + App 的 yue prompt（App 的默认选择）
- 另跑 tiny/base/small/medium 在粤语歌上用 zh（这些模型的词表没有 yue，作回退对照）

用法：python Test/run_all.py
     python Test/run_all.py --only turbo   # 只跑某个模型
"""
from __future__ import annotations

import argparse
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEST = ROOT / "Test"
PY = sys.executable

MODEL_FILES = {
    "tiny": TEST / "models" / "ggml-tiny-q5_1.bin",
    "base": TEST / "models" / "ggml-base-q5_1.bin",
    "small": TEST / "models" / "ggml-small-q5_1.bin",
    "medium": TEST / "models" / "ggml-medium-q5_0.bin",
    "turbo": TEST / "models" / "ggml-large-v3-turbo-q5_0.bin",
}

SONGS = {
    "cookies": ("邓丽欣-他不准我哭03.flac", "yue"),
    "yanzi": ("孙燕姿 - 我怀念的.mp3", "zh"),
}


def build_jobs(only: str | None):
    jobs = []
    for key, (audio, lang) in SONGS.items():
        for model in MODEL_FILES:
            if only and model != only:
                continue
            jobs.append((key, audio, model, lang))
    # 粤语歌 zh 回退对照（tiny~medium 没有 yue 词表，turbo 已有 yue 不再重复）
    if not only or only != "turbo":
        for model in ("tiny", "base", "small", "medium"):
            if only and model != only:
                continue
            jobs.append(("cookies", SONGS["cookies"][0], model, "zh"))
    return jobs


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default=None)
    args = ap.parse_args()

    out_dir = TEST / "out"
    out_dir.mkdir(parents=True, exist_ok=True)
    summary = out_dir / "batch_summary.jsonl"
    log = out_dir / "batch.log"
    failed = 0
    jobs = build_jobs(args.only)

    with log.open("w", encoding="utf-8") as lf:
        for i, (key, audio, model, lang) in enumerate(jobs, 1):
            prefix = f"{key}_{model}_{lang}"
            cmd = [
                PY,
                str(TEST / "asr_test.py"),
                "--model-id",
                model,
                "--model",
                str(MODEL_FILES[model]),
                "--audio",
                audio,
                "--lang",
                lang,
                "--out",
                str(out_dir / prefix),
            ]
            lf.write(f">>> [{i}/{len(jobs)}] {prefix}\n")
            lf.flush()
            t = time.time()
            proc = subprocess.run(
                cmd, cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace"
            )
            elapsed = time.time() - t
            lf.write(proc.stdout or "")
            if proc.returncode != 0:
                failed += 1
                lf.write(f"!!! FAILED rc={proc.returncode}\n{(proc.stderr or '')[-3000:]}\n")
                print(f"[FAIL] {prefix} ({elapsed:.0f}s)")
            else:
                line = (proc.stdout or "").strip().splitlines()
                if line:
                    with summary.open("a", encoding="utf-8") as sf:
                        sf.write(line[-1] + "\n")
                print(f"[OK] {prefix} ({elapsed:.0f}s)")
            lf.flush()

    print(f"DONE jobs={len(jobs)} failed={failed}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
