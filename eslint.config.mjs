import tsParser from "@typescript-eslint/parser";
import tsPlugin from "@typescript-eslint/eslint-plugin";

export default [
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        sourceType: "module",
        ecmaVersion: 2022,
        ecmaFeatures: { jsx: true },
      },
      globals: {
        // Node globals the core legitimately relies on.
        setImmediate: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
        queueMicrotask: "readonly",
        globalThis: "readonly",
      },
    },
    plugins: { "@typescript-eslint": tsPlugin },
    rules: {
      ...tsPlugin.configs["eslint-recommended"].overrides[0].rules,
      ...tsPlugin.configs.recommended.rules,
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "warn",
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
  {
    ignores: [
      "**/dist/**",
      "coverage/**",
      "**/node_modules/**",
      "**/*.d.ts",
      // docs-site/ is self-contained: NOT a pnpm-workspace member, and the root
      // `pnpm typecheck && pnpm lint && pnpm test && pnpm build` green bar must
      // never depend on it. CI verifies its npm lockfile, Vue types and site
      // build separately. Vercel deploys it using docs-site/vercel.json.
      "docs-site/**",
    ],
  },
];
