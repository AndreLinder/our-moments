import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../script.js", import.meta.url), "utf8");
const manifest = [
  { type: "photo", thumb: "thumb-a", original: "original-a", motion: "motion-a", date: "2026:12:20 12:00:00", added: "2026-12-20" },
  { type: "photo", thumb: "thumb-b", original: "original-b", motion: "motion-b", date: "2026:12:01 12:00:00", added: "2026-12-10" },
  { type: "photo", thumb: "thumb-c", original: "original-c", date: "2026:02:31 09:00:00", added: "2026-11-10" },
  { type: "photo", thumb: "thumb-d", original: "original-d", date: "", added: "2026-10-01" },
  { type: "video", preview: "thumb-video", src: "video", added: "2026-09-15" },
];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate) { for (let i=0;i<100;i++){ if (predicate()) return; await delay(5); } throw new Error("Timed out"); }
function harness({ blockedCanvas = false, items = manifest, reducedMotion = true } = {}) {
  const network = [], blobs = [], revoked = [];
  class Element {
    constructor(tag = "div", id = "") {
      this.tagName = tag.toUpperCase(); this.id = id; this.style = { setProperty(name, value) { this[name] = value; } }; this.dataset = {};
      this.classes = new Set(); this.children = []; this.attributes = {}; this.events = {};
      this.classList = {
        add: (...names) => names.forEach(n => this.classes.add(n)),
        remove: (...names) => names.forEach(n => this.classes.delete(n)),
        contains: n => this.classes.has(n),
        toggle: (n, value = !this.classes.has(n)) => { value ? this.classes.add(n) : this.classes.delete(n); }
      };
      this.paused = true; this.ended = false;
      this.clientWidth = 300; this.clientHeight = 400; this.offsetLeft = 10; this.offsetTop = 20;
      this.scrollLeft = 0; this.scrollWidth = this.clientWidth;
      this.clientLeft = this.clientTop = 4; this.naturalWidth = tag === "img" ? 600 : 0;
    }
    get firstElementChild() { return this.children[0]; }
    appendChild(child) { if (child.tagName === "FRAGMENT") this.children.push(...child.children); else this.children.push(child); return child; }
    append(child) { this.appendChild(child); }
    remove() {}
    replaceChildren(...children) { this.children = []; children.forEach(c => this.appendChild(c)); }
    addEventListener(name, fn) { (this.events[name] ||= []).push(fn); }
    emit(name, extra = {}) { for (const fn of this.events[name] || []) fn({ target: this, ...extra }); }
    setAttribute(name, value) { this.attributes[name] = value; }
    getAttribute(name) { return this.attributes[name] ?? null; }
    removeAttribute(name) { delete this.attributes[name]; }
    get src() { return this.attributes.src || ""; }
    set src(value) {
      this.attributes.src = value;
      if (this.tagName === "IMG") {
        network.push(value);
        setTimeout(() => { if (this.src === value) this.onload?.(); }, 2);
      }
    }
    getBoundingClientRect() { return { left: 0, bottom: 100, width: 100 }; }
    scrollIntoView() {}
    scrollTo(options) { this.scrollLeft = options.left; this.lastScroll = options; }
    load() {}
    pause() { this.paused = true; this.emit("pause"); }
    async play() { assert(this.src.startsWith("blob:") || this.src === "video"); this.paused = false; this.emit("playing"); }
    async decode() {}
  }
  const elements = new Map(), document = new Element("document");
  document.body = new Element("body");
  document.getElementById = id => {
    if (!elements.has(id)) {
      const tag = /Image$/.test(id) ? "img" : /Video$/.test(id) ? "video" : "div";
      const item = new Element(tag,id);
      item.parentElement = new Element();
      if (/motionToggle/i.test(id)) {
        item.animations = [];
        item.animate = (frames, options) => {
          const animation = { frames, options, cancelled: false, cancel() { this.cancelled = true; } };
          item.animations.push(animation);
          return animation;
        };
      }
      elements.set(id,item);
    }
    return elements.get(id);
  };
  document.createElement = tag => {
    const element = new Element(tag);
    if (tag === "canvas") {
      let image;
      element.getContext = () => ({
        drawImage(source) { image = source; },
        getImageData() {
          if (blockedCanvas) throw new Error("blocked");
          const color = image.src.endsWith("-b") ? [20, 70, 180, 255] : [190, 90, 20, 255];
          const data = new Uint8ClampedArray(24 * 24 * 4);
          for (let i = 0; i < data.length; i += 4) data.set(color, i);
          return { data };
        }
      });
    }
    return element;
  };
  document.createElementNS = (ns, tag) => Object.assign(new Element(tag), { namespaceURI: ns });
  document.createDocumentFragment = () => new Element("fragment");
  class Observer { constructor(callback) { this.callback=callback; } observe() {} unobserve() {} }
  const fakeUrl = { createObjectURL(blob) { const url="blob:"+blobs.length; blobs.push(blob);return url; }, revokeObjectURL(url) { revoked.push(url); } };
  const ctx=vm.createContext({
    document, window: { ResizeObserver: Observer, IntersectionObserver: Observer, matchMedia: () => ({ matches: reducedMotion }) }, ResizeObserver: Observer, IntersectionObserver: Observer,
    Image: class extends Element { constructor(){super("img");} },
    URL:fakeUrl, Intl, AbortController, DOMException, Blob, console, setTimeout, clearTimeout,
    getComputedStyle: () => ({ border: "", borderRadius: "", opacity: "1" }),
    fetch: async (url,{signal}={}) => {
      if(url==="/api/cover") return {ok:true,json:async()=>null};
      if(url==="/api/photos") return {ok:true,json:async()=>structuredClone(items)};
      network.push(url);
      await new Promise((resolve,reject) => {
        if(signal?.aborted) return reject(new DOMException("Aborted","AbortError"));
        let timer=setTimeout(resolve,25);
        signal?.addEventListener("abort",()=>{clearTimeout(timer);reject(new DOMException("Aborted","AbortError"));},{once:true});
      });
      return {ok:true,blob:async()=>new Blob(["file"])};
    }
  });
  vm.runInContext(source + "\n globalThis.testAPI = { parseDate, captureDate, chronologicalOrder, renderPhoto, openLightbox, closeLightbox, openAlbum, featured, lightbox, get archiveOrder(){return archiveOrder}, get current(){return current} };",ctx);
  return {api:ctx.testAPI, elements,network,blobs,revoked};
}
test("initial cover loads only current still; background Motion starts on opening and click shares fetch", async () => {
  const h=harness(); await until(()=>h.api.featured.photoReady);
  assert(h.network.includes("thumb-a") && h.network.includes("original-a"));
  assert(!h.network.some(url=>url.startsWith("motion") || /thumb-[bcd]/.test(url)));
  h.api.openAlbum();
  h.api.featured.prefetchMotion();
  assert.equal(h.network.filter(x=>x==="motion-a").length,1);
  const playing=h.api.featured.toggle();
  await playing;
  assert.equal(h.network.filter(x=>x==="motion-a").length,1);
  assert.equal(h.api.featured.video.paused,false);
  assert.equal(h.api.featured.video.src,"blob:0");
  h.api.featured.video.ended=true; h.api.featured.video.emit("ended");
  assert.equal(h.api.featured.image.style.display,"block");
});
test("moving away aborts background requests; stale callbacks cannot start the previous photo", async () => {
  const h=harness();await until(()=>h.api.featured.photoReady);h.api.openAlbum();h.api.featured.prefetchMotion();
  h.api.renderPhoto(1); await until(()=>h.api.featured.video.src.startsWith("blob:"));
  assert(h.network.includes("motion-b"));
  assert.equal(h.api.featured.photo.original,"original-b");
  assert.equal(h.api.featured.video.src,"blob:0");
  assert.equal(h.blobs.length,1);
  assert.equal(h.api.featured.video.paused,true);
});
test("strict EXIF and missing date fallback, shared order with independent viewer positions", async () => {
  const h=harness();await until(()=>h.api.featured.photoReady);
  assert.equal(h.api.parseDate("2026:02:31 09:00:00"),null);
  assert.equal(h.api.captureDate(manifest[2]).getMonth(),10);
  assert.equal(h.api.captureDate({date:"",added:"1970-01-01"}),null);
  assert.deepEqual(Array.from(h.api.archiveOrder),[0,1,2,3,4]);
  h.api.openLightbox(1);assert.equal(h.api.lightbox.photo.thumb,"thumb-b");
  h.api.openLightbox(2);assert.equal(h.api.lightbox.photo.thumb,"thumb-c");
  h.api.closeLightbox();
  assert.equal(h.api.current,0); assert.equal(h.api.featured.photo.thumb,"thumb-a");
});
test("ordinary video streams directly rather than fetching a Blob", async () => {
  const h=harness();await until(()=>h.api.featured.photoReady);h.api.renderPhoto(4);
  assert.equal(h.api.featured.video.src,"video");
  assert.equal(h.api.featured.video.getAttribute("poster"),"thumb-video");
  assert.equal(h.api.featured.video.controls,true);
  assert.equal(h.api.featured.video.muted,false);
  assert.equal(h.api.featured.video.preload,"none");
  await h.api.featured.toggle();assert.equal(h.api.featured.video.paused,false);
  assert(!h.network.includes("video"));
});
test("completed Motion background file stays paused and is reused with no second download", async () => {
  const h=harness();await until(()=>h.api.featured.photoReady);h.api.openAlbum();h.api.featured.prefetchMotion();
  await until(()=>h.api.featured.video.src.startsWith("blob:"));
  assert.equal(h.api.featured.video.paused,true);
  assert.equal(h.api.featured.button.disabled,false);
  await h.api.featured.toggle();
  assert.equal(h.api.featured.video.paused,false);
  assert.equal(h.network.filter(x=>x==="motion-a").length,1);
});

