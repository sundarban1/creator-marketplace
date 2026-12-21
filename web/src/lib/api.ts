import { errorMessageFrom } from './errorMessage';

const BASE = (import.meta.env['VITE_API_URL'] as string | undefined) ?? 'http://localhost:3000';

// ── Token storage ──────────────────────────────────────────────────────────────

const KEY_ACCESS  = 'ch_admin_token';
const KEY_REFRESH = 'ch_admin_refresh';
const KEY_USER    = 'ch_admin_user';

export function getAccessToken()  { return localStorage.getItem(KEY_ACCESS);  }
export function getRefreshToken() { return localStorage.getItem(KEY_REFRESH); }

export function setTokens(access: string, refresh: string) {
  localStorage.setItem(KEY_ACCESS,  access);
  localStorage.setItem(KEY_REFRESH, refresh);
}

export function clearTokens() {
  [KEY_ACCESS, KEY_REFRESH, KEY_USER].forEach((k) => localStorage.removeItem(k));
}

export function getStoredUser(): StoredUser | null {
  try {
    const raw = localStorage.getItem(KEY_USER);
    return raw ? (JSON.parse(raw) as StoredUser) : null;
  } catch { return null; }
}

export function setStoredUser(u: StoredUser) {
  localStorage.setItem(KEY_USER, JSON.stringify(u));
}

// ── Shared types ───────────────────────────────────────────────────────────────

export interface StoredUser {
  id:    string;
  email: string;
  role:  string;
  name:  string;
}

export interface ApiActivityLog {
  id:          string;
  userId:      string | null;
  userEmail:   string | null;
  action:      string;
  entityType:  string | null;
  entityId:    string | null;
  description: string | null;
  metadata:    Record<string, unknown> | null;
  ipAddress:   string | null;
  device:      string | null;
  platform:    string | null;
  createdAt:   string;
}

export interface ApiVerificationQueueProvider {
  id: string;
  userId: string;
  fullName: string | null;
  avatarUrl: string | null;
  citizenshipDocUrl: string | null;
  citizenshipStatus: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  // §5 — AGENCY providers register a company instead of proving citizenship.
  companyRegDocUrl?: string | null;
  companyRegDocStatus?: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  providerType?: 'INDIVIDUAL' | 'TEAM' | 'AGENCY' | null;
  panDocUrl: string | null;
  panDocStatus: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: string;
  updatedAt: string;
  user: { email: string; phone: string | null } | null;
}

export interface ApiVerificationQueueBusiness {
  id: string;
  userId: string;
  businessName: string | null;
  logoUrl: string | null;
  panDocUrl: string | null;
  panDocStatus: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  companyRegDocUrl: string | null;
  companyRegDocStatus: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  // INDIVIDUAL service takers verify with this instead of PAN + company reg.
  identityDocUrl: string | null;
  identityDocStatus: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  representingType: 'ORGANIZATION' | 'INDIVIDUAL' | null;
  createdAt: string;
  updatedAt: string;
  user: { email: string; phone: string | null } | null;
}

export interface ApiAuditLog {
  id:               string;
  userId:           string | null;
  userEmail:        string | null;
  action:           string;
  oldValue:         Record<string, unknown> | null;
  newValue:         Record<string, unknown> | null;
  performedBy:      string | null;
  performedByEmail: string | null;
  ipAddress:        string | null;
  createdAt:        string;
}

// ── UGC moderation (admin) — mirrors backend modules/moderation ─────────────
export type ModReportStatus = 'NEW' | 'UNDER_REVIEW' | 'NEEDS_MORE_INFO' | 'ACTION_TAKEN' | 'DISMISSED' | 'RESOLVED';
export type ModVerification = 'UNVERIFIED' | 'VALID' | 'INVALID' | 'NEEDS_MORE_INFORMATION';
export type ModPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
export type ModActionType = 'REMOVE_CONTENT' | 'RESTORE_CONTENT' | 'WARN_USER' | 'RESTRICT_MESSAGING' | 'SUSPEND_TEMPORARY' | 'SUSPEND_PERMANENT' | 'LIFT_RESTRICTIONS' | 'NO_ACTION';
export type ModUserRef = { id: string; email: string; name: string | null } | null;
export type ModPagination = { total: number; page: number; limit: number; totalPages: number };

export interface ApiModerationStats {
  total: number; pending: number; underReview: number; needsMoreInfo: number; actionTaken: number;
  dismissed: number; resolved: number; urgentOpen: number; unassignedOpen: number;
  blockEvents: number; unreviewedBlocks: number; unreviewedContentSignals: number;
}

export interface ApiModerationReportRow {
  id: string; targetType: string; targetId: string; reason: string; status: ModReportStatus;
  verification: ModVerification; priority: ModPriority; createdAt: string; assignedAt: string | null;
  contentTitle: string | null; contentPreview: string | null;
  reporter: ModUserRef; reportedUser: ModUserRef; assignedTo: { id: string; email: string } | null;
}

export interface ApiModerationUserSummary {
  id: string; email: string; role: string; name: string | null; isActive: boolean;
  suspendedAt: string | null; suspendedUntil: string | null; suspensionReason: string | null;
  messagingRestrictedUntil: string | null; createdAt: string; avatarUrl: string | null;
  creatorProfileId: string | null; businessProfileId: string | null;
}

export interface ApiModerationAction {
  id: string; reportId: string | null; targetUserId: string | null; adminId: string; action: ModActionType;
  contentType: string | null; contentId: string | null; reason: string; notes: string | null;
  durationDays: number | null; expiresAt: string | null; metadata: Record<string, unknown> | null; createdAt: string;
}

export interface ApiModerationReportDetail {
  id: string; targetType: string; targetId: string; conversationId: string | null; messageId: string | null;
  reason: string; description: string | null; status: ModReportStatus; verification: ModVerification; priority: ModPriority;
  evidence: Record<string, unknown> | null; actionNote: string | null; createdAt: string; updatedAt: string;
  assignedTo: { id: string; email: string } | null; assignedAt: string | null; reviewStartedAt: string | null;
  reviewedAt: string | null; reviewedBy: string | null; resolvedAt: string | null;
  reporter: ApiModerationUserSummary | null; reportedUser: ApiModerationUserSummary | null;
  liveContent: { exists: boolean; title?: string; snapshot?: Record<string, unknown>; hidden?: boolean };
  contentRemovable: boolean;
  actions: ApiModerationAction[];
  related: Array<{ id: string; reason: string; status: ModReportStatus; verification: ModVerification; priority: ModPriority; targetType: string; targetId: string; createdAt: string }>;
  userHistory: ApiModerationAction[];
  blocksAgainstUser: number;
  auditTrail: Array<{ id: string; action: string; userId: string | null; oldValue: Record<string, unknown> | null; newValue: Record<string, unknown> | null; metadata: Record<string, unknown> | null; createdAt: string }>;
}

export interface ApiModerationEvent {
  id: string; type: 'USER_BLOCKED' | 'USER_UNBLOCKED' | 'CONTENT_AUTO_REJECTED' | 'CONTENT_HELD_FOR_REVIEW' | 'MODERATION_SERVICE_ERROR';
  actorUserId: string | null; targetUserId: string | null; contentType: string | null; contentId: string | null;
  metadata: Record<string, unknown> | null; reviewedAt: string | null; createdAt: string;
  actor: (ModUserRef & { role?: string }) | null; target: (ModUserRef & { role?: string }) | null;
  timesBlocked: number; blockActive?: boolean;
}

export interface ApiMeetup {
  id:                   string;
  title:                string;
  slug:                 string;
  city:                 string;
  district:             string | null;
  province:             string | null;
  country:              string;
  description:          string | null;
  registrationStatus:   'DRAFT' | 'OPEN' | 'CLOSED';
  registrationStartsAt: string | null;
  registrationEndsAt:   string | null;
  eventDate:            string | null;
  eventStartTime:       string | null;
  eventEndTime:         string | null;
  venueName:            string | null;
  venueAddress:         string | null;
  capacity:             number | null;
  status:               'UPCOMING' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  createdAt:             string;
  updatedAt:             string;
}

export interface ApiMeetupAdmin extends ApiMeetup {
  stats: { total: number; pending: number; accepted: number; rejected: number; checkedIn: number };
}

export interface ApiMeetupRegistration {
  id:                   string;
  meetupId:             string;
  creatorId:            string;
  fullName:             string;
  phoneNumber:          string;
  email:                string | null;
  creatorTypes:         string[];
  otherCreatorType:     string | null;
  socialMediaProfile:   string | null;
  attendancePreference: 'YES' | 'NOT_SURE';
  message:              string | null;
  status:               'PENDING' | 'ACCEPTED' | 'REJECTED';
  acceptedAt:           string | null;
  rejectedAt:           string | null;
  invitationSentAt:     string | null;
  checkedInAt:          string | null;
  createdAt:            string;
  updatedAt:            string;
}

export interface Pagination {
  total:      number;
  page:       number;
  limit:      number;
  totalPages: number;
}

export interface ApiResponse<T> {
  success:    boolean;
  message?:   string;
  data:       T;
  pagination?: Pagination;
}

export interface ApiStats {
  totalUsers:          number;
  totalCreators:       number;
  totalBusinesses:     number;
  activeCampaigns:     number;
  totalCampaigns:      number;
  pendingApplications: number;
  recentUsers: Array<{
    id:        string;
    email:     string;
    role:      string;
    createdAt: string;
    creatorProfile?:  { fullName: string; avatarUrl?: string | null } | null;
    businessProfile?: { businessName: string | null; logoUrl?: string | null } | null;
  }>;
}

export interface ApiUser {
  id:              string;
  email:           string;
  phone?:          string | null;
  role:            string;
  isEmailVerified: boolean;
  isActive:        boolean;
  createdAt:       string;
  creatorProfile?:  { fullName: string; avatarUrl?: string | null; isVerified: boolean } | null;
  businessProfile?: { businessName: string | null; logoUrl?: string | null; isVerified: boolean } | null;
}

export interface ApiCreator {
  id:         string;
  userId:     string;
  fullName:   string | null;
  bio?:       string | null;
  location?:  string | null;
  avatarUrl?: string | null;
  categories: string[];
  socialLinks: Record<string, string>;
  isVerified:  boolean;
  citizenshipDocUrl?: string | null;
  citizenshipStatus?: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  panDocUrl?: string | null;
  panDocStatus?: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  companyRegDocUrl?: string | null;
  companyRegDocStatus?: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt:   string;
  user:  { id: string; email: string; phone?: string | null; isEmailVerified: boolean; isActive: boolean; createdAt: string };
  // Provider marketplace additions — empty for providers who haven't listed
  // a service/portfolio item yet, not specific to any campaign.
  services: {
    id: string; name: string; pricingModel: string; startingPrice: number | null;
    status: string; category: { name: string };
  }[];
  _count: { applications: number; services: number; portfolioItems: number };
}

