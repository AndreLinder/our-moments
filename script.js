const $ = (id) => document.getElementById(id);
let photos = [];
let current = 0;
const imageLoadTokens = new WeakMap();
const originalRequests = new WeakMap();
const motionFileUrls = new Map();
const motionFileRequests = new Map();

async function getMotionFileUrl(source) {
  if (motionFileUrls.has(source)) return motionFileUrls.get(source);
  if (!motionFileRequests.has(source)) {
    const request = fetch(source).then(response => {
      if (!response.ok) throw new Error("Не удалось загрузить Motion Photo: HTTP " + response.status);
      return response.blob();
    }).then(blob => {
      const objectUrl = URL.createObjectURL(blob);
      motionFileUrls.set(source, objectUrl);
      motionFileRequests.delete(source);
      return objectUrl;
    }).catch(error => {
      motionFileRequests.delete(source);
      throw error;
    });
    motionFileRequests.set(source, request);
  }
  return motionFileRequests.get(source);
}
const pad = (n) => String(n).padStart(2, "0");

function formatCaptureDate(value) {
  if (!value) return "";
  let date;
  const exifMatch = String(value).match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (exifMatch) {
    date = new Date(
      Number(exifMatch[1]), Number(exifMatch[2]) - 1, Number(exifMatch[3]),
      Number(exifMatch[4]), Number(exifMatch[5]), Number(exifMatch[6])
    );
  } else {
    date = new Date(value);
  }
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric", month: "long", year: "numeric"
  }).format(date);
}

function formatCaptureLocation(latitude, longitude) {
  if (latitude === null || latitude === undefined || longitude === null || longitude === undefined) return "";
  const lat = Number(latitude), lon = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return "";
  return Math.abs(lat).toFixed(4) + "° " + (lat >= 0 ? "N" : "S") +
    ", " + Math.abs(lon).toFixed(4) + "° " + (lon >= 0 ? "E" : "W");
}

function updatePhotoMetadata(photo) {
  const date = formatCaptureDate(photo.date);
  $("photoDate").textContent = date;
  const meta = $("featuredImageWrap").querySelector(".image-meta");
  meta.style.display = date ? "block" : "none";
  positionPhotoMetadata();
  $("lightboxCaption").textContent = date;
}

function positionPhotoMetadata() {
  const wrap = $("featuredImageWrap");
  const meta = wrap.querySelector(".image-meta");
  const image = $("featuredImage");
  const video = $("featuredVideo");
  const media = video.style.display !== "none" && video.classList.contains("visible") ? video : image;
  if (!media || media.style.display === "none" || !media.getBoundingClientRect().width) return;
  const wrapRect = wrap.getBoundingClientRect();
  const mediaRect = media.getBoundingClientRect();
  const left = mediaRect.left - wrapRect.left;
  const bottom = wrapRect.bottom - mediaRect.bottom;
  meta.style.left = left + "px";
  meta.style.right = "auto";
  meta.style.bottom = bottom + "px";
  meta.style.width = mediaRect.width + "px";
}
const metadataResizeObserver = "ResizeObserver" in window
  ? new ResizeObserver(() => positionPhotoMetadata())
  : null;
if (metadataResizeObserver) {
  metadataResizeObserver.observe($("featuredImageWrap"));
  metadataResizeObserver.observe($("featuredImage"));
  metadataResizeObserver.observe($("featuredVideo"));
}
window.addEventListener("resize", positionPhotoMetadata);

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

