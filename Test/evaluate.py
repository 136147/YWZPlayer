#!/usr/bin/env python
"""用 Test/lyrics_ref/ 下的原歌词做对照，计算各模型识别准确率。

指标：
- 字符准确率 Acc = 1 - Levenshtein距离/参考字符数（繁转简、去空白/标点）
- 行级命中率：参考歌词每行与识别结果里最相似一行比，相似度 ≥0.8 记为命中
- 另给出识别覆盖率（识别字符数 / 参考字符数），避免“少识别=高准确率”的假象

输出：Test/out/results.csv / results.json / results.md
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

try:
    from opencc import OpenCC
    from rapidfuzz.distance import Levenshtein
    from rapidfuzz import fuzz
except ImportError:  # pragma: no cover
    print("缺少依赖：pip install opencc-python-reimplemented rapidfuzz", file=sys.stderr)
    raise

ROOT = Path(__file__).resolve().parents[1]
TEST = ROOT / "Test"
OUT = TEST / "out"

T2S = OpenCC("t2s")
LRC_RE = re.compile(r"^\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\](.*)$")
CREDIT_RE = re.compile(
    r"^(作词|作曲|编曲|词|曲|演唱|制作人|制作|监制|出品|混音|录音|吉他|贝斯|鼓|和声|"
    r"OP|SP|发行|企划|统筹)\s*[:：]"
)
PUNCT_RE = re.compile(r"[^\w\u3400-\u9fff]+", re.UNICODE)


def parse_lrc(path: Path) -> list[dict]:
    rows: list[dict] = []
    for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
        m = LRC_RE.match(raw.strip())
        if not m:
            continue
        text = m.group(4).strip()
        if not text:
            continue
        # 跳过歌名行、制作信息行
        if " - " in text or CREDIT_RE.match(text):
            continue
        rows.append({"text": text})
    return rows


def norm(text: str) -> str:
    """繁转简 + 小写 + 去掉标点/空白。"""
    text = T2S.convert(text)
    text = text.lower()
    return PUNCT_RE.sub("", text)


def char_accuracy(ref: str, hyp: str) -> float:
    if not ref:
        return 0.0
    dist = Levenshtein.distance(ref, hyp)
    return max(0.0, 1.0 - dist / len(ref))


def line_hit_rate(ref_lines: list[str], hyp_lines: list[str], threshold: int = 80) -> float:
    if not ref_lines or not hyp_lines:
        return 0.0
    hits = 0
    for line in ref_lines:
        best = max((fuzz.ratio(line, h) for h in hyp_lines), default=0)
        if best >= threshold:
            hits += 1
    return hits / len(ref_lines)


def load_hyp(txt_path: Path) -> list[str]:
    if not txt_path.exists():
        return []
    return [norm(l) for l in txt_path.read_text(encoding="utf-8").splitlines() if norm(l)]


def main() -> int:
    refs = {
        "cookies": parse_lrc(TEST / "lyrics_ref" / "邓丽欣-他不准我哭03.ref.lrc"),
        "yanzi": parse_lrc(TEST / "lyrics_ref" / "孙燕姿 - 我怀念的.ref.lrc"),
    }
    ref_text = {k: norm("".join(r["text"] for r in v)) for k, v in refs.items()}
    ref_lines = {k: [norm(r["text"]) for r in v if len(norm(r["text"])) >= 2] for k, v in refs.items()}
    for k in refs:
        print(f"ref[{k}]: lines={len(ref_lines[k])} chars={len(ref_text[k])}")

    results = []
    for key in refs:
        for txt in sorted(OUT.glob(f"{key}_*.txt")):
            stem = txt.stem  # e.g. cookies_tiny_yue
            parts = stem.split("_")
            if len(parts) < 3:
                continue
            model, lang = parts[1], parts[2]
            hyp_lines = load_hyp(txt)
            hyp = "".join(hyp_lines)
            acc = char_accuracy(ref_text[key], hyp)
            hit = line_hit_rate(ref_lines[key], hyp_lines)
            cover = len(hyp) / len(ref_text[key]) if ref_text[key] else 0
            results.append(
                {
                    "song": key,
                    "model": model,
                    "lang": lang,
                    "char_acc": round(acc, 4),
                    "line_hit": round(hit, 4),
                    "coverage": round(cover, 3),
                    "ref_chars": len(ref_text[key]),
                    "hyp_chars": len(hyp),
                    "segments": len(hyp_lines),
                }
            )

    results.sort(key=lambda r: (r["song"], -r["char_acc"]))
    (OUT / "results.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    with (OUT / "results.csv").open("w", encoding="utf-8") as f:
        f.write("song,model,lang,char_acc,line_hit,coverage,ref_chars,hyp_chars,segments\n")
        for r in results:
            f.write(
                f"{r['song']},{r['model']},{r['lang']},{r['char_acc']},{r['line_hit']},"
                f"{r['coverage']},{r['ref_chars']},{r['hyp_chars']},{r['segments']}\n"
            )

    md = ["# 语音识别准确率（whisper.cpp + App 同款 ggml 模型）", ""]
    for song in ("yanzi", "cookies"):
        title = "普通话：孙燕姿 - 我怀念的" if song == "yanzi" else "粤语：邓丽欣 - 他不准我哭"
        md += [f"## {title}", "", "| 模型 | 语言 | 字符准确率 | 行命中率 | 覆盖率 |", "|---|---|---|---|---|"]
        for r in [x for x in results if x["song"] == song]:
            md.append(
                f"| {r['model']} | {r['lang']} | {r['char_acc']*100:.1f}% | "
                f"{r['line_hit']*100:.1f}% | {r['coverage']*100:.0f}% |"
            )
        md.append("")
    (OUT / "results.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print((OUT / "results.md").read_text(encoding="utf-8"))

    # 可选：复核最终 lrc —— python Test/evaluate.py --lrc Test/final
    if len(sys.argv) >= 3 and sys.argv[1] == "--lrc":
        lrc_dir = Path(sys.argv[2])
        print("\n## 最终 lrc 复核（去重/拆句后）\n")
        print("| 文件 | 参考 | 字符准确率 | 识别字数/参考字数 |")
        print("|---|---|---|---|")
        for p in sorted(lrc_dir.glob("*.lrc")):
            name = p.stem.lower()
            if "邓丽欣" in name or "cookies" in name:
                key = "cookies"
            elif "孙燕姿" in name or "yanzi" in name:
                key = "yanzi"
            else:
                continue
            hyp_lines = [norm(r["text"]) for r in parse_lrc(p)]
            hyp = "".join(h for h in hyp_lines if h)
            acc = char_accuracy(ref_text[key], hyp)
            print(f"| {p.name} | {key} | {acc*100:.1f}% | {len(hyp)} / {len(ref_text[key])} |")
    return 0


if __name__ == "__main__":
    sys.exit(main())
