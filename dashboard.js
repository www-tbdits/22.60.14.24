import { db } from "./firebase-config.js";
import {
  collection, doc, getDocs, getDoc, setDoc, deleteDoc, updateDoc, writeBatch
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const SESSION_KEY = "rosterflow_session";
const sessionRaw = sessionStorage.getItem(SESSION_KEY);
if (!sessionRaw) {
  window.location.href = "index.html";
}
let currentUser = JSON.parse(sessionRaw);

const DEFAULT_TIMINGS = {
  GENERAL: "10:00 AM - 6:00 PM",
  EVENING: "2:00 PM - 10:00 PM",
  NIGHT: "10:00 PM - 6:00 AM",
  FRI_SPECIAL: "3:00 PM - 11:00 PM",
  OFF: "Day Off"
};

const SHIFT_LABELS = {
  GENERAL: "General",
  EVENING: "Evening",
  NIGHT: "Night",
  FRI_SPECIAL: "Fri 3-11 PM",
  OFF: "OFF"
};

let activeMonth = "2027-01";
let state = {
  employees: [],
  timings: { ...DEFAULT_TIMINGS },
  roster: [],
  submissions: []
};

function formatDateDDMMYYYY(isoDate) {
  if (!isoDate) return "";
  const parts = String(isoDate).split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

function formatReadableTimestamp(dateObjOrStr) {
  const d = dateObjOrStr instanceof Date ? dateObjOrStr : new Date(dateObjOrStr);
  if (Number.isNaN(d.getTime())) return String(dateObjOrStr || "");
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  const dayShort = d.toLocaleDateString("en-US", { weekday: "short" });
  const time12 = d.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true
  });
  return `${dd}-${mm}-${yyyy} (${dayShort}) ${time12}`;
}

