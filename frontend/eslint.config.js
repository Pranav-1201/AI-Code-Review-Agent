import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "coverage", "playwright-report"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
  {
    // This rule only protects hot reload in development. The shadcn files
    // export a component next to its style variants, and the two contexts
    // export a provider next to its hook. Both are the usual shape, and the
    // cost is a full reload when one of these files is edited.
    files: [
      "src/components/ui/**/*.tsx",
      "src/context/ScanContext.tsx",
      "src/context/ThemeContext.tsx",
    ],
    rules: { "react-refresh/only-export-components": "off" },
  },
);
