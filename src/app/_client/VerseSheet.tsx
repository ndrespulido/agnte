'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  canReadBookings,
  createStay,
  createTag,
  createVerse,
  fetchPlaces,
  fetchTags,
  readBookings,
  updateVerse,
  uploadImage,
  type PlaceSuggestion,
  type TagView,
  type VerseView,
} from './api';
import { downscaleImage } from './downscale';
import {
  addsPlace,
  BOOKING_DETAILS,
  type Composed,
  dayLabel,
  fromDateAndTime,
  placementOf,
  type ProposedStay,
  splitTagNames,
  type Strings,
  stayFromVerse,
  staysFromBookings,
  toDateInput,
  toTimeInput,
  verseFromBookings,
} from '@agnte/core';
import { Icon } from './Icon';
import { refreshStays, useStays } from './stay-store';
import {
  contentTypeOf,
  kindOfFile,
  uploadAttachment,
  type AttachmentKind,
} from './attach';
import { draftToText } from './compose';
import { isImage } from './Attachments';
import { failureMessage, useStrings } from './locale';

/**
 * The sheet that writes a Verse — one component for both creating and
 * editing.
 *
 * They were briefly two. Every field the editor needs is a field the adder
 * should offer (a date you can only set *after* saving is a strange thing to
 * ship), and every rule about them — a tag is required, a photo still
 * uploading blocks the save — is identical. Two copies of that is two places
 * for it to drift. What actually differs is three lines: which request goes
 * out, whether there is a version to send with it, and what the button says.
 *
 * `initial` present means edit. Its `version` is carried through the save so
 * a stale write is refused (409) rather than quietly overwriting whatever
 * changed underneath.
 */
/**
 * What the composer bar hands over when the form is opened from it.
 *
 * The bar and the form are two ways of writing the same verse, so opening the
 * form mid-sentence must not throw the sentence away: what was typed arrives
 * already parsed into the fields, and anything attached in the bar comes with
 * it. Saving from the form then clears the bar.
 */
export interface SheetDraft {
  /** The bar's text, verbatim — stored with the verse as `typedText`. */
  typedText: string;
  composed: Composed;
  /** Already uploaded in the bar; shown by name and saved with the verse. */
  attachments: { mediaId: string; name: string }[];
}

