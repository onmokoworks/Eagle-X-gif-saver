const EAGLE_API_BASE = "http://localhost:41595";
const CONTEXT_MENU_ID = "save-image-to-eagle";
const DEFAULT_OPTIONS = {
  tags: "gif",
  folderId: "",
  strictGifOnly: true,
  requireAltKey: true,
  convertXComGif: true,
  enableGenericSites: false
};

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "update") {
    console.info("[Eagle GIF Alt Saver] Updated to", chrome.runtime.getManifest().version);
  }

  void refreshContextMenu();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "sync" && changes.enableGenericSites) {
    void refreshContextMenu();
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || !tab?.id) {
    return;
  }

  const onXCom = isXComTab(tab.url || info.pageUrl || "");
  readOptions()
    .then((options) => {
      if (!onXCom && !options.enableGenericSites) {
        notify("Eagle GIF Saver for X", "Saving on non-X.com sites is turned off.");
        return;
      }

      return saveFromContextMenu(info, tab, onXCom);
    })
    .catch((error) => {
      notify("Eagle save failed", error.message || String(error));
    });
});

async function refreshContextMenu() {
  const options = await readOptions();
  const documentUrlPatterns = options.enableGenericSites
    ? ["http://*/*", "https://*/*"]
    : ["https://x.com/*", "https://*.x.com/*", "https://twitter.com/*", "https://*.twitter.com/*"];

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create(
      {
        id: CONTEXT_MENU_ID,
        title: "Save GIF to Eagle",
        contexts: ["image", "video"],
        documentUrlPatterns
      },
      () => void chrome.runtime.lastError
    );
  });
}

function saveFromContextMenu(info, tab, onXCom) {
  const usePageResolver =
    onXCom ||
    info.mediaType === "video" ||
    isObviousVideoUrl(info.srcUrl || "") ||
    (info.mediaType === "image" && info.srcUrl && !isLikelyGifUrl(info.srcUrl));

  if (usePageResolver) {
    saveGifFromPage(tab.id)
      .then((result) => {
        notify("Saved to Eagle", result.name);
      })
      .catch((error) => {
        notify("Eagle save failed", error.message || String(error));
      });
    return;
  }

  if (!info.srcUrl) {
    return;
  }

  saveToEagle({
    url: info.srcUrl,
    pageUrl: info.pageUrl || tab.url || "",
    pageTitle: tab.title || "",
    source: "context-menu",
    isLikelyGif: isLikelyGifUrl(info.srcUrl)
  })
    .then((result) => {
      notify("Saved to Eagle", result.name);
    })
    .catch((error) => {
      notify("Eagle save failed", error.message || String(error));
    });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message?.type) {
    return false;
  }

  if (message.type !== "SAVE_GIF_TO_EAGLE") {
    return false;
  }

  saveToEagle(message.payload || {})
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

  return true;
});

async function saveGifFromPage(tabId) {
  const response = await sendTabMessage(tabId, { type: "SAVE_GIF_AT_LAST_POINT" });
  if (!response?.ok) {
    throw new Error(response?.error || "No GIF URL found on this page.");
  }
  return response;
}

function sendTabMessage(tabId, message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

function isXComTab(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "x.com" || host.endsWith(".x.com") || host === "twitter.com" || host.endsWith(".twitter.com");
  } catch {
    return false;
  }
}

async function saveToEagle(payload) {
  const options = await readOptions();
  const url = String(payload.url || "").trim();
  const likelyGif = Boolean(payload.isLikelyGif || isLikelyGifUrl(url));

  if (!isSupportedUrl(url)) {
    throw new Error("This image URL cannot be sent to Eagle.");
  }

  if (isObviousVideoUrl(url)) {
    throw new Error("This URL is a video (MP4/WebM), not a GIF.");
  }

  if (options.strictGifOnly && !likelyGif) {
    throw new Error("This URL does not look like a GIF.");
  }

  if (/^data:image\/gif;/i.test(url)) {
    assertGifDataUrl(url);
  }

  await ensureEagleIsRunning();

  const item = buildEagleItem(payload, options, likelyGif);
  const response = await fetch(`${EAGLE_API_BASE}/api/item/addFromURL`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(item),
    redirect: "follow"
  });

  const responseText = await response.text();
  const body = parseJson(responseText);
  if (!response.ok) {
    throw new Error(`Eagle API returned HTTP ${response.status}: ${responseText}`);
  }
  if (body?.status && body.status !== "success") {
    throw new Error(body.message || `Eagle API returned ${body.status}`);
  }

  return {
    name: item.name,
    status: body?.status || "success"
  };
}

function assertGifDataUrl(dataUrl) {
  const value = String(dataUrl || "");
  if (!/^data:image\/gif;/i.test(value)) {
    throw new Error("Converted data is not a GIF.");
  }
  if (value.length > 20 * 1024 * 1024) {
    throw new Error("GIF is too large for Eagle API. Try a shorter animation.");
  }
}

async function ensureEagleIsRunning() {
  let response;
  try {
    response = await fetch(`${EAGLE_API_BASE}/api/application/info`);
  } catch {
    throw new Error("Eagle is not running. Open Eagle and try again.");
  }

  if (!response.ok) {
    throw new Error(`Cannot connect to Eagle API: HTTP ${response.status}`);
  }
}

