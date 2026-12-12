import { test, expect } from '../fixtures.mjs';

const panel = page => page.locator('#tools [data-tool], #tools [data-run]:not([data-run=settings])').evaluateAll(bs => bs.map(b => b.dataset.tool || b.dataset.run));

test('quick access: reorder by drag and by buttons, add and remove', async ({ app }) => {
  await app.locator('#bSet').click();
  await expect(app.locator('#qorder .qitem')).not.toHaveCount(0);
  const before = await panel(app);
  const last = before.at(-1);

  // drag the last row to the top
  const handle = app.locator(`#setBody [data-drag="${last}"]`);
  const first = app.locator('#qorder .qitem').first();
  const hb = await handle.boundingBox(), fb = await first.boundingBox();
  await app.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await app.mouse.down();
  await app.mouse.move(hb.x + hb.width / 2, fb.y + 4, { steps: 12 });
  await app.mouse.up();
  await expect.poll(() => panel(app)).toEqual([last, ...before.slice(0, -1)]);

  // buttons: down, then back to start
  await app.locator(`#setBody [data-mv="${last}"][data-d="1"]`).click();
  expect((await panel(app))[1]).toBe(last);
  await app.locator(`#setBody [data-mv="${last}"][data-d="-999"]`).click();
  expect((await panel(app))[0]).toBe(last);

  // remove and add back (goes to the end)
  await app.locator(`#setBody [data-qdel="${last}"]`).click();
  expect(await panel(app)).not.toContain(last);
  await app.locator(`#setBody [data-qadd="${last}"]`).click();
  expect((await panel(app)).at(-1)).toBe(last);

  // order survives a reload
  const now = await panel(app);
  await app.reload();
  expect(await panel(app)).toEqual(now);
});
