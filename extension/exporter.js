const els = {
  form: document.querySelector("#exportForm"),
  targetUrl: document.querySelector("#targetUrl"),
  sortBy: document.querySelector("#sortBy"),
  maxAnswers: document.querySelector("#maxAnswers"),
  delayMs: document.querySelector("#delayMs"),
  useDomFallback: document.querySelector("#useDomFallback"),
  startBtn: document.querySelector("#startBtn"),
  clearBtn: document.querySelector("#clearBtn"),
  log: document.querySelector("#log"),
  answerCount: document.querySelector("#answerCount"),
  meterFill: document.querySelector("#meterFill"),
  statusDot: document.querySelector("#statusDot"),
  statusText: document.querySelector("#statusText")
};

let activeJobId = "";

initExporter();

async function initExporter() {
  const params = new URLSearchParams(location.search);
  const saved = await chrome.storage.local.get({
    lastTargetUrl: "",
    sortBy: "default",
    maxAnswers: "0",
    delayMs: "1200",
    useDomFallback: true
  });

  els.targetUrl.value = params.get("url") || saved.lastTargetUrl || "";
  els.sortBy.value = saved.sortBy;
  els.maxAnswers.value = saved.maxAnswers;
  els.delayMs.value = saved.delayMs;
  els.useDomFallback.checked = saved.useDomFallback;

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== "ZH_EXPORT_PROGRESS" || message.jobId !== activeJobId) return;
    if (typeof message.answerCount === "number") updateAnswerCount(message.answerCount);
    appendLog(message.message, message.level || "info");
  });

  els.form.addEventListener("submit", async (event) => {
    event.preventDefault();
    await startExport();
  });

  els.clearBtn.addEventListener("click", () => {
    els.log.innerHTML = "";
  });

  if (params.get("autoStart") === "1" && els.targetUrl.value) {
    await startExport();
  }
}

async function startExport() {
  const options = readOptions();
  const questionId = parseQuestionId(options.targetUrl);
  if (!questionId) {
    setStatus("error", "链接无效");
    appendLog("请输入知乎问题页或回答页链接。", "error");
    return;
  }

  activeJobId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  options.jobId = activeJobId;
  options.questionId = questionId;

  await chrome.storage.local.set({
    lastTargetUrl: options.targetUrl,
    sortBy: options.sortBy,
    maxAnswers: String(options.maxAnswers),
    delayMs: String(options.delayMs),
    useDomFallback: options.useDomFallback
  });

  els.startBtn.disabled = true;
  updateAnswerCount(0);
  setStatus("running", "采集中");
  appendLog(`准备采集问题 ${questionId}`);

  try {
    const tab = await ensureQuestionTab(options.targetUrl, questionId);
    appendLog(`已连接标签页：${new URL(tab.url).href}`);

    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "ISOLATED",
      func: injectedZhihuExporter,
      args: [options]
    });

    if (!result?.ok) {
      throw new Error(result?.error || "页面采集脚本没有返回有效结果。");
    }

    const answers = dedupeAnswers(result.answers || []);
    if (!answers.length) {
      throw new Error("没有采集到回答。请确认当前浏览器已登录知乎，并尝试先打开问题页。");
    }

    updateAnswerCount(answers.length);
    for (const warning of result.warnings || []) appendLog(warning, "warn");

    const markdown = buildMarkdownDocument({
      question: result.question,
      answers,
      sourceStats: result.sourceStats,
      sourceUrl: options.targetUrl
    });

    const filename = makeFilename(result.question?.title || `zhihu-question-${questionId}`, questionId);
    await downloadMarkdown(markdown, filename);
    setStatus("done", "已完成");
    appendLog(`已生成 ${filename}`);
  } catch (error) {
    setStatus("error", "失败");
    appendLog(error?.message || String(error), "error");
  } finally {
    els.startBtn.disabled = false;
  }
}

function readOptions() {
  return {
    targetUrl: els.targetUrl.value.trim(),
    sortBy: els.sortBy.value,
    maxAnswers: Math.max(0, Number.parseInt(els.maxAnswers.value, 10) || 0),
    delayMs: Math.max(400, Number.parseInt(els.delayMs.value, 10) || 1200),
    useDomFallback: els.useDomFallback.checked
  };
}

