import { resolve } from "node:path"

import { type Context, type ESTree, type Range, type SourceCode, defineRule } from "@oxlint/plugins"

import { type Entry, type ImportOptions, type ImportStrategy, isModule, mergeable, mergeInto, readEntry, renderEntry } from "./import-declarations.js"
import { type ModuleGroup, classifyImports, configuredJsxFactories, groupOrder } from "./import-paths.js"
import { type Edit, attachedRange, blankLineEdit, changedRange, newline } from "./source.js"

interface Row {
    node: ESTree.Node
    previous?: ESTree.Node
    range: Range
    entry?: Entry
}

function compareGroup(left: Entry[], right: Entry[], strategy: ImportStrategy) {
    const a = left[0]
    const b = right[0]
    if (strategy.compareGroups) return strategy.compareGroups(a, b, left, right)
    const group = strategy.group
        ? a.group.localeCompare(b.group, "en")
        : groupOrder[a.group as ModuleGroup] - groupOrder[b.group as ModuleGroup] || a.directory.localeCompare(b.directory, "en")
    return Number(a.exported) - Number(b.exported) || Number(a.sideEffect) - Number(b.sideEffect) || group
}

function groupKey(entry: Entry, strategy: ImportStrategy) {
    return JSON.stringify([entry.exported, entry.sideEffect, entry.group, strategy.group ? null : entry.directory])
}

function orderedEntries(entries: Entry[], options: ImportOptions, strategy: ImportStrategy, merge: boolean) {
    const result: Entry[] = []

    let run: Entry[] = []

    function flush() {
        const groups = new Map<string, Entry[]>()

        for (const entry of run) {
            const key = groupKey(entry, strategy)
            const group = groups.get(key)

            if (group) group.push(entry)
            else groups.set(key, [entry])
        }

        for (const group of [...groups.values()].sort((a, b) => compareGroup(a, b, strategy))) {
            const merged = new Map<string, Entry>()

            for (const entry of group.sort((a, b) => strategy.compareDeclarations?.(a, b) ?? a.path.localeCompare(b.path, "en"))) {
                if (merge && mergeable(entry)) {
                    const earlier = merged.get(entry.path)
                    if (earlier && mergeInto(earlier, entry)) continue
                    merged.set(entry.path, entry)
                }

                result.push(entry)
            }
        }

        run = []
    }

    for (const entry of entries) {
        if (entry.removed) continue

        if (entry.sideEffect && !options.sortSideEffects) {
            flush()
            result.push(entry)
        } else run.push(entry)
    }

    flush()
    return result
}

function groupMarkers(ordered: Entry[], options: ImportOptions, strategy: ImportStrategy) {
    const markers = new Map<Entry, string | null>()
    let index = 0

    for (let i = 0; i < ordered.length;) {
        const start = i
        const entry = ordered[i++]
        const key = groupKey(entry, strategy)

        while (i < ordered.length && groupKey(ordered[i], strategy) === key) i++

        if (!start) continue
        index++
        const mark = strategy.separator ? strategy.separator(entry, index, ordered.slice(start, i)) : options.separator === undefined ? "" : options.separator

        if (mark && !/^(?:\/\/[^\r\n\u2028\u2029]*|\/\*(?:(?!\*\/)[^\r\n\u2028\u2029])*\*\/)$/u.test(mark))
            throw new Error("An import group separator must be a single JS comment, an empty string, or null.")

        markers.set(entry, mark)
    }

    return markers
}

function removeMarker(source: SourceCode, row: Row, known: Set<string | null>) {
    if (!row.previous || !isModule(row.previous)) return
    const entry = row.entry!
    const leading = source.getCommentsBefore(entry.node).filter(c => c.range[0] >= row.range[0])
    if (!leading.length || !known.has(source.text.slice(...leading[0].range))) return
    const before = source.text.slice(attachedRange(source, row.previous)[1], leading[0].range[0])
    if (/^\s*\n[^\S\r\n]*\r?\n\s*$/u.test(before)) entry.range = [leading[1]?.range[0] ?? entry.node.range[0], entry.range[1]]
}

