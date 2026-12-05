# Test/ — 用 App 同款 whisper 模型测识别准确率

目标：不装 App，在 PC 上用 python + whisper.cpp 跑 App「识别歌词」用到的 5 个 ggml 模型，
对照官方 lrc 算准确率，并产出可人工校对的最终 lrc。

## 测试对象

App 内模型清单见 `src/services/whisperAsr.ts:42-78`：

| 模型 | App 内文件 | 大小 |
|---|---|---|
| tiny | ggml-tiny-q5_1.bin（App 已不再内置，桌面测试时放 `Test/models/`） | 32MB |
| base | ggml-base-q5_1.bin（下载） | 60MB |
| small | ggml-small-q5_1.bin（下载，默认） | 181MB |
| medium | ggml-medium-q5_0.bin（下载） | 539MB |
| large-v3-turbo | ggml-large-v3-turbo-q5_0.bin（下载） | 574MB |

> App 内模型清单以 `src/services/whisperAsr.ts` 的 `ASR_MODELS` 为准（只有 small / medium）；tiny 仅用于
> 桌面端测试对比，不再打进 APK。

测试音频：

- 粤语：`邓丽欣-他不准我哭03.flac`（199.9s）
- 普通话：`孙燕姿 - 我怀念的.mp3`（289.1s）

官方 lrc 已从仓库根目录移到 `Test/lyrics_ref/*.ref.lrc`，避免识别时被读取/覆盖。

## 结果

字符准确率 Acc = 1 − Levenshtein(识别, 参考) / 参考长度（繁转简、去标点），越高越好。
另算「识别字数/参考字数」作为覆盖率，防止“少识别 = 高准确率”的假象。

### 普通话（孙燕姿，language=zh）

| 模型 | 字符准确率 | 覆盖率 | 推理耗时（12 核 CPU） |
|---|---|---|---|
| tiny | 36.2% | 111% | 15.6s |
| base | 31.3% | 54% | 18.5s |
| small | 79.1% | 101% | 68.9s |
| **medium** | **90.4%** | **100%** | **160.9s** |
| turbo | 59.8% | 126% | 369.5s |

turbo 的 59.8% 被歌尾复读拖累（同一句重复 6 次以上），去掉复读后仍有明显插入错误；
medium 是这首普通话歌的最佳选择。

### 粤语（邓丽欣，App「粤语」选项 = language=yue）

| 模型 | 字符准确率 | 说明 |
|---|---|---|
| tiny | 0.0% | 输出全英文幻觉（首句 "Even sing with silence"） |
| base | 0.0% | 段落乱码 |
| small | 0.0% | 只出 63 字 |
| medium | 1.1% | 只出 56 字 |
| **turbo** | **18.9%（去重复后 56.5%）** | 能出粤语口语字（“雷水”“唔准”），但字错多、歌尾复读 |

关键结论：**yue 语言 token 只有 large-v3 家族（turbo）的词表里有**，
tiny/base/small/medium 选「粤语」等于让模型输出不存在的语言 → 乱码。
默认的「自动」也不可靠：whisper 对粤语歌会判成 zh（实测取到 p≈0.74 的 zh），照样按普通话处理。

同一首粤语歌改用「普通话(zh)」设置（对照）：

| 模型 | 字符准确率 | 覆盖率 |
|---|---|---|
| tiny | 19.5% | 91% |
| base | 23.1% | 111% |
| small | 58.2% | 101% |
| **medium** | **66.0%（去重复后 71.6%）** | **93%** |
| turbo（未跑 zh） | — | — |

官方粤语 lrc 本身是书面中文，所以普通话模型输出的书面字反而比 turbo 的粤语口语字更接近参考答案；
但 66~71% 仍未到 80% 目标，粤语歌必须人工校对。

## 新模型探测：SenseVoiceSmall（第二轮，2026-12）

whisper 之外试了阿里 FunAudioLLM 的 **SenseVoiceSmall**（`iic/SenseVoiceSmall`，936MB，
经 modelscope 下载，本机 CDN 约 5~20MB/s；funasr 1.4.29 + torch CPU，`Test/.venv-ai`）。

| 歌曲 | 语言 | 字符准确率 | 覆盖率 | 推理耗时 |
|---|---|---|---|---|
| 孙燕姿（普通话） | zh | 75.3% | 81.9% | 21.5s（RTF 0.074） |
| 邓丽欣（粤语） | yue | 76.6% | 92.5% | 21.0s（RTF 0.105） |

结论：

- SenseVoice **快 2~8 倍**（medium 要 160s），粤语反而比 whisper medium(zh) 好（76.6% vs 66.0~71.6%），
  但普通话低于 medium（75.3% vs 90.4%），总体没超过 medium。