function parseQuestionId(url) {
  return String(url || "").match(/zhihu\.com\/question\/(\d+)/)?.[1] || "";
}

async function ensureQuestionTab(targetUrl, questionId) {
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (active?.id && isZhihuQuestionTab(active.url, questionId)) {
    if (active.status !== "complete") await waitForTabComplete(active.id);
    return active;
  }

  const tabs = await chrome.tabs.query({ url: "https://www.zhihu.com/*" });
  const existing = tabs.find((tab) => isZhihuQuestionTab(tab.url, questionId));
  if (existing?.id) {
    if (existing.status !== "complete") await waitForTabComplete(existing.id);
    return existing;
  }

  const questionUrl = `https://www.zhihu.com/question/${questionId}`;
  appendLog(`打开问题页：${questionUrl}`);
  const created = await chrome.tabs.create({ url: questionUrl, active: false });
  await waitForTabComplete(created.id);
  await sleep(1600);
  return chrome.tabs.get(created.id);
}

function isZhihuQuestionTab(url, questionId) {
  return Boolean(url && url.includes("https://www.zhihu.com/question/") && parseQuestionId(url) === questionId);
}

function waitForTabComplete(tabId, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("等待知乎页面加载超时。"));
    }, timeoutMs);

    const listener = (updatedTabId, changeInfo) => {
      if (updatedTabId !== tabId || changeInfo.status !== "complete") return;
      clearTimeout(timeout);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };

    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === "complete") {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    });
  });
}

function setStatus(state, text) {
  els.statusDot.className = `status-dot is-${state}`;
  els.statusText.textContent = text;
}

function updateAnswerCount(count) {
  els.answerCount.textContent = String(count);
  const capped = Math.min(100, Math.max(4, count * 3));
  els.meterFill.style.width = count ? `${capped}%` : "0";
}

function appendLog(message, level = "info") {
  const item = document.createElement("div");
  item.className = `log__item is-${level}`;
  item.innerHTML = `
    <span class="log__time">${new Date().toLocaleTimeString()}</span>
    <span class="log__msg"></span>
  `;
  item.querySelector(".log__msg").textContent = message;
  els.log.append(item);
  els.log.scrollTop = els.log.scrollHeight;
}

function dedupeAnswers(answers) {
  const map = new Map();
  for (const answer of answers) {
    if (!answer?.answerId) continue;
    const previous = map.get(answer.answerId);
    if (!previous || htmlTextLength(answer.contentHtml) > htmlTextLength(previous.contentHtml)) {
      map.set(answer.answerId, answer);
    }
  }
  return Array.from(map.values());
}

function htmlTextLength(html) {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  return (doc.body.textContent || "").trim().length;
}

function buildMarkdownDocument({ question, answers, sourceStats, sourceUrl }) {
  const title = question?.title || "知乎问题回答";
  const questionUrl = question?.url || sourceUrl;
  const exportedAt = new Date().toISOString();
  const lines = [
    `# ${escapeMarkdownText(title)}`,
    "",
    `> 原问题：${questionUrl}`,
    `> 导出时间：${exportedAt}`,
    `> 回答数量：${answers.length}`,
    ""
  ];

  if (sourceStats) {
    lines.push(
      `> 数据来源：API ${sourceStats.apiCount || 0} 条，页面初始数据 ${sourceStats.initialCount || 0} 条，DOM ${sourceStats.domCount || 0} 条。`,
      ""
    );
  }

  lines.push("---", "");

  answers.forEach((answer, index) => {
    const authorName = answer.author?.name || "匿名用户";
    lines.push(`## ${index + 1}. ${escapeMarkdownText(authorName)}`, "");
    lines.push(`- 回答链接：${answer.answerUrl}`);
    if (answer.author?.headline) lines.push(`- 作者简介：${escapeMarkdownText(answer.author.headline)}`);
    if (typeof answer.voteupCount === "number") lines.push(`- 赞同数：${answer.voteupCount}`);
    if (typeof answer.commentCount === "number") lines.push(`- 评论数：${answer.commentCount}`);
    if (answer.createdAt) lines.push(`- 发布时间：${answer.createdAt}`);
    if (answer.updatedAt && answer.updatedAt !== answer.createdAt) lines.push(`- 更新时间：${answer.updatedAt}`);
    lines.push("");
    lines.push(htmlToMarkdown(answer.contentHtml, answer.answerUrl) || "_该回答没有可导出的正文。_");
    lines.push("", "---", "");
  });

  return `${lines.join("\n").replace(/\n{4,}/g, "\n\n\n").trim()}\n`;
}

