# 原生桌面版的本机安装与更新

在自己的 Mac 上从官方 DMG 打包，再用 Finder 安装或替换应用。整个流程可在本机完成。生成的 App 使用临时签名，无需 Apple Developer Program 会员。

## 准备依赖

- Apple Silicon Mac，运行 macOS 26 或更新版本。
- Xcode Command Line Tools，提供 `clang` 和 macOS 26 或更新版本的 SDK。在终端运行 `xcode-select --install` 安装，完成后用 `xcrun --sdk macosx --show-sdk-version` 检查 SDK 版本。
- Node.js 和 npm。使用 Node.js 22.18 或更新的 22.x，或 Node.js 24.11 及以上。Node 安装需要包含 `node_api.h` 等头文件。
- `pnpm@10.28.2` 和 `@electron/asar@3.2.18`。下面的命令把这两个工具装到仓库自己的 `dist/local-tools`。

## 首次安装

先取得源码，并在仓库根目录运行后续命令。

```sh
git clone https://github.com/iBobbyTS/dsh-liquid-glass.git
cd dsh-liquid-glass

mkdir -p "$PWD/dist/local-tools"
npm install --prefix "$PWD/dist/local-tools" --no-save --no-audit --no-fund \
  pnpm@10.28.2 @electron/asar@3.2.18
```

在打包用的终端设置工具路径。以后换新终端时，重新执行这一段即可。若你的 Node 头文件安装在别处，把 `DSH_NODE_HEADERS` 改成包含 `node_api.h` 的目录。

```sh
export PATH="$PWD/dist/local-tools/node_modules/.bin:$PATH"
export DSH_ASAR_ROOT="$PWD/dist/local-tools/node_modules/@electron/asar"
export DSH_NODE_HEADERS="$(node -p 'require("node:path").resolve(process.execPath, "../../include/node")')"
test -f "$DSH_NODE_HEADERS/node_api.h"
```

运行下列命令，在 `dist/` 的新目录里生成并打开 DMG。脚本默认下载 `desktop/upstream.json` 固定的官方版本（当前为 `0.2.2-rc.5`），验签后使用仓库中已构建的 `lib/` 和本机编译的原生模块。

```sh
build_dir="$(mktemp -d "$PWD/dist/local.XXXXXX")"
dmg="$build_dir/DeepSeek Harness (Liquid Glass).dmg"
bash desktop/build-pilot-dmg.sh "$dmg" && open "$dmg"
```

在 Finder 中把镜像内的 `DeepSeek Harness.app` 拖到你的安装目录。想保留官方 App 时，可以把 Liquid Glass 安装到单独的目录，例如 `~/Applications/Liquid Glass/`，避免覆盖同名的官方 App。启动前先完全退出已运行的 DeepSeek Harness，两版默认共用官方数据目录和 `desktop` Profile。

## 从官方 App 的插件面板重打包

