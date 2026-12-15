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

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { LitElement } from 'lit';
import {
  DEFAULT_NOUVEAU_QUERY_FORM,
  type CcaNouveauQuery,
  type NouveauQueryForm,
} from '../src/plugins/design-mgmt/nouveau-query.js';
import { getContext } from '../src/context.js';
import { ApiError } from '../src/services/api-error.js';
import type { NouveauInfo, NouveauResult, NouveauState } from '../src/services/nouveau-service.js';
import { NOUVEAU_FIXTURES } from './fixtures/nouveau-responses.js';

class WaStub extends LitElement {
  createRenderRoot() {
    return this;
  }
}
for (const tag of ['wa-input', 'wa-checkbox', 'wa-button', 'wa-spinner', 'wa-callout', 'wa-details', 'wa-icon', 'wa-format-bytes']) {
  if (!customElements.get(tag)) customElements.define(tag, class extends WaStub {});
}

type Ctl = HTMLElement & { value: string; checked: boolean };
const F = NOUVEAU_FIXTURES;
const apple = F.queryApple.body as NouveauResult;

const root = (el: Element): ParentNode => el.shadowRoot ?? el;
const q = (el: Element, role: string) => root(el).querySelector(`[data-role="${role}"]`) as Ctl | null;
const qa = (el: Element, role: string) => [...root(el).querySelectorAll(`[data-role="${role}"]`)] as Ctl[];
const text = (el: Element, role: string) => q(el, role)?.textContent?.replace(/\s+/g, ' ').trim();

async function mount(props: Partial<CcaNouveauQuery> = {}) {
  const el = document.createElement('cca-nouveau-query') as CcaNouveauQuery;
  Object.assign(el, {
    dbName: 'testdb',
    ddocId: '_design/search',
    indexName: 'by_title',
    state: 'available' as NouveauState,
    form: { ...DEFAULT_NOUVEAU_QUERY_FORM, q: 'title:apple' },
    ...props,
  });
  const events: { type: string; detail: unknown }[] = [];
  for (const type of ['nouveau-query-form-change', 'nouveau-available']) {
    el.addEventListener(type, (e) => events.push({ type, detail: (e as CustomEvent).detail }));
  }
  document.body.appendChild(el);
  await el.updateComplete;
  return { el, events };
}

const flush = async (el: CcaNouveauQuery) => {
  await new Promise((r) => setTimeout(r, 0));
  await el.updateComplete;
};

