(() => {
  const MAX_DURATION_SEC = 12;
  const MAX_WIDTH = 400;
  const MAX_FRAMES = 72;
  const FPS = 10;

  const TIMEOUT_EAGLE_MS = 2500;
  const TIMEOUT_MP4_MS = 6000;
  const TIMEOUT_VIDEO_LOAD_MS = 8000;
  const TIMEOUT_SEEK_MS = 1500;
  const TIMEOUT_GIF_RENDER_MS = 20000;
  const TIMEOUT_SAVE_TOTAL_MS = 35000;

  window.EagleGifPageSave = {
    saveXComToEagle
  };

  async function saveXComToEagle(candidate, ctx, meta) {
    return withTimeout(runSave(candidate, ctx, meta), TIMEOUT_SAVE_TOTAL_MS, "保存がタイムアウトしました。");
  }

  async function runSave(candidate, ctx, meta) {
    await ensureEagleRunning();

    const strategy = window.EagleGifXCom.resolveSaveStrategy(ctx, candidate);
    if (strategy.mode === "direct") {
      await saveViaBackground(strategy.gifUrl, candidate.name, meta);
      return { ok: true, name: ensureGifName(candidate.name), mode: "direct" };
    }

    assertConvertSourceAvailable(strategy, ctx, candidate);

    let gifDataUrl = "";
    const pageVideo = ctx.video;
    if (pageVideo && canUsePageVideo(pageVideo)) {
      try {
        gifDataUrl = await convertVideoToGifDataUrl(pageVideo);
      } catch {
        gifDataUrl = "";
      }
    }

    if (!gifDataUrl) {
      const blob = await loadVideoBlob(strategy, ctx, candidate);
      gifDataUrl = await convertBlobToGifDataUrl(blob);
    }

    assertGifDataUrl(gifDataUrl);
    await saveViaBackground(gifDataUrl, candidate.name, meta);
    return { ok: true, name: ensureGifName(candidate.name), mode: "convert" };
  }

  function assertConvertSourceAvailable(strategy, ctx, candidate) {
    if (strategy.blob) {
      return;
    }
    if (canUsePageVideo(ctx.video)) {
      return;
    }

    const video = ctx.video;
    const blobUrl = strategy.blobUrl || [video?.currentSrc, video?.src].find((value) => value && /^blob:/i.test(value));
    if (blobUrl || strategy.mp4Url || candidate?.url) {
      return;
    }

    const tweetId = candidate?.tweetId || window.EagleGifXCom?.findTweetId?.(ctx) || "";
    if (!tweetId) {
      throw new Error("GIFを特定できませんでした。GIFを一度再生してから、もう一度お試しください。");
    }
  }

  function canUsePageVideo(video) {
    return Boolean(video && (video.readyState >= 1 || video.videoWidth > 0 || video.videoHeight > 0));
  }

  async function loadVideoBlob(strategy, ctx, candidate) {
    if (strategy.blob) {
      return strategy.blob;
    }

    const video = ctx.video;
    const blobUrl = strategy.blobUrl || [video?.currentSrc, video?.src].find((value) => value && /^blob:/i.test(value));
    if (blobUrl) {
      return fetchBlobUrl(blobUrl);
    }

    const mp4Candidates = [strategy.mp4Url, candidate?.url].filter(Boolean);
    for (const mp4Url of mp4Candidates) {
      const blob = await fetchMp4Blob(mp4Url);
      if (blob) {
        return blob;
      }
    }

    const tweetId = candidate?.tweetId || window.EagleGifXCom?.findTweetId?.(ctx) || "";
    if (tweetId && window.EagleGifXCom?.fetchTweetGifMp4Url) {
      const syndicationMp4 = await withTimeout(
        window.EagleGifXCom.fetchTweetGifMp4Url(tweetId),
        TIMEOUT_MP4_MS,
        "動画URLの取得がタイムアウトしました。"
      );
      if (syndicationMp4) {
        const blob = await fetchMp4Blob(syndicationMp4);
        if (blob) {
          return blob;
        }
      }
    }

    throw new Error("GIFを読み込めませんでした。GIFを一度再生してから、もう一度お試しください。");
  }

  async function fetchBlobUrl(blobUrl) {
    const response = await withTimeout(
      fetch(blobUrl),
      TIMEOUT_MP4_MS,
      "このツイートの動画を読み込めませんでした。"
    );
    if (!response.ok) {
      throw new Error("このツイートの動画を読み込めませんでした。");
    }
    return response.blob();
  }

  async function fetchMp4Blob(mp4Url) {
    try {
      const response = await withTimeout(
        fetch(mp4Url, {
          credentials: "omit",
          headers: {
            referer: location.href,
            origin: "https://x.com"
          }
        }),
        TIMEOUT_MP4_MS,
        ""
      );
      if (!response.ok) {
        return null;
      }
      return response.blob();
    } catch {
      return null;
    }
  }

  async function convertBlobToGifDataUrl(blob) {
    const objectUrl = URL.createObjectURL(blob);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.style.cssText = "position:fixed;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none";
    document.documentElement.appendChild(video);

    try {
      video.src = objectUrl;
      return await convertVideoToGifDataUrl(video);
    } finally {
      URL.revokeObjectURL(objectUrl);
      video.remove();
    }
  }

  async function convertVideoToGifDataUrl(video) {
    if (!window.EagleGifEncoder?.encode) {
      throw new Error("GIFエンコーダが読み込まれていません。タブを再読み込みしてください。");
    }

    await ensureVideoReady(video);

    const duration = Math.min(Math.max(video.duration || 1, 0.2), MAX_DURATION_SEC);
    const scale = Math.min(1, MAX_WIDTH / Math.max(video.videoWidth || 1, 1));
    const width = Math.max(1, Math.round((video.videoWidth || 1) * scale));
    const height = Math.max(1, Math.round((video.videoHeight || 1) * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    const frameDelay = Math.round(1000 / FPS);
    const frameCount = Math.min(MAX_FRAMES, Math.max(1, Math.ceil(duration * FPS)));
    const interval = duration / frameCount;
    const frames = [];

    for (let i = 0; i < frameCount; i += 1) {
      const time = Math.min(Math.max(i * interval, 0), Math.max(duration - 0.04, 0));
      video.pause();
      video.currentTime = time;
      await waitVideoSeek(video, TIMEOUT_SEEK_MS);
      ctx.drawImage(video, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);
      frames.push(imageData.data);
    }

    if (!frames.length) {
      throw new Error("GIFフレームを取得できませんでした。");
    }

    const bytes = await withTimeout(
      encodeFramesAsync(frames, width, height, frameDelay),
      TIMEOUT_GIF_RENDER_MS,
      "GIF変換がタイムアウトしました。"
    );
    return blobToDataUrl(new Blob([bytes], { type: "image/gif" }));
  }

  function encodeFramesAsync(frames, width, height, delayMs) {
    return new Promise((resolve, reject) => {
      requestAnimationFrame(() => {
        try {
          const bytes = window.EagleGifEncoder.encode({
            width,
            height,
            delayMs,
            repeat: 0,
            sample: 10,
            frames
          });
          resolve(bytes);
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  async function ensureVideoReady(video) {
    if (video.readyState >= 2 && Number.isFinite(video.duration) && video.duration > 0) {
      return;
    }

    await withTimeout(
      waitVideoEvent(video, "loadedmetadata"),
      TIMEOUT_VIDEO_LOAD_MS,
      "動画の読み込みがタイムアウトしました。"
    );

    try {
      await withTimeout(video.play(), 2000, "");
    } catch {
      // autoplay may be blocked; seek often still works after metadata
    }
    video.pause();
  }

  async function saveViaBackground(url, name, meta) {
    const response = await chrome.runtime.sendMessage({
      type: "SAVE_GIF_TO_EAGLE",
      payload: {
        url,
        name,
        pageUrl: meta.pageUrl || location.href,
        pageTitle: meta.pageTitle || document.title || "",
        isLikelyGif: true,
        convertFromMp4: false
      }
    });

    if (chrome.runtime.lastError) {
      throw new Error(chrome.runtime.lastError.message);
    }
    if (!response?.ok) {
      throw new Error(response?.error || "Eagleへの保存に失敗しました。");
    }
    return response;
  }

  function assertGifDataUrl(dataUrl) {
    const value = String(dataUrl || "");
    if (!/^data:image\/gif;/i.test(value)) {
      throw new Error("GIFへの変換に失敗しました。");
    }
    if (value.length > 20 * 1024 * 1024) {
      throw new Error("GIFが大きすぎます。短いGIFでお試しください。");
    }
  }

  async function ensureEagleRunning() {
    try {
      const response = await withTimeout(
        fetch("http://localhost:41595/api/application/info"),
        TIMEOUT_EAGLE_MS,
        ""
      );
      if (!response.ok) {
        throw new Error(`Eagle API HTTP ${response.status}`);
      }
    } catch (error) {
      if (error?.message?.includes("タイムアウト")) {
        throw new Error("Eagleに接続できません。Eagleを起動してください。");
      }
      throw new Error("Eagleが起動していません。Eagleを開いてから再試行してください。");
    }
  }

  function ensureGifName(name) {
    const value = String(name || "x_gif.gif").trim();
    return /\.gif$/i.test(value) ? value : `${value.replace(/\.[^.]+$/, "")}.gif`;
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Cannot read GIF bytes."));
      reader.readAsDataURL(blob);
    });
  }

  function waitVideoEvent(video, name) {
    return new Promise((resolve, reject) => {
      const onOk = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error("動画の読み込みに失敗しました。"));
      };
      const cleanup = () => {
        video.removeEventListener(name, onOk);
        video.removeEventListener("loadedmetadata", onOk);
        video.removeEventListener("error", onErr);
      };
      if (video.readyState >= 1) {
        resolve();
        return;
      }
      video.addEventListener(name, onOk, { once: true });
      video.addEventListener("loadedmetadata", onOk, { once: true });
      video.addEventListener("error", onErr, { once: true });
    });
  }

  function waitVideoSeek(video, timeoutMs) {
    return withTimeout(
      new Promise((resolve, reject) => {
        if (!video.seeking) {
          requestAnimationFrame(() => requestAnimationFrame(resolve));
          return;
        }
        const onSeeked = () => {
          video.removeEventListener("seeked", onSeeked);
          video.removeEventListener("error", onError);
          requestAnimationFrame(() => requestAnimationFrame(resolve));
        };
        const onError = () => {
          video.removeEventListener("seeked", onSeeked);
          video.removeEventListener("error", onError);
          reject(new Error("動画シークに失敗しました。"));
        };
        video.addEventListener("seeked", onSeeked, { once: true });
        video.addEventListener("error", onError, { once: true });
      }),
      timeoutMs,
      "動画フレームの取得がタイムアウトしました。"
    );
  }

  function withTimeout(promise, ms, message) {
    let timer = 0;
    const timeoutPromise = new Promise((_, reject) => {
      timer = window.setTimeout(() => {
        reject(new Error(message || "タイムアウトしました。"));
      }, ms);
    });

    return Promise.race([promise, timeoutPromise]).finally(() => {
      window.clearTimeout(timer);
    });
  }
})();
