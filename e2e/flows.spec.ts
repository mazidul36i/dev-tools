import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const activeLabel = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

/** Navigates and waits until the page has rendered (global shortcuts are attached by then). */
async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator('h1')).toBeVisible();
}

test.describe('command palette', () => {
  test('opens with Ctrl+K, closes with Esc and returns focus', async ({ page }) => {
    await open(page, '/');
    await page.getByRole('button', { name: 'Search tools' }).focus();
    await page.keyboard.press('Control+k');
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await expect(page.getByRole('combobox', { name: 'Search tools and actions' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    expect(await activeLabel(page)).toBe('Search tools');
  });

  test('Enter opens the top match', async ({ page }) => {
    await open(page, '/');
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('combobox', { name: 'Search tools and actions' })).toBeFocused();
    await page.keyboard.type('jwt');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/jwt-decoder$/);
    await expect(page.getByRole('heading', { level: 1, name: 'JWT Decoder' })).toBeVisible();
  });
});

test.describe('keyboard shortcuts', () => {
  test('"/" focuses the home search, and the sidebar filter on tool pages', async ({ page }) => {
    await open(page, '/');
    await page.locator('body').click({ position: { x: 700, y: 5 } });
    await page.keyboard.press('/');
    await expect(page.locator('[data-page-search]')).toBeFocused();

    await open(page, '/jwt-decoder');
    await page.locator('main').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('/');
    expect(await activeLabel(page)).toBe('Filter tools');
  });

  test('"?" opens the shortcuts dialog', async ({ page }) => {
    await open(page, '/uuid-generator');
    await page.locator('main').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Shift+?');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  });

  test('Ctrl+Enter regenerates', async ({ page }) => {
    await open(page, '/uuid-generator');
    const output = page.locator('textarea[readonly]');
    await expect(output).not.toHaveValue('');
    const before = await output.inputValue();
    await page.keyboard.press('Control+Enter');
    await expect(output).not.toHaveValue(before);
  });
});

test.describe('favourites and recents', () => {
  test('a favourite survives a reload and shows in the sidebar', async ({ page }) => {
    await open(page, '/regex-tester');
    await page.getByRole('button', { name: 'Add to favorites' }).click();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Remove from favorites' })).toBeVisible();
    await expect(page.locator('aside').getByRole('heading', { name: 'Favorites' })).toBeVisible();
  });

  test('visited tools appear under Recently used', async ({ page }) => {
    await open(page, '/jwt-decoder');
    await open(page, '/');
    await expect(page.getByRole('region', { name: 'Recently used' }).getByRole('link', { name: 'JWT Decoder' })).toBeVisible();
  });
});

test.describe('URL state and share links', () => {
  test('options are written to the URL and restored on reload', async ({ page }) => {
    await open(page, '/json-formatter');
    await page.getByLabel('Indentation').selectOption('4');
    await expect(page).toHaveURL(/[?&]indent=4/);
    await page.reload();
    await expect(page.getByLabel('Indentation')).toHaveValue('4');
  });

  test('a share link restores the input and options, then clears the hash', async ({ page, browser }) => {
    await open(page, '/json-formatter?indent=4');
    const input = '{"shared":true,"n":[1,2]}';
    await page.getByLabel('Input', { exact: true }).fill(input);
    await page.getByRole('button', { name: /^Share/ }).click();
    await expect.poll(() => clipboard(page)).toMatch(/#s=1\./);
    const link = await clipboard(page);

    const other = await (await browser.newContext()).newPage();
    await open(other, link);
    await expect(other.getByLabel('Input', { exact: true })).toHaveValue(input);
    await expect(other).not.toHaveURL(/#s=/);
    expect(new URL(other.url()).searchParams.get('indent')).toBe('4');
  });

  test('a JWT token never changes the URL', async ({ page }) => {
    await open(page, '/jwt-decoder');
    const before = page.url();
    await page.locator('#jwt-input').fill('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc');
    await page.waitForTimeout(400);
    expect(page.url()).toBe(before);
    await expect(page.getByRole('button', { name: /^Share/ })).toHaveCount(0);
  });

  test('shared HTML opens in "On click" mode and does not render until Run', async ({ page, browser }) => {
    await open(page, '/html-preview');
    await page.getByLabel('HTML / CSS / JS').fill('<p id="shared">hi</p>');
    await page.getByRole('button', { name: /^Share/ }).click();
    await expect.poll(() => clipboard(page)).toMatch(/#s=1\./);
    const link = await clipboard(page);

    const other = await (await browser.newContext()).newPage();
    await open(other, link);
    await expect(other).toHaveURL(/[?&]mode=manual/);
    await other.waitForTimeout(600);
    await expect(other.frameLocator('iframe[title="HTML preview"]').locator('#shared')).toHaveCount(0);
    await other.getByRole('button', { name: /^Run/ }).click();
    await expect(other.frameLocator('iframe[title="HTML preview"]').locator('#shared')).toHaveText('hi');
  });
});

test.describe('saved drafts', () => {
  test('a shared Markdown link keeps the previous document and can restore it', async ({ page }) => {
    await open(page, '/markdown-preview');
    const editor = page.getByLabel('Markdown', { exact: true });
    await editor.fill('# Shared from a teammate');
    await page.getByRole('button', { name: /^Share/ }).click();
    await expect.poll(() => clipboard(page)).toMatch(/#s=1\./);
    const link = await clipboard(page);

    // The user's own work, saved in this browser.
    await editor.fill('# My own notes');
    await expect.poll(() => page.evaluate(() => localStorage.getItem('markdown-preview:doc'))).toContain('My own notes');

    await open(page, link);
    await expect(editor).toHaveValue('# Shared from a teammate');
    await page.getByRole('button', { name: 'Restore my document' }).click();
    await expect(editor).toHaveValue('# My own notes');
  });
});

test.describe('JSON Formatter output', () => {
  const output = (page: Page) => page.getByRole('region', { name: /^Formatted JSON, / });

  test('numbers lines, folds blocks and copies a value', async ({ page }) => {
    await open(page, '/json-formatter');
    await page.getByRole('button', { name: 'Sample' }).click();
    await expect(page.getByRole('region', { name: 'Formatted JSON, 17 lines' })).toBeVisible();
    const rows = output(page).locator('[data-line]');
    await expect(rows).toHaveCount(17);
    await expect(rows.nth(8)).toContainText('"owner": {');

    await page.getByRole('button', { name: 'Fold line 9' }).click();
    await expect(rows).toHaveCount(14);
    await page.getByRole('button', { name: 'Unfold line 9, 2 keys' }).click();
    await expect(rows).toHaveCount(17);

    await page.getByRole('button', { name: 'Collapse all' }).click();
    await expect(page.getByRole('button', { name: 'Unfold line 5, 2 items' })).toBeVisible();
    await expect(rows).toHaveCount(8);
    await page.getByRole('button', { name: 'Expand all' }).click();
    await expect(rows).toHaveCount(17);

    await rows.nth(8).hover();
    await page.getByRole('button', { name: 'Copy value on line 9' }).click();
    await expect.poll(() => clipboard(page)).toBe('{\n  "login": "octo",\n  "plan": null\n}');
  });

  test('Sort keys, Highlight syntax and Wrap long lines', async ({ page }) => {
    await open(page, '/json-formatter?view=tree');
    await expect(page).not.toHaveURL(/view=/);
    await page.getByRole('button', { name: 'Sample' }).click();
    const rows = output(page).locator('[data-line]');

    const sort = page.getByRole('switch', { name: 'Sort keys' });
    await expect(sort).toHaveAttribute('aria-checked', 'false');
    await sort.click();
    await expect(sort).toHaveAttribute('aria-checked', 'true');
    await expect(page).toHaveURL(/[?&]sort=1/);
    await expect(rows.nth(1)).toContainText('"active": true');

    await expect(output(page).locator('.text-code-key').first()).toBeVisible();
    await page.getByRole('switch', { name: 'Highlight syntax' }).click();
    await expect(output(page).locator('.text-code-key')).toHaveCount(0);

    const wrap = page.getByRole('switch', { name: 'Wrap long lines' });
    await wrap.click();
    await expect(wrap).toHaveAttribute('aria-checked', 'true');

    // View preferences are remembered in this browser; sorting is not.
    await open(page, '/json-formatter');
    await expect(page.getByRole('switch', { name: 'Wrap long lines' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('switch', { name: 'Highlight syntax' })).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByRole('switch', { name: 'Sort keys' })).toHaveAttribute('aria-checked', 'false');
  });

  test('find opens folded blocks; the gutter arrow reuses the output', async ({ page }) => {
    await open(page, '/json-formatter');
    await page.getByRole('button', { name: 'Sample' }).click();
    await page.getByRole('button', { name: 'Collapse all' }).click();
    await page.getByLabel('Find in output').fill('octo');
    await expect(page.getByText('1/1', { exact: true })).toBeVisible();
    await expect(output(page).locator('[data-active-match]')).toHaveText('octo');
    await expect(page.getByRole('button', { name: 'Fold line 9' })).toHaveAttribute('aria-expanded', 'true');

    const input = page.getByLabel('Input', { exact: true });
    const sample = await input.inputValue();
    await page.getByRole('button', { name: 'Use output as input' }).click();
    await expect(input).toHaveValue(JSON.stringify(JSON.parse(sample), null, 2));
    await expect(page.getByLabel('Find in output')).toHaveValue('');
  });

  test('large output only draws the rows on screen and still finds matches', async ({ page }) => {
    await open(page, '/json-formatter');
    const items = Array.from({ length: 2000 }, (_, i) => ({ id: i, name: `item-${i}` }));
    await page.getByLabel('Input', { exact: true }).fill(JSON.stringify({ items }));
    const view = page.getByRole('region', { name: 'Formatted JSON, 8,004 lines' });
    await expect(view).toBeVisible();
    await expect.poll(() => view.locator('[data-line]').count()).toBeLessThan(200);
    await page.getByLabel('Find in output').fill('item-1999');
    await expect(view.locator('[data-active-match]')).toBeInViewport();
    await expect(view.locator('[data-line="8000"]')).toBeVisible();

    // Pinned parent lines work with virtualised rows too, with the item number.
    const pinned = view.locator('[data-sticky-line]');
    await expect(pinned.first()).toContainText('"items": [');
    await expect(pinned.nth(1)).toHaveText(/\{\s*\[199\d\]$/);
  });

  test('Sticky parents pins the lines of the blocks scrolled past', async ({ page }) => {
    await open(page, '/json-formatter');
    // 13 lines per template; template 15 opens on line 200.
    const templates = Array.from({ length: 30 }, (_, i) => ({
      [`template_${i}`]: { match: `f${i}_*`, mapping: { type: 'keyword', fields: { raw: { type: 'text' } } } },
    }));
    await page.getByLabel('Input', { exact: true }).fill(JSON.stringify({ index: { mappings: { dynamic_templates: templates } } }));
    const view = output(page);
    const pinned = view.locator('[data-sticky-line]');
    await expect(view.locator('[data-line="205"]')).toBeAttached();
    await expect(pinned).toHaveCount(0);

    // Line 205 ("fields") at the top: its parents are pinned outermost first, never the root.
    await view.evaluate((el) => { el.scrollTop = el.querySelector<HTMLElement>('[data-line="205"]')!.offsetTop; });
    await expect(pinned).toHaveText([/^2\s+"index": \{$/, /^3\s+"mappings": \{$/, /^4\s+"dynamic_templates": \[$/, /^200\s+\{\s*\[15\]$/, /^201\s+"template_15": \{$/]);
    await expect(pinned.first()).toBeInViewport();

    // Clicking a pinned line scrolls to it, just below the lines still pinned above it.
    await pinned.nth(3).click();
    await expect(pinned).toHaveCount(3);
    const gap = await view.evaluate((el) => el.querySelector<HTMLElement>('[data-line="200"]')!.offsetTop - el.scrollTop);
    const rowHeight = await view.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    expect(Math.abs(gap - 3 * rowHeight)).toBeLessThan(2);

    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice']).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);

    // Off: nothing pinned, and the choice is remembered.
    const toggle = page.getByRole('switch', { name: 'Sticky parents' });
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(pinned).toHaveCount(0);
    await expect(page).toHaveURL(/[?&]sticky=0/);
    await open(page, '/json-formatter');
    await expect(page.getByRole('switch', { name: 'Sticky parents' })).toHaveAttribute('aria-checked', 'false');
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`no accessibility violations with output shown (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await open(page, '/json-formatter');
      await page.getByRole('button', { name: 'Sample' }).click();
      await page.getByRole('button', { name: 'Fold line 9' }).click();
      await page.getByLabel('Find in output').fill('o');
      await expect(output(page).locator('[data-active-match]')).toBeVisible();
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'])
        .analyze();
      const summary = violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}`));
      expect(summary).toEqual([]);
    });
  }

  test('the gutter arrow works in other tools too', async ({ page }) => {
    await open(page, '/sql-formatter');
    const formatted = await page.getByRole('textbox', { name: 'Formatted' }).inputValue();
    expect(formatted).not.toBe('');
    await page.getByRole('button', { name: 'Use output as input' }).click();
    await expect(page.getByRole('textbox', { name: 'SQL' })).toHaveValue(formatted);
  });
});

test.describe('mobile navigation', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the drawer opens and closes after navigating', async ({ page }) => {
    await open(page, '/');
    await page.getByRole('button', { name: 'Open navigation' }).click();
    const drawer = page.locator('dialog[open]');
    await expect(drawer).toBeVisible();
    await drawer.getByRole('link', { name: 'JWT Decoder' }).click();
    await expect(page).toHaveURL(/\/jwt-decoder$/);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  });
});

test.describe('Regex Tester', () => {
  const rx = (pattern: string, query = '') => `/regex-tester?p=${encodeURIComponent(pattern)}${query}`;
  const modeButton = (page: Page, name: string) => page.getByRole('group', { name: 'Mode' }).getByRole('button', { name });
  const sideButton = (page: Page, name: string) => page.getByRole('group', { name: 'Details' }).getByRole('button', { name });

  test('typing a pattern updates the matches, and hovering the explanation marks the pattern', async ({ page }) => {
    await open(page, '/regex-tester');
    await page.locator('#regex-pattern').fill('\\d{4}');
    await expect(page.getByText(/^3 matches · /)).toBeVisible();
    const explanation = page.getByRole('list', { name: 'Explanation' });
    await expect(explanation).toContainText('matches a digit');

    await explanation.locator('[data-node]').filter({ hasText: 'exactly 4 times' }).hover();
    const backdrop = page.locator('#regex-pattern').locator('xpath=preceding-sibling::div[@aria-hidden="true"]');
    await expect(backdrop.locator('.bg-rx-match-a')).toHaveText('{4}');
  });

  test('Replace, List (CSV) and Tests modes', async ({ page }) => {
    await open(page, rx('(\\d{4})-(\\d{2})-(\\d{2})', '&f=g'));

    await modeButton(page, 'Replace').click();
    await expect(page).toHaveURL(/[?&]mode=replace/);
    await page.getByLabel('Replace with').fill('$3/$2/$1');
    await expect(page.getByLabel('Replace result')).toHaveValue(/15\/03\/2024, 02\/11\/2024 and 20\/01\/2025/);

    await modeButton(page, 'List').click();
    await page.getByRole('group', { name: 'List format' }).getByRole('button', { name: 'CSV' }).click();
    await expect(page.getByLabel('List output')).toHaveValue(
      'match,index,end,group1,group2,group3\n2024-03-15,71,81,2024,03,15\n2024-11-02,83,93,2024,11,02\n2025-01-20,98,108,2025,01,20',
    );

    await modeButton(page, 'Tests').click();
    await page.getByRole('button', { name: 'Add test', exact: true }).click();
    await page.getByLabel('Test 1 text').fill('2024-01-02');
    await page.getByLabel('Test 1 expectation').selectOption('full');
    await page.getByRole('button', { name: 'Add test', exact: true }).click();
    await page.getByLabel('Test 2 text').fill('no date here');
    await expect(page.getByRole('img', { name: 'Passing' })).toHaveCount(1);
    await expect(page.getByRole('img', { name: 'Failing' })).toHaveCount(1);
    await expect(page.getByText('1/2 passing')).toBeVisible();
  });

  test('the quick reference inserts at the caret and toggles flags', async ({ page }) => {
    await open(page, rx('ab', '&side=ref'));
    const pattern = page.locator('#regex-pattern');
    await pattern.focus();
    await pattern.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(1, 1));
    await page.getByRole('button', { name: /^\\d Digit/ }).click();
    await expect(pattern).toHaveValue('a\\db');
    await expect(pattern).toBeFocused();

    const multiline = page.getByRole('button', { name: /^m multiline:/ });
    await multiline.click();
    await expect(multiline).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/[?&]f=gim(&|$)/);
  });

  test('Match info selects a match in the test string', async ({ page }) => {
    await open(page, '/regex-tester?side=info');
    await page.getByRole('list', { name: 'Matches' }).getByRole('button', { name: /^Match 2/ }).click();
    await expect(page.getByText('Ln 1, Col 38 · Match 2 of 2')).toBeVisible();
    const selection = await page.getByLabel('Test string', { exact: true }).evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd));
    expect(selection).toBe('sales@example.org');
  });

  test('a share link restores the test string and tests', async ({ page, browser }) => {
    await open(page, rx('^\\d+$', '&f=&mode=tests'));
    await page.getByLabel('Test string', { exact: true }).fill('12345');
    await page.getByRole('button', { name: 'Add test', exact: true }).click();
    await page.getByLabel('Test 1 text').fill('abc');
    await page.getByLabel('Test 1 expectation').selectOption('no-match');
    await page.getByRole('button', { name: /^Share/ }).click();
    await expect.poll(() => clipboard(page)).toMatch(/#s=1\./);
    const link = await clipboard(page);

    const other = await (await browser.newContext()).newPage();
    await open(other, link);
    await expect(other.getByLabel('Test string', { exact: true })).toHaveValue('12345');
    await expect(other.getByLabel('Test 1 text')).toHaveValue('abc');
    await expect(other.getByLabel('Test 1 expectation')).toHaveValue('no-match');
    await expect(other.getByText('1/1 passing')).toBeVisible();
    await expect(other).not.toHaveURL(/#s=/);
  });

  test('a runaway pattern is stopped, and the tool recovers', async ({ page }) => {
    await open(page, rx('(a+)+$', '&f='));
    await page.getByLabel('Test string', { exact: true }).fill(`${'a'.repeat(40)}b`);
    await expect(page.getByRole('alert')).toContainText('Stopped after 2s', { timeout: 6000 });
    await page.locator('#regex-pattern').fill('a+');
    await expect(page.getByText(/^1 match · /)).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('old ?tab=replace links open Replace mode', async ({ page }) => {
    await open(page, '/regex-tester?tab=replace');
    await expect(modeButton(page, 'Replace')).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/[?&]mode=replace/);
    await expect(page).not.toHaveURL(/[?&]tab=/);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`no accessibility violations in each mode and tab (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      const scan = async (label: string) => {
        // Let colour transitions on the buttons just clicked finish first.
        await page.waitForTimeout(300);
        const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
        const summary = violations.flatMap((v) => v.nodes.map((n) => `${label} ${v.id}: ${n.target.join(' ')}`));
        expect(summary).toEqual([]);
      };
      await open(page, rx('(?<year>\\d{4})-(\\d{2})', '&f=g&mode=replace&side=info'));
      await expect(page.getByRole('list', { name: 'Matches' })).toBeVisible();
      await scan('replace/info');
      await modeButton(page, 'List').click();
      await sideButton(page, 'Reference').click();
      await scan('list/ref');
      await modeButton(page, 'Tests').click();
      await page.getByRole('button', { name: 'Add test string' }).click();
      await sideButton(page, 'Code').click();
      await expect(page.getByText('1/1 passing')).toBeVisible();
      await scan('tests/code');
      await page.locator('#regex-pattern').fill('(a[b');
      await expect(page.getByText('Invalid pattern').first()).toBeVisible();
      await scan('error');
    });
  }
});
