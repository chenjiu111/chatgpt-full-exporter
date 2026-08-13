const test = require('node:test');
const assert = require('node:assert/strict');

const {
  classifySemanticType,
  normalizeExpandableSection,
  createExportDocument,
  renderMarkdown,
  renderJson,
  sortExpandableSections,
  shouldSkipExpandableLabel,
  looksLikeVisibleToolContent,
  findInlineToolContainer,
  dedupeCapturedSections,
  expandNestedContent,
  restoreNestedContent,
  downloadExport,
  normalizeSelectionMessage,
  createSelectionExportDocument,
  renderSelectionMarkdown,
  normalizeConversationMessage,
  createConversationExportDocument,
  renderConversationMarkdown,
  downloadConversationExport,
  createLoadedMessagesExportDocument,
  renderLoadedMessagesMarkdown,
  downloadLoadedMessagesExport,
  createFromMessageExportDocument,
  renderFromMessageMarkdown,
  downloadFromMessageExport,
  readRestorePageAfterFollowingExportPreference,
  writeRestorePageAfterFollowingExportPreference,
  getConversationMessageIdentity,
  createConversationCaptureState,
  captureConversationMessages,
  createFollowingCaptureState,
  captureFollowingMessages,
  findConversationScrollContainer,
  snapshotScrollContext,
  restoreScrollContext,
  getScrollBoundary,
  advanceConversationScroll,
  discoverConversationBoundary,
  discoverAndCaptureConversation,
  waitForConversationBottom,
  waitForDocumentVisible,
  createActiveClock,
  waitForCondition,
  waitForStableDom,
  locateConversationMessages,
  discoverExpandableSections,
  collectSelectedMessages,
  createBatchSelectionState,
  selectAllLoadedMessages,
  updateBatchToolbar,
  enterConversationExport,
  cancelConversationExport,
  exitSelectionModeState,
  extractUserMessage,
  extractAssistantMessage,
  extractSelectedMessages,
  downloadSelectionExport,
  exportSelectedMessages,
  syncSelectionControls,
  injectBatchExportControls,
  injectExportButton,
  createFollowingExportButton,
} = require('../chatgpt-full-exporter.user.js');

function findByAttribute(node, name, value) {
  if (!node) return null;
  if (node.attributes && node.attributes[name] === value) return node;
  for (const child of node.children || []) {
    const match = findByAttribute(child, name, value);
    if (match) return match;
  }
  return null;
}

function makeToolbarTestDocument() {
  const makeNode = (tagName = 'div') => ({
    tagName: String(tagName).toUpperCase(),
    children: [],
    attributes: {},
    style: { cssText: '' },
    listeners: {},
    hidden: false,
    disabled: false,
    checked: false,
    textContent: '',
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] == null ? null : this.attributes[name]; },
    appendChild(child) { child.parentElement = this; this.children.push(child); },
    addEventListener(type, handler) { this.listeners[type] = handler; },
    remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((child) => child !== this); },
    querySelectorAll(selector) {
      const attributeMatch = String(selector).match(/\[([^=]+)="([^"]+)"\]/);
      const tagName = String(selector).split('[')[0].trim().toUpperCase();
      const nodes = [];
      const visit = (current) => {
        if (!current) return;
        const tagMatches = !tagName || current.tagName === tagName;
        const attributeMatches = !attributeMatch || (
          current.attributes[attributeMatch[1]] === attributeMatch[2]
        );
        if (tagMatches && attributeMatches) nodes.push(current);
        (current.children || []).forEach(visit);
      };
      visit(this);
      return nodes;
    },
  });
  const documentObject = {
    body: makeNode('body'),
    createElement(tagName) {
      const node = makeNode(tagName);
      node.ownerDocument = documentObject;
      return node;
    },
    querySelectorAll(selector) { return this.body.querySelectorAll(selector); },
  };
  return documentObject;
}

function makeAssistantTurnTestNode() {
  const documentObject = makeToolbarTestDocument();
  const turn = documentObject.createElement('section');
  turn.setAttribute('data-turn', 'assistant');
  turn.setAttribute('data-turn-id', 'assistant-turn-1');
  return turn;
}

function queryChildrenByAttribute(node, name) {
  const matches = [];
  const visit = (current) => {
    if (!current) return;
    if (current.attributes && current.attributes[name] === '1') matches.push(current);
    (current.children || []).forEach(visit);
  };
  visit(node);
  return matches;
}

test('creates a complete conversation document with stable roles and indexes', () => {
  const document = createConversationExportDocument({
    url: 'https://chatgpt.com/c/example',
    title: '完整会话',
    discoveryStatus: 'complete',
    exportedAt: '2026-08-10T00:00:00.000Z',
    messages: [
      normalizeConversationMessage({
        messageId: 'u-1',
        role: 'user',
        text: '测试',
        contentMarkdown: '测试',
      }),
      normalizeConversationMessage({
        messageId: 'a-1',
        role: 'assistant',
        text: '完成测试',
        contentMarkdown: '完成测试',
        sections: [],
      }),
    ],
  });
  assert.equal(document.schema_version, '0.3');
  assert.equal(document.export.mode, 'conversation');
  assert.equal(document.export.discovery_status, 'complete');
  assert.deepEqual(document.messages.map((message) => message.index), [0, 1]);
  assert.deepEqual(document.messages.map((message) => message.role), ['user', 'assistant']);
  assert.deepEqual(document.messages.map((message) => message.message_id), ['u-1', 'a-1']);
});

