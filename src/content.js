(() => {
  if (window.__eagleGifAltSaverInstalled) {
    return;
  }
  window.__eagleGifAltSaverInstalled = true;

  const DEFAULT_OPTIONS = {
    requireAltKey: true,
    strictGifOnly: true,
    blockContextMenuOnX: false,
    convertXComGif: true,
    enableGenericSites: false
  };

  let lastContextPoint = { x: 0, y: 0 };
  let lastComposedPath = [];
  let optionsCache = null;
  let saveInFlight = false;
  let saveCooldownTimer = 0;
  const SAVE_COOLDOWN_MS = 4000;

  void refreshOptionsCache();
  chrome.storage.onChanged.addListener(() => {
    void refreshOptionsCache();
  });

  document.documentElement.addEventListener("eagle-gif-alt-saver-toast", (event) => {
    const message = event?.detail?.message;
    if (message) {
      showToast(message);
    }
  });

  document.addEventListener(
    "contextmenu",
    (event) => {
      lastContextPoint = { x: event.clientX, y: event.clientY };
      lastComposedPath = typeof event.composedPath === "function" ? event.composedPath() : [];
    },
    true
  );

  document.addEventListener("contextmenu", onContextMenu, true);

  document.addEventListener("mousedown", onXComMouseDown, true);

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message?.type) {
      return false;
    }

    if (message.type === "SAVE_GIF_AT_LAST_POINT") {
      saveAtPoint(lastContextPoint.x, lastContextPoint.y)
        .then((result) => sendResponse(result))
        .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));
      return true;
    }

    return false;
  });

  let xComPendingSave = false;

  function onXComMouseDown(event) {
    if (event.button !== 2 || !window.EagleGifXCom?.isXComHost?.() || !window.EagleGifXCom?.getContextFromEvent) {
      return;
    }

    const ctx = window.EagleGifXCom.getContextFromEvent(event);
    if (window.EagleGifXCom.isStaticPhotoContext?.(ctx)) {
      xComPendingSave = false;
      return;
    }
    xComPendingSave = Boolean(ctx.isMediaArea || ctx.video);
  }

  function onContextMenu(event) {
    if (!isExtensionAlive()) {
      return;
    }

    if (window.EagleGifXCom?.isXComHost?.()) {
      handleXComContextMenu(event);
      return;
    }

    handleGenericContextMenu(event);
  }

  function handleXComContextMenu(event) {
    const ctx = window.EagleGifXCom.getContextFromEvent(event);
    const candidate = window.EagleGifXCom.xComGifCandidateFromContext(ctx);
    const options = getOptionsSync();

    if (options.requireAltKey && !hasAltKey(event)) {
      xComPendingSave = false;
      return;
    }

    if (!candidate) {
      if (!window.EagleGifXCom.isStaticPhotoContext?.(ctx) && (ctx.isMediaArea || xComPendingSave)) {
        showToast("GIFを読み込めませんでした。GIFを一度再生してから、もう一度お試しください。", true);
        if (options.blockContextMenuOnX) {
          blockContextMenu(event);
        }
      }
      xComPendingSave = false;
      return;
    }

    xComPendingSave = false;

    if (candidate.blocked) {
      if (!candidate.isVideo) {
        showToast(candidate.message || "This media is not a GIF.", true);
      }
      if (options.blockContextMenuOnX) {
        blockContextMenu(event);
      }
      return;
    }

    if (!options.convertXComGif) {
      showToast("X.comのGIF変換がオフです。拡張の設定を確認してください。", true);
      return;
    }

    if (options.blockContextMenuOnX) {
      blockContextMenu(event);
    }

    void saveCandidate(candidate);
  }

  function blockContextMenu(event) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }

  function handleGenericContextMenu(event) {
    const options = getOptionsSync();
    if (!options.enableGenericSites) {
      return;
    }

    const candidate = findCandidate(event);
    if (!candidate) {
      return;
    }

    if (options.requireAltKey && !hasAltKey(event)) {
      return;
    }
    if (candidate.blocked) {
      if (!options.requireAltKey) {
        showToast(candidate.message || "This media is not a GIF.", true);
      }
      return;
    }

    const likelyGif = Boolean(
      candidate.isLikelyGif ||
        candidate.captureFromPageVideo ||
        candidate.convertFromMp4 ||
        isLikelyGifUrl(candidate.url)
    );
    if (options.strictGifOnly && !likelyGif) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    void saveCandidate(candidate);
  }

  async function saveAtPoint(x, y) {
    const resolved = await resolveAtPoint(x, y);
    if (!resolved.ok) {
      throw new Error(resolved.error || "No GIF URL found here.");
    }
    return saveCandidate(resolved.candidate);
  }

  async function saveXComGifToEagle(candidate) {
    await ensurePageSaveReady();

    const fakeEvent = {
      composedPath() {
        return lastComposedPath.length ? lastComposedPath : [];
      }
    };
    const ctx = window.EagleGifXCom.getContextFromEvent(fakeEvent);
    const options = await getOptionsForPageSave();
    const tweetUrl = candidate.tweetUrl || window.EagleGifXCom?.findTweetUrl?.(ctx) || "";

    const result = await window.EagleGifPageSave.saveXComToEagle(candidate, ctx, {
      pageUrl: tweetUrl || location.href,
      pageTitle: document.title || "",
      tweetUrl,
      tags: options.tags,
      folderId: options.folderId
    });

    return { ok: true, name: result.name, mode: result.mode };
  }

  function hasAltKey(event) {
    return Boolean(event?.altKey || event?.getModifierState?.("Alt"));
  }

  function isExtensionAlive() {
    try {
      return Boolean(chrome.runtime?.id);
    } catch {
      return false;
    }
  }

  function isContextInvalidatedError(error) {
    const message = String(error?.message || error || "");
    return /Extension context invalidated|context invalidated|message port closed|receiving end does not exist/i.test(
      message
    );
  }

  const RELOAD_HINT = "拡張が更新されました。このタブを再読み込みしてください。";

  async function ensurePageSaveReady(maxMs = 1500) {
    const start = Date.now();
    while (!window.EagleGifPageSave?.saveXComToEagle) {
      if (Date.now() - start > maxMs) {
        throw new Error("拡張の読み込みが完了していません。タブを再読み込みしてください。");
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async function getOptionsForPageSave() {
    const stored = await new Promise((resolve) => {
      chrome.storage.sync.get({ tags: "gif", folderId: "" }, (items) => resolve(items || {}));
    });
    return {
      tags: String(stored.tags || "gif")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
      folderId: String(stored.folderId || "").trim()
    };
  }

  async function resolveAtPoint(x, y) {
    if (window.EagleGifXCom?.isXComHost?.() && window.EagleGifXCom.getContextFromEvent) {
      const fakeEvent = {
        clientX: x,
        clientY: y,
        composedPath() {
          return lastComposedPath.length ? lastComposedPath : parentPath(document.elementFromPoint(x, y));
        }
      };
      const ctx = window.EagleGifXCom.getContextFromEvent(fakeEvent);
      const xCandidate = window.EagleGifXCom.xComGifCandidateFromContext(ctx);
      if (xCandidate && !xCandidate.blocked) {
        return { ok: true, candidate: xCandidate };
      }
    }

    const element = document.elementFromPoint(x, y);
    if (!element) {
      return { ok: false, error: "No element at this position." };
    }

    const candidate = candidateFromElement(element) || gifCandidateFromArea(element);
    if (!candidate) {
      return { ok: false, error: "No GIF URL found here." };
    }
    if (candidate.blocked) {
      return { ok: false, error: candidate.message || "This media is not a GIF." };
    }

    return { ok: true, candidate };
  }

  async function saveCandidate(candidate) {
    if (!isExtensionAlive()) {
      showToast(RELOAD_HINT, true);
      return { ok: false, error: "Extension context invalidated." };
    }

    if (saveInFlight) {
      return { ok: false, error: "Save already in progress." };
    }

    saveInFlight = true;
    clearTimeout(saveCooldownTimer);

    showToast("保存中…");

    try {
      const options = getOptionsSync();
      if (
        window.EagleGifXCom?.isXComHost?.() &&
        (candidate.captureFromPageVideo || candidate.convertFromMp4) &&
        !options.convertXComGif
      ) {
        throw new Error("X.comのGIF変換がオフです。拡張の設定を確認してください。");
      }
      let response;

      if (
        window.EagleGifXCom?.isXComHost?.() &&
        (candidate.captureFromPageVideo || candidate.convertFromMp4)
      ) {
        response = await saveXComGifToEagle(candidate);
      } else {
        const payload = await buildPayload(candidate);
        response = await chrome.runtime.sendMessage({
          type: "SAVE_GIF_TO_EAGLE",
          payload
        });
        if (!response?.ok) {
          throw new Error(response?.error || "Save failed.");
        }
      }

      showToast(`保存しました: ${response.name || "完了"}`);
      return { ok: true, name: response.name };
    } catch (error) {
      const message = isContextInvalidatedError(error) ? RELOAD_HINT : error.message || String(error);
      showToast(message, true);
      return { ok: false, error: message };
    } finally {
      saveInFlight = false;
      clearTimeout(saveCooldownTimer);
      saveCooldownTimer = setTimeout(() => {
        saveInFlight = false;
      }, SAVE_COOLDOWN_MS);
    }
  }

  async function buildPayload(candidate) {
    let url = candidate.url;
    let isLikelyGif = Boolean(candidate.isLikelyGif);
    let convertFromMp4 = Boolean(candidate.convertFromMp4);
    let sourceMp4Url = "";

    if (/^blob:/i.test(url)) {
      url = await blobUrlToGifDataUrl(url);
      isLikelyGif = true;
      convertFromMp4 = false;
    }

    return {
      url,
      name: candidate.name || "",
      pageUrl: location.href,
      pageTitle: document.title || "",
      isLikelyGif,
      convertFromMp4,
      sourceMp4Url
    };
  }

  function findCandidate(event) {
    const path = typeof event.composedPath === "function" ? event.composedPath() : parentPath(event.target);

    for (const node of path) {
      if (!isElement(node)) {
        continue;
      }

      const candidate = candidateFromElement(node);
      if (candidate) {
        return candidate;
      }
    }

    const elementAtPoint = document.elementFromPoint(event.clientX, event.clientY);
    return elementAtPoint ? candidateFromElement(elementAtPoint) : null;
  }

  function candidateFromElement(element) {
    if (element instanceof HTMLVideoElement) {
      return videoCandidate(element);
    }

    if (element instanceof HTMLImageElement) {
      return imageCandidate(
        element.currentSrc || element.src,
        element.alt || element.title || element.getAttribute("aria-label"),
        element
      );
    }

    if (element instanceof HTMLAnchorElement) {
      const url = absoluteUrl(element.href);
      if (url && isLikelyGifUrl(url)) {
        return {
          url,
          name: element.textContent || element.title || "",
          isLikelyGif: true
        };
      }
    }

    if (element instanceof HTMLPictureElement) {
      const pictureCandidate = candidateFromPicture(element);
      if (pictureCandidate) {
        return pictureCandidate;
      }
    }

    const attrCandidate = candidateFromAttributes(element);
    if (attrCandidate) {
      return attrCandidate;
    }

    const nearbyGif = gifCandidateFromArea(element);
    if (nearbyGif) {
      return nearbyGif;
    }

    return backgroundCandidate(element);
  }

  function videoCandidate(element) {
    const xGif = xComGifCandidate(element);
    if (xGif) {
      return xGif;
    }

    const nearbyGif = gifCandidateFromArea(element);
    if (nearbyGif) {
      return nearbyGif;
    }

    return {
      blocked: true,
      message: "This looks like an MP4/video preview. No original GIF URL was found."
    };
  }

  function xComGifCandidate(element) {
    return window.EagleGifXCom?.xComGifCandidateFromArea?.(element) || null;
  }

  function candidateFromPicture(picture) {
    const sources = Array.from(picture.querySelectorAll("source"));
    for (const source of sources) {
      const type = String(source.getAttribute("type") || "").toLowerCase();
      if (type && !type.includes("gif")) {
        continue;
      }
      const url = absoluteUrl(source.src || parseSrcset(source.srcset || "")[0] || "");
      if (url && isLikelyGifUrl(url)) {
        return {
          url,
          name: picture.getAttribute("aria-label") || picture.getAttribute("title") || "",
          isLikelyGif: true
        };
      }
    }

    const img = picture.querySelector("img");
    if (img) {
      return imageCandidate(img.currentSrc || img.src, img.alt || img.title || "", img);
    }

    return null;
  }

  function gifCandidateFromArea(element) {
    const xGif = xComGifCandidate(element);
    if (xGif) {
      return xGif;
    }

    const urls = [];
    const seenElements = new Set();

    collectUrlsFromElement(element, urls);
    for (const source of element.querySelectorAll?.("source") || []) {
      collectUrlsFromElement(source, urls);
    }

    let node = element;
    for (let depth = 0; node && depth < 8; depth += 1) {
      collectUrlsFromElement(node, urls);
      collectGifUrlsFromAttributes(node, urls);

      const nearby = Array.from(
        node.querySelectorAll(
          'a[href*=".gif"], img, source, [src], [href], [srcset], [data-src], [data-original], [data-gif], [data-gif-url], [data-animation-url], [data-animated-source]'
        )
      ).slice(0, 120);

      for (const child of nearby) {
        if (seenElements.has(child)) {
          continue;
        }
        seenElements.add(child);
        collectUrlsFromElement(child, urls);
        collectGifUrlsFromAttributes(child, urls);
      }

      node = node.parentElement;
    }

    const gifUrl = urls.map(absoluteUrl).find((url) => url && isLikelyGifUrl(url) && !isObviousVideoUrl(url) && !/^blob:/i.test(url));
    if (!gifUrl) {
      return null;
    }

    return {
      url: gifUrl,
      name: element.getAttribute("aria-label") || element.getAttribute("title") || "",
      isLikelyGif: true
    };
  }

  function collectGifUrlsFromAttributes(element, urls) {
    if (!element?.attributes) {
      return;
    }

    for (const attr of element.attributes) {
      const name = attr.name.toLowerCase();
      const value = String(attr.value || "").trim();
      if (!value) {
        continue;
      }
      if (name.includes("gif") || /\.gif(?:[?#]|$)/i.test(value) || /(?:format|fm|type|ext)=gif/i.test(value)) {
        urls.push(value);
      }
    }
  }

  function candidateFromAttributes(element) {
    const urls = [];
    collectUrlsFromElement(element, urls);
    collectGifUrlsFromAttributes(element, urls);
    const url = urls.map(absoluteUrl).find((candidateUrl) => candidateUrl && isLikelyGifUrl(candidateUrl) && !isObviousVideoUrl(candidateUrl));
    if (url) {
      return {
        url,
        name: element.getAttribute("alt") || element.getAttribute("title") || "",
        isLikelyGif: true
      };
    }
    return null;
  }

  function backgroundCandidate(element) {
    const style = getComputedStyle(element);
    const urls = extractCssUrls(style.backgroundImage);
    const gifUrl = urls.map(absoluteUrl).find((url) => url && isLikelyGifUrl(url) && !isObviousVideoUrl(url));
    if (!gifUrl) {
      return null;
    }

    return {
      url: gifUrl,
      name: element.getAttribute("aria-label") || element.getAttribute("title") || "",
      isLikelyGif: true
    };
  }

  function imageCandidate(rawUrl, rawName, element) {
    const url = absoluteUrl(rawUrl);
    if (!url) {
      return element ? gifCandidateFromArea(element) : null;
    }

    if (window.EagleGifXCom?.isXComStaticImage?.(url)) {
      return null;
    }

    if (isLikelyGifUrl(url) && !isObviousVideoUrl(url)) {
      return {
        url,
        name: rawName || "",
        isLikelyGif: true
      };
    }

    if (isObviousVideoUrl(url)) {
      const xGif = element ? xComGifCandidate(element) : null;
      if (xGif) {
        return xGif;
      }
      const nearbyGif = element ? gifCandidateFromArea(element) : null;
      if (nearbyGif) {
        return nearbyGif;
      }
      return {
        blocked: true,
        message: "This looks like an MP4/video preview. No original GIF URL was found."
      };
    }

    if (isObviousNonGifImageUrl(url)) {
      return element ? gifCandidateFromArea(element) : null;
    }

    return {
      url,
      name: rawName || "",
      isLikelyGif: false
    };
  }

  async function blobUrlToGifDataUrl(url) {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error("Cannot read this blob image.");
    }

    const blob = await response.blob();
    const header = new Uint8Array(await blob.slice(0, 6).arrayBuffer());
    const magic = String.fromCharCode(...header);
    if (magic !== "GIF87a" && magic !== "GIF89a") {
      throw new Error("This blob image is not a GIF.");
    }

    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return `data:image/gif;base64,${btoa(binary)}`;
  }

  function absoluteUrl(url) {
    const value = String(url || "").trim();
    if (!value) {
      return "";
    }
    if (/^(data|blob):/i.test(value)) {
      return value;
    }
    try {
      return new URL(value, location.href).href;
    } catch {
      return "";
    }
  }

  function collectUrlsFromElement(element, urls) {
    const names = [
      "src",
      "href",
      "poster",
      "data-src",
      "data-original",
      "data-lazy-src",
      "data-gif",
      "data-gif-url",
      "data-animation-url",
      "data-animated-source",
      "data-original-url",
      "data-image",
      "data-full",
      "data-file-url",
      "data-asset-url",
      "content"
    ];

    for (const name of names) {
      const raw = element.getAttribute?.(name);
      if (raw) {
        urls.push(raw);
      }
    }

    const srcset = element.getAttribute?.("srcset") || element.getAttribute?.("data-srcset");
    if (srcset) {
      urls.push(...parseSrcset(srcset));
    }

    const style = element.getAttribute?.("style");
    if (style) {
      urls.push(...extractCssUrls(style));
    }
  }

  function parseSrcset(value) {
    return String(value || "")
      .split(",")
      .map((part) => part.trim().split(/\s+/)[0])
      .filter(Boolean);
  }

  function isLikelyGifUrl(url) {
    const value = String(url || "");
    if (/^data:image\/gif(?:;|,)/i.test(value)) {
      return true;
    }
    if (/^blob:/i.test(value)) {
      return true;
    }

    try {
      const parsed = new URL(value, location.href);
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
      const path = decodeURIComponent(new URL(value, location.href).pathname).toLowerCase();
      return /\.(?:mp4|webm|m4v|mov|gifv)(?:[?#]|$)/i.test(path) || /\/video\//i.test(path);
    } catch {
      return /\.(?:mp4|webm|m4v|mov|gifv)(?:[?#]|$)/i.test(value);
    }
  }

  function isObviousNonGifImageUrl(url) {
    if (/^data:image\/(png|jpe?g|webp|avif|svg\+xml|bmp|ico)(?:;|,)/i.test(url)) {
      return true;
    }

    try {
      const path = decodeURIComponent(new URL(url, location.href).pathname).toLowerCase();
      return /\.(?:png|jpe?g|webp|avif|svg|bmp|ico|mp4|webm|m4v|mov)(?:[?#]|$)/i.test(path);
    } catch {
      return false;
    }
  }

  function extractCssUrls(value) {
    const urls = [];
    const pattern = /url\((?:"([^"]+)"|'([^']+)'|([^)]*))\)/g;
    let match;
    while ((match = pattern.exec(value || ""))) {
      urls.push((match[1] || match[2] || match[3] || "").trim());
    }
    return urls;
  }

  function parentPath(start) {
    const path = [];
    let node = start;
    while (node) {
      path.push(node);
      node = node.parentNode;
    }
    return path;
  }

  function isElement(value) {
    return value && value.nodeType === Node.ELEMENT_NODE;
  }

  function getOptionsSync() {
    if (optionsCache) {
      return optionsCache;
    }
    return {
      requireAltKey: DEFAULT_OPTIONS.requireAltKey,
      strictGifOnly: DEFAULT_OPTIONS.strictGifOnly,
      blockContextMenuOnX: DEFAULT_OPTIONS.blockContextMenuOnX,
      convertXComGif: DEFAULT_OPTIONS.convertXComGif,
      enableGenericSites: DEFAULT_OPTIONS.enableGenericSites
    };
  }

  async function refreshOptionsCache() {
    if (!isExtensionAlive()) {
      return;
    }

    const stored = await new Promise((resolve) => {
      try {
        chrome.storage.sync.get(DEFAULT_OPTIONS, (items) => {
          if (chrome.runtime.lastError) {
            resolve(DEFAULT_OPTIONS);
            return;
          }
          resolve(items || DEFAULT_OPTIONS);
        });
      } catch {
        resolve(DEFAULT_OPTIONS);
      }
    });

    optionsCache = {
      requireAltKey: Boolean(stored.requireAltKey),
      strictGifOnly: Boolean(stored.strictGifOnly ?? true),
      blockContextMenuOnX: Boolean(stored.blockContextMenuOnX),
      convertXComGif: stored.convertXComGif !== false,
      enableGenericSites: Boolean(stored.enableGenericSites)
    };
  }

  function showToast(message, isError = false) {
    let toast = document.getElementById("__eagle_gif_alt_saver_toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "__eagle_gif_alt_saver_toast";
      Object.assign(toast.style, {
        position: "fixed",
        zIndex: "2147483647",
        top: "16px",
        right: "16px",
        maxWidth: "320px",
        padding: "10px 12px",
        borderRadius: "8px",
        boxShadow: "0 8px 26px rgba(0, 0, 0, 0.24)",
        color: "#fff",
        font: "13px/1.4 system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif",
        pointerEvents: "none",
        transition: "opacity 160ms ease",
        opacity: "0"
      });
      document.documentElement.appendChild(toast);
    }

    toast.textContent = message;
    toast.style.background = isError ? "#9d3c32" : "#176f6a";
    toast.style.opacity = "1";
    clearTimeout(toast.__eagleGifAltSaverTimer);
    toast.__eagleGifAltSaverTimer = setTimeout(() => {
      toast.style.opacity = "0";
    }, isError ? 5000 : 2200);
  }
})();
