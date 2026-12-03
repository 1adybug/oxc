import { isBuiltin } from "node:module"

import type { ESTree, Range, SourceCode } from "@oxlint/plugins"

import type { ModuleGroup } from "./import-paths.js"

export interface ImportOptions {
    markTypeOnly?: boolean
    typeStyle?: "declaration" | "inline"
    removeUnused?: boolean
    nodeProtocol?: "add" | "remove" | "preserve"
    sortSideEffects?: boolean
    hoist?: boolean
    separator?: string | null
}

export interface ImportInfo {
    node: ModuleNode
    members?: readonly ImportMember[]
    path: string
    group: string
    directory: string
    filename: string
    exported: boolean
    sideEffect: boolean
}

export interface ImportMember {
    kind: "default" | "namespace" | "named"
    name: string
    local: string
    typeOnly: boolean
}

export interface ImportStrategy {
    group?: (declaration: ImportInfo) => string
    compareGroups?: (a: ImportInfo, b: ImportInfo, left: readonly ImportInfo[], right: readonly ImportInfo[]) => number
    compareDeclarations?: (a: ImportInfo, b: ImportInfo) => number
    compareMembers?: (a: ImportMember, b: ImportMember) => number
    separator?: (next: ImportInfo, groupIndex: number, declarations: readonly ImportInfo[]) => string | null
}

export type ModuleNode = ESTree.ImportDeclaration | ESTree.ExportNamedDeclaration | ESTree.ExportAllDeclaration

type Specifier = ESTree.ImportDeclarationSpecifier | ESTree.ExportSpecifier

interface Member extends ImportMember {
    node: Specifier
    spelling: string
    leading: string[]
    trailing: string[]
}

export interface Entry extends ImportInfo {
    range: Range
    original?: Member[]
    members?: Member[]
    removed: boolean
    pinned: boolean
}

