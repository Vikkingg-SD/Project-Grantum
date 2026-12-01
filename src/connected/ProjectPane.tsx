import { useRef, useState } from 'react';
import { randomUUID } from 'expo-crypto';
import { View, type TextInput } from 'react-native';
import { getDocumentAsync } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppButton } from '@/components/atoms/AppButton';
import { AppInput } from '@/components/atoms/AppInput';
import { AppText } from '@/components/atoms/AppText';
import { StatusBadge } from '@/components/atoms/StatusBadge';
import { useLayoutMetrics } from '@/hooks/useLayoutMetrics';
import { styles } from '@/screens/workspacePageStyles';
import { actionStyles, ActionMessage, Card, QueryMessage, useAction } from './ui';
import {
  uuidPattern,
  type ConnectedClient,
  type DocumentInfo,
  type Member,
  type Project,
  type ProjectInput,
} from './api';
import { ProjectHistoryCard } from './ProjectHistoryCard';

type Props = { api: ConnectedClient; scope: readonly string[] };
const emptyProject = { name: '', description: '', region: '', legalEntity: '' };
const fields = [
  ['name', 'Project name', 120],
  ['description', 'Project description', 8000],
  ['region', 'Region', 120],
  ['legalEntity', 'Legal entity', 120],
] as const;
type ProjectField = (typeof fields)[number][0];

