import { firebaseConfig } from "./firebase-config.js";
import { NAMA, batas, tingkat, calcStatus, waktu, dataPos, terkini, tren, peringatan, diHulu, aksesSungai, dataLama, janggal } from "./logika.js?v=2";
import { buatXlsx, buatPdf, buatCsv } from "./laporan.js?v=2";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged,
  createUserWithEmailAndPassword, setPersistence, inMemoryPersistence,
  browserLocalPersistence, browserSessionPersistence
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, doc, getDoc, setDoc, collection, query, where, orderBy, limit,
  onSnapshot, addDoc, updateDoc, getDocs, writeBatch, serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
// cache lokal: laporan tetap tersimpan saat sinyal hilang, terkirim saat sinyal kembali
const db = initializeFirestore(app, { localCache: persistentLocalCache() });

const el = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const jam = (t) => (t ? new Date(t).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) : "-");
const tgl = (t) => (t ? new Date(t).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "-");

let user = null, profil = null, unsubs = [];
let sungai = [], pos = [], laporan = [], petugas = [];
let hal = "Beranda", grafikPos = null, peta = null, sedangIsi = false;
// layar loading: tanpa teks = tutup
function muat(teks) {
  if (teks) el("muatTeks").textContent = teks;
  el("muat").classList.toggle("hidden", !teks);
}
const tunggu = new Set(); // sumber data yang belum memberi jawaban pertama
const sudahDatang = (tanda) => { if (tunggu.delete(tanda) && !tunggu.size) muat(); };
const sumber = { pos: new Map(), laporan: new Map() };
const foto = new Map();

const admin = () => profil?.role === "admin";
const akses = (daftar, posIds) => aksesSungai(daftar, posIds).filter(Boolean);
const cari = (id) => pos.find((p) => p.id === id);
const posSaya = () => (admin() ? pos : (profil.posIds || []).map(cari).filter(Boolean));
function terlihat() {
  if (admin()) return pos;
  const saya = posSaya(), sendiri = new Set(saya.map((p) => p.sungaiId));
  const hulu = new Set(saya.flatMap((p) => diHulu(pos, p.id).map((h) => h.p.id)));
  return pos.filter((p) => (p.sungaiId && sendiri.has(p.sungaiId)) || hulu.has(p.id) || saya.includes(p));
}
const sungaiTerlihat = () => (admin() ? sungai : sungai.filter((s) => terlihat().some((p) => p.sungaiId === s.id)));

function galat(err) {
  console.error(err);
  el("galat").textContent = "Terjadi kendala: " + err.message;
  el("galat").classList.remove("hidden");
}

/* ---------- LOGIN ---------- */
el("tahun").textContent = new Date().getFullYear();
// "Ingat saya": hanya email yang disimpan, kata sandi tidak pernah
const KUNCI_EMAIL = "sigab-email";
// Firebase butuh alamat email, jadi username dilengkapi domain ini di belakang layar
const DOMAIN = "@sigab.local";
const keEmail = (s) => (s.includes("@") ? s : s.toLowerCase() + DOMAIN);
const namaMasuk = (u) => String(u.email || "").replace(DOMAIN, "");
try {
  const email = localStorage.getItem(KUNCI_EMAIL);
  if (email) { el("loginEmail").value = email; el("ingatSaya").checked = true; }
} catch {}

el("btnLihat").addEventListener("click", () => {
  const lihat = el("loginPassword").type === "password";
  el("loginPassword").type = lihat ? "text" : "password";
  el("btnLihat").textContent = lihat ? "Tutup" : "Lihat";
  el("btnLihat").setAttribute("aria-pressed", lihat);
});

function pesanLogin(err) {
  if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(err.code)) return "Username/email atau kata sandi salah.";
  if (/too-many-requests/.test(err.code)) return "Terlalu banyak percobaan. Coba lagi beberapa saat.";
  if (/network-request-failed/.test(err.code)) return "Tidak ada koneksi internet.";
  return "Login gagal: " + err.message;
}

el("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const ingat = el("ingatSaya").checked, email = el("loginEmail").value.trim();
  el("btnMasuk").disabled = true;
  el("loginMsg").textContent = "Memverifikasi akun...";
  try {
    // tidak dicentang: sesi berakhir saat browser/tab ditutup
    await setPersistence(auth, ingat ? browserLocalPersistence : browserSessionPersistence);
    await signInWithEmailAndPassword(auth, keEmail(email), el("loginPassword").value);
    try { ingat ? localStorage.setItem(KUNCI_EMAIL, email) : localStorage.removeItem(KUNCI_EMAIL); } catch {}
    el("loginPassword").value = "";
    el("loginMsg").textContent = "";
  } catch (err) {
    el("loginMsg").textContent = pesanLogin(err);
  }
  el("btnMasuk").disabled = false;
});
el("btnLogout").addEventListener("click", () => { if (confirm("Keluar dari SIGAB?")) signOut(auth); });

function bersihkan() {
  unsubs.forEach((f) => f());
  unsubs = [];
  tunggu.clear();
  tanggalLaporan = ""; arsip = { tanggal: "", data: [] }; pilihanBuka.clear(); urutanDraf.clear(); modeUrut.clear(); bukaKelola.clear(); tabKelola = "sungai"; riwayatPos = ""; riwayatSaring = "semua"; riwayatBatas = 30; rentang = 6; dataGrafik = null;
  sumber.pos.clear(); sumber.laporan.clear(); foto.clear();
  sungai = []; pos = []; laporan = []; petugas = []; profil = null; ingatanKabar = null; revisiBuka = revisiAktif = null; grafikPos = null; hal = "Beranda"; sedangIsi = false;
  if (peta) { peta.remove(); peta = null; }
  el("halaman").innerHTML = "";
  el("laporanForm").reset();
  tutupKamera();
  hapusFoto();
  el("formMsg").textContent = "";
}

function tampilLogin(pesan = "") {
  muat();
  ["halaman", "laporView", "nav", "roleBadge", "btnLogout", "galat"].forEach((i) => el(i).classList.add("hidden"));
  el("loginView").classList.remove("hidden");
  document.body.classList.add("di-login");
  el("subTitle").textContent = "Sistem Informasi Siaga Banjir SDABMBK";
  el("loginMsg").textContent = pesan;
}

onAuthStateChanged(auth, async (u) => {
  bersihkan();
  user = u;
  if (!u) return tampilLogin(el("loginMsg").textContent);
  muat("Memuat data pos…");
  try {
    const snap = await getDoc(doc(db, "users", u.uid));
    if (!snap.exists() || snap.data().aktif === false) {
      el("loginMsg").textContent = "Akun ini belum terdaftar atau sudah dinonaktifkan. Hubungi admin.";
      return signOut(auth);
    }
    profil = snap.data();
  } catch (err) {
    return tampilLogin("Gagal memuat profil: " + err.message);
  }
  el("loginView").classList.add("hidden");
  document.body.classList.remove("di-login");
  ["nav", "roleBadge", "btnLogout", "halaman"].forEach((i) => el(i).classList.remove("hidden"));
  el("roleBadge").textContent = profil.role;
  el("subTitle").textContent = profil.name || u.email;
  mulaiDengar();
  tampil();
  if (!tunggu.size) muat();
});

/* ---------- DATA ---------- */
const isi = (snap) => { const a = []; snap.forEach((d) => a.push({ id: d.id, ...d.data() })); return a; };
function dengar(q, terima) {
  const tanda = {};
  tunggu.add(tanda);
  unsubs.push(onSnapshot(q, (s) => { terima(isi(s)); segarkan(); sudahDatang(tanda); }, (err) => { galat(err); sudahDatang(tanda); }));
}
function gabung(jenis, kunci, baris) {
  sumber[jenis].set(kunci, baris);
  const m = new Map();
  sumber[jenis].forEach((a) => a.forEach((x) => m.set(x.id, x)));
  if (jenis === "pos") pos = [...m.values()].sort((a, b) => String(a.name).localeCompare(b.name));
  else laporan = [...m.values()].sort((a, b) => waktu(b) - waktu(a));
}

function mulaiDengar() {
  dengar(collection(db, "sungai"), (a) => { sungai = a.sort((x, y) => String(x.nama).localeCompare(y.nama)); });
  const L = collection(db, "laporan_banjir"), P = collection(db, "pos_pantau");
  if (admin()) {
    dengar(P, (a) => gabung("pos", "semua", a));
    dengar(query(L, orderBy("createdAt", "desc"), limit(300)), (a) => gabung("laporan", "semua", a));
    dengar(collection(db, "users"), (a) => { petugas = a.filter((u) => !u.dihapus); });
  } else {
    (profil.sungaiIds || []).forEach((sid) => {
      dengar(query(P, where("sungaiId", "==", sid)), (a) => gabung("pos", sid, a));
      dengar(query(L, where("sungaiId", "==", sid), orderBy("createdAt", "desc"), limit(100)), (a) => gabung("laporan", sid, a));
    });
    // penugasan diubah admin: muat ulang agar akses ikut berubah
    const kunci = (p) => JSON.stringify([p?.posIds, p?.sungaiIds, p?.aktif]), awal = kunci(profil);
    unsubs.push(onSnapshot(doc(db, "users", user.uid), (s) => { if (kunci(s.data()) !== awal) location.reload(); }, galat));
    dengar(query(L, where("uid", "==", user.uid), orderBy("createdAt", "desc"), limit(20)), (a) => gabung("laporan", "saya", a));
  }
}

/* ---------- PEMBERITAHUAN (pemantau) ---------- */
const kunciKabar = () => "sigab-kabar-" + user.uid;
let ingatanKabar = null; // { dibaca: [], diberitahu: [], dihapus: [] }, tetap jalan walau penyimpanan browser ditolak
function catatan() {
  if (!ingatanKabar) {
    try { ingatanKabar = JSON.parse(localStorage.getItem(kunciKabar())); } catch {}
    ingatanKabar = { dibaca: [], diberitahu: [], dihapus: [], ...ingatanKabar };
  }
  return ingatanKabar;
}
function catat(jenis, kunci) {
  const c = catatan();
  c[jenis] = [...new Set([...c[jenis], ...kunci])].slice(-300);
  try { localStorage.setItem(kunciKabar(), JSON.stringify(c)); } catch {}
}
const diverifikasi = (r) => r.verifiedAt?.toMillis?.() || waktu(r);
const SEMINGGU = 7 * 86400000;
const namaPos = (r) => r.posName || cari(r.posId)?.name || r.posId;

