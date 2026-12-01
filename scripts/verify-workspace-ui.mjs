/* global document, getComputedStyle */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium, expect } = require('@playwright/test');
const remote = process.argv[2]?.startsWith('https://') ? new URL(process.argv[2]).origin : null;
const build = remote ? null : path.resolve(process.argv[2] || '.expo/workspace-ui');
const output = path.resolve(
  (process.argv[3]?.startsWith('--') ? undefined : process.argv[3]) || '.expo/workspace-ui-results'
);
fs.mkdirSync(output, { recursive: true });
if (!remote) assert.ok(fs.existsSync(path.join(build, 'index.html')), 'Export the web build first');
const mime = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.ttf': 'font/ttf',
};
const server = createServer((req, res) => {
  const requested = path.resolve(build, '.' + new URL(req.url, 'http://localhost').pathname);
  if (requested !== build && !requested.startsWith(build + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  const file =
    fs.existsSync(requested) && fs.statSync(requested).isFile()
      ? requested
      : path.join(build, 'index.html');
  res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
  res.end(fs.readFileSync(file));
});
if (!remote) await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true });
const findings = [];
const prohibited = [
  /Inspired by HackMD/i,
  /NotebookLM/i,
  /connects via backend/i,
  /Deterministic dossier readiness preview/i,
  /Storage persistence:/i,
  /View drafts & match reports:\s*YES/i,
  /GitHub \+ Grants.gov/i,
  /\b(sample|mock-up|mockup|mock|example|on this device|saved on device|saving on device)\b/i,
];
const origin = remote || `http://127.0.0.1:${server.address().port}`;
const diagnostics = [];
const focusOnly = process.argv.includes('--focus-only');
try {
  for (const width of [320, 390, 768, 1440])
    for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        reducedMotion: 'reduce',
        colorScheme: theme,
      });
      if (remote) {
        await context.route('**/*', (route) => {
          if (!['GET', 'HEAD'].includes(route.request().method())) {
            diagnostics.push(`Blocked mutating network request: ${route.request().method()}`);
            return route.abort();
          }
          return route.continue();
        });
      }
      await context.addInitScript(
        ({ mode, expectedOrigin }) => {
          if (globalThis.location.origin !== expectedOrigin) return;
          globalThis.localStorage.setItem(
            'grantum-theme-storage',
            JSON.stringify({ state: { mode, hasExplicitChoice: true }, version: 0 })
          );
        },
        { mode: theme, expectedOrigin: origin }
      );
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      page.on('pageerror', (error) => diagnostics.push(error.message));
      context.on('page', (opened) => {
        opened.on('pageerror', (error) => diagnostics.push(error.message));
        opened.on('console', (message) => {
          if (message.type() === 'error') diagnostics.push(message.text());
        });
      });
      page.on('console', (message) => {
        if (message.type() === 'error') diagnostics.push(message.text());
      });
      if (focusOnly) {
        await page.goto(`${origin}/project-profile`);
        await page.getByRole('button', { name: /^Fix Project lead/ }).click();
        const lead = page.getByRole('textbox', { name: 'Project lead', exact: true });
        await expect(lead).toBeFocused();
        const bounds = await lead.boundingBox();
        assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 900, 'Fix action must reveal input');
        findings.push({
          name: 'readiness fix reveals and focuses input',
          width,
          theme,
          passed: true,
        });
        await context.close();
        continue;
      }
      await page.goto(`${origin}/onboarding`);
      await expect(page.getByText('Explore funding opportunities.', { exact: true })).toBeVisible();
      await expect(page.getByText(/Scores do not verify eligibility or evidence/)).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Roadmap and feedback', exact: true })
      ).toHaveCount(0);
      const card = page.getByTestId('onboarding-card');
      const actions = page.getByTestId('onboarding-actions');
      const cardBox1 = await card.boundingBox();
      const actionsBox1 = await actions.boundingBox();
      await page.screenshot({ path: path.join(output, `onboarding-${width}-${theme}.png`) });
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await expect(
        page.getByText('Give every requirement a place in your draft.', { exact: true })
      ).toBeVisible();
      const cardBox2 = await card.boundingBox();
      const actionsBox2 = await actions.boundingBox();
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await expect(
        page.getByText('Check your sections before the final review.', { exact: true })
      ).toBeVisible();
      const cardBox3 = await card.boundingBox();
      const actionsBox3 = await actions.boundingBox();
      assert.ok(
        Math.abs(cardBox1.height - cardBox2.height) <= 1 &&
          Math.abs(cardBox1.height - cardBox3.height) <= 1,
        `Onboarding card height drifted across slides: ${JSON.stringify([cardBox1.height, cardBox2.height, cardBox3.height])}`
      );
      assert.ok(
        Math.abs(actionsBox1.y - actionsBox2.y) <= 1 &&
          Math.abs(actionsBox1.y - actionsBox3.y) <= 1,
        `Onboarding action row shifted vertically across slides: ${JSON.stringify([actionsBox1.y, actionsBox2.y, actionsBox3.y])}`
      );
      await page.goto(`${origin}/dev-gallery`);
      await expect(page.getByRole('heading', { name: 'Signal lost', exact: true })).toBeVisible();
      findings.push({
        name: 'honest onboarding and unavailable release gallery',
        width,
        theme,
        passed: true,
      });
      for (const [name, route, heading] of [
        ['templates', '/form-templates', 'Form templates'],
        ['profile', '/project-profile', 'Project Profile'],
        ['works', '/my-works', 'My Works'],
        ['settings', '/settings', 'Personal settings'],
        ['admin', '/admin', 'Staff administration'],
      ]) {
        await page.goto(`${origin}${route}`);
        await page.getByRole('heading', { name: heading, exact: true }).waitFor();
        assert.equal(
          await page.getByRole('dialog').count(),
          0,
          'Sustained workflows must be pages'
        );
        if (name === 'templates' || name === 'profile' || name === 'works') {
          const columns = page.getByTestId('workspace-columns');
          const bounds = await columns.boundingBox();
          assert.ok(
            width < 1024 || bounds.width >= 1024,
            'Desktop workspace must use the full canvas'
          );
          assert.equal(
            await columns.evaluate((el) => getComputedStyle(el).flexDirection),
            width >= 1024 ? 'row' : 'column'
          );
        }
        if (name !== 'admin')
          await expect(
            page.getByRole('heading', { name: 'Needs attention', exact: true })
          ).toHaveCount(0);
        if (name !== 'settings')
          await expect(
            page.getByRole('textbox', { name: 'Display name', exact: true })
          ).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        if (name === 'profile') {
          const preview = page.getByTestId('check-preview-mission');
          const singleLine = await preview.evaluate(
            (el) =>
              el.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight) + 1
          );
          assert.ok(singleLine, 'Completed checklist previews must stay on one line');
        }
        const text = await page.locator('body').innerText();
        const leaked = prohibited.filter((pattern) => pattern.test(text)).map(String);
        const screenshot = `${name}-${width}-${theme}.png`;
        await page.screenshot({ path: path.join(output, screenshot), fullPage: true });
        const layout = await page.evaluate(() => {
          const boxes = [...document.querySelectorAll('div')].filter((el) => {
            const s = getComputedStyle(el);
            return ['Top', 'Right', 'Bottom', 'Left'].every(
              (edge) =>
                parseFloat(s[`border${edge}Width`]) >= 1 && s[`border${edge}Style`] !== 'none'
            );
          });
          const depth = Math.max(
            0,
            ...boxes.map((el) => {
              let count = 1;
              for (let p = el.parentElement; p; p = p.parentElement) if (boxes.includes(p)) count++;
              return count;
            })
          );
          const overflow = [...document.querySelectorAll('[role="button"],input,textarea')]
            .filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && (r.left < -1 || r.right > window.innerWidth + 1);
            })
            .map((el) => el.getAttribute('aria-label'));
          return {
            documentOverflow: document.documentElement.scrollWidth > window.innerWidth,
            borderedDepth: depth,
            overflow,
          };
        });
        findings.push({
          name,
          width,
          theme,
          leaked,
          ...layout,
          screenshot,
          passed:
            leaked.length === 0 &&
            !layout.documentOverflow &&
            layout.borderedDepth <= 2 &&
            layout.overflow.length === 0,
        });
      }
      await page.goto(`${origin}/grants/1/dashboard`);
      const firstSupport = page.getByRole('dialog', { name: 'Support Grantum', exact: true });
      await expect(firstSupport).toBeVisible();
      await firstSupport.getByRole('button', { name: 'Not now', exact: true }).click();
      await expect(firstSupport).toHaveCount(0);
      await expect(page.getByText(/^Profile \d+% done$/)).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^Project:/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^My Works \(/ })).toHaveCount(0);
      await page.getByRole('button', { name: 'Show all', exact: true }).click();
      await expect(page).toHaveURL(/discovery-studio$/);
      await page.getByRole('button', { name: 'Help me apply', exact: true }).first().click();
      await expect(page).toHaveURL(/grants\/1\/drafting/);
      await page.goto(`${origin}/project-profile`);
      await page.getByRole('button', { name: /^Fix Project lead/ }).click();
      const lead = page.getByRole('textbox', {
        name: 'Project lead',
        exact: true,
      });
      await expect(lead).toBeFocused();
      const leadBounds = await lead.boundingBox();
      assert.ok(
        leadBounds.y >= 0 && leadBounds.y + leadBounds.height <= 900,
        'Fix action must reveal the actual input'
      );
      await lead.fill('Alex Rivera, Principal Systems Lead');
      await expect(
        page.getByText('100% detailed · Review required', { exact: true })
      ).toBeVisible();
      await expect(
        page.getByText('Review required, go to audit', { exact: true }).first()
      ).toBeVisible();
      await expect(page.getByText('Complete', { exact: true })).toHaveCount(0);
      await page.getByRole('button', { name: 'Audit project profile', exact: true }).click();
      await expect(page.getByText('100% complete · Audited', { exact: true })).toBeVisible();
      await expect(page.getByText('Complete', { exact: true }).first()).toBeVisible();
      await expect(
        page.getByText('Unsaved changes · save to update linked badges.', { exact: true })
      ).toBeVisible();
      const projectName = page.getByRole('textbox', {
        name: 'Project name',
        exact: true,
      });
      await projectName.fill('Saved workspace project');
      await page
        .getByRole('textbox', { name: 'Change summary', exact: true })
        .fill('Readiness and route regression');
      await page.getByRole('button', { name: 'Save profile', exact: true }).click();
      await expect(
        page.getByText('Unsaved changes · save to update linked badges.', { exact: true })
      ).toHaveCount(0);
      await page
        .getByRole('button', { name: 'Save profile', exact: true })
        .scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(output, `profile-editor-${width}-${theme}.png`) });
      await page.reload();
      await expect(projectName).toHaveValue('Saved workspace project');
      const saveProfile = page.getByRole('button', { name: 'Save profile', exact: true });
      await expect(saveProfile).toBeDisabled();
      const changeSummary = page.getByRole('textbox', { name: 'Change summary', exact: true });
      await changeSummary.fill('A note without a profile change');
      await expect(saveProfile).toBeDisabled();
      await expect(page.getByText('Readiness and route regression', { exact: true })).toBeVisible();
      await page.goto(`${origin}/grants/1/dashboard`);
      const supportDialog = page.getByRole('dialog', { name: 'Support Grantum', exact: true });
      await expect(supportDialog).toBeVisible();
      await supportDialog.getByRole('button', { name: 'Remind me in 3 days', exact: true }).click();
      await expect(supportDialog).toHaveCount(0);
      await expect(page.getByTestId('dashboard-active-application-badge')).toBeVisible();
      await expect(page.getByRole('button', { name: /^Project:/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^My Works \(/ })).toHaveCount(0);
      await page.getByRole('button', { name: 'Switch project / application', exact: true }).click();
      await expect(
        page.getByRole('button', { name: 'Switch project: Saved workspace project', exact: true })
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Start another attempt', exact: true })
      ).toHaveCount(0);
      await page.getByRole('button', { name: 'Switch project / application', exact: true }).click();
      await expect(
        page.getByText('Beta is conducted, release coming soon', { exact: true })
      ).toBeVisible();
      await page.getByRole('button', { name: /Release.*Upcoming/ }).click();
      await expect(page.getByText('Public release upcoming', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Beta — Current stage', exact: true }).click();
      await expect(
        page.getByText('Beta is conducted, release coming soon', { exact: true })
      ).toBeVisible();
      await page.getByRole('button', { name: 'Feedback | About us', exact: true }).click();
      const feedbackDialog = page.getByRole('dialog', {
        name: 'Feedback and About Grantum',
        exact: true,
      });
      await expect(feedbackDialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(feedbackDialog).toHaveCount(0);
      await page.reload();
      await expect(supportDialog).toHaveCount(0);
      await page.goto(`${origin}/discover`);
      await expect(page.getByTestId('discovery-active-application-badge')).toBeVisible();
      findings.push({
        name: 'missing-field focus, saved readiness, shared badges and revision persistence',
        width,
        theme,
        passed: true,
      });

      await page.goto(`${origin}/project-profile`);
      await page.getByRole('button', { name: /^Role for / }).click();
      await page.getByRole('button', { name: 'Viewer', exact: true }).click();
      await expect(projectName).not.toBeEditable();
      await expect(page.getByRole('textbox', { name: 'Mission', exact: true })).not.toBeEditable();
      await page.getByRole('button', { name: 'Community Health & STEM Lab', exact: true }).click();
      await expect(projectName).toBeEditable();
      await page.getByRole('button', { name: 'Saved workspace project', exact: true }).click();
      await expect(projectName).not.toBeEditable();
      await page.getByRole('button', { name: /^Role for / }).click();
      await page.getByRole('button', { name: 'Owner', exact: true }).click();
      await page.goto(`${origin}/my-works`);
      await expect(page.getByText('Search your work', { exact: true })).toHaveCount(0);
      await page
        .getByRole('textbox', { name: 'Search projects and applications', exact: true })
        .fill('no-matching-project');
      await expect(page.getByText('No projects match this search.', { exact: true })).toBeVisible();
      await expect(
        page.getByText('No applications match this filter.', { exact: true })
      ).toBeVisible();
      await page
        .getByRole('textbox', { name: 'Search projects and applications', exact: true })
        .fill('');
      await page.getByRole('button', { name: 'Archived Projects', exact: true }).click();
      await expect(page.getByText('No projects match this search.', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'All Works', exact: true }).click();
      await page
        .getByRole('button', { name: 'Open in Drafting Studio', exact: true })
        .first()
        .click();
      await expect(page).toHaveURL(/grants\/1\/drafting\?attemptId=app-p1-g1$/);
      await expect(
        page.getByText('Agent offline - messages stay in this session', { exact: false })
      ).toHaveCount(0);
      await expect(page.getByTestId('drafting-llm-disclosure')).toBeVisible();
      await page.getByRole('button', { name: 'Form templates', exact: true }).click();
      await expect(page).toHaveURL(/form-templates\?attemptId=app-p1-g1$/);
      await expect(page.getByText('Owner', { exact: true })).toBeVisible();
      await expect(page.getByText(/OWNER · Saved|Saved on device/i)).toHaveCount(0);
      await expect(
        page.getByRole('heading', { name: 'Workspace Context Dock', exact: true })
      ).toHaveCount(0);
      for (const removedTab of ['Sections', 'Requirements', 'History', 'Review & handoff']) {
        await expect(page.getByRole('button', { name: removedTab, exact: true })).toHaveCount(0);
      }
      await page.getByRole('button', { name: 'Grant', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Proposal', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Startup', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Unit economics', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'R&D', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Tech stack', exact: true })).toBeVisible();
      await page
        .getByRole('textbox', { name: 'New section name', exact: true })
        .fill('Field safety telemetry');
      await page
        .getByRole('textbox', { name: 'New section description', exact: true })
        .fill('Document continuous isolation and safety telemetry checks.');
      await page.getByRole('button', { name: 'Create new section', exact: true }).click();
      await page.getByRole('button', { name: 'Apply template', exact: true }).click();
      await page.getByRole('button', { name: 'Open Drafting workspace', exact: true }).click();
      await expect(page).toHaveURL(/grants\/1\/drafting\?attemptId=app-p1-g1$/);
      const openSection = async (accessibleName) => {
        await page.getByRole('button', { name: /^Required sections/ }).click();
        await expect(page.getByRole('button', { name: 'Mark missing', exact: true })).toHaveCount(
          0
        );
        const link = page.getByRole('button', { name: accessibleName, exact: true });
        const nextBtn = page.getByRole('button', { name: 'Next sections', exact: true });
        while (!(await link.isVisible().catch(() => false)) && (await nextBtn.isEnabled())) {
          await nextBtn.click();
        }
        await link.click();
      };
      await openSection('Field safety telemetry requirements');
      const customDraftInput = page.getByRole('textbox', {
        name: 'Section draft content',
        exact: true,
      });
      await customDraftInput.fill('Authored narrative survives a reload');
      await page.getByRole('button', { name: 'Save section draft', exact: true }).click();
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      await page.reload();
      await openSection('Field safety telemetry requirements');
      await expect(customDraftInput).toHaveValue('Authored narrative survives a reload');
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      await page.screenshot({ path: path.join(output, `draft-history-${width}-${theme}.png`) });
      const stored = await page.evaluate(() =>
        globalThis.localStorage.getItem('grantum.workbench.v1')
      );
      assert.ok(stored.includes('Authored narrative survives a reload'));
      assert.ok(!stored.includes('grants.example.org'));
      if (!remote) {
        const original = page.url();
        const switcher = page.getByRole('button', {
          name: 'Switch project / application',
          exact: true,
        });
        await switcher.click();
        await page.getByRole('button', { name: 'Start another attempt', exact: true }).click();
        await expect(page).toHaveURL(/\/grants\/1\/drafting\?attemptId=(?!app-p1-g1$)[\w-]+$/);
        await expect(page.getByText('0/6 sections complete', { exact: true })).toBeVisible();
        const second = page.url();
        const secondId = new URL(second).searchParams.get('attemptId');
        await switcher.click();
        const panel = page
          .getByTestId('workspace-context-switcher-panel')
          .filter({ visible: true });
        const firstOption = panel.getByRole('button', { name: /Attempt 1/ });
        const secondOption = panel.getByRole('button', { name: /Attempt 2/ });
        await expect(firstOption).toHaveAttribute('aria-pressed', 'false');
        await expect(secondOption).toHaveAttribute('aria-pressed', 'true');
        await secondOption.scrollIntoViewIfNeeded();
        await expect(secondOption).toBeInViewport({ ratio: 0.95 });
        const panelBox = await panel.boundingBox();
        assert.ok(panelBox && panelBox.x >= 0 && panelBox.x + panelBox.width <= width + 1);
        await page.screenshot({
          path: path.join(output, 'attempt-switcher-' + width + '-' + theme + '.png'),
        });
        await firstOption.click();
        await expect(page).toHaveURL(original);
        await switcher.click();
        await expect(firstOption).toHaveAttribute('aria-pressed', 'true');
        await secondOption.click();
        await expect(page).toHaveURL(second);
        await page.getByRole('button', { name: /^Required sections/ }).click();
        await expect(
          page.getByRole('button', { name: 'Field safety telemetry requirements' })
        ).toHaveCount(0);
        await page.getByRole('button', { name: 'Go back', exact: true }).click();
        await expect(page).toHaveURL(original);
        await page.goto(second);
        await page.getByRole('button', { name: 'Form templates', exact: true }).click();
        await expect(page).toHaveURL(/\/form-templates\?attemptId=/);
        assert.equal(new URL(page.url()).searchParams.get('attemptId'), secondId);
        await page.getByRole('button', { name: 'Open Drafting workspace', exact: true }).click();
        await expect(page).toHaveURL(second);
        await page.getByRole('button', { name: 'Account menu', exact: true }).click();
        await page.getByRole('button', { name: 'Subscriptions & plans', exact: true }).click();
        await expect(page).toHaveURL(/\/plans\?/);
        assert.equal(
          new URL(page.url()).searchParams.get('returnTo'),
          new URL(second).pathname + new URL(second).search
        );
        await page.getByRole('button', { name: 'Go back', exact: true }).click();
        await expect(page).toHaveURL(second);
        await page.goto(second.replace('/grants/1/', '/grants/2/'));
        await expect(page.getByText('Application unavailable', { exact: true })).toBeVisible();
        await page.goto(original);
        await openSection('Field safety telemetry requirements');
        await expect(customDraftInput).toHaveValue('Authored narrative survives a reload');
        await page.getByRole('button', { name: 'Done', exact: true }).click();
        findings.push({
          name: 'attempt isolation, same-view Back, templates and return links',
          width,
          theme,
          passed: true,
        });
      }
      if (!remote && width === 1440 && theme === 'light') {
        // Legacy links follow the active project when no attempt is specified.
        await page.goto(origin + '/grants/1/drafting');
        const tab = (name) => page.getByRole('tab', { name, exact: true });
        const chat = page.getByRole('textbox', { name: 'Chat with agent', exact: true });
        const narrative = page.getByRole('textbox', {
          name: 'Application narrative',
          exact: true,
        });
        const fileDialog = page.getByRole('dialog', { name: 'File references' });
        const openFiles = async () => {
          await page.getByRole('button', { name: 'File references', exact: true }).click();
          await expect(fileDialog).toBeVisible();
        };
        const closeFiles = async () => {
          await fileDialog.getByRole('button', { name: 'Close', exact: true }).click();
          await expect(fileDialog).toBeHidden();
        };
        await chat.fill('Project A drafting note');
        await page.getByRole('button', { name: 'Send message', exact: true }).click();
        await openFiles();
        await page.locator('input[type=file]').setInputFiles({
          name: 'project-a.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4 fixture'),
        });
        const file = page.getByRole('button', { name: 'Remove project-a.pdf', exact: true });
        await expect(file).toBeVisible();
        await closeFiles();
        await expect(page.getByTestId('composer-attachment-tray')).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'Remove attached project-a.pdf', exact: true })
        ).toBeVisible();
        await tab('Export').click();
        await narrative.fill('Project A private application narrative');
        await tab('Drafting').click();
        await chat.fill('Unsent note for project A');
        await page.getByRole('button', { name: 'Project Profile', exact: true }).click();
        await page
          .getByRole('button', { name: 'Community Health & STEM Lab', exact: true })
          .click();
        await page.getByRole('button', { name: 'Resume last grant view', exact: true }).click();
        await expect(chat).toHaveValue('');
        const note = page
          .getByText('Project A drafting note', { exact: true })
          .filter({ visible: true });
        await expect(note).toHaveCount(0);
        await expect(
          page.getByRole('button', { name: 'Remove attached project-a.pdf', exact: true })
        ).toHaveCount(0);
        await tab('Export').click();
        await expect(narrative).not.toHaveValue('Project A private application narrative');
        await narrative.fill('Project B application narrative');
        await tab('Drafting').click();
        await page.getByRole('button', { name: 'Project Profile', exact: true }).click();
        await page.getByRole('button', { name: 'Saved workspace project', exact: true }).click();
        await page.getByRole('button', { name: 'Resume last grant view', exact: true }).click();
        await expect(note.first()).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'Remove attached project-a.pdf', exact: true })
        ).toBeVisible();
        await tab('Export').click();
        await expect(narrative).toHaveValue('Project A private application narrative');
      }
      await page.goto(`${origin}/discover`);
      await expect(
        page.getByRole('button', { name: /^\d+% match\. Compare project$/ }).first()
      ).toBeVisible();
      await expect(page.getByText(/^\d+% catalog score$/)).toHaveCount(0);
      await page.getByRole('button', { name: 'View details', exact: true }).first().click();
      await expect(page.getByTestId('grant-overview-panel')).toBeVisible();
      await expect(page.getByText('Eligibility review', { exact: true })).toHaveCount(0);
      await page
        .getByTestId('grant-detail-tablist')
        .getByRole('button', { name: 'Compare project', exact: true })
        .click();
      await expect(page.getByTestId('grant-compare-panel')).toBeVisible();
      await expect(page.getByText('>>> vs. your project', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Eligibility review', { exact: true })).toBeVisible();
      await expect(
        page.getByText(
          /Field comparison only; evidence and official eligibility have not been verified/
        )
      ).toBeVisible();
      await expect(
        page.getByText(/Interactive eligibility preflight|Pre-flight interview/)
      ).toHaveCount(0);
      await expect(
        page.getByText(/Verifiable Match Breakdown|Verified Alignment|Official Catalog Ref/)
      ).toHaveCount(0);
      await page.screenshot({
        path: path.join(output, `profile-comparison-${width}-${theme}.png`),
      });
      findings.push({
        name: 'template truth, authored draft and version reload persistence, unverified comparison',
        width,
        theme,
        passed: true,
      });
      await page.goto(`${origin}/my-works`);
      findings.push({
        name: 'project-scoped role controls, readonly editing, search/filter and draft handoff',
        width,
        theme,
        passed: true,
      });

      await page.getByRole('button', { name: 'Account menu', exact: true }).click();
      await page.getByRole('button', { name: 'Personal settings', exact: true }).click();
      await expect(page).toHaveURL(/settings$/);
      await page.getByRole('textbox', { name: 'Display name', exact: true }).fill('Updated name');
      await page.getByRole('switch', { name: 'Deadline and sync digest', exact: true }).click();
      await page.getByRole('button', { name: 'Save settings', exact: true }).click();
      await page.reload();
      await expect(page.getByRole('textbox', { name: 'Display name', exact: true })).toHaveValue(
        'Updated name'
      );
      await expect(
        page.getByRole('switch', { name: 'Deadline and sync digest', exact: true })
      ).not.toBeChecked();
      await expect(
        page.getByRole('switch', { name: 'Show onboarding slides at launch', exact: true })
      ).toHaveCount(0);
      await page.getByRole('button', { name: 'Replay onboarding tour', exact: true }).click();
      await expect(page).toHaveURL(/\/onboarding\?replay=1&returnTo=%2Fsettings$/);
      await page.getByRole('button', { name: 'Skip tour', exact: true }).click();
      await expect(page).toHaveURL(/\/settings$/);
      await page.getByRole('button', { name: 'Account menu', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.getByRole('button', { name: 'Account menu', exact: true }).click();
      await page.getByRole('button', { name: 'Staff administration', exact: true }).click();
      await expect(page).toHaveURL(/admin$/);
      await page.getByRole('button', { name: 'Retry Job', exact: true }).click();
      await expect(page.getByText('Job marked for retry.', { exact: true })).toBeVisible();
      await page.reload();
      await expect(page.getByRole('button', { name: 'Retry Job', exact: true })).toBeDisabled();
      await expect(page.getByText(/Marked queue item as RETRIED/)).toBeVisible();
      findings.push({
        name: 'avatar menu, separate settings, local preference persistence and sample staff audit',
        width,
        theme,
        passed: true,
      });

      const direct = await context.newPage();
      await direct.goto(`${origin}/project-profile`);
      await expect(direct.getByRole('button', { name: 'Go back', exact: true })).toBeDisabled();
      await direct.getByRole('button', { name: 'Resume last grant view', exact: true }).click();
      await expect(direct).toHaveURL(/grants\/1\/dashboard$/);
      await direct.close();
      findings.push({
        name: 'cold direct-link Back and brand fallback',
        width,
        theme,
        passed: true,
      });
      await context.close();
    }
} finally {
  await browser.close();
  if (!remote) await new Promise((resolve) => server.close(resolve));
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(findings, null, 2));
  fs.writeFileSync(path.join(output, 'diagnostics.json'), JSON.stringify(diagnostics, null, 2));
}
process.stdout.write(JSON.stringify(findings, null, 2) + '\n');
if (diagnostics.length) process.stderr.write(JSON.stringify({ diagnostics }, null, 2) + '\n');
assert.ok(
  findings.length === (focusOnly ? 8 : remote ? 88 : 96) &&
    findings.every((row) => row.passed) &&
    diagnostics.length === 0,
  'Workspace copy/layout regression; see captures and report'
);
