/*
  Галерея загружает список фотографий из photos.json.
  Этот файл автоматически создаётся generate_manifest.py при сборке на Render.
*/
const $ = (id) => document.getElementById(id);
let photos = [];
let current = 0;
const pad = (n) => String(n).padStart(2, "0");

function setMedia(imageEl, videoEl, photo, autoplay = true) {
  videoEl.pause();
  videoEl.removeAttribute("src");
  videoEl.removeAttribute("poster");
  videoEl.classList.remove("visible");
  imageEl.src = photo.type === "video" ? "" : photo.src;
  imageEl.alt = photo.date || (photo.type === "video" ? "Видеозапись" : "Фотография");
  videoEl.loop = false;
  if (photo.type === "video") {
    videoEl.src = photo.src;
    videoEl.classList.add("visible");
    imageEl.style.display = "none";
    videoEl.style.display = "block";
    videoEl.load();
    if (autoplay) videoEl.play().catch(() => {});
  } else if (photo.motion) {
    videoEl.src = photo.motion;
    videoEl.poster = photo.src;
    videoEl.classList.add("visible");
    imageEl.style.display = "none";
    videoEl.style.display = "block";
    videoEl.load();
    if (autoplay) videoEl.play().catch(() => {});
  } else {
    imageEl.style.display = "block";
    videoEl.style.display = "none";
  }
}
function renderPhoto(index) {
  if (!photos.length) return;
  current = (index + photos.length) % photos.length;
  const photo = photos[current];
  setMedia($("featuredImage"), $("featuredVideo"), photo, true);
  $("photoDate").textContent = photo.date || "";
  $("photoLocation").textContent = photo.location || "";
  $("photoTitle").textContent = photo.title || "";
  $("currentNumber").textContent = pad(current + 1);
  $("totalNumber").textContent = pad(photos.length);
  $("motionToggle").hidden = !(photo.motion || photo.type === "video");
  $("motionToggle").textContent = "Ⅱ";
  document.querySelectorAll(".thumbnail").forEach((el, i) => el.classList.toggle("active", i === current));
}
function openLightbox(index) {
  if (!photos.length) return;
  renderPhoto(index);
  const photo = photos[current];
  setMedia($("lightboxImage"), $("lightboxVideo"), photo, true);
  $("lightboxMotionToggle").hidden = !(photo.motion || photo.type === "video");
  $("lightboxMotionToggle").textContent = "Ⅱ";
  $("lightboxCaption").textContent = photo.date || "";
  $("lightbox").classList.add("open");
  $("lightbox").setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
}
function closeLightbox() {
  $("lightbox").classList.remove("open");
  $("lightbox").setAttribute("aria-hidden", "true");
  $("lightboxVideo").pause();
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
    thumbImage.src = photo.src;
    thumbImage.alt = "";
    if (photo.type === "video") { thumbImage.muted = true; thumbImage.playsInline = true; thumbImage.preload = "metadata"; }
    thumb.appendChild(thumbImage);
    thumb.addEventListener("click", () => renderPhoto(index));
    $("thumbnailRow").appendChild(thumb);

    const item = document.createElement("button");
    item.className = "grid-item";
    item.type = "button";
    const image = document.createElement(photo.type === "video" ? "video" : "img");
    image.src = photo.src;
    image.loading = "lazy";
    image.alt = photo.date || (photo.type === "video" ? "Видеозапись" : "Фотография");
    if (photo.type === "video") { image.muted = true; image.playsInline = true; image.preload = "metadata"; }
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
    const response = await fetch("photos.json", { cache: "no-store" });
    if (!response.ok) throw new Error("Не удалось загрузить photos.json");
    photos = await response.json();
    if (!Array.isArray(photos)) throw new Error("Неверный формат photos.json");
    renderCollections();
  } catch (error) {
    console.error(error);
    $("photoGrid").textContent = "Не удалось загрузить фотографии.";
    $("archiveCount").textContent = "";
  }
}
$("startButton").addEventListener("click", () => $("gallery").scrollIntoView({ behavior: "smooth" }));
$("allPhotosButton").addEventListener("click", () => $("archive").scrollIntoView({ behavior: "smooth" }));
$("prevButton").addEventListener("click", () => renderPhoto(current - 1));
$("nextButton").addEventListener("click", () => renderPhoto(current + 1));
$("lightboxPrev").addEventListener("click", () => openLightbox(current - 1));
$("lightboxNext").addEventListener("click", () => openLightbox(current + 1));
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
  $("lightboxImage").style.display = "none";
  $("lightboxMotionToggle").textContent = "Ⅱ";
});
$("lightboxVideo").addEventListener("pause", () => {
  if (!$("lightboxVideo").ended) $("lightboxMotionToggle").textContent = "▶";
});
$("lightboxMotionToggle").addEventListener("click", () => {
  const video = $("lightboxVideo");
  if (video.paused) {
    if (video.ended || video.currentTime === 0) video.currentTime = 0;
    video.play().catch(() => {});
  } else {
    video.pause();
  }
});
$("motionToggle").addEventListener("click", () => {
  const video = $("featuredVideo");
  if (video.paused) {
    if (video.ended || video.currentTime === 0) video.currentTime = 0;
    video.play().catch(() => {});
    $("motionToggle").textContent = "Ⅱ";
  }
  else { video.pause(); $("motionToggle").textContent = "▶"; }
});
document.addEventListener("keydown", (event) => {
  const tag = event.target && event.target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target?.isContentEditable) return;

  const lightboxOpen = $("lightbox").classList.contains("open");
  if (event.key === "Escape" && lightboxOpen) {
    closeLightbox();
    return;
  }
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  if (!photos.length) return;

  event.preventDefault();
  const direction = event.key === "ArrowLeft" ? -1 : 1;
  if (lightboxOpen) openLightbox(current + direction);
  else renderPhoto(current + direction);
});
let touchStartX = 0;
$("featuredViewer").addEventListener("touchstart", e => { touchStartX = e.changedTouches[0].screenX; }, { passive: true });
$("featuredViewer").addEventListener("touchend", e => {
  const delta = e.changedTouches[0].screenX - touchStartX;
  if (Math.abs(delta) > 45) renderPhoto(current + (delta < 0 ? 1 : -1));
}, { passive: true });
loadPhotos();
