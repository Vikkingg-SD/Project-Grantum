import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';

const require = createRequire(import.meta.url);
const backend = 'http://127.0.0.1:5050';
const auth = 'http://127.0.0.1:59099';
const webPort = process.env.GRANTUM_CONNECTED_WEB_PORT || '8081';
assert(/^\d{4,5}$/.test(webPort) && Number(webPort) <= 65535, 'Valid local Metro port');
const site = 'http://127.0.0.1:' + webPort;
const output = process.env.GRANTUM_CONNECTED_ARTIFACTS;
const checks = [];
const diagnostics = [];
const children = [];

const env = {
  ...process.env,
  CI: '1',
  EXPO_NO_DOTENV: '1',
  EXPO_NO_TELEMETRY: '1',
  EXPO_PUBLIC_DATA_SOURCE: 'api',
  EXPO_PUBLIC_API_BASE_URL: backend,
  EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'demo-grantum-local',
  EXPO_PUBLIC_FIREBASE_EMULATOR_ORIGIN: auth,
  EXPO_PUBLIC_FIREBASE_API_KEY: 'demo-grantum-local',
  GRANTUM_ALLOWED_ORIGINS: site,
};

function start(command, args, name, cwd = process.cwd()) {
  const child = spawn(command, args, {
    env,
    cwd,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  let tail = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      tail = (tail + String(chunk)).slice(-3000);
    });
  }
  return () => ({ name, tail, code: child.exitCode });
}

async function awaitService(url, service, timeoutMs = 60000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (service?.().code !== null && service?.().code !== undefined) {
      throw new Error(JSON.stringify(service()));
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1800) });
      if (response.ok) return;
    } catch {}
    await delay(500);
  }
  throw new Error('Timed out waiting for ' + url + ' ' + JSON.stringify(service?.()));
}

async function emailIdentity(email, password, method) {
  const response = await fetch(
    auth + '/identitytoolkit.googleapis.com/v1/accounts:' + method + '?key=demo-grantum-local',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    }
  );
  assert(response.ok, 'Firebase emulator ' + method);
  const identity = await response.json();
  return { password, email, token: identity.idToken };
}

function credentials() {
  return emailIdentity(randomUUID() + '@example.test', randomUUID(), 'signUp');
}

async function requestApi(route, token, method = 'GET', body) {
  const response = await fetch(backend + '/api/v1' + route, {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  });
  assert(response.ok, method + ' ' + route + ' returned ' + response.status);
  return response.status === 204 ? null : response.json();
}

async function rawRequestApi(route, token, method = 'GET', body) {
  return fetch(backend + '/api/v1' + route, {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  });
}

async function staffFixture(projectPython) {
  const identity = await credentials();
  const account = await requestApi('/auth/session', identity.token, 'POST', {});
  await requestApi('/auth/onboarding', identity.token, 'POST', {
    displayName: 'Grantum Staff Verifier',
    project: { name: 'Staff Ops Project', projectType: 'NGO', projectRole: 'Founder' },
  });
  const code = [
    'import os, sys, psycopg',
    'from sqlalchemy.engine import make_url',
    'from manage import environment, load',
    "values = environment(load(), 'grantum_test') if os.name == 'nt' else os.environ",
    "url = make_url(values['GRANTUM_MIGRATION_URL'])",
    "assert values['GRANTUM_MODE'] == 'local'",
    "assert (url.host, url.port) == ('127.0.0.1', 55432)",
    "assert url.database in ('grantum', 'grantum_test')",
    "with psycopg.connect(url.set(drivername='postgresql').render_as_string(hide_password=False)) as db:",
    "    assert db.execute('UPDATE accounts SET staff = TRUE WHERE id = %s', (sys.argv[1],)).rowcount == 1",
  ].join('\n');
  const result = spawnSync(path.resolve(projectPython), ['-c', code, account.id], {
    cwd: path.resolve('backend'),
    env,
    windowsHide: true,
    timeout: 10000,
  });
  assert.equal(result.status, 0, 'Local staff fixture provisioning');
  return identity;
}

function inspect(page) {
  page.on('pageerror', (error) => diagnostics.push(error.message.split('\n')[0]));
  page.on('console', (message) => {
    if (
      /\[object Object\]|Invalid hook|maximum update depth|Encountered two children/.test(
        message.text()
      )
    ) {
      diagnostics.push(message.text().slice(0, 160));
    }
  });
}

function button(page, name) {
  return page.getByRole('button', { name, exact: !(name instanceof RegExp) }).last();
}

function tab(page, name) {
  return page.getByRole('tab', { name, exact: true }).last();
}

async function capture(page, file) {
  if (!output) return;
  await page.screenshot({ path: path.join(output, file) });
}

