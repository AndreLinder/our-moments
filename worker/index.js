const API = "https://cloud-api.yandex.net/v1/disk/resources";
const ROOT_FOLDER = "/our-moments";
const FOLDERS = ["photos", "videos", "live"];
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif"]);
const VIDEO_EXTENSIONS = new Set([".mp4", ".webm", ".mov"]);

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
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

function isoAddedAt(item) {
  for (const value of [item.created, item.modified]) {
    const date = new Date(value || "");
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return null;
}

function versionOf(item) {
  return [item.revision, item.modified, item.size]
    .filter(value => value !== undefined && value !== null && value !== "")
    .join("-");
}

function fileUrl(endpoint, path, item, extra = {}) {
  const params = { ...extra, path };
  const version = versionOf(item);
  if (version) params.v = version;
  return endpoint + "?" + Object.entries(params)
    .map(([key, value]) => key + "=" + encodeURIComponent(value)).join("&");
}

function mediaUrl(path, item) {
  return fileUrl("/media", path, item);
}

function thumbnailUrl(path, item) {
  return fileUrl("/thumbnail", path, item, { size: "XL" });
}

async function apiGet(url, params, env) {
  const token = (env.YANDEX_ACCESS_TOKEN || "").trim();
  if (!token) throw new Error("Не задан секрет YANDEX_ACCESS_TOKEN");
  const target = new URL(url);
  for (const [key, value] of Object.entries(params || {})) {
    target.searchParams.set(key, String(value));
  }

  let response;
  try {
    response = await fetch(target.toString(), {
      headers: {
        "User-Agent": "OurMomentsGallery/1.0",
        "Authorization": `OAuth ${token}`,
      },
      signal: AbortSignal.timeout(25000),
    });
  } catch {
    throw new Error("Не удалось связаться с API Яндекс Диска");
  }

  if (!response.ok) {
    const raw = await response.text();
    let detail = raw.slice(0, 200);
    try {
      const body = JSON.parse(raw);
      detail = body.message || body.description || detail;
    } catch {}
    throw new Error(`Яндекс Диск ответил ${response.status}: ${detail}`);
  }

  try {
    return await response.json();
  } catch {
    throw new Error("Яндекс Диск вернул некорректный ответ");
  }
}

async function listFolder(path, env) {
  const files = [];
  let offset = 0;

  while (true) {
    const data = await apiGet(API, {
      path: "disk:" + path,
      limit: 1000,
      offset,
      sort: "name",
      preview_size: "XL",
      preview_crop: false,
    }, env);

    const embedded = data._embedded || {};
    const page = embedded.items || [];

    for (const item of page) {
      const itemPath = path.replace(/\/$/, "") + "/" + item.name;
      if (item.type === "dir") {
        files.push(...await listFolder(itemPath, env));
      } else if (item.type === "file") {
        const diskPath = item.path ? item.path.replace(/^disk:/, "") : itemPath;
        const relativePath = diskPath.startsWith(ROOT_FOLDER + "/") ? diskPath.slice(ROOT_FOLDER.length + 1) : diskPath.replace(/^\/+/, "");
        files.push({ ...item, _relative_path: relativePath });
      }
    }

    offset += page.length;
    const total = embedded.total ?? page.length;
    if (!page.length || offset >= total) break;
  }

  return files;
}

async function buildManifest(env) {
  const folders = FOLDERS;
  const folderResults = await Promise.all(
    folders.map(folder => listFolder(ROOT_FOLDER + "/" + folder, env))
  );
  const allFiles = Object.fromEntries(folders.map((folder, index) => [folder, folderResults[index]]));

  const liveByStem = new Map();
  for (const item of allFiles.live) {
    if (VIDEO_EXTENSIONS.has(extension(item._relative_path))) {
      liveByStem.set(stem(item._relative_path), item);
    }
  }

  const entries = [];
  function addEntry(entry, item) {
    const addedAt = isoAddedAt(item);
    entries.push({ entry: { ...entry, added: addedAt?.slice(0, 10) ?? null },
      addedAt, path: item._relative_path });
  }
  for (const item of allFiles.photos) {
    const path = item._relative_path;
    if (!IMAGE_EXTENSIONS.has(extension(path))) continue;

    const entry = {
      thumb: thumbnailUrl(path, item),
      original: mediaUrl(path, item),
      date: item.exif?.date_time || "",
      type: "photo",
    };
    const motionFile = liveByStem.get(stem(path));
    if (motionFile) {
      entry.motion = mediaUrl(motionFile._relative_path, motionFile);
    }
    addEntry(entry, item);
  }

  for (const item of allFiles.videos) {
    const path = item._relative_path;
    if (!VIDEO_EXTENSIONS.has(extension(path))) continue;
    addEntry({
      src: mediaUrl(path, item),
      preview: thumbnailUrl(path, item),
      type: "video",
      date: item.exif?.date_time || "",
    }, item);
  }

  entries.sort((a, b) =>
    (b.addedAt || "").localeCompare(a.addedAt || "") ||
    b.path.split("/").pop().localeCompare(a.path.split("/").pop()) ||
    b.path.localeCompare(a.path)
  );
  return entries.map(({ entry }) => entry);
}

async function photos(env) {
  if (!(env.YANDEX_ACCESS_TOKEN || "").trim()) return json({ error: "Не задан секрет YANDEX_ACCESS_TOKEN" }, 503);

  try {
    const manifest = await buildManifest(env);
    return json(manifest, 200, {
      "Cache-Control": "public, max-age=0, s-maxage=15, must-revalidate, stale-if-error=0",
      "X-Robots-Tag": "noindex, nofollow",
    });
  } catch (error) {
    return json({ error: error.message || "Не удалось получить список файлов" }, 502);
  }
}

// Cover is the only file allowed directly in the album root.
function isCoverPath(path) {
  return !path.includes("/") && stem(path) === "cover" && IMAGE_EXTENSIONS.has(extension(path));
}

async function cover(env) {
  if (!(env.YANDEX_ACCESS_TOKEN || "").trim()) return json({ error: "YANDEX_ACCESS_TOKEN не настроен" }, 503);
  try {
    let offset = 0;
    const matches = [];
    while (true) {
      const data = await apiGet(API, {
        path: "disk:" + ROOT_FOLDER,
        limit: 1000, offset, sort: "name",
      }, env);
      const page = data._embedded?.items || [];
      matches.push(...page.filter(item => item.type === "file" && isCoverPath(item.name)));
      offset += page.length;
      if (!page.length || offset >= (data._embedded?.total ?? page.length)) break;
    }
    const priority = [".webp", ".jpg", ".jpeg", ".png", ".avif"];
    matches.sort((a, b) => priority.indexOf(extension(a.name)) - priority.indexOf(extension(b.name)) ||
      a.name.localeCompare(b.name));
    const item = matches[0];
    return json(item ? { thumb: thumbnailUrl(item.name, item), original: mediaUrl(item.name, item) } : null,
      200, { "Cache-Control": "public, max-age=0, s-maxage=15, must-revalidate, stale-if-error=0",
        "X-Robots-Tag": "noindex, nofollow" });
  } catch (error) {
    return json({ error: error.message || "Не удалось получить обложку" }, 502);
  }
}

function validateMediaPath(path) {
  if (!path || path.includes("\\") || /[\x00-\x1f]/.test(path)) return false;
  if (isCoverPath(path)) return true;
  const parts = path.split("/");
  if (parts.length < 2 || parts.some(part => !part || part === "." || part === "..")) return false;
  const ext = extension(path);
  return parts[0] === "photos" ? IMAGE_EXTENSIONS.has(ext)
    : (parts[0] === "videos" || parts[0] === "live") && VIDEO_EXTENSIONS.has(ext);
}

async function thumbnail(request, env) {
  if (!(env.YANDEX_ACCESS_TOKEN || "").trim()) return json({ error: "YANDEX_ACCESS_TOKEN не настроен" }, 503);

  const url = new URL(request.url);
  const path = (url.searchParams.get("path") || "").replace(/^\/+/, "");
  const size = url.searchParams.get("size") || "XL";
  const isPhoto = isCoverPath(path) || (path.startsWith("photos/") && IMAGE_EXTENSIONS.has(extension(path)));
  const isVideo = path.startsWith("videos/") && VIDEO_EXTENSIONS.has(extension(path));
  if (!validateMediaPath(path) || (!isPhoto && !isVideo)) {
    return json({ error: "Недопустимый путь к превью" }, 400);
  }
  if (size !== "XL") {
    return json({ error: "Размер миниатюры должен быть XL" }, 400);
  }

  try {
    // Always obtain a fresh preview URL through the authenticated API.
    // This keeps Yandex preview URLs and their access rules server-side.
    const metadata = await apiGet(API, {
      path: "disk:" + ROOT_FOLDER + "/" + path,
      preview_size: size,
      preview_crop: false,
    }, env);
    const previewValue = metadata.preview;
    if (!previewValue) throw new Error("Яндекс Диск не вернул миниатюру");
    const previewUrl = new URL(previewValue);
    if (previewUrl.protocol !== "https:" || !/(^|\.)yandex\.(net|ru|com)$/.test(previewUrl.hostname)) {
      throw new Error("Яндекс Диск вернул недопустимый адрес миниатюры");
    }
    const upstream = await fetch(previewUrl.toString(), {
      headers: {
        "Authorization": `OAuth ${(env.YANDEX_ACCESS_TOKEN || "").trim()}`,
      },
      signal: AbortSignal.timeout(30000),
    });
    if (!upstream.ok) throw new Error(`Не удалось получить миниатюру: HTTP ${upstream.status}`);
    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: 200,
      headers: {
        "Content-Type": upstream.headers.get("Content-Type") || "image/jpeg",
        "Cache-Control": url.searchParams.get("v")
          ? "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400"
          : "public, max-age=0, s-maxage=60, must-revalidate, stale-if-error=0",
        "X-Robots-Tag": "noindex, nofollow",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return json({ error: error.message || "Ошибка загрузки миниатюры" }, 502);
  }
}

async function media(request, env) {
  if (!(env.YANDEX_ACCESS_TOKEN || "").trim()) return json({ error: "YANDEX_ACCESS_TOKEN не настроен" }, 503);

  const requestUrl = new URL(request.url);
  const path = (requestUrl.searchParams.get("path") || "").replace(/^\/+/, "");
  if (!validateMediaPath(path)) {
    return json({ error: "Недопустимый путь к файлу" }, 400);
  }

  const isImage = IMAGE_EXTENSIONS.has(extension(path));
  const isMotion = path.startsWith("live/");

  try {
    const data = await apiGet(API + "/download", { path: "disk:" + ROOT_FOLDER + "/" + path }, env);
    if (!data.href) throw new Error("Яндекс Диск не вернул ссылку на скачивание");

    // Workers Cache stores complete 200 responses and performs byte-range slicing
    // itself. Do not forward Range upstream, otherwise Yandex returns 206 which
    // Workers Cache cannot store.
    const upstream = await fetch(data.href, {
      method: "GET",
      signal: AbortSignal.timeout(60000),
    });

    if (upstream.status !== 200 && upstream.status !== 206) {
      return json({ error: `Не удалось получить файл с Яндекс Диска: HTTP ${upstream.status}` }, 502);
    }

    const headers = new Headers({
      "Content-Type": upstream.headers.get("Content-Type") || "application/octet-stream",
      "Content-Disposition": "inline",
      "X-Robots-Tag": "noindex, nofollow",
      "Cache-Control": (isImage || isMotion) && requestUrl.searchParams.get("v")
        ? "public, max-age=2592000, immutable"
        : "public, max-age=300",
      "Accept-Ranges": upstream.headers.get("Accept-Ranges") || "bytes",
    });

    for (const name of ["Content-Length", "Content-Range", "Last-Modified", "ETag"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }

    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      headers,
    });
  } catch (error) {
    return json({ error: error.message || "Ошибка передачи файла с Яндекс Диска" }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      const token = (env.YANDEX_ACCESS_TOKEN || "").trim();
      return json({ ok: true, oauthConfigured: Boolean(token) }, 200, {
        "Cache-Control": "no-store",
      });
    }
    if (url.pathname === "/api/cover" && request.method === "GET") {
      return cover(env);
    }
    if (url.pathname === "/api/photos" && request.method === "GET") {
      return photos(env);
    }
    if (url.pathname === "/thumbnail" && (request.method === "GET" || request.method === "HEAD")) {
      return thumbnail(request, env);
    }
    if (url.pathname === "/media" && (request.method === "GET" || request.method === "HEAD")) {
      return media(request, env);
    }

    return env.ASSETS.fetch(request);
  },
};