// hasil verifikasi laporan milik sendiri
function kabarVerifikasi(sejak) {
  return laporan.filter((r) => r.uid === user.uid && (r.statusVerifikasi === "approved" || r.statusVerifikasi === "revision") && diverifikasi(r) >= sejak)
    .map((r) => {
      const revisi = r.statusVerifikasi === "revision";
      return {
        kunci: r.id + ":" + r.statusVerifikasi, tag: r.id, saat: diverifikasi(r), tingkat: 0, gaya: revisi ? "revisi" : "diterima",
        judul: revisi ? "Laporan perlu direvisi" : "Laporan diterima",
        teks: [`${namaPos(r)}, ${r.tma} cm (${tgl(waktu(r))})`], ulang: revisi ? r.posId : null,
        catatan: revisi ? r.revisiCatatan || "" : ""
      };
    });
}
// kabar dari pos di hulu: satu baris per pos, hanya Siaga ke atas, kembali Aman, atau koreksi
function kabarHulu(sejak) {
  const perPos = new Map();
  posSaya().forEach((saya) => diHulu(pos, saya.id).forEach((h) => {
    if (!perPos.has(h.p.id)) perPos.set(h.p.id, { p: h.p, tujuan: [] });
    perPos.get(h.p.id).tujuan.push({ ...h, saya });
  }));
  return [...perPos.values()].map(({ p, tujuan }) => {
    const data = dataPos(laporan, p.id);
    const i = data.findIndex((r) => tingkat(p, r.tma) > 0);
    const x = i === 0 ? data[0] : i > 0 ? data[i - 1] : null; // i > 0: laporan Aman pertama sesudah bahaya
    // laporan bahaya yang diminta revisi dan belum ada penggantinya
    const koreksi = laporan.filter((r) => r.posId === p.id && r.statusVerifikasi === "revision" && tingkat(p, r.tma) > 0 && waktu(r) >= sejak && waktu(r) > (data[0] ? waktu(data[0]) : 0))
      .sort((a, b) => waktu(b) - waktu(a))[0];
    const level = x ? tingkat(p, x.tma) : 0;
    const catatanKoreksi = koreksi ? `Laporan ${calcStatus(koreksi.tma, p)} ${koreksi.tma} cm (${tgl(waktu(koreksi))}) diminta revisi oleh admin.` : "";
    if (koreksi && !level) return {
      kunci: koreksi.id + ":koreksi", tag: "hulu-" + p.id, saat: diverifikasi(koreksi), tingkat: tingkat(p, koreksi.tma), gaya: "tk1",
      judul: `Koreksi laporan ${p.name}`, teks: [catatanKoreksi, "Kondisi sekarang belum pasti, cek pos tersebut."], hulu: true
    };
    if (!x || waktu(x) < sejak || x.uid === user.uid) return null;
    const cek = x.statusVerifikasi === "approved" ? "sudah diverifikasi" : "belum diverifikasi";
    const dasar = { kunci: x.id + ":hulu" + (koreksi ? ":" + koreksi.id : ""), tag: "hulu-" + p.id, saat: waktu(x), tingkat: level, hulu: true };
    if (!level) return { ...dasar, gaya: "diterima", judul: `${p.name} kembali Aman · ${x.tma} cm`, teks: [`Dilaporkan ${tgl(waktu(x))} · ${cek}`] };
    const tiba = tujuan.map((h) => h.tahu ? `Perkiraan tiba di ${h.saya.name}: ${jam(waktu(x) + h.min * 60000)}–${jam(waktu(x) + h.maks * 60000)}` : `Waktu tiba di ${h.saya.name} belum diketahui`);
    const lama = tujuan.every((h) => dataLama({ x: { waktu: waktu(x) }, tiba: h.tahu ? [0, waktu(x) + h.maks * 60000] : null }));
    return {
      ...dasar, gaya: "tk" + level, lama, judul: `${NAMA[level]} di ${p.name} · ${x.tma} cm`,
      teks: [...(lama ? ["Data lama, kondisi sekarang belum diketahui. Segera cek."] : tiba), catatanKoreksi, `Dilaporkan ${tgl(waktu(x))} · ${cek}`].filter(Boolean)
    };
  }).filter(Boolean);
}
function semuaKabar() {
  if (!profil || admin()) return [];
  const sejak = Date.now() - SEMINGGU, dihapus = new Set(catatan().dihapus);
  return [...kabarHulu(sejak), ...kabarVerifikasi(sejak)].filter((k) => !dihapus.has(k.kunci))
    .sort((a, b) => (a.lama ? 0 : a.tingkat) === (b.lama ? 0 : b.tingkat) ? b.saat - a.saat : (b.lama ? 0 : b.tingkat) - (a.lama ? 0 : a.tingkat));
}
function kabarBaru() {
  if (!profil || admin()) return [];
  const dibaca = new Set(catatan().dibaca);
  return semuaKabar().filter((k) => !dibaca.has(k.kunci));
}
// pintasan di Beranda, hanya muncul bila ada yang belum dibaca
function pintasanKabar() {
  const baru = kabarBaru();
  if (!baru.length) return "";
  const bahaya = baru.filter((k) => k.hulu && k.tingkat).length, revisi = baru.filter((k) => k.ulang).length;
  const ket = bahaya ? `${bahaya} peringatan dari hulu` : revisi ? `${revisi} laporan perlu direvisi` : "Ada kabar untuk Anda";
  return `<button type="button" class="card pintasan" data-hal="Notif"><span class="kabar-ikon">${gambarIkon(IKON_MENU.Notif, 20)}</span>
    <span><b>${baru.length} pemberitahuan baru</b><small class="${bahaya || revisi ? "perlu" : ""}">${ket}</small></span><span aria-hidden="true">›</span></button>`;
}
function kartuKabar(k, baru) {
  const kunci = esc(k.kunci), ikon = k.gaya === "diterima" ? IKON.cek : IKON.bahaya;
  const tombol = (k.ulang ? `<button type="button" class="btn-ok" data-lapor="${esc(k.ulang)}" data-catatan="${esc(k.catatan)}" data-baca="${kunci}">Kirim ulang</button>` : "") +
    (baru ? `<button type="button" class="btn-ghost" data-baca="${kunci}">Tandai dibaca</button>` : "");
  return `<div class="card kabar ${k.gaya}${baru ? " baru" : ""}"><span class="kabar-ikon">${gambarIkon(ikon, 20)}</span>
    <div class="isi"><b>${esc(k.judul)}</b>${k.teks.map((t) => `<div class="muted">${esc(t)}</div>`).join("")}${k.catatan ? kotakRevisi(k.catatan) : ""}${tombol ? `<div class="actions">${tombol}</div>` : ""}</div></div>`;
}
function halamanNotif() {
  const semua = semuaKabar(), baru = kabarBaru(), belum = new Set(baru.map((k) => k.kunci));
  const lama = semua.filter((k) => !belum.has(k.kunci));
  const minta = "Notification" in window && Notification.permission === "default"
    ? '<button type="button" class="btn-ghost btn-lebar" data-izin="1">Aktifkan notifikasi di perangkat ini</button>' : "";
  const bagianKabar = (judul, daftar, b) => (daftar.length ? `<h2 class="judul">${judul}</h2>${daftar.map((k) => kartuKabar(k, b)).join("")}` : "");
  return `<div class="beranda"><div class="card kepala-kabar"><h2>Pemberitahuan</h2><div class="actions">${baru.length ? '<button type="button" class="btn-ghost" data-baca-semua="1">Tandai semua dibaca</button>' : ""}${semua.length ? '<button type="button" class="btn-hapus" data-bersihkan="1">Bersihkan</button>' : ""}</div></div>
    ${bagianKabar("Baru", baru, true)}${bagianKabar("Sudah dibaca", lama, false)}
    ${semua.length ? "" : '<div class="card tenang">Tidak ada pemberitahuan. Ini bukan jaminan aman.</div>'}${minta}</div>`;
}
// angka kecil di menu Notif dan notifikasi perangkat (sekali per kabar)
function beritahu() {
  const baru = kabarBaru(), tombol = document.querySelector('#nav [data-hal="Notif"]');
  if (tombol) tombol.dataset.jumlah = baru.length || "";
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const sudah = new Set(catatan().diberitahu);
  baru.filter((k) => !k.lama && !sudah.has(k.kunci)).forEach((k) => {
    const opsi = { body: [...k.teks, k.catatan].filter(Boolean).join("\n"), icon: "./icon-192.png", tag: k.tag, renotify: true };
    catat("diberitahu", [k.kunci]);
    // Android hanya mengizinkan notifikasi lewat service worker
    navigator.serviceWorker?.getRegistration().then((reg) => (reg ? reg.showNotification(k.judul, opsi) : new Notification(k.judul, opsi))).catch(console.error);
  });
}

/* ---------- TAMPILAN ---------- */
const IKON_MENU = {
  Beranda: "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10",
  Grafik: "M4 4v16h16M7 15l4-5 3 3 5-7",
  Lapor: "M4 8h3l2-3h6l2 3h3v11H4ZM12 10v6M9 13h6",
  Peta: "M9 4L3 6v14l6-2 6 2 6-2V4l-6 2ZM9 4v14M15 6v14",
  Laporan: "M6 3h8l4 4v14H6ZM14 3v4h4M9 13h6M9 17h6",
  Notif: "M6 16V11a6 6 0 0 1 12 0v5l2 2H4ZM10 21h4",
  Riwayat: "M4 12a8 8 0 1 0 2.3-5.6L4 9M4 4v5h5M12 8v4l3 2",
  Kelola: "M4 7h10M18 7h2M4 17h4M12 17h8M16 4v6M10 14v6"
};

function pil(p, tma) {
  return tma == null ? '<span class="pill KOSONG">Belum ada data</span>' : `<span class="pill ${calcStatus(tma, p)}">${calcStatus(tma, p)}</span>`;
}
const menitLalu = (x) => Math.max(0, Math.round((Date.now() - x.waktu) / 60000));
const basi = (p, x) => menitLalu(x) > (tingkat(p, x.tma) ? 15 : 60);
function umur(p, x) {
  if (!x) return "";
  const m = menitLalu(x), telat = basi(p, x);
  return `<span class="${telat ? "telat" : "muted"}">${tgl(x.waktu)}, ${m} menit lalu${telat ? " · laporan terlambat" : ""}${x.oleh ? " · " + esc(x.oleh) : ""}${x.cek ? "" : " · belum diverifikasi"}</span>`;
}
function teksAwas(h) {
  if (dataLama(h)) return `🕓 <b>DATA LAMA</b> · <b>${esc(h.p.name)}</b> terakhir dilaporkan ${calcStatus(h.x.tma, h.p)}, ${h.x.tma} cm pada ${tgl(h.x.waktu)}${h.x.cek ? "" : " (belum diverifikasi)"}. Kondisi sekarang <b>belum diketahui</b>, segera cek ke pos tersebut.`;
  const eta = !h.tiba ? "Waktu tiba <b>belum diketahui</b>, bersiap dari sekarang."
    : Date.now() > h.tiba[1] ? "Perkiraan waktu tiba sudah lewat, tetap waspada."
    : `Perkiraan tiba ${jam(h.tiba[0])}–${jam(h.tiba[1])}${h.uji ? " (perkiraan awal, belum teruji)" : ""}.`;
  return `⚠️ <b>${esc(h.p.name)}</b> ${calcStatus(h.x.tma, h.p)}, ${h.x.tma} cm, ${tren(h.x)} (${tgl(h.x.waktu)}${h.x.cek ? "" : ", belum diverifikasi"}). ${eta}`;
}
function papan(p, x) {
  const t = x?.tma ?? 0, maks = Math.max(250, Math.ceil(t / 50) * 50);
  let g = "";
  for (let c = 0; c <= maks; c += 25) {
    const v = 120 - (c / maks) * 115;
    g += `<path d="M26 ${v}h${c % 50 ? 7 : 12}" stroke="#211a45"/>` + (c % 50 || maks > 500 && c % 100 ? "" : `<text x="1" y="${v + 3}" font-size="8">${c}</text>`);
  }
  let w = "M-20 0";
  for (let i = 0; i < 6; i++) w += "q5 -4 10 0t10 0";
  return `<svg class="papan" viewBox="0 0 62 125" role="img" aria-label="Papan duga ${t} cm"><rect x="24" y="3" width="18" height="118" fill="#fff6cf" stroke="#3a2394"/>${g}${x ? `<g class="naik"><g transform="translate(0 ${120 - (t / maks) * 115})" opacity=".55"><path class="ombak" d="${w}V130H-20Z" fill="#0f8fcf"/></g></g>` : ""}</svg>`;
}
const kelas = (p, x) => (x ? calcStatus(x.tma, p) : "KOSONG");
function kartu(p) {
  const x = terkini(laporan, p);
  return `<div class="card pos-saya s-${kelas(p, x)}">${papan(p, x)}<div class="isi"><h3>${esc(p.name)}</h3>
    <div class="angka">${x ? `<b>${x.tma}</b><span>cm</span>` : ""}${pil(p, x?.tma)}<span class="muted">${x ? tren(x) : ""}</span></div>${umur(p, x)}
    <div class="actions"><button class="btn-lapor" data-lapor="${p.id}">Lapor kondisi</button></div></div></div>`;
}
function aliran(daftar) {
  if (!daftar.length) return "";
  const saya = new Set(posSaya().map((p) => p.id));
  // urutkan dari hulu: makin banyak pos di hulunya, makin ke hilir
  return '<div class="card alur">' + [...daftar].sort((a, b) => diHulu(pos, a.id).length - diHulu(pos, b.id).length).map((p) => {
    const x = terkini(laporan, p), n = cari(p.hilirId);
    return `<div class="titik s-${kelas(p, x)}"><div class="kepala"><h3>${esc(p.name)} ${!admin() && saya.has(p.id) ? '<span class="tanda">Pos Anda</span>' : ""}</h3>${x ? `<b class="tinggi">${x.tma}<small> cm</small></b>` : ""}</div>
      <div>${pil(p, x?.tma)} <span class="muted">${x ? tren(x) : ""}</span></div>${umur(p, x)}` +
      (n ? `<div class="tempuh">↓ ke ${esc(n.name)}: ${p.tempuhMin > 0 ? `${p.tempuhMin}–${p.tempuhMaks} menit` : "waktu tempuh belum diketahui"}</div>` : "") + "</div>";
  }).join("") + "</div>";
}

const JAM_DATA_LAMA = 6; // laporan lebih tua dari ini dianggap data lama
// kartu ringkasan paling atas: status tertinggi + angka penting
function ringkasan(daftar, hulu, angka) {
  const data = daftar.map((p) => ({ p, x: terkini(laporan, p) }));
  const semua = [...data.filter((d) => d.x), ...hulu];
  // data lama tidak menentukan judul, tetapi status tingginya tetap ditampilkan
  const batasBaru = Date.now() - JAM_DATA_LAMA * 3600000;
  const usang = (d) => ("tiba" in d ? dataLama(d) : d.x.waktu < batasBaru); // "tiba" hanya ada pada peringatan hulu
  const masihBaru = semua.filter((d) => !usang(d));
  const posBaru = new Set(masihBaru.map((d) => d.p.id));
  const lawas = [...new Map(semua.filter((d) => !posBaru.has(d.p.id)).map((d) => [d.p.id, d])).values()];
  const tertinggi = (daftar) => Math.max(0, ...daftar.map((d) => tingkat(d.p, d.x.tma)));
  const level = tertinggi(masihBaru), levelLama = tertinggi(lawas);
  const puncak = masihBaru.find((d) => tingkat(d.p, d.x.tma) === level);
  const tinggiLama = lawas.filter((d) => levelLama && tingkat(d.p, d.x.tma) === levelLama);
  const rinci = tinggiLama.map((d) => `${esc(d.p.name)}, ${esc(d.x.tma)} cm, ${tgl(d.x.waktu)}`).join(" · ");
  // "Aman" hanya boleh tampil bila semua pos punya laporan yang masih baru
  const lengkap = data.length && data.every((d) => d.x && !basi(d.p, d.x));
  const takPasti = !level && levelLama > 0;
  const status = level ? calcStatus(puncak.x.tma, puncak.p) : lengkap && !takPasti ? "AMAN" : "KOSONG";
  const judul = takPasti ? "BELUM DIKETAHUI" : status === "KOSONG" ? "BELUM LENGKAP" : status;
  const ket = level ? (lengkap ? "Ada pos di atas batas normal." : "Ada pos di atas batas normal, sebagian data belum baru.")
    : takPasti ? `Terakhir ${NAMA[levelLama]} di ${rinci}.`
    : lengkap ? "Semua laporan terakhir di bawah batas Siaga." : "Ada pos tanpa laporan terbaru.";
  const catatanLama = takPasti ? '<p class="hero-lama">Segera cek kondisi di pos tersebut.</p>'
    : !levelLama ? ""
    : levelLama > level ? `<p class="hero-lama kuat"><b>${tinggiLama.length} pos terakhir ${NAMA[levelLama]}, belum terkonfirmasi</b>${rinci}. Segera cek.</p>`
    : `<p class="hero-lama">Data lama (${NAMA[levelLama]}): ${rinci}.</p>`;
  const kini = new Date(), j = kini.getHours();
  const salam = j < 11 ? "Selamat pagi" : j < 15 ? "Selamat siang" : j < 18 ? "Selamat sore" : "Selamat malam";
  return `<section class="hero s-${status}${takPasti ? " takpasti" : ""}">
    <div class="hero-atas"><span>${salam}</span><span>${kini.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long" })}</span></div>
    <span class="hero-label">Status tertinggi saat ini</span><strong>${judul}</strong>${level && levelLama > level ? catatanLama : ""}<p>${ket}</p>${level && levelLama > level ? "" : catatanLama}
    <div class="hero-angka">${angka.map(([n, v]) => `<div><b>${v}</b><span>${n}</span></div>`).join("")}</div></section>`;
}

