# EBOOK · iPhone

[项目首页](../README.md) · [桌面与手机](SCREENSHOTS.md) · [阅读器](#阅读器) · [截图来源](#截图来源)

## 选书与续读

| 深色首页 · 血之辙 | 浅色首页 · 三日间的幸福 |
| :---: | :---: |
| <a href="screenshots/iphone/blood.png"><img width="330" src="screenshots/iphone/blood.png" alt="深色首页 · 血之辙"></a> | <a href="screenshots/iphone/recommendations.png"><img width="330" src="screenshots/iphone/recommendations.png" alt="浅色首页 · 三日间的幸福"></a> |

| 探索 · 题材分类 | 搜索 · 书库精选 |
| :---: | :---: |
| <a href="screenshots/iphone/explore.png"><img width="330" src="screenshots/iphone/explore.png" alt="探索 · 题材分类"></a> | <a href="screenshots/iphone/search.png"><img width="330" src="screenshots/iphone/search.png" alt="搜索 · 书库精选"></a> |

| 详情 · 三日间的幸福 | 续读 · Mythic-Rarity Raid Drops |
| :---: | :---: |
| <a href="screenshots/iphone/detail.png"><img width="330" src="screenshots/iphone/detail.png" alt="详情 · 三日间的幸福"></a> | <a href="screenshots/iphone/home.png"><img width="330" src="screenshots/iphone/home.png" alt="续读 · Mythic-Rarity Raid Drops"></a> |

## 阅读器

从封面、目录进入 *Mythic-Rarity Raid Drops* 的 Level 1-1。下方两种纸张显示同一段原文，点图可查看原尺寸。

| 原版封面 | 章节目录 |
| :---: | :---: |
| <a href="screenshots/iphone/cover.png"><img width="330" src="screenshots/iphone/cover.png" alt="原版封面"></a> | <a href="screenshots/iphone/contents.png"><img width="330" src="screenshots/iphone/contents.png" alt="章节目录"></a> |

| 夜读 · Level 1-1 | 纸白 · Level 1-1 |
| :---: | :---: |
| <a href="screenshots/iphone/reading.png"><img width="330" src="screenshots/iphone/reading.png" alt="夜读 · Level 1-1"></a> | <a href="screenshots/iphone/day.png"><img width="330" src="screenshots/iphone/day.png" alt="纸白 · Level 1-1"></a> |

| 字体与行距 | 纸张选择 |
| :---: | :---: |
| <a href="screenshots/iphone/type.png"><img width="330" src="screenshots/iphone/type.png" alt="字体与行距"></a> | <a href="screenshots/iphone/paper.png"><img width="330" src="screenshots/iphone/paper.png" alt="纸张选择"></a> |

## 截图来源

EBOOK 0.4.6 在 GitHub Actions 的 macOS 上通过 Xcode 构建，在 **iPhone 16 Pro 模拟器 · iOS 18.5** 中启动。图中为 App 的 WKWebView 实际界面。通过 `xcrun simctl io screenshot` 保存原始 PNG，保留系统状态栏和安全区。模拟器的状态栏时间统一设置为 9:41。

| 画面 | GitHub Actions | 构建提交 |
| --- | --- | --- |
| 两种首页与书籍详情 | [运行 49061297485](https://github.com/shihshdh/ebook/actions/runs/49061297485) | [998965e](https://github.com/shihshdh/ebook/commit/998965e54f5520a2479acd9917bcf1c224b41c7c) |
| 探索、搜索、轻小说续读及阅读器 | [运行 49059606634](https://github.com/shihshdh/ebook/actions/runs/49059606634) | [1813def](https://github.com/shihshdh/ebook/commit/1813def48c26b6a434fa2b1258209e165a6178fa) |

两次运行使用同一版应用代码。模拟器联网载入默认书目，截图时共 4,928 本。书架只显示本机加入的作品。深色首页复现了示例中的《血之辙》第 19 张续读位置，使用[东立出版的第 11 集封面](https://www.bookwalker.com.tw/product/303569)，未展示漫画内页。选书界面的[推荐封面](../public/covers/sources.json)版权归各自权利人。

阅读器使用作者发布的 [*Mythic-Rarity Raid Drops* 英文 EPUB](https://8pr.itch.io/mrrd)，© 2025 eskay，封面插画 [ChaseFOX](https://www.youtube.com/@Chase_Fox)。应用按屏幕宽度重新分页，未改写原文或重绘封面。所展示的授权选段及其排版沿用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) 许可。仓库不附整本 EPUB。
