import type { DummyRuleMap } from "oxlint"

export const baseRules: DummyRuleMap = {
    "no-empty": "off",
    "no-extra-boolean-cast": "off",
    "no-unused-vars": ["warn", { args: "none", caughtErrors: "none", ignoreRestSiblings: true }],
    "prefer-const": ["warn", { destructuring: "any" }],
    "prefer-template": "warn",
    "prefer-arrow-callback": "warn",
    "arrow-body-style": ["warn", "as-needed"],
    "typescript/no-explicit-any": "off",
    "typescript/no-empty-object-type": "off",
    "typescript/no-non-null-asserted-optional-chain": "off",
    "typescript/consistent-type-definitions": ["warn", "interface"],
    // The organizer checks value usages and decorator metadata before changing import kinds.
    "typescript/consistent-type-imports": "off",
    // The organizer applies the configured prefix policy to static imports and re-exports.
    "unicorn/prefer-node-protocol": "off",
    // The project explicitly uses void to preserve a callback's runtime return value.
    "typescript/no-meaningless-void-operator": "off",
    "luzixu/structure-padding": "warn",
    "luzixu/control-braces": "warn",
    "luzixu/void-arrow": "warn",
    "luzixu/type-name": "warn",
}

export const typeRules: DummyRuleMap = {
    "luzixu/no-inline-object-type": "warn",
    "luzixu/no-enum": "warn",
}

export const reactRules: DummyRuleMap = {
    "react/jsx-fragments": ["warn", "element"],
    "react/self-closing-comp": ["warn", { component: true, html: true }],
    "react/set-state-in-effect": "off",
    "react/only-export-components": "off",
}
