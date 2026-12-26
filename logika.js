// Fungsi murni: tidak menyentuh Firebase maupun DOM.
export const NAMA = ["AMAN", "SIAGA", "WASPADA", "AWAS"];
export const batas = (p) => [p?.siaga ?? 80, p?.waspada ?? 121, p?.awas ?? 161];
export const tingkat = (p, tma) => batas(p).filter((b) => tma >= b).length;
export const calcStatus = (tma, p) => (p ? NAMA[tingkat(p, tma)] : "AMAN");

export const milidetik = (t) => (t?.toMillis ? t.toMillis() : 0);
export const waktu = (r) => milidetik(r.waktuAmati) || milidetik(r.createdAt);

// Laporan satu pos, terbaru dulu. Yang diminta revisi tidak dihitung.
export const dataPos = (laporan, posId) =>
  laporan.filter((r) => r.posId === posId && r.statusVerifikasi !== "revision")
    .sort((a, b) => waktu(b) - waktu(a));

export function terkini(laporan, p) {
  const d = dataPos(laporan, p.id);
  if (d[0]) return { tma: d[0].tma, waktu: waktu(d[0]), oleh: d[0].reporterName || "", cek: d[0].statusVerifikasi === "approved", sebelum: d[1]?.tma };
  // data lama yang tersimpan di dokumen pos
  if (p.latestTma != null) return { tma: p.latestTma, waktu: milidetik(p.updatedAt), oleh: "", cek: true };
  return null;
}
export const tren = (x) => (x?.sebelum == null ? "tren belum diketahui" : x.tma > x.sebelum ? "↑ naik" : x.tma < x.sebelum ? "↓ turun" : "→ tetap");

// Semua pos di hulu posId beserta jumlah waktu tempuhnya
export function diHulu(pos, posId) {
  const hasil = [], lewat = new Set([posId]);
  (function naik(id, min, maks, tahu, uji) {
    pos.filter((p) => p.hilirId === id && !lewat.has(p.id)).forEach((p) => {
      lewat.add(p.id);
      const t = tahu && p.tempuhMin > 0 && p.tempuhMaks >= p.tempuhMin;
      const h = { p, tahu: t, min: t ? min + p.tempuhMin : 0, maks: t ? maks + p.tempuhMaks : 0, uji: uji || p.tempuhSumber !== "riwayat" };
      hasil.push(h);
      naik(p.id, h.min, h.maks, t, h.uji);
    });
  })(posId, 0, 0, true, false);
  return hasil;
}

export function peringatan(pos, laporan, posId) {
  return diHulu(pos, posId).map((h) => {
    const x = terkini(laporan, h.p);
    if (!x || !tingkat(h.p, x.tma)) return null;
    return { ...h, x, tiba: h.tahu ? [x.waktu + h.min * 60000, x.waktu + h.maks * 60000] : null };
  }).filter(Boolean).sort((a, b) => (a.tiba?.[0] ?? 0) - (b.tiba?.[0] ?? 0));
}

// Peringatan hulu dianggap data lama setelah 6 jam, atau 1 jam setelah perkiraan tiba bila itu lebih lambat
export const dataLama = (h, kini = Date.now()) => kini > Math.max(h.x.waktu + 6 * 3600000, (h.tiba?.[1] ?? 0) + 3600000);

// Angka yang perlu dipastikan: berubah 100 cm atau lebih dari laporan 6 jam terakhir, atau lebih dari 2x batas Awas
export const janggal = (tma, p, x, kini = Date.now()) =>
  (!!x && kini - x.waktu <= 6 * 3600000 && Math.abs(tma - x.tma) >= 100) || tma > 2 * batas(p)[2];

// Sungai yang boleh dibaca pemantau: sungai posnya + sungai yang mengalir ke posnya
export function aksesSungai(pos, posIds) {
  const set = new Set();
  posIds.forEach((id) => {
    const p = pos.find((q) => q.id === id);
    if (!p) return;
    [p, ...diHulu(pos, id).map((h) => h.p)].forEach((q) => q.sungaiId && set.add(q.sungaiId));
  });
  return [...set];
}
