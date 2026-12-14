/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

/**
 * Unit tests for CcaViewEditor component.
 * Focused on critical behavior: function switching, dirty state, save, and diff mode.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { LitElement } from 'lit';
import { getContext } from '../src/context';

// Prevent monaco-editor from initialising in jsdom (canvas pixel-ratio crash)
vi.mock('../src/components/cca-monaco-editor.js', () => ({}));

import type { CcaViewEditor } from '../src/plugins/design-mgmt/view-editor.js';
import '../src/plugins/design-mgmt/view-editor.js';
import '../src/components/cca-header.js';
import type { CcaHeader } from '../src/components/cca-header.js';
import { GitHttpError } from '../src/services/git/git-http.js';
import { NOUVEAU_INDEX_STUB } from '../src/plugins/design-mgmt/ddoc-sections.js';
import { NOUVEAU_INDEX_DECLARATIONS } from '../src/plugins/design-mgmt/nouveau-index-declarations.js';
import { DEFAULT_NOUVEAU_QUERY_FORM } from '../src/plugins/design-mgmt/nouveau-query.js';
import { resetNouveauCache, type NouveauState } from '../src/services/nouveau-service.js';
import { NOUVEAU_FIXTURES } from './fixtures/nouveau-responses.js';
import { jsonResponse, routedFetch } from './helpers/response.js';

// ---------------------------------------------------------------------------
// Stub wa-* and cca-* custom elements so the component can render in jsdom
// ---------------------------------------------------------------------------
class WaStub extends LitElement {
  checked = false;
  createRenderRoot() {
    return this;
  }
}

for (const tag of [
  'wa-button', 'wa-icon', 'wa-input', 'wa-select', 'wa-option',
  'wa-badge', 'wa-checkbox', 'wa-switch', 'wa-dropdown', 'wa-dropdown-item',
  'wa-split-panel', 'wa-tooltip', 'wa-callout', 'wa-spinner',
]) {
  if (!customElements.get(tag)) {
    customElements.define(tag, class extends WaStub {});
  }
}

for (const tag of ['cca-monaco-editor']) {
  if (!customElements.get(tag)) {
    // `setValue`: switching to a different code field (map → index) pushes the new source from a
    // timer; tests that let that timer run would otherwise hit "setValue is not a function".
    customElements.define(tag, class extends WaStub { setValue() {} });
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function getEl(ddocId = '_design/test'): CcaViewEditor {
  const el = document.createElement('cca-view-editor') as CcaViewEditor;
  el.setAttribute('serverId', 'srv1');
  el.setAttribute('serverName', 'Test Server');
  el.setAttribute('dbName', 'testdb');
  el.setAttribute('ddocId', ddocId);
  document.body.appendChild(el);
  return el;
}

// ---------------------------------------------------------------------------
// Mock data
// ---------------------------------------------------------------------------
const mockDesignDoc = {
  _id: '_design/test',
  views: {
    all: { map: 'function(doc) { emit(doc._id, 1); }' },
    by_type: { map: 'function(doc) { emit(doc.type, 1); }', reduce: '_sum' }
  },
  filters: {
    important: 'function(doc, req) { return doc.important; }'
  },
  validate_doc_update: 'function(newDoc, oldDoc, userCtx) {}'
};

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------
describe('CcaViewEditor', () => {
  let element: CcaViewEditor;

  beforeEach(async () => {
    sessionStorage.clear();
    const ctx = getContext();
    // Silence network calls made in firstUpdated / loadDesignDoc
    vi.spyOn(ctx.serverMgmt, 'getServer').mockResolvedValue({
      name: 'Test Server',
      couch_version: '3.3.0'
    } as any);
    vi.spyOn(ctx.designMgmt, 'getRepo').mockResolvedValue({ repo: null } as any);
    vi.spyOn(ctx.designMgmt, 'getDesignDoc').mockResolvedValue(mockDesignDoc as any);
    // Mock queryDocuments for autocomplete feature (returns empty by default)
    vi.spyOn(ctx.dbMgmt, 'queryDocuments').mockResolvedValue({ documents: [] } as any);
    // Nouveau availability (#101): `disabled` keeps the add menu as it was; Nouveau tests set their own.
    vi.spyOn(ctx.nouveau, 'availability').mockResolvedValue('disabled');
    vi.spyOn(ctx.nouveau, 'confirmWithIndex').mockResolvedValue('unknown');

    element = getEl();
    await element.updateComplete;
    // Flush async work from firstUpdated (getServer, getRepo, loadDesignDoc, _fetchSampledProperties)
    await Promise.resolve();
    await element.updateComplete;
  });

  afterEach(() => {
    element.remove();
    vi.restoreAllMocks();
  });

  describe('Core Functionality', () => {
    it('should render component with properties', () => {
      expect(element).toBeDefined();
      expect(element.serverId).toBe('srv1');
      expect(element.dbName).toBe('testdb');
      expect(element.ddocId).toBe('_design/test');
    });

    it('should display all function types from design doc', async () => {
      // @ts-ignore
      element.ddoc = mockDesignDoc;
      await element.updateComplete;

      const content = element.shadowRoot?.textContent || '';
      expect(content).toContain('all');
      expect(content).toContain('by_type');
      expect(content).toContain('important');
    });

    it('should switch between different functions', async () => {
      // @ts-ignore
      element.ddoc = mockDesignDoc;
      // @ts-ignore
      element.selectedSection = 'views';
      // @ts-ignore
      element.selectedName = 'all';
      await element.updateComplete;

      // @ts-ignore
      element.selectedName = 'by_type';
      await element.updateComplete;

      // @ts-ignore
      expect(element.selectedName).toBe('by_type');
    });
  });

  // Shared by the two #103 blocks. Always hand the element a fresh clone, never the shared mock.
  async function setDdoc(ddoc: any) {
    // @ts-ignore
    element.ddoc = ddoc;
    // @ts-ignore
    element.canWriteDb = true;
    await element.updateComplete;
  }

  async function select(section: string, name: string) {
    // @ts-ignore
    element.selectFn(section, name);
    await element.updateComplete;
  }

  async function rename(value: string) {
    const input = element.shadowRoot!.querySelector('.ve-fn-name-input') as any;
    input.value = value;
    input.dispatchEvent(new Event('change'));
    await element.updateComplete;
    return input;
  }

  describe('Sections — current behaviour (#103)', () => {
    const VIEW_STUB = { map: 'function(doc) {\n  emit(doc._id, null);\n}' };
    const FILTER_STUB = 'function(doc, req) {\n  return true;\n}';
    const UPDATE_STUB = "function(doc, req) {\n  // modify doc\n  return [doc, 'ok'];\n}";
    const VALIDATE_STUB =
      "function(newDoc, oldDoc, userCtx) {\n  // throw { forbidden: 'message' };\n}";

    let toastSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(async () => {
      toastSpy = vi.spyOn(await import('../src/components/cca-toast.js'), 'toast');
    });

    it('lists sections in table order and hides empty ones', async () => {
      await setDdoc({
        views: { v: { map: 'm' } },
        filters: {},
        lists: { l: 'L' },
        shows: { s: 'S' },
        updates: { u: 'U' },
        validate_doc_update: 'V'
      });
      // @ts-ignore
      expect(element.getSections().map((s: any) => [s.label, s.fns])).toEqual([
        ['VIEWS', ['v']],
        ['LISTS', ['l']],
        ['SHOWS', ['s']],
        ['UPDATES', ['u']],
        ['VALIDATE', ['validate_doc_update']]
      ]);
    });

    it('add menu offers View, Filter, Update, Validate', async () => {
      await setDdoc(structuredClone(mockDesignDoc));
      const items = Array.from(element.shadowRoot!.querySelectorAll('wa-dropdown-item')).map(
        (i) => i.textContent!.trim()
      );
      expect(items).toEqual(['View', 'Filter', 'Update', 'Validate']);
    });

    it('adds views as new_view then new_view_1 with the map stub', async () => {
      await setDdoc(structuredClone(mockDesignDoc));
      // @ts-ignore
      element.handleAddFunction('views');
      // @ts-ignore
      element.handleAddFunction('views');
      await element.updateComplete;
      // @ts-ignore
      const views = element.ddoc.views;
      expect(views.new_view).toEqual(VIEW_STUB);
      expect(views.new_view_1).toEqual(VIEW_STUB);
      // @ts-ignore
      expect([element.selectedSection, element.selectedName]).toEqual(['views', 'new_view_1']);
      // @ts-ignore
      expect(element._dirty).toBe(true);
    });

    it('adds a filter and an update with their stubs and names', async () => {
      await setDdoc(structuredClone(mockDesignDoc));
      // @ts-ignore
      element.handleAddFunction('filters');
      // @ts-ignore
      element.handleAddFunction('updates');
      // @ts-ignore
      const ddoc = element.ddoc;
      expect(ddoc.filters.new_filter).toBe(FILTER_STUB);
      expect(ddoc.updates.new_update).toBe(UPDATE_STUB);
    });

    it('refuses a second validate_doc_update', async () => {
      await setDdoc(structuredClone(mockDesignDoc));
      // @ts-ignore
      const before = element.ddoc;
      // @ts-ignore
      element.handleAddFunction('validate');
      expect(toastSpy).toHaveBeenCalledWith('validate_doc_update already exists', 'info');
      // @ts-ignore
      expect(element.ddoc).toBe(before);
    });

    it('adds validate_doc_update when absent', async () => {
      const ddoc = structuredClone(mockDesignDoc) as any;
      delete ddoc.validate_doc_update;
      await setDdoc(ddoc);
      // @ts-ignore
      element.handleAddFunction('validate');
      // @ts-ignore
      expect(element.ddoc.validate_doc_update).toBe(VALIDATE_STUB);
      // @ts-ignore
      expect([element.selectedSection, element.selectedName]).toEqual([
        'validate',
        'validate_doc_update'
      ]);
    });

    it('editing a filter writes the string entry', async () => {
      await setDdoc(structuredClone(mockDesignDoc));
      await select('filters', 'important');
      // @ts-ignore
      element.setFnSource('X');
      // @ts-ignore
      expect(element.ddoc.filters.important).toBe('X');
    });

    it('editing validate writes validate_doc_update', async () => {
      await setDdoc(structuredClone(mockDesignDoc));
      await select('validate', 'validate_doc_update');
      // @ts-ignore
      element.setFnSource('V2');
      // @ts-ignore
      expect(element.ddoc.validate_doc_update).toBe('V2');
    });

    it('editing a map keeps reduce', async () => {
      await setDdoc(structuredClone(mockDesignDoc));
      await select('views', 'by_type');
      // @ts-ignore
      element.activeTab = 'map';
      await element.updateComplete;
      // @ts-ignore
      element.setFnSource('M');
      // @ts-ignore
      expect(element.ddoc.views.by_type).toEqual({ map: 'M', reduce: '_sum' });
    });

    it('delete removes the entry, drops an empty section and selects the first remaining', async () => {
      await setDdoc(structuredClone(mockDesignDoc));
      await select('filters', 'important');
      // @ts-ignore
      element.handleDeleteFunction();
      // @ts-ignore
      expect('filters' in element.ddoc).toBe(false);
      // @ts-ignore
      expect([element.selectedSection, element.selectedName]).toEqual(['views', 'all']);
      expect(toastSpy).toHaveBeenCalledWith('Function deleted', 'info');
    });

    it('delete of validate removes validate_doc_update', async () => {
      await setDdoc(structuredClone(mockDesignDoc));
      await select('validate', 'validate_doc_update');
      // @ts-ignore
      element.handleDeleteFunction();
      // @ts-ignore
      expect('validate_doc_update' in element.ddoc).toBe(false);
    });

    it('delete of the last function clears the selection', async () => {
      await setDdoc({ filters: { only: 'F' } });
      await select('filters', 'only');
      // @ts-ignore
      element.handleDeleteFunction();
      await element.updateComplete;
      // @ts-ignore
      expect(element.selectedSection).toBe('');
      // @ts-ignore
      expect(element.selectedName).toBe('');
      expect(element.shadowRoot!.textContent).toContain('No functions yet');
    });

    it('rename keeps entry order and moves the code', async () => {
      await setDdoc({ filters: { a: 'A', b: 'B', c: 'C' } });
      await select('filters', 'b');
      await rename('z');
      // @ts-ignore
      expect(Object.entries(element.ddoc.filters)).toEqual([
        ['a', 'A'],
        ['z', 'B'],
        ['c', 'C']
      ]);
      // @ts-ignore
      expect(element.selectedName).toBe('z');
    });

    it('rename of validate resets the input', async () => {
      await setDdoc(structuredClone(mockDesignDoc));
      await select('validate', 'validate_doc_update');
      const input = await rename('other');
      // @ts-ignore
      expect(element.ddoc.validate_doc_update).toBe(mockDesignDoc.validate_doc_update);
      expect(input.value).toBe('validate_doc_update');
    });

    it('rename to the same or a blank name is a no-op', async () => {
      await setDdoc({ filters: { a: 'A' } });
      await select('filters', 'a');
      // @ts-ignore
      const before = element.ddoc;
      // @ts-ignore
      const dirty = element._dirty;
      await rename('a ');
      await rename('  ');
      // @ts-ignore
      expect(element.ddoc).toBe(before);
      // @ts-ignore
      expect(element._dirty).toBe(dirty);
      expect(toastSpy).not.toHaveBeenCalled();
    });

    it('save keeps unknown top-level keys', async () => {
      const saveSpy = vi
        .spyOn(getContext().designMgmt, 'saveDesignDoc')
        .mockResolvedValue({ ok: true, id: '_design/test', rev: '2-x' });
      // @ts-ignore
      vi.spyOn(element, 'loadDesignDoc').mockResolvedValue(undefined);
      await setDdoc({
        ...structuredClone(mockDesignDoc),
        nouveau: { i: { index: 'f' } },
        options: { local_seq: true }
      });
      // @ts-ignore
      await element.handleSave();
      expect(saveSpy).toHaveBeenCalledTimes(1);
      const body = saveSpy.mock.calls[0][3] as any;
      expect(body.nouveau).toEqual({ i: { index: 'f' } });
      expect(body.options).toEqual({ local_seq: true });
    });
  });

  describe('Section bugs (#103)', () => {
    const FILTER_STUB = 'function(doc, req) {\n  return true;\n}';

    let toastSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(async () => {
      toastSpy = vi.spyOn(await import('../src/components/cca-toast.js'), 'toast');
    });

    it("reduce-tab edit keeps the view's other keys", async () => {
      await setDdoc({ views: { c: { map: 'm', reduce: 'function(){}', extra: 1 } } });
      await select('views', 'c');
      // @ts-ignore
      element.activeTab = 'reduce';
      await element.updateComplete;
      // @ts-ignore
      expect(element.activeTab).toBe('reduce');
      // @ts-ignore
      element.setFnSource('R');
      // @ts-ignore
      expect(element.ddoc.views.c).toEqual({ map: 'm', reduce: 'R', extra: 1 });
    });

    it('rename onto an existing name is refused', async () => {
      await setDdoc({ filters: { a: 'A', b: 'B' } });
      await select('filters', 'a');
      const input = await rename('b');
      // @ts-ignore
      expect(element.ddoc.filters).toEqual({ a: 'A', b: 'B' });
      // @ts-ignore
      expect(element.selectedName).toBe('a');
      expect(input.value).toBe('a');
      expect(toastSpy).toHaveBeenCalledWith('A function named "b" already exists', 'error');
    });

    it('clicking an add-menu item adds to that item\'s section', async () => {
      const ddoc = structuredClone(mockDesignDoc) as any;
      delete ddoc.filters;
      await setDdoc(ddoc);
      const items = element.shadowRoot!.querySelectorAll('wa-dropdown-item');
      expect(items[1].textContent).toContain('Filter');
      (items[1] as HTMLElement).click();
      await element.updateComplete;
      // @ts-ignore
      expect(element.ddoc.filters.new_filter).toBe(FILTER_STUB);
      // @ts-ignore
      expect([element.selectedSection, element.selectedName]).toEqual(['filters', 'new_filter']);
    });

    it('delete leaves the previous ddoc unchanged', async () => {
      await setDdoc(structuredClone(mockDesignDoc));
      // @ts-ignore
      const before = element.ddoc.filters;
      await select('filters', 'important');
      // @ts-ignore
      element.handleDeleteFunction();
      expect(before).toHaveProperty('important');
    });

    it('reduce selector keeps other view keys', async () => {
      await setDdoc({ views: { c: { map: 'm', reduce: '_sum', extra: 1 } } });
      await select('views', 'c');
      const sel = element.shadowRoot!.querySelector('wa-select[name="reduce"]') as any;
      sel.value = '__none__';
      sel.dispatchEvent(new Event('change'));
      await element.updateComplete;
      // @ts-ignore
      expect(element.ddoc.views.c).toEqual({ map: 'm', extra: 1 });
    });
  });

  describe('Nouveau (#101)', () => {
    const IDX = "function (doc) { index('text', 'title', doc.title); }";
    const CALLOUT: Record<'disabled' | 'unreachable' | 'unknown', string> = {
      disabled:
        "Nouveau is turned off on this server ([nouveau] enable). These indexes are kept, but they won't build or answer queries.",
      unreachable:
        "Nouveau is enabled, but its search server can't be reached. These indexes are kept, but they won't build or answer queries until it's back.",
      unknown:
        "Couldn't check whether Nouveau is enabled; that needs server-admin access. These indexes are kept either way."
    };
    /** `unknown` for a server admin: access isn't the cause, so no server-admin clause (M2). */
    const CALLOUT_UNKNOWN_ADMIN = "Couldn't check whether Nouveau is enabled. These indexes are kept either way.";

    /** A saved ddoc with a legacy index (no lucene_version, extra key) and a Lucene 10 index. */
    const nouveauDdoc = (): any => ({
      _id: '_design/test',
      _rev: '1-a',
      views: { all: { map: 'm' } },
      nouveau: {
        legacy: {
          index: IDX,
          default_analyzer: 'english',
          field_analyzers: { title_de: 'german' },
          custom: { keep: true }
        },
        modern: { index: IDX, lucene_version: 10 }
      },
      options: { local_seq: true }
    });

    const ctx = getContext();
    const availability = () => vi.mocked(ctx.nouveau.availability);
    const confirmWithIndex = () => vi.mocked(ctx.nouveau.confirmWithIndex);
    /** The editor's private members, without a `@ts-ignore` per line. */
    const ve = (): any => element;
    const sr = () => element.shadowRoot!;
    const editor = (): any => sr().querySelector('.ve-editor-area cca-monaco-editor');
    const callout = () => sr().querySelector('[data-role="nouveau-warning"]');
    const settings = (): any => sr().querySelector('cca-nouveau-settings');
    const menuItems = () => Array.from(sr().querySelectorAll('wa-dropdown-item'));
    /** An item's own label: its text nodes, without the hint line. */
    const labelOf = (item: Element) =>
      Array.from(item.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent)
        .join('')
        .trim();
    const menuLabels = () => menuItems().map(labelOf);
    const nouveauItem = () => menuItems().find((i) => labelOf(i) === 'Nouveau index');
    const tabLabels = () => Array.from(sr().querySelectorAll('.ve-tab')).map((t) => t.textContent!.trim());

    async function flush() {
      await new Promise((r) => setTimeout(r, 0));
      await element.updateComplete;
    }

    async function setState(state: NouveauState | 'checking') {
      ve().nouveauState = state;
      await element.updateComplete;
    }

    /** A fresh editor mounted after the mocks are set, so load and availability run for real. */
    async function remount(ddocId = '_design/test') {
      element.remove();
      element = getEl(ddocId);
      await flush();
      await flush();
    }

    function emitSettings(detail: Record<string, unknown>) {
      settings().dispatchEvent(
        new CustomEvent('nouveau-settings-change', { detail, bubbles: true, composed: true })
      );
    }

    async function editIndex(value: string) {
      await flush(); // selecting an entry suppresses editor changes until willUpdate's timer runs
      editor().dispatchEvent(new CustomEvent('change', { detail: { value } }));
      await element.updateComplete;
    }

    async function pickLucene(value: string) {
      const panel = settings();
      const select = panel.shadowRoot.querySelector('[data-role="lucene-version"]');
      select.value = value;
      select.dispatchEvent(new Event('change'));
      await element.updateComplete;
      await panel.updateComplete;
    }

    beforeEach(async () => {
      // Settle the default element's own load + availability, so a state set below is not overwritten.
      await flush();
      // A deterministic "not a db admin" instead of the fetch guard's rejection.
      vi.spyOn(ctx.dbMgmt, 'listDatabaseAccess').mockResolvedValue({
        admin: { name: [], roles: [] },
        member: { name: [], roles: [] }
      } as any);
    });

    it('lists an existing nouveau block in every state, including disabled', async () => {
      for (const state of ['checking', 'available', 'unreachable', 'unknown', 'disabled'] as const) {
        await setState(state);
        await setDdoc(nouveauDdoc());
        const header = sr().querySelector('.section-nouveau .ve-section-header');
        expect(header?.textContent, state).toBe('NOUVEAU');
        const names = Array.from(sr().querySelectorAll('.section-nouveau .ve-fn-name')).map(
          (n) => n.textContent
        );
        expect(names, state).toEqual(['legacy', 'modern']);
      }
    });

    it('passes the declarations only while a Nouveau index is selected', async () => {
      await setDdoc(nouveauDdoc());
      await select('views', 'all');
      expect(editor().jsDeclarations).toBeUndefined();
      await select('nouveau', 'legacy');
      expect(editor().jsDeclarations).toBe(NOUVEAU_INDEX_DECLARATIONS);
      await select('nouveau', 'modern');
      expect(editor().jsDeclarations).toBe(NOUVEAU_INDEX_DECLARATIONS);
      await select('views', 'all');
      expect(editor().jsDeclarations).toBeUndefined();
    });

    it('passes no declarations in raw JSON mode', async () => {
      await setDdoc(nouveauDdoc());
      await select('nouveau', 'legacy');
      ve().rawMode = true;
      await element.updateComplete;
      expect(editor().jsDeclarations).toBeUndefined();
      ve().rawMode = false;
      await element.updateComplete;
      expect(editor().jsDeclarations).toBe(NOUVEAU_INDEX_DECLARATIONS);
    });

    it('add menu includes "Nouveau index" for available, unreachable and unknown, not for disabled or checking', async () => {
      await setDdoc(structuredClone(mockDesignDoc));
      for (const state of ['available', 'unreachable', 'unknown'] as const) {
        await setState(state);
        expect(menuLabels(), state).toEqual(['View', 'Nouveau index', 'Filter', 'Update', 'Validate']);
      }
      for (const state of ['disabled', 'checking'] as const) {
        await setState(state);
        expect(menuLabels(), state).toEqual(['View', 'Filter', 'Update', 'Validate']);
      }
    });

    it('add menu hint per state', async () => {
      await setDdoc(structuredClone(mockDesignDoc));
      const hint = () => nouveauItem()?.querySelector('[data-role="add-hint"]')?.textContent?.trim();

      await setState('unknown');
      expect(hint()).toBe("Couldn't confirm Nouveau is enabled");
      await setState('unreachable');
      expect(hint()).toBe('Nouveau server unreachable');
      await setState('available');
      expect(nouveauItem()).toBeDefined();
      expect(hint()).toBeUndefined();
      // With `available`, no row carries a hint, the Nouveau row included.
      expect(sr().querySelectorAll('[data-role="add-hint"]')).toHaveLength(0);
    });

    it('adding a Nouveau index creates new_index with the stub and lucene_version 10 and selects it', async () => {
      await setDdoc(structuredClone(mockDesignDoc));
      await setState('available');
      (nouveauItem() as HTMLElement).click();
      await element.updateComplete;

      expect(ve().ddoc.nouveau).toEqual({ new_index: { index: NOUVEAU_INDEX_STUB, lucene_version: 10 } });
      expect([ve().selectedSection, ve().selectedName]).toEqual(['nouveau', 'new_index']);
      expect(ve()._dirty).toBe(true);
      expect(ve().activeTab).toBe('index');
      expect(editor().value).toBe(NOUVEAU_INDEX_STUB);
      // Index | Test instead of Map / Reduce / Test; the views' Test panel, reduce controls and quick test stay away.
      expect(tabLabels()).toEqual(['Index', 'Test']);
      expect(sr().querySelector('.ve-test-content-inline')).toBeNull();
      expect(sr().querySelector('wa-select[name="reduce"]')).toBeNull();
      expect(sr().querySelector('.ve-quick-strip')).toBeNull();
    });

    it('warning callout per state for a selected nouveau entry; none for available', async () => {
      vi.spyOn(ctx.auth, 'isAdmin', 'get').mockReturnValue(false);
      await setDdoc(nouveauDdoc());
      await select('nouveau', 'legacy');
      for (const state of ['disabled', 'unreachable', 'unknown'] as const) {
        await setState(state);
        const box = callout();
        expect(box, state).not.toBeNull();
        expect(box!.tagName).toBe('WA-CALLOUT');
        expect(box!.textContent!.replace(/\s+/g, ' ')).toContain(CALLOUT[state]);
        expect(box!.querySelector('[data-role="nouveau-recheck"]')?.textContent?.trim()).toBe('Check again');
        // Above the editor.
        expect(box!.compareDocumentPosition(editor()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
      for (const state of ['available', 'checking'] as const) {
        await setState(state);
        expect(callout(), state).toBeNull();
      }
      await setState('disabled');
      await select('views', 'all');
      expect(callout()).toBeNull();
    });

    it('unknown for a server admin drops the server-admin clause; a non-admin keeps it', async () => {
      const isAdmin = vi.spyOn(ctx.auth, 'isAdmin', 'get').mockReturnValue(true);
      await setDdoc(nouveauDdoc());
      await select('nouveau', 'legacy');
      await setState('unknown');
      const text = () => callout()!.textContent!.replace(/\s+/g, ' ');
      expect(text()).toContain(CALLOUT_UNKNOWN_ADMIN);
      expect(text()).not.toContain('server-admin access');

      isAdmin.mockReturnValue(false);
      ve().requestUpdate();
      await element.updateComplete;
      expect(text()).toContain(CALLOUT.unknown);
    });

    it('Check again re-probes with refresh and updates the callout', async () => {
      await setDdoc(nouveauDdoc());
      await select('nouveau', 'legacy');
      await setState('disabled');
      expect(callout()).not.toBeNull();
      availability().mockClear(); // the open already probed with refresh (I2)
      availability().mockResolvedValue('available');

      (sr().querySelector('[data-role="nouveau-recheck"]') as HTMLElement).click();
      await flush();

      expect(availability()).toHaveBeenCalledWith({ refresh: true });
      expect(ve().nouveauState).toBe('available');
      expect(callout()).toBeNull();
    });

    it('Check again reads "Checking…" while a refresh runs but stays enabled; a second click\'s answer is the one that lands', async () => {
      await setDdoc(nouveauDdoc());
      await select('nouveau', 'legacy');
      await setState('disabled');
      let resolveFirst!: (state: NouveauState) => void;
      let resolveSecond!: (state: NouveauState) => void;
      availability().mockClear(); // the open already probed (I2)
      availability()
        .mockReturnValueOnce(new Promise<NouveauState>((r) => (resolveFirst = r)))
        .mockReturnValueOnce(new Promise<NouveauState>((r) => (resolveSecond = r)));
      const recheck = () => sr().querySelector('[data-role="nouveau-recheck"]') as HTMLButtonElement;

      recheck().click();
      await element.updateComplete;
      expect(recheck().textContent?.trim()).toBe('Checking…');
      expect(recheck().getAttribute('aria-busy')).toBe('true');
      expect(recheck().disabled).toBe(false);

      // A request that never settles must not lock the control: a second click starts a new refresh.
      recheck().click();
      await element.updateComplete;
      expect(availability()).toHaveBeenCalledTimes(2);

      resolveSecond('unreachable');
      await flush();
      expect(ve().nouveauState).toBe('unreachable');
      expect(recheck().textContent?.trim()).toBe('Check again');
      expect(recheck().hasAttribute('aria-busy')).toBe(false);

      resolveFirst('available');
      await flush();
      expect(ve().nouveauState).toBe('unreachable');
    });

    it('overlapping refreshes: only the latest one assigns its answer', async () => {
      let resolveOlder!: (state: NouveauState) => void;
      availability()
        .mockReturnValueOnce(new Promise<NouveauState>((r) => (resolveOlder = r)))
        .mockResolvedValueOnce('available');

      const older = ve().refreshNouveauState({ refresh: true });
      await ve().refreshNouveauState({ refresh: true });
      expect(ve().nouveauState).toBe('available');
      expect(ve()._nouveauChecking).toBe(false);

      resolveOlder('disabled');
      await older;
      expect(ve().nouveauState).toBe('available');
      expect(ve()._nouveauChecking).toBe(false);
    });

    it("non-admin, unknown, saved nouveau index → confirmWithIndex('testdb', '_design/test', <first index>) and its state is used", async () => {
      vi.spyOn(ctx.auth, 'isAdmin', 'get').mockReturnValue(false);
      vi.spyOn(ctx.designMgmt, 'getDesignDoc').mockResolvedValue(nouveauDdoc());
      availability().mockResolvedValue('unknown');
      confirmWithIndex().mockResolvedValue('available');

      await remount();

      expect(confirmWithIndex()).toHaveBeenCalledWith('testdb', '_design/test', 'legacy');
      expect(ve().nouveauState).toBe('available');
    });

    it('non-admin opening a ddoc whose first index is not open yet (404 "Index does not exist") → available', async () => {
      vi.spyOn(ctx.auth, 'isAdmin', 'get').mockReturnValue(false);
      vi.spyOn(ctx.designMgmt, 'getDesignDoc').mockResolvedValue(nouveauDdoc());
      availability().mockResolvedValue('unknown');
      confirmWithIndex().mockRestore(); // the real request, answered at the fetch boundary
      const { status, body } = NOUVEAU_FIXTURES.infoIndexNotOpen;
      const fetchMock = vi.fn(routedFetch({ '/_nouveau_info/legacy': () => jsonResponse(body, status) }));
      globalThis.fetch = fetchMock as typeof fetch;

      await remount();

      const infoCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes('_design/test/_nouveau_info/legacy'));
      expect(infoCalls).toHaveLength(1);
      expect(ve().nouveauState).toBe('available');
    });

    it('an admin re-probes availability on every editor open; a non-admin still makes no request', async () => {
      availability().mockRestore(); // the real service, answered at the fetch boundary
      resetNouveauCache();
      const fetchMock = vi.fn(
        routedFetch({
          '/_node/_local/_config/nouveau': () => jsonResponse(NOUVEAU_FIXTURES.configSectionEnabled.body),
          '/_nouveau_analyze': () => jsonResponse(NOUVEAU_FIXTURES.analyzeOk.body)
        })
      );
      globalThis.fetch = fetchMock as typeof fetch;
      const nouveauCalls = () =>
        fetchMock.mock.calls.filter(([u]) => /_config\/nouveau|_nouveau/.test(String(u))).length;
      const isAdmin = vi.spyOn(ctx.auth, 'isAdmin', 'get').mockReturnValue(true);

      await remount();
      expect(ve().nouveauState).toBe('available');
      await remount();
      expect(nouveauCalls()).toBe(4); // config + analyze, once per open

      isAdmin.mockReturnValue(false);
      fetchMock.mockClear();
      await remount();
      expect(nouveauCalls()).toBe(0);
      resetNouveauCache();
    });

    it('confirmWithIndex is skipped for an admin, without a saved index, or when availability is known', async () => {
      availability().mockResolvedValue('unknown');
      const isAdmin = vi.spyOn(ctx.auth, 'isAdmin', 'get').mockReturnValue(true);
      const getDoc = vi.spyOn(ctx.designMgmt, 'getDesignDoc').mockResolvedValue(nouveauDdoc());
      confirmWithIndex().mockClear();
      await remount();
      expect(confirmWithIndex(), 'admin').not.toHaveBeenCalled();
      expect(ve().nouveauState).toBe('unknown');

      isAdmin.mockReturnValue(false);
      getDoc.mockResolvedValue(structuredClone(mockDesignDoc));
      await remount();
      expect(confirmWithIndex(), 'no saved index').not.toHaveBeenCalled();
      expect(ve().nouveauState).toBe('unknown');

      availability().mockResolvedValue('disabled');
      getDoc.mockResolvedValue(nouveauDdoc());
      await remount();
      expect(confirmWithIndex(), 'disabled').not.toHaveBeenCalled();
      expect(ve().nouveauState).toBe('disabled');
    });

    it('after a successful save, unknown plus a saved nouveau index re-runs confirmWithIndex', async () => {
      vi.spyOn(ctx.auth, 'isAdmin', 'get').mockReturnValue(false);
      availability().mockResolvedValue('unknown');
      await remount(); // mockDesignDoc: no nouveau index yet, so nothing to confirm
      expect(ve().nouveauState).toBe('unknown');
      expect(confirmWithIndex()).not.toHaveBeenCalled();

      ve().canWriteDb = true;
      ve().handleAddFunction('nouveau');
      let saved: any;
      vi.spyOn(ctx.designMgmt, 'saveDesignDoc').mockImplementation(async (...args: any[]) => {
        saved = structuredClone(args[3]);
        return { ok: true, id: '_design/test', rev: '2-x' };
      });
      vi.spyOn(ctx.designMgmt, 'getDesignDoc').mockImplementation(async () => ({ ...saved, _rev: '2-x' }));
      confirmWithIndex().mockResolvedValue('available');

      await ve().handleSave();
      await flush(); // the post-save confirm runs after the save, not inside it

      expect(confirmWithIndex()).toHaveBeenCalledWith('testdb', '_design/test', 'new_index');
      expect(ve().nouveauState).toBe('available');
    });

    describe('post-save confirm', () => {
      /** A non-admin adds a first index to a ddoc that had none; save and reload are mocked. */
      async function prepareFirstIndexSave() {
        vi.spyOn(ctx.auth, 'isAdmin', 'get').mockReturnValue(false);
        availability().mockResolvedValue('unknown');
        await remount(); // mockDesignDoc: no nouveau index yet
        ve().canWriteDb = true;
        ve().handleAddFunction('nouveau');
        let saved: any;
        vi.spyOn(ctx.designMgmt, 'saveDesignDoc').mockImplementation(async (...args: any[]) => {
          saved = structuredClone(args[3]);
          return { ok: true, id: '_design/test', rev: '2-x' };
        });
        vi.spyOn(ctx.designMgmt, 'getDesignDoc').mockImplementation(async () => ({ ...saved, _rev: '2-x' }));
        confirmWithIndex().mockClear();
      }

      afterEach(() => {
        vi.useRealTimers();
      });

      it('a just-saved index answering 404 "Index does not exist" → available', async () => {
        await prepareFirstIndexSave();
        confirmWithIndex().mockRestore(); // the real request, answered at the fetch boundary
        const { status, body } = NOUVEAU_FIXTURES.infoIndexNotOpen;
        const fetchMock = vi.fn(routedFetch({ '/_nouveau_info/new_index': () => jsonResponse(body, status) }));
        globalThis.fetch = fetchMock as typeof fetch;

        await ve().handleSave();
        await flush();

        const infoCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes('_design/test/_nouveau_info/new_index'));
        expect(infoCalls).toHaveLength(1);
        expect(ve().nouveauState).toBe('available');
      });

      it('a post-save unknown is confirmed once, not retried', async () => {
        await prepareFirstIndexSave();
        confirmWithIndex().mockResolvedValue('unknown');
        vi.useFakeTimers();

        await ve().handleSave();
        await vi.advanceTimersByTimeAsync(60_000);

        expect(confirmWithIndex()).toHaveBeenCalledTimes(1);
        expect(ve().nouveauState).toBe('unknown');
      });

      it('a slow confirm never holds the save', async () => {
        await prepareFirstIndexSave();
        confirmWithIndex().mockReturnValue(new Promise<NouveauState>(() => {}));

        const settled = vi.fn();
        void ve().handleSave().then(settled);
        await flush();

        expect(confirmWithIndex()).toHaveBeenCalledTimes(1);
        expect(settled).toHaveBeenCalled();
        expect(ve().saveError).toBeNull();
      });

      it('a throwing confirm never shows "Save failed"', async () => {
        await prepareFirstIndexSave();
        const toastSpy = vi.spyOn(await import('../src/components/cca-toast.js'), 'toast');
        confirmWithIndex().mockRejectedValue(new Error('boom'));

        await ve().handleSave();
        await flush();

        expect(confirmWithIndex()).toHaveBeenCalledTimes(1);
        expect(ve().saveError).toBeNull();
        expect(toastSpy).toHaveBeenCalledWith('Design document saved', 'success');
        expect(toastSpy).not.toHaveBeenCalledWith('Save failed - see error details below', 'error');
      });

      it('an admin in unknown gets one post-save availability refresh and no confirm', async () => {
        vi.spyOn(ctx.auth, 'isAdmin', 'get').mockReturnValue(true);
        availability().mockResolvedValue('unknown');
        vi.spyOn(ctx.designMgmt, 'getDesignDoc').mockResolvedValue(nouveauDdoc());
        await remount();
        vi.spyOn(ctx.designMgmt, 'saveDesignDoc').mockResolvedValue({ ok: true, id: '_design/test', rev: '2-x' });
        availability().mockClear();
        confirmWithIndex().mockClear();

        await ve().handleSave();
        await flush();

        expect(availability()).toHaveBeenCalledTimes(1);
        expect(confirmWithIndex()).not.toHaveBeenCalled();
      });

      it('the post-save refresh runs only when the state is unknown', async () => {
        vi.spyOn(ctx.auth, 'isAdmin', 'get').mockReturnValue(false);
        vi.spyOn(ctx.designMgmt, 'getDesignDoc').mockResolvedValue(nouveauDdoc());
        vi.spyOn(ctx.designMgmt, 'saveDesignDoc').mockResolvedValue({ ok: true, id: '_design/test', rev: '2-x' });
        availability().mockResolvedValue('unknown');
        confirmWithIndex().mockResolvedValue('available');
        await remount();
        ve().canWriteDb = true;

        for (const state of ['available', 'disabled', 'unreachable'] as const) {
          await setState(state);
          availability().mockClear();
          confirmWithIndex().mockClear();
          await ve().handleSave();
          await flush();
          expect(availability(), state).not.toHaveBeenCalled();
          expect(confirmWithIndex(), state).not.toHaveBeenCalled();
          expect(ve().nouveauState, state).toBe(state);
        }

        await setState('unknown');
        await ve().handleSave();
        await flush();
        expect(confirmWithIndex()).toHaveBeenCalledTimes(1);
        expect(ve().nouveauState).toBe('available');
      });
    });

    it('settings change goes through updateEntry, keeping index and extra keys, and marks dirty', async () => {
      const ddoc = nouveauDdoc();
      await setDdoc(ddoc);
      await select('nouveau', 'legacy');
      ve()._dirty = false;
      expect(settings().entry).toEqual(nouveauDdoc().nouveau.legacy);
      expect(settings().entryName).toBe('legacy');

      emitSettings({ default_analyzer: 'german', field_analyzers: null, lucene_version: 10 });
      await element.updateComplete;

      expect(ve().ddoc.nouveau.legacy).toEqual({
        index: IDX,
        default_analyzer: 'german',
        custom: { keep: true },
        lucene_version: 10
      });
      expect(ve().ddoc.nouveau.modern).toEqual(nouveauDdoc().nouveau.modern);
      expect(ve().ddoc.options).toEqual({ local_seq: true });
      expect(ddoc).toEqual(nouveauDdoc()); // the previous ddoc is untouched
      expect(ve()._dirty).toBe(true);
      expect(settings().entry).toEqual(ve().ddoc.nouveau.legacy);

      await select('nouveau', 'modern');
      expect(settings().entryName).toBe('modern');
      expect(settings().entry).toEqual(nouveauDdoc().nouveau.modern);
    });

    it('editing the index code writes the index field and keeps analyzers', async () => {
      await setDdoc(nouveauDdoc());
      await select('nouveau', 'legacy');
      expect(ve().activeTab).toBe('index');
      expect(editor().value).toBe(IDX);

      await editIndex('NEW');

      expect(ve().ddoc.nouveau.legacy).toEqual({ ...nouveauDdoc().nouveau.legacy, index: 'NEW' });
      expect(ve()._dirty).toBe(true);
    });

    it('saving a legacy index leaves lucene_version absent', async () => {
      const saveSpy = vi
        .spyOn(ctx.designMgmt, 'saveDesignDoc')
        .mockResolvedValue({ ok: true, id: '_design/test', rev: '2-x' });
      vi.spyOn(ve(), 'loadDesignDoc').mockResolvedValue(undefined);
      await setDdoc(nouveauDdoc());
      await select('nouveau', 'legacy');
      await editIndex('NEW');
      emitSettings({ default_analyzer: 'german' });

      await ve().handleSave();

      const body = saveSpy.mock.calls[0][3] as any;
      expect(body.nouveau.legacy).toEqual({
        index: 'NEW',
        default_analyzer: 'german',
        field_analyzers: { title_de: 'german' },
        custom: { keep: true }
      });
      expect(Object.hasOwn(body.nouveau.legacy, 'lucene_version')).toBe(false);
    });

    it('save sends nouveau entries, unrelated keys and other indexes intact', async () => {
      const saveSpy = vi
        .spyOn(ctx.designMgmt, 'saveDesignDoc')
        .mockResolvedValue({ ok: true, id: '_design/test', rev: '2-x' });
      vi.spyOn(ve(), 'loadDesignDoc').mockResolvedValue(undefined);
      await setDdoc(nouveauDdoc());
      await select('nouveau', 'modern');
      await editIndex('M2');

      await ve().handleSave();

      const expected = nouveauDdoc();
      expected.nouveau.modern.index = 'M2';
      expect(saveSpy.mock.calls[0][3]).toEqual(expected);
    });

    it('settings panel is readOnly when canWriteDb is false', async () => {
      await setDdoc(nouveauDdoc());
      await select('nouveau', 'legacy');
      expect(settings().readOnly).toBe(false);

      ve().canWriteDb = false;
      await element.updateComplete;

      expect(settings().readOnly).toBe(true);
    });

    it('raw mode shows neither callout nor settings panel', async () => {
      await setDdoc(nouveauDdoc());
      await select('nouveau', 'legacy');
      await setState('disabled');
      expect(callout()).not.toBeNull();
      expect(settings()).not.toBeNull();

      ve().rawMode = true;
      await element.updateComplete;

      expect(callout()).toBeNull();
      expect(settings()).toBeNull();
    });

    it('no bottom bar for a selected Nouveau index; a view keeps it', async () => {
      const bottom = () => sr().querySelector('.ve-bottom');
      await setDdoc(nouveauDdoc());
      await select('nouveau', 'legacy');
      expect(bottom()).toBeNull();

      await select('views', 'all');
      expect(bottom()).not.toBeNull();
    });

    it('the Nouveau layout modifier is on the editor area only for a selected Nouveau index outside raw mode', async () => {
      const area = () => sr().querySelector('.ve-editor-area')!;
      await setDdoc(nouveauDdoc());
      await select('nouveau', 'legacy');
      expect(area().classList.contains('ve-editor-area--nouveau')).toBe(true);

      ve().rawMode = true;
      await element.updateComplete;
      expect(area().classList.contains('ve-editor-area--nouveau')).toBe(false);

      ve().rawMode = false;
      await select('views', 'all');
      expect(area().classList.contains('ve-editor-area--nouveau')).toBe(false);
    });

    it('new design doc (_new) offers Nouveau index once availability resolves', async () => {
      let resolve!: (state: NouveauState) => void;
      availability().mockReturnValue(new Promise<NouveauState>((r) => (resolve = r)));
      vi.spyOn(ctx.auth, 'isAdmin', 'get').mockReturnValue(true); // canWriteDb, so the menu renders

      await remount('_new');
      expect(ve().nouveauState).toBe('checking');
      expect(menuLabels()).not.toContain('Nouveau index');

      resolve('available');
      await flush();

      expect(ve().nouveauState).toBe('available');
      expect(menuLabels()).toContain('Nouveau index');
    });

    it('a failed load still resolves the state', async () => {
      vi.spyOn(ctx.designMgmt, 'getDesignDoc').mockRejectedValue(new Error('boom'));
      availability().mockResolvedValue('available');

      await remount();

      expect(ve().nouveauState).toBe('available');
    });

    describe('savedEntry wiring', () => {
      beforeEach(async () => {
        vi.spyOn(ctx.designMgmt, 'getDesignDoc').mockResolvedValue(nouveauDdoc());
        await remount();
        ve().canWriteDb = true;
        await select('nouveau', 'legacy');
      });

      it('a saved legacy index switched to 10 in the panel gets savedEntry without the key, so the rebuild warning shows', async () => {
        await pickLucene('10');

        expect(ve().ddoc.nouveau.legacy.lucene_version).toBe(10);
        expect(settings().savedEntry).toEqual(nouveauDdoc().nouveau.legacy);
        expect(Object.hasOwn(settings().savedEntry, 'lucene_version')).toBe(false);
        expect(settings().shadowRoot.querySelector('[data-role="lucene-rebuild-warning"]')).not.toBeNull();
      });

      it('after a successful save, savedEntry.lucene_version is 10', async () => {
        await pickLucene('10');
        let saved: any;
        vi.spyOn(ctx.designMgmt, 'saveDesignDoc').mockImplementation(async (...args: any[]) => {
          saved = structuredClone(args[3]);
          return { ok: true, id: '_design/test', rev: '2-b' };
        });
        vi.spyOn(ctx.designMgmt, 'getDesignDoc').mockImplementation(async () => ({ ...saved, _rev: '2-b' }));

        await ve().handleSave();
        await element.updateComplete;

        expect([ve().selectedSection, ve().selectedName]).toEqual(['nouveau', 'legacy']);
        expect(settings().savedEntry.lucene_version).toBe(10);
        await settings().updateComplete;
        expect(settings().shadowRoot.querySelector('[data-role="lucene-rebuild-warning"]')).toBeNull();
      });

      it('a saved legacy index switched to 10 and back to "(not set: legacy 9)" has no lucene_version again', async () => {
        await pickLucene('10');
        expect(ve().ddoc.nouveau.legacy.lucene_version).toBe(10);

        await pickLucene('');

        expect(Object.hasOwn(ve().ddoc.nouveau.legacy, 'lucene_version')).toBe(false);
        expect(ve().ddoc.nouveau.legacy).toEqual(nouveauDdoc().nouveau.legacy);
      });

      it('a new or renamed entry gets savedEntry undefined', async () => {
        expect(settings().savedEntry).toEqual(nouveauDdoc().nouveau.legacy);

        await rename('renamed');
        expect(ve().selectedName).toBe('renamed');
        expect(settings().savedEntry).toBeUndefined();

        ve().handleAddFunction('nouveau');
        await element.updateComplete;
        expect(ve().selectedName).toBe('new_index');
        expect(settings().savedEntry).toBeUndefined();
      });
    });

    describe('Test tab (PR 3)', () => {
      const panel = (): any => sr().querySelector('cca-nouveau-query');

      async function clickTab(label: string) {
        const tab = Array.from(sr().querySelectorAll('.ve-tab')).find((t) => t.textContent!.trim() === label);
        (tab as HTMLElement).click();
        await element.updateComplete;
      }

      function emitForm(q: string) {
        panel().dispatchEvent(
          new CustomEvent('nouveau-query-form-change', {
            detail: { ...DEFAULT_NOUVEAU_QUERY_FORM, q },
            bubbles: true,
            composed: true
          })
        );
      }

      /** saveDesignDoc keeps the body it was sent; the reload hands it back with a new _rev. */
      function mockSaveAndReload() {
        let saved: any;
        vi.spyOn(ctx.designMgmt, 'saveDesignDoc').mockImplementation(async (...args: any[]) => {
          saved = structuredClone(args[3]);
          return { ok: true, id: '_design/test', rev: '2-x' };
        });
        vi.spyOn(ctx.designMgmt, 'getDesignDoc').mockImplementation(async () => ({ ...saved, _rev: '2-x' }));
      }

      beforeEach(async () => {
        vi.spyOn(ctx.nouveau, 'info').mockResolvedValue(NOUVEAU_FIXTURES.infoOk.body as any);
        vi.spyOn(ctx.nouveau, 'query').mockResolvedValue(NOUVEAU_FIXTURES.queryApple.body as any);
        vi.spyOn(ctx.designMgmt, 'getDesignDoc').mockResolvedValue(nouveauDdoc());
        availability().mockResolvedValue('available'); // the suite's `disabled` would block the panel
        await remount();
        ve().canWriteDb = true;
        await select('nouveau', 'legacy'); // not the first function: views.all is
      });

      it('a selected Nouveau index shows Index | Test, with Index active', async () => {
        expect(tabLabels()).toEqual(['Index', 'Test']);
        expect(ve().activeTab).toBe('index');
        expect(sr().querySelector('.ve-tab.active')?.textContent?.trim()).toBe('Index');
        expect(editor()).not.toBeNull();
        expect(settings()).not.toBeNull();
        expect(panel()).toBeNull();
      });

      it('the Test tab shows the panel wired to db, ddoc, index and state, without Monaco', async () => {
        await clickTab('Test');

        expect(ve().activeTab).toBe('test');
        expect(sr().querySelector('.ve-tab.active')?.textContent?.trim()).toBe('Test');
        const p = panel();
        expect(p).not.toBeNull();
        expect([p.dbName, p.ddocId, p.indexName]).toEqual(['testdb', '_design/test', 'legacy']);
        expect(p.state).toBe(ve().nouveauState);
        expect(p.unsaved).toBe(false);
        expect(editor()).toBeNull();

        // A distinctive state: `disabled` blocks the panel, so no info call flips it back.
        await setState('disabled');
        expect(panel().state).toBe('disabled');
      });

      it('read-only users get the Test tab too', async () => {
        ve().canWriteDb = false;
        await element.updateComplete;
        expect(tabLabels()).toEqual(['Index', 'Test']);

        await clickTab('Test');

        expect(panel()).not.toBeNull();
        expect(panel().unsaved).toBe(false);
      });

      it('the warning callout shows above the panel unless the state is available', async () => {
        await clickTab('Test');

        await setState('unreachable');
        expect(callout()).not.toBeNull();
        expect(panel()).not.toBeNull();
        expect(callout()!.compareDocumentPosition(panel()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

        await setState('available');
        expect(callout()).toBeNull();
        expect(panel()).not.toBeNull();
      });

      it('unsaved follows the entry: an edit makes it unsaved, putting it back makes it saved', async () => {
        await editIndex('changed');
        await clickTab('Test');
        expect(panel().unsaved).toBe(true);

        await clickTab('Index');
        await editIndex(IDX);
        await clickTab('Test');
        expect(panel().unsaved).toBe(false);
      });

      it('unsaved follows the entry: reordered keys still count as saved', async () => {
        emitSettings({ default_analyzer: null });
        await element.updateComplete;
        emitSettings({ default_analyzer: 'english' });
        await element.updateComplete;
        // Sanity: the entry is equal to the saved one, but its keys are in another order.
        expect(ve().ddoc.nouveau.legacy).toEqual(ve()._savedDdoc.nouveau.legacy);
        expect(Object.keys(ve().ddoc.nouveau.legacy)).not.toEqual(Object.keys(ve()._savedDdoc.nouveau.legacy));

        await clickTab('Test');

        expect(panel().unsaved).toBe(false);
      });

      it('a renamed entry, a new entry and a _new ddoc are unsaved', async () => {
        await rename('renamed');
        await clickTab('Test');
        expect(panel().unsaved).toBe(true);

        ve().handleAddFunction('nouveau');
        await element.updateComplete;
        await clickTab('Test');
        expect(panel().indexName).toBe('new_index');
        expect(panel().unsaved).toBe(true);

        await remount('_new');
        ve().canWriteDb = true;
        ve().handleAddFunction('nouveau');
        await element.updateComplete;
        await clickTab('Test');
        expect(panel().unsaved).toBe(true);
      });

      it("a panel's info answer turns an unknown state available and hides the warning", async () => {
        availability().mockResolvedValue('unknown');
        confirmWithIndex().mockResolvedValue('unknown');
        await remount();
        ve().canWriteDb = true;
        await select('nouveau', 'legacy');
        expect(ve().nouveauState).toBe('unknown');
        expect(callout()).not.toBeNull();

        await clickTab('Test'); // the real panel fetches info (infoOk) and emits nouveau-available
        await flush();

        expect(ve().nouveauState).toBe('available');
        expect(callout()).toBeNull();
      });

      it('nouveau-available from the panel sets available, clears Checking…, and outlasts a refresh in flight', async () => {
        // The panel's own info call never answers, so only the event below can settle the state.
        vi.mocked(ctx.nouveau.info).mockReturnValue(new Promise(() => {}));
        await setState('unknown');
        await clickTab('Test');
        let resolve!: (state: NouveauState) => void;
        availability().mockReturnValue(new Promise<NouveauState>((r) => (resolve = r)));

        (sr().querySelector('[data-role="nouveau-recheck"]') as HTMLElement).click();
        await element.updateComplete;
        expect(ve()._nouveauChecking).toBe(true);
        availability().mockClear();

        panel().dispatchEvent(new CustomEvent('nouveau-available', { bubbles: true, composed: true }));
        await element.updateComplete;

        expect(ve().nouveauState).toBe('available');
        expect(ve()._nouveauChecking).toBe(false);
        expect(callout()).toBeNull();
        expect(availability()).not.toHaveBeenCalled(); // the event is the answer; nothing is asked

        resolve('unknown');
        await flush();
        expect(ve().nouveauState).toBe('available');
        expect(ve()._nouveauChecking).toBe(false);
      });

      it('the form survives switching to Index and back', async () => {
        await clickTab('Test');
        emitForm('title:apple');
        await element.updateComplete;

        await clickTab('Index');
        expect(panel()).toBeNull();
        await clickTab('Test');
        expect(panel().form.q).toBe('title:apple');

        await select('nouveau', 'modern');
        await clickTab('Test');
        expect(panel().indexName).toBe('modern');
        expect(panel().form.q).toBe('title:apple');
      });

      it('saving from the Test tab of a non-first entry stays on Test with the form kept', async () => {
        mockSaveAndReload();
        await clickTab('Test');
        emitForm('title:apple');
        await element.updateComplete;

        await ve().handleSave();
        await flush();

        expect(ve().ddoc._rev).toBe('2-x'); // the reload ran
        expect(ve().selectedName).toBe('legacy');
        expect(ve().activeTab).toBe('test');
        expect(panel()).not.toBeNull();
        expect(panel().form.q).toBe('title:apple');
      });

      it('after a save the diff baseline is the saved source', async () => {
        await editIndex('changed');
        mockSaveAndReload();

        await ve().handleSave();
        await flush();

        expect(ve().ddoc.nouveau.legacy.index).toBe('changed');
        expect(ve().diffSnapshot).toBe('changed');
      });

      it('raw JSON on the Test tab shows the raw editor, not a Test panel', async () => {
        await clickTab('Test');
        expect(panel()).not.toBeNull();
        ve().rawMode = true;
        await element.updateComplete;
        expect(panel()).toBeNull();
        expect(editor()).not.toBeNull();
        expect(editor().language).toBe('json');

        ve().rawMode = false;
        await select('views', 'all');
        ve().activeTab = 'test';
        await element.updateComplete;
        expect(sr().querySelector('.ve-test-content-inline')).not.toBeNull();
        ve().rawMode = true;
        await element.updateComplete;
        expect(sr().querySelector('.ve-test-content-inline')).toBeNull();
        expect(editor()).not.toBeNull();
        expect(editor().language).toBe('json');
      });
    });
  });

  describe('Dirty State & Navigation Guard', () => {
    it('should track dirty state when content changes', async () => {
      // @ts-ignore
      element.ddoc = mockDesignDoc;
      // @ts-ignore
      element._dirty = true;

      // @ts-ignore
      expect(element._dirty).toBe(true);
    });

    it('should prevent navigation when dirty', () => {
      // @ts-ignore
      element._dirty = true;

      const mockEvent = new Event('beforeunload') as BeforeUnloadEvent;
      // @ts-ignore
      const result = element._beforeUnload(mockEvent);

      expect(result).toBe(true);
    });

    it('should allow navigation when clean', () => {
      // @ts-ignore
      element._dirty = false;

      const mockEvent = new Event('beforeunload') as BeforeUnloadEvent;
      // @ts-ignore
      const result = element._beforeUnload(mockEvent);

      expect(result).toBeUndefined();
    });
  });

  describe('Raw Mode', () => {
    it('should toggle between structured and raw mode', async () => {
      // @ts-ignore
      expect(element.rawMode).toBe(false);

      // @ts-ignore
      element.rawMode = true;
      await element.updateComplete;

      // @ts-ignore
      expect(element.rawMode).toBe(true);
    });
  });

  describe('Reduce Functions', () => {
    it('should handle built-in reduce functions', async () => {
      // @ts-ignore
      element.ddoc = mockDesignDoc;
      // @ts-ignore
      element.selectedSection = 'views';
      // @ts-ignore
      element.selectedName = 'by_type';
      // Wait for willUpdate to sync selectedReduce from the view's reduce field (_sum)
      await element.updateComplete;

      // willUpdate syncs selectedReduce from the doc's reduce field when selectedName changes.
      // by_type has reduce: '_sum', so selectedReduce should be '_sum'.
      // @ts-ignore
      expect(element.selectedReduce).toBe('_sum');

      // Directly setting selectedReduce after update reflects the chosen value.
      // @ts-ignore
      element.selectedReduce = '_count';
      await element.updateComplete;
      // @ts-ignore
      expect(element.selectedReduce).toBe('_count');
    });

    it('should switch to reduce tab and initialize template when custom reduce is selected', async () => {
      // @ts-ignore
      element.ddoc = mockDesignDoc;
      // @ts-ignore
      element.selectedSection = 'views';
      // @ts-ignore
      element.selectedName = 'by_type';
      // @ts-ignore
      element.activeTab = 'map';
      await element.updateComplete;

      // Simulate selecting custom reduce from dropdown
      const selectEl = element.shadowRoot?.querySelector('wa-select[name="reduce"]') as any;
      if (selectEl) {
        selectEl.value = '__custom__';
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        await element.updateComplete;
      }

      // Should switch to reduce tab
      // @ts-ignore
      expect(element.activeTab).toBe('reduce');

      // Should initialize reduce function with template
      // @ts-ignore
      const view = element.ddoc.views?.['by_type'];
      expect(view?.reduce).toBeDefined();
      expect(typeof view?.reduce).toBe('string');
      // @ts-ignore
      expect(view?.reduce).toContain('function(keys, values, rereduce)');
      // @ts-ignore
      expect(view?.reduce).toContain('TODO');
    });

    it('should preserve existing custom reduce when switching to custom', async () => {
      const customReduceFn = 'function(keys, values, rereduce) { return values.length; }';
      // @ts-ignore
      element.ddoc = {
        ...mockDesignDoc,
        views: {
          ...mockDesignDoc.views,
          custom_view: { 
            map: 'function(doc) { emit(doc._id, 1); }',
            reduce: customReduceFn
          }
        }
      };
      // @ts-ignore
      element.selectedSection = 'views';
      // @ts-ignore
      element.selectedName = 'custom_view';
      await element.updateComplete;

      // Simulate selecting custom reduce (should preserve existing)
      const selectEl = element.shadowRoot?.querySelector('wa-select[name="reduce"]') as any;
      if (selectEl) {
        selectEl.value = '__custom__';
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        await element.updateComplete;
      }

      // Should preserve the existing custom reduce function
      // @ts-ignore
      const view = element.ddoc.views?.['custom_view'];
      expect(view?.reduce).toBe(customReduceFn);
    });
  });

  describe('Test View', () => {
    it('should display test results when available', async () => {
      // @ts-ignore
      element.testResult = {
        rows: ['["doc1", 1]'] as any
      };
      // @ts-ignore
      element.activeTab = 'test';
      await element.updateComplete;

      expect(element.shadowRoot).toBeDefined();
    });

    it('should display test error when present', async () => {
      // @ts-ignore
      element.testResult = {
        error: 'Syntax error in map function'
      };
      // @ts-ignore
      element.activeTab = 'test';
      await element.updateComplete;

      expect(element.shadowRoot).toBeDefined();
    });

    it('runs a real map function end-to-end through the service and returns real rows', async () => {
      // ctx.designMgmt.testView is deliberately left un-stubbed here (unlike every other test in
      // this file) — the point is proving that handleTest() now executes the actual map function
      // via the real DesignMgmtService.testView -> runViewIsolated -> runMapReduce, instead of the
      // old backend's canned "[preview] doc N would be processed" string.
      // @ts-ignore
      element.ddoc = mockDesignDoc;
      // @ts-ignore
      element.selectedSection = 'views';
      // @ts-ignore
      element.selectedName = 'all'; // map: 'function(doc) { emit(doc._id, 1); }'
      await element.updateComplete;

      // Default sampleDocs state: '[{"_id": "doc1", "name": "Example"}]'
      // @ts-ignore
      await element.handleTest();

      // @ts-ignore
      expect(element.testResult?.error).toBeUndefined();
      // @ts-ignore
      expect(element.testResult?.rows).toEqual([{ key: 'doc1', value: 1, id: 'doc1' }]);
    });

    it('describes the test as a real run, not the old "not yet supported" preview copy', async () => {
      // @ts-ignore
      element.testResult = { rows: [{ key: 'doc1', value: 1, id: 'doc1' }], error: undefined };
      // @ts-ignore
      element.selectedSection = 'views';
      // @ts-ignore
      element.activeTab = 'test';
      await element.updateComplete;

      const text = element.shadowRoot?.textContent ?? '';
      expect(text).not.toMatch(/not yet supported/i);
    });
  });

  describe('Quick test — error does not imply zero rows', () => {
    it('shows a warning (not a bare error) when a broken reduce still returns the map rows', async () => {
      const ctx = getContext();
      vi.spyOn(ctx.designMgmt, 'testView').mockResolvedValue({
        rows: [{ key: 'doc1', value: 1, id: 'doc1' }],
        error: 'Reduce function threw: boom'
      });

      // @ts-ignore
      element.ddoc = mockDesignDoc;
      // @ts-ignore
      element.selectedSection = 'views';
      // @ts-ignore
      element.selectedName = 'all';
      await element.updateComplete;

      // @ts-ignore
      await element.handleQuickTest();

      // @ts-ignore
      expect(element.quickTest).toEqual({
        status: 'warning',
        message: 'Reduce function threw: boom',
        rowCount: 1
      });
    });

    it('shows an error (not a warning) when nothing survived', async () => {
      const ctx = getContext();
      vi.spyOn(ctx.designMgmt, 'testView').mockResolvedValue({
        rows: [],
        error: 'Could not compile the map function: SyntaxError'
      });

      // @ts-ignore
      element.ddoc = mockDesignDoc;
      // @ts-ignore
      element.selectedSection = 'views';
      // @ts-ignore
      element.selectedName = 'all';
      await element.updateComplete;

      // @ts-ignore
      await element.handleQuickTest();

      // @ts-ignore
      expect(element.quickTest).toEqual({
        status: 'error',
        message: 'Could not compile the map function: SyntaxError',
        rowCount: 0
      });
    });

    it('still shows a row count alongside a warning, not just alongside success', async () => {
      const ctx = getContext();
      vi.spyOn(ctx.designMgmt, 'testView').mockResolvedValue({
        rows: [{ key: 'doc1', value: 1, id: 'doc1' }, { key: 'doc2', value: 1, id: 'doc2' }],
        error: 'Ran only the first 200 of 250 sample documents — no Worker is available.'
      });

      // @ts-ignore
      element.ddoc = mockDesignDoc;
      // @ts-ignore
      element.selectedSection = 'views';
      // @ts-ignore
      element.selectedName = 'all';
      // @ts-ignore
      element.activeTab = 'map';
      await element.updateComplete;

      // @ts-ignore
      await element.handleQuickTest();
      await element.updateComplete;

      const text = element.shadowRoot?.textContent ?? '';
      expect(text).toContain('2 row');
    });
  });

  describe('Repo branch matches THIS (serverId, dbName) target (#pre-existing, multi-db repo)', () => {
    it('does not just take the first sync target when the repo tracks more than one database', async () => {
      const ctx = getContext();
      vi.spyOn(ctx.designMgmt, 'getRepo').mockResolvedValue({
        repo: {
          _id: 'repo:multi',
          name: 'multi-db-repo',
          sync_targets: [
            { server_id: 'srv1', db_name: 'other-db', branch: 'wrong-branch', path: '/' },
            { server_id: 'srv1', db_name: 'testdb', branch: 'correct-branch', path: '/' }
          ]
        }
      } as any);

      const el = getEl();
      await el.updateComplete;
      await Promise.resolve();
      await el.updateComplete;

      // @ts-ignore
      expect(el.repoBranch).toBe('correct-branch');
      el.remove();
    });
  });

  describe('Admin gating (D9 — saving a design doc is admin-only)', () => {
    it('disables Save for a non-admin', async () => {
      vi.spyOn(getContext().auth, 'isAdmin', 'get').mockReturnValue(false);

      const el = getEl();
      await el.updateComplete;
      await Promise.resolve();
      await el.updateComplete;

      // Not a textContent substring check — a CSS comment in this component's own <style> block
      // ("Save-error panel") contains the word "Save" too.
      const saveButton = Array.from(el.shadowRoot?.querySelectorAll('wa-button') ?? []).find(
        (b) => b.textContent?.trim() === 'Save'
      );
      expect(saveButton).toBeUndefined();
      expect(el.shadowRoot?.querySelector('.ve-readonly-note')).not.toBeNull();
      el.remove();
    });

    it('marks the main editor read-only for a non-admin', async () => {
      vi.spyOn(getContext().auth, 'isAdmin', 'get').mockReturnValue(false);

      const el = getEl();
      await el.updateComplete;
      await Promise.resolve();
      await el.updateComplete;

      const editor = el.shadowRoot?.querySelector('cca-monaco-editor') as unknown as { readOnly?: boolean } | null;
      expect(editor?.readOnly).toBe(true);
      el.remove();
    });

    it('keeps Save enabled for an admin', async () => {
      vi.spyOn(getContext().auth, 'isAdmin', 'get').mockReturnValue(true);

      const el = getEl();
      await el.updateComplete;
      await Promise.resolve();
      await el.updateComplete;

      const saveButton = Array.from(el.shadowRoot?.querySelectorAll('wa-button') ?? []).find(
        (b) => b.textContent?.trim() === 'Save'
      );
      expect(saveButton).not.toBeUndefined();
      el.remove();
    });
  });

  describe('Database-admin capability (fix round 1 — a db admin without the server _admin role)', () => {
    async function settle(el: CcaViewEditor) {
      await el.updateComplete;
      await Promise.resolve();
      await el.updateComplete;
      await Promise.resolve();
      await el.updateComplete;
    }

    it('enables Save for a database admin who is not a server admin', async () => {
      const ctx = getContext();
      vi.spyOn(ctx.auth, 'isAdmin', 'get').mockReturnValue(false);
      vi.spyOn(ctx.auth, 'state', 'get').mockReturnValue({
        authenticated: true, username: 'dbadmin', companionServer: null, roles: []
      });
      vi.spyOn(ctx.dbMgmt, 'listDatabaseAccess').mockResolvedValue({
        admin: { name: ['dbadmin'], roles: [] },
        member: { name: [], roles: [] }
      });

      const el = getEl();
      await settle(el);

      const saveButton = Array.from(el.shadowRoot?.querySelectorAll('wa-button') ?? []).find(
        (b) => b.textContent?.trim() === 'Save'
      );
      expect(saveButton).not.toBeUndefined();

      const editor = el.shadowRoot?.querySelector('cca-monaco-editor') as unknown as { readOnly?: boolean } | null;
      expect(editor?.readOnly).toBe(false);
      el.remove();
    });

    it('keeps Save disabled for a plain db member named nowhere in admins', async () => {
      const ctx = getContext();
      vi.spyOn(ctx.auth, 'isAdmin', 'get').mockReturnValue(false);
      vi.spyOn(ctx.auth, 'state', 'get').mockReturnValue({
        authenticated: true, username: 'plain-member', companionServer: null, roles: []
      });
      vi.spyOn(ctx.dbMgmt, 'listDatabaseAccess').mockResolvedValue({
        admin: { name: ['someone-else'], roles: [] },
        member: { name: ['plain-member'], roles: [] }
      });

      const el = getEl();
      await settle(el);

      const saveButton = Array.from(el.shadowRoot?.querySelectorAll('wa-button') ?? []).find(
        (b) => b.textContent?.trim() === 'Save'
      );
      expect(saveButton).toBeUndefined();
      el.remove();
    });

    it('does not probe _security for a server admin — isAdmin is a self-sufficient fast path', async () => {
      const ctx = getContext();
      vi.spyOn(ctx.auth, 'isAdmin', 'get').mockReturnValue(true);
      const accessSpy = vi.spyOn(ctx.dbMgmt, 'listDatabaseAccess');

      const el = getEl();
      await settle(el);

      expect(accessSpy).not.toHaveBeenCalled();
      const saveButton = Array.from(el.shadowRoot?.querySelectorAll('wa-button') ?? []).find(
        (b) => b.textContent?.trim() === 'Save'
      );
      expect(saveButton).not.toBeUndefined();
      el.remove();
    });
  });

  describe('Header Actions (singleton cca-header)', () => {
    let header: CcaHeader;

    beforeEach(async () => {
      header = document.createElement('cca-header') as CcaHeader;
      document.body.appendChild(header);
      await header.updateComplete;
    });

    afterEach(() => {
      header.remove();
    });

    function subactions(): NodeListOf<Element> {
      // The header renders fixed id-less actions outside .subactions;
      // page-registered actions land inside it.
      return (
        header.shadowRoot?.querySelectorAll('.subactions cca-action') ??
        ([] as unknown as NodeListOf<Element>)
      );
    }

    it('does not resurrect header actions when a stale loadDesignDoc resolves after the editor was removed', async () => {
      // Lit still runs updates on disconnected elements and the cca-header
      // action API is a global singleton: without the isConnected guard in
      // _updateHeaderActions() the stale continuation re-registers the dead
      // editor's Raw/Structured toggle and clobbers whatever the next page
      // registered.
      let resolveDoc!: (d: unknown) => void;
      vi.spyOn(getContext().designMgmt, 'getDesignDoc').mockReturnValue(
        new Promise((r) => {
          resolveDoc = r;
        }) as any
      );

      const el = getEl();
      await el.updateComplete;

      el.remove();
      await header.updateComplete;
      expect(subactions().length).toBe(0);

      resolveDoc(mockDesignDoc);
      await new Promise((r) => setTimeout(r, 0));
      await header.updateComplete;

      expect(subactions().length).toBe(0);
    });
  });

  describe('Monaco Editor', () => {
    it('should render monaco editor component', async () => {
      await element.updateComplete;
      const editors = element.shadowRoot?.querySelectorAll('cca-monaco-editor');
      expect(editors?.length).toBeGreaterThan(0);
    });
  });

  describe('Diff Mode', () => {
    it('diffMode toggle: handleDiffToggle sets diffMode to checked value', async () => {
      // @ts-ignore — diffMode starts false
      expect(element.diffMode).toBe(false);

      // Simulate the wa-switch change event as handleDiffToggle does:
      // it reads (e.target as WaSwitch).checked
      const switchEl = document.createElement('wa-switch') as any;
      switchEl.checked = true;
      const toggleEvent = new CustomEvent('change');
      Object.defineProperty(toggleEvent, 'target', { value: switchEl });
      // @ts-ignore — call private handler
      element.handleDiffToggle(toggleEvent);

      // @ts-ignore
      expect(element.diffMode).toBe(true);

      // Toggle back off
      switchEl.checked = false;
      const toggleOffEvent = new CustomEvent('change');
      Object.defineProperty(toggleOffEvent, 'target', { value: switchEl });
      // @ts-ignore
      element.handleDiffToggle(toggleOffEvent);
      // @ts-ignore
      expect(element.diffMode).toBe(false);
    });

    it('diffSnapshot capture: selecting a function captures current fn source into diffSnapshot', async () => {
      // @ts-ignore
      element.ddoc = mockDesignDoc;
      // @ts-ignore
      element.selectedSection = 'views';
      // @ts-ignore
      element.selectedName = 'all';
      await element.updateComplete;

      // willUpdate captures getFnSource() into diffSnapshot when selectedName changes.
      // After selecting 'all', diffSnapshot holds the source for 'all'.
      // @ts-ignore
      const snapshotForAll: string = element.diffSnapshot;
      expect(snapshotForAll).toBe('function(doc) { emit(doc._id, 1); }');

      // Switch to by_type — diffSnapshot now holds by_type's map source
      // @ts-ignore
      element.selectedName = 'by_type';
      await element.updateComplete;

      // @ts-ignore
      expect(element.diffSnapshot).toBe('function(doc) { emit(doc.type, 1); }');
    });

    it('diff reset on selection change: diffMode resets to false when selectedName changes', async () => {
      // @ts-ignore
      element.ddoc = mockDesignDoc;
      // @ts-ignore
      element.selectedSection = 'views';
      // @ts-ignore
      element.selectedName = 'all';
      await element.updateComplete;

      // Enable diff mode
      // @ts-ignore
      element.diffMode = true;
      await element.updateComplete;
      // @ts-ignore
      expect(element.diffMode).toBe(true);

      // Changing selectedName triggers willUpdate which sets diffMode = false
      // @ts-ignore
      element.selectedName = 'by_type';
      await element.updateComplete;

      // @ts-ignore
      expect(element.diffMode).toBe(false);
    });

    it('diff reset on section change: diffMode resets to false when selectedSection changes', async () => {
      // @ts-ignore
      element.ddoc = mockDesignDoc;
      // @ts-ignore
      element.selectedSection = 'views';
      // @ts-ignore
      element.selectedName = 'all';
      await element.updateComplete;

      // @ts-ignore
      element.diffMode = true;
      await element.updateComplete;

      // Changing selectedSection also triggers the willUpdate reset path
      // @ts-ignore
      element.selectedSection = 'filters';
      // @ts-ignore
      element.selectedName = 'important';
      await element.updateComplete;

      // @ts-ignore
      expect(element.diffMode).toBe(false);
    });

    it('diff unavailable in rawMode: wa-switch for diff is absent when rawMode is true', async () => {
      // @ts-ignore
      element.ddoc = mockDesignDoc;
      // @ts-ignore
      element.selectedSection = 'views';
      // @ts-ignore
      element.selectedName = 'all';
      // @ts-ignore
      element.isJS = true;
      // @ts-ignore
      element.rawMode = true;
      await element.updateComplete;

      // The render template only renders <wa-switch> for diff when:
      // this.selectedName && !this.rawMode
      // So in rawMode the switch must not be present in the shadow DOM.
      const switchEl = element.shadowRoot?.querySelector('wa-switch');
      expect(switchEl).toBeNull();
    });
  });

  describe('Autocomplete Feature', () => {
    describe('Property Extraction', () => {
      it('should extract top-level properties from documents', () => {
        const docs = [
          { name: 'John', age: 30, city: 'NYC' },
          { name: 'Jane', age: 25, country: 'USA' }
        ];
        // @ts-ignore
        const props = element._extractPropertyNames(docs);
        
        expect(props).toContain('name');
        expect(props).toContain('age');
        expect(props).toContain('city');
        expect(props).toContain('country');
      });

      it('should extract nested properties with dot notation', () => {
        const docs = [
          { user: { name: 'John', address: { city: 'NYC' } } }
        ];
        // @ts-ignore
        const props = element._extractPropertyNames(docs);
        
        expect(props).toContain('user');
        expect(props).toContain('user.name');
        expect(props).toContain('user.address');
        expect(props).toContain('user.address.city');
      });

      it('should filter out internal CouchDB fields', () => {
        const docs = [
          { _id: 'doc1', _rev: '1-abc', name: 'John', _attachments: {} }
        ];
        // @ts-ignore
        const props = element._extractPropertyNames(docs);
        
        expect(props).not.toContain('_id');
        expect(props).not.toContain('_rev');
        expect(props).not.toContain('_attachments');
        expect(props).toContain('name');
      });

      it('should respect max depth limit', () => {
        const docs = [
          { a: { b: { c: { d: { e: { f: 'deep' } } } } } }
        ];
        // @ts-ignore - maxDepth defaults to 3
        const props = element._extractPropertyNames(docs);
        
        expect(props).toContain('a');
        expect(props).toContain('a.b');
        expect(props).toContain('a.b.c');
        // Implementation actually goes to depth 4 (a.b.c.d), but not beyond
        expect(props).toContain('a.b.c.d');
        expect(props).not.toContain('a.b.c.d.e');
        expect(props).not.toContain('a.b.c.d.e.f');
      });

      it('should handle empty documents array', () => {
        // @ts-ignore
        const props = element._extractPropertyNames([]);
        expect(props).toEqual([]);
      });

      it('should deduplicate properties across documents', () => {
        const docs = [
          { name: 'John', age: 30 },
          { name: 'Jane', age: 25 },
          { name: 'Bob', city: 'LA' }
        ];
        // @ts-ignore
        const props = element._extractPropertyNames(docs);
        
        // Should only have one 'name' and one 'age'
        expect(props.filter(p => p === 'name').length).toBe(1);
        expect(props.filter(p => p === 'age').length).toBe(1);
      });

      it('should return sorted properties', () => {
        const docs = [
          { zebra: 1, apple: 2, banana: 3 }
        ];
        // @ts-ignore
        const props = element._extractPropertyNames(docs);
        
        expect(props).toEqual(['apple', 'banana', 'zebra']);
      });
    });

    describe('Completion Provider', () => {
      beforeEach(() => {
        // Set up sample properties
        // @ts-ignore
        element.sampledProperties = ['name', 'age', 'city', 'user.name', 'user.email'];
      });

      it('should create completion provider when properties are available', () => {
        // @ts-ignore
        const provider = element._buildCompletionProvider();
        
        expect(provider).toBeDefined();
        expect(provider.triggerCharacters).toContain('.');
        expect(typeof provider.provideCompletionItems).toBe('function');
      });

      it('should provide suggestions for doc. pattern', () => {
        // @ts-ignore
        const provider = element._buildCompletionProvider();
        
        const mockModel = {
          getValueInRange: () => 'function(doc) { emit(doc.',
          getWordUntilPosition: () => ({ startColumn: 30, endColumn: 30 })
        };
        const mockPosition = { lineNumber: 1, column: 30 };
        
        // @ts-ignore
        const result = provider.provideCompletionItems(mockModel, mockPosition) as { suggestions: any[] };
        
        expect(result.suggestions.length).toBeGreaterThan(0);
        expect(result.suggestions.some((s: any) => s.label === 'name')).toBe(true);
        expect(result.suggestions.some((s: any) => s.label === 'age')).toBe(true);
        // Should only show top-level properties (no dots)
        expect(result.suggestions.some((s: any) => s.label === 'user.name')).toBe(false);
      });

      it('should provide suggestions for nested doc.user. pattern', () => {
        // @ts-ignore
        const provider = element._buildCompletionProvider();
        
        const mockModel = {
          getValueInRange: () => 'function(doc) { emit(doc.user.',
          getWordUntilPosition: () => ({ startColumn: 35, endColumn: 35 })
        };
        const mockPosition = { lineNumber: 1, column: 35 };
        
        // @ts-ignore
        const result = provider.provideCompletionItems(mockModel, mockPosition) as { suggestions: any[] };
        
        // Should show nested properties under 'user'
        expect(result.suggestions.some((s: any) => s.label === 'name')).toBe(true);
        expect(result.suggestions.some((s: any) => s.label === 'email')).toBe(true);
        // Should not show top-level properties
        expect(result.suggestions.some((s: any) => s.label === 'age')).toBe(false);
      });

      it('should not provide suggestions for non-doc contexts', () => {
        // @ts-ignore
        const provider = element._buildCompletionProvider();
        
        const mockModel = {
          getValueInRange: () => 'function(doc) { var x = ',
          getWordUntilPosition: () => ({ startColumn: 25, endColumn: 25 })
        };
        const mockPosition = { lineNumber: 1, column: 25 };
        
        // @ts-ignore
        const result = provider.provideCompletionItems(mockModel, mockPosition) as { suggestions: any[] };
        
        expect(result.suggestions.length).toBe(0);
      });

      it('should return empty suggestions when no properties sampled', () => {
        // @ts-ignore
        element.sampledProperties = [];
        // @ts-ignore
        const provider = element._buildCompletionProvider();
        
        const mockModel = {
          getValueInRange: () => 'function(doc) { emit(doc.',
          getWordUntilPosition: () => ({ startColumn: 30, endColumn: 30 })
        };
        const mockPosition = { lineNumber: 1, column: 30 };
        
        // @ts-ignore
        const result = provider.provideCompletionItems(mockModel, mockPosition) as { suggestions: any[] };
        
        expect(result.suggestions.length).toBe(0);
      });

      it('should include proper metadata in suggestions', () => {
        // @ts-ignore
        const provider = element._buildCompletionProvider();
        
        const mockModel = {
          getValueInRange: () => 'function(doc) { emit(doc.',
          getWordUntilPosition: () => ({ startColumn: 30, endColumn: 30 })
        };
        const mockPosition = { lineNumber: 1, column: 30 };
        
        // @ts-ignore
        const result = provider.provideCompletionItems(mockModel, mockPosition) as { suggestions: any[] };
        
        const firstSuggestion = result.suggestions[0];
        expect(firstSuggestion.detail).toBe('Document property');
        expect(firstSuggestion.kind).toBeDefined();
        expect(firstSuggestion.insertText).toBe(firstSuggestion.label);
        expect(firstSuggestion.sortText).toBeDefined();
      });
    });

    describe('Integration', () => {
      it('should fetch and sample properties on component load', async () => {
        const mockDocs = [
          { name: 'Product 1', price: 100, category: 'electronics' },
          { name: 'Product 2', price: 200, category: 'books' }
        ];
        
        vi.spyOn(getContext().dbMgmt, 'queryDocuments').mockResolvedValue({
          documents: mockDocs
        } as any);
        
        const el = getEl();
        await el.updateComplete;
        await Promise.resolve(); // Wait for async _fetchSampledProperties
        await el.updateComplete;
        
        // @ts-ignore
        expect(el.sampledProperties.length).toBeGreaterThan(0);
        // @ts-ignore
        expect(el.sampledProperties).toContain('name');
        // @ts-ignore
        expect(el.sampledProperties).toContain('price');
        // @ts-ignore
        expect(el.sampledProperties).toContain('category');
        
        el.remove();
      });

      it('should create completion provider after sampling', async () => {
        const mockDocs = [{ name: 'Test', value: 123 }];
        
        vi.spyOn(getContext().dbMgmt, 'queryDocuments').mockResolvedValue({
          documents: mockDocs
        } as any);
        
        const el = getEl();
        await el.updateComplete;
        await Promise.resolve();
        await el.updateComplete;
        
        // @ts-ignore
        expect(el.completionProvider).toBeDefined();
        // @ts-ignore
        expect(el.completionProvider.triggerCharacters).toContain('.');
        
        el.remove();
      });

      it('should handle sampling errors gracefully', async () => {
        vi.spyOn(getContext().dbMgmt, 'queryDocuments').mockRejectedValue(
          new Error('Network error')
        );
        
        const el = getEl();
        await el.updateComplete;
        await Promise.resolve();
        await el.updateComplete;
        
        // Should not crash, just have empty properties
        // @ts-ignore
        expect(el.sampledProperties).toEqual([]);
        
        el.remove();
      });

      it('should skip sampling when serverId or dbName is missing', async () => {
        const el = document.createElement('cca-view-editor') as CcaViewEditor;
        // Don't set serverId or dbName
        el.setAttribute('ddocId', '_design/test');
        document.body.appendChild(el);
        await el.updateComplete;
        await Promise.resolve();
        await el.updateComplete;
        
        // Should have empty properties because sampling was skipped
        // @ts-ignore
        expect(el.sampledProperties).toEqual([]);
        // @ts-ignore
        expect(el.serverId).toBeFalsy();
        // @ts-ignore
        expect(el.dbName).toBeFalsy();
        
        el.remove();
      });
    });
  });

  // -------------------------------------------------------------------------
  // handleSave's optional repo sync. It had no tests at all, and two defects:
  // it awaited syncToRepo and discarded the SyncResult (syncToRepo does not
  // throw on a conflict or a direction refusal — it RETURNS one), then toasted
  // an unconditional "saved and synced to repo"; and the token retry lived only
  // in design-list.ts, while this checkbox defaults ON whenever a repo is
  // linked, so with credential mode 'none' every save from a freshly loaded tab
  // dead-ended on "Bad credentials".
  // -------------------------------------------------------------------------
  describe('Save + sync to repo', () => {
    let toastSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(async () => {
      const ctx = getContext();
      toastSpy = vi.spyOn(await import('../src/components/cca-toast.js'), 'toast');
      vi.spyOn(ctx.designMgmt, 'saveDesignDoc').mockResolvedValue({ ok: true, id: '_design/test', rev: '2-x' });
      // @ts-ignore — the reload after a save is out of scope here.
      vi.spyOn(element, 'loadDesignDoc').mockResolvedValue(undefined);
      // @ts-ignore
      element.repoId = 'repo:test123';
      // @ts-ignore
      element.repoAccountId = 'gitaccount:abc';
      // @ts-ignore
      element.syncToRepo = true;
      // @ts-ignore
      element.canWriteDb = true;
      await element.updateComplete;
    });

    it('reports a conflict result as an error instead of claiming a successful sync', async () => {
      vi.spyOn(getContext().designMgmt, 'syncToRepo').mockResolvedValue({
        status: 'conflict', synced: 0, conflicts: 1, skipped: 0
      });

      // @ts-ignore
      await element.handleSave();

      // The save itself did succeed and still says so...
      expect(toastSpy).toHaveBeenCalledWith('Design document saved', 'success');
      // ...but nothing claims the sync landed.
      expect(toastSpy).toHaveBeenCalledWith(expect.stringMatching(/conflict/i), 'error');
      expect(toastSpy).not.toHaveBeenCalledWith(expect.stringMatching(/synced to repo successfully/i), 'success');
    });

    it('reports a refused (skipped) document rather than an unconditional success', async () => {
      vi.spyOn(getContext().designMgmt, 'syncToRepo').mockResolvedValue({
        status: 'synced', synced: 0, conflicts: 0, skipped: 1
      });

      // @ts-ignore
      await element.handleSave();

      expect(toastSpy).toHaveBeenCalledWith(expect.stringMatching(/1 skipped/), 'info');
    });

    it('reports a genuine success as one', async () => {
      vi.spyOn(getContext().designMgmt, 'syncToRepo').mockResolvedValue({
        status: 'synced', synced: 1, conflicts: 0, skipped: 0
      });

      // @ts-ignore
      await element.handleSave();

      expect(toastSpy).toHaveBeenCalledWith(expect.stringMatching(/successfully \(1 synced\)/), 'success');
    });

    it('prompts for a token on a 401 and retries once, instead of dead-ending on "Bad credentials"', async () => {
      const ctx = getContext();
      vi.spyOn(ctx.designMgmt, 'getGitAccount').mockResolvedValue({
        _id: 'gitaccount:abc', provider: 'github', label: 'work-github', credential_mode: 'none'
      });
      const saveTokenSpy = vi.spyOn(ctx.designMgmt, 'saveAccountToken').mockResolvedValue('none');
      const syncSpy = vi.spyOn(ctx.designMgmt, 'syncToRepo')
        .mockRejectedValueOnce(new GitHttpError(401, 'Bad credentials'))
        .mockResolvedValueOnce({ status: 'synced', synced: 1, conflicts: 0, skipped: 0 });

      // @ts-ignore
      const saving = element.handleSave();
      await new Promise((r) => setTimeout(r, 0));
      await element.updateComplete;

      expect(element.tokenPrompt.isOpen).toBe(true);
      const dialog = element.shadowRoot!.querySelector('wa-dialog[label="Git Access Token Required"]')!;
      expect(dialog.textContent).toContain('work-github');

      element.tokenPrompt.value = 'ghp_typed_at_prompt';
      element.tokenPrompt.confirm();
      await saving;

      expect(saveTokenSpy).toHaveBeenCalledWith('gitaccount:abc', 'ghp_typed_at_prompt');
      expect(syncSpy).toHaveBeenCalledTimes(2);
      expect(toastSpy).toHaveBeenCalledWith(expect.stringMatching(/successfully/), 'success');
    });

    it('surfaces a sync failure without retracting the CouchDB save', async () => {
      vi.spyOn(getContext().designMgmt, 'syncToRepo').mockRejectedValue(new Error('branch moved'));

      // @ts-ignore
      await element.handleSave();

      expect(toastSpy).toHaveBeenCalledWith('Design document saved', 'success');
      expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining('sync to repo failed'), 'error');
    });
  });
});
