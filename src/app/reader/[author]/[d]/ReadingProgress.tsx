'use client';

import { useEffect, useRef, useState } from 'react';
import styles from './ReadingProgress.module.css';

type Props = {
  /** The article body; progress runs from its top reaching the screen top to its end being visible. */
  targetRef: React.RefObject<HTMLElement | null>;
};

/**
 * Thin line that fills as the article body is read. It sits under the pinned
 * header in the installed app and at the top of the screen elsewhere.
 */
export default function ReadingProgress({ targetRef }: Props) {
  const [progress, setProgress] = useState(0);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = targetRef.current;
        const bar = barRef.current;
        if (!el || !bar) return;
        // Where the line sits is where reading "starts" on screen.
        const top = bar.getBoundingClientRect().bottom;
        const rect = el.getBoundingClientRect();
        // The floating tab bar covers the bottom of the screen in the installed app.
        const bottom = document.querySelector('.tabbar-glass')?.getBoundingClientRect().top ?? window.innerHeight;
        const visible = bottom - top;
        const total = rect.height - visible;
        const read = total <= 0 ? (rect.top <= top ? 1 : 0) : (top - rect.top) / total;
        setProgress(Math.min(1, Math.max(0, read)));
      });
    };
    measure();
    // Capture: the page may scroll inside the app frame, whose scroll events don't bubble.
    document.addEventListener('scroll', measure, { passive: true, capture: true });
    window.addEventListener('resize', measure);
    const observer = new ResizeObserver(measure);
    if (targetRef.current) observer.observe(targetRef.current);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('scroll', measure, { capture: true });
      window.removeEventListener('resize', measure);
      observer.disconnect();
    };
  }, [targetRef]);

  const percent = Math.round(progress * 100);
  return (
    <div
      ref={barRef}
      className={`${styles.track} ${progress > 0 ? styles.visible : ''}`}
      role="progressbar"
      aria-label="Reading progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <div className={styles.fill} style={{ transform: `scaleX(${progress})` }} />
    </div>
  );
}
