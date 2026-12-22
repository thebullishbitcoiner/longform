import styles from './PageSkeleton.module.css';

type Variant = 'feed' | 'article' | 'profile' | 'dashboard' | 'list';

const LABELS: Record<Variant, string> = {
  feed: 'Loading your reads',
  article: 'Loading article',
  profile: 'Loading profile',
  dashboard: 'Loading your dashboard',
  list: 'Loading your articles',
};

/** One shimmering placeholder block. */
function Bone({ className = '', style }: { className?: string; style?: React.CSSProperties }) {
  return <span className={`${styles.bone} ${className}`} style={style} aria-hidden="true" />;
}

function Lines({ count, last = '60%' }: { count: number; last?: string }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <Bone key={i} className={styles.line} style={i === count - 1 ? { width: last } : undefined} />
      ))}
    </>
  );
}

function FeedCard() {
  return (
    <div className={styles.feedCard}>
      <div className={styles.cardBody}>
        <Bone className={styles.cardTitle} />
        <Bone className={styles.cardTitle} style={{ width: '55%' }} />
        <Lines count={2} last="80%" />
        <div className={styles.metaRow}>
          <Bone className={styles.avatarSm} />
          <Bone className={styles.metaText} />
        </div>
      </div>
      <Bone className={styles.thumb} />
    </div>
  );
}

/**
 * Page-shaped loading placeholder, so content appears where it was hinted
 * instead of after a centred spinner.
 */
export default function PageSkeleton({ variant }: { variant: Variant }) {
  return (
    <div className={`${styles.root} ${styles[variant]}`} role="status" aria-live="polite" aria-busy="true">
      <span className={styles.srOnly}>{LABELS[variant]}…</span>

      {variant === 'feed' && (
        <>
          <div className={styles.feedHeader}>
            <Bone className={styles.pageTitle} />
            <Bone className={styles.pill} />
          </div>
          {Array.from({ length: 5 }, (_, i) => (
            <FeedCard key={i} />
          ))}
        </>
      )}

      {variant === 'article' && (
        <>
          <Bone className={styles.hero} />
          <div className={styles.articleBody}>
            <Bone className={styles.articleTitle} />
            <Bone className={styles.articleTitle} style={{ width: '70%' }} />
            <div className={styles.metaRow}>
              <Bone className={styles.metaText} />
            </div>
            <Bone className={styles.metaText} style={{ width: '30%', marginTop: '0.625rem' }} />
            <div className={styles.paragraph}>
              <Lines count={4} last="75%" />
            </div>
            <div className={styles.paragraph}>
              <Lines count={5} last="50%" />
            </div>
            <div className={styles.paragraph}>
              <Lines count={3} last="85%" />
            </div>
          </div>
        </>
      )}

      {variant === 'profile' && (
        <>
          <Bone className={styles.banner} />
          <div className={styles.profileHead}>
            <Bone className={styles.avatarLg} />
            <Bone className={styles.profileName} />
            <Bone className={styles.metaText} style={{ width: '40%' }} />
            <Lines count={2} last="70%" />
          </div>
          <div className={styles.tabsRow}>
            <Bone className={styles.tab} />
            <Bone className={styles.tab} />
          </div>
          {Array.from({ length: 3 }, (_, i) => (
            <FeedCard key={i} />
          ))}
        </>
      )}

      {variant === 'dashboard' && (
        <>
          <Bone className={styles.pageTitle} style={{ margin: '0 auto 0.75rem' }} />
          <Bone className={styles.metaText} style={{ width: '45%', margin: '0 auto 2rem' }} />
          <Bone className={styles.pill} style={{ width: '12rem', marginBottom: '1.25rem' }} />
          <div className={styles.tiles}>
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className={styles.tile}>
                <Bone className={styles.tileIcon} />
                <Bone className={styles.tileNumber} />
                <Bone className={styles.metaText} style={{ width: '60%' }} />
              </div>
            ))}
          </div>
          {Array.from({ length: 2 }, (_, i) => (
            <div key={i} className={styles.chartCard}>
              <Bone className={styles.cardTitle} style={{ width: '35%' }} />
              <div className={styles.bars}>
                {[40, 65, 30, 80, 55, 20, 70, 45, 60, 35, 75, 50].map((h, j) => (
                  <Bone key={j} className={styles.bar} style={{ height: `${h}%` }} />
                ))}
              </div>
            </div>
          ))}
        </>
      )}

      {variant === 'list' && (
        <>
          {['Drafts', 'Published'].map((section) => (
            <div key={section} className={styles.listSection}>
              <Bone className={styles.cardTitle} style={{ width: '9rem' }} />
              {Array.from({ length: 3 }, (_, i) => (
                <div key={i} className={styles.listRow}>
                  <Bone className={styles.cardTitle} style={{ width: `${70 - i * 12}%` }} />
                  <Bone className={styles.metaText} style={{ width: '30%' }} />
                </div>
              ))}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