export interface ApiReferral {
  id: string;
  referrer: { id: string; name: string | null };
  referred: { id: string; name: string | null; isVerified: boolean };
  code: string;
  status: 'PENDING' | 'COMPLETED' | 'EXPIRED';
  linkedAt: string;
  expiresAt: string;
  completedAt: string | null;
  rewardAmount: number;
  eligibility: {
    verified: boolean;
    profileComplete: boolean;
    firstEventCompleted: boolean;
    notExpired: boolean;
  };
}

export interface ApiBusinessReferral {
  id: string;
  referrer: { id: string; name: string | null };
  referred: { id: string; name: string | null; isVerified: boolean };
  code: string;
  status: 'PENDING' | 'COMPLETED' | 'EXPIRED';
  linkedAt: string;
  expiresAt: string;
  completedAt: string | null;
  rewardAmount: number;
  eligibility: {
    verified: boolean;
    profileComplete: boolean;
    fundedCampaignStable: boolean;
    notExpired: boolean;
  };
  flags: {
    samePan: boolean;
    samePayout: boolean;
    sameDevice: boolean;
  };
}

export interface ApiCategory {
  id: string;
  icon: string;
  iconBg: string;
  color: string;
  name: string;
  key: string;
  scope: 'CREATOR' | 'BUSINESS' | 'BOTH';
  status: 'ACTIVE' | 'INACTIVE';
  // Provider-type sub-grouping for the CREATOR taxonomy (e.g. "Content &
  // Media") — not meaningful for BUSINESS-scope rows, so null there.
  group?: string | null;
  createdAt: string;
  itemCount?: number;
}

export interface ApiSuccessStory {
  id: string;
  name: string;
  role: string;
  quote: string;
  photoUrl: string | null;
  order: number;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: string;
  updatedAt: string;
}

export interface ApiPartner {
  id: string;
  name: string;
  logoUrl: string;
  websiteUrl: string | null;
  order: number;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: string;
  updatedAt: string;
}

export type PartnerInput = Pick<ApiPartner, 'name' | 'logoUrl' | 'websiteUrl' | 'order' | 'status'>;

// ── Community Events (admin → Community Events, public /community/events) ────

export type CommunityEventType = 'MEETUP' | 'WORKSHOP' | 'TRAINING' | 'NETWORKING' | 'COMMUNITY_EVENT' | 'OTHER';
export type CommunityEventStatus = 'UPCOMING' | 'ONGOING' | 'COMPLETED' | 'CANCELLED';
export type CommunityEventSection = 'upcoming' | 'past' | 'cancelled';
export type CommunityEventUploadKind = 'cover' | 'gallery' | 'speaker' | 'partner' | 'highlight';

export interface CommunityEventImage { id?: string; url: string; caption?: string | null }
export interface CommunityEventSpeaker {
  id?: string; name: string; imageUrl?: string | null; role?: string | null;
  organization?: string | null; bio?: string | null; profileUrl?: string | null;
}
export interface CommunityEventHighlight { id?: string; title: string; description?: string | null; imageUrl?: string | null }
export interface CommunityEventAgendaItem { id?: string; time?: string | null; title: string; description?: string | null }
export interface CommunityEventPartner { id?: string; name: string; logoUrl?: string | null; websiteUrl?: string | null }

/** Body for create/update — wall-clock date/time strings in `timezone`. */
export interface CommunityEventInput {
  title: string;
  slug: string | null;
  shortDescription: string;
  description: string | null;
  eventType: CommunityEventType;
  statusOverride: CommunityEventStatus | null;
  coverImageUrl: string | null;
  startDate: string;
  startTime: string;
  endDate: string | null;
  endTime: string | null;
  timezone: string;
  venueName: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
  mapsUrl: string | null;
  videoUrl: string | null;
  registrationEnabled: boolean;
  registrationUrl: string | null;
  registrationDeadline: string | null;
  maxAttendees: number | null;
  metaTitle: string | null;
  metaDescription: string | null;
  ogImageUrl: string | null;
  featured: boolean;
  published: boolean;
  images: CommunityEventImage[];
  speakers: CommunityEventSpeaker[];
  highlights: CommunityEventHighlight[];
  agenda: CommunityEventAgendaItem[];
  partners: CommunityEventPartner[];
}

export interface CommunityEventAdmin extends CommunityEventInput {
  id: string;
  slug: string;
  startDateTime: string;
  endDateTime: string | null;
  publishedAt: string | null;
  status: CommunityEventStatus;
  section: CommunityEventSection;
  createdAt: string;
  updatedAt: string;
}

export interface CommunityEventListRow {
  id: string;
  title: string;
  slug: string;
  eventType: CommunityEventType;
  coverImageUrl: string | null;
  startDateTime: string;
  timezone: string;
  venueName: string | null;
  city: string | null;
  country: string | null;
  published: boolean;
  featured: boolean;
  status: CommunityEventStatus;
  section: CommunityEventSection;
  _count: { images: number; speakers: number };
}

/** Public card (listing). */
export interface CommunityEventCard {
  id: string;
  slug: string;
  title: string;
  shortDescription: string;
  eventType: CommunityEventType;
  coverImageUrl: string | null;
  startDateTime: string;
  endDateTime: string | null;
  timezone: string;
  venueName: string | null;
  city: string | null;
  country: string | null;
  featured: boolean;
  status: CommunityEventStatus;
  section: CommunityEventSection;
  registrationOpen: boolean;
  registrationUrl: string | null;
}

/** Public detail page. */
export interface CommunityEventDetail extends Omit<CommunityEventCard, 'registrationUrl'> {
  description: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  mapsUrl: string | null;
  videoUrl: string | null;
  registrationUrl: string | null;
  registrationDeadline: string | null;
  maxAttendees: number | null;
  metaTitle: string | null;
  metaDescription: string | null;
  ogImageUrl: string | null;
  images: CommunityEventImage[];
  speakers: CommunityEventSpeaker[];
  highlights: CommunityEventHighlight[];
  agenda: CommunityEventAgendaItem[];
  partners: CommunityEventPartner[];
}

export interface LandingStats {
  totalCreators: number;
  totalBusinesses: number;
  categories: { id: string; name: string; icon: string; color: string }[];
}

export interface VisitorMessage {
  id: string;
  chatId: string;
  sender: 'VISITOR' | 'ADMIN';
  adminId: string | null;
  content: string;
  createdAt: string;
}

export interface VisitorChat {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  status: 'OPEN' | 'CLOSED';
  createdAt: string;
  lastMessageAt: string | null;
  visitorSeenAt: string | null;
  adminSeenAt: string | null;
  messages?: VisitorMessage[];
  _count?: { messages: number };
}

export interface ApiPlatform {
  id: string;
  icon: string;
  iconBg: string;
  color: string;
  name: string;
  key: string;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: string;
  campaignCount?: number;
}

export interface ApiPaymentMethod {
  id: string;
  key: string;
  name: string;
  iconUrl: string | null;
  color: string;
  order: number;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: string;
  usageCount?: number;
}

export interface ApiBusiness {
  id:           string;
  userId:       string;
  businessName: string | null;
  description?: string | null;
  logoUrl?:     string | null;
  website?:     string | null;
  categories:   string[];
  // INDIVIDUAL hirers skip the INDUSTRY onboarding step and pick creator
  // interests instead — those land here, `categories` stays empty.
  defaultCreatorCategories?: string[];
  isVerified:   boolean;
  // Admin marketplace-visibility switch — false hides the business and its
  // events/deals from creators and other businesses (owner can still log in).
  isActive:     boolean;
  createdAt:    string;
  panDocUrl?:          string | null;
  panDocStatus?:       'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  companyRegDocUrl?:   string | null;
  companyRegDocStatus?: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  identityDocUrl?:     string | null;
  identityDocStatus?:  'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  representingType?:   'ORGANIZATION' | 'INDIVIDUAL' | null;
  verificationRejectReason?: string | null;
  // Provider marketplace additions — all optional since they postdate every
  // business that signed up before this was added; null/undefined for those.
  province?:    string | null;
  district?:    string | null;
  city?:        string | null;
  area?:        string | null;
  businessSize?: 'SOLO' | 'SMALL' | 'MEDIUM' | 'LARGE' | 'AGENCY' | 'ENTERPRISE' | null;
  user:  { id: string; email: string; phone?: string | null; isEmailVerified: boolean; isActive: boolean; createdAt: string };
  _count: { campaigns: number };
}

export interface LegalSection {
  id:        string;
  type:      string;
  title:     string;
  body:      string;
  icon?:     string | null;
  order:     number;
  published: boolean;
  createdAt: string;
  updatedAt: string;
}

// Contracts only apply to paid campaigns — free/open events have no
// price/deliverable-for-payment exchange to put under agreement.
export interface ContractTemplate {
  id:           string;
  campaignType: 'PAID_CAMPAIGN';
  title:        string;
  body:         string;
  createdAt:    string;
  updatedAt:    string;
}