export function ProjectPane({
  api,
  scope,
  preferredProjectId,
}: Props & { preferredProjectId?: string }) {
  const { mobile } = useLayoutMetrics();
  const [selection, setSelection] = useState<string>();
  const inputs = useRef<Partial<Record<ProjectField, TextInput | null>>>({});
  const creation = useRef<{ content: string; key: string } | null>(null);
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: [...scope, 'projects'],
    queryFn: () => api.get<Project[]>('/projects'),
  });
  const items = query.data;
  const selectedId =
    selection ?? preferredProjectId ?? (items?.find((item) => !item.archived)?.id || '');
  const project = items?.find((item) => item.id === selectedId);
  const completed = project ? fields.filter(([key]) => project[key].trim()).length : 0;
  async function save(
    input: ProjectInput,
    existing?: Project,
    archived = false,
    changeSummary = ''
  ) {
    if (!existing) {
      const content = JSON.stringify(input);
      if (creation.current?.content !== content) creation.current = { content, key: randomUUID() };
    }
    const current = existing
      ? await api.patch<Project>('/projects/' + existing.id, {
          ...input,
          version: existing.version,
          archived,
          changeSummary,
        })
      : await api.post<Project>('/projects', { ...input, requestKey: creation.current?.key });
    if (!existing) creation.current = null;
    cache.setQueryData<Project[]>([...scope, 'projects'], (records = []) =>
      records.some((item) => item.id === current.id)
        ? records.map((item) => (item.id === current.id ? current : item))
        : [...records, current]
    );
    await cache.invalidateQueries({ queryKey: [...scope, 'project-revisions', current.id] });
    setSelection(current.id);
  }
  return (
    <View style={styles.pageContent} testID="connected-project-profile">
      <AppText variant="h2">Project Profile</AppText>
      <AppText color="muted">
        Keep reusable project details, documents, and team access together.
      </AppText>
      <QueryMessage
        pending={query.isPending}
        error={query.error}
        retry={() => void query.refetch()}
      />
      {items && (
        <View style={[styles.columns, !mobile && styles.desktopColumns]}>
          <View style={[styles.sideColumn, !mobile && styles.desktopSidebar]}>
            <Card>
              <AppText variant="h3">Your projects</AppText>
              <View style={actionStyles.row}>
                {items.map((item) => (
                  <AppButton
                    key={item.id}
                    label={item.name + (item.archived ? ' (Archived)' : '')}
                    selected={item.id === selectedId}
                    variant="outline"
                    size="sm"
                    onPress={() => setSelection(item.id)}
                  />
                ))}
                <AppButton
                  label="New project"
                  variant="outline"
                  size="sm"
                  selected={!selectedId}
                  onPress={() => setSelection('')}
                />
              </View>
            </Card>
            {project && (
              <Card>
                <AppText variant="h3">Profile checklist</AppText>
                <View style={actionStyles.row}>
                  <StatusBadge
                    label={project.profileComplete ? 'Profile complete' : 'Review required'}
                    variant={project.profileComplete ? 'verified' : 'pending'}
                  />
                </View>
                <AppText color="muted">
                  {completed} of {fields.length} required fields saved.
                </AppText>
                {fields.map(([key, label]) => (
                  <View key={key} style={styles.rowBetween}>
                    <AppButton
                      label={'Edit ' + label.toLowerCase()}
                      size="sm"
                      variant="ghost"
                      onPress={() => inputs.current[key]?.focus()}
                    />
                    <AppText color={project[key].trim() ? 'verified' : 'pending'} variant="caption">
                      {project[key].trim() ? 'Complete' : 'Needs detail'}
                    </AppText>
                  </View>
                ))}
              </Card>
            )}
          </View>
          <View style={styles.mainColumn}>
            {Boolean(selectedId) && !project && (
              <AppText accessibilityRole="alert" color="failureText">
                This project is unavailable.
              </AppText>
            )}
            <ProjectForm
              key={project?.id ?? 'new'}
              project={project}
              save={save}
              setInput={(key, input) => {
                inputs.current[key] = input;
              }}
            />
            {project && (
              <>
                <ProjectHistoryCard
                  key={project.id + ':history'}
                  api={api}
                  scope={scope}
                  project={project}
                />
                <ProjectTeam key={project.id + ':team'} api={api} scope={scope} project={project} />
                <ProjectDocuments
                  key={project.id + ':documents'}
                  api={api}
                  scope={scope}
                  project={project}
                />
              </>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

function ProjectForm({
  project,
  save,
  setInput,
}: {
  project?: Project;
  setInput: (key: ProjectField, input: TextInput | null) => void;
  save: (
    input: ProjectInput,
    existing?: Project,
    archived?: boolean,
    changeSummary?: string
  ) => Promise<void>;
}) {
  const initial = project
    ? {
        name: project.name,
        description: project.description,
        region: project.region,
        legalEntity: project.legalEntity,
      }
    : emptyProject;
  const [edit, setEdit] = useState<{ fields: ProjectInput; version?: number } | null>(null);
  const [changeSummary, setChangeSummary] = useState('');
  const draft = edit?.fields ?? initial;
  const conflict = Boolean(edit && project && edit.version !== project.version);
  const [checked, setChecked] = useState(false);
  const action = useAction();
  const editable = !project || (!project.archived && ['owner', 'editor'].includes(project.role));
  const missing = fields.filter(([key]) => !draft[key].trim()).map(([, label]) => label);
  return (
    <Card>
      <AppText variant="h3">{project ? 'Project details' : 'New project'}</AppText>
      {project?.projectType && <AppText>Project type · {project.projectType}</AppText>}
      {project?.projectRole && <AppText>Your role · {project.projectRole}</AppText>}
      {project && (
        <AppText color="muted">
          {project.projectRole ? 'Workspace access' : 'Role'} · {project.role} · Version{' '}
          {project.version}
        </AppText>
      )}
      {fields.map(([key, label, max]) => (
        <AppInput
          key={key}
          inputRef={(input) => setInput(key, input)}
          label={label}
          value={draft[key]}
          maxLength={max}
          editable={editable}
          multiline={key === 'description'}
          style={key === 'description' && actionStyles.multiline}
          onChangeText={(text) => {
            setEdit({
              fields: { ...draft, [key]: text },
              version: edit ? edit.version : project?.version,
            });
            setChecked(false);
          }}
        />
      ))}
      {Boolean(project && editable) && (
        <AppInput
          label="Change summary"
          placeholder="Optional note for this profile revision"
          value={changeSummary}
          maxLength={240}
          onChangeText={setChangeSummary}
        />
      )}
      <View style={actionStyles.row}>
        {editable && (
          <AppButton
            label={project ? 'Save profile' : 'Create project'}
            variant="primary"
            disabled={!draft.name.trim() || conflict || (Boolean(project) && !edit)}
            isLoading={action.busy}
            onPress={() =>
              void action.run(async () => {
                await save(draft, project, false, changeSummary.trim());
                setEdit(null);
                setChangeSummary('');
              }, 'Project saved.')
            }
          />
        )}
        <AppButton label="Check profile fields" onPress={() => setChecked(true)} />
        {project?.role === 'owner' && (
          <AppButton
            label={project.archived ? 'Restore project' : 'Archive project'}
            disabled={action.busy}
            onPress={() => void action.run(() => save(initial, project, !project.archived))}
          />
        )}
      </View>
      {conflict && (
        <AppText accessibilityRole="alert" color="failureText">
          A newer profile is saved. Your edits are still here.
        </AppText>
      )}
      {edit && (
        <AppButton
          label="Discard profile edits"
          onPress={() => setEdit(null)}
          disabled={action.busy}
        />
      )}
      {checked && (
        <AppText accessibilityLiveRegion="polite">
          {missing.length ? 'Missing · ' + missing.join(', ') : 'All profile fields are filled.'}
        </AppText>
      )}
      <ActionMessage action={action} />
    </Card>
  );
}

function ProjectTeam({ api, scope, project }: Props & { project: Project }) {
  const [accountId, setAccountId] = useState('');
  const [role, setRole] = useState<'editor' | 'reviewer' | 'viewer'>('viewer');
  const action = useAction();
  const query = useQuery({
    queryKey: [...scope, 'members', project.id],
    queryFn: () => api.get<Member[]>('/projects/' + project.id + '/members'),
  });
  const changeable = project.role === 'owner' && !project.archived;
  const path = '/projects/' + project.id + '/members';
  return (
    <Card>
      <AppText variant="h3">Team</AppText>
      <QueryMessage
        pending={query.isPending}
        error={query.error}
        retry={() => void query.refetch()}
      />
      {query.data?.map((member) => (
        <View key={member.id} style={actionStyles.row}>
          <AppText>
            {member.displayName} · {member.role}
          </AppText>
          {changeable && member.role !== 'owner' && (
            <AppButton
              label={'Remove ' + member.displayName}
              size="sm"
              disabled={action.busy}
              onPress={() =>
                void action.run(async () => {
                  await api.remove(path + '/' + member.id);
                  await query.refetch();
                }, 'Project access removed.')
              }
            />
          )}
        </View>
      ))}
      {changeable && (
        <>
          <AppInput
            label="Member’s Grantum account ID"
            value={accountId}
            onChangeText={setAccountId}
            autoCapitalize="none"
            maxLength={36}
          />
          <View style={actionStyles.row}>
            {(['viewer', 'editor', 'reviewer'] as const).map((item) => (
              <AppButton
                key={item}
                label={item}
                selected={item === role}
                variant="outline"
                onPress={() => setRole(item)}
              />
            ))}
          </View>
          <AppButton
            label="Save member access"
            disabled={!uuidPattern.test(accountId.trim()) || action.busy}
            onPress={() =>
              void action.run(async () => {
                await api.post(path, { accountId: accountId.trim(), role });
                setAccountId('');
                await query.refetch();
              }, 'Project access updated.')
            }
          />
        </>
      )}
      <ActionMessage action={action} />
    </Card>
  );
}

function ProjectDocuments({ api, scope, project }: Props & { project: Project }) {
  const [preview, setPreview] = useState<{ id: string; text: string }>();
  const action = useAction();
  const path = '/projects/' + project.id + '/documents';
  const query = useQuery({
    queryKey: [...scope, 'documents', project.id],
    queryFn: () => api.get<DocumentInfo[]>(path),
  });
  const writable = !project.archived && ['owner', 'editor'].includes(project.role);
  async function upload() {
    const picked = await getDocumentAsync({
      type: ['text/plain', 'text/markdown'],
      copyToCacheDirectory: false,
    });
    if (picked.canceled) return;
    const asset = picked.assets[0];
    if (
      !asset ||
      typeof asset.size !== 'number' ||
      asset.size > 100000 ||
      !/\.(txt|md)$/i.test(asset.name)
    ) {
      throw new Error('Choose a .txt or .md file below 100 KB.');
    }
    const text = asset.file ? await asset.file.text() : await new File(asset.uri).text();
    await api.post(path, {
      name: asset.name.replace(/\.(TXT|MD)$/i, (extension) => extension.toLowerCase()),
      text,
    });
    await query.refetch();
  }
  return (
    <Card>
      <AppText variant="h3">Project documents</AppText>
      <QueryMessage
        pending={query.isPending}
        error={query.error}
        retry={() => void query.refetch()}
      />
      {query.data?.length === 0 && <AppText>No project documents yet.</AppText>}
      {query.data?.map((doc) => (
        <View key={doc.id} style={actionStyles.block}>
          <View style={actionStyles.row}>
            <AppButton
              label={(preview?.id === doc.id ? 'Close ' : 'Open ') + doc.name}
              onPress={() =>
                void action.run(async () => {
                  if (preview?.id === doc.id) setPreview(undefined);
                  else setPreview(await api.get<{ id: string; text: string }>(path + '/' + doc.id));
                })
              }
              disabled={action.busy}
            />
            {writable && (
              <AppButton
                label={'Remove ' + doc.name}
                disabled={action.busy}
                onPress={() =>
                  void action.run(async () => {
                    await api.remove(path + '/' + doc.id);
                    setPreview(undefined);
                    await query.refetch();
                  }, 'Document removed.')
                }
              />
            )}
          </View>
          {preview?.id === doc.id && <AppText selectable>{preview.text}</AppText>}
        </View>
      ))}
      {writable && (
        <AppButton
          label="Attach text document"
          onPress={() => void action.run(upload)}
          isLoading={action.busy}
        />
      )}
      {writable && <AppText color="muted">Accepts .txt and .md files up to 100 KB.</AppText>}
      <ActionMessage action={action} />
    </Card>
  );
}
