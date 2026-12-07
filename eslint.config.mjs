import parser from '@typescript-eslint/parser';

export default [
  {
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      '**/upstream/**',
      '**/.replay-*/**',
    ],
  },
  {
    files: ['**/*.ts'],
    languageOptions: { parser },
  },
  {
    files: ['**/*.{ts,mjs}'],
    rules: {
      'no-debugger': 'error',
      'no-fallthrough': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      eqeqeq: 'error',
    },
  },
];
