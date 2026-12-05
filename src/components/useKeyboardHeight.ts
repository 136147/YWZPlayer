import {useEffect, useState} from 'react';
import {Keyboard} from 'react-native';

/**
 * 当前输入法遮住的高度（dp），键盘收起时为 0。
 *
 * 本应用强制 edge-to-edge（`MainActivity.forceEdgeToEdge()` 关了 decorFits），
 * manifest 里的 `adjustResize` 不再让窗口变矮，键盘会直接盖在内容上
 * （表现为：歌词制作页底部正在编辑的输入框被输入法挡住）。
 *
 * RN 从 `WindowInsets.Type.ime()` 发出 keyboardDidShow / keyboardDidHide，
 * 这里把高度透出来，由页面自己给底部留空间。
 */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', event => {
      setHeight(Math.max(0, Math.round(event.endCoordinates?.height ?? 0)));
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      setHeight(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return height;
}
