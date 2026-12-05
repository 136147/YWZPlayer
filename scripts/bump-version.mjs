#!/usr/bin/env node
// 版本规则：每次改动后把版本号加 1，从最后一位开始进位。
// - 末位（patch）范围 0~999（三位数），到 1000 时归零并进位到中间位；
// - 中间位（minor）范围 0~999，到 1000 时归零并进位到主版本位。
// 例：2.10.999 → 2.11.0；2.999.999 → 3.0.0。
// versionCode 每次同步 +1，始终单调递增（Android 升级判断只认它）。
// 用法：npm run version:bump（或 node scripts/bump-version.mjs）
import {readFileSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const gradlePath = resolve(root, 'android/app/build.gradle');
const pkgPath = resolve(root, 'package.json');

/** patch / minor 各自最多 999（三位数），再往前进位 */
export const MAX_MINOR = 999;
export const MAX_PATCH = 999;

/** 版本号 +1：末位 0~999、中间位 0~999，满 999 进位 */
export function bumpVersion(version) {
  const parts = version.split('.').map(Number);
  if (parts.length !== 3 || parts.some(n => !Number.isInteger(n) || n < 0)) {
    throw new Error(`版本号格式不合法（需要 x.y.z）：${version}`);
  }
  parts[2] += 1;
  if (parts[2] > MAX_PATCH) {
    parts[2] = 0;
    parts[1] += 1;
  }
  if (parts[1] > MAX_MINOR) {
    parts[1] = 0;
    parts[0] += 1;
  }
  return parts.join('.');
}

function main() {
  const gradle = readFileSync(gradlePath, 'utf8');
  const versionNameMatch = gradle.match(/versionName\s+"([^"]+)"/);
  const versionCodeMatch = gradle.match(/versionCode\s+(\d+)/);
  if (!versionNameMatch || !versionCodeMatch) {
    console.error('无法在 android/app/build.gradle 中找到 versionName/versionCode');
    process.exit(1);
  }

  const currentVersion = versionNameMatch[1];
  const currentCode = Number(versionCodeMatch[1]);
  let nextVersion;
  try {
    nextVersion = bumpVersion(currentVersion);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const nextCode = currentCode + 1;

  const updatedGradle = gradle
    .replace(/versionCode\s+\d+/, `versionCode ${nextCode}`)
    .replace(/versionName\s+"[^"]+"/, `versionName "${nextVersion}"`);
  writeFileSync(gradlePath, updatedGradle, 'utf8');

  try {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    pkg.version = nextVersion;
    writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
  } catch {
    // package.json 不可写时忽略，只保证安装包版本正确
  }

  console.log(`版本：${currentVersion} (${currentCode}) → ${nextVersion} (${nextCode})`);
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main();
}
