/*
  OUR MOMENTS — photo list
  Add new entries to this array. Put image files in /photos/.
  Example: { src: "photos/2026/photo-005.jpg", date: "JUNE 2026", location: "MOSCOW", title: "A summer evening" }
*/
const photos = [
  { src: "https://images.unsplash.com/photo-1470252649378-9c29740c9fa8?auto=format&fit=crop&w=1800&q=85", date: "SUMMER 2024", location: "SOMEWHERE", title: "The beginning" },
  { src: "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=1800&q=85", date: "AUTUMN 2024", location: "IN THE MOUNTAINS", title: "A little escape" },
  { src: "https://images.unsplash.com/photo-1518837695005-2083093ee35b?auto=format&fit=crop&w=1800&q=85", date: "SUMMER 2025", location: "BY THE SEA", title: "Just us" },
  { src: "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=1800&q=85", date: "SPRING 2026", location: "OUTSIDE THE CITY", title: "One of those days" }
];

const $ = (id) => document.getElementById(id);
let current = 0;
const pad = (n) => String(n).padStart(2, "0");

function renderPhoto(index) {
  current = (index + photos.length) % photos.length;
  const photo = photos[current];
  const image = $("featuredImage");
  image.classList.add("changing");
  const nextImage = new Image();
  nextImage.onload = () => {
    image.src = photo.src;
    image.alt = photo.title || "Memory";
    image.classList.remove("changing");
  };
  nextImage.onerror = () => {
    image.src = photo.src;
    image.alt = photo.title || "Memory";
    image.classList.remove("changing");
  };
  nextImage.src = photo.src;
  $("photoDate").textContent = photo.date || "";
  $("photoLocation").textContent = photo.location || "";
  $("photoTitle").textContent = photo.title || "A moment to remember";
  $("currentNumber").textContent = pad(current + 1);
  $("totalNumber").textContent = pad(photos.length);
  document.querySelectorAll(".thumbnail").forEach((el, i) => el.classList.toggle("active", i === current));
}

function openLightbox(index) {
  renderPhoto(index);
  $("lightboxImage").src = photos[current].src;
  $("lightboxCaption").textContent = `${photos[current].date || ""}  —  ${photos[current].title || ""}`;
  $("lightbox").classList.add("open");
  $("lightbox").setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
}
function closeLightbox() {
  $("lightbox").classList.remove("open");
  $("lightbox").setAttribute("aria-hidden", "true");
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
    item.innerHTML = `<img src="${photo.src}" loading="lazy" alt="${photo.title || "Memory"}"><span class="grid-label">${photo.date || ""} · ${photo.title || ""}</span>`;
    item.addEventListener("click", () => openLightbox(index));
    $("photoGrid").appendChild(item);
  });
  $("archiveCount").textContent = `${photos.length} MOMENTS AND COUNTING`;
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
