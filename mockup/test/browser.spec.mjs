import { expect, test } from '@playwright/test';
import { resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const assets = fileURLToPath(new URL('../', import.meta.url));
const origin = 'https://frame.test';
const now = '2026-09-23T17:00:00Z';

const sam = { id: 'sam', name: 'Sam', birthday: '09-23' };
const tay = { id: 'tay', name: 'Tay' };

function checkins() {
  return {
    sam: { town: 'Oslo', country: 'Norway', at: '2026-09-23T11:00:00Z' },
    tay: { town: 'Paris', country: 'France', at: '2026-09-23T12:00:00Z' },
  };
}

function startGrid(page) {
  return page.goto(origin + '/grid.html?now=' + now);
}

async function serveFrame(page, { config = null } = {}) {
  const external = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      external.push(url.origin);
      await route.abort();
      return;
    }
    if (url.pathname === '/config.js') {
      const body = config ? 'window.FRAME_CONFIG = ' + JSON.stringify(config) : '';
      await route.fulfill({ contentType: 'text/javascript', body });
      return;
    }
    const file = resolve(assets, '.' + decodeURIComponent(url.pathname));
    if (!file.startsWith(resolve(assets) + sep)) {
      await route.abort();
      return;
    }
    await route.fulfill({ path: file });
  });
  return external;
}

test('the preview shows fictional profiles and rotates without reading live data', async ({ page }) => {
  const external = await serveFrame(page, { config: { gridUrl: 'https://worker.test/grid', people: [sam] } });
  await page.goto(origin + '/preview.html?sample&now=' + now);
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('.tile')).toHaveCount(9);
  await expect(frame.getByText('Alex', { exact: true })).toBeVisible();
  await expect(frame.getByText('Sam', { exact: true })).toHaveCount(0);
  await expect(frame.locator('#local-temp')).toHaveText('9°C');
  await expect(page.locator('iframe')).toHaveCSS('height', '1280px');

  await page.getByRole('button', { name: 'Rotate' }).click();
  await expect(page.locator('iframe')).toHaveCSS('width', '1280px');
  await expect(frame.locator('.tile')).toHaveCount(9);
  expect(external).toEqual([]);
});

for (const count of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
  test(`the dashboard fits a roster of ${count} and reflows when rotated`, async ({ page }) => {
    const people = Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `Person ${i + 1}` }));
    const config = { gridUrl: origin + '/api/grid', viewerToken: 'test-viewer', people };
    await serveFrame(page, { config });
    await page.route(config.gridUrl, (route) => route.fulfill({ json: { checkins: {} } }));
    await startGrid(page);
    await expect(page.locator('.tile .name')).toHaveText(people.map((person) => person.name));

    async function checkLayout(expectedRows, minimumSize) {
      await expect(page.locator('.tile-row')).toHaveCount(expectedRows.length);
      for (const [i, size] of expectedRows.entries()) {
        await expect(page.locator('.tile-row').nth(i).locator('.tile')).toHaveCount(size);
      }
      const measurements = await page.locator('#grid').evaluate((grid) => {
        const area = grid.getBoundingClientRect();
        return Array.from(grid.querySelectorAll('.tile-row'), (row) => {
          const tiles = Array.from(row.children);
          const first = tiles[0].getBoundingClientRect();
          const last = tiles.at(-1).getBoundingClientRect();
          return {
            centreOffset: (first.left + last.right - area.left - area.right) / 2,
            tiles: tiles.map((tile) => {
              const tileBox = tile.getBoundingClientRect();
              const headshot = tile.querySelector('.pic').getBoundingClientRect();
              const caption = tile.querySelector('.caption').getBoundingClientRect();
              return {
                width: headshot.width,
                height: headshot.height,
                photoFits: headshot.left >= tileBox.left && headshot.right <= tileBox.right,
                captionFits: caption.top >= headshot.bottom - 1 && caption.bottom <= area.bottom,
              };
            }),
          };
        });
      });
      for (const row of measurements) {
        expect(Math.abs(row.centreOffset)).toBeLessThan(1);
        for (const tile of row.tiles) {
          expect(tile.width).toBe(tile.height);
          expect(tile.width).toBeGreaterThanOrEqual(minimumSize);
          expect(tile.photoFits && tile.captionFits).toBe(true);
        }
      }
    }

    const portrait = [[1], [1, 1], [2, 1], [2, 2], [3, 2], [3, 3], [3, 2, 2], [3, 3, 2], [3, 3, 3]];
    const landscapeRows = count === 2 ? [2] : portrait[count - 1];
    await checkLayout(portrait[count - 1], count <= 4 ? 340 : 222);
    await page.setViewportSize({ width: 1280, height: 800 });
    // When the row count stays the same, wait for the resize handler to refit the tiles.
    await expect(() => checkLayout(landscapeRows, count <= 4 ? 270 : 172)).toPass({ timeout: 3000 });
  });
}

