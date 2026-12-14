
import { initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import { getAuth } from "firebase/auth";

const firebaseConfig = {
  apiKey: "AIzaSyBgnVtFPMvtIKgNJDl9FXxPKgd0Hb8CFUw",
  authDomain: "newfathimaorder.firebaseapp.com",
  projectId: "newfathimaorder",
  storageBucket: "newfathimaorder.firebasestorage.app",
  messagingSenderId: "826394076042",
  appId: "1:826394076042:web:18d862e45f6020eb265e73",
  measurementId: "G-5TL3GZW19G"
};

const app = initializeApp(firebaseConfig);

export const db = getFirestore(app);
export const auth = getAuth(app);