test('renders conversation Markdown from the canonical document in role order', () => {
  const document = createConversationExportDocument({
    title: '完整会话',
    discoveryStatus: 'complete',
    messages: [
      { message_id: 'u-1', role: 'user', text: '用户内容', content_markdown: '用户内容' },
      { message_id: 'a-1', role: 'assistant', text: '助手内容', content_markdown: '助手内容', sections: [] },
    ],
  });
  const markdown = renderConversationMarkdown(document);
  assert.match(markdown, /# ChatGPT Conversation Export/);
  assert.ok(markdown.indexOf('> role: `user`') < markdown.indexOf('> role: `assistant`'));
  assert.match(markdown, /### 1 · 👤 用户消息/);
  assert.match(markdown, /### 2 · 🤖 GPT 消息/);
  assert.doesNotMatch(markdown, /### 👤 用户消息 · 1/);
  assert.doesNotMatch(markdown, /### 🤖 Assistant 消息 · 2/);
  assert.ok(markdown.indexOf('### 1 · 👤 用户消息') < markdown.indexOf('### 2 · 🤖 GPT 消息'));
  assert.match(markdown, /用户内容/);
  assert.match(markdown, /助手内容/);
});

test('creates a loaded-message export document without claiming a complete conversation', () => {
  const document = createLoadedMessagesExportDocument({
    url: 'https://chatgpt.com/c/example',
    title: '已加载消息',
    exportedAt: '2026-08-10T00:00:00.000Z',
    messages: [
      normalizeConversationMessage({ messageId: 'u-1', role: 'user', text: '测试', contentMarkdown: '测试' }),
      normalizeConversationMessage({ messageId: 'a-1', role: 'assistant', text: '完成测试', contentMarkdown: '完成测试', sections: [] }),
    ],
  });
  assert.equal(document.schema_version, '0.3');
  assert.equal(document.export.mode, 'loaded_messages');
  assert.equal(document.export.discovery_status, 'loaded');
  assert.equal(document.export.selection_scope, 'currently_loaded_messages');
  assert.deepEqual(document.messages.map((message) => message.role), ['user', 'assistant']);
  assert.deepEqual(document.messages.map((message) => message.message_id), ['u-1', 'a-1']);
});

test('renders loaded-message Markdown with explicit role labels', () => {
  const document = createLoadedMessagesExportDocument({
    messages: [
      { message_id: 'u-1', role: 'user', text: '用户内容', content_markdown: '用户内容' },
      { message_id: 'a-1', role: 'assistant', text: '助手内容', content_markdown: '助手内容', sections: [] },
    ],
  });
  const markdown = renderLoadedMessagesMarkdown(document);
  assert.match(markdown, /> role: `user`/);
  assert.match(markdown, /> role: `assistant`/);
  assert.match(markdown, /discovery_status: loaded/);
  assert.match(markdown, /### 1 · 👤 用户消息/);
  assert.match(markdown, /### 2 · 🤖 GPT 消息/);
  assert.doesNotMatch(markdown, /### 🤖 Assistant 消息 · 2/);
  assert.ok(markdown.indexOf('> role: `user`') < markdown.indexOf('> role: `assistant`'));
});

test('creates a from-message document from the anchor and newer messages only', () => {
  const document = createFromMessageExportDocument({
    url: 'https://chatgpt.com/c/example',
    title: '后续内容',
    anchorMessageId: 'a-2',
    discoveryStatus: 'complete',
    messages: [
      { messageId: 'a-2', role: 'assistant', text: '锚点', contentMarkdown: '锚点', sections: [] },
      { messageId: 'u-3', role: 'user', text: '后续用户消息', contentMarkdown: '后续用户消息' },
    ],
  });
  assert.equal(document.schema_version, '0.3');
  assert.equal(document.export.mode, 'from_message');
  assert.equal(document.export.selection_scope, 'anchor_and_newer_messages');
  assert.equal(document.export.anchor_message_id, 'a-2');
  assert.equal(document.export.discovery_status, 'complete');
  assert.deepEqual(document.messages.map((message) => message.message_id), ['a-2', 'u-3']);
});

test('renders and downloads the from-message mode with the existing role format', async () => {
  const previousDocument = globalThis.document;
  const previousDownload = globalThis.GM_download;
  globalThis.document = {};
  globalThis.GM_download = (options) => options.onload();
  const data = createFromMessageExportDocument({
    exportedAt: '2026-08-14T00:00:00.000Z',
    anchorMessageId: 'a-1',
    discoveryStatus: 'complete',
    messages: [{ messageId: 'a-1', role: 'assistant', text: '内容', contentMarkdown: '内容', sections: [] }],
  });
  const markdown = renderFromMessageMarkdown(data);
  assert.match(markdown, /mode: from_message/);
  assert.match(markdown, /### 1 · 🤖 GPT 消息/);
  try {
    const files = await downloadFromMessageExport(data, { document: globalThis.document, exportJson: false });
    assert.deepEqual(files, ['2026-08-14T00-00-00-000Z-chatgpt-from-message.md']);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousDownload === undefined) delete globalThis.GM_download;
    else globalThis.GM_download = previousDownload;
  }
});

test('restores the following-export setting by boolean Tampermonkey preference', () => {
  const previousGetValue = globalThis.GM_getValue;
  const previousSetValue = globalThis.GM_setValue;
  let stored;
  globalThis.GM_getValue = (_key, fallback) => stored === undefined ? fallback : stored;
  globalThis.GM_setValue = (_key, value) => { stored = value; };
  try {
    assert.equal(readRestorePageAfterFollowingExportPreference(), true);
    writeRestorePageAfterFollowingExportPreference(false);
    assert.equal(readRestorePageAfterFollowingExportPreference(), false);
  } finally {
    if (previousGetValue === undefined) delete globalThis.GM_getValue;
    else globalThis.GM_getValue = previousGetValue;
    if (previousSetValue === undefined) delete globalThis.GM_setValue;
    else globalThis.GM_setValue = previousSetValue;
  }
});

test('uses the single-export wording for an Assistant reply button', () => {
  const makeNode = () => ({
    ownerDocument: null,
    children: [],
    attributes: {},
    style: {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] == null ? null : this.attributes[name]; },
    addEventListener() {},
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
    },
    querySelectorAll() { return []; },
  });
  const documentObject = {
    createElement() {
      const node = makeNode();
      node.ownerDocument = documentObject;
      return node;
    },
  };
  const turn = makeNode();
  turn.ownerDocument = documentObject;
  const button = injectExportButton(turn);
  assert.equal(button.textContent, '单条导出');
  assert.equal(button.attributes['aria-label'], '单条导出此 Assistant 回复');
});

test('selects all currently loaded messages and remains idempotent', () => {
  const state = createBatchSelectionState({});
  state.active = true;
  const descriptors = [
    { element: {}, role: 'user', selectionKey: 'user:u-1', messageId: 'u-1' },
    { element: {}, role: 'assistant', selectionKey: 'assistant:a-1', messageId: 'a-1' },
  ];
  const first = selectAllLoadedMessages({}, { state, descriptors });
  assert.equal(first, state);
  assert.deepEqual(Array.from(state.selected), ['user:u-1', 'assistant:a-1']);
  assert.equal(state.loadedSelection, true);
  selectAllLoadedMessages({}, { state, descriptors });
  assert.equal(state.selected.size, 2);
});

test('injects the automatic conversation export action alongside batch selection', () => {
  const makeNode = () => ({
    children: [],
    attributes: {},
    style: {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    appendChild(child) { child.parentElement = this; this.children.push(child); },
    addEventListener() {},
  });
  const documentObject = {
    body: makeNode(),
    createElement() { return makeNode(); },
    querySelectorAll() { return []; },
  };
  const toolbar = injectBatchExportControls(documentObject);
  const labels = toolbar.children.flatMap((row) => row.children || []).map((child) => child.textContent).filter(Boolean);
  assert.ok(labels.includes('导出完整会话'));
  assert.equal(labels.includes('全选'), false);
  assert.ok(toolbar.children.some((row) => (row.children || []).some((child) => (
    child.attributes['data-full-exporter-conversation-export'] === '1'
  ))));
});

test('persists the JSON export checkbox and defaults to enabled', () => {
  const previousGetValue = globalThis.GM_getValue;
  const previousSetValue = globalThis.GM_setValue;
  let storedValue;
  const writes = [];
  const makeNode = (tagName) => ({
    tagName: String(tagName || 'div').toUpperCase(),
    children: [],
    attributes: {},
    style: {},
    listeners: {},
    hidden: false,
    disabled: false,
    checked: false,
    textContent: '',
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] == null ? null : this.attributes[name]; },
    appendChild(child) { child.parentElement = this; this.children.push(child); },
    addEventListener(type, handler) { this.listeners[type] = handler; },
    querySelectorAll() { return []; },
  });
  const makeDocument = () => {
    const documentObject = {
      body: makeNode('body'),
      createElement(tagName) {
        const node = makeNode(tagName);
        node.ownerDocument = documentObject;
        return node;
      },
      querySelectorAll() { return []; },
    };
    return documentObject;
  };
  const findCheckbox = (node) => {
    if (!node) return null;
    if (node.attributes && node.attributes['data-full-exporter-export-json'] === '1') return node;
    for (const child of node.children || []) {
      const match = findCheckbox(child);
      if (match) return match;
    }
    return null;
  };
  globalThis.GM_getValue = (_key, fallback) => storedValue === undefined ? fallback : storedValue;
  globalThis.GM_setValue = (key, value) => {
    writes.push([key, value]);
    storedValue = value;
  };
  try {
    const firstCheckbox = findCheckbox(injectBatchExportControls(makeDocument()));
    assert.ok(firstCheckbox);
    assert.equal(firstCheckbox.checked, true);
    firstCheckbox.checked = false;
    firstCheckbox.listeners.change({ target: firstCheckbox });
    assert.deepEqual(writes, [['chatgpt-full-exporter.export-json', false]]);

    const secondCheckbox = findCheckbox(injectBatchExportControls(makeDocument()));
    assert.equal(secondCheckbox.checked, false);
  } finally {
    if (previousGetValue === undefined) delete globalThis.GM_getValue;
    else globalThis.GM_getValue = previousGetValue;
    if (previousSetValue === undefined) delete globalThis.GM_setValue;
    else globalThis.GM_setValue = previousSetValue;
  }
});

test('falls back to enabled JSON export when persistence APIs fail', () => {
  const previousGetValue = globalThis.GM_getValue;
  const previousSetValue = globalThis.GM_setValue;
  const previousConsoleWarn = console.warn;
  const makeNode = (tagName) => ({
    tagName: String(tagName || 'div').toUpperCase(),
    children: [],
    attributes: {},
    style: {},
    listeners: {},
    hidden: false,
    disabled: false,
    checked: false,
    textContent: '',
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] == null ? null : this.attributes[name]; },
    appendChild(child) { child.parentElement = this; this.children.push(child); },
    addEventListener(type, handler) { this.listeners[type] = handler; },
    querySelectorAll() { return []; },
  });
  const documentObject = {
    body: makeNode('body'),
    createElement(tagName) {
      const node = makeNode(tagName);
      node.ownerDocument = documentObject;
      return node;
    },
    querySelectorAll() { return []; },
  };
  globalThis.GM_getValue = () => { throw new Error('settings unavailable'); };
  globalThis.GM_setValue = () => { throw new Error('settings unavailable'); };
  console.warn = () => {};
  try {
    const toolbar = injectBatchExportControls(documentObject);
    const checkbox = findByAttribute(toolbar, 'data-full-exporter-export-json', '1');
    assert.ok(checkbox);
    assert.equal(checkbox.checked, true);
  } finally {
    if (previousGetValue === undefined) delete globalThis.GM_getValue;
    else globalThis.GM_getValue = previousGetValue;
    if (previousSetValue === undefined) delete globalThis.GM_setValue;
    else globalThis.GM_setValue = previousSetValue;
    console.warn = previousConsoleWarn;
  }
});

test('places JSON and page-restoration toggles in a separate toolbar settings row', () => {
  const documentObject = makeToolbarTestDocument();
  const toolbar = injectBatchExportControls(documentObject);
  const settingsRow = findByAttribute(toolbar, 'data-full-exporter-settings-row', '1');
  const actionsRow = findByAttribute(toolbar, 'data-full-exporter-actions-row', '1');
  assert.ok(settingsRow);
  assert.ok(actionsRow);
  assert.ok(findByAttribute(settingsRow, 'data-full-exporter-export-json', '1'));
  const restoreToggle = findByAttribute(settingsRow, 'data-full-exporter-restore-page', '1');
  const restoreLabel = findByAttribute(settingsRow, 'data-full-exporter-restore-page-label', '1');
  assert.ok(restoreToggle);
  assert.ok(restoreLabel);
  assert.equal(restoreLabel.children[1].textContent, '导出后恢复页面状态');
  assert.equal(restoreToggle.attributes['aria-label'], '导出后恢复页面状态（仅对导出后续内容生效）');
  assert.equal(findByAttribute(actionsRow, 'data-full-exporter-batch-button', '1') != null, true);
  assert.equal(toolbar.style.position || '', '');
  assert.equal(String(toolbar.style.cssText).includes('position:fixed'), true);
});

test('page-restoration toggle is persisted and disabled while a following export runs', () => {
  const previousGetValue = globalThis.GM_getValue;
  const previousSetValue = globalThis.GM_setValue;
  let stored;
  globalThis.GM_getValue = (_key, fallback) => stored === undefined ? fallback : stored;
  globalThis.GM_setValue = (_key, value) => { stored = value; };
  const documentObject = makeToolbarTestDocument();
  try {
    const toolbar = injectBatchExportControls(documentObject);
    const toggle = findByAttribute(toolbar, 'data-full-exporter-restore-page', '1');
    toggle.checked = false;
    toggle.listeners.change({ target: toggle });
    assert.equal(readRestorePageAfterFollowingExportPreference(), false);
    const state = createBatchSelectionState(documentObject);
    state.toolbar = {
      batchButton: { hidden: false, disabled: false },
      conversationButton: { hidden: false, disabled: false, textContent: '' },
      exportButton: { hidden: false, disabled: false, textContent: '' },
      cancelButton: { hidden: true, disabled: false, textContent: '' },
      exportJsonToggle: findByAttribute(toolbar, 'data-full-exporter-export-json', '1'),
      restorePageToggle: toggle,
      count: { hidden: false, textContent: '' },
      foregroundHint: { hidden: true, textContent: '' },
      status: { textContent: '' },
    };
    state.followingExporting = true;
    updateBatchToolbar(state);
    assert.equal(toggle.disabled, true);
  } finally {
    if (previousGetValue === undefined) delete globalThis.GM_getValue;
    else globalThis.GM_getValue = previousGetValue;
    if (previousSetValue === undefined) delete globalThis.GM_setValue;
    else globalThis.GM_setValue = previousSetValue;
  }
});

test('captures the anchor Assistant and only descriptors after it', async () => {
  const anchor = { element: {}, role: 'assistant', conversationKey: 'assistant:message:a-2', messageId: 'a-2' };
  const older = { element: {}, role: 'user', conversationKey: 'user:message:u-1', messageId: 'u-1' };
  const newer = { element: {}, role: 'user', conversationKey: 'user:message:u-3', messageId: 'u-3' };
  const state = createFollowingCaptureState({}, anchor);
  const result = await captureFollowingMessages({}, state, {
    descriptors: [older, anchor, newer],
    extractAssistant: async () => ({ role: 'assistant', text: '锚点', content_markdown: '锚点', sections: [] }),
    extractUser: async (descriptor) => ({ role: 'user', text: descriptor.messageId, content_markdown: descriptor.messageId }),
  });
  assert.equal(result.addedCount, 2);
  assert.deepEqual(Array.from(state.messages.values()).map((message) => message.message_id), ['a-2', 'u-3']);
});

test('keeps older messages out of later following-capture passes while the anchor remains visible', async () => {
  const anchor = { element: {}, role: 'assistant', conversationKey: 'assistant:message:a-2', messageId: 'a-2' };
  const older = { element: {}, role: 'user', conversationKey: 'user:message:u-1', messageId: 'u-1' };
  const newer = { element: {}, role: 'user', conversationKey: 'user:message:u-3', messageId: 'u-3' };
  const latest = { element: {}, role: 'assistant', conversationKey: 'assistant:message:a-4', messageId: 'a-4' };
  const state = createFollowingCaptureState({}, anchor);
  const extract = async (descriptor) => ({
    role: descriptor.role,
    text: descriptor.messageId,
    content_markdown: descriptor.messageId,
    sections: [],
  });

  await captureFollowingMessages({}, state, {
    descriptors: [older, anchor, newer],
    extractAssistant: extract,
    extractUser: extract,
  });
  await captureFollowingMessages({}, state, {
    descriptors: [older, anchor, newer, latest],
    extractAssistant: extract,
    extractUser: extract,
  });

  assert.deepEqual(
    Array.from(state.messages.values()).map((message) => message.message_id),
    ['a-2', 'u-3', 'a-4'],
  );
});

test('keeps older messages out after the anchor leaves the DOM window', async () => {
  const anchor = {
    element: {},
    role: 'assistant',
    conversationKey: 'assistant:message:a-2',
    messageId: 'a-2',
    orderHint: 2,
  };
  const older = {
    element: {},
    role: 'user',
    conversationKey: 'user:message:u-1',
    messageId: 'u-1',
    orderHint: 1,
  };
  const newer = {
    element: {},
    role: 'user',
    conversationKey: 'user:message:u-3',
    messageId: 'u-3',
    orderHint: 3,
  };
  const latest = {
    element: {},
    role: 'assistant',
    conversationKey: 'assistant:message:a-4',
    messageId: 'a-4',
    orderHint: 4,
  };
  const state = createFollowingCaptureState({}, anchor);
  const extract = async (descriptor) => ({
    role: descriptor.role,
    text: descriptor.messageId,
    content_markdown: descriptor.messageId,
    sections: [],
  });

  await captureFollowingMessages({}, state, {
    descriptors: [older, anchor, newer],
    extractAssistant: extract,
    extractUser: extract,
  });
  await captureFollowingMessages({}, state, {
    descriptors: [older, latest],
    extractAssistant: extract,
    extractUser: extract,
  });

  assert.deepEqual(
    Array.from(state.messages.values()).map((message) => message.message_id),
    ['a-2', 'u-3', 'a-4'],
  );
});

test('fails safely when an unanchored later window has no order hint or overlap', async () => {
  const anchor = { element: {}, role: 'assistant', conversationKey: 'assistant:message:a-2', messageId: 'a-2' };
  const knownNewer = { element: {}, role: 'user', conversationKey: 'user:message:u-3', messageId: 'u-3' };
  const older = { element: {}, role: 'user', conversationKey: 'user:message:u-1', messageId: 'u-1' };
  const unknownLater = { element: {}, role: 'assistant', conversationKey: 'assistant:message:a-4', messageId: 'a-4' };
  const state = createFollowingCaptureState({}, anchor);
  const extract = async (descriptor) => ({
    role: descriptor.role,
    text: descriptor.messageId,
    content_markdown: descriptor.messageId,
    sections: [],
  });

  await captureFollowingMessages({}, state, {
    descriptors: [anchor, knownNewer],
    extractAssistant: extract,
    extractUser: extract,
  });

  await assert.rejects(
    captureFollowingMessages({}, state, {
      descriptors: [older, unknownLater],
      extractAssistant: extract,
      extractUser: extract,
    }),
    (error) => error && error.code === 'FROM_MESSAGE_BOUNDARY_UNCONFIRMED',
  );
});

test('does not treat a file reference popover trigger as expandable content', () => {
  const fileReference = {
    hidden: false,
    innerText: 'Project_010_新会话交接文档',
    getAttribute(name) {
      if (name === 'aria-expanded') return 'false';
      if (name === 'aria-haspopup') return 'dialog';
      if (name === 'aria-controls') return 'file-panel';
      if (name === 'role') return 'button';
      return null;
    },
  };
  const turn = {
    querySelectorAll(selector) {
      if (selector === 'details' || selector === 'button') return [];
      if (selector === '[aria-expanded]') return [fileReference];
      return [];
    },
  };

  assert.deepEqual(discoverExpandableSections(turn), []);
});

test('injects single and following export buttons exactly once per Assistant turn', () => {
  const turn = makeAssistantTurnTestNode();
  injectExportButton(turn);
  injectExportButton(turn);
  const buttons = queryChildrenByAttribute(turn, 'data-full-exporter-button');
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].textContent, '单条导出');
  const following = queryChildrenByAttribute(turn, 'data-full-exporter-following-button');
  assert.equal(following.length, 1);
  assert.equal(following[0].textContent, '导出后续内容');
});

test('replaces a stale conversation toolbar that lacks the current cancel control', () => {
  const makeNode = (attributes = {}) => ({
    children: [],
    attributes: { ...attributes },
    style: {},
    textContent: '',
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] == null ? null : this.attributes[name]; },
    appendChild(child) { child.parentElement = this; this.children.push(child); },
    addEventListener() {},
    remove() { this.removed = true; },
    querySelectorAll(selector) {
      return this.children.filter((child) => {
        if (selector.includes('data-full-exporter-conversation-export')) {
          return child.attributes['data-full-exporter-conversation-export'] === '1';
        }
        if (selector.includes('data-full-exporter-selection-cancel')) {
          return child.attributes['data-full-exporter-selection-cancel'] === '1';
        }
        return false;
      });
    },
  });
  const oldToolbar = makeNode({ 'data-full-exporter-toolbar': '1' });
  oldToolbar.appendChild(makeNode({ 'data-full-exporter-conversation-export': '1' }));
  const documentObject = {
    body: makeNode(),
    createElement() { return makeNode(); },
    querySelectorAll(selector) {
      return selector === '[data-full-exporter-toolbar="1"]' ? [oldToolbar] : [];
    },
  };
  const toolbar = injectBatchExportControls(documentObject);
  assert.equal(oldToolbar.removed, true);
  assert.equal(toolbar.attributes['data-full-exporter-toolbar-version'], '0.3.19');
  assert.ok(toolbar.children.some((row) => (row.children || []).some((child) => (
    child.attributes['data-full-exporter-selection-cancel'] === '1'
  ))));
});

