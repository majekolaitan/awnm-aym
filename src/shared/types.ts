export type UnitLevel =
  | 'gc'
  | 'division'
  | 'union'
  | 'mission'
  | 'zone'
  | 'district'
  | 'church';

export type LeaderRole =
  | 'church_leader'
  | 'district_leader'
  | 'zonal_leader'
  | 'mission_admin';

export type EventStatus = 'draft' | 'published' | 'cancelled' | 'hidden';

export type RegistrationEligibility = 'public' | 'members' | 'leaders';

export type RegistrationStatus =
  | 'pending_payment'
  | 'proof_submitted'
  | 'confirmed'
  | 'expired'
  | 'cancelled';

export type Gender = 'male' | 'female';

export type AgeGroup =
  | 'adventurer'
  | 'pathfinder'
  | 'ambassador'
  | 'young_adult'
  | 'other';

export type ReminderOffset = '7d' | '1d' | '3h' | '1h';

export type RecurrenceFrequency = 'daily' | 'weekly' | 'monthly_date' | 'monthly_nth';

export type RecurrenceEndMode = 'never' | 'until_date' | 'count';

export interface RecurrenceRule {
  freq: RecurrenceFrequency;
  interval: number; // daily: 1-30, weekly: 1-4, monthly: 1-12
  weekdays?: number[]; // 0=Sun..6=Sat (for weekly)
  dayOfMonth?: number; // 1-31 (for monthly_date)
  nth?: 1 | 2 | 3 | 4 | -1; // -1 = last (for monthly_nth)
  weekday?: number; // 0=Sun..6=Sat (for monthly_nth)
  endMode: RecurrenceEndMode;
  untilDate?: string; // YYYY-MM-DD inclusive in Africa/Lagos
  count?: number; // 1-520
}

export interface BankAccount {
  bankName: string;
  accountName: string;
  accountNumber: string; // 10 digits
}

export interface Unit {
  id: string;
  level: UnitLevel;
  name: string;
  parentId: string | null;
  active: boolean;
}

export interface UnitAdminView extends Unit {
  bankName: string | null;
  accountName: string | null;
  accountNumber: string | null;
  activeLeaderCount: number;
  updatedAt: number;
}

export interface Category {
  id: string;
  name: string;
  colour: string; // #RRGGBB
  active: boolean;
  sortOrder: number;
}

export interface EventException {
  eventId: string;
  occurrenceKey: string; // YYYY-MM-DDTHH:mm original Lagos local start
  cancelled: boolean;
  reason: string | null;
  startAt: number | null; // UTC ms override
  endAt: number | null; // UTC ms override
  allDay: boolean | null;
  venue: string | null;
  town: string | null;
  street: string | null;
  state: string | null;
  onlineOnly: boolean | null;
  onlineLink: string | null;
  title: string | null;
  description: string | null;
}

export interface RegistrationConfig {
  enabled: boolean;
  eligibility: RegistrationEligibility;
  capacity: number | null; // null = unlimited
  opensAt: number | null; // UTC ms for one-off
  closesAt: number | null; // UTC ms for one-off
  seriesOpensDaysBefore: number; // 1-60, default 7
  feeKobo: number; // whole naira stored as kobo
  holdHours: number | null; // null = off, 1-168
  groupEnabled: boolean;
  groupMaxSize: number; // 1-50, default 30
}

export interface PublicEvent {
  id: string;
  familyId: string;
  code: string;
  slug: string;
  unitId: string;
  title: string;
  categoryId: string;
  description: string;
  startAt: number; // UTC ms (first occurrence start for series)
  endAt: number; // UTC ms (first occurrence end for series)
  allDay: boolean;
  timezone: string; // Africa/Lagos or custom for one-off
  onlineOnly: boolean;
  venue: string;
  street: string;
  town: string;
  state: string;
  onlineLink: string;
  contactName: string;
  contactPhone: string;
  flyerKey: string | null;
  recurrence: RecurrenceRule | null;
  seriesEndDate: string | null; // Lagos YYYY-MM-DD when split
  prevEventId: string | null;
  status: EventStatus;
  hiddenReason: string | null;
  cancelledReason: string | null;
  reminders: ReminderOffset[];
  registration: RegistrationConfig;
  exceptions: EventException[];
  version: number;
  updatedAt: number;
}

export interface ManagedEvent extends PublicEvent {
  preHideStatus: EventStatus | null;
  bank: BankAccount | null;
  notifyMembers: boolean;
  notifiedAt: number | null;
  createdAt: number;
}

export interface EventOccurrence {
  eventId: string;
  familyId: string;
  code: string;
  slug: string;
  unitId: string;
  categoryId: string;
  occurrenceKey: string; // 'single' or YYYY-MM-DDTHH:mm
  originalDate: string; // YYYY-MM-DD in Lagos
  date: string; // actual YYYY-MM-DD in Lagos
  startAt: number; // UTC ms
  endAt: number; // UTC ms
  allDay: boolean;
  timezone: string;
  title: string;
  description: string;
  venue: string;
  street: string;
  town: string;
  state: string;
  onlineOnly: boolean;
  onlineLink: string;
  contactName: string;
  contactPhone: string;
  flyerKey: string | null;
  status: EventStatus;
  cancelled: boolean;
  cancelledReason: string | null;
  isSeries: boolean;
  hasException: boolean;
  registration: RegistrationConfig;
}

