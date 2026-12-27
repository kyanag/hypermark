# HyperMark

<p align="center">
  <img src="icons/icon128.png" alt="HyperMark Logo" width="128" height="128">
</p>

<p align="center">
  <strong>网页收藏工具 - 一键标记和管理你的网页收藏</strong>
</p>

<p align="center">
  <a href="#功能特性">功能特性</a> •
  <a href="#安装">安装</a> •
  <a href="#配置">配置</a> •
  <a href="#使用方法">使用方法</a> •
  <a href="#管理后台">管理后台</a> •
  <a href="#开发">开发</a> •
  <a href="#api-接口">API 接口</a>
</p>

---

## 功能特性

### 📌 页面收藏入口

- **三级抽屉**：右上角细触发条 → 竖向按钮组 → 信息面板，不遮挡正文
- **页面级动作**：收藏 / 复制链接 / 本站隐藏都在抽屉里完成
- **触发方式**：鼠标悬停触发条，或按住触发键（默认 `Ctrl`）约 0.25 秒，松开收起
- **信息面板**：悬停按钮显示页面标题、URL、分类、站点、路由
- **位置预设**：右上/右中 × 贴内容版心/贴视口边缘，共四种，支持按域名覆盖
- **版心探测**：自动寻找页面最宽的居中容器；满宽页面直接贴视口右边缘
- **深浅色**：跟随系统 `prefers-color-scheme` 自动切换
- **无障碍**：关闭态抽屉不进入 Tab 序列，状态变化会通过 `aria-live` 播报，支持 `prefers-reduced-motion`
- **失败反馈**：收藏/取消收藏失败时在抽屉下方显示红色提示，不再静默失败
- **弹窗状态**：扩展弹窗显示当前页收藏状态和后端服务健康状态

### 🔖 收藏能力

- **一键收藏**：点击抽屉里的星形按钮即可收藏或取消收藏
- **复制链接**：一键复制当前页面地址，HTTP 页面有 `execCommand` 兜底
- **本站隐藏**：二次确认后隐藏当前站点的收藏入口，可在扩展弹窗恢复
- **规则撤销**：删除屏蔽规则或恢复显示后支持撤销
- **标准 URL 匹配**：`Half` 状态取消收藏时自动携带 `force`，能真正删除
- **工具栏状态**：已收藏时扩展工具栏图标变为蓝色实心星，按标签页独立记录
- **链接状态悬浮**：鼠标悬停页面链接时，右下角显示该链接的收藏状态
- **SPA 支持**：监听 `pushState` / `replaceState` / `popstate`，路由切换后自动刷新
- **屏蔽列表**：支持精确域名、`*.example.com`、`192.168.*` 等 IP 通配
- **域名映射**：通过右键菜单把当前域名映射到后端配置的站点

### 📚 本站收藏夹（左侧抽屉）

- **所有站点常驻入口**：左侧书签把手始终显示；收藏统一按当前域名筛选（后端解析主域名 + 域名别名，精确匹配、不覆盖子域），未注册站点只显示同域名收藏
- **按路由分组**：左侧竖排书签为「全部」+ 有收藏的路由，切换走本地过滤，不再请求；数量在 hover 提示里
- **懒加载**：只有打开抽屉才拉取当前域名收藏；最多加载 500 条
- **站内搜索**：标题、URL、hyperId、路由、分类、标签本地过滤
- **固定**：📌 固定后点击面板外不关闭；固定状态仅在当前标签页内有效
- **主题**：头部按钮在 `Win95`（默认）和 `modern` 玻璃风之间切换，随账号同步
- **操作**：点击条目新标签打开，hover 可复制链接 / 取消收藏（二次确认）
- **联动**：取消收藏会同步右侧抽屉星标、链接 hover 缓存和工具栏图标

### ⚙️ 后台服务

- **健康检查**：通过 `chrome.alarms` 定时检查后端服务状态（MV3 Service Worker 休眠也不会失效）
- **分类同步**：定时刷新分类并广播到所有标签页
- **右键菜单**：动态生成站点映射菜单
- **API Key 认证**：所有接口请求统一携带 `X-Api-Key`
- **跨设备同步**：触发键、位置、域名覆盖和屏蔽列表通过 `chrome.storage.sync` 同步

## 安装

### 前置要求

- Node.js >= 16
- npm 或 pnpm
- Chrome / Edge（Manifest V3）

### 安装步骤

