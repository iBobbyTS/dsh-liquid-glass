# 原生桌面测试版

在源码仓库根目录执行本文命令。当前打包脚本针对官方 DSH Desktop `0.2.2-rc.5`。维护环境需要 macOS 26 或更新版本、带 macOS 26 或更新 SDK 的 Xcode Command Line Tools、Node headers 和 `@electron/asar`。可通过 `DSH_NODE_HEADERS` 和 `DSH_ASAR_ROOT` 指定对应的工具目录。

在 Apple Silicon 上，可直接从 DeepSeek 下载固定版本的官方 DMG，验证其签名，再使用现有的 `lib/` 打包测试版。

```sh
bash desktop/build-pilot-dmg.sh
```

默认生成 `dist/DeepSeek Harness (Liquid Glass).dmg`，镜像内的应用名为 `DeepSeek Harness.app`。可传入尚不存在的 DMG 路径来指定输出位置。当前使用临时签名，供本机测试。

也可以提供已经下载的官方 DMG。脚本会在使用前挂载镜像并校验官方 App 的签名。

```sh
bash desktop/build-pilot-dmg.sh "dist/DeepSeek Harness (Liquid Glass).dmg" "/absolute/path/to/official.dmg"
```

如果修改过插件源码，先运行 `pnpm install --frozen-lockfile` 和 `pnpm build:runtime`。如已准备官方 App，也可直接传入路径。

```sh
pnpm install --frozen-lockfile
pnpm build:runtime
bash desktop/build-pilot.sh "/Applications/DeepSeek Harness.app" "/absolute/path/DeepSeek Harness.app"
```

第三个参数可选，指定已构建的昔涟主题目录，便于并装对比。此命令编译 AppKit 模块、接入 Electron 桥接，并把插件嵌入 App。默认沿用官方 Electron 数据目录和 DSH 的 `desktop` Profile。App 拿到单实例锁后加载内嵌插件，保留 Profile 中已有配置。

支持原生时会自动启用，失焦或启用高对比度、减少透明度时会回退到 Web。「设置 → Liquid Glass」可选择用户气泡的 **Clear** 或 **Regular**，也可同时关闭 Web 和原生玻璃。

使用隔离 Profile 和本地模拟模型时，从终端显式启动测试模式。

```sh
DSH_GLASS_PILOT_TEST=1 "/path/to/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness"
```

测试模式默认使用 `~/Library/Application Support/DSH Liquid Glass Pilot`。可用 `DSH_GLASS_PILOT_STATE` 指定独立测试目录。

插件定义原生玻璃适用的控件，当前包括「新会话」和用户气泡。桌面层负责裁剪和绘制。修改控件规则可单独构建插件。分发更新后的内嵌版本时需要重打包并签名桌面 App。

主题可继承 DSH 默认配色，或为插件提供 `--dsh-glass-fill`、`--dsh-glass-light`、`--dsh-glass-fallback`、`--dsh-glass-edge`。原生侧栏的可选壁纸信息为 `--dsh-glass-sidebar-picture` 与 `--dsh-glass-sidebar-scrim`。

## GitHub Actions

[Official macOS DMG](../.github/workflows/official-dmg.yml) 每天在 Edmonton 时间 09:17 检查 DeepSeek 官网的 Apple Silicon DMG。它使用文件名、ETag 和大小识别安装包。新包通过验签、插件检查和重打包后，默认分支上的工作流会自动在 [GitHub Releases](https://github.com/iBobbyTS/dsh-liquid-glass/releases) 发布临时签名的测试 DMG、上游元数据和 SHA-256 校验值。已发布的安装包会跳过构建。若官网版本与 `desktop/upstream.json` 的已支持版本不同，本次运行会报告版本并等待适配。

可以手动运行该工作流并强制生成测试产物。默认 runner 是 `xcode-27`，也可手动选择 `macos-26`。运行页面的 Artifacts 还包含实测通过的插件 `.tgz`，保留 30 天。