export interface HelpArticle {
  id:        string;
  question:  string;
  answer:    string;
  category:  string;
  order:     number;
  published: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ApiCampaignReview {
  id:            string;
  action:        'SUBMITTED' | 'RESUBMITTED' | 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED';
  fromStatus:    string | null;
  toStatus:      string;
  feedback:      string | null;
  revision:      number;
  changedFields: string[];
  createdAt:     string;
  actor:         { id: string; email: string } | null;
}

export interface ApiCampaign {
  id:        string;
  title:     string;
  campaignType?: 'PAID_CAMPAIGN' | 'OPEN_EVENT';
  // Event review state (raw admin rows) — see backend campaign-review.service.ts.
  submittedForReviewAt?: string | null;
  reviewedAt?:           string | null;
  reviewFeedback?:       string | null;
  resubmissionAllowed?:  boolean;
  reviewRevision?:       number;
  updatedAt?:            string;
  category:  string;
  platforms: string[];
  // Per-creator bounds (equal for a flat fee); totalBudget is the campaign-wide
  // figure. budgetRateType/budgetInputType/totalBudget absent on older rows.
  budgetMin: number;
  budgetMax: number;
  budgetRateType?:  'FIXED' | 'RANGE' | null;
  budgetInputType?: 'PER_CREATOR' | 'TOTAL' | null;
  totalBudget?:     number | null;
  creatorsNeeded?:  number;
  status:    string;
  deadline:  string;
  createdAt: string;
  business:  { businessName: string | null; logoUrl?: string | null };
  _count:    { applications: number };
  // Set once an admin force-deletes the event (see api.admin.deleteCampaign)
  // — the row itself is kept for audit, only its applications/requirements/
  // invitations are actually removed. Absent/null for every normal event.
  deletedAt?: string | null;
}

export interface ApiPaymentTransaction {
  id:        string;
  type:      'ESCROW_IN' | 'PAYOUT';
  amount:    number;
  method:    string | null;
  campaign:  string;
  from:      string;
  to:        string;
  createdAt: string;
}

// ── Refund requests (Payments → Refund Requests) ─────────────────────────────
export type RefundStatus = 'PENDING' | 'APPROVED' | 'PROCESSING' | 'COMPLETED' | 'REJECTED' | 'FAILED' | 'CANCELLED';
export type RefundTransferMethod = 'BANK' | 'ESEWA' | 'KHALTI' | 'CONNECTIPS' | 'OTHER';

export interface ApiAdminRefund {
  id: string;
  referenceCode: string;
  status: RefundStatus;
  reasonCode: string;
  reason: string;
  partial: boolean;
  currency: string;
  refundableAmount: number;
  transferAmount: number | null;
  paymentMethod: string | null;
  paymentReference: string | null;
  applicationId: string;
  business: { id: string; businessName: string | null };
  campaign: { id: string; title: string };
  needsSecondApproval: boolean;
  createdAt: string;
  completedAt: string | null;
  updatedAt: string;
}

export interface ApiRefundList {
  items: ApiAdminRefund[];
  total: number;
  page: number;
  limit: number;
  counts: Partial<Record<RefundStatus, number>>;
  summary: { pendingCount: number; pendingAmount: number; completedCount: number; completedAmount: number };
}

export interface ApiAdminRefundDetail {
  id: string;
  referenceCode: string;
  status: RefundStatus;
  reasonCode: string;
  reason: string;
  partial: boolean;
  currency: string;
  initiatedByType: string;
  initiatedBy: string | null;
  createdAt: string;
  business: { id: string; name: string | null; contactPerson: string | null; email: string | null; phone: string | null; isVerified: boolean };
  recipient: { name: string | null; method: string | null; account: Record<string, string> | null; verifiedAt: string | null; verifiedBy: string | null };
  payment: {
    paymentTransactionId: string | null; paymentReference: string | null; method: string | null; paidAt: string | null;
    originalAmount: number | null; remainingRefundable: number;
    previousRefunds: { id: string; type: string; amount: number; reference: string | null; createdAt: string }[];
  };
  campaign: { id: string; title: string; campaignType: string };
  deliverable: {
    applicationId: string; creator: { id: string; fullName: string | null };
    proposalStatus: string; workStatus: string; escrowStatus: string;
    originalDeadline: string | null; currentDeadline: string | null; overdueAt: string | null;
    closedAt: string | null; closedReason: string | null; extensionCount: number;
    extensions: { id: string; kind: string; status: string; reason: string; proposedDeadline: string; approvedDeadline: string | null; decisionNote: string | null; decidedByRole: string | null; decidedAt: string | null; businessConsent: boolean; createdAt: string }[];
    history: { axis: string; fromStatus: string | null; toStatus: string; actorType: string; actor: string | null; reason: string | null; createdAt: string }[];
  };
  calculation: { originalAmount: number | null; deductionAmount: number | null; refundableAmount: number | null; note: string | null };
  approval: {
    dualApprovalRequired: boolean; threshold: number; firstApprovedBy: string | null; firstApprovedAt: string | null;
    approvedBy: string | null; approvedAt: string | null; rejectedAt: string | null; rejectionReason: string | null;
  };
  transfer: {
    method: string | null; amount: number | null; transferredAt: string | null; reference: string | null; proofUrl: string | null;
    adminNotes: string | null; processingStartedAt: string | null; completedAt: string | null; completedBy: string | null;
    failedAt: string | null; failureReason: string | null; attemptCount: number;
  };
  events: { id: string; action: string; fromStatus: string | null; toStatus: string; actorType: string; actor: string | null; note: string | null; createdAt: string }[];
}

// ── Admin proposals (application deadlines) ─────────────────────────────────
export type ProposalFilter = 'all' | 'pending' | 'accepted' | 'rejected' | 'deadline_missed' | 'expired' | 'withdrawn';
export interface ApiAdminProposal {
  kind: 'PROPOSAL' | 'INVITATION';
  id: string;
  creator: { id: string; name: string | null };
  business: { id: string; name: string | null };
  campaign: { id: string; title: string; status: string; type: string };
  status: string;
  applicationDeadline: string | null;
  submittedAt: string | null;
  submittedOnTime: boolean | null;
  decidedAt: string | null;
  closedAt: string | null;
  reason: string | null;
  deliverable: { applicationId: string; workStatus: string | null } | null;
  refundRequest: { id: string; status: string | null } | null;
}
export interface ApiAdminProposalList {
  items: ApiAdminProposal[];
  total: number;
  page: number;
  limit: number;
  counts: Record<ProposalFilter, number>;
}

export type WithdrawalStatus = 'PENDING' | 'PROCESSING' | 'PAID' | 'REJECTED' | 'CANCELLED';

export interface ApiAdminWithdrawal {
  id:                   string;
  amount:               number;
  method:               string;
  status:               WithdrawalStatus;
  account:              string;
  accountName:          string | null;
  /** Auto-generated request reference (e.g. "WD-A7K2QP9M"), set when the creator submits. */
  referenceCode:        string;
  /** External bank/wallet transfer id — only set once an admin marks it paid. */
  transactionReference: string | null;
  createdAt:            string;
  processedAt:          string | null;
  creator:             { id: string; name: string | null; avatarUrl: string | null };
}

export interface ApiAdminWithdrawalDetail extends ApiAdminWithdrawal {
  payoutSnapshot: {
    type?: string;
    label?: string | null;
    accountName?: string | null;
    bankName?: string | null;
    branch?: string | null;
    accountNumber?: string | null;
    walletId?: string | null;
  };
  screenshotUrl:      string | null;
  paymentDate:        string | null;
  adminNotes:         string | null;
  rejectionReason:    string | null;
  processedByAdminId: string | null;
}

export interface ApiWithdrawalList {
  withdrawals: ApiAdminWithdrawal[];
  total:       number;
  counts:      Record<string, number>;
  page:        number;
  limit:       number;
}

export type DisputeStatus = 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED';
export type DisputeResolution = 'CREATOR_WON' | 'BUSINESS_WON' | 'PARTIAL' | 'DISMISSED';

export interface ApiAdminDispute {
  id:               string;
  applicationId:    string;
  campaignId:       string;
  raisedById:       string;
  raisedByRole:     'BUSINESS' | 'CREATOR';
  reason:           string;
  status:           DisputeStatus;
  resolution:       DisputeResolution | null;
  resolutionNote:   string | null;
  creatorAmount:    number | null;
  businessAmount:   number | null;
  resolvedByAdminId: string | null;
  resolvedAt:       string | null;
  createdAt:        string;
  campaign:         { id: string; title: string };
  application: {
    id:            string;
    proposedRate:  number;
    workStatus:    string;
    escrowStatus:  string;
    deliverableUrls: string | null;
    creator:       { id: string; fullName: string | null; userId: string };
    campaign:      { business: { id: string; businessName: string | null; userId: string } };
    submissionVersions: {
      version: number; note: string | null; urls: string | null;
      late: boolean; reviewOutcome: string | null; reviewNote: string | null;
      reviewedAt: string | null; createdAt: string;
    }[];
    revisionNotes: { note: string; createdAt: string }[];
  };
}

export interface ApiNotification {
  id:        string;
  userId:    string;
  type:      string;
  title:     string;
  body:      string;
  isRead:    boolean;
  refId?:    string | null;
  refType?:  string | null;
  createdAt: string;
}

export interface ApiDeliverableVideo {
  publicId:     string;
  url:          string;
  thumbnailUrl: string;
  durationSec:  number;
  format:       string;
  sizeBytes:    number;
  label:        string;
  uploadedAt:   string;
  status:       'PROCESSING' | 'READY' | 'FAILED';
}

export interface ApiDeliverableFile {
  id:               string;
  publicId:         string;
  url:              string;
  fileType:         'IMAGE' | 'DOCUMENT';
  originalFileName: string;
  mimeType:         string;
  sizeBytes:        number;
  uploadedAt:       string;
}

export interface ApiApplication {
  id:            string;
  // Which role of a multi-role campaign this targets (§ CampaignRequirement)
  // — null/undefined for the simple single-category campaigns every existing
  // campaign uses. This endpoint returns the raw Prisma row, so it's present
  // as a plain scalar on every application already.
  requirementId?: string | null;
  coverLetter:   string;
  proposedRate:  number;
  platformFee?:  number;
  businessTotal?: number;
  timeline:      string;
  portfolioUrl?: string | null;
  status:        string;
  workStatus:    string;
  paymentStatus: string;
  paymentMethod?: string | null;
  createdAt:     string;
  updatedAt:     string;
  deliverableVideos?: ApiDeliverableVideo[];
  deliverableFiles?:  ApiDeliverableFile[];
  deliverableUrls?:   string | null;
  creator: {
    id:         string;
    fullName:   string | null;
    avatarUrl?: string | null;
    location?:  string | null;
    categories: string[];
    user:       { email: string };
  };
}

export interface ApiCampaignDetail {
  id:             string;
  title:          string;
  description:    string;
  category:       string;
  platforms:      string[];
  // Per-creator bounds (equal for a flat fee); totalBudget is campaign-wide.
  budgetMin:      number;
  budgetMax:      number;
  budgetRateType?:  'FIXED' | 'RANGE' | null;
  budgetInputType?: 'PER_CREATOR' | 'TOTAL' | null;
  totalBudget?:     number | null;
  paymentType:    string;
  status:         string;
  campaignType:   string;
  goals:          string[];
  deliverables:   string;
  contentType:    string;
  location?:      string | null;
  deadline:       string;
  creatorsNeeded: number;
  isFeatured:     boolean;
  capacity?:      number | null;
  eventDate?:     string | null;
  venue?:         string | null;
  benefits:       string[];
  targetAudience?:       string[];
  hashtags?:             string[];
  sampleCaption?:        string | null;
  aiGenerated?:           boolean;
  aiPrompt?:              string | null;
  aiSuggestedCategories?: string[];
  commissionRate?: number | null;
  featureImageUrl?:     string | null;
  minFollowers?:        number;
  startDate?:           string | null;
  applicationDeadline?: string | null;
  eventTime?:           string | null;
  locationType?:        'ONSITE' | 'REMOTE';
  brief?: {
    attachments?: Array<{ url: string; name: string; kind?: 'IMAGE' | 'PDF' }>;
    creatorRequirements?: { tiers?: string[]; languages?: string[]; notes?: string };
  } | null;
  // Event review state (see backend campaign-review.service.ts).
  reviewFeedback?:       string | null;
  reviewedAt?:           string | null;
  submittedForReviewAt?: string | null;
  resubmissionAllowed?:  boolean;
  reviewRevision?:       number;
  createdAt:      string;
  updatedAt:      string;
  business: {
    id:           string;
    businessName: string | null;
    logoUrl?:     string | null;
    website?:     string | null;
    description?: string | null;
  };
  applications:   ApiApplication[];
  _count:         { applications: number };
  // Multi-role campaigns (§ CampaignRequirement) — undefined/empty for the
  // simple single-category campaigns every existing campaign uses. This
  // endpoint returns the raw Prisma row (no DTO layer), so acceptedCount
  // arrives nested as _count.applications rather than a flat field.
  requirements?: ApiCampaignRequirementAdmin[];
}

export interface ApiCampaignRequirementAdmin {
  id:           string;
  categoryId:   string;
  category:     { id: string; name: string; icon: string; color: string };
  quantity:     number;
  budgetType:   'FIXED' | 'RANGE' | 'NEGOTIABLE';
  budgetFixed:  number | null;
  budgetMin:    number | null;
  budgetMax:    number | null;
  deliverables: string | null;
  deadline:     string | null;
  _count:       { applications: number };
}

export type AnalyticsRange = '7d' | '30d' | '90d' | '12mo' | 'all';

export interface ApiCreatorAnalytics {
  range: AnalyticsRange;
  totals: {
    totalProfileViews:      number;
    profileViewsInRange:    number;
    profileViewsLast30Days: number;
    profileViewsTrendPct:   number;
    totalEarnings:          number;
    pendingEarnings:        number;
    invitationsReceived:    number;
    applicationsSubmitted:  number;
    applicationsAccepted:   number;
    applicationsRejected:   number;
    activeCampaigns:        number;
    completedCampaigns:     number;
    averageRating:          number;
    reviewCount:            number;
    responseTimeAvgMins:    number;
    completionRate:         number;
    profileCompletion:      { percent: number; missing: string[] };
  };
  campaignBreakdown: {
    invitationsReceived:   number;
    applicationsSubmitted: number;
    accepted:  number;
    rejected:  number;
    active:    number;
    completed: number;
  };
  referrals: {
    totalInvites:        number;
    successfulReferrals: number;
    pendingRewards:      number;
    rewardsEarned:       number;
  };
  charts: {
    earningsTrend: { bucket: string; amount: number }[];
  };
}

export interface ApiBrandAnalytics {
  range: AnalyticsRange;
  totals: {
    campaignsCreated:     number;
    activeCampaigns:      number;
    completedCampaigns:   number;
    totalSpend:           number;
    applicationsReceived: number;
    creatorsHired:        number;
    averageRatingGiven:   number;
    ratingsGivenCount:    number;
    responseTimeAvgMins:  number;
  };
  campaignStatus: {
    draft: number; active: number; paused: number; closed: number; cancelled: number;
  };
  charts: {
    monthlySpending:       { bucket: string; amount: number }[];
    applicationsReceived:  { bucket: string; count: number }[];
  };
}

export type ApiUserAnalytics =
  | ({ role: 'CREATOR' } & ApiCreatorAnalytics)
  | ({ role: 'BUSINESS' } & ApiBrandAnalytics);

export type PlatformSettings = Record<string, boolean | string | number | string[]>;

/** Admin "Modal Message" (Messaging → Modal Message). Body is Markdown from RichTextEditor. */
export interface SiteModalConfig {
  enabled: boolean;
  title: string;
  body: string;
  updatedAt: string | null;
}

/** What the landing page gets while the modal is on; `null` from the API when off. */
export interface PublicSiteModal {
  title: string;
  body: string;
  /** Changes on every admin save — used to re-show an edited message. */
  version: string | null;
}

export interface SiteInfo {
  address: string;
  phone:   string;
  supportPhone: string;
  whatsapp: string;
  email:   string;
  companyRegistrationNumber: string;
  companyPan:                string;
  social: {
    facebook:  string;
    instagram: string;
    tiktok:    string;
    youtube:   string;
  };
}

export interface PlatformFlags {
  businessRegistrationEnabled: boolean;
  creatorRegistrationEnabled:  boolean;
  businessOnboardingEnabled:   boolean;
  creatorOnboardingEnabled:    boolean;
  messagingEnabled:            boolean;
  supportEmail?:               string;
  platformCommission:          number;
  comingSoonIos:               boolean;
  comingSoonAndroid:           boolean;
  /** Both stores at once — derived, kept for backwards compatibility. */
  comingSoon:                  boolean;
}

export interface ApiConversationAdmin {
  id:            string;
  status:        'PENDING' | 'ACCEPTED' | 'DECLINED' | 'CLOSED';
  requestMessage?: string | null;
  lastMessageAt?:  string | null;
  createdAt:     string;
  creator:       { fullName: string; avatarUrl?: string | null };
  // Exactly one of these two is set — creator↔business conversations carry
  // `business`, creator↔creator conversations carry `creator2` instead.
  business:      { businessName: string | null; logoUrl?: string | null } | null;
  creator2?:     { fullName: string; avatarUrl?: string | null } | null;
  campaign?:     { title: string } | null;
  _count:        { messages: number };
}

export interface ConversationStats {
  total:         number;
  pending:       number;
  accepted:      number;
  declined:      number;
  closed:        number;
  totalMessages: number;
}

// ── Core fetch ─────────────────────────────────────────────────────────────────

// A 401 from these endpoints means bad credentials or an invalid refresh token —
// not an expired access token — so it must never trigger the silent refresh-retry
// below (which would otherwise mask "Invalid email or password" with "Session expired").
const AUTH_PATHS_WITHOUT_REFRESH_RETRY = ['/api/auth/login', '/api/auth/refresh', '/api/auth/logout'];

let pendingRefresh: Promise<string> | null = null;

// Exposed so the socket client can force a token refresh after a stale-auth
// reconnect rejection, without waiting for a REST call to hit a 401 first —
// mirrors mobile's lib/api.ts ensureFreshAccessToken.
export async function ensureFreshAccessToken(): Promise<string | null> {
  if (!getRefreshToken()) return null;
  if (!pendingRefresh) {
    pendingRefresh = refreshAccessToken().finally(() => { pendingRefresh = null; });
  }
  try {
    return await pendingRefresh;
  } catch {
    return null;
  }
}

// Ends the admin session. Only redirects when the user is actually inside the
// dashboard: this client also serves public landing-page reads, and an
// anonymous visitor must never be bounced to /admin/login.
function endAdminSession(): void {
  clearTokens();
  if (window.location.pathname.startsWith('/admin') && window.location.pathname !== '/admin/login') {
    window.location.href = '/admin/login';
  }
}

async function refreshAccessToken(): Promise<string> {
  const rt = getRefreshToken();
  if (!rt) {
    endAdminSession();
    throw new Error('Session expired');
  }

  const res = await fetch(`${BASE}/api/auth/refresh`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ refreshToken: rt }),
  });

  if (!res.ok) {
    // A 5xx/429 from a restarting backend isn't an expired session — only an
    // explicit rejection of the refresh token should sign the admin out.
    if (res.status !== 401 && res.status !== 403) throw new Error('Could not refresh session');
    endAdminSession();
    throw new Error('Session expired');
  }

  const json = await res.json() as ApiResponse<{ accessToken: string; refreshToken?: string }>;
  const token = json.data.accessToken;
  // A logout that landed while this refresh was in flight wins.
  if (getRefreshToken() !== rt) throw new Error('Session expired');
  localStorage.setItem(KEY_ACCESS, token);
  // The backend periodically swaps in a new refresh token (sliding session).
  if (json.data.refreshToken) localStorage.setItem(KEY_REFRESH, json.data.refreshToken);
  return token;
}