function htmlToMarkdown(html, baseUrl) {
  const doc = new DOMParser().parseFromString(`<main>${html || ""}</main>`, "text/html");
  doc.body.querySelectorAll("script, style, noscript, iframe, svg").forEach((node) => node.remove());
  const markdown = renderChildren(doc.body, { baseUrl, depth: 0 });
  return tidyMarkdown(markdown);
}

function renderChildren(node, context) {
  return Array.from(node.childNodes).map((child) => renderNode(child, context)).join("");
}

function renderNode(node, context) {
  if (node.nodeType === Node.TEXT_NODE) return normalizeText(node.nodeValue || "");
  if (node.nodeType !== Node.ELEMENT_NODE) return "";

  const el = node;
  const tag = el.tagName.toLowerCase();
  const child = () => renderChildren(el, context);

  if (/^h[1-6]$/.test(tag)) {
    const level = Number(tag.slice(1));
    return `\n\n${"#".repeat(level)} ${child().trim()}\n\n`;
  }

  if (tag === "p") return `\n\n${child().trim()}\n\n`;
  if (tag === "br") return "\n";
  if (tag === "strong" || tag === "b") return wrapInline(child(), "**");
  if (tag === "em" || tag === "i") return wrapInline(child(), "*");
  if (tag === "del" || tag === "s") return wrapInline(child(), "~~");

  if (tag === "code" && el.closest("pre")) return el.textContent || "";
  if (tag === "code") return inlineCode(el.textContent || "");
  if (tag === "pre") return renderCodeBlock(el);

  if (tag === "blockquote") {
    const body = tidyMarkdown(child());
    return `\n\n${body.split("\n").map((line) => `> ${line}`).join("\n")}\n\n`;
  }

  if (tag === "a") {
    const label = child().trim() || el.getAttribute("href") || "";
    const href = absoluteUrl(el.getAttribute("href") || "", context.baseUrl);
    return href ? `[${label}](${href})` : label;
  }

  if (tag === "img") {
    const src = imageUrl(el);
    if (!src) return "";
    const alt = (el.getAttribute("alt") || "").trim();
    return `\n\n![${alt}](${absoluteUrl(src, context.baseUrl)})\n\n`;
  }

  if (tag === "ul" || tag === "ol") return renderList(el, tag === "ol", context);
  if (tag === "table") return renderTable(el);

  if (tag === "figure" || tag === "article" || tag === "section") {
    return `\n\n${child().trim()}\n\n`;
  }

  if (tag === "div") {
    const content = child().trim();
    return content ? `\n\n${content}\n\n` : "";
  }

  return child();
}

function renderList(list, ordered, context) {
  const items = Array.from(list.children).filter((child) => child.tagName?.toLowerCase() === "li");
  const lines = items.map((li, index) => {
    const marker = ordered ? `${index + 1}. ` : "- ";
    const nextContext = { ...context, depth: context.depth + 1 };
    const content = tidyMarkdown(renderChildren(li, nextContext));
    const indent = "  ".repeat(context.depth);
    return `${indent}${marker}${content.replace(/\n/g, `\n${indent}  `)}`;
  });
  return `\n${lines.join("\n")}\n`;
}

