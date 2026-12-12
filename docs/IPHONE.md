# EBOOK · iPhone 阅读图集

[项目首页](../README.md) · [轻小说](#轻小说) · [正文与排版](#正文与排版) · [漫画](#漫画) · [截图说明](#截图说明)

## 轻小说

### 首页 · 续读与推荐

打开《潮汐来信》，从上次离开的地方接着读。左右滑过封面，就能翻到下一本推荐。

| 继续阅读《潮汐来信》 · 浅色 | 今日推荐《星轨列车》 · 深色 |
| --- | --- |
| [![继续阅读《潮汐来信》 · 浅色](screenshots/iphone/browser-home.webp)](screenshots/iphone/browser-home.webp) | [![今日推荐《星轨列车》 · 深色](screenshots/iphone/browser-stars.webp)](screenshots/iphone/browser-stars.webp) |

### 探索与书架

从题材分类找新书，或在「我的书」里按阅读时间排序，也可以直接搜索书名和作者。

| 探索 · 轻小说分类 | 书架 · 六本插画封面 |
| --- | --- |
| [![探索 · 轻小说分类](screenshots/iphone/browser-explore.webp)](screenshots/iphone/browser-explore.webp) | [![书架 · 六本插画封面](screenshots/iphone/browser-library.webp)](screenshots/iphone/browser-library.webp) |

### 搜索与详情

搜索支持书名、作者、别名和编号。点开封面，简介、标签和分卷列表会一起展开。

| 搜索 · 最近搜过与书库精选 | 详情 · 《潮汐来信》第一卷 |
| --- | --- |
| [![搜索 · 最近搜过与书库精选](screenshots/iphone/browser-search.webp)](screenshots/iphone/browser-search.webp) | [![详情 · 《潮汐来信》第一卷](screenshots/iphone/browser-detail.webp)](screenshots/iphone/browser-detail.webp) |

### 阅读记录与换书

| 书架 · 续读进度和本周阅读时间 | 首页 · 滑到《春日倒计时》 |
| --- | --- |
| [![书架 · 续读进度和本周阅读时间](screenshots/iphone/browser-shelf.webp)](screenshots/iphone/browser-shelf.webp) | [![首页 · 滑到《春日倒计时》](screenshots/iphone/browser-spring.webp)](screenshots/iphone/browser-spring.webp) |

## 正文与排版

> 邮局关门前的最后一分钟，我收到了一封寄给明天的信。

| 《潮汐来信》 · 海风送来的信 | 目录 · 跳转到其他章节 |
| --- | --- |
| [![《潮汐来信》 · 海风送来的信](screenshots/iphone/browser-reading.webp)](screenshots/iphone/browser-reading.webp) | [![目录 · 跳转到其他章节](screenshots/iphone/browser-toc.webp)](screenshots/iphone/browser-toc.webp) |

| 字体 · 字号、行距与翻页方式 | 纸张 · 夜读、纸白、羊皮与纯黑 |
| --- | --- |
| [![字体 · 字号、行距与翻页方式](screenshots/iphone/browser-font.webp)](screenshots/iphone/browser-font.webp) | [![纸张 · 夜读、纸白、羊皮与纯黑](screenshots/iphone/browser-paper.webp)](screenshots/iphone/browser-paper.webp) |

以上为 **Chrome 浏览器模拟 iPhone 视口**，使用本地离线构建。没有叠加系统图标或设备外框。

## 漫画

以下四张为 **iPhone 16 Pro 模拟器**截图。保留系统状态栏和灵动岛区域。测试书名用作标签，封面和带页码的画面由本地脚本绘制。

| 探索 · 漫画分类 | 详情 · 章节列表 |
| --- | --- |
| [![探索 · 漫画分类](screenshots/iphone/sim-explore.webp)](screenshots/iphone/sim-explore.webp) | [![详情 · 章节列表](screenshots/iphone/sim-chapters.webp)](screenshots/iphone/sim-chapters.webp) |

| 阅读 · 纵向连续翻看 | 书架 · 回到第六页 |
| --- | --- |
| [![阅读 · 纵向连续翻看](screenshots/iphone/sim-comic.webp)](screenshots/iphone/sim-comic.webp) | [![书架 · 回到第六页](screenshots/iphone/sim-shelf.webp)](screenshots/iphone/sim-shelf.webp) |

## 截图说明

- 页面取自 [`b8d1977`](https://github.com/shihshdh/ebook/commit/b8d19771f330467a0e3c93bd0a3a24dbbc3b044f) 的[离线测试构建](../scripts/ios-tour-fixture.mjs)。点击图片可查看 1206 × 2622 像素的完整截图。**本页没有真机截图。**
- 轻小说与正文使用 Windows 上的 Chrome，通过 Playwright 模拟 402 × 874 的触摸视口、3 倍像素密度和安全区。玻璃效果和字体可能与 iOS 的 WKWebView 有差别。
- 六本轻小说为演示书目。封面插画由内置 image_gen 生成，书名和作者名为样本排版。《潮汐来信》使用原创试读片段。封面、书目信息和阅读记录在截图前载入测试书库，由应用渲染。搜索词、来源数量和进度仅反映离线样本。
- 漫画图片来自 [iOS 第 47 次巡检](https://github.com/shihshdh/ebook/actions/runs/49002880577) 通过的 `tour (16pro-dark)` 任务。操作步骤见[模拟器巡检脚本](../scripts/ios-tour.mjs)。
