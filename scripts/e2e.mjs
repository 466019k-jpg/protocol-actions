// Сквозная проверка страницы в Chromium. Сервер не нужен: страница открывается как file://.
// Требует Playwright: npm install --no-save playwright && npx playwright install chromium
// Для запуска с готовым Chromium: CHROMIUM_EXECUTABLE=/путь/к/chromium node scripts/e2e.mjs

import { chromium } from 'playwright';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SHOTS = fileURLToPath(new URL('../docs/screenshots/', import.meta.url));
const PAGE_URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const DEMO_PATH = path.join(ROOT, 'demo_protocol.txt');
await mkdir(SHOTS, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.CHROMIUM_EXECUTABLE, args: ['--no-sandbox'] }
    : {}),
});

const failures = [];
const check = (condition, message) => {
  try {
    assert.ok(condition, message);
    console.log(`PASS  ${message}`);
  } catch {
    failures.push(message);
    console.log(`FAIL  ${message}`);
  }
};

async function createPage(viewport = { width: 1440, height: 1000 }) {
  const context = await browser.newContext({ viewport, locale: 'ru-RU' });
  const page = await context.newPage();
  const externalRequests = [];
  page.on('request', (request) => {
    if (/^https?:/i.test(request.url())) {
      externalRequests.push(request.url());
    }
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      failures.push(`console error: ${message.text()}`);
      console.log(`CONSOLE ERROR  ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => {
    failures.push(`page error: ${error.message}`);
    console.log(`PAGE ERROR  ${error.message}`);
  });
  return { context, page, externalRequests };
}

async function readDownload(download) {
  const raw = await readFile(await download.path());
  const hasBom = raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf;
  return { text: raw.toString('utf8').replace(/^\uFEFF/, ''), hasBom };
}

const { context, page, externalRequests } = await createPage();
await page.goto(PAGE_URL, { waitUntil: 'load' });

check((await page.title()).includes('Поручения из протокола'), 'страница открывается по file:// без сервера');
check((await page.locator('#result-status').innerText()) === 'Ждёт разбор', 'начальное состояние: «Ждёт разбор»');
check(await page.locator('#download-button').isDisabled(), 'скачивание заблокировано до разбора');
check(await page.locator('#print-button').isDisabled(), 'печать заблокирована до разбора');
check(await page.locator('#result-empty').isVisible(), 'показана подсказка для пустой таблицы');

await page.locator('#demo-button').click();
const demoText = await page.locator('#protocol-input').inputValue();
check(demoText.includes('Поручение: Подготовить сводку по ноябрьским отчётам'), 'кнопка «Загрузить пример» заполняет поле');
check((await page.locator('#input-status').innerText()).includes('Пример загружен'), 'пользователь видит, что пример загружен');
check((await page.locator('#result-status').innerText()) === 'Ждёт разбор', 'после загрузки примера результат ещё не построен');
check(await page.locator('#result-empty').isVisible(), 'до нажатия «Разобрать» таблица не показана');
check(
  (await page.locator('#protocol-input').evaluate((element) => element.scrollTop)) === 0,
  'после загрузки примера поле показывает начало текста, а не конец',
);

await page.locator('#parse-button').click();
check((await page.locator('#result-status').innerText()) === 'Готово', 'после разбора статус «Готово»');
check((await page.locator('#result-body tr').count()) === 3, 'учебный протокол даёт три строки');
check((await page.locator('#result-count').innerText()) === '3 поручения', 'счётчик показывает «3 поручения»');
check(await page.locator('#error-box').isHidden(), 'ошибок нет');
check(!(await page.locator('#download-button').isDisabled()), 'кнопка CSV доступна');
check(!(await page.locator('#print-button').isDisabled()), 'кнопка печати доступна');

const firstRow = await page.locator('#result-body tr').nth(0).locator('td').allInnerTexts();
check(firstRow[0] === '1' && firstRow[1] === 'Подготовить сводку по ноябрьским отчётам', 'первая строка: номер и поручение');
check(firstRow[2] === 'Иванова Анна' && firstRow[3] === '25.12.2026', 'первая строка: ответственный и срок');
check(firstRow[4] === 'Аналитический отдел' && firstRow[5] === 'Учесть замечания руководства', 'первая строка: служба и комментарий');
check(firstRow[6] === 'В работе', 'первая строка: статус «В работе»');
const thirdRow = await page.locator('#result-body tr').nth(2).locator('td').allInnerTexts();
check(thirdRow[3] === 'без срока', 'третья строка: срок «без срока»');
check(thirdRow[6] === 'Не начато', 'третья строка: статус по умолчанию');
await page.screenshot({ path: path.join(SHOTS, '01-main.png'), fullPage: true });
console.log('SHOT  docs/screenshots/01-main.png');

let downloadPromise = page.waitForEvent('download');
await page.locator('#download-button').click();
let download = await downloadPromise;
check(download.suggestedFilename() === 'porucheniya.csv', 'CSV скачивается с именем porucheniya.csv');
let csv = await readDownload(download);
check(csv.hasBom, 'CSV начинается с UTF-8 BOM для Excel');
const csvLines = csv.text.split('\r\n');
check(csvLines.length === 4, 'в CSV один заголовок и три строки данных');
check(csvLines[0] === 'Номер;Поручение;Ответственный;Срок;Служба;Комментарий;Статус', 'в CSV правильный заголовок');
check(
  csvLines[3] ===
    '3;Назначить ответственного за закупку;Сидорова Мария;без срока;Администрация;Обсудить на следующей встрече;Не начато',
  'в CSV правильная третья строка',
);

await page.locator('#protocol-input').fill(`${demoText}\n`);
check((await page.locator('#result-status').innerText()) === 'Текст изменён', 'изменение текста переводит результат в состояние «Текст изменён»');
check(await page.locator('#result-note').isVisible(), 'показано пояснение об изменённом тексте');
check(await page.locator('#download-button').isDisabled(), 'скачивание старой таблицы заблокировано');
check((await page.locator('#result-body tr').count()) === 3, 'старая таблица остаётся для просмотра до повторного разбора');
await page.locator('#parse-button').click();
check((await page.locator('#result-status').innerText()) === 'Готово', 'повторный разбор обновляет результат');
check(!(await page.locator('#download-button').isDisabled()), 'после обновления скачивание снова доступно');

await page.locator('#protocol-input').fill(
  [
    'Поручение: Сделать отчёт',
    'Срок: 31.02.2026',
    '',
    'Поручение: Позвонить клиенту',
    'Ответственный: Иванов Иван',
    'Срок: 01.01.2026',
    'Приоритет: Высокий',
  ].join('\n'),
);
await page.locator('#parse-button').click();
check(await page.locator('#error-box').isVisible(), 'некорректный протокол показывает блок ошибок');
check((await page.locator('#error-title').innerText()) === 'В тексте найдены ошибки', 'заголовок блока ошибок понятен');
const errorLines = await page.locator('#error-list .error-line').allInnerTexts();
check(JSON.stringify(errorLines) === JSON.stringify(['Строка 1', 'Строка 2', 'Строка 7']), 'ошибки показывают точные номера строк 1, 2 и 7');
const errorText = await page.locator('#error-list').innerText();
check(errorText.includes('не хватает обязательного поля «Ответственный»'), 'ошибка сообщает о пропущенном ответственном');
check(errorText.includes('Срок должен быть датой'), 'ошибка сообщает о неверной дате');
check(errorText.includes('Неизвестное поле «Приоритет»'), 'ошибка сообщает о неизвестном поле');
check((await page.locator('#result-status').innerText()) === 'Есть ошибки', 'статус результата — «Есть ошибки»');
check(await page.locator('#table-wrap').isHidden(), 'при ошибках таблица скрыта');
check((await page.locator('#result-count').innerText()) === 'Поручений пока нет', 'счётчик сброшен при ошибке');
check(await page.locator('#download-button').isDisabled(), 'скачивание при ошибке заблокировано');
await page.waitForTimeout(2700);
await page.screenshot({ path: path.join(SHOTS, '02-errors.png'), fullPage: true });
console.log('SHOT  docs/screenshots/02-errors.png');

await page.locator('#protocol-input').fill(
  [
    'Поручение: Сделать отчёт; "важно"',
    'Ответственный: =Иванов Иван',
    'Срок: 05.01.2027',
    'Комментарий: +уточнить',
    '',
    'Поручение: Позвонить клиенту',
    'Ответственный: Петрова Анна',
    'Срок: без срока',
    'Статус: В работе',
  ].join('\n'),
);
await page.locator('#parse-button').click();
check((await page.locator('#error-box').isHidden()), 'после исправления текста ошибки скрыты');
check((await page.locator('#result-body tr').count()) === 2, 'исправленный протокол даёт две строки');
const fixedFirst = await page.locator('#result-body tr').nth(0).locator('td').allInnerTexts();
check(fixedFirst[1] === 'Сделать отчёт; "важно"', 'таблица показывает исходный текст с кавычками как есть');
check(fixedFirst[6] === 'Не начато', 'необязательный статус снова получает значение по умолчанию');

downloadPromise = page.waitForEvent('download');
await page.locator('#download-button').click();
download = await downloadPromise;
csv = await readDownload(download);
const fixedCsvLines = csv.text.split('\r\n');
check(
  fixedCsvLines[1] === `1;"Сделать отчёт; ""важно""";'=Иванов Иван;05.01.2027;;'+уточнить;Не начато`,
  'CSV экранирует кавычки и разделитель и защищает формулы Excel',
);

await page.evaluate(() => {
  window.__printCalled = false;
  window.print = () => {
    window.__printCalled = true;
  };
});
await page.locator('#print-button').click();
check(await page.evaluate(() => window.__printCalled === true), 'кнопка печати вызывает window.print()');
await page.emulateMedia({ media: 'print' });
check(await page.locator('.site-header').isHidden(), 'при печати скрыт верхний колонтитул');
check(await page.locator('.input-panel').isHidden(), 'при печати скрыто поле ввода');
check(await page.locator('.result-actions').isHidden(), 'при печати скрыты кнопки');
check(await page.locator('#table-wrap').isVisible(), 'при печати видна таблица');
check(await page.locator('.print-title').isVisible(), 'при печати виден заголовок таблицы');
await page.screenshot({ path: path.join(SHOTS, '03-print.png'), fullPage: true });
console.log('SHOT  docs/screenshots/03-print.png');
const pdf = await page.pdf({ format: 'A4', landscape: true, printBackground: true });
check(pdf.subarray(0, 4).toString() === '%PDF', 'печатная версия сохраняется в PDF');
await page.emulateMedia({ media: 'screen' });

await page.locator('#clear-button').click();
check((await page.locator('#protocol-input').inputValue()) === '', 'кнопка «Очистить» очищает поле');
check((await page.locator('#result-status').innerText()) === 'Ждёт разбор', 'очистка возвращает состояние «Ждёт разбор»');
check(await page.locator('#result-empty').isVisible(), 'после очистки снова показана пустая таблица');
check(await page.locator('#download-button').isDisabled(), 'после очистки скачивание недоступно');
check(await page.locator('#error-box').isHidden(), 'после очистки ошибки скрыты');

await page.locator('#parse-button').click();
check(await page.locator('#error-box').isVisible(), 'разбор пустого поля показывает ошибку');
check((await page.locator('#error-list').innerText()).includes('Текст протокола пуст'), 'пустой ввод объясняется понятным сообщением');
check((await page.locator('#result-status').innerText()) === 'Есть ошибки', 'пустой ввод переводит результат в состояние ошибки');
await page.locator('#clear-button').click();

await page.locator('#file-input').setInputFiles({
  name: 'big.txt',
  mimeType: 'text/plain',
  buffer: Buffer.alloc(200 * 1024 + 1, 65),
});
await page.locator('#error-box').waitFor({ state: 'visible' });
check((await page.locator('#error-title').innerText()) === 'Не удалось загрузить файл', 'файл больше 200 КБ отклоняется с понятным заголовком');
check((await page.locator('#error-list').innerText()).includes('Файл больше 200 КБ'), 'сообщение о превышении размера файла');
check((await page.locator('#protocol-input').inputValue()) === '', 'слишком большой файл не заменяет текст в поле');
await page.locator('#clear-button').click();

await page.locator('#file-input').setInputFiles(DEMO_PATH);
await page.waitForFunction(() =>
  document.querySelector('#input-status')?.textContent.includes('Файл «demo_protocol.txt» загружен'),
);
check((await page.locator('#result-status').innerText()) === 'Ждёт разбор', 'после загрузки файла нужен разбор');
check((await page.locator('#protocol-input').inputValue()).includes('Проверить сроки по договорам'), 'файл .txt загружен в поле');
await page.locator('#parse-button').click();
check((await page.locator('#result-body tr').count()) === 3, 'загруженный из файла протокол разбирается в три строки');
check(externalRequests.length === 0, 'страница не делает внешних сетевых запросов');
await page.reload({ waitUntil: 'load' });
check((await page.locator('#result-status').innerText()) === 'Ждёт разбор', 'после перезагрузки страницы состояние не сохраняется — как заявлено в ограничениях');
await context.close();

const safety = await createPage();
await safety.page.goto(PAGE_URL, { waitUntil: 'load' });
await safety.page.locator('#protocol-input').fill(
  [
    'Поручение: <img src=x onerror="window.__xss=1">',
    'Ответственный: <script>window.__xss=2</script>',
    'Срок: 01.01.2027',
    'Комментарий: Проверка',
  ].join('\n'),
);
await safety.page.locator('#parse-button').click();
check((await safety.page.evaluate(() => window.__xss)) === undefined, 'HTML в данных выводится как текст и не исполняется');
check(
  (await safety.page.locator('#result-body tr').first().locator('td').nth(1).innerText()) ===
    '<img src=x onerror="window.__xss=1">',
  'опасный HTML в поручении показан обычным текстом',
);
check(
  (await safety.page.locator('#result-body tr').first().locator('td').nth(2).innerText()) ===
    '<script>window.__xss=2</script>',
  'опасный HTML в ответственном показан обычным текстом',
);
await safety.context.close();

const mobile = await createPage({ width: 390, height: 844 });
await mobile.page.goto(PAGE_URL, { waitUntil: 'load' });
await mobile.page.locator('#demo-button').click();
await mobile.page.locator('#parse-button').click();
check((await mobile.page.locator('#result-body tr').count()) === 3, 'на мобильной ширине разбираются три поручения');
check(await mobile.page.locator('.table-scroll-hint').isVisible(), 'на телефоне показана подсказка о прокрутке таблицы');
check(
  (await mobile.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0,
  'на ширине 390 px нет горизонтальной прокрутки страницы',
);
await mobile.page.screenshot({ path: path.join(SHOTS, '04-mobile.png'), fullPage: true });
console.log('SHOT  docs/screenshots/04-mobile.png');
await mobile.page.setViewportSize({ width: 320, height: 720 });
check(
  (await mobile.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0,
  'на ширине 320 px нет горизонтальной прокрутки страницы',
);
await mobile.context.close();

await browser.close();

if (failures.length > 0) {
  console.error(`\n${failures.length} проверок не прошло:`);
  for (const failure of failures) {
    console.error(` - ${failure}`);
  }
  process.exit(1);
}
console.log('\nВсе браузерные проверки прошли.');
