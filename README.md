# My Library

一个本地优先的 Obsidian 私人电影库：海报墙浏览、中文笔记属性、在线搜索添加电影（豆瓣 + IMDb）、自动补全导演、私藏管理与右侧详情浮层。

> 当前版本 `0.1.0`，最低 Obsidian 版本 `1.5.0`。
>
> 作者：**FVNKK** · 上游项目：[fjordor-dev/watchdeck](https://github.com/fjordor-dev/watchdeck)

## 界面预览

### 海报墙

![My Library 海报墙](pictures/1%20-%20library.png)

- 顶部显示影片总数与「全部 / 已看 / 想看 / 私藏」统计筛选。
- 支持按片名、导演或年份搜索，按最近修改、年份或片名排序。
- 右上角可切换海报网格与紧凑列表，并支持按导演筛选。

### 在线搜索与自动预填

![My Library 在线搜索](pictures/2%20-%20search.png)

- 同时搜索豆瓣与 IMDb，只保留电影结果并自动去重。
- 点击「选择」后自动填入片名、年份、导演和海报，并提示来源。
- 可选择将海报下载到本地，或直接使用在线海报链接。

### 影片详情

![My Library 电影笔记](pictures/3%20-%20note.png)

- 每篇电影笔记使用统一的中文属性：片名、导演、年份、状态、私藏、观看日期、封面。
- 打开笔记即可看到海报，正文只保留海报嵌入。
- 私藏属性使用 Obsidian 原生勾选框，与插件内的方形私藏按钮保持一致。
- 封面文件名与电影笔记同名，统一为 `片名 (年份).jpg`。

## 功能

- **海报墙与紧凑列表**：按「全部 / 已看 / 想看 / 私藏」筛选，支持按导演筛选、搜索与多种排序。
- **在线搜索**：同时搜索豆瓣与 IMDb，已有影片会标记为「已在库中」。
- **豆瓣 Cookie（可选）**：填写后可降低豆瓣限流概率。请求仅发送给豆瓣域名，不会发送给 IMDb 或图片服务。
- **自动补全导演**：选择豆瓣搜索结果后，自动从豆瓣移动端接口读取导演信息并填入表单。
- **海报保存**：默认下载封面到本地并统一保存为 `.jpg`；无法下载时回退为在线图片地址。
- **详情浮层**：右侧弹出、保留列表滚动位置，并支持拖动调宽。
- **私藏按钮**：使用 Obsidian 待办同款的方形勾选框，新建页与详情页保持一致。
- **统一笔记结构**：所有属性为中文，正文只保留海报；新建电影时自动按同一格式生成。

## 电影笔记结构

电影笔记位于设置中的「电影目录」（默认 `Artwork/Movie`），文件名为 `片名 (年份).md`；海报位于「海报目录」（默认 `附件/Posters`），文件名为 `片名 (年份).jpg`。

```yaml
---
片名: 龙猫
导演: 宫崎骏
年份: 1988
状态: 已看
私藏: false
观看日期: 2026-12-24
封面: 龙猫 (1988).jpg
---

![[龙猫 (1988).jpg]]
```

属性说明：

| 属性 | 说明 |
| --- | --- |
| `片名` | 电影名称 |
| `导演` | 一位或多位导演，多位使用 ` / ` 分隔 |
| `年份` | 上映年份 |
| `状态` | `已看` 或 `想看` |
| `私藏` | 是否加入私藏，布尔值 |
| `观看日期` | `YYYY-MM-DD`，可为空 |
| `封面` | 海报文件名或远程图片地址 |

## 安装

### 手动安装

1. 下载 `main.js`、`manifest.json` 和 `styles.css`。
2. 在库中创建目录 `<你的库>/.obsidian/plugins/my-library/`。
3. 将上述三个文件复制到该目录。
4. 重启或重新加载 Obsidian，在「设置 → 第三方插件」中启用 **My Library**。

### 设置项

在「设置 → My Library」中可配置：

- 电影笔记目录
- 海报目录
- 豆瓣 Cookie（可选）
- 详情侧栏宽度

插件的本地设置保存在 `.obsidian/plugins/my-library/data.json`，该文件已加入 `.gitignore`，不会提交到仓库。

## 隐私与网络

My Library 不使用遥测、统计或后台爬虫。只有在用户主动搜索或下载海报时才会发起网络请求：

| 域名 | 用途 |
| --- | --- |
| `movie.douban.com` | 豆瓣电影搜索建议与搜索页面 |
| `search.douban.com` | 豆瓣备用搜索通道 |
| `m.douban.com` | 豆瓣导演信息补全 |
| `img*.doubanio.com` | 豆瓣海报预览与下载（附带 Referer） |
| `v3.sg.media-imdb.com` | IMDb 搜索建议 |
| `m.media-amazon.com` | IMDb 海报预览与下载 |

豆瓣请求带有 1.2 秒最小间隔、搜索结果缓存、接口冷却与降级机制；遇到 403/418/429 等限流响应时会暂停豆瓣请求并回退 IMDb。

> **Cookie 安全提醒**：豆瓣 Cookie 以明文保存在本地 `data.json` 中。请不要公开该文件，也不要把包含 Cookie 的库同步到不受信任的位置；如 Cookie 泄露，请在豆瓣重新登录以使其失效。

## 发布与 Release

当前版本的发布文件整理在 `release/` 目录：

| 文件 | 说明 |
| --- | --- |
| `release/main.js` | 插件主程序 |
| `release/manifest.json` | 插件清单（版本 `0.1.0`） |
| `release/styles.css` | 插件样式 |
| `release/My-Library-0.1.0.zip` | 可直接解压安装的完整插件包 |
| `release/README.md` | 发布说明与安装方法 |
| `release/SHA256SUMS.txt` | 发布文件校验值 |

推送与 `manifest.json` 版本一致的标签（例如 `0.1.0`）后，GitHub Actions 会自动创建 Release，并上传 `main.js`、`manifest.json`、`styles.css` 以及 `My-Library-<版本>.zip`。

```powershell
git tag 0.1.0
git push origin 0.1.0
```

## 作者与上游项目

- **当前项目**：My Library
- **作者**：FVNKK（[https://github.com/FVNKK](https://github.com/FVNKK)）
- **上游项目**：[fjordor-dev/watchdeck](https://github.com/fjordor-dev/watchdeck)

本版本基于上游 WatchDeck 修改，遵循 [MIT License](LICENSE)，并保留原作者署名与许可声明。原插件布局与工作流灵感来自 [Game Shelf](https://github.com/tetsuya-dev-jp/obsidian-game-shelf)。

## 与上游原版的差异

本版本针对个人中文电影库做了大幅精简与改造：

- 全部界面与属性汉化为中文
- 移除电视剧、评分、类型、标签、流媒体格式、年度目标、每日笔记同步、CSV 导入、本地视频扫描等功能
- 移除 Notion 相关字段与入口
- 新增豆瓣搜索、Cookie 限流保护、豆瓣导演自动补全与备用搜索通道
- 新增海报统一 JPG、防盗链图片加载、详情浮层、侧栏拖拽调宽、自定义主题下拉框
- 正文仅保留海报嵌入

## 许可

My Library 是独立社区插件，与 Obsidian、豆瓣、IMDb 无关联。电影元数据与海报版权归各自权利人所有。

基于 [fjordor-dev/watchdeck](https://github.com/fjordor-dev/watchdeck) 修改，遵循 [MIT License](LICENSE)。
