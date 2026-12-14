// ESLint（flat config）：檢查 React Hooks 規則與未使用的變數／匯入
// - npm run lint：全部前端程式
// - npm run lint:competitor：競品分析頁（必須通過）
import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  { ignores: ['dist/**', 'dist-mock/**', 'node_modules/**', 'worker/**', 'supabase/**', 'test-results/**', 'playwright-report/**', 'preview/**', 'docs/**'] },
  {
    files: ['src/**/*.{js,jsx}'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.browser }, parserOptions: { ecmaFeatures: { jsx: true } } },
    settings: { react: { version: 'detect' } },
    plugins: { react, 'react-hooks': reactHooks },
    rules: {
      ...js.configs.recommended.rules,
      'react/jsx-uses-vars': 'error', // JSX 中使用的元件視為已使用
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'no-unused-vars': ['error', { args: 'none', ignoreRestSiblings: true, caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      // 刻意使用：BOM（\ufeff）、全形空白、CJK 字元範圍；清除控制字元的正規表示式
      'no-irregular-whitespace': ['error', { skipStrings: true, skipTemplates: true, skipRegExps: true, skipJSXText: true }],
      'no-control-regex': 'off',
    },
  },
];
