import { DomainError } from '@/shared/kernel';

/**
 * Verse's error codes.
 *
 * Namespaced `verse.*` so a client switching on codes can tell which module
 * refused, and so two modules can both have an "invalid" without colliding.
 * Codes are the contract; the prose is free to change (architecture.md §6).
 */
export const VerseErrorCode = {
  TagNameInvalid: 'verse.tag_name_invalid',
  TagShortcutInvalid: 'verse.tag_shortcut_invalid',
  TagShortcutTaken: 'verse.tag_shortcut_taken',
  TagNotFound: 'verse.tag_not_found',
  MediaNotFound: 'verse.media_not_found',
  TagAlreadyExists: 'verse.tag_already_exists',
  TagIdTaken: 'verse.tag_id_taken',
  VerseIdTaken: 'verse.verse_id_taken',
  VerseNotFound: 'verse.not_found',
  VisibilityInvalid: 'verse.visibility_invalid',
  RatingOutOfRange: 'verse.rating_out_of_range',
  TimeConflict: 'verse.time_conflict',
  EventRangeInverted: 'verse.event_range_inverted',
  EventPrecisionInvalid: 'verse.event_precision_invalid',
  DateInvalid: 'verse.date_invalid',
  DeepTimeOutOfRange: 'verse.deep_time_out_of_range',
  PropertyKeyInvalid: 'verse.property_key_invalid',
  PropertyValueTooLong: 'verse.property_value_too_long',
  TooManyProperties: 'verse.too_many_properties',
  XpTooLong: 'verse.xp_too_long',
  LocationInvalid: 'verse.location_invalid',
  TypedTextTooLong: 'verse.typed_text_too_long',
  Empty: 'verse.empty',
  StayInvalid: 'verse.stay_invalid',
  StayNotFound: 'verse.stay_not_found',
  VersionConflict: 'verse.version_conflict',
  Forbidden: 'verse.forbidden',
  CursorInvalid: 'verse.cursor_invalid',
  ShareInvalid: 'verse.share_invalid',
  ShareNotPermitted: 'verse.share_not_permitted',
  SearchQueryInvalid: 'verse.search_query_invalid',
} as const;

export type VerseErrorCode = (typeof VerseErrorCode)[keyof typeof VerseErrorCode];

export const tagNameInvalid = (reason: string): DomainError =>
  new DomainError(VerseErrorCode.TagNameInvalid, `Tag name is not valid: ${reason}.`);

export const tagShortcutInvalid = (reason: string): DomainError =>
  new DomainError(VerseErrorCode.TagShortcutInvalid, `Shortcut is not valid: ${reason}.`);

export const tagShortcutTaken = (shortcut: string): DomainError =>
  new DomainError(
    VerseErrorCode.TagShortcutTaken,
    `The shortcut .${shortcut} already belongs to another tag.`,
    { details: { shortcut } },
  );

export const tagNotFound = (): DomainError =>
  new DomainError(VerseErrorCode.TagNotFound, 'That tag does not exist.');

/**
 * Deliberately worded like `tagNotFound()`: whether a mediaId is unknown or
 * belongs to someone else, the caller learns nothing that distinguishes
 * those cases — the same enumeration-avoidance rule as everywhere else in
 * this module.
 */
export const mediaNotFound = (): DomainError =>
  new DomainError(VerseErrorCode.MediaNotFound, 'That media does not exist.');

/**
 * The id the caller chose is already a row — someone else's, since their own
 * would have been a name collision first.
 *
 * Its own error rather than a 500, because ids are client-minted (§2) and an
 * offline queue will replay a rejected write until something tells it to stop.
 * "Retry this forever" and "this can never work" have to look different.
 */
export const tagIdTaken = (): DomainError =>
  new DomainError(
    VerseErrorCode.TagIdTaken,
    'That tag id already exists. Ids are chosen by the client; mint a fresh one.',
  );

/**
 * The same thing for a verse, and reached the same way.
 *
 * A verse has no natural key, so this only happens when the id itself is
 * already a row — the caller's own or someone else's. The message does not say
 * which, because saying so would confirm the existence of a row the caller
 * cannot see.
 *
 * 409 rather than 500 for the reason `tagIdTaken` gives, which is sharper here
 * than it looks: the offline queue replays on 5xx and stops on 4xx (§8.1). A
 * 500 tells a phone to retry a write that can never succeed, forever, with
 * everything queued behind it stuck.
 */
export const verseIdTaken = (): DomainError =>
  new DomainError(
    VerseErrorCode.VerseIdTaken,
    'That verse id already exists. Ids are chosen by the client; mint a fresh one.',
  );

export const tagAlreadyExists = (name: string): DomainError =>
  new DomainError(VerseErrorCode.TagAlreadyExists, `You already have a tag .${name}.`, {
    details: { name },
  });

export const visibilityInvalid = (): DomainError =>
  new DomainError(
    VerseErrorCode.VisibilityInvalid,
    "Visibility must be 'private', 'shared' or 'public'.",
  );

