import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  // Archivos generados y artefactos externos.
  globalIgnores([
    "**/node_modules/**",
    "**/dist/**",
    "**/coverage/**",
    "**/generated/**",
    "apps/**",
  ]),

  // Configuración JavaScript de ESLint.
  {
    name: "kaqchikel/api/javascript",

    files: ["eslint.config.mjs"],

    extends: [js.configs.recommended],
  },

  // Código TypeScript de la API.
  {
    name: "kaqchikel/api/typescript",

    files: ["**/*.{ts,mts,cts}"],

    extends: [js.configs.recommended, tseslint.configs.recommended],

    linterOptions: {
      reportUnusedDisableDirectives: "error",
    },

    rules: {
      "no-debugger": "error",

      "@typescript-eslint/no-explicit-any": "error",

      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          args: "all",
          argsIgnorePattern: "^_",
          caughtErrors: "all",
          caughtErrorsIgnorePattern: "^_",
          ignoreRestSiblings: false,
        },
      ],
    },
  },
);
