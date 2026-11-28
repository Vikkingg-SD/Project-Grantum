import { useRef, useState } from 'react';
import { Linking, Platform, Pressable, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useQuery } from '@tanstack/react-query';
import { ApiError } from '@/api/client';
import { AppButton } from '@/components/atoms/AppButton';
import { AppInput } from '@/components/atoms/AppInput';
import { AppText } from '@/components/atoms/AppText';
import { StatusBadge } from '@/components/atoms/StatusBadge';
import { ProjectSelectDropdown } from '@/components/molecules/ProjectSelectDropdown';
import {
  BOUNTY_LOCATION_OTHER_NONE,
  BOUNTY_REGION_OPTIONS,
  GRANTUM_BOUNTY_EMAIL,
  buildBountyEmailDraft,
  formatBountyLocation,
  getCityStateOptionsForRegion,
  isSubmittableSourceLink,
  parseBountyLocation,
  verifySourceLink,
  verifySourceLinkLive,
  type BountyEmailDraft,
  type SourceIndexResult,
  type SourceLinkVerificationResult,
} from '@/utils/sourceSuggestions';
import { actionStyles, ActionMessage, Card, QueryMessage, useAction } from './ui';
import type { Bounty, BountyStatus, ConnectedClient, Notice, Session } from './api';
import { downloadAccountJson } from './download';

type Props = { api: ConnectedClient; scope: readonly string[] };

