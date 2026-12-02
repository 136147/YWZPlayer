# 打包规则（RN / Android）

本文是 YWZPlayer 打包的**唯一权威说明**：以后新对话/新机器要打 APK，按本文执行，不再依赖“上一次会话记得怎么打”。

## 1. 硬规则（先看这三条）

1. **不要执行 `android\gradlew.bat` / `./gradlew`。** wrapper 会按 `distributionUrl` 重新下载
   `gradle-8.14.1-all.zip`；本机网络下 Java 端 TLS 校验失败，报
   `javax.net.ssl.SSLHandshakeException: PKIX path building failed ...`，每次新环境都在这步失败。
2. **一律用 `npm run apk`（内部调用 `scripts/build-apk.ps1`）**，它直连本机已解压的 Gradle 8.14.1，全程 `--offline`，不下载任何东西。
3. 本机 Gradle 路径（脚本自动探测，找不到时才需要设置 `YWZP_GRADLE`）：

   ```
   D:\Android\gradle-8.14.5\gradle_cache\wrapper\dists\gradle-8.14.1-all\<hash>\gradle-8.14.1\bin\gradle.bat
   ```

   探测顺序：`$env:YWZP_GRADLE` → `GRADLE_USER_HOME\wrapper\dists` 下已解压的 `gradle-*`（取最高版本）→ PATH 里的 `gradle`。

## 2. 常用命令

```powershell
npm run apk:test             # 打测试包（给用户装机自测）：release + arm64-v8a + -StopDaemon，唯一推荐
npm run apk                  # release，默认只编 arm64-v8a（真机主流架构，最快；手动终端用）
npm run apk:arm64            # 显式只打 arm64-v8a（scripts/build-apk-arm64.ps1，等价于 apk）
npm run apk:all              # release，三个 ABI（armeabi-v7a / arm64-v8a / x86_64）+ universal（发版用）
npm run apk:debug            # debug 包
npm run apk -- -Abi arm64-v8a,armeabi-v7a   # 自定义 ABI
npm run apk -- -WithLint     # 需要 lintVital 时（慢，默认跳过）
npm run apk -- -NoCopy       # 产物只留在 android/app/build/outputs/apk/，不拷到根目录
npm run apk -- -Profile      # 额外生成 Gradle 性能报告
```

### 打测试包（AI/自动化会话必须走这个）

```powershell
npm run apk:test   # == scripts/build-apk.ps1 -Abi arm64-v8a -StopDaemon
```

- **必须前台执行**（DSH 里 `run_in_background: false`，`timeoutMs >= 600000`）：增量约 2~3 分钟，首次/改 native 约 11 分钟。
- 裸 `npm run apk` 在自动化/后台作业里会「卡住」：Gradle daemon 构建完不退出并持有 stdout，父进程等不到结束；本环境后台作业还会在约 10 秒后被强杀（`killed before exit`）。
- `-StopDaemon` 构建完执行 `gradle --stop`，保证作业能正常收尾；代价是下次构建多几十秒冷启动。
- 成功判据：日志出现 `BUILD SUCCESSFUL`，仓库根目录出现 `YWZPlayer-<version>-<abi>.apk`。

等价的直接调用：`pwsh -File scripts/build-apk.ps1 -AllAbis`。

产物命名（拷贝到仓库根目录，与历史发布包一致）：

```
YWZPlayer-<version>-arm64-v8a.apk
YWZPlayer-<version>-armeabi-v7a.apk
YWZPlayer-<version>-universal.apk
```

## 3. 脚本到底做了什么

`scripts/build-apk.ps1` 传给 Gradle 的参数：

| 参数 | 作用 |
| --- | --- |
| `--offline` | 只用本地缓存（依赖缓存已全量存在），杜绝联网 |
| `--parallel` + `--build-cache` | 多模块并行、task 输出复用（`gradle.properties` 里也开了） |
| `--console=plain` | 日志适合管道/后台作业 |
| `-PreactNativeArchitectures=arm64-v8a` | 只编译一个 ABI 的 CMake 原生库（默认）；`-AllAbis` 时是三个 |
| `-PywzpAbi=arm64-v8a` | 只产出该 ABI 的 split 包，少跑两个变体的 dex/打包（**不要用 `-Pandroid.injected.build.abi`**：AGP 会给这种包注入 `testOnly=true`） |
| `-x lintVitalRelease` | 跳过 app 的 lintVital 及其串起的全部 library lint analyze（默认跳过） |

`scripts/build-apk-arm64.ps1` 只是 `build-apk.ps1 -Abi arm64-v8a` 的薄包装，方便用 `npm run apk:arm64` 明确表达「只打 arm64」，不改变任何构建参数；它不转发 `-StopDaemon`，自动化会话请直接用 `npm run apk:test`。

`android/gradle.properties` 常驻的提速项（不要删）：

```properties
org.gradle.jvmargs=-Xmx4096m -XX:MaxMetaspaceSize=512m
reactNativeArchitectures=armeabi-v7a,arm64-v8a,x86_64
org.gradle.configuration-cache=true
org.gradle.parallel=true
org.gradle.caching=true
```

Gradle daemon（`org.gradle.daemon` 未显式关闭）会跨次构建保活，第一次构建后第二次明显更快。

## 4. 耗时基准（本机实测）

