<div align="center">

# EBOOK

轻小说与漫画阅读器 · iPhone / 安卓 / Windows

[下载最新版](https://github.com/shihshdh/ebook/releases/latest) · [iPhone 原图](docs/IPHONE.md) · [桌面与手机](docs/SCREENSHOTS.md) · [安装与更新](#安装与更新) · [开发](docs/BUILD.md)

</div>

<picture>
  <source media="(max-width: 540px)" srcset="docs/screenshots/phone-home-dark.jpg">
  <img alt="深色首页。桌面端推荐《我想吃掉你的胰脏》，iPhone 从《血之辙》第 19 张继续阅读" src="docs/screenshots/hero-dark.jpg" width="100%">
</picture>

<p align="center">
  <a href="docs/screenshots/iphone/blood.png">查看深色首页原图</a> · <a href="docs/SCREENSHOTS.md#浅色首页">切换到浅色预览</a>
</p>

## 下载

| 平台 | 安装包 |
| --- | --- |
| [iPhone](#iphone-安装) · iOS 15+ | [EBOOK_0.4.8_ios-unsigned.ipa](https://github.com/shihshdh/ebook/releases/download/v0.4.8/EBOOK_0.4.8_ios-unsigned.ipa) |
| 安卓 | [EBOOK_0.4.8.apk](https://github.com/shihshdh/ebook/releases/download/v0.4.8/EBOOK_0.4.8.apk) |
| Windows 10 / 11 · x64 | [EBOOK_0.4.8_x64-setup.exe](https://github.com/shihshdh/ebook/releases/download/v0.4.8/EBOOK_0.4.8_x64-setup.exe) |

iPhone 需要用 SideStore 签名。安卓和 Windows 可以直接安装。升级前建议在「插件 → 账户 → 导出备份」保存书架数据，随后覆盖安装，保留原应用。

## 找书与续读

在「探索」按题材选书，或在「搜索」输入书名、作者。搜索会同时查文库和已启用的书源。同名、同作者的作品合并显示，点开封面就能查看简介、分卷和各来源的下载入口。

[![左侧为探索，中间为深色《血之辙》续读首页，右侧为搜索](docs/screenshots/discover-blood-9e7069a284.jpg)](docs/IPHONE.md#选书与续读)

[探索](docs/screenshots/iphone/explore.png) · [首页](docs/screenshots/iphone/blood.png) · [搜索](docs/screenshots/iphone/search.png) · [书籍详情](docs/screenshots/iphone/detail.png)

## 漫画与正文

| 阅读场景 | 操作 |
| --- | --- |
| 上下看条漫 | 打开一话，轻点屏幕中间，在「阅读方式」里选「上下条漫」。 |
| 左右翻漫画 | 选「左右翻页」，按作品调整阅读方向。宽屏下可选「双页」。 |
| 放大低清漫画 | 在「阅读方式」里打开「画质增强」。关闭后立即显示原图。 |
| 调整轻小说排版 | 在「字体」里调整字号和行距，切换左右翻页或上下滚动。 |
| 夜间阅读 | 在「纸张」里选「夜读」或「纯黑」，也可换回「纸白」或「羊皮」。 |

[![《Mythic-Rarity Raid Drops》的字体设置、原版封面与纸张选择](docs/screenshots/reader-mythic-2fe596a585.jpg)](docs/IPHONE.md#阅读器)

正文支持书内搜索。桌面端可以选字划线、记笔记，iPhone 分页模式暂不支持长按选字。漫画加入书架后会保存进度和书签，打开在线章节仍需联网。

## 书架

点「导入本地书」添加 TXT、EPUB 或包含这两种文件的 ZIP。书架会记录上次读到的章节和每周阅读时长。笔记可导出为 Markdown。

[![深色桌面书架、最近在读和 iPhone 章节目录](docs/screenshots/shelf-night-cfe568752f.jpg)](docs/SCREENSHOTS.md#书架与目录)

**书库和书架的数字为什么不同？** 首页统计可检索的书目，书架只列出已加入或导入的作品。[查看书目和截图来源](docs/IPHONE.md#截图来源)

## 书库与书源

轻小说目录由 [mojimoon/wenku8](https://github.com/mojimoon/wenku8) 提供，收录和可下载的卷随上游更新。应用还附带 427 条来自 [Project Gutenberg](https://www.gutenberg.org/) 的中文公版书目。下载或导入正文后可离线阅读。请支持正版。

随包提供 209 条文字书源规则和 38 个漫画源，新账户默认启用其中 24 个漫画源。实际可用性取决于网络和源站状态。还可以在「插件」导入 Legado 文字书源，在「订阅」里阅读订阅内容。

- **找不到书**　在「插件」查看对应的书源开关。缺少内置源时可点「补齐内置源」。有自动停用的源时可点「仅复测」，手动关闭的源会保持关闭。
- **能看到漫画却打不开章节**　在加载失败处或「插件 → 意见反馈」填写书名、来源、章节和错误提示。可以复制反馈，或前往 GitHub 核对后发布。请勿附上账号、验证码或配对文件。

## 安装与更新

### iPhone 安装

1. 按 SideStore 官方的[准备步骤](https://docs.sidestore.io/docs/installation/prerequisites)和[安装指南](https://docs.sidestore.io/docs/installation/install)完成签名工具设置。
2. iPhone 连接 Wi-Fi 和 LocalDevVPN，打开 SideStore 的 **My Apps**，先点 SideStore 旁边的剩余天数，确认能刷新签名。
3. 把上表中的未签名 IPA 存到「文件」。在 **My Apps** 点 **＋**，选择 IPA，等 EBOOK 出现在 **Active** 列表里。
4. [免费 Apple 账号的描述文件有效期为 7 天](https://developer.apple.com/help/account/basics/about-your-developer-account/)。到期前在 SideStore 刷新签名。升级时可以在 EBOOK 内下载并保存新 IPA，再用原账号在 SideStore 导入，覆盖安装。

**用电脑安装后的续签**　如果 SideStore 的「My Apps」里没有 EBOOK，可在到期前用原账号在电脑端通过 iloader 重新签名并覆盖安装。要转到 SideStore 续签，请保留原应用，登录原账号并在 SideStore 导入同一个 IPA，确认 EBOOK 出现在列表里且能刷新。详见 [SideStore 常见问题](https://docs.sidestore.io/docs/faq.html)。

<details>
<summary>SideStore 报配对失败或登录过期</summary>

- 遇到 `.rppairing UDID not found`，先核对 Wi-Fi 和 LocalDevVPN。仍失败时，按[官方错误码 1006](https://docs.sidestore.io/docs/troubleshooting/error-codes)在 SideStore 设置中重置配对文件，再用电脑上的 iloader [重新配对](https://docs.sidestore.io/docs/advanced/pairing-file)。只给 SideStore 放置配对文件，再刷新 SideStore 本身。
- 遇到 `Your session has expired`，核对日期和时间，在 SideStore 内用原签名账号重新登录。

</details>

### 新版提醒

在「插件」底部点「检查更新」。安卓和 Windows 会下载并校验安装包，随后由系统提示确认安装。仍跳转浏览器的旧版需要先手动升级一次。

「新版系统通知」默认关闭。开启后，即使应用已关闭，系统也可在后台检查正式版，每个版本只通知一次，不会自动下载安装包。离线、省电或强行停止应用可能延迟通知。iPhone 还需允许后台 App 刷新。

也可以在 [GitHub 项目页](https://github.com/shihshdh/ebook) 选择 **Watch → Custom → Releases**，并在 GitHub 中开启邮件通知。

## 开发

```bash
npm install
npm run dev              # 网页预览 http://localhost:5180
npm run desktop:build    # Windows 安装包
```

网页仅供开发预览，漫画功能请在客户端使用。安卓签名、iPhone 云端构建和各端测试见[运行与打包](docs/BUILD.md)。
