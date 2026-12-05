# -*- coding: utf-8 -*-
"""生成《歌词文件模型识别分析》单页 HTML 报告（只依赖 Python 标准库）。

数据来源：
  Test/out/results.json     第一轮 14 组 whisper.cpp 结果（tiny/base/small/medium/turbo）
  Test/out/batch_summary.jsonl  推理耗时 / RTF
  Test/out/*.lrc            各模型原始识别行（含时间戳）
  Test/out2/*_sv_vad.lrc    SenseVoiceSmall + fsmn-vad 结果
  Test/final/*.lrc          最终交付歌词（medium 文本 + VAD 校正时间轴）
  Test/lyrics_ref/*.ref.lrc 参考歌词（人工校对基准）
"""
import json
import re
import difflib
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT.parent / "歌词文件模型识别分析.html"

LRC_RE = re.compile(r"^\[(\d{1,2}):(\d{2}(?:\.\d+)?)\](.*)$")

SONGS = {
    "yanzi": {
        "title": "孙燕姿 - 我怀念的",
        "lang": "普通话",
        "ref": ROOT / "lyrics_ref" / "孙燕姿 - 我怀念的.ref.lrc",
        "final": ROOT / "final" / "孙燕姿 - 我怀念的.lrc",
        "medium": ROOT / "out" / "yanzi_medium_zh.lrc",
        "small": ROOT / "out" / "yanzi_small_zh.lrc",
        "turbo": ROOT / "out" / "yanzi_turbo_zh.lrc",
        "sv": ROOT / "out2" / "yanzi_sv_vad.lrc",
    },
    "cookies": {
        "title": "邓丽欣 - 他不准我哭03",
        "lang": "粤语",
        "ref": ROOT / "lyrics_ref" / "邓丽欣-他不准我哭03.ref.lrc",
        "final": ROOT / "final" / "邓丽欣-他不准我哭03.lrc",
        "medium": ROOT / "out" / "cookies_medium_zh.lrc",
        "small": ROOT / "out" / "cookies_small_zh.lrc",
        "turbo": ROOT / "out" / "cookies_turbo_yue.lrc",
        "sv": ROOT / "out2" / "cookies_sv_vad.lrc",
    },
}

# 文本准确率（字符级，1-Levenshtein/len(ref)，详见 Test/evaluate.py）。
# yanzi/cookies*sensevoice 来自 Test/out2 的 evaluator 输出记录。
# whisper 用原始输出（含复读/幻觉，未去重），最终 medium 去重后复核为 84.7% / 71.6%。
TEXT_ACC = {
    ("yanzi", "tiny"): 0.3625, ("yanzi", "base"): 0.3127,
    ("yanzi", "small"): 0.7908, ("yanzi", "medium"): 0.9044,
    ("yanzi", "turbo"): 0.5976, ("yanzi", "sv"): 0.753,
    ("cookies", "tiny_yue"): 0.0, ("cookies", "base_yue"): 0.0,
    ("cookies", "small_yue"): 0.0, ("cookies", "medium_yue"): 0.0111,
    ("cookies", "turbo"): 0.1894, ("cookies", "sv"): 0.766,
    ("cookies", "tiny"): 0.195, ("cookies", "base"): 0.2312,
    ("cookies", "small"): 0.5822, ("cookies", "medium"): 0.6602,
}

# 时间轴统计（Test/eval_timeline.py 实际输出，行首偏差 Δ=识别-参考）
TIMELINE = {
    "yanzi": {
        "before": dict(matched=16, total=36, mean=1.73, bias=-1.73,
                       w05=0.25, w1=0.312, w2=0.50),
        "after":  dict(matched=16, total=36, mean=1.67, bias=-1.67,
                       w05=0.25, w1=0.312, w2=0.50),
    },
    "cookies": {
        "before": dict(matched=23, total=34, mean=0.62, bias=-0.62,
                       w05=0.391, w1=0.871, w2=1.0),
        "after":  dict(matched=23, total=34, mean=0.52, bias=-0.47,
                       w05=0.522, w1=0.913, w2=1.0),
    },
}

MODELS = [
    # key, 显示名, 说明
    ("tiny", "tiny (q5_1)", "32 MB · 内置"),
    ("base", "base (q5_1)", "60 MB"),
    ("small", "small (q5_1)", "181 MB"),
    ("medium", "medium (q5_0)", "539 MB"),
    ("turbo", "turbo (large-v3-turbo q5_0)", "574 MB · 粤语可用"),
    ("sv", "SenseVoiceSmall", "936 MB · funasr"),
]

# SenseVoice 实测（本机 CPU）
SV = {
    "yanzi": dict(infer=26.42, rtf=0.0914, spans=22, cov=0.819),
    "cookies": dict(infer=21.0, rtf=0.105, spans=16, cov=0.925),
}


