(function () {
  'use strict';

  const Core = window.ProtocolCore;

  const elements = {
    protocolInput: document.querySelector('#protocol-input'),
    parseButton: document.querySelector('#parse-button'),
    demoButton: document.querySelector('#demo-button'),
    clearButton: document.querySelector('#clear-button'),
    fileInput: document.querySelector('#file-input'),
    inputStatus: document.querySelector('#input-status'),
    errorBox: document.querySelector('#error-box'),
    errorTitle: document.querySelector('#error-title'),
    errorList: document.querySelector('#error-list'),
    resultStatus: document.querySelector('#result-status'),
    resultCount: document.querySelector('#result-count'),
    downloadButton: document.querySelector('#download-button'),
    printButton: document.querySelector('#print-button'),
    tableWrap: document.querySelector('#table-wrap'),
    resultBody: document.querySelector('#result-body'),
    resultEmpty: document.querySelector('#result-empty'),
    emptyTitle: document.querySelector('#empty-title'),
    emptyHint: document.querySelector('#empty-hint'),
    resultNote: document.querySelector('#result-note'),
    toast: document.querySelector('#toast'),
  };

  const state = {
    phase: 'idle',
    tasks: [],
    lastParsedText: null,
  };

  const STATUS_KEYS = {
    'Не начато': 'not-started',
    'В работе': 'in-progress',
    'Выполнено': 'done',
    'Отменено': 'cancelled',
  };

  const STATE_LABELS = {
    idle: 'Ждёт разбор',
    ready: 'Готово',
    error: 'Есть ошибки',
    stale: 'Текст изменён',
  };

  let toastTimer;

  function pluralize(count, forms) {
    const mod10 = count % 10;
    const mod100 = count % 100;
    if (mod10 === 1 && mod100 !== 11) {
      return forms[0];
    }
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
      return forms[1];
    }
    return forms[2];
  }

  function tasksLabel(count) {
    return `${count} ${pluralize(count, ['поручение', 'поручения', 'поручений'])}`;
  }

  function setInputStatus(message, tone = 'info') {
    elements.inputStatus.textContent = message;
    if (tone === 'info') {
      elements.inputStatus.removeAttribute('data-tone');
    } else {
      elements.inputStatus.dataset.tone = tone;
    }
  }

  function showErrors(errors, title) {
    elements.errorTitle.textContent = title;
    elements.errorList.replaceChildren(
      ...errors.map((error) => {
        const item = document.createElement('li');
        item.className = 'error-item';

        if (error.line !== null && error.line !== undefined) {
          const line = document.createElement('span');
          line.className = 'error-line';
          line.textContent = `Строка ${error.line}`;
          item.append(line);
        }

        const message = document.createElement('span');
        message.className = 'error-message';
        message.textContent = error.message;
        item.append(message);
        return item;
      }),
    );
    elements.errorBox.hidden = false;
  }

  function hideErrors() {
    elements.errorBox.hidden = true;
    elements.errorList.replaceChildren();
  }

  function setResultState(phase) {
    state.phase = phase;
    elements.resultStatus.textContent = STATE_LABELS[phase] ?? STATE_LABELS.idle;
    elements.resultStatus.dataset.state = phase;
    const disabled = phase !== 'ready';
    elements.downloadButton.disabled = disabled;
    elements.printButton.disabled = disabled;
  }

  function hideResultNote() {
    elements.resultNote.hidden = true;
    elements.resultNote.textContent = '';
  }

  function showResultNote(text) {
    elements.resultNote.textContent = text;
    elements.resultNote.hidden = false;
  }

  function setEmptyResult(title, hint) {
    elements.resultBody.replaceChildren();
    elements.tableWrap.hidden = true;
    elements.resultEmpty.hidden = false;
    elements.emptyTitle.textContent = title;
    elements.emptyHint.textContent = hint;
    elements.resultCount.textContent = 'Поручений пока нет';
    hideResultNote();
  }

  function appendCell(row, text, className, options = {}) {
    const cell = document.createElement('td');
    if (className) {
      cell.className = className;
    }
    if (options.empty) {
      cell.classList.add('is-empty-cell');
      cell.textContent = '—';
    } else {
      cell.textContent = text;
    }
    row.append(cell);
    return cell;
  }

  function renderTasks(tasks) {
    elements.resultBody.replaceChildren();

    tasks.forEach((task) => {
      const row = document.createElement('tr');
      appendCell(row, String(task.number), 'cell-num');
      appendCell(row, task.task, 'cell-task');
      appendCell(row, task.responsible, 'cell-responsible');

      const deadlineClass =
        task.deadline === Core.NO_DEADLINE ? 'cell-deadline is-no-deadline' : 'cell-deadline';
      appendCell(row, task.deadline || '—', deadlineClass, { empty: !task.deadline });

      appendCell(row, task.department, 'cell-service', { empty: !task.department });
      appendCell(row, task.comment, 'cell-comment', { empty: !task.comment });

      const statusCell = document.createElement('td');
      statusCell.className = 'cell-status';
      const statusBadge = document.createElement('span');
      statusBadge.className = 'status-badge';
      statusBadge.dataset.status = STATUS_KEYS[task.status] ?? 'not-started';
      statusBadge.textContent = task.status;
      statusCell.append(statusBadge);
      row.append(statusCell);

      elements.resultBody.append(row);
    });

    elements.tableWrap.hidden = false;
    elements.resultEmpty.hidden = true;
    hideResultNote();
    elements.resultCount.textContent = tasksLabel(tasks.length);
  }

  function resetForNewInput(title, hint) {
    hideErrors();
    state.tasks = [];
    state.lastParsedText = null;
    setEmptyResult(title, hint);
    setResultState('idle');
  }

  function parseCurrentText() {
    const text = elements.protocolInput.value;
    const result = Core.parseProtocol(text);

    if (!result.ok) {
      hideResultNote();
      state.tasks = [];
      state.lastParsedText = null;
      showErrors(result.errors, 'В тексте найдены ошибки');
      setEmptyResult('Исправьте ошибки и повторите разбор', 'Таблица появится после исправления текста.');
      setResultState('error');
      setInputStatus('Исправьте ошибки в тексте и нажмите «Разобрать» ещё раз.', 'error');
      return;
    }

    hideErrors();
    hideResultNote();
    state.tasks = result.tasks;
    state.lastParsedText = text;
    renderTasks(result.tasks);
    setResultState('ready');
    setInputStatus(`Готово: ${tasksLabel(result.tasks.length)}.`, 'success');
  }

  function handleTextInput() {
    if (state.phase === 'ready' && elements.protocolInput.value !== state.lastParsedText) {
      setResultState('stale');
      showResultNote(
        'Текст изменён после последнего разбора. Нажмите «Разобрать», чтобы обновить таблицу.',
      );
      setInputStatus('Текст изменён — нажмите «Разобрать».', 'warn');
      return;
    }

    if (state.phase === 'stale') {
      if (elements.protocolInput.value === state.lastParsedText) {
        setResultState('ready');
        hideResultNote();
        setInputStatus('', 'info');
      }
    }
  }

  function loadDemo() {
    elements.protocolInput.value = Core.DEMO_PROTOCOL;
    resetForNewInput('Пример загружен', 'Нажмите «Разобрать», чтобы увидеть таблицу.');
    setInputStatus('Пример загружен. Нажмите «Разобрать».', 'info');
    elements.protocolInput.focus();
    const end = elements.protocolInput.value.length;
    elements.protocolInput.setSelectionRange(end, end);
    elements.protocolInput.scrollTop = 0;
  }

  async function handleFileChange() {
    const file = elements.fileInput.files?.[0];
    if (!file) {
      return;
    }

    try {
      if (file.size > Core.LIMITS.maxTextBytes) {
        showErrors(
          [
            {
              line: null,
              message: `Файл больше ${Core.LIMITS.maxTextBytes / 1024} КБ. Уменьшите текст или разбейте встречу на части.`,
            },
          ],
          'Не удалось загрузить файл',
        );
        setInputStatus('Файл не загружен.', 'error');
        return;
      }

      const text = await file.text();
      elements.protocolInput.value = text;
      resetForNewInput('Файл загружен', 'Нажмите «Разобрать», чтобы увидеть таблицу.');
      setInputStatus(`Файл «${file.name}» загружен. Нажмите «Разобрать».`, 'info');
    } catch {
      showErrors(
        [{ line: null, message: 'Не удалось прочитать файл. Попробуйте выбрать другой файл .txt.' }],
        'Не удалось загрузить файл',
      );
      setInputStatus('Файл не загружен.', 'error');
    } finally {
      elements.fileInput.value = '';
    }
  }

  function clearAll() {
    elements.protocolInput.value = '';
    elements.fileInput.value = '';
    hideErrors();
    state.tasks = [];
    state.lastParsedText = null;
    setEmptyResult(
      'Здесь появится таблица',
      'Вставьте протокол по шаблону и нажмите «Разобрать».',
    );
    setResultState('idle');
    setInputStatus('', 'info');
    elements.protocolInput.focus();
  }

  function showToast(message) {
    elements.toast.textContent = message;
    elements.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      elements.toast.classList.remove('is-visible');
    }, 2600);
  }

  function downloadCsv() {
    if (state.phase !== 'ready' || state.tasks.length === 0) {
      return;
    }

    const csv = Core.buildCsv(state.tasks);
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'porucheniya.csv';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('CSV-файл скачан.');
  }

  function printTable() {
    if (state.phase !== 'ready') {
      return;
    }
    window.print();
  }

  function bindEvents() {
    elements.parseButton.addEventListener('click', parseCurrentText);
    elements.demoButton.addEventListener('click', loadDemo);
    elements.clearButton.addEventListener('click', clearAll);
    elements.fileInput.addEventListener('change', handleFileChange);
    elements.downloadButton.addEventListener('click', downloadCsv);
    elements.printButton.addEventListener('click', printTable);
    elements.protocolInput.addEventListener('input', handleTextInput);
    elements.protocolInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        parseCurrentText();
      }
    });
  }

  bindEvents();
  setResultState('idle');
})();
