import type {LyricLine} from '../src/types';
import {
  createYwzLyricsDocument,
  DEFAULT_LRC_LINE_MS,
  findActiveSegmentIndex,
  formatLrcTimeTag,
  isYwzLyricsPath,
  lrcToYwzDocument,
  lyricLinesToYwzDocument,
  MIN_LINE_MS,
  normalizeYwzLines,
  parseYwzLyricsDocument,
  segmentTextSeparator,
  serializeYwzLyricsDocument,
  splitLineIntoSegments,
  splitLyricLineText,
  YWZ_LYRICS_EXTENSION,
  YWZ_LYRICS_FORMAT,
  YWZ_LYRICS_VERSION,
  ywzDocumentDurationMs,
  ywzDocumentToLrc,
  ywzDocumentToLyricLines,
} from '../src/utils/ywzlrc';
import type {YwzLyricLine, YwzLyricsDocument} from '../src/utils/ywzlrc';

const SAMPLE_DOC: YwzLyricsDocument = {
  format: YWZ_LYRICS_FORMAT,
  version: YWZ_LYRICS_VERSION,
  title: '测试歌',
  artist: '测试人',
  offsetMs: 0,
  lines: [
    {startMs: 1000, endMs: 3000, text: '第一句'},
    {
      startMs: 3500,
      endMs: 6000,
      text: '第二 句',
      segments: [
        {startMs: 3500, endMs: 4600, text: '第二'},
        {startMs: 4700, endMs: 6000, text: '句'},
      ],
    },
  ],
};

describe('常量与路径判定', () => {
  it('格式常量与最短句长', () => {
    expect(YWZ_LYRICS_EXTENSION).toBe('.ywzlrc');
    expect(YWZ_LYRICS_FORMAT).toBe('ywzlrc');
    expect(YWZ_LYRICS_VERSION).toBe(1);
    expect(MIN_LINE_MS).toBe(200);
    expect(DEFAULT_LRC_LINE_MS).toBe(5000);
  });

  it('isYwzLyricsPath 大小写不敏感', () => {
    expect(isYwzLyricsPath('/a/b/歌.YWZ LRC'.replace(' ', ''))).toBe(true);
    expect(isYwzLyricsPath('/a/b/歌.ywzLrc')).toBe(true);
    expect(isYwzLyricsPath('/a/b/歌.lrc')).toBe(false);
  });

  it('isYwzLyricsPath 空值返回 false', () => {
    expect(isYwzLyricsPath(undefined)).toBe(false);
    expect(isYwzLyricsPath(null)).toBe(false);
    expect(isYwzLyricsPath('')).toBe(false);
  });
});

describe('splitLyricLineText', () => {
  it('按半角/全角空格拆分并丢空段', () => {
    expect(splitLyricLineText('第一 第二')).toEqual(['第一', '第二']);
    expect(splitLyricLineText('第一\u3000第二')).toEqual(['第一', '第二']);
    expect(splitLyricLineText('  多  个   空格  ')).toEqual(['多', '个', '空格']);
  });

  it('空文本返回空数组', () => {
    expect(splitLyricLineText('')).toEqual([]);
    expect(splitLyricLineText('   ')).toEqual([]);
  });
});

describe('splitLineIntoSegments', () => {
  it('单段不拆（返回空数组）', () => {
    expect(splitLineIntoSegments('只有一句', 0, 2000)).toEqual([]);
    expect(splitLineIntoSegments('', 0, 2000)).toEqual([]);
  });

  it('两段按字数比例分配，并扣掉段间停顿', () => {
    // 总时长 2000，停顿 100 → 可用 1900，两段各 2 字 → 各 950
    expect(splitLineIntoSegments('第一 第二', 1000, 3000, 100)).toEqual([
      {startMs: 1000, endMs: 1950, text: '第一'},
      {startMs: 2050, endMs: 3000, text: '第二'},
    ]);
  });

  it('字数不等时按时长加权，最后一段收在句尾', () => {
    const segments = splitLineIntoSegments('一二 三四五六', 0, 4000);
    expect(segments).toHaveLength(2);
    expect(segments[0]).toEqual({startMs: 0, endMs: 1333, text: '一二'});
    expect(segments[1]).toEqual({startMs: 1333, endMs: 4000, text: '三四五六'});
  });

  it('起点夹到 0，时长不足时按最短句长补', () => {
    expect(splitLineIntoSegments('a b', -100, 200)).toEqual([
      {startMs: 0, endMs: 100, text: 'a'},
      {startMs: 100, endMs: 200, text: 'b'},
    ]);
    const padded = splitLineIntoSegments('a b', 1000, 1000);
    expect(padded[padded.length - 1].endMs).toBe(1000 + MIN_LINE_MS);
  });

  it('停顿过大时可用时长退回最短句长，且每段至少 60ms', () => {
    const segments = splitLineIntoSegments('a b c', 0, 300, 200);
    expect(segments.map(segment => segment.text)).toEqual(['a', 'b', 'c']);
    expect(segments[0]).toEqual({startMs: 0, endMs: 67, text: 'a'});
    for (let i = 1; i < segments.length; i += 1) {
      expect(segments[i].startMs).toBeGreaterThan(segments[i - 1].startMs);
    }
    for (const segment of segments) {
      expect(segment.endMs).toBeGreaterThanOrEqual(segment.startMs + 60);
    }
  });
});

