package com.ywzplayer;

import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;

import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.ShortBuffer;
import java.util.Arrays;

/**
 * 音频转码器：把任意可解码音频转成 whisper 需要的 16kHz / 单声道 / 16bit WAV。
 *
 * 流程：MediaExtractor 取音轨 -> MediaCodec 解码成 PCM（16bit 或 float）
 *      -> 立体声下混单声道（同时就是「中置提取」，人声一般在中置）
 *      -> 线性插值重采样到 16kHz -> 可选 120Hz 高通压掉低频伴奏 -> 写 WAV。
 *
 * 说明：真正的「人声分离」（Demucs/MDX）需要 ONNX 模型和 onnxruntime，
 * 当前打包环境离线、模型也不在本地，所以 MVP 用「中置提取 + 高通」近似增强，
 * 后续接入分离模型时只要换掉 enhance 这一段即可。
 */
public final class AudioTranscoder {

    private AudioTranscoder() {
    }

    public static final class Result {
        public final String path;
        public final int sampleRate;
        public final long durationMs;
        public final long samples;

        Result(String path, int sampleRate, long samples) {
            this.path = path;
            this.sampleRate = sampleRate;
            this.samples = samples;
            this.durationMs = sampleRate > 0 ? (samples * 1000L) / sampleRate : 0;
        }
    }

    private static final int TARGET_SAMPLE_RATE = 16000;
    private static final long DECODE_TIMEOUT_US = 10_000;

    public static Result decodeToWav(String inputPath, String outputPath, boolean vocalEnhance)
            throws IOException {
        MediaExtractor extractor = new MediaExtractor();
        MediaCodec codec = null;
        try {
            extractor.setDataSource(inputPath);
            int trackIndex = selectAudioTrack(extractor);
            if (trackIndex < 0) {
                throw new IOException("no audio track: " + inputPath);
            }
            extractor.selectTrack(trackIndex);
            MediaFormat format = extractor.getTrackFormat(trackIndex);
            String mime = format.getString(MediaFormat.KEY_MIME);
            if (mime == null) {
                throw new IOException("missing mime for track " + trackIndex);
            }
            int channelCount = getInt(format, MediaFormat.KEY_CHANNEL_COUNT, 2);
            boolean floatPcm = getInt(format, MediaFormat.KEY_PCM_ENCODING, 0)
                    == AudioFormat.ENCODING_PCM_FLOAT;

            codec = MediaCodec.createDecoderByType(mime);
            codec.configure(format, null, null, 0);
            codec.start();

            ShortArrayBuilder mono = new ShortArrayBuilder(1 << 20);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            boolean inputDone = false;
            while (true) {
                if (!inputDone) {
                    int inIndex = codec.dequeueInputBuffer(DECODE_TIMEOUT_US);
                    if (inIndex >= 0) {
                        ByteBuffer inBuffer = codec.getInputBuffer(inIndex);
                        if (inBuffer == null) {
                            throw new IOException("decoder input buffer is null");
                        }
                        int size = inBuffer == null ? -1 : extractor.readSampleData(inBuffer, 0);
                        if (size < 0) {
                            codec.queueInputBuffer(inIndex, 0, 0, 0,
                                    MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            codec.queueInputBuffer(inIndex, 0, size,
                                    extractor.getSampleTime(), 0);
                            extractor.advance();
                        }
                    }
                }

                int outIndex = codec.dequeueOutputBuffer(info, DECODE_TIMEOUT_US);
                if (outIndex == MediaCodec.INFO_TRY_AGAIN_LATER) {
                    continue;
                }
                if (outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat changed = codec.getOutputFormat();
                    channelCount = getInt(changed, MediaFormat.KEY_CHANNEL_COUNT, channelCount);
                    floatPcm = getInt(changed, MediaFormat.KEY_PCM_ENCODING, 0)
                            == AudioFormat.ENCODING_PCM_FLOAT;
                    continue;
                }
                if (outIndex < 0) {
                    continue;
                }
                if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                    codec.releaseOutputBuffer(outIndex, false);
                    break;
                }
                ByteBuffer outBuffer = codec.getOutputBuffer(outIndex);
                if (outBuffer != null && info.size > 0) {
                    outBuffer.position(info.offset);
                    outBuffer.limit(info.offset + info.size);
                    appendPcm(mono, outBuffer, channelCount, floatPcm);
                }
                codec.releaseOutputBuffer(outIndex, false);
            }

            if (mono.size == 0) {
                throw new IOException("decoded no audio samples: " + inputPath);
            }
            int srcRate = getInt(format, MediaFormat.KEY_SAMPLE_RATE, 44100);
            if (srcRate <= 0) {
                srcRate = 44100;
            }
            short[] monoPcm = mono.toArray();
            short[] resampled = resample(monoPcm, srcRate, TARGET_SAMPLE_RATE);
            if (vocalEnhance) {
                highPassInPlace(resampled, TARGET_SAMPLE_RATE, 120f);
            }
            writeWav(outputPath, resampled, TARGET_SAMPLE_RATE, 1);
            return new Result(outputPath, TARGET_SAMPLE_RATE, resampled.length);
        } finally {
            try {
                if (codec != null) {
                    codec.stop();
                    codec.release();
                }
            } catch (Exception ignored) {
            }
            extractor.release();
        }
    }