function setMotionLoading(toggleId, loading) {
  const button = $(toggleId);
  if (!button) return;
  button.classList.toggle("is-loading", loading);
  button.setAttribute("aria-label", loading ? "Загрузка движения" : "Воспроизвести движение");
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

  const previousRequest = originalRequests.get(imageEl);
  if (previousRequest) {
    previousRequest.onload = null;
    previousRequest.onerror = null;
    previousRequest.src = "";
    originalRequests.delete(imageEl);
  }

  const layer = getPhotoLoadingLayer(imageEl);
  layer.classList.remove("is-visible");
  imageEl.style.display = "block";
  imageEl.style.opacity = "1";
  imageEl.onerror = null;
  imageEl.onload = () => {
    if (imageLoadTokens.get(imageEl) !== token) return;
    if (imageEl.naturalWidth && imageEl.naturalHeight) {
      const wrap = imageEl.closest("#featuredImageWrap");
      if (wrap) wrap.style.setProperty("--photo-ratio", `${imageEl.naturalWidth} / ${imageEl.naturalHeight}`);
      if (imageEl.id === "featuredImage") positionPhotoMetadata();
    }
  };

  const thumbnail = photo.thumb;
  if (thumbnail) imageEl.src = thumbnail;
  else imageEl.removeAttribute("src");

  const original = photo.original;
  if (!original || original === thumbnail) return;

  const request = new Image();
  request.decoding = "async";
  if ("fetchPriority" in request) request.fetchPriority = "high";
  originalRequests.set(imageEl, request);
  request.onload = async () => {
    try {
      if (typeof request.decode === "function") await request.decode();
    } catch {}
    if (imageLoadTokens.get(imageEl) !== token) return;
    imageEl.src = original;
    originalRequests.delete(imageEl);

    // Download the paired Motion Photo as a complete Blob file after the still image.
    // Playback remains manual; regular videos continue to stream.
    if (photo.motion) {
      const videoEl = imageEl.parentElement?.querySelector("video");
      if (videoEl) {
        getMotionFileUrl(photo.motion).then(fileUrl => {
          if (imageLoadTokens.get(imageEl) !== token) return;
          if (videoEl.dataset.motionSrc !== photo.motion) return;
          if (!videoEl.getAttribute("src")) {
            videoEl.preload = "auto";
            videoEl.src = fileUrl;
            videoEl.load();
          }
        }).catch(error => console.warn("Motion Photo file download failed:", error));
      }
    }
  };
  request.onerror = () => {
    if (originalRequests.get(imageEl) === request) originalRequests.delete(imageEl);
  };
  request.src = original;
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
function renderPhoto(index, loadMainMedia = true) {
  if (!photos.length) return;
  current = (index + photos.length) % photos.length;
  const photo = photos[current];
  if (loadMainMedia) setMedia($("featuredImage"), $("featuredVideo"), photo, $("featuredLoader"), true);
  updatePhotoMetadata(photo);
  $("photoTitle").textContent = photo.title || "";
  $("currentNumber").textContent = pad(current + 1);
  $("totalNumber").textContent = pad(photos.length);
  $("motionToggle").hidden = !(photo.motion || photo.type === "video");
  $("motionToggle").textContent = "▶";
  setMotionLoading("motionToggle", false);
  document.querySelectorAll(".thumbnail").forEach((el, i) => el.classList.toggle("active", i === current));
}
function navigatePhoto(index, direction, inLightbox = false) {
  if (inLightbox) openLightbox(index);
  else renderPhoto(index);
}
function openLightbox(index) {
  if (!photos.length) return;
  renderPhoto(index, false);
  const photo = photos[current];
  setMedia($("lightboxImage"), $("lightboxVideo"), photo, $("lightboxLoader"), true);
  $("lightboxMotionToggle").hidden = !(photo.motion || photo.type === "video");
  $("lightboxMotionToggle").textContent = "▶";
  setMotionLoading("lightboxMotionToggle", false);
  updatePhotoMetadata(photo);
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
function getArchiveDate(photo) {
  const value = photo.date;
  if (value) {
    const match = String(value).match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
    const exifDate = match
      ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]))
      : new Date(value);
    if (!Number.isNaN(exifDate.getTime())) return exifDate;
  }
  if (photo.added) {
    const addedDate = new Date(photo.added + "T12:00:00");
    if (!Number.isNaN(addedDate.getTime())) return addedDate;
  }
  return null;
}

