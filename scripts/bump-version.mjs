#!/usr/bin/env node
// 版本规则：每次改动后把版本号加 1，从最后一位开始进位；
// 某一位到 10 时进位到前一位（例：1.0.10 → 1.1.0），versionCode 同步 +1。
// 用法：npm run version:bump（或 node scripts/bump-version.mjs）
import {readFileSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const gradlePath = resolve(root, 'android/app/build.gradle');
const pkgPath = resolve(root, 'package.json');

const MAX_DIGIT = 10;

function bumpVersion(version) {
  const parts = version.split('.').map(Number);
  let index = parts.length - 1;
  for (;;) {
    parts[index] += 1;
    if (parts[index] <= MAX_DIGIT || index === 0) {
      break;
    }
    parts[index] = 0;
    index -= 1;
  }
  return parts.join('.');
}

const gradle = readFileSync(gradlePath, 'utf8');
const versionNameMatch = gradle.match(/versionName\s+"([^"]+)"/);
const versionCodeMatch = gradle.match(/versionCode\s+(\d+)/);
if (!versionNameMatch || !versionCodeMatch) {
  console.error('无法在 android/app/build.gradle 中找到 versionName/versionCode');
  process.exit(1);
}

const currentVersion = versionNameMatch[1];
const currentCode = Number(versionCodeMatch[1]);
const nextVersion = bumpVersion(currentVersion);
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