    private static int selectAudioTrack(MediaExtractor extractor) {
        int count = extractor.getTrackCount();
        for (int i = 0; i < count; i++) {
            MediaFormat format = extractor.getTrackFormat(i);
            String mime = format.getString(MediaFormat.KEY_MIME);
            if (mime != null && mime.startsWith("audio/")) {
                return i;
            }
        }
        return -1;
    }

    private static int getInt(MediaFormat format, String key, int fallback) {
        try {
            return format.containsKey(key) ? format.getInteger(key) : fallback;
        } catch (Exception e) {
            return fallback;
        }
    }

    /** 解码输出 -> 单声道 PCM（多声道取平均 = 中置提取） */
    private static void appendPcm(ShortArrayBuilder mono, ByteBuffer buffer,
                                  int channelCount, boolean floatPcm) {
        int channels = Math.max(1, channelCount);
        if (floatPcm) {
            FloatBuffer floats = buffer.order(ByteOrder.nativeOrder()).asFloatBuffer();
            int frames = floats.remaining() / channels;
            for (int frame = 0; frame < frames; frame++) {
                float sum = 0f;
                for (int ch = 0; ch < channels; ch++) {
                    sum += floats.get(frame * channels + ch);
                }
                float value = sum / channels;
                mono.add((short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, value * 32767f)));
            }
            return;
        }
        ShortBuffer shorts = buffer.order(ByteOrder.nativeOrder()).asShortBuffer();
        int frames = shorts.remaining() / channels;
        for (int frame = 0; frame < frames; frame++) {
            int sum = 0;
            for (int ch = 0; ch < channels; ch++) {
                sum += shorts.get(frame * channels + ch);
            }
            mono.add((short) (sum / channels));
        }
    }

    /** 线性插值重采样 */
    private static short[] resample(short[] input, int srcRate, int dstRate) {
        if (srcRate == dstRate || input.length == 0) {
            return input;
        }
        double step = (double) srcRate / (double) dstRate;
        int outLength = (int) Math.floor(input.length / step);
        short[] output = new short[Math.max(1, outLength)];
        for (int i = 0; i < output.length; i++) {
            double position = i * step;
            int index = (int) position;
            double fraction = position - index;
            int a = input[Math.min(index, input.length - 1)];
            int b = input[Math.min(index + 1, input.length - 1)];
            output[i] = (short) Math.round(a + (b - a) * fraction);
        }
        return output;
    }

    /** 一阶高通（12dB/oct 近似），人声基频以上保留、低频伴奏能量压掉 */
    private static void highPassInPlace(short[] samples, int sampleRate, float cutoffHz) {
        double alpha = Math.exp(-2.0 * Math.PI * cutoffHz / sampleRate);
        double previousInput = 0;
        double previousOutput = 0;
        for (int i = 0; i < samples.length; i++) {
            double input = samples[i];
            double output = alpha * (previousOutput + input - previousInput);
            previousInput = input;
            previousOutput = output;
            samples[i] = (short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, Math.round(output)));
        }
    }

    private static void writeWav(String path, short[] samples, int sampleRate, int channels)
            throws IOException {
        int dataBytes = samples.length * 2;
        ByteBuffer header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
        header.put(new byte[]{'R', 'I', 'F', 'F'});
        header.putInt(36 + dataBytes);
        header.put(new byte[]{'W', 'A', 'V', 'E'});
        header.put(new byte[]{'f', 'm', 't', ' '});
        header.putInt(16);
        header.putShort((short) 1); // PCM
        header.putShort((short) channels);
        header.putInt(sampleRate);
        header.putInt(sampleRate * channels * 2);
        header.putShort((short) (channels * 2));
        header.putShort((short) 16);
        header.put(new byte[]{'d', 'a', 't', 'a'});
        header.putInt(dataBytes);

        ByteBuffer pcm = ByteBuffer.allocate(Math.max(2, Math.min(dataBytes, 65536)))
                .order(ByteOrder.LITTLE_ENDIAN);
        try (FileOutputStream out = new FileOutputStream(path)) {
            out.write(header.array());
            pcm.clear();
            for (short sample : samples) {
                if (pcm.remaining() < 2) {
                    out.write(pcm.array(), 0, pcm.position());
                    pcm.clear();
                }
                pcm.putShort(sample);
            }
            if (pcm.position() > 0) {
                out.write(pcm.array(), 0, pcm.position());
            }
        }
    }

    /** 可增长的 short 数组（避免 Integer.MAX 限制和装箱） */
    private static final class ShortArrayBuilder {
        private short[] data;
        private int size;

        ShortArrayBuilder(int initial) {
            this.data = new short[Math.max(16, initial)];
        }

        void add(short value) {
            if (size == data.length) {
                data = Arrays.copyOf(data, data.length + (data.length >> 1) + 16);
            }
            data[size++] = value;
        }

        short[] toArray() {
            return Arrays.copyOf(data, size);
        }
    }
}
