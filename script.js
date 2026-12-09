const $ = (id) => document.getElementById(id);
let photos = [];
let current = 0;
const imagePreloads = new Map();
const imageLoadQueue = [];
const MAX_PRELOADED_IMAGES = 8;
let imageLoadActive = false;
let imageQueueOrder = 0;
const imageLoadTokens = new WeakMap();
const pad = (n) => String(n).padStart(2, "0");
let albumOpened = false;
let coverPointerStart = null;
const deferredMediaObserver = "IntersectionObserver" in window
  ? new IntersectionObserver((entries, observer) => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        const element = entry.target;
        const source = element.dataset.src;
        if (source) {
          element.src = source;
          element.removeAttribute("data-src");
          if (element.tagName === "VIDEO") element.load();
        }
        observer.unobserve(element);
      });
    }, { rootMargin: "250px" })
  : null;

function deferMedia(element, source) {
  if (!source) return;
  if (!deferredMediaObserver) {
    element.src = source;
    return;
  }
  element.dataset.src = source;
  deferredMediaObserver.observe(element);
}

function pumpImageQueue() {
  if (imageLoadActive) return;
  imageLoadQueue.sort((a, b) => a.priority - b.priority || a.order - b.order);
  const entry = imageLoadQueue.shift();
  if (!entry) return;
  imageLoadActive = true;
  entry.status = 'loading';
  entry.image.onload = async () => {
    try { if (typeof entry.image.decode === 'function') await entry.image.decode(); } catch {}
    entry.status = 'loaded';
    entry.resolve(entry.image);
    imageLoadActive = false;
    trimImagePreloads();
    pumpImageQueue();
  };
  entry.image.onerror = () => {
    imagePreloads.delete(entry.source);
    entry.status = 'error';
    entry.resolve(null);
    imageLoadActive = false;
    pumpImageQueue();
  };
  entry.image.src = entry.source;
}

function trimImagePreloads() {
  while (imagePreloads.size > MAX_PRELOADED_IMAGES) {
    const oldestLoaded = [...imagePreloads.entries()].find(([, entry]) => entry.status === 'loaded');
    if (!oldestLoaded) break;
    imagePreloads.delete(oldestLoaded[0]);
  }
}

function preloadImage(source, priority = 'low') {
  if (!source) return Promise.resolve(null);
  const existing = imagePreloads.get(source);
  if (existing) {
    if (priority === 'high' && existing.status === 'queued') { existing.priority = 0; pumpImageQueue(); }
    return existing.promise;
  }
  const image = new Image();
  image.decoding = 'async';
  if ('fetchPriority' in image) image.fetchPriority = priority;
  let resolvePromise;
  const promise = new Promise(resolve => { resolvePromise = resolve; });
  const entry = { source, image, promise, resolve: resolvePromise, status: 'queued', priority: priority === 'high' ? 0 : 1, order: imageQueueOrder++ };
  imagePreloads.set(source, entry);
  imageLoadQueue.push(entry);
  pumpImageQueue();
  return promise;
}

function setMotionLoading(toggleId, loading) {
  const button = $(toggleId);
  if (!button) return;
  button.classList.toggle("is-loading", loading);
  button.setAttribute("aria-label", loading ? "Загрузка движения" : "Воспроизвести движение");
}

function preloadUpcoming() {
  if (!photos.length) return;

  for (let offset = 1; offset <= 2; offset++) {
    const photo = photos[(current + offset) % photos.length];
    if (!photo || photo.type === "video") continue;
    preloadImage(photo.large || photo.thumb, "low");
  }
}

function getPhotoLoadingLayer(imageEl) {
  const parent = imageEl.parentElement;
  let layer = parent.querySelector(":scope > .photo-loading-layer");
  if (!layer) {
    layer = document.createElement("div");
    layer.className = "photo-loading-layer";
    layer.setAttribute("aria-hidden", "true");
    const canvas = document.createElement("canvas");
    canvas.className = "photo-particles";
    layer.appendChild(canvas);
    parent.appendChild(layer);
    setupPhotoParticles(layer, canvas);
  }
  return layer;
}

