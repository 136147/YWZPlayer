package com.ywzplayer

import androidx.media3.exoplayer.ExoPlayer
import com.brentvatne.exoplayer.RNVExoplayerPlugin

/**
 * react-native-video 插件：每次 ExoPlayer 实例创建/销毁时通知 [AudioFx]。
 *
 * <p>音色（均衡器）必须挂在播放器实际使用的 AudioTrack 会话上，
 * 只有拿到 ExoPlayer 实例才拿得到/设得到这个会话 ID。
 */
class AudioFxVideoPlugin : RNVExoplayerPlugin {

    override fun onInstanceCreated(id: String, player: ExoPlayer) {
        AudioFx.bindPlayer(player)
    }

    override fun onInstanceRemoved(id: String, player: ExoPlayer) {
        AudioFx.unbindPlayer()
    }
}
