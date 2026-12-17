import { defineConfig } from 'vitest/config';

// 시뮬레이션/데이터 계층은 Phaser·DOM 에 의존하지 않으므로 node 환경에서 테스트한다.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
