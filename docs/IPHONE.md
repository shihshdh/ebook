# EBOOK · iPhone

[项目首页](../README.md) · [选书与续读](#选书与续读) · [阅读器](#阅读器) · [桌面与手机](SCREENSHOTS.md) · [截图来源](#截图来源)

以下 12 张图来自 **iPhone 16 Pro 模拟器 · iOS 18.5**。点图可查看 1,206 × 2,622 的原始 PNG。

## 选书与续读

首页可以从上次读到的地方继续，也可以翻看今日推荐。下图左侧停在《血之辙》第 19 张，右侧是《三日间的幸福》的推荐页。

| 深色续读 | 浅色推荐 |
| :---: | :---: |
| <a href="screenshots/iphone/blood.png"><img width="330" src="screenshots/iphone/blood.png" alt="深色首页 · 血之辙"></a> | <a href="screenshots/iphone/recommendations.png"><img width="330" src="screenshots/iphone/recommendations.png" alt="浅色首页 · 三日间的幸福"></a> |

### 探索与搜索

截图时书库共收录 **4,928 本**，其中 2,994 本有插图。可以在「探索」按题材和插图筛选，也可以直接搜索书名或作者。

| 探索 · 题材分类 | 搜索 · 书库精选 |
| :---: | :---: |
| <a href="screenshots/iphone/explore.png"><img width="330" src="screenshots/iphone/explore.png" alt="探索 · 题材分类"></a> | <a href="screenshots/iphone/search.png"><img width="330" src="screenshots/iphone/search.png" alt="搜索 · 书库精选"></a> |

### 书籍详情与阅读进度

| 详情 · 三日间的幸福 | 续读 · Mythic-Rarity Raid Drops |
| :---: | :---: |
| <a href="screenshots/iphone/detail.png"><img width="330" src="screenshots/iphone/detail.png" alt="详情 · 三日间的幸福"></a> | <a href="screenshots/iphone/home.png"><img width="330" src="screenshots/iphone/home.png" alt="续读 · Mythic-Rarity Raid Drops"></a> |

## 阅读器

以下画面都来自 *Mythic-Rarity Raid Drops* 的英文原版 EPUB。打开目录，选择 **Level 1-1**，就能读到下方的片段。

| 原版封面 | 章节目录 |
| :---: | :---: |
| <a href="screenshots/iphone/cover.png"><img width="330" src="screenshots/iphone/cover.png" alt="原版封面"></a> | <a href="screenshots/iphone/contents.png"><img width="330" src="screenshots/iphone/contents.png" alt="章节目录"></a> |

### 同一段正文，两种纸张

| 夜读 | 纸白 |
| :---: | :---: |
| <a href="screenshots/iphone/reading.png"><img width="330" src="screenshots/iphone/reading.png" alt="夜读 · Level 1-1"></a> | <a href="screenshots/iphone/day.png"><img width="330" src="screenshots/iphone/day.png" alt="纸白 · Level 1-1"></a> |

### 阅读设置

在「字体」中可以选择宋体、黑体或楷体，调整字号和行距。切换到「纸张」可以更换阅读背景。

| 字体与行距 | 纸张选择 |
| :---: | :---: |
| <a href="screenshots/iphone/type.png"><img width="330" src="screenshots/iphone/type.png" alt="字体与行距"></a> | <a href="screenshots/iphone/paper.png"><img width="330" src="screenshots/iphone/paper.png" alt="纸张选择"></a> |

## 截图来源

GitHub Actions 在 macOS 上用 Xcode 构建 EBOOK 0.4.6，启动模拟器中的 App，再用 `xcrun simctl io screenshot` 直接截取 WKWebView 界面。状态栏时间统一为 9:41，原图保留系统状态栏和安全区。

| 画面 | GitHub Actions | 构建提交 |
| --- | --- | --- |
| 两种首页与书籍详情 | [运行 49061297485](https://github.com/shihshdh/ebook/actions/runs/49061297485) | [998965e](https://github.com/shihshdh/ebook/commit/998965e54f5520a2479acd9917bcf1c224b41c7c) |
| 探索、搜索、轻小说续读及阅读器 | [运行 49059606634](https://github.com/shihshdh/ebook/actions/runs/49059606634) | [1813def](https://github.com/shihshdh/ebook/commit/1813def48c26b6a434fa2b1258209e165a6178fa) |

两次运行使用相同的应用代码和默认联网书库。书目数量随上游更新，个人书架只显示已加入或导入的作品。

深色首页在模拟器中恢复了示例的续读进度，使用[《血之辙》第 11 集原版封面](https://www.bookwalker.com.tw/product/303569)，未展示漫画内页。选书界面的[推荐封面](../public/covers/sources.json)版权归各自权利人。

阅读器使用作者发布的 [*Mythic-Rarity Raid Drops* 英文 EPUB](https://8pr.itch.io/mrrd)，© 2025 eskay，封面插画 [ChaseFOX](https://www.youtube.com/@Chase_Fox)。应用按屏幕宽度重新分页，未改写原文或重绘封面。所展示的授权选段及其排版沿用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) 许可。仓库不附整本 EPUB。
