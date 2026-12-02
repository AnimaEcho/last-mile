import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const fixed = pathToFileURL(path.join(root, 'examples/after.html')).href;

async function withPage(run) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(fixed);
    await run(page);
  } finally {
    await browser.close();
  }
}

test('the fixed checkout explains an empty submit and stays usable', async () => {
  await withPage(async (page) => {
    assert.equal(await page.locator('#billing-name').getAttribute('aria-describedby'), null, 'no error is tied to the field before one exists');
    await page.locator('#promo').press('Enter');
    await assert.doesNotReject(page.locator('#name-error').waitFor({ state: 'visible' }));
    assert.equal(await page.locator('#billing-name').getAttribute('aria-describedby'), 'name-error');
    assert.equal(await page.locator('#checkout .pay').textContent(), 'Pay $144');
    assert.equal(await page.evaluate(() => window.payments), 0);
    await page.locator('#billing-name').fill('Ada');
    assert.equal(await page.locator('#name-error').isHidden(), true, 'the error clears as soon as it is fixed');
    assert.equal(await page.locator('#billing-name').getAttribute('aria-describedby'), null, 'and it is no longer read out');
  });
});

test('Enter pays once, however often it is sent, and the flow ends', async () => {
  await withPage(async (page) => {
    await page.locator('#billing-name').fill('Ada');
    await page.locator('#billing-name').press('Enter');
    await page.locator('#billing-name').press('Enter');
    await page.locator('#checkout .pay').click({ force: true });
    assert.equal(await page.locator('#checkout .pay').textContent(), 'Paying');
    assert.equal(await page.locator('.close').isDisabled(), true, 'the checkout cannot be closed while the payment is pending');
    assert.equal(await page.locator('#billing-name').evaluate((el) => el.readOnly), true);
    await page.locator('#status').filter({ hasText: 'Demo payment complete' }).waitFor();
    assert.equal(await page.locator('#status').textContent(), 'Demo payment complete. No charge was made');
    assert.equal(await page.locator('#checkout .pay').textContent(), 'Paid');
    await page.locator('#checkout .pay').click({ force: true });
    await page.waitForTimeout(800);
    assert.equal(await page.evaluate(() => window.payments), 1);
    assert.equal(await page.locator('.close').isDisabled(), false, 'and can be closed again once it is done');
    assert.equal(await page.locator('#billing-name').inputValue(), 'Ada');
    assert.equal(await page.locator('#billing-email').count(), 1, 'the fixed form keeps every field of the broken one');
    assert.equal(new URL(page.url()).search, '', 'nothing typed ends up in the URL');
  });
});

test('a promo code is answered, not silently ignored', async () => {
  await withPage(async (page) => {
    await page.locator('#billing-name').fill('Ada');
    await page.locator('#promo').fill('SPRING');
    await page.locator('#promo').press('Enter');
    await page.locator('#promo-error').waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => window.payments), 0);
    assert.equal(await page.locator('#checkout .pay').textContent(), 'Pay $144');
    await page.locator('#promo').fill('');
    assert.equal(await page.locator('#promo-error').isHidden(), true);
  });
});

test('a malformed email stops the payment and stays editable', async () => {
  await withPage(async (page) => {
    await page.locator('#billing-name').fill('Ada');
    await page.locator('#billing-email').fill('not-an-email');
    await page.locator('#billing-email').press('Enter');
    await page.locator('#email-error').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#billing-email').getAttribute('aria-describedby'), 'email-error');
    assert.equal(await page.locator('#checkout .pay').textContent(), 'Pay $144');
    assert.equal(await page.evaluate(() => window.payments), 0);
    assert.equal(await page.locator('#billing-email').evaluate((el) => el.readOnly), false);
    await page.locator('#billing-email').fill('ada@example.com');
    assert.equal(await page.locator('#email-error').isHidden(), true);
    assert.equal(await page.locator('#billing-name').getAttribute('required'), '');
  });
});

