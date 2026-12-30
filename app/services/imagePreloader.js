const MAX_CACHE_ENTRIES = 24;
const loadedCache = new Map();
const failedCache = new Set();
const pendingPromises = new Map();

function markLoaded(url) {
  if (loadedCache.has(url)) {
    loadedCache.delete(url);
  }
  loadedCache.set(url, true);
  while (loadedCache.size > MAX_CACHE_ENTRIES) {
    const oldest = loadedCache.keys().next().value;
    loadedCache.delete(oldest);
  }
}

export function preloadImage(url, timeoutMs = 8000) {
  if (!url || typeof url !== "string" || !url.trim()) {
    return Promise.reject(new Error("Empty image URL"));
  }

  const cleanUrl = url.trim();

  if (cleanUrl.startsWith("/images/")) {
    markLoaded(cleanUrl);
    return Promise.resolve(cleanUrl);
  }

  if (loadedCache.has(cleanUrl)) {
    markLoaded(cleanUrl);
    return Promise.resolve(cleanUrl);
  }

  if (failedCache.has(cleanUrl)) {
    return Promise.reject(new Error(`Image previously failed to load: ${cleanUrl}`));
  }

  if (pendingPromises.has(cleanUrl)) {
    return pendingPromises.get(cleanUrl);
  }

  if (typeof window === "undefined" || typeof window.Image === "undefined") {
    markLoaded(cleanUrl);
    return Promise.resolve(cleanUrl);
  }

  const promise = new Promise((resolve, reject) => {
    const img = new window.Image();
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        pendingPromises.delete(cleanUrl);
        failedCache.add(cleanUrl);
        img.src = "";
        reject(new Error(`Timeout loading image: ${cleanUrl}`));
      }
    }, timeoutMs);

    img.referrerPolicy = "no-referrer";
    img.onload = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        pendingPromises.delete(cleanUrl);
        markLoaded(cleanUrl);
        resolve(cleanUrl);
      }
    };
    img.onerror = (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        pendingPromises.delete(cleanUrl);
        failedCache.add(cleanUrl);
        reject(err || new Error(`Failed to load image: ${cleanUrl}`));
      }
    };
    img.src = cleanUrl;
  });

  pendingPromises.set(cleanUrl, promise);
  return promise;
}

export function isImageLoaded(url) {
  if (!url || typeof url !== "string") return false;
  const cleanUrl = url.trim();
  if (cleanUrl.startsWith("/images/")) return true;
  return loadedCache.has(cleanUrl);
}

export function isImageFailed(url) {
  if (!url || typeof url !== "string") return true;
  return failedCache.has(url.trim());
}
