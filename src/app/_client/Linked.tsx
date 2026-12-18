import { splitLinks } from './linkify';

/**
 * Text, with its web addresses made clickable.
 *
 * Links open in a new tab and carry `noopener noreferrer`: the page they lead
 * to must not get a handle on this window, nor learn the address of a private
 * timeline from the Referer header. The class lifts them above a timeline
 * row's stretched open button (globals.css), so a tap on a link follows the
 * link instead of opening the editor.
 */
export function Linked({ text }: { text: string }) {
  return (
    <>
      {splitLinks(text).map((piece, index) =>
        piece.kind === 'text' ? (
          piece.text
        ) : (
          <a
            key={index}
            className="text-link"
            href={piece.href}
            target="_blank"
            rel="noopener noreferrer"
            title={piece.href}
          >
            {piece.label}
          </a>
        ),
      )}
    </>
  );
}