test('uses message id first and turn id as the stable conversation fallback', () => {
  const message = { getAttribute(name) { return name === 'data-message-id' ? 'm-1' : null; } };
  const section = { getAttribute(name) { return name === 'data-turn-id' ? 'turn-1' : null; } };
  assert.deepEqual(
    getConversationMessageIdentity({ element: section, messageElement: message, role: 'assistant' }),
    { key: 'assistant:message:m-1', messageId: 'm-1', stable: true, source: 'message' },
  );
  const noMessageId = { getAttribute(name) { return name === 'data-message-id' ? null : null; } };
  assert.deepEqual(
    getConversationMessageIdentity({ element: section, messageElement: noMessageId, role: 'assistant' }),
    { key: 'assistant:turn:turn-1', messageId: 'turn-1', stable: true, source: 'turn' },
  );
});

test('captures a new message snapshot before a later DOM scan replaces its node', async () => {
  const firstElement = { textContent: '第一条', ownerDocument: {} };
  const descriptor = {
    element: firstElement,
    messageElement: firstElement,
    role: 'user',
    conversationKey: 'user:message:m-1',
    messageId: 'm-1',
  };
  const root = { querySelectorAll() { return []; } };
  const state = createConversationCaptureState({});
  const result = await captureConversationMessages(root, state, {
    descriptors: [descriptor],
    extractUser: async () => ({ role: 'user', text: '已保存', content_markdown: '已保存' }),
  });
  assert.equal(result.addedCount, 1);
  assert.equal(state.messages.get('user:message:m-1').text, '已保存');
});

test('records a per-message capture error without removing the message identity', async () => {
  const descriptor = {
    element: {},
    messageElement: {},
    role: 'assistant',
    conversationKey: 'assistant:message:a-1',
    messageId: 'a-1',
  };
  const state = createConversationCaptureState({});
  await captureConversationMessages({}, state, {
    descriptors: [descriptor],
    extractAssistant: async () => { throw Object.assign(new Error('expand timeout'), { code: 'EXPAND_TIMEOUT' }); },
  });
  assert.equal(state.messages.get('assistant:message:a-1').capture_status, 'timeout');
  assert.equal(state.messages.get('assistant:message:a-1').message_id, 'a-1');
});

test('orders snapshots by conversation direction instead of discovery batch order', async () => {
  const state = createConversationCaptureState({});
  const capture = (key, messageId, text) => ({
    element: {},
    messageElement: {},
    role: 'user',
    conversationKey: key,
    messageId,
    text,
  });
  await captureConversationMessages({}, state, {
    descriptors: [capture('user:message:new', 'new', '较新消息')],
    extractUser: async (descriptor) => ({ role: 'user', text: descriptor.text, content_markdown: descriptor.text }),
  });
  state.direction = 'older';
  await captureConversationMessages({}, state, {
    descriptors: [capture('user:message:old', 'old', '较旧消息')],
    extractUser: async (descriptor) => ({ role: 'user', text: descriptor.text, content_markdown: descriptor.text }),
  });
  const ordered = Array.from(state.messages.entries())
    .sort(([left], [right]) => state.messageOrder.get(left) - state.messageOrder.get(right))
    .map(([, message]) => message.message_id);
  assert.deepEqual(ordered, ['old', 'new']);
});

test('snapshots and restores a conversation scroll target without rectangle reads', () => {
  let rectReads = 0;
  const target = {
    scrollTop: 320,
    scrollLeft: 4,
    scrollHeight: 1200,
    clientHeight: 400,
    scrollTo({ top, left }) { this.scrollTop = top; this.scrollLeft = left; },
    getBoundingClientRect() { rectReads += 1; throw new Error('rect must not be read'); },
  };
  const document = { body: {}, scrollingElement: target, defaultView: null };
  const snapshot = snapshotScrollContext(document, { scrollContainer: target });
  target.scrollTop = 0;
  assert.equal(restoreScrollContext(snapshot), true);
  assert.equal(target.scrollTop, 320);
  assert.equal(target.scrollLeft, 4);
  assert.equal(rectReads, 0);
});

test('confirms a direction only after a stable boundary pass with no new messages', async () => {
  const target = { scrollTop: 0, scrollHeight: 300, clientHeight: 100, scrollLeft: 0 };
  const state = createConversationCaptureState({});
  let calls = 0;
  const result = await discoverConversationBoundary({}, 'older', state, {
    scrollContext: { target, isWindow: false },
    maxPasses: 4,
    stableBoundaryPasses: 2,
    waitForStable: async () => {},
    capturePass: async () => ({ addedCount: calls++ === 0 ? 1 : 0, descriptors: [], unresolvedCount: 0 }),
  });
  assert.equal(result.boundaryConfirmed, true);
  assert.equal(result.passes, 2);
});

test('waits once for DOM stability after each scroll advance', async () => {
  const target = {
    scrollTop: 0,
    scrollHeight: 500,
    clientHeight: 100,
    scrollLeft: 0,
    scrollTo({ top }) { this.scrollTop = top; },
  };
  const events = [];
  let captures = 0;
  const result = await discoverConversationBoundary({}, 'newer', createConversationCaptureState({}), {
    scrollContext: { target, isWindow: false },
    maxPasses: 8,
    maxWait: 200,
    stableBoundaryPasses: 1,
    scrollStep: 200,
    waitForStable: async () => {
      events.push({ type: 'stable', top: target.scrollTop });
    },
    capturePass: async () => {
      events.push({ type: 'capture', top: target.scrollTop });
      captures += 1;
      return { addedCount: captures === 1 ? 1 : 0, descriptors: [], unresolvedCount: 0 };
    },
  });
  assert.equal(result.boundaryConfirmed, true);
  const firstScrolledCapture = events.findIndex((event) => event.type === 'capture' && event.top === 200);
  const postScrollStable = events.findIndex((event) => event.type === 'stable' && event.top === 200);
  assert.ok(firstScrolledCapture >= 0);
  assert.ok(postScrollStable >= 0);
  assert.ok(postScrollStable < firstScrolledCapture);
  assert.deepEqual(
    events.filter((event) => event.type === 'stable').map((event) => event.top),
    [200, 400],
  );
});