function formatMonthTitle(ym) {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, (m || 1) - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function shiftMonthStr(ym, delta) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, (m || 1) - 1 + delta, 1);
  const clampedYear = Math.min(2056, Math.max(2027, d.getFullYear()));
  return `${clampedYear}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function getDaysInMonth(ym) {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m, 0).getDate();
}

function generateMonthRoster(staffList, ym) {
  const [year, month] = ym.split("-").map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();
  const rows = [];
  const baseCycle = ["GENERAL", "EVENING", "NIGHT"];

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const dow = new Date(`${dateStr}T00:00:00`).getDay();
    const dayName = new Date(`${dateStr}T00:00:00`).toLocaleDateString("en-US", { weekday: "short" });
    const weekIdx = Math.floor((day - 1) / 7);

    staffList.forEach((emp, idx) => {
      const cycleShift = baseCycle[(idx + weekIdx) % 3];
      let shift = cycleShift;
      if (dow === 5) {
        if (cycleShift === "NIGHT") shift = "FRI_SPECIAL";
        else if (cycleShift === "EVENING") shift = "GENERAL";
        else shift = "OFF";
      }
      rows.push({ id: `${dateStr}_${emp.id}`, date: dateStr, dayName, empId: emp.id, empName: emp.name, shift });
    });
  }
  return rows;
}

function showToast(msg, isError = false) {
  const el = document.getElementById("toast");
  document.getElementById("toastText").textContent = msg;
  document.getElementById("toastDot").className = `h-2.5 w-2.5 rounded-full shrink-0 ${isError ? "bg-rose-400" : "bg-teal-400"}`;
  el.classList.remove("hidden");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.add("hidden"), 3200);
}

// Header & Role Setup
const isAdmin = currentUser.role === "admin";
document.getElementById("navHomeBtn").textContent = isAdmin ? "Admin Panel" : "Home";

const badgeText = `${currentUser.name} (${currentUser.id})`;
document.getElementById("userBadgeName").textContent = badgeText;
document.getElementById("userBadgeRole").textContent = currentUser.role;
document.getElementById("userBadgeNameDropdown").textContent = badgeText;
document.getElementById("userBadgeRoleDropdown").textContent = currentUser.role;
document.getElementById("userAvatarInitial").textContent = (currentUser.name || "U").charAt(0).toUpperCase();
document.getElementById("dbStatusBadge").innerHTML = `<span class="h-1.5 w-1.5 rounded-full bg-emerald-400"></span> Firebase Connected`;

document.querySelectorAll(".admin-only").forEach(el => el.classList.toggle("hidden", !isAdmin));
document.getElementById("adminHomeView").classList.toggle("hidden", !isAdmin);
document.getElementById("employeeHomeView").classList.toggle("hidden", isAdmin);

setInterval(() => {
  const el = document.getElementById("clockDisplay");
  if (el) el.textContent = formatReadableTimestamp(new Date());
}, 1000);

// Load Data from Firestore
async function loadFromFirestore() {
  try {
    const [empSnap, timingSnap, subSnap, rosterSnap] = await Promise.all([
      getDocs(collection(db, "employees")),
      getDoc(doc(db, "settings", "timings")),
      getDocs(collection(db, "submissions")),
      getDocs(collection(db, "roster"))
    ]);

    state.employees = empSnap.docs.map(d => d.data());
    if (timingSnap.exists()) state.timings = { ...DEFAULT_TIMINGS, ...timingSnap.data() };
    state.submissions = subSnap.docs.map(d => d.data()).sort((a, b) => (b.id || "").localeCompare(a.id || ""));
    state.roster = rosterSnap.docs.map(d => d.data());

    // সিলেক্টেড মাসের রোস্টার না থাকলে অটো তৈরি করে Firestore-এ সেভ করবে
    await ensureMonthRosterExists(activeMonth);
    renderAll();
  } catch (err) {
    console.error(err);
    showToast("Failed to load data from Firestore.", true);
  }
}

async function ensureMonthRosterExists(ym) {
  const staff = state.employees.filter(e => e.role === "employee");
  if (!staff.length) return;
  const exists = state.roster.some(r => r.date.startsWith(ym));
  if (!exists) {
    const generated = generateMonthRoster(staff, ym);
    const batch = writeBatch(db);
    generated.forEach(r => batch.set(doc(db, "roster", r.id), r));
    await batch.commit();
    state.roster.push(...generated);
  }
}

// Profile Dropdown & Logout
window.toggleProfileMenu = (e) => { e.stopPropagation(); document.getElementById("profileDropdown")?.classList.toggle("hidden"); };
window.closeProfileMenu = () => document.getElementById("profileDropdown")?.classList.add("hidden");
document.addEventListener("click", (e) => {
  const btn = document.getElementById("profileMenuBtn");
  const menu = document.getElementById("profileDropdown");
  if (menu && btn && !btn.contains(e.target) && !menu.contains(e.target)) menu.classList.add("hidden");
});
window.logoutUser = () => {
  sessionStorage.removeItem(SESSION_KEY);
  window.location.href = "index.html";
};

// Change Password
window.openPasswordModal = () => {
  document.getElementById("changePasswordForm").reset();
  document.getElementById("passwordModal").classList.remove("hidden");
};
window.closePasswordModal = () => document.getElementById("passwordModal").classList.add("hidden");

document.getElementById("changePasswordForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const oldPass = document.getElementById("oldPasswordInput").value.trim();
  const newPass = document.getElementById("newPasswordInput").value.trim();
  const confirmPass = document.getElementById("confirmPasswordInput").value.trim();

  if (newPass.length < 3) return showToast("New password must be at least 3 characters.", true);
  if (newPass !== confirmPass) return showToast("New passwords do not match!", true);
  if (String(currentUser.password) !== oldPass) return showToast("Current password is incorrect!", true);

  try {
    await updateDoc(doc(db, "employees", currentUser.id), { password: newPass });
    currentUser.password = newPass;
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(currentUser));
    window.closePasswordModal();
    showToast("Password updated in Firestore!");
  } catch (err) {
    console.error(err);
    showToast("Failed to update password.", true);
  }
});

// Month Sync
window.syncMonthAcrossViews = async (ym) => {
  if (!ym) return;
  activeMonth = ym;
  ["empHomeMonth", "rosterMonth", "myReportMonth", "matrixMonth"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = ym;
  });
  await ensureMonthRosterExists(ym);
  window.renderEmployeeHome();
  window.renderRosterTable();
  window.renderMyReport();
  renderMatrix();
};

window.shiftHomeMonth = (delta) => window.syncMonthAcrossViews(shiftMonthStr(activeMonth, delta));
window.shiftRosterMonth = (delta) => window.syncMonthAcrossViews(shiftMonthStr(activeMonth, delta));
window.shiftMatrixMonth = (delta) => window.syncMonthAcrossViews(shiftMonthStr(activeMonth, delta));

// Tabs
function switchTab(tabName) {
  document.querySelectorAll(".tab-panel").forEach(p => p.classList.add("hidden"));
  document.getElementById(`tab-${tabName}`).classList.remove("hidden");
  document.querySelectorAll(".nav-tab").forEach(btn => {
    const active = btn.dataset.tab === tabName;
    btn.className = `nav-tab px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
      active ? "bg-teal-500 text-slate-950" : "text-slate-300 hover:bg-slate-700 hover:text-white"
    }`;
  });
}
document.querySelectorAll(".nav-tab").forEach(btn => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));

// Admin KPIs & Employee CRUD
function renderKPIs() {
  if (!isAdmin) return;
  document.getElementById("kpiStaff").textContent = state.employees.filter(e => e.role === "employee").length;
  document.getElementById("kpiSubmissions").textContent = state.submissions.length;
  document.getElementById("kpiPending").textContent = state.submissions.filter(s => s.status !== "Approved").length;
}

function renderEmployees() {
  if (!isAdmin) return;
  document.getElementById("employeeTableBody").innerHTML = state.employees.map(emp => `
    <tr>
      <td class="py-2.5 px-2 font-mono font-semibold text-slate-700">${emp.id}</td>
      <td class="py-2.5 px-2 font-medium text-slate-900">${emp.name}</td>
      <td class="py-2.5 px-2 text-slate-500">${emp.email}</td>
      <td class="py-2.5 px-2"><span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${emp.role === "admin" ? "bg-slate-900 text-white" : "bg-teal-50 text-teal-700 border border-teal-200"}">${emp.role}</span></td>
      <td class="py-2.5 px-2 text-right">
        <button onclick="window.editEmployee('${emp.id}')" class="text-teal-700 hover:underline mr-2 font-semibold">Edit</button>
        <button onclick="window.deleteEmployee('${emp.id}')" class="text-rose-600 hover:underline font-semibold">Delete</button>
      </td>
    </tr>
  `).join("");
}

window.resetEmployeeForm = () => { document.getElementById("empEditId").value = ""; document.getElementById("employeeForm").reset(); };
window.editEmployee = (id) => {
  const emp = state.employees.find(e => e.id === id);
  if (!emp) return;
  document.getElementById("empEditId").value = emp.id;
  document.getElementById("empName").value = emp.name;
  document.getElementById("empCode").value = emp.id;
  document.getElementById("empEmail").value = emp.email;
  document.getElementById("empRole").value = emp.role;
};

window.deleteEmployee = async (id) => {
  if (id === "ADM-001") return showToast("Primary admin cannot be removed.", true);
  try {
    await deleteDoc(doc(db, "employees", id));
    state.employees = state.employees.filter(e => e.id !== id);
    renderAll();
    showToast("Employee removed from Firestore.");
  } catch (err) {
    console.error(err);
    showToast("Delete failed.", true);
  }
};

document.getElementById("employeeForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isAdmin) return;
  const editId = document.getElementById("empEditId").value;
  const existing = editId ? state.employees.find(emp => emp.id === editId) : null;
  const record = {
    id: document.getElementById("empCode").value.trim(),
    name: document.getElementById("empName").value.trim(),
    email: document.getElementById("empEmail").value.trim(),
    role: document.getElementById("empRole").value,
    password: existing ? (existing.password || "123") : "123"
  };
  try {
    await setDoc(doc(db, "employees", record.id), record);
    state.employees = editId ? state.employees.map(emp => emp.id === editId ? record : emp) : [...state.employees.filter(x => x.id !== record.id), record];
    window.resetEmployeeForm();
    renderAll();
    showToast("Employee saved to Firestore.");
  } catch (err) {
    console.error(err);
    showToast("Failed to save employee.", true);
  }
});

// Shift Timings
function renderTimingsForm() {
  if (!isAdmin) return;
  ["GENERAL", "EVENING", "NIGHT", "FRI_SPECIAL"].forEach(k => {
    document.getElementById(`time${k}`).value = state.timings[k];
  });
}

document.getElementById("timingsForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isAdmin) return;
  ["GENERAL", "EVENING", "NIGHT", "FRI_SPECIAL"].forEach(k => {
    state.timings[k] = document.getElementById(`time${k}`).value.trim();
  });
  try {
    await setDoc(doc(db, "settings", "timings"), state.timings);
    window.renderRosterTable();
    window.renderEmployeeHome();
    showToast("Shift timings saved to Firestore.");
  } catch (err) {
    console.error(err);
    showToast("Failed to save timings.", true);
  }
});

// Populate Selects
function populateEmployeeSelects() {
  const staff = state.employees.filter(e => e.role === "employee");
  const filterSel = document.getElementById("rosterEmpFilter");
  if (filterSel) {
    const cur = filterSel.value || "ALL";
    filterSel.innerHTML = `<option value="ALL">All Staff</option>` + staff.map(s => `<option value="${s.id}">${s.name}</option>`).join("");
    filterSel.value = cur;
  }
  const bulkSel = document.getElementById("bulkTargetEmp");
  if (bulkSel) {
    const prev = bulkSel.value || "ALL";
    bulkSel.innerHTML = `<option value="ALL">All Staff</option>` + staff.map(s => `<option value="${s.id}">${s.name} (${s.id})</option>`).join("");
    bulkSel.value = prev;
  }
  const subSel = document.getElementById("subEmpId");
  if (subSel) {
    subSel.innerHTML = staff.map(s => `<option value="${s.id}">${s.name} (${s.id})</option>`).join("");
    if (!isAdmin) subSel.value = currentUser.id;
  }
  const mySel = document.getElementById("myReportEmpSelect");
  if (mySel) {
    mySel.innerHTML = staff.map(s => `<option value="${s.id}">${s.name}</option>`).join("");
    if (!isAdmin) mySel.value = currentUser.id;
  }
}

// Employee Home View
window.renderEmployeeHome = () => {
  if (isAdmin) return;
  const ym = document.getElementById("empHomeMonth").value || activeMonth;
  document.getElementById("empHomeTitle").textContent = `${currentUser.name} — ${formatMonthTitle(ym)} Shifts`;
  const myMonthRows = state.roster.filter(r => r.empId === currentUser.id && r.date.startsWith(ym)).sort((a, b) => a.date.localeCompare(b.date));
  const mySubs = state.submissions.filter(s => s.empId === currentUser.id && s.date.startsWith(ym));
  const counts = { GENERAL: 0, EVENING: 0, NIGHT: 0, FRI_SPECIAL: 0, OFF: 0 };
  myMonthRows.forEach(r => { counts[r.shift] = (counts[r.shift] || 0) + 1; });

  document.getElementById("empHomeStats").innerHTML = Object.keys(counts).map(k => `
    <div class="rounded-xl border p-3.5 shift-${k}">
      <div class="text-[11px] font-semibold uppercase opacity-80">${SHIFT_LABELS[k]}</div>
      <div class="text-2xl font-bold mt-1">${counts[k]} <span class="text-xs font-medium">days</span></div>
    </div>
  `).join("");

  document.getElementById("empHomeBody").innerHTML = myMonthRows.map(r => {
    const sub = mySubs.find(s => s.date === r.date);
    const sh = sub ? sub.shift : r.shift;
    return `
      <tr class="${r.dayName === "Fri" ? "bg-amber-50/40" : ""}">
        <td class="py-2.5 px-3 font-mono">${formatDateDDMMYYYY(r.date)}</td>
        <td class="py-2.5 px-3 font-semibold ${r.dayName === "Fri" ? "text-amber-700" : "text-slate-600"}">${r.dayName}</td>
        <td class="py-2.5 px-3"><span class="inline-block px-2.5 py-0.5 rounded-full border text-[11px] font-semibold shift-${sh}">${SHIFT_LABELS[sh]}</span></td>
        <td class="py-2.5 px-3 text-slate-600">${state.timings[sh] || ""}</td>
        <td class="py-2.5 px-3">${sub ? `<span class="text-xs font-semibold ${sub.status === "Approved" ? "text-emerald-700" : "text-amber-700"}">${sub.status} (${formatReadableTimestamp(sub.submittedAt)})</span>` : '<span class="text-slate-400">Scheduled</span>'}</td>
      </tr>
    `;
  }).join("");
};

// Bulk Assign (From -> To)
document.getElementById("bulkAssignForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isAdmin) return showToast("Only Admin can assign shifts.", true);

  const fromDate = document.getElementById("bulkFromDate").value;
  const toDate = document.getElementById("bulkToDate").value;
  const targetEmp = document.getElementById("bulkTargetEmp").value;
  const newShift = document.getElementById("bulkShiftSelect").value;
  const includeFridays = document.getElementById("bulkIncludeFridays").checked;

  if (!fromDate || !toDate || fromDate > toDate) return showToast("Invalid date range.", true);

  const batch = writeBatch(db);
  let updatedCount = 0;

  state.roster = state.roster.map(row => {
    const inRange = row.date >= fromDate && row.date <= toDate;
    const matchEmp = targetEmp === "ALL" || row.empId === targetEmp;
    const isFriday = row.dayName === "Fri";
    if (inRange && matchEmp && (!isFriday || includeFridays)) {
      updatedCount++;
      const updated = { ...row, shift: newShift };
      batch.set(doc(db, "roster", updated.id), updated);
      return updated;
    }
    return row;
  });

  try {
    await batch.commit();
    window.renderRosterTable();
    renderMatrix();
    window.renderMyReport();
    showToast(`Saved ${updatedCount} entries to Firestore (${formatDateDDMMYYYY(fromDate)} → ${formatDateDDMMYYYY(toDate)}).`);
  } catch (err) {
    console.error(err);
    showToast("Bulk update failed.", true);
  }
});

window.autoGenerateSelectedMonth = async () => {
  if (!isAdmin) return;
  const staff = state.employees.filter(e => e.role === "employee");
  const fresh = generateMonthRoster(staff, activeMonth);
  const batch = writeBatch(db);
  fresh.forEach(r => batch.set(doc(db, "roster", r.id), r));
  await batch.commit();
  state.roster = [...state.roster.filter(r => !r.date.startsWith(activeMonth)), ...fresh];
  window.renderRosterTable();
  renderMatrix();
  window.renderMyReport();
  showToast(`Auto-generated & saved ${formatMonthTitle(activeMonth)}.`);
};

window.generate30YearRoster = () => window.autoGenerateSelectedMonth();

window.manualAssignShift = async (rowId, newShift) => {
  if (!isAdmin) return;
  const row = state.roster.find(r => r.id === rowId);
  if (!row) return;
  row.shift = newShift;
  try {
    await setDoc(doc(db, "roster", row.id), row);
    renderMatrix();
    window.renderMyReport();
    showToast(`Updated ${row.empName} in Firestore.`);
  } catch (err) {
    console.error(err);
    showToast("Update failed.", true);
  }
};

window.renderRosterTable = () => {
  const ym = document.getElementById("rosterMonth").value || activeMonth;
  const empFilter = document.getElementById("rosterEmpFilter").value || "ALL";
  const filtered = state.roster
    .filter(r => r.date.startsWith(ym) && (empFilter === "ALL" || r.empId === empFilter))
    .sort((a, b) => a.date.localeCompare(b.date));

  document.getElementById("rosterTableBody").innerHTML = filtered.map(r => `
    <tr class="${r.dayName === "Fri" ? "bg-amber-50/40" : ""}">
      <td class="py-2 px-3 font-mono">${formatDateDDMMYYYY(r.date)}</td>
      <td class="py-2 px-3 font-semibold ${r.dayName === "Fri" ? "text-amber-700" : "text-slate-600"}">${r.dayName}</td>
      <td class="py-2 px-3 font-medium text-slate-900">${r.empName}</td>
      <td class="py-2 px-3"><span class="inline-block px-2.5 py-0.5 rounded-full border text-[11px] font-semibold shift-${r.shift}">${SHIFT_LABELS[r.shift]}</span></td>
      <td class="py-2 px-3 text-slate-500">${state.timings[r.shift] || ""}</td>
      <td class="py-2 px-3 ${isAdmin ? "" : "hidden"}">
        <select onchange="window.manualAssignShift('${r.id}', this.value)" class="rounded-lg border border-slate-300 px-2 py-1 text-xs bg-white">
          ${Object.keys(SHIFT_LABELS).map(k => `<option value="${k}" ${r.shift === k ? "selected" : ""}>${SHIFT_LABELS[k]}</option>`).join("")}
        </select>
      </td>
    </tr>
  `).join("");
};

window.exportRosterCSV = () => {
  const rows = state.roster.filter(r => r.date.startsWith(activeMonth)).sort((a, b) => a.date.localeCompare(b.date));
  const lines = ["Date,Day,Employee ID,Employee Name,Shift,Timing"];
  rows.forEach(r => lines.push([formatDateDDMMYYYY(r.date), r.dayName, r.empId, `"${r.empName}"`, SHIFT_LABELS[r.shift], `"${state.timings[r.shift] || ""}"`].join(",")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
  a.download = `Duty_Roster_${activeMonth}.csv`;
  a.click();
  showToast(`Exported ${activeMonth} CSV.`);
};

// Submissions & Audit Log
document.getElementById("submissionForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const empId = document.getElementById("subEmpId").value;
  const emp = state.employees.find(x => x.id === empId);
  const dutyDate = document.getElementById("subDate").value;
  const shiftVal = document.getElementById("subShift").value;
  const entry = {
    id: `SUB-${Date.now()}`,
    empId,
    empName: emp ? emp.name : empId,
    date: dutyDate,
    shift: shiftVal,
    notes: document.getElementById("subNotes").value.trim(),
    submittedAt: formatReadableTimestamp(new Date()),
    status: "Pending"
  };

  try {
    await setDoc(doc(db, "submissions", entry.id), entry);
    state.submissions.unshift(entry);
    const rosterRow = state.roster.find(r => r.date === dutyDate && r.empId === empId);
    if (rosterRow) {
      rosterRow.shift = shiftVal;
      await setDoc(doc(db, "roster", rosterRow.id), rosterRow);
    }
    document.getElementById("subNotes").value = "";
    renderKPIs();
    window.renderRosterTable();
    window.renderAuditLog();
    window.renderMyReport();
    window.renderEmployeeHome();
    renderMatrix();
    showToast("Duty submitted & saved to Firestore!");
  } catch (err) {
    console.error(err);
    showToast("Submission failed.", true);
  }
});

window.approveSubmission = async (id) => {
  if (!isAdmin) return;
  const sub = state.submissions.find(s => s.id === id);
  if (!sub) return;
  try {
    await updateDoc(doc(db, "submissions", id), { status: "Approved" });
    sub.status = "Approved";
    renderKPIs();
    window.renderAuditLog();
    window.renderMyReport();
    window.renderEmployeeHome();
    renderMatrix();
    showToast("Submission approved in Firestore.");
  } catch (err) {
    console.error(err);
    showToast("Approval failed.", true);
  }
};

window.renderAuditLog = () => {
  const q = (document.getElementById("auditSearch").value || "").toLowerCase();
  const rows = state.submissions.filter(s =>
    s.empName.toLowerCase().includes(q) ||
    formatDateDDMMYYYY(s.date).includes(q) ||
    SHIFT_LABELS[s.shift].toLowerCase().includes(q)
  );
  document.getElementById("auditTableBody").innerHTML = rows.map(s => `
    <tr>
      <td class="py-2.5 px-2.5 font-medium text-slate-900">${s.empName}</td>
      <td class="py-2.5 px-2.5 font-mono">${formatDateDDMMYYYY(s.date)}</td>
      <td class="py-2.5 px-2.5"><span class="px-2 py-0.5 rounded-full border text-[11px] font-semibold shift-${s.shift}">${SHIFT_LABELS[s.shift]}</span></td>
      <td class="py-2.5 px-2.5 text-slate-600">${formatReadableTimestamp(s.submittedAt)}</td>
      <td class="py-2.5 px-2.5"><span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${s.status === "Approved" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}">${s.status}</span></td>
      <td class="py-2.5 px-2.5 text-right ${isAdmin ? "" : "hidden"}">${s.status !== "Approved" ? `<button onclick="window.approveSubmission('${s.id}')" class="text-teal-700 hover:underline font-semibold">Approve</button>` : "—"}</td>
    </tr>
  `).join("");
};

// My Report
window.renderMyReport = () => {
  const empId = document.getElementById("myReportEmpSelect").value;
  const ym = document.getElementById("myReportMonth").value || activeMonth;
  const myRoster = state.roster.filter(r => r.empId === empId && r.date.startsWith(ym)).sort((a, b) => a.date.localeCompare(b.date));
  const mySubs = state.submissions.filter(s => s.empId === empId && s.date.startsWith(ym));
  const counts = { GENERAL: 0, EVENING: 0, NIGHT: 0, FRI_SPECIAL: 0, OFF: 0 };
  myRoster.forEach(r => { counts[r.shift] = (counts[r.shift] || 0) + 1; });

  document.getElementById("myReportStats").innerHTML = Object.keys(counts).map(k => `
    <div class="rounded-xl border p-3.5 shift-${k}">
      <div class="text-[11px] font-semibold uppercase opacity-80">${SHIFT_LABELS[k]}</div>
      <div class="text-2xl font-bold mt-1">${counts[k]} <span class="text-xs font-medium">days</span></div>
    </div>
  `).join("");

  document.getElementById("myReportBody").innerHTML = myRoster.map(r => {
    const sub = mySubs.find(s => s.date === r.date);
    return `
      <tr>
        <td class="py-2 px-3 font-mono">${formatDateDDMMYYYY(r.date)}</td>
        <td class="py-2 px-3">${r.dayName}</td>
        <td class="py-2 px-3"><span class="px-2 py-0.5 rounded-full border text-[11px] font-semibold shift-${r.shift}">${SHIFT_LABELS[r.shift]}</span></td>
        <td class="py-2 px-3 text-slate-600">${sub ? formatReadableTimestamp(sub.submittedAt) : '<span class="text-slate-400">Not submitted</span>'}</td>
        <td class="py-2 px-3">${sub ? `<span class="text-xs font-semibold ${sub.status === "Approved" ? "text-emerald-700" : "text-amber-700"}">${sub.status}</span>` : "—"}</td>
      </tr>
    `;
  }).join("");
};

// Total Shift Matrix
function renderMatrix() {
  const ym = document.getElementById("matrixMonth").value || activeMonth;
  const [year, month] = ym.split("-");
  const daysCount = getDaysInMonth(ym);
  const staff = state.employees.filter(e => e.role === "employee");
  const days = Array.from({ length: daysCount }, (_, i) => i + 1);

  document.getElementById("matrixHeading").textContent = `Total Shift Matrix — ${formatMonthTitle(ym)}`;
  document.getElementById("matrixHead").innerHTML = `
    <tr>
      <th class="py-3 px-3 sticky left-0 bg-slate-900 z-10 min-w-[140px] sm:min-w-[160px]">Employee</th>
      ${days.map(d => {
        const dateStr = `${year}-${month}-${String(d).padStart(2, "0")}`;
        const dow = new Date(`${dateStr}T00:00:00`).getDay();
        const label = `${String(d).padStart(2, "0")}-${month}`;
        return `<th class="py-2.5 px-2 text-center min-w-[74px] ${dow === 5 ? "bg-amber-700" : ""}">${label}<div class="text-[10px] font-normal opacity-80">${dow === 5 ? "Fri" : ""}</div></th>`;
      }).join("")}
    </tr>
  `;

  document.getElementById("matrixBody").innerHTML = staff.map(emp => `
    <tr>
      <td class="py-2.5 px-3 font-semibold text-slate-900 sticky left-0 bg-white border-r border-slate-200">${emp.name}</td>
      ${days.map(d => {
        const dateStr = `${year}-${month}-${String(d).padStart(2, "0")}`;
        const row = state.roster.find(r => r.date === dateStr && r.empId === emp.id);
        const sub = state.submissions.find(s => s.date === dateStr && s.empId === emp.id);
        const sh = sub ? sub.shift : (row ? row.shift : "OFF");
        const highlightClass = sub
          ? (sub.status === "Approved"
              ? "ring-2 ring-emerald-500 shadow-sm font-extrabold"
              : "ring-2 ring-teal-500 shadow-sm font-extrabold")
          : "opacity-85";
        const badgeDot = sub
          ? `<span class="ml-1 inline-block h-1.5 w-1.5 rounded-full ${sub.status === "Approved" ? "bg-emerald-600" : "bg-teal-600"}"></span>`
          : "";
        return `<td class="p-1.5 text-center border-r border-slate-100" title="${formatDateDDMMYYYY(dateStr)} — ${SHIFT_LABELS[sh]}${sub ? ` (Submitted: ${sub.status})` : ""}">
          <span class="inline-flex items-center justify-center w-full py-1 px-1 rounded border text-[10px] font-bold shift-${sh} ${highlightClass}">
            ${SHIFT_LABELS[sh]}${badgeDot}
          </span>
        </td>`;
      }).join("")}
    </tr>
  `).join("");
}

function renderAll() {
  renderKPIs();
  renderEmployees();
  renderTimingsForm();
  populateEmployeeSelects();
  window.renderEmployeeHome();
  window.renderRosterTable();
  window.renderAuditLog();
  window.renderMyReport();
  renderMatrix();
}

switchTab("home");
loadFromFirestore();