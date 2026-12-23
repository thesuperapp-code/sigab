import { firebaseConfig } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, collection, query, where, orderBy, limit,
  onSnapshot, addDoc, updateDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const el = (id) => document.getElementById(id);

let currentUser = null;
let currentProfile = null;
let posMap = new Map();
let latestReports = [];
let unsubs = [];

function clearSubs() {
  unsubs.forEach((fn) => fn());
  unsubs = [];
}

function calcStatus(tma, pos) {
  if (!pos) return "AMAN";
  if (tma >= (pos.awas ?? 161)) return "AWAS";
  if (tma >= (pos.waspada ?? 121)) return "WASPADA";
  if (tma >= (pos.siaga ?? 80)) return "SIAGA";
  return "AMAN";
}

// Kompres foto ke JPEG kecil agar muat aman di dokumen Firestore (tanpa Storage)
async function fileToCompactDataUrl(file, maxWidth = 480, quality = 0.55) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxWidth / bitmap.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  let dataUrl = canvas.toDataURL("image/jpeg", quality);
  if (dataUrl.length > 350000) {
    dataUrl = canvas.toDataURL("image/jpeg", 0.35);
  }
  if (dataUrl.length > 650000) {
    throw new Error("Ukuran foto masih terlalu besar setelah dikompres. Coba foto ulang.");
  }
  return dataUrl;
}

// LOGIN
el("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  el("loginMsg").textContent = "Memverifikasi akun SIGAB...";
  try {
    await signInWithEmailAndPassword(auth, el("loginEmail").value.trim(), el("loginPassword").value);
    el("loginMsg").textContent = "";
  } catch (err) {
    el("loginMsg").textContent = "Login gagal: " + err.message;
  }
});

el("btnLogout").addEventListener("click", () => signOut(auth));

onAuthStateChanged(auth, async (user) => {
  clearSubs();
  currentUser = user;
  if (!user) {
    el("loginView").classList.remove("hidden");
    el("pemantauView").classList.add("hidden");
    el("adminView").classList.add("hidden");
    el("roleBadge").classList.add("hidden");
    el("btnLogout").classList.add("hidden");
    el("subTitle").textContent = "Sistem Siaga & Pemantau Banjir";
    return;
  }

  const snap = await getDoc(doc(db, "users", user.uid));
  currentProfile = snap.exists() ? snap.data() : { role: "pemantau", name: user.email };

  el("loginView").classList.add("hidden");
  el("roleBadge").textContent = currentProfile.role;
  el("roleBadge").classList.remove("hidden");
  el("btnLogout").classList.remove("hidden");
  el("subTitle").textContent = currentProfile.name || user.email;

  startPosListener();
  if (currentProfile.role === "admin") {
    el("adminView").classList.remove("hidden");
    el("pemantauView").classList.add("hidden");
    startAdminListeners();
  } else {
    el("pemantauView").classList.remove("hidden");
    el("adminView").classList.add("hidden");
    startPemantauListeners();
  }
});

function startPosListener() {
  const unsub = onSnapshot(collection(db, "pos_pantau"), (snap) => {
    posMap.clear();
    const select = el("posSelect");
    const prevVal = select ? select.value : "";
    if (select) select.innerHTML = "";

    let alertCount = 0;
    snap.forEach((d) => {
      const data = { id: d.id, ...d.data() };
      posMap.set(d.id, data);
      if (data.latestStatus === "WASPADA" || data.latestStatus === "AWAS") alertCount++;

      if (select) {
        const opt = document.createElement("option");
        opt.value = d.id;
        opt.textContent = `${data.name} (${data.latestStatus || "AMAN"})`;
        select.appendChild(opt);
      }
    });

    if (select) {
      if (currentProfile?.posId && posMap.has(currentProfile.posId) && !prevVal) {
        select.value = currentProfile.posId;
      } else if (prevVal && posMap.has(prevVal)) {
        select.value = prevVal;
      }
    }

    if (el("kpiPos")) el("kpiPos").textContent = posMap.size;
    if (el("kpiAlert")) el("kpiAlert").textContent = alertCount;
    renderHeroPos();
  });
  unsubs.push(unsub);
}

function renderHeroPos() {
  const select = el("posSelect");
  if (!select || !el("heroTma")) return;
  const pos = posMap.get(select.value);
  if (!pos) return;
  const status = pos.latestStatus || "AMAN";
  el("heroTma").textContent = pos.latestTma ?? 0;
  el("heroRain").textContent = pos.latestRain ?? 0;
  el("heroTime").textContent = pos.updatedAt?.toDate
    ? pos.updatedAt.toDate().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) + " WIB"
    : "-";
  el("heroBadge").textContent = status;
  el("heroBadge").className = `pill ${status}`;
}

el("posSelect").addEventListener("change", renderHeroPos);

