#!/usr/bin/env python
"""把 whisper 段级结果整理成便于人工校对的 lrc：
- 丢弃：水印/片尾卡（SILENGIA、优优独播…）、initial_prompt 回显、纯 meta 行（“歌词，”）、连续重复句
  （whisper 在歌尾音乐上常复读同一句，最多保留 --max-repeat 次）
- 按中文标点把长段拆成短句（App 编辑页也是让用户自己拆句，这里先拆好）
- 每句时长按字符数在段内按比例分配，时间轴单调递增
- 头部写入 ti/ar/by 标签；可用 OpenCC 转简体

注意：whisper.cpp 一个 segment 的 text 可能含多行（用 \n 分隔），必须按行处理，
否则段级去重会漏掉段内复读。

用法：python Test/postprocess.py --input Test/out/yanzi_medium_zh.json \
      --out "Test/final/孙燕姿 - 我怀念的.lrc" --title "我怀念的" --artist "孙燕姿" --model medium
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

SPLIT_RE = re.compile(r"(?<=[，。！？；、,.!?;])\s*")
CLEAN_RE = re.compile(r"^[\s，。！？；、,.!?;…]+$")
WATERMARK_RE = re.compile(r"SILENG|优优独播|YoYo|Television|Exclusive", re.I)
PROMPT_LEAK_RE = re.compile(r"请用(粤语|简体|普通话)|以下是(普通话|粤语)")
META_LINE_RE = re.compile(r"^(歌词|作词|作曲|编曲|词|曲|演唱|制作人|监制|出品)\s*[，,。]?$")
LATIN_ONLY_RE = re.compile(r"^[A-Za-z0-9\s.,'’!?]+$")


def norm_key(text: str) -> str:
    return re.sub(r"[\s，。！？；、,.!?;…'’]", "", text).lower()


def to_simplified(text: str) -> str:
    try:
        from opencc import OpenCC

        return OpenCC("t2s").convert(text)
    except Exception:  # opencc 缺失时保持原文
        return text


def fmt(ms: int) -> str:
    ms = max(0, int(ms))
    return f"[{ms // 60000:02d}:{(ms // 1000) % 60:02d}.{ms % 1000 // 10:02d}]"


def split_text(text: str) -> list[str]:
    parts = [p.strip() for p in SPLIT_RE.split(text) if p.strip()]
    parts = [p for p in parts if not CLEAN_RE.match(p)]
    return parts or ([text.strip()] if text.strip() else [])


def clean_segments(segments: list[dict], max_repeat: int = 2) -> list[dict]:
    """一个 whisper segment 可能含多行；逐行过滤后保留该段的时间范围。"""
    kept: list[dict] = []
    seen: dict[str, int] = {}
    last_key = None
    for seg in segments:
        sublines: list[str] = []
        for raw in (seg.get("text") or "").splitlines():
            text = raw.strip()
            if not text or WATERMARK_RE.search(text) or PROMPT_LEAK_RE.search(text):
                continue
            key = norm_key(text)
            if not key or META_LINE_RE.match(key) or LATIN_ONLY_RE.match(text):
                continue
            if key == last_key:  # 紧邻的相同句只保留一次
                continue
            seen[key] = seen.get(key, 0) + 1
            if seen[key] > max_repeat:  # 歌尾复读最多留 max_repeat 次
                continue
            last_key = key
            sublines.append(text)
        if sublines:
            kept.append({"start": int(seg["start"]), "end": int(seg["end"]), "lines": sublines})
    return kept


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--title", default="")
    ap.add_argument("--artist", default="")
    ap.add_argument("--model", default="")
    ap.add_argument("--max-repeat", type=int, default=2)
    ap.add_argument("--no-simplify", action="store_true")
    args = ap.parse_args()

    data = json.loads(Path(args.input).read_text(encoding="utf-8"))
    segments = clean_segments(data["segments"], args.max_repeat)

    out = ["[ti:" + (to_simplified(args.title) if not args.no_simplify else args.title) + "]"]
    if args.artist:
        artist = to_simplified(args.artist) if not args.no_simplify else args.artist
        out.append("[ar:" + artist + "]")
    out += ["[by:whisper.cpp " + args.model + " / Test/asr_test.py]", "[offset:0]", ""]

    cursor = 0
    for seg in segments:
        chunks: list[str] = []
        for line in seg["lines"]:
            text = to_simplified(line) if not args.no_simplify else line
            chunks.extend(split_text(text))
        if not chunks:
            continue
        start, end = seg["start"], max(seg["end"], seg["start"] + 600)
        span = max(end - start, 600)
        total = sum(len(c) for c in chunks) or 1
        cursor = max(cursor, start)
        for c in chunks:
            dur = max(600, round(span * len(c) / total))
            out.append(f"{fmt(cursor)}{c}")
            cursor += dur
    out.append("")

    dest = Path(args.out)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text("\n".join(out), encoding="utf-8")
    print(f"wrote {dest} ({len(out)} lines from {len(segments)} segments)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
