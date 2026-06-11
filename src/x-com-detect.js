(() => {
  const MEDIA_TEST_IDS = new Set([
    "videoPlayer",
    "videoComponent",
    "videoPlayerContainer",
    "tweetPhoto",
    "previewInterstitial"
  ]);

  const api = {
    isXComHost,
    isXComAnimatedGifMp4,
    isXComStaticImage,
    isDirectGifUrl,
    getContextFromEvent,
    xComGifCandidateFromContext,
    xComGifCandidateFromArea,
    resolveSaveStrategy,
    findTweetId,
    findTweetUrl,
    fetchTweetGifMp4Url,
    isStaticPhotoContext
  };

  if (typeof window !== "undefined") {
    try {
      delete window.EagleGifCapture;
    } catch {
      window.EagleGifCapture = undefined;
    }
    window.EagleGifXCom = api;
  }

  function isXComHost() {
    return /(^|\.)(x\.com|twitter\.com)$/i.test(location.hostname);
  }

  function isXComAnimatedGifMp4(url) {
    const value = String(url || "");
    if (!value || /^blob:/i.test(value)) {
      return false;
    }

    try {
      const parsed = new URL(value, location.href);
      if (!/\.twimg\.com$/i.test(parsed.hostname)) {
        return false;
      }
      const path = parsed.pathname.toLowerCase();
      return path.endsWith(".mp4") && /\/tweet_video\//i.test(path);
    } catch {
      return /video\.twimg\.com\/tweet_video\/.+\.mp4/i.test(value);
    }
  }

  function classifyXComMedia(context) {
    if (isStaticPhotoContext(context)) {
      return "photo";
    }

    const video = context?.video;
    const urls = [];

    if (video) {
      collectVideoUrls(video, urls);
      if (video.poster) {
        urls.push(video.poster);
      }
    }

    const container = mediaContainer(context);
    if (container) {
      for (const img of container.querySelectorAll("img[src]")) {
        const src = img.getAttribute("src") || "";
        if (src) {
          urls.push(src);
        }
      }
      const posterDivs = container.querySelectorAll(
        '[style*="tweet_video_thumb"],[style*="ext_tw_video_thumb"],[style*="amplify_video_thumb"]'
      );
      for (const div of posterDivs) {
        urls.push(div.getAttribute("style") || "");
      }
    }

    const root = context?.tweetRoot;
    if (root) {
      collectMp4FromText(root.innerHTML || "", urls);
      for (const script of root.querySelectorAll("script")) {
        collectMp4FromText(script.textContent || "", urls);
      }
    }

    let sawGif = false;
    let sawVideo = false;
    for (const value of urls) {
      const s = String(value || "");
      if (/\/tweet_video(_thumb)?\//i.test(s) || isXComAnimatedGifMp4(s)) {
        sawGif = true;
      }
      if (/\/(ext_tw_video|amplify_video|amplify_tw_video)(_thumb)?\//i.test(s) || /\.m3u8/i.test(s)) {
        sawVideo = true;
      }
    }

    if (sawGif && !sawVideo) {
      return "gif";
    }
    if (sawVideo && !sawGif) {
      return "video";
    }
    if (sawGif && sawVideo) {
      return "gif";
    }
    return "unknown";
  }

  function isStaticPhotoContext(context) {
    for (const node of context?.path || []) {
      if (!(node instanceof Element)) {
        continue;
      }

      if (node instanceof HTMLImageElement) {
        const src = node.currentSrc || node.src || node.getAttribute("src") || "";
        if (isXComStaticImage(src)) {
          return true;
        }
        if (/\/tweet_video_thumb\//i.test(src)) {
          return false;
        }
      }

      const testId = node.getAttribute?.("data-testid") || "";
      if (testId === "tweetPhoto") {
        const img =
          node instanceof HTMLImageElement ? node : node.querySelector?.("img[src]");
        const src = img?.currentSrc || img?.src || img?.getAttribute?.("src") || "";
        if (src && isXComStaticImage(src) && !/\/tweet_video_thumb\//i.test(src)) {
          return true;
        }
      }
    }

    return false;
  }

  function mediaContainer(context) {
    const video = context?.video;
    if (video?.closest) {
      const player = video.closest('[data-testid="videoPlayer"],[data-testid="videoComponent"]');
      if (player) {
        return player;
      }
    }
    for (const node of context?.path || []) {
      if (node instanceof Element) {
        const testId = node.getAttribute?.("data-testid") || "";
        if (testId === "videoPlayer" || testId === "videoComponent") {
          return node;
        }
      }
    }
    return context?.tweetRoot || null;
  }

  function isXComStaticImage(url) {
    const value = String(url || "");
    if (!value || /^blob:/i.test(value)) {
      return false;
    }

    try {
      const parsed = new URL(value, location.href);
      if (!/pbs\.twimg\.com$/i.test(parsed.hostname)) {
        return false;
      }
      const path = parsed.pathname.toLowerCase();
      if (path.endsWith(".gif")) {
        return false;
      }
      return /\/media\//i.test(path) || /\/profile_images\//i.test(path) || /\/card_img\//i.test(path);
    } catch {
      return false;
    }
  }

  function getContextFromEvent(event) {
    const path = typeof event.composedPath === "function" ? event.composedPath() : [];
    let video = null;
    let target = null;
    let tweetRoot = null;
    let isMediaArea = false;

    for (const node of path) {
      if (!(node instanceof Element)) {
        continue;
      }

      if (!target && node !== document.documentElement && node !== document.body) {
        target = node;
      }

      if (node instanceof HTMLVideoElement && !video) {
        video = node;
        isMediaArea = true;
      }

      const testId = node.getAttribute?.("data-testid") || "";
      if (MEDIA_TEST_IDS.has(testId)) {
        isMediaArea = true;
      }

      if (!tweetRoot && (testId === "tweet" || testId === "cellInnerDiv" || node.tagName === "ARTICLE")) {
        tweetRoot = node;
      }
    }

    if (!video && target) {
      const player = target.closest?.('[data-testid="videoPlayer"],[data-testid="videoComponent"]');
      if (player) {
        video = queryVideoDeep(player);
      }
    }
    if (video) {
      isMediaArea = true;
    }

    return {
      path,
      video,
      target,
      tweetRoot,
      isMediaArea
    };
  }

  function queryVideoDeep(root) {
    if (!root) {
      return null;
    }

    const queue = [root];
    const seen = new Set();

    while (queue.length) {
      const node = queue.shift();
      if (!node || seen.has(node)) {
        continue;
      }
      seen.add(node);

      if (node instanceof HTMLVideoElement) {
        return node;
      }

      if (!(node instanceof Element)) {
        continue;
      }

      const directVideo = node.querySelector?.("video");
      if (directVideo) {
        return directVideo;
      }

      if (node.shadowRoot) {
        queue.push(node.shadowRoot);
      }

      const children = node.children || [];
      for (const child of children) {
        queue.push(child);
        if (child.shadowRoot) {
          queue.push(child.shadowRoot);
        }
      }
    }

    return null;
  }

  function findTweetId(context) {
    const root = context?.tweetRoot;
    const fromRoot = extractStatusIdFromElement(root);
    if (fromRoot) {
      return fromRoot;
    }

    for (const node of context?.path || []) {
      if (!(node instanceof Element)) {
        continue;
      }
      const fromNode = extractStatusIdFromElement(node);
      if (fromNode) {
        return fromNode;
      }
      const link = node.closest?.('a[href*="/status/"]');
      const href = link?.href || "";
      const match = href.match(/\/status\/(\d+)/);
      if (match?.[1]) {
        return match[1];
      }
    }

    return "";
  }

  function extractStatusIdFromElement(element) {
    if (!element) {
      return "";
    }
    const statusLink = element.querySelector?.('a[href*="/status/"]') || element.closest?.('a[href*="/status/"]');
    const href = statusLink?.href || element.getAttribute?.("href") || "";
    const match = String(href).match(/\/status\/(\d+)/);
    return match?.[1] || "";
  }

  function findTweetUrl(context) {
    const candidates = [];
    if (context?.tweetRoot) {
      candidates.push(context.tweetRoot);
    }
    for (const node of context?.path || []) {
      if (node instanceof Element) {
        candidates.push(node);
      }
    }

    for (const element of candidates) {
      const link =
        element.querySelector?.('a[href*="/status/"]') || element.closest?.('a[href*="/status/"]');
      const href = link?.href || "";
      const match = href.match(/^(https?:\/\/[^/]+\/[^/]+\/status\/\d+)/);
      if (match?.[1]) {
        return canonicalTweetUrl(match[1]);
      }
    }

    const tweetId = findTweetId(context);
    if (tweetId) {
      return `https://x.com/i/status/${tweetId}`;
    }
    return "";
  }

  function canonicalTweetUrl(url) {
    try {
      const parsed = new URL(url, location.href);
      const match = parsed.pathname.match(/^\/([^/]+)\/status\/(\d+)/);
      if (match) {
        return `https://x.com/${match[1]}/status/${match[2]}`;
      }
    } catch {
      // fall through
    }
    return url;
  }

  function collectMp4Urls(context, video) {
    const urls = [];
    const root = context?.tweetRoot;

    if (video) {
      collectVideoUrls(video, urls);
    }

    if (root) {
      collectMp4FromText(root.innerHTML || "", urls);
      for (const script of root.querySelectorAll("script")) {
        collectMp4FromText(script.textContent || "", urls);
      }
    }

    for (const entry of performance.getEntriesByType("resource").slice(-600)) {
      if (isXComAnimatedGifMp4(entry.name)) {
        urls.push(entry.name);
      }
    }

    return [...new Set(urls.map(normalizeUrl).filter(Boolean))];
  }

  function xComGifCandidateFromContext(context) {
    if (!isXComHost() || !context) {
      return null;
    }

    if (isStaticPhotoContext(context)) {
      return null;
    }

    const video = context.video;
    const tweetId = findTweetId(context);
    const urls = collectMp4Urls(context, video);
    const mp4 = pickBestMp4(urls, tweetId);
    const kind = classifyXComMedia(context);

    if (kind === "video") {
      return {
        blocked: true,
        isVideo: true,
        message: "これは通常の動画です。GIFのみ保存します。"
      };
    }

    if (kind === "photo") {
      return null;
    }

    const hasGifEvidence = Boolean(mp4 || (video && (kind === "gif" || hasTweetVideoThumb(context, video))));
    if (!hasGifEvidence) {
      return null;
    }

    return {
      url: mp4 || "",
      name: tweetId ? `x_${tweetId}.gif` : "x_gif.gif",
      isLikelyGif: true,
      captureFromPageVideo: Boolean(video),
      videoElement: video,
      convertFromMp4: Boolean(mp4 || video),
      tweetId: tweetId || "",
      tweetUrl: findTweetUrl(context),
      mediaKind: kind
    };
  }

  function hasTweetVideoThumb(context, video) {
    const poster = video?.poster || "";
    if (/\/tweet_video_thumb\//i.test(poster)) {
      return true;
    }
    const container = mediaContainer(context);
    if (!container) {
      return false;
    }
    for (const img of container.querySelectorAll("img[src]")) {
      const src = img.getAttribute("src") || "";
      if (/\/tweet_video_thumb\//i.test(src)) {
        return true;
      }
    }
    return false;
  }

  function xComGifCandidateFromArea(element) {
    if (!element) {
      return null;
    }
    return xComGifCandidateFromContext({
      video: queryVideoDeep(element),
      tweetRoot: findTweetRootLegacy(element),
      target: element
    });
  }

  function findTweetRootLegacy(element) {
    return element?.closest?.('article,[data-testid="tweet"],[data-testid="cellInnerDiv"]');
  }

  function isDirectGifUrl(url) {
    const value = String(url || "");
    if (!value || /^blob:/i.test(value) || /^data:video/i.test(value)) {
      return false;
    }
    if (/video\.twimg\.com/i.test(value)) {
      return false;
    }
    return (
      /\.gif(?:[?#]|$)/i.test(value) ||
      /media\.giphy\.com\/media\//i.test(value) ||
      /i\.giphy\.com\//i.test(value) ||
      /media\.tenor\.com\//i.test(value)
    );
  }

  function resolveSaveStrategy(ctx, candidate) {
    const urls = [];
    collectDirectGifUrls(ctx, candidate, urls);
    const direct = urls.map(normalizeUrl).find((url) => isDirectGifUrl(url));
    if (direct) {
      return {
        mode: "direct",
        gifUrl: direct,
        sourceLabel: `Direct GIF: ${direct}`
      };
    }

    const video = ctx.video;
    const mp4Urls = collectMp4Urls(ctx, video);
    const mp4 = pickBestMp4(mp4Urls, findTweetId(ctx));

    const blobUrl = [video?.currentSrc, video?.src].find((value) => value && /^blob:/i.test(value));

    return {
      mode: "convert",
      mp4Url: mp4 || "",
      blobUrl: blobUrl || "",
      mp4DataUrl: "",
      sourceLabel: mp4
        ? `X.com stores GIFs as MP4 only: ${mp4}`
        : "X.com stores GIFs as MP4 only (blob video)."
    };
  }

  function collectDirectGifUrls(ctx, candidate, urls) {
    const root = ctx.tweetRoot;
    if (root) {
      collectGifUrlsFromText(root.innerHTML || "", urls);
      for (const anchor of root.querySelectorAll("a[href]")) {
        if (anchor.href) {
          urls.push(anchor.href);
        }
      }
      for (const img of root.querySelectorAll("img[src], img[data-src]")) {
        const src = img.getAttribute("src") || img.getAttribute("data-src") || "";
        if (src) {
          urls.push(src);
        }
      }
    }

    for (const entry of performance.getEntriesByType("resource").slice(-600)) {
      if (isDirectGifUrl(entry.name)) {
        urls.push(entry.name);
      }
    }

    if (candidate?.url && isDirectGifUrl(candidate.url)) {
      urls.push(candidate.url);
    }
  }

  function collectGifUrlsFromText(text, urls) {
    const patterns = [
      /https:\/\/media\d*\.giphy\.com\/media\/[^\s"'\\]+/gi,
      /https:\/\/i\.giphy\.com\/[^\s"'\\]+\.gif/gi,
      /https:\/\/media\.tenor\.com\/[^\s"'\\]+/gi,
      /https:\/\/[^\s"'\\]+\.gif/gi
    ];
    for (const pattern of patterns) {
      let match;
      while ((match = pattern.exec(text))) {
        urls.push(match[0]);
      }
    }
  }

  async function fetchTweetGifMp4Url(tweetId) {
    const id = String(tweetId || "").trim();
    if (!/^\d+$/.test(id)) {
      return "";
    }

    const token = ((Number(id) / 1e15) * Math.PI)
      .toString(36)
      .replace(/(0+|\.)/g, "");
    const endpoint = `https://cdn.syndication.twimg.com/tweet-result?id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}&lang=ja`;

    try {
      const response = await fetch(endpoint, { credentials: "omit" });
      if (!response.ok) {
        return "";
      }
      const data = await response.json();
      const mediaList = data?.mediaDetails || data?.entities?.media || [];
      for (const media of mediaList) {
        if (media?.type && media.type !== "animated_gif") {
          continue;
        }
        const variants = media?.video_info?.variants || media?.variants || [];
        const mp4Variants = variants.filter(
          (variant) =>
            variant?.url &&
            (variant.content_type === "video/mp4" || /\.mp4(?:[?#]|$)/i.test(variant.url))
        );
        const tweetVideo = mp4Variants.find((variant) => /\/tweet_video\//i.test(variant.url));
        if (tweetVideo?.url) {
          return normalizeUrl(tweetVideo.url);
        }
        if (media?.type === "animated_gif") {
          const smallest = mp4Variants
            .slice()
            .sort((left, right) => (left.bitrate || 0) - (right.bitrate || 0))[0];
          if (smallest?.url) {
            return normalizeUrl(smallest.url);
          }
        }
      }

      const text = JSON.stringify(data);
      const match = text.match(/https:\/\/video\.twimg\.com\/tweet_video\/[^"\\]+\.mp4/i);
      return match?.[0] ? normalizeUrl(match[0]) : "";
    } catch {
      return "";
    }
  }

  function pickBestMp4(urls, tweetId) {
    const gifUrls = urls.filter(isXComAnimatedGifMp4);
    if (!gifUrls.length) {
      return "";
    }
    if (tweetId) {
      const matched = gifUrls.find((url) => url.includes(tweetId));
      if (matched) {
        return matched;
      }
    }
    return gifUrls.find((url) => /\/tweet_video\//i.test(url)) || gifUrls[0];
  }

  function collectVideoUrls(video, urls) {
    if (video.currentSrc) {
      urls.push(video.currentSrc);
    }
    if (video.src) {
      urls.push(video.src);
    }
    for (const source of video.querySelectorAll("source")) {
      if (source.src) {
        urls.push(source.src);
      }
    }
  }

  function collectMp4FromText(text, urls) {
    const pattern = /https:\/\/video\.twimg\.com\/tweet_video\/[^\s"'\\]+?\.mp4/gi;
    let match;
    while ((match = pattern.exec(text))) {
      urls.push(match[0]);
    }
  }

  function normalizeUrl(url) {
    if (!url || /^blob:/i.test(url)) {
      return "";
    }
    try {
      return new URL(url, location.href).href;
    } catch {
      return "";
    }
  }
})();