test('keeps the post-scroll DOM stability timeout separate from the full conversation scan timeout', async () => {
  const target = {
    scrollTop: 0,
    scrollHeight: 300,
    clientHeight: 100,
    scrollLeft: 0,
    scrollTo({ top }) { this.scrollTop = top; },
  };
  const stableTimeouts = [];
  let captures = 0;
  const result = await discoverConversationBoundary({}, 'newer', createConversationCaptureState({}), {
    scrollContext: { target, isWindow: false },
    maxWait: 45000,
    stableMaxWait: 4000,
    stableBoundaryPasses: 1,
    scrollStep: 200,
    waitForStable: async (_root, options) => {
      stableTimeouts.push(options.maxWait);
    },
    capturePass: async () => {
      captures += 1;
      return { addedCount: captures === 1 ? 1 : 0, descriptors: [], unresolvedCount: 0 };
    },
  });
  assert.equal(result.boundaryConfirmed, true);
  assert.deepEqual(stableTimeouts, [4000]);
});

test('keeps scanning a long direction while the scroll target continues to advance', async () => {
  const target = {
    scrollTop: 39000,
    scrollHeight: 39100,
    clientHeight: 100,
    scrollLeft: 0,
    scrollTo({ top }) { this.scrollTop = top; },
  };
  const result = await discoverConversationBoundary({}, 'older', createConversationCaptureState({}), {
    scrollContext: { target, isWindow: false },
    waitForStable: async () => {},
    capturePass: async () => ({
      addedCount: target.scrollTop <= 0 ? 0 : 1,
      descriptors: [],
      unresolvedCount: 0,
    }),
  });
  assert.equal(result.boundaryConfirmed, true);
  assert.ok(result.passes >= 2);
});

test('does not expire a direction while each scan pass continues to make progress', async () => {
  const target = {
    scrollTop: 2000,
    scrollHeight: 2100,
    clientHeight: 100,
    scrollLeft: 0,
    scrollTo({ top }) { this.scrollTop = top; },
  };
  let captures = 0;
  const result = await discoverConversationBoundary({}, 'older', createConversationCaptureState({}), {
    scrollContext: { target, isWindow: false },
    maxPasses: 40,
    maxWait: 100,
    hardMaxWait: 1500,
    stableBoundaryPasses: 1,
    scrollStep: 100,
    waitForStable: async () => new Promise((resolve) => setTimeout(resolve, 20)),
    capturePass: async () => {
      captures += 1;
      return { addedCount: target.scrollTop <= 0 ? 0 : 1, descriptors: [], unresolvedCount: 0 };
    },
  });
  assert.equal(result.boundaryConfirmed, true);
  assert.ok(captures > 10);
});

test('waits for a hidden document to become visible before resuming a scan', async () => {
  let visibilityListener = null;
  const document = {
    hidden: true,
    addEventListener(type, listener) {
      if (type === 'visibilitychange') visibilityListener = listener;
    },
    removeEventListener() {},
  };
  const states = [];
  const pending = waitForDocumentVisible(document, () => false, (visible) => states.push(visible));
  await Promise.resolve();
  assert.deepEqual(states, [false]);
  document.hidden = false;
  visibilityListener();
  assert.equal(await pending, true);
  assert.deepEqual(states, [false, true]);
});

test('excludes hidden-tab time from the active scan clock', () => {
  let wallTime = 0;
  const document = { hidden: false };
  const clock = createActiveClock(document, () => wallTime);
  assert.equal(clock.now(), 0);
  wallTime = 50;
  assert.equal(clock.now(), 50);
  document.hidden = true;
  wallTime = 100;
  assert.equal(clock.now(), 100);
  wallTime = 1000;
  assert.equal(clock.now(), 100);
  document.hidden = false;
  wallTime = 1100;
  assert.equal(clock.now(), 100);
  wallTime = 1150;
  assert.equal(clock.now(), 150);
  clock.stop();
});

test('reports a scroll stall instead of silently exhausting passes without a boundary', async () => {
  const target = {
    scrollTop: 100,
    scrollHeight: 800,
    clientHeight: 100,
    scrollLeft: 0,
    scrollTo() {},
  };
  await assert.rejects(
    discoverConversationBoundary({}, 'newer', createConversationCaptureState({}), {
      scrollContext: { target, isWindow: false },
      maxPasses: 8,
      maxWait: 200,
      stableBoundaryPasses: 2,
      stallPasses: 2,
      waitForStable: async () => {},
      capturePass: async () => ({ addedCount: 1, descriptors: [], unresolvedCount: 0 }),
    }),
    (error) => error && error.code === 'CONVERSATION_SCROLL_STALLED',
  );
});

test('captures both directions incrementally and restores the original position before building the document', async () => {
  const target = {
    scrollTop: 100,
    scrollHeight: 300,
    clientHeight: 100,
    scrollLeft: 0,
    scrollTo({ top }) { this.scrollTop = top; },
  };
  const snapshot = { target, top: 100, left: 0, isWindow: false };
  const seen = new Map([
    [0, { messageId: 'm-0', role: 'user', text: '较旧消息' }],
    [100, { messageId: 'm-1', role: 'user', text: '当前消息' }],
    [200, { messageId: 'm-2', role: 'user', text: '较新消息' }],
  ]);
  const restored = [];
  const data = await discoverAndCaptureConversation({}, {
    snapshot,
    maxPasses: 20,
    maxWait: 1000,
    stableBoundaryPasses: 2,
    stallPasses: 3,
    waitForStable: async () => {},
    capturePass: async (_root, state) => {
      const message = seen.get(target.scrollTop);
      const descriptor = message && {
        element: {},
        messageElement: {},
        role: message.role,
        conversationKey: `user:message:${message.messageId}`,
        messageId: message.messageId,
      };
      return captureConversationMessages({}, state, {
        descriptors: descriptor ? [descriptor] : [],
        extractUser: async () => ({
          role: 'user',
          text: message.text,
          content_markdown: message.text,
        }),
      });
    },
    restore: (value) => {
      restored.push(value.top);
      target.scrollTop = value.top;
      return true;
    },
  });
  assert.equal(data.export.mode, 'conversation');
  assert.equal(data.export.discovery_status, 'complete');
  assert.deepEqual(data.messages.map((message) => message.message_id), ['m-0', 'm-1', 'm-2']);
  assert.deepEqual(restored, [100]);
  assert.equal(target.scrollTop, 100);
});

test('waits for the user to reach the conversation bottom before starting', async () => {
  const listeners = new Map();
  const target = {
    scrollTop: 100,
    scrollHeight: 400,
    clientHeight: 100,
    addEventListener(type, listener) { listeners.set(type, listener); },
    removeEventListener(type, listener) {
      if (listeners.get(type) === listener) listeners.delete(type);
    },
  };
  const context = {
    target,
    isWindow: false,
    document: { hidden: false },
  };
  let cancelled = false;
  let settled = false;
  const pending = waitForConversationBottom(context, {
    pollInterval: 1000,
    isCancelled: () => cancelled,
  }).then((result) => {
    settled = true;
    return result;
  });
  await Promise.resolve();
  assert.equal(settled, false);
  assert.equal(typeof listeners.get('scroll'), 'function');
  target.scrollTop = 300;
  listeners.get('scroll')();
  assert.equal(await pending, true);
  assert.equal(listeners.has('scroll'), false);

  target.scrollTop = 100;
  cancelled = false;
  const cancelledPending = waitForConversationBottom(context, {
    pollInterval: 1000,
    isCancelled: () => cancelled,
  });
  cancelled = true;
  listeners.get('scroll')();
  assert.equal(await cancelledPending, false);
  assert.equal(listeners.has('scroll'), false);
});

test('scans only toward older messages after the bottom boundary is confirmed', async () => {
  const directions = [];
  const target = {
    scrollTop: 300,
    scrollHeight: 400,
    clientHeight: 100,
    scrollLeft: 0,
  };
  const data = await discoverAndCaptureConversation({}, {
    scanDirection: 'older',
    initialBoundaryConfirmed: true,
    snapshot: { target, top: 300, left: 0, isWindow: false },
    capturePass: async () => ({ addedCount: 1, descriptors: [], unresolvedCount: 0 }),
    discoverBoundary: async (_root, direction) => {
      directions.push(direction);
      return { direction, boundaryConfirmed: true, passes: 2, addedCount: 1, unresolvedCount: 0 };
    },
    restore: () => true,
  });
  assert.deepEqual(directions, ['older']);
  assert.equal(data.export.discovery_status, 'complete');
});

test('does not claim a complete conversation when a boundary cannot be confirmed', async () => {
  await assert.rejects(
    discoverAndCaptureConversation({}, {
      maxPasses: 1,
      stableBoundaryPasses: 2,
      capturePass: async () => ({ addedCount: 1, descriptors: [], unresolvedCount: 0 }),
      discoverBoundary: async () => ({ boundaryConfirmed: false, passes: 1, addedCount: 1 }),
      snapshot: { target: { scrollTop: 0, scrollLeft: 0 }, top: 0, left: 0, isWindow: false },
      restore: () => true,
    }),
    (error) => error &&
      error.code === 'CONVERSATION_INCOMPLETE' &&
      /newer_boundary=unconfirmed/.test(error.message) &&
      /older_boundary=unconfirmed/.test(error.message),
  );
});

test('loaded-message selection keeps the full-select action available while active', () => {
  const state = createBatchSelectionState({});
  state.active = true;
  state.conversationExporting = false;
  state.toolbar = {
    batchButton: { hidden: false, disabled: false },
    selectAllButton: { hidden: false, disabled: false, textContent: '' },
    exportButton: { hidden: true, disabled: false },
    cancelButton: { hidden: false, disabled: false, textContent: '' },
    count: { textContent: '' },
    status: { textContent: '' },
  };
  updateBatchToolbar(state);
  assert.equal(state.toolbar.selectAllButton.disabled, false);
  state.active = false;
  state.conversationExporting = true;
  updateBatchToolbar(state);
  assert.equal(state.toolbar.batchButton.disabled, true);
  assert.equal(state.toolbar.selectAllButton.disabled, true);
  assert.equal(state.toolbar.cancelButton.textContent, '取消导出');
});

test('shows an explicit whole-conversation export state while scanning', () => {
  const state = createBatchSelectionState({});
  state.conversationExporting = true;
  state.status = '正在导出完整会话中…';
  state.toolbar = {
    batchButton: { hidden: false, disabled: false },
    conversationButton: { hidden: false, disabled: false, textContent: '' },
    exportButton: { hidden: false, disabled: false, textContent: '' },
    cancelButton: { hidden: true, disabled: false, textContent: '' },
    exportJsonToggle: { checked: true, disabled: false },
    count: { hidden: false, textContent: '' },
    foregroundHint: { hidden: true, textContent: '' },
    status: { textContent: '' },
  };
  updateBatchToolbar(state);
  assert.equal(state.toolbar.batchButton.hidden, true);
  assert.equal(state.toolbar.conversationButton.hidden, true);
  assert.equal(state.toolbar.conversationButton.textContent, '导出完整会话');
  assert.equal(state.toolbar.conversationButton.disabled, true);
  assert.equal(state.toolbar.exportButton.hidden, true);
  assert.equal(state.toolbar.cancelButton.hidden, false);
  assert.equal(state.toolbar.cancelButton.textContent, '取消导出');
  assert.equal(state.toolbar.count.hidden, true);
  assert.equal(state.toolbar.exportJsonToggle.checked, true);
  assert.equal(state.toolbar.exportJsonToggle.disabled, true);
  assert.equal(state.toolbar.foregroundHint.hidden, false);
  assert.equal(state.toolbar.foregroundHint.textContent, '请保持 ChatGPT 页面在前台运行');
  assert.equal(state.toolbar.status.textContent, '正在导出完整会话中…');
  state.conversationExporting = false;
  updateBatchToolbar(state);
  assert.equal(state.toolbar.foregroundHint.hidden, true);
  assert.equal(state.toolbar.exportJsonToggle.disabled, false);
});