async function assertFits(page, label = 'viewport') {
  let last = { delta: 0, offenders: [] };
  await expect
    .poll(
      async () => {
        last = await page.evaluate(() => {
          const vw = globalThis.innerWidth;
          const sw = globalThis.document.documentElement.scrollWidth;
          if (sw <= vw + 1) return { delta: sw - vw, offenders: [] };
          const offenders = [];
          for (const el of Array.from(globalThis.document.querySelectorAll('*'))) {
            const r = el.getBoundingClientRect();
            if (r.right > vw + 1 && r.width > 0 && r.height > 0) {
              offenders.push({
                tag: el.tagName,
                role: el.getAttribute('role'),
                testId: el.getAttribute('data-testid'),
                right: Math.round(r.right),
                width: Math.round(r.width),
                text: (el.textContent || '').trim().slice(0, 60),
              });
              if (offenders.length >= 6) break;
            }
          }
          return { delta: sw - vw, offenders };
        });
        return last.delta <= 1;
      },
      { timeout: 3000 }
    )
    .toBe(true)
    .catch((error) => {
      throw new Error(
        `${label} horizontal overflow delta=${last.delta}: ${JSON.stringify(last.offenders)}`,
        { cause: error }
      );
    });
}

async function assertKeyframesClean(page, label = 'page') {
  const broken = await page.evaluate(() => {
    const hits = [];
    for (const sheet of Array.from(globalThis.document.styleSheets)) {
      try {
        for (const rule of Array.from(sheet.cssRules || [])) {
          if (
            rule instanceof globalThis.CSSKeyframesRule &&
            rule.cssText.includes('[object Object]')
          ) {
            hits.push(rule.name + ': ' + rule.cssText);
          }
        }
      } catch {
        // Ignore cross-origin sheets if any.
      }
    }
    return hits;
  });
  assert.deepEqual(broken, [], `${label} CSSKeyframesRule contains invalid [object Object]`);
}

async function dismissSupportModalIfOpen(page) {
  const remindLater = page.getByRole('button', { name: 'Remind me in 3 days', exact: true });
  try {
    await remindLater.last().waitFor({ state: 'visible', timeout: 1500 });
    await remindLater.last().click();
  } catch {
    const notNow = page.getByRole('button', { name: 'Not now', exact: true });
    if (
      await notNow
        .last()
        .isVisible()
        .catch(() => false)
    ) {
      await notNow.last().click();
    }
  }
}

async function fillProject(page, name, type, role) {
  await page.getByLabel('Project name', { exact: true }).fill(name);
  await button(page, type).click();
  await button(page, role).click();
}

async function signIn(page, value, url = site) {
  await page.goto(url, { timeout: 150000 });
  if (url === site) {
    await expect(page.getByTestId('onboarding-card')).toBeVisible({ timeout: 150000 });
    await button(page, 'Skip tour').click();
  }
  await expect(button(page, 'Sign in')).toBeVisible({ timeout: 150000 });
  await button(page, 'Sign in').click();
  await page.getByLabel('Email address', { exact: true }).fill(value.email);
  await page.getByLabel('Password', { exact: true }).fill(value.password);
  await button(page, 'Sign in with email').click();
  const profileBtn = button(page, 'Save profile');
  const accountMenu = page.getByRole('button', { name: /Account menu$/ }).first();
  const unavailable = page.getByText(/Application unavailable|unavailable/i).first();
  await expect(profileBtn.or(accountMenu).or(unavailable).first()).toBeVisible({ timeout: 45000 });
  if (await profileBtn.isVisible().catch(() => false)) {
    await page.getByLabel('Nickname', { exact: true }).fill('Local collaborator');
    await profileBtn.click();
    await fillProject(page, 'Collaborator project', 'NGO', 'Member');
    await button(page, 'Save project profile').click();
  }
  if (!(await unavailable.isVisible().catch(() => false))) {
    await expect(accountMenu).toBeVisible({ timeout: 45000 });
  }
}