function setupPhotoParticles(layer, canvas) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  let width = 0, height = 0, particles = [], frame = 0, active = false;

  function resize() {
    const rect = layer.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width;
    height = rect.height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    particles = Array.from({ length: 100 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      dx: (Math.random() - .5) * .9,
      dy: (Math.random() - .5) * .9,
      radius: 2 + Math.floor(Math.random() * 2),
      alpha: Math.random()
    }));
  }

  function animate() {
    if (!active) return;
    ctx.clearRect(0, 0, width, height);
    for (const p of particles) {
      p.x += p.dx;
      p.y += p.dy;
      if (p.x >= width || p.x <= 0) { p.x = Math.max(0, Math.min(width, p.x)); p.dx *= -1; }
      if (p.y >= height || p.y <= 0) { p.y = Math.max(0, Math.min(height, p.y)); p.dy *= -1; }
      ctx.beginPath();
      ctx.fillStyle = `rgba(255,255,255,${p.alpha})`;
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    frame = requestAnimationFrame(animate);
  }

  const observer = new MutationObserver(() => {
    const shouldRun = layer.classList.contains("is-visible");
    if (shouldRun && !active) {
      resize();
      active = true;
      frame = requestAnimationFrame(animate);
    } else if (!shouldRun && active) {
      active = false;
      cancelAnimationFrame(frame);
      ctx.clearRect(0, 0, width, height);
    }
  });
  observer.observe(layer, { attributes: true, attributeFilter: ["class"] });
  if ("ResizeObserver" in window) new ResizeObserver(() => { if (active) resize(); }).observe(layer);
}
function setPhotoImage(imageEl, photo) {
  const token = {};
  imageLoadTokens.set(imageEl, token);
  const layer = getPhotoLoadingLayer(imageEl);

  imageEl.onload = async () => {
    if (imageLoadTokens.get(imageEl) !== token) return;
    try {
      if (typeof imageEl.decode === "function") await imageEl.decode();
    } catch {}
    if (imageLoadTokens.get(imageEl) !== token) return;
    if (imageEl.naturalWidth && imageEl.naturalHeight) {
      const wrap = imageEl.closest("#featuredImageWrap");
      if (wrap) wrap.style.setProperty("--photo-ratio", `${imageEl.naturalWidth} / ${imageEl.naturalHeight}`);
    }
    imageEl.style.opacity = "1";
    layer.classList.remove("is-visible");
  };
  imageEl.onerror = () => {
    if (imageLoadTokens.get(imageEl) !== token) return;
    imageEl.style.opacity = "0";
    layer.classList.add("is-visible");
  };
  imageEl.decoding = "async";
  if ("fetchPriority" in imageEl) imageEl.fetchPriority = "high";

  layer.classList.add("is-visible");
  imageEl.style.opacity = "0";
  const imageSource = photo.large || photo.thumb;
  if (imageSource) {
    preloadImage(imageSource, "high").then(loadedImage => {
      if (!loadedImage || imageLoadTokens.get(imageEl) !== token) return;
      imageEl.src = imageSource;
      if (imageEl.complete && imageEl.naturalWidth) imageEl.onload();
    });
  } else {
    imageEl.removeAttribute("src");
  }
}

function setMedia(imageEl, videoEl, photo, loader, autoplay = true) {
  videoEl.pause();
  videoEl.removeAttribute("src");
  videoEl.removeAttribute("data-motion-src");
  videoEl.load();
  videoEl.classList.remove("visible");
  loader.hidden = true;
  if (photo.type === "video") {
    imageLoadTokens.set(imageEl, {});
    imageEl.onerror = null;
    imageEl.removeAttribute("src");
    // Hide a pending-photo animation left by the previously displayed image.
    imageEl.parentElement
      ?.querySelector(":scope > .photo-loading-layer")
      ?.classList.remove("is-visible");
  } else {
    setPhotoImage(imageEl, photo);
  }
  imageEl.alt = photo.date || (photo.type === "video" ? "Видеозапись" : "Фотография");
  const isRegularVideo = photo.type === "video";
  const videoSource = isRegularVideo ? photo.src : photo.motion;
  if (videoSource) {
    videoEl.muted = !isRegularVideo;
    videoEl.defaultMuted = !isRegularVideo;
    videoEl.controls = isRegularVideo;
    videoEl.loop = false;
    videoEl.playsInline = true;
    videoEl.preload = isRegularVideo ? "metadata" : "none";
    videoEl.classList.toggle("visible", isRegularVideo);
    if (isRegularVideo) {
      videoEl.src = videoSource;
      imageEl.style.display = "none";
      videoEl.style.display = "block";
      videoEl.style.opacity = "1";
      loader.hidden = false;
      videoEl.load();
    } else {
      // Motion Photo is completely dormant until the user presses Play.
      videoEl.dataset.motionSrc = videoSource;
      imageEl.style.display = "block";
      videoEl.style.opacity = "1";
      videoEl.style.display = "none";
      loader.hidden = true;
    }
  } else {
    imageEl.style.display = "block";
    videoEl.style.display = "none";
  }
}
$("featuredImage").addEventListener("load", () => {
  const image = $("featuredImage");
  if (image.naturalWidth && image.naturalHeight) {
    $("featuredImageWrap").style.setProperty("--photo-ratio", `${image.naturalWidth} / ${image.naturalHeight}`);
  }
});

