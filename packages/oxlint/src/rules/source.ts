import type { Context, ESTree, Range, SourceCode } from "@oxlint/plugins"

export interface BoundaryChange {
    node: ESTree.Node
    message: string
    open: Edit
    close: Edit
}

/** Keep matching delimiters atomic. Nesting otherwise gives Oxlint overlapping fixes. */
export function reportBoundaryChanges(context: Context, changes: BoundaryChange[]) {
    changes.sort((a, b) => a.open.range[0] - b.open.range[0] || b.close.range[1] - a.close.range[1])
    let i = 0

    while (i < changes.length) {
        const outer = changes[i++]

        const edits = [outer.open, outer.close]

        while (i < changes.length && changes[i].open.range[0] < outer.close.range[1]) {
            const nested = changes[i++]
            edits.push(nested.open, nested.close)
        }

        context.report({
            node: outer.node,
            message: outer.message,
            fix: fixer => edits.map(edit => fixer.replaceTextRange(edit.range, edit.text)),
        })
    }
}

const fileDirective =
    /@(?:license|preserve|ts-(?:no)?check|jsx(?:Frag|Runtime|ImportSource)?\b|flow\b)|copyright|^\s*(?:eslint|oxlint)-(?:disable(?!-(?:next-)?line)|enable)\b|^\s*(?:#?region|#?endregion)\b/i

/** Move adjacent leading comments and same-line trailing comments with their declaration. */
export function attachedRange(source: SourceCode, node: ESTree.Node): Range {
    let [start, end] = node.range
    let startLine = node.loc.start.line
    let endLine = node.loc.end.line
    const previousToken = source.getTokenBefore(node)
    const before = source.getCommentsBefore(node)
    let trailingLine = previousToken?.loc.end.line
    let leadingStart = 0

    while (leadingStart < before.length && before[leadingStart].loc.start.line === trailingLine) {
        trailingLine = before[leadingStart].loc.end.line
        leadingStart++
    }

    for (let i = before.length - 1; i >= leadingStart; i--) {
        const comment = before[i]
        if (comment.type === "Shebang" || fileDirective.test(comment.value) || startLine - comment.loc.end.line > 1) break
        start = comment.range[0]
        startLine = comment.loc.start.line
    }

    for (const comment of source.getCommentsAfter(node)) {
        if (comment.loc.start.line !== endLine || fileDirective.test(comment.value)) break
        end = comment.range[1]
        endLine = comment.loc.end.line
    }

    return [start, end]
}

export function newline(source: SourceCode) {
    return source.text.includes("\r\n") ? "\r\n" : "\n"
}

export interface Edit {
    range: Range
    text: string
}

/** Trim shared ASCII edges so other rules can fix unchanged tokens in the same declaration. */
export function changedRange(source: SourceCode, range: Range, text: string): Edit | undefined {
    const old = source.text.slice(...range)
    if (old === text) return
    const limit = Math.min(old.length, text.length)
    let prefix = 0
    let suffix = 0
    while (prefix < limit && old.charCodeAt(prefix) < 128 && old[prefix] === text[prefix]) prefix++
    while (prefix + suffix < limit && old.charCodeAt(old.length - 1 - suffix) < 128 && old.at(-1 - suffix) === text.at(-1 - suffix)) suffix++
    return { range: [range[0] + prefix, range[1] - suffix], text: text.slice(prefix, text.length - suffix) }
}

export function blankLineEdit(source: SourceCode, left: ESTree.Node, right: ESTree.Node) {
    const start = attachedRange(source, left)[1]
    const end = attachedRange(source, right)[0]
    const gap = source.text.slice(start, end)
    if (end < start || /\S/u.test(gap) || gap.split(/\r\n|[\n\r\u2028\u2029]/u).length === 3) return
    const indent = /^[\t ]*/u.exec(source.lines[right.loc.start.line - 1])![0]
    return changedRange(source, [start, end], newline(source).repeat(2) + indent)
}

/** Only replace whitespace, retaining the indentation before the next token or its doc comment. */
export function requireBlankLine(context: Context, left: ESTree.Node, right: ESTree.Node) {
    const edit = blankLineEdit(context.sourceCode, left, right)
    if (!edit) return

    context.report({
        node: right,
        message: "Separate these declarations with one blank line.",
        fix: fixer => fixer.replaceTextRange(edit.range, edit.text),
    })
}
