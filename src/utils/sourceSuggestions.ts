import { ENV } from '@/config/env';
import {
  BOUNTY_CITY_STATE_BY_REGION,
  BOUNTY_LOCATION_OTHER_NONE,
  BOUNTY_REGION_OPTIONS,
  formatBountyLocation,
  getCityStateOptionsForRegion,
  parseBountyLocation,
} from './bountyLocations';

export {
  BOUNTY_CITY_STATE_BY_REGION,
  BOUNTY_LOCATION_OTHER_NONE,
  BOUNTY_REGION_OPTIONS,
  formatBountyLocation,
  getCityStateOptionsForRegion,
  parseBountyLocation,
};

export const GRANTUM_BOUNTY_EMAIL = 'grantumoff@gmail.com';
export const GRANTUM_FIREBASE_SUPPORT_EMAIL = 'grantumoff@gmail.com';

export type SourceModerationStatus =
  | 'draft'
  | 'submitting'
  | 'pending-review'
  | 'changes-requested'
  | 'accepted'
  | 'declined'
  | 'submission-failed';

export type SourceLinkPriority = 'medium' | 'higher';

export type SourceLinkVerificationStatus =
  'empty' | 'invalid-syntax' | 'unconfirmed-host' | 'format-valid' | 'confirmed';

export interface SourceLinkVerificationResult {
  status: SourceLinkVerificationStatus;
  normalizedUrl?: string;
  redirectedFrom?: string;
  priority: SourceLinkPriority;
  priorityTag: '#medium-priority' | '#higher-priority';
  badgeLabel: string;
  message: string;
}

export interface BountyFormInput {
  title: string;
  url: string;
  region: string;
  regionChoice?: string;
  cityStateChoice?: string;
  locationReasoning?: string;
  linkConfirmed?: boolean;
  prizePool: string;
  mission: string;
  note: string;
}

export type BountyValidationErrors = {
  title: string;
  url: string;
  region: string;
  regionChoice: string;
  cityStateChoice: string;
  locationReasoning: string;
  prizePool: string;
  mission: string;
  note: string;
};

export interface SourceSuggestion {
  id: string;
  title: string;
  url: string;
  note: string;
  createdAt: string;
  region?: string;
  prizePool?: string;
  mission?: string;
  priorityTag?: '#medium-priority' | '#higher-priority';
  linkConfirmed?: boolean;
  submissionId?: string;
  receiptId?: string;
  moderationStatus?: SourceModerationStatus;
  moderationNote?: string;
  updatedAt?: string;
  submittedAt?: string;
  bountyEligible?: boolean;
  rewardGranted?: boolean;
}

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const LABEL_PATTERN = /^[a-z0-9-]+$/i;
const TLD_PATTERN = /^(?:[a-z]{2,24}|xn--[a-z0-9-]{2,59})$/i;
const REDIRECT_PARAM_NAMES = [
  'redirect',
  'url',
  'to',
  'target',
  'next',
  'dest',
  'returnUrl',
  'continue',
] as const;
const SCHEME_PREFIX_PATTERN = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

const RESERVED_TLDS = new Set([
  'invalid',
  'test',
  'localhost',
  'local',
  'internal',
  'onion',
  'arpa',
  'example',
]);

const UNCONFIRMED_DOMAINS = new Set([
  'bullshit.com',
  'whatever.com',
  'fake.com',
  'asdf.com',
  'qwerty.com',
  'test.com',
  'invalid.com',
  'nonexistent.com',
  'placeholder.com',
  'unavailable.org',
  'unreachable.org',
  'deadlink.org',
]);

const MODERATION_STATUSES = new Set<SourceModerationStatus>([
  'draft',
  'submitting',
  'pending-review',
  'changes-requested',
  'accepted',
  'declined',
  'submission-failed',
]);

export function classifySourceUrlPriority(urlValue: string): {
  priority: SourceLinkPriority;
  priorityTag: '#medium-priority' | '#higher-priority';
  pathDepth: number;
} {
  try {
    const parsed = new URL(urlValue);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const pathDepth = segments.length;
    if (pathDepth >= 2) {
      return { priority: 'higher', priorityTag: '#higher-priority', pathDepth };
    }
  } catch {
    // Fall back to medium priority on malformed URLs.
  }
  return { priority: 'medium', priorityTag: '#medium-priority', pathDepth: 0 };
}

