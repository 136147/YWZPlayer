package com.ywzplayer;

import android.util.Log;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CodingErrorAction;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/**
 * 轻量标签读取器：ID3v1 / ID3v2.2-2.4 / FLAC Vorbis Comment。
 *
 * <p>MediaStore 对 GBK 编码的 ID3v1/ID3v2(latin1) 标签会显示成 "???"，
 * 因此扫描时优先使用这里解析出的标签；解析失败则回退 MediaStore 与文件名。
 */
final class TagReader {

  private static final String TAG = "YWZTag";

  private static final Charset UTF8 = Charset.forName("UTF-8");
  private static final Charset UTF16LE = Charset.forName("UTF-16LE");
  private static final Charset UTF16BE = Charset.forName("UTF-16BE");
  private static final Charset LATIN1 = Charset.forName("ISO-8859-1");
  private static final Charset GB18030 = Charset.forName("GB18030");

  private TagReader() {}

  static Map<String, String> readTags(File file) {
    if (file == null || !file.isFile()) {
      return Collections.emptyMap();
    }
    Map<String, String> tags = new HashMap<>();
    RandomAccessFile raf = null;
    try {
      raf = new RandomAccessFile(file, "r");
      long length = raf.length();
      if (length >= 10) {
        byte[] header = new byte[10];
        raf.seek(0);
        raf.readFully(header);
        String magic = new String(header, 0, 3, LATIN1);
        if ("ID3".equals(magic)) {
          readId3v2(raf, header, length, tags);
        } else if ("fLaC".equals(magic) && length > 4) {
          readFlac(raf, length, tags);
        }
      }
      if (length >= 128) {
        byte[] tag1 = new byte[128];
        raf.seek(length - 128);
        raf.readFully(tag1);
        readId3v1(tag1, tags);
      }
    } catch (Exception e) {
      Log.w(TAG, "readTags failed for " + file.getName() + ": " + e.getMessage());
    } finally {
      if (raf != null) {
        try {
          raf.close();
        } catch (IOException ignored) {
          // ignore
        }
      }
    }
    return tags;
  }

  // ---------------------------------------------------------------- ID3v2

  private static void readId3v2(RandomAccessFile raf, byte[] header, long fileLength,
                                Map<String, String> tags) throws IOException {
    int major = header[3] & 0xFF;
    int flags = header[5] & 0xFF;
    int size = ((header[6] & 0x7F) << 21) | ((header[7] & 0x7F) << 14)
        | ((header[8] & 0x7F) << 7) | (header[9] & 0x7F);
    if (size <= 0) {
      return;
    }
    int offset = 0;
    if (major == 2) {
      offset = (flags & 0x40) != 0 ? 6 : 0;
    } else if (major == 3 || major == 4) {
      offset = (flags & 0x40) != 0 ? 4 : 0;
    }
    int limit = (int) Math.min((long) size, 4L * 1024 * 1024);
    long start = 10L + offset;
    if (start + limit > fileLength) {
      limit = (int) Math.max(0, fileLength - start);
    }
    if (limit <= 0) {
      return;
    }
    byte[] body = new byte[limit];
    raf.seek(start);
    raf.readFully(body);
    if (major == 2) {
      parseFrames(body, tags, true, false);
    } else if (major == 3) {
      parseFrames(body, tags, false, false);
    } else if (major == 4) {
      parseFrames(body, tags, false, true);
    }
  }

  private static void parseFrames(byte[] body, Map<String, String> tags,
                                  boolean v22, boolean v24) {
    int pos = 0;
    while (pos + (v22 ? 6 : 10) <= body.length) {
      int frameIdLength = v22 ? 3 : 4;
      String frameId = new String(body, pos, frameIdLength, LATIN1);
      if (!isFrameId(frameId)) {
        break;
      }
      int frameSize;
      int header;
      if (v22) {
        frameSize = ((body[pos + 3] & 0xFF) << 16) | ((body[pos + 4] & 0xFF) << 8)
            | (body[pos + 5] & 0xFF);
        header = 6;
      } else if (v24) {
        frameSize = ((body[pos + 4] & 0x7F) << 21) | ((body[pos + 5] & 0x7F) << 14)
            | ((body[pos + 6] & 0x7F) << 7) | (body[pos + 7] & 0x7F);
        header = 10;
      } else {
        frameSize = ((body[pos + 4] & 0xFF) << 24) | ((body[pos + 5] & 0xFF) << 16)
            | ((body[pos + 6] & 0xFF) << 8) | (body[pos + 7] & 0xFF);
        header = 10;
      }
      pos += header;
      if (frameSize <= 0 || pos + frameSize > body.length) {
        break;
      }
      String key = mapFrameId(frameId);
      if (key != null && !tags.containsKey(key)) {
        String value = decodeText(body, pos, frameSize);
        putIfNotBlank(tags, key, value);
      }
      pos += frameSize;
    }
  }

