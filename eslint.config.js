// ESLint 10은 이 형식(flat config)만 읽는다. 추가 패키지 없이 ESLint에 들어 있는 규칙만 쓴다.
const names = list => Object.fromEntries(list.map(name => [name, 'readonly']));

export default [
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: names([
        'alert', 'chrome', 'console', 'document', 'fetch', 'localStorage', 'navigator', 'URL', 'WebSocket',
        'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
      ]),
    },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': 'error',
      'no-redeclare': 'error',
      'no-dupe-keys': 'error',
      'no-dupe-else-if': 'error',
      'no-unreachable': 'error',
      'no-empty': 'error',
      'no-self-assign': 'error',
      'use-isnan': 'error',
      'valid-typeof': 'error',
      semi: ['error', 'always'],
    },
  },
  {
    files: ['tests/**'],
    languageOptions: { globals: names(['Response', 'structuredClone', 'queueMicrotask']) },
  },
];
