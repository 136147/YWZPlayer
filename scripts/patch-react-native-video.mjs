#!/usr/bin/env node
/**
 * patch-react-native-video.mjs
 *
 * 「音色」以前用 android.media.audiofx.Equalizer（AudioFlinger 层 AudioEffect），
 * 只能挂到已经在播放的 AudioTrack 上，真机挂载/摘除必然爆音（2.10.40~2.10.48 试过
 * 六种时机都不行，原声不建 effect 就完全正常）。
 *
 * 现在音色改成 media3 AudioProcessor（com.ywzplayer.audio.ToneAudioProcessor），
 * 在 ExoPlayer 送去 AudioTrack 之前处理样本，不插拔 effect，因此没有爆音。
 * RNV 写死了 DefaultRenderersFactory 且没有钩子，所以这里把它替换成反射构造
 * App 的 ToneRenderersFactory；失败时回退原实现。幂等，升级 RNV 后需复查。
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MARKER = 'YWZ_TONE_RENDERERS_FACTORY';
const target = path.join(
  root, 'node_modules', 'react-native-video', 'android', 'src', 'main', 'java',
  'com', 'brentvatne', 'exoplayer', 'ReactExoplayerView.java',
);

const ORIGINAL = [
  '        DefaultRenderersFactory renderersFactory =',
  '                new DefaultRenderersFactory(getContext())',
  '                        .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_OFF)',
  '                        .setEnableDecoderFallback(true)',
  '                        .forceEnableMediaCodecAsynchronousQueueing();',
].join('\n');

const PATCHED = [
  `        // ${MARKER}: 音色改走进程内 AudioProcessor（android/app/.../audio/ToneRenderersFactory.kt）。`,
  '        // RNV 没有替换 renderers factory 的钩子，只能反射构造 App 自己的实现；',
  '        // 失败时回退原生 DefaultRenderersFactory——音色不生效，但播放一切正常。',
  '        DefaultRenderersFactory renderersFactory;',
  '        try {',
  '            renderersFactory = (DefaultRenderersFactory) Class',
  '                    .forName("com.ywzplayer.audio.ToneRenderersFactory")',
  '                    .getConstructor(android.content.Context.class)',
  '                    .newInstance(getContext());',
  '        } catch (Throwable toneError) {',
  `            android.util.Log.w("ReactExoplayerView", "${MARKER}: fallback to default renderers factory", toneError);`,
  '            renderersFactory = new DefaultRenderersFactory(getContext())',
  '                    .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_OFF)',
  '                    .setEnableDecoderFallback(true)',
  '                    .forceEnableMediaCodecAsynchronousQueueing();',
  '        }',
].join('\n');

if (!fs.existsSync(target)) {
  console.warn('[patch-rnv] react-native-video 未安装，跳过');
  process.exit(0);
}
const source = fs.readFileSync(target, 'utf8');
if (source.includes(MARKER)) {
  console.log('[patch-rnv] 已打过音色补丁，跳过');
  process.exit(0);
}
if (!source.includes(ORIGINAL)) {
  console.warn('[patch-rnv] 没找到 RNV 的 renderers factory 构造代码，跳过（升级 RNV 后需复查）');
  process.exit(0);
}
fs.writeFileSync(target, source.replace(ORIGINAL, PATCHED));
console.log('[patch-rnv] 已替换 RNV 的 renderers factory，音色改走进程内 AudioProcessor');