test('hides the complete conversation action while batch selection is active', () => {
  const state = createBatchSelectionState({});
  state.active = true;
  state.toolbar = {
    batchButton: { hidden: false, disabled: false },
    conversationButton: { hidden: false, disabled: false, textContent: '' },
    exportButton: { hidden: false, disabled: false, textContent: '' },
    cancelButton: { hidden: true, disabled: false, textContent: '' },
    count: { hidden: false, textContent: '' },
    foregroundHint: { hidden: true, textContent: '' },
    status: { textContent: '' },
  };
  updateBatchToolbar(state);
  assert.equal(state.toolbar.conversationButton.hidden, true);
  assert.equal(state.toolbar.conversationButton.textContent, '导出完整会话');
  state.active = false;
  updateBatchToolbar(state);
  assert.equal(state.toolbar.conversationButton.hidden, false);
});

test('cancelled conversation export restores state and does not call the downloader', async () => {
  const documentObject = {};
  const previousConsoleError = console.error;
  const state = createBatchSelectionState(documentObject);
  let downloads = 0;
  console.error = () => {};
  try {
    const result = await enterConversationExport(documentObject, {
      state,
      waitForBottom: async () => true,
      discover: async () => {
        cancelConversationExport(documentObject);
        throw Object.assign(new Error('cancelled'), { code: 'CONVERSATION_CANCELLED' });
      },
      download: async () => { downloads += 1; },
      snapshot: { target: { scrollTop: 10, scrollLeft: 0 }, top: 10, left: 0, isWindow: false },
      restore: () => true,
    });
    assert.equal(result, null);
    assert.equal(downloads, 0);
    assert.equal(state.conversationExporting, false);
  } finally {
    console.error = previousConsoleError;
  }
});

test('lets the in-progress state render before conversation discovery begins', async () => {
  const documentObject = {};
  const state = createBatchSelectionState(documentObject);
  let renderWaited = false;
  let observed = null;
  const previousConsoleError = console.error;
  console.error = () => {};
  try {
    const result = await enterConversationExport(documentObject, {
      state,
      waitForBottom: async () => true,
      waitForRender: async () => { renderWaited = true; },
      snapshot: { target: { scrollTop: 10, scrollLeft: 0 }, top: 10, left: 0, isWindow: false },
      discover: async () => {
        observed = {
          exporting: state.conversationExporting,
          status: state.status,
        };
        throw Object.assign(new Error('stalled'), { code: 'CONVERSATION_SCROLL_STALLED' });
      },
      restore: () => true,
    });
    assert.equal(result, null);
    assert.equal(renderWaited, true);
    assert.deepEqual(observed, {
      exporting: true,
      status: '正在导出完整会话中… 已发现 0 条消息',
    });
  } finally {
    console.error = previousConsoleError;
  }
});

test('shows the bottom instruction before starting the upward conversation scan', async () => {
  const documentObject = {};
  const state = createBatchSelectionState(documentObject);
  let statusWhileWaiting = '';
  let discoveryOptions = null;
  const result = await enterConversationExport(documentObject, {
    state,
    waitForRender: async () => {},
    snapshot: { target: { scrollTop: 10, scrollLeft: 0 }, top: 10, left: 0, isWindow: false },
    waitForBottom: async () => {
      statusWhileWaiting = state.status;
      return true;
    },
    discover: async (_root, options) => {
      discoveryOptions = options;
      return createConversationExportDocument({ discoveryStatus: 'complete', messages: [] });
    },
    download: async () => {},
    restore: () => true,
  });
  assert.ok(result);
  assert.equal(statusWhileWaiting, '请将页面拖动到最下方，导出将自动开始… 已发现 0 条消息');
  assert.equal(discoveryOptions.scanDirection, 'older');
  assert.equal(discoveryOptions.initialBoundaryConfirmed, true);
});

test('keeps a diagnostic message for an unclassified conversation failure', async () => {
  const documentObject = {};
  const state = createBatchSelectionState(documentObject);
  const previousConsoleError = console.error;
  console.error = () => {};
  try {
    const result = await enterConversationExport(documentObject, {
      state,
      waitForBottom: async () => true,
      waitForRender: async () => {},
      snapshot: { target: { scrollTop: 10, scrollLeft: 0 }, top: 10, left: 0, isWindow: false },
      discover: async () => { throw new Error('synthetic failure'); },
      restore: () => true,
    });
    assert.equal(result, null);
    assert.equal(state.status, '导出失败（EXPORT_FAILED: synthetic failure）');
  } finally {
    console.error = previousConsoleError;
  }
});

test('preserves conversation boundary diagnostics in the visible failure status', async () => {
  const documentObject = {};
  const state = createBatchSelectionState(documentObject);
  const previousConsoleError = console.error;
  console.error = () => {};
  try {
    const result = await enterConversationExport(documentObject, {
      state,
      waitForBottom: async () => true,
      waitForRender: async () => {},
      snapshot: { target: { scrollTop: 10, scrollLeft: 0 }, top: 10, left: 0, isWindow: false },
      discover: async () => {
        throw Object.assign(
          new Error(
            'Conversation boundaries or message identities were not fully confirmed (captured=4; newer_boundary=unconfirmed, older_boundary=unconfirmed).',
          ),
          { code: 'CONVERSATION_INCOMPLETE' },
        );
      },
      restore: () => true,
    });
    assert.equal(result, null);
    assert.match(state.status, /newer_boundary=unconfirmed/);
    assert.match(state.status, /older_boundary=unconfirmed/);
  } finally {
    console.error = previousConsoleError;
  }
});

test('separates toolbar selection state from conversation capture state', async () => {
  const documentObject = {};
  const toolbarState = createBatchSelectionState(documentObject);
  let receivedCaptureState = null;
  const result = await enterConversationExport(documentObject, {
    state: toolbarState,
    waitForBottom: async () => true,
    waitForRender: async () => {},
    snapshot: { target: { scrollTop: 10, scrollLeft: 0 }, top: 10, left: 0, isWindow: false },
    discover: async (_root, options) => {
      receivedCaptureState = options.state;
      return createConversationExportDocument({ discoveryStatus: 'complete', messages: [] });
    },
    download: async () => {},
    restore: () => true,
  });
  assert.ok(result);
  assert.notEqual(receivedCaptureState, toolbarState);
  assert.ok(receivedCaptureState.messages instanceof Map);
  assert.ok(receivedCaptureState.messageOrder instanceof Map);
});

test('uses the canonical discovered message count before downloading', async () => {
  const documentObject = {};
  const state = createBatchSelectionState(documentObject);
  let statusAtDownload = '';
  const data = createConversationExportDocument({
    discoveryStatus: 'complete',
    messages: [
      { messageId: 'm-1', role: 'user', text: '一' },
      { messageId: 'm-2', role: 'assistant', text: '二', sections: [] },
    ],
  });

  await enterConversationExport(documentObject, {
    state,
    waitForBottom: async () => true,
    waitForRender: async () => {},
    snapshot: { target: { scrollTop: 10, scrollLeft: 0 }, top: 10, left: 0, isWindow: false },
    discover: async () => data,
    download: async () => { statusAtDownload = state.status; },
    restore: () => true,
  });

  assert.equal(statusAtDownload, '正在导出完整会话中… 已发现 2 条消息');
});

