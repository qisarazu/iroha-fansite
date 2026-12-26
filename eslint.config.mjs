import nextVitals from 'eslint-config-next/core-web-vitals';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import storybook from 'eslint-plugin-storybook';

export default [
  ...nextVitals,
  ...storybook.configs['flat/recommended'],
  {
    plugins: { 'simple-import-sort': simpleImportSort },
    rules: {
      'react/display-name': 'off',
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
      '@next/next/no-img-element': 'off',
    },
  },
  // Keep new compiler diagnostics visible on existing code and enforce them elsewhere.
  {
    files: [
      'src/components/Slider/useSlider.ts',
      'src/components/features/admin/EditVideoModal/EditVideoModal.tsx',
      'src/contexts/ytplayer.tsx',
      'src/hooks/useIsMobile.ts',
      'src/pages/singing-streams/watch/index.tsx',
    ],
    rules: { 'react-hooks/set-state-in-effect': 'warn' },
  },
  {
    files: ['src/components/effects/{ConfettiBackground,EmojiBackground}/*.tsx'],
    rules: { 'react-hooks/purity': 'warn' },
  },
  {
    files: ['src/hooks/useLocalStorage.ts'],
    rules: { 'react-hooks/refs': 'warn' },
  },
];