1. **克隆项目**

   ```bash
   git clone https://github.com/kyanag/hypermark.git
   cd hypermark/extras/browser-extension
   ```

2. **安装依赖**

   ```bash
   npm install
   ```

3. **构建项目**

   ```bash
   npm run build
   ```

4. **加载扩展**

   - 打开 `chrome://extensions/`
   - 开启「开发者模式」
   - 点击「加载已解压的扩展程序」，选择项目的 `dist` 目录

> 扩展实际加载的是 `dist/`，`dist/manifest.json` 由 `vite.main.config.ts` 在构建时生成。
> 仓库根目录不再保留 `manifest.json`，避免与构建产物出现两份不一致的清单。

## 配置

### 后端 API

HyperMark 需要配合后端 API 服务使用，默认地址为 `http://localhost:5000`。

在扩展的管理后台「设置」页可以修改 API 地址、API Key、屏蔽列表、收藏入口和域名位置覆盖。

### 存储键名

| 键名 | 说明 | 默认值 | 同步 |
|------|------|--------|------|
| `hypermark_api_url` | 后端 API 地址 | `http://localhost:5000` | 否 |
| `hypermark_api_key` | API 认证密钥 | `""` | 否 |
| `hypermark_enable_button` | 是否启用页面收藏入口 | `true` | 是 |
| `hypermark_trigger_key` | 触发键，如 `Control`、`Control+Shift` | `Control` | 是 |
| `hypermark_trigger_placement` | 默认位置预设 | `content-top` | 是 |
| `hypermark_placement_overrides` | 域名 → 位置覆盖表 | `{}` | 是 |
| `hypermark_favorites_theme` | 左侧收藏夹主题（`win95` / `modern`） | `win95` | 是 |
| `hypermark_blocklist` | 域名屏蔽列表 | `[]` | 是 |
| `hypermark_last_category` | 上次选中的分类 | `""` | 否 |

同步键使用 `chrome.storage.sync`，其余使用 `chrome.storage.local`。旧版本存在本机的同步键会在首次读取时自动迁移到 sync。

设置页保存后，已打开页面会通过 `chrome.storage.onChanged` 实时生效，无需刷新。

## 使用方法

### 打开收藏抽屉

1. **鼠标悬停**：把指针移到页面右上角的细触发条上
2. **按住触发键**：按住 `Ctrl`（可配置）约 0.25 秒，抽屉从顶部滑出；松开收起
3. **键盘**：Tab 到触发条后按 `Enter` / `Space`

触发键的防误触规则：

- 焦点在输入框、文本域、下拉框或可编辑区域时不触发
- 页面存在文本选区、正在拖拽、或按住期间按了其他键（如 `Ctrl+C`）时不触发
- 触发键至少需要包含 `Ctrl` / `Alt` / `Win` 之一，纯 Shift 或单个字母会被拒绝

### 收藏 / 取消收藏

- 点击抽屉里的星形按钮
- 未收藏 → 收藏；已收藏 → 取消收藏
- 悬停按钮可查看页面标题、URL、分类、站点、路由
- 成功或失败都会在抽屉下方给出提示

### 复制链接

- 点击抽屉里的「复制链接」按钮
- 复制当前页面的完整 URL
- 优先使用 `navigator.clipboard`，HTTP 页面自动退回 `document.execCommand("copy")`

### 隐藏当前站点

- 点击抽屉里的「本站隐藏」
- 第一次点击会变成「确认隐藏」，3 秒内再次点击才生效，避免误触
- 隐藏后收藏入口立即从当前页面移除
- 恢复方式：点击扩展图标，在弹窗顶部点击「恢复显示」，或在屏蔽列表里移除对应规则

### 触发条位置

在管理后台「设置 → 收藏入口」中选择默认位置：

| 预设 | 说明 |
|------|------|
| `content-top` | 右上，贴内容版心（默认） |
| `viewport-top` | 右上，贴视口边缘 |
| `content-middle` | 右中，贴内容版心 |
| `viewport-middle` | 右中，贴视口边缘 |

同一个设置页下方可以配置「域名位置覆盖」，为特定站点单独指定位置，优先于默认值，支持 `example.com` 和 `*.example.com`。

### 链接状态悬浮

鼠标悬停在页面链接上时，右下角会显示：

- `✓ 已收藏`
- `✓ 已收藏(标准URL匹配)`
- `○ 未收藏`

状态栏位于 Shadow DOM 内，会跟随系统深浅色切换。

