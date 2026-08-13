// ==UserScript==
// @name         ChatGPT Full Exporter v0.3
// @namespace    local.chatgpt-full-exporter
// @version      0.3.19
// @description  Export one Assistant reply, selected messages, following content, or a complete conversation as Markdown and JSON.
// @match        https://chatgpt.com/*
// @grant        GM_download
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

(function attachExporter(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.ChatGPTFullExporter = api;
    api.installUserscript();
  }
})(typeof globalThis === 'object' ? globalThis : this, function createExporter(root) {
  'use strict';

  const ALLOWED_SEMANTIC_TYPES = new Set([
    'tool_call',
    'tool_result',
    'host_status',
    'sources',
    'code_execution',
    'unknown',
  ]);

  const DEFAULT_WAIT_OPTIONS = {
    stableWindow: 350,
    maxWait: 4000,
    pollInterval: 50,
  };
  const DEFAULT_MESSAGE_CAPTURE_MAX_WAIT = 15000;

  const DEFAULT_CONVERSATION_SCAN_OPTIONS = {
    maxPasses: 1000,
    maxWait: 180000,
    hardMaxWait: 900000,
    stableMaxWait: DEFAULT_WAIT_OPTIONS.maxWait,
    stableBoundaryPasses: 2,
    stallPasses: 3,
  };

  const TOOLBAR_VERSION = '0.3.19';
  const EXPORT_JSON_SETTING_KEY = 'chatgpt-full-exporter.export-json';
  const DEFAULT_EXPORT_JSON = true;
  const RESTORE_PAGE_AFTER_FOLLOWING_EXPORT_SETTING_KEY =
    'chatgpt-full-exporter.restore-page-after-following-export';
  const DEFAULT_RESTORE_PAGE_AFTER_FOLLOWING_EXPORT = true;

  const batchStates = new WeakMap();

  function readExportJsonPreference() {
    const getter = root && root.GM_getValue;
    if (typeof getter !== 'function') return DEFAULT_EXPORT_JSON;
    try {
      const value = getter(EXPORT_JSON_SETTING_KEY, DEFAULT_EXPORT_JSON);
      return typeof value === 'boolean' ? value : DEFAULT_EXPORT_JSON;
    } catch (error) {
      if (root.console && typeof root.console.warn === 'function') {
        root.console.warn('ChatGPT Full Exporter could not read the JSON export setting.', error);
      }
      return DEFAULT_EXPORT_JSON;
    }
  }

  function writeExportJsonPreference(value) {
    const setter = root && root.GM_setValue;
    if (typeof setter !== 'function') return;
    try {
      const result = setter(EXPORT_JSON_SETTING_KEY, value === true);
      if (result && typeof result.catch === 'function') {
        result.catch((error) => {
          if (root.console && typeof root.console.warn === 'function') {
            root.console.warn('ChatGPT Full Exporter could not save the JSON export setting.', error);
          }
        });
      }
    } catch (error) {
      if (root.console && typeof root.console.warn === 'function') {
        root.console.warn('ChatGPT Full Exporter could not save the JSON export setting.', error);
      }
    }
  }

  function readRestorePageAfterFollowingExportPreference() {
    const getter = root && root.GM_getValue;
    if (typeof getter !== 'function') return DEFAULT_RESTORE_PAGE_AFTER_FOLLOWING_EXPORT;
    try {
      const value = getter(
        RESTORE_PAGE_AFTER_FOLLOWING_EXPORT_SETTING_KEY,
        DEFAULT_RESTORE_PAGE_AFTER_FOLLOWING_EXPORT,
      );
      return typeof value === 'boolean' ? value : DEFAULT_RESTORE_PAGE_AFTER_FOLLOWING_EXPORT;
    } catch (error) {
      if (root.console && typeof root.console.warn === 'function') {
        root.console.warn('ChatGPT Full Exporter could not read the page restoration setting.', error);
      }
      return DEFAULT_RESTORE_PAGE_AFTER_FOLLOWING_EXPORT;
    }
  }

  function writeRestorePageAfterFollowingExportPreference(value) {
    const setter = root && root.GM_setValue;
    if (typeof setter !== 'function') return;
    try {
      const result = setter(
        RESTORE_PAGE_AFTER_FOLLOWING_EXPORT_SETTING_KEY,
        value === true,
      );
      if (result && typeof result.catch === 'function') {
        result.catch((error) => {
          if (root.console && typeof root.console.warn === 'function') {
            root.console.warn('ChatGPT Full Exporter could not save the page restoration setting.', error);
          }
        });
      }
    } catch (error) {
      if (root.console && typeof root.console.warn === 'function') {
        root.console.warn('ChatGPT Full Exporter could not save the page restoration setting.', error);
      }
    }
  }

  function getStateExportJson(state) {
    return !state || state.exportJson !== false;
  }

  function getDocumentExportJson(documentObject) {
    const documentValue = resolveDocument(documentObject) || documentObject || (root && root.document);
    const state = documentValue && batchStates.get(documentValue);
    return state ? getStateExportJson(state) : readExportJsonPreference();
  }

  class ExporterError extends Error {
    constructor(code, message) {
      super(message);
      this.name = 'ExporterError';
      this.code = code;
    }
  }

  function cleanText(value) {
    return String(value == null ? '' : value)
      .replace(/\u00a0/g, ' ')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function cleanInlineText(value) {
    return String(value == null ? '' : value)
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t\n]+/g, ' ')
      .trim();
  }

  function getDocument(element) {
    return (element && element.ownerDocument) || (root && root.document) || null;
  }

  function resolveDocument(value) {
    if (value && typeof value.createElement === 'function' && value.body) return value;
    return getDocument(value);
  }

  function queryAll(element, selector) {
    if (!element || typeof element.querySelectorAll !== 'function') return [];
    return Array.from(element.querySelectorAll(selector));
  }

  function getAttribute(element, name) {
    return element && typeof element.getAttribute === 'function'
      ? element.getAttribute(name)
      : null;
  }

  function getVisibleText(element) {
    if (!element) return '';
    if (typeof element.innerText === 'string') return cleanText(element.innerText);
    return cleanText(element.textContent || '');
  }

  function getAccessibleName(element) {
    if (!element) return '';
    return cleanText(
      getAttribute(element, 'aria-label') ||
      (typeof element.innerText === 'string' ? element.innerText : '') ||
      element.textContent ||
      '',
    );
  }

  function isHidden(element) {
    if (!element) return true;
    if (element.hidden || getAttribute(element, 'aria-hidden') === 'true') return true;
    const doc = getDocument(element);
    if (doc && doc.defaultView && typeof doc.defaultView.getComputedStyle === 'function') {
      const style = doc.defaultView.getComputedStyle(element);
      if (style && (style.display === 'none' || style.visibility === 'hidden')) return true;
    }
    return false;
  }

  function isThinkingOrActionLabel(label) {
    return /^(思考|thinking|reasoning|chain[- ]?of[- ]?thought)/i.test(label) ||
      /^(复制|copy|评价(?:回复)?|feedback|分享|share|切换模型|switch model|更多操作|more actions)/i.test(label);
  }

  function shouldSkipExpandableLabel(label) {
    return isThinkingOrActionLabel(cleanText(label));
  }

  function classifySemanticType(label, text) {
    const normalizedLabel = cleanInlineText(label).toLowerCase();
    const normalizedText = cleanInlineText(text).toLowerCase();
    const combined = `${normalizedLabel} ${normalizedText}`;

    if (/工具输出|tool\s*result|tool\s*output/.test(normalizedLabel)) return 'tool_result';
    if (/已调用工具|工具调用|tool\s*call|connector/.test(combined)) return 'tool_call';
    if (/因安全限制未执行|安全限制|host\s*(blocked|status)|blocked by host|未执行/.test(combined)) {
      return 'host_status';
    }
    if (/代码执行|code\s*execution|python|javascript\s*execution/.test(combined)) {
      return 'code_execution';
    }
    if (/来源|引用来源|sources?|citations?/.test(combined)) return 'sources';
    return 'unknown';
  }

  function normalizeState(value) {
    return value === true || value === 'expanded' || value === 'open' ? 'expanded' : 'collapsed';
  }

  function normalizeCaptureStatus(value) {
    return value === 'timeout' || value === 'error' ? value : 'captured';
  }

  function normalizeExpandableSection(input) {
    const source = input || {};
    const sourceOrder = source.order == null ? source.index : source.order;
    const order = Number.isFinite(Number(sourceOrder)) ? Number(sourceOrder) : 0;
    const label = cleanText(source.label || '');
    const contentText = cleanText(source.content_text == null ? source.text || '' : source.content_text);
    const semanticType = ALLOWED_SEMANTIC_TYPES.has(source.semantic_type)
      ? source.semantic_type
      : ALLOWED_SEMANTIC_TYPES.has(source.semanticType)
        ? source.semanticType
        : classifySemanticType(label, contentText);

    return {
      index: order,
      type: 'expandable_section',
      semantic_type: semanticType,
      label,
      content_text: contentText,
      original_state: normalizeState(
        source.original_state == null ? source.originalExpanded : source.original_state,
      ),
      capture_status: normalizeCaptureStatus(source.capture_status || source.captureStatus),
    };
  }

  function dedupeCapturedSections(sections) {
    const unique = [];
    const seenCapturedContent = new Set();
    for (const section of Array.isArray(sections) ? sections : []) {
      const normalized = normalizeExpandableSection(section);
      const hasCapturedContent = normalized.capture_status === 'captured' && Boolean(normalized.content_text);
      const key = `${normalized.semantic_type}\u0000${normalized.label}\u0000${normalized.content_text}`;
      if (hasCapturedContent && seenCapturedContent.has(key)) continue;
      if (hasCapturedContent) seenCapturedContent.add(key);
      unique.push({ ...normalized, index: unique.length });
    }
    return unique;
  }

  function createExportDocument(options) {
    const source = options || {};
    const sections = Array.isArray(source.sections)
      ? source.sections.map(normalizeExpandableSection)
      : [];
    const turnIndex = Number.isFinite(Number(source.turnIndex)) ? Number(source.turnIndex) : 0;
    const document = {
      schema_version: '0.1',
      source: 'chatgpt-web',
      exported_at: source.exportedAt || new Date().toISOString(),
      conversation: {
        url: String(source.url || ''),
        title: cleanText(source.title || ''),
      },
      turn: {
        role: 'assistant',
        turn_index: turnIndex,
        text: cleanText(source.text || ''),
        sections,
      },
    };
    if (source.contentMarkdown != null) {
      document.turn.content_markdown = cleanText(source.contentMarkdown);
    }
    return document;
  }

  function safeMetadata(value) {
    return cleanInlineText(value).replace(/\|/g, '\\|') || '(empty)';
  }

  function appendMessageMarkdown(output, message, index) {
    const role = message && message.role === 'assistant' ? 'assistant' : 'user';
    const heading = role === 'assistant'
      ? `### ${index + 1} · 🤖 GPT 消息`
      : `### ${index + 1} · 👤 用户消息`;
    output.push(
      '---',
      '',
      heading,
      '',
      `> role: \`${role}\``,
      '',
      cleanText(message && (message.content_markdown || message.text) || '') || '_(empty)_',
      '',
    );
    if (role === 'assistant' && Array.isArray(message.sections) && message.sections.length > 0) {
      output.push('#### Expanded Sections', '');
      message.sections.forEach((section, sectionIndex) => {
        output.push(
          `##### Section ${sectionIndex + 1}: ${cleanText(section.label || '') || '(unnamed)'}`,
          '',
          `- semantic_type: ${safeMetadata(section.semantic_type || 'unknown')}`,
          `- original_state: ${safeMetadata(section.original_state || 'collapsed')}`,
          `- capture_status: ${safeMetadata(section.capture_status || 'captured')}`,
          '',
          cleanText(section.content_text || '') || '_(empty)_',
          '',
        );
      });
    }
  }

  function renderMarkdown(document) {
    const data = document || {};
    const conversation = data.conversation || {};
    const turn = data.turn || {};
    const sections = Array.isArray(turn.sections) ? [...turn.sections].sort((a, b) => a.index - b.index) : [];
    const output = [
      '# ChatGPT Turn Export',
      '',
      '## Metadata',
      '',
      `- source: ${safeMetadata(data.source || 'chatgpt-web')}`,
      `- conversation_url: ${safeMetadata(conversation.url)}`,
      `- conversation_title: ${safeMetadata(conversation.title)}`,
      `- exported_at: ${safeMetadata(data.exported_at)}`,
      `- turn_index: ${Number.isFinite(Number(turn.turn_index)) ? turn.turn_index : 0}`,
      '',
      '## GPT Output',
      '',
      cleanText(turn.content_markdown || turn.text || '') || '_(empty)_',
      '',
      '## Expanded Sections',
      '',
    ];

    if (sections.length === 0) {
      output.push('_(none)_');
    } else {
      sections.forEach((section, index) => {
        output.push(
          `### Section ${index + 1}: ${cleanText(section.label || '') || '(unnamed)'}`,
          '',
          `- semantic_type: ${safeMetadata(section.semantic_type || 'unknown')}`,
          `- original_state: ${safeMetadata(section.original_state || 'collapsed')}`,
          `- capture_status: ${safeMetadata(section.capture_status || 'captured')}`,
          '',
          cleanText(section.content_text || '') || '_(empty)_',
          '',
        );
      });
    }
    return `${output.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
  }

  function renderJson(document) {
    return `${JSON.stringify(document || {}, null, 2)}\n`;
  }

  function normalizeSelectionMessage(input) {
    const source = input || {};
    const role = source.role === 'assistant' ? 'assistant' : 'user';
    const message = {
      index: Number.isFinite(Number(source.index)) ? Number(source.index) : 0,
      role,
      text: cleanText(source.text || ''),
      content_markdown: cleanText(
        source.content_markdown == null
          ? source.contentMarkdown || source.text || ''
          : source.content_markdown,
      ),
      capture_status: normalizeCaptureStatus(source.capture_status || source.captureStatus),
    };
    const messageId = cleanText(source.message_id == null ? source.messageId || '' : source.message_id);
    if (messageId) message.message_id = messageId;
    if (role === 'assistant') {
      message.sections = Array.isArray(source.sections)
        ? source.sections.map(normalizeExpandableSection)
        : [];
    }
    return message;
  }

  function createSelectionExportDocument(options) {
    const source = options || {};
    const messages = Array.isArray(source.messages)
      ? source.messages.map(normalizeSelectionMessage).map((message, index) => ({ ...message, index }))
      : [];
    return {
      schema_version: '0.2',
      source: 'chatgpt-web',
      exported_at: source.exportedAt || new Date().toISOString(),
      conversation: {
        url: String(source.url || ''),
        title: cleanText(source.title || ''),
      },
      selection: {
        mode: 'message_selection',
        selected_count: messages.length,
      },
      messages,
    };
  }

  function renderSelectionMarkdown(document) {
    const data = document || {};
    const messages = Array.isArray(data.messages) ? data.messages : [];
    const output = [
      '# ChatGPT Selection Export',
      '',
      '## Metadata',
      '',
      `- source: ${safeMetadata(data.source || 'chatgpt-web')}`,
      `- conversation_url: ${safeMetadata(data.conversation && data.conversation.url)}`,
      `- conversation_title: ${safeMetadata(data.conversation && data.conversation.title)}`,
      `- selected_count: ${messages.length}`,
      '',
      '## Messages',
      '',
    ];
    messages.forEach((message, index) => appendMessageMarkdown(output, message, index));
    return `${output.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
  }

  function normalizeConversationMessage(input) {
    const source = input || {};
    const role = source.role === 'assistant' ? 'assistant' : 'user';
    const message = {
      index: Number.isFinite(Number(source.index)) ? Number(source.index) : 0,
      message_id: cleanText(source.message_id == null ? source.messageId || '' : source.message_id),
      role,
      text: cleanText(source.text || ''),
      content_markdown: cleanText(
        source.content_markdown == null
          ? source.contentMarkdown || source.text || ''
          : source.content_markdown,
      ),
      capture_status: normalizeCaptureStatus(source.capture_status || source.captureStatus),
    };
    if (role === 'assistant') {
      message.sections = Array.isArray(source.sections)
        ? source.sections.map(normalizeExpandableSection)
        : [];
    }
    return message;
  }

  function createConversationExportDocument(options) {
    const source = options || {};
    const messages = Array.isArray(source.messages)
      ? source.messages.map(normalizeConversationMessage).map((message, index) => ({ ...message, index }))
      : [];
    const captureErrorCount = messages.filter((message) => message.capture_status !== 'captured').length;
    return {
      schema_version: '0.3',
      source: 'chatgpt-web',
      exported_at: source.exportedAt || new Date().toISOString(),
      conversation: {
        url: String(source.url || ''),
        title: cleanText(source.title || ''),
      },
      export: {
        mode: 'conversation',
        discovery_status: source.discoveryStatus === 'complete' ? 'complete' : 'incomplete',
        message_count: messages.length,
        capture_error_count: captureErrorCount,
      },
      messages,
    };
  }

  function createFromMessageExportDocument(options) {
    const source = options || {};
    const messages = Array.isArray(source.messages)
      ? source.messages.map(normalizeConversationMessage).map((message, index) => ({ ...message, index }))
      : [];
    const captureErrorCount = messages.filter((message) => message.capture_status !== 'captured').length;
    return {
      schema_version: '0.3',
      source: 'chatgpt-web',
      exported_at: source.exportedAt || new Date().toISOString(),
      conversation: {
        url: String(source.url || ''),
        title: cleanText(source.title || ''),
      },
      export: {
        mode: 'from_message',
        discovery_status: source.discoveryStatus === 'complete' ? 'complete' : 'incomplete',
        selection_scope: 'anchor_and_newer_messages',
        anchor_message_id: cleanText(source.anchorMessageId || ''),
        message_count: messages.length,
        capture_error_count: captureErrorCount,
      },
      messages,
    };
  }

  function renderFromMessageMarkdown(document) {
    return renderConversationMarkdown(document);
  }

  function renderConversationMarkdown(document) {
    const data = document || {};
    const messages = Array.isArray(data.messages) ? data.messages : [];
    const exportData = data.export || {};
    const output = [
      '# ChatGPT Conversation Export',
      '',
      '## Metadata',
      '',
      `- source: ${safeMetadata(data.source || 'chatgpt-web')}`,
      `- conversation_url: ${safeMetadata(data.conversation && data.conversation.url)}`,
      `- conversation_title: ${safeMetadata(data.conversation && data.conversation.title)}`,
      `- mode: ${safeMetadata(exportData.mode || 'conversation')}`,
      `- discovery_status: ${safeMetadata(exportData.discovery_status || 'incomplete')}`,
      ...(exportData.selection_scope
        ? [`- selection_scope: ${safeMetadata(exportData.selection_scope)}`]
        : []),
      `- message_count: ${messages.length}`,
      '',
      '## Messages',
      '',
    ];
    messages.forEach((message, index) => appendMessageMarkdown(output, message, index));
    return `${output.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
  }

  function createLoadedMessagesExportDocument(options) {
    const source = options || {};
    const messages = Array.isArray(source.messages)
      ? source.messages.map(normalizeConversationMessage).map((message, index) => ({ ...message, index }))
      : [];
    const captureErrorCount = messages.filter((message) => message.capture_status !== 'captured').length;
    return {
      schema_version: '0.3',
      source: 'chatgpt-web',
      exported_at: source.exportedAt || new Date().toISOString(),
      conversation: {
        url: String(source.url || ''),
        title: cleanText(source.title || ''),
      },
      export: {
        mode: 'loaded_messages',
        discovery_status: 'loaded',
        selection_scope: 'currently_loaded_messages',
        message_count: messages.length,
        capture_error_count: captureErrorCount,
      },
      messages,
    };
  }

  function renderLoadedMessagesMarkdown(document) {
    return renderConversationMarkdown(document);
  }

  function locateAssistantTurns(rootElement) {
    const rootElementOrDocument = rootElement || (root && root.document);
    if (!rootElementOrDocument) return [];
    const selectors = [
      'section[data-turn="assistant"][data-turn-id]',
      'section[data-turn="assistant"] [data-turn="assistant"][data-turn-id]',
    ];
    const result = [];
    const seen = new Set();
    selectors.forEach((selector) => {
      queryAll(rootElementOrDocument, selector).forEach((element) => {
        if (!seen.has(element)) {
          seen.add(element);
          result.push(element);
        }
      });
    });
    return result;
  }

  function sortDomElements(descriptors) {
    const items = (Array.isArray(descriptors) ? descriptors : []).map((item, index) => ({
      ...item,
      _discoveryOrder: index,
    }));
    items.sort((left, right) => {
      const leftElement = left && left.element;
      const rightElement = right && right.element;
      if (leftElement && rightElement && typeof leftElement.compareDocumentPosition === 'function') {
        const position = leftElement.compareDocumentPosition(rightElement);
        if (position & 4) return -1;
        if (position & 2) return 1;
      }
      return left._discoveryOrder - right._discoveryOrder;
    });
    return items.map(({ _discoveryOrder, ...item }) => item);
  }

  function findMessageNode(element, role) {
    const normalizedRole = role === 'assistant' ? 'assistant' : 'user';
    return queryAll(
      element,
      `[data-message-author-role="${normalizedRole}"][data-message-id]`,
    )[0] ||
      queryAll(element, `[data-message-author-role="${normalizedRole}"]`)[0] ||
      queryAll(element, '[data-message-author-role][data-message-id]')[0] ||
      queryAll(element, '[data-message-author-role]')[0] ||
      element;
  }

  function getMessageRole(messageElement, fallbackRole) {
    const role = getAttribute(messageElement, 'data-message-author-role');
    return role === 'user' || role === 'assistant' ? role : fallbackRole;
  }

  function findContainingTurn(messageElement) {
    if (!messageElement) return null;
    if (typeof messageElement.closest === 'function') {
      return messageElement.closest('[data-turn][data-turn-id]') || messageElement;
    }
    let current = messageElement.parentElement;
    while (current) {
      const role = getAttribute(current, 'data-turn');
      if ((role === 'user' || role === 'assistant') && getAttribute(current, 'data-turn-id')) {
        return current;
      }
      current = current.parentElement;
    }
    return messageElement;
  }

  function createSelectionKey(element, role, messageElement) {
    const stableId = getAttribute(messageElement, 'data-message-id') ||
      getAttribute(element, 'data-turn-id') ||
      getAttribute(element, 'data-testid');
    return stableId ? `${role}:${stableId}` : element;
  }

  function getSelectionKey(descriptor) {
    return descriptor && descriptor.selectionKey != null
      ? descriptor.selectionKey
      : descriptor && descriptor.element;
  }

  function getOrderHint(element) {
    const testId = getAttribute(element, 'data-testid') || '';
    const match = testId.match(/conversation-turn-(\d+)/);
    return match ? Number(match[1]) : null;
  }

  function getConversationMessageIdentity(descriptor) {
    const role = descriptor && descriptor.role === 'assistant' ? 'assistant' : 'user';
    const element = descriptor && descriptor.element;
    const messageElement = descriptor && (descriptor.messageElement || element);
    const messageId = getAttribute(messageElement, 'data-message-id');
    const turnId = getAttribute(element, 'data-turn-id') || getAttribute(messageElement, 'data-turn-id');
    if (messageId) return { key: `${role}:message:${messageId}`, messageId, stable: true, source: 'message' };
    if (turnId) return { key: `${role}:turn:${turnId}`, messageId: turnId, stable: true, source: 'turn' };
    return { key: null, messageId: '', stable: false, source: 'none' };
  }

  function locateConversationMessages(rootElement) {
    const rootElementOrDocument = rootElement || (root && root.document);
    if (!rootElementOrDocument) return [];
    const turnSelectors = [
      'section[data-turn="user"][data-turn-id]',
      'section[data-turn="assistant"][data-turn-id]',
      'section[data-turn="user"] [data-turn="user"][data-turn-id]',
      'section[data-turn="assistant"] [data-turn="assistant"][data-turn-id]',
    ];
    const messageSelectors = [
      '[data-message-author-role="user"][data-message-id]',
      '[data-message-author-role="assistant"][data-message-id]',
    ];
    const seenMessageElements = new Set();
    const seenIdentityKeys = new Set();
    const descriptors = [];
    const addDescriptor = (element, fallbackRole, explicitMessageElement) => {
      if (!element) return;
      const messageElement = explicitMessageElement || findMessageNode(element, fallbackRole);
      const role = getMessageRole(messageElement, fallbackRole);
      if (seenMessageElements.has(messageElement)) return;
      const identity = getConversationMessageIdentity({ element, role, messageElement });
      if (identity.key && seenIdentityKeys.has(identity.key)) return;
      seenMessageElements.add(messageElement);
      if (identity.key) seenIdentityKeys.add(identity.key);
      descriptors.push({
          element,
        controlElement: element,
          role,
        messageElement,
        selectionKey: createSelectionKey(element, role, messageElement),
        conversationKey: identity.key,
        messageId: identity.messageId,
        identityStable: identity.stable,
        identitySource: identity.source,
        orderHint: getOrderHint(element),
      });
    };
    messageSelectors.forEach((selector) => {
      const fallbackRole = selector.includes('"assistant"') ? 'assistant' : 'user';
      queryAll(rootElementOrDocument, selector).forEach((messageElement) => {
        addDescriptor(findContainingTurn(messageElement), fallbackRole, messageElement);
      });
    });
    turnSelectors.forEach((selector) => {
      queryAll(rootElementOrDocument, selector).forEach((element) => {
        const fallbackRole = getAttribute(element, 'data-turn');
        if (fallbackRole !== 'user' && fallbackRole !== 'assistant') return;
        addDescriptor(element, fallbackRole);
      });
    });
    return sortDomElements(descriptors);
  }

  function collectSelectedMessages(descriptors, selectedElements) {
    const selected = selectedElements instanceof Set ? selectedElements : new Set();
    return (Array.isArray(descriptors) ? descriptors : [])
      .filter((descriptor) => selected.has(descriptor.element) || selected.has(getSelectionKey(descriptor)));
  }

  function locateTargetTurn(element) {
    if (!element) return null;
    if (typeof element.closest === 'function') {
      return element.closest('section[data-turn="assistant"][data-turn-id]') ||
        element.closest('[data-turn="assistant"][data-turn-id]');
    }
    let current = element;
    while (current) {
      if (
        getAttribute(current, 'data-turn') === 'assistant' &&
        getAttribute(current, 'data-turn-id')
      ) return current;
      current = current.parentElement;
    }
    return null;
  }

  function getTurnIndex(turnElement) {
    const testId = getAttribute(turnElement, 'data-testid') || '';
    const match = testId.match(/conversation-turn-(\d+)/);
    if (match) return Number(match[1]);
    const doc = getDocument(turnElement);
    const turns = locateAssistantTurns(doc);
    const index = turns.indexOf(turnElement);
    return index >= 0 ? index : 0;
  }

  function findAssistantMessageNode(turnElement) {
    return findMessageNode(turnElement, 'assistant');
  }

  function isToolTrigger(element) {
    const label = getAccessibleName(element);
    return /已调用工具|called tools|tool calls?/i.test(label);
  }

  function isNestedToolIcon(element) {
    const label = getAccessibleName(element);
    if (!/打开工具调用列表|open tool call list/i.test(label)) return false;
    let ancestor = element.parentElement;
    for (let i = 0; ancestor && i < 3; i += 1, ancestor = ancestor.parentElement) {
      if (isToolTrigger(ancestor)) return true;
    }
    return false;
  }

  function isFileReferenceControl(element) {
    if (!element || isToolTrigger(element)) return false;
    const popup = getAttribute(element, 'aria-haspopup');
    const testId = getAttribute(element, 'data-testid') || '';
    const label = getAccessibleName(element);
    if (popup && /^(?:dialog|menu|listbox|tree|grid|true)$/i.test(String(popup))) return true;
    if (/(?:file|attachment|citation|reference|source)/i.test(testId)) return true;
    return /\.(?:md|txt|pdf|docx?|xlsx?|csv|json|png|jpe?g|gif|webp)$/i.test(label) &&
      getAttribute(element, 'aria-expanded') != null;
  }

  function looksLikeVisibleToolContent(containerText, triggerText) {
    const container = cleanText(containerText);
    const trigger = cleanText(triggerText);
    const extra = trigger && container.startsWith(trigger)
      ? container.slice(trigger.length).trim()
      : container;
    if (!extra) return false;
    return /api_tool|tool\b|工具输入|工具输出|请求|响应|request|response|open default workspace|已隐藏.*工具调用|因安全限制未执行/i.test(extra);
  }

  function findInlineToolContainer(triggerElement) {
    if (!triggerElement) return null;
    const triggerText = getVisibleText(triggerElement);
    const turnRoot = typeof triggerElement.closest === 'function'
      ? triggerElement.closest('[data-turn]')
      : null;
    let current = triggerElement.parentElement;
    for (let depth = 0; current && depth < 6; depth += 1, current = current.parentElement) {
      if (turnRoot && current === turnRoot) break;
      if (isHidden(current)) continue;
      const siblingTriggers = queryAll(current, 'button').filter((candidate) =>
        candidate !== triggerElement && isToolTrigger(candidate),
      );
      if (siblingTriggers.length > 0) continue;
      const text = getVisibleText(current);
      if (looksLikeVisibleToolContent(text, triggerText)) return current;
    }
    return null;
  }

  function sortExpandableSections(descriptors) {
    const items = Array.isArray(descriptors) ? [...descriptors] : [];
    items.sort((left, right) => {
      const leftElement = left && left.element;
      const rightElement = right && right.element;
      if (leftElement && rightElement && typeof leftElement.compareDocumentPosition === 'function') {
        const position = leftElement.compareDocumentPosition(rightElement);
        if (position & 4) return -1;
        if (position & 2) return 1;
      }
      return Number(left && left.order || 0) - Number(right && right.order || 0);
    });
    return items.map((item, index) => ({ ...item, order: index }));
  }

  function readExpandableState(descriptor) {
    const element = descriptor && descriptor.element;
    if (!element) return false;
    if (descriptor.kind === 'details' || getAttribute(element, 'open') != null) {
      return Boolean(element.open);
    }
    if (descriptor.kind === 'tool_call') {
      if (descriptor.inlineContainer || findInlineToolContainer(element)) return true;
      const nested = queryAll(element, 'button[aria-label="打开工具调用列表"], button[aria-label="Open tool call list"]')[0];
      return getAttribute(nested || element, 'data-state') === 'open';
    }
    return getAttribute(element, 'aria-expanded') === 'true';
  }

  function discoverExpandableSections(turnElement) {
    if (!turnElement) return [];
    const descriptors = [];
    const seen = new Set();
    const add = (element, kind, labelOverride) => {
      if (!element || seen.has(element) || isHidden(element)) return;
      const label = cleanText(labelOverride || getAccessibleName(element));
      if (!label || shouldSkipExpandableLabel(label)) return;
      const inlineContainer = kind === 'tool_call' ? findInlineToolContainer(element) : null;
      seen.add(element);
      descriptors.push({
        element,
        originalExpanded: readExpandableState({ element, kind, inlineContainer }),
        label,
        order: descriptors.length,
        kind,
        inlineContainer,
      });
    };

    queryAll(turnElement, 'details').forEach((element) => {
      const summary = queryAll(element, 'summary')[0];
      add(element, 'details', getVisibleText(summary || element));
    });

    queryAll(turnElement, '[aria-expanded]').forEach((element) => {
      if (isNestedToolIcon(element)) return;
      if (isFileReferenceControl(element)) return;
      add(element, 'aria', getAccessibleName(element));
    });

    queryAll(turnElement, 'button').forEach((element) => {
      if (getAttribute(element, 'data-full-exporter-button') === '1') return;
      if (isNestedToolIcon(element)) return;
      if (isToolTrigger(element)) add(element, 'tool_call', getAccessibleName(element));
    });

    return sortExpandableSections(descriptors);
  }

  function createCancellationError() {
    return new ExporterError('CONVERSATION_CANCELLED', 'Conversation export cancelled.');
  }

  function isCaptureCancelled(options) {
    return Boolean(options && typeof options.isCancelled === 'function' && options.isCancelled());
  }

  function getCaptureRemaining(options, fallback) {
    const deadline = Number(options && options.captureDeadline);
    if (!Number.isFinite(deadline)) return fallback;
    return Math.max(0, Math.min(fallback, deadline - Date.now()));
  }

  function getMessageCaptureDeadline(options) {
    const configured = Number(options && options.captureMaxWait);
    const budget = Number.isFinite(configured) && configured > 0
      ? configured
      : DEFAULT_MESSAGE_CAPTURE_MAX_WAIT;
    const supplied = Number(options && options.captureDeadline);
    return Number.isFinite(supplied) ? supplied : Date.now() + budget;
  }

  function throwIfCaptureCancelled(options) {
    if (isCaptureCancelled(options)) throw createCancellationError();
  }

  function waitForCondition(predicate, options) {
    const settings = { ...DEFAULT_WAIT_OPTIONS, ...(options || {}) };
    return new Promise((resolve, reject) => {
      const started = Date.now();
      let settled = false;
      let timer = null;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
      };
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve(value);
      };
      const check = () => {
        if (settled) return;
        if (isCaptureCancelled(settings)) {
          finish(createCancellationError());
          return;
        }
        let result = null;
        try {
          result = predicate();
        } catch (_error) {
          result = null;
        }
        if (result) {
          finish(null, result);
          return;
        }
        const elapsed = Date.now() - started;
        const remaining = getCaptureRemaining(settings, settings.maxWait - elapsed);
        if (remaining <= 0) {
          finish(null, null);
          return;
        }
        timer = setTimeout(check, Math.min(settings.pollInterval, remaining));
      };
      check();
    });
  }

  function waitForStableDom(target, options) {
    const settings = { ...DEFAULT_WAIT_OPTIONS, ...(options || {}) };
    if (!target || typeof MutationObserver !== 'function') {
      const started = Date.now();
      return waitForCondition(
        () => Date.now() - started >= settings.stableWindow,
        settings,
      );
    }
    return new Promise((resolve, reject) => {
      let finished = false;
      let stableTimer = null;
      let cancelTimer = null;
      let maxTimer = null;
      const cleanup = () => {
        if (stableTimer) clearTimeout(stableTimer);
        if (cancelTimer) clearTimeout(cancelTimer);
        if (maxTimer) clearTimeout(maxTimer);
        observer.disconnect();
      };
      const observer = new MutationObserver(() => {
        if (stableTimer) clearTimeout(stableTimer);
        const remaining = getCaptureRemaining(settings, settings.stableWindow);
        stableTimer = setTimeout(finish, Math.min(settings.stableWindow, remaining));
      });
      const finish = (error) => {
        if (finished) return;
        finished = true;
        cleanup();
        if (error) reject(error);
        else resolve();
      };
      const checkCancellation = () => {
        if (finished) return;
        if (isCaptureCancelled(settings)) {
          finish(createCancellationError());
          return;
        }
        const remaining = getCaptureRemaining(settings, settings.maxWait);
        if (remaining <= 0) return;
        cancelTimer = setTimeout(checkCancellation, Math.min(settings.pollInterval, remaining));
      };
      maxTimer = setTimeout(finish, getCaptureRemaining(settings, settings.maxWait));
      observer.observe(target, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      stableTimer = setTimeout(
        finish,
        Math.min(settings.stableWindow, getCaptureRemaining(settings, settings.stableWindow)),
      );
      checkCancellation();
    });
  }

  function waitForBrowserPaint(documentObject) {
    const view = documentObject && documentObject.defaultView;
    if (view && typeof view.requestAnimationFrame === 'function') {
      return new Promise((resolve) => view.requestAnimationFrame(resolve));
    }
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  function isDocumentHidden(documentObject) {
    return Boolean(documentObject && (
      documentObject.hidden === true ||
      documentObject.visibilityState === 'hidden'
    ));
  }

  function waitForDocumentVisible(documentObject, isCancelled, onVisibilityChange) {
    const doc = documentObject || resolveDocument(documentObject) || (root && root.document);
    if (!isDocumentHidden(doc)) return Promise.resolve(true);
    if (typeof onVisibilityChange === 'function') onVisibilityChange(false);
    if (!doc || typeof doc.addEventListener !== 'function') return Promise.resolve(true);

    return new Promise((resolve) => {
      let settled = false;
      let pollTimer = null;
      const cleanup = () => {
        if (typeof doc.removeEventListener === 'function') {
          doc.removeEventListener('visibilitychange', handleVisibility);
        }
        if (pollTimer) clearTimeout(pollTimer);
      };
      const finish = (visible) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (visible && typeof onVisibilityChange === 'function') onVisibilityChange(true);
        resolve(visible);
      };
      const handleVisibility = () => {
        if (typeof isCancelled === 'function' && isCancelled()) {
          finish(false);
          return;
        }
        if (!isDocumentHidden(doc)) finish(true);
      };
      const poll = () => {
        handleVisibility();
        if (!settled) pollTimer = setTimeout(poll, 500);
      };
      doc.addEventListener('visibilitychange', handleVisibility);
      poll();
    });
  }

  function createActiveClock(documentObject, timeSource) {
    const doc = documentObject || resolveDocument(documentObject) || (root && root.document);
    const readNow = typeof timeSource === 'function' ? timeSource : Date.now;
    let lastWallTime = readNow();
    let wasHidden = isDocumentHidden(doc);
    let elapsed = 0;
    const sync = () => {
      const wallTime = readNow();
      const hidden = isDocumentHidden(doc);
      if (!wasHidden) elapsed += Math.max(0, wallTime - lastWallTime);
      lastWallTime = wallTime;
      wasHidden = hidden;
      return elapsed;
    };
    const onVisibilityChange = () => sync();
    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', onVisibilityChange);
    }
    return {
      now: sync,
      stop() {
        if (doc && typeof doc.removeEventListener === 'function') {
          doc.removeEventListener('visibilitychange', onVisibilityChange);
        }
      },
    };
  }

  function clickElement(element) {
    if (!element) return false;
    if (typeof element.click === 'function') {
      element.click();
      return true;
    }
    return false;
  }

  function findToolPanel(doc) {
    if (!doc) return null;
    const downloadButton = queryAll(doc, 'button[aria-label="Download tool call data"]')[0];
    if (!downloadButton) return null;
    let current = downloadButton;
    while (current) {
      const text = getVisibleText(current);
      const hasClose = queryAll(current, '[data-testid="close-button"]').length > 0;
      const hasInput = /工具输入|tool input/i.test(text);
      const hasOutput = /工具输出|tool output/i.test(text);
      if (hasClose && hasInput && hasOutput) return current;
      current = current.parentElement;
    }
    return downloadButton.parentElement || downloadButton;
  }

  function readControlledContent(element) {
    const doc = getDocument(element);
    const controlledId = getAttribute(element, 'aria-controls');
    if (doc && controlledId && typeof doc.getElementById === 'function') {
      const controlled = doc.getElementById(controlledId);
      if (controlled) return getVisibleText(controlled);
    }
    if (element.tagName && element.tagName.toLowerCase() === 'details') {
      const clone = typeof element.cloneNode === 'function' ? element.cloneNode(true) : null;
      if (clone) {
        queryAll(clone, 'summary').forEach((summary) => summary.remove());
        return getVisibleText(clone);
      }
    }
    return getVisibleText(element.parentElement || element);
  }

  function readNestedExpandableState(descriptor) {
    const element = descriptor && descriptor.element;
    if (!element) return false;
    if (descriptor.kind === 'opaque') return descriptor.expanded === true;
    if (descriptor.kind === 'details') return Boolean(element.open);
    const dataState = getAttribute(element, 'data-state');
    if (descriptor.kind === 'data_state' || dataState != null) {
      return dataState === 'open' || dataState === 'expanded';
    }
    return getAttribute(element, 'aria-expanded') === 'true';
  }

  function shouldSkipNestedControl(element) {
    if (!element) return true;
    if (getAttribute(element, 'data-full-exporter-button') === '1') return true;
    if (isNestedToolIcon(element) || isToolTrigger(element)) return true;
    const label = getAccessibleName(element);
    return /^(复制|copy|下载|download|关闭|close)$/i.test(label);
  }

  function looksLikeCollapsedObjectSummary(label) {
    return /Array\(\d+\)|\{\s*(?:\.\.\.|…)+\s*\}|\[\s*(?:\.\.\.|…)+\s*\]/i.test(cleanText(label));
  }

  function isKeyboardActionElement(element) {
    const tagName = String(element && element.tagName || '').toLowerCase();
    const role = getAttribute(element, 'role');
    const tabIndex = getAttribute(element, 'tabindex');
    return tagName === 'button' || role === 'button' || (tabIndex != null && tabIndex !== '-1');
  }

  function discoverNestedExpandableControls(container) {
    if (!container) return [];
    const descriptors = [];
    const seen = new Set();
    const add = (element, kind) => {
      if (!element || seen.has(element) || isHidden(element) || shouldSkipNestedControl(element)) return;
      if (kind === 'opaque' && !looksLikeCollapsedObjectSummary(getAccessibleName(element))) return;
      if (kind !== 'details' && kind !== 'opaque' &&
        getAttribute(element, 'aria-expanded') == null &&
        getAttribute(element, 'data-state') == null) return;
      seen.add(element);
      descriptors.push({
        element,
        kind,
        originalExpanded: readNestedExpandableState({ element, kind }),
        expanded: kind === 'opaque' ? false : undefined,
      });
    };

    queryAll(container, 'details').forEach((element) => add(element, 'details'));
    queryAll(container, '[aria-expanded]').forEach((element) => add(element, 'aria'));
    queryAll(
      container,
      '[data-state="open"], [data-state="closed"], [data-state="expanded"], [data-state="collapsed"]',
    ).forEach((element) => add(element, 'data_state'));
    queryAll(container, 'button, [role="button"], [tabindex]').forEach((element) => {
      if (getAttribute(element, 'aria-expanded') != null || getAttribute(element, 'data-state') != null) return;
      if (!isKeyboardActionElement(element)) return;
      add(element, 'opaque');
    });
    return descriptors;
  }

  async function setNestedExpandableState(descriptor, expanded, container, options) {
    const settings = { ...DEFAULT_WAIT_OPTIONS, ...(options || {}) };
    throwIfCaptureCancelled(settings);
    if (readNestedExpandableState(descriptor) === expanded) return true;
    const element = descriptor && descriptor.element;
    const clickTarget = descriptor.kind === 'details'
      ? queryAll(element, 'summary')[0] || element
      : element;
    if (descriptor.kind === 'opaque') {
      const before = getVisibleText(container || element.parentElement || element);
      clickElement(clickTarget);
      await waitForStableDom(container || element, settings);
      const after = getVisibleText(container || element.parentElement || element);
      if (before === after) return false;
      descriptor.expanded = expanded;
      return true;
    }
    clickElement(clickTarget);
    const changed = await waitForCondition(
      () => readNestedExpandableState(descriptor) === expanded,
      settings,
    );
    if (!changed) return false;
    await waitForStableDom(container || element, settings);
    return readNestedExpandableState(descriptor) === expanded;
  }

  async function expandNestedContent(container, options) {
    const settings = { ...DEFAULT_WAIT_OPTIONS, ...(options || {}) };
    const changed = [];
    const seen = new Set();
    const maxPasses = 100;
    for (let pass = 0; pass < maxPasses; pass += 1) {
      throwIfCaptureCancelled(settings);
      if (getCaptureRemaining(settings, Number.POSITIVE_INFINITY) <= 0) {
        throw new ExporterError('EXPAND_TIMEOUT', 'Nested tool content exceeded the capture time budget.');
      }
      const descriptors = discoverNestedExpandableControls(container);
      let discoveredNewControl = false;
      for (const descriptor of descriptors) {
        throwIfCaptureCancelled(settings);
        if (getCaptureRemaining(settings, Number.POSITIVE_INFINITY) <= 0) {
          throw new ExporterError('EXPAND_TIMEOUT', 'Nested tool content exceeded the capture time budget.');
        }
        if (seen.has(descriptor.element)) continue;
        seen.add(descriptor.element);
        discoveredNewControl = true;
        if (descriptor.originalExpanded) continue;
        changed.push(descriptor);
        await setNestedExpandableState(descriptor, true, container, settings);
      }
      if (!discoveredNewControl) break;
    }
    return changed;
  }

  async function restoreNestedContent(changed, options) {
    const descriptors = Array.isArray(changed) ? [...changed].reverse() : [];
    const cleanupOptions = options
      ? { ...options, isCancelled: null, captureDeadline: null }
      : options;
    for (const descriptor of descriptors) {
      await setNestedExpandableState(descriptor, false, descriptor.element, cleanupOptions);
    }
  }

  function closeToolPanel(panel) {
    const closeButton = queryAll(panel, '[data-testid="close-button"]')[0];
    if (closeButton) clickElement(closeButton);
  }

  async function captureExpandableSection(descriptor, options) {
    const settings = { ...DEFAULT_WAIT_OPTIONS, ...(options || {}) };
    const doc = getDocument(descriptor.element);
    const inlineAtStart = descriptor.kind === 'tool_call'
      ? (descriptor.inlineContainer || findInlineToolContainer(descriptor.element))
      : null;
    const originalExpanded = descriptor.kind === 'tool_call'
      ? Boolean(descriptor.originalExpanded || inlineAtStart)
      : Boolean(descriptor.originalExpanded);
    let contentText = '';
    let captureStatus = 'captured';
    let panel = null;
    let contentRoot = null;
    let nestedState = [];
    let cancellationError = null;
    try {
      if (descriptor.kind === 'tool_call') {
        if (originalExpanded && inlineAtStart) {
          contentRoot = inlineAtStart;
          await waitForStableDom(inlineAtStart, settings);
          nestedState = await expandNestedContent(contentRoot, settings);
          contentText = getVisibleText(inlineAtStart);
        } else {
          if (!originalExpanded) clickElement(descriptor.element);
          const mounted = await waitForCondition(() => {
            const nextPanel = findToolPanel(doc);
            if (nextPanel) return { type: 'panel', element: nextPanel };
            const nextInline = findInlineToolContainer(descriptor.element);
            if (nextInline) return { type: 'inline', element: nextInline };
            return null;
          }, settings);
          if (!mounted) throw new ExporterError('EXPAND_TIMEOUT', 'Tool content did not mount in time.');
          if (mounted.type === 'panel') {
            panel = mounted.element;
            contentRoot = panel;
            await waitForStableDom(panel, settings);
            nestedState = await expandNestedContent(contentRoot, settings);
            contentText = getVisibleText(panel);
          } else {
            contentRoot = mounted.element;
            await waitForStableDom(mounted.element, settings);
            nestedState = await expandNestedContent(contentRoot, settings);
            contentText = getVisibleText(mounted.element);
          }
        }
      } else {
        if (!originalExpanded) clickElement(descriptor.element);
        await waitForStableDom(descriptor.element.closest ? descriptor.element.closest('[data-turn]') : descriptor.element, settings);
        contentText = readControlledContent(descriptor.element);
      }
    } catch (error) {
      if (error && error.code === 'CONVERSATION_CANCELLED') {
        cancellationError = error;
      } else {
        captureStatus = error && error.code === 'EXPAND_TIMEOUT' ? 'timeout' : 'error';
      }
      contentText = '';
    } finally {
      const cleanupSettings = { ...settings, isCancelled: null, captureDeadline: null };
      try {
        if (contentRoot && nestedState.length > 0) {
          await restoreNestedContent(nestedState, cleanupSettings);
        }
      } finally {
        if (panel && !originalExpanded) {
          closeToolPanel(panel);
          await waitForCondition(() => !findToolPanel(doc), cleanupSettings);
        } else if (!originalExpanded) {
          const currentInline = descriptor.kind === 'tool_call'
            ? findInlineToolContainer(descriptor.element)
            : null;
          const currentExpanded = descriptor.kind === 'tool_call'
            ? readExpandableState({ ...descriptor, inlineContainer: currentInline })
            : readExpandableState(descriptor);
          if (currentExpanded !== originalExpanded) {
            clickElement(descriptor.element);
            if (descriptor.kind === 'tool_call') {
              await waitForCondition(() => !findInlineToolContainer(descriptor.element), cleanupSettings);
            }
            await waitForStableDom(
              descriptor.element.closest ? descriptor.element.closest('[data-turn]') : descriptor.element,
              cleanupSettings,
            );
          }
        }
      }
    }

    if (cancellationError) throw cancellationError;

    return normalizeExpandableSection({
      label: descriptor.label,
      text: contentText,
      originalExpanded,
      order: descriptor.order,
      semanticType: classifySemanticType(descriptor.label, contentText),
      captureStatus,
    });
  }

  function domNodeToMarkdown(node, context) {
    if (!node) return '';
    if (node.nodeType === 3) return context && context.pre ? node.nodeValue || '' : cleanInlineText(node.nodeValue || '');
    if (node.nodeType !== 1) return '';
    const tag = String(node.tagName || '').toLowerCase();
    if (['button', 'script', 'style', 'noscript', 'textarea', 'input', 'select'].includes(tag)) return '';
    if (getAttribute(node, 'aria-hidden') === 'true' || node.hidden) return '';
    if (tag === 'br') return '\n';
    if (tag === 'pre') return `\n\n\`\`\`\n${String(node.textContent || '').replace(/^\n+|\n+$/g, '')}\n\`\`\`\n\n`;
    if (tag === 'code') return `\`${cleanInlineText(node.textContent || '')}\``;
    if (tag === 'a') {
      const label = cleanText(Array.from(node.childNodes || []).map((child) => domNodeToMarkdown(child, context)).join(''));
      const href = getAttribute(node, 'href');
      return href ? `[${label || href}](${href})` : label;
    }
    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1));
      return `\n\n${'#'.repeat(level)} ${cleanInlineText(node.textContent || '')}\n\n`;
    }
    if (tag === 'blockquote') {
      const value = cleanText(Array.from(node.childNodes || []).map((child) => domNodeToMarkdown(child, context)).join(''));
      return `\n\n${value.split('\n').map((line) => `> ${line}`).join('\n')}\n\n`;
    }
    if (tag === 'table') return `\n\n${tableToMarkdown(node)}\n\n`;
    if (tag === 'strong' || tag === 'b') return `**${cleanInlineText(node.textContent || '')}**`;
    if (tag === 'em' || tag === 'i') return `*${cleanInlineText(node.textContent || '')}*`;
    if (tag === 'li') return cleanText(Array.from(node.childNodes || []).map((child) => domNodeToMarkdown(child, context)).join(''));

    const childText = Array.from(node.childNodes || [])
      .map((child) => domNodeToMarkdown(child, context))
      .join('');
    if (['p', 'div', 'section', 'article', 'header', 'footer'].includes(tag)) return `\n\n${childText}\n\n`;
    if (tag === 'ul' || tag === 'ol') {
      const items = queryAll(node, ':scope > li');
      const ordered = tag === 'ol';
      return `\n\n${items.map((item, index) => `${ordered ? `${index + 1}.` : '-'} ${domNodeToMarkdown(item, context)}`).join('\n')}\n\n`;
    }
    return childText;
  }

  function tableToMarkdown(table) {
    const rows = queryAll(table, 'tr').map((row) =>
      queryAll(row, 'th, td').map((cell) => cleanInlineText(cell.textContent || '')),
    ).filter((row) => row.length > 0);
    if (rows.length === 0) return '';
    const width = Math.max(...rows.map((row) => row.length));
    const padded = rows.map((row) => [...row, ...Array(Math.max(0, width - row.length)).fill('')]);
    const header = `| ${padded[0].join(' | ')} |`;
    const divider = `| ${padded[0].map(() => '---').join(' | ')} |`;
    const body = padded.slice(1).map((row) => `| ${row.join(' | ')} |`);
    return [header, divider, ...body].join('\n');
  }

  function extractRenderedContent(messageElement) {
    if (!messageElement) return { text: '', markdown: '' };
    const clone = typeof messageElement.cloneNode === 'function' ? messageElement.cloneNode(true) : null;
    if (clone) {
      queryAll(clone, 'button, input, [aria-hidden="true"], [data-full-exporter-selection-control="1"], [data-testid="copy-turn-action-button"], [data-testid="feedback-turn-action-button"]').forEach((element) => {
        if (typeof element.remove === 'function') element.remove();
      });
      const markdown = cleanText(domNodeToMarkdown(clone, {}));
      const text = cleanText(getVisibleText(clone));
      return { text, markdown: markdown || text };
    }
    const text = getVisibleText(messageElement);
    return { text, markdown: text };
  }

  async function extractTurn(turnElement, options) {
    if (!turnElement) throw new ExporterError('TURN_NOT_FOUND', 'Assistant Turn not found.');
    if (getAttribute(turnElement, 'data-turn') !== 'assistant') {
      throw new ExporterError('TURN_NOT_FOUND', 'Target is not an Assistant Turn.');
    }
    const doc = getDocument(turnElement);
    const message = findAssistantMessageNode(turnElement);
    const content = extractRenderedContent(message);
    const descriptors = discoverExpandableSections(turnElement);
    const captureSettings = {
      ...(options || {}),
      captureDeadline: getMessageCaptureDeadline(options),
    };
    const capturedSections = [];
    for (const descriptor of descriptors) {
      throwIfCaptureCancelled(captureSettings);
      capturedSections.push(await captureExpandableSection(descriptor, captureSettings));
    }
    const sections = dedupeCapturedSections(capturedSections);
    return createExportDocument({
      url: doc && doc.location ? doc.location.href : '',
      title: doc ? doc.title : '',
      turnIndex: getTurnIndex(turnElement),
      text: content.text,
      contentMarkdown: content.markdown,
      sections,
    });
  }

  function extractUserMessage(descriptor) {
    const element = descriptor && (descriptor.messageElement || descriptor.element);
    const content = extractRenderedContent(element);
    return {
      role: 'user',
      text: content.text,
      content_markdown: content.markdown,
      capture_status: 'captured',
    };
  }

  async function extractAssistantMessage(descriptor, options) {
    const documentData = await extractTurn(descriptor && descriptor.element, options);
    const turn = documentData.turn || {};
    return {
      role: 'assistant',
      text: turn.text || '',
      content_markdown: turn.content_markdown || turn.text || '',
      sections: Array.isArray(turn.sections) ? turn.sections : [],
      capture_status: 'captured',
    };
  }

  async function extractSelectedMessages(descriptors, options) {
    const settings = options || {};
    const selected = new Set(settings.selectedElements || []);
    const messages = [];
    for (const descriptor of collectSelectedMessages(descriptors, selected)) {
      try {
        const message = descriptor.role === 'assistant'
          ? await (settings.extractAssistant || extractAssistantMessage)(descriptor, settings)
          : await (settings.extractUser || extractUserMessage)(descriptor, settings);
        messages.push(normalizeSelectionMessage({
          ...message,
          messageId: descriptor.messageId || descriptor.conversationKey || '',
          role: descriptor.role,
        }));
      } catch (error) {
        const code = error && error.code;
        messages.push(normalizeSelectionMessage({
          messageId: descriptor.messageId || descriptor.conversationKey || '',
          role: descriptor.role,
          text: '',
          content_markdown: `capture failed: ${error && error.message ? error.message : 'unknown error'}`,
          capture_status: code === 'EXPAND_TIMEOUT' ? 'timeout' : 'error',
        }));
      }
    }
    return createSelectionExportDocument({
      url: settings.url,
      title: settings.title,
      exportedAt: settings.exportedAt,
      messages,
    });
  }

  function createConversationCaptureState(documentObject) {
    return {
      document: documentObject || null,
      messages: new Map(),
      messageOrder: new Map(),
      nextMessageOrder: 0,
      unresolvedCount: 0,
      addedCount: 0,
      direction: '',
      passes: 0,
      cancelled: false,
    };
  }

  function makeConversationCaptureError(descriptor, error) {
    const code = error && error.code;
    return normalizeConversationMessage({
      messageId: descriptor && descriptor.messageId,
      role: descriptor && descriptor.role,
      text: '',
      contentMarkdown: `capture failed: ${error && error.message ? error.message : 'unknown error'}`,
      captureStatus: code === 'EXPAND_TIMEOUT' ? 'timeout' : 'error',
    });
  }

  async function captureConversationMessages(rootElement, state, options) {
    const captureState = state || createConversationCaptureState();
    const settings = options || {};
    const descriptors = Array.isArray(settings.descriptors)
      ? settings.descriptors
      : locateConversationMessages(rootElement || captureState.document);
    let addedCount = 0;
    let unresolvedCount = 0;
    const newKeys = [];
    for (const descriptor of descriptors) {
      if (typeof settings.isCancelled === 'function' && settings.isCancelled()) {
        throw new ExporterError('CONVERSATION_CANCELLED', 'Conversation export cancelled.');
      }
      const identity = descriptor.conversationKey
        ? {
          key: descriptor.conversationKey,
          messageId: descriptor.messageId || '',
          stable: descriptor.identityStable !== false,
        }
        : getConversationMessageIdentity(descriptor);
      if (!identity.key || !identity.stable) {
        unresolvedCount += 1;
        captureState.unresolvedCount += 1;
        continue;
      }
      if (!captureState.messageOrder.has(identity.key)) {
        captureState.messageOrder.set(identity.key, captureState.nextMessageOrder);
        captureState.nextMessageOrder += 1;
        newKeys.push(identity.key);
      }
      if (captureState.messages.has(identity.key)) continue;
      try {
        const captured = descriptor.role === 'assistant'
          ? await (settings.extractAssistant || extractAssistantMessage)(descriptor, settings)
          : await (settings.extractUser || extractUserMessage)(descriptor, settings);
        captureState.messages.set(identity.key, normalizeConversationMessage({
          ...captured,
          messageId: identity.messageId,
          role: descriptor.role,
        }));
      } catch (error) {
        if (error && error.code === 'CONVERSATION_CANCELLED') throw error;
        captureState.messages.set(identity.key, makeConversationCaptureError(descriptor, error));
      }
      addedCount += 1;
      captureState.addedCount += 1;
      if (typeof settings.onProgress === 'function') settings.onProgress(captureState);
    }
    if (newKeys.length && (captureState.direction === 'older' || captureState.direction === 'newer')) {
      const newKeySet = new Set(newKeys);
      const existingValues = Array.from(captureState.messageOrder.entries())
        .filter(([key]) => !newKeySet.has(key))
        .map(([, order]) => Number(order));
      if (captureState.direction === 'older') {
        const minimum = existingValues.length ? Math.min(...existingValues) : 0;
        newKeys.forEach((key, index) => {
          captureState.messageOrder.set(key, minimum - newKeys.length + index);
        });
      } else {
        const maximum = existingValues.length ? Math.max(...existingValues) : -1;
        newKeys.forEach((key, index) => {
          captureState.messageOrder.set(key, maximum + 1 + index);
        });
      }
    }
    return { descriptors, addedCount, unresolvedCount };
  }

  function getComputedOverflowY(element, documentObject) {
    const doc = documentObject || getDocument(element);
    if (doc && doc.defaultView && typeof doc.defaultView.getComputedStyle === 'function') {
      const style = doc.defaultView.getComputedStyle(element);
      return style && (style.overflowY || style.overflow || '');
    }
    return element && element.style ? element.style.overflowY || element.style.overflow || '' : '';
  }

  function isScrollableConversationElement(element, documentObject) {
    if (!element || Number(element.scrollHeight || 0) <= Number(element.clientHeight || 0)) return false;
    const overflowY = String(getComputedOverflowY(element, documentObject)).toLowerCase();
    return overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
  }

  function findConversationScrollContainer(rootElement, options) {
    const settings = options || {};
    if (settings.scrollContainer) return settings.scrollContainer;
    const documentObject = resolveDocument(rootElement) || resolveDocument(settings.document) || (root && root.document);
    if (!documentObject) return null;
    let current = null;
    const currentMessage = locateConversationMessages(rootElement || documentObject)[0];
    if (currentMessage) current = currentMessage.element;
    while (current) {
      if (isScrollableConversationElement(current, documentObject)) return current;
      current = current.parentElement;
    }
    if (isScrollableConversationElement(documentObject.scrollingElement, documentObject)) {
      return documentObject.scrollingElement;
    }
    return documentObject.defaultView || documentObject.scrollingElement || null;
  }

  function snapshotScrollContext(rootElement, options) {
    const settings = options || {};
    const documentObject = resolveDocument(rootElement) || resolveDocument(settings.document) || (root && root.document);
    const target = settings.scrollContainer || findConversationScrollContainer(rootElement, settings);
    const view = documentObject && documentObject.defaultView;
    const isWindow = Boolean(target && view && target === view);
    return {
      document: documentObject || null,
      target,
      top: isWindow ? Number(view.pageYOffset || view.scrollY || 0) : Number(target && target.scrollTop || 0),
      left: isWindow ? Number(view.pageXOffset || view.scrollX || 0) : Number(target && target.scrollLeft || 0),
      isWindow,
    };
  }

  function restoreScrollContext(snapshot) {
    if (!snapshot || !snapshot.target) return false;
    const target = snapshot.target;
    const top = Number(snapshot.top || 0);
    const left = Number(snapshot.left || 0);
    try {
      if (typeof target.scrollTo === 'function') target.scrollTo({ top, left });
      else {
        target.scrollTop = top;
        target.scrollLeft = left;
      }
      return Number(target.scrollTop == null ? top : target.scrollTop) === top;
    } catch (_error) {
      return false;
    }
  }

  function getConversationScrollMetrics(context) {
    const target = context && context.target;
    if (!target) return null;
    const documentObject = context.document || (root && root.document);
    const view = documentObject && documentObject.defaultView;
    const metrics = context.isWindow && documentObject
      ? documentObject.documentElement || documentObject.body || target
      : target;
    const maxTop = Math.max(0, Number(metrics && metrics.scrollHeight || 0) - Number(metrics && metrics.clientHeight || 0));
    const top = context.isWindow && view
      ? Number(view.pageYOffset || view.scrollY || 0)
      : Number(target.scrollTop || 0);
    const left = context.isWindow && view
      ? Number(view.pageXOffset || view.scrollX || 0)
      : Number(target.scrollLeft || 0);
    return {
      top,
      left,
      maxTop,
      scrollHeight: Number(metrics && metrics.scrollHeight || 0),
      clientHeight: Number(metrics && metrics.clientHeight || 0),
    };
  }

  function getScrollBoundary(context, direction) {
    const metrics = getConversationScrollMetrics(context);
    if (!metrics) return false;
    return direction === 'older' ? metrics.top <= 1 : metrics.top >= metrics.maxTop - 1;
  }

  function waitForConversationBottom(context, options) {
    const settings = options || {};
    const target = context && context.target;
    if (!target) return Promise.resolve(false);
    const documentObject = context.document || (root && root.document);
    const view = documentObject && documentObject.defaultView;
    const eventTarget = context.isWindow && view ? view : target;
    const pollInterval = Math.max(
      25,
      Number(settings.pollInterval) || DEFAULT_WAIT_OPTIONS.pollInterval,
    );

    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const cleanup = () => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        if (eventTarget && typeof eventTarget.removeEventListener === 'function') {
          eventTarget.removeEventListener('scroll', check);
        }
        if (documentObject && typeof documentObject.removeEventListener === 'function') {
          documentObject.removeEventListener('visibilitychange', check);
        }
      };
      const finish = (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      };
      const check = () => {
        if (typeof settings.isCancelled === 'function' && settings.isCancelled()) {
          finish(false);
          return;
        }
        if (getScrollBoundary(context, 'newer')) {
          finish(true);
          return;
        }
        timer = setTimeout(check, pollInterval);
      };
      if (eventTarget && typeof eventTarget.addEventListener === 'function') {
        eventTarget.addEventListener('scroll', check, { passive: true });
      }
      if (documentObject && typeof documentObject.addEventListener === 'function') {
        documentObject.addEventListener('visibilitychange', check);
      }
      check();
    });
  }

  function advanceConversationScroll(context, direction, options) {
    const target = context && context.target;
    const settings = options || {};
    if (!target) return false;
    const documentObject = context.document || (root && root.document);
    const view = documentObject && documentObject.defaultView;
    const metrics = getConversationScrollMetrics(context);
    if (!metrics) return false;
    const configuredStep = Number(settings.scrollStep);
    const step = configuredStep > 0
      ? configuredStep
      : Math.max(200, Math.floor((metrics.clientHeight || 400) * 0.85));
    const before = metrics.top;
    const next = direction === 'older'
      ? Math.max(0, before - step)
      : Math.min(metrics.maxTop, before + step);
    if (next === before) return false;
    try {
      if (typeof target.scrollTo === 'function') target.scrollTo({
        top: next,
        left: context.isWindow && view ? metrics.left : Number(target.scrollLeft || 0),
      });
      else target.scrollTop = next;
    } catch (error) {
      throw new ExporterError(
        'CONVERSATION_SCROLL_FAILED',
        error && error.message ? error.message : 'Conversation scroll failed.',
      );
    }
    const afterMetrics = getConversationScrollMetrics(context);
    const after = afterMetrics ? afterMetrics.top : before;
    return after !== before;
  }

  async function discoverConversationBoundary(rootElement, direction, state, options) {
    const settings = { ...DEFAULT_CONVERSATION_SCAN_OPTIONS, ...(options || {}) };
    const captureState = state || createConversationCaptureState();
    const context = settings.scrollContext || snapshotScrollContext(rootElement, settings);
    if (!context || !context.target) {
      throw new ExporterError(
        'CONVERSATION_SCROLL_CONTAINER_NOT_FOUND',
        'Conversation scroll container could not be identified.',
      );
    }
    const maxPasses = Math.max(1, Number(settings.maxPasses));
    const stableBoundaryPasses = Math.max(1, Number(settings.stableBoundaryPasses));
    const stallPasses = Math.max(1, Number(settings.stallPasses));
    const documentObject = context.document || captureState.document ||
      resolveDocument(rootElement) || (root && root.document);
    const activeClock = createActiveClock(documentObject);
    const started = activeClock.now();
    const maxWait = Math.max(1, Number(settings.maxWait));
    const hardMaxWait = Math.max(maxWait, Number(settings.hardMaxWait) || maxWait);
    const stableMaxWait = Number(settings.stableMaxWait) > 0
      ? Number(settings.stableMaxWait)
      : DEFAULT_WAIT_OPTIONS.maxWait;
    const stableWaitOptions = { ...settings, maxWait: stableMaxWait };
    const capturePass = settings.capturePass || ((targetRoot, targetState, captureOptions) =>
      captureConversationMessages(targetRoot, targetState, captureOptions));
    const ensureDocumentVisible = async () => {
      const visible = await waitForDocumentVisible(
        documentObject,
        settings.isCancelled || (() => captureState.cancelled),
        settings.onVisibilityChange,
      );
      if (!visible) throw new ExporterError('CONVERSATION_CANCELLED', 'Conversation export cancelled.');
    };
    let stablePasses = 0;
    let stalledPasses = 0;
    let totalAdded = 0;
    let unresolvedCount = 0;
    let passes = 0;
    let lastProgressAt = started;
    try {
      for (
        ; passes < maxPasses &&
          activeClock.now() - started <= hardMaxWait &&
          activeClock.now() - lastProgressAt <= maxWait;
        passes += 1
      ) {
        await ensureDocumentVisible();
        if (captureState.cancelled || (typeof settings.isCancelled === 'function' && settings.isCancelled())) {
          throw new ExporterError('CONVERSATION_CANCELLED', 'Conversation export cancelled.');
        }
        captureState.direction = direction;
        const result = await capturePass(rootElement, captureState, {
          ...settings,
          isCancelled: settings.isCancelled || (() => captureState.cancelled),
        });
        const addedCount = Number(result && result.addedCount || 0);
        const unresolved = Number(result && result.unresolvedCount || 0);
        totalAdded += addedCount;
        unresolvedCount += unresolved;
        if (addedCount > 0) lastProgressAt = activeClock.now();
        await ensureDocumentVisible();
        if (getScrollBoundary(context, direction) && addedCount === 0) stablePasses += 1;
        else stablePasses = 0;
        if (stablePasses >= stableBoundaryPasses) {
          captureState.passes += passes + 1;
          return {
            direction,
            boundaryConfirmed: true,
            passes: stablePasses,
            addedCount: totalAdded,
            unresolvedCount,
          };
        }
        const moved = advanceConversationScroll(context, direction, settings);
        if (!moved) {
          stalledPasses += 1;
          if (stalledPasses >= stallPasses) {
            throw new ExporterError(
              'CONVERSATION_SCROLL_STALLED',
              `Conversation did not advance toward the ${direction} boundary.`,
            );
          }
        } else {
          stalledPasses = 0;
          lastProgressAt = activeClock.now();
          await ensureDocumentVisible();
          if (typeof settings.waitForStable === 'function') {
            await settings.waitForStable(rootElement, stableWaitOptions);
          } else {
            await waitForStableDom(rootElement || (captureState.document && captureState.document.body), stableWaitOptions);
          }
        }
      }
      captureState.passes += passes;
      return {
        direction,
        boundaryConfirmed: false,
        passes: stablePasses,
        addedCount: totalAdded,
        unresolvedCount,
      };
    } finally {
      activeClock.stop();
    }
  }

  async function discoverAndCaptureConversation(rootElement, options) {
    const settings = options || {};
    const scanDirection = settings.scanDirection === 'older' ? 'older' : 'both';
    const documentObject = resolveDocument(rootElement) || resolveDocument(settings.document) || (root && root.document);
    const captureState = settings.captureState || settings.state || createConversationCaptureState(documentObject);
    const snapshot = settings.snapshot || snapshotScrollContext(rootElement || documentObject, settings);
    const capturePass = settings.capturePass || ((targetRoot, targetState, captureOptions) =>
      captureConversationMessages(targetRoot, targetState, captureOptions));
    const discoverBoundary = settings.discoverBoundary || discoverConversationBoundary;
    const captureOptions = {
      ...settings,
      isCancelled: settings.isCancelled || (() => captureState.cancelled),
    };
    try {
      const initiallyVisible = await waitForDocumentVisible(
        documentObject,
        captureOptions.isCancelled,
        captureOptions.onVisibilityChange,
      );
      if (!initiallyVisible) {
        throw new ExporterError('CONVERSATION_CANCELLED', 'Conversation export cancelled.');
      }
      const initialCapture = await capturePass(rootElement, captureState, captureOptions);
      let unresolvedCount = Number(initialCapture && initialCapture.unresolvedCount || 0);
      let newer = null;
      let older = null;
      if (scanDirection === 'older') {
        if (settings.initialBoundaryConfirmed !== true) {
          throw new ExporterError(
            'CONVERSATION_START_BOUNDARY_UNCONFIRMED',
            'The conversation bottom boundary was not confirmed before the upward scan.',
          );
        }
        older = await discoverBoundary(rootElement, 'older', captureState, {
          ...settings,
          capturePass,
          isCancelled: captureOptions.isCancelled,
          scrollContext: settings.scrollContext || snapshot,
        });
      } else {
        newer = await discoverBoundary(rootElement, 'newer', captureState, {
          ...settings,
          capturePass,
          isCancelled: captureOptions.isCancelled,
          scrollContext: settings.scrollContext || snapshot,
        });
        older = await discoverBoundary(rootElement, 'older', captureState, {
          ...settings,
          capturePass,
          isCancelled: captureOptions.isCancelled,
          scrollContext: settings.scrollContext || snapshot,
        });
      }
      if (
        !older || !older.boundaryConfirmed ||
        (scanDirection !== 'older' && (!newer || !newer.boundaryConfirmed)) ||
        captureState.unresolvedCount > 0 ||
        unresolvedCount + Number(newer && newer.unresolvedCount || 0) + Number(older && older.unresolvedCount || 0) > 0
      ) {
        const unresolvedTotal = captureState.unresolvedCount +
          unresolvedCount + Number(newer && newer.unresolvedCount || 0) + Number(older && older.unresolvedCount || 0);
        const reasons = [
          scanDirection !== 'older' && (!newer || !newer.boundaryConfirmed)
            ? 'newer_boundary=unconfirmed'
            : '',
          !older || !older.boundaryConfirmed ? 'older_boundary=unconfirmed' : '',
          unresolvedTotal > 0 ? `unresolved=${unresolvedTotal}` : '',
        ].filter(Boolean);
        throw new ExporterError(
          'CONVERSATION_INCOMPLETE',
          `Conversation boundaries or message identities were not fully confirmed (captured=${captureState.messages.size}; ${reasons.join(', ') || 'reason=unknown'}).`,
        );
      }
      const messages = Array.from(captureState.messages.entries())
        .sort(([leftKey], [rightKey]) =>
          Number(captureState.messageOrder.get(leftKey) || 0) - Number(captureState.messageOrder.get(rightKey) || 0),
        )
        .map(([, message]) => message);
      return createConversationExportDocument({
        url: settings.url != null
          ? settings.url
          : documentObject && documentObject.location ? documentObject.location.href : '',
        title: settings.title != null
          ? settings.title
          : documentObject ? documentObject.title : '',
        exportedAt: settings.exportedAt,
        discoveryStatus: 'complete',
        messages,
      });
    } finally {
      if (typeof settings.restore === 'function') settings.restore(snapshot);
      else restoreScrollContext(snapshot);
    }
  }

  function createFollowingCaptureState(documentObject, anchorDescriptor) {
    const state = createConversationCaptureState(documentObject);
    const identity = anchorDescriptor && anchorDescriptor.conversationKey
      ? {
        key: anchorDescriptor.conversationKey,
        messageId: anchorDescriptor.messageId || '',
        stable: anchorDescriptor.identityStable !== false,
      }
      : getConversationMessageIdentity(anchorDescriptor);
    state.anchorKey = identity.key;
    state.anchorMessageId = identity.messageId;
    state.followingInitialized = false;
    const anchorOrderHint = Number(anchorDescriptor && anchorDescriptor.orderHint);
    state.followingAnchorOrderHint = Number.isFinite(anchorOrderHint) ? anchorOrderHint : null;
    return state;
  }

  async function captureFollowingMessages(rootElement, state, options) {
    const captureState = state || createFollowingCaptureState(
      resolveDocument(rootElement) || (root && root.document),
      null,
    );
    const settings = options || {};
    const descriptors = Array.isArray(settings.descriptors)
      ? settings.descriptors
      : locateConversationMessages(rootElement || captureState.document);
    const anchorIndex = descriptors.findIndex((descriptor) => descriptor.conversationKey === captureState.anchorKey);
    let candidates;
    if (!captureState.followingInitialized) {
      if (anchorIndex < 0) {
        throw new ExporterError(
          'FROM_MESSAGE_ANCHOR_UNCONFIRMED',
          'The anchor Assistant message is no longer identifiable.',
        );
      }
      candidates = descriptors.slice(anchorIndex);
      captureState.followingInitialized = true;
    } else if (anchorIndex >= 0) {
      candidates = descriptors.slice(anchorIndex);
    } else {
      const minimumOrderHint = captureState.followingAnchorOrderHint == null
        ? Number.NaN
        : Number(captureState.followingAnchorOrderHint);
      if (Number.isFinite(minimumOrderHint)) {
        candidates = descriptors.filter((descriptor) => {
          const orderHint = Number(descriptor && descriptor.orderHint);
          return Number.isFinite(orderHint) && orderHint >= minimumOrderHint;
        });
      } else {
        const knownKeys = new Set(captureState.messages.keys());
        let lastKnownIndex = -1;
        descriptors.forEach((descriptor, index) => {
          if (knownKeys.has(descriptor && descriptor.conversationKey)) lastKnownIndex = index;
        });
        if (lastKnownIndex < 0) {
          throw new ExporterError(
            'FROM_MESSAGE_BOUNDARY_UNCONFIRMED',
            'The newer message boundary is no longer identifiable.',
          );
        }
        candidates = descriptors.slice(lastKnownIndex + 1);
      }
    }
    return captureConversationMessages(rootElement, captureState, { ...settings, descriptors: candidates });
  }

  async function discoverFollowingConversation(rootElement, options) {
    const settings = options || {};
    const documentObject = resolveDocument(rootElement) || resolveDocument(settings.document) || (root && root.document);
    const anchorDescriptor = settings.anchorDescriptor;
    const identity = anchorDescriptor && anchorDescriptor.conversationKey
      ? {
        key: anchorDescriptor.conversationKey,
        messageId: anchorDescriptor.messageId || '',
        stable: anchorDescriptor.identityStable !== false,
      }
      : getConversationMessageIdentity(anchorDescriptor);
    if (
      !anchorDescriptor ||
      anchorDescriptor.role !== 'assistant' ||
      !identity.key ||
      !identity.stable
    ) {
      throw new ExporterError(
        'FROM_MESSAGE_ANCHOR_UNCONFIRMED',
        'The selected Assistant message does not have a stable identity.',
      );
    }
    const captureState = settings.captureState || settings.state ||
      createFollowingCaptureState(documentObject, anchorDescriptor);
    const snapshot = settings.snapshot || snapshotScrollContext(rootElement || documentObject, settings);
    const capturePass = settings.capturePass || captureFollowingMessages;
    const isCancelled = settings.isCancelled || (() => captureState.cancelled);
    const discoverBoundary = settings.discoverBoundary || discoverConversationBoundary;
    const visible = await waitForDocumentVisible(documentObject, isCancelled, settings.onVisibilityChange);
    if (!visible) throw new ExporterError('CONVERSATION_CANCELLED', 'Conversation export cancelled.');
    const initialCapture = await capturePass(rootElement, captureState, {
      ...settings,
      isCancelled,
    });
    const newer = await discoverBoundary(rootElement, 'newer', captureState, {
      ...settings,
      capturePass,
      isCancelled,
      scrollContext: settings.scrollContext || snapshot,
    });
    const unresolvedCount = Number(initialCapture && initialCapture.unresolvedCount || 0) +
      Number(newer && newer.unresolvedCount || 0);
    if (
      !newer ||
      !newer.boundaryConfirmed ||
      captureState.unresolvedCount > 0 ||
      unresolvedCount > 0 ||
      !captureState.messages.has(identity.key)
    ) {
      const reasons = [
        !newer || !newer.boundaryConfirmed ? 'newer_boundary=unconfirmed' : '',
        captureState.unresolvedCount + unresolvedCount > 0
          ? `unresolved=${captureState.unresolvedCount + unresolvedCount}`
          : '',
        !captureState.messages.has(identity.key) ? 'anchor=missing' : '',
      ].filter(Boolean);
      throw new ExporterError(
        'FROM_MESSAGE_INCOMPLETE',
        `Following messages were not fully confirmed (captured=${captureState.messages.size}; ${reasons.join(', ') || 'reason=unknown'}).`,
      );
    }
    const messages = Array.from(captureState.messages.entries())
      .sort(([leftKey], [rightKey]) =>
        Number(captureState.messageOrder.get(leftKey) || 0) - Number(captureState.messageOrder.get(rightKey) || 0),
      )
      .map(([, message]) => message);
    return createFromMessageExportDocument({
      url: settings.url != null
        ? settings.url
        : documentObject && documentObject.location ? documentObject.location.href : '',
      title: settings.title != null
        ? settings.title
        : documentObject ? documentObject.title : '',
      exportedAt: settings.exportedAt,
      discoveryStatus: 'complete',
      anchorMessageId: identity.messageId,
      messages,
    });
  }

  function makeSafeTimestamp(isoString) {
    return String(isoString || new Date().toISOString()).replace(/[:.]/g, '-');
  }

  function triggerBrowserDownload(text, filename, mimeType, doc) {
    const documentObject = doc || (root && root.document);
    if (!documentObject || typeof Blob !== 'function' || !root.URL || typeof root.URL.createObjectURL !== 'function') {
      throw new ExporterError('DOWNLOAD_FAILED', 'Browser download APIs are unavailable.');
    }

    const createDownloadUrl = () => root.URL.createObjectURL(
      new Blob([text], { type: `${mimeType};charset=utf-8` }),
    );
    const triggerAnchorDownload = () => {
      const anchorUrl = createDownloadUrl();
      const anchor = documentObject.createElement('a');
      anchor.href = anchorUrl;
      anchor.download = filename;
      anchor.style.display = 'none';
      (documentObject.body || documentObject.documentElement).appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => root.URL.revokeObjectURL(anchorUrl), 1000);
      return filename;
    };

    if (typeof root.GM_download === 'function') {
      const url = createDownloadUrl();
      return new Promise((resolve, reject) => {
        const fallbackToAnchor = (error) => {
          root.URL.revokeObjectURL(url);
          if (root.console && typeof root.console.error === 'function') root.console.error(error);
          try {
            resolve(triggerAnchorDownload());
          } catch (fallbackError) {
            reject(fallbackError);
          }
        };
        try {
          root.GM_download({
            url,
            name: filename,
            saveAs: false,
            onload: () => {
              root.URL.revokeObjectURL(url);
              resolve(filename);
            },
            onerror: (error) => {
              fallbackToAnchor(error || new ExporterError('DOWNLOAD_FAILED', `Download failed: ${filename}`));
            },
          });
        } catch (error) {
          fallbackToAnchor(error);
        }
      });
    }
    return Promise.resolve(triggerAnchorDownload());
  }

  async function downloadExport(documentData, options) {
    const data = documentData || {};
    const settings = options || {};
    const base = settings.baseName || `${makeSafeTimestamp(data.exported_at)}-chatgpt-turn`;
    const doc = settings.document || (root && root.document);
    const files = [];
    files.push(await triggerBrowserDownload(renderMarkdown(data), `${base}.md`, 'text/markdown', doc));
    if (settings.exportJson === false) return files;
    await new Promise((resolve) => setTimeout(resolve, 100));
    files.push(await triggerBrowserDownload(renderJson(data), `${base}.json`, 'application/json', doc));
    return files;
  }

  async function downloadSelectionExport(documentData, options) {
    const data = documentData || {};
    const settings = options || {};
    const base = settings.baseName || `${makeSafeTimestamp(data.exported_at)}-chatgpt-selection`;
    const doc = settings.document || (root && root.document);
    const files = [];
    files.push(await triggerBrowserDownload(renderSelectionMarkdown(data), `${base}.md`, 'text/markdown', doc));
    if (settings.exportJson === false) return files;
    await new Promise((resolve) => setTimeout(resolve, 100));
    files.push(await triggerBrowserDownload(renderJson(data), `${base}.json`, 'application/json', doc));
    return files;
  }

  async function downloadConversationExport(documentData, options) {
    const data = documentData || {};
    const settings = options || {};
    const base = settings.baseName || `${makeSafeTimestamp(data.exported_at)}-chatgpt-conversation`;
    const doc = settings.document || (root && root.document);
    const files = [];
    files.push(await triggerBrowserDownload(renderConversationMarkdown(data), `${base}.md`, 'text/markdown', doc));
    if (settings.exportJson === false) return files;
    await new Promise((resolve) => setTimeout(resolve, 100));
    files.push(await triggerBrowserDownload(renderJson(data), `${base}.json`, 'application/json', doc));
    return files;
  }

  async function downloadLoadedMessagesExport(documentData, options) {
    const data = documentData || {};
    const settings = options || {};
    const base = settings.baseName || `${makeSafeTimestamp(data.exported_at)}-chatgpt-loaded-conversation`;
    const doc = settings.document || (root && root.document);
    const files = [];
    files.push(await triggerBrowserDownload(renderLoadedMessagesMarkdown(data), `${base}.md`, 'text/markdown', doc));
    if (settings.exportJson === false) return files;
    await new Promise((resolve) => setTimeout(resolve, 100));
    files.push(await triggerBrowserDownload(renderJson(data), `${base}.json`, 'application/json', doc));
    return files;
  }

  async function downloadFromMessageExport(documentData, options) {
    const data = documentData || {};
    const settings = options || {};
    const base = settings.baseName || `${makeSafeTimestamp(data.exported_at)}-chatgpt-from-message`;
    const doc = settings.document || (root && root.document);
    const files = [];
    files.push(await triggerBrowserDownload(renderFromMessageMarkdown(data), `${base}.md`, 'text/markdown', doc));
    if (settings.exportJson === false) return files;
    await new Promise((resolve) => setTimeout(resolve, 100));
    files.push(await triggerBrowserDownload(renderJson(data), `${base}.json`, 'application/json', doc));
    return files;
  }

  function collectStateSelectedMessages(state, descriptors) {
    const selected = state && state.selected instanceof Set ? state.selected : new Set();
    const byKey = new Map();
    (Array.isArray(descriptors) ? descriptors : []).forEach((descriptor) => {
      const selectionKey = getSelectionKey(descriptor);
      if (selected.has(selectionKey)) byKey.set(selectionKey, descriptor);
    });
    if (state && state.records instanceof Map) {
      state.records.forEach((descriptor, selectionKey) => {
        if (selected.has(selectionKey) && !byKey.has(selectionKey)) byKey.set(selectionKey, descriptor);
      });
    }
    return Array.from(byKey.entries())
      .sort(([leftKey, left], [rightKey, right]) => {
        const leftMeta = state && state.messageOrder instanceof Map ? state.messageOrder.get(leftKey) : null;
        const rightMeta = state && state.messageOrder instanceof Map ? state.messageOrder.get(rightKey) : null;
        const leftHint = left && left.orderHint != null ? left.orderHint : leftMeta && leftMeta.hint;
        const rightHint = right && right.orderHint != null ? right.orderHint : rightMeta && rightMeta.hint;
        if (leftHint != null && rightHint != null && leftHint !== rightHint) return leftHint - rightHint;
        const leftOrder = leftMeta ? leftMeta.discoveryOrder : 0;
        const rightOrder = rightMeta ? rightMeta.discoveryOrder : 0;
        return leftOrder - rightOrder;
      })
      .map(([, descriptor]) => descriptor);
  }

  async function exportSelectedMessages(state, options) {
    if (!state) return null;
    const settings = options || {};
    if (state.conversationExporting) {
      state.status = '会话导出进行中';
      updateBatchToolbar(state);
      return null;
    }
    if (state.selected.size === 0) {
      state.status = '请至少选择一条消息';
      updateBatchToolbar(state);
      return null;
    }
    const documentObject = settings.document || state.document || (root && root.document);
    const exportJson = getStateExportJson(state);
    state.exporting = true;
    state.status = '';
    updateBatchToolbar(state);
    let status = '导出失败';
    try {
      const descriptors = Array.isArray(settings.descriptors)
        ? settings.descriptors
        : locateConversationMessages(documentObject);
      const selectedDescriptors = collectStateSelectedMessages(state, descriptors);
      const selectionData = await extractSelectedMessages(selectedDescriptors, {
        ...(state.options || {}),
        ...settings,
        selectedElements: new Set(selectedDescriptors.map(getSelectionKey)),
        document: documentObject,
        url: settings.url != null
          ? settings.url
          : documentObject && documentObject.location ? documentObject.location.href : '',
        title: settings.title != null
          ? settings.title
          : documentObject ? documentObject.title : '',
      });
      const data = state.loadedSelection
        ? createLoadedMessagesExportDocument({
          url: selectionData.conversation && selectionData.conversation.url,
          title: selectionData.conversation && selectionData.conversation.title,
          exportedAt: selectionData.exported_at,
          messages: selectionData.messages,
        })
        : selectionData;
      const downloader = state.loadedSelection
        ? settings.downloadLoadedSelection || downloadLoadedMessagesExport
        : settings.downloadSelection || downloadSelectionExport;
      await downloader(data, { ...settings, exportJson, document: documentObject });
      status = '已导出';
      return data;
    } catch (error) {
      if (root.console && typeof root.console.error === 'function') root.console.error(error);
      return null;
    } finally {
      exitSelectionModeState(state);
      state.status = status;
      updateBatchToolbar(state);
    }
  }

  function cancelConversationExport(documentObject) {
    const documentValue = resolveDocument(documentObject) || documentObject || (root && root.document);
    const state = documentValue && batchStates.get(documentValue);
    if (state && state.conversationExporting) {
      state.conversationCancelRequested = true;
      state.status = '正在取消…';
      updateBatchToolbar(state);
    }
    return state || null;
  }

  async function enterConversationExport(documentObject, options) {
    const documentValue = resolveDocument(documentObject) || documentObject || (root && root.document);
    if (!documentValue) return null;
    const settings = options || {};
    const state = settings.state || batchStates.get(documentValue) || createBatchSelectionState(documentValue);
    const captureState = settings.captureState || createConversationCaptureState(documentValue);
    const exportJson = getStateExportJson(state);
    batchStates.set(documentValue, state);
    if (state.active || state.exporting || state.conversationExporting || state.followingExporting) return null;
    state.options = { ...state.options, ...settings, document: documentValue };
    state.conversationExporting = true;
    state.conversationAwaitingBottom = true;
    state.conversationCancelRequested = false;
    state.status = '请将页面拖动到最下方，导出将自动开始… 已发现 0 条消息';
    updateBatchToolbar(state);
    let snapshot = null;
    try {
      const waitForRender = settings.waitForRender || waitForBrowserPaint;
      await waitForRender(documentValue);
      snapshot = settings.snapshot || snapshotScrollContext(documentValue, state.options);
      const waitForBottom = settings.waitForBottom || waitForConversationBottom;
      const bottomConfirmed = await waitForBottom(snapshot, {
        pollInterval: settings.bottomPollInterval,
        isCancelled: () => state.conversationCancelRequested,
      });
      if (!bottomConfirmed) {
        throw new ExporterError('CONVERSATION_CANCELLED', 'Conversation export cancelled.');
      }
      state.conversationAwaitingBottom = false;
      state.status = '正在导出完整会话中… 已发现 0 条消息';
      updateBatchToolbar(state);
      const discover = settings.discover || discoverAndCaptureConversation;
      const data = await discover(documentValue, {
        ...state.options,
        scanDirection: settings.scanDirection || 'older',
        initialBoundaryConfirmed: settings.initialBoundaryConfirmed !== false,
        state: captureState,
        captureState,
        isCancelled: () => state.conversationCancelRequested,
        onProgress: (progress) => {
          const count = progress && progress.messages instanceof Map
            ? progress.messages.size
            : Number(progress && progress.messages || 0);
          state.status = `正在导出完整会话中… 已发现 ${count} 条消息`;
          updateBatchToolbar(state);
        },
        onVisibilityChange: (visible) => {
          if (!visible) {
            state.status = '页面处于后台，导出已暂停，等待页面恢复…';
          } else {
            const count = captureState.messages instanceof Map ? captureState.messages.size : 0;
            state.status = `正在导出完整会话中… 已发现 ${count} 条消息`;
          }
          updateBatchToolbar(state);
        },
      });
      if (state.conversationCancelRequested) {
        throw new ExporterError('CONVERSATION_CANCELLED', 'Conversation export cancelled.');
      }
      const discoveredCount = data && Array.isArray(data.messages) ? data.messages.length : 0;
      state.status = `正在导出完整会话中… 已发现 ${discoveredCount} 条消息`;
      updateBatchToolbar(state);
      const download = settings.download || downloadConversationExport;
      await download(data, { ...state.options, exportJson, document: documentValue });
      state.status = '已导出';
      return data;
    } catch (error) {
      const errorCode = error && error.code ? error.code : 'EXPORT_FAILED';
      const errorDetail = error && error.message
        ? cleanInlineText(error.message).slice(0, 240)
        : '';
      state.status = error && error.code === 'CONVERSATION_CANCELLED'
        ? '已取消'
        : `导出失败（${errorCode}${errorDetail ? `: ${errorDetail}` : ''}）`;
      if (root.console && typeof root.console.error === 'function') root.console.error(error);
      return null;
    } finally {
      const restore = settings.restore || restoreScrollContext;
      if (snapshot) restore(snapshot);
      state.conversationExporting = false;
      state.conversationAwaitingBottom = false;
      state.conversationCancelRequested = false;
      updateBatchToolbar(state);
    }
  }

  function isElementWithin(container, candidate) {
    if (!container || !candidate) return false;
    if (container === candidate) return true;
    if (typeof container.contains === 'function') return container.contains(candidate);
    let current = candidate.parentElement;
    while (current) {
      if (current === container) return true;
      current = current.parentElement;
    }
    return false;
  }

  function resolveFollowingAnchorDescriptor(documentObject, turnElement, options) {
    const settings = options || {};
    if (settings.anchorDescriptor) return settings.anchorDescriptor;
    const descriptors = Array.isArray(settings.descriptors)
      ? settings.descriptors
      : locateConversationMessages(documentObject);
    const matches = descriptors.filter((descriptor) => {
      if (!descriptor || descriptor.role !== 'assistant' || descriptor.identityStable === false) return false;
      const element = descriptor.element;
      return element === turnElement ||
        isElementWithin(element, turnElement) ||
        isElementWithin(turnElement, element);
    });
    return matches.length === 1 ? matches[0] : null;
  }

  function cancelFollowingExport(documentObject) {
    const documentValue = resolveDocument(documentObject) || documentObject || (root && root.document);
    const state = documentValue && batchStates.get(documentValue);
    if (state && state.followingExporting) {
      state.followingCancelRequested = true;
      state.status = '正在取消…';
      updateBatchToolbar(state);
    }
    return state || null;
  }

  async function enterFollowingExport(turnElement, options) {
    const settings = options || {};
    const documentValue = resolveDocument(turnElement) || resolveDocument(settings.document) ||
      settings.document || (root && root.document);
    if (!documentValue) return null;
    let state = settings.state || batchStates.get(documentValue);
    if (!state) state = createBatchSelectionState(documentValue);
    batchStates.set(documentValue, state);
    if (state.active || state.exporting || state.conversationExporting || state.followingExporting) return null;
    const anchorDescriptor = resolveFollowingAnchorDescriptor(documentValue, turnElement, settings);
    const anchorIdentity = anchorDescriptor && anchorDescriptor.conversationKey
      ? {
        key: anchorDescriptor.conversationKey,
        messageId: anchorDescriptor.messageId || '',
        stable: anchorDescriptor.identityStable !== false,
      }
      : getConversationMessageIdentity(anchorDescriptor);
    if (
      !anchorDescriptor ||
      anchorDescriptor.role !== 'assistant' ||
      !anchorIdentity.key ||
      !anchorIdentity.stable
    ) {
      state.status = '导出失败（FROM_MESSAGE_ANCHOR_UNCONFIRMED）';
      updateBatchToolbar(state);
      return null;
    }
    state.options = { ...state.options, ...settings, document: documentValue };
    state.followingExporting = true;
    state.followingCancelRequested = false;
    state.status = '正在导出后续内容中… 已发现 0 条消息';
    updateBatchToolbar(state);
    const exportJson = getStateExportJson(state);
    const restorePreference = state.restorePageAfterFollowingExport !== false;
    let snapshot = null;
    let completed = false;
    let cancelled = false;
    try {
      const waitForRender = settings.waitForRender || waitForBrowserPaint;
      await waitForRender(documentValue);
      snapshot = settings.snapshot || snapshotScrollContext(documentValue, state.options);
      const captureState = settings.captureState || createFollowingCaptureState(documentValue, anchorDescriptor);
      const discover = settings.discover || discoverFollowingConversation;
      const data = await discover(documentValue, {
        ...state.options,
        anchorDescriptor,
        captureState,
        snapshot,
        isCancelled: () => state.followingCancelRequested,
        onProgress: (progress) => {
          const count = progress && progress.messages instanceof Map ? progress.messages.size : 0;
          state.status = `正在导出后续内容中… 已发现 ${count} 条消息`;
          updateBatchToolbar(state);
        },
        onVisibilityChange: (visible) => {
          if (!visible) {
            state.status = '页面处于后台，导出已暂停，等待页面恢复…';
          } else {
            const count = captureState.messages instanceof Map ? captureState.messages.size : 0;
            state.status = `正在导出后续内容中… 已发现 ${count} 条消息`;
          }
          updateBatchToolbar(state);
        },
      });
      if (state.followingCancelRequested) {
        cancelled = true;
        throw new ExporterError('CONVERSATION_CANCELLED', 'Conversation export cancelled.');
      }
      const discoveredCount = data && Array.isArray(data.messages) ? data.messages.length : 0;
      state.status = `正在导出后续内容中… 已发现 ${discoveredCount} 条消息`;
      updateBatchToolbar(state);
      const download = settings.download || settings.downloadFollowing || downloadFromMessageExport;
      await download(data, { ...state.options, exportJson, document: documentValue });
      completed = true;
      state.status = '已导出';
      return data;
    } catch (error) {
      cancelled = cancelled || state.followingCancelRequested || error && error.code === 'CONVERSATION_CANCELLED';
      const errorCode = error && error.code ? error.code : 'EXPORT_FAILED';
      const errorDetail = error && error.message
        ? cleanInlineText(error.message).slice(0, 240)
        : '';
      state.status = cancelled
        ? '已取消'
        : `导出失败（${errorCode}${errorDetail ? `: ${errorDetail}` : ''}）`;
      if (root.console && typeof root.console.error === 'function') root.console.error(error);
      return null;
    } finally {
      const restore = settings.restore || restoreScrollContext;
      const mustRestore = !completed || cancelled || restorePreference;
      if (snapshot && mustRestore) restore(snapshot);
      state.followingExporting = false;
      state.followingCancelRequested = false;
      updateBatchToolbar(state);
    }
  }

  function createBatchSelectionState(documentObject) {
    return {
      document: documentObject || null,
      active: false,
      exporting: false,
      loadedSelection: false,
      conversationExporting: false,
      conversationAwaitingBottom: false,
      conversationCancelRequested: false,
      followingExporting: false,
      followingCancelRequested: false,
      selected: new Set(),
      controls: new Map(),
      records: new Map(),
      messageOrder: new Map(),
      nextMessageOrder: 0,
      railPositions: new Map(),
      toolbar: null,
      status: '',
      options: {},
      exportJson: readExportJsonPreference(),
      restorePageAfterFollowingExport: readRestorePageAfterFollowingExportPreference(),
    };
  }

  function updateBatchToolbar(state) {
    const toolbar = state && state.toolbar;
    if (!toolbar) return;
    const count = state.selected.size;
    const anyConversationExport = state.conversationExporting || state.followingExporting;
    const anyExport = state.exporting || anyConversationExport;
    if (toolbar.count) {
      toolbar.count.textContent = `已选 ${count}`;
      toolbar.count.hidden = anyConversationExport;
    }
    if (toolbar.batchButton) toolbar.batchButton.hidden = state.active || anyConversationExport;
    if (toolbar.batchButton) toolbar.batchButton.disabled = anyExport;
    if (toolbar.conversationButton) {
      toolbar.conversationButton.hidden = state.active || anyConversationExport;
      toolbar.conversationButton.disabled = state.active || anyExport;
      toolbar.conversationButton.textContent = '导出完整会话';
    } else if (toolbar.selectAllButton) {
      // Keep the v0.3.1 control shape readable for an already-open old toolbar
      // until the next idempotent injection replaces it.
      toolbar.selectAllButton.disabled = anyExport;
      toolbar.selectAllButton.textContent = '全选';
    }
    if (toolbar.exportButton) {
      toolbar.exportButton.hidden = !state.active || anyConversationExport;
      toolbar.exportButton.disabled = state.exporting || count === 0;
      toolbar.exportButton.textContent = state.exporting ? '导出中…' : '导出选中';
    }
    if (toolbar.cancelButton) {
      toolbar.cancelButton.hidden = !state.active && !anyConversationExport;
      toolbar.cancelButton.disabled = state.exporting && !anyConversationExport;
      toolbar.cancelButton.textContent = anyConversationExport ? '取消导出' : '取消';
    }
    if (toolbar.exportJsonToggle) {
      toolbar.exportJsonToggle.checked = getStateExportJson(state);
      toolbar.exportJsonToggle.disabled = anyExport;
    }
    if (toolbar.restorePageToggle) {
      toolbar.restorePageToggle.checked = state.restorePageAfterFollowingExport !== false;
      toolbar.restorePageToggle.disabled = anyExport;
    }
    if (toolbar.foregroundHint) {
      toolbar.foregroundHint.hidden = !anyConversationExport;
      toolbar.foregroundHint.textContent = anyConversationExport
        ? '请保持 ChatGPT 页面在前台运行'
        : '';
    }
    if (toolbar.status) toolbar.status.textContent = state.status || '';
  }

  function createBatchToolbar(documentObject, state, options) {
    if (!documentObject || !documentObject.body || typeof documentObject.createElement !== 'function') return null;
    const toolbar = documentObject.createElement('div');
    toolbar.setAttribute('data-full-exporter-toolbar', '1');
    toolbar.setAttribute('data-full-exporter-toolbar-version', TOOLBAR_VERSION);
    toolbar.style.cssText = [
      'position:fixed',
      'right:20px',
      'bottom:20px',
      'z-index:2147483646',
      'display:flex',
      'flex-direction:column',
      'align-items:stretch',
      'gap:6px',
      'max-width:calc(100vw - 40px)',
      'padding:8px 10px',
      'border:1px solid rgba(128,128,128,.45)',
      'border-radius:8px',
      'background:Canvas',
      'color:CanvasText',
      'box-shadow:0 2px 12px rgba(0,0,0,.15)',
      'font-size:12px',
    ].join(';');
    const settingsRow = documentObject.createElement('div');
    settingsRow.setAttribute('data-full-exporter-settings-row', '1');
    settingsRow.style.cssText = [
      'display:flex',
      'align-items:center',
      'gap:8px',
      'flex-wrap:wrap',
    ].join(';');
    const actionsRow = documentObject.createElement('div');
    actionsRow.setAttribute('data-full-exporter-actions-row', '1');
    actionsRow.style.cssText = [
      'display:flex',
      'align-items:center',
      'gap:6px',
      'flex-wrap:wrap',
    ].join(';');
    toolbar.appendChild(settingsRow);
    toolbar.appendChild(actionsRow);
    const createButton = (text, attribute, handler, targetRow = actionsRow) => {
      const button = documentObject.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.setAttribute(attribute, '1');
      button.style.cssText = [
        'padding:4px 9px',
        'border:1px solid rgba(128,128,128,.45)',
        'border-radius:6px',
        'background:transparent',
        'color:inherit',
        'cursor:pointer',
      ].join(';');
      button.addEventListener('click', handler);
      targetRow.appendChild(button);
      return button;
    };
    const exportJsonLabel = documentObject.createElement('label');
    exportJsonLabel.setAttribute('data-full-exporter-export-json-label', '1');
    exportJsonLabel.style.cssText = [
      'display:inline-flex',
      'align-items:center',
      'gap:4px',
      'white-space:nowrap',
      'cursor:pointer',
    ].join(';');
    const exportJsonToggle = documentObject.createElement('input');
    exportJsonToggle.type = 'checkbox';
    exportJsonToggle.setAttribute('data-full-exporter-export-json', '1');
    exportJsonToggle.setAttribute('aria-label', '同时导出 JSON');
    exportJsonToggle.checked = getStateExportJson(state);
    exportJsonToggle.addEventListener('change', () => {
      const currentState = batchStates.get(documentObject) || state;
      if (currentState.exporting || currentState.conversationExporting) {
        updateBatchToolbar(currentState);
        return;
      }
      currentState.exportJson = exportJsonToggle.checked !== false;
      writeExportJsonPreference(currentState.exportJson);
      updateBatchToolbar(currentState);
    });
    const exportJsonText = documentObject.createElement('span');
    exportJsonText.textContent = '同时导出 JSON';
    exportJsonLabel.appendChild(exportJsonToggle);
    exportJsonLabel.appendChild(exportJsonText);
    settingsRow.appendChild(exportJsonLabel);
    const restoreLabel = documentObject.createElement('label');
    restoreLabel.setAttribute('data-full-exporter-restore-page-label', '1');
    restoreLabel.title = '仅对“导出后续内容”生效：导出后恢复原滚动位置和页面展开状态';
    restoreLabel.style.cssText = [
      'display:inline-flex',
      'align-items:center',
      'gap:4px',
      'white-space:nowrap',
      'cursor:pointer',
    ].join(';');
    const restoreToggle = documentObject.createElement('input');
    restoreToggle.type = 'checkbox';
    restoreToggle.checked = state.restorePageAfterFollowingExport !== false;
    restoreToggle.setAttribute('data-full-exporter-restore-page', '1');
    restoreToggle.setAttribute('aria-label', '导出后恢复页面状态（仅对导出后续内容生效）');
    restoreToggle.addEventListener('change', () => {
      const currentState = batchStates.get(documentObject) || state;
      if (currentState.exporting || currentState.conversationExporting || currentState.followingExporting) {
        updateBatchToolbar(currentState);
        return;
      }
      currentState.restorePageAfterFollowingExport = restoreToggle.checked !== false;
      writeRestorePageAfterFollowingExportPreference(currentState.restorePageAfterFollowingExport);
      updateBatchToolbar(currentState);
    });
    const restoreText = documentObject.createElement('span');
    restoreText.textContent = '导出后恢复页面状态';
    restoreLabel.appendChild(restoreToggle);
    restoreLabel.appendChild(restoreText);
    settingsRow.appendChild(restoreLabel);
    const count = documentObject.createElement('span');
    count.setAttribute('data-full-exporter-selection-count', '1');
    const status = documentObject.createElement('span');
    status.setAttribute('data-full-exporter-selection-status', '1');
    status.style.opacity = '0.75';
    const foregroundHint = documentObject.createElement('span');
    foregroundHint.setAttribute('data-full-exporter-foreground-hint', '1');
    foregroundHint.textContent = '请保持 ChatGPT 页面在前台运行';
    foregroundHint.style.cssText = [
      'color:#a16207',
      'white-space:nowrap',
      'opacity:0.85',
    ].join(';');
    foregroundHint.hidden = true;
    const batchButton = createButton('批量导出', 'data-full-exporter-batch-button', () => {
      enterSelectionMode(documentObject, { ...(options || {}), document: documentObject });
    });
    const conversationButton = createButton('导出完整会话', 'data-full-exporter-conversation-export', () => {
      const currentState = batchStates.get(documentObject);
      if (currentState) {
        enterConversationExport(documentObject, {
          ...(currentState.options || {}),
          state: currentState,
          document: documentObject,
        });
      }
    });
    const exportButton = createButton('导出选中', 'data-full-exporter-selection-export', () => {
      const currentState = batchStates.get(documentObject);
      if (currentState) {
        exportSelectedMessages(currentState, { ...(currentState.options || {}), document: documentObject });
      }
    });
    const cancelButton = createButton('取消', 'data-full-exporter-selection-cancel', () => {
      const currentState = batchStates.get(documentObject);
      if (currentState && currentState.conversationExporting) cancelConversationExport(documentObject);
      else if (currentState && currentState.followingExporting) cancelFollowingExport(documentObject);
      else exitSelectionMode(documentObject);
    });
    actionsRow.appendChild(count);
    actionsRow.appendChild(foregroundHint);
    actionsRow.appendChild(status);
    state.toolbar = {
      root: toolbar,
      batchButton,
      conversationButton,
      exportButton,
      cancelButton,
      exportJsonToggle,
      restorePageToggle: restoreToggle,
      count,
      foregroundHint,
      status,
    };
    documentObject.body.appendChild(toolbar);
    updateBatchToolbar(state);
    return toolbar;
  }

  function injectBatchExportControls(rootElement, options) {
    const settings = options || {};
    const documentObject = resolveDocument(rootElement) || resolveDocument(settings.document) || (root && root.document);
    if (!documentObject || !documentObject.body || typeof documentObject.createElement !== 'function') return null;
    let state = batchStates.get(documentObject);
    if (!state) {
      state = createBatchSelectionState(documentObject);
      batchStates.set(documentObject, state);
    }
    state.options = { ...state.options, ...settings, document: documentObject };
    let existing = queryAll(documentObject, '[data-full-exporter-toolbar="1"]')[0];
    const existingConversationButton = existing &&
      queryAll(existing, '[data-full-exporter-conversation-export="1"]')[0];
    const existingCancelButton = existing &&
      queryAll(existing, '[data-full-exporter-selection-cancel="1"]')[0];
    const existingToolbarVersion = existing && getAttribute(existing, 'data-full-exporter-toolbar-version');
    const legacySelectAllButton = existing &&
      queryAll(existing, '[data-full-exporter-select-all="1"]')[0];
    const existingForegroundHint = existing &&
      queryAll(existing, '[data-full-exporter-foreground-hint="1"]')[0];
    const existingExportJsonToggle = existing &&
      queryAll(existing, '[data-full-exporter-export-json="1"]')[0];
    const existingRestorePageToggle = existing &&
      queryAll(existing, '[data-full-exporter-restore-page="1"]')[0];
    const existingSettingsRow = existing &&
      queryAll(existing, '[data-full-exporter-settings-row="1"]')[0];
    const existingActionsRow = existing &&
      queryAll(existing, '[data-full-exporter-actions-row="1"]')[0];
    if (existing && (
      !existingConversationButton ||
      !existingCancelButton ||
      existingToolbarVersion !== TOOLBAR_VERSION ||
      legacySelectAllButton ||
      !existingForegroundHint ||
      !existingExportJsonToggle ||
      !existingRestorePageToggle ||
      !existingSettingsRow ||
      !existingActionsRow
    )) {
      existing.remove();
      existing = null;
      state.toolbar = null;
    }
    if (existing && !state.toolbar) {
      state.toolbar = {
        root: existing,
        batchButton: queryAll(existing, '[data-full-exporter-batch-button="1"]')[0],
        conversationButton: existingConversationButton,
        exportButton: queryAll(existing, '[data-full-exporter-selection-export="1"]')[0],
        cancelButton: queryAll(existing, '[data-full-exporter-selection-cancel="1"]')[0],
        exportJsonToggle: existingExportJsonToggle,
        restorePageToggle: existingRestorePageToggle,
        count: queryAll(existing, '[data-full-exporter-selection-count="1"]')[0],
        foregroundHint: existingForegroundHint,
        status: queryAll(existing, '[data-full-exporter-selection-status="1"]')[0],
      };
    }
    if (!state.toolbar) createBatchToolbar(documentObject, state, state.options);
    if (state.active) syncSelectionControls(documentObject, state);
    updateBatchToolbar(state);
    return state.toolbar && state.toolbar.root;
  }

  function getSelectionControlPlacement(descriptor) {
    const element = descriptor && (descriptor.controlElement || descriptor.element);
    return {
      host: element,
      rail: true,
    };
  }

  function placeSelectionControl(wrapper, descriptor, state) {
    if (!wrapper) return;
    const placement = getSelectionControlPlacement(descriptor);
    if (!placement.host || typeof placement.host.insertBefore !== 'function') return;
    if (placement.rail) {
      const element = placement.host;
      if (state && element && element.style) {
        if (!state.railPositions.has(element)) state.railPositions.set(element, element.style.position || '');
        if (!element.style.position || element.style.position === 'static') element.style.position = 'relative';
      }
      if (wrapper.style) {
        wrapper.style.position = 'absolute';
        wrapper.style.left = '0px';
        wrapper.style.top = '8px';
        wrapper.style.margin = '0';
        wrapper.style.zIndex = '2';
        wrapper.style.pointerEvents = 'auto';
      }
      if (wrapper.parentElement !== placement.host) {
        placement.host.insertBefore(wrapper, placement.host.firstChild || null);
      }
      return;
    }
    if (wrapper.parentElement === placement.host && wrapper.nextSibling === placement.reference) return;
    placement.host.insertBefore(wrapper, placement.reference);
  }

  function updateSelectionCheckboxStyle(input) {
    if (!input || !input.style) return;
    const checked = Boolean(input.checked);
    input.style.cssText = [
      'appearance:none',
      '-webkit-appearance:none',
      'display:block',
      'width:24px',
      'height:24px',
      'padding:0',
      'margin:0',
      'box-sizing:border-box',
      'border:2px solid',
      `border-color:${checked ? '#15803d' : '#94a3b8'}`,
      'border-radius:50%',
      `background-color:${checked ? '#16a34a' : '#ffffff'}`,
      'background-repeat:no-repeat',
      'background-position:center',
      'background-size:70% 70%',
      checked
        ? 'background-image:url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 24 24\'%3E%3Cpath d=\'M5 12l4 4L19 6\' fill=\'none\' stroke=\'%23fff\' stroke-width=\'3\' stroke-linecap=\'round\' stroke-linejoin=\'round\'/%3E%3C/svg%3E")'
        : 'background-image:none',
      'cursor:pointer',
    ].join(';');
  }

  function createSelectionControl(descriptor, state) {
    const documentObject = resolveDocument(descriptor && descriptor.element) || state.document;
    const element = descriptor && descriptor.element;
    const selectionKey = getSelectionKey(descriptor);
    if (!documentObject || !element || typeof documentObject.createElement !== 'function') return null;
    const wrapper = documentObject.createElement('span');
    wrapper.setAttribute('data-full-exporter-selection-control', '1');
    wrapper.style.cssText = [
      'display:inline-flex',
      'align-items:center',
      'margin:0 12px 0 0',
      'vertical-align:middle',
      'flex:0 0 auto',
    ].join(';');
    const input = documentObject.createElement('input');
    input.type = 'checkbox';
    input.checked = state.selected.has(selectionKey);
    updateSelectionCheckboxStyle(input);
    input.setAttribute('data-full-exporter-selection-checkbox', '1');
    input.setAttribute('aria-label', `选择${descriptor.role === 'assistant' ? 'Assistant' : 'User'}消息`);
    input.addEventListener('change', () => {
      if (input.checked) {
        state.selected.add(selectionKey);
        state.records.set(selectionKey, descriptor);
      } else {
        state.selected.delete(selectionKey);
        state.records.delete(selectionKey);
        state.loadedSelection = false;
      }
      updateSelectionCheckboxStyle(input);
      updateBatchToolbar(state);
    });
    wrapper.appendChild(input);
    placeSelectionControl(wrapper, descriptor, state);
    return { message: descriptor, selectionKey, wrapper, input };
  }

  function syncSelectionControls(rootElement, state) {
    if (!state || !state.active) return [];
    const descriptors = locateConversationMessages(rootElement || state.document);
    const currentKeys = new Set();
    descriptors.forEach((descriptor, index) => {
      const selectionKey = getSelectionKey(descriptor);
      currentKeys.add(selectionKey);
      if (!state.messageOrder.has(selectionKey)) {
        state.messageOrder.set(selectionKey, {
          hint: descriptor.orderHint,
          discoveryOrder: state.nextMessageOrder,
        });
        state.nextMessageOrder += 1;
      } else if (descriptor.orderHint != null) {
        state.messageOrder.get(selectionKey).hint = descriptor.orderHint;
      }
      state.records.set(selectionKey, descriptor);
      const existing = state.controls.get(selectionKey);
      if (existing) {
        existing.message = descriptor;
        existing.selectionKey = selectionKey;
        if (existing.input) {
          existing.input.checked = state.selected.has(selectionKey);
          updateSelectionCheckboxStyle(existing.input);
        }
        placeSelectionControl(existing.wrapper, descriptor, state);
        return;
      }
      const control = createSelectionControl(descriptor, state);
      if (control) state.controls.set(selectionKey, control);
    });
    Array.from(state.controls.entries()).forEach(([selectionKey, control]) => {
      if (currentKeys.has(selectionKey)) return;
      if (control && control.wrapper && typeof control.wrapper.remove === 'function') control.wrapper.remove();
      state.controls.delete(selectionKey);
    });
    updateBatchToolbar(state);
    return descriptors;
  }

  function selectAllLoadedMessages(rootElement, options) {
    const settings = options || {};
    const providedState = settings.state;
    const providedDescriptors = settings.descriptors;
    const documentObject = resolveDocument(rootElement) || resolveDocument(settings.document) ||
      (root && root.document);
    let state = providedState || (documentObject && batchStates.get(documentObject));
    if (!state) state = createBatchSelectionState(documentObject);
    if (documentObject) {
      state.document = documentObject;
      batchStates.set(documentObject, state);
    }
    const optionSettings = { ...settings };
    delete optionSettings.state;
    delete optionSettings.descriptors;
    state.options = { ...state.options, ...optionSettings, document: documentObject || state.document };
    if (!state.active && documentObject) enterSelectionMode(documentObject, state.options);
    const descriptors = Array.isArray(providedDescriptors)
      ? providedDescriptors
      : syncSelectionControls(rootElement || documentObject, state);
    descriptors.forEach((descriptor) => {
      const selectionKey = getSelectionKey(descriptor);
      if (selectionKey == null) return;
      state.selected.add(selectionKey);
      state.records.set(selectionKey, descriptor);
      const control = state.controls.get(selectionKey);
      if (control && control.input) {
        control.input.checked = true;
        updateSelectionCheckboxStyle(control.input);
      }
    });
    state.loadedSelection = descriptors.length > 0;
    state.status = descriptors.length
      ? `已全选当前已加载消息（${state.selected.size} 条）`
      : '暂无已加载消息';
    updateBatchToolbar(state);
    return state;
  }

  function enterSelectionMode(rootElement, options) {
    const settings = options || {};
    const documentObject = resolveDocument(rootElement) || resolveDocument(settings.document) || (root && root.document);
    if (!documentObject) return null;
    let state = batchStates.get(documentObject);
    if (!state) {
      state = createBatchSelectionState(documentObject);
      batchStates.set(documentObject, state);
    }
    if (state.conversationExporting || state.followingExporting) return null;
    state.options = { ...state.options, ...settings, document: documentObject };
    if (!state.toolbar) injectBatchExportControls(documentObject, state.options);
    state.active = true;
    state.loadedSelection = false;
    state.status = '';
    syncSelectionControls(documentObject, state);
    updateBatchToolbar(state);
    return state;
  }

  function exitSelectionModeState(state) {
    if (!state) return;
    if (state.conversationExporting) state.conversationCancelRequested = true;
    if (state.followingExporting) state.followingCancelRequested = true;
    state.controls.forEach((control) => {
      if (control && control.wrapper && typeof control.wrapper.remove === 'function') control.wrapper.remove();
      else if (control && typeof control.remove === 'function') control.remove();
    });
    state.controls.clear();
    state.selected.clear();
    state.records.clear();
    state.messageOrder.clear();
    state.nextMessageOrder = 0;
    state.railPositions.forEach((position, element) => {
      if (element && element.style) element.style.position = position;
    });
    state.railPositions.clear();
    state.active = false;
    state.exporting = false;
    state.loadedSelection = false;
    state.status = '';
    updateBatchToolbar(state);
  }

  function exitSelectionMode(documentObject) {
    const documentValue = resolveDocument(documentObject) || documentObject || (root && root.document);
    const state = documentValue && batchStates.get(documentValue);
    if (state) exitSelectionModeState(state);
    return state || null;
  }

  function createFollowingExportButton(turnElement, options) {
    const doc = getDocument(turnElement);
    if (!doc || typeof doc.createElement !== 'function') return null;
    const button = doc.createElement('button');
    button.type = 'button';
    button.textContent = '导出后续内容';
    button.setAttribute('data-full-exporter-following-button', '1');
    button.setAttribute('aria-label', '导出此 Assistant 消息及后续内容');
    button.style.cssText = [
      'margin:8px 0 0 6px',
      'padding:4px 9px',
      'border:1px solid rgba(128,128,128,.45)',
      'border-radius:6px',
      'background:transparent',
      'color:inherit',
      'font-size:12px',
      'cursor:pointer',
    ].join(';');
    button.addEventListener('click', () => enterFollowingExport(turnElement, {
      ...(options || {}),
      document: doc,
    }));
    return button;
  }

  function createExportButton(turnElement, options) {
    const doc = getDocument(turnElement);
    if (!doc || typeof doc.createElement !== 'function') return null;
    const button = doc.createElement('button');
    button.type = 'button';
    button.textContent = '单条导出';
    button.setAttribute('data-full-exporter-button', '1');
    button.setAttribute('aria-label', '单条导出此 Assistant 回复');
    button.style.cssText = [
      'margin:8px 0 0 0',
      'padding:4px 9px',
      'border:1px solid rgba(128,128,128,.45)',
      'border-radius:6px',
      'background:transparent',
      'color:inherit',
      'font-size:12px',
      'cursor:pointer',
    ].join(';');
    button.addEventListener('click', async () => {
      const originalLabel = button.textContent;
      button.disabled = true;
      button.textContent = '导出中…';
      try {
        const data = await extractTurn(turnElement, options);
        await downloadExport(data, {
          document: doc,
          exportJson: getDocumentExportJson(doc),
        });
        button.textContent = '已导出';
      } catch (error) {
        button.textContent = '导出失败';
        button.setAttribute('data-export-error', error && error.code ? error.code : 'EXPORT_FAILED');
        if (root.console && typeof root.console.error === 'function') root.console.error(error);
      } finally {
        button.disabled = false;
        setTimeout(() => {
          if (button.isConnected !== false) button.textContent = originalLabel;
        }, 1800);
      }
    });
    return button;
  }

  function injectExportButton(turnElement, options) {
    if (!turnElement || typeof turnElement.appendChild !== 'function') return null;
    const existing = queryAll(turnElement, 'button[data-full-exporter-button="1"]')[0];
    const button = existing || createExportButton(turnElement, options);
    if (!button) return null;
    const copyAction = queryAll(turnElement, '[data-testid="copy-turn-action-button"]')[0];
    const actionContainer = copyAction && copyAction.parentElement &&
      typeof copyAction.parentElement.appendChild === 'function'
      ? copyAction.parentElement
      : turnElement;
    if (!existing && button.parentElement !== actionContainer) {
      actionContainer.appendChild(button);
    }
    let followingButton = queryAll(turnElement, 'button[data-full-exporter-following-button="1"]')[0];
    if (!followingButton) {
      followingButton = createFollowingExportButton(turnElement, options);
      if (followingButton) actionContainer.appendChild(followingButton);
    }
    turnElement.setAttribute('data-full-exporter-bound', '1');
    return button;
  }

  function scanAndInject(rootElement, options) {
    return locateAssistantTurns(rootElement).map((turn) => injectExportButton(turn, options)).filter(Boolean);
  }

  function installUserscript(options) {
    const settings = options || {};
    const doc = settings.document || (root && root.document);
    if (!doc || !doc.body || typeof MutationObserver !== 'function') {
      return { disconnect() {} };
    }
    const scan = () => {
      const buttons = scanAndInject(doc, settings);
      injectBatchExportControls(doc, settings);
      return buttons;
    };
    scan();
    let scheduled = false;
    const observer = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      setTimeout(() => {
        scheduled = false;
        scan();
      }, 80);
    });
    observer.observe(doc.body, { subtree: true, childList: true });
    return {
      observer,
      scan,
      disconnect() {
        cancelConversationExport(doc);
        cancelFollowingExport(doc);
        exitSelectionMode(doc);
        observer.disconnect();
      },
    };
  }

  return {
    ExporterError,
    classifySemanticType,
    shouldSkipExpandableLabel,
    looksLikeVisibleToolContent,
    findInlineToolContainer,
    dedupeCapturedSections,
    normalizeExpandableSection,
    createExportDocument,
    renderMarkdown,
    renderJson,
    normalizeSelectionMessage,
    createSelectionExportDocument,
    renderSelectionMarkdown,
    normalizeConversationMessage,
    createConversationExportDocument,
    renderConversationMarkdown,
    createFromMessageExportDocument,
    renderFromMessageMarkdown,
    readRestorePageAfterFollowingExportPreference,
    writeRestorePageAfterFollowingExportPreference,
    createLoadedMessagesExportDocument,
    renderLoadedMessagesMarkdown,
    getConversationMessageIdentity,
    locateAssistantTurns,
    locateConversationMessages,
    collectSelectedMessages,
    locateTargetTurn,
    discoverExpandableSections,
    expandNestedContent,
    restoreNestedContent,
    sortExpandableSections,
    waitForStableDom,
    isDocumentHidden,
    waitForDocumentVisible,
    createActiveClock,
    extractRenderedContent,
    extractTurn,
    extractUserMessage,
    extractAssistantMessage,
    extractSelectedMessages,
    createConversationCaptureState,
    makeConversationCaptureError,
    captureConversationMessages,
    waitForCondition,
    waitForStableDom,
    findConversationScrollContainer,
    snapshotScrollContext,
    restoreScrollContext,
    getScrollBoundary,
    advanceConversationScroll,
    waitForConversationBottom,
    discoverConversationBoundary,
    discoverAndCaptureConversation,
    createFollowingCaptureState,
    captureFollowingMessages,
    discoverFollowingConversation,
    downloadExport,
    downloadSelectionExport,
    downloadConversationExport,
    downloadLoadedMessagesExport,
    downloadFromMessageExport,
    exportSelectedMessages,
    cancelConversationExport,
    enterConversationExport,
    cancelFollowingExport,
    enterFollowingExport,
    createBatchSelectionState,
    updateBatchToolbar,
    exitSelectionModeState,
    enterSelectionMode,
    exitSelectionMode,
    syncSelectionControls,
    selectAllLoadedMessages,
    injectBatchExportControls,
    createFollowingExportButton,
    injectExportButton,
    scanAndInject,
    installUserscript,
  };
});
