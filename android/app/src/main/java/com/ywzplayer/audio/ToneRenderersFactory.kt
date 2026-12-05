package com.ywzplayer.audio

import android.content.Context
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink

/**
 * 给 react-native-video 的 ExoPlayer 换上「带音色处理器」的 audio sink。
 *
 * RNV 在 ReactExoplayerView 里写死了 `new DefaultRenderersFactory(getContext())`，
 * 没有插件钩子能换掉它，所以由 scripts/patch-react-native-video.mjs 把那一行替换成
 * 反射构造本类（本类在 app module，RNV 模块编译期看不到 app 的包名）。
 * 反射失败时补丁里有回退，音色不生效但不影响播放。
 */
class ToneRenderersFactory(context: Context) : DefaultRenderersFactory(context) {

    init {
        // 与 RNV 原来的配置保持一致，只额外塞 processor，避免改变解码行为。
        setExtensionRendererMode(EXTENSION_RENDERER_MODE_OFF)
        setEnableDecoderFallback(true)
        forceEnableMediaCodecAsynchronousQueueing()
        ToneAudioProcessor.attachContext(context)
    }

    override fun buildAudioSink(
        context: Context,
        enableFloatOutput: Boolean,
        enableAudioTrackPlaybackParams: Boolean
    ): AudioSink = DefaultAudioSink.Builder(context)
        .setEnableFloatOutput(enableFloatOutput)
        .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
        .setAudioProcessors(arrayOf<AudioProcessor>(ToneAudioProcessor))
        .build()
}
