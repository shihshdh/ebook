<div align="center">

# EBOOK

轻小说与漫画阅读器 · iPhone / 安卓 / Windows

[下载最新版](https://github.com/shihshdh/ebook/releases/latest) · [界面图集](docs/SCREENSHOTS.md) · [安装与更新](#安装与更新) · [开发](docs/BUILD.md)

</div>

<picture>
  <source media="(max-width: 540px) and (prefers-color-scheme: dark)" srcset="docs/screenshots/phone-home-dark.jpg">
  <source media="(max-width: 540px)" srcset="docs/screenshots/phone-home.jpg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/hero-dark.jpg">
  <img alt="EBOOK 桌面与 iPhone 首页，支持浅色和深色模式" src="docs/screenshots/hero.jpg" width="100%">
</picture>

## 下载

| 平台 | 安装包 |
| --- | --- |
| [iPhone](#iphone-安装) · iOS 15+ | [EBOOK_0.4.6_ios-unsigned.ipa](https://github.com/shihshdh/ebook/releases/download/v0.4.6/EBOOK_0.4.6_ios-unsigned.ipa) |
| 安卓 | [EBOOK_0.4.6.apk](https://github.com/shihshdh/ebook/releases/download/v0.4.6/EBOOK_0.4.6.apk) |
| Windows 10 / 11 · x64 | [EBOOK_0.4.6_x64-setup.exe](https://github.com/shihshdh/ebook/releases/download/v0.4.6/EBOOK_0.4.6_x64-setup.exe) |

iPhone 需要用 SideStore 签名。安卓和 Windows 可以直接安装。升级前建议在「插件 → 账户 → 导出备份」保存书架数据，随后覆盖安装，保留原应用。

## 轻小说

在「探索」按奇幻、校园、科幻、恋爱或悬疑选书。点开封面查看简介和分卷目录，有插图版的作品可以按卷下载。直接搜索书名或作者，可以同时查文库和已启用的书源。同名、同作者的结果合并展示，详情页保留不同来源的下载入口。

[![浅色探索、深色《血之辙》续读首页与浅色搜索](docs/screenshots/mobile.jpg)](docs/IPHONE.md)

## 漫画与正文

- **漫画**　点开目录选话，在「阅读方式」切换上下条漫或左右翻页，还能调整阅读方向和宽屏双页。加入书架后保存进度和书签，在线章节仍需联网加载。
- **正文**　分页或滚动阅读，支持书内搜索、宋体、楷体、黑体和四种纸张。桌面端可选字划线、记笔记。iPhone 分页模式暂不支持长按选字。

[![Mythic-Rarity Raid Drops 的字体设置、夜读与纸张选择](docs/screenshots/iphone-reader.jpg)](docs/IPHONE.md#阅读器)

[iPhone 模拟器原图与作品来源](docs/IPHONE.md) · [桌面与手机渲染图](docs/SCREENSHOTS.md)

## 书架

从上次读到的章节继续，按阅读状态筛选藏书，查看每周阅读时长。点「导入本地书」可添加 TXT、EPUB 或包含这两种文件的 ZIP。笔记可以导出为 Markdown。

![桌面端深色书架，展示轻小说插画封面、续读进度和每周统计](docs/screenshots/shelf.jpg)

[查看完整图集](docs/SCREENSHOTS.md) · 桌面书架使用本地示例。新版首页和 iPhone 图集使用联网书目，数量随收录情况变化。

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
