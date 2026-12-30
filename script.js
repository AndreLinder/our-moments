const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, "0");
const captureFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric", month: "long", year: "numeric"
});
const monthFormatter = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" });
const isVideo = photo => photo?.type === "video";

// Use vector shapes, not font glyphs/emoji, for identical media controls.
function setPlaybackIcon(element, playing = false) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("fill", "currentColor");
  path.setAttribute("d", playing ? "M7 5H10.5V19H7ZM13.5 5H17V19H13.5Z" : "M8 5L19 12 8 19Z");
  svg.appendChild(path);
  // A freshly swapped icon must also stay hidden while loading.
  if (element.classList.contains("is-loading")) {
    svg.setAttribute("hidden", "");
    svg.style.display = "none";
  }
  element.replaceChildren(svg);
}

const wrapIndex = (index, length) => ((index % length) + length) % length;
let photos = [], galleryOrder = [], archiveOrder = [], albumOpened = false;
let current = 0, archivePosition = 0;
const thumbs = [], archiveThumbs = new Map();

// EXIF represents local capture time. Reject normalized/invalid calendar dates.
function parseDate(value) {
  if (!value) return null;
  const text = String(value).trim();
  const match = /^(\d{4})[:-](\d{2})[:-](\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(text);
  if (!match) return null;
  const [, y, m, d, h = "12", min = "0", sec = "0"] = match;
  const parts = [y, m, d, h, min, sec].map(Number);
  const [year, month, day, hour, minute, second] = parts;
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(hour, minute, second, 0);
  return date.getFullYear() === year && date.getMonth() === month - 1 &&
    date.getDate() === day && date.getHours() === hour &&
    date.getMinutes() === minute && date.getSeconds() === second ? date : null;
}

function captureDate(photo) {
  return parseDate(photo.date) || (photo.added === "1970-01-01" ? null : parseDate(photo.added));
}

// Both viewers show photos first, then videos, newest capture date first
// within each type. Preserve server order for equal or unknown dates.
function chronologicalOrder(items) {
  return items.map((photo, index) => ({ photo, index, time: captureDate(photo)?.getTime() ?? -Infinity }))
    .sort((a, b) => Number(isVideo(a.photo)) - Number(isVideo(b.photo)) ||
      b.time - a.time || a.index - b.index)
    .map(item => item.photo);
}

function formatDate(photo) {
  const date = captureDate(photo);
  return date ? captureFormatter.format(date) : "";
}

// Sample a decoded still at tiny size: no additional requests or full-size pixel reads.
const AMBIENT_NEUTRAL = ["rgba(58,49,39,.62)", "rgba(35,40,47,.52)"];
function ambientPalette(image) {
  try {
    const size = 24;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return AMBIENT_NEUTRAL;
    ctx.drawImage(image, 0, 0, size, size);
    const pixels = ctx.getImageData(0, 0, size, size).data;
    const regions = [[0, 0, 0, 0], [0, 0, 0, 0]];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
        const high = Math.max(r, g, b), low = Math.min(r, g, b);
        if (high < 12 || pixels[i + 3] < 128) continue;
        // Prefer useful colors over pure white highlights and deep black.
        const weight = (.2 + 2 * (high - low) / 255) * (.25 + high / 255);
        const u = x / (size - 1), v = y / (size - 1);
        const weights = [weight * (.12 + u) * (1.12 - v), weight * (1.12 - u) * (.12 + v)];
        regions.forEach((sum, index) => {
          const w = weights[index];
          sum[0] += r * w; sum[1] += g * w; sum[2] += b * w; sum[3] += w;
        });
      }
    }
    return regions.map((sum, index) => {
      if (!sum[3]) return AMBIENT_NEUTRAL[index];
      const rgb = sum.slice(0, 3).map(value => value / sum[3]);
      // Keep even very bright or saturated photos within the dark UI palette.
      const strength = index === 0 ? 72 : 60;
      const scale = Math.min(1.3, strength / Math.max(1, ...rgb));
      const channels = rgb.map(value => Math.round(7 + value * scale * .9));
      return "rgba(" + channels.join(",") + "," + (index === 0 ? ".65" : ".55") + ")";
    });
  } catch {
    // A blocked canvas/readback must never interfere with image display.
    return AMBIENT_NEUTRAL;
  }
}
function setGalleryAmbient(image) {
  const [upper, lower] = image ? ambientPalette(image) : AMBIENT_NEUTRAL;
  const style = $("gallery").style;
  style.setProperty("--ambient-upper", upper);
  style.setProperty("--ambient-lower", lower);
}

