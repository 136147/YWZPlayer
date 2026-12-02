jest.mock('react-native', () => ({
  NativeModules: {},
}));

import {clearDiagLog, diag, exportDiagLog} from '../src/services/diag';

describe('diag 在无原生模块的宿主（Jest / 旧宿主）', () => {
  it('写入 / 清空都是空操作，不抛错', () => {
    expect(() => diag('t', 'm')).not.toThrow();
    expect(() => clearDiagLog()).not.toThrow();
  });

  it('导出返回空字符串', async () => {
    await expect(exportDiagLog()).resolves.toBe('');
  });
});
