"use client";

import { useEffect } from "react";
import { gsap } from "./gsap";

// "Virtualised" ambient motion: endless loops (twinkling stars, falling petals, bobbing props,
// spinning rays…) only tick while their section is on or near the screen. Without this, ~300
// repeat:-1 tweens update every frame for the whole visit, wherever the reader is — a steady drain
// on phone CPU and battery. Layout is never touched, so ScrollTrigger pins and measurements stay put.
//
// Loops are found on the global timeline when a section leaves view, so tweens created later
// (e.g. the hero crowns that start wobbling after the entrance) are caught too. Only loops that were
// running get paused, and only those are resumed — anything a section pauses itself is left alone.
export function useOffscreenLoops() {
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const paused = new Map<Element, gsap.core.Animation[]>();

    const loopsIn = (section: Element) =>
      gsap.globalTimeline.getChildren(false, true, true).filter((a) => {
        if (a.repeat() !== -1 || a.paused()) return false;
        const targets = (a as gsap.core.Tween).targets?.() ?? [];
        return targets.some((t) => t instanceof Element && section.contains(t));
      });

    const io = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          target.toggleAttribute("data-offscreen", !isIntersecting);
          if (isIntersecting) {
            paused.get(target)?.forEach((a) => a.resume());
            paused.delete(target);
          } else if (!paused.has(target)) {
            const loops = loopsIn(target);
            loops.forEach((a) => a.pause());
            paused.set(target, loops);
          }
        }
      },
      // Wake loops a little before the section scrolls in so nothing looks frozen on arrival
      { rootMargin: "50% 0px" },
    );

    // Let sections create their loops (useGSAP runs in layout effects, before this) then observe
    // Top-level page sections (pinned ones sit inside a ScrollTrigger pin-spacer, so not "main > section")
    document.querySelectorAll("main section, footer.ft").forEach((s) => {
      if (!s.parentElement?.closest("section")) io.observe(s);
    });

    return () => {
      io.disconnect();
      paused.forEach((loops, el) => {
        el.removeAttribute("data-offscreen");
        loops.forEach((a) => a.resume());
      });
    };
  }, []);
}