function positionPhotoMetadata() {
  const wrap = $("featuredImageWrap");
  const meta = $("photoDate").parentElement;
  const video = $("featuredVideo");
  const media = video.classList.contains("visible") && !video.classList.contains("motion-playing") ? video : $("featuredImage");
  if (meta.hidden || !media.getBoundingClientRect().width) return;
  const panel = wrap.getBoundingClientRect();
  const rect = media.getBoundingClientRect();
  meta.style.left = rect.left - panel.left + "px";
  meta.style.bottom = panel.bottom - rect.bottom + "px";
  meta.style.width = rect.width + "px";
}

if ("ResizeObserver" in window) {
  const observer = new ResizeObserver(positionPhotoMetadata);
  ["featuredImageWrap", "featuredImage", "featuredVideo"].forEach(id => observer.observe($(id)));
} else {
  window.addEventListener("resize", positionPhotoMetadata);
}

// Cache only a few complete Motion files; object URLs belong to each viewer.
const motionCache = new Map();
const MOTION_CACHE_LIMIT = 3;
const MOTION_CACHE_BYTES = 24 * 1024 * 1024;
async function motionBlob(source, signal) {
  if (motionCache.has(source)) {
    const blob = motionCache.get(source);
    motionCache.delete(source);
    motionCache.set(source, blob);
    return blob;
  }
  const response = await fetch(source, { signal });
  if (!response.ok) throw new Error("Motion Photo: HTTP " + response.status);
  const blob = await response.blob();
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  if (blob.size <= MOTION_CACHE_BYTES) {
    motionCache.set(source, blob);
    let bytes = [...motionCache.values()].reduce((sum, item) => sum + item.size, 0);
    while (motionCache.size > MOTION_CACHE_LIMIT || bytes > MOTION_CACHE_BYTES) {
      const oldest = motionCache.keys().next().value;
      bytes -= motionCache.get(oldest).size;
      motionCache.delete(oldest);
    }
  }
  return blob;
}

class Viewer {
  constructor(imageId, videoId, buttonId, dateId, onPaint = () => {}, canPrefetch = () => true) {
    this.image = $(imageId);
    this.video = $(videoId);
    this.button = $(buttonId);
    this.date = $(dateId);
    this.onPaint = onPaint;
    this.canPrefetch = canPrefetch;
    this.generation = 0;
    this.photo = null;
    this.objectUrl = null;
    this.original = null;
    this.originalTimer = null;
    this.motionController = null;
    this.motionTask = null;
    this.togglePending = false;
    this.photoReady = false;
    this.framePainted = false;
    this.motionPulse = null;
    this.motionPulseShown = false;
    this.snapshot = null;
    this.fade = null;
    this.snapshotFade = null;
    const resizeFrame = () => this.alignMotionFrame();
    if ("ResizeObserver" in window) {
      const observer = new ResizeObserver(resizeFrame);
      observer.observe(this.image);
      observer.observe(this.image.parentElement);
    } else {
      window.addEventListener("resize", resizeFrame);
    }
    this.button.addEventListener("click", () => this.toggle());
    this.video.addEventListener("playing", () => {
      if (!this.photo || !this.video.getAttribute("src")) return;
      setPlaybackIcon(this.button, true);
      this.showVideo();
      this.setLoading(false);
    });
    this.video.addEventListener("pause", () => {
      if (this.photo && this.video.getAttribute("src")) setPlaybackIcon(this.button);
    });
    this.video.addEventListener("ended", () => {
      if (!this.photo) return;
      setPlaybackIcon(this.button);
      if (!isVideo(this.photo)) {
        this.video.currentTime = 0;
        this.showStill();
      }
    });
    this.video.addEventListener("error", () => {
      if (!this.photo || !this.video.getAttribute("src")) return;
      this.setLoading(false);
      if (!isVideo(this.photo)) this.showStill();
    });
  }

