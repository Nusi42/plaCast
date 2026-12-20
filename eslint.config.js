// Flat ESLint config. `tsc` owns types and clippy owns the Rust; ESLint is
// here for what neither sees: a promise nobody awaits, a switch that misses a
// case, an object printed as "[object Object]". Those rules read the types
// (`projectService`), so they run on the files `tsconfig.json` includes; the
// build scripts are plain JavaScript and get the base rules.
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

const TYPED = [
  "viewer/**/*.ts",
  "app/**/*.ts",
  "tests/**/*.ts",
  "vite.config.ts",
  "playwright.config.ts",
];

export default tseslint.config(
  {
    ignores: [
      "node_modules/**",
      "target/**",
      "dist/**",
      "**/*.d.ts",
      "test-results/**",
      "playwright-report/**",
    ],
  },

  js.configs.recommended,

  // Every file: Node and browser globals, the house rules.
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      // `== null` is the one loose comparison worth keeping: null or undefined.
      eqeqeq: ["error", "smart"],
      "no-implicit-coercion": "error",
      "prefer-const": "error",
      "no-var": "error",
      "array-callback-return": "error",
      "no-promise-executor-return": "error",
      "no-self-compare": "error",
      "no-template-curly-in-string": "error",
      "no-unmodified-loop-condition": "error",
      "no-unreachable-loop": "error",
      "no-useless-concat": "error",
      "no-useless-return": "error",
      "default-case-last": "error",
      radix: "error",
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },

  // TypeScript, type-aware.
  {
    files: TYPED,
    extends: [...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/switch-exhaustiveness-check": [
        "error",
        { considerDefaultExhaustiveForUnions: true },
      ],
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/no-unnecessary-boolean-literal-compare": "error",
      "@typescript-eslint/prefer-includes": "error",
      "@typescript-eslint/prefer-string-starts-ends-with": "error",
      "@typescript-eslint/no-unnecessary-template-expression": "error",
      "@typescript-eslint/no-meaningless-void-operator": "error",
      "@typescript-eslint/no-deprecated": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      // A bare `sort()` orders numbers as text: 10 before 9.
      "@typescript-eslint/require-array-sort-compare": ["error", { ignoreStringArrays: true }],
      "no-undef": "off",
    },
  },
);