function startPemantauListeners() {
  const q = query(
    collection(db, "laporan_banjir"),
    where("uid", "==", currentUser.uid),
    orderBy("createdAt", "desc"),
    limit(10)
  );
  const unsub = onSnapshot(q, (snap) => {
    const rows = [];
    snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
    el("myHistory").innerHTML = rows.length
      ? rows.map((r) => `
          <div class="item">
            <div>
              <strong>${r.posName || r.posId}</strong> • TMA ${r.tma} cm (${r.rain || 0} mm)
              <div class="muted">${r.condition || "-"} • ${r.note || ""}</div>
            </div>
            <span class="badge" style="background:#e2e8f0;color:#0f172a;">${r.statusVerifikasi}</span>
          </div>`).join("")
      : `<p class="muted">Belum ada laporan.</p>`;
  });
  unsubs.push(unsub);
}

el("laporanForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const posId = el("posSelect").value;
  const pos = posMap.get(posId);
  const tma = Number(el("inpTma").value);
  const rain = Number(el("inpRain").value || 0);
  const statusAuto = calcStatus(tma, pos);

  el("formMsg").textContent = "Mengirim laporan ke SIGAB...";
  try {
    let photoDataUrl = "";
    const file = el("inpPhoto").files[0];
    if (file) {
      photoDataUrl = await fileToCompactDataUrl(file);
    }

    await addDoc(collection(db, "laporan_banjir"), {
      uid: currentUser.uid,
      reporterName: currentProfile.name || currentUser.email,
      posId,
      posName: pos?.name || posId,
      tma,
      rain,
      condition: el("inpCondition").value,
      note: el("inpNote").value.trim(),
      photoDataUrl,
      statusAuto,
      statusVerifikasi: "pending",
      createdAt: serverTimestamp()
    });

    el("inpNote").value = "";
    el("inpPhoto").value = "";
    el("formMsg").textContent = `Terkirim (Status otomatis: ${statusAuto}, menunggu verifikasi admin).`;
  } catch (err) {
    el("formMsg").textContent = "Gagal kirim: " + err.message;
  }
});

function startAdminListeners() {
  const q = query(collection(db, "laporan_banjir"), orderBy("createdAt", "desc"), limit(100));
  const unsub = onSnapshot(q, (snap) => {
    latestReports = [];
    snap.forEach((d) => latestReports.push({ id: d.id, ...d.data() }));

    const pending = latestReports.filter((r) => r.statusVerifikasi === "pending");
    el("kpiPending").textContent = pending.length;
    el("kpiTotal").textContent = latestReports.length;

    el("verifyQueue").innerHTML = pending.length
      ? pending.map((r) => `
          <div class="item">
            <div style="display:flex;gap:10px;align-items:center;">
              ${r.photoDataUrl ? `<img class="thumb" src="${r.photoDataUrl}" alt="foto pos" />` : ""}
              <div>
                <strong>${r.posName || r.posId}</strong>
                <div class="muted">TMA ${r.tma} cm • ${r.statusAuto} • ${r.reporterName || ""}</div>
                <div class="muted">${r.note || ""}</div>
                <div class="actions">
                  <button class="btn-ok" data-act="approved" data-id="${r.id}" data-pos="${r.posId}" data-tma="${r.tma}" data-rain="${r.rain || 0}">Setujui</button>
                  <button class="btn-warn" data-act="revision" data-id="${r.id}">Revisi</button>
                </div>
              </div>
            </div>
          </div>`).join("")
      : `<p class="muted">Tidak ada antrean pending.</p>`;
  });
  unsubs.push(unsub);
}

el("verifyQueue").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const { act, id, pos, tma, rain } = btn.dataset;

  await updateDoc(doc(db, "laporan_banjir", id), {
    statusVerifikasi: act,
    verifiedBy: currentUser.uid,
    verifiedAt: serverTimestamp()
  });

  if (act === "approved" && pos) {
    const posData = posMap.get(pos);
    const numTma = Number(tma);
    await updateDoc(doc(db, "pos_pantau", pos), {
      latestTma: numTma,
      latestRain: Number(rain),
      latestStatus: calcStatus(numTma, posData),
      updatedAt: serverTimestamp()
    });
  }
});

el("btnExportCsv").addEventListener("click", () => {
  const header = ["id", "pos", "tma_cm", "hujan_mm", "kondisi", "status_auto", "verifikasi", "pelapor"];
  const lines = [header.join(",")];
  latestReports.forEach((r) => {
    lines.push([
      r.id,
      `"${(r.posName || r.posId || "").replace(/"/g, '""')}"`,
      r.tma ?? "",
      r.rain ?? "",
      `"${(r.condition || "").replace(/"/g, '""')}"`,
      r.statusAuto ?? "",
      r.statusVerifikasi ?? "",
      `"${(r.reporterName || "").replace(/"/g, '""')}"`
    ].join(","));
  });
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `sigab-rekap-banjir-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});