describe('normalizeYwzLines', () => {
  it('按开始时间排序并取整', () => {
    const lines = normalizeYwzLines([
      {startMs: 2000.6, endMs: 3000, text: '后'},
      {startMs: 1000.4, endMs: 1900, text: '前'},
    ]);
    expect(lines.map(line => line.text)).toEqual(['前', '后']);
    expect(lines.map(line => line.startMs)).toEqual([1000, 2001]);
  });

  it('结束时间缺失补默认句长，过短补最短句长', () => {
    const [missing, short] = normalizeYwzLines([
      {startMs: 1000, endMs: Number.NaN, text: '缺'},
      {startMs: 1000, endMs: 1050, text: '短'},
    ]);
    expect(missing.endMs).toBe(1000 + DEFAULT_LRC_LINE_MS);
    expect(short.endMs).toBe(1000 + MIN_LINE_MS);
  });

  it('负起点夹到 0，text 缺失补空串', () => {
    const lines = normalizeYwzLines([
      {startMs: -500, endMs: 1000, text: '负'},
      {startMs: 0, endMs: 1000} as YwzLyricLine,
    ]);
    expect(lines[0].startMs).toBe(0);
    expect(lines[1].text).toBe('');
  });

  it('中段做校验、排序，只有一段时会丢弃', () => {
    const [line] = normalizeYwzLines([
      {
        startMs: 0,
        endMs: 1000,
        text: '带中段',
        segments: [
          {startMs: 600, endMs: 5000, text: 'y'},
          {startMs: -100, endMs: 500, text: ' x '},
        ],
      },
    ]);
    expect(line.segments).toEqual([
      {startMs: 0, endMs: 500, text: 'x'},
      {startMs: 600, endMs: 1000, text: 'y'},
    ]);

    const [single] = normalizeYwzLines([
      {startMs: 0, endMs: 1000, text: '只有一段', segments: [{startMs: 0, endMs: 1000, text: 'a'}]},
    ]);
    expect(single.segments).toBeUndefined();
  });

  it('非法中段（空文本/非对象）被过滤', () => {
    const [line] = normalizeYwzLines([
      {
        startMs: 0,
        endMs: 1000,
        text: 'x',
        segments: [
          {startMs: 0, endMs: 500, text: 'ok'},
          {startMs: 500, endMs: 800, text: '   '},
          null,
          'not-object',
        ] as unknown as YwzLyricLine['segments'],
      },
    ]);
    expect(line.segments).toBeUndefined();
  });

  it('segments 不是数组时忽略', () => {
    const [line] = normalizeYwzLines([
      {startMs: 0, endMs: 1000, text: 'x', segments: 'oops' as unknown as YwzLyricLine['segments']},
    ]);
    expect(line.segments).toBeUndefined();
  });
});

describe('createYwzLyricsDocument', () => {
  it('填充格式头与时间戳，并规范化行', () => {
    const doc = createYwzLyricsDocument({title: 't', artist: 'a'}, [
      {startMs: 500, endMs: 1000, text: '一句'},
    ]);
    expect(doc.format).toBe(YWZ_LYRICS_FORMAT);
    expect(doc.version).toBe(YWZ_LYRICS_VERSION);
    expect(doc.title).toBe('t');
    expect(doc.artist).toBe('a');
    expect(doc.offsetMs).toBe(0);
    expect(typeof doc.createdAt).toBe('number');
    expect(typeof doc.updatedAt).toBe('number');
    expect(doc.lines).toHaveLength(1);
  });

  it('无参数时给出空文档', () => {
    const doc = createYwzLyricsDocument();
    expect(doc.lines).toEqual([]);
    expect(doc.title).toBeUndefined();
    expect(doc.artist).toBeUndefined();
  });
});

