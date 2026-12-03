import { type ESTree, defineRule } from "@oxlint/plugins"

import { requireBlankLine } from "./source.js"

const defaultRules = [
    "types",
    "interfaces",
    "enums",
    "classes",
    "object-array-literals",
    "property-method-boundaries",
    "multiline-blocks",
    "multiline-expressions",
    "multiline-class-members",
]

const blockKinds = new Set([
    "BlockStatement",
    "IfStatement",
    "ForStatement",
    "ForInStatement",
    "ForOfStatement",
    "WhileStatement",
    "DoWhileStatement",
    "TryStatement",
    "SwitchStatement",
    "FunctionDeclaration",
    "TSModuleDeclaration",
])

const expressionKinds = new Set([
    "TemplateLiteral",
    "TaggedTemplateExpression",
    "ArrowFunctionExpression",
    "FunctionExpression",
    "ClassExpression",
    "JSXElement",
    "JSXFragment",
    "CallExpression",
    "NewExpression",
])

interface PaddingOptions {
    rules?: string[]
    scope?: "all" | "top-level"
    mode?: "around" | "between"
    classMode?: "multiline" | "always"
}

function literal(node: ESTree.Node | null) {
    return node?.type === "ArrayExpression" || node?.type === "ObjectExpression"
}

function matches(node: ESTree.Node, selected: Set<string>, classMode: PaddingOptions["classMode"]): boolean {
    if ((node.type === "ExportNamedDeclaration" || node.type === "ExportDefaultDeclaration") && node.declaration)
        return matches(node.declaration, selected, classMode)

    const multiline = node.loc.start.line !== node.loc.end.line

    function expression(expr: ESTree.Node | null) {
        return (
            !!expr &&
            ((selected.has("object-array-literals") && literal(expr)) || (selected.has("multiline-expressions") && multiline && expressionKinds.has(expr.type)))
        )
    }

    switch (node.type) {
        case "TSTypeAliasDeclaration":
            return selected.has("types")
        case "TSInterfaceDeclaration":
            return selected.has("interfaces")
        case "TSEnumDeclaration":
            return selected.has("enums")
        case "ClassDeclaration":
            return selected.has("classes") && (classMode === "always" || multiline || node.body.body.length > 0)
        case "VariableDeclaration":
            return node.declarations.some(decl => expression(decl.init))
        case "ExpressionStatement":
            return expression(node.expression)
        default:
            if (memberKind(node))
                return selected.has("multiline-class-members") && (multiline || (node.type === "MethodDefinition" && !!node.value.body?.body.length))
            if (blockKinds.has(node.type))
                return selected.has("multiline-blocks") && (multiline || (node.type === "FunctionDeclaration" && !!node.body?.body.length))
            return expression(node)
    }
}

function memberKind(node: ESTree.Node) {
    switch (node.type) {
        case "MethodDefinition":
        case "TSAbstractMethodDefinition":
            return "method"
        case "PropertyDefinition":
        case "TSAbstractPropertyDefinition":
            return "property"
        default:
            return undefined
    }
}

export const structurePadding = defineRule({
    meta: {
        type: "layout",
        fixable: "whitespace",
        schema: [
            {
                type: "object",
                properties: {
                    rules: { type: "array", items: { enum: defaultRules }, uniqueItems: true },
                    scope: { enum: ["all", "top-level"] },
                    mode: { enum: ["around", "between"] },
                    classMode: { enum: ["always", "multiline"] },
                },
                additionalProperties: false,
            },
        ],
    },
    create(context) {
        const options = (context.options[0] ?? {}) as PaddingOptions
        const selected = new Set(options.rules ?? defaultRules)

        function visit(container: ESTree.Program | ESTree.BlockStatement | ESTree.StaticBlock | ESTree.TSModuleBlock | ESTree.ClassBody) {
            if (options.scope === "top-level" && container.type !== "Program") return
            const body = container.body.filter(node => node.type !== "EmptyStatement")
            if (body.some(node => node.type === "ExpressionStatement" && node.directive != null)) return

            for (let i = 1; i < body.length; i++) {
                const left = body[i - 1]
                const right = body[i]
                const leftMatches = matches(left, selected, options.classMode)
                const rightMatches = matches(right, selected, options.classMode)
                const leftMember = memberKind(left)
                const rightMember = memberKind(right)
                const memberBoundary = selected.has("property-method-boundaries") && leftMember && rightMember && leftMember !== rightMember

                if (memberBoundary || (options.mode === "between" ? leftMatches && rightMatches : leftMatches || rightMatches))
                    requireBlankLine(context, left, right)
            }
        }

        return { Program: visit, BlockStatement: visit, TSModuleBlock: visit, StaticBlock: visit, ClassBody: visit }
    },
})