export interface CatalogueSnapshot {
  version: string;
  generatedAt: number;
  pastWindowDays: 90 | 30;
  units: Unit[];
  categories: Category[];
  events: PublicEvent[];
}

export interface AvailabilityInfo {
  eventId: string;
  occurrenceKey: string;
  capacity: number | null;
  taken: number;
  placesLeft: number | null;
  isOpen: boolean;
  opensAt: number | null;
  closesAt: number | null;
  closedReason: string | null;
  bank: BankAccount | null;
}

export interface ClashItem {
  eventId: string;
  familyId: string;
  code: string;
  slug: string;
  title: string;
  unitId: string;
  unitName: string;
  unitLevel: UnitLevel;
  occurrenceKey: string;
  startAt: number;
  endAt: number;
  allDay: boolean;
  relation: 'same' | 'above' | 'below';
}

export interface ClashSummary {
  direct: ClashItem[]; // same or above
  below: ClashItem[]; // below
  belowProgrammeCount: number;
  belowUnitCount: number;
  belowSummaryLabel: string; // e.g. "14 programmes in 9 churches"
}

export interface NotificationPrefs {
  reminders: boolean;
  newEvents: boolean;
  changes: boolean;
  payments: boolean;
}

export interface AssignmentView {
  id: string;
  unitId: string;
  unitName: string;
  unitLevel: UnitLevel;
  role: LeaderRole;
  title: string | null;
  createdAt: number;
}

export interface InvitationView {
  id: string;
  unitId: string;
  unitName: string;
  unitLevel: UnitLevel;
  role: LeaderRole;
  title: string | null;
  email: string;
  expiresAt: number;
  token: string;
  createdAt: number;
}

export interface Profile {
  userId: string;
  email: string;
  fullName: string;
  phone: string;
  districtId: string;
  churchId: string | null;
  churchOther: string | null;
  consentVersion: string;
  consentedAt: number;
  alertsSeenAt: number;
  preferences: NotificationPrefs;
  profileComplete: boolean;
  isSuperAdmin: boolean;
  assignments: AssignmentView[];
}

export interface TicketSummary {
  submissionId: string;
  attendeeId: string;
  number: string; // AY27-7K3M9Q
  paymentRef: string; // GRP27-4HD2XA or number
  isGroup: boolean;
  eventId: string;
  familyId: string;
  code: string;
  slug: string;
  eventTitle: string;
  eventStatus: EventStatus;
  occurrenceKey: string;
  startAt: number;
  endAt: number;
  allDay: boolean;
  venue: string;
  town: string;
  unitName: string;
  attendeeName: string;
  gender: Gender;
  ageGroup: AgeGroup;
  status: RegistrationStatus;
  attendeeCancelledAt: number | null;
  feeKobo: number;
  totalDueKobo: number;
  holdExpiresAt: number | null;
  viewToken: string;
  manageToken?: string;
  proofToken?: string;
  isGuest?: boolean;
  lastCheckedAt: number;
}

export interface SubmissionDetail {
  id: string;
  eventId: string;
  occurrenceKey: string;
  code: string;
  slug: string;
  eventTitle: string;
  eventStatus: EventStatus;
  startAt: number;
  endAt: number;
  allDay: boolean;
  venue: string;
  town: string;
  unitName: string;
  contactName: string;
  contactPhone: string;
  paymentRef: string;
  isGroup: boolean;
  email: string | null;
  phone: string | null;
  churchLabel: string | null;
  status: RegistrationStatus;
  feeKobo: number;
  totalDueKobo: number;
  holdExpiresAt: number | null;
  senderName: string | null;
  txRef: string | null;
  hasReceipt: boolean;
  receiptContentType: string | null;
  rejectReason: string | null;
  confirmNote: string | null;
  refundToArrange: boolean;
  bank: BankAccount | null;
  attendees: Array<{
    id: string;
    number: string;
    name: string;
    gender: Gender;
    ageGroup: AgeGroup;
    under18: boolean;
    phone: string | null;
    guardianName: string | null;
    guardianPhone: string | null;
    cancelledAt: number | null;
    viewToken: string;
  }>;
  txRefDuplicateWarning: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface AlertItem {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string;
  createdAt: number;
  unread: boolean;
}

export interface AuditEntry {
  id: string;
  actorUserId: string | null;
  actorLabel: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAt: number;
}

export interface UsageSummary {
  day: string;
  emailsSentToday: number;
  emailsLimit: number;
  codesSentToday: number;
  kvBytesUsed: number;
  kvBytesLimit: number;
  catalogueBytes: number;
  catalogueBytesLimit: number;
  failedJobsCount: number;
  exhaustedEmailsCount?: number;
  staleInFlightEmailsCount?: number;
  lastJobRunAt: number | null;
}

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'EVENT_FULL'
  | 'DUPLICATE_REGISTRATION'
  | 'STALE_VERSION'
  | 'RATE_LIMITED'
  | 'BOT_CHECK_FAILED'
  | 'STORAGE_FULL'
  | 'REGISTRATION_CLOSED'
  | 'SERVICE_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    fields?: Record<string, string>;
  };
}
