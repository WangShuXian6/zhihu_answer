const targetUrl = document.querySelector("#targetUrl");
const startBtn = document.querySelector("#startBtn");
const openBtn = document.querySelector("#openBtn");
const hint = document.querySelector("#hint");

initPopup();

async function initPopup() {
  const { lastTargetUrl = "" } = await chrome.storage.local.get("lastTargetUrl");
  targetUrl.value = lastTargetUrl;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url && /https:\/\/www\.zhihu\.com\/question\/\d+/.test(tab.url)) {
    targetUrl.value = tab.url;
  }
}

startBtn.addEventListener("click", () => openExporter(true));
openBtn.addEventListener("click", () => openExporter(false));

async function openExporter(autoStart) {
  const url = targetUrl.value.trim();
  if (url && !/https:\/\/www\.zhihu\.com\/question\/\d+/.test(url)) {
    hint.textContent = "请输入知乎问题页或回答页链接。";
    return;
  }

  await chrome.storage.local.set({ lastTargetUrl: url });
  const params = new URLSearchParams();
  if (url) params.set("url", url);
  if (autoStart) params.set("autoStart", "1");

  const pageUrl = chrome.runtime.getURL(`exporter.html?${params.toString()}`);
  await chrome.tabs.create({ url: pageUrl, active: true });
  window.close();
}