test("Motion keeps the existing still frame on both viewers, independent of video aspect ratio", async () => {
  const h=harness(); await until(()=>h.api.featured.photoReady);
  h.api.openAlbum();
  const featured=h.api.featured;
  await featured.toggle();
  assert.equal(featured.image.style.display,"block");
  assert(featured.video.classList.contains("motion-playing"));
  assert(featured.video.classList.contains("motion-framed"));
  assert.equal(featured.video.style["--motion-left"],"14px");
  assert.equal(featured.video.style["--motion-top"],"24px");
  assert.equal(featured.video.style["--motion-width"],"300px");
  assert.equal(featured.video.style["--motion-height"],"400px");
  // A portrait/landscape or viewport resize repositions the inner video.
  featured.image.clientWidth=400; featured.image.clientHeight=300;
  featured.alignMotionFrame();
  assert.equal(featured.video.style["--motion-width"],"400px");
  assert.equal(featured.video.style["--motion-height"],"300px");
  await featured.toggle();
  assert(!featured.video.classList.contains("motion-framed"));
  assert.equal(featured.image.style.display,"block");
  h.api.openLightbox(0); // photo a, which has Motion
  await until(()=>h.api.lightbox.photoReady);
  const viewer=h.api.lightbox;
  await viewer.toggle();
  assert.equal(viewer.image.style.display,"block");
  assert(viewer.video.classList.contains("motion-framed"));
  viewer.video.ended=true; viewer.video.emit("ended");
  assert(!viewer.video.classList.contains("motion-framed"));
  assert.equal(viewer.image.style.display,"block");
  h.api.closeLightbox();
  h.api.renderPhoto(4);
  assert(!featured.video.classList.contains("motion-playing"));
  assert.equal(featured.image.style.display,"none");
});


