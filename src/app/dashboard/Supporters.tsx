'use client';

import Link from 'next/link';
import type { Engagement, SupporterProfile } from '@/nostr/dashboardStats';
import styles from './Supporters.module.css';

type Props = {
  supporters: { pubkey: string; tally: Engagement }[];
  profiles: Record<string, SupporterProfile>;
  loading: boolean;
  npubOf: (pubkey: string) => string;
  title?: string;
  emptyText?: string;
};

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

function Avatar({ name, picture, pubkey }: { name: string; picture?: string; pubkey: string }) {
  if (picture) {
    // Remote avatars of arbitrary hosts; next/image would need every host allow-listed.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={picture} alt="" className={styles.avatar} loading="lazy" referrerPolicy="no-referrer" />;
  }
  const hue = parseInt(pubkey.slice(0, 6), 16) % 360;
  return (
    <span className={styles.avatar} style={{ background: `hsl(${hue} 35% 30%)` }} aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** The people who zapped, reacted, commented and reposted most in the range. */
export default function Supporters({
  supporters,
  profiles,
  loading,
  npubOf,
  title = 'Top supporters',
  emptyText = 'No supporters in this period yet.',
}: Props) {
  return (
    <section className={styles.card} aria-labelledby="supporters-title">
      <div className={styles.head}>
        <h2 id="supporters-title" className={styles.title}>
          {title}
        </h2>
        <p className={styles.note}>Ranked by sats, then interactions</p>
      </div>

      {loading ? (
        <p className={styles.empty}>Loading supporters…</p>
      ) : supporters.length === 0 ? (
        <p className={styles.empty}>{emptyText}</p>
      ) : (
        <ol className={styles.list}>
          {supporters.map(({ pubkey, tally }, index) => {
            const npub = npubOf(pubkey);
            const profile = profiles[pubkey];
            const name = profile?.name || `${npub.slice(0, 10)}…${npub.slice(-4)}`;
            const parts = [
              tally.zaps > 0 && plural(tally.zaps, 'zap'),
              tally.reactions > 0 && plural(tally.reactions, 'reaction'),
              tally.comments > 0 && plural(tally.comments, 'comment'),
              tally.reposts > 0 && plural(tally.reposts, 'repost'),
            ].filter(Boolean);
            return (
              <li key={pubkey}>
                <Link href={`/profile/${npub}`} className={styles.row}>
                  <span className={styles.rank}>{index + 1}</span>
                  <Avatar name={name} picture={profile?.picture} pubkey={pubkey} />
                  <span className={styles.who}>
                    <span className={styles.name}>{name}</span>
                    <span className={styles.detail}>{parts.join(' · ')}</span>
                  </span>
                  {tally.sats > 0 && <span className={styles.sats}>⚡ {Math.round(tally.sats).toLocaleString()}</span>}
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