// admin: keterangan revisi yang sedang diketik
let revisiBuka = null, revisiDraf = "";
// pemantau: keterangan yang ditampilkan di form saat mengirim ulang
let revisiAktif = null;
function tampilRevisi() {
  const cocok = revisiAktif && hal === "Lapor" && el("posSelect").value === revisiAktif.posId;
  el("revisiInfo").classList.toggle("hidden", !cocok);
  el("revisiTeks").textContent = cocok ? revisiAktif.teks : "";
}
const kotakRevisi = (teks) => `<div class="ket-revisi"><small>Keterangan admin</small>${esc(teks)}</div>`;
function formRevisi(r) {
  return `<div class="isi-revisi"><label for="isiRevisi">Apa yang harus direvisi?</label>
    <textarea id="isiRevisi" rows="3" maxlength="300" placeholder="Tulis yang perlu diperbaiki pemantau">${esc(revisiDraf)}</textarea>
    <small id="galatRevisi" class="telat" aria-live="polite"></small>
    <div class="actions"><button type="button" class="btn-ghost" data-batal-revisi="1">Batal</button><button type="button" class="btn-warn" data-kirim-revisi="${r.id}">Kirim revisi</button></div></div>`;
}
function itemLaporan(r, aksi) {
  const p = cari(r.posId);
  const gambar = r.photoDataUrl || foto.get(r.id);
  return `<div class="card"><b>${esc(r.posName || p?.name || r.posId)}</b> · ${esc(r.tma)} cm ${pil(p, r.tma)}<br>
    <span class="muted">${tgl(waktu(r))} · ${esc(r.reporterName)} · ${esc(r.condition || "-")} · hujan ${esc(r.rain || 0)} mm · ${r.statusVerifikasi === "approved" ? "disetujui" : r.statusVerifikasi === "revision" ? "diminta revisi" : "menunggu verifikasi"}</span>
    ${r.note ? `<div>📝 ${esc(r.note)}</div>` : ""}${r.statusVerifikasi === "revision" && r.revisiCatatan ? kotakRevisi(r.revisiCatatan) : ""}${gambar ? `<img class="foto" src="${esc(gambar)}" alt="Foto lapangan">` : ""}
    <div class="actions">${!gambar && r.adaFoto ? `<button class="btn-ghost" data-foto="${r.id}">Lihat foto</button>` : ""}
    ${aksi && revisiBuka !== r.id ? `<button class="btn-ok" data-act="approved" data-id="${r.id}">Setujui</button><button class="btn-warn" data-buka-revisi="${r.id}">Revisi</button>` : ""}</div>${aksi && revisiBuka === r.id ? formRevisi(r) : ""}</div>`;
}

const halaman = {
  Beranda() {
    const saya = posSaya();
    const hulu = saya.flatMap((p) => peringatan(pos, laporan, p.id).map((h) => ({ ...h, untuk: p })));
    const awas = hulu.map((h) => `<div class="card awas-box"><span class="muted">Untuk ${esc(h.untuk.name)}</span><br>${teksAwas(h)}</div>`).join("");
    if (admin()) return berandaAdmin();
    const siaga = saya.filter((p) => { const x = terkini(laporan, p); return x && tingkat(p, x.tma); }).length;
    const judul = (t, n) => `<h2 class="judul">${t}${n ? `<span class="hitung">${n}</span>` : ""}</h2>`;
    const angka = [["Pos saya", saya.length], ["Pos saya siaga+", siaga], ["Peringatan hulu", hulu.length]];
    const peringatanHulu = judul("Peringatan dari hulu", hulu.length) + (awas || '<div class="card tenang">Tidak ada peringatan dari pos hulu. Ini bukan jaminan aman: hujan lokal tetap bisa menaikkan air.</div>');
    const milik = judul("Pos saya") + (saya.map(kartu).join("") || '<div class="card">Belum ada pos yang ditugaskan. Hubungi admin.</div>');
    return `<div class="beranda">${ringkasan(saya, hulu, angka)}${pintasanKabar()}${peringatanHulu}${milik}
      ${sungaiTerlihat().map((s) => judul(`${esc(s.nama)} <em>hulu ke hilir</em>`) + (aliran(terlihat().filter((p) => p.sungaiId === s.id)) || '<div class="card tenang">Belum ada pos.</div>')).join("")}</div>`;
  },
  Grafik: () => halamanGrafik(),
  Notif: () => halamanNotif(),
  Laporan: () => halamanLaporan(),
  Peta() {
    const tanpa = terlihat().filter((p) => p.lat == null).length;
    return `<div class="card"><div id="map">Peta memerlukan koneksi internet.</div>${tanpa ? `<p class="muted">${tanpa} pos belum punya koordinat.</p>` : ""}</div>`;
  },
  Riwayat: () => halamanRiwayat(),
  Kelola: () => halamanKelola()
};

function tampil(tujuan = hal) {
  if ((tujuan === "Kelola" && !admin()) || (["Lapor", "Grafik", "Notif"].includes(tujuan) && admin()) || (["Laporan", "Peta"].includes(tujuan) && !admin())) tujuan = "Beranda";
  hal = tujuan; sedangIsi = false;
  const menu = admin() ? ["Beranda", "Laporan", "Peta", "Riwayat", "Kelola"] : ["Beranda", "Grafik", "Lapor", "Notif", "Riwayat"];
  el("nav").innerHTML = menu.map((k) => `<button type="button" data-hal="${k}" class="${k === hal ? "on" : ""}${k === "Lapor" ? " tengah" : ""}" ${k === hal ? 'aria-current="page"' : ""}><b>${gambarIkon(IKON_MENU[k])}</b>${k}</button>`).join("");
  beritahu();
  el("laporView").classList.toggle("hidden", hal !== "Lapor");
  if (peta) { peta.remove(); peta = null; }
  el("halaman").innerHTML = hal === "Lapor" ? "" : halaman[hal]();
  isiPilihanPos();
  tampilRevisi();
  if (hal === "Laporan") muatArsip();
  if (hal === "Peta" && window.L) gambarPeta();
}
// data baru masuk: jangan menimpa formulir yang sedang diisi
function segarkan() {
  if (!profil) return;
  isiPilihanPos();
  beritahu();
  if (hal === "Lapor" || (hal === "Kelola" && sedangIsi) || ["tglLaporan", "riwPos", "isiRevisi"].includes(document.activeElement?.id)) return;
  tampil();
}
// umur laporan dan status "terlambat" berubah walau tidak ada data baru
const perbaruiWaktu = () => { if (!document.hidden && (hal === "Beranda" || hal === "Grafik")) segarkan(); };
setInterval(perbaruiWaktu, 60000);
document.addEventListener("visibilitychange", perbaruiWaktu);
function isiPilihanPos() {
  const s = el("posSelect"), lama = s.value;
  s.innerHTML = admin() ? "" : posSaya().map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("");
  if ([...s.options].some((o) => o.value === lama)) s.value = lama;
}
function gambarPeta() {
  const a = terlihat().filter((p) => p.lat != null && p.lng != null);
  el("map").textContent = "";
  peta = L.map("map").setView(a[0] ? [a[0].lat, a[0].lng] : [-2.5, 118], a[0] ? 11 : 4);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap" }).addTo(peta);
  a.forEach((p) => {
    const x = terkini(laporan, p);
    L.circleMarker([p.lat, p.lng], { radius: 10, fillOpacity: 0.85, color: x ? ["#1a8f45", "#c9a200", "#d9480f", "#b42318"][tingkat(p, x.tma)] : "#777" })
      .bindPopup(esc(p.name) + (x ? `: ${x.tma} cm` : "")).addTo(peta);
  });
}

/* ---------- GRAFIK GABUNGAN PER DAS ---------- */
const WARNA_GARIS = ["#1f5fd6", "#0b8f7f", "#9b36ad", "#8a5a00", "#c2185b", "#455a64"];
const CORAK = ["", "", "", "8 4", "2 4", "12 4 2 4"];
let rentang = 6, dataGrafik = null;

