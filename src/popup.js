const DEFAULT_OPTIONS = {
  tags: "gif",
  folderId: "",
  strictGifOnly: true,
  requireAltKey: true,
  convertXComGif: true,
  blockContextMenuOnX: false,
  enableGenericSites: false
};

const tagsInput = document.querySelector("#tags");
const folderIdInput = document.querySelector("#folderId");
const strictGifOnlyInput = document.querySelector("#strictGifOnly");
const convertXComGifInput = document.querySelector("#convertXComGif");
const requireAltKeyInput = document.querySelector("#requireAltKey");
const blockContextMenuOnXInput = document.querySelector("#blockContextMenuOnX");
const enableGenericSitesInput = document.querySelector("#enableGenericSites");
const saveButton = document.querySelector("#save");
const statusEl = document.querySelector("#status");

document.addEventListener("DOMContentLoaded", loadOptions);
saveButton.addEventListener("click", saveOptions);

async function loadOptions() {
  const options = await chromeStorageGet(DEFAULT_OPTIONS);
  tagsInput.value = options.tags || DEFAULT_OPTIONS.tags;
  folderIdInput.value = options.folderId || "";
  strictGifOnlyInput.checked = Boolean(options.strictGifOnly);
  convertXComGifInput.checked = options.convertXComGif !== false;
  requireAltKeyInput.checked = Boolean(options.requireAltKey);
  blockContextMenuOnXInput.checked = Boolean(options.blockContextMenuOnX);
  enableGenericSitesInput.checked = Boolean(options.enableGenericSites);
}

async function saveOptions() {
  await chromeStorageSet({
    tags: tagsInput.value.trim(),
    folderId: folderIdInput.value.trim(),
    strictGifOnly: strictGifOnlyInput.checked,
    convertXComGif: convertXComGifInput.checked,
    requireAltKey: requireAltKeyInput.checked,
    blockContextMenuOnX: blockContextMenuOnXInput.checked,
    enableGenericSites: enableGenericSitesInput.checked
  });
  setStatus("Saved.");
}

function setStatus(message) {
  statusEl.textContent = message;
  clearTimeout(setStatus.timer);
  setStatus.timer = setTimeout(() => {
    statusEl.textContent = "";
  }, 1800);
}

function chromeStorageGet(defaults) {
  return new Promise((resolve) => {
    chrome.storage.sync.get(defaults, (items) => {
      resolve(items || defaults);
    });
  });
}

function chromeStorageSet(items) {
  return new Promise((resolve) => {
    chrome.storage.sync.set(items, resolve);
  });
}
