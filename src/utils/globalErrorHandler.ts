import {diag} from '../services/diag';

interface ErrorUtilsLike {
  getGlobalHandler?: () => (error: unknown, isFatal?: boolean) => void;
  setGlobalHandler?: (handler: (error: unknown, isFatal?: boolean) => void) => void;
}

/**
 * 全局异常兜底：保证未捕获异常一定有日志，避免白屏后无痕迹。
 * 不吞掉上游 handler，保持 DevTools / LogBox 行为。
 * 除了 console.error，还把消息写进 App 诊断日志（设置 → 导出日志可查看），
 * 方便闪退/白屏后离线分析。
 */
export function installGlobalErrorHandler(): void {
  const errorUtils = (globalThis as {ErrorUtils?: ErrorUtilsLike}).ErrorUtils;
  if (!errorUtils?.setGlobalHandler) {
    return;
  }
  const previous = errorUtils.getGlobalHandler?.();
  errorUtils.setGlobalHandler((error, isFatal) => {
    // 全局兜底必须留下日志：这是最后一个能看到崩溃现场的地方
    console.error('[YWZPlayer] 未捕获异常', error, isFatal ? '(fatal)' : '');
    try {
      const detail = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
      diag('js-crash', `${isFatal ? 'fatal' : 'nonfatal'} ${detail}`);
    } catch {
      // 诊断写入失败不能影响原来的错误流程。
    }
    previous?.(error, isFatal);
  });
}
