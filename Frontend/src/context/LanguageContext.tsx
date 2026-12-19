"use client";

import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from "react";
import { usePathname } from "next/navigation";
import {
  type SupportedLanguage,
  lookupInstantTranslation,
  translateByKey,
} from "@/lib/i18n/translations";

interface LanguageContextValue {
  language: SupportedLanguage;
  setLanguage: (lang: SupportedLanguage) => void;
  isTranslatingPage: boolean;
  t: (englishText: string) => string;
  tKey: (key: string, params?: Record<string, string | number>, fallback?: string) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  language: "en",
  setLanguage: () => {},
  isTranslatingPage: false,
  t: (s) => s,
  tKey: (k, _p, fallback) => fallback ?? k,
});

const STORAGE_KEY = "quresight_language";

const SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "SVG",
  "CODE",
  "PRE",
  "KBD",
  "TEXTAREA",
  "SELECT",
  "OPTION",
  "CANVAS",
]);

function shouldSkipElement(el: Element | null): boolean {
  let cur: Element | null = el;
  while (cur) {
    if (SKIP_TAGS.has(cur.tagName)) return true;
    if (
      cur.getAttribute("data-no-translate") === "true" ||
      cur.classList?.contains("notranslate") ||
      cur.classList?.contains("katex") ||
      cur.getAttribute("contenteditable") === "true"
    ) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

const HAS_INDIC_SCRIPT = /[\u0C00-\u0C7F\u0900-\u097F]/;

function isNonTranslatableText(raw: string): boolean {
  const s = raw.trim();
  if (s.length < 2 || s.length > 350) return true;
  if (HAS_INDIC_SCRIPT.test(s)) return true;
  if (/^[0-9.,:%+\-\/()[\]<>{}•·°±=~|#@*&\s]+$/.test(s)) return true;
  if (/^(ms|mmHg|mg\/dL|g\/dL|IU\/L|U\/L|kU\/L|μm|μm²|Hz|dB|yrs|yr|idx|cnt|bin|sg|std|scale|ratio)$/i.test(s)) {
    return true;
  }
  if (/^(QS-|ACC-|ibm_|https?:\/\/|localhost|q\[\d+\])/i.test(s)) return true;
  if (/^\.[a-z0-9]+$/i.test(s)) return true;
  return false;
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [language, setLanguageState] = useState<SupportedLanguage>("en");

  // Track original English strings per DOM Text node safely without altering DOM structure
  const nodeMetaRef = useRef<WeakMap<Text, { original: string; lastSet: string }>>(new WeakMap());
  const applyingRef = useRef(false);
  const langRef = useRef<SupportedLanguage>("en");
  // Runtime translation stays local. Unknown text nodes may contain patient names,
  // identifiers, or clinical values, so they are never sent to a translation API.
  const isTranslatingPage = false;

  // Hydrate selected language and runtime cache cleanly on client mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      // Remove caches from the older remote-translation implementation, which
      // could have retained arbitrary patient text in browser storage.
      localStorage.removeItem("quresight_i18n_v1_te");
      localStorage.removeItem("quresight_i18n_v1_hi");
      const saved = localStorage.getItem(STORAGE_KEY) as SupportedLanguage | null;
      if (saved === "en" || saved === "te" || saved === "hi") {
        langRef.current = saved;
        setLanguageState(saved);
        document.documentElement.lang = saved;
      }
    } catch {
      // ignore storage failure
    }
  }, []);

  const setLanguage = useCallback((nextLang: SupportedLanguage) => {
    langRef.current = nextLang;
    setLanguageState(nextLang);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(STORAGE_KEY, nextLang);
      } catch {}
      document.documentElement.lang = nextLang;
      window.dispatchEvent(new CustomEvent("quresight_language_change", { detail: nextLang }));
    }
  }, []);

  const translateStringImmediate = useCallback((source: string, lang: SupportedLanguage): string | null => {
    if (lang === "en") return source;
    const instant = lookupInstantTranslation(source, lang);
    if (instant) return instant;

    return null;
  }, []);

  const applyTranslationsPass = useCallback(async (targetLang: SupportedLanguage) => {
    if (typeof document === "undefined" || !document.body) return;

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const metaMap = nodeMetaRef.current;
    applyingRef.current = true;
    try {
      let node = walker.nextNode() as Text | null;
      while (node) {
        const parent = node.parentElement;
        if (!shouldSkipElement(parent)) {
          const currentText = node.nodeValue || "";
          let record = metaMap.get(node);

          if (!record) {
            record = { original: currentText, lastSet: currentText };
            metaMap.set(node, record);
          } else if (currentText !== record.lastSet && currentText !== record.original) {
            // React updated the dynamic text content on this node; never poison original English with Indic script
            if (!HAS_INDIC_SCRIPT.test(currentText)) {
              record.original = currentText;
            }
            record.lastSet = currentText;
          }

          if (targetLang === "en") {
            if (!HAS_INDIC_SCRIPT.test(record.original) && currentText !== record.original) {
              node.nodeValue = record.original;
              record.lastSet = record.original;
            }
          } else if (!isNonTranslatableText(record.original)) {
            const immediate = translateStringImmediate(record.original, targetLang);
            if (immediate && immediate !== currentText) {
              node.nodeValue = immediate;
              record.lastSet = immediate;
            }
          }
        }
        node = walker.nextNode() as Text | null;
      }
    } finally {
      applyingRef.current = false;
    }

  }, [translateStringImmediate]);

  // Re-run translation whenever language or route changes
  useEffect(() => {
    const timer = setTimeout(() => {
      applyTranslationsPass(language);
    }, 60);
    return () => clearTimeout(timer);
  }, [language, pathname, applyTranslationsPass]);

  // Observe dynamic mounts (inference cards, modals) while non-English is active
  useEffect(() => {
    if (language === "en" || typeof document === "undefined") return;

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const observer = new MutationObserver(() => {
      if (applyingRef.current) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        applyTranslationsPass(langRef.current);
      }, 180);
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    return () => {
      observer.disconnect();
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  }, [language, applyTranslationsPass]);

  const t = useCallback(
    (englishText: string): string => {
      if (language === "en") return englishText;
      return translateStringImmediate(englishText, language) || englishText;
    },
    [language, translateStringImmediate]
  );

  const tKey = useCallback(
    (key: string, params?: Record<string, string | number>, fallback?: string): string => {
      return translateByKey(key, language, params, fallback);
    },
    [language]
  );

  return (
    <LanguageContext.Provider value={{ language, setLanguage, isTranslatingPage, t, tKey }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}
