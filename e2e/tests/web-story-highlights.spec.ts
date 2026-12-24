import { expect, test } from '@playwright/test';

const realWebUrl = process.env.WEB_E2E_REAL_URL ?? 'http://127.0.0.1:4174';
const photo = '/images/cabinet-hinge-hero.webp';
const poster = '/images/cabinet-drawer-hero.webp';
const clip = '/__story_fixture__/clip.mp4';

// Real browser build with a deliberately synthetic public feed: never mutate
// the shared database, upload to a real bucket, or claim provider acceptance.
test('story strip opens photo and video, preserves navigation and restores focus', async ({ page }) => {
  let videoRequests = 0;
  await page.route('**/__story_fixture__/clip.mp4', route => {
    videoRequests++;
    return route.fulfill({status:404, body:''});
  });
  await page.route('**/api/v1/catalog/homepage-highlights', route => route.fulfill({headers:{'access-control-allow-origin':'*'},json:{data:{highlights:[{
    id:'fixture-group',title:'آموزش نمونه',coverUrl:photo,slides:[
      {id:'photo',kind:'IMAGE',url:photo,alt:'تصویر لولا',caption:'راهنمای نمونه',href:'/categories/concealed-cabinet-hinges',ctaLabel:'مشاهده لولاها'},
      {id:'video',kind:'VIDEO',url:clip,posterUrl:poster,alt:'ویدیوی آزمایشی'},
    ],
  }]}}}));
  await page.clock.install();
  await page.goto(realWebUrl);
  await expect.poll(async () => {
    await page.clock.fastForward(31_000);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    return page.getByRole('button',{name:'آموزش نمونه'}).isVisible();
  }, {timeout:10000}).toBe(true);
  const strip = page.getByRole('region',{name:'استوری و هایلایت'});
  const opener = strip.getByRole('button',{name:'آموزش نمونه'});
  await expect(opener).toBeVisible();
  await expect(page.locator('video[src="'+clip+'"]')).toHaveCount(0);
  expect(videoRequests).toBe(0);

  await opener.click();
  const dialog=page.getByRole('dialog',{name:'آموزش نمونه'});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('img',{name:'تصویر لولا'})).toBeVisible();
  await dialog.getByRole('button',{name:'توقف نمایش'}).click();
  await expect(dialog.getByRole('button',{name:'ادامه نمایش'})).toBeVisible();
  await expect(dialog.getByRole('link',{name:'مشاهده لولاها'})).toHaveAttribute('href','/categories/concealed-cabinet-hinges');
  await dialog.getByRole('button',{name:'بعدی'}).click();
  const video=dialog.locator('video');
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute('preload','none');
  await expect(video).toHaveAttribute('poster',poster);
  expect(await video.evaluate((element: HTMLVideoElement)=>element.autoplay)).toBe(false);
  await dialog.getByRole('button',{name:'قبلی'}).click();
  await expect(dialog.getByRole('img',{name:'تصویر لولا'})).toBeVisible();
  await dialog.getByRole('button',{name:'بستن هایلایت'}).click();
  await expect(dialog).not.toBeVisible();
  await expect(opener).toBeFocused();
});