// garis halus yang tidak melampaui titik asli (monoton)
function halus(p) {
  if (p.length < 2) return "";
  const d = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0] || 1));
  const m = p.map((_, i) => (i === 0 ? d[0] : i === p.length - 1 ? d[i - 1] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  return `M${p[0][0]} ${p[0][1]}` + p.slice(1).map((q, i) => {
    const h = (q[0] - p[i][0]) / 3;
    return `C${p[i][0] + h} ${p[i][1] + m[i] * h} ${q[0] - h} ${q[1] - m[i + 1] * h} ${q[0]} ${q[1]}`;
  }).join("");
}
function laju(p) {
  const [a, b] = dataPos(laporan, p.id).filter((r) => r.statusVerifikasi !== "revision");
  const selisih = a && b ? (waktu(a) - waktu(b)) / 3600000 : 0;
  if (selisih < 1 / 12 || selisih > 6) return "";
  const v = Math.round((a.tma - b.tma) / selisih);
  return v ? `${v > 0 ? "▲ +" : "▼ "}${v} cm/jam` : "● tetap";
}
function halamanGrafik() {
  const boleh = new Set(terlihat().map((p) => p.id));
  const grup = kelompokDas().map((g) => ({ ...g, daftar: g.daftar.filter((p) => boleh.has(p.id)) })).filter((g) => g.daftar.length);
  if (!grup.length) return '<div class="card">Belum ada pos.</div>';
  const g = grup.find((x) => x.daftar.some((p) => p.id === grafikPos)) || grup.find((x) => posSaya().some((p) => x.daftar.includes(p))) || grup[0];
  const pilih = g.daftar.find((p) => p.id === grafikPos) || g.daftar[0];
  grafikPos = pilih.id;
  const kini = Date.now(), awal = kini - rentang * 3600000;
  const seri = g.daftar.map((p, i) => ({
    p, warna: WARNA_GARIS[i % WARNA_GARIS.length], corak: CORAK[i % CORAK.length],
    data: dataPos(laporan, p.id).filter((r) => r.statusVerifikasi !== "revision" && waktu(r) >= awal && waktu(r) <= kini + 60000).sort((a, b) => waktu(a) - waktu(b))
  }));

  const tabDas = `<div class="pilih-das">${grup.map((x) => `<button type="button" data-grafik="${x.daftar[0].id}" class="${x === g ? "on" : ""}" aria-pressed="${x === g}">${esc(x.nama)}</button>`).join("")}</div>`;
  const kartuPos = `<div class="kartu-pos">${seri.map((s, i) => {
    const x = terkini(laporan, s.p);
    return `<button type="button" data-grafik="${s.p.id}" class="${s.p === pilih ? "on" : ""}" style="--w:${s.warna}" aria-pressed="${s.p === pilih}"><span>${i + 1} · ${esc(s.p.name)}</span><b>${x ? x.tma : "-"}<small> cm</small></b>${pil(s.p, x?.tma)}<small>${x ? laju(s.p) || tren(x) : ""}</small>${x && basi(s.p, x) ? `<small class="telat">terlambat · ${jam(x.waktu)}</small>` : ""}</button>`;
  }).join("")}</div>`;

  const samaBatas = g.daftar.every((p) => String(batas(p)) === String(batas(pilih)));
  const bts = batas(pilih);
  const W = 342, H = 300, ki = 30, ka = 298, atas = 12, bw = 268;
  const tertinggi = Math.max(0, ...seri.flatMap((s) => s.data.map((r) => Number(r.tma))));
  const maks = Math.ceil(Math.max(bts[2] * 1.1, tertinggi * 1.08) / 50) * 50;
  const X = (t) => +(ki + ((t - awal) / (kini - awal)) * (ka - ki)).toFixed(1), Y = (v) => +(bw - (v / maks) * (bw - atas)).toFixed(1);

  let latar = [[0, bts[0], "#e9f7ee", NAMA[0]], [bts[0], bts[1], "#fff7d6", NAMA[1]], [bts[1], bts[2], "#ffe9da", NAMA[2]], [bts[2], maks, "#ffe0e0", NAMA[3]]]
    .map(([a, z, c, n]) => `<rect x="${ki}" y="${Y(z)}" width="${ka - ki}" height="${Y(a) - Y(z)}" fill="${c}"/><text x="${ki + 5}" y="${Y(z) + 11}" class="zona">${n}</text>`).join("");
  const langkah = maks > 600 ? 200 : maks > 300 ? 100 : 50;
  for (let v = 0; v <= maks; v += langkah) latar += `<text x="${ki - 5}" y="${Y(v) + 3}" text-anchor="end">${v}</text>`;
  for (let k = 0; k <= 3; k++) { const t = awal + ((kini - awal) * k) / 3; latar += `<text x="${X(t)}" y="${bw + 17}" text-anchor="${k === 0 ? "start" : k === 3 ? "end" : "middle"}">${jam(t)}</text>`; }

  const garis = seri.map((s) => {
    const titik = s.data.map((r) => [X(waktu(r)), Y(r.tma)]), tebal = s.p === pilih;
    return `<path d="${halus(titik)}" fill="none" stroke="${s.warna}" stroke-width="${tebal ? 3.5 : 2.2}" stroke-dasharray="${s.corak}" stroke-linecap="round"/>` +
      titik.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${tebal ? 3.5 : 2.8}" fill="#fff" stroke="${s.warna}" stroke-width="2"/>`).join("");
  }).join("");
  // label angka terakhir di tepi kanan, digeser agar tidak bertumpuk
  const label = seri.filter((s) => s.data.length).map((s) => ({ s, v: s.data.at(-1).tma, y: Y(s.data.at(-1).tma) })).sort((a, b) => a.y - b.y);
  label.forEach((l, i) => { if (i) l.y = Math.max(l.y, label[i - 1].y + 21); });
  for (let i = label.length - 1, dasar = bw; i >= 0; i--) { label[i].y = Math.min(label[i].y, dasar); dasar = label[i].y - 21; }
  const ujung = label.map((l) => `<rect x="${ka + 8}" y="${l.y - 10}" width="34" height="20" rx="10" fill="${l.s.warna}"/><text x="${ka + 25}" y="${l.y + 4}" text-anchor="middle" class="ujung">${l.v}</text>`).join("");

  const adaData = seri.some((s) => s.data.length);
  dataGrafik = { seri, X, Y, ki, ka, atas, bw, W };

  // tabel: laporan terakhir tiap pos dalam setiap jam
  const jamBulat = (t) => new Date(t).setMinutes(0, 0, 0);
  const semuaJam = [...new Set(seri.flatMap((s) => s.data.map((r) => jamBulat(waktu(r)))))].sort((a, b) => b - a);
  const tabel = `<div class="card tabel-jam"><h2>Data per jam</h2><div class="gulir"><table><tr><th>Jam</th>${seri.map((s) => `<th style="color:${s.warna}">${esc(s.p.name)}</th>`).join("")}</tr>${semuaJam.map((h) => `<tr><td>${jam(h)}</td>${seri.map((s) => `<td>${s.data.filter((r) => jamBulat(waktu(r)) === h).at(-1)?.tma ?? "-"}</td>`).join("")}</tr>`).join("")}</table></div></div>`;

  return `<div class="beranda grafik-das">${tabDas}${kartuPos}
    <div class="card"><div class="kepala-grafik"><h2>Tinggi muka air (cm)</h2><div class="rentang">${[6, 12, 24].map((n) => `<button type="button" data-rentang="${n}" class="${n === rentang ? "on" : ""}" aria-pressed="${n === rentang}">${n}j</button>`).join("")}</div></div>
    ${adaData ? `<div id="baca" class="baca" aria-live="polite">Sentuh atau geser grafik untuk membaca angka.</div>
    <svg id="grafikDas" class="grafik" viewBox="0 0 ${W} ${H - 10}" width="100%" role="img" aria-label="Grafik tinggi muka air ${esc(g.nama)}">${latar}${garis}<path id="kursor" d="" stroke="#211a45" stroke-dasharray="3 3"/>${ujung}</svg>
    <p class="muted">${samaBatas ? "Zona warna berlaku untuk semua pos." : `Zona warna mengikuti batas ${esc(pilih.name)}. Ketuk kartu pos lain untuk melihat batasnya.`}</p>` : `<p class="muted">Tidak ada laporan dalam ${rentang} jam terakhir.</p>`}</div>
    ${adaData ? tabel : ""}</div>`;
}
// geser jari / kursor: tampilkan angka semua pos pada waktu yang sama
function bacaGrafik(e) {
  const svg = e.target.closest?.("#grafikDas");
  if (!svg || !dataGrafik) return;
  const { seri, X, ki, ka, atas, bw, W } = dataGrafik;
  const kotak = svg.getBoundingClientRect(), x = ((e.clientX - kotak.left) / kotak.width) * W;
  const waktuAda = seri.flatMap((s) => s.data.map((r) => waktu(r)));
  const t = waktuAda.reduce((a, b) => (Math.abs(X(b) - x) < Math.abs(X(a) - x) ? b : a));
  el("kursor").setAttribute("d", `M${Math.min(ka, Math.max(ki, X(t)))} ${atas}V${bw}`);
  el("baca").innerHTML = `<strong>${jam(t)}</strong>` + seri.map((s) => {
    // angka hanya dipakai bila laporannya tidak lebih tua dari 1 jam pada waktu itu
    const r = s.data.filter((d) => waktu(d) <= t).at(-1);
    return `<span><i style="background:${s.warna}"></i>${esc(s.p.name)} <b>${r && t - waktu(r) <= 3600000 ? r.tma : "-"}</b></span>`;
  }).join("");
}
["pointerdown", "pointermove"].forEach((n) => document.addEventListener(n, bacaGrafik));

/* ---------- LAPORAN ---------- */
// Lokasi diminta saat foto dipilih. Gagal atau ditolak = null, laporan tetap bisa dikirim.
let janjiLokasi = null, nomorPratinjau = 0;
function ambilLokasi() {
  if (!navigator.geolocation) return Promise.resolve(null);
  return new Promise((selesai) => {
    setTimeout(() => selesai(null), 12000);
    navigator.geolocation.getCurrentPosition(
      (g) => selesai({ lat: g.coords.latitude, lng: g.coords.longitude, tinggi: g.coords.altitude, akurasi: Math.round(g.coords.accuracy) }),
      () => selesai(null),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  });
}

// Isi cap foto ala NoteCam
function barisCap(p, file, lokasi, teksKosong = "tidak tersedia") {
  const tma = el("inpTma").value, catatan = el("inpNote").value.trim();
  const diambil = file.lastModified || Date.now();
  const d = new Date(diambil), dua = (n) => String(n).padStart(2, "0");
  const waktuTeks = `${dua(d.getDate())}-${dua(d.getMonth() + 1)}-${d.getFullYear()} ${dua(d.getHours())}:${dua(d.getMinutes())}`;
  const meter = (v) => (v == null ? "-" : v.toFixed(1) + "m");
  return [
    "Latitude: " + (lokasi ? lokasi.lat.toFixed(6) : teksKosong),
    "Longitude: " + (lokasi ? lokasi.lng.toFixed(6) : teksKosong),
    "Elevation: " + meter(lokasi?.tinggi),
    "Accuracy: " + meter(lokasi?.akurasi),
    "Time: " + waktuTeks + (Date.now() - diambil > 10 * 60000 ? " (FOTO LAMA)" : ""),
    "Note: " + [p?.name, tma === "" ? "" : `TMA ${tma} cm`, catatan].filter(Boolean).join(" - ")
  ];
}

// potong teks panjang agar tidak keluar dari foto
function lipat(ctx, teks, lebar) {
  const hasil = [""];
  teks.split(/\s+/).forEach((kata) => {
    const coba = hasil.at(-1) ? hasil.at(-1) + " " + kata : kata;
    if (ctx.measureText(coba).width <= lebar) { hasil[hasil.length - 1] = coba; return; }
    if (hasil.at(-1)) hasil.push("");
    for (const huruf of kata) {
      if (ctx.measureText(hasil.at(-1) + huruf).width > lebar) hasil.push("");
      hasil[hasil.length - 1] += huruf;
    }
  });
  return hasil;
}

// Beri cap, lalu kompres agar muat di dokumen Firestore (tanpa Storage)
async function buatFoto(file, baris) {
  const bitmap = await createImageBitmap(file);
  const skala = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * skala));
  canvas.height = Math.max(1, Math.round(bitmap.height * skala));
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  // kotak putih transparan di kiri bawah, teks hitam
  const huruf = Math.max(10, Math.round(Math.max(canvas.width, canvas.height) / 44));
  const jarak = Math.round(huruf * 1.25), isi = Math.round(huruf * 0.35), tepi = Math.round(huruf * 0.3);
  ctx.font = `${huruf}px "IBM Plex Sans", Arial, sans-serif`;
  const semua = baris.flatMap((teks) => lipat(ctx, teks, canvas.width * 0.85));
  const lebar = Math.max(...semua.map((t) => ctx.measureText(t).width)) + isi * 2;
  const tinggi = semua.length * jarak + isi * 2;
  const atas = canvas.height - tinggi - tepi;
  ctx.fillStyle = "rgba(255,255,255,.65)";
  ctx.fillRect(tepi, atas, lebar, tinggi);
  ctx.fillStyle = "#000";
  ctx.textBaseline = "top";
  semua.forEach((t, i) => ctx.fillText(t, tepi + isi, atas + isi + i * jarak));

  let dataUrl = canvas.toDataURL("image/jpeg", 0.6);
  if (dataUrl.length > 250000) dataUrl = canvas.toDataURL("image/jpeg", 0.4);
  if (dataUrl.length > 650000) throw new Error("Ukuran foto masih terlalu besar setelah dikompres. Coba foto ulang.");
  return dataUrl;
}

/* ---------- KAMERA DALAM APLIKASI ---------- */
let fotoKamera = null, aliranKamera = null, detak = null, lokasiLayar = null, sesiKamera = 0;
const fileFoto = () => fotoKamera || el("inpPhoto").files[0];
const bisaKamera = !!navigator.mediaDevices?.getUserMedia;
function pakaiKameraBiasa(pakai) {
  el("kameraBiasa").classList.toggle("hidden", !pakai);
  el("btnKamera").classList.toggle("hidden", pakai);
}
pakaiKameraBiasa(!bisaKamera);

function perbaruiCapLayar() {
  const baris = barisCap(cari(el("posSelect").value), { lastModified: Date.now() }, lokasiLayar, "mencari GPS...");
  el("capLayar").textContent = baris.join("\n");
}
function tutupKamera() {
  sesiKamera++;
  aliranKamera?.getTracks().forEach((t) => t.stop());
  aliranKamera = null;
  clearInterval(detak);
  el("video").srcObject = null;
  el("kamera").classList.add("hidden");
}
async function bukaKamera() {
  const sesi = ++sesiKamera;
  lokasiLayar = null;
  janjiLokasi = ambilLokasi();
  janjiLokasi.then((l) => { lokasiLayar = l; });
  el("catatanKamera").value = el("inpNote").value;
  el("btnJepret").disabled = true;
  el("kamera").classList.remove("hidden");
  perbaruiCapLayar();
  detak = setInterval(perbaruiCapLayar, 1000);
  try {
    const aliran = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
    if (sesi !== sesiKamera) return aliran.getTracks().forEach((t) => t.stop());
    aliranKamera = aliran;
    el("video").srcObject = aliran;
    await el("video").play();
    el("btnJepret").disabled = false;
  } catch (err) {
    if (sesi !== sesiKamera) return;
    tutupKamera();
    pakaiKameraBiasa(true);
    el("formMsg").textContent = "Kamera aplikasi tidak bisa dibuka (izin ditolak atau tidak didukung). Gunakan tombol foto biasa.";
  }
}
el("btnKamera").addEventListener("click", bukaKamera);
el("btnTutupKamera").addEventListener("click", tutupKamera);
el("catatanKamera").addEventListener("input", () => { el("inpNote").value = el("catatanKamera").value; perbaruiCapLayar(); });
el("btnJepret").addEventListener("click", () => {
  const video = el("video"), canvas = document.createElement("canvas"), sesi = sesiKamera;
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext("2d").drawImage(video, 0, 0);
  el("btnJepret").disabled = true;
  canvas.toBlob((blob) => {
    if (sesi !== sesiKamera) return;
    fotoKamera = new File([blob], "kamera.jpg", { type: "image/jpeg", lastModified: Date.now() });
    el("btnKamera").textContent = "📷 Foto ulang";
    tutupKamera();
    pratinjau();
  }, "image/jpeg", 0.92);
});
function hapusFoto() {
  fotoKamera = null;
  nomorPratinjau++;
  el("inpPhoto").value = "";
  el("pratinjauFoto").classList.add("hidden");
  el("btnKamera").textContent = "📷 Buka kamera";
}

async function pratinjau() {
  const file = fileFoto(), img = el("pratinjauFoto"), nomor = ++nomorPratinjau;
  if (!file) { img.classList.add("hidden"); return; }
  const lokasi = await janjiLokasi;
  try {
    const url = await buatFoto(file, barisCap(cari(el("posSelect").value), file, lokasi));
    if (nomor !== nomorPratinjau || !fileFoto()) return;
    img.src = url;
    img.classList.remove("hidden");
  } catch (err) {
    el("formMsg").textContent = "Foto tidak bisa dibaca: " + err.message;
  }
}
el("inpPhoto").addEventListener("change", () => { janjiLokasi = ambilLokasi(); pratinjau(); });
el("posSelect").addEventListener("change", tampilRevisi);
["posSelect", "inpTma", "inpCondition", "inpNote"].forEach((i) => el(i).addEventListener("change", () => { if (fileFoto()) pratinjau(); }));

