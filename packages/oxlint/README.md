# @luzixu/oxlint

共享 Oxlint 预设及七条项目规则。使用 Node.js 22.18 及以上的 22.x 或 Node.js 24 及以上版本。安装 `oxlint` 和 `@luzixu/oxlint` 作为开发依赖。

在项目根目录创建 `oxlint.config.ts` 后运行 `pnpm exec oxlint` 或 `pnpm exec oxlint --fix`。

```ts
export { default } from "@luzixu/oxlint"
```

也可以使用 Oxlint 的原生配置继承。预设通过 `@luzixu/oxlint/plugin` 加载项目规则。

```ts
import base from "@luzixu/oxlint"
import { defineConfig } from "oxlint"

export default defineConfig({
    extends: [base],
    overrides: [{ files: ["**/*.ts"], rules: { "luzixu/no-enum": "off" } }],
})
```

## 项目与运行环境

默认导出以当前工作目录为起点，读取最近的 `package.json`，检查 `dependencies`、`devDependencies`、`peerDependencies` 和 `optionalDependencies`。在 monorepo 的子包中使用配置工厂，将起点设为子包目录。这样从仓库根运行一次 CLI 也能分别识别各个项目。

```ts
// apps/web/oxlint.config.ts 和 apps/api/oxlint.config.ts
import { defineConfig } from "@luzixu/oxlint"

export default defineConfig({ projectDir: import.meta.dirname })
```

| 项目线索                       | 默认行为                                                                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 声明 `react` 或 `react-native` | 默认使用 Web 环境，启用 Oxlint 的 React 插件和项目的 JSX 写法规则 |
| 声明 `next` | 启用 Oxlint 的 Next.js 插件。根目录下的 `server/`、`prisma/` 和 `shared/` 使用 Node 环境，其余源码使用 Web 环境 |
| 普通 JS/TS 项目 | 默认使用 Node 环境 |

`target` 可设为 `"browser"`、`"node"` 或 `"both"`。同一项目也可以显式划分目录。模式相对于该配置所在目录。显式目录优先于推断范围，同一层有交集时依次取 `mixed`、`node`、`web`，完全相同的跨范围模式会提示配置冲突。

```ts
import { defineConfig } from "@luzixu/oxlint"

export default defineConfig({
    projectDir: import.meta.dirname,
    target: "both",
    next: true,
    directories: { web: "apps/web/**", node: "apps/api/**", mixed: "packages/shared/**" },
    react: { rules: { "react/jsx-key": "error" } },
    ignores: ["**/generated/**"],
    rules: { "luzixu/no-enum": "warn" },
    overrides: [{ files: ["**/legacy/**"], rules: { "luzixu/no-enum": "off" } }],
})
```

`react`、`next` 和 `node` 接受布尔值或 `{ enabled?, recommended?, rules? }`。`recommended: false` 跳过该框架插件在项目级的默认启用。框架的 `rules` 和 React 的项目样式规则仍按目录生效。项目 `rules`、范围 `rules` 和文件级 `overrides` 依次覆盖。

## 原生默认与自定义规则