  valid(generation) { return this.generation === generation; }

  setLoading(loading) {
    this.button.classList.toggle("is-loading", loading);
    const icon = this.button.firstElementChild;
    if (icon) {
      if (loading) icon.setAttribute("hidden", "");
      else icon.removeAttribute("hidden");
      icon.style.display = loading ? "none" : "";
    }
    this.button.disabled = loading;
    this.button.setAttribute("aria-label", loading ? "Загрузка движения" : "Воспроизвести или приостановить");
  }

  showStill() {
    this.video.classList.remove("visible", "motion-playing", "motion-framed");
    this.video.style.display = "none";
    this.image.style.display = "block";
    if (this.image.id === "featuredImage") positionPhotoMetadata();
  }

  alignMotionFrame() {
    if (!this.video.classList.contains("motion-playing")) return;
    const image = this.image;
    if (!image.naturalWidth || !image.clientWidth || !image.clientHeight) {
      this.video.classList.remove("motion-framed");
      return;
    }
    // Both elements share the same positioned parent. Layer the video inside
    // the still's existing border, never on the outer viewer panel.
    this.video.style.setProperty("--motion-left", image.offsetLeft + image.clientLeft + "px");
    this.video.style.setProperty("--motion-top", image.offsetTop + image.clientTop + "px");
    this.video.style.setProperty("--motion-width", image.clientWidth + "px");
    this.video.style.setProperty("--motion-height", image.clientHeight + "px");
    this.video.classList.add("motion-framed");
  }

  showVideo() {
    this.video.classList.add("visible");
    this.video.style.display = "block";
    if (isVideo(this.photo)) {
      this.video.classList.remove("motion-playing", "motion-framed");
      this.image.style.display = "none";
    } else {
      this.image.style.display = "block";
      this.video.classList.add("motion-playing");
      this.alignMotionFrame();
    }
    if (this.image.id === "featuredImage") positionPhotoMetadata();
  }

  // Keep the previous frame at its own dimensions. A small display-sized
  // canvas preserves the decoded pixels without another media request.
  captureFrame() {
    const image = this.image;
    if (!this.framePainted || !image.naturalWidth || !image.clientWidth) return;
    if (this.snapshot && this.fade && Number(getComputedStyle(image).opacity) < .5) return;
    const rect = image.getBoundingClientRect();
    const style = getComputedStyle(image);
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement("canvas");
    canvas.className = "photo-transition-snapshot";
    canvas.setAttribute("aria-hidden", "true");
    canvas.width = Math.max(1, Math.round(image.clientWidth * scale));
    canvas.height = Math.max(1, Math.round(image.clientHeight * scale));
    try {
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    } catch { return; }
    canvas.style.width = rect.width + "px";
    canvas.style.height = rect.height + "px";
    canvas.style.border = style.border;
    canvas.style.borderRadius = style.borderRadius;
    this.snapshot?.remove();
    this.snapshot = canvas;
    image.parentElement.append(canvas);
  }

  setAwaiting(waiting) {
    this.image.parentElement.classList.toggle("photo-awaiting", waiting);
    this.date.classList.toggle("photo-awaiting-control", waiting);
    this.button.classList.toggle("photo-awaiting-control", waiting);
  }

  clearTransition(keepSnapshot = false) {
    this.fade?.cancel();
    this.snapshotFade?.cancel();
    this.fade = this.snapshotFade = null;
    this.image.parentElement.classList.remove("photo-fading");
    this.setAwaiting(false);
    if (!keepSnapshot) {
      this.snapshot?.remove();
      this.snapshot = null;
    }
  }

