import { defineConfig } from 'vitest/config';

// `npm test`: normalization, scoring, bank, ramp and mock-engine tests. The SQL
// suite needs a Game Hub checkout with the Don't Jinx Larry migration (HUB_DIR)
// and runs with `npm run test:sql`.
export default defineConfig({ test: { include: ['tests/*.test.ts'], testTimeout: 60000 } });
