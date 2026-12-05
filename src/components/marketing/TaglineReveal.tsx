"use client";

import { useEffect, useRef, useState } from "react";

export function TaglineReveal({ text }: { text: string }) {
  const containerRef = useRef<HTMLParagraphElement | null>(null);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      const rafId = window.requestAnimationFrame(() => setRevealed(true));
      return () => window.cancelAnimationFrame(rafId);
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setRevealed(true);
          observer.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const words = text.trim().split(/\s+/);

  return (
    <p
      ref={containerRef}
      className="text-3xl font-semibold leading-tight tracking-tight rtl:tracking-normal text-ink [text-wrap:balance] sm:text-4xl"
    >
      {words.map((word, idx) => (
        <span
          key={`${word}-${idx}`}
          style={{ transitionDelay: revealed ? `${Math.min(idx * 55, 660)}ms` : "0ms" }}
          className={`inline-block transition-opacity duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:opacity-100 motion-reduce:transition-none ${
            revealed ? "opacity-100" : "opacity-30"
          }`}
        >
          {word}
          {idx < words.length - 1 ? "\u00A0" : ""}
        </span>
      ))}
    </p>
  );
}
