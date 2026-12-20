/**
 * FestiFlow platform contract (rev 2.0, additive over 1.2; worker ports unchanged).
 *
 * Accounts with one role each (organiser, vendor, visitor), organisations that own events,
 * several passes per visitor (one per stall), stall operations set by vendors, the vendor
 * desk, the organiser's lists, and the local-only simulation that drives a demo market.
 */
import type { IsoUtc, Lane, Pass, Role, Seconds, SessionPrincipal, Stall, StallKind, Ticket, TicketStatus } from './types.ts';
import type { StallPin } from './location.ts';

export type AccountRole = 'organiser' | 'vendor' | 'visitor';

/** Session role used by the queue API for each account role. Visitors act as guests. */
export const SESSION_ROLE: Readonly<Record<AccountRole, Role>> = { organiser: 'organiser', vendor: 'vendor', visitor: 'guest' };

/**
 * One session cookie per role, so one browser can be a visitor, a vendor and an organiser at
 * the same time (for example in three tabs during a demo). The web client tells the server
 * which area it is in with ROLE_HEADER; endpoints that need a role read that role's cookie.
 */
export const ROLE_COOKIES: Readonly<Record<Role, string>> = { guest: 'ff_session', vendor: 'ff_session_vendor', organiser: 'ff_session_org' };
export const ROLE_HEADER = 'x-festiflow-role';

/** A visitor may hold this many active passes at once, each at a different stall. */
export const MAX_ACTIVE_PASSES = 3;

export const ACCOUNT_LIMITS = {
  name: { min: 1, max: 60 },
  email: { max: 120 },
  password: { min: 8, max: 128 },
  organisation: { min: 2, max: 80 },
  /** Failed sign-ins per email before a cool-down. */
  failedSignIns: 5,
  coolDownSeconds: 15 * 60,
} as const;

/** What the signed-in person can see about their own account. Never includes the password hash. */
export interface Account {
  id: string;
  role: AccountRole;
  name: string;
  email: string;
  orgId: string | null;
  orgName: string | null;
  /** Vendors: the event and stall they work at. */
  eventId: string | null;
  eventName: string | null;
  stallId: string | null;
  stallName: string | null;
  /** Created by the simulation. */
  demo: boolean;
  createdAt: IsoUtc;
}

export interface SignUpBody {
  role: AccountRole;
  name: string;
  email: string;
  password: string;
  /** Organisers: the organisation to create. */
  organisation?: string;
  /** Vendors: the invite code the organiser gave them (VEN-XXXX-XXXX-XXXX). */
  inviteCode?: string;
}

export interface SignInBody { role: AccountRole; email: string; password: string }

export interface MeBody { principal: SessionPrincipal; account: Account | null }

// ---------------------------------------------------------------- events and stalls

export interface EventSummary {
  id: string;
  name: string;
  orgName: string | null;
  timezone: string;
  startsAt: IsoUtc;
  endsAt: IsoUtc;
  queueStalls: number;
  /** Public event code for posters and the event QR (contract 2.3), e.g. "FF-7K3QX2". */
  code: string;
  /** Created by the simulation. */
  demo: boolean;
}

/** Live settings a vendor controls at their own stall. */
export interface StallOps {
  /** Not taking new guests. People already in the queue keep their place. */
  paused: boolean;
  /** No new guests once their wait would run past this time. Null: open until the event ends. */
  closesAt: IsoUtc | null;
  /** Extra minutes the stall is running behind, added to every estimate. */
  delaySeconds: Seconds;
  /** Short note shown to guests, e.g. "Card payments only". */
  note: string | null;
}

export const DEFAULT_STALL_OPS: StallOps = { paused: false, closesAt: null, delaySeconds: 0, note: null };
export const OPS_LIMITS = { delaySeconds: { min: 0, max: 3 * 60 * 60 }, note: 120 } as const;

export interface StallStatus {
  stallId: string;
  name: string;
  ticketPrefix: string;
  kind: StallKind;
  zoneId: string;
  waiting: number;
  called: number;
  counters: number;
  openCounters: number;
  /** Seconds per guest at one counter. */
  serviceSeconds: Seconds;
  /** Wait for someone joining now, including the stall's delay. Null when no counter is open. */
  estWaitSeconds: Seconds | null;
  accepting: boolean;
  /** Why the stall is not taking guests, when accepting is false. */
  closedReason: string | null;
  ops: StallOps;
}

export interface EventStatus { event: EventSummary; stalls: StallStatus[]; sampledAt: IsoUtc }

/** A visitor's pass with everything the passes screen needs. Only ever sent to its owner. */
export interface PassView {
  pass: Pass;
  eventId: string;
  eventName: string;
  stallName: string;
  /** The counter that called this ticket. */
  counterName: string | null;
  /** One-time redemption code. Shown to the vendor only when called. */
  proof: string | null;
  ops: StallOps;
  /** The nearest sheltered place the advice refers to. */
  activityName: string | null;
}

