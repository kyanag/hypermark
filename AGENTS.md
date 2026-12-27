# AGENTS.md
使用中文

## 项目概述

HyperMark 是一个增强版网页收藏工具，通过命令行启动 Web 后端服务，使用浏览器访问管理界面。

核心功能：站点管理、路由管理、链接管理、分类管理（多级树形）、标签管理（搜索+自动补全）。

## 技术栈

- .NET 10.0 / C# ASP.NET Core Minimal API
- SQLite 主存储 + 文件系统备份

## 解决方案

```
HyperMark/              # 核心库（Models、Storage、Matching、Parsers）
HyperMark.Web/          # Web 后端与 CLI 入口，含 REST API 和 wwwroot 前端
HyperMark.Tests/        # 单元测试（xunit）
extras/                 # 附带的功能性实现
  browser-extension/    # 浏览器插件（TypeScript / Vite / Chrome MV3）
```

## 核心数据模型

- **Site**：站点定义，name 为唯一标识，含 title/homepage/domains/routes/vars
- **Link**：核心实体，含 url/title/category/tags/page（可选）
- **Route**：URL 匹配规则，支持 `{param}` 占位符
- **Category**：树形结构，通过 ParentId 实现层级

## 存储层架构

主链路：`SQLiteStorage` → `ActionLogger` → `Repository`，另有 `StorageSyncService` 定期将 SQLite 数据同步到 `LocalStorage` 作为文件备份，并支持反向恢复。

- **SQLiteStorage**：主存储（SQLite 数据库）
- **LocalStorage**：文件系统备份，原子写入（.tmp + File.Move）
- **ActionLogger**：记录写操作到 .actions 文件，支持数据恢复
- **StorageSyncService**：定时同步与恢复；启动时若 SQLite 为空而文件备份有数据，自动执行一次 LocalStorage → SQLite 迁移（完成后写入 `.sqlite-migrated` 标记，避免用户清空数据后重启又被恢复）
- **Repository**：业务验证（分类树防循环等）

## API 安全

API Key 鉴权保护 `/api/*` 与 `/admin/*`（`/api/health` 除外）。首次启动自动生成，保存于 `~/.hypermark/config.json`。支持 `X-Api-Key` Header 或 `api_key` Query 参数传递。管理后台页面在缺少 Key 或接口返回 401 时跳转到 `/auth.html` 输入 Key。

## 数据目录

用户数据存储在 `~/.hypermark/`，含 config.json、data.db（SQLite 主存储）、backup/（sites/、bookmarks/、categories.json、tags.json 等文件备份）、actions/（sites.actions、links.actions 操作日志）等。

## 启动与打包

```bash
dotnet run --project HyperMark.Web                          # 启动 Web 后端
dotnet run --project HyperMark.Web -- --url http://localhost:8080 --open  # 指定地址并打开浏览器
dotnet run --project HyperMark.Web -- --help                # 查看命令行参数
```

推送 `v*` 标签自动触发 GitHub Actions Release 构建（独立版/框架依赖版）。

服务端按常驻进程设计，可由司命（Siming）等进程管理器托管：支持 Ctrl+C/Ctrl+Break 优雅退出，停机超时 4 秒，控制台输出为 UTF-8。

## 开发参考

详细需求参见 `README.md` 和 `USER_GUIDE.md`。
