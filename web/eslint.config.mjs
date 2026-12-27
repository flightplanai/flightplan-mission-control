import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const config = [
  {
    ignores: [".next/**", "node_modules/**", "out/**", "next-env.d.ts", "coverage/**"],
  },
  ...nextVitals,
  ...nextTypescript,
  {
    rules: {
      // Keep the upgrade scoped to Next compatibility; these React Compiler
      // rules are new in the Next 16 preset and require unrelated refactors.
      "react-hooks/purity": "off",
      "react-hooks/refs": "off",
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/static-components": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
];

export default config;
