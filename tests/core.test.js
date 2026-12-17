const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../core.js');

const demoFile = fs
  .readFileSync(path.join(__dirname, '..', 'demo_protocol.txt'), 'utf8')
  .replace(/\r\n?/g, '\n');

function lines(...items) {
  return items.join('\n');
}

function errorText(result) {
  return result.errors.map((error) => `${error.line ?? '-'}: ${error.message}`).join('\n');
}

test('демо-файл совпадает со встроенным примером и разбирается в три поручения', () => {
  assert.equal(demoFile.trim(), Core.DEMO_PROTOCOL.trim());

  const result = Core.parseProtocol(demoFile);
  assert.equal(result.ok, true);
  assert.equal(result.tasks.length, 3);
  assert.deepEqual(result.tasks[0], {
    number: 1,
    task: 'Подготовить сводку по ноябрьским отчётам',
    responsible: 'Иванова Анна',
    deadline: '25.12.2026',
    department: 'Аналитический отдел',
    comment: 'Учесть замечания руководства',
    status: 'В работе',
  });
  assert.equal(result.tasks[1].number, 2);
  assert.equal(result.tasks[2].number, 3);
  assert.equal(result.tasks[2].deadline, 'без срока');
  assert.equal(result.tasks[2].status, 'Не начато');
});

test('BOM, переводы строк CRLF и регистр названий полей не ломают разбор', () => {
  const text = `\uFEFF${lines(
    'ПОРУЧЕНИЕ: Сделать отчёт',
    'ответственный: Иванов Иван',
    'Срок: 01.01.2027',
    'СТАТУС: в работе',
  ).replace(/\n/g, '\r\n')}`;

  const result = Core.parseProtocol(text);
  assert.equal(result.ok, true);
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].task, 'Сделать отчёт');
  assert.equal(result.tasks[0].responsible, 'Иванов Иван');
  assert.equal(result.tasks[0].status, 'В работе');
});

test('пустой выбор необязательных полей допустим, статус подставляется по умолчанию', () => {
  const result = Core.parseProtocol(
    lines(
      'Поручение: Позвонить клиенту',
      'Ответственный: Сергеева Ольга',
      'Срок: 02.01.2027',
      'Служба:',
      'Комментарий:',
      'Статус:',
    ),
  );

  assert.equal(result.ok, true);
  assert.equal(result.tasks[0].department, '');
  assert.equal(result.tasks[0].comment, '');
  assert.equal(result.tasks[0].status, 'Не начато');
});

test('пустой текст, одни пробелы и переводы строк отклоняются с понятным сообщением', () => {
  for (const value of ['', '   ', '\n\n\t\n']) {
    const result = Core.parseProtocol(value);
    assert.equal(result.ok, false);
    assert.match(result.errors[0].message, /Текст протокола пуст/);
    assert.equal(result.errors[0].line, null);
  }
});

test('строка без двоеточия и неизвестное поле дают ошибки с номерами строк', () => {
  const result = Core.parseProtocol(
    lines(
      'Поручение: Сделать отчёт',
      'просто строка',
      'Ответственный: Иванов Иван',
      'Срок: 01.01.2027',
      'Приоритет: Высокий',
    ),
  );

  assert.equal(result.ok, false);
  const text = errorText(result);
  assert.match(text, /2: Строка не по шаблону/);
  assert.match(text, /5: Неизвестное поле «Приоритет»/);
  assert.equal(result.tasks.length, 0);
});

test('отсутствующие и пустые обязательные поля отмечаются на нужных строках', () => {
  const result = Core.parseProtocol(
    lines(
      'Поручение: Сделать отчёт',
      'Срок: 01.01.2027',
      '',
      'Поручение: Позвонить клиенту',
      'Ответственный:',
      'Срок: 02.01.2027',
    ),
  );

  assert.equal(result.ok, false);
  const text = errorText(result);
  assert.match(text, /1: В поручении не хватает обязательного поля «Ответственный»/);
  assert.match(text, /5: Поле «Ответственный» не заполнено/);
  assert.equal(result.tasks.length, 0);
});

test('дата проверяется по календарю, включая високосные годы', () => {
  assert.equal(Core.isValidDate('29.02.2024'), true);
  assert.equal(Core.isValidDate('29.02.2025'), false);
  assert.equal(Core.isValidDate('31.04.2026'), false);
  assert.equal(Core.isValidDate('31.12.2026'), true);
  assert.equal(Core.isValidDate('1.1.2026'), false);
  assert.equal(Core.isValidDate('01.01.26'), false);
  assert.equal(Core.isValidDate('00.01.2026'), false);
  assert.equal(Core.isValidDate('01.13.2026'), false);
  assert.equal(Core.isValidDate('01.01.0999'), false);

  const bad = Core.parseProtocol(
    lines(
      'Поручение: Проверить договор',
      'Ответственный: Петров Сергей',
      'Срок: 31.04.2026',
    ),
  );
  assert.equal(bad.ok, false);
  assert.match(errorText(bad), /3: Срок должен быть датой/);

  const noDeadline = Core.parseProtocol(
    lines(
      'Поручение: Согласовать бюджет',
      'Ответственный: Петров Сергей',
      'Срок: Без срока',
    ),
  );
  assert.equal(noDeadline.ok, true);
  assert.equal(noDeadline.tasks[0].deadline, 'без срока');
});