export function isModule(node: ESTree.Node): node is ModuleNode {
    return (node.type === "ImportDeclaration" || node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") && !!node.source
}

function protocol(path: string, mode: ImportOptions["nodeProtocol"]) {
    if (mode === "add" && !path.startsWith("node:") && isBuiltin(path)) return `node:${path}`
    if (mode === "remove" && path.startsWith("node:") && isBuiltin(path.slice(5))) return path.slice(5)
    return path
}

function declarationType(node: ModuleNode) {
    return (node.type === "ImportDeclaration" ? node.importKind : node.exportKind) === "type"
}

function member(source: SourceCode, spec: Specifier, typeOnly: boolean): Member | undefined {
    const named = spec.type === "ImportSpecifier" || spec.type === "ExportSpecifier"
    const origin = spec.type === "ImportSpecifier" ? spec.imported : spec.local
    const alias = spec.type === "ExportSpecifier" ? spec.exported : spec.local
    if (origin.type !== "Identifier" || alias.type !== "Identifier") return
    const name = origin.name
    const local = alias.name
    const kind = named ? "named" : spec.type === "ImportDefaultSpecifier" ? "default" : "namespace"
    const spelling = named && name !== local ? `${source.getText(origin)} as ${source.getText(alias)}` : source.getText(alias)
    return {
        node: spec,
        kind,
        name,
        local,
        spelling,
        leading: [],
        trailing: [],
        typeOnly:
            typeOnly || (spec.type === "ImportSpecifier" && spec.importKind === "type") || (spec.type === "ExportSpecifier" && spec.exportKind === "type"),
    }
}

// A comment inside a name/alias, or outside the named clause, has no movable member owner.
function attachMemberComments(source: SourceCode, node: ModuleNode, members: Member[]) {
    const comments = source.getCommentsInside(node)
    if (!comments.length) return true
    const named = members.filter(m => m.kind === "named")
    if (!named.length) return false
    const tokens = source.getTokens(node)
    const open = tokens.find(t => t.value === "{")
    const close = tokens.find(t => t.value === "}")

    for (const comment of comments) {
        if (!open || !close || comment.range[0] < open.range[1] || comment.range[1] > close.range[0]) return false
        const previous = named.findLast(m => m.node.range[1] <= comment.range[0])
        const next = named.find(m => m.node.range[0] >= comment.range[1])
        if (named.some(m => m.node.range[0] < comment.range[1] && m.node.range[1] > comment.range[0])) return false
        const text = source.text.slice(...comment.range)

        if (previous && (previous.node.loc.end.line === comment.loc.start.line || !next)) previous.trailing.push(text)
        else if (next) next.leading.push(text)
        else return false
    }

    return true
}

// Oxlint exposes the TS scope flags on references. A typeof type query references a
// value symbol, but the query itself is erased. A normal export of a value must stay live.
function typeReference(ref: ReturnType<SourceCode["getDeclaredVariables"]>[number]["references"][number]) {
    if ("isTypeReference" in ref && ref.isTypeReference === true && "isValueReference" in ref && ref.isValueReference === false) return true
    let node: ESTree.Node = ref.identifier
    while (node.parent?.type === "TSQualifiedName") node = node.parent
    return node.parent?.type === "TSTypeQuery" && node.parent.exprName === node
}

export function readEntry(
    source: SourceCode,
    node: ModuleNode,
    range: Range,
    filename: string,
    classify: (path: string) => [ModuleGroup, string],
    options: ImportOptions,
    jsxFactories?: ReadonlySet<string>,
): Entry {
    const path = protocol(node.source!.value, options.nodeProtocol)
    const [group, directory] = classify(path)
    const exported = node.type !== "ImportDeclaration"
    const sideEffect = node.type !== "ExportAllDeclaration" && !node.specifiers.length

    const info = { path, group, directory, filename, exported, sideEffect }

    // Empty import attributes also have an empty attributes array.
    const pinned =
        node.attributes.length > 0 ||
        (node.type === "ImportDeclaration" && !!node.phase) ||
        !/^\s*;?\s*$/u.test(source.text.slice(node.source!.range[1], node.range[1]))

    const entry: Entry = { ...info, node, range, pinned, removed: false }

    if (pinned || sideEffect || node.type === "ExportAllDeclaration") return entry

    const original: Member[] = []

    for (const spec of node.specifiers) {
        const item = member(source, spec, declarationType(node))
        if (!item || (item.kind !== "named" && item.typeOnly)) return entry
        original.push(item)
    }

    if (!attachMemberComments(source, node, original)) return entry
    entry.original = original
    const variables = !exported && (options.markTypeOnly || options.removeUnused) ? new Map(source.getDeclaredVariables(node).map(v => [v.name, v])) : undefined
    entry.members = original.flatMap(item => {
        const refs = variables?.get(item.local)?.references
        if (!refs || jsxFactories?.has(item.local)) return [item]
        if (!refs.length && options.removeUnused && !item.leading.length && !item.trailing.length) return []
        if (refs.length && options.markTypeOnly && item.kind === "named" && !item.typeOnly && refs.every(typeReference)) return [{ ...item, typeOnly: true }]
        return [item]
    })

    if (!entry.members.length) {
        // Leave import-level explanations attached to their original declaration.
        if (range[0] !== node.range[0] || range[1] !== node.range[1]) entry.members = original
        else entry.removed = true
    }

    return entry
}

export function mergeable(entry: Entry) {
    return (
        !!entry.members &&
        !entry.removed &&
        entry.range[0] === entry.node.range[0] &&
        entry.range[1] === entry.node.range[1] &&
        !entry.members.some(m => m.kind === "namespace")
    )
}

export function mergeInto(first: Entry, other: Entry) {
    const members = first.members!
    const next = other.members!
    if (members.some(m => m.kind === "default") && next.some(m => m.kind === "default")) return false

    for (const item of next) {
        const existing = members.find(m => m.kind === item.kind && m.local === item.local && m.name === item.name)
        if (existing && (item.leading.length || item.trailing.length)) return false
    }

    for (const item of next) {
        const index = members.findIndex(m => m.kind === item.kind && m.local === item.local && m.name === item.name)

        if (index < 0) members.push(item)
        else if (!item.typeOnly) members[index] = { ...members[index], typeOnly: false }
    }

    return true
}

export function renderEntry(source: SourceCode, entry: Entry, options: ImportOptions, strategy: ImportStrategy, eol: string) {
    const { node, range, members, original } = entry
    const literal = node.source!
    const path = entry.path === literal.value ? source.getText(literal) : JSON.stringify(entry.path)
    const verb = entry.exported ? "export" : "import"

    if (members && original) {
        const named = members
            .filter(m => m.kind === "named")
            .sort(strategy.compareMembers ?? ((a, b) => Number(b.typeOnly) - Number(a.typeOnly) || a.local.localeCompare(b.local, "en")))

        const rest = members.filter(m => m.kind !== "named")

        const ordered = [...rest, ...named]

        const asType = options.typeStyle !== "inline" && !rest.length && named.every(m => m.typeOnly)

        if (asType !== declarationType(node) || ordered.length !== original.length || ordered.some((m, i) => m !== original[i])) {
            const clauses = rest.map(m => (m.kind === "namespace" ? `* as ${m.spelling}` : m.spelling))

            if (named.length) {
                const names = named.map(m => (m.typeOnly && !asType ? "type " : "") + m.spelling)

                if (named.some(m => m.leading.length || m.trailing.length)) {
                    const lines = named.flatMap((m, i) => [...m.leading, `${names[i]},${m.trailing.length ? ` ${m.trailing.join(eol)}` : ""}`])
                    clauses.push(["{", ...lines, "}"].join(eol))
                } else clauses.push(`{ ${names.join(", ")} }`)
            }

            const suffix = source.text.slice(literal.range[1], range[1])
            return `${source.text.slice(range[0], node.range[0])}${verb}${asType ? " type" : ""} ${clauses.join(", ")} from ${path}${suffix}`
        }
    }

    return source.text.slice(range[0], literal.range[0]) + path + source.text.slice(literal.range[1], range[1])
}
