import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAd5TGkVNDE_4Gs9VQ7o7sTyoF_C5KBHxc",
  authDomain: "duty-roster-38451.firebaseapp.com",
  projectId: "duty-roster-38451",
  storageBucket: "duty-roster-38451.firebasestorage.app",
  messagingSenderId: "496149198167",
  appId: "1:496149198167:web:2e5a7238fbe687b1f5fa12",
  measurementId: "G-3PHLPMM5GW"
};

export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);