- 输出带标点、ITN，但会混入 `嗯/啊` 和 emoji（`🎼`）；**不输出词/句时间戳**，只有 fsmn-vad 的段边界。
- 按 VAD 段分块识别（`sense_voice_lrc.py`）后行级文本可读，但时间轴是「VAD 段边界 + 段内按字数比例」的近似，
  且行切分与参考 lrc 差异大，`eval_timeline.py` 行匹配率只有 15%~48%，未作为最终时间轴。

调研了但**未下载测试**（hf-mirror 单流仅 ~1MB/s，且 curl/hf_transfer 多次中途停滞）：

- whisper large-v3-q5（1.08GB，turbo 同架构）：与现有 turbo 结论一致，粤语专用；
- FireRedASR-AED-L（4.68GB，自称擅长歌声）、Qwen3-ASR-1.7B、alvanlii/whisper-small-cantonese（488MB 可转 ggml）。

## 时间轴校对（第二轮，2026-12）

问题：whisper.cpp 只给 segment 级 `t0/t1`，`Test/postprocess.py` 再按字数比例拆分，行首误差偏大，
且 **歌开始的前奏段没有歌词却被模型硬“听”出字**（如孙燕姿 0:00 出词，真实人声 16.7s 才进）。

试过但不可用的方案：

- `whisper_full_get_token_data` 的 token `t0/t1`（10ms 单位）：能取到，但 token 是按 UTF-8 字节切片的，
  会切坏中文；时间也不可靠（tiny 把首句“我”定在 0.11s）。已放弃。
- `pywhispercpp` 的 VAD 绑定：`whisper_vad_init_from_file_with_params` 直接抛
  `TypeError ... whisper_vad_context_wrapper`（1.5.1 绑定坏了）；`Model(vad_model_path=...)` 也不会真的切 VAD。
- silero VAD ONNX（2.1MB）：onnxruntime 加载后每帧语音概率恒为 0.03，无效。

可用的方案：**funasr 的 fsmn-vad**（`iic/speech_fsmn_vad_zh-cn-16k-common-pytorch`，modelscope 秒下，
`Test/vad_snap.py`）：先切出人声段，再把落在静音/前奏里的 lrc 行吸附到下一个人声段起点（30s 窗口）。

实测人声起点：孙燕姿 **16.7s**（参考 lrc 16.76s）、邓丽欣 **5.94s**（参考 6.05s）——与参考一致。

校正前后（`eval_timeline.py`，Δ=识别行首-参考行首）：

| 歌曲 | 指标 | 校正前 | 校正后 |
|---|---|---|---|
| 孙燕姿 | 匹配行 / 平均 \|Δ\| | 16/36，1.73s | 16/36，**1.67s** |
| 孙燕姿 | ≤0.5s / ≤1s / ≤2s | 25% / 31% / 50% | 25% / 31% / 50% |
| 邓丽欣 | 匹配行 / 平均 \|Δ\| | 23/34，0.62s | 23/34，**0.52s** |
| 邓丽欣 | ≤0.5s / ≤1s / ≤2s | 39% / 87% / 100% | **52% / 91% / 100%** |

残余误差：段内多行只能按字数比例分，仍有系统偏早（孙燕姿 bias -1.7s，最差 -3.6s）；
要逐字级准确需要 forced alignment（如 stable-ts / MMS aligner），本轮未做。

## 分析报告（HTML）

`python Test/make_report.py` 生成仓库根目录的 `歌词文件模型识别分析.html`（自包含单页，无外部依赖）：

- 两首歌 × 各模型的字符准确率条形图、速度—准确率散点图；
- 逐句识别对比（参考 / medium / small / turbo / SenseVoice，字符级 ins/del 标色）；
- VAD 校正前后的时间轴指标与逐行 Δ 表；
- 典型错误、结论建议、方法与口径。

数据直接从 `Test/out/`、`Test/out2/`、`Test/final/`、`Test/lyrics_ref/` 读取，重新生成前无需重新跑识别。

## 最终歌词文件（人工校对用）

| 文件 | 来源 | 复核准确率 |
|---|---|---|
| `Test/final/孙燕姿 - 我怀念的.lrc` | medium + zh | 84.7% |
| `Test/final/邓丽欣-他不准我哭03.lrc` | medium + zh | 71.6% |

生成流程（`Test/postprocess.py`）：丢弃片尾水印（SILENGIA / 优优独播）、initial_prompt 回显、
纯 meta 行（“歌词，”）、连续重复句（歌尾复读最多保留 2 次）；按中文标点拆句；段内按字数分配时间轴。
时间轴随后再用 fsmn-vad 校正一次（`Test/vad_snap.py`，30s 吸附窗口）：落在前奏/静音里的行吸附到下一个
人声段起点，文本不变。孙燕姿首句因此从 0:00 移到 16.70s；邓丽欣 0.52s 平均误差、≤0.5s 命中 52%。

想保留 turbo 的粤语用字，可自己重跑：

```powershell
Test\.venv\Scripts\python.exe Test\postprocess.py `
  --input Test\out\cookies_turbo_yue.json `
  --out 'Test\final\他不准我哭-turbo粤语.lrc' `
  --title '他不准我哭' --artist '邓丽欣' --model turbo