test('creates a role-labelled selection document and Markdown in message order', () => {
  const document = createSelectionExportDocument({
    url: 'https://chatgpt.com/c/example',
    title: '选择导出',
    messages: [
      normalizeSelectionMessage({ index: 0, role: 'user', text: '测试', contentMarkdown: '测试' }),
      normalizeSelectionMessage({ index: 1, role: 'assistant', text: '完成测试', contentMarkdown: '完成测试', sections: [] }),
    ],
  });
  assert.equal(document.schema_version, '0.2');
  assert.deepEqual(document.messages.map((message) => message.role), ['user', 'assistant']);
  const markdown = renderSelectionMarkdown(document);
  assert.ok(markdown.indexOf('> role: `user`') < markdown.indexOf('> role: `assistant`'));
  assert.match(markdown, /### 1 · 👤 用户消息/);
  assert.match(markdown, /### 2 · 🤖 GPT 消息/);
  assert.doesNotMatch(markdown, /### 👤 用户消息 · 1/);
  assert.doesNotMatch(markdown, /### 🤖 Assistant 消息 · 2/);
  assert.ok(markdown.indexOf('### 1 · 👤 用户消息') < markdown.indexOf('### 2 · 🤖 GPT 消息'));
  assert.match(markdown, /测试/);
  assert.match(markdown, /完成测试/);
});

test('discovers user and assistant messages in DOM order and filters selected ones', () => {
  const userOne = {
    dataTurn: 'user',
    id: 'u1',
    getAttribute(name) {
      return name === 'data-turn' ? this.dataTurn : name === 'data-turn-id' ? this.id : null;
    },
  };
  const assistantOne = {
    dataTurn: 'assistant',
    id: 'a1',
    getAttribute(name) {
      return name === 'data-turn' ? this.dataTurn : name === 'data-turn-id' ? this.id : null;
    },
  };
  const userTwo = {
    dataTurn: 'user',
    id: 'u2',
    getAttribute(name) {
      return name === 'data-turn' ? this.dataTurn : name === 'data-turn-id' ? this.id : null;
    },
  };
  const assistantTwo = {
    dataTurn: 'assistant',
    id: 'a2',
    getAttribute(name) {
      return name === 'data-turn' ? this.dataTurn : name === 'data-turn-id' ? this.id : null;
    },
  };
  const order = [userOne, assistantOne, userTwo, assistantTwo];
  const root = {
    querySelectorAll(selector) {
      if (selector.includes('data-turn="user"')) return [userOne, userTwo];
      if (selector.includes('data-turn="assistant"')) return [assistantOne, assistantTwo];
      return [];
    },
  };
  order.forEach((element) => {
    element.compareDocumentPosition = (other) =>
      order.indexOf(element) < order.indexOf(other) ? 4 : 2;
    element.parentElement = null;
    element.ownerDocument = root;
  });
  const descriptors = locateConversationMessages(root);
  assert.deepEqual(descriptors.map((item) => item.role), ['user', 'assistant', 'user', 'assistant']);
  const selected = collectSelectedMessages(descriptors, new Set([userOne, userTwo]));
  assert.deepEqual(selected.map((item) => item.element), [userOne, userTwo]);
});

test('uses the nested message author role when the turn wrapper role is stale', () => {
  const userMessage = {
    role: 'user',
    id: 'user-message-4',
    getAttribute(name) {
      return name === 'data-message-author-role'
        ? this.role
        : name === 'data-message-id'
          ? this.id
          : null;
    },
  };
  const staleAssistantWrapper = {
    dataTurn: 'assistant',
    id: 'stale-assistant-wrapper-4',
    getAttribute(name) {
      return name === 'data-turn'
        ? this.dataTurn
        : name === 'data-turn-id'
          ? this.id
          : null;
    },
    querySelectorAll(selector) {
      return selector.includes('data-message-author-role="user"') ||
        selector === '[data-message-author-role][data-message-id]' ||
        selector === '[data-message-author-role]'
        ? [userMessage]
        : [];
    },
  };
  const root = {
    querySelectorAll(selector) {
      return selector === 'section[data-turn="assistant"][data-turn-id]'
        ? [staleAssistantWrapper]
        : [];
    },
  };
  staleAssistantWrapper.compareDocumentPosition = () => 0;
  staleAssistantWrapper.parentElement = null;
  staleAssistantWrapper.ownerDocument = root;

  const descriptors = locateConversationMessages(root);

  assert.equal(descriptors.length, 1);
  assert.equal(descriptors[0].role, 'user');
  assert.equal(descriptors[0].messageElement, userMessage);
  assert.equal(descriptors[0].conversationKey, 'user:message:user-message-4');
});

test('discovers stable author-role message nodes when no section wrapper is present', () => {
  const userMessage = {
    role: 'user',
    id: 'standalone-user-message',
    getAttribute(name) {
      return name === 'data-message-author-role'
        ? this.role
        : name === 'data-message-id'
          ? this.id
          : null;
    },
    parentElement: null,
  };
  const root = {
    querySelectorAll(selector) {
      return selector === '[data-message-author-role="user"][data-message-id]'
        ? [userMessage]
        : [];
    },
  };
  userMessage.ownerDocument = root;

  const descriptors = locateConversationMessages(root);

  assert.equal(descriptors.length, 1);
  assert.equal(descriptors[0].role, 'user');
  assert.equal(descriptors[0].element, userMessage);
  assert.equal(descriptors[0].messageId, 'standalone-user-message');
});

test('keeps multiple stable messages nested in one turn wrapper', () => {
  const makeMessage = (id, text) => ({
    role: 'user',
    id,
    text,
    getAttribute(name) {
      return name === 'data-message-author-role'
        ? this.role
        : name === 'data-message-id'
          ? this.id
          : null;
    },
  });
  const firstMessage = makeMessage('nested-user-message-1', '插件引用');
  const secondMessage = makeMessage('nested-user-message-2', '补充正文');
  const wrapper = {
    dataTurn: 'user',
    id: 'nested-user-wrapper',
    getAttribute(name) {
      return name === 'data-turn'
        ? this.dataTurn
        : name === 'data-turn-id'
          ? this.id
          : null;
    },
    querySelectorAll(selector) {
      return selector.includes('data-message-author-role="user"') ||
        selector === '[data-message-author-role][data-message-id]' ||
        selector === '[data-message-author-role]'
        ? [firstMessage, secondMessage]
        : [];
    },
  };
  firstMessage.parentElement = wrapper;
  secondMessage.parentElement = wrapper;
  const root = {
    querySelectorAll(selector) {
      if (selector === '[data-message-author-role="user"][data-message-id]') {
        return [firstMessage, secondMessage];
      }
      if (selector === 'section[data-turn="user"][data-turn-id]') return [wrapper];
      return [];
    },
  };
  wrapper.compareDocumentPosition = () => 0;
  wrapper.parentElement = null;
  wrapper.ownerDocument = root;
  firstMessage.ownerDocument = root;
  secondMessage.ownerDocument = root;

  const descriptors = locateConversationMessages(root);

  assert.deepEqual(descriptors.map((item) => item.messageId), [
    'nested-user-message-1',
    'nested-user-message-2',
  ]);
});

test('keeps selection identity when virtual scrolling replaces the same message node', () => {
  const makeMessage = () => ({
    dataTurn: 'assistant',
    id: 'assistant-turn-7',
    getAttribute(name) {
      return name === 'data-turn' ? this.dataTurn : name === 'data-turn-id' ? this.id : null;
    },
  });
  const firstNode = makeMessage();
  const replacementNode = makeMessage();
  const makeRoot = (node) => ({
    querySelectorAll(selector) {
      return selector.includes('data-turn="assistant"') ? [node] : [];
    },
  });
  const firstDescriptor = locateConversationMessages(makeRoot(firstNode))[0];
  const replacementDescriptor = locateConversationMessages(makeRoot(replacementNode))[0];
  assert.ok(firstDescriptor.selectionKey);
  assert.equal(firstDescriptor.selectionKey, replacementDescriptor.selectionKey);
  assert.deepEqual(
    collectSelectedMessages([replacementDescriptor], new Set([firstDescriptor.selectionKey])),
    [replacementDescriptor],
  );
});

test('keeps a selected message available for export while its DOM node is temporarily detached', async () => {
  const detachedElement = {};
  const descriptor = { element: detachedElement, role: 'user', selectionKey: 'user:user-turn-4' };
  const state = createBatchSelectionState({});
  state.active = true;
  state.selected.add(descriptor.selectionKey);
  state.records = new Map([[descriptor.selectionKey, descriptor]]);
  const exported = await exportSelectedMessages(state, {
    descriptors: [],
    extractUser: async () => ({ role: 'user', text: '离屏后仍保留', content_markdown: '离屏后仍保留' }),
    downloadSelection: async () => ['sample.md', 'sample.json'],
  });
  assert.equal(exported.messages.length, 1);
  assert.equal(exported.messages[0].text, '离屏后仍保留');
});

test('removes a stale checkbox without clearing its selected stable key', () => {
  const state = createBatchSelectionState({});
  const selectionKey = 'assistant:assistant-turn-7';
  let removed = 0;
  state.active = true;
  state.selected.add(selectionKey);
  state.controls.set(selectionKey, {
    selectionKey,
    wrapper: { remove() { removed += 1; } },
  });
  syncSelectionControls({ querySelectorAll() { return []; } }, state);
  assert.equal(removed, 1);
  assert.equal(state.controls.size, 0);
  assert.equal(state.selected.has(selectionKey), true);
});

test('places the selection control beside the rendered message node', () => {
  const makeNode = () => ({
    style: {},
    children: [],
    setAttribute() {},
    addEventListener() {},
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
    },
    remove() {},
  });
  const document = {
    body: null,
    createElement() { return makeNode(); },
  };
  const documentBody = makeNode();
  document.body = documentBody;
  const messageRow = makeNode();
  const contentHost = makeNode();
  const message = makeNode();
  message.ownerDocument = document;
  message.getAttribute = (name) => name === 'data-message-id'
    ? 'assistant-message-7'
    : name === 'data-message-author-role'
      ? 'assistant'
      : null;
  let rectReads = 0;
  message.getBoundingClientRect = () => {
    rectReads += 1;
    return { left: 400, top: 200, width: 300, height: 40, right: 700, bottom: 240 };
  };
  message.parentElement = contentHost;
  contentHost.parentElement = messageRow;
  const section = makeNode();
  section.ownerDocument = document;
  section.getAttribute = (name) => name === 'data-turn' ? 'assistant' : name === 'data-turn-id' ? 'assistant-turn-7' : null;
  section.querySelectorAll = (selector) => selector.includes('data-message-author-role') ? [message] : [];
  section.insertBefore = (node) => {
    node.parentElement = section;
    section.insertedNode = node;
  };
  const root = {
    querySelectorAll(selector) {
      if (selector.includes('data-message-author-role')) return [message];
      return selector.includes('data-turn="assistant"') ? [section] : [];
    },
  };
  messageRow.insertBefore = (node, reference) => {
    node.parentElement = messageRow;
    messageRow.insertedNode = node;
    messageRow.insertedReference = reference;
  };
  messageRow.parentElement = section;
  documentBody.appendChild = (node) => {
    node.parentElement = documentBody;
    documentBody.insertedNode = node;
  };
  const state = createBatchSelectionState(document);
  state.active = true;
  state.selected.add('assistant:assistant-message-7');
  syncSelectionControls(root, state);
  const control = state.controls.get('assistant:assistant-message-7');
  assert.ok(control);
  assert.equal(control.wrapper.parentElement, section);
  assert.equal(section.insertedNode, control.wrapper);
  assert.equal(control.wrapper.style.position, 'absolute');
  assert.equal(control.wrapper.style.left, '0px');
  assert.equal(control.wrapper.style.top, '8px');
  assert.equal(rectReads, 0);
  assert.notEqual(control.wrapper.parentElement, contentHost);
  assert.match(control.input.style.cssText, /width:24px/);
  assert.match(control.input.style.cssText, /height:24px/);
  assert.match(control.input.style.cssText, /border-radius:50%/);
  assert.match(control.input.style.cssText, /background-color:#16a34a/);
});

test('selection mode is idempotent and clears all message controls on exit', () => {
  const state = createBatchSelectionState({});
  const first = { element: {}, role: 'user' };
  const second = { element: {}, role: 'assistant' };
  state.controls.set(first.element, { message: first });
  state.controls.set(second.element, { message: second });
  state.selected.add(first.element);
  assert.equal(state.selected.size, 1);
  state.controls.set(first.element, state.controls.get(first.element));
  assert.equal(state.controls.size, 2);
  exitSelectionModeState(state);
  assert.equal(state.active, false);
  assert.equal(state.selected.size, 0);
  assert.equal(state.controls.size, 0);
});

test('extracts only selected user and assistant messages in DOM order', async () => {
  const userElement = {};
  const assistantElement = {};
  const skippedElement = {};
  const descriptors = [
    { element: userElement, role: 'user' },
    { element: assistantElement, role: 'assistant' },
    { element: skippedElement, role: 'user' },
  ];
  const document = await extractSelectedMessages(descriptors, {
    selectedElements: new Set([userElement, assistantElement]),
    extractUser: async () => ({ role: 'user', text: '用户内容', content_markdown: '用户内容' }),
    extractAssistant: async () => ({ role: 'assistant', text: '助手内容', content_markdown: '助手内容', sections: [] }),
  });
  assert.deepEqual(document.messages.map((message) => message.role), ['user', 'assistant']);
  assert.deepEqual(document.messages.map((message) => message.text), ['用户内容', '助手内容']);
});

test('preserves a per-message extraction failure without dropping other selected messages', async () => {
  const userElement = {};
  const assistantElement = {};
  const timeout = Object.assign(new Error('slow expansion'), { code: 'EXPAND_TIMEOUT' });
  const document = await extractSelectedMessages([
    { element: userElement, role: 'user' },
    { element: assistantElement, role: 'assistant' },
  ], {
    selectedElements: new Set([userElement, assistantElement]),
    extractUser: async () => ({ role: 'user', text: '保留的用户内容', content_markdown: '保留的用户内容' }),
    extractAssistant: async () => { throw timeout; },
  });
  assert.deepEqual(document.messages.map((message) => message.capture_status), ['captured', 'timeout']);
  assert.equal(document.messages[0].text, '保留的用户内容');
  assert.match(document.messages[1].content_markdown, /capture failed: slow expansion/);
});

test('classifies visible tool and host labels without guessing unknown semantics', () => {
  assert.equal(classifySemanticType('已调用工具', ''), 'tool_call');
  assert.equal(classifySemanticType('执行状态', '因安全限制未执行'), 'host_status');
  assert.equal(classifySemanticType('一个新卡片', '页面内容'), 'unknown');
});

test('normalizes an expandable section into the v0.1 schema shape', () => {
  assert.deepEqual(
    normalizeExpandableSection({
      label: '已调用工具',
      text: 'open_default_workspace',
      originalExpanded: false,
      order: 2,
      semanticType: 'tool_call',
    }),
    {
      index: 2,
      type: 'expandable_section',
      semantic_type: 'tool_call',
      label: '已调用工具',
      content_text: 'open_default_workspace',
      original_state: 'collapsed',
      capture_status: 'captured',
    },
  );
});

test('preserves section indexes when canonical sections are normalized again', () => {
  const document = createExportDocument({
    sections: [
      { index: 0, label: '第一项', content_text: 'A', semantic_type: 'unknown' },
      { index: 1, label: '第二项', content_text: 'B', semantic_type: 'unknown' },
    ],
  });
  assert.deepEqual(document.turn.sections.map((section) => section.index), [0, 1]);
});

test('renders canonical JSON into readable Markdown without changing section order', () => {
  const document = createExportDocument({
    url: 'https://chatgpt.com/c/example',
    title: '示例会话',
    turnIndex: 3,
    text: '正文\n第二段',
    contentMarkdown: '正文\n\n第二段',
    sections: [
      normalizeExpandableSection({
        label: '第一项',
        text: '内容 A',
        originalExpanded: true,
        order: 0,
        semanticType: 'unknown',
      }),
      normalizeExpandableSection({
        label: '第二项',
        text: '内容 B',
        originalExpanded: false,
        order: 1,
        semanticType: 'tool_result',
      }),
    ],
    exportedAt: '2026-08-09T00:00:00.000Z',
  });

  const markdown = renderMarkdown(document);
  assert.match(markdown, /# ChatGPT Turn Export/);
  assert.match(markdown, /正文\n\n第二段/);
  assert.ok(markdown.indexOf('第一项') < markdown.indexOf('第二项'));
  assert.match(markdown, /original_state: expanded/);
  assert.match(markdown, /semantic_type: tool_result/);
});

test('renders JSON as UTF-8-safe canonical data', () => {
  const document = createExportDocument({
    url: 'https://chatgpt.com/c/example',
    title: '中文 😀',
    turnIndex: 0,
    text: '中文内容',
    sections: [],
    exportedAt: '2026-08-09T00:00:00.000Z',
  });
  const parsed = JSON.parse(renderJson(document));
  assert.equal(parsed.schema_version, '0.1');
  assert.equal(parsed.conversation.title, '中文 😀');
  assert.equal(parsed.turn.text, '中文内容');
  assert.deepEqual(parsed.turn.sections, []);
});

test('orders expandable sections by their actual DOM order', () => {
  const firstElement = {
    compareDocumentPosition(other) {
      return other === secondElement ? 4 : 0;
    },
  };
  const secondElement = {
    compareDocumentPosition(other) {
      return other === firstElement ? 2 : 0;
    },
  };
  const ordered = sortExpandableSections([
    { element: secondElement, label: '第二项', order: 0 },
    { element: firstElement, label: '第一项', order: 1 },
  ]);
  assert.deepEqual(ordered.map((item) => item.label), ['第一项', '第二项']);
  assert.deepEqual(ordered.map((item) => item.order), [0, 1]);
});

test('does not treat reply feedback controls as expandable content', () => {
  assert.equal(shouldSkipExpandableLabel('评价回复'), true);
  assert.equal(shouldSkipExpandableLabel('思考了 12s'), true);
  assert.equal(shouldSkipExpandableLabel('已调用工具'), false);
});

test('recognizes an already-visible inline tool card without relying on CSS classes', () => {
  assert.equal(
    looksLikeVisibleToolContent('已调用工具\napi_tool\nOpen default workspace\n请求\npath: fixture', '已调用工具'),
    true,
  );
  assert.equal(looksLikeVisibleToolContent('已调用工具', '已调用工具'), false);
});

test('does not associate an inline tool card from an adjacent Turn', () => {
  const adjacentMain = { innerText: '其他 Turn api_tool Open default workspace 请求 path: adjacent' };
  const turn = {
    innerText: '本 Turn 已调用工具',
    parentElement: adjacentMain,
  };
  const wrapper = {
    innerText: '已调用工具',
    parentElement: turn,
  };
  const trigger = {
    innerText: '已调用工具',
    parentElement: wrapper,
    closest() {
      return turn;
    },
  };
  assert.equal(findInlineToolContainer(trigger), null);
});

test('does not treat a collapsed sibling tool trigger as an expanded inline card', () => {
  const turnText = '已调用工具 已调用工具 api_tool Open default workspace 请求 path: expanded';
  const turn = {
    innerText: turnText,
    parentElement: null,
  };
  const expandedTrigger = {
    innerText: '已调用工具',
    parentElement: null,
    closest() {
      return turn;
    },
  };
  const expandedWrapper = {
    innerText: '已调用工具 api_tool Open default workspace 请求 path: expanded',
    parentElement: null,
    querySelectorAll(selector) {
      return selector === 'button' ? [expandedTrigger] : [];
    },
  };
  expandedTrigger.parentElement = expandedWrapper;
  const collapsedTrigger = {
    innerText: '已调用工具',
    parentElement: null,
    closest() {
      return turn;
    },
  };
  const commonGroup = {
    innerText: turnText,
    parentElement: turn,
    querySelectorAll(selector) {
      return selector === 'button' ? [expandedTrigger, collapsedTrigger] : [];
    },
  };
  expandedWrapper.parentElement = commonGroup;
  collapsedTrigger.parentElement = commonGroup;

  assert.equal(findInlineToolContainer(expandedTrigger), expandedWrapper);
  assert.equal(findInlineToolContainer(collapsedTrigger), null);
});

test('deduplicates identical captured sections and reindexes the survivors', () => {
  const first = {
    index: 0,
    type: 'expandable_section',
    semantic_type: 'tool_call',
    label: '已调用工具',
    content_text: '同一个工具面板',
    original_state: 'expanded',
    capture_status: 'captured',
  };
  const second = {
    ...first,
    index: 2,
    content_text: '另一个工具面板',
  };
  assert.deepEqual(
    dedupeCapturedSections([first, { ...first, index: 1 }, second]),
    [first, { ...second, index: 1 }],
  );
});

test('expands nested tool request disclosures deeply and restores their original states', async () => {
  const document = {
    defaultView: {
      getComputedStyle() {
        return { display: 'block', visibility: 'visible' };
      },
    },
  };
  const state = {
    outerExpanded: false,
    innerExpanded: false,
  };
  const makeControl = (label, key) => ({
    tagName: 'BUTTON',
    innerText: label,
    ownerDocument: document,
    parentElement: null,
    hidden: false,
    getAttribute(name) {
      if (name === 'aria-expanded') return String(state[key]);
      if (name === 'aria-label') return '';
      return null;
    },
    setAttribute(name, value) {
      if (name === 'aria-expanded') state[key] = value === 'true';
    },
    click() {
      state[key] = !state[key];
    },
  });
  const outer = makeControl('search_query', 'outerExpanded');
  const inner = makeControl('0', 'innerExpanded');
  const container = {
    ownerDocument: document,
    innerText: '',
    querySelectorAll(selector) {
      if (selector === 'details') return [];
      if (selector === '[aria-expanded]') {
        return state.outerExpanded ? [outer, inner] : [outer];
      }
      return [];
    },
  };
  outer.parentElement = container;
  inner.parentElement = container;
  Object.defineProperty(container, 'innerText', {
    get() {
      return state.outerExpanded
        ? `search_query\n0\nq: deep-value${state.innerExpanded ? '\nsearch_title_only: true' : ''}`
        : 'search_query\nArray(2)';
    },
  });

  const changed = await expandNestedContent(container, {
    stableWindow: 0,
    maxWait: 50,
    pollInterval: 1,
  });
  assert.equal(state.outerExpanded, true);
  assert.equal(state.innerExpanded, true);
  assert.match(container.innerText, /deep-value/);
  assert.equal(changed.length, 2);

  await restoreNestedContent(changed, {
    stableWindow: 0,
    maxWait: 50,
    pollInterval: 1,
  });
  assert.equal(state.outerExpanded, false);
  assert.equal(state.innerExpanded, false);
  assert.match(container.innerText, /Array\(2\)/);
});

test('expands object-tree disclosure buttons that expose no aria or data state', async () => {
  const document = {
    defaultView: {
      getComputedStyle() {
        return { display: 'block', visibility: 'visible' };
      },
    },
  };
  const state = {
    outerExpanded: false,
    innerExpanded: false,
  };
  const makeControl = (label, key) => ({
    tagName: 'DIV',
    innerText: label,
    ownerDocument: document,
    parentElement: null,
    hidden: false,
    getAttribute(name) {
      if (name === 'role') return 'button';
      if (name === 'aria-label') return '';
      return null;
    },
    click() {
      state[key] = !state[key];
    },
  });
  const outer = makeControl('search_query: Array(2)', 'outerExpanded');
  const inner = makeControl('0: {...}', 'innerExpanded');
  const container = {
    ownerDocument: document,
    querySelectorAll(selector) {
      if (selector === 'details' || selector === '[aria-expanded]' || /data-state/.test(selector)) return [];
      if (selector === 'button, [role="button"], [tabindex]') {
        return state.outerExpanded ? [outer, inner] : [outer];
      }
      return [];
    },
  };
  outer.parentElement = container;
  inner.parentElement = container;
  Object.defineProperty(container, 'innerText', {
    get() {
      if (!state.outerExpanded) return 'search_query: Array(2)';
      return `search_query: 0: {...}${state.innerExpanded ? '\\nq: deep-value' : ''}`;
    },
  });

  const changed = await expandNestedContent(container, {
    stableWindow: 0,
    maxWait: 50,
    pollInterval: 1,
  });
  assert.equal(state.outerExpanded, true);
  assert.equal(state.innerExpanded, true);
  assert.match(container.innerText, /deep-value/);
  assert.equal(changed.length, 2);

  await restoreNestedContent(changed, {
    stableWindow: 0,
    maxWait: 50,
    pollInterval: 1,
  });
  assert.equal(state.outerExpanded, false);
  assert.equal(state.innerExpanded, false);
  assert.match(container.innerText, /Array\(2\)/);
});

test('queues Markdown before JSON until the first download completes', async () => {
  const previousDocument = globalThis.document;
  const previousDownload = globalThis.GM_download;
  const calls = [];
  globalThis.document = {};
  globalThis.GM_download = (options) => {
    calls.push(options.name);
    setTimeout(() => options.onload(), calls.length === 1 ? 10 : 0);
  };
  try {
    const pending = downloadExport(
      {
        exported_at: '2026-08-09T00:00:00.000Z',
        conversation: { url: '', title: '' },
        turn: { turn_index: 0, text: '', sections: [] },
      },
      { document: globalThis.document, baseName: 'ordered' },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls, ['ordered.md']);
    await pending;
    assert.deepEqual(calls, ['ordered.md', 'ordered.json']);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousDownload === undefined) delete globalThis.GM_download;
    else globalThis.GM_download = previousDownload;
  }
});

test('skips JSON downloads and the inter-file wait when JSON export is disabled', async () => {
  const previousDocument = globalThis.document;
  const previousDownload = globalThis.GM_download;
  const previousSetTimeout = globalThis.setTimeout;
  const calls = [];
  const delays = [];
  globalThis.document = {};
  globalThis.GM_download = (options) => {
    calls.push(options.name);
    options.onload();
  };
  globalThis.setTimeout = (callback, delay) => {
    delays.push(delay);
    callback();
    return 0;
  };
  try {
    await downloadExport(
      {
        exported_at: '2026-08-09T00:00:00.000Z',
        conversation: { url: '', title: '' },
        turn: { turn_index: 0, text: '', sections: [] },
      },
      { document: globalThis.document, baseName: 'single', exportJson: false },
    );
    await downloadSelectionExport(
      createSelectionExportDocument({
        exportedAt: '2026-08-09T00:00:00.000Z',
        messages: [normalizeSelectionMessage({ role: 'user', text: '选择内容' })],
      }),
      { document: globalThis.document, baseName: 'selection', exportJson: false },
    );
    await downloadLoadedMessagesExport(
      createLoadedMessagesExportDocument({
        exportedAt: '2026-08-09T00:00:00.000Z',
        messages: [normalizeConversationMessage({ role: 'user', text: '已加载内容' })],
      }),
      { document: globalThis.document, baseName: 'loaded', exportJson: false },
    );
    await downloadConversationExport(
      createConversationExportDocument({
        exportedAt: '2026-08-09T00:00:00.000Z',
        discoveryStatus: 'complete',
        messages: [normalizeConversationMessage({ role: 'user', text: '会话内容' })],
      }),
      { document: globalThis.document, baseName: 'conversation', exportJson: false },
    );
    assert.deepEqual(calls, ['single.md', 'selection.md', 'loaded.md', 'conversation.md']);
    assert.deepEqual(delays, []);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousDownload === undefined) delete globalThis.GM_download;
    else globalThis.GM_download = previousDownload;
    globalThis.setTimeout = previousSetTimeout;
  }
});

test('downloads selection Markdown before JSON with a selection filename base', async () => {
  const previousDocument = globalThis.document;
  const previousDownload = globalThis.GM_download;
  const calls = [];
  globalThis.document = {};
  globalThis.GM_download = (options) => {
    calls.push(options.name);
    setTimeout(() => options.onload(), calls.length === 1 ? 10 : 0);
  };
  try {
    const pending = downloadSelectionExport(
      createSelectionExportDocument({
        exportedAt: '2026-08-09T00:00:00.000Z',
        messages: [normalizeSelectionMessage({ role: 'user', text: '选择内容' })],
      }),
      { document: globalThis.document, baseName: 'sample-chatgpt-selection' },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls, ['sample-chatgpt-selection.md']);
    await pending;
    assert.deepEqual(calls, ['sample-chatgpt-selection.md', 'sample-chatgpt-selection.json']);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousDownload === undefined) delete globalThis.GM_download;
    else globalThis.GM_download = previousDownload;
  }
});

test('downloads conversation Markdown before JSON with a conversation filename base', async () => {
  const previousDocument = globalThis.document;
  const previousDownload = globalThis.GM_download;
  const calls = [];
  globalThis.document = {};
  globalThis.GM_download = (options) => {
    calls.push(options.name);
    setTimeout(() => options.onload(), calls.length === 1 ? 10 : 0);
  };
  try {
    const pending = downloadConversationExport(
      createConversationExportDocument({
        exportedAt: '2026-08-10T00:00:00.000Z',
        discoveryStatus: 'complete',
        messages: [normalizeConversationMessage({ role: 'user', text: '会话内容' })],
      }),
      { document: globalThis.document, baseName: 'sample-chatgpt-conversation' },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls, ['sample-chatgpt-conversation.md']);
    await pending;
    assert.deepEqual(calls, ['sample-chatgpt-conversation.md', 'sample-chatgpt-conversation.json']);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousDownload === undefined) delete globalThis.GM_download;
    else globalThis.GM_download = previousDownload;
  }
});

test('downloads loaded-message Markdown before JSON with a loaded-conversation filename base', async () => {
  const previousDocument = globalThis.document;
  const previousDownload = globalThis.GM_download;
  const calls = [];
  globalThis.document = {};
  globalThis.GM_download = (options) => {
    calls.push(options.name);
    setTimeout(() => options.onload(), calls.length === 1 ? 10 : 0);
  };
  try {
    const pending = downloadLoadedMessagesExport(
      createLoadedMessagesExportDocument({
        exportedAt: '2026-08-10T00:00:00.000Z',
        messages: [normalizeConversationMessage({ role: 'user', text: '已加载内容' })],
      }),
      { document: globalThis.document, baseName: 'sample-chatgpt-loaded-conversation' },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls, ['sample-chatgpt-loaded-conversation.md']);
    await pending;
    assert.deepEqual(calls, [
      'sample-chatgpt-loaded-conversation.md',
      'sample-chatgpt-loaded-conversation.json',
    ]);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousDownload === undefined) delete globalThis.GM_download;
    else globalThis.GM_download = previousDownload;
  }
});

