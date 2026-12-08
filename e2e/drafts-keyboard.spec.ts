import { expect, test, type Page } from '@playwright/test';
import { ROUTE_PATHS } from '../src/routes';

/** Storage keys the app uses; see src/hooks/useStylesWorkbench.ts and src/lib/lyrics/arranger.ts. */
const STYLES_SESSION_KEY = 'suno-styles-generator:v1';
const LYRICS_PROJECT_KEY = 'suno-workbench:lyrics-arrangement:v1';

const BRIEF =
  'Warm neo-soul ballad at 78 BPM with Rhodes piano, upright bass, brushed drums and a breathy female lead vocal';

function pageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

/** Presses Tab until the focused element matches, so the test follows the real tab order. */
async function tabTo(page: Page, isTarget: () => Promise<boolean>, limit = 60): Promise<void> {
  for (let presses = 0; presses < limit; presses += 1) {
    await page.keyboard.press('Tab');
    if (await isTarget()) return;
  }
  throw new Error(`target not reached within ${String(limit)} Tab presses`);
}

const resultHeadings = (page: Page) => page.getByRole('heading', { name: /Seed #: \d+ \| BPM: \d+/ });

test.describe('Saved drafts', () => {
  test('a Styles brief and its results survive leaving the page and a reload', async ({ page }) => {
    const errors = pageErrors(page);
    await page.goto(ROUTE_PATHS.styles);
    await page.getByLabel('Your Creative Brief').fill(BRIEF);
    await page.getByRole('button', { name: 'Generate Styles' }).click();
    await expect(resultHeadings(page)).toHaveCount(3);
    const before = await resultHeadings(page).allTextContents();

    await page.goto(ROUTE_PATHS.lyrics);
    await page.goto(ROUTE_PATHS.styles);
    await expect(page.getByLabel('Your Creative Brief')).toHaveValue(BRIEF);
    await expect(resultHeadings(page)).toHaveText(before);

    await page.reload();
    await expect(page.getByLabel('Your Creative Brief')).toHaveValue(BRIEF);
    await expect(resultHeadings(page)).toHaveText(before);
    expect(errors).toEqual([]);
  });

  test('a new tab starts with an empty brief (session storage is per tab)', async ({ page, context }) => {
    await page.goto(ROUTE_PATHS.styles);
    await page.getByLabel('Your Creative Brief').fill(BRIEF);
    const second = await context.newPage();
    await second.goto(ROUTE_PATHS.styles);
    await expect(second.getByLabel('Your Creative Brief')).toHaveValue('');
  });

  for (const [name, stored] of [
    ['not JSON', '{not json'],
    ['the wrong types', JSON.stringify({ input: 42, count: 'three', prompts: 'broken', wordings: [] })],
  ] as const) {
    test(`a saved Styles session that is ${name} is ignored and the page still works`, async ({ page }) => {
      const errors = pageErrors(page);
      await page.addInitScript(
        ([key, value]) => {
          window.sessionStorage.setItem(key, value);
        },
        [STYLES_SESSION_KEY, stored],
      );
      await page.goto(ROUTE_PATHS.styles);
      await expect(page.getByLabel('Your Creative Brief')).toHaveValue('');
      await page.getByLabel('Your Creative Brief').fill(BRIEF);
      await page.getByRole('button', { name: 'Generate Styles' }).click();
      await expect(resultHeadings(page)).toHaveCount(3);
      expect(errors).toEqual([]);
    });
  }

  test('a damaged saved Lyrics Studio project reports a failed restore and changes nothing', async ({
    page,
  }) => {
    const errors = pageErrors(page);
    await page.addInitScript(
      ([key]) => {
        window.localStorage.setItem(key, '{"version":1,"mode":');
      },
      [LYRICS_PROJECT_KEY],
    );
    await page.goto(ROUTE_PATHS.lyrics);
    const draft = page.getByLabel('Entire Original Draft');
    await draft.fill('[Verse]\nMorning light across the harbor wall');
    await page.getByRole('button', { name: 'Restore Saved' }).click();
    await expect(page.getByText('Restore failed')).toBeVisible();
    await expect(draft).toHaveValue('[Verse]\nMorning light across the harbor wall');
    expect(errors).toEqual([]);
  });
});

test.describe('Keyboard only', () => {
  test('Styles Compiler: reach the brief, type it and generate without a mouse', async ({ page }) => {
    await page.goto(ROUTE_PATHS.styles);
    const brief = page.getByLabel('Your Creative Brief');
    const generate = page.getByRole('button', { name: 'Generate Styles' });
    await tabTo(page, () => brief.evaluate((el) => el === document.activeElement));
    await page.keyboard.type(BRIEF);
    await tabTo(page, () => generate.evaluate((el) => el === document.activeElement));
    // The focused control must show a visible focus indicator.
    expect(await generate.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
    await page.keyboard.press('Enter');
    await expect(resultHeadings(page)).toHaveCount(3);
  });

  test('Lyrics Studio: paste lyrics and arrange them without a mouse', async ({ page }) => {
    await page.goto(ROUTE_PATHS.lyrics);
    const draft = page.getByLabel('Entire Original Draft');
    const arrange = page.getByRole('button', { name: 'Arrange Supplied Lyrics' });
    const suggest = page.getByRole('button', { name: 'Suggest Structure' });
    await tabTo(page, () => draft.evaluate((el) => el === document.activeElement));
    await page.keyboard.insertText(
      '[Verse]\nMorning light across the harbor wall\nI count the boats and wait for you to call\n\n[Chorus]\nHold the line, hold the line tonight\nKeep the lantern burning bright',
    );
    await tabTo(page, () => suggest.evaluate((el) => el === document.activeElement));
    await page.keyboard.press('Enter');
    await tabTo(page, () => arrange.evaluate((el) => el === document.activeElement));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Source Integrity: Verified' })).toBeVisible();
  });
});