export function isSubmittableSourceLink(result: SourceLinkVerificationResult): boolean {
  return result.status === 'format-valid' || result.status === 'confirmed';
}

function isValidPublicHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host.length > 253 || !host.includes('.')) return false;
  if (host.includes(':') || host.startsWith('[') || IPV4_PATTERN.test(host)) return false;
  const labels = host.split('.');
  if (labels.some((label) => !label || label.length > 63 || !LABEL_PATTERN.test(label))) {
    return false;
  }
  if (labels.some((label) => label.startsWith('-') || label.endsWith('-'))) {
    return false;
  }
  const tld = labels[labels.length - 1];
  if (!TLD_PATTERN.test(tld) || RESERVED_TLDS.has(tld)) return false;
  return true;
}

function isUnconfirmedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  for (const domain of UNCONFIRMED_DOMAINS) {
    if (host === domain || host.endsWith(`.${domain}`)) return true;
  }
  return false;
}

function verifySourceLinkInternal(value: string, depth: number): SourceLinkVerificationResult {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) {
    return {
      status: 'empty',
      priority: 'medium',
      priorityTag: '#medium-priority',
      badgeLabel: 'Link incomplete',
      message: 'Enter a full HTTPS source URL without sign-in details.',
    };
  }
  if (value.length > 2048 || /\s/.test(trimmed) || CONTROL_CHAR_PATTERN.test(value)) {
    return {
      status: 'invalid-syntax',
      priority: 'medium',
      priorityTag: '#medium-priority',
      badgeLabel: 'Link incomplete',
      message: 'Enter a full HTTPS source URL without sign-in details.',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      status: 'invalid-syntax',
      priority: 'medium',
      priorityTag: '#medium-priority',
      badgeLabel: 'Link incomplete',
      message: 'Enter a full HTTPS source URL without sign-in details.',
    };
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    (parsed.port !== '' && parsed.port !== '443')
  ) {
    return {
      status: 'invalid-syntax',
      priority: 'medium',
      priorityTag: '#medium-priority',
      badgeLabel: 'Link incomplete',
      message: 'Enter a full HTTPS source URL without sign-in details.',
    };
  }
  if (!isValidPublicHost(parsed.hostname)) {
    return {
      status: 'unconfirmed-host',
      priority: 'medium',
      priorityTag: '#medium-priority',
      badgeLabel: 'Link unconfirmed',
      message:
        'This domain cannot be confirmed as a reachable public source. Use an official funding URL.',
    };
  }
  if (isUnconfirmedHost(parsed.hostname)) {
    return {
      status: 'unconfirmed-host',
      priority: 'medium',
      priorityTag: '#medium-priority',
      badgeLabel: 'Link unconfirmed',
      message:
        'This domain cannot be confirmed as an official funding source. Use a verifiable grant portal URL.',
    };
  }
  parsed.hash = '';
  const cleanHref = parsed.href;

  for (const key of REDIRECT_PARAM_NAMES) {
    const target = parsed.searchParams.get(key)?.trim();
    if (target && SCHEME_PREFIX_PATTERN.test(target)) {
      if (depth >= 2) {
        return {
          status: 'unconfirmed-host',
          priority: 'medium',
          priorityTag: '#medium-priority',
          badgeLabel: 'Link unconfirmed',
          message: 'Redirect chain is too deep or points to an unconfirmed destination.',
        };
      }
      const inner = verifySourceLinkInternal(target, depth + 1);
      if (!isSubmittableSourceLink(inner) || !inner.normalizedUrl) {
        return {
          status: inner.status,
          priority: inner.priority,
          priorityTag: inner.priorityTag,
          badgeLabel: 'Link unconfirmed',
          message: `Redirect destination could not be confirmed: ${inner.message}`,
        };
      }
      return {
        ...inner,
        redirectedFrom: cleanHref,
      };
    }
  }

  const { priority, priorityTag } = classifySourceUrlPriority(cleanHref);
  const badgeLabel = `Correct format, unconfirmed | ${priority} priority`;
  return {
    status: 'format-valid',
    normalizedUrl: cleanHref,
    priority,
    priorityTag,
    badgeLabel,
    message: `Correct format, unconfirmed | ${priority} priority. Run Verify link to check public web index presence.`,
  };
}

export function verifySourceLink(value: string): SourceLinkVerificationResult {
  return verifySourceLinkInternal(value, 0);
}