test('exports selected messages and clears selection UI state after download', async () => {
  const userElement = {};
  const state = createBatchSelectionState({});
  state.active = true;
  state.selected.add(userElement);
  const descriptors = [{ element: userElement, role: 'user' }];
  const exported = await exportSelectedMessages(state, {
    descriptors,
    extractUser: async () => ({ role: 'user', text: '要导出的内容', content_markdown: '要导出的内容' }),
    downloadSelection: async () => ['sample.md', 'sample.json'],
  });
  assert.equal(exported.messages[0].role, 'user');
  assert.equal(state.active, false);
  assert.equal(state.selected.size, 0);
  assert.equal(state.controls.size, 0);
});

test('passes the JSON preference snapshot to selected-message export', async () => {
  const userElement = {};
  const state = createBatchSelectionState({});
  state.active = true;
  state.exportJson = false;
  state.selected.add(userElement);
  let receivedOptions = null;
  await exportSelectedMessages(state, {
    descriptors: [{ element: userElement, role: 'user' }],
    extractUser: async () => ({ role: 'user', text: '只导出 Markdown', content_markdown: '只导出 Markdown' }),
    downloadSelection: async (_data, options) => {
      receivedOptions = options;
      return ['sample.md'];
    },
  });
  assert.equal(receivedOptions.exportJson, false);
});