已启用的原生插件使用 Oxlint 的 `correctness` 默认规则和警告级别。该规则组按项目生效。目录配置用于设置运行环境，以及限定项目和使用方显式配置的规则。[Oxlint 原生插件与规则类别](https://oxc.rs/docs/guide/usage/linter/plugins.html)

旧配置明确设置的项目规则包括未使用绑定的例外、`prefer-const`、`prefer-template`、`prefer-arrow-callback`、`arrow-body-style` 和接口优先。React 项目使用元素形式的 Fragment 和 JSX 自闭合写法，保留 `set-state-in-effect` 与 `only-export-components` 的关闭设置。TypeScript 弃用 API 检查由类型感知模式启用。

迁移时，将额外的 Node 工具目录加入 `directories.node`。该选项会替换推断出的 Node 范围。若宿主注入的变量此前通过 ESLint 的 `/* global … */` 注释声明，请在匹配文件的 `overrides[].globals` 中将其声明为 `"readonly"`。

## 项目规则

| 规则 | 默认行为 |
| --- | --- |
| `luzixu/import-groups` | 收拢顶层导入和带来源的重导出，按 React、Node 内置模块、第三方、可解析别名和相对路径分组。别名根据最近的 tsconfig 解析，别名和相对路径按目标目录再分组。排序命名成员，合并兼容声明，全为类型时输出 `import type` 或 `export type`。 |
| `luzixu/structure-padding` | 在选中的声明、块、表达式或类成员之间留一行空行。 |
| `luzixu/control-braces` | 简写安全单语句控制体，为嵌套控制流和跨行语句补大括号，保留块级作用域、注释和 `else` 的绑定。 |
| `luzixu/void-arrow` | 将单表达式块体改为 `() => void run()`，将裸 `return` 改为 `() => void 0`。带注释、指令或可能改变自动分号插入的回调保留原写法。 |
| `luzixu/no-inline-object-type` | 提示提取内联对象类型，允许直接具名的类型别名。 |
| `luzixu/no-enum` | 提示普通枚举及 `const enum`。 |
| `luzixu/type-name` | 检查 JS 和 TS 中的类名，以及 TS 中的接口、枚举、类型别名和泛型参数名。 |

### 导入策略

下面是默认配置。按需覆盖其中的字段即可。

```ts
import { defineConfig } from "@luzixu/oxlint"

export default defineConfig({
    imports: {
        markTypeOnly: true,
        typeStyle: "declaration",
        removeUnused: false,
        nodeProtocol: "add",
        sortSideEffects: false,
        hoist: true,
        separator: "",
    },
})
```

- `markTypeOnly` 根据 TS 文件的作用域和实际引用判断命名导入的类型用途。带装饰器的文件保留值导入，以保留编译器生成的运行时元数据。类型声明的写法可选 `"declaration"` 或 `"inline"`。
- `removeUnused` 删除未使用的导入绑定。副作用导入、重导出、带解释注释的绑定、JSX 显式配置的工厂，以及可能被 JSDoc 类型标签引用的导入会保留。
- `nodeProtocol` 可设为 `"add"`、`"preserve"` 或 `"remove"`，作用于静态导入和重导出。仅带 `node:` 前缀才是内置模块的名称会保留前缀。
- 默认按副作用导入划分区段。选择 `sortSideEffects: true` 会允许重排初始化顺序。`hoist: false` 仅整理相邻声明。脱离语句的独立注释保留区段边界。
- `separator: ""` 在组间留一行空行，`null` 让相邻组紧挨，也可使用单行 JS 注释，例如 `"// modules"`。可安全归属的成员注释随成员移动，带声明级注释的声明单独保留。带导入属性等无法无损拆分的声明保留其子句。

需要自定义比较函数时，在使用方创建一个 JS 插件模块。以下配置将包导入排在相对导入之前，并在各组按模块名降序排列。

```js
// import-policy.mjs
import { createPlugin } from "@luzixu/oxlint/plugin"

export default createPlugin({
    group: item => item.path.startsWith(".") ? "relative" : "package",
    compareGroups: (a, b) => a.group.localeCompare(b.group),
    compareDeclarations: (a, b) => b.path.localeCompare(a.path),
    compareMembers: (a, b) => a.local.localeCompare(b.local),
    separator: next => `// ${next.group}`,
})
```

在 `oxlint.config.ts` 中使用 `defineConfig({ importPlugin: "./import-policy.mjs" })`。回调能访问声明的语法树与成员，组比较函数和分隔符函数也能读取整组声明。文件局部策略可用原生 `overrides[].rules["luzixu/import-groups"]` 覆盖。静态导入的前缀与类型标记均由导入整理规则负责。

### 留白和大括号

- `structure-padding` 的 `scope` 可选 `"all"` 或 `"top-level"`，`mode` 可选 `"around"` 或 `"between"`。`rules` 默认启用 `types`、`interfaces`、`enums`、`classes`、`object-array-literals`、`multiline-blocks`、`multiline-expressions`、`multiline-class-members` 和 `property-method-boundaries`。`classMode` 默认是 `"multiline"`，选择 `"always"` 可包含单行空类。
- `control-braces` 的 `nested` 和 `multiline` 各自接受 `"add"`、`"remove"` 或 `"preserve"`，两者默认都是 `"add"`，嵌套控制流优先。`void-arrow` 的 `expressionBodies: false` 可保留普通表达式块体，同时保留裸返回简写。
- 跨行判断使用 Oxlint 读取到的源码和结构。Oxfmt 因行宽改变布局后，后续一次 lint 可以看到新布局。原生 Oxfmt 会把相邻空行折叠成一行，且没有供这些规则使用的逐节点打印回调。旧 Prettier 的强制换行信号、按最终宽度试排和多行空行数无法逐项复现。[Oxfmt 扩展限制](https://oxc.rs/docs/guide/usage/formatter/unsupported-features.html)

### 类型感知检查

在根项目开发依赖中安装 `tsrs` 或 `oxlint-tsgolint` 后，根预设会自动启用类型感知。`typescript/no-deprecated` 会把 TS 源文件中对标有 `@deprecated` 的 API 的引用报为错误。Oxlint 安装了 `tsrs` 时会优先使用它。根配置也可显式设置 `defineConfig({ typeAware: true })` 或 `false`。在 monorepo 中，根配置启用类型感知，子配置定义各自的范围和规则。[Oxlint 类型感知检查](https://oxc.rs/docs/guide/usage/linter/type-aware.html)