test('a town opens its map and weather, while an expired tile shows only its profile', async ({ page }) => {
  const external = await serveFrame(page);
  await page.goto(origin + '/grid.html?sample&now=' + now);
  await page.getByText('Emi', { exact: true }).click();
  await expect(page.locator('#map-title')).toHaveText('Kyoto, Japan');
  await expect(page.locator('#map-view svg circle')).toBeVisible();
  await expect(page.locator('#map-weather-temp')).toHaveText('9°C');
  await page.locator('#map-title').click();
  await expect(page.locator('#map')).toBeHidden();

  await page.getByText('Sage', { exact: true }).click();
  await expect(page.locator('#map')).toBeHidden();
  await expect(page.locator('.tile').filter({ hasText: 'Sage' }).locator('.place')).toBeEmpty();
  expect(external).toEqual([]);
});

test('tapping local weather opens five days of forecast in landscape', async ({ page }) => {
  await serveFrame(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(origin + '/grid.html?sample&now=' + now);
  await page.locator('#local').click();
  await expect(page.locator('#fc-title')).toHaveText('Vancouver');
  await expect(page.locator('.fc-name')).toHaveText(['Today', 'Thu', 'Fri', 'Sat', 'Sun']);
  await page.locator('#fc-title').click();
  await expect(page.locator('#forecast')).toBeHidden();
});

test('live data uses the viewer token and restores the last good grid after reload', async ({ page }) => {
  const config = { gridUrl: origin + '/api/grid', viewerToken: 'test-viewer', people: [sam, tay] };
  await serveFrame(page, { config });
  let online = true;
  await page.route(origin + '/api/grid', async (route) => {
    expect(route.request().headers().authorization).toBe('Bearer test-viewer');
    await route.fulfill(online ? { json: { checkins: checkins() } } : { status: 503 });
  });
  await startGrid(page);
  await expect(page.getByText('Oslo, Norway', { exact: true })).toBeVisible();
  await expect(page.locator('#bday')).toHaveText(/Happy birthday Sam/);
  await expect(page.locator('#local')).toBeHidden();

  online = false;
  const failedRefresh = page.waitForResponse((response) => response.url() === config.gridUrl && response.status() === 503);
  await page.reload();
  await (await failedRefresh).finished();
  await expect(page.getByText('Oslo, Norway', { exact: true })).toBeVisible();
});

test('switching town maps ignores a late reply from the previous town', async ({ page }) => {
  await serveFrame(page, { config: { gridUrl: origin + '/api/grid', viewerToken: 'test-viewer', people: [sam, tay] } });
  await page.route(origin + '/api/grid', (route) => route.fulfill({ json: { checkins: checkins() } }));
  const osloPending = Promise.withResolvers();
  const finishOslo = Promise.withResolvers();
  await page.route('https://api.open-meteo.com/**', async (route) => {
    const latitude = Number(new URL(route.request().url()).searchParams.get('latitude'));
    const oslo = latitude > 55;
    if (oslo) {
      osloPending.resolve();
      await finishOslo.promise;
    }
    await route.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*' },
      json: { current: { temperature_2m: oslo ? 12 : 18, weather_code: 2, is_day: 1 } },
    });
  });

  await startGrid(page);
  await page.getByText('Oslo, Norway', { exact: true }).click();
  await osloPending.promise;
  await page.locator('#map-title').click();
  await page.getByText('Paris, France', { exact: true }).click();
  await expect(page.locator('#map-weather-temp')).toHaveText('18°C');

  const lateReply = page.waitForResponse((response) => response.url().includes('latitude=59.'));
  finishOslo.resolve();
  await (await lateReply).finished();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.locator('#map-title')).toHaveText('Paris, France');
  await expect(page.locator('#map-weather-temp')).toHaveText('18°C');
});

test('the packaged dashboard loads its sample, town map and weather assets @apk', async ({ page }) => {
  const root = process.env.SMART_FRAME_APK_ASSETS;
  test.skip(!root, 'Run npm run test:apk to build and check the signed APK.');
  const external = [];
  await page.route('http**://**/*', async (route) => {
    external.push(route.request().url());
    await route.abort();
  });
  const grid = pathToFileURL(resolve(root, 'grid.html'));
  grid.search = '?sample&now=' + now;
  await page.goto(grid.href);
  await expect(page.locator('.tile')).toHaveCount(9);
  await page.getByText('Emi', { exact: true }).click();
  await expect(page.locator('#map-view svg circle')).toBeVisible();
  await expect(page.locator('#map-weather-icon')).toHaveJSProperty('complete', true);
  expect(await page.locator('#map-weather-icon').evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
  expect(external).toEqual([]);
});
