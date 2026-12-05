#!/usr/bin/env node
/**
 * 修正 whisper.rn@0.8.0-rc.4 在「旧架构 + 离线 Gradle 8 / AGP 8.12」工程里的三处不兼容。
 * 本工程 android/gradle.properties 只有 hermesEnabled=true（没有 newArchEnabled=true），即旧架构。
 *
 * 1) whisper.rn 的 android/build.gradle 自带 `buildscript { classpath
 *    "com.android.tools.build:gradle:7.2.1" }`：
 *    - 本机 Gradle 8.14.1 + 离线缓存里只有根工程用的 AGP 8.12.0，7.2.1 解析不到；
 *    - 就算联网下到，AGP 7.2.1 也不支持 Gradle 8。
 *    删掉这段 buildscript，让库模块用根工程 classpath 里的 AGP。
 *
 * 2) AGP 8 默认关闭 BuildConfig，而库里有 buildConfigField → 显式打开 buildConfig。
 *
 * 3) 旧架构下 autolinking 仍会把 whisper 当成 codegen 库：
 *    - CLI 的 findLibraryName() 对 build.gradle 直接做正则 `/libraryName = ["'](.+)["']/`，
 *      会命中 `if (isNewArchitectureEnabled()) { react { libraryName = "RNWhisper" } }`
 *      （该块在旧架构不执行）→ Android-autolinking.cmake 去 add_subdirectory whisper 的
 *      build/generated/source/codegen/jni 并链 react_codegen_RNWhisper，而旧架构没有产物，
 *      CMake 在 ReactNative-application.cmake 报 target 不存在。
 *    - 同理 package.json 的 codegenConfig 也会被 autolinking 当成 codegen 库；
 *      旧架构只走 src/main/java（RNWhisperPackage / RNWhisper），不引用 RNWhisperSpec 生成类
 *      （只有 src/newarch/java 的 RNWhisperModule extends NativeRNWhisperSpec）。
 *    因此删掉 build.gradle 的 libraryName 行和 package.json 的 codegenConfig。
 *
 * 幂等：重复执行不会重复改。npm install 之后运行（建议挂进 package.json postinstall）。
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gradleFile = path.join(root, 'node_modules/whisper.rn/android/build.gradle');

if (!fs.existsSync(gradleFile)) {
  console.log('[patch-whisper-rn] whisper.rn 未安装，跳过');
  process.exit(0);
}

let source = fs.readFileSync(gradleFile, 'utf8');
const original = source;

/** 找到 `buildscript {` 起点的配对右括号，返回整段（含末尾换行）区间 */
function findBlock(text, startIndex) {
  const open = text.indexOf('{', startIndex);
  if (open < 0) {
    return null;
  }
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') {
      depth += 1;
    } else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        let end = i + 1;
        if (text[end] === '\r') {
          end += 1;
        }
        if (text[end] === '\n') {
          end += 1;
        }
        return {start: startIndex, end};
      }
    }
  }
  return null;
}

const buildscriptIndex = source.indexOf('buildscript {');
if (buildscriptIndex >= 0) {
  const block = findBlock(source, buildscriptIndex);
  if (block && source.slice(block.start, block.end).includes('com.android.tools.build:gradle')) {
    source = source.slice(0, block.start) + source.slice(block.end);
    source = source.replace(/^\n+/, '');
    console.log('[patch-whisper-rn] 已删除自带的 AGP 7.2.1 buildscript');
  }
}

if (source.includes('prefab = true') && !source.includes('buildConfig = true')) {
  source = source.replace(
    /buildFeatures\s*\{\s*prefab = true\s*\}/,
    'buildFeatures {\n    prefab = true\n    buildConfig = true\n  }',
  );
  console.log('[patch-whisper-rn] 已开启 buildConfig（AGP 8 默认关闭）');
}

if (/libraryName\s*=\s*["']RNWhisper["']/.test(source)) {
  source = source.replace(
    /^[ \t]*libraryName\s*=\s*["']RNWhisper["'][ \t]*$/m,
    '    // libraryName removed by scripts/patch-whisper-rn.mjs: old-arch autolinking mistakenly treats this as a codegen library',
  );
  console.log('[patch-whisper-rn] 已删除 build.gradle 里的 libraryName = "RNWhisper"');
}

if (source !== original) {
  fs.writeFileSync(gradleFile, source, 'utf8');
  console.log('[patch-whisper-rn] 已写入', gradleFile);
} else {
  console.log('[patch-whisper-rn] build.gradle 已是补丁后状态，无需修改');
}

// 4) RN 0.85 默认新架构（bridgeless）+ 旧模块 interop：
//    运行时 TurboModuleInteropUtils 反射解析 @ReactMethod 模块，要求 getConstants()
//    的返回类型「正好是 java.util.Map」，而 whisper.rn 返回 HashMap →
//    「Exception in HostObject::get for prop 'RNWhisper': getConstants must return a Map」
//    直接 FATAL。把返回类型改成 Map（内部仍 new HashMap<>()）。
const moduleFiles = [
  path.join(root, 'node_modules/whisper.rn/android/src/oldarch/java/com/rnwhisper/RNWhisperModule.java'),
  path.join(root, 'node_modules/whisper.rn/android/src/newarch/java/com/rnwhisper/RNWhisperModule.java'),
];
for (const moduleFile of moduleFiles) {
  if (!fs.existsSync(moduleFile)) {
    continue;
  }
  let moduleSource = fs.readFileSync(moduleFile, 'utf8');
  const moduleOriginal = moduleSource;
  moduleSource = moduleSource.replace(
    'public HashMap<String, Object> getConstants()',
    'public Map<String, Object> getConstants()',
  );
  if (moduleSource.includes('import java.util.HashMap;') && !moduleSource.includes('import java.util.Map;')) {
    moduleSource = moduleSource.replace(
      'import java.util.HashMap;',
      'import java.util.HashMap;\nimport java.util.Map;',
    );
  }
  if (moduleSource !== moduleOriginal) {
    fs.writeFileSync(moduleFile, moduleSource, 'utf8');
    console.log('[patch-whisper-rn] 已把 getConstants 返回类型改成 Map：', path.basename(moduleFile));
  } else {
    console.log('[patch-whisper-rn] getConstants 已符合 interop 要求：', path.basename(moduleFile));
  }
}

const pkgFile = path.join(root, 'node_modules/whisper.rn/package.json');
if (fs.existsSync(pkgFile)) {
  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  if (pkg.codegenConfig) {
    delete pkg.codegenConfig;
    fs.writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
    console.log('[patch-whisper-rn] 已移除 package.json 的 codegenConfig（旧架构 codegen 目标不存在）');
  } else {
    console.log('[patch-whisper-rn] package.json 无 codegenConfig，无需修改');
  }
}
