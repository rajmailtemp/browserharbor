import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { startDemo } from '../../demo/server.ts';
import { startHubProcess } from '../hubProcess.ts';

type HubProcess = Awaited<ReturnType<typeof startHubProcess>>;

export const test = base.extend<{ hub: HubProcess; demoUrl: string }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires this form
  demoUrl: async ({}, use) => {
    const demo = await startDemo();
    await use(demo.url);
    demo.server.close();
  },
  // eslint-disable-next-line no-empty-pattern
  hub: async ({}, use) => {
    const cleanUp: (() => unknown)[] = [];
    const hub = await startHubProcess({ after: ((run: () => unknown) => cleanUp.push(run)) as never });
    await use(hub);
    for (const run of cleanUp) await run();
  },
});
export { expect };

export const liveView = (page: Page): Locator => page.getByRole('application');

/** Waits until the live picture is really on the screen. */
export async function pictureShown(page: Page): Promise<void> {
  await expect(liveView(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Waiting for the first picture')).toBeHidden({ timeout: 30_000 });
}

/** Opens the dashboard, picks a browser by its visible name, and waits for the live picture. */
export async function openSession(page: Page, hub: { url: string; token: string }, browserName: string, url: string, screen?: string): Promise<void> {
  await page.goto(`${hub.url}/#token=${hub.token}`);
  await page.getByRole('radio', { name: browserName }).first().check();
  if (screen) await page.getByLabel('Screen').selectOption(screen);
  await page.getByLabel('Page address').fill(url);
  await page.getByRole('button', { name: 'Open browser' }).click();
  await pictureShown(page);
  await expect(page.getByRole('button', { name: 'Demo harbour', exact: true })).toBeVisible();
}

/** Where an element of the demo page is, measured by opening the same page in the same size. */
export async function findInDemo(page: Page, demoUrl: string, selector: string, viewport = { width: 1280, height: 720 }) {
  const copy = await page.context().newPage();
  await copy.setViewportSize(viewport);
  await copy.goto(demoUrl);
  const box = (await copy.locator(selector).boundingBox())!;
  await copy.close();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Clicks a point of the remote page, wherever the live view is and however it is zoomed. */
export async function clickRemote(page: Page, point: { x: number; y: number }): Promise<void> {
  const view = liveView(page);
  const size = await view.evaluate((canvas: HTMLCanvasElement) => ({ width: canvas.width, height: canvas.height }));
  const box = (await view.boundingBox())!;
  await page.mouse.click(box.x + (point.x / size.width) * box.width, box.y + (point.y / size.height) * box.height);
}

export function pixel(page: Page, x: number, y: number): Promise<number[]> {
  return liveView(page).evaluate((canvas: HTMLCanvasElement, at) => [...canvas.getContext('2d')!.getImageData(at.x, at.y, 1, 1).data].slice(0, 3), { x, y });
}
export const isBlue = async (page: Page) => { const [r, , b] = await pixel(page, 1200, 650); return b! > 140 && r! < 70; };