### 本站收藏夹

- 页面左侧始终显示书签把手；点击打开左侧抽屉，收藏按当前域名筛选（主域名 + 域名别名由后端解析，精确匹配不覆盖子域）
- 左侧竖排书签按路由切换收藏（悬停可看到该路由的收藏数量；已注册站点会显示路由标题）
- 搜索框只过滤当前域名已加载的收藏（最多 500 条）
- 点击条目会在新标签页打开；hover 可复制链接或取消收藏（需要点击两次确认）
- 点击 📌 固定后，点击页面其他位置不会关闭面板；固定状态只保留在当前标签页内，刷新页面后重置
- 头部按钮可切换主题（默认 Win95 复古风，可切回现代玻璃风）

### 扩展弹窗

点击扩展图标打开：

- 顶部状态灯显示后端服务是否可用，点击可重新检查
- 当前站点卡片显示域名、屏蔽状态和当前页收藏状态（已收藏 / 未收藏 / 检查失败）
- 下方是屏蔽列表，可添加规则、删除规则、恢复当前站点
- 表头右侧的网格图标进入管理页面，齿轮进入设置

### 屏蔽当前网站

页面级操作在抽屉里完成，全局配置在扩展弹窗里完成：

- **抽屉 → 本站隐藏**：二次确认后隐藏当前站点
- **扩展弹窗**：
  - 顶部显示当前域名和「已隐藏」状态，精确命中时可直接「恢复显示」
  - 屏蔽列表高亮当前域名，可单独移除任意规则
  - 输入框可添加 `*.example.com`、`192.168.*` 等通配规则
  - 被通配规则命中时会提示具体规则，需要到列表里移除
- 屏蔽后，已打开的页面会立即移除收藏入口

### 域名映射

1. 选中文本或右键点击链接
2. 选择「域名映射到...」
3. 选择目标站点（需要先在后端管理页注册站点）

## 管理后台

通过扩展弹窗中的「管理页面」进入，提供以下功能：

| 页面 | 功能 |
|------|------|
| **链接管理** | 浏览、搜索、筛选、编辑标题/分类/标签、批量移动和删除 |
| **分类与标签** | 添加/重命名/移动/删除分类，管理标签；变更后链接筛选器自动刷新 |
| **站点管理** | 管理站点配置、路由规则、域名列表；删除站点会同时删除其下链接 |
| **分类树** | 以树形结构查看和管理层级分类 |
| **URL 解析** | 输入 URL 查看站点/路由匹配结果 |
| **设置** | API 地址、API Key、屏蔽列表、收藏入口、域名位置覆盖 |
| **文档** | 使用说明与帮助 |

## 开发

### 开发模式

```bash
npm run dev
```

### 构建

```bash
npm run build
```

构建分两步：

1. `vite build --config vite.content.config.ts` — 以 IIFE 格式打包 content script
2. `vite build --config vite.main.config.ts` — 打包 popup、background、admin，并生成 `manifest.json`、复制图标

### 项目结构

```
extras/browser-extension/
├── src/
│   ├── admin/                 # 管理后台
│   │   ├── components/        # tree-view 等 UI 组件
│   │   ├── pages/             # links / sites / tree / parse / settings / docs
│   │   ├── shared/            # 共享状态与工具
│   │   ├── admin.ts
│   │   ├── admin.html
│   │   └── admin.css
│   ├── background/
│   │   └── background.ts      # Service Worker：图标、菜单、定时任务、消息路由
│   ├── content/
│   │   ├── content.ts         # 注入入口：状态、SPA、链接 hover、配置监听
│   │   ├── bookmark-drawer.ts # 三级抽屉组件（样式、交互、信息面板）
│   │   ├── favorites-panel.ts # 左侧「本站收藏」抽屉（路由 tab、搜索、固定）
│   │   └── theme.ts           # 共享设计令牌注入
│   ├── core/
│   │   ├── config.ts          # 配置键、默认值、存储读写、屏蔽规则校验
│   │   ├── http.ts            # HTTP 客户端
│   │   ├── services.ts        # 业务服务层
│   │   ├── types.ts           # 类型定义
│   │   ├── blocklist-matcher.ts
│   │   └── index.ts
│   ├── popup/                 # 扩展弹窗
│   ├── styles/                # popup.css / tokens.css（统一设计令牌）
│   └── vite-env.d.ts
├── icons/                     # 普通图标 + 已收藏图标（*-marked.png）
├── scripts/
│   └── generate-icons.mjs     # 图标生成脚本
├── dev-docs/                  # 开发文档
├── package.json
├── tsconfig.json
├── vite.content.config.ts
└── vite.main.config.ts
```

