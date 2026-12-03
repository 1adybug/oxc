import { readdirSync, statSync } from "node:fs"
import { isBuiltin } from "node:module"
import { basename, dirname, resolve } from "node:path"

import type { ESTree } from "@oxlint/plugins"
import { createPathsMatcher, getTsconfig } from "get-tsconfig"

export const groupOrder = { react: 0, builtin: 1, external: 2, alias: 3, relative: 4 }

export type ModuleGroup = keyof typeof groupOrder

export function configuredJsxFactories(filename: string, comments: readonly ESTree.Comment[]) {
    const names = new Set<string>()

    for (const comment of comments) {
        for (const match of comment.value.matchAll(/@jsx(?:Frag)?[ \t]+([$_\p{ID_Start}][$\u200C\u200D\p{ID_Continue}]*)/gu)) names.add(match[1])
    }

    try {
        const project = getTsconfig(filename) ?? getTsconfig(filename, "jsconfig.json")
        const compiler = project?.config.compilerOptions

        for (const factory of [compiler?.jsxFactory, compiler?.jsxFragmentFactory]) {
            if (factory) names.add(factory.split(".")[0])
        }
    } catch {
        // A file pragma still applies when the project config cannot be read.
    }

    return names
}

function pathsForFile(filename: string) {
    try {
        const tsconfig = getTsconfig(filename)
        return tsconfig && createPathsMatcher(tsconfig)
    } catch {
        // An unreadable or incomplete tsconfig doesn't establish an alias.
        return null
    }
}

function directoryResolver() {
    const listings = new Map<string, string[]>()
    return (candidate: string): string | undefined => {
        try {
            const target = statSync(candidate, { throwIfNoEntry: false })
            if (target?.isDirectory()) return candidate
            const dir = dirname(candidate)
            if (target?.isFile()) return dir
            if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return undefined
            let names = listings.get(dir)

            if (!names) {
                names = readdirSync(dir, { withFileTypes: true })
                    .filter(file => file.isFile() || file.isSymbolicLink())
                    .map(file => file.name)
                listings.set(dir, names)
            }

            const prefix = `${basename(candidate)}.`

            const hasFile = names.some(name => {
                if (!name.startsWith(prefix)) return false
                const extension = name.slice(prefix.length)
                return extension === "d.ts" || (extension !== "" && !extension.includes("."))
            })

            return hasFile ? dir : undefined
        } catch {
            // Virtual modules and inaccessible paths have no resolvable target on disk.
            return undefined
        }
    }
}

export function classifyImports(filename: string) {
    const resolveDirectory = directoryResolver()
    let aliases: ReturnType<typeof pathsForFile> | undefined
    return (specifier: string): [ModuleGroup, string] => {
        if (/^(?:npm:)?react(?:-dom|-native)?(?:\/|$)/u.test(specifier)) return ["react", ""]
        if (specifier.startsWith("node:") || isBuiltin(specifier)) return ["builtin", ""]
        const path = specifier.replace(/\?.*$/u, "")

        if (/^\.{1,2}(?:\/|$)/u.test(path)) {
            const candidate = resolve(dirname(filename), path)
            return ["relative", resolveDirectory(candidate) ?? dirname(candidate)]
        }

        if (aliases === undefined) aliases = pathsForFile(filename)

        for (const candidate of aliases?.(path) ?? []) {
            const dir = resolveDirectory(candidate)
            if (dir) return ["alias", dir]
        }

        return ["external", ""]
    }
}
