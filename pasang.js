// pemasangan aplikasi (PWA): dipisah dari app.js agar tetap jalan walau Firebase gagal dimuat
(() => {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(console.error);

  const el = (id) => document.getElementById(id);
  const terpasang = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const ditutup = () => { try { return sessionStorage.getItem("sigab-nanti"); } catch { return null; } };
  const sembunyikan = () => el("pasang").classList.add("hidden");
  const tampilkan = () => { if (!terpasang && !ditutup()) el("pasang").classList.remove("hidden"); };
  let ajakan = null;

  // Android, Chrome, Edge
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); ajakan = e; tampilkan(); });
  el("btnPasang").addEventListener("click", async () => {
    if (!ajakan) return;
    ajakan.prompt();
    await ajakan.userChoice;
    ajakan = null;
    sembunyikan();
  });
  el("btnNanti").addEventListener("click", () => {
    try { sessionStorage.setItem("sigab-nanti", "1"); } catch {}
    sembunyikan();
  });
  addEventListener("appinstalled", sembunyikan);

  // iPhone/iPad tidak punya tombol pasang otomatis, jadi tampilkan petunjuk
  if (/iphone|ipad|ipod/i.test(navigator.userAgent)) {
    el("pasangTeks").textContent = "Pasang SIGAB: ketuk tombol Bagikan, lalu “Tambah ke Layar Utama”.";
    el("btnPasang").classList.add("hidden");
    tampilkan();
  }
})();