// ── Competitions (admin oversight — aggregate only; see backend competition.service adminGet) ──
export interface ApiCompetitionAdminRow {
  id: string; title: string; status: string;
  organizer: { id: string; businessName: string | null; isVerified: boolean };
  registrationDeadline: string; startsAt: string; endsAt: string; createdAt: string;
  participantCount: number; stageCount: number;
  moderationFlag: 'NONE' | 'FLAGGED' | 'UNDER_INVESTIGATION' | 'CLEARED'; suspended: boolean; openReports: number;
  submittedForReviewAt: string | null; hasPendingChanges: boolean;
}
export interface ApiCompetitionPrizeContent { id?: string; title: string; kind: string; description?: string | null; amount: number | null; currency?: string; recipientCount: number; notes?: string | null }
export interface ApiCompetitionAdminDetail {
  id: string; title: string; description: string; status: string;
  organizer: { id: string; businessName: string | null; isVerified: boolean; slug: string | null };
  publishedAt: string | null; registrationOpensAt: string; registrationDeadline: string; startsAt: string; endsAt: string;
  completedAt: string | null; cancelledAt: string | null; cancelReason: string | null;
  participantCount: number;
  stages: Array<{ id: string; order: number; name: string; status: string; opensAt: string; deadline: string; advanceLimit: number | null; submissions: number; advanced: number; notSelected: number }>;
  prizes: Array<{ title: string; kind: string; amount: number | null; currency: string; recipientCount: number }>;
  prizePool: { amount: number; currency: string } | null;
  results: Array<{ prize: { title: string; amount: number | null }; creator: { fullName: string | null; username: string | null } }> | null;
  moderation: { flag: ApiCompetitionAdminRow['moderationFlag']; note: string | null; suspended: boolean; suspendedAt: string | null; suspensionReason: string | null };
  reports: Array<{ id: string; reason: string; description: string | null; status: string; createdAt: string }>;
  viewerIsModerator: boolean;
  content: {
    objectives: string | null; coverImageUrl: string | null; rules: string; eligibility: string | null; contentFormats: string[]; skills?: string[]; submissionMode?: 'PER_STAGE' | 'SINGLE';
    submissionInstructions: string | null; contactInstructions: string | null; videoMinSec: number | null; videoMaxSec: number | null;
    attachments: Array<{ url: string; name: string; kind?: string }>; resultsVisibility: string; allowSubmissionEdits: boolean; onePrizePerCreator: boolean;
    judgingCriteria: Array<{ key: string; label: string; weight: number }>;
    stageBriefs: Array<{ id: string; name: string; brief: string | null; requirements: string | null; allowedMethods: string[]; videoMinSec: number | null; videoMaxSec: number | null }>;
    prizes: ApiCompetitionPrizeContent[];
  };
  review: {
    publishAt: string | null; submittedAt: string | null; reviewedAt: string | null; feedback: string | null;
    resubmissionAllowed: boolean; revision: number;
    pendingChanges: { rules?: string; eligibility?: string | null; prizes?: ApiCompetitionPrizeContent[] } | null;
    pendingChangesSubmittedAt: string | null;
    history: Array<{ id: string; action: string; feedback: string | null; revision: number; changedFields: string[]; createdAt: string }>;
  };
}
export interface ApiCompetitionEvidence {
  stage: { id: string; name: string };
  items: Array<{ participantId: string; creator: { fullName: string | null; username: string | null }; method: string; videoUrl: string | null; externalUrl: string | null; caption: string | null; version: number; submittedAt: string }>;
}