  revealFrame() {
    this.setAwaiting(false);
    this.framePainted = true;
    if (!this.snapshot) return;
    if (!this.image.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.clearTransition();
      return;
    }
    const panel = this.image.parentElement;
    panel.classList.add("photo-fading");
    const options = { duration: 420, easing: "cubic-bezier(.22,.61,.36,1)", fill: "both" };
    const fade = this.image.animate([{ opacity: 0 }, { opacity: 1 }], options);
    this.fade = fade;
    this.snapshotFade = this.snapshot.animate([
      { opacity: 1, offset: 0 }, { opacity: 1, offset: .24 }, { opacity: 0, offset: 1 }
    ], options);
    fade.finished.then(() => {
      if (this.fade === fade) this.clearTransition();
    }).catch(() => {});
  }

  // Announce a newly visible Motion Photo without moving its centered control.
  pulseMotionButton() {
    if (this.motionPulseShown || !this.framePainted || !this.photo?.motion ||
        isVideo(this.photo) || this.button.hidden || this.togglePending || !this.video.paused || !this.canPrefetch() ||
        (this.image.id === "featuredImage" && !$("intro").classList.contains("is-opened")) ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches || !this.button.animate) return;
    this.motionPulseShown = true;
    // Keep the gallery's positioning translation outside the scale so the
    // button grows equally in all directions around its own center.
    const position = this.image.id === "featuredImage" ? "translate(-50%, -50%) " : "";
    const keyframe = scale => ({
      transform: position + "scale(" + scale + ")",
      transformOrigin: "center center",
      easing: "ease-in-out"
    });
    this.motionPulse = this.button.animate([
      keyframe(1), keyframe(1.13), keyframe(1)
    ], { duration: 560, delay: 120, iterations: 2 });
  }

  stopMotionPulse() {
    this.motionPulse?.cancel();
    this.motionPulse = null;
  }

  reset(keepSnapshot = false) {
    this.generation++;
    this.stopMotionPulse();
    this.motionPulseShown = false;
    this.clearTransition(keepSnapshot);
    this.framePainted = false;
    clearTimeout(this.originalTimer);
    this.originalTimer = null;
    if (this.original) {
      this.original.onload = this.original.onerror = null;
      this.original.removeAttribute("src");
      this.original = null;
    }
    this.image.onload = this.image.onerror = null;
    this.motionController?.abort();
    this.motionController = null;
    this.motionTask = null;
    this.togglePending = false;
    this.photoReady = false;
    this.photo = null;
    this.video.pause();
    this.video.removeAttribute("src");
    this.video.removeAttribute("poster");
    this.video.load();
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
    this.setLoading(false);
    setPlaybackIcon(this.button);
    this.video.classList.remove("visible", "motion-playing", "motion-framed");
    this.video.style.display = "none";
  }

  render(photo, afterPaint = () => {}) {
    const transition = !isVideo(photo) && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (transition) this.captureFrame();
    this.reset(transition);
    this.photo = photo;
    const generation = this.generation;
    const date = formatDate(photo);
    this.date.textContent = date;
    if (this.image.id === "featuredImage") this.date.parentElement.hidden = !date;
    this.image.alt = date || (isVideo(photo) ? "Видеозапись" : "Фотография");
    this.button.hidden = !(photo.motion || isVideo(photo));
    this.video.muted = this.video.defaultMuted = !isVideo(photo);
    this.video.controls = isVideo(photo);
    this.video.preload = "none";
    if (isVideo(photo)) {
      if (this.image.id === "featuredImage") setGalleryAmbient();
      this.image.removeAttribute("src");
      // Reuse the same cached thumbnail as the filmstrip/archive, even while
      // the video metadata is loading. Do not fetch a frame from the video.
      if (photo.preview) this.video.setAttribute("poster", photo.preview);
      this.video.src = photo.src;
      this.showVideo();
      afterPaint();
      return;
    }
    this.setAwaiting(true);
    this.showStill();
    this.loadPhoto(photo, generation, afterPaint);
  }

