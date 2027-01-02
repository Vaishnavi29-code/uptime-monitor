const { createDefaultPreset } = require("ts-jest");

const tsJestTransformCfg = createDefaultPreset().transform;

/** @type {import("jest").Config} **/
module.exports = {
  testEnvironment: "node",
  transform: {
    ...tsJestTransformCfg,
  },
  testTimeout: 30000,
  testPathIgnorePatterns: ["/node_modules/","/dist/", "/web/"],
  collectCoverageFrom: [
    "src/**/*.ts",
    "!src/**/*.test.ts",
    "!src/server.ts",
    "!src/worker.ts",
    "!src/tryCheck.ts",
    "!src/benchmark.ts",
    "!src/retentionCli.ts",
    "!src/loadtest.ts",
  ],
  coverageThreshold: {
    global: { lines: 92, statements: 91, functions: 86, branches: 78 },
  },
};