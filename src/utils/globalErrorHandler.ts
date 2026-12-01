interface ErrorUtilsLike {
  getGlobalHandler?: () => (error: unknown, isFatal?: boolean) => void;
  setGlobalHandler?: (handler: (error: unknown, isFatal?: boolean) => void) => void;
}

/**
 * 全局异常兜底：保证未捕获异常一定有日志，避免白屏后无痕迹。
 * 不吞掉上游 handler，保持 DevTools / LogBox 行为。
 */
export function installGlobalErrorHandler(): void {
  const errorUtils = (globalThis as {ErrorUtils?: ErrorUtilsLike}).ErrorUtils;
  if (!errorUtils?.setGlobalHandler) {
    return;
  }
  const previous = errorUtils.getGlobalHandler?.();
  errorUtils.setGlobalHandler((error, isFatal) => {
    // eslint-disable-next-line no-console
    console.error('[YWZPlayer] 未捕获异常', error, isFatal ? '(fatal)' : '');
    previous?.(error, isFatal);
  });
}
