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
const CACHE_PREFIX = "quresight_i18n_v1_";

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
  const [isTranslatingPage, setIsTranslatingPage] = useState(false);

  // Track original English strings per DOM Text node safely without altering DOM structure
  const nodeMetaRef = useRef<WeakMap<Text, { original: string; lastSet: string }>>(new WeakMap());
  const cacheRef = useRef<Record<"te" | "hi", Record<string, string>>>({ te: {}, hi: {} });
  const pendingRef = useRef<Set<string>>(new Set());
  const applyingRef = useRef(false);
  const langRef = useRef<SupportedLanguage>("en");

  // Hydrate selected language and runtime cache cleanly on client mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      for (const code of ["te", "hi"] as const) {
        const rawCache = localStorage.getItem(`${CACHE_PREFIX}${code}`);
        if (rawCache) {
          cacheRef.current[code] = JSON.parse(rawCache);
        }
      }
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

  const persistCache = useCallback((lang: "te" | "hi") => {
    try {
      localStorage.setItem(`${CACHE_PREFIX}${lang}`, JSON.stringify(cacheRef.current[lang]));
    } catch {
      // ignore quota limits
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

    const trimmed = source.trim();
    const cached = cacheRef.current[lang]?.[trimmed];
    if (cached) {
      const lead = source.match(/^\s*/)?.[0] || "";
      const trail = source.match(/\s*$/)?.[0] || "";
      return `${lead}${cached}${trail}`;
    }
    return null;
  }, []);

  const applyTranslationsPass = useCallback(async (targetLang: SupportedLanguage) => {
    if (typeof document === "undefined" || !document.body) return;

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const metaMap = nodeMetaRef.current;
    const missingMap = new Map<string, Text[]>();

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
            } else if (!immediate) {
              const key = record.original.trim();
              if (!pendingRef.current.has(`${targetLang}:${key}`)) {
                const list = missingMap.get(key) || [];
                list.push(node);
                missingMap.set(key, list);
              }
            }
          }
        }
        node = walker.nextNode() as Text | null;
      }
    } finally {
      applyingRef.current = false;
    }

    if (targetLang === "en" || missingMap.size === 0) return;

    // Fetch uncached page strings in clean batches
    const keys = Array.from(missingMap.keys()).slice(0, 60);
    keys.forEach((k) => pendingRef.current.add(`${targetLang}:${k}`));
    setIsTranslatingPage(true);

    try {
      const res = await fetch("/api/ai/translate-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ texts: keys, targetLanguage: targetLang }),
      });

      if (res.ok && langRef.current === targetLang) {
        const data = await res.json();
        const translations: Record<string, string> = data.translations || {};

        for (const [src, translated] of Object.entries(translations)) {
          if (typeof translated === "string" && translated.trim()) {
            cacheRef.current[targetLang][src] = translated;
          }
        }
        persistCache(targetLang);

        applyingRef.current = true;
        try {
          for (const [src, nodes] of missingMap.entries()) {
            const translated = translations[src];
            if (!translated || translated === src) continue;
            for (const tNode of nodes) {
              if (!tNode.isConnected) continue;
              const rec = metaMap.get(tNode);
              if (rec && rec.original.trim() === src) {
                const lead = rec.original.match(/^\s*/)?.[0] || "";
                const trail = rec.original.match(/\s*$/)?.[0] || "";
                const nextVal = `${lead}${translated}${trail}`;
                tNode.nodeValue = nextVal;
                rec.lastSet = nextVal;
              }
            }
          }
        } finally {
          applyingRef.current = false;
        }
      }
    } catch {
      // keep English smoothly if network translation fails
    } finally {
      keys.forEach((k) => pendingRef.current.delete(`${targetLang}:${k}`));
      setIsTranslatingPage(false);
    }
  }, [persistCache, translateStringImmediate]);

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