  loadPhoto(photo, generation, afterPaint) {
    const { thumb, original } = photo;
    const image = this.image;
    let painted = false, originalStarted = false, originalReady = false, originalFailed = false;
    const paint = () => {
      if (!this.valid(generation)) return;
      this.onPaint();
      this.alignMotionFrame();
      if (!painted) {
        painted = true;
        if (image.id === "featuredImage") setGalleryAmbient(image);
        this.revealFrame();
        this.pulseMotionButton();
        afterPaint();
      }
    };
    const fail = () => {
      if (!this.valid(generation) || painted) return;
      image.removeAttribute("src");
      if (image.id === "featuredImage") setGalleryAmbient();
      this.clearTransition();
      this.button.hidden = true;
      afterPaint();
    };
    const startOriginal = () => {
      if (!this.valid(generation) || originalStarted || !original || original === thumb) return;
      originalStarted = true;
      clearTimeout(this.originalTimer);
      const request = new Image();
      request.decoding = "async";
      request.fetchPriority = "auto";
      this.original = request;
      request.onload = async () => {
        try { await request.decode(); } catch {}
        if (!this.valid(generation)) return;
        // The original may finish downloading during the dissolve. Swap it
        // after the first frame settles, without a second animation.
        if (this.fade) await this.fade.finished.catch(() => {});
        if (!this.valid(generation)) return;
        originalReady = true;
        image.src = original;
        this.original = null;
      };
      request.onerror = () => {
        if (this.valid(generation)) {
          this.original = null;
          originalFailed = true;
          if (!painted && (!image.getAttribute("src") || (image.complete && !image.naturalWidth))) fail();
          this.photoReady = painted;
          this.prefetchMotion();
        }
      };
      request.src = original;
    };
    image.fetchPriority = "high";
    image.decoding = "async";
    image.onload = async () => {
      const source = image.src;
      try { await image.decode(); } catch {}
      if (!this.valid(generation) || image.src !== source || !image.naturalWidth) return;
      paint();
      if (!originalReady) startOriginal();
      if (originalReady || originalFailed || !original || original === thumb) {
        this.photoReady = true;
        this.prefetchMotion();
      }
    };
    image.onerror = () => {
      if (!this.valid(generation)) return;
      startOriginal();
      if (!originalStarted || originalReady || !this.original) fail();
    };
    if (thumb) {
      image.src = thumb;
      // Give the visible preview a head start, but don't wait indefinitely on a slow preview.
      this.originalTimer = setTimeout(startOriginal, 250);
    } else if (original) {
      image.src = original;
      originalStarted = originalReady = true;
    } else {
      fail();
    }
  }

  prefetchMotion() {
    if (!this.photoReady || !this.photo?.motion || !this.canPrefetch()) return;
    this.prepareMotion().catch(error => {
      if (error.name !== "AbortError") console.warn("Motion Photo prefetch:", error);
    });
  }

  suspendMotion() {
    this.stopMotionPulse();
    this.motionController?.abort();
    if (this.photo && !this.video.paused) {
      this.video.pause();
      if (!isVideo(this.photo)) this.showStill();
    }
  }