| 场景 | 耗时 |
| --- | --- |
| 首次全量（含全部原生 CMake、R8、三个 ABI） | 约 11 分钟 |
| 改 JS 后增量 release（arm64 only） | 通常 1~3 分钟 |
| 改 JS 后增量 release（`apk:all`，三 ABI） | 约 3~4 分钟（本机实测 3m27s） |
| 无改动重复执行 | 十几秒到 1 分钟（任务 UP-TO-DATE / 构建缓存命中） |

> 只是自己测试时请优先 `npm run apk:arm64`（默认只打 arm64-v8a）：只跑一套 CMake、一次 dex/R8 与打包，通常比 `apk:all` 快一倍以上；`apk:all` 保留给发版/给别人装多架构设备用。

原生代码（`.cpp` / `MainApplication.java` / native 依赖版本）一改动，会触发对应 ABI 的 CMake 重编，时间回到数分钟级，这是正常现象。

## 5. RN 打包链路（别重复做 Gradle 已经做的事）

- JS bundle 由 Gradle 任务 `:app:createBundleReleaseJsAndAssets` 调 Metro 生成
  （`android\app\build\generated\assets\react\release\index.android.bundle`），**不要**再手动
  `npx react-native bundle`，也不要把它拷进源码目录。
- 资源（图片/字体）由同任务的 assets 拷贝步骤处理。
- Hermes 关闭字节码编译由 `hermesEnabled=true` 控制；切换 Hermes 后需要重新打包，不能只换 bundle。
- ABI 拆分在 `android/app/build.gradle` 的 `splits.abi`；编译哪些 ABI 由
  `gradle.properties` 的 `reactNativeArchitectures` / 脚本的 `-Abi` / `-AllAbis` 决定。
- 新增原生依赖后：先确认 `android/build.gradle` 的 `subprojects` 已统一 `ndkVersion`
  （防止 AGP 自动联网下载 NDK 卡十分钟），再打包。

## 6. 版本号与签名

- 版本规则：`npm run version:bump` 把最后一位 +1，进位到 10；同时改
  `android/app/build.gradle` 的 `versionName`/`versionCode` 和 `package.json`。
  `scripts/build-apk.ps1` 现在会在**每次 release 打包前自动先 bump**（debug 包跳过；`-NoBump` 可关闭），
  所以直接 `npm run apk` 就会得到新版本包，不需要手动 bump；产物文件名里的版本号取自 bump 后的值。
- 签名：未配置 `YWZP_UPLOAD_*` 属性时，release 回退 `android/app/debug.keystore`（内测包，不可上架）。
  正式发布需在 `android/gradle.properties` 配置：

  ```properties
  YWZP_UPLOAD_STORE_FILE=../keystores/ywzplayer-release.keystore
  YWZP_UPLOAD_STORE_PASSWORD=***
  YWZP_UPLOAD_KEY_ALIAS=ywzplayer
  YWZP_UPLOAD_KEY_PASSWORD=***
  ```

## 7. 环境要求

- Windows + PowerShell 7（`pwsh`）；JDK 17（`JAVA_HOME` 指向 `C:\Program Files\Eclipse Adoptium\jdk-17.*`）
- Android SDK（`ANDROID_HOME`/`ANDROID_SDK_ROOT`），NDK `27.1.12297006`、build-tools `36.1.0`、compileSdk 36
- 本地 Gradle 8.14.1（解压版即可）；Gradle 依赖缓存（`GRADLE_USER_HOME\caches\modules-2`）已就绪
- 内存建议 ≥ 8 GB（`org.gradle.jvmargs` 给 4 GB）

## 8. 常见故障排查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `PKIX path building failed` + `Download` | 走了 `./gradlew` 下载 Gradle | 改用 `npm run apk`，不要用 wrapper |
| 卡在 `Downloading NDK ...` | AGP 默认 NDK 版本本机没有 | 已在 `android/build.gradle` 统一 `ndkVersion`；确认本机装了 27.1.12297006 |
| `Could not resolve ...`（无网） | 本地缓存缺依赖 | 临时联网跑一次 `--offline` 去掉，或先把缓存补齐；日常构建不应出现 |
| configuration cache 报错 | 插件不兼容 | 用 `pwsh -File scripts/build-apk.ps1 -Abi ... --no-configuration-cache`（临时） |
| 构建进程被杀 | 内存不足 | 调大 `org.gradle.jvmargs`，或 `-Abi` 只编一个 ABI |
| 打包看起来「卡住」/作业永远不结束 | Gradle daemon 常驻并持有 stdout，后台作业等不到 EOF；或被环境强杀（`killed before exit`） | 用 `npm run apk:test`（`-StopDaemon`）并前台跑，`timeoutMs` ≥ 600000；不要裸跑 `npm run apk` 丢后台 |
| `Task 'lintVitalRelease' not found` | — | `-x` 对不存在的任务不报错，可忽略 |
| 小米/HyperOS 手机安装报「安装失败(-15)」 | APK 被写入了 `android:testOnly="true"`：旧脚本用 `-Pandroid.injected.build.abi` 触发，AGP 把这种构建当 IDE 运行包 | 现在脚本改用 `-PywzpAbi=<abi>`，普通 split 构建不会注入 testOnly；装之前自查 `aapt dump badging <apk> \| findstr testOnly`，**有输出即为坏包** |

## 9. 收尾检查

- 脚本结束会打印每个 APK 的名称与大小，并把产物拷到仓库根目录（`-NoCopy` 可关）。
- 发版前：`npm run apk:all -WithLint`（发版包建议跑 lint；版本号由脚本自动 +1，`-NoBump` 可跳过）→ 核对根目录 APK 的版本号。
