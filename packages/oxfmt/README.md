# @luzixu/oxfmt

共享 Oxfmt 配置。项目使用 Node.js 22.18 及以上的 22.x 或 Node.js 24 及以上版本。

安装 `oxfmt` 和 `@luzixu/oxfmt` 作为开发依赖。在项目根目录添加 `oxfmt.config.ts`。

```ts
export { default } from "@luzixu/oxfmt"
```

使用 `pnpm exec oxfmt` 格式化，使用 `pnpm exec oxfmt --check` 检查。

| 原生选项              | 默认值       | 效果                       |
| --------------------- | ------------ | -------------------------- |
| `tabWidth`           | `4`          | 每级缩进宽度为四           |
| `printWidth`          | `160`        | 目标行宽 160               |
| `semi`                | `false`      | 可以安全省略时去掉分号     |
| `endOfLine`           | `"lf"`       | 使用 LF 换行               |
| `arrowParens`         | `"avoid"`    | 尽量省略单个箭头参数的括号 |
| `sortTailwindcss`     | `true`       | 按 Tailwind 顺序排列类名   |

## 开启 Oxfmt 原生导入排序

Oxfmt 默认关闭导入排序，可在项目配置中显式开启。

```ts
import base from "@luzixu/oxfmt"
import { defineConfig } from "oxfmt"

export default defineConfig({ ...base, sortImports: true })
```

如果同时使用 `@luzixu/oxlint`，默认由其 `luzixu/import-groups` 负责项目分组。选择 Oxfmt 原生排序时，在 Oxlint 项目配置中将该规则设为 `"off"`，使导入顺序只有一套规则负责。[Oxfmt 原生排序选项](https://oxc.rs/docs/guide/usage/formatter/sorting.html)

如果只需要在 Markdown 代码围栏中收拢同组导入的空行，可以在 Oxfmt 项目配置中加入 `overrides: [{ files: ["**/*.md"], options: { sortImports: true } }]`。原生排序按模块名识别导入组。旧 Prettier 插件会解析别名并按目标目录分组，因此外部模块与别名之间以及不同别名目录之间的留白可能有差异。
