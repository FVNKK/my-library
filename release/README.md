# My Library 0.1.0

本次为首个正式整理版本：在 WatchDeck 基础上重命名为 **My Library**，完成中文化、豆瓣/IMDb 在线搜索、自动补全导演、海报统一 JPG、详情浮层与可调宽度侧栏等改造。

## 发布文件

| 文件 | 用途 |
| --- | --- |
| `main.js` | Obsidian 插件主程序 |
| `manifest.json` | 插件元信息（ID：`my-library`，版本：`0.1.0`） |
| `styles.css` | 插件样式 |
| `My-Library-0.1.0.zip` | 可直接解压安装的完整插件包（含 README 与 LICENSE） |
| `SHA256SUMS.txt` | 文件校验值 |

## 安装

### 方式一：手动安装

1. 将 `main.js`、`manifest.json`、`styles.css` 放入 `<你的库>/.obsidian/plugins/my-library/`。
2. 重启或重新加载 Obsidian。
3. 在「设置 → 第三方插件」中启用 **My Library**。

### 方式二：使用压缩包

下载 `My-Library-0.1.0.zip`，解压到 `<你的库>/.obsidian/plugins/`，确保得到目录：

```text
<你的库>/.obsidian/plugins/my-library/
├── main.js
├── manifest.json
└── styles.css
```

## 版本与作者

- 版本：`0.1.0`
- 最低 Obsidian 版本：`1.5.0`
- 作者：FVNKK（https://github.com/FVNKK）
- 上游项目：https://github.com/fjordor-dev/watchdeck
- 许可：MIT License

## 校验

```text
c3568986b8334d2f5b07b96811afea3e322b2eaf40a1878301cb0652db7a2b2d  main.js
0b30fb2bb1ddac10ed0b0d309bfce44d6f0690e80a917b469257037a8c856cf0  manifest.json
c799fc85ef74d39fba1a4e3bdb7576e01be7e4088d8db16fa82c42a9ec16c4ab  styles.css
ed2df4dc4fe71ba3087b65f520cea020761006aee22aaa95f9287f3dc8679f28  My-Library-0.1.0.zip
```