el("laporanForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const tombol = e.submitter, p = cari(el("posSelect").value);
  if (!p?.sungaiId) { el("formMsg").textContent = "Pos belum diatur admin (belum masuk sungai)."; return; }
  const tma = Number(el("inpTma").value), akhir = terkini(laporan, p);
  if (janggal(tma, p, akhir) && !confirm(`Periksa lagi angka TMA.\n\nPos: ${p.name}\nAnda mengisi: ${tma} cm${akhir ? `\nLaporan terakhir: ${akhir.tma} cm (${tgl(akhir.waktu)})` : ""}\n\nKirim angka ${tma} cm?`)) {
    el("formMsg").textContent = "Laporan belum dikirim. Periksa angka TMA.";
    el("inpTma").focus();
    return;
  }
  const diamati = Timestamp.now();
  if (tombol) tombol.disabled = true;
  el("formMsg").textContent = "Menyiapkan laporan...";
  try {
    const file = fileFoto();
    const lokasi = file ? await janjiLokasi : null;
    const gambar = file ? await buatFoto(file, barisCap(p, file, lokasi)) : "";
    const ref = doc(collection(db, "laporan_banjir"));
    const batch = writeBatch(db);
    batch.set(ref, {
      uid: user.uid, reporterName: profil.name || user.email,
      posId: p.id, posName: p.name, sungaiId: p.sungaiId,
      tma, rain: Number(el("inpRain").value || 0),
      condition: el("inpCondition").value, note: el("inpNote").value.trim(),
      adaFoto: !!gambar, statusAuto: calcStatus(tma, p), statusVerifikasi: "pending",
      ...(lokasi ? { lokasi } : {}),
      waktuAmati: diamati, createdAt: serverTimestamp()
    });
    // foto dipisah agar daftar laporan tetap ringan
    if (gambar) batch.set(doc(db, "foto_laporan", ref.id), { uid: user.uid, sungaiId: p.sungaiId, data: gambar });
    el("formMsg").textContent = "Tersimpan di ponsel, menunggu terkirim...";
    batch.commit().then(
      () => { el("formMsg").textContent = `Terkirim (status otomatis: ${calcStatus(tma, p)}).`; },
      (err) => { el("formMsg").textContent = "Gagal kirim: " + err.message; }
    );
    el("inpTma").value = ""; el("inpNote").value = "";
    el("inpRain").value = "0"; el("inpCondition").value = "Normal";
    hapusFoto();
    revisiAktif = null; tampilRevisi();
  } catch (err) {
    el("formMsg").textContent = "Gagal kirim: " + err.message;
  }
  if (tombol) tombol.disabled = false;
});

/* ---------- HAPUS (admin) ---------- */
// pemantau yang aksesnya berubah ikut diperbarui dalam batch yang sama
function perbaruiAkses(batch, daftarPos, buang) {
  petugas.filter((u) => u.role !== "admin").forEach((u) => {
    const posIds = (u.posIds || (u.posId ? [u.posId] : [])).filter((id) => id !== buang);
    batch.update(doc(db, "users", u.id), { posIds, sungaiIds: akses(daftarPos, posIds) });
  });
}
async function hapus(jenis, id) {
  if (!admin()) return;
  const batch = writeBatch(db);
  if (jenis === "sungai") {
    const s = sungai.find((x) => x.id === id), kena = pos.filter((p) => p.sungaiId === id);
    if (!s || !confirm(`Hapus sungai "${s.nama}"?` + (kena.length ? `\n${kena.length} pos di sungai ini akan pindah ke "Belum masuk sungai". Pemantau tidak bisa mengirim laporan untuk pos tersebut sampai dipindahkan ke sungai lain.` : ""))) return;
    kena.forEach((p) => batch.update(doc(db, "pos_pantau", p.id), { sungaiId: null }));
    perbaruiAkses(batch, pos.map((p) => (p.sungaiId === id ? { ...p, sungaiId: null } : p)));
    batch.delete(doc(db, "sungai", id));
  } else if (jenis === "pos") {
    const p = cari(id);
    if (!p) return;
    // pos di hulunya disambungkan ke pos hilirnya, agar peringatan banjir tetap sampai
    const hilir = p.hilirId !== id ? cari(p.hilirId) : null;
    const hulu = pos.filter((q) => q.hilirId === id && q.id !== id);
    const pesan = !hulu.length ? "" : `\n${hulu.map((q) => q.name).join(", ")} ${hilir ? `akan tersambung ke ${hilir.name}` : "tidak lagi mengalir ke pos mana pun"}. Waktu tempuhnya dikosongkan dan perlu diisi lagi.`;
    if (!confirm(`Hapus pos "${p.name}"?${pesan}\nRiwayat laporannya tetap disimpan. Tindakan ini tidak bisa dibatalkan.`)) return;
    const ubah = new Map(hulu.map((q) => [q.id, { hilirId: hilir && hilir.id !== q.id ? hilir.id : null, tempuhMin: null, tempuhMaks: null }]));
    ubah.forEach((u, qid) => batch.update(doc(db, "pos_pantau", qid), u));
    perbaruiAkses(batch, pos.filter((q) => q.id !== id).map((q) => ({ ...q, ...ubah.get(q.id) })), id);
    batch.delete(doc(db, "pos_pantau", id));
  } else if (jenis === "pemantau") {
    const u = petugas.find((x) => x.id === id);
    if (!u || u.role === "admin" || !confirm(`Hapus pemantau "${u.name || u.id}"?\nAkun ini tidak bisa masuk lagi. Laporan yang pernah dikirim tetap disimpan.`)) return;
    // akun login tidak bisa dihapus dari aplikasi, jadi ditandai dihapus dan dicabut aksesnya
    batch.update(doc(db, "users", id), { dihapus: true, aktif: false, posIds: [], sungaiIds: [] });
  }
  await batch.commit();
  el("galat").classList.add("hidden");
  tampil();
}