### 技术栈

- **TypeScript**
- **Vite** — 双配置分离 content script 和主模块
- **Chrome Extension Manifest V3**
- **petite-vue / Alpine.js** — 管理后台
- **Bootstrap 5** — 管理后台样式

## API 接口

HyperMark 依赖后端 API 服务，以下是主要接口：

### 收藏相关

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/is_marked?url={url}` | 检查 URL 是否已收藏 |
| `POST` | `/api/mark` | 收藏页面 |
| `POST` | `/api/unmark` | 取消收藏（`force` 用于 Half 状态） |
| `GET` | `/api/parse?url={url}` | 解析 URL |
| `GET` | `/api/parse/match?url={url}` | 仅匹配站点/路由 |

### 链接管理

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/links` | 获取链接列表（支持分页、筛选） |
| `POST` | `/api/links` | 创建链接 |
| `PUT` | `/api/links/{url}` | 更新链接 |
| `DELETE` | `/api/links/{url}` | 删除链接 |

### 分类和标签

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/categories` | 获取分类列表（支持层级） |
| `POST` | `/api/categories` | 创建分类（可带 `parentName`） |
| `PUT` | `/api/categories/{name}` | 重命名分类 |
| `PATCH` | `/api/categories/{name}/move` | 移动分类 |
| `DELETE` | `/admin/categories/{name}?force=` | 删除分类，`force` 用于强制删除 |
| `GET` | `/api/tags?q=&limit=` | 获取标签列表 |
| `GET` | `/api/tags/autocomplete?q={query}` | 标签自动补全 |
| `POST` | `/api/tags` | 创建标签 |
| `PUT` | `/api/tags/{id}` | 更新标签名称/标题 |
| `DELETE` | `/admin/tags/{id}` | 删除标签（同时从链接中移除） |

### 站点管理

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/sites` | 获取站点列表 |
| `GET` | `/api/sites/{name}` | 获取站点详情 |
| `POST` | `/api/sites` | 创建站点 |
| `PUT` | `/api/sites/{name}` | 更新站点 |
| `DELETE` | `/admin/sites/{name}` | 删除站点（同时删除该站点下的链接） |
| `POST` | `/api/domain-cnames` | 域名映射 |

## 权限说明

| 权限 | 用途 |
|------|------|
| `activeTab` | 访问当前标签页信息 |
| `storage` | 存储配置和缓存数据 |
| `tabs` | 与标签页通信、按标签页切换图标 |
| `contextMenus` | 域名映射右键菜单 |
| `notifications` | 域名映射结果通知 |
| `alarms` | MV3 定时任务（健康检查、分类刷新、菜单刷新） |
| `<all_urls>` | 在所有网站注入内容脚本 |

## 常见问题

### 按住触发键没有反应

1. 确认焦点不在输入框、文本域或可编辑区域
2. 确认页面没有文本选区，且按住期间没有按其他键
3. 需要按住约 0.25 秒，而不是点一下
4. 检查设置页里的触发键是否至少包含 `Ctrl` / `Alt` / `Win`

### 收藏入口位置不对

- 抽屉会优先贴在页面最宽的居中容器右侧
- 满宽布局（没有居中版心）会直接贴视口右边缘
- 可在设置页切换四种位置预设
- 个别站点可在「设置 → 域名位置覆盖」中单独指定

### 隐藏后怎么恢复

- 点击扩展图标，在弹窗顶部点击「恢复显示」
- 如果当前域名是被 `*.example.com` 这类通配规则命中，弹窗会提示具体规则，在屏蔽列表里删除该规则即可
- 隐藏会写入屏蔽列表并同步到其他设备，不会修改后端数据

### 收藏失败

1. 检查后端 API 是否正常运行
2. 确认 API 地址和 API Key 配置正确
3. 失败时抽屉下方会显示具体错误

### 工具栏图标没有变成蓝色实心星

- 确认当前页面已收藏
- 重新加载扩展后需要刷新页面，让新的 content script 注入
- 无 API Key 或页面未注入 content script 时，图标保持默认

## 许可证

MIT License

## 作者

[kyanag](https://github.com/kyanag)

---

<p align="center">
  Made with ❤️
</p>
