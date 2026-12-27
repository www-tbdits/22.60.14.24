import { db } from "./firebase-config.js";
import { collection, getDocs } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const SESSION_KEY = "rosterflow_session";

function showToast(msg, isError = false) {
  const el = document.getElementById("toast");
  document.getElementById("toastText").textContent = msg;
  document.getElementById("toastDot").className = `h-2.5 w-2.5 rounded-full shrink-0 ${isError ? "bg-rose-400" : "bg-teal-400"}`;
  el.classList.remove("hidden");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.add("hidden"), 4500);
}

document.getElementById("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("loginBtn");
  const input = document.getElementById("loginEmail").value.trim().toLowerCase();
  const pass = document.getElementById("loginPassword").value.trim();

  btn.disabled = true;
  btn.textContent = "Checking Firestore...";

  try {
    const snap = await getDocs(collection(db, "employees"));
    const users = snap.docs.map(d => d.data());
    const match = users.find(u =>
      String(u.email || "").toLowerCase() === input ||
      String(u.id || "").toLowerCase() === input
    );

    if (!match) {
      showToast("User not found in Firestore.", true);
    } else if (String(match.password || "") !== pass) {
      showToast("Incorrect password.", true);
    } else {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(match));
      window.location.href = "dashboard.html";
      return;
    }
  } catch (err) {
    console.error("Login error:", err);
    showToast(err?.message || "Firebase connection failed!", true);
  } finally {
    btn.disabled = false;
    btn.textContent = "Sign In";
  }
});