// Pembuat berkas laporan (Excel dan PDF) tanpa pustaka luar, jadi tetap jalan saat offline.
// model: { judul, periode, lembar: [{ nama, kolom: [{ judul, lebar, kiri }], kelompok: [{ nama, baris: [{ sel: [], status }], ringkas }] }] }
const WARNA = { AMAN: ["DFF6E6", "126B32"], SIAGA: ["FFF1B8", "705500"], WASPADA: ["FFDCC2", "8A3800"], AWAS: ["FFD3D3", "8F0F0F"] };
const bersih = (s) => String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

/* ---------- ZIP (tanpa kompresi) ---------- */
const TABEL = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = (b) => { let c = ~0; for (const x of b) c = TABEL[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
function zip(berkas) {
  const enc = new TextEncoder(), bagian = [], daftar = [];
  let posisi = 0;
  const kepala = (ukuran, isi) => { const v = new DataView(new ArrayBuffer(ukuran)); isi.forEach(([at, n, val]) => (n === 2 ? v.setUint16(at, val, true) : v.setUint32(at, val, true))); return new Uint8Array(v.buffer); };
  for (const [nama, teks] of berkas) {
    const n = enc.encode(nama), d = enc.encode(teks), crc = crc32(d);
    const umum = (g) => [[g, 2, 20], [g + 2, 2, 0x800], [g + 8, 4, 0x00210000], [g + 10, 4, crc], [g + 14, 4, d.length], [g + 18, 4, d.length], [g + 22, 2, n.length]];
    bagian.push(kepala(30, [[0, 4, 0x04034b50], ...umum(4)]), n, d);
    daftar.push(kepala(46, [[0, 4, 0x02014b50], [4, 2, 20], ...umum(6), [42, 4, posisi]]), n);
    posisi += 30 + n.length + d.length;
  }
  const panjang = daftar.reduce((a, b) => a + b.length, 0);
  const akhir = kepala(22, [[0, 4, 0x06054b50], [8, 2, berkas.length], [10, 2, berkas.length], [12, 4, panjang], [16, 4, posisi]]);
  return [...bagian, ...daftar, akhir];
}

/* ---------- EXCEL ---------- */
const xml = (s) => bersih(s).replace(/[&<>"]/g, (c) => "&#" + c.charCodeAt(0) + ";");
const huruf = (i) => String.fromCharCode(65 + i);
const STATUS = Object.keys(WARNA);
function gaya() {
  const font = (warna, tebal, ukuran = 10) => `<font>${tebal ? "<b/>" : ""}<sz val="${ukuran}"/><color rgb="FF${warna}"/><name val="Arial"/></font>`;
  const isi = (w) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${w}"/><bgColor indexed="64"/></patternFill></fill>`;
  const fonts = [font("1C1C28"), font("1C1C28", true, 14), font("1C1C28", true), font("FFFFFF", true), ...STATUS.map((s) => font(WARNA[s][1], true))];
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>', isi("ECEAF6"), isi("3A2394"), isi("F6F5FB"), ...STATUS.map((s) => isi(WARNA[s][0]))];
  const xf = (f, p, b, h) => `<xf numFmtId="0" fontId="${f}" fillId="${p}" borderId="${b}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${h}" vertical="center" wrapText="1"/></xf>`;
  // 0 biasa, 1 judul, 2 periode, 3 kepala, 4 pita DAS, 5 tengah, 6 kiri, 7 ringkasan, 8+ status
  const xfs = [xf(0, 0, 0, "general"), xf(1, 0, 0, "center"), xf(0, 0, 0, "center"), xf(2, 2, 1, "center"), xf(3, 3, 1, "left"), xf(0, 0, 1, "center"), xf(0, 0, 1, "left"), xf(2, 4, 1, "left"), ...STATUS.map((_, i) => xf(4 + i, 5 + i, 1, "center"))];
  const sisi = ["left", "right", "top", "bottom"].map((s) => `<${s} style="thin"><color rgb="FFC9C6DC"/></${s}>`).join("");
  return `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="${fonts.length}">${fonts.join("")}</fonts><fills count="${fills.length}">${fills.join("")}</fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${sisi}<diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}
function lembarXml(model, L) {
  const n = L.kolom.length, baris = [], gabung = [];
  const sel = (r, i, v, s) => (typeof v === "number" ? `<c r="${huruf(i)}${r}" s="${s}"><v>${v}</v></c>` : `<c r="${huruf(i)}${r}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`);
  const tambah = (isi, tinggi) => baris.push(`<row r="${baris.length + 1}"${tinggi ? ` ht="${tinggi}" customHeight="1"` : ""}>${isi(baris.length + 1)}</row>`);
  const penuh = (teks, s, tinggi) => { tambah((r) => Array.from({ length: n }, (_, i) => sel(r, i, i ? "" : teks, s)).join(""), tinggi); gabung.push(`A${baris.length}:${huruf(n - 1)}${baris.length}`); };
  penuh(model.judul, 1, 22); penuh(model.periode, 2); tambah(() => "");
  tambah((r) => L.kolom.map((k, i) => sel(r, i, k.judul, 3)).join(""), 20);
  for (const g of L.kelompok) {
    penuh(g.nama, 4, 18);
    g.baris.forEach((b) => tambah((r) => b.sel.map((v, i) => sel(r, i, v, L.kolom[i].judul === "Status" && STATUS.includes(v) ? 8 + STATUS.indexOf(v) : L.kolom[i].kiri ? 6 : 5)).join("")));
    if (g.ringkas) penuh(g.ringkas, 7);
  }
  return `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${L.kolom.map((k, i) => `<col min="${i + 1}" max="${i + 1}" width="${k.lebar}" customWidth="1"/>`).join("")}</cols><sheetData>${baris.join("")}</sheetData><mergeCells count="${gabung.length}">${gabung.map((g) => `<mergeCell ref="${g}"/>`).join("")}</mergeCells><pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}
export function buatXlsx(model) {
  const x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", T = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
  const L = model.lembar;
  const rel = (daftar) => `${x}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${daftar.map(([jenis, target], i) => `<Relationship Id="rId${i + 1}" Type="${R}/${jenis}" Target="${target}"/>`).join("")}</Relationships>`;
  return new Blob(zip([
    ["[Content_Types].xml", `${x}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${T}sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${T}styles+xml"/>${L.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${T}worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", rel([["officeDocument", "xl/workbook.xml"]])],
    ["xl/workbook.xml", `${x}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets>${L.map((l, i) => `<sheet name="${xml(l.nama)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><definedNames>${L.map((l, i) => `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${xml(l.nama)}'!$4:$4</definedName>`).join("")}</definedNames></workbook>`],
    ["xl/_rels/workbook.xml.rels", rel([...L.map((_, i) => ["worksheet", `worksheets/sheet${i + 1}.xml`]), ["styles", "styles.xml"]])],
    ["xl/styles.xml", x + gaya()],
    ...L.map((l, i) => [`xl/worksheets/sheet${i + 1}.xml`, x + lembarXml(model, l)])
  ]), { type: T + "sheet" });
}

/* ---------- CSV (seluruh riwayat pada tanggal itu) ---------- */
export function buatCsv(model) {
  const L = model.lembar[1];
  // awalan ' mencegah isian teks dibaca Excel sebagai rumus
  const sel = (v) => { let s = bersih(v); if (/^[=+\-@\t\r]./.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const baris = [["DAS", ...L.kolom.map((k) => k.judul)], ...L.kelompok.flatMap((g) => g.baris.map((b) => [g.nama, ...b.sel]))];
  return new Blob(["\ufeff" + baris.map((b) => b.map(sel).join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" });
}

/* ---------- PDF (A4 mendatar, hanya lembar pertama) ---------- */
export function buatPdf(model) {
  const L = model.lembar[0], W = 842, H = 595, M = 28, UK = 8, halaman = [];
  const total = L.kolom.reduce((a, k) => a + k.lebar, 0), lebar = L.kolom.map((k) => (k.lebar / total) * (W - 2 * M));
  // huruf di luar Latin-1 (panah, emoji) tidak didukung font bawaan PDF
  const aman = (s) => bersih(s).replace(/[–—]/g, "-").replace(/[^\x20-\x7E\xA0-\xFF]/g, "").trim();
  // perkiraan lebar huruf Helvetica, sengaja agak longgar
  const ukur = (s, u, tebal) => [...s].reduce((a, c) => a + (/[ .,:;'!|ijlI]/.test(c) ? 0.3 : /[MW]/.test(c) ? 0.92 : /[A-Z0-9mw]/.test(c) ? 0.68 : 0.54), 0) * u * (tebal ? 1.05 : 1);
  const lipat = (s, maks, tebal) => {
    const out = [""];
    for (const kata of aman(s).split(/\s+/)) {
      const coba = out.at(-1) ? out.at(-1) + " " + kata : kata;
      if (ukur(coba, UK, tebal) <= maks) { out[out.length - 1] = coba; continue; }
      if (out.at(-1)) out.push("");
      for (const h of kata) { if (ukur(out.at(-1) + h, UK, tebal) > maks) out.push(""); out[out.length - 1] += h; }
    }
    return out;
  };
  const rgb = (h) => [0, 2, 4].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255).toFixed(3)).join(" ");
  let isi, y;
  const teks = (s, x, atas, u = UK, tebal = false, warna = "1C1C28") => isi.push(`BT /F${tebal ? 2 : 1} ${u} Tf ${rgb(warna)} rg ${x.toFixed(1)} ${(H - atas).toFixed(1)} Td (${aman(s).replace(/[\\()]/g, "\\$&")}) Tj ET`);
  const kotak = (x, atas, w, h, latar) => isi.push(`${latar ? rgb(latar) + " rg " : ""}0.788 0.776 0.863 RG 0.6 w ${x.toFixed(1)} ${(H - atas - h).toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re ${latar ? "B" : "S"}`);
  const baris = (sel, opsi = {}) => {
    const pecah = sel.map((v, i) => lipat(String(v), lebar[i] - 7, opsi.tebal || opsi.status === v));
    const h = Math.max(...pecah.map((p) => p.length)) * 10 + 6;
    let x = M;
    pecah.forEach((p, i) => {
      const w = WARNA[sel[i]] && L.kolom[i].judul === "Status" ? WARNA[sel[i]] : null;
      kotak(x, y, lebar[i], h, w ? w[0] : opsi.latar);
      p.forEach((t, j) => teks(t, x + 3.5, y + 11 + j * 10, UK, opsi.tebal || !!w, w ? w[1] : "1C1C28"));
      x += lebar[i];
    });
    y += h;
  };
  const pita = (s, latar, warna) => { kotak(M, y, W - 2 * M, 17, latar); teks(s, M + 5, y + 12, 9, true, warna); y += 17; };
  const baru = () => {
    isi = []; halaman.push(isi); y = M;
    teks(model.judul, M, y + 12, 14, true); teks(model.periode, M, y + 27, 9); y += 38;
    baris(L.kolom.map((k) => k.judul), { tebal: true, latar: "ECEAF6" });
  };
  const muat = (h) => { if (y + h > H - M) baru(); };
  baru();
  for (const g of L.kelompok) {
    muat(60); pita(g.nama, "3A2394", "FFFFFF");
    for (const b of g.baris) { muat(46); baris(b.sel); }
    if (g.ringkas) { muat(20); pita(g.ringkas, "F6F5FB", "1C1C28"); }
    y += 6;
  }
  halaman.forEach((h, i) => { isi = h; teks(`Halaman ${i + 1} dari ${halaman.length}`, W - M - 80, H - 14, 8); });

  // susun berkas: 1 katalog, 2 daftar halaman, 3-4 font, lalu pasangan halaman + isi
  const obj = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${halaman.length} /Kids [${halaman.map((_, i) => `${5 + i * 2} 0 R`).join(" ")}] >>`,
    ...["Helvetica", "Helvetica-Bold"].map((f) => `<< /Type /Font /Subtype /Type1 /BaseFont /${f} /Encoding /WinAnsiEncoding >>`)];
  halaman.forEach((h, i) => {
    const s = h.join("\n");
    obj.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`, `<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  });
  let pdf = "%PDF-1.4\n";
  const letak = obj.map((o, i) => { const at = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = pdf.length;
  pdf += `xref\n0 ${obj.length + 1}\n0000000000 65535 f \n${letak.map((a) => String(a).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${obj.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([Uint8Array.from(pdf, (c) => c.charCodeAt(0))], { type: "application/pdf" });
}