// ---------------------------------------------------------------- vendor desk

export interface QueuedGuest { ticketId: string; number: string; joinedAt: IsoUtc; name: string | null }

export interface DeskView {
  eventId: string;
  eventName: string;
  timezone: string;
  stall: Stall;
  lanes: Lane[];
  ops: StallOps;
  waiting: number;
  called: Ticket[];
  /** The next guests in order (at most 10). */
  nextUp: QueuedGuest[];
  stats: { joined: number; served: number; noShows: number; cancelled: number };
  /** Seconds to clear everyone waiting at the current pace, including the delay. */
  estClearSeconds: Seconds | null;
  callWindowSeconds: Seconds;
  /** Contract 2.1: where the stall was pinned (once), and whether the event has a venue location at all. */
  pin: StallPin | null;
  venueLocated: boolean;
  sampledAt: IsoUtc;
}

export interface DeskOpsBody {
  paused?: boolean;
  closesAt?: IsoUtc | null;
  delaySeconds?: Seconds;
  note?: string | null;
  /** Change the time per guest at every counter of this stall. */
  serviceSeconds?: Seconds;
  /** Which counters are open. Limited by the event's trained staff. */
  openLaneIds?: string[];
}

// ---------------------------------------------------------------- organiser

export interface OrgEvent extends EventSummary { version: number; stalls: StallStatus[] }

export interface OrgOverview {
  org: { id: string; name: string; demo: boolean };
  events: OrgEvent[];
  totals: { waiting: number; called: number; servedToday: number; vendors: number };
  sampledAt: IsoUtc;
}

export interface VendorRow {
  userId: string;
  name: string;
  email: string;
  eventId: string;
  eventName: string;
  stallId: string;
  stallName: string;
  joinedAt: IsoUtc;
  lastSeenAt: IsoUtc | null;
  demo: boolean;
}

export interface VisitorRow {
  ticketId: string;
  number: string;
  eventId: string;
  eventName: string;
  stallId: string;
  stallName: string;
  status: TicketStatus;
  joinedAt: IsoUtc;
  calledAt: IsoUtc | null;
  resolvedAt: IsoUtc | null;
  /** Account name, "Guest" without an account, or "Simulated visitor". */
  visitor: string;
  simulated: boolean;
}

// ---------------------------------------------------------------- simulation (local and demo modes only)

export type DemoAccountKey = 'organiser' | 'vendor-cocoa' | 'vendor-photos' | 'visitor';

export interface DemoAccount { key: DemoAccountKey; role: AccountRole; name: string; email: string; password: string; label: string }

export interface SimulationStatus {
  /** False in aws mode. */
  available: boolean;
  running: boolean;
  eventId: string | null;
  startedAt: IsoUtc | null;
  /** Simulated staff call and serve guests. Off: serve them yourself from the vendor desk. */
  autoServe: boolean;
  stats: { joined: number; served: number; noShows: number; cancelled: number; waitingNow: number };
  accounts: DemoAccount[];
}

export interface SimulationBody { action: 'start' | 'stop'; autoServe?: boolean }
export interface DemoSignInBody { account: DemoAccountKey }

// ---------------------------------------------------------------- validation

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isAccountRole(v: unknown): v is AccountRole {
  return v === 'organiser' || v === 'vendor' || v === 'visitor';
}

/** Returns a problem to show the person, or null when the sign-up form is valid. */
export function signUpProblem(b: Partial<SignUpBody>): string | null {
  if (!isAccountRole(b.role)) return 'Choose what kind of account you need.';
  const name = (b.name ?? '').trim();
  if (name.length < ACCOUNT_LIMITS.name.min || name.length > ACCOUNT_LIMITS.name.max) return `Enter your name (up to ${ACCOUNT_LIMITS.name.max} characters).`;
  const email = normaliseEmail(b.email ?? '');
  if (!EMAIL_RE.test(email) || email.length > ACCOUNT_LIMITS.email.max) return 'Enter a valid email address.';
  const pw = b.password ?? '';
  if (pw.length < ACCOUNT_LIMITS.password.min) return `Use a password of at least ${ACCOUNT_LIMITS.password.min} characters.`;
  if (pw.length > ACCOUNT_LIMITS.password.max) return `Use a password of at most ${ACCOUNT_LIMITS.password.max} characters.`;
  if (b.role === 'organiser') {
    const org = (b.organisation ?? '').trim();
    if (org.length < ACCOUNT_LIMITS.organisation.min || org.length > ACCOUNT_LIMITS.organisation.max) return 'Enter your organisation\'s name.';
  }
  if (b.role === 'vendor' && !(b.inviteCode ?? '').trim()) return 'Enter the invite code from your organiser.';
  return null;
}