/* ---------- URUTAN ALIRAN (admin) ---------- */
const urutanDraf = new Map(); // idSungai -> [idPos] yang belum disimpan
function urutanDas(g) {
  const asli = g.daftar.map((p) => p.id), draf = urutanDraf.get(g.id);
  return draf && draf.length === asli.length && draf.every((id) => asli.includes(id)) ? draf : asli;
}
/* ---------- HALAMAN RIWAYAT ---------- */
let riwayatPos = "", riwayatSaring = "semua", riwayatBatas = 30;
const SARING = {
  semua: ["Semua", () => true],
  siaga: ["Siaga ke atas", (r) => calcStatus(r.tma, cari(r.posId)) !== "AMAN"],
  menunggu: ["Menunggu", (r) => r.statusVerifikasi !== "approved" && r.statusVerifikasi !== "revision"],
  revisi: ["Revisi", (r) => r.statusVerifikasi === "revision"]
};
function namaHari(t) {
  const hari = new Date(t).toDateString(), kemarin = new Date();
  if (hari === kemarin.toDateString()) return "Hari ini";
  kemarin.setDate(kemarin.getDate() - 1);
  if (hari === kemarin.toDateString()) return "Kemarin";
  return new Date(t).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
function barisRiwayat(r) {
  const p = cari(r.posId), status = calcStatus(r.tma, p), gambar = r.photoDataUrl || foto.get(r.id);
  const revisi = r.statusVerifikasi === "revision";
  // selisih terhadap laporan sebelumnya dari pos yang sama
  const lalu = revisi ? null : dataPos(laporan, r.posId).find((x) => x.id !== r.id && waktu(x) < waktu(r));
  const beda = lalu ? Number(r.tma) - Number(lalu.tma) : null;
  const arah = beda == null ? "" : beda > 0 ? ` ↑ ${beda}` : beda < 0 ? ` ↓ ${-beda}` : " → tetap";
  const verif = r.statusVerifikasi === "approved" ? "disetujui" : revisi ? '<span class="telat">diminta revisi</span>' : "menunggu verifikasi";
  return bagian("riw-" + r.id, `r-baris s-${status}`,
    `<span class="r-garis"></span><span class="k-nama">${esc(r.posName || p?.name || r.posId)}<small>${jam(waktu(r))} · ${verif}</small></span><span class="r-nilai"><b>${esc(r.tma)}<small> cm</small></b><span class="pill ${status}">${status}${arah}</span></span>`,
    `<div class="r-rinci"><dl><dt>Hujan</dt><dd>${esc(r.rain || 0)} mm</dd><dt>Kondisi</dt><dd>${esc(r.condition || "-")}</dd><dt>Pelapor</dt><dd>${esc(r.reporterName || "-")}</dd></dl>
      ${r.note ? `<p>📝 ${esc(r.note)}</p>` : ""}${revisi && r.revisiCatatan ? kotakRevisi(r.revisiCatatan) : ""}${gambar ? `<img class="foto" src="${esc(gambar)}" alt="Foto lapangan">` : r.adaFoto ? `<button type="button" class="btn-ghost" data-foto="${r.id}">Lihat foto</button>` : ""}</div>`);
}
function halamanRiwayat() {
  const ids = new Set(terlihat().map((p) => p.id));
  const semua = laporan.filter((r) => admin() || ids.has(r.posId) || r.uid === user.uid);
  const daftarPos = new Map(semua.map((r) => [r.posId, cari(r.posId)?.name || r.posName || r.posId]));
  if (riwayatPos && !daftarPos.has(riwayatPos)) riwayatPos = "";
  const cocok = semua.filter((r) => (!riwayatPos || r.posId === riwayatPos) && SARING[riwayatSaring][1](r));
  const hari = new Map();
  cocok.slice(0, riwayatBatas).forEach((r) => {
    const h = namaHari(waktu(r));
    if (!hari.has(h)) hari.set(h, []);
    hari.get(h).push(r);
  });
  return `<div class="beranda riwayat"><div class="card r-saring">
      <select id="riwPos" aria-label="Pilih pos"><option value="">Semua pos</option>${[...daftarPos].sort((a, b) => String(a[1]).localeCompare(b[1])).map(([id, n]) => `<option value="${esc(id)}" ${id === riwayatPos ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>
      <div class="r-chips">${Object.entries(SARING).map(([k, [n]]) => `<button type="button" data-saring="${k}" class="${k === riwayatSaring ? "on" : ""}" aria-pressed="${k === riwayatSaring}">${n}</button>`).join("")}</div></div>
    ${[...hari].map(([h, baris]) => `<h2 class="judul">${h}</h2><div class="card r-kartu">${baris.map(barisRiwayat).join("")}</div>`).join("") || `<div class="card tenang">${semua.length ? "Tidak ada laporan yang cocok." : "Belum ada laporan."}</div>`}
    ${cocok.length > riwayatBatas ? `<button type="button" class="btn-ghost btn-lebar" data-lagi="1">Tampilkan lebih banyak (${cocok.length - riwayatBatas} lagi)</button>` : ""}</div>`;
}
document.addEventListener("change", (e) => { if (e.target.id === "riwPos") { riwayatPos = e.target.value; riwayatBatas = 30; e.target.blur(); tampil(); } });

/* ---------- HALAMAN KELOLA (admin) ---------- */
let tabKelola = "sungai";
const modeUrut = new Set(); // sungai yang sedang diatur urutannya
const bukaKelola = new Set(); // bagian yang sedang dibuka, agar tetap terbuka saat halaman digambar ulang
const bagian = (kunci, kelasCss, ringkas, isiLipat) =>
  `<details class="${kelasCss}" data-buka="${kunci}" ${bukaKelola.has(kunci) ? "open" : ""}><summary>${ringkas}</summary>${isiLipat}</details>`;
const PANAH = '<span class="k-panah" aria-hidden="true">▾</span>';

function formPos(p, sungaiAwal) {
  const kunci = p?.id || "baru-" + (sungaiAwal || "");
  const dipilih = p?.sungaiId || sungaiAwal;
  return `<form data-form="pos" data-id="${p?.id || ""}">
    <label>Nama pos<input name="name" required value="${esc(p?.name)}"></label>
    <div class="row"><label>Sungai<select name="sungaiId" required><option value="">- pilih -</option>${sungai.map((s) => `<option value="${s.id}" ${s.id === dipilih ? "selected" : ""}>${esc(s.nama)}</option>`).join("")}</select></label>
    <label>Mengalir ke<select name="hilirId"><option value="">Tidak ada (paling hilir)</option>${pos.filter((q) => q.id !== p?.id).map((q) => `<option value="${q.id}" ${p?.hilirId === q.id ? "selected" : ""}>${esc(q.name)}</option>`).join("")}</select></label></div>
    <p class="k-label">Batas status (cm)</p>
    <div class="row k-batas">${["siaga", "waspada", "awas"].map((k, i) => `<label class="${NAMA[i + 1]}">${NAMA[i + 1]}<input name="${k}" type="number" min="1" required value="${batas(p)[i]}"></label>`).join("")}</div>
    ${bagian("tempuh-" + kunci, "k-sub", "<span>Waktu tempuh</span>" + PANAH, `<div class="row"><label>Min (menit)<input name="tempuhMin" type="number" min="1" value="${p?.tempuhMin ?? ""}"></label><label>Maks (menit)<input name="tempuhMaks" type="number" min="1" value="${p?.tempuhMaks ?? ""}"></label></div>
      <label>Sumber angka tempuh<select name="tempuhSumber"><option value="warga">Perkiraan warga/petugas</option><option value="riwayat" ${p?.tempuhSumber === "riwayat" ? "selected" : ""}>Dihitung dari riwayat</option></select></label>`)}
    ${bagian("lokasi-" + kunci, "k-sub", "<span>Lokasi peta</span>" + PANAH, `<div class="row"><label>Lintang<input name="lat" type="number" step="any" min="-90" max="90" value="${p?.lat ?? ""}"></label><label>Bujur<input name="lng" type="number" step="any" min="-180" max="180" value="${p?.lng ?? ""}"></label></div>`)}
    <button class="btn-primary">Simpan pos</button></form>`;
}
function barisPos(p, nomor, ket) {
  return bagian("pos-" + p.id, "k-pos", `<span class="k-no">${nomor}</span><span class="k-nama">${esc(p.name)}<small>${ket}</small></span><span class="k-ubah">Ubah</span>`,
    `${formPos(p)}<button type="button" class="btn-hapus lebar" data-hapus="pos" data-id="${p.id}">Hapus pos ini</button>`);
}
const putus = ' <small class="telat">belum tersambung</small>';
function kartuSungai(r) {
  const daftar = pos.filter((p) => p.sungaiId === r.id).sort((a, b) => diHulu(pos, a.id).length - diHulu(pos, b.id).length);
  const atur = daftar.length > 1 && modeUrut.has(r.id);
  const ids = atur ? urutanDas({ id: r.id, daftar }) : daftar.map((p) => p.id);
  const panah = (i, arah, mati) => `<button type="button" class="btn-ghost panah-urut" data-geser="${arah}" data-sungai="${r.id}" data-indeks="${i}" aria-label="${arah < 0 ? "Naikkan" : "Turunkan"} ${esc(cari(ids[i]).name)}" ${mati ? "disabled" : ""}>${arah < 0 ? "▲" : "▼"}</button>`;
  const baris = ids.map((id, i) => {
    const p = cari(id);
    if (atur) return `<div class="k-urut"><span class="k-no">${i + 1}</span><span class="k-nama">${esc(p.name)}${i === ids.length - 1 || p.hilirId === ids[i + 1] ? "" : putus}</span><span class="tombol-urut">${panah(i, -1, i === 0)}${panah(i, 1, i === ids.length - 1)}</span></div>`;
    const n = cari(p.hilirId);
    const ket = n ? `↓ ke ${esc(n.name)} · ${p.tempuhMin > 0 ? `${p.tempuhMin}–${p.tempuhMaks} menit` : '<span class="k-kurang">waktu tempuh belum diisi</span>'}`
      : i === ids.length - 1 ? "Paling hilir" : putus;
    return barisPos(p, i + 1, ket);
  }).join("");
  const bawah = atur
    ? `<p class="muted">Paling hulu di atas.</p><div class="row"><button type="button" class="btn-ghost" data-atur="${r.id}">Batal</button><button type="button" class="btn-ok" data-urut="${r.id}">Simpan urutan</button></div>`
    : bagian("tambahpos-" + r.id, "k-tambah", "+ Tambah pos", formPos(null, r.id));
  return `<div class="card"><div class="k-kepala"><div><h3>${esc(r.nama)}</h3><small class="muted">${daftar.length} pos, hulu ke hilir</small></div>
    ${daftar.length > 1 && !atur ? `<button type="button" class="btn-ghost k-kecil" data-atur="${r.id}">Atur urutan</button>` : ""}
    <button type="button" class="btn-hapus k-kecil" data-hapus="sungai" data-id="${r.id}" aria-label="Hapus sungai ${esc(r.nama)}">${gambarIkon("M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3", 18)}</button></div>
    ${baris}${bawah}</div>`;
}
function halamanKelola() {
  const ada = new Set(sungai.map((s) => s.id));
  const lepas = pos.filter((p) => !ada.has(p.sungaiId));
  const pemantau = petugas.filter((u) => u.role !== "admin");
  const cek = (dipilih) => `<p class="k-label">Pos yang dipantau</p><div class="k-cek">${pos.map((p) => `<label class="cek"><input type="checkbox" name="posIds" value="${p.id}" ${dipilih.includes(p.id) ? "checked" : ""}><span>${esc(p.name)}</span></label>`).join("") || '<span class="muted">Belum ada pos.</span>'}</div>`;
  const tab = (id, nama) => `<button type="button" data-tab="${id}" class="${tabKelola === id ? "on" : ""}" aria-pressed="${tabKelola === id}">${nama}</button>`;
  const orang = (u) => {
    const milik = u.posIds || (u.posId ? [u.posId] : []);
    const nama = u.name || u.id;
    const inisial = String(nama).trim().split(/\s+/).slice(0, 2).map((k) => k[0]).join("").toUpperCase();
    return bagian("orang-" + u.id, "card k-orang",
      `<span class="k-no k-avatar">${esc(inisial)}</span><span class="k-nama">${esc(nama)}<small>${esc(namaMasuk(u))}</small><small class="${u.aktif === false ? "" : "k-aktif"}">${u.aktif === false ? "Nonaktif" : "Aktif"}</small><span class="k-chips">${milik.map(cari).filter(Boolean).map((p) => `<span>${esc(p.name)}</span>`).join("") || "<em>Belum ada tugas</em>"}</span></span>${PANAH}`,
      `<form data-form="tugas" data-id="${u.id}">${cek(milik)}<label class="cek k-saklar"><input type="checkbox" name="aktif" ${u.aktif === false ? "" : "checked"}>Akun aktif</label><button class="btn-primary">Simpan</button></form><button type="button" class="btn-hapus lebar" data-hapus="pemantau" data-id="${u.id}">Hapus pemantau</button>`);
  };
  return `<div class="kelola"><div class="pilih-das">${tab("sungai", "Sungai &amp; pos")}${tab("pemantau", "Pemantau")}</div>
    <div data-panel="sungai" class="${tabKelola === "sungai" ? "" : "hidden"}">
      ${sungai.map(kartuSungai).join("")}
      ${lepas.length ? `<div class="card k-lepas"><h3>Belum masuk sungai</h3><small class="muted">Buka pos, lalu pilih sungainya.</small>${lepas.map((p) => barisPos(p, "!", "Pemantau belum bisa mengirim laporan")).join("")}</div>` : ""}
      ${bagian("tambahsungai", "card k-tambah", "+ Tambah sungai", '<form data-form="sungai"><label>Nama sungai<input name="nama" required></label><button class="btn-primary">Simpan</button></form>')}
    </div>
    <div data-panel="pemantau" class="${tabKelola === "pemantau" ? "" : "hidden"}">
      ${bagian("tambahorang", "card k-tambah", "+ Tambah pemantau", `<form data-form="baru"><label>Nama<input name="name" required></label><label>Username (huruf, angka, titik; tanpa spasi)<input name="username" required minlength="3" maxlength="30" autocomplete="off" autocapitalize="none" spellcheck="false"></label><label>Kata sandi awal (min. 6)<input name="password" type="password" minlength="6" required autocomplete="new-password"></label>${cek([])}<button class="btn-primary">Buat akun</button></form>`)}
      ${pemantau.map(orang).join("") || '<div class="card tenang">Belum ada pemantau.</div>'}
    </div></div>`;
}
// tab diganti tanpa menggambar ulang, supaya isian formulir tidak hilang
function pilihTab(id) {
  tabKelola = id;
  document.querySelectorAll("[data-tab]").forEach((t) => { t.classList.toggle("on", t.dataset.tab === id); t.setAttribute("aria-pressed", t.dataset.tab === id); });
  document.querySelectorAll("[data-panel]").forEach((x) => x.classList.toggle("hidden", x.dataset.panel !== id));
}
document.addEventListener("toggle", (e) => {
  const k = e.target.dataset?.buka;
  if (k) bukaKelola[e.target.open ? "add" : "delete"](k);
}, true);
// isian salah di bagian yang terlipat: buka bagiannya agar terlihat
document.addEventListener("invalid", (e) => { const d = e.target.closest("details"); if (d) d.open = true; }, true);

function geser(sid, indeks, arah) {
  const g = kelompokDas().find((x) => x.id === sid);
  const ids = [...urutanDas(g)], tujuan = indeks + arah;
  if (tujuan < 0 || tujuan >= ids.length) return;
  [ids[indeks], ids[tujuan]] = [ids[tujuan], ids[indeks]];
  urutanDraf.set(sid, ids);
  tampil();
}
async function simpanUrutan(sid) {
  const g = kelompokDas().find((x) => x.id === sid);
  if (!admin() || !g) return;
  const ids = urutanDas(g), dalam = new Set(ids);
  // sambungan ke DAS lain (jika ada) dipertahankan pada pos paling hilir
  const luar = g.daftar.map((p) => p.hilirId).find((h) => h && !dalam.has(h) && cari(h)) || null;
  for (let q = cari(luar), n = 0; q && n < pos.length; q = cari(q.hilirId), n++) {
    if (dalam.has(q.id)) throw new Error("Aliran berputar. Periksa isian Mengalir ke pada pos di DAS lain.");
  }
  const hilirBaru = new Map(ids.map((id, i) => [id, ids[i + 1] || luar]));
  const tujuan = g.daftar.map((p) => p.hilirId).filter((h) => dalam.has(h));
  const bercabang = new Set(tujuan).size < tujuan.length;
  if (!confirm(`Simpan urutan ${g.nama}?\n${ids.map((id) => cari(id).name).join(" → ")}\n\nWaktu tempuh pada sambungan yang berubah akan dikosongkan dan perlu diisi lagi.` + (bercabang ? "\n\nPERHATIAN: DAS ini punya percabangan (anak sungai). Menyimpan akan menjadikannya satu garis lurus." : ""))) return;
  const batch = writeBatch(db);
  const baru = pos.map((p) => {
    if (!hilirBaru.has(p.id) || (p.hilirId || null) === hilirBaru.get(p.id)) return p;
    const ubah = { hilirId: hilirBaru.get(p.id), tempuhMin: null, tempuhMaks: null };
    batch.update(doc(db, "pos_pantau", p.id), ubah);
    return { ...p, ...ubah };
  });
  perbaruiAkses(batch, baru);
  await batch.commit();
  urutanDraf.delete(sid);
  modeUrut.delete(sid);
  el("galat").classList.add("hidden");
  tampil();
}

/* ---------- AKSI ---------- */
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b || !profil) return;
  const d = b.dataset;
  try {
    if (d.bersihkan) {
      const n = kabarBaru().length;
      if (confirm("Bersihkan semua pemberitahuan?" + (n ? `\n${n} di antaranya belum dibaca.` : "") + "\nLaporan tetap ada di Riwayat.")) catat("dihapus", semuaKabar().map((k) => k.kunci));
      return tampil();
    }
    if (d.bacaSemua) { catat("dibaca", kabarBaru().map((k) => k.kunci)); return tampil(); }
    if (d.baca) { catat("dibaca", [d.baca]); if (!d.lapor) return tampil(); }
    if (d.izin) { await Notification.requestPermission(); return tampil(); }
    if (d.rentang) { rentang = Number(d.rentang); tampil(); }
    else if (d.saring) { riwayatSaring = d.saring; riwayatBatas = 30; tampil(); }
    else if (d.lagi) { riwayatBatas += 30; tampil(); }
    else if (d.tab) pilihTab(d.tab);
    else if (d.atur) { if (modeUrut.delete(d.atur)) urutanDraf.delete(d.atur); else modeUrut.add(d.atur); tampil(); }
    else if (d.geser) geser(d.sungai, Number(d.indeks), Number(d.geser));
    else if (d.urut) { b.disabled = true; try { await simpanUrutan(d.urut); } finally { b.disabled = false; } }
    else if (d.hapus) { b.disabled = true; try { await hapus(d.hapus, d.id); } finally { b.disabled = false; } }
    else if (d.hal) tampil(d.hal);
    else if (d.lapor) {
      tampil("Lapor"); el("posSelect").value = d.lapor;
      revisiAktif = d.catatan ? { posId: d.lapor, teks: d.catatan } : null; tampilRevisi();
    }
    else if (d.bukaRevisi) { revisiBuka = d.bukaRevisi; revisiDraf = ""; tampil(); el("isiRevisi")?.focus(); }
    else if (d.batalRevisi) { revisiBuka = null; tampil(); }
    else if (d.kirimRevisi) {
      const catatanRevisi = revisiDraf.trim();
      if (!catatanRevisi) { el("galatRevisi").textContent = "Isi dulu apa yang harus direvisi."; el("isiRevisi").focus(); return; }
      b.disabled = true;
      await updateDoc(doc(db, "laporan_banjir", d.kirimRevisi), { statusVerifikasi: "revision", revisiCatatan: catatanRevisi, verifiedBy: user.uid, verifiedAt: serverTimestamp() });
      revisiBuka = null; revisiDraf = ""; tampil();
    }
    else if (d.grafik) { grafikPos = d.grafik; tampil("Grafik"); }
    else if (d.foto) {
      const s = await getDoc(doc(db, "foto_laporan", d.foto));
      if (s.exists()) { foto.set(d.foto, s.data().data); tampil(); }
    } else if (d.bagikan) { b.disabled = true; try { await bagikan(d.bagikan); } finally { b.disabled = false; } }
    else if (d.act) {
      const r = laporan.find((x) => x.id === d.id);
      await updateDoc(doc(db, "laporan_banjir", r.id), { statusVerifikasi: d.act, verifiedBy: user.uid, verifiedAt: serverTimestamp() });
      const p = cari(r.posId);
      // ringkasan di dokumen pos, hanya jika laporan ini lebih baru
      if (d.act === "approved" && p && waktu(r) >= (p.updatedAt?.toMillis?.() || 0)) {
        await updateDoc(doc(db, "pos_pantau", p.id), { latestTma: r.tma, latestRain: r.rain || 0, latestStatus: calcStatus(r.tma, p), updatedAt: Timestamp.fromMillis(waktu(r)) });
      }
    }
  } catch (err) { galat(err); }
});

document.addEventListener("input", (e) => { if (e.target.closest("#halaman form")) sedangIsi = true; });
document.addEventListener("input", (e) => { if (e.target.id === "isiRevisi") { revisiDraf = e.target.value; el("galatRevisi").textContent = ""; } });

document.addEventListener("submit", async (e) => {
  const f = e.target;
  if (!f.dataset.form) return;
  e.preventDefault();
  const tombol = e.submitter, data = new FormData(f), v = (k) => String(data.get(k) ?? "").trim();
  if (tombol) tombol.disabled = true;
  try {
    if (f.dataset.form === "sungai") await addDoc(collection(db, "sungai"), { nama: v("nama") });
    if (f.dataset.form === "pos") await simpanPos(f.dataset.id, v);
    if (f.dataset.form === "baru") await buatPemantau(v, data.getAll("posIds"));
    if (f.dataset.form === "tugas") {
      const posIds = data.getAll("posIds");
      await updateDoc(doc(db, "users", f.dataset.id), { posIds, sungaiIds: akses(pos, posIds), aktif: data.has("aktif") });
    }
    el("galat").classList.add("hidden");
    bukaKelola.delete(f.closest("details[data-buka]")?.dataset.buka);
    f.reset(); tampil();
  } catch (err) { galat(err); }
  if (tombol) tombol.disabled = false;
});

async function simpanPos(id, v) {
  const angka = (k) => (v(k) === "" ? null : Number(v(k)));
  const ref = id ? doc(db, "pos_pantau", id) : doc(collection(db, "pos_pantau"));
  const p = {
    name: v("name"), sungaiId: v("sungaiId"), hilirId: v("hilirId") || null,
    siaga: angka("siaga"), waspada: angka("waspada"), awas: angka("awas"),
    tempuhMin: angka("tempuhMin"), tempuhMaks: angka("tempuhMaks"), tempuhSumber: v("tempuhSumber"),
    lat: angka("lat"), lng: angka("lng")
  };
  if (!(p.siaga < p.waspada && p.waspada < p.awas)) throw new Error("Batas harus berurutan: Siaga < Waspada < Awas.");
  if ((p.tempuhMin || p.tempuhMaks) && !(p.tempuhMin > 0 && p.tempuhMaks >= p.tempuhMin)) throw new Error("Isi kedua waktu tempuh, maks tidak boleh lebih kecil dari min.");
  const lewat = new Set();
  for (let q = cari(p.hilirId); q && !lewat.has(q.id); q = cari(q.hilirId)) {
    if (q.id === ref.id) throw new Error("Aliran tidak boleh berputar kembali ke pos ini.");
    lewat.add(q.id);
  }
  const lama = cari(ref.id);
  await setDoc(ref, p, { merge: true });
  // data lama ikut diberi sungaiId supaya bisa dibaca pemantau
  if (id && lama?.sungaiId !== p.sungaiId) {
    const snap = await getDocs(query(collection(db, "laporan_banjir"), where("posId", "==", id)));
    const semua = isi(snap);
    for (let i = 0; i < semua.length; i += 200) {
      const batch = writeBatch(db);
      semua.slice(i, i + 200).forEach((r) => {
        batch.update(doc(db, "laporan_banjir", r.id), { sungaiId: p.sungaiId });
        if (r.adaFoto) batch.update(doc(db, "foto_laporan", r.id), { sungaiId: p.sungaiId });
      });
      await batch.commit();
    }
  }
  // hitung ulang akses semua pemantau
  const baru = [...pos.filter((q) => q.id !== ref.id), { ...lama, ...p, id: ref.id }];
  for (const u of petugas.filter((x) => x.role !== "admin")) {
    const posIds = u.posIds || (u.posId ? [u.posId] : []);
    await updateDoc(doc(db, "users", u.id), { posIds, sungaiIds: akses(baru, posIds) });
  }
}

// Aplikasi Firebase kedua, supaya admin tidak ikut keluar saat membuat akun (paket Spark)
let kedua = null;
async function buatPemantau(v, posIds) {
  const username = v("username").toLowerCase();
  if (!/^[a-z0-9]+([._][a-z0-9]+)*$/.test(username)) throw new Error("Username hanya boleh berisi huruf, angka, titik, atau garis bawah (tidak di awal/akhir).");
  const email = username + DOMAIN;
  kedua ||= getAuth(initializeApp(firebaseConfig, "pembuat-akun"));
  await setPersistence(kedua, inMemoryPersistence);
  const { user: u } = await createUserWithEmailAndPassword(kedua, email, v("password")).catch((err) => {
    if (err.code === "auth/email-already-in-use") throw new Error("Username ini sudah dipakai. Jika bekas pemantau yang dihapus, hapus dulu di Firebase Console > Authentication.");
    throw err;
  });
  try {
    await setDoc(doc(db, "users", u.uid), { name: v("name"), email, role: "pemantau", posIds, sungaiIds: akses(pos, posIds), aktif: true });
  } catch (err) {
    await u.delete();
    throw err;
  } finally {
    await signOut(kedua);
  }
}

/* ---------- BERANDA ADMIN ---------- */
const pilihanBuka = new Map(); // kartu yang dibuka/ditutup sendiri oleh admin
const gambarIkon = (d, ukuran = 24) => `<svg viewBox="0 0 24 24" width="${ukuran}" height="${ukuran}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const IKON = {
  bahaya: "M12 3l10 18H2ZM12 10v5M12 18h.01", cek: "M5 12l5 5 9-10", tanya: "M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2M12 18h.01",
  air: "M12 3s7 7.500 7 12a7 7 0 0 1-14 0c0-4.500 7-12 7-12Z", jam: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18ZM12 7v5l3 2",
  wa: "M4 20l1.500-4.500A8 8 0 1 1 9 18.700ZM8.500 10h7M8.500 14h4", kirim: "M4 12l16-8-6 16-3-6-7-2ZM11 14l9-10"
};
// kartu lipat: ikut pilihan admin, kecuali keadaannya memburuk
function terbuka(kunci, level) {
  const p = pilihanBuka.get(kunci);
  return p && level <= p.level ? p.buka : level > 0;
}
const kartuLipat = (kunci, level, kelasCss, ringkas, isiKartu) =>
  `<details class="${kelasCss}" data-kunci="${kunci}" data-level="${level}" ${terbuka(kunci, level) ? "open" : ""}><summary>${ringkas}<span class="panah-lipat" aria-hidden="true">▾</span></summary>${isiKartu}</details>`;

// kondisi 6 jam terakhir dari sekumpulan pos
function kondisi(daftar) {
  const batasUmur = Date.now() - 6 * 3600000;
  const data = daftar.map((p) => { const t = terkini(laporan, p); return { p, lama: t, x: t && t.waktu >= batasUmur ? t : null }; });
  const ada = data.filter((d) => d.x);
  const level = Math.max(0, ...ada.map((d) => tingkat(d.p, d.x.tma)));
  const puncak = ada.filter((d) => tingkat(d.p, d.x.tma) === level).sort((a, b) => b.x.tma - a.x.tma)[0];
  // "Aman" hanya bila semua pos punya laporan yang masih baru
  const lengkap = data.length && data.every((d) => d.x && !basi(d.p, d.x));
  const status = level ? NAMA[level] : lengkap ? "AMAN" : "KOSONG";
  // bahaya yang sudah lebih dari 6 jam tanpa kabar tidak boleh hilang diam-diam
  const terlupa = data.filter((d) => !d.x && d.lama && tingkat(d.p, d.lama.tma));
  return { data, level, puncak, status, terlupa, lengkap };
}
const judulStatus = (s) => (s === "KOSONG" ? "BELUM LENGKAP" : s);

function kartuStatus() {
  const k = kondisi(pos), d = k.puncak;
  const jumlah = (n) => k.data.filter((q) => (n === "KOSONG" ? !q.x : q.x && calcStatus(q.x.tma, q.p) === n)).length;
  const kotak = [["AWAS", "Awas", IKON.bahaya], ["WASPADA", "Waspada", IKON.bahaya], ["SIAGA", "Siaga", IKON.bahaya], ["AMAN", "Aman", IKON.cek], ["KOSONG", "Tanpa data", IKON.tanya]]
    .map(([s, nama, ikon]) => `<div class="${s}"><b>${gambarIkon(ikon, 15)}${jumlah(s)}</b><span>${nama}</span></div>`).join("");
  const das = d && sungai.find((s) => s.id === d.p.sungaiId);
  return `<section class="status s-${k.status}">
    <div class="status-atas"><span class="bulat">${gambarIkon(k.level ? IKON.bahaya : k.status === "AMAN" ? IKON.cek : IKON.tanya, 30)}</span><div><span>Status tertinggi · 6 jam terakhir</span><strong>${judulStatus(k.status)}</strong></div></div>
    <div class="status-isi">${d ? `<div class="puncak">${gambarIkon(IKON.air, 26)}<div><b>${esc(d.p.name)}</b><span class="muted">${tgl(d.x.waktu)}${das ? " · " + esc(namaDas(das.nama)) : ""}${d.x.cek ? "" : " · belum diverifikasi"}</span></div><span class="nilai">${d.x.sebelum == null ? "" : d.x.tma > d.x.sebelum ? "↑ " : d.x.tma < d.x.sebelum ? "↓ " : "→ "}${d.x.tma}<small> cm</small></span></div>` : '<p class="muted">Tidak ada laporan dalam 6 jam terakhir.</p>'}
    ${k.terlupa.map((q) => `<p class="terlupa">${esc(q.p.name)}: terakhir ${calcStatus(q.lama.tma, q.p)} ${q.lama.tma} cm pada ${tgl(q.lama.waktu)}, belum ada kabar lagi.</p>`).join("")}
    <div class="kotak">${kotak}</div><p class="muted dilihat">Dilihat pukul ${jam(Date.now())}</p></div></section>`;
}

function kartuWa() {
  const terbaru = Math.max(0, ...pos.map((p) => terkini(laporan, p)?.waktu || 0));
  const keterangan = terbaru >= Date.now() - JAM_DATA_LAMA * 3600000 ? `Kondisi ${JAM_DATA_LAMA} jam terakhir · data per ${tgl(terbaru)}`
    : `Tidak ada laporan ${JAM_DATA_LAMA} jam terakhir${terbaru ? " · laporan terakhir " + tgl(terbaru) : ""}`;
  return `<div class="card wa"><button type="button" class="tombol-wa" data-bagikan="wa"><span class="bulat">${gambarIkon(IKON.wa)}</span><span><b>Bagikan ke WhatsApp</b><small>${keterangan}</small></span>${gambarIkon(IKON.kirim, 20)}</button>
    ${kartuLipat("pesan", 0, "pesan", "<span>Lihat isi pesan</span>", `<pre>${esc(teksWa())}</pre>`)}</div>`;
}

// grafik garis gabungan satu DAS, 12 jam terakhir
function grafikDasAdmin(g, k) {
  const kini = Date.now(), awal = kini - 12 * 3600000, acuan = (k.puncak || k.data[0]).p, bts = batas(acuan);
  const seri = g.daftar.map((p, i) => ({
    p, warna: WARNA_GARIS[i % WARNA_GARIS.length], corak: ["", "9 5", "2 6", "14 5 2 5"][i % 4],
    data: dataPos(laporan, p.id).filter((r) => waktu(r) >= awal && waktu(r) <= kini + 60000).reverse()
  }));
  if (!seri.some((s) => s.data.length)) return '<p class="muted">Tidak ada laporan dalam 12 jam terakhir.</p>';
  const ki = 30, ka = 298, atas = 8, bw = 190;
  const maks = Math.ceil(Math.max(bts[2] * 1.15, ...seri.flatMap((s) => s.data.map((r) => r.tma * 1.08))) / 50) * 50;
  const X = (t) => +(ki + ((t - awal) / (kini - awal)) * (ka - ki)).toFixed(1), Y = (v) => +(bw - (v / maks) * (bw - atas)).toFixed(1);
  let isiSvg = [[0, bts[0], "#f1f9f3", 0], [bts[0], bts[1], "#fff8e3", 1], [bts[1], bts[2], "#fff0e6", 2], [bts[2], maks, "#ffebeb", 3]]
    .map(([a, z, c, n]) => `<rect x="${ki}" y="${Y(z)}" width="${ka - ki}" height="${Y(a) - Y(z)}" fill="${c}"/><text x="${ki + 4}" y="${Y(z) + 10}" class="zona">${NAMA[n]}</text>`).join("");
  isiSvg += [0, ...bts].map((v) => `<text x="${ki - 4}" y="${Y(v) + 3}" text-anchor="end">${v}</text>`).join("");
  isiSvg += [[ki, "start", awal], [(ki + ka) / 2, "middle", (awal + kini) / 2], [ka, "end", kini]].map(([x, a, t]) => `<text x="${x}" y="${bw + 14}" text-anchor="${a}">${jam(t)}</text>`).join("");
  seri.forEach((s, i) => {
    const titik = s.data.map((r) => [X(waktu(r)), Y(r.tma)]);
    if (!titik.length) return;
    // arsiran hanya untuk pos paling hulu agar garis lain tetap jelas
    if (i === 0 && titik.length > 1) isiSvg += `<path d="${halus(titik)}L${titik.at(-1)[0]} ${bw}L${titik[0][0]} ${bw}Z" fill="${s.warna}" fill-opacity=".12"/>`;
    const [x, y] = titik.at(-1);
    isiSvg += `<path d="${halus(titik)}" fill="none" stroke="${s.warna}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${s.corak}"/><circle cx="${x}" cy="${y}" r="4" fill="${s.warna}" stroke="#fff" stroke-width="2"/>`;
  });
  const label = seri.filter((s) => s.data.length).map((s) => ({ s, v: s.data.at(-1).tma, y: Y(s.data.at(-1).tma) })).sort((a, b) => a.y - b.y);
  label.forEach((l, i) => { if (i) l.y = Math.max(l.y, label[i - 1].y + 19); });
  for (let i = label.length - 1, dasar = bw; i >= 0; i--) { label[i].y = Math.min(label[i].y, dasar); dasar = label[i].y - 19; }
  isiSvg += label.map((l) => `<rect x="${ka + 8}" y="${l.y - 9}" width="34" height="18" rx="9" fill="${l.s.warna}"/><text x="${ka + 25}" y="${l.y + 4}" text-anchor="middle" class="ujung">${l.v}</text>`).join("");
  const legenda = seri.map((s) => {
    const x = terkini(laporan, s.p);
    return `<div><svg width="26" height="6" aria-hidden="true"><path d="M2 3H24" stroke="${s.warna}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${s.corak}"/></svg><span>${esc(s.p.name)}<small class="${x && basi(s.p, x) ? "telat" : "muted"}">${x ? `${tgl(x.waktu)}${basi(s.p, x) ? " · terlambat" : ""}${x.cek ? "" : " · belum diverifikasi"}` : "belum ada laporan"}</small></span><b>${x ? x.tma + " cm" : "-"}</b></div>`;
  }).join("");
  const beda = !g.daftar.every((p) => String(batas(p)) === String(bts));
  return `<svg class="grafik-admin" viewBox="0 0 342 210" width="100%" role="img" aria-label="Grafik 12 jam ${esc(g.nama)}">${isiSvg}</svg><div class="legenda-das">${legenda}</div>${beda ? `<p class="muted">Batas tiap pos berbeda. Zona warna mengikuti ${esc(acuan.name)}.</p>` : ""}`;
}
function kartuDas() {
  return kelompokDas().map((g) => {
    const k = kondisi(g.daftar);
    const n = k.data.filter((d) => d.x && tingkat(d.p, d.x.tma)).length;
    const ket = `${g.daftar.length} pos · ${n ? `${n} pos Siaga ke atas` : k.lengkap ? "semua aman" : "data belum lengkap"}`;
    const ringkas = `${k.level ? `<span class="tanda-bahaya">${gambarIkon(IKON.bahaya, 28)}</span>` : ""}<span class="nama-das"><h3>${esc(g.nama)}</h3><small>${ket}</small></span><span class="pill ${k.status}">${judulStatus(k.status)}</span>`;
    return { level: k.level, html: kartuLipat(g.id, k.level, `card das s-${k.status}${k.level ? " bahaya" : ""}`, ringkas, `<div class="das-isi">${grafikDasAdmin(g, k)}</div>`) };
  }).sort((a, b) => b.level - a.level).map((k) => k.html).join("") || '<div class="card tenang">Belum ada pos. Tambahkan di Kelola.</div>';
}
function berandaAdmin() {
  const antre = laporan.filter((r) => r.statusVerifikasi === "pending");
  const telat = pos.map((p) => ({ p, x: terkini(laporan, p) })).filter((d) => d.x && basi(d.p, d.x));
  return `<div class="beranda adm">${kartuStatus()}${kartuWa()}
    ${antre.length ? kartuLipat("antre", 0, "card lipat", `<span>${antre.length} laporan menunggu verifikasi</span><span class="periksa">Periksa</span>`, antre.map((r) => itemLaporan(r, true)).join("")) : ""}
    ${telat.length ? kartuLipat("telat", 0, "card lipat", `<span>${telat.length} pos terlambat melapor</span>`, telat.map((d) => `<div class="baris-hapus"><span>${esc(d.p.name)}</span><span class="telat">sejak ${tgl(d.x.waktu)}</span></div>`).join("")) : ""}
    <h2 class="judul">Grafik 12 jam per DAS</h2>${kartuDas()}</div>`;
}
// catat kartu yang dibuka/ditutup (klik terjadi sebelum status "open" berubah)
document.addEventListener("click", (e) => {
  const d = e.target.closest("summary")?.parentElement;
  if (d?.dataset.kunci) pilihanBuka.set(d.dataset.kunci, { buka: !d.open, level: Number(d.dataset.level) });
});

/* ---------- TAB LAPORAN (admin) ---------- */
let arsip = { tanggal: "", data: [] }; // laporan tanggal terpilih yang sudah diambil dari server
async function muatArsip() {
  const tanggal = tanggalLaporan || hariIni();
  if (arsip.tanggal === tanggal) return;
  arsip = { tanggal, data: [] };
  try {
    const data = await laporanTanggal(tanggal);
    if (arsip.tanggal !== tanggal) return;
    arsip.data = data;
    if (hal === "Laporan") tampil();
  } catch (err) { arsip.tanggal = ""; galat(err); }
}
function halamanLaporan() {
  const tanggal = tanggalLaporan || hariIni();
  // gabung dengan data langsung supaya laporan yang baru masuk ikut tampil
  const m = new Map((arsip.tanggal === tanggal ? arsip.data : []).map((r) => [r.id, r]));
  laporan.filter((r) => new Date(waktu(r)).toLocaleDateString("en-CA") === tanggal).forEach((r) => m.set(r.id, r));
  const data = [...m.values()].sort((a, b) => waktu(b) - waktu(a));
  const tabel = kelompokDas().map((g) => `<div class="card pratinjau"><h3>${esc(g.nama)}</h3><table><tr><th>Pos</th><th>Jam</th><th>cm</th><th>Status</th></tr>${g.daftar.map((p) => {
    const r = data.find((x) => x.posId === p.id && x.statusVerifikasi !== "revision");
    return `<tr><td>${esc(p.name)}</td><td>${r ? jam(waktu(r)) : "-"}</td><td><b>${r ? esc(r.tma) : "-"}</b></td><td>${pil(p, r?.tma)}</td></tr>`;
  }).join("")}</table></div>`).join("");
  return `<div class="beranda"><div class="card"><h2>Laporan TMA</h2><label for="tglLaporan">Tanggal laporan</label><input id="tglLaporan" type="date" max="${hariIni()}" value="${tanggal}"></div>${tabel}
    <div class="unduh"><button type="button" class="u-pdf" data-bagikan="pdf">Bagikan PDF</button><button type="button" class="u-excel" data-bagikan="excel">Unduh Excel</button><button type="button" class="u-csv" data-bagikan="csv">Unduh CSV</button></div></div>`;
}

/* ---------- BAGIKAN LAPORAN (admin) ---------- */
const hariIni = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD menurut jam perangkat
let tanggalLaporan = "";
const namaDas = (nama) => (/^das\b/i.test(nama) ? "DAS" + nama.slice(3) : "DAS " + nama.replace(/^sungai\s+/i, ""));
function kelompokDas() {
  const urut = (a) => [...a].sort((x, y) => diHulu(pos, x.id).length - diHulu(pos, y.id).length);
  const ada = new Set(sungai.map((s) => s.id));
  return [...sungai.map((s) => ({ id: s.id, nama: namaDas(s.nama), daftar: urut(pos.filter((p) => p.sungaiId === s.id)) })),
    { id: "tanpa", nama: "Belum masuk DAS", daftar: pos.filter((p) => !ada.has(p.sungaiId)) }].filter((g) => g.daftar.length);
}
const waktuLengkap = (t) => new Date(t).toLocaleString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });

function teksWa() {
  const titik = ["🟢", "🟡", "🟠", "🔴"];
  let naik = 0, kosong = 0, lawas = 0;
  const sejak = Date.now() - JAM_DATA_LAMA * 3600000;
  const blok = kelompokDas().map((g) => `*${g.nama.toUpperCase()}* (hulu ke hilir)\n` + g.daftar.map((p) => {
    const x = terkini(laporan, p);
    if (!x || x.waktu < sejak) {
      kosong++;
      // status tinggi yang sudah lama tetap disebut, agar tidak dikira aman
      const tinggi = x && tingkat(p, x.tma);
      if (tinggi) lawas++;
      return `⚪ ${p.name}: tidak ada laporan ${JAM_DATA_LAMA} jam terakhir` + (tinggi ? `\n   ⚠️ terakhir ${calcStatus(x.tma, p)} ${x.tma} cm (${tgl(x.waktu)}), segera cek` : "");
    }
    const t = tingkat(p, x.tma);
    if (t) naik++;
    const tanda = [basi(p, x) && "data terlambat", !x.cek && "belum diverifikasi"].filter(Boolean).join(", ");
    const kapan = new Date(x.waktu).toDateString() === new Date().toDateString() ? jam(x.waktu) : tgl(x.waktu);
    return `${titik[t]} ${p.name}: *${x.tma} cm* ${calcStatus(x.tma, p)} ${tren(x)} (${kapan})` + (tanda ? `\n   ⚠️ ${tanda}` : "");
  }).join("\n"));
  return `🌊 *LAPORAN TMA SIGAB*\n${waktuLengkap(Date.now())}\nKondisi ${JAM_DATA_LAMA} jam terakhir\n\n${blok.join("\n\n")}\n\nRingkasan: ${naik} pos Siaga ke atas, ${kosong} pos tanpa laporan ${JAM_DATA_LAMA} jam terakhir.` + (lawas ? `\n⚠️ ${lawas} pos terakhir Siaga ke atas belum terkonfirmasi.` : "");
}