```

## 参数（与 App 对齐）

`Test/asr_test.py` 用 pywhispercpp 调 whisper.cpp，参数与 `src/services/whisperAsr.ts:329-341` 一致：

- `language`: auto / zh / yue；`detect_language`: 仅 auto 开
- `initial_prompt`: zh「以下是普通话歌曲的歌词，请用简体中文输出歌词。」
  / yue「以下是粤语歌曲的歌词，请用粤语口语用字输出。」
- `max_len=0`、`token_timestamps=false`、`suppress_nst=true`、`temperature=0`、`no_context=false`
- 音频：16kHz 单声道 float32（PyAV 解码，不依赖外部 ffmpeg.exe）
- `n_threads=10`（本机 12 核）

App 的 `vocalEnhance` 只是 120Hz 高通（`android/app/src/main/java/com/ywzplayer/AudioTranscoder.java:133-135`），
本次未开启；识别率偏低时可以试。

## 复现

```powershell
python -m venv Test\.venv
Test\.venv\Scripts\pip install pywhispercpp==1.5.1 av numpy opencc-python-reimplemented rapidfuzz

# 模型（hf-mirror 国内可达）；App 已不再内置任何模型，桌面测试的模型统一放 Test\models\
$base='https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main'
mkdir Test\models -Force
foreach($m in 'ggml-tiny-q5_1.bin','ggml-base-q5_1.bin','ggml-small-q5_1.bin','ggml-medium-q5_0.bin','ggml-large-v3-turbo-q5_0.bin'){
  curl.exe -L -C - -o "Test\models\$m" "$base/$m"
}

# 14 组：5 模型×2 首 + 粤语歌 tiny~medium 的 zh 对照（约 20 分钟）
Test\.venv\Scripts\python.exe Test\run_all.py

# 算准确率 → Test\out\results.md / results.csv / results.json
Test\.venv\Scripts\python.exe Test\evaluate.py
# 复核最终 lrc
Test\.venv\Scripts\python.exe Test\evaluate.py --lrc Test\final
```

单跑一组：

```powershell
Test\.venv\Scripts\python.exe Test\asr_test.py --model-id small `
  --model Test\models\ggml-small-q5_1.bin `
  --audio '孙燕姿 - 我怀念的.mp3' --lang zh --out Test\out\yanzi_small_zh
```

第二轮（SenseVoice / VAD 时间轴）环境：

```powershell
python -m venv Test\.venv-ai
Test\.venv-ai\Scripts\pip install torch torchaudio funasr modelscope soundfile av onnxruntime
# funasr 的 numba 需要 coverage>=7（否则 import funasr 报 coverage.types 缺失）
Test\.venv-ai\Scripts\pip install -U "coverage>=7" numba

# SenseVoiceSmall 整首：文字 + 无时间戳的原始输出
Test\.venv-ai\Scripts\python.exe Test\sense_voice_test.py --audio "孙燕姿 - 我怀念的.mp3" --lang zh --out Test\out2\yanzi_sensevoice
# SenseVoiceSmall + fsmn-vad 分段（带近似时间轴）
Test\.venv-ai\Scripts\python.exe Test\sense_voice_lrc.py --audio "邓丽欣-他不准我哭03.flac" --lang yue --out Test\out2\cookies_sv_vad
# 用 VAD 校正已有 lrc（文本不变，只动行首）
Test\.venv-ai\Scripts\python.exe Test\vad_snap.py --audio "孙燕姿 - 我怀念的.mp3" --lrc "Test\final\孙燕姿 - 我怀念的.lrc" --out Test\out2\yanzi_vad.lrc

# 时间轴误差统计（普通 venv 即可，依赖 opencc/rapidfuzz）
Test\.venv\Scripts\python.exe Test\eval_timeline.py --lrc Test\final
```

## 注意 / 踩坑

- whisper.cpp 的 segment `t0/t1` 单位是 **10ms**，pywhispercpp 原样返回；不 ×10 会让整首歌词挤在前几十秒。
- pywhispercpp 自带 ffmpeg（PyAV），不需要外部 ffmpeg.exe。
- 一个 segment 的 text 可能含多行（\n），去重必须按行，否则歌尾复读去不干净。
- token 级时间戳（`whisper_full_get_token_data`）能取但不可用：token 按 UTF-8 字节切片会切坏中文、时间也不可信。
- whisper 会把前奏音乐“听”成歌词（首句 0:00）；要修只能用 VAD（fsmn-vad）或 forced alignment，不能靠能量阈值。
- 本次跑完已清理大文件：`Test/models/` 与 `Test/.venv*`、`Test/out2/*.whisper.log` 删除，按上面步骤可重建；
  `Test/out/`、`Test/out2/` 只保留识别结果与统计（results.*、*_vad.lrc、sensevoice 输出）作为数据依据。
