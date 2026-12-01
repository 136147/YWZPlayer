/**
 * 图片资源的模块声明。
 *
 * Metro 会把 require/import 的 png 解析成资源 id（number），这里给出统一类型，
 * 避免各处 require 触发 TS 报错、也避免 eslint 的 no-var-requires。
 */
declare module '*.png' {
  import type {ImageSourcePropType} from 'react-native';

  const source: ImageSourcePropType;
  export default source;
}
