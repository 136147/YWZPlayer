# YWZPlayer 项目规则（给 AI 会话 / 新环境）

React Native 0.85.3 + Hermes 的本地音乐播放器（Android，minSdk 24 / targetSdk 36）。
详细打包规则见 `docs/PACKAGING.md`；本文件只列硬规则，**新对话必须遵守**。

## 打包（最重要）

1. **禁止执行 `android\gradlew.bat`、`./gradlew`。** wrapper 会联网下载 `gradle-8.14.1-all.zip`，
   本机 Java 端 TLS 校验失败（`PKIX path building failed`），新对话必现。
2. 打包统一用（唯一入口，禁止直接跑 gradlew）：

   ```powershell
   npm run apk:test   # 打测试包（给用户装机自测）：release + arm64-v8a + -StopDaemon，唯一推荐
   npm run apk        # 手动终端跑；自动化/后台作业里会卡住，见下
   npm run apk:all    # 三个 ABI + universal（发版用）
   npm run apk:debug  # debug 包
   ```

   - `apk:test` == `scripts/build-apk.ps1 -Abi arm64-v8a -StopDaemon`。
   - **为什么不用裸 `npm run apk` 打测试包**：Gradle daemon 构建完不退出、且持有 stdout，自动化/后台作业会一直等不到“结束”，表现为卡死；本环境的后台 pwsh 作业还会在约 10 秒后被强杀（`killed before exit`），所以既卡又白等。
   - **自动化会话必须前台执行**（`run_in_background: false`），`timeoutMs` 给 ≥ 600000（本机增量约 2~3 分钟，首次/改 native 约 11 分钟）；不要丢后台。
   - 成功判据：输出的 `BUILD SUCCESSFUL` + 根目录出现 `YWZPlayer-<version>-<abi>.apk`；失败先看 Gradle 最后 30 行。
   - 代价：`-StopDaemon` 会停掉常驻 daemon，下次构建多花几十秒冷启动；自动化可靠性优先于这点时间。

   实现：`scripts/build-apk.ps1`。它直连本机已解压的 Gradle 8.14.1
   （`D:\Android\gradle-8.14.5\gradle_cache\wrapper\dists\gradle-8.14.1-all\<hash>\gradle-8.14.1\bin\gradle.bat`），
   参数固定 `--offline --parallel --build-cache`，默认 `-PreactNativeArchitectures=arm64-v8a`
   并 `-x lintVitalRelease`。
3. **脚本必须保存为 UTF-8 with BOM**，否则 Windows PowerShell 5.1 按 ANSI 读中文注释会报语法错误。
4. release 打包会自动 bump 版本（见下），产物由脚本自动拷到仓库根目录，命名 `YWZPlayer-<version>-<abi>.apk`。
5. 不要手动 `npx react-native bundle`；JS bundle 由 Gradle 的 `createBundleReleaseJsAndAssets` 生成。
6. 新增原生依赖/改 native 代码：慢是正常的（CMake 重编），不要因此改用联网构建或删缓存。
7. 打手机测试包时**不要带任何 `-Pandroid.injected.*` 参数**：AGP 会把这种构建当 IDE 运行包，给 manifest 注入 `android:testOnly="true"`，小米/HyperOS 安装报「安装失败(-15)」。脚本已改为传 `-PywzpAbi=<abi>`，由 `android/app/build.gradle` 的 `splits` 只产该 ABI 的 split 包。

## 版本

- `scripts/build-apk.ps1` 在每次 **release** 打包前自动执行 `version:bump`：版本号末位 +1，
末位和中间位都是 **0~999 三位数**，满 999 再进位（`2.10.999` → `2.11.0`，`2.999.999` → `3.0.0`）；
同时同步 `versionCode`（每次 +1，保持单调递增）与 `package.json`。debug 包跳过；想固定版本用 `-NoBump`；
手动 `npm run version:bump` 仍可用（规则实现在 `scripts/bump-version.mjs`）。
- 仓库根目录已有的 `YWZPlayer-2.1.3-*.apk` 是历史产物，新包不要复用同版本号。

## 代码质量（提交前）

```powershell
npm run typecheck   # tsc --noEmit，必须 0 error
npm run lint        # ESLint flat config，必须 0 error / 0 warning
npm test            # Jest（7 套件 / 77 用例）
```

## 仓库约定

- 源码在 `src/`；原生代码在 `android/app/src/main/java/com/ywzplayer/`；打包/签名配置在
  `android/app/build.gradle` 与 `android/gradle.properties`（性能开关勿删）。
- 工作区常有大量历史未提交改动，`git status` 不是干净的属正常，不要因此回滚别人的改动。
- 修改播放/睡眠定时相关逻辑时注意：睡眠定时必须「播完当前歌曲再停」，见 `src/state/PlayerContext.tsx` 的
  `sleepStopPending` 状态机。
