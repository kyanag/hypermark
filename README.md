# HyperMark

增强版网页收藏工具，支持站点管理、URL 智能解析、链接收藏与分类管理。通过命令行启动 Web 后端服务，在浏览器中访问管理界面。

> GitHub 仓库：<https://github.com/kyanag/hypermark>

> 📖 **新手？** 请查看 [使用指南](USER_GUIDE.md) 获取完整的安装、配置和使用说明，包括浏览器插件的安装步骤。

## 功能特性

- **站点管理**：以 JSON 格式定义站点元信息（域名、路由规则等）
- **URL 智能解析**：根据站点路由规则自动解析 URL，生成标准化页面元信息
- **链接收藏**：支持书签增删查，后台异步解析链接
- **分类管理**：支持多级树形分类，拖拽移动
- **标签管理**：支持标签搜索、自动补全
- **收录状态**：No（未收录）、Half（部分匹配）、Full（完全匹配）
- **操作日志**：记录写操作，支持数据恢复
- **域名映射**：支持域名 CNAME 映射
- **浏览器插件**：详见 [使用指南](USER_GUIDE.md#浏览器插件功能)

## 技术栈

- .NET 10.0（LTS）
- ASP.NET Core Minimal API
- SQLite 主存储 + 文件系统备份
- TypeScript + Vite + Chrome Extension Manifest V3（浏览器插件）

## 项目结构

```
HyperMark.slnx
├── HyperMark/                  # 核心库（net10.0 类库）
│   ├── Models/                 # 数据模型（Site, Link, Page, Route, Category, Tag）
│   ├── Matching/               # 路由匹配引擎
│   ├── Parsers/                # URL 解析器
│   └── Storage/                # 存储层（SQLiteStorage → ActionLogger → Repository）
├── HyperMark.Web/              # Web 后端 + 管理面板（net10.0，可执行）
│   ├── Api/                    # API 端点定义
│   └── wwwroot/                # 前端管理面板
├── HyperMark.Tests/            # 单元测试（xunit）
└── extras/                     # 附带的功能性实现
    └── browser-extension/      # 浏览器插件（TypeScript / Vite / Chrome MV3）
        ├── src/                # admin / background / content / core / popup
        ├── icons/              # 普通图标 + 已收藏图标（*-marked.png）
        ├── scripts/            # 图标生成等脚本
        └── dist/               # 构建产物（不提交，加载扩展时选择此目录）
```

## 数据目录

```
~/.hypermark/
├── config.json                 # 配置文件（http 地址等）
├── data.db                     # SQLite 主存储
├── backup/                     # 文件备份（定时从 SQLite 同步）
│   ├── sites/{name}.json       # 站点定义
│   ├── bookmarks/[分类路径]/*.json # 链接收藏
│   ├── categories.json         # 分类列表
│   ├── tags.json               # 标签列表
│   └── domain_cnames.json      # 域名 CNAME 映射
└── actions/                    # 操作日志（用于数据恢复）
    ├── sites.actions           # 站点操作日志
    └── links.actions           # 链接操作日志
```

运行时日志在应用目录的 `logs/` 下（`_access.log`、`_error.log`）。

## 快速开始

### 环境要求

- [.NET 10 SDK](https://dotnet.microsoft.com/download)（开发时）
- 或直接使用 Self-Contained 发布包（无需安装运行时）

### 开发运行

```bash
git clone <repository-url>
cd HyperMark
dotnet run --project HyperMark.Web
```

服务默认启动在 `http://localhost:5000`，访问 `http://localhost:5000` 打开管理面板。

启动时控制台会输出服务地址、API Key 和数据目录。

#### 命令行参数

```bash
# 指定监听地址
dotnet run --project HyperMark.Web -- --url http://localhost:8080

# 启动后自动打开浏览器
dotnet run --project HyperMark.Web -- --open

# 查看帮助
dotnet run --project HyperMark.Web -- --help
```

也可以用环境变量指定监听地址（适合由进程管理器注入配置）：

```bash
HYPERMARK_URL=http://localhost:8080 dotnet run --project HyperMark.Web
```

优先级：`--url` > `HYPERMARK_URL` > `~/.hypermark/config.json`。

### 浏览器插件开发

插件源码位于 `extras/browser-extension/`（Node.js >= 16）：

```bash
cd extras/browser-extension

npm install
npm run dev    # 监听构建
npm run build  # 清理并构建到 dist/
```

`npm run build` 分两步：`vite build --config vite.content.config.ts` 以 IIFE 格式打包 content script，再执行 `vite build --config vite.main.config.ts` 打包 popup、background、admin 并生成 `manifest.json`、复制图标。

在 Chrome/Edge 的 `chrome://extensions/` 开启开发者模式，通过「加载已解压的扩展程序」选择 `extras/browser-extension/dist` 目录。插件功能与使用说明见 [使用指南](USER_GUIDE.md#浏览器插件功能)。

#### 插件存储键名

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

#### 插件权限

| 权限 | 用途 |
|------|------|
| `activeTab` | 访问当前标签页信息 |
| `storage` | 存储配置和缓存数据 |
| `tabs` | 与标签页通信、按标签页切换图标 |
| `contextMenus` | 域名映射右键菜单 |
| `notifications` | 域名映射结果通知 |
| `alarms` | MV3 定时任务（健康检查、分类刷新、菜单刷新） |
| `<all_urls>` | 在所有网站注入内容脚本 |

### 自定义配置

编辑 `~/.hypermark/config.json`：

```json
{
  "http": "http://localhost:8080",
  "apiKey": "首次启动自动生成的 API Key",
  "syncIntervalMinutes": 5
}
```

| 字段 | 说明 | 默认值 |
|------|------|--------|
| `http` | HTTP 监听地址 | `http://localhost:5000` |
| `apiKey` | API 鉴权密钥（首次启动自动生成） | 自动生成 |
| `syncIntervalMinutes` | SQLite 同步到文件备份的间隔（分钟） | `5` |

### API 安全

服务采用 API Key 鉴权机制。首次启动时自动生成 API Key，保存在配置文件中。

浏览器插件等客户端需要在配置中输入 API Key 后才能访问服务。详见 [API 文档](API.md)。

### 发布

```powershell
# 运行发布脚本（生成两个版本）
./publish.ps1

# 或手动发布
dotnet publish HyperMark.Web/HyperMark.Web.csproj -c Release -r win-x64 -o ./publish/self-contained
dotnet publish HyperMark.Web/HyperMark.Web.csproj -c Release -r win-x64 -o ./publish/dependent -p:SelfContained=false
```

- **Self-Contained 版本**：体积大，无需额外安装 .NET 运行时
- **框架依赖版本**：体积小，需用户安装 .NET 运行时

### 使用司命（Siming）托管

如果用司命这类托盘进程管理器长期托管，建议先发布为独立版本，再用 `shell: none` 直接启动 exe，这样停止时能完整走优雅停机：

```powershell
dotnet publish HyperMark.Web/HyperMark.Web.csproj -c Release -r win-x64 -o publish/self-contained -p:SelfContained=true
```

在司命的 `processes.json` 中添加：

```json
{
  "id": "hypermark",
  "name": "HyperMark",
  "cwd": "D:\\projects\\HyperMark",
  "command": "D:\\projects\\HyperMark\\publish\\self-contained\\HyperMark.Web.exe --url http://localhost:5000",
  "shell": "none",
  "encoding": "utf-8",
  "autoStart": false,
  "extract": {
    "url": "\\[HyperMark\\] url=(https?://\\S+)",
    "apiKey": { "regex": "\\[HyperMark\\] apiKey=(\\S+)", "secret": true }
  },
  "actions": [
    { "label": "打开 HyperMark", "type": "open", "target": "${url}" },
    { "label": "复制 API Key", "type": "copy", "text": "${apiKey}" }
  ]
}
```

说明：

- `shell: none` 少一层 `cmd`/`pwsh` 转发信号，停止时 HyperMark 能正常优雅退出（服务端停机超时限制在 4 秒内）。
- `encoding` 用 `utf-8`：HyperMark 启动时会统一把控制台输出切到 UTF-8。
- 启动后会输出 `URL:` / `API Key:` 以及 `[HyperMark] url=…` / `[HyperMark] apiKey=…` 行，后者供司命的 `extract` 稳定提取，绑定成托盘快捷动作。
- 开发阶段也可以直接用 `dotnet run --project HyperMark.Web`（`shell: cmd`），但构建输出会混进日志，停止时也可能需要强杀，不建议长期这样托管。
- 不要在司命条目里加 `--open`，需要打开页面时用上面的托盘动作即可。

## API 参考

### 系统

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/health` | 健康检查（返回状态和版本号） |
| `POST` | `/api/replay/links` | 从操作日志重建链接数据 |

### 收藏

| 方法 | 路径 | 说明 |
|------|------|------|
| `POST` | `/api/mark` | 快捷收藏（url, title?, category?, tags?） |
| `POST` | `/api/unmark` | 取消收藏（url, force? — force=true 时按 HyperId 匹配删除） |
| `GET` | `/api/is_marked?url=` | 检查是否已收藏（返回 MarkStatus: 0=未收藏, 1=HyperId匹配, 3=URL匹配） |

### 站点

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/sites` | 获取所有站点 |
| `GET` | `/api/sites/{name}` | 获取站点详情 |
| `POST` | `/api/sites` | 创建站点（JSON body） |
| `PUT` | `/api/sites/{name}` | 更新站点 |
| `GET` | `/api/sites/{name}/domains` | 获取站点域名列表 |
| `POST` | `/api/sites/{name}/domains` | 添加域名 |
| `DELETE` | `/api/sites/{name}/domains/{domain}` | 删除域名 |
| `GET` | `/api/sites/{name}/links` | 获取站点下所有链接 |

### 链接

| 方法 | 路径 | 说明 |
|------|------|------|
| `POST` | `/api/links` | 创建链接 |
| `GET` | `/api/links?site=&category=&tag=&tags=&route=&q=&limit=&offset=` | 查询链接（分页） |
| `GET` | `/api/links/{url}` | 获取链接详情 |

**查询参数说明**：
- `site` - 按站点名筛选
- `category` - 按分类筛选
- `tag` - 按单个标签筛选（兼容旧接口）
- `tags` - 按多个标签筛选（AND 逻辑，链接必须包含所有指定标签）
- `route` - 按路由筛选（匹配 `page.route` 字段）
- `q` - 关键字搜索（匹配标题或 URL，不区分大小写）
| `PUT` | `/api/links/{url}` | 更新链接 |
| `DELETE` | `/api/links/{url}` | 删除链接 |
| `GET` | `/api/links/{url}/tags` | 获取链接标签 |
| `POST` | `/api/links/{url}/tags` | 为链接添加标签 |
| `DELETE` | `/api/links/{url}/tags/{tagId}` | 移除链接标签 |

### URL 解析

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/parse?url=` | 解析 URL，返回页面信息 |
| `GET` | `/api/parse/match?url=` | URL 匹配测试 |
| `POST` | `/api/parse/batch` | 批量解析 |

### 分类

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/categories` | 获取所有分类 |
| `GET` | `/api/categories/{name}` | 获取分类详情 |
| `POST` | `/api/categories` | 创建分类（name, parentName?） |
| `PUT` | `/api/categories/{name}` | 重命名分类 |
| `PATCH` | `/api/categories/{name}/move` | 移动分类 |
| `GET` | `/api/categories/{name}/links` | 获取分类下链接 |

### 标签

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/tags?q=` | 搜索标签 |
| `GET` | `/api/tags/autocomplete?q=&limit=` | 标签自动补全 |
| `GET` | `/api/tags/{id}` | 获取标签详情 |
| `POST` | `/api/tags` | 创建标签 |
| `PUT` | `/api/tags/{id}` | 更新标签 |
| `GET` | `/api/tags/{id}/links` | 获取标签关联链接 |

### 域名映射

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/domain-cnames` | 获取所有映射 |
| `POST` | `/api/domain-cnames` | 添加映射 |
| `DELETE` | `/api/domain-cnames/{domain}` | 删除映射 |

### 管理（破坏性操作）

| 方法 | 路径 | 说明 |
|------|------|------|
| `DELETE` | `/admin/sites/{name}` | 删除站点（含其下所有链接） |
| `DELETE` | `/admin/categories/{name}?force=` | 删除分类（存在子分类/链接时需 force=true） |
| `DELETE` | `/admin/tags/{id}` | 删除标签 |
| `POST` | `/admin/replay/links` | 重建链接数据 |

## 核心概念

### 站点（Site）

| 字段 | 类型 | 说明 |
|------|------|------|
| `name` | string | 唯一标识 |
| `title` | string | 显示名称 |
| `homepage` | string | 主页 URL |
| `domains` | string[] | 其他域名列表 |
| `routes` | Route[] | 路由规则 |
| `vars` | object | 自定义属性 |

### 路由（Route）

| 字段 | 类型 | 说明 |
|------|------|------|
| `name` | string | 路由名称 |
| `title` | string | 路由标题 |
| `pattern` | string | URL 模式（`{param}` 占位符） |
| `stdFormat` | string | 标准化 URL 格式 |
| `args` | RouteArg[] | 参数说明 |
| `tags` | string[] | 分类标签 |

### 链接（Link）

| 字段 | 类型 | 说明 |
|------|------|------|
| `url` | string | 链接地址 |
| `name` | string | 链接名称 |
| `title` | string | 链接标题 |
| `createdAt` | datetime | 收藏时间 |
| `category` | string | 所属分类 |
| `tags` | string[] | 标签列表 |
| `page` | Page? | 解析后的页面元信息（可选） |

### Page 元信息

| 字段 | 类型 | 说明 |
|------|------|------|
| `original` | string | 原始 URL |
| `std` | string | 标准化 URL |
| `args` | object | 解析参数 |
| `site` | string | 所属站点 |
| `route` | string | 匹配的路由 |
| `hyperId` | string | 标准 ID（`site://std_url`） |

### 收录状态（MarkStatus）

| 状态 | 值 | 说明 |
|------|----|------|
| `No` | 0 | 未收录 |
| `Half` | 1 | 标准 URL 相同但原始 URL 不同 |
| `Full` | 3 | 完全匹配 |

## opencode Skills

项目在 `.opencode/skills/` 下配置了 opencode 技能，opencode 会按任务描述自动加载，也可以直接用自然语言说明需求来触发：

### gen-site — 自动生成站点定义

当用户提供一个网站 URL，自动抓取页面链接并生成 HyperMark Site JSON 定义。

**触发词**：`生成站点`、`抓取站点`、`gen-site`、`分析网站路由`

**使用方式**：

```
生成站点 https://www.example.com
```

**工作流程**：

1. 抓取页面，提取所有链接（支持多层次抓取：首页 → 分区页 → 内容页）
2. 按 URL 结构分组，识别路由模式（路径参数、查询参数、混合型）
3. 生成符合 HyperMark 格式的 Site JSON

**示例**：

```
生成站点 https://github.com
```

输出：

```json
{
  "title": "GitHub",
  "name": "github",
  "homepage": "https://github.com",
  "domains": ["github.com", "www.github.com"],
  "routes": [
    {
      "title": "仓库",
      "name": "repo",
      "pattern": "/{owner}/{repo}",
      "args": [
        { "title": "所有者", "name": "owner", "default": null, "isRequired": true },
        { "title": "仓库名", "name": "repo", "default": null, "isRequired": true }
      ],
      "stdFormat": "/{owner}/{repo}",
      "tags": ["@repo"]
    }
  ],
  "vars": {}
}
```

**依赖**：

```bash
# 需要 Node.js（用于页面抓取脚本）
node scripts/fetch_links.mjs "<url>" --proxy http://127.0.0.1:10809

# 可选：Python Scrapling（反爬虫严格的站点）
pip install scrapling
```

## curl 示例

> 以下示例假设 API Key 为 `your-api-key`，实际使用时请替换为配置文件中的 `apiKey` 值。
> 健康检查接口 `/api/health` 无需 API Key。

```bash
# 健康检查（无需 API Key）
curl http://localhost:5000/api/health

# 收藏链接
curl -X POST http://localhost:5000/api/mark \
  -H "Content-Type: application/json" \
  -H "X-Api-Key: your-api-key" \
  -d '{"url": "https://github.com/user/repo", "title": "My Repo"}'

# 检查是否已收藏
curl -H "X-Api-Key: your-api-key" \
  "http://localhost:5000/api/is_marked?url=https%3A%2F%2Fgithub.com%2Fuser%2Frepo"

# 创建站点
curl -X POST http://localhost:5000/api/sites \
  -H "Content-Type: application/json" \
  -H "X-Api-Key: your-api-key" \
  -d '{
    "name": "github",
    "title": "GitHub",
    "homepage": "https://github.com",
    "routes": [
      {
        "name": "repo",
        "title": "仓库",
        "pattern": "/{owner}/{repo}",
        "stdFormat": "/{owner}/{repo}"
      }
    ]
  }'

# 创建分类
curl -X POST http://localhost:5000/api/categories \
  -H "Content-Type: application/json" \
  -H "X-Api-Key: your-api-key" \
  -d '{"name": "技术", "parentName": null}'

# 解析 URL
curl -H "X-Api-Key: your-api-key" \
  "http://localhost:5000/api/parse?url=https%3A%2F%2Fgithub.com%2Fuser%2Frepo"

# 查询链接（带筛选）
curl -H "X-Api-Key: your-api-key" \
  "http://localhost:5000/api/links?route=repo/{owner}/{name}&tags=starred&tags=important"
curl -H "X-Api-Key: your-api-key" \
  "http://localhost:5000/api/links?q=github"
```
