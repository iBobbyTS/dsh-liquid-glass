# DSH Liquid Glass

独立的 DeepSeek Harness 外观插件。玻璃表面使用 DSH 当前的配色，支持控件在玻璃状态下优先使用透明材质。主题可以继续覆盖 DSH 的颜色，也可以提供壁纸和装饰素材。

目标版本为 DSH 0.2.2-rc.5（源码 `9c2670d3bce5275e0d1610272958121af87787bb`）。

## 仅安装插件

构建好的目录可直接通过 DSH 的插件管理界面以本地目录添加，或运行 `dsh plugin --profile <Profile> add file:/absolute/path/to/dsh-liquid-glass`。安装使用预构建的 `lib/`，普通 DSH 使用 Web 玻璃。插件无需主题。

**设置 → Liquid Glass** 可以完全关闭玻璃效果。开关会记住选择，关闭后也可从同一处重新开启。

## 编译原生桌面测试版

在 macOS 26 或更新版本上，准备 DSH Desktop 0.2.2-rc.5、Xcode Command Line Tools、Node headers 和 `@electron/asar`。可通过 `DSH_NODE_HEADERS` 和 `DSH_ASAR_ROOT` 指向本机工具。

在 Apple Silicon 上，可以直接从 DeepSeek 下载固定版本的官方 DMG，使用现有的 `lib/` 打包测试版：

```sh
bash desktop/build-pilot-dmg.sh
```

默认生成 `dist/DeepSeek Harness (Liquid Glass).dmg`，镜像内的应用名为 `DeepSeek Harness.app`。可传入一个新的 DMG 路径来指定输出位置。

如果修改过插件源码，先运行 `pnpm install --frozen-lockfile` 和 `pnpm build:runtime`。如果已经有官方 App，也可以直接传入它的路径：

```sh
pnpm install --frozen-lockfile
pnpm build:runtime
bash desktop/build-pilot.sh "/Applications/DeepSeek Harness.app" "/absolute/path/DeepSeek Harness.app"
```

第三个参数可选，指定已构建的昔涟主题目录，便于并装对比。此命令编译 AppKit 模块、接入 Electron 桥接，并把插件嵌入 App。默认沿用官方 Electron 数据目录和 DSH 的 `desktop` Profile。拿到单实例锁后，App 在运行时加载内嵌插件，保留 Profile 中已有的配置。

支持原生时会自动启用，失焦或启用高对比度、减少透明度时会回退到 Web。**设置 → Liquid Glass** 可选择用户气泡的 **Clear** 或 **Regular**，也可同时关闭 Web 和原生玻璃。

使用隔离 Profile 和本地模拟模型时，从终端显式启动测试模式：

```sh
DSH_GLASS_PILOT_TEST=1 "/path/to/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness"
```

测试模式默认使用 `~/Library/Application Support/DSH Liquid Glass Pilot`。可用 `DSH_GLASS_PILOT_STATE` 指定独立测试目录。

插件决定哪些控件使用原生玻璃，当前覆盖「新会话」与用户气泡。桌面层负责裁剪和绘制。修改控件规则只需重新构建插件；要把新版内嵌插件分发给用户，再重打包并签名桌面 App。

调整主题时，可从 DSH 默认配色继承，或为插件提供 `--dsh-glass-fill`、`--dsh-glass-light`、`--dsh-glass-fallback`、`--dsh-glass-edge`。原生侧栏的可选壁纸信息为 `--dsh-glass-sidebar-picture` 与 `--dsh-glass-sidebar-scrim`。

维护命令为 `pnpm build:runtime` 与 `pnpm check`。