$("featuredVideo").addEventListener("loadedmetadata", () => {
  const video = $("featuredVideo");
  if (video.videoWidth && video.videoHeight) {
    $("featuredImageWrap").style.setProperty("--photo-ratio", `${video.videoWidth} / ${video.videoHeight}`);
  }
});

function renderPhoto(index) {
  if (!photos.length) return;
  current = (index + photos.length) % photos.length;
  const photo = photos[current];
  setMedia($("featuredImage"), $("featuredVideo"), photo, $("featuredLoader"), true);
  $("photoDate").textContent = photo.date || "";
  $("photoLocation").textContent = photo.location || "";
  $("photoTitle").textContent = photo.title || "";
  $("currentNumber").textContent = pad(current + 1);
  $("totalNumber").textContent = pad(photos.length);
  $("motionToggle").hidden = !(photo.motion || photo.type === "video");
  $("motionToggle").textContent = "▶";
  setMotionLoading("motionToggle", false);
  document.querySelectorAll(".thumbnail").forEach((el, i) => el.classList.toggle("active", i === current));
  preloadUpcoming();
}
function navigatePhoto(index, direction, inLightbox = false) {
  if (inLightbox) openLightbox(index);
  else renderPhoto(index);
}
function openLightbox(index) {
  if (!photos.length) return;
  renderPhoto(index);
  const photo = photos[current];
  setMedia($("lightboxImage"), $("lightboxVideo"), photo, $("lightboxLoader"), true);
  $("lightboxMotionToggle").hidden = !(photo.motion || photo.type === "video");
  $("lightboxMotionToggle").textContent = "▶";
  setMotionLoading("lightboxMotionToggle", false);
  $("lightboxCaption").textContent = photo.date || "";
  $("lightbox").classList.add("open");
  $("lightbox").setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
}
function closeLightbox() {
  $("lightbox").classList.remove("open");
  $("lightbox").setAttribute("aria-hidden", "true");
  $("lightboxVideo").pause();
  $("lightboxLoader").hidden = true;
  $("lightboxMotionToggle").hidden = true;
  document.body.style.overflow = "";
}
function renderCollections() {
  $("thumbnailRow").innerHTML = "";
  $("photoGrid").innerHTML = "";
  let previousDate = null;
  photos.forEach((photo, index) => {
    const dateKey = photo.added || "1970-01-01";
    if (dateKey !== previousDate) {
      const divider = document.createElement("h3");
      divider.className = "date-divider";
      const parsed = new Date(dateKey + "T12:00:00");
      divider.textContent = dateKey === "1970-01-01"
        ? "Дата добавления неизвестна"
        : parsed.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
      $("photoGrid").appendChild(divider);
      previousDate = dateKey;
    }
    const thumb = document.createElement("button");
    thumb.className = "thumbnail";
    thumb.type = "button";
    const thumbImage = document.createElement(photo.type === "video" ? "video" : "img");
    thumbImage.alt = "";
    if (photo.type === "video") {
      thumbImage.muted = true;
      thumbImage.playsInline = true;
      thumbImage.preload = "none";
    } else {
      thumbImage.loading = "lazy";
      thumbImage.decoding = "async";
      if ("fetchPriority" in thumbImage) thumbImage.fetchPriority = "low";
    }
    if (photo.type === "video") deferMedia(thumbImage, photo.src);
    else thumbImage.src = photo.thumb;
    thumb.appendChild(thumbImage);
    thumb.addEventListener("click", () => renderPhoto(index));
    $("thumbnailRow").appendChild(thumb);

    const item = document.createElement("button");
    item.className = "grid-item";
    item.type = "button";
    const image = document.createElement(photo.type === "video" ? "video" : "img");
    image.loading = "lazy";
    image.alt = photo.date || (photo.type === "video" ? "Видеозапись" : "Фотография");
    if (photo.type === "video") {
      image.muted = true;
      image.playsInline = true;
      image.preload = "none";
    } else {
      image.decoding = "async";
      if ("fetchPriority" in image) image.fetchPriority = "low";
    }
    if (photo.type === "video") deferMedia(image, photo.src);
    else image.src = photo.thumb;
    item.appendChild(image);
    if (photo.motion || photo.type === "video") {
      const marker = document.createElement("span");
      marker.className = "grid-motion";
      marker.textContent = "▶";
      item.appendChild(marker);
    }
    item.addEventListener("click", () => openLightbox(index));
    $("photoGrid").appendChild(item);
  });
  $("archiveCount").textContent = photos.length ? photos.length + " ФОТО" : "";
  if (photos.length) renderPhoto(0);
  else $("photoGrid").textContent = "В папке photos пока нет фотографий.";
}
async function loadPhotos() {
  try {
    const response = await fetch("/api/photos");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Не удалось загрузить список файлов");
    photos = data;
    if (!Array.isArray(photos)) throw new Error("Неверный формат ответа сервера");
    photos.sort((a, b) =>
      (a.type === "video" ? 1 : 0) - (b.type === "video" ? 1 : 0) ||
      (b.added || "").localeCompare(a.added || "")
    );
    renderCollections();
  } catch (error) {
    console.error(error);
    $("photoGrid").textContent = "Не удалось загрузить фотографии: " + error.message;
    $("archiveCount").textContent = "";
  }
}
function openAlbum(afterOpen = null) {
  if (albumOpened) {
    if (typeof afterOpen === "function") afterOpen();
    return;
  }
  albumOpened = true;
  const cover = $("intro");
  cover.classList.remove("is-dragging");
  cover.classList.add("is-opening");
  cover.setAttribute("aria-hidden", "true");
  document.body.classList.remove("album-locked");
  document.body.classList.add("album-open");
  const finish = () => {
    cover.classList.remove("is-opening");
    cover.classList.add("is-opened");
    $("gallery").scrollIntoView({ behavior: "auto", block: "start" });
    if (typeof afterOpen === "function") afterOpen();
  };
  cover.addEventListener("animationend", finish, { once: true });
  // Reduced-motion and interrupted-animation fallback.
  window.setTimeout(() => {
    if (!cover.classList.contains("is-opened")) finish();
  }, 1000);
}