export async function verifySourceLinkLive(
  value: string,
  options?: { fetcher?: typeof fetch; apiBaseUrl?: string }
): Promise<SourceLinkVerificationResult> {
  const base = verifySourceLink(value);
  if (!isSubmittableSourceLink(base) || !base.normalizedUrl) {
    return base;
  }

  const fetcher = options?.fetcher ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetcher) return base;

  const apiBase = (
    options?.apiBaseUrl ?? (ENV.DATA_SOURCE === 'api' ? ENV.API_BASE_URL : '')
  ).replace(/\/+$/, '');

  if (apiBase) {
    try {
      const response = await fetcher(`${apiBase}/api/v1/bounties/verify-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: base.normalizedUrl }),
        signal: AbortSignal.timeout(4000),
      });
      if (response.ok) {
        const data = (await response.json()) as {
          confirmed?: boolean;
          status?: string;
          normalizedUrl?: string;
          priority?: SourceLinkPriority;
          priorityTag?: '#medium-priority' | '#higher-priority';
          badgeLabel?: string;
          message?: string;
        };
        const priority = data.priority ?? base.priority;
        const priorityTag = data.priorityTag ?? base.priorityTag;
        if (data.status === 'blocked' || data.status === 'invalid') {
          return {
            status: 'unconfirmed-host',
            priority,
            priorityTag,
            badgeLabel: 'Link unconfirmed',
            message:
              data.message || 'This URL could not be verified as a public funding destination.',
          };
        }
        if (data.confirmed) {
          return {
            ...base,
            normalizedUrl: data.normalizedUrl || base.normalizedUrl,
            priority,
            priorityTag,
            status: 'confirmed',
            badgeLabel: `Link confirmed | ${priority} priority`,
            message:
              data.message ||
              `Link confirmed via script check | ${priority} priority (${priorityTag}).`,
          };
        }
        return {
          ...base,
          normalizedUrl: data.normalizedUrl || base.normalizedUrl,
          priority,
          priorityTag,
          status: 'format-valid',
          badgeLabel: `Correct format, unconfirmed | ${priority} priority`,
          message:
            data.message ||
            `Correct format, unconfirmed | ${priority} priority. Submit for team verification.`,
        };
      }
    } catch {
      // Fall back to public index lookup if API helper is unreachable.
    }
  }

  try {
    const waybackUrl = `https://archive.org/wayback/available?url=${encodeURIComponent(base.normalizedUrl)}`;
    const response = await fetcher(waybackUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(3500),
    });
    if (response.ok) {
      const payload = (await response.json()) as {
        archived_snapshots?: { closest?: { available?: boolean; url?: string } };
      };
      if (payload?.archived_snapshots?.closest?.available === true) {
        return {
          ...base,
          status: 'confirmed',
          badgeLabel: `Link confirmed | ${base.priority} priority`,
          message: `Link confirmed in public web index | ${base.priority} priority.`,
        };
      }
    }
  } catch {
    // Unreachable index keeps honest format-valid unconfirmed result.
  }

  return base;
}

export function normalizeSourceUrl(value: string): string | undefined {
  const result = verifySourceLink(value);
  return isSubmittableSourceLink(result) ? result.normalizedUrl : undefined;
}

export function validateSource(title: string, url: string, note: string) {
  const linkCheck = verifySourceLink(url);
  return {
    title: !title.trim() || title.trim().length > 160 ? 'Enter a title of 1–160 characters.' : '',
    url: isSubmittableSourceLink(linkCheck) ? '' : linkCheck.message,
    note: note.length > 1000 ? 'Keep the description within 1,000 characters.' : '',
  };
}

