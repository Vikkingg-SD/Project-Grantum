/** Workspace, multi-slot drafting, verifiable match, and co-work role contracts. */
export type ProjectKind = 'grant' | 'startup' | 'rd' | 'social' | 'invention' | 'other';
export type OutputKind = 'application' | 'pitch-deck' | 'document';
export type CoWorkRole = 'owner' | 'editor' | 'reviewer' | 'viewer';
export type CoWorkAction = 'view' | 'edit' | 'review' | 'submit' | 'manage-project';

export interface EvidenceReference {
  id: string;
  url: string;
  title: string;
  retrievedAt: string;
  excerpt?: string;
}

export interface ProfileRevision {
  readonly id: string;
  readonly projectId: string;
  readonly parentRevisionId: string | null;
  readonly authorId: string;
  readonly createdAt: string;
  readonly summary: string;
  readonly fields: Readonly<Record<string, string>>;
}

export interface ProjectProfile {
  id: string;
  name: string;
  kind: ProjectKind;
  currentRevisionId: string;
  archivedAt: string | null;
}

/** Completion and matching are independent assessments, never checklist counts. */
export type WorkspaceAssessment =
  | { status: 'unavailable' | 'pending'; reason: string }
  | {
      status: 'ready';
      purpose: 'profile-completion' | 'grant-match';
      score: number;
      profileRevisionId: string;
      applicationRevisionId?: string;
      generatedAt: string;
      reasons: string[];
      unknowns: string[];
      sources: EvidenceReference[];
    }
  | { status: 'error'; message: string };

export interface TemplateRequirement {
  id: string;
  title: string;
  origin: 'template' | 'user' | 'ai-suggestion';
  sourceIds: string[];
  accepted: boolean;
}

export interface WorkTemplate {
  id: string;
  version: string;
  projectKind: ProjectKind;
  outputs: OutputKind[];
  requirements: TemplateRequirement[];
  trackSummary?: { text: string; sources: EvidenceReference[] };
}

export interface ApplicationArtifact {
  id: string;
  kind: OutputKind;
  title: string;
  revisionId: string;
}

/** A stable application ID identifies one draft attempt. */
export interface ApplicationBundle {
  id: string;
  projectId: string;
  grantId: string;
  fundingRoundId: string | null;
  profileRevisionId: string;
  template: { id: string; version: string };
  status: 'drafting' | 'review' | 'ready' | 'submitted' | 'archived';
  artifacts: ApplicationArtifact[];
  updatedAt: string;
  submittedSnapshot: {
    readonly profileRevisionId: string;
    readonly artifactRevisionIds: readonly string[];
    readonly submittedAt: string;
    readonly receiptReference: string | null;
  } | null;
  backendStatus?: 'drafting' | 'review' | 'ready' | 'submitted' | 'awarded' | 'declined';
  decisionReference?: string | null;
  funderRequirements?: string[];
  missingFunderRequirements?: string[];
  completionPct?: number;
  workingOutlineCompletionPct?: number;
  budgetHealthy?: boolean;
  budgetIssue?: string | null;
  auditScore?: number | null;
  auditPassed?: boolean;
}

export interface PitchSlide {
  id: string;
  title: string;
  bulletPoints: string;
}

export interface RequirementMapping {
  id: string;
  requirement: string;
  sourceUrl: string;
  sectionId: string;
  evidenceUrl: string;
  owner: string;
  reviewStatus: 'drafting' | 'in-review' | 'approved';
}

export type ProfileChecklistStatus = 'needs-detail' | 'review-required' | 'audited';
export type ProfileAuditStatus = 'not-audited' | 'stale' | 'audited' | 'action-required';

export interface ReadinessChecklistItem {
  key: string;
  label: string;
  filled: boolean;
  status: ProfileChecklistStatus;
  impact: 'high' | 'medium';
  guidance: string;
  charCount: number;
  minChars: number;
  detailReason: string;
}

export interface ProfileReadinessReport {
  score: number;
  auditedScore: number;
  auditStatus: ProfileAuditStatus;
  profileRevisionId: string;
  checklist: ReadinessChecklistItem[];
}

export interface ProjectProfileAuditFieldResult {
  readonly passed: boolean;
  readonly message: string;
}

export interface ProjectProfileAuditRecord {
  readonly projectId: string;
  readonly revisionId: string;
  readonly contentSignature: string;
  readonly fieldFingerprints: Readonly<Record<string, string>>;
  readonly auditedAt: string;
  readonly actor: string;
  readonly score: number;
  readonly passedCount: number;
  readonly totalCount: number;
  readonly allPassed: boolean;
  readonly fieldResults: Readonly<Record<string, ProjectProfileAuditFieldResult>>;
  readonly recommendations: readonly string[];
}

export interface MatchEligibilityItem {
  rule: string;
  status: 'pass' | 'review' | 'unknown';
  detail: string;
}

export type ComparisonAlignmentStatus = 'aligned' | 'review' | 'mismatch' | 'missing';

export interface SectionComparisonItem {
  sectionTitle: string;
  grantLabel: string;
  grantText: string;
  projectLabel: string;
  projectText: string;
  status: ComparisonAlignmentStatus;
}

export interface ProfileComparisonReport {
  score: number;
  computedScore: number | null;
  profileComplete: boolean;
  hardGateFailed?: boolean;
  profileRevisionId: string;
  projectName: string;
  referenceUrl: string | null;
  profileUpdatedAt: string;
  sectionComparisons: SectionComparisonItem[];
  profileFacts: { clause: string; profileFact: string }[];
  missingAreas: { gap: string; targetAction: string }[];
  eligibilityGates: MatchEligibilityItem[];
}

export interface AdminQueueItem {
  id: string;
  category: 'failed-job' | 'stale-catalog' | 'bounty-suggestion';
  title: string;
  detail: string;
  status: 'pending' | 'approved' | 'rejected' | 'retried';
  updatedAt: string;
  actor: string;
  sourceUrl?: string;
  lastCheckedAt?: string;
  failureContext?: string;
}

export interface AdminAuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  targetTitle: string;
}

export interface WorkSlotAuditSummary {
  totalSections: number;
  filledSections: number;
  linkedSections: number;
  unlinkedSections: number;
  totalRequirements: number;
  approvedRequirements: number;
  pendingRequirements: number;
  syncLag: number;
  readyForHandoff: boolean;
}
