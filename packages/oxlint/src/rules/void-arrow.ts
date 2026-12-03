import { type ESTree, defineRule } from "@oxlint/plugins"

import { type BoundaryChange, reportBoundaryChanges } from "./source.js"

interface ArrowOptions {
    expressionBodies?: boolean
}

function needsParentheses(expression: ESTree.Expression) {
    switch (expression.type) {
        case "AssignmentExpression":
        case "ArrowFunctionExpression":
        case "BinaryExpression":
        case "ConditionalExpression":
        case "LogicalExpression":
        case "SequenceExpression":
        case "TSAsExpression":
        case "TSSatisfiesExpression":
        case "YieldExpression":
            return true
        default:
            return false
    }
}

export const voidArrow = defineRule({
    meta: {
        type: "suggestion",
        fixable: "code",
        schema: [{ type: "object", additionalProperties: false, properties: { expressionBodies: { type: "boolean" } } }],
    },
    create(context) {
        const source = context.sourceCode
        const expressions = (context.options[0] as ArrowOptions | undefined)?.expressionBodies !== false

        const changes: BoundaryChange[] = []

        return {
            "Program:exit": () => reportBoundaryChanges(context, changes),
            ArrowFunctionExpression(node) {
                const block = node.body
                if (block.type !== "BlockStatement" || block.body.length !== 1) return
                const statement = block.body[0]
                if (source.getCommentsInside(node).length) return

                // A following statement starting with '(' or '[' can become part of the concise body through ASI.
                const next = source.getTokenAfter(block)
                if (next && (["(", "[", "`", "+", "-", "/"].includes(next.value[0]) || next.value === "as" || next.value === "satisfies")) return

                if (statement.type === "ReturnStatement" && !statement.argument) {
                    context.report({ node: block, message: "Use a concise undefined return.", fix: fixer => fixer.replaceText(block, "void 0") })
                    return
                }

                if (!expressions || statement.type !== "ExpressionStatement" || statement.directive != null) return
                const expression = statement.expression
                const prefix = expression.type === "UnaryExpression" && expression.operator === "void" ? "" : "void "
                const parens = needsParentheses(expression)

                changes.push({
                    node: block,
                    message: "Use a concise void arrow body.",
                    open: { range: [block.range[0], expression.range[0]], text: prefix + (parens ? "(" : "") },
                    close: { range: [expression.range[1], block.range[1]], text: parens ? ")" : "" },
                })
            },
        }
    },
})