test("ambient palette follows the first decoded photo, not the original swap or archive", async () => {
  const h = harness();
  await until(() => h.api.featured.photoReady);
  const style = h.elements.get("gallery").style;
  const warm = style["--ambient-upper"];
  assert.match(warm, /^rgba\(72,38,14,/);
  h.api.renderPhoto(1);
  await until(() => h.api.featured.photoReady);
  const cool = style["--ambient-upper"];
  assert.notEqual(cool, warm);
  assert.match(cool, /^rgba\(14,32,72,/);
  h.api.openLightbox(2);
  await until(() => h.api.lightbox.photoReady);
  assert.equal(style["--ambient-upper"], cool);
  h.api.closeLightbox();
  h.api.renderPhoto(4);
  assert.equal(style["--ambient-upper"], "rgba(58,49,39,.62)");
  assert(!h.network.some(url => /ambient|palette/.test(url)));
});
test("blocked canvas keeps the neutral background and does not interrupt photo loading", async () => {
  const h = harness({ blockedCanvas: true });
  await until(() => h.api.featured.photoReady);
  assert.equal(h.elements.get("gallery").style["--ambient-upper"], "rgba(58,49,39,.62)");
});


test("filmstrip follows the active photo horizontally, clamped at both ends", async () => {
  const h = harness();
  await until(() => h.api.featured.photoReady);
  const row = h.elements.get("thumbnailRow");
  row.clientLeft = 0;
  row.clientWidth = 200;
  row.scrollWidth = 450;
  row.getBoundingClientRect = () => ({ left: 30, width: 200 });
  row.children.forEach((button, index) => {
    button.getBoundingClientRect = () => ({ left: 30 + index * 92 - row.scrollLeft, width: 82 });
  });
  assert.equal(row.lastScroll, undefined); // cover still closed
  h.api.openAlbum();
  h.api.renderPhoto(2);
  assert.equal(row.scrollLeft, 125);
  assert.equal(row.lastScroll.behavior, "auto"); // reduced-motion preference
  assert.deepEqual(Object.keys(row.lastScroll).sort(), ["behavior", "left"]);
  h.api.renderPhoto(4);
  assert.equal(row.scrollLeft, 250);
  h.api.renderPhoto(5); // wrap to first photo
  assert.equal(row.scrollLeft, 0);
  h.api.renderPhoto(2);
  h.api.openLightbox(0); // independent archive navigation must not move this row
  assert.equal(row.scrollLeft, 125);
});

test("both video viewers use the existing thumbnail as poster and clear it for stills", async () => {
  const h=harness();await until(()=>h.api.featured.photoReady);
  h.api.renderPhoto(4);
  assert.equal(h.api.featured.video.getAttribute("poster"),manifest[4].preview);
  h.api.openLightbox(4);
  assert.equal(h.api.lightbox.video.getAttribute("poster"),manifest[4].preview);
  h.api.openLightbox(1);
  assert.equal(h.api.lightbox.video.getAttribute("poster"),null);
  h.api.closeLightbox();
  h.api.renderPhoto(0);
  assert.equal(h.api.featured.video.getAttribute("poster"),null);
});

test("both viewers and filmstrip show photos first, then videos, despite mixed upload order", async () => {
  const unknown={...manifest[3],added:"1970-01-01"};
  const video={...manifest[4],added:"2026-12-15"};
  const h=harness({items:[manifest[2],video,manifest[1],unknown,manifest[0]]});
  await until(()=>h.api.featured.photoReady);
  const expected=["thumb-a","thumb-b","thumb-c","thumb-d","thumb-video"];
  const row=h.elements.get("thumbnailRow");
  assert.deepEqual(row.children.map(b=>b.firstElementChild.dataset.src),expected);
  assert.deepEqual(Array.from(h.api.archiveOrder),[0,1,2,3,4]);
  const grid=h.elements.get("photoGrid");
  assert.deepEqual(grid.children.filter(e=>e.tagName==="H3").map(e=>e.textContent),
    ["декабрь 2026 г.","ноябрь 2026 г.","Дата неизвестна","Видео","декабрь 2026 г."]);
  assert.deepEqual(grid.children.filter(e=>e.tagName==="BUTTON").map(b=>b.firstElementChild.dataset.src),expected);
  for(let position=0;position<expected.length;position++){
    h.api.renderPhoto(position);
    h.api.openLightbox(position);
    assert.equal(h.api.featured.photo.thumb||h.api.featured.photo.preview,expected[position]);
    assert.equal(h.api.lightbox.photo.thumb||h.api.lightbox.photo.preview,expected[position]);
    h.api.closeLightbox();
  }
});
test("chronology preserves the original order for equal and unknown dates", async () => {
  const h=harness();await until(()=>h.api.featured.photoReady);
  const records=[{name:"unknown-a", added:null},{name:"equal-a",added:"2026-12-10"},
    {name:"unknown-b",date:"invalid"},{name:"equal-b",date:"2026:12:10 12:00:00"},{name:"newest",added:"2026-12-22"}];
  assert.deepEqual(Array.from(h.api.chronologicalOrder(records),x=>x.name),
    ["newest","equal-a","equal-b","unknown-a","unknown-b"]);
});

test("each media type uses EXIF before added date, with unknown dates last within its type", async () => {
  const h=harness();await until(()=>h.api.featured.photoReady);
  const records=[
    {name:"video-old",type:"video", date:"2026:10:01 12:00:00", added:"2026-12-26"},
    {name:"photo-unknown",type:"photo"},
    {name:"video-new",type:"video", added:"2026-12-25"},
    {name:"motion",type:"photo",motion:"motion",date:"2026:11:01 12:00:00",added:"2026-12-26"},
    {name:"photo-new",type:"photo",added:"2026-12-01"},
    {name:"video-unknown",type:"video",date:"invalid"},
  ];
  assert.deepEqual(Array.from(h.api.chronologicalOrder(records),x=>x.name),
    ["photo-new","motion","photo-unknown","video-new","video-old","video-unknown"]);
});

test("Motion button pulses twice only when a fresh Motion still becomes visible", async () => {
  const h=harness({reducedMotion:false});
  await until(()=>h.api.featured.photoReady);
  const featured=h.api.featured.button, lightbox=h.api.lightbox.button;
  assert.equal(featured.animations.length,0); // behind the cover
  h.api.openAlbum();
  h.elements.get("intro").emit("animationend",{animationName:"albumPageTurn"});
  assert.equal(featured.animations.length,1);
  assert.equal(featured.animations[0].options.iterations,2);
  assert.deepEqual(Array.from(featured.animations[0].frames,f=>f.transform),
    ["translate(-50%, -50%) scale(1)","translate(-50%, -50%) scale(1.13)","translate(-50%, -50%) scale(1)"]);
  assert(featured.animations[0].frames.every(f=>f.transformOrigin==="center center"));
  h.api.featured.pulseMotionButton();
  assert.equal(featured.animations.length,1); // original/duplicate paint
  h.api.renderPhoto(1);
  assert.equal(featured.animations[0].cancelled,true);
  await until(()=>h.api.featured.photoReady);
  assert.equal(featured.animations.length,2);
  await h.api.featured.toggle();
  assert.equal(featured.animations[1].cancelled,true);
  h.api.renderPhoto(2); // ordinary photo
  await until(()=>h.api.featured.photoReady);
  h.api.renderPhoto(4); // ordinary video
  assert.equal(featured.animations.length,2);
  h.api.openLightbox(0);
  await until(()=>h.api.lightbox.photoReady);
  assert.equal(lightbox.animations.length,1);
  assert.equal(lightbox.animations[0].options.iterations,2);
  assert.deepEqual(Array.from(lightbox.animations[0].frames,f=>f.transform),
    ["scale(1)","scale(1.13)","scale(1)"]);
  assert(lightbox.animations[0].frames.every(f=>f.transformOrigin==="center center"));
  h.api.openLightbox(1);
  assert.equal(lightbox.animations[0].cancelled,true);
  await until(()=>h.api.lightbox.photoReady);
  assert.equal(lightbox.animations.length,2);
  h.api.closeLightbox();
  assert.equal(lightbox.animations[1].cancelled,true);
});

test("Motion button respects reduced-motion settings", async () => {
  const h=harness();await until(()=>h.api.featured.photoReady);
  h.api.openAlbum();
  h.elements.get("intro").emit("animationend",{animationName:"albumPageTurn"});
  h.api.openLightbox(0);
  await until(()=>h.api.lightbox.photoReady);
  assert.equal(h.api.featured.button.animations.length,0);
  assert.equal(h.api.lightbox.button.animations.length,0);
});

test("play and pause use identical SVG paths across both viewers and the archive marker", async () => {
  const h=harness();await until(()=>h.api.featured.photoReady);
  const play="M8 5L19 12 8 19Z", pause="M7 5H10.5V19H7ZM13.5 5H17V19H13.5Z";
  function checkIcon(element, path) {
    const svg=element.firstElementChild;
    assert.equal(svg.tagName,"SVG");
    assert.equal(svg.namespaceURI,"http://www.w3.org/2000/svg");
    assert.equal(svg.getAttribute("viewBox"),"0 0 24 24");
    assert.equal(svg.getAttribute("aria-hidden"),"true");
    assert.equal(svg.firstElementChild.getAttribute("d"),path);
    assert.equal(svg.firstElementChild.getAttribute("fill"),"currentColor");
  }
  const featured=h.api.featured, lightbox=h.api.lightbox;
  checkIcon(featured.button,play);
  const card=h.elements.get("photoGrid").children.find(e=>e.tagName==="BUTTON");
  checkIcon(card.children[1],play);
  h.api.openAlbum();
  await featured.toggle();checkIcon(featured.button,pause);
  await featured.toggle();checkIcon(featured.button,play);
  h.api.openLightbox(0);await until(()=>lightbox.photoReady);
  checkIcon(lightbox.button,play);
  await lightbox.toggle();checkIcon(lightbox.button,pause);
  lightbox.video.ended=true;lightbox.video.emit("ended");
  checkIcon(lightbox.button,play);
  h.api.closeLightbox();
  h.api.renderPhoto(4);checkIcon(featured.button,play);
  await featured.toggle();checkIcon(featured.button,pause);
});

test("loading hides the SVG completely until playback starts on both viewers", async () => {
  const h=harness();await until(()=>h.api.featured.photoReady);
  h.api.openAlbum();
  const featured=h.api.featured, lightbox=h.api.lightbox;
  function hidden(viewer) {
    assert(viewer.button.classList.contains("is-loading"));
    assert.equal(viewer.button.firstElementChild.getAttribute("hidden"),"");
    assert.equal(viewer.button.firstElementChild.style.display,"none");
  }
  function visible(viewer) {
    assert(!viewer.button.classList.contains("is-loading"));
    assert.equal(viewer.button.firstElementChild.getAttribute("hidden"),null);
    assert.equal(viewer.button.firstElementChild.style.display,"");
  }
  let playing=featured.toggle();
  hidden(featured);
  // Even if the icon switches before the loading indicator is cleared.
  featured.video.emit("pause"); // only updates when a media src exists
  await playing;
  visible(featured);
  h.api.openLightbox(1);await until(()=>lightbox.photoReady);
  playing=lightbox.toggle();
  hidden(lightbox);
  await playing;
  visible(lightbox);
  h.api.closeLightbox();
});