async function startSignup(page, variant) {
  const apiRequests = [];
  const trackApi = (request) => {
    if (request.url().startsWith(backend + '/api/')) apiRequests.push(request.url());
  };
  page.on('request', trackApi);
  try {
    await page.goto(site, { timeout: 150000 });
    await expect(page).toHaveURL(/\/onboarding$/, { timeout: 150000 });
    await expect(
      page.getByRole('heading', { name: 'Explore funding opportunities.' })
    ).toBeVisible();
    await assertFits(page, `onboarding-slide-1-${variant}`);
    await capture(page, `launch-tour-first-${variant}.png`);
    await expect(button(page, 'Back')).toBeDisabled();
    await button(page, 'Next').click();
    await expect(
      page.getByRole('heading', { name: 'Give every requirement a place in your draft.' })
    ).toBeVisible();
    await button(page, 'Back').click();
    await expect(
      page.getByRole('heading', { name: 'Explore funding opportunities.' })
    ).toBeVisible();
    await button(page, 'Next').click();
    await button(page, 'Next').click();
    await expect(
      page.getByRole('heading', { name: 'Check your sections before the final review.' })
    ).toBeVisible();
    await expect(button(page, 'Continue')).toBeEnabled();
    await expect(page.getByText(/sample workspace/i)).toHaveCount(0);
    assert.equal(apiRequests.length, 0, 'The launch slides never fetch catalog data');
    await capture(page, `launch-tour-last-${variant}.png`);
    await button(page, 'Continue').click();
  } finally {
    page.off('request', trackApi);
  }
  await expect(button(page, 'Get started')).toBeVisible({ timeout: 150000 });
  await expect(page.getByRole('link', { name: 'Contact support' })).toHaveAttribute(
    'href',
    /^mailto:grantumoff@gmail\.com$/
  );
  await capture(page, `launch-tour-auth-entry-${variant}.png`);
  await button(page, 'Get started').click();
  await expect(page).toHaveURL(/\/signup$/);
  await expect(page.getByRole('heading', { name: 'Create your Grantum account' })).toBeVisible();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAccessibleDescription(
    'Use at least 6 characters.'
  );
  await expect(button(page, 'Startup')).toBeVisible({ timeout: 20000 });
}

async function googleOnboarding(browser) {
  const context = await browser.newContext({
    viewport: { width: 320, height: 812 },
    colorScheme: 'dark',
  });
  await context.route('https://unpkg.com/material-components-web@10/**', (route) => route.abort());
  const page = await context.newPage();
  inspect(page);
  await startSignup(page, '320-dark');
  await expect(button(page, 'R&D')).toBeVisible();
  await expect(button(page, 'Create account')).toBeDisabled();
  await assertFits(page, 'signup-320-dark');
  await capture(page, 'onboarding-signup-320-dark.png');

  const pendingPopup = Promise.race([
    page.waitForEvent('popup'),
    page
      .getByRole('alert')
      .first()
      .waitFor({ state: 'visible' })
      .then(async () => {
        throw new Error(
          (await page.getByRole('alert').first().textContent()) ?? 'Google sign-in failed'
        );
      }),
  ]);
  await button(page, 'Sign in with Google').click();
  const popup = await pendingPopup;
  await popup.waitForLoadState('load');
  const popupErrors = [];
  popup.on('pageerror', (error) => popupErrors.push(error.message.split('\n')[0]));
  context.on('dialog', async (dialog) => {
    popupErrors.push(dialog.message());
    await dialog.dismiss();
  });
  await popup.getByRole('button', { name: 'Add new account' }).click();
  await popup.locator('#email-input').fill(randomUUID() + '@example.test');
  await popup.locator('#sign-in').click();
  await expect(page.getByRole('heading', { name: 'Complete profile', exact: true }))
    .toBeVisible({ timeout: 20000 })
    .catch((error) => {
      throw new Error('Firebase emulator popup: ' + popupErrors.join(', '), { cause: error });
    });
  await expect(button(page, 'Save profile')).toBeDisabled();
  await page.getByLabel('Nickname', { exact: true }).fill('Google applicant');
  await button(page, 'Save profile').click();
  await expect(
    page.getByRole('heading', { name: 'Complete project profile first', exact: true })
  ).toBeVisible({ timeout: 15000 });
  await expect(button(page, 'Save project profile')).toBeDisabled();
  await fillProject(page, 'Water Lab', 'R&D', 'Member');
  await button(page, 'Save project profile').click();
  await expect(page.getByRole('heading', { name: 'Your workspace', exact: true })).toBeVisible({
    timeout: 45000,
  });
  await dismissSupportModalIfOpen(page);
  await expect(button(page, 'Start application')).toBeVisible({ timeout: 15000 });
  await assertFits(page, 'dashboard-320-dark');
  await assertKeyframesClean(page, 'dashboard-320-dark');
  await capture(page, 'connected-dashboard-320-dark.png');
  await context.close();
  checks.push(
    'Launch slides (0 API calls), mailto grantumoff@gmail.com, and 320px dark Google onboarding'
  );
}

const DOSSIER_TEXT = {
  mission:
    'Deploy distributed solar-powered desalination kiosks across arid rural municipalities so families receive clean drinking water with telemetry-backed uptime guarantees and transparent public operations reporting.',
  problem:
    'Seasonal groundwater salinity exceeds WHO safe limits across 14 rural districts, forcing 28,000 residents to rely on expensive tanker deliveries that regularly fail during peak summer heat waves and road disruptions.',
  solution:
    'We install modular 12kW photovoltaic reverse-osmosis treatment skids paired with LoRaWAN turbidity sensors, automated membrane flush cycles, and municipal operator dashboards for predictive maintenance.',
  beneficiaries:
    '28,400 rural residents, 19 public primary schools, and 6 regional health clinics across coastal and arid districts within a 45-kilometer service corridor will gain verifiable daily potable water access.',
  budget:
    'Total 18-month pilot budget is USD 240,000, comprising USD 160,000 requested grant capital for skids and installation and USD 80,000 committed municipal co-funding covering site works and electricity.',
  teamLead: 'Dr. Elena Rostova — Chief Hydrology Engineer (11 yrs municipal desalination systems)',
};

