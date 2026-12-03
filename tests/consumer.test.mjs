import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { after, before, test } from "node:test"

import { clean, cli, install, lint, pack, read, write } from "./consumer.mjs"

const lintConfig = 'export { default } from "@luzixu/oxlint"\n'
const fmtConfig = 'export { default } from "@luzixu/oxfmt"\n'
const factory = options => `import { defineConfig } from "@luzixu/oxlint"\nexport default defineConfig({ projectDir: import.meta.dirname, ${options} })\n`
const codes = diagnostics => diagnostics.map(d => d.code.replace(/^next\(/u, "nextjs(").replace(/\((.+)\)$/u, "/$1"))
const tscManifestPath = createRequire(import.meta.url).resolve("typescript/package.json")
const tscManifest = JSON.parse(readFileSync(tscManifestPath, "utf8"))
const tscBin = join(dirname(tscManifestPath), tscManifest.bin.tsc)

let fmt, linter, both

before(() => {
    pack()
    fmt = install("fmt-only", ["oxfmt"])
    linter = install("lint-only", ["oxlint"])
    both = install("combined", ["oxlint", "oxfmt"], true)
})

after(clean)

test("standalone Oxfmt can group Markdown imports independently of source files", () => {
    assert.equal(existsSync(join(fmt, "node_modules/oxlint")), false)
    write(fmt, "oxfmt.config.ts", fmtConfig)
    const imports = 'import zebra from "zebra";\r\nimport alpha from "alpha";\r\n'
    const longLine = "a".repeat(100)
    write(fmt, "app.tsx", `${imports}export const render = (value) => {\r\nreturn <div className="p-4 flex h-2">${longLine}{value}</div>;\r\n};\r\n`)
    cli(fmt, "oxfmt", ["app.tsx"])
    const formatted = read(fmt, "app.tsx")
    assert.ok(formatted.startsWith('import zebra from "zebra"\nimport alpha from "alpha"\n'), formatted)
    assert.ok(formatted.includes(`value => {\n    return <div className="flex h-2 p-4">${longLine}{value}</div>\n}`), formatted)
    assert.ok(!formatted.includes("\r"))
    cli(fmt, "oxfmt", ["--check", "app.tsx"])
    const markdown = '```tsx\nimport alpha from "alpha"\n\nimport zebra from "zebra"\n```\n'
    write(fmt, "example.md", markdown)
    cli(fmt, "oxfmt", ["example.md"])
    assert.equal(read(fmt, "example.md"), markdown)

    write(
        fmt,
        "oxfmt.config.ts",
        'import config from "@luzixu/oxfmt"\nexport default { ...config, overrides: [{ files: ["**/*.md"], options: { sortImports: true } }] }\n',
    )

    cli(fmt, "oxfmt", ["example.md"])
    assert.equal(read(fmt, "example.md"), '```tsx\nimport alpha from "alpha"\nimport zebra from "zebra"\n```\n')
    cli(fmt, "oxfmt", ["--check", "example.md", "app.tsx"])
    write(fmt, "oxfmt.config.ts", 'import config from "@luzixu/oxfmt"\nexport default { ...config, sortImports: true }\n')
    cli(fmt, "oxfmt", ["app.tsx"])
    assert.ok(read(fmt, "app.tsx").startsWith('import alpha from "alpha"\nimport zebra from "zebra"'))
})

test("standalone Oxlint loads the plugin through default and native extends configurations", () => {
    assert.equal(existsSync(join(linter, "node_modules/oxfmt")), false)

    const src = `${[
        "export type User = { id: number }",
        "export interface bad_name<param> { value: param }",
        "export function read(value: { id: number }) { return value.id }",
        "export enum Color { Red }",
        "export const enum Size { Small }",
    ].join("\n\n")}\n`

    write(linter, "sample.ts", src)
    const custom = ["luzixu/no-enum", "luzixu/no-enum", "luzixu/no-inline-object-type", "luzixu/type-name", "luzixu/type-name"].sort()

    for (const config of [lintConfig, 'import base from "@luzixu/oxlint"\nexport default { extends: [base] }\n']) {
        write(linter, "oxlint.config.ts", config)
        const ds = lint(linter, linter, ["sample.ts"])

        assert.deepEqual(
            codes(ds)
                .filter(code => custom.includes(code))
                .sort(),
            custom,
            JSON.stringify(ds),
        )

        for (const d of ds.filter(d => d.code.includes("luzixu"))) assert.equal(d.severity, "warning")
    }

    write(linter, "oxlint.config.ts", factory('rules: { "typescript/consistent-type-definitions": "off" }'))
    lint(linter, linter, ["--fix", "sample.ts"])
    assert.equal(read(linter, "sample.ts"), src)

    write(
        linter,
        "oxlint.config.ts",
        'import base from "@luzixu/oxlint"\nexport default { extends: [base], overrides: [{ files: ["**/*.ts"], rules: { "luzixu/no-enum": "off" } }] }\n',
    )

    assert.ok(!codes(lint(linter, linter, ["sample.ts"])).includes("luzixu/no-enum"))
})

const view = "export const list = values => values.map(value => <img src={value} />)\n"
const cjs = "exports = { answer: 42 }\n"

function project(consumer, name, dependencies, options = "") {
    const dir = join(consumer, name)
    write(dir, "package.json", { name, type: "module", dependencies })
    write(dir, "oxlint.config.ts", factory(options))
    return dir
}

test("the shared preset follows Oxlint's native recommendation levels", () => {
    const dir = project(linter, "native-defaults", { next: "*" })

    write(
        dir,
        "server/functions.ts",
        "export function first(value: number) { return Number(arguments[0] ?? value) }\n\n" +
            "export function maximum(values: number[]) { return Math.max.apply(Math, values) }\n\n" +
            "// @ts-ignore\nexport var label = 'value: ' + first(3)\n" +
            "export function exit() { process.exit(0) }\n",
    )

    write(dir, "app/render.tsx", 'export default () => <img src="/image.png" />\n')

    write(
        dir,
        "app/effect.tsx",
        'import { useEffect, useState } from "react"\nexport function State() { const [ready, setReady] = useState(false); useEffect(() => { setReady(true) }, []); return <span>{ready}</span> }\n',
    )

    const files = ["server/functions.ts", "app/render.tsx", "app/effect.tsx"]

    const shared = lint(linter, dir, files)
    write(dir, "oxlint.config.ts", 'export default { plugins: ["typescript", "unicorn", "oxc", "react", "jsx-a11y", "nextjs", "node"] }\n')
    const native = lint(linter, dir, files)

    const recommendation = diagnostics =>
        diagnostics
            .filter(d => /^(?:react|next|nextjs|jsx-a11y)\(/u.test(d.code) && d.code !== "react(set-state-in-effect)")
            .map(d => ({ code: d.code, severity: d.severity }))
            .sort((a, b) => a.code.localeCompare(b.code))

    assert.ok(codes(native).includes("nextjs/no-img-element"))
    assert.ok(codes(native).includes("react/set-state-in-effect"))
    assert.ok(!codes(shared).includes("react/set-state-in-effect"))
    assert.deepEqual(recommendation(shared), recommendation(native))
    assert.ok(codes(shared).includes("eslint/prefer-template"))

    for (const rule of ["eslint/prefer-rest-params", "eslint/prefer-spread", "eslint/no-var", "typescript/ban-ts-comment", "unicorn/no-process-exit"])
        assert.equal(codes(shared).includes(rule), codes(native).includes(rule), rule)
})

test("Node, React and Next activate from the consuming project's declared dependencies", () => {
    for (const { name, deps, checks } of [
        { name: "node-app", deps: {}, checks: [false, false, true] },
        { name: "react-app", deps: { react: "*" }, checks: [true, false, false] },
        { name: "next-app", deps: { next: "*" }, checks: [true, true, false] },
    ]) {
        const dir = project(linter, name, deps, 'node: { rules: { "node/no-exports-assign": "warn" } }')
        write(dir, "view.jsx", view)
        write(dir, "entry.cjs", cjs)
        const ds = codes(lint(linter, dir, ["view.jsx", "entry.cjs"]))

        for (const [index, rule] of ["react/jsx-key", "nextjs/no-img-element", "node/no-exports-assign"].entries())
            assert.equal(ds.includes(rule), checks[index], `${name} ${JSON.stringify(ds)}`)
    }
})

test("nested project configs detect their own manifests from a single root invocation", () => {
    const root = project(linter, "monorepo", {})
    const web = project(root, "apps/web", { next: "*" })
    const api = project(root, "apps/api", {}, 'node: { rules: { "node/no-exports-assign": "warn" } }')

    for (const dir of [web, api]) {
        write(dir, "view.tsx", view)
        write(dir, "entry.cjs", cjs)
    }

    const ds = lint(linter, root, ["apps"])

    for (const { app, rules, excluded } of [
        { app: "web", rules: ["nextjs/no-img-element", "react/jsx-key"], excluded: ["node/no-exports-assign"] },
        { app: "api", rules: ["node/no-exports-assign"], excluded: ["nextjs/no-img-element", "react/jsx-key"] },
    ]) {
        const actual = codes(ds.filter(d => d.filename.replaceAll("\\", "/").includes(`apps/${app}/`)))
        for (const rule of rules) assert.ok(actual.includes(rule), `${app} ${JSON.stringify(ds)}`)
        for (const rule of excluded) assert.ok(!actual.includes(rule), `${app} ${JSON.stringify(ds)}`)
    }
})

test("explicit feature, directory and rule overrides affect actual diagnostics", () => {
    const root = project(
        linter,
        "scopes",
        { next: "*" },
        'react: false, next: { recommended: false, rules: { "nextjs/no-img-element": "error" } }, node: { rules: { "node/no-exports-assign": "warn" } }',
    )

    for (const dir of ["client", "server", "shared", "prisma", "tools", "universal"]) {
        write(root, `${dir}/view.tsx`, view)
        write(root, `${dir}/entry.cjs`, cjs)
    }

    function scoped(dir, ds) {
        return codes(ds.filter(d => d.filename.replaceAll("\\", "/").startsWith(`${dir}/`)))
    }

    const files = ["client", "server", "shared", "prisma", "tools", "universal"]

    const inferred = lint(linter, root, files)
    assert.ok(scoped("client", inferred).includes("nextjs/no-img-element"), JSON.stringify(inferred))

    for (const dir of ["server", "shared", "prisma"]) {
        assert.ok(scoped(dir, inferred).includes("node/no-exports-assign"))
        assert.ok(!scoped(dir, inferred).includes("nextjs/no-img-element"))
    }

    write(
        root,
        "oxlint.config.ts",
        factory(
            'directories: { node: "tools/**", mixed: "universal/**" }, react: false, next: { recommended: false, rules: { "nextjs/no-img-element": "error" } }, node: { rules: { "node/no-exports-assign": "warn" } }',
        ),
    )

    const ds = lint(linter, root, files)
    assert.ok(!codes(ds).includes("react/jsx-key"))
    assert.equal(ds.find(d => d.code.includes("no-img-element")).severity, "error")
    assert.ok(scoped("server", ds).includes("nextjs/no-img-element"))

    assert.deepEqual(
        scoped("tools", ds).filter(rule => rule === "node/no-exports-assign" || rule === "nextjs/no-img-element"),
        ["node/no-exports-assign"],
    )

    for (const rule of ["node/no-exports-assign", "nextjs/no-img-element"]) assert.ok(scoped("universal", ds).includes(rule))

    write(
        root,
        "oxlint.config.ts",
        factory('next: false, react: true, target: "browser", overrides: [{ files: ["client/**"], rules: { "react/jsx-key": "off" } }]'),
    )

    const disabled = lint(linter, root, files)
    assert.ok(!codes(disabled).includes("nextjs/no-img-element"))
    assert.ok(!scoped("client", disabled).includes("react/jsx-key"))
    assert.ok(scoped("server", disabled).includes("react/jsx-key"))
})

test("explicit Node folders in a React project receive Node globals and optional Node rules", () => {
    const dir = project(
        linter,
        "runtime",
        { react: "*" },
        'directories: { node: "scripts/**" }, rules: { "no-undef": "error" }, node: { rules: { "node/no-exports-assign": "warn" } }',
    )

    for (const folder of ["client", "scripts"]) {
        write(dir, `${folder}/scope.js`, "export const globals = [window.name, process.pid]\n")
        write(dir, `${folder}/entry.cjs`, cjs)
    }

    const ds = lint(linter, dir, ["client", "scripts"])

    for (const [folder, missing, present] of [
        ["client", "process", "window"],
        ["scripts", "window", "process"],
    ]) {
        const messages = ds
            .filter(d => d.filename.includes(folder) && d.code.includes("no-undef"))
            .map(d => d.message)
            .join("\n")

        assert.ok(messages.includes(missing) && !messages.includes(present), JSON.stringify(ds))
    }

    assert.deepEqual(
        ds.filter(d => d.code.includes("no-exports-assign")).map(d => d.filename.replaceAll("\\", "/")),
        ["scripts/entry.cjs"],
    )
})

test("render checks apply to React, with HTML accessibility checks confined to web components", () => {
    const image = 'export function Avatar() { return <img src="/avatar.png" /> }\n'
    const clock = "export function Clock() { return <span>{Date.now()}</span> }\n"

    for (const [name, deps, dom] of [
        ["dom-rules", { react: "*" }, true],
        ["native-rules", { "react-native": "*" }, false],
    ]) {
        const dir = project(linter, name, deps)
        write(dir, "image.jsx", image)
        write(dir, "clock.jsx", clock)
        const results = codes(lint(linter, dir, ["image.jsx", "clock.jsx"]))
        assert.ok(results.includes("react/purity"))
        assert.equal(results.includes("jsx-a11y/alt-text"), dom)
    }

    const dir = project(linter, "optional-dom", { next: "*" }, 'react: { rules: { "jsx-a11y/alt-text": "off", "react/purity": "off" } }')
    write(dir, "image.jsx", image)
    write(dir, "clock.jsx", clock)
    const results = codes(lint(linter, dir, ["image.jsx", "clock.jsx"]))
    assert.ok(results.includes("nextjs/no-img-element"))
    assert.ok(!results.includes("jsx-a11y/alt-text") && !results.includes("react/purity"))
})

test("the preset keeps the project's unused binding options and permission for empty blocks", () => {
    const dir = project(linter, "binding-preferences", {})

    write(
        dir,
        "bindings.ts",
        [
            "export const values = { omitted: 1, kept: 2 }",
            "export function use(input: unknown) {",
            "    const { omitted, ...retained } = values",
            "    try {} catch (caught) {}",
            "    const unusedLocal = 2",
            "    return retained",
            "}",
        ].join("\n"),
    )

    const diagnostics = lint(linter, dir, ["bindings.ts"])
    const unused = diagnostics.filter(d => d.code === "eslint(no-unused-vars)")
    assert.equal(unused.length, 1, JSON.stringify(diagnostics))
    assert.match(unused[0].message, /unusedLocal/u)
    assert.equal(unused[0].severity, "warning")
    assert.ok(!codes(diagnostics).includes("eslint/no-empty"))
})

test("aliases resolve through the nearest tsconfig and imports stop at side effects and detached comments", () => {
    const root = project(both, "imports", {})
    write(root, "tsconfig.json", { compilerOptions: { paths: { "@early/*": ["./lost/*"] } } })
    const dir = join(root, "feature")
    write(dir, "tsconfig.json", { extends: "./paths.json" })
    write(dir, "paths.json", { compilerOptions: { paths: { "@early/*": ["./z/*"], "@late/*": ["./a/*"] } } })
    for (const file of ["z/button.ts", "a/logo.svg", "relative-z/index.ts", "relative-a/value.ts"]) write(dir, file, "")

    const groups = [
        "// @license keep this header",
        'import relativeZ from "./relative-z"',
        'import early from "@early/button"',
        'import late from "@late/logo.svg?raw"',
        'import third from "a-package" /* attached',
        "ends here */ /* also attached */",
        'import path from "node:path"',
        "// React declaration",
        'import React from "react"',
        'import relativeA from "./relative-a/value"',
        'import "./setup"',
        'import zed from "z-package"',
        'import dom from "react-dom/client"',
        'import "./last"',
        'export { zee } from "z-package"',
        'export { memo } from "react"',
        "/* pinned section */",
        "",
        'export { alpha } from "a-package"',
        "export default [relativeZ, early, late, third, path, React, relativeA, zed, dom]",
    ]

    write(dir, "entry.ts", `${groups.join("\n")}\n`)
    write(root, "oxfmt.config.ts", fmtConfig)
    const file = "feature/entry.ts"
    lint(both, root, ["--fix", file])
    const sorted = read(root, file)

    const expected = [
        "// @license keep this header",
        "// React declaration",
        'from "react"',
        'from "node:path"',
        'from "a-package" /* attached\nends here */ /* also attached */',
        'from "@late/logo.svg?raw"',
        'from "@early/button"',
        'from "./relative-a/value"',
        'from "./relative-z"',
        'import "./setup"',
        'from "react-dom/client"',
        'from "z-package"',
        'import "./last"',
        'export { memo } from "react"',
        'export { zee } from "z-package"',
        "/* pinned section */",
        'export { alpha } from "a-package"',
    ]

    let end = 0

    for (const token of expected) {
        const start = sorted.indexOf(token, end)
        assert.ok(start >= 0, `${token}\n${sorted}`)
        end = start + token.length
    }

    assert.equal(sorted.match(/also attached/g).length, 1)
    assert.ok(sorted.includes('from "@late/logo.svg?raw"\n\nimport early'))
    assert.ok(sorted.includes('from "./relative-a/value"\n\nimport relativeZ'))
    cli(both, "oxfmt", [file], root)
    const baseline = read(root, file)
    lint(both, root, ["--fix", file])
    assert.equal(read(root, file), baseline)
})

test("the import organizer owns static node prefixes and type markers", () => {
    const dir = project(both, "import-policy", {})
    write(dir, "oxfmt.config.ts", fmtConfig)
    const unsorted =
        'import { Props } from "./props"\nimport fs from "fs"\n\nexport const read = (props: Props) => fs.readFileSync(props.file)\nexport const load = () => import("fs")\n'
    write(dir, "entry.ts", unsorted)
    lint(both, dir, ["--fix", "entry.ts"])
    cli(both, "oxfmt", ["entry.ts"], dir)
    const baseline = read(dir, "entry.ts")
    assert.deepEqual(codes(lint(both, dir, ["entry.ts"])), [])
    assert.match(baseline, /^import fs from "node:fs"\n\nimport (?:type \{ Props \}|\{ type Props \}) from "\.\/props"/u)
    assert.match(baseline, /=> import\("fs"\)/u)
    lint(both, dir, ["--fix", "entry.ts"])
    assert.equal(read(dir, "entry.ts"), baseline)
    write(dir, "entry.ts", unsorted)
    write(dir, "oxlint.config.ts", factory('imports: { nodeProtocol: "preserve", markTypeOnly: false }'))
    lint(both, dir, ["--fix", "entry.ts"])
    assert.ok(read(dir, "entry.ts").startsWith('import fs from "fs"\n\nimport { Props } from "./props"'))
})

test("control and arrow fixes preserve execution, lexical scopes, directives, comments, and blank-line boundaries", () => {
    const dir = project(both, "syntax", {})

    const src = `${[
        "const seen = []",
        "const log = x => { seen.push(x); return 7 }",
        'const callback = () => { log("call") }',
        "let count = 0",
        "const assign = () => { count = 4 }",
        'const logical = () => { false && log("never") }',
        'const sequence = () => { (log("seq"), log("end")) }',
        'const nested = () => { [1].forEach(() => { log("nested") }) }',
        'const directed = () => { "use strict"; log("direct") }',
        'const commented = () => { /* retain */ log("comment") }',
        'for (const flag of [false, true]) if (flag) if (!flag) log("bad"); else log("inner")',
        "if (true) { let x = 3; log(x) }",
        "if (true) { const lexicallyScoped = () => log(0) }",
        'if (true) { log("simple") }',
        "[1].forEach(log)",
        'const asi = () => { log("asi") }',
        "[2].forEach(log)",
        "do { count++ } while (false)",
        "const result = [callback(), assign(), logical(), sequence(), directed(), commented(), asi(), nested()]",
        "console.log(JSON.stringify([seen, count, result.map(x => x === undefined)]))",
    ].join("\n")}\n`

    write(dir, "example.mjs", src)
    const output = () => execFileSync(process.execPath, [join(dir, "example.mjs")], { encoding: "utf8" })
    const before = output()
    lint(both, dir, ["--fix", "example.mjs"])
    const fixed = read(dir, "example.mjs")
    assert.equal(output(), before)

    for (const part of [
        '=> void log("call")',
        "=> void (count = 4)",
        '=> void (false && log("never"))',
        '=> void (log("seq"), log("end"))',
        '"use strict"; log("direct")',
        "/* retain */",
        "if (true) { const lexicallyScoped",
        'if (true) log("simple")',
        "if (flag) { if (!flag)",
        '=> void [1].forEach(() => void log("nested"))',
    ])
        assert.ok(fixed.includes(part), fixed)

    write(
        dir,
        "layout.ts",
        `${[
            "export const one = 1",
            "export interface Model { id: number }",
            "/** data */",
            "export const model = { id: one }",
            "export const ids = [model.id]",
            "export class Store {",
            "    id = one",
            "    /** Gets the id. */",
            "    read() { return this.id }",
            "}",
        ].join("\n")}\n`,
    )

    lint(both, dir, ["--fix", "layout.ts"])
    const layout = read(dir, "layout.ts")

    for (const boundary of [
        "one = 1\n\nexport interface",
        "}\n\n/** data */\nexport const model",
        "}\n\nexport const ids",
        "]\n\nexport class",
        "id = one\n\n    /** Gets the id. */",
    ])
        assert.ok(layout.includes(boundary), layout)
})

test("type-aware lint respects void-returning callbacks and reports deprecated uses", () => {
    const dir = project(both, "typed", {})
    write(dir, "tsconfig.json", { compilerOptions: { strict: true, module: "NodeNext", target: "ES2022" }, include: ["types.ts"] })
    write(dir, "types.ts", "/** @deprecated Use fresh instead. */\nfunction old(): void {}\nexport const run = () => { old() }\n")
    let ds = codes(lint(both, dir, ["--type-aware", "--fix", "types.ts"]))
    assert.ok(read(dir, "types.ts").includes("() => void old()"))

    assert.ok(
        ds.some(rule => rule.endsWith("/no-deprecated")),
        JSON.stringify(ds),
    )

    assert.ok(!ds.some(rule => rule.endsWith("/no-meaningless-void-operator")))
    const fixed = read(dir, "types.ts")
    ds = codes(lint(both, dir, ["--type-aware", "--fix", "types.ts"]))
    assert.equal(read(dir, "types.ts"), fixed)
    assert.ok(ds.some(rule => rule.endsWith("/no-deprecated")))
})

test("both tarballs converge on JS, TS, JSX and TSX after each individual command", () => {
    const dir = project(both, "full", { react: "*" })
    write(dir, "oxfmt.config.ts", fmtConfig)

    const sources = {
        "code.js": 'export const record = (value) => { console.log(value) };\nexport function maybe(ok) { if (ok) { record("ok") } }\n',
        "props.ts": "export interface Props {name:string}\nexport enum Kind { Primary }\n",
        "badge.jsx": 'export const Badge = () => <span className="p-1 flex h-3">ok</span>;\n',
        "view.tsx":
            'import { basename } from "path"\nimport { record } from "./code.js"\nimport { Badge } from "./badge"\nimport { Props } from "./props"\nexport const Item = (props: Props) => <button type="button" onClick={() => record(props.name)} className="p-4 flex h-2">{basename(props.name)}<Badge /></button>;\n',
    }

    const files = Object.keys(sources)
    for (const [name, source] of Object.entries(sources)) write(dir, name, source)
    const snapshot = () => files.map(file => readFileSync(join(dir, file)))
    lint(both, dir, ["--fix", ...files])
    cli(both, "oxfmt", files, dir)
    const baseline = snapshot()
    cli(both, "oxfmt", ["--check", ...files], dir)
    assert.deepEqual(codes(lint(both, dir, files)), ["luzixu/no-enum"])
    assert.ok(read(dir, "code.js").includes("value => void console.log(value)"))
    assert.ok(read(dir, "props.ts").includes("}\n\nexport enum"))
    assert.match(read(dir, "view.tsx"), /import (?:type \{ Props \}|\{ type Props \}) from "\.\/props"/u)
    assert.ok(read(dir, "view.tsx").startsWith('import { basename } from "node:path"'))
    assert.ok(read(dir, "view.tsx").indexOf('from "./badge"') < read(dir, "view.tsx").indexOf('from "./code.js"'))
    assert.ok(read(dir, "badge.jsx").includes('className="flex h-3 p-1"'))
    assert.ok(read(dir, "view.tsx").includes('className="flex h-2 p-4"'))
    lint(both, dir, ["--fix", ...files])
    assert.deepEqual(snapshot(), baseline, "oxlint changed Oxfmt output")
    cli(both, "oxfmt", files, dir)
    assert.deepEqual(snapshot(), baseline, "Oxfmt changed Oxlint output")
})

test("removing or hoisting imports preserves ASI, directives, attributes and ownership of comments", () => {
    const dir = project(both, "hoist-boundaries", {}, "imports: { removeUnused: true }")
    write(dir, "dep.mjs", "export const n = 1\n")

    const source = [
        '"use client"',
        'import { n } from "./dep.mjs"',
        "const trace = []",
        "const action = () => trace.push(n)",
        "action()",
        'import { n as later } from "./dep.mjs"',
        "[42].forEach(x => trace.push(x + later))",
        "console.log(JSON.stringify(trace))",
    ].join("\n")

    write(dir, "entry.mjs", source)
    const run = () => execFileSync(process.execPath, [join(dir, "entry.mjs")], { encoding: "utf8" })
    const before = run()
    lint(both, dir, ["--fix", "entry.mjs"])
    assert.equal(run(), before)
    assert.ok(read(dir, "entry.mjs").startsWith('"use client"'))
    write(dir, "attrs.ts", 'import data from "./a.json" with { type: "json" }\nimport { gone } from "./b"\nexport { data }\n')
    lint(both, dir, ["--fix", "attrs.ts"])
    assert.ok(read(dir, "attrs.ts").includes('with { type: "json" }'))
    write(dir, "oxlint.config.ts", factory("imports: { removeUnused:true, hoist:false }"))

    write(
        dir,
        "isolated.mjs",
        'const steps = []\nconst action = () => steps.push(1)\naction()\nimport { n } from "./dep.mjs"\n[42].forEach(x => steps.push(x))\nconsole.log(JSON.stringify(steps))\n',
    )

    lint(both, dir, ["--fix", "isolated.mjs"])
    assert.ok(!read(dir, "isolated.mjs").includes("import"))
    assert.equal(execFileSync(process.execPath, [join(dir, "isolated.mjs")], { encoding: "utf8" }).trim(), "[1,42]")
    write(dir, "alone.ts", 'import { gone } from "./dep.mjs"\n')
    lint(both, dir, ["--fix", "alone.ts"])
    assert.equal(read(dir, "alone.ts"), "")
})

test("layout policies cover multiline groups, class modes and dangerous nested control scopes", () => {
    const dir = project(both, "layout-options", {})
    write(dir, "oxfmt.config.ts", fmtConfig)

    write(
        dir,
        "options.ts",
        [
            "export function one() { return 1 }",
            "export class Empty {}",
            "export function two() { return 2 }",
            "export const result = one(",
            ")",
            "export const last = 3",
        ].join("\n"),
    )

    write(dir, "oxlint.config.ts", factory('rules: { "luzixu/structure-padding": ["warn", { rules:["classes"],classMode:"always",scope:"top-level" }] }'))
    lint(both, dir, ["--fix", "options.ts"])
    assert.match(read(dir, "options.ts"), /\n\nexport class Empty \{\}\n\nexport function/u)
    write(dir, "nested.mjs", "let hits = 0\nif (false) while (true) { if (false) hits++ } else hits = 1\nconsole.log(hits)\n")
    write(dir, "oxlint.config.ts", factory('rules: { "luzixu/control-braces": ["warn", {nested:"remove"}] }'))
    lint(both, dir, ["--fix", "nested.mjs"])
    assert.equal(execFileSync(process.execPath, [join(dir, "nested.mjs")], { encoding: "utf8" }).trim(), "1")
})

test("ordinary lint picks up type-aware root configuration and explicit JS and React style rules", () => {
    assert.ok(existsSync(join(both, "node_modules", "oxlint-tsgolint", "package.json")))
    assert.equal(existsSync(join(both, "node_modules", "tsrs")), false)
    const dir = project(both, "personal-defaults", { react: "*", "oxlint-tsgolint": "*" }, "react:{recommended:false}")
    write(dir, "tsconfig.json", { compilerOptions: { strict: true, module: "NodeNext", target: "ES2022" }, include: ["types.ts"] })
    write(dir, "types.ts", "/** @deprecated use fresh */\nexport function legacy() { return 1 }\nexport const n = legacy()\n")

    write(
        dir,
        "app.jsx",
        "export class lowercase {}\nexport const App = () => <><div></div></>\nexport const List = rows => rows.map(row => <span>{row}</span>)\n",
    )

    const diagnostics = codes(lint(both, dir, ["types.ts", "app.jsx"]))

    for (const rule of ["typescript/no-deprecated", "luzixu/type-name", "react/jsx-fragments", "react/self-closing-comp"])
        assert.ok(diagnostics.includes(rule), JSON.stringify(diagnostics))

    assert.ok(!diagnostics.includes("react/jsx-key"))

    write(dir, "oxlint.config.ts", factory('typeAware:false, ignores:"app.jsx"'))
    assert.ok(!codes(lint(both, dir, ["types.ts", "app.jsx"])).includes("typescript/no-deprecated"))
})

test("custom grouping, sorting and separator comments converge", () => {
    const dir = project(both, "custom-strategy", {}, 'importPlugin: "./policy.mjs"')

    write(
        dir,
        "policy.mjs",
        [
            'import { createPlugin } from "@luzixu/oxlint/plugin"',
            "export default createPlugin({",
            ' group: item => item.path.startsWith(".") ? "local" : "packages",',
            " compareGroups: (a, b) => Number(b.exported) - Number(a.exported) || b.group.localeCompare(a.group),",
            " compareDeclarations: (a, b) => b.path.localeCompare(a.path),",
            " compareMembers: (a, b) => b.local.localeCompare(a.local),",
            ' separator: item => "// " + item.group,',
            "})",
        ].join("\n"),
    )

    write(
        dir,
        "main.ts",
        'import { a, z } from "./local"\nimport aPkg from "a"\nimport bPkg from "b"\nexport { extra } from "lib"\nexport const out = [a,z,aPkg,bPkg]\n',
    )

    write(dir, "oxfmt.config.ts", fmtConfig)
    lint(both, dir, ["--fix", "main.ts"])
    cli(both, "oxfmt", ["main.ts"], dir)
    const baseline = read(dir, "main.ts")
    assert.ok(baseline.startsWith('export { extra } from "lib"'), baseline)
    assert.ok(baseline.includes('import bPkg from "b"\nimport aPkg from "a"\n\n// local\nimport { z, a }'), baseline)
    lint(both, dir, ["--fix", "main.ts"])
    assert.equal(read(dir, "main.ts"), baseline)
    write(dir, "header.ts", '// local\nimport aPkg from "a"\nimport { a } from "./local"\nexport const out = [a, aPkg]\n')
    lint(both, dir, ["--fix", "header.ts"])
    const header = read(dir, "header.ts")
    assert.ok(header.startsWith('// local\nimport aPkg from "a"'), header)
    assert.equal(header.match(/\/\/ local/gu)?.length, 2)
    lint(both, dir, ["--fix", "header.ts"])
    assert.equal(read(dir, "header.ts"), header)
})

test("brace modes preserve dangling else, simplify bare returns and handle multiline bodies", () => {
    const dir = project(
        both,
        "control-policy",
        {},
        'rules: { "luzixu/control-braces": ["warn",{nested:"remove",multiline:"add"}], "luzixu/void-arrow":["warn",{expressionBodies:false}] }',
    )

    write(dir, "oxfmt.config.ts", fmtConfig)

    write(
        dir,
        "main.mjs",
        [
            "let hits = 0",
            "if (true) { while (false) { if (false) hits++; } } else hits = 100",
            "if (true) { while (false) hits++ }",
            "if (true) consume({",
            "    a: 2,",
            "    b: 3,",
            "})",
            "function consume(value) { hits += value.a }",
            "const empty = (undefined) => { return }",
            "const kept = () => { consume({a:1}) }",
            "console.log(JSON.stringify([hits, empty(42), kept()]))",
        ].join("\n"),
    )

    const run = () => execFileSync(process.execPath, [join(dir, "main.mjs")], { encoding: "utf8" })
    const before = run()
    lint(both, dir, ["--fix", "main.mjs"])
    cli(both, "oxfmt", ["main.mjs"], dir)
    const fixed = read(dir, "main.mjs")
    assert.equal(run(), before)
    assert.match(fixed, /undefined => void 0/u)
    assert.match(fixed, /if \(true\)\s+while \(false\) hits\+\+/u)
    assert.match(fixed, /if \(true\) \{\s+consume\(\{/u)
    assert.match(fixed, /const kept = \(\) => \{/u)
})

test("imports merge, hoist and mark bound names within side-effect boundaries", () => {
    const dir = project(both, "import-policy", {})
    write(dir, "oxfmt.config.ts", fmtConfig)

    write(
        dir,
        "main.ts",
        [
            'import { zed, used as local } from "./values"',
            "export const first = 1",
            'import { Shape, alpha } from "./values"',
            'import "./setup"',
            'import { tail } from "./values"',
            'export { type Z, type A } from "./public"',
            "export const run = (x: Shape) => [zed, local, alpha, tail, x]",
        ].join("\n"),
    )

    lint(both, dir, ["--fix", "main.ts"])
    cli(both, "oxfmt", ["main.ts"], dir)
    const fixed = read(dir, "main.ts")
    assert.ok(fixed.startsWith('import { type Shape, alpha, used as local, zed } from "./values"'), fixed)
    assert.ok(fixed.indexOf('import "./setup"') < fixed.indexOf("import { tail }"), fixed)
    assert.ok(fixed.indexOf('export type { A, Z } from "./public"') < fixed.indexOf("export const first"), fixed)
    assert.deepEqual(codes(lint(both, dir, ["main.ts"])), [])
    lint(both, dir, ["--fix", "main.ts"])
    assert.equal(read(dir, "main.ts"), fixed)
    cli(both, "oxfmt", ["--check", "main.ts"], dir)
    write(dir, "oxlint.config.ts", factory('imports: { removeUnused: true, nodeProtocol: "remove", typeStyle: "inline", sortSideEffects: true, hoist: false }'))

    write(
        dir,
        "options.ts",
        [
            'import type { Shape } from "./types"',
            'import { basename, dirname } from "node:path"',
            'import "z-setup"',
            'import "a-setup"',
            "export const run = (x: Shape) => basename(x.name)",
            'import "node:test"',
        ].join("\n"),
    )

    lint(both, dir, ["--fix", "options.ts"])
    const custom = read(dir, "options.ts")
    for (const expected of ['import { basename } from "path"', "import { type Shape }", 'import "node:test"']) assert.ok(custom.includes(expected), custom)
    assert.ok(custom.indexOf('"a-setup"') < custom.indexOf('"z-setup"'), custom)
    assert.ok(custom.indexOf("export const run") < custom.indexOf('"node:test"'), custom)
    assert.ok(!custom.includes("dirname"))
})

test("import rewrites retain decorator metadata, JSX, TS runtime references, JSDoc and specifier comments", () => {
    const dir = project(both, "import-safety", {}, "imports: { removeUnused: true }")

    write(dir, "tsconfig.json", {
        compilerOptions: { module: "NodeNext", target: "ES2022", experimentalDecorators: true, emitDecoratorMetadata: true, types: [] },
        include: ["service.ts", "controller.ts"],
    })

    write(dir, "service.ts", "export class Service { value = 1 }\n")

    write(
        dir,
        "controller.ts",
        'import { Service } from "./service.js"\nfunction dec(_value: unknown) {}\n@dec\nexport class Controller { constructor(service: Service) {} }\n',
    )

    lint(both, dir, ["--fix", "controller.ts"])
    assert.ok(read(dir, "controller.ts").includes('import { Service } from "./service.js"'))
    execFileSync(process.execPath, [tscBin, "-p", dir], { cwd: dir })

    write(
        dir,
        "verify.mjs",
        'import { Service } from "./service.js"\nlet actual\nReflect.metadata = (key, values) => () => { if (key === "design:paramtypes") actual = values[0] }\nawait import("./controller.js")\nif (actual !== Service) throw Error("Lost constructor metadata")\n',
    )

    execFileSync(process.execPath, [join(dir, "verify.mjs")], { cwd: dir })

    write(
        dir,
        "usage.tsx",
        [
            'import { A, B, C, D, E, Widget, Gone, T } from "./a"',
            "export type Q = typeof A.member",
            "export type { T }",
            "namespace N { export import Alias = B.Member }",
            "enum Enum { X = C }",
            "class Model { constructor(public v = D) {} }",
            "export const view = <Widget v={E}/>",
        ].join("\n"),
    )

    lint(both, dir, ["--fix", "usage.tsx"])
    const used = read(dir, "usage.tsx").split("\n")[0]
    for (const name of ["type A", "type T", "B", "C", "D", "E", "Widget"]) assert.ok(used.includes(name), used)
    for (const name of ["type B", "type C", "type D", "type E", "type Widget", "Gone"]) assert.ok(!used.includes(name), used)
    write(dir, "pragma.tsx", '/** @jsx h */\n/** @jsxFrag Frag */\nimport { h, Frag, gone } from "preact"\nexport const view = <><span /></>\n')
    lint(both, dir, ["--fix", "pragma.tsx"])
    assert.ok(read(dir, "pragma.tsx").includes('import { Frag, h } from "preact"'))
    write(dir, "factory/tsconfig.json", { compilerOptions: { jsx: "react", jsxFactory: "preact.h" } })
    write(dir, "factory/view.tsx", 'import { preact, unused } from "factory"\nexport type H = typeof preact.h\nexport const view = <span />\n')
    lint(both, dir, ["--fix", "factory/view.tsx"])
    assert.ok(read(dir, "factory/view.tsx").includes('import { preact } from "factory"'))
    write(dir, "comments.ts", 'import {\n // explain the import\n kept,\n unused,\n z,\n a\n} from "./x"\nexport const result = [z, a]\n')
    lint(both, dir, ["--fix", "comments.ts"])
    const comments = read(dir, "comments.ts")
    assert.ok(comments.includes("// explain the import") && comments.includes("kept") && !comments.includes("unused"), comments)
    write(dir, "docs.js", 'import { Model } from "./types"\n/** @param {Model} value */\nexport const id = value => value\n')
    lint(both, dir, ["--fix", "docs.js"])
    assert.ok(read(dir, "docs.js").includes("import { Model }"))
})
