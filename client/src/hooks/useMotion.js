import { useRef } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';

gsap.registerPlugin(useGSAP);

export function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Crisp page/section entrance animation scoped to containerRef.
 */
export function usePageEntrance(deps = []) {
  const containerRef = useRef(null);

  useGSAP(
    () => {
      if (prefersReducedMotion() || !containerRef.current) return;
      gsap.from(containerRef.current, {
        opacity: 0,
        y: 12,
        duration: 0.34,
        ease: 'power3.out',
        clearProps: 'transform,opacity'
      });
    },
    { scope: containerRef, dependencies: deps }
  );

  return containerRef;
}

/**
 * Staggered entrance for metric cards, rows, or findings inside containerRef.
 */
export function useStaggerCards(selector = '[data-animate="card"]', deps = []) {
  const containerRef = useRef(null);

  useGSAP(
    () => {
      if (prefersReducedMotion() || !containerRef.current) return;
      const targets = containerRef.current.querySelectorAll(selector);
      if (!targets.length) return;
      gsap.from(targets, {
        opacity: 0,
        y: 14,
        scale: 0.985,
        duration: 0.36,
        stagger: 0.055,
        ease: 'power3.out',
        clearProps: 'transform,opacity'
      });
    },
    { scope: containerRef, dependencies: deps }
  );

  return containerRef;
}

/**
 * Smooth slide-in for Architecture Explorer inspector panel or side drawers.
 */
export function usePanelSlide(deps = []) {
  const panelRef = useRef(null);

  useGSAP(
    () => {
      if (prefersReducedMotion() || !panelRef.current) return;
      gsap.from(panelRef.current, {
        opacity: 0,
        x: 16,
        duration: 0.28,
        ease: 'power2.out',
        clearProps: 'transform,opacity'
      });
    },
    { scope: panelRef, dependencies: deps }
  );

  return panelRef;
}

/**
 * Modal enter transition (scale + fade).
 */
export function useModalMotion(open) {
  const modalRef = useRef(null);

  useGSAP(
    () => {
      if (!open || prefersReducedMotion() || !modalRef.current) return;
      gsap.from(modalRef.current, {
        opacity: 0,
        scale: 0.96,
        y: 8,
        duration: 0.22,
        ease: 'power2.out',
        clearProps: 'transform,opacity'
      });
    },
    { scope: modalRef, dependencies: [open] }
  );

  return modalRef;
}

/**
 * Subtle one-time sidebar navigation stagger on mount.
 */
export function useSidebarStagger() {
  const navRef = useRef(null);

  useGSAP(
    () => {
      if (prefersReducedMotion() || !navRef.current) return;
      const items = navRef.current.querySelectorAll('[data-animate="nav-item"]');
      if (!items.length) return;
      gsap.from(items, {
        opacity: 0,
        x: -10,
        duration: 0.3,
        stagger: 0.035,
        ease: 'power2.out',
        clearProps: 'transform,opacity'
      });
    },
    { scope: navRef, dependencies: [] }
  );

  return navRef;
}

/**
 * Sequenced timeline reveal for Change Analysis report sections.
 */
export function useReportReveal(deps = []) {
  const reportRef = useRef(null);

  useGSAP(
    () => {
      if (prefersReducedMotion() || !reportRef.current) return;
      const sections = reportRef.current.querySelectorAll('[data-animate="report-section"]');
      if (!sections.length) return;
      gsap.from(sections, {
        opacity: 0,
        y: 14,
        duration: 0.34,
        stagger: 0.07,
        ease: 'power3.out',
        clearProps: 'transform,opacity'
      });
    },
    { scope: reportRef, dependencies: deps }
  );

  return reportRef;
}
