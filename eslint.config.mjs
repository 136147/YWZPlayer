// ESLint 9 扁平配置（flat config）。
//
// 背景：package.json 里一直有 `"lint": "eslint ."`，但仓库里没有任何 ESLint 配置文件，
// 所以 `npm run lint` 必然报 "couldn't find config"（v1.1.25 分析报告 P0-3）。
// 这里补上配置，并把规则分成两档：
//   错误 → CI 门禁（真会导致 bug 的：hooks 规则、未定义变量等）
//   警告 → 渐进清理（未使用变量、any、console 等历史存量）
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

const jestGlobals = {
  describe: 'readonly',
  it: 'readonly',
  test: 'readonly',
  expect: 'readonly',
  jest: 'readonly',
  beforeEach: 'readonly',
  afterEach: 'readonly',
  beforeAll: 'readonly',
  afterAll: 'readonly',
};

export default [
  {
    ignores: [
      'node_modules/**',
      'android/**',
      'coverage/**',
      'babel.config.js',
      'metro.config.js',
      'jest.config.js',
      'jest.setup.js',
      'scripts/**',
    ],
  },
  js.configs.recommended,
  // 根目录的 .js 是 CommonJS（babel/metro/jest/react-native 配置），单独放行 module/require
  {
    files: ['**/*.js'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: {
        module: 'writable',
        require: 'readonly',
        process: 'readonly',
        __dirname: 'readonly',
      },
    },
  },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {'react-hooks': reactHooks},
    languageOptions: {
      globals: {
        ...jestGlobals,
        __DEV__: 'readonly',
        global: 'readonly',
        require: 'readonly',
        module: 'readonly',
      },
      parserOptions: {ecmaFeatures: {jsx: true}},
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      // 依赖数组缺失是"定位/闭包取旧值"类 bug 的高发点，先用警告暴露出来
      'react-hooks/exhaustive-deps': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {argsIgnorePattern: '^_', varsIgnorePattern: '^_'},
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
      'no-console': ['warn', {allow: ['warn', 'error']}],
    },
  },
];
