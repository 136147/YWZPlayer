# YWZPlayer · 本地纯净播放器

> 一款只播放你自己音乐的跨平台播放器。默认竖屏、自动适配横屏，四套主题（石墨灰 / 曜石黑 / 午夜蓝 / 暖白），金色强调色 `#FFB300`。

![平台](https://img.shields.io/badge/Android-24%2B-3DDC84) ![RN](https://img.shields.io/badge/React%20Native-0.85.3-61DAFB) ![License](https://img.shields.io/badge/License-NonCommercial-red)

<p align="center">
  <img src="docs/screenshots/home.png" width="220" alt="首页" />
  <img src="docs/screenshots/player.png" width="220" alt="播放页" />
  <img src="docs/screenshots/queue.png" width="220" alt="播放队列" />
  <img src="docs/screenshots/settings.png" width="220" alt="设置" />
</p>

---

## 功能

- **本地扫描**：通过 Android MediaStore 扫描音频，只收录时长 > 30 秒的可播放文件，自动排除视频容器；扫描结果与耗时统计实时展示。
- **标签解析**：原生 `TagReader` 解析 ID3v1 / ID3v2.2–2.4 / FLAC Vorbis Comment，兼容 GBK/GB18030 旧标签；标签缺失时按「歌手-歌曲」文件名兜底。
- **格式**：MP3、FLAC、AAC、M4A、OGG、OPUS、WAV、AIFF、MKA、AMR、MIDI（ExoPlayer/Media3 解码）。
- **播放**：
  - 四合一播放模式：随机 / 顺序 / 列表循环 / 单曲循环；
  - 播放队列管理：查看、点选跳播、长按移除、清空；
  - 后台播放 + 系统媒体通知（自研 `MediaSessionCompat + MediaStyle` 前台服务），锁屏与蓝牙媒体键可用；
  - 续播：自动恢复上次的队列、顺序与进度；设置里开启后，若退出时正在播放，启动即自动进入播放页；
  - 定时关闭：15–360 分钟自定义 + 快捷档位，实时倒计时；到点后若本曲还没播完，播完当前歌曲再暂停（不打断）；另可「播完当前歌曲后关闭」。
- **歌词**：独立歌词页，居中显示、金色定位线、当前句高亮并自动滚动；自动查找同名 `.lrc`（兼容 UTF-8/GB18030 与 `[offset:]`），点击任意句跳转；播放页点击封面可直达歌词（设置里「快速歌词跳转」，默认开启）。
- **在线歌词入口**：本地没有 `.lrc` 时，歌词页中间保留「查询在线歌词」按钮作为入口占位；在线歌词服务已移除，点击只会提示「在线歌词暂不可用」，不会发起任何网络请求。
- **歌单与收藏**：新建 / 重命名 / 删除歌单，任意歌曲加入歌单；收藏夹一键播放。
- **曲库**：按标题 / 艺术家 / 添加时间排序；艺术家分组；搜索标题、艺术家、专辑、路径。
- **自适应**：字体与图标随屏幕短边、像素密度、系统字体缩放等比放大（1080p≈1.0，2K≈1.3，平板≈1.6）。
- **屏幕方向**：自动 / 竖屏 / 横屏；播放页横屏为左右分栏。
- **返回导航**：全局常驻监听（JS 单一真源，原生不再重复拦截），冷启动、后台回来、通知栏点进来行为一致——首页 2 秒内再按一次才退出（首次 Toast 提示）；搜索 / 歌单 / 设置页返回先回首页；二级页正常出栈。
- **纯本地**：没有任何网络请求（在线歌词入口仅提示暂不可用），无广告、无第三方埋点。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 框架 | React Native 0.85.3（TypeScript, Fabric 新架构, Bridgeless） |
| 播放 | react-native-video 6.x（ExoPlayer / Media3） |
| 导航 | @react-navigation/native 7 + native-stack + bottom-tabs |
| 扫描 | 原生 `MusicScannerModule` + `TagReader`（Java, MediaStore / ID3 / FLAC） |
| 通知 | 原生 `MediaNotificationModule` + `MediaSessionCompat/MediaStyle` 前台服务 |
| 持久化 | SQLite（@op-engineering/op-sqlite，曲库表）+ AsyncStorage（设置 / 歌单 / 收藏 / 扫描缓存，分片 + schemaVersion） |
| 在线歌词 | 入口保留但服务已移除（占位提示，不联网）；当前版本无在线歌词数据源 |
| 质量 | ESLint 9（flat config）+ TypeScript strict + Jest 77 用例 + Maestro 冒烟 flow + GitHub Actions（typecheck / lint / test / Android 编译） |

## 快速开始

```bash
npm install

npm run typecheck   # tsc 类型检查
npm run lint        # ESLint（flat config，0 error / 0 warning）
npm test            # Jest 单测

npm run apk             # 本地 Gradle 离线打包（默认只打 arm64-v8a，最快）；规则见 docs/PACKAGING.md
npm run apk:arm64       # 显式「只打 arm64-v8a」的快速测试包（与 apk 等价）
npm run apk:all         # 三个 ABI（armeabi-v7a / arm64-v8a / x86_64）+ universal（发版用）
npm run apk:debug       # debug 包
# 产物：android/app/build/outputs/apk/release/，脚本会同时拷一份到仓库根目录，命名 YWZPlayer-<version>-<abi>.apk
# 注意：不要用 ./gradlew（会联网下载 Gradle 并因 TLS 校验失败）
```

调试：`npm start`（Metro）+ `npm run android`（安装 debug 包）。

### 版本规则

改动后执行 `npm run version:bump`：版本号末位 +1，末位和中间位都是 **0~999 三位数**，满 999 再进位
（`2.10.999` → `2.11.0`，`2.999.999` → `3.0.0`），`versionCode` 同步 +1。

## 在线歌词入口（暂不可用）

歌词页在没有本地 `.lrc` 时仍保留「查询在线歌词」入口按钮，但在线歌词服务（LrcShare）已从本项目移除：点击按钮只会提示「在线歌词暂不可用」，不会发起任何网络请求，也不会上传歌曲名、歌手名或路径。

- 本地 `.lrc` 的探测与解析逻辑不受影响：进入歌词页时仍会重新检查歌曲同目录同名 `.lrc`；
- 原 LrcShare 接入代码（API Key、在线检索、下载落盘）均已删除，后续如需接入新的歌词源，可复用该入口位置，但需自行实现服务端与授权；
- 本项目当前版本为纯本地播放器，除 Android 系统接口外无网络通信。

## 目录结构

```
YWZPlayer/
├── App.tsx / index.ts            # 根组件与注册入口（BootGate 先加载再挂载主界面）
├── src/
│   ├── App.tsx                   # 导航容器 + 全局返回守卫 / 启动续播跳转
│   ├── navigation/               # 路由参数、全局 navigationRef
│   ├── state/                    # LibraryContext（曲库/歌单/设置）、PlayerContext（播放）
│   ├── components/               # MiniPlayer、SongRow、SeekBar、LyricsView…
│   ├── screens/                  # 首页、搜索、歌单、歌单详情、收藏、队列、播放、歌词、设置、文件夹管理
│   ├── services/                 # 原生扫描 / 媒体通知 / SQLite 曲库 / 分片存储
│   ├── utils/                    # LRC 解析、队列算法、返回键决策、歌曲定位
│   ├── assets/icons/             # Material 图标（脚本生成 PNG，带主题色 tint）
│   └── theme/theme.tsx           # 四套主题 + 响应式缩放
├── __tests__/                    # format / lrc / queue / storage / libraryFilter / locate / backDecision
├── .maestro/smoke.yaml           # 启动 / 切页 / 搜索冒烟 flow（需真机或模拟器）
├── scripts/                      # gen-icons.mjs、bump-version.mjs、build-apk.ps1、build-apk-arm64.ps1（本地离线打包）
├── docs/PACKAGING.md             # 打包规则与耗时基准（新会话先看它，禁止 gradlew）
├── AGENTS.md                     # 给 AI 会话的项目规则（自动加载）
└── android/app/src/main/java/com/ywzplayer/
    ├── MusicScannerModule.java   # 扫描、权限、LRC 读取、屏幕方向
    ├── TagReader.java            # ID3v1/v2、FLAC 标签（GBK 兼容）
    ├── MediaNotificationModule.java / MediaNotificationService.java / MediaNotificationReceiver.java
    └── MainActivity.java / MainApplication.java
```

## Android 权限

| 权限 | 用途 |
| --- | --- |
| `READ_MEDIA_AUDIO`（13+）/ `READ_EXTERNAL_STORAGE`（≤12） | 扫描音频 |
| `MANAGE_EXTERNAL_STORAGE`（可选） | 读取同目录 `.lrc`（扫描与播放不需要） |
| `POST_NOTIFICATIONS` | 后台播放通知（13+ 运行时申请） |
| `WAKE_LOCK` / `FOREGROUND_SERVICE_MEDIA_PLAYBACK` | 后台播放与前台服务 |

无「所有文件访问」权限时扫描/播放/歌单/收藏照常可用，只是读不到本地歌词。

## 设计要点

- 30 秒门槛在原生侧过滤，短视频/铃声不会进曲库；扩展名白名单 + MIME 双重校验防视频混入。
- `content://` URI 播放，兼容 Android 10+ 分区存储。
- 标签优先：原生标签 → MediaStore → 文件名；封面失败回退金色音符占位。
- 返回键只有一处实现：`src/utils/backDecision.ts` 是纯函数真源（首页两次退出 / 次级 Tab 回首页 / 二级页出栈），原生 `MainActivity` 不再拦截。
- 曲库存 SQLite（`src/services/songDb.ts`，整表 `DELETE + INSERT OR REPLACE` 批量写）；SQLite 不可用时自动回退到 AsyncStorage 分片（索引最后写），再回退到老版本单键并迁移。设置 / 歌单 / 收藏 / 扫描缓存仍走分片 AsyncStorage，写盘失败会在首页顶部提示。
- 扫描结果每 200 首通过 `MusicScanBatch` 事件分批回传，首页边扫边出现；结束时再以完整列表 resolve 一次。
- 扫描时按目录缓存 `.lrc` 列表，同专辑几十首歌只列目录一次。
- 通知栏媒体按钮使用矢量 drawable（`ic_notif_*`），部分厂商放大通知栏按钮时不再模糊。
- 歌词缺失 / 编码异常 / 无权限时整体降级，不影响其它功能。
- 在线歌词入口为占位性质：服务已移除，点击仅提示「在线歌词暂不可用」，不发起网络请求，也不写入歌曲目录。

## 测试

```
Test Suites: 7 passed, 7 total
Tests:       77 passed, 77 total
```

| 文件 | 覆盖点 |
| --- | --- |
| `format.test.ts` | 时长/体积格式化、倒计时、格式判定、视频排除 |
| `lrc.test.ts` | 时间戳、偏移、排序、当前行查找 |
| `queue.test.ts` | 洗牌队列、四种播放模式互转、上一首/下一首 |
| `storage.test.ts` | 设置清洗、歌单重名、收藏去重、曲库分片写盘与旧键迁移、写失败上报 |
| `libraryFilter.test.ts` | 文件夹/录音过滤、续播状态归一化 |
| `locate.test.ts` | 歌曲定位决策：已定位/缺席/首行、聚焦恢复 |
| `backDecision.test.ts` | 返回键决策：两次退出、次级 Tab 回首页、二级页出栈 |

## 与 AView 的关系

参考 AView 的 RN 新架构工程实践与「深色 + 金色」设计语言，但完全面向音频播放重写：移除 TV/Leanback 代码，以 `MusicScannerModule` 替换视频扫描，新增歌单、收藏、搜索、睡眠定时、续播、歌词等特性。

## 已知限制

- iOS 共享全部 JS 代码，原生扫描模块目前仅 Android 实现；
- 除 Android 系统接口外没有任何网络功能（产品定位为本地纯净播放器）；在线歌词入口仅提示暂不可用，不联网；
- 封面依赖 MediaStore 内嵌/系统专辑封面，纯本地文件显示金色音符占位。

## License

本项目采用 **非商业许可（Non-Commercial License）**，**不允许商用**。完整文本见仓库根目录 [`LICENSE`](LICENSE)。

- ✅ 允许：个人学习、研究、自用，非商业性质的修改与分发（需保留版权声明与本许可声明）；
- ❌ 不允许：任何形式的商业使用，包括但不限于销售、收费分发、把本软件或其源码用于商业产品 / 付费服务、企业内部商业运营、以营利为目的的二次分发；
- 如需商业使用，须事先取得版权持有人的**书面授权**；
- 软件按「原样」提供，不附带任何明示或默示担保，作者不对使用后果负责。

第三方与数据来源（各自许可证独立，不受本项目许可约束）：

| 组件 / 数据 | 许可与说明 |
| --- | --- |
| React Native / react-native-video / op-sqlite 等依赖 | 各自 MIT 或 Apache-2.0，详见 `package-lock.json` 与各项目仓库 |
| Material Icons | Apache License 2.0（图标经 `scripts/gen-icons.mjs` 生成 PNG） |
| 在线歌词数据 | 当前版本未接入任何第三方在线歌词服务，也不分发歌词数据 |

`YWZPlayer` 与「AView」无隶属关系：设计语言参考后者，但代码完全面向本地音频播放重写。
