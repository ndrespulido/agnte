'use client';

import { parseComposer } from '@agnte/core';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createTag, createVerse, fetchTags, type TagView } from './api';
import {
  contentTypeOf,
  kindOfFile,
  uploadAttachment,
  type AttachmentKind,
} from './attach';
import { dateLine, enterSends, resolveTags, verseFrom } from './compose';
import { Icon } from './Icon';
import { useStrings } from './locale';
import { VerseSheet } from './VerseSheet';

/**
 * The composer bar: type a verse the way you would message yourself (§12.3).
 *
 * The text is parsed on every keystroke, on the device, by a deterministic
 * grammar — no model reads it. The card above the bar shows what was
 * understood *before* anything is saved, so a wrong reading is visible while
 * it can still be retyped. The literal text is stored with the verse.
 *
 * Photos, files and voice notes are attached from the bar too — picked,
 * pasted or recorded — and upload while the person is still typing.
 *
 * The plus opens the form *with* what the bar holds, for what typing cannot
 * say (deep time) and for carrying on in fields instead of text.
 */
interface Attachment {
  key: number;
  name: string;
  kind: AttachmentKind;
  status: 'working' | 'ready' | 'failed';
  mediaId: string | null;
  reason: string | null;
}

export function Composer({ onAdded }: { onAdded: () => void }) {
  const s = useStrings();
  const [text, setText] = useState('');
  const [tags, setTags] = useState<TagView[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [recording, setRecording] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const nextKey = useRef(0);
  const picker = useRef<HTMLInputElement | null>(null);
  const box = useRef<HTMLTextAreaElement | null>(null);

  /*
   * The box grows with what is typed, up to a cap, so what was already
   * written stays on screen — a one-line input scrolled it out of sight and
   * made a long verse something to be written blind. Reset to `auto` first so
   * it also shrinks when text is deleted or the bar is cleared after sending.
   */
  useLayoutEffect(() => {
    const field = box.current;
    if (!field) return;
    // Empty is one line whatever the placeholder does: on a narrow screen the
    // placeholder wraps, and sizing to it would make the bar tall at rest.
    field.style.height = 'auto';
    field.style.height = text === '' ? '' : `${field.scrollHeight}px`;
  }, [text]);

  /*
   * Tell the page how tall the bar is.
   *
   * The timeline pads its bottom so the last verse is never underneath the
   * bar. That padding assumed a one-line bar; a six-line one covers far more.
   */
  const root = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const publish = () =>
      document.documentElement.style.setProperty(
        '--composer-height',
        `${element.getBoundingClientRect().height}px`,
      );
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty('--composer-height');
    };
  }, []);
  const recorder = useRef<MediaRecorder | null>(null);

  function attach(files: readonly File[]) {
    for (const file of files) {
      const key = (nextKey.current += 1);
      const kind = kindOfFile(contentTypeOf(file));
      const name =
        kind === 'audio' && file.name.startsWith('voice-note')
          ? s.composerBar.voiceNote
          : file.name || s.composerBar.file;
      setAttachments((current) => [
        ...current,
        { key, name, kind, status: 'working', mediaId: null, reason: null },
      ]);

      const settle = (patch: Partial<Attachment>) =>
        setAttachments((current) =>
          current.map((item) => (item.key === key ? { ...item, ...patch } : item)),
        );
      uploadAttachment(file).then(
        (mediaId) => settle({ status: 'ready', mediaId }),
        // The server's reason, translated: "too large" and "that kind of file
        // cannot be added" are the two a person will actually meet.
        (cause: unknown) =>
          settle({
            status: 'failed',
            reason: cause instanceof Error ? cause.message : s.composerBar.attachFailed,
          }),
      );
    }
  }

  /**
   * Hold to talk would be the chat gesture; a toggle is what works with a
   * mouse, a keyboard and a screen reader alike, so it is a toggle.
   *
   * The recording is whatever container the browser produces (webm in Chrome
   * and Firefox, mp4 in Safari) and is attached like any other file. Nothing
   * transcribes it yet.
   */
  async function toggleRecording() {
    if (recorder.current) {
      recorder.current.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const started = new MediaRecorder(stream);
      started.ondataavailable = (event) => chunks.push(event.data);
      started.onstop = () => {
        // Release the microphone, or the browser's "recording" light stays on.
        for (const track of stream.getTracks()) track.stop();
        recorder.current = null;
        setRecording(false);

        const type = started.mimeType.split(';')[0] || 'audio/webm';
        const blob = new Blob(chunks, { type });
        if (blob.size > 0) {
          const extension = type === 'audio/mp4' ? 'm4a' : 'weba';
          attach([new File([blob], `voice-note.${extension}`, { type })]);
        }
      };
      recorder.current = started;
      started.start();
      setRecording(true);
      setError(null);
    } catch {
      setError(s.composerBar.noMicrophone);
    }
  }

  // Leaving the page mid-recording must not leave the microphone open.
  useEffect(() => () => recorder.current?.stop(), []);

  useEffect(() => {
    let cancelled = false;
    // Without the list, every typed tag would read as "new" — wrong, but
    // harmless: saving looks names up again and the server refuses a
    // duplicate. So a failure here is not worth interrupting anyone for.
    fetchTags()
      .then((loaded) => {
        if (!cancelled) setTags(loaded);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const typed = text.trim();
  // `now` is taken per parse: "today" typed at 23:59 and sent at 00:01 should
  // be read at the moment it was last looked at, not when the page opened.
  // An attachment alone is something to send — a photo, a tag, nothing else
  // is a whole verse (CLAUDE.md) — so the card appears for it too.
  const active = typed !== '' || attachments.length > 0;
  const composed = useMemo(
    () => (active ? parseComposer(typed, { strings: s, now: new Date() }) : null),
    [active, typed, s],
  );
  const resolved = useMemo(
    () => (composed === null ? [] : resolveTags(composed.tags, tags)),
    [composed, tags],
  );
  const uploading = attachments.some((item) => item.status === 'working');
  // Not while something is still uploading: the verse would be saved without
  // it, and the upload would finish attached to nothing.
  const canSend = composed !== null && resolved.length > 0 && !saving && !uploading;

  async function send() {
    if (composed === null || resolved.length === 0 || saving || uploading) return;
    setSaving(true);
    setError(null);

    try {
      const made: TagView[] = [];
      const labels = [];
      for (const tag of resolved) {
        const final = tag.existing ?? (await createTag(tag.name));
        if (tag.existing === null) made.push(final);
        labels.push({ id: final.id, name: final.name, label: final.label });
      }
      if (made.length > 0) setTags((current) => [...current, ...made]);

      await createVerse(
        {
          ...verseFrom(composed, typed, new Date()),
          tagIds: labels.map((tag) => tag.id),
          // A failed attachment is left out rather than blocking the verse;
          // its chip says it failed, in the server's words.
          mediaIds: attachments.flatMap((item) =>
            item.mediaId === null ? [] : [item.mediaId],
          ),
        },
        labels,
      );
      setText('');
      setAttachments([]);
      onAdded();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : s.verse.couldNotSave);
    } finally {
      setSaving(false);
    }
  }

  const date = composed === null ? null : dateLine(composed, new Date(), s);
  const properties = composed === null ? [] : Object.entries(composed.properties);

  return (
    <div className="composer" ref={root}>
      {composed !== null ? (
        <div
          className="composer-card"
          aria-live="polite"
          aria-label={s.composerBar.understood}
        >
          {composed.xp !== null ? <p className="composer-note">{composed.xp}</p> : null}

          <dl className="composer-facts">
            {date !== null ? (
              <div>
                <dt>{s.verse.when}</dt>
                <dd>{date}</dd>
              </div>
            ) : null}
            {composed.location !== null ? (
              <div>
                <dt>{s.verse.where}</dt>
                <dd>{composed.location}</dd>
              </div>
            ) : null}
            {composed.rating !== null ? (
              <div>
                <dt>{s.verse.rating}</dt>
                <dd>{composed.rating}/10</dd>
              </div>
            ) : null}
            {composed.visibility !== null ? (
              <div>
                <dt>{s.verse.visibility}</dt>
                <dd>{composed.visibility}</dd>
              </div>
            ) : null}
            {properties.map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>

          {resolved.length > 0 ? (
            <p className="composer-tags">
              {resolved.map((tag) => (
                <span key={tag.name}>
                  .{tag.name}
                  {tag.existing === null ? <em> {s.composerBar.newTag}</em> : null}
                </span>
              ))}
            </p>
          ) : (
            <p className="composer-hint">{s.composerBar.needsTag}</p>
          )}

          {composed.unread.length > 0 ? (
            <p className="composer-hint">
              {s.composerBar.notUnderstood}{' '}
              {composed.unread.map((item) => `${item.key}: ${item.value}`).join(' · ')}
            </p>
          ) : null}

          {attachments.length > 0 ? (
            <ul className="composer-attachments">
              {attachments.map((item) => (
                <li key={item.key} className={item.status}>
                  <span>
                    {item.status === 'failed' ? (item.reason ?? item.name) : item.name}
                  </span>
                  <button
                    type="button"
                    aria-label={`${s.composerBar.remove} ${item.name}`}
                    onClick={() =>
                      setAttachments((current) =>
                        current.filter((other) => other.key !== item.key),
                      )
                    }
                  >
                    <Icon name="close" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {/* Outside the card: a refused microphone has no card to appear in. */}
      {error !== null ? (
        <p className="error composer-error" role="alert">
          {error}
        </p>
      ) : null}

      <form
        className="composer-bar"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <button
          type="button"
          className="composer-plus"
          aria-label={s.composerBar.openForm}
          // Not mid-upload: the form takes over what is attached, and a file
          // still on its way would be left behind in the bar.
          disabled={uploading}
          onClick={() => setFormOpen(true)}
        >
          <Icon name="plus" />
        </button>

        {/* One pill: the text, with attach and record inside it at the far
            end, the way a chat field carries its own tools. */}
        <div className="composer-field">
          <textarea
            ref={box}
            rows={1}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (
                enterSends({
                  key: event.key,
                  shiftKey: event.shiftKey,
                  isComposing: event.nativeEvent.isComposing,
                  touchFirst: window.matchMedia('(pointer: coarse)').matches,
                })
              ) {
                event.preventDefault();
                void send();
              }
            }}
            onPaste={(event) => {
              // A pasted screenshot or file is attached; pasted text is left
              // to the browser, which already knows how to paste text.
              const files = [...event.clipboardData.files];
              if (files.length === 0) return;
              event.preventDefault();
              attach(files);
            }}
            placeholder={recording ? s.composerBar.recording : s.composerBar.placeholder}
            aria-label={s.composerBar.placeholder}
            autoComplete="off"
            autoCapitalize="sentences"
            enterKeyHint="enter"
          />
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              attach([...(event.target.files ?? [])]);
              // Reset, or picking the same file twice in a row does nothing.
              event.target.value = '';
            }}
          />
          <button
            type="button"
            className="composer-tool"
            aria-label={s.composerBar.attach}
            onClick={() => picker.current?.click()}
          >
            <Icon name="clip" />
          </button>
          <button
            type="button"
            className="composer-tool"
            aria-label={recording ? s.composerBar.stopRecording : s.composerBar.record}
            aria-pressed={recording}
            onClick={() => void toggleRecording()}
          >
            <Icon name={recording ? 'stop' : 'mic'} />
          </button>
        </div>

        <button
          type="submit"
          className="composer-send"
          disabled={!canSend}
          aria-label={saving ? s.common.saving : s.composerBar.send}
        >
          <Icon name="send" />
        </button>
      </form>

      {formOpen ? (
        <VerseSheet
          // The bar's own state, handed over: what was typed is already in
          // the fields when the form opens, so "write, then press plus to add
          // photos" continues the same verse instead of starting another.
          {...(composed !== null
            ? {
                draft: {
                  typedText: typed,
                  // Shortcuts expanded here, where the tag list is known.
                  composed: { ...composed, tags: resolved.map((tag) => tag.name) },
                  attachments: attachments.flatMap((item) =>
                    item.mediaId === null
                      ? []
                      : [{ mediaId: item.mediaId, name: item.name }],
                  ),
                },
              }
            : {})}
          onClose={() => setFormOpen(false)}
          onMinimise={(back) => {
            // The form's contents become the bar's: the text, and everything
            // attached as chips. The form is closed, not hidden — what it held
            // now lives here, and reopening it starts from here.
            setText(back.text);
            setAttachments(
              back.attachments.map((item) => ({
                key: (nextKey.current += 1),
                name: item.name,
                kind: item.kind,
                status: 'ready' as const,
                mediaId: item.mediaId,
                reason: null,
              })),
            );
            setFormOpen(false);
          }}
          onSaved={() => {
            setFormOpen(false);
            // The verse is saved; the bar must not still be holding it.
            setText('');
            setAttachments([]);
            onAdded();
          }}
        />
      ) : null}
    </div>
  );
}