async function run(el: CcaNouveauQuery) {
  q(el, 'query-run')!.click();
  await flush(el);
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const form = (over: Partial<NouveauQueryForm>): NouveauQueryForm => ({ ...DEFAULT_NOUVEAU_QUERY_FORM, q: 'title:apple', ...over });

const BLOCKED = {
  checking: 'Checking whether Nouveau is available…',
  disabled: "Nouveau is turned off on this server, so this index can't be queried.",
  unreachable: "The Nouveau server can't be reached, so this index can't be queried.",
  unsaved: 'Save the index first: the Test tab queries the saved version.',
};

describe('cca-nouveau-query', () => {
  let query: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    document.body.innerHTML = '';
    const ctx = getContext();
    query = vi.spyOn(ctx.nouveau, 'query').mockResolvedValue(apple);
    // Never settles: the index-status tests set their own.
    vi.spyOn(ctx.nouveau, 'info').mockReturnValue(new Promise(() => {}));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it.each(['checking', 'disabled', 'unreachable'] as const)(
    '%s: shows its message, disables Run and sends nothing',
    async (state) => {
      const { el } = await mount({ state });
      expect(text(el, 'query-blocked')).toBe(BLOCKED[state]);
      expect(q(el, 'query-run')!.hasAttribute('disabled')).toBe(true);
      await run(el);
      expect(query).not.toHaveBeenCalled();
    },
  );

  it('unsaved: shows "Save the index first…", disables Run and sends nothing', async () => {
    const { el } = await mount({ unsaved: true });
    expect(text(el, 'query-blocked')).toBe(BLOCKED.unsaved);
    expect(q(el, 'query-run')!.hasAttribute('disabled')).toBe(true);
    await run(el);
    expect(query).not.toHaveBeenCalled();
  });

  it("disabled and unsaved: the state's message wins", async () => {
    const { el } = await mount({ state: 'disabled', unsaved: true });
    expect(text(el, 'query-blocked')).toBe(BLOCKED.disabled);
  });

  it.each(['available', 'unknown'] as const)('%s with a query: Run is enabled', async (state) => {
    const { el } = await mount({ state });
    expect(q(el, 'query-blocked')).toBeNull();
    expect(q(el, 'query-run')!.hasAttribute('disabled')).toBe(false);
  });

  it.each([
    { q: '  ' },
    { limit: '' },
    { limit: '0' },
    { limit: '-1' },
    { limit: '2.5' },
    { limit: 'abc' },
  ])('Run is disabled for a blank query and for an invalid limit: %o', async (over) => {
    const { el } = await mount({ form: form(over) });
    expect(q(el, 'query-run')!.hasAttribute('disabled')).toBe(true);
    await run(el);
    expect(query).not.toHaveBeenCalled();
  });

  it('the Limit input is an integer field (step 1), which is why 2.5 is invalid', async () => {
    const { el } = await mount();
    expect(q(el, 'query-limit')!.getAttribute('step')).toBe('1');
  });

  it('a panel removed mid-query drops the answer and fetches nothing more', async () => {
    const d = deferred<NouveauResult>();
    query.mockReturnValue(d.promise);
    const { el, events } = await mount();
    await run(el);
    const info = vi.mocked(getContext().nouveau.info);
    const before = info.mock.calls.length;
    el.remove();
    d.resolve(apple);
    await flush(el);
    expect(info.mock.calls.length).toBe(before);
    expect(events.filter((e) => e.type === 'nouveau-available')).toEqual([]);
  });

  it('Run sends the trimmed query and the limit as a number', async () => {
    const { el } = await mount({ form: form({ q: '  title:apple  ' }) });
    await run(el);
    expect(query).toHaveBeenCalledWith('testdb', '_design/search', 'by_title', { q: 'title:apple', limit: 25 });
  });

  it('Run adds sort as given and include_docs only when checked', async () => {
    const { el } = await mount({ form: form({ q: '*:*', limit: '10', sort: ' -price ', includeDocs: true }) });
    await run(el);
    expect(query).toHaveBeenLastCalledWith('testdb', '_design/search', 'by_title', {
      q: '*:*',
      limit: 10,
      sort: '-price',
      include_docs: true,
    });
    el.form = form({ q: '*:*', limit: '10', sort: '  ', includeDocs: false });
    await el.updateComplete;
    await run(el);
    expect(query).toHaveBeenLastCalledWith('testdb', '_design/search', 'by_title', { q: '*:*', limit: 10 });
  });

  it('editing the form emits nouveau-query-form-change with the whole form', async () => {
    const { el, events } = await mount();
    const sort = q(el, 'query-sort')!;
    sort.value = 'price';
    sort.dispatchEvent(new Event('input', { bubbles: true }));
    await el.updateComplete;
    expect(events).toEqual([{ type: 'nouveau-query-form-change', detail: form({ sort: 'price' }) }]);
    expect(el.form).toEqual(form({ sort: 'price' }));
    const box = q(el, 'query-include-docs')!;
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await el.updateComplete;
    expect(events[1].detail).toEqual(form({ sort: 'price', includeDocs: true }));
  });

  it('Enter in the Query field runs the query', async () => {
    const { el } = await mount();
    q(el, 'query-q')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush(el);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('while the query runs: the spinner and the first-build note, and Run disabled', async () => {
    const d = deferred<NouveauResult>();
    query.mockReturnValue(d.promise);
    const { el } = await mount();
    await run(el);
    expect(text(el, 'query-running')).toBe(
      'Running the query… The first query after a save builds the index, which can take a while on a large database.',
    );
    expect(q(el, 'query-running')!.querySelector('wa-spinner')).not.toBeNull();
    expect(q(el, 'query-run')!.hasAttribute('disabled')).toBe(true);
    await run(el);
    expect(query).toHaveBeenCalledTimes(1);
    d.resolve(apple);
    await flush(el);
    expect(q(el, 'query-running')).toBeNull();
  });

  it('renders the total and one row per hit', async () => {
    const { el } = await mount();
    await run(el);
    expect(text(el, 'query-total')).toBe('2 hits');
    expect(qa(el, 'hit-id').map((c) => c.textContent?.trim())).toEqual(['crumble', 'pie']);
    expect(text(el, 'hit-order')).toBe('0.082873434, crumble');
    expect(qa(el, 'hit-fields')[0].textContent).toContain('title: "Apple crumble"');
    expect(qa(el, 'hit-fields')[0].textContent).toContain('price: 3');
    expect([...root(el).querySelectorAll('th')].map((h) => h.textContent?.trim())).toEqual(['ID', 'Order', 'Stored fields']);
    expect(q(el, 'hit-doc')).toBeNull();
  });

  it('include_docs adds the Doc column and "showing the first 1"', async () => {
    query.mockResolvedValue(F.queryWithDocs.body as NouveauResult);
    const { el } = await mount({ form: form({ includeDocs: true }) });
    await run(el);
    expect(text(el, 'query-total')).toBe('2 hits · showing the first 1');
    expect(q(el, 'hit-doc')!.textContent).toContain('"_rev": "1-68b4419a7fcb4fb89de2e33aad78e028"');
    expect([...root(el).querySelectorAll('th')].map((h) => h.textContent?.trim())).toEqual([
      'ID',
      'Order',
      'Stored fields',
      'Doc',
    ]);
  });

  it('one hit reads "1 hit"', async () => {
    query.mockResolvedValue(F.queryOk.body as NouveauResult);
    const { el } = await mount();
    await run(el);
    expect(text(el, 'query-total')).toBe('1 hit');
  });

  it('GREATER_THAN_OR_EQUAL_TO reads "At least N hits"', async () => {
    query.mockResolvedValue({ ...apple, total_hits_relation: 'GREATER_THAN_OR_EQUAL_TO', total_hits: 1000 });
    const { el } = await mount();
    await run(el);
    expect(text(el, 'query-total')).toBe('At least 1000 hits · showing the first 2');
  });

  it('0 hits: the default-field hint only when the query names no field', async () => {
    query.mockResolvedValue({ ...apple, total_hits: 0, hits: [] });
    const { el } = await mount({ form: form({ q: 'apple' }) });
    await run(el);
    expect(text(el, 'query-total')).toBe(
      'No hits. A query without a field name searches the field called default: name one, as in title:apple.',
    );
    el.form = form({ q: 'title:zzz' });
    await el.updateComplete;
    await run(el);
    expect(text(el, 'query-total')).toBe('No hits.');
  });

  const apiErr = (f: { status: number; body: unknown }) => {
    const body = f.body as { reason?: string; error?: string };
    return new ApiError(f.status, body.reason || body.error || '', body);
  };

  it.each([
    [apiErr(F.queryCompileError), "The index function doesn't compile", 'Line 1: Unexpected end of input'],
    [apiErr(F.queryUnreachable), "The Nouveau server can't be reached", 'No connection in the pool'],
    [apiErr(F.queryMissing), "Nouveau isn't enabled on this server, or the index isn't saved", 'missing'],
    [apiErr(F.queryBadSort), 'CouchDB rejected the query', "can't sort on field title"],
    [new TypeError('Failed to fetch'), "Couldn't reach CouchDB", 'Failed to fetch'],
  ])('a failed query shows the headline and detail for its kind, and emits nothing (%#)', async (err, headline, detail) => {
    query.mockRejectedValue(err);
    const { el, events } = await mount();
    await run(el);
    const shown = text(el, 'query-error')!;
    expect(shown).toContain(headline);
    expect(shown).toContain(detail);
    expect(q(el, 'query-total')).toBeNull();
    expect(events).toEqual([]);
  });

  it('a successful query emits nouveau-available once', async () => {
    const { el, events } = await mount();
    await run(el);
    expect(events).toEqual([{ type: 'nouveau-available', detail: null }]);
  });

  it('drops an answer for a previous index', async () => {
    const d = deferred<NouveauResult>();
    query.mockReturnValue(d.promise);
    const { el, events } = await mount();
    await run(el);
    el.indexName = 'other';
    await el.updateComplete;
    d.resolve(apple);
    await flush(el);
    expect(q(el, 'query-hit')).toBeNull();
    expect(q(el, 'query-total')).toBeNull();
    expect(q(el, 'query-running')).toBeNull();
    expect(events).toEqual([]);
  });

  it('changing the index clears the shown result', async () => {
    const { el } = await mount();
    await run(el);
    expect(qa(el, 'query-hit')).toHaveLength(2);
    el.indexName = 'other';
    await el.updateComplete;
    expect(q(el, 'query-hit')).toBeNull();
    expect(q(el, 'query-total')).toBeNull();
  });

  describe('index status', () => {
    let info: ReturnType<typeof vi.spyOn>;
    const infoBody = F.infoOk.body as NouveauInfo;
    const withDocs = (n: number): NouveauInfo => ({
      ...infoBody,
      search_index: { ...infoBody.search_index, num_docs: n },
    });

    beforeEach(() => {
      info = vi.spyOn(getContext().nouveau, 'info').mockResolvedValue(infoBody);
    });

    it('fetches info for the target and shows documents indexed, size on disk and update seq', async () => {
      const { el } = await mount();
      await flush(el);
      expect(info).toHaveBeenCalledWith('testdb', '_design/search', 'by_title');
      expect(text(el, 'index-status')).toContain('Index status: 2 documents indexed');
      expect(text(el, 'index-status')).toContain('on disk · update seq 3');
      expect(q(el, 'index-status')!.querySelector('wa-format-bytes')!.getAttribute('value')).toBe('4973');
    });

    it.each([
      [1, '1 document indexed'],
      [0, '0 documents indexed'],
    ])('num_docs %i reads "%s"', async (n, copy) => {
      info.mockResolvedValue(withDocs(n));
      const { el } = await mount();
      await flush(el);
      expect(text(el, 'index-status')).toContain(`Index status: ${copy} ·`);
    });

    it('shows "loading…" until the answer arrives', async () => {
      const d = deferred<NouveauInfo | null>();
      info.mockReturnValue(d.promise);
      const { el } = await mount();
      expect(text(el, 'index-status')).toBe('Index status: loading…');
      d.resolve(infoBody);
      await flush(el);
      expect(text(el, 'index-status')).toContain('2 documents indexed');
    });

    it('null reads "not built yet" and emits nouveau-available', async () => {
      info.mockResolvedValue(null);
      const { el, events } = await mount();
      await flush(el);
      expect(text(el, 'index-status')).toBe('Index status: not built yet. The first query builds it.');
      expect(events).toEqual([{ type: 'nouveau-available', detail: null }]);
    });

    it('an info answer emits nouveau-available', async () => {
      const { el, events } = await mount();
      await flush(el);
      expect(events).toEqual([{ type: 'nouveau-available', detail: null }]);
    });

    it('an info error shows "Index status unavailable: …" and emits nothing', async () => {
      info.mockRejectedValue(apiErr(F.infoUnreachable));
      const { el, events } = await mount();
      await flush(el);
      expect(text(el, 'index-status')).toBe("Index status unavailable: The Nouveau server can't be reached");
      expect(events).toEqual([]);
    });

    it.each([
      ['checking', false],
      ['disabled', false],
      ['unreachable', false],
      ['available', true],
    ] as const)('while blocked (%s, unsaved %s): no info call and no strip', async (state, unsaved) => {
      const { el } = await mount({ state, unsaved });
      await flush(el);
      expect(info).not.toHaveBeenCalled();
      expect(q(el, 'index-status')).toBeNull();
    });

    it('turning runnable fetches info', async () => {
      const { el } = await mount({ unsaved: true });
      await flush(el);
      expect(info).not.toHaveBeenCalled();
      el.unsaved = false;
      await flush(el);
      expect(info).toHaveBeenCalledTimes(1);
      expect(text(el, 'index-status')).toContain('2 documents indexed');
    });

    it('a new index fetches info for it', async () => {
      const { el } = await mount();
      await flush(el);
      el.indexName = 'other';
      await flush(el);
      expect(info).toHaveBeenCalledTimes(2);
      expect(info).toHaveBeenLastCalledWith('testdb', '_design/search', 'other');
    });

    it('fetches again after a query resolves, not after one fails', async () => {
      const { el } = await mount();
      await flush(el);
      expect(info).toHaveBeenCalledTimes(1);
      await run(el);
      expect(info).toHaveBeenCalledTimes(2);
      query.mockRejectedValue(new TypeError('Failed to fetch'));
      await run(el);
      expect(info).toHaveBeenCalledTimes(2);
    });

    it('drops an info answer for a previous index', async () => {
      const first = deferred<NouveauInfo | null>();
      info.mockReturnValueOnce(first.promise).mockResolvedValueOnce(withDocs(7));
      const { el } = await mount();
      el.indexName = 'other';
      await flush(el);
      expect(text(el, 'index-status')).toContain('7 documents indexed');
      first.resolve(withDocs(99));
      await flush(el);
      expect(text(el, 'index-status')).toContain('7 documents indexed');
    });
  });
});