test('неизвестный статус отклоняется, известный принимается без учёта регистра', () => {
  const bad = Core.parseProtocol(
    lines(
      'Поручение: Сделать отчёт',
      'Ответственный: Иванов Иван',
      'Срок: 01.01.2027',
      'Статус: Ждёт',
    ),
  );
  assert.equal(bad.ok, false);
  assert.match(errorText(bad), /4: Неизвестный статус «Ждёт»/);

  const good = Core.parseProtocol(
    lines(
      'Поручение: Сделать отчёт',
      'Ответственный: Иванов Иван',
      'Срок: 01.01.2027',
      'Статус: выполнено',
    ),
  );
  assert.equal(good.ok, true);
  assert.equal(good.tasks[0].status, 'Выполнено');
});

test('нарушение порядка и повтор полей показываются вместе с другими ошибками', () => {
  const result = Core.parseProtocol(
    lines(
      'Поручение: Сделать отчёт',
      'Ответственный: Иванов Иван',
      'Срок: 01.01.2027',
      '',
      'Ответственный: Петров Сергей',
      'Поручение: Позвонить клиенту',
      'Срок: 02.01.2027',
      'Срок: 03.01.2027',
      'Служба:',
    ),
  );

  assert.equal(result.ok, false);
  const text = errorText(result);
  assert.match(text, /6: Поле «Поручение» стоит не в том порядке/);
  assert.match(text, /8: Поле «Срок» повторяется/);
  assert.match(result.errors[0].message, /Поле «Поручение» стоит не в том порядке/);
  assert.equal(result.tasks.length, 0);
});

test('слишком длинные значения и слишком большой текст отклоняются', () => {
  const longTask = Core.parseProtocol(
    lines(
      `Поручение: ${'а'.repeat(Core.LIMITS.maxTaskLength + 1)}`,
      'Ответственный: Иванов Иван',
      'Срок: 01.01.2027',
    ),
  );
  assert.equal(longTask.ok, false);
  assert.match(errorText(longTask), /длиннее 300 символов/);

  const longResponsible = Core.parseProtocol(
    lines(
      'Поручение: Сделать отчёт',
      `Ответственный: ${'б'.repeat(Core.LIMITS.maxResponsibleLength + 1)}`,
      'Срок: 01.01.2027',
    ),
  );
  assert.equal(longResponsible.ok, false);
  assert.match(errorText(longResponsible), /длиннее 120 символов/);

  const huge = Core.parseProtocol('а'.repeat(Core.LIMITS.maxTextBytes + 1));
  assert.equal(huge.ok, false);
  assert.match(huge.errors[0].message, /Текст больше 200 КБ/);
});

test('количество поручений ограничено сотней', () => {
  const blocks = Array.from({ length: Core.LIMITS.maxTasks + 1 }, (_, index) =>
    lines(
      `Поручение: Задача ${index + 1}`,
      'Ответственный: Иванов Иван',
      'Срок: 01.01.2027',
    ),
  ).join('\n\n');

  const result = Core.parseProtocol(blocks);
  assert.equal(result.ok, false);
  assert.match(result.errors[0].message, /не может быть больше 100 поручений/);
});

test('номер поручения всегда присваивается по порядку, поле «Номер» не входит в шаблон', () => {
  const two = Core.parseProtocol(
    lines(
      'Поручение: Первая задача',
      'Ответственный: Иванов Иван',
      'Срок: 01.01.2027',
      '',
      'Поручение: Вторая задача',
      'Ответственный: Петров Сергей',
      'Срок: 02.01.2027',
    ),
  );
  assert.equal(two.ok, true);
  assert.deepEqual(two.tasks.map((task) => task.number), [1, 2]);

  const withNumber = Core.parseProtocol(
    lines(
      'Номер: 7',
      'Поручение: Первая задача',
      'Ответственный: Иванов Иван',
      'Срок: 01.01.2027',
    ),
  );
  assert.equal(withNumber.ok, false);
  assert.match(errorText(withNumber), /Неизвестное поле «Номер»/);
});

test('CSV содержит нужный заголовок, три строки и точные значения демо-протокола', () => {
  const parsed = Core.parseProtocol(demoFile);
  const csv = Core.buildCsv(parsed.tasks);
  assert.equal(csv.charCodeAt(0), 'Н'.charCodeAt(0));
  assert.equal(csv.includes('\uFEFF'), false);
  const csvLines = csv.split('\r\n');
  assert.equal(csvLines.length, 4);
  assert.equal(csvLines[0], 'Номер;Поручение;Ответственный;Срок;Служба;Комментарий;Статус');
  assert.equal(
    csvLines[1],
    '1;Подготовить сводку по ноябрьским отчётам;Иванова Анна;25.12.2026;Аналитический отдел;Учесть замечания руководства;В работе',
  );
  assert.equal(
    csvLines[3],
    '3;Назначить ответственного за закупку;Сидорова Мария;без срока;Администрация;Обсудить на следующей встрече;Не начато',
  );
});

test('CSV экранирует разделитель и кавычки и защищает формулы Excel', () => {
  const csv = Core.buildCsv([
    {
      number: 1,
      task: 'Сделать; "важно"',
      responsible: '=Иванов',
      deadline: '01.01.2027',
      department: 'Отдел; продаж',
      comment: '+уточнить',
      status: 'Не начато',
    },
  ]);
  const row = csv.split('\r\n')[1];
  assert.equal(
    row,
    '1;"Сделать; ""важно""";\'=Иванов;01.01.2027;"Отдел; продаж";\'+уточнить;Не начато',
  );
});

test('разбор не изменяет исходный массив и возвращает пустой список при ошибке', () => {
  const parsed = Core.parseProtocol(demoFile);
  const snapshot = JSON.stringify(parsed.tasks);
  const csv = Core.buildCsv(parsed.tasks);
  assert.equal(JSON.stringify(parsed.tasks), snapshot);
  assert.ok(csv.endsWith('Не начато'));

  const bad = Core.parseProtocol('Поручение: Без ответственного');
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.tasks, []);
});