function reportSection(context: Context, rows: Row[], options: ImportOptions, strategy: ImportStrategy) {
    const source = context.sourceCode
    const eol = newline(source)
    const entries = rows.flatMap(row => (row.entry ? [row.entry] : []))
    if (!entries.length) return

    if (strategy.separator || options.separator) {
        const marks = new Set(groupMarkers(orderedEntries(entries, options, strategy, false), options, strategy).values())
        if (options.separator) marks.add(options.separator)

        for (const row of rows) {
            if (row.entry) removeMarker(source, row, marks)
        }
    }

    const ordered = orderedEntries(entries, options, strategy, true)
    const markers = groupMarkers(ordered, options, strategy)

    const output = ordered
        .map((entry, i) => {
            let gap = i ? eol : ""

            if (markers.has(entry) && markers.get(entry) !== null) {
                const mark = markers.get(entry)
                gap += eol + (mark ? mark + eol : "")
            }

            return gap + renderEntry(source, entry, options, strategy, eol)
        })
        .join("")

    const edits: Edit[] = []

    function add(edit: Edit | undefined) {
        if (edit) edits.push(edit)
    }

    let first = true

    for (let i = 0; i < rows.length; i++) {
        const row = rows[i]
        if (!row.entry) continue
        while (rows[i + 1]?.entry) i++
        const last = rows[i]
        const next = rows[i + 1]
        let end = last.range[1]
        let replacement = first ? output : ""
        first = false

        if (!replacement) {
            // Removing a late import must not concatenate expressions across an ASI boundary.
            const previous = row.previous
            const token = source.getTokenAfter(last.node)

            if (previous && token && ["(", "[", "+", "-", "/", "\x60", "<"].includes(token.value[0]) && !source.getText(previous).endsWith(";"))
                replacement = ";"
            else {
                const after = source.text.slice(end, next?.range[0])
                if (!/\S/u.test(after)) end += after.length
            }
        } else if (next) add(blankLineEdit(source, last.node, next.node))

        add(changedRange(source, [row.range[0], end], replacement))
    }

    if (edits.length) {
        context.report({
            node: entries[0].node,
            message: "Organize imports and re-exports.",
            fix: fixer => edits.sort((a, b) => a.range[0] - b.range[0]).map(edit => fixer.replaceTextRange(edit.range, edit.text)),
        })
    }
}

export function createImportRule(strategy: ImportStrategy = {}) {
    return defineRule({
        meta: {
            type: "suggestion",
            fixable: "code",
            schema: [
                {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                        markTypeOnly: { type: "boolean" },
                        typeStyle: { enum: ["declaration", "inline"] },
                        removeUnused: { type: "boolean" },
                        nodeProtocol: { enum: ["add", "remove", "preserve"] },
                        sortSideEffects: { type: "boolean" },
                        hoist: { type: "boolean" },
                        separator: { type: ["string", "null"] },
                    },
                },
            ],
        },
        create(context) {
            const source = context.sourceCode
            const filename = resolve(context.cwd, context.physicalFilename)
            const config = (context.options[0] ?? {}) as ImportOptions
            let decorated = false
            let directEval = false
            let usesJsx = false
            return {
                "JSXElement, JSXFragment"() {
                    usesJsx = true
                },
                Decorator() {
                    decorated = true
                },
                CallExpression(node) {
                    if (node.callee.type === "Identifier" && node.callee.name === "eval") directEval = true
                },
                "Program:exit"(program) {
                    if (!program.body.some(isModule)) return

                    const options = {
                        ...config,
                        markTypeOnly: config.markTypeOnly !== false && !decorated && !directEval && /\.[cm]?tsx?$/iu.test(filename),
                        removeUnused:
                            !!config.removeUnused &&
                            !directEval &&
                            !source
                                .getAllComments()
                                .some(
                                    c =>
                                        c.value.startsWith("*") &&
                                        /@(?:type|param|returns?|typedef|template|extends|implements|satisfies|import)\b/u.test(c.value),
                                ),
                    }

                    const classify = classifyImports(filename)
                    const jsxFactories =
                        usesJsx && (options.removeUnused || options.markTypeOnly) ? configuredJsxFactories(filename, source.getAllComments()) : undefined

                    let section: Row[] = []

                    let previous: Row | undefined

                    function flush() {
                        reportSection(context, section, options, strategy)
                        section = []
                    }

                    for (const node of program.body) {
                        const range = attachedRange(source, node)
                        const entry = isModule(node) ? readEntry(source, node, range, filename, classify, options, jsxFactories) : undefined
                        if (entry && strategy.group) entry.group = strategy.group(entry)

                        const row: Row = { node, previous: previous?.node, range, entry }

                        if (entry?.pinned || (previous && /\S/u.test(source.text.slice(previous.range[1], range[0])))) flush()
                        section.push(row)
                        if (entry?.pinned || (!entry && options.hoist === false)) flush()
                        previous = row
                    }

                    flush()
                },
            }
        },
    })
}
