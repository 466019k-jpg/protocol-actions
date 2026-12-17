(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ProtocolCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FIELD_LABELS = Object.freeze([
    'Поручение',
    'Ответственный',
    'Срок',
    'Служба',
    'Комментарий',
    'Статус',
  ]);
  const REQUIRED_FIELDS = Object.freeze(['Поручение', 'Ответственный', 'Срок']);
  const STATUSES = Object.freeze(['Не начато', 'В работе', 'Выполнено', 'Отменено']);
  const DEFAULT_STATUS = 'Не начато';
  const NO_DEADLINE = 'без срока';
  const LIMITS = Object.freeze({
    maxTextBytes: 200 * 1024,
    maxTasks: 100,
    maxTaskLength: 300,
    maxResponsibleLength: 120,
    maxDepartmentLength: 120,
    maxCommentLength: 300,
  });

  const LABEL_BY_LOWER = new Map(FIELD_LABELS.map((label) => [label.toLowerCase(), label]));
  const ORDER_BY_LABEL = new Map(FIELD_LABELS.map((label, index) => [label, index]));
  const FIELD_LIMITS = Object.freeze({
    Поручение: LIMITS.maxTaskLength,
    Ответственный: LIMITS.maxResponsibleLength,
    Служба: LIMITS.maxDepartmentLength,
    Комментарий: LIMITS.maxCommentLength,
  });

  const DEMO_PROTOCOL =
    [
      'Поручение: Подготовить сводку по ноябрьским отчётам',
      'Ответственный: Иванова Анна',
      'Срок: 25.12.2026',
      'Служба: Аналитический отдел',
      'Комментарий: Учесть замечания руководства',
      'Статус: В работе',
      '',
      'Поручение: Проверить сроки по договорам',
      'Ответственный: Петров Сергей',
      'Срок: 18.12.2026',
      'Служба: Юридический отдел',
      'Комментарий: Только договоры с истекающим сроком',
      'Статус: Не начато',
      '',
      'Поручение: Назначить ответственного за закупку',
      'Ответственный: Сидорова Мария',
      'Срок: без срока',
      'Служба: Администрация',
      'Комментарий: Обсудить на следующей встрече',
    ].join('\n') + '\n';

  function byteLength(text) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(text).length;
    }
    return unescape(encodeURIComponent(text)).length;
  }

  function normalizeText(text) {
    return String(text ?? '')
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n');
  }

  function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  }

  function isValidDate(value) {
    const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String(value));
    if (!match) {
      return false;
    }
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    if (year < 1000 || month < 1 || month > 12) {
      return false;
    }
    const daysInMonth = [
      31,
      isLeapYear(year) ? 29 : 28,
      31,
      30,
      31,
      30,
      31,
      31,
      30,
      31,
      30,
      31,
    ];
    return day >= 1 && day <= daysInMonth[month - 1];
  }

  function sortErrors(errors) {
    return errors
      .map((error, index) => ({ error, index }))
      .sort((a, b) => {
        const lineA = a.error.line ?? 0;
        const lineB = b.error.line ?? 0;
        return lineA - lineB || a.index - b.index;
      })
      .map((item) => item.error);
  }

  function parseProtocol(text) {
    const normalized = normalizeText(text);

    if (normalized.trim() === '') {
      return {
        ok: false,
        errors: [{ line: null, message: 'Текст протокола пуст. Вставьте хотя бы одно поручение по шаблону.' }],
      };
    }

    if (byteLength(normalized) > LIMITS.maxTextBytes) {
      return {
        ok: false,
        errors: [
          {
            line: null,
            message: `Текст больше ${LIMITS.maxTextBytes / 1024} КБ. Сократите его или разбейте встречу на части.`,
          },
        ],
      };
    }

    const lines = normalized.split('\n');
    const blocks = [];
    let currentBlock = [];

    lines.forEach((line, index) => {
      if (line.trim() === '') {
        if (currentBlock.length > 0) {
          blocks.push(currentBlock);
          currentBlock = [];
        }
        return;
      }
      currentBlock.push({ lineNumber: index + 1, text: line });
    });

    if (currentBlock.length > 0) {
      blocks.push(currentBlock);
    }

    if (blocks.length === 0) {
      return {
        ok: false,
        errors: [{ line: null, message: 'В тексте нет поручений. Добавьте хотя бы один блок по шаблону.' }],
      };
    }

    if (blocks.length > LIMITS.maxTasks) {
      return {
        ok: false,
        errors: [
          {
            line: null,
            message: `В одном протоколе не может быть больше ${LIMITS.maxTasks} поручений.`,
          },
        ],
      };
    }

    const errors = [];
    const tasks = [];

    blocks.forEach((block, blockIndex) => {
      const blockStartLine = block[0].lineNumber;
      const fields = new Map();
      let lastOrder = -1;

      block.forEach(({ lineNumber, text: line }) => {
        const colonIndex = line.indexOf(':');
        if (colonIndex === -1) {
          errors.push({
            line: lineNumber,
            message: 'Строка не по шаблону: ожидается «Поле: значение».',
          });
          return;
        }

        const rawLabel = line.slice(0, colonIndex).trim();
        const value = line.slice(colonIndex + 1).trim();
        const label = LABEL_BY_LOWER.get(rawLabel.toLowerCase());

        if (!label) {
          errors.push({
            line: lineNumber,
            message: `Неизвестное поле «${rawLabel || 'без названия'}». Допустимы: ${FIELD_LABELS.join(', ')}.`,
          });
          return;
        }

        if (fields.has(label)) {
          errors.push({
            line: lineNumber,
            message: `Поле «${label}» повторяется в одном поручении.`,
          });
          return;
        }

        const order = ORDER_BY_LABEL.get(label);
        if (order < lastOrder) {
          errors.push({
            line: lineNumber,
            message: `Поле «${label}» стоит не в том порядке. Порядок полей: ${FIELD_LABELS.join(', ')}.`,
          });
        }
        lastOrder = Math.max(lastOrder, order);
        fields.set(label, { value, line: lineNumber });
      });

      REQUIRED_FIELDS.forEach((label) => {
        const entry = fields.get(label);
        if (!entry) {
          errors.push({
            line: blockStartLine,
            message: `В поручении не хватает обязательного поля «${label}».`,
          });
        } else if (!entry.value) {
          errors.push({
            line: entry.line,
            message: `Поле «${label}» не заполнено.`,
          });
        }
      });

      fields.forEach((entry, label) => {
        const limit = FIELD_LIMITS[label];
        if (limit && entry.value.length > limit) {
          errors.push({
            line: entry.line,
            message: `Поле «${label}» длиннее ${limit} символов.`,
          });
        }
      });

      let deadline = '';
      const deadlineEntry = fields.get('Срок');
      if (deadlineEntry && deadlineEntry.value) {
        if (deadlineEntry.value.toLowerCase() === NO_DEADLINE) {
          deadline = NO_DEADLINE;
        } else if (isValidDate(deadlineEntry.value)) {
          deadline = deadlineEntry.value;
        } else {
          errors.push({
            line: deadlineEntry.line,
            message: 'Срок должен быть датой в формате ДД.ММ.ГГГГ или словом «без срока».',
          });
        }
      }

      let status = DEFAULT_STATUS;
      const statusEntry = fields.get('Статус');
      if (statusEntry && statusEntry.value) {
        const matched = STATUSES.find(
          (item) => item.toLowerCase() === statusEntry.value.toLowerCase(),
        );
        if (matched) {
          status = matched;
        } else {
          errors.push({
            line: statusEntry.line,
            message: `Неизвестный статус «${statusEntry.value}». Допустимы: ${STATUSES.join(', ')}.`,
          });
        }
      }

      tasks.push({
        number: blockIndex + 1,
        task: fields.get('Поручение')?.value ?? '',
        responsible: fields.get('Ответственный')?.value ?? '',
        deadline,
        department: fields.get('Служба')?.value ?? '',
        comment: fields.get('Комментарий')?.value ?? '',
        status,
      });
    });

    if (errors.length > 0) {
      return { ok: false, errors: sortErrors(errors), tasks: [] };
    }

    return { ok: true, tasks };
  }

  function protectCsvFormula(text) {
    return /^\s*[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  }

  function escapeCsvCell(value) {
    let text = protectCsvFormula(String(value ?? ''));
    if (/[";\r\n]/.test(text)) {
      text = `"${text.replace(/"/g, '""')}"`;
    }
    return text;
  }

  function buildCsv(tasks) {
    const header = ['Номер', 'Поручение', 'Ответственный', 'Срок', 'Служба', 'Комментарий', 'Статус'];
    const rows = [header.join(';')];

    (tasks || []).forEach((task) => {
      rows.push(
        [
          task.number,
          task.task,
          task.responsible,
          task.deadline,
          task.department,
          task.comment,
          task.status,
        ]
          .map(escapeCsvCell)
          .join(';'),
      );
    });

    return rows.join('\r\n');
  }

  return Object.freeze({
    FIELD_LABELS,
    REQUIRED_FIELDS,
    STATUSES,
    DEFAULT_STATUS,
    NO_DEADLINE,
    LIMITS,
    DEMO_PROTOCOL,
    parseProtocol,
    buildCsv,
    isValidDate,
  });
});