function renderCollections() {
  $("thumbnailRow").innerHTML = "";
  $("photoGrid").innerHTML = "";
  photos.forEach((photo, index) => {
    const thumb = document.createElement("button");
    thumb.className = "thumbnail";
    thumb.type = "button";
    const thumbImage = document.createElement("img");
    thumbImage.alt = "";
    thumbImage.loading = "lazy";
    thumbImage.decoding = "async";
    if ("fetchPriority" in thumbImage) thumbImage.fetchPriority = "low";
    thumbImage.onerror = () => { thumbImage.style.visibility = "hidden"; };
    if (photo.type === "video") deferMedia(thumbImage, photo.preview);
    else thumbImage.src = photo.thumb;
    thumb.appendChild(thumbImage);
    thumb.addEventListener("click", () => renderPhoto(index));
    $("thumbnailRow").appendChild(thumb);

  });

  const archivePhotos = photos
    .map((photo, index) => ({ photo, index, date: getArchiveDate(photo) }))
    .sort((a, b) => {
      if (a.photo.type !== b.photo.type) return (a.photo.type === "video" ? 1 : 0) - (b.photo.type === "video" ? 1 : 0);
      return (b.date?.getTime() ?? -Infinity) - (a.date?.getTime() ?? -Infinity) || a.index - b.index;
    });

  let previousMonth = null;
  archivePhotos.forEach(({ photo, index, date }) => {
    const monthKey = date
      ? date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0")
      : "unknown";
    if (monthKey !== previousMonth) {
      const divider = document.createElement("h3");
      divider.className = "date-divider";
      divider.textContent = date
        ? date.toLocaleDateString("ru-RU", { month: "long", year: "numeric" })
        : "Дата неизвестна";
      $("photoGrid").appendChild(divider);
      previousMonth = monthKey;
    }

    const item = document.createElement("button");
    item.className = "grid-item";
    item.type = "button";
    const image = document.createElement("img");
    image.loading = "lazy";
    image.alt = photo.date || (photo.type === "video" ? "Видеозапись" : "Фотография");
    image.decoding = "async";
    if ("fetchPriority" in image) image.fetchPriority = "low";
    if (photo.type === "video") {
      image.onerror = () => { image.style.visibility = "hidden"; };
      deferMedia(image, photo.preview);
    } else {
      image.src = photo.thumb;
    }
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
async function toggleMotion(videoId, toggleId, imageId, loaderId) {
  const video = $(videoId);
  const photo = photos[current];
  if (!photo) return;

  // Regular videos keep their existing streaming playback and native controls.
  if (photo.type === "video") {
    if (video.paused) video.play().catch(() => {});
    else video.pause();
    return;
  }

  if (video.paused) {
    const motionSrc = video.dataset.motionSrc || photo.motion;
    if (!motionSrc) return;
    try {
      setMotionLoading(toggleId, true);
      const fileUrl = await getMotionFileUrl(motionSrc);
      if (photos[current] !== photo || video.dataset.motionSrc !== motionSrc) {
        setMotionLoading(toggleId, false);
        return;
      }
      if (video.getAttribute("src") !== fileUrl) {
        video.src = fileUrl;
        video.load();
      }
      if (video.ended) video.currentTime = 0;
      video.classList.add("visible");
      video.style.display = "block";
      await video.play();
      $(toggleId).textContent = "Ⅱ";
      setMotionLoading(toggleId, false);
    } catch (error) {
      console.warn("Motion Photo playback failed:", error);
      setMotionLoading(toggleId, false);
      video.pause();
      video.classList.remove("visible");
      video.style.display = "none";
      $(imageId).style.display = "block";
    }
  } else {
    video.pause();
    $(toggleId).textContent = "▶";
    setMotionLoading(toggleId, false);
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
let lightboxTouchStartX = 0;
$("lightboxMedia").addEventListener("touchstart", e => {
  lightboxTouchStartX = e.changedTouches[0].screenX;
}, { passive: true });
$("lightboxMedia").addEventListener("touchend", e => {
  const delta = e.changedTouches[0].screenX - lightboxTouchStartX;
  lightboxTouchStartX = 0;
  if (Math.abs(delta) > 45 && $("lightbox").classList.contains("open")) {
    const direction = delta < 0 ? 1 : -1;
    navigatePhoto(current + direction, direction, true);
  }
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


