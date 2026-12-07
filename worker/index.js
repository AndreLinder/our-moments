const API = "https://cloud-api.yandex.net/v1/disk/public/resources";
const FOLDERS = new Set(["photos", "videos", "live"]);
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif"]);
const VIDEO_EXTENSIONS = new Set([".mp4", ".webm", ".mov"]);
const MANIFEST_TTL = 300;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

function extension(path) {
  const name = path.split("/").pop() || "";
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

function stem(path) {
  const name = path.split("/").pop() || "";
  const dot = name.lastIndexOf(".");
  return (dot >= 0 ? name.slice(0, dot) : name).toLocaleLowerCase();
}

function isoDate(item) {
  const value = item.created || item.modified || "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "1970-01-01" : date.toISOString().slice(0, 10);
}

function mediaUrl(path, item) {
  const version = [item.revision, item.modified, item.size]
    .filter(value => value !== undefined && value !== null && value !== "")
    .join("-");
  const url = "/media?path=" + encodeURIComponent(path);
  return version ? url + "&v=" + encodeURIComponent(version) : url;
}

async function apiGet(url, params) {
  const target = new URL(url);
  for (const [key, value] of Object.entries(params || {})) {
    target.searchParams.set(key, String(value));
  }

  let response;
  try {
    response = await fetch(target.toString(), {
      headers: { "User-Agent": "OurMomentsGallery/1.0" },
      signal: AbortSignal.timeout(25000),
    });
  } catch {
    throw new Error("Не удалось связаться с API Яндекс Диска");
  }

  if (!response.ok) {
    let detail = "";
    try {
      const body = await response.json();
      detail = body.message || body.description || "";
    } catch {
      detail = (await response.text()).slice(0, 200);
    }
    throw new Error(`Яндекс Диск ответил ${response.status}: ${detail}`);
  }

  try {
    return await response.json();
  } catch {
    throw new Error("Яндекс Диск вернул некорректный ответ");
  }
}

async function listFolder(publicKey, path) {
  const files = [];
  let offset = 0;

  while (true) {
    const data = await apiGet(API, {
      public_key: publicKey,
      path,
      limit: 1000,
      offset,
      sort: "name",
      preview_size: "500x500",
      preview_crop: "false",
    });

    const embedded = data._embedded || {};
    const page = embedded.items || [];

    for (const item of page) {
      const itemPath = path.replace(/\/$/, "") + "/" + item.name;
      if (item.type === "dir") {
        files.push(...await listFolder(publicKey, itemPath));
      } else if (item.type === "file") {
        files.push({ ...item, _relative_path: itemPath });
      }
    }

    offset += page.length;
    const total = embedded.total ?? page.length;
    if (!page.length || offset >= total) break;
  }

  return files;
}

async function buildManifest(publicKey) {
  const folders = [...FOLDERS];
  const folderResults = await Promise.all(
    folders.map(folder => listFolder(publicKey, "/" + folder))
  );
  const allFiles = Object.fromEntries(
    folders.map((folder, index) => [folder, folderResults[index]])
  );

  const liveByStem = new Map();
  for (const item of allFiles.live) {
    if (VIDEO_EXTENSIONS.has(extension(item._relative_path))) {
      liveByStem.set(stem(item._relative_path), item);
    }
  }

  const entries = [];
  for (const item of allFiles.photos) {
    const path = item._relative_path;
    if (!IMAGE_EXTENSIONS.has(extension(path))) continue;

    const entry = {
      src: mediaUrl(path, item),
      thumb: item.preview || null,
      added: isoDate(item),
      type: "photo",
    };
    const motionFile = liveByStem.get(stem(path));
    if (motionFile) {
      entry.motion = mediaUrl(motionFile._relative_path, motionFile);
    }
    entries.push(entry);
  }

  for (const item of allFiles.videos) {
    const path = item._relative_path;
    if (!VIDEO_EXTENSIONS.has(extension(path))) continue;
    entries.push({
      src: mediaUrl(path, item),
      type: "video",
      added: isoDate(item),
    });
  }

  entries.sort((a, b) =>
    (a.type === "video" ? 1 : 0) - (b.type === "video" ? 1 : 0) ||
    b.added.localeCompare(a.added) ||
    b.src.localeCompare(a.src)
  );
  return entries;
}

async function photos(request, env, ctx) {
  const publicKey = (env.YANDEX_PUBLIC_KEY || "").trim();
  if (!publicKey) return json({ error: "Не задан секрет YANDEX_PUBLIC_KEY" }, 503);

  const cache = caches.default;
  const cacheKey = new Request(new URL("/__cache/api/photos", request.url), { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  try {
    const manifest = await buildManifest(publicKey);
    const response = json(manifest, 200, {
      "Cache-Control": `public, max-age=60, s-maxage=${MANIFEST_TTL}, stale-while-revalidate=60`,
    });
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  } catch (error) {
    return json({ error: error.message || "Не удалось получить список файлов" }, 502);
  }
}

function validateMediaPath(path) {
  if (!path || path.includes("\\") || path.split("/").some(part => part === "." || part === "..")) {
    return false;
  }
  const parts = path.split("/").filter(Boolean);
  return parts.length >= 2 && FOLDERS.has(parts[0]);
}

async function media(request, env, ctx) {
  const publicKey = (env.YANDEX_PUBLIC_KEY || "").trim();
  if (!publicKey) return json({ error: "YANDEX_PUBLIC_KEY не настроен" }, 503);

  const requestUrl = new URL(request.url);
  const path = requestUrl.searchParams.get("path") || "";
  if (!validateMediaPath(path)) {
    return json({ error: "Недопустимый путь к файлу" }, 400);
  }

  const isImage = IMAGE_EXTENSIONS.has(extension(path));
  const canCacheImage = request.method === "GET" && isImage && !request.headers.has("Range");
  let cacheKey = null;

  if (canCacheImage) {
    const cacheUrl = new URL("/__cache/media", request.url);
    cacheUrl.searchParams.set("path", path);
    const version = requestUrl.searchParams.get("v");
    if (version) cacheUrl.searchParams.set("v", version);
    cacheKey = new Request(cacheUrl.toString(), { method: "GET" });

    const cached = await caches.default.match(cacheKey);
    if (cached) return cached;
  }

  try {
    const data = await apiGet(API + "/download", { public_key: publicKey, path });
    if (!data.href) throw new Error("Яндекс Диск не вернул ссылку на скачивание");

    const upstreamHeaders = new Headers();
    const range = request.headers.get("Range");
    if (range) upstreamHeaders.set("Range", range);

    const upstream = await fetch(data.href, {
      method: request.method === "HEAD" ? "HEAD" : "GET",
      headers: upstreamHeaders,
      signal: AbortSignal.timeout(60000),
    });

    if (upstream.status !== 200 && upstream.status !== 206) {
      return json({ error: `Не удалось получить файл с Яндекс Диска: HTTP ${upstream.status}` }, 502);
    }

    const headers = new Headers({
      "Content-Type": upstream.headers.get("Content-Type") || "application/octet-stream",
      "Content-Disposition": "inline",
      "Cache-Control": isImage
        ? "public, max-age=86400, immutable"
        : "public, max-age=300",
      "Accept-Ranges": upstream.headers.get("Accept-Ranges") || "bytes",
    });

    for (const name of ["Content-Length", "Content-Range", "Last-Modified", "ETag"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }

    const response = new Response(request.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      headers,
    });

    const contentLength = Number(headers.get("Content-Length") || 0);
    if (canCacheImage && upstream.status === 200 &&
        contentLength > 0 && contentLength <= 25 * 1024 * 1024) {
      ctx.waitUntil(caches.default.put(cacheKey, response.clone()).catch(() => {}));
    }

    return response;
  } catch (error) {
    return json({ error: error.message || "Ошибка передачи файла с Яндекс Диска" }, 502);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return json({ ok: true, configured: Boolean((env.YANDEX_PUBLIC_KEY || "").trim()) });
    }
    if (url.pathname === "/api/photos" && request.method === "GET") {
      return photos(request, env, ctx);
    }
    if (url.pathname === "/media" && (request.method === "GET" || request.method === "HEAD")) {
      return media(request, env, ctx);
    }

    return env.ASSETS.fetch(request);
  },
};