export function validateBountySubmission(input: BountyFormInput): BountyValidationErrors {
  const linkCheck = verifySourceLink(input.url);
  const titleTrimmed = input.title.trim();
  const prizeTrimmed = input.prizePool.trim();
  const missionTrimmed = input.mission.trim();
  const noteTrimmed = input.note.trim();

  let regionError = '';
  let regionChoiceError = '';
  let cityStateChoiceError = '';
  let locationReasoningError = '';

  const hasStructuredFields =
    input.regionChoice !== undefined ||
    input.cityStateChoice !== undefined ||
    input.locationReasoning !== undefined;

  if (hasStructuredFields) {
    const regionChoice = (input.regionChoice ?? '').trim();
    const cityChoice = (input.cityStateChoice ?? '').trim();
    const reasoning = (input.locationReasoning ?? '').trim();
    if (!(BOUNTY_REGION_OPTIONS as readonly string[]).includes(regionChoice)) {
      regionChoiceError = 'Select a region from the menu.';
    }
    const allowedCities = getCityStateOptionsForRegion(regionChoice);
    if (!cityChoice || !allowedCities.includes(cityChoice)) {
      cityStateChoiceError = 'Select a city / state option or "Other / None (with reasoning)".';
    }
    if (cityChoice === BOUNTY_LOCATION_OTHER_NONE && !reasoning) {
      locationReasoningError = 'Provide your reasoning when selecting Other / None.';
    } else if (reasoning.length > 120) {
      locationReasoningError = 'Keep location reasoning within 120 characters.';
    }
    regionError = regionChoiceError || cityStateChoiceError || locationReasoningError;
  } else {
    const regionTrimmed = input.region.trim();
    if (!regionTrimmed || regionTrimmed.length > 160) {
      regionError = 'Select the region and city/state (1–160 characters).';
    }
  }

  return {
    title: !titleTrimmed || titleTrimmed.length > 160 ? 'Enter a title of 1–160 characters.' : '',
    url: isSubmittableSourceLink(linkCheck) ? '' : linkCheck.message,
    region: regionError,
    regionChoice: regionChoiceError,
    cityStateChoice: cityStateChoiceError,
    locationReasoning: locationReasoningError,
    prizePool:
      !prizeTrimmed || prizeTrimmed.length > 160 ? 'Enter the prize pool or "Not published".' : '',
    mission:
      !missionTrimmed || missionTrimmed.length > 500
        ? 'Enter the opportunity mission (1–500 characters).'
        : '',
    note:
      !noteTrimmed || noteTrimmed.length > 1000
        ? 'Enter what Grantum should also note (1–1,000 characters).'
        : '',
  };
}

export function isBountyComplete(input: Partial<BountyFormInput>): boolean {
  const errors = validateBountySubmission({
    title: input.title ?? '',
    url: input.url ?? '',
    region: input.region ?? '',
    regionChoice: input.regionChoice,
    cityStateChoice: input.cityStateChoice,
    locationReasoning: input.locationReasoning,
    prizePool: input.prizePool ?? '',
    mission: input.mission ?? '',
    note: input.note ?? '',
  });
  return !Object.values(errors).some(Boolean);
}

export interface BountyEmailDraft {
  to: string;
  subject: string;
  body: string;
  mailtoUrl: string;
  priority: SourceLinkPriority;
  priorityTag: '#medium-priority' | '#higher-priority';
  verificationLabel: string;
}