document.body.classList.add("album-locked");
$("intro").addEventListener("pointerdown", event => {
  if (albumOpened || event.target.closest("button")) return;
  coverPointerStart = { x: event.clientX, y: event.clientY, id: event.pointerId };
});
$("intro").addEventListener("pointerup", event => {
  if (!coverPointerStart || albumOpened) return;
  const dx = event.clientX - coverPointerStart.x;
  const dy = event.clientY - coverPointerStart.y;
  coverPointerStart = null;
  if (dx < -65 && Math.abs(dx) > Math.abs(dy) * 1.25) openAlbum();
});
$("intro").addEventListener("pointercancel", () => { coverPointerStart = null; });
$("prevButton").addEventListener("click", () => navigatePhoto(current - 1, -1));
$("nextButton").addEventListener("click", () => navigatePhoto(current + 1, 1));
$("lightboxPrev").addEventListener("click", () => navigatePhoto(current - 1, -1, true));
$("lightboxNext").addEventListener("click", () => navigatePhoto(current + 1, 1, true));
$("lightboxClose").addEventListener("click", closeLightbox);
$("lightbox").addEventListener("click", (event) => { if (event.target === $("lightbox")) closeLightbox(); });
$("featuredVideo").addEventListener("ended", () => {
  $("featuredVideo").pause();
  $("motionToggle").textContent = "▶";
  if (photos[current]?.type === "video") return;
  $("featuredVideo").currentTime = 0;
  $("featuredVideo").classList.remove("visible");
  $("featuredVideo").style.display = "none";
  $("featuredImage").style.display = "block";
});
$("lightboxVideo").addEventListener("ended", () => {
  $("lightboxVideo").pause();
  $("lightboxMotionToggle").textContent = "▶";
  if (photos[current]?.type === "video") return;
  $("lightboxVideo").currentTime = 0;
  $("lightboxVideo").classList.remove("visible");
  $("lightboxVideo").style.display = "none";
  $("lightboxImage").style.display = "block";
});
$("lightboxVideo").addEventListener("play", () => {
  $("lightboxVideo").classList.add("visible");
  $("lightboxVideo").style.display = "block";
  if (photos[current]?.type === "video") $("lightboxImage").style.display = "none";
  $("lightboxMotionToggle").textContent = "Ⅱ";
});
$("lightboxVideo").addEventListener("pause", () => {
  if (!$("lightboxVideo").ended) $("lightboxMotionToggle").textContent = "▶";
});
function toggleMotion(videoId, toggleId, imageId, loaderId) {
  const video = $(videoId);
  const photo = photos[current];
  if (!photo) return;

  // Regular videos already have a source and retain their native controls.
  if (photo.type === "video") {
    if (video.paused) video.play().catch(() => {});
    else video.pause();
    return;
  }

  if (video.paused) {
    const motionSrc = video.dataset.motionSrc || photo.motion;
    if (!motionSrc) return;
    if (!video.getAttribute("src")) {
      video.dataset.motionSrc = motionSrc;
      video.preload = "auto";
      video.src = motionSrc;
      video.load();
    }
    if (video.ended) video.currentTime = 0;
    // The .media-video CSS rule hides videos unless this class is present.
    // Enable it before playback so the Motion Photo is visible on the main viewer too.
    video.classList.add("visible");
    video.style.display = "block";
    setMotionLoading(toggleId, video.readyState < 3);
    video.play().catch(() => {
      setMotionLoading(toggleId, false);
      video.pause();
      video.classList.remove("visible");
      video.style.display = "none";
      $(imageId).style.display = "block";
    });
    $(toggleId).textContent = "Ⅱ";
  } else {
    video.pause();
    $(toggleId).textContent = "▶";
    setMotionLoading(toggleId, false);
    // Pausing a Motion Photo returns to its still frame.
    video.style.display = "none";
    video.classList.remove("visible");
    $(imageId).style.display = "block";
    $(loaderId).hidden = true;
  }
}
$("lightboxMotionToggle").addEventListener("click", () => {
  toggleMotion("lightboxVideo", "lightboxMotionToggle", "lightboxImage", "lightboxLoader");
});
$("motionToggle").addEventListener("click", () => {
  toggleMotion("featuredVideo", "motionToggle", "featuredImage", "featuredLoader");
});
document.addEventListener("keydown", (event) => {
  const tag = event.target && event.target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target?.isContentEditable) return;
  const lightboxOpen = $("lightbox").classList.contains("open");
  if (event.key === "Escape" && lightboxOpen) { closeLightbox(); return; }
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  if (!photos.length) return;
  event.preventDefault();
  const direction = event.key === "ArrowLeft" ? -1 : 1;
  navigatePhoto(current + direction, direction, lightboxOpen);
});
let touchStartX = 0;
$("featuredViewer").addEventListener("touchstart", e => { touchStartX = e.changedTouches[0].screenX; }, { passive: true });
$("featuredViewer").addEventListener("touchend", e => {
  const delta = e.changedTouches[0].screenX - touchStartX;
  if (Math.abs(delta) > 45) { const direction = delta < 0 ? 1 : -1; navigatePhoto(current + direction, direction); }
}, { passive: true });
loadPhotos();


