#!/usr/bin/env python
"""时间轴校对：对比识别出的 lrc 与官方参考 lrc，量化每行开始时间的误差。

用法：
  python eval_timeline.py --lrc Test/final
  python eval_timeline.py --lrc Test/out/cookies_turbo_yue.lrc --ref-song cookies
  python eval_timeline.py --lrc Test/final --out Test/out/timeline.json

匹配规则：每行识别文本在参考 lrc 里找 fuzz.ratio 最高的一行，>=70 视为匹配；
Δ = 识别行开始时间 - 参考行开始时间（秒）。只统计匹配行。
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

from opencc import OpenCC
from rapidfuzz import fuzz

CC = OpenCC("t2s")
TS = re.compile(r"\[(\d{1,2}):(\d{1,2}(?:[.:]\d+)?)\](.*)")


def norm(s: str) -> str:
    t = CC.convert(s.lower())
    return re.sub(r"[^0-9a-z\u4e00-\u9fff]+", "", t)


def parse_lrc(path: Path):
    lines = []
    for ln in path.read_text(encoding="utf-8").splitlines():
        m = TS.match(ln.strip())
        if not m:
            continue
        mm, ss, txt = m.groups()
        txt = txt.strip()
        if not txt or re.match(r"^\[(by|re|offset|ti|ar|al|length):", txt):
            continue
        t = int(mm) * 60 + float(ss)
        lines.append({"t": t, "text": txt, "n": norm(txt)})
    return lines


def detect_ref(name: str, ref_dir: Path) -> Path:
    low = name.lower()
    key = "cookies" if ("cookies" in low or "邓丽欣" in name or "他不准" in name) else "yanzi"
    for p in ref_dir.glob("*.ref.lrc"):
        if (key == "cookies" and ("邓丽欣" in p.name or "他不准" in p.name)) or (
            key == "yanzi" and ("孙燕姿" in p.name or "yanzi" in p.name.lower())
        ):
            return p
    raise FileNotFoundError(f"找不到 {key} 的参考 lrc：{ref_dir}")


def evaluate(hyp_path: Path, ref_path: Path):
    hyp, ref = parse_lrc(hyp_path), parse_lrc(ref_path)
    ref_items = [(i, r) for i, r in enumerate(ref) if len(r["n"]) >= 2]
    matched = []
    for h in hyp:
        if len(h["n"]) < 2:
            continue
        cands = [
            (fuzz.ratio(h["n"], r["n"]), i, r)
            for i, r in ref_items
        ]
        cands = [c for c in cands if c[0] >= 70]
        if not cands:
            continue
        # 重复副歌会出现多行 ratio 相同：选时间最接近的参考行，避免把第二遍副歌配到第一遍
        sc, i, r = min(cands, key=lambda c: (abs(h["t"] - c[2]["t"]), -c[0]))
        matched.append(
            {
                "hyp_t": round(h["t"], 2),
                "ref_t": round(r["t"], 2),
                "dt": round(h["t"] - r["t"], 2),
                "ratio": round(sc, 1),
                "hyp": h["text"],
                "ref": r["text"],
                "ref_idx": i,
            }
        )
    # 参考行覆盖率：参考每行能否找到 >=70 的识别行
    ref_hit = 0
    for i, r in ref_items:
        if any(m["ref_idx"] == i for m in matched):
            ref_hit += 1
    dts = [m["dt"] for m in matched]
    n = len(dts)
    stats = {
        "hyp_lines": len(hyp),
        "ref_lines": len(ref_items),
        "matched": n,
        "match_rate": round(n / max(1, len(hyp)), 3),
        "ref_hit_rate": round(ref_hit / max(1, len(ref_items)), 3),
    }
    if n:
        abs_dts = [abs(x) for x in dts]
        stats.update(
            {
                "mean_abs": round(sum(abs_dts) / n, 2),
                "median_abs": round(sorted(abs_dts)[n // 2], 2),
                "bias": round(sum(dts) / n, 2),
                "max_abs": round(max(abs_dts), 2),
                "within_0.5s": round(sum(1 for x in abs_dts if x <= 0.5) / n, 3),
                "within_1s": round(sum(1 for x in abs_dts if x <= 1.0) / n, 3),
                "within_2s": round(sum(1 for x in abs_dts if x <= 2.0) / n, 3),
            }
        )
    worst = sorted(matched, key=lambda m: abs(m["dt"]), reverse=True)[:6]
    return {"hyp": hyp_path.name, "ref": ref_path.name, "stats": stats, "worst": worst}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--lrc", required=True, help="lrc 文件或目录")
    ap.add_argument("--ref-dir", default="Test/lyrics_ref")
    ap.add_argument("--ref-song", choices=["cookies", "yanzi"], default=None)
    ap.add_argument("--out", default=None)
    args = ap.parse_args()

    ref_dir = Path(args.ref_dir)
    p = Path(args.lrc)
    files = sorted(p.glob("*.lrc")) if p.is_dir() else [p]
    results = []
    for f in files:
        if args.ref_song:
            ref_name = "邓丽欣" if args.ref_song == "cookies" else "孙燕姿"
            refs = [x for x in ref_dir.glob("*.ref.lrc") if ref_name in x.name]
            ref = refs[0]
        else:
            ref = detect_ref(f.name, ref_dir)
        r = evaluate(f, ref)
        results.append(r)
        s = r["stats"]
        print(
            f"{f.name:42s} {s['hyp_lines']:3d}行 匹配{s['matched']:3d}({s['match_rate']:.0%}) "
            f"mean|Δ|={s.get('mean_abs','?')}s bias={s.get('bias','?')}s "
            f"≤0.5s={s.get('within_0.5s','?')} ≤1s={s.get('within_1s','?')} ≤2s={s.get('within_2s','?')}"
        )
        for w in r["worst"][:3]:
            print(f"    worst Δ={w['dt']:+.2f}s hyp={w['hyp_t']:.2f} ref={w['ref_t']:.2f} | {w['hyp'][:16]}")
    if args.out:
        Path(args.out).write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"saved {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
