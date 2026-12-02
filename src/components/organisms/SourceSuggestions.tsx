import React, { useEffect, useRef, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { AppButton } from '@/components/atoms/AppButton';
import { AppInput } from '@/components/atoms/AppInput';
import { AppText } from '@/components/atoms/AppText';
import { StatusBadge, type StatusBadgeProps } from '@/components/atoms/StatusBadge';
import { ExternalSourceLink } from '@/components/molecules/ExternalSourceLink';
import { ProjectSelectDropdown } from '@/components/molecules/ProjectSelectDropdown';
import { ModalSheetLayout } from '@/components/templates/ModalSheetLayout';
import {
  hydrateSourceSuggestions,
  useSourceSuggestionStore,
} from '@/store/useSourceSuggestionStore';
import {
  BOUNTY_LOCATION_OTHER_NONE,
  BOUNTY_REGION_OPTIONS,
  GRANTUM_BOUNTY_EMAIL,
  buildBountyEmailDraft,
  formatBountyLocation,
  getCityStateOptionsForRegion,
  isBountyComplete,
  isSubmittableSourceLink,
  parseBountyLocation,
  validateBountySubmission,
  validateSource,
  verifySourceLink,
  verifySourceLinkLive,
  type BountyEmailDraft,
  type BountyFormInput,
  type BountyValidationErrors,
  type SourceLinkVerificationResult,
  type SourceModerationStatus,
  type SourceSuggestion,
} from '@/utils/sourceSuggestions';
import { useTheme } from '@/hooks/useTheme';
import { useEscapeDismiss } from '@/hooks/useEscapeDismiss';
import { useConnectedSession } from '@/connected/ConnectedSessionProvider';
import { saveConnectedBounty, verifyConnectedBountyLink } from '@/connected/workspaceSync';
import { SPACING } from '@/config/theme';

const EMPTY_FORM: BountyFormInput = {
  title: '',
  url: '',
  region: '',
  regionChoice: '',
  cityStateChoice: '',
  locationReasoning: '',
  linkConfirmed: false,
  prizePool: '',
  mission: '',
  note: '',
};

const EMPTY_ERRORS: BountyValidationErrors = {
  title: '',
  url: '',
  region: '',
  regionChoice: '',
  cityStateChoice: '',
  locationReasoning: '',
  prizePool: '',
  mission: '',
  note: '',
};

async function openBountyMailDraft(mailtoUrl: string): Promise<boolean> {
  if (Platform.OS === 'web') {
    if (
      typeof document !== 'undefined' &&
      (typeof navigator === 'undefined' || !navigator.webdriver)
    ) {
      const anchor = document.createElement('a');
      anchor.href = mailtoUrl;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      return true;
    }
    return false;
  }
  try {
    await Linking.openURL(mailtoUrl);
    return true;
  } catch {
    return false;
  }
}

export function formatModerationBadge(entry: SourceSuggestion): {
  label: string;
  variant: StatusBadgeProps['variant'];
} {
  const status: SourceModerationStatus = entry.moderationStatus ?? 'draft';
  switch (status) {
    case 'submitting':
      return { label: 'Submitting…', variant: 'pending' };
    case 'pending-review':
      return { label: 'Pending review', variant: 'pending' };
    case 'changes-requested':
      return { label: 'Changes requested', variant: 'gold' };
    case 'accepted':
      return {
        label: entry.rewardGranted ? 'Accepted · Tier 1 reward' : 'Accepted',
        variant: 'verified',
      };
    case 'declined':
      return { label: 'Declined', variant: 'failure' };
    case 'submission-failed':
      return { label: 'Submission failed', variant: 'failure' };
    case 'draft':
    default:
      return { label: 'Draft', variant: 'neutral' };
  }
}

export function SourceSuggestions() {
  const theme = useTheme();
  const { isApiMode, api } = useConnectedSession();
  const { entries, hydrated, status, submitting, saveDraft, submitBounty } =
    useSourceSuggestionStore();
  const [open, setOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  useEscapeDismiss(historyOpen, () => setHistoryOpen(false));
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [form, setForm] = useState<BountyFormInput>(EMPTY_FORM);
  const [validationMode, setValidationMode] = useState<'none' | 'draft' | 'submit'>('none');
  const [linkCheckRequested, setLinkCheckRequested] = useState(false);
  const [verifyingLink, setVerifyingLink] = useState(false);
  const [liveResult, setLiveResult] = useState<{
    url: string;
    result: SourceLinkVerificationResult;
  } | null>(null);
  const verifyToken = useRef(0);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [lastEmailDraft, setLastEmailDraft] = useState<BountyEmailDraft | null>(null);
  const [linkNotice, setLinkNotice] = useState('');

  useEffect(() => {
    void hydrateSourceSuggestions();
  }, []);

  const syncLinkCheck = verifySourceLink(form.url);
  const activeLinkCheck =
    liveResult && liveResult.url === form.url.trim() ? liveResult.result : syncLinkCheck;
  const submittableUrl = isSubmittableSourceLink(activeLinkCheck)
    ? activeLinkCheck.normalizedUrl
    : undefined;

  const fieldErrors: BountyValidationErrors = (() => {
    if (validationMode === 'submit') return validateBountySubmission(form);
    if (validationMode === 'draft') {
      const draftErrors = validateSource(form.title, form.url, form.note);
      return { ...EMPTY_ERRORS, ...draftErrors };
    }
    if (linkCheckRequested && !isSubmittableSourceLink(activeLinkCheck)) {
      return { ...EMPTY_ERRORS, url: activeLinkCheck.message };
    }
    return EMPTY_ERRORS;
  })();

  const updateField = <K extends keyof BountyFormInput>(key: K, value: BountyFormInput[K]) => {
    setForm((current) => {
      const next = { ...current, [key]: value };
      if (key === 'regionChoice') {
        const nextRegion = String(value ?? '');
        const allowed = getCityStateOptionsForRegion(nextRegion);
        const keepCity =
          current.cityStateChoice && allowed.includes(current.cityStateChoice)
            ? current.cityStateChoice
            : '';
        next.cityStateChoice = keepCity;
        if (keepCity !== BOUNTY_LOCATION_OTHER_NONE) {
          next.locationReasoning = '';
        }
        next.region = formatBountyLocation(nextRegion, keepCity, next.locationReasoning);
      } else if (key === 'cityStateChoice') {
        const nextCity = String(value ?? '');
        if (nextCity !== BOUNTY_LOCATION_OTHER_NONE) {
          next.locationReasoning = '';
        }
        next.region = formatBountyLocation(
          current.regionChoice,
          nextCity,
          nextCity === BOUNTY_LOCATION_OTHER_NONE ? current.locationReasoning : ''
        );
      } else if (key === 'locationReasoning') {
        next.region = formatBountyLocation(
          current.regionChoice,
          current.cityStateChoice,
          String(value ?? '')
        );
      } else if (key === 'url') {
        next.linkConfirmed = false;
      }
      return next;
    });
    if (key === 'url') {
      verifyToken.current += 1;
      setVerifyingLink(false);
      setLiveResult(null);
      setLinkNotice('');
    }
  };

  const openModal = (entry?: SourceSuggestion) => {
    verifyToken.current += 1;
    setVerifyingLink(false);
    setLiveResult(null);
    if (entry) {
      const parsedLocation = parseBountyLocation(entry.region);
      setEditingId(entry.id);
      setForm({
        title: entry.title,
        url: entry.url,
        region: entry.region ?? '',
        regionChoice: parsedLocation.regionChoice,
        cityStateChoice: parsedLocation.cityStateChoice,
        locationReasoning: parsedLocation.locationReasoning,
        linkConfirmed: Boolean(entry.linkConfirmed),
        prizePool: entry.prizePool ?? '',
        mission: entry.mission ?? '',
        note: entry.note,
      });
    } else {
      setEditingId(undefined);
      setForm(EMPTY_FORM);
    }
    setValidationMode('none');
    setLinkCheckRequested(false);
    setError('');
    setLinkNotice('');
    setOpen(true);
  };

  const close = () => {
    verifyToken.current += 1;
    setVerifyingLink(false);
    setOpen(false);
    setEditingId(undefined);
    setValidationMode('none');
    setLinkCheckRequested(false);
    setError('');
    setLinkNotice('');
  };

  const handleVerifyLink = async () => {
    setLinkCheckRequested(true);
    setLinkNotice('');
    const currentUrl = form.url.trim();
    const syncCheck = verifySourceLink(currentUrl);
    if (!isSubmittableSourceLink(syncCheck)) {
      setLiveResult(null);
      return;
    }
    const token = ++verifyToken.current;
    setVerifyingLink(true);
    try {
      const checked =
        isApiMode && api
          ? await verifyConnectedBountyLink(api, currentUrl)
          : await verifySourceLinkLive(currentUrl);
      if (verifyToken.current !== token) return;
      setLiveResult({ url: currentUrl, result: checked });
      setForm((current) =>
        current.url.trim() === currentUrl
          ? { ...current, linkConfirmed: checked.status === 'confirmed' }
          : current
      );
    } catch (failure) {
      if (verifyToken.current === token) {
        setError(failure instanceof Error ? failure.message : 'Unable to verify source link.');
      }
    } finally {
      if (verifyToken.current === token) setVerifyingLink(false);
    }
  };

  const handleSaveDraft = async () => {
    setValidationMode('draft');
    setError('');
    const draftErrors = validateSource(form.title, form.url, form.note);
    if (Object.values(draftErrors).some(Boolean)) return;
    if (isApiMode && api) {
      try {
        await saveConnectedBounty(api, form, 'draft', editingId);
        setLastEmailDraft(null);
        setFeedback('Draft saved to your source list. Complete all required fields to submit.');
        setHistoryOpen(true);
        close();
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : 'Unable to save source draft.');
      }
      return;
    }
    const result = saveDraft(form, editingId);
    if (result.error) {
      setError(result.error);
      return;
    }
    setLastEmailDraft(null);
    setFeedback('Draft saved to your source list. Complete all required fields to submit.');
    setHistoryOpen(true);
    close();
  };

  const handleSubmitBounty = async () => {
    setValidationMode('submit');
    setError('');
    const errors = validateBountySubmission(form);
    if (Object.values(errors).some(Boolean)) return;
    let verifiedStatus = activeLinkCheck.status;
    let confirmedFlag = activeLinkCheck.status === 'confirmed';
    try {
      if (!liveResult || liveResult.url !== form.url.trim()) {
        const checked =
          isApiMode && api
            ? await verifyConnectedBountyLink(api, form.url.trim())
            : await verifySourceLinkLive(form.url.trim());
        verifiedStatus = checked.status;
        confirmedFlag = checked.status === 'confirmed';
      }
      const payload: BountyFormInput = { ...form, linkConfirmed: confirmedFlag };
      const result =
        isApiMode && api
          ? await saveConnectedBounty(api, payload, 'submit', editingId)
          : await submitBounty(payload, editingId);
      if ('error' in result && result.error) {
        setError(result.error);
        if (result.entry) {
          setEditingId(result.entry.id);
          setHistoryOpen(true);
        }
        return;
      }
      const emailDraft = buildBountyEmailDraft(payload, {
        receiptId: result.entry?.receiptId,
        verifiedStatus,
      });
      setLastEmailDraft(emailDraft);
      const openedMail = await openBountyMailDraft(emailDraft.mailtoUrl);
      setFeedback(
        openedMail
          ? `Submitted "${result.entry?.title ?? form.title.trim()}" (${emailDraft.verificationLabel}) and opened an email draft to ${GRANTUM_BOUNTY_EMAIL}.`
          : `Submitted "${result.entry?.title ?? form.title.trim()}" (${emailDraft.verificationLabel}). Open the drafted email to ${GRANTUM_BOUNTY_EMAIL} below.`
      );
      setHistoryOpen(true);
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to submit source.');
    }
  };

  const handleDirectSubmit = async (entry: SourceSuggestion) => {
    setFeedback('');
    const parsedLocation = parseBountyLocation(entry.region);
    const payload: BountyFormInput = {
      title: entry.title,
      url: entry.url,
      region: entry.region ?? '',
      regionChoice: parsedLocation.regionChoice || undefined,
      cityStateChoice: parsedLocation.cityStateChoice || undefined,
      locationReasoning: parsedLocation.locationReasoning || undefined,
      linkConfirmed: entry.linkConfirmed,
      prizePool: entry.prizePool ?? '',
      mission: entry.mission ?? '',
      note: entry.note,
    };
    try {
      const result =
        isApiMode && api
          ? await saveConnectedBounty(api, payload, 'submit', entry.id)
          : await submitBounty(payload, entry.id);
      if ('error' in result && result.error) {
        setFeedback(result.error);
        return;
      }
      const emailDraft = buildBountyEmailDraft(payload, {
        receiptId: result.entry?.receiptId ?? entry.receiptId,
        verifiedStatus: entry.linkConfirmed ? 'confirmed' : 'format-valid',
      });
      setLastEmailDraft(emailDraft);
      await openBountyMailDraft(emailDraft.mailtoUrl);
      setFeedback(
        `Submitted "${entry.title}" (${emailDraft.verificationLabel}) and drafted email to ${GRANTUM_BOUNTY_EMAIL}.`
      );
    } catch (failure) {
      setFeedback(failure instanceof Error ? failure.message : 'Unable to submit source.');
    }
  };

  const cityStateOptions = getCityStateOptionsForRegion(form.regionChoice);

  return (
    <View style={styles.section}>
      <View style={styles.actions}>
        <AppButton label="Bounty Hunt" variant="gold" onPress={() => openModal()} />
        <AppButton
          label={`Your saved sources (${entries.length})`}
          variant="ghost"
          expanded={historyOpen}
          onPress={() => setHistoryOpen(!historyOpen)}
        />
      </View>

      {entries.length > 0 && status === 'session-only' && (
        <AppText accessibilityLiveRegion="polite" color="failureText">
          Storage unavailable; copy your details before leaving.
        </AppText>
      )}
      {feedback ? (
        <View style={styles.feedbackBlock}>
          <AppText accessibilityLiveRegion="polite" color="verified">
            {feedback}
          </AppText>
          {lastEmailDraft ? (
            <Pressable
              testID="bounty-email-draft-link"
              accessibilityRole="link"
              accessibilityLabel={`Open drafted email to ${lastEmailDraft.to}`}
              {...(Platform.OS === 'web' ? ({ href: lastEmailDraft.mailtoUrl } as object) : {})}
              onPress={
                Platform.OS === 'web'
                  ? undefined
                  : () => {
                      void Linking.openURL(lastEmailDraft.mailtoUrl);
                    }
              }
              style={[
                styles.emailDraftLink,
                { borderColor: theme.border, backgroundColor: theme.subtle },
              ]}
            >
              <AppText variant="caption" color="primary">
                Drafted email to {lastEmailDraft.to} ({lastEmailDraft.priorityTag})
              </AppText>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {historyOpen && (
        <View style={styles.section}>
          <AppText variant="h2">Your saved sources</AppText>
          {!hydrated ? (
            <AppText>Loading saved sources…</AppText>
          ) : !entries.length ? (
            <AppText color="muted">No sources saved yet.</AppText>
          ) : (
            entries.map((entry) => {
              const badge = formatModerationBadge(entry);
              const editable =
                entry.moderationStatus !== 'pending-review' &&
                entry.moderationStatus !== 'accepted' &&
                entry.moderationStatus !== 'submitting';
              const readyToSubmit = editable && isBountyComplete(entry);
              const parsedEntryLoc = parseBountyLocation(entry.region);
              const entryEmailDraft = buildBountyEmailDraft(
                {
                  title: entry.title,
                  url: entry.url,
                  region: entry.region ?? '',
                  regionChoice: parsedEntryLoc.regionChoice || undefined,
                  cityStateChoice: parsedEntryLoc.cityStateChoice || undefined,
                  locationReasoning: parsedEntryLoc.locationReasoning || undefined,
                  linkConfirmed: entry.linkConfirmed,
                  prizePool: entry.prizePool ?? '',
                  mission: entry.mission ?? '',
                  note: entry.note,
                },
                {
                  receiptId: entry.receiptId,
                  verifiedStatus: entry.linkConfirmed ? 'confirmed' : 'format-valid',
                }
              );
              return (
                <View key={entry.id} style={[styles.entry, { borderTopColor: theme.border }]}>
                  <View style={styles.entryHeader}>
                    <AppText variant="h3" style={styles.entryTitle}>
                      {entry.title}
                    </AppText>
                    <StatusBadge label={badge.label} variant={badge.variant} />
                  </View>
                  <ExternalSourceLink
                    url={entry.url}
                    accessibilityLabel={`Open source link ${entry.url}`}
                    onError={setFeedback}
                  />
                  {entry.priorityTag ? (
                    <AppText variant="caption" color="muted">
                      Review tag: {entry.priorityTag} · Sent to {GRANTUM_BOUNTY_EMAIL}
                    </AppText>
                  ) : null}
                  {entry.region ? (
                    <AppText variant="caption" color="muted">
                      Location / region: {entry.region}
                    </AppText>
                  ) : null}
                  {entry.prizePool ? (
                    <AppText variant="caption" color="muted">
                      Prize pool: {entry.prizePool}
                    </AppText>
                  ) : null}
                  {entry.mission ? (
                    <AppText variant="caption">Mission: {entry.mission}</AppText>
                  ) : null}
                  {entry.note ? <AppText variant="caption">Note: {entry.note}</AppText> : null}
                  {entry.moderationNote ? (
                    <AppText variant="caption" color="pending">
                      Moderator note: {entry.moderationNote}
                    </AppText>
                  ) : null}
                  <AppText variant="caption" color="muted">
                    {new Date(entry.submittedAt ?? entry.createdAt).toLocaleDateString()}
                    {entry.receiptId ? ` · Receipt ${entry.receiptId}` : ''}
                  </AppText>
                  <View style={styles.actions}>
                    {editable ? (
                      <AppButton
                        size="sm"
                        variant="outline"
                        label="Edit draft"
                        onPress={() => openModal(entry)}
                      />
                    ) : null}
                    {readyToSubmit ? (
                      <AppButton
                        size="sm"
                        variant="gold"
                        label={
                          entry.moderationStatus === 'submission-failed'
                            ? 'Retry submission'
                            : 'Submit For Bounty'
                        }
                        disabled={submitting}
                        onPress={() => void handleDirectSubmit(entry)}
                      />
                    ) : null}
                    {entry.moderationStatus === 'pending-review' ? (
                      <AppButton
                        size="sm"
                        variant="outline"
                        label="Open email draft"
                        onPress={() => {
                          void openBountyMailDraft(entryEmailDraft.mailtoUrl);
                          setLastEmailDraft(entryEmailDraft);
                        }}
                      />
                    ) : null}
                  </View>
                </View>
              );
            })
          )}
        </View>
      )}

      <ModalSheetLayout visible={open} onClose={close} accessibilityLabel="Bounty Hunt">
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
          <AppText variant="h2">Bounty Hunt</AppText>
          <AppText color="muted">
            Submit an official opportunity source. Submission drafts an email to{' '}
            {GRANTUM_BOUNTY_EMAIL} for Grantum team verification and Tier 1 reward review.
          </AppText>
          <AppInput
            label="Source title (required)"
            value={form.title}
            onChangeText={(value) => updateField('title', value)}
            maxLength={160}
            error={fieldErrors.title}
          />
          <AppInput
            label="Official source URL (required)"
            value={form.url}
            onChangeText={(value) => updateField('url', value)}
            maxLength={2048}
            error={fieldErrors.url}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder="https://portal.com/grants/funding-call"
          />
          <View style={styles.linkCheckSection}>
            <View style={styles.actions}>
              <AppButton
                size="sm"
                variant="outline"
                label="Verify link"
                isLoading={verifyingLink}
                disabled={verifyingLink}
                onPress={() => void handleVerifyLink()}
              />
              {submittableUrl ? (
                <StatusBadge
                  label={activeLinkCheck.badgeLabel}
                  variant={activeLinkCheck.status === 'confirmed' ? 'verified' : 'pending'}
                />
              ) : linkCheckRequested || validationMode !== 'none' || form.url.trim().length > 0 ? (
                <StatusBadge
                  label={
                    activeLinkCheck.status === 'unconfirmed-host'
                      ? 'Link unconfirmed'
                      : 'Link incomplete'
                  }
                  variant="failure"
                />
              ) : null}
            </View>
            {submittableUrl ? (
              <ExternalSourceLink
                testID="confirmed-source-link"
                url={submittableUrl}
                accessibilityLabel={`Open source link ${submittableUrl}`}
                color={activeLinkCheck.status === 'confirmed' ? 'verified' : 'primary'}
                iconSize={16}
                bordered
                onError={setLinkNotice}
              />
            ) : null}
            {activeLinkCheck.redirectedFrom ? (
              <AppText variant="caption" color="muted">
                Redirect target resolved: {submittableUrl}
              </AppText>
            ) : null}
            {linkNotice ? (
              <AppText variant="caption" color="failureText" accessibilityRole="alert">
                {linkNotice}
              </AppText>
            ) : null}
          </View>

          <View style={styles.fieldStack}>
            <ProjectSelectDropdown
              testID="bounty-region-select"
              label="Region (required)"
              mode="single"
              options={BOUNTY_REGION_OPTIONS}
              value={form.regionChoice ?? ''}
              placeholder="Select a region"
              onChange={(nextValue) => updateField('regionChoice', nextValue)}
            />
            {fieldErrors.regionChoice ? (
              <AppText variant="caption" color="failureText" accessibilityRole="alert">
                {fieldErrors.regionChoice}
              </AppText>
            ) : null}

            <ProjectSelectDropdown
              testID="bounty-city-select"
              label="City / state (required)"
              mode="single"
              options={cityStateOptions}
              value={form.cityStateChoice ?? ''}
              placeholder={
                form.regionChoice ? 'Select city, state, or Other / None' : 'Choose a region first'
              }
              disabled={!form.regionChoice}
              onChange={(nextValue) => updateField('cityStateChoice', nextValue)}
            />
            {fieldErrors.cityStateChoice ? (
              <AppText variant="caption" color="failureText" accessibilityRole="alert">
                {fieldErrors.cityStateChoice}
              </AppText>
            ) : null}

            {form.cityStateChoice === BOUNTY_LOCATION_OTHER_NONE ? (
              <AppInput
                label="Location reasoning (required)"
                value={form.locationReasoning ?? ''}
                onChangeText={(value) => updateField('locationReasoning', value)}
                maxLength={120}
                error={fieldErrors.locationReasoning}
                placeholder="Explain why no city/state applies (e.g. remote global eligibility)"
              />
            ) : null}
          </View>

          <View style={styles.fieldStack}>
            <AppInput
              label="Prize pool (required)"
              value={form.prizePool}
              onChangeText={(value) => updateField('prizePool', value)}
              maxLength={160}
              error={fieldErrors.prizePool}
              placeholder="$50k–$250k or Not published"
            />
            <View style={styles.actions}>
              <AppButton
                size="sm"
                variant="ghost"
                label="Use Not published"
                onPress={() => updateField('prizePool', 'Not published')}
              />
            </View>
          </View>
          <AppInput
            label="Mission (required)"
            value={form.mission}
            onChangeText={(value) => updateField('mission', value)}
            maxLength={500}
            error={fieldErrors.mission}
            multiline
            placeholder="Core funding objective and target impact"
          />
          <AppInput
            label="What Grantum should also note (required)"
            value={form.note}
            onChangeText={(value) => updateField('note', value)}
            maxLength={1000}
            error={fieldErrors.note}
            multiline
            placeholder="Eligibility rules, co-funding terms, or submission details"
          />
          {error ? (
            <AppText accessibilityRole="alert" color="failureText">
              {error}
            </AppText>
          ) : null}
          <AppButton
            label="Submit For Bounty"
            variant="gold"
            disabled={!hydrated || submitting}
            isLoading={submitting}
            onPress={() => void handleSubmitBounty()}
          />
          <AppButton
            label="Save draft"
            variant="outline"
            disabled={!hydrated || submitting}
            onPress={() => void handleSaveDraft()}
          />
          <AppButton label="Cancel" variant="ghost" onPress={close} />
          <AppText variant="caption" color="muted">
            Submissions draft an email to {GRANTUM_BOUNTY_EMAIL} tagged{' '}
            {activeLinkCheck.priorityTag}. Free Tier 1 subscription bounties are awarded after team
            verification.
          </AppText>
        </ScrollView>
      </ModalSheetLayout>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: SPACING.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACING.sm },
  form: { padding: SPACING.lg, gap: SPACING.md },
  fieldStack: { gap: SPACING.xs },
  entry: { borderTopWidth: 1, paddingTop: SPACING.md, gap: SPACING.sm },
  entryHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  entryTitle: { flex: 1, minWidth: 0 },
  linkCheckSection: { gap: SPACING.sm },
  feedbackBlock: { gap: SPACING.xs },
  emailDraftLink: {
    borderWidth: 1,
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs,
    alignSelf: 'flex-start',
  },
});