function bindVideoLoader(videoId, loaderId) {
  const video = $(videoId);
  const loader = $(loaderId);
  video.addEventListener("waiting", () => {
    if (photos[current]?.motion && photos[current]?.type !== "video") return;
    loader.hidden = false;
  });
  video.addEventListener("stalled", () => {
    if (photos[current]?.motion && photos[current]?.type !== "video") return;
    if (video.readyState < 3) loader.hidden = false;
  });
  video.addEventListener("canplay", () => {
    loader.hidden = true;
    if (photos[current]?.motion && photos[current]?.type !== "video") {
      setMotionLoading(videoId === "featuredVideo" ? "motionToggle" : "lightboxMotionToggle", false);
    }
  });
  video.addEventListener("playing", () => {
    loader.hidden = true;
    if (photos[current]?.motion && photos[current]?.type !== "video") {
      setMotionLoading(videoId === "featuredVideo" ? "motionToggle" : "lightboxMotionToggle", false);
    }
    const isFeatured = videoId === "featuredVideo";
    const photo = photos[current];
    if (photo?.motion && photo.type !== "video") {
      const image = $(isFeatured ? "featuredImage" : "lightboxImage");
      video.style.opacity = "1";
      video.style.display = "block";
      image.style.display = "none";
    }
  });
  video.addEventListener("error", () => {
    if (photos[current]?.motion && photos[current]?.type !== "video") {
      loader.hidden = true;
      setMotionLoading(videoId === "featuredVideo" ? "motionToggle" : "lightboxMotionToggle", false);
      video.style.display = "none";
      const image = $(videoId === "featuredVideo" ? "featuredImage" : "lightboxImage");
      image.style.display = "block";
      return;
    }
    loader.hidden = false;
    loader.textContent = "Не удалось загрузить видео";
    loader.classList.add("media-loader-error");
  });
}
bindVideoLoader("featuredVideo", "featuredLoader");
bindVideoLoader("lightboxVideo", "lightboxLoader");


