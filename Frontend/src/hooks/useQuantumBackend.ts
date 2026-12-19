"use client";

import { useState, useEffect, useCallback } from "react";

export type QuantumBackendType = "ibmq_eagle" | "gpu_simulator";

const STORAGE_KEY = "quresight_backend";
const EVENT_NAME = "quresight_backend_change";
const TOKEN_STORAGE_KEY = "quresight_ibm_token";
const TOKEN_EVENT_NAME = "quresight_ibm_token_change";

export function useQuantumBackend() {
  // Default to verified local PennyLane statevector quantum simulator
  const [backend, setBackendState] = useState<QuantumBackendType>("gpu_simulator");
  const [ibmToken, setIbmTokenState] = useState<string>("");

  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedToken = localStorage.getItem(TOKEN_STORAGE_KEY) || "";
      setIbmTokenState(savedToken);

      const stored = localStorage.getItem(STORAGE_KEY) as QuantumBackendType | null;
      if (stored === "ibmq_eagle" && savedToken.trim().length > 0) {
        setBackendState("ibmq_eagle");
      } else {
        localStorage.setItem(STORAGE_KEY, "gpu_simulator");
        setBackendState("gpu_simulator");
      }

      const handleCustomEvent = (e: Event) => {
        const customEvent = e as CustomEvent<QuantumBackendType>;
        if (customEvent.detail === "gpu_simulator" || customEvent.detail === "ibmq_eagle") {
          setBackendState(customEvent.detail);
        }
      };

      const handleTokenEvent = (e: Event) => {
        const customEvent = e as CustomEvent<string>;
        if (typeof customEvent.detail === "string") {
          setIbmTokenState(customEvent.detail);
        }
      };

      const handleStorageEvent = (e: StorageEvent) => {
        if (e.key === STORAGE_KEY && (e.newValue === "gpu_simulator" || e.newValue === "ibmq_eagle")) {
          setBackendState(e.newValue as QuantumBackendType);
        }
        if (e.key === TOKEN_STORAGE_KEY) {
          setIbmTokenState(e.newValue || "");
        }
      };

      window.addEventListener(EVENT_NAME, handleCustomEvent);
      window.addEventListener(TOKEN_EVENT_NAME, handleTokenEvent);
      window.addEventListener("storage", handleStorageEvent);

      return () => {
        window.removeEventListener(EVENT_NAME, handleCustomEvent);
        window.removeEventListener(TOKEN_EVENT_NAME, handleTokenEvent);
        window.removeEventListener("storage", handleStorageEvent);
      };
    }
  }, []);

  const setBackend = useCallback((newBackend: QuantumBackendType) => {
    setBackendState(newBackend);
    if (typeof window !== "undefined") {
      localStorage.setItem(STORAGE_KEY, newBackend);
      window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: newBackend }));
    }
  }, []);

  const setIbmToken = useCallback((token: string) => {
    const clean = token.trim();
    setIbmTokenState(clean);
    if (typeof window !== "undefined") {
      if (clean) {
        localStorage.setItem(TOKEN_STORAGE_KEY, clean);
      } else {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
      }
      window.dispatchEvent(new CustomEvent(TOKEN_EVENT_NAME, { detail: clean }));
    }
  }, []);

  return { backend, setBackend, ibmToken, setIbmToken };
}
