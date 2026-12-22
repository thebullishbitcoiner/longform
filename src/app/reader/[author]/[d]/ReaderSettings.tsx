'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { ReaderPrefs } from '@/hooks/useReaderPrefs';
import styles from './ReaderSettings.module.css';

type Props = {
  prefs: ReaderPrefs;
  onChange: (change: Partial<ReaderPrefs>) => void;
};

const SIZES = ['Small', 'Default', 'Large', 'Extra large'];

/** "Aa" button and panel: text size, typeface and theme for reading. */
export default function ReaderSettings({ prefs, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);

  // Close on outside tap or Escape.
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={styles.root} ref={rootRef}>
      <button
        type="button"
        className={`${styles.trigger} ${open ? styles.triggerOpen : ''}`}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label="Reading settings"
        onClick={() => setOpen((o) => !o)}
      >
        <span className={styles.aSmall}>A</span>
        <span className={styles.aLarge}>a</span>
      </button>

      {open && (
        <div id={panelId} className={styles.panel} role="dialog" aria-label="Reading settings">
          <div className={styles.group}>
            <span className={styles.groupLabel}>Text size</span>
            <div className={styles.sizeRow}>
              <button
                type="button"
                className={styles.step}
                aria-label="Smaller text"
                disabled={prefs.size <= 0}
                onClick={() => onChange({ size: prefs.size - 1 })}
              >
                <span style={{ fontSize: '0.8rem' }}>A</span>
              </button>
              <div className={styles.dots} aria-live="polite" aria-label={`Text size: ${SIZES[prefs.size]}`}>
                {SIZES.map((label, i) => (
                  <button
                    key={label}
                    type="button"
                    className={`${styles.dot} ${i <= prefs.size ? styles.dotOn : ''}`}
                    aria-label={label}
                    aria-pressed={i === prefs.size}
                    onClick={() => onChange({ size: i })}
                  />
                ))}
              </div>
              <button
                type="button"
                className={styles.step}
                aria-label="Larger text"
                disabled={prefs.size >= 3}
                onClick={() => onChange({ size: prefs.size + 1 })}
              >
                <span style={{ fontSize: '1.2rem' }}>A</span>
              </button>
            </div>
          </div>

          <div className={styles.group}>
            <span className={styles.groupLabel}>Font</span>
            <div className={styles.segmented} role="group" aria-label="Font">
              {(['sans', 'serif'] as const).map((font) => (
                <button
                  key={font}
                  type="button"
                  className={`${styles.segment} ${prefs.font === font ? styles.segmentOn : ''} ${
                    font === 'serif' ? styles.serifSample : ''
                  }`}
                  aria-pressed={prefs.font === font}
                  onClick={() => onChange({ font })}
                >
                  {font === 'sans' ? 'Sans' : 'Serif'}
                </button>
              ))}
            </div>
          </div>

          <div className={styles.group}>
            <span className={styles.groupLabel}>Theme</span>
            <div className={styles.themes} role="group" aria-label="Theme">
              {(['dark', 'sepia'] as const).map((theme) => (
                <button
                  key={theme}
                  type="button"
                  className={`${styles.theme} ${styles[`theme_${theme}`]} ${prefs.theme === theme ? styles.themeOn : ''}`}
                  aria-pressed={prefs.theme === theme}
                  onClick={() => onChange({ theme })}
                >
                  {theme === 'dark' ? 'Dark' : 'Sepia'}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
