// npx vitest run --config research/default-estimate-vs-market/checks/vitest.config.js
// Separate from `npm test`: these check the study's scripts, not the app.
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    // sizer.check.js compares the study's bet with the sizer's default bet. The app has had none since, so it
    // only runs on the commit that was studied: see section 7 of REPORT.md.
    include: ['research/default-estimate-vs-market/checks/analysis.check.js'],
    testTimeout: 30_000,
  },
});