export function buildBountyEmailDraft(
  input: BountyFormInput,
  meta?: { receiptId?: string; verifiedStatus?: SourceLinkVerificationStatus }
): BountyEmailDraft {
  const linkCheck = verifySourceLink(input.url);
  const normalizedUrl = linkCheck.normalizedUrl ?? input.url.trim();
  const priority = linkCheck.priority;
  const priorityTag = linkCheck.priorityTag;
  const isConfirmed = meta?.verifiedStatus === 'confirmed' || input.linkConfirmed === true;
  const verificationLabel = isConfirmed
    ? `Link confirmed | ${priority} priority`
    : `Correct format, unconfirmed | ${priority} priority`;
  const parsedLoc = input.regionChoice
    ? {
        regionChoice: input.regionChoice,
        cityStateChoice: input.cityStateChoice ?? '',
        locationReasoning: input.locationReasoning ?? '',
      }
    : parseBountyLocation(input.region);
  const regionDisplay = parsedLoc.regionChoice || input.region.trim() || 'Not specified';
  const cityStateDisplay = parsedLoc.cityStateChoice || input.region.trim() || 'Not specified';
  const reasoningDisplay =
    parsedLoc.locationReasoning ||
    (cityStateDisplay === BOUNTY_LOCATION_OTHER_NONE
      ? 'Not provided'
      : 'N/A (standard location selected)');

  const subject = `[Grantum Bounty] ${input.title.trim()} ${priorityTag} ${
    isConfirmed ? '#confirmed' : '#unconfirmed'
  }`;
  const body = [
    `Review Priority: ${verificationLabel} (${priorityTag})`,
    `Source Title: ${input.title.trim()}`,
    `Official Source URL: ${normalizedUrl}`,
    `Region: ${regionDisplay}`,
    `City / State: ${cityStateDisplay}`,
    `Location Reasoning: ${reasoningDisplay}`,
    `Prize Pool: ${input.prizePool.trim()}`,
    `Mission: ${input.mission.trim()}`,
    `Notes for Grantum Team: ${input.note.trim()}`,
    `Receipt ID: ${meta?.receiptId ?? 'Pending'}`,
  ].join('\n');

  const mailtoUrl = `mailto:${GRANTUM_BOUNTY_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return {
    to: GRANTUM_BOUNTY_EMAIL,
    subject,
    body,
    mailtoUrl,
    priority,
    priorityTag,
    verificationLabel,
  };
}

export function isSourceHistory(value: unknown): value is SourceSuggestion[] {
  return (
    Array.isArray(value) &&
    value.length <= 200 &&
    value.every((item) => {
      if (!item || typeof item !== 'object') return false;
      const candidate = item as Record<string, unknown>;
      if (
        typeof candidate.id !== 'string' ||
        typeof candidate.title !== 'string' ||
        typeof candidate.url !== 'string' ||
        typeof candidate.note !== 'string' ||
        typeof candidate.createdAt !== 'string' ||
        !Number.isFinite(Date.parse(candidate.createdAt)) ||
        Object.values(validateSource(candidate.title, candidate.url, candidate.note)).some(Boolean)
      ) {
        return false;
      }
      if (
        candidate.region !== undefined &&
        (typeof candidate.region !== 'string' || candidate.region.length > 160)
      ) {
        return false;
      }
      if (
        candidate.prizePool !== undefined &&
        (typeof candidate.prizePool !== 'string' || candidate.prizePool.length > 160)
      ) {
        return false;
      }
      if (
        candidate.mission !== undefined &&
        (typeof candidate.mission !== 'string' || candidate.mission.length > 500)
      ) {
        return false;
      }
      if (
        candidate.priorityTag !== undefined &&
        candidate.priorityTag !== '#medium-priority' &&
        candidate.priorityTag !== '#higher-priority'
      ) {
        return false;
      }
      if (candidate.linkConfirmed !== undefined && typeof candidate.linkConfirmed !== 'boolean') {
        return false;
      }
      if (
        candidate.submissionId !== undefined &&
        (typeof candidate.submissionId !== 'string' || candidate.submissionId.length > 120)
      ) {
        return false;
      }
      if (
        candidate.receiptId !== undefined &&
        (typeof candidate.receiptId !== 'string' || candidate.receiptId.length > 120)
      ) {
        return false;
      }
      if (
        candidate.moderationStatus !== undefined &&
        (typeof candidate.moderationStatus !== 'string' ||
          !MODERATION_STATUSES.has(candidate.moderationStatus as SourceModerationStatus))
      ) {
        return false;
      }
      if (
        candidate.moderationNote !== undefined &&
        (typeof candidate.moderationNote !== 'string' || candidate.moderationNote.length > 500)
      ) {
        return false;
      }
      if (
        candidate.updatedAt !== undefined &&
        (typeof candidate.updatedAt !== 'string' ||
          !Number.isFinite(Date.parse(candidate.updatedAt)))
      ) {
        return false;
      }
      if (
        candidate.submittedAt !== undefined &&
        (typeof candidate.submittedAt !== 'string' ||
          !Number.isFinite(Date.parse(candidate.submittedAt)))
      ) {
        return false;
      }
      if (candidate.bountyEligible !== undefined && typeof candidate.bountyEligible !== 'boolean') {
        return false;
      }
      if (candidate.rewardGranted !== undefined) {
        if (typeof candidate.rewardGranted !== 'boolean') return false;
        if (
          candidate.rewardGranted &&
          (candidate.moderationStatus !== 'accepted' ||
            !isBountyComplete({
              title: candidate.title,
              url: candidate.url,
              region: typeof candidate.region === 'string' ? candidate.region : '',
              prizePool: typeof candidate.prizePool === 'string' ? candidate.prizePool : '',
              mission: typeof candidate.mission === 'string' ? candidate.mission : '',
              note: candidate.note,
            }))
        ) {
          return false;
        }
      }
      return true;
    })
  );
}