describe('parseYwzLyricsDocument', () => {
  it('空内容 / 非法 JSON / 非对象 / 非 ywzlrc 返回 null', () => {
    expect(parseYwzLyricsDocument('')).toBeNull();
    expect(parseYwzLyricsDocument('   ')).toBeNull();
    expect(parseYwzLyricsDocument('{oops')).toBeNull();
    expect(parseYwzLyricsDocument('null')).toBeNull();
    expect(parseYwzLyricsDocument('123')).toBeNull();
    expect(parseYwzLyricsDocument('[]')).toBeNull();
    expect(parseYwzLyricsDocument('{"format":"lrc","lines":[]}')).toBeNull();
  });

  it('没有 lines 字段返回 null', () => {
    expect(parseYwzLyricsDocument('{"format":"ywzlrc"}')).toBeNull();
    expect(parseYwzLyricsDocument('{"format":"ywzlrc","lines":{}}')).toBeNull();
  });

  it('解析完整文档并按开始时间排序', () => {
    const doc = parseYwzLyricsDocument(
      JSON.stringify({
        format: 'ywzlrc',
        version: 2,
        title: 't',
        artist: 'a',
        offsetMs: 120,
        createdAt: 111,
        updatedAt: 222,
        lines: [
          {startMs: 5000, endMs: 9000, text: '后'},
          {
            startMs: 2000,
            endMs: 4000,
            text: '前',
            segments: [
              {startMs: 2000, endMs: 2800, text: '前甲'},
              {startMs: 2900, endMs: 3900, text: '前乙'},
            ],
          },
        ],
      }),
    );
    expect(doc).not.toBeNull();
    const parsed = doc as YwzLyricsDocument;
    expect(parsed.version).toBe(2);
    expect(parsed.title).toBe('t');
    expect(parsed.artist).toBe('a');
    expect(parsed.offsetMs).toBe(120);
    expect(parsed.createdAt).toBe(111);
    expect(parsed.updatedAt).toBe(222);
    expect(parsed.lines.map(line => line.text)).toEqual(['前', '后']);
    expect(parsed.lines[0].segments).toEqual([
      {startMs: 2000, endMs: 2800, text: '前甲'},
      {startMs: 2900, endMs: 3900, text: '前乙'},
    ]);
  });

  it('format 缺省也接受，脏字段回退默认值，非法行被跳过', () => {
    const doc = parseYwzLyricsDocument(
      JSON.stringify({
        version: 'x',
        title: 5,
        artist: null,
        offsetMs: 'nope',
        createdAt: '5',
        updatedAt: null,
        lines: [null, 'junk', {}, {startMs: 100, endMs: 300, text: 'x'}],
      }),
    );
    const parsed = doc as YwzLyricsDocument;
    expect(parsed).not.toBeNull();
    expect(parsed.version).toBe(YWZ_LYRICS_VERSION);
    expect(parsed.title).toBeUndefined();
    expect(parsed.artist).toBeUndefined();
    expect(parsed.offsetMs).toBe(0);
    expect(parsed.createdAt).toBeUndefined();
    expect(parsed.updatedAt).toBeUndefined();
    expect(parsed.lines).toHaveLength(2);
    expect(parsed.lines[0]).toEqual({startMs: 0, endMs: MIN_LINE_MS, text: ''});
    expect(parsed.lines[1]).toEqual({startMs: 100, endMs: 300, text: 'x'});
  });

  it('raw segments 原样带入（非数组则 undefined），再经规范化', () => {
    const doc = parseYwzLyricsDocument(
      JSON.stringify({
        format: 'ywzlrc',
        lines: [
          {startMs: 0, endMs: 2000, text: 'a', segments: 'bad'},
          {startMs: 0, endMs: 2000, text: 'b'},
        ],
      }),
    );
    const parsed = doc as YwzLyricsDocument;
    expect(parsed.lines[0].segments).toBeUndefined();
    expect(parsed.lines[1].segments).toBeUndefined();
  });
});

