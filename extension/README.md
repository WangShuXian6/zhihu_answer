# 知乎回答 Markdown 导出器

这是一个 Manifest V3 Chrome 扩展，用于把某个知乎问题下的回答导出为单个 Markdown 文件。实现路线参考了 `doc/设计.md`：优先复用当前浏览器登录态，在知乎页面同源采集；先走问题回答分页接口，失败后使用页面滚动和 DOM 兜底。

## 安装

1. 打开 Chrome，进入 `chrome://extensions/`。
2. 开启右上角“开发者模式”。
3. 点击“加载已解压的扩展程序”。
4. 选择本目录：`F:\app\zhihu_answer\extension`。

## 使用

1. 先在 Chrome 中正常登录知乎。
2. 打开知乎问题页或回答页，例如：
   `https://www.zhihu.com/question/2018074131757809912/answer/2019142054312199103`
3. 点击扩展图标，选择“开始导出”。
4. 工作台会打开或复用知乎问题页，采集完成后保存 `.md` 文件。

## 说明

- 首版导出单个 Markdown 文件，图片以外链形式保留。
- 如果知乎接口触发登录、验证或签名限制，扩展会尝试滚动页面采集已加载回答。
- 若 DOM 兜底只导出少量回答，请先打开对应问题页，手动确认页面可以继续加载回答，再重新导出。
- 导出的内容请仅用于个人备份或研究使用，保留原链接与作者信息。

## 发布打包

仓库包含 GitHub Actions 工作流：`.github/workflows/release-extension.yml`。

推送 tag 时会自动：

1. 校验 `extension/manifest.json`。
2. 将 `extension` 目录内容打包为 Chrome Web Store 可上传的 ZIP，且 `manifest.json` 位于 ZIP 根目录。
3. 上传 workflow artifact。
4. 创建或更新同名 GitHub Release，并附加打包好的 ZIP。

建议 tag 与 `manifest.json` 中的 `version` 保持一致，例如：

```bash
git tag v0.1.0
git push origin v0.1.0
```