export const verseNotFound = (): DomainError =>
  new DomainError(VerseErrorCode.VerseNotFound, 'That verse does not exist.');

export const ratingOutOfRange = (min: number, max: number): DomainError =>
  new DomainError(
    VerseErrorCode.RatingOutOfRange,
    `Rating must be between ${min} and ${max}.`,
    { details: { min, max } },
  );

export const timeConflict = (): DomainError =>
  new DomainError(
    VerseErrorCode.TimeConflict,
    'A verse is placed either on the calendar or in deep time, not both.',
  );

export const eventRangeInverted = (): DomainError =>
  new DomainError(
    VerseErrorCode.EventRangeInverted,
    'The end of an event cannot come before its start.',
  );

/**
 * A date-precision event whose instant is not midnight UTC.
 *
 * Refused rather than truncated. Truncating would quietly accept a client that
 * had sent a real instant while claiming it was a bare date — and the whole
 * reason precision exists is that those two must not be confused. The import
 * endpoint takes the same line with every other field: refuse with a reason
 * rather than silently reshape.
 */
export const eventPrecisionInvalid = (reason: string): DomainError =>
  new DomainError(VerseErrorCode.EventPrecisionInvalid, `Event precision: ${reason}.`);

/**
 * An unparseable date is refused rather than becoming an Invalid Date, which
 * would reach the database as NULL and quietly place the verse nowhere — the
 * user's typo would look like a deliberate "no date".
 */
export const dateInvalid = (field: string): DomainError =>
  new DomainError(VerseErrorCode.DateInvalid, `${field} is not a valid date.`, {
    details: { field },
  });

export const deepTimeOutOfRange = (min: number, max: number): DomainError =>
  new DomainError(
    VerseErrorCode.DeepTimeOutOfRange,
    `Deep time must be between ${min} and ${max} years from now.`,
    { details: { min, max } },
  );

export const propertyKeyInvalid = (key: string, reason: string): DomainError =>
  new DomainError(
    VerseErrorCode.PropertyKeyInvalid,
    `Property key is not valid: ${reason}.`,
    { details: { key } },
  );

export const propertyValueTooLong = (key: string, maximum: number): DomainError =>
  new DomainError(
    VerseErrorCode.PropertyValueTooLong,
    `Property values must be at most ${maximum} characters.`,
    { details: { key, maximum } },
  );

export const tooManyProperties = (maximum: number): DomainError =>
  new DomainError(
    VerseErrorCode.TooManyProperties,
    `A verse may carry at most ${maximum} properties.`,
    { details: { maximum } },
  );

export const xpTooLong = (maximum: number): DomainError =>
  new DomainError(VerseErrorCode.XpTooLong, `xp must be at most ${maximum} characters.`, {
    details: { maximum },
  });

export const typedTextTooLong = (maximum: number): DomainError =>
  new DomainError(
    VerseErrorCode.TypedTextTooLong,
    `That is longer than ${maximum} characters.`,
    { details: { maximum } },
  );

export const locationInvalid = (reason: string): DomainError =>
  new DomainError(VerseErrorCode.LocationInvalid, `Location is not valid: ${reason}.`);

export const stayInvalid = (reason: string): DomainError =>
  new DomainError(VerseErrorCode.StayInvalid, `That stay is not valid: ${reason}.`);

export const stayNotFound = (): DomainError =>
  new DomainError(VerseErrorCode.StayNotFound, 'That stay no longer exists.');

export const verseEmpty = (): DomainError =>
  new DomainError(VerseErrorCode.Empty, 'A verse needs something in it.');

/**
 * Carries the current server state, because the client's next move is to merge
 * (architecture.md §2) and a bare "conflict" would force a second round trip to
 * find out against what.
 */
export const versionConflict = (expected: number, actual: number): DomainError =>
  new DomainError(
    VerseErrorCode.VersionConflict,
    'This verse changed since you loaded it.',
    { details: { expected, actual } },
  );

/**
 * Deliberately worded as "does not exist".
 *
 * Distinguishing "not yours" from "not there" tells an unauthenticated caller
 * which ids are real, which is the enumeration leak identity already avoids on
 * sign-in. The status code differs (404, not 403) for the same reason.
 */
export const forbidden = (): DomainError =>
  new DomainError(VerseErrorCode.Forbidden, 'That verse does not exist.');

export const cursorInvalid = (): DomainError =>
  new DomainError(VerseErrorCode.CursorInvalid, 'That page cursor is not valid.');

export const shareInvalid = (reason: string): DomainError =>
  new DomainError(VerseErrorCode.ShareInvalid, `Share is not valid: ${reason}.`);

export const shareNotPermitted = (): DomainError =>
  new DomainError(
    VerseErrorCode.ShareNotPermitted,
    'Collaborators cannot add to a shared tag yet.',
  );

export const searchQueryInvalid = (reason: string): DomainError =>
  new DomainError(
    VerseErrorCode.SearchQueryInvalid,
    `Search query is not valid: ${reason}.`,
  );
