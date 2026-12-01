# YWZPlayer · 本地纯净播放器

> 一款只播放你自己音乐的跨平台播放器。默认竖屏、自动适配横屏，四套主题（石墨灰 / 曜石黑 / 午夜蓝 / 暖白），金色强调色 `#FFB300`。

![平台](https://img.shields.io/badge/Android-24%2B-3DDC84) ![RN](https://img.shields.io/badge/React%20Native-0.85.3-61DAFB) ![License](https://img.shields.io/badge/License-MIT-blue)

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
  - 定时关闭：15–360 分钟自定义 + 快捷档位，实时倒计时；另可「播完当前歌曲后关闭」。
- **歌词**：独立歌词页，居中显示、金色定位线、当前句高亮并自动滚动；自动查找同名 `.lrc`（兼容 UTF-8/GB18030 与 `[offset:]`），点击任意句跳转。
- **歌单与收藏**：新建 / 重命名 / 删除歌单，任意歌曲加入歌单；收藏夹一键播放。
- **曲库**：按标题 / 艺术家 / 添加时间排序；艺术家分组；搜索标题、艺术家、专辑、路径。
- **自适应**：字体与图标随屏幕短边、像素密度、系统字体缩放等比放大（1080p≈1.0，2K≈1.3，平板≈1.6）。
- **屏幕方向**：自动 / 竖屏 / 横屏；播放页横屏为左右分栏。
- **返回导航**：全局常驻监听，冷启动、后台回来、通知栏点进来行为一致——首页 2.5 秒内再按一次才退出（首次 Toast 提示）；搜索 / 歌单 / 设置页返回先回首页；二级页正常出栈。
- **纯本地**：无网络请求、无广告、无第三方埋点。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 框架 | React Native 0.85.3（TypeScript, Fabric 新架构, Bridgeless） |
| 播放 | react-native-video 6.x（ExoPlayer / Media3） |
| 导航 | @react-navigation/native 7 + native-stack + bottom-tabs |
| 扫描 | 原生 `MusicScannerModule` + `TagReader`（Java, MediaStore / ID3 / FLAC） |
| 通知 | 原生 `MediaNotificationModule` + `MediaSessionCompat/MediaStyle` 前台服务 |
| 持久化 | @react-native-async-storage/async-storage |
| 测试 / 构建 | Jest（47 用例）；Gradle 8.14.1 / AGP 8.12 / JDK 17 |

## 快速开始

```bash
npm install

npm run typecheck   # tsc 类型检查
npm test            # Jest 单测

npm run build:android   # 需要 JDK 17 与 ANDROID_HOME
# 产物：android/app/build/outputs/apk/release/app-release.apk
```

调试：`npm start`（Metro）+ `npm run android`（安装 debug 包）。

### 版本规则

改动后执行 `npm run version:bump`：版本号末位 +1、到 10 进位（`1.0.10` → `1.1.0`），`versionCode` 同步 +1。

## 目录结构

```
YWZPlayer/
├── App.tsx / index.ts            # 根组件与注册入口（BootGate 先加载再挂载主界面）
├── src/
│   ├── App.tsx                   # 导航容器 + 全局返回守卫 / 启动续播跳转
│   ├── navigation/               # 路由参数、全局 navigationRef
│   ├── state/                    # LibraryContext（曲库/歌单/设置）、PlayerContext（播放）
│   ├── components/               # MiniPlayer、SongRow、SeekBar、LyricsView、AppBehaviors…
│   ├── screens/                  # 首页、搜索、歌单、歌单详情、收藏、队列、播放、歌词、设置
│   ├── services/                 # 原生扫描 / 媒体通知 / AsyncStorage 封装
│   ├── utils/                    # LRC 解析、队列算法、全局返回键
│   ├── assets/icons/             # Material 图标（脚本生成 PNG，带主题色 tint）
│   └── theme/theme.tsx           # 四套主题 + 响应式缩放
├── __tests__/                    # format / lrc / queue / storage
├── scripts/                      # gen-icons.mjs（生成图标）、bump-version.mjs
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
| `MANAGE_EXTERNAL_STORAGE`（可选） | 读取同目录 `.lrc` |
| `POST_NOTIFICATIONS` | 后台播放通知（13+ 运行时申请） |
| `WAKE_LOCK` / `FOREGROUND_SERVICE_MEDIA_PLAYBACK` | 后台播放与前台服务 |

无「所有文件访问」权限时扫描/播放/歌单/收藏照常可用，只是读不到本地歌词。

## 设计要点

- 30 秒门槛在原生侧过滤，短视频/铃声不会进曲库；扩展名白名单 + MIME 双重校验防视频混入。
- `content://` URI 播放，兼容 Android 10+ 分区存储。
- 标签优先：原生标签 → MediaStore → 文件名；封面失败回退金色音符占位。
- 歌词缺失 / 编码异常 / 无权限时整体降级，不影响其它功能。

## 测试

```
Test Suites: 4 passed, 4 total
Tests:       47 passed, 47 total
```

| 文件 | 覆盖点 |
| --- | --- |
| `format.test.ts` | 时长/体积格式化、倒计时、格式判定、视频排除 |
| `lrc.test.ts` | 时间戳、偏移、排序、当前行查找 |
| `queue.test.ts` | 洗牌队列、四种播放模式互转、上一首/下一首 |
| `storage.test.ts` | 设置清洗、歌单重名、加入/移除、收藏去重 |

## 与 AView 的关系

参考 AView 的 RN 新架构工程实践与「深色 + 金色」设计语言，但完全面向音频播放重写：移除 TV/Leanback 代码，以 `MusicScannerModule` 替换视频扫描，新增歌单、收藏、搜索、睡眠定时、续播、歌词等特性。

## 已知限制

- iOS 共享全部 JS 代码，原生扫描模块目前仅 Android 实现；
- 无网络功能（产品定位为本地纯净播放器）；
- 封面依赖 MediaStore 内嵌/系统专辑封面，纯本地文件显示金色音符占位。

## License

MIT
