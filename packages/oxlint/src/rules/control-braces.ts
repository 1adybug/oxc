import { type ESTree, defineRule } from "@oxlint/plugins"

import { type BoundaryChange, reportBoundaryChanges } from "./source.js"

const controls = new Set([
    "IfStatement",
    "ForStatement",
    "ForInStatement",
    "ForOfStatement",
    "WhileStatement",
    "DoWhileStatement",
    "TryStatement",
    "SwitchStatement",
])

const simpleStatements = new Set(["ExpressionStatement", "BreakStatement", "ContinueStatement", "DebuggerStatement", "ReturnStatement", "ThrowStatement"])

type Mode = "add" | "remove" | "preserve"

interface BraceOptions {
    nested?: Mode
    multiline?: Mode
}

function mayCaptureElse(node: ESTree.Statement): boolean {
    switch (node.type) {
        case "IfStatement":
            return !node.alternate || mayCaptureElse(node.alternate)
        case "ForStatement":
        case "ForInStatement":
        case "ForOfStatement":
        case "WhileStatement":
        case "WithStatement":
        case "LabeledStatement":
            return mayCaptureElse(node.body)
        // Consider simultaneous fixes inside a single-statement block.
        case "BlockStatement":
            return node.body.length === 1 && mayCaptureElse(node.body[0])
        default:
            return false
    }
}

function exposesElse(block: ESTree.BlockStatement, statement: ESTree.Statement) {
    if (!mayCaptureElse(statement)) return false
    let child: ESTree.Node = block

    for (;;) {
        const parent: ESTree.Node | null = child.parent
        if (!parent) return false

        if (parent.type === "IfStatement") {
            if (parent.consequent === child && parent.alternate) return true
        } else if (!(
            "body" in parent &&
            parent.body === child &&
            ["WhileStatement", "ForStatement", "ForOfStatement", "ForInStatement", "WithStatement", "LabeledStatement"].includes(parent.type)
        ))
            return false

        child = parent
    }
}

function endsWithBlock(statement: ESTree.Statement): boolean {
    switch (statement.type) {
        case "IfStatement":
            return endsWithBlock(statement.alternate ?? statement.consequent)
        case "ForStatement":
        case "ForInStatement":
        case "ForOfStatement":
        case "WhileStatement":
        case "WithStatement":
        case "LabeledStatement":
            return endsWithBlock(statement.body)
        case "BlockStatement":
        case "SwitchStatement":
        case "TryStatement":
        case "FunctionDeclaration":
        case "ClassDeclaration":
            return true
        default:
            return false
    }
}

export const controlBraces = defineRule({
    meta: {
        type: "suggestion",
        fixable: "code",
        schema: [
            {
                type: "object",
                additionalProperties: false,
                properties: { nested: { enum: ["add", "remove", "preserve"] }, multiline: { enum: ["add", "remove", "preserve"] } },
            },
        ],
    },
    create(context) {
        const source = context.sourceCode
        const options = (context.options[0] ?? {}) as BraceOptions

        const changes: BoundaryChange[] = []

        function check(body: ESTree.Statement | null, elseBranch = false) {
            if (!body) return
            const block = body.type === "BlockStatement" ? body : undefined
            if (block && (block.body.length !== 1 || source.getCommentsInside(block).length)) return
            const statement = block ? block.body[0] : body
            const nested = controls.has(statement.type)
            if (!nested && !simpleStatements.has(statement.type) && !(statement.type === "VariableDeclaration" && statement.kind === "var")) return
            const multiline = statement.loc.start.line !== statement.loc.end.line
            const mode = nested ? (options.nested ?? "add") : multiline ? (options.multiline ?? "add") : "remove"

            if (!block) {
                if (mode !== "add" || (elseBranch && statement.type === "IfStatement")) return

                changes.push({
                    node: body,
                    message: "Wrap this control body in braces.",
                    open: { range: [body.range[0], body.range[0]], text: "{ " },
                    close: { range: [body.range[1], body.range[1]], text: " }" },
                })

                return
            }

            if (mode !== "remove") return
            if (exposesElse(block, statement)) return
            const next = source.getTokenAfter(body)
            const prefix = /\s/u.test(source.text[body.range[0] - 1] ?? "") ? "" : " "
            const last = source.getLastToken(statement)?.value
            const terminator = next && next.value !== "}" && last !== ";" && !endsWithBlock(statement) ? ";" : ""

            changes.push({
                node: body,
                message: "Omit braces around a single statement.",
                open: { range: [body.range[0], statement.range[0]], text: prefix },
                close: { range: [statement.range[1], body.range[1]], text: terminator },
            })
        }

        return {
            "Program:exit": () => reportBoundaryChanges(context, changes),
            IfStatement(node) {
                check(node.consequent)
                check(node.alternate, true)
            },
            ForStatement: node => check(node.body),
            ForInStatement: node => check(node.body),
            ForOfStatement: node => check(node.body),
            WhileStatement: node => check(node.body),
            DoWhileStatement: node => check(node.body),
            BlockStatement(node) {
                if (
                    options.nested === "remove" &&
                    ["Program", "BlockStatement", "SwitchCase", "StaticBlock", "TSModuleBlock"].includes(node.parent.type) &&
                    node.body.length === 1 &&
                    controls.has(node.body[0].type)
                )
                    check(node)
            },
        }
    },
})