  private static boolean isFrameId(String id) {
    if (id == null || id.length() < 3) {
      return false;
    }
    for (int i = 0; i < id.length(); i++) {
      char c = id.charAt(i);
      boolean ok = (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');
      if (!ok) {
        return false;
      }
    }
    return true;
  }

  private static String mapFrameId(String id) {
    switch (id) {
      case "TIT2":
      case "TT2":
        return "title";
      case "TPE1":
      case "TP1":
        return "artist";
      case "TALB":
      case "TAL":
        return "album";
      case "TYER":
      case "TYE":
        return "year";
      default:
        return null;
    }
  }

  /** 解析带编码字节的 ID3v2 文本帧。 */
  private static String decodeText(byte[] buf, int offset, int size) {
    if (size <= 1) {
      return null;
    }
    int encoding = buf[offset] & 0xFF;
    int start = offset + 1;
    int end = offset + size;
    byte[] data = new byte[end - start];
    System.arraycopy(buf, start, data, 0, data.length);
    switch (encoding) {
      case 1:
        return decodeUtf16WithBom(data);
      case 2:
        return trimNul(decodeStrict(data, UTF16BE) != null
            ? decodeStrict(data, UTF16BE)
            : new String(data, UTF16BE));
      case 3:
        return trimNul(decodeStrict(data, UTF8) != null
            ? decodeStrict(data, UTF8)
            : new String(data, UTF8));
      case 0:
      default:
        return decodeRaw(data);
    }
  }

  private static String decodeUtf16WithBom(byte[] data) {
    if (data.length >= 2) {
      int b0 = data[0] & 0xFF;
      int b1 = data[1] & 0xFF;
      if (b0 == 0xFF && b1 == 0xFE) {
        return trimNul(new String(data, 2, data.length - 2, UTF16LE));
      }
      if (b0 == 0xFE && b1 == 0xFF) {
        return trimNul(new String(data, 2, data.length - 2, UTF16BE));
      }
    }
    return trimNul(new String(data, UTF16LE));
  }

  /** 无 BOM 的窄字节文本：UTF-8 -> GB18030 -> Latin-1。 */
  private static String decodeRaw(byte[] data) {
    String utf8 = decodeStrict(data, UTF8);
    if (utf8 != null) {
      return trimNul(clean(utf8));
    }
    String gb = decodeStrict(data, GB18030);
    if (gb != null && containsCjk(gb)) {
      return trimNul(clean(gb));
    }
    return trimNul(clean(new String(data, LATIN1)));
  }

  private static String decodeStrict(byte[] data, Charset charset) {
    try {
      return charset.newDecoder()
          .onMalformedInput(CodingErrorAction.REPORT)
          .onUnmappableCharacter(CodingErrorAction.REPORT)
          .decode(ByteBuffer.wrap(data))
          .toString();
    } catch (CharacterCodingException e) {
      return null;
    }
  }

  // ---------------------------------------------------------------- ID3v1

  private static void readId3v1(byte[] tag, Map<String, String> tags) {
    if (tag.length < 128) {
      return;
    }
    if (!"TAG".equals(new String(tag, 0, 3, LATIN1))) {
      return;
    }
    putIfNotBlank(tags, "title", readFixed(tag, 3, 30));
    putIfNotBlank(tags, "artist", readFixed(tag, 33, 30));
    putIfNotBlank(tags, "album", readFixed(tag, 63, 30));
    String year = readFixed(tag, 93, 4);
    if (year != null && year.matches("\\d{4}")) {
      putIfNotBlank(tags, "year", year);
    }
  }

  private static String readFixed(byte[] buf, int offset, int length) {
    int end = offset + length;
    while (end > offset && buf[end - 1] == 0) {
      end--;
    }
    if (end <= offset) {
      return null;
    }
    byte[] data = new byte[end - offset];
    System.arraycopy(buf, offset, data, 0, data.length);
    return decodeRaw(data);
  }

  // ---------------------------------------------------------------- FLAC

  private static void readFlac(RandomAccessFile raf, long fileLength,
                               Map<String, String> tags) throws IOException {
    long pos = 4;
    for (int i = 0; i < 16 && pos + 4 <= fileLength; i++) {
      raf.seek(pos);
      byte[] head = new byte[4];
      raf.readFully(head);
      boolean last = (head[0] & 0x80) != 0;
      int type = head[0] & 0x7F;
      int size = ((head[1] & 0xFF) << 16) | ((head[2] & 0xFF) << 8) | (head[3] & 0xFF);
      long dataStart = pos + 4;
      if (dataStart + size > fileLength) {
        break;
      }
      if (type == 4 /* VORBIS_COMMENT */) {
        int limit = (int) Math.min(size, 1024 * 1024);
        byte[] body = new byte[limit];
        raf.seek(dataStart);
        raf.readFully(body);
        parseVorbisComment(body, tags);
        return;
      }
      if (last) {
        return;
      }
      pos = dataStart + size;
    }
  }

  private static void parseVorbisComment(byte[] body, Map<String, String> tags) {
    int pos = 0;
    if (pos + 4 > body.length) {
      return;
    }
    int vendorLength = (int) readUInt32LE(body, pos);
    pos += 4 + vendorLength;
    if (pos + 4 > body.length) {
      return;
    }
    long count = readUInt32LE(body, pos);
    pos += 4;
    for (long i = 0; i < count && pos + 4 <= body.length; i++) {
      int length = (int) readUInt32LE(body, pos);
      pos += 4;
      if (length <= 0 || pos + length > body.length) {
        break;
      }
      String entry = new String(body, pos, length, UTF8);
      pos += length;
      int eq = entry.indexOf('=');
      if (eq <= 0) {
        continue;
      }
      String key = mapVorbisKey(entry.substring(0, eq));
      if (key != null && !tags.containsKey(key)) {
        putIfNotBlank(tags, key, entry.substring(eq + 1));
      }
    }
  }

  private static String mapVorbisKey(String key) {
    switch (key.toLowerCase()) {
      case "title":
        return "title";
      case "artist":
        return "artist";
      case "album":
        return "album";
      case "date":
      case "year":
        return "year";
      default:
        return null;
    }
  }

  private static long readUInt32LE(byte[] buf, int offset) {
    return ((long) (buf[offset] & 0xFF))
        | ((long) (buf[offset + 1] & 0xFF) << 8)
        | ((long) (buf[offset + 2] & 0xFF) << 16)
        | ((long) (buf[offset + 3] & 0xFF) << 24);
  }

  // ---------------------------------------------------------------- utils

  private static boolean containsCjk(String value) {
    for (int i = 0; i < value.length(); i++) {
      if (value.charAt(i) >= 0x4E00 && value.charAt(i) <= 0x9FFF) {
        return true;
      }
    }
    return false;
  }

  private static String clean(String value) {
    StringBuilder sb = new StringBuilder(value.length());
    for (int i = 0; i < value.length(); i++) {
      char c = value.charAt(i);
      if (c == '\u0000' || c == '\uFFFD') {
        continue;
      }
      if (c < 0x20) {
        if (sb.length() == 0 || sb.charAt(sb.length() - 1) != ' ') {
          sb.append(' ');
        }
        continue;
      }
      sb.append(c);
    }
    return sb.toString().trim();
  }

  private static String trimNul(String value) {
    return value == null ? null : value.replace("\u0000", "").trim();
  }

  private static void putIfNotBlank(Map<String, String> tags, String key, String value) {
    if (value == null) {
      return;
    }
    String trimmed = value.trim();
    if (trimmed.isEmpty() || trimmed.replace("?", "").isEmpty()) {
      return;
    }
    if (!tags.containsKey(key)) {
      tags.put(key, trimmed);
    }
  }
}