test('the header controls do what they say', async () => {
  await withPage(async (page) => {
    const help = page.locator('.help');
    await help.click();
    assert.equal(await help.getAttribute('aria-expanded'), 'true');
    assert.equal(await help.getAttribute('aria-controls'), 'help-answer');
    const box = await page.locator('#help-answer').boundingBox();
    const view = page.viewportSize();
    assert.ok(box && box.y >= 0 && box.y + box.height <= view.height && box.x >= 0 && box.x + box.width <= view.width, 'the answer shows on screen, next to the button');
    const trigger = await help.boundingBox();
    assert.ok(box.y >= trigger.y + trigger.height && box.y - (trigger.y + trigger.height) < 24 && box.x <= trigger.x && box.x + box.width >= trigger.x, 'right under the button');
    await help.click();
    assert.equal(await page.locator('#help-answer').isHidden(), true);

    await page.locator('#billing-name').fill('Ada');
    await page.locator('.close').click();
    assert.equal(await page.locator('#checkout-view').isHidden(), true, 'Close leaves the checkout');
    for (const gone of ['header a >> nth=0', '.help', '.close']) assert.equal(await page.locator(gone).isHidden(), true, 'and the controls that belong to it leave too');
    assert.match(await page.locator('#closed-view').textContent(), /Checkout closed. Your plan has not changed/);
    await page.locator('#reopen').click();
    assert.equal(await page.locator('#checkout-view').isVisible(), true);
    assert.equal(await page.locator('.close').isVisible(), true);
    assert.equal(await page.locator('#billing-name').inputValue(), 'Ada', 'and nothing typed is lost');
  });
});

test('the press moves for the primary pointer button only, never for a key', async () => {
  await withPage(async (page) => {
    const pay = page.locator('#checkout .pay');
    const scale = () => pay.locator('.face').evaluate((el) => getComputedStyle(el).scale);
    const height = () => pay.evaluate((el) => el.getBoundingClientRect().height);
    await pay.focus();
    await page.keyboard.down('Space');
    await page.waitForTimeout(250);
    assert.equal(await scale(), 'none');
    await page.keyboard.up('Space');

    await page.reload();
    const box = await pay.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down({ button: 'right' });
    await page.waitForTimeout(250);
    assert.equal(await scale(), 'none', 'a right click gives no press');
    await page.mouse.up({ button: 'right' });
    await page.mouse.down();
    await page.waitForTimeout(300);
    assert.equal(await scale(), '0.97');
    assert.equal(await height(), 44, 'the hit box keeps its size while the face is pressed');
    await page.mouse.up();
    await page.waitForTimeout(300);
    assert.equal(await scale(), 'none');
  });
});

test('the header still fits at 320 pixels, with both 44 pixel targets reachable', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
    await page.goto(fixed);
    assert.ok(await page.evaluate(() => document.scrollingElement.scrollWidth <= document.scrollingElement.clientWidth), 'nothing scrolls sideways');
    const mine = await page.evaluate(() => {
      const link = document.querySelectorAll('header a')[1];
      const box = link.getBoundingClientRect();
      return document.elementFromPoint(box.right - 1, box.top + box.height / 2) === link;
    });
    assert.ok(mine, 'the last pixel of Payment still belongs to Payment');
    assert.ok(await page.evaluate(() => Boolean(document.getElementById('offer').compareDocumentPosition(document.querySelector('main h1')) & Node.DOCUMENT_POSITION_FOLLOWING)), 'the offer comes before the heading, as in the broken screen');
    for (const control of ['.help', '.close']) {
      const reach = await page.evaluate((selector) => {
        const el = document.querySelector(selector);
        const box = el.getBoundingClientRect();
        const cx = box.left + box.width / 2;
        const cy = box.top + box.height / 2;
        return [[-21.5, -21.5], [21.5, -21.5], [-21.5, 21.5], [21.5, 21.5], [-21.5, 0], [21.5, 0], [0, -21.5], [0, 21.5]].every(([dx, dy]) => document.elementFromPoint(cx + dx, cy + dy) === el);
      }, control);
      assert.ok(reach, `${control} can be hit across its 44 pixel area`);
    }
  } finally {
    await browser.close();
  }
});