// ambil seluruh laporan pada tanggal itu, tidak dibatasi 300 data di layar
async function laporanTanggal(tanggal) {
  const awal = new Date(tanggal + "T00:00:00"), akhir = new Date(awal);
  akhir.setDate(akhir.getDate() + 1);
  const snap = await getDocs(query(collection(db, "laporan_banjir"), where("waktuAmati", ">=", Timestamp.fromDate(awal)), where("waktuAmati", "<", Timestamp.fromDate(akhir)), orderBy("waktuAmati", "desc")));
  return isi(snap);
}
const VERIF = { approved: "Disetujui", revision: "Diminta revisi", pending: "Menunggu" };
function modelLaporan(tanggal, data) {
  const kol = (judul, lebar, kiri) => ({ judul, lebar, kiri });
  const kolom = [kol("No", 5), kol("Pos pantau", 24, true), kol("Jam", 9), kol("TMA (cm)", 10), kol("Status", 16), kol("Hujan (mm)", 10), kol("Kondisi", 11), kol("Verifikasi", 14), kol("Pelapor", 16, true), kol("Catatan", 30, true)];
  const sel = (no, p, r) => [no, p.name, jam(waktu(r)), Number(r.tma), calcStatus(r.tma, p), Number(r.rain || 0), r.condition || "-", VERIF[r.statusVerifikasi] || "Menunggu", r.reporterName || "-", r.note || ""];
  const ringkasan = [], riwayat = [];
  for (const g of kelompokDas()) {
    let tertinggi = -1, status = "-", naik = 0, kosong = 0;
    const baris = g.daftar.map((p, i) => {
      // laporan yang diminta revisi tidak dipakai sebagai kondisi pos
      const r = data.find((x) => x.posId === p.id && x.statusVerifikasi !== "revision");
      if (!r) { kosong++; return { sel: [i + 1, p.name, "-", "-", "Belum ada data", "-", "-", "-", "-", ""] }; }
      const t = tingkat(p, r.tma);
      if (t) naik++;
      if (t > tertinggi) { tertinggi = t; status = calcStatus(r.tma, p); }
      return { sel: sel(i + 1, p, r) };
    });
    ringkasan.push({ nama: g.nama.toUpperCase(), baris, ringkas: `Ringkasan: ${g.daftar.length} pos, tertinggi ${status}, ${naik} pos Siaga ke atas, ${kosong} pos belum melapor` });
    let no = 0;
    const semua = g.daftar.flatMap((p) => data.filter((r) => r.posId === p.id).reverse().map((r) => ({ sel: sel(++no, p, r) })));
    if (semua.length) riwayat.push({ nama: g.nama.toUpperCase(), baris: semua });
  }
  // laporan dari pos yang sudah dihapus tetap ikut di riwayat
  const lepas = data.filter((r) => !cari(r.posId)).reverse();
  if (lepas.length) riwayat.push({ nama: "POS SUDAH DIHAPUS", baris: lepas.map((r, i) => ({ sel: sel(i + 1, { name: r.posName || r.posId }, r) })) });
  const hari = new Date(tanggal + "T00:00:00").toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const periode = `Periode: ${hari} · dibuat ${waktuLengkap(Date.now())}`;
  return { judul: "LAPORAN TINGGI MUKA AIR (TMA) - SIGAB SDABMBK", periode, lembar: [{ nama: "Ringkasan", kolom, kelompok: ringkasan }, { nama: "Riwayat", kolom, kelompok: riwayat }] };
}

function unduh(blob, nama) {
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url;
  a.download = nama;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
async function bagikan(jenis) {
  if (!admin()) return;
  if (jenis === "wa") { window.open("https://wa.me/?text=" + encodeURIComponent(teksWa()), "_blank", "noopener"); return; }
  const tanggal = tanggalLaporan || hariIni();
  const model = modelLaporan(tanggal, await laporanTanggal(tanggal));
  if (jenis === "csv") return unduh(buatCsv(model), `laporan-tma-${tanggal}.csv`);
  if (jenis === "excel") return unduh(buatXlsx(model), `laporan-tma-${tanggal}.xlsx`);
  const nama = `laporan-tma-${tanggal}.pdf`, blob = buatPdf(model), file = new File([blob], nama, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: "Laporan TMA SIGAB" }); return; }
    catch (err) { if (err.name === "AbortError") return; }
  }
  unduh(blob, nama);
}
document.addEventListener("change", (e) => { if (e.target.id === "tglLaporan") { tanggalLaporan = e.target.value; e.target.blur(); tampil(); } });