describe('serializeYwzLyricsDocument', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('输出 2 空格缩进、末尾换行、可回读', () => {
    const text = serializeYwzLyricsDocument(SAMPLE_DOC);
    expect(text.endsWith('\n')).toBe(true);
    expect(text).toContain('\n  "format": "ywzlrc"');
    const parsed = parseYwzLyricsDocument(text) as YwzLyricsDocument;
    expect(parsed.title).toBe('测试歌');
    expect(parsed.artist).toBe('测试人');
    expect(parsed.offsetMs).toBe(0);
    expect(parsed.lines).toEqual(SAMPLE_DOC.lines);
  });

  it('updatedAt 缺失时取当前时间，行被规范化', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1700000000000);
    const text = serializeYwzLyricsDocument({
      format: YWZ_LYRICS_FORMAT,
      version: YWZ_LYRICS_VERSION,
      offsetMs: 0,
      lines: [{startMs: 1000, endMs: 1050, text: '短'}],
    });
    const parsed = JSON.parse(text) as YwzLyricsDocument;
    expect(parsed.updatedAt).toBe(1700000000000);
    expect(parsed.lines[0].endMs).toBe(1000 + MIN_LINE_MS);
  });
});

describe('ywzDocumentToLyricLines', () => {
  it('应用偏移，并保留多段中段', () => {
    const lines = ywzDocumentToLyricLines(SAMPLE_DOC, 100);
    expect(lines[0]).toEqual({timeMs: 1100, endMs: 3100, text: '第一句'});
    expect(lines[1].timeMs).toBe(3600);
    expect(lines[1].segments).toEqual([
      {startMs: 3600, endMs: 4700, text: '第二'},
      {startMs: 4800, endMs: 6100, text: '句'},
    ]);
  });

  it('负偏移同样生效，单段中段不带出', () => {
    const doc: YwzLyricsDocument = {
      ...SAMPLE_DOC,
      lines: [
        {startMs: 1000, endMs: 2000, text: 'x', segments: [{startMs: 1000, endMs: 2000, text: 'x'}]},
      ],
    };
    const [line] = ywzDocumentToLyricLines(doc, -200);
    expect(line.timeMs).toBe(800);
    expect(line.segments).toBeUndefined();
  });
});

describe('lyricLinesToYwzDocument', () => {
  it('缺 endMs 补默认句长，负时间夹到 0', () => {
    const lines: LyricLine[] = [
      {timeMs: -100, text: '负'},
      {timeMs: 1000, text: '缺结束'},
    ];
    const doc = lyricLinesToYwzDocument(lines, {title: 't'});
    expect(doc.lines[0].startMs).toBe(0);
    expect(doc.lines[1].endMs).toBe(1000 + DEFAULT_LRC_LINE_MS);
    expect(doc.title).toBe('t');
  });

  it('多段中段保留并夹到句内，单段丢弃', () => {
    const lines: LyricLine[] = [
      {
        timeMs: 1000,
        endMs: 4000,
        text: 'a b',
        segments: [
          {startMs: 500, endMs: 2500, text: 'a'},
          {startMs: 2600, endMs: 9000, text: 'b'},
        ],
      },
      {
        timeMs: 5000,
        endMs: 6000,
        text: 'c',
        segments: [{startMs: 5000, endMs: 6000, text: 'c'}],
      },
    ];
    const doc = lyricLinesToYwzDocument(lines);
    // 中段结束时间会被句尾夹住（normalizeYwzLines 负责）
    expect(doc.lines[0].segments).toEqual([
      {startMs: 1000, endMs: 2500, text: 'a'},
      {startMs: 2600, endMs: 4000, text: 'b'},
    ]);
    expect(doc.lines[1].segments).toBeUndefined();
  });
});

