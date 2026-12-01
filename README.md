# YWZPlayer · 本地纯净播放器

> YWZ Music — 一款只在本地播放你自己音乐的跨平台播放器。
> 默认竖屏，自动适配横屏；四套主题（石墨灰 / 曜石黑 / 午夜蓝 / 暖白），金色强调色 #FFB300。

![平台](https://img.shields.io/badge/Android-24%2B-3DDC84) ![RN](https://img.shields.io/badge/React%20Native-0.85.3-61DAFB) ![License](https://img.shields.io/badge/License-MIT-blue)

---

## 功能

- **本地扫描**：通过 Android MediaStore 扫描设备音频，只收录**时长 > 30 秒**的可播放音频文件，自动排除视频容器与不支持格式；扫描结果与性能统计（总数、跳过短视频数、跳过视频数、耗时）实时展示。
- **标签解析**：原生 `TagReader` 自行解析 ID3v1 / ID3v2.2-2.4 / FLAC Vorbis Comment，兼容 GBK/GB18030 编码的旧标签（修正「??? 」乱码）；标签缺失或仍是乱码时，按「歌手-歌曲」文件名拆解兜底；续播会记住播放来源（全部歌曲 / 搜索 / 歌单 / 收藏 / 队列），退出时为播放状态则重开自动续播。
- **主流音频格式**：MP3、FLAC、AAC、M4A、OGG、OPUS、WAV、AIFF、MKA、AMR、MIDI 等（基于 ExoPlayer/Media3 解码能力，详见文末"格式调研"）。
- **播放体验**：
  - 四合一播放模式：随机播放 / 顺序播放 / 列表循环 / 单曲循环，播放页一个按钮切换；
  - 播放队列管理：查看、点选跳播、长按从队列移除、清空；
  - 后台播放与系统通知控制：自研 `MediaSessionCompat + MediaStyle` 前台服务，通知栏/锁屏显示封面区、歌名、艺术家与实时进度，支持播放/暂停、上一首、下一首（点击通知回到 App）；锁屏公开可见，媒体键（蓝牙耳机/线控）同样可用；
  - 续播：重新打开 App 自动恢复上次的队列、顺序与进度；
  - 定时关闭：15~360 分钟任意自定义（时/分选择，默认 1 小时）+ 快捷档位，实时倒计时；另有「播放完当前歌曲后关闭」开关。
- **歌词**：独立歌词页（播放页点「歌词」进入）：歌词居中显示、屏幕正中一条金色虚线定位线、当前句放大高亮并自动滚到中间、当前播放时间显示在定位线右端（不遮挡歌词文字），点击任意句可跳转；自动查找音频同目录、同名的 `.lrc` 文件（大小写不敏感），解析时间轴与 `[offset:]`，兼容 UTF-8（含 BOM）与 GB18030 编码。
- **歌单与收藏**：新建 / 重命名 / 删除歌单；任意歌曲"添加到歌单"；收藏夹一键播放。
- **曲库管理**：按标题 / 艺术家 / 添加时间排序；按艺术家分组的歌曲列表；搜索（标题、艺术家、专辑、路径）。
- **分辨率自适应**：字体与图标随屏幕短边、像素密度、系统字体缩放等比放大（1080p 手机≈1.0，2K 屏≈1.3，平板≈1.6），低分屏有 0.9 下限保护。
- **主题**：石墨灰（默认）/ 曜石黑 / 午夜蓝 / 暖白，设置页一键切换并即时生效。
- **屏幕方向**：自动 / 竖屏 / 横屏三档；播放页针对横屏提供左右分栏布局（左封面、右信息与控制）。
- **返回导航**：首页 2 秒内双击返回键才退出（Toast 提示）；搜索 / 歌单 / 设置页返回先回首页；播放页右上角 ⌂ 直接回到首页，避免返回键回退到歌词页，也不会在栈里堆叠重复页面。
- **纯净无广告**：无网络请求，无第三方埋点。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 框架 | React Native 0.85.3（TypeScript, Fabric 新架构, Bridgeless） |
| 播放 | react-native-video 6.x（ExoPlayer / Media3） |
| 导航 | @react-navigation/native 7 + native-stack + bottom-tabs |
| 扫描 | 原生模块 `MusicScannerModule` + `TagReader`（Java, MediaStore / ID3 / FLAC） |
| 通知 | 原生 `MediaNotificationModule` + `MediaSessionCompat/MediaStyle` 前台服务（Java） |
| 持久化 | @react-native-async-storage/async-storage（JSON 快照） |
| 测试 | Jest + React Native preset（47 个用例） |
| 构建 | Android Gradle 8.14.1 / AGP 8.12 / JDK 17 |

## 目录结构

```
YWZPlayer/
├── App.tsx                     # 应用入口（SafeAreaProvider）
├── index.ts                    # AppRegistry 注册 + 全局错误处理
├── src/
│   ├── App.tsx                 # 导航容器：Tabs / Player / Queue / 歌单 / 收藏
│   ├── navigation/types.ts     # 路由参数类型
│   ├── state/
│   │   ├── LibraryContext.tsx  # 曲库、歌单、收藏、设置、扫描与权限
│   │   └── PlayerContext.tsx   # 队列/随机/循环/进度/续播/睡眠定时
│   ├── components/             # SeekBar、SongRow、MiniPlayer、LyricsView、通用 UI…
│   ├── screens/                # 首页、搜索、歌单、歌单详情、收藏、队列、播放、歌词、设置
│   ├── services/
│   │   ├── scanner.ts          # 原生扫描模块的类型化封装
│   │   ├── mediaNotification.ts # 通知栏/锁屏媒体控制封装
│   │   └── storage.ts          # AsyncStorage 持久化与数据清洗
│   ├── utils/                  # LRC 解析、队列算法、格式化
│   └── theme/theme.tsx         # 四套主题、ThemeProvider 与响应式缩放
├── __tests__/                  # format / lrc / queue / storage 单测
└── android/
    └── app/src/main/java/com/ywzplayer/
        ├── MainApplication.java
        ├── MainActivity.java
        ├── MusicScannerModule.java   # 扫描、权限、LRC 读取、屏幕方向
        ├── TagReader.java            # ID3v1/v2、FLAC 标签解析（GBK 兼容）
        ├── MediaNotificationModule.java  # 通知状态同步与动作回传 JS
        ├── MediaNotificationService.java # MediaSessionCompat + MediaStyle 前台服务
        ├── MediaNotificationReceiver.java # 通知栏按钮广播
        ├── MediaNotificationPackage.java
        └── MusicScannerPackage.java
```

## 运行与构建

```bash
# 安装依赖
npm install

# 类型检查 / 单元测试
npm run typecheck
npm test

# 打包 release APK（需要 JDK 17，ANDROID_HOME 指向 SDK）
npm run build:android
# 产物：android/app/build/outputs/apk/release/app-release.apk
```

调试模式：

```bash
npm start            # Metro
npm run android      # 安装 debug 包
```

### 版本规则

每次改动后执行 `npm run version:bump`，版本号从末位开始 +1，某一位到 10 时向前进位（例如 `1.0.10` → `1.1.0`），同时 `versionCode` 自动 +1：

```bash
npm run version:bump   # 1.0.1 → 1.0.2 → ... → 1.0.10 → 1.1.0
npm run build:android
```

## Android 权限说明

| 权限 | 用途 |
| --- | --- |
| `READ_MEDIA_AUDIO`（Android 13+） | 扫描音频 |
| `READ_EXTERNAL_STORAGE`（≤ Android 12） | 扫描音频 |
| `MANAGE_EXTERNAL_STORAGE`（可选） | 读取同目录 `.lrc` 歌词文件 |
| `POST_NOTIFICATIONS` | 后台播放通知（Android 13+ 运行时申请） |
| `WAKE_LOCK` / `FOREGROUND_SERVICE_MEDIA_PLAYBACK` | 后台播放与前台服务 |

说明：即使没有"所有文件访问"权限，扫描/播放/歌单/收藏依然可用，只是无法自动读取本地歌词文件。

## 设计要点

- **30 秒门槛在原生侧过滤**（`minDurationMs` 参数化，默认 30000），短视频、铃声、提示音不会被收录；
- **扩展名白名单 + MIME 双重校验**，杜绝 `.mp4/.mkv` 等视频容器混入；
- **content:// URI 播放**：Android 10+ 分区存储下直接读文件路径不可靠，扫描结果同时携带 MediaStore `_ID` 生成的 `content://media/external/audio/media/<id>`，播放一律使用该 URI；
- **失败占位**：封面加载失败自动回退为金色音符占位块；
- **标签优先**：扫描时先读原生标签（ID3v1 按 GB18030 兜底、ID3v2 按帧编码解码、FLAC Vorbis Comment），再回退 MediaStore、最后回退文件名；
- **无损降级**：歌词文件缺失 / 编码异常 / 无权限时，App 各功能仍正常工作，仅提示歌词不可用。

## 单元测试覆盖

| 文件 | 覆盖点 |
| --- | --- |
| `format.test.ts` | 时长/体积/门面格式化、倒计时、格式判定、视频排除 |
| `lrc.test.ts` | 时间戳解析、偏移、排序、行内多时间戳、当前行查找、空歌词提示 |
| `queue.test.ts` | 洗牌队列构造、四合一播放模式互转、顺序/列表循环/单曲循环的上一首与下一首 |
| `storage.test.ts` | 设置清洗（含主题）/ 偏移裁剪、歌单重名、加入/移除歌曲、排序、收藏去重 |

```
Test Suites: 4 passed, 4 total
Tests:       47 passed, 47 total
```

## 与 AView 的关系

本项目参考 AView 的 React Native + 新架构工程实践与"深色 + 金色"设计语言搭建，但完全面向**音频播放**场景重写：

- 移除全部 TV/Leanback 相关代码、TV 按键桥接与视频详情页；
- 以 `MusicScannerModule` 替换视频扫描模块，新增权限/歌词/屏幕方向等能力；
- 新增歌单、收藏、搜索、睡眠定时、续播、歌词等播放器特性。

## 格式调研来源

- ExoPlayer/Media3 支持格式：<https://developer.android.com/media/media3/exoplayer/supported-formats>
- Android 媒体格式总览：<https://developer.android.com/media/platform/supported-formats>
- Android 存储媒体与 MediaStore：<https://developer.android.com/training/data-storage/shared/media>

## 已知限制

- iOS 端共享全部 JS 代码，但原生扫描模块目前为 Android 实现（需补 iOS 的 MPMediaLibrary 封装后才能运行）；
- 无网络功能（按产品定位"本地纯净播放器"刻意不提供在线音乐）；
- 封面依赖 MediaStore 内嵌/系统专辑封面，纯本地无标签的文件显示金色音符占位。

## License

MIT
