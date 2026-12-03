# @luzixu 的 Oxlint 与 Oxfmt 配置

两个 npm 包可以分别安装。Oxfmt 负责排版和 Tailwind 类名排序，Oxlint 负责检查和修复项目规则。两者一起使用时，先运行 Oxlint，再运行 Oxfmt。

推荐规则由 Oxlint 原生插件提供。共享配置保留旧版明确设置的检查、例外和格式化插件行为。

Markdown 代码围栏可单独启用 Oxfmt 原生导入分组。独立源文件的导入分组由 Oxlint 负责。

| 包               | 项目配置文件       | 使用说明                                                  |
| ---------------- | ------------------ | --------------------------------------------------------- |
| `@luzixu/oxlint` | `oxlint.config.ts` | [框架探测、目录覆盖和七条规则](packages/oxlint/README.md) |
| `@luzixu/oxfmt`  | `oxfmt.config.ts`  | [排版选项和原生导入排序](packages/oxfmt/README.md)        |

## 在本地项目接入

在这个仓库运行下面的命令，将两个独立的 npm 安装包生成到当前目录。

```sh
pnpm install --frozen-lockfile
pnpm --dir packages/oxlint pack --pack-destination ../..
pnpm --dir packages/oxfmt pack --pack-destination ../..
```

在使用方项目中安装需要的工具和对应 tarball。下面的示例假设使用方与本仓库位于同一父目录。

```sh
pnpm add -D oxlint@1.96.0 ../oxc/luzixu-oxlint-0.1.0.tgz
pnpm add -D oxfmt@0.81.0 ../oxc/luzixu-oxfmt-0.1.0.tgz
```

需要类型感知 lint 时，在同一项目安装 `oxlint-tsgolint`。使用 TypeScript 7 的项目可用 `tsc --noEmit` 做全量类型检查。

```sh
pnpm add -D oxlint-tsgolint@7.0.2009
```

在项目根目录创建两个配置文件。

```ts
// oxlint.config.ts
export { default } from "@luzixu/oxlint"
```

```ts
// oxfmt.config.ts
export { default } from "@luzixu/oxfmt"
```

```sh
pnpm exec oxlint --fix
pnpm exec oxfmt
pnpm exec oxlint
pnpm exec oxfmt --check
```

## 与桌面 Prettier 项目的差异

- **导入整理。** Oxlint 可以合并、收拢和排序导入与重导出，保留类型导入和副作用边界。使用方可配置成员写法、删除未使用导入和自定义分组比较函数。组间分隔符支持空行、单行注释或紧邻排列。旧插件还能插入任意文本。[导入策略与示例](packages/oxlint/README.md#导入策略)
- **空行和大括号。** 九类结构留白及嵌套、多行控制体均可配置。Oxlint 根据当前源码和语法树判断跨行。Oxfmt 新折行后，后续 lint 能看到更新的布局。旧打印器的强制换行和按最终宽度试排无法精确复现，原生 Oxfmt 会把连续多行空行折叠为一行。[留白和大括号选项](packages/oxlint/README.md#留白和大括号)
- **格式化插件与嵌入代码。** 官方 Oxfmt 负责排版及 Tailwind 排序。旧 Prettier 打印器插件无法直接加载。Markdown 代码围栏可使用 Oxfmt 原生导入排序，独立 JS/TS 文件使用本项目完整的 Oxlint 导入策略。[Oxfmt 扩展限制](https://oxc.rs/docs/guide/usage/formatter/unsupported-features.html)

## 开发与验证

本仓库使用 TypeScript 7.0.2 编译和检查类型。Oxlint 的类型感知诊断由 `oxlint-tsgolint` 的 Go 后端提供。

```sh
pnpm run check
pnpm run lint
pnpm run format:check
pnpm test
```

测试打包并安装两个 tarball，在临时项目运行真实 CLI。覆盖单包安装、混合仓库、类型感知检查，以及 JS、TS、JSX、TSX 在第二轮每条修复或格式化命令后的逐字节比较。
