import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, delimiter, dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const workspace = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
export const scratch = mkdtempSync(join(realpathSync(tmpdir()), "luzixu-oxc-"))
const artifacts = join(scratch, "tarballs")
const tarballs = new Map()

export function write(dir, name, contents) {
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, typeof contents === "string" ? contents : JSON.stringify(contents, null, 2))
}

export function read(dir, name) {
    return readFileSync(join(dir, name), "utf8")
}

function run(command, args, cwd, statuses = [0], env = process.env) {
    const result = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 8 * 1024 * 1024, env: { ...env, NO_COLOR: "1" } })
    if (result.error) throw result.error
    assert.ok(statuses.includes(result.status), [`${command} ${args.join(" ")}`, cwd, result.stdout, result.stderr].join("\n"))
    return result.stdout
}

function pnpm(args, cwd) {
    const cli = process.env.npm_execpath
    if (cli && /\.[cm]?js$/iu.test(cli) && /pnpm/iu.test(cli)) return run(process.execPath, [cli, ...args], cwd)
    return run("pnpm", args, cwd)
}

export function pack() {
    mkdirSync(artifacts)

    for (const tool of ["oxfmt", "oxlint"]) {
        const dir = join(root, "packages", tool)
        pnpm(["pack", "--pack-destination", artifacts], dir)
        const { version } = JSON.parse(read(dir, "package.json"))
        tarballs.set(tool, join(artifacts, `luzixu-${tool}-${version}.tgz`))
    }
}

export function install(name, tools, typeAware = false) {
    const dir = join(scratch, name)

    const devDependencies = {}

    for (const tool of tools) {
        devDependencies[tool] = workspace.devDependencies[tool]
        devDependencies[`@luzixu/${tool}`] = `file:${relative(dir, tarballs.get(tool)).replaceAll("\\", "/")}`
    }

    if (typeAware) {
        devDependencies["oxlint-tsgolint"] = workspace.devDependencies["oxlint-tsgolint"]
        devDependencies.typescript = workspace.devDependencies.typescript
    }

    write(dir, "package.json", { name, private: true, type: "module", packageManager: workspace.packageManager, devDependencies })
    pnpm(["install", "--prefer-offline", "--ignore-scripts"], dir)
    return dir
}

export function cli(consumer, tool, args, cwd = consumer, statuses) {
    const env = { ...process.env }

    const key = Object.keys(env).find(name => name.toUpperCase() === "PATH") ?? "PATH"
    const paths = env[key].split(delimiter).filter(path => resolve(path) !== join(root, "node_modules", ".bin"))
    env[key] = [join(consumer, "node_modules", ".bin"), ...paths].join(delimiter)
    return run(process.execPath, [join(consumer, "node_modules", tool, "bin", tool), ...args], cwd, statuses, env)
}

export function lint(consumer, cwd, args = []) {
    const output = cli(consumer, "oxlint", ["--format", "json", ...args], cwd, [0, 1])
    const report = JSON.parse(output)
    assert.ok(Array.isArray(report.diagnostics), output)

    for (const diagnostic of report.diagnostics) {
        assert.ok(diagnostic.code, JSON.stringify(diagnostic))
        assert.doesNotMatch(diagnostic.code, /(?:error-panic|parse-error|runtime-error)/i)
    }

    return report.diagnostics
}

export function clean() {
    assert.equal(dirname(scratch), realpathSync(tmpdir()))
    assert.ok(basename(scratch).startsWith("luzixu-oxc-"))
    rmSync(scratch, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 })
}
