import {
  computeWorkbenchCompletionPct,
  deriveDashboardPipeline,
  getCompleteProjectProfiles,
  hasAnyPipelineProgress,
  resolveActiveDashboardDraft,
} from '../src/utils/dashboardStats';
import { filterGrants } from '../src/utils/filters';
import { emptyWorkbench, upsertWorkbenchSection } from '../src/utils/drafting';
import {
  addApplication,
  createDraftApplication,
  emptyWorkspace,
  saveProject,
} from '../src/utils/workspace';
import { DEFAULT_REQUIRED_SECTIONS } from '../src/config/constants';
import type { Grant } from '../src/types/grant';

const assert = {
  equal(actual: unknown, expected: unknown) {
    if (actual !== expected) {
      throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  },
};

const longField = (prefix: string) =>
  `${prefix} ` +
  'verified field detail for municipal telemetry infrastructure deployment across underserved water districts '.repeat(
    3
  );

let ws = saveProject(emptyWorkspace(), {
  projectId: 'p-incomplete',
  revisionId: 'r-inc-1',
  name: 'Incomplete Project',
  kind: 'startup',
  authorId: 'Tester',
  createdAt: '2026-11-28T00:00:00Z',
  summary: 'Incomplete starter profile',
  fields: {
    mission: longField('mission'),
    problem: '',
    solution: '',
    beneficiaries: '',
    budget: '',
    region: 'Global',
    entityType: 'For-profit Startup (C-Corp / LLC)',
    teamLead: '',
  },
});

ws = saveProject(ws, {
  projectId: 'p-complete',
  revisionId: 'r-comp-1',
  name: 'Complete Water Telemetry',
  kind: 'startup',
  authorId: 'Tester',
  createdAt: '2026-11-28T00:05:00Z',
  summary: 'All profile fields completed',
  fields: {
    mission: longField('mission'),
    problem: longField('problem'),
    solution: longField('solution'),
    beneficiaries: longField('beneficiaries'),
    budget: longField('budget'),
    region: 'Global, East Europe',
    entityType: 'For-profit Startup (C-Corp / LLC)',
    teamLead: 'Alex Rivera, Principal Systems Lead',
  },
});

const seededApp = createDraftApplication({
  id: 'app-seeded',
  grantId: '1',
  project: ws.projects[1],
  outputs: ['application'],
  updatedAt: '2026-11-28T00:10:00Z',
});
ws = addApplication(ws, seededApp);

const sampleGrants: Grant[] = [
  {
    id: '1',
    title: 'Climate Resilience Infrastructure',
    funder: 'Northstar Foundation',
    deadline: '28 days',
    amount: '$250k',
    matchPct: 94,
    region: 'Global · Infrastructure',
    summary: 'Summary',
  },
  {
    id: '2',
    title: 'Low Match Grant',
    funder: 'Test Fund',
    deadline: '40 days',
    amount: '$50k',
    matchPct: 68,
    region: 'CIS · Technology',
    summary: 'Summary 2',
  },
];

// Given fresh user with no started/saved/visited progress, When deriving stats, Then all stages are 0 and activeDraft is null
const emptyPipeline = deriveDashboardPipeline({
  workspace: ws,
  workbenchMap: {},
  savedGrantIds: [],
  visitedGrants: {},
  userStartedApplicationIds: [],
  awardedApplicationIds: [],
});
assert.equal(hasAnyPipelineProgress(emptyPipeline), false);
assert.equal(
  JSON.stringify(emptyPipeline),
  JSON.stringify([
    { label: 'Discovery', count: 0 },
    { label: 'Saved', count: 0 },
    { label: 'Draft', count: 0 },
    { label: 'Audit', count: 0 },
    { label: 'Ready', count: 0 },
    { label: 'Awarded', count: 0 },
  ])
);
assert.equal(
  resolveActiveDashboardDraft({
    workspace: ws,
    workbenchMap: {},
    activeChosenApplicationId: null,
    grants: sampleGrants,
    defaultRequiredSections: DEFAULT_REQUIRED_SECTIONS,
  }),
  null
);
console.info(
  'PASS Given no user actions When computing dashboard stats Then pipeline is hidden and no draft is assumed'
);

// Given >75% visit, saved grant, half-complete authored draft, When computing stats and progress, Then counts and percentage match real user work
let partialWork = emptyWorkbench();
for (const title of ['Mission', 'Pain', 'Solution']) {
  partialWork = upsertWorkbenchSection(partialWork, {
    title,
    text: 'Authored section content for ' + title,
  });
}
assert.equal(computeWorkbenchCompletionPct(partialWork, DEFAULT_REQUIRED_SECTIONS), 50);

const activePipeline = deriveDashboardPipeline({
  workspace: ws,
  workbenchMap: { 'slot:p-complete:1': partialWork },
  savedGrantIds: ['2'],
  visitedGrants: {
    '1': { matchPct: 94, visitedAt: '2026-11-28T01:00:00Z' },
    '2': { matchPct: 68, visitedAt: '2026-11-28T01:05:00Z' },
  },
  userStartedApplicationIds: ['app-seeded'],
  awardedApplicationIds: [],
});
assert.equal(hasAnyPipelineProgress(activePipeline), true);
assert.equal(
  JSON.stringify(activePipeline),
  JSON.stringify([
    { label: 'Discovery', count: 1 },
    { label: 'Saved', count: 1 },
    { label: 'Draft', count: 1 },
    { label: 'Audit', count: 0 },
    { label: 'Ready', count: 0 },
    { label: 'Awarded', count: 0 },
  ])
);

const activeDraft = resolveActiveDashboardDraft({
  workspace: ws,
  workbenchMap: { 'slot:p-complete:1': partialWork },
  activeChosenApplicationId: 'app-seeded',
  grants: sampleGrants,
  defaultRequiredSections: DEFAULT_REQUIRED_SECTIONS,
});
assert.equal(activeDraft?.title, 'Climate Resilience Infrastructure');
assert.equal(activeDraft?.completionPct, 50);
console.info(
  'PASS Given visited >75%, saved opportunity, and 3/6 authored sections When resolved Then real Discovery/Saved/Draft counts and 50% progress return'
);

// Given mixed complete/incomplete project profiles and Saved filter, When evaluated, Then only complete profiles and saved grants match
const completeOnly = getCompleteProjectProfiles(ws, {});
assert.equal(completeOnly.length, 1);
assert.equal(completeOnly[0].id, 'p-complete');

const savedFiltered = filterGrants(sampleGrants, { savedOnly: true, savedGrantIds: ['2'] });
assert.equal(savedFiltered.length, 1);
assert.equal(savedFiltered[0].id, '2');
console.info(
  'PASS Given complete-only switcher filter and saved-only search filter When evaluated Then incomplete profiles and unsaved grants are excluded'
);
