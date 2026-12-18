import { initializeApp, getApps, getApp, type FirebaseApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, type Auth } from "firebase/auth";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || "",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "",
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || "",
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || "",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "",
};

/** Returns true when the required Firebase Web configuration env vars are present. */
export function isFirebaseConfigured(): boolean {
  return Boolean(
    firebaseConfig.apiKey.trim() &&
      firebaseConfig.authDomain.trim() &&
      firebaseConfig.projectId.trim()
  );
}

function getFirebaseApp(): FirebaseApp {
  if (!isFirebaseConfigured()) {
    throw new Error(
      "Firebase is not configured. Set NEXT_PUBLIC_FIREBASE_API_KEY, NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN, and NEXT_PUBLIC_FIREBASE_PROJECT_ID."
    );
  }
  return getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
}

/** Lazily initializes and returns the Firebase Auth instance on the client. */
export function getFirebaseAuth(): Auth {
  return getAuth(getFirebaseApp());
}

/** Creates a GoogleAuthProvider that always prompts account selection. */
export function createGoogleAuthProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return provider;
}

const FIREBASE_ERROR_MESSAGES: Record<string, string> = {
  "auth/popup-closed-by-user": "Google sign-in popup was closed before completion.",
  "auth/cancelled-popup-request": "Sign-in request was superseded. Please try again.",
  "auth/popup-blocked": "Browser blocked the Google sign-in popup. Redirecting...",
  "auth/unauthorized-domain":
    "This domain is not authorized in Firebase Console (Authentication -> Settings -> Authorized domains).",
  "auth/operation-not-allowed":
    "This sign-in method is not enabled in Firebase Console (Authentication -> Sign-in method).",
  "auth/invalid-credential": "Incorrect email address or password. Please try again.",
  "auth/wrong-password": "Incorrect email address or password. Please try again.",
  "auth/user-not-found": "No account found with this email address.",
  "auth/email-already-in-use": "An account with this email address already exists. Please sign in instead.",
  "auth/weak-password": "Password must be at least 6 characters long (8+ recommended).",
  "auth/invalid-email": "Please enter a valid email address.",
  "auth/too-many-requests": "Too many attempts. Please wait a moment and try again.",
  "auth/network-request-failed": "Network error connecting to Firebase. Please check your connection.",
  "auth/expired-action-code": "This password reset link has expired. Please request a new one.",
  "auth/invalid-action-code": "This password reset link is invalid or has already been used.",
};

/** Maps Firebase Auth error codes to concise, user-facing clinical UI messages. */
export function mapFirebaseAuthError(error: unknown): string {
  if (error && typeof error === "object") {
    const code = (error as { code?: string }).code;
    if (code && FIREBASE_ERROR_MESSAGES[code]) {
      return FIREBASE_ERROR_MESSAGES[code];
    }
    const message = (error as { message?: string }).message;
    if (message && !message.startsWith("Firebase: Error (auth/")) {
      return message;
    }
    if (code) {
      return `Authentication error (${code.replace("auth/", "")}). Please try again.`;
    }
  }
  return "Authentication failed. Please try again.";
}
