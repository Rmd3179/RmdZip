# RmdZip

RmdZip 是一个跨平台（macOS / Windows）的 7-Zip 图形界面客户端，采用 Apple HIG / Liquid Glass 风格设计，内置官方 7-Zip 命令行引擎，覆盖浏览、解压、测试、新建、添加、重命名、删除等常用归档操作。

> RmdZip is a cross-platform 7-Zip front-end with an Apple HIG / Liquid Glass interface, built with Tauri.

## 下载

在 [Releases](https://github.com/Rmd3179/RmdZip/releases/latest) 页面下载安装包：

- **macOS（Apple Silicon）**：`RmdZip_1.0.2_aarch64.dmg`
- **Windows（x64）**：`RmdZip_1.0.2_x64-setup.exe`（NSIS 安装包，带 RmdZip 图标）或 `RmdZip_1.0.2_x64_en-US.msi`

## 功能特性

- **归档管理**：打开并浏览 7z、zip、rar、tar、gz 等常见归档；解压、测试完整性、新建归档、向归档添加文件、在归档内重命名 / 删除条目。
- **左边栏文件夹视图**：展开归档时，左侧边栏显示归档内完整的文件夹树（含根节点），点击文件夹即可跳转到该目录查看其中的文件；右侧以列表形式浏览文件与子文件夹。
- **归档内文件操作**：在归档内双击 / 按 Enter 可用默认应用打开文件（含加密归档：需要密码时先输入密码再打开）；在文件上右键可「打开」「打开文件夹」「属性」等操作；支持多层文件夹结构浏览。
- **Bandizip 风格右键菜单与解压菜单**：在归档内文件上右键可选择「打开」「解压到当前文件夹」「解压到 “<归档名>” 文件夹」「解压到…」「解压并打开」「测试压缩包」「重命名」「删除」「属性」「在文件夹中显示归档」；在列表空白处右键打开归档级菜单（含「刷新」「在文件夹中显示」）。工具栏「解压」按钮旁提供下拉菜单，可一键执行快速解压或打开完整解压选项；解压对话框提供「解压完成后打开目标文件夹」选项，未加密归档的一键解压会直接开始并在冲突时询问处理方式。
- **Windows 右键菜单**：安装后，在资源管理器中对文件 / 文件夹或压缩包右键可使用「用 RmdZip 打开」「解压到当前文件夹」「解压到单独文件夹」「解压到…」「解压并打开」「测试压缩包」「压缩为 ZIP」「压缩为 7Z」「添加到压缩包…」「新建压缩包…」等菜单项（带 RmdZip 图标）。
- **Windows 顶部标题栏**：显示 RmdZip 图标、软件名与版本号，与窗口控制按钮齐平。

- **加密归档**：支持「使用已保存的密码」或「手动输入」两种方式；手动输入的密码验证通过后才提示保存；密码错误时保留目标目录与覆盖设置便于重试；只使用用户明确选择的密码，不会自动尝试其他已保存条目。
- **密码管理**：已保存记录只展示用户自定义的名称与提示（不显示明文密码），支持新增、重命名、删除。密码密文保存在系统凭据库（macOS 钥匙串 / Windows 凭据管理器），本地配置文件只保存 `id`、`name`、`hint` 与记录 `id`。
- **最近打开**：记录最近打开过的归档（最多 10 条，最新在前），文件缺失时仍会列出并标注「找不到文件」，点击即可从列表移除。
- **归档内搜索与排序**：工具栏搜索框在整个归档内即时筛选（80 ms 防抖、支持中文输入法组合输入、分块渲染大列表），点击列头可按名称、位置、大小、修改时间切换升序 / 降序。
- **高级选项**：新建归档时可设置压缩等级、字典大小、线程数、固实压缩与分卷大小。
- **界面打磨**：Windows 窗口边角为 5° 圆角，顶部标题栏显示图标、软件名与版本；macOS 使用原生 Traffic Lights。
- **覆盖策略**：解压 / 导出时对已存在的文件可选择替换、保留两者或跳过；默认不会写入目标目录之外的路径。

## 技术栈

- **桌面框架**：Tauri 2（Rust）
- **前端**：原生 HTML / CSS / JavaScript（无前端构建步骤）
- **归档引擎**：随应用打包的官方 7-Zip 26.06 命令行程序
- **凭据存储**：[`keyring`](https://crates.io/crates/keyring) 4.2（系统钥匙串 / 凭据管理器）

## 目录结构

```text
.
├── frontend/                  # 界面（index.html / styles.css / app.js / icons）
├── src-tauri/                 # Tauri 应用与 Rust 后端
│   ├── src/
│   │   ├── lib.rs             # 7-Zip 引擎封装、密码库命令、最近文件命令
│   │   └── main.rs            # 程序入口
│   ├── resources/             # 随应用打包的 7-Zip 引擎二进制
│   │   ├── 7zz                # macOS（arm64）版 7-Zip 命令行
│   │   ├── 7z.exe / 7z.dll   # Windows（x64）版 7-Zip 命令行
│   │   ├── engine*            # 构建时由 build.rs 暂存生成（不提交）
│   ├── icons/                 # 应用图标
│   ├── capabilities/          # Tauri 权限配置
│   ├── windows/               # Windows 安装器资源
│   │   ├── hooks.nsh          # NSIS 安装钩子：添加右键菜单与卸载清理
│   │   └── context-menu.wxs   # WiX 资源：MSI 的右键菜单注册
│   ├── build.rs               # 按平台暂存引擎为 resources/engine(.exe)
│   ├── Cargo.toml / Cargo.lock
│   ├── tauri.conf.json        # 基础窗口与打包配置（version 1.0.2）
│   ├── tauri.macos.conf.json  # macOS 窗口配置
│   └── tauri.windows.conf.json# Windows 窗口配置
├── README.md
└── .gitignore
```

## 开发与构建

### 前置要求

- Rust 1.88 或更高版本（含 `cargo`）
- Tauri CLI v2
- macOS：Xcode Command Line Tools（或完整 Xcode）
- Windows：WebView2 Runtime（安装包会通过引导程序自动安装）、MSVC 生成工具

### 常用命令

```bash
# 安装 Tauri CLI v2
cargo install tauri-cli --version "^2"

# 在项目根目录启动开发模式
cargo tauri dev

# 构建发布包（macOS：.app 与 .dmg；Windows：.msi / .exe）
cargo tauri build

# 运行后端单元测试
cd src-tauri && cargo test --release
```

构建产物位于 `src-tauri/target/release/bundle/`。

### 引擎说明

`src-tauri/build.rs` 会在构建时按目标平台把 `resources/7zz`（macOS）或 `resources/7z.exe`（Windows）复制为 `resources/engine` / `resources/engine.exe`，再由 Tauri 一起打包。`resources/` 中已经包含所需版本的官方 7-Zip 二进制文件，无需额外下载。

## 平台状态

- **macOS（Apple Silicon）**：已在本机构建并验证，可生成 `RmdZip.app` 与 `RmdZip_1.0.2_aarch64.dmg`。
- **Windows（x64）**：由 GitHub Actions（`.github/workflows/windows-release.yml`，`windows-latest`）自动构建，生成 `RmdZip_1.0.2_x64-setup.exe`（NSIS）与 `RmdZip_1.0.2_x64_en-US.msi`，已随 `v1.0.2` Release 一同发布；安装包带有 RmdZip 图标，并通过 NSIS/WiX 向资源管理器添加「用 RmdZip 打开」等右键菜单（安装后可用）；尚未在 Windows 实机上进行界面与功能验证。

## 本地数据

应用首次保存密码或打开归档时才会创建以下数据（配置目录由应用标识符决定）：

- macOS：`~/Library/Application Support/com.rmdzip.app/`
- Windows：`%APPDATA%\\com.rmdzip.app\\`

| 文件 | 内容 |
| --- | --- |
| `rmdzip-passwords.json` | 密码记录的名称与提示索引（`id`、`name`、`hint`），不包含密码 |
| `recent-files.json` | 最近打开的归档路径与时间 |

密码密文保存在系统凭据库中，服务名为 `RmdZip`，以记录 `id` 作为账户名。

## 第三方组件

`src-tauri/resources/` 中的 7-Zip 二进制文件来自 [7-Zip 官方发布](https://www.7-zip.org/)，版本 26.06，遵循其各自的开源许可（GNU LGPL 2.1+、BSD 3-Clause，以及 unRAR 代码限制条款）。详情请参阅 7-Zip 官方文档。

## 许可证

本项目基于 [MIT 许可证](LICENSE) 开源，Copyright (c) 2026 Rmd3179。

第三方组件（见「第三方组件」一节）遵循其各自的开源许可。

## 说明

- 当前版本：`1.0.2`。