function renderTable(table) {
  const rows = Array.from(table.querySelectorAll("tr")).map((row) => {
    return Array.from(row.children).map((cell) => tidyMarkdown(renderChildren(cell, { baseUrl: location.href, depth: 0 })).replace(/\|/g, "\\|"));
  }).filter((row) => row.length);

  if (!rows.length) return "";
  const columnCount = Math.max(...rows.map((row) => row.length));
  const normalized = rows.map((row) => Array.from({ length: columnCount }, (_, index) => row[index] || ""));
  const header = normalized[0];
  const separator = Array.from({ length: columnCount }, () => "---");
  const body = normalized.slice(1);
  return `\n\n| ${header.join(" | ")} |\n| ${separator.join(" | ")} |\n${body.map((row) => `| ${row.join(" | ")} |`).join("\n")}\n\n`;
}

function renderCodeBlock(pre) {
  const code = pre.querySelector("code") || pre;
  const className = code.getAttribute("class") || pre.getAttribute("class") || "";
  const language = className.match(/language-([a-z0-9_-]+)/i)?.[1] || pre.getAttribute("data-language") || "";
  const body = (code.textContent || "").replace(/\n+$/, "");
  return `\n\n\`\`\`${language}\n${body}\n\`\`\`\n\n`;
}

function wrapInline(value, mark) {
  const text = value.trim();
  return text ? `${mark}${text}${mark}` : "";
}

function inlineCode(value) {
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) return "";
  const fence = text.includes("`") ? "``" : "`";
  return `${fence}${text}${fence}`;
}

function imageUrl(img) {
  return img.getAttribute("data-original")
    || img.getAttribute("data-actualsrc")
    || img.getAttribute("data-src")
    || img.getAttribute("src")
    || "";
}

function absoluteUrl(url, baseUrl) {
  if (!url || url.startsWith("data:")) return url || "";
  try {
    return new URL(url, baseUrl || location.href).href;
  } catch {
    return url;
  }
}

function normalizeText(value) {
  return value.replace(/\s+/g, " ");
}

