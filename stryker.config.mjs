export default {
  testRunner: "vitest",
  checkers: ["typescript"],
  tsconfigFile: "tsconfig.json",
  plugins: [
    "@stryker-mutator/vitest-runner",
    "@stryker-mutator/typescript-checker",
  ],
  vitest: { configFile: "stryker.vitest.config.mjs" },
  mutate: ["src/core/**/*.ts", "src/auth/password.ts"],
  incremental: true,
  incrementalFile: "reports/stryker-incremental.json",
  reporters: ["clear-text", "json"],
  jsonReporter: { fileName: "reports/mutation/mutation.json" },
  clearTextReporter: { reportScoreTable: true, allowEmojis: false },
  thresholds: { high: 90, low: 85, break: 98 },
  coverageAnalysis: "perTest",
};
