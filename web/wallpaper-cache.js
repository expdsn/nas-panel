// IndexedDB also works on plain HTTP portals in the local network.
const wallpaperAssets = (() => {
  const lifetime = 7 * 86400000;
  const maxBytes = 48 * 1024 * 1024;
  const pending = new Map();
  let database;
  function open() {
    return database ??= new Promise((resolve, reject) => {
      const request = indexedDB.open("nas-panel-wallpapers", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("images", {keyPath:"url"});
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("壁纸缓存暂不可用"));
    });
  }
  function read(db, url) {
    return new Promise((resolve, reject) => {
      const request = db.transaction("images").objectStore("images").get(url);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  function store(db, entry) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("images", "readwrite");
      const images = tx.objectStore("images");
      images.put(entry);
      const request = images.getAll();
      request.onsuccess = () => {
        let bytes = 0;
        for (const [i, item] of request.result.sort((a,b) => b.time-a.time).entries()) {
          bytes += item.blob.size;
          if (i >= 8 || bytes > maxBytes) images.delete(item.url);
        }
      };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
  }
  async function load(url) {
    let previous;
    try {
      const db = await open();
      previous = await read(db, url);
      if (previous && Date.now() - previous.time < lifetime) return previous.blob;
      const response = await fetch(url, {credentials:"omit", referrerPolicy:"no-referrer"});
      if (!response.ok || !response.headers.get("Content-Type")?.startsWith("image/")) return null;
      const blob = await response.blob();
      if (!blob.size) return null;
      if (blob.size <= maxBytes && !/\bno-store\b/i.test(response.headers.get("Cache-Control") || "")) {
        await store(db, {url, blob, time:Date.now()}).catch(() => {});
      }
      return blob;
    } catch {
      return previous?.blob || null;
    }
  }
  return url => {
    if (!pending.has(url)) pending.set(url, load(url).finally(() => pending.delete(url)));
    return pending.get(url);
  };
})();

// Object URLs live as long as the elements using them.
const wallpaperElements = new Map();
function releaseWallpaper(element) {
  const entry = wallpaperElements.get(element);
  if (entry?.objectURL) URL.revokeObjectURL(entry.objectURL);
  wallpaperElements.delete(element);
}
new MutationObserver(() => {
  for (const element of wallpaperElements.keys()) {
    if (!element.isConnected) releaseWallpaper(element);
  }
}).observe(document.body, {subtree:true, childList:true});

async function bindWallpaper(element, url, apply) {
  if (wallpaperElements.get(element)?.url === url) return;
  releaseWallpaper(element);
  const entry = {url};
  wallpaperElements.set(element, entry);
  const blob = await wallpaperAssets(url);
  if (wallpaperElements.get(element) !== entry) return;
  if (blob) entry.objectURL = URL.createObjectURL(blob);
  apply(entry.objectURL || url);
}
const wallpaperThumbnails = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (!isIntersecting) continue;
    wallpaperThumbnails.unobserve(target);
    bindWallpaper(target, target.dataset.src, src => {target.src = src;});
  }
});