function tidyMarkdown(value) {
  return String(value || "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function escapeMarkdownText(value) {
  return String(value || "").replace(/([\\`*_{}\[\]()#+\-.!|>])/g, "\\$1");
}

function makeFilename(title, questionId) {
  const safeTitle = String(title || "zhihu")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "zhihu";
  return `${safeTitle}__${questionId}.md`;
}

async function downloadMarkdown(markdown, filename) {
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    await chrome.downloads.download({ url, filename, saveAs: true, conflictAction: "uniquify" });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function injectedZhihuExporter(options) {
  const warnings = [];
  const answerMap = new Map();
  const sourceStats = { apiCount: 0, initialCount: 0, domCount: 0 };
  const questionId = options.questionId || parseQuestionId(options.targetUrl || location.href);
  const question = {
    id: questionId,
    title: readQuestionTitle(),
    url: `https://www.zhihu.com/question/${questionId}`
  };

  await progress("页面脚本已注入。", "info", 0);

  try {
    const initial = collectInitialAnswers(questionId, question.title);
    mergeAnswers(initial.answers, "initial");
    if (initial.title && !question.title) question.title = initial.title;
    sourceStats.initialCount = initial.answers.length;
    if (initial.answers.length) {
      await progress(`从页面初始数据读取 ${initial.answers.length} 条回答。`, "info", answerMap.size);
    }
  } catch (error) {
    warnings.push(`页面初始数据读取失败：${error.message}`);
  }

  try {
    const apiAnswers = await fetchApiAnswers(questionId, options);
    mergeAnswers(apiAnswers, "api");
    sourceStats.apiCount = apiAnswers.length;
    await progress(`接口采集完成，共 ${apiAnswers.length} 条回答。`, "info", answerMap.size);
  } catch (error) {
    warnings.push(`接口采集失败：${error.message}`);
    await progress(`接口采集失败，${options.useDomFallback ? "准备使用页面兜底。" : "已跳过页面兜底。"}`, "warn", answerMap.size);
  }

  if (options.useDomFallback && (!answerMap.size || sourceStats.apiCount === 0)) {
    try {
      const domAnswers = await collectDomAnswers(questionId, question.title, options);
      mergeAnswers(domAnswers, "dom");
      sourceStats.domCount = domAnswers.length;
      await progress(`DOM 兜底采集完成，共 ${domAnswers.length} 条回答。`, "info", answerMap.size);
    } catch (error) {
      warnings.push(`DOM 兜底采集失败：${error.message}`);
    }
  }

  const answers = Array.from(answerMap.values());
  if (!question.title) question.title = readQuestionTitle() || `知乎问题 ${questionId}`;

  return {
    ok: true,
    question,
    answers,
    sourceStats,
    warnings
  };

  function mergeAnswers(answers, source) {
    for (const answer of answers) {
      if (!answer?.answerId) continue;
      answer.source = source;
      const previous = answerMap.get(answer.answerId);
      if (!previous || textLength(answer.contentHtml) > textLength(previous.contentHtml)) {
        answerMap.set(answer.answerId, answer);
      }
    }
  }

  async function progress(message, level = "info", answerCount = answerMap.size) {
    try {
      await chrome.runtime.sendMessage({
        type: "ZH_EXPORT_PROGRESS",
        jobId: options.jobId,
        message,
        level,
        answerCount
      });
    } catch {
      // The workbench may have been closed. Extraction can still finish.
    }
  }

  async function fetchApiAnswers(qid, opts) {
    const limit = 20;
    const maxAnswers = Number(opts.maxAnswers || 0);
    let offset = 0;
    let nextUrl = buildApiUrl(qid, offset, limit, opts.sortBy);
    let page = 1;
    const answers = [];
    const seenIds = new Set();

    while (nextUrl) {
      await progress(`请求接口第 ${page} 页。`, "info", answerMap.size + answers.length);
      const response = await fetch(nextUrl, {
        credentials: "include",
        headers: {
          "accept": "application/json, text/plain, */*",
          "x-requested-with": "fetch"
        }
      });

      if (!response.ok) {
        const text = await response.text();
        throw new Error(`HTTP ${response.status}：${text.slice(0, 120)}`);
      }

      const payload = await response.json();
      const data = Array.isArray(payload.data) ? payload.data : [];
      for (const item of data) {
        const answer = normalizeAnswer(item, qid, question.title);
        if (!answer || seenIds.has(answer.answerId)) continue;
        seenIds.add(answer.answerId);
        answers.push(answer);
        if (maxAnswers && answers.length >= maxAnswers) return answers;
      }

      const isEnd = payload.paging?.is_end === true || !payload.paging?.next || !data.length;
      if (isEnd) break;

      nextUrl = payload.paging.next;
      if (nextUrl?.startsWith("http")) {
        const parsed = new URL(nextUrl);
        nextUrl = `${parsed.pathname}${parsed.search}`;
      }

      offset += limit;
      page += 1;
      await sleep(Number(opts.delayMs || 1200));
    }

    return answers;
  }

  function buildApiUrl(qid, offset, limit, sortBy) {
    const include = [
      "data[*].is_normal",
      "admin_closed_comment",
      "reward_info",
      "is_collapsed",
      "annotation_action",
      "annotation_detail",
      "collapse_reason",
      "is_sticky",
      "collapsed_by",
      "suggest_edit",
      "comment_count",
      "can_comment",
      "content",
      "editable_content",
      "voteup_count",
      "reshipment_settings",
      "comment_permission",
      "created_time",
      "updated_time",
      "review_info",
      "question",
      "excerpt",
      "relationship.is_authorized",
      "is_author",
      "voting",
      "is_thanked",
      "is_nothelp",
      "is_labeled",
      "paid_info",
      "paid_info_content",
      "reaction_instruction",
      "author.follower_count",
      "author.badge[*].topics"
    ].join(",");
    const params = new URLSearchParams({
      include,
      limit: String(limit),
      offset: String(offset),
      platform: "desktop",
      sort_by: sortBy || "default"
    });
    return `/api/v4/questions/${qid}/answers?${params.toString()}`;
  }

  function collectInitialAnswers(qid, fallbackTitle) {
    const answers = [];
    let title = fallbackTitle;
    const scripts = Array.from(document.querySelectorAll("script"));
    const jsonScripts = scripts.filter((script) => {
      const text = script.textContent?.trim() || "";
      return text.startsWith("{") && (text.includes("initialState") || text.includes("\"answers\"") || script.id === "js-initialData");
    });

    for (const script of jsonScripts) {
      const text = script.textContent?.trim();
      if (!text) continue;
      try {
        const payload = JSON.parse(text);
        walk(payload, 0);
      } catch {
        // Ignore scripts that look like JSON but are not parseable.
      }
    }

    return { answers, title };

    function walk(value, depth) {
      if (!value || depth > 16) return;
      if (Array.isArray(value)) {
        for (const item of value) walk(item, depth + 1);
        return;
      }
      if (typeof value !== "object") return;

      if (!title && value.title && (value.question || value.questionId || String(value.id) === qid)) {
        title = String(value.title);
      }

      const answer = looksLikeAnswer(value) ? normalizeAnswer(value, qid, title) : null;
      if (answer) answers.push(answer);

      for (const child of Object.values(value)) walk(child, depth + 1);
    }
  }

  async function collectDomAnswers(qid, fallbackTitle, opts) {
    const domMap = new Map();
    const maxAnswers = Number(opts.maxAnswers || 0);
    let stableRounds = 0;
    let lastHeight = 0;

    for (let round = 1; round <= 140; round += 1) {
      clickExpandableControls();
      for (const answer of readDomAnswerCards(qid, fallbackTitle)) {
        const previous = domMap.get(answer.answerId);
        if (!previous || textLength(answer.contentHtml) > textLength(previous.contentHtml)) {
          domMap.set(answer.answerId, answer);
        }
      }

      await progress(`页面滚动采集第 ${round} 轮，已发现 ${domMap.size} 条回答。`, "info", answerMap.size + domMap.size);
      if (maxAnswers && domMap.size >= maxAnswers) break;

      const scroller = document.scrollingElement || document.documentElement;
      const beforeHeight = scroller.scrollHeight;
      window.scrollBy({ top: Math.max(window.innerHeight * 1.8, 1200), behavior: "smooth" });
      await sleep(Number(opts.delayMs || 1200));
      const afterHeight = scroller.scrollHeight;
      const atBottom = Math.ceil(window.scrollY + window.innerHeight) >= afterHeight - 8;

      if (afterHeight === lastHeight && beforeHeight === afterHeight && atBottom) {
        stableRounds += 1;
      } else {
        stableRounds = 0;
      }
      lastHeight = afterHeight;
      if (stableRounds >= 5) break;
    }

    return Array.from(domMap.values()).slice(0, maxAnswers || undefined);
  }

  function readDomAnswerCards(qid, fallbackTitle) {
    const cards = new Set();
    const selectors = [
      ".AnswerItem",
      ".ContentItem.AnswerItem",
      "[itemprop='answer']",
      "[data-za-detail-view-path-module='AnswerItem']",
      ".List-item"
    ];

    for (const selector of selectors) {
      document.querySelectorAll(selector).forEach((node) => cards.add(node));
    }

    const answers = [];
    for (const card of cards) {
      const link = card.querySelector("a[href*='/answer/']");
      const answerId = link?.href?.match(/\/answer\/(\d+)/)?.[1] || card.id?.match(/answer-(\d+)/)?.[1] || "";
      if (!answerId) continue;

      const contentNode = card.querySelector(".RichContent-inner")
        || card.querySelector(".RichText")
        || card.querySelector("[class*='RichContent']")
        || card.querySelector("[class*='RichText']");
      const contentHtml = contentNode?.innerHTML || "";
      if (textLength(contentHtml) < 10) continue;

      const authorNode = card.querySelector(".AuthorInfo-name a")
        || card.querySelector(".UserLink-link")
        || card.querySelector("[class*='AuthorInfo-name']")
        || card.querySelector("[itemprop='author']");

      const voteText = card.querySelector(".VoteButton--up")?.textContent || "";
      const commentText = Array.from(card.querySelectorAll("button, a")).find((node) => /评论/.test(node.textContent || ""))?.textContent || "";

      answers.push({
        questionId: qid,
        questionTitle: fallbackTitle,
        answerId,
        answerUrl: `https://www.zhihu.com/question/${qid}/answer/${answerId}`,
        author: {
          name: normalizeWhitespace(authorNode?.textContent || "匿名用户"),
          headline: normalizeWhitespace(card.querySelector(".AuthorInfo-detail")?.textContent || "")
        },
        voteupCount: parseZhihuNumber(voteText),
        commentCount: parseZhihuNumber(commentText),
        contentHtml
      });
    }
    return answers;
  }

  function clickExpandableControls() {
    const candidates = Array.from(document.querySelectorAll("button, a")).filter((node) => {
      const text = normalizeWhitespace(node.textContent || "");
      return /阅读全文|展开阅读全文|显示全部|展开全部/.test(text);
    });
    for (const node of candidates.slice(0, 16)) {
      try {
        node.click();
      } catch {
        // Ignore controls that cannot be clicked.
      }
    }
  }

  function normalizeAnswer(item, qid, fallbackTitle) {
    if (!item || typeof item !== "object") return null;
    const answerId = String(item.id || item.answer_id || item.target?.id || "");
    const contentHtml = String(item.content || item.editable_content || item.excerpt || "");
    if (!/^\d+$/.test(answerId) || !contentHtml) return null;

    const itemQuestionId = String(item.question?.id || item.question?.question_id || item.question_id || "");
    if (itemQuestionId && itemQuestionId !== String(qid)) return null;

    const questionTitle = item.question?.title || fallbackTitle || "";
    const author = item.author || item.author_info || {};
    const authorUrlToken = author.url_token || author.urlToken || "";
    const authorUrl = author.url || (authorUrlToken ? `https://www.zhihu.com/people/${authorUrlToken}` : "");

    const canonicalAnswerUrl = `https://www.zhihu.com/question/${qid}/answer/${answerId}`;
    const rawUrl = typeof item.url === "string" ? item.url : "";
    const answerUrl = /\/question\/\d+\/answer\/\d+/.test(rawUrl) ? rawUrl : canonicalAnswerUrl;

    return {
      questionId: qid,
      questionTitle,
      answerId,
      answerUrl,
      author: {
        name: author.name || author.username || "匿名用户",
        profileUrl: authorUrl,
        headline: author.headline || author.description || ""
      },
      createdAt: formatTimestamp(item.created_time ?? item.createdAt),
      updatedAt: formatTimestamp(item.updated_time ?? item.updatedAt),
      voteupCount: numberOrUndefined(item.voteup_count ?? item.voteupCount),
      commentCount: numberOrUndefined(item.comment_count ?? item.commentCount),
      contentHtml
    };
  }

  function looksLikeAnswer(value) {
    if (!value || typeof value !== "object") return false;
    if (value.type && value.type !== "answer" && value.type !== "Answer") return false;
    return Boolean(
      (value.id || value.answer_id)
      && (value.content || value.editable_content || value.excerpt)
      && (value.author || value.author_info)
      && (value.voteup_count !== undefined || value.comment_count !== undefined || value.question || value.url)
    );
  }

  function readQuestionTitle() {
    return normalizeWhitespace(
      document.querySelector(".QuestionHeader-title")?.textContent
      || document.querySelector("h1")?.textContent
      || document.title.replace(/ - 知乎$/, "")
    );
  }

  function parseQuestionId(url) {
    return String(url || "").match(/zhihu\.com\/question\/(\d+)/)?.[1] || "";
  }

  function textLength(html) {
    const element = document.createElement("div");
    element.innerHTML = String(html || "");
    return normalizeWhitespace(element.textContent || "").length;
  }

  function formatTimestamp(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return "";
    const date = new Date(number > 9999999999 ? number : number * 1000);
    return date.toISOString().slice(0, 10);
  }

  function parseZhihuNumber(text) {
    const normalized = normalizeWhitespace(text).replace(/,/g, "");
    const match = normalized.match(/([\d.]+)\s*万?/);
    if (!match) return undefined;
    const value = Number(match[1]);
    if (!Number.isFinite(value)) return undefined;
    return normalized.includes("万") ? Math.round(value * 10000) : Math.round(value);
  }

  function numberOrUndefined(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
  }

  function normalizeWhitespace(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
