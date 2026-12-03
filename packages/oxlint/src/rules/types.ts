import { type ESTree, defineRule } from "@oxlint/plugins"

export const noInlineObjectType = defineRule({
    create(context) {
        return {
            TSTypeLiteral(node) {
                if (node.parent.type === "TSTypeAliasDeclaration" && node.parent.typeAnnotation === node) return
                context.report({ node, message: "Avoid inline object type literals. Define a type or interface first." })
            },
        }
    },
})

export const noEnum = defineRule({
    create(context) {
        return {
            TSEnumDeclaration(node) {
                context.report({ node, message: "Avoid enums. Use an as const object and infer its value type instead." })
            },
        }
    },
})

export const typeName = defineRule({
    create(context) {
        function check(id: ESTree.BindingIdentifier | null) {
            if (!id) return
            const name = id.name

            if (name[0] !== name[0].toUpperCase() || name.includes("_"))
                context.report({ node: id, message: "Type name '{{name}}' should use PascalCase.", data: { name } })
        }

        return {
            ClassDeclaration: node => check(node.id),
            ClassExpression: node => check(node.id),
            TSInterfaceDeclaration: node => check(node.id),
            TSEnumDeclaration: node => check(node.id),
            TSTypeAliasDeclaration: node => check(node.id),
            TSTypeParameter: node => check(node.name),
        }
    },
})