export function BountyPane({ api, scope, staff = false }: Props & { staff?: boolean }) {
  const [revising, setRevising] = useState<string>();
  const [emailDraft, setEmailDraft] = useState<BountyEmailDraft | null>(null);
  const action = useAction();
  const path = staff ? '/staff/bounties' : '/bounties';
  const query = useQuery({
    queryKey: [...scope, path],
    queryFn: () => api.get<Bounty[]>(path),
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });

  function prepareEmail(draft: BountyEmailDraft) {
    setEmailDraft(draft);
    if (Platform.OS !== 'web') void Linking.openURL(draft.mailtoUrl).catch(() => undefined);
  }

  return (
    <View style={actionStyles.block}>
      <AppText variant="h2">{staff ? 'Source moderation' : 'Bounty Hunt'}</AppText>
      {!staff && (
        <Card>
          <AppText variant="h3">Suggest a funding source</AppText>
          <SourceForm api={api} refresh={() => query.refetch()} prepareEmail={prepareEmail} />
        </Card>
      )}
      {emailDraft && (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Open drafted email to ${emailDraft.to}`}
          {...(Platform.OS === 'web' ? ({ href: emailDraft.mailtoUrl } as object) : {})}
          onPress={
            Platform.OS === 'web'
              ? undefined
              : () => void Linking.openURL(emailDraft.mailtoUrl).catch(() => undefined)
          }
        >
          <AppText color="primary">
            Drafted email to {emailDraft.to} ({emailDraft.priorityTag})
          </AppText>
        </Pressable>
      )}
      <QueryMessage
        pending={query.isPending}
        error={query.error}
        retry={() => void query.refetch()}
      />
      {query.data?.length === 0 && (
        <AppText>
          {staff ? 'There are no pending sources.' : 'There are no source submissions yet.'}
        </AppText>
      )}
      {query.data?.map((record) => (
        <Card key={record.id}>
          <AppText variant="h3">{record.title}</AppText>
          <AppText selectable>{record.url}</AppText>
          {Boolean(record.region || record.prizePool) && (
            <AppText color="muted">
              {[record.region, record.prizePool].filter(Boolean).join(' · ')}
            </AppText>
          )}
          {Boolean(record.mission) && <AppText>{record.mission}</AppText>}
          <AppText>{record.note}</AppText>
          <AppText color="muted">Status · {record.status.replaceAll('_', ' ')}</AppText>
          {Boolean(record.reviewNote) && <AppText>{record.reviewNote}</AppText>}
          {staff ? (
            <ReviewSource
              key={record.version}
              api={api}
              source={record}
              refresh={() => query.refetch()}
            />
          ) : revising === record.id ? (
            <SourceForm
              api={api}
              source={record}
              cancel={() => setRevising(undefined)}
              refresh={() => query.refetch()}
              prepareEmail={prepareEmail}
              onSubmitted={() => setRevising(undefined)}
            />
          ) : record.status === 'draft' ? (
            <View style={actionStyles.row}>
              <AppButton label={'Edit ' + record.title} onPress={() => setRevising(record.id)} />
              <AppButton
                label={'Submit ' + record.title}
                variant="primary"
                disabled={action.busy}
                onPress={() =>
                  void action.run(async () => {
                    const updated = await api.patch<Bounty>('/bounties/' + record.id, {
                      title: record.title,
                      url: record.url,
                      note: record.note,
                      region: record.region,
                      prizePool: record.prizePool,
                      mission: record.mission,
                      version: record.version,
                      submit: true,
                    });
                    prepareEmail(buildBountyEmailDraft(updated, { receiptId: updated.id }));
                    await query.refetch();
                  }, 'Draft queued for staff review.')
                }
              />
              <AppButton
                label={'Delete ' + record.title}
                disabled={action.busy}
                onPress={() =>
                  void action.run(async () => {
                    await api.remove('/bounties/' + record.id);
                    await query.refetch();
                  }, 'Draft removed.')
                }
              />
            </View>
          ) : (
            record.status === 'changes_requested' && (
              <AppButton label={'Revise ' + record.title} onPress={() => setRevising(record.id)} />
            )
          )}
        </Card>
      ))}
      <ActionMessage action={action} />
    </View>
  );
}

function SourceForm({
  api,
  source,
  cancel,
  refresh,
  prepareEmail,
  onSubmitted,
}: {
  api: ConnectedClient;
  source?: Bounty;
  cancel?: () => void;
  refresh: () => Promise<unknown>;
  prepareEmail: (draft: BountyEmailDraft) => void;
  onSubmitted?: () => void;
}) {
  const parsedLoc = parseBountyLocation(source?.region);
  const [title, setTitle] = useState(source?.title ?? '');
  const [url, setUrl] = useState(source?.url ?? '');
  const [regionChoice, setRegionChoice] = useState(parsedLoc.regionChoice);
  const [cityStateChoice, setCityStateChoice] = useState(parsedLoc.cityStateChoice);
  const [locationReasoning, setLocationReasoning] = useState(parsedLoc.locationReasoning);
  const [prizePool, setPrizePool] = useState(source?.prizePool ?? '');
  const [mission, setMission] = useState(source?.mission ?? '');
  const [note, setNote] = useState(source?.note ?? '');
  const [liveCheck, setLiveCheck] = useState<{
    url: string;
    result: SourceLinkVerificationResult;
  } | null>(null);
  const pending = useRef<{ content: string; key: string } | null>(null);
  const [startingVersion] = useState(source?.version);
  const [startingStatus] = useState(source?.status);
  const action = useAction();
  const verification = useAction();

  const formattedRegion = formatBountyLocation(regionChoice, cityStateChoice, locationReasoning);
  const syncCheck = verifySourceLink(url);
  const activeCheck = liveCheck && liveCheck.url === url.trim() ? liveCheck.result : syncCheck;
  const cityStateOptions = getCityStateOptionsForRegion(regionChoice);

  const fields = {
    title: title.trim(),
    url: activeCheck.normalizedUrl ?? url.trim(),
    region: formattedRegion,
    prizePool: prizePool.trim(),
    mission: mission.trim(),
    note: note.trim(),
  };
  const changed =
    source && (source.version !== startingVersion || source.status !== startingStatus);

  async function verifyCurrentLink() {
    const clean = url.trim();
    if (!isSubmittableSourceLink(verifySourceLink(clean))) {
      setLiveCheck(null);
      return;
    }
    const checked = await verifySourceLinkLive(clean, {
      checkIndex: (normalizedUrl) =>
        api.post<SourceIndexResult>('/bounties/verify-link', { url: normalizedUrl }),
    });
    setLiveCheck({ url: clean, result: checked });
  }

  async function saveOrSubmit(submitNow: boolean) {
    let record: Bounty;
    if (source) {
      try {
        record = await api.patch<Bounty>('/bounties/' + source.id, {
          ...fields,
          version: startingVersion,
          submit: submitNow,
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) await refresh();
        throw error;
      }
    } else {
      const mode = submitNow ? 'submit' : 'draft';
      const content = JSON.stringify({ ...fields, mode });
      if (pending.current?.content !== content) pending.current = { content, key: randomUUID() };
      record = await api.post<Bounty>('/bounties', {
        ...fields,
        mode,
        requestKey: pending.current.key,
      });
      pending.current = null;
      setTitle('');
      setUrl('');
      setRegionChoice('');
      setCityStateChoice('');
      setLocationReasoning('');
      setPrizePool('');
      setMission('');
      setNote('');
      setLiveCheck(null);
    }
    if (submitNow) {
      prepareEmail(
        buildBountyEmailDraft(record, { receiptId: record.id, verifiedStatus: activeCheck.status })
      );
    }
    await refresh();
    onSubmitted?.();
  }

  const locationValid =
    Boolean(regionChoice) &&
    Boolean(cityStateChoice) &&
    (cityStateChoice !== BOUNTY_LOCATION_OTHER_NONE || Boolean(locationReasoning.trim()));

  const invalid =
    Boolean(changed) ||
    !fields.title ||
    !isSubmittableSourceLink(activeCheck) ||
    !locationValid ||
    !fields.note;

  return (
    <>
      <AppInput
        label={source ? 'Revised source title' : 'Source title'}
        value={title}
        onChangeText={setTitle}
        maxLength={120}
      />
      <AppInput
        label={source ? 'Revised source HTTPS link' : 'Source HTTPS link'}
        value={url}
        onChangeText={(value) => {
          setUrl(value);
          setLiveCheck(null);
        }}
        autoCapitalize="none"
        keyboardType="url"
        maxLength={2048}
      />
      <View style={actionStyles.row}>
        <AppButton
          label="Verify link"
          size="sm"
          isLoading={verification.busy}
          disabled={verification.busy || !isSubmittableSourceLink(syncCheck)}
          onPress={() => void verification.run(verifyCurrentLink)}
        />
        {url.trim().length > 0 ? (
          <StatusBadge
            label={activeCheck.badgeLabel}
            variant={
              activeCheck.status === 'confirmed'
                ? 'verified'
                : isSubmittableSourceLink(activeCheck)
                  ? 'pending'
                  : 'failure'
            }
          />
        ) : null}
      </View>
      <ActionMessage action={verification} />
      <ProjectSelectDropdown
        label="Region"
        mode="single"
        options={BOUNTY_REGION_OPTIONS}
        value={regionChoice}
        placeholder="Select a region"
        onChange={(nextRegion) => {
          setRegionChoice(nextRegion);
          const allowed = getCityStateOptionsForRegion(nextRegion);
          if (!allowed.includes(cityStateChoice)) {
            setCityStateChoice('');
            setLocationReasoning('');
          }
        }}
      />
      <ProjectSelectDropdown
        label="City / state"
        mode="single"
        options={cityStateOptions}
        value={cityStateChoice}
        disabled={!regionChoice}
        placeholder={regionChoice ? 'Select city, state, or Other / None' : 'Choose a region first'}
        onChange={(nextCity) => {
          setCityStateChoice(nextCity);
          if (nextCity !== BOUNTY_LOCATION_OTHER_NONE) setLocationReasoning('');
        }}
      />
      {cityStateChoice === BOUNTY_LOCATION_OTHER_NONE ? (
        <AppInput
          label="Location reasoning"
          value={locationReasoning}
          onChangeText={setLocationReasoning}
          maxLength={120}
        />
      ) : null}
      <AppInput label="Prize pool" value={prizePool} onChangeText={setPrizePool} maxLength={160} />
      <AppButton label="Not published" size="sm" onPress={() => setPrizePool('Not published')} />
      <AppInput label="Mission" value={mission} onChangeText={setMission} maxLength={500} />
      <AppInput
        label={source ? 'Revised explanation' : 'Why this source belongs in Grantum'}
        value={note}
        onChangeText={setNote}
        multiline
        maxLength={500}
      />
      {Boolean(changed) && (
        <AppText accessibilityRole="alert" color="failureText">
          This submission changed while you were editing. Copy any changes you want to keep before
          closing this revision.
        </AppText>
      )}
      <View style={actionStyles.row}>
        <AppButton
          label={
            source ? (source.status === 'draft' ? 'Save draft' : 'Save changes') : 'Save draft'
          }
          disabled={invalid || action.busy}
          isLoading={action.busy}
          onPress={() => void action.run(() => saveOrSubmit(false), 'Source draft saved.')}
        />
        <AppButton
          label={
            source
              ? source.status === 'draft'
                ? 'Submit For Bounty'
                : 'Resubmit for review'
              : 'Submit For Bounty'
          }
          variant="primary"
          isLoading={action.busy}
          disabled={invalid || action.busy}
          onPress={() =>
            void action.run(
              () => saveOrSubmit(true),
              `Source submitted and email drafted to ${GRANTUM_BOUNTY_EMAIL}.`
            )
          }
        />
        {cancel && <AppButton label="Cancel revision" onPress={cancel} disabled={action.busy} />}
      </View>
      <ActionMessage action={action} />
    </>
  );
}

function ReviewSource({
  api,
  source,
  refresh,
}: {
  api: ConnectedClient;
  source: Bounty;
  refresh: () => Promise<unknown>;
}) {
  const [note, setNote] = useState('');
  const action = useAction();
  const actions: { label: string; status: Exclude<BountyStatus, 'pending'> }[] = [
    { label: 'Approve source', status: 'approved' },
    { label: 'Request changes', status: 'changes_requested' },
    { label: 'Decline source', status: 'rejected' },
  ];
  return (
    <>
      <AppInput label="Moderation note" value={note} onChangeText={setNote} maxLength={500} />
      <View style={actionStyles.row}>
        {actions.map(({ status, label }) => (
          <AppButton
            key={status}
            label={label}
            disabled={!note.trim() || action.busy}
            onPress={() =>
              void action.run(async () => {
                try {
                  await api.post('/staff/bounties/' + source.id + '/review', {
                    status,
                    note,
                    version: source.version,
                  });
                } catch (error) {
                  if (error instanceof ApiError && error.status === 409) await refresh();
                  throw error;
                }
                await refresh();
              })
            }
          />
        ))}
      </View>
      <ActionMessage action={action} />
    </>
  );
}

export function InboxPane({ api, scope }: Props) {
  const action = useAction();
  const query = useQuery({
    queryKey: [...scope, 'inbox'],
    queryFn: () => api.get<Notice[]>('/notifications'),
  });
  return (
    <View style={actionStyles.block}>
      <AppText variant="h2">Inbox</AppText>
      <QueryMessage
        pending={query.isPending}
        error={query.error}
        retry={() => void query.refetch()}
      />
      {query.data?.length === 0 && <AppText>No notifications yet.</AppText>}
      {query.data?.map((item) => (
        <Card key={item.id}>
          <AppText>{item.message}</AppText>
          <AppText color="muted">
            {new Date(item.createdAt).toLocaleDateString()}
            {item.read ? ' · Read' : ' · Unread'}
          </AppText>
          {!item.read && (
            <AppButton
              label="Mark as read"
              disabled={action.busy}
              onPress={() =>
                void action.run(async () => {
                  await api.post('/notifications/' + item.id + '/read');
                  await query.refetch();
                })
              }
            />
          )}
        </Card>
      ))}
      <ActionMessage action={action} />
    </View>
  );
}

export function SettingsPane({
  api,
  member,
  refresh,
}: {
  api: ConnectedClient;
  member: Session;
  refresh: () => Promise<unknown>;
}) {
  const action = useAction();
  const [name, setName] = useState(member.displayName);
  const [confirmDelete, setConfirmDelete] = useState(false);
  return (
    <Card>
      <AppText variant="h2">Settings</AppText>
      <AppText color="muted">Grantum account ID</AppText>
      <AppText selectable>{member.id}</AppText>
      <AppInput label="Display name" value={name} onChangeText={setName} maxLength={120} />
      <AppButton
        label="Save display name"
        variant="primary"
        isLoading={action.busy}
        disabled={!name.trim() || name.trim() === member.displayName}
        onPress={() =>
          void action.run(async () => {
            await api.patch('/auth/me', { displayName: name.trim() });
            await refresh();
          }, 'Account settings saved.')
        }
      />
      {(member.analyticsAvailable || member.analyticsOptIn) && (
        <AppButton
          label={member.analyticsOptIn ? 'Stop sharing usage analytics' : 'Share usage analytics'}
          disabled={action.busy}
          onPress={() =>
            void action.run(async () => {
              await api.patch('/auth/me', {
                displayName: member.displayName,
                analyticsOptIn: !member.analyticsOptIn,
              });
              await refresh();
            })
          }
        />
      )}
      <AppButton
        label="Export account data"
        variant="outline"
        disabled={action.busy}
        onPress={() =>
          void action.run(async () => {
            const payload = await api.exportAccount();
            await downloadAccountJson(JSON.stringify(payload, null, 2));
          }, 'Account data export ready.')
        }
      />
      {!confirmDelete ? (
        <AppButton
          label="Delete account"
          variant="outline"
          disabled={action.busy}
          onPress={() => setConfirmDelete(true)}
        />
      ) : (
        <View style={actionStyles.row}>
          <AppButton
            label="Confirm permanent account deletion"
            variant="primary"
            disabled={action.busy}
            onPress={() =>
              void action.run(async () => {
                await api.deleteAccount();
                await refresh();
              }, 'Account deleted.')
            }
          />
          <AppButton
            label="Cancel deletion"
            variant="ghost"
            disabled={action.busy}
            onPress={() => setConfirmDelete(false)}
          />
        </View>
      )}
      <ActionMessage action={action} />
    </Card>
  );
}
