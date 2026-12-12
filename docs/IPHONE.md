# EBOOK · iPhone 界面图集

[项目首页](../README.md) · [其他平台截图](SCREENSHOTS.md) · [iOS 构建与巡检](BUILD.md#iphone)

这组图展示 [`b8d1977`](https://github.com/shihshdh/ebook/commit/b8d19771f330467a0e3c93bd0a3a24dbbc3b044f) 的界面。点击图片可查看完整的 1206 × 2622 像素画面。**本页没有真机截图。**

## iPhone 16 Pro 模拟器

以下六张来自 [iOS 巡检第 47 次运行](https://github.com/shihshdh/ebook/actions/runs/49002880577) 中通过的 `tour (16pro-dark)` 任务。首轮拖动发生在切换到系统深色外观之前，因此第二张图是浅色。截图保留了模拟器的系统栏和灵动岛。

### 首页与底部导航

首页背景延伸到状态栏。按住底栏向右拖动时，玻璃选中框跟随手指移动。右图截在松手之前，首页内容仍然可见。

| 首页 · 深色推荐 | 底部导航 · 拖向书架 |
| --- | --- |
| [![首页 · 深色推荐](screenshots/iphone/sim-home.webp)](screenshots/iphone/sim-home.webp) | [![底部导航 · 拖向书架](screenshots/iphone/sim-tabs.webp)](screenshots/iphone/sim-tabs.webp) |

### 探索与选章

在探索页切换到漫画，按题材浏览。点开作品后，可在详情面板里选择章节或加入书架。

| 探索 · 漫画分类 | 作品详情 · 章节列表 |
| --- | --- |
| [![探索 · 漫画分类](screenshots/iphone/sim-explore.webp)](screenshots/iphone/sim-explore.webp) | [![作品详情 · 章节列表](screenshots/iphone/sim-chapters.webp)](screenshots/iphone/sim-chapters.webp) |

### 漫画阅读与续读

左图是纵向连续阅读，点按画面中央可以切换工具栏。右图显示翻到第六页后回到书架的续读入口。

| 漫画 · 连续阅读 | 书架 · 继续阅读 |
| --- | --- |
| [![漫画 · 连续阅读](screenshots/iphone/sim-comic.webp)](screenshots/iphone/sim-comic.webp) | [![书架 · 继续阅读](screenshots/iphone/sim-shelf.webp)](screenshots/iphone/sim-shelf.webp) |

## 浏览器模拟 iPhone 视口

以下六张来自 Windows 上的 Chrome。Playwright 使用 402 × 874 CSS 像素的触摸视口、3 倍像素密度和模拟安全区，加载本地离线构建。浏览器没有绘制 iOS 系统图标，字体和玻璃效果也可能与 WKWebView 有差别。

### 首页与搜索

首页展示本地导入的《山水小品选》。搜索页的最近记录、书库精选和分类入口都使用本地样本。

| 首页 · 上次读到的位置 | 搜索 · 历史与分类 |
| --- | --- |
| [![首页 · 上次读到的位置](screenshots/iphone/browser-home.webp)](screenshots/iphone/browser-home.webp) | [![搜索 · 历史与分类](screenshots/iphone/browser-search.webp)](screenshots/iphone/browser-search.webp) |

### 正文与目录

《桃花源记》以纸白主题排版。打开目录后，蓝色高亮标出当前篇目。

| 正文 · 桃花源记 | 目录 · 当前篇目 |
| --- | --- |
| [![正文 · 桃花源记](screenshots/iphone/browser-reading.webp)](screenshots/iphone/browser-reading.webp) | [![目录 · 当前篇目](screenshots/iphone/browser-toc.webp)](screenshots/iphone/browser-toc.webp) |

### 字体与纸张

| 字体 · 字号、行距与翻页方式 | 纸张 · 阅读主题 |
| --- | --- |
| [![字体 · 字号、行距与翻页方式](screenshots/iphone/browser-font.webp)](screenshots/iphone/browser-font.webp) | [![纸张 · 阅读主题](screenshots/iphone/browser-paper.webp)](screenshots/iphone/browser-paper.webp) |

## 截图来源

- 两组图均使用项目的[离线测试构建](../scripts/ios-tour-fixture.mjs)。模拟器的操作步骤见[巡检脚本](../scripts/ios-tour.mjs)。书目数量、搜索词和阅读进度仅用于演示。
- 漫画中的几何书封和带页码的画面由测试脚本用 Canvas 绘制。书名用作测试标签。文字书衣由应用根据书名生成，正文取自公版古文。
- 图片由完整截图转为 WebP，去除了文件元数据，保留原始尺寸。