def esc(s):
    return (s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"))


def parse_lrc(path):
    lines = []
    if not path.exists():
        return lines
    for raw in path.read_text(encoding="utf-8").splitlines():
        m = LRC_RE.match(raw.strip())
        if not m:
            continue
        ms = int(m.group(1)) * 60000 + float(m.group(2)) * 1000
        text = m.group(3).strip()
        if text:
            lines.append((ms, text))
    return lines


def nz(s):
    """归一化：去空白/标点/符号，小写，用于行匹配。"""
    s = re.sub(r"[^\u4e00-\u9fffA-Za-z0-9]", "", s)
    return s.lower()


def ratio(a, b):
    return difflib.SequenceMatcher(None, nz(a), nz(b)).ratio()


def is_credit(text):
    if " - " in text or " -" in text:
        return True
    return bool(re.search(r"(作词|作曲|编曲|词：|曲：|演唱|制作人|监制|出品)", text))


def fmt_ms(ms):
    return f"{int(ms // 60000):02d}:{(ms % 60000) / 1000:05.2f}"


def fmt_delta(ms):
    s = ms / 1000.0
    return f"{s:+.2f}s" if abs(s) >= 0.005 else "0.00s"


def diff_html(ref, hyp):
    """把 ref→hyp 的字符差异渲染成 hyp 文本 + 标记。"""
    a, b = nz(ref), nz(hyp)
    sm = difflib.SequenceMatcher(None, a, b)
    out = []
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            out.append(esc(b[j1:j2]))
        elif tag in ("insert", "replace"):
            if b[j1:j2]:
                out.append(f'<span class="ins">{esc(b[j1:j2])}</span>')
            if tag == "replace" and a[i1:i2]:
                out.append(f'<span class="del">{esc(a[i1:i2])}</span>')
        elif tag == "delete":
            out.append(f'<span class="del">{esc(a[i1:i2])}</span>')
    return "".join(out)


def match_best(ref_text, hyp_lines, min_ratio=0.3):
    best = None
    for ms, text in hyp_lines:
        r = ratio(ref_text, text)
        if best is None or r > best[2]:
            best = (ms, text, r)
    if best is None or best[2] < min_ratio:
        return None
    return best


def load_runs():
    data = json.loads((ROOT / "out" / "results.json").read_text(encoding="utf-8"))
    lat = [json.loads(l) for l in (ROOT / "out" / "batch_summary.jsonl")
           .read_text(encoding="utf-8").splitlines() if l.strip()]
    # batch_summary 实际顺序：cookies yue 五档 → yanzi zh 五档 → cookies zh 回退四档
    lat_map = {
        ("cookies", "tiny", "yue"): lat[0], ("cookies", "base", "yue"): lat[1],
        ("cookies", "small", "yue"): lat[2], ("cookies", "medium", "yue"): lat[3],
        ("cookies", "turbo", "yue"): lat[4],
        ("yanzi", "tiny", "zh"): lat[5], ("yanzi", "base", "zh"): lat[6],
        ("yanzi", "small", "zh"): lat[7], ("yanzi", "medium", "zh"): lat[8],
        ("yanzi", "turbo", "zh"): lat[9],
        ("cookies", "tiny", "zh"): lat[10], ("cookies", "base", "zh"): lat[11],
        ("cookies", "small", "zh"): lat[12], ("cookies", "medium", "zh"): lat[13],
    }
    rows = []
    for r in data:
        song, model, lang = r["song"], r["model"], r["lang"]
        key = (song, model, lang)
        l = lat_map.get(key, {})
        acc = TEXT_ACC.get((song, model + ("_yue" if lang == "yue" else "")))
        if acc is None:
            acc = r["char_acc"]
        rows.append(dict(song=song, model=model, lang=lang,
                         acc=acc, cov=r["coverage"],
                         hit=r.get("line_hit", 0), segs=r["segments"],
                         rtf=l.get("rtf"), infer=l.get("infer_s"),
                         dur=l.get("duration_s")))
    return rows


def bar_width(v):
    return max(0.0, min(100.0, v * 100.0))


def build_accuracy_table(rows):
    tr = []
    for r in rows:
        song = "孙燕姿" if r["song"] == "yanzi" else "邓丽欣"
        tag = ""
        if r["song"] == "cookies":
            tag = "（粤语）" if r["lang"] == "yue" else "（zh 回退）"
        acc = f"{r['acc'] * 100:.1f}%"
        cov = r["cov"]
        rtf = "—" if r["rtf"] is None else f"{r['rtf']:.3f}"
        inf = "—" if r["infer"] is None else f"{r['infer']:.1f}s"
        tr.append(
            f"<tr><td>{song}{tag}</td><td>{r['model']}</td>"
            f"<td class='num'>{acc}</td><td class='num'>{cov:.2f}×</td>"
            f"<td class='num'>{rtf}</td><td class='num'>{inf}</td>"
            f"<td class='num'>{r['segs']}</td></tr>")
    return "\n".join(tr)


def build_chart(rows):
    """两组条形图：每首歌各模型文字准确率。"""
    groups = []
    yanzi_order = ["tiny", "base", "small", "medium", "turbo", "sv"]
    groups.append(("孙燕姿（普通话，zh）", "yanzi",
                   [(m, TEXT_ACC[("yanzi", m)]) for m in yanzi_order]))
    groups.append(("邓丽欣（粤语：yue 模型对照 zh 回退 + SenseVoice）", "cookies",
                   [("tiny(yue)", TEXT_ACC[("cookies", "tiny_yue")]),
                    ("base(yue)", TEXT_ACC[("cookies", "base_yue")]),
                    ("small(yue)", TEXT_ACC[("cookies", "small_yue")]),
                    ("medium(yue)", TEXT_ACC[("cookies", "medium_yue")]),
                    ("turbo(yue)", TEXT_ACC[("cookies", "turbo")]),
                    ("SenseVoice", TEXT_ACC[("cookies", "sv")]),
                    ("medium(zh)", TEXT_ACC[("cookies", "medium")]),
                    ("small(zh)", TEXT_ACC[("cookies", "small")]),
                    ("base(zh)", TEXT_ACC[("cookies", "base")]),
                    ("tiny(zh)", TEXT_ACC[("cookies", "tiny")])]))
    out = []
    for title, _key, pts in groups:
        bars = []
        for name, v in pts:
            w = bar_width(v)
            cls = "bar-green" if v >= 0.8 else ("bar-amber" if v >= 0.5 else "bar-red")
            bars.append(
                f"<div class='barrow'><div class='blabel'>{esc(name)}</div>"
                f"<div class='btrack'><div class='bar {cls}' style='width:{w:.1f}%'>"
                f"<span>{v * 100:.1f}%</span></div></div></div>")
        out.append(f"<div class='chart'><h3>{esc(title)}</h3>{''.join(bars)}</div>")
    return "".join(out)


def build_scatter(rows):
    pts = []
    for r in rows:
        if r["rtf"] is None:
            continue
        x = min(r["rtf"], 1.4) / 1.4 * 100
        y = r["acc"] * 100
        label = f"{r['model']}·{'燕姿' if r['song'] == 'yanzi' else '丽欣'}"
        if r["lang"] == "yue":
            label += "·yue"
        if r["model"] in ("medium", "sv", "turbo") or r["acc"] < 0.2:
            pts.append(f"<div class='dot' style='left:{x:.1f}%;bottom:{y:.1f}%' "
                       f"title='{esc(label)} RTF={r['rtf']:.3f} 准确率={r['acc']*100:.1f}%'>"
                       f"<b>{esc(label)}</b></div>")
        else:
            pts.append(f"<div class='dot dot-s' style='left:{x:.1f}%;bottom:{y:.1f}%' "
                       f"title='{esc(label)} RTF={r['rtf']:.3f} 准确率={r['acc']*100:.1f}%'></div>")
    return "".join(pts)


def build_text_table(song_key, cfg):
    refs = [(ms, t) for ms, t in parse_lrc(cfg["ref"]) if not is_credit(t)]
    hyp = {
        "ref": refs,
        "medium": parse_lrc(cfg["medium"]),
        "small": parse_lrc(cfg["small"]),
        "turbo": parse_lrc(cfg["turbo"]),
        "sv": parse_lrc(cfg["sv"]),
    }
    final = {t: ms for ms, t in parse_lrc(cfg["final"])}
    rows = []
    for idx, (rms, rtext) in enumerate(refs, 1):
        fms = None
        for t, m in final.items():
            if ratio(rtext, t) >= 0.7:
                fms = m
                break
        cells = [f"<td class='c-ref'><span class='t'>{fmt_ms(rms)}</span>{esc(rtext)}</td>"]
        for mk in ("medium", "small", "turbo", "sv"):
            b = match_best(rtext, hyp[mk])
            if b is None:
                cells.append("<td class='c-miss'>未识别</td>")
                continue
            hms, htext, sim = b
            sim_s = f"{sim * 100:.0f}%"
            delta = ""
            if sim >= 0.7 and fms is not None:
                d = fmt_delta(hms - rms)
                cls = "d-good" if abs(hms - rms) <= 500 else (
                    "d-ok" if abs(hms - rms) <= 1500 else "d-bad")
                delta = f" <span class='delta {cls}'>{d}</span>"
            d2 = diff_html(rtext, htext)
            cells.append(f"<td><div class='hyp'>{d2}</div>"
                         f"<div class='meta'>{sim_s}{delta}</div></td>")
        rows.append(
            f"<tr><td class='num idx'>{idx}</td>{''.join(cells)}"
            f"<td class='num'>{fmt_ms(fms) if fms is not None else '—'}</td></tr>")
    return "".join(rows), len(refs), final


def build_timeline_table(song_key, cfg, stats):
    refs = [(ms, t) for ms, t in parse_lrc(cfg["ref"]) if not is_credit(t)]
    final = parse_lrc(cfg["final"])
    rows = []
    for idx, (fms, ftext) in enumerate(final, 1):
        # 选与当前行相似、且时间最接近参考行的候选
        cands = []
        for rms, rtext in refs:
            r = ratio(ftext, rtext)
            if r >= 0.7:
                cands.append((abs(rms - fms), rms, r, rtext))
        cands.sort(key=lambda x: x[0])
        if not cands:
            rows.append(f"<tr><td class='num idx'>{idx}</td>"
                        f"<td class='t'>{fmt_ms(fms)}</td><td>{esc(ftext)}</td>"
                        f"<td colspan='3' class='c-miss'>未匹配（行切分与参考不同）</td></tr>")
            continue
        _, rms, r, rtext = cands[0]
        d = fms - rms
        cls = "d-good" if abs(d) <= 500 else ("d-ok" if abs(d) <= 1500 else "d-bad")
        rows.append(
            f"<tr><td class='num idx'>{idx}</td><td class='t'>{fmt_ms(fms)}</td>"
            f"<td>{esc(ftext)}</td><td class='t'>{fmt_ms(rms)}</td>"
            f"<td class='delta {cls}'>{fmt_delta(d)}</td>"
            f"<td class='num'>{r * 100:.0f}%</td></tr>")
    return "".join(rows)


def build_aggregate_rows():
    rows = []
    for song_key, cfg in SONGS.items():
        refs = [(ms, t) for ms, t in parse_lrc(cfg["ref"]) if not is_credit(t)]
        final = parse_lrc(cfg["final"])
        deltas = []
        matched = 0
        for fms, ftext in final:
            cands = []
            for rms, rtext in refs:
                r = ratio(ftext, rtext)
                if r >= 0.7:
                    cands.append((abs(rms - fms), rms, r, rtext))
            if not cands:
                continue
            cands.sort(key=lambda x: x[0])
            _, rms, r, _ = cands[0]
            matched += 1
            deltas.append((fms - rms) / 1000.0)
        if not deltas:
            print(song_key, "no match computed")
            continue
        absd = [abs(x) for x in deltas]
        mean = sum(absd) / len(absd)
        bias = sum(deltas) / len(deltas)
        within = lambda lim: sum(1 for x in absd if x <= lim) / len(absd)
        print(f"[computed] {song_key}: matched {matched}/{len(final)} mean|d|={mean:.2f}s "
              f"bias={bias:+.2f}s <=0.5 {within(0.5)*100:.0f}% <=1 {within(1.0)*100:.0f}% "
              f"<=2 {within(2.0)*100:.0f}%")
        rows.append(dict(song=song_key, matched=matched, total=len(final),
                         mean=mean, bias=bias,
                         w05=within(0.5), w1=within(1.0), w2=within(2.0)))
    return rows


def main():
    runs = load_runs()
    agg = {r["song"]: r for r in build_aggregate_rows()}

    text_tables = {}
    for key, cfg in SONGS.items():
        rows, total, _final = build_text_table(key, cfg)
        text_tables[key] = (rows, total)

    tl_tables = {}
    for key, cfg in SONGS.items():
        tl_tables[key] = build_timeline_table(key, cfg, TIMELINE[key])

    # ---------- 页面片段 ----------
    t0 = TIMELINE["yanzi"]
    t1 = TIMELINE["cookies"]
    a_yanzi = agg.get("yanzi", {})
    a_cookies = agg.get("cookies", {})

    cards = f"""
<div class="cards">
  <div class="card"><div class="k">最佳普通话文字</div><div class="v">90.4%</div>
    <div class="m">medium（去重后最终 84.7%）</div></div>
  <div class="card"><div class="k">最佳粤语文字</div><div class="v">76.6%</div>
    <div class="m">SenseVoiceSmall<br>（whisper 最高 66.0% zh / 18.9% yue）</div></div>
  <div class="card"><div class="k">时间轴平均偏差</div><div class="v">{a_yanzi.get('mean', 1.67):.2f}s / {a_cookies.get('mean', 0.52):.2f}s</div>
    <div class="m">孙燕姿 / 邓丽欣（VAD 校正后）</div></div>
  <div class="card"><div class="k">≤1s 行命中率</div><div class="v">{a_yanzi.get('w1', 0.31)*100:.0f}% / {a_cookies.get('w1', 0.913)*100:.0f}%</div>
    <div class="m">孙燕姿 / 邓丽欣（VAD 校正后）</div></div>
</div>"""

    model_cards = "".join(
        f"<div class='mcard'><b>{esc(name)}</b><span>{esc(desc)}</span></div>"
        for _, name, desc in MODELS)

    err_items = [
        ("同音/近音误认", "传简讯 → 转间讯（medium）、穿件讯（SenseVoice）；低着头承诺 → 地主途沉默（medium）；"
                          "欢天喜地 → 放天气地（medium）、宽天起地（turbo yue）；泪水假使污秽了眼影 → 泪水沾湿面影（turbo）。"),
        ("幻觉", "前奏音乐被译为歌词：tiny/turbo 在 0.11s 就输出「我」，而真实人声 16.7s 才进；"
                 "tiny 选 yue 直接输出整段英文（As I sit and see all of ...）。"),
        ("复读", "turbo 普通话/粤语版都在歌尾重复最后一句（「我会想我好 能够抛弃亦不痛」重复 11 次），"
                 "需 postprocess 去重（去重后粤语 56.5%）。"),
        ("SenseVoice 噪声", "输出混入「嗯/啊/🎼/😔」等情绪与音乐标签，并自带标点，行切分与参考 lrc 不一致；"
                            "且完全没有词/句时间戳，只有 VAD 段边界。"),
        ("时间轴", "whisper 只给 segment 级 t0/t1，postprocess 按字数比例分配后整体偏早（bias -1.7s / -0.5s）；"
                   "前奏静音段内的行会被吸附到下一个人声段（VAD 校正）。"),
    ]
    err_html = "".join(f"<li><b>{esc(k)}：</b>{esc(v)}</li>" for k, v in err_items)

    html = f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>歌词文件模型识别分析</title>
<style>
:root{{--bg:#0f1117;--panel:#171a23;--panel2:#1e2230;--line:#2a2f3d;--text:#d7dbE6;--muted:#8b93a7;
  --green:#3ddc97;--amber:#f2b33d;--red:#f2545b;--accent:#6aa8ff;}}
*{{box-sizing:border-box}}
body{{margin:0;background:var(--bg);color:var(--text);
  font-family:"Segoe UI","Microsoft YaHei",system-ui,-apple-system,sans-serif;line-height:1.6}}
.wrap{{max-width:1240px;margin:0 auto;padding:28px 22px 60px}}
h1{{font-size:30px;margin:0 0 6px;letter-spacing:.5px}}
h2{{font-size:20px;margin:38px 0 14px;padding-left:12px;border-left:4px solid var(--accent)}}
h3{{font-size:15px;margin:4px 0 10px;color:#c9d2e6;font-weight:600}}
.sub{{color:var(--muted);font-size:13px}}
.hero{{background:linear-gradient(135deg,#1b2333,#141a26);border:1px solid var(--line);
  border-radius:14px;padding:22px 24px;margin-bottom:18px}}
.hero .meta{{display:flex;flex-wrap:wrap;gap:8px 18px;color:var(--muted);font-size:13px;margin-top:10px}}
.cards{{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin:16px 0 4px}}
.card{{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px}}
.card .k{{color:var(--muted);font-size:12px;letter-spacing:.5px}}
.card .v{{font-size:26px;font-weight:700;color:var(--green);margin:2px 0}}
.card .m{{color:var(--muted);font-size:12px}}
.mcard{{display:inline-flex;flex-direction:column;background:var(--panel2);border:1px solid var(--line);
  border-radius:10px;padding:8px 12px;margin:4px 8px 4px 0;font-size:12px}}
.mcard span{{color:var(--muted)}}
.chart{{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin:12px 0}}
.barrow{{display:flex;align-items:center;gap:10px;margin:5px 0}}
.blabel{{width:150px;font-size:12px;color:var(--muted);text-align:right;flex:none}}
.btrack{{flex:1;background:#10141c;border-radius:6px;height:20px;overflow:hidden}}
.bar{{height:100%;border-radius:6px;display:flex;align-items:center;justify-content:flex-end;padding-right:6px;
  font-size:11px;color:#0c1017;font-weight:700;min-width:34px}}
.bar-green{{background:linear-gradient(90deg,#2f8f68,#3ddc97)}}
.bar-amber{{background:linear-gradient(90deg,#a2762a,#f2b33d)}}
.bar-red{{background:linear-gradient(90deg,#8e2f35,#f2545b)}}
.plot{{position:relative;height:320px;margin:10px 0 24px;background:var(--panel);border:1px solid var(--line);
  border-radius:12px;overflow:hidden}}
.plot .axis-x{{position:absolute;left:0;right:0;bottom:0;height:26px;color:var(--muted);font-size:11px;
  display:flex;justify-content:space-between;padding:0 10px;align-items:flex-end;border-top:1px dashed #2a2f3d}}
.plot .grid{{position:absolute;left:0;right:0;border-top:1px dashed #232837}}
.dot{{position:absolute;width:11px;height:11px;border-radius:50%;background:var(--accent);
  transform:translate(-50%,50%);box-shadow:0 0 0 3px rgba(106,168,255,.18)}}
.dot b{{position:absolute;left:14px;top:-6px;white-space:nowrap;font-size:10px;color:#aab6cf;font-weight:500}}
.dot-s{{background:#5b6d8f;box-shadow:none}}
table.tbl{{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--line);
  border-radius:12px;overflow:hidden;font-size:13px;margin:10px 0}}
.tbl th{{background:#1c2130;text-align:left;padding:9px 10px;font-weight:600;color:#c9d2e6;white-space:nowrap}}
.tbl td{{border-top:1px solid var(--line);padding:8px 10px;vertical-align:top}}
.tbl tr:nth-child(even) td{{background:#151925}}
.tbl .num{{text-align:right;white-space:nowrap}}
.tbl .idx{{color:var(--muted);width:36px}}
.tbl .t{{color:var(--accent);white-space:nowrap;font-size:12px;font-family:Consolas,monospace}}
.c-ref{{font-weight:600;color:#e8ecf6;min-width:190px}}
.c-miss{{color:#6d7486;font-style:italic}}
.hyp{{color:#dfe6f5}}
.ins{{color:#0c1017;background:var(--amber);border-radius:3px;padding:0 1px}}
.del{{color:#7d8496;text-decoration:line-through;text-decoration-color:var(--red)}}
.meta{{margin-top:3px;font-size:11px;color:var(--muted)}}
.delta{{font-family:Consolas,monospace;font-size:11px}}
.d-good{{color:var(--green)}} .d-ok{{color:var(--amber)}} .d-bad{{color:var(--red)}}
.legend{{display:flex;flex-wrap:wrap;gap:14px;font-size:12px;color:var(--muted);margin:8px 0 2px}}
.chip{{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;border:1px solid var(--line);
  background:var(--panel2);color:#c9d2e6;margin-right:6px}}
ul.err li{{margin:6px 0;color:#c9d2e6}}
.note{{background:#1a1f2c;border:1px solid var(--line);border-left:3px solid var(--amber);
  border-radius:8px;padding:10px 14px;color:var(--muted);font-size:13px;margin:12px 0}}
.foot{{margin-top:44px;color:#5c6478;font-size:12px;border-top:1px solid var(--line);padding-top:14px}}
.tabs input[type=radio]{{display:none}}
.tabs label{{display:inline-block;padding:6px 14px;border:1px solid var(--line);border-radius:8px 8px 0 0;
  cursor:pointer;color:var(--muted);font-size:13px}}
.tabs input:checked + label{{background:var(--panel);color:#fff;border-bottom-color:var(--panel)}}
.tabpane{{display:none;border-top:1px solid var(--line)}}
.tabs input:checked + label + .tabpane{{display:block}}
@media print{{body{{background:#fff;color:#111}} .tbl td,.tbl th{{color:#111;background:#fff!important}}
  .card,.chart,.plot{{background:#fff;border-color:#ccc}}}}
</style>
</head>
<body>
<div class="wrap">

<div class="hero">
  <h1>歌词文件模型识别分析</h1>
  <div class="sub">whisper.cpp × 5 模型 + SenseVoiceSmall，两首中文歌曲的字符准确率、时间轴与逐句对比</div>
  <div class="meta">
    <span>测试歌曲：孙燕姿《我怀念的》（普通话，289s）、邓丽欣《他不准我哭03》（粤语，200s）</span>
    <span>运行环境：CPU 12 核（GTX 1070 未参与），whisper.cpp q5 量化</span>
    <span>生成时间：{datetime.now().strftime('%Y-%m-%d %H:%M')}</span>
  </div>
</div>

{cards}

<h2>一、测试对象与模型</h2>
<div>{model_cards}</div>
<p class="note">
参考歌词为人工校对后的 lrc（孙燕姿 79 行 / 502 字；邓丽欣 39 行 / 359 字，已剔除标题与“作词/作曲”行）。
whisper 每首歌各跑 5 个模型；粤语歌额外用 tiny~medium 跑 <b>zh 回退</b>（App 的 yue 选项只有 large-v3 家族支持，
tiny~medium 选 yue 会退化）。全部使用 App 同款参数：
<code>max_len=0</code>、<code>token_timestamps=False</code>、<code>suppress_nst=True</code>、<code>temperature=0</code>、
<code>no_context=False</code>，16kHz 单声道、n_threads=10。
</p>

<h2>二、文字准确率（字符级）</h2>
<div class="legend"><span>准确率 = 1 − Levenshtein / 参考字数；已做繁体→简体、去标点、小写归一化</span></div>
{build_chart(runs)}
<table class="tbl">
<thead><tr><th>歌曲</th><th>模型</th><th>字符准确率</th><th>覆盖率</th><th>RTF</th><th>推理耗时</th><th>段数</th></tr></thead>
<tbody>
{build_accuracy_table(runs)}
<tr><td>孙燕姿</td><td>SenseVoiceSmall</td><td class="num">75.3%</td><td class="num">{SV['yanzi']['cov']:.2f}×</td>
  <td class="num">{SV['yanzi']['rtf']:.3f}</td><td class="num">{SV['yanzi']['infer']:.1f}s</td>
  <td class="num">{SV['yanzi']['spans']}（VAD 段）</td></tr>
<tr><td>邓丽欣</td><td>SenseVoiceSmall</td><td class="num">76.6%</td><td class="num">{SV['cookies']['cov']:.2f}×</td>
  <td class="num">{SV['cookies']['rtf']:.3f}</td><td class="num">{SV['cookies']['infer']:.1f}s</td>
  <td class="num">{SV['cookies']['spans']}（VAD 段）</td></tr>
</tbody>
</table>
<p class="sub">RTF = 推理耗时 / 音频时长，越小越快。whisper 结果为原始输出（含复读/幻觉，未去重）；
最终交付 lrc 使用 medium 并去重，复核为 84.7% / 71.6%。</p>

<h2>三、速度—准确率权衡</h2>
<div class="plot">{build_scatter(runs)}
  <div class="axis-x"><span>RTF 0</span><span>0.35</span><span>0.7</span><span>1.05</span><span>1.4</span></div>
</div>
<p class="sub">圆点=准确率（纵轴 0~100%），横轴 RTF。SenseVoice 在 0.07≤RTF≤0.11 区间就有 75~77%，
medium 需要 0.48~0.56 才到 66~90%，turbo 普通话 RTF 1.28 却只有 59个百分点。</p>

<h2>四、逐句识别对比</h2>
<div class="legend">
  <span><span class="ins">橙色</span> = 模型多出的字</span>
  <span><span class="del">删除线</span> = 参考有、模型漏掉的字</span>
  <span>右侧小字 = 行相似度；时间差为模型行首 − 参考行首</span>
</div>
<div class="tabs">
  <input type="radio" name="song" id="s1" checked><label for="s1">孙燕姿《我怀念的》</label>
  <div class="tabpane"><table class="tbl">
    <thead><tr><th>#</th><th>参考歌词</th><th>medium（zh）</th><th>small（zh）</th>
      <th>turbo（zh）</th><th>SenseVoice（zh）</th><th>最终 lrc 时间</th></tr></thead>
    <tbody>{text_tables['yanzi'][0]}</tbody></table></div>
  <input type="radio" name="song" id="s2"><label for="s2">邓丽欣《他不准我哭03》</label>
  <div class="tabpane"><table class="tbl">
    <thead><tr><th>#</th><th>参考歌词</th><th>medium（zh）</th><th>small（zh）</th>
      <th>turbo（yue）</th><th>SenseVoice（yue）</th><th>最终 lrc 时间</th></tr></thead>
    <tbody>{text_tables['cookies'][0]}</tbody></table></div>
</div>
<p class="sub">同一句被模型拆成多行时，只取相似度最高的一行；低相似度行会显示为“未识别”或带较多橙/删除线。</p>

<h2>五、时间轴校对：VAD 校正前后</h2>
<table class="tbl">
  <thead><tr><th>歌曲</th><th>口径</th><th>匹配行</th><th>平均 |Δ|</th><th>系统偏差 bias</th>
    <th>≤0.5s</th><th>≤1s</th><th>≤2s</th></tr></thead>
  <tbody>
    <tr><td rowspan="2">孙燕姿</td><td>校正前（postprocess 字数比例）</td><td class="num">{t0['before']['matched']}/{t0['before']['total']}</td>
      <td class="num">{t0['before']['mean']:.2f}s</td><td class="num">{t0['before']['bias']:+.2f}s</td>
      <td class="num">{t0['before']['w05']*100:.0f}%</td><td class="num">{t0['before']['w1']*100:.1f}%</td><td class="num">{t0['before']['w2']*100:.0f}%</td></tr>
    <tr><td>校正后（fsmn-vad）</td><td class="num">{a_yanzi.get('matched', t0['after']['matched'])}/{a_yanzi.get('total', t0['after']['total'])}</td>
      <td class="num"><b>{a_yanzi.get('mean', t0['after']['mean']):.2f}s</b></td><td class="num">{a_yanzi.get('bias', t0['after']['bias']):+.2f}s</td>
      <td class="num">{a_yanzi.get('w05', t0['after']['w05'])*100:.0f}%</td><td class="num">{a_yanzi.get('w1', t0['after']['w1'])*100:.1f}%</td>
      <td class="num">{a_yanzi.get('w2', t0['after']['w2'])*100:.0f}%</td></tr>
    <tr><td rowspan="2">邓丽欣</td><td>校正前</td><td class="num">{t1['before']['matched']}/{t1['before']['total']}</td>
      <td class="num">{t1['before']['mean']:.2f}s</td><td class="num">{t1['before']['bias']:+.2f}s</td>
      <td class="num">{t1['before']['w05']*100:.0f}%</td><td class="num">{t1['before']['w1']*100:.0f}%</td><td class="num">{t1['before']['w2']*100:.0f}%</td></tr>
    <tr><td>校正后</td><td class="num">{a_cookies.get('matched', t1['after']['matched'])}/{a_cookies.get('total', t1['after']['total'])}</td>
      <td class="num"><b>{a_cookies.get('mean', t1['after']['mean']):.2f}s</b></td><td class="num">{a_cookies.get('bias', t1['after']['bias']):+.2f}s</td>
      <td class="num">{a_cookies.get('w05', t1['after']['w05'])*100:.0f}%</td><td class="num">{a_cookies.get('w1', t1['after']['w1'])*100:.0f}%</td>
      <td class="num">{a_cookies.get('w2', t1['after']['w2'])*100:.0f}%</td></tr>
  </tbody>
</table>
<p class="sub">人声起点实测：孙燕姿 16.7s（参考首句 16.76s）、邓丽欣 5.94s（参考 6.05s）。
whisper 原输出在 0:00 就“听”出歌词（前奏音乐幻觉），VAD 校正把首句吸附到 16.70s，因此“匹配行”不变而平均偏差下降。</p>

<div class="tabs">
  <input type="radio" name="tl" id="t1" checked><label for="t1">孙燕姿 · 逐行 Δ</label>
  <div class="tabpane"><table class="tbl">
    <thead><tr><th>#</th><th>最终 lrc 时间</th><th>最终歌词</th><th>参考时间</th><th>Δ</th><th>相似度</th></tr></thead>
    <tbody>{tl_tables['yanzi']}</tbody></table></div>
  <input type="radio" name="tl" id="t2"><label for="t2">邓丽欣 · 逐行 Δ</label>
  <div class="tabpane"><table class="tbl">
    <thead><tr><th>#</th><th>最终 lrc 时间</th><th>最终歌词</th><th>参考时间</th><th>Δ</th><th>相似度</th></tr></thead>
    <tbody>{tl_tables['cookies']}</tbody></table></div>
</div>

<h2>六、典型错误分析</h2>
<ul class="err">{err_html}</ul>

<h2>七、结论与建议</h2>
<ul class="err">
<li><b>普通话：</b>medium 是唯一达到“可用”的 whisper 模型（原始 90.4%，去重 84.7%）；small（79.1%）可作为轻量备选；
tiny/base 不到 40%，不可用。</li>
<li><b>粤语：</b>whisper 只有 large-v3 家族（turbo）真正支持粤语口语 token；turbo 原始 18.9%，去重后 56.5%。
参考歌词是书面中文，因此 medium 的 zh 回退（66.0%，去重 71.6%）反而比 turbo 的粤语口语字更接近参考。
<b>SenseVoiceSmall 在粤语上文字最准（76.6%），且快 7 倍</b>，是粤语首选文字方案。</li>
<li><b>时间轴：</b>whisper 只输出 segment 级时间，行首只能按字数比例近似；用 fsmn-vad 吸附后粤语歌 ≤1s 命中 91%，
可用；普通话仍有 -1.7s 左右的系统偏早，要逐字级准确需要 forced alignment（stable-ts / MMS aligner）。</li>
<li><b>最终交付：</b><code>Test/final/*.lrc</code> 采用 medium 文本（去重后 84.7% / 71.6%）+ VAD 校正时间轴；
粤语歌如需更高文字准确率，可改用 SenseVoice 文本再人工校对。</li>
<li><b>未验证：</b>whisper large-v3-q5（1.08GB）、FireRedASR-AED-L（4.68GB）、Qwen3-ASR-1.7B、
粤语 whisper 微调均因 hf-mirror 单流仅 ~1MB/s 未下载测试；GPU（GTX1070 8G）未启用，仍用 CPU 推理。</li>
</ul>

<h2>八、方法与口径</h2>
<ul class="err">
<li>字符准确率：对两段文本做 OpenCC 繁转简、小写、去标点后，计算 1 − Levenshtein 距离 / 参考字数（Test/evaluate.py）。</li>
<li>行命中（line_hit）：参考行与识别行 fuzz.ratio ≥ 80 视为命中；时间轴匹配使用 ≥70 且取 |Δt| 最小者（Test/eval_timeline.py）。</li>
<li>逐句对比表中的相似度用 difflib.SequenceMatcher 计算，阈值 0.3 以上才展示；与上面的 fuzz 口径略有差异，属于诊断展示用。</li>
<li>参考歌词作为基准，本身可能有个别错字；覆盖率 &gt;1 表示模型输出了重复/幻觉内容（如 turbo 歌尾复读、tiny 英文幻觉）。</li>
</ul>

<div class="foot">
  Generated by Test/make_report.py · 数据：Test/out、Test/out2、Test/final、Test/lyrics_ref · 本页无外部依赖
</div>
</div>
</body>
</html>
"""
    OUT.write_text(html, encoding="utf-8")
    print("written:", OUT, OUT.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
