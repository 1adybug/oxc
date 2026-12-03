import config from "./packages/oxfmt/src/index.ts"

export default {
    ...config,
    ignorePatterns: [
        "**/dist/**",
        "**/public/**",
        "**/build/**",
        "**/generated/**",
        "**/.next/**",
        "**/.vscode/**",
        "**/.generated/**",
        "**/*.md",
        "pnpm-lock.yaml",
    ],
}
