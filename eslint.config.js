import { convexNode } from "@vllnt/eslint-config/convex-node";

export default [
  ...convexNode,
  {
    // Lint every file (scripts and config files too) with one program.
    languageOptions: {
      parserOptions: { project: "./tsconfig.lint.json", projectService: false },
    },
  },
];
