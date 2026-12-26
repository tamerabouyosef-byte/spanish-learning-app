// Serve the repo with python3 -m http.server 3000 --bind 127.0.0.1
// With Playwright and Chromium installed, run node --test tests/core-bugs.test.cjs
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const fs = require('node:fs/promises');
const sample = require('../sample.json');

let browser;
before(async () => {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
});
after(async () => browser?.close());

async function openApp(t, width = 1366) {
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 768 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    t.after(async () => {
        await page.close();
        assert.deepEqual(errors, []);
    });
    page.setDefaultTimeout(5000);
    const response = await page.goto('http://127.0.0.1:3000/');
    assert.equal(response.status(), 200);
    assert.ok(await page.evaluate(() => !!window.bootstrap && !!document.querySelector('link[href*="bootstrap"]').sheet));
    await page.getByText(/No capsules yet/).waitFor();
    return page;
}

async function importLesson(page, buffer = Buffer.from(JSON.stringify(sample))) {
    const count = await page.locator('.learn-btn').count();
    const chooser = page.waitForEvent('filechooser');
    await page.click('#import-json-btn');
    await (await chooser).setFiles({ name: 'lesson.json', mimeType: 'application/json', buffer });
    await page.locator('.learn-btn').nth(count).waitFor();
}

async function download(page, selector) {
    const event = page.waitForEvent('download');
    await page.click(selector);
    return fs.readFile(await (await event).path());
}

async function fits(page) {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

test('Author Back immediately lists the saved lesson and it survives reload', async t => {
    const page = await openApp(t);
    await page.click('[data-view=author]');
    await page.fill('#meta-title', 'Saludos');
    await page.fill('#notes', 'Hola — Hello');
    await page.click('#saveBtn');
    await page.click('#backBtn');
    await page.locator('#library-view').getByText('Saludos').waitFor();
    await page.reload();
    await page.getByText('Saludos').waitFor();
    await fits(page);
});

test('Library and Learn exports retain metadata and import after study', async t => {
    const page = await openApp(t);
    await importLesson(page);
    const original = await download(page, '.export-btn');
    const { id } = JSON.parse(original);
    assert.ok(id);
    await page.click('.learn-btn');
    await page.fill('#noteSearch', 'Developers');
    assert.deepEqual(await page.locator('#noteList li').allTextContents(), [sample.notes[1]]);
    await page.click('[data-mode=flashcards]');
    await page.click('.flashcard-container');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.flashcard-inner')).transform.startsWith('matrix3d(-1,'));
    await page.click('#markKnown');
    await page.click('[data-mode=quiz]');
    await page.locator('#answers button').nth(1).click();
    await page.getByText('Your Score: 100%').waitFor();
    const learn = await download(page, '#exportCapsule');
    await page.reload();
    await page.getByText(/Known cards:/).locator('..').getByText('1').waitFor();
    const library = await download(page, '.export-btn');
    await page.click('.learn-btn');
    await page.click('[data-mode=flashcards]');
    assert.equal((await page.innerText('#markKnown')).trim(), 'Known ✓');
    await page.click('[data-view=library]');
    for (const backup of [original, learn, library]) {
        const lesson = JSON.parse(backup);
        assert.equal(lesson.id, id);
        assert.equal(lesson.schema, sample.schema);
        assert.deepEqual(lesson.meta, sample.meta);
        assert.deepEqual(lesson.quiz, sample.quiz);
        await importLesson(page, backup);
    }
});

async function startQuiz(t) {
    const page = await openApp(t);
    await importLesson(page);
    await page.click('.learn-btn');
    await page.click('[data-mode=quiz]');
    return page;
}

test('one click submits and a rapid second click cannot score twice', async t => {
    const page = await startQuiz(t);
    const answer = page.locator('#answers button').nth(1);
    await answer.click();
    await page.getByText('Your Score: 100%').waitFor();
    await page.click('#retryQuiz');
    await answer.dblclick();
    await page.getByText('Your Score: 100%').waitFor();
    await page.click('#retryQuiz');
    await page.locator('#answers button').first().dblclick();
    await page.getByText('Your Score: 0%').waitFor();
});

test('lower retry and later incorrect attempt preserve the highest score', async t => {
    const page = await startQuiz(t);
    const answers = page.locator('#answers button');
    await answers.nth(1).click();
    await page.click('#retryQuiz');
    for (const attempt of ['retry', 'reopened']) {
        if (attempt === 'reopened') {
            await page.click('.learn-btn');
            await page.click('[data-mode=quiz]');
        }
        await answers.first().click();
        await page.getByText('Your Score: 0%').waitFor();
        await page.reload();
        await page.getByText('100%', { exact: true }).waitFor();
    }
});

test('phone layout fits and the collapsed menu opens Author', async t => {
    const page = await openApp(t, 390);
    await importLesson(page);
    await fits(page);
    await page.click('.learn-btn');
    await fits(page);
    for (const mode of ['flashcards', 'quiz']) {
        await page.click('[data-mode=' + mode + ']');
        await fits(page);
    }
    await page.click('.navbar-toggler');
    await page.click('[data-view=author]');
    await page.waitForSelector('#meta-title');
    await fits(page);
});
