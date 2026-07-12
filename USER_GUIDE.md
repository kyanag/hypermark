# HyperMark 使用指南

## 概述

HyperMark 是一个增强版网页收藏工具，由两个部分组成：

| 组件 | 说明 |
|------|------|
| **HyperMark 服务** | 后端 API 服务 + Windows 桌面应用 |
| **HyperMark Extension** | Chrome 浏览器插件（[项目地址](https://github.com/kyanag/hypermark-extension)） |

两者配合使用，提供完整的网页收藏体验。

## 安装

### 浏览器插件安装

```bash
# 克隆插件项目
git clone https://github.com/kyanag/hypermark-extension.git
cd hypermark-extension

# 安装依赖并构建
npm install
npm run build
```

在 Chrome 中加载插件：
1. 打开 `chrome://extensions/`
2. 开启右上角「开发者模式」
3. 点击「加载已解压的扩展程序」
4. 选择项目中的 `dist` 目录

### 后端服务下载

从 [GitHub Releases](https://github.com/kyanag/HyperMark/releases) 下载最新版本：

| 文件 | 说明 |
|------|------|
| `HyperMark-desktop-self-contained.zip` | 无需安装 .NET，推荐 |
| `HyperMark-desktop-framework-dependent.zip` | 体积小，需先安装 [.NET 10 运行时](https://dotnet.microsoft.com/download) |

解压到任意目录，运行 `HyperMark.Desktop.exe` 即可。

### 首次启动

启动后 HyperMark 会最小化到系统托盘（任务栏右下角），并自动启动 Web 服务。右键点击托盘图标可打开菜单。

## 系统托盘菜单

右键点击托盘图标：

```
✓ 服务运行中
──────────────
暂停服务          暂停/恢复 Web 服务
打开 Web 界面     在浏览器中打开管理面板
打开数据目录      打开 ~/.hypermark 文件夹
重载数据          重新加载数据文件
──────────────
设置 ▶
  开机自动启动    开机时自动启动 HyperMark
  复制 API Key    将 API Key 复制到剪贴板
  重新生成 API Key
──────────────
退出
```

单击托盘图标可直接打开 Web 管理界面。

## Web 管理界面

在浏览器中打开 `http://localhost:5000`（默认地址），可进行：

- **链接管理**：查看、搜索、编辑、删除已收藏的链接
- **站点管理**：定义网站的 URL 路由规则
- **分类管理**：创建多级树形分类，拖拽移动
- **标签管理**：管理标签，支持自动补全
- **图片管理**：上传本地图片或收藏远程图片链接

## 配置

配置文件位于 `~/.hypermark/config.json`：

```json
{
  "http": "http://localhost:5000",
  "apiKey": "首次启动自动生成",
  "autoStart": false,
  "startMinimized": false
}
```

| 字段 | 说明 | 默认值 |
|------|------|--------|
| `http` | Web 服务监听地址 | `http://localhost:5000` |
| `apiKey` | API 鉴权密钥（首次启动自动生成） | 自动生成 |
| `autoStart` | 开机自动启动 | `false` |
| `startMinimized` | 启动后最小化到托盘 | `false` |

修改配置后需要重启 HyperMark 生效（或通过托盘菜单「重载数据」刷新数据）。

### 浏览器插件配置

在 Chrome 中右键点击 HyperMark 插件图标，选择「选项」进行配置：

| 配置项 | 说明 | 默认值 |
|--------|------|--------|
| API 地址 | 后端服务地址 | `http://localhost:5000` |
| 浮动按钮 | 是否在页面显示浮动收藏按钮 | 启用 |
| 屏蔽列表 | 不显示浮动按钮的域名列表 | 空 |

配置 API Key：在插件选项页面的「API Key」字段中填入从托盘菜单复制的密钥。

## 浏览器插件功能

HyperMark Extension 提供以下功能：

| 功能 | 说明 |
|------|------|
| 浮动收藏按钮 | 页面右下角可拖拽的按钮，一键收藏/取消收藏 |
| 收藏编辑面板 | 右键点击按钮打开，可编辑标题、分类、标签 |
| 收藏夹侧边栏 | 点击按钮中的📁图标打开，显示当前站点收藏 |
| 链接状态悬浮 | 鼠标悬停在链接上显示收藏状态 |
| 域名映射 | 右键菜单将域名映射到站点 |
| SPA 支持 | 自动检测单页应用 URL 变化 |

### 浮动按钮状态

| 状态 | 外观 | 说明 |
|------|------|------|
| 未收藏 | 默认样式 | 当前页面未收藏 |
| 已收藏 | 蓝色背景 | 当前 URL 精确匹配 |
| 半匹配 | 蓝色条纹 | HyperId 匹配但 URL 不同 |
| 错误 | 橙色背景 | 后端服务不可用 |

## 使用场景

### 场景一：浏览器插件 + 桌面应用

最完整的使用方式：
1. 启动 HyperMark.Desktop（自动启动Web 服务）
2. 安装浏览器插件并配置 API 地址和 Key
3. 浏览网页时点击浮动按钮一键收藏
4. 通过 Web 管理界面或插件侧边栏管理收藏

### 场景二：浏览器插件 + 独立Web 服务

适合服务器部署：
1. 部署 HyperMark.Web 服务
2. 安装浏览器插件并配置远程 API 地址
3. 多设备共享收藏数据

### 场景三：仅使用 API

通过curl或脚本调用API（见下方 API 使用）。

## API 使用

HyperMark 提供 RESTful API，可供浏览器插件或其他工具调用。

### 鉴权

除健康检查外，所有 API 请求需要携带 API Key：

```bash
# 通过 Header（推荐）
curl -H "X-Api-Key: 你的API-Key" http://localhost:5000/api/links

# 通过 Query 参数
curl "http://localhost:5000/api/links?api_key=你的API-Key"
```

API Key 可通过托盘菜单「复制 API Key」获取。

### 常用接口

```bash
# 收藏链接
curl -X POST http://localhost:5000/api/mark \
  -H "Content-Type: application/json" \
  -H "X-Api-Key: 你的API-Key" \
  -d '{"url": "https://example.com/page", "title": "页面标题"}'

# 检查是否已收藏
curl -H "X-Api-Key: 你的API-Key" \
  "http://localhost:5000/api/is_marked?url=https%3A%2F%2Fexample.com%2Fpage"

# 查询链接
curl -H "X-Api-Key: 你的API-Key" \
  "http://localhost:5000/api/links?q=关键词"

# 健康检查（无需 API Key）
curl http://localhost:5000/api/health
```

完整 API 文档见 [API.md](API.md)。

## 数据目录

所有数据存储在 `~/.hypermark/` 目录下：

```
~/.hypermark/
├── config.json                 # 配置文件
├── sites/{name}.json           # 站点定义
├── bookmarks/[分类路径]/*.json # 链接收藏
├── categories.json             # 分类列表
├── tags.json                   # 标签列表
├── images.json                 # 图片索引
├── images/                     # 本地图片文件
├── sites.actions               # 站点操作日志（用于数据恢复）
└── links.actions               # 链接操作日志（用于数据恢复）
```

### 数据备份

备份 `~/.hypermark/` 目录即可完整备份所有数据。

### 数据恢复

如果数据文件损坏，可通过操作日志重建：

```bash
# 通过 API 恢复
curl -X POST http://localhost:5000/api/replay/links \
  -H "X-Api-Key: 你的API-Key"

# 或通过 Web 管理界面的管理功能
```

## 常见问题

### 端口被占用

修改 `~/.hypermark/config.json` 中的 `http` 字段，换一个端口：

```json
{
  "http": "http://localhost:8080"
}
```

### 无法启动

1. 检查是否已有实例在运行（查看系统托盘）
2. 检查 `~/.hypermark/` 目录权限
3. 查看日志文件：应用目录下的 `logs/_error.log`

### 托盘图标不显示

Windows 可能将图标隐藏到了溢出区域，点击任务栏的 `^` 箭头查找。

### API Key 丢失

通过托盘菜单「复制 API Key」获取，或直接查看 `~/.hypermark/config.json` 中的 `apiKey` 字段。

### 浏览器插件无法连接

1. 确认 HyperMark 正在运行（托盘图标显示「✓ 服务运行中」）
2. 确认插件中配置的地址和 API Key 正确
3. 检查防火墙是否阻止了本地连接

### 浮动按钮不显示

1. 检查插件选项中「启用浮动按钮」是否开启
2. 确认当前域名不在屏蔽列表中
3. 刷新页面后重试

### 收藏状态不同步

1. 点击浮动按钮检查后端服务状态
2. 如果显示橙色（错误状态），检查服务是否正常运行
3. 尝试刷新页面让插件重新检查状态