test('passes the JSON preference snapshot to conversation export', async () => {
  const documentObject = {};
  const state = createBatchSelectionState(documentObject);
  state.exportJson = false;
  let receivedOptions = null;
  await enterConversationExport(documentObject, {
    state,
    waitForBottom: async () => true,
    waitForRender: async () => {},
    snapshot: { target: { scrollTop: 10, scrollLeft: 0 }, top: 10, left: 0, isWindow: false },
    discover: async () => createConversationExportDocument({ discoveryStatus: 'complete', messages: [] }),
    download: async (_data, options) => {
      receivedOptions = options;
    },
    restore: () => true,
  });
  assert.equal(receivedOptions.exportJson, false);
});

test('exports full-select state as a loaded-message document', async () => {
  const userElement = {};
  const state = createBatchSelectionState({});
  state.active = true;
  state.loadedSelection = true;
  state.selected.add('user:u-1');
  const descriptors = [{
    element: userElement,
    role: 'user',
    selectionKey: 'user:u-1',
    messageId: 'u-1',
  }];
  let downloaded;
  const exported = await exportSelectedMessages(state, {
    descriptors,
    extractUser: async () => ({ role: 'user', text: '全选内容', content_markdown: '全选内容' }),
    downloadLoadedSelection: async (data) => {
      downloaded = data;
      return ['sample.md', 'sample.json'];
    },
  });
  assert.equal(exported.export.mode, 'loaded_messages');
  assert.equal(exported.export.selection_scope, 'currently_loaded_messages');
  assert.equal(exported.messages[0].message_id, 'u-1');
  assert.equal(downloaded, exported);
});

test('cancellation interrupts pending DOM condition and stability waits', async () => {
  let cancelled = false;
  const started = Date.now();
  const conditionPending = waitForCondition(
    () => false,
    { maxWait: 200, pollInterval: 5, isCancelled: () => cancelled },
  );
  const stabilityPending = waitForStableDom(
    null,
    { stableWindow: 200, maxWait: 200, isCancelled: () => cancelled },
  );
  setTimeout(() => { cancelled = true; }, 10);
  await assert.rejects(conditionPending, (error) => error && error.code === 'CONVERSATION_CANCELLED');
  await assert.rejects(stabilityPending, (error) => error && error.code === 'CONVERSATION_CANCELLED');
  assert.ok(Date.now() - started < 150);
});

test('capture waits honor a per-message deadline before the default wait budget', async () => {
  const started = Date.now();
  const result = await waitForCondition(
    () => false,
    { maxWait: 300, pollInterval: 5, captureDeadline: Date.now() + 25 },
  );
  assert.equal(result, null);
  assert.ok(Date.now() - started < 150);
});

test('conversation capture propagates cancellation from an Assistant extractor', async () => {
  const state = createConversationCaptureState({});
  const descriptor = {
    element: {},
    role: 'assistant',
    conversationKey: 'assistant-cancelled',
    messageId: 'assistant-cancelled',
    identityStable: true,
  };
  let cancelled = false;
  const pending = captureConversationMessages({}, state, {
    descriptors: [descriptor],
    extractAssistant: async (_descriptor, options) => {
      setTimeout(() => { cancelled = true; }, 10);
      await waitForCondition(
        () => false,
        {
          maxWait: 200,
          pollInterval: 5,
          isCancelled: () => cancelled || Boolean(options && options.isCancelled && options.isCancelled()),
        },
      );
    },
  });
  await assert.rejects(pending, (error) => error && error.code === 'CONVERSATION_CANCELLED');
  assert.equal(state.messages.size, 0);
});

test('falls back to native anchor download when GM_download reports an error', async () => {
  const previousDocument = globalThis.document;
  const previousDownload = globalThis.GM_download;
  const previousConsoleError = console.error;
  const gmCalls = [];
  const anchorClicks = [];
  const fakeDocument = {
    createElement(tagName) {
      assert.equal(tagName, 'a');
      return {
        href: '',
        download: '',
        style: {},
        click() {
          anchorClicks.push(this.download);
        },
        remove() {},
      };
    },
    body: {
      appendChild() {},
    },
  };
  globalThis.document = fakeDocument;
  console.error = () => {};
  globalThis.GM_download = (options) => {
    gmCalls.push(options.name);
    setTimeout(() => options.onerror(new Error('simulated GM_download failure')), 0);
  };
  try {
    const files = await downloadExport(
      {
        exported_at: '2026-08-09T00:00:00.000Z',
        conversation: { url: '', title: '' },
        turn: { turn_index: 0, text: '', sections: [] },
      },
      { document: fakeDocument, baseName: 'fallback' },
    );
    assert.deepEqual(files, ['fallback.md', 'fallback.json']);
    assert.deepEqual(gmCalls, ['fallback.md', 'fallback.json']);
    assert.deepEqual(anchorClicks, ['fallback.md', 'fallback.json']);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousDownload === undefined) delete globalThis.GM_download;
    else globalThis.GM_download = previousDownload;
    console.error = previousConsoleError;
  }
});

test('exposes the v0.3 conversation export API without removing v0.2 APIs', () => {
  assert.equal(typeof normalizeConversationMessage, 'function');
  assert.equal(typeof createConversationExportDocument, 'function');
  assert.equal(typeof getConversationMessageIdentity, 'function');
  assert.equal(typeof captureConversationMessages, 'function');
  assert.equal(typeof discoverAndCaptureConversation, 'function');
  assert.equal(typeof enterConversationExport, 'function');
  assert.equal(typeof cancelConversationExport, 'function');
  assert.equal(typeof createLoadedMessagesExportDocument, 'function');
  assert.equal(typeof renderLoadedMessagesMarkdown, 'function');
  assert.equal(typeof downloadLoadedMessagesExport, 'function');
  assert.equal(typeof selectAllLoadedMessages, 'function');
  assert.equal(typeof createSelectionExportDocument, 'function');
  assert.equal(typeof exportSelectedMessages, 'function');
});
