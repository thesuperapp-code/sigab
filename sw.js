// Selalu ambil versi terbaru dari internet; salinan tersimpan hanya dipakai saat offline/sinyal buruk.
const CACHE = "sigab-v17";
const FIREBASE = "https://www.gstatic.com/firebasejs/10.12.2/";
const AWAL = [
  "./", "./styles.css?v=24", "./app.js?v=23", "./pasang.js?v=1", "./logika.js?v=2", "./laporan.js?v=2", "./firebase-config.js",
  "./manifest.webmanifest", "./logo.png", "./favicon.png?v=1", "./bg-login.jpg", "./bg-header.jpg",
  FIREBASE + "firebase-app.js", FIREBASE + "firebase-auth.js", FIREBASE + "firebase-firestore.js",
  "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css",
  "https://cdn.jsdelivr.net/npm/@fontsource/ibm-plex-sans@5/400.css",
  "https://cdn.jsdelivr.net/npm/@fontsource/ibm-plex-sans@5/500.css",
  "https://cdn.jsdelivr.net/npm/@fontsource/ibm-plex-sans@5/600.css",
  "https://cdn.jsdelivr.net/npm/@fontsource/ibm-plex-sans@5/700.css"
];
// data Firebase dan ubin peta sengaja tidak disimpan di sini
const boleh = (url) => url.startsWith(self.location.origin) || url.startsWith(FIREBASE) ||
  url.startsWith("https://cdnjs.cloudflare.com/") || url.startsWith("https://cdn.jsdelivr.net/");

self.addEventListener("install", (e) => {
  // satu berkas gagal tidak boleh menggagalkan pemasangan
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(AWAL.map((u) => c.add(u)))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith("sigab-") && n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || !boleh(req.url)) return;
  const jaringan = fetch(req).then((res) => {
    if (res.ok) { const salinan = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(req, salinan))); }
    return res;
  });
  const simpanan = async () => (await caches.match(req)) || (req.mode === "navigate" ? caches.match("./") : undefined);
  // sinyal lambat: setelah 5 detik pakai salinan bila ada
  const lambat = new Promise((ok) => setTimeout(ok, 5000)).then(simpanan).then((r) => r || jaringan);
  e.respondWith(Promise.race([jaringan, lambat]).catch(async () => (await simpanan()) || Response.error()));
});

// ketuk notifikasi: buka kembali aplikasi
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((w) => (w[0] ? w[0].focus() : self.clients.openWindow("./"))));
});