export function VerseSheet({
  initial,
  draft,
  focusField = null,
  onDelete,
  onMinimise,
  onClose,
  onSaved,
}: {
  initial?: VerseView;
  draft?: SheetDraft;
  /**
   * Which field to open on: `xp`, `where`, `when`, `rating`, or `detail:<key>`.
   * Set when the verse was opened by tapping that part of its row.
   */
  focusField?: string | null;
  /** Present when editing from the timeline, where no other view offers it. */
  onDelete?: () => Promise<void> | void;
  /**
   * Present when the form was opened from the composer bar. Hands the form's
   * contents back to the bar so writing can carry on there.
   */
  onMinimise?: (back: {
    text: string;
    attachments: { mediaId: string; name: string; kind: Extra['kind'] }[];
  }) => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = initial !== undefined;
  const typed = draft?.composed;

  const [tags, setTags] = useState<TagView[]>([]);
  const [selected, setSelected] = useState<string[]>(
    initial ? initial.tags.map((t) => t.id) : [],
  );
  const s = useStrings();
  // Typed tags go in as names: the save path already finds an existing tag by
  // name and creates the rest, so there is one rule for both ways in.
  const [newTag, setNewTag] = useState(
    typed ? typed.tags.map((name) => `.${name}`).join(', ') : '',
  );
  const [xp, setXp] = useState(initial?.xp ?? typed?.xp ?? '');
  const [location, setLocation] = useState(initial?.location ?? typed?.location ?? '');
  /*
   * Everything attached that is not a picture with a preview: voice notes,
   * videos and files, and whatever the composer bar already uploaded.
   */
  const [carried, setCarried] = useState<Extra[]>(() => [
    ...(draft?.attachments ?? []).map((item) => ({
      key: item.mediaId,
      mediaId: item.mediaId,
      name: item.name,
      kind: kindOfName(item.name),
      status: 'ready' as const,
    })),
    ...(initial?.media ?? []).filter((media) => !isImage(media)).map(asExtra),
  ]);
  const startingRating = initial ? initial.rating : (typed?.rating ?? null);
  const [rating, setRating] = useState(
    startingRating === null ? '' : String(startingRating),
  );
  const [visibility, setVisibility] = useState<string>(
    initial?.explicitVisibility ?? typed?.visibility ?? '',
  );
  /*
   * A date field and an optional time, for each end of the range.
   *
   * The empty time is the precision (§2.1): blank, the verse is a day; filled
   * in, it is a moment in the zone the person is standing in. Read through
   * `placementOf` so a verse cached before precision existed opens the way the
   * timeline is already showing it.
   */
  const initialPlacement = initial ? placementOf(initial) : null;
  const initialPrecision = initial
    ? initialPlacement?.kind === 'date'
      ? initialPlacement.precision
      : null
    : (typed?.eventPrecision ?? null);
  const initialStart = initial ? initial.eventStart : (typed?.eventStart ?? null);
  const initialEnd = initial ? initial.eventEnd : (typed?.eventEnd ?? null);
  const [startDate, setStartDate] = useState(toDateInput(initialStart, initialPrecision));
  const [startTime, setStartTime] = useState(toTimeInput(initialStart, initialPrecision));
  const [endDate, setEndDate] = useState(toDateInput(initialEnd, initialPrecision));
  const [endTime, setEndTime] = useState(toTimeInput(initialEnd, initialPrecision));
  const [properties, setProperties] = useState<PropertyRow[]>(
    initial
      ? asRows(initial.properties)
      : typed
        ? withOffered(asRows(typed.properties), typed.tags)
        : [],
  );
  const [images, setImages] = useState<PickedImage[]>(
    initial ? initial.media.filter(isImage).map(asPicked) : [],
  );

  /**
   * The place is where they are from now on, not only where this happened.
   * Null until they say: a new flight or hotel is assumed to move them, and
   * anything else is assumed not to.
   */
  const [staying, setStaying] = useState<boolean | null>(null);
  /** Places read off a screenshot, to be checked and saved with the verse. */
  const [proposed, setProposed] = useState<Proposal[] | null>(null);
  const [reader, setReader] = useState<'off' | 'ready' | 'reading'>('off');
  const [readNote, setReadNote] = useState<string | null>(null);
  const stays = useStays();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const firstFieldRef = useRef<HTMLTextAreaElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  /*
   * The note grows with what is in it.
   *
   * A fixed three-row box scrolled long or multi-line text inside itself, and
   * the sheet's own padding made it look as if the text ran out of the box.
   * Reset to `auto` first so it can also shrink when text is deleted, then fit
   * to the content; the stylesheet caps it and lets it scroll past that.
   */
  useLayoutEffect(() => {
    const box = firstFieldRef.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight}px`;
  }, [xp]);

  useEffect(() => {
    void fetchTags()
      .then(setTags)
      // `''` rather than the sentence: this effect has an empty dependency
      // list, and reading the table here would make the language a dependency
      // of a fetch that should run once. Phrased at render instead.
      .catch(() => setError(''));
    // Open on the field that was tapped, when there was one and it is on the
    // sheet; otherwise on the note, as always. `CSS.escape` because a property
    // key is the person's own text and may hold anything.
    const wanted =
      focusField === null
        ? null
        : sheetRef.current?.querySelector<HTMLElement>(
            `[data-field="${CSS.escape(focusField)}"]`,
          );
    (wanted ?? firstFieldRef.current)?.focus();
    // Mount only: `focusField` is where the sheet opened, not something to
    // chase afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Escape closes. A sheet that can only be dismissed by a small × is a sheet
  // people close by reloading the page.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  /**
   * Object URLs are a manual allocation: the browser holds the blob alive
   * until they are revoked, and a sheet opened and closed a few times with
   * photos in it would keep every one of them.
   *
   * Tracked in a ref, with an unmount-only effect, rather than by depending on
   * `images` — an effect that listed `images` would run its cleanup on every
   * change to the array and revoke URLs that are still on screen, which shows
   * up as previews going blank the moment a second photo is added.
   *
   * Only blobs this sheet made go in here. An already-saved photo's preview is
   * a signed URL from the server, which is not ours to revoke.
   */
  const objectUrls = useRef(new Set<string>());
  useEffect(
    () => () => {
      for (const url of objectUrls.current) URL.revokeObjectURL(url);
      objectUrls.current.clear();
    },
    [],
  );

  const toggle = (id: string) => {
    const choosing = !selected.includes(id);
    setSelected((current) =>
      choosing ? [...current, id] : current.filter((t) => t !== id),
    );
    // The details that let a flight or a hotel say where it takes you. Offered
    // blank, and dropped again at save if left so.
    const name = tags.find((tag) => tag.id === id)?.name ?? '';
    if (choosing && !editing) setProperties((rows) => withOffered(rows, [name]));
  };

  const tagNames = [
    ...tags.filter((tag) => selected.includes(tag.id)).map((tag) => tag.name),
    ...splitTagNames(newTag).map((name) => name.replace(/^\.+/, '').toLowerCase()),
  ];
  const booked = stayFromVerse({
    tags: tagNames,
    properties: asRecord(properties),
    location,
    startDay: startDate,
    endDay: endDate,
  });
  /** What ticking the box records: the booking's place, or the verse's own. */
  const move: ProposedStay | null =
    booked ??
    (location.trim() === ''
      ? null
      : {
          place: location.trim(),
          startDay: startDate || toDateInput(new Date().toISOString(), 'minute'),
          endDay: endDate || null,
        });
  const moving = staying ?? (booked !== null && !editing);

  const readable = images.flatMap((image) =>
    image.status === 'ready' && image.mediaId !== null ? [image.mediaId] : [],
  );
  const hasPhotos = readable.length > 0;
  useEffect(() => {
    if (!hasPhotos) return;
    let cancelled = false;
    void canReadBookings().then((can) => {
      if (!cancelled && can) setReader((now) => (now === 'off' ? 'ready' : now));
    });
    return () => {
      cancelled = true;
    };
  }, [hasPhotos]);

  /**
   * Fill the form from the photos. Only what is still blank: something typed
   * by hand is never replaced by something read.
   */
  async function readPhotos() {
    setReader('reading');
    setReadNote(null);
    setError(null);
    try {
      const bookings = await readBookings(
        readable.slice(0, 4),
        toDateInput(new Date().toISOString(), 'minute'),
      );
      if (bookings.length === 0) {
        setReadNote(s.booking.none);
        return;
      }

      const read = verseFromBookings(bookings);
      setXp((now) => (now.trim() === '' ? read.xp : now));
      setLocation((now) => (now.trim() === '' ? read.location : now));
      if (startDate === '' && endDate === '') {
        setStartDate(read.startDay);
        setEndDate(read.endDay);
      }
      setProperties((rows) => {
        const kept = rows.filter((row) => row.value.trim() !== '');
        return [
          ...kept,
          ...asRows(read.properties).filter(
            (row) => !kept.some((other) => other.name === row.name),
          ),
        ];
      });
      const missing = read.tags.filter((name) => !tagNames.includes(name));
      if (missing.length > 0) {
        setNewTag((now) =>
          [now.trim(), ...missing.map((name) => `.${name}`)].filter(Boolean).join(', '),
        );
      }
      setProposed(
        staysFromBookings(bookings)
          .filter((stay) => addsPlace(stays, stay))
          .map((stay) => ({ ...stay, key: crypto.randomUUID(), on: true })),
      );
      setReadNote(
        bookings.every((booking) => booking.yearShown)
          ? s.booking.check
          : s.booking.checkYear,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '');
    } finally {
      setReader('ready');
    }
  }

  /**
   * Downscales and uploads each picked file, one entry at a time so a slow or
   * failing upload shows up against its own thumbnail rather than as one
   * opaque "something went wrong".
   *
   * Deliberately not awaited by the caller: the input's onChange returns
   * immediately and the sheet stays usable — a person can be writing the note
   * while the photo goes up, which is most of the point of doing this here
   * rather than at save time.
   */
  async function addFiles(files: readonly File[]): Promise<void> {
    for (const file of files) {
      const key = crypto.randomUUID();

      try {
        const downscaled = await downscaleImage(file);
        const previewUrl = URL.createObjectURL(downscaled.blob);
        objectUrls.current.add(previewUrl);
        setImages((current) => [
          ...current,
          { key, previewUrl, status: 'working', mediaId: null },
        ]);

        const mediaId = await uploadImage(downscaled);
        setImages((current) =>
          current.map((image) =>
            image.key === key ? { ...image, status: 'ready', mediaId } : image,
          ),
        );
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : s.verse.couldNotAddImage);
        setImages((current) =>
          current.map((image) =>
            image.key === key ? { ...image, status: 'failed' } : image,
          ),
        );
      }
    }
  }

  const removeImage = (key: string) =>
    setImages((current) => {
      const going = current.find((image) => image.key === key);
      // Only revoke what this sheet allocated: a server URL is not a blob.
      if (going && objectUrls.current.has(going.previewUrl)) {
        URL.revokeObjectURL(going.previewUrl);
        objectUrls.current.delete(going.previewUrl);
      }
      return current.filter((image) => image.key !== key);
    });

  /**
   * Anything that is not a picture goes straight up as it is — there is no
   * preview to build and nothing to shrink. A phone's "take photo or video"
   * can hand back either, so what arrives is sorted by what it is.
   */
  async function addAny(files: readonly File[]): Promise<void> {
    const pictures = files.filter((file) => kindOfFile(contentTypeOf(file)) === 'image');
    const others = files.filter((file) => kindOfFile(contentTypeOf(file)) !== 'image');
    if (pictures.length > 0) void addFiles(pictures);

    for (const file of others) {
      const key = crypto.randomUUID();
      const kind = kindOfFile(contentTypeOf(file));
      setCarried((current) => [
        ...current,
        {
          key,
          mediaId: null,
          name: file.name || s.composerBar.file,
          kind,
          status: 'working',
        },
      ]);
      try {
        const mediaId = await uploadAttachment(file);
        setCarried((current) =>
          current.map((item) =>
            item.key === key ? { ...item, mediaId, status: 'ready' } : item,
          ),
        );
      } catch (cause) {
        // The server's own words ("that kind of file cannot be added").
        setError(cause instanceof Error ? cause.message : s.composerBar.attachFailed);
        setCarried((current) => current.filter((item) => item.key !== key));
      }
    }
  }

  const uploading =
    images.some((image) => image.status === 'working') ||
    carried.some((item) => item.status === 'working');

  /**
   * Hand the form back to the bar.
   *
   * Only when the bar can say what the form says (`draftToText` checks by
   * reading its own output back); otherwise the form stays open and says why,
   * because minimising into text that means something else would change the
   * verse without anyone noticing.
   */
  function minimise() {
    if (!onMinimise) return;

    const start = fromDateAndTime(startDate, startTime);
    const timed = start?.precision === 'minute';
    const end = fromDateAndTime(endDate, timed ? endTime : '');
    const names = [
      ...selected.flatMap((id) => {
        const tag = tags.find((candidate) => candidate.id === id);
        return tag ? [tag.name] : [];
      }),
      ...splitTagNames(newTag).map((name) => name.replace(/^\.+/, '').toLowerCase()),
    ];
    const parsedRating = rating.trim() === '' ? null : Number(rating);

    const said = draftToText(
      {
        xp,
        tags: [...new Set(names)],
        properties: asRecord(properties),
        start,
        endIso: end?.iso ?? null,
        location,
        rating: parsedRating !== null && Number.isNaN(parsedRating) ? null : parsedRating,
        visibility,
      },
      s,
      new Date(),
    );
    // A time with no date, or a start time with no end time, has no spelling
    // in the bar either.
    const dateIsConsistent =
      !((startDate === '' && startTime !== '') || (endDate === '' && endTime !== '')) &&
      !(timed && endDate !== '' && endTime === '');

    if (!said.lossless || !dateIsConsistent) {
      setError(s.composerBar.cannotMinimize);
      return;
    }

    onMinimise({
      text: said.text,
      attachments: [
        ...carried.flatMap((item) =>
          item.mediaId === null
            ? []
            : [{ mediaId: item.mediaId, name: item.name, kind: item.kind }],
        ),
        ...images.flatMap((image) =>
          image.mediaId === null
            ? []
            : [
                {
                  mediaId: image.mediaId,
                  name: s.composerBar.photo,
                  kind: 'image' as const,
                },
              ],
        ),
      ],
    });
  }

  async function save() {
    setSaving(true);
    setError(null);

    try {
      let tagIds = [...selected];
      const created: TagView[] = [];

      /**
       * The new-tag field takes several at once, separated by commas.
       *
       * A trip is `.barcelona, .restaurant, .expenses` in one thought, and
       * saving three times to record one meal is three round trips and three
       * chances to lose the rest of the sheet. A comma cannot appear in a tag
       * name — `parseTagName` rejects it — so it is free to use as the
       * separator.
       */
      for (const wanted of splitTagNames(newTag)) {
        /**
         * Typing the name of a tag that already exists selects it, rather
         * than failing the save.
         *
         * Creating it unconditionally answers "You already have a tag
         * .restaurant" and throws away everything else typed into the sheet —
         * for a field whose whole purpose is "the tag I want isn't in the list
         * above", on an app whose tags are things like `.restaurant` that get
         * reached for constantly. Normalised the same way the domain does
         * (`parseTagName`: leading dots stripped, lowercased) so `.Restaurant`
         * and `restaurant` find it too.
         */
        const normalised = wanted.replace(/^\.+/, '').toLowerCase();
        const existing =
          tags.find((tag) => tag.name === normalised) ??
          // Also what this loop created a moment ago: typing the same name
          // twice in one field must not try to create it twice.
          created.find((tag) => tag.name === normalised);

        if (existing) {
          if (!tagIds.includes(existing.id)) tagIds = [...tagIds, existing.id];
          continue;
        }

        const made = await createTag(wanted);
        created.push(made);
        tagIds = [...tagIds, made.id];
      }

      if (created.length > 0) setTags((current) => [...current, ...created]);
      setNewTag('');

      /*
       * The date, as the three things the API takes: start, end, precision.
       *
       * Both ends share one precision — a range is either days or moments —
       * and the start decides it. So an end date with no time, on a start that
       * has one, is refused rather than guessed at: midnight and "the same
       * time as the start" are both plausible and both wrong half the time.
       */
      if ((startDate === '' && startTime !== '') || (endDate === '' && endTime !== '')) {
        setError(s.verse.timeNeedsDate);
        return;
      }
      const start = fromDateAndTime(startDate, startTime);
      const timed = start?.precision === 'minute';
      if (timed && endDate !== '' && endTime === '') {
        setError(s.verse.endNeedsTime);
        return;
      }
      const end = fromDateAndTime(endDate, timed ? endTime : '');

      const parsedRating = rating.trim() === '' ? null : Number(rating);
      if (parsedRating !== null && (Number.isNaN(parsedRating) || parsedRating < 0)) {
        setError(s.verse.ratingRange);
        return;
      }

      const mediaIds = [
        // What was attached in the bar first: it was added first.
        ...carried.flatMap((item) => (item.mediaId === null ? [] : [item.mediaId])),
        ...images
          .filter((image) => image.status === 'ready' && image.mediaId !== null)
          .map((image) => image.mediaId as string),
      ];

      const fields = {
        tagIds,
        xp: blankToNull(xp),
        location: blankToNull(location),
        rating: parsedRating,
        // Empty means "no date" — sent as an explicit null so clearing a date
        // that was there actually clears it rather than being read as "leave".
        eventStart: start?.iso ?? null,
        eventEnd: end?.iso ?? null,
        eventPrecision: start?.precision ?? null,
        visibility: visibility === '' ? null : visibility,
        properties: asRecord(properties),
        mediaIds,
      };

      // Before the verse: a place can be refused, and then the form stays open
      // to be corrected. One already recorded is unticked as it goes, so
      // pressing Save again does not record it twice.
      const going = proposed
        ? proposed.filter((stay) => stay.on)
        : moving && move
          ? [{ ...move, key: '', on: true }]
          : [];
      for (const { key, place, startDay, endDay } of going) {
        const stay = { place: place.trim(), startDay, endDay: endDay || null };
        if (addsPlace(stays, stay)) await createStay(stay);
        setProposed(
          (now) =>
            now?.map((other) => (other.key === key ? { ...other, on: false } : other)) ??
            null,
        );
      }
      if (going.length > 0) await refreshStays().catch(() => undefined);

      if (initial) {
        await updateVerse(initial.id, { ...fields, expectedVersion: initial.version });
      } else {
        await createVerse(
          {
            ...fields,
            // The moment it is written is the default placement — the habit
            // this app came from is messaging yourself something *now* — but
            // only when nothing was typed into the date field.
            eventStart: fields.eventStart ?? new Date().toISOString(),
            // "Now" is a moment, not a day: it sorts into this afternoon
            // rather than to the top of today.
            eventPrecision: fields.eventPrecision ?? 'minute',
            // What the bar held when the form was opened from it. A record of
            // what was typed, even if the fields were changed here afterwards.
            ...(draft && draft.typedText !== '' ? { typedText: draft.typedText } : {}),
          },
          // The labels the timeline draws the queued row with, taken from the
          // list this sheet already loaded plus anything it just created.
          tagIds.map((id) => {
            const tag = [...tags, ...created].find((candidate) => candidate.id === id);
            return { id, name: tag?.name ?? '', label: tag?.label ?? '' };
          }),
        );
      }

      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : s.verse.couldNotSave);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <div
        className="sheet"
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={editing ? s.verse.editHeading : s.verse.addHeading}
        onClick={(event) => event.stopPropagation()}
      >
        {/* A handle, because a sheet that slides up from the bottom should
            look like something that can be put back down. Decoration only —
            Escape and the backdrop are what close it. */}
        <div className="sheet-grabber" aria-hidden="true" />

        {/* Only from the composer: put the form down and carry on in the bar.
            Not while something is uploading — the upload would be left behind. */}
        {onMinimise || editing ? (
          <button
            type="button"
            className="sheet-minimise"
            aria-label={onMinimise ? s.composerBar.minimize : s.common.close}
            title={onMinimise ? s.composerBar.minimize : s.common.close}
            disabled={onMinimise ? uploading : false}
            onClick={onMinimise ? minimise : onClose}
          >
            <Icon name="chevronDown" />
          </button>
        ) : null}

        {/*
          Attachments first, above the note — what a verse is about is often the
          picture, and the words come after it. Three sources in one row rather than one button that
          opens a menu of the same three: a phone's "Add photos" is a second
          tap to say which, and each of these is already the answer.
        */}
        <fieldset className="field attach-field">
          <legend className="visually-hidden">{s.verse.photos}</legend>
          {images.length > 0 || carried.length > 0 ? (
            /*
              One strip for everything attached — photos with their previews,
              and voice notes, videos and files as tiles of their own — that
              scrolls sideways, so a verse with many attachments costs width
              and not height. Voice notes and files used to be missing from
              the editor altogether: it only knew how to draw pictures.
            */
            <ul className="picked-images media-strip">
              {carried.map((item) => (
                <li key={item.key} className="media-file" data-status={item.status}>
                  <Icon
                    name={
                      item.kind === 'audio'
                        ? 'mic'
                        : item.kind === 'video'
                          ? 'camera'
                          : 'clip'
                    }
                  />
                  <span className="media-name">{item.name}</span>
                  <button
                    type="button"
                    className="remove"
                    aria-label={`${s.composerBar.remove} ${item.name}`}
                    onClick={() =>
                      setCarried((current) =>
                        current.filter((other) => other.key !== item.key),
                      )
                    }
                  >
                    ×
                  </button>
                  {item.status === 'working' ? (
                    <span className="badge" role="status">
                      {s.verse.uploading}
                    </span>
                  ) : null}
                </li>
              ))}
              {images.map((image) => (
                <li key={image.key} data-status={image.status}>
                  {/* eslint-disable-next-line @next/next/no-img-element --
                      next/image wants a known width and height and rewrites
                      the URL through the optimiser; these are a local blob:
                      URL and a short-lived signed one, neither of which
                      survives that. */}
                  <img src={image.previewUrl} alt="" />
                  <button
                    type="button"
                    className="remove"
                    aria-label={s.verse.removePhoto}
                    onClick={() => removeImage(image.key)}
                  >
                    ×
                  </button>
                  {image.status === 'working' ? (
                    <span className="badge" role="status">
                      {s.verse.uploading}
                    </span>
                  ) : null}
                  {image.status === 'failed' ? (
                    <span className="badge failed">{s.verse.photoFailed}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}

          <div className="attach-row">
            {/* A label wrapping a hidden input, rather than a button that
                clicks one: a real file input for the keyboard and for
                assistive tech, and the browser's own picker behind it. */}
            <label className="attach-button" title={s.composerBar.library}>
              <input
                type="file"
                // Photos *and* videos. `image/*` alone left videos greyed out in
                // the picker, so the library icon could not pick one at all.
                accept="image/*,video/*"
                multiple
                aria-label={s.composerBar.library}
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  // Cleared so picking the same file twice in a row still fires.
                  event.target.value = '';
                  void addAny(files);
                }}
              />
              <Icon name="image" />
            </label>
            <label className="attach-button" title={s.composerBar.camera}>
              <input
                type="file"
                // `capture` is what opens the camera itself on a phone, with
                // photo and video both on offer; a computer ignores it and
                // shows its ordinary picker.
                accept="image/*,video/*"
                capture="environment"
                aria-label={s.composerBar.camera}
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  event.target.value = '';
                  void addAny(files);
                }}
              />
              <Icon name="camera" />
            </label>
            <label className="attach-button" title={s.composerBar.files}>
              <input
                type="file"
                multiple
                aria-label={s.composerBar.files}
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  event.target.value = '';
                  void addAny(files);
                }}
              />
              <Icon name="folder" />
            </label>
          </div>

          {reader !== 'off' && hasPhotos ? (
            <div className="read-booking">
              <button
                type="button"
                className="quiet"
                disabled={reader === 'reading' || uploading}
                onClick={() => void readPhotos()}
              >
                <Icon name="calendar" />
                {reader === 'reading' ? s.booking.reading : s.booking.read}
              </button>
              {/* Said before it happens, every time: these can be medical or
                  financial, and pressing this sends them somewhere. */}
              <small>{s.booking.sends}</small>
            </div>
          ) : null}
          {readNote !== null ? (
            <p className="read-note" role="status">
              {readNote}
            </p>
          ) : null}
          {proposed !== null && proposed.length > 0 ? (
            <ProposedPlaces rows={proposed} onChange={setProposed} />
          ) : null}
        </fieldset>

        {/*
          The field's name is inside the box, as its placeholder and an icon,
          rather than above it as a title. The name still exists for a screen
          reader (`aria-label`) — a placeholder alone disappears on the first
          keystroke and is not announced as a label by every reader.
        */}
        <label className="control control-area">
          <Icon name="note" />
          <textarea
            ref={firstFieldRef}
            data-field="xp"
            value={xp}
            onChange={(event) => setXp(event.target.value)}
            rows={3}
            placeholder={s.verse.whatHappened}
            aria-label={s.verse.whatHappened}
          />
        </label>

        <div className="where-field">
          <LocationField value={location} onChange={setLocation} />
          {/* A restaurant is not a move. Only an explicit yes turns the place
              of one verse into the place of every day after it. */}
          {proposed === null && move ? (
            <label className="stay-here">
              <input
                type="checkbox"
                checked={moving}
                onChange={(event) => setStaying(event.target.checked)}
              />
              <span>
                {booked
                  ? s.booking.move(booked.place, day(booked.startDay, s))
                  : s.places.stayHere}
                <small>{booked ? s.booking.moveHint : s.places.stayHereHint}</small>
              </span>
            </label>
          ) : null}
        </div>

        <fieldset className="field">
          <legend className="visually-hidden">{s.verse.when}</legend>
          {/* A date and an optional time, not one `datetime-local`: that
              control cannot say "no time", and a day with no time is what
              most entries are. */}
          <div className="field-pair when-row">
            <label className="control">
              <Icon name="calendar" />
              {/* A date input cannot hold a placeholder, so the word sits in
                  the box beside it. */}
              <span className="control-prefix">{s.verse.starts}</span>
              <input
                type="date"
                data-field="when"
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
              />
            </label>
            <label className="control">
              <Icon name="clock" />
              <input
                type="time"
                aria-label={s.verse.startTime}
                value={startTime}
                onChange={(event) => setStartTime(event.target.value)}
              />
            </label>
          </div>
          <div className="field-pair when-row">
            <label className="control">
              <Icon name="calendar" />
              {/* A range, not a second event: leaving it empty is the common
                  case, because most things happen at a moment. */}
              <span className="control-prefix">{s.verse.ends}</span>
              <input
                type="date"
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
              />
            </label>
            <label className="control">
              <Icon name="clock" />
              <input
                type="time"
                aria-label={s.verse.endTime}
                value={endTime}
                // A range of days has no end time to give. Disabled rather
                // than hidden so the row does not jump when a start time is
                // typed.
                disabled={startTime === ''}
                onChange={(event) => setEndTime(event.target.value)}
              />
            </label>
          </div>
        </fieldset>

        <div className="field-pair">
          <label className="control">
            <Icon name="star" />
            <input
              type="number"
              data-field="rating"
              min={0}
              max={10}
              value={rating}
              onChange={(event) => setRating(event.target.value)}
              placeholder={`${s.verse.rating} ${s.verse.ratingPlaceholder}`}
              aria-label={s.verse.rating}
            />
          </label>

          <label className="control">
            <Icon name="eye" />
            <select
              aria-label={s.verse.visibility}
              value={visibility}
              onChange={(event) => setVisibility(event.target.value)}
            >
              {/* Empty is not "private", it is "inherit" — the verse takes the
                  most restrictive of its tags. They look identical until a tag
                  changes, which is exactly when the difference matters. */}
              <option value="">{s.verse.inheritFromTags}</option>
              <option value="private">{s.verse.private}</option>
              <option value="shared">{s.verse.shared}</option>
              <option value="public">{s.verse.public}</option>
            </select>
          </label>
        </div>

        <fieldset className="field">
          <legend className="visually-hidden">{s.verse.tags}</legend>
          <div className="tag-picker">
            {tags.map((tag) => (
              <button
                key={tag.id}
                type="button"
                className={selected.includes(tag.id) ? 'tag chosen' : 'tag'}
                aria-pressed={selected.includes(tag.id)}
                onClick={() => toggle(tag.id)}
              >
                {tag.label}
              </button>
            ))}
          </div>
          <label className="control">
            <Icon name="tag" />
            <input
              value={newTag}
              onChange={(event) => setNewTag(event.target.value)}
              placeholder={s.verse.newTagsPlaceholder}
              aria-label={s.verse.newTag}
            />
          </label>
        </fieldset>

        <Properties rows={properties} onChange={setProperties} />

        {error !== null ? (
          <p className="notice error" role="alert">
            {failureMessage(error, s.verse.couldNotSave)}
          </p>
        ) : null}

        <div className="sheet-actions">
          <button type="button" className="quiet" onClick={onClose}>
            {s.common.cancel}
          </button>
          {/* Blocked while a photo is still going up, rather than saving
              without it: a verse that quietly loses the picture it was
              written about is worse than a two-second wait. */}
          <button
            type="button"
            className="primary"
            onClick={save}
            disabled={saving || uploading}
          >
            {saving
              ? s.common.saving
              : uploading
                ? s.verse.uploading
                : editing
                  ? s.common.save
                  : s.verse.add}
          </button>
        </div>

        {/*
          Delete, below Save and set apart by a rule: large enough to find and
          hit on purpose, far enough from Save that a thumb aiming at one
          cannot land on the other. Two taps, the second one spelling out what
          it does.
        */}
        {onDelete ? (
          <div className="sheet-danger">
            {confirmingDelete ? (
              <>
                <button
                  type="button"
                  className="danger-button"
                  onClick={() => setConfirmingDelete(false)}
                >
                  {s.common.cancel}
                </button>
                <button
                  type="button"
                  className="danger-button solid"
                  onClick={() => void onDelete()}
                >
                  <Icon name="trash" />
                  {s.verse.deleteForGood}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="danger-button"
                onClick={() => setConfirmingDelete(true)}
              >
                <Icon name="trash" />
                {s.common.delete}
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The location field, with suggestions.
 *
 * Every request here costs money (shared/infra/places.ts is the only metered
 * dependency in the system), so the restraint is deliberate and lives on this
 * side as well as the server's:
 *
 *   - nothing is asked below MIN_QUERY_LENGTH,
 *   - keystrokes are debounced, so typing "barcelona" is one request rather
 *     than nine,
 *   - and choosing a suggestion stops the next lookup, rather than letting the
 *     text it just filled in trigger a search for itself.
 *
 * Suggestions never block typing. The field is a plain text input that happens
 * to offer help — with no key configured, or the provider down, `fetchPlaces`
 * answers an empty list and this is exactly the field it was before.
 */
const SUGGEST_DEBOUNCE_MS = 350;
const MIN_QUERY_LENGTH = 3;

function LocationField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const s = useStrings();
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [open, setOpen] = useState(false);

  /**
   * Set when a suggestion is chosen, to skip exactly one lookup.
   *
   * Without it, filling the field from a suggestion looks like typing to the
   * effect below, which immediately asks Google about the text Google just
   * gave us — a guaranteed wasted request on every single selection.
   */
  const justChose = useRef(false);

  /**
   * Whether the person has typed in this field since it appeared.
   *
   * Suggestions are for text being *written*. A field that opens already
   * holding a place — editing a verse, or a draft carried over from the bar —
   * looked, to the effect below, exactly like typing: it asked the provider
   * about the saved place (a paid request nobody made) and popped the list
   * open under a field that had not been touched.
   */
  const typed = useRef(false);

  // Stable across renders, and unique if this field is ever used twice on one
  // screen — which `aria-controls` requires to point anywhere meaningful.
  const listId = useId();

  useEffect(() => {
    if (justChose.current) {
      justChose.current = false;
      return;
    }
    if (!typed.current) return;

    let cancelled = false;

    /*
     * The short-query case is handled inside the timer rather than by
     * returning early above, so that clearing the list is never a synchronous
     * setState in an effect body — which cascades an extra render before
     * paint, and which the lint rule rightly refuses.
     */
    const timer = setTimeout(() => {
      if (value.trim().length < MIN_QUERY_LENGTH) {
        setSuggestions([]);
        setOpen(false);
        return;
      }

      void fetchPlaces(value).then((found) => {
        if (cancelled) return;
        setSuggestions(found);
        setOpen(found.length > 0);
      });
    }, SUGGEST_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [value]);

  const choose = (suggestion: PlaceSuggestion) => {
    justChose.current = true;
    onChange(suggestion.description);
    setSuggestions([]);
    setOpen(false);
  };

  return (
    <div className="field location-field">
      <label className="control">
        <Icon name="pin" />
        <input
          aria-label={s.verse.where}
          data-field="where"
          value={value}
          onChange={(event) => {
            typed.current = true;
            onChange(event.target.value);
          }}
          onFocus={() => setOpen(suggestions.length > 0)}
          placeholder={s.verse.where}
          // The browser's own history dropdown would sit on top of this one.
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
        />
      </label>

      {open && suggestions.length > 0 ? (
        <ul className="suggestions" role="listbox" id={listId}>
          {suggestions.map((suggestion) => (
            <li key={suggestion.description}>
              {/*
                onMouseDown, not onClick: the input's blur fires first
                otherwise and closes the list before the click lands, which
                reads as a suggestion that cannot be picked.
              */}
              <button
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault();
                  choose(suggestion);
                }}
              >
                <span className="suggestion-primary">{suggestion.primary}</span>
                {suggestion.secondary ? (
                  <span className="suggestion-secondary">{suggestion.secondary}</span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * One picked image, from the moment it is chosen to the moment the server
 * has it — or, when editing, one the server already had.
 *
 * `previewUrl` is an object URL for the *downscaled* blob, not the original
 * file: it is already in memory, it is the thing actually being uploaded, and
 * previewing it means what the sheet shows is what gets stored. For an
 * already-saved photo it is the server's signed thumbnail URL instead, which
 * is why `removeImage` checks before revoking.
 */
interface PickedImage {
  key: string;
  previewUrl: string;
  status: 'working' | 'ready' | 'failed';
  mediaId: string | null;
}

/**
 * An already-saved photo as a row of the same list.
 *
 * A `processing` one has no thumbnail yet, so it gets an empty preview and
 * still counts as `ready` — "ready" here means "has an id to send back", not
 * "has been thumbnailed". Dropping it would silently detach the photo from
 * the verse on the next save, which is the opposite of what editing an
 * unrelated field should do.
 */
const asPicked = (media: VerseView['media'][number]): PickedImage => ({
  key: media.id,
  previewUrl: media.thumbUrl ?? '',
  status: media.status === 'failed' ? 'failed' : 'ready',
  mediaId: media.id,
});

/** An attachment with no preview: a voice note, a video, a file. */
interface Extra {
  key: string;
  mediaId: string | null;
  name: string;
  kind: AttachmentKind;
  status: 'working' | 'ready';
}

/** What a saved attachment is, from its name — all a draft carries is that. */
const kindOfName = (name: string): AttachmentKind => {
  const extension = name.split('.').pop()?.toLowerCase() ?? '';
  if (['weba', 'm4a', 'mp3', 'ogg', 'wav'].includes(extension)) return 'audio';
  if (['mp4', 'mov'].includes(extension)) return 'video';
  return 'file';
};

const asExtra = (media: VerseView['media'][number]): Extra => ({
  key: media.id,
  mediaId: media.id,
  name: media.fileName ?? media.contentType ?? '',
  kind: media.kind ?? 'file',
  status: 'ready',
});

interface PropertyRow {
  key: string;
  name: string;
  value: string;
  /** Put there by the form, not the person: left blank, it is not saved. */
  offered?: boolean;
}

type Proposal = ProposedStay & { key: string; on: boolean };

const day = (value: string, s: Strings): string =>
  dayLabel(new Date(`${value}T00:00:00.000Z`), s);

/** The places a reading proposes, each one correctable before it is saved. */
function ProposedPlaces({
  rows,
  onChange,
}: {
  rows: Proposal[];
  onChange: (rows: Proposal[]) => void;
}) {
  const s = useStrings();
  const set = (key: string, patch: Partial<Proposal>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  return (
    <fieldset className="proposed-places">
      <legend>{s.booking.places}</legend>
      {rows.map((row) => (
        <div key={row.key} className="proposed-place" data-on={row.on}>
          <input
            type="checkbox"
            checked={row.on}
            aria-label={s.booking.keep(row.place)}
            onChange={(event) => set(row.key, { on: event.target.checked })}
          />
          <input
            value={row.place}
            aria-label={s.places.place}
            disabled={!row.on}
            onChange={(event) => set(row.key, { place: event.target.value })}
          />
          <label>
            {s.places.from}
            <input
              type="date"
              value={row.startDay}
              disabled={!row.on}
              onChange={(event) => set(row.key, { startDay: event.target.value })}
            />
          </label>
          <label>
            {s.places.to}
            <input
              type="date"
              value={row.endDay ?? ''}
              disabled={!row.on}
              onChange={(event) => set(row.key, { endDay: event.target.value || null })}
            />
          </label>
        </div>
      ))}
    </fieldset>
  );
}

const asRows = (properties: Record<string, string>): PropertyRow[] =>
  Object.entries(properties).map(([name, value]) => ({
    key: crypto.randomUUID(),
    name,
    value,
  }));

/** Blank names are dropped rather than written as an empty key. */
/** Adds, blank, the details that let a flight or a hotel say where it goes. */
const withOffered = (rows: PropertyRow[], tags: readonly string[]): PropertyRow[] => [
  ...rows,
  ...tags
    .flatMap((tag) => BOOKING_DETAILS[tag] ?? [])
    .filter((detail) => !rows.some((row) => row.name === detail))
    .map((detail) => ({
      key: crypto.randomUUID(),
      name: detail,
      value: '',
      offered: true,
    })),
];

const asRecord = (rows: readonly PropertyRow[]): Record<string, string> => {
  const record: Record<string, string> = {};
  for (const row of rows) {
    const name = row.name.trim();
    if (name === '' || (row.offered && row.value.trim() === '')) continue;
    record[name] = row.value;
  }
  return record;
};

const blankToNull = (value: string): string | null =>
  value.trim() === '' ? null : value.trim();

/**
 * The free-form half of a Verse (CLAUDE.md: schema-free key/value).
 *
 * Rows carry their own key rather than being indexed by position: typing in
 * the second row after deleting the first would otherwise remount both inputs
 * and lose focus mid-word.
 */
function Properties({
  rows,
  onChange,
}: {
  rows: PropertyRow[];
  onChange: (rows: PropertyRow[]) => void;
}) {
  const s = useStrings();
  const set = (key: string, patch: Partial<PropertyRow>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  return (
    <fieldset className="field">
      <legend className="visually-hidden">{s.verse.details}</legend>

      {rows.map((row) => (
        <div className="field-pair property-row" key={row.key}>
          <input
            value={row.name}
            onChange={(event) => set(row.key, { name: event.target.value })}
            placeholder={s.verse.detailNamePlaceholder}
            aria-label={s.verse.detailName}
          />
          <input
            // Named by the stored key, which is how a row on the timeline
            // names the property that was tapped.
            data-field={`detail:${row.name.trim().toLowerCase().replace(/\s+/g, '-')}`}
            value={row.value}
            onChange={(event) => set(row.key, { value: event.target.value })}
            placeholder={s.verse.detailValuePlaceholder}
            aria-label={s.verse.detailValue}
          />
          <button
            type="button"
            className="quiet"
            aria-label={s.verse.removeDetail(row.name || s.verse.thisDetail)}
            onClick={() => onChange(rows.filter((other) => other.key !== row.key))}
          >
            <Icon name="close" />
          </button>
        </div>
      ))}

      <button
        type="button"
        className="quiet add-property"
        onClick={() =>
          onChange([...rows, { key: crypto.randomUUID(), name: '', value: '' }])
        }
      >
        <Icon name="list" />
        {s.verse.addADetail}
      </button>
    </fieldset>
  );
}
