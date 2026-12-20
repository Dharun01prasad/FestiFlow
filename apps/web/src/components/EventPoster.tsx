/** The event's public poster: one QR and a short code that open the event's stalls for visitors. */
import { eventCodeOf } from '@festiflow/contracts';
import { QrImage } from './QrImage.tsx';

export const eventLink = (code: string) => `${window.location.origin}/e/${code}`;

export function EventPoster({ eventId, name, size = 200 }: { eventId: string; name: string; size?: number }) {
  const code = eventCodeOf(eventId);
  return (
    <figure className="event-poster" data-testid="event-poster">
      <figcaption><strong>{name}</strong><span>Scan to see the stalls and join a queue from your phone</span></figcaption>
      <QrImage text={eventLink(code)} label={`Event QR for ${name}`} size={size} />
      <p className="event-code-big">Event code <strong data-testid="event-code">{code}</strong></p>
      <code className="join-url">{eventLink(code)}</code>
    </figure>
  );
}