async function readOptions() {
  const stored = await chromeStorageGet(DEFAULT_OPTIONS);
  return {
    tags: stored.tags ?? DEFAULT_OPTIONS.tags,
    folderId: stored.folderId ?? DEFAULT_OPTIONS.folderId,
    strictGifOnly: Boolean(stored.strictGifOnly),
    requireAltKey: Boolean(stored.requireAltKey),
    convertXComGif: stored.convertXComGif !== false,
    enableGenericSites: Boolean(stored.enableGenericSites)
  };
}

function buildEagleItem(payload, options, likelyGif) {
  const url = String(payload.url || "");
  const pageUrl = String(payload.pageUrl || "");
  const pageTitle = String(payload.pageTitle || "");
  const name = buildName(payload, likelyGif);
  const item = {
    url,
    name,
    website: pageUrl || url,
    tags: normalizeTags(options.tags),
    annotation: buildAnnotation(payload, pageTitle),
    modificationTime: Date.now()
  };

  if (options.folderId) {
    item.folderId = options.folderId;
  }

  if (/^https?:\/\//i.test(url) && pageUrl) {
    item.headers = {
      referer: pageUrl
    };
  }

  return item;
}

function buildName(payload, likelyGif) {
  const explicit = sanitizeFileName(payload.name || "");
  if (explicit) {
    return likelyGif ? ensureGifExtension(explicit) : explicit;
  }

  const urlName = fileNameFromUrl(payload.url || "");
  if (urlName) {
    return likelyGif ? ensureGifExtension(urlName) : urlName;
  }

  const host = hostFromUrl(payload.pageUrl || payload.url || "") || "gif";
  const fallback = `${host}_${new Date().toISOString().replace(/[:.]/g, "-")}`;
  return likelyGif ? `${fallback}.gif` : fallback;
}

function buildAnnotation(payload, pageTitle) {
  const lines = [];
  if (pageTitle) {
    lines.push(pageTitle);
  }
  if (payload.pageUrl) {
    lines.push(`Page: ${payload.pageUrl}`);
  }
  if (payload.sourceMp4Url) {
    lines.push(`Source MP4: ${payload.sourceMp4Url}`);
  }
  if (payload.url && !String(payload.url).startsWith("data:")) {
    lines.push(`Image: ${payload.url}`);
  }
  lines.push("Saved by Eagle GIF Alt Saver.");
  return lines.join("\n");
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) {
    return tags.map((tag) => String(tag).trim()).filter(Boolean);
  }

  return String(tags || "")
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function isSupportedUrl(url) {
  return /^https?:\/\//i.test(url) || /^data:image\/gif(?:;|,)/i.test(url);
}

function isLikelyGifUrl(url) {
  const value = String(url || "");
  if (/^data:image\/gif(?:;|,)/i.test(value)) {
    return true;
  }

  try {
    const parsed = new URL(value);
    const path = decodeURIComponent(parsed.pathname).toLowerCase();
    const search = decodeURIComponent(parsed.search).toLowerCase();
    return (
      path.endsWith(".gif") ||
      /(?:^|\/)(?:[^/]*_)?giphy\.gif$/i.test(path) ||
      /(?:[?&](?:format|fm|type|ext)=gif(?:&|$))/.test(search)
    );
  } catch {
    return /\.gif(?:[?#]|$)/i.test(value);
  }
}

function isObviousVideoUrl(url) {
  const value = String(url || "");
  if (/^data:video\//i.test(value)) {
    return true;
  }

  try {
    const path = decodeURIComponent(new URL(value).pathname).toLowerCase();
    return /\.(?:mp4|webm|m4v|mov|gifv)(?:[?#]|$)/i.test(path) || /\/video\//i.test(path);
  } catch {
    return /\.(?:mp4|webm|m4v|mov|gifv)(?:[?#]|$)/i.test(value);
  }
}

function fileNameFromUrl(url) {
  if (/^data:/i.test(String(url || ""))) {
    return "";
  }

  try {
    const parsed = new URL(url);
    const lastPart = decodeURIComponent(parsed.pathname.split("/").filter(Boolean).pop() || "");
    return sanitizeFileName(lastPart);
  } catch {
    return "";
  }
}

function hostFromUrl(url) {
  try {
    return sanitizeFileName(new URL(url).hostname.replace(/^www\./i, ""));
  } catch {
    return "";
  }
}

function ensureGifExtension(name) {
  return /\.gif$/i.test(name) ? name : `${name.replace(/\.[^.]+$/, "")}.gif`;
}

function sanitizeFileName(value) {
  return String(value || "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/_+/g, "_")
    .trim()
    .slice(0, 160);
}

function parseJson(text) {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function notify(title, message) {
  chrome.notifications.create({
    type: "basic",
    iconUrl: chrome.runtime.getURL("src/icon-128.png"),
    title,
    message: String(message || "").slice(0, 180)
  });
}

function chromeStorageGet(defaults) {
  return new Promise((resolve) => {
    chrome.storage.sync.get(defaults, (items) => {
      resolve(items || defaults);
    });
  });
}
