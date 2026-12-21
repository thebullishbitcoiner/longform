import React, { useState } from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import styles from './page.module.css';

const PRESET_AMOUNTS = [21, 100, 500, 1000, 5000, 10000];
const LAST_AMOUNT_KEY = 'longform_lastZapAmount';

function initialAmount(): number {
  if (typeof window === 'undefined') return 100;
  const stored = Number(localStorage.getItem(LAST_AMOUNT_KEY));
  return Number.isInteger(stored) && stored > 0 ? stored : 100;
}

interface ZapModalProps {
  isOpen: boolean;
  onClose: () => void;
  onZap: (amountSats: number, comment: string) => void;
  isZapping: boolean;
  authorName: string;
}

export default function ZapModal({ isOpen, onClose, onZap, isZapping, authorName }: ZapModalProps) {
  if (!isOpen) return null;
  return <ZapModalBody onClose={onClose} onZap={onZap} isZapping={isZapping} authorName={authorName} />;
}

function ZapModalBody({ onClose, onZap, isZapping, authorName }: Omit<ZapModalProps, 'isOpen'>) {
  const [amount, setAmount] = useState<number>(initialAmount);
  const [customAmount, setCustomAmount] = useState(() =>
    PRESET_AMOUNTS.includes(initialAmount()) ? '' : String(initialAmount())
  );
  const [comment, setComment] = useState('');

  const effectiveAmount = customAmount.trim() ? Number(customAmount) : amount;
  const isValid = Number.isInteger(effectiveAmount) && effectiveAmount > 0;

  const submit = () => {
    if (!isValid || isZapping) return;
    try {
      localStorage.setItem(LAST_AMOUNT_KEY, String(effectiveAmount));
    } catch {
      /* ignore */
    }
    onZap(effectiveAmount, comment.trim());
  };

  return (
    <div className={styles.emojiModalOverlay} onClick={onClose}>
      <div className={styles.emojiModal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.emojiMenuContent}>
          <div className={styles.emojiMenuHeader}>
            <span className={styles.emojiMenuTitle}>Zap {authorName}</span>
            <button className={styles.emojiMenuClose} onClick={onClose} aria-label="Close">
              <XMarkIcon className={styles.emojiMenuCloseIcon} />
            </button>
          </div>

          <div className={styles.zapAmountGrid}>
            {PRESET_AMOUNTS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`${styles.zapAmountButton} ${
                  !customAmount.trim() && amount === preset ? styles.zapAmountButtonActive : ''
                }`}
                onClick={() => {
                  setAmount(preset);
                  setCustomAmount('');
                }}
              >
                ⚡ {preset.toLocaleString()}
              </button>
            ))}
          </div>

          <input
            className={styles.zapInput}
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            placeholder="Custom amount (sats)"
            value={customAmount}
            onChange={(e) => setCustomAmount(e.target.value)}
          />
          <input
            className={styles.zapInput}
            type="text"
            maxLength={280}
            placeholder="Add a comment (optional)"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit();
            }}
          />

          <button
            type="button"
            className={styles.zapSubmitButton}
            onClick={submit}
            disabled={!isValid || isZapping}
          >
            {isZapping
              ? 'Getting invoice…'
              : isValid
                ? `Zap ${effectiveAmount.toLocaleString()} sats`
                : 'Enter an amount'}
          </button>
        </div>
      </div>
    </div>
  );
}
