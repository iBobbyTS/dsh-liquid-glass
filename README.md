# DSH Liquid Glass

DeepSeek Harness 的外观插件。玻璃表面使用 DSH 当前配色，可与提供壁纸和装饰的主题一起使用。

已验证版本为 DSH `0.2.2-rc.5`，对应源码 `9c2670d3bce5275e0d1610272958121af87787bb`。

- 独立插件在 macOS 27.0.1（Apple Silicon）使用官方 Desktop 随附的 CLI，从实际 `.tgz` 离线安装到隔离的 `desktop` Profile。DSH Host 报告插件正在运行，Web Client 在 Chrome 中渲染了玻璃效果。另在官方 Desktop 窗口实测了设置里的关闭和重新开启。
- 原生内嵌测试版在同一平台验证过内嵌插件加载、原生玻璃及单实例行为。

## 安装独立插件

准备预构建的 `local-dsh-liquid-glass-0.1.0.tgz`。如果手上只有源码仓库，在仓库里运行 `npm pack` 即可把 Git 中的预构建文件打成安装包。

首次使用时，先打开官方 DeepSeek Harness Desktop，让它初始化 `desktop` Profile。完全退出应用后，用应用自带的 CLI 安装。应用或安装包放在其他目录时替换对应路径。

```sh
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" \
  plugin --profile desktop add "/absolute/path/to/local-dsh-liquid-glass-0.1.0.tgz"
```

重新打开 DeepSeek Harness 后，可在「设置 → Liquid Glass」关闭或开启 Web 玻璃。应用自带运行所需的工具，安装插件无需系统 Node.js 或编译。源码和分发包的第三方许可见 [THIRD-PARTY-NOTICES.txt](./THIRD-PARTY-NOTICES.txt)。

## 从源码维护

构建工具要求 Node.js 22.18 及以上的 22.x，或 Node.js 24.11 及以上，以及 pnpm 10.28.2。源码改动后执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm build:runtime
pnpm check
```

`pnpm check:dist` 会在临时目录重建并比较所有运行文件、检查实际 `.tgz`，然后使用隔离的 Profile 验证安装、Host 加载和 Web Client 渲染。`pnpm check` 一并运行类型检查和单元测试。这两个命令需要 macOS、官方 DSH Desktop `0.2.2-rc.5`、Chrome 和本地回环连接。可用 `DSH_GLASS_STOCK_APP` 指定官方 `.app`，用 `DSH_GLASS_CHROME` 指定 Chrome 可执行文件。也可以单独执行 `pnpm typecheck` 和 `pnpm test`。

原生玻璃版可以在本机从官方 DMG 打包。也可以在官方 App 的「插件 → Liquid Glass」详情页发起重打包。所需依赖和手动重启步骤见源码仓库的 `docs/desktop-pilot.md`。
