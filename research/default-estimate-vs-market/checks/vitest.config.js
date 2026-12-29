// npx vitest run --config research/default-estimate-vs-market/checks/vitest.config.js
// Separate from `npm test`: these check the study's scripts, not the app.
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: { include: ['research/default-estimate-vs-market/checks/*.check.js'], testTimeout: 30_000 }, // the sizer check renders 544 sizers
});