// ── Bulk Messaging (admin) — mirrors backend modules/bulk-messaging ───────────
export type BulkChannel = 'EMAIL' | 'SMS';
export type BulkPurpose = 'ANNOUNCEMENT' | 'MARKETING';
export type BulkAudienceType = 'CREATOR' | 'BUSINESS';
export type BulkFilters = {
  q?: string;
  accountStatus?: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED' | 'ALL';
  province?: string; district?: string; city?: string;
  createdFrom?: string; createdTo?: string;
  verified?: 'yes' | 'no'; onboarded?: 'yes' | 'no'; hasEmail?: 'yes' | 'no'; hasPhone?: 'yes' | 'no';
  categories?: string[];
  providerType?: 'INDIVIDUAL' | 'TEAM' | 'AGENCY';
  representingType?: 'ORGANIZATION' | 'INDIVIDUAL';
  organizationType?: string;
  marketplaceVisible?: 'yes' | 'no';
};
export type BulkAudience = {
  segments: Array<{ type: BulkAudienceType; filters: BulkFilters }>;
  includeUserIds: string[];
  excludeUserIds: string[];
};
export type BulkCompose = { channel: BulkChannel; purpose: BulkPurpose; title?: string; subject?: string; content: string };
export type BulkCampaignStatus = 'DRAFT' | 'SCHEDULED' | 'VALIDATING' | 'QUEUED' | 'PROCESSING' | 'PAUSED' | 'COMPLETED' | 'COMPLETED_WITH_ERRORS' | 'FAILED' | 'CANCELLED';
export type BulkRecipientStatus = 'PENDING' | 'SENDING' | 'SENT' | 'DELIVERED' | 'BOUNCED' | 'COMPLAINED' | 'FAILED' | 'EXCLUDED' | 'CANCELLED';
export interface BulkOptions {
  provinces: string[]; districts: string[]; cities: string[];
  creatorCategories: string[]; businessCategories: string[]; organizationTypes: string[];
  capabilities: {
    email: { provider: string; reportsDelivery: boolean } | null;
    sms: { provider: string; reportsDelivery: boolean } | null;
    smsCostPerSegment: number | null;
    smsMaxSegments: number;
  };
}
export interface BulkRecipientRow {
  id: string; type: BulkAudienceType; name: string | null; email: string | null; emailVerified: boolean;
  phone: string | null; phoneVerified: boolean; status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  location: string | null; verified: boolean; marketingEmailsEnabled: boolean; marketingSmsEnabled: boolean;
  createdAt: string; inSegment: boolean;
}
export interface BulkValidation {
  summary: { totalSelected: number; valid: number; validCreators: number; validBusinesses: number; excluded: number; byReason: Record<string, number> };
  reasonLabels: Record<string, string>;
  exclusions: { items: Array<{ userId: string; name: string | null; type: BulkAudienceType; destination: string | null; reason: string; reasonLabel: string }>; pagination: ModPagination };
  sms: { encoding: 'GSM-7' | 'UCS-2'; characters: number; segments: number; totalSegments: number; estimatedCostNpr: number | null } | null;
  provider: { name: string; reportsDelivery: boolean } | null;
}
export interface BulkCampaignRow {
  id: string; title: string; channel: BulkChannel; purpose: BulkPurpose; subject: string | null; status: BulkCampaignStatus;
  audienceTypes: BulkAudienceType[]; totalSelected: number; totalRecipients: number; excludedCount: number;
  sentCount: number; deliveredCount: number; bouncedCount: number; failedCount: number; pendingCount: number;
  smsSegments: number | null; lastError: string | null;
  createdAt: string; confirmedAt: string | null; scheduledAt: string | null; startedAt: string | null; completedAt: string | null;
  createdBy: { id: string; email: string } | null;
  content?: string; audienceFilters?: BulkAudience;
}
export interface BulkCampaignDetail extends BulkCampaignRow {
  content: string; audienceFilters: BulkAudience; smsEncoding: string | null; pausedAt: string | null; cancelledAt: string | null;
  breakdown: Partial<Record<BulkRecipientStatus, number>>;
  errors: Array<{ code: string; label: string; count: number }>;
  retryableFailed: number; avgLatencyMs: number | null; maxLatencyMs: number | null;
  deliveryTracking: boolean; smsSegmentsSent: number | null; smsCostNpr: number | null;
}
export interface BulkDeliveryRow {
  id: string; userId: string | null; recipientType: BulkAudienceType; name: string | null; destination: string | null;
  status: BulkRecipientStatus; provider: string | null; providerMessageId: string | null; errorCode: string | null; errorMessage: string | null;
  attemptCount: number; nextAttemptAt: string | null; sentAt: string | null; deliveredAt: string | null; failedAt: string | null; latencyMs: number | null;
}
type BulkChannelStats = { sent: number; delivered: number; bounced: number; complained: number; failed: number; avgLatencyMs: number | null; p95LatencyMs: number | null; retried: number; extraAttempts: number };
export interface BulkOps {
  mode: 'inline' | 'external'; queueEnabled: boolean;
  queues: Record<string, Record<string, number> | null>;
  workers: Array<{ id: string; host: string; pid: number; mode: string; startedAt: string; rssMb: number; at: string }>;
  activeCampaigns: number; backlog: Record<string, number>;
  providers: { email: { name: string; reportsDelivery: boolean; ratePerSec: number; webhookConfigured: boolean } | null; sms: { name: string; reportsDelivery: boolean; ratePerSec: number } | null };
  last24h: Record<BulkChannel, BulkChannelStats>;
  last7d: Record<BulkChannel, BulkChannelStats> & { emailBounceRate: number | null; emailComplaintRate: number | null; smsSegments: number; smsCostNpr: number | null };
}

async function request<T>(
  method:  string,
  path:    string,
  body?:   unknown,
  params?: Record<string, string | number | undefined>,
): Promise<ApiResponse<T>> {
  const url = new URL(`${BASE}${path}`);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
  }

  function buildHeaders(token?: string): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    const t = token ?? getAccessToken();
    if (t) h['Authorization'] = `Bearer ${t}`;
    return h;
  }

  let res = await fetch(url.toString(), {
    method,
    headers: buildHeaders(),
    body:    body != null ? JSON.stringify(body) : undefined,
  });

  // No refresh token means there is no admin session to recover (an anonymous
  // landing-page visitor, or already signed out) — surface the 401 as-is
  // instead of "refreshing" into a redirect.
  if (res.status === 401 && getRefreshToken() && !AUTH_PATHS_WITHOUT_REFRESH_RETRY.includes(path)) {
    if (!pendingRefresh) {
      pendingRefresh = refreshAccessToken().finally(() => { pendingRefresh = null; });
    }
    const newToken = await pendingRefresh;
    res = await fetch(url.toString(), {
      method,
      headers: buildHeaders(newToken),
      body:    body != null ? JSON.stringify(body) : undefined,
    });
  }

  const json = await res.json() as ApiResponse<T>;
  if (!res.ok) {
    // Keep the server's per-field validation errors (422) on the Error so a
    // form can point at the offending field instead of just "Validation failed".
    const body = json as { message?: string; errors?: Array<{ field: string; message: string }> };
    throw Object.assign(new Error(errorMessageFrom(body as Record<string, unknown>, res.status)), { errors: body.errors, status: res.status });
  }
  return json;
}

// Separate from request() because multipart bodies need the browser to set its
// own `Content-Type: multipart/form-data; boundary=...` — request() always
// JSON-serializes the body and hardcodes a JSON content type.
async function uploadFile<T>(path: string, file: File, fieldName: string): Promise<ApiResponse<T>> {
  const form = new FormData();
  form.append(fieldName, file);

  // Mirrors request()'s 401→refresh→retry — an idle tab's access token expires
  // after 15m, and without this the raw "Token has expired" surfaces to the UI.
  const send = (token: string | null) => fetch(`${BASE}${path}`, {
    method:  'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body:    form,
  });

  let res = await send(getAccessToken());
  if (res.status === 401) {
    res = await send(await ensureFreshAccessToken());
  }

  const json = await res.json() as ApiResponse<T>;
  if (!res.ok) throw Object.assign(new Error(errorMessageFrom(json as unknown as Record<string, unknown>, res.status)), { status: res.status });
  return json;
}

// Multipart POST of several files under one field name (Community Events
// gallery bulk upload). Same 401→refresh→retry as uploadFile.
async function uploadFiles<T>(path: string, files: File[], fieldName: string): Promise<ApiResponse<T>> {
  const form = new FormData();
  files.forEach((f) => form.append(fieldName, f));
  const send = (token: string | null) => fetch(`${BASE}${path}`, {
    method:  'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body:    form,
  });
  let res = await send(getAccessToken());
  if (res.status === 401) {
    res = await send(await ensureFreshAccessToken());
  }
  const json = await res.json() as ApiResponse<T>;
  if (!res.ok) throw Object.assign(new Error(errorMessageFrom(json as unknown as Record<string, unknown>, res.status)), { status: res.status });
  return json;
}

// Multipart POST with a file plus arbitrary text fields (e.g. withdrawal
// "Mark as Paid" — screenshot + transaction reference + payment date).
async function uploadForm<T>(path: string, form: FormData): Promise<ApiResponse<T>> {
  const send = (token: string | null) => fetch(`${BASE}${path}`, {
    method:  'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body:    form,
  });
  let res = await send(getAccessToken());
  if (res.status === 401) {
    res = await send(await ensureFreshAccessToken());
  }
  const json = await res.json() as ApiResponse<T>;
  if (!res.ok) throw Object.assign(new Error(errorMessageFrom(json as unknown as Record<string, unknown>, res.status)), { status: res.status });
  return json;
}

// ── API surface ────────────────────────────────────────────────────────────────

/** Trimmed shapes for the landing-page marketplace preview sections — the
 *  public endpoints return more, these are only the fields the cards use. */
export interface PublicCreatorLite {
  id: string;
  username: string | null;
  fullName: string | null;
  avatarUrl: string | null;
  bio?: string | null;
  location: string | null;
  categories: string[];
  isVerified: boolean;
  socialAccounts: { platform: string; followers: number }[];
}
export interface PublicBusinessLite {
  id: string;
  slug: string | null;
  businessName: string | null;
  logoUrl: string | null;
  categories: string[];
  city: string | null;
  district: string | null;
  isVerified: boolean;
}

