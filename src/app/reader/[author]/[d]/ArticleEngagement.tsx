import React from 'react';
import { ArrowPathIcon, BoltIcon, ChatBubbleLeftIcon, HeartIcon } from '@heroicons/react/24/outline';
import styles from './page.module.css';

interface ArticleEngagementProps {
  zaps: number;
  likes: number;
  comments: number;
  reposts: number;
  onZapsClick: () => void;
  onReactionsClick: () => void;
  onCommentsClick: () => void;
  onRepostsClick: () => void;
  onHeartClick: () => void;
  isSubmittingHeartReaction: boolean;
  onCommentIconClick: () => void;
  onRepostIconClick: () => void;
  isSubmittingRepost: boolean;
  onZapIconClick: () => void;
  isZapping: boolean;
}

export default function ArticleEngagement({
  zaps,
  likes,
  comments,
  reposts,
  onZapsClick,
  onReactionsClick,
  onCommentsClick,
  onRepostsClick,
  onHeartClick,
  isSubmittingHeartReaction,
  onCommentIconClick,
  onRepostIconClick,
  isSubmittingRepost,
  onZapIconClick,
  isZapping,
}: ArticleEngagementProps) {
  return (
    <>
      <div className={styles.statsSection}>
        <button className={styles.statItem} onClick={onZapsClick}>
          {zaps} Zap{zaps !== 1 ? 's' : ''}
        </button>
        <button className={styles.statItem} onClick={onReactionsClick}>
          {likes} Reaction{likes !== 1 ? 's' : ''}
        </button>
        <button className={styles.statItem} onClick={onCommentsClick}>
          {comments} Comment{comments !== 1 ? 's' : ''}
        </button>
        <button className={styles.statItem} onClick={onRepostsClick}>
          {reposts} Repost{reposts !== 1 ? 's' : ''}
        </button>
      </div>

      <div className={styles.actionIcons}>
        <BoltIcon
          className={`${styles.actionIcon} ${isZapping ? styles.actionIconLoading : ''}`}
          onClick={onZapIconClick}
          role="button"
          aria-label="Zap"
        />
        <HeartIcon
          className={`${styles.actionIcon} ${isSubmittingHeartReaction ? styles.actionIconLoading : ''}`}
          onClick={onHeartClick}
        />
        <ChatBubbleLeftIcon
          className={styles.actionIcon}
          onClick={onCommentIconClick}
          role="button"
          aria-label="Write a comment"
        />
        <ArrowPathIcon
          className={`${styles.actionIcon} ${isSubmittingRepost ? styles.actionIconLoading : ''}`}
          onClick={isSubmittingRepost ? undefined : onRepostIconClick}
          role="button"
          aria-label="Repost"
        />
      </div>
    </>
  );
}
