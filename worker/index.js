const API = "https://cloud-api.yandex.net/v1/disk/resources";
const ROOT_FOLDER = "/our-moments";
const FOLDERS = new Set(["photos", "videos", "live"]);
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif"]);
const VIDEO_EXTENSIONS = new Set([".mp4", ".webm", ".mov"]);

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

function thumbnailUrl(path, item) {
  const version = [item.revision, item.modified, item.size]
    .filter(value => value !== undefined && value !== null && value !== "")
    .join("-");
  const query = "?size=XL&path=" + encodeURIComponent(path);
  return version ? query + "&v=" + encodeURIComponent(version) : query;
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
  const folders = [...FOLDERS];
  const folderResults = await Promise.all(
    folders.map(folder => listFolder(ROOT_FOLDER + "/" + folder, env))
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

    const version = [item.revision, item.modified, item.size]
      .filter(value => value !== undefined && value !== null && value !== "")
      .join("-");
    const query = "&path=" + encodeURIComponent(path) +
      (version ? "&v=" + encodeURIComponent(version) : "");
    const exif = item.exif || {};
    const entry = {
      // Use the authenticated metadata endpoint to obtain a fresh preview URL.
      // Do not expose Yandex's preview URL to the browser.
      thumb: "/thumbnail?size=XL" + query,
      large: "/thumbnail?size=XL" + query,
      original: mediaUrl(path, item),
      added: isoDate(item),
      date: exif.date_time || "",
      latitude: exif.gps_latitude !== null && exif.gps_latitude !== undefined && exif.gps_latitude !== "" && Number.isFinite(Number(exif.gps_latitude)) ? Number(exif.gps_latitude) : null,
      longitude: exif.gps_longitude !== null && exif.gps_longitude !== undefined && exif.gps_longitude !== "" && Number.isFinite(Number(exif.gps_longitude)) ? Number(exif.gps_longitude) : null,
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
    const exif = item.exif || {};
    entries.push({
      src: mediaUrl(path, item),
      preview: "/thumbnail" + thumbnailUrl(path, item),
      type: "video",
      added: isoDate(item),
      date: exif.date_time || "",
      latitude: exif.gps_latitude !== null && exif.gps_latitude !== undefined && exif.gps_latitude !== "" && Number.isFinite(Number(exif.gps_latitude)) ? Number(exif.gps_latitude) : null,
      longitude: exif.gps_longitude !== null && exif.gps_longitude !== undefined && exif.gps_longitude !== "" && Number.isFinite(Number(exif.gps_longitude)) ? Number(exif.gps_longitude) : null,
    });
  }

  entries.sort((a, b) =>
    (a.type === "video" ? 1 : 0) - (b.type === "video" ? 1 : 0) ||
    b.added.localeCompare(a.added) ||
    (b.large || b.src || "").localeCompare(a.large || a.src || "")
  );
  return entries;
}

async function photos(request, env, ctx) {
  if (!(env.YANDEX_ACCESS_TOKEN || "").trim()) return json({ error: "Не задан секрет YANDEX_ACCESS_TOKEN" }, 503);

  try {
    const manifest = await buildManifest(env);
    return json(manifest, 200, {
      "Cache-Control": "no-store",
    });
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

async function thumbnail(request, env) {
  if (!(env.YANDEX_ACCESS_TOKEN || "").trim()) return json({ error: "YANDEX_ACCESS_TOKEN не настроен" }, 503);

  const url = new URL(request.url);
  const path = (url.searchParams.get("path") || "").replace(/^\/+/, "");
  const size = url.searchParams.get("size") || "M";
  const isPhoto = path.startsWith("photos/") && IMAGE_EXTENSIONS.has(extension(path));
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
        "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  } catch (error) {
    return json({ error: error.message || "Ошибка загрузки миниатюры" }, 502);
  }
}

async function media(request, env, ctx) {
  if (!(env.YANDEX_ACCESS_TOKEN || "").trim()) return json({ error: "YANDEX_ACCESS_TOKEN не настроен" }, 503);

  const requestUrl = new URL(request.url);
  const path = requestUrl.searchParams.get("path") || "";
  if (!validateMediaPath(path)) {
    return json({ error: "Недопустимый путь к файлу" }, 400);
  }

  const isImage = IMAGE_EXTENSIONS.has(extension(path));

  try {
    const data = await apiGet(API + "/download", { path: "disk:" + ROOT_FOLDER + "/" + path.replace(/^\//, "") }, env);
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
      "Cache-Control": isImage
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
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      const token = (env.YANDEX_ACCESS_TOKEN || "").trim();
      console.log("AUTH CHECK:", {
        tokenExists: Boolean(token),
        tokenLength: token.length,
        oldKeyExists: Boolean(env.YANDEX_PUBLIC_KEY || env.PUBLIC_YANDEX_KEY),
      });
      return json({ ok: true, oauthConfigured: Boolean(token) }, 200, {
        "Cache-Control": "no-store",
      });
    }
    if (url.pathname === "/api/photos" && request.method === "GET") {
      return photos(request, env, ctx);
    }
    if (url.pathname === "/thumbnail" && (request.method === "GET" || request.method === "HEAD")) {
      return thumbnail(request, env);
    }
    if (url.pathname === "/media" && (request.method === "GET" || request.method === "HEAD")) {
      return media(request, env, ctx);
    }

    return env.ASSETS.fetch(request);
  },
};