export const api = {
  // Public — signed unsubscribe links from promotional bulk emails.
  communications: {
    unsubscribe: (body: { u: string; c: 'email' | 'sms'; t: string; resubscribe?: boolean }) =>
      request<{ channel: BulkChannel; subscribed: boolean }>('POST', '/api/communications/unsubscribe', body),
  },
  auth: {
    login: (email: string, password: string) =>
      request<{ accessToken: string; refreshToken: string; user: Omit<StoredUser, 'name'> & { role: string } }>(
        'POST', '/api/auth/login', { email, password }
      ),
    logout: () => request<null>('POST', '/api/auth/logout', { refreshToken: getRefreshToken() ?? undefined }),
  },

  notifications: {
    list: (params?: { page?: number; limit?: number }) =>
      request<ApiNotification[]>('GET', '/api/notifications', undefined,
        params as Record<string, string | number | undefined>),

    badge: () =>
      request<{ count: number }>('GET', '/api/notifications/badge'),

    markRead: (id: string) =>
      request<unknown>('PATCH', `/api/notifications/${id}/read`),

    markAllRead: () =>
      request<unknown>('PATCH', '/api/notifications/read-all'),
  },

  admin: {
    stats: () =>
      request<ApiStats>('GET', '/api/admin/stats'),

    users: (params?: { page?: number; limit?: number; role?: string; search?: string }) =>
      request<ApiUser[]>('GET', '/api/admin/users', undefined,
        params as Record<string, string | number | undefined>),

    creators: (params?: { page?: number; limit?: number; search?: string }) =>
      request<ApiCreator[]>('GET', '/api/admin/creators', undefined,
        params as Record<string, string | number | undefined>),

    businesses: (params?: { page?: number; limit?: number; search?: string }) =>
      request<ApiBusiness[]>('GET', '/api/admin/businesses', undefined,
        params as Record<string, string | number | undefined>),

    campaigns: (params?: { page?: number; limit?: number; status?: string; search?: string }) =>
      request<ApiCampaign[]>('GET', '/api/admin/campaigns', undefined,
        params as Record<string, string | number | undefined>),

    auditLogs: (params?: { page?: number; limit?: number; userId?: string; action?: string; from?: string; to?: string }) =>
      request<ApiAuditLog[]>('GET', '/api/admin/audit-logs', undefined,
        params as Record<string, string | number | undefined>),

    activityLogs: (params?: { page?: number; limit?: number; userId?: string; action?: string; from?: string; to?: string }) =>
      request<ApiActivityLog[]>('GET', '/api/admin/activity-logs', undefined,
        params as Record<string, string | number | undefined>),

    moderation: {
      stats: () => request<ApiModerationStats>('GET', '/api/admin/moderation/stats'),
      moderators: () => request<Array<{ id: string; email: string }>>('GET', '/api/admin/moderation/moderators'),
      reports: (params: Record<string, string | number | undefined>) =>
        request<{ items: ApiModerationReportRow[]; pagination: ModPagination }>('GET', '/api/admin/moderation/reports', undefined, params),
      report: (id: string) => request<ApiModerationReportDetail>('GET', `/api/admin/moderation/reports/${id}`),
      assign: (id: string, assigneeId?: string | null) =>
        request<ApiModerationReportDetail>('POST', `/api/admin/moderation/reports/${id}/assign`, assigneeId === undefined ? {} : { assigneeId }),
      startReview: (id: string) => request<ApiModerationReportDetail>('POST', `/api/admin/moderation/reports/${id}/start-review`, {}),
      verify: (id: string, decision: Exclude<ModVerification, 'UNVERIFIED'>, note: string) =>
        request<ApiModerationReportDetail>('POST', `/api/admin/moderation/reports/${id}/verify`, { decision, note }),
      action: (id: string, body: { action: ModActionType; reason: string; notes?: string; durationDays?: number; interim?: boolean; confirm?: boolean }) =>
        request<ApiModerationReportDetail>('POST', `/api/admin/moderation/reports/${id}/actions`, body),
      dismiss: (id: string, note: string) => request<ApiModerationReportDetail>('POST', `/api/admin/moderation/reports/${id}/dismiss`, { note }),
      resolve: (id: string, note: string | undefined, notifyReporter: boolean) =>
        request<ApiModerationReportDetail>('POST', `/api/admin/moderation/reports/${id}/resolve`, { note, notifyReporter }),
      events: (params: Record<string, string | number | undefined>) =>
        request<{ items: ApiModerationEvent[]; pagination: ModPagination }>('GET', '/api/admin/moderation/events', undefined, params),
      reviewEvent: (id: string, note?: string) => request<unknown>('POST', `/api/admin/moderation/events/${id}/review`, { note }),
    },

    bulkMessaging: {
      options: () => request<BulkOptions>('GET', '/api/admin/bulk-messaging/options'),
      searchRecipients: (body: { type: BulkAudienceType | 'ALL'; filters: BulkFilters; page: number; limit: number; sort?: string; audience?: BulkAudience }) =>
        request<{ items: BulkRecipientRow[]; pagination: ModPagination }>('POST', '/api/admin/bulk-messaging/recipients/search', body),
      audienceSummary: (audience: BulkAudience) =>
        request<{ total: number; creators: number; businesses: number }>('POST', '/api/admin/bulk-messaging/audience/summary', { audience }),
      validate: (body: { channel: BulkChannel; purpose: BulkPurpose; audience: BulkAudience; content?: string; exclusionsPage?: number; exclusionReason?: string }) =>
        request<BulkValidation>('POST', '/api/admin/bulk-messaging/validate', body),
      preview: (body: { purpose: BulkPurpose; subject: string; content: string }) =>
        request<{ subject: string; html: string; sampleName: string }>('POST', '/api/admin/bulk-messaging/preview', body),
      test: (body: BulkCompose & { to?: string }) =>
        request<{ to: string; provider: string; messageId: string | null; segments?: number }>('POST', '/api/admin/bulk-messaging/test', body),
      saveDraft: (body: BulkCompose & { id?: string; audience: BulkAudience }) =>
        request<BulkCampaignRow>('POST', '/api/admin/bulk-messaging/drafts', body),
      deleteDraft: (id: string) => request<null>('DELETE', `/api/admin/bulk-messaging/drafts/${id}`),
      confirm: (body: BulkCompose & { idempotencyKey: string; audience: BulkAudience; draftId?: string; scheduledAt?: string | null }) =>
        request<{ campaign: BulkCampaignRow; duplicate: boolean }>('POST', '/api/admin/bulk-messaging/campaigns', body),
      campaigns: (params: Record<string, string | number | undefined>) =>
        request<{ items: BulkCampaignRow[]; pagination: ModPagination }>('GET', '/api/admin/bulk-messaging/campaigns', undefined, params),
      campaign: (id: string) => request<BulkCampaignDetail>('GET', `/api/admin/bulk-messaging/campaigns/${id}`),
      recipients: (id: string, params: Record<string, string | number | undefined>) =>
        request<{ items: BulkDeliveryRow[]; pagination: ModPagination }>('GET', `/api/admin/bulk-messaging/campaigns/${id}/recipients`, undefined, params),
      pause: (id: string) => request<BulkCampaignDetail>('POST', `/api/admin/bulk-messaging/campaigns/${id}/pause`, {}),
      resume: (id: string) => request<BulkCampaignDetail>('POST', `/api/admin/bulk-messaging/campaigns/${id}/resume`, {}),
      cancel: (id: string) => request<BulkCampaignDetail>('POST', `/api/admin/bulk-messaging/campaigns/${id}/cancel`, {}),
      retryFailed: (id: string) => request<{ requeued: number; skipped: number }>('POST', `/api/admin/bulk-messaging/campaigns/${id}/retry-failed`, {}),
      ops: () => request<BulkOps>('GET', '/api/admin/bulk-messaging/ops'),
    },

    competitions: (params: { status?: string; flagged?: 'true'; review?: 'pending'; q?: string; page?: number }) =>
      request<{ items: ApiCompetitionAdminRow[]; pagination: { total: number; page: number; limit: number; totalPages: number } }>('GET', '/api/admin/competitions', undefined, params),
    competition: (id: string) => request<ApiCompetitionAdminDetail>('GET', `/api/admin/competitions/${id}`),
    approveCompetition: (id: string) => request<ApiCompetitionAdminDetail>('POST', `/api/admin/competitions/${id}/review/approve`),
    requestCompetitionChanges: (id: string, feedback: string) =>
      request<ApiCompetitionAdminDetail>('POST', `/api/admin/competitions/${id}/review/request-changes`, { feedback }),
    rejectCompetition: (id: string, feedback: string, allowResubmission: boolean) =>
      request<ApiCompetitionAdminDetail>('POST', `/api/admin/competitions/${id}/review/reject`, { feedback, allowResubmission }),
    approveCompetitionChanges: (id: string) => request<ApiCompetitionAdminDetail>('POST', `/api/admin/competitions/${id}/review/changes/approve`),
    rejectCompetitionChanges: (id: string, feedback: string) =>
      request<ApiCompetitionAdminDetail>('POST', `/api/admin/competitions/${id}/review/changes/reject`, { feedback }),
    flagCompetition: (id: string, flag: ApiCompetitionAdminRow['moderationFlag'], note: string) =>
      request<ApiCompetitionAdminDetail>('POST', `/api/admin/competitions/${id}/moderation/flag`, { flag, note }),
    suspendCompetition: (id: string, reason: string) =>
      request<ApiCompetitionAdminDetail>('POST', `/api/admin/competitions/${id}/moderation/suspend`, { reason }),
    unsuspendCompetition: (id: string, reason: string) =>
      request<ApiCompetitionAdminDetail>('POST', `/api/admin/competitions/${id}/moderation/unsuspend`, { reason }),
    competitionEvidence: (id: string, stageId: string, reason: string) =>
      request<ApiCompetitionEvidence>('POST', `/api/admin/competitions/${id}/moderation/stages/${stageId}/submissions`, { reason }),

    meetups: () => request<ApiMeetupAdmin[]>('GET', '/api/admin/meetups'),

    meetup: (id: string) => request<ApiMeetupAdmin>('GET', `/api/admin/meetups/${id}`),

    createMeetup: (data: Partial<ApiMeetup>) => request<ApiMeetup>('POST', '/api/admin/meetups', data),

    updateMeetup: (id: string, data: Partial<ApiMeetup>) =>
      request<ApiMeetup>('PATCH', `/api/admin/meetups/${id}`, data),

    meetupRegistrations: (meetupId: string, params?: { status?: string; search?: string }) =>
      request<ApiMeetupRegistration[]>('GET', `/api/admin/meetups/${meetupId}/registrations`, undefined,
        params as Record<string, string | number | undefined>),

    acceptMeetupRegistration: (meetupId: string, registrationId: string) =>
      request<ApiMeetupRegistration>('PATCH', `/api/admin/meetups/${meetupId}/registrations/${registrationId}/accept`),

    rejectMeetupRegistration: (meetupId: string, registrationId: string) =>
      request<ApiMeetupRegistration>('PATCH', `/api/admin/meetups/${meetupId}/registrations/${registrationId}/reject`),

    checkInMeetupRegistration: (meetupId: string, registrationId: string) =>
      request<ApiMeetupRegistration>('PATCH', `/api/admin/meetups/${meetupId}/registrations/${registrationId}/check-in`),

    undoCheckInMeetupRegistration: (meetupId: string, registrationId: string) =>
      request<ApiMeetupRegistration>('PATCH', `/api/admin/meetups/${meetupId}/registrations/${registrationId}/undo-check-in`),

    campaignDetail: (id: string) =>
      request<ApiCampaignDetail>('GET', `/api/admin/campaigns/${id}`),

    // Admin edits aren't subject to the "locked after proposals" restriction that
    // applies to a business editing their own event — the backend route intentionally
    // bypasses both the ownership check and the field lock.
    updateCampaign: (id: string, data: Partial<ApiCampaignDetail>) =>
      request<ApiCampaignDetail>('PUT', `/api/admin/campaigns/${id}`, data),

    verifyUser: (id: string, verified: boolean) =>
      request<ApiUser>('PATCH', `/api/admin/users/${id}/verify`, { verified }),

    suspendUser: (id: string, isActive: boolean) =>
      request<{ id: string; email: string; isActive: boolean }>('PATCH', `/api/admin/users/${id}/suspend`, { isActive }),

    deleteUser: (id: string) =>
      request<null>('DELETE', `/api/admin/users/${id}`),

    updateCampaignStatus: (id: string, status: string) =>
      request<ApiCampaign>('PATCH', `/api/admin/campaigns/${id}/status`, { status }),

    approveCampaign: (id: string) =>
      request<ApiCampaign>('POST', `/api/admin/campaigns/${id}/approve`),

    rejectCampaign: (id: string, reason: string, allowResubmission = true) =>
      request<ApiCampaign>('POST', `/api/admin/campaigns/${id}/reject`, { reason, allowResubmission }),

    requestCampaignChanges: (id: string, feedback: string) =>
      request<ApiCampaign>('POST', `/api/admin/campaigns/${id}/request-changes`, { feedback }),

    campaignReviewHistory: (id: string) =>
      request<ApiCampaignReview[]>('GET', `/api/admin/campaigns/${id}/review-history`),

    campaignReviewCounts: () =>
      request<Record<'PENDING_APPROVAL' | 'CHANGES_REQUESTED' | 'REJECTED' | 'ACTIVE', number>>('GET', '/api/admin/campaigns/review-counts'),

    // Soft delete — the event row is kept (audit trail) but every proposal/
    // requirement/invitation tied to it is force-deleted regardless of
    // status. See backend AdminService.deleteCampaign.
    deleteCampaign: (id: string) =>
      request<ApiCampaign>('DELETE', `/api/admin/campaigns/${id}`),

    getSettings: () =>
      request<PlatformSettings>('GET', '/api/admin/settings'),

    updateSettings: (settings: PlatformSettings) =>
      request<PlatformSettings>('PUT', '/api/admin/settings', settings),

    conversationStats: () =>
      request<ConversationStats>('GET', '/api/admin/conversations/stats'),

    conversations: (params?: { page?: number; limit?: number; status?: string; search?: string }) =>
      request<ApiConversationAdmin[]>('GET', '/api/admin/conversations', undefined,
        params as Record<string, string | number | undefined>),

    deleteConversation: (id: string) =>
      request<null>('DELETE', `/api/admin/conversations/${id}`),

    verifyCreator: (id: string, verified: boolean) =>
      request<{ id: string; fullName: string | null; isVerified: boolean }>('PATCH', `/api/admin/creators/${id}/verify`, { verified }),

    setCreatorDocumentStatus: (id: string, doc: 'citizenship' | 'pan' | 'companyReg', approved: boolean) =>
      request<{ id: string; citizenshipStatus?: string; panDocStatus?: string; companyRegDocStatus?: string }>('PATCH', `/api/admin/creators/${id}/documents/${doc}`, { approved }),

    referrals: (status?: string) =>
      request<ApiReferral[]>('GET', '/api/admin/referrals', undefined, status ? { status } : undefined),

    releaseReferral: (id: string) =>
      request<ApiReferral>('PATCH', `/api/admin/referrals/${id}/release`),

    /** Admin "Log in as": a 1-hour access token for the business's own account. */
    /** Admin "Log in as": a 1-hour access token for the creator's own account. */
    impersonateCreator: (id: string) =>
      request<{ accessToken: string; expiresAt: string; role: 'CREATOR'; displayName: string | null; user: unknown }>('POST', `/api/admin/creators/${id}/impersonate`),

    impersonateBusiness: (id: string) =>
      request<{ accessToken: string; expiresAt: string; businessName: string | null; user: unknown }>('POST', `/api/admin/businesses/${id}/impersonate`),

    setBusinessActive: (id: string, isActive: boolean) =>
      request<{ id: string; businessName: string | null; isActive: boolean }>('PATCH', `/api/admin/businesses/${id}/active`, { isActive }),

    verifyBusiness: (id: string, verified: boolean) =>
      request<{ id: string; businessName: string | null; isVerified: boolean }>('PATCH', `/api/admin/businesses/${id}/verify`, { verified }),

    setBusinessDocumentStatus: (id: string, doc: 'pan' | 'companyReg' | 'identity', approved: boolean) =>
      request<{ id: string; panDocStatus?: string; companyRegDocStatus?: string; identityDocStatus?: string }>('PATCH', `/api/admin/businesses/${id}/documents/${doc}`, { approved }),

    rejectBusiness: (id: string, reason: string) =>
      request<{ id: string; businessName: string | null; isVerified: boolean }>('PATCH', `/api/admin/businesses/${id}/reject`, { reason }),

    rejectCreator: (id: string, reason: string) =>
      request<{ id: string; fullName: string | null; isVerified: boolean }>('PATCH', `/api/admin/creators/${id}/reject`, { reason }),

    verificationProviders: (params?: { page?: number; limit?: number }) =>
      request<ApiVerificationQueueProvider[]>('GET', '/api/admin/verification/providers', undefined,
        params as Record<string, string | number | undefined>),

    verificationBusinesses: (params?: { page?: number; limit?: number }) =>
      request<ApiVerificationQueueBusiness[]>('GET', '/api/admin/verification/businesses', undefined,
        params as Record<string, string | number | undefined>),

    businessReferrals: (status?: string) =>
      request<ApiBusinessReferral[]>('GET', '/api/admin/business-referrals', undefined, status ? { status } : undefined),

    releaseBusinessReferral: (id: string) =>
      request<ApiBusinessReferral>('PATCH', `/api/admin/business-referrals/${id}/release`),

    payments: (params?: { page?: number; limit?: number; type?: string; search?: string }) =>
      request<ApiPaymentTransaction[]>('GET', '/api/admin/payments', undefined,
        params as Record<string, string | number | undefined>),

    withdrawals: (params?: { page?: number; limit?: number; status?: string; search?: string }) =>
      request<ApiWithdrawalList>('GET', '/api/admin/withdrawals', undefined,
        params as Record<string, string | number | undefined>),

    withdrawal: (id: string) =>
      request<ApiAdminWithdrawalDetail>('GET', `/api/admin/withdrawals/${id}`),

    processWithdrawal: (id: string) =>
      request<ApiAdminWithdrawalDetail>('POST', `/api/admin/withdrawals/${id}/process`),

    rejectWithdrawal: (id: string, reason: string) =>
      request<ApiAdminWithdrawalDetail>('POST', `/api/admin/withdrawals/${id}/reject`, { reason }),

    markWithdrawalPaid: (id: string, fields: { transactionReference: string; paymentDate: string; adminNotes?: string }, screenshot: File) => {
      const form = new FormData();
      form.append('screenshot', screenshot);
      form.append('transactionReference', fields.transactionReference);
      form.append('paymentDate', fields.paymentDate);
      if (fields.adminNotes) form.append('adminNotes', fields.adminNotes);
      return uploadForm<ApiAdminWithdrawalDetail>(`/api/admin/withdrawals/${id}/mark-paid`, form);
    },

    refunds: (params?: { page?: number; limit?: number; status?: string; search?: string; reasonCode?: string; paymentMethod?: string; from?: string; to?: string; sort?: 'createdAt' | 'amount'; order?: 'asc' | 'desc' }) =>
      request<ApiRefundList>('GET', '/api/admin/refunds', undefined, params as Record<string, string | number | undefined>),
    refund: (id: string) =>
      request<ApiAdminRefundDetail>('GET', `/api/admin/refunds/${id}`),
    setRefundRecipient: (id: string, body: { recipientName: string; recipientMethod: RefundTransferMethod; account: Record<string, string>; verified: true }) =>
      request<ApiAdminRefundDetail>('POST', `/api/admin/refunds/${id}/recipient`, body),
    approveRefund: (id: string, body: { note?: string; amount?: number }) =>
      request<ApiAdminRefundDetail>('POST', `/api/admin/refunds/${id}/approve`, body),
    rejectRefund: (id: string, reason: string) =>
      request<ApiAdminRefundDetail>('POST', `/api/admin/refunds/${id}/reject`, { reason }),
    processRefund: (id: string, note?: string) =>
      request<ApiAdminRefundDetail>('POST', `/api/admin/refunds/${id}/process`, { note }),
    failRefund: (id: string, reason: string) =>
      request<ApiAdminRefundDetail>('POST', `/api/admin/refunds/${id}/fail`, { reason }),
    completeRefund: (id: string, fields: { transferMethod: RefundTransferMethod; amount: number; transferredAt: string; transferReference: string; adminNotes?: string }, proof: File | null) => {
      const form = new FormData();
      form.append('transferMethod', fields.transferMethod);
      form.append('amount', String(fields.amount));
      form.append('currency', 'NPR');
      form.append('transferredAt', fields.transferredAt);
      form.append('transferReference', fields.transferReference);
      if (fields.adminNotes) form.append('adminNotes', fields.adminNotes);
      if (proof) form.append('proof', proof);
      return uploadForm<ApiAdminRefundDetail>(`/api/admin/refunds/${id}/complete`, form);
    },
    grantExceptionalExtension: (applicationId: string, body: { newDeadline: string; reason: string; businessConsent: true }) =>
      request<unknown>('POST', `/api/admin/deadlines/deliverables/${applicationId}/exceptional-extension`, body),
    proposals: (params: { filter?: ProposalFilter; search?: string; sort?: 'submittedAt' | 'deadline' | 'createdAt'; order?: 'asc' | 'desc'; page?: number; limit?: number }) =>
      request<ApiAdminProposalList>('GET', '/api/admin/deadlines/proposals', undefined, params as Record<string, string | number | undefined>),
    reopenApplications: (campaignId: string, body: { applicationDeadline: string; reason: string }) =>
      request<{ applicationDeadline: string; invitationsRestored: number }>('POST', `/api/admin/deadlines/campaigns/${campaignId}/reopen-applications`, body),

    disputes: (params?: { page?: number; limit?: number; status?: string }) =>
      request<ApiAdminDispute[]>('GET', '/api/admin/disputes', undefined,
        params as Record<string, string | number | undefined>),

    // Business paid Kolab outside the app (bank deposit / eSewa wallet) — marks
    // this creator's slot funded, same as an in-app payment.
    recordOfflinePayment: (applicationId: string, method: 'bank_transfer' | 'esewa_wallet') =>
      request<{ success: true }>('POST', `/api/admin/applications/${applicationId}/record-payment`, { method }),

    resolveDispute: (id: string, body: { outcome: DisputeResolution; note: string; creatorAmount?: number; businessAmount?: number }) =>
      request<ApiAdminDispute>('POST', `/api/admin/disputes/${id}/resolve`, body),

    analytics: (userId: string, range?: AnalyticsRange) =>
      request<ApiUserAnalytics>('GET', `/api/admin/analytics/${userId}`, undefined, range ? { range } : undefined),

    categories: () =>
      request<ApiCategory[]>('GET', '/api/admin/categories'),

    createCategory: (data: { icon: string; iconBg: string; color: string; name: string; key: string; scope: string; status: string; group?: string }) =>
      request<ApiCategory>('POST', '/api/admin/categories', data),

    updateCategory: (id: string, data: { icon: string; iconBg: string; color: string; name: string; key: string; scope: string; status: string; group?: string }) =>
      request<ApiCategory>('PUT', `/api/admin/categories/${id}`, data),

    toggleCategoryStatus: (id: string, status: string) =>
      request<ApiCategory>('PATCH', `/api/admin/categories/${id}/status`, { status }),

    deleteCategory: (id: string) =>
      request<null>('DELETE', `/api/admin/categories/${id}`),

    platforms: () =>
      request<ApiPlatform[]>('GET', '/api/admin/platforms'),

    createPlatform: (data: { icon: string; iconBg: string; color: string; name: string; key: string; status: string }) =>
      request<ApiPlatform>('POST', '/api/admin/platforms', data),

    updatePlatform: (id: string, data: { icon: string; iconBg: string; color: string; name: string; key: string; status: string }) =>
      request<ApiPlatform>('PUT', `/api/admin/platforms/${id}`, data),

    togglePlatformStatus: (id: string, status: string) =>
      request<ApiPlatform>('PATCH', `/api/admin/platforms/${id}/status`, { status }),

    deletePlatform: (id: string) =>
      request<null>('DELETE', `/api/admin/platforms/${id}`),

    paymentMethods: () =>
      request<ApiPaymentMethod[]>('GET', '/api/admin/payment-methods'),

    createPaymentMethod: (data: { key: string; name: string; iconUrl?: string | null; color: string; order: number; status: string }) =>
      request<ApiPaymentMethod>('POST', '/api/admin/payment-methods', data),

    updatePaymentMethod: (id: string, data: { key: string; name: string; iconUrl?: string | null; color: string; order: number; status: string }) =>
      request<ApiPaymentMethod>('PUT', `/api/admin/payment-methods/${id}`, data),

    togglePaymentMethodStatus: (id: string, status: string) =>
      request<ApiPaymentMethod>('PATCH', `/api/admin/payment-methods/${id}/status`, { status }),

    deletePaymentMethod: (id: string) =>
      request<null>('DELETE', `/api/admin/payment-methods/${id}`),

    uploadPaymentMethodIcon: (file: File) =>
      uploadFile<{ iconUrl: string }>('/api/admin/payment-methods/icon', file, 'icon'),

    successStories: () =>
      request<ApiSuccessStory[]>('GET', '/api/admin/success-stories'),

    createSuccessStory: (data: { name: string; role: string; quote: string; photoUrl?: string | null; order: number; status: string }) =>
      request<ApiSuccessStory>('POST', '/api/admin/success-stories', data),

    updateSuccessStory: (id: string, data: { name: string; role: string; quote: string; photoUrl?: string | null; order: number; status: string }) =>
      request<ApiSuccessStory>('PUT', `/api/admin/success-stories/${id}`, data),

    toggleSuccessStoryStatus: (id: string, status: string) =>
      request<ApiSuccessStory>('PATCH', `/api/admin/success-stories/${id}/status`, { status }),

    deleteSuccessStory: (id: string) =>
      request<null>('DELETE', `/api/admin/success-stories/${id}`),

    uploadSuccessStoryPhoto: (file: File) =>
      uploadFile<{ photoUrl: string }>('/api/admin/success-stories/photo', file, 'photo'),

    partners: () =>
      request<ApiPartner[]>('GET', '/api/admin/partners'),

    createPartner: (data: PartnerInput) =>
      request<ApiPartner>('POST', '/api/admin/partners', data),

    updatePartner: (id: string, data: PartnerInput) =>
      request<ApiPartner>('PUT', `/api/admin/partners/${id}`, data),

    setPartnerStatus: (id: string, status: ApiPartner['status']) =>
      request<ApiPartner>('PATCH', `/api/admin/partners/${id}/status`, { status }),

    deletePartner: (id: string) =>
      request<null>('DELETE', `/api/admin/partners/${id}`),

    uploadPartnerLogo: (file: File) =>
      uploadFile<{ logoUrl: string }>('/api/admin/partners/logo', file, 'logo'),

    siteModal: () =>
      request<SiteModalConfig>('GET', '/api/admin/site-modal'),

    saveSiteModal: (body: { enabled: boolean; title: string; body: string }) =>
      request<SiteModalConfig>('PUT', '/api/admin/site-modal', body),

    uploadSiteModalImage: (file: File) =>
      uploadFile<{ url: string }>('/api/admin/site-modal/image', file, 'image'),

    communityEvents: () =>
      request<CommunityEventListRow[]>('GET', '/api/admin/community-events'),

    communityEvent: (id: string) =>
      request<CommunityEventAdmin>('GET', `/api/admin/community-events/${id}`),

    createCommunityEvent: (data: CommunityEventInput) =>
      request<CommunityEventAdmin>('POST', '/api/admin/community-events', data),

    updateCommunityEvent: (id: string, data: CommunityEventInput) =>
      request<CommunityEventAdmin>('PUT', `/api/admin/community-events/${id}`, data),

    setCommunityEventPublished: (id: string, published: boolean) =>
      request<CommunityEventAdmin>('PATCH', `/api/admin/community-events/${id}/publish`, { published }),

    deleteCommunityEvent: (id: string) =>
      request<null>('DELETE', `/api/admin/community-events/${id}`),

    uploadCommunityEventImages: (files: File[], kind: CommunityEventUploadKind) =>
      uploadFiles<{ urls: string[] }>(`/api/admin/community-events/images?kind=${kind}`, files, 'images'),
  },

  help: {
    listAll: () =>
      request<HelpArticle[]>('GET', '/api/help/all'),

    create: (data: { question: string; answer: string; category: string; order: number; published: boolean }) =>
      request<HelpArticle>('POST', '/api/help', data),

    update: (id: string, data: Partial<{ question: string; answer: string; category: string; order: number; published: boolean }>) =>
      request<HelpArticle>('PUT', `/api/help/${id}`, data),

    delete: (id: string) =>
      request<null>('DELETE', `/api/help/${id}`),

    togglePublish: (id: string, published: boolean) =>
      request<HelpArticle>('PATCH', `/api/help/${id}/publish`, { published }),
  },

  faq: {
    listAll: () =>
      request<HelpArticle[]>('GET', '/api/faq/all'),

    create: (data: { question: string; answer: string; category: string; order: number; published: boolean }) =>
      request<HelpArticle>('POST', '/api/faq', data),

    update: (id: string, data: Partial<{ question: string; answer: string; category: string; order: number; published: boolean }>) =>
      request<HelpArticle>('PUT', `/api/faq/${id}`, data),

    delete: (id: string) =>
      request<null>('DELETE', `/api/faq/${id}`),

    togglePublish: (id: string, published: boolean) =>
      request<HelpArticle>('PATCH', `/api/faq/${id}/publish`, { published }),
  },

  support: {
    listContacts: (params?: { page?: number; limit?: number; status?: string; guestOnly?: boolean }) =>
      request<unknown[]>('GET', '/api/support/contacts', undefined, params as Record<string, string | number | undefined>),

    listReports: (params?: { page?: number; limit?: number; status?: string }) =>
      request<unknown[]>('GET', '/api/support/reports', undefined, params as Record<string, string | number | undefined>),

    updateContactStatus: (id: string, status: string) =>
      request<unknown>('PATCH', `/api/support/contacts/${id}/status`, { status }),

    updateReportStatus: (id: string, status: string) =>
      request<unknown>('PATCH', `/api/support/reports/${id}/status`, { status }),

    submitPublicContact: (data: { name: string; email: string; topic: string; message: string }) =>
      request<unknown>('POST', '/api/support/contact-public', data),
  },

  contractTemplate: {
    get: () =>
      request<ContractTemplate>('GET', '/api/contracts/admin/template'),

    update: (data: { title?: string; body?: string }) =>
      request<ContractTemplate>('PUT', '/api/contracts/admin/template', data),
  },

  legal: {
    listAll: (type?: string) =>
      request<LegalSection[]>('GET', '/api/legal', undefined, type ? { type } : undefined),

    create: (data: { type: string; title: string; body: string; icon?: string | null; order?: number; published?: boolean }) =>
      request<LegalSection>('POST', '/api/legal', data),

    update: (id: string, data: Partial<{ title: string; body: string; icon?: string | null; order: number; published: boolean }>) =>
      request<LegalSection>('PUT', `/api/legal/${id}`, data),

    delete: (id: string) =>
      request<null>('DELETE', `/api/legal/${id}`),

    togglePublish: (id: string, published: boolean) =>
      request<LegalSection>('PATCH', `/api/legal/${id}/publish`, { published }),
  },

  public: {
    landingStats: () =>
      request<LandingStats>('GET', '/api/public/landing-stats'),
    comingSoon: () =>
      request<{ ios: boolean; android: boolean; comingSoon: boolean }>('GET', '/api/public/coming-soon'),
    platformFlags: () =>
      request<PlatformFlags>('GET', '/api/public/platform-flags'),
    siteInfo: () =>
      request<SiteInfo>('GET', '/api/public/site-info'),
    siteModal: () =>
      request<PublicSiteModal | null>('GET', '/api/public/site-modal'),
    legalDoc: (slug: 'privacy-policy' | 'terms' | 'guidelines') =>
      request<{ sections: LegalSection[]; lastUpdated: string | null }>('GET', `/api/legal/${slug}`),
    faqs: () =>
      request<HelpArticle[]>('GET', '/api/faq'),
    successStories: () =>
      request<Pick<ApiSuccessStory, 'id' | 'name' | 'role' | 'quote' | 'photoUrl'>[]>('GET', '/api/success-stories'),
    partners: () =>
      request<Pick<ApiPartner, 'id' | 'name' | 'logoUrl' | 'websiteUrl'>[]>('GET', '/api/partners'),
    creators: (limit = 12) =>
      request<{ creators: PublicCreatorLite[]; total: number }>(
        'GET', '/api/public/creators', undefined, { limit, sort: 'followers' },
      ),
    // Filtered public list for the SEO city/industry/platform pages
    // (FeaturedCreators). Same endpoint; only public, active profiles.
    creatorsFiltered: (filters: { location?: string; categories?: string[]; platforms?: string[]; limit?: number }) =>
      request<{ creators: PublicCreatorLite[]; total: number }>(
        'GET', '/api/public/creators', undefined, {
          limit: filters.limit ?? 20,
          sort: 'followers',
          location: filters.location,
          categories: filters.categories?.join(','),
          platforms: filters.platforms?.join(','),
        },
      ),
    businesses: (limit = 12) =>
      request<{ businesses: PublicBusinessLite[]; total: number }>(
        'GET', '/api/public/businesses', undefined, { limit },
      ),
  },

  visitorChat: {
    list: (params?: { status?: 'OPEN' | 'CLOSED'; page?: number; limit?: number }) =>
      request<VisitorChat[]>('GET', '/api/admin/visitor-chats', undefined, params as Record<string, string | number | undefined>),

    getMessages: (chatId: string) =>
      request<VisitorMessage[]>('GET', `/api/admin/visitor-chats/${chatId}/messages`),

    sendMessage: (chatId: string, content: string) =>
      request<VisitorMessage>('POST', `/api/admin/visitor-chats/${chatId}/messages`, { content }),

    markSeen: (chatId: string) =>
      request<VisitorChat>('PUT', `/api/admin/visitor-chats/${chatId}/seen`),

    updateStatus: (chatId: string, status: 'OPEN' | 'CLOSED') =>
      request<VisitorChat>('PATCH', `/api/admin/visitor-chats/${chatId}/status`, { status }),
  },
};