  prepareMotion() {
    if (this.objectUrl) return Promise.resolve(this.objectUrl);
    if (this.motionTask && !this.motionController?.signal.aborted) return this.motionTask;
    const generation = this.generation;
    const controller = new AbortController();
    this.motionController = controller;
    const task = motionBlob(this.photo.motion, controller.signal).then(blob => {
      if (!this.valid(generation) || controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
      this.objectUrl = URL.createObjectURL(blob);
      this.video.preload = "auto";
      this.video.src = this.objectUrl;
      this.video.load();
      return this.objectUrl;
    }).finally(() => {
      if (this.valid(generation) && this.motionController === controller) {
        this.motionController = null;
        this.motionTask = null;
      }
    });
    this.motionTask = task;
    return task;
  }

  async toggle() {
    const photo = this.photo;
    if (!photo || this.togglePending || (!isVideo(photo) && !this.framePainted)) return;
    this.stopMotionPulse();
    if (this.fade) this.clearTransition();
    const video = this.video;
    if (isVideo(photo)) {
      if (video.paused) video.play().catch(() => {});
      else video.pause();
      return;
    }
    if (!photo.motion) return;
    if (!video.paused) {
      video.pause();
      this.showStill();
      return;
    }
    const generation = this.generation;
    this.togglePending = true;
    this.setLoading(true);
    try {
      await this.prepareMotion();
      if (!this.valid(generation) || !this.canPrefetch()) return;
      if (video.ended) video.currentTime = 0;
      // Keep the still visible until playback actually starts.
      await video.play();
      if (!this.valid(generation)) return;
      if (!this.canPrefetch()) {
        video.pause();
        this.showStill();
        return;
      }
      this.showVideo();
      setPlaybackIcon(this.button, true);
    } catch (error) {
      if (this.valid(generation)) {
        if (error.name !== "AbortError") console.warn("Motion Photo:", error);
        this.showStill();
      }
    } finally {
      if (this.valid(generation)) {
        this.togglePending = false;
        this.setLoading(false);
      }
    }
  }
}

const featured = new Viewer("featuredImage", "featuredVideo", "motionToggle", "photoDate", positionPhotoMetadata,
  () => albumOpened && !$("lightbox").classList.contains("open"));
const lightbox = new Viewer("lightboxImage", "lightboxVideo", "lightboxMotionToggle", "lightboxCaption");

// Defer off-screen thumbnails explicitly instead of relying on the browser's
// broad native lazy-loading threshold (especially while the cover is open).
function activateThumbnail(image) {
  if (!image?.dataset.src) return;
  image.src = image.dataset.src;
  delete image.dataset.src;
}
function makeObserver(root) {
  return "IntersectionObserver" in window ? new IntersectionObserver((entries, observer) => {
    for (const entry of entries) if (entry.isIntersecting) {
      activateThumbnail(entry.target);
      observer.unobserve(entry.target);
    }
  }, { root, rootMargin: "150px" }) : null;
}
const filmstripObserver = makeObserver($("thumbnailRow"));
const archiveObserver = makeObserver(null);

function startThumbnailObservers() {
  const watch = (image, observer) => {
    if (observer) observer.observe(image);
    else activateThumbnail(image);
  };
  thumbs.forEach(button => watch(button.firstElementChild, filmstripObserver));
  archiveThumbs.forEach(image => watch(image, archiveObserver));
}

function warmNext(order, position, viewer, generation) {
  if (!albumOpened || !order.length) return;
  const warm = () => {
    if (!viewer.valid(generation)) return;
    for (let step = 1; step <= Math.min(2, order.length - 1); step++) {
      const index = order[wrapIndex(position + step, order.length)];
      const image = viewer === featured ? thumbs[index]?.firstElementChild : archiveThumbs.get(index);
      activateThumbnail(image);
    }
  };
  if ("requestIdleCallback" in window) requestIdleCallback(warm, { timeout: 500 });
  else setTimeout(warm, 0);
}

// Scroll only the filmstrip, not the document or any ancestor container.
function centerActiveThumbnail() {
  const row = $("thumbnailRow");
  const button = thumbs[current];
  if (!albumOpened || !button || !row.clientWidth || row.scrollWidth <= row.clientWidth) return;
  const rowRect = row.getBoundingClientRect();
  const thumbRect = button.getBoundingClientRect();
  const target = row.scrollLeft + thumbRect.left - rowRect.left - row.clientLeft
    + thumbRect.width / 2 - row.clientWidth / 2;
  const left = Math.max(0, Math.min(row.scrollWidth - row.clientWidth, target));
  if (Math.abs(left - row.scrollLeft) < 1) return;
  row.scrollTo({
    left,
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
  });
}

function renderPhoto(index) {
  if (!photos.length) return;
  thumbs[current]?.classList.remove("active");
  current = wrapIndex(index, photos.length);
  thumbs[current]?.classList.add("active");
  centerActiveThumbnail();
  $("currentNumber").textContent = pad(current + 1);
  featured.render(photos[current], () => warmNext(galleryOrder, current, featured, featured.generation));
}

function openLightbox(position) {
  if (!archiveOrder.length) return;
  archivePosition = wrapIndex(position, archiveOrder.length);
  featured.suspendMotion();
  $("lightbox").classList.add("open");
  $("lightbox").setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  // Both viewers use the same chronology but keep independent positions.
  lightbox.render(photos[archiveOrder[archivePosition]], () =>
    warmNext(archiveOrder, archivePosition, lightbox, lightbox.generation));
}
function closeLightbox() {
  lightbox.reset();
  lightbox.image.removeAttribute("src");
  lightbox.button.hidden = true;
  $("lightbox").classList.remove("open");
  $("lightbox").setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  featured.prefetchMotion();
}

function thumbnailButton(photo, className) {
  const button = document.createElement("button");
  button.className = className;
  button.type = "button";
  const image = document.createElement("img");
  image.alt = formatDate(photo) || (isVideo(photo) ? "Видеозапись" : "Фотография");
  image.decoding = "async";
  image.fetchPriority = "low";
  image.onerror = () => { image.style.visibility = "hidden"; };
  image.dataset.src = isVideo(photo) ? photo.preview || "" : photo.thumb || "";
  button.appendChild(image);
  return button;
}

function renderCollections() {
  const filmstrip = document.createDocumentFragment(), archive = document.createDocumentFragment();
  photos.forEach((photo, index) => {
    const button = thumbnailButton(photo, "thumbnail");
    button.classList.toggle("active", index === current);
    button.addEventListener("click", () => renderPhoto(index));
    thumbs.push(button);
    filmstrip.appendChild(button);
  });
  const ordered = photos.map((photo, index) => ({ index, photo, date: captureDate(photo) }));
  archiveOrder = ordered.map(item => item.index);
  let previousMonth, previousVideo;
  function divider(text) {
    const heading = document.createElement("h3");
    heading.className = "date-divider";
    heading.textContent = text;
    archive.appendChild(heading);
  }
  ordered.forEach(({ photo, index, date }, position) => {
    const video = isVideo(photo);
    if (video && previousVideo === false) {
      divider("Видео");
      previousMonth = undefined;
    }
    previousVideo = video;
    const monthKey = date ? date.getFullYear() + "-" + date.getMonth() : "unknown";
    if (monthKey !== previousMonth) {
      divider(date ? monthFormatter.format(date) : "Дата неизвестна");
      previousMonth = monthKey;
    }
    const button = thumbnailButton(photo, "grid-item");
    archiveThumbs.set(index, button.firstElementChild);
    if (photo.motion || isVideo(photo)) {
      const marker = document.createElement("span");
      marker.className = "grid-motion";
      setPlaybackIcon(marker);
      button.appendChild(marker);
    }
    button.addEventListener("click", () => openLightbox(position));
    archive.appendChild(button);
  });
  $("thumbnailRow").replaceChildren(filmstrip);
  $("photoGrid").replaceChildren(archive);
  $("archiveCount").textContent = photos.length ? photos.length + " ФОТО" : "";
  if (albumOpened) {
    startThumbnailObservers();
    centerActiveThumbnail();
  }
}

async function loadCover() {
  const intro = $("intro");
  const image = $("coverPhoto");
  try {
    const response = await fetch("/api/cover");
    if (!response.ok) throw new Error("Не удалось получить обложку");
    const cover = await response.json();
    if (!cover) throw new Error("Файл cover не найден");
    if (!albumOpened) {
      // Prefer the XL preview: the sharp image and its blurred copy share the same URL.
      for (const source of [cover.thumb, cover.original]) {
        if (!source || albumOpened) break;
        try {
          image.src = source;
          await image.decode();
          if (!albumOpened) {
            intro.querySelector(".intro-image").style.backgroundImage = `url("${image.src}")`;
            intro.classList.add("cover-ready");
          }
          return;
        } catch { /* Try the original if the preview is unavailable. */ }
      }
    }
  } catch { /* The album remains usable even with no cover. */ }
  intro.classList.add("cover-missing");
}

async function loadPhotos() {
  try {
    const response = await fetch("/api/photos");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Не удалось загрузить список файлов");
    if (!Array.isArray(data)) throw new Error("Неверный формат ответа сервера");
    // Normalize once before building either viewer, using the same dates as
    // the displayed labels and month groups.
    photos = chronologicalOrder(data);
    galleryOrder = photos.map((_, i) => i);
    if (!photos.length) {
      $("photoGrid").textContent = "В папке photos пока нет фотографий.";
      return;
    }
    $("totalNumber").textContent = pad(photos.length);
    renderPhoto(0);
    renderCollections();
  } catch (error) {
    console.error(error);
    $("photoGrid").textContent = "Не удалось загрузить фотографии: " + error.message;
  }
}

function openAlbum() {
  if (albumOpened) return;
  albumOpened = true;
  const cover = $("intro");
  cover.classList.add("is-opening");
  cover.setAttribute("aria-hidden", "true");
  document.body.classList.remove("album-locked");
  document.body.classList.add("album-open");
  const finish = () => {
    if (cover.classList.contains("is-opened")) return;
    cover.classList.remove("is-opening");
    cover.classList.add("is-opened");
    $("gallery").scrollIntoView({ behavior: "auto", block: "start" });
    startThumbnailObservers();
    centerActiveThumbnail();
    featured.pulseMotionButton();
    featured.prefetchMotion();
    warmNext(galleryOrder, current, featured, featured.generation);
  };
  cover.addEventListener("animationend", event => {
    if (event.target === cover && event.animationName === "albumPageTurn") finish();
  });
  setTimeout(finish, 1000);
}
document.body.classList.add("album-locked");
let coverPointerStart = null;
$("intro").addEventListener("pointerdown", event => {
  if (!albumOpened) coverPointerStart = { x: event.clientX, y: event.clientY };
});
$("intro").addEventListener("pointerup", event => {
  if (!coverPointerStart || albumOpened) return;
  const dx = event.clientX - coverPointerStart.x, dy = event.clientY - coverPointerStart.y;
  coverPointerStart = null;
  if (dx < -65 && Math.abs(dx) > Math.abs(dy) * 1.25) openAlbum();
});
$("intro").addEventListener("pointercancel", () => { coverPointerStart = null; });
$("prevButton").addEventListener("click", () => renderPhoto(current - 1));
$("nextButton").addEventListener("click", () => renderPhoto(current + 1));
$("lightboxPrev").addEventListener("click", () => openLightbox(archivePosition - 1));
$("lightboxNext").addEventListener("click", () => openLightbox(archivePosition + 1));
$("lightboxClose").addEventListener("click", closeLightbox);
$("lightbox").addEventListener("click", event => { if (event.target === $("lightbox")) closeLightbox(); });
document.addEventListener("keydown", event => {
  if (event.target?.matches("input, textarea, select, video, [contenteditable=true]")) return;
  const opened = $("lightbox").classList.contains("open");
  if (event.key === "Escape" && opened) { closeLightbox(); return; }
  if (!albumOpened || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
  event.preventDefault();
  const direction = event.key === "ArrowLeft" ? -1 : 1;
  if (opened) openLightbox(archivePosition + direction);
  else renderPhoto(current + direction);
});
function bindSwipe(element, callback) {
  let start = null;
  element.addEventListener("touchstart", event => {
    const touch = event.changedTouches[0];
    start = { x: touch.screenX, y: touch.screenY };
  }, { passive: true });
  element.addEventListener("touchcancel", () => { start = null; }, { passive: true });
  element.addEventListener("touchend", event => {
    if (!start) return;
    const touch = event.changedTouches[0];
    const dx = touch.screenX - start.x, dy = touch.screenY - start.y;
    start = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.25) callback(dx < 0 ? 1 : -1);
  }, { passive: true });
}
bindSwipe($("featuredViewer"), direction => renderPhoto(current + direction));
bindSwipe($("lightboxMedia"), direction => {
  if ($("lightbox").classList.contains("open")) openLightbox(archivePosition + direction);
});
loadCover();
loadPhotos();