describe('lrcToYwzDocument', () => {
  const LRC = '[ti:歌]\n[00:01.00]甲\n[00:05.00]乙';

  it('结束时间取下一句起点，最后一句补默认句长', () => {
    const doc = lrcToYwzDocument(LRC, {artist: 'a'});
    expect(doc.artist).toBe('a');
    expect(doc.lines).toEqual([
      {startMs: 1000, endMs: 5000, text: '甲'},
      {startMs: 5000, endMs: 5000 + DEFAULT_LRC_LINE_MS, text: '乙'},
    ]);
  });

  it('提供总时长时最后一句收到总时长', () => {
    const doc = lrcToYwzDocument(LRC, {}, 7000);
    expect(doc.lines[1].endMs).toBe(7000);
  });

  it('下一句过近时补最短句长', () => {
    const doc = lrcToYwzDocument('[00:01.00]甲\n[00:01.05]乙');
    expect(doc.lines[0].endMs).toBe(1000 + MIN_LINE_MS);
  });

  it('空 LRC 得到空文档', () => {
    expect(lrcToYwzDocument('').lines).toEqual([]);
  });
});

describe('formatLrcTimeTag', () => {
  it('按 mm:ss.cc 补零', () => {
    expect(formatLrcTimeTag(0)).toBe('[00:00.00]');
    expect(formatLrcTimeTag(1500)).toBe('[00:01.50]');
    expect(formatLrcTimeTag(61123)).toBe('[01:01.12]');
  });

  it('四舍五入与负数夹 0', () => {
    expect(formatLrcTimeTag(999.6)).toBe('[00:01.00]');
    expect(formatLrcTimeTag(-500)).toBe('[00:00.00]');
  });
});

describe('ywzDocumentToLrc', () => {
  it('带标题/歌手/偏移时写头信息', () => {
    const lrc = ywzDocumentToLrc({...SAMPLE_DOC, offsetMs: 300});
    expect(lrc).toBe(
      '[ti:测试歌]\n[ar:测试人]\n[offset:300]\n[00:01.00]第一句\n[00:03.50]第二 句\n',
    );
  });

  it('无头信息时只输出正文', () => {
    const lrc = ywzDocumentToLrc({
      format: YWZ_LYRICS_FORMAT,
      version: YWZ_LYRICS_VERSION,
      offsetMs: 0,
      lines: [{startMs: 2000, endMs: 3000, text: '只有一句'}],
    });
    expect(lrc).toBe('[00:02.00]只有一句\n');
  });

  it('空文档只有换行', () => {
    expect(
      ywzDocumentToLrc({
        format: YWZ_LYRICS_FORMAT,
        version: YWZ_LYRICS_VERSION,
        offsetMs: 0,
        lines: [],
      }),
    ).toBe('\n');
  });
});

describe('ywzDocumentDurationMs', () => {
  it('取最后一句结束时间', () => {
    expect(ywzDocumentDurationMs(SAMPLE_DOC)).toBe(6000);
  });

  it('空文档为 0', () => {
    expect(
      ywzDocumentDurationMs({
        format: YWZ_LYRICS_FORMAT,
        version: YWZ_LYRICS_VERSION,
        offsetMs: 0,
        lines: [],
      }),
    ).toBe(0);
  });
});

describe('findActiveSegmentIndex', () => {
  const line: LyricLine = {
    timeMs: 0,
    text: 'a b',
    segments: [
      {startMs: 100, endMs: 200, text: 'a'},
      {startMs: 300, endMs: 400, text: 'b'},
    ],
  };

  it('无中段返回 -1', () => {
    expect(findActiveSegmentIndex({timeMs: 0, text: 'x'}, 500)).toBe(-1);
    expect(findActiveSegmentIndex({timeMs: 0, text: 'x', segments: []}, 500)).toBe(-1);
  });

  it('按起点定位当前中段', () => {
    expect(findActiveSegmentIndex(line, 0)).toBe(-1);
    expect(findActiveSegmentIndex(line, 100)).toBe(0);
    expect(findActiveSegmentIndex(line, 250)).toBe(0);
    expect(findActiveSegmentIndex(line, 300)).toBe(1);
    expect(findActiveSegmentIndex(line, 9999)).toBe(1);
  });
});

describe('segmentTextSeparator', () => {
  it('没有中段或只有一段时返回原文', () => {
    expect(segmentTextSeparator({timeMs: 0, text: '原文'})).toBe('原文');
    expect(
      segmentTextSeparator({timeMs: 0, text: '原文', segments: [{startMs: 0, endMs: 1, text: '原文'}]}),
    ).toBe('原文');
  });

  it('多段用空格拼回', () => {
    expect(segmentTextSeparator(SAMPLE_DOC.lines[1] as unknown as LyricLine)).toBe('第二 句');
  });
});
