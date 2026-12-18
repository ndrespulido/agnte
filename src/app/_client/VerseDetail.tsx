'use client';

import { useCallback, useEffect, useState } from 'react';
import { deleteVerse, fetchVerse, type VerseView } from './api';
import { isImage, OtherMedia } from './Attachments';
import { Icon } from './Icon';
import { Linked } from './Linked';
import { VerseSheet } from './VerseSheet';
import { deepTimeLabel, headerLabel, placementOf, timeLabel } from '@agnte/core';
import { failureMessage, useStrings } from './locale';
import type { Strings } from '@agnte/core';

/**
 * One verse, in full.
 *
 * This is the screen the media pipeline was already built for: it shows the
 * `medium` variant (1024px), which until now nothing rendered — the timeline
 * deliberately shows only `thumb`, and the original exists to re-derive from.
 *
 * It re-fetches on open rather than taking the row the timeline already has.
 * The timeline's copy can be minutes old, its signed media URLs expire, and
 * editing needs a `version` that is actually current — opening an editor on a
 * stale version means a 409 on the first save every time.
 */
export function VerseDetail({
  verseId,
  edit,
  onClose,
  onChanged,
}: {
  verseId: string;
  /**
   * Go straight to the editor, optionally on one field.
   *
   * How a verse opens from the timeline: a tap is "I want to change this",
   * and a read-only view in between was a second tap to say so. The verse is
   * still fetched fresh first — an editor on a stale `version` gets a 409 on
   * its first save.
   */
  edit?: { field: string | null };
  onClose: () => void;
  /** A write happened: the timeline behind this needs to refetch. */
  onChanged: () => void;
}) {
  const s = useStrings();
  const [verse, setVerse] = useState<VerseView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(edit !== undefined);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const load = useCallback(() => {
    let cancelled = false;

    fetchVerse(verseId)
      .then((fetched) => {
        if (!cancelled) setVerse(fetched);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : '');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [verseId]);

  useEffect(load, [load]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Only when the sheet is not up — otherwise one Escape closes both, and
      // an accidental key press throws away an edit in progress.
      if (event.key === 'Escape' && !editing) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, editing]);

  async function remove() {
    if (!verse) return;

    try {
      await deleteVerse(verse.id, verse.version);
      // No `onChanged()` here, unlike an edit. A delete is only *queued* at
      // this point, so a refetch races it and brings the verse straight back
      // (it was found doing exactly that: gone on the server, still on screen
      // until a reload). The queue hides the row at once, and the timeline
      // drops it for good when the delete has gone through.
      onClose();
    } catch (cause) {
      setConfirmingDelete(false);
      setError(cause instanceof Error ? cause.message : '');
    }
  }

  if (editing && verse) {
    return (
      <VerseSheet
        initial={verse}
        focusField={edit?.field ?? null}
        onDelete={remove}
        // Opened straight into the editor, there is no read view to fall
        // back to: leaving the editor is leaving the verse.
        onClose={edit ? onClose : () => setEditing(false)}
        onSaved={() => {
          onChanged();
          if (edit) {
            onClose();
            return;
          }
          setEditing(false);
          // Re-read rather than trusting the sheet's own result: the resolved
          // visibility and the media URLs are both server-computed, and the
          // version has moved on.
          load();
        }}
      />
    );
  }

  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <div
        className="sheet verse-detail"
        role="dialog"
        aria-modal="true"
        aria-label={s.verse.label}
        onClick={(event) => event.stopPropagation()}
      >
        {/* Put the verse down from the top, where it opened — the same chevron
            the editor has. Close at the foot is still there for a keyboard. */}
        <button
          type="button"
          className="sheet-minimise"
          aria-label={s.common.close}
          title={s.common.close}
          onClick={onClose}
        >
          <Icon name="chevronDown" />
        </button>
        {error !== null ? (
          <p className="notice error" role="alert">
            {failureMessage(error, s.verse.couldNotOpen)}
          </p>
        ) : null}

        {verse === null ? (
          error ? null : (
            <p className="notice">{s.common.loading}</p>
          )
        ) : (
          <>
            <p className="detail-date">{whenOf(verse, s)}</p>

            {verse.media.some(isImage) ? (
              <ul className="detail-media">
                {verse.media.filter(isImage).map((media) =>
                  media.mediumUrl ? (
                    <li key={media.id}>
                      {/* eslint-disable-next-line @next/next/no-img-element --
                          a short-lived signed URL; next/image would cache it
                          through the optimiser past the point it stays valid. */}
                      <img src={media.mediumUrl} alt="" />
                    </li>
                  ) : (
                    <li key={media.id} className="pending">
                      {media.status === 'failed'
                        ? s.verse.photoUnprocessable
                        : s.verse.stillProcessing}
                    </li>
                  ),
                )}
              </ul>
            ) : null}

            <OtherMedia media={verse.media} />

            {verse.xp ? (
              <p className="detail-xp">
                <Linked text={verse.xp} />
              </p>
            ) : null}

            <dl className="detail-facts">
              {verse.location ? (
                <div>
                  <dt>{s.verse.where}</dt>
                  <dd>{verse.location}</dd>
                </div>
              ) : null}
              {verse.rating !== null ? (
                <div>
                  <dt>{s.verse.rating}</dt>
                  <dd>{verse.rating}/10</dd>
                </div>
              ) : null}
              <div>
                <dt>{s.verse.visibility}</dt>
                <dd>
                  {visibilityLabel(verse.visibility, s)}
                  {/* Worth saying which of the two identical-looking cases
                      this is — an inherited value moves when a tag changes. */}
                  {verse.explicitVisibility === null ? s.verse.fromItsTags : ''}
                </dd>
              </div>
              {Object.entries(verse.properties).map(([key, value]) => (
                <div key={key}>
                  <dt>{key.replace(/-/g, ' ')}</dt>
                  <dd>
                    <Linked text={value} />
                  </dd>
                </div>
              ))}
            </dl>

            <p className="verse-tags">
              {verse.tags.map((tag) => (
                <span key={tag.id} className="tag">
                  {tag.label}
                </span>
              ))}
            </p>

            <div className="sheet-actions">
              <button type="button" className="quiet" onClick={onClose}>
                {s.common.close}
              </button>
              {confirmingDelete ? (
                <>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => setConfirmingDelete(false)}
                  >
                    Keep
                  </button>
                  <button type="button" className="danger" onClick={() => void remove()}>
                    {s.verse.deleteForGood}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => setConfirmingDelete(true)}
                  >
                    {s.common.delete}
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => setEditing(true)}
                  >
                    {s.verse.edit}
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * The one line at the top: when this happened.
 *
 * `headerLabel` needs a "now" to say "Today" against, and this is a detail
 * view opened at a moment rather than a list rendered against one anchor, so
 * the clock is read here — the one place in this file that does.
 */
function whenOf(verse: VerseView, s: Strings): string {
  const placement = placementOf(verse);
  if (placement.kind === 'deep-time') return deepTimeLabel(placement.years, s);
  if (placement.kind === 'undated') return s.common.noDate;

  const day = headerLabel(placement, new Date(), s);
  const time = timeLabel(placement);
  return time ? `${day}, ${time}` : day;
}

/**
 * The resolved visibility, in words.
 *
 * A lookup rather than the raw value, which is an API token (`private`) that
 * happened to read as English. It stops reading as anything at all in a
 * Chinese interface, and a value the server chose is not a value to print.
 */
function visibilityLabel(visibility: string, s: Strings): string {
  if (visibility === 'shared') return s.verse.visibilityShared;
  if (visibility === 'public') return s.verse.visibilityPublic;
  return s.verse.visibilityPrivate;
}
