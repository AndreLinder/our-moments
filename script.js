/*
  СПИСОК ФОТОГРАФИЙ
  Фото кладите в папку photos/.
  Для Motion Photo добавьте motion: "live/имя-файла.mp4".
*/
const photos = [
  { src: "https://images.unsplash.com/photo-1470252649378-9c29740c9fa8?auto=format&fit=crop&w=1800&q=85", date: "ЛЕТО 2024" },
  { src: "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=1800&q=85", date: "ОСЕНЬ 2024" },
  { src: "https://images.unsplash.com/photo-1518837695005-2083093ee35b?auto=format&fit=crop&w=1800&q=85", date: "ЛЕТО 2025" },
  { src: "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=1800&q=85", date: "ВЕСНА 2026" },
  { src: "photos/20261124_175154(0).jpg", motion: "live/motion-web.mp4", date: "НОЯБРЬ 2026" }
];

const $ = (id) => document.getElementById(id);
let current = 0;
const pad = (n) => String(n).padStart(2, "0");

function setMedia(imageEl, videoEl, photo, autoplay = true) {
  videoEl.pause();
  videoEl.removeAttribute("src");
  videoEl.removeAttribute("poster");
  videoEl.classList.remove("visible");
  imageEl.classList.remove("hidden-media");
  imageEl.src = photo.src;
  imageEl.alt = photo.date || "Фотография";
  if (photo.motion) {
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
  current = (index + photos.length) % photos.length;
  const photo = photos[current];
  setMedia($("featuredImage"), $("featuredVideo"), photo, true);
  $("photoDate").textContent = photo.date || "";
  $("photoLocation").textContent = photo.location || "";
  $("photoTitle").textContent = photo.title || "";
  $("currentNumber").textContent = pad(current + 1);
  $("totalNumber").textContent = pad(photos.length);
  $("motionToggle").hidden = !photo.motion;
  $("motionToggle").textContent = "Ⅱ";
  document.querySelectorAll(".thumbnail").forEach((el, i) => el.classList.toggle("active", i === current));
}
function openLightbox(index) {
  renderPhoto(index);
  const photo = photos[current];
  setMedia($("lightboxImage"), $("lightboxVideo"), photo, true);
  $("lightboxCaption").textContent = photo.date || "";
  $("lightbox").classList.add("open");
  $("lightbox").setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
}
function closeLightbox() {
  $("lightbox").classList.remove("open");
  $("lightbox").setAttribute("aria-hidden", "true");
  $("lightboxVideo").pause();
  document.body.style.overflow = "";
}
function renderCollections() {
  $("thumbnailRow").innerHTML = "";
  $("photoGrid").innerHTML = "";
  photos.forEach((photo, index) => {
    const thumb = document.createElement("button");
    thumb.className = "thumbnail";
    thumb.type = "button";
    thumb.innerHTML = `<img src="${photo.src}" alt="">`;
    thumb.addEventListener("click", () => renderPhoto(index));
    $("thumbnailRow").appendChild(thumb);

    const item = document.createElement("button");
    item.className = "grid-item";
    item.type = "button";
    item.innerHTML = `<img src="${photo.src}" loading="lazy" alt=""><span class="grid-motion" ${photo.motion ? "" : "hidden"}>▶</span>`;
    item.addEventListener("click", () => openLightbox(index));
    $("photoGrid").appendChild(item);
  });
  $("archiveCount").textContent = photos.length + " ФОТО";
  renderPhoto(0);
}
$("startButton").addEventListener("click", () => $("gallery").scrollIntoView({ behavior: "smooth" }));
$("allPhotosButton").addEventListener("click", () => $("archive").scrollIntoView({ behavior: "smooth" }));
$("prevButton").addEventListener("click", () => renderPhoto(current - 1));
$("nextButton").addEventListener("click", () => renderPhoto(current + 1));
$("lightboxPrev").addEventListener("click", () => openLightbox(current - 1));
$("lightboxNext").addEventListener("click", () => openLightbox(current + 1));
$("lightboxClose").addEventListener("click", closeLightbox);
$("lightbox").addEventListener("click", (event) => { if (event.target === $("lightbox")) closeLightbox(); });
$("motionToggle").addEventListener("click", () => {
  const video = $("featuredVideo");
  if (video.paused) { video.play().catch(() => {}); $("motionToggle").textContent = "Ⅱ"; }
  else { video.pause(); $("motionToggle").textContent = "▶"; }
});
document.addEventListener("keydown", (event) => {
  if (!$("lightbox").classList.contains("open")) return;
  if (event.key === "Escape") closeLightbox();
  if (event.key === "ArrowLeft") openLightbox(current - 1);
  if (event.key === "ArrowRight") openLightbox(current + 1);
});
let touchStartX = 0;
$("featuredViewer").addEventListener("touchstart", e => { touchStartX = e.changedTouches[0].screenX; }, { passive: true });
$("featuredViewer").addEventListener("touchend", e => {
  const delta = e.changedTouches[0].screenX - touchStartX;
  if (Math.abs(delta) > 45) renderPhoto(current + (delta < 0 ? 1 : -1));
}, { passive: true });
renderCollections();
