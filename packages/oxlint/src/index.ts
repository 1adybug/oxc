import { readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"

import type { DummyRuleMap, OxlintConfig, OxlintOverride } from "oxlint"

import { baseRules, reactRules, typeRules } from "./presets.js"

import type { ImportOptions } from "./rules/import-declarations.js"

export type { ImportOptions } from "./rules/import-declarations.js"

const allFiles = "**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"

type Runtime = "web" | "node" | "mixed"

interface FeatureOptions {
    enabled?: boolean
    recommended?: boolean
    rules?: DummyRuleMap
}

type Feature = boolean | FeatureOptions

interface RuntimeScope {
    kind: Runtime
    files: string[]
    excludeFiles: string[]
}

export interface ConfigOptions {
    /** Directory of the consuming project, particularly for nested monorepo configs. */
    projectDir?: string
    target?: "browser" | "node" | "both"
    react?: Feature
    next?: Feature
    node?: Feature
    directories?: Partial<Record<Runtime, string | string[]>>
    ignores?: string | string[]
    /** Set in the root config. Defaults to on when the project declares tsrs or oxlint-tsgolint. */
    typeAware?: boolean
    imports?: ImportOptions
    /** Consumer plugin module created with createPlugin() from @luzixu/oxlint/plugin. */
    importPlugin?: string
    rules?: DummyRuleMap
    overrides?: OxlintOverride[]
}

function readDependencies(projectDir: string) {
    let dir = resolve(projectDir)

    for (;;) {
        try {
            const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8").replace(/^\uFEFF/u, ""))
            return new Set(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies }))
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
        }

        const parent = dirname(dir)
        if (dir === parent) return new Set<string>()
        dir = parent
    }
}

function feature(option: Feature | undefined, detected: boolean) {
    if (typeof option === "boolean") return { enabled: option, recommended: true, rules: {} }
    return { enabled: option?.enabled ?? detected, recommended: option?.recommended ?? true, rules: option?.rules ?? {} }
}

function runtimeScopes(target: NonNullable<ConfigOptions["target"]>, splitNext: boolean, directories: ConfigOptions["directories"]) {
    const defaults: Record<Runtime, string[]> = { web: [], node: [], mixed: [] }

    if (splitNext && target === "both") {
        defaults.web = [allFiles]
        defaults.node = ["shared", "prisma", "server"].map(dir => `${dir}/${allFiles}`)
    } else if (target === "browser") defaults.web = [allFiles]
    else if (target === "node") defaults.node = [allFiles]
    else defaults.mixed = [allFiles]

    // Explicit scopes win over inferred catch-alls. Within each tier, mixed, Node, then Web.
    const priorities: Runtime[] = ["mixed", "node", "web"]

    const ordered = [...priorities.filter(kind => directories?.[kind] !== undefined), ...priorities.filter(kind => directories?.[kind] === undefined)]

    const used = new Set<string>()

    const scopes: RuntimeScope[] = []

    for (const kind of ordered) {
        const value = directories?.[kind] ?? defaults[kind]

        const files = [...new Set(typeof value === "string" ? [value] : value)]

        if (!files.length) continue

        const excludeFiles = [...used]

        for (const glob of files) {
            if (used.has(glob)) throw new Error(`Duplicated runtime directory glob: ${glob}`)
            used.add(glob)
        }

        scopes.push({ kind, files, excludeFiles })
    }

    if (!scopes.length) scopes.push({ kind: "mixed", files: [allFiles], excludeFiles: [] })
    return scopes
}

export function defineConfig(options: ConfigOptions = {}): OxlintConfig {
    const deps = readDependencies(options.projectDir ?? process.cwd())
    const next = feature(options.next, deps.has("next"))
    const nativeReact = deps.has("react-native")
    const react = feature(options.react, next.enabled || nativeReact || deps.has("react"))
    const target = options.target ?? (next.enabled ? "both" : react.enabled ? "browser" : "node")
    if (!["browser", "node", "both"].includes(target)) throw new Error(`Unknown runtime target: ${target}`)
    const scopes = runtimeScopes(target, next.enabled, options.directories)
    const hasNodeScope = scopes.some(scope => scope.kind !== "web")
    const node = feature(options.node, hasNodeScope)

    const commonPlugins: NonNullable<OxlintConfig["plugins"]> = ["typescript", "unicorn", "oxc"]

    const recommendedPlugins = new Set(commonPlugins)
    const availablePlugins = new Set(commonPlugins)

    const tsFiles = ["**/*.{ts,tsx,mts,cts}"]

    const overrides: OxlintOverride[] = [
        { files: ["**/*.cjs"], env: { commonjs: true } },
        { files: tsFiles, rules: typeRules },
        { files: tsFiles, excludeFiles: ["**/*.d.{ts,tsx,mts,cts}"], rules: { "typescript/no-deprecated": "error" } },
    ]

    if (options.rules) overrides.push({ files: [allFiles], rules: options.rules })

    for (const { kind, files, excludeFiles } of scopes) {
        const web = kind !== "node"
        const server = kind !== "web"

        const plugins = [...commonPlugins]

        if (web && react.enabled) {
            plugins.push("react")
            if (react.recommended) recommendedPlugins.add("react")

            if (!nativeReact || next.enabled) {
                plugins.push("jsx-a11y")
                if (react.recommended || (next.enabled && next.recommended)) recommendedPlugins.add("jsx-a11y")
            }
        }

        if (web && next.enabled) {
            plugins.push("import", "nextjs")
            if (next.recommended) recommendedPlugins.add("nextjs")
        }

        if (server && node.enabled) {
            plugins.push("node")
            if (node.recommended) recommendedPlugins.add("node")
        }

        for (const plugin of plugins) availablePlugins.add(plugin)

        overrides.push({
            files,
            excludeFiles,
            plugins,
            rules: {
                ...(web && react.enabled && reactRules),
                ...options.rules,
                ...(web && next.enabled && next.rules),
                ...(web && react.enabled && react.rules),
                ...(server && node.enabled && node.rules),
            },
            env: { browser: web, node: server },
        })
    }

    // Oxlint resolves rule names against each override's own plugins or the root plugins.
    for (const override of options.overrides ?? []) overrides.push({ plugins: [...availablePlugins], ...override })

    const hasTypeAwareBackend = deps.has("tsrs") || deps.has("oxlint-tsgolint")
    const typeAware = options.typeAware ?? (hasTypeAwareBackend && resolve(options.projectDir ?? process.cwd()) === resolve(process.cwd()))
    return {
        plugins: [...recommendedPlugins],
        jsPlugins: [{ name: "luzixu", specifier: options.importPlugin ?? "@luzixu/oxlint/plugin" }],
        ...(typeAware || options.typeAware !== undefined ? { options: { typeAware } } : {}),
        // Keep the native correctness defaults at the project level. Override-only plugins expose individual rules.
        categories: { correctness: "warn" },
        env: { builtin: true, browser: false, node: false },
        rules: {
            ...baseRules,
            "luzixu/import-groups": ["warn", { nodeProtocol: "add", ...options.imports }],
        },
        ignorePatterns: [
            "**/node_modules/**",
            "**/out/**",
            "**/build/**",
            "**/dist/**",
            "**/public/**",
            ...(next.enabled ? ["**/.next/**", "**/next-env.d.ts"] : []),
            ...(typeof options.ignores === "string" ? [options.ignores] : (options.ignores ?? [])),
        ],
        overrides,
    }
}

export default defineConfig()
