const { chromium } = require('playwright');

async function gotoWithRetry(page, url, attempts = 3) {
  let lastError;
  for (let i = 1; i <= attempts; i++) {
    try {
      console.log(`Opening page attempt ${i}/${attempts}: ${url}`);
      await page.goto(url, {
        waitUntil: 'commit',
        timeout: 90000
      });
      await page.waitForLoadState('domcontentloaded', { timeout: 30000 }).catch(() => {});
      return;
    } catch (err) {
      lastError = err;
      console.log(`Attempt ${i} failed: ${err.message}`);
      if (i < attempts) {
        const waitMs = i * 5000;
        console.log(`Retrying in ${waitMs / 1000}s...`);
        await page.waitForTimeout(waitMs);
      }
    }
  }
  throw lastError;
}

(async () => {
  const username = process.env.JFS_USER;
  const password = process.env.JFS_PASS;

  if (!username || !password) {
    console.error('Error: JFS_USER or JFS_PASS secret is missing.');
    process.exit(1);
  }

  const atIndex = username.indexOf('@');
  const maskedEmail = atIndex > 0
    ? `${username.slice(0, 3)}***${username.slice(atIndex)}`
    : `${username.slice(0, 3)}***`;
  console.log(`Login email: ${maskedEmail}`);

  console.log('Launching browser...');
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
  });

  const page = await context.newPage();
  page.setDefaultTimeout(45000);

  try {
    // 1. Login Page
    console.log('Opening JFS login page...');
    await gotoWithRetry(page, 'https://joiningforsuccess.com/admin/login', 3);
    await page.waitForSelector('input[type="password"]', { timeout: 45000 });
    await page.waitForTimeout(2000);

    const userInput = page.locator('input[type="email"], input[name="email"], input[name="username"], input[type="text"]').first();
    const passInput = page.locator('input[type="password"]').first();
    const submitBtn = page.locator('button[type="submit"], input[type="submit"], button:has-text("Login"), button:has-text("Sign In")').first();

    await userInput.fill(username);
    await passInput.fill(password);
    await submitBtn.click();
    console.log('Login credentials submitted.');

    await page.waitForTimeout(6000);
    console.log('Current URL after login:', page.url());

    // 2. Navigate to All Products page with direct URL fallback
    console.log('Navigating to Products menu...');
    const productsUrl = 'https://joiningforsuccess.com/admin/products/list-products';
    const productsMenu = page.locator('a:has-text("Products"), span:has-text("Products")').first();
    const allProductsLink = page.locator('a[href*="/admin/products/list-products"], a:has-text("All Products"), span:has-text("All Products")').first();

    if (await productsMenu.isVisible({ timeout: 5000 }).catch(() => false)) {
      await productsMenu.click().catch(() => {});
      await page.waitForTimeout(2000);
    }

    if (await allProductsLink.isVisible({ timeout: 5000 }).catch(() => false)) {
      await allProductsLink.click({ timeout: 15000 }).catch(async () => {
        await gotoWithRetry(page, productsUrl, 2);
      });
    } else {
      console.log('All Products link not visible, navigating directly...');
      await gotoWithRetry(page, productsUrl, 2);
    }

    await page.waitForTimeout(6000);
    console.log('Products page URL:', page.url());

    await page.waitForSelector('table, .table, tr', { timeout: 20000 }).catch(() => {
      console.log('Table not found directly, checking fallback locators...');
    });

    let pageNum = 1;
    let totalRelisted = 0;

    while (true) {
      console.log('\n==========================================');
      console.log(`--- Page ${pageNum} checking ---`);
      console.log('==========================================');

      const relistButtons = page.locator('button:has-text("Relist"), a:has-text("Relist"), [title*="Relist" i], td:has-text("Relist") a, td:has-text("Relist") button');
      const count = await relistButtons.count();
      console.log(`Found ${count} Relist buttons on page ${pageNum}.`);

      if (count === 0) {
        const pageText = await page.innerText('body').catch(() => '');
        if (pageText.includes('Relist')) {
          console.log('Text "Relist" is present on page, but selector did not match.');
        } else {
          console.log('Relist text did not load on this page.');
        }
        break;
      }

      for (let i = 0; i < count; i++) {
        const btn = relistButtons.nth(i);
        if (await btn.isVisible({ timeout: 2000 }).catch(() => false)) {
          await btn.click({ force: true });
          totalRelisted++;
          console.log(`[#${totalRelisted}] Product relisted.`);
          await page.waitForTimeout(900);
        }
      }

      const nextBtn = page.locator('li.next a, a[rel="next"], a:has-text("Next"), button:has-text("Next"), .pagination .next a').first();
      const hasNext = await nextBtn.isVisible({ timeout: 3000 }).catch(() => false);
      const isDisabled = await nextBtn.getAttribute('class').then(cls => cls && cls.includes('disabled')).catch(() => false);

      if (hasNext && !isDisabled) {
        console.log(`Moving to page ${pageNum + 1}...`);
        await nextBtn.click({ force: true });
        pageNum++;
        await page.waitForTimeout(5000);
      } else {
        console.log('\nAll pages and products processed.');
        break;
      }
    }

    console.log(`\nProcess Complete! Total ${totalRelisted} products relisted.`);
  } catch (err) {
    console.error('Execution Error:', err.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
    console.log('Browser safely closed.');
  }
})();