安装 [README](../README.md#安装独立插件) 中的独立插件，再将 ASAR 工具装到 Desktop Host 可发现的位置。这里也需要上文的 macOS、Node.js（含头文件）和 Xcode Command Line Tools。Homebrew 的 Node 通常可以自动找到。若使用版本管理器，可从已配置好 Node 的终端启动官方 App。

```sh
tools="$HOME/Library/Application Support/DSH Liquid Glass/tools"
mkdir -p "$tools"
npm install --prefix "$tools" --no-save --no-audit --no-fund @electron/asar@3.2.18
```

打开「插件 → Liquid Glass」详情页。受支持的官方 App 缺少原生玻璃接口时，会显示「重打包」。打包完成后 Finder 会打开临时目录，里面有新 App、Applications 快捷方式和一个文件名写有替换说明的空文件。如果原 App 安装在别处，目录还会提供「当前安装目录」快捷方式。

按 ⌘Q 完全退出后，在 Finder 中用新 App 替换原位置的官方 App，然后手动打开。确认正在运行的是这次打包并替换的副本后，插件会清理临时目录。尚未替换时，该目录会保留，稍后可在同一详情页点击「重新打开临时目录」。

## 在本机更新

1. 在源码仓库运行 `git pull --ff-only`，按上文设置工具路径，然后重新打包。每次生成新的 DMG，可以保留旧包用于回退。
2. 确认打包完成后完全退出 DeepSeek Harness（⌘Q）。打开新 DMG，把其中的 `DeepSeek Harness.app` 拖到原来的 Liquid Glass 安装目录，在 Finder 中选择「替换」。
3. 打开替换后的 App，在「关于」查看版本。安装步骤只替换应用文件，可以继续使用现有会话和 Profile。

官方发出新版本时，以仓库适配后的 `desktop/upstream.json` 为准。已经下载匹配版本的官方 DMG 时，可以在输出路径后加上该官方 DMG 的绝对路径，避免再次下载。

```sh
build_dir="$(mktemp -d "$PWD/dist/local.XXXXXX")"
bash desktop/build-pilot-dmg.sh "$build_dir/DeepSeek Harness (Liquid Glass).dmg" "/absolute/path/to/official.dmg"
```

## 开发与测试

修改过插件源码时，先运行 `pnpm install --frozen-lockfile` 和 `pnpm build:runtime`，然后打包。手里已有匹配版本的官方 App 时，也可直接生成新的 `.app`。

```sh
pnpm install --frozen-lockfile
pnpm build:runtime
bash desktop/build-pilot.sh "/Applications/DeepSeek Harness.app" "/absolute/path/DeepSeek Harness.app"
```

第三个参数可选，指定已构建的昔涟主题目录，便于并装对比。此命令编译 AppKit 模块、接入 Electron 桥接，并把插件嵌入 App。App 拿到单实例锁后加载内嵌插件，保留 Profile 中已有配置。

支持原生时会自动启用。窗口失焦时，支持 Web 的控件回退到新版 Clear 或 Regular，侧栏壁纸同时交回 Chromium，使 Web 玻璃能采样同一张壁纸。失焦交接时，Chromium 复用已解码的壁纸和遮罩合成图，避免先显示纯色底。AppKit 的背景图留在网页合成层下方，重新聚焦时可直接接管。带壁纸的深色侧栏在失焦交接时复用按 Web Clear 校准生成的过渡贴图，等 Chromium 接手后撤下。插件页的原生专用控件此时恢复 DSH 样式。开启高对比度或减少透明度时，Web 玻璃使用不透明底色。「设置 → Liquid Glass」可选择用户气泡的 **Clear** 或 **Regular**，也可同时关闭 Web 和原生玻璃。

使用隔离 Profile 和本地模拟模型时，从终端显式启动测试模式。

```sh
DSH_GLASS_PILOT_TEST=1 "/path/to/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness"
```

测试模式默认使用 `~/Library/Application Support/DSH Liquid Glass Pilot`。可用 `DSH_GLASS_PILOT_STATE` 指定独立测试目录。

插件用 `glassTarget()` 为控件声明选择器和区域，同时生成原生目标与 Web 回退样式。`hover: true` 让玻璃只在鼠标悬停时显示。原生材质默认是 Clear，可以按控件指定。当前侧栏与聊天区的玻璃控件均使用 Clear，用户气泡的材质单独取自设置。侧栏、聊天控件和用户气泡共用 Web 材质。深色侧栏的 Clear 单独校准底色和壁纸采样，以减少窗口切换时的亮度、对比度和饱和度差。支持 SVG 背景滤镜的客户端只为可见控件和悬停行生成折射图，其余支持背景滤镜的客户端用同一材质配合模糊。桌面层负责追踪原生状态、切换、裁剪和绘制。修改控件规则可单独构建插件。分发更新后的内嵌版本时需要重打包并签名桌面 App。

主题可继承 DSH 默认配色，或为插件提供 `--dsh-glass-fill`、`--dsh-glass-light`、`--dsh-glass-fallback`、`--dsh-glass-edge`。原生侧栏的可选壁纸信息为 `--dsh-glass-sidebar-picture` 与 `--dsh-glass-sidebar-scrim`。

## 本机开发版

用已支持的官方 App 作为输入，构建只带原生玻璃桥接的开发版。开发版沿用默认的 `~/.dsh/profiles/desktop`，与其他使用这个 Profile 的桌面版轮流启动。将开发版 App 放在插件源码目录之外，以便 DSH 通过链接加载源码。

```sh
DEV_APP="/path/outside/plugin-checkout/DeepSeek Harness (Liquid Glass Dev).app"
bash desktop/build-pilot.sh --no-embedded-plugins "/path/to/official/DeepSeek Harness.app" "$DEV_APP"
```

如需直连插件源码，先退出正在运行的 DeepSeek Harness，在插件仓库根目录运行：

```sh
pnpm install --frozen-lockfile
pnpm build:runtime
"$DEV_APP/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add "link:$PWD"
open "$DEV_APP"
```

日常改动插件后重新运行 `pnpm build:runtime` 并重启开发版。改动原生桥接或 AppKit 绘制时，重新构建开发版 App。

### Web 玻璃校准验收

在同一台显示器、相同窗口焦点和底图下，截取 Apple Clear、Web Clear、Apple Regular、Web Regular。保留 HDR 原图，并将同一帧统一映射到 SDR，避免普通截图把超过 SDR 白位的高光压成一片白。

- 按底图和材质记录 Web 相对原生的亮度、背景对比度和饱和度绝对差。亮度以 SDR 白位为 `1.0`，饱和度用 `100 × OKLCH C / L`，按相同坐标分别对浅紫区和暖高光区取样，避开文字和边框。
- 圆角用横纵条纹分别估算二维位移，单列出现问题的角和直边；顶部高光按距上缘的距离比较亮度剖面、峰值和半高宽。局部问题单独验收。
- 分别记录高光触及 SDR 白位的比例、高光区的亮度跨度（P90 减 P10）和文字对比度。校准高光曲线时保留 SDR 白端点，再复测局部亮度和色彩差值。目视对照用来选择下一轮参数，验收看采样数据。

## GitHub Actions

[Official macOS DMG](../.github/workflows/official-dmg.yml) 每天在 Edmonton 时间 09:17 检查 DeepSeek 官网的 Apple Silicon DMG。它使用文件名、ETag 和大小识别安装包。新包通过验签、插件检查和重打包后，默认分支上的工作流会自动在 [GitHub Releases](https://github.com/iBobbyTS/dsh-liquid-glass/releases) 发布临时签名的测试 DMG、上游元数据和 SHA-256 校验值。已发布的安装包会跳过构建。若官网版本与 `desktop/upstream.json` 的已支持版本不同，本次运行会报告版本并等待适配。

可以手动运行该工作流并强制生成测试产物。默认 runner 是 `xcode-27`，也可手动选择 `macos-26`。运行页面的 Artifacts 还包含实测通过的插件 `.tgz`，保留 30 天。
