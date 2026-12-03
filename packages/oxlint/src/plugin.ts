import { type Plugin, definePlugin } from "@oxlint/plugins"

import { controlBraces } from "./rules/control-braces.js"
import type { ImportStrategy } from "./rules/import-declarations.js"
import { createImportRule } from "./rules/import-groups.js"
import { structurePadding } from "./rules/structure-padding.js"
import { noEnum, noInlineObjectType, typeName } from "./rules/types.js"
import { voidArrow } from "./rules/void-arrow.js"

export type { ImportInfo, ImportMember, ImportStrategy } from "./rules/import-declarations.js"

export function createPlugin(imports: ImportStrategy = {}): Plugin {
    return definePlugin({
        meta: { name: "luzixu" },
        rules: {
            "import-groups": createImportRule(imports),
            "structure-padding": structurePadding,
            "control-braces": controlBraces,
            "void-arrow": voidArrow,
            "no-inline-object-type": noInlineObjectType,
            "no-enum": noEnum,
            "type-name": typeName,
        },
    })
}

export default createPlugin()
