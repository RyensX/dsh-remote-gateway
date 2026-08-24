import { defineConfig } from 'vitest/config'

// 即使调用方继承了 production 环境，也让 React 提供测试所需的 act()。
process.env.NODE_ENV = 'test'

export default defineConfig({
  test: {
    include: ['tests/**/*.spec.ts', 'tests/**/*.spec.tsx'],
    testTimeout: 10_000,
    hookTimeout: 10_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'src/**/*.tsx'],
      exclude: ['src/client/**'],
    },
  },
})