const SECTION_TEXT =
  'Our engineering consortium has completed geotechnical site surveys, municipal water-quality baseline testing, and procurement agreements for three modular solar-desalination units with verifiable KPIs, quarterly milestones, and independent laboratory water-safety certification.';

let browser;
try {
  if (output) await mkdir(output, { recursive: true });
  await awaitService(auth + '/emulator/v1/projects/demo-grantum-local/config', null, 15000);
  const projectPython =
    process.platform === 'win32' ? 'backend/.venv/Scripts/python.exe' : 'backend/.venv/bin/python';
  const apiArgs =
    process.platform === 'win32'
      ? [
          '-c',
          [
            'import os',
            'from manage import environment, load, TEST_DATABASE',
            'local = environment(load(), TEST_DATABASE)',
            "local['GRANTUM_ALLOWED_ORIGINS'] = os.environ['GRANTUM_ALLOWED_ORIGINS']",
            'os.environ.update(local)',
            'from grantum_api import create_app',
            'from waitress import serve',
            "serve(create_app(), host='127.0.0.1', port=5050, threads=4)",
          ].join('\n'),
        ]
      : ['-m', 'grantum_api.serve'];
  const api = start(path.resolve(projectPython), apiArgs, 'Flask', path.resolve('backend'));
  await awaitService(backend + '/readyz', api);
  const metro = start(
    process.execPath,
    [
      require.resolve('expo/bin/cli'),
      'start',
      '--web',
      '--localhost',
      '--clear',
      '--max-workers',
      '1',
      '--port',
      webPort,
    ],
    'Metro'
  );
  await awaitService(site + '/status', metro, 120000);

  browser = await chromium.launch();

  // 1. Launch slides & 320px dark Google onboarding + keyframe CSS verification
  await googleOnboarding(browser);

  // 2. Desktop light context: Email signup, reload persistence, restored #87 screens end-to-end
  const desktop = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    acceptDownloads: true,
  });
  const page = await desktop.newPage();
  inspect(page);

  await startSignup(page, '1440-light');
  await capture(page, 'onboarding-signup-1440-light.png');

  const email = randomUUID() + '@example.test';
  const password = randomUUID() + 'Aa1!';
  await page.getByLabel('Email address', { exact: true }).last().fill('not-an-email');
  await page.getByLabel('Password', { exact: true }).last().fill(password);
  await page.getByLabel('Nickname', { exact: true }).last().fill('Elena Applicant');
  await fillProject(page, 'AquaGrid Desalination', 'Startup', 'Founder');
  await expect(button(page, 'Create account')).toBeEnabled({ timeout: 10000 });
  await button(page, 'Create account').click();
  await expect(page.getByText('Enter a valid email address.', { exact: true })).toBeVisible();

  await page.getByLabel('Email address', { exact: true }).last().fill(email);
  await expect(button(page, 'Create account')).toBeEnabled({ timeout: 10000 });
  await button(page, 'Create account').click();
  await expect(page.getByRole('heading', { name: /Welcome back, Elena Applicant\./ })).toBeVisible({
    timeout: 45000,
  });
  await dismissSupportModalIfOpen(page);
  await assertKeyframesClean(page, 'dashboard-1440-light');
  await assertFits(page, 'dashboard-1440-light');
  await capture(page, 'connected-dashboard-1440-light.png');

  // Verify browserLocalPersistence across hard reload
  await page.reload({ timeout: 60000 });
  await expect(page.getByRole('heading', { name: /Welcome back, Elena Applicant\./ })).toBeVisible({
    timeout: 45000,
  });
  await dismissSupportModalIfOpen(page);
  checks.push(
    'Email signup, validation error, restored Dashboard render, and reload session persistence'
  );

  // Verify Feedback modal uses grantumoff@gmail.com
  await button(page, 'Feedback | About us').click();
  await expect(page.getByText('grantumoff@gmail.com', { exact: true }).last()).toBeVisible();
  await button(page, 'Done').click();

  // 3. Project Profile (full 8-field dossier, Save revision, Audit project profile, Reload persistence)
  await button(page, 'Project Profile').click();
  await expect(page.getByRole('heading', { name: 'Project Profile', exact: true })).toBeVisible({
    timeout: 20000,
  });
  await page.getByLabel('Mission', { exact: true }).fill(DOSSIER_TEXT.mission);
  await page.getByLabel('Problem evidence', { exact: true }).fill(DOSSIER_TEXT.problem);
  await page.getByLabel('Approach', { exact: true }).fill(DOSSIER_TEXT.solution);
  await page.getByLabel('Beneficiaries', { exact: true }).fill(DOSSIER_TEXT.beneficiaries);
  await page.getByLabel('Budget', { exact: true }).fill(DOSSIER_TEXT.budget);
  await page.getByLabel('Project lead', { exact: true }).fill(DOSSIER_TEXT.teamLead);

  // Select Operating regions & Legal / entity type dropdowns
  await page.getByTestId('profile-region-dropdown').getByRole('button').first().click();
  await button(page, 'Global').click();
  await page.getByTestId('profile-region-dropdown').getByRole('button').first().click();

  await page.getByTestId('profile-entity-dropdown').getByRole('button').first().click();
  await button(page, 'For-profit Startup (C-Corp / LLC)').click();

  await page
    .getByLabel('Change summary', { exact: true })
    .fill('Complete 8-field water pilot dossier');
  await button(page, 'Save profile').click();
  await expect(page.getByText(/Profile saved\./i)).toBeVisible({ timeout: 15000 });

  await button(page, 'Audit project profile').click();
  await expect(page.getByText(/Project profile audit passed/i)).toBeVisible({ timeout: 20000 });
  await expect(page.getByText(/100% complete · Audited/)).toBeVisible({ timeout: 20000 });
  await capture(page, 'connected-project-profile-1440-light.png');

  await page.reload({ timeout: 60000 });
  await expect(page.getByLabel('Mission', { exact: true })).toHaveValue(DOSSIER_TEXT.mission, {
    timeout: 30000,
  });
  await expect(page.getByText(/100% complete · Audited/)).toBeVisible({ timeout: 15000 });
  checks.push(
    'Full 8-field Project Profile dossier save, audit, and PostgreSQL reload persistence'
  );

  // 4. Discovery: search, save star, Saved filter, View details + Compare project (1440 & 320), Bounty Hunt
  await button(page, /Resume last grant view$/).click();
  await expect(tab(page, 'Discovery')).toBeVisible({ timeout: 20000 });
  await dismissSupportModalIfOpen(page);
  await tab(page, 'Discovery').click();
  await expect(page.getByLabel('Search the grant index', { exact: true }).last()).toBeVisible({
    timeout: 20000,
  });
  await page
    .getByRole('button', { name: 'Save Community Water Access', exact: true })
    .last()
    .click();
  await page.getByRole('checkbox', { name: 'Saved', exact: true }).last().click();
  await expect(page.getByText('Community Water Access', { exact: true }).last()).toBeVisible();
  await page.getByRole('checkbox', { name: 'Saved', exact: true }).last().click();

  await page
    .getByLabel('Search the grant index', { exact: true })
    .last()
    .fill('Community Water Access');
  await expect(page.getByText('Community Water Access', { exact: true }).last()).toBeVisible();
  await button(page, 'View details').click();
  await expect(button(page, 'Compare project')).toBeVisible({ timeout: 15000 });
  await button(page, 'Compare project').click();
  await expect(page.getByText('Eligibility review', { exact: true })).toBeVisible();
  await capture(page, 'connected-grant-compare-1440-light.png');

  await page.setViewportSize({ width: 320, height: 812 });
  await assertFits(page, 'grant-compare-320');
  await capture(page, 'connected-grant-compare-320-light.png');
  await page.setViewportSize({ width: 1440, height: 900 });
  await button(page, 'Close').click();

  // Bounty Hunt verification + save draft + submit
  await button(page, 'Bounty Hunt').click();
  await expect(page.getByLabel('Source title (required)', { exact: true })).toBeVisible({
    timeout: 15000,
  });
  const bountyTitle = 'Nordic Blue Water Grant ' + randomUUID().slice(0, 6);
  await page.getByLabel('Source title (required)', { exact: true }).fill(bountyTitle);
  await page
    .getByLabel('Official source URL (required)', { exact: true })
    .fill('https://127.0.0.1/private-trap');
  await button(page, 'Verify link').click();
  await expect(
    page.getByText(/cannot be confirmed as a reachable public source|Link unconfirmed/i).first()
  ).toBeVisible({ timeout: 15000 });

  await page
    .getByLabel('Official source URL (required)', { exact: true })
    .fill('https://example.org/programs/nordic-water-2026');
  await button(page, 'Verify link').click();
  await expect(page.getByText(/#higher-priority/i).first()).toBeVisible({ timeout: 15000 });

  await page.getByTestId('bounty-region-select').getByRole('button').first().click();
  await button(page, 'Global').click();
  await page.getByTestId('bounty-city-select').getByRole('button').first().click();
  await button(page, 'Other / None (with reasoning)').click();
  await page
    .getByLabel('Location reasoning (required)', { exact: true })
    .fill('Multi-country open ocean & rural water funding call');
  await button(page, 'Use Not published').click();
  await page
    .getByLabel('Mission (required)', { exact: true })
    .fill('Fund rural desalination pilots.');
  await page
    .getByLabel('What Grantum should also note (required)', { exact: true })
    .fill('Quarterly technical milestones required.');
  await capture(page, 'connected-bounty-modal-1440-light.png');
  await button(page, 'Save draft').click();
  await expect(page.getByText(/Draft saved to your source list/i).first()).toBeVisible({
    timeout: 15000,
  });
  await button(page, 'Edit draft').click();
  await button(page, 'Submit For Bounty').click();
  await expect(page.getByTestId('bounty-email-draft-link').last()).toHaveAttribute(
    'href',
    /^mailto:grantumoff@gmail\.com\?.*%23higher-priority/,
    { timeout: 15000 }
  );
  await capture(page, 'connected-discovery-1440-light.png');
  await button(page, 'Reset').first().click();
  checks.push(
    'Discovery saved filter, comparison modal (1440 & 320), Bounty Hunt verify/draft/submit'
  );

  // 5. Create application on Community Water Access (grant 2: 3 clean sections) -> Templates -> Drafting -> Audit/Budget/Versions/Finish -> Export -> Progress -> My Works
  await page
    .getByLabel('Search the grant index', { exact: true })
    .last()
    .fill('Community Water Access');
  await button(page, 'Help me apply').click();
  await expect(page).toHaveURL(/\/grants\/2\/drafting\?attemptId=/, { timeout: 25000 });
  const firstAttemptUrl = page.url();
  await expect(button(page, 'Required sections (0/3)')).toBeVisible({ timeout: 20000 });

  // Form Templates + Apply template (with Custom section)
  await button(page, 'Form templates').click();
  await expect(page.getByRole('heading', { name: 'Form templates', exact: true })).toBeVisible({
    timeout: 20000,
  });
  await page.getByLabel('New section name', { exact: true }).fill('Water safety compliance');
  await page
    .getByLabel('New section description', { exact: true })
    .fill('Describe laboratory salinity and WHO drinking-water certification schedule.');
  await button(page, 'Create new section').click();
  await button(page, 'Apply template').click();
  await expect(page.getByText(/Template applied\./i).first()).toBeVisible({ timeout: 15000 });
  await capture(page, 'connected-form-templates-1440-light.png');

  // Return to Drafting & complete sections via restored UI
  await button(page, 'Open Drafting workspace').click();
  await expect(page).toHaveURL(/\/grants\/2\/drafting/, { timeout: 20000 });
  await expect(
    page.getByRole('heading', { name: 'Drafting workspace', exact: true }).last()
  ).toBeVisible({ timeout: 20000 });
  await expect(button(page, 'Scan grant & profile')).toBeVisible({ timeout: 15000 });
  await button(page, 'Scan grant & profile').click();
  await button(page, 'Hide interview').click();

  // Fill all sections in Drafting Studio (paginated 3 per page)
  const reqToggle = page.getByRole('button', { name: /^Required sections \(0\// }).last();
  const reqLabel = await reqToggle.textContent();
  const totalMatch = reqLabel?.match(/Required sections \(\d+\/(\d+)\)/);
  const totalSections = totalMatch ? Number(totalMatch[1]) : 3;
  assert(totalSections >= 3, `Expected >= 3 required sections, got ${totalSections}`);
  await reqToggle.click();
  for (let i = 0; i < totalSections; i += 1) {
    if (i > 0 && i % 3 === 0) {
      await button(page, 'Next sections').click();
    }
    const link = page.getByTestId(`required-section-link-${i}`);
    await expect(link).toBeVisible({ timeout: 10000 });
    await link.click();
    await page
      .getByLabel('Section draft content', { exact: true })
      .fill(`${SECTION_TEXT} Section index ${i + 1}.`);
    await button(page, 'Save section draft').click();
    await button(page, 'Done').click();
  }
  await capture(page, 'connected-drafting-1440-light.png');

  // 6. Export bundle narrative load BEFORE Audit so narrative change does not make Audit stale, then Audit + Budget + Versions + Finish
  await tab(page, 'Export').click();
  await expect(page.getByRole('heading', { name: 'Review & export' })).toBeVisible({
    timeout: 20000,
  });
  await button(page, 'Load Active Work Slot Bundle into Export').click();
  const mdDownloadPromise = page.waitForEvent('download');
  await button(page, 'Download .md').click();
  const mdDownload = await mdDownloadPromise;
  assert(mdDownload.suggestedFilename().endsWith('.md'), 'Downloads real .md filename');

  // Audit screen: Run audit + Budget checklist + Section version commit/restore + Approve Requirements + Mark Ready
  await tab(page, 'Audit').click();
  await expect(page.getByRole('heading', { name: 'Application check' })).toBeVisible({
    timeout: 20000,
  });
  await button(page, 'Run audit').click();
  await expect(page.getByText('Checklist check passed', { exact: true }).first()).toBeVisible({
    timeout: 20000,
  });

  await page.getByLabel('Funding cap (USD)', { exact: true }).fill('300000');
  await page.getByLabel('Max overhead (%)', { exact: true }).fill('15');
  await page.getByLabel('Indirect / overhead amount (USD)', { exact: true }).fill('20000');
  await button(page, 'Save budget caps').click();
  await page.getByLabel('Line item description', { exact: true }).fill('Solar RO treatment skid');
  await page.getByLabel('Quantity', { exact: true }).fill('2');
  await page.getByLabel('Unit rate (USD)', { exact: true }).fill('45000');
  await button(page, 'Add budget line item').click();
  await expect(page.getByText('Solar RO treatment skid', { exact: true })).toBeVisible({
    timeout: 15000,
  });

  await page
    .getByLabel('Section version commit summary', { exact: true })
    .fill('Verified engineering narrative');
  await page
    .getByRole('button', { name: /^Commit section version \(#\d+\)$/ })
    .last()
    .click();
  await expect(page.getByText(/Committed section version/i).first()).toBeVisible({
    timeout: 15000,
  });

  const approveBtn = page.getByRole('button', { name: /^Approve All Mapped Requirements/ });
  if (await approveBtn.isVisible().catch(() => false)) {
    await approveBtn.last().click();
    await expect(page.getByText(/Approved all/i).first()).toBeVisible({ timeout: 15000 });
  }
  await button(page, 'Run audit').click();
  await expect(page.getByText('Checklist check passed', { exact: true }).first()).toBeVisible({
    timeout: 20000,
  });
  await expect(button(page, 'Finish application (mark ready)')).toBeDisabled({ timeout: 10000 });
  await page.getByLabel('Indirect / overhead amount (USD)', { exact: true }).fill('10000');
  await button(page, 'Save budget caps').click();
  await expect(
    page.getByText('Budget caps and overhead settings updated.', { exact: true })
  ).toBeVisible({
    timeout: 15000,
  });
  await button(page, 'Run audit').click();
  await expect(page.getByText('Checklist check passed', { exact: true }).first()).toBeVisible({
    timeout: 20000,
  });
  await expect(button(page, 'Finish application (mark ready)')).toBeEnabled({ timeout: 15000 });
  await button(page, 'Finish application (mark ready)').click();
  await expect(page.getByText(/Application marked READY/i).first()).toBeVisible({ timeout: 15000 });
  await capture(page, 'connected-audit-1440-light.png');

  // Reopen or stay ready for Export bundle generation
  await tab(page, 'Export').click();
  await page
    .getByRole('radio', { name: /Markdown/i })
    .last()
    .click();
  await expect(button(page, 'Export bundle')).toBeEnabled({ timeout: 15000 });
  await button(page, 'Export bundle').click();
  await expect(page.getByText('Bundle ready', { exact: true })).toBeVisible({ timeout: 20000 });
  await capture(page, 'connected-export-1440-light.png');

  // 7. Progress Tracking: Stage workplan + details
  await tab(page, 'Progress-Tracking').click();
  await expect(page.getByTestId('submission-status-badge')).toBeVisible({ timeout: 20000 });
  const verifyWorkplanBtn = page.getByRole('button', { name: /^Verify confirmation/ }).first();
  if (await verifyWorkplanBtn.isVisible().catch(() => false)) {
    await verifyWorkplanBtn.click();
  }
  await capture(page, 'connected-progress-1440-light.png');

  // 8. My Works + Start second isolated attempt + 320px responsiveness check
  await button(page, 'My Works').click();
  await expect(page.getByTestId('application-list')).toBeVisible({ timeout: 20000 });
  await expect(page.getByText(/Applications \(\d+\)/).first()).toBeVisible();
  await capture(page, 'connected-my-works-1440-light.png');
  await page.setViewportSize({ width: 320, height: 812 });
  await assertFits(page, 'my-works-320-light');
  await capture(page, 'connected-my-works-320-light.png');
  await page.setViewportSize({ width: 1440, height: 900 });

  // Standalone preparation draft (works even with empty catalog)
  await expect(button(page, 'Start standalone draft')).toBeVisible({ timeout: 10000 });
  await button(page, 'Start standalone draft').click();
  await expect(page).toHaveURL(/\/grants\/standalone\/drafting\?attemptId=/, { timeout: 25000 });
  await expect(
    page.getByRole('button', { name: /^Required sections \(0\/\d+\)$/ }).last()
  ).toBeVisible({
    timeout: 20000,
  });
  checks.push(
    'Full lifecycle: Form Templates, Drafting, Audit, Budget, Versions, Ready, Export (.md + server), Progress, My Works & Standalone'
  );

  // 9. Personal Settings save + reload + Replay onboarding tour (?replay=1&returnTo=/settings)
  await button(page, /Account menu$/).click();
  await button(page, 'Personal settings').click();
  await expect(page.getByRole('heading', { name: 'Personal settings' })).toBeVisible({
    timeout: 20000,
  });
  await page.getByLabel('Display name', { exact: true }).fill('Elena Verified');
  await button(page, 'Save settings').click();
  await expect(page.getByText('Settings updated.', { exact: true })).toBeVisible({
    timeout: 15000,
  });
  await page.reload({ timeout: 60000 });
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue('Elena Verified', {
    timeout: 30000,
  });
  await capture(page, 'connected-settings-1440-light.png');

  await button(page, 'Replay onboarding tour').click();
  await expect(page).toHaveURL(/\/onboarding\?replay=1&returnTo=(?:%2F|\/)settings/, {
    timeout: 15000,
  });
  await button(page, 'Skip tour').click();
  await expect(page).toHaveURL(/\/settings$/, { timeout: 15000 });
  checks.push('Personal Settings save, reload persistence, and ?replay=1 tour return');

  // 10. Non-staff denial + Staff administration (/admin) moderation & catalog CRUD
  const nonStaffIdentity = await emailIdentity(email, password, 'signInWithPassword');
  const deniedAdmin = await rawRequestApi('/staff/bounties', nonStaffIdentity.token);
  assert.equal(deniedAdmin.status, 403, 'Non-staff account is denied /staff/bounties (403)');
  const staff = await staffFixture(projectPython);

  const staffContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
  });
  const staffPage = await staffContext.newPage();
  inspect(staffPage);
  await signIn(staffPage, staff, site + '/admin');
  await expect(staffPage.getByRole('heading', { name: 'Staff administration' })).toBeVisible({
    timeout: 30000,
  });
  await expect(staffPage.getByText(bountyTitle, { exact: true }).first()).toBeVisible({
    timeout: 15000,
  });
  await staffPage
    .locator('div')
    .filter({ hasText: bountyTitle })
    .filter({ has: staffPage.getByRole('button', { name: 'Request changes', exact: true }) })
    .last()
    .getByRole('button', { name: 'Request changes', exact: true })
    .click();
  await expect(
    staffPage.getByText(new RegExp(`Updated "${bountyTitle}" \\(changes-requested\\)`))
  ).toBeVisible({ timeout: 15000 });

  const staffGrantId = 'staff-test-' + randomUUID().slice(0, 8);
  await staffPage.getByLabel('Grant slug / ID', { exact: true }).fill(staffGrantId);
  await staffPage.getByLabel('Title', { exact: true }).fill('Staff Published Climate Pilot');
  await staffPage.getByLabel('Funder', { exact: true }).fill('Nordic Fund');
  await staffPage.getByLabel('Deadline', { exact: true }).fill('2027-06-30');
  await staffPage.getByLabel('Amount', { exact: true }).fill('$120,000');
  await staffPage.getByLabel('Summary', { exact: true }).fill('Staff-created catalog test.');
  await button(staffPage, 'Publish opportunity').click();
  await expect(staffPage.getByText('Published opportunity to catalog.')).toBeVisible({
    timeout: 15000,
  });
  await capture(staffPage, 'connected-admin-1440-dark.png');
  const deletedStaffGrant = await rawRequestApi(
    '/staff/grants/' + staffGrantId,
    staff.token,
    'DELETE'
  );
  assert.equal(deletedStaffGrant.status, 204, 'Staff opportunity delete cleanup succeeds');
  await staffContext.close();
  checks.push('Non-staff 403 denial, Staff Bounty moderation, and Opportunity Catalog publishing');

  // 11. Cross-account isolation on another account + deep link unavailability
  const mobile = await browser.newContext({ viewport: { width: 320, height: 812 } });
  const visitor = await mobile.newPage();
  inspect(visitor);
  const colleague = await credentials();
  await signIn(visitor, colleague, firstAttemptUrl);
  await expect(
    visitor.getByText(/Application unavailable|Select an opportunity|unavailable/i).first()
  ).toBeVisible({ timeout: 25000 });
  assert.equal(
    await visitor.getByText(SECTION_TEXT).count(),
    0,
    'Cross-account visitor must never see private draft text'
  );
  await assertFits(visitor, 'access-denied-320');
  await capture(visitor, 'connected-access-denied-320.png');
  await mobile.close();

  // 12. Sign out clears stores & returning sign-in loads server state cleanly
  await button(page, /Account menu$/).click();
  await button(page, 'Sign out').click();
  await expect(button(page, 'Get started')).toBeVisible({ timeout: 20000 });
  await signIn(page, { email, password });
  await expect(page.getByRole('heading', { name: /Welcome back, Elena Verified\./ })).toBeVisible({
    timeout: 30000,
  });
  checks.push('Cross-account isolation, Sign out cache wipe, and returning sign-in');

  await desktop.close();
  assert.deepEqual(diagnostics, []);
  process.stdout.write(JSON.stringify({ status: 'PASS', checks, diagnostics }, null, 2) + '\n');
} finally {
  await browser?.close();
  for (const child of children.reverse()) child.kill();
}
