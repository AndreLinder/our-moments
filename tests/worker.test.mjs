import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";

const local = "https://gallery.example";
const env = { YANDEX_ACCESS_TOKEN: "mock", ASSETS: { fetch: () => new Response("static") } };
function request(path, init) { return worker.fetch(new Request(local + path, init), env); }
const mediaFile = (name, created, extra = {}) => ({ type: "file", name, created, revision: 1, size: 125, ...extra });
const source = {
  "/our-moments/photos": [
    mediaFile("b.jpg", "2026-12-10T12:00:00Z", { exif: { date_time: "2026:11:10 12:00:00", gps_latitude: 12, gps_longitude: 34 } }),
    mediaFile("a.jpg", "2026-11-10T12:00:00Z"),
    mediaFile("without-date.jpg", null),
    mediaFile("hidden.txt", "2026-12-23T12:00:00Z"),
  ],
  "/our-moments/videos": [mediaFile("vid.mp4", "2026-12-21T12:00:00Z"), mediaFile("same-day.mp4", "2026-12-10T09:00:00Z")],
  "/our-moments/live": [mediaFile("b.mp4", "2026-12-10T12:00:00Z")],
};
let upstream;
function setup() {
  upstream = [];
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    upstream.push([url.toString(), options]);
    if (url.hostname === "cloud-api.yandex.net") {
      const path = url.searchParams.get("path").replace(/^disk:/, "");
      if (url.pathname.endsWith("/download")) return Response.json({ href: "https://download.yandex.net/file" });
      if (source[path]) return Response.json({ _embedded: { total: source[path].length, items: source[path] } });
      if (path.endsWith("error.jpg")) return new Response("unavailable", { status: 503 });
      return Response.json({ preview: "https://preview.yandex.net/file" });
    }
    if (url.hostname === "preview.yandex.net") return new Response("preview", { headers: { "Content-Type": "image/jpeg" } });
    if (url.hostname === "download.yandex.net") return new Response("media", { headers: { "Content-Type": "image/jpeg", "Content-Length": "5" } });
    throw new Error("Unexpected network request");
  };
}
test("manifest: ordering, XL preview, paired Motion, date only, short edge cache", async () => {
  setup();
  const response = await request("/api/photos");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Cache-Control"), /s-maxage=15/);
  const items = await response.json();
  assert.equal(items.length, 5);
  assert.deepEqual(items.map(item => item.type), ["video", "photo", "video", "photo", "photo"]);
  assert.match(items[2].src, /same-day.mp4/);
  assert.equal(items[1].date, "2026:11:10 12:00:00");
  assert.match(items[1].thumb, /size=XL/);
  assert.match(items[1].motion, /live%2Fb.mp4/);
  assert.equal(items[1].latitude, undefined);
  assert.equal(items[1].large, undefined);
  assert.equal(items[4].added, null);
  assert.equal(items[3].type, "photo");
  assert.equal(items[1].added, "2026-12-10");
  assert.equal(items[1].addedAt, undefined);
  assert.equal(upstream.length, 3);
});
test("thumbnail proxy returns media and never leaks OAuth token", async () => {
  setup();
  const response = await request("/thumbnail?size=XL&path=photos%2Fb.jpg&v=1");
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "preview");
  assert.match(response.headers.get("Cache-Control"), /s-maxage=604800/);
  assert.equal(response.headers.get("X-Robots-Tag"), "noindex, nofollow");
  assert.equal(upstream.length, 2);
  assert(!JSON.stringify([...response.headers]).includes("OAuth"));
});
test("failed upstream is readable and not cached", async () => {
  setup();
  const response = await request("/thumbnail?size=XL&path=photos%2Ferror.jpg");
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /503.*unavailable/);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});
test("non-media and traversal rejected without upstream network access", async () => {
  setup();
  for (const path of ["photos/../secret.jpg", "photos/secret.txt", "live/a.jpg", "other/a.jpg", "photos//b.jpg"]) {
    const response = await request("/media?path=" + encodeURIComponent(path));
    assert.equal(response.status, 400, path);
  }
  assert.equal(upstream.length, 0);
});
test("media retains full cacheable response for Cloudflare range slicing", async () => {
  setup();
  const response = await request("/media?path=photos%2Fb.jpg&v=1", { headers: { Range: "bytes=0-1" } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Length"), "5");
  assert.equal(response.headers.get("Accept-Ranges"), "bytes");
  assert.match(response.headers.get("Cache-Control"), /immutable/);
  assert.equal(upstream[1][1].headers, undefined);
  assert.equal(await response.text(), "media");
});
test("health and static asset binding", async () => {
  setup();
  const response = await request("/api/health");
  assert.deepEqual(await response.json(), { ok: true, oauthConfigured: true });
  assert.equal(await (await request("/")).text(), "static");
  assert.equal(upstream.length, 0);
});
