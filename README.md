# 知乎回答 Markdown 导出器

一个 Manifest V3 Chrome 扩展，用来把知乎某个问题下的回答导出为 Markdown 文件。它会复用当前浏览器里的知乎登录态，优先通过问题回答接口采集数据；接口不可用时，会退回到页面滚动和 DOM 采集。

![知乎回答 Markdown 导出器截图](screen.jpg)

## 功能

- 支持输入知乎问题页或回答页链接。
- 支持按默认排序或时间排序采集回答。
- 支持限制最多导出的回答数量。
- 接口不可用时可自动滚动页面兜底采集。
- 导出单个 Markdown 文件，保留问题链接、回答链接、作者、赞同数、评论数和正文内容。
- 图片以 Markdown 外链形式保留。

## 安装

1. 下载或克隆本仓库。
2. 打开 Chrome，进入 `chrome://extensions/`。
3. 开启右上角“开发者模式”。
4. 点击“加载已解压的扩展程序”。
5. 选择本仓库下的 `extension` 目录。

## 使用

1. 先在 Chrome 中正常登录知乎。
2. 打开一个知乎问题页或回答页，例如：

   ```text
   https://www.zhihu.com/question/2018074131757809912/answer/2019142054312199103
   ```

3. 点击浏览器工具栏中的扩展图标。
4. 确认链接、排序、最多回答数和分页间隔。
5. 点击“导出 Markdown”。
6. 采集完成后，Chrome 会弹出文件保存窗口。

## 发布

仓库已配置 GitHub Actions：推送 tag 时会自动把 `extension` 目录打包成 Chrome Web Store 可上传的 ZIP，并发布到同名 GitHub Release。

```bash
git tag v0.1.0
git push origin v0.1.0
```

详细流程见 [发布文档](doc/发布.md)。

## 项目结构

```text
.
├── .github/workflows/release-extension.yml
├── doc/
│   ├── 发布.md
│   └── 设计.md
├── extension/
│   ├── manifest.json
│   ├── popup.html
│   ├── popup.js
│   ├── exporter.html
│   └── exporter.js
├── screen.jpg
└── README.md
```

## 注意事项

- 导出的内容请仅用于个人备份或研究使用。
- 如果知乎触发登录校验或安全验证，请在原网页中手动完成验证后重试。
- Chrome Web Store 上传包要求 `manifest.json` 位于 ZIP 根目录，当前发布流程已自动校验这一点。